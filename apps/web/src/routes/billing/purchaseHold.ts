/** Why a company cannot change its plan or buy seats and projects now. */
export type PurchaseHold = 'cancelling' | 'overdue' | 'prepaid' | 'trial' | 'inactive' | 'noSubscription';

export function purchaseHold({ trialing, active, hasCard, cancelling, overdue }: {
  trialing: boolean; active: boolean; hasCard: boolean; cancelling: boolean; overdue: boolean;
}): PurchaseHold {
  if (trialing) return 'trial';
  if (overdue) return 'overdue';
  if (!active && hasCard) return 'inactive';
  if (active && !hasCard) return 'prepaid';
  if (cancelling) return 'cancelling';
  return 'noSubscription';
}
