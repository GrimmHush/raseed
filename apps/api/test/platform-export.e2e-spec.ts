import request from 'supertest';
import ExcelJS from 'exceljs';
import { ERROR_CODES } from '@raseed/shared';
import { PasswordService } from '../src/auth/password.service';
import { FULL_EXPORT_SHEETS, FullExportService } from '../src/platform/full-export.service';
import { PlatformService } from '../src/platform/platform.service';
import { createTestApp, resetDb, resetThrottle, type TestApp } from './helpers/app';
import { insertLedgerFixture, insertM3aFixture, insertTransferFixture } from './helpers/ledger-fixture';
import { platformLogin } from './helpers/platform';

const PASSWORD = 'correct horse battery';
const ADMIN_EMAIL = 'ops@raseed.test';
const ADMIN_PASSWORD = 'platform admin passphrase';
const DEVICE = 'device-export';

/** Collects a binary response body into a Buffer (supertest buffers text only by default). */
function binary(res: request.Response, cb: (err: Error | null, body: Buffer) => void): void {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

/** The sheet names D-053 lists, in order. */
const EXPECTED_SHEETS = [
  'Company',
  'Projects',
  'Users',
  'Categories',
  'Items',
  'Movements',
  'Balances',
  'Transfers',
  'Transfer lines',
  'Stock counts',
  'Stock count lines',
  'Plan lines',
  'Project list entries',
  'Project item settings',
  'Assets',
  'Asset assignments',
  'Field definitions',
  'Edit requests',
  'Invoices',
  'Payments',
  'Audit log',
];

/**
 * D-053, M6-l, Ruling P-5: the cancelled company's one full Excel export, built by the platform admin as the
 * tenant (system context, 120 s), with `exportUsed` set in the same transaction; and the reset.
 */
describe('platform full export (D-053)', () => {
  let ctx: TestApp;
  let companyId: string;
  let founderId: string;
  let founder: string;
  let adminId: string;
  let token: string;

  const http = () => request(ctx.app.getHttpServer());
  const bearer = (r: request.Test, t: string) => r.set('Authorization', `Bearer ${t}`);
  const exportCall = () => bearer(http().post(`/platform/companies/${companyId}/export`), token).buffer(true).parse(binary);
  const sub = () => ctx.owner.subscription.findFirstOrThrow({ where: { companyId } });

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    await resetThrottle(ctx);
    const admin = await ctx.owner.platformAdmin.create({
      data: { email: ADMIN_EMAIL, name: 'Ops', passwordHash: await new PasswordService().hash(ADMIN_PASSWORD) },
    });
    adminId = admin.id;
    token = (await platformLogin(ctx, ADMIN_EMAIL, ADMIN_PASSWORD)).accessToken;
    const email = 'founder@export.test';
    const signup = await http().post('/auth/signup').send({ companyName: 'Export Co', name: 'Founder', email, password: PASSWORD, locale: 'en' }).expect(201);
    companyId = signup.body.company.id;
    founder = (await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: DEVICE }).expect(200)).body.accessToken;
    founderId = (await ctx.owner.user.findFirstOrThrow({ where: { companyId } })).id;
  });

  /** A row in every exported table, for the export company. */
  const seed = async () => {
    const o = ctx.owner;
    const project = await o.project.create({ data: { companyId, name: 'Site A' } });
    const project2 = await o.project.create({ data: { companyId, name: 'Site B' } });
    await o.user.create({ data: { companyId, role: 'STOREKEEPER', name: 'Keeper', email: 'keeper@export.test', passwordHash: 'secret-hash-value', homeProjectId: project.id, sessionVersion: 7, activeDeviceId: 'dev-1' } });
    const category = await o.category.create({ data: { companyId, nameEn: 'Cement' } });
    await o.fieldDefinition.create({ data: { companyId, entity: 'ITEM', key: 'brand', labelEn: 'Brand', type: 'TEXT' } });
    await o.fieldDefinition.create({ data: { companyId, entity: 'ITEM', key: 'constructor', labelEn: 'Constructor', type: 'TEXT' } });
    const item = await o.item.create({ data: { companyId, code: 'CEM-1', nameEn: 'Cement', categoryId: category.id, unit: 'bag', customFields: { brand: 'Bamburi' } } });
    await o.item.create({ data: { companyId, code: 'SND-1', nameEn: 'Sand', categoryId: category.id, unit: 't' } });
    const movement = await o.movement.create({
      data: { companyId, projectId: project.id, itemId: item.id, type: 'RECEIPT', direction: 'IN', qty: '100.5', unitPrice: '800', occurredAt: new Date(), createdById: founderId },
    });
    await o.itemBalance.create({ data: { companyId, projectId: project.id, itemId: item.id, qty: '100.5', avgCost: '800', value: '80400' } });
    const transfer = await o.transfer.create({ data: { companyId, fromProjectId: project.id, toProjectId: project2.id, occurredAt: new Date(), dispatchedById: founderId } });
    await o.transferLine.create({ data: { companyId, transferId: transfer.id, itemId: item.id, sentQty: '10' } });
    const count = await o.stockCount.create({ data: { companyId, projectId: project.id, startedById: founderId } });
    await o.stockCountLine.create({ data: { companyId, countId: count.id, itemId: item.id } });
    await o.planLine.create({ data: { companyId, projectId: project.id, itemId: item.id, plannedQty: '500' } });
    await o.projectListEntry.create({ data: { companyId, projectId: project.id, kind: 'BLOCK', value: 'Block A' } });
    await o.projectItemSetting.create({ data: { companyId, projectId: project.id, itemId: item.id, minQty: '20' } });
    const asset = await o.asset.create({ data: { companyId, name: 'Scaffold', unitPrice: '1500', totalQty: 10, serialNumbers: ['S1', 'S2'] } });
    await o.assetAssignment.create({ data: { companyId, assetId: asset.id, qty: 2, projectId: project.id, issuedAt: new Date(), issuedById: founderId } });
    await o.editRequest.create({ data: { companyId, projectId: project.id, movementId: movement.id, kind: 'VOID', reason: 'Twice', requestedById: founderId } });
    // An open quote (voided by the cancellation below) and a paid setup fee, so Invoices and Payments are not empty.
    await bearer(http().post('/billing/checkout'), founder).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201);
    await bearer(http().post(`/platform/companies/${companyId}/setup-fee`), token)
      .send({ withMigration: false, amountKes: 20_000, reference: 'SETUP-1', paidAt: new Date().toISOString() })
      .expect(201);
  };

  const cancelAndRequest = async () => {
    await bearer(http().post('/billing/cancel'), founder).send({ confirm: true }).expect(200);
    await bearer(http().post('/billing/export-request'), founder).send({}).expect(200);
  };

  /** What each sheet must hold: the export company's rows of its table, counted on the admin connection. */
  const dbCounts = async (): Promise<Record<string, number>> => {
    const o = ctx.owner;
    const w = { where: { companyId } };
    return {
      Company: 1,
      Projects: await o.project.count(w),
      Users: await o.user.count(w),
      Categories: await o.category.count(w),
      Items: await o.item.count(w),
      Movements: await o.movement.count(w),
      Balances: await o.itemBalance.count(w),
      Transfers: await o.transfer.count(w),
      'Transfer lines': await o.transferLine.count(w),
      'Stock counts': await o.stockCount.count(w),
      'Stock count lines': await o.stockCountLine.count(w),
      'Plan lines': await o.planLine.count(w),
      'Project list entries': await o.projectListEntry.count(w),
      'Project item settings': await o.projectItemSetting.count(w),
      Assets: await o.asset.count(w),
      'Asset assignments': await o.assetAssignment.count(w),
      'Field definitions': await o.fieldDefinition.count(w),
      'Edit requests': await o.editRequest.count(w),
      Invoices: await o.invoice.count(w),
      Payments: await o.payment.count(w),
      'Audit log': await o.auditLog.count(w),
    };
  };

  it('is refused before the company asked for it: not cancelled is BILLING_ACTION_UNAVAILABLE, cancelled but not requested is EXPORT_NOT_REQUESTED', async () => {
    const active = await exportCall().expect(409);
    expect(active.body.toString()).toContain(ERROR_CODES.BILLING_ACTION_UNAVAILABLE);
    await bearer(http().post('/billing/cancel'), founder).send({ confirm: true }).expect(200);
    const res = await exportCall().expect(409);
    expect(JSON.parse(res.body.toString())).toEqual({ requestId: expect.any(String), code: ERROR_CODES.EXPORT_NOT_REQUESTED });
    expect((await sub()).exportUsed).toBe(false);
  });

  it('is allowed once after the request: every D-053 sheet, row counts matching the DB, exportUsed set; then EXPORT_ALREADY_USED', async () => {
    // A second company with a row in every table: the counts below also prove the export reads one tenant.
    const other = await insertLedgerFixture(ctx.owner);
    await insertTransferFixture(ctx.owner, other);
    await insertM3aFixture(ctx.owner, other);
    await seed();
    await cancelAndRequest();

    const res = await exportCall().expect(200);
    expect(res.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="raseed-export-.+\.xlsx"$/);
    expect(res.headers['cache-control']).toBe('no-store');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as unknown as ArrayBuffer);
    expect(wb.worksheets.map((ws) => ws.name)).toEqual(EXPECTED_SHEETS);
    expect(FULL_EXPORT_SHEETS.map((s) => s.name)).toEqual(EXPECTED_SHEETS);

    const expected = await dbCounts();
    const actual = Object.fromEntries(wb.worksheets.map((ws) => [ws.name, ws.actualRowCount - 1]));
    expect(actual).toEqual(expected);
    for (const name of EXPECTED_SHEETS.filter((n) => n !== 'Company')) {
      expect({ name, rows: expected[name]! > 0 }).toEqual({ name, rows: true });
    }

    // Users: no hash, no session fields.
    const users = wb.getWorksheet('Users')!;
    const userHeaders = (users.getRow(1).values as unknown[]).filter(Boolean).map(String);
    expect(userHeaders).toEqual(expect.arrayContaining(['ID', 'Name', 'Email', 'Role']));
    for (const banned of ['Password hash', 'Session version', 'Active device ID']) expect(userHeaders).not.toContain(banned);
    const flat = JSON.stringify(users.getSheetValues());
    expect(flat).not.toContain('secret-hash-value');
    expect(flat).not.toContain('dev-1');

    // Items: one column per custom field definition, holding the item's value.
    const items = wb.getWorksheet('Items')!;
    const itemHeaders = (items.getRow(1).values as unknown[]).map((v) => (v === undefined ? '' : String(v)));
    const brandCol = itemHeaders.indexOf('Custom: Brand');
    expect(brandCol).toBeGreaterThan(0);
    const cem = items.getRows(2, items.actualRowCount - 1)!.find((r) => r.values && (r.values as unknown[]).includes('CEM-1'))!;
    expect(cem.getCell(brandCol).value).toBe('Bamburi');
    // A key every object inherits is blank like any other the item holds no value for.
    const constructorCol = itemHeaders.indexOf('Custom: Constructor');
    expect(constructorCol).toBeGreaterThan(0);
    expect(cem.getCell(constructorCol).value).toBeNull();

    // Movements: the quantity is a number cell.
    const movements = wb.getWorksheet('Movements')!;
    const mvHeaders = (movements.getRow(1).values as unknown[]).map((v) => (v === undefined ? '' : String(v)));
    expect(movements.getRow(2).getCell(mvHeaders.indexOf('Qty')).value).toBe(100.5);
    // Instants say they are UTC; a calendar date (expiry) does not.
    expect(mvHeaders).toEqual(expect.arrayContaining(['Occurred at (UTC)', 'Created at (UTC)', 'Expiry date']));
    expect(mvHeaders).not.toContain('Expiry date (UTC)');

    const after = await sub();
    expect(after.exportUsed).toBe(true);
    const audit = await ctx.owner.auditLog.findFirstOrThrow({ where: { companyId, action: 'EXPORT_FULFILLED' } });
    expect(audit.actorId).toBeNull();
    expect(audit.after).toMatchObject({ platformAdminId: adminId });

    const again = await exportCall().expect(409);
    expect(JSON.parse(again.body.toString())).toEqual({ requestId: expect.any(String), code: ERROR_CODES.EXPORT_ALREADY_USED });
  });

  it('a failed build leaves exportUsed false and writes no EXPORT_FULFILLED', async () => {
    await cancelAndRequest();
    const service = ctx.app.get(FullExportService);
    const spy = jest.spyOn(service, 'writeWorkbook').mockRejectedValueOnce(new Error('injected build failure'));
    try {
      await exportCall().expect(500);
    } finally {
      spy.mockRestore();
    }
    expect((await sub()).exportUsed).toBe(false);
    expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'EXPORT_FULFILLED' } })).toBe(0);
    // Nothing was spent: the export still works.
    await exportCall().expect(200);
    expect((await sub()).exportUsed).toBe(true);
  });

  it('a renewal committed between the status read and the compare-and-set: EXPORT_NOT_REQUESTED, exportUsed stays false (final review M4)', async () => {
    await cancelAndRequest();
    const platform = ctx.app.get(PlatformService) as unknown as { currentOrFail: () => Promise<unknown> };
    const original = platform.currentOrFail.bind(platform);
    // The serve reads the still-cancelled row; then a renewal commits on another connection (as billing.service
    // does: ACTIVE, exportRequestedAt and exportUsed cleared) before the serve's UPDATE runs.
    const spy = jest.spyOn(platform, 'currentOrFail').mockImplementationOnce(async () => {
      const stale = await original();
      await ctx.owner.subscription.updateMany({ where: { companyId }, data: { status: 'ACTIVE', cancelsAt: null, exportRequestedAt: null, exportUsed: false } });
      return stale;
    });
    try {
      const res = await exportCall().expect(409);
      expect(JSON.parse(res.body.toString())).toEqual({ requestId: expect.any(String), code: ERROR_CODES.EXPORT_NOT_REQUESTED });
    } finally {
      spy.mockRestore();
    }
    expect(await sub()).toMatchObject({ status: 'ACTIVE', exportUsed: false, exportRequestedAt: null });
    expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'EXPORT_FULFILLED' } })).toBe(0);
  });

  it('a sheet over the row limit is refused EXPORT_TOO_LARGE, and exportUsed stays false', async () => {
    await seed();
    await cancelAndRequest();
    const service = ctx.app.get(FullExportService);
    const limit = jest.spyOn(service, 'maxRowsPerSheet', 'get').mockReturnValue(1);
    try {
      const res = await exportCall();
      expect(res.status).toBe(409);
      expect(JSON.parse(res.body.toString())).toMatchObject({ code: ERROR_CODES.EXPORT_TOO_LARGE });
    } finally {
      limit.mockRestore();
    }
    expect((await sub()).exportUsed).toBe(false);
    expect(service.maxRowsPerSheet).toBe(1_000_000);
  });

  it('the row ceiling is a readonly constant: it cannot be reassigned at runtime', () => {
    const service = ctx.app.get(FullExportService);
    expect(() => {
      (service as { maxRowsPerSheet: number }).maxRowsPerSheet = 1;
    }).toThrow(TypeError);
    expect(service.maxRowsPerSheet).toBe(1_000_000);
  });

  it('streams a sheet larger than one page: 2,500 movements come out as 2,500 rows, in order', async () => {
    await seed();
    const project = await ctx.owner.project.findFirstOrThrow({ where: { companyId } });
    const item = await ctx.owner.item.findFirstOrThrow({ where: { companyId } });
    const base = Date.parse('2026-01-01T00:00:00Z');
    await ctx.owner.movement.createMany({
      data: Array.from({ length: 2_500 }, (_, i) => ({
        companyId,
        projectId: project.id,
        itemId: item.id,
        type: 'RECEIPT' as const,
        direction: 'IN' as const,
        qty: '1',
        unitPrice: '10',
        occurredAt: new Date(base + i * 1_000),
        createdById: founderId,
      })),
    });
    await cancelAndRequest();
    const res = await exportCall().expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as unknown as ArrayBuffer);
    const movements = wb.getWorksheet('Movements')!;
    expect(movements.actualRowCount - 1).toBe(await ctx.owner.movement.count({ where: { companyId } }));
    expect(movements.actualRowCount - 1).toBe(2_501);
    const headers = (movements.getRow(1).values as unknown[]).map((v) => (v === undefined ? '' : String(v)));
    const at = headers.indexOf('Occurred at (UTC)');
    const times = Array.from({ length: movements.actualRowCount - 1 }, (_, i) => (movements.getRow(i + 2).getCell(at).value as Date).getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
  }, 60_000);

  it('a tenant token cannot export (401)', async () => {
    await cancelAndRequest();
    await bearer(http().post(`/platform/companies/${companyId}/export`), founder).expect(401);
    expect((await sub()).exportUsed).toBe(false);
  });

  describe('M17-f: a READ_ONLY company, without cancelling', () => {
    const DAY = 86_400_000;
    const lapsePaid = () =>
      ctx.owner.subscription.update({ where: { companyId }, data: { status: 'ACTIVE', planId: 'BASIC', trialEndsAt: null, periodEndsAt: new Date(Date.now() - 30 * DAY) } });
    const lapseTrial = () => ctx.owner.subscription.update({ where: { companyId }, data: { trialEndsAt: new Date(Date.now() - 30 * DAY) } });
    const request = () => bearer(http().post('/billing/export-request'), founder).send({});
    const reset = () => bearer(http().post(`/platform/companies/${companyId}/export/reset`), token).send({});

    it.each([
      ['a lapsed paid company', lapsePaid],
      ['a lapsed never-paid trial', lapseTrial],
    ])('%s: request, serve, EXPORT_ALREADY_USED, reset, serve again (no cancel in between)', async (_label, lapse) => {
      await lapse();
      await request().expect(200);
      expect((await sub()).status).not.toBe('CANCELLED');
      const res = await exportCall().expect(200);
      expect(res.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      expect((await sub()).exportUsed).toBe(true);
      const again = await exportCall().expect(409);
      expect(JSON.parse(again.body.toString()).code).toBe(ERROR_CODES.EXPORT_ALREADY_USED);
      await reset().expect(200);
      expect((await sub()).exportUsed).toBe(false);
      await exportCall().expect(200);
    });

    it('TRIALING, ACTIVE (even with a scheduled cancel) and GRACE are refused NOT_CANCELLED on serve and on reset, flags untouched', async () => {
      const refused = async (label: string) => {
        await ctx.owner.subscription.update({ where: { companyId }, data: { exportRequestedAt: new Date(), exportUsed: true } });
        const served = await exportCall().expect(409);
        const rest = await reset().expect(409);
        expect({ label, served: JSON.parse(served.body.toString()).details?.reason, reset: rest.body.details?.reason }).toEqual({
          label,
          served: 'NOT_CANCELLED',
          reset: 'NOT_CANCELLED',
        });
        expect((await sub()).exportUsed).toBe(true);
      };
      await refused('TRIALING');
      const future = new Date(Date.now() + 15 * DAY);
      await ctx.owner.subscription.update({ where: { companyId }, data: { status: 'ACTIVE', planId: 'BASIC', trialEndsAt: null, periodEndsAt: future } });
      await refused('ACTIVE');
      await ctx.owner.subscription.update({ where: { companyId }, data: { cancelsAt: future, cancelledAt: future } });
      await refused('ACTIVE scheduled cancel');
      await ctx.owner.subscription.update({ where: { companyId }, data: { cancelsAt: null, cancelledAt: null, periodEndsAt: new Date(Date.now() - 1 * DAY) } });
      await refused('GRACE');
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: { in: ['EXPORT_FULFILLED', 'EXPORT_RESET'] } } })).toBe(0);
    });
  });

  describe('reset (M6-l, Ruling P-5)', () => {
    it('turns exportUsed back to false, audited EXPORT_RESET with the platform admin; the export then works again', async () => {
      await cancelAndRequest();
      await exportCall().expect(200);
      const res = await bearer(http().post(`/platform/companies/${companyId}/export/reset`), token).send({}).expect(200);
      expect(res.body).toMatchObject({ id: companyId, exportUsed: false });
      expect((await sub()).exportUsed).toBe(false);
      const audit = await ctx.owner.auditLog.findFirstOrThrow({ where: { companyId, action: 'EXPORT_RESET' } });
      expect(audit.actorId).toBeNull();
      expect(audit.after).toMatchObject({ platformAdminId: adminId, exportUsed: false });
      expect(audit.before).toMatchObject({ exportUsed: true });
      await exportCall().expect(200);
    });

    it('is refused when the export has not been used (BILLING_ACTION_UNAVAILABLE EXPORT_NOT_USED) or the company is not cancelled', async () => {
      await cancelAndRequest();
      const res = await bearer(http().post(`/platform/companies/${companyId}/export/reset`), token).send({}).expect(409);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.BILLING_ACTION_UNAVAILABLE, details: { status: 'CANCELLED', reason: 'EXPORT_NOT_USED' } });
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'EXPORT_RESET' } })).toBe(0);
    });
  });
});
