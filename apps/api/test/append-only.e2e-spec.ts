import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteLedgerFixture, insertLedgerFixture, type LedgerFixture } from './helpers/ledger-fixture';

// Connects as the APP role (TEST_DATABASE_URL via PrismaService), not the admin
// role: a grant is only proven by the role it restricts. Each refusal is paired
// with a control that writes the permitted columns, so "permission denied" cannot
// be the result of the whole table having become unwritable.
/**
 * The five columns Task 3's migration granted column-level UPDATE on, sorted as
 * `information_schema.columns` orders them. The replay writes the first two, a late price
 * entry the next two, and M2's void the last.
 */
const WRITABLE_COLUMNS = ['pricePending', 'totalValue', 'unitCost', 'unitPrice', 'voided'];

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
    ['sourceUnitCost', `UPDATE "movements" SET "sourceUnitCost" = 1 WHERE "id" = $1::uuid`],
  ])('refuses to rewrite %s, even to its own value', async (_column, sql) => {
    await expect(prisma.runInTenant(ctx(), (db) => db.$executeRawUnsafe(sql, f.movementId))).rejects.toThrow(
      /permission denied/i,
    );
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
  it('grants the app role UPDATE on exactly the five valuation columns and nothing else', async () => {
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

  it('gives the pre-authentication role no privilege of any kind on any M1 table', async () => {
    // has_table_privilege / has_any_column_privilege read the ACLs directly, so this
    // holds whichever role granted what, and catches INSERT without SELECT.
    const privileges = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
    for (const table of ['categories', 'items', 'movements', 'item_balances']) {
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
