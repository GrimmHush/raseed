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

/**
 * A large tenant for the checklist 04 load run (M13 Task 2). Defaults: 2,000 items, 10 projects and
 * 50,000 movements. A fifth of the movements (10,000 by default) are the hot item's, in the first
 * project. The rest are spread over the other items, one ledger per item (item k in project
 * `ledgerProjectIndex(k)`), about 20 rows each, every ledger starting with a receipt.
 *
 * Every ledger alternates RECEIPTs of 10 at a priced cost and ISSUEs of 5, one a minute, so no balance
 * goes negative and the issues fall inside the dashboard's 30-day movers window. Every tenth item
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
  // are in time order and position 0 is a RECEIPT. Postgres arrays are 1-based.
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
      now() - ((${spread}::int - s.n + 10) || ' minutes')::interval,
      now() - ((${spread}::int - s.n + 10) || ' minutes')::interval,
      ${userId}::uuid, 'LT-' || s.n
    FROM (SELECT n, n % ${ledgers}::int AS l, n / ${ledgers}::int AS pos FROM generate_series(0, ${spread - 1}::int) n) s`;

  await db.$executeRaw`
    INSERT INTO audit_logs (id, "companyId", "actorId", action, entity, "entityId", at)
    SELECT gen_random_uuid(), m."companyId", m."createdById", 'MOVEMENT_CREATED', 'Movement', m.id::text, m."createdAt"
    FROM movements m WHERE m."companyId" = ${companyId}::uuid`;

  // Valuation: one recompute per touched ledger, as the app role. The hot ledger alone (a 10,000-row
  // replay and write-back is several seconds), the others in batches, a few batches at a time.
  const prisma = ctx.app.get(PrismaService);
  const valuation = ctx.app.get(ValuationService);
  const context = { companyId, userId, role: 'MANAGEMENT' as const, homeProjectId: null };
  const recompute = (keys: { projectId: string; itemId: string }[]) =>
    prisma.runInTenant(
      context,
      async () => {
        for (const { projectId, itemId } of keys) {
          const result = await valuation.recompute(projectId, itemId, 'FULL');
          if (result.negativeAt.length > 0) throw new Error(`fixture ledger ${projectId}:${itemId} reads negative`);
        }
      },
      { timeoutMs: 300_000 },
    );
  await recompute([{ projectId: projectIds[0]!, itemId: hotItemId }]);
  const keys = itemIds.slice(1).map((itemId, k) => ({ projectId: projectIds[ledgerProjectIndex(k + 1, projects)]!, itemId }));
  const BATCH = 100;
  const batches = Array.from({ length: Math.ceil(keys.length / BATCH) }, (_, b) => keys.slice(b * BATCH, (b + 1) * BATCH));
  await runConcurrent(batches.length, 4, (b) => recompute(batches[b]!));

  await db.$executeRawUnsafe('ANALYZE');
  return { tenant, projectIds, itemIds, hotItemId, movements: hotMovements + spread, hotMovements };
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
