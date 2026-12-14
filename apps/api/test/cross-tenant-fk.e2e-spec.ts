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

  // M2. A shares one fixture transfer, so each refusal below differs from its control by one id.
  describe('M2 transfers, transfer lines, edit requests and the new movement references', () => {
    let ta: TransferFixture;
    let tb: TransferFixture;
    beforeAll(async () => {
      ta = await insertTransferFixture(admin, a);
      tb = await insertTransferFixture(admin, b);
    });

    const insertLine = (over: Partial<{ transferId: string; itemId: string }> = {}) =>
      admin.$executeRaw`INSERT INTO transfer_lines (id, "companyId", "transferId", "itemId", "sentQty")
        VALUES (${randomUUID()}::uuid, ${a.companyId}::uuid, ${over.transferId ?? ta.transferId}::uuid,
          ${over.itemId ?? a.itemId}::uuid, 1)`;
    // A second item for the controls: (transferId, itemId) is unique, and the fixture line holds a.itemId.
    const secondItem = async () => {
      const id = randomUUID();
      await admin.$executeRaw`INSERT INTO items (id, "companyId", code, "nameEn", "categoryId", unit, "createdAt", "updatedAt")
        VALUES (${id}::uuid, ${a.companyId}::uuid, ${`T-${id.slice(0, 8)}`}, 'Tile', ${a.categoryId}::uuid, 'box', now(), now())`;
      return id;
    };

    it('transfer_lines: refuses another company item with 23503, accepts its own', async () => {
      const refusal = await pgRejection(insertLine({ itemId: b.itemId }));
      expect(refusal.code).toBe('23503');
      await expect(insertLine({ itemId: await secondItem() })).resolves.toBe(1);
    });
    it('transfer_lines: refuses another company transfer', async () => {
      expect((await pgRejection(insertLine({ transferId: tb.transferId, itemId: await secondItem() }))).code).toBe('23503');
    });

    const insertTransfer = (over: Partial<{ from: string; to: string; by: string }> = {}) =>
      admin.$executeRaw`INSERT INTO transfers (id, "companyId", "fromProjectId", "toProjectId", "occurredAt", "dispatchedById", "updatedAt")
        VALUES (${randomUUID()}::uuid, ${a.companyId}::uuid, ${over.from ?? a.projectId}::uuid, ${over.to ?? ta.toProjectId}::uuid,
          now(), ${over.by ?? a.userId}::uuid, now())`;
    it('transfers: refuses another company project at either end or as dispatcher, accepts its own', async () => {
      await expect(insertTransfer()).resolves.toBe(1);
      expect((await pgRejection(insertTransfer({ from: b.projectId }))).code).toBe('23503');
      expect((await pgRejection(insertTransfer({ to: b.projectId }))).code).toBe('23503');
      expect((await pgRejection(insertTransfer({ by: b.userId }))).code).toBe('23503');
    });

    const insertRequest = (over: Partial<{ projectId: string; movementId: string; by: string }> = {}) =>
      admin.$executeRaw`INSERT INTO edit_requests (id, "companyId", "projectId", "movementId", kind, reason, "requestedById", status, "updatedAt")
        VALUES (${randomUUID()}::uuid, ${a.companyId}::uuid, ${over.projectId ?? a.projectId}::uuid,
          ${over.movementId ?? a.movementId}::uuid, 'VOID', 'x', ${over.by ?? a.userId}::uuid, 'CANCELLED', now())`;
    it('edit_requests: refuses another company project, movement or requester, accepts its own', async () => {
      await expect(insertRequest()).resolves.toBe(1);
      expect((await pgRejection(insertRequest({ projectId: b.projectId }))).code).toBe('23503');
      expect((await pgRejection(insertRequest({ movementId: b.movementId }))).code).toBe('23503');
      expect((await pgRejection(insertRequest({ by: b.userId }))).code).toBe('23503');
    });

    const insertLinked = (col: 'transferLineId' | 'editRequestId' | 'replacesMovementId', value: string) =>
      admin.$executeRawUnsafe(
        `INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty, "occurredAt", "createdById", "${col}")
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, 'ISSUE', 'OUT', 1, now(), $4::uuid, $5::uuid)`,
        a.companyId, a.projectId, a.itemId, a.userId, value,
      );
    it('movements: refuses another company transfer line, edit request or replaced movement, accepts its own', async () => {
      await expect(insertLinked('transferLineId', ta.transferLineId)).resolves.toBe(1);
      await expect(insertLinked('editRequestId', ta.editRequestId)).resolves.toBe(1);
      await expect(insertLinked('replacesMovementId', a.movementId)).resolves.toBe(1);
      expect((await pgRejection(insertLinked('transferLineId', tb.transferLineId))).code).toBe('23503');
      expect((await pgRejection(insertLinked('editRequestId', tb.editRequestId))).code).toBe('23503');
      expect((await pgRejection(insertLinked('replacesMovementId', b.movementId))).code).toBe('23503');
    });
  });

  // M3a. Each refusal differs from its same-tenant control by exactly one id.
  describe('M3a project lists, plan lines, per-project minimums, assets and assignments', () => {
    let ma: M3aFixture;
    let mb: M3aFixture;
    beforeAll(async () => {
      ma = await insertM3aFixture(admin, a);
      mb = await insertM3aFixture(admin, b);
    });
    // A fresh item per control: plan lines and minimums are unique per (project, item, ...).
    const freshItem = async () => {
      const id = randomUUID();
      await admin.$executeRaw`INSERT INTO items (id, "companyId", code, "nameEn", "categoryId", unit, "createdAt", "updatedAt")
        VALUES (${id}::uuid, ${a.companyId}::uuid, ${`M-${id.slice(0, 8)}`}, 'Rebar', ${a.categoryId}::uuid, 'pc', now(), now())`;
      return id;
    };

    it('project_list_entries: refuses another company project, accepts its own', async () => {
      const insert = (projectId: string) =>
        admin.$executeRaw`INSERT INTO project_list_entries (id, "companyId", "projectId", kind, value)
          VALUES (${randomUUID()}::uuid, ${a.companyId}::uuid, ${projectId}::uuid, 'ELEMENT', ${`E-${randomUUID().slice(0, 8)}`})`;
      await expect(insert(a.projectId)).resolves.toBe(1);
      expect((await pgRejection(insert(b.projectId))).code).toBe('23503');
    });

    it('plan_lines: refuses another company project or item, accepts its own', async () => {
      const insert = (projectId: string, itemId: string) =>
        admin.$executeRaw`INSERT INTO plan_lines (id, "companyId", "projectId", "itemId", "plannedQty", "updatedAt")
          VALUES (${randomUUID()}::uuid, ${a.companyId}::uuid, ${projectId}::uuid, ${itemId}::uuid, 1, now())`;
      await expect(insert(a.projectId, await freshItem())).resolves.toBe(1);
      expect((await pgRejection(insert(b.projectId, await freshItem()))).code).toBe('23503');
      expect((await pgRejection(insert(a.projectId, b.itemId))).code).toBe('23503');
    });

    it('project_item_settings: refuses another company project or item, accepts its own', async () => {
      const insert = (projectId: string, itemId: string) =>
        admin.$executeRaw`INSERT INTO project_item_settings ("companyId", "projectId", "itemId", "minQty")
          VALUES (${a.companyId}::uuid, ${projectId}::uuid, ${itemId}::uuid, 1)`;
      await expect(insert(a.projectId, await freshItem())).resolves.toBe(1);
      expect((await pgRejection(insert(b.projectId, await freshItem()))).code).toBe('23503');
      expect((await pgRejection(insert(a.projectId, b.itemId))).code).toBe('23503');
    });

    it('asset_assignments: refuses another company asset, project, issuer or returner, accepts its own', async () => {
      const insert = (over: Partial<{ assetId: string; projectId: string; issuedById: string; returnedById: string }> = {}) =>
        admin.$executeRawUnsafe(
          `INSERT INTO asset_assignments (id, "companyId", "assetId", qty, "projectId", "issuedAt", "issuedById",
             "returnedAt", condition, "returnedById")
           VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 1, $3::uuid, now(), $4::uuid,
             CASE WHEN $5::uuid IS NULL THEN NULL ELSE now() END,
             CASE WHEN $5::uuid IS NULL THEN NULL ELSE 'GOOD'::"AssetCondition" END, $5::uuid)`,
          a.companyId, over.assetId ?? ma.assetId, over.projectId ?? a.projectId, over.issuedById ?? a.userId, over.returnedById ?? null,
        );
      await expect(insert()).resolves.toBe(1);
      await expect(insert({ returnedById: a.userId })).resolves.toBe(1);
      expect((await pgRejection(insert({ assetId: mb.assetId }))).code).toBe('23503');
      expect((await pgRejection(insert({ projectId: b.projectId }))).code).toBe('23503');
      expect((await pgRejection(insert({ issuedById: b.userId }))).code).toBe('23503');
      expect((await pgRejection(insert({ returnedById: b.userId }))).code).toBe('23503');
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

  // C24 (M15 Task 4): the import tag on the five tables an import writes, and the job's reverser (D-014).
  describe('importJobId and import_jobs.reversedById', () => {
    const jobs: Record<'a' | 'b', string> = { a: randomUUID(), b: randomUUID() };
    beforeAll(async () => {
      for (const [key, f] of [['a', a], ['b', b]] as const) {
        await admin.$executeRaw`INSERT INTO import_jobs (id, "companyId", kind, status, "fileName", "fileSha256", "rowsSha256",
            date1904, "rowCount", rows, issues, "createdById")
          VALUES (${jobs[key]}::uuid, ${f.companyId}::uuid, 'ITEMS', 'VALIDATED', 'f.xlsx', ${'0'.repeat(64)}, ${'0'.repeat(64)},
            false, 0, '[]'::jsonb, '[]'::jsonb, ${f.userId}::uuid)`;
      }
    });
    // One insert per table, each a thunk: only the one a case names runs.
    const tag: ((jobId: string) => Promise<number>)[] = [
      (jobId) => admin.$executeRaw`INSERT INTO categories (id, "companyId", "nameEn", "updatedAt", "importJobId")
        VALUES (${randomUUID()}::uuid, ${a.companyId}::uuid, ${`C-${randomUUID().slice(0, 8)}`}, now(), ${jobId}::uuid)`,
      (jobId) => admin.$executeRaw`INSERT INTO items (id, "companyId", code, "nameEn", "categoryId", unit, "updatedAt", "importJobId")
        VALUES (${randomUUID()}::uuid, ${a.companyId}::uuid, ${`T-${randomUUID().slice(0, 8)}`}, 'X', ${a.categoryId}::uuid, 'bag', now(), ${jobId}::uuid)`,
      (jobId) => admin.$executeRaw`INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty, "occurredAt", "createdById", "importJobId")
        VALUES (${randomUUID()}::uuid, ${a.companyId}::uuid, ${a.projectId}::uuid, ${a.itemId}::uuid, 'ISSUE', 'OUT', 1, now(), ${a.userId}::uuid, ${jobId}::uuid)`,
      (jobId) => admin.$executeRaw`INSERT INTO assets (id, "companyId", name, "unitPrice", "totalQty", "updatedAt", "importJobId")
        VALUES (${randomUUID()}::uuid, ${a.companyId}::uuid, 'Mixer', 1, 1, now(), ${jobId}::uuid)`,
      (jobId) => admin.$executeRaw`INSERT INTO plan_lines (id, "companyId", "projectId", "itemId", element, "plannedQty", "updatedAt", "importJobId")
        VALUES (${randomUUID()}::uuid, ${a.companyId}::uuid, ${a.projectId}::uuid, ${a.itemId}::uuid, ${randomUUID()}, 1, now(), ${jobId}::uuid)`,
    ];
    it.each([0, 1, 2, 3, 4].map((i) => [['categories', 'items', 'movements', 'assets', 'plan_lines'][i], i] as const))(
      '%s refuses another company import job, accepts its own',
      async (_table, i) => {
        expect((await pgRejection(tag[i]!(jobs.b))).code).toBe('23503');
        await expect(tag[i]!(jobs.a)).resolves.toBe(1);
      },
    );
    it('import_jobs refuses another company user as the reverser, accepts its own', async () => {
      const reverse = (userId: string) =>
        admin.$executeRaw`UPDATE import_jobs SET status = 'REVERSED', "committedAt" = now(), "committedById" = ${a.userId}::uuid,
          "reversedAt" = now(), "reversedById" = ${userId}::uuid WHERE id = ${jobs.a}::uuid`;
      expect((await pgRejection(reverse(b.userId))).code).toBe('23503');
      await expect(reverse(a.userId)).resolves.toBe(1);
    });
  });
});
