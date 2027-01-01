import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { ERROR_CODES, type RoleValue } from '@raseed/shared';
import { resetEnvCache } from '../src/config/env';
import { PasswordService } from '../src/auth/password.service';
import {
  EXPORT_THROTTLER,
  IMPORT_THROTTLER,
  SYNC_THROTTLER,
  TENANT_RATE_LIMIT_KEY,
  type OptInThrottler,
} from '../src/common/throttle/tenant-throttle';
import { createTestApp, resetDb, resetThrottle, type TestApp } from './helpers/app';
import { platformLogin } from './helpers/platform';
import { discoverRoutes } from './helpers/route-inventory';
import { forgeAccess, makeTenant, type Tenant } from './helpers/tenants';

/**
 * M14-i (docs/DECISIONS.md D-111): the per-user and per-company limits on signed-in tenant routes
 * (src/common/user-throttler.guard.ts). test/setup-env.ts raises them for every other suite; each case here
 * lowers the ones it proves and puts them back. The limits are read per request, so setting the
 * environment and calling resetEnvCache() is enough.
 *
 * Every request here comes from the same address (supertest, 127.0.0.1): that is the site office behind
 * one NAT, and the reason none of these buckets is keyed on the IP.
 */
const KEYS = [
  'USER_RATE_LIMIT',
  'SYNC_RATE_LIMIT',
  'IMPORT_RATE_LIMIT',
  'EXPORT_RATE_LIMIT',
  'AUTH_LOGIN_RATE_LIMIT',
] as const;
type Key = (typeof KEYS)[number];

const PASSWORD = 'correct horse battery';

describe('per-user and per-company rate limits (M14-i, D-111)', () => {
  let ctx: TestApp;
  let app: INestApplication;
  const saved: Partial<Record<Key, string | undefined>> = {};
  let a: Tenant;
  let b: Tenant;

  const http = () => request(app.getHttpServer());
  const get = (path: string, token: string) => http().get(path).set('authorization', `Bearer ${token}`);
  const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  };
  const download = (path: string, token: string) => get(path, token).buffer(true).parse(binary);

  function limit(values: Partial<Record<Key, number>>): void {
    for (const [key, value] of Object.entries(values)) process.env[key] = String(value);
    resetEnvCache();
  }

  /** A second user in `tenant`'s company, signed in on device-x (the fixture pattern of alerts.e2e-spec.ts). */
  async function colleague(tenant: Tenant, role: RoleValue): Promise<{ id: string; token: string }> {
    const user = await ctx.owner.user.create({
      data: {
        companyId: tenant.companyId,
        homeProjectId: null,
        role,
        name: `${role} ${tenant.slug}`,
        email: `${role.toLowerCase()}-${randomUUID()}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return { id: user.id, token: forgeAccess(tenant.token, { sub: user.id, role, hpid: null, sv: 1, did: 'device-x' }) };
  }

  async function expectRefused(res: request.Response | Promise<request.Response>): Promise<void> {
    const r = await res;
    expect(r.status).toBe(429);
    // A download's body arrives as bytes (the binary parser); the refusal inside is the usual JSON.
    const body = Buffer.isBuffer(r.body) ? (JSON.parse(r.body.toString('utf8')) as { code?: string }) : (r.body as { code?: string });
    expect(body.code).toBe(ERROR_CODES.RATE_LIMITED);
  }

  beforeAll(async () => {
    for (const key of KEYS) saved[key] = process.env[key];
    ctx = await createTestApp([DiscoveryModule]);
    app = ctx.app;
  });

  afterAll(async () => {
    try {
      await ctx.close();
    } finally {
      for (const key of KEYS) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      resetEnvCache();
    }
  });

  beforeEach(async () => {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    resetEnvCache();
    // resetDb empties rate_limit_buckets too, so every case starts from empty buckets.
    await resetDb(ctx);
    a = await makeTenant(app, ctx, 'rl-a');
    b = await makeTenant(app, ctx, 'rl-b');
  });

  describe('user: every signed-in tenant route, per user', () => {
    it('the N+1th call is 429 RATE_LIMITED, counted across routes, not per route', async () => {
      limit({ USER_RATE_LIMIT: 3 });
      await get('/me', a.token).expect(200);
      await get('/projects', a.token).expect(200);
      await get('/me', a.token).expect(200);
      // A route this user has not called yet: the budget is the user's, not the route's.
      await expectRefused(get('/projects', a.token));
      await expectRefused(get('/catalog/items', a.token));
    });

    it('two users behind one IP each get their own user bucket', async () => {
      limit({ USER_RATE_LIMIT: 2 });
      const mate = await colleague(a, 'STOREKEEPER');
      await get('/me', a.token).expect(200);
      await get('/me', a.token).expect(200);
      await expectRefused(get('/me', a.token));
      // Same address, same company: a different user, so a different bucket.
      await get('/me', mate.token).expect(200);
      await get('/me', mate.token).expect(200);
      await expectRefused(get('/me', mate.token));
      // And another company's user, same address.
      await get('/me', b.token).expect(200);
    });

    it('sign-in, signup, password reset and refresh are not charged to it, and refresh still works at the limit', async () => {
      limit({ USER_RATE_LIMIT: 2 });
      // Six requests on @Public auth routes, the same user's identifier.
      await http().post('/auth/login').send({ identifier: a.email, password: 'wrong password!!', deviceId: a.deviceId }).expect(401);
      const login = await http().post('/auth/login').send({ identifier: a.email, password: PASSWORD, deviceId: a.deviceId }).expect(200);
      const token: string = login.body.accessToken;
      const cookie = (login.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('raseed_rt='))!.split(';')[0]!;
      await http()
        .post('/auth/signup')
        .send({ companyName: 'Company rl-c', name: 'User rl-c', email: 'rl-c@example.com', password: PASSWORD, locale: 'en' })
        .expect(201);
      await http().post('/auth/forgot-password').send({ email: a.email }).expect((r) => expect(r.status).toBeLessThan(300));
      await http().post('/auth/reset-password').send({ token: 'x'.repeat(43), newPassword: PASSWORD }).expect((r) => expect(r.status).not.toBe(429));
      // The full budget is still there: exactly 2 signed-in calls pass.
      await get('/me', token).expect(200);
      await get('/projects', token).expect(200);
      await expectRefused(get('/me', token));
      // /auth/refresh is never limited (D-085): the exhausted user still gets a new access token.
      const refreshed = await http().post('/auth/refresh').set('Cookie', cookie).expect(200);
      expect(typeof refreshed.body.accessToken).toBe('string');
      await http().get('/health').expect(200);
    });

    // Fix round 1 (controller ruling A): signing out always works, even at the limit.
    it('POST /auth/logout is not refused by an exhausted user bucket', async () => {
      limit({ USER_RATE_LIMIT: 1 });
      await get('/me', a.token).expect(200);
      await expectRefused(get('/me', a.token));
      await http().post('/auth/logout').set('authorization', `Bearer ${a.token}`).expect(204);
    });

    // The platform console is not a tenant session: its calls are never counted here.
    it('platform console calls are not counted: two GETs at a limit of 1 both succeed', async () => {
      limit({ USER_RATE_LIMIT: 1 });
      const email = 'ops-rl@example.com';
      await ctx.owner.platformAdmin.create({ data: { email, name: 'Ops', passwordHash: await app.get(PasswordService).hash(PASSWORD) } });
      const { accessToken } = await platformLogin(ctx, email, PASSWORD);
      await get('/platform/companies', accessToken).expect(200);
      await get('/platform/companies', accessToken).expect(200);
    });

    // Review Focus 3: the login bucket is not a global limit. With the production login limit (10 per
    // window), 9 failed sign-ins from this address leave every ordinary signed-in route alone.
    it('20 ordinary GETs after 9 failed logins from the same address are all 200', async () => {
      limit({ AUTH_LOGIN_RATE_LIMIT: 10 });
      // The fixture's own sign-ins (makeTenant) spent from the same address: start the login bucket empty.
      await resetThrottle(ctx);
      for (let i = 0; i < 9; i += 1) {
        await http().post('/auth/login').send({ identifier: a.email, password: `wrong password ${i}`, deviceId: a.deviceId }).expect(401);
      }
      // One route, 20 times: a guard that put ordinary routes under the login bucket (per route and IP, or per IP)
      // would refuse the 11th at the latest.
      const statuses: number[] = [];
      for (let i = 0; i < 20; i += 1) statuses.push((await get('/me', a.token)).status);
      expect(statuses).toEqual(Array.from({ length: 20 }, () => 200));
      // The control: the login bucket itself still has exactly one attempt left.
      await http().post('/auth/login').send({ identifier: a.email, password: PASSWORD, deviceId: a.deviceId }).expect(200);
      await expectRefused(http().post('/auth/login').send({ identifier: a.email, password: PASSWORD, deviceId: a.deviceId }));
    });
  });

  describe('sync: /sync/*, per user', () => {
    it('the N+1th sync call is 429; another user, and the same user elsewhere, are unaffected', async () => {
      limit({ SYNC_RATE_LIMIT: 2 });
      const mate = await colleague(a, 'STORES_MANAGER');
      await get('/sync/reference', a.token).expect(200);
      await http().post('/sync/commands').set('authorization', `Bearer ${a.token}`).send({ commands: [] }).expect((r) => expect(r.status).not.toBe(429));
      await expectRefused(get('/sync/reference', a.token));
      await expectRefused(http().post('/sync/commands').set('authorization', `Bearer ${a.token}`).send({ commands: [] }));
      await get('/sync/reference', mate.token).expect(200);
      await get('/me', a.token).expect(200);
    });
  });

  describe('import: upload and commit, per user', () => {
    it('the N+1th upload or commit is 429; another user, and the import list, are unaffected', async () => {
      limit({ IMPORT_RATE_LIMIT: 2 });
      const sm = await colleague(a, 'STORES_MANAGER');
      const sm2 = await colleague(a, 'STORES_MANAGER');
      // No file: refused by validation, but counted (the guard runs first), as a real upload is.
      await http().post('/imports').set('authorization', `Bearer ${sm.token}`).expect((r) => expect(r.status).not.toBe(429));
      await http().post(`/imports/${randomUUID()}/commit`).set('authorization', `Bearer ${sm.token}`).send({}).expect((r) => expect(r.status).not.toBe(429));
      await expectRefused(http().post('/imports').set('authorization', `Bearer ${sm.token}`));
      await expectRefused(http().post(`/imports/${randomUUID()}/commit`).set('authorization', `Bearer ${sm.token}`).send({}));
      await http().post('/imports').set('authorization', `Bearer ${sm2.token}`).expect((r) => expect(r.status).not.toBe(429));
      await get('/imports', sm.token).expect(200);
    });
  });

  describe('export: .pdf and .xlsx downloads, per company', () => {
    it('the company\'s N+1th download is 429 for every user in it; another company is unaffected', async () => {
      limit({ EXPORT_RATE_LIMIT: 2 });
      const sm = await colleague(a, 'STORES_MANAGER');
      const sm2 = await colleague(a, 'STORES_MANAGER');
      const smB = await colleague(b, 'STORES_MANAGER');
      // Two users, two routes, one company budget.
      await download('/imports/templates/ITEMS.xlsx', sm.token).expect(200);
      await download('/reports/STOCK_ON_HAND.xlsx', a.token).expect((r) => expect(r.status).not.toBe(429));
      await expectRefused(download('/imports/templates/ITEMS.xlsx', sm2.token));
      await expectRefused(download(`/items/${randomUUID()}/card.pdf`, sm.token));
      await expectRefused(download('/reports/STOCK_ON_HAND.pdf', a.token));
      // Company B, same address, untouched.
      await download('/imports/templates/ITEMS.xlsx', smB.token).expect(200);
      // Company A's ordinary routes are untouched too.
      await get('/me', sm2.token).expect(200);
    });
  });

  // The buckets are opt-in per route: a route that should be on one and is not would go unlimited.
  it('every tenant .pdf/.xlsx route is on export, /sync/* on sync, import upload, commit and undo on import, and nothing else', () => {
    const tagged = discoverRoutes(app)
      .filter((r) => !r.isPublic)
      .map((r) => ({ key: r.key, buckets: [...(r.meta<OptInThrottler[]>(TENANT_RATE_LIMIT_KEY) ?? [])].sort() }));
    const expected = (key: string): string[] => {
      const path = key.split(' ')[1]!;
      if (/\.(pdf|xlsx)$/.test(path)) return [EXPORT_THROTTLER];
      if (path.startsWith('/sync/')) return [SYNC_THROTTLER];
      if (key === 'POST /imports' || key === 'POST /imports/:id/commit' || key === 'POST /imports/:id/undo') return [IMPORT_THROTTLER];
      return [];
    };
    const wrong = tagged.filter((r) => JSON.stringify(r.buckets) !== JSON.stringify(expected(r.key)));
    expect(wrong).toEqual([]);
    // The inventory found the routes it is about.
    expect(tagged.filter((r) => r.buckets.length > 0).map((r) => r.key).sort()).toEqual(
      [
        'GET /billing/invoices/:id.pdf',
        'GET /imports/:id/issues.xlsx',
        'GET /imports/templates/:kind.xlsx',
        'GET /items/:itemId/card.pdf',
        'GET /items/:itemId/card.xlsx',
        'GET /reports/:id.pdf',
        'GET /reports/:id.xlsx',
        'GET /movements/:id/note.pdf',
        'GET /transfers/:id/note.pdf',
        'GET /stock-counts/:id/sheet.pdf',
        'GET /stock-counts/:id/sheet.xlsx',
        'GET /sync/reference',
        'POST /imports',
        'POST /imports/:id/commit',
        'POST /imports/:id/undo',
        'POST /sync/commands',
      ].sort(),
    );
  });
});
