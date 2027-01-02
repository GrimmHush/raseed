import ExcelJS from 'exceljs';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { UNIT_COST_DP, dayInZone, dec, formatMoney, type RoleValue } from '@raseed/shared';
import { AuditService } from '../src/audit/audit.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { BrowserLauncher, BrowserPool } from '../src/reports/pdf/browser-pool';
import { FONT_STACK, fontFaceCss } from '../src/reports/pdf/fonts';
import { ReportLimits } from '../src/reports/report-limits';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { readPdfText } from './helpers/pdf-text';
import { forgeAccess, makeTenant } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const EASTERN_DIGITS = new RegExp('[\u0660-\u0669\u06F0-\u06F9]');
const HOUR = 3_600_000;

interface Column {
  key: string;
  label: string;
  kind: string;
}
type Row = Record<string, string | null>;
interface Result {
  id: string;
  title: string;
  locale: string;
  generatedAt: string;
  filters: Record<string, string | null>;
  columns: Column[];
  rows: Row[];
  totals?: Record<string, string>;
  provisional: boolean;
  sections?: { key: string; label: string }[];
  notes?: string[];
}

/** The report engine and its first four reports (D-030, D-031, D-032). */
describe('reports', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectA: string;
  let projectB: string;
  let founder: { id: string; token: string };
  let sm: { id: string; token: string };
  let skA: { id: string; token: string };
  let accA: { id: string; token: string };
  let tiles: string;
  let cement: string;
  let tile: string;
  let cem: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());
  afterEach(() => jest.restoreAllMocks());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t: string) => http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const get = (path: string, t: string) => http().get(path).set('authorization', `Bearer ${t}`);
  const report = async (id: string, query: Record<string, string>, t: string): Promise<Result> =>
    (await get(`/reports/${id}?${new URLSearchParams(query).toString()}`, t).expect(200)).body as Result;

  async function newUser(role: RoleValue, homeProjectId: string | null) {
    const user = await ctx.owner.user.create({
      data: {
        companyId,
        homeProjectId,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
        passwordHash: 'not-a-real-hash',
        locale: 'en',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return {
      id: user.id,
      token: forgeAccess(founder.token, {
        sub: user.id,
        role,
        hpid: homeProjectId,
        sv: 1,
        did: 'device-x',
      }),
    };
  }

  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const newItem = async (body: Record<string, unknown>) =>
    (await post('/catalog/items', { unit: 'pcs', ...body }, sm.token).expect(201)).body.id as string;
  const receipt = (body: Record<string, unknown>) =>
    post(
      '/movements/receipt',
      {
        projectId: projectA,
        qty: '100',
        unitPrice: '10',
        occurredAt: ago(10 * HOUR),
        ...body,
      },
      sm.token,
    ).expect(201);
  const issue = async (body: Record<string, unknown>) =>
    (await post('/movements/issue', { projectId: projectA, qty: '1', occurredAt: ago(2 * HOUR), ...body }, sm.token).expect(201)).body
      .id as string;
  const returnFromSite = (body: Record<string, unknown>) =>
    post(
      '/movements/return-from-site',
      {
        projectId: projectA,
        occurredAt: ago(HOUR),
        returnReason: 'EXCESS',
        ...body,
      },
      sm.token,
    ).expect(201);
  const byCode = (rows: Row[], code: string) => rows.filter((r) => r.code === code && r.rowKind !== 'SUBTOTAL');
  const one = (rows: Row[], code: string) => {
    const found = byCode(rows, code);
    expect(found).toHaveLength(1);
    return found[0]!;
  };

  beforeEach(async () => {
    await resetDb(ctx);
    const email = 'founder@example.com';
    const signup = await http()
      .post('/auth/signup')
      .send({
        companyName: 'Company',
        name: 'Founder',
        email,
        password: PASSWORD,
        locale: 'en',
      })
      .expect(201);
    companyId = signup.body.company.id;
    const login = await http()
      .post('/auth/login')
      .send({
        identifier: email,
        password: PASSWORD,
        deviceId: 'device-founder',
      })
      .expect(200);
    founder = { id: signup.body.user.id, token: login.body.accessToken };

    projectA = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;
    projectB = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
    sm = await newUser('STORES_MANAGER', projectA);
    skA = await newUser('STOREKEEPER', projectA);
    accA = await newUser('ACCOUNTANT', projectA);

    tiles = (await post('/catalog/categories', { nameEn: 'Tiles', nameAr: 'بلاط' }, sm.token).expect(201)).body.id;
    cement = (await post('/catalog/categories', { nameEn: 'Cement', nameAr: 'أسمنت' }, sm.token).expect(201)).body.id;
    tile = await newItem({
      code: 'TIL-01',
      nameEn: 'Floor tile',
      nameAr: 'بلاط أرضي',
      categoryId: tiles,
      minQty: '50',
    });
    cem = await newItem({
      code: 'CEM-01',
      nameEn: 'Cement bag',
      nameAr: 'كيس أسمنت',
      categoryId: cement,
      unit: 'bag',
    });
  });

  /** A: tile 100 @10 then 60 issued (40 left, at/below min 50); cement 10 @500, 2 dispatched to B. B: tile 20 @16. */
  async function stockFixture() {
    await receipt({ itemId: tile });
    await receipt({ itemId: cem, qty: '10', unitPrice: '500' });
    await post(
      '/movements/receipt',
      {
        projectId: projectB,
        itemId: tile,
        qty: '20',
        unitPrice: '16',
        occurredAt: ago(10 * HOUR),
      },
      sm.token,
    ).expect(201);
    await issue({ itemId: tile, qty: '60' });
    await post(
      '/transfers',
      {
        fromProjectId: projectA,
        toProjectId: projectB,
        occurredAt: ago(HOUR),
        lines: [{ itemId: cem, qty: '2' }],
      },
      sm.token,
    ).expect(201);
  }

  const balanceOf = (projectId: string, itemId: string) =>
    ctx.owner.itemBalance.findUniqueOrThrow({
      where: { projectId_itemId: { projectId, itemId } },
    });

  describe('stock on hand', () => {
    it('per project: the item balances row for row, the effective minimum and the below-min flag', async () => {
      await stockFixture();
      const r = await report('STOCK_ON_HAND', { projectId: projectA }, sm.token);
      expect(r.id).toBe('STOCK_ON_HAND');
      expect(r.locale).toBe('en');
      expect(r.title).toBe('Stock on hand');
      expect(r.filters).toMatchObject({
        projectId: projectA,
        projectName: 'Site A',
      });
      expect(r.columns.map((c) => c.key)).toEqual(['code', 'name', 'unit', 'qty', 'avgCost', 'value', 'minQty', 'belowMin']);
      expect(r.columns.find((c) => c.key === 'value')).toEqual({
        key: 'value',
        label: 'Value',
        kind: 'money',
      });
      // Fixed sort: item code.
      expect(r.rows.map((x) => x.code)).toEqual(['CEM-01', 'TIL-01']);

      for (const itemId of [tile, cem]) {
        const b = await balanceOf(projectA, itemId);
        const row = r.rows.find((x) => x.itemId === itemId)!;
        expect(row).toMatchObject({
          qty: b.qty.toString(),
          avgCost: b.avgCost.toString(),
          value: b.value.toString(),
        });
      }
      const t = one(r.rows, 'TIL-01');
      expect(t).toMatchObject({
        qty: '40',
        value: '400',
        minQty: '50',
        belowMin: 'Below minimum',
        name: 'Floor tile',
      });
      const c = one(r.rows, 'CEM-01');
      expect(c).toMatchObject({
        qty: '8',
        minQty: null,
        belowMin: null,
        unit: 'bag',
      });
      expect(r.totals).toEqual({
        value: dec(t.value!).plus(c.value!).toString(),
      });
      expect(r.provisional).toBe(false);

      // M29 (D-210): the item list's read is the same rows, the item and its quantity only; the storekeeper's own project.
      const quantities = await get(`/reports/STOCK_ON_HAND?only=quantities&projectId=${projectA}`, skA.token).expect(200);
      expect(quantities.body.rows).toEqual(r.rows.map((x) => ({ itemId: x.itemId, qty: x.qty })));
      expect(quantities.body.columns).toEqual([]);
      expect(quantities.body.totals).toBeUndefined();
    });

    it('consolidated: summed qty and value, avg = value / qty, plus the quantity in transit', async () => {
      await stockFixture();
      const r = await report('STOCK_ON_HAND', {}, founder.token);
      expect(r.filters).toMatchObject({ projectId: null, projectName: null });
      expect(r.columns.map((c) => c.key)).toEqual(['code', 'name', 'unit', 'qty', 'avgCost', 'value', 'inTransitQty']);

      const [ta, tb, ca] = await Promise.all([balanceOf(projectA, tile), balanceOf(projectB, tile), balanceOf(projectA, cem)]);
      const qty = dec(ta.qty.toString()).plus(tb.qty.toString());
      const value = dec(ta.value.toString()).plus(tb.value.toString());
      expect(one(r.rows, 'TIL-01')).toMatchObject({
        qty: qty.toString(),
        value: value.toString(),
        avgCost: value.dividedBy(qty).toDecimalPlaces(UNIT_COST_DP).toString(),
        inTransitQty: '0',
      });
      expect(qty.toString()).toBe('60');
      expect(value.toString()).toBe('720');
      expect(one(r.rows, 'CEM-01')).toMatchObject({
        qty: ca.qty.toString(),
        value: ca.value.toString(),
        avgCost: ca.avgCost.toString(),
        inTransitQty: '2',
      });
      expect(r.totals).toEqual({
        value: value.plus(ca.value.toString()).toString(),
      });
    });

    it('is provisional while a receipt in scope is price-pending', async () => {
      await stockFixture();
      await post('/movements/receipt', { projectId: projectB, itemId: cem, qty: '1', occurredAt: ago(HOUR) }, sm.token).expect(201);
      expect((await report('STOCK_ON_HAND', { projectId: projectA }, sm.token)).provisional).toBe(false);
      expect((await report('STOCK_ON_HAND', { projectId: projectB }, sm.token)).provisional).toBe(true);
      expect((await report('STOCK_ON_HAND', {}, sm.token)).provisional).toBe(true);
    });
  });

  describe('stock valuation', () => {
    it('groups by category: subtotals sum to the grand total, provisional when a receipt is price-pending', async () => {
      await stockFixture();
      const sand = await newItem({
        code: 'SND-01',
        nameEn: 'Sand',
        categoryId: cement,
        unit: 'm3',
      });
      await receipt({ itemId: sand, qty: '5', unitPrice: '30' });

      const before = await report('STOCK_VALUATION', { projectId: projectA }, accA.token);
      expect(before.provisional).toBe(false);
      expect(before.columns.map((c) => c.key)).toEqual(['category', 'code', 'name', 'unit', 'qty', 'avgCost', 'value']);
      // Categories in name order, each one's items by code, then its subtotal row.
      expect(before.rows.map((x) => [x.rowKind, x.category, x.code])).toEqual([
        ['ITEM', 'Cement', 'CEM-01'],
        ['ITEM', 'Cement', 'SND-01'],
        ['SUBTOTAL', 'Cement', null],
        ['ITEM', 'Tiles', 'TIL-01'],
        ['SUBTOTAL', 'Tiles', null],
      ]);
      const subtotals = before.rows.filter((x) => x.rowKind === 'SUBTOTAL');
      expect(subtotals.map((x) => x.value)).toEqual(['4150', '400']);
      expect(subtotals[0]!.name).toBe('Subtotal');
      const grand = subtotals.reduce((s, x) => s.plus(x.value!), dec(0));
      expect(before.totals).toEqual({ value: grand.toString() });
      const items = before.rows.filter((x) => x.rowKind === 'ITEM').reduce((s, x) => s.plus(x.value!), dec(0));
      expect(items.toString()).toBe(grand.toString());
      // C5 (D-118): the note explaining a cents difference from the movements' values.
      expect(before.notes).toEqual([
        "Each value is rounded to two decimal places on its own, so a stock value can differ by a few hundredths from the sum of its movements' values.",
      ]);

      // A receipt without a price makes the figures provisional (D-032).
      await post('/movements/receipt', { projectId: projectA, itemId: sand, qty: '1', occurredAt: ago(HOUR) }, skA.token).expect(201);
      expect((await report('STOCK_VALUATION', { projectId: projectA }, accA.token)).provisional).toBe(true);
      expect((await report('STOCK_VALUATION', { projectId: projectB }, sm.token)).provisional).toBe(false);
    });

    it('stock with no price yet has a blank value and a note, never 0.00 (D-222)', async () => {
      await stockFixture();
      const sand = await newItem({ code: 'SND-01', nameEn: 'Sand', categoryId: cement, unit: 'm3' });
      await post('/movements/receipt', { projectId: projectA, itemId: sand, qty: '5', occurredAt: ago(HOUR) }, skA.token).expect(201);
      const note = 'A blank value means no price has been entered yet for that stock.';
      for (const id of ['STOCK_VALUATION', 'STOCK_ON_HAND'] as const) {
        for (const params of [{ projectId: projectA }, {}] as Record<string, string>[]) {
          const r = await report(id, params, sm.token);
          expect(one(r.rows, 'SND-01')).toMatchObject({ qty: '5', avgCost: null, value: null });
          expect(one(r.rows, 'CEM-01').value).not.toBeNull();
          expect(r.notes).toContain(note);
        }
      }
      // A transfer takes the missing cost along: the receiving project's stock is as unpriced as the sender's.
      await ctx.owner.itemBalance.create({ data: { companyId, projectId: projectB, itemId: sand, qty: 2, avgCost: 0, value: 0 } });
      expect(one((await report('STOCK_ON_HAND', { projectId: projectB }, sm.token)).rows, 'SND-01')).toMatchObject({ qty: '2', avgCost: null, value: null });
    });
  });

  describe('fast/slow movers', () => {
    it('ranks by live issue count over the period; the slow end includes stocked items with zero issues', async () => {
      const sand = await newItem({
        code: 'SND-01',
        nameEn: 'Sand',
        categoryId: cement,
      });
      const gravel = await newItem({
        code: 'GRV-01',
        nameEn: 'Gravel',
        categoryId: cement,
      });
      await receipt({ itemId: tile, occurredAt: '2026-11-01T08:00:00Z' });
      await receipt({ itemId: cem, occurredAt: '2026-11-01T08:00:00Z' });
      await receipt({
        itemId: sand,
        qty: '7',
        occurredAt: '2026-11-01T08:00:00Z',
      });
      void gravel; // no stock, no issues: absent

      await issue({
        itemId: tile,
        qty: '2',
        occurredAt: '2026-11-10T08:00:00Z',
      });
      await issue({
        itemId: tile,
        qty: '3',
        occurredAt: '2026-11-11T08:00:00Z',
      });
      await issue({
        itemId: tile,
        qty: '4',
        occurredAt: '2026-11-12T08:00:00Z',
      });
      await issue({
        itemId: cem,
        qty: '20',
        occurredAt: '2026-11-12T08:00:00Z',
      });
      // Outside the period, and a voided issue inside it: neither counts.
      await issue({
        itemId: cem,
        qty: '1',
        occurredAt: '2026-11-05T08:00:00Z',
      });
      const voided = await issue({
        itemId: cem,
        qty: '1',
        occurredAt: '2026-11-12T09:00:00Z',
      });
      await post(`/movements/${voided}/void`, { reason: 'entered twice' }, sm.token).expect(201);

      const r = await report('MOVERS', { projectId: projectA, from: '2026-11-08', to: '2026-11-15' }, sm.token);
      expect(r.columns.map((c) => c.key)).toEqual(['rank', 'code', 'name', 'unit', 'issues', 'issuedQty', 'issuedValue', 'stockQty']);
      expect(r.filters).toMatchObject({ from: '2026-11-08', to: '2026-11-15' });
      expect(r.rows.map((x) => [x.rank, x.code, x.issues, x.issuedQty, x.issuedValue, x.section])).toEqual([
        ['1', 'TIL-01', '3', '9', '90', 'FAST'],
        ['2', 'CEM-01', '1', '20', '200', 'SLOW'],
        ['3', 'SND-01', '0', '0', '0', 'SLOW'],
      ]);
      expect(one(r.rows, 'SND-01').stockQty).toBe('7');
      expect(r.sections).toEqual([
        { key: 'FAST', label: 'Fast movers' },
        { key: 'SLOW', label: 'Slow movers' },
      ]);
    });

    it('requires a period', async () => {
      const res = await get(`/reports/MOVERS?projectId=${projectA}`, sm.token).expect(422);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('consumption by project/block/element', () => {
    it('nets returns against issues; a sourced return takes its issue tags, an unsourced one none (D-026)', async () => {
      await receipt({ itemId: tile });
      const slab = await issue({
        itemId: tile,
        qty: '10',
        block: 'B1',
        element: 'Slab',
      });
      await issue({ itemId: tile, qty: '5', block: 'B2' });
      await returnFromSite({ itemId: tile, qty: '3', sourceMovementId: slab });
      await returnFromSite({ itemId: tile, qty: '2' });
      // Another project's issue stays out of A's report.
      await post(
        '/movements/receipt',
        {
          projectId: projectB,
          itemId: tile,
          qty: '9',
          unitPrice: '10',
          occurredAt: ago(10 * HOUR),
        },
        sm.token,
      ).expect(201);
      await post(
        '/movements/issue',
        {
          projectId: projectB,
          itemId: tile,
          qty: '9',
          block: 'B1',
          occurredAt: ago(HOUR),
        },
        sm.token,
      ).expect(201);

      // A second item on B1/Slab, so that grain's subtotal adds two items' values: 2 bags at 500.
      await receipt({ itemId: cem, qty: '10', unitPrice: '500' });
      await issue({ itemId: cem, qty: '2', block: 'B1', element: 'Slab' });

      const period = {
        from: '2026-01-01',
        to: dayInZone(new Date(), 'Africa/Nairobi'),
      };
      const r = await report('CONSUMPTION', { projectId: projectA, ...period }, sm.token);
      expect(r.columns.map((c) => c.key)).toEqual([
        'project',
        'block',
        'element',
        'code',
        'name',
        'unit',
        'issuedQty',
        'returnedQty',
        'netQty',
        'issuedValue',
        'returnedValue',
        'netValue',
      ]);
      expect(r.rows.map((x) => [x.rowKind, x.project, x.block, x.element, x.code, x.issuedQty, x.returnedQty, x.netQty, x.netValue])).toEqual([
        ['ITEM', 'Site A', null, null, 'TIL-01', '0', '2', '-2', '-20'],
        ['SUBTOTAL', 'Site A', null, null, null, null, null, null, '-20'],
        ['ITEM', 'Site A', 'B1', 'Slab', 'CEM-01', '2', '0', '2', '1000'],
        ['ITEM', 'Site A', 'B1', 'Slab', 'TIL-01', '10', '3', '7', '70'],
        ['SUBTOTAL', 'Site A', 'B1', 'Slab', null, null, null, null, '1070'],
        ['ITEM', 'Site A', 'B2', null, 'TIL-01', '5', '0', '5', '50'],
        ['SUBTOTAL', 'Site A', 'B2', null, null, null, null, null, '50'],
      ]);
      // B1/Slab by hand: tile 10 issued at 10 less 3 returned at the issue's cost, plus 2 bags at 500.
      const slabSub = r.rows.find((x) => x.rowKind === 'SUBTOTAL' && x.block === 'B1')!;
      expect(slabSub).toMatchObject({ issuedValue: '1100', returnedValue: '30', netValue: '1070', name: 'Subtotal' });
      expect(r.totals).toEqual({
        issuedValue: '1150',
        returnedValue: '50',
        netValue: '1100',
      });
      const subtotals = r.rows.filter((x) => x.rowKind === 'SUBTOTAL');
      for (const k of ['issuedValue', 'returnedValue', 'netValue'] as const) {
        expect(subtotals.reduce((s, x) => s.plus(x[k]!), dec(0)).toString()).toBe(r.totals![k]);
      }

      const all = await report('CONSUMPTION', period, founder.token);
      expect(all.rows.map((x) => [x.rowKind, x.project, x.block, x.code, x.netQty, x.netValue])).toEqual([
        ['ITEM', 'Site A', null, 'TIL-01', '-2', '-20'],
        ['SUBTOTAL', 'Site A', null, null, null, '-20'],
        ['ITEM', 'Site A', 'B1', 'CEM-01', '2', '1000'],
        ['ITEM', 'Site A', 'B1', 'TIL-01', '7', '70'],
        ['SUBTOTAL', 'Site A', 'B1', null, null, '1070'],
        ['ITEM', 'Site A', 'B2', 'TIL-01', '5', '50'],
        ['SUBTOTAL', 'Site A', 'B2', null, null, '50'],
        ['ITEM', 'Site B', 'B1', 'TIL-01', '9', '90'],
        ['SUBTOTAL', 'Site B', 'B1', null, null, '90'],
      ]);
    });
  });

  // Review Focus 4: 22:30Z on the 18th is 01:30 on the 19th in Nairobi (the company default zone).
  it('counts a movement by its company-zone day (Nairobi)', async () => {
    await receipt({ itemId: tile, occurredAt: '2026-11-10T08:00:00Z' });
    const id = await issue({
      itemId: tile,
      qty: '4',
      occurredAt: '2026-11-18T22:30:00Z',
    });
    await returnFromSite({
      itemId: tile,
      qty: '1',
      sourceMovementId: id,
      occurredAt: '2026-11-18T22:45:00Z',
    });

    const on19 = { projectId: projectA, from: '2026-11-19', to: '2026-11-19' };
    const on18 = { projectId: projectA, from: '2026-11-18', to: '2026-11-18' };
    expect(one((await report('MOVERS', on19, sm.token)).rows, 'TIL-01')).toMatchObject({ issues: '1', issuedQty: '4' });
    expect(one((await report('MOVERS', on18, sm.token)).rows, 'TIL-01')).toMatchObject({ issues: '0', issuedQty: '0' });
    expect((await report('CONSUMPTION', on19, sm.token)).rows.filter((x) => x.rowKind === 'ITEM').map((x) => x.netQty)).toEqual(['3']);
    expect((await report('CONSUMPTION', on18, sm.token)).rows).toEqual([]);
  });

  const day = (ms: number) => dayInZone(new Date(Date.now() - ms), 'Africa/Nairobi');
  const wide = () => ({ from: day(30 * 24 * HOUR), to: day(-24 * HOUR) });

  /**
   * T-14e (audit-14, D-131): every figure below is read from GET /items/:id/card for the same scope and compared with
   * the report's, so a report that drifts from the ledger fails here. Two items, two projects, a received transfer, a
   * voided issue and a return from site.
   */
  describe('reports reconcile with the item card', () => {
    interface CardBody {
      rows: { type: string; voided: boolean; inBalance: boolean; qty: string; totalValue: string | null }[];
      balance: { qty: string; avgCost: string; value: string };
      nextCursor: string | null;
    }
    const sumOf = (values: (string | null | undefined)[]) => values.reduce((s, v) => s.plus(dec(v ?? 0)), dec(0)).toString();

    it('stock on hand, valuation, movers, purchases and consumption equal the item card for two items in two projects, one with a transfer and a void', async () => {
      await stockFixture();
      // The transfer A -> B (2 bags) arrives whole; B issues one of them.
      const transferId = ((await get('/transfers', sm.token).expect(200)).body.items as { id: string }[])[0]!.id;
      const detail = (await get(`/transfers/${transferId}`, sm.token).expect(200)).body;
      await post(`/transfers/${transferId}/receive`, { occurredAt: ago(50 * 60_000), lines: [{ lineId: detail.lines[0].id, receivedQty: '2' }] }, sm.token).expect(201);
      await issue({ projectId: projectB, itemId: cem, qty: '1', occurredAt: ago(40 * 60_000) });
      // A tile issue in A entered twice and voided; another tile issue in B; a sourced return to A's store.
      const twice = await issue({ itemId: tile, qty: '5', occurredAt: ago(3 * HOUR) });
      await post(`/movements/${twice}/void`, { reason: 'entered twice' }, sm.token).expect(201);
      const inB = await issue({ projectId: projectB, itemId: tile, qty: '4', occurredAt: ago(90 * 60_000) });
      await returnFromSite({ projectId: projectB, itemId: tile, qty: '1', sourceMovementId: inB, occurredAt: ago(30 * 60_000) });

      const period = wide();
      const scopes: (string | null)[] = [projectA, projectB, null];
      for (const scope of scopes) {
        const q: Record<string, string> = scope ? { projectId: scope } : {};
        const [soh, valuation, movers, consumption, purchases] = await Promise.all([
          report('STOCK_ON_HAND', q, sm.token),
          report('STOCK_VALUATION', q, sm.token),
          report('MOVERS', { ...q, ...period }, sm.token),
          report('CONSUMPTION', { ...q, ...period }, sm.token),
          report('PURCHASES', { ...q, ...period }, sm.token),
        ]);
        for (const [itemId, code] of [[tile, 'TIL-01'], [cem, 'CEM-01']] as const) {
          // The card over the same 30-day window as movers and consumption (T16 minor), so its rows are what they summed.
          const cardRes = (await get(`/items/${itemId}/card?${new URLSearchParams({ ...q, ...period }).toString()}`, sm.token).expect(200)).body as CardBody;
          expect(cardRes.nextCursor).toBeNull();
          const where = `${code} in ${scope ?? 'every project'}`;
          const live = (type: string) => cardRes.rows.filter((r) => r.type === type && !r.voided && r.inBalance);

          // Stock on hand and valuation: the card's closing balance.
          const sohRow = byCode(soh.rows, code)[0];
          expect({ where, qty: sohRow?.qty, value: sohRow?.value }).toEqual({ where, qty: cardRes.balance.qty, value: cardRes.balance.value });
          expect({ where, avgCost: sohRow?.avgCost }).toEqual({ where, avgCost: cardRes.balance.avgCost });
          expect({ where, value: one(valuation.rows, code).value }).toEqual({ where, value: cardRes.balance.value });

          // Movers: the card's live issues, counted and summed (the voided one is in neither).
          const issues = live('ISSUE');
          const mover = byCode(movers.rows, code)[0];
          expect({ where, issues: mover?.issues ?? '0', qty: dec(mover?.issuedQty ?? 0).toString(), value: dec(mover?.issuedValue ?? 0).toString() }).toEqual({
            where,
            issues: String(issues.length),
            qty: sumOf(issues.map((r) => r.qty)),
            value: sumOf(issues.map((r) => r.totalValue)),
          });

          // Purchases (D-242): the card's live receipts; a transfer in is not one.
          const receipts = live('RECEIPT');
          const bought = byCode(purchases.rows, code);
          expect({ where, n: sumOf(bought.map((l) => l.receipts)), qty: sumOf(bought.map((l) => l.qty)), value: sumOf(bought.map((l) => l.value)) }).toEqual({
            where,
            n: String(receipts.length),
            qty: sumOf(receipts.map((r) => r.qty)),
            value: sumOf(receipts.map((r) => r.totalValue)),
          });

          // Consumption: the card's live issues less its live returns from site, over every block and element.
          const returns = live('RETURN_FROM_SITE');
          const lines = byCode(consumption.rows, code);
          expect({ where, qty: sumOf(lines.map((l) => l.netQty)), value: sumOf(lines.map((l) => l.netValue)) }).toEqual({
            where,
            qty: dec(sumOf(issues.map((r) => r.qty))).minus(dec(sumOf(returns.map((r) => r.qty)))).toString(),
            value: dec(sumOf(issues.map((r) => r.totalValue))).minus(dec(sumOf(returns.map((r) => r.totalValue)))).toString(),
          });
        }
      }
      // The fixture exercised what it names: a void on the card, a transfer at both ends, a return.
      const tileA = (await get(`/items/${tile}/card?projectId=${projectA}`, sm.token).expect(200)).body as CardBody;
      expect(tileA.rows.some((r) => r.type === 'ISSUE' && r.voided)).toBe(true);
      const cemB = (await get(`/items/${cem}/card?projectId=${projectB}`, sm.token).expect(200)).body as CardBody;
      expect(cemB.rows.map((r) => r.type)).toEqual(expect.arrayContaining(['TRANSFER_IN', 'ISSUE']));
    });
  });

  describe('plan vs actual', () => {
    it('is /plans/vs-actual row for row, per project, in one fixed order', async () => {
      await stockFixture();
      await post('/plans', { projectId: projectA, itemId: tile, plannedQty: '50', block: 'B1' }, sm.token).expect(201);
      await post('/plans', { projectId: projectA, itemId: cem, plannedQty: '4' }, sm.token).expect(201);
      await post('/plans', { projectId: projectB, itemId: tile, plannedQty: '10' }, sm.token).expect(201);
      await issue({ itemId: cem, qty: '5' });
      await issue({ itemId: tile, qty: '10', block: 'B1' });
      await returnFromSite({ itemId: tile, qty: '2' });

      const r = await report('PLAN_VS_ACTUAL', { projectId: projectA }, sm.token);
      const direct = (await get(`/plans/vs-actual?projectId=${projectA}`, sm.token).expect(200)).body.rows as { planLineId: string; item: { code: string }; block: string | null; element: string | null; planned: string; issued: string; returned: string; actual: string; remaining: string; pctUsed: string; overrun: boolean }[];
      expect(r.title).toBe('Plan vs actual');
      expect(r.notes).toEqual(['Plan vs actual is cumulative to date; it does not depend on a period.']);
      // A period the caller sent is not part of a report that has none (ruling M3b-R3).
      const sent = await report('PLAN_VS_ACTUAL', { projectId: projectA, ...wide() }, sm.token);
      expect(sent.filters).toMatchObject({ from: null, to: null });
      expect((await report('STOCK_ON_HAND', { projectId: projectA, ...wide() }, sm.token)).filters).toMatchObject({ from: null, to: null });
      expect((await report('STOCK_VALUATION', { projectId: projectA, ...wide() }, sm.token)).filters).toMatchObject({ from: null, to: null });
      expect((await report('RETURNS', { projectId: projectA, ...wide() }, sm.token)).filters.from).toBe(wide().from);
      expect(r.rows).toHaveLength(direct.length);
      expect(r.rows.length).toBe(2);
      for (const d of direct) {
        const row = r.rows.find((x) => x.planLineId === d.planLineId)!;
        expect(row).toMatchObject({
          code: d.item.code,
          block: d.block,
          element: d.element,
          planned: d.planned,
          issued: d.issued,
          returned: d.returned,
          actual: d.actual,
          remaining: d.remaining,
          pctUsed: d.pctUsed,
          overrun: d.overrun ? 'Over plan' : null,
        });
      }
      expect(r.rows.map((x) => x.code)).toEqual(['CEM-01', 'TIL-01']);
      expect(r.columns.map((c) => c.key)).toEqual([
        'project', 'block', 'element', 'code', 'name', 'unit', 'planned', 'issued', 'returned', 'actual', 'remaining', 'pctUsed', 'overrun',
      ]);
      expect(r.columns.find((c) => c.key === 'pctUsed')!.kind).toBe('percent');

      const all = await report('PLAN_VS_ACTUAL', {}, founder.token);
      expect(all.rows.map((x) => x.project)).toEqual(['Site A', 'Site A', 'Site B']);
      await get('/reports/PLAN_VS_ACTUAL', skA.token).expect(403);
      await report('PLAN_VS_ACTUAL', { projectId: projectA }, skA.token);
      await get(`/reports/PLAN_VS_ACTUAL?projectId=${projectB}`, skA.token).expect(403);
    });
  });

  describe('transfers', () => {
    it('short qty and value equal the transfer detail; scoped roles see own (from or to); statuses are labelled', async () => {
      await stockFixture();
      const list = (await get('/transfers', sm.token).expect(200)).body.items as { id: string }[];
      const id = list[0]!.id;
      const detail = (await get(`/transfers/${id}`, sm.token).expect(200)).body;
      await post(
        `/transfers/${id}/receive`,
        { occurredAt: ago(30 * 60 * 1000), lines: [{ lineId: detail.lines[0].id, receivedQty: '1' }] },
        sm.token,
      ).expect(201);
      const after = (await get(`/transfers/${id}`, sm.token).expect(200)).body;
      expect(after.discrepancyValue).toBe('500');

      const r = await report('TRANSFERS', wide(), sm.token);
      // One line row and one value-only subtotal row for the transfer; quantities never add across units.
      expect(r.rows).toHaveLength(2);
      expect(r.rows[0]).toMatchObject({
        rowKind: 'ITEM',
        transferId: id,
        from: 'Site A',
        to: 'Site B',
        status: 'Partially received',
        code: 'CEM-01',
        name: 'Cement bag',
        unit: 'bag',
        sentQty: '2',
        receivedQty: '1',
        shortQty: '1',
        shortValue: after.lines[0].shortValue,
      });
      expect(after.lines[0].shortQty).toBe('1');
      expect(r.rows[1]).toMatchObject({
        rowKind: 'SUBTOTAL',
        transferId: id,
        code: null,
        unit: null,
        sentQty: null,
        receivedQty: null,
        shortQty: null,
        shortValue: after.discrepancyValue,
      });
      expect(r.totals).toEqual({ shortValue: '500' });
      expect(r.columns.map((c) => c.key)).toEqual([
        'ref', 'date', 'status', 'from', 'to', 'code', 'name', 'unit', 'sentQty', 'receivedQty', 'shortQty', 'shortValue',
      ]);

      // Own (from or to); the consolidated view is refused.
      expect((await report('TRANSFERS', { projectId: projectA, ...wide() }, skA.token)).rows).toHaveLength(2);
      await get(`/reports/TRANSFERS?${new URLSearchParams(wide()).toString()}`, skA.token).expect(403);
      expect((await report('TRANSFERS', { from: '2020-01-01', to: '2020-01-31' }, sm.token)).rows).toHaveLength(0);
    });

    it('the row cap counts lines and subtotals: exactly at the cap is served, one row over is refused by the count before the read (T15 minor, C26)', async () => {
      await stockFixture();
      const rows = (await report('TRANSFERS', wide(), sm.token)).rows.length;
      expect(rows).toBe(2); // one line and its subtotal
      const qs = new URLSearchParams(wide()).toString();
      const limit = jest.spyOn(app.get(ReportLimits), 'maxRows').mockReturnValue(rows);
      expect((await report('TRANSFERS', wide(), sm.token)).rows).toHaveLength(rows);
      limit.mockReturnValue(rows - 1);
      limit.mockClear();
      const res = await get(`/reports/TRANSFERS?${qs}`, sm.token).expect(422);
      expect(res.body).toMatchObject({ code: 'REPORT_TOO_LARGE', details: { count: rows, limit: rows - 1 } });
      // Refused by the COUNT, before the rows were read: the built-result backstop (a second maxRows call) never ran.
      expect(limit).toHaveBeenCalledTimes(1);
      jest.restoreAllMocks();
    });
  });

  describe('returns', () => {
    it('lists both return types with reason, note, qty and value; reasons follow the language', async () => {
      await stockFixture();
      await returnFromSite({ itemId: tile, qty: '3', returnReason: 'DAMAGED', returnNote: 'cracked' });
      await post(
        '/movements/return-to-supplier',
        { projectId: projectA, itemId: cem, qty: '1', occurredAt: ago(HOUR), returnReason: 'OTHER', returnNote: 'wrong brand' },
        sm.token,
      ).expect(201);

      const r = await report('RETURNS', wide(), sm.token);
      expect(r.rows).toHaveLength(2);
      const t = one(r.rows, 'TIL-01');
      expect(t).toMatchObject({ type: 'Return from site', reason: 'Damaged', reasonCode: 'DAMAGED', note: 'cracked', qty: '3', project: 'Site A' });
      expect(dec(t.value!).toString()).toBe('30');
      expect(one(r.rows, 'CEM-01')).toMatchObject({ type: 'Return to supplier', reason: 'Other', note: 'wrong brand' });
      expect(r.totals).toEqual({ value: dec(t.value!).plus(one(r.rows, 'CEM-01').value!).toString() });
      expect((await report('RETURNS', { projectId: projectA, ...wide() }, skA.token)).rows).toHaveLength(2);
      expect((await report('RETURNS', { projectId: projectB, ...wide() }, sm.token)).rows).toHaveLength(0);

      await ctx.owner.user.update({ where: { id: founder.id }, data: { locale: 'ar' } });
      const ar = await report('RETURNS', wide(), founder.token);
      expect(ar.title).toBe('المرتجعات');
      expect(one(ar.rows, 'TIL-01')).toMatchObject({ reason: 'تالف', type: 'مرتجع من الموقع', name: 'بلاط أرضي' });
      expect(one(ar.rows, 'CEM-01').reason).toBe('أخرى');
    });
  });

  describe('purchases by supplier (D-242)', () => {
    const november = { from: '2026-11-01', to: '2026-11-30' };
    const at = (day: number, time = '08:00:00.000') => `2026-11-${String(day).padStart(2, '0')}T${time}Z`;
    /** A receipt in project A on a day of November, of tiles at 10 unless it says otherwise; its id. */
    const bought = async (supplier: string | undefined, day: number, body: Record<string, unknown> = {}) =>
      (await receipt({ itemId: tile, qty: '1', occurredAt: at(day), ...(supplier === undefined ? {} : { supplier }), ...body })).body.id as string;
    const unpriced = { unitPrice: undefined };
    const figures = (r: Result) => r.rows.map((x) => [x.supplier, x.code, x.receipts, x.qty, x.value, x.unpricedReceipts]);
    const isolated = (name: string) => `\u2068${name}\u2069`;

    it('adds up receipts per supplier and item: spellings joined in both languages, other names apart, no supplier last', async () => {
      await bought('Bamburi Cement', 10, { qty: '10' });
      await bought('BAMBURI cement', 11, { qty: '5', unitPrice: '12' });
      await bought('Bamburi Cement', 12, { itemId: cem, qty: '3', unitPrice: '500' });
      await bought('Bamburi Cement Ltd', 12, { qty: '2' });
      // Used once each, so the later one is shown.
      await bought('شركة الأمل', 13, { unitPrice: '1' });
      await bought('شركه الامل', 14, { qty: '2', unitPrice: '1' });
      await bought('مؤسسة الأمل', 14, { unitPrice: '2' });
      // The largest value, and still last: it is no supplier.
      await bought(undefined, 15, { qty: '900' });
      // Not bought from anyone: none of these is a purchase.
      await issue({ itemId: tile, qty: '1', occurredAt: at(16) });
      await post(
        '/movements/return-to-supplier',
        { projectId: projectA, itemId: tile, qty: '4', occurredAt: at(17), returnReason: 'DAMAGED', supplier: 'Bamburi Cement' },
        sm.token,
      ).expect(201);

      const r = await report('PURCHASES', { projectId: projectA, ...november }, sm.token);
      expect(r.title).toBe('Purchases by supplier');
      expect(r.filters).toMatchObject({ ...november, projectName: 'Site A' });
      expect(r.columns.map((c) => c.key)).toEqual(['supplier', 'code', 'name', 'unit', 'receipts', 'qty', 'value', 'unpricedReceipts']);
      // It counts item lines, not deliveries, and is named for that.
      expect(r.columns.find((c) => c.key === 'receipts')?.label).toBe('Receipt lines');
      expect(figures(r)).toEqual([
        ['Bamburi Cement', 'CEM-01', '1', '3', '1500', '0'],
        ['Bamburi Cement', 'TIL-01', '2', '15', '160', '0'],
        ['Bamburi Cement', null, '3', null, '1660', '0'],
        ['Bamburi Cement Ltd', 'TIL-01', '1', '2', '20', '0'],
        ['Bamburi Cement Ltd', null, '1', null, '20', '0'],
        ['شركه الامل', 'TIL-01', '2', '3', '3', '0'],
        ['شركه الامل', null, '2', null, '3', '0'],
        ['مؤسسة الأمل', 'TIL-01', '1', '1', '2', '0'],
        ['مؤسسة الأمل', null, '1', null, '2', '0'],
        ['No supplier', 'TIL-01', '1', '900', '9000', '0'],
        ['No supplier', null, '1', null, '9000', '0'],
      ]);
      expect(r.rows[0]).toMatchObject({ rowKind: 'ITEM', itemId: cem, name: 'Cement bag', unit: 'bag' });
      expect(r.rows[2]).toMatchObject({ rowKind: 'SUBTOTAL', itemId: null, name: 'Subtotal', unit: null });
      expect(r.totals).toEqual({ receipts: '8', value: '10685', unpricedReceipts: '0' });
      expect(r.provisional).toBe(false);
      expect(r.notes).toEqual([
        'Goods returned to suppliers are not taken off.',
        `Spellings counted as one supplier: ${isolated('Bamburi Cement')} (${isolated('BAMBURI cement')}) · ${isolated('شركه الامل')} (${isolated('شركة الأمل')})`,
      ]);

      // Nothing stored changed.
      expect(await ctx.owner.movement.count({ where: { companyId, type: 'RECEIPT', supplier: 'BAMBURI cement' } })).toBe(1);

      await ctx.owner.user.update({ where: { id: founder.id }, data: { locale: 'ar' } });
      const ar = await report('PURCHASES', november, founder.token);
      expect(ar.title).toBe('المشتريات حسب المورد');
      expect(ar.columns.find((c) => c.key === 'receipts')?.label).toBe('عدد بنود الاستلام');
      expect(ar.rows[0]).toMatchObject({ supplier: 'Bamburi Cement', name: 'كيس أسمنت' });
      expect(ar.rows.at(-1)).toMatchObject({ supplier: 'بدون مورد', name: 'المجموع الفرعي' });
    });

    it('a voided receipt is out, a corrected one counts once as corrected, and every line equals the item card', async () => {
      await bought('Simba', 10, { qty: '10' });
      const twice = await bought('Simba', 11, { qty: '10' });
      await post(`/movements/${twice}/void`, { reason: 'entered twice' }, sm.token).expect(201);
      const wrong = await bought('Twiga', 12, { qty: '7' });
      await post(
        `/movements/${wrong}/correct`,
        {
          reason: 'wrong supplier and quantity',
          replacement: { projectId: projectA, itemId: tile, qty: '4', unitPrice: '12.3456', supplier: 'simba', occurredAt: at(12) },
        },
        sm.token,
      ).expect(201);

      const r = await report('PURCHASES', { projectId: projectA, ...november }, sm.token);
      // 4 x 12.3456 = 49.3824, stored as 49.38.
      expect(figures(r).map((x) => x.slice(1))).toEqual([
        ['TIL-01', '2', '14', '149.38', '0'],
        [null, '2', null, '149.38', '0'],
      ]);
      const card = (await get(`/items/${tile}/card?${new URLSearchParams({ projectId: projectA, ...november }).toString()}`, sm.token).expect(200)).body as {
        rows: { type: string; voided: boolean; qty: string; totalValue: string }[];
      };
      const live = card.rows.filter((x) => x.type === 'RECEIPT' && !x.voided);
      expect(live).toHaveLength(2);
      expect(live.reduce((s, x) => s.plus(x.totalValue), dec(0)).toString()).toBe(r.rows[0]!.value);
      expect(live.reduce((s, x) => s.plus(x.qty), dec(0)).toString()).toBe(r.rows[0]!.qty);
    });

    it('a receipt without a price is counted, its value blank and never 0.00, until the price comes', async () => {
      const waiting = await bought('Simba', 10, { qty: '6', ...unpriced });
      const query = { projectId: projectA, ...november };
      const none = await report('PURCHASES', query, accA.token);
      expect(figures(none)).toEqual([
        ['Simba', 'TIL-01', '1', '6', null, '1'],
        ['Simba', null, '1', null, null, '1'],
      ]);
      expect(none.totals).toEqual({ receipts: '1', unpricedReceipts: '1' });
      expect(none.provisional).toBe(true);
      expect(none.notes).toContain('Receipt lines without a price count in the lines and the quantity. Their value is not included.');

      // One priced beside it: the priced part shows, and a supplier with a value comes before one with none.
      await bought('Simba', 11, { qty: '2' });
      await bought('Abdi', 11, { qty: '1', ...unpriced });
      const some = await report('PURCHASES', query, accA.token);
      expect(figures(some)).toEqual([
        ['Simba', 'TIL-01', '2', '8', '20', '1'],
        ['Simba', null, '2', null, '20', '1'],
        ['Abdi', 'TIL-01', '1', '1', null, '1'],
        ['Abdi', null, '1', null, null, '1'],
      ]);
      expect(some.totals).toEqual({ receipts: '3', value: '20', unpricedReceipts: '2' });

      await http().patch(`/movements/${waiting}/price`).set('authorization', `Bearer ${accA.token}`).send({ unitPrice: '5' }).expect(200);
      const late = await report('PURCHASES', query, accA.token);
      expect(late.rows[0]).toMatchObject({ supplier: 'Simba', receipts: '2', qty: '8', value: '50', unpricedReceipts: '0' });
      expect(late.provisional).toBe(true);

      // The one still waiting is on the 11th, so a period without it is settled.
      expect((await report('PURCHASES', { projectId: projectA, from: '2026-11-10', to: '2026-11-10' }, accA.token)).provisional).toBe(false);
    });

    it('the period is company days: both edges of a day in Nairobi', async () => {
      // 2026-11-19 in Nairobi runs from 21:00Z on the 18th to 20:59:59.999Z on the 19th.
      await bought('Before', 18, { occurredAt: at(18, '20:59:59.999') });
      await bought('First', 18, { occurredAt: at(18, '21:00:00.000') });
      await bought('Last', 19, { occurredAt: at(19, '20:59:59.999') });
      await bought('After', 19, { occurredAt: at(19, '21:00:00.000') });
      const r = await report('PURCHASES', { projectId: projectA, from: '2026-11-19', to: '2026-11-19' }, sm.token);
      expect(r.rows.filter((x) => x.rowKind === 'ITEM').map((x) => x.supplier)).toEqual(['First', 'Last']);
      await get(`/reports/PURCHASES?projectId=${projectA}`, sm.token).expect(422);
      expect(await report('PURCHASES', { from: '2020-01-01', to: '2020-01-31' }, sm.token)).toMatchObject({
        rows: [],
        totals: { receipts: '0', value: '0', unpricedReceipts: '0' },
        provisional: false,
      });
    });

    it('one project or all, by role, and never another company', async () => {
      await bought('Simba', 10, { qty: '2' });
      await bought('SIMBA', 11, { projectId: projectB, qty: '3' });
      const other = await makeTenant(app, ctx, 'other');
      const category = await ctx.owner.category.create({ data: { companyId: other.companyId, nameEn: 'Theirs' } });
      const theirs = await ctx.owner.item.create({ data: { companyId: other.companyId, categoryId: category.id, code: 'THEIRS', nameEn: 'Theirs', unit: 'pcs' } });
      await ctx.owner.movement.create({
        data: {
          companyId: other.companyId, projectId: other.projectId, itemId: theirs.id, type: 'RECEIPT', direction: 'IN', qty: 9, unitPrice: 9,
          supplier: 'Simba', occurredAt: new Date(at(12)), createdById: other.userId,
        },
      });

      for (const t of [sm.token, founder.token]) {
        const all = await report('PURCHASES', november, t);
        expect(all.rows.filter((x) => x.rowKind === 'ITEM').map((x) => [x.code, x.receipts, x.qty, x.value])).toEqual([['TIL-01', '2', '5', '50']]);
        // One spelling in each project: alone, each is shown as it is written there, with nothing joined.
        const b = await report('PURCHASES', { projectId: projectB, ...november }, t);
        expect(b.rows[0]).toMatchObject({ supplier: 'SIMBA', qty: '3' });
        expect(b.notes).toHaveLength(1);
      }
      const qs = (q: Record<string, string>) => new URLSearchParams({ ...q, ...november }).toString();
      expect((await report('PURCHASES', { projectId: projectA, ...november }, accA.token)).rows[0]).toMatchObject({ supplier: 'Simba', qty: '2' });
      await get(`/reports/PURCHASES?${qs({ projectId: projectB })}`, accA.token).expect(403);
      await get(`/reports/PURCHASES?${qs({})}`, accA.token).expect(403);
      for (const suffix of ['', '.xlsx', '.pdf']) {
        await get(`/reports/PURCHASES${suffix}?${qs({ projectId: projectA })}`, skA.token).expect(403);
      }
      await get(`/reports/PURCHASES?${qs({ projectId: other.projectId })}`, sm.token).expect(404);
    });

    it('over the row cap is refused, subtotals counted', async () => {
      await bought('Simba', 10);
      await bought('Twiga', 10);
      jest.spyOn(app.get(ReportLimits), 'maxRows').mockReturnValue(3);
      const res = await get(`/reports/PURCHASES?${new URLSearchParams(november).toString()}`, sm.token).expect(422);
      expect(res.body).toMatchObject({ code: 'REPORT_TOO_LARGE', details: { count: 4, limit: 3 } });
    });
  });

  describe('audit log', () => {
    it('is MANAGEMENT only, carries action labels, and refuses a large range before reading any page', async () => {
      await stockFixture();
      const qs = new URLSearchParams(wide()).toString();
      await get(`/reports/AUDIT_LOG?${qs}`, sm.token).expect(403);
      await get(`/reports/AUDIT_LOG?${qs}`, skA.token).expect(403);
      const r = await report('AUDIT_LOG', wide(), founder.token);
      const total = await ctx.owner.auditLog.count({ where: { companyId } });
      expect(r.rows).toHaveLength(total);
      expect(r.columns.map((c) => c.key)).toEqual(['at', 'actor', 'action', 'entity', 'entityId', 'ip']);
      expect(r.columns[0]!.kind).toBe('datetime');
      expect(r.rows[0]!.at).toMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}$/);
      expect(r.rows.find((x) => x.actionCode === 'MOVEMENT_CREATED')!.action).toBe('Movement recorded');
      const ats = r.rows.map((x) => x.at!);
      expect([...ats].sort().reverse()).toEqual(ats);

      const list = jest.spyOn(app.get(AuditService), 'list');
      jest.spyOn(app.get(ReportLimits), 'maxRows').mockReturnValue(total - 1);
      const res = await get(`/reports/AUDIT_LOG?${qs}`, founder.token).expect(422);
      expect(res.body).toMatchObject({ code: 'REPORT_TOO_LARGE', details: { limit: total - 1 } });
      expect(res.body.details.count).toBeGreaterThanOrEqual(total);
      expect(list).not.toHaveBeenCalled();
    });

    it('M7: a row without a company user reads "Platform admin" when after.platformAdminId is set, else "System" (en and ar)', async () => {
      const at = new Date(Date.now() - 60_000);
      await ctx.owner.auditLog.createMany({
        data: [
          { companyId, action: 'SUBSCRIPTION_STATUS_CHANGED', entity: 'Subscription', entityId: 'clock-row', after: { status: 'GRACE', source: 'clock' }, at },
          { companyId, action: 'SETUP_FEE_RECORDED', entity: 'Invoice', entityId: 'admin-row', after: { platformAdminId: randomUUID() }, at },
        ],
      });
      const byEntity = (rows: Result['rows'], id: string) => rows.find((x) => x.entityId === id)!;
      const en = await report('AUDIT_LOG', wide(), founder.token);
      expect(byEntity(en.rows, 'clock-row').actor).toBe('System');
      expect(byEntity(en.rows, 'admin-row').actor).toBe('Platform admin');

      await ctx.owner.user.update({ where: { id: founder.id }, data: { locale: 'ar' } });
      const ar = await report('AUDIT_LOG', wide(), founder.token);
      expect(byEntity(ar.rows, 'clock-row').actor).toBe('النظام');
      expect(byEntity(ar.rows, 'admin-row').actor).toBe('مسؤول المنصة');
    });

    it('reads every page by keyset: more rows than one page of 200 come back whole', async () => {
      await stockFixture();
      const base = await ctx.owner.auditLog.count({ where: { companyId } });
      const need = 450 - base;
      await ctx.owner.auditLog.createMany({
        data: Array.from({ length: need }, (_, i) => ({
          companyId,
          action: 'USER_LOGGED_IN',
          entity: 'User',
          entityId: String(i),
          at: new Date(Date.now() - (i + 1) * 1000),
        })),
      });
      const list = jest.spyOn(app.get(AuditService), 'list');
      const r = await report('AUDIT_LOG', wide(), founder.token);
      const total = await ctx.owner.auditLog.count({ where: { companyId } });
      expect(r.rows).toHaveLength(total);
      expect(new Set(r.rows.map((x) => x.id)).size).toBe(total);
      expect(list.mock.calls.length).toBe(Math.ceil(total / 200));
    });
  });

  // D-038: the asset register and assignment history, company-wide, for management and the stores manager.
  describe('asset reports', () => {
    const bin = (r: request.Test) =>
      r.buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const makeAsset = async (body: Record<string, unknown>) =>
      (await post('/assets', { name: 'Drill', unitPrice: '1000', totalQty: 5, ...body }, sm.token).expect(201)).body as { id: string };
    const assignRow = (assetId: string, data: Record<string, unknown>) =>
      ctx.owner.assetAssignment.create({
        data: { companyId, assetId, qty: 1, personName: 'Sami', issuedById: sm.id, issuedAt: new Date(Date.now() - 2 * HOUR), ...data },
      });
    const range = { from: '2000-01-01', to: '2100-01-01' };

    it('ASSETS: figures are the asset list figures, the total is their sum, inactive rows are marked', async () => {
      const drill = await makeAsset({ name: 'Drill' });
      await assignRow(drill.id, { qty: 2, projectId: projectA });
      await assignRow(drill.id, { qty: 1, returnedAt: new Date(), condition: 'LOST' });
      const saw = await makeAsset({ name: 'Saw', unitPrice: '99.5', totalQty: 3, category: 'Tools' });
      await ctx.owner.asset.update({ where: { id: saw.id }, data: { active: false } });

      const r = await report('ASSETS', {}, sm.token);
      expect(r.provisional).toBe(false);
      expect(r.columns.map((c) => c.key)).toEqual([
        'asset', 'category', 'totalQty', 'assignedQty', 'lostQty', 'availableQty', 'unitPrice', 'value', 'status',
      ]);
      const list = (await get('/assets', sm.token).expect(200)).body as { id: string; value: string }[];
      const row = r.rows.find((x) => x.asset === 'Drill')!;
      expect(row).toMatchObject({ totalQty: '5', assignedQty: '2', lostQty: '1', availableQty: '2', unitPrice: '1000', status: null });
      expect(row.value).toBe(list.find((a) => a.id === drill.id)!.value);
      expect(row.value).toBe('4000');
      expect(r.rows.map((x) => x.asset)).toEqual(['Drill', 'Saw']);
      expect(r.rows[1]!.status).toBe('Inactive');
      expect(r.totals!.value).toBe(list.reduce((a, x) => a.plus(x.value), dec(0)).toString());
    });

    it('ASSETS is company-wide: a projectId is ignored; accountant and storekeeper get 403 on json, pdf and xlsx', async () => {
      await makeAsset({});
      const scoped = await report('ASSETS', { projectId: projectA }, sm.token);
      expect(scoped.filters.projectId).toBeNull();
      expect(scoped.filters.projectName).toBeNull();
      for (const id of ['ASSETS', 'ASSET_ASSIGNMENTS']) {
        for (const t of [accA.token, skA.token]) {
          for (const ext of ['', '.pdf', '.xlsx']) {
            await get(`/reports/${id}${ext}?${new URLSearchParams(range).toString()}`, t).expect(403);
          }
        }
      }
      for (const [id, name] of [['ASSETS', 'assets'], ['ASSET_ASSIGNMENTS', 'asset-assignments']] as const) {
        const x = await bin(get(`/reports/${id}.xlsx?${new URLSearchParams(range).toString()}`, founder.token)).expect(200);
        expect(x.headers['content-disposition']).toMatch(new RegExp(`filename="${name}_[0-9]{4}-[0-9]{2}-[0-9]{2}[.]xlsx"`));
      }
    });

    it('ASSET_ASSIGNMENTS: 22:30Z on the 18th is the 19th in Nairobi, so inside from=to=2026-11-19', async () => {
      const drill = await makeAsset({});
      const inside = await assignRow(drill.id, { qty: 2, personName: 'Omar', issuedAt: new Date('2026-11-18T22:30:00Z') });
      await assignRow(drill.id, { issuedAt: new Date('2026-11-18T20:59:00Z') });
      await assignRow(drill.id, { issuedAt: new Date('2026-11-19T21:00:00Z') });
      const r = await report('ASSET_ASSIGNMENTS', { from: '2026-11-19', to: '2026-11-19' }, sm.token);
      expect(r.rows.map((x) => x.id)).toEqual([inside.id]);
      expect(r.rows[0]).toMatchObject({ asset: 'Drill', qty: '2', person: 'Omar', assignedAt: '2026-11-19 01:30', returnedAt: null, condition: null });
      expect(r.columns.filter((c) => c.kind === 'datetime').map((c) => c.key)).toEqual(['assignedAt', 'returnedAt']);
      expect(r.totals).toBeUndefined();
      await get('/reports/ASSET_ASSIGNMENTS', sm.token).expect(422);
    });

    it('arabic: the PDF carries the Arabic title and the workbook sheet is right to left', async () => {
      const drill = await makeAsset({});
      await assignRow(drill.id, { returnedAt: new Date(), condition: 'DAMAGED' });
      await ctx.owner.user.update({ where: { id: founder.id }, data: { locale: 'ar' } });
      const qs = new URLSearchParams(range).toString();
      for (const [id, title] of [['ASSETS', 'سجل الأصول'], ['ASSET_ASSIGNMENTS', 'عهد الأصول']] as const) {
        const pdf = (await bin(get(`/reports/${id}.pdf?${qs}`, founder.token)).expect(200)).body as Buffer;
        expect(readPdfText(pdf).text).toContain(title);
        const res = await bin(get(`/reports/${id}.xlsx?${qs}`, founder.token)).expect(200);
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(res.body as ArrayBuffer);
        expect(wb.worksheets[0]!.views[0]!.rightToLeft).toBe(true);
      }
      const r = await report('ASSET_ASSIGNMENTS', range, founder.token);
      expect(r.rows[0]!.condition).toBe('تالف');
    });
  });

  // Review Focus 3 and D-031.
  describe('roles and scope', () => {
    it('refuses the consolidated view and other projects to scoped roles, and the financial reports to a storekeeper', async () => {
      const period = { from: '2026-11-01', to: '2026-11-30' };
      // Storekeeper: own project's stock on hand only.
      await report('STOCK_ON_HAND', { projectId: projectA }, skA.token);
      await get('/reports/STOCK_ON_HAND', skA.token).expect(403);
      await get(`/reports/STOCK_ON_HAND?projectId=${projectB}`, skA.token).expect(403);
      for (const id of ['STOCK_VALUATION', 'MOVERS', 'CONSUMPTION']) {
        const res = await get(`/reports/${id}?${new URLSearchParams({ projectId: projectA, ...period }).toString()}`, skA.token).expect(
          403,
        );
        expect(res.body.code).toBe('FORBIDDEN');
      }
      // Accountant: own project only, every report of this task.
      for (const id of ['STOCK_ON_HAND', 'STOCK_VALUATION', 'MOVERS', 'CONSUMPTION']) {
        await report(id, { projectId: projectA, ...period }, accA.token);
        await get(`/reports/${id}?${new URLSearchParams({ projectId: projectB, ...period }).toString()}`, accA.token).expect(403);
        await get(`/reports/${id}?${new URLSearchParams(period).toString()}`, accA.token).expect(403);
      }
      // Company-wide roles: any project or all of them.
      for (const t of [sm.token, founder.token]) {
        for (const id of ['STOCK_ON_HAND', 'STOCK_VALUATION', 'MOVERS', 'CONSUMPTION']) {
          await report(id, period, t);
          await report(id, { projectId: projectB, ...period }, t);
        }
      }
    });

    it('answers NOT_FOUND for a project outside the company and VALIDATION_FAILED for an unknown report', async () => {
      const res = await get('/reports/STOCK_ON_HAND?projectId=00000000-0000-4000-8000-000000000000', sm.token).expect(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect((await get('/reports/NOPE', sm.token).expect(422)).body.code).toBe('VALIDATION_FAILED');
    });
  });

  // D-033 (Excel): the workbook is rendered from the same ReportResult the JSON route returns.
  describe('excel exports', () => {
    const period = { from: '2026-01-01', to: '2036-01-01' };
    const xlsx = async (id: string, query: Record<string, string>, t: string) => {
      const res = await get(`/reports/${id}.xlsx?${new URLSearchParams(query).toString()}`, t)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as ArrayBuffer);
      return { res, wb };
    };

    it('serves the workbook with the xlsx type and an ASCII filename; totals equal the JSON to the cent', async () => {
      await stockFixture();
      const q = { projectId: projectA };
      const json = await report('STOCK_ON_HAND', q, sm.token);
      const { res, wb } = await xlsx('STOCK_ON_HAND', q, sm.token);
      expect(res.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      // C27 (D-130): the project's ASCII slug between the report and the company day.
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="stock-on-hand_Site-A_\d{4}-\d{2}-\d{2}\.xlsx"$/);

      const ws = wb.worksheets[0]!;
      expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
      const valueCol = json.columns.findIndex((c) => c.key === 'value') + 1;
      const nameCol = json.columns.findIndex((c) => c.key === 'name') + 1;
      expect(valueCol).toBeGreaterThan(0);
      // Item rows, in the server's order, with the server's values.
      json.rows.forEach((row, i) => {
        expect(ws.getRow(i + 2).getCell(nameCol).value).toBe(row.name);
        expect(ws.getRow(i + 2).getCell(valueCol).value).toBe(Number(row.value));
      });
      const totalRow = ws.getRow(json.rows.length + 3);
      expect(totalRow.getCell(valueCol).value).toBe(Number(json.totals!.value));
      expect(totalRow.getCell(valueCol).value).toBe(
        json.rows.reduce((acc, r) => acc.plus(r.value!), dec(0)).toNumber(),
      );
    });

    it('routes .xlsx for every report id and never lets :id swallow it', async () => {
      await stockFixture();
      for (const id of [
        'STOCK_ON_HAND',
        'STOCK_VALUATION',
        'MOVERS',
        'CONSUMPTION',
        'PLAN_VS_ACTUAL',
        'TRANSFERS',
        'RETURNS',
        'PURCHASES',
        'AUDIT_LOG',
      ]) {
        const { res, wb } = await xlsx(id, period, founder.token);
        expect(res.headers['content-disposition']).toMatch(new RegExp(`filename="${id.toLowerCase().replace(/_/g, '-')}_[0-9]{4}-[0-9]{2}-[0-9]{2}[.]xlsx"`));
        expect(wb.worksheets.length).toBeGreaterThan(0);
      }
    });

    it('arabic user: right-to-left sheet, Arabic labels, SUBTOTAL rows bold, totals equal the JSON', async () => {
      await stockFixture();
      await ctx.owner.user.update({ where: { id: founder.id }, data: { locale: 'ar' } });
      const q = { projectId: projectA };
      const json = await report('STOCK_VALUATION', q, founder.token);
      const { wb } = await xlsx('STOCK_VALUATION', q, founder.token);
      const ws = wb.worksheets[0]!;
      expect(ws.views[0]!.rightToLeft).toBe(true);
      expect(ws.getRow(1).getCell(1).value).toBe(json.columns[0]!.label);
      const nameCol = json.columns.findIndex((c) => c.key === 'name') + 1;
      const valueCol = json.columns.findIndex((c) => c.key === 'value') + 1;
      const tile = json.rows.findIndex((r) => r.code === 'TIL-01');
      expect(ws.getRow(tile + 2).getCell(nameCol).value).toBe('بلاط أرضي');
      const sub = json.rows.findIndex((r) => r.rowKind === 'SUBTOTAL');
      expect(ws.getRow(sub + 2).font?.bold).toBe(true);
      expect(ws.getRow(json.rows.length + 3).getCell(valueCol).value).toBe(Number(json.totals!.value));
    });

    it('purchases by supplier: the JSON rows, a blank cell for an unpriced value, totals and notes (D-242)', async () => {
      await receipt({ itemId: tile, supplier: 'Simba' });
      await receipt({ itemId: cem, supplier: 'SIMBA', unitPrice: undefined });
      const json = await report('PURCHASES', period, sm.token);
      const { wb } = await xlsx('PURCHASES', period, sm.token);
      const ws = wb.worksheets[0]!;
      const col = (key: string) => json.columns.findIndex((c) => c.key === key) + 1;
      expect(json.rows.map((r) => r.code)).toEqual(['CEM-01', 'TIL-01', null]);
      json.rows.forEach((row, i) => {
        expect(ws.getRow(i + 2).getCell(col('supplier')).value).toBe(row.supplier);
        expect(ws.getRow(i + 2).getCell(col('value')).value).toBe(row.value === null ? null : Number(row.value));
      });
      const total = ws.getRow(json.rows.length + 3);
      expect(total.getCell(1).value).toBe('Total');
      expect(total.getCell(col('value')).value).toBe(1000);
      expect(total.getCell(col('receipts')).value).toBe(2);
      const firstCells: string[] = [];
      ws.eachRow((row) => firstCells.push(String(row.getCell(1).value)));
      for (const note of json.notes!) expect(firstCells).toContain(note);
    });

    it('movers: one sheet per section', async () => {
      await stockFixture();
      const { wb } = await xlsx('MOVERS', { ...period, projectId: projectA }, sm.token);
      expect(wb.worksheets.map((w) => w.name)).toEqual(['Fast movers', 'Slow movers']);
    });

    // Review Focus 3: the xlsx route calls the same run, so it inherits every 403.
    it('keeps the scope rules: 403 for the consolidated view, other projects and the wrong role', async () => {
      await get('/reports/STOCK_ON_HAND.xlsx', skA.token).expect(403);
      await get(`/reports/STOCK_ON_HAND.xlsx?projectId=${projectB}`, skA.token).expect(403);
      await get(`/reports/STOCK_ON_HAND.xlsx?projectId=${projectB}`, accA.token).expect(403);
      const res = await get(`/reports/STOCK_VALUATION.xlsx?projectId=${projectA}`, skA.token).expect(403);
      expect(res.body.code).toBe('FORBIDDEN');
      await get(`/reports/AUDIT_LOG.xlsx?${new URLSearchParams(period).toString()}`, sm.token).expect(403);
      await xlsx('STOCK_ON_HAND', { projectId: projectA }, skA.token);
    });
  });

  // D-033 (PDF): printed by Chromium from the same ReportResult the JSON route returns.
  describe('pdf exports', () => {
    const period = { from: '2026-01-01', to: '2036-01-01' };
    const binary = (r: request.Test) =>
      r.buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const pdf = async (path: string, t: string) => {
      const res = await binary(get(path, t)).expect(200);
      return { res, body: res.body as Buffer };
    };
    const textOf = (file: Buffer) => readPdfText(file).text;

    it('serves application/pdf starting %PDF, an ASCII filename and no-store; totals equal the JSON', async () => {
      await stockFixture();
      const json = await report('STOCK_ON_HAND', { projectId: projectA }, sm.token);
      const { res, body } = await pdf(`/reports/STOCK_ON_HAND.pdf?projectId=${projectA}`, sm.token);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="stock-on-hand_Site-A_\d{4}-\d{2}-\d{2}\.pdf"$/);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(body.subarray(0, 4).toString('latin1')).toBe('%PDF');
      const text = textOf(body);
      expect(text).toContain('Stock on hand');
      expect(text).toContain('Floor tile');
      expect(text).toContain('Site A');
      // Review Focus 2: the totals row prints the JSON total, to the cent.
      expect(text).toContain('Total');
      expect(text).toContain(formatMoney(json.totals!.value!, 'en'));
      // Page "n / N" from Chromium's footer.
      expect(text).toMatch(/1\s*\/\s*1/);
    });

    // Review Focus 1: joined Arabic in logical order, not isolated letters or reversed text.
    it('arabic user: the Arabic title and item names extract as contiguous strings; totals equal the JSON', async () => {
      await stockFixture();
      await ctx.owner.user.update({ where: { id: founder.id }, data: { locale: 'ar' } });
      const json = await report('STOCK_VALUATION', { projectId: projectA }, founder.token);
      const { body } = await pdf(`/reports/STOCK_VALUATION.pdf?projectId=${projectA}`, founder.token);
      const { text, glyphChars, rtlRuns } = readPdfText(body);
      // Logical order: right-to-left runs read back in reading order, as whole strings.
      expect(text).toContain('تقييم المخزون');
      expect(text).toContain('بلاط أرضي');
      expect(text).toContain('كيس أسمنت');
      expect(text).toContain('المجموع الفرعي');
      expect(text).toContain('الإجمالي');
      expect(text).toContain(formatMoney(json.totals!.value!, 'ar'));
      expect(text).not.toMatch(EASTERN_DIGITS);
      // Right to left: the names are laid out as right-to-left runs.
      expect(rtlRuns).toContain('بلاط أرضي');
      expect(rtlRuns).toContain('كيس أسمنت');
      // Joined: letters drawn in their connected forms (initial beh of the tile, initial kaf and
      // medial yeh of the cement bag), not as isolated letters.
      for (const form of [0xfe91, 0xfedb, 0xfef4]) expect(glyphChars).toContain(String.fromCharCode(form));
    });

    // The direction check is not lenient: the same name forced left to right is not a right-to-left run.
    it('control: Arabic forced left to right is not read as a right-to-left run', async () => {
      const file = await app.get(BrowserPool).render(
        // The bundled font, as in the real template: a system fallback font (Linux CI) splits runs at spaces.
        `<!doctype html><html lang="ar" dir="rtl"><head><style>${fontFaceCss()} body { font-family: ${FONT_STACK}; }</style></head>` +
          '<body><p><bdo dir="ltr">كيس أسمنت</bdo></p><p>بلاط أرضي</p></body></html>',
        { landscape: false, companyId: 'direction-control' },
      );
      const { rtlRuns } = readPdfText(file);
      expect(rtlRuns).toContain('بلاط أرضي');
      expect(rtlRuns).not.toContain('كيس أسمنت');
    });

    it('purchases by supplier prints its suppliers, subtotals and total (D-242)', async () => {
      await receipt({ itemId: tile, supplier: 'Simba Traders' });
      const json = await report('PURCHASES', period, sm.token);
      const text = textOf((await pdf(`/reports/PURCHASES.pdf?${new URLSearchParams(period).toString()}`, sm.token)).body);
      for (const word of ['Purchases by supplier', 'Simba Traders', 'Floor tile', 'Subtotal', formatMoney(json.totals!.value!, 'en')]) expect(text).toContain(word);
    });

    it('routes .pdf for every report id and never lets :id swallow it', async () => {
      await stockFixture();
      for (const id of ['STOCK_ON_HAND', 'STOCK_VALUATION', 'MOVERS', 'CONSUMPTION', 'PLAN_VS_ACTUAL', 'TRANSFERS', 'RETURNS', 'PURCHASES', 'AUDIT_LOG']) {
        const { res, body } = await pdf(`/reports/${id}.pdf?${new URLSearchParams(period).toString()}`, founder.token);
        expect(res.headers['content-disposition']).toMatch(new RegExp(`filename="${id.toLowerCase().replace(/_/g, '-')}_[0-9]{4}-[0-9]{2}-[0-9]{2}[.]pdf"`));
        expect(body.subarray(0, 4).toString('latin1')).toBe('%PDF');
      }
    });

    // Review Focus 3: the pdf route calls the same run, so it inherits every 403, answered as JSON.
    it('keeps the scope rules: 403 for the consolidated view, other projects, the wrong role and the audit log', async () => {
      const refused = await get('/reports/STOCK_ON_HAND.pdf', skA.token).expect(403);
      expect(refused.headers['content-type']).toMatch(/application\/json/);
      expect(refused.headers['content-disposition']).toBeUndefined();
      await get(`/reports/STOCK_ON_HAND.pdf?projectId=${projectB}`, skA.token).expect(403);
      await get(`/reports/STOCK_ON_HAND.pdf?projectId=${projectB}`, accA.token).expect(403);
      expect((await get(`/reports/STOCK_VALUATION.pdf?projectId=${projectA}`, skA.token).expect(403)).body.code).toBe('FORBIDDEN');
      await get(`/reports/AUDIT_LOG.pdf?${new URLSearchParams(period).toString()}`, sm.token).expect(403);
      await get(`/reports/AUDIT_LOG.pdf?${new URLSearchParams(period).toString()}`, accA.token).expect(403);
      await pdf(`/reports/STOCK_ON_HAND.pdf?projectId=${projectA}`, skA.token);
    });

    // Ruling M3b-R7: an audit document never carries a project label over company rows.
    it('audit log is company-wide: a projectId is ignored, no project label in PDF or xlsx, never provisional', async () => {
      await stockFixture();
      // A price-pending receipt makes every money report provisional; the audit log has no money.
      await post('/movements/receipt', { projectId: projectB, itemId: cem, qty: '1', occurredAt: ago(HOUR) }, sm.token).expect(201);
      expect((await report('STOCK_ON_HAND', {}, sm.token)).provisional).toBe(true);
      const all = await report('AUDIT_LOG', period, founder.token);
      const scoped = await report('AUDIT_LOG', { ...period, projectId: projectA }, founder.token);
      expect(scoped.filters.projectId).toBeNull();
      expect(scoped.filters.projectName).toBeNull();
      expect(scoped.rows.map((r) => r.id)).toEqual(all.rows.map((r) => r.id));
      expect(all.provisional).toBe(false);
      expect(scoped.provisional).toBe(false);

      const qs = new URLSearchParams({ ...period, projectId: projectA }).toString();
      const text = textOf((await pdf(`/reports/AUDIT_LOG.pdf?${qs}`, founder.token)).body);
      expect(text).toContain('Audit log');
      for (const label of ['Site A', 'All projects', 'Project:']) expect(text).not.toContain(label);

      const res = await binary(get(`/reports/AUDIT_LOG.xlsx?${qs}`, founder.token)).expect(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as ArrayBuffer);
      const cells: string[] = [];
      wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((c) => cells.push(String(c.value)))));
      expect(cells.some((c) => c.includes('Site A') || c.includes('All projects'))).toBe(false);
      expect(cells.some((c) => c.startsWith('Provisional'))).toBe(false);
      expect(text).not.toContain('Provisional');
    });

    // O7 (D-130): who printed it and when, in the reader's language.
    it('the PDF text says Generated by <name> (en and ar)', async () => {
      await stockFixture();
      const en = textOf((await pdf(`/reports/STOCK_ON_HAND.pdf?projectId=${projectA}`, founder.token)).body);
      expect(en).toMatch(/Generated by\s*Founder\s*,\s*\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
      await ctx.owner.user.update({ where: { id: founder.id }, data: { locale: 'ar' } });
      const { text } = readPdfText((await pdf(`/reports/STOCK_ON_HAND.pdf?projectId=${projectA}`, founder.token)).body);
      // Asserted apart: a Latin name inside an Arabic line is its own run.
      expect(text).toContain('أنشئ بواسطة');
      expect(text).toContain('Founder');
      expect(text).not.toContain('Generated by');
    });

    it('an English PDF printed by a mixed-script name carries both scripts of it (T15 minor)', async () => {
      await stockFixture();
      await ctx.owner.user.update({ where: { id: founder.id }, data: { name: 'Sara سارة' } });
      const { text } = readPdfText((await pdf(`/reports/STOCK_ON_HAND.pdf?projectId=${projectA}`, founder.token)).body);
      expect(text).toMatch(/Generated by\s*Sara/);
      // Asserted apart: the Arabic part is its own run in the extracted text.
      expect(text).toContain('سارة');
      expect(text).not.toContain('أنشئ بواسطة');
    });

    // O7 (D-130): every file export leaves one audit row with what was exported; the JSON route and a refusal none.
    it('a report PDF and Excel each write one REPORT_EXPORTED row with the filters', async () => {
      await stockFixture();
      const exported = () =>
        ctx.owner.auditLog.findMany({ where: { companyId, action: 'REPORT_EXPORTED' }, orderBy: { at: 'asc' } });
      await report('STOCK_ON_HAND', { projectId: projectA }, sm.token);
      expect(await exported()).toHaveLength(0);

      const json = await report('TRANSFERS', { ...period, projectId: projectA }, sm.token);
      await pdf(`/reports/TRANSFERS.pdf?${new URLSearchParams({ ...period, projectId: projectA }).toString()}`, sm.token);
      let rows = await exported();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actorId: sm.id,
        entity: 'Report',
        entityId: 'TRANSFERS',
        after: { reportId: 'TRANSFERS', format: 'pdf', filters: { from: period.from, to: period.to, projectId: projectA }, rows: json.rows.length },
      });

      const stock = await report('STOCK_ON_HAND', {}, founder.token);
      await binary(get('/reports/STOCK_ON_HAND.xlsx', founder.token)).expect(200);
      rows = await exported();
      expect(rows).toHaveLength(2);
      expect(rows[1]).toMatchObject({
        actorId: founder.id,
        after: { reportId: 'STOCK_ON_HAND', format: 'xlsx', filters: { from: null, to: null, projectId: null }, rows: stock.rows.length },
      });

      // Refused exports write nothing: a forbidden scope, and a result over the cap.
      await get('/reports/STOCK_ON_HAND.pdf', skA.token).expect(403);
      await get(`/reports/STOCK_ON_HAND.xlsx?projectId=${projectB}`, skA.token).expect(403);
      jest.spyOn(app.get(ReportLimits), 'maxRows').mockReturnValue(1);
      await get(`/reports/STOCK_ON_HAND.pdf?projectId=${projectA}`, sm.token).expect(422);
      await get(`/reports/STOCK_ON_HAND.xlsx?projectId=${projectA}`, sm.token).expect(422);
      jest.restoreAllMocks();
      expect(await exported()).toHaveLength(2);
    });

    // C27 (D-130): an Arabic project name has no ASCII to slug, so the project id's first 8 characters stand in.
    it('an Arabic project name gives the id prefix in the filename', async () => {
      await stockFixture();
      await ctx.owner.project.update({ where: { id: projectA }, data: { name: 'موقع الرياض' } });
      const p = await pdf(`/reports/STOCK_ON_HAND.pdf?projectId=${projectA}`, sm.token);
      expect(p.res.headers['content-disposition']).toMatch(new RegExp(`^attachment; filename="stock-on-hand_${projectA.slice(0, 8)}_\\d{4}-\\d{2}-\\d{2}\\.pdf"$`));
      const x = await binary(get(`/reports/STOCK_ON_HAND.xlsx?projectId=${projectA}`, sm.token)).expect(200);
      expect(x.headers['content-disposition']).toMatch(new RegExp(`^attachment; filename="stock-on-hand_${projectA.slice(0, 8)}_\\d{4}-\\d{2}-\\d{2}\\.xlsx"$`));
    });

    it('renders only after the request transaction has committed', async () => {
      await stockFixture();
      const order: string[] = [];
      const prisma = app.get(PrismaService);
      const runInTenant = prisma.runInTenant.bind(prisma);
      jest.spyOn(prisma, 'runInTenant').mockImplementation(async (partial, fn) => {
        const out = await runInTenant(partial, fn);
        order.push('committed');
        return out;
      });
      const pool = app.get(BrowserPool);
      const render = pool.render.bind(pool);
      jest.spyOn(pool, 'render').mockImplementation(async (html, opts) => {
        order.push('render');
        return render(html, opts);
      });
      await pdf(`/reports/STOCK_ON_HAND.pdf?projectId=${projectA}`, sm.token);
      expect(order).toEqual(['committed', 'render']);
    });

    // Review Focus 5.
    it('a failing Chromium answers EXPORT_FAILED as JSON; the next request renders again', async () => {
      const pool = app.get(BrowserPool);
      await pool.close();
      jest.spyOn(app.get(BrowserLauncher), 'launch').mockRejectedValueOnce(new Error('chromium missing'));
      const res = await get(`/reports/STOCK_ON_HAND.pdf?projectId=${projectA}`, sm.token).expect(503);
      expect(res.body.code).toBe('EXPORT_FAILED');
      expect(res.headers['content-type']).toMatch(/application\/json/);
      expect(res.headers['content-disposition']).toBeUndefined();
      expect(pool.inFlight).toBe(0);
      await pdf(`/reports/STOCK_ON_HAND.pdf?projectId=${projectA}`, sm.token);
    });

    // M14-i (D-111): one company renders one PDF at a time; its other requests wait for that slot, not fail.
    it('five concurrent requests from one company all succeed, one render at a time', async () => {
      await stockFixture();
      const pool = app.get(BrowserPool);
      pool.resetPeak();
      const results = await Promise.all(
        Array.from({ length: 5 }, () => binary(get(`/reports/STOCK_ON_HAND.pdf?projectId=${projectA}`, sm.token))),
      );
      for (const r of results) {
        expect(r.status).toBe(200);
        expect((r.body as Buffer).subarray(0, 4).toString('latin1')).toBe('%PDF');
      }
      expect(pool.peakInFlight).toBe(1);
      expect(pool.inFlight).toBe(0);
    });
  });

  it('refuses a result over the row limit with REPORT_TOO_LARGE and the count, never truncating', async () => {
    await stockFixture();
    jest.spyOn(app.get(ReportLimits), 'maxRows').mockReturnValue(1);
    const res = await get(`/reports/STOCK_ON_HAND?projectId=${projectA}`, sm.token).expect(422);
    expect(res.body).toMatchObject({
      code: 'REPORT_TOO_LARGE',
      details: { count: 2, limit: 1 },
    });
    jest.restoreAllMocks();
    expect((await report('STOCK_ON_HAND', { projectId: projectA }, sm.token)).rows).toHaveLength(2);
  });

  it('labels follow the requesting user locale (ar), and names resolve to nameAr', async () => {
    await stockFixture();
    await ctx.owner.user.update({
      where: { id: founder.id },
      data: { locale: 'ar' },
    });
    const r = await report('STOCK_VALUATION', { projectId: projectA }, founder.token);
    expect(r.locale).toBe('ar');
    expect(r.title).toBe('تقييم المخزون');
    expect(r.columns.find((c) => c.key === 'value')!.label).toBe('القيمة');
    expect(one(r.rows, 'TIL-01')).toMatchObject({
      name: 'بلاط أرضي',
      category: 'بلاط',
    });
    expect(r.rows.find((x) => x.rowKind === 'SUBTOTAL')!.name).toBe('المجموع الفرعي');

    const soh = await report('STOCK_ON_HAND', { projectId: projectA }, founder.token);
    expect(soh.title).toBe('المخزون الحالي');
    expect(one(soh.rows, 'TIL-01').belowMin).toBe('أقل من الحد الأدنى');
    // The English user, same data, same moment: English labels.
    expect((await report('STOCK_VALUATION', { projectId: projectA }, sm.token)).title).toBe('Stock valuation');
  });
});
