import type { Plan } from '@prisma/client';
import type { BillingPlan, PlanIdValue } from '@raseed/shared';

/** The wire shape of a plan row; shared by `GET /billing/plans` and the public `GET /public/plans`. */
export function planView(p: Plan): BillingPlan {
  return {
    // The column is a plain string; the seed holds only the three tiers.
    id: p.id as PlanIdValue,
    monthlyPriceKes: p.monthlyPriceKes,
    annualPriceKes: p.annualPriceKes,
    maxProjects: p.maxProjects,
    seatsPerProject: p.seatsPerProject,
    extraSeatPriceKes: p.extraSeatPriceKes,
    extraProjectPriceKes: p.extraProjectPriceKes,
    monthlyPriceUsd: p.monthlyPriceUsd,
    annualPriceUsd: p.annualPriceUsd,
    extraSeatPriceUsd: p.extraSeatPriceUsd,
    extraProjectPriceUsd: p.extraProjectPriceUsd,
  };
}
