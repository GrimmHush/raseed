import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  deleteLedgerFixture,
  insertLedgerFixture,
  insertM3aFixture,
  insertStockCountFixture,
  insertTransferFixture,
  type LedgerFixture,
  type M3aFixture,
  type TransferFixture,
} from './helpers/ledger-fixture';
import { pgRejection } from './helpers/pg-error';

// Superuser: arranges fixtures and inspects the catalog across tenants. Never
// application traffic. The schema owner (raseed_owner) is tested separately.
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
const ownerUrl = process.env.TEST_MIGRATION_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_URL;
const authUrl = process.env.TEST_AUTH_DATABASE_URL;

describe('Postgres Row Level Security', () => {
  let admin: PrismaClient;
  let owner: PrismaClient;
  let app: PrismaClient;
  const companyA = randomUUID();
  const companyB = randomUUID();

  beforeAll(async () => {
    admin = new PrismaClient({ datasourceUrl: adminUrl });
    owner = new PrismaClient({ datasourceUrl: ownerUrl });
    app = new PrismaClient({ datasourceUrl: appUrl });
    // Seeded as the superuser, which bypasses RLS.
    for (const [id, name] of [[companyA, 'A'], [companyB, 'B']] as const) {
      await admin.$transaction(async (tx) => {
        await tx.$executeRaw`INSERT INTO companies (id, name, "defaultLocale", "createdAt", "updatedAt")
                             VALUES (${id}::uuid, ${name}, 'ar', now(), now())`;
        await tx.$executeRaw`INSERT INTO projects (id, "companyId", name, status, "extraSeats",
                               "storekeeperCanEnterPrices", "requireApprovalOverPlan", "createdAt", "updatedAt")
                             VALUES (gen_random_uuid(), ${id}::uuid, ${'Site ' + name}, 'ACTIVE', 0, false, false, now(), now())`;
      });
    }
  });

  afterAll(async () => {
    for (const id of [companyA, companyB]) {
      await admin.$transaction(async (tx) => {
        await tx.$executeRaw`DELETE FROM projects WHERE "companyId" = ${id}::uuid`;
        await tx.$executeRaw`DELETE FROM companies WHERE id = ${id}::uuid`;
      });
    }
    await Promise.all([admin.$disconnect(), owner.$disconnect(), app.$disconnect()]);
  });

  it('returns no rows when no company context is set', async () => {
    const rows = await app.$queryRaw<unknown[]>`SELECT id FROM projects`;
    expect(rows).toHaveLength(0);
  });

  it('returns only the scoped company rows', async () => {
    const rows = await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
      return tx.$queryRaw<{ companyId: string }[]>`SELECT "companyId" FROM projects`;
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.companyId).toBe(companyA);
  });

  it('hides another company rows even when its id is named explicitly', async () => {
    const rows = await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
      return tx.$queryRaw<unknown[]>`SELECT id FROM projects WHERE "companyId" = ${companyB}::uuid`;
    });
    expect(rows).toHaveLength(0);
  });

  it('refuses to insert a row belonging to another company', async () => {
    await expect(
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
        await tx.$executeRaw`INSERT INTO projects (id, "companyId", name, status, "extraSeats",
                               "storekeeperCanEnterPrices", "requireApprovalOverPlan", "createdAt", "updatedAt")
                             VALUES (gen_random_uuid(), ${companyB}::uuid, 'Smuggled', 'ACTIVE', 0, false, false, now(), now())`;
      }),
    ).rejects.toThrow(/row-level security/i);
  });

  it('cannot update or delete another company rows', async () => {
    const affected = await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
      const updated = await tx.$executeRaw`UPDATE projects SET name = 'hijacked' WHERE "companyId" = ${companyB}::uuid`;
      const deleted = await tx.$executeRaw`DELETE FROM projects WHERE "companyId" = ${companyB}::uuid`;
      return { updated, deleted };
    });
    expect(affected).toEqual({ updated: 0, deleted: 0 });
  });

  it('does not leak the context across transactions on a pooled connection', async () => {
    await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
      expect(await tx.$queryRaw<unknown[]>`SELECT id FROM projects`).toHaveLength(1);
    });
    // set_config(..., true) is transaction-local, so the next statement on the
    // same pooled connection must see nothing.
    expect(await app.$queryRaw<unknown[]>`SELECT id FROM projects`).toHaveLength(0);
  });

  it('fails closed for the schema owner too: FORCE binds a non-superuser owner', async () => {
    // raseed_owner owns every table. Without FORCE ROW LEVEL SECURITY it would
    // bypass the policies, which is exactly what a careless DATABASE_URL does.
    expect(await owner.$queryRaw<unknown[]>`SELECT id FROM projects`).toHaveLength(0);
    const updated = await owner.$executeRaw`UPDATE projects SET name = 'hijacked' WHERE "companyId" = ${companyB}::uuid`;
    expect(updated).toBe(0);
    const [row] = await admin.$queryRaw<{ name: string }[]>`SELECT name FROM projects WHERE "companyId" = ${companyB}::uuid`;
    expect(row?.name).toBe('Site B');
  });

  it('forbids the app role from writing the platform plan list', async () => {
    await expect(
      app.$executeRaw`UPDATE plans SET "maxProjects" = 1 WHERE id = 'BASIC'`,
    ).rejects.toThrow(/permission denied/i);
  });

  it('billing_notices (D-117): the app role reserves and stamps a notice, and can change nothing else', async () => {
    await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
      await tx.$executeRaw`INSERT INTO billing_notices (id, "companyId", kind, key) VALUES (gen_random_uuid(), ${companyA}::uuid, 'TRIAL_ENDING', 'k-1')`;
      expect(await tx.$executeRaw`UPDATE billing_notices SET "sentAt" = now(), recipients = 2 WHERE key = 'k-1'`).toBe(1);
    });
    for (const sql of [`UPDATE billing_notices SET key = 'k-2'`, `UPDATE billing_notices SET "reservedAt" = now()`, `DELETE FROM billing_notices`]) {
      await expect(
        app.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
          await tx.$executeRawUnsafe(sql);
        }),
      ).rejects.toThrow(/permission denied/i);
    }
    await admin.$executeRaw`DELETE FROM billing_notices WHERE "companyId" = ${companyA}::uuid`;
  });

  it('forbids the app roles from rewriting migration history', async () => {
    await expect(app.$executeRaw`DELETE FROM _prisma_migrations`).rejects.toThrow(/permission denied/i);
  });

  it('gives raseed_auth no access to projects at all', async () => {
    const auth = new PrismaClient({ datasourceUrl: authUrl });
    try {
      await expect(auth.$queryRaw`SELECT id FROM projects`).rejects.toThrow(/permission denied/i);
    } finally {
      await auth.$disconnect();
    }
  });

  it('lets raseed_auth read and insert on its three tables, but never update or delete', async () => {
    const auth = new PrismaClient({ datasourceUrl: authUrl });
    const id = randomUUID();
    try {
      // No tenant context is set: this is the signup path creating a company.
      await auth.$executeRaw`INSERT INTO companies (id, name, "defaultLocale", "createdAt", "updatedAt")
                             VALUES (${id}::uuid, 'auth-probe', 'ar', now(), now())`;
      // UPDATE was revoked once login's session bump moved into a tenant context.
      await expect(auth.$executeRaw`UPDATE companies SET name = 'auth-probe-2' WHERE id = ${id}::uuid`).rejects.toThrow(/permission denied/i);
      expect(await auth.$queryRaw<unknown[]>`SELECT id FROM companies WHERE id IN (${id}::uuid, ${companyA}::uuid)`).toHaveLength(2);
      // Login lookup: users and subscriptions are readable across tenants (none seeded; must not error).
      await auth.$queryRaw`SELECT id FROM users LIMIT 1`;
      await auth.$queryRaw`SELECT id FROM subscriptions LIMIT 1`;
      await auth.$queryRaw`SELECT id FROM plans LIMIT 1`;
      await expect(auth.$executeRaw`DELETE FROM companies WHERE id = ${id}::uuid`).rejects.toThrow(/permission denied/i);
    } finally {
      await admin.$executeRaw`DELETE FROM companies WHERE id = ${id}::uuid`;
      await auth.$disconnect();
    }
  });

  it('M16-g: lets raseed_auth insert the signup owner with the terms-acceptance columns (table-level INSERT, m0_rls)', async () => {
    // Signup writes users."termsVersion", "termsAcceptedAt" and "privacyVersion" as raseed_auth once a Terms version
    // is published. Its INSERT on users is table-level (20261107054430_m0_rls), so it covers columns added later; a
    // column-level REVOKE would break signup only when the switch is turned on, so both are checked here.
    const privileges = await admin.$queryRaw<{ col: string; ok: boolean }[]>`
      SELECT col, has_column_privilege('raseed_auth', 'public.users', col, 'INSERT') AS ok
      FROM unnest(ARRAY['termsVersion', 'termsAcceptedAt', 'privacyVersion']) AS col`;
    expect(privileges).toEqual([
      { col: 'termsVersion', ok: true },
      { col: 'termsAcceptedAt', ok: true },
      { col: 'privacyVersion', ok: true },
    ]);
    const auth = new PrismaClient({ datasourceUrl: authUrl });
    const companyId = randomUUID();
    const userId = randomUUID();
    try {
      await auth.$executeRaw`INSERT INTO companies (id, name, "defaultLocale", "createdAt", "updatedAt")
                             VALUES (${companyId}::uuid, 'auth-terms-probe', 'ar', now(), now())`;
      await auth.$executeRaw`INSERT INTO users (id, "companyId", role, name, "passwordHash", "updatedAt",
                                                "termsVersion", "termsAcceptedAt", "privacyVersion")
                             VALUES (${userId}::uuid, ${companyId}::uuid, 'MANAGEMENT', 'Probe', 'x', now(),
                                     'terms-probe', now(), 'privacy-probe')`;
      const [row] = await admin.$queryRaw<{ termsVersion: string; privacyVersion: string }[]>`
        SELECT "termsVersion", "privacyVersion" FROM users WHERE id = ${userId}::uuid`;
      expect(row).toEqual({ termsVersion: 'terms-probe', privacyVersion: 'privacy-probe' });
    } finally {
      await admin.$executeRaw`DELETE FROM users WHERE id = ${userId}::uuid`;
      await admin.$executeRaw`DELETE FROM companies WHERE id = ${companyId}::uuid`;
      await auth.$disconnect();
    }
  });

  it('forbids updating or deleting audit rows: the privileges are revoked', async () => {
    await expect(
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
        await tx.$executeRaw`INSERT INTO audit_logs (id, "companyId", action, entity, at)
                             VALUES (gen_random_uuid(), ${companyA}::uuid, 'TEST', 'Company', now())`;
        await tx.$executeRaw`UPDATE audit_logs SET action = 'TAMPERED' WHERE "companyId" = ${companyA}::uuid`;
      }),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
        await tx.$executeRaw`DELETE FROM audit_logs WHERE "companyId" = ${companyA}::uuid`;
      }),
    ).rejects.toThrow(/permission denied/i);
  });

  it('forbids updating or deleting audit rows even if the privileges were granted: no policy exists', async () => {
    // Independent of the REVOKE: re-grant inside a transaction that is always
    // rolled back, then act as raseed_app. With RLS enabled and no UPDATE or
    // DELETE policy those commands see no rows, so they affect nothing
    // (Postgres filters silently here rather than raising).
    const rollback = new Error('rollback');
    let outcome: { updated: number; deleted: number; action: string } | undefined;
    await expect(
      admin.$transaction(async (tx) => {
        await tx.$executeRaw`GRANT UPDATE, DELETE ON audit_logs TO raseed_app`;
        await tx.$executeRawUnsafe('SET LOCAL ROLE raseed_app');
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
        await tx.$executeRaw`INSERT INTO audit_logs (id, "companyId", action, entity, at)
                             VALUES (gen_random_uuid(), ${companyA}::uuid, 'TEST', 'Company', now())`;
        const updated = await tx.$executeRaw`UPDATE audit_logs SET action = 'TAMPERED' WHERE "companyId" = ${companyA}::uuid`;
        const deleted = await tx.$executeRaw`DELETE FROM audit_logs WHERE "companyId" = ${companyA}::uuid`;
        const rows = await tx.$queryRaw<{ action: string }[]>`SELECT action FROM audit_logs WHERE "companyId" = ${companyA}::uuid`;
        outcome = { updated, deleted, action: rows[0]?.action ?? '' };
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    expect(outcome).toEqual({ updated: 0, deleted: 0, action: 'TEST' });
    // The rollback must have restored the revoke and left no audit row behind.
    const [priv] = await admin.$queryRaw<{ upd: boolean; del: boolean }[]>`
      SELECT has_table_privilege('raseed_app', 'audit_logs', 'UPDATE') AS upd,
             has_table_privilege('raseed_app', 'audit_logs', 'DELETE') AS del`;
    expect(priv).toEqual({ upd: false, del: false });
    // Scoped to this test's own company so other suites' audit rows cannot affect it.
    const [count] = await admin.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_logs WHERE "companyId" = ${companyA}::uuid`;
    expect(count?.n).toBe(0);
  });

  // The M2 tables, probed with real rows in company A: a zero-row read from B proves
  // isolation only because the rows exist (the admin count is the control).
  describe('M2 tables: transfers, transfer_lines, edit_requests', () => {
    let a: LedgerFixture;
    let ta: TransferFixture;
    let b: LedgerFixture;
    const tables = ['transfers', 'transfer_lines', 'edit_requests'] as const;
    const inTenant = <T>(companyId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
        return fn(tx);
      });

    beforeAll(async () => {
      a = await insertLedgerFixture(admin);
      ta = await insertTransferFixture(admin, a);
      b = await insertLedgerFixture(admin);
    });
    afterAll(async () => {
      await deleteLedgerFixture(admin, a);
      await deleteLedgerFixture(admin, b);
    });

    it.each(tables)('company B reads none of company A rows from %s, while A reads its own', async (table) => {
      const [owned] = await admin.$queryRawUnsafe<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM "${table}" WHERE "companyId" = $1::uuid`,
        a.companyId,
      );
      expect(owned?.n).toBe(1);
      const seenByB = await inTenant(b.companyId, (tx) => tx.$queryRawUnsafe<unknown[]>(`SELECT id FROM "${table}"`));
      expect(seenByB).toHaveLength(0);
      const seenByA = await inTenant(a.companyId, (tx) => tx.$queryRawUnsafe<unknown[]>(`SELECT id FROM "${table}"`));
      expect(seenByA).toHaveLength(1);
    });

    // Company B inserts rows that name company A, with references that are all A's own, so
    // the only thing wrong with each row is its companyId: only the policy can refuse it.
    it.each([
      [
        'transfers',
        () => [
          `INSERT INTO "transfers" (id, "companyId", "fromProjectId", "toProjectId", "occurredAt", "dispatchedById", "updatedAt")
           VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, now(), $4::uuid, now())`,
          a.companyId, a.projectId, ta.toProjectId, a.userId,
        ],
      ],
      [
        'transfer_lines',
        () => [
          `INSERT INTO "transfer_lines" (id, "companyId", "transferId", "itemId", "sentQty")
           VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, 1)`,
          a.companyId, ta.transferId, a.itemId,
        ],
      ],
      [
        'edit_requests',
        () => [
          `INSERT INTO "edit_requests" (id, "companyId", "projectId", "movementId", kind, reason, "requestedById", status, "updatedAt")
           VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, 'VOID', 'x', $4::uuid, 'CANCELLED', now())`,
          a.companyId, a.projectId, a.movementId, a.userId,
        ],
      ],
    ])('refuses an insert into %s that names another company', async (_table, args) => {
      const [sql, ...params] = args() as [string, ...string[]];
      const refusal = await pgRejection(inTenant(b.companyId, (tx) => tx.$executeRawUnsafe(sql, ...params)));
      expect(refusal.code).toBe('42501');
      expect(refusal.message).toMatch(/row-level security/i);
    });
  });

  // M3a: the same probes, one fixture row per table in company A.
  describe('M3a tables: project_list_entries, plan_lines, project_item_settings, assets, asset_assignments', () => {
    let a: LedgerFixture;
    let ma: M3aFixture;
    let b: LedgerFixture;
    const tables = ['project_list_entries', 'plan_lines', 'project_item_settings', 'assets', 'asset_assignments'] as const;
    const inTenant = <T>(companyId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
        return fn(tx);
      });

    beforeAll(async () => {
      a = await insertLedgerFixture(admin);
      ma = await insertM3aFixture(admin, a);
      b = await insertLedgerFixture(admin);
    });
    afterAll(async () => {
      await deleteLedgerFixture(admin, a);
      await deleteLedgerFixture(admin, b);
    });

    it.each(tables)('company B reads none of company A rows from %s, while A reads its own', async (table) => {
      const [owned] = await admin.$queryRawUnsafe<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM "${table}" WHERE "companyId" = $1::uuid`,
        a.companyId,
      );
      expect(owned?.n).toBe(1);
      const seenByB = await inTenant(b.companyId, (tx) => tx.$queryRawUnsafe<unknown[]>(`SELECT "companyId" FROM "${table}"`));
      expect(seenByB).toHaveLength(0);
      const seenByA = await inTenant(a.companyId, (tx) => tx.$queryRawUnsafe<unknown[]>(`SELECT "companyId" FROM "${table}"`));
      expect(seenByA).toHaveLength(1);
    });

    it.each([
      [
        'project_list_entries',
        () => [
          `INSERT INTO "project_list_entries" (id, "companyId", "projectId", kind, value)
           VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 'FLOOR', 'Smuggled')`,
          a.companyId, a.projectId,
        ],
      ],
      [
        'plan_lines',
        () => [
          `INSERT INTO "plan_lines" (id, "companyId", "projectId", "itemId", element, "plannedQty", "updatedAt")
           VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, 'Smuggled', 1, now())`,
          a.companyId, a.projectId, a.itemId,
        ],
      ],
      [
        'project_item_settings',
        () => [
          // A's fixture already holds (projectId, itemId); a fresh project id would fail the FK, so
          // this one names A's pair and must be refused by the policy before the key is checked.
          `INSERT INTO "project_item_settings" ("companyId", "projectId", "itemId", "minQty")
           VALUES ($1::uuid, $2::uuid, $3::uuid, 1)`,
          a.companyId, a.projectId, a.itemId,
        ],
      ],
      [
        'assets',
        () => [
          `INSERT INTO "assets" (id, "companyId", name, "unitPrice", "totalQty", "updatedAt")
           VALUES (gen_random_uuid(), $1::uuid, 'Smuggled', 1, 1, now())`,
          a.companyId,
        ],
      ],
      [
        'asset_assignments',
        () => [
          `INSERT INTO "asset_assignments" (id, "companyId", "assetId", qty, "personName", "issuedAt", "issuedById")
           VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 1, 'Smuggled', now(), $3::uuid)`,
          a.companyId, ma.assetId, a.userId,
        ],
      ],
    ])('refuses an insert into %s that names another company', async (_table, args) => {
      const [sql, ...params] = args() as [string, ...string[]];
      const refusal = await pgRejection(inTenant(b.companyId, (tx) => tx.$executeRawUnsafe(sql, ...params)));
      expect(refusal.code).toBe('42501');
      expect(refusal.message).toMatch(/row-level security/i);
    });

    // C23 (Task 4): an asset import's undo deletes the assets it wrote that were never assigned. The DELETE grant is
    // the app role's; RLS keeps it to its own company.
    it('the app role may DELETE an unassigned asset of its own company and none of another', async () => {
      const spare = randomUUID();
      await admin.$executeRaw`INSERT INTO assets (id, "companyId", name, "unitPrice", "totalQty", "updatedAt")
        VALUES (${spare}::uuid, ${a.companyId}::uuid, 'Spare mixer', 100, 1, now())`;
      const exists = async () =>
        (await admin.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM assets WHERE id = ${spare}::uuid`)[0]?.n;

      // Company B names A's asset: RLS hides it, so nothing is deleted.
      await expect(inTenant(b.companyId, (tx) => tx.$executeRaw`DELETE FROM assets WHERE id = ${spare}::uuid`)).resolves.toBe(0);
      expect(await exists()).toBe(1);
      // Company B deleting with no filter at all still reaches none of A's assets.
      await expect(inTenant(b.companyId, (tx) => tx.$executeRaw`DELETE FROM assets`)).resolves.toBe(0);
      expect(await exists()).toBe(1);
      // Company A deletes its own.
      await expect(inTenant(a.companyId, (tx) => tx.$executeRaw`DELETE FROM assets WHERE id = ${spare}::uuid`)).resolves.toBe(1);
      expect(await exists()).toBe(0);
    });
  });

  // M8 Task 11: reset-link tokens. raseed_auth reads them by hash (the reset form has no tenant), and
  // nothing else: issuing, voiding and redeeming happen in the tenant context as raseed_app.
  describe('M8 table: password_reset_tokens', () => {
    let a: LedgerFixture;
    let b: LedgerFixture;
    const table = 'password_reset_tokens';
    const hashA = 'a'.repeat(64);
    const inTenant = <T>(companyId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
        return fn(tx);
      });

    beforeAll(async () => {
      a = await insertLedgerFixture(admin);
      b = await insertLedgerFixture(admin);
      await admin.$executeRaw`INSERT INTO password_reset_tokens (id, "companyId", "userId", "tokenHash", "expiresAt")
                              VALUES (gen_random_uuid(), ${a.companyId}::uuid, ${a.userId}::uuid, ${hashA}, now() + interval '30 minutes')`;
    });
    afterAll(async () => {
      await deleteLedgerFixture(admin, a);
      await deleteLedgerFixture(admin, b);
    });

    it(`company B reads none of company A rows from ${table}, while A reads its own`, async () => {
      const seenByB = await inTenant(b.companyId, (tx) => tx.$queryRawUnsafe<unknown[]>(`SELECT "companyId" FROM "${table}"`));
      expect(seenByB).toHaveLength(0);
      const seenByA = await inTenant(a.companyId, (tx) => tx.$queryRawUnsafe<unknown[]>(`SELECT "companyId" FROM "${table}"`));
      expect(seenByA).toHaveLength(1);
    });

    it('company B cannot insert a token for company A, nor void one', async () => {
      const refusal = await pgRejection(
        inTenant(b.companyId, (tx) =>
          tx.$executeRaw`INSERT INTO password_reset_tokens (id, "companyId", "userId", "tokenHash", "expiresAt")
                         VALUES (gen_random_uuid(), ${a.companyId}::uuid, ${a.userId}::uuid, ${'b'.repeat(64)}, now())`,
        ),
      );
      expect(refusal.code).toBe('42501');
      const voided = await inTenant(b.companyId, (tx) => tx.$executeRaw`UPDATE password_reset_tokens SET "usedAt" = now()`);
      expect(voided).toBe(0);
    });

    it('raseed_app may set usedAt only: no DELETE, no rewrite of the hash or the expiry', async () => {
      for (const sql of [
        `DELETE FROM password_reset_tokens`,
        `UPDATE password_reset_tokens SET "tokenHash" = '${'c'.repeat(64)}'`,
        `UPDATE password_reset_tokens SET "expiresAt" = now() + interval '1 day'`,
      ]) {
        const refusal = await pgRejection(inTenant(a.companyId, (tx) => tx.$executeRawUnsafe(sql)));
        expect({ sql, code: refusal.code }).toEqual({ sql, code: '42501' });
      }
      const rollback = new Error('rollback');
      await expect(
        inTenant(a.companyId, async (tx) => {
          expect(await tx.$executeRaw`UPDATE password_reset_tokens SET "usedAt" = now()`).toBe(1);
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    });

    it('raseed_auth reads tokens across tenants by hash, and can write nothing', async () => {
      const auth = new PrismaClient({ datasourceUrl: authUrl });
      try {
        const rows = await auth.$queryRaw<{ companyId: string }[]>`SELECT "companyId"::text FROM password_reset_tokens WHERE "tokenHash" = ${hashA}`;
        expect(rows).toEqual([{ companyId: a.companyId }]);
        for (const sql of [
          `INSERT INTO password_reset_tokens (id, "companyId", "userId", "tokenHash", "expiresAt")
           VALUES (gen_random_uuid(), '${a.companyId}', '${a.userId}', '${'d'.repeat(64)}', now())`,
          `UPDATE password_reset_tokens SET "usedAt" = now()`,
          `DELETE FROM password_reset_tokens`,
        ]) {
          await expect(auth.$executeRawUnsafe(sql)).rejects.toThrow(/permission denied/i);
        }
      } finally {
        await auth.$disconnect();
      }
    });
  });

  // M11 Task 4: email-verification links. As password_reset_tokens, plus one grant: raseed_auth may INSERT,
  // because signup writes the first link inside its own pre-tenant transaction. It still updates and deletes nothing.
  describe('M11 table: email_verification_tokens', () => {
    let a: LedgerFixture;
    let b: LedgerFixture;
    const table = 'email_verification_tokens';
    const hashA = 'a'.repeat(64);
    const inTenant = <T>(companyId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
        return fn(tx);
      });

    beforeAll(async () => {
      a = await insertLedgerFixture(admin);
      b = await insertLedgerFixture(admin);
      await admin.$executeRaw`INSERT INTO email_verification_tokens (id, "companyId", "userId", "tokenHash", "email", "expiresAt")
                              VALUES (gen_random_uuid(), ${a.companyId}::uuid, ${a.userId}::uuid, ${hashA}, 'a@rls.test', now() + interval '48 hours')`;
    });
    afterAll(async () => {
      await deleteLedgerFixture(admin, a);
      await deleteLedgerFixture(admin, b);
    });

    it(`company B reads none of company A rows from ${table}, while A reads its own`, async () => {
      const seenByB = await inTenant(b.companyId, (tx) => tx.$queryRawUnsafe<unknown[]>(`SELECT "companyId" FROM "${table}"`));
      expect(seenByB).toHaveLength(0);
      const seenByA = await inTenant(a.companyId, (tx) => tx.$queryRawUnsafe<unknown[]>(`SELECT "companyId" FROM "${table}"`));
      expect(seenByA).toHaveLength(1);
    });

    it('company B cannot insert a link for company A, nor void one', async () => {
      const refusal = await pgRejection(
        inTenant(b.companyId, (tx) =>
          tx.$executeRaw`INSERT INTO email_verification_tokens (id, "companyId", "userId", "tokenHash", "email", "expiresAt")
                         VALUES (gen_random_uuid(), ${a.companyId}::uuid, ${a.userId}::uuid, ${'b'.repeat(64)}, 'b@rls.test', now() + interval '1 hour')`,
        ),
      );
      expect(refusal.code).toBe('42501');
      const voided = await inTenant(b.companyId, (tx) => tx.$executeRaw`UPDATE email_verification_tokens SET "usedAt" = now()`);
      expect(voided).toBe(0);
    });

    it('raseed_app may set usedAt only: no DELETE, no rewrite of the hash, the address or the expiry', async () => {
      for (const sql of [
        `DELETE FROM email_verification_tokens`,
        `UPDATE email_verification_tokens SET "tokenHash" = '${'c'.repeat(64)}'`,
        `UPDATE email_verification_tokens SET "email" = 'other@rls.test'`,
        `UPDATE email_verification_tokens SET "expiresAt" = now() + interval '1 day'`,
      ]) {
        const refusal = await pgRejection(inTenant(a.companyId, (tx) => tx.$executeRawUnsafe(sql)));
        expect({ sql, code: refusal.code }).toEqual({ sql, code: '42501' });
      }
      const rollback = new Error('rollback');
      await expect(
        inTenant(a.companyId, async (tx) => {
          expect(await tx.$executeRaw`UPDATE email_verification_tokens SET "usedAt" = now()`).toBe(1);
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    });

    it('raseed_auth reads links across tenants by hash and may insert one, but updates and deletes nothing', async () => {
      const auth = new PrismaClient({ datasourceUrl: authUrl });
      try {
        const rows = await auth.$queryRaw<{ companyId: string }[]>`SELECT "companyId"::text FROM email_verification_tokens WHERE "tokenHash" = ${hashA}`;
        expect(rows).toEqual([{ companyId: a.companyId }]);
        const rollback = new Error('rollback');
        await expect(
          auth.$transaction(async (tx) => {
            expect(
              await tx.$executeRawUnsafe(
                `INSERT INTO email_verification_tokens (id, "companyId", "userId", "tokenHash", "email", "expiresAt")
                 VALUES (gen_random_uuid(), '${a.companyId}', '${a.userId}', '${'d'.repeat(64)}', 'd@rls.test', now() + interval '1 hour')`,
              ),
            ).toBe(1);
            throw rollback;
          }),
        ).rejects.toBe(rollback);
        for (const sql of [`UPDATE email_verification_tokens SET "usedAt" = now()`, `DELETE FROM email_verification_tokens`]) {
          await expect(auth.$executeRawUnsafe(sql)).rejects.toThrow(/permission denied/i);
        }
      } finally {
        await auth.$disconnect();
      }
    });
  });

  // M14 (O1, D-110): a tenant user's authenticator. raseed_app reads and writes it in its tenant context only;
  // raseed_auth, the pre-authentication role, holds nothing on it (the password step reads users."mfaEnabled").
  describe('M14 table: user_mfa', () => {
    let a: LedgerFixture;
    let b: LedgerFixture;
    const table = 'user_mfa';
    const inTenant = <T>(companyId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
        return fn(tx);
      });

    beforeAll(async () => {
      a = await insertLedgerFixture(admin);
      b = await insertLedgerFixture(admin);
      await admin.$executeRaw`INSERT INTO user_mfa ("userId", "companyId", "totpSecretEnc", "updatedAt")
                              VALUES (${a.userId}::uuid, ${a.companyId}::uuid, 'v2.not-a-real-blob', now())`;
    });
    afterAll(async () => {
      await deleteLedgerFixture(admin, a);
      await deleteLedgerFixture(admin, b);
    });

    it(`company B reads none of company A rows from ${table}, while A reads its own`, async () => {
      const seenByB = await inTenant(b.companyId, (tx) => tx.$queryRawUnsafe<unknown[]>(`SELECT "companyId" FROM "${table}"`));
      expect(seenByB).toHaveLength(0);
      const seenByA = await inTenant(a.companyId, (tx) => tx.$queryRawUnsafe<unknown[]>(`SELECT "companyId" FROM "${table}"`));
      expect(seenByA).toHaveLength(1);
    });

    it('company B cannot insert a row for company A, nor update or delete one', async () => {
      const refusal = await pgRejection(
        inTenant(b.companyId, (tx) =>
          tx.$executeRaw`INSERT INTO user_mfa ("userId", "companyId", "updatedAt") VALUES (${b.userId}::uuid, ${a.companyId}::uuid, now())`,
        ),
      );
      expect(refusal.code).toBe('42501');
      expect(await inTenant(b.companyId, (tx) => tx.$executeRaw`UPDATE user_mfa SET "totpLastStep" = 1`)).toBe(0);
      expect(await inTenant(b.companyId, (tx) => tx.$executeRaw`DELETE FROM user_mfa`)).toBe(0);
    });

    it('raseed_auth can neither read nor write it', async () => {
      const auth = new PrismaClient({ datasourceUrl: authUrl });
      try {
        for (const sql of [
          `SELECT 1 FROM user_mfa`,
          `INSERT INTO user_mfa ("userId", "companyId", "updatedAt") VALUES ('${a.userId}', '${a.companyId}', now())`,
          `UPDATE user_mfa SET "totpLastStep" = 1`,
          `DELETE FROM user_mfa`,
        ]) {
          await expect(auth.$executeRawUnsafe(sql)).rejects.toThrow(/permission denied/i);
        }
      } finally {
        await auth.$disconnect();
      }
    });
  });

  describe('M31 Paddle tables (D-201)', () => {
    const TABLES = ['provider_adjustments', 'provider_transactions', 'provider_subscriptions'] as const;
    const asApp = <T>(companyId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
        return fn(tx);
      });
    const open = (companyId: string, id: string, owner = companyId) =>
      asApp(companyId, (tx) => tx.$executeRaw`INSERT INTO provider_transactions (id, "companyId", provider, status, reference, requested)
                                              VALUES (${id}::uuid, ${owner}::uuid, 'paddle', 'OPEN', ${`rsd_${id}`}, '{}'::jsonb)`);
    const complete = (companyId: string, id: string, total = 116) =>
      asApp(companyId, (tx) => tx.$executeRaw`UPDATE provider_transactions SET status = 'COMPLETED', "transactionId" = ${`txn_${id}`}, currency = 'USD',
                                              "netMinor" = 100, "taxMinor" = 16, "totalMinor" = ${total}, "paidAt" = now() WHERE id = ${id}::uuid`);
    const refund = (companyId: string, rowId: string) =>
      asApp(companyId, (tx) => tx.$executeRaw`INSERT INTO provider_adjustments (id, "companyId", provider, "adjustmentId", "transactionRowId", action, status, currency, "taxMinor", "totalMinor", "lastEventAt")
                                              VALUES (gen_random_uuid(), ${companyId}::uuid, 'paddle', ${`adj_${randomUUID()}`}, ${rowId}::uuid, 'refund', 'pending_approval', 'USD', 16, 116, now())`);

    afterEach(async () => {
      for (const table of TABLES) await admin.$executeRawUnsafe(`DELETE FROM ${table} WHERE "companyId" IN ($1::uuid, $2::uuid)`, companyA, companyB);
    });

    it('a company sees and writes only its own rows', async () => {
      const id = randomUUID();
      await open(companyA, id);
      expect(await asApp(companyB, (tx) => tx.$queryRaw<unknown[]>`SELECT id FROM provider_transactions`)).toHaveLength(0);
      expect(await complete(companyB, id)).toBe(0);
      await expect(open(companyB, randomUUID(), companyA)).rejects.toThrow(/row-level security/);
      await complete(companyA, id);
      await expect(refund(companyB, id)).rejects.toThrow(/foreign key/i);
      expect(await refund(companyA, id)).toBe(1);
    });

    it('a completed payment is final, and its tax and net add up to its total', async () => {
      const id = randomUUID();
      await open(companyA, id);
      await expect(complete(companyA, id, 117)).rejects.toThrow(/provider_transactions_completed_shape/);
      expect(await complete(companyA, id)).toBe(1);
      await expect(complete(companyA, id)).rejects.toThrow(/is completed and cannot change/);
    });

    it('the app role deletes nothing and cannot move a row to another company; the sign-in role holds nothing', async () => {
      for (const table of TABLES) {
        for (const sql of [`DELETE FROM ${table}`, `UPDATE ${table} SET "companyId" = "companyId"`]) {
          await expect(asApp(companyA, (tx) => tx.$executeRawUnsafe(sql))).rejects.toThrow(/permission denied/i);
        }
        const [auth] = await admin.$queryRawUnsafe<{ any: boolean }[]>(`SELECT has_any_column_privilege('raseed_auth', '${table}', 'SELECT, INSERT, UPDATE') AS any`);
        expect({ table, any: auth?.any }).toEqual({ table, any: false });
      }
    });

    it('two live subscriptions of one company can both be recorded', async () => {
      const insert = (subscriptionId: string) =>
        asApp(companyA, (tx) => tx.$executeRaw`INSERT INTO provider_subscriptions (id, "companyId", provider, "subscriptionId", "customerId", status, items, "lastEventAt")
                                               VALUES (gen_random_uuid(), ${companyA}::uuid, 'paddle', ${subscriptionId}, 'ctm_1', 'active', '[]'::jsonb, now())`);
      await insert('sub_rls_1');
      await insert('sub_rls_2');
      expect((await pgRejection(insert('sub_rls_2'))).code).toBe('23505');
    });
  });

  describe('M17c tables (C3, C5, C8)', () => {
    const version = '2031-01-01';
    /** A version no row names yet, so a forged acceptance of it could only be refused by the policy (M2). */
    const forgedVersion = '2030-12-31';
    const userA = randomUUID();
    const userB = randomUUID();
    const paymentA = randomUUID();
    const paymentB = randomUUID();
    /** One statement in a tenant transaction as the app role. */
    const asApp = <T>(companyId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
        return fn(tx);
      });

    beforeAll(async () => {
      await admin.$executeRaw`INSERT INTO terms_versions (version, "effectiveAt", "isMaterial", "summaryEn", "summaryAr", "bodyEn", "bodyAr", "createdBy")
                              VALUES (${version}, now(), false, 's', 'م', 'b', 'ب', 'test')`;
      await admin.$executeRaw`INSERT INTO terms_versions (version, "effectiveAt", "isMaterial", "summaryEn", "summaryAr", "bodyEn", "bodyAr", "createdBy")
                              VALUES (${forgedVersion}, now(), false, 's', 'م', 'b', 'ب', 'test')`;
      for (const [companyId, userId, paymentId] of [[companyA, userA, paymentA], [companyB, userB, paymentB]] as const) {
        const invoiceId = randomUUID();
        await admin.$executeRaw`INSERT INTO users (id, "companyId", role, name, "passwordHash", "updatedAt")
                                VALUES (${userId}::uuid, ${companyId}::uuid, 'MANAGEMENT', 'M17c', 'x', now())`;
        await admin.$executeRaw`INSERT INTO invoices (id, "companyId", number, kind, status, "amountKes", effect, description)
                                VALUES (${invoiceId}::uuid, ${companyId}::uuid, 1, 'SUBSCRIPTION', 'PAID', 1000, '{}'::jsonb, 'M17c')`;
        await admin.$executeRaw`INSERT INTO payments (id, "companyId", "invoiceId", "amountKes", method, "paidAt")
                                VALUES (${paymentId}::uuid, ${companyId}::uuid, ${invoiceId}::uuid, 1000, 'BANK_TRANSFER', now())`;
      }
    });

    afterAll(async () => {
      for (const table of ['payment_refunds', 'terms_email_sends', 'terms_banner_states', 'terms_acceptances']) {
        await admin.$executeRawUnsafe(`DELETE FROM ${table} WHERE "companyId" IN ($1::uuid, $2::uuid)`, companyA, companyB);
      }
      await admin.$executeRaw`DELETE FROM payments WHERE "companyId" IN (${companyA}::uuid, ${companyB}::uuid)`;
      await admin.$executeRaw`DELETE FROM invoices WHERE "companyId" IN (${companyA}::uuid, ${companyB}::uuid)`;
      await admin.$executeRaw`DELETE FROM users WHERE id IN (${userA}::uuid, ${userB}::uuid)`;
      await admin.$executeRaw`DELETE FROM terms_versions WHERE version IN (${version}, ${forgedVersion})`;
    });

    it('terms_versions has no RLS; the app role reads it and cannot write it', async () => {
      const [row] = await admin.$queryRaw<{ rls: boolean; forced: boolean }[]>`
        SELECT relrowsecurity AS rls, relforcerowsecurity AS forced FROM pg_class
        WHERE relname = 'terms_versions' AND relnamespace = 'public'::regnamespace`;
      expect(row).toEqual({ rls: false, forced: false });
      expect(await app.$queryRaw<{ version: string }[]>`SELECT version FROM terms_versions WHERE version = ${version}`).toEqual([{ version }]);
      for (const sql of [`UPDATE terms_versions SET "isMaterial" = true`, `DELETE FROM terms_versions`, `INSERT INTO terms_versions (version, "effectiveAt", "isMaterial", "summaryEn", "summaryAr", "bodyEn", "bodyAr", "createdBy") VALUES ('2031-01-02', now(), false, 's', 'م', 'b', 'ب', 'x')`]) {
        await expect(app.$executeRawUnsafe(sql)).rejects.toThrow(/permission denied/i);
      }
    });

    it('terms_acceptances: the app role inserts, reads its own and clears an IP; one row per user and version', async () => {
      await asApp(companyA, (tx) => tx.$executeRaw`INSERT INTO terms_acceptances (id, "companyId", "userId", version, method, ip)
                                                  VALUES (gen_random_uuid(), ${companyA}::uuid, ${userA}::uuid, ${version}, 'CONTINUED_USE', '10.0.0.1')`);
      const twice = await pgRejection(
        asApp(companyA, (tx) => tx.$executeRaw`INSERT INTO terms_acceptances (id, "companyId", "userId", version, method)
                                               VALUES (gen_random_uuid(), ${companyA}::uuid, ${userA}::uuid, ${version}, 'CONTINUED_USE')`),
      );
      expect(twice.code).toBe('23505');
      expect(await asApp(companyA, (tx) => tx.$executeRaw`UPDATE terms_acceptances SET ip = NULL WHERE "userId" = ${userA}::uuid`)).toBe(1);
      expect(await asApp(companyB, (tx) => tx.$queryRaw<unknown[]>`SELECT id FROM terms_acceptances`)).toHaveLength(0);
      for (const sql of [`UPDATE terms_acceptances SET method = 'SIGNUP'`, `UPDATE terms_acceptances SET "acceptedAt" = now()`, `DELETE FROM terms_acceptances`]) {
        await expect(asApp(companyA, (tx) => tx.$executeRawUnsafe(sql))).rejects.toThrow(/permission denied/i);
      }
      const unknownMethod = await pgRejection(
        asApp(companyA, (tx) => tx.$executeRaw`INSERT INTO terms_acceptances (id, "companyId", "userId", version, method)
                                               VALUES (gen_random_uuid(), ${companyA}::uuid, ${userB}::uuid, ${version}, 'CLICK')`),
      );
      expect(unknownMethod.code).toBe('23514');
    });

    it('terms_acceptances: raseed_auth inserts the SIGNUP row with no tenant, and can read nothing back', async () => {
      const auth = new PrismaClient({ datasourceUrl: authUrl });
      try {
        await auth.$executeRaw`INSERT INTO terms_acceptances (id, "companyId", "userId", version, method, ip)
                               VALUES (gen_random_uuid(), ${companyB}::uuid, ${userB}::uuid, ${version}, 'SIGNUP', '10.0.0.2')`;
        const refusal = await pgRejection(auth.$queryRaw`SELECT ip FROM terms_acceptances`);
        expect(refusal.code).toBe('42501');
        // Fix round 1 (M2): the pre-authentication role writes the SIGNUP row only; a CONTINUED_USE row is T6's, written
        // as the app role after authentication, and a forged one would pre-empt it for good (one row per user and version).
        const forged = await pgRejection(
          auth.$executeRaw`INSERT INTO terms_acceptances (id, "companyId", "userId", version, method, ip)
                           VALUES (gen_random_uuid(), ${companyA}::uuid, ${userA}::uuid, ${forgedVersion}, 'CONTINUED_USE', '10.0.0.9')`,
        );
        expect(forged.code).toBe('42501');
        expect(forged.message).toMatch(/row-level security/i);
        await expect(auth.$executeRaw`UPDATE terms_acceptances SET ip = NULL`).rejects.toThrow(/permission denied/i);
        const [row] = await admin.$queryRaw<{ method: string; ip: string }[]>`SELECT method, ip FROM terms_acceptances WHERE "userId" = ${userB}::uuid`;
        expect(row).toEqual({ method: 'SIGNUP', ip: '10.0.0.2' });
      } finally {
        await auth.$disconnect();
      }
    });

    it('terms_banner_states: the app role records impressions and a dismissal, and can change nothing else', async () => {
      await asApp(companyA, (tx) => tx.$executeRaw`INSERT INTO terms_banner_states (id, "companyId", "userId", version) VALUES (gen_random_uuid(), ${companyA}::uuid, ${userA}::uuid, ${version})`);
      expect(
        await asApp(companyA, (tx) => tx.$executeRaw`UPDATE terms_banner_states SET "lastSeenAt" = now(), "seenCount" = "seenCount" + 1, "dismissedAt" = now() WHERE "userId" = ${userA}::uuid`),
      ).toBe(1);
      for (const sql of [`UPDATE terms_banner_states SET "firstSeenAt" = now()`, `UPDATE terms_banner_states SET version = version`, `DELETE FROM terms_banner_states`]) {
        await expect(asApp(companyA, (tx) => tx.$executeRawUnsafe(sql))).rejects.toThrow(/permission denied/i);
      }
    });

    it('terms_email_sends: the app role logs a send and its delivery, and can change nothing else', async () => {
      await asApp(companyA, (tx) => tx.$executeRaw`INSERT INTO terms_email_sends (id, "companyId", "userId", version, locale) VALUES (gen_random_uuid(), ${companyA}::uuid, ${userA}::uuid, ${version}, 'ar')`);
      expect(
        await asApp(companyA, (tx) => tx.$executeRaw`UPDATE terms_email_sends SET "providerMessageId" = 'msg-1', "sendStatus" = 'SENT', "deliveryStatus" = 'delivered', "deliveryAt" = now(), "attempts" = 2, "lastAttemptAt" = now() WHERE "userId" = ${userA}::uuid`),
      ).toBe(1);
      for (const sql of [`UPDATE terms_email_sends SET locale = 'en'`, `UPDATE terms_email_sends SET "userId" = "userId"`, `DELETE FROM terms_email_sends`]) {
        await expect(asApp(companyA, (tx) => tx.$executeRawUnsafe(sql))).rejects.toThrow(/permission denied/i);
      }
      await expect(asApp(companyA, (tx) => tx.$executeRaw`UPDATE terms_email_sends SET "sendStatus" = 'LOST'`)).rejects.toThrow(/terms_email_sends_send_status_check/);
    });

    it('payment_refunds: insert-only, tied to a payment of the same company, and never past what was paid (P9)', async () => {
      const refund = (companyId: string, paymentId: string, amount: number) =>
        asApp(companyId, (tx) => tx.$executeRaw`INSERT INTO payment_refunds (id, "companyId", "paymentId", "amountKes", reason, "endAccess", "recordedBy")
                                                VALUES (gen_random_uuid(), ${companyId}::uuid, ${paymentId}::uuid, ${amount}, 'WRONG_PLAN', 'NONE', 'cli:test')`);
      await refund(companyA, paymentA, 600);
      // 600 + 401 > 1000: refused by the trigger; 600 + 400 = 1000 is the whole payment, allowed.
      await expect(refund(companyA, paymentA, 401)).rejects.toThrow(/past its 1000 KES/);
      await refund(companyA, paymentA, 400);
      await expect(refund(companyA, paymentA, 1)).rejects.toThrow(/past its 1000 KES/);
      // Another company's payment is invisible under RLS, and the composite key refuses it too.
      await expect(refund(companyA, paymentB, 1)).rejects.toThrow(/not visible|foreign key/);
      await expect(refund(companyA, paymentA, 0)).rejects.toThrow(/payment_refunds_amount_positive/);
      for (const sql of [`UPDATE payment_refunds SET "amountKes" = 1`, `DELETE FROM payment_refunds`]) {
        await expect(asApp(companyA, (tx) => tx.$executeRawUnsafe(sql))).rejects.toThrow(/permission denied/i);
      }
      expect(await asApp(companyB, (tx) => tx.$queryRaw<unknown[]>`SELECT id FROM payment_refunds`)).toHaveLength(0);
    });

    // Fix round 1 (M1): the cap holds when two refunds of one payment run at once. The first holds its transaction open
    // after its insert; the second must wait for it (the trigger's advisory lock on the payment) and then see its 600.
    it('payment_refunds (M1): two concurrent refunds of one payment cannot together pass what was paid', async () => {
      const insert600 = (tx: Prisma.TransactionClient) =>
        tx.$executeRaw`INSERT INTO payment_refunds (id, "companyId", "paymentId", "amountKes", reason, "endAccess", "recordedBy")
                       VALUES (gen_random_uuid(), ${companyB}::uuid, ${paymentB}::uuid, 600, 'WRONG_PLAN', 'NONE', 'cli:race')`;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let firstInserted!: () => void;
      const inserted = new Promise<void>((resolve) => (firstInserted = resolve));
      const first = app.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyB}, true)`;
          await insert600(tx);
          firstInserted();
          await gate;
        },
        { timeout: 20_000 },
      );
      await inserted;
      let secondSettled = false;
      const second = app
        .$transaction(
          async (tx) => {
            await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyB}, true)`;
            await insert600(tx);
          },
          { timeout: 20_000 },
        )
        .finally(() => (secondSettled = true));
      const refusal = pgRejection(second);
      // Forced contention: the second insert is still waiting on the first's lock after a pause.
      await new Promise((resolve) => setTimeout(resolve, 750));
      expect(secondSettled).toBe(false);
      release();
      await first;
      expect((await refusal).message).toMatch(/past its 1000 KES/);
      const [total] = await admin.$queryRaw<{ n: number }[]>`SELECT COALESCE(sum("amountKes"), 0)::int AS n FROM payment_refunds WHERE "paymentId" = ${paymentB}::uuid`;
      expect(total!.n).toBe(600);
    });
  });

  describe('M18 metrics rollups (T7, M18-a, M18-c)', () => {
    const asApp = <T>(companyId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
        return fn(tx);
      });

    afterAll(async () => {
      for (const table of ['company_activity_weeks', 'company_milestones']) {
        await admin.$executeRawUnsafe(`DELETE FROM ${table} WHERE "companyId" IN ($1::uuid, $2::uuid)`, companyA, companyB);
      }
    });

    it('the app role inserts and updates its own company rows, never deletes, and sees no other company', async () => {
      await asApp(companyA, (tx) => tx.$executeRaw`INSERT INTO company_activity_weeks ("companyId", "weekStart", movements, "cancelReason", "computedAt")
                                                   VALUES (${companyA}::uuid, '2027-03-08', 1, 'OTHER', now())`);
      await asApp(companyA, (tx) => tx.$executeRaw`INSERT INTO company_milestones ("companyId", "activatedAt") VALUES (${companyA}::uuid, now())`);
      expect(await asApp(companyA, (tx) => tx.$executeRaw`UPDATE company_activity_weeks SET movements = 2`)).toBe(1);
      expect(await asApp(companyA, (tx) => tx.$executeRaw`UPDATE company_milestones SET "firstMovementAt" = now()`)).toBe(1);
      for (const sql of [`DELETE FROM company_activity_weeks`, `DELETE FROM company_milestones`]) {
        await expect(asApp(companyA, (tx) => tx.$executeRawUnsafe(sql))).rejects.toThrow(/permission denied/i);
      }
      for (const table of ['company_activity_weeks', 'company_milestones']) {
        expect(await asApp(companyB, (tx) => tx.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM ${table}`))).toHaveLength(0);
        // A row for another company is refused by the policy's WITH CHECK.
        await expect(
          asApp(companyB, (tx) =>
            table === 'company_milestones'
              ? tx.$executeRaw`INSERT INTO company_milestones ("companyId") VALUES (${companyA}::uuid)`
              : tx.$executeRaw`INSERT INTO company_activity_weeks ("companyId", "weekStart", "computedAt") VALUES (${companyA}::uuid, '2027-03-15', now())`,
          ),
        ).rejects.toThrow(/row-level security/i);
      }
    });

    it('cancelReason holds a CANCEL_REASONS code or null, never free text (M18-a)', async () => {
      await expect(
        asApp(companyB, (tx) => tx.$executeRaw`INSERT INTO company_activity_weeks ("companyId", "weekStart", "cancelReason", "computedAt")
                                               VALUES (${companyB}::uuid, '2027-03-08', 'We moved to paper', now())`),
      ).rejects.toThrow(/company_activity_weeks_cancel_reason_check/);
      await expect(
        asApp(companyB, (tx) => tx.$executeRaw`INSERT INTO company_activity_weeks ("companyId", "weekStart", movements, "computedAt")
                                               VALUES (${companyB}::uuid, '2027-03-08', -1, now())`),
      ).rejects.toThrow(/company_activity_weeks_counts_check/);
      await asApp(companyB, (tx) => tx.$executeRaw`INSERT INTO company_activity_weeks ("companyId", "weekStart", "cancelReason", "computedAt")
                                                   VALUES (${companyB}::uuid, '2027-03-08', NULL, now())`);
    });
  });

  describe('M24 ledger checkpoints', () => {
    // Two companies of their own, each with a movement (insertLedgerFixture): a checkpoint names a movement.
    let fa: LedgerFixture;
    let fb: LedgerFixture;
    const asApp = <T>(companyId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
        return fn(tx);
      });
    const insertCheckpoint = (tx: Prisma.TransactionClient, f: LedgerFixture) =>
      tx.$executeRaw`INSERT INTO ledger_checkpoints ("movementId", "companyId", "projectId", "itemId", "occurredAt",
          "movementCreatedAt", "rowsFolded", qty, "avgCost", "pricePendingCount")
        VALUES (${f.movementId}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.itemId}::uuid, now(), now(), 1, 100, '800', 0)`;

    beforeAll(async () => {
      fa = await insertLedgerFixture(admin);
      fb = await insertLedgerFixture(admin);
    });
    afterAll(async () => {
      await deleteLedgerFixture(admin, fa);
      await deleteLedgerFixture(admin, fb);
    });

    it("the app role inserts, reads and deletes its own company's checkpoints, cannot update one, and sees no other company's", async () => {
      expect(await asApp(fa.companyId, (tx) => insertCheckpoint(tx, fa))).toBe(1);
      expect(await asApp(fb.companyId, (tx) => insertCheckpoint(tx, fb))).toBe(1);
      const seen = await asApp(fa.companyId, (tx) => tx.$queryRaw<{ movementId: string }[]>`SELECT "movementId"::text AS "movementId" FROM ledger_checkpoints`);
      expect(seen.map((r) => r.movementId)).toEqual([fa.movementId]);
      // A checkpoint is replaced, never edited: no UPDATE grant.
      await expect(asApp(fa.companyId, (tx) => tx.$executeRaw`UPDATE ledger_checkpoints SET "rowsFolded" = 2`)).rejects.toThrow(/permission denied/i);
      // A row for the other company is refused by the policy's WITH CHECK.
      await expect(asApp(fa.companyId, (tx) => insertCheckpoint(tx, fb))).rejects.toThrow(/row-level security/i);
      // DELETE reaches only the company's own rows.
      expect(await asApp(fa.companyId, (tx) => tx.$executeRaw`DELETE FROM ledger_checkpoints`)).toBe(1);
      const [left] = await admin.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM ledger_checkpoints WHERE "companyId" = ${fb.companyId}::uuid`;
      expect(left?.n).toBe(1);
    });
  });

  describe('M38 stock counts (D-243)', () => {
    let fa: LedgerFixture;
    let fb: LedgerFixture;
    const asApp = <T>(companyId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
        return fn(tx);
      });
    beforeAll(async () => {
      fa = await insertLedgerFixture(admin);
      fb = await insertLedgerFixture(admin);
      await insertStockCountFixture(admin, fa);
      await insertStockCountFixture(admin, fb);
    });
    afterAll(async () => {
      await deleteLedgerFixture(admin, fa);
      await deleteLedgerFixture(admin, fb);
    });

    it('each company sees and changes only its own counts and lines', async () => {
      const seen = await asApp(fa.companyId, (tx) => tx.$queryRaw<{ company: string }[]>`
        SELECT "companyId"::text AS company FROM stock_counts UNION ALL SELECT "companyId"::text FROM stock_count_lines`);
      expect(seen.map((r) => r.company)).toEqual([fa.companyId, fa.companyId]);
      expect(await asApp(fa.companyId, (tx) => tx.$executeRaw`UPDATE stock_count_lines SET version = version + 1`)).toBe(1);
      await expect(
        asApp(fa.companyId, (tx) => tx.$executeRaw`INSERT INTO stock_counts (id, "companyId", "projectId", "startedById", "updatedAt")
          VALUES (gen_random_uuid(), ${fb.companyId}::uuid, ${fb.projectId}::uuid, ${fb.userId}::uuid, now())`),
      ).rejects.toThrow(/row-level security/i);
      await expect(asApp(fa.companyId, (tx) => tx.$executeRaw`DELETE FROM stock_count_lines`)).rejects.toThrow(/permission denied/i);
      await expect(asApp(fa.companyId, (tx) => tx.$executeRaw`UPDATE stock_count_lines SET "itemId" = "itemId"`)).rejects.toThrow(/permission denied/i);
    });
  });

  describe('coverage guard: every tenant table must be protected', () => {
    // Derived from the live catalog, never hardcoded, so it also catches tables
    // that do not exist yet: a future migration that adds a table with a
    // "companyId" column and forgets RLS fails here.
    type Row = { name: string; rls: boolean; forced: boolean; policies: number };
    const loadTenantTables = () =>
      admin.$queryRaw<Row[]>`
        SELECT c.relname AS name,
               c.relrowsecurity AS rls,
               c.relforcerowsecurity AS forced,
               (SELECT count(*)::int FROM pg_policies p
                 WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p')
          AND (c.relname = 'companies'
               OR EXISTS (SELECT 1 FROM pg_attribute a
                           WHERE a.attrelid = c.oid
                             AND a.attname = 'companyId'
                             AND NOT a.attisdropped))
        ORDER BY c.relname`;

    it('finds the known tenant tables (the query itself is not vacuous)', async () => {
      const names = (await loadTenantTables()).map((t) => t.name);
      expect(names).toEqual(expect.arrayContaining(['companies', 'subscriptions', 'projects', 'users', 'audit_logs']));
    });

    it('has ENABLE + FORCE ROW LEVEL SECURITY and at least one policy on every tenant table', async () => {
      const problems = (await loadTenantTables()).flatMap((t) => {
        const missing: string[] = [];
        if (!t.rls) missing.push('ROW LEVEL SECURITY is not enabled');
        if (!t.forced) missing.push('FORCE ROW LEVEL SECURITY is not set');
        if (t.policies < 1) missing.push('it has no policy');
        return missing.length ? [`"${t.name}": ${missing.join('; ')}`] : [];
      });
      if (problems.length) {
        throw new Error(
          `Tenant tables without Row Level Security:\n  ${problems.join('\n  ')}\n` +
            'Add ALTER TABLE ... ENABLE ROW LEVEL SECURITY, ALTER TABLE ... FORCE ROW LEVEL SECURITY ' +
            'and a tenant_isolation policy to your migration.',
        );
      }
    });

    it('gives raseed_auth no privilege on any tenant table that lacks an auth_bootstrap policy', async () => {
      // raseed_auth is reachable by unauthenticated traffic. It may touch only
      // the tables the login/signup path needs; a new tenant table must not
      // hand it DML via a default privilege or a stray GRANT.
      const tables = await admin.$queryRaw<{ name: string; privs: string | null }[]>`
        SELECT c.relname AS name,
               nullif(concat_ws(', ',
                 CASE WHEN has_table_privilege('raseed_auth', c.oid, 'SELECT') THEN 'SELECT' END,
                 CASE WHEN has_table_privilege('raseed_auth', c.oid, 'INSERT') THEN 'INSERT' END,
                 CASE WHEN has_table_privilege('raseed_auth', c.oid, 'UPDATE') THEN 'UPDATE' END,
                 CASE WHEN has_table_privilege('raseed_auth', c.oid, 'DELETE') THEN 'DELETE' END), '') AS privs
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p')
          AND (c.relname = 'companies'
               OR EXISTS (SELECT 1 FROM pg_attribute a
                           WHERE a.attrelid = c.oid AND a.attname = 'companyId' AND NOT a.attisdropped))
          AND NOT EXISTS (SELECT 1 FROM pg_policies p
                           WHERE p.schemaname = 'public' AND p.tablename = c.relname
                             AND p.policyname = 'auth_bootstrap')
        ORDER BY c.relname`;
      const problems = tables.filter((t) => t.privs).map((t) => `"${t.name}": raseed_auth holds ${t.privs}`);
      if (problems.length) {
        throw new Error(
          `raseed_auth must hold no privilege on tenant tables without an auth_bootstrap policy:\n  ${problems.join('\n  ')}\n` +
            'Do not GRANT to raseed_auth; if the table really belongs to login/signup, add an auth_bootstrap policy and an explicit grant.',
        );
      }
      expect(tables.map((t) => t.name)).toEqual(expect.arrayContaining(['projects', 'audit_logs']));
    });

    it('leaves plans, the platform-global price list, without RLS', async () => {
      const [plans] = await admin.$queryRaw<{ rls: boolean; forced: boolean }[]>`
        SELECT relrowsecurity AS rls, relforcerowsecurity AS forced FROM pg_class
        WHERE relname = 'plans' AND relnamespace = 'public'::regnamespace`;
      expect(plans).toEqual({ rls: false, forced: false });
    });

    it('plan_prices has no RLS: the effective-dated price list is platform-global like plans (D-117)', async () => {
      const [prices] = await admin.$queryRaw<{ rls: boolean; forced: boolean }[]>`
        SELECT relrowsecurity AS rls, relforcerowsecurity AS forced FROM pg_class
        WHERE relname = 'plan_prices' AND relnamespace = 'public'::regnamespace`;
      expect(prices).toEqual({ rls: false, forced: false });
      // The app role reads it with no tenant context, and cannot write it.
      const rows = await app.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM plan_prices`;
      expect(rows[0]?.n).toBeGreaterThan(0);
      await expect(app.$executeRaw`UPDATE plan_prices SET "monthlyPriceKes" = 1 WHERE "planId" = 'BASIC'`).rejects.toThrow(/permission denied/i);
      await expect(app.$executeRaw`DELETE FROM plan_prices WHERE "planId" = 'BASIC'`).rejects.toThrow(/permission denied/i);
    });
  });
});
