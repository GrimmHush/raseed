import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { deleteLedgerFixture, insertLedgerFixture, type LedgerFixture } from './helpers/ledger-fixture';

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
