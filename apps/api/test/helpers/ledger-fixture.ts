import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';

export interface LedgerFixture {
  companyId: string;
  projectId: string;
  userId: string;
  categoryId: string;
  itemId: string;
  movementId: string;
}

/**
 * One company with a project, user, category, item and a single RECEIPT movement,
 * inserted as the ADMIN role (a superuser, so RLS and the append-only grants do not
 * apply to the arrangement itself). Raw SQL, deliberately: this must keep working
 * while the app-role grants it is used to probe are what is under test.
 */
export async function insertLedgerFixture(admin: PrismaClient): Promise<LedgerFixture> {
  const f: LedgerFixture = {
    companyId: randomUUID(),
    projectId: randomUUID(),
    userId: randomUUID(),
    categoryId: randomUUID(),
    itemId: randomUUID(),
    movementId: randomUUID(),
  };
  await admin.$transaction(async (tx) => {
    await tx.$executeRaw`INSERT INTO companies (id, name, "defaultLocale", "createdAt", "updatedAt")
      VALUES (${f.companyId}::uuid, 'Ledger fixture', 'en', now(), now())`;
    await tx.$executeRaw`INSERT INTO projects (id, "companyId", name, status, "extraSeats",
        "storekeeperCanEnterPrices", "requireApprovalOverPlan", "createdAt", "updatedAt")
      VALUES (${f.projectId}::uuid, ${f.companyId}::uuid, 'Site', 'ACTIVE', 0, false, false, now(), now())`;
    await tx.$executeRaw`INSERT INTO users (id, "companyId", role, name, email, "passwordHash", "createdAt", "updatedAt")
      VALUES (${f.userId}::uuid, ${f.companyId}::uuid, 'STORES_MANAGER', 'Fixture', ${`${f.userId}@fixture.test`}, 'x', now(), now())`;
    await tx.$executeRaw`INSERT INTO categories (id, "companyId", "nameEn", "createdAt", "updatedAt")
      VALUES (${f.categoryId}::uuid, ${f.companyId}::uuid, 'Cement', now(), now())`;
    await tx.$executeRaw`INSERT INTO items (id, "companyId", code, "nameEn", "categoryId", unit, "createdAt", "updatedAt")
      VALUES (${f.itemId}::uuid, ${f.companyId}::uuid, 'CEM-1', 'Cement', ${f.categoryId}::uuid, 'bag', now(), now())`;
    await tx.$executeRaw`INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty,
        "unitPrice", "occurredAt", "createdById")
      VALUES (${f.movementId}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.itemId}::uuid,
        'RECEIPT', 'IN', 100, 800, now(), ${f.userId}::uuid)`;
  });
  return f;
}

export interface TransferFixture {
  /** A second project in the fixture company, the transfer's destination. */
  toProjectId: string;
  transferId: string;
  transferLineId: string;
  /** A PENDING VOID request on the fixture movement. */
  editRequestId: string;
}

/**
 * Adds an M2 transfer (fixture project to a second project, one line of the fixture
 * item) and a PENDING edit request on the fixture movement, as the ADMIN role. Raw
 * SQL for the same reason as insertLedgerFixture.
 */
export async function insertTransferFixture(admin: PrismaClient, f: LedgerFixture): Promise<TransferFixture> {
  const t: TransferFixture = {
    toProjectId: randomUUID(),
    transferId: randomUUID(),
    transferLineId: randomUUID(),
    editRequestId: randomUUID(),
  };
  await admin.$transaction(async (tx) => {
    await tx.$executeRaw`INSERT INTO projects (id, "companyId", name, status, "extraSeats",
        "storekeeperCanEnterPrices", "requireApprovalOverPlan", "createdAt", "updatedAt")
      VALUES (${t.toProjectId}::uuid, ${f.companyId}::uuid, ${`Site ${t.toProjectId.slice(0, 8)}`}, 'ACTIVE', 0, false, false, now(), now())`;
    await tx.$executeRaw`INSERT INTO transfers (id, "companyId", "fromProjectId", "toProjectId", "occurredAt",
        "dispatchedById", "updatedAt")
      VALUES (${t.transferId}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${t.toProjectId}::uuid, now(),
        ${f.userId}::uuid, now())`;
    await tx.$executeRaw`INSERT INTO transfer_lines (id, "companyId", "transferId", "itemId", "sentQty")
      VALUES (${t.transferLineId}::uuid, ${f.companyId}::uuid, ${t.transferId}::uuid, ${f.itemId}::uuid, 10)`;
    await tx.$executeRaw`INSERT INTO edit_requests (id, "companyId", "projectId", "movementId", kind, reason,
        "requestedById", "updatedAt")
      VALUES (${t.editRequestId}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.movementId}::uuid, 'VOID',
        'Entered twice', ${f.userId}::uuid, now())`;
  });
  return t;
}

export interface M3aFixture {
  projectListEntryId: string;
  planLineId: string;
  assetId: string;
  assetAssignmentId: string;
  /** An ISSUE edit request: it names no movement (the issue is written on approval). */
  issueRequestId: string;
}

/**
 * Adds one row to every M3a table on the fixture project and item -- a list entry, a plan line,
 * a per-project minimum, an asset with an open assignment -- and a PENDING ISSUE edit request,
 * as the ADMIN role. Raw SQL for the same reason as insertLedgerFixture.
 */
export async function insertM3aFixture(admin: PrismaClient, f: LedgerFixture): Promise<M3aFixture> {
  const m: M3aFixture = {
    projectListEntryId: randomUUID(),
    planLineId: randomUUID(),
    assetId: randomUUID(),
    assetAssignmentId: randomUUID(),
    issueRequestId: randomUUID(),
  };
  await admin.$transaction(async (tx) => {
    await tx.$executeRaw`INSERT INTO project_list_entries (id, "companyId", "projectId", kind, value)
      VALUES (${m.projectListEntryId}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, 'BLOCK', 'Block A')`;
    await tx.$executeRaw`INSERT INTO plan_lines (id, "companyId", "projectId", "itemId", block, "plannedQty", "updatedAt")
      VALUES (${m.planLineId}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.itemId}::uuid, 'Block A', 500, now())`;
    await tx.$executeRaw`INSERT INTO project_item_settings ("companyId", "projectId", "itemId", "minQty")
      VALUES (${f.companyId}::uuid, ${f.projectId}::uuid, ${f.itemId}::uuid, 20)`;
    await tx.$executeRaw`INSERT INTO assets (id, "companyId", name, "unitPrice", "totalQty", "updatedAt")
      VALUES (${m.assetId}::uuid, ${f.companyId}::uuid, 'Scaffold', 1500, 10, now())`;
    await tx.$executeRaw`INSERT INTO asset_assignments (id, "companyId", "assetId", qty, "projectId", "issuedAt", "issuedById")
      VALUES (${m.assetAssignmentId}::uuid, ${f.companyId}::uuid, ${m.assetId}::uuid, 2, ${f.projectId}::uuid, now(), ${f.userId}::uuid)`;
    await tx.$executeRaw`INSERT INTO edit_requests (id, "companyId", "projectId", kind, reason, proposed, "requestedById", "updatedAt")
      VALUES (${m.issueRequestId}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, 'ISSUE', 'Over plan',
        '{}'::jsonb, ${f.userId}::uuid, now())`;
  });
  return m;
}

export interface StockCountFixture {
  countId: string;
  lineId: string;
}

/** M38 (D-243): an OPEN count of the fixture project with its one item, not counted. Raw SQL as insertLedgerFixture. */
export async function insertStockCountFixture(admin: PrismaClient, f: LedgerFixture): Promise<StockCountFixture> {
  const s: StockCountFixture = { countId: randomUUID(), lineId: randomUUID() };
  await admin.$transaction(async (tx) => {
    await tx.$executeRaw`INSERT INTO stock_counts (id, "companyId", "projectId", "startedById", "updatedAt")
      VALUES (${s.countId}::uuid, ${f.companyId}::uuid, ${f.projectId}::uuid, ${f.userId}::uuid, now())`;
    await tx.$executeRaw`INSERT INTO stock_count_lines (id, "companyId", "countId", "itemId")
      VALUES (${s.lineId}::uuid, ${f.companyId}::uuid, ${s.countId}::uuid, ${f.itemId}::uuid)`;
  });
  return s;
}

/** Removes everything insertLedgerFixture created, children first (admin bypasses RLS and the grants). */
export async function deleteLedgerFixture(admin: PrismaClient, f: LedgerFixture): Promise<void> {
  await admin.$transaction(async (tx) => {
    // movements and edit_requests reference each other, so one side lets go first.
    await tx.$executeRaw`UPDATE movements SET "editRequestId" = NULL WHERE "companyId" = ${f.companyId}::uuid`;
    // M3a tables (insertM3aFixture); harmless when it was not called.
    await tx.$executeRaw`DELETE FROM asset_assignments WHERE "companyId" = ${f.companyId}::uuid`;
    await tx.$executeRaw`DELETE FROM assets WHERE "companyId" = ${f.companyId}::uuid`;
    await tx.$executeRaw`DELETE FROM project_item_settings WHERE "companyId" = ${f.companyId}::uuid`;
    await tx.$executeRaw`DELETE FROM plan_lines WHERE "companyId" = ${f.companyId}::uuid`;
    await tx.$executeRaw`DELETE FROM project_list_entries WHERE "companyId" = ${f.companyId}::uuid`;
    await tx.$executeRaw`DELETE FROM edit_requests WHERE "companyId" = ${f.companyId}::uuid`;
    // M24: checkpoints reference movements, so they go first; harmless when there are none.
    await tx.$executeRaw`DELETE FROM ledger_checkpoints WHERE "companyId" = ${f.companyId}::uuid`;
    // M38: count lines reference movements and items; harmless when there are none.
    await tx.$executeRaw`DELETE FROM stock_count_lines WHERE "companyId" = ${f.companyId}::uuid`;
    await tx.$executeRaw`DELETE FROM stock_counts WHERE "companyId" = ${f.companyId}::uuid`;
    await tx.$executeRaw`DELETE FROM movements WHERE "companyId" = ${f.companyId}::uuid`;
    await tx.$executeRaw`DELETE FROM transfer_lines WHERE "companyId" = ${f.companyId}::uuid`;
    await tx.$executeRaw`DELETE FROM transfers WHERE "companyId" = ${f.companyId}::uuid`;
    await tx.$executeRaw`DELETE FROM item_balances WHERE "companyId" = ${f.companyId}::uuid`;
    await tx.$executeRaw`DELETE FROM items WHERE "companyId" = ${f.companyId}::uuid`;
    await tx.$executeRaw`DELETE FROM categories WHERE "companyId" = ${f.companyId}::uuid`;
    // Import jobs (M15 Task 4: rows above may carry their importJobId); harmless when there are none.
    await tx.$executeRaw`DELETE FROM import_jobs WHERE "companyId" = ${f.companyId}::uuid`;
    await tx.$executeRaw`DELETE FROM users WHERE "companyId" = ${f.companyId}::uuid`;
    await tx.$executeRaw`DELETE FROM projects WHERE "companyId" = ${f.companyId}::uuid`;
    await tx.$executeRaw`DELETE FROM companies WHERE id = ${f.companyId}::uuid`;
  });
}
