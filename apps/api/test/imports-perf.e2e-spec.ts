import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { addDays, bilingualHeader, dayInZone, EXAMPLE_MARKER, IMPORT_TEMPLATES, type ImportKindValue, type RoleValue } from '@raseed/shared';
import { ValuationService } from '../src/valuation/valuation.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant, type Tenant } from './helpers/tenants';

/**
 * D-043's budget, measured, not assumed (Task 4b). At pilot scale: a 2,100-row MOVEMENTS file over
 * 300 items and 60 days, into a project where 10 of the items already have 20 received transfers out
 * (so the recompute runs `propagate`, A6), previews in under 15 s and commits in under 60 s; 647 ITEMS
 * commit in under 20 s. The measured times are logged. On by default; `SKIP_PERF=1` skips it.
 */

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const TZ = 'Africa/Nairobi';
const UPLOAD_BUDGET_MS = 15_000;
const COMMIT_BUDGET_MS = 60_000;
const ITEMS_COMMIT_BUDGET_MS = 20_000;

const perf = process.env.SKIP_PERF === '1' ? describe.skip : describe;

async function workbook(kind: ImportKindValue, rows: unknown[][]): Promise<Buffer> {
  const columns = IMPORT_TEMPLATES[kind].columns;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('data');
  ws.addRow(columns.map((c) => bilingualHeader(c)));
  ws.addRow([EXAMPLE_MARKER, ...columns.slice(1).map((c) => c.example)]);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const serial = (day: string) => (Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86_400_000;
const dmy = (day: string) => `${+day.slice(8, 10)}/${+day.slice(5, 7)}/${day.slice(0, 4)}`;

/** Wraps an instance method to sum the time spent in it. */
function timeMethod<T extends object>(target: T, name: keyof T & string) {
  const stats = { calls: 0, ms: 0 };
  const original = (target[name] as (...args: unknown[]) => Promise<unknown>).bind(target);
  jest.spyOn(target, name as never).mockImplementation((async (...args: unknown[]) => {
    const t0 = performance.now();
    try {
      return await original(...args);
    } finally {
      stats.calls += 1;
      stats.ms += performance.now() - t0;
    }
  }) as never);
  return stats;
}

perf('imports: the performance budget (D-043)', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let a: Tenant;
  let sm: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());
  afterEach(() => jest.restoreAllMocks());

  const server = () => app.getHttpServer();
  const auth = (t: string) => ({ authorization: `Bearer ${t}` });
  const post = (path: string, body: Record<string, unknown>) => request(server()).post(path).set(auth(sm)).send(body);
  const upload = (file: Buffer, fields: Record<string, string>) => {
    let req = request(server()).post('/imports').set(auth(sm));
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    return req.attach('file', file, { filename: 'perf.xlsx', contentType: XLSX });
  };
  const commit = (id: string) => request(server()).post(`/imports/${id}/commit`).set(auth(sm)).send({});

  async function roleToken(t: Tenant, role: RoleValue) {
    const user = await ctx.owner.user.create({
      data: {
        companyId: t.companyId,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return forgeAccess(t.token, { sub: user.id, role, hpid: null, sv: 1, did: 'device-x' });
  }

  async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
    const t0 = performance.now();
    const out = await fn();
    return [out, Math.round(performance.now() - t0)];
  }

  beforeEach(async () => {
    await resetDb(ctx);
    a = await makeTenant(app, ctx, 'impperf-a');
    sm = await roleToken(a, 'STORES_MANAGER');
  });

  it('2,100 MOVEMENTS rows over 300 items and 60 days: preview under 15 s, commit under 60 s', async () => {
    const today = dayInZone(new Date(), TZ);
    const cat = await ctx.owner.category.create({ data: { companyId: a.companyId, nameEn: 'General' } });
    const codes = Array.from({ length: 300 }, (_, k) => `P-${String(k).padStart(3, '0')}`);
    await ctx.owner.item.createMany({ data: codes.map((code) => ({ companyId: a.companyId, code, nameEn: `Item ${code}`, categoryId: cat.id, unit: 'pc' })) });
    const items = await ctx.owner.item.findMany({ where: { companyId: a.companyId }, orderBy: { code: 'asc' } });
    const site2 = await ctx.owner.project.create({ data: { companyId: a.companyId, name: 'Site 2' } });

    // 10 items with history in the import's project: a receipt at 5, then two transfers out, received.
    // The file's receipts at 3 are dated before them, so the recompute revalues the transfers and propagates.
    const at = (days: number, hour = 9) => `${addDays(today, -days)}T${String(hour).padStart(2, '0')}:00:00.000Z`;
    for (const item of items.slice(0, 10)) {
      await post('/movements/receipt', { projectId: a.projectId, itemId: item.id, qty: '100', unitPrice: '5', occurredAt: at(40) }).expect(201);
      for (const days of [30, 20]) {
        const sent = await post('/transfers', { fromProjectId: a.projectId, toProjectId: site2.id, occurredAt: at(days), lines: [{ itemId: item.id, qty: '10' }] }).expect(201);
        const lines = (sent.body.lines as { id: string; sentQty: string }[]).map((l) => ({ lineId: l.id, receivedQty: l.sentQty }));
        await post(`/transfers/${sent.body.id}/receive`, { occurredAt: at(days, 12), lines }).expect(201);
      }
    }
    expect(await ctx.owner.transfer.count({ where: { companyId: a.companyId } })).toBe(20);
    const before = await ctx.owner.movement.count({ where: { companyId: a.companyId } });

    // Per item: a receipt of 100, then 6 issues of 1 to 2, over 60 days ending yesterday or earlier.
    // Mixed cells: day-first text and serial dates, number and text quantities.
    const rows: unknown[][] = [];
    items.forEach((item, k) => {
      const start = 60 - (k % 5);
      const day = (offset: number) => addDays(today, -(start - offset));
      rows.push([k % 2 ? dmy(day(0)) : serial(day(0)), 'RECEIPT', item.code, 100, 3, 'Supplier', `DN-${k}`]);
      for (let j = 1; j <= 6; j++) rows.push([j % 2 ? dmy(day(j * 9)) : serial(day(j * 9)), 'ISSUE', item.code, j % 3 ? 1 : '2']);
    });
    expect(rows).toHaveLength(2_100);
    const file = await workbook('MOVEMENTS', rows);

    const [up, uploadMs] = await timed(() => upload(file, { kind: 'MOVEMENTS', projectId: a.projectId }).expect(201));
    expect(up.body).toMatchObject({ status: 'VALIDATED', rowCount: 2_100, issues: [] });

    const valuation = app.get(ValuationService);
    const lock = timeMethod(valuation, 'lockLedgers');
    const balanceReads = timeMethod(valuation, 'availableQty');
    const [done, commitMs] = await timed(() => commit(up.body.id).expect(200));
    expect(done.body).toMatchObject({ status: 'COMMITTED', summary: { movements: 2_100, pricePending: 0 } });

    expect((await ctx.owner.movement.count({ where: { companyId: a.companyId } })) - before).toBe(2_100);
    expect(await ctx.owner.auditLog.count({ where: { companyId: a.companyId, action: 'IMPORT_COMMITTED' } })).toBe(1);
    // The transfers were revalued at the file's earlier price and propagated to the receiving site.
    const received = await ctx.owner.itemBalance.findFirstOrThrow({ where: { companyId: a.companyId, projectId: site2.id, itemId: items[0]!.id } });
    expect(received.qty.toString()).toBe('20');
    // Sent at 5 before the import; now at the blend of the file's 3 and the stored 5.
    expect(Number(received.avgCost)).toBeGreaterThan(3);
    expect(Number(received.avgCost)).toBeLessThan(5);

    // eslint-disable-next-line no-console -- the measured times are this spec's output (D-043)
    console.log(
      `[perf] MOVEMENTS 2,100 rows / 300 items: upload ${uploadMs} ms (budget ${UPLOAD_BUDGET_MS}), commit ${commitMs} ms (budget ${COMMIT_BUDGET_MS}); ` +
        `lockLedgers ${Math.round(lock.ms)} ms in ${lock.calls} call(s), of which ${balanceReads.calls} balance reads took ${Math.round(balanceReads.ms)} ms`,
    );
    expect(uploadMs).toBeLessThan(UPLOAD_BUDGET_MS);
    expect(commitMs).toBeLessThan(COMMIT_BUDGET_MS);
  }, 300_000);

  it('647 ITEMS commit in under 20 s', async () => {
    const categories = ['Cement', 'Tiles', 'Paint', 'Steel', 'Timber', 'Plumbing', 'Electrical', 'أدوات'];
    const rows = Array.from({ length: 647 }, (_, k) => [
      `IT-${String(k).padStart(4, '0')}`,
      k % 3 ? `Item ${k}` : null,
      k % 3 ? null : `صنف ${k}`,
      categories[k % categories.length],
      k % 2 ? 'pc' : 'bag',
      k % 4 ? String(k % 50) : null,
      k % 5 ? 'no' : 'نعم',
    ]);
    const up = await upload(await workbook('ITEMS', rows), { kind: 'ITEMS' }).expect(201);
    expect(up.body).toMatchObject({ status: 'VALIDATED', rowCount: 647 });
    const [done, commitMs] = await timed(() => commit(up.body.id).expect(200));
    expect(done.body).toMatchObject({ status: 'COMMITTED', summary: { items: 647, categories: categories.length } });
    expect(await ctx.owner.item.count({ where: { companyId: a.companyId } })).toBe(647);
    // eslint-disable-next-line no-console -- the measured times are this spec's output (D-043)
    console.log(`[perf] ITEMS 647 rows: commit ${commitMs} ms (budget ${ITEMS_COMMIT_BUDGET_MS})`);
    expect(commitMs).toBeLessThan(ITEMS_COMMIT_BUDGET_MS);
  }, 120_000);
});
