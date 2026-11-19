import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  deleteLedgerFixture,
  insertLedgerFixture,
  insertTransferFixture,
  type LedgerFixture,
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
