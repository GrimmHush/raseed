import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, release, totalmem, type as osType } from 'node:os';
import { join, resolve } from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';
import type { INestApplication } from '@nestjs/common';
import type { RoleValue } from '@raseed/shared';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp, resetDb, type TestApp } from '../helpers/app';
import { forgeAccess } from '../helpers/tenants';
import { buildLargeTenant, ledgerProjectIndex, runConcurrent, type LargeTenant } from './large-tenant';

/**
 * Checklist 04 evidence (M13 Task 2). Opt-in: `pnpm --filter @raseed/api test:perf`; not part of
 * `test:e2e` or CI. Against the test database, like every e2e spec. It builds one large tenant
 * (2,000 items, 10 projects, 50,000 movements, one hot item with 10,000 of them) and writes to
 * `out/perf/m13/` at the repository root (git-ignored):
 *
 *   load.md                  p50, p95 and max per endpoint at concurrency 10, the EXPLAIN summary
 *                            and the dashboard query count, with the machine, Node and Postgres
 *   explain/<name>.txt       EXPLAIN (ANALYZE, BUFFERS) as raseed_app with the tenant GUC set
 *   dashboard-queries.txt    every query one GET /dashboard runs, for 10 projects and for 1
 *
 * Budgets asserted (HANDOVER section 13): movement save p95 < 500 ms, item card p95 < 2,000 ms.
 * Sync and dashboard timings are recorded only. Every concurrent caller is a distinct user (one
 * active device each), with tokens forged as perf.e2e-spec.ts does. Client (supertest) and server
 * share one Node process, so CPU-bound server work (the card's replay) queues on one event loop.
 */

const REQUESTS = 200;
const CONCURRENCY = 10;
const SAVE_ITEMS_PER_PROJECT = 5; // 5 x 10 projects = 50 items
const SYNC_BATCH = 5;
const SAVE_P95_BUDGET_MS = 500;
const CARD_P95_BUDGET_MS = 2_000;

const OUT = resolve(__dirname, '../../../../out/perf/m13');
const EXPLAIN_DIR = join(OUT, 'explain');
const SEQ_SCAN_TABLES = ['movements', 'item_balances', 'audit_logs'] as const;

const log = (line: string) => process.stdout.write(`${line}\n`);
const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)]!;
const day = (d: Date) => d.toISOString().slice(0, 10);

interface Caller {
  id: string;
  token: string;
  deviceId: string;
  homeProjectId: string | null;
}

interface LoadRow {
  endpoint: string;
  n: number;
  p50: number;
  p95: number;
  max: number;
  budget: string;
}

interface ExplainRow {
  name: string;
  source: string;
  totalMs: number;
  seqScans: string[];
}

interface Captured {
  query: string;
  params: string;
}

/** A Prisma `query` event's parameter, as an SQL literal. Untyped quoted literals take the column's type, as a bound parameter does. */
function literal(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) return `'{${value.map((v) => `"${String(v).replace(/(["\\])/g, '\\$1')}"`).join(',')}}'`;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return `'${text.replace(/'/g, "''")}'`;
}

/** The statement with its `$n` placeholders replaced by the logged parameters (one pass, so `$10` is never read as `$1`). */
function inlineParams(query: string, params: string): string {
  const values = JSON.parse(params) as unknown[];
  return query.replace(/\$(\d+)/g, (whole, k: string) => (Number(k) <= values.length ? literal(values[Number(k) - 1]) : whole));
}

describe('checklist 04: large-tenant load, EXPLAIN and dashboard query count', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let big: LargeTenant;
  let buildMs = 0;
  let storekeepers: Caller[] = [];
  let managers: Caller[] = [];
  let saveItems: string[][] = [];
  const loadRows: LoadRow[] = [];
  const explainRows: ExplainRow[] = [];
  const notes: string[] = [];
  let dashboardCounts: { large: number; small: number } | null = null;
  let rowCounts: Record<string, number> = {};
  let environment = '';

  // Prisma query capture (Steps 2 and 3): the app's client is swapped for one that emits `query` events.
  let recording = false;
  let recorded: Captured[] = [];

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
    await resetDb(ctx);

    const t0 = performance.now();
    big = await buildLargeTenant(ctx);
    buildMs = Math.round(performance.now() - t0);
    log(`PERF large tenant built in ${buildMs} ms`);

    const { tenant, projectIds, itemIds } = big;
    const newCaller = async (role: RoleValue, homeProjectId: string | null, k: number): Promise<Caller> => {
      const deviceId = `device-load-${role.toLowerCase()}-${k}`;
      const user = await ctx.owner.user.create({
        data: {
          companyId: tenant.companyId,
          homeProjectId,
          role,
          name: `Load ${role} ${k}`,
          email: `load-${role.toLowerCase()}-${k}-${randomUUID()}@example.com`,
          passwordHash: 'not-a-real-hash',
          sessionVersion: 1,
          activeDeviceId: deviceId,
        },
      });
      const token = forgeAccess(tenant.token, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: deviceId });
      return { id: user.id, token, deviceId, homeProjectId };
    };
    storekeepers = await Promise.all(projectIds.map((p, w) => newCaller('STOREKEEPER', p, w)));
    managers = await Promise.all(projectIds.map((_, w) => newCaller('STORES_MANAGER', null, w)));
    // Worker w saves on the first five items whose ledger lives in project w (never the hot item, index 0).
    saveItems = projectIds.map((_, w) =>
      itemIds
        .map((id, k) => ({ id, k }))
        .filter(({ k }) => k > 0 && ledgerProjectIndex(k, projectIds.length) === w)
        .slice(0, SAVE_ITEMS_PER_PROJECT)
        .map(({ id }) => id),
    );
    expect(saveItems.every((ids) => ids.length === SAVE_ITEMS_PER_PROJECT)).toBe(true);

    const [pg] = await ctx.owner.$queryRaw<{ version: string }[]>`SELECT version()`;
    const cpu = cpus();
    environment = [
      `- Machine: ${osType()} ${release()}, ${cpu[0]?.model.trim()} x ${cpu.length}, ${Math.round(totalmem() / 2 ** 30)} GiB RAM`,
      `- Node ${process.version}; ${pg!.version}`,
      `- Client and server share one Node process (supertest against the Nest app); Postgres runs locally.`,
    ].join('\n');
  }, 1_800_000);

  afterAll(async () => {
    await ctx?.close();
  });

  const http = () => request(app.getHttpServer());
  const auth = (c: Caller) => ({ authorization: `Bearer ${c.token}` });

  function writeLoadMd(): void {
    mkdirSync(OUT, { recursive: true });
    const lines = [
      '# M13 checklist 04: large-tenant load run',
      '',
      `Generated ${new Date().toISOString()} by apps/api/test/perf/load.e2e-spec.ts (\`pnpm --filter @raseed/api test:perf\`).`,
      '',
      environment,
      '',
      '## Fixture',
      '',
      `- One large tenant: ${big.itemIds.length} items, ${big.projectIds.length} projects, ${big.movements} movements by bulk SQL; the hot item holds ${big.hotMovements} of them in one project.`,
      `- Built in ${buildMs} ms (bulk SQL, one ValuationService.recompute per touched ledger, ANALYZE).`,
      `- Row counts after the run (whole test database): ${Object.entries(rowCounts)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')}.`,
      '',
      `## Load (concurrency ${CONCURRENCY}, ${REQUESTS} requests per endpoint, times in ms)`,
      '',
      '| Endpoint | n | p50 | p95 | max | Budget |',
      '|---|---|---|---|---|---|',
      ...loadRows.map((r) => `| ${r.endpoint} | ${r.n} | ${r.p50} | ${r.p95} | ${r.max} | ${r.budget} |`),
      '',
      '## EXPLAIN (ANALYZE, BUFFERS) summary',
      '',
      'As raseed_app with `app.current_company_id` set, inside runInTenant. Each query is the SQL the endpoint ran (Prisma `query` events), with its parameters inlined as literals. Total = planning + execution.',
      '',
      '| Name | Source | Total ms | Seq Scan on movements / item_balances / audit_logs |',
      '|---|---|---|---|',
      ...explainRows.map((r) => `| ${r.name} | ${r.source} | ${r.totalMs.toFixed(2)} | ${r.seqScans.length ? r.seqScans.join(', ') : 'none'} |`),
      '',
      '## Dashboard query count',
      '',
      dashboardCounts
        ? `GET /dashboard ran ${dashboardCounts.large} queries for the tenant with ${big.projectIds.length} projects and ${dashboardCounts.small} for a tenant with 1 project (dashboard-queries.txt).`
        : 'Not measured.',
      '',
      ...(notes.length ? ['## Notes', '', ...notes.map((n) => `- ${n}`), ''] : []),
    ];
    writeFileSync(join(OUT, 'load.md'), lines.join('\n'));
  }

  async function measure(endpoint: string, budget: string, fn: (i: number) => Promise<void>): Promise<LoadRow> {
    await fn(0); // smoke and warm-up, untimed
    const sorted = (await runConcurrent(REQUESTS, CONCURRENCY, fn)).map(Math.round).sort((a, b) => a - b);
    const row = { endpoint, n: sorted.length, p50: pct(sorted, 0.5), p95: pct(sorted, 0.95), max: sorted[sorted.length - 1]!, budget };
    loadRows.push(row);
    log(`PERF ${endpoint} p50=${row.p50}ms p95=${row.p95}ms max=${row.max}ms (n=${row.n}, concurrency ${CONCURRENCY})`);
    return row;
  }

  it('measures saves, sync, the hot card and the dashboard at concurrency 10', async () => {
    const { projectIds, hotItemId } = big;
    const now = () => new Date().toISOString();

    // POST /movements: worker w is project w's storekeeper; receipts and issues alternate, over its five items.
    const save = await measure('POST /movements/{receipt,issue}', `p95 < ${SAVE_P95_BUDGET_MS}`, async (i) => {
      const w = i % CONCURRENCY;
      const round = Math.floor(i / CONCURRENCY);
      const itemId = saveItems[w]![round % SAVE_ITEMS_PER_PROJECT]!;
      const projectId = projectIds[w]!;
      const res =
        round % 2 === 0
          ? await http().post('/movements/receipt').set(auth(storekeepers[w]!)).send({ projectId, itemId, qty: '10', unitPrice: '100', occurredAt: now() })
          : await http().post('/movements/issue').set(auth(storekeepers[w]!)).send({ projectId, itemId, qty: '1', occurredAt: now() });
      expect(res.status).toBe(201);
    });

    // POST /sync/commands: batches of five (receipt, issue, receipt, issue, receipt), each command applied.
    await measure(`POST /sync/commands (batch of ${SYNC_BATCH})`, 'recorded only', async (i) => {
      const w = i % CONCURRENCY;
      const sk = storekeepers[w]!;
      const projectId = projectIds[w]!;
      const commands = Array.from({ length: SYNC_BATCH }, (_, j) => {
        const itemId = saveItems[w]![(i + j) % SAVE_ITEMS_PER_PROJECT]!;
        const payload =
          j % 2 === 0
            ? { projectId, itemId, qty: '10', unitPrice: '100', occurredAt: now() }
            : { projectId, itemId, qty: '1', occurredAt: now() };
        return { id: randomUUID(), type: j % 2 === 0 ? 'RECEIPT' : 'ISSUE', payload, createdAt: now(), deviceId: sk.deviceId };
      });
      const res = await http().post('/sync/commands').set(auth(sk)).send({ commands });
      expect(res.status).toBe(200);
      expect((res.body.results as { status: string }[]).map((r) => r.status)).toEqual(commands.map(() => 'APPLIED'));
    });

    // GET the hot item's card: one project, the default page (the web's request), by ten stores managers.
    const card = await measure(`GET /items/:hot/card (${big.hotMovements}-row ledger)`, `p95 < ${CARD_P95_BUDGET_MS}`, async (i) => {
      const res = await http().get(`/items/${hotItemId}/card?projectId=${projectIds[0]}`).set(auth(managers[i % CONCURRENCY]!));
      expect(res.status).toBe(200);
      expect(res.body.rows).toHaveLength(50);
    });

    await measure('GET /dashboard', 'recorded only', async (i) => {
      const res = await http().get('/dashboard').set(auth(managers[i % CONCURRENCY]!));
      expect(res.status).toBe(200);
    });

    writeLoadMd();
    expect(save.p95).toBeLessThan(SAVE_P95_BUDGET_MS);
    expect(card.p95).toBeLessThan(CARD_P95_BUDGET_MS);
  }, 1_800_000);

  describe('with Prisma query events captured', () => {
    beforeAll(async () => {
      // The app's request client, replaced by one on the same URL (raseed_app) that emits `query` events.
      // After the load run, so the timings above are taken on the app's own client. runInTenant and every
      // service read `prisma.raw` per call, so the swap reaches every request from here on.
      const prisma = app.get(PrismaService);
      const logging = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL, log: [{ emit: 'event', level: 'query' }] });
      logging.$on('query', (e: Prisma.QueryEvent) => {
        if (recording) recorded.push({ query: e.query, params: e.params });
      });
      await logging.$connect();
      const original = prisma.raw;
      (prisma as unknown as { raw: PrismaClient }).raw = logging;
      await original.$disconnect();

      const tables = ['movements', 'item_balances', 'audit_logs', 'items', 'companies', 'sync_commands'];
      const counts = await Promise.all(
        tables.map(async (t) => [t, (await ctx.owner.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${t}"`))[0]!.n] as const),
      );
      rowCounts = Object.fromEntries(counts);
    });

    async function capture(path: string, caller: Caller): Promise<Captured[]> {
      recorded = [];
      recording = true;
      const res = await http().get(path).set(auth(caller));
      await new Promise((r) => setImmediate(r));
      recording = false;
      expect(res.status).toBe(200);
      return recorded;
    }

    const isSelect = (q: Captured) => /^\s*(SELECT|WITH)\b/i.test(q.query) && !/set_config\(/.test(q.query);

    it('captures EXPLAIN (ANALYZE, BUFFERS) for the top queries', async () => {
      const { projectIds, hotItemId, tenant } = big;
      const sm = managers[0]!;
      const founder: Caller = { id: tenant.userId, token: tenant.token, deviceId: tenant.deviceId, homeProjectId: null };
      const from = day(new Date(Date.now() - 30 * 86_400_000));
      const to = day(new Date());

      const sources: Record<string, Captured[]> = {
        'GET /dashboard': (await capture('/dashboard', sm)).filter(isSelect),
        'GET /reports/STOCK_ON_HAND': (await capture('/reports/STOCK_ON_HAND', sm)).filter(isSelect),
        'GET /reports/CONSUMPTION': (await capture(`/reports/CONSUMPTION?from=${from}&to=${to}`, sm)).filter(isSelect),
        'GET /catalog/items?q=': (await capture(`/catalog/items?q=${encodeURIComponent('Item 12')}`, sm)).filter(isSelect),
        'GET /items/:hot/card': (await capture(`/items/${hotItemId}/card?projectId=${projectIds[0]}`, sm)).filter(isSelect),
        'GET /transfers': (await capture('/transfers', sm)).filter(isSelect),
        'GET /audit-logs': (await capture('/audit-logs', founder)).filter(isSelect),
        'GET /sync/reference': (await capture('/sync/reference', sm)).filter(isSelect),
      };

      // The named queries, each the first statement of its source that matches; the rest of the dashboard
      // and of the sync reference are captured one by one (dashboard-NN, sync-reference-NN).
      const named: { name: string; source: string; match: RegExp }[] = [
        { name: 'issued-by-item', source: 'GET /dashboard', match: /"type" = 'ISSUE'[\s\S]*GROUP BY m\."itemId"/ },
        { name: 'alerts-min-qty', source: 'GET /dashboard', match: /FROM "item_balances" b[\s\S]*AND b\."qty" <=/ },
        { name: 'alerts-expiry', source: 'GET /dashboard', match: /i\."tracksExpiry" = true/ },
        { name: 'stock-lines', source: 'GET /reports/STOCK_ON_HAND', match: /JOIN "categories" c/ },
        { name: 'consumption', source: 'GET /reports/CONSUMPTION', match: /'RETURN_FROM_SITE'/ },
        { name: 'catalog-search-ids', source: 'GET /catalog/items?q=', match: /raseed_search_fold\("code"\) LIKE/ },
        { name: 'item-card-ledger', source: 'GET /items/:hot/card', match: /FROM "public"\."movements" WHERE[\s\S]*ORDER BY "public"\."movements"\."occurredAt" ASC/ },
        { name: 'transfers-list', source: 'GET /transfers', match: /FROM "public"\."transfers" WHERE/ },
        { name: 'audit-log-page', source: 'GET /audit-logs', match: /FROM "public"\."audit_logs" WHERE[\s\S]*ORDER BY/ },
      ];
      const plan: { name: string; source: string; q: Captured }[] = [];
      const claimed = new Set<Captured>();
      for (const n of named) {
        const q = sources[n.source]!.find((c) => n.match.test(c.query));
        if (!q) throw new Error(`no captured query for ${n.name} in ${n.source}:\n${sources[n.source]!.map((c) => c.query).join('\n---\n')}`);
        claimed.add(q);
        plan.push({ name: n.name, source: n.source, q });
      }
      for (const [group, source] of [
        ['dashboard', 'GET /dashboard'],
        ['sync-reference', 'GET /sync/reference'],
      ] as const) {
        sources[source]!
          .filter((q) => !claimed.has(q))
          .forEach((q, k) => plan.push({ name: `${group}-${String(k + 1).padStart(2, '0')}`, source, q }));
      }

      mkdirSync(EXPLAIN_DIR, { recursive: true });
      const prisma = app.get(PrismaService);
      for (const { name, source, q } of plan) {
        const sql = inlineParams(q.query, q.params);
        const rows = await prisma.runInTenant(
          { companyId: tenant.companyId, userId: sm.id, role: 'STORES_MANAGER', homeProjectId: null },
          (db) => db.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(`EXPLAIN (ANALYZE, BUFFERS) ${sql}`),
          { timeoutMs: 60_000 },
        );
        const text = rows.map((r) => r['QUERY PLAN']).join('\n');
        const planning = Number(/Planning Time: ([\d.]+) ms/.exec(text)?.[1] ?? 0);
        const execution = Number(/Execution Time: ([\d.]+) ms/.exec(text)?.[1] ?? 0);
        const seqScans = SEQ_SCAN_TABLES.filter((t) => new RegExp(`Seq Scan on ${t}\\b`).test(text));
        explainRows.push({ name, source, totalMs: planning + execution, seqScans: [...seqScans] });
        writeFileSync(
          join(EXPLAIN_DIR, `${name}.txt`),
          `-- ${name} (${source}), as raseed_app with the tenant GUC set\n-- SQL as Prisma logged it, parameters inlined:\n${sql}\n\n${text}\n`,
        );
      }
      log(`PERF EXPLAIN captured for ${plan.length} queries in ${EXPLAIN_DIR}`);
      writeLoadMd();
      expect(plan.length).toBeGreaterThanOrEqual(10);
    }, 600_000);

    it('GET /dashboard runs the same number of queries for 10 projects as for 1 (no N+1)', async () => {
      // A second tenant with the same kinds of rows (stock, issues in the movers window, expiry and
      // minimum items) and one project, read by the same role, so only the project count differs.
      const small = await buildLargeTenant(ctx, { items: 20, projects: 1, movements: 200 });
      const smallDevice = 'device-load-small-sm';
      const smallUser = await ctx.owner.user.create({
        data: {
          companyId: small.tenant.companyId,
          role: 'STORES_MANAGER',
          name: 'Load small manager',
          email: `load-small-${randomUUID()}@example.com`,
          passwordHash: 'not-a-real-hash',
          sessionVersion: 1,
          activeDeviceId: smallDevice,
        },
      });
      const smallManager: Caller = {
        id: smallUser.id,
        token: forgeAccess(small.tenant.token, { sub: smallUser.id, role: 'STORES_MANAGER', hpid: null, sv: 1, did: smallDevice }),
        deviceId: smallDevice,
        homeProjectId: null,
      };

      const large = await capture('/dashboard', managers[0]!);
      const one = await capture('/dashboard', smallManager);
      dashboardCounts = { large: large.length, small: one.length };
      const list = (qs: Captured[]) => qs.map((q, k) => `${String(k + 1).padStart(2, '0')}. ${q.query.replace(/\s+/g, ' ').trim()}`).join('\n');
      mkdirSync(OUT, { recursive: true });
      writeFileSync(
        join(OUT, 'dashboard-queries.txt'),
        [
          `GET /dashboard, every statement on the app's request client (Prisma query events), as STORES_MANAGER.`,
          '',
          `Tenant with ${big.projectIds.length} projects: ${large.length} queries`,
          list(large),
          '',
          `Tenant with 1 project: ${one.length} queries`,
          list(one),
          '',
        ].join('\n'),
      );
      log(`PERF dashboard queries: ${large.length} (10 projects) vs ${one.length} (1 project)`);
      writeLoadMd();
      expect(large.length).toBeGreaterThan(0);
      expect(large.length).toBe(one.length);
    }, 600_000);
  });
});
