import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { deleteLedgerFixture, insertLedgerFixture, type LedgerFixture } from './helpers/ledger-fixture';

// Foreign keys are not subject to Row Level Security, so only a composite
// (companyId, id) constraint can stop a row in one company referencing another
// company's data. These run as the ADMIN role (a superuser: the Prisma extension and
// RLS are both out of the picture), so a refusal can only come from the constraint.
// Every refusal has a same-tenant control that must succeed, so "foreign key" cannot
// be the result of a malformed insert.
describe('cross-tenant references are refused by the database', () => {
  let admin: PrismaClient;
  let a: LedgerFixture;
  let b: LedgerFixture;
  const FK = /foreign key constraint/i;

  beforeAll(async () => {
    admin = new PrismaClient({ datasourceUrl: process.env.TEST_ADMIN_DATABASE_URL });
    a = await insertLedgerFixture(admin);
    b = await insertLedgerFixture(admin);
  });
  afterAll(async () => {
    try {
      await deleteLedgerFixture(admin, a);
      await deleteLedgerFixture(admin, b);
    } finally {
      await admin.$disconnect();
    }
  });

  // Inserts a movement owned by company A, with any reference overridden.
  const insertMovement = (over: Partial<{ projectId: string; itemId: string; createdById: string; voids: string | null; source: string | null }> = {}) =>
    admin.$executeRaw`INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty, "occurredAt",
        "createdById", "voidsMovementId", "sourceMovementId")
      VALUES (${randomUUID()}::uuid, ${a.companyId}::uuid, ${over.projectId ?? a.projectId}::uuid,
        ${over.itemId ?? a.itemId}::uuid, 'ISSUE', 'OUT', 1, now(), ${over.createdById ?? a.userId}::uuid,
        ${over.voids ?? null}::uuid, ${over.source ?? null}::uuid)`;

  describe('movements', () => {
    it('control: accepts references that all belong to its own company', async () => {
      await expect(insertMovement({ voids: null })).resolves.toBe(1);
      await expect(insertMovement({ voids: a.movementId })).resolves.toBe(1);
      await expect(insertMovement({ source: a.movementId })).resolves.toBe(1);
    });
    it('refuses another company project', async () => {
      await expect(insertMovement({ projectId: b.projectId })).rejects.toThrow(FK);
    });
    it('refuses another company item', async () => {
      await expect(insertMovement({ itemId: b.itemId })).rejects.toThrow(FK);
    });
    it('refuses another company user as the creator', async () => {
      await expect(insertMovement({ createdById: b.userId })).rejects.toThrow(FK);
    });
    it('refuses to void another company movement', async () => {
      await expect(insertMovement({ voids: b.movementId })).rejects.toThrow(FK);
    });
    it('refuses another company movement as the cost source', async () => {
      await expect(insertMovement({ source: b.movementId })).rejects.toThrow(FK);
    });
  });

  describe('item_balances', () => {
    const insertBalance = (projectId: string, itemId: string) =>
      admin.$executeRaw`INSERT INTO item_balances ("projectId", "itemId", "companyId", qty, "avgCost", value, "updatedAt")
        VALUES (${projectId}::uuid, ${itemId}::uuid, ${a.companyId}::uuid, 0, 0, 0, now())`;
    it('refuses another company project or item, accepts its own', async () => {
      await expect(insertBalance(b.projectId, a.itemId)).rejects.toThrow(FK);
      await expect(insertBalance(a.projectId, b.itemId)).rejects.toThrow(FK);
      await expect(insertBalance(a.projectId, a.itemId)).resolves.toBe(1);
    });
  });

  describe('items', () => {
    const insertItem = (categoryId: string) =>
      admin.$executeRaw`INSERT INTO items (id, "companyId", code, "nameEn", "categoryId", unit, "createdAt", "updatedAt")
        VALUES (${randomUUID()}::uuid, ${a.companyId}::uuid, ${`X-${randomUUID().slice(0, 8)}`}, 'X', ${categoryId}::uuid, 'bag', now(), now())`;
    it('refuses another company category, accepts its own', async () => {
      await expect(insertItem(b.categoryId)).rejects.toThrow(FK);
      await expect(insertItem(a.categoryId)).resolves.toBe(1);
    });
  });

  describe('users.homeProjectId (M0 column)', () => {
    const setHome = (projectId: string | null) =>
      admin.$executeRaw`UPDATE users SET "homeProjectId" = ${projectId}::uuid WHERE id = ${a.userId}::uuid`;
    it('refuses another company project, accepts its own project and NULL', async () => {
      await expect(setHome(b.projectId)).rejects.toThrow(FK);
      await expect(setHome(a.projectId)).resolves.toBe(1);
      await expect(setHome(null)).resolves.toBe(1);
    });
  });
});
