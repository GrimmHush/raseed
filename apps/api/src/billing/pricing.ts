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
