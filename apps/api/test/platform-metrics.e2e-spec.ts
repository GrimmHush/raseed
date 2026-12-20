import request from 'supertest';
import { ERROR_CODES, platformMetricsSchema, type PlatformMetrics } from '@raseed/shared';
import { PasswordService } from '../src/auth/password.service';
import { resetEnvCache } from '../src/config/env';
import { createTestApp, resetDb, resetThrottle, type TestApp } from './helpers/app';
import { platformLogin } from './helpers/platform';

const ADMIN_EMAIL = 'ops@metrics.test';
const ADMIN_PASSWORD = 'platform admin passphrase';
const PASSWORD = 'correct horse battery';
/** Thursday 17 December 2026, 12:00 in Nairobi: the week in progress is Monday 14 December, the one before Monday 7. */
const T = new Date('2026-12-17T09:00:00.000Z');
const W_PREV = '2026-12-07';
const W_NOW = '2026-12-14';
const day = (d: string) => new Date(`${d}T00:00:00Z`);

/**
 * M18 Task 8 (owner answer O1; rulings M18-a, M18-b and M18-c; D-172): `GET /platform/metrics`, the platform console's
 * numbers, read as raseed_platform from the T7 rollups, `companies`, PAID SUBSCRIPTION invoices and `plan_prices`.
 *
 * The fixture is two real companies and a synthetic one (JOBS_SKIP_COMPANY_IDS) that has something in every input the
 * route reads: a signup in the same week, an activation, a first movement, a PAID SUBSCRIPTION invoice and rollup rows
 * in both weeks. Leaving any one input's filter out moves a number below. The arithmetic itself is pinned by
 * src/platform/platform-metrics.test.ts; this spec pins the reads, the route and the realm.
 */
describe('GET /platform/metrics (M18 Task 8, D-172)', () => {
  let ctx: TestApp;
  let token: string;
  let founder: string;
  const ids = { a: '', b: '', synthetic: '' };
  const saved = process.env.JOBS_SKIP_COMPANY_IDS;
  const http = () => request(ctx.app.getHttpServer());
  const get = (path: string, bearer = token) => http().get(path).set('authorization', `Bearer ${bearer}`);
  const setSkip = (skip?: string) => {
    if (skip === undefined) delete process.env.JOBS_SKIP_COMPANY_IDS;
    else process.env.JOBS_SKIP_COMPANY_IDS = skip;
    resetEnvCache();
  };
  const metrics = async (query = '?weeks=2'): Promise<PlatformMetrics> => platformMetricsSchema.parse((await get(`/platform/metrics${query}`).expect(200)).body);
  const weekOf = (body: PlatformMetrics, weekStart: string) => {
    const found = body.weeks.find((w) => w.weekStart === weekStart);
    if (!found) throw new Error(`no week ${weekStart} in ${JSON.stringify(body.weeks.map((w) => w.weekStart))}`);
    return found;
  };

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    setSkip(saved);
    await ctx.close();
  });

  beforeEach(async () => {
    await resetDb(ctx);
    await resetThrottle(ctx);
    ctx.clock.set(T);

    // B is a signed-up company (its founder's token is the tenant token below), moved back to its fixture signup instant.
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Metrics B', name: 'Founder', email: 'founder@metrics.test', password: PASSWORD, locale: 'en' })
      .expect(201);
    ids.b = signup.body.company.id;
    founder = (await http().post('/auth/login').send({ identifier: 'founder@metrics.test', password: PASSWORD, deviceId: 'device-metrics' }).expect(200)).body
      .accessToken;
    await ctx.owner.company.update({ where: { id: ids.b }, data: { createdAt: new Date('2026-12-09T06:00:00Z') } });
    ids.a = (await ctx.owner.company.create({ data: { name: 'Metrics A', createdAt: new Date('2026-12-08T06:00:00Z') } })).id;
    ids.synthetic = (await ctx.owner.company.create({ data: { name: 'Synthetic', createdAt: new Date('2026-12-08T06:00:00Z') } })).id;

    // Milestones (the rollup's): A activated, first movement 2 h after signup; B 6 h, not activated; the synthetic one both.
    await ctx.owner.companyMilestone.createMany({
      data: [
        { companyId: ids.a, activatedAt: new Date('2026-12-09T00:00:00Z'), firstMovementAt: new Date('2026-12-08T08:00:00Z') },
        { companyId: ids.b, activatedAt: null, firstMovementAt: new Date('2026-12-09T12:00:00Z') },
        { companyId: ids.synthetic, activatedAt: new Date('2026-12-08T20:00:00Z'), firstMovementAt: new Date('2026-12-08T06:30:00Z') },
      ],
    });

    // Trial to paid: a PAID SUBSCRIPTION invoice. B's paid SETUP_FEE and OPEN SUBSCRIPTION are not one.
    const invoice = (companyId: string, number: number, kind: 'SUBSCRIPTION' | 'SETUP_FEE', status: 'PAID' | 'OPEN') =>
      ctx.owner.invoice.create({
        data: { companyId, number, kind, status, amountKes: 3_000, effect: {}, description: 'Metrics', paidAt: status === 'PAID' ? new Date('2026-12-10T00:00:00Z') : null },
      });
    await invoice(ids.a, 1, 'SUBSCRIPTION', 'PAID');
    await invoice(ids.b, 1, 'SETUP_FEE', 'PAID');
    await invoice(ids.b, 2, 'SUBSCRIPTION', 'OPEN');
    await invoice(ids.synthetic, 1, 'SUBSCRIPTION', 'PAID');

    // The rollup rows, every column a different number. A pays from this week (new MRR); B trials and cancelled twice.
    const base = { computedAt: T, planId: 'BASIC', interval: 'MONTHLY' as const };
    await ctx.owner.companyActivityWeek.createMany({
      data: [
        { ...base, companyId: ids.a, weekStart: day(W_PREV), status: 'TRIALING' },
        {
          ...base,
          companyId: ids.a,
          weekStart: day(W_NOW),
          status: 'ACTIVE',
          extraSeats: 1,
          movements: 20,
          movementsViaQueue: 5,
          activeProjects: 2,
          activeStorekeepers: 3,
          refundedKes: 700,
          syncApplied: 30,
          syncRejected: 6,
        },
        { ...base, companyId: ids.b, weekStart: day(W_NOW), status: 'TRIALING', syncApplied: 10, syncRejected: 1, movements: 4, activeProjects: 1, activeStorekeepers: 1, cancellations: 2, cancelReason: 'TOO_EXPENSIVE' },
        // A week outside `?weeks=2` (and before the MRR's week before). `listActivityWeeks`'s `gte` bound keeps it out of the
        // read, but that is performance only: computeMetrics would ignore the row anyway, so no number here depends on it.
        { ...base, companyId: ids.a, weekStart: day('2026-10-05'), status: 'ACTIVE', movements: 777 },
        { ...base, companyId: ids.synthetic, weekStart: day(W_PREV), status: 'ACTIVE', movements: 11 },
        {
          ...base,
          companyId: ids.synthetic,
          weekStart: day(W_NOW),
          status: 'ACTIVE',
          extraSeats: 9,
          movements: 100,
          movementsViaQueue: 100,
          activeProjects: 1,
          activeStorekeepers: 9,
          cancellations: 1,
          cancelReason: 'OTHER',
          refundedKes: 9_999,
          syncApplied: 1_000,
          syncRejected: 500,
        },
      ],
    });

    await ctx.owner.platformAdmin.create({ data: { email: ADMIN_EMAIL, name: 'Ops', passwordHash: await new PasswordService().hash(ADMIN_PASSWORD) } });
    token = (await platformLogin(ctx, ADMIN_EMAIL, ADMIN_PASSWORD)).accessToken;
    setSkip(ids.synthetic);
  });

  /** BASIC's list price at T, plus one extra seat: A's MRR. Read from the seeded plan_prices, as the route does. */
  const basicWithOneSeat = async () => {
    const row = await ctx.owner.planPrice.findFirstOrThrow({ where: { planId: 'BASIC', effectiveFrom: { lte: T } }, orderBy: { effectiveFrom: 'desc' } });
    return row.monthlyPriceKes + row.extraSeatPriceKes;
  };

  it('answers the numbers of the two real companies, and none of the synthetic one', async () => {
    const body = await metrics();
    expect(body.generatedAt).toBe(T.toISOString());
    expect(body.weeks.map((w) => w.weekStart)).toEqual([W_PREV, W_NOW]);

    expect(weekOf(body, W_PREV)).toEqual({
      weekStart: W_PREV,
      signups: 2,
      activated: 1,
      activationPending: 0,
      activationRate: 0.5,
      paid: 1,
      trialToPaidRate: 0.5,
      // A 2 h, B 6 h (the synthetic company's 0.5 h would make it 2).
      medianHoursToFirstMovement: 4,
      // Neither company gave a source (the fixture inserts them directly).
      signupsBySource: { SEARCH: 0, SOCIAL: 0, REFERRAL: 0, SALES: 0, OTHER: 0, UNKNOWN: 2 },
      // A's TRIALING row only.
      reportingCompanies: 1,
      activeCompanies: 0,
      activeStorekeepers: 0,
      movements: 0,
      activeProjects: 0,
      movementsPerActiveProject: null,
      movementsViaQueue: 0,
      viaQueueShare: null,
      syncApplied: 0,
      syncRejected: 0,
      syncIssueRate: null,
      mrrKes: 0,
      newMrrKes: 0,
      expansionMrrKes: 0,
      contractionMrrKes: 0,
      churnedMrrKes: 0,
      cancellations: 0,
      cancelReasons: { TOO_EXPENSIVE: 0, MISSING_FEATURE: 0, TOO_HARD: 0, PROJECT_FINISHED: 0, SWITCHED_TOOL: 0, OTHER: 0, NONE: 0 },
      refundedKes: 0,
    });

    const mrr = await basicWithOneSeat();
    expect(weekOf(body, W_NOW)).toEqual({
      weekStart: W_NOW,
      signups: 0,
      activated: 0,
      activationPending: 0,
      activationRate: null,
      paid: 0,
      trialToPaidRate: null,
      medianHoursToFirstMovement: null,
      signupsBySource: { SEARCH: 0, SOCIAL: 0, REFERRAL: 0, SALES: 0, OTHER: 0, UNKNOWN: 0 },
      reportingCompanies: 2,
      activeCompanies: 2,
      activeStorekeepers: 4,
      movements: 24,
      activeProjects: 3,
      movementsPerActiveProject: 8,
      movementsViaQueue: 5,
      viaQueueShare: 5 / 24,
      // A 30 + 6, B 10 + 1 (the synthetic company's 1000 and 500 are left out): 40 applied, 7 refused.
      syncApplied: 40,
      syncRejected: 7,
      syncIssueRate: 7 / 47,
      mrrKes: mrr,
      newMrrKes: mrr,
      expansionMrrKes: 0,
      contractionMrrKes: 0,
      churnedMrrKes: 0,
      cancellations: 2,
      cancelReasons: { TOO_EXPENSIVE: 1, MISSING_FEATURE: 0, TOO_HARD: 0, PROJECT_FINISHED: 0, SWITCHED_TOOL: 0, OTHER: 0, NONE: 0 },
      refundedKes: 700,
    });
  });

  it('control: with JOBS_SKIP_COMPANY_IDS unset the synthetic company counts in the cohort, the rollup and MRR', async () => {
    setSkip(undefined);
    const body = await metrics();
    expect(weekOf(body, W_PREV)).toMatchObject({ signups: 3, activated: 2, paid: 2, medianHoursToFirstMovement: 2, reportingCompanies: 2, movements: 11 });
    expect(weekOf(body, W_NOW)).toMatchObject({ reportingCompanies: 3, movements: 124, cancellations: 3, refundedKes: 10_699 });
    expect(weekOf(body, W_NOW).mrrKes).toBeGreaterThan(await basicWithOneSeat());
  });

  it('carries counts and codes only: no company id or name, and writes no platform audit row', async () => {
    const before = await ctx.owner.platformAuditLog.count();
    const res = await get('/platform/metrics').expect(200);
    expect(platformMetricsSchema.parse(res.body).weeks).toHaveLength(12);
    // M26: every week carries the six source counts, zero-filled (the schema is strict, so a missing key would not parse).
    for (const w of platformMetricsSchema.parse(res.body).weeks) expect(Object.keys(w.signupsBySource).sort()).toEqual(['OTHER', 'REFERRAL', 'SALES', 'SEARCH', 'SOCIAL', 'UNKNOWN']);
    const text = JSON.stringify(res.body);
    for (const leak of [ids.a, ids.b, ids.synthetic, 'Metrics A', 'Metrics B', 'Synthetic', 'founder@metrics.test']) expect(text).not.toContain(leak);
    expect(await ctx.owner.platformAuditLog.count()).toBe(before);
  });

  it('reads the week before the first one reported, for the MRR movement: a customer lost this week is churn on ?weeks=1', async () => {
    // An old company, ACTIVE last week and CANCELLED this week. Only last week's row says it had MRR: if the route read
    // from the first reported week only, `?weeks=1` would see no week before and count nothing.
    const old = (await ctx.owner.company.create({ data: { name: 'Metrics Old', createdAt: new Date('2026-06-01T06:00:00Z') } })).id;
    const base = { computedAt: T, planId: 'BASIC', interval: 'MONTHLY' as const };
    await ctx.owner.companyActivityWeek.createMany({
      data: [
        { ...base, companyId: old, weekStart: day(W_PREV), status: 'ACTIVE' },
        { ...base, companyId: old, weekStart: day(W_NOW), status: 'CANCELLED', cancellations: 1, cancelReason: 'PROJECT_FINISHED' },
      ],
    });
    const basic = await ctx.owner.planPrice.findFirstOrThrow({ where: { planId: 'BASIC', effectiveFrom: { lte: T } }, orderBy: { effectiveFrom: 'desc' } });
    const [only] = (await metrics('?weeks=1')).weeks;
    expect(only).toMatchObject({ weekStart: W_NOW, churnedMrrKes: basic.monthlyPriceKes, newMrrKes: await basicWithOneSeat() });
    expect(only!.cancelReasons).toMatchObject({ PROJECT_FINISHED: 1, TOO_EXPENSIVE: 1 });
  });

  it('takes 1 to 26 weeks and refuses anything else with 422', async () => {
    expect((await metrics('?weeks=1')).weeks.map((w) => w.weekStart)).toEqual([W_NOW]);
    expect((await metrics('?weeks=26')).weeks).toHaveLength(26);
    for (const query of ['?weeks=0', '?weeks=27', '?weeks=x', '?other=1']) {
      expect((await get(`/platform/metrics${query}`).expect(422)).body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    }
  });

  it('is the platform realm only: 401 with no token and with a tenant token', async () => {
    await http().get('/platform/metrics').expect(401);
    const refused = await get('/platform/metrics', founder).expect(401);
    expect(refused.body.code).toBe(ERROR_CODES.UNAUTHENTICATED);
  });

  it('reads the weeks asked for: an older row shows only once its week is in the window', async () => {
    // The week of 5 October is ten weeks before 14 December: in `?weeks=12`, not in `?weeks=2` (the first test).
    expect(weekOf(await metrics('?weeks=12'), '2026-10-05')).toMatchObject({ reportingCompanies: 1, movements: 777 });
    expect(weekOf(await metrics('?weeks=12'), '2026-10-12')).toMatchObject({ reportingCompanies: 0, movements: null });
  });
});
