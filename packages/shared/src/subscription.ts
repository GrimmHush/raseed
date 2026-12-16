import type { BillingIntervalValue, SubscriptionStatusValue } from './enums';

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

/**
 * `from` plus one calendar month or year, in UTC, with the day clamped to the target month's
 * length (31 Jan + 1 month = 28 or 29 Feb; 29 Feb + 1 year = 28 Feb). Time of day is kept.
 */
export function addInterval(from: Date, interval: BillingIntervalValue): Date {
  const months = interval === 'ANNUAL' ? 12 : 1;
  const day = from.getUTCDate();
  const out = new Date(from.getTime());
  out.setUTCDate(1);
  out.setUTCMonth(out.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(day, lastDay));
  return out;
}

/**
 * D-049: whether a company in this effective status may change its data or export it. READ_ONLY and
 * CANCELLED may only read (and pay); every other status writes. The one rule the API's refusal, `/me`
 * and the offline snapshot all read.
 */
export function subscriptionWritable(status: SubscriptionStatusValue): boolean {
  return status !== 'READ_ONLY' && status !== 'CANCELLED';
}
