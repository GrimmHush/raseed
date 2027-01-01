import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { bilingualHeader, EXAMPLE_MARKER, IMPORT_TEMPLATES, type RoleValue } from '@raseed/shared';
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
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { pgRejection } from './helpers/pg-error';
import { forgeAccess } from './helpers/tenants';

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
  edit_requests: ['decidedAt', 'decidedById', 'decisionNote', 'decisionSeenAt', 'replacementMovementId', 'status', 'updatedAt', 'voidMovementId'],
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
    await prisma.close();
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
    // D-240: the document a line was entered on.
    ['documentId', `UPDATE "movements" SET "documentId" = NULL WHERE "id" = $1::uuid`],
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

  // Each write is one the value trigger allows (C4, D-120): the replay's pair, a late price on a pending receipt, a
  // void. On a pending receipt inserted for it (as the admin role), so the price write is a legal transition.
  it('allows the valuation columns to be written', async () => {
    const id = randomUUID();
    await admin.$executeRaw`INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty,
        "pricePending", "occurredAt", "createdById")
      VALUES (${id}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.itemId}::uuid, 'RECEIPT', 'IN', 100, true, now(), ${f.userId}::uuid)`;
    const updated = await prisma.runInTenant(
      ctx(),
      (db) => db.$executeRaw`UPDATE "movements"
        SET "unitCost" = 816.6667, "totalValue" = 81666.67, "unitPrice" = 816.6667, "pricePending" = false
        WHERE "id" = ${id}::uuid`,
    );
    expect(updated).toBe(1);
    const voided = await prisma.runInTenant(
      ctx(),
      (db) => db.$executeRaw`UPDATE "movements" SET "voided" = true WHERE "id" = ${id}::uuid`,
    );
    expect(voided).toBe(1);
    const rows = await admin.$queryRaw<
      { qty: string; unitCost: string | null; totalValue: string | null; unitPrice: string | null; pricePending: boolean; voided: boolean }[]
    >`SELECT qty::text, "unitCost"::text, "totalValue"::text, "unitPrice"::text, "pricePending", voided
      FROM movements WHERE id = ${id}::uuid`;
    expect(rows[0]).toEqual({
      qty: '100.000',
      unitCost: '816.6667',
      totalValue: '81666.67',
      unitPrice: '816.6667',
      pricePending: false,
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
      // M38
      'stock_counts', 'stock_count_lines',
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
    await prisma.close();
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
           "decisionNote" = 'No', "decisionSeenAt" = NULL, "voidMovementId" = NULL, "replacementMovementId" = NULL, "updatedAt" = now()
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
 * but deactivated, and deleted only by an import undo while never assigned (C23); an assignment is closed by its return and never deleted.
 */
const M3A_GRANTS: Record<string, { update: string[]; delete: boolean }> = {
  project_list_entries: { update: [], delete: true },
  plan_lines: { update: ['plannedQty', 'updatedAt'], delete: true },
  // M15 (O8, D-128): the edit version is bumped with the minimum (migration 20261215170000_m15_edit_versions).
  project_item_settings: { update: ['minQty', 'version'], delete: true },
  assets: {
    update: ['active', 'category', 'createdAt', 'name', 'notes', 'serialNumbers', 'totalQty', 'unitPrice', 'updatedAt'],
    // C23 (M15 Task 4): an asset import's undo deletes the never-assigned assets it wrote; an assigned one is kept by
    // asset_assignments' foreign key (assets.e2e-spec.ts 'an assigned asset cannot be deleted (FK)').
    delete: true,
  },
  asset_assignments: { update: ['condition', 'returnNotes', 'returnedAt', 'returnedById'], delete: false },
  // M38 (D-243): a count is closed, never removed; a line's item never changes.
  stock_counts: { update: ['cancelledAt', 'cancelledById', 'postedAt', 'postedById', 'status', 'updatedAt'], delete: false },
  stock_count_lines: { update: ['adjustmentMovementId', 'countedAt', 'countedById', 'countedQty', 'version'], delete: false },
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
    await prisma.close();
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

  it.each([['asset_assignments', () => m.assetAssignmentId]])('refuses to delete from %s (return instead)', async (table, id) => {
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

/**
 * C4 (D-120): the column grants above say WHICH valuation columns the app may write; they cannot say to what. The
 * BEFORE UPDATE trigger `movements_value_rules` (migration 20261215130000_m15_movement_value_trigger) refuses the
 * value changes no code path makes: un-voiding a row, setting pricePending back to true, changing a unitPrice other
 * than by pricing a pending, unvoided receipt, and (M16, D-132, migration 20261215180000_m16_carryover) clearing
 * pricePending without a unitPrice. It binds every role, the owner and the admin
 * included, so each refusal is asserted as the app role AND on the admin connection.
 */
describe('movement value rules hold for every role (C4, D-120)', () => {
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
    await prisma.close();
  });

  /** A RECEIPT in the fixture's ledger in the given state, inserted as the admin role. */
  async function receipt(state: State): Promise<string> {
    const id = randomUUID();
    await admin.$executeRaw`INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty,
        "unitPrice", "pricePending", voided, "occurredAt", "createdById")
      VALUES (${id}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.itemId}::uuid, 'RECEIPT', 'IN', 10,
        ${state.unitPrice}::numeric, ${state.pricePending}, ${state.voided}, now(), ${f.userId}::uuid)`;
    return id;
  }

  const stateOf = async (id: string) =>
    (
      await admin.$queryRaw<{ unitPrice: string | null; pricePending: boolean; voided: boolean }[]>`
        SELECT "unitPrice"::text AS "unitPrice", "pricePending", voided FROM movements WHERE id = ${id}::uuid`
    )[0];

  const asApp = (sql: string, id: string) => prisma.runInTenant(ctx(), (db) => db.$executeRawUnsafe(sql, id));
  const asAdmin = (sql: string, id: string) => admin.$executeRawUnsafe(sql, id);

  type State = { unitPrice: string | null; pricePending: boolean; voided: boolean };
  const PRICED: State = { unitPrice: '800', pricePending: false, voided: false };
  const REFUSALS: [string, State, string, string][] = [
    ['un-voiding a movement is refused', { ...PRICED, voided: true }, `UPDATE movements SET voided = false WHERE id = $1::uuid`, 'voided'],
    ['setting pricePending back to true is refused', PRICED, `UPDATE movements SET "pricePending" = true WHERE id = $1::uuid`, 'pricePending'],
    ['re-pricing a priced receipt is refused', PRICED, `UPDATE movements SET "unitPrice" = 900 WHERE id = $1::uuid`, 'unitPrice'],
    [
      'pricing a voided pending receipt is refused',
      { unitPrice: null, pricePending: true, voided: true },
      `UPDATE movements SET "unitPrice" = 900, "pricePending" = false WHERE id = $1::uuid`,
      'unitPrice',
    ],
    // M16 (D-132), rule 4: a pending receipt leaves pending only with a price. The control below clears the flag with
    // a unitPrice and passes.
    [
      'clearing pricePending without a unitPrice is refused',
      { unitPrice: null, pricePending: true, voided: false },
      `UPDATE movements SET "pricePending" = false WHERE id = $1::uuid`,
      'pricePending',
    ],
  ];

  describe.each([
    ['as the app role', asApp],
    ['on the admin connection', asAdmin],
  ])('%s', (_who, run) => {
    it.each(REFUSALS)('%s', async (_name, state, sql, column) => {
      const id = await receipt(state);
      const refusal = await pgRejection(run(sql, id));
      expect(refusal.code).toBe('P0001');
      expect(refusal.message).toContain(`movements."${column}"`);
      const after = await stateOf(id);
      expect(after).toEqual({
        unitPrice: state.unitPrice === null ? null : `${state.unitPrice}.0000`,
        pricePending: state.pricePending,
        voided: state.voided,
      });
    });

    // The controls: the transitions the app makes still pass on the same connection, so a refusal above is the rule
    // and not a connection that can write nothing.
    it('still prices a pending receipt, voids a row, and rewrites a unitPrice to its own value', async () => {
      const pending = await receipt({ unitPrice: null, pricePending: true, voided: false });
      await expect(run(`UPDATE movements SET "unitPrice" = 900, "pricePending" = false WHERE id = $1::uuid`, pending)).resolves.toBe(1);
      const priced = await receipt(PRICED);
      await expect(run(`UPDATE movements SET "unitPrice" = 800, voided = true WHERE id = $1::uuid`, priced)).resolves.toBe(1);
      expect(await stateOf(pending)).toEqual({ unitPrice: '900.0000', pricePending: false, voided: false });
      expect(await stateOf(priced)).toEqual({ unitPrice: '800.0000', pricePending: false, voided: true });
    });
  });

  // T3 minor (D-120): the rules bind the app role because it cannot switch them off. Each statement runs in a tenant
  // transaction that is always rolled back: if one ever succeeded, the probe throws ROLLBACK_PROBE before the commit,
  // so a regression fails this test without leaving raseed_test altered.
  it.each([
    ['ALTER TABLE ... DISABLE TRIGGER', `ALTER TABLE movements DISABLE TRIGGER movements_value_rules`],
    ['ALTER TABLE ... DISABLE TRIGGER ALL', `ALTER TABLE movements DISABLE TRIGGER ALL`],
    ['DROP TRIGGER', `DROP TRIGGER movements_value_rules ON movements`],
    [
      'CREATE OR REPLACE FUNCTION',
      `CREATE OR REPLACE FUNCTION movements_value_rules() RETURNS trigger LANGUAGE plpgsql AS $fn$ BEGIN RETURN NEW; END $fn$`,
    ],
    ['DROP FUNCTION', `DROP FUNCTION movements_value_rules() CASCADE`],
    ['SET session_replication_role = replica', `SET LOCAL session_replication_role = replica`],
  ])('the app role cannot switch the rules off: %s is refused', async (_name, ddl) => {
    const refusal = await pgRejection(
      prisma.runInTenant(ctx(), async (db) => {
        await db.$executeRawUnsafe(ddl);
        throw new Error('ROLLBACK_PROBE: the statement succeeded as the app role');
      }),
    );
    expect(refusal.code).toBe('42501');
    const [trigger] = await admin.$queryRaw<{ enabled: string }[]>`
      SELECT tgenabled::text AS enabled FROM pg_trigger WHERE tgname = 'movements_value_rules' AND tgrelid = 'public.movements'::regclass`;
    expect(trigger).toEqual({ enabled: 'O' });
    // Still enforced afterwards.
    const id = await receipt({ ...PRICED, voided: true });
    expect((await pgRejection(asApp(`UPDATE movements SET voided = false WHERE id = $1::uuid`, id))).code).toBe('P0001');
  });

  it('control: the same probe on the admin connection succeeds, is seen as ROLLBACK_PROBE, and is rolled back', async () => {
    const refusal = await pgRejection(
      admin.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`ALTER TABLE movements DISABLE TRIGGER movements_value_rules`);
        throw new Error('ROLLBACK_PROBE: the statement succeeded as the admin role');
      }),
    );
    expect(refusal).toMatchObject({ code: undefined, message: expect.stringContaining('ROLLBACK_PROBE') });
    const [trigger] = await admin.$queryRaw<{ enabled: string }[]>`
      SELECT tgenabled::text AS enabled FROM pg_trigger WHERE tgname = 'movements_value_rules' AND tgrelid = 'public.movements'::regclass`;
    expect(trigger).toEqual({ enabled: 'O' });
  });
});

/**
 * A3 (D-120): every UPDATE the application makes on movements, driven through HTTP, still passes the value trigger.
 * The four by symbol: `CorrectionsService.writeVoid` (voided), `MovementsService.setPrice` (unitPrice, pricePending),
 * `ValuationService.recomputeOne` (unitCost, totalValue) and `ValuationService.carryTransferCosts` (sourceUnitCost).
 * Import commit and undo write movements by INSERT only (their voids are new VOID rows through writeVoid).
 */
describe('the value trigger allows every application UPDATE (A3, D-120)', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let founderToken: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t: string) => http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const patch = (path: string, body: object, t: string) => http().patch(path).set('authorization', `Bearer ${t}`).send(body);
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

  async function newUser(role: RoleValue, homeProjectId: string | null) {
    const user = await ctx.owner.user.create({
      data: {
        companyId,
        homeProjectId,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${randomUUID()}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return forgeAccess(founderToken, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: 'device-x' });
  }

  beforeEach(async () => {
    await resetDb(ctx);
  });

  it('the trigger allows every app UPDATE: CorrectionsService.writeVoid, MovementsService.setPrice, ValuationService.recomputeOne (unitCost/totalValue), ValuationService.carryTransferCosts (sourceUnitCost), CorrectionsService.voidImported (an import undo)', async () => {
    // Not vacuous: the trigger is present and enabled.
    const trigger = await ctx.owner.$queryRaw<{ tgenabled: string }[]>`
      SELECT tgenabled::text AS tgenabled FROM pg_trigger WHERE tgrelid = 'public.movements'::regclass AND tgname = 'movements_value_rules'`;
    expect(trigger).toEqual([{ tgenabled: 'O' }]);

    const email = 'founder@example.com';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Company', name: 'Founder', email, password: 'correct horse battery', locale: 'en' })
      .expect(201);
    companyId = signup.body.company.id;
    founderToken = (
      await http().post('/auth/login').send({ identifier: email, password: 'correct horse battery', deviceId: 'device-founder' }).expect(200)
    ).body.accessToken;
    const projectA = (await ctx.owner.project.create({ data: { companyId, name: 'Site A', storekeeperCanEnterPrices: true } })).id;
    const projectB = (await ctx.owner.project.create({ data: { companyId, name: 'Site B', storekeeperCanEnterPrices: true } })).id;
    const sm = await newUser('STORES_MANAGER', projectA);
    const skA = await newUser('STOREKEEPER', projectA);
    const skB = await newUser('STOREKEEPER', projectB);
    const categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }, sm).expect(201)).body.id;
    const itemId = (await post('/catalog/items', { code: 'CEM-01', nameEn: 'Cement 50kg', categoryId, unit: 'bag' }, sm).expect(201)).body.id;

    // 100 @ 800 and 100 pending at A; 40 sent to B at the provisional average of 400 and received there.
    await post('/movements/receipt', { projectId: projectA, itemId, qty: '100', unitPrice: '800', occurredAt: ago(10) }, skA).expect(201);
    const pending = (await post('/movements/receipt', { projectId: projectA, itemId, qty: '100', occurredAt: ago(9) }, skA).expect(201)).body;
    const sent = (
      await post('/transfers', { fromProjectId: projectA, toProjectId: projectB, occurredAt: ago(5), lines: [{ itemId, qty: '40' }] }, skA).expect(201)
    ).body;
    await post(`/transfers/${sent.id}/receive`, { occurredAt: ago(4), lines: [{ lineId: sent.lines[0].id, receivedQty: '40' }] }, skB).expect(201);
    const tinBefore = await ctx.owner.movement.findFirstOrThrow({ where: { type: 'TRANSFER_IN', transferLineId: sent.lines[0].id } });
    expect(tinBefore.sourceUnitCost!.toString()).toBe('400');

    // setPrice (unitPrice, pricePending), then recomputeOne (A's unitCost/totalValue: the average becomes 900) and
    // carryTransferCosts (B's TRANSFER_IN sourceUnitCost).
    await patch(`/movements/${pending.id}/price`, { unitPrice: '1000' }, sm).expect(200);
    const priced = await ctx.owner.movement.findUniqueOrThrow({ where: { id: pending.id } });
    expect([priced.unitPrice!.toString(), priced.pricePending, priced.unitCost!.toString(), priced.totalValue!.toString()]).toEqual([
      '1000',
      false,
      '1000',
      '100000',
    ]);
    const out = await ctx.owner.movement.findFirstOrThrow({ where: { type: 'TRANSFER_OUT', transferLineId: sent.lines[0].id } });
    expect([out.unitCost!.toString(), out.totalValue!.toString()]).toEqual(['900', '36000']);
    const tin = await ctx.owner.movement.findUniqueOrThrow({ where: { id: tinBefore.id } });
    expect(tin.sourceUnitCost!.toString()).toBe('900');

    // writeVoid (voided) on an issue at B, then the replay of B's ledger without it.
    const issue = (await post('/movements/issue', { projectId: projectB, itemId, qty: '10', occurredAt: ago(3) }, skB).expect(201)).body;
    await post(`/movements/${issue.id}/void`, { reason: 'entered twice' }, founderToken).expect(201);
    expect((await ctx.owner.movement.findUniqueOrThrow({ where: { id: issue.id } })).voided).toBe(true);

    // voidImported (voided, filtered on the job's tag): a MOVEMENTS import of one receipt at A, then its undo.
    const columns = IMPORT_TEMPLATES.MOVEMENTS.columns;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('data');
    ws.addRow(columns.map((c) => bilingualHeader(c)));
    ws.addRow([EXAMPLE_MARKER, ...columns.slice(1).map((c) => c.example)]);
    const day = new Date(Date.now() - 48 * 3_600_000);
    const cells: Record<string, unknown> = {
      date: `${day.getUTCDate()}/${day.getUTCMonth() + 1}/${day.getUTCFullYear()}`,
      type: 'RECEIPT',
      itemCode: 'CEM-01',
      qty: 5,
      unitPrice: '700',
    };
    ws.addRow(columns.map((c) => cells[c.key] ?? null));
    const up = await http()
      .post('/imports')
      .set('authorization', `Bearer ${sm}`)
      .field('kind', 'MOVEMENTS')
      .field('projectId', projectA)
      .attach('file', Buffer.from(await wb.xlsx.writeBuffer()), {
        filename: 'append-only.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
      .expect(201);
    await post(`/imports/${up.body.id}/commit`, {}, sm).expect(200);
    const imported = await ctx.owner.movement.findFirstOrThrow({ where: { importJobId: up.body.id } });
    await post(`/imports/${up.body.id}/undo`, { reason: 'wrong file' }, sm).expect(200);
    expect((await ctx.owner.movement.findUniqueOrThrow({ where: { id: imported.id } })).voided).toBe(true);
  });
});
