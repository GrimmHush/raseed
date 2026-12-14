import { addInterval, DAY_MS, type BillingIntervalValue, type SubscriptionStatusValue } from '@raseed/shared';

/**
 * D-050 quotes. Pure: every input is a row read by the caller and an explicit `now`. Prices are whole
 * KES from the `plans` row, never constants here. Proration multiplies in integer shillings x
 * milliseconds and divides once, rounding up (`ceil`), and is never negative. The product passes 2^53
 * (50 annual seats over a year is ~3.8e16), so it is computed in BigInt.
 */

/** The price columns of a `plans` row. */
export interface PlanPrices {
  monthlyPriceKes: number;
  annualPriceKes: number;
  /** The MONTHLY price of one extra seat. */
  extraSeatPriceKes: number;
  /** The MONTHLY price of one extra project (M8, R1). */
  extraProjectPriceKes: number;
}

/** The proration denominator: 30 or 365 days, while periods are calendar months or years (M6-k). */
export const INTERVAL_MS: Record<BillingIntervalValue, number> = {
  MONTHLY: 30 * DAY_MS,
  ANNUAL: 365 * DAY_MS,
};

export function planPrice(plan: PlanPrices, interval: BillingIntervalValue): number {
  return interval === 'ANNUAL' ? plan.annualPriceKes : plan.monthlyPriceKes;
}

/** Ruling M6-a: an annual extra seat is 12 x the monthly seat price; the 10x discount is for plans only. */
export function seatMultiplier(interval: BillingIntervalValue): number {
  return interval === 'ANNUAL' ? 12 : 1;
}

/**
 * A new period: the plan price plus every ACTIVE project's extra seats and the company's extra projects
 * for the interval. An annual extra project is 12 x monthly, like seats (M8 R2).
 */
export function subscriptionAmount(
  plan: PlanPrices,
  interval: BillingIntervalValue,
  activeExtraSeats: number,
  extraProjects: number,
): number {
  return (
    planPrice(plan, interval) +
    activeExtraSeats * plan.extraSeatPriceKes * seatMultiplier(interval) +
    extraProjects * plan.extraProjectPriceKes * seatMultiplier(interval)
  );
}

/** `ceil(full x remainingMs / intervalMs)`, clamped at 0. One division, exact in BigInt. */
export function prorate(fullAmountKes: number, remainingMs: number, intervalMs: number): number {
  if (fullAmountKes <= 0 || remainingMs <= 0) return 0;
  const numerator = BigInt(fullAmountKes) * BigInt(Math.trunc(remainingMs));
  const denominator = BigInt(intervalMs);
  return Number((numerator + denominator - 1n) / denominator);
}

/**
 * UPGRADE: the price difference at the current interval for what is left of the period. `remainingMs`
 * may exceed one interval after an early renewal; pricing stays linear.
 */
export function upgradeAmount(
  from: PlanPrices,
  to: PlanPrices,
  interval: BillingIntervalValue,
  periodEndsAt: Date,
  now: Date,
): number {
  return prorate(planPrice(to, interval) - planPrice(from, interval), periodEndsAt.getTime() - now.getTime(), INTERVAL_MS[interval]);
}

/** EXTRA_SEAT: `qty` seats on one project for what is left of the period. */
export function extraSeatAmount(
  plan: PlanPrices,
  interval: BillingIntervalValue,
  qty: number,
  periodEndsAt: Date,
  now: Date,
): number {
  return prorate(qty * plan.extraSeatPriceKes * seatMultiplier(interval), periodEndsAt.getTime() - now.getTime(), INTERVAL_MS[interval]);
}

/** EXTRA_PROJECT: `qty` extra projects for what is left of the period. */
export function extraProjectAmount(
  plan: PlanPrices,
  interval: BillingIntervalValue,
  qty: number,
  periodEndsAt: Date,
  now: Date,
): number {
  return prorate(qty * plan.extraProjectPriceKes * seatMultiplier(interval), periodEndsAt.getTime() - now.getTime(), INTERVAL_MS[interval]);
}

/** The subscription columns the period start reads, with the EFFECTIVE status at `now`. */
export interface PeriodBasis {
  status: SubscriptionStatusValue;
  trialEndsAt: Date | null;
  periodEndsAt: Date | null;
}

/**
 * Where a new paid period starts (D-050):
 * - ACTIVE (early renewal): the current period end;
 * - GRACE: the missed period end, so the grace days are paid;
 * - TRIALING: max(now, trial end), so unused trial days are kept;
 * - READ_ONLY and CANCELLED: now.
 * A missing date falls back to now. Recomputed at payment time, so a payment that crosses a boundary
 * after the quote still starts correctly (Review Focus 2).
 */
export function periodStart(basis: PeriodBasis, now: Date): Date {
  switch (basis.status) {
    case 'ACTIVE':
    case 'GRACE':
      return basis.periodEndsAt ? new Date(basis.periodEndsAt.getTime()) : new Date(now.getTime());
    case 'TRIALING':
      return new Date(Math.max(now.getTime(), basis.trialEndsAt?.getTime() ?? now.getTime()));
    case 'READ_ONLY':
    case 'CANCELLED':
      return new Date(now.getTime());
  }
}

export function newPeriod(basis: PeriodBasis, interval: BillingIntervalValue, now: Date): { start: Date; end: Date } {
  const start = periodStart(basis, now);
  return { start, end: addInterval(start, interval) };
}

// ---------------------------------------------------------------- effective-dated prices (M15, D-117)

/** A `plan_prices` row as the resolver reads it: the KES prices plus the USD display prices. */
export interface PlanPriceRow extends PlanPrices {
  id: string;
  planId: string;
  effectiveFrom: Date;
  createdAt: Date;
  monthlyPriceUsd: number;
  annualPriceUsd: number;
  extraSeatPriceUsd: number;
  extraProjectPriceUsd: number;
}

/** O4/A4: the notice a rise needs before it reaches a company that already existed. */
export const PRICE_NOTICE_MS = 30 * DAY_MS;
/** O5: an open invoice is honoured for at least this long after it was quoted. */
export const QUOTE_HONOUR_MS = 7 * DAY_MS;

const KES_COLUMNS = ['monthlyPriceKes', 'annualPriceKes', 'extraSeatPriceKes', 'extraProjectPriceKes'] as const;

/** A row raises a price when any of its KES amounts is above its predecessor's (USD prices are display only). */
export function raisesPrice(row: PlanPrices, predecessor: PlanPrices | null): boolean {
  return predecessor !== null && KES_COLUMNS.some((column) => row[column] > predecessor[column]);
}

/**
 * Whether a rise needs no notice for `company` (FR-I1, re-review N1): the company was created at or after both the
 * row's `effectiveFrom` and the row's trigger-stamped `createdAt`, so it signed up on the new price. Keyed on
 * `effectiveFrom` alone, a row back-dated by a raw platform-role insert (`effectiveFrom` in the past; no constraint
 * refuses it) would exempt every company and price them all at once; `createdAt` is `now()` for that role
 * (`plan_prices_created_now`), so the later of the two keeps every company created before the insert on notice.
 */
export function exemptFromNotice(row: Pick<PlanPriceRow, 'effectiveFrom' | 'createdAt'>, company: { createdAt: Date }): boolean {
  return company.createdAt.getTime() >= Math.max(row.effectiveFrom.getTime(), row.createdAt.getTime());
}

/**
 * When `row` starts to apply to `company` (O4, O5, A4), or null while it does not apply yet:
 * - the plan's first row, a decrease, or a row that changes nothing upwards: at its `effectiveFrom`;
 * - a rise, for a company created at or after both the row's `effectiveFrom` and its `createdAt` (it signed up on the
 *   new price, `exemptFromNotice`): at `effectiveFrom`;
 * - a rise, for any other company: only once its PRICE_CHANGE notice was SENT, and then from
 *   `max(effectiveFrom, sentAt + 30 days)`. A notice that was never sent (a failed sweep) never shortens the
 *   notice; the date slides instead.
 * `predecessor` is the row the company would pay without this one (`resolvePriceDetailed` passes it), so a lower row
 * after a rise that has not reached the company is judged against the price the company still pays.
 */
export function companyEffectiveFrom(
  row: PlanPriceRow,
  predecessor: PlanPriceRow | null,
  company: { createdAt: Date },
  sentAt: Date | null,
): Date | null {
  if (!raisesPrice(row, predecessor)) return new Date(row.effectiveFrom.getTime());
  // FR-I1: a company that signed up while a rise was only scheduled saw the old price everywhere (no plan list shows a
  // row before its effectiveFrom), so it is told too. N1: and a back-dated row exempts no company older than the row.
  if (exemptFromNotice(row, company)) return new Date(row.effectiveFrom.getTime());
  if (sentAt === null) return null;
  return new Date(Math.max(row.effectiveFrom.getTime(), sentAt.getTime() + PRICE_NOTICE_MS));
}

/** The rows of one plan, oldest `effectiveFrom` first. */
export function sortPriceRows<T extends { effectiveFrom: Date }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime());
}

/** The row that prices a charge for a company, and since when it has applied to that company. */
export interface ResolvedPrice {
  row: PlanPriceRow;
  /**
   * When the row reached the company: the first instant of the unbroken run, ending at `at`, in which it has priced
   * this company's charges (fix round 2). Not simply its `companyEffectiveFrom`: a lower row behind a rise that slid
   * reaches the company only when the rise does.
   */
  from: Date;
}

/**
 * The row of ONE plan that prices a charge dated `at` for `company` (O5, A4), with the date it reached the company.
 * Takes the newest row with `effectiveFrom <= at`; whether it is a rise is judged against what the company would pay
 * at `at` WITHOUT it (the same resolution over the older rows), never against the plan's previous row: a lower row
 * scheduled after a rise that has not reached the company yet is still a rise for that company, and needs its own
 * notice (fix round 1). If the row does not apply yet, the older rows decide. `sentNotices` maps a row id to the
 * `sentAt` of the company's PRICE_CHANGE notice for it. Null when no row applies.
 */
export function resolvePriceDetailed(
  rows: readonly PlanPriceRow[],
  at: Date,
  company: { createdAt: Date },
  sentNotices: ReadonlyMap<string, Date>,
): ResolvedPrice | null {
  const sorted = sortPriceRows(rows);
  const row = resolveAmong(sorted, at, company, sentNotices);
  if (!row) return null;
  // Which row applies changes only at a row's effectiveFrom or a notice's sentAt + 30 days, and holds from each such
  // point until the next. Walk back over them while the same row applies: the last one is when it reached the company.
  const points = new Set<number>(sorted.map((r) => r.effectiveFrom.getTime()));
  for (const sentAt of sentNotices.values()) points.add(sentAt.getTime() + PRICE_NOTICE_MS);
  let from = row.effectiveFrom;
  for (const point of [...points].filter((p) => p <= at.getTime()).sort((a, b) => b - a)) {
    if (resolveAmong(sorted, new Date(point), company, sentNotices)?.id !== row.id) break;
    from = new Date(point);
  }
  return { row, from };
}

function resolveAmong(
  sorted: readonly PlanPriceRow[],
  at: Date,
  company: { createdAt: Date },
  sentNotices: ReadonlyMap<string, Date>,
): PlanPriceRow | null {
  for (let i = sorted.length - 1; i >= 0; i--) {
    const row = sorted[i]!;
    if (row.effectiveFrom.getTime() > at.getTime()) continue;
    const base = resolveAmong(sorted.slice(0, i), at, company, sentNotices);
    const from = companyEffectiveFrom(row, base, company, sentNotices.get(row.id) ?? null);
    if (from !== null && from.getTime() <= at.getTime()) return row;
    return base;
  }
  return null;
}

/** `resolvePriceDetailed`'s row. Throws when no row applies (the boot check refuses that for BASIC now). */
export function resolvePrice(
  rows: PlanPriceRow[],
  at: Date,
  company: { createdAt: Date },
  sentNotices: ReadonlyMap<string, Date>,
): PlanPriceRow {
  const resolved = resolvePriceDetailed(rows, at, company, sentNotices);
  if (!resolved) throw new Error(`no price row in effect at ${at.toISOString()}`);
  return resolved.row;
}

/**
 * Until when an OPEN invoice is honoured at its quoted price (O5): a SUBSCRIPTION until the period it buys starts or
 * 7 days after the quote, whichever is later; an upgrade, seat or project purchase 7 days after the quote. A setup fee
 * is entered by the platform admin, never quoted: null.
 */
export function honourUntil(invoice: { kind: string; createdAt: Date; effect: unknown }): Date | null {
  if (invoice.kind === 'SETUP_FEE') return null;
  const week = invoice.createdAt.getTime() + QUOTE_HONOUR_MS;
  if (invoice.kind !== 'SUBSCRIPTION') return new Date(week);
  const raw = (invoice.effect as { periodStartsAt?: unknown } | null)?.periodStartsAt;
  const start = typeof raw === 'string' ? Date.parse(raw) : Number.NaN;
  return new Date(Number.isNaN(start) ? week : Math.max(week, start));
}
