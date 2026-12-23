/**
 * M17b (owner answer O1, rulings R3 and R4): the refund of unused whole months. Refunds are paid by hand,
 * the way the payment came, and recorded with `billing:refund` (apps/api/scripts/billing-refund.ts, docs/runbooks/refunds.md),
 * one `payment_refunds` row per refund (M17c, C8).
 */

/**
 * `from` plus `months` calendar months, in UTC, counted from `from` itself (not month by month), with the day clamped to
 * the target month's length: 31 Jan + 1 = 28 Feb, 31 Jan + 2 = 31 Mar. Time of day is kept. `addInterval` is this by 1
 * or 12, so a paid period and its refund count the same months (fix round 1, M6).
 */
export function addCalendarMonths(from: Date, months: number): Date {
  const day = from.getUTCDate();
  const out = new Date(from.getTime());
  out.setUTCDate(1);
  out.setUTCMonth(out.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(day, lastDay));
  return out;
}

/** A generous bound on a period's length in months (an annual period is 12). */
const MAX_MONTHS = 1200;

/**
 * R3: the calendar months of the paid period `[periodStart, periodEnd)` at `at`. Months count from the period's start;
 * a month is used once it has started (so at the start itself one month is used). A period not yet started at `at` is
 * wholly unused; at or after its end nothing is. `total` is the number of month starts before `periodEnd` (12 for an
 * annual period, 1 for a monthly one, fewer for a period an earlier refund cut short).
 */
export function unusedWholeMonths(periodStart: Date, periodEnd: Date, at: Date): { used: number; unused: number; total: number } {
  let total = 0;
  while (total < MAX_MONTHS && addCalendarMonths(periodStart, total).getTime() < periodEnd.getTime()) total++;
  let used = 0;
  while (used < total && addCalendarMonths(periodStart, used).getTime() <= at.getTime()) used++;
  return { used, unused: total - used, total };
}

/** R3: `floor(amountKes x unusedMonths / monthsInPeriod)`, whole KES, rounded down. */
export function refundForPeriod(amountKes: number, unusedMonths: number, monthsInPeriod: number): number {
  if (monthsInPeriod <= 0 || unusedMonths <= 0) return 0;
  return Math.floor((amountKes * unusedMonths) / monthsInPeriod);
}

/**
 * R4, M17c (C8): the reasons `billing:refund` records (the `payment_refunds.reason` CHECK). TERMS_CHANGE (T8) is an
 * annual customer who cancelled before a material terms change took effect: refused for a MONTHLY period in progress,
 * with no material version published, or for a cancel at or after its `effectiveAt`. FORGOT_TO_CANCEL and WRONG_PLAN
 * default to the PREPAID_ONLY rule; NOT_AS_PROMISED has no default amount (`--amount-kes` with `--note`).
 */
export const REFUND_REASONS = ['TERMS_CHANGE', 'FORGOT_TO_CANCEL', 'WRONG_PLAN', 'NOT_AS_PROMISED'] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

/** M17c (P5, C8; Task 4 fix round 1, C1): what a refund does to access (`payment_refunds.endAccess` CHECK). MONTH_END ends it at the end of the last started month of the period in progress. */
export const REFUND_END_ACCESS = ['NOW', 'MONTH_END', 'PERIOD_END', 'NONE'] as const;
export type RefundEndAccess = (typeof REFUND_END_ACCESS)[number];
