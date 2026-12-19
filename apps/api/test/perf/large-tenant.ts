import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ValuationService } from '../../src/valuation/valuation.service';
import type { TestApp } from '../helpers/app';
import { makeTenant, type Tenant } from '../helpers/tenants';

export interface LargeTenant {
  tenant: Tenant;
  /** `projectIds[0]` is the tenant's first project, the hot item's. */
  projectIds: string[];
  /** By code; `itemIds[0]` is the hot item. */
  itemIds: string[];
  hotItemId: string;
  /** Movements inserted, the hot ledger's included. */
  movements: number;
  /** The hot ledger's movements. */
  hotMovements: number;
}

/**
 * The project whose ledger holds item `k`'s spread movements (`k >= 1`): item k lives in project k mod n.
 * The load spec picks each storekeeper's items with it.
 */
export function ledgerProjectIndex(itemIndex: number, projects: number): number {
  return itemIndex % projects;
}

/** The spread rows' time span (M24 Task 8): about two years, the history a long-running tenant holds. */
export const SPREAD_DAYS = 730;

/**
 * A large tenant for the checklist 04 load run (M13 Task 2). Defaults: 2,000 items, 10 projects and
 * 50,000 movements. A fifth of the movements (10,000 by default) are the hot item's, in the first
 * project. The rest are spread over the other items, one ledger per item (item k in project
 * `ledgerProjectIndex(k)`), about 20 rows each, every ledger starting with a receipt.
 *
 * Every ledger alternates RECEIPTs of 10 at a priced cost and ISSUEs of 5, so no balance goes negative. The hot
 * ledger has one row a minute, all inside the dashboard's 30-day movers window; the spread rows are spaced evenly
 * over the last `SPREAD_DAYS` days (M24 Task 8), so about one in 24 falls inside it. Every tenth item
 * tracks expiry (its receipts carry dates from 10 days ago to 50 days ahead) and every seventh has a
 * minimum of 60, above the ~50 its ledger leaves, so the alerts queries have rows to find. Each
 * movement gets its MOVEMENT_CREATED audit row, as the API would write.
 *
 * Rows go in by bulk SQL as the admin role (`ctx.owner`, as perf.e2e-spec.ts does); the valued
 * columns and `item_balances` come from one `ValuationService.recompute` per touched ledger, inside
 * `runInTenant` as the app role; the builder ends with ANALYZE. It never resets the database and uses
 * a fresh slug, so a spec can build two.
 */
export async function buildLargeTenant(
  ctx: TestApp,
  opts: { items?: number; projects?: number; movements?: number } = {},
): Promise<LargeTenant> {
  const items = opts.items ?? 2_000;
  const projects = opts.projects ?? 10;
  const movements = opts.movements ?? 50_000;
  const hotMovements = Math.round(movements / 5);
  const spread = movements - hotMovements;
  const ledgers = items - 1; // items 1..items-1; item 0 is the hot one
  if (items < 2 || projects < 1 || spread < ledgers) throw new Error('buildLargeTenant: too few movements for the items asked for');

  const slug = `large-${randomUUID().slice(0, 8)}`;
  const tenant = await makeTenant(ctx.app, ctx, slug);
  const { companyId, userId } = tenant;
  const db = ctx.owner;

  // Projects: the tenant's own, then the rest. Storekeepers may enter prices, so their receipts are valued.
  if (projects > 1) {
    await db.project.createMany({
      data: Array.from({ length: projects - 1 }, (_, k) => ({ companyId, name: `Site ${slug} ${String(k + 1).padStart(2, '0')}` })),
    });
  }
  await db.project.updateMany({ where: { companyId }, data: { storekeeperCanEnterPrices: true } });
  const others = await db.project.findMany({ where: { companyId, id: { not: tenant.projectId } }, orderBy: { name: 'asc' }, select: { id: true } });
  const projectIds = [tenant.projectId, ...others.map((p) => p.id)];

  const category = await db.category.create({ data: { companyId, nameEn: 'General' } });
  await db.$executeRaw`
    INSERT INTO items (id, "companyId", code, "nameEn", "nameAr", "categoryId", unit, "minQty", "tracksExpiry", "createdAt", "updatedAt")
    SELECT gen_random_uuid(), ${companyId}::uuid, 'LT-' || lpad(k::text, 5, '0'), 'Item ' || k, 'صنف ' || k,
      ${category.id}::uuid, 'pc', CASE WHEN k % 7 = 3 THEN 60 END, (k % 10 = 5), now(), now()
    FROM generate_series(0, ${items - 1}::int) k`;
  const itemIds = (await db.item.findMany({ where: { companyId }, orderBy: { code: 'asc' }, select: { id: true } })).map((i) => i.id);
  const hotItemId = itemIds[0]!;

  // The hot ledger: odd rows RECEIPTs of 10 at a drifting price, even rows ISSUEs of 5, one a minute.
  await db.$executeRaw`
    INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty, "unitPrice",
      "occurredAt", "createdAt", "createdById", "docNo")
    SELECT gen_random_uuid(), ${companyId}::uuid, ${projectIds[0]}::uuid, ${hotItemId}::uuid,
      (CASE WHEN g % 2 = 1 THEN 'RECEIPT' ELSE 'ISSUE' END)::"MovementType",
      (CASE WHEN g % 2 = 1 THEN 'IN' ELSE 'OUT' END)::"MovementDirection",
      CASE WHEN g % 2 = 1 THEN 10 ELSE 5 END,
      CASE WHEN g % 2 = 1 THEN 100 + (g % 50) ELSE NULL END,
      now() - ((${hotMovements}::int - g + 10) || ' minutes')::interval,
      now() - ((${hotMovements}::int - g + 10) || ' minutes')::interval,
      ${userId}::uuid, 'HOT-' || g
    FROM generate_series(1, ${hotMovements}::int) g`;

  // The spread: row n goes to ledger l = n mod L (item l+1) at position n div L, so every ledger's rows
  // are in time order and position 0 is a RECEIPT. Postgres arrays are 1-based. M24 Task 8: the rows are
  // spaced evenly over the last SPREAD_DAYS days (row n at (spread - n) steps before now, less 10 minutes),
  // so time still rises with n and each ledger keeps its order.
  const stepMinutes = (SPREAD_DAYS * 1440) / spread;
  await db.$executeRaw`
    INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty, "unitPrice", "expiryDate",
      "occurredAt", "createdAt", "createdById", "docNo")
    SELECT gen_random_uuid(), ${companyId}::uuid,
      (${projectIds}::uuid[])[((s.l + 1) % ${projects}::int) + 1],
      (${itemIds}::uuid[])[s.l + 2],
      (CASE WHEN s.pos % 2 = 0 THEN 'RECEIPT' ELSE 'ISSUE' END)::"MovementType",
      (CASE WHEN s.pos % 2 = 0 THEN 'IN' ELSE 'OUT' END)::"MovementDirection",
      CASE WHEN s.pos % 2 = 0 THEN 10 ELSE 5 END,
      CASE WHEN s.pos % 2 = 0 THEN 100 + (s.n % 50) ELSE NULL END,
      CASE WHEN s.pos % 2 = 0 AND (s.l + 1) % 10 = 5 THEN current_date + ((s.pos * 3) % 60 - 10) END,
      now() - ((${spread}::int - s.n) * ${stepMinutes}::float8 + 10) * interval '1 minute',
      now() - ((${spread}::int - s.n) * ${stepMinutes}::float8 + 10) * interval '1 minute',
      ${userId}::uuid, 'LT-' || s.n
    FROM (SELECT n, n % ${ledgers}::int AS l, n / ${ledgers}::int AS pos FROM generate_series(0, ${spread - 1}::int) n) s`;

  await db.$executeRaw`
    INSERT INTO audit_logs (id, "companyId", "actorId", action, entity, "entityId", at)
    SELECT gen_random_uuid(), m."companyId", m."createdById", 'MOVEMENT_CREATED', 'Movement', m.id::text, m."createdAt"
    FROM movements m WHERE m."companyId" = ${companyId}::uuid`;

  // Valuation: one recompute per touched ledger, as the app role. The hot ledger alone (a 10,000-row
  // replay and write-back is several seconds), the others in batches, a few batches at a time.
  await recomputeLedgers(ctx, tenant, [{ projectId: projectIds[0]!, itemId: hotItemId }]);
  await recomputeLedgers(
    ctx,
    tenant,
    itemIds.slice(1).map((itemId, k) => ({ projectId: projectIds[ledgerProjectIndex(k + 1, projects)]!, itemId })),
  );

  await db.$executeRawUnsafe('ANALYZE');
  return { tenant, projectIds, itemIds, hotItemId, movements: hotMovements + spread, hotMovements };
}

/**
 * `ValuationService.recompute(..., 'FULL')` on each ledger, as the app role inside `runInTenant`, in batches of 100
 * with four batches at a time. Keys are taken in order within a batch; a caller that needs one ledger valued before
 * another (a transfer's source before its destination) makes two calls.
 */
async function recomputeLedgers(ctx: TestApp, tenant: Tenant, keys: { projectId: string; itemId: string }[]): Promise<void> {
  const prisma = ctx.app.get(PrismaService);
  const valuation = ctx.app.get(ValuationService);
  const context = { companyId: tenant.companyId, userId: tenant.userId, role: 'MANAGEMENT' as const, homeProjectId: null };
  const recompute = (batch: { projectId: string; itemId: string }[]) =>
    prisma.runInTenant(
      context,
      async () => {
        for (const { projectId, itemId } of batch) {
          const result = await valuation.recompute(projectId, itemId, 'FULL');
          if (result.negativeAt.length > 0) throw new Error(`fixture ledger ${projectId}:${itemId} reads negative`);
        }
      },
      { timeoutMs: 300_000 },
    );
  const BATCH = 100;
  const batches = Array.from({ length: Math.ceil(keys.length / BATCH) }, (_, b) => keys.slice(b * BATCH, (b + 1) * BATCH));
  await runConcurrent(batches.length, 4, (b) => recompute(batches[b]!));
}

export interface Breadth {
  transfers: { received: number; dispatched: number };
  editRequests: number;
  voids: number;
  returns: number;
  planLines: number;
  assets: number;
  assignments: number;
  importJobId: string;
  /** Movements tagged with `importJobId`. */
  imported: number;
  /** Movements `addBreadth` inserted (transfer rows, VOIDs and returns). */
  movements: number;
  /** A received transfer and an asset, for the detail routes' EXPLAIN sources. */
  sampleTransferId: string;
  sampleAssetId: string;
}

/**
 * M24 Task 8: the rest of a real tenant's tables on the large tenant, so every list and report reads rows of each kind
 * (the hot ledger is left as it is). Every row goes in by owner SQL, as `buildLargeTenant`'s do; the movement rows get
 * their MOVEMENT_CREATED audit rows in the same statement. The kinds that touch a ledger take disjoint ranges of spread
 * items (items 1-200 transfers, 201-400 VOIDs, 401-600 returns, 601-700 edit requests), so no row of one kind changes
 * what another kind may do; plan lines go on items 1-500 and touch no ledger. Then `recompute(..., 'FULL')` on every
 * touched ledger: the transfers' sources and the VOID and return ledgers first, the transfers' destinations after.
 *
 * - 200 transfers from project k to k+1, one line of 3 of a spread item each: 150 RECEIVED (TRANSFER_OUT and
 *   TRANSFER_IN, the TRANSFER_IN naming the TRANSFER_OUT in `sourceMovementId`), 50 DISPATCHED (TRANSFER_OUT only).
 *   Dispatched every 3.5 days back from yesterday, received an hour later. A spread ledger never holds less than 5
 *   after its first row, so a transfer of 3 never takes it below zero.
 * - 100 VOID edit requests on spread movements: 50 PENDING, 50 REJECTED.
 * - 200 VOIDs of spread ISSUEs: the target's `voided` set, the VOID at the target's `occurredAt` with `createdAt =
 *   now()`, direction IN.
 * - 200 RETURN_FROM_SITE of 2 naming spread ISSUEs (not the voided ones), one minute after the issue.
 * - 500 plan lines; 100 assets and 200 assignments, half of them returned.
 * - One COMMITTED MOVEMENTS import job, with `importJobId` set on 1,000 spread movements of the second project. The
 *   `movements_import_job_id_fixed` trigger refuses any change of that column, the owner's included, so the tag is
 *   written with `session_replication_role = replica` for that one statement's transaction (the fixture's stand-in
 *   for rows an import inserted with the tag).
 */
export async function addBreadth(ctx: TestApp, big: LargeTenant): Promise<Breadth> {
  const { tenant, projectIds, itemIds } = big;
  const { companyId, userId } = tenant;
  const projects = projectIds.length;
  const db = ctx.owner;
  if (itemIds.length < 1_001 || projects < 2) throw new Error('addBreadth: needs at least 1,001 items and 2 projects');
  const projectOf = (k: number) => projectIds[ledgerProjectIndex(k, projects)]!;
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, j) => from + j);

  // Transfers: transfer t moves item t+1 from its project to the next; every fourth is still in transit.
  const TRANSFERS = 200;
  const transferRows = range(1, TRANSFERS).map((k, t) => ({
    id: randomUUID(),
    lineId: randomUUID(),
    outId: randomUUID(),
    inId: randomUUID(),
    itemId: itemIds[k]!,
    fromProjectId: projectOf(k),
    toProjectId: projectIds[(ledgerProjectIndex(k, projects) + 1) % projects]!,
    received: t % 4 !== 3,
    hoursAgo: 24 + t * 84,
  }));
  const received = transferRows.filter((r) => r.received);
  const col = <K extends keyof (typeof transferRows)[number]>(rows: typeof transferRows, key: K) => rows.map((r) => r[key]);
  await db.$executeRaw`
    INSERT INTO transfers (id, "companyId", "fromProjectId", "toProjectId", status, "occurredAt", "dispatchedById", "docNo",
      "receivedAt", "receivedById", "createdAt", "updatedAt")
    SELECT t.id, ${companyId}::uuid, t."from", t."to",
      (CASE WHEN t.received THEN 'RECEIVED' ELSE 'DISPATCHED' END)::"TransferStatus",
      now() - t.hours * interval '1 hour', ${userId}::uuid, 'TR-' || t.ord,
      CASE WHEN t.received THEN now() - t.hours * interval '1 hour' + interval '1 hour' END,
      CASE WHEN t.received THEN ${userId}::uuid END,
      now() - t.hours * interval '1 hour', now()
    FROM unnest(${col(transferRows, 'id')}::uuid[], ${col(transferRows, 'fromProjectId')}::uuid[], ${col(transferRows, 'toProjectId')}::uuid[],
      ${col(transferRows, 'received')}::boolean[], ${col(transferRows, 'hoursAgo')}::int[]) WITH ORDINALITY AS t(id, "from", "to", received, hours, ord)`;
  await db.$executeRaw`
    INSERT INTO transfer_lines (id, "companyId", "transferId", "itemId", "sentQty", "receivedQty")
    SELECT l.id, ${companyId}::uuid, l.transfer, l.item, 3, CASE WHEN l.received THEN 3 END
    FROM unnest(${col(transferRows, 'lineId')}::uuid[], ${col(transferRows, 'id')}::uuid[], ${col(transferRows, 'itemId')}::uuid[],
      ${col(transferRows, 'received')}::boolean[]) AS l(id, transfer, item, received)`;
  await db.$executeRaw`
    WITH ins AS (
      INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty, "transferLineId", "occurredAt",
        "createdAt", "createdById", "docNo")
      SELECT o.id, ${companyId}::uuid, o.project, o.item, 'TRANSFER_OUT', 'OUT', 3, o.line,
        now() - o.hours * interval '1 hour', now() - o.hours * interval '1 hour', ${userId}::uuid, 'TR-OUT'
      FROM unnest(${col(transferRows, 'outId')}::uuid[], ${col(transferRows, 'fromProjectId')}::uuid[], ${col(transferRows, 'itemId')}::uuid[],
        ${col(transferRows, 'lineId')}::uuid[], ${col(transferRows, 'hoursAgo')}::int[]) AS o(id, project, item, line, hours)
      RETURNING id, "companyId", "createdById", "createdAt")
    INSERT INTO audit_logs (id, "companyId", "actorId", action, entity, "entityId", at)
    SELECT gen_random_uuid(), "companyId", "createdById", 'MOVEMENT_CREATED', 'Movement', id::text, "createdAt" FROM ins`;
  await db.$executeRaw`
    WITH ins AS (
      INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty, "transferLineId", "sourceMovementId",
        "occurredAt", "createdAt", "createdById", "docNo")
      SELECT i.id, ${companyId}::uuid, i.project, i.item, 'TRANSFER_IN', 'IN', 3, i.line, i.out,
        now() - i.hours * interval '1 hour' + interval '1 hour', now() - i.hours * interval '1 hour' + interval '1 hour', ${userId}::uuid, 'TR-IN'
      FROM unnest(${col(received, 'inId')}::uuid[], ${col(received, 'toProjectId')}::uuid[], ${col(received, 'itemId')}::uuid[],
        ${col(received, 'lineId')}::uuid[], ${col(received, 'outId')}::uuid[], ${col(received, 'hoursAgo')}::int[]) AS i(id, project, item, line, out, hours)
      RETURNING id, "companyId", "createdById", "createdAt")
    INSERT INTO audit_logs (id, "companyId", "actorId", action, entity, "entityId", at)
    SELECT gen_random_uuid(), "companyId", "createdById", 'MOVEMENT_CREATED', 'Movement', id::text, "createdAt" FROM ins`;

  // The n-th ISSUE (1-based) of each spread item in a range, n = 1 + (k mod 9): targets spread over the ledgers' history.
  const issuesOf = async (from: number, to: number) =>
    db.$queryRaw<{ id: string; projectId: string; itemId: string }[]>`
      SELECT r.id::text, r."projectId"::text, r."itemId"::text
      FROM unnest(${itemIds.slice(from, to + 1)}::uuid[]) WITH ORDINALITY AS i(id, ord)
      CROSS JOIN LATERAL (
        SELECT m.id, m."projectId", m."itemId" FROM movements m
        WHERE m."companyId" = ${companyId}::uuid AND m."itemId" = i.id AND m.type = 'ISSUE'
        ORDER BY m."occurredAt", m."createdAt", m.id
        OFFSET ((${from}::int + i.ord - 1) % 9) LIMIT 1) r`;

  const VOIDS = 200;
  const voidTargets = await issuesOf(201, 200 + VOIDS);
  await db.$executeRaw`
    WITH ins AS (
      INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty, reason, "voidsMovementId",
        "occurredAt", "createdAt", "createdById")
      SELECT gen_random_uuid(), m."companyId", m."projectId", m."itemId", 'VOID', 'IN', m.qty, 'Entered twice', m.id,
        m."occurredAt", now(), ${userId}::uuid
      FROM movements m WHERE m.id = ANY(${voidTargets.map((r) => r.id)}::uuid[])
      RETURNING id, "companyId", "createdById", "createdAt")
    INSERT INTO audit_logs (id, "companyId", "actorId", action, entity, "entityId", at)
    SELECT gen_random_uuid(), "companyId", "createdById", 'MOVEMENT_CREATED', 'Movement', id::text, "createdAt" FROM ins`;
  await db.$executeRaw`UPDATE movements SET voided = true WHERE id = ANY(${voidTargets.map((r) => r.id)}::uuid[])`;

  const RETURNS = 200;
  const returnSources = await issuesOf(401, 400 + RETURNS);
  await db.$executeRaw`
    WITH ins AS (
      INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty, "sourceMovementId", "returnReason",
        "occurredAt", "createdAt", "createdById")
      SELECT gen_random_uuid(), m."companyId", m."projectId", m."itemId", 'RETURN_FROM_SITE', 'IN', 2, m.id, 'EXCESS',
        m."occurredAt" + interval '1 minute', m."createdAt" + interval '1 minute', ${userId}::uuid
      FROM movements m WHERE m.id = ANY(${returnSources.map((r) => r.id)}::uuid[])
      RETURNING id, "companyId", "createdById", "createdAt")
    INSERT INTO audit_logs (id, "companyId", "actorId", action, entity, "entityId", at)
    SELECT gen_random_uuid(), "companyId", "createdById", 'MOVEMENT_CREATED', 'Movement', id::text, "createdAt" FROM ins`;

  // Edit requests on one ISSUE of each of items 601..700 (one per movement: edit_requests_one_pending).
  const EDIT_REQUESTS = 100;
  const requestTargets = await issuesOf(601, 600 + EDIT_REQUESTS);
  await db.$executeRaw`
    INSERT INTO edit_requests (id, "companyId", "projectId", "movementId", kind, status, reason, "requestedById",
      "decidedById", "decidedAt", "decisionNote", "createdAt", "updatedAt")
    SELECT gen_random_uuid(), m."companyId", m."projectId", m.id, 'VOID',
      (CASE WHEN t.ord % 2 = 0 THEN 'PENDING' ELSE 'REJECTED' END)::"EditRequestStatus", 'Entered twice', ${userId}::uuid,
      CASE WHEN t.ord % 2 = 1 THEN ${userId}::uuid END,
      CASE WHEN t.ord % 2 = 1 THEN m."createdAt" + interval '2 hours' END,
      CASE WHEN t.ord % 2 = 1 THEN 'Not a duplicate' END,
      m."createdAt" + interval '1 hour', now()
    FROM unnest(${requestTargets.map((r) => r.id)}::uuid[]) WITH ORDINALITY AS t(id, ord)
    JOIN movements m ON m.id = t.id`;

  // Plan lines on items 1..500, each in the project its ledger lives in.
  const PLAN_LINES = 500;
  await db.$executeRaw`
    INSERT INTO plan_lines (id, "companyId", "projectId", "itemId", "plannedQty", "createdAt", "updatedAt")
    SELECT gen_random_uuid(), ${companyId}::uuid, p.project, p.item, 100, now(), now()
    FROM unnest(${range(1, PLAN_LINES).map(projectOf)}::uuid[], ${itemIds.slice(1, PLAN_LINES + 1)}::uuid[]) AS p(project, item)`;

  // Assets and assignments: two assignments per asset, to the asset's project; the odd ones returned.
  const ASSETS = 100;
  const assetIds = range(1, ASSETS).map(() => randomUUID());
  await db.$executeRaw`
    INSERT INTO assets (id, "companyId", name, category, "unitPrice", "totalQty", "createdAt", "updatedAt")
    SELECT a.id, ${companyId}::uuid, 'Asset ' || lpad(a.ord::text, 3, '0'), 'Equipment', 1500, 10, now(), now()
    FROM unnest(${assetIds}::uuid[]) WITH ORDINALITY AS a(id, ord)`;
  await db.$executeRaw`
    INSERT INTO asset_assignments (id, "companyId", "assetId", qty, "projectId", "issuedAt", "issuedById", "returnedAt",
      condition, "returnedById", "createdAt")
    SELECT gen_random_uuid(), ${companyId}::uuid, a.id, 1, (${projectIds}::uuid[])[((a.ord - 1) % ${projects}::int) + 1],
      now() - (a.ord * 3 + g * 60) * interval '1 day', ${userId}::uuid,
      CASE WHEN g = 1 THEN now() - (a.ord * 3 + 30) * interval '1 day' END,
      CASE WHEN g = 1 THEN 'GOOD'::"AssetCondition" END,
      CASE WHEN g = 1 THEN ${userId}::uuid END,
      now() - (a.ord * 3 + g * 60) * interval '1 day'
    FROM unnest(${assetIds}::uuid[]) WITH ORDINALITY AS a(id, ord) CROSS JOIN generate_series(0, 1) g`;

  // The import job and its 1,000 tagged movements (spread rows of the second project, items above 700).
  const IMPORTED = 1_000;
  const importJobId = randomUUID();
  await db.$executeRaw`
    INSERT INTO import_jobs (id, "companyId", kind, "projectId", status, "fileName", "fileSha256", "rowsSha256", date1904,
      "rowCount", rows, issues, summary, "createdById", "createdAt", "committedById", "committedAt")
    VALUES (${importJobId}::uuid, ${companyId}::uuid, 'MOVEMENTS', ${projectIds[1]}::uuid, 'COMMITTED', 'movements.xlsx',
      repeat('a', 64), repeat('b', 64), false, ${IMPORTED}, '[]'::jsonb, '[]'::jsonb, '{}'::jsonb, ${userId}::uuid,
      now() - interval '400 days', ${userId}::uuid, now() - interval '400 days')`;
  const tagged = await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
    return tx.$executeRaw`
      UPDATE movements SET "importJobId" = ${importJobId}::uuid
      WHERE id IN (
        SELECT m.id FROM movements m
        WHERE m."companyId" = ${companyId}::uuid AND m."projectId" = ${projectIds[1]}::uuid
          AND m."itemId" = ANY(${itemIds.slice(701)}::uuid[]) AND m.type IN ('RECEIPT', 'ISSUE')
        ORDER BY m."occurredAt", m.id LIMIT ${IMPORTED})`;
  });
  if (tagged !== IMPORTED) throw new Error(`addBreadth: tagged ${tagged} movements for the import, expected ${IMPORTED}`);

  // Valuation: sources (and the VOID and return ledgers) first, then the transfers' destinations.
  const key = (projectId: string, itemId: string) => ({ projectId, itemId });
  await recomputeLedgers(ctx, tenant, [
    ...transferRows.map((r) => key(r.fromProjectId, r.itemId)),
    ...voidTargets.map((r) => key(r.projectId, r.itemId)),
    ...returnSources.map((r) => key(r.projectId, r.itemId)),
  ]);
  await recomputeLedgers(ctx, tenant, received.map((r) => key(r.toProjectId, r.itemId)));

  await db.$executeRawUnsafe('ANALYZE');
  return {
    transfers: { received: received.length, dispatched: TRANSFERS - received.length },
    editRequests: EDIT_REQUESTS,
    voids: VOIDS,
    returns: RETURNS,
    planLines: PLAN_LINES,
    assets: ASSETS,
    assignments: ASSETS * 2,
    importJobId,
    imported: tagged,
    movements: TRANSFERS + received.length + VOIDS + RETURNS,
    sampleTransferId: received[0]!.id,
    sampleAssetId: assetIds[0]!,
  };
}

/**
 * Runs `fn(0)`..`fn(n-1)` with `concurrency` workers and returns each call's duration in ms, by index.
 * Worker w takes indexes w, w + concurrency, w + 2 * concurrency, ..., so calls sharing `i mod concurrency`
 * never overlap: a caller that maps `i mod concurrency` to a user keeps one request in flight per user.
 */
export async function runConcurrent(n: number, concurrency: number, fn: (i: number) => Promise<void>): Promise<number[]> {
  const durations = new Array<number>(n).fill(0);
  await Promise.all(
    Array.from({ length: Math.min(concurrency, n) }, async (_, w) => {
      for (let i = w; i < n; i += concurrency) {
        const t0 = performance.now();
        await fn(i);
        durations[i] = performance.now() - t0;
      }
    }),
  );
  return durations;
}
