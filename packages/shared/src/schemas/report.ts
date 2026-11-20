import { z } from 'zod';
import { ReportId, type ReportIdValue } from '../enums';
import { calendarDay } from './movement';

/** Reports that take a period; the others are "as of now" or plan-based (D-032). */
export const PERIOD_REPORTS: ReadonlySet<ReportIdValue> = new Set<ReportIdValue>([
  ReportId.MOVERS,
  ReportId.CONSUMPTION,
  ReportId.TRANSFERS,
  ReportId.RETURNS,
  ReportId.AUDIT_LOG,
]);

export function isPeriodReport(id: ReportIdValue): boolean {
  return PERIOD_REPORTS.has(id);
}

export const reportIdSchema = z.enum(Object.values(ReportId) as [ReportIdValue, ...ReportIdValue[]]);

const reportQueryShape = z.object({
  from: calendarDay.optional(),
  to: calendarDay.optional(),
  projectId: z.string().uuid().optional(),
});
export type ReportQuery = z.infer<typeof reportQueryShape>;

/** The query for one report: from <= to, and from/to required when the report is period-based. */
export function reportQuerySchemaFor(id: ReportIdValue) {
  const period = isPeriodReport(id);
  return reportQueryShape.superRefine((v, ctx) => {
    if (period) {
      if (!v.from) ctx.addIssue({ code: 'custom', path: ['from'], message: 'from is required for this report' });
      if (!v.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'to is required for this report' });
    }
    if (v.from && v.to && v.from > v.to) {
      ctx.addIssue({ code: 'custom', path: ['from'], message: 'from must not be after to' });
    }
  });
}

/** Without a report id only the shared shape and ordering rule apply. */
export const reportQuerySchema = reportQueryShape.refine((v) => !v.from || !v.to || v.from <= v.to, {
  message: 'from must not be after to',
  path: ['from'],
});

/** One ranked item on the dashboard. Quantities are Decimal strings. */
export interface DashboardMover {
  itemId: string;
  code: string;
  name: string;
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
}
