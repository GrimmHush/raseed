import request from 'supertest';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient } from '@prisma/client';
import {
  DAY_MS,
  ERROR_CODES,
  invoiceSchema,
  PLATFORM_TOKEN_TTL_SECONDS,
  Role,
  platformCompanyDetailSchema,
  platformCompanyListSchema,
  platformCompanyPageSchema,
  platformCompanyRowSchema,
  platformLoginResultSchema,
  platformPaymentResolvedSchema,
  platformPaymentResultSchema,
  platformUnmatchedEventsSchema,
  TRIAL_DAYS,
} from '@raseed/shared';
import { BillingService } from '../src/billing/billing.service';
import { EmailRegistry } from '../src/email/email.registry';
import { FakeEmailProvider } from '../src/email/fake.provider';
import { PrismaService } from '../src/prisma/prisma.service';
import { PasswordService } from '../src/auth/password.service';
import { OffChecker } from '../src/auth/breached-password/breached-password.checker';
import { resetEnvCache } from '../src/config/env';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { createPlatformAdmin } from '../scripts/create-platform-admin';
import { createTestApp, resetDb, resetThrottle, type TestApp } from './helpers/app';
import { pgRejection } from './helpers/pg-error';
import { platformLogin } from './helpers/platform';

const PASSWORD = 'correct horse battery';
const ADMIN_EMAIL = 'ops@raseed.test';
const ADMIN_PASSWORD = 'platform admin passphrase';
const DEVICE = 'device-platform';
const T0 = new Date('2027-03-01T08:00:00.000Z');

/**
 * D-053 (Task 6): the platform-admin realm. Its own table, token secret and audience; platform routes are
 * `@Public()` to the tenant guard and carry `@PlatformAuth()`. Every tenant write a platform action causes runs
 * through `runInTenant` in a system context (Ruling P-7) and audits `actorId` null with `after.platformAdminId`.
 */
describe('platform admin (D-053)', () => {
  let ctx: TestApp;
  let passwords: PasswordService;
  let adminId: string;
  let companyId: string;
  let founder: string;

  const http = () => request(ctx.app.getHttpServer());
  const bearer = (r: request.Test, token: string) => r.set('Authorization', `Bearer ${token}`);

  const login = (email = ADMIN_EMAIL, password = ADMIN_PASSWORD) => http().post('/platform/auth/login').send({ email, password });
  const adminToken = async () => (await platformLogin(ctx, ADMIN_EMAIL, ADMIN_PASSWORD)).accessToken;
  /** The receipts the fake email provider sent (C20, D-125): to whom, with which subject. */
  const receipts = () => {
    const fake = ctx.app.get(EmailRegistry).provider();
    if (!(fake instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
    return fake.sent.filter((m) => m.subject.startsWith('Payment received')).map((m) => ({ to: m.to, subject: m.subject }));
  };

  const signup = async (companyName: string, email: string) => {
    const res = await http().post('/auth/signup').send({ companyName, name: 'Founder', email, password: PASSWORD, locale: 'en' }).expect(201);
    const tok = await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: DEVICE }).expect(200);
    return { companyId: res.body.company.id as string, token: tok.body.accessToken as string };
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    passwords = new PasswordService();
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    await resetThrottle(ctx);
    ctx.clock.set(T0);
    const admin = await ctx.owner.platformAdmin.create({
      data: { email: ADMIN_EMAIL, name: 'Ops', passwordHash: await passwords.hash(ADMIN_PASSWORD) },
    });
    adminId = admin.id;
    ({ companyId, token: founder } = await signup('Platform Co', 'founder@platform.test'));
    const fake = ctx.app.get(EmailRegistry).provider();
    if (fake instanceof FakeEmailProvider) fake.sent.length = 0;
  });

  describe('login', () => {
    it('the password step answers with a five-minute MFA token, never a full token, and no cookie (M10 gap 7)', async () => {
      const res = await login().expect(200);
      expect(res.headers['set-cookie']).toBeUndefined();
      const body = platformLoginResultSchema.parse(res.body);
      expect(body.status).toBe('MFA_ENROLL_REQUIRED');
      expect(res.body).not.toHaveProperty('accessToken');
      const claims = new JwtService().decode(body.mfaToken) as Record<string, unknown>;
      expect(claims).toMatchObject({ sub: adminId, aud: 'raseed-platform-mfa', sv: 0, stage: 'enroll' });
      expect((claims.exp as number) - (claims.iat as number)).toBe(300);
    });

    it('after the second factor: a one-hour platform token with aud raseed-platform', async () => {
      const body = await platformLogin(ctx, ADMIN_EMAIL, ADMIN_PASSWORD);
      expect(body.admin).toEqual({ id: adminId, email: ADMIN_EMAIL, name: 'Ops' });
      expect(body.expiresIn).toBe(PLATFORM_TOKEN_TTL_SECONDS);
      const claims = new JwtService().decode(body.accessToken) as Record<string, unknown>;
      // sv 1: completing the enrolment bumped sessionVersion.
      expect(claims).toMatchObject({ sub: adminId, aud: 'raseed-platform', sv: 1 });
      expect((claims.exp as number) - (claims.iat as number)).toBe(3_600);
      // Not signed with the tenant secret.
      expect(() => new JwtService().verify(body.accessToken, { secret: process.env.JWT_ACCESS_SECRET! })).toThrow();
      expect(() => new JwtService().verify(body.accessToken, { secret: process.env.PLATFORM_JWT_SECRET!, audience: 'raseed-platform' })).not.toThrow();
    });

    it('a wrong password, an unknown email and a tenant user are 401 INVALID_CREDENTIALS', async () => {
      for (const [email, password] of [
        [ADMIN_EMAIL, 'not the passphrase'],
        ['nobody@raseed.test', ADMIN_PASSWORD],
        ['founder@platform.test', PASSWORD],
      ] as const) {
        const res = await login(email, password).expect(401);
        expect(res.body.code).toBe(ERROR_CODES.INVALID_CREDENTIALS);
      }
    });

    it('an inactive admin cannot sign in (401 ACCOUNT_INACTIVE, after the password)', async () => {
      await ctx.owner.platformAdmin.update({ where: { id: adminId }, data: { active: false } });
      expect((await login().expect(401)).body.code).toBe(ERROR_CODES.ACCOUNT_INACTIVE);
      expect((await login(ADMIN_EMAIL, 'wrong passphrase!').expect(401)).body.code).toBe(ERROR_CODES.INVALID_CREDENTIALS);
    });

    it('validates the body (422)', async () => {
      await http().post('/platform/auth/login').send({ email: 'not-an-email', password: 'x' }).expect(422);
    });

    it('is rate-limited like tenant login: the request past AUTH_LOGIN_RATE_LIMIT is 429 RATE_LIMITED', async () => {
      const saved = process.env.AUTH_LOGIN_RATE_LIMIT;
      process.env.AUTH_LOGIN_RATE_LIMIT = '3';
      resetEnvCache();
      try {
        for (let i = 0; i < 3; i++) await login(ADMIN_EMAIL, 'wrong passphrase!').expect(401);
        const refused = await login().expect(429);
        expect(refused.body.code).toBe(ERROR_CODES.RATE_LIMITED);
      } finally {
        process.env.AUTH_LOGIN_RATE_LIMIT = saved;
        resetEnvCache();
        await resetThrottle(ctx);
      }
    });
  });

  describe('cross-realm tokens (Review Focus 6)', () => {
    it('a platform token on GET /me is 401', async () => {
      const token = await adminToken();
      expect((await bearer(http().get('/me'), token).expect(401)).body.code).toBe(ERROR_CODES.UNAUTHENTICATED);
    });

    it('a tenant MANAGEMENT token on GET /platform/companies is 401', async () => {
      await bearer(http().get('/me'), founder).expect(200);
      expect((await bearer(http().get('/platform/companies'), founder).expect(401)).body.code).toBe(ERROR_CODES.UNAUTHENTICATED);
    });

    it('no token, a token for the wrong audience, and a token signed with the tenant secret are 401', async () => {
      await http().get('/platform/companies').expect(401);
      const jwt = new JwtService();
      const claims = { sub: adminId, sv: 0 };
      const wrongAud = jwt.sign(claims, { secret: process.env.PLATFORM_JWT_SECRET!, audience: 'raseed', expiresIn: 60 });
      const tenantSecret = jwt.sign(claims, { secret: process.env.JWT_ACCESS_SECRET!, audience: 'raseed-platform', expiresIn: 60 });
      await bearer(http().get('/platform/companies'), wrongAud).expect(401);
      await bearer(http().get('/platform/companies'), tenantSecret).expect(401);
    });

    it('the platform database client cannot read movements (permission denied)', async () => {
      const platform = new PrismaClient({ datasourceUrl: process.env.TEST_PLATFORM_DATABASE_URL });
      try {
        const { code } = await pgRejection(platform.$queryRawUnsafe('SELECT count(*) FROM movements'));
        expect(code).toBe('42501');
      } finally {
        await platform.$disconnect();
      }
    });

    it('a token is refused once the admin is deactivated or its sessionVersion moves', async () => {
      const token = await adminToken();
      await bearer(http().get('/platform/companies'), token).expect(200);
      await ctx.owner.platformAdmin.update({ where: { id: adminId }, data: { sessionVersion: { increment: 1 } } });
      await bearer(http().get('/platform/companies'), token).expect(401);
      const fresh = await adminToken();
      await bearer(http().get('/platform/companies'), fresh).expect(200);
      await ctx.owner.platformAdmin.update({ where: { id: adminId }, data: { active: false } });
      await bearer(http().get('/platform/companies'), fresh).expect(401);
    });
  });

  describe('companies', () => {
    it('lists every company with its RESOLVED status: a stale TRIALING row past its trial shows READ_ONLY, and is not written', async () => {
      const other = await signup('Other Co', 'founder@other.test');
      ctx.clock.advance(TRIAL_DAYS * DAY_MS + 1);
      const token = await adminToken();
      const res = await bearer(http().get('/platform/companies'), token).expect(200);
      const { companies } = platformCompanyListSchema.parse(res.body);
      expect(companies.map((c) => c.id).sort()).toEqual([companyId, other.companyId].sort());
      const row = companies.find((c) => c.id === companyId)!;
      expect(row).toMatchObject({ name: 'Platform Co', status: 'READ_ONLY', planId: 'BASIC', interval: 'MONTHLY', openInvoiceTotalKes: 0, exportUsed: false, exportRequestedAt: null });
      expect(row.trialEndsAt).not.toBeNull();
      // The listing resolves; it never writes the row through (that is the tenant request's job, D-048).
      expect((await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } })).status).toBe('TRIALING');
      expect(await ctx.owner.auditLog.count({ where: { action: 'SUBSCRIPTION_STATUS_CHANGED' } })).toBe(0);
    });

    describe('opt-in pages (M15 Task 13, C12, D-129)', () => {
      /** 119 companies sharing one createdAt (with the signup's, 120), so only the id tie-break orders them. */
      const seed = async (n: number) => {
        const data = Array.from({ length: n }, (_, i) => ({ id: randomUUID(), name: `Seeded ${i}`, createdAt: new Date('2026-11-01T08:00:00.000Z') }));
        await ctx.owner.company.createMany({ data });
        return data.map((c) => c.id);
      };
      const list = (token: string, query = '') => bearer(http().get(`/platform/companies${query}`), token);

      it('pages through 120 companies in 3 pages with no gap or repeat', async () => {
        const ids = [...(await seed(119)), companyId];
        const token = await adminToken();
        const seen: string[] = [];
        const sizes: number[] = [];
        let cursor: string | null = null;
        do {
          const query: string = `?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
          const page = platformCompanyPageSchema.parse((await list(token, query).expect(200)).body);
          sizes.push(page.companies.length);
          seen.push(...page.companies.map((c) => c.id));
          cursor = page.nextCursor;
        } while (cursor !== null);

        expect(sizes).toEqual([50, 50, 20]);
        expect(new Set(seen).size).toBe(120);
        expect([...seen].sort()).toEqual([...ids].sort());
        // Newest first (the signup is newer than the seeded day), the same order as the unpaged list.
        expect(seen[0]).toBe(companyId);
        const all = platformCompanyListSchema.parse((await list(token).expect(200)).body);
        expect(seen).toEqual(all.companies.map((c) => c.id));
      });

      it('a page carries each company\'s open invoice total; a cursor alone pages at 50', async () => {
        await seed(60);
        const inv = invoiceSchema.parse((await bearer(http().post('/billing/checkout'), founder).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);
        const token = await adminToken();
        const first = platformCompanyPageSchema.parse((await list(token, '?limit=1').expect(200)).body);
        expect(first.companies).toHaveLength(1);
        expect(first.companies[0]).toMatchObject({ id: companyId, openInvoiceTotalKes: inv.amountKes });
        const rest = platformCompanyPageSchema.parse((await list(token, `?cursor=${encodeURIComponent(first.nextCursor!)}`).expect(200)).body);
        expect(rest.companies).toHaveLength(50);
        expect(rest.companies.map((c) => c.id)).not.toContain(companyId);
        expect(rest.nextCursor).not.toBeNull();
      });

      it('limit 101 is 422', async () => {
        const token = await adminToken();
        const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
        // Fix round 1 (I1): the last two are well formed, but past what Prisma or Postgres accepts (a 500 before).
        const forged = [b64(['x', 'y']), b64([3_000_000_000]), b64(['+275760-09-13T00:00:00.000Z', randomUUID()])];
        for (const query of ['limit=101', 'limit=0', 'limit=abc', 'cursor=not-a-cursor', ...forged.map((c) => `cursor=${c}`)]) {
          const res = await list(token, `?${query}`).expect(422);
          expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
        }
      });

      it('no limit or cursor gives today\'s shape', async () => {
        const token = await adminToken();
        const res = await list(token, '?unrelated=1').expect(200);
        expect(Object.keys(res.body)).toEqual(['companies']);
        expect(platformCompanyListSchema.parse(res.body).companies.map((c) => c.id)).toEqual([companyId]);
      });
    });

    it('shows the open invoice total', async () => {
      const inv = invoiceSchema.parse((await bearer(http().post('/billing/checkout'), founder).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);
      const token = await adminToken();
      const { companies } = platformCompanyListSchema.parse((await bearer(http().get('/platform/companies'), token).expect(200)).body);
      expect(companies.find((c) => c.id === companyId)!.openInvoiceTotalKes).toBe(inv.amountKes);
    });

    it('M17-q: a scheduled cancel shows its date ("Cancels on") in the list and the detail, while the status stays ACTIVE', async () => {
      const periodEndsAt = new Date(ctx.clock.now().getTime() + 20 * DAY_MS);
      await ctx.owner.subscription.update({ where: { companyId }, data: { status: 'ACTIVE', periodEndsAt, trialEndsAt: null } });
      await bearer(http().post('/billing/cancel'), founder).send({ confirm: true }).expect(200);
      const token = await adminToken();
      const { companies } = platformCompanyListSchema.parse((await bearer(http().get('/platform/companies'), token).expect(200)).body);
      expect(companies.find((c) => c.id === companyId)).toMatchObject({ status: 'ACTIVE', cancelsAt: periodEndsAt.toISOString() });
      const detail = platformCompanyDetailSchema.parse((await bearer(http().get(`/platform/companies/${companyId}`), token).expect(200)).body);
      expect(detail.company).toMatchObject({ status: 'ACTIVE', cancelsAt: periodEndsAt.toISOString() });
    });

    it('detail: invoices, payments, the company webhook events, and project, user and seat counts', async () => {
      const project = await ctx.owner.project.create({ data: { companyId, name: 'Site A', extraSeats: 2 } });
      await ctx.owner.project.create({ data: { companyId, name: 'Old site', status: 'ARCHIVED' } });
      const inv = invoiceSchema.parse((await bearer(http().post('/billing/checkout'), founder).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);
      await ctx.owner.paymentAttempt.create({ data: { companyId, invoiceId: inv.id, provider: 'fake', providerRef: 'ref-detail' } });
      await ctx.owner.paymentEvent.create({ data: { provider: 'fake', eventId: 'evt-company', reference: 'ref-detail', outcome: 'UNAPPLIED' } });
      await ctx.owner.paymentEvent.create({ data: { provider: 'fake', eventId: 'evt-stray', reference: 'ref-nobody', outcome: 'UNMATCHED' } });
      const token = await adminToken();
      const res = await bearer(http().get(`/platform/companies/${companyId}`), token).expect(200);
      const detail = platformCompanyDetailSchema.parse(res.body);
      expect(detail.company.id).toBe(companyId);
      expect(detail.invoices.map((i) => i.id)).toEqual([inv.id]);
      expect(detail.payments).toEqual([]);
      expect(detail.paymentEvents.map((e) => e.eventId)).toEqual(['evt-company']);
      const plan = await ctx.owner.plan.findUniqueOrThrow({ where: { id: 'BASIC' } });
      expect(detail.counts).toEqual({ projects: 2, activeProjects: 1, users: 1, activeUsers: 1, seatCapacity: plan.seatsPerProject + project.extraSeats });
    });

    it('detail of an unknown company is 404', async () => {
      const token = await adminToken();
      expect((await bearer(http().get(`/platform/companies/${randomUUID()}`), token).expect(404)).body.code).toBe(ERROR_CODES.NOT_FOUND);
      await bearer(http().get('/platform/companies/not-a-uuid'), token).expect(422);
    });

    it('unmatched webhook events have no company: they are a platform-wide list', async () => {
      await ctx.owner.paymentEvent.create({ data: { provider: 'fake', eventId: 'evt-stray', reference: 'ref-nobody', outcome: 'UNMATCHED' } });
      await ctx.owner.paymentEvent.create({ data: { provider: 'fake', eventId: 'evt-ok', reference: 'ref-x', outcome: 'APPLIED' } });
      const token = await adminToken();
      const { events } = platformUnmatchedEventsSchema.parse((await bearer(http().get('/platform/payment-events/unmatched'), token).expect(200)).body);
      expect(events.map((e) => e.eventId)).toEqual(['evt-stray']);
    });
  });

  describe('company country (M15, C18, D-123)', () => {
    const setCountry = (token: string, country: unknown, id = companyId) => bearer(http().put(`/platform/companies/${id}/country`), token).send({ country });

    it('the platform admin sets and clears country, audited', async () => {
      const token = await adminToken();
      // Signup in Africa/Nairobi set KE.
      const listed = platformCompanyListSchema.parse((await bearer(http().get('/platform/companies'), token).expect(200)).body);
      expect(listed.companies.find((c) => c.id === companyId)!.country).toBe('KE');

      const set = platformCompanyRowSchema.parse((await setCountry(token, 'eg').expect(200)).body);
      expect(set).toMatchObject({ id: companyId, country: 'EG' });
      expect((await ctx.owner.company.findUniqueOrThrow({ where: { id: companyId } })).country).toBe('EG');
      // The tenant sees it at once: M-Pesa is gone from its pay form.
      expect((await bearer(http().get('/billing/summary'), founder).expect(200)).body.paymentMethods).toEqual(['CARD']);

      expect((await setCountry(token, null).expect(200)).body.country).toBeNull();
      expect((await ctx.owner.company.findUniqueOrThrow({ where: { id: companyId } })).country).toBeNull();
      expect((await bearer(http().get('/billing/summary'), founder).expect(200)).body.paymentMethods).toEqual(['MPESA', 'CARD']);

      const trail = await ctx.owner.platformAuditLog.findMany({ where: { action: 'PLATFORM_COMPANY_COUNTRY_SET' }, orderBy: { at: 'asc' } });
      expect(trail.map((r) => [r.platformAdminId, r.companyId, r.details])).toEqual([
        [adminId, companyId, { from: 'KE', to: 'EG' }],
        [adminId, companyId, { from: 'EG', to: null }],
      ]);
    });

    it('refuses a bad body (422) and an unknown company (404), writing nothing; a tenant token is 401', async () => {
      const token = await adminToken();
      for (const country of ['KEN', 'K', '12', undefined]) await setCountry(token, country).expect(422);
      await bearer(http().put(`/platform/companies/${companyId}/country`), token).send({ country: 'KE', extra: 1 }).expect(422);
      await setCountry(token, 'KE', randomUUID()).expect(404);
      await setCountry(founder, 'EG').expect(401);
      expect((await ctx.owner.company.findUniqueOrThrow({ where: { id: companyId } })).country).toBe('KE');
      expect(await ctx.owner.platformAuditLog.count({ where: { action: 'PLATFORM_COMPANY_COUNTRY_SET' } })).toBe(0);
    });
  });

  describe('manual payments', () => {
    const checkout = async () =>
      invoiceSchema.parse((await bearer(http().post('/billing/checkout'), founder).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);

    it('a bank transfer pays the invoice: ACTIVE, with a tenant audit row whose actorId is null and after.platformAdminId is set', async () => {
      const inv = await checkout();
      ctx.clock.advance(TRIAL_DAYS * DAY_MS + 1); // READ_ONLY: a manual payment is how such a company comes back
      const token = await adminToken();
      const res = await bearer(http().post(`/platform/companies/${companyId}/payments`), token)
        .send({ invoiceId: inv.id, amountKes: inv.amountKes, method: 'BANK_TRANSFER', reference: 'EQUITY-0001', paidAt: T0.toISOString(), note: 'Received at Equity' })
        .expect(200);
      expect(platformPaymentResultSchema.parse(res.body)).toMatchObject({ outcome: 'APPLIED', invoiceId: inv.id });
      const sub = await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } });
      expect(sub.status).toBe('ACTIVE');
      expect((await ctx.owner.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe('PAID');
      const payment = await ctx.owner.payment.findFirstOrThrow({ where: { companyId } });
      expect(payment).toMatchObject({ platformAdminId: adminId, recordedById: null, method: 'BANK_TRANSFER', providerRef: 'EQUITY-0001', note: 'Received at Equity', provider: null });
      const recorded = await ctx.owner.auditLog.findFirstOrThrow({ where: { companyId, action: 'PAYMENT_RECORDED' } });
      expect(recorded.actorId).toBeNull();
      expect(recorded.after).toMatchObject({ platformAdminId: adminId, invoiceId: inv.id });
      const paid = await ctx.owner.auditLog.findFirstOrThrow({ where: { companyId, action: 'INVOICE_PAID' } });
      expect(paid.actorId).toBeNull();
      expect(paid.requestId).not.toBeNull();
      // C20 (D-125): the receipt went to the company's MANAGEMENT user after the commit, once.
      expect(receipts()).toEqual([{ to: 'founder@platform.test', subject: `Payment received for INV-${String(inv.number).padStart(6, '0')}` }]);
    });

    it('the receipt is sent after the platform trail is written, for a manual payment and a setup fee (T9 minor, D-125)', async () => {
      const inv = await checkout();
      const token = await adminToken();
      const fake = ctx.app.get(EmailRegistry).provider() as FakeEmailProvider;
      const send = fake.send.bind(fake);
      // At each receipt's send: the platform trail actions already written for this company.
      const seen: string[][] = [];
      jest.spyOn(fake, 'send').mockImplementation(async (msg) => {
        const rows = await ctx.owner.platformAuditLog.findMany({ where: { companyId }, orderBy: { at: 'asc' }, select: { action: true } });
        seen.push(rows.map((r) => r.action));
        return send(msg);
      });
      await bearer(http().post(`/platform/companies/${companyId}/payments`), token)
        .send({ invoiceId: inv.id, amountKes: inv.amountKes, method: 'BANK_TRANSFER', reference: 'EQUITY-ORDER', paidAt: T0.toISOString() })
        .expect(200);
      await bearer(http().post(`/platform/companies/${companyId}/setup-fee`), token)
        .send({ withMigration: false, amountKes: 20_000, reference: 'EQUITY-ORDER-FEE', paidAt: T0.toISOString() })
        .expect(201);
      jest.restoreAllMocks();
      expect(seen).toEqual([['PAYMENT_RECORDED'], ['PAYMENT_RECORDED', 'SETUP_FEE_RECORDED']]);
      expect(receipts()).toHaveLength(2);
    });

    it('records the platform admin on every effect audit of a manual payment, and reads "Platform admin" in the audit log; a tenant-side payment reads "System"', async () => {
      const token = await adminToken();
      const manual = (inv: { id: string; amountKes: number }, amountKes: number, reference: string) =>
        bearer(http().post(`/platform/companies/${companyId}/payments`), token)
          .send({ invoiceId: inv.id, amountKes, method: 'BANK_TRANSFER', reference, paidAt: T0.toISOString() })
          .expect(200);
      const auth = (r: request.Test) => bearer(r, founder);

      // SUBSCRIPTION: INVOICE_PAID + SUBSCRIPTION_RENEWED.
      const first = await checkout();
      expect(platformPaymentResultSchema.parse((await manual(first, first.amountKes, 'R-1')).body).outcome).toBe('APPLIED');
      // UPGRADE: SUBSCRIPTION_PLAN_CHANGED.
      const up = invoiceSchema.parse((await auth(http().post('/billing/upgrade')).send({ planId: 'PROFESSIONAL' }).expect(201)).body);
      expect(platformPaymentResultSchema.parse((await manual(up, up.amountKes, 'R-2')).body).outcome).toBe('APPLIED');
      // EXTRA_SEAT: EXTRA_SEATS_PURCHASED.
      const project = await ctx.owner.project.create({ data: { companyId, name: 'Site A' } });
      const seat = invoiceSchema.parse((await auth(http().post('/billing/extra-seats')).send({ projectId: project.id, qty: 1 }).expect(201)).body);
      expect(platformPaymentResultSchema.parse((await manual(seat, seat.amountKes, 'R-3')).body).outcome).toBe('APPLIED');
      // Short: PAYMENT_UNAPPLIED.
      const short = invoiceSchema.parse((await auth(http().post('/billing/upgrade')).send({ planId: 'ENTERPRISE' }).expect(201)).body);
      expect(platformPaymentResultSchema.parse((await manual(short, short.amountKes - 1, 'R-4')).body).outcome).toBe('UNAPPLIED');

      const effectActions = ['PAYMENT_RECORDED', 'PAYMENT_UNAPPLIED', 'INVOICE_PAID', 'SUBSCRIPTION_RENEWED', 'SUBSCRIPTION_PLAN_CHANGED', 'EXTRA_SEATS_PURCHASED'];
      const effects = () => ctx.owner.auditLog.findMany({ where: { companyId, action: { in: effectActions } }, orderBy: { at: 'asc' } });
      const admin = await effects();
      expect(new Set(admin.map((r) => r.action))).toEqual(new Set(effectActions));
      for (const row of admin) {
        expect(row.actorId).toBeNull();
        expect(row.after).toMatchObject({ platformAdminId: adminId });
      }

      // The same payment through the tenant path (what a webhook does) carries no admin: it reads "System".
      const tenantPaid = await ctx.app.get(PrismaService).runInTenant(
        { companyId, userId: null, role: Role.MANAGEMENT, homeProjectId: null },
        () => ctx.app.get(BillingService).applyPayment(short.id, { amountKes: short.amountKes, method: 'MPESA', paidAt: T0 }),
      );
      expect(tenantPaid.outcome).toBe('APPLIED');
      const added = (await effects()).slice(admin.length);
      expect(added.map((r) => r.action).sort()).toEqual(['INVOICE_PAID', 'PAYMENT_RECORDED', 'SUBSCRIPTION_PLAN_CHANGED']);
      for (const row of added) expect(row.after).not.toHaveProperty('platformAdminId');

      const labels: Record<string, string> = {
        PAYMENT_RECORDED: 'Payment recorded',
        PAYMENT_UNAPPLIED: 'Payment not applied',
        INVOICE_PAID: 'Invoice paid',
        SUBSCRIPTION_RENEWED: 'Subscription renewed',
        SUBSCRIPTION_PLAN_CHANGED: 'Plan changed',
        EXTRA_SEATS_PURCHASED: 'Extra seats purchased',
      };
      const rep = await bearer(http().get('/reports/AUDIT_LOG?from=2000-01-01&to=2099-12-31'), founder).expect(200);
      const rows = rep.body.rows as Array<{ action: string; actor: string; entityId: string }>;
      // Rows of one action can share an entity (the subscription), so compare the actors as a sorted list per key.
      const key = (action: string, entityId: string) => `${action}|${entityId}`;
      const reported = new Map<string, string[]>();
      for (const r of rows) reported.set(key(r.action, r.entityId), [...(reported.get(key(r.action, r.entityId)) ?? []), r.actor].sort());
      const expected = new Map<string, string[]>();
      for (const [list, actor] of [[admin, 'Platform admin'], [added, 'System']] as const) {
        for (const r of list) expected.set(key(labels[r.action]!, r.entityId!), [...(expected.get(key(labels[r.action]!, r.entityId!)) ?? []), actor].sort());
      }
      for (const [k, actors] of expected) expect({ k, actors: reported.get(k) }).toEqual({ k, actors });
    });

    it('a short payment is recorded unapplied (200 UNAPPLIED SHORT_PAYMENT) and changes nothing', async () => {
      const inv = await checkout();
      const token = await adminToken();
      const res = await bearer(http().post(`/platform/companies/${companyId}/payments`), token)
        .send({ invoiceId: inv.id, amountKes: inv.amountKes - 1, method: 'OTHER', reference: 'CASH-1', paidAt: T0.toISOString() })
        .expect(200);
      expect(platformPaymentResultSchema.parse(res.body)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'SHORT_PAYMENT' });
      expect((await ctx.owner.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe('OPEN');
      const detail = platformCompanyDetailSchema.parse((await bearer(http().get(`/platform/companies/${companyId}`), token).expect(200)).body);
      expect(detail.payments).toHaveLength(1);
      expect(detail.payments[0]).toMatchObject({ applied: false, unappliedReason: 'SHORT_PAYMENT', platformAdminId: adminId, refundedKes: 0 });
      // Unapplied: no receipt (D-125).
      expect(receipts()).toEqual([]);
      // M17c (C8): the refunds recorded against a payment (billing:refund) show as its refunded total.
      const paymentId = detail.payments[0]!.id;
      for (const amountKes of [100, 250]) {
        await ctx.owner.paymentRefund.create({ data: { companyId, paymentId, amountKes, reason: 'WRONG_PLAN', endAccess: 'NONE', recordedBy: 'cli:test' } });
      }
      const refunded = platformCompanyDetailSchema.parse((await bearer(http().get(`/platform/companies/${companyId}`), token).expect(200)).body);
      expect(refunded.payments[0]).toMatchObject({ id: paymentId, refundedKes: 350 });
    });

    it("another company's invoice is 404 and records nothing; an unknown company is 404; a card method is 422", async () => {
      const other = await signup('Other Co', 'founder@other.test');
      const theirs = invoiceSchema.parse((await bearer(http().post('/billing/checkout'), other.token).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);
      const token = await adminToken();
      const body = { invoiceId: theirs.id, amountKes: theirs.amountKes, method: 'BANK_TRANSFER', reference: 'X-1', paidAt: T0.toISOString() };
      await bearer(http().post(`/platform/companies/${companyId}/payments`), token).send(body).expect(404);
      await bearer(http().post(`/platform/companies/${randomUUID()}/payments`), token).send(body).expect(404);
      await bearer(http().post(`/platform/companies/${companyId}/payments`), token).send({ ...body, method: 'CARD' }).expect(422);
      expect(await ctx.owner.payment.count()).toBe(0);
    });

    it('refuses a paidAt more than 5 minutes in the future: 422 VALIDATION_FAILED on paidAt, nothing recorded', async () => {
      const inv = await checkout();
      const token = await adminToken();
      const body = { invoiceId: inv.id, amountKes: inv.amountKes, method: 'BANK_TRANSFER', reference: 'FUTURE-1' };
      const res = await bearer(http().post(`/platform/companies/${companyId}/payments`), token)
        .send({ ...body, paidAt: new Date(T0.getTime() + 5 * 60_000 + 1_000).toISOString() })
        .expect(422);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.VALIDATION_FAILED, details: { fields: [{ path: 'paidAt', code: 'custom' }] } });
      expect(await ctx.owner.payment.count()).toBe(0);
      // Within the 5-minute allowance (a clock a little ahead of the server's) it is accepted.
      await bearer(http().post(`/platform/companies/${companyId}/payments`), token)
        .send({ ...body, paidAt: new Date(T0.getTime() + 4 * 60_000).toISOString() })
        .expect(200);
    });

    it('is not reachable with a tenant token (401)', async () => {
      const inv = await checkout();
      await bearer(http().post(`/platform/companies/${companyId}/payments`), founder)
        .send({ invoiceId: inv.id, amountKes: inv.amountKes, method: 'BANK_TRANSFER', reference: 'X-1', paidAt: T0.toISOString() })
        .expect(401);
      expect(await ctx.owner.payment.count()).toBe(0);
    });
  });

  describe('resolving an unapplied payment (M16, M15 ruling 36)', () => {
    const resolve = (token: string, paymentId: string, body: unknown) => bearer(http().post(`/platform/payments/${paymentId}/resolve`), token).send(body as object);
    const markers = () => ctx.owner.platformAuditLog.findMany({ where: { action: 'PAYMENT_UNAPPLIED_RESOLVED' }, orderBy: { at: 'asc' } });
    /** A short manual payment: 200 UNAPPLIED, its PAYMENT_UNAPPLIED tenant audit row written with it. */
    const unappliedPayment = async (token: string) => {
      const inv = invoiceSchema.parse((await bearer(http().post('/billing/checkout'), founder).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);
      const res = await bearer(http().post(`/platform/companies/${companyId}/payments`), token)
        .send({ invoiceId: inv.id, amountKes: inv.amountKes - 1, method: 'OTHER', reference: 'SHORT-1', paidAt: T0.toISOString() })
        .expect(200);
      return { invoiceId: inv.id, paymentId: platformPaymentResultSchema.parse(res.body).paymentId };
    };

    it('marks it resolved with a platform audit row carrying the note; the detail shows it; the payment row is untouched', async () => {
      const token = await adminToken();
      const { invoiceId, paymentId } = await unappliedPayment(token);
      const before = await ctx.owner.payment.findUniqueOrThrow({ where: { id: paymentId } });

      const undone = platformCompanyDetailSchema.parse((await bearer(http().get(`/platform/companies/${companyId}`), token).expect(200)).body);
      expect(undone.payments[0]).toMatchObject({ id: paymentId, applied: false, resolvedAt: null, resolvedNote: null });

      const res = await resolve(token, paymentId, { note: '  Refunded by bank transfer  ' }).expect(200);
      const rows = await markers();
      expect(rows.map((r) => [r.platformAdminId, r.companyId, r.details])).toEqual([[adminId, companyId, { paymentId, invoiceId, note: 'Refunded by bank transfer' }]]);
      const resolvedAt = rows[0]!.at.toISOString();
      expect(platformPaymentResolvedSchema.parse(res.body)).toEqual({ paymentId, companyId, resolvedAt });
      expect(await ctx.owner.payment.findUniqueOrThrow({ where: { id: paymentId } })).toEqual(before);

      const detail = platformCompanyDetailSchema.parse((await bearer(http().get(`/platform/companies/${companyId}`), token).expect(200)).body);
      expect(detail.payments[0]).toMatchObject({ id: paymentId, applied: false, resolvedAt, resolvedNote: 'Refunded by bank transfer' });
    });

    it('a second resolve is 409 PAYMENT_ALREADY_RESOLVED and writes nothing; two at once give one 200 and one 409', async () => {
      const token = await adminToken();
      const { paymentId } = await unappliedPayment(token);
      await resolve(token, paymentId, { note: 'first' }).expect(200);
      const again = await resolve(token, paymentId, { note: 'second' }).expect(409);
      expect(again.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.PAYMENT_ALREADY_RESOLVED, details: { paymentId } });
      expect(await markers()).toHaveLength(1);

      // The race, forced: each resolve, once it has read "not yet resolved", waits (up to 1 s) for the other to read too.
      // Without the advisory lock both read nothing and both insert ([200, 200]); with it the second cannot read until
      // the first has written its marker and committed.
      const second = await unappliedPayment(token);
      const directory = ctx.app.get(PlatformDirectoryService);
      const read = directory.listUnappliedResolutions.bind(directory);
      let arrived = 0;
      let wake!: () => void;
      const both = new Promise<void>((resolve) => (wake = resolve));
      const spy = jest.spyOn(directory, 'listUnappliedResolutions').mockImplementation(async (...args) => {
        const found = await read(...args);
        if (++arrived === 2) wake();
        await Promise.race([both, new Promise((resolve) => setTimeout(resolve, 1_000))]);
        return found;
      });
      let statuses: number[];
      try {
        statuses = (await Promise.all([resolve(token, second.paymentId, { note: 'a' }), resolve(token, second.paymentId, { note: 'b' })])).map((r) => r.status);
      } finally {
        spy.mockRestore();
      }
      expect(arrived).toBe(2);
      expect(statuses.sort()).toEqual([200, 409]);
      expect((await markers()).filter((r) => (r.details as { paymentId?: string }).paymentId === second.paymentId)).toHaveLength(1);
    });

    it('refuses a tenant token (401), a bad note (422), an unknown payment (404) and an applied payment (404), writing nothing', async () => {
      const token = await adminToken();
      const { paymentId } = await unappliedPayment(token);
      await resolve(founder, paymentId, { note: 'tenant' }).expect(401);
      for (const body of [{}, { note: '' }, { note: '   ' }, { note: 'x'.repeat(501) }, { note: 'ok', extra: 1 }]) await resolve(token, paymentId, body).expect(422);
      await resolve(token, 'not-a-uuid', { note: 'x' }).expect(422);
      expect((await resolve(token, randomUUID(), { note: 'x' }).expect(404)).body.details).toEqual({ entity: 'payment' });

      const inv = invoiceSchema.parse((await bearer(http().post('/billing/checkout'), founder).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);
      const applied = platformPaymentResultSchema.parse(
        (
          await bearer(http().post(`/platform/companies/${companyId}/payments`), token)
            .send({ invoiceId: inv.id, amountKes: inv.amountKes, method: 'BANK_TRANSFER', reference: 'FULL-1', paidAt: T0.toISOString() })
            .expect(200)
        ).body,
      );
      expect(applied.outcome).toBe('APPLIED');
      await resolve(token, applied.paymentId, { note: 'x' }).expect(404);
      await resolve(token, paymentId, { note: 'x'.repeat(500) }).expect(200);
      expect(await markers()).toHaveLength(1);
    });
  });

  describe('setup fee', () => {
    it('creates a PAID SETUP_FEE invoice with its payment, audited with the platform admin, and leaves open quotes alone', async () => {
      const quote = invoiceSchema.parse((await bearer(http().post('/billing/checkout'), founder).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);
      const token = await adminToken();
      const res = await bearer(http().post(`/platform/companies/${companyId}/setup-fee`), token)
        .send({ withMigration: true, amountKes: 30_000, reference: 'EQUITY-SETUP', paidAt: T0.toISOString() })
        .expect(201);
      const invoice = invoiceSchema.parse(res.body);
      expect(invoice).toMatchObject({ kind: 'SETUP_FEE', status: 'PAID', amountKes: 30_000 });
      expect(invoice.effect).toMatchObject({ withMigration: true });
      const payment = await ctx.owner.payment.findFirstOrThrow({ where: { companyId, invoiceId: invoice.id } });
      expect(payment).toMatchObject({ amountKes: 30_000, method: 'BANK_TRANSFER', platformAdminId: adminId, providerRef: 'EQUITY-SETUP' });
      const audit = await ctx.owner.auditLog.findFirstOrThrow({ where: { companyId, action: 'SETUP_FEE_RECORDED' } });
      expect(audit.actorId).toBeNull();
      expect(audit.after).toMatchObject({ platformAdminId: adminId, invoiceId: invoice.id, amountKes: 30_000, withMigration: true });
      expect((await ctx.owner.invoice.findUniqueOrThrow({ where: { id: quote.id } })).status).toBe('OPEN');
      expect((await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } })).status).toBe('TRIALING');
      // C20 (D-125): a setup fee is a payment too: one receipt.
      expect(receipts()).toEqual([{ to: 'founder@platform.test', subject: `Payment received for INV-${String(invoice.number).padStart(6, '0')}` }]);
    });

    it('M2: refuses a paidAt more than 5 minutes in the future: 422 VALIDATION_FAILED on paidAt, nothing recorded', async () => {
      const token = await adminToken();
      const body = { withMigration: false, amountKes: 20_000, reference: 'FUTURE-FEE' };
      const res = await bearer(http().post(`/platform/companies/${companyId}/setup-fee`), token)
        .send({ ...body, paidAt: new Date(T0.getTime() + 5 * 60_000 + 1_000).toISOString() })
        .expect(422);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.VALIDATION_FAILED, details: { fields: [{ path: 'paidAt', code: 'custom' }] } });
      expect(await ctx.owner.invoice.count({ where: { companyId } })).toBe(0);
      expect(await ctx.owner.payment.count()).toBe(0);
      await bearer(http().post(`/platform/companies/${companyId}/setup-fee`), token)
        .send({ ...body, paidAt: new Date(T0.getTime() + 4 * 60_000).toISOString() })
        .expect(201);
    });

    it('M2: a second setup fee with the same reference for the company is 409 SETUP_FEE_ALREADY_RECORDED', async () => {
      const token = await adminToken();
      const body = { withMigration: false, amountKes: 20_000, reference: 'EQUITY-77', paidAt: T0.toISOString() };
      const first = invoiceSchema.parse((await bearer(http().post(`/platform/companies/${companyId}/setup-fee`), token).send(body).expect(201)).body);
      const res = await bearer(http().post(`/platform/companies/${companyId}/setup-fee`), token).send(body).expect(409);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.SETUP_FEE_ALREADY_RECORDED, details: { reference: 'EQUITY-77', invoiceId: first.id } });
      expect(await ctx.owner.invoice.count({ where: { companyId, kind: 'SETUP_FEE' } })).toBe(1);
      expect(await ctx.owner.payment.count({ where: { companyId } })).toBe(1);

      // A manual subscription payment carrying the same bank reference is not a setup fee: it does not block.
      const inv = invoiceSchema.parse((await bearer(http().post('/billing/checkout'), founder).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);
      await bearer(http().post(`/platform/companies/${companyId}/payments`), token)
        .send({ invoiceId: inv.id, amountKes: inv.amountKes, method: 'BANK_TRANSFER', reference: 'EQUITY-78', paidAt: T0.toISOString() })
        .expect(200);
      await bearer(http().post(`/platform/companies/${companyId}/setup-fee`), token).send({ ...body, reference: 'EQUITY-78' }).expect(201);
    });

    it('takes the amount entered, not a constant; an unknown company is 404', async () => {
      const token = await adminToken();
      const res = await bearer(http().post(`/platform/companies/${companyId}/setup-fee`), token)
        .send({ withMigration: false, amountKes: 17_500, reference: 'R-2', paidAt: T0.toISOString(), method: 'OTHER' })
        .expect(201);
      expect(invoiceSchema.parse(res.body).amountKes).toBe(17_500);
      await bearer(http().post(`/platform/companies/${randomUUID()}/setup-fee`), token)
        .send({ withMigration: false, amountKes: 20_000, reference: 'R-3', paidAt: T0.toISOString() })
        .expect(404);
    });
  });

  describe('create-admin script', () => {
    it('creates an admin through PlatformDirectoryService, and refuses a duplicate email', async () => {
      const directory = ctx.app.get(PlatformDirectoryService);
      const created = await createPlatformAdmin({ email: 'New@Raseed.test', name: 'New Admin', password: 'a long admin passphrase' }, { directory, passwords, breached: new OffChecker() });
      const row = await ctx.owner.platformAdmin.findUniqueOrThrow({ where: { id: created.id } });
      expect(row).toMatchObject({ email: 'new@raseed.test', name: 'New Admin', active: true, sessionVersion: 0 });
      expect(row.passwordHash.startsWith('$argon2id$')).toBe(true);
      await expect(
        createPlatformAdmin({ email: 'new@raseed.test', name: 'Again', password: 'a long admin passphrase' }, { directory, passwords, breached: new OffChecker() }),
      ).rejects.toThrow(/already exists/);
      expect(await ctx.owner.platformAdmin.count({ where: { email: 'new@raseed.test' } })).toBe(1);
      // The new admin can sign in.
      await login('new@raseed.test', 'a long admin passphrase').expect(200);
    });

    it('refuses a short password', async () => {
      const directory = ctx.app.get(PlatformDirectoryService);
      await expect(createPlatformAdmin({ email: 'short@raseed.test', name: 'Short', password: 'short' }, { directory, passwords, breached: new OffChecker() })).rejects.toThrow();
      expect(await ctx.owner.platformAdmin.count({ where: { email: 'short@raseed.test' } })).toBe(0);
    });

    it('runs as a CLI: --email/--name with PLATFORM_ADMIN_PASSWORD; a second run with the same email exits non-zero', () => {
      const apiRoot = join(__dirname, '..');
      const run = () =>
        spawnSync(process.execPath, [require.resolve('tsx/cli'), 'scripts/create-platform-admin.ts', '--email', 'cli@raseed.test', '--name', 'CLI Admin'], {
          cwd: apiRoot,
          env: { ...process.env, PLATFORM_ADMIN_PASSWORD: 'a long cli passphrase' },
          encoding: 'utf8',
          timeout: 60_000,
        });
      const first = run();
      expect({ status: first.status, stderr: first.stderr }).toEqual({ status: 0, stderr: expect.any(String) });
      expect(first.stdout).toContain('cli@raseed.test');
      const second = run();
      expect(second.status).not.toBe(0);
      expect(second.stderr).toMatch(/already exists/);
      return ctx.owner.platformAdmin.count({ where: { email: 'cli@raseed.test' } }).then((n) => expect(n).toBe(1));
    }, 120_000);
  });
});
