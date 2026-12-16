import { PrismaClient } from '@prisma/client';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { pgRejection } from './helpers/pg-error';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';

/**
 * D-055: the fourth database role, raseed_platform. It reads companies, subscriptions,
 * invoices, payments and payment_attempts ACROSS tenants through explicit platform_directory
 * policies, reads plans, reads and appends to plan_prices (D-117), and reads and writes the platform-global payment_events and
 * platform_admins, and reads and appends to platform_audit_logs (M10 Task 5). M17c: it reads and appends to terms_versions
 * (the legal:publish CLI, C3) and reads terms_email_sends across tenants (the Resend webhook's lookup, C4). It writes no
 * tenant table and holds nothing on any other table.
 *
 * The role is opened here on its own URL rather than through PrismaService, whose field for it
 * may be named only in src/platform/platform-directory.service.ts (root .eslintrc.cjs).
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

    it('M17c (C3): reads and inserts terms_versions (the legal:publish CLI), but never updates or deletes', async () => {
      try {
        await platform.$executeRawUnsafe(`INSERT INTO terms_versions (${TERMS_COLUMNS}) VALUES ('2031-06-01', now(), false, ${TERMS_TEXTS})`);
        expect(await platform.$queryRaw<{ version: string }[]>`SELECT version FROM terms_versions`).toEqual([{ version: '2031-06-01' }]);
        for (const sql of [`UPDATE terms_versions SET "isMaterial" = true`, `DELETE FROM terms_versions`]) {
          const refusal = await pgRejection(platform.$executeRawUnsafe(sql));
          expect(refusal.code).toBe('42501');
        }
      } finally {
        await ctx.owner.$executeRawUnsafe(`DELETE FROM terms_versions WHERE version = '2031-06-01'`);
      }
    });

    it('M17c (C3): cannot back-date publishedAt, so a material version cannot skip its 30 days (trigger terms_versions_published_now)', async () => {
      try {
        // Back-dated 40 days with an effective date 10 days ahead: the server's publishedAt (now) makes it 10 days' notice.
        const refusal = await pgRejection(
          platform.$executeRawUnsafe(
            `INSERT INTO terms_versions (${TERMS_COLUMNS}, "publishedAt") VALUES ('2031-07-01', now() + interval '10 days', true, ${TERMS_TEXTS}, now() - interval '40 days')`,
          ),
        );
        expect(refusal.code).toBe('23514');
        await platform.$executeRawUnsafe(
          `INSERT INTO terms_versions (${TERMS_COLUMNS}, "publishedAt") VALUES ('2031-07-01', now() + interval '31 days', true, ${TERMS_TEXTS}, '2020-01-01T00:00:00Z')`,
        );
        const rows = await ctx.owner.$queryRaw<{ publishedAt: Date }[]>`SELECT "publishedAt" FROM terms_versions WHERE version = '2031-07-01'`;
        expect(Math.abs(rows[0]!.publishedAt.getTime() - Date.now())).toBeLessThan(5_000);
      } finally {
        await ctx.owner.$executeRawUnsafe(`DELETE FROM terms_versions WHERE version = '2031-07-01'`);
      }
    });

    it('M17c (C4): reads terms_email_sends across tenants, and cannot write it (42501)', async () => {
      await platform.$queryRawUnsafe(`SELECT "companyId" FROM terms_email_sends LIMIT 1`);
      for (const sql of [`UPDATE terms_email_sends SET "deliveryStatus" = 'x'`, `DELETE FROM terms_email_sends`]) {
        const refusal = await pgRejection(platform.$executeRawUnsafe(sql));
        expect(refusal.code).toBe('42501');
      }
    });

    it.each(['terms_acceptances', 'terms_banner_states', 'payment_refunds'])('M17c: holds nothing on %s (42501)', async (table) => {
      const refusal = await pgRejection(platform.$queryRawUnsafe(`SELECT 1 FROM ${table} LIMIT 1`));
      expect(refusal.code).toBe('42501');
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

    it('holds no privilege outside its twelve tables (catalog)', async () => {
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
        ['companies', 'invoices', 'payment_attempts', 'payment_events', 'payments', 'plan_prices', 'plans', 'platform_admins', 'platform_audit_logs', 'subscriptions', 'terms_email_sends', 'terms_versions'],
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
