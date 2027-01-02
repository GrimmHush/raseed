import request from 'supertest';
import { createHmac, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { DAY_MS, invoiceSchema, TRIAL_DAYS } from '@raseed/shared';
import { PasswordService } from '../src/auth/password.service';
import { PAYMENT_LOCK_CLASS } from '../src/billing/billing.service';
import { EmailRegistry } from '../src/email/email.registry';
import { FakeEmailProvider } from '../src/email/fake.provider';
import { EntitlementsService } from '../src/entitlements/entitlements.service';
import { isDeadlock } from '../src/prisma/deadlock';
import { PrismaService } from '../src/prisma/prisma.service';
import { systemTenantContext } from '../src/tenancy/tenant-context';
import { MANUAL_TENANT_TX_KEY, RETRY_ON_DEADLOCK_KEY } from '../src/tenancy/transaction-timeout.decorator';
import type { TenantDb } from '../src/tenancy/tenant.extension';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { pgRejection } from './helpers/pg-error';
import { platformLogin } from './helpers/platform';
import { ProbeModule, probeState } from './helpers/probe.module';
import { discoverRoutes } from './helpers/route-inventory';

const PASSWORD = 'correct horse battery';
const DEVICE = 'device-deadlock';
const T0 = new Date('2027-03-01T08:00:00.000Z');
const ADMIN_EMAIL = 'ops@deadlock.test';
const ADMIN_PASSWORD = 'platform admin passphrase';

/**
 * M18 (ruling M18-d, D-171): every route that carries `@RetryOnDeadlock()`, each read in full for an effect outside its
 * transaction before it opted in (the plan's T6 table; D-171 lists the verdicts). A retry re-runs the whole handler, so
 * a route joins this list only after that read; the meta-test below fails on a flagged route missing here, and on a
 * listed route that lost its flag. `POST /billing/cancel` and its undo open their own transactions since M31 (D-203) and
 * pass the option themselves; the cancel case below still forces its deadlock.
 */
const RETRY_REVIEWED = [
  'POST /billing/checkout',
  'POST /billing/upgrade',
  'POST /billing/extra-seats',
  'POST /billing/extra-projects',
  'PUT /billing/extra-projects',
  'PUT /billing/extra-seats',
  'POST /billing/plan',
  'POST /billing/export-request',
  'POST /projects',
  'PATCH /projects/:id',
  'POST /projects/:id/archive',
  'POST /projects/:id/restore',
  'POST /users',
  'POST /users/:id/deactivate',
  'POST /users/:id/reactivate',
  'PATCH /company',
  'POST /custom-fields',
];

/** The warning `runInTenant` logs once per retry. */
const RETRY_LINE = 'tenant transaction deadlock, retrying once';

/**
 * M17 (M17-n, audit 11f): `runInTenant(..., { retryOnDeadlock: 1 })` re-runs the WHOLE tenant transaction once when
 * it dies of a deadlock (40P01 / P2034), on the `lockCompany` paths whose transaction has no outside effect before
 * its commit.
 *
 * Every case forces a REAL deadlock, not a mocked error code: the admin connection takes lock A, the app's transaction
 * takes the company lock (or the webhook's advisory lock) and parks on A, and only then does the admin connection ask
 * for what the app holds. The admin transaction raises its own `deadlock_timeout`, so the app's transaction (whose
 * timer started first, at the server's 1 s default) is always the one Postgres aborts.
 *
 * M18 (M18-d, D-171): the same for the routes whose company lock is taken in the transaction TenantTransactionInterceptor
 * holds, through `@RetryOnDeadlock()`: the retry re-runs the session check and the whole handler in a new transaction.
 * A probe route proves the mechanism first, then one case per lock path. Each such case asserts the retry warning once
 * (so a case where no deadlock formed cannot pass), and counts the request's effects after it. Attempt 1 dies at its
 * first audit INSERT, so only the domain writes made before that (the project, user and invoice rows, `nextInvoiceNumber`,
 * the version bumps, the cancel status) are a check that a doubled run could fail; the audit rows, the cancel email and
 * USER_HOME_PROJECT_ASSIGNED come after that point and were never reached by attempt 1. With the route's decorator
 * removed, the deadlock is a 500 (the unflagged probe shows that answer).
 */
describe('deadlock retry on lockCompany paths (M17-n)', () => {
  let ctx: TestApp;
  let prisma: PrismaService;
  let entitlements: EntitlementsService;
  let companyId: string;
  let founderId: string;
  let founder: string;

  const http = () => request(ctx.app.getHttpServer());
  const bearer = (r: request.Test, token = founder) => r.set('Authorization', `Bearer ${token}`);
  const fakeEmail = () => {
    const fake = ctx.app.get(EmailRegistry).provider();
    if (!(fake instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
    return fake;
  };

  beforeAll(async () => {
    ctx = await createTestApp([DiscoveryModule, ProbeModule]);
    prisma = ctx.app.get(PrismaService);
    entitlements = ctx.app.get(EntitlementsService);
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    ctx.clock.set(T0);
    const email = 'founder@deadlock.test';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Deadlock Co', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    companyId = signup.body.company.id;
    founderId = signup.body.user.id;
    const login = await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: DEVICE }).expect(200);
    founder = login.body.accessToken;
    fakeEmail().sent.length = 0;
    probeState.deadlockRuns = [];
  });

  /** Polls pg_stat_activity until `n` backends are blocked on a lock (the suites run one at a time; see helpers/company-lock.ts). */
  async function waitForLockWaiters(n: number): Promise<void> {
    const start = Date.now();
    for (;;) {
      const rows = await ctx.owner.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query NOT LIKE '%pg_stat_activity%'`;
      if ((rows[0]?.n ?? 0n) >= BigInt(n)) return;
      if (Date.now() - start > 5_000) throw new Error(`no ${n} lock waiters`);
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  /**
   * Forces one real deadlock between the admin connection and the work `fire` starts. The admin transaction takes
   * `first`; `fire` starts the app's work, which must take a lock the admin wants (`second`) and then park on
   * `first`; once it is parked, the admin asks for `second`, closing the cycle. The admin's statement returns when
   * Postgres aborts the app's transaction, and the admin then commits, so a retry runs unobstructed.
   *
   * Returns the settled outcome of `fire`'s promise (a rejection is the no-retry case).
   */
  async function forceDeadlock<T>(opts: { first: Prisma.Sql; second: Prisma.Sql; fire: () => Promise<T> }): Promise<PromiseSettledResult<T>> {
    let parked!: () => void;
    let held!: () => void;
    const appParked = new Promise<void>((r) => (parked = r));
    const holding = new Promise<void>((r) => (held = r));
    const holder = ctx.owner.$transaction(
      async (tx) => {
        // The admin's own deadlock check waits 20 s, so it never runs first: the app's transaction is the victim.
        await tx.$executeRawUnsafe(`SET LOCAL deadlock_timeout = '20s'`);
        // $executeRaw: `first` may be a statement with no result set (M18: `LOCK TABLE`).
        await tx.$executeRaw(opts.first);
        held();
        await appParked;
        await tx.$queryRaw(opts.second);
      },
      { timeout: 30_000 },
    );
    await holding;
    const pending = opts.fire().then(
      (value): PromiseSettledResult<T> => ({ status: 'fulfilled', value }),
      (reason: unknown): PromiseSettledResult<T> => ({ status: 'rejected', reason }),
    );
    try {
      await waitForLockWaiters(1);
    } finally {
      parked();
      await holder;
    }
    return pending;
  }

  const lockUser = (id: string) => Prisma.sql`SELECT "id" FROM "users" WHERE "id" = ${id}::uuid FOR UPDATE`;
  const lockCompanyRow = () => Prisma.sql`SELECT "id" FROM "companies" WHERE "id" = ${companyId}::uuid FOR UPDATE`;

  describe('runInTenant', () => {
    /** The company lock, then the founder's row: the opposite order to the admin's. Counts its runs. */
    const body = (runs: { n: number }) => async (db: TenantDb) => {
      runs.n += 1;
      await entitlements.lockCompany();
      await db.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${founderId}::uuid FOR UPDATE`;
      return 'committed';
    };

    it('with retryOnDeadlock: 1, a transaction that dies of a real deadlock is run again, whole, and commits', async () => {
      const runs = { n: 0 };
      const warn = jest.spyOn(Logger.prototype, 'warn');
      try {
        const outcome = await forceDeadlock({
          first: lockUser(founderId),
          second: lockCompanyRow(),
          fire: () => prisma.runInTenant(systemTenantContext(companyId, 'req-deadlock'), body(runs), { retryOnDeadlock: 1 }),
        });
        expect(outcome).toEqual({ status: 'fulfilled', value: 'committed' });
        expect(runs.n).toBe(2);
        // One warning, naming the company and the request, nothing else.
        const lines = warn.mock.calls.map((call) => String(call[0])).filter((line) => /deadlock/i.test(line));
        expect(lines).toEqual([`tenant transaction deadlock, retrying once company=${companyId} requestId=req-deadlock`]);
      } finally {
        warn.mockRestore();
      }
    });

    it('without the option, the deadlock surfaces (40P01) and the body ran once', async () => {
      const runs = { n: 0 };
      const outcome = await forceDeadlock({
        first: lockUser(founderId),
        second: lockCompanyRow(),
        fire: () => prisma.runInTenant(systemTenantContext(companyId), body(runs)),
      });
      expect(outcome.status).toBe('rejected');
      const reason = (outcome as PromiseRejectedResult).reason;
      expect(isDeadlock(reason)).toBe(true);
      expect((await pgRejection(Promise.reject(reason))).code).toBe('40P01');
      expect(runs.n).toBe(1);
    });

    it('a failure that is not a deadlock is never retried, option or not', async () => {
      const runs = { n: 0 };
      await expect(
        prisma.runInTenant(
          systemTenantContext(companyId),
          async () => {
            runs.n += 1;
            throw new Error('not a deadlock');
          },
          { retryOnDeadlock: 1 },
        ),
      ).rejects.toThrow('not a deadlock');
      expect(runs.n).toBe(1);
    });

    it('retries at most once: a value above 1 is treated as 1', async () => {
      const runs = { n: 0 };
      const deadlock = Object.assign(new Error('deadlock detected'), { code: 'P2034' });
      await expect(
        prisma.runInTenant(
          systemTenantContext(companyId),
          async () => {
            runs.n += 1;
            throw deadlock;
          },
          { retryOnDeadlock: 5 },
        ),
      ).rejects.toBe(deadlock);
      expect(runs.n).toBe(2);
    });
  });

  describe('PATCH /users/:id (company lock, then the user row)', () => {
    it('a deadlock on an email change is retried: 200, the change and its audit once, the two emails once', async () => {
      const target = await ctx.owner.user.create({
        data: {
          companyId,
          role: 'ACCOUNTANT',
          name: 'Target',
          email: 'target@deadlock.test',
          passwordHash: 'not-a-real-hash',
          sessionVersion: 1,
          activeDeviceId: DEVICE,
        },
      });
      const outcome = await forceDeadlock({
        first: lockUser(target.id),
        second: lockCompanyRow(),
        fire: () => bearer(http().patch(`/users/${target.id}`)).send({ email: 'moved@deadlock.test' }).then((r) => r),
      });
      expect(outcome.status).toBe('fulfilled');
      const res = (outcome as PromiseFulfilledResult<request.Response>).value;
      expect(res.status).toBe(200);
      expect(await ctx.owner.user.findUniqueOrThrow({ where: { id: target.id }, select: { email: true, sessionVersion: true } })).toEqual({
        email: 'moved@deadlock.test',
        sessionVersion: 2,
      });
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'USER_UPDATED', entityId: target.id } })).toBe(1);
      expect(await ctx.owner.emailVerificationToken.count({ where: { userId: target.id, usedAt: null } })).toBe(1);
      // The mails are sent after the commit, from the attempt that committed: one each.
      expect(fakeEmail().sent.map((m) => m.to).sort()).toEqual(['moved@deadlock.test', 'target@deadlock.test']);
    });
  });

  const checkout = async () =>
    invoiceSchema.parse((await bearer(http().post('/billing/checkout')).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);
  const lockInvoice = (id: string) => Prisma.sql`SELECT "id" FROM "invoices" WHERE "id" = ${id}::uuid FOR UPDATE`;
  const adminToken = async () => {
    await ctx.owner.platformAdmin.create({ data: { email: ADMIN_EMAIL, name: 'Ops', passwordHash: await new PasswordService().hash(ADMIN_PASSWORD) } });
    return (await platformLogin(ctx, ADMIN_EMAIL, ADMIN_PASSWORD)).accessToken;
  };

  describe('POST /billing/invoices/:id/pay (company lock, then the invoice row its attempt references)', () => {
    it('a deadlock is retried: 200, one attempt', async () => {
      const inv = await checkout();
      const outcome = await forceDeadlock({
        first: lockInvoice(inv.id),
        second: lockCompanyRow(),
        fire: () => bearer(http().post(`/billing/invoices/${inv.id}/pay`)).send({ method: 'CARD' }).then((r) => r),
      });
      expect(outcome.status).toBe('fulfilled');
      expect((outcome as PromiseFulfilledResult<request.Response>).value.status).toBe(200);
      expect(await ctx.owner.paymentAttempt.count({ where: { invoiceId: inv.id } })).toBe(1);
    });
  });

  describe('the platform payment routes', () => {
    it('POST /platform/companies/:id/payments (company lock, then the invoice row): a deadlock is retried: 200, one payment, one receipt', async () => {
      const inv = await checkout();
      const token = await adminToken();
      const outcome = await forceDeadlock({
        first: lockInvoice(inv.id),
        second: lockCompanyRow(),
        fire: () =>
          bearer(http().post(`/platform/companies/${companyId}/payments`), token)
            .send({ invoiceId: inv.id, amountKes: inv.amountKes, method: 'BANK_TRANSFER', reference: 'EQUITY-DL', paidAt: T0.toISOString() })
            .then((r) => r),
      });
      expect(outcome.status).toBe('fulfilled');
      expect((outcome as PromiseFulfilledResult<request.Response>).value.status).toBe(200);
      expect(await ctx.owner.payment.count({ where: { companyId } })).toBe(1);
      expect(await ctx.owner.platformAuditLog.count({ where: { companyId, action: 'PAYMENT_RECORDED' } })).toBe(1);
      expect(fakeEmail().sent.filter((m) => m.subject.startsWith('Payment received'))).toHaveLength(1);
    });

    it('POST /platform/companies/:id/setup-fee (the subscription write-through, then the company lock): a deadlock is retried: 201, one fee', async () => {
      const token = await adminToken();
      // Past the trial's end: the fee's first read writes the subscription through to READ_ONLY and holds its row.
      ctx.clock.advance(TRIAL_DAYS * DAY_MS + 1);
      const outcome = await forceDeadlock({
        first: lockCompanyRow(),
        second: Prisma.sql`SELECT "id" FROM "subscriptions" WHERE "companyId" = ${companyId}::uuid FOR UPDATE`,
        fire: () =>
          bearer(http().post(`/platform/companies/${companyId}/setup-fee`), token)
            .send({ withMigration: false, amountKes: 20_000, reference: 'EQUITY-DL-FEE', paidAt: ctx.clock.now().toISOString() })
            .then((r) => r),
      });
      expect(outcome.status).toBe('fulfilled');
      expect((outcome as PromiseFulfilledResult<request.Response>).value.status).toBe(201);
      expect(await ctx.owner.invoice.count({ where: { companyId, kind: 'SETUP_FEE', status: 'PAID' } })).toBe(1);
      expect(await ctx.owner.platformAuditLog.count({ where: { companyId, action: 'SETUP_FEE_RECORDED' } })).toBe(1);
      expect(fakeEmail().sent.filter((m) => m.subject.startsWith('Payment received'))).toHaveLength(1);
    });
  });

  describe('the payment webhook (its advisory lock, then the company lock)', () => {
    const sign = (raw: string) => createHmac('sha256', process.env.FAKE_PAYMENT_SECRET as string).update(raw).digest('hex');

    it('a deadlock inside the apply is retried once: 200, the event APPLIED, one payment', async () => {
      const inv = await checkout();
      await bearer(http().post(`/billing/invoices/${inv.id}/pay`)).send({ method: 'CARD' }).expect(200);
      const eventId = randomUUID();
      const raw = JSON.stringify({
        id: eventId,
        reference: `rsd_${inv.id.replace(/-/g, '')}_1`,
        amountKes: inv.amountKes,
        currency: 'KES',
        status: 'paid',
        method: 'CARD',
        paidAt: ctx.clock.now().toISOString(),
      });
      const outcome = await forceDeadlock({
        first: lockCompanyRow(),
        second: Prisma.sql`SELECT pg_advisory_xact_lock(${PAYMENT_LOCK_CLASS}::int, hashtext(${`fake:${eventId}`}))::text`,
        fire: () =>
          http().post('/billing/webhooks/fake').set('content-type', 'application/json').set('x-fake-signature', sign(raw)).send(raw).then((r) => r),
      });
      expect(outcome.status).toBe('fulfilled');
      const res = (outcome as PromiseFulfilledResult<request.Response>).value;
      expect(res.status).toBe(200);
      const event = await ctx.owner.paymentEvent.findUniqueOrThrow({ where: { provider_eventId: { provider: 'fake', eventId } } });
      expect(event.outcome).toBe('APPLIED');
      expect(await ctx.owner.payment.count({ where: { companyId } })).toBe(1);
      expect((await ctx.owner.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe('PAID');
    });
  });

  // ---------------------------------------------------------------- M18: @RetryOnDeadlock() (M18-d, D-171)

  /** Runs `run` with the logger's warnings captured; returns its result and this company's retry warnings. */
  async function withRetryLog<T>(run: () => Promise<T>): Promise<{ result: T; retries: string[] }> {
    const warn = jest.spyOn(Logger.prototype, 'warn');
    try {
      const result = await run();
      const retries = warn.mock.calls.map((call) => String(call[0])).filter((line) => line.startsWith(`${RETRY_LINE} company=${companyId} `));
      return { result, retries };
    } finally {
      warn.mockRestore();
    }
  }

  describe('@RetryOnDeadlock(): the routes that retry (meta)', () => {
    it('the routes carrying the flag are exactly RETRY_REVIEWED, and none of them opens its own transaction', () => {
      // The probe routes are test-only (the mechanism cases below).
      const routes = discoverRoutes(ctx.app).filter((r) => !r.path.startsWith('/__probe'));
      const flagged = routes.filter((r) => r.flag(RETRY_ON_DEADLOCK_KEY));
      expect(flagged.map((r) => r.key).sort()).toEqual([...RETRY_REVIEWED].sort());
      // On a manual route the flag would do nothing: its service opens the transactions and passes the option itself.
      expect(flagged.filter((r) => r.flag(MANUAL_TENANT_TX_KEY)).map((r) => r.key)).toEqual([]);
    });
  });

  describe('@RetryOnDeadlock(): the mechanism (a probe route; the company lock, a write, then the caller row)', () => {
    const fireProbe = (path: string) => () => bearer(http().post(path)).send({}).then((r) => r);

    it('flagged: attempt 1 dies of the deadlock; the handler runs again in a new transaction and commits once: 200, one row', async () => {
      const { result: outcome, retries } = await withRetryLog(() =>
        forceDeadlock({ first: lockUser(founderId), second: lockCompanyRow(), fire: fireProbe('/__probe/deadlock-retry') }),
      );
      expect(outcome.status).toBe('fulfilled');
      const res = (outcome as PromiseFulfilledResult<request.Response>).value;
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ runs: 2 });
      expect(retries).toHaveLength(1);
      // Two runs, each in its own transaction and with its own tenantStorage client.
      const [first, second] = probeState.deadlockRuns;
      expect(probeState.deadlockRuns).toHaveLength(2);
      expect(second!.txid).not.toBe(first!.txid);
      expect(second!.db).not.toBe(first!.db);
      // Attempt 1's row rolled back with it; attempt 2's committed.
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'PROBE_RETRY' } })).toBe(1);
    });

    it('without the flag: the same deadlock is a 500, the handler ran once and nothing was written', async () => {
      const { result: outcome, retries } = await withRetryLog(() =>
        forceDeadlock({ first: lockUser(founderId), second: lockCompanyRow(), fire: fireProbe('/__probe/deadlock-no-retry') }),
      );
      expect(outcome.status).toBe('fulfilled');
      expect((outcome as PromiseFulfilledResult<request.Response>).value.status).toBe(500);
      expect(retries).toEqual([]);
      expect(probeState.deadlockRuns).toHaveLength(1);
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'PROBE_RETRY' } })).toBe(0);
    });
  });

  describe('@RetryOnDeadlock(): one forced deadlock per lock path', () => {
    /**
     * The admin holds a SHARE lock on `audit_logs` (reads pass, inserts wait), then asks for the company row. Every route
     * below writes its audit row after it took the company lock and after its own writes, and none writes an audit row
     * before the lock, so attempt 1 parks on its audit insert holding the company lock and its writes: a real deadlock.
     * Only the domain writes made before that insert (project, user and invoice rows, `nextInvoiceNumber`, the version
     * bumps, the cancel status) are rolled back by it, so only their "once" could fail on a doubled run. The audit counts,
     * the cancel email and USER_HOME_PROJECT_ASSIGNED were never reached by attempt 1: they show the committed attempt
     * did its work once, not that attempt 1's was undone.
     */
    const lockAuditTable = () => Prisma.sql`LOCK TABLE "audit_logs" IN SHARE MODE`;

    /** Forces the deadlock on `fire`, asserts one retry, and returns the answer. */
    async function deadlocked(fire: () => request.Test): Promise<request.Response> {
      const { result: outcome, retries } = await withRetryLog(() =>
        forceDeadlock({ first: lockAuditTable(), second: lockCompanyRow(), fire: () => fire().then((r) => r) }),
      );
      expect(outcome.status).toBe('fulfilled');
      expect(retries).toHaveLength(1);
      return (outcome as PromiseFulfilledResult<request.Response>).value;
    }

    const audits = (action: string, entityId?: string) =>
      ctx.owner.auditLog.count({ where: { companyId, action, ...(entityId ? { entityId } : {}) } });
    /** A project made outside the API, so the founder's token (no home project) stays valid. */
    const project = (name = 'Site A') => ctx.owner.project.create({ data: { companyId, name } });

    it('POST /billing/cancel (BillingService.locked()): 200, cancelled once, one audit row, one email (T4 AfterCommitEffect)', async () => {
      const res = await deadlocked(() => bearer(http().post('/billing/cancel')).send({ confirm: true, reason: 'OTHER' }));
      expect(res.status).toBe(200);
      expect(await ctx.owner.subscription.findFirstOrThrow({ where: { companyId }, select: { status: true } })).toEqual({ status: 'CANCELLED' });
      expect(await audits('SUBSCRIPTION_CANCELLED')).toBe(1);
      // The effect of the committed attempt only: one email to the one manager.
      expect(fakeEmail().sent.map((m) => m.to)).toEqual(['founder@deadlock.test']);
    });

    it('POST /billing/checkout (locked() -> createInvoice): 201, one invoice, the invoice counter moved once, one INVOICE_CREATED', async () => {
      const res = await deadlocked(() => bearer(http().post('/billing/checkout')).send({ planId: 'BASIC', interval: 'MONTHLY' }));
      expect(res.status).toBe(201);
      const invoices = await ctx.owner.invoice.findMany({ where: { companyId }, select: { id: true, number: true } });
      expect(invoices).toEqual([{ id: res.body.id, number: res.body.number }]);
      // Attempt 1 took a number and rolled it back: the counter is one past the committed invoice's, not two.
      expect((await ctx.owner.company.findUniqueOrThrow({ where: { id: companyId }, select: { nextInvoiceNumber: true } })).nextInvoiceNumber).toBe(
        res.body.number + 1,
      );
      expect(await audits('INVOICE_CREATED', res.body.id)).toBe(1);
    });

    it('POST /projects (assertCanAddProject): 201, one project, one PROJECT_CREATED, the founder homed once', async () => {
      const res = await deadlocked(() => bearer(http().post('/projects')).send({ name: 'Retry Site' }));
      expect(res.status).toBe(201);
      expect(await ctx.owner.project.count({ where: { companyId } })).toBe(1);
      expect(await audits('PROJECT_CREATED', res.body.id)).toBe(1);
      expect(await audits('USER_HOME_PROJECT_ASSIGNED', founderId)).toBe(1);
      expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } })).homeProjectId).toBe(res.body.id);
    });

    it('PATCH /projects/:id with extraSeats (assertExtraSeatsFit): 200, the seats and the version written once, one PROJECT_UPDATED', async () => {
      const p = await project();
      const res = await deadlocked(() => bearer(http().patch(`/projects/${p.id}`)).send({ extraSeats: 2 }));
      expect(res.status).toBe(200);
      expect(await ctx.owner.project.findUniqueOrThrow({ where: { id: p.id }, select: { extraSeats: true, version: true } })).toEqual({
        extraSeats: 2,
        version: p.version + 1,
      });
      expect(await audits('PROJECT_UPDATED', p.id)).toBe(1);
    });

    it('POST /projects/:id/archive (the company lock, then the project row): 201, archived once, one PROJECT_ARCHIVED', async () => {
      const p = await project();
      const res = await deadlocked(() => bearer(http().post(`/projects/${p.id}/archive`)).send({}));
      expect(res.status).toBe(201);
      expect((await ctx.owner.project.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('ARCHIVED');
      expect(await audits('PROJECT_ARCHIVED', p.id)).toBe(1);
    });

    it('POST /projects/:id/restore (the company lock, then the project row): 201, active again, one PROJECT_RESTORED', async () => {
      const p = await project();
      await ctx.owner.project.update({ where: { id: p.id }, data: { status: 'ARCHIVED' } });
      const res = await deadlocked(() => bearer(http().post(`/projects/${p.id}/restore`)).send({}));
      expect(res.status).toBe(201);
      expect((await ctx.owner.project.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('ACTIVE');
      expect(await audits('PROJECT_RESTORED', p.id)).toBe(1);
    });

    it('POST /users (assertCanAddSeat): 201, one user, one USER_CREATED, and the answered password is the committed one', async () => {
      const p = await project();
      const res = await deadlocked(() =>
        bearer(http().post('/users')).send({ name: 'New Keeper', email: 'keeper@deadlock.test', role: 'STOREKEEPER', homeProjectId: p.id }),
      );
      expect(res.status).toBe(201);
      const users = await ctx.owner.user.findMany({ where: { email: 'keeper@deadlock.test' }, select: { id: true, passwordHash: true } });
      expect(users).toHaveLength(1);
      expect(await audits('USER_CREATED', users[0]!.id)).toBe(1);
      // Attempt 1 made (and hashed) its own password; only attempt 2's was stored and answered.
      expect(await new PasswordService().verify(users[0]!.passwordHash, res.body.temporaryPassword)).toBe(true);
      // M27 (D-198): the invite is the committed attempt's only: one link row, one email (AfterCommitEffect).
      expect(res.body.invited).toBe(true);
      expect(await ctx.owner.passwordResetToken.count({ where: { userId: users[0]!.id } })).toBe(1);
      expect(fakeEmail().sent.filter((m) => m.to === 'keeper@deadlock.test')).toHaveLength(1);
    });

    it.each([
      { route: 'reactivate', from: false, action: 'USER_REACTIVATED' },
      { route: 'deactivate', from: true, action: 'USER_DEACTIVATED' },
    ])('POST /users/:id/$route (UsersService.apply): 201, changed once, one $action', async ({ route, from, action }) => {
      const p = await project();
      const target = await ctx.owner.user.create({
        data: { companyId, role: 'STOREKEEPER', name: 'Keeper', email: `${route}@deadlock.test`, passwordHash: 'not-a-real-hash', homeProjectId: p.id, active: from },
      });
      const res = await deadlocked(() => bearer(http().post(`/users/${target.id}/${route}`)).send({}));
      expect(res.status).toBe(201);
      expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: target.id } })).active).toBe(!from);
      expect(await audits(action, target.id)).toBe(1);
    });

    it('PATCH /company with a currency (the CompanyService lock): 200, written once (one version bump), one COMPANY_UPDATED', async () => {
      const before = await ctx.owner.company.findUniqueOrThrow({ where: { id: companyId }, select: { currency: true, version: true } });
      // Only a currency change takes the lock, and only a real change is audited.
      const currency = before.currency === 'USD' ? 'KES' : 'USD';
      const res = await deadlocked(() => bearer(http().patch('/company')).send({ currency }));
      expect(res.status).toBe(200);
      expect(await ctx.owner.company.findUniqueOrThrow({ where: { id: companyId }, select: { currency: true, version: true } })).toEqual({
        currency,
        version: before.version + 1,
      });
      expect(await audits('COMPANY_UPDATED', companyId)).toBe(1);
    });

    it('POST /custom-fields (the CustomFieldsService lock): 201, one definition, one CUSTOM_FIELD_CREATED', async () => {
      const res = await deadlocked(() => bearer(http().post('/custom-fields')).send({ entity: 'ITEM', key: 'brand', labelEn: 'Brand', type: 'TEXT' }));
      expect(res.status).toBe(201);
      expect(await ctx.owner.fieldDefinition.count({ where: { companyId } })).toBe(1);
      expect(await audits('CUSTOM_FIELD_CREATED', res.body.id)).toBe(1);
    });
  });
});
