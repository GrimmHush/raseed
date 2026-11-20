import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  deleteLedgerFixture,
  insertLedgerFixture,
  insertM3aFixture,
  insertTransferFixture,
  type LedgerFixture,
  type M3aFixture,
  type TransferFixture,
} from './helpers/ledger-fixture';
import { pgRejection } from './helpers/pg-error';

// Connects as the APP role (TEST_DATABASE_URL via PrismaService), not the admin
// role: a grant is only proven by the role it restricts. Each refusal is paired
// with a control that writes the permitted columns, so "permission denied" cannot
// be the result of the whole table having become unwritable.
/**
 * The six columns the app role may UPDATE on movements, sorted by name. M1 granted five: the
 * replay writes unitCost/totalValue, a late price entry unitPrice/pricePending, the void flow
 * voided. M2 added sourceUnitCost (D-018): a TRANSFER_IN whose source is re-valued by a
 * back-dated replay has its entry cost re-derived. It is written for TRANSFER_IN only; a
 * RETURN_FROM_SITE stores no cost and is valued from its sourceMovementId in the fold (D-019).
 * M2's editWindowFrom (ruling R7) is deliberately absent: it is insert-only.
 */
const WRITABLE_COLUMNS = ['pricePending', 'sourceUnitCost', 'totalValue', 'unitCost', 'unitPrice', 'voided'];

/** The M2 tables' column-level UPDATE grants, in JS (code-unit) sort order. Everything else on them is insert-once. */
const WRITABLE_M2_COLUMNS: Record<string, string[]> = {
  transfers: ['cancelReason', 'cancelledAt', 'cancelledById', 'receivedAt', 'receivedById', 'status', 'updatedAt'],
  transfer_lines: ['receivedQty', 'unitCost'],
  edit_requests: ['decidedAt', 'decidedById', 'decisionNote', 'replacementMovementId', 'status', 'updatedAt', 'voidMovementId'],
};

describe('movements ledger is append-only for the application role', () => {
  let prisma: PrismaService;
  let admin: PrismaClient;
  let f: LedgerFixture;
  const ctx = () => ({ companyId: f.companyId, userId: f.userId, role: 'STORES_MANAGER' as const, homeProjectId: null });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    admin = new PrismaClient({ datasourceUrl: process.env.TEST_ADMIN_DATABASE_URL });
    f = await insertLedgerFixture(admin);
  });

  afterAll(async () => {
    await deleteLedgerFixture(admin, f);
    await admin.$disconnect();
    await prisma.onModuleDestroy();
  });

  const read = () =>
    admin.$queryRaw<
      { qty: string; unitCost: string | null; totalValue: string | null; unitPrice: string | null; pricePending: boolean; voided: boolean }[]
    >`SELECT qty::text, "unitCost"::text, "totalValue"::text, "unitPrice"::text, "pricePending", voided
      FROM movements WHERE id = ${f.movementId}::uuid`;

  it('refuses to rewrite a movement quantity', async () => {
    await expect(
      prisma.runInTenant(ctx(), (db) => db.$executeRaw`UPDATE "movements" SET "qty" = 1 WHERE "id" = ${f.movementId}::uuid`),
    ).rejects.toThrow(/permission denied/i);
    expect((await read())[0]?.qty).toBe('100.000');
  });

  it.each([
    ['occurredAt', `UPDATE "movements" SET "occurredAt" = now() - interval '30 days' WHERE "id" = $1::uuid`],
    ['itemId', `UPDATE "movements" SET "itemId" = "itemId" WHERE "id" = $1::uuid`],
    ['projectId', `UPDATE "movements" SET "projectId" = "projectId" WHERE "id" = $1::uuid`],
    ['type', `UPDATE "movements" SET "type" = 'ISSUE' WHERE "id" = $1::uuid`],
    ['direction', `UPDATE "movements" SET "direction" = 'OUT' WHERE "id" = $1::uuid`],
    // A void or adjustment reason is the audit trail's "why"; it is written once, on insert.
    ['reason', `UPDATE "movements" SET "reason" = 'rewritten' WHERE "id" = $1::uuid`],
    ['replacesMovementId', `UPDATE "movements" SET "replacesMovementId" = NULL WHERE "id" = $1::uuid`],
    ['editRequestId', `UPDATE "movements" SET "editRequestId" = NULL WHERE "id" = $1::uuid`],
    ['sourceMovementId', `UPDATE "movements" SET "sourceMovementId" = NULL WHERE "id" = $1::uuid`],
    // Ruling R7: where the 24h edit window starts. Writable, it would let the app reopen a closed window.
    ['editWindowFrom', `UPDATE "movements" SET "editWindowFrom" = now() WHERE "id" = $1::uuid`],
  ])('refuses to rewrite %s, even to its own value', async (_column, sql) => {
    const refusal = await pgRejection(prisma.runInTenant(ctx(), (db) => db.$executeRawUnsafe(sql, f.movementId)));
    expect(refusal.code).toBe('42501');
  });

  it('allows sourceUnitCost to be re-derived (D-018)', async () => {
    const updated = await prisma.runInTenant(
      ctx(),
      (db) => db.$executeRaw`UPDATE "movements" SET "sourceUnitCost" = 812.5 WHERE "id" = ${f.movementId}::uuid`,
    );
    expect(updated).toBe(1);
    const rows = await admin.$queryRaw<{ v: string }[]>`
      SELECT "sourceUnitCost"::text AS v FROM movements WHERE id = ${f.movementId}::uuid`;
    expect(rows[0]?.v).toBe('812.5000');
  });

  it('refuses to delete a movement', async () => {
    await expect(
      prisma.runInTenant(ctx(), (db) => db.$executeRaw`DELETE FROM "movements" WHERE "id" = ${f.movementId}::uuid`),
    ).rejects.toThrow(/permission denied/i);
    expect(await read()).toHaveLength(1);
  });

  /**
   * The blacklist above proves each named column is refused; it cannot prove the permitted
   * set has not grown. Grants are additive and `ALTER DEFAULT PRIVILEGES` hands `raseed_app`
   * DML on every future table, so any later migration can widen the ledger's writable surface
   * without a single test noticing -- and the ledger being append-only is the integrity claim
   * the whole valuation rests on. So the set is asserted for EQUALITY, in the same shape as
   * catalog-schema's "every numeric column is covered below".
   *
   * `has_column_privilege` rather than `column_privileges WHERE grantee = 'raseed_app'`: the
   * function also sees a privilege held through PUBLIC, through role membership, or granted at
   * table level, and a grantee filter sees none of those.
   */
  it('grants the app role UPDATE on exactly the six valuation columns and nothing else', async () => {
    const granted = await admin.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'movements'
        AND has_column_privilege('raseed_app', 'public."movements"', column_name, 'UPDATE')
      ORDER BY column_name`;
    expect(granted.map((r) => r.column_name)).toEqual(WRITABLE_COLUMNS);

    // Column-level only: a table-level UPDATE would cover every column, including ones added
    // by a later migration, and DELETE would make the ledger erasable rather than append-only.
    const table = await admin.$queryRaw<{ update: boolean; delete: boolean }[]>`
      SELECT has_table_privilege('raseed_app', 'public."movements"', 'UPDATE') AS "update",
             has_table_privilege('raseed_app', 'public."movements"', 'DELETE') AS "delete"`;
    expect(table[0]).toEqual({ update: false, delete: false });
  });

  it('allows the valuation columns to be written', async () => {
    const updated = await prisma.runInTenant(
      ctx(),
      (db) => db.$executeRaw`UPDATE "movements"
        SET "unitCost" = 816.6667, "totalValue" = 81666.67, "unitPrice" = 816.6667,
            "pricePending" = true, "voided" = true
        WHERE "id" = ${f.movementId}::uuid`,
    );
    expect(updated).toBe(1);
    expect((await read())[0]).toEqual({
      qty: '100.000',
      unitCost: '816.6667',
      totalValue: '81666.67',
      unitPrice: '816.6667',
      pricePending: true,
      voided: true,
    });
  });

  it('still lets the app role insert movements', async () => {
    const id = randomUUID();
    await prisma.runInTenant(
      ctx(),
      (db) => db.$executeRaw`INSERT INTO "movements" (id, "companyId", "projectId", "itemId", type, direction, qty, "occurredAt", "createdById")
        VALUES (${id}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.itemId}::uuid, 'ISSUE', 'OUT', 5, now(), ${f.userId}::uuid)`,
    );
    const rows = await admin.$queryRaw<{ id: string }[]>`SELECT id FROM movements WHERE id = ${id}::uuid`;
    expect(rows).toHaveLength(1);
  });

  it('gives the pre-authentication role no privilege of any kind on any M1, M2 or M3a table', async () => {
    // has_table_privilege / has_any_column_privilege read the ACLs directly, so this
    // holds whichever role granted what, and catches INSERT without SELECT.
    const privileges = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
    const tables = [
      'categories', 'items', 'movements', 'item_balances', 'transfers', 'transfer_lines', 'edit_requests',
      // M3a
      'project_list_entries', 'plan_lines', 'project_item_settings', 'assets', 'asset_assignments',
    ];
    for (const table of tables) {
      for (const privilege of privileges) {
        const rows = await admin.$queryRawUnsafe<{ held: boolean }[]>(
          `SELECT has_table_privilege('raseed_auth', 'public."${table}"', '${privilege}') AS held`,
        );
        expect({ table, privilege, held: rows[0]?.held }).toEqual({ table, privilege, held: false });
      }
      const columns = await admin.$queryRawUnsafe<{ held: boolean }[]>(
        `SELECT has_any_column_privilege('raseed_auth', 'public."${table}"', 'SELECT, INSERT, UPDATE, REFERENCES') AS held`,
      );
      expect({ table, columnLevel: columns[0]?.held }).toEqual({ table, columnLevel: false });
    }
  });

  it('and a query as that role is refused', async () => {
    const auth = new PrismaClient({ datasourceUrl: process.env.TEST_AUTH_DATABASE_URL });
    try {
      await expect(auth.$queryRawUnsafe('SELECT 1 FROM "movements" LIMIT 1')).rejects.toThrow(/permission denied/i);
    } finally {
      await auth.$disconnect();
    }
  });
});

// The M2 tables: a transfer, its lines and an edit request are documents whose identifying
// columns (who, from where, what, how much was sent) are fixed at insert. The app role may move
// a document through its lifecycle (status, receipt, cancellation, decision) and nothing else,
// and may never delete one: a cancelled transfer or a rejected request stays on record.
describe('transfers, transfer lines and edit requests are insert-once documents for the application role', () => {
  let prisma: PrismaService;
  let admin: PrismaClient;
  let f: LedgerFixture;
  let t: TransferFixture;
  const ctx = () => ({ companyId: f.companyId, userId: f.userId, role: 'STORES_MANAGER' as const, homeProjectId: null });
  const asApp = (sql: string, ...params: unknown[]) => prisma.runInTenant(ctx(), (db) => db.$executeRawUnsafe(sql, ...params));

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    admin = new PrismaClient({ datasourceUrl: process.env.TEST_ADMIN_DATABASE_URL });
    f = await insertLedgerFixture(admin);
    t = await insertTransferFixture(admin, f);
  });

  afterAll(async () => {
    await deleteLedgerFixture(admin, f);
    await admin.$disconnect();
    await prisma.onModuleDestroy();
  });

  it.each([
    ['transfers', () => t.transferId],
    ['transfer_lines', () => t.transferLineId],
    ['edit_requests', () => t.editRequestId],
  ])('refuses to delete from %s', async (table, id) => {
    const refusal = await pgRejection(asApp(`DELETE FROM "${table}" WHERE "id" = $1::uuid`, id()));
    expect(refusal.code).toBe('42501');
    const rows = await admin.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM "${table}" WHERE id = $1::uuid`, id());
    expect(rows).toHaveLength(1);
  });

  it.each([
    ['transfer_lines.sentQty', `UPDATE "transfer_lines" SET "sentQty" = 1 WHERE "id" = $1::uuid`, () => t.transferLineId],
    ['transfer_lines.itemId', `UPDATE "transfer_lines" SET "itemId" = "itemId" WHERE "id" = $1::uuid`, () => t.transferLineId],
    ['transfers.fromProjectId', `UPDATE "transfers" SET "fromProjectId" = "fromProjectId" WHERE "id" = $1::uuid`, () => t.transferId],
    ['transfers.occurredAt', `UPDATE "transfers" SET "occurredAt" = now() WHERE "id" = $1::uuid`, () => t.transferId],
    ['edit_requests.movementId', `UPDATE "edit_requests" SET "movementId" = "movementId" WHERE "id" = $1::uuid`, () => t.editRequestId],
    ['edit_requests.reason', `UPDATE "edit_requests" SET "reason" = 'rewritten' WHERE "id" = $1::uuid`, () => t.editRequestId],
  ])('refuses to rewrite %s, even to its own value', async (_column, sql, id) => {
    const refusal = await pgRejection(asApp(sql, id()));
    expect(refusal.code).toBe('42501');
  });

  it('allows the lifecycle columns to be written', async () => {
    await expect(
      asApp(
        `UPDATE "transfers" SET "status" = 'CANCELLED', "cancelledAt" = now(), "cancelledById" = $2::uuid,
           "cancelReason" = 'Wrong site', "receivedAt" = NULL, "receivedById" = NULL, "updatedAt" = now()
         WHERE "id" = $1::uuid`,
        t.transferId,
        f.userId,
      ),
    ).resolves.toBe(1);
    await expect(
      asApp(`UPDATE "transfer_lines" SET "receivedQty" = 10, "unitCost" = 800 WHERE "id" = $1::uuid`, t.transferLineId),
    ).resolves.toBe(1);
    await expect(
      asApp(
        `UPDATE "edit_requests" SET "status" = 'REJECTED', "decidedById" = $2::uuid, "decidedAt" = now(),
           "decisionNote" = 'No', "voidMovementId" = NULL, "replacementMovementId" = NULL, "updatedAt" = now()
         WHERE "id" = $1::uuid`,
        t.editRequestId,
        f.userId,
      ),
    ).resolves.toBe(1);
  });

  it('still lets the app role insert into each table', async () => {
    const transferId = randomUUID();
    await prisma.runInTenant(ctx(), async (db) => {
      await db.$executeRaw`INSERT INTO "transfers" (id, "companyId", "fromProjectId", "toProjectId", "occurredAt", "dispatchedById", "updatedAt")
        VALUES (${transferId}::uuid, ${f.companyId}::uuid, ${t.toProjectId}::uuid, ${f.projectId}::uuid, now(), ${f.userId}::uuid, now())`;
      await db.$executeRaw`INSERT INTO "transfer_lines" (id, "companyId", "transferId", "itemId", "sentQty")
        VALUES (gen_random_uuid(), ${f.companyId}::uuid, ${transferId}::uuid, ${f.itemId}::uuid, 1)`;
      await db.$executeRaw`INSERT INTO "edit_requests" (id, "companyId", "projectId", "movementId", kind, reason, "requestedById", status, "updatedAt")
        VALUES (gen_random_uuid(), ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.movementId}::uuid, 'CORRECT', 'Typo', ${f.userId}::uuid, 'CANCELLED', now())`;
    });
    const rows = await admin.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM transfer_lines WHERE "transferId" = ${transferId}::uuid`;
    expect(rows[0]?.n).toBe(1);
  });

  // The same equality shape as the movements test above: a later migration widening any of
  // these tables' writable surface fails here, not silently.
  it.each(Object.entries(WRITABLE_M2_COLUMNS))(
    'grants UPDATE on %s to exactly its lifecycle columns, and no table-level UPDATE or DELETE',
    async (table, expected) => {
      const granted = await admin.$queryRawUnsafe<{ column_name: string }[]>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
           AND has_column_privilege('raseed_app', format('public.%I', $1::text), column_name, 'UPDATE')
         `,
        table,
      );
      expect(granted.map((r) => r.column_name).sort()).toEqual(expected);
      const privileges = await admin.$queryRawUnsafe<{ update: boolean; delete: boolean }[]>(
        `SELECT has_table_privilege('raseed_app', format('public.%I', $1::text), 'UPDATE') AS "update",
                has_table_privilege('raseed_app', format('public.%I', $1::text), 'DELETE') AS "delete"`,
        table,
      );
      expect(privileges[0]).toEqual({ update: false, delete: false });
    },
  );
});

/**
 * The M3a tables' least-privilege grants, asserted for EQUALITY like the M2 ones above. A list
 * entry is added or removed, never renamed (its value is what movements were tagged with); a plan
 * line changes only its quantity; a per-project minimum only its value; an asset is edited freely
 * but deactivated, never deleted; an assignment is closed by its return and never deleted.
 */
const M3A_GRANTS: Record<string, { update: string[]; delete: boolean }> = {
  project_list_entries: { update: [], delete: true },
  plan_lines: { update: ['plannedQty', 'updatedAt'], delete: true },
  project_item_settings: { update: ['minQty'], delete: true },
  assets: {
    update: ['active', 'category', 'createdAt', 'name', 'notes', 'serialNumbers', 'totalQty', 'unitPrice', 'updatedAt'],
    delete: false,
  },
  asset_assignments: { update: ['condition', 'returnNotes', 'returnedAt', 'returnedById'], delete: false },
};

describe('M3a tables carry least-privilege grants for the application role', () => {
  let prisma: PrismaService;
  let admin: PrismaClient;
  let f: LedgerFixture;
  let m: M3aFixture;
  const ctx = () => ({ companyId: f.companyId, userId: f.userId, role: 'STORES_MANAGER' as const, homeProjectId: null });
  const asApp = (sql: string, ...params: unknown[]) => prisma.runInTenant(ctx(), (db) => db.$executeRawUnsafe(sql, ...params));

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    admin = new PrismaClient({ datasourceUrl: process.env.TEST_ADMIN_DATABASE_URL });
    f = await insertLedgerFixture(admin);
    m = await insertM3aFixture(admin, f);
  });

  afterAll(async () => {
    await deleteLedgerFixture(admin, f);
    await admin.$disconnect();
    await prisma.onModuleDestroy();
  });

  it.each(Object.entries(M3A_GRANTS))(
    '%s: SELECT and INSERT, UPDATE on exactly its columns, no table-level UPDATE, DELETE as specified',
    async (table, expected) => {
      const granted = await admin.$queryRawUnsafe<{ column_name: string }[]>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
           AND has_column_privilege('raseed_app', format('public.%I', $1::text), column_name, 'UPDATE')`,
        table,
      );
      expect(granted.map((r) => r.column_name).sort()).toEqual(expected.update);
      const privileges = await admin.$queryRawUnsafe<{ select: boolean; insert: boolean; update: boolean; delete: boolean }[]>(
        `SELECT has_table_privilege('raseed_app', format('public.%I', $1::text), 'SELECT') AS "select",
                has_table_privilege('raseed_app', format('public.%I', $1::text), 'INSERT') AS "insert",
                has_table_privilege('raseed_app', format('public.%I', $1::text), 'UPDATE') AS "update",
                has_table_privilege('raseed_app', format('public.%I', $1::text), 'DELETE') AS "delete"`,
        table,
      );
      expect(privileges[0]).toEqual({ select: true, insert: true, update: false, delete: expected.delete });
    },
  );

  it.each([
    ['assets', () => m.assetId],
    ['asset_assignments', () => m.assetAssignmentId],
  ])('refuses to delete from %s (deactivate or return instead)', async (table, id) => {
    const refusal = await pgRejection(asApp(`DELETE FROM "${table}" WHERE "id" = $1::uuid`, id()));
    expect(refusal.code).toBe('42501');
  });

  it.each([
    ['project_list_entries.value', `UPDATE "project_list_entries" SET "value" = 'Renamed' WHERE "id" = $1::uuid`, () => m.projectListEntryId],
    ['plan_lines.itemId', `UPDATE "plan_lines" SET "itemId" = "itemId" WHERE "id" = $1::uuid`, () => m.planLineId],
    ['plan_lines.block', `UPDATE "plan_lines" SET "block" = 'Block B' WHERE "id" = $1::uuid`, () => m.planLineId],
    ['assets.companyId', `UPDATE "assets" SET "companyId" = "companyId" WHERE "id" = $1::uuid`, () => m.assetId],
    ['asset_assignments.qty', `UPDATE "asset_assignments" SET "qty" = 1 WHERE "id" = $1::uuid`, () => m.assetAssignmentId],
    // D-028: a return writes returnNotes; the issue's own notes are never overwritten.
    ['asset_assignments.notes', `UPDATE "asset_assignments" SET "notes" = 'rewritten' WHERE "id" = $1::uuid`, () => m.assetAssignmentId],
    ['asset_assignments.assetId', `UPDATE "asset_assignments" SET "assetId" = "assetId" WHERE "id" = $1::uuid`, () => m.assetAssignmentId],
  ])('refuses to rewrite %s, even to its own value', async (_column, sql, id) => {
    const refusal = await pgRejection(asApp(sql, id()));
    expect(refusal.code).toBe('42501');
  });

  it('allows the permitted writes, including deleting a plan line and a list entry', async () => {
    await expect(asApp(`UPDATE "plan_lines" SET "plannedQty" = 600, "updatedAt" = now() WHERE "id" = $1::uuid`, m.planLineId)).resolves.toBe(1);
    await expect(
      asApp(`UPDATE "project_item_settings" SET "minQty" = NULL WHERE "projectId" = $1::uuid AND "itemId" = $2::uuid`, f.projectId, f.itemId),
    ).resolves.toBe(1);
    await expect(asApp(`UPDATE "assets" SET "active" = false, "name" = 'Scaffold set', "updatedAt" = now() WHERE "id" = $1::uuid`, m.assetId)).resolves.toBe(1);
    await expect(
      asApp(
        `UPDATE "asset_assignments" SET "returnedAt" = now(), "condition" = 'GOOD', "returnedById" = $2::uuid, "returnNotes" = 'ok'
         WHERE "id" = $1::uuid`,
        m.assetAssignmentId,
        f.userId,
      ),
    ).resolves.toBe(1);
    await expect(asApp(`DELETE FROM "plan_lines" WHERE "id" = $1::uuid`, m.planLineId)).resolves.toBe(1);
    await expect(asApp(`DELETE FROM "project_list_entries" WHERE "id" = $1::uuid`, m.projectListEntryId)).resolves.toBe(1);
  });
});
