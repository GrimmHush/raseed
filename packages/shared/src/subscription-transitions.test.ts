import { describe, expect, it } from 'vitest';
import { InvoiceKind, type InvoiceKindValue } from './enums';
import { PAYMENT_TRANSITIONS, effectiveState, paymentGate } from './payment-transitions';
import { DAY_MS, addInterval, canUndoCancel, planCancel, renewedTimes, resolveSubscription, type SubscriptionTimes } from './subscription';

/**
 * M17 Task 2 (O1, M17-d, M17-e; audit 11a): every from-status x event, as the effective status after it. The cancel
 * and undo decisions are the shared `planCancel` / `canUndoCancel` that `BillingService` runs; "pay renewal" is the
 * shared `renewedTimes` the SUBSCRIPTION effect writes (ACTIVE, a new period, no grace, `cancelsAt` and `cancelledAt`
 * cleared; M18 T3, audit-carry T-tx).
 */
const NOW = new Date('2026-12-16T09:00:00.000Z');
const later = (days: number) => new Date(NOW.getTime() + days * DAY_MS);
const base: SubscriptionTimes = { status: 'TRIALING', trialEndsAt: null, periodEndsAt: null, graceEndsAt: null, cancelsAt: null };

/** Each from-state as a stored row at NOW, and the instant its next boundary falls (null: the clock never moves it). */
const FROM: Record<string, { row: SubscriptionTimes; boundary: Date | null }> = {
  TRIALING: { row: { ...base, status: 'TRIALING', trialEndsAt: later(2) }, boundary: later(2) },
  ACTIVE: { row: { ...base, status: 'ACTIVE', periodEndsAt: later(10) }, boundary: later(10) },
  'ACTIVE (cancel scheduled)': { row: { ...base, status: 'ACTIVE', periodEndsAt: later(10), cancelsAt: later(10) }, boundary: later(10) },
  GRACE: { row: { ...base, status: 'GRACE', periodEndsAt: later(-2), graceEndsAt: later(3) }, boundary: later(3) },
  READ_ONLY: { row: { ...base, status: 'READ_ONLY', periodEndsAt: later(-10), graceEndsAt: later(-5) }, boundary: null },
  CANCELLED: { row: { ...base, status: 'CANCELLED', periodEndsAt: later(-10) }, boundary: null },
};

type Event = 'time passes the boundary' | 'cancel' | 'undo' | 'pay renewal' | 'pay UPGRADE' | 'pay EXTRA_SEAT' | 'pay EXTRA_PROJECT' | 'pay SETUP_FEE';
const PAY_KIND: Partial<Record<Event, InvoiceKindValue>> = {
  'pay renewal': InvoiceKind.SUBSCRIPTION,
  'pay UPGRADE': InvoiceKind.UPGRADE,
  'pay EXTRA_SEAT': InvoiceKind.EXTRA_SEAT,
  'pay EXTRA_PROJECT': InvoiceKind.EXTRA_PROJECT,
  'pay SETUP_FEE': InvoiceKind.SETUP_FEE,
};
type Outcome = string; // the effective status, or `refused <reason>`

function apply(row: SubscriptionTimes, boundary: Date | null, event: Event): Outcome {
  const state = effectiveState(resolveSubscription(row, NOW).status, row.cancelsAt, NOW);
  switch (event) {
    case 'time passes the boundary':
      return resolveSubscription(row, boundary ?? later(400)).status;
    case 'cancel': {
      const plan = planCancel(row, NOW);
      if (plan.kind === 'refuse') return `refused ${plan.reason}`;
      const next: SubscriptionTimes = plan.kind === 'schedule' ? { ...row, cancelsAt: plan.cancelsAt } : { ...row, status: 'CANCELLED' };
      return resolveSubscription(next, NOW).status;
    }
    case 'undo':
      if (!canUndoCancel(row, NOW)) return 'refused CANCEL_NOT_SCHEDULED';
      return resolveSubscription({ ...row, cancelsAt: null }, NOW).status;
    case 'pay renewal': {
      if (paymentGate('SUBSCRIPTION', state) === 'SUBSCRIPTION_CHANGED') return 'unapplied SUBSCRIPTION_CHANGED';
      return resolveSubscription(renewedTimes(row, { start: NOW, end: addInterval(NOW, 'MONTHLY') }), NOW).status;
    }
    case 'pay UPGRADE':
    case 'pay EXTRA_SEAT':
    case 'pay EXTRA_PROJECT':
    case 'pay SETUP_FEE':
      // An add-on changes no status or `cancelsAt`.
      if (paymentGate(PAY_KIND[event]!, state) === 'SUBSCRIPTION_CHANGED') return 'unapplied SUBSCRIPTION_CHANGED';
      return `${resolveSubscription(row, NOW).status} applied`;
  }
}

const TABLE: [from: string, event: Event, outcome: Outcome][] = [
  ['TRIALING', 'time passes the boundary', 'READ_ONLY'],
  ['TRIALING', 'cancel', 'CANCELLED'],
  ['TRIALING', 'undo', 'refused CANCEL_NOT_SCHEDULED'],
  ['TRIALING', 'pay renewal', 'ACTIVE'],
  ['ACTIVE', 'time passes the boundary', 'GRACE'],
  ['ACTIVE', 'cancel', 'ACTIVE'],
  ['ACTIVE', 'undo', 'refused CANCEL_NOT_SCHEDULED'],
  ['ACTIVE', 'pay renewal', 'ACTIVE'],
  ['ACTIVE (cancel scheduled)', 'time passes the boundary', 'CANCELLED'],
  ['ACTIVE (cancel scheduled)', 'cancel', 'refused ALREADY_CANCELLED'],
  ['ACTIVE (cancel scheduled)', 'undo', 'ACTIVE'],
  ['ACTIVE (cancel scheduled)', 'pay renewal', 'ACTIVE'],
  ['GRACE', 'time passes the boundary', 'READ_ONLY'],
  ['GRACE', 'cancel', 'CANCELLED'],
  ['GRACE', 'undo', 'refused CANCEL_NOT_SCHEDULED'],
  ['GRACE', 'pay renewal', 'ACTIVE'],
  ['READ_ONLY', 'time passes the boundary', 'READ_ONLY'],
  ['READ_ONLY', 'cancel', 'CANCELLED'],
  ['READ_ONLY', 'undo', 'refused CANCEL_NOT_SCHEDULED'],
  ['READ_ONLY', 'pay renewal', 'ACTIVE'],
  ['CANCELLED', 'time passes the boundary', 'CANCELLED'],
  ['CANCELLED', 'cancel', 'refused ALREADY_CANCELLED'],
  ['CANCELLED', 'undo', 'refused CANCEL_NOT_SCHEDULED'],
  ['CANCELLED', 'pay renewal', 'ACTIVE'],
  ['TRIALING', 'pay UPGRADE', 'unapplied SUBSCRIPTION_CHANGED'],
  ['TRIALING', 'pay EXTRA_SEAT', 'unapplied SUBSCRIPTION_CHANGED'],
  ['TRIALING', 'pay EXTRA_PROJECT', 'unapplied SUBSCRIPTION_CHANGED'],
  ['TRIALING', 'pay SETUP_FEE', 'TRIALING applied'],
  ['ACTIVE', 'pay UPGRADE', 'ACTIVE applied'],
  ['ACTIVE', 'pay EXTRA_SEAT', 'ACTIVE applied'],
  ['ACTIVE', 'pay EXTRA_PROJECT', 'ACTIVE applied'],
  ['ACTIVE', 'pay SETUP_FEE', 'ACTIVE applied'],
  ['ACTIVE (cancel scheduled)', 'pay UPGRADE', 'ACTIVE applied'],
  ['ACTIVE (cancel scheduled)', 'pay EXTRA_SEAT', 'ACTIVE applied'],
  ['ACTIVE (cancel scheduled)', 'pay EXTRA_PROJECT', 'ACTIVE applied'],
  ['ACTIVE (cancel scheduled)', 'pay SETUP_FEE', 'ACTIVE applied'],
  ['GRACE', 'pay UPGRADE', 'unapplied SUBSCRIPTION_CHANGED'],
  ['GRACE', 'pay EXTRA_SEAT', 'unapplied SUBSCRIPTION_CHANGED'],
  ['GRACE', 'pay EXTRA_PROJECT', 'unapplied SUBSCRIPTION_CHANGED'],
  ['GRACE', 'pay SETUP_FEE', 'GRACE applied'],
  ['READ_ONLY', 'pay UPGRADE', 'unapplied SUBSCRIPTION_CHANGED'],
  ['READ_ONLY', 'pay EXTRA_SEAT', 'unapplied SUBSCRIPTION_CHANGED'],
  ['READ_ONLY', 'pay EXTRA_PROJECT', 'unapplied SUBSCRIPTION_CHANGED'],
  ['READ_ONLY', 'pay SETUP_FEE', 'READ_ONLY applied'],
  ['CANCELLED', 'pay UPGRADE', 'unapplied SUBSCRIPTION_CHANGED'],
  ['CANCELLED', 'pay EXTRA_SEAT', 'unapplied SUBSCRIPTION_CHANGED'],
  ['CANCELLED', 'pay EXTRA_PROJECT', 'unapplied SUBSCRIPTION_CHANGED'],
  ['CANCELLED', 'pay SETUP_FEE', 'CANCELLED applied'],
];

describe('subscription transitions (O1, M17-d, M17-e)', () => {
  it('the table covers every from-state x event exactly once', () => {
    const events: Event[] = ['time passes the boundary', 'cancel', 'undo', 'pay renewal', 'pay UPGRADE', 'pay EXTRA_SEAT', 'pay EXTRA_PROJECT', 'pay SETUP_FEE'];
    const keys = TABLE.map(([from, event]) => `${from} / ${event}`).sort();
    expect(keys).toEqual(Object.keys(FROM).flatMap((from) => events.map((e) => `${from} / ${e}`)).sort());
  });

  it.each(TABLE)('%s, %s: %s', (from, event, outcome) => {
    const { row, boundary } = FROM[from]!;
    expect(apply(row, boundary, event)).toBe(outcome);
  });

  it('the pay rows reach every PAYMENT_TRANSITIONS cell', () => {
    const INVOICE_KINDS = Object.keys(PAYMENT_TRANSITIONS) as InvoiceKindValue[];
    const reached = new Set(
      Object.values(FROM).flatMap(({ row }) => INVOICE_KINDS.map((k) => `${k} ${effectiveState(resolveSubscription(row, NOW).status, row.cancelsAt, NOW)}`)),
    );
    expect(reached.size).toBe(Object.keys(PAYMENT_TRANSITIONS).length * 6);
  });

  it('cancel on ACTIVE schedules the end at periodEndsAt; the trial, grace and read-only end at once', () => {
    expect(planCancel(FROM.ACTIVE!.row, NOW)).toEqual({ kind: 'schedule', cancelsAt: later(10) });
    for (const from of ['TRIALING', 'GRACE', 'READ_ONLY']) expect(planCancel(FROM[from]!.row, NOW)).toEqual({ kind: 'now' });
  });

  it('undo is open only before cancelsAt: at it, the company is CANCELLED and undo refused', () => {
    const scheduled = FROM['ACTIVE (cancel scheduled)']!.row;
    expect(canUndoCancel(scheduled, new Date(later(10).getTime() - 1))).toBe(true);
    expect(canUndoCancel(scheduled, later(10))).toBe(false);
    // Written back as CANCELLED by the clock (SubscriptionService.current), it stays refused.
    expect(canUndoCancel({ ...scheduled, status: 'CANCELLED' }, later(10))).toBe(false);
  });
});
