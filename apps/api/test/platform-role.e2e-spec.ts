import { PrismaClient } from '@prisma/client';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { pgRejection } from './helpers/pg-error';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';

/**
 * D-055: the fourth database role, raseed_platform. It reads companies, subscriptions,
 * invoices, payments and payment_attempts ACROSS tenants through explicit platform_directory
 * policies, reads plans, reads and appends to plan_prices (D-117), and reads and writes the platform-global payment_events and
 * platform_admins, and reads and appends to platform_audit_logs (M10 Task 5). M17c: it reads and appends to terms_versions
 * (the legal:publish CLI, C3) and reads terms_email_sends across tenants (the Resend webhook's lookup, C4). M18 (T7, M18-c):
 * it reads the two count-only metrics rollups, company_activity_weeks and company_milestones, across tenants. It writes no
 * tenant table and holds nothing on any other table: thirteen tables in all.
 *
 * The role is opened here on its own URL rather than through PrismaService, whose field for it
 * may be named only in src/platform/platform-directory.service.ts (eslint-shared.cjs, apps/api/eslint.config.mjs).
 */
const platformUrl = process.env.TEST_PLATFORM_DATABASE_URL as string;

const TENANT_TABLES = ['companies', 'subscriptions', 'invoices', 'payments', 'payment_attempts'] as const;

describe('raseed_platform (D-055)', () => {
  let ctx: TestApp;
  let platform: PrismaClient;
  const ids = { a: '', b: '', invoiceA: '', invoiceB: '' };

  beforeAll(async () => {
    ctx = await createTestApp();
    platform = new PrismaClient({ datasourceUrl: platformUrl });
  });

  afterAll(async () => {
    await platform.$disconnect();
    await ctx.close();
  });

  beforeEach(async () => {
    await resetDb(ctx);
    // Arranged on the admin connection, outside RLS: two companies, one invoice and one payment
    // attempt each.
    for (const key of ['a', 'b'] as const) {
      const company = await ctx.owner.company.create({ data: { name: `Platform ${key}` } });
      const invoice = await ctx.owner.invoice.create({
        data: {
          companyId: company.id,
          number: 1,
          kind: 'SUBSCRIPTION',
          status: 'OPEN',
          amountKes: 3_000,
          effect: {},
          description: `Invoice ${key}`,
        },
      });
      await ctx.owner.paymentAttempt.create({
        data: { companyId: company.id, invoiceId: invoice.id, provider: 'fake', providerRef: `ref-${key}` },
      });
      ids[key] = company.id;
      ids[key === 'a' ? 'invoiceA' : 'invoiceB'] = invoice.id;
    }
  });

  describe('grants and policies', () => {
    it('sees the invoices of both companies, with no tenant context', async () => {
      const rows = await platform.$queryRaw<{ companyId: string }[]>`
        SELECT "companyId"::text AS "companyId" FROM invoices ORDER BY "companyId"`;
      expect(rows.map((r) => r.companyId).sort()).toEqual([ids.a, ids.b].sort());
    });

    it.each(TENANT_TABLES)('reads %s across tenants', async (table) => {
      await expect(platform.$queryRawUnsafe(`SELECT count(*) FROM ${table}`)).resolves.toBeDefined();
    });

    it('reads plans', async () => {
      const rows = await platform.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM plans`;
      expect(rows[0]?.n).toBeGreaterThan(0);
    });

    it.each(['movements', 'users', 'audit_logs', 'projects', 'items', 'sync_commands', 'password_reset_tokens', 'email_verification_tokens', 'user_mfa'])(
      'is refused SELECT on %s (42501)',
      async (table) => {
        const refusal = await pgRejection(platform.$queryRawUnsafe(`SELECT 1 FROM ${table} LIMIT 1`));
        expect(refusal.code).toBe('42501');
      },
    );

    // Each statement is valid apart from privilege, so the refusal is 42501 and not a parse,
    // column or constraint error that would pass for the wrong reason.
    it.each(TENANT_TABLES.flatMap((t) => [
      [t, `INSERT INTO ${t} DEFAULT VALUES`],
      [t, `UPDATE ${t} SET id = id`],
      [t, `DELETE FROM ${t}`],
    ]))('cannot write %s: %s', async (_table, sql) => {
      const refusal = await pgRejection(platform.$executeRawUnsafe(sql));
      expect(refusal.code).toBe('42501');
    });

    it('cannot write plans', async () => {
      const refusal = await pgRejection(platform.$executeRawUnsafe(`UPDATE plans SET id = id`));
      expect(refusal.code).toBe('42501');
    });

    it('reads and inserts plan_prices (the billing:set-price CLI, D-117), but never updates or deletes', async () => {
      const at = '2031-06-01T00:00:00Z';
      try {
        await platform.$executeRawUnsafe(
          `INSERT INTO plan_prices (id, "planId", "effectiveFrom", "monthlyPriceKes", "annualPriceKes", "extraSeatPriceKes",
             "extraProjectPriceKes", "monthlyPriceUsd", "annualPriceUsd", "extraSeatPriceUsd", "extraProjectPriceUsd", "createdBy")
           VALUES (gen_random_uuid(), 'BASIC', '${at}', 11000, 110000, 2000, 5000, 80, 800, 15, 40, 'cli:ops@example.com')`,
        );
        const rows = await platform.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM plan_prices WHERE "createdBy" = 'cli:ops@example.com'`;
        expect(rows[0]?.n).toBe(1);
        for (const sql of [`UPDATE plan_prices SET "monthlyPriceKes" = 1`, `DELETE FROM plan_prices`]) {
          const refusal = await pgRejection(platform.$executeRawUnsafe(sql));
          expect(refusal.code).toBe('42501');
        }
      } finally {
        await ctx.owner.$executeRawUnsafe(`DELETE FROM plan_prices WHERE "effectiveFrom" = '${at}'`);
      }
    });

    // D-117 residual risk, closed by migration 20261215130000 (trigger plan_prices_created_now): a rise reaches a company
    // created at or after its row's createdAt without notice, so the platform role must not be able to back-date it.
    it('cannot back-date a plan_prices row: the server stamps createdAt for the platform role', async () => {
      const at = '2031-07-01T00:00:00Z';
      try {
        await platform.$executeRawUnsafe(
          `INSERT INTO plan_prices (id, "planId", "effectiveFrom", "monthlyPriceKes", "annualPriceKes", "extraSeatPriceKes",
             "extraProjectPriceKes", "monthlyPriceUsd", "annualPriceUsd", "extraSeatPriceUsd", "extraProjectPriceUsd", "createdBy", "createdAt")
           VALUES (gen_random_uuid(), 'BASIC', '${at}', 11000, 110000, 2000, 5000, 80, 800, 15, 40, 'cli:ops@example.com', '2020-01-01T00:00:00Z')`,
        );
        const rows = await ctx.owner.$queryRawUnsafe<{ createdAt: Date }[]>(
          `SELECT "createdAt" FROM plan_prices WHERE "effectiveFrom" = '${at}'`,
        );
        expect(rows).toHaveLength(1);
        expect(Math.abs(rows[0]!.createdAt.getTime() - Date.now())).toBeLessThan(5_000);
      } finally {
        await ctx.owner.$executeRawUnsafe(`DELETE FROM plan_prices WHERE "effectiveFrom" = '${at}'`);
      }
    });

    it('the owner connection keeps a createdAt it supplies (fixtures and the runbook date rows on purpose)', async () => {
      const at = '2031-08-01T00:00:00Z';
      try {
        await ctx.owner.$executeRawUnsafe(
          `INSERT INTO plan_prices (id, "planId", "effectiveFrom", "monthlyPriceKes", "annualPriceKes", "extraSeatPriceKes",
             "extraProjectPriceKes", "monthlyPriceUsd", "annualPriceUsd", "extraSeatPriceUsd", "extraProjectPriceUsd", "createdBy", "createdAt")
           VALUES (gen_random_uuid(), 'BASIC', '${at}', 11000, 110000, 2000, 5000, 80, 800, 15, 40, 'migration', '2020-01-01T00:00:00Z')`,
        );
        const rows = await ctx.owner.$queryRawUnsafe<{ createdAt: Date }[]>(
          `SELECT "createdAt" FROM plan_prices WHERE "effectiveFrom" = '${at}'`,
        );
        expect(rows[0]?.createdAt.toISOString()).toBe('2020-01-01T00:00:00.000Z');
      } finally {
        await ctx.owner.$executeRawUnsafe(`DELETE FROM plan_prices WHERE "effectiveFrom" = '${at}'`);
      }
    });

    const TERMS_COLUMNS = `version, "effectiveAt", "isMaterial", "summaryEn", "summaryAr", "bodyEn", "bodyAr", "createdBy"`;
    const TERMS_TEXTS = `'s', 'م', 'b', 'ب', 'cli:ops'`;
    /** Today in Africa/Nairobi (UTC+3, no DST): a version label may not be dated after its publication day (I3). */
    const today = () => new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const insertVersion = (version: string, effective = 'now()', material = false) =>
      platform.$executeRawUnsafe(`INSERT INTO terms_versions (${TERMS_COLUMNS}) VALUES ('${version}', ${effective}, ${material}, ${TERMS_TEXTS})`);

    it('M17c (C3): reads and inserts terms_versions (the legal:publish CLI), but never updates or deletes', async () => {
      const v = today();
      await insertVersion(v);
      expect(await platform.$queryRaw<{ version: string }[]>`SELECT version FROM terms_versions`).toEqual([{ version: v }]);
      for (const sql of [`UPDATE terms_versions SET "isMaterial" = true`, `DELETE FROM terms_versions`]) {
        const refusal = await pgRejection(platform.$executeRawUnsafe(sql));
        expect(refusal.code).toBe('42501');
      }
    });

    it('M17c (C3): cannot back-date publishedAt, so a material version cannot skip its 30 days (trigger terms_versions_published_now)', async () => {
      const v = today();
      // Back-dated 40 days with an effective date 10 days ahead: the server's publishedAt (now) makes it 10 days' notice.
      const refusal = await pgRejection(
        platform.$executeRawUnsafe(
          `INSERT INTO terms_versions (${TERMS_COLUMNS}, "publishedAt") VALUES ('${v}', now() + interval '10 days', true, ${TERMS_TEXTS}, now() - interval '40 days')`,
        ),
      );
      expect(refusal.code).toBe('23514');
      await platform.$executeRawUnsafe(
        `INSERT INTO terms_versions (${TERMS_COLUMNS}, "publishedAt") VALUES ('${v}', now() + interval '31 days', true, ${TERMS_TEXTS}, '2020-01-01T00:00:00Z')`,
      );
      const rows = await ctx.owner.$queryRaw<{ publishedAt: Date }[]>`SELECT "publishedAt" FROM terms_versions WHERE version = ${v}`;
      expect(Math.abs(rows[0]!.publishedAt.getTime() - Date.now())).toBeLessThan(5_000);
    });

    // Fix round 1 (M6, I3): the database holds the publishing rules for the platform role, under a lock.
    it('M17c (M6): versions only increase, and a new one never takes effect before the latest (trigger terms_versions_rules)', async () => {
      const v = today();
      await insertVersion(`${v}.2`, `now() + interval '5 days'`);
      for (const [version, effective] of [[`${v}.1`, `now() + interval '6 days'`], [`${v}.2`, `now() + interval '6 days'`], [`${v}.3`, `now() + interval '4 days'`]] as const) {
        const refusal = await pgRejection(insertVersion(version, effective));
        expect({ version, code: refusal.code }).toEqual({ version, code: '23514' });
        expect(refusal.message).toMatch(/terms_versions_(increasing|not_before_latest)/);
      }
      await insertVersion(`${v}.3`, `now() + interval '5 days'`);
      expect(await ctx.owner.termsVersion.count()).toBe(2);
    });

    it('M17c (Task 2 review M8): a minor version cannot follow a material one that is not yet in effect (trigger terms_versions_rules)', async () => {
      const v = today();
      await insertVersion(`${v}.1`, `now() + interval '31 days'`, true);
      const refusal = await pgRejection(insertVersion(`${v}.2`, `now() + interval '32 days'`));
      expect(refusal.code).toBe('23514');
      expect(refusal.message).toMatch(/terms_versions_material_pending/);
      await insertVersion(`${v}.2`, `now() + interval '32 days'`, true);
      expect(await ctx.owner.termsVersion.count()).toBe(2);
    });

    it('M17c (I3): refuses a label dated after the publication day (Africa/Nairobi), or an impossible date', async () => {
      const tomorrow = new Date(Date.now() + 27 * 60 * 60 * 1000).toISOString().slice(0, 10);
      for (const version of [tomorrow, '2072-01-01', '2027-02-30']) {
        const refusal = await pgRejection(insertVersion(version));
        expect({ version, code: refusal.code }).toEqual({ version, code: '23514' });
        expect(refusal.message).toMatch(/terms_versions_label_date/);
      }
      // An earlier day is allowed (published late), and the owner (fixtures, runbook SQL) is not held to the rules.
      await insertVersion('2026-01-01');
      await ctx.owner.$executeRawUnsafe(`INSERT INTO terms_versions (${TERMS_COLUMNS}) VALUES ('2025-01-01', now(), false, ${TERMS_TEXTS})`);
      expect(await ctx.owner.termsVersion.count()).toBe(2);
    });

    it('M17c (C4, M3, M4): reads id, companyId and providerMessageId of terms_email_sends in every company, nothing else, and writes nothing', async () => {
      const v = today();
      await ctx.owner.$executeRawUnsafe(`INSERT INTO terms_versions (${TERMS_COLUMNS}) VALUES ('${v}', now(), false, ${TERMS_TEXTS})`);
      for (const key of ['a', 'b'] as const) {
        const user = await ctx.owner.user.create({ data: { companyId: ids[key], role: 'MANAGEMENT', name: `M ${key}`, passwordHash: 'x' } });
        await ctx.owner.termsEmailSend.create({ data: { companyId: ids[key], userId: user.id, version: v, locale: 'en', providerMessageId: `msg-${key}` } });
      }
      const rows = await platform.$queryRaw<{ companyId: string; providerMessageId: string }[]>`
        SELECT id, "companyId"::text AS "companyId", "providerMessageId" FROM terms_email_sends ORDER BY "providerMessageId"`;
      expect(rows.map((r) => [r.companyId, r.providerMessageId])).toEqual([[ids.a, 'msg-a'], [ids.b, 'msg-b']]);
      for (const sql of [
        `SELECT "userId" FROM terms_email_sends`,
        `SELECT locale FROM terms_email_sends`,
        `SELECT * FROM terms_email_sends`,
        `UPDATE terms_email_sends SET "deliveryStatus" = 'x'`,
        `DELETE FROM terms_email_sends`,
      ]) {
        const refusal = await pgRejection(platform.$queryRawUnsafe(sql));
        expect({ sql, code: refusal.code }).toEqual({ sql, code: '42501' });
      }
      // The Resend webhook's lookup (cross-tenant call 30) reads only those columns.
      const directory = ctx.app.get(PlatformDirectoryService);
      expect(await directory.findTermsEmailSendCompany('msg-b')).toBe(ids.b);
    });

    it.each(['terms_acceptances', 'terms_banner_states', 'payment_refunds'])('M17c: holds nothing on %s (42501)', async (table) => {
      const refusal = await pgRejection(platform.$queryRawUnsafe(`SELECT 1 FROM ${table} LIMIT 1`));
      expect(refusal.code).toBe('42501');
    });

    it('M31 (D-201): finds the company of a Paddle reference, transaction or subscription, and reads nothing else of them', async () => {
      await ctx.owner.providerTransactionRecord.create({ data: { companyId: ids.a, provider: 'paddle', status: 'OPEN', reference: 'rsd_1', transactionId: 'txn_1', requested: {} } });
      await ctx.owner.providerSubscription.create({ data: { companyId: ids.b, provider: 'paddle', subscriptionId: 'sub_1', customerId: 'ctm_1', status: 'active', items: [], lastEventAt: new Date() } });
      expect(await platform.$queryRaw`SELECT "companyId"::text AS "companyId" FROM provider_transactions WHERE provider = 'paddle' AND (reference = 'rsd_1' OR "transactionId" = 'txn_1')`).toEqual([{ companyId: ids.a }]);
      expect(await platform.$queryRaw`SELECT "companyId"::text AS "companyId" FROM provider_subscriptions WHERE provider = 'paddle' AND "subscriptionId" = 'sub_1'`).toEqual([{ companyId: ids.b }]);
      for (const sql of [
        `SELECT "totalMinor" FROM provider_transactions`,
        `SELECT "customerId" FROM provider_subscriptions`,
        `UPDATE provider_subscriptions SET status = 'canceled'`,
        `DELETE FROM provider_transactions`,
        `SELECT 1 FROM provider_adjustments`,
      ]) {
        const refusal = await pgRejection(platform.$queryRawUnsafe(sql));
        expect({ sql, code: refusal.code }).toEqual({ sql, code: '42501' });
      }
    });

    it('holds nothing on billing_notices (42501)', async () => {
      const refusal = await pgRejection(platform.$queryRawUnsafe(`SELECT 1 FROM billing_notices LIMIT 1`));
      expect(refusal.code).toBe('42501');
    });

    it('reads, inserts and updates payment_events and platform_admins, but never deletes', async () => {
      await platform.$executeRaw`
        INSERT INTO payment_events (provider, "eventId", outcome, "updatedAt") VALUES ('fake', 'e-1', 'RECEIVED', now())`;
      expect(await platform.$executeRaw`UPDATE payment_events SET outcome = 'APPLIED' WHERE "eventId" = 'e-1'`).toBe(1);
      await platform.$executeRaw`
        INSERT INTO platform_admins (id, email, name, "passwordHash") VALUES (gen_random_uuid(), 'ops@example.com', 'Ops', 'x')`;
      expect(await platform.$executeRaw`UPDATE platform_admins SET name = 'Ops 2'`).toBe(1);
      for (const table of ['payment_events', 'platform_admins']) {
        const refusal = await pgRejection(platform.$executeRawUnsafe(`DELETE FROM ${table}`));
        expect(refusal.code).toBe('42501');
      }
    });

    it('M18 (M18-c): reads company_activity_weeks and company_milestones in every company, and writes neither', async () => {
      for (const key of ['a', 'b'] as const) {
        await ctx.owner.companyActivityWeek.create({ data: { companyId: ids[key], weekStart: new Date('2027-03-08T00:00:00Z'), movements: key === 'a' ? 1 : 2, computedAt: new Date() } });
        await ctx.owner.companyMilestone.create({ data: { companyId: ids[key], firstMovementAt: new Date() } });
      }
      const weeks = await platform.$queryRaw<{ companyId: string; movements: number }[]>`
        SELECT "companyId"::text AS "companyId", movements FROM company_activity_weeks ORDER BY movements`;
      expect(weeks).toEqual([{ companyId: ids.a, movements: 1 }, { companyId: ids.b, movements: 2 }]);
      const milestones = await platform.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM company_milestones`;
      expect(milestones[0]?.n).toBe(2);
      for (const sql of [
        `UPDATE company_activity_weeks SET movements = 0`,
        `DELETE FROM company_activity_weeks`,
        `INSERT INTO company_activity_weeks ("companyId", "weekStart", "computedAt") VALUES ('${ids.a}', '2027-03-15', now())`,
        `UPDATE company_milestones SET "activatedAt" = now()`,
        `DELETE FROM company_milestones`,
      ]) {
        const refusal = await pgRejection(platform.$executeRawUnsafe(sql));
        expect({ sql, code: refusal.code }).toEqual({ sql, code: '42501' });
      }
    });

    it('holds no table-wide privilege outside its thirteen tables (catalog; terms_email_sends is three columns)', async () => {
      const rows = await ctx.owner.$queryRaw<{ relname: string }[]>`
        SELECT c.relname::text AS relname
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
          AND (has_table_privilege('raseed_platform', c.oid, 'SELECT')
            OR has_table_privilege('raseed_platform', c.oid, 'INSERT')
            OR has_table_privilege('raseed_platform', c.oid, 'UPDATE')
            OR has_table_privilege('raseed_platform', c.oid, 'DELETE')
            OR has_table_privilege('raseed_platform', c.oid, 'TRUNCATE'))
        ORDER BY 1`;
      expect(rows.map((r) => r.relname)).toEqual(
        [
          'companies',
          'company_activity_weeks',
          'company_milestones',
          'invoices',
          'payment_attempts',
          'payment_events',
          'payments',
          'plan_prices',
          'plans',
          'platform_admins',
          'platform_audit_logs',
          'subscriptions',
          'terms_versions',
        ],
      );
    });

    it('is a plain login role: not a superuser, no BYPASSRLS, cannot create roles or databases', async () => {
      const [role] = await ctx.owner.$queryRaw<
        { rolsuper: boolean; rolbypassrls: boolean; rolcreaterole: boolean; rolcreatedb: boolean; rolcanlogin: boolean }[]
      >`SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolcanlogin FROM pg_roles WHERE rolname = 'raseed_platform'`;
      expect(role).toEqual({ rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false, rolcanlogin: true });
    });
  });

  describe('PlatformDirectoryService', () => {
    let directory: PlatformDirectoryService;
    beforeAll(() => {
      directory = ctx.app.get(PlatformDirectoryService);
    });

    it('findAttemptByRef finds an attempt of company B with no tenant context', async () => {
      await expect(directory.findAttemptByRef('fake', 'ref-b')).resolves.toEqual({ companyId: ids.b, invoiceId: ids.invoiceB });
    });

    it('findAttemptByRef answers null for an unknown reference, and keys on the provider too', async () => {
      await expect(directory.findAttemptByRef('fake', 'nope')).resolves.toBeNull();
      await expect(directory.findAttemptByRef('mpesa', 'ref-b')).resolves.toBeNull();
    });

    it('recordEvent inserts once and reports a duplicate (provider, eventId) as not inserted', async () => {
      const event = { provider: 'fake', eventId: 'evt-1', reference: 'ref-a', outcome: 'RECEIVED' };
      await expect(directory.recordEvent(event)).resolves.toEqual({ inserted: true });
      await expect(directory.recordEvent({ ...event, outcome: 'IGNORED' })).resolves.toEqual({ inserted: false });
      // The duplicate did not overwrite the first row.
      const rows = await ctx.owner.paymentEvent.findMany();
      expect(rows).toEqual([expect.objectContaining({ provider: 'fake', eventId: 'evt-1', reference: 'ref-a', outcome: 'RECEIVED' })]);
      // The same event id from another provider is a different event.
      await expect(directory.recordEvent({ ...event, provider: 'mpesa' })).resolves.toEqual({ inserted: true });
    });

    it('recordEvent accepts a null reference', async () => {
      await expect(directory.recordEvent({ provider: 'fake', eventId: 'evt-2', reference: null, outcome: 'IGNORED' }))
        .resolves.toEqual({ inserted: true });
    });

    it('updateEventOutcome changes only that event', async () => {
      await directory.recordEvent({ provider: 'fake', eventId: 'evt-1', reference: 'ref-a', outcome: 'RECEIVED' });
      await directory.recordEvent({ provider: 'fake', eventId: 'evt-2', reference: 'ref-b', outcome: 'RECEIVED' });
      await directory.updateEventOutcome('fake', 'evt-1', 'APPLIED');
      const rows = await ctx.owner.paymentEvent.findMany({ orderBy: { eventId: 'asc' } });
      expect(rows.map((r) => [r.eventId, r.outcome])).toEqual([['evt-1', 'APPLIED'], ['evt-2', 'RECEIVED']]);
    });

    it('updateEventOutcome throws for an event that was never recorded (the webhook flow records RECEIVED first)', async () => {
      await expect(directory.updateEventOutcome('fake', 'never-recorded', 'APPLIED')).rejects.toThrow(/never-recorded/);
      expect(await ctx.owner.paymentEvent.count()).toBe(0);
    });
  });
});
