import { describe, expect, it } from 'vitest';
import { addCalendarMonths, REFUND_END_ACCESS, REFUND_REASONS, refundForPeriod, unusedWholeMonths } from './refunds';
import { addInterval } from './subscription';

const d = (iso: string) => new Date(iso);
const NOV1 = d('2026-11-01T00:00:00.000Z');
const NOV1_NEXT_YEAR = d('2027-11-01T00:00:00.000Z');

describe('addCalendarMonths (M17b R3)', () => {
  it('adds calendar months from the start, clamping the day to the month length and keeping the time of day', () => {
    expect(addCalendarMonths(NOV1, 2)).toEqual(d('2027-01-01T00:00:00.000Z'));
    const jan31 = d('2027-01-31T08:30:00.000Z');
    expect(addCalendarMonths(jan31, 1)).toEqual(d('2027-02-28T08:30:00.000Z'));
    // Counted from the start each time, so the 31st comes back after a short month.
    expect(addCalendarMonths(jan31, 2)).toEqual(d('2027-03-31T08:30:00.000Z'));
    expect(addCalendarMonths(jan31, 0)).toEqual(jan31);
  });
});

describe('unusedWholeMonths (M17b O1, R3)', () => {
  it('an annual period from Nov 1, at Dec 16: two months started, ten unused', () => {
    expect(unusedWholeMonths(NOV1, NOV1_NEXT_YEAR, d('2026-12-16T10:00:00.000Z'))).toEqual({ used: 2, unused: 10, total: 12 });
  });

  it('at the very start, the first month has started: used 1, unused 11', () => {
    expect(unusedWholeMonths(NOV1, NOV1_NEXT_YEAR, NOV1)).toEqual({ used: 1, unused: 11, total: 12 });
  });

  it('a month boundary counts the new month as started from its first instant', () => {
    expect(unusedWholeMonths(NOV1, NOV1_NEXT_YEAR, d('2026-11-30T23:59:59.999Z'))).toEqual({ used: 1, unused: 11, total: 12 });
    expect(unusedWholeMonths(NOV1, NOV1_NEXT_YEAR, d('2026-12-01T00:00:00.000Z'))).toEqual({ used: 2, unused: 10, total: 12 });
  });

  it('at the period end, or after it, nothing is unused', () => {
    expect(unusedWholeMonths(NOV1, NOV1_NEXT_YEAR, NOV1_NEXT_YEAR)).toEqual({ used: 12, unused: 0, total: 12 });
    expect(unusedWholeMonths(NOV1, NOV1_NEXT_YEAR, d('2028-01-01T00:00:00.000Z'))).toEqual({ used: 12, unused: 0, total: 12 });
  });

  it('a period that has not started is wholly unused', () => {
    expect(unusedWholeMonths(NOV1_NEXT_YEAR, d('2028-11-01T00:00:00.000Z'), d('2027-10-31T23:59:59.999Z'))).toEqual({ used: 0, unused: 12, total: 12 });
  });

  it('a monthly period is one month: used once started', () => {
    const end = d('2026-12-01T00:00:00.000Z');
    expect(unusedWholeMonths(NOV1, end, d('2026-10-31T00:00:00.000Z'))).toEqual({ used: 0, unused: 1, total: 1 });
    expect(unusedWholeMonths(NOV1, end, d('2026-11-13T00:00:00.000Z'))).toEqual({ used: 1, unused: 0, total: 1 });
  });

  it('counts from a clamped start (Jan 31) in calendar months', () => {
    const start = d('2027-01-31T00:00:00.000Z');
    const end = d('2028-01-31T00:00:00.000Z');
    // Feb 28 is the second month's start; Feb 27 is still the first month.
    expect(unusedWholeMonths(start, end, d('2027-02-27T23:00:00.000Z')).used).toBe(1);
    expect(unusedWholeMonths(start, end, d('2027-02-28T00:00:00.000Z')).used).toBe(2);
  });

  it('a truncated end (an earlier refund) counts only the months before it', () => {
    // Refunded at Dec 16: the period now ends Jan 1, two months in; nothing more is unused.
    expect(unusedWholeMonths(NOV1, d('2027-01-01T00:00:00.000Z'), d('2026-12-20T00:00:00.000Z'))).toEqual({ used: 2, unused: 0, total: 2 });
  });
});

describe('refundForPeriod (M17b R3)', () => {
  it('pays floor(amount x unused / months in the period)', () => {
    expect(refundForPeriod(120_000, 10, 12)).toBe(100_000);
    expect(refundForPeriod(100_000, 10, 12)).toBe(83_333); // 83,333.33 rounds down
    expect(refundForPeriod(100_000, 12, 12)).toBe(100_000);
    expect(refundForPeriod(100_000, 0, 12)).toBe(0);
  });
});

describe('one month arithmetic (M17b fix round 1, M6)', () => {
  it('addInterval is addCalendarMonths by 1 or 12, so periods and refunds count the same months', () => {
    for (const iso of ['2027-01-31T08:00:00.000Z', '2028-02-29T00:00:00.000Z', '2026-11-01T00:00:00.000Z']) {
      expect(addInterval(d(iso), 'MONTHLY')).toEqual(addCalendarMonths(d(iso), 1));
      expect(addInterval(d(iso), 'ANNUAL')).toEqual(addCalendarMonths(d(iso), 12));
    }
  });
});

describe('REFUND_REASONS and REFUND_END_ACCESS (R4, M17c C8)', () => {
  it('match the payment_refunds CHECKs: TERMS_CHANGE (T8) and the three disputes; NOW, MONTH_END, PERIOD_END, NONE', () => {
    expect([...REFUND_REASONS]).toEqual(['TERMS_CHANGE', 'FORGOT_TO_CANCEL', 'WRONG_PLAN', 'NOT_AS_PROMISED']);
    expect([...REFUND_END_ACCESS]).toEqual(['NOW', 'MONTH_END', 'PERIOD_END', 'NONE']);
  });
});
