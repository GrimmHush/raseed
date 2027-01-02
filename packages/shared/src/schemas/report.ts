import { z } from 'zod';
import { ReportId, Role, type ReportIdValue, type RoleValue } from '../enums';
import { calendarDay } from './movement';

/** Reports that take a period; the others are "as of now" or plan-based (D-032). */
export const PERIOD_REPORTS: ReadonlySet<ReportIdValue> = new Set<ReportIdValue>([
  ReportId.MOVERS,
  ReportId.CONSUMPTION,
  ReportId.TRANSFERS,
  ReportId.RETURNS,
  ReportId.PURCHASES,
  ReportId.AUDIT_LOG,
  ReportId.ASSET_ASSIGNMENTS,
]);

export function isPeriodReport(id: ReportIdValue): boolean {
  return PERIOD_REPORTS.has(id);
}

/**
 * Reports that always read the whole company and never take a project (Ruling M3b-R7): the API
 * ignores a projectId for them and the web shows no project picker. Their roles are company-wide.
 */
export const COMPANY_WIDE_REPORTS: ReadonlySet<ReportIdValue> = new Set<ReportIdValue>([
  ReportId.AUDIT_LOG,
  ReportId.ASSETS,
  ReportId.ASSET_ASSIGNMENTS,
]);

export function isCompanyWideReport(id: ReportIdValue): boolean {
  return COMPANY_WIDE_REPORTS.has(id);
}

const ALL_ROLES: readonly RoleValue[] = [Role.STOREKEEPER, Role.ACCOUNTANT, Role.STORES_MANAGER, Role.MANAGEMENT];
const FINANCIAL: readonly RoleValue[] = [Role.ACCOUNTANT, Role.STORES_MANAGER, Role.MANAGEMENT];

/**
 * D-031: which roles may run each report at all. The API enforces it (and the scope rule on top); the
 * web picker lists only what the role may run. One table, so the two cannot drift.
 */
export const REPORT_ROLES: Record<ReportIdValue, readonly RoleValue[]> = {
  [ReportId.STOCK_ON_HAND]: ALL_ROLES,
  [ReportId.STOCK_VALUATION]: FINANCIAL,
  [ReportId.MOVERS]: FINANCIAL,
  [ReportId.CONSUMPTION]: FINANCIAL,
  [ReportId.PLAN_VS_ACTUAL]: ALL_ROLES,
  [ReportId.TRANSFERS]: ALL_ROLES,
  [ReportId.RETURNS]: ALL_ROLES,
  [ReportId.PURCHASES]: FINANCIAL,
  [ReportId.AUDIT_LOG]: [Role.MANAGEMENT],
  [ReportId.ASSETS]: [Role.STORES_MANAGER, Role.MANAGEMENT],
  [ReportId.ASSET_ASSIGNMENTS]: [Role.STORES_MANAGER, Role.MANAGEMENT],
};

/** The reports a role may run, in the table's order. */
export function reportsFor(role: RoleValue): ReportIdValue[] {
  return (Object.keys(REPORT_ROLES) as ReportIdValue[]).filter((id) => REPORT_ROLES[id].includes(role));
}

export const reportIdSchema = z.enum(Object.values(ReportId) as [ReportIdValue, ...ReportIdValue[]]);

const reportQueryShape = z.object({
  from: calendarDay.optional(),
  to: calendarDay.optional(),
  projectId: z.string().uuid().optional(),
});
export type ReportQuery = z.infer<typeof reportQueryShape>;

const fromNotAfterTo = (v: { from?: string; to?: string }) => !v.from || !v.to || v.from <= v.to;
const FROM_AFTER_TO = { message: 'from must not be after to', path: ['from'] };

/** The query for one report: from <= to, and from/to required when the report is period-based. */
export function reportQuerySchemaFor(id: ReportIdValue) {
  const period = isPeriodReport(id);
  return reportQueryShape
    .superRefine((v, ctx) => {
      if (!period) return;
      if (!v.from) ctx.addIssue({ code: 'custom', path: ['from'], message: 'from is required for this report' });
      if (!v.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'to is required for this report' });
    })
    .refine(fromNotAfterTo, FROM_AFTER_TO);
}

/**
 * M29 (D-210): `GET /reports/STOCK_ON_HAND?only=quantities` answers rows of `{ itemId, qty }` and no columns or totals, for
 * the item list, which shows nothing else of it. Another report ignores it, as an older API does.
 */
export const reportViewSchema = z.object({ only: z.enum(['quantities']).optional() });

/** Without a report id only the shared shape and ordering rule apply. */
export const reportQuerySchema = reportQueryShape.refine(fromNotAfterTo, FROM_AFTER_TO);

/** The dashboard's movers window in company days (D-034). */
export const DASHBOARD_MOVER_DAYS = 30;

/**
 * M23 Task 9 (ruling 10): `GET /dashboard?from=&to=`, the movers' window in company days, both or neither. With
 * neither, the last DASHBOARD_MOVER_DAYS days apply as before. The issue lands on the day that is missing.
 */
export const dashboardQuerySchema = z
  .object({ from: calendarDay.optional(), to: calendarDay.optional() })
  .superRefine((v, ctx) => {
    if (v.from && !v.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'to is required with from' });
    if (v.to && !v.from) ctx.addIssue({ code: 'custom', path: ['from'], message: 'from is required with to' });
  })
  .refine(fromNotAfterTo, FROM_AFTER_TO);
export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;

/** M29 (D-210): `GET /alerts?only=counts` answers `counts` with an empty list: the banner on every screen shows no row. */
export const alertsQuerySchema = z.object({ only: z.enum(['counts']).optional() });
export type AlertsQuery = z.infer<typeof alertsQuerySchema>;

/** One ranked item on the dashboard. Quantities are Decimal strings. */
export interface DashboardMover {
  itemId: string;
  code: string;
  nameEn: string | null;
  nameAr: string | null;
  unit: string;
  issuedQty: string;
}

/** GET /dashboard (D-034). Every money/qty figure is a Decimal string. */
export interface DashboardResponse {
  totalStockValue: string;
  valueByProject: { projectId: string; name: string; value: string }[];
  topMovers: DashboardMover[];
  bottomMovers: DashboardMover[];
  openAlertsCount: number;
  inTransitValue: string;
  /** True when a price is pending, so the figures are provisional. */
  provisional: boolean;
  /** M18 Task 9 (D-173): the dashboard setup checklist's facts. */
  setup: DashboardSetup;
  /**
   * M23 Task 9: the company days (first and last, both included) the movers cover. This API always sends both; they
   * are optional because an older API does not, and the web reads them only when present.
   */
  moversFrom?: string;
  moversTo?: string;
}

/**
 * M18 Task 9 (D-173): what the setup checklist reads. Counts are of the company's rows, each capped where its step stops
 * reading (`projects` and `items` at 1, `users` at 2); `storekeeperMovements` is the activation count
 * (`activationMovementWhere`, unwindowed), capped at `ACTIVATION.movements`.
 */
export interface DashboardSetup {
  /** The company settings were saved at least once. */
  companySaved: boolean;
  /** 0 or 1. */
  projects: number;
  /** Active users, the founder included: 0 to 2. */
  users: number;
  /** 0 or 1. */
  items: number;
  /** A RECEIPT exists that is not voided. */
  firstReceipt: boolean;
  storekeeperMovements: number;
}
