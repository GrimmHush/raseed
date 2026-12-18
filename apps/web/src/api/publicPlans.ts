import { useEffect, useState } from 'react';
import { billingPlanSchema, type BillingPlan } from '@raseed/shared';
import { apiFetch } from './client';

/** The public price list for the landing page: no token, same rows and order as `/billing/plans`. */
export async function fetchPublicPlans(): Promise<BillingPlan[]> {
  const { plans } = await apiFetch<{ plans: unknown[] }>('/public/plans');
  return plans.map((p) => billingPlanSchema.parse(p));
}

/**
 * True when the list is non-empty and every plan's annual price is ten months of its monthly price, in KES and in the
 * USD the page shows (the claim is made next to the USD prices, so USD must hold too).
 */
export function annualIsTenMonths(plans: BillingPlan[]): boolean {
  return plans.length > 0 && plans.every((p) => p.annualPriceKes === 10 * p.monthlyPriceKes && p.annualPriceUsd === 10 * p.monthlyPriceUsd);
}

/** The public plan list, fetched once per mount. `failed` is true after a failed fetch. */
export function usePublicPlans(): { plans: BillingPlan[] | null; failed: boolean } {
  const [plans, setPlans] = useState<BillingPlan[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    fetchPublicPlans().then(
      (list) => { if (live) setPlans(list); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, []);
  return { plans, failed };
}
