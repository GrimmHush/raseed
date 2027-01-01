import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ERROR_CODES,
  MovementType,
  REPORT_ROLES,
  ReportId,
  dayInZone,
  dec,
  isCompanyWideReport,
  isPeriodReport,
  zonedDayBounds,
  type AuditListQuery,
  type CurrencyValue,
  type Decimal,
  type LocaleValue,
  type ReportQuery,
} from '@raseed/shared';
import { AssetsService } from '../assets/assets.service';
import { AuditService } from '../audit/audit.service';
import { DomainException } from '../common/errors/domain.exception';
import { EFFECTIVE_MIN_QTY_SQL } from '../item-settings/item-settings.service';
import { combineBalances, inTransitQtyByItem, issuedByItem, pricesPending, type Balance } from '../movements/stock-figures';
import { joinSuppliers, supplierKey, type JoinedSupplier } from '../movements/supplier-key';
import { PlansService } from '../plans/plans.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { currentTenant } from '../tenancy/tenant-context';
import { discrepancy, shortfall } from '../transfers/transfers.service';
import { auditActionLabel, auditActorLabel, localName, reportLabels, type ColumnKey, type ReportLabels } from './report-labels';
import { callerLocale } from './caller-locale';
import { ReportLimits } from './report-limits';
import { zonedStamp } from './zoned-stamp';
import type { ReportColumn, ReportColumnKind, ReportFilters, ReportIdValue, ReportResult } from './report.types';

export { REPORT_ROLES };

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

/** The joined spellings a note names: so many suppliers, so many other spellings of each, and so long a name. */
const JOINED_SUPPLIERS = 5;
const JOINED_SPELLINGS = 3;
const JOINED_NAME = 40;

/**
 * Purchases by supplier (D-242): which spellings were counted as one, as `Shown (other, other)`, or null when none
 * were. Short however many there are: what is left out is an ellipsis. Each name is isolated (U+2068, U+2069), so a
 * Latin and an Arabic spelling side by side keep their places.
 */
export function joinedSpellings(suppliers: readonly Pick<JoinedSupplier, 'name' | 'others'>[]): string | null {
  const joined = suppliers.filter((s) => s.others.length > 0);
  if (joined.length === 0) return null;
  const isolate = (name: string) => {
    const letters = [...name];
    return `\u2068${letters.length > JOINED_NAME ? `${letters.slice(0, JOINED_NAME).join('')}…` : name}\u2069`;
  };
  const list = joined
    .slice(0, JOINED_SUPPLIERS)
    .map((s) => `${isolate(s.name)} (${[...s.others.slice(0, JOINED_SPELLINGS).map(isolate), ...(s.others.length > JOINED_SPELLINGS ? ['…'] : [])].join(' | ')})`);
  return [...list, ...(joined.length > JOINED_SUPPLIERS ? ['…'] : [])].join(' · ');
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
  /** In stock with no price entered yet: its value is unknown, not zero. */
  unpriced: boolean;
}

interface Ctx {
  id: ReportIdValue;
  locale: LocaleValue;
  labels: ReportLabels;
  /** The one project in scope, or null for every project of the company. */
  scope: string | null;
  /** The company's IANA zone: every day and time a report shows is read in it (D-024). */
  timezone: string;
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
    private readonly plans: PlansService,
    private readonly audit: AuditService,
    private readonly assets: AssetsService,
  ) {}

  /** The requesting user's stored language (HANDOVER section 12: exports follow it). */
  callerLocale(): Promise<LocaleValue> {
    return callerLocale(this.prisma);
  }

  /** The company day an instant falls on, for export filenames (D-033). */
  async companyDay(instant: string): Promise<string> {
    const { timezone } = await this.prisma.db.company.findFirstOrThrow({ select: { timezone: true } });
    return dayInZone(instant, timezone);
  }

  /** M8 R7: the label the company's amounts carry, for the Excel export. */
  async companyCurrency(): Promise<CurrencyValue> {
    const { currency } = await this.prisma.db.company.findFirstOrThrow({ select: { currency: true } });
    return currency as CurrencyValue;
  }

  async run(id: ReportIdValue, query: ReportQuery, locale: LocaleValue): Promise<ReportResult> {
    const { role } = currentTenant();
    if (role === null || !REPORT_ROLES[id].includes(role)) throw DomainException.forbidden();
    // Ruling M3b-R7: the audit log is company-wide only, so a projectId is ignored for it; its roles are
    // company-wide already (REPORT_ROLES), so nothing about who may run it changes.
    const { projectId: scope, projectName } = isCompanyWideReport(id)
      ? { projectId: null, projectName: null }
      : await this.projects.resolveReadScope(query.projectId);
    const { timezone } = await this.prisma.db.company.findFirstOrThrow({
      select: { timezone: true },
    });
    let period: Ctx['period'] = null;
    if (query.from && query.to) {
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
      timezone,
      period,
      filters: {
        // A report that is not period-based shows no period, even if the caller sent one (D-030).
        from: isPeriodReport(id) ? (query.from ?? null) : null,
        to: isPeriodReport(id) ? (query.to ?? null) : null,
        projectId: scope,
        projectName,
      },
    };

    let body: Pick<ReportResult, 'columns' | 'rows' | 'totals' | 'sections' | 'notes'> & { provisional?: boolean };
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
      case ReportId.PLAN_VS_ACTUAL:
        body = await this.planVsActual(ctx);
        break;
      case ReportId.TRANSFERS:
        body = await this.transfers(ctx);
        break;
      case ReportId.RETURNS:
        body = await this.returns(ctx);
        break;
      case ReportId.PURCHASES:
        body = await this.purchases(ctx);
        break;
      case ReportId.AUDIT_LOG:
        body = await this.auditLog(ctx);
        break;
      case ReportId.ASSETS:
        body = await this.assetRegister(ctx);
        break;
      case ReportId.ASSET_ASSIGNMENTS:
        body = await this.assetAssignments(ctx);
        break;
    }
    assertWithinLimit(body.rows.length, this.limits.maxRows());

    return {
      id,
      title: ctx.labels.titles[id],
      filters: ctx.filters,
      generatedAt: new Date().toISOString(),
      locale,
      ...body,
      // A report without a money column (the audit log) is never provisional (M3b-R7).
      // The asset register has money columns but no pending prices (D-038), so it is never provisional.
      // Purchases says so itself: a receipt's value waits for its own price only, never for another receipt's (D-242).
      provisional:
        body.provisional ??
        (id !== ReportId.ASSETS && body.columns.some((c) => c.kind === 'money')
          ? await pricesPending(this.prisma.db, scope)
          : false),
    };
  }

  /** Stock on hand (D-032): as of now, per project with minimums, or consolidated with in-transit. Sorted by item code. */
  private async stockOnHand(ctx: Ctx) {
    const lines = await this.stockLines(ctx.scope);
    const notes = lines.some((l) => l.unpriced) ? { notes: [ctx.labels.words.unpricedNote] } : {};
    if (ctx.scope) {
      const rows = lines.map((l) => ({
        ...this.itemCells(ctx, l),
        qty: str(l.qty),
        avgCost: l.unpriced ? null : str(l.avgCost),
        value: l.unpriced ? null : str(l.value),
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
        ...notes,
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
        unpriced: false,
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
        avgCost: l.unpriced ? null : str(l.avgCost),
        value: l.unpriced ? null : str(l.value),
        inTransitQty: str(transit.get(l.itemId) ?? dec(0)),
      })),
      ...notes,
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
        avgCost: r.unpriced ? null : str(r.avgCost),
        value: r.unpriced ? null : str(r.value),
      }),
      (category, categoryId, value) => ({
        rowKind: 'SUBTOTAL',
        categoryId,
        category,
        itemId: null,
        code: null,
        name: ctx.labels.words.subtotal,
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
      // C5 (D-118): the value is rounded per row, as each movement's is, so the two sums can differ by cents.
      notes: [ctx.labels.words.valuationNote, ...(lines.some((l) => l.unpriced) ? [ctx.labels.words.unpricedNote] : [])],
      rows,
      totals: { value: str(total) },
    };
  }

  /**
   * Fast/slow movers (D-032): per item, the live ISSUE rows in the period, their quantity and
   * value, ranked by `rankMovers`. Items with stock now and no issue in the period are listed too.
   */
  private async movers(ctx: Ctx) {
    const { start, end } = ctx.period!;
    const issued = await issuedByItem(this.prisma.db, ctx.scope, start, end);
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
   * Plan vs actual (D-032): `PlansService.vsActual` rows, unchanged, for the project in scope or for
   * every project of the company; not period-based. Sorted by project name, then item code, block
   * and element (blank first) and the plan line id: the order of the plan screen.
   */
  private async planVsActual(ctx: Ctx) {
    type VsRow = Awaited<ReturnType<PlansService['vsActual']>>['rows'][number];
    const found: { name: string; projectId: string; row: VsRow }[] = [];
    if (ctx.scope) {
      const name = ctx.filters.projectName ?? '';
      for (const row of (await this.plans.vsActual(ctx.scope)).rows) found.push({ name, projectId: ctx.scope, row });
    } else {
      // Two queries for the whole company, not one per project (M13).
      const names = new Map((await this.prisma.db.project.findMany({ select: { id: true, name: true } })).map((p) => [p.id, p.name]));
      for (const { projectId, ...row } of await this.plans.vsActualAllProjects()) {
        found.push({ name: names.get(projectId) ?? '', projectId, row });
      }
    }
    found.sort(
      (a, b) =>
        compare(a.name, b.name) ||
        compare(a.projectId, b.projectId) ||
        compare(a.row.item.code, b.row.item.code) ||
        compareBlank(a.row.block, b.row.block) ||
        compareBlank(a.row.element, b.row.element) ||
        compare(a.row.planLineId, b.row.planLineId),
    );
    return {
      columns: this.columns(ctx, [
        ['project', 'text'],
        ['block', 'text'],
        ['element', 'text'],
        ['code', 'text'],
        ['name', 'text'],
        ['unit', 'text'],
        ['planned', 'qty'],
        ['issued', 'qty'],
        ['returned', 'qty'],
        ['actual', 'qty'],
        ['remaining', 'qty'],
        ['pctUsed', 'percent'],
        ['overrun', 'text'],
      ]),
      notes: [ctx.labels.words.planNote],
      rows: found.map(
        ({ name, projectId, row: r }): Row => ({
          planLineId: r.planLineId,
          projectId,
          project: name,
          block: r.block,
          element: r.element,
          ...this.itemCells(ctx, { itemId: r.item.id, ...r.item }),
          planned: r.planned,
          issued: r.issued,
          returned: r.returned,
          actual: r.actual,
          remaining: r.remaining,
          pctUsed: r.pctUsed,
          overrun: r.overrun ? ctx.labels.words.overPlan : null,
        }),
      ),
    };
  }

  /**
   * Transfers (D-032, ruling M3b-R2): every transfer dispatched in the period (any status), one row per
   * LINE (so quantities are never added across units), each transfer closed by a value-only
   * `rowKind: 'SUBTOTAL'` row (quantities null) carrying `discrepancy().discrepancyValue`. A line's
   * short qty and value are `shortfall`, the transfer detail's own, blank until the line is received.
   * A scoped role, or a named project, sees the transfers that leave or enter it. Sorted by dispatch
   * time, then id; lines by item code, then line id. Total: short value. C26 (D-130): the rows (each
   * line plus one subtotal per transfer) are COUNTed first and a result over the cap is refused
   * REPORT_TOO_LARGE before any row is read.
   */
  private async transfers(ctx: Ctx) {
    const { start, end } = ctx.period!;
    const where: Prisma.TransferWhereInput = {
      occurredAt: { gte: start, lte: end },
      ...(ctx.scope ? { OR: [{ fromProjectId: ctx.scope }, { toProjectId: ctx.scope }] } : {}),
    };
    const [transferCount, lineCount] = await Promise.all([
      this.prisma.db.transfer.count({ where }),
      this.prisma.db.transferLine.count({ where: { transfer: where } }),
    ]);
    assertWithinLimit(transferCount + lineCount, this.limits.maxRows());
    const found = await this.prisma.db.transfer.findMany({
      where,
      select: {
        id: true,
        docNo: true,
        status: true,
        occurredAt: true,
        fromProject: { select: { id: true, name: true } },
        toProject: { select: { id: true, name: true } },
        lines: {
          select: {
            id: true,
            sentQty: true,
            receivedQty: true,
            unitCost: true,
            item: { select: { id: true, code: true, nameEn: true, nameAr: true, unit: true } },
          },
        },
      },
    });
    found.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || compare(a.id, b.id));
    const rows: Row[] = [];
    let shortTotal = dec(0);
    for (const t of found) {
      const head = {
        transferId: t.id,
        ref: t.docNo ?? t.id.slice(0, 8),
        date: dayInZone(t.occurredAt, ctx.timezone),
        statusCode: t.status,
        status: ctx.labels.words.transferStatus[t.status as keyof typeof ctx.labels.words.transferStatus] ?? t.status,
        from: t.fromProject.name,
        to: t.toProject.name,
        fromProjectId: t.fromProject.id,
        toProjectId: t.toProject.id,
      };
      const lines = [...t.lines].sort((a, b) => compare(a.item.code, b.item.code) || compare(a.id, b.id));
      for (const l of lines) {
        const short = shortfall(l);
        rows.push({
          rowKind: 'ITEM',
          ...head,
          lineId: l.id,
          ...this.itemCells(ctx, { itemId: l.item.id, ...l.item }),
          sentQty: str(toDec(l.sentQty)),
          receivedQty: l.receivedQty === null ? null : str(toDec(l.receivedQty)),
          shortQty: short ? str(short.qty) : null,
          shortValue: short ? str(short.value) : null,
        });
      }
      const value = discrepancy(t.lines).discrepancyValue;
      shortTotal = shortTotal.plus(value);
      rows.push({
        rowKind: 'SUBTOTAL',
        ...head,
        lineId: null,
        itemId: null,
        code: null,
        name: ctx.labels.words.subtotal,
        unit: null,
        sentQty: null,
        receivedQty: null,
        shortQty: null,
        shortValue: value,
      });
    }
    return {
      columns: this.columns(ctx, [
        ['ref', 'text'],
        ['date', 'date'],
        ['status', 'text'],
        ['from', 'text'],
        ['to', 'text'],
        ['code', 'text'],
        ['name', 'text'],
        ['unit', 'text'],
        ['sentQty', 'qty'],
        ['receivedQty', 'qty'],
        ['shortQty', 'qty'],
        ['shortValue', 'money'],
      ]),
      rows,
      totals: { shortValue: str(shortTotal) },
    };
  }

  /**
   * Returns (D-032): live RETURN_FROM_SITE and RETURN_TO_SUPPLIER rows in the period, with the
   * reason (in the reader's language), the note, the quantity and the value. Sorted by time, then
   * id. Total: value. C26 (D-130): the rows are COUNTed first and a result over the cap is refused
   * REPORT_TOO_LARGE before any row is read.
   */
  private async returns(ctx: Ctx) {
    const { start, end } = ctx.period!;
    const where: Prisma.MovementWhereInput = {
      type: { in: [MovementType.RETURN_FROM_SITE, MovementType.RETURN_TO_SUPPLIER] },
      voided: false,
      occurredAt: { gte: start, lte: end },
      ...(ctx.scope ? { projectId: ctx.scope } : {}),
    };
    assertWithinLimit(await this.prisma.db.movement.count({ where }), this.limits.maxRows());
    const found = await this.prisma.db.movement.findMany({
      where,
      select: {
        id: true,
        type: true,
        occurredAt: true,
        qty: true,
        totalValue: true,
        returnReason: true,
        returnNote: true,
        project: { select: { id: true, name: true } },
        item: { select: { id: true, code: true, nameEn: true, nameAr: true, unit: true } },
      },
    });
    found.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || compare(a.id, b.id));
    const rows = found.map(
      (m): Row => ({
        movementId: m.id,
        date: dayInZone(m.occurredAt, ctx.timezone),
        typeCode: m.type,
        type: ctx.labels.words.returnType[m.type as keyof typeof ctx.labels.words.returnType] ?? m.type,
        projectId: m.project.id,
        project: m.project.name,
        ...this.itemCells(ctx, { itemId: m.item.id, ...m.item }),
        qty: str(toDec(m.qty)),
        value: str(toDec(m.totalValue)),
        reasonCode: m.returnReason,
        reason: m.returnReason ? ctx.labels.words.returnReason[m.returnReason] : null,
        note: m.returnNote,
      }),
    );
    return {
      columns: this.columns(ctx, [
        ['date', 'date'],
        ['type', 'text'],
        ['project', 'text'],
        ['code', 'text'],
        ['name', 'text'],
        ['unit', 'text'],
        ['qty', 'qty'],
        ['value', 'money'],
        ['reason', 'text'],
        ['note', 'text'],
      ]),
      rows,
      totals: { value: str(sum(rows.map((r) => dec(r.value!)))) },
    };
  }

  /**
   * Purchases by supplier (M38, D-242): the live RECEIPT rows in the period, per supplier and item: how many, their
   * quantity, their value, and how many have no price yet. A value is the sum of the receipts' stored `totalValue`; the
   * replay writes 0 on a price-pending one, so those are left out and a line with nothing priced has a blank value, never
   * 0.00. Spellings of one supplier are joined by `supplierKey`, over what this report shows; nothing stored changes.
   * Suppliers by value, highest first (then name; nothing priced after every priced one), receipts with no supplier
   * last; items by code. Each supplier closes with a `rowKind: 'SUBTOTAL'` row with no quantity: units never add up.
   */
  private async purchases(ctx: Ctx) {
    const { companyId } = currentTenant();
    const { start, end } = ctx.period!;
    const forProject = ctx.scope ? Prisma.sql`AND m."projectId" = ${ctx.scope}::uuid` : Prisma.empty;
    const found = await this.prisma.db.$queryRaw<
      {
        supplier: string | null;
        itemId: string;
        code: string;
        nameEn: string | null;
        nameAr: string | null;
        unit: string;
        receipts: number;
        unpriced: number;
        qty: Prisma.Decimal;
        value: Prisma.Decimal;
        last: Date;
      }[]
    >`
      SELECT m."supplier", m."itemId", i."code", i."nameEn", i."nameAr", i."unit",
        count(*)::int AS "receipts", (count(*) FILTER (WHERE m."pricePending"))::int AS "unpriced", sum(m."qty") AS "qty",
        COALESCE(sum(m."totalValue") FILTER (WHERE NOT m."pricePending"), 0) AS "value", max(m."occurredAt") AS "last"
      FROM "movements" m
      JOIN "items" i ON i."companyId" = m."companyId" AND i."id" = m."itemId"
      WHERE m."companyId" = ${companyId}::uuid ${forProject}
        AND m."type" = 'RECEIPT' AND m."voided" = false
        AND m."occurredAt" >= ${start} AND m."occurredAt" <= ${end}
      GROUP BY m."supplier", m."itemId", i."code", i."nameEn", i."nameAr", i."unit"`;

    const named = (r: { supplier: string | null }) => r.supplier?.trim() ?? '';
    const suppliers = joinSuppliers(found.filter((r) => named(r) !== '').map((r) => ({ text: named(r), uses: r.receipts, last: r.last })));

    type Figures = { receipts: number; unpriced: number; value: Decimal };
    type Line = Omit<(typeof found)[number], 'qty' | 'value'> & { qty: Decimal; value: Decimal };
    const figures = (rows: readonly Figures[]): Figures => ({
      receipts: rows.reduce((n, r) => n + r.receipts, 0),
      unpriced: rows.reduce((n, r) => n + r.unpriced, 0),
      value: sum(rows.map((r) => r.value)),
    });
    const priced = (f: Figures) => f.receipts > f.unpriced;

    // Per supplier key ('' for none), then per item: the joined spellings of one supplier share their lines.
    const groups = new Map<string, Map<string, Line>>();
    for (const r of found) {
      const key = named(r) === '' ? '' : supplierKey(named(r));
      const items = groups.get(key) ?? new Map<string, Line>();
      groups.set(key, items);
      const line = { ...r, qty: toDec(r.qty), value: toDec(r.value) };
      const before = items.get(r.itemId);
      items.set(r.itemId, before ? { ...line, ...figures([before, line]), qty: before.qty.plus(line.qty) } : line);
    }
    const ordered = [...groups]
      .map(([key, items]) => {
        const lines = [...items.values()].sort((a, b) => compare(a.code, b.code) || compare(a.itemId, b.itemId));
        return { key, name: suppliers.get(key)?.name ?? ctx.labels.words.noSupplier, lines, ...figures(lines) };
      })
      .sort(
        (a, b) =>
          (a.key === '' ? 1 : 0) - (b.key === '' ? 1 : 0) ||
          (priced(a) ? 0 : 1) - (priced(b) ? 0 : 1) ||
          b.value.comparedTo(a.value) ||
          compare(a.name, b.name) ||
          compare(a.key, b.key),
      );

    const cells = (f: Figures) => ({ receipts: str(f.receipts), value: priced(f) ? str(f.value) : null, unpricedReceipts: str(f.unpriced) });
    const rows = ordered.flatMap((s): Row[] => [
      ...s.lines.map((l): Row => ({ rowKind: 'ITEM', supplier: s.name, ...this.itemCells(ctx, l), qty: str(l.qty), ...cells(l) })),
      { rowKind: 'SUBTOTAL', supplier: s.name, itemId: null, code: null, name: ctx.labels.words.subtotal, unit: null, qty: null, ...cells(s) },
    ]);
    const all = figures(ordered);
    const { value, ...counts } = cells(all);
    const joined = joinedSpellings(ordered.flatMap((s) => suppliers.get(s.key) ?? []));
    return {
      columns: this.columns(ctx, [
        ['supplier', 'text'],
        ['code', 'text'],
        ['name', 'text'],
        ['unit', 'text'],
        ['receipts', 'int'],
        ['qty', 'qty'],
        ['value', 'money'],
        ['unpricedReceipts', 'int'],
      ]),
      rows,
      // Nothing bought is 0.00; bought and nothing priced yet is not known, so the total leaves it blank too.
      totals: { ...counts, ...(all.receipts === 0 ? { value: '0' } : value === null ? {} : { value }) },
      notes: [
        ctx.labels.words.purchasesNote,
        ...(all.unpriced > 0 ? [ctx.labels.words.unpricedReceiptsNote] : []),
        // A function, so a `$&` in a name is text.
        ...(joined === null ? [] : [ctx.labels.words.joinedNote.replace('{names}', () => joined)]),
      ],
      provisional: all.unpriced > 0,
    };
  }

  /**
   * Audit log (D-032, D-023): `AuditService.list` over the period, newest first, every page. The
   * matching rows are COUNTed first and a result over the cap is refused REPORT_TOO_LARGE before any
   * page is read (D-030), so a huge range is never loaded. Times are in the company zone.
   */
  private async auditLog(ctx: Ctx) {
    const { start, end } = ctx.period!;
    const query: AuditListQuery = { from: start, to: end, limit: 200 };
    assertWithinLimit(await this.audit.count(query), this.limits.maxRows());
    const rows: Row[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<AuditService['list']>> = await this.audit.list(cursor ? { ...query, cursor } : query);
      for (const r of page.rows) {
        rows.push({
          id: r.id,
          at: zonedStamp(new Date(r.at), ctx.timezone),
          actor: auditActorLabel(ctx.labels, r.actor ? r.actor.name : null, r.after),
          actionCode: r.action,
          action: auditActionLabel(ctx.labels, r.action),
          entity: r.entity,
          entityId: r.entityId,
          ip: r.ip,
        });
      }
      cursor = page.nextCursor;
    } while (cursor !== null);
    return {
      columns: this.columns(ctx, [
        ['at', 'datetime'],
        ['actor', 'text'],
        ['action', 'text'],
        ['entity', 'text'],
        ['entityId', 'text'],
        ['ip', 'text'],
      ]),
      rows,
    };
  }

  /**
   * Asset register (D-038): one row per asset, figures exactly as `AssetsService.register` computes them
   * (no second formula), sorted by name in code-point order, then id. Inactive assets are listed.
   */
  private async assetRegister(ctx: Ctx) {
    const assets = [...(await this.assets.register())].sort((a, b) => compare(a.name, b.name) || compare(a.id, b.id));
    const rows = assets.map(
      (a): Row => ({
        assetId: a.id,
        asset: a.name,
        category: a.category,
        totalQty: String(a.totalQty),
        assignedQty: String(a.outstandingQty),
        lostQty: String(a.lostQty),
        availableQty: String(a.availableQty),
        unitPrice: a.unitPrice,
        value: a.value,
        status: a.active ? null : ctx.labels.words.inactive,
      }),
    );
    return {
      columns: this.columns(ctx, [
        ['asset', 'text'],
        ['category', 'text'],
        ['totalQty', 'int'],
        ['assignedQty', 'int'],
        ['lostQty', 'int'],
        ['availableQty', 'int'],
        ['unitPrice', 'money'],
        ['value', 'money'],
        ['status', 'text'],
      ]),
      rows,
      totals: { value: str(sum(assets.map((a) => dec(a.value)))) },
    };
  }

  /** Asset assignments (D-038): assignments issued in the period (company days), by issue time then id. */
  private async assetAssignments(ctx: Ctx) {
    const { start, end } = ctx.period!;
    const found = await this.prisma.db.assetAssignment.findMany({
      where: { issuedAt: { gte: start, lte: end } },
      select: {
        id: true,
        qty: true,
        personName: true,
        issuedAt: true,
        returnedAt: true,
        condition: true,
        asset: { select: { name: true } },
        project: { select: { name: true } },
      },
    });
    found.sort((a, b) => a.issuedAt.getTime() - b.issuedAt.getTime() || compare(a.id, b.id));
    const rows = found.map(
      (a): Row => ({
        id: a.id,
        asset: a.asset.name,
        qty: String(a.qty),
        project: a.project?.name ?? null,
        person: a.personName,
        assignedAt: zonedStamp(a.issuedAt, ctx.timezone),
        returnedAt: a.returnedAt ? zonedStamp(a.returnedAt, ctx.timezone) : null,
        condition: a.condition ? ctx.labels.words.assetCondition[a.condition] : null,
      }),
    );
    return {
      columns: this.columns(ctx, [
        ['asset', 'text'],
        ['qty', 'int'],
        ['project', 'text'],
        ['person', 'text'],
        ['assignedAt', 'datetime'],
        ['returnedAt', 'datetime'],
        ['condition', 'text'],
      ]),
      rows,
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
    // An item in stock with no cost, while a receipt of it waits for a price, is not worthless. The receipt may be in
    // another project: a transfer carries the missing cost with it.
    const waiting = new Set(
      (
        await this.prisma.db.movement.findMany({
          where: { pricePending: true, voided: false },
          select: { itemId: true },
          distinct: ['itemId'],
        })
      ).map((m) => m.itemId),
    );

    // A consolidated line folds the item's projects together; order is applied after, in JS, as everywhere.
    const groups = new Map<string, BalanceRow[]>();
    for (const r of rows) {
      const key = scope ? `${r.itemId}:${r.projectId}` : r.itemId;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    return [...groups.values()]
      .map((group) => {
        const r = group[0]!;
        const balance = combineBalances(group.map((g) => ({ qty: toDec(g.qty), avgCost: toDec(g.avgCost), value: toDec(g.value) })));
        return {
          itemId: r.itemId,
          code: r.code,
          nameEn: r.nameEn,
          nameAr: r.nameAr,
          unit: r.unit,
          categoryId: r.categoryId,
          categoryNameEn: r.categoryNameEn,
          categoryNameAr: r.categoryNameAr,
          ...balance,
          unpriced: balance.value.isZero() && !balance.qty.isZero() && waiting.has(r.itemId),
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

  /** The item cells every item row carries. `name` is resolved for the reader (section 12); the two names are not sent (D-210). */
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
}

/**
 * THE ordering of every report: code-point order (not the database collation), so the same codes
 * and names order identically in every view, whichever side sorted them.
 */
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** `compare` with blank (null) first, as a missing block or element is listed before the named ones. */
const compareBlank = (a: string | null, b: string | null) => (a === b ? 0 : a === null ? -1 : b === null ? 1 : compare(a, b));
const sum = (values: readonly Decimal[]) => values.reduce((s, v) => s.plus(v), dec(0));
