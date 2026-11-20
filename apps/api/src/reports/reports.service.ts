import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ERROR_CODES,
  MovementType,
  ReportId,
  Role,
  dec,
  zonedDayBounds,
  type Decimal,
  type LocaleValue,
  type ReportQuery,
  type RoleValue,
} from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { EFFECTIVE_MIN_QTY_SQL } from '../item-settings/item-settings.service';
import { combineBalances, inTransitQtyByItem, type Balance } from '../movements/stock-figures';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { currentTenant } from '../tenancy/tenant-context';
import { localName, reportLabels, toLocale, type ColumnKey, type ReportLabels } from './report-labels';
import { ReportLimits } from './report-limits';
import type { ReportColumn, ReportColumnKind, ReportFilters, ReportIdValue, ReportResult } from './report.types';

const ALL_ROLES: readonly RoleValue[] = [Role.STOREKEEPER, Role.ACCOUNTANT, Role.STORES_MANAGER, Role.MANAGEMENT];
const FINANCIAL: readonly RoleValue[] = [Role.ACCOUNTANT, Role.STORES_MANAGER, Role.MANAGEMENT];

/**
 * D-031: which roles may run each report at all. WHICH projects they see is the scope rule
 * (`ProjectAccessService.resolveReadScope`): a scoped role names its home project; only a company-wide role may ask for
 * every project at once.
 */
export const REPORT_ROLES: Record<ReportIdValue, readonly RoleValue[]> = {
  [ReportId.STOCK_ON_HAND]: ALL_ROLES,
  [ReportId.STOCK_VALUATION]: FINANCIAL,
  [ReportId.MOVERS]: FINANCIAL,
  [ReportId.CONSUMPTION]: FINANCIAL,
  [ReportId.PLAN_VS_ACTUAL]: ALL_ROLES,
  [ReportId.TRANSFERS]: ALL_ROLES,
  [ReportId.RETURNS]: ALL_ROLES,
  [ReportId.AUDIT_LOG]: [Role.MANAGEMENT],
};

type Row = Record<string, string | null>;

/** D-030: a result above the cap is refused with its size, never truncated. */
export function assertWithinLimit(count: number, limit: number): void {
  if (count > limit) {
    throw new DomainException(ERROR_CODES.REPORT_TOO_LARGE, HttpStatus.UNPROCESSABLE_ENTITY, { count, limit });
  }
}

export interface MoverInput {
  itemId: string;
  code: string;
  issues: number;
  issuedQty: Decimal;
  issuedValue: Decimal;
}

/**
 * D-032's movers order: issue count descending, then issued quantity descending, then code. Items
 * with no issue in the period follow, by code. FAST is the top half of the items that were issued
 * (rounded up); SLOW is the rest of that list plus every zero-issue item.
 */
export function rankMovers<T extends MoverInput>(rows: readonly T[]): (T & { rank: number; section: 'FAST' | 'SLOW' })[] {
  const byCode = (a: T, b: T) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);
  const issued = rows
    .filter((r) => r.issues > 0)
    .sort((a, b) => b.issues - a.issues || b.issuedQty.comparedTo(a.issuedQty) || byCode(a, b));
  const idle = rows.filter((r) => r.issues === 0).sort(byCode);
  const fast = Math.ceil(issued.length / 2);
  return [...issued, ...idle].map((r, i) => ({
    ...r,
    rank: i + 1,
    section: r.issues > 0 && i < fast ? 'FAST' : 'SLOW',
  }));
}

/**
 * Closes each run of rows sharing `keyOf` with the row `subtotal` builds from that run (rows
 * arrive sorted by the key), so a renderer never sums (D-030).
 */
export function withRunSubtotals<T, S>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  item: (row: T) => S,
  subtotal: (run: readonly T[]) => S,
): S[] {
  const out: S[] = [];
  let run: T[] = [];
  for (const r of rows) {
    if (run.length > 0 && keyOf(run[0]!) !== keyOf(r)) {
      out.push(subtotal(run));
      run = [];
    }
    run.push(r);
    out.push(item(r));
  }
  if (run.length > 0) out.push(subtotal(run));
  return out;
}

/** Valuation's form of `withRunSubtotals`: a value subtotal per category, plus the grand total. */
export function withCategorySubtotals<T extends { categoryId: string; category: string | null; value: Decimal }, S>(
  rows: readonly T[],
  item: (row: T) => S,
  subtotal: (category: string | null, categoryId: string, value: Decimal) => S,
): { rows: S[]; total: Decimal } {
  const out = withRunSubtotals(
    rows,
    (r) => r.categoryId,
    item,
    (run) => subtotal(run[0]!.category, run[0]!.categoryId, sum(run.map((r) => r.value))),
  );
  return { rows: out, total: sum(rows.map((r) => r.value)) };
}

interface BalanceRow {
  projectId: string;
  itemId: string;
  qty: Prisma.Decimal;
  avgCost: Prisma.Decimal;
  value: Prisma.Decimal;
  code: string;
  nameEn: string | null;
  nameAr: string | null;
  unit: string;
  categoryId: string;
  categoryNameEn: string | null;
  categoryNameAr: string | null;
  minQty: Prisma.Decimal | null;
  belowMin: boolean;
}

/** One item's stock line: one project's balance, or the consolidated one. */
interface StockLine extends Balance {
  itemId: string;
  code: string;
  nameEn: string | null;
  nameAr: string | null;
  unit: string;
  categoryId: string;
  categoryNameEn: string | null;
  categoryNameAr: string | null;
  minQty: Decimal | null;
  belowMin: boolean;
}

interface Ctx {
  id: ReportIdValue;
  locale: LocaleValue;
  labels: ReportLabels;
  /** The one project in scope, or null for every project of the company. */
  scope: string | null;
  filters: ReportFilters;
  /** The period's first and last instants in the company zone (D-024); null for an "as of now" report. */
  period: { start: Date; end: Date } | null;
}

const toDec = (v: Prisma.Decimal | null | undefined) => dec(v?.toString() ?? 0);
const str = (v: Decimal | Prisma.Decimal | number) => v.toString();

/**
 * The report engine (D-030): one method per report, each returning the one `ReportResult` that
 * the screen, Excel and PDF all render. Every figure is read from what already computes it:
 * balances and values from `item_balances` (written by the valuation engine, never recomputed
 * here), minimums from `EFFECTIVE_MIN_QTY_SQL`, in-transit from `inTransitQtyByItem`, the D-026
 * attribution of returns from the same source-issue join as plan actuals.
 *
 * Reads run on the tenant-scoped client inside the request transaction, so RLS applies; the raw
 * queries also carry an explicit companyId on every table they join.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly limits: ReportLimits,
  ) {}

  /** The requesting user's stored language (HANDOVER section 12: exports follow it). */
  async callerLocale(): Promise<LocaleValue> {
    const { userId } = currentTenant();
    const user = await this.prisma.db.user.findFirst({
      where: { id: userId },
      select: { locale: true },
    });
    return toLocale(user?.locale);
  }

  async run(id: ReportIdValue, query: ReportQuery, locale: LocaleValue): Promise<ReportResult> {
    const { role } = currentTenant();
    if (role === null || !REPORT_ROLES[id].includes(role)) throw DomainException.forbidden();
    const { projectId: scope, projectName } = await this.projects.resolveReadScope(query.projectId);
    let period: Ctx['period'] = null;
    if (query.from && query.to) {
      const { timezone } = await this.prisma.db.company.findFirstOrThrow({
        select: { timezone: true },
      });
      period = {
        start: zonedDayBounds(query.from, timezone).start,
        end: zonedDayBounds(query.to, timezone).end,
      };
    }
    const ctx: Ctx = {
      id,
      locale,
      labels: reportLabels(locale),
      scope,
      period,
      filters: {
        from: query.from ?? null,
        to: query.to ?? null,
        projectId: scope,
        projectName,
      },
    };

    let body: Pick<ReportResult, 'columns' | 'rows' | 'totals' | 'sections'>;
    switch (id) {
      case ReportId.STOCK_ON_HAND:
        body = await this.stockOnHand(ctx);
        break;
      case ReportId.STOCK_VALUATION:
        body = await this.stockValuation(ctx);
        break;
      case ReportId.MOVERS:
        body = await this.movers(ctx);
        break;
      case ReportId.CONSUMPTION:
        body = await this.consumption(ctx);
        break;
      default:
        // PLAN_VS_ACTUAL, TRANSFERS, RETURNS and AUDIT_LOG arrive with M3b Task 3.
        throw DomainException.notFound('report');
    }
    assertWithinLimit(body.rows.length, this.limits.maxRows());

    return {
      id,
      title: ctx.labels.titles[id],
      filters: ctx.filters,
      generatedAt: new Date().toISOString(),
      locale,
      ...body,
      provisional: await this.provisional(scope),
    };
  }

  /** Stock on hand (D-032): as of now, per project with minimums, or consolidated with in-transit. Sorted by item code. */
  private async stockOnHand(ctx: Ctx) {
    const lines = await this.stockLines(ctx.scope);
    if (ctx.scope) {
      const rows = lines.map((l) => ({
        ...this.itemCells(ctx, l),
        qty: str(l.qty),
        avgCost: str(l.avgCost),
        value: str(l.value),
        minQty: l.minQty === null ? null : str(l.minQty),
        belowMin: l.belowMin ? ctx.labels.words.belowMin : null,
      }));
      return {
        columns: this.columns(ctx, [
          ['code', 'text'],
          ['name', 'text'],
          ['unit', 'text'],
          ['qty', 'qty'],
          ['avgCost', 'money'],
          ['value', 'money'],
          ['minQty', 'qty'],
          ['belowMin', 'text'],
        ]),
        rows,
        totals: { value: str(sum(lines.map((l) => l.value))) },
      };
    }

    // The consolidated view also lists an item whose only stock is on the road.
    const transit = await inTransitQtyByItem(this.prisma.db, null);
    const held = new Set(lines.map((l) => l.itemId));
    const roadOnly = await this.itemInfo([...transit.keys()].filter((id) => !held.has(id)));
    const all = [
      ...lines,
      ...roadOnly.map((i) => ({
        ...i,
        qty: dec(0),
        avgCost: dec(0),
        value: dec(0),
        minQty: null,
        belowMin: false,
      })),
    ].sort((a, b) => compare(a.code, b.code));
    return {
      columns: this.columns(ctx, [
        ['code', 'text'],
        ['name', 'text'],
        ['unit', 'text'],
        ['qty', 'qty'],
        ['avgCost', 'money'],
        ['value', 'money'],
        ['inTransitQty', 'qty'],
      ]),
      rows: all.map((l) => ({
        ...this.itemCells(ctx, l),
        qty: str(l.qty),
        avgCost: str(l.avgCost),
        value: str(l.value),
        inTransitQty: str(transit.get(l.itemId) ?? dec(0)),
      })),
      totals: { value: str(sum(all.map((l) => l.value))) },
    };
  }

  /** Stock valuation (D-032): stock lines by category (name order, then item code), a subtotal per category, a grand total. */
  private async stockValuation(ctx: Ctx) {
    const lines = (await this.stockLines(ctx.scope))
      .map((l) => ({
        ...l,
        category: localName(ctx.locale, {
          nameEn: l.categoryNameEn,
          nameAr: l.categoryNameAr,
        }),
      }))
      .sort((a, b) => compare(a.category ?? '', b.category ?? '') || compare(a.categoryId, b.categoryId) || compare(a.code, b.code));
    const { rows, total } = withCategorySubtotals<(typeof lines)[number], Row>(
      lines,
      (r) => ({
        rowKind: 'ITEM',
        categoryId: r.categoryId,
        category: r.category,
        ...this.itemCells(ctx, r),
        qty: str(r.qty),
        avgCost: str(r.avgCost),
        value: str(r.value),
      }),
      (category, categoryId, value) => ({
        rowKind: 'SUBTOTAL',
        categoryId,
        category,
        itemId: null,
        code: null,
        name: ctx.labels.words.subtotal,
        nameEn: null,
        nameAr: null,
        unit: null,
        qty: null,
        avgCost: null,
        value: str(value),
      }),
    );
    return {
      columns: this.columns(ctx, [
        ['category', 'text'],
        ['code', 'text'],
        ['name', 'text'],
        ['unit', 'text'],
        ['qty', 'qty'],
        ['avgCost', 'money'],
        ['value', 'money'],
      ]),
      rows,
      totals: { value: str(total) },
    };
  }

  /**
   * Fast/slow movers (D-032): per item, the live ISSUE rows in the period, their quantity and
   * value, ranked by `rankMovers`. Items with stock now and no issue in the period are listed too.
   */
  private async movers(ctx: Ctx) {
    const { companyId } = currentTenant();
    const { start, end } = ctx.period!;
    const forProject = ctx.scope ? Prisma.sql`AND m."projectId" = ${ctx.scope}::uuid` : Prisma.empty;
    const issued = await this.prisma.db.$queryRaw<
      {
        itemId: string;
        issues: number;
        issuedQty: Prisma.Decimal;
        issuedValue: Prisma.Decimal;
      }[]
    >`
      SELECT m."itemId", count(*)::int AS issues, sum(m."qty") AS "issuedQty", COALESCE(sum(m."totalValue"), 0) AS "issuedValue"
      FROM "movements" m
      WHERE m."companyId" = ${companyId}::uuid ${forProject}
        AND m."type" = 'ISSUE' AND m."voided" = false
        AND m."occurredAt" >= ${start} AND m."occurredAt" <= ${end}
      GROUP BY m."itemId"`;
    const stock = await this.prisma.db.itemBalance.groupBy({
      by: ['itemId'],
      where: ctx.scope ? { projectId: ctx.scope } : {},
      _sum: { qty: true },
    });
    const stockOf = new Map(stock.map((s) => [s.itemId, toDec(s._sum.qty)]));
    const byItem = new Map(issued.map((r) => [r.itemId, r]));
    const ids = new Set([...byItem.keys(), ...[...stockOf].filter(([, q]) => q.greaterThan(0)).map(([id]) => id)]);
    const info = await this.itemInfo([...ids]);

    const ranked = rankMovers(
      info.map((i) => {
        const r = byItem.get(i.itemId);
        return {
          ...i,
          issues: r?.issues ?? 0,
          issuedQty: toDec(r?.issuedQty),
          issuedValue: toDec(r?.issuedValue),
        };
      }),
    );
    return {
      columns: this.columns(ctx, [
        ['rank', 'int'],
        ['code', 'text'],
        ['name', 'text'],
        ['unit', 'text'],
        ['issues', 'int'],
        ['issuedQty', 'qty'],
        ['issuedValue', 'money'],
        ['stockQty', 'qty'],
      ]),
      rows: ranked.map((r) => ({
        section: r.section,
        rank: str(r.rank),
        ...this.itemCells(ctx, r),
        issues: str(r.issues),
        issuedQty: str(r.issuedQty),
        issuedValue: str(r.issuedValue),
        stockQty: str(stockOf.get(r.itemId) ?? dec(0)),
      })),
      sections: [
        { key: 'FAST', label: ctx.labels.words.fast },
        { key: 'SLOW', label: ctx.labels.words.slow },
      ],
    };
  }

  /**
   * Consumption by project, block and element (D-032): live issues minus live returns from site
   * in the period, per project, block, element and item. A return takes its source issue's block
   * and element through the same LEFT JOIN as plan actuals (D-026), so an unsourced return carries
   * none. Grouped by the stored canonical tags. Values: the issue's totalValue, less the return's own.
   * Sorted by project name, block and element (blank first), then item code; each
   * (project, block, element) closes with a value-only `rowKind: 'SUBTOTAL'` row.
   */
  private async consumption(ctx: Ctx) {
    const { companyId } = currentTenant();
    const { start, end } = ctx.period!;
    const issueProject = ctx.scope ? Prisma.sql`AND m."projectId" = ${ctx.scope}::uuid` : Prisma.empty;
    const returnProject = ctx.scope ? Prisma.sql`AND r."projectId" = ${ctx.scope}::uuid` : Prisma.empty;
    const rows = await this.prisma.db.$queryRaw<
      {
        projectId: string;
        projectName: string;
        block: string | null;
        element: string | null;
        itemId: string;
        code: string;
        nameEn: string | null;
        nameAr: string | null;
        unit: string;
        issuedQty: Prisma.Decimal;
        returnedQty: Prisma.Decimal;
        issuedValue: Prisma.Decimal;
        returnedValue: Prisma.Decimal;
      }[]
    >`
      SELECT x."projectId", p."name" AS "projectName", x."block", x."element", x."itemId", i."code", i."nameEn", i."nameAr", i."unit",
        sum(x."issuedQty") AS "issuedQty", sum(x."returnedQty") AS "returnedQty",
        sum(x."issuedValue") AS "issuedValue", sum(x."returnedValue") AS "returnedValue"
      FROM (
        SELECT m."companyId", m."projectId", m."block", m."element", m."itemId",
          m."qty" AS "issuedQty", 0::numeric AS "returnedQty", COALESCE(m."totalValue", 0) AS "issuedValue", 0::numeric AS "returnedValue"
        FROM "movements" m
        WHERE m."companyId" = ${companyId}::uuid ${issueProject}
          AND m."type" = 'ISSUE' AND m."voided" = false
          AND m."occurredAt" >= ${start} AND m."occurredAt" <= ${end}
        UNION ALL
        SELECT r."companyId", r."projectId", s."block", s."element", r."itemId",
          0::numeric, r."qty", 0::numeric, COALESCE(r."totalValue", 0)
        FROM "movements" r
        LEFT JOIN "movements" s ON s."companyId" = r."companyId" AND s."id" = r."sourceMovementId"
        WHERE r."companyId" = ${companyId}::uuid ${returnProject}
          AND r."type" = 'RETURN_FROM_SITE' AND r."voided" = false
          AND r."occurredAt" >= ${start} AND r."occurredAt" <= ${end}
      ) x
      JOIN "projects" p ON p."companyId" = x."companyId" AND p."id" = x."projectId"
      JOIN "items" i ON i."companyId" = x."companyId" AND i."id" = x."itemId"
      GROUP BY x."projectId", p."name", x."block", x."element", x."itemId", i."code", i."nameEn", i."nameAr", i."unit"`;

    const lines = rows
      .map((r) => ({
        ...r,
        issuedQty: toDec(r.issuedQty),
        returnedQty: toDec(r.returnedQty),
        issuedValue: toDec(r.issuedValue),
        returnedValue: toDec(r.returnedValue),
      }))
      .sort(
        (a, b) =>
          compare(a.projectName, b.projectName) ||
          compare(a.projectId, b.projectId) ||
          compareBlank(a.block, b.block) ||
          compareBlank(a.element, b.element) ||
          compare(a.code, b.code) ||
          compare(a.itemId, b.itemId),
      );
    const issuedTotal = sum(lines.map((l) => l.issuedValue));
    const returnedTotal = sum(lines.map((l) => l.returnedValue));
    // Each (project, block, element) closes with a value-only subtotal: the grain D-032 names.
    // Quantities stay per item, so units never add up across items.
    const out = withRunSubtotals<(typeof lines)[number], Row>(
      lines,
      (l) => JSON.stringify([l.projectId, l.block, l.element]),
      (l) => ({
        rowKind: 'ITEM',
        projectId: l.projectId,
        project: l.projectName,
        block: l.block,
        element: l.element,
        ...this.itemCells(ctx, l),
        issuedQty: str(l.issuedQty),
        returnedQty: str(l.returnedQty),
        netQty: str(l.issuedQty.minus(l.returnedQty)),
        issuedValue: str(l.issuedValue),
        returnedValue: str(l.returnedValue),
        netValue: str(l.issuedValue.minus(l.returnedValue)),
      }),
      (run) => {
        const first = run[0]!;
        const issued = sum(run.map((l) => l.issuedValue));
        const returned = sum(run.map((l) => l.returnedValue));
        return {
          rowKind: 'SUBTOTAL',
          projectId: first.projectId,
          project: first.projectName,
          block: first.block,
          element: first.element,
          itemId: null,
          code: null,
          name: ctx.labels.words.subtotal,
          nameEn: null,
          nameAr: null,
          unit: null,
          issuedQty: null,
          returnedQty: null,
          netQty: null,
          issuedValue: str(issued),
          returnedValue: str(returned),
          netValue: str(issued.minus(returned)),
        };
      },
    );
    return {
      columns: this.columns(ctx, [
        ['project', 'text'],
        ['block', 'text'],
        ['element', 'text'],
        ['code', 'text'],
        ['name', 'text'],
        ['unit', 'text'],
        ['issuedQty', 'qty'],
        ['returnedQty', 'qty'],
        ['netQty', 'qty'],
        ['issuedValue', 'money'],
        ['returnedValue', 'money'],
        ['netValue', 'money'],
      ]),
      rows: out,
      totals: {
        issuedValue: str(issuedTotal),
        returnedValue: str(returnedTotal),
        netValue: str(issuedTotal.minus(returnedTotal)),
      },
    };
  }

  /**
   * Stock lines from `item_balances`, sorted by item code: one project's rows as stored, or every
   * project's combined per item by `combineBalances` (summed, average re-derived). A balance with
   * neither quantity nor value is not stock and is left out. The effective minimum and its flag
   * (at or below a minimum above 0, as the MIN_QTY alert reads it, H-R2) are per project only.
   */
  private async stockLines(scope: string | null): Promise<StockLine[]> {
    const { companyId } = currentTenant();
    const forProject = scope ? Prisma.sql`AND b."projectId" = ${scope}::uuid` : Prisma.empty;
    const rows = await this.prisma.db.$queryRaw<BalanceRow[]>`
      SELECT b."projectId", b."itemId", b."qty", b."avgCost", b."value",
        i."code", i."nameEn", i."nameAr", i."unit", i."categoryId",
        c."nameEn" AS "categoryNameEn", c."nameAr" AS "categoryNameAr",
        ${EFFECTIVE_MIN_QTY_SQL} AS "minQty",
        COALESCE(${EFFECTIVE_MIN_QTY_SQL} > 0 AND b."qty" <= ${EFFECTIVE_MIN_QTY_SQL}, false) AS "belowMin"
      FROM "item_balances" b
      JOIN "items" i ON i."companyId" = b."companyId" AND i."id" = b."itemId"
      JOIN "categories" c ON c."companyId" = i."companyId" AND c."id" = i."categoryId"
      LEFT JOIN "project_item_settings" pis
        ON pis."companyId" = b."companyId" AND pis."projectId" = b."projectId" AND pis."itemId" = b."itemId"
      WHERE b."companyId" = ${companyId}::uuid ${forProject}
        AND (b."qty" <> 0 OR b."value" <> 0)`;

    // A consolidated line folds the item's projects together; order is applied after, in JS, as everywhere.
    const groups = new Map<string, BalanceRow[]>();
    for (const r of rows) {
      const key = scope ? `${r.itemId}:${r.projectId}` : r.itemId;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    return [...groups.values()]
      .map((group) => {
        const r = group[0]!;
        return {
          itemId: r.itemId,
          code: r.code,
          nameEn: r.nameEn,
          nameAr: r.nameAr,
          unit: r.unit,
          categoryId: r.categoryId,
          categoryNameEn: r.categoryNameEn,
          categoryNameAr: r.categoryNameAr,
          ...combineBalances(
            group.map((g) => ({
              qty: toDec(g.qty),
              avgCost: toDec(g.avgCost),
              value: toDec(g.value),
            })),
          ),
          minQty: scope && r.minQty !== null ? toDec(r.minQty) : null,
          belowMin: scope ? r.belowMin : false,
        };
      })
      .sort((a, b) => compare(a.code, b.code) || compare(a.itemId, b.itemId));
  }

  /** Item and category fields by id, unordered: every caller sorts with `compare`. */
  private async itemInfo(ids: string[]) {
    if (ids.length === 0) return [];
    const items = await this.prisma.db.item.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        code: true,
        nameEn: true,
        nameAr: true,
        unit: true,
        categoryId: true,
        category: { select: { nameEn: true, nameAr: true } },
      },
    });
    return items.map((i) => ({
      itemId: i.id,
      code: i.code,
      nameEn: i.nameEn,
      nameAr: i.nameAr,
      unit: i.unit,
      categoryId: i.categoryId,
      categoryNameEn: i.category.nameEn,
      categoryNameAr: i.category.nameAr,
    }));
  }

  /** The item cells every item row carries: both names for the web (section 12), and `name` resolved for the reader. */
  private itemCells(
    ctx: Ctx,
    i: {
      itemId: string;
      code: string;
      nameEn: string | null;
      nameAr: string | null;
      unit: string;
    },
  ): Row {
    return {
      itemId: i.itemId,
      code: i.code,
      name: localName(ctx.locale, i, i.code),
      nameEn: i.nameEn,
      nameAr: i.nameAr,
      unit: i.unit,
    };
  }

  private columns(ctx: Ctx, defs: [ColumnKey, ReportColumnKind][]): ReportColumn[] {
    return defs.map(([key, kind]) => ({
      key,
      label: ctx.labels.columns[key],
      kind,
    }));
  }

  /**
   * D-032: values are provisional while a live receipt in scope waits for its price (the shape of
   * the PRICE_PENDING alert's read, without its ACTIVE-project filter: an archived project's
   * pending price still leaves its stock valued provisionally).
   */
  private async provisional(scope: string | null): Promise<boolean> {
    const pending = await this.prisma.db.movement.count({
      where: {
        type: MovementType.RECEIPT,
        pricePending: true,
        voided: false,
        ...(scope ? { projectId: scope } : {}),
      },
    });
    return pending > 0;
  }
}

/**
 * THE ordering of every report: code-point order (not the database collation), so the same codes
 * and names order identically in every view, whichever side sorted them.
 */
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** `compare` with blank (null) first, as a missing block or element is listed before the named ones. */
const compareBlank = (a: string | null, b: string | null) => (a === b ? 0 : a === null ? -1 : b === null ? 1 : compare(a, b));
const sum = (values: readonly Decimal[]) => values.reduce((s, v) => s.plus(v), dec(0));
