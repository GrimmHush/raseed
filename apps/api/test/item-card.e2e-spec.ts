import ExcelJS from 'exceljs';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, formatMoney, formatQty, itemCardResponseSchema, stockBalanceLookupSchema, type RoleValue } from '@raseed/shared';
import { resetEnvCache } from '../src/config/env';
import { ReportLimits } from '../src/reports/report-limits';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { readPdfText } from './helpers/pdf-text';
import { forgeAccess, makeTenant } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const DAY = 86_400_000;

interface CardRow {
  id: string;
  type: string;
  projectId: string;
  qty: string;
  unitPrice: string | null;
  unitCost: string | null;
  totalValue: string | null;
  pricePending: boolean;
  voided: boolean;
  inBalance: boolean;
  negative: boolean;
  occurredAt: string;
  runningBalance: { qty: string; avgCost: string; value: string } | null;
}

/**
 * The item card and the stock balance (HANDOVER sections 8.5, 7.3, 7.4 and 4), through the real
 * guards, interceptor and request transaction. Ledgers whose shape the write path refuses on
 * purpose (a negative balance, a voided row) are inserted with the admin client, exactly as
 * M4's historical import will deliver them.
 */
describe('GET /items/:itemId/card and /stock/balance', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectId: string;
  let otherProjectId: string;
  let itemId: string;
  let founderToken: string;
  let smToken: string;
  let smUserId: string;
  let skToken: string;
  let accToken: string;

  // M24 Task 6 (D-195): a checkpoint every 3 contributing rows, so every case in this file reads the card from
  // checkpoints and short tails. Jest shares one process across spec files, so the variable is put back in afterAll.
  const savedCheckpointEvery = process.env.LEDGER_CHECKPOINT_EVERY;

  beforeAll(async () => {
    process.env.LEDGER_CHECKPOINT_EVERY = '3';
    resetEnvCache();
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(async () => {
    try {
      await ctx.close();
    } finally {
      if (savedCheckpointEvery === undefined) delete process.env.LEDGER_CHECKPOINT_EVERY;
      else process.env.LEDGER_CHECKPOINT_EVERY = savedCheckpointEvery;
      resetEnvCache();
    }
  });

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t = smToken) =>
    http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const get = (path: string, t = smToken) => http().get(path).set('authorization', `Bearer ${t}`);
  const card = (query = '', item = itemId, t = smToken) => get(`/items/${item}/card${query}`, t);
  const balance = (query = '', t = smToken) => get(`/stock/balance?itemId=${itemId}${query}`, t);

  async function newUser(role: RoleValue, homeProjectId: string | null) {
    const user = await ctx.owner.user.create({
      data: {
        companyId,
        homeProjectId,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    const token = forgeAccess(founderToken, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: 'device-x' });
    return { id: user.id, token };
  }

  /** `days` days ago at a fixed time of day, so a window boundary can name a row exactly. */
  const daysAgo = (days: number) => new Date(Math.floor(Date.now() / DAY) * DAY - days * DAY + 9 * 3_600_000).toISOString();
  /**
   * The company-zone day of `daysAgo(days)`, as the card's `from`/`to` take it (D-024). 09:00Z is
   * 12:00 in Nairobi, the default company zone, so the day is the same as the UTC one.
   */
  const dayAgo = (days: number) => daysAgo(days).slice(0, 10);

  const receipt = (days: number, qty: string, unitPrice?: string, project = projectId) =>
    post('/movements/receipt', { projectId: project, itemId, qty, occurredAt: daysAgo(days), ...(unitPrice ? { unitPrice } : {}) }).expect(201);
  const issue = (days: number, qty: string, project = projectId) =>
    post('/movements/issue', { projectId: project, itemId, qty, occurredAt: daysAgo(days) }).expect(201);

  /** A movement written with the admin client: no write-path checks, no valuation. */
  const raw = (data: Record<string, unknown>) =>
    ctx.owner.movement.create({
      data: { companyId, projectId, itemId, createdById: smUserId, type: 'RECEIPT', direction: 'IN', qty: '1', occurredAt: new Date(), ...data } as never,
    });

  beforeEach(async () => {
    await resetDb(ctx);
    const email = 'founder@example.com';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Company', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    companyId = signup.body.company.id;
    const login = await http()
      .post('/auth/login')
      .send({ identifier: email, password: PASSWORD, deviceId: 'device-founder' })
      .expect(200);
    founderToken = login.body.accessToken;

    projectId = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;
    otherProjectId = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
    const sm = await newUser('STORES_MANAGER', projectId);
    smToken = sm.token;
    smUserId = sm.id;
    skToken = (await newUser('STOREKEEPER', projectId)).token;
    accToken = (await newUser('ACCOUNTANT', projectId)).token;

    const categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }).expect(201)).body.id;
    itemId = (await post('/catalog/items', { code: 'CEM-01', nameEn: 'Cement 50kg', categoryId, unit: 'bag' }).expect(201)).body.id;
  });

  describe('the ledger', () => {
    it('returns every movement with a running balance computed from the replay', async () => {
      await receipt(5, '100', '800');
      await issue(4, '30');
      await receipt(3, '50', '900');

      const res = await card(`?projectId=${projectId}`).expect(200);
      // M15 Task 13 (C8, D-129): the answer parses strictly with the shared schema.
      itemCardResponseSchema.parse(res.body);

      const rows = res.body.rows as CardRow[];
      expect(rows.map((r) => r.type)).toEqual(['RECEIPT', 'ISSUE', 'RECEIPT']);
      // 70 on hand at an average of 800 (value 56000), then 50 more at 900: 101000 / 120.
      expect(rows.map((r) => r.runningBalance)).toEqual([
        { qty: '100', avgCost: '800', value: '80000' },
        { qty: '70', avgCost: '800', value: '56000' },
        { qty: '120', avgCost: '841.6667', value: '101000' },
      ]);
      expect(rows[1]).toMatchObject({ unitCost: '800', totalValue: '24000', voided: false, inBalance: true, negative: false });
      expect(res.body.balance).toEqual({ qty: '120', avgCost: '841.6667', value: '101000', provisional: false });
      expect(res.body.pricePendingCount).toBe(0);
      expect(res.body.nextCursor).toBeNull();
    });

    it('returns the entered price as unitPrice and the replay output as unitCost on an opening balance', async () => {
      await post('/movements/opening-balance', { projectId, itemId, qty: '10', unitCost: '100', occurredAt: daysAgo(5) }).expect(201);

      const [row] = (await card(`?projectId=${projectId}`).expect(200)).body.rows as CardRow[];

      expect(row).toMatchObject({ type: 'OPENING_BALANCE', unitPrice: '100', unitCost: '100', totalValue: '1000' });
    });

    it('carries the expiryDate of a receipt as its calendar day, and null where there is none', async () => {
      await raw({ expiryDate: new Date('2030-01-10T00:00:00Z'), occurredAt: new Date(daysAgo(3)) });
      await raw({ occurredAt: new Date(daysAgo(2)) });

      const rows = (await card(`?projectId=${projectId}`).expect(200)).body.rows as (CardRow & { expiryDate: string | null })[];

      expect(rows.map((r) => r.expiryDate)).toEqual(['2030-01-10', null]);
    });

    it('carries the stored custom field values of a movement, and null where there are none', async () => {
      await raw({ customFields: { gate: 'North' }, occurredAt: new Date(daysAgo(3)) });
      await raw({ occurredAt: new Date(daysAgo(2)) });

      const body = (await card(`?projectId=${projectId}`).expect(200)).body;
      const rows = itemCardResponseSchema.parse(body).rows;

      expect(rows.map((r) => r.customFields)).toEqual([{ gate: 'North' }, null]);
    });

    it('is not a write: stored valuation is neither refreshed nor repaired by reading', async () => {
      await receipt(5, '10', '100');
      // Make the stored numbers disagree with the ledger. A read that recomputed would repair them.
      await ctx.owner.movement.updateMany({ data: { unitCost: '1', totalValue: '1' } });
      await ctx.owner.itemBalance.updateMany({ data: { qty: '999' } });

      const res = await card(`?projectId=${projectId}`).expect(200);

      expect(res.body.rows[0]).toMatchObject({ unitCost: '100', totalValue: '1000' });
      expect(res.body.balance.qty).toBe('10');
      const stored = await ctx.owner.movement.findFirstOrThrow({ where: { companyId } });
      expect(stored.unitCost!.toString()).toBe('1');
      expect((await ctx.owner.itemBalance.findFirstOrThrow({ where: { companyId } })).qty.toString()).toBe('999');
    });
  });

  describe('pagination and windows', () => {
    it('continues the running balance across page boundaries, where client-side accumulation cannot', async () => {
      // 25 movements: every fifth is an issue of 4, the rest receipts of 10.
      const expected: string[] = [];
      let qty = 0;
      for (let i = 0; i < 25; i++) {
        if (i % 5 === 4) {
          await issue(30 - i, '4');
          qty -= 4;
        } else {
          await receipt(30 - i, '10', '100');
          qty += 10;
        }
        expected.push(String(qty));
      }

      const p1 = (await card(`?projectId=${projectId}&limit=10`).expect(200)).body;
      expect(p1.rows).toHaveLength(10);
      expect(p1.nextCursor).not.toBeNull();
      const p2 = (await card(`?projectId=${projectId}&limit=10&cursor=${encodeURIComponent(p1.nextCursor)}`).expect(200)).body;
      expect(p2.rows).toHaveLength(10);
      const p3 = (await card(`?projectId=${projectId}&limit=10&cursor=${encodeURIComponent(p2.nextCursor)}`).expect(200)).body;
      expect(p3.rows).toHaveLength(5);
      expect(p3.nextCursor).toBeNull();

      const seen = [...p1.rows, ...p2.rows, ...p3.rows] as CardRow[];
      expect(seen.map((r) => r.runningBalance!.qty)).toEqual(expected);
      // The boundary itself: page 2's first row is page 1's last row plus its own movement (row 11 is a receipt of 10).
      expect(p1.rows[9].runningBalance.qty).toBe(expected[9]);
      expect(p2.rows[0].runningBalance.qty).toBe(String(Number(expected[9]) + 10));
      expect(new Set(seen.map((r) => r.id)).size).toBe(25);
      // The closing balance describes the whole ledger on every page, not the page.
      for (const page of [p1, p2, p3]) expect(page.balance.qty).toBe(expected[24]);
    });

    it('opens a window mid-ledger at the balance carried into it, and keeps the running balance', async () => {
      await receipt(10, '100', '800'); // 100
      await issue(8, '30'); // 70
      await receipt(6, '20', '900'); // 90 @ (56000 + 18000) / 90
      await issue(4, '10'); // 80

      const mid = (await card(`?projectId=${projectId}&from=${dayAgo(7)}&to=${dayAgo(5)}`).expect(200)).body;

      expect(mid.rows).toHaveLength(1);
      expect(mid.openingBalance).toEqual({ qty: '70', avgCost: '800', value: '56000' });
      expect(mid.rows[0].runningBalance.qty).toBe('90');
      expect(mid.balance).toMatchObject({ qty: '90' });

      const all = (await card(`?projectId=${projectId}`).expect(200)).body;
      expect(all.openingBalance).toEqual({ qty: '0', avgCost: '0', value: '0' });
    });

    it('includes a movement exactly on the window boundaries, and carries the closing balance past an empty window', async () => {
      await receipt(10, '100', '800');
      await issue(8, '30');
      await receipt(6, '20', '900');

      const edge = (await card(`?projectId=${projectId}&from=${dayAgo(8)}&to=${dayAgo(8)}`).expect(200)).body;
      expect(edge.rows.map((r: CardRow) => r.type)).toEqual(['ISSUE']);
      expect(edge.openingBalance.qty).toBe('100');
      expect(edge.balance.qty).toBe('70');

      const after = (await card(`?projectId=${projectId}&from=${dayAgo(1)}`).expect(200)).body;
      expect(after.rows).toEqual([]);
      expect(after.openingBalance.qty).toBe('90');
      expect(after.balance.qty).toBe('90');
    });
  });

  // D-024: the window's days are the company's, resolved on the server in its timezone.
  describe('the window is counted in the company timezone', () => {
    // 22:30Z on the 18th is 01:30 on the 19th in Nairobi (UTC+3), and still the 18th in UTC.
    const lateEvening = new Date('2026-11-18T22:30:00Z');
    const windowRows = async () =>
      ((await card(`?projectId=${projectId}&from=2026-11-19&to=2026-11-19`).expect(200)).body.rows as CardRow[]).map((r) => r.id);

    it('includes a row in the Nairobi day it falls on, and excludes it for a UTC company', async () => {
      const row = await raw({ occurredAt: lateEvening, unitPrice: '10' });
      expect((await ctx.owner.company.findUniqueOrThrow({ where: { id: companyId } })).timezone).toBe('Africa/Nairobi');
      expect(await windowRows()).toEqual([row.id]);

      await ctx.owner.company.update({ where: { id: companyId }, data: { timezone: 'UTC' } });
      expect(await windowRows()).toEqual([]);
      const utcDay = (await card(`?projectId=${projectId}&from=2026-11-18&to=2026-11-18`).expect(200)).body.rows as CardRow[];
      expect(utcDay.map((r) => r.id)).toEqual([row.id]);
    });
  });

  describe('provisional balances (section 7.3)', () => {
    it('marks the balance provisional while a price is pending, and clears it when the price is entered', async () => {
      await receipt(5, '100', '800');
      const pending = (await receipt(4, '50')).body;

      const before = (await card(`?projectId=${projectId}`).expect(200)).body;
      expect(before.pricePendingCount).toBe(1);
      expect(before.balance).toMatchObject({ qty: '150', provisional: true });
      expect(before.rows[1]).toMatchObject({ pricePending: true });
      // Fix round 1 (M9): GET /stock/balance has its own strict schema, with the in-transit quantity.
      expect(stockBalanceLookupSchema.parse((await balance(`&projectId=${projectId}`).expect(200)).body).provisional).toBe(true);

      await http().patch(`/movements/${pending.id}/price`).set('authorization', `Bearer ${accToken}`).send({ unitPrice: '900' }).expect(200);

      const after = (await card(`?projectId=${projectId}`).expect(200)).body;
      expect(after.pricePendingCount).toBe(0);
      expect(after.balance.provisional).toBe(false);
      expect((await balance(`&projectId=${projectId}`).expect(200)).body.provisional).toBe(false);
    });
  });

  describe('messy ledgers are rendered, not refused (section 14)', () => {
    it('renders a ledger that goes below zero with the offending row flagged', async () => {
      await raw({ type: 'RECEIPT', direction: 'IN', qty: '10', unitPrice: '100', occurredAt: new Date(daysAgo(3)) });
      const over = await raw({ type: 'ISSUE', direction: 'OUT', qty: '25', occurredAt: new Date(daysAgo(2)) });
      await raw({ type: 'RECEIPT', direction: 'IN', qty: '20', unitPrice: '100', occurredAt: new Date(daysAgo(1)) });

      const res = await card(`?projectId=${projectId}`).expect(200);

      const rows = res.body.rows as CardRow[];
      expect(rows.map((r) => [r.runningBalance!.qty, r.negative])).toEqual([
        ['10', false],
        ['-15', true],
        ['5', false],
      ]);
      expect(rows[1]!.id).toBe(over.id);
    });

    it('keeps voided movements and their VOID rows visible, struck through, and out of the balance', async () => {
      await raw({ type: 'RECEIPT', direction: 'IN', qty: '10', unitPrice: '100', occurredAt: new Date(daysAgo(4)) });
      const wrong = await raw({ type: 'RECEIPT', direction: 'IN', qty: '5', unitPrice: '100', occurredAt: new Date(daysAgo(3)), voided: true });
      const reversal = await raw({ type: 'VOID', direction: 'OUT', qty: '5', reason: 'Entered against the wrong item', voidsMovementId: wrong.id, occurredAt: new Date(daysAgo(2)) });
      await raw({ type: 'RECEIPT', direction: 'IN', qty: '2', unitPrice: '100', occurredAt: new Date(daysAgo(1)) });

      const res = await card(`?projectId=${projectId}`).expect(200);

      const rows = res.body.rows as CardRow[];
      expect(rows).toHaveLength(4);
      expect(rows.map((r) => r.id)).toContain(wrong.id);
      expect(rows.map((r) => r.id)).toContain(reversal.id);
      const struck = rows.find((r) => r.id === wrong.id)!;
      expect(struck).toMatchObject({ voided: true, inBalance: false, runningBalance: null });
      expect(rows.find((r) => r.id === reversal.id)).toMatchObject({ type: 'VOID', voided: false, inBalance: false, runningBalance: null });
      expect(rows.filter((r) => r.inBalance).map((r) => r.runningBalance!.qty)).toEqual(['10', '12']);
      expect(res.body.balance.qty).toBe('12');
    });

    it('treats a movement targeted by a live VOID as voided even if its own flag was never set', async () => {
      await raw({ type: 'RECEIPT', direction: 'IN', qty: '10', unitPrice: '100', occurredAt: new Date(daysAgo(4)) });
      const target = await raw({ type: 'RECEIPT', direction: 'IN', qty: '5', unitPrice: '100', occurredAt: new Date(daysAgo(3)) });
      await raw({ type: 'VOID', direction: 'OUT', qty: '5', reason: 'Entered twice', voidsMovementId: target.id, occurredAt: new Date(daysAgo(2)) });

      const res = await card(`?projectId=${projectId}`).expect(200);

      expect((res.body.rows as CardRow[]).find((r) => r.id === target.id)).toMatchObject({ voided: true, inBalance: false });
      expect(res.body.balance.qty).toBe('10');
    });

    it('carries the void reason, the replacement, the transfer and the author of each row, with the reader’s actions (D-020)', async () => {
      const wrong = await raw({ type: 'RECEIPT', direction: 'IN', qty: '5', unitPrice: '100', occurredAt: new Date(daysAgo(3)), voided: true });
      const reversal = await raw({ type: 'VOID', direction: 'OUT', qty: '5', reason: 'Wrong quantity', voidsMovementId: wrong.id, occurredAt: new Date(daysAgo(3)) });
      const fixed = await raw({ type: 'RECEIPT', direction: 'IN', qty: '4', unitPrice: '100', occurredAt: new Date(daysAgo(3)), replacesMovementId: wrong.id });
      const transfer = await ctx.owner.transfer.create({
        data: { companyId, fromProjectId: projectId, toProjectId: otherProjectId, occurredAt: new Date(daysAgo(1)), dispatchedById: smUserId },
      });
      const line = await ctx.owner.transferLine.create({ data: { companyId, transferId: transfer.id, itemId, sentQty: '1' } });
      const out = await raw({ type: 'TRANSFER_OUT', direction: 'OUT', qty: '1', occurredAt: new Date(daysAgo(1)), transferLineId: line.id });

      // Voided, VOID, replacement and transfer rows all parse strictly with the shared schema (M15 Task 13, D-129).
      const rows = new Map(itemCardResponseSchema.parse((await card(`?projectId=${projectId}`).expect(200)).body).rows.map((r) => [r.id, r]));

      expect(rows.get(wrong.id)).toMatchObject({ voided: true, voidReason: 'Wrong quantity', transferId: null });
      expect(rows.get(fixed.id)).toMatchObject({ voided: false, voidReason: null });
      expect(rows.get(out.id)).toMatchObject({ transferId: transfer.id });
      // A stores manager may void and correct any live entry row, and nothing else.
      expect(rows.get(fixed.id)!.actions).toEqual({ void: true, correct: true, requestEdit: false });
      for (const id of [wrong.id, reversal.id, out.id]) {
        expect(rows.get(id)!.actions).toEqual({ void: false, correct: false, requestEdit: false });
      }
    });
  });

  describe('scope (section 4)', () => {
    beforeEach(async () => {
      await receipt(5, '100', '800');
      await receipt(4, '50', '900', otherProjectId);
    });

    it('shows a STOREKEEPER their home project, and refuses another project', async () => {
      const own = (await card(`?projectId=${projectId}`, itemId, skToken).expect(200)).body;
      expect(own.rows).toHaveLength(1);
      expect(own.rows[0].projectId).toBe(projectId);
      expect(own.balance.qty).toBe('100');

      const res = await card(`?projectId=${otherProjectId}`, itemId, skToken).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.FORBIDDEN);
      // Without the request id: it is random, and one in some dozens holds the same three digits.
      expect(JSON.stringify({ ...res.body, requestId: undefined })).not.toContain('900');
    });

    it('refuses the consolidated view to a STOREKEEPER and an ACCOUNTANT rather than narrowing it silently', async () => {
      for (const token of [skToken, accToken]) {
        expect((await card('', itemId, token).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
        expect((await balance('', token).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
      }
    });

    it('consolidates across projects for a STORES_MANAGER and for MANAGEMENT when no projectId is given', async () => {
      await issue(3, '30'); // project A: 70
      const management = (await newUser('MANAGEMENT', null)).token;

      for (const token of [smToken, management]) {
        const res = (await card('', itemId, token).expect(200)).body;
        const rows = res.rows as CardRow[];
        expect(rows.map((r) => r.projectId)).toEqual([projectId, otherProjectId, projectId]);
        // 100 + 50 = 150 across both sites, then 30 out of A. (80000 + 45000) / 150, then 101000 / 120.
        expect(rows.map((r) => r.runningBalance)).toEqual([
          { qty: '100', avgCost: '800', value: '80000' },
          { qty: '150', avgCost: '833.3333', value: '125000' },
          { qty: '120', avgCost: '841.6667', value: '101000' },
        ]);
        expect(res.balance).toEqual({ qty: '120', avgCost: '841.6667', value: '101000', provisional: false });
      }
      expect((await balance('', smToken).expect(200)).body).toEqual({ qty: '120', avgCost: '841.6667', value: '101000', provisional: false, inTransitQty: '0' });
    });

    it('returns 404 for a project that does not exist, to a company-wide role', async () => {
      const res = await card('?projectId=00000000-0000-4000-8000-000000000001').expect(404);
      expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
    });
  });

  // D-033: the item card as a PDF, from the card's own answer, with the card's query and scope.
  describe('GET /items/:itemId/card.pdf', () => {
    const cardPdf = async (query: string, t = smToken) => {
      const res = await get(`/items/${itemId}/card.pdf${query}`, t)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      return { res, body: res.body as Buffer };
    };

    it('prints every movement with the running balance and the closing balance the card shows', async () => {
      await receipt(5, '100', '800');
      await issue(4, '30');
      await receipt(3, '50', '900');
      const json = (await card(`?projectId=${projectId}`).expect(200)).body as { balance: { qty: string; value: string } };

      // The founder signed up in English.
      const { res, body } = await cardPdf(`?projectId=${projectId}`, founderToken);
      expect(res.headers['content-type']).toBe('application/pdf');
      // C27 (D-130): the item code, then the project's ASCII slug, then the company day.
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="item-card-CEM-01_Site-A_\d{4}-\d{2}-\d{2}\.pdf"$/);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(body.subarray(0, 4).toString('latin1')).toBe('%PDF');

      const text = readPdfText(body).text;
      expect(text).toContain('Item card');
      expect(text).toContain('CEM-01');
      expect(text).toContain('Cement 50kg');
      expect(text).toContain('Site A');
      for (const word of ['Receipt', 'Issue']) expect(text).toContain(word);
      // Running balances, row by row, then the closing balance: the card's figures, formatted.
      for (const v of ['80,000.00', '56,000.00', '101,000.00', '24,000.00', '45,000.00']) expect(text).toContain(v);
      expect(text).toContain('Closing balance');
      expect(text).toContain(formatQty(json.balance.qty, 'en'));
      expect(text).toContain(formatMoney(json.balance.value, 'en'));
    });

    it('follows the reader language: Arabic labels and movement types', async () => {
      await receipt(5, '10', '100');
      await issue(4, '3');
      await ctx.owner.user.update({ where: { id: smUserId }, data: { locale: 'ar' } });
      const { rtlRuns, text } = readPdfText((await cardPdf(`?projectId=${projectId}`)).body);
      expect(rtlRuns).toContain('بطاقة الصنف');
      expect(rtlRuns).toContain('استلام');
      expect(rtlRuns).toContain('صرف');
      expect(rtlRuns).toContain('الرصيد الختامي');
      expect(text).toContain('700.00');
    });

    it('keeps the card scope: 403 for a storekeeper on another project or the consolidated card', async () => {
      await receipt(5, '10', '100');
      await get(`/items/${itemId}/card.pdf?projectId=${otherProjectId}`, skToken).expect(403);
      const refused = await get(`/items/${itemId}/card.pdf`, skToken).expect(403);
      expect(refused.headers['content-type']).toMatch(/application\/json/);
      await get(`/items/${itemId}/card.pdf`, accToken).expect(403);
      await cardPdf(`?projectId=${projectId}`, skToken);
      // The consolidated card names each row's project.
      expect(readPdfText((await cardPdf('', founderToken)).body).text).toContain('Site A');
    });

    // O7 (D-130): the card export leaves one audit row with its filters; a refused card leaves none.
    it('the item card PDF writes ITEM_CARD_EXPORTED', async () => {
      await receipt(5, '10', '100');
      const exported = () => ctx.owner.auditLog.findMany({ where: { companyId, action: 'ITEM_CARD_EXPORTED' }, orderBy: { at: 'asc' } });
      await card(`?projectId=${projectId}`).expect(200);
      expect(await exported()).toHaveLength(0);

      const { res } = await cardPdf(`?projectId=${projectId}&from=2026-01-01&to=2036-01-01`);
      const rows = await exported();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actorId: smUserId,
        entity: 'Item',
        entityId: itemId,
        after: { itemId, format: 'pdf', filters: { from: '2026-01-01', to: '2036-01-01', projectId } },
      });
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="item-card-CEM-01_Site-A_/);

      // The consolidated card names no project: none in the row, none in the filename.
      const all = await cardPdf('', founderToken);
      expect(all.res.headers['content-disposition']).toMatch(/^attachment; filename="item-card-CEM-01_\d{4}-\d{2}-\d{2}\.pdf"$/);
      expect((await exported())[1]).toMatchObject({ after: { itemId, format: 'pdf', filters: { from: null, to: null, projectId: null } } });

      await get(`/items/${itemId}/card.pdf?projectId=${otherProjectId}`, skToken).expect(403);
      jest.spyOn(app.get(ReportLimits), 'maxRows').mockReturnValue(0);
      await get(`/items/${itemId}/card.pdf?projectId=${projectId}`).expect(422);
      jest.restoreAllMocks();
      expect(await exported()).toHaveLength(2);
    });

    it('the item card PDF says Generated by <name>', async () => {
      await receipt(5, '10', '100');
      expect(readPdfText((await cardPdf(`?projectId=${projectId}`, founderToken)).body).text).toMatch(/Generated by\s*Founder/);
    });

    it('refuses a card over the report row cap with REPORT_TOO_LARGE', async () => {
      await receipt(5, '10', '100');
      await issue(4, '1');
      jest.spyOn(app.get(ReportLimits), 'maxRows').mockReturnValue(1);
      const res = await get(`/items/${itemId}/card.pdf?projectId=${projectId}`).expect(422);
      expect(res.body).toMatchObject({ code: 'REPORT_TOO_LARGE', details: { limit: 1 } });
      jest.restoreAllMocks();
    });
  });

  // C28 (D-131): the card as a workbook beside its PDF: the same printable, the same scope, the same audit.
  describe('GET /items/:itemId/card.xlsx', () => {
    const cardXlsx = async (query: string, t = smToken) => {
      const res = await get(`/items/${itemId}/card.xlsx${query}`, t)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as unknown as ArrayBuffer);
      return { res, wb };
    };
    const values = (ws: ExcelJS.Worksheet) => {
      const out: unknown[][] = [];
      ws.eachRow({ includeEmpty: true }, (row) => out.push((row.values as unknown[]).slice(1)));
      return out;
    };

    it("card.xlsx has the card's rows and closing balance; scoped roles keep the card's 403s", async () => {
      await receipt(5, '100', '800');
      await issue(4, '30');
      await receipt(3, '50', '900');
      const json = (await card(`?projectId=${projectId}`).expect(200)).body as { rows: CardRow[]; balance: { qty: string; value: string } };

      const { res, wb } = await cardXlsx(`?projectId=${projectId}`, founderToken);
      expect(res.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      // C27 (D-130): the same filename helper as the PDF.
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="item-card-CEM-01_Site-A_\d{4}-\d{2}-\d{2}\.xlsx"$/);
      expect(res.headers['cache-control']).toBe('no-store');

      const ws = wb.worksheets[0]!;
      expect(ws.name).toBe('Item card');
      const rows = values(ws);
      expect(rows[0]).toEqual(['Date', 'Type', 'In', 'Out', 'Unit cost', 'Value', 'Balance quantity', 'Balance value', 'Notes']);
      // One row per card row, the card's running balance as numbers.
      const data = rows.slice(1, 1 + json.rows.length);
      expect(data.map((r) => r[1])).toEqual(['Receipt', 'Issue', 'Receipt']);
      expect(data.map((r) => [r[6], r[7]])).toEqual(json.rows.map((r) => [Number(r.runningBalance!.qty), Number(r.runningBalance!.value)]));
      expect(data[1]![3]).toBe(30);
      // The closing balance: the card's own figure, labelled as on the PDF.
      const closing = rows.find((r) => r.includes('Closing balance'))!;
      expect(closing[6]).toBe(Number(json.balance.qty));
      expect(closing[7]).toBe(Number(json.balance.value));
      const text = rows.flat().filter((v): v is string => typeof v === 'string');
      expect(text).toContain('CEM-01 · Cement 50kg (bag)');
      expect(text.some((v) => v.startsWith('Opening balance'))).toBe(true);

      // O7 (D-130): audited as the PDF is, with format xlsx.
      const audited = await ctx.owner.auditLog.findMany({ where: { companyId, action: 'ITEM_CARD_EXPORTED' } });
      expect(audited).toHaveLength(1);
      expect(audited[0]).toMatchObject({ entity: 'Item', entityId: itemId, after: { itemId, format: 'xlsx', filters: { from: null, to: null, projectId } } });

      // The card's scope: 403 for a storekeeper on another project or on the consolidated card, and for an accountant's consolidated card.
      await get(`/items/${itemId}/card.xlsx?projectId=${otherProjectId}`, skToken).expect(403);
      await get(`/items/${itemId}/card.xlsx`, skToken).expect(403);
      await get(`/items/${itemId}/card.xlsx`, accToken).expect(403);
      await cardXlsx(`?projectId=${projectId}`, skToken);
      // The consolidated card names each row's project, and its filename none.
      const all = await cardXlsx('', founderToken);
      expect(all.res.headers['content-disposition']).toMatch(/^attachment; filename="item-card-CEM-01_\d{4}-\d{2}-\d{2}\.xlsx"$/);
      expect(values(all.wb.worksheets[0]!).flat()).toContain('Site A');
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'ITEM_CARD_EXPORTED' } })).toBe(3);

      jest.spyOn(app.get(ReportLimits), 'maxRows').mockReturnValue(1);
      expect((await get(`/items/${itemId}/card.xlsx?projectId=${projectId}`).expect(422)).body).toMatchObject({ code: 'REPORT_TOO_LARGE' });
      jest.restoreAllMocks();
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'ITEM_CARD_EXPORTED' } })).toBe(3);
    });

    it("prints what an entry recorded beside its quantity, the company's own fields included (D-237)", async () => {
      await ctx.owner.fieldDefinition.create({ data: { companyId, entity: 'MOVEMENT', key: 'truck', labelEn: 'Truck plate', type: 'TEXT' } });
      await receipt(5, '10', '100');
      await ctx.owner.movement.create({
        data: {
          companyId, projectId, itemId, type: 'RECEIPT', direction: 'IN', qty: '1', unitPrice: '100', occurredAt: new Date(Date.now() - 3_600_000),
          createdById: smUserId, supplier: 'Bamburi', docNo: 'DN-42', customFields: { truck: 'KDA 123X' },
        },
      });
      const { wb } = await cardXlsx(`?projectId=${projectId}`, founderToken);
      const rows = values(wb.worksheets[0]!);
      expect(rows[0]![2]).toBe('Details');
      expect(rows[2]![2]).toBe('Supplier: Bamburi, Delivery note: DN-42, Truck plate: KDA 123X');
    });

    it('follows the reader language: an Arabic sheet, right to left', async () => {
      await receipt(5, '10', '100');
      await ctx.owner.user.update({ where: { id: smUserId }, data: { locale: 'ar' } });
      const { wb } = await cardXlsx(`?projectId=${projectId}`);
      const ws = wb.worksheets[0]!;
      expect(ws.name).toBe('بطاقة الصنف');
      expect(ws.views[0]).toMatchObject({ rightToLeft: true });
      expect(values(ws).flat()).toContain('الرصيد الختامي');
    });
  });

  describe('NOT_FOUND', () => {
    it('returns 404 for an item in another company, on the card and the balance', async () => {
      const other = await makeTenant(app, ctx, 'other');
      const cat = await ctx.owner.category.create({ data: { companyId: other.companyId, nameEn: 'Theirs' } });
      const theirs = await ctx.owner.item.create({
        data: { companyId: other.companyId, code: 'X-1', nameEn: 'Theirs', categoryId: cat.id, unit: 'bag' },
      });

      expect((await card(`?projectId=${projectId}`, theirs.id).expect(404)).body.code).toBe(ERROR_CODES.NOT_FOUND);
      expect((await card('', theirs.id).expect(404)).body.code).toBe(ERROR_CODES.NOT_FOUND);
      expect((await get(`/stock/balance?itemId=${theirs.id}&projectId=${projectId}`).expect(404)).body.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('returns 404 for an item that does not exist', async () => {
      await card(`?projectId=${projectId}`, '00000000-0000-4000-8000-000000000001').expect(404);
    });
  });

  describe('rows of an archived project carry no actions (H-R3)', () => {
    it('offers a manager actions while the project is active, and none once it is archived', async () => {
      await receipt(3, '10', '100');
      const before = (await card(`?projectId=${projectId}`).expect(200)).body.rows[0];
      expect(before.actions).toEqual({ void: true, correct: true, requestEdit: false });

      await ctx.owner.project.update({ where: { id: projectId }, data: { status: 'ARCHIVED' } });
      const after = (await card(`?projectId=${projectId}`).expect(200)).body.rows[0];
      expect(after.actions).toEqual({ void: false, correct: false, requestEdit: false });
      // The consolidated card is the same: the row's own project decides.
      const consolidated = (await card().expect(200)).body.rows[0];
      expect(consolidated.actions).toEqual({ void: false, correct: false, requestEdit: false });
    });
  });

  describe('validation', () => {
    it.each([
      ['an impossible calendar day in from', '?from=2026-02-30'],
      ['an impossible calendar day in to', '?to=2026-13-01'],
      ['the last year the day helpers cannot step past (H-R4)', '?to=9999-12-31'],
      ['a year below 1000 (H-R4)', '?from=0999-12-31'],
    ])('rejects %s with 422 VALIDATION_FAILED, never a 500', async (_name, query) => {
      const res = await card(query).expect(422);
      expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it.each([
      ['a window that ends before it starts', () => `?from=${dayAgo(1)}&to=${dayAgo(5)}`],
      // D-024: the client sends days; where a day starts is the company's timezone, not the client's.
      ['an ISO instant instead of a day', () => `?from=${encodeURIComponent(daysAgo(1))}`],
      ['a cursor that is not one the card issued', () => '?cursor=not-a-cursor'],
      ['a limit of zero', () => '?limit=0'],
      ['a limit over the cap', () => '?limit=201'],
      ['a projectId that is not a uuid', () => '?projectId=nope'],
    ])('rejects %s with VALIDATION_FAILED', async (_name, query) => {
      const res = await card(query()).expect(422);
      expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it.each(['+275760-09-13T00:00:00.000Z', '-271821-04-20T00:00:00.000Z', '+010000-01-01T00:00:00.000Z'])(
      'rejects a cursor whose date the database cannot hold (%s) with 422, never a 500',
      async (far) => {
        await receipt(5, '10', '100');
        const now = new Date().toISOString();
        for (const instants of [[far, now], [now, far]]) {
          const cursor = Buffer.from(JSON.stringify([...instants, itemId])).toString('base64url');
          const res = await card(`?projectId=${projectId}&order=desc&cursor=${cursor}`).expect(422);
          expect(res.body).toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED, details: { fields: [{ path: 'cursor' }] } });
        }
      },
    );

    it('rejects an itemId that is not a uuid, on the card and the balance', async () => {
      await card('', 'nope').expect(422);
      await get('/stock/balance?itemId=nope').expect(422);
      await get('/stock/balance').expect(422);
    });
  });

  describe('/stock/balance', () => {
    it('returns quantity, average cost and value for one project', async () => {
      await receipt(5, '100', '800');
      await issue(4, '30');

      const res = await balance(`&projectId=${projectId}`).expect(200);

      expect(res.body).toEqual({ qty: '70', avgCost: '800', value: '56000', provisional: false, inTransitQty: '0' });
    });

    it('returns zeros, not an error, for an item with no movements', async () => {
      const res = await balance(`&projectId=${projectId}`).expect(200);

      expect(res.body).toEqual({ qty: '0', avgCost: '0', value: '0', provisional: false, inTransitQty: '0' });
    });
  });

  // M24 Task 6 (D-195): the card's opening, page and closing balances come from ledger checkpoints plus short tails. A
  // balance whose two stamps differ makes its checkpoints untrusted, and the card reads that ledger in full: the
  // untrusted bodies are the full read every case compares against.
  describe('from ledger checkpoints (M24 Task 6)', () => {
    type Body = { rows: CardRow[]; openingBalance: unknown; balance: { qty: string }; pricePendingCount: number; nextCursor: string | null };

    /** Every page of one card query, following `nextCursor`. */
    async function walk(query: string, limit: number): Promise<Body[]> {
      const bodies: Body[] = [];
      let cursor: string | null = null;
      do {
        const body = (await card(`?limit=${limit}${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`).expect(200)).body as Body;
        bodies.push(body);
        cursor = body.nextCursor;
      } while (cursor !== null);
      return bodies;
    }

    /** Every balance's checkpoints made untrusted: `updatedAt` moved off `checkpointStamp`. */
    const distrust = () => ctx.owner.$executeRaw`UPDATE item_balances SET "updatedAt" = "updatedAt" + interval '1 millisecond'`;
    const checkpointCount = () => ctx.owner.ledgerCheckpoint.count({ where: { companyId, itemId } });
    const voidMovement = (id: string) => post(`/movements/${id}/void`, { reason: 'entered by mistake' }).expect(201);

    it('a deep consolidated page from checkpoints equals the same page read in full', async () => {
      // About 30 rows over two projects, interleaved by date. Every fourth is entered back-dated, before rows already
      // saved; issues stay well inside the stock on hand.
      const ids: string[] = [];
      for (let i = 0; i < 30; i++) {
        const project = i % 2 === 0 ? projectId : otherProjectId;
        const days = i % 4 === 3 ? 40 - i : 30 - i;
        const res = i % 3 === 2 ? await issue(days, '3', project) : await receipt(days, String(10 + i), String(100 + 7 * i), project);
        ids.push(res.body.id);
      }
      await voidMovement(ids[4]!);
      expect(await checkpointCount()).toBeGreaterThan(4);

      const trusted = await walk('', 4);
      expect(trusted.length).toBeGreaterThan(5);
      expect(trusted.flatMap((b) => b.rows).map((r) => r.id)).toHaveLength(31);
      await distrust();
      const untrusted = await walk('', 4);

      expect(untrusted).toEqual(trusted);
    });

    it('reads balances from checkpoints: a corrupted checkpoint changes the answer', async () => {
      // Seven rows at K = 3: checkpoints after the 3rd and the 6th, so the closing balance resumes from the 6th.
      for (let i = 0; i < 7; i++) {
        if (i % 2 === 1) await issue(20 - i, '2');
        else await receipt(20 - i, '10', '100');
      }
      const before = (await card(`?projectId=${projectId}`).expect(200)).body as Body;
      expect(before.balance.qty).toBe('34');

      await ctx.owner.$executeRaw`UPDATE ledger_checkpoints SET qty = qty + 1000`;
      const after = (await card(`?projectId=${projectId}`).expect(200)).body as Body;

      expect(Number(after.balance.qty) - Number(before.balance.qty)).toBe(1000);
    });

    it('newest first (D-222): the same rows, balances and window figures, read from the other end', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 17; i++) {
        const project = i % 3 === 0 ? otherProjectId : projectId;
        const days = i % 5 === 4 ? 30 - i : 24 - i;
        ids.push((await (i % 4 === 3 ? issue(days, '2', project) : receipt(days, String(10 + i), String(100 + 7 * i), project))).body.id);
      }
      await voidMovement(ids[5]!);
      const all = async (query: string) => {
        const forward = await walk(query, 4);
        const back = await walk(`${query}&order=desc`, 4);
        expect(back.flatMap((b) => b.rows)).toEqual(forward.flatMap((b) => b.rows).reverse());
        for (const page of back) {
          expect({ opening: page.openingBalance, closing: page.balance }).toEqual({ opening: forward[0]!.openingBalance, closing: forward[0]!.balance });
        }
        return back;
      };
      expect((await all('')).length).toBeGreaterThan(3);
      await all(`&projectId=${projectId}`);
      await all(`&from=${dayAgo(18)}&to=${dayAgo(9)}`);
      // A window with nothing in it.
      expect(await all(`&from=${dayAgo(300)}&to=${dayAgo(290)}`)).toHaveLength(1);
    });

    it('a window and a cursor resume from checkpoints: opening, page and closing equal the full read', async () => {
      for (let i = 0; i < 20; i++) {
        if (i % 4 === 3) await issue(25 - i, '4');
        else await receipt(25 - i, String(5 + i), String(200 - 3 * i));
      }
      // The window holds rows 8 to 17 of 20, and every page after the first has a cursor.
      const query = `&projectId=${projectId}&from=${dayAgo(18)}&to=${dayAgo(9)}`;
      const trusted = await walk(query, 3);
      expect(trusted.length).toBeGreaterThan(2);
      expect(trusted[0]!.openingBalance).not.toEqual({ qty: '0', avgCost: '0', value: '0' });
      expect(trusted.flatMap((b) => b.rows)).toHaveLength(10);
      // Task 6 (a): the opening and closing balances describe the window, not the page, so every page carries page 1's.
      for (const page of trusted) {
        expect({ opening: page.openingBalance, closing: page.balance }).toEqual({ opening: trusted[0]!.openingBalance, closing: trusted[0]!.balance });
      }
      await distrust();

      expect(await walk(query, 3)).toEqual(trusted);
    });

    // Task 6 (c): the cursor is the page's last row by its stored (occurredAt, createdAt, id), the same instants a
    // findMany reads, so a page boundary never drifts by a rounding of either date.
    it("nextCursor names the page's last row by the dates findMany reads for it", async () => {
      for (let i = 0; i < 7; i++) await receipt(10 - i, '10', '100');
      const stored = await ctx.owner.movement.findMany({
        where: { companyId, itemId, projectId },
        orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, occurredAt: true, createdAt: true },
      });
      const cursorOf = (m: { id: string; occurredAt: Date; createdAt: Date }) =>
        Buffer.from(JSON.stringify([m.occurredAt.toISOString(), m.createdAt.toISOString(), m.id])).toString('base64url');

      const pages = await walk(`&projectId=${projectId}`, 3);
      expect(pages).toHaveLength(3);
      expect(pages.map((p) => p.nextCursor)).toEqual([cursorOf(stored[2]!), cursorOf(stored[5]!), null]);
      expect(pages[0]!.rows.at(-1)!.id).toBe(stored[2]!.id);
    });

    it('a VOID on a later page strikes its target on this page and leaves it out of the running balance', async () => {
      const first = (await receipt(10, '100')).body.id as string; // price pending for now
      const target = (await receipt(9, '5', '800')).body.id as string;
      await issue(8, '10');
      await receipt(7, '20', '900');
      await issue(6, '5');
      // The API dates a VOID at its target, right behind it. This one is written by the admin client four days later,
      // so it sorts last, two pages after its target and outside the first page's rows; the target's own flag is never
      // set, so only the VOID says it is voided.
      await raw({ type: 'VOID', direction: 'OUT', qty: '5', reason: 'Entered twice', voidsMovementId: target, occurredAt: new Date(daysAgo(5)) });
      // Pricing the first row replays the whole ledger (no checkpoint is before it), so the checkpoints include the VOID.
      await http().patch(`/movements/${first}/price`).set('authorization', `Bearer ${accToken}`).send({ unitPrice: '800' }).expect(200);
      expect(await checkpointCount()).toBe(1);

      const pages = await walk(`&projectId=${projectId}`, 2);

      expect(pages).toHaveLength(3);
      expect(pages[0]!.rows.map((r) => [r.id, r.voided, r.inBalance, r.runningBalance?.qty ?? null])).toEqual([
        [first, false, true, '100'],
        [target, true, false, null],
      ]);
      expect(pages[1]!.rows.map((r) => r.runningBalance!.qty)).toEqual(['90', '110']);
      expect(pages[2]!.rows.map((r) => [r.type, r.runningBalance?.qty ?? null])).toEqual([['ISSUE', '105'], ['VOID', null]]);
      expect(pages[2]!.balance.qty).toBe('105');
    });

    it("a return whose issue sorts before the page's checkpoint takes the issue's cost", async () => {
      // Ten rows with rising prices, so the average moves; checkpoints after the 3rd, 6th and 9th.
      const ids: string[] = [];
      for (let i = 0; i < 10; i++) {
        const res = i % 2 === 1 ? await issue(20 - i, '5') : await receipt(20 - i, '20', String(100 + 50 * i));
        ids.push(res.body.id);
      }
      const issued = ids[3]!;
      // Yesterday, not daysAgo(0): today at 09:00Z is in the future before 09:00 UTC, and the API refuses that.
      const returned = (
        await post('/movements/return-from-site', { projectId, itemId, qty: '2', occurredAt: daysAgo(1), returnReason: 'EXCESS', sourceMovementId: issued }).expect(201)
      ).body.id as string;

      // The return is alone on the last page; that page resumes from the checkpoint after the 9th row, past the issue.
      const pages = await walk(`&projectId=${projectId}`, 2);
      const rows = pages.flatMap((b) => b.rows);
      const last = pages.at(-1)!.rows;
      expect(last.map((r) => r.id)).toEqual([returned]);
      const issueRow = rows.find((r) => r.id === issued)!;

      expect(last[0]!.unitCost).toBe(issueRow.unitCost);
      // Not vacuous: the average just before the return is a different number.
      expect(rows.at(-2)!.runningBalance!.avgCost).not.toBe(issueRow.unitCost);
      const stored = await ctx.owner.movement.findUniqueOrThrow({ where: { id: returned } });
      expect(stored.unitCost!.toString()).toBe(issueRow.unitCost);
    });
  });

  describe('performance (section 13: item card for 10k movements < 2 s)', () => {
    it('serves a 10,000-movement ledger inside the target, with a correct closing balance', async () => {
      // 7,500 receipts of 10 and 2,500 issues of 5 (every fourth): 75,000 - 12,500 on hand.
      await ctx.owner.$executeRaw`
        INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty, "unitPrice", "occurredAt", "createdById")
        SELECT gen_random_uuid(), ${companyId}::uuid, ${projectId}::uuid, ${itemId}::uuid,
               CASE WHEN i % 4 = 3 THEN 'ISSUE'::"MovementType" ELSE 'RECEIPT'::"MovementType" END,
               CASE WHEN i % 4 = 3 THEN 'OUT'::"MovementDirection" ELSE 'IN'::"MovementDirection" END,
               CASE WHEN i % 4 = 3 THEN 5 ELSE 10 END,
               CASE WHEN i % 4 = 3 THEN NULL ELSE 100 + (i % 7) END,
               now() - make_interval(mins => 10000 - i), ${smUserId}::uuid
        FROM generate_series(0, 9999) AS i`;

      const started = process.hrtime.bigint();
      const res = await card(`?projectId=${projectId}&limit=200`).expect(200);
      const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
      // eslint-disable-next-line no-console
      console.log(`item card, 10,000 movements, first page of 200: ${elapsedMs.toFixed(0)} ms`);

      expect(res.body.balance.qty).toBe('62500');
      expect(res.body.rows).toHaveLength(200);
      expect(res.body.nextCursor).not.toBeNull();
      expect(elapsedMs).toBeLessThan(2000);
    });
  });
});
