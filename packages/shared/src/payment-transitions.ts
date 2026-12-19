import { InvoiceKind, SubscriptionStatus, type InvoiceKindValue, type SubscriptionStatusValue } from './enums';

/**
 * M24 T2 (checklist 13, "explicit state machine with allowed transitions only"): what a recorded payment does to the
 * subscription, by invoice kind and by the subscription's state when the money is applied. `BillingService.planEffect`
 * asks `paymentGate` first. The checks that depend on the invoice's own effect (plan, interval, price, project) stay
 * in `BillingService`; this table holds only the part that depends on the subscription's state.
 */

/** The effective status, with an ACTIVE subscription whose cancel is scheduled but not yet in force told apart. */
export type EffectiveSubscriptionState = SubscriptionStatusValue | 'ACTIVE_CANCEL_SCHEDULED';

/** `status` already resolved at `now` (a CurrentSubscription's). ACTIVE with `cancelsAt` after `now` is ACTIVE_CANCEL_SCHEDULED. */
export function effectiveState(status: SubscriptionStatusValue, cancelsAt: Date | null, now: Date): EffectiveSubscriptionState {
  return status === SubscriptionStatus.ACTIVE && cancelsAt !== null && now.getTime() < cancelsAt.getTime() ? 'ACTIVE_CANCEL_SCHEDULED' : status;
}

export type PaymentGate = 'APPLY' | 'SUBSCRIPTION_CHANGED';

const APPLY = 'APPLY' as const;
const CHANGED = 'SUBSCRIPTION_CHANGED' as const;

/** A renewal and a setup fee apply whatever the state. */
const ANY_STATE: { readonly [S in EffectiveSubscriptionState]: PaymentGate } = {
  TRIALING: APPLY,
  ACTIVE: APPLY,
  ACTIVE_CANCEL_SCHEDULED: APPLY,
  GRACE: APPLY,
  READ_ONLY: APPLY,
  CANCELLED: APPLY,
};

/** An add-on is priced for one ACTIVE subscription, so any other state has changed under it. */
const ACTIVE_ONLY: { readonly [S in EffectiveSubscriptionState]: PaymentGate } = {
  TRIALING: CHANGED,
  ACTIVE: APPLY,
  ACTIVE_CANCEL_SCHEDULED: APPLY,
  GRACE: CHANGED,
  READ_ONLY: CHANGED,
  CANCELLED: CHANGED,
};

export const PAYMENT_TRANSITIONS: { readonly [K in InvoiceKindValue]: { readonly [S in EffectiveSubscriptionState]: PaymentGate } } = {
  [InvoiceKind.SUBSCRIPTION]: ANY_STATE,
  [InvoiceKind.SETUP_FEE]: ANY_STATE,
  [InvoiceKind.UPGRADE]: ACTIVE_ONLY,
  [InvoiceKind.EXTRA_SEAT]: ACTIVE_ONLY,
  [InvoiceKind.EXTRA_PROJECT]: ACTIVE_ONLY,
};

export function paymentGate(kind: InvoiceKindValue, state: EffectiveSubscriptionState): PaymentGate {
  return PAYMENT_TRANSITIONS[kind][state];
}

/** Why a recorded payment changed nothing (Ruling M6-b). Shown to the platform admin. */
export const UNAPPLIED_REASONS = [
  'INVOICE_NOT_OPEN',
  'SHORT_PAYMENT',
  'PRICE_CHANGED',
  'PLAN_DOWNGRADE_BLOCKED',
  'SUBSCRIPTION_CHANGED',
  'PROJECT_NOT_ACTIVE',
  'EXTRA_PROJECTS_MAX',
] as const;
export type UnappliedReason = (typeof UNAPPLIED_REASONS)[number];
