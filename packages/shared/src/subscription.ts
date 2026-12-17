import type { BillingIntervalValue, SubscriptionStatusValue } from './enums';
import { addCalendarMonths } from './refunds';

/** Trial length in days (HANDOVER section 6). Exact milliseconds: 7 x 24 h (D-048). */
export const TRIAL_DAYS = 7;
/**
 * M11 Task 4 (gap 9, Ruling M11-a): a self-serve signup's trial until its email is verified, in days. Verifying
 * the signup email sets the trial end to company creation + TRIAL_DAYS. Exact milliseconds, as TRIAL_DAYS.
 */
export const UNVERIFIED_TRIAL_DAYS = 3;
/** Grace period in days after a missed renewal (HANDOVER section 6). Exact milliseconds: 5 x 24 h (D-048). */
export const GRACE_DAYS = 5;
/** The trial banner starts this many days before the trial ends. */
export const TRIAL_REMINDER_DAYS = 2;
/** One day as an exact duration. Subscription durations are never company-zone calendar days. */
export const DAY_MS = 86_400_000;

/** The stored columns the state machine reads. */
export interface SubscriptionTimes {
  status: SubscriptionStatusValue;
  trialEndsAt: Date | null;
  periodEndsAt: Date | null;
  graceEndsAt: Date | null;
  /**
   * M17 (O1, M17-d): when a scheduled cancel takes effect, the paid period's end; null when none is scheduled. From
   * this instant the company is CANCELLED (read-only) with no grace, with no job running (Review Focus 1).
   */
  cancelsAt: Date | null;
}

export interface ResolvedSubscription {
  /** The effective status at `now`. */
  status: SubscriptionStatusValue;
  /** When the current state ends: the trial end, period end or grace end. Null for READ_ONLY and CANCELLED. */
  endsAt: Date | null;
  /** `ceil((endsAt - now) / 24 h)`, for the banners. Null when `endsAt` is null. */
  daysLeft: number | null;
  /** The value `subscriptions.graceEndsAt` should hold. Resolving the written row again yields the same value. */
  graceEndsAt: Date | null;
}

/** Whole days left until `endsAt`, rounded up; 0 at or after it. */
export function daysLeft(endsAt: Date, now: Date): number {
  return Math.max(0, Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS));
}

function ending(status: SubscriptionStatusValue, endsAt: Date | null, graceEndsAt: Date | null, now: Date): ResolvedSubscription {
  return { status, endsAt, daysLeft: endsAt ? daysLeft(endsAt, now) : null, graceEndsAt };
}

/**
 * The D-048 state machine. Boundaries are half-open: at exactly `trialEndsAt` the trial has
 * ended, and at exactly `periodEndsAt` grace has begun. Never throws: a row missing the date
 * its status needs resolves to READ_ONLY (fail closed), because this runs on every request.
 */
export function resolveSubscription(row: SubscriptionTimes, now: Date): ResolvedSubscription {
  const t = now.getTime();
  switch (row.status) {
    case 'TRIALING': {
      // A trial is not a renewal: §6 grants grace only after a missed renewal.
      if (row.trialEndsAt && t < row.trialEndsAt.getTime()) return ending('TRIALING', row.trialEndsAt, null, now);
      return ending('READ_ONLY', null, null, now);
    }
    case 'ACTIVE':
    case 'GRACE': {
      // O1: a scheduled cancel ends the paid time at `cancelsAt`, straight to CANCELLED: no grace, no read-only.
      if (row.cancelsAt && t >= row.cancelsAt.getTime()) return ending('CANCELLED', null, row.graceEndsAt, now);
      if (!row.periodEndsAt) return ending('READ_ONLY', null, null, now);
      const periodEnd = row.periodEndsAt.getTime();
      if (t < periodEnd) return ending('ACTIVE', row.periodEndsAt, null, now);
      const graceEndsAt = new Date(periodEnd + GRACE_DAYS * DAY_MS);
      if (t < graceEndsAt.getTime()) return ending('GRACE', graceEndsAt, graceEndsAt, now);
      return ending('READ_ONLY', null, graceEndsAt, now);
    }
    case 'READ_ONLY':
    case 'CANCELLED':
      // Only a payment leaves these; the clock never does.
      return ending(row.status, null, row.graceEndsAt, now);
  }
}

/** What `POST /billing/cancel` does to a row at `now` (O1, M17-d). */
export type CancelPlan =
  | { kind: 'schedule'; cancelsAt: Date }
  | { kind: 'now' }
  | { kind: 'refuse'; reason: 'ALREADY_CANCELLED' };

/**
 * O1/M17-d: an ACTIVE company with paid time left schedules the end at `periodEndsAt` (full access until then); a trial,
 * grace or read-only company has no paid time left and is CANCELLED at once; a CANCELLED company, or one whose cancel is
 * already scheduled, is refused `ALREADY_CANCELLED`.
 */
export function planCancel(row: SubscriptionTimes, now: Date): CancelPlan {
  const { status } = resolveSubscription(row, now);
  if (status === 'CANCELLED' || cancelScheduled(row, now)) return { kind: 'refuse', reason: 'ALREADY_CANCELLED' };
  if (status === 'ACTIVE' && row.periodEndsAt) return { kind: 'schedule', cancelsAt: row.periodEndsAt };
  return { kind: 'now' };
}

/** M17-e/M17-q: a cancel is scheduled and has not yet taken effect (the company is still ACTIVE until `cancelsAt`). */
export function cancelScheduled(row: SubscriptionTimes, now: Date): boolean {
  return row.cancelsAt !== null && now.getTime() < row.cancelsAt.getTime() && resolveSubscription(row, now).status === 'ACTIVE';
}

/** M17-e: undo is open only while a scheduled cancel has not taken effect (`now < cancelsAt`). */
export function canUndoCancel(row: SubscriptionTimes, now: Date): boolean {
  return cancelScheduled(row, now);
}

/** The columns a paid renewal sets, whatever the row held before (M18 T3, audit-carry T-tx and B2). */
export interface RenewedTimes {
  status: 'ACTIVE';
  periodStartsAt: Date;
  periodEndsAt: Date;
  graceEndsAt: null;
  /** M17-e/M17-q: a paid renewal ends any cancel, scheduled or already taken effect. */
  cancelsAt: null;
  /** M18 (B2): and its date, so a later refund or the platform page never reads a pre-renewal cancel as current. */
  cancelledAt: null;
}

/**
 * M18 T3 (audit-carry T-tx, B2): `row` after a paid renewal of `period`: ACTIVE, the new period, no grace, and no
 * cancel (neither `cancelsAt` nor `cancelledAt`). `BillingService`'s SUBSCRIPTION effect writes exactly these columns
 * (it passes its other columns as `row`), and the transition table's "pay renewal" column calls it, so the two cannot
 * drift.
 */
export function renewedTimes<T extends object>(row: T, period: { start: Date; end: Date }): Omit<T, keyof RenewedTimes> & RenewedTimes {
  return { ...row, status: 'ACTIVE', periodStartsAt: period.start, periodEndsAt: period.end, graceEndsAt: null, cancelsAt: null, cancelledAt: null };
}

/**
 * `from` plus one calendar month or year, in UTC, with the day clamped to the target month's
 * length (31 Jan + 1 month = 28 or 29 Feb; 29 Feb + 1 year = 28 Feb). Time of day is kept.
 */
export function addInterval(from: Date, interval: BillingIntervalValue): Date {
  return addCalendarMonths(from, interval === 'ANNUAL' ? 12 : 1);
}

/**
 * D-049: whether a company in this effective status may change its data or export it. READ_ONLY and
 * CANCELLED may only read (and pay); every other status writes. The one rule the API's refusal, `/me`
 * and the offline snapshot all read.
 */
export function subscriptionWritable(status: SubscriptionStatusValue): boolean {
  return status !== 'READ_ONLY' && status !== 'CANCELLED';
}

/**
 * M17-f (D-146 item 3): who may take the one full export. A READ_ONLY company (a lapsed paid company or a lapsed
 * trial) may take it without cancelling, as a CANCELLED one always could. The API's request (`requestExport`), the
 * platform serve (`exportCompany`) and reset (`resetExport`), and the web's export card (`Billing.tsx`) and platform
 * company page (`CompanyDetail.tsx`) all call this one predicate so they cannot drift (M18 T3, audit-carry B3).
 *
 * Pass the RESOLVED status, so a scheduled cancel that has not yet reached its date is still ACTIVE here and gets no
 * export, and one past its date is CANCELLED.
 *
 * TRIALING, ACTIVE and GRACE are refused with `BILLING_ACTION_UNAVAILABLE` reason `NOT_CANCELLED` (the reason string
 * shipped clients map; deliberately not renamed).
 */
export function exportAllowed(status: SubscriptionStatusValue): boolean {
  return status === 'READ_ONLY' || status === 'CANCELLED';
}
