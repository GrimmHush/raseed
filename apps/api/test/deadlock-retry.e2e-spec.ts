import request from 'supertest';
import { createHmac, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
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
import type { TenantDb } from '../src/tenancy/tenant.extension';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { pgRejection } from './helpers/pg-error';
import { platformLogin } from './helpers/platform';

const PASSWORD = 'correct horse battery';
const DEVICE = 'device-deadlock';
const T0 = new Date('2027-03-01T08:00:00.000Z');
const ADMIN_EMAIL = 'ops@deadlock.test';
const ADMIN_PASSWORD = 'platform admin passphrase';

/**
 * M17 (M17-n, audit 11f): `runInTenant(..., { retryOnDeadlock: 1 })` re-runs the WHOLE tenant transaction once when
 * it dies of a deadlock (40P01 / P2034), on the `lockCompany` paths whose transaction has no outside effect before
 * its commit.
 *
 * Every case forces a REAL deadlock, not a mocked error code: the admin connection takes lock A, the app's transaction
 * takes the company lock (or the webhook's advisory lock) and parks on A, and only then does the admin connection ask
 * for what the app holds. The admin transaction raises its own `deadlock_timeout`, so the app's transaction (whose
 * timer started first, at the server's 1 s default) is always the one Postgres aborts.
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
    ctx = await createTestApp();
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
        await tx.$queryRaw(opts.first);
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
});
