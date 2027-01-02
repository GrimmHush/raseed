import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AssetCondition,
  ERROR_CODES,
  dayInZone,
  dec,
  pageSize,
  roundMoney,
  type AssignAssetInput,
  type CreateAssetInput,
  type PageQuery,
  type ReturnAssetInput,
  type UpdateAssetInput,
} from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { isUniqueViolation } from '../catalog/catalog-errors';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { SYNC_LOCK_CLASS, type OnlineOutcome } from '../sync/sync-command-ledger.service';
import { currentTenant, requireUserId } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';

const ASSET_SELECT = {
  id: true,
  name: true,
  category: true,
  unitPrice: true,
  totalQty: true,
  notes: true,
  serialNumbers: true,
  active: true,
} satisfies Prisma.AssetSelect;

type AssetRow = Prisma.AssetGetPayload<{ select: typeof ASSET_SELECT }>;

const ASSIGNMENT_SELECT = {
  id: true,
  qty: true,
  projectId: true,
  personName: true,
  issuedAt: true,
  expectedReturn: true,
  returnedAt: true,
  condition: true,
  notes: true,
  returnNotes: true,
  issuedById: true,
  returnedById: true,
  project: { select: { name: true } },
  issuedBy: { select: { name: true } },
  returnedBy: { select: { name: true } },
} satisfies Prisma.AssetAssignmentSelect;

type AssignmentRow = Prisma.AssetAssignmentGetPayload<{ select: typeof ASSIGNMENT_SELECT }>;

/** Quantities of one asset's assignments, derived from the rows (D-028). */
interface Tally {
  outstanding: number;
  lost: number;
  byCondition: Record<string, number>;
}

const emptyTally = (): Tally => ({
  outstanding: 0,
  lost: 0,
  byCondition: Object.fromEntries(Object.values(AssetCondition).map((c) => [c, 0])),
});

/** A blank optional text field is stored as null, never as '' (the schemas already trim). */
function blankToNull(v: string | undefined): string | null | undefined {
  if (v === undefined) return undefined;
  return v.trim() === '' ? null : v;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A row made under a client's id that is there already, where RLS does not show it: another company's. Its id is not disclosed
 * further than that it cannot be used (D-246).
 */
function idTaken(error: unknown): never {
  if (isUniqueViolation(error)) throw DomainException.conflict(ERROR_CODES.SYNC_ID_CONFLICT);
  throw error;
}

/** The `(name, id)` an asset page ended at, opaque to the client. */
export function encodeAssetCursor(row: { name: string; id: string }): string {
  return Buffer.from(JSON.stringify([row.name, row.id])).toString('base64url');
}

/** The `(name, id)` a cursor names; a malformed one is 422 VALIDATION_FAILED on `cursor`, never a 500. */
export function decodeAssetCursor(cursor: string): { name: string; id: string } {
  try {
    const [name, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[];
    // A name longer than the column, holding a NUL or a lone surrogate (which Postgres text refuses), is no asset's.
    const valid =
      typeof name === 'string' && name.length <= 120 && !name.includes('\u0000') && Buffer.from(name, 'utf8').toString('utf8') === name;
    if (valid && typeof id === 'string' && UUID.test(id)) return { name, id };
  } catch {
    // falls through to the refusal below
  }
  throw new DomainException(ERROR_CODES.VALIDATION_FAILED, 422, { fields: [{ path: 'cursor', code: 'custom' }] });
}

function day(d: Date | null): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

function assignmentView(a: AssignmentRow) {
  return {
    id: a.id,
    qty: a.qty,
    projectId: a.projectId,
    projectName: a.project?.name ?? null,
    personName: a.personName,
    issuedAt: a.issuedAt.toISOString(),
    expectedReturn: day(a.expectedReturn),
    returnedAt: a.returnedAt?.toISOString() ?? null,
    condition: a.condition,
    notes: a.notes,
    returnNotes: a.returnNotes,
    issuedById: a.issuedById,
    issuedByName: a.issuedBy.name,
    returnedById: a.returnedById,
    returnedByName: a.returnedBy?.name ?? null,
  };
}

/**
 * Assets and their assignments (HANDOVER 7.7, D-028). Outstanding, lost and available are derived
 * on read from the assignment rows, never stored. Every write that depends on them first takes the
 * asset row lock, so two concurrent assigns cannot both see the same available quantity.
 */
@Injectable()
export class AssetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly audit: AuditService,
  ) {}

  /**
   * The asset screens (O4, D-107). A company-wide role sees every asset with the full figures. A STOREKEEPER or
   * ACCOUNTANT sees only the assets with at least one assignment in their home project, with outstanding and lost
   * counted from those assignments alone; `availableQty` and `value` need every project's assignments, so they are
   * not served (null) rather than served wrong.
   *
   * With `limit` or `cursor` (M15 Task 13, D-129) it is `{ assets, nextCursor }`: one keyset page in the same order,
   * `(name, id)` ascending, with the same scope and figures. With neither, the bare array, as before.
   */
  async list(query: PageQuery = {}) {
    const size = pageSize(query);
    if (size !== null) return this.page(size, query.cursor);
    const scope = this.projects.scopeFilter();
    if (scope.projectId === undefined) return this.register();
    const assets = await this.prisma.db.asset.findMany({
      where: { assignments: { some: scope } },
      select: ASSET_SELECT,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const tallies = await this.tallies(assets.map((a) => a.id), scope);
    return assets.map((a) => this.scopedView(a, tallies.get(a.id) ?? emptyTally()));
  }

  /** One page of `list`, keyed on `(name, id)` as the item list is (M15 Task 13 fix round 1). */
  private async page(size: number, cursor: string | undefined) {
    const scope = this.projects.scopeFilter();
    const scoped = scope.projectId !== undefined;
    const after = cursor === undefined ? null : decodeAssetCursor(cursor);
    const and: Prisma.AssetWhereInput[] = [];
    if (scoped) and.push({ assignments: { some: scope } });
    if (after) and.push({ OR: [{ name: { gt: after.name } }, { name: after.name, id: { gt: after.id } }] });
    const rows = await this.prisma.db.asset.findMany({
      where: { AND: and },
      select: ASSET_SELECT,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: size + 1,
    });
    const page = rows.slice(0, size);
    const last = page[page.length - 1];
    const tallies = await this.tallies(page.map((a) => a.id), scoped ? scope : {});
    return {
      assets: page.map((a) => (scoped ? this.scopedView(a, tallies.get(a.id) ?? emptyTally()) : this.view(a, tallies.get(a.id) ?? emptyTally()))),
      nextCursor: rows.length > page.length && last ? encodeAssetCursor(last) : null,
    };
  }

  /**
   * Every asset with the full figures, for a company-wide role only: the ASSETS report (D-038) and `list` for those
   * roles. Refuses a scoped role (FORBIDDEN) instead of trusting every caller to have checked.
   */
  async register() {
    if (this.projects.scopeFilter().projectId !== undefined) throw DomainException.forbidden();
    const assets = await this.prisma.db.asset.findMany({ select: ASSET_SELECT, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    const tallies = await this.tallies(assets.map((a) => a.id));
    return assets.map((a) => this.view(a, tallies.get(a.id) ?? emptyTally()));
  }

  /**
   * One asset and its history (D-028), scoped as `list` is (O4, D-107): for a STOREKEEPER or ACCOUNTANT, an asset with
   * no assignment in their home project is NOT_FOUND, the same answer as another company's, and only their project's
   * assignments are listed and counted.
   */
  async get(id: string) {
    const scope = this.projects.scopeFilter();
    const scoped = scope.projectId !== undefined;
    const asset = await this.prisma.db.asset.findFirst({
      where: { id, ...(scoped && { assignments: { some: scope } }) },
      select: ASSET_SELECT,
    });
    if (!asset) throw DomainException.notFound('asset');
    const tally = (await this.tallies([id], scope)).get(id) ?? emptyTally();
    const assignments = await this.prisma.db.assetAssignment.findMany({
      where: { assetId: id, ...scope },
      select: ASSIGNMENT_SELECT,
      orderBy: [{ issuedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    });
    return {
      ...(scoped ? this.scopedView(asset, tally) : this.view(asset, tally)),
      notes: asset.notes,
      serialNumbers: asset.serialNumbers,
      byCondition: tally.byCondition,
      assignments: assignments.map(assignmentView),
    };
  }

  /** Every asset name of the company, active or not (the ASSETS import's DUPLICATE_NAME warning, D-041). */
  async names(): Promise<string[]> {
    const rows = await this.prisma.db.asset.findMany({ select: { name: true } });
    return rows.map((r) => r.name);
  }

  /**
   * D-246: a `clientCommandId` becomes the asset's own id, so that the asset itself says whether it was made already: no
   * ledger row, which would need a new command type in the database. The lock makes a second request with the id wait for the
   * first. The asset is answered as it is now, and nothing is written.
   */
  async create(input: CreateAssetInput): Promise<OnlineOutcome<ReturnType<AssetsService['view']>>> {
    const id = input.clientCommandId?.toLowerCase();
    if (id !== undefined) {
      const key = `${currentTenant().companyId}:${id}`;
      await this.prisma.db.$executeRaw`SELECT pg_advisory_xact_lock(${SYNC_LOCK_CLASS}::int, hashtext(${key}))`;
      const made = await this.prisma.db.asset.findFirst({ where: { id }, select: ASSET_SELECT });
      if (made) return { replayed: true, result: this.view(made, (await this.tallies([id])).get(id) ?? emptyTally()) };
    }
    const row = await this.prisma.db.asset.create({
      data: tenantCreate<Prisma.AssetUncheckedCreateInput>({
        ...(id !== undefined && { id }),
        name: input.name,
        category: blankToNull(input.category) ?? null,
        unitPrice: input.unitPrice,
        totalQty: input.totalQty,
        notes: blankToNull(input.notes) ?? null,
        serialNumbers: input.serialNumbers ?? [],
      }),
      select: ASSET_SELECT,
    }).catch(idTaken);
    const view = this.view(row, emptyTally());
    await this.audit.record({
      action: 'ASSET_CREATED',
      entity: 'Asset',
      entityId: row.id,
      after: { name: row.name, category: row.category, unitPrice: view.unitPrice, totalQty: row.totalQty },
    });
    return { replayed: false, result: view };
  }

  async update(id: string, input: UpdateAssetInput) {
    await this.lockAsset(id);
    const before = await this.prisma.db.asset.findFirst({ where: { id }, select: ASSET_SELECT });
    if (!before) throw DomainException.notFound('asset');
    const tally = (await this.tallies([id])).get(id) ?? emptyTally();
    if (input.totalQty !== undefined && input.totalQty < tally.outstanding + tally.lost) {
      throw DomainException.conflict(ERROR_CODES.ASSET_QTY_BELOW_ASSIGNED, {
        outstanding: tally.outstanding,
        lost: tally.lost,
      });
    }
    const row = await this.prisma.db.asset.update({
      where: { id },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.category !== undefined && { category: blankToNull(input.category) }),
        ...(input.unitPrice !== undefined && { unitPrice: input.unitPrice }),
        ...(input.totalQty !== undefined && { totalQty: input.totalQty }),
        ...(input.notes !== undefined && { notes: blankToNull(input.notes) }),
        ...(input.serialNumbers !== undefined && { serialNumbers: input.serialNumbers }),
        ...(input.active !== undefined && { active: input.active }),
      },
      select: ASSET_SELECT,
    });
    const view = this.view(row, tally);
    await this.audit.record({
      action: 'ASSET_UPDATED',
      entity: 'Asset',
      entityId: id,
      before: {
        name: before.name,
        category: before.category,
        unitPrice: before.unitPrice.toString(),
        totalQty: before.totalQty,
        active: before.active,
      },
      after: { name: row.name, category: row.category, unitPrice: view.unitPrice, totalQty: row.totalQty, active: row.active },
    });
    return view;
  }

  /** A `clientCommandId` is the assignment's own id, as in `create`; the asset's lock is the one that makes a second request wait. */
  async assign(assetId: string, input: AssignAssetInput): Promise<OnlineOutcome<ReturnType<typeof assignmentView>>> {
    await this.lockAsset(assetId);
    const asset = await this.prisma.db.asset.findFirst({ where: { id: assetId }, select: ASSET_SELECT });
    if (!asset) throw DomainException.notFound('asset');
    const id = input.clientCommandId?.toLowerCase();
    if (id !== undefined) {
      const made = await this.prisma.db.assetAssignment.findFirst({ where: { id, assetId }, select: ASSIGNMENT_SELECT });
      if (made) return { replayed: true, result: assignmentView(made) };
    }
    // Decided under the asset lock, so a concurrent deactivation cannot slip an assignment past it.
    if (!asset.active) throw DomainException.conflict(ERROR_CODES.ASSET_INACTIVE, { assetId });
    if (input.projectId !== undefined) await this.projects.assertWritable(input.projectId);

    const tally = (await this.tallies([assetId])).get(assetId) ?? emptyTally();
    const available = asset.totalQty - tally.outstanding - tally.lost;
    if (input.qty > available) {
      throw DomainException.conflict(ERROR_CODES.ASSET_INSUFFICIENT_QTY, { available });
    }
    const userId = requireUserId();
    const row = await this.prisma.db.assetAssignment.create({
      data: tenantCreate<Prisma.AssetAssignmentUncheckedCreateInput>({
        ...(id !== undefined && { id }),
        assetId,
        qty: input.qty,
        projectId: input.projectId ?? null,
        personName: input.personName ?? null,
        issuedAt: input.issuedAt,
        expectedReturn: input.expectedReturn ? new Date(`${input.expectedReturn}T00:00:00.000Z`) : null,
        notes: blankToNull(input.notes) ?? null,
        issuedById: userId,
      }),
      select: ASSIGNMENT_SELECT,
    }).catch(idTaken);
    await this.audit.record({
      action: 'ASSET_ASSIGNED',
      entity: 'AssetAssignment',
      entityId: row.id,
      after: { assetId, qty: row.qty, projectId: row.projectId, personName: row.personName },
    });
    return { replayed: false, result: assignmentView(row) };
  }

  /**
   * Lock order: the asset row, then the assignment (D-028). Whole-assignment only. An inactive
   * asset still takes returns: deactivation stops new assignments, not the closing of old ones.
   */
  async returnAssignment(id: string, input: ReturnAssetInput) {
    const found = await this.prisma.db.assetAssignment.findFirst({ where: { id }, select: { assetId: true } });
    if (!found) throw DomainException.notFound('asset assignment');
    await this.lockAsset(found.assetId);
    await this.lockAssignment(id);
    const current = await this.prisma.db.assetAssignment.findFirst({ where: { id }, select: { returnedAt: true, issuedAt: true } });
    if (!current) throw DomainException.notFound('asset assignment');
    if (current.returnedAt !== null) {
      throw DomainException.conflict(ERROR_CODES.ASSET_ASSIGNMENT_RETURNED, { assignmentId: id });
    }
    // D-236: by company day, as the screen asks for it: a return on the day it was handed out is right at any hour.
    const { timezone } = await this.prisma.db.company.findFirstOrThrow({ select: { timezone: true } });
    if (dayInZone(input.returnedAt, timezone) < dayInZone(current.issuedAt, timezone)) {
      throw new DomainException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.UNPROCESSABLE_ENTITY, {
        fields: [{ path: 'returnedAt', code: 'custom' }],
      });
    }

    const userId = requireUserId();
    const row = await this.prisma.db.assetAssignment.update({
      where: { id },
      data: {
        returnedAt: input.returnedAt,
        condition: input.condition,
        returnedById: userId,
        // The issue's notes stay as written; the return's go in their own column (D-028).
        ...(input.notes !== undefined && { returnNotes: blankToNull(input.notes) }),
      },
      select: ASSIGNMENT_SELECT,
    });
    await this.audit.record({
      action: 'ASSET_RETURNED',
      entity: 'AssetAssignment',
      entityId: id,
      after: { assetId: found.assetId, qty: row.qty, condition: row.condition },
    });
    return assignmentView(row);
  }

  private view(a: AssetRow, t: Tally) {
    const price = dec(a.unitPrice.toString());
    return {
      id: a.id,
      name: a.name,
      category: a.category,
      unitPrice: price.toString(),
      totalQty: a.totalQty,
      outstandingQty: t.outstanding,
      lostQty: t.lost,
      availableQty: a.totalQty - t.outstanding - t.lost,
      value: roundMoney(price.times(a.totalQty - t.lost)).toString(),
      active: a.active,
    };
  }

  /** `view` for a STOREKEEPER or ACCOUNTANT (O4, D-107): the tally is their project's; available and value are not served. */
  private scopedView(a: AssetRow, t: Tally) {
    return { ...this.view(a, t), availableQty: null, value: null };
  }

  /**
   * Outstanding quantity (no return yet) and returned quantity per condition, per asset. `scope` (O4) narrows it to
   * one project's assignments; the writes never pass one, since their checks need every project's.
   */
  private async tallies(assetIds: string[], scope: { projectId?: string } = {}): Promise<Map<string, Tally>> {
    const result = new Map<string, Tally>();
    if (assetIds.length === 0) return result;
    const groups = await this.prisma.db.assetAssignment.groupBy({
      by: ['assetId', 'condition'],
      where: { assetId: { in: assetIds }, ...scope },
      _sum: { qty: true },
    });
    for (const g of groups) {
      const tally = result.get(g.assetId) ?? emptyTally();
      const qty = g._sum.qty ?? 0;
      if (g.condition === null) tally.outstanding += qty;
      else {
        tally.byCondition[g.condition] = (tally.byCondition[g.condition] ?? 0) + qty;
        if (g.condition === AssetCondition.LOST) tally.lost += qty;
      }
      result.set(g.assetId, tally);
    }
    return result;
  }

  /** The asset row lock. The companyId is explicit as well as RLS: a foreign id reads as NOT_FOUND. */
  private async lockAsset(id: string): Promise<void> {
    const { companyId } = currentTenant();
    const locked = await this.prisma.db.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "assets"
      WHERE "companyId" = ${companyId}::uuid AND "id" = ${id}::uuid
      FOR UPDATE`;
    if (locked.length !== 1) throw DomainException.notFound('asset');
  }

  private async lockAssignment(id: string): Promise<void> {
    const { companyId } = currentTenant();
    const locked = await this.prisma.db.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "asset_assignments"
      WHERE "companyId" = ${companyId}::uuid AND "id" = ${id}::uuid
      FOR UPDATE`;
    if (locked.length !== 1) throw DomainException.notFound('asset assignment');
  }
}
