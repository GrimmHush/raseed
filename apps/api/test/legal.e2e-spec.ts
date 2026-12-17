import { Logger } from '@nestjs/common';
import request from 'supertest';
import { DAY_MS, legalStatusSchema, type RoleValue } from '@raseed/shared';
import { ContinuedUseService } from '../src/legal/continued-use.service';
import { PrismaService } from '../src/prisma/prisma.service';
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

  it('dormant: the banner POSTs are 204 no-ops (no version, no banner)', async () => {
    await http().post('/legal/banner-seen').set('authorization', `Bearer ${a.token}`).expect(204);
    await http().post('/legal/banner-dismiss').set('authorization', `Bearer ${a.token}`).expect(204);
    expect(await ctx.owner.termsBannerState.count()).toBe(0);
  });

  describe('continued use = acceptance (T6, C5)', () => {
    const VERSION = '2027-01-02';
    let effectiveAt: Date;
    const rows = () => ctx.owner.termsAcceptance.findMany({ where: { method: 'CONTINUED_USE' }, orderBy: { acceptedAt: 'asc' } });
    const get = (token: string) => http().get('/company').set('authorization', `Bearer ${token}`);

    beforeEach(async () => {
      effectiveAt = new Date(base + 29 * DAY_MS);
      await publish(VERSION, new Date(base - DAY_MS), effectiveAt);
      // makeTenant's own requests cached the (then empty) version list.
      ctx.app.get(ContinuedUseService).reset();
    });

    it('before effectiveAt: no row; the first request at it: one row with the IP; a second: still one; a second user: their own', async () => {
      ctx.clock.set(new Date(effectiveAt.getTime() - 1));
      await get(a.token).expect(200);
      expect(await rows()).toEqual([]);

      ctx.clock.set(effectiveAt);
      await get(a.token).expect(200);
      const [first, ...none] = await rows();
      expect(none).toEqual([]);
      expect(first).toMatchObject({ companyId: a.companyId, userId: a.userId, version: VERSION, method: 'CONTINUED_USE', acceptedAt: effectiveAt });
      // The socket address (the test app trusts no proxy): the loopback the test client connects from.
      expect(first!.ip).toMatch(/^(::ffff:)?127\.0\.0\.1$|^::1$/);

      ctx.clock.set(new Date(effectiveAt.getTime() + DAY_MS));
      await get(a.token).expect(200);
      expect(await rows()).toHaveLength(1);
      // Even with the memo gone (another process, a restart): ON CONFLICT keeps the one row.
      ctx.app.get(ContinuedUseService).reset();
      await get(a.token).expect(200);
      expect(await rows()).toHaveLength(1);

      const other = await userOf('STOREKEEPER');
      await get(other.token).expect(200);
      expect((await rows()).map((r) => r.userId).sort()).toEqual([a.userId, other.id].sort());
    });

    it('five first requests at once leave one row, all answer 200, and nothing is logged as a warning or an error', async () => {
      ctx.clock.set(effectiveAt);
      const warn = jest.spyOn(Logger.prototype, 'warn');
      const error = jest.spyOn(Logger.prototype, 'error');
      // Forced contention: hold every request at the version lookup until all five are there, so all five pass the
      // memo check before any of them writes, and the five inserts race (ON CONFLICT keeps that quiet).
      const service = ctx.app.get(ContinuedUseService) as unknown as { inEffect: (now: number) => Promise<string | null> };
      const inEffect = service.inEffect.bind(service);
      let arrived = 0;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const held = jest.spyOn(service, 'inEffect').mockImplementation(async (now) => {
        arrived += 1;
        if (arrived === 5) release();
        await gate;
        return inEffect(now);
      });
      try {
        const answers = await Promise.all(Array.from({ length: 5 }, () => get(a.token)));
        expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
        expect(await rows()).toHaveLength(1);
        expect(warn).not.toHaveBeenCalled();
        expect(error).not.toHaveBeenCalled();
        expect(arrived).toBe(5);
      } finally {
        held.mockRestore();
        warn.mockRestore();
        error.mockRestore();
      }
    });

    it('a scheduled cancel writes no row (ruling Q1); once resumed, the next request does (the skip was not memoised)', async () => {
      await ctx.owner.subscription.update({
        where: { companyId: a.companyId },
        data: { status: 'ACTIVE', periodEndsAt: new Date(base + 60 * DAY_MS), cancelsAt: new Date(base + 60 * DAY_MS), cancelledAt: new Date(base) },
      });
      ctx.clock.set(effectiveAt);
      await get(a.token).expect(200);
      await get(a.token).expect(200);
      expect(await rows()).toEqual([]);
      await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: { cancelsAt: null, cancelledAt: null } });
      await get(a.token).expect(200);
      expect(await rows()).toEqual([expect.objectContaining({ userId: a.userId, version: VERSION })]);
    });

    it('a CANCELLED company writes no row; a READ_ONLY one does', async () => {
      ctx.clock.set(effectiveAt);
      await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: { status: 'CANCELLED', cancelledAt: new Date(base), cancelsAt: null } });
      // A cancelled company still signs in and reads (its export); that is not use of the service.
      await get(a.token).expect(200);
      expect(await rows()).toEqual([]);
      await ctx.owner.subscription.update({
        where: { companyId: a.companyId },
        data: { status: 'READ_ONLY', periodEndsAt: new Date(base - 30 * DAY_MS), graceEndsAt: null, cancelledAt: null },
      });
      await get(a.token).expect(200);
      expect(await rows()).toEqual([expect.objectContaining({ userId: a.userId, version: VERSION })]);
    });

    it('a request refused by the session check writes nothing; one refused by the handler still counts as use', async () => {
      await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: { periodEndsAt: new Date(base + 60 * DAY_MS) } });
      ctx.clock.set(effectiveAt);
      const stale = forgeAccess(a.token, { sv: 999 });
      await get(stale).expect(401);
      expect(await rows()).toEqual([]);
      await http().patch('/company').set('authorization', `Bearer ${a.token}`).send({ timezone: 'Not/AZone' }).expect(422);
      expect(await rows()).toHaveLength(1);
    });

    it('an unauthenticated request writes nothing', async () => {
      ctx.clock.set(effectiveAt);
      await http().get('/legal/terms/current').expect(200);
      expect(await rows()).toEqual([]);
    });
  });

  /**
   * M17c Task 3 (T3, C6): the banner's impressions and its dismissal, per user and the current version, in
   * `terms_banner_states`. MANAGEMENT only (the banner is theirs). No body: the server takes the version itself. A no-op
   * while dormant or once the window has closed. A READ_ONLY company's manager may still call both (a personal UI state,
   * not company data).
   */
  describe('POST /legal/banner-seen and /legal/banner-dismiss (T3, C6)', () => {
    const seen = (token: string) => http().post('/legal/banner-seen').set('authorization', `Bearer ${token}`);
    const dismissed = (token: string) => http().post('/legal/banner-dismiss').set('authorization', `Bearer ${token}`);
    const states = () =>
      ctx.owner.termsBannerState.findMany({
        select: { userId: true, version: true, firstSeenAt: true, lastSeenAt: true, seenCount: true, dismissedAt: true },
        orderBy: [{ version: 'asc' }, { userId: 'asc' }],
      });
    let publishedAt: Date;
    let effectiveAt: Date;

    beforeEach(async () => {
      publishedAt = new Date(base - DAY_MS);
      effectiveAt = new Date(base + 29 * DAY_MS);
      await publish('2027-01-01', new Date(base - 3 * DAY_MS), new Date(base - 3 * DAY_MS), false);
      await publish('2027-01-02', publishedAt, effectiveAt);
    });

    it('seen: the first call writes the row at the app clock, each later one counts and moves lastSeenAt only', async () => {
      await seen(a.token).expect(204);
      expect(await states()).toEqual([
        { userId: a.userId, version: '2027-01-02', firstSeenAt: new Date(base), lastSeenAt: new Date(base), seenCount: 1, dismissedAt: null },
      ]);
      ctx.clock.set(new Date(base + 60_000));
      await seen(a.token).expect(204);
      ctx.clock.set(new Date(base + 120_000));
      await seen(a.token).expect(204);
      expect(await states()).toEqual([
        { userId: a.userId, version: '2027-01-02', firstSeenAt: new Date(base), lastSeenAt: new Date(base + 120_000), seenCount: 3, dismissedAt: null },
      ]);
      // An impression is not a dismissal.
      expect((await status(a.token).expect(200)).body.dismissed).toBe(false);
    });

    it('seen counts every call when they come at once (no lost update)', async () => {
      await Promise.all(Array.from({ length: 6 }, () => seen(a.token).expect(204)));
      expect(await states()).toEqual([expect.objectContaining({ userId: a.userId, version: '2027-01-02', seenCount: 6 })]);
    });

    it('dismiss: stored per user and version, read back by GET /legal/status; the first dismissal is kept', async () => {
      const other = await userOf('MANAGEMENT');
      await seen(a.token).expect(204);
      ctx.clock.set(new Date(base + 60_000));
      await dismissed(a.token).expect(204);
      expect((await status(a.token).expect(200)).body.dismissed).toBe(true);
      // Another manager's banner is theirs.
      expect((await status(other.token).expect(200)).body.dismissed).toBe(false);
      ctx.clock.set(new Date(base + 120_000));
      await dismissed(a.token).expect(204);
      expect(await states()).toEqual([
        { userId: a.userId, version: '2027-01-02', firstSeenAt: new Date(base), lastSeenAt: new Date(base), seenCount: 1, dismissedAt: new Date(base + 60_000) },
      ]);
    });

    it('dismiss with no impression first writes the row as seen once', async () => {
      await dismissed(a.token).expect(204);
      expect(await states()).toEqual([
        { userId: a.userId, version: '2027-01-02', firstSeenAt: new Date(base), lastSeenAt: new Date(base), seenCount: 1, dismissedAt: new Date(base) },
      ]);
    });

    it('a newer version starts afresh: the old dismissal does not carry over', async () => {
      await dismissed(a.token).expect(204);
      await publish('2027-01-03', new Date(base), new Date(base + 31 * DAY_MS));
      expect((await status(a.token).expect(200)).body).toMatchObject({ current: '2027-01-03', dismissed: false });
      await seen(a.token).expect(204);
      expect((await states()).map((s) => [s.version, s.dismissedAt === null])).toEqual([
        ['2027-01-02', false],
        ['2027-01-03', true],
      ]);
    });

    it('MANAGEMENT only: every other role is refused 403 and writes nothing', async () => {
      for (const role of ['STORES_MANAGER', 'STOREKEEPER', 'ACCOUNTANT'] as const) {
        const user = await userOf(role);
        await seen(user.token).expect(403);
        await dismissed(user.token).expect(403);
      }
      expect(await states()).toEqual([]);
    });

    it('unauthenticated: 401', async () => {
      await http().post('/legal/banner-seen').expect(401);
      await http().post('/legal/banner-dismiss').expect(401);
    });

    it('outside the window (effectiveAt + 14 days and after): 204 and nothing written', async () => {
      ctx.clock.set(new Date(effectiveAt.getTime() + 14 * DAY_MS));
      await seen(a.token).expect(204);
      await dismissed(a.token).expect(204);
      expect(await states()).toEqual([]);
      // One millisecond before, still inside.
      ctx.clock.set(new Date(effectiveAt.getTime() + 14 * DAY_MS - 1));
      await seen(a.token).expect(204);
      expect(await states()).toHaveLength(1);
    });

    it('status, seen and dismiss read the version on the request\'s own connection, never a second one (final review I1)', async () => {
      // The interceptor holds the request's transaction connection for the whole handler; a read through
      // `prisma.raw` would ask the pool for a second one (the pool can then drain under load). Continued use reads
      // `prisma.raw` on purpose, after the transaction: held out here so only the three handlers are watched.
      jest.spyOn(ctx.app.get(ContinuedUseService) as unknown as { inEffect: () => Promise<string | null> }, 'inEffect').mockResolvedValue(null);
      const raw = ctx.app.get(PrismaService).raw.termsVersion;
      const second = (['findFirst', 'findMany', 'findUnique'] as const).map((op) => jest.spyOn(raw, op));
      expect((await status(a.token).expect(200)).body).toMatchObject({ current: '2027-01-02', effectiveAt: effectiveAt.toISOString() });
      await seen(a.token).expect(204);
      await dismissed(a.token).expect(204);
      // The handlers did find the version (the row is for it), through the request's client.
      expect(await states()).toEqual([expect.objectContaining({ userId: a.userId, version: '2027-01-02', seenCount: 1, dismissedAt: new Date(base) })]);
      for (const spy of second) expect(spy).not.toHaveBeenCalled();
    });

    it('a READ_ONLY company\'s manager may still record and dismiss (a personal UI state, D-049 exemption)', async () => {
      await ctx.owner.subscription.update({
        where: { companyId: a.companyId },
        data: { status: 'READ_ONLY', periodEndsAt: new Date(base - 30 * DAY_MS), graceEndsAt: null },
      });
      await seen(a.token).expect(204);
      await dismissed(a.token).expect(204);
      expect(await states()).toEqual([expect.objectContaining({ userId: a.userId, seenCount: 1, dismissedAt: new Date(base) })]);
    });
  });
});
