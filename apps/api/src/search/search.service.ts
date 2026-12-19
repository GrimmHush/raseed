import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  dayInZone,
  GLOBAL_SEARCH_GROUP_LIMIT,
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
  docNo: string;
  status: TransferStatusValue;
  occurredAt: Date;
  fromProjectName: string;
  toProjectName: string;
}
interface MovementRow {
  id: string;
  docNo: string;
  type: MovementTypeValue;
  occurredAt: Date;
  itemId: string;
  itemCode: string;
  itemNameEn: string | null;
  itemNameAr: string | null;
  projectId: string;
  projectName: string;
}

/**
 * The manager's global search (M23-b): items by code or name, transfers and receipts-and-other-movements by the start
 * of their document number, five of each. Every query is raw SQL on `this.prisma.db`, which the tenancy extension does
 * not rewrite, so each one states the company itself (RLS applies as well), as `ItemsService.searchIds` does.
 */
@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  async search(query: GlobalSearchQuery): Promise<GlobalSearchResponse> {
    const { companyId } = currentTenant();
    const { timezone } = await this.prisma.db.company.findFirstOrThrow({ select: { timezone: true } });
    const items = await this.items(companyId, query.q);
    const transfers = await this.transfers(companyId, query.q);
    const movements = await this.movements(companyId, query.q);
    return {
      items,
      transfers: transfers.map((t) => ({
        id: t.id,
        docNo: t.docNo,
        status: t.status,
        fromProjectName: t.fromProjectName,
        toProjectName: t.toProjectName,
        day: dayInZone(t.occurredAt, timezone),
      })),
      movements: movements.map((m) => ({
        id: m.id,
        docNo: m.docNo,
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

/**
 * The document-number queries, exported so `schema-indexes.e2e-spec.ts` explains the text production runs. No index
 * serves the `lower("docNo") LIKE` match: as `raseed_app` under RLS `lower(text)` and `textlike` are not leakproof, so
 * the condition is a filter over the tenant's rows reached through a `companyId` index (D-195, M25 Task 2).
 */
export const transfersQuery = (companyId: string, pattern: string): Prisma.Sql => Prisma.sql`
      SELECT t."id", t."docNo", t."status"::text AS "status", t."occurredAt",
             pf."name" AS "fromProjectName", pt."name" AS "toProjectName"
      FROM "transfers" t
      JOIN "projects" pf ON pf."companyId" = t."companyId" AND pf."id" = t."fromProjectId"
      JOIN "projects" pt ON pt."companyId" = t."companyId" AND pt."id" = t."toProjectId"
      WHERE t."companyId" = ${companyId}::uuid
        AND t."docNo" IS NOT NULL AND lower(t."docNo") LIKE ${pattern}
      ORDER BY t."occurredAt" DESC, t."id" DESC
      LIMIT ${GLOBAL_SEARCH_GROUP_LIMIT}`;

export const movementsQuery = (companyId: string, pattern: string): Prisma.Sql => Prisma.sql`
      SELECT m."id", m."docNo", m."type"::text AS "type", m."occurredAt",
             i."id" AS "itemId", i."code" AS "itemCode", i."nameEn" AS "itemNameEn", i."nameAr" AS "itemNameAr",
             p."id" AS "projectId", p."name" AS "projectName"
      FROM "movements" m
      JOIN "items" i ON i."companyId" = m."companyId" AND i."id" = m."itemId"
      JOIN "projects" p ON p."companyId" = m."companyId" AND p."id" = m."projectId"
      WHERE m."companyId" = ${companyId}::uuid
        AND m."docNo" IS NOT NULL AND lower(m."docNo") LIKE ${pattern}
        AND NOT m."voided" AND m."type" <> 'VOID' AND m."transferLineId" IS NULL
      ORDER BY m."occurredAt" DESC, m."id" DESC
      LIMIT ${GLOBAL_SEARCH_GROUP_LIMIT}`;
