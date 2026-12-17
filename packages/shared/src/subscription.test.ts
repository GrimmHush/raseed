import { describe, expect, it } from 'vitest';
import {
  DAY_MS,
  GRACE_DAYS,
  TRIAL_DAYS,
  TRIAL_REMINDER_DAYS,
  UNVERIFIED_TRIAL_DAYS,
  addInterval,
  daysLeft,
  exportAllowed,
  renewedTimes,
  resolveSubscription,
  subscriptionWritable,
  type SubscriptionTimes,
} from './subscription';

const T = new Date('2026-12-01T09:00:00.000Z');
const at = (base: Date, ms: number) => new Date(base.getTime() + ms);
const GRACE_MS = GRACE_DAYS * DAY_MS;

function row(over: Partial<SubscriptionTimes>): SubscriptionTimes {
  return { status: 'TRIALING', trialEndsAt: null, periodEndsAt: null, graceEndsAt: null, cancelsAt: null, ...over };
}

describe('subscription constants', () => {
  it('pins the trial, grace and reminder lengths', () => {
    expect(TRIAL_DAYS).toBe(7);
    // M11 Task 4 (Ruling M11-a): a signup until its email is verified.
    expect(UNVERIFIED_TRIAL_DAYS).toBe(3);
    expect(GRACE_DAYS).toBe(5);
    expect(TRIAL_REMINDER_DAYS).toBe(2);
    expect(DAY_MS).toBe(86_400_000);
  });
});

describe('resolveSubscription (D-048)', () => {
  describe('TRIALING', () => {
    const trial = row({ status: 'TRIALING', trialEndsAt: T });

    it('is TRIALING 1 ms before trialEndsAt, with the trial end as endsAt', () => {
      expect(resolveSubscription(trial, at(T, -1))).toEqual({ status: 'TRIALING', endsAt: T, daysLeft: 1, graceEndsAt: null });
    });
    it('is READ_ONLY at exactly trialEndsAt (half-open; no grace after a trial)', () => {
      expect(resolveSubscription(trial, T)).toEqual({ status: 'READ_ONLY', endsAt: null, daysLeft: null, graceEndsAt: null });
    });
    it('is READ_ONLY 1 ms after trialEndsAt', () => {
      expect(resolveSubscription(trial, at(T, 1)).status).toBe('READ_ONLY');
    });
    it('fails closed (READ_ONLY) when a trial has no end recorded', () => {
      expect(resolveSubscription(row({ status: 'TRIALING' }), T).status).toBe('READ_ONLY');
    });
  });

  describe.each(['ACTIVE', 'GRACE'] as const)('%s', (status) => {
    const paid = row({ status, periodEndsAt: T });
    const graceEnd = at(T, GRACE_MS);

    it('is ACTIVE 1 ms before periodEndsAt, with no grace end', () => {
      expect(resolveSubscription(paid, at(T, -1))).toEqual({ status: 'ACTIVE', endsAt: T, daysLeft: 1, graceEndsAt: null });
    });
    it('is GRACE at exactly periodEndsAt, ending 5 x 24 h later', () => {
      expect(resolveSubscription(paid, T)).toEqual({ status: 'GRACE', endsAt: graceEnd, daysLeft: 5, graceEndsAt: graceEnd });
    });
    it('is GRACE 1 ms after periodEndsAt', () => {
      expect(resolveSubscription(paid, at(T, 1)).status).toBe('GRACE');
    });
    it('is GRACE 1 ms before the grace end', () => {
      expect(resolveSubscription(paid, at(graceEnd, -1))).toEqual({ status: 'GRACE', endsAt: graceEnd, daysLeft: 1, graceEndsAt: graceEnd });
    });
    it('is READ_ONLY at exactly periodEndsAt + 5 days, keeping the grace end', () => {
      expect(resolveSubscription(paid, graceEnd)).toEqual({ status: 'READ_ONLY', endsAt: null, daysLeft: null, graceEndsAt: graceEnd });
    });
    it('is READ_ONLY 1 ms after periodEndsAt + 5 days', () => {
      expect(resolveSubscription(paid, at(graceEnd, 1)).status).toBe('READ_ONLY');
    });
    it('fails closed (READ_ONLY) when no period end is recorded', () => {
      expect(resolveSubscription(row({ status }), T).status).toBe('READ_ONLY');
    });
  });

  describe.each(['READ_ONLY', 'CANCELLED'] as const)('%s', (status) => {
    const graceEndsAt = at(T, GRACE_MS);
    it.each([
      ['before the period end', at(T, -DAY_MS)],
      ['at the period end', T],
      ['long after', at(T, 400 * DAY_MS)],
    ])('stays %s %s (only a payment leaves it), keeping its stored grace end', (_label, now) => {
      // A future periodEndsAt does not revive it: the clock never leaves this state.
      expect(resolveSubscription(row({ status, periodEndsAt: T, trialEndsAt: T, graceEndsAt }), now)).toEqual({
        status,
        endsAt: null,
        daysLeft: null,
        graceEndsAt,
      });
    });
  });

  describe('a scheduled cancel (O1, M17-d)', () => {
    const scheduled = row({ status: 'ACTIVE', periodEndsAt: T, cancelsAt: T });

    it('is ACTIVE 1 ms before cancelsAt, ending at it', () => {
      expect(resolveSubscription(scheduled, at(T, -1))).toEqual({ status: 'ACTIVE', endsAt: T, daysLeft: 1, graceEndsAt: null });
    });
    it('is CANCELLED at exactly cancelsAt, with no end and no grace (Review Focus 1: from the date alone)', () => {
      expect(resolveSubscription(scheduled, T)).toEqual({ status: 'CANCELLED', endsAt: null, daysLeft: null, graceEndsAt: null });
    });
    it('is CANCELLED long after, never GRACE or READ_ONLY', () => {
      expect(resolveSubscription(scheduled, at(T, GRACE_MS + 1)).status).toBe('CANCELLED');
    });
    it('a stored GRACE row with a passed cancelsAt is CANCELLED too', () => {
      expect(resolveSubscription({ ...scheduled, status: 'GRACE' }, at(T, 1)).status).toBe('CANCELLED');
    });
    it('cancelsAt null keeps the old results', () => {
      expect(resolveSubscription(row({ status: 'ACTIVE', periodEndsAt: T }), T).status).toBe('GRACE');
    });
    it('the written CANCELLED row resolves to itself', () => {
      const first = resolveSubscription(scheduled, at(T, 1));
      expect(resolveSubscription({ ...scheduled, status: first.status, graceEndsAt: first.graceEndsAt }, at(T, 1))).toEqual(first);
    });
  });

  it('is a fixed point: resolving the written result again at the same instant changes nothing', () => {
    const cases: [SubscriptionTimes, Date][] = [
      [row({ status: 'TRIALING', trialEndsAt: T }), at(T, 1)],
      [row({ status: 'ACTIVE', periodEndsAt: T }), at(T, 1)],
      [row({ status: 'ACTIVE', periodEndsAt: T }), at(T, GRACE_MS + 1)],
      [row({ status: 'GRACE', periodEndsAt: T }), at(T, -1)],
    ];
    for (const [stored, now] of cases) {
      const first = resolveSubscription(stored, now);
      const written = { ...stored, status: first.status, graceEndsAt: first.graceEndsAt };
      expect(resolveSubscription(written, now)).toEqual(first);
    }
  });
});

describe('daysLeft', () => {
  it('rounds up partial days', () => {
    expect(daysLeft(at(T, 1), T)).toBe(1);
    expect(daysLeft(at(T, DAY_MS), T)).toBe(1);
    expect(daysLeft(at(T, DAY_MS + 1), T)).toBe(2);
    expect(daysLeft(at(T, 7 * DAY_MS), T)).toBe(7);
    expect(daysLeft(at(T, 7 * DAY_MS - 1), T)).toBe(7);
  });
  it('is 0 at or after the end', () => {
    expect(daysLeft(T, T)).toBe(0);
    expect(daysLeft(at(T, -1), T)).toBe(0);
  });
});

describe('addInterval (UTC, day clamped)', () => {
  const d = (iso: string) => new Date(iso);
  it.each([
    ['31 Jan + 1 month, non-leap', '2026-01-31T10:30:00.000Z', 'MONTHLY', '2026-02-28T10:30:00.000Z'],
    ['31 Jan + 1 month, leap', '2028-01-31T10:30:00.000Z', 'MONTHLY', '2028-02-29T10:30:00.000Z'],
    ['29 Feb + 1 year', '2028-02-29T00:00:00.000Z', 'ANNUAL', '2029-02-28T00:00:00.000Z'],
    ['28 Feb + 1 year into a leap year', '2027-02-28T00:00:00.000Z', 'ANNUAL', '2028-02-28T00:00:00.000Z'],
    ['29 Feb + 1 month', '2028-02-29T12:00:00.000Z', 'MONTHLY', '2028-03-29T12:00:00.000Z'],
    ['31 Dec + 1 month', '2026-12-31T23:59:59.999Z', 'MONTHLY', '2027-01-31T23:59:59.999Z'],
    ['31 Dec + 1 year', '2026-12-31T23:59:59.999Z', 'ANNUAL', '2027-12-31T23:59:59.999Z'],
    ['31 Mar + 1 month', '2026-03-31T05:00:00.000Z', 'MONTHLY', '2026-04-30T05:00:00.000Z'],
    ['15 Jun + 1 month', '2026-06-15T05:00:00.000Z', 'MONTHLY', '2026-07-15T05:00:00.000Z'],
  ] as const)('%s', (_label, from, interval, expected) => {
    expect(addInterval(d(from), interval).toISOString()).toBe(expected);
  });
  it('does not mutate its argument', () => {
    const from = d('2026-01-31T00:00:00.000Z');
    addInterval(from, 'MONTHLY');
    expect(from.toISOString()).toBe('2026-01-31T00:00:00.000Z');
  });
});

describe('subscriptionWritable (D-049)', () => {
  it('is false only in READ_ONLY and CANCELLED', () => {
    expect(['TRIALING', 'ACTIVE', 'GRACE', 'READ_ONLY', 'CANCELLED'].map((s) => subscriptionWritable(s as SubscriptionTimes['status']))).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });
});

/** M17-f, moved to shared in M18 T3 (audit-carry B3): the one predicate behind the API's export routes and the web's export UI. */
describe('exportAllowed', () => {
  it.each(['TRIALING', 'ACTIVE', 'GRACE', 'READ_ONLY', 'CANCELLED'] as const)('%s', (status) => {
    expect(exportAllowed(status)).toBe(status === 'READ_ONLY' || status === 'CANCELLED');
  });
  it('covers READ_ONLY and CANCELLED, and refuses TRIALING, ACTIVE and GRACE', () => {
    expect(exportAllowed('READ_ONLY')).toBe(true);
    expect(exportAllowed('CANCELLED')).toBe(true);
    for (const s of ['TRIALING', 'ACTIVE', 'GRACE'] as const) expect(exportAllowed(s)).toBe(false);
  });
});

/** M18 T3 (audit-carry T-tx, B2): the columns a paid renewal writes. */
describe('renewedTimes', () => {
  const start = new Date('2027-01-10T00:00:00.000Z');
  const end = new Date('2027-02-10T00:00:00.000Z');
  it('ACTIVE, the new period, no grace and no cancel: both cancelsAt and cancelledAt cleared', () => {
    const row = { status: 'CANCELLED' as const, periodStartsAt: null, periodEndsAt: null, graceEndsAt: new Date(0), cancelsAt: new Date(1), cancelledAt: new Date(2), planId: 'BASIC' };
    expect(renewedTimes(row, { start, end })).toEqual({
      status: 'ACTIVE',
      periodStartsAt: start,
      periodEndsAt: end,
      graceEndsAt: null,
      cancelsAt: null,
      cancelledAt: null,
      planId: 'BASIC',
    });
  });
  it('keeps the columns it does not own, and does not change its argument', () => {
    const row = { planId: 'PROFESSIONAL', interval: 'ANNUAL' };
    expect(renewedTimes(row, { start, end })).toMatchObject({ planId: 'PROFESSIONAL', interval: 'ANNUAL', status: 'ACTIVE' });
    expect(row).toEqual({ planId: 'PROFESSIONAL', interval: 'ANNUAL' });
  });
});
