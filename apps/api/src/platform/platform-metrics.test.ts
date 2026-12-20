import { CANCEL_REASONS, platformMetricsSchema, platformMetricsQuerySchema } from '@raseed/shared';
import {
  computeMetrics,
  firstRowWeek,
  listPriceAt,
  reportWeeks,
  rowMrr,
  type MetricsInput,
  type MetricsPriceRow,
  type MetricsWeekRow,
} from './platform-metrics';

/** Thursday 17 December 2026, 12:00 in Nairobi: the week in progress is Monday 14 December. */
const NOW = new Date('2026-12-17T09:00:00.000Z');
const HOUR = 3_600_000;
const W1 = '2026-11-30';
const W2 = '2026-12-07';
const W3 = '2026-12-14';

const BASIC: MetricsPriceRow = {
  planId: 'BASIC',
  effectiveFrom: new Date('2020-01-01T00:00:00Z'),
  monthlyPriceKes: 3_000,
  annualPriceKes: 30_000,
  extraSeatPriceKes: 500,
  extraProjectPriceKes: 1_000,
};
const PRO: MetricsPriceRow = { ...BASIC, planId: 'PROFESSIONAL', monthlyPriceKes: 7_000, annualPriceKes: 70_000, extraSeatPriceKes: 700 };

const row = (over: Partial<MetricsWeekRow> & Pick<MetricsWeekRow, 'companyId' | 'weekStart'>): MetricsWeekRow => ({
  status: 'TRIALING',
  planId: 'BASIC',
  interval: 'MONTHLY',
  extraSeats: 0,
  activeProjects: 0,
  activeStorekeepers: 0,
  movements: 0,
  movementsViaQueue: 0,
  cancellations: 0,
  cancelReason: null,
  refundedKes: 0,
  syncApplied: 0,
  syncRejected: 0,
  ...over,
});

const input = (over: Partial<MetricsInput> = {}): MetricsInput => ({
  now: NOW,
  weeks: 3,
  skip: new Set(),
  companies: [],
  milestones: [],
  paidCompanyIds: new Set(),
  rows: [],
  prices: [BASIC, PRO],
  ...over,
});

const week = (out: ReturnType<typeof computeMetrics>, weekStart: string) => {
  const found = out.weeks.find((w) => w.weekStart === weekStart);
  if (!found) throw new Error(`no week ${weekStart}`);
  return found;
};

describe('platform metrics (M18 Task 8, D-172)', () => {
  describe('the weeks', () => {
    it('ends with the week in progress in Nairobi, oldest first, and reads rows from one week earlier', () => {
      expect(reportWeeks(NOW, 3)).toEqual([W1, W2, W3]);
      expect(firstRowWeek(NOW, 3)).toBe('2026-11-23');
      // Sunday 22:00 UTC is already Monday 01:00 in Nairobi: the new week.
      expect(reportWeeks(new Date('2026-12-20T22:00:00Z'), 1)).toEqual(['2026-12-21']);
      expect(reportWeeks(new Date('2026-12-20T20:59:00Z'), 1)).toEqual([W3]);
    });

    it('the query takes 1 to 26 weeks, 12 by default, and nothing else', () => {
      expect(platformMetricsQuerySchema.parse({})).toEqual({ weeks: 12 });
      expect(platformMetricsQuerySchema.parse({ weeks: '26' })).toEqual({ weeks: 26 });
      for (const bad of [{ weeks: '0' }, { weeks: '27' }, { weeks: 'x' }, { weeks: '1.5' }, { other: '1' }]) {
        expect(platformMetricsQuerySchema.safeParse(bad).success).toBe(false);
      }
    });
  });

  describe('the signup cohort', () => {
    it('places a company in the week of its own zone, and counts activated, pending, paid and the median hours', () => {
      const a = { id: 'a', createdAt: new Date('2026-12-07T06:00:00Z'), timezone: 'Africa/Nairobi', signupSource: null };
      const b = { id: 'b', createdAt: new Date('2026-12-08T06:00:00Z'), timezone: 'Africa/Nairobi', signupSource: null };
      const c = { id: 'c', createdAt: new Date('2026-12-09T06:00:00Z'), timezone: 'Africa/Nairobi', signupSource: null };
      // Sunday 6 December 22:00 UTC: Monday 7 December 01:00 in Nairobi (week W2), but still Sunday in UTC (week W1).
      const d = { id: 'd', createdAt: new Date('2026-12-06T22:00:00Z'), timezone: 'Africa/Nairobi', signupSource: null };
      const e = { id: 'e', createdAt: new Date('2026-12-06T22:00:00Z'), timezone: 'UTC', signupSource: null };
      // Signed up 10 hours ago: its window is open.
      const f = { id: 'f', createdAt: new Date(NOW.getTime() - 10 * HOUR), timezone: 'Africa/Nairobi', signupSource: null };
      const out = computeMetrics(
        input({
          companies: [a, b, c, d, e, f],
          milestones: [
            { companyId: 'a', activatedAt: new Date('2026-12-08T00:00:00Z'), firstMovementAt: new Date(a.createdAt.getTime() + 2 * HOUR) },
            { companyId: 'b', activatedAt: null, firstMovementAt: new Date(b.createdAt.getTime() + 5 * HOUR) },
            { companyId: 'c', activatedAt: null, firstMovementAt: null },
            { companyId: 'd', activatedAt: null, firstMovementAt: new Date(d.createdAt.getTime() + 30 * HOUR) },
          ],
          paidCompanyIds: new Set(['b', 'e']),
        }),
      );
      expect(week(out, W2)).toMatchObject({
        signups: 4,
        activated: 1,
        activationPending: 0,
        activationRate: 0.25,
        paid: 1,
        trialToPaidRate: 0.25,
        // 2, 5 and 30 hours: the median is 5.
        medianHoursToFirstMovement: 5,
      });
      expect(week(out, W1)).toMatchObject({ signups: 1, activated: 0, paid: 1, trialToPaidRate: 1, medianHoursToFirstMovement: null });
      expect(week(out, W3)).toMatchObject({ signups: 1, activated: 0, activationPending: 1, activationRate: 0, paid: 0 });
    });

    it('an even count takes the mean of the middle two; a week with no signup has null rates', () => {
      const companies = [0, 1].map((i) => ({ id: `c${i}`, createdAt: new Date('2026-12-08T06:00:00Z'), timezone: 'Africa/Nairobi', signupSource: null }));
      const out = computeMetrics(
        input({
          companies,
          milestones: [
            { companyId: 'c0', activatedAt: null, firstMovementAt: new Date(companies[0]!.createdAt.getTime() + 1 * HOUR) },
            { companyId: 'c1', activatedAt: null, firstMovementAt: new Date(companies[1]!.createdAt.getTime() + 4 * HOUR) },
          ],
        }),
      );
      expect(week(out, W2).medianHoursToFirstMovement).toBe(2.5);
      expect(week(out, W1)).toMatchObject({ signups: 0, activationRate: null, trialToPaidRate: null, medianHoursToFirstMovement: null });
    });

    it('signupsBySource counts each company in its signup week by source, null as UNKNOWN', () => {
      const at = new Date('2026-12-08T06:00:00Z');
      const mk = (id: string, signupSource: string | null) => ({ id, createdAt: at, timezone: 'Africa/Nairobi', signupSource });
      const out = computeMetrics(input({ companies: [mk('a', 'SEARCH'), mk('b', 'SEARCH'), mk('c', 'REFERRAL'), mk('d', null), mk('e', 'TV')] }));
      expect(week(out, W2).signupsBySource).toEqual({ SEARCH: 2, SOCIAL: 0, REFERRAL: 1, SALES: 0, OTHER: 0, UNKNOWN: 2 });
      expect(week(out, W1).signupsBySource).toEqual({ SEARCH: 0, SOCIAL: 0, REFERRAL: 0, SALES: 0, OTHER: 0, UNKNOWN: 0 });
    });

    it('its values sum to signups for every week', () => {
      const companies = [W1, W2, W3].flatMap((w, i) =>
        Array.from({ length: i + 1 }, (_, j) => ({ id: `${w}-${j}`, createdAt: new Date(`${w}T09:00:00Z`), timezone: 'Africa/Nairobi', signupSource: j % 2 ? 'OTHER' : null })),
      );
      const out = computeMetrics(input({ companies }));
      for (const w of out.weeks) expect(Object.values(w.signupsBySource).reduce((n, v) => n + v, 0)).toBe(w.signups);
      expect(platformMetricsSchema.safeParse(out).success).toBe(true);
    });
  });

  describe('the rollup', () => {
    it('is null, not 0, for a week no company has a row for', () => {
      const out = computeMetrics(input({ rows: [row({ companyId: 'a', weekStart: W3 })] }));
      expect(week(out, W2)).toMatchObject({ reportingCompanies: 0, movements: null, mrrKes: null, cancelReasons: null, activeCompanies: null, refundedKes: null });
      expect(week(out, W3)).toMatchObject({ reportingCompanies: 1, movements: 0, mrrKes: 0, activeCompanies: 0, viaQueueShare: null, movementsPerActiveProject: null });
    });

    it('sums the counts and derives the shares', () => {
      const out = computeMetrics(
        input({
          rows: [
            row({ companyId: 'a', weekStart: W3, movements: 30, activeProjects: 2, activeStorekeepers: 3, movementsViaQueue: 6, refundedKes: 1_000 }),
            row({ companyId: 'b', weekStart: W3, movements: 10, activeProjects: 1, activeStorekeepers: 1, movementsViaQueue: 4, refundedKes: 500 }),
            row({ companyId: 'c', weekStart: W3 }),
          ],
        }),
      );
      expect(week(out, W3)).toMatchObject({
        reportingCompanies: 3,
        activeCompanies: 2,
        activeStorekeepers: 4,
        movements: 40,
        activeProjects: 3,
        movementsPerActiveProject: 13.3,
        movementsViaQueue: 10,
        viaQueueShare: 0.25,
        refundedKes: 1_500,
      });
    });

    it('syncIssueRate is rejected over applied plus rejected, summed across companies', () => {
      const out = computeMetrics(
        input({
          rows: [
            row({ companyId: 'a', weekStart: W3, syncApplied: 90, syncRejected: 0 }),
            row({ companyId: 'b', weekStart: W3, syncApplied: 6, syncRejected: 4 }),
            row({ companyId: 'c', weekStart: W3 }),
          ],
        }),
      );
      // 4 / 100 summed; the mean of the companies' own rates (0, 0.4) would be 0.2.
      expect(week(out, W3)).toMatchObject({ syncApplied: 96, syncRejected: 4, syncIssueRate: 0.04 });
      expect(platformMetricsSchema.safeParse(out).success).toBe(true);
    });

    it('a week with no sync commands gives a null syncIssueRate, as viaQueueShare does', () => {
      const out = computeMetrics(input({ rows: [row({ companyId: 'a', weekStart: W3 })] }));
      expect(week(out, W3)).toMatchObject({ syncApplied: 0, syncRejected: 0, syncIssueRate: null });
      expect(week(out, W2)).toMatchObject({ syncApplied: null, syncRejected: null, syncIssueRate: null });
    });

    it('a row with a null status and only sync counts does not throw and its counts are summed', () => {
      const out = computeMetrics(
        input({ rows: [row({ companyId: 'a', weekStart: W3, status: null, planId: null, interval: null, syncApplied: 3, syncRejected: 1 })] }),
      );
      expect(week(out, W3)).toMatchObject({ reportingCompanies: 1, mrrKes: 0, syncApplied: 3, syncRejected: 1, syncIssueRate: 0.25 });
    });

    it('counts company-weeks by the latest reason code, and cancellations as every cancel', () => {
      const out = computeMetrics(
        input({
          rows: [
            row({ companyId: 'a', weekStart: W3, cancellations: 3, cancelReason: 'TOO_EXPENSIVE' }),
            row({ companyId: 'b', weekStart: W3, cancellations: 1, cancelReason: 'TOO_EXPENSIVE' }),
            row({ companyId: 'c', weekStart: W3, cancellations: 1, cancelReason: null }),
            row({ companyId: 'd', weekStart: W3, cancellations: 1, cancelReason: 'NOT_A_CODE' }),
            row({ companyId: 'e', weekStart: W3, cancellations: 0, cancelReason: 'OTHER' }),
          ],
        }),
      );
      const w = week(out, W3);
      expect(w.cancellations).toBe(6);
      expect(w.cancelReasons).toEqual({ TOO_EXPENSIVE: 2, MISSING_FEATURE: 0, TOO_HARD: 0, PROJECT_FINISHED: 0, SWITCHED_TOOL: 0, OTHER: 0, NONE: 2 });
      expect(Object.keys(w.cancelReasons!).sort()).toEqual([...CANCEL_REASONS, 'NONE'].sort());
    });
  });

  describe('MRR at list price', () => {
    it('prices ACTIVE and GRACE rows: monthly as is, annual divided by 12, extra seats at the interval; others 0', () => {
      const at = NOW;
      expect(rowMrr({ status: 'ACTIVE', planId: 'BASIC', interval: 'MONTHLY', extraSeats: 2 }, [BASIC], at)).toBe(4_000);
      expect(rowMrr({ status: 'GRACE', planId: 'BASIC', interval: 'MONTHLY', extraSeats: 0 }, [BASIC], at)).toBe(3_000);
      // (30,000 + 2 × 500 × 12) / 12 = 3,500.
      expect(rowMrr({ status: 'ACTIVE', planId: 'BASIC', interval: 'ANNUAL', extraSeats: 2 }, [BASIC], at)).toBe(3_500);
      // 70,000 / 12 = 5,833.33: rounded per company.
      expect(rowMrr({ status: 'ACTIVE', planId: 'PROFESSIONAL', interval: 'ANNUAL', extraSeats: 0 }, [PRO], at)).toBe(5_833);
      for (const status of ['TRIALING', 'READ_ONLY', 'CANCELLED', null] as const) {
        expect(rowMrr({ status, planId: 'BASIC', interval: 'MONTHLY', extraSeats: 2 }, [BASIC], at)).toBe(0);
      }
      expect(rowMrr({ status: 'ACTIVE', planId: 'UNKNOWN', interval: 'MONTHLY', extraSeats: 0 }, [BASIC], at)).toBe(0);
    });

    it("takes the plan's newest row in effect at the instant", () => {
      const rise = { ...BASIC, effectiveFrom: new Date('2026-12-16T00:00:00Z'), monthlyPriceKes: 3_500 };
      const later = { ...BASIC, effectiveFrom: new Date('2027-01-01T00:00:00Z'), monthlyPriceKes: 9_999 };
      expect(listPriceAt([later, rise, BASIC], 'BASIC', NOW)?.monthlyPriceKes).toBe(3_500);
      expect(listPriceAt([later, rise, BASIC], 'BASIC', new Date('2026-12-15T00:00:00Z'))?.monthlyPriceKes).toBe(3_000);
      expect(listPriceAt([later], 'BASIC', NOW)).toBeNull();
    });

    it('splits the movement into new, expansion, contraction and churn, company by company', () => {
      const old = new Date('2026-01-01T00:00:00Z');
      const companies = ['grow', 'shrink', 'churn', 'pay', 'steady', 'unknown'].map((id) => ({ id, createdAt: old, timezone: 'Africa/Nairobi', signupSource: null }));
      companies.push({ id: 'fresh', createdAt: new Date('2026-12-14T06:00:00Z'), timezone: 'Africa/Nairobi', signupSource: null });
      const active = (companyId: string, weekStart: string, extraSeats = 0, planId = 'BASIC') => row({ companyId, weekStart, status: 'ACTIVE', planId, extraSeats });
      const out = computeMetrics(
        input({
          companies,
          rows: [
            active('grow', W2), active('grow', W3, 0, 'PROFESSIONAL'), // +4,000
            active('shrink', W2, 4), active('shrink', W3, 1), // -1,500
            active('churn', W2, 2), row({ companyId: 'churn', weekStart: W3, status: 'CANCELLED' }), // -4,000
            row({ companyId: 'pay', weekStart: W2 }), active('pay', W3), // +3,000 new
            active('steady', W2), active('steady', W3),
            // An old company's first row: the week before is unknown, so it moves nothing (but counts in MRR).
            active('unknown', W3),
            // A company that signed up this week starts from nothing: new.
            active('fresh', W3, 1),
          ],
        }),
      );
      expect(week(out, W3)).toMatchObject({
        mrrKes: 7_000 + 3_500 + 0 + 3_000 + 3_000 + 3_000 + 3_500,
        newMrrKes: 3_000 + 3_500,
        expansionMrrKes: 4_000,
        contractionMrrKes: 1_500,
        churnedMrrKes: 4_000,
      });
      // W2 has rows but none the week before, and every company is older than that: nothing new.
      expect(week(out, W2)).toMatchObject({ mrrKes: 3_000 + 5_000 + 4_000 + 0 + 3_000, newMrrKes: 0, churnedMrrKes: 0 });
    });

    it('prices each week at its own end, so a list-price rise shows as expansion in the week it takes effect', () => {
      const rise = { ...BASIC, effectiveFrom: new Date('2026-12-16T00:00:00Z'), monthlyPriceKes: 3_500 };
      const old = new Date('2026-01-01T00:00:00Z');
      const out = computeMetrics(
        input({
          prices: [BASIC, rise],
          companies: [{ id: 'a', createdAt: old, timezone: 'Africa/Nairobi', signupSource: null }],
          rows: [row({ companyId: 'a', weekStart: W2, status: 'ACTIVE' }), row({ companyId: 'a', weekStart: W3, status: 'ACTIVE' })],
        }),
      );
      expect(week(out, W2).mrrKes).toBe(3_000);
      expect(week(out, W3)).toMatchObject({ mrrKes: 3_500, expansionMrrKes: 500 });
    });
    it('a rise effective at Monday 00:00 Nairobi (as billing:set-price writes it) belongs to that week, not the one before', () => {
      // Monday 14 December 2026, 00:00 in Nairobi.
      const rise = { ...BASIC, effectiveFrom: new Date('2026-12-13T21:00:00Z'), monthlyPriceKes: 3_500 };
      const old = new Date('2026-01-01T00:00:00Z');
      const out = computeMetrics(
        input({
          prices: [BASIC, rise],
          companies: [{ id: 'a', createdAt: old, timezone: 'Africa/Nairobi', signupSource: null }],
          rows: [W1, W2, W3].map((weekStart) => row({ companyId: 'a', weekStart, status: 'ACTIVE' })),
        }),
      );
      expect(week(out, W2)).toMatchObject({ mrrKes: 3_000, expansionMrrKes: 0 });
      expect(week(out, W3)).toMatchObject({ mrrKes: 3_500, expansionMrrKes: 500 });
    });

    it('prices the week in progress at now: a row effective later this week does not apply yet', () => {
      // Friday 18 December, after NOW (Thursday) and before the week ends.
      const later = { ...BASIC, effectiveFrom: new Date('2026-12-18T00:00:00Z'), monthlyPriceKes: 9_000 };
      const out = computeMetrics(
        input({
          prices: [BASIC, later],
          companies: [{ id: 'a', createdAt: new Date('2026-01-01T00:00:00Z'), timezone: 'Africa/Nairobi', signupSource: null }],
          rows: [row({ companyId: 'a', weekStart: W2, status: 'ACTIVE' }), row({ companyId: 'a', weekStart: W3, status: 'ACTIVE' })],
        }),
      );
      expect(week(out, W3)).toMatchObject({ mrrKes: 3_000, expansionMrrKes: 0 });
    });
  });

  describe('JOBS_SKIP_COMPANY_IDS', () => {
    const SYNTHETIC = 'AAAAAAAA-0000-4000-8000-000000000000';
    const real = { id: 'r', createdAt: new Date('2026-12-08T06:00:00Z'), timezone: 'Africa/Nairobi', signupSource: null };
    const synthetic = { ...real, id: SYNTHETIC };
    const synthMilestone = { companyId: SYNTHETIC, activatedAt: new Date('2026-12-09T00:00:00Z'), firstMovementAt: new Date('2026-12-08T07:00:00Z') };
    const synthRows = [
      row({ companyId: SYNTHETIC, weekStart: W2, status: 'ACTIVE' }),
      row({ companyId: SYNTHETIC, weekStart: W3, status: 'ACTIVE', movements: 50, activeProjects: 1, cancellations: 1, cancelReason: 'OTHER', refundedKes: 10 }),
      // A week only the synthetic company has: it must stay null.
      row({ companyId: SYNTHETIC, weekStart: W1, movements: 5 }),
    ];
    const realOnly = input({ companies: [real], rows: [row({ companyId: 'r', weekStart: W3, movements: 3, activeProjects: 1 })] });
    const both = (skip: string[]) =>
      input({
        ...realOnly,
        skip: new Set(skip),
        companies: [real, synthetic],
        milestones: [synthMilestone],
        paidCompanyIds: new Set([SYNTHETIC]),
        rows: [...realOnly.rows, ...synthRows],
      });

    it('leaves the synthetic company out of every number, wherever it appears (ids compared lower-case)', () => {
      expect(computeMetrics(both([SYNTHETIC.toLowerCase()]))).toEqual(computeMetrics(realOnly));
    });

    it('control: without the skip, it counts in the cohort, the rollup and MRR', () => {
      const out = computeMetrics(both([]));
      expect(week(out, W2)).toMatchObject({ signups: 2, activated: 1, paid: 1, reportingCompanies: 1 });
      expect(week(out, W3)).toMatchObject({ movements: 53, cancellations: 1, refundedKes: 10, mrrKes: 3_000 });
      expect(week(out, W1).movements).toBe(5);
    });
  });

  it('answers what the shared schema accepts (strict), counts and codes only', () => {
    const out = computeMetrics(
      input({
        companies: [{ id: 'a', createdAt: new Date('2026-12-08T06:00:00Z'), timezone: 'Africa/Nairobi', signupSource: null }],
        rows: [row({ companyId: 'a', weekStart: W3, status: 'ACTIVE', movements: 1, activeProjects: 1 })],
      }),
    );
    expect(platformMetricsSchema.parse(out)).toEqual(out);
    expect(out.weeks).toHaveLength(3);
    expect(JSON.stringify(out)).not.toContain('"a"');
  });
});
