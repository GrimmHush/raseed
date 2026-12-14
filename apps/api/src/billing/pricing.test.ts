import { DAY_MS } from '@raseed/shared';
import {
  INTERVAL_MS,
  companyEffectiveFrom,
  extraProjectAmount,
  extraSeatAmount,
  honourUntil,
  newPeriod,
  periodStart,
  planPrice,
  prorate,
  resolvePrice,
  resolvePriceDetailed,
  seatMultiplier,
  subscriptionAmount,
  upgradeAmount,
  type PlanPriceRow,
  type PlanPrices,
} from './pricing';

// The seeded price list (prisma/seed.ts). Prices come from rows; these are test rows, not constants of the code.
const BASIC: PlanPrices = { monthlyPriceKes: 10_000, annualPriceKes: 100_000, extraSeatPriceKes: 2_000, extraProjectPriceKes: 5_000 };
const ENT: PlanPrices = { monthlyPriceKes: 30_000, annualPriceKes: 300_000, extraSeatPriceKes: 2_000, extraProjectPriceKes: 5_000 };
const PRO: PlanPrices = { monthlyPriceKes: 18_000, annualPriceKes: 180_000, extraSeatPriceKes: 2_000, extraProjectPriceKes: 5_000 };

const NOW = new Date('2027-03-10T09:00:00.000Z');
const at = (ms: number) => new Date(NOW.getTime() + ms);

describe('pricing (D-050), integer shillings, one ceil division', () => {
  describe('plan price and seat multiplier', () => {
    it('reads the plan row for the interval', () => {
      expect(planPrice(BASIC, 'MONTHLY')).toBe(10_000);
      expect(planPrice(BASIC, 'ANNUAL')).toBe(100_000);
    });
    it('an annual extra seat is 12 x monthly (Ruling M6-a), not the 10x plan discount', () => {
      expect(seatMultiplier('MONTHLY')).toBe(1);
      expect(seatMultiplier('ANNUAL')).toBe(12);
    });
    it('proration intervals are 30 and 365 days (M-6k)', () => {
      expect(INTERVAL_MS.MONTHLY).toBe(30 * DAY_MS);
      expect(INTERVAL_MS.ANNUAL).toBe(365 * DAY_MS);
    });
  });

  describe('new period (SUBSCRIPTION)', () => {
    it('monthly: plan price plus active extra seats x seat price', () => {
      expect(subscriptionAmount(BASIC, 'MONTHLY', 0, 0)).toBe(10_000);
      expect(subscriptionAmount(BASIC, 'MONTHLY', 2, 0)).toBe(14_000);
    });
    it('annual: plan annual price plus seats at 12 x monthly', () => {
      expect(subscriptionAmount(BASIC, 'ANNUAL', 2, 0)).toBe(100_000 + 2 * 2_000 * 12);
      expect(subscriptionAmount(PRO, 'ANNUAL', 0, 0)).toBe(180_000);
    });
  });

  describe('extra projects (M8)', () => {
    it('adds extraProjects x project price, 12 x monthly when annual', () => {
      expect(subscriptionAmount(ENT, 'MONTHLY', 0, 2)).toBe(40_000);
      expect(subscriptionAmount(ENT, 'ANNUAL', 0, 1)).toBe(360_000);
      expect(subscriptionAmount(BASIC, 'MONTHLY', 1, 3)).toBe(27_000);
    });
    it('prorates one extra project over half a month', () => {
      expect(extraProjectAmount(ENT, 'MONTHLY', 1, at(15 * DAY_MS), NOW)).toBe(2_500);
    });
  });

  describe('prorate', () => {
    it('is exact when the division is exact', () => {
      expect(prorate(8_000, 15 * DAY_MS, INTERVAL_MS.MONTHLY)).toBe(4_000);
    });
    it('rounds up to the next shilling', () => {
      expect(prorate(8_000, 10 * DAY_MS, INTERVAL_MS.MONTHLY)).toBe(2_667); // 2666.67
      expect(prorate(8_000, 1, INTERVAL_MS.MONTHLY)).toBe(1);
    });
    it('is never negative: nothing remaining, or a past end, is 0', () => {
      expect(prorate(8_000, 0, INTERVAL_MS.MONTHLY)).toBe(0);
      expect(prorate(8_000, -DAY_MS, INTERVAL_MS.MONTHLY)).toBe(0);
      expect(prorate(-5, DAY_MS, INTERVAL_MS.MONTHLY)).toBe(0);
    });
    it('stays exact past 2^53 (50 annual seats over a year)', () => {
      const full = 50 * 2_000 * 12; // 1,200,000
      expect(prorate(full, INTERVAL_MS.ANNUAL, INTERVAL_MS.ANNUAL)).toBe(1_200_000);
      expect(prorate(full, INTERVAL_MS.ANNUAL + 1, INTERVAL_MS.ANNUAL)).toBe(1_200_001);
      expect(prorate(full, INTERVAL_MS.ANNUAL - 1, INTERVAL_MS.ANNUAL)).toBe(1_200_000);
      // 1,234,567 x 11,622,958,903 is 1 more than a multiple of 365 days in ms (~1.4e16, past 2^53). A float
      // product rounds that 1 away and `Math.ceil` gives 455,014; the exact answer rounds up to 455,015.
      expect(prorate(1_234_567, 11_622_958_903, INTERVAL_MS.ANNUAL)).toBe(455_015);
    });
  });

  describe('upgrade (UPGRADE)', () => {
    it('charges the price difference for the remaining part of the interval', () => {
      expect(upgradeAmount(BASIC, PRO, 'MONTHLY', at(15 * DAY_MS), NOW)).toBe(4_000);
      expect(upgradeAmount(BASIC, PRO, 'ANNUAL', at(73 * DAY_MS), NOW)).toBe(16_000); // 80,000 x 73/365
    });
    it('after an early renewal the remainder exceeds one interval, and stays linear', () => {
      expect(upgradeAmount(BASIC, PRO, 'MONTHLY', at(45 * DAY_MS), NOW)).toBe(12_000);
    });
    it('a day-0 upgrade in a 31-day month charges about 103% of the difference (M6-k)', () => {
      expect(upgradeAmount(BASIC, PRO, 'MONTHLY', at(31 * DAY_MS), NOW)).toBe(Math.ceil((8_000 * 31) / 30));
    });
    it('is never negative', () => {
      expect(upgradeAmount(PRO, BASIC, 'MONTHLY', at(15 * DAY_MS), NOW)).toBe(0);
      expect(upgradeAmount(BASIC, PRO, 'MONTHLY', at(-DAY_MS), NOW)).toBe(0);
    });
  });

  describe('extra seats (EXTRA_SEAT)', () => {
    it('monthly: qty x seat price x remaining / 30 days', () => {
      expect(extraSeatAmount(BASIC, 'MONTHLY', 2, at(15 * DAY_MS), NOW)).toBe(2_000);
    });
    it('annual: seats at 12 x monthly, prorated over 365 days, rounded up', () => {
      expect(extraSeatAmount(BASIC, 'ANNUAL', 3, at(100 * DAY_MS), NOW)).toBe(19_727); // 72,000 x 100/365 = 19726.03
    });
  });

  describe('period start per effective status', () => {
    const periodEndsAt = new Date('2027-03-20T00:00:00.000Z');
    const trialEndsAt = new Date('2027-03-14T00:00:00.000Z');

    it('ACTIVE (early renewal): the current period end', () => {
      expect(periodStart({ status: 'ACTIVE', trialEndsAt: null, periodEndsAt }, NOW)).toEqual(periodEndsAt);
    });
    it('GRACE: the missed period end, so the grace days are paid', () => {
      const missed = new Date('2027-03-08T00:00:00.000Z');
      expect(periodStart({ status: 'GRACE', trialEndsAt: null, periodEndsAt: missed }, NOW)).toEqual(missed);
    });
    it('TRIALING: max(now, trial end), so unused trial days are kept', () => {
      expect(periodStart({ status: 'TRIALING', trialEndsAt, periodEndsAt: null }, NOW)).toEqual(trialEndsAt);
      const ended = new Date('2027-03-01T00:00:00.000Z');
      expect(periodStart({ status: 'TRIALING', trialEndsAt: ended, periodEndsAt: null }, NOW)).toEqual(NOW);
    });
    it.each(['READ_ONLY', 'CANCELLED'] as const)('%s: now', (status) => {
      expect(periodStart({ status, trialEndsAt, periodEndsAt }, NOW)).toEqual(NOW);
    });
    it('falls back to now when the date the status needs is missing', () => {
      expect(periodStart({ status: 'ACTIVE', trialEndsAt: null, periodEndsAt: null }, NOW)).toEqual(NOW);
      expect(periodStart({ status: 'TRIALING', trialEndsAt: null, periodEndsAt: null }, NOW)).toEqual(NOW);
    });
    it('newPeriod ends one calendar interval after the start', () => {
      expect(newPeriod({ status: 'TRIALING', trialEndsAt, periodEndsAt: null }, 'MONTHLY', NOW)).toEqual({
        start: trialEndsAt,
        end: new Date('2027-04-14T00:00:00.000Z'),
      });
      expect(newPeriod({ status: 'GRACE', trialEndsAt: null, periodEndsAt: new Date('2027-01-31T00:00:00.000Z') }, 'MONTHLY', NOW).end).toEqual(
        new Date('2027-02-28T00:00:00.000Z'),
      );
      expect(newPeriod({ status: 'READ_ONLY', trialEndsAt: null, periodEndsAt: null }, 'ANNUAL', NOW).end).toEqual(
        new Date('2028-03-10T09:00:00.000Z'),
      );
    });
  });
});

describe('effective-dated prices (M15, O5, A4, D-117)', () => {
  const EPOCH = new Date('1970-01-01T00:00:00.000Z');
  const row = (id: string, effectiveFrom: string, createdAt: string, prices: Partial<PlanPrices> = {}): PlanPriceRow => ({
    id,
    planId: 'BASIC',
    effectiveFrom: new Date(effectiveFrom),
    createdAt: new Date(createdAt),
    ...BASIC,
    ...prices,
    monthlyPriceUsd: 75,
    annualPriceUsd: 750,
    extraSeatPriceUsd: 15,
    extraProjectPriceUsd: 40,
  });
  const baseline: PlanPriceRow = { ...row('base', EPOCH.toISOString(), '2026-01-01T00:00:00.000Z') };
  // A rise scheduled on 2026-12-01 for 2027-01-15.
  const rise = row('rise', '2027-01-15T00:00:00.000Z', '2026-12-01T00:00:00.000Z', { monthlyPriceKes: 12_000, annualPriceKes: 120_000 });
  const existing = { createdAt: new Date('2026-06-01T00:00:00.000Z') };
  const none = new Map<string, Date>();
  const at = (iso: string) => new Date(iso);

  it('resolvePrice: a rise applies 30 days after the notice was sent, not before', () => {
    const sent = new Map([['rise', at('2027-01-01T00:00:00.000Z')]]);
    // Rows in any order.
    const rows = [rise, baseline];
    expect(resolvePrice(rows, at('2027-01-15T00:00:00.000Z'), existing, sent).id).toBe('base');
    expect(resolvePrice(rows, at('2027-01-30T23:59:59.999Z'), existing, sent).id).toBe('base');
    expect(resolvePrice(rows, at('2027-01-31T00:00:00.000Z'), existing, sent).id).toBe('rise');
    expect(companyEffectiveFrom(rise, baseline, existing, at('2027-01-01T00:00:00.000Z'))).toEqual(at('2027-01-31T00:00:00.000Z'));
    // A notice sent more than 30 days ahead: the rise applies on its own date, not earlier.
    const early = new Map([['rise', at('2026-12-01T00:00:00.000Z')]]);
    expect(resolvePrice(rows, at('2027-01-14T23:59:59.999Z'), existing, early).id).toBe('base');
    expect(resolvePrice(rows, at('2027-01-15T00:00:00.000Z'), existing, early).id).toBe('rise');
  });

  it('a rise with no sent notice never applies', () => {
    expect(resolvePrice([baseline, rise], at('2030-01-01T00:00:00.000Z'), existing, none).id).toBe('base');
    expect(companyEffectiveFrom(rise, baseline, existing, null)).toBeNull();
    // A rise in any one KES amount is a rise, even beside a decrease.
    const mixed = row('mixed', '2027-01-15T00:00:00.000Z', '2026-12-01T00:00:00.000Z', { monthlyPriceKes: 9_000, extraSeatPriceKes: 2_500 });
    expect(resolvePrice([baseline, mixed], at('2030-01-01T00:00:00.000Z'), existing, none).id).toBe('base');
  });

  it('a company created at or after the rise took effect is priced at effectiveFrom (it signed up on the new price)', () => {
    const later = { createdAt: new Date('2027-01-15T00:00:00.000Z') };
    expect(resolvePrice([baseline, rise], at('2027-01-14T23:59:59.999Z'), later, none).id).toBe('base');
    expect(resolvePrice([baseline, rise], at('2027-01-15T00:00:00.000Z'), later, none).id).toBe('rise');
    expect(companyEffectiveFrom(rise, baseline, later, null)).toEqual(rise.effectiveFrom);
  });

  it('FR-I1: a company created after the rise was scheduled but before it took effect saw the old price: it needs the notice and gets its own 30-day slide', () => {
    // Created 1 ms before effectiveFrom, long after the row was written (2026-12-01).
    const cohort = { createdAt: new Date('2027-01-14T23:59:59.999Z') };
    expect(resolvePrice([baseline, rise], at('2030-01-01T00:00:00.000Z'), cohort, none).id).toBe('base');
    expect(companyEffectiveFrom(rise, baseline, cohort, null)).toBeNull();
    const sent = new Map([['rise', at('2027-01-20T00:00:00.000Z')]]);
    expect(resolvePrice([baseline, rise], at('2027-02-18T23:59:59.999Z'), cohort, sent).id).toBe('base');
    expect(resolvePrice([baseline, rise], at('2027-02-19T00:00:00.000Z'), cohort, sent).id).toBe('rise');
    expect(companyEffectiveFrom(rise, baseline, cohort, at('2027-01-20T00:00:00.000Z'))).toEqual(at('2027-02-19T00:00:00.000Z'));
  });

  it('N1: a rise back-dated by a raw insert (effectiveFrom 2001, createdAt now) exempts no company older than the insert', () => {
    const backDated = row('back', '2001-01-01T00:00:00.000Z', '2027-03-01T00:00:00.000Z', { monthlyPriceKes: 12_000, annualPriceKes: 120_000 });
    // Created long after effectiveFrom but before the row was written: still on notice; the rise never applies unsent.
    expect(resolvePrice([baseline, backDated], at('2027-03-01T00:00:00.000Z'), existing, none).id).toBe('base');
    expect(companyEffectiveFrom(backDated, baseline, existing, null)).toBeNull();
    const sent = new Map([['back', at('2027-03-01T00:00:00.000Z')]]);
    expect(resolvePrice([baseline, backDated], at('2027-03-30T23:59:59.999Z'), existing, sent).id).toBe('base');
    expect(resolvePrice([baseline, backDated], at('2027-03-31T00:00:00.000Z'), existing, sent).id).toBe('back');
    // A company created at or after the insert signed up on the new price.
    expect(companyEffectiveFrom(backDated, baseline, { createdAt: at('2027-03-01T00:00:00.000Z') }, null)).toEqual(backDated.effectiveFrom);
    expect(companyEffectiveFrom(backDated, baseline, { createdAt: at('2027-02-28T23:59:59.999Z') }, null)).toBeNull();
  });

  it('a decrease applies at effectiveFrom', () => {
    const cut = row('cut', '2027-01-15T00:00:00.000Z', '2027-01-14T00:00:00.000Z', { monthlyPriceKes: 9_000, annualPriceKes: 90_000 });
    expect(resolvePrice([baseline, cut], at('2027-01-14T23:59:59.999Z'), existing, none).id).toBe('base');
    expect(resolvePrice([baseline, cut], at('2027-01-15T00:00:00.000Z'), existing, none).id).toBe('cut');
    expect(companyEffectiveFrom(cut, baseline, existing, null)).toEqual(cut.effectiveFrom);
    // The baseline has no predecessor: it applies from its own date.
    expect(companyEffectiveFrom(baseline, null, existing, null)).toEqual(EPOCH);
  });

  describe('a raise is judged against what the company pays, not the plan predecessor (fix round 1)', () => {
    // 10,000 -> 12,000 (rise, 2027-01-15) -> 11,000 (2027-02-01). Against its predecessor row the 11,000 row is a
    // decrease; against the 10,000 a company still pays it is a rise, and needs its own notice.
    const cut = row('cut', '2027-02-01T00:00:00.000Z', '2026-12-10T00:00:00.000Z', { monthlyPriceKes: 11_000, annualPriceKes: 110_000 });

    it('case 1: the rise was never noticed, so a later lower row is still a rise for this company', () => {
      const rows = [baseline, rise, cut];
      expect(resolvePrice(rows, at('2027-03-01T00:00:00.000Z'), existing, none).id).toBe('base');
      // With its own notice it applies 30 days after that notice.
      const sent = new Map([['cut', at('2027-02-10T00:00:00.000Z')]]);
      expect(resolvePrice(rows, at('2027-03-11T23:59:59.999Z'), existing, sent).id).toBe('base');
      expect(resolvePrice(rows, at('2027-03-12T00:00:00.000Z'), existing, sent).id).toBe('cut');
    });

    it('case 2: the rise slid past the lower row: the lower row cannot reach the company before the rise does', () => {
      // The 12,000 notice was sent on 2027-01-20, so it reaches the company on 2027-02-19. The 11,000 row's own date
      // (2027-02-01) is earlier; it must not apply then (that would be +1,000 with 11 days' notice).
      const sent = new Map([['rise', at('2027-01-20T00:00:00.000Z')]]);
      const rows = [baseline, rise, cut];
      expect(resolvePrice(rows, at('2027-02-01T00:00:00.000Z'), existing, sent).id).toBe('base');
      expect(resolvePrice(rows, at('2027-02-18T23:59:59.999Z'), existing, sent).id).toBe('base');
      // Once the 12,000 reaches the company, the 11,000 row is a decrease for it, and applies.
      expect(resolvePrice(rows, at('2027-02-19T00:00:00.000Z'), existing, sent).id).toBe('cut');
    });

    it('a decrease against what the company pays still applies at once', () => {
      const lower = row('lower', '2027-02-01T00:00:00.000Z', '2026-12-10T00:00:00.000Z', { monthlyPriceKes: 9_000, annualPriceKes: 90_000 });
      expect(resolvePrice([baseline, rise, lower], at('2027-02-01T00:00:00.000Z'), existing, none).id).toBe('lower');
    });
  });

  describe('effectiveForCompanyFrom is when the row actually reached the company (fix round 2)', () => {
    const cut = row('cut', '2027-02-01T00:00:00.000Z', '2026-12-10T00:00:00.000Z', { monthlyPriceKes: 11_000, annualPriceKes: 110_000 });
    const from = (rows: PlanPriceRow[], when: string, sent: Map<string, Date>) => {
      const resolved = resolvePriceDetailed(rows, at(when), existing, sent);
      return { id: resolved?.row.id, from: resolved?.from.toISOString() };
    };

    it('a lower row behind a rise that slid reaches the company with the rise, not on its own date', () => {
      // case 2 above: the 12,000 reaches the company on 2027-02-19, and the 11,000 with it.
      const sent = new Map([['rise', at('2027-01-20T00:00:00.000Z')]]);
      expect(from([baseline, rise, cut], '2027-02-19T00:00:00.000Z', sent)).toEqual({ id: 'cut', from: '2027-02-19T00:00:00.000Z' });
      expect(from([baseline, rise, cut], '2027-04-01T00:00:00.000Z', sent)).toEqual({ id: 'cut', from: '2027-02-19T00:00:00.000Z' });
    });

    it('a cut below what the company still pays reaches it on its own date, however far the rise slid', () => {
      const lower = row('lower', '2027-02-01T00:00:00.000Z', '2026-12-10T00:00:00.000Z', { monthlyPriceKes: 9_000, annualPriceKes: 90_000 });
      const sent = new Map([['rise', at('2027-02-01T00:00:00.000Z')]]); // the rise would reach it on 2027-03-03
      expect(from([baseline, rise, lower], '2027-04-01T00:00:00.000Z', sent)).toEqual({ id: 'lower', from: '2027-02-01T00:00:00.000Z' });
    });

    it('a second rise with its own earlier notice reaches the company when that notice matures', () => {
      const rise2 = row('rise2', '2027-02-01T00:00:00.000Z', '2026-12-10T00:00:00.000Z', { monthlyPriceKes: 13_000, annualPriceKes: 130_000 });
      // The first rise's notice matures on 2027-03-03; the second's on 2027-02-17.
      const sent = new Map([
        ['rise', at('2027-02-01T00:00:00.000Z')],
        ['rise2', at('2027-01-18T00:00:00.000Z')],
      ]);
      expect(from([baseline, rise, rise2], '2027-02-16T23:59:59.999Z', sent)).toEqual({ id: 'base', from: EPOCH.toISOString() });
      expect(from([baseline, rise, rise2], '2027-04-01T00:00:00.000Z', sent)).toEqual({ id: 'rise2', from: '2027-02-17T00:00:00.000Z' });
    });

    it('the baseline reached the company at the epoch; a decrease on its own date', () => {
      const lower = row('lower', '2027-02-01T00:00:00.000Z', '2026-12-10T00:00:00.000Z', { monthlyPriceKes: 9_000, annualPriceKes: 90_000 });
      expect(from([baseline, lower], '2027-01-31T00:00:00.000Z', none)).toEqual({ id: 'base', from: EPOCH.toISOString() });
      expect(from([baseline, lower], '2027-03-01T00:00:00.000Z', none)).toEqual({ id: 'lower', from: '2027-02-01T00:00:00.000Z' });
    });
  });

  it('honourUntil is the later of period start and quote + 7 days', () => {
    const createdAt = at('2027-03-01T08:00:00.000Z');
    const sub = (periodStartsAt: string) => ({ kind: 'SUBSCRIPTION', createdAt, effect: { periodStartsAt } });
    // The period starts 3 days after the quote: honoured for 7 days.
    expect(honourUntil(sub('2027-03-04T08:00:00.000Z'))).toEqual(at('2027-03-08T08:00:00.000Z'));
    // An annual renewal quoted 20 days early: honoured until the period it buys starts.
    expect(honourUntil(sub('2027-03-21T08:00:00.000Z'))).toEqual(at('2027-03-21T08:00:00.000Z'));
    expect(honourUntil({ kind: 'UPGRADE', createdAt, effect: {} })).toEqual(at('2027-03-08T08:00:00.000Z'));
    expect(honourUntil({ kind: 'EXTRA_SEAT', createdAt, effect: {} })).toEqual(at('2027-03-08T08:00:00.000Z'));
    // A setup fee is entered, not quoted.
    expect(honourUntil({ kind: 'SETUP_FEE', createdAt, effect: {} })).toBeNull();
  });
});
