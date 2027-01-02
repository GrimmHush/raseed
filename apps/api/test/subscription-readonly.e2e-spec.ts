import request from 'supertest';
import { request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DiscoveryModule } from '@nestjs/core';
import { DAY_MS, ERROR_CODES, IMPORT_MAX_FILE_BYTES, meSubscriptionSchema, Role, UNVERIFIED_TRIAL_DAYS, type RoleValue } from '@raseed/shared';
import type { SubscriptionAccess } from '../src/billing/subscription-access.decorators';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { discoverRoutes, fill, type Route } from './helpers/route-inventory';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const DEVICE = 'device-x';

/**
 * Non-GET routes that are not `write` (D-049). Only `@Public` routes and the routes D-049 exempts, by
 * path. Adding a line here is a decision: it must be a public route or a D-049 exemption.
 */
const NOT_WRITE_ALLOWLIST = [
  // @Public: no company session, so no subscription to check.
  'POST /auth/signup',
  'POST /auth/login',
  'POST /auth/refresh',
  'POST /auth/forgot-password', // M8 Task 11
  'POST /auth/reset-password', // M8 Task 11
  'POST /auth/verify-email', // M11 Task 4: the email-verification link, no session
  'POST /auth/mfa/verify', // M14 (D-110): the second sign-in step, no session yet
  // D-049 exemptions.
  'POST /auth/logout',
  'POST /auth/change-password', // M8 Task 9: a personal credential, not company data
  'PATCH /me/locale',
  'POST /me/verification-email', // M11 Task 4: a personal credential, and a lapsed owner's way back to the trial
  // M17c Task 3 (T3, C6): the manager's own record of the terms banner (seen, dismissed), not company data.
  'POST /legal/banner-seen',
  'POST /legal/banner-dismiss',
  'POST /edit-requests/seen', // D-219: the storekeeper's own record of having read an answer
  // M14 (D-110): the user's own two-step sign-in, a personal credential (as change-password).
  'POST /me/mfa/enroll/start',
  'POST /me/mfa/enroll/confirm',
  'POST /me/mfa/disable',
  'POST /me/mfa/recovery-codes',
  'POST /sync/commands', // @ReadOnlyCheckedPerCommand: each command is refused, the request is not
  // D-050/D-051 (Task 4): what a read-only or cancelled company needs to pay, cancel, or ask for its export.
  'POST /billing/checkout',
  'POST /billing/cancel',
  'POST /billing/export-request',
  // D-049 (I2, final review): archiving only reduces usage; a lapsed company must free a slot to renew smaller.
  'POST /projects/:id/archive',
  // D-049 / Ruling T4-a (M8): lowering extra projects only reduces what a renewal bills, like archiving; the
  // service refuses a raise in READ_ONLY or CANCELLED with the same SUBSCRIPTION_READ_ONLY.
  'PUT /billing/extra-projects',
  // D-233: the same for one project's extra seats, and deactivating the people who hold them.
  'PUT /billing/extra-seats',
  'POST /users/:id/deactivate',
  // D-052 (Task 5b): paying is what a read-only company needs most; the provider-facing routes are @Public.
  'POST /billing/invoices/:id/pay',
  'POST /billing/paddle/checkout', // M31 (D-201): the same, through Paddle
  'POST /billing/paddle/card', // M31 (D-203): a new card pays an overdue renewal
  'POST /billing/paddle/payments/:id/invoice', // reads the provider's invoice; POST because its link is short-lived
  'POST /billing/webhooks/:provider', // @Public: a provider's webhook, signature-verified
  'POST /webhooks/resend', // M17c (C4) @Public: Resend's delivery events, Svix-verified
  'POST /billing/fake/complete', // @Public: the fake provider only (404 otherwise)
  'POST /jobs/:job', // @Public to the tenant guard: the job realm, bearer JOBS_TOKEN, no company session (D-122)
  // D-053 (Task 6): the platform-admin realm. @Public to the tenant guard (no company session, so no
  // subscription to check); login is throttled, the rest carry @PlatformAuth() and the platform token.
  'POST /platform/auth/login',
  // M10 Task 7: the second sign-in step, @Public and throttled like login (no platform token exists yet).
  'POST /platform/auth/mfa/enroll/start',
  'POST /platform/auth/mfa/enroll/confirm',
  'POST /platform/auth/mfa/verify',
  'POST /platform/companies/:id/payments',
  'POST /platform/companies/:id/setup-fee',
  'POST /platform/companies/:id/export',
  'POST /platform/companies/:id/export/reset',
  'PUT /platform/companies/:id/country', // M15 (C18, D-123): the platform realm, as the routes above
  'POST /platform/payments/:id/resolve', // M16 (M15 ruling 36): the platform realm, as the routes above
];

/** Any route serving a file. D-049: each must be `export`, except the ones below. */
const FILE_ROUTE = /\.(pdf|xlsx|csv)$/i;

/**
 * File routes a READ_ONLY or CANCELLED company may still download. Adding a line here is a decision. P-b (D-131): the
 * invoice PDF is the company's receipt, not company data taken out, and a lapsed company needs it to pay or to account
 * for what it paid; `@AllowWhenReadOnly()` documents that on a GET, which classifies as `read` without `@SubscriptionExport`.
 */
const FILE_ROUTES_NOT_EXPORT = ['GET /billing/invoices/:id.pdf'];



describe('READ_ONLY enforcement (D-049)', () => {
  let ctx: TestApp;
  let companyId: string;
  let projectId: string;
  let tokens: Record<RoleValue, string>;
  let routes: Route[];

  const http = () => request(ctx.app.getHttpServer());
  const auth = (r: request.Test, token = tokens.MANAGEMENT) => r.set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    ctx = await createTestApp([DiscoveryModule]);
    routes = discoverRoutes(ctx.app);
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    const email = 'founder@example.com';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Read Only Co', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    companyId = signup.body.company.id;
    const login = await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: DEVICE }).expect(200);
    const founder: string = login.body.accessToken;
    projectId = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;

    // A4: one user per role, each with a token the session check accepts; the storekeeper has a home project.
    const userFor = async (role: RoleValue) => {
      const homeProjectId = role === Role.STOREKEEPER ? projectId : null;
      const user = await ctx.owner.user.create({
        data: {
          companyId,
          homeProjectId,
          role,
          name: `${role} user`,
          email: `${role.toLowerCase()}@example.com`,
          passwordHash: 'not-a-real-hash',
          sessionVersion: 1,
          activeDeviceId: DEVICE,
        },
      });
      return forgeAccess(founder, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: DEVICE });
    };
    tokens = {
      MANAGEMENT: founder,
      STORES_MANAGER: await userFor(Role.STORES_MANAGER),
      STOREKEEPER: await userFor(Role.STOREKEEPER),
      ACCOUNTANT: await userFor(Role.ACCOUNTANT),
    };
  });

  const setStatus = (status: 'READ_ONLY' | 'CANCELLED') =>
    ctx.owner.subscription.update({
      where: { companyId },
      data: { status, cancelledAt: status === 'CANCELLED' ? new Date() : null },
    });

  /** One request to a route as a role it admits, with an empty body. */
  const call = (route: Route) => {
    const role = route.roles?.[0] ?? Role.MANAGEMENT;
    const verb = route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
    return auth(http()[verb](fill(route.path)), tokens[role]).send(verb === 'get' ? undefined : {});
  };

  describe('route inventory (discovered from Nest metadata)', () => {
    it('finds the routes', () => {
      const count = (a: SubscriptionAccess) => routes.filter((r) => !r.isPublic && r.access === a).length;
      const counts = {
        total: routes.length,
        public: routes.filter((r) => r.isPublic).length,
        read: count('read'),
        write: count('write'),
        export: count('export'),
        exempt: count('exempt'),
      };
      // At Task 3: 84 routes, 4 public; of the rest 30 read, 42 write, 5 export, 3 exempt.
      // Task 4 adds 11 /billing routes (5 read, 3 write, 3 exempt): 95 routes; 35 read, 45 write, 5 export, 6 exempt.
      // Task 5b adds 3 (pay exempt; the webhook and fake/complete public): 98 routes, 6 public, 7 exempt.
      // Task 6 adds 8 /platform routes, all public to the tenant guard: 106 routes, 14 public.
      // M10 Task 5 adds GET /platform/audit, public to the tenant guard (@PlatformAuth on the class): 107 routes, 15 public.
      // M10 Task 7 adds the three @Public /platform/auth/mfa POSTs (enroll/start, enroll/confirm, verify): 110 routes, 18 public.
      // M11 Task 4 adds POST /auth/verify-email (public) and POST /me/verification-email (exempt): 112 routes, 19 public.
      // M14 Task 7 adds POST /auth/mfa/verify (public) and the four POST /me/mfa routes (exempt).
      // M18 Task 8 adds GET /platform/metrics, public to the tenant guard (@PlatformAuth on the class).
      expect(counts.write).toBeGreaterThan(30);
      // M15 Task 16 adds GET /items/:itemId/card.xlsx (export) and GET /billing/invoices/:id.pdf (read, P-b).
      // M38 (D-243) adds the two stock count sheets (export).
      // M38 (D-244) adds the two notes to sign (export).
      expect(counts.export).toBe(10);
      expect(counts.total).toBe(counts.public + counts.read + counts.write + counts.export + counts.exempt);
      expect(routes.map((r) => r.key)).toEqual(expect.arrayContaining(['POST /movements/receipt', 'POST /movements/receipts', 'POST /movements/issues', 'GET /reports/:id.pdf']));
    });

    it('classifies every file route (.pdf, .xlsx, .csv) as export, except the invoice PDF, which is read (P-b)', () => {
      const files = routes.filter((r) => FILE_ROUTE.test(r.path));
      expect(files.map((r) => r.key).sort()).toEqual(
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
        ].sort(),
      );
      const notExport = files.filter((r) => r.access !== 'export');
      expect(notExport.map((r) => [r.key, r.access])).toEqual(FILE_ROUTES_NOT_EXPORT.map((key) => [key, 'read']));
    });

    it('classifies every non-GET route as write unless it is on the allowlist, and the allowlist holds only public or exempt routes', () => {
      const nonGet = routes.filter((r) => r.method !== 'GET' && r.method !== 'HEAD');
      const notWrite = nonGet.filter((r) => r.isPublic || r.access !== 'write').map((r) => r.key);
      expect(notWrite.sort()).toEqual([...NOT_WRITE_ALLOWLIST].sort());
      for (const key of NOT_WRITE_ALLOWLIST) {
        const route = routes.find((r) => r.key === key);
        expect({ key, found: Boolean(route) }).toEqual({ key, found: true });
        expect({ key, publicOrExempt: route!.isPublic || route!.access === 'exempt' }).toEqual({ key, publicOrExempt: true });
      }
    });

    describe.each(['READ_ONLY', 'CANCELLED'] as const)('a %s company', (status) => {
      it('is refused 403 SUBSCRIPTION_READ_ONLY { status } on every write and export route, before the handler', async () => {
        await setStatus(status);
        const gated = routes.filter((r) => !r.isPublic && (r.access === 'write' || r.access === 'export'));
        expect(gated.length).toBeGreaterThan(30);
        const wrong: string[] = [];
        for (const route of gated) {
          const res = await call(route);
          const ok = res.status === 403 && res.body.code === ERROR_CODES.SUBSCRIPTION_READ_ONLY && res.body.details?.status === status;
          if (!ok) wrong.push(`${route.key} -> ${res.status} ${JSON.stringify(res.body)}`);
        }
        expect(wrong).toEqual([]);
      });
    });

    it('a READ_ONLY company downloads its invoice PDF', async () => {
      const invoice = await ctx.owner.invoice.create({
        data: { companyId, number: 1, kind: 'SUBSCRIPTION', status: 'PAID', amountKes: 10_000, effect: {}, description: 'Renewal', paidAt: new Date() },
      });
      for (const status of ['READ_ONLY', 'CANCELLED'] as const) {
        await setStatus(status);
        const res = await auth(http().get(`/billing/invoices/${invoice.id}.pdf`)).expect(200);
        expect(res.headers['content-type']).toBe('application/pdf');
      }
      // The download is audited even when every write is refused (O7): the audit row is not company data the gate guards.
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'INVOICE_DOWNLOADED', entityId: invoice.id } })).toBe(2);
      // Other exports stay refused.
      expect((await auth(http().get('/reports/STOCK_ON_HAND.pdf')).expect(403)).body.code).toBe(ERROR_CODES.SUBSCRIPTION_READ_ONLY);
    });

    it('a GRACE company is refused on no route', async () => {
      const now = Date.now();
      await ctx.owner.subscription.update({
        where: { companyId },
        data: { status: 'ACTIVE', trialEndsAt: null, periodEndsAt: new Date(now - DAY_MS) },
      });
      const gated = routes.filter((r) => !r.isPublic && (r.access === 'write' || r.access === 'export'));
      const wrong: string[] = [];
      for (const route of gated) {
        const res = await call(route);
        if (res.body?.code === ERROR_CODES.SUBSCRIPTION_READ_ONLY || res.status === 401) wrong.push(`${route.key} -> ${res.status} ${JSON.stringify(res.body)}`);
      }
      expect(wrong).toEqual([]);
      expect((await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } })).status).toBe('GRACE');
    });
  });

  describe.each(['READ_ONLY', 'CANCELLED'] as const)('a %s company, route by route', (status) => {
    let itemId: string;
    beforeEach(async () => {
      const categoryId = (await auth(http().post('/catalog/categories'), tokens.STORES_MANAGER).send({ nameEn: 'Cement' }).expect(201)).body.id;
      itemId = (
        await auth(http().post('/catalog/items'), tokens.STORES_MANAGER)
          .send({ code: 'CEM-01', nameEn: 'Cement', categoryId, unit: 'bag' })
          .expect(201)
      ).body.id;
      await setStatus(status);
    });

    const refused = (res: request.Response) => {
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.SUBSCRIPTION_READ_ONLY, details: { status } });
    };

    it('reads: GET /catalog/items is 200', async () => {
      const res = await auth(http().get('/catalog/items'), tokens.STORES_MANAGER).expect(200);
      expect(JSON.stringify(res.body)).toContain(itemId);
    });

    it('writes: POST /movements/receipt is 403 and writes nothing', async () => {
      const res = await auth(http().post('/movements/receipt'), tokens.STOREKEEPER).send({
        projectId,
        itemId,
        qty: '10',
        unitPrice: '800',
        occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
      });
      refused(res);
      expect(await ctx.owner.movement.count({ where: { companyId } })).toBe(0);
    });

    it('exports: the stock-on-hand PDF and the item card PDF are 403', async () => {
      refused(await auth(http().get(`/reports/STOCK_ON_HAND.pdf?projectId=${projectId}`), tokens.STORES_MANAGER));
      refused(await auth(http().get(`/items/${itemId}/card.pdf?projectId=${projectId}`), tokens.STORES_MANAGER));
      refused(await auth(http().get('/imports/templates/ITEMS.xlsx'), tokens.STORES_MANAGER));
    });

    it('exempt: PATCH /me/locale is 200', async () => {
      const res = await auth(http().patch('/me/locale'), tokens.STOREKEEPER).send({ locale: 'ar' }).expect(200);
      expect(res.body.locale).toBe('ar');
    });

    it('an import upload is refused before its body is read', async () => {
      const res = await auth(http().post('/imports'), tokens.STORES_MANAGER)
        .field('kind', 'ITEMS')
        .attach('file', Buffer.from('not a workbook'), 'catalog.xlsx');
      refused(res);
      expect(await ctx.owner.importJob.count({ where: { companyId } })).toBe(0);
    });

    it('L1: an upload over the 5 MB limit is refused 403 SUBSCRIPTION_READ_ONLY, not 413: the gate answers before the body is read', async () => {
      // A raw request that declares the whole multipart length but sends only its first 64 KB, then waits. The
      // answer can only arrive if the gate refuses before multer reads the body: reading the body would wait for
      // bytes that never come, and multer's limit would answer 413 only after 5 MB.
      const boundary = 'raseed-l1-boundary';
      const CRLF = String.fromCharCode(13, 10);
      const head = Buffer.from(
        [
          `--${boundary}`,
          'Content-Disposition: form-data; name="kind"',
          '',
          'ITEMS',
          `--${boundary}`,
          'Content-Disposition: form-data; name="file"; filename="catalog.xlsx"',
          'Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          '',
          '',
        ].join(CRLF),
      );
      const fileBytes = IMPORT_MAX_FILE_BYTES + 1024 * 1024;
      const tail = Buffer.from(`${CRLF}--${boundary}--${CRLF}`);
      const server = ctx.app.getHttpServer() as Server;
      if (!server.listening) await new Promise<void>((resolve) => server.listen(0, resolve));
      const { port } = server.address() as AddressInfo;
      const answer = await new Promise<{ status: number; body: unknown }>((resolve, reject) => {
        const req = httpRequest({
          host: '127.0.0.1',
          port,
          method: 'POST',
          path: '/imports',
          headers: {
            Authorization: `Bearer ${tokens.STORES_MANAGER}`,
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': String(head.length + fileBytes + tail.length),
          },
        });
        const timer = setTimeout(() => { req.destroy(); reject(new Error('no answer before the body was sent: the body is read before the gate')); }, 10_000);
        req.on('response', (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            clearTimeout(timer);
            req.destroy();
            resolve({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
          });
        });
        req.on('error', (e) => { clearTimeout(timer); reject(e); });
        req.write(head);
        req.write(Buffer.alloc(64 * 1024, 0x41)); // the rest of the declared body is never sent
      });
      expect(answer).toEqual({ status: 403, body: { requestId: expect.any(String), code: ERROR_CODES.SUBSCRIPTION_READ_ONLY, details: { status } } });
      expect(await ctx.owner.importJob.count({ where: { companyId } })).toBe(0);
    });

    it('/me says writable: false; /sync/reference says writable: false', async () => {
      const me = await auth(http().get('/me')).expect(200);
      const sub = meSubscriptionSchema.parse(me.body.company.subscription);
      expect(sub).toMatchObject({ status, writable: false, daysLeft: null });
      const ref = await auth(http().get('/sync/reference'), tokens.STOREKEEPER).expect(200);
      expect(ref.body.writable).toBe(false);
    });
  });

  it("an expired trial's first request is a write: it is refused, and the READ_ONLY status is recorded once", async () => {
    // M11 Task 4: the founder never verified the signup email, so the trial is the 3-day one.
    ctx.clock.advance(UNVERIFIED_TRIAL_DAYS * DAY_MS);
    const res = await auth(http().post('/catalog/categories'), tokens.STORES_MANAGER).send({ nameEn: 'Cement' });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.SUBSCRIPTION_READ_ONLY, details: { status: 'READ_ONLY' } });
    expect((await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } })).status).toBe('READ_ONLY');
    expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'SUBSCRIPTION_STATUS_CHANGED' } })).toBe(1);
    expect(await ctx.owner.category.count({ where: { companyId } })).toBe(0);
  });

  it('at exactly the trial end writes are refused; 1 ms before they are allowed', async () => {
    const { trialEndsAt } = await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } });
    ctx.clock.set(new Date(trialEndsAt!.getTime() - 1));
    await auth(http().post('/catalog/categories'), tokens.STORES_MANAGER).send({ nameEn: 'Cement' }).expect(201);
    ctx.clock.set(trialEndsAt!);
    const res = await auth(http().post('/catalog/categories'), tokens.STORES_MANAGER).send({ nameEn: 'Sand' });
    expect(res.status).toBe(403);
  });

  describe('/me subscription shape', () => {
    it('a trial: exactly the resolved keys, writable, and the days left (the unverified 3-day trial, M11 Task 4)', async () => {
      const me = await auth(http().get('/me')).expect(200);
      const sub = meSubscriptionSchema.parse(me.body.company.subscription);
      expect(Object.keys(me.body.company.subscription).sort()).toEqual(
        ['daysLeft', 'graceEndsAt', 'interval', 'periodEndsAt', 'planId', 'status', 'trialEndsAt', 'writable'].sort(),
      );
      expect(sub).toMatchObject({ status: 'TRIALING', planId: 'BASIC', interval: 'MONTHLY', writable: true, daysLeft: UNVERIFIED_TRIAL_DAYS, graceEndsAt: null });
    });

    it('GRACE: writable, with the days left in grace', async () => {
      await ctx.owner.subscription.update({
        where: { companyId },
        data: { status: 'ACTIVE', trialEndsAt: null, periodEndsAt: new Date(Date.now() - DAY_MS - 60_000) },
      });
      const sub = meSubscriptionSchema.parse((await auth(http().get('/me')).expect(200)).body.company.subscription);
      expect(sub).toMatchObject({ status: 'GRACE', writable: true, daysLeft: 4 });
      expect(sub.graceEndsAt).not.toBeNull();
    });

    it('/sync/reference says writable: true in a trial', async () => {
      const ref = await auth(http().get('/sync/reference'), tokens.STOREKEEPER).expect(200);
      expect(ref.body.writable).toBe(true);
    });
  });
});
