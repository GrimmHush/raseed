import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  dayInZone,
  GLOBAL_SEARCH_GROUP_LIMIT,
  noteReference,
  searchFold,
  type GlobalSearchQuery,
  type GlobalSearchResponse,
  type MovementTypeValue,
  type TransferStatusValue,
} from '@raseed/shared';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import { likeContains, likePrefix } from './like';

interface ItemRow {
  id: string;
  code: string;
  nameEn: string | null;
  nameAr: string | null;
  active: boolean;
}
interface TransferRow {
  id: string;
  docNo: string | null;
  status: TransferStatusValue;
  occurredAt: Date;
  fromProjectName: string;
  toProjectName: string;
}
interface MovementRow {
  id: string;
  docNo: string | null;
  documentId: string | null;
  voided: boolean;
  type: MovementTypeValue;
  occurredAt: Date;
  itemId: string;
  itemCode: string;
  itemNameEn: string | null;
  itemNameAr: string | null;
  projectId: string;
  projectName: string;
}

/** The ids a printed reference (D-244) can stand for, as the first and last of them; null for any other term. */
export function referenceRange(q: string): { from: string; to: string } | null {
  if (!/^[0-9a-f]{8}$/i.test(q)) return null;
  const start = q.toLowerCase();
  return { from: `${start}-0000-0000-0000-000000000000`, to: `${start}-ffff-ffff-ffff-ffffffffffff` };
}

/** What the reference found, then the rest: eight such characters may also begin a document number. */
function withReferenced<T extends { id: string }>(referenced: readonly T[], others: readonly T[]): { row: T; referenced: boolean }[] {
  const ids = new Set(referenced.map((r) => r.id));
  return [...referenced.map((row) => ({ row, referenced: true })), ...others.filter((r) => !ids.has(r.id)).map((row) => ({ row, referenced: false }))];
}

/**
 * The manager's global search (M23-b): items by code or name, transfers and receipts-and-other-movements by the start
 * of their document number, five of each, and by the reference of a printed note (D-244). Every query is raw SQL on
 * `this.prisma.db`, which the tenancy extension does not rewrite, so each one states the company itself (RLS applies as
 * well), as `ItemsService.searchIds` does.
 */
@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  async search(query: GlobalSearchQuery): Promise<GlobalSearchResponse> {
    const { companyId } = currentTenant();
    const { timezone } = await this.prisma.db.company.findFirstOrThrow({ select: { timezone: true } });
    const items = await this.items(companyId, query.q);
    const range = referenceRange(query.q);
    const transfers = withReferenced(
      range ? await this.prisma.db.$queryRaw<TransferRow[]>(transferReferenceQuery(companyId, range)) : [],
      await this.transfers(companyId, query.q),
    );
    const movements = withReferenced(
      range ? await this.prisma.db.$queryRaw<MovementRow[]>(movementReferenceQuery(companyId, range)) : [],
      await this.movements(companyId, query.q),
    );
    return {
      items,
      transfers: transfers.map(({ row: t, referenced }) => ({
        id: t.id,
        docNo: t.docNo,
        reference: referenced ? noteReference(t.id) : null,
        status: t.status,
        fromProjectName: t.fromProjectName,
        toProjectName: t.toProjectName,
        day: dayInZone(t.occurredAt, timezone),
      })),
      movements: movements.map(({ row: m, referenced }) => ({
        id: m.id,
        docNo: m.docNo,
        reference: referenced ? noteReference(m.documentId ?? m.id) : null,
        voided: m.voided,
        type: m.type,
        itemId: m.itemId,
        itemCode: m.itemCode,
        itemNameEn: m.itemNameEn,
        itemNameAr: m.itemNameAr,
        projectId: m.projectId,
        projectName: m.projectName,
        day: dayInZone(m.occurredAt, timezone),
      })),
    };
  }

  /**
   * Code, English name or Arabic name contains the folded term (the one search fold, M12: `searchFold` and its SQL
   * twin `raseed_search_fold`), code matches that start with the term first. A term that folds to nothing finds
   * nothing rather than every item. Inactive items are included; the row says so.
   */
  private async items(companyId: string, q: string): Promise<ItemRow[]> {
    const folded = searchFold(q);
    if (!folded) return [];
    const contains = likeContains(folded);
    const prefix = likePrefix(folded);
    return this.prisma.db.$queryRaw<ItemRow[]>`
      SELECT "id", "code", "nameEn", "nameAr", "active" FROM "items"
      WHERE "companyId" = ${companyId}::uuid
        AND (raseed_search_fold("code") LIKE ${contains}
          OR raseed_search_fold("nameEn") LIKE ${contains}
          OR raseed_search_fold("nameAr") LIKE ${contains})
      ORDER BY (raseed_search_fold("code") LIKE ${prefix}) DESC, "code", "id"
      LIMIT ${GLOBAL_SEARCH_GROUP_LIMIT}`;
  }

  /** The document number starts with the term, in any case (`transfersQuery`). */
  private async transfers(companyId: string, q: string): Promise<TransferRow[]> {
    return this.prisma.db.$queryRaw<TransferRow[]>(transfersQuery(companyId, likePrefix(q)));
  }

  /**
   * Movements by document number. A voided row, a VOID row and a transfer's own movements (the transfer is found in
   * its own group) are left out; a correction's replacement stays (`movementsQuery`).
   */
  private async movements(companyId: string, q: string): Promise<MovementRow[]> {
    return this.prisma.db.$queryRaw<MovementRow[]>(movementsQuery(companyId, likePrefix(q)));
  }
}

const TRANSFER_ROWS = Prisma.sql`
      SELECT t."id", t."docNo", t."status"::text AS "status", t."occurredAt",
             pf."name" AS "fromProjectName", pt."name" AS "toProjectName"
      FROM "transfers" t
      JOIN "projects" pf ON pf."companyId" = t."companyId" AND pf."id" = t."fromProjectId"
      JOIN "projects" pt ON pt."companyId" = t."companyId" AND pt."id" = t."toProjectId"`;

const MOVEMENT_ROWS = Prisma.sql`
      SELECT m."id", m."docNo", m."documentId", m."voided", m."type"::text AS "type", m."occurredAt",
             i."id" AS "itemId", i."code" AS "itemCode", i."nameEn" AS "itemNameEn", i."nameAr" AS "itemNameAr",
             p."id" AS "projectId", p."name" AS "projectName"
      FROM "movements" m
      JOIN "items" i ON i."companyId" = m."companyId" AND i."id" = m."itemId"
      JOIN "projects" p ON p."companyId" = m."companyId" AND p."id" = m."projectId"`;

/**
 * The document-number queries, exported so `schema-indexes.e2e-spec.ts` explains the text production runs. No index
 * serves the `lower("docNo") LIKE` match: as `raseed_app` under RLS `lower(text)` and `textlike` are not leakproof, so
 * the condition is a filter over the tenant's rows reached through a `companyId` index (D-195, M25 Task 2).
 */
export const transfersQuery = (companyId: string, pattern: string): Prisma.Sql => Prisma.sql`
      ${TRANSFER_ROWS}
      WHERE t."companyId" = ${companyId}::uuid
        AND t."docNo" IS NOT NULL AND lower(t."docNo") LIKE ${pattern}
      ORDER BY t."occurredAt" DESC, t."id" DESC
      LIMIT ${GLOBAL_SEARCH_GROUP_LIMIT}`;

export const movementsQuery = (companyId: string, pattern: string): Prisma.Sql => Prisma.sql`
      ${MOVEMENT_ROWS}
      WHERE m."companyId" = ${companyId}::uuid
        AND m."docNo" IS NOT NULL AND lower(m."docNo") LIKE ${pattern}
        AND NOT m."voided" AND m."type" <> 'VOID' AND m."transferLineId" IS NULL
      ORDER BY m."occurredAt" DESC, m."id" DESC
      LIMIT ${GLOBAL_SEARCH_GROUP_LIMIT}`;

/**
 * By the reference of a printed note (D-244): a range of ids, which the unique (companyId, id) and, for an entry of several
 * items, the (companyId, documentId) indexes serve, as uuid comparisons are leakproof (`schema-indexes.e2e-spec.ts`).
 */
export const transferReferenceQuery = (companyId: string, { from, to }: { from: string; to: string }): Prisma.Sql => Prisma.sql`
      ${TRANSFER_ROWS}
      WHERE t."companyId" = ${companyId}::uuid AND t."id" >= ${from}::uuid AND t."id" <= ${to}::uuid
      ORDER BY t."occurredAt" DESC, t."id" DESC
      LIMIT ${GLOBAL_SEARCH_GROUP_LIMIT}`;

/**
 * A voided receipt or issue is found too, since its paper is still around: a single one that was corrected is found by its
 * first reference this way, and its card shows the correction. A corrected line of several is left out, as its replacement
 * has the same reference. The lines of one entry come in the order they were entered.
 */
export const movementReferenceQuery = (companyId: string, { from, to }: { from: string; to: string }): Prisma.Sql => Prisma.sql`
      ${MOVEMENT_ROWS}
      WHERE m."companyId" = ${companyId}::uuid
        AND m."id" IN (
          SELECT "id" FROM "movements" WHERE "companyId" = ${companyId}::uuid AND "id" >= ${from}::uuid AND "id" <= ${to}::uuid
          UNION
          SELECT "id" FROM "movements" WHERE "companyId" = ${companyId}::uuid AND "documentId" >= ${from}::uuid AND "documentId" <= ${to}::uuid)
        AND m."type" IN ('RECEIPT', 'ISSUE')
        AND (m."documentId" IS NULL OR NOT EXISTS (
          SELECT 1 FROM "movements" r WHERE r."companyId" = m."companyId" AND r."replacesMovementId" = m."id"))
      ORDER BY m."occurredAt" DESC, m."createdAt", m."id"
      LIMIT ${GLOBAL_SEARCH_GROUP_LIMIT}`;
