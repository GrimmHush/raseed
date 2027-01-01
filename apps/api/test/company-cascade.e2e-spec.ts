import { PrismaClient } from '@prisma/client';
import { insertLedgerFixture, insertM3aFixture, insertStockCountFixture, insertTransferFixture } from './helpers/ledger-fixture';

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
        "occurredAt", "createdById", "voidsMovementId", "sourceMovementId", reason)
      VALUES (gen_random_uuid(), ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.itemId}::uuid, 'VOID', 'OUT', 100,
        now(), ${f.userId}::uuid, ${f.movementId}::uuid, ${f.movementId}::uuid, 'Entered twice')`;

    // M2: a transfer with a line, an edit request on the receipt, and a movement pointing back
    // at both, so movements and edit_requests reference each other in a cycle.
    const t = await insertTransferFixture(admin, f);
    await admin.$executeRaw`INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty,
        "occurredAt", "createdById", "transferLineId", "editRequestId", "replacesMovementId")
      VALUES (gen_random_uuid(), ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.itemId}::uuid, 'TRANSFER_OUT', 'OUT', 10,
        now(), ${f.userId}::uuid, ${t.transferLineId}::uuid, ${t.editRequestId}::uuid, ${f.movementId}::uuid)`;

    // M3a: a row in every new table, each with composite references to project, item, asset or user.
    await insertM3aFixture(admin, f);

    // M18 (T7): the metrics rollups go with the company too.
    await admin.$executeRaw`INSERT INTO company_activity_weeks ("companyId", "weekStart", movements, "computedAt")
      VALUES (${f.companyId}::uuid, '2027-03-08', 3, now())`;
    await admin.$executeRaw`INSERT INTO company_milestones ("companyId", "firstMovementAt") VALUES (${f.companyId}::uuid, now())`;

    // M24 (D-195): a ledger checkpoint on the receipt, referencing project, item and movement.
    await admin.$executeRaw`INSERT INTO ledger_checkpoints ("movementId", "companyId", "projectId", "itemId", "occurredAt",
        "movementCreatedAt", "rowsFolded", qty, "avgCost", "pricePendingCount")
      VALUES (${f.movementId}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.itemId}::uuid, now(), now(), 1, 100, '800', 0)`;

    // M38 (D-243): a count whose line names the item, the user and a movement.
    const s = await insertStockCountFixture(admin, f);
    await admin.$executeRaw`UPDATE stock_count_lines SET "countedQty" = 90, "countedAt" = now(), "countedById" = ${f.userId}::uuid,
        "adjustmentMovementId" = ${f.movementId}::uuid WHERE id = ${s.lineId}::uuid`;

    const [before] = await admin.$queryRaw<{ users: number }[]>`
      SELECT count(*)::int AS users FROM users WHERE "companyId" = ${f.companyId}::uuid AND "homeProjectId" IS NOT NULL`;
    expect(before?.users).toBe(1);

    await expect(admin.$executeRaw`DELETE FROM companies WHERE id = ${f.companyId}::uuid`).resolves.toBe(1);

    const [left] = await admin.$queryRaw<{ n: number }[]>`
      SELECT (
        (SELECT count(*) FROM asset_assignments WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM assets WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM project_item_settings WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM plan_lines WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM project_list_entries WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM movements WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM edit_requests WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM transfer_lines WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM transfers WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM item_balances WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM items WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM categories WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM users WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM projects WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM company_activity_weeks WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM company_milestones WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM ledger_checkpoints WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM stock_count_lines WHERE "companyId" = ${f.companyId}::uuid) +
        (SELECT count(*) FROM stock_counts WHERE "companyId" = ${f.companyId}::uuid)
      )::int AS n`;
    expect(left?.n).toBe(0);
  });
});
