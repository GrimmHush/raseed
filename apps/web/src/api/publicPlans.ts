import { billingPlanSchema, type BillingPlan } from '@raseed/shared';
import { apiFetch } from './client';

/** The public price list for the landing page: no token, same rows and order as `/billing/plans`. */
export async function fetchPublicPlans(): Promise<BillingPlan[]> {
  const { plans } = await apiFetch<{ plans: unknown[] }>('/public/plans');
  return plans.map((p) => billingPlanSchema.parse(p));
}

/** True when the list is non-empty and every plan's annual price is ten months of its monthly price. */
export function annualIsTenMonths(plans: BillingPlan[]): boolean {
  return plans.length > 0 && plans.every((p) => p.annualPriceKes === 10 * p.monthlyPriceKes);
}
