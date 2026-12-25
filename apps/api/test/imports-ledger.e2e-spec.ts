import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import {
  addDays,
  bilingualCustomHeader,
  bilingualHeader,
  dayInZone,
  ERROR_CODES,
  EXAMPLE_MARKER,
  IMPORT_TEMPLATES,
  zonedDayBounds,
  type ImportIssue,
  type RoleValue,
} from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant, type Tenant } from './helpers/tenants';

/**
 * The MOVEMENTS pipeline end to end (D-041, D-042, D-043): the file's order within a day, mixed
 * date cells, the negative warning acknowledged at commit (A3), the parity of the bulk write with
 * the row-by-row path (A4), and a commit after the catalog changed (Review Focus 5).
 *
 * Columns: date, type, itemCode, qty, unitPrice, supplier, docNo, expiryDate, block, floor,
 * apartment, element, supervisor, returnReason, note (+ MOVEMENT custom fields).
 */

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const TZ = 'Africa/Nairobi';
const COLUMNS = IMPORT_TEMPLATES.MOVEMENTS.columns;
const col = (key: string) => COLUMNS.findIndex((c) => c.key === key);

async function workbook(rows: unknown[][], extraHeaders: string[] = []): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('data');
  ws.addRow([...COLUMNS.map((c) => bilingualHeader(c)), ...extraHeaders]);
  ws.addRow([EXAMPLE_MARKER, ...COLUMNS.slice(1).map((c) => c.example)]);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** One data row from named cells; every other column blank. */
function row(cells: Record<string, unknown>, custom: unknown[] = []): unknown[] {
  const out: unknown[] = COLUMNS.map(() => null);
  for (const [key, value] of Object.entries(cells)) {
    const i = col(key);
    if (i < 0) throw new Error(`no column ${key}`);
    out[i] = value;
  }
  return [...out, ...custom];
}

/** An Excel 1900-system serial for a calendar day. */
const serial = (day: string) => (Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86_400_000;
/** A company day as the template's day-first text, `d/m/yyyy`. */
const dmy = (day: string) => `${+day.slice(8, 10)}/${+day.slice(5, 7)}/${day.slice(0, 4)}`;
const startOf = (day: string) => zonedDayBounds(day, TZ).start.getTime();

const pick = (issues: ImportIssue[]) => issues.map((i) => ({ row: i.row, column: i.column, code: i.code, severity: i.severity }));

describe('imports: MOVEMENTS, the negative warning and the commit path (D-041 to D-043)', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let a: Tenant;
  let sm: string;
  let cem: { id: string };
  let til: { id: string };

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const server = () => app.getHttpServer();
  const auth = (t: string) => ({ authorization: `Bearer ${t}` });
  const upload = (file: Buffer, projectId = a.projectId) =>
    request(server()).post('/imports').set(auth(sm)).field('kind', 'MOVEMENTS').field('projectId', projectId).attach('file', file, { filename: 'moves.xlsx', contentType: XLSX });
  const commit = (id: string, body: Record<string, unknown> = {}) => request(server()).post(`/imports/${id}/commit`).set(auth(sm)).send(body);
  const post = (path: string, body: Record<string, unknown>) => request(server()).post(path).set(auth(sm)).send(body);
  const card = async (itemId: string) => {
    const res = await request(server()).get(`/items/${itemId}/card`).query({ projectId: a.projectId }).set(auth(sm)).expect(200);
    return res.body.rows as { id: string; type: string; qty: string; pricePending: boolean; negative: boolean; occurredAt: string; element: string | null; runningBalance: { qty: string } }[];
  };
  const movements = (itemId?: string) =>
    ctx.owner.movement.findMany({
      where: { companyId: a.companyId, ...(itemId ? { itemId } : {}) },
      orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
  const today = () => dayInZone(new Date(), TZ);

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

  beforeEach(async () => {
    await resetDb(ctx);
    a = await makeTenant(app, ctx, 'impled-a');
    sm = await roleToken(a, 'STORES_MANAGER');
    const cat = await ctx.owner.category.create({ data: { companyId: a.companyId, nameEn: 'General' } });
    cem = await ctx.owner.item.create({ data: { companyId: a.companyId, code: 'CEM-001', nameEn: 'Cement', categoryId: cat.id, unit: 'bag' } });
    til = await ctx.owner.item.create({ data: { companyId: a.companyId, code: 'TIL-002', nameEn: 'Tile', categoryId: cat.id, unit: 'box' } });
    await ctx.owner.projectListEntry.create({ data: { companyId: a.companyId, projectId: a.projectId, kind: 'ELEMENT', value: 'Slab' } });
  });

  describe('Step 1: rows, order and refusals', () => {
    it('commits the file order within a day at day start + N ms, from mixed date cells', async () => {
      const day = '2026-08-21';
      const file = await workbook([
        // A Date-typed cell, a serial number and day-first text all name 21 August 2026.
        row({ date: new Date(Date.UTC(2026, 7, 21)), type: 'RECEIPT', itemCode: 'CEM-001', qty: 10 }),
        row({ date: serial(day), type: 'صرف', itemCode: 'cem-001', qty: '4', element: 'slab' }),
        row({ date: '21/8/26', type: 'issue', itemCode: 'CEM-001', qty: '٣', supervisor: 'Ali' }),
        // The second ledger: Eastern-digit text date, an English label, and an adjustment out the next day.
        row({ date: '٢١/٨/٢٠٢٦', type: 'Receipt', itemCode: 'TIL-002', qty: 5, unitPrice: '12.5', supplier: 'Al Noor', docNo: 'DN-1' }),
        row({ date: '22/8/2026', type: 'ADJUSTMENT_OUT', itemCode: 'TIL-002', qty: '1', note: 'broken in store' }),
      ]);
      const up = await upload(file).expect(201);
      expect(up.body).toMatchObject({ status: 'VALIDATED', issues: [] });

      const done = await commit(up.body.id).expect(200);
      expect(done.body).toMatchObject({ status: 'COMMITTED', summary: { movements: 5, pricePending: 1 } });
      expect(await ctx.owner.auditLog.count({ where: { companyId: a.companyId, action: 'IMPORT_COMMITTED' } })).toBe(1);
      expect(await ctx.owner.auditLog.count({ where: { companyId: a.companyId, action: 'MOVEMENT_CREATED' } })).toBe(0);

      const cemRows = await movements(cem.id);
      expect(cemRows.map((m) => [m.type, m.qty.toString(), m.occurredAt.getTime() - startOf(day)])).toEqual([
        ['RECEIPT', '10', 1],
        ['ISSUE', '4', 2],
        ['ISSUE', '3', 3],
      ]);
      expect(cemRows[1]).toMatchObject({ element: 'Slab', direction: 'OUT' });
      expect(cemRows[2]).toMatchObject({ supervisor: 'Ali' });
      const tilRows = await movements(til.id);
      expect(tilRows.map((m) => [m.type, m.direction, m.qty.toString(), m.occurredAt.getTime()])).toEqual([
        ['RECEIPT', 'IN', '5', startOf(day) + 4],
        ['ADJUSTMENT', 'OUT', '1', startOf('2026-08-22') + 5],
      ]);
      expect(tilRows[0]).toMatchObject({ supplier: 'Al Noor', docNo: 'DN-1', pricePending: false });
      expect(tilRows[0]!.unitPrice?.toString()).toBe('12.5');
      expect(tilRows[1]).toMatchObject({ reason: 'broken in store' });

      const view = await card(cem.id);
      expect(view.map((r) => [r.type, r.runningBalance.qty, r.pricePending, r.negative])).toEqual([
        ['RECEIPT', '10', true, false],
        ['ISSUE', '6', false, false],
        ['ISSUE', '3', false, false],
      ]);
      const balance = await ctx.owner.itemBalance.findFirst({ where: { companyId: a.companyId, itemId: til.id } });
      expect(balance?.qty.toString()).toBe('4');
    });

    it('imported rows sit at the start of their day, before a movement entered that day (D-043)', async () => {
      const day = addDays(today(), -6);
      const existing = await post('/movements/receipt', { projectId: a.projectId, itemId: cem.id, qty: '7', unitPrice: '1', occurredAt: `${day}T09:00:00.000Z` }).expect(201);
      const res = await upload(
        await workbook([
          row({ date: dmy(day), type: 'RECEIPT', itemCode: 'CEM-001', qty: 1, unitPrice: 1 }),
          row({ date: dmy(day), type: 'RECEIPT', itemCode: 'CEM-001', qty: 2, unitPrice: 1 }),
          row({ date: dmy(day), type: 'RECEIPT', itemCode: 'TIL-002', qty: 3, unitPrice: 1 }),
          row({ date: dmy(day), type: 'ISSUE', itemCode: 'TIL-002', qty: 1 }),
        ]),
      ).expect(201);
      expect(res.body).toMatchObject({ status: 'VALIDATED', issues: [] });
      await commit(res.body.id).expect(200);
      const view = await card(cem.id);
      expect(view.map((r) => [r.qty, r.runningBalance.qty])).toEqual([
        ['1', '1'],
        ['2', '3'],
        ['7', '10'],
      ]);
      expect(view[2]!.id).toBe(existing.body.id);
    });

    it('reports bad dates, types, reasons, tags and items, each on its cell', async () => {
      const future = dmy(addDays(today(), 2));
      const res = await upload(
        await workbook([
          row({ date: '21/8//26', type: 'RECEIPT', itemCode: 'CEM-001', qty: 1 }),
          row({ date: 'RETURN', type: 'RECEIPT', itemCode: 'CEM-001', qty: 1 }),
          row({ date: future, type: 'RECEIPT', itemCode: 'CEM-001', qty: 1 }),
          row({ date: '21/8/26', type: 'TRANSFER_IN', itemCode: 'CEM-001', qty: 1 }),
          row({ date: '21/8/26', type: 'RETURN_TO_SUPPLIER', itemCode: 'CEM-001', qty: 1 }),
          row({ date: '21/8/26', type: 'ISSUE', itemCode: 'CEM-001', qty: 1, element: 'Beam' }),
          row({ date: '21/8/26', type: 'ISSUE', itemCode: 'NOPE-1', qty: 1 }),
          row({ date: '21/8/26', type: 'RETURN_FROM_SITE', itemCode: 'TIL-002', qty: 1, returnReason: 'other' }),
          row({ date: '21/8/26', type: 'ADJUSTMENT_IN', itemCode: 'TIL-002', qty: '0', note: 'found' }),
          // A value the type does not store: reported as ignored, not dropped in silence.
          row({ date: '21/8/26', type: 'RECEIPT', itemCode: 'TIL-002', qty: 2, unitPrice: 3, supervisor: 'Ali' }),
        ]),
      ).expect(201);
      expect(res.body.status).toBe('INVALID');
      expect(pick(res.body.issues)).toEqual([
        { row: 3, column: 'date', code: 'AMBIGUOUS_DATE', severity: 'ERROR' },
        { row: 4, column: 'date', code: 'INVALID_DATE', severity: 'ERROR' },
        { row: 5, column: 'date', code: 'DATE_IN_FUTURE', severity: 'ERROR' },
        { row: 6, column: 'type', code: 'INVALID_VALUE', severity: 'ERROR' },
        { row: 7, column: 'returnReason', code: 'INVALID_VALUE', severity: 'ERROR' },
        { row: 8, column: 'element', code: 'TAG_NOT_IN_LIST', severity: 'ERROR' },
        { row: 9, column: 'itemCode', code: 'UNKNOWN_ITEM', severity: 'ERROR' },
        { row: 10, column: 'note', code: 'INVALID_VALUE', severity: 'ERROR' },
        { row: 11, column: 'qty', code: 'INVALID_VALUE', severity: 'ERROR' },
        { row: 12, column: 'supervisor', code: 'NOT_FOR_TYPE', severity: 'WARNING' },
      ]);
      expect(res.body.issues[5].detail).toEqual({ list: 'ELEMENT' });
      expect(res.body.issues[9].detail).toEqual({ type: 'RECEIPT' });
    });

    it('commits returns and an adjustment in with their own columns, valued at the running average', async () => {
      const day = '2026-08-21';
      const res = await upload(
        await workbook([
          row({ date: day, type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: 4 }),
          row({ date: day, type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '6' }),
          row({ date: day, type: 'Return from site', itemCode: 'CEM-001', qty: 2, returnReason: 'excess' }),
          row({ date: day, type: 'مرتجع إلى المورد', itemCode: 'CEM-001', qty: 3, returnReason: 'OTHER', note: 'wrong size', supplier: 'S1', docNo: 'RT-9' }),
          row({ date: day, type: 'ADJUSTMENT_IN', itemCode: 'CEM-001', qty: 1, unitPrice: 24, note: 'found in yard' }),
          row({ date: day, type: 'RECEIPT', itemCode: 'TIL-002', qty: 3, unitPrice: 2 }),
          row({ date: day, type: 'تسوية واردة', itemCode: 'TIL-002', qty: 1, note: 'recount' }),
        ]),
      ).expect(201);
      // The days the file covers, for the preview (D-217).
      expect(res.body).toMatchObject({ status: 'VALIDATED', issues: [], summary: { firstDay: day, lastDay: day } });
      await commit(res.body.id).expect(200);

      const [r1, r2, back, out, adj] = await movements(cem.id);
      expect([r1, r2].map((m) => m!.unitCost?.toString())).toEqual(['4', '6']);
      // 20 at an average of 5: the return enters at 5, from neither receipt's price (D-019's fallback).
      expect(back).toMatchObject({ type: 'RETURN_FROM_SITE', direction: 'IN', returnReason: 'EXCESS', returnNote: null, sourceMovementId: null });
      expect(back!.unitCost?.toString()).toBe('5');
      expect(out).toMatchObject({ type: 'RETURN_TO_SUPPLIER', direction: 'OUT', returnReason: 'OTHER', returnNote: 'wrong size', supplier: 'S1', docNo: 'RT-9' });
      expect(out!.unitCost?.toString()).toBe('5');
      expect(adj).toMatchObject({ type: 'ADJUSTMENT', direction: 'IN', reason: 'found in yard', pricePending: false });
      expect(adj!.unitPrice?.toString()).toBe('24');

      const balance = async (itemId: string) => {
        const b = await ctx.owner.itemBalance.findFirstOrThrow({ where: { companyId: a.companyId, projectId: a.projectId, itemId } });
        return [b.qty.toString(), b.avgCost.toString(), b.value.toString()];
      };
      // 19 at 5 plus 1 at 24: 20 at 5.95.
      expect(await balance(cem.id)).toEqual(['20', '5.95', '119']);
      // An adjustment in without a price enters at the running average.
      const [, tilAdj] = await movements(til.id);
      expect(tilAdj).toMatchObject({ type: 'ADJUSTMENT', direction: 'IN', reason: 'recount', unitPrice: null });
      expect(await balance(til.id)).toEqual(['4', '2', '8']);
    });

    it('validates MOVEMENT custom fields on RECEIPT and ISSUE rows only', async () => {
      await ctx.owner.fieldDefinition.create({
        data: { companyId: a.companyId, entity: 'MOVEMENT', key: 'batch', labelEn: 'Batch', labelAr: 'الدفعة', type: 'TEXT', required: true },
      });
      const header = bilingualCustomHeader({ key: 'batch', labelEn: 'Batch', labelAr: 'الدفعة' });
      const res = await upload(
        await workbook(
          [
            row({ date: '21/8/26', type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: 2 }, ['B1']),
            row({ date: '21/8/26', type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: 2 }, [null]),
            row({ date: '21/8/26', type: 'ISSUE', itemCode: 'CEM-001', qty: 1 }, [null]),
            // Neither required nor stored on an adjustment; a value there is reported as ignored.
            row({ date: '21/8/26', type: 'ADJUSTMENT_OUT', itemCode: 'CEM-001', qty: 1, note: 'count' }, [null]),
            row({ date: '21/8/26', type: 'ADJUSTMENT_OUT', itemCode: 'CEM-001', qty: 1, note: 'count' }, ['B9']),
          ],
          [header],
        ),
      ).expect(201);
      expect(pick(res.body.issues)).toEqual([
        { row: 4, column: 'batch', code: 'CUSTOM_FIELD_INVALID', severity: 'ERROR' },
        { row: 5, column: 'batch', code: 'CUSTOM_FIELD_INVALID', severity: 'ERROR' },
        { row: 7, column: 'batch', code: 'NOT_FOR_TYPE', severity: 'WARNING' },
      ]);
    });
  });

  describe('Ruling T8-b: Excel Date cells that may hold day and month swapped', () => {
    it('Ruling F-9: a DATE custom field\'s Date cell is flagged too, on the rows that validate custom fields', async () => {
      await ctx.owner.fieldDefinition.create({
        data: { companyId: a.companyId, entity: 'MOVEMENT', key: 'delivered', labelEn: 'Delivered', labelAr: 'التسليم', type: 'DATE' },
      });
      const header = bilingualCustomHeader({ key: 'delivered', labelEn: 'Delivered', labelAr: 'التسليم' });
      const file = await workbook(
        [
          // 10 August: could have been typed as 8 October.
          row({ date: '21/8/2026', type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '2' }, [new Date(Date.UTC(2026, 7, 10))]),
          // Day over 12: not flagged.
          row({ date: '21/8/2026', type: 'ISSUE', itemCode: 'CEM-001', qty: 1 }, [new Date(Date.UTC(2026, 7, 20))]),
          // An adjustment stores no custom field: only NOT_FOR_TYPE.
          row({ date: '21/8/2026', type: 'ADJUSTMENT_OUT', itemCode: 'CEM-001', qty: 1, note: 'count' }, [new Date(Date.UTC(2026, 7, 10))]),
        ],
        [header],
      );
      const up = await upload(file).expect(201);
      expect(pick(up.body.issues)).toEqual([
        { row: 3, column: 'delivered', code: 'DATE_MAY_BE_SWAPPED', severity: 'WARNING' },
        { row: 5, column: 'delivered', code: 'NOT_FOR_TYPE', severity: 'WARNING' },
      ]);
      expect(up.body.issues[0].detail).toEqual({ asStored: '2026-08-10', ifSwapped: '2026-10-08' });
    });

    it('warns on a Date cell whose day could be its month, never changes the day, and commits as stored', async () => {
      const file = await workbook([
        // Stored by Excel as 3 August 2026: could have been typed as 8 March.
        row({ date: new Date(Date.UTC(2026, 7, 3)), type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '2' }),
        // Not flagged: day over 12, day equal to month, day-first text, a serial.
        row({ date: new Date(Date.UTC(2026, 7, 21)), type: 'ISSUE', itemCode: 'CEM-001', qty: 1 }),
        row({ date: new Date(Date.UTC(2026, 7, 8)), type: 'ISSUE', itemCode: 'CEM-001', qty: 1 }),
        row({ date: '10/8/2026', type: 'ISSUE', itemCode: 'CEM-001', qty: 1 }),
        row({ date: serial('2026-08-10'), type: 'ISSUE', itemCode: 'CEM-001', qty: 1 }),
      ]);
      const up = await upload(file).expect(201);
      expect(up.body.status).toBe('VALIDATED');
      expect(up.body.issues).toEqual([
        { row: 3, column: 'date', code: 'DATE_MAY_BE_SWAPPED', severity: 'WARNING', value: '2026-08-03', detail: { asStored: '2026-08-03', ifSwapped: '2026-03-08' } },
      ]);
      const done = await commit(up.body.id).expect(200);
      expect(done.body.status).toBe('COMMITTED');
      const rows = await movements(cem.id);
      expect(rows[0]!.occurredAt.getTime()).toBe(startOf('2026-08-03') + 1);
    });
  });

  describe('Step 2: the negative warning (D-042, A3)', () => {
    it('warns, refuses the commit without acceptNegative, commits with it, and later issues still pass (D-016)', async () => {
      const res = await upload(
        await workbook([
          row({ date: '20/8/2026', type: 'ISSUE', itemCode: 'CEM-001', qty: 5 }),
          row({ date: '21/8/2026', type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: 2 }),
          row({ date: '21/8/2026', type: 'RECEIPT', itemCode: 'TIL-002', qty: 3, unitPrice: 1 }),
          row({ date: '22/8/2026', type: 'ISSUE', itemCode: 'TIL-002', qty: 2 }),
        ]),
      ).expect(201);
      expect(res.body.status).toBe('VALIDATED');
      expect(pick(res.body.issues)).toEqual([{ row: 3, column: 'qty', code: 'NEGATIVE_BALANCE', severity: 'WARNING' }]);
      expect(res.body.issues[0].detail).toEqual({ balance: '-5', itemCode: 'CEM-001', day: '2026-08-20' });

      const refused = await commit(res.body.id).expect(422);
      expect(refused.body.code).toBe(ERROR_CODES.IMPORT_NEGATIVE_NOT_ACCEPTED);
      expect(await ctx.owner.movement.count({ where: { companyId: a.companyId } })).toBe(0);
      const still = await request(server()).get(`/imports/${res.body.id}`).set(auth(sm)).expect(200);
      expect(still.body.status).toBe('VALIDATED');

      const done = await commit(res.body.id, { acceptNegative: true, negativeKey: res.body.negativeKey }).expect(200);
      expect(done.body).toMatchObject({ status: 'COMMITTED', summary: { movements: 4, pricePending: 0 } });
      const view = await card(cem.id);
      expect(view.map((r) => [r.type, r.runningBalance.qty, r.negative])).toEqual([
        ['ISSUE', '-5', true],
        ['RECEIPT', '5', false],
      ]);

      // 5 on hand: an issue of 3 today adds no negative position, so it is accepted.
      await post('/movements/issue', { projectId: a.projectId, itemId: cem.id, qty: '3', occurredAt: new Date().toISOString() }).expect(201);
      // A back-dated issue that would go below zero at its own date is still refused.
      await post('/movements/issue', { projectId: a.projectId, itemId: cem.id, qty: '1', occurredAt: '2026-08-20T12:00:00.000Z' }).expect(409);
    });

    it('a back-dated row that pushes a later EXISTING row below zero warns on row 0 with its movement id', async () => {
      const at = (days: number) => `${addDays(today(), -days)}T09:00:00.000Z`;
      await post('/movements/receipt', { projectId: a.projectId, itemId: cem.id, qty: '10', unitPrice: '2', occurredAt: at(10) }).expect(201);
      const later = await post('/movements/issue', { projectId: a.projectId, itemId: cem.id, qty: '8', occurredAt: at(5) }).expect(201);
      await post('/movements/receipt', { projectId: a.projectId, itemId: til.id, qty: '4', unitPrice: '1', occurredAt: at(10) }).expect(201);

      const res = await upload(
        await workbook([
          row({ date: dmy(addDays(today(), -7)), type: 'ISSUE', itemCode: 'CEM-001', qty: 5 }),
          row({ date: dmy(addDays(today(), -3)), type: 'RECEIPT', itemCode: 'CEM-001', qty: 20, unitPrice: 2 }),
          row({ date: dmy(addDays(today(), -6)), type: 'ISSUE', itemCode: 'TIL-002', qty: 1 }),
          row({ date: dmy(addDays(today(), -5)), type: 'ISSUE', itemCode: 'TIL-002', qty: 1 }),
        ]),
      ).expect(201);
      expect(res.body.status).toBe('VALIDATED');
      expect(pick(res.body.issues)).toEqual([{ row: 0, column: null, code: 'NEGATIVE_BALANCE', severity: 'WARNING' }]);
      expect(res.body.issues[0].detail).toEqual({ balance: '-3', itemCode: 'CEM-001', day: addDays(today(), -5), movementId: later.body.id });

      await commit(res.body.id).expect(422);
      await commit(res.body.id, { acceptNegative: true, negativeKey: res.body.negativeKey }).expect(200);
      const view = await card(cem.id);
      expect(view.find((r) => r.id === later.body.id)).toMatchObject({ negative: true, runningBalance: { qty: '-3' } });
    });

    it('negatives that appear after the upload are saved and shown, not committed, even with acceptNegative (Ruling T4a-e)', async () => {
      const at = (days: number) => `${addDays(today(), -days)}T09:00:00.000Z`;
      await post('/movements/receipt', { projectId: a.projectId, itemId: cem.id, qty: '5', unitPrice: '2', occurredAt: at(20) }).expect(201);
      const res = await upload(
        await workbook([
          row({ date: dmy(addDays(today(), -3)), type: 'ISSUE', itemCode: 'CEM-001', qty: 4 }),
          row({ date: dmy(addDays(today(), -2)), type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: 2 }),
          row({ date: dmy(addDays(today(), -3)), type: 'RECEIPT', itemCode: 'TIL-002', qty: 2, unitPrice: 1 }),
          row({ date: dmy(addDays(today(), -2)), type: 'ISSUE', itemCode: 'TIL-002', qty: 1 }),
        ]),
      ).expect(201);
      expect(res.body).toMatchObject({ status: 'VALIDATED', issues: [] });

      // Entered by hand after the upload, dated before the file's issue: 5 - 3 = 2, so the file's 4 now reads -2.
      await post('/movements/issue', { projectId: a.projectId, itemId: cem.id, qty: '3', occurredAt: at(5) }).expect(201);

      const changed = await commit(res.body.id, { acceptNegative: true, negativeKey: '0'.repeat(64) }).expect(200);
      expect(changed.body.status).toBe('VALIDATED');
      expect(pick(changed.body.issues)).toEqual([{ row: 3, column: 'qty', code: 'NEGATIVE_BALANCE', severity: 'WARNING' }]);
      expect(changed.body.issues[0].detail).toMatchObject({ balance: '-2', itemCode: 'CEM-001' });
      expect(await ctx.owner.movement.count({ where: { companyId: a.companyId } })).toBe(2);
      expect(await ctx.owner.auditLog.count({ where: { companyId: a.companyId, action: 'IMPORT_COMMITTED' } })).toBe(0);
      const stored = await request(server()).get(`/imports/${res.body.id}`).set(auth(sm)).expect(200);
      expect(stored.body.issues).toEqual(changed.body.issues);

      // Now shown: without acknowledgement still refused, naming the positions; with it, committed.
      const refused = await commit(res.body.id).expect(422);
      expect(refused.body).toMatchObject({ code: ERROR_CODES.IMPORT_NEGATIVE_NOT_ACCEPTED, details: { id: res.body.id, negatives: changed.body.issues } });
      const done = await commit(res.body.id, { acceptNegative: true, negativeKey: changed.body.negativeKey }).expect(200);
      expect(done.body).toMatchObject({ status: 'COMMITTED', summary: { movements: 4 } });
    });

    it('an acknowledgement is pinned to the set the user saw: a stale key from another tab writes nothing (Ruling T6-c)', async () => {
      const at = (days: number) => `${addDays(today(), -days)}T09:00:00.000Z`;
      await post('/movements/receipt', { projectId: a.projectId, itemId: cem.id, qty: '5', unitPrice: '2', occurredAt: at(20) }).expect(201);
      // Tab A uploads and is shown CEM-001 at -1.
      const tabA = await upload(
        await workbook([
          row({ date: dmy(addDays(today(), -3)), type: 'ISSUE', itemCode: 'CEM-001', qty: 6 }),
          row({ date: dmy(addDays(today(), -2)), type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: 2 }),
          row({ date: dmy(addDays(today(), -3)), type: 'RECEIPT', itemCode: 'TIL-002', qty: 2, unitPrice: 1 }),
          row({ date: dmy(addDays(today(), -2)), type: 'ISSUE', itemCode: 'TIL-002', qty: 1 }),
        ]),
      ).expect(201);
      expect(tabA.body.status).toBe('VALIDATED');
      expect(tabA.body.issues[0].detail).toMatchObject({ balance: '-1', itemCode: 'CEM-001' });
      expect(tabA.body.negativeKey).toMatch(/^[0-9a-f]{64}$/);
      const seenByA = tabA.body.negativeKey as string;

      // A hand-entered issue deepens it to -4; tab B's commit finds the changed set and saves it.
      await post('/movements/issue', { projectId: a.projectId, itemId: cem.id, qty: '3', occurredAt: at(5) }).expect(201);
      const tabB = await commit(tabA.body.id).expect(200);
      expect(tabB.body.status).toBe('VALIDATED');
      expect(tabB.body.issues[0].detail).toMatchObject({ balance: '-4' });
      expect(tabB.body.negativeKey).toMatch(/^[0-9a-f]{64}$/);
      expect(tabB.body.negativeKey).not.toBe(seenByA);
      const fetched = await request(server()).get(`/imports/${tabA.body.id}`).set(auth(sm)).expect(200);
      expect(fetched.body.negativeKey).toBe(tabB.body.negativeKey);

      // Tab A still shows -1 and ticks the box: its key is stale, so nothing is written.
      const stale = await commit(tabA.body.id, { acceptNegative: true, negativeKey: seenByA }).expect(200);
      expect(stale.body).toMatchObject({ status: 'VALIDATED', committedAt: null, negativeKey: tabB.body.negativeKey });
      expect(stale.body.issues).toEqual(tabB.body.issues);
      expect(await ctx.owner.movement.count({ where: { companyId: a.companyId } })).toBe(2);
      expect(await ctx.owner.auditLog.count({ where: { companyId: a.companyId, action: 'IMPORT_COMMITTED' } })).toBe(0);

      // An acknowledgement must name its set.
      const bare = await commit(tabA.body.id, { acceptNegative: true }).expect(422);
      expect(bare.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);

      // With the key of the set now shown, it commits.
      const done = await commit(tabA.body.id, { acceptNegative: true, negativeKey: stale.body.negativeKey }).expect(200);
      expect(done.body).toMatchObject({ status: 'COMMITTED', summary: { movements: 4 } });
    });

    it('accepting negatives on a job without any is a no-op: it commits, and the backstop still judges the write (Ruling T6-d)', async () => {
      const res = await upload(
        await workbook([
          row({ date: dmy(addDays(today(), -3)), type: 'RECEIPT', itemCode: 'CEM-001', qty: 4, unitPrice: 1 }),
          row({ date: dmy(addDays(today(), -2)), type: 'ISSUE', itemCode: 'CEM-001', qty: 1 }),
          row({ date: dmy(addDays(today(), -3)), type: 'RECEIPT', itemCode: 'TIL-002', qty: 2, unitPrice: 1 }),
        ]),
      ).expect(201);
      expect(res.body).toMatchObject({ status: 'VALIDATED', issues: [], negativeKey: null });
      // Any well-formed key: with no negative set there is nothing for it to name.
      const done = await commit(res.body.id, { acceptNegative: true, negativeKey: 'c'.repeat(64) }).expect(200);
      expect(done.body).toMatchObject({ status: 'COMMITTED', summary: { movements: 3 } });
    });

    it('a job with no negative warning carries a null negativeKey', async () => {
      const res = await upload(
        await workbook([
          row({ date: dmy(addDays(today(), -3)), type: 'RECEIPT', itemCode: 'CEM-001', qty: 2, unitPrice: 1 }),
          row({ date: dmy(addDays(today(), -2)), type: 'RECEIPT', itemCode: 'TIL-002', qty: 2, unitPrice: 1 }),
        ]),
      ).expect(201);
      expect(res.body).toMatchObject({ status: 'VALIDATED', issues: [], negativeKey: null });
    });

    it('a ledger already negative before the import gets no warning for its old positions', async () => {
      // History written straight to the table, as a legacy ledger would arrive: two issues, no receipt.
      for (const [qty, iso] of [
        ['5', '2026-08-01T09:00:00.000Z'],
        ['2', '2026-08-02T09:00:00.000Z'],
      ] as const) {
        await ctx.owner.movement.create({
          data: { companyId: a.companyId, projectId: a.projectId, itemId: cem.id, type: 'ISSUE', direction: 'OUT', qty, occurredAt: new Date(iso), createdById: a.userId },
        });
      }
      const res = await upload(
        await workbook([
          row({ date: '10/8/2026', type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: 2 }),
          row({ date: '11/8/2026', type: 'ISSUE', itemCode: 'CEM-001', qty: 1 }),
        ]),
      ).expect(201);
      expect(res.body).toMatchObject({ status: 'VALIDATED', issues: [] });
      // No warning, so no acknowledgement is needed; the backstop agrees.
      await commit(res.body.id).expect(200);
      const view = await card(cem.id);
      expect(view.map((r) => [r.runningBalance.qty, r.negative])).toEqual([
        ['-5', true],
        ['-7', true],
        ['3', false],
        ['2', false],
      ]);
    });
  });

  describe('Step 3: parity with the row-by-row path (A4)', () => {
    it('an imported RECEIPT and ISSUE equal the same movements posted over HTTP, column for column; every row an import writes carries its job id, an entry made by hand has no importJobId', async () => {
      await ctx.owner.fieldDefinition.create({
        data: { companyId: a.companyId, entity: 'MOVEMENT', key: 'batch', labelEn: 'Batch', labelAr: 'الدفعة', type: 'TEXT', required: false },
      });
      const header = bilingualCustomHeader({ key: 'batch', labelEn: 'Batch', labelAr: 'الدفعة' });
      const day = addDays(today(), -4);
      // The import first in the ledger (day start + N ms), then the same two over HTTP later that day,
      // at the same price, so the replayed cost and value are equal too.
      const res = await upload(
        await workbook(
          [
            row({ date: dmy(day), type: 'RECEIPT', itemCode: 'CEM-001', qty: '10', unitPrice: '5', supplier: 'S1', docNo: 'D1', expiryDate: '1/1/2027' }, ['B1']),
            row({ date: dmy(day), type: 'ISSUE', itemCode: 'CEM-001', qty: '2', block: 'A', floor: '1', apartment: '12', element: 'slab', supervisor: 'Ali' }, ['B2']),
          ],
          [header],
        ),
      ).expect(201);
      expect(res.body).toMatchObject({ status: 'VALIDATED', issues: [] });
      await commit(res.body.id).expect(200);
      const imported = await movements(cem.id);

      await post('/movements/receipt', {
        projectId: a.projectId, itemId: cem.id, qty: '10', unitPrice: '5', supplier: 'S1', docNo: 'D1', expiryDate: '2027-01-01',
        occurredAt: `${day}T08:00:00.000Z`, customFields: { batch: 'B1' },
      }).expect(201);
      // Receipt 10 at 5, issue 2, receipt 10 at 5: the average stays 5, so the second issue is valued as the first.
      await post('/movements/issue', {
        projectId: a.projectId, itemId: cem.id, qty: '2', block: 'A', floor: '1', apartment: '12', element: 'Slab', supervisor: 'Ali',
        occurredAt: `${day}T09:00:00.000Z`, customFields: { batch: 'B2' },
      }).expect(201);
      const all = await movements(cem.id);
      const posted = all.filter((m) => !imported.some((i) => i.id === m.id));
      expect(posted).toHaveLength(2);

      // C24: every row an import writes carries its job id; an entry made by hand has no importJobId.
      expect(imported.map((m) => m.importJobId)).toEqual([res.body.id, res.body.id]);
      expect(posted.map((m) => m.importJobId)).toEqual([null, null]);
      const strip = ({ id: _id, createdAt: _c, occurredAt: _o, importJobId: _j, ...rest }: (typeof all)[number]) => rest;
      expect(strip(imported[0]!)).toEqual(strip(posted[0]!));
      expect(strip(imported[1]!)).toEqual(strip(posted[1]!));
      expect(imported[0]).toMatchObject({ type: 'RECEIPT', customFields: { batch: 'B1' }, editWindowFrom: null });
    });
  });

  describe('Step 4: a commit after the catalog changed (Review Focus 5)', () => {
    const validFile = () =>
      workbook([
        row({ date: '21/8/2026', type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: 2 }),
        row({ date: '22/8/2026', type: 'ISSUE', itemCode: 'CEM-001', qty: 2, element: 'Slab' }),
        row({ date: '21/8/2026', type: 'RECEIPT', itemCode: 'TIL-002', qty: 1, unitPrice: 2 }),
        row({ date: '23/8/2026', type: 'ISSUE', itemCode: 'TIL-002', qty: 1 }),
      ]);

    it('an item deactivated between upload and commit turns the job INVALID with ITEM_INACTIVE, nothing written', async () => {
      const up = await upload(await validFile()).expect(201);
      expect(up.body.status).toBe('VALIDATED');
      await ctx.owner.item.update({ where: { id: cem.id }, data: { active: false } });
      // And a list entry swapped: the stored issue tag is no longer listed.
      await ctx.owner.projectListEntry.deleteMany({ where: { companyId: a.companyId, value: 'Slab' } });
      await ctx.owner.projectListEntry.create({ data: { companyId: a.companyId, projectId: a.projectId, kind: 'ELEMENT', value: 'Beam' } });

      const res = await commit(up.body.id).expect(200);
      expect(res.body.status).toBe('INVALID');
      expect(pick(res.body.issues)).toEqual([
        { row: 3, column: 'itemCode', code: 'ITEM_INACTIVE', severity: 'ERROR' },
        { row: 4, column: 'element', code: 'TAG_NOT_IN_LIST', severity: 'ERROR' },
      ]);
      expect(await ctx.owner.movement.count({ where: { companyId: a.companyId } })).toBe(0);
      expect(await ctx.owner.auditLog.count({ where: { companyId: a.companyId, action: 'IMPORT_COMMITTED' } })).toBe(0);
    });

    it('a project archived between upload and commit turns the job INVALID with PROJECT_ARCHIVED on row 0', async () => {
      const up = await upload(await validFile()).expect(201);
      await ctx.owner.project.update({ where: { id: a.projectId }, data: { status: 'ARCHIVED' } });
      const res = await commit(up.body.id).expect(200);
      expect(res.body.status).toBe('INVALID');
      expect(pick(res.body.issues)).toEqual([{ row: 0, column: null, code: 'PROJECT_ARCHIVED', severity: 'ERROR' }]);
      expect(await ctx.owner.movement.count({ where: { companyId: a.companyId } })).toBe(0);
    });
  });

  describe('OPENING_BALANCES (D-041)', () => {
    const OB = IMPORT_TEMPLATES.OPENING_BALANCES.columns;
    /** itemCode, qty, unitCost, date. */
    async function obBook(rows: unknown[][]): Promise<Buffer> {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('data');
      ws.addRow(OB.map((c) => bilingualHeader(c)));
      for (const r of rows) ws.addRow(r);
      return Buffer.from(await wb.xlsx.writeBuffer());
    }
    const uploadOb = (file: Buffer, projectId = a.projectId) =>
      request(server()).post('/imports').set(auth(sm)).field('kind', 'OPENING_BALANCES').field('projectId', projectId).attach('file', file, { filename: 'ob.xlsx', contentType: XLSX });

    it('two items pass beside the movements already in their ledgers, each at day start + N ms, from mixed cells', async () => {
      // Other existing movements do not block an opening balance: one receipt already in each ledger.
      await post('/movements/receipt', { projectId: a.projectId, itemId: cem.id, qty: '5', unitPrice: '4', occurredAt: '2026-08-10T09:00:00.000Z' }).expect(201);
      await post('/movements/receipt', { projectId: a.projectId, itemId: til.id, qty: '1', unitPrice: '3', occurredAt: '2026-08-10T09:00:00.000Z' }).expect(201);
      const res = await uploadOb(
        await obBook([
          ['cem-001', 100, '2.5', serial('2026-08-01')],
          ['TIL-002', '١٢', 3, '2/8/2026'],
        ]),
      ).expect(201);
      expect(res.body).toMatchObject({ status: 'VALIDATED', issues: [] });
      const done = await commit(res.body.id).expect(200);
      expect(done.body).toMatchObject({ status: 'COMMITTED', summary: { openingBalances: 2 } });
      expect(await ctx.owner.auditLog.count({ where: { companyId: a.companyId, action: 'IMPORT_COMMITTED' } })).toBe(1);

      const cemRows = await movements(cem.id);
      expect(cemRows.map((m) => [m.type, m.direction, m.qty.toString(), m.unitPrice?.toString() ?? null, m.occurredAt.getTime()])).toEqual([
        ['OPENING_BALANCE', 'IN', '100', '2.5', startOf('2026-08-01') + 1],
        ['RECEIPT', 'IN', '5', '4', Date.parse('2026-08-10T09:00:00.000Z')],
      ]);
      const tilRows = await movements(til.id);
      expect(tilRows.map((m) => [m.type, m.qty.toString(), m.unitPrice?.toString() ?? null, m.occurredAt.getTime()])).toEqual([
        ['OPENING_BALANCE', '12', '3', startOf('2026-08-02') + 2],
        ['RECEIPT', '1', '3', Date.parse('2026-08-10T09:00:00.000Z')],
      ]);
      expect(cemRows[0]).toMatchObject({ pricePending: false, editWindowFrom: null, createdById: expect.any(String) });
      const b = await ctx.owner.itemBalance.findFirstOrThrow({ where: { companyId: a.companyId, projectId: a.projectId, itemId: cem.id } });
      // 100 at 2.5 plus 5 at 4: 105 worth 270.
      expect([b.qty.toString(), b.value.toString()]).toEqual(['105', '270']);
    });

    it('warns on an Excel Date cell whose day could be its month (Ruling T8-b)', async () => {
      const res = await uploadOb(
        await obBook([
          ['CEM-001', 5, 1, new Date(Date.UTC(2026, 1, 3))],
          ['TIL-002', 5, 1, '3/2/2026'],
        ]),
      ).expect(201);
      expect(res.body.status).toBe('VALIDATED');
      expect(pick(res.body.issues)).toEqual([{ row: 2, column: 'date', code: 'DATE_MAY_BE_SWAPPED', severity: 'WARNING' }]);
      expect(res.body.issues[0].detail).toEqual({ asStored: '2026-02-03', ifSwapped: '2026-03-02' });
    });

    it('a live opening balance, a repeat in the file, an unknown and an inactive item are each refused', async () => {
      await post('/movements/opening-balance', { projectId: a.projectId, itemId: cem.id, qty: '10', unitCost: '1', occurredAt: '2026-08-01T09:00:00.000Z' }).expect(201);
      const cat = await ctx.owner.category.findFirstOrThrow({ where: { companyId: a.companyId } });
      await ctx.owner.item.create({ data: { companyId: a.companyId, code: 'OLD-003', nameEn: 'Old', categoryId: cat.id, unit: 'pc', active: false } });
      const res = await uploadOb(
        await obBook([
          ['CEM-001', 5, 1, '1/8/2026'],
          ['TIL-002', 5, 1, '1/8/2026'],
          ['til-002', 6, 1, '2/8/2026'],
          ['NOPE-9', 1, 1, null],
          ['OLD-003', 1, 1, null],
          ['TIL-002', 0, -1, null],
        ]),
      ).expect(201);
      expect(res.body.status).toBe('INVALID');
      expect(pick(res.body.issues)).toEqual([
        { row: 2, column: 'itemCode', code: 'ALREADY_EXISTS', severity: 'ERROR' },
        { row: 4, column: 'itemCode', code: 'DUPLICATE_IN_FILE', severity: 'ERROR' },
        { row: 5, column: 'itemCode', code: 'UNKNOWN_ITEM', severity: 'ERROR' },
        { row: 6, column: 'itemCode', code: 'ITEM_INACTIVE', severity: 'ERROR' },
        { row: 7, column: 'itemCode', code: 'DUPLICATE_IN_FILE', severity: 'ERROR' },
        { row: 7, column: 'qty', code: 'INVALID_VALUE', severity: 'ERROR' },
        { row: 7, column: 'unitCost', code: 'INVALID_VALUE', severity: 'ERROR' },
      ]);
      expect(res.body.issues[1].detail).toEqual({ firstRow: 3 });
      expect(await ctx.owner.movement.count({ where: { companyId: a.companyId, type: 'OPENING_BALANCE' } })).toBe(1);
    });

    it('a blank date is the job\'s createdAt company day, not the commit\'s (A1)', async () => {
      const res = await uploadOb(
        await obBook([
          ['CEM-001', 10, 2, null],
          ['TIL-002', 4, 1, ''],
        ]),
      ).expect(201);
      expect(res.body).toMatchObject({ status: 'VALIDATED', issues: [] });
      // The job was made 9 days ago: the opening day is that day, whatever day the commit runs.
      const createdDay = addDays(today(), -9);
      await ctx.owner.importJob.update({ where: { id: res.body.id }, data: { createdAt: new Date(startOf(createdDay) + 3_600_000) } });
      await commit(res.body.id).expect(200);
      const rows = await ctx.owner.movement.findMany({ where: { companyId: a.companyId }, orderBy: { occurredAt: 'asc' } });
      expect(rows.map((m) => [m.itemId, m.occurredAt.getTime()])).toEqual([
        [cem.id, startOf(createdDay) + 1],
        [til.id, startOf(createdDay) + 2],
      ]);
    });

    it('an item deactivated after the upload is ITEM_INACTIVE at commit, nothing written', async () => {
      const up = await uploadOb(await obBook([['CEM-001', 1, 1, '1/8/2026'], ['TIL-002', 1, 1, '1/8/2026']])).expect(201);
      expect(up.body.status).toBe('VALIDATED');
      await ctx.owner.item.update({ where: { id: til.id }, data: { active: false } });
      const res = await commit(up.body.id).expect(200);
      expect(res.body.status).toBe('INVALID');
      expect(pick(res.body.issues)).toEqual([{ row: 3, column: 'itemCode', code: 'ITEM_INACTIVE', severity: 'ERROR' }]);
      expect(await ctx.owner.movement.count({ where: { companyId: a.companyId } })).toBe(0);
    });

    it('an imported OPENING_BALANCE equals the same one posted over HTTP, column for column (A4); every row an import writes carries its job id, an entry made by hand has no importJobId', async () => {
      const day = addDays(today(), -4);
      const res = await uploadOb(await obBook([['CEM-001', '10', '2.5', dmy(day)], ['TIL-002', 4, 1.25, serial(day)]])).expect(201);
      expect(res.body).toMatchObject({ status: 'VALIDATED', issues: [] });
      await commit(res.body.id).expect(200);
      const imported = [...(await movements(cem.id)), ...(await movements(til.id))];
      expect(imported).toHaveLength(2);

      // The same two later that day over HTTP: the same price, so the replayed cost and value match too.
      await post('/movements/opening-balance', { projectId: a.projectId, itemId: cem.id, qty: '10', unitCost: '2.5', occurredAt: `${day}T08:00:00.000Z` }).expect(201);
      await post('/movements/opening-balance', { projectId: a.projectId, itemId: til.id, qty: '4', unitCost: '1.25', occurredAt: `${day}T08:00:00.000Z` }).expect(201);
      const all = [...(await movements(cem.id)), ...(await movements(til.id))];
      const posted = all.filter((m) => !imported.some((i) => i.id === m.id));
      expect(posted).toHaveLength(2);

      // C24: every row an import writes carries its job id; an entry made by hand has no importJobId.
      expect(imported.map((m) => m.importJobId)).toEqual([res.body.id, res.body.id]);
      expect(posted.map((m) => m.importJobId)).toEqual([null, null]);
      const strip = ({ id: _id, createdAt: _c, occurredAt: _o, importJobId: _j, ...rest }: (typeof all)[number]) => rest;
      expect(strip(imported[0]!)).toEqual(strip(posted[0]!));
      expect(strip(imported[1]!)).toEqual(strip(posted[1]!));
      expect(imported[0]).toMatchObject({ type: 'OPENING_BALANCE', direction: 'IN', pricePending: false, editWindowFrom: null });
    });

    it('an opening balance after existing issues lands in the negative stretch and is warned (D-042)', async () => {
      await ctx.owner.movement.create({
        data: { companyId: a.companyId, projectId: a.projectId, itemId: cem.id, type: 'ISSUE', direction: 'OUT', qty: '5', occurredAt: new Date('2026-08-01T09:00:00.000Z'), createdById: a.userId },
      });
      const res = await uploadOb(await obBook([['CEM-001', 3, 1, '2/8/2026'], ['TIL-002', 3, 1, '2/8/2026']])).expect(201);
      expect(res.body.status).toBe('VALIDATED');
      expect(pick(res.body.issues)).toEqual([{ row: 2, column: 'qty', code: 'NEGATIVE_BALANCE', severity: 'WARNING' }]);
      expect(res.body.issues[0].detail).toEqual({ balance: '-2', itemCode: 'CEM-001', day: '2026-08-02' });
      await commit(res.body.id).expect(422);
      await commit(res.body.id, { acceptNegative: true, negativeKey: res.body.negativeKey }).expect(200);
    });
  });

  describe('ALREADY_IMPORTED (Review Focus 2, A6)', () => {
    const rows = () => [
      row({ date: '21/8/2026', type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: 2 }),
      row({ date: serial('2026-08-22'), type: 'ISSUE', itemCode: 'CEM-001', qty: '2' }),
      row({ date: '21/8/2026', type: 'RECEIPT', itemCode: 'TIL-002', qty: '٤', unitPrice: '1.5' }),
      row({ date: '23/8/2026', type: 'ISSUE', itemCode: 'TIL-002', qty: 1 }),
    ];
    /** The same rows, re-saved: other workbook properties, column widths and a second sheet, so other bytes. */
    async function resaved(): Promise<Buffer> {
      const wb = new ExcelJS.Workbook();
      wb.creator = 'Someone else';
      wb.created = new Date('2026-09-01T00:00:00Z');
      const ws = wb.addWorksheet('Sheet1');
      ws.addRow(COLUMNS.map((c) => bilingualHeader(c)));
      ws.addRow([EXAMPLE_MARKER, ...COLUMNS.slice(1).map((c) => c.example)]);
      for (const r of rows()) ws.addRow(r);
      ws.getColumn(1).width = 30;
      wb.addWorksheet('notes').addRow(['checked by the site']);
      return Buffer.from(await wb.xlsx.writeBuffer());
    }
    const hashes = (id: string) => ctx.owner.importJob.findUniqueOrThrow({ where: { id }, select: { fileSha256: true, rowsSha256: true } });

    it('the same MOVEMENTS data, re-saved with other bytes, is ALREADY_IMPORTED on its upload once the first is committed', async () => {
      const first = await upload(await workbook(rows())).expect(201);
      expect(first.body.status).toBe('VALIDATED');
      const committed = await commit(first.body.id).expect(200);

      const again = await upload(await resaved()).expect(201);
      const [h1, h2] = [await hashes(first.body.id), await hashes(again.body.id)];
      expect(h2.fileSha256).not.toBe(h1.fileSha256);
      expect(h2.rowsSha256).toBe(h1.rowsSha256);
      expect(again.body.status).toBe('INVALID');
      expect(pick(again.body.issues)).toEqual([{ row: 0, column: null, code: 'ALREADY_IMPORTED', severity: 'ERROR' }]);
      // The earlier job by id, file and commit time, for the preview and the issue report to name it.
      expect(again.body.issues[0].detail).toEqual({ jobId: first.body.id, fileName: 'moves.xlsx', committedAt: committed.body.committedAt });
      await commit(again.body.id).expect(422);
      expect(await ctx.owner.movement.count({ where: { companyId: a.companyId } })).toBe(4);

      // Another project's ledger is not the same import.
      const other = await ctx.owner.project.create({ data: { companyId: a.companyId, name: 'Site 2' } });
      const elsewhere = await upload(await workbook(rows()), other.id).expect(201);
      expect(elsewhere.body).toMatchObject({ status: 'VALIDATED', issues: [] });
    });

    it('Ruling F-8: a MOVEMENT custom field created after the first commit does not defeat ALREADY_IMPORTED', async () => {
      // The file carries a "Batch" column the company has no field for yet: an unknown column, ignored.
      const file = await workbook(rows().map((r, i) => [...r, `B${i + 1}`]), ['Batch']);
      const first = await upload(file).expect(201);
      expect(pick(first.body.issues)).toEqual([{ row: 0, column: null, code: 'UNKNOWN_COLUMN', severity: 'WARNING' }]);
      await commit(first.body.id).expect(200);

      // Now the column names a field, so the same file maps a `custom.batch` its first upload did not have.
      await ctx.owner.fieldDefinition.create({
        data: { companyId: a.companyId, entity: 'MOVEMENT', key: 'batch', labelEn: 'Batch', labelAr: 'الدفعة', type: 'TEXT' },
      });
      const again = await upload(file).expect(201);
      const [h1, h2] = [await hashes(first.body.id), await hashes(again.body.id)];
      expect(h2.rowsSha256).toBe(h1.rowsSha256);
      expect(again.body.status).toBe('INVALID');
      expect(pick(again.body.issues)).toEqual([{ row: 0, column: null, code: 'ALREADY_IMPORTED', severity: 'ERROR' }]);
      await commit(again.body.id).expect(422);
      expect(await ctx.owner.movement.count({ where: { companyId: a.companyId } })).toBe(4);
    });

    it('two uploads of the same data, both committed: the second turns INVALID at commit, nothing doubled', async () => {
      const first = await upload(await workbook(rows())).expect(201);
      const second = await upload(await resaved()).expect(201);
      expect([first.body.status, second.body.status]).toEqual(['VALIDATED', 'VALIDATED']);
      await commit(first.body.id).expect(200);
      const res = await commit(second.body.id).expect(200);
      expect(res.body.status).toBe('INVALID');
      expect(pick(res.body.issues)).toEqual([{ row: 0, column: null, code: 'ALREADY_IMPORTED', severity: 'ERROR' }]);
      expect(await ctx.owner.movement.count({ where: { companyId: a.companyId } })).toBe(4);
      expect(await ctx.owner.auditLog.count({ where: { companyId: a.companyId, action: 'IMPORT_COMMITTED' } })).toBe(1);
    });

    it('two equal jobs committed at once: one commits, the other is ALREADY_IMPORTED', async () => {
      const first = await upload(await workbook(rows())).expect(201);
      const second = await upload(await workbook(rows())).expect(201);
      const results = await Promise.all([commit(first.body.id), commit(second.body.id)]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      expect(results.map((r) => r.body.status).sort()).toEqual(['COMMITTED', 'INVALID']);
      expect(await ctx.owner.movement.count({ where: { companyId: a.companyId } })).toBe(4);
    });
  });
});
