import request from 'supertest';
import { DAY_MS, ERROR_CODES, legalStatusSchema, type LegalVersions, type RoleValue } from '@raseed/shared';
import { LegalVersionsProvider } from '../src/auth/legal-versions';
import { raceOnCompanyLock } from './helpers/company-lock';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant, type Tenant } from './helpers/tenants';

/**
 * M17 (O2, M17-l, M17-r, Review Focus 4): the terms-change flow's API, built dormant. `GET /legal/status` (any tenant
 * user) and `POST /company/terms-acceptance` (MANAGEMENT, allowed while read-only). With no `terms_versions` row (M17c C3), as
 * shipped, nothing is due and nothing can be accepted; every other path is proven by stubbing
 * `LegalVersionsProvider.current()`, as `auth.e2e-spec.ts` does.
 */
describe('terms change: GET /legal/status and POST /company/terms-acceptance (O2)', () => {
  let ctx: TestApp;
  let a: Tenant;
  const http = () => request(ctx.app.getHttpServer());

  /** Fixed per test from the wall clock: the access tokens are checked against real time, the app against ctx.clock. */
  let base: number;
  let versions: LegalVersions;
  const accept = (over: Record<string, unknown> = {}) => ({ termsVersion: versions.terms, privacyVersion: versions.privacy, capacity: 'Director', authority: true, ...over });
  const status = (token: string) => http().get('/legal/status').set('authorization', `Bearer ${token}`);
  const post = (token: string, body: object) => http().post('/company/terms-acceptance').set('authorization', `Bearer ${token}`).send(body);
  const stub = (v: LegalVersions | null = versions) => jest.spyOn(ctx.app.get(LegalVersionsProvider), 'current').mockResolvedValue(v);

  async function userOf(role: RoleValue): Promise<{ id: string; token: string }> {
    const user = await ctx.owner.user.create({
      data: {
        companyId: a.companyId,
        homeProjectId: role === 'STOREKEEPER' ? a.projectId : null,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return { id: user.id, token: forgeAccess(a.token, { sub: user.id, role, hpid: user.homeProjectId, sv: 1, did: 'device-x' }) };
  }
  const setSubscription = (data: {
    interval?: 'MONTHLY' | 'ANNUAL';
    periodStartsAt?: Date | null;
    earlierPeriodStarts?: Date[];
    periodEndsAt?: Date;
    cancelsAt?: Date | null;
    cancelledAt?: Date | null;
  }) =>
    ctx.owner.subscription.update({
      where: { companyId: a.companyId },
      // By default a MONTHLY month paid early: the one in progress (from base - 1 day) and the next, which starts exactly
      // at termsEffectiveFrom (base + 29 days), so the version takes effect at termsEffectiveFrom (O3, R1: the first
      // paid-period boundary at or after it) while the company is ACTIVE.
      data: {
        status: 'ACTIVE',
        interval: 'MONTHLY',
        earlierPeriodStarts: [new Date(base - DAY_MS)],
        periodStartsAt: new Date(base + 29 * DAY_MS),
        periodEndsAt: new Date(base + 59 * DAY_MS),
        ...data,
      },
    });
  const subscriptionId = async () => (await ctx.owner.subscription.findUniqueOrThrow({ where: { companyId: a.companyId }, select: { id: true } })).id;
  /**
   * A SUBSCRIPTION_RENEWED audit row written at `at` (the column is the database's clock, not ctx.clock), as a paid
   * renewal writes it, about company a's subscription (`entityId`), written into `companyId`'s audit log.
   */
  const renewedRow = async (companyId: string, at: Date, periodStartsAt: Date, periodEndsAt: Date) =>
    ctx.owner.auditLog.create({
      data: {
        companyId,
        action: 'SUBSCRIPTION_RENEWED',
        entity: 'Subscription',
        entityId: await subscriptionId(),
        at,
        after: { status: 'ACTIVE', planId: 'BASIC', interval: 'ANNUAL', periodStartsAt: periodStartsAt.toISOString(), periodEndsAt: periodEndsAt.toISOString(), invoiceId: 'not-an-invoice' },
      },
    });

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    jest.restoreAllMocks();
    await resetDb(ctx);
    // Signed up while nothing is published (the stub comes after), so the owner has accepted nothing.
    a = await makeTenant(ctx.app, ctx, 'legal-a');
    base = Date.now();
    versions = {
      terms: '2027-02-01',
      privacy: '2027-02-01',
      termsNoticeFrom: new Date(base - DAY_MS).toISOString(),
      termsEffectiveFrom: new Date(base + 29 * DAY_MS).toISOString(),
      material: true,
    };
    await setSubscription({});
  });

  describe('dormant: no Terms version published, as shipped (Review Focus 4)', () => {
    it('status answers nothing due, and accepting is 409 TERMS_NOT_PUBLISHED with nothing written', async () => {
      expect(await ctx.app.get(LegalVersionsProvider).current()).toBeNull();
      ctx.clock.set(new Date(base + 365 * DAY_MS));
      const res = await status(a.token).expect(200);
      expect(legalStatusSchema.parse(res.body)).toEqual({ current: null, accepted: false, noticeFrom: null, effectiveFrom: null, mustAccept: false, material: false, cancelsAt: null });

      const refused = await post(a.token, accept({ termsVersion: 'anything', privacyVersion: 'anything' })).expect(409);
      expect(refused.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.TERMS_NOT_PUBLISHED });
      const row = await ctx.owner.user.findUniqueOrThrow({ where: { id: a.userId } });
      expect([row.termsVersion, row.privacyVersion, row.termsAcceptedAt, row.termsAcceptedCapacity]).toEqual([null, null, null, null]);
      expect(await ctx.owner.auditLog.count({ where: { action: 'TERMS_ACCEPTED' } })).toBe(0);
    });
  });

  describe('published, through the provider', () => {
    beforeEach(() => stub());

    it('a manager accepts: 200 with the new status; the row holds the versions and capacity; TERMS_ACCEPTED is audited', async () => {
      ctx.clock.set(new Date(base));
      const res = await post(a.token, accept({ capacity: '  Managing Director  ' })).expect(200);
      expect(legalStatusSchema.parse(res.body)).toMatchObject({ accepted: true, mustAccept: false, material: true });

      const row = await ctx.owner.user.findUniqueOrThrow({ where: { id: a.userId } });
      expect({ termsVersion: row.termsVersion, privacyVersion: row.privacyVersion, termsAcceptedAt: row.termsAcceptedAt, capacity: row.termsAcceptedCapacity }).toEqual({
        termsVersion: versions.terms,
        privacyVersion: versions.privacy,
        termsAcceptedAt: new Date(base),
        capacity: 'Managing Director',
      });
      const [audit, ...more] = await ctx.owner.auditLog.findMany({ where: { action: 'TERMS_ACCEPTED' } });
      expect(more).toHaveLength(0);
      expect(audit).toMatchObject({ companyId: a.companyId, actorId: a.userId, entity: 'User', entityId: a.userId });
      expect(audit!.after).toEqual({ termsVersion: versions.terms, privacyVersion: versions.privacy, capacity: 'Managing Director', authorityConfirmed: true, via: 'click-through' });
    });

    it('two managers accept concurrently, both waiting on the company lock: both 200, two audit rows', async () => {
      const second = await userOf('MANAGEMENT');
      const [one, two] = await raceOnCompanyLock({
        owner: ctx.owner,
        companyId: a.companyId,
        waiters: 2,
        fire: () => Promise.all([post(a.token, accept({ capacity: 'Director' })), post(second.token, accept({ capacity: 'Owner' }))]),
      });
      expect([one.status, two.status]).toEqual([200, 200]);
      const rows = await ctx.owner.user.findMany({ where: { id: { in: [a.userId, second.id] } }, select: { termsVersion: true, termsAcceptedCapacity: true } });
      expect(rows.map((r) => r.termsVersion)).toEqual([versions.terms, versions.terms]);
      expect(rows.map((r) => r.termsAcceptedCapacity).sort()).toEqual(['Director', 'Owner']);
      expect(await ctx.owner.auditLog.count({ where: { action: 'TERMS_ACCEPTED' } })).toBe(2);
    });

    it('a stale terms or privacy version is 422 TERMS_NOT_ACCEPTED, nothing written', async () => {
      for (const body of [accept({ termsVersion: '2026-12-01' }), accept({ privacyVersion: '2026-12-01' })]) {
        const res = await post(a.token, body).expect(422);
        expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.TERMS_NOT_ACCEPTED });
      }
      expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: a.userId } })).termsVersion).toBeNull();
      expect(await ctx.owner.auditLog.count({ where: { action: 'TERMS_ACCEPTED' } })).toBe(0);
    });

    it('authority: false, or a one-character capacity, is 422 VALIDATION_FAILED', async () => {
      for (const [body, path] of [
        [accept({ authority: false }), 'authority'],
        [accept({ capacity: 'X' }), 'capacity'],
      ] as const) {
        const res = await post(a.token, body).expect(422);
        expect(res.body).toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED, details: { fields: [expect.objectContaining({ path })] } });
      }
      expect(await ctx.owner.auditLog.count({ where: { action: 'TERMS_ACCEPTED' } })).toBe(0);
    });

    it('every other role is 403 on accept; every role reads the status', async () => {
      for (const role of ['STOREKEEPER', 'STORES_MANAGER', 'ACCOUNTANT'] as const) {
        const user = await userOf(role);
        const res = await post(user.token, accept()).expect(403);
        expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.FORBIDDEN, details: { required: ['MANAGEMENT'] } });
        legalStatusSchema.parse((await status(user.token).expect(200)).body);
      }
      expect(await ctx.owner.auditLog.count({ where: { action: 'TERMS_ACCEPTED' } })).toBe(0);
    });

    it('a READ_ONLY company can still accept (@AllowWhenReadOnly)', async () => {
      await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: { status: 'READ_ONLY', periodEndsAt: null } });
      await post(a.token, accept()).expect(200);
    });

    it('an unaccepted material version: mustAccept flips at effectiveFrom (not 1 ms before), for every role, until a manager accepts', async () => {
      const effective = Date.parse(versions.termsEffectiveFrom);
      const keeper = await userOf('STOREKEEPER');
      ctx.clock.set(new Date(effective - 1));
      expect((await status(a.token).expect(200)).body).toMatchObject({ mustAccept: false, accepted: false });
      ctx.clock.set(new Date(effective));
      const due = legalStatusSchema.parse((await status(a.token).expect(200)).body);
      expect(due).toEqual({
        current: versions,
        accepted: false,
        noticeFrom: versions.termsNoticeFrom,
        effectiveFrom: versions.termsEffectiveFrom,
        mustAccept: true,
        material: true,
        cancelsAt: null,
      });
      expect((await status(keeper.token).expect(200)).body).toMatchObject({ mustAccept: true });

      await post(a.token, accept()).expect(200);
      for (const token of [a.token, keeper.token]) expect((await status(token).expect(200)).body).toMatchObject({ accepted: true, mustAccept: false });
    });

    it('an acceptance by a manager deactivated since still counts for the company (M17-l)', async () => {
      const other = await userOf('MANAGEMENT');
      await post(other.token, accept()).expect(200);
      await ctx.owner.user.update({ where: { id: other.id }, data: { active: false } });
      ctx.clock.set(new Date(Date.parse(versions.termsEffectiveFrom)));
      expect((await status(a.token).expect(200)).body).toMatchObject({ accepted: true, mustAccept: false });
    });

    it('an acceptance of an older version does not count for the new one', async () => {
      await ctx.owner.user.update({ where: { id: a.userId }, data: { termsVersion: '2026-06-01', privacyVersion: '2026-06-01' } });
      ctx.clock.set(new Date(Date.parse(versions.termsEffectiveFrom)));
      expect((await status(a.token).expect(200)).body).toMatchObject({ accepted: false, mustAccept: true });
    });

    it('a minor version never needs accepting', async () => {
      stub({ ...versions, material: false });
      ctx.clock.set(new Date(base + 365 * DAY_MS));
      expect((await status(a.token).expect(200)).body).toMatchObject({ accepted: false, mustAccept: false, material: false });
    });

    it('an ANNUAL company: mustAccept flips at its renewal (the first period boundary after effectiveFrom), not 1 ms before (M17-r)', async () => {
      const periodEndsAt = new Date(base + 60 * DAY_MS);
      await setSubscription({ interval: 'ANNUAL', periodStartsAt: new Date(periodEndsAt.getTime() - 365 * DAY_MS), periodEndsAt });
      ctx.clock.set(new Date(Date.parse(versions.termsEffectiveFrom)));
      expect((await status(a.token).expect(200)).body).toMatchObject({ mustAccept: false, effectiveFrom: periodEndsAt.toISOString() });
      ctx.clock.set(new Date(periodEndsAt.getTime() - 1));
      expect((await status(a.token).expect(200)).body).toMatchObject({ mustAccept: false });
      ctx.clock.set(periodEndsAt);
      // At periodEndsAt the period has ended: the company is in grace, and the terms now bind it.
      expect((await status(a.token).expect(200)).body).toMatchObject({ mustAccept: true, effectiveFrom: periodEndsAt.toISOString() });
    });

    it('an ANNUAL company that renews early after the notice is still bound at that renewal, not a year later (fix round 1)', async () => {
      const renewal = new Date(base + 60 * DAY_MS);
      // As a paid early renewal stores it: the new period starts at the old end; the period in progress is kept.
      await setSubscription({
        interval: 'ANNUAL',
        earlierPeriodStarts: [new Date(renewal.getTime() - 365 * DAY_MS)],
        periodStartsAt: renewal,
        periodEndsAt: new Date(renewal.getTime() + 365 * DAY_MS),
      });
      ctx.clock.set(new Date(renewal.getTime() - 1));
      expect((await status(a.token).expect(200)).body).toMatchObject({ mustAccept: false, effectiveFrom: renewal.toISOString() });
      ctx.clock.set(renewal);
      expect((await status(a.token).expect(200)).body).toMatchObject({ mustAccept: true, effectiveFrom: renewal.toISOString() });
    });

    it('an ANNUAL year paid for before the notice runs on the old terms: effectiveFrom is its end, not the renewal inside it (O3, R1)', async () => {
      const notice = Date.parse(versions.termsNoticeFrom);
      const renewal = new Date(base + 60 * DAY_MS);
      const yearEnd = new Date(renewal.getTime() + 365 * DAY_MS);
      // Renewed early, before the notice: the year from `renewal` to `yearEnd` was paid for on the old terms.
      await setSubscription({ interval: 'ANNUAL', earlierPeriodStarts: [new Date(renewal.getTime() - 365 * DAY_MS)], periodStartsAt: renewal, periodEndsAt: yearEnd });
      await renewedRow(a.companyId, new Date(notice - DAY_MS), renewal, yearEnd);
      // Ignored: a row written at the notice instant (only rows before it count), and another company's row naming the
      // same subscription id (only RLS keeps it out).
      await renewedRow(a.companyId, new Date(notice), yearEnd, new Date(yearEnd.getTime() + 365 * DAY_MS));
      const b = await ctx.owner.company.create({ data: { name: 'Company legal-b', defaultLocale: 'en' } });
      await renewedRow(b.id, new Date(notice - DAY_MS), yearEnd, new Date(yearEnd.getTime() + 730 * DAY_MS));

      ctx.clock.set(renewal);
      expect((await status(a.token).expect(200)).body).toMatchObject({ mustAccept: false, effectiveFrom: yearEnd.toISOString() });
      ctx.clock.set(new Date(yearEnd.getTime() - 1));
      expect((await status(a.token).expect(200)).body).toMatchObject({ mustAccept: false, effectiveFrom: yearEnd.toISOString() });
      ctx.clock.set(yearEnd);
      expect((await status(a.token).expect(200)).body).toMatchObject({ mustAccept: true, effectiveFrom: yearEnd.toISOString() });
    });

    it('time refunded by billing:refund-unused is not covered: an objector refunded and paying again is on the new terms from that new period (R1, R4)', async () => {
      const notice = Date.parse(versions.termsNoticeFrom);
      // Before the notice: the year in progress (to base + 60 days) and the next one, prepaid (to base + 425 days).
      await renewedRow(a.companyId, new Date(notice - 300 * DAY_MS), new Date(base - 305 * DAY_MS), new Date(base + 60 * DAY_MS));
      await renewedRow(a.companyId, new Date(notice - DAY_MS), new Date(base + 60 * DAY_MS), new Date(base + 425 * DAY_MS));
      // After the notice the manager objects: refunded, cut off at base + 30 days (the prepaid year, unstarted, is gone).
      const cutoff = new Date(base + 30 * DAY_MS);
      await ctx.owner.auditLog.create({
        data: {
          companyId: a.companyId,
          action: 'SUBSCRIPTION_REFUND_RECORDED',
          entity: 'Subscription',
          entityId: await subscriptionId(),
          at: new Date(notice + DAY_MS),
          after: { reason: 'TERMS_OBJECTION', via: 'cli', cutoff: cutoff.toISOString(), periodEndsAt: cutoff.toISOString(), cancelsAt: cutoff.toISOString() },
        },
      });
      // Then pays again at base + 40 days: a new year from then. Covered is the cutoff, so the date is that new start
      // (without the cap it would be the refunded year's end, base + 425 days).
      const paidAgain = new Date(base + 40 * DAY_MS);
      await setSubscription({ interval: 'ANNUAL', earlierPeriodStarts: [], periodStartsAt: paidAgain, periodEndsAt: new Date(paidAgain.getTime() + 365 * DAY_MS) });
      ctx.clock.set(paidAgain);
      expect((await status(a.token).expect(200)).body).toMatchObject({ mustAccept: true, effectiveFrom: paidAgain.toISOString() });
    });

    it('a CANCELLED company is never asked; a READ_ONLY one still is (fix round 1)', async () => {
      ctx.clock.set(new Date(Date.parse(versions.termsEffectiveFrom)));
      await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: { status: 'CANCELLED', cancelledAt: new Date(base), periodEndsAt: null } });
      expect((await status(a.token).expect(200)).body).toMatchObject({ accepted: false, mustAccept: false });
      await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: { status: 'READ_ONLY', cancelledAt: null } });
      expect((await status(a.token).expect(200)).body).toMatchObject({ accepted: false, mustAccept: true });
    });

    it('a company with a scheduled cancel never gets mustAccept (the banner only, M17-r)', async () => {
      const periodEndsAt = new Date(base + 100 * DAY_MS);
      await setSubscription({ periodEndsAt, cancelsAt: periodEndsAt, cancelledAt: new Date(base) });
      ctx.clock.set(new Date(Date.parse(versions.termsEffectiveFrom)));
      expect((await status(a.token).expect(200)).body).toMatchObject({ accepted: false, mustAccept: false, cancelsAt: periodEndsAt.toISOString() });
      ctx.clock.set(new Date(periodEndsAt.getTime() - 1));
      expect((await status(a.token).expect(200)).body).toMatchObject({ mustAccept: false });
    });
  });
});
