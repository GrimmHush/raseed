import request from 'supertest';
import { DAY_MS, legalStatusSchema, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant, type Tenant } from './helpers/tenants';

/**
 * M17c (T3, T5, C6, C7): `GET /legal/status`, reshaped to `{ current, effectiveAt, bannerFrom, bannerUntil, dismissed,
 * cancelsAt }`. Acceptance is by continued use, so nothing is asked: `POST /company/terms-acceptance` is gone. Dormant
 * (no `terms_versions` row, as shipped): every terms field null.
 */
describe('terms status: GET /legal/status (M17c)', () => {
  let ctx: TestApp;
  let a: Tenant;
  const http = () => request(ctx.app.getHttpServer());
  const status = (token: string) => http().get('/legal/status').set('authorization', `Bearer ${token}`);

  /** Fixed per test from the wall clock: the access tokens are checked against real time, the app against ctx.clock. */
  let base: number;
  const publish = (version: string, publishedAt: Date, effectiveAt: Date, isMaterial = true) =>
    ctx.owner.termsVersion.create({
      data: { version, publishedAt, effectiveAt, isMaterial, summaryEn: 'en', summaryAr: 'ar', bodyEn: '# en', bodyAr: '# ar', createdBy: 'test' },
    });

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
  const dismiss = (userId: string, version: string, dismissedAt: Date | null = new Date(base)) =>
    ctx.owner.termsBannerState.create({ data: { companyId: a.companyId, userId, version, dismissedAt } });

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    jest.restoreAllMocks();
    await resetDb(ctx);
    a = await makeTenant(ctx.app, ctx, 'legal-a');
    base = Date.now();
    ctx.clock.set(new Date(base));
    await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: { status: 'ACTIVE', interval: 'MONTHLY', periodEndsAt: new Date(base + 20 * DAY_MS) } });
  });

  it('dormant: every terms field null, nothing dismissed', async () => {
    const res = await status(a.token).expect(200);
    expect(res.body).toEqual({ current: null, effectiveAt: null, bannerFrom: null, bannerUntil: null, dismissed: false, cancelsAt: null });
  });

  it('dormant with a scheduled cancel: cancelsAt is still answered (T7 does not need a version)', async () => {
    const cancelsAt = new Date(base + 20 * DAY_MS);
    await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: { cancelsAt, cancelledAt: new Date(base) } });
    const res = await status(a.token).expect(200);
    expect(res.body).toEqual({ current: null, effectiveAt: null, bannerFrom: null, bannerUntil: null, dismissed: false, cancelsAt: cancelsAt.toISOString() });
    // Once the cancel took effect, nothing is scheduled any more.
    ctx.clock.set(new Date(cancelsAt.getTime()));
    expect((await status(a.token).expect(200)).body.cancelsAt).toBeNull();
  });

  it('published: the latest version, its effectiveAt, and the banner window to effectiveAt + 14 days', async () => {
    const publishedAt = new Date(base - DAY_MS);
    const effectiveAt = new Date(base + 29 * DAY_MS);
    await publish('2027-01-01', new Date(base - 3 * DAY_MS), new Date(base - 3 * DAY_MS), false);
    await publish('2027-01-02', publishedAt, effectiveAt);
    const res = await status(a.token).expect(200);
    expect(res.body).toEqual({
      current: '2027-01-02',
      effectiveAt: effectiveAt.toISOString(),
      bannerFrom: publishedAt.toISOString(),
      bannerUntil: new Date(effectiveAt.getTime() + 14 * DAY_MS).toISOString(),
      dismissed: false,
      cancelsAt: null,
    });
    expect(legalStatusSchema.parse(res.body)).toEqual(res.body);
  });

  it('dismissed is the caller\'s own dismissal of the current version: not another user\'s, not an older version\'s, not a mere impression', async () => {
    await publish('2027-01-01', new Date(base - 3 * DAY_MS), new Date(base - 3 * DAY_MS), false);
    await publish('2027-01-02', new Date(base - DAY_MS), new Date(base + 29 * DAY_MS));
    const other = await userOf('MANAGEMENT');
    await dismiss(other.id, '2027-01-02');
    await dismiss(a.userId, '2027-01-01');
    expect((await status(a.token).expect(200)).body.dismissed).toBe(false);
    const seen = await dismiss(a.userId, '2027-01-02', null);
    expect((await status(a.token).expect(200)).body.dismissed).toBe(false);
    await ctx.owner.termsBannerState.update({ where: { id: seen.id }, data: { dismissedAt: new Date(base) } });
    expect((await status(a.token).expect(200)).body.dismissed).toBe(true);
    expect((await status(other.token).expect(200)).body.dismissed).toBe(true);
  });

  it('every tenant role reads it', async () => {
    await publish('2027-01-02', new Date(base - DAY_MS), new Date(base + 29 * DAY_MS));
    for (const role of ['STORES_MANAGER', 'STOREKEEPER'] as const) {
      const user = await userOf(role);
      expect((await status(user.token).expect(200)).body.current).toBe('2027-01-02');
    }
  });

  it('the click-through is gone: POST /company/terms-acceptance is 404', async () => {
    await publish('2027-01-02', new Date(base - DAY_MS), new Date(base + 29 * DAY_MS));
    await http()
      .post('/company/terms-acceptance')
      .set('authorization', `Bearer ${a.token}`)
      .send({ termsVersion: '2027-01-02', privacyVersion: '2027-01-02', capacity: 'Director', authority: true })
      .expect(404);
  });
});
