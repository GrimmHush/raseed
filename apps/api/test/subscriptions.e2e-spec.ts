import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { DAY_MS, UNVERIFIED_TRIAL_DAYS } from '@raseed/shared';
import { randomUUID } from 'node:crypto';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { pgRejection } from './helpers/pg-error';

const signup = {
  companyName: 'Clockwork Builders',
  name: 'Amina',
  email: 'amina@example.com',
  password: 'correct horse battery',
  locale: 'en',
};

describe('subscription state machine on the injectable clock (D-048)', () => {
  let ctx: TestApp;
  let token: string;
  let companyId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    const res = await request(ctx.app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
    token = res.body.accessToken;
    companyId = res.body.company.id;
  });

  const me = async () =>
    (await request(ctx.app.getHttpServer()).get('/me').set('Authorization', `Bearer ${token}`).expect(200)).body;
  const statusAudits = () =>
    ctx.owner.auditLog.findMany({ where: { companyId, action: 'SUBSCRIPTION_STATUS_CHANGED' }, orderBy: { at: 'asc' } });

  // M11 Task 4 (Ruling M11-a): until the signup email is verified the trial is 3 days (email-verification.e2e-spec.ts
  // covers the 7-day one a verification restores).
  it('signup takes the trial end from the clock: exactly 3 x 24 h after the clock reads (unverified)', async () => {
    await resetDb(ctx);
    const start = new Date('2027-03-01T08:00:00.000Z');
    ctx.clock.set(start);
    const res = await request(ctx.app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
    const sub = await ctx.owner.subscription.findFirstOrThrow({ where: { companyId: res.body.company.id } });
    expect(sub.trialEndsAt?.toISOString()).toBe(new Date(start.getTime() + UNVERIFIED_TRIAL_DAYS * DAY_MS).toISOString());
  });

  it('reports TRIALING right after signup, and writes nothing', async () => {
    expect((await me()).company.subscription.status).toBe('TRIALING');
    expect(await statusAudits()).toHaveLength(0);
  });

  it('is still TRIALING 1 ms before the trial end', async () => {
    const sub = await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } });
    ctx.clock.set(new Date(sub.trialEndsAt!.getTime() - 1));
    expect((await me()).company.subscription.status).toBe('TRIALING');
    expect((await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } })).status).toBe('TRIALING');
  });

  it('3 days on (unverified), /me reports READ_ONLY, the row is written through and audited once with a system actor', async () => {
    ctx.clock.advance(UNVERIFIED_TRIAL_DAYS * DAY_MS);
    expect((await me()).company.subscription.status).toBe('READ_ONLY');

    const sub = await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } });
    expect(sub.status).toBe('READ_ONLY');
    expect(sub.graceEndsAt).toBeNull();

    const audits = await statusAudits();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      entity: 'Subscription',
      entityId: sub.id,
      actorId: null,
      before: { status: 'TRIALING', graceEndsAt: null },
      after: { status: 'READ_ONLY', graceEndsAt: null, source: 'clock' },
    });

    // The next request finds the row already right: no second write, no second audit.
    expect((await me()).company.subscription.status).toBe('READ_ONLY');
    expect(await statusAudits()).toHaveLength(1);
  });

  it('a lapsed paid period moves to GRACE with its grace end, then READ_ONLY after 5 days', async () => {
    const periodEndsAt = new Date('2027-06-01T00:00:00.000Z');
    await ctx.owner.subscription.update({ where: { companyId }, data: { status: 'ACTIVE', periodEndsAt, trialEndsAt: null } });

    ctx.clock.set(periodEndsAt);
    expect((await me()).company.subscription.status).toBe('GRACE');
    let sub = await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } });
    expect(sub).toMatchObject({ status: 'GRACE', graceEndsAt: new Date(periodEndsAt.getTime() + 5 * DAY_MS) });

    ctx.clock.set(new Date(periodEndsAt.getTime() + 5 * DAY_MS));
    expect((await me()).company.subscription.status).toBe('READ_ONLY');
    sub = await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } });
    expect(sub.status).toBe('READ_ONLY');
    expect((await statusAudits()).map((a) => (a.after as { status: string }).status)).toEqual(['GRACE', 'READ_ONLY']);
  });
});

describe('billing tables: tenancy and grants (D-050, A7)', () => {
  let ctx: TestApp;
  let app: PrismaClient;
  let auth: PrismaClient;
  const companyA = randomUUID();
  const companyB = randomUUID();
  const invoiceA = randomUUID();

  const asCompany = <T>(companyId: string, fn: (tx: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0]) => Promise<T>) =>
    app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
      return fn(tx);
    });

  beforeAll(async () => {
    ctx = await createTestApp();
    app = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL });
    auth = new PrismaClient({ datasourceUrl: process.env.TEST_AUTH_DATABASE_URL });
  });
  afterAll(async () => {
    await Promise.all([app.$disconnect(), auth.$disconnect()]);
    await ctx.close();
  });

  beforeEach(async () => {
    await resetDb(ctx);
    // Arranged as the superuser, which bypasses RLS.
    await ctx.owner.company.createMany({ data: [{ id: companyA, name: 'A' }, { id: companyB, name: 'B' }] });
    await ctx.owner.invoice.create({
      data: { id: invoiceA, companyId: companyA, number: 1, kind: 'SUBSCRIPTION', status: 'OPEN', amountKes: 5000, effect: {}, description: 'Basic, monthly' },
    });
    await ctx.owner.payment.create({
      data: { companyId: companyA, invoiceId: invoiceA, amountKes: 5000, method: 'MPESA', paidAt: new Date() },
    });
    await ctx.owner.paymentAttempt.create({
      data: { companyId: companyA, invoiceId: invoiceA, provider: 'mpesa', providerRef: `ref-${randomUUID()}` },
    });
  });

  it.each(['invoices', 'payments', 'payment_attempts'])('%s: company B sees none of company A rows; A sees its own', async (table) => {
    const count = (companyId: string) =>
      asCompany(companyId, async (tx) => (await tx.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM ${table}`))[0]!.n);
    expect(await count(companyB)).toBe(0);
    expect(await count(companyA)).toBe(1);
    // No context at all: nothing.
    expect((await app.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM ${table}`))[0]!.n).toBe(0);
  });

  it('refuses an invoice written under one company for another', async () => {
    const refusal = await pgRejection(
      asCompany(companyB, (tx) =>
        tx.$executeRaw`INSERT INTO invoices (id, "companyId", number, kind, status, "amountKes", effect, description)
                       VALUES (gen_random_uuid(), ${companyA}::uuid, 2, 'SUBSCRIPTION', 'OPEN', 1, '{}', 'smuggled')`,
      ),
    );
    expect(refusal.message).toMatch(/row-level security/i);
  });

  it('raseed_app cannot UPDATE or DELETE payments, even its own company rows', async () => {
    for (const sql of [`UPDATE payments SET note = 'tampered'`, `DELETE FROM payments`]) {
      const refusal = await pgRejection(asCompany(companyA, (tx) => tx.$executeRawUnsafe(sql)));
      expect(refusal.code).toBe('42501');
    }
  });

  it('raseed_app may UPDATE an invoice but never DELETE one; payment_attempts are insert-only', async () => {
    expect(await asCompany(companyA, (tx) => tx.$executeRaw`UPDATE invoices SET status = 'VOID', "voidedAt" = now()`)).toBe(1);
    for (const sql of [`DELETE FROM invoices`, `UPDATE payment_attempts SET provider = 'x'`, `DELETE FROM payment_attempts`]) {
      const refusal = await pgRejection(asCompany(companyA, (tx) => tx.$executeRawUnsafe(sql)));
      expect(refusal.code).toBe('42501');
    }
  });

  describe('payment_attempt_outcomes (M15, C14, C21, D-123)', () => {
    const attemptA = randomUUID();
    const attemptB = randomUUID();
    const invoiceB = randomUUID();
    const insertOutcome = (companyId: string, attemptId: string, extra = '') =>
      asCompany(companyId, (tx) =>
        tx.$executeRawUnsafe(
          `INSERT INTO payment_attempt_outcomes ("attemptId", "companyId", outcome, source) VALUES ('${attemptId}', '${companyId}', 'FAILED', 'VERIFY') ${extra}`,
        ),
      );

    beforeEach(async () => {
      await ctx.owner.paymentAttempt.create({ data: { id: attemptA, companyId: companyA, invoiceId: invoiceA, provider: 'fake', providerRef: `ref-${randomUUID()}`, method: 'MPESA' } });
      await ctx.owner.invoice.create({
        data: { id: invoiceB, companyId: companyB, number: 1, kind: 'SUBSCRIPTION', status: 'OPEN', amountKes: 5000, effect: {}, description: 'Basic, monthly' },
      });
      await ctx.owner.paymentAttempt.create({ data: { id: attemptB, companyId: companyB, invoiceId: invoiceB, provider: 'fake', providerRef: `ref-${randomUUID()}` } });
    });

    it('is insert-only for raseed_app: one row per attempt, a second writer inserts nothing (ON CONFLICT DO NOTHING)', async () => {
      expect(await insertOutcome(companyA, attemptA)).toBe(1);
      expect(await insertOutcome(companyA, attemptA, 'ON CONFLICT DO NOTHING')).toBe(0);
      for (const sql of [`UPDATE payment_attempt_outcomes SET reason = 'x'`, `DELETE FROM payment_attempt_outcomes`, `UPDATE payment_attempts SET method = 'CARD'`]) {
        const refusal = await pgRejection(asCompany(companyA, (tx) => tx.$executeRawUnsafe(sql)));
        expect(refusal.code).toBe('42501');
      }
    });

    it('company B sees none of company A outcomes, and none without a context', async () => {
      await insertOutcome(companyA, attemptA);
      const count = (companyId: string) =>
        asCompany(companyId, async (tx) => (await tx.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM payment_attempt_outcomes`))[0]!.n);
      expect(await count(companyB)).toBe(0);
      expect(await count(companyA)).toBe(1);
      expect((await app.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM payment_attempt_outcomes`))[0]!.n).toBe(0);
    });

    it("refuses an outcome naming another company's attempt (composite FK, D-014) and one written for another company (RLS)", async () => {
      // As the superuser (no RLS): only the composite foreign key can refuse it.
      const fk = await pgRejection(
        ctx.owner.$executeRawUnsafe(`INSERT INTO payment_attempt_outcomes ("attemptId", "companyId", outcome, source) VALUES ('${attemptB}', '${companyA}', 'FAILED', 'VERIFY')`),
      );
      expect(fk.code).toBe('23503');
      expect(await ctx.owner.$executeRawUnsafe(`INSERT INTO payment_attempt_outcomes ("attemptId", "companyId", outcome, source) VALUES ('${attemptB}', '${companyB}', 'FAILED', 'VERIFY')`)).toBe(1);
      // Under company B's context, a row for company A's own attempt: the policy's WITH CHECK refuses it.
      const rls = await pgRejection(
        asCompany(companyB, (tx) =>
          tx.$executeRawUnsafe(`INSERT INTO payment_attempt_outcomes ("attemptId", "companyId", outcome, source) VALUES ('${attemptA}', '${companyA}', 'FAILED', 'VERIFY')`),
        ),
      );
      expect(rls.message).toMatch(/row-level security/i);
    });

    it('CHECKs: outcome FAILED only, source INITIATE | VERIFY | WEBHOOK, method MPESA | CARD, country two capitals', async () => {
      for (const sql of [
        `INSERT INTO payment_attempt_outcomes ("attemptId", "companyId", outcome, source) VALUES ('${attemptA}', '${companyA}', 'PAID', 'VERIFY')`,
        `INSERT INTO payment_attempt_outcomes ("attemptId", "companyId", outcome, source) VALUES ('${attemptA}', '${companyA}', 'FAILED', 'CLIENT')`,
        `UPDATE payment_attempts SET method = 'BANK' WHERE id = '${attemptA}'`,
        `UPDATE companies SET country = 'ke' WHERE id = '${companyA}'`,
        `UPDATE companies SET country = 'K1' WHERE id = '${companyA}'`,
      ]) {
        expect((await pgRejection(ctx.owner.$executeRawUnsafe(sql))).code).toBe('23514');
      }
    });

    it('raseed_auth holds nothing on it', async () => {
      expect((await pgRejection(auth.$queryRawUnsafe(`SELECT 1 FROM payment_attempt_outcomes LIMIT 1`))).code).toBe('42501');
    });
  });

  it.each(['payment_events', 'platform_admins'])('%s is out of reach of raseed_app and raseed_auth', async (table) => {
    for (const client of [app, auth]) {
      const refusal = await pgRejection(client.$queryRawUnsafe(`SELECT 1 FROM ${table} LIMIT 1`));
      expect(refusal.code).toBe('42501');
    }
  });

  it('raseed_app holds UPDATE on subscriptions (the clock write-through)', async () => {
    const [row] = await ctx.owner.$queryRaw<{ upd: boolean }[]>`SELECT has_table_privilege('raseed_app', 'subscriptions', 'UPDATE') AS upd`;
    expect(row?.upd).toBe(true);
  });
});
