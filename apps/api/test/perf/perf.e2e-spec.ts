import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createTestApp, resetDb, type TestApp } from '../helpers/app';
import { forgeAccess, makeTenant, type Tenant } from '../helpers/tenants';

/**
 * HANDOVER section 13's two targets, measured (M7 Task 5). Opt-in: `pnpm --filter @raseed/api test:perf`.
 * It is excluded from `test:e2e` and CI. It runs against the test database through `createTestApp`
 * like every e2e spec, and PRINTS its numbers:
 *
 *   PERF movement-save p95=...ms     (200 sequential POST /movements receipts/issues, p95 < 500 ms)
 *   PERF item-card-10k=...ms         (median of 5 GETs of the card of an item with 10,000 movements, < 2,000 ms)
 *
 * The PDF timings are recorded only: reports refuse more than 5,000 rows by design (D-032). So are the M24 lines: the
 * first save onto the bulk-unvalued ledger, a back-dated priced receipt at row 1, and the card after a return that
 * names the ledger's oldest issue.
 */

const MOVEMENTS = 10_000;
const SAVES = 200;
const CARD_RUNS = 5;
const SAVE_P95_BUDGET_MS = 500;
const CARD_BUDGET_MS = 2_000;

const ms = (t0: number) => Math.round(performance.now() - t0);
const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)]!;
const log = (line: string) => process.stdout.write(`${line}\n`);

describe('performance: HANDOVER section 13 targets', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let a: Tenant;
  let token: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
    await resetDb(ctx);
    a = await makeTenant(app, ctx, 'perf-a');
    const user = await ctx.owner.user.create({
      data: {
        companyId: a.companyId,
        role: 'STORES_MANAGER',
        name: 'Perf manager',
        email: `perf-${randomUUID()}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-perf',
      },
    });
    token = forgeAccess(a.token, { sub: user.id, role: 'STORES_MANAGER', hpid: null, sv: 1, did: 'device-perf' });
  });
  afterAll(() => ctx.close());

  const get = (path: string) => request(app.getHttpServer()).get(path).set({ authorization: `Bearer ${token}` });
  const post = (path: string, body: Record<string, unknown>) =>
    request(app.getHttpServer()).post(path).set({ authorization: `Bearer ${token}` }).send(body);

  async function makeItem(code: string) {
    const cat = (await ctx.owner.category.findFirst({ where: { companyId: a.companyId } })) ?? (await ctx.owner.category.create({ data: { companyId: a.companyId, nameEn: 'General' } }));
    return ctx.owner.item.create({ data: { companyId: a.companyId, code, nameEn: `Item ${code}`, categoryId: cat.id, unit: 'pc' } });
  }

  it('records the two targets', async () => {
    const big = await makeItem('BIG-10K');
    const small = await makeItem('SMALL-1');

    // Seed: 10,000 movements on one (project, item) ledger by bulk SQL as the owner role. Odd rows are
    // RECEIPTs of 10 at a drifting price, even rows ISSUEs of 5, one a minute for the last 10,000 minutes,
    // so the balance never goes negative. Then ONE real receipt through the API makes the app replay the
    // whole ledger and write every unitCost/totalValue and the item_balances row, which is the valuation
    // state the app keeps. That first save is itself recorded (a save onto a 10,000-row ledger).
    const seedStart = performance.now();
    await ctx.owner.$executeRaw`
      INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty, "unitPrice",
        "occurredAt", "createdAt", "createdById", "docNo")
      SELECT gen_random_uuid(), ${a.companyId}::uuid, ${a.projectId}::uuid, ${big.id}::uuid,
        (CASE WHEN g % 2 = 1 THEN 'RECEIPT' ELSE 'ISSUE' END)::"MovementType",
        (CASE WHEN g % 2 = 1 THEN 'IN' ELSE 'OUT' END)::"MovementDirection",
        CASE WHEN g % 2 = 1 THEN 10 ELSE 5 END,
        CASE WHEN g % 2 = 1 THEN 100 + (g % 50) ELSE NULL END,
        now() - ((${MOVEMENTS} - g + 10) || ' minutes')::interval,
        now() - ((${MOVEMENTS} - g + 10) || ' minutes')::interval,
        ${a.userId}::uuid, 'DN-' || g
      FROM generate_series(1, ${MOVEMENTS}) g`;
    const seedSqlMs = ms(seedStart);
    const replayStart = performance.now();
    await post('/movements/receipt', { projectId: a.projectId, itemId: big.id, qty: '10', unitPrice: '120', occurredAt: new Date().toISOString() }).expect(201);
    const firstSaveMs = ms(replayStart);
    expect(await ctx.owner.movement.count({ where: { itemId: big.id } })).toBe(MOVEMENTS + 1);
    log(`PERF seed: ${MOVEMENTS} rows by SQL ${seedSqlMs} ms; first save onto the 10,001-row ledger (full replay and write-back) ${firstSaveMs} ms`);

    // Back-dated case (M24): a second 10,000-row ledger seeded the same way and made valued by one current
    // receipt (not timed). Then a priced receipt dated one minute before its first row is timed: it lands at
    // row 1, so every later row is replayed and revalued.
    const backdated = await makeItem('BIG-BACKDATED');
    await ctx.owner.$executeRaw`
      INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty, "unitPrice",
        "occurredAt", "createdAt", "createdById", "docNo")
      SELECT gen_random_uuid(), ${a.companyId}::uuid, ${a.projectId}::uuid, ${backdated.id}::uuid,
        (CASE WHEN g % 2 = 1 THEN 'RECEIPT' ELSE 'ISSUE' END)::"MovementType",
        (CASE WHEN g % 2 = 1 THEN 'IN' ELSE 'OUT' END)::"MovementDirection",
        CASE WHEN g % 2 = 1 THEN 10 ELSE 5 END,
        CASE WHEN g % 2 = 1 THEN 100 + (g % 50) ELSE NULL END,
        now() - ((${MOVEMENTS} - g + 10) || ' minutes')::interval,
        now() - ((${MOVEMENTS} - g + 10) || ' minutes')::interval,
        ${a.userId}::uuid, 'DB-' || g
      FROM generate_series(1, ${MOVEMENTS}) g`;
    await post('/movements/receipt', { projectId: a.projectId, itemId: backdated.id, qty: '10', unitPrice: '120', occurredAt: new Date().toISOString() }).expect(201);
    const firstRow = await ctx.owner.movement.findFirstOrThrow({ where: { itemId: backdated.id }, orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] });
    const backdatedAt = new Date(firstRow.occurredAt.getTime() - 60_000).toISOString();
    const backdatedStart = performance.now();
    await post('/movements/receipt', { projectId: a.projectId, itemId: backdated.id, qty: '10', unitPrice: '90', occurredAt: backdatedAt }).expect(201);
    log(`PERF back-dated priced receipt at row 1 of a 10,001-row ledger: ${ms(backdatedStart)} ms`);

    // (a) 200 sequential receipts/issues on the second item, each round trip timed.
    const times: number[] = [];
    for (let k = 0; k < SAVES; k++) {
      const t0 = performance.now();
      const res =
        k % 2 === 0
          ? await post('/movements/receipt', { projectId: a.projectId, itemId: small.id, qty: '10', unitPrice: '50', occurredAt: new Date().toISOString() })
          : await post('/movements/issue', { projectId: a.projectId, itemId: small.id, qty: '3', occurredAt: new Date().toISOString() });
      times.push(ms(t0));
      expect(res.status).toBe(201);
    }
    const sorted = [...times].sort((x, y) => x - y);
    const p95 = pct(sorted, 0.95);
    log(`PERF movement-save p50=${pct(sorted, 0.5)}ms p95=${p95}ms max=${sorted[sorted.length - 1]}ms (n=${SAVES})`);

    // Recorded only: saves onto the 10,001-row ledger itself, after the first one (each replays and writes back the whole ledger, D-012).
    const bigSaves: number[] = [];
    for (let k = 0; k < 3; k++) {
      const t1 = performance.now();
      await post('/movements/receipt', { projectId: a.projectId, itemId: big.id, qty: '10', unitPrice: '121', occurredAt: new Date().toISOString() }).expect(201);
      bigSaves.push(ms(t1));
    }
    log(`PERF movement-save onto the 10k-row ledger (recorded only): ${bigSaves.join(', ')}ms`);

    // (b) The card as the web asks for it: one project, no window, the default page (limit 50).
    const cardPath = `/items/${big.id}/card?projectId=${a.projectId}`;
    const runs: number[] = [];
    for (let k = 0; k < CARD_RUNS; k++) {
      const t0 = performance.now();
      const res = await get(cardPath);
      runs.push(ms(t0));
      expect(res.status).toBe(200);
      expect(res.body.rows).toHaveLength(50);
      expect(res.body.nextCursor).not.toBeNull();
    }
    const median = [...runs].sort((x, y) => x - y)[Math.floor(runs.length / 2)]!;
    log(`PERF item-card-10k=${median}ms (runs: ${runs.join(', ')}; default page of 50)`);

    // Recorded only: the card's biggest page, then a deep page.
    let t0 = performance.now();
    const wide = await get(`${cardPath}&limit=200`);
    log(`PERF item-card-10k limit=200: ${wide.status} in ${ms(t0)}ms`);
    t0 = performance.now();
    const deep = await get(`${cardPath}&cursor=${encodeURIComponent(wide.body.nextCursor)}`);
    log(`PERF item-card-10k second page: ${deep.status} in ${ms(t0)}ms`);

    // Recorded only: the PDF. 10,000 rows exceed the report cap (D-032), so a refusal is the expected answer.
    t0 = performance.now();
    const pdfAll = await get(`/items/${big.id}/card.pdf?projectId=${a.projectId}`);
    log(`PERF item-card-pdf full 10,001 rows: status ${pdfAll.status} ${pdfAll.body?.code ?? pdfAll.headers['content-type']} in ${ms(t0)}ms (refusal expected, D-032)`);
    // A window of about 3,000 to 4,300 rows (one row a minute): under the cap, so a real render.
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const from = day(new Date(Date.now() - 2 * 86_400_000)); // two whole days plus today: 2,880 to 4,320 rows
    const to = day(new Date());
    t0 = performance.now();
    const pdfWin = await get(`/items/${big.id}/card.pdf?projectId=${a.projectId}&from=${from}&to=${to}`);
    log(`PERF item-card-pdf window ${from}..${to}: status ${pdfWin.status} ${pdfWin.body?.code ?? pdfWin.headers['content-type']} in ${ms(t0)}ms`);

    // Recorded only (M24 Task 8, from Task 6's review): a return dated now that names the ledger's oldest issue. The card
    // folds no issue costs, so a request with no `to` reads its closing segment from that issue onward, about the
    // whole ledger, where it otherwise starts at the last checkpoint. The save is timed too (a write that replays from
    // the issue).
    const oldestIssue = await ctx.owner.movement.findFirstOrThrow({
      where: { itemId: big.id, type: 'ISSUE' },
      orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    t0 = performance.now();
    await post('/movements/return-from-site', {
      projectId: a.projectId,
      itemId: big.id,
      qty: '1',
      returnReason: 'EXCESS',
      sourceMovementId: oldestIssue.id,
      occurredAt: new Date().toISOString(),
    }).expect(201);
    log(`PERF return naming the oldest issue of the 10k-row ledger, saved in ${ms(t0)}ms`);
    const returnRuns: number[] = [];
    for (let k = 0; k < CARD_RUNS; k++) {
      t0 = performance.now();
      const res = await get(cardPath);
      returnRuns.push(ms(t0));
      expect(res.status).toBe(200);
      expect(res.body.rows).toHaveLength(50);
    }
    const returnMedian = [...returnRuns].sort((x, y) => x - y)[Math.floor(returnRuns.length / 2)]!;
    log(`PERF item-card-10k after a return naming the oldest issue=${returnMedian}ms (runs: ${returnRuns.join(', ')}; default page of 50)`);

    expect(p95).toBeLessThan(SAVE_P95_BUDGET_MS);
    expect(median).toBeLessThan(CARD_BUDGET_MS);
  }, 600_000);
});
