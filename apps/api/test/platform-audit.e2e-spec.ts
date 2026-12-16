import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { invoiceSchema, platformAuditListSchema, platformLoginResultSchema, type PlatformAuditEntry } from '@raseed/shared';
import { PasswordService } from '../src/auth/password.service';
import { resetEnvCache } from '../src/config/env';
import { createTestApp, resetDb, resetThrottle, type TestApp } from './helpers/app';
import { pgRejection } from './helpers/pg-error';
import { codeAt, enrollAdminDirectly, platformLogin } from './helpers/platform';

const PASSWORD = 'correct horse battery';
const ADMIN_EMAIL = 'ops@raseed.test';
const ADMIN_PASSWORD = 'platform admin passphrase';
const DEVICE = 'device-platform-audit';
const UNKNOWN_EMAIL = 'typed-by-a-stranger@nowhere.test';

/**
 * M10 Task 5 (gap 12, Ruling M10-g): platform_audit_logs, the platform realm's own trail. Every sign-in (and
 * failed one) and every console action writes a row, kept indefinitely with the IP. raseed_platform may only
 * SELECT and INSERT it, a trigger refuses UPDATE and DELETE to every role, and the tenant roles cannot read it.
 */
describe('platform audit (M10 Task 5)', () => {
  let ctx: TestApp;
  let adminId: string;
  let companyId: string;
  let founder: string;
  let secret: Buffer;

  const http = () => request(ctx.app.getHttpServer());
  const bearer = (r: request.Test, token: string) => r.set('Authorization', `Bearer ${token}`);
  const login = (email = ADMIN_EMAIL, password = ADMIN_PASSWORD, requestId?: string) => {
    const r = http().post('/platform/auth/login');
    if (requestId) r.set('x-request-id', requestId);
    return r.send({ email, password });
  };
  const adminToken = async () => (await platformLogin(ctx, ADMIN_EMAIL, ADMIN_PASSWORD)).accessToken;
  const rows = (action?: string) =>
    ctx.owner.platformAuditLog.findMany({ where: action ? { action } : {}, orderBy: [{ at: 'asc' }, { id: 'asc' }] });

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    await resetThrottle(ctx);
    const admin = await ctx.owner.platformAdmin.create({
      data: { email: ADMIN_EMAIL, name: 'Ops', passwordHash: await new PasswordService().hash(ADMIN_PASSWORD) },
    });
    adminId = admin.id;
    // Enrolled already (M10 Task 7), so a sign-in writes only its own PLATFORM_SIGNED_IN row.
    secret = await enrollAdminDirectly(ctx, ADMIN_EMAIL);
    const email = 'founder@audit.test';
    const signup = await http().post('/auth/signup').send({ companyName: 'Audit Co', name: 'Founder', email, password: PASSWORD, locale: 'en' }).expect(201);
    companyId = signup.body.company.id;
    founder = (await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: DEVICE }).expect(200)).body.accessToken;
  });

  describe('sign-in', () => {
    it('a sign-in writes PLATFORM_SIGNED_IN with the admin, the ip and the request id, once the second factor passes', async () => {
      const { mfaToken } = platformLoginResultSchema.parse((await login(ADMIN_EMAIL, ADMIN_PASSWORD, randomUUID()).expect(200)).body);
      expect(await rows()).toEqual([]); // the password step alone is not a sign-in (M10 gap 7)
      const requestId = randomUUID();
      await http().post('/platform/auth/mfa/verify').set('x-request-id', requestId).send({ mfaToken, code: codeAt(ctx, secret) }).expect(200);
      const [row, ...rest] = await rows();
      expect(rest).toEqual([]);
      expect(row).toMatchObject({ action: 'PLATFORM_SIGNED_IN', platformAdminId: adminId, companyId: null, requestId });
      expect(row!.ip).toEqual(expect.any(String));
      expect(row!.ip!.length).toBeGreaterThan(0);
    });

    it('a wrong password for an existing admin writes PLATFORM_SIGN_IN_FAILED with that admin id', async () => {
      await login(ADMIN_EMAIL, 'not the passphrase').expect(401);
      const all = await rows();
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ action: 'PLATFORM_SIGN_IN_FAILED', platformAdminId: adminId, companyId: null });
      expect(all[0]!.ip).toEqual(expect.any(String));
    });

    it('an unknown email writes PLATFORM_SIGN_IN_FAILED with a null admin id, and the typed email is nowhere in the row', async () => {
      await login(UNKNOWN_EMAIL, ADMIN_PASSWORD).expect(401);
      const all = await rows();
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ action: 'PLATFORM_SIGN_IN_FAILED', platformAdminId: null });
      const serialized = JSON.stringify(all[0]);
      expect(serialized).not.toContain(UNKNOWN_EMAIL);
      expect(serialized).not.toContain('typed-by-a-stranger');
      expect(serialized).not.toContain(ADMIN_PASSWORD);
    });

    it('only the refusal that trips the per-account lock writes a row, PLATFORM_SIGN_IN_LOCKED (D-109); later 429s write none', async () => {
      const saved = process.env.AUTH_ACCOUNT_FAIL_LIMIT;
      process.env.AUTH_ACCOUNT_FAIL_LIMIT = '3';
      resetEnvCache();
      try {
        for (let i = 0; i < 3; i++) await login(ADMIN_EMAIL, 'wrong passphrase!').expect(401);
        await login(ADMIN_EMAIL, 'wrong passphrase!').expect(429);
        await login().expect(429);
      } finally {
        if (saved === undefined) delete process.env.AUTH_ACCOUNT_FAIL_LIMIT;
        else process.env.AUTH_ACCOUNT_FAIL_LIMIT = saved;
        resetEnvCache();
      }
      expect((await rows()).map((r) => r.action).sort()).toEqual([...Array(3).fill('PLATFORM_SIGN_IN_FAILED'), 'PLATFORM_SIGN_IN_LOCKED'].sort());
    });
  });

  describe('console actions', () => {
    it('each of the five actions writes its row with company_id, the admin and the request id', async () => {
      const token = await adminToken();
      const act = (r: request.Test) => bearer(r, token).set('x-request-id', randomUUID());

      // COMPANY_VIEWED
      await act(http().get(`/platform/companies/${companyId}`)).expect(200);
      // PAYMENT_RECORDED
      const inv = invoiceSchema.parse((await bearer(http().post('/billing/checkout'), founder).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);
      await act(http().post(`/platform/companies/${companyId}/payments`))
        .send({ invoiceId: inv.id, amountKes: inv.amountKes, method: 'BANK_TRANSFER', reference: 'EQ-1', paidAt: new Date().toISOString() })
        .expect(200);
      // SETUP_FEE_RECORDED
      await act(http().post(`/platform/companies/${companyId}/setup-fee`))
        .send({ withMigration: false, amountKes: 20_000, reference: 'SETUP-1', paidAt: new Date().toISOString() })
        .expect(201);
      // EXPORT_SERVED, then EXPORT_RESET
      await bearer(http().post('/billing/cancel'), founder).send({ confirm: true }).expect(200);
      // M17 (O1): paid, so the cancel is scheduled for the period end; let it take effect before the export request.
      await ctx.owner.subscription.update({ where: { companyId }, data: { cancelsAt: new Date(Date.now() - 1000) } });
      await bearer(http().post('/billing/export-request'), founder).send({}).expect(200);
      await act(http().post(`/platform/companies/${companyId}/export`)).send({}).expect(200);
      await act(http().post(`/platform/companies/${companyId}/export/reset`)).send({}).expect(200);

      const actions = (await rows()).filter((r) => r.action !== 'PLATFORM_SIGNED_IN');
      expect(actions.map((r) => r.action)).toEqual(['COMPANY_VIEWED', 'PAYMENT_RECORDED', 'SETUP_FEE_RECORDED', 'EXPORT_SERVED', 'EXPORT_RESET']);
      for (const row of actions) {
        expect(row).toMatchObject({ platformAdminId: adminId, companyId });
        expect(row.requestId).toEqual(expect.any(String));
        expect(row.ip).toEqual(expect.any(String));
      }
      expect(actions[1]!.details).toMatchObject({ invoiceId: inv.id, outcome: 'APPLIED' });
    }, 60_000);

    it('a refused action writes no row', async () => {
      const token = await adminToken();
      await bearer(http().post(`/platform/companies/${companyId}/export/reset`), token).send({}).expect(409);
      await bearer(http().get(`/platform/companies/${randomUUID()}`), token).expect(404);
      expect((await rows()).map((r) => r.action)).toEqual(['PLATFORM_SIGNED_IN']);
    });
    // Best-effort on a failed write (D-009) is pinned in src/platform/platform-directory.service.test.ts: the
    // platform client may be named only in the directory, so it cannot be broken from here.
  });

  describe('GET /platform/audit', () => {
    it('pages newest first, with a stable cursor across rows that share a timestamp', async () => {
      const token = await adminToken();
      const at = new Date('2026-01-01T10:00:00.000Z'); // before this test's own sign-in (database now())
      // Five rows in one millisecond and two later, inserted on the admin connection.
      for (let i = 0; i < 5; i++) {
        await ctx.owner.platformAuditLog.create({ data: { action: 'COMPANY_VIEWED', platformAdminId: adminId, companyId, at } });
      }
      await ctx.owner.platformAuditLog.create({ data: { action: 'EXPORT_RESET', platformAdminId: adminId, companyId, at: new Date(at.getTime() + 1_000) } });
      await ctx.owner.platformAuditLog.create({ data: { action: 'PLATFORM_SIGN_IN_FAILED', platformAdminId: null, at: new Date(at.getTime() + 2_000) } });

      const seen: PlatformAuditEntry[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const query: string = cursor ? `?limit=3&cursor=${encodeURIComponent(cursor)}` : '?limit=3';
        const page = platformAuditListSchema.parse((await bearer(http().get(`/platform/audit${query}`), token).expect(200)).body);
        seen.push(...page.items);
        cursor = page.nextCursor;
        pages++;
      } while (cursor && pages < 10);

      // 7 seeded rows plus this test's own sign-in (the newest).
      expect(seen).toHaveLength(8);
      expect(pages).toBe(3);
      expect(new Set(seen.map((r) => r.id)).size).toBe(8);
      expect(seen[0]).toMatchObject({ action: 'PLATFORM_SIGNED_IN', admin: { id: adminId, name: 'Ops' } });
      expect(seen[1]).toMatchObject({ action: 'PLATFORM_SIGN_IN_FAILED', admin: null, companyId: null, companyName: null });
      expect(seen[2]).toMatchObject({ action: 'EXPORT_RESET', companyId, companyName: 'Audit Co' });
      const times = seen.map((r) => Date.parse(r.at));
      expect([...times].sort((a, b) => b - a)).toEqual(times);
    });

    it('a company that no longer exists keeps its id with a null name', async () => {
      const token = await adminToken();
      const gone = randomUUID();
      await ctx.owner.platformAuditLog.create({ data: { action: 'COMPANY_VIEWED', platformAdminId: adminId, companyId: gone } });
      const page = platformAuditListSchema.parse((await bearer(http().get('/platform/audit'), token).expect(200)).body);
      expect(page.items.find((r) => r.companyId === gone)).toMatchObject({ companyName: null });
    });

    it('refuses a malformed cursor (422) and a limit over 100 (422)', async () => {
      const token = await adminToken();
      await bearer(http().get('/platform/audit?cursor=not-a-cursor'), token).expect(422);
      await bearer(http().get('/platform/audit?limit=101'), token).expect(422);
    });

    it('needs the platform token: none and a tenant token are 401', async () => {
      await http().get('/platform/audit').expect(401);
      await bearer(http().get('/platform/audit'), founder).expect(401);
    });
  });

  describe('grants', () => {
    let platform: PrismaClient;
    let app: PrismaClient;
    let auth: PrismaClient;
    beforeAll(() => {
      platform = new PrismaClient({ datasourceUrl: process.env.TEST_PLATFORM_DATABASE_URL });
      app = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL });
      auth = new PrismaClient({ datasourceUrl: process.env.TEST_AUTH_DATABASE_URL });
    });
    afterAll(async () => {
      await Promise.all([platform.$disconnect(), app.$disconnect(), auth.$disconnect()]);
    });

    it('raseed_platform reads and inserts, but UPDATE and DELETE fail', async () => {
      await platform.$executeRaw`INSERT INTO platform_audit_logs (id, action) VALUES (gen_random_uuid(), 'COMPANY_VIEWED')`;
      await expect(platform.$queryRaw`SELECT count(*) FROM platform_audit_logs`).resolves.toBeDefined();
      for (const sql of ['UPDATE platform_audit_logs SET action = action', 'DELETE FROM platform_audit_logs']) {
        expect((await pgRejection(platform.$executeRawUnsafe(sql))).code).toBe('42501');
      }
    });

    it('the trigger refuses UPDATE and DELETE even to the owner', async () => {
      await ctx.owner.platformAuditLog.create({ data: { action: 'COMPANY_VIEWED' } });
      for (const sql of ['UPDATE platform_audit_logs SET action = action', 'DELETE FROM platform_audit_logs']) {
        await expect(ctx.owner.$executeRawUnsafe(sql)).rejects.toThrow(/append-only/);
      }
      expect(await ctx.owner.platformAuditLog.count()).toBe(1);
    });

    it.each([
      ['raseed_app', () => app],
      ['raseed_auth', () => auth],
    ])('%s cannot SELECT or INSERT the table (42501)', async (_role, client) => {
      expect((await pgRejection(client().$queryRawUnsafe('SELECT 1 FROM platform_audit_logs LIMIT 1'))).code).toBe('42501');
      expect((await pgRejection(client().$executeRawUnsafe(`INSERT INTO platform_audit_logs (id, action) VALUES (gen_random_uuid(), 'X')`))).code).toBe('42501');
    });
  });
});
