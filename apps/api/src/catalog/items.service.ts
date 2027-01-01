import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CustomFieldEntity,
  ERROR_CODES,
  itemNameKey,
  searchFold,
  type CreateItemInput,
  type ItemQuery,
  type UpdateItemInput,
} from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { CustomFieldsService } from '../custom-fields/custom-fields.service';
import { DomainException } from '../common/errors/domain.exception';
import { BUMP_VERSION, expectVersion, staleWrite } from '../common/errors/stale-write';
import { cleanText } from '../common/pipes/clean-text';
import { belowMinSql } from '../item-settings/item-settings.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { currentTenant } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';
import { ItemCoder } from './item-codes';
import type { ItemSameNameQuery } from './item-queries';
import { isCheckViolation, isForeignKeyViolation, isUniqueViolation, nameRequired } from './catalog-errors';

const ITEM_SELECT = {
  id: true,
  code: true,
  nameEn: true,
  nameAr: true,
  categoryId: true,
  unit: true,
  minQty: true,
  tracksExpiry: true,
  dimensions: true,
  pcsPerBox: true,
  m2PerBox: true,
  imageUrl: true,
  notes: true,
  customFields: true,
  active: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ItemSelect;

/** A row of the list (`itemSummarySchema`). */
const LIST_SELECT = { id: true, code: true, nameEn: true, nameAr: true, unit: true, tracksExpiry: true, active: true } satisfies Prisma.ItemSelect;

/** How many items of the same name the form is shown. */
const SAME_NAME_LIMIT = 5;

type ItemRow = Prisma.ItemGetPayload<{ select: typeof ITEM_SELECT }>;

/** Fields an update may change; createdAt, updatedAt and version are bookkeeping, not catalog data. */
const EDITABLE = [
  'code',
  'nameEn',
  'nameAr',
  'categoryId',
  'unit',
  'minQty',
  'tracksExpiry',
  'dimensions',
  'pcsPerBox',
  'm2PerBox',
  'imageUrl',
  'notes',
  'customFields',
  'active',
] as const satisfies readonly (keyof ItemRow & keyof UpdateItemInput)[];

/** A value as the audit log (and a comparison) should see it: decimals as strings, never Decimal objects. */
function plain(value: unknown): Prisma.InputJsonValue | null {
  if (value === null || value === undefined) return null;
  if (Prisma.Decimal.isDecimal(value)) return (value as Prisma.Decimal).toString();
  return value as Prisma.InputJsonValue;
}

/** Key order is not a difference: a merged customFields object may list its keys differently from the stored one. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)))
      : v,
  );
}

function sameValue(a: unknown, b: unknown): boolean {
  return stable(plain(a)) === stable(plain(b));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function encodeCursor(row: { code: string; id: string }): string {
  return Buffer.from(JSON.stringify([row.code, row.id])).toString('base64url');
}

function decodeCursor(cursor: string): { code: string; id: string } {
  try {
    const [code, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[];
    // A code holding a character Postgres text refuses is no item's.
    if (typeof code === 'string' && cleanText(code) === code && typeof id === 'string' && UUID.test(id)) return { code, id };
  } catch {
    // fall through to the 422 below
  }
  throw new DomainException(ERROR_CODES.VALIDATION_FAILED, 422, { fields: [{ path: 'cursor', code: 'custom' }] });
}

@Injectable()
export class ItemsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly fields: CustomFieldsService,
    private readonly projects: ProjectAccessService,
  ) {}

  /** Cursor-paginated on (code, id). Both names are returned; choosing one is the web app's job (HANDOVER section 12). */
  async list(query: ItemQuery) {
    const and: Prisma.ItemWhereInput[] = [];
    if (query.categoryId) and.push({ categoryId: query.categoryId });
    if (query.active !== undefined) and.push({ active: query.active });
    if (query.q) and.push({ id: { in: await this.searchIds(query.q) } });
    if (query.belowMin) and.push({ id: { in: await this.belowMinIds() } });
    if (query.cursor) {
      const after = decodeCursor(query.cursor);
      and.push({ OR: [{ code: { gt: after.code } }, { code: after.code, id: { gt: after.id } }] });
    }
    const rows = await this.prisma.db.item.findMany({
      where: { AND: and },
      select: LIST_SELECT,
      orderBy: [{ code: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
    });
    const items = rows.slice(0, query.limit);
    return { items, nextCursor: rows.length > query.limit ? encodeCursor(items[items.length - 1]!) : null };
  }

  /**
   * The term and the three columns go through the one search fold (M12): `searchFold` here and its SQL
   * twin `raseed_search_fold` (migration m12_search_fold), which agree on every pair in the shared
   * fixture table. The fold lower-cases, so plain LIKE is enough. A term that folds to nothing (only
   * tatweel or harakat, say) finds nothing, as the offline picker does, rather than every item.
   *
   * Prisma's `contains` does not escape % and _, so a search for the code A_1 would also match A-1 and
   * AB1. Item codes routinely hold underscores, so the folded term is escaped here (backslash is
   * Postgres's default escape character). Fold first, then escape: NFKC turns a full-width ％ into %.
   * $queryRaw is not rewritten by the tenancy extension, so the company is stated explicitly; RLS
   * applies as well.
   */
  private async searchIds(q: string): Promise<string[]> {
    const folded = searchFold(q);
    if (!folded) return [];
    const pattern = `%${folded.replace(/[\\%_]/g, '\\$&')}%`;
    const rows = await this.prisma.db.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "items"
      WHERE "companyId" = ${currentTenant().companyId}::uuid
        AND (raseed_search_fold("code") LIKE ${pattern}
          OR raseed_search_fold("nameEn") LIKE ${pattern}
          OR raseed_search_fold("nameAr") LIKE ${pattern})`;
    return rows.map((r) => r.id);
  }

  /** Items below their minimum in a project the caller reaches: those their low-stock alerts name (D-237). */
  private async belowMinIds(): Promise<string[]> {
    const rows = await this.prisma.db.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT i."id" ${belowMinSql(currentTenant().companyId, this.projects.scopeFilter().projectId)}`;
    return rows.map((r) => r.id);
  }

  /** Every item's code, names and category: what the coder and the import's name check read (M37, D-235). */
  identities() {
    return this.prisma.db.item.findMany({ select: { code: true, nameEn: true, nameAr: true, categoryId: true } });
  }

  /** M37 (D-235): the next code for a category. Nothing is reserved: the unique index decides when the item is saved. */
  async suggestCode(categoryId: string): Promise<{ code: string }> {
    const category = await this.prisma.db.category.findFirst({ where: { id: categoryId }, select: { id: true, nameEn: true, nameAr: true } });
    if (!category) throw DomainException.notFound('category');
    return { code: new ItemCoder(await this.identities()).next(category) };
  }

  /**
   * M37 (D-235): items that already have one of these names, in either language, under `itemNameKey`: its SQL twin is the
   * search fold with the spaces removed. $queryRaw is not rewritten by the tenancy extension, so the company is stated.
   */
  async sameName(query: ItemSameNameQuery) {
    const keys = [query.nameEn, query.nameAr].flatMap((name) => (name ? [itemNameKey(name)] : [])).filter((key) => key !== '');
    if (keys.length === 0) return { items: [] };
    const rows = await this.prisma.db.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "items"
      WHERE "companyId" = ${currentTenant().companyId}::uuid
        AND (regexp_replace(raseed_search_fold("nameEn"), '[[:space:]]+', '', 'g') = ANY(${keys}::text[])
          OR regexp_replace(raseed_search_fold("nameAr"), '[[:space:]]+', '', 'g') = ANY(${keys}::text[]))`;
    const ids = rows.map((r) => r.id).filter((id) => id !== query.excludeId);
    if (ids.length === 0) return { items: [] };
    return { items: await this.prisma.db.item.findMany({ where: { id: { in: ids } }, select: LIST_SELECT, orderBy: [{ code: 'asc' }], take: SAME_NAME_LIMIT }) };
  }

  get(id: string) {
    return this.find(id);
  }

  /**
   * The items with these codes, read in one query (the imports, D-041). Codes are stored as the
   * create schema normalised them (trimmed, upper case), so pass them the same way.
   */
  findByCodes(codes: readonly string[]): Promise<{ id: string; code: string; active: boolean }[]> {
    if (codes.length === 0) return Promise.resolve([]);
    return this.prisma.db.item.findMany({
      where: { code: { in: [...new Set(codes)] } },
      select: { id: true, code: true, active: true },
    });
  }

  /**
   * The item plus whether any movement exists for it (voided ones included), which is what freezes its
   * code (HANDOVER section 7.1). An existence probe (LIMIT 1), not a ledger replay: the web
   * form reads this to disable the code field, and the item card would replay every movement for it.
   * Only a courtesy to the UI: update() still checks, under a row lock, and is the guarantee.
   */
  async detail(id: string) {
    const item = await this.find(id);
    const first = await this.prisma.db.movement.findFirst({ where: { itemId: id }, select: { id: true } });
    return { ...item, hasMovements: first !== null };
  }

  async create(input: CreateItemInput) {
    const customFields = await this.fields.validate(CustomFieldEntity.ITEM, input.customFields ?? undefined, { mode: 'create' });
    let item;
    try {
      item = await this.prisma.db.item.create({
        data: tenantCreate<Prisma.ItemUncheckedCreateInput>({
          code: input.code,
          nameEn: input.nameEn ?? null,
          nameAr: input.nameAr ?? null,
          categoryId: input.categoryId,
          unit: input.unit,
          minQty: input.minQty ?? null,
          tracksExpiry: input.tracksExpiry ?? false,
          dimensions: input.dimensions ?? null,
          pcsPerBox: input.pcsPerBox ?? null,
          m2PerBox: input.m2PerBox ?? null,
          imageUrl: input.imageUrl ?? null,
          notes: input.notes ?? null,
          customFields: customFields ?? Prisma.DbNull,
        }),
        select: ITEM_SELECT,
      });
    } catch (error) {
      throw this.translate(error);
    }
    await this.audit.record({
      action: 'ITEM_CREATED',
      entity: 'Item',
      entityId: item.id,
      after: Object.fromEntries(EDITABLE.map((key) => [key, plain(item[key])])),
    });
    return item;
  }

  async update(id: string, input: UpdateItemInput) {
    // HANDOVER 7.1: the code is immutable after the first movement. A movement insert takes a
    // FOR KEY SHARE lock on its item through the foreign key, so locking the row FOR UPDATE first
    // makes it wait: the count below cannot go stale before the write, and a movement landing
    // meanwhile sees the new code. Everything compared or audited is read after the lock.
    if (input.code !== undefined) await this.lockItem(id);
    const before = await this.find(id);
    if (input.code !== undefined && input.code !== before.code) {
      const movements = await this.prisma.db.movement.count({ where: { itemId: id } });
      if (movements > 0) throw DomainException.conflict(ERROR_CODES.ITEM_CODE_IMMUTABLE, { itemId: id });
    }

    // Absent leaves the stored values alone (and unchecked); sent, they replace the active fields (D-035).
    let customFields: Record<string, unknown> | null | undefined;
    if (input.customFields !== undefined) {
      customFields = await this.fields.validate(CustomFieldEntity.ITEM, input.customFields ?? {}, {
        mode: 'update',
        stored: before.customFields as Record<string, unknown> | null,
      });
    }
    const checked = { ...input, customFields };

    const data: Record<string, unknown> = {};
    const previous: Record<string, Prisma.InputJsonValue | null> = {};
    const after: Record<string, Prisma.InputJsonValue | null> = {};
    for (const key of EDITABLE) {
      const value = checked[key];
      if (value === undefined || sameValue(value, before[key])) continue;
      // A Json column takes Prisma.DbNull, not a bare null, to store SQL NULL.
      data[key] = key === 'customFields' && value === null ? Prisma.DbNull : value;
      previous[key] = plain(before[key]);
      after[key] = plain(value);
    }
    // O8 (D-128): a save that changes nothing writes nothing (no bump: import undo reads updatedAt as "edited"), but
    // from an outdated copy it is still refused, as the same save would be had it changed a field.
    if (Object.keys(data).length === 0) {
      if (input.version !== undefined && input.version !== before.version) throw staleWrite(before);
      return before;
    }

    let count;
    try {
      ({ count } = await this.prisma.db.item.updateMany({
        where: { id, ...expectVersion(input.version) },
        data: { ...(data as Prisma.ItemUncheckedUpdateManyInput), ...BUMP_VERSION },
      }));
    } catch (error) {
      throw this.translate(error);
    }
    // The version condition is the only one that can miss here: the row exists (read above, items are never deleted
    // outside an import undo, which a re-read reports as NOT_FOUND).
    if (count === 0) throw staleWrite(await this.find(id));
    await this.audit.record({ action: 'ITEM_UPDATED', entity: 'Item', entityId: id, before: previous, after });
    return this.find(id);
  }

  private async find(id: string): Promise<ItemRow> {
    // RLS hides other companies' rows, so a foreign id is NOT_FOUND, never FORBIDDEN.
    const item = await this.prisma.db.item.findFirst({ where: { id }, select: ITEM_SELECT });
    if (!item) throw DomainException.notFound('item');
    return item;
  }

  /**
   * `$queryRaw` is not rewritten by the tenancy extension, so the company is stated
   * explicitly; RLS applies as well, so a foreign id locks nothing and reads as NOT_FOUND.
   * A missing lock must never read as a taken one. Same stated-predicate form as
   * `ValuationService.takeLock`, which locks the same row for a ledger write.
   */
  private async lockItem(id: string): Promise<void> {
    const { companyId } = currentTenant();
    const rows = await this.prisma.db.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "items"
      WHERE "companyId" = ${companyId}::uuid AND "id" = ${id}::uuid
      FOR UPDATE`;
    if (rows.length !== 1) throw DomainException.notFound('item');
  }

  /**
   * (companyId, code) is the only unique constraint an item write can trip, so the code comes from
   * the input, not from meta.target, which Postgres withholds from RLS-subject roles
   * (docs/DECISIONS.md D-004). A foreign-key violation can only be the (companyId, categoryId)
   * reference: a category that is missing or belongs to another company.
   */
  private translate(error: unknown): unknown {
    if (isUniqueViolation(error)) return DomainException.conflict(ERROR_CODES.ITEM_CODE_TAKEN);
    if (isForeignKeyViolation(error)) return DomainException.notFound('category');
    if (isCheckViolation(error, 'items_has_a_name')) return nameRequired();
    return error;
  }
}
