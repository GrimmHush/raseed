import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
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

// CHECK constraints on rows that cannot be repaired by the app role. Run as ADMIN
// so neither the Zod schemas, the extension nor the column grants are involved: a
// refusal can only come from the constraint. Each has a control on the boundary.
describe('ledger and catalog CHECK constraints', () => {
  let admin: PrismaClient;
  let f: LedgerFixture;
  const CHECK = /violates check constraint/i;

  beforeAll(async () => {
    admin = new PrismaClient({ datasourceUrl: process.env.TEST_ADMIN_DATABASE_URL });
    f = await insertLedgerFixture(admin);
  });
  afterAll(async () => {
    try {
      await deleteLedgerFixture(admin, f);
    } finally {
      await admin.$disconnect();
    }
  });

  const insertMovement = (qty: string, unitPrice: string | null = null, unitCost: string | null = null) =>
    admin.$executeRaw`INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty,
        "unitPrice", "unitCost", "occurredAt", "createdById")
      VALUES (${randomUUID()}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.itemId}::uuid,
        'RECEIPT', 'IN', ${qty}::numeric, ${unitPrice}::numeric, ${unitCost}::numeric, now(), ${f.userId}::uuid)`;

  describe('movements', () => {
    it('accepts the smallest quantity and zero prices (a free delivery is real)', async () => {
      await expect(insertMovement('0.001', '0', '0')).resolves.toBe(1);
    });
    it('refuses a zero quantity', async () => {
      await expect(insertMovement('0')).rejects.toThrow(CHECK);
    });
    it('refuses a negative quantity', async () => {
      await expect(insertMovement('-1')).rejects.toThrow(CHECK);
    });
    it('refuses a negative unit price', async () => {
      await expect(insertMovement('1', '-0.0001')).rejects.toThrow(CHECK);
    });
    it('refuses a negative unit cost', async () => {
      await expect(insertMovement('1', null, '-0.0001')).rejects.toThrow(CHECK);
    });
  });

  describe('ledger_checkpoints (M24, D-195)', () => {
    /** A checkpoint on a fresh movement of the fixture ledger (the movement id is the primary key). */
    const insertCheckpoint = async (rowsFolded: number, pricePendingCount: number, avgCost: string) => {
      const movementId = randomUUID();
      await admin.$executeRaw`INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty,
          "unitPrice", "occurredAt", "createdById")
        VALUES (${movementId}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.itemId}::uuid,
          'RECEIPT', 'IN', 1, 1, now(), ${f.userId}::uuid)`;
      return admin.$executeRaw`INSERT INTO ledger_checkpoints ("movementId", "companyId", "projectId", "itemId", "occurredAt",
          "movementCreatedAt", "rowsFolded", qty, "avgCost", "pricePendingCount")
        VALUES (${movementId}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.itemId}::uuid, now(), now(),
          ${rowsFolded}::int, 1, ${avgCost}, ${pricePendingCount}::int)`;
    };

    it('ledger_checkpoints: refuses rowsFolded 0, a negative pricePendingCount and an avgCost in exponent notation, accepts the boundary values', async () => {
      await expect(insertCheckpoint(0, 0, '1')).rejects.toThrow(/ledger_checkpoints_rows_folded_positive/);
      await expect(insertCheckpoint(1, -1, '1')).rejects.toThrow(/ledger_checkpoints_price_pending_nonnegative/);
      for (const bad of ['1e-7', '1E+3', '1.', '.5', '', ' 1', '+1', 'NaN']) {
        await expect(insertCheckpoint(1, 0, bad)).rejects.toThrow(/ledger_checkpoints_avg_cost_decimal/);
      }
      // The boundaries: one row folded, no pending price, and every shape Decimal#toFixed() writes.
      for (const good of ['0', '-0', '820', '533.3333333333333333333333333', '-12.5']) {
        await expect(insertCheckpoint(1, 0, good)).resolves.toBe(1);
      }
    });
  });

  describe('sync_commands_type_known (M15 Task 10, D-126)', () => {
    afterAll(() => admin.$executeRaw`DELETE FROM sync_commands WHERE "companyId" = ${f.companyId}::uuid`);

    const insertCommand = (type: string) =>
      pgRejection(
        admin.$executeRaw`INSERT INTO sync_commands (id, "companyId", "userId", "deviceId", type, "resultId")
          VALUES (${randomUUID()}, ${f.companyId}::uuid, ${f.userId}::uuid, 'dev', ${type}, ${randomUUID()}::uuid)`,
      );

    it('accepts TRANSFER_DISPATCH (and the old TRANSFER_RECEIVE as the control)', async () => {
      await expect(admin.$executeRaw`INSERT INTO sync_commands (id, "companyId", "userId", "deviceId", type, "resultId")
        VALUES (${randomUUID()}, ${f.companyId}::uuid, ${f.userId}::uuid, 'dev', 'TRANSFER_DISPATCH', ${randomUUID()}::uuid)`).resolves.toBe(1);
      await expect(admin.$executeRaw`INSERT INTO sync_commands (id, "companyId", "userId", "deviceId", type, "resultId")
        VALUES (${randomUUID()}, ${f.companyId}::uuid, ${f.userId}::uuid, 'dev', 'TRANSFER_RECEIVE', ${randomUUID()}::uuid)`).resolves.toBe(1);
    });

    it.each(['RECEIPT_LINES', 'ISSUE_LINES'])('accepts %s (D-240)', async (type) => {
      await expect(admin.$executeRaw`INSERT INTO sync_commands (id, "companyId", "userId", "deviceId", type, "resultId")
        VALUES (${randomUUID()}, ${f.companyId}::uuid, ${f.userId}::uuid, 'dev', ${type}, ${randomUUID()}::uuid)`).resolves.toBe(1);
    });

    it('accepts TRANSFER_RECEIVE_REST (M38, D-239)', async () => {
      await expect(admin.$executeRaw`INSERT INTO sync_commands (id, "companyId", "userId", "deviceId", type, "resultId")
        VALUES (${randomUUID()}, ${f.companyId}::uuid, ${f.userId}::uuid, 'dev', 'TRANSFER_RECEIVE_REST', ${randomUUID()}::uuid)`).resolves.toBe(1);
    });

    it('still refuses an unknown type, by SQLSTATE and constraint name', async () => {
      const refusal = await insertCommand('TRANSFER_TELEPORT');
      expect(refusal.code).toBe('23514');
      expect(refusal.message).toContain('sync_commands_type_known');
    });
  });

  // M2. Each refusal is asserted by SQLSTATE and constraint name, so a different CHECK (or a
  // NOT NULL) firing on a malformed probe cannot pass for the one under test.
  describe('M2 transfers, edit requests and void reasons', () => {
    let t: TransferFixture;
    beforeAll(async () => {
      t = await insertTransferFixture(admin, f);
    });
    const expectCheck = async (call: Promise<unknown>, constraint: string) => {
      const refusal = await pgRejection(call);
      expect(refusal.code).toBe('23514');
      expect(refusal.message).toContain(constraint);
    };

    it('transfers_distinct_projects: refuses a transfer from a project to itself', async () => {
      await expectCheck(
        admin.$executeRaw`INSERT INTO transfers (id, "companyId", "fromProjectId", "toProjectId", "occurredAt", "dispatchedById", "updatedAt")
          VALUES (${randomUUID()}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.projectId}::uuid, now(), ${f.userId}::uuid, now())`,
        'transfers_distinct_projects',
      );
    });

    const insertLine = (sentQty: string, receivedQty: string | null) =>
      admin.$transaction(async (tx) => {
        const itemId = randomUUID();
        await tx.$executeRaw`INSERT INTO items (id, "companyId", code, "nameEn", "categoryId", unit, "createdAt", "updatedAt")
          VALUES (${itemId}::uuid, ${f.companyId}::uuid, ${`L-${itemId.slice(0, 8)}`}, 'Line item', ${f.categoryId}::uuid, 'bag', now(), now())`;
        return tx.$executeRaw`INSERT INTO transfer_lines (id, "companyId", "transferId", "itemId", "sentQty", "receivedQty")
          VALUES (${randomUUID()}::uuid, ${f.companyId}::uuid, ${t.transferId}::uuid, ${itemId}::uuid,
            ${sentQty}::numeric, ${receivedQty}::numeric)`;
      });

    it('transfer_lines_sent_positive: refuses a zero or negative sent quantity, accepts the smallest', async () => {
      await expect(insertLine('0.001', null)).resolves.toBe(1);
      await expectCheck(insertLine('0', null), 'transfer_lines_sent_positive');
      await expectCheck(insertLine('-1', null), 'transfer_lines_sent_positive');
    });

    it('transfer_lines_received_range: accepts 0 to sentQty and NULL, refuses outside it', async () => {
      await expect(insertLine('5', null)).resolves.toBe(1);
      await expect(insertLine('5', '0')).resolves.toBe(1);
      await expect(insertLine('5', '5')).resolves.toBe(1);
      await expectCheck(insertLine('5', '5.001'), 'transfer_lines_received_range');
      await expectCheck(insertLine('5', '-0.001'), 'transfer_lines_received_range');
    });

    it('transfer_lines_received_range also binds a later receipt (an UPDATE)', async () => {
      await expectCheck(
        admin.$executeRaw`UPDATE transfer_lines SET "receivedQty" = 11 WHERE id = ${t.transferLineId}::uuid`,
        'transfer_lines_received_range',
      );
    });

    const insertTyped = (type: string, direction: string, reason: string | null) =>
      admin.$executeRaw`INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty, "occurredAt", "createdById", reason)
        VALUES (${randomUUID()}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.itemId}::uuid,
          ${type}::"MovementType", ${direction}::"MovementDirection", 1, now(), ${f.userId}::uuid, ${reason})`;

    it.each([['ADJUSTMENT'], ['VOID']])('movements_reason_required: refuses %s without a reason, accepts it with one', async (type) => {
      await expect(insertTyped(type, 'OUT', 'Stock count')).resolves.toBe(1);
      await expectCheck(insertTyped(type, 'OUT', null), 'movements_reason_required');
    });

    it('movements_reason_required: other types need no reason', async () => {
      await expect(insertTyped('ISSUE', 'OUT', null)).resolves.toBe(1);
    });

    const insertRequest = (status: string) =>
      admin.$executeRaw`INSERT INTO edit_requests (id, "companyId", "projectId", "movementId", kind, reason, "requestedById", status, "updatedAt")
        VALUES (${randomUUID()}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.movementId}::uuid, 'CORRECT', 'x',
          ${f.userId}::uuid, ${status}::"EditRequestStatus", now())`;

    it('edit_requests_one_pending: refuses a second PENDING request on one movement with 23505', async () => {
      // The fixture already holds one PENDING request on f.movementId.
      const refusal = await pgRejection(insertRequest('PENDING'));
      expect(refusal.code).toBe('23505');
      // Prisma's raw-query error carries only the DETAIL line, never the constraint name, so the
      // same insert is repeated inside PL/pgSQL, which reads CONSTRAINT_NAME off the error and
      // re-raises it as the DETAIL, the one field Prisma passes through.
      // The ids are generated UUIDs, so interpolating them is safe.
      const named = await pgRejection(
        admin.$executeRawUnsafe(`
          DO $$ DECLARE c text; BEGIN
            INSERT INTO edit_requests (id, "companyId", "projectId", "movementId", kind, reason, "requestedById", status, "updatedAt")
            VALUES (gen_random_uuid(), '${f.companyId}', '${f.projectId}', '${f.movementId}', 'CORRECT', 'x', '${f.userId}', 'PENDING', now());
          EXCEPTION WHEN unique_violation THEN
            GET STACKED DIAGNOSTICS c = CONSTRAINT_NAME;
            RAISE EXCEPTION 'unique violation' USING ERRCODE = 'unique_violation', DETAIL = 'violated constraint: ' || c;
          END $$`),
      );
      expect(named.code).toBe('23505');
      expect(named.message).toContain('violated constraint: edit_requests_one_pending');
    });

    it('edit_requests_one_pending: decided and cancelled requests on the same movement do not count', async () => {
      await expect(insertRequest('REJECTED')).resolves.toBe(1);
      await expect(insertRequest('APPROVED')).resolves.toBe(1);
      await expect(insertRequest('CANCELLED')).resolves.toBe(1);
    });
  });

  // M3a. CHECKs asserted by SQLSTATE and name; the raw unique indexes by name through the same
  // PL/pgSQL re-raise as edit_requests_one_pending, because Prisma drops the constraint name.
  describe('M3a plan lines, project lists, assets, assignments and ISSUE requests', () => {
    let m: M3aFixture;
    beforeAll(async () => {
      m = await insertM3aFixture(admin, f);
    });
    const expectCheck = async (call: Promise<unknown>, constraint: string) => {
      const refusal = await pgRejection(call);
      expect(refusal.code).toBe('23514');
      expect(refusal.message).toContain(constraint);
    };
    /** Runs `sql` in a DO block and re-raises a unique violation with its constraint name in DETAIL. */
    const expectUnique = async (sql: string, constraint: string) => {
      const named = await pgRejection(
        admin.$executeRawUnsafe(`
          DO $$ DECLARE c text; BEGIN
            ${sql};
          EXCEPTION WHEN unique_violation THEN
            GET STACKED DIAGNOSTICS c = CONSTRAINT_NAME;
            RAISE EXCEPTION 'unique violation' USING ERRCODE = 'unique_violation', DETAIL = 'violated constraint: ' || c;
          END $$`),
      );
      expect(named.code).toBe('23505');
      expect(named.message).toContain(`violated constraint: ${constraint}`);
    };
    const lit = (v: string | null) => (v === null ? 'NULL' : `'${v}'`);
    // The ids are generated UUIDs and the values literals below, so interpolating them is safe.
    const planLineSql = (block: string | null, element: string | null, qty = '1') =>
      `INSERT INTO plan_lines (id, "companyId", "projectId", "itemId", block, element, "plannedQty", "updatedAt")
       VALUES (gen_random_uuid(), '${f.companyId}', '${f.projectId}', '${f.itemId}', ${lit(block)}, ${lit(element)}, ${qty}, now())`;

    it('plan_lines_planned_positive: refuses a zero or negative planned quantity, accepts the smallest', async () => {
      await expect(admin.$executeRawUnsafe(planLineSql('P', 'smallest', '0.001'))).resolves.toBe(1);
      await expectCheck(admin.$executeRawUnsafe(planLineSql('P', 'zero', '0')), 'plan_lines_planned_positive');
      await expectCheck(admin.$executeRawUnsafe(planLineSql('P', 'negative', '-1')), 'plan_lines_planned_positive');
    });

    it('plan_lines_unique: two lines with no block and no element are duplicates', async () => {
      await expect(admin.$executeRawUnsafe(planLineSql(null, null))).resolves.toBe(1);
      await expectUnique(planLineSql(null, null), 'plan_lines_unique');
    });

    it('plan_lines_unique: the fixture line (Block A, no element) collides; another element does not', async () => {
      await expectUnique(planLineSql('Block A', null), 'plan_lines_unique');
      await expect(admin.$executeRawUnsafe(planLineSql('Block A', 'Slab'))).resolves.toBe(1);
    });

    it('plan_lines_unique: ignores case, so "block a" collides with the fixture "Block A" (D-026)', async () => {
      await expectUnique(planLineSql('block a', null), 'plan_lines_unique');
      await expectUnique(planLineSql('BLOCK A', null), 'plan_lines_unique');
      await expect(admin.$executeRawUnsafe(planLineSql('Block C', 'Beam'))).resolves.toBe(1);
      await expectUnique(planLineSql('block c', 'BEAM'), 'plan_lines_unique'); // the element is case-blind too
    });

    const listSql = (kind: string, value: string) =>
      `INSERT INTO project_list_entries (id, "companyId", "projectId", kind, value)
       VALUES (gen_random_uuid(), '${f.companyId}', '${f.projectId}', '${kind}', '${value}')`;

    it('project_list_entries_unique: a value differing only in case is the same entry; another kind is not', async () => {
      await expectUnique(listSql('BLOCK', 'BLOCK a'), 'project_list_entries_unique');
      await expect(admin.$executeRawUnsafe(listSql('FLOOR', 'Block A'))).resolves.toBe(1);
    });

    it('assets_total_qty_non_negative: accepts zero, refuses below it', async () => {
      const insert = (qty: number) =>
        admin.$executeRaw`INSERT INTO assets (id, "companyId", name, "unitPrice", "totalQty", "updatedAt")
          VALUES (${randomUUID()}::uuid, ${f.companyId}::uuid, 'Drill', 100, ${qty}, now())`;
      await expect(insert(0)).resolves.toBe(1);
      await expectCheck(insert(-1), 'assets_total_qty_non_negative');
    });

    const insertAssignment = (
      over: Partial<{ qty: number; projectId: string | null; personName: string | null; returned: boolean; condition: string | null }>,
    ) =>
      admin.$executeRawUnsafe(
        `INSERT INTO asset_assignments (id, "companyId", "assetId", qty, "projectId", "personName", "issuedAt", "issuedById",
           "returnedAt", condition)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::int, $4::uuid, $5, now(), $6::uuid,
           CASE WHEN $7::boolean THEN now() ELSE NULL END, $8::"AssetCondition")`,
        f.companyId,
        m.assetId,
        over.qty ?? 1,
        over.projectId === undefined ? f.projectId : over.projectId,
        over.personName ?? null,
        f.userId,
        over.returned ?? false,
        over.condition ?? null,
      );

    it('asset_assignments_qty_positive: refuses a zero quantity', async () => {
      await expect(insertAssignment({ qty: 1 })).resolves.toBe(1);
      await expectCheck(insertAssignment({ qty: 0 }), 'asset_assignments_qty_positive');
    });

    it('asset_assignments_target_required: a project or a person, never neither', async () => {
      await expect(insertAssignment({ projectId: null, personName: 'Hassan' })).resolves.toBe(1);
      await expectCheck(insertAssignment({ projectId: null, personName: null }), 'asset_assignments_target_required');
    });

    it('asset_assignments_return_consistent: returnedAt and condition are set together or not at all', async () => {
      await expect(insertAssignment({ returned: true, condition: 'DAMAGED' })).resolves.toBe(1);
      await expectCheck(insertAssignment({ returned: true, condition: null }), 'asset_assignments_return_consistent');
      await expectCheck(insertAssignment({ returned: false, condition: 'GOOD' }), 'asset_assignments_return_consistent');
    });

    const insertKind = (kind: string, movementId: string | null, status = 'CANCELLED') =>
      admin.$executeRaw`INSERT INTO edit_requests (id, "companyId", "projectId", "movementId", kind, reason, "requestedById", status, "updatedAt")
        VALUES (${randomUUID()}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${movementId}::uuid,
          ${kind}::"EditRequestKind", 'x', ${f.userId}::uuid, ${status}::"EditRequestStatus", now())`;

    it('edit_requests_issue_without_movement: an ISSUE names no movement, and only an ISSUE may omit one', async () => {
      await expect(insertKind('ISSUE', null)).resolves.toBe(1);
      await expect(insertKind('VOID', f.movementId)).resolves.toBe(1);
      await expectCheck(insertKind('ISSUE', f.movementId), 'edit_requests_issue_without_movement');
      await expectCheck(insertKind('VOID', null), 'edit_requests_issue_without_movement');
      await expectCheck(insertKind('CORRECT', null), 'edit_requests_issue_without_movement');
    });

    it('edit_requests_one_pending leaves ISSUE requests alone: NULL movement ids are distinct', async () => {
      // The fixture already holds one PENDING ISSUE request; a second one is accepted.
      expect(m.issueRequestId).toBeDefined();
      await expect(insertKind('ISSUE', null, 'PENDING')).resolves.toBe(1);
    });
  });

  describe('item_balances.qty may be negative (a back-dated replay can reach it; the engine reports it)', () => {
    it('stores a negative balance', async () => {
      await admin.$executeRaw`INSERT INTO item_balances ("projectId", "itemId", "companyId", qty, "avgCost", value, "updatedAt")
        VALUES (${f.projectId}::uuid, ${f.itemId}::uuid, ${f.companyId}::uuid, -5, 0, 0, now())`;
      const rows = await admin.$queryRaw<{ qty: string }[]>`
        SELECT qty::text FROM item_balances WHERE "companyId" = ${f.companyId}::uuid`;
      expect(rows[0]?.qty).toBe('-5.000');
    });
  });

  describe('at least one name (HANDOVER 7.1)', () => {
    const insertItem = (nameEn: string | null, nameAr: string | null) =>
      admin.$executeRaw`INSERT INTO items (id, "companyId", code, "nameEn", "nameAr", "categoryId", unit, "createdAt", "updatedAt")
        VALUES (${randomUUID()}::uuid, ${f.companyId}::uuid, ${`N-${randomUUID().slice(0, 8)}`}, ${nameEn}, ${nameAr},
          ${f.categoryId}::uuid, 'bag', now(), now())`;
    const insertCategory = (nameEn: string | null, nameAr: string | null) =>
      admin.$executeRaw`INSERT INTO categories (id, "companyId", "nameEn", "nameAr", "createdAt", "updatedAt")
        VALUES (${randomUUID()}::uuid, ${f.companyId}::uuid, ${nameEn}, ${nameAr}, now(), now())`;

    it('items accept English only or Arabic only, and refuse neither', async () => {
      await expect(insertItem('Only English', null)).resolves.toBe(1);
      await expect(insertItem(null, 'عربي فقط')).resolves.toBe(1);
      await expect(insertItem(null, null)).rejects.toThrow(CHECK);
    });
    it('categories accept English only or Arabic only, and refuse neither', async () => {
      await expect(insertCategory('Only English', null)).resolves.toBe(1);
      await expect(insertCategory(null, 'عربي فقط')).resolves.toBe(1);
      await expect(insertCategory(null, null)).rejects.toThrow(CHECK);
    });
    it('refuses a partial update that would clear the last name', async () => {
      await expect(
        admin.$executeRaw`UPDATE items SET "nameEn" = NULL WHERE id = ${f.itemId}::uuid`,
      ).rejects.toThrow(CHECK);
    });
  });
});
