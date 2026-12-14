import type { Plan } from '@prisma/client';
import type { BillingPlan, PlanIdValue } from '@raseed/shared';
import type { QuotedPrices } from './plan-prices.service';

/**
 * The wire shape of a plan; shared by `GET /billing/plans` and the public `GET /public/plans`. The limits come from
 * the `plans` row, the prices from the `plan_prices` row in effect (M15, D-117); the shape is unchanged (A2).
 */
export function planView(p: Plan, prices: QuotedPrices): BillingPlan {
  return {
    // The column is a plain string; the seed holds only the three tiers.
    id: p.id as PlanIdValue,
    monthlyPriceKes: prices.monthlyPriceKes,
    annualPriceKes: prices.annualPriceKes,
    maxProjects: p.maxProjects,
    seatsPerProject: p.seatsPerProject,
    extraSeatPriceKes: prices.extraSeatPriceKes,
    extraProjectPriceKes: prices.extraProjectPriceKes,
    monthlyPriceUsd: prices.monthlyPriceUsd,
    annualPriceUsd: prices.annualPriceUsd,
    extraSeatPriceUsd: prices.extraSeatPriceUsd,
    extraProjectPriceUsd: prices.extraProjectPriceUsd,
  };
}

/** Plans with their prices, cheapest monthly first, then by id (the order both lists have always had). A plan with no price in effect is left out. */
export function planList(plans: Plan[], prices: ReadonlyMap<string, QuotedPrices>): BillingPlan[] {
  return plans
    .flatMap((p) => {
      const q = prices.get(p.id);
      return q ? [planView(p, q)] : [];
    })
    .sort((a, b) => a.monthlyPriceKes - b.monthlyPriceKes || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
