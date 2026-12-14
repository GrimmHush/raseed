import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ERROR_CODES } from '@raseed/shared';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { tenantStorage } from '../src/tenancy/tenant-context';
import { createTestApp, resetDb, type TestApp } from './helpers/app';

const signup = {
  companyName: 'Nairobi Contractors Ltd',
  name: 'Saif',
  email: 'saif@example.com',
  password: 'correct horse battery',
  locale: 'ar',
};

describe('/me', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let token: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ identifier: signup.email, password: signup.password, deviceId: 'device-a' })
      .expect(200);
    token = res.body.accessToken;
  });

  function forge(overrides: Record<string, unknown>): string {
    const jwt = new JwtService();
    const decoded = jwt.decode(token) as Record<string, unknown>;
    const { iat: _iat, exp: _exp, ...claims } = decoded;
    return jwt.sign(
      { ...claims, ...overrides },
      { secret: process.env.JWT_ACCESS_SECRET!, expiresIn: 900 },
    );
  }

  it('returns the user, company and subscription summary', async () => {
    const res = await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${token}`).expect(200);
    expect(res.body).toMatchObject({
      name: 'Saif',
      role: 'MANAGEMENT',
      locale: 'ar',
      company: { name: 'Nairobi Contractors Ltd', subscription: { status: 'TRIALING', planId: 'BASIC' } },
    });
  });

  it('carries the back-dating limit, the default and a changed one, so a date input can bound itself', async () => {
    const read = async () =>
      (await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${token}`).expect(200)).body.company.backdateLimitDays;
    expect(await read()).toBe(7);
    await ctx.owner.company.updateMany({ data: { backdateLimitDays: 14 } });
    expect(await read()).toBe(14);
  });

  it('never exposes the password hash or session version', async () => {
    const res = await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${token}`).expect(200);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain('passwordHash');
    expect(body).not.toContain('argon2');
    expect(body).not.toContain('sessionVersion');
  });

  it('rejects a request with no token', async () => {
    const res = await request(app.getHttpServer()).get('/me').expect(401);
    expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.UNAUTHENTICATED });
  });

  it('rejects a garbage token', async () => {
    await request(app.getHttpServer()).get('/me').set('Authorization', 'Bearer not.a.jwt').expect(401);
  });

  it('rejects a token whose company id was swapped for another tenant', async () => {
    // Signed with the real secret, so the guard passes it. RLS filters the user
    // row inside the transaction, so the interceptor sees null and rejects.
    const forged = forge({ cid: '00000000-0000-0000-0000-000000000000' });
    await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${forged}`).expect(401);
  });

  it('changes the locale and writes an audit row', async () => {
    await request(app.getHttpServer())
      .patch('/me/locale')
      .set('Authorization', `Bearer ${token}`)
      .send({ locale: 'en' })
      .expect(200)
      .expect((r) => expect(r.body.locale).toBe('en'));

    const rows = await ctx.owner.$queryRaw<{ action: string }[]>`
      SELECT action FROM audit_logs WHERE action = 'USER_LOCALE_CHANGED'`;
    expect(rows).toHaveLength(1);
  });

  it('rejects an unsupported locale', async () => {
    const res = await request(app.getHttpServer())
      .patch('/me/locale')
      .set('Authorization', `Bearer ${token}`)
      .send({ locale: 'fr' })
      .expect(422);
    expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('keeps /health public', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
  });

  describe('token shape and session checks', () => {
    it('rejects a validly signed token whose cid is not a UUID with 401, not 500', async () => {
      const res = await request(app.getHttpServer())
        .get('/me')
        .set('Authorization', `Bearer ${forge({ cid: 'not-a-uuid' })}`)
        .expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.UNAUTHENTICATED });
    });

    it('rejects a validly signed token whose sub is not a UUID with 401, not 500', async () => {
      await request(app.getHttpServer())
        .get('/me')
        .set('Authorization', `Bearer ${forge({ sub: 'not-a-uuid' })}`)
        .expect(401);
    });

    it('rejects a refresh token used as a bearer token', async () => {
      const agent = request.agent(app.getHttpServer());
      const login = await agent
        .post('/auth/login')
        .send({ identifier: signup.email, password: signup.password, deviceId: 'device-a' })
        .expect(200);
      const cookies = (login.headers['set-cookie'] as unknown as string[]).join(';');
      const rt = /raseed_rt=([^;]+)/.exec(cookies)![1]!;
      await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${rt}`).expect(401);
    });

    it('rejects a deactivated user with ACCOUNT_INACTIVE', async () => {
      await ctx.owner.$executeRawUnsafe('UPDATE users SET active = false');
      const res = await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${token}`).expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.ACCOUNT_INACTIVE });
    });
  });

  describe('audit rows', () => {
    it('records actor, company, device and request id with before/after', async () => {
      await request(app.getHttpServer())
        .patch('/me/locale')
        .set('Authorization', `Bearer ${token}`)
        .send({ locale: 'en' })
        .expect(200);
      // Scoped to this action: signup and login write their own rows now (D-009),
      // so an unfiltered read would pick those up as well.
      const rows = await ctx.owner.$queryRaw<
        { companyId: string; deviceId: string; requestId: string; ip: string | null; before: unknown; after: unknown; cid: string }[]
      >`SELECT a."companyId", a."deviceId", a."requestId", a.ip, a.before, a.after, u."companyId" AS cid
        FROM audit_logs a JOIN users u ON u.id = a."actorId"
        WHERE a.action = 'USER_LOCALE_CHANGED'`;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ deviceId: 'device-a', before: { locale: 'ar' }, after: { locale: 'en' } });
      expect(rows[0]!.companyId).toBe(rows[0]!.cid);
      expect(rows[0]!.requestId).toEqual(expect.any(String));
      // Sourced from the request context, not passed by the call site.
      expect(rows[0]!.ip).toEqual(expect.stringMatching(/\d|:/));
    });

    // Tests PIPE ORDERING only: validation rejects before the handler runs, so
    // AuditService.record() is never called here. It is NOT rollback coverage; see
    // guards.e2e-spec.ts ('audit atomicity') for that.
    it('writes no audit row when validation fails', async () => {
      // A delta, not an absolute zero: the signup and login in beforeEach write
      // their own rows (D-009). Still counts EVERY row, so a stray write from any
      // action would fail this.
      const count = async (): Promise<number> =>
        (await ctx.owner.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_logs`)[0]!.n;
      const before = await count();
      await request(app.getHttpServer())
        .patch('/me/locale')
        .set('Authorization', `Bearer ${token}`)
        .send({ locale: 'fr' })
        .expect(422);
      expect(await count()).toBe(before);
    });
  });

  describe('POST /auth/logout', () => {
    it('is not publicly reachable: no token is 401, not a 500', async () => {
      const res = await request(app.getHttpServer()).post('/auth/logout').expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.UNAUTHENTICATED });
    });

    it('rejects a garbage token with 401', async () => {
      await request(app.getHttpServer()).post('/auth/logout').set('Authorization', 'Bearer nope').expect(401);
    });

    it('returns 204, clears the cookie, unbinds the device and kills the old token', async () => {
      const before = await ctx.owner.$queryRaw<{ sv: number }[]>`SELECT "sessionVersion" AS sv FROM users`;
      const res = await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Authorization', `Bearer ${token}`)
        .expect(204);

      const setCookie = (res.headers['set-cookie'] as unknown as string[]).join(';');
      expect(setCookie).toMatch(/raseed_rt=;/);
      // Must equal the path the cookie was set with, and be '/' (D-006): the browser
      // requests /api/auth/*, which a '/auth' cookie never matches.
      expect(setCookie).toMatch(/Path=\/(;|$)/);
      expect(setCookie).toMatch(/Expires=Thu, 01 Jan 1970/);

      const after = await ctx.owner.$queryRaw<{ sv: number; did: string | null }[]>`
        SELECT "sessionVersion" AS sv, "activeDeviceId" AS did FROM users`;
      expect(after[0]!.sv).toBe(before[0]!.sv + 1);
      expect(after[0]!.did).toBeNull();

      const old = await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${token}`).expect(401);
      expect(old.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.SESSION_REPLACED });
    });

    it('reuses the request transaction instead of opening a second one (currentTenantOrNull branch)', async () => {
      const prisma = app.get(PrismaService);
      const spy = jest.spyOn(prisma, 'runInTenant');
      try {
        await request(app.getHttpServer()).post('/auth/logout').set('Authorization', `Bearer ${token}`).expect(204);
        // Exactly one: the interceptor's. A second call would mean the reuse
        // branch was missed and a second pooled connection was held.
        expect(spy).toHaveBeenCalledTimes(1);
      } finally {
        spy.mockRestore();
      }
    });

    it('opens its own tenant context when called outside a request (fallback branch)', async () => {
      const prisma = app.get(PrismaService);
      const auth = app.get(AuthService);
      const user = (
        await ctx.owner.$queryRaw<{ id: string; cid: string }[]>`SELECT id, "companyId" AS cid FROM users`
      )[0]!;
      const spy = jest.spyOn(prisma, 'runInTenant');
      try {
        await auth.logout(user.id, user.cid);
        expect(spy).toHaveBeenCalledTimes(1);
        // The unresolved role is an explicit null, never a guessed role.
        expect(spy.mock.calls[0]![0].role).toBeNull();
      } finally {
        spy.mockRestore();
      }
      const after = await ctx.owner.$queryRaw<{ did: string | null }[]>`SELECT "activeDeviceId" AS did FROM users`;
      expect(after[0]!.did).toBeNull();
    });

    it('opens its own context when the ambient one belongs to another company (mismatch branch)', async () => {
      const prisma = app.get(PrismaService);
      const auth = app.get(AuthService);
      const user = (
        await ctx.owner.$queryRaw<{ id: string; cid: string }[]>`SELECT id, "companyId" AS cid FROM users`
      )[0]!;
      // An ambient context for a DIFFERENT company, whose db must never be touched.
      const poisoned = new Proxy({}, { get: () => { throw new Error('foreign tenant db was used'); } });
      const foreign = {
        companyId: '11111111-1111-4111-8111-111111111111',
        userId: user.id,
        role: 'MANAGEMENT' as const,
        homeProjectId: null,
        db: poisoned as never,
      };
      const spy = jest.spyOn(prisma, 'runInTenant');
      try {
        await tenantStorage.run(foreign, () => auth.logout(user.id, user.cid));
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy.mock.calls[0]![0].companyId).toBe(user.cid);
      } finally {
        spy.mockRestore();
      }
      const after = await ctx.owner.$queryRaw<{ did: string | null }[]>`SELECT "activeDeviceId" AS did FROM users`;
      expect(after[0]!.did).toBeNull();
    });

    it('rejects a second logout with the same token', async () => {
      await request(app.getHttpServer()).post('/auth/logout').set('Authorization', `Bearer ${token}`).expect(204);
      await request(app.getHttpServer()).post('/auth/logout').set('Authorization', `Bearer ${token}`).expect(401);
    });
  });
});
