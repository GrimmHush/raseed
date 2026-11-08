import { PrismaClient } from '@prisma/client';
import { insertLedgerFixture } from './helpers/ledger-fixture';

// The composite foreign keys are ON DELETE NO ACTION (not RESTRICT) so that deleting
// a company can cascade through tables that also reference each other. This proves
// the ruling rather than assuming it: the user holds a non-null homeProjectId, a
// movement references project, item and user, and a balance references project and item.
describe('deleting a company cascades through the catalog and ledger', () => {
  let admin: PrismaClient;
  beforeAll(() => {
    admin = new PrismaClient({ datasourceUrl: process.env.TEST_ADMIN_DATABASE_URL });
  });
  afterAll(async () => {
    await admin.$disconnect();
  });

  it('succeeds in one statement and leaves no rows behind', async () => {
    const f = await insertLedgerFixture(admin);
    await admin.$executeRaw`UPDATE users SET "homeProjectId" = ${f.projectId}::uuid WHERE id = ${f.userId}::uuid`;
    await admin.$executeRaw`INSERT INTO item_balances ("projectId", "itemId", "companyId", qty, "avgCost", value, "updatedAt")
      VALUES (${f.projectId}::uuid, ${f.itemId}::uuid, ${f.companyId}::uuid, 100, 800, 80000, now())`;
    // A void and a source reference make movements point at each other.
    await admin.$executeRaw`INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty,
        "occurredAt", "createdById", "voidsMovementId", "sourceMovementId")
      VALUES (gen_random_uuid(), ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.itemId}::uuid, 'VOID', 'OUT', 100,
        now(), ${f.userId}::uuid, ${f.movementId}::uuid, ${f.movementId}::uuid)`;

    const [before] = await admin.$queryRaw<{ users: number }[]>`
      SELECT count(*)::int AS users FROM users WHERE "companyId" = ${f.companyId}::uuid AND "homeProjectId" IS NOT NULL`;
    expect(before?.users).toBe(1);

    await expect(admin.$executeRaw`DELETE FROM companies WHERE id = ${f.companyId}::uuid`).resolves.toBe(1);

    const [left] = await admin.$queryRaw<{ n: number }[]>`
      SELECT (
        (SELECT count(*) FROM movements WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM item_balances WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM items WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM categories WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM users WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM projects WHERE "companyId" = ${f.companyId}::uuid)
      )::int AS n`;
    expect(left?.n).toBe(0);
  });
});
