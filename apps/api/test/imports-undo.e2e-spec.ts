import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import {
  bilingualHeader,
  dayInZone,
  addDays,
  ERROR_CODES,
  EXAMPLE_MARKER,
  IMPORT_TEMPLATES,
  type ImportKindValue,
  type RoleValue,
} from '@raseed/shared';
import { ProjectAccessService } from '../src/projects/project-access.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant, type Tenant } from './helpers/tenants';

/**
 * Import undo (O1, C22-C24, D-121): POST /imports/:id/undo. One case per kind, each unsafe reason
 * refused with nothing written, the 7 x 24 h boundary, a re-import after an undo, the role, and the
 * ledger-lock races (Review Focus 3).
 */

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const TZ = 'Africa/Nairobi';
const HOUR = 3_600_000;
const WEEK_MS = 7 * 24 * HOUR;

async function workbook(kind: ImportKindValue, rows: Record<string, unknown>[]): Promise<Buffer> {
  const columns = IMPORT_TEMPLATES[kind].columns;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('data');
  ws.addRow(columns.map((c) => bilingualHeader(c)));
  ws.addRow([EXAMPLE_MARKER, ...columns.slice(1).map((c) => c.example)]);
  for (const cells of rows) {
    const out: unknown[] = columns.map(() => null);
    for (const [key, value] of Object.entries(cells)) {
      const i = columns.findIndex((c) => c.key === key);
      if (i < 0) throw new Error(`no column ${key} in ${kind}`);
      out[i] = value;
    }
    ws.addRow(out);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** A company day as the template's day-first text. */
const dmy = (day: string) => `${+day.slice(8, 10)}/${+day.slice(5, 7)}/${day.slice(0, 4)}`;

/** ITEMS rows: one item per code, all in `category`. */
const items = (codes: string[], category: string) => codes.map((code) => ({ code, nameEn: `Item ${code}`, category, unit: 'pc' }));

interface Reason {
  code: string;
  projectId?: string;
  itemId?: string;
  movementId?: string;
  itemCode?: string;
  assetId?: string;
  planLineId?: string;
}

describe('imports: undo (O1, C22-C24, D-121)', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let a: Tenant;
  let sm: string;
  let mgmt: string;
  let smId: string;
  let general: { id: string };
  let cem: { id: string };
  let til: { id: string };

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const server = () => app.getHttpServer();
  const auth = (t: string) => ({ authorization: `Bearer ${t}` });
  const post = (path: string, body: Record<string, unknown>, t = sm) => request(server()).post(path).set(auth(t)).send(body);
  const ago = (ms = 0) => new Date(Date.now() - ms).toISOString();
  const daysAgo = (n: number) => dmy(addDays(dayInZone(new Date(), TZ), -n));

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
    return { id: user.id, token: forgeAccess(t.token, { sub: user.id, role, hpid: null, sv: 1, did: 'device-x' }) };
  }

  /** Uploads and commits a file; returns the COMMITTED job's id. */
  async function imported(kind: ImportKindValue, rows: Record<string, unknown>[], projectId: string | null = a.projectId): Promise<string> {
    let req = request(server()).post('/imports').set(auth(sm)).field('kind', kind);
    if (projectId !== null) req = req.field('projectId', projectId);
    const up = await req.attach('file', await workbook(kind, rows), { filename: 'undo.xlsx', contentType: XLSX }).expect(201);
    expect(up.body.issues.filter((i: { severity: string }) => i.severity === 'ERROR')).toEqual([]);
    const done = await post(`/imports/${up.body.id}/commit`, {}).expect(200);
    expect(done.body.status).toBe('COMMITTED');
    return up.body.id as string;
  }
  const undo = (id: string, body: Record<string, unknown> = { reason: 'wrong file' }, t = sm) => post(`/imports/${id}/undo`, body, t);

  /** Every count an undo could change; a refusal must leave each one as it was. */
  async function snapshot() {
    const where = { companyId: a.companyId };
    return {
      movements: await ctx.owner.movement.count({ where }),
      voided: await ctx.owner.movement.count({ where: { ...where, voided: true } }),
      items: await ctx.owner.item.count({ where }),
      activeItems: await ctx.owner.item.count({ where: { ...where, active: true } }),
      categories: await ctx.owner.category.count({ where }),
      assets: await ctx.owner.asset.count({ where }),
      planLines: await ctx.owner.planLine.count({ where }),
      audits: await ctx.owner.auditLog.count({ where }),
      reversed: await ctx.owner.importJob.count({ where: { ...where, status: 'REVERSED' } }),
      balances: (await ctx.owner.itemBalance.findMany({ where, orderBy: [{ projectId: 'asc' }, { itemId: 'asc' }] })).map(
        (b) => `${b.projectId}:${b.itemId}:${b.qty.toString()}:${b.value.toString()}`,
      ),
    };
  }

  /** Expects 409 IMPORT_UNDO_UNSAFE with exactly these reasons (any order) and nothing written. */
  async function expectUnsafe(id: string, reasons: Reason[], body?: Record<string, unknown>) {
    const before = await snapshot();
    const res = await undo(id, body).expect(409);
    expect(res.body.code).toBe(ERROR_CODES.IMPORT_UNDO_UNSAFE);
    const got = res.body.details.reasons as Reason[];
    const key = (r: Reason) => JSON.stringify(Object.entries(r).sort());
    expect(got.map(key).sort()).toEqual(reasons.map(key).sort());
    expect(await snapshot()).toEqual(before);
    const job = await ctx.owner.importJob.findUniqueOrThrow({ where: { id } });
    expect(job).toMatchObject({ status: 'COMMITTED', reversedAt: null, reversedById: null });
    return res.body;
  }

  const tagged = (jobId: string) =>
    ctx.owner.movement.findMany({ where: { companyId: a.companyId, importJobId: jobId }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] });
  const qtyOf = async (itemId: string, projectId = a.projectId) =>
    (await ctx.owner.itemBalance.findUnique({ where: { projectId_itemId: { projectId, itemId } } }))?.qty.toString() ?? '0';

  beforeEach(async () => {
    await resetDb(ctx);
    a = await makeTenant(app, ctx, 'undo-a');
    const s = await roleToken(a, 'STORES_MANAGER');
    sm = s.token;
    smId = s.id;
    mgmt = a.token; // the founder is MANAGEMENT
    general = await ctx.owner.category.create({ data: { companyId: a.companyId, nameEn: 'General' } });
    cem = await ctx.owner.item.create({ data: { companyId: a.companyId, code: 'CEM-001', nameEn: 'Cement', categoryId: general.id, unit: 'bag' } });
    til = await ctx.owner.item.create({ data: { companyId: a.companyId, code: 'TIL-002', nameEn: 'Tile', categoryId: general.id, unit: 'box' } });
  });

  describe('MOVEMENTS and OPENING_BALANCES', () => {
    it('undo of a MOVEMENTS import writes one VOID per row, visible on the card, and REVERSED', async () => {
      const day = daysAgo(3);
      const id = await imported('MOVEMENTS', [
        { date: day, type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '5' },
        { date: day, type: 'ISSUE', itemCode: 'CEM-001', qty: 4 },
        { date: day, type: 'RECEIPT', itemCode: 'TIL-002', qty: 5 },
      ]);
      const rows = await tagged(id);
      expect(rows).toHaveLength(3);
      // A hand-made row in the same ledger is not the import's and survives.
      await post('/movements/receipt', { projectId: a.projectId, itemId: cem.id, qty: '2', unitPrice: '5', occurredAt: ago(HOUR) }).expect(201);

      const res = await undo(id, { reason: '  wrong supplier file  ' }).expect(200);
      expect(res.body).toMatchObject({ id, status: 'REVERSED', reversedById: smId });
      expect(Date.parse(res.body.reversedAt)).not.toBeNaN();

      const voids = await ctx.owner.movement.findMany({ where: { companyId: a.companyId, type: 'VOID' } });
      expect(voids.map((v) => v.voidsMovementId).sort()).toEqual(rows.map((r) => r.id).sort());
      // C24: the undo's VOID rows are not the import's rows; the reason is trimmed onto each.
      expect(voids.every((v) => v.importJobId === null && v.reason === 'wrong supplier file' && v.createdById === smId)).toBe(true);
      expect((await tagged(id)).every((r) => r.voided)).toBe(true);
      expect(await qtyOf(cem.id)).toBe('2');
      expect(await qtyOf(til.id)).toBe('0');

      // The card shows each imported row and its VOID (C22: the pair stays visible).
      const card = await request(server()).get(`/items/${cem.id}/card`).query({ projectId: a.projectId }).set(auth(sm)).expect(200);
      const cardRows = card.body.rows as { id: string; type: string; voided?: boolean }[];
      for (const r of rows.filter((m) => m.itemId === cem.id)) {
        expect(cardRows.some((c) => c.id === r.id)).toBe(true);
        expect(cardRows.some((c) => c.id === voids.find((v) => v.voidsMovementId === r.id)!.id && c.type === 'VOID')).toBe(true);
      }

      const audits = await ctx.owner.auditLog.findMany({ where: { companyId: a.companyId, action: 'IMPORT_REVERSED' } });
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        entity: 'ImportJob',
        entityId: id,
        actorId: smId,
        after: { jobId: id, kind: 'MOVEMENTS', projectId: a.projectId, counts: { voided: 3 }, reason: 'wrong supplier file', mode: 'VOIDED' },
      });
      // No per-row MOVEMENT_VOIDED: one audit row for the undo.
      expect(await ctx.owner.auditLog.count({ where: { companyId: a.companyId, action: 'MOVEMENT_VOIDED' } })).toBe(0);

      // A second undo, and a commit of the undone job, are refused by name (no 500 on the status CHECK).
      expect((await undo(id).expect(409)).body).toMatchObject({ code: ERROR_CODES.IMPORT_ALREADY_REVERSED, details: { id } });
      expect((await post(`/imports/${id}/commit`, {}).expect(409)).body).toMatchObject({ code: ERROR_CODES.IMPORT_ALREADY_REVERSED, details: { id } });
    });

    it('opening balances undo refused when a later issue would go negative', async () => {
      const id = await imported('OPENING_BALANCES', [
        { itemCode: 'CEM-001', qty: 10, unitCost: '5', date: daysAgo(5) },
        { itemCode: 'TIL-002', qty: 4, unitCost: '2', date: daysAgo(5) },
      ]);
      await post('/movements/issue', { projectId: a.projectId, itemId: cem.id, qty: '6', occurredAt: ago(HOUR) }).expect(201);
      await post('/movements/issue', { projectId: a.projectId, itemId: til.id, qty: '1', occurredAt: ago(HOUR) }).expect(201);
      // Both ledgers are named, not only the first.
      await expectUnsafe(id, [
        { code: 'INSUFFICIENT_STOCK', projectId: a.projectId, itemId: cem.id },
        { code: 'INSUFFICIENT_STOCK', projectId: a.projectId, itemId: til.id },
      ]);
    });

    it('Review Focus 3: an imported receipt whose stock was since transferred to another project refuses, and writes nothing', async () => {
      const b = await ctx.owner.project.create({ data: { companyId: a.companyId, name: 'Site B' } });
      const id = await imported('MOVEMENTS', [{ date: daysAgo(3), type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '5' }]);
      const sent = await post('/transfers', {
        fromProjectId: a.projectId,
        toProjectId: b.id,
        occurredAt: ago(3 * HOUR),
        lines: [{ itemId: cem.id, qty: '10' }],
      }).expect(201);
      await post(`/transfers/${sent.body.id}/receive`, {
        occurredAt: ago(2 * HOUR),
        lines: sent.body.lines.map((l: { id: string; sentQty: string }) => ({ lineId: l.id, receivedQty: l.sentQty })),
      }).expect(201);
      const lineBefore = await ctx.owner.transferLine.findMany({ where: { companyId: a.companyId } });

      await expectUnsafe(id, [{ code: 'INSUFFICIENT_STOCK', projectId: a.projectId, itemId: cem.id }]);
      expect(await qtyOf(cem.id, b.id)).toBe('10');
      expect(await ctx.owner.transferLine.findMany({ where: { companyId: a.companyId } })).toEqual(lineBefore);
    });

    it('an imported issue with a return outside the job refuses; with the return in the job both are voided', async () => {
      const day = daysAgo(3);
      const id = await imported('MOVEMENTS', [
        { date: day, type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '5' },
        { date: day, type: 'ISSUE', itemCode: 'CEM-001', qty: 4 },
      ]);
      const issue = (await tagged(id)).find((m) => m.type === 'ISSUE')!;
      const ret = await post('/movements/return-from-site', {
        projectId: a.projectId,
        itemId: cem.id,
        qty: '1',
        sourceMovementId: issue.id,
        returnReason: 'EXCESS',
        occurredAt: ago(HOUR),
      }).expect(201);
      await expectUnsafe(id, [{ code: 'MOVEMENT_HAS_DEPENDENTS', movementId: issue.id }]);

      // A voided return no longer names the issue: the undo then passes.
      await post(`/movements/${ret.body.id}/void`, { reason: 'entered twice' }).expect(201);
      await undo(id).expect(200);

      // A return the job itself wrote is voided with its issue. Imported returns carry no source
      // today (the template has no column), so the tagged return is planted as a future import would write it.
      const id2 = await imported('MOVEMENTS', [
        { date: day, type: 'RECEIPT', itemCode: 'TIL-002', qty: 10, unitPrice: '5' },
        { date: day, type: 'ISSUE', itemCode: 'TIL-002', qty: 4 },
      ]);
      const issue2 = (await tagged(id2)).find((m) => m.type === 'ISSUE')!;
      await ctx.owner.movement.create({
        data: {
          companyId: a.companyId,
          projectId: a.projectId,
          itemId: til.id,
          type: 'RETURN_FROM_SITE',
          direction: 'IN',
          qty: '1',
          occurredAt: new Date(issue2.occurredAt.getTime() + 1),
          sourceMovementId: issue2.id,
          returnReason: 'EXCESS',
          createdById: smId,
          importJobId: id2,
        },
      });
      await undo(id2).expect(200);
      const after = await tagged(id2);
      expect(after).toHaveLength(3);
      expect(after.every((m) => m.voided)).toBe(true);
      expect(await qtyOf(til.id)).toBe('0');
    });

    it('a row corrected since refuses', async () => {
      const day = daysAgo(3);
      const id = await imported('MOVEMENTS', [
        { date: day, type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '5' },
        { date: day, type: 'RECEIPT', itemCode: 'TIL-002', qty: 8, unitPrice: '5' },
      ]);
      const [r1, r2] = await tagged(id);
      await post(`/movements/${r1!.id}/void`, { reason: 'wrong row' }).expect(201);
      await post(`/movements/${r2!.id}/correct`, {
        reason: 'counted again',
        replacement: { projectId: a.projectId, itemId: r2!.itemId, qty: '7', unitPrice: '5', occurredAt: r2!.occurredAt.toISOString() },
      }).expect(201);
      // Every reason, not only the first: the voided row and the corrected one.
      await expectUnsafe(id, [
        { code: 'MOVEMENT_ALREADY_VOIDED', movementId: r1!.id },
        { code: 'MOVEMENT_ALREADY_VOIDED', movementId: r2!.id },
      ]);
    });

    it('an open edit request refuses', async () => {
      const id = await imported('MOVEMENTS', [{ date: daysAgo(3), type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '5' }]);
      const [r] = await tagged(id);
      const request = await ctx.owner.editRequest.create({
        data: { companyId: a.companyId, projectId: a.projectId, movementId: r!.id, kind: 'VOID', reason: 'please void', requestedById: a.colleagueId },
      });
      await expectUnsafe(id, [{ code: 'EDIT_REQUEST_PENDING', movementId: r!.id }]);
      // A decided request does not block.
      await ctx.owner.editRequest.update({ where: { id: request.id }, data: { status: 'REJECTED', decidedById: smId, decidedAt: new Date() } });
      await undo(id).expect(200);
    });

    it('an archived project refuses', async () => {
      const id = await imported('MOVEMENTS', [{ date: daysAgo(3), type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '5' }]);
      await post(`/projects/${a.projectId}/archive`, {}, mgmt).expect(201);
      await expectUnsafe(id, [{ code: 'PROJECT_ARCHIVED', projectId: a.projectId }]);
    });

    it('a late price on an imported receipt refuses', async () => {
      const id = await imported('MOVEMENTS', [{ date: daysAgo(3), type: 'RECEIPT', itemCode: 'CEM-001', qty: 10 }]);
      const [r] = await tagged(id);
      expect(r!.pricePending).toBe(true);
      await request(server()).patch(`/movements/${r!.id}/price`).set(auth(sm)).send({ unitPrice: '7' }).expect(200);
      await expectUnsafe(id, [{ code: 'LATE_PRICE', movementId: r!.id }]);
    });
  });

  describe('ITEMS', () => {

    it('ITEMS undo deletes unused items and the categories it created', async () => {
      const id = await imported('ITEMS', [...items(['NEW-001', 'NEW-002'], 'Imported cat'), ...items(['NEW-003'], 'General'), ...items(['NEW-004'], 'Shared cat')], null);
      const createdCats = await ctx.owner.category.findMany({ where: { companyId: a.companyId, importJobId: id } });
      expect(createdCats.map((c) => c.nameEn).sort()).toEqual(['Imported cat', 'Shared cat']);
      // A hand-made item put since into a category the import created keeps that category.
      const shared = createdCats.find((c) => c.nameEn === 'Shared cat')!;
      await post('/catalog/items', { code: 'HAND-001', nameEn: 'By hand', categoryId: shared.id, unit: 'pc' }).expect(201);

      const res = await undo(id).expect(200);
      expect(res.body.status).toBe('REVERSED');
      expect(await ctx.owner.item.count({ where: { companyId: a.companyId, importJobId: id } })).toBe(0);
      expect((await ctx.owner.item.findMany({ where: { companyId: a.companyId }, orderBy: { code: 'asc' } })).map((i) => i.code)).toEqual([
        'CEM-001',
        'HAND-001',
        'TIL-002',
      ]);
      expect((await ctx.owner.category.findMany({ where: { companyId: a.companyId }, orderBy: { nameEn: 'asc' } })).map((c) => c.nameEn)).toEqual([
        'General',
        'Shared cat',
      ]);
      const audit = await ctx.owner.auditLog.findFirstOrThrow({ where: { companyId: a.companyId, action: 'IMPORT_REVERSED' } });
      expect(audit.after).toMatchObject({ kind: 'ITEMS', projectId: null, counts: { items: 4, categories: 1 }, mode: 'DELETED' });
    });

    it('ITEMS undo with a used item refuses with canDeactivate; deactivateItems then deactivates', async () => {
      const id = await imported('ITEMS', items(['NEW-001', 'NEW-002', 'NEW-003'], 'Imported cat'), null);
      const [n1, n2, n3] = await ctx.owner.item.findMany({ where: { companyId: a.companyId, importJobId: id }, orderBy: { code: 'asc' } });
      // NEW-001: a movement, voided since (a voided movement still keeps the row, C23).
      const rec = await post('/movements/receipt', { projectId: a.projectId, itemId: n1!.id, qty: '2', unitPrice: '5', occurredAt: ago(HOUR) }).expect(201);
      await post(`/movements/${rec.body.id}/void`, { reason: 'wrong item' }).expect(201);
      // NEW-002: a plan line. NEW-003 is unused.
      await post('/plans', { projectId: a.projectId, itemId: n2!.id, plannedQty: '5' }).expect(201);

      const body = await expectUnsafe(id, [
        { code: 'ITEM_IN_USE', itemCode: 'NEW-001' },
        { code: 'ITEM_IN_USE', itemCode: 'NEW-002' },
      ]);
      expect(body.details.canDeactivate).toBe(true);

      const res = await undo(id, { reason: 'wrong list', deactivateItems: true }).expect(200);
      expect(res.body.status).toBe('REVERSED');
      const after = await ctx.owner.item.findMany({ where: { companyId: a.companyId, importJobId: id }, orderBy: { code: 'asc' } });
      expect(after.map((i) => [i.code, i.active])).toEqual([
        ['NEW-001', false],
        ['NEW-002', false],
        ['NEW-003', false],
      ]);
      expect(n3).toBeDefined();
      // Hand-made items stay active; the import's category stays (its items do).
      expect(await ctx.owner.item.count({ where: { companyId: a.companyId, importJobId: null, active: false } })).toBe(0);
      expect(await ctx.owner.category.count({ where: { companyId: a.companyId, importJobId: id } })).toBe(1);
      const audit = await ctx.owner.auditLog.findFirstOrThrow({ where: { companyId: a.companyId, action: 'IMPORT_REVERSED' } });
      expect(audit.after).toMatchObject({ kind: 'ITEMS', counts: { items: 3 }, mode: 'DEACTIVATED', reason: 'wrong list' });
    });

    it('deactivateItems: true on a job that is not ITEMS is a validation error; false is accepted', async () => {
      const id = await imported('MOVEMENTS', [{ date: daysAgo(3), type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '5' }]);
      const res = await undo(id, { reason: 'x', deactivateItems: true }).expect(422);
      expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      await undo(id, { reason: 'x', deactivateItems: false }).expect(200);
    });

    it('ITEM_IN_USE through a transfer line and through a project item setting', async () => {
      const id = await imported('ITEMS', items(['NEW-001', 'NEW-002', 'NEW-003'], 'Imported cat'), null);
      const [n1, n2] = await ctx.owner.item.findMany({ where: { companyId: a.companyId, importJobId: id }, orderBy: { code: 'asc' } });
      // A transfer line alone (no movement): planted, since the API always writes its TRANSFER_OUT with it.
      const b = await ctx.owner.project.create({ data: { companyId: a.companyId, name: 'Site B' } });
      const transfer = await ctx.owner.transfer.create({
        data: { companyId: a.companyId, fromProjectId: a.projectId, toProjectId: b.id, occurredAt: new Date(), dispatchedById: smId },
      });
      await ctx.owner.transferLine.create({ data: { companyId: a.companyId, transferId: transfer.id, itemId: n1!.id, sentQty: '1' } });
      await ctx.owner.projectItemSetting.create({ data: { companyId: a.companyId, projectId: a.projectId, itemId: n2!.id, minQty: '3' } });
      const body = await expectUnsafe(id, [
        { code: 'ITEM_IN_USE', itemCode: 'NEW-001' },
        { code: 'ITEM_IN_USE', itemCode: 'NEW-002' },
      ]);
      expect(body.details.canDeactivate).toBe(true);
    });

    it('ITEM_IN_USE through a stock count line (D-243)', async () => {
      const id = await imported('ITEMS', items(['NEW-001'], 'Imported cat'), null);
      const item = await ctx.owner.item.findFirstOrThrow({ where: { companyId: a.companyId, importJobId: id } });
      const count = await ctx.owner.stockCount.create({ data: { companyId: a.companyId, projectId: a.projectId, startedById: smId } });
      await ctx.owner.stockCountLine.create({ data: { companyId: a.companyId, countId: count.id, itemId: item.id } });
      await expectUnsafe(id, [{ code: 'ITEM_IN_USE', itemCode: 'NEW-001' }]);
    });

    it('an item edited since the commit refuses with ITEM_EDITED (no deactivate offer); an untouched job still undoes', async () => {
      const id = await imported('ITEMS', items(['NEW-001', 'NEW-002'], 'Imported cat'), null);
      const [n1] = await ctx.owner.item.findMany({ where: { companyId: a.companyId, importJobId: id }, orderBy: { code: 'asc' } });
      await request(server()).patch(`/catalog/items/${n1!.id}`).set(auth(sm)).send({ nameEn: 'Renamed by hand' }).expect(200);
      const body = await expectUnsafe(id, [{ code: 'ITEM_EDITED', itemCode: 'NEW-001' }]);
      expect(body.details.canDeactivate).toBeUndefined();
      expect((await ctx.owner.item.findUniqueOrThrow({ where: { id: n1!.id } })).nameEn).toBe('Renamed by hand');
      // Deactivating discards no edit, so it is still allowed.
      await undo(id, { reason: 'wrong list', deactivateItems: true }).expect(200);
      expect((await ctx.owner.item.findUniqueOrThrow({ where: { id: n1!.id } })).active).toBe(false);

      // Control: an untouched ITEMS job undoes.
      const id2 = await imported('ITEMS', items(['NEW-009'], 'Other cat'), null);
      await undo(id2).expect(200);
      expect(await ctx.owner.item.count({ where: { companyId: a.companyId, importJobId: id2 } })).toBe(0);
    });
  });

  describe('ASSETS and PLAN_LINES', () => {
    it('ASSETS undo deletes unassigned assets; an assigned one refuses', async () => {
      const hand = await ctx.owner.asset.create({ data: { companyId: a.companyId, name: 'Hand ladder', unitPrice: '10', totalQty: 1 } });
      const id = await imported('ASSETS', [
        { name: 'Drill', unitPrice: '100', totalQty: 2 },
        { name: 'Saw', unitPrice: '50', totalQty: 1 },
      ], null);
      const [drill] = await ctx.owner.asset.findMany({ where: { companyId: a.companyId, importJobId: id }, orderBy: { name: 'asc' } });
      const assigned = await post(`/assets/${drill!.id}/assign`, { qty: 1, projectId: a.projectId, issuedAt: ago(2 * HOUR) }).expect(201);
      // Returned is still assigned once: the assignment row keeps the asset (C23).
      await post(`/assets/assignments/${assigned.body.id}/return`, { returnedAt: ago(HOUR), condition: 'GOOD' }).expect(201);
      await expectUnsafe(id, [{ code: 'ASSET_ASSIGNED', assetId: drill!.id }]);

      const id2 = await imported('ASSETS', [{ name: 'Mixer', unitPrice: '300', totalQty: 1 }], null);
      await undo(id2).expect(200);
      expect(await ctx.owner.asset.count({ where: { companyId: a.companyId, importJobId: id2 } })).toBe(0);
      expect(await ctx.owner.asset.findUnique({ where: { id: hand.id } })).not.toBeNull();
      expect(await ctx.owner.asset.count({ where: { companyId: a.companyId, importJobId: id } })).toBe(2);
      const audit = await ctx.owner.auditLog.findFirstOrThrow({ where: { companyId: a.companyId, action: 'IMPORT_REVERSED' } });
      expect(audit.after).toMatchObject({ kind: 'ASSETS', counts: { assets: 1 }, mode: 'DELETED' });
    });

    it('an asset edited since the commit refuses with ASSET_EDITED; an untouched job still undoes', async () => {
      const id = await imported('ASSETS', [
        { name: 'Drill', unitPrice: '100', totalQty: 2 },
        { name: 'Saw', unitPrice: '50', totalQty: 1 },
      ], null);
      const [drill] = await ctx.owner.asset.findMany({ where: { companyId: a.companyId, importJobId: id }, orderBy: { name: 'asc' } });
      await request(server()).patch(`/assets/${drill!.id}`).set(auth(sm)).send({ unitPrice: '120' }).expect(200);
      await expectUnsafe(id, [{ code: 'ASSET_EDITED', assetId: drill!.id }]);
      expect((await ctx.owner.asset.findUniqueOrThrow({ where: { id: drill!.id } })).unitPrice.toString()).toBe('120');

      const id2 = await imported('ASSETS', [{ name: 'Mixer', unitPrice: '300', totalQty: 1 }], null);
      await undo(id2).expect(200);
      expect(await ctx.owner.asset.count({ where: { companyId: a.companyId, importJobId: id2 } })).toBe(0);
    });

    it('a plan line edited since the commit refuses with PLAN_LINE_EDITED; an untouched job still undoes', async () => {
      const id = await imported('PLAN_LINES', [{ itemCode: 'TIL-002', plannedQty: 12 }]);
      const line = await ctx.owner.planLine.findFirstOrThrow({ where: { companyId: a.companyId, importJobId: id } });
      await request(server()).patch(`/plans/${line.id}`).set(auth(sm)).send({ plannedQty: '15' }).expect(200);
      await expectUnsafe(id, [{ code: 'PLAN_LINE_EDITED', planLineId: line.id }]);
      expect((await ctx.owner.planLine.findUniqueOrThrow({ where: { id: line.id } })).plannedQty.toString()).toBe('15');

      const id2 = await imported('PLAN_LINES', [{ itemCode: 'CEM-001', plannedQty: 4 }]);
      await undo(id2).expect(200);
      expect(await ctx.owner.planLine.count({ where: { companyId: a.companyId, importJobId: id2 } })).toBe(0);
    });

    it('PLAN_LINES undo deletes its lines', async () => {
      const hand = await post('/plans', { projectId: a.projectId, itemId: cem.id, plannedQty: '5' }).expect(201);
      const id = await imported('PLAN_LINES', [{ itemCode: 'TIL-002', plannedQty: 12 }]);
      expect(await ctx.owner.planLine.count({ where: { companyId: a.companyId, importJobId: id } })).toBe(1);
      await undo(id).expect(200);
      expect(await ctx.owner.planLine.count({ where: { companyId: a.companyId, importJobId: id } })).toBe(0);
      expect(await ctx.owner.planLine.findUnique({ where: { id: hand.body.id } })).not.toBeNull();
      const audit = await ctx.owner.auditLog.findFirstOrThrow({ where: { companyId: a.companyId, action: 'IMPORT_REVERSED' } });
      expect(audit.after).toMatchObject({ kind: 'PLAN_LINES', projectId: a.projectId, counts: { planLines: 1 }, mode: 'DELETED' });
    });
  });

  describe('FR-M2: a plan-line edit after an undo deleted the line', () => {
    it('an edit sent after the undo answers 404 NOT_FOUND', async () => {
      const id = await imported('PLAN_LINES', [{ itemCode: 'TIL-002', plannedQty: 12 }]);
      const line = await ctx.owner.planLine.findFirstOrThrow({ where: { companyId: a.companyId, importJobId: id } });
      await undo(id).expect(200);
      const res = await request(server()).patch(`/plans/${line.id}`).set(auth(sm)).send({ plannedQty: '15' }).expect(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('an edit that read the line just before the undo deleted it answers 404 NOT_FOUND, not 500', async () => {
      const id = await imported('PLAN_LINES', [{ itemCode: 'TIL-002', plannedQty: 12 }]);
      const line = await ctx.owner.planLine.findFirstOrThrow({ where: { companyId: a.companyId, importJobId: id } });
      // The interleave: the PATCH has read the line (writableLine), then the undo commits, then the PATCH writes.
      const access = ctx.app.get(ProjectAccessService);
      const writable = access.assertWritable.bind(access);
      jest.spyOn(access, 'assertWritable').mockImplementationOnce(async (projectId: string) => {
        await writable(projectId);
        await undo(id).expect(200);
      });
      const res = await request(server()).patch(`/plans/${line.id}`).set(auth(sm)).send({ plannedQty: '15' }).expect(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect(await ctx.owner.planLine.findUnique({ where: { id: line.id } })).toBeNull();
      expect(await ctx.owner.auditLog.count({ where: { companyId: a.companyId, action: 'PLAN_LINE_UPDATED' } })).toBe(0);
    });
  });

  describe('window, status and role', () => {
    it('7 x 24 h boundary: 1 ms before accepted, at +1 ms IMPORT_UNDO_EXPIRED', async () => {
      const id = await imported('MOVEMENTS', [{ date: daysAgo(3), type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '5' }]);
      const id2 = await imported('MOVEMENTS', [{ date: daysAgo(3), type: 'RECEIPT', itemCode: 'TIL-002', qty: 10, unitPrice: '5' }]);
      const committedAt = (await ctx.owner.importJob.findUniqueOrThrow({ where: { id } })).committedAt!;
      const committedAt2 = (await ctx.owner.importJob.findUniqueOrThrow({ where: { id: id2 } })).committedAt!;
      // A paid subscription well past the jump, so the company stays writable a week on (D-049).
      const periodEndsAt = new Date(Date.now() + 60 * 24 * HOUR);
      await ctx.owner.subscription.update({
        where: { companyId: a.companyId },
        data: { status: 'ACTIVE', trialEndsAt: null, periodStartsAt: new Date(Date.now() - 24 * HOUR), periodEndsAt },
      });

      ctx.clock.set(new Date(committedAt2.getTime() + WEEK_MS + 1));
      const before = await snapshot();
      const res = await undo(id2).expect(409);
      expect(res.body).toMatchObject({ code: ERROR_CODES.IMPORT_UNDO_EXPIRED, details: { id: id2 } });
      expect(await snapshot()).toEqual(before);

      ctx.clock.set(new Date(committedAt2.getTime() + WEEK_MS));
      // Exactly 7 x 24 h is still inside the window (`now > committedAt + 7 days` expires).
      await undo(id2).expect(200);

      ctx.clock.set(new Date(committedAt.getTime() + WEEK_MS - 1));
      await undo(id).expect(200);
    });

    it('a job committed before imports were tagged (no row carries its id) is IMPORT_UNDO_EXPIRED', async () => {
      const job = await ctx.owner.importJob.create({
        data: {
          companyId: a.companyId,
          kind: 'MOVEMENTS',
          projectId: a.projectId,
          status: 'COMMITTED',
          fileName: 'old.xlsx',
          fileSha256: 'a'.repeat(64),
          rowsSha256: 'b'.repeat(64),
          rowCount: 1,
          date1904: false,
          rows: [],
          issues: [],
          createdById: smId,
          committedById: smId,
          committedAt: new Date(),
        },
      });
      const res = await undo(job.id).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.IMPORT_UNDO_EXPIRED);
    });

    it('a VALIDATED or INVALID job is IMPORT_NOT_COMMITTED; another company\'s job is 404', async () => {
      const up = await request(server())
        .post('/imports')
        .set(auth(sm))
        .field('kind', 'MOVEMENTS')
        .field('projectId', a.projectId)
        .attach('file', await workbook('MOVEMENTS', [{ date: daysAgo(3), type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '5' }]), {
          filename: 'v.xlsx',
          contentType: XLSX,
        })
        .expect(201);
      expect((await undo(up.body.id).expect(409)).body).toMatchObject({ code: ERROR_CODES.IMPORT_NOT_COMMITTED, details: { id: up.body.id, status: 'VALIDATED' } });
      const bad = await request(server())
        .post('/imports')
        .set(auth(sm))
        .field('kind', 'MOVEMENTS')
        .field('projectId', a.projectId)
        .attach('file', await workbook('MOVEMENTS', [{ date: daysAgo(3), type: 'RECEIPT', itemCode: 'NOPE-1', qty: 10 }]), {
          filename: 'i.xlsx',
          contentType: XLSX,
        })
        .expect(201);
      expect(bad.body.status).toBe('INVALID');
      expect((await undo(bad.body.id).expect(409)).body.code).toBe(ERROR_CODES.IMPORT_NOT_COMMITTED);

      const other = await makeTenant(app, ctx, 'undo-b');
      const otherSm = await roleToken(other, 'STORES_MANAGER');
      expect((await undo(up.body.id, { reason: 'x' }, otherSm.token).expect(404)).body.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('a re-import of the same file after undo is accepted', async () => {
      const rows = [{ date: daysAgo(3), type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '5' }];
      const id = await imported('MOVEMENTS', rows);
      await undo(id).expect(200);
      const again = await imported('MOVEMENTS', rows);
      expect(again).not.toBe(id);
      expect(await qtyOf(cem.id)).toBe('10');
      // OPENING_BALANCES too: a voided opening balance no longer reads as ALREADY_EXISTS.
      const ob = [{ itemCode: 'TIL-002', qty: 3, unitCost: '2', date: daysAgo(5) }];
      await undo(await imported('OPENING_BALANCES', ob)).expect(200);
      await imported('OPENING_BALANCES', ob);
      expect(await qtyOf(til.id)).toBe('3');
    });

    it('MANAGEMENT gets 403', async () => {
      const id = await imported('MOVEMENTS', [{ date: daysAgo(3), type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '5' }]);
      const before = await snapshot();
      const res = await undo(id, { reason: 'x' }, mgmt).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.FORBIDDEN);
      expect(await snapshot()).toEqual(before);
    });
  });

  describe('races on the ledger lock (Review Focus 3)', () => {
    /**
     * Holds CEM-001's item row (the ledger lock's row) so each request parks before it decides
     * anything, fires them one at a time in the given order (each counted as parked in the
     * database before the next starts), then releases. Row-lock waiters are served in arrival
     * order, so the first request runs first.
     */
    async function inOrder<T>(fires: (() => Promise<T>)[], itemId = cem.id): Promise<T[]> {
      let release!: () => void;
      const released = new Promise<void>((r) => (release = r));
      let held!: () => void;
      const holding = new Promise<void>((r) => (held = r));
      const holder = ctx.owner.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "items" WHERE "id" = ${itemId}::uuid FOR UPDATE`;
          held();
          await released;
        },
        { timeout: 30_000 },
      );
      await holding;
      const pending: Promise<T>[] = [];
      try {
        for (const fire of fires) {
          pending.push(fire());
          const want = BigInt(pending.length);
          const start = Date.now();
          for (;;) {
            const rows = await ctx.owner.$queryRaw<{ n: bigint }[]>`
              SELECT count(*) AS n FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock' AND query NOT LIKE '%pg_stat_activity%'`;
            if ((rows[0]?.n ?? 0n) >= want) break;
            if (Date.now() - start > 5_000) throw new Error(`only ${rows[0]?.n} of ${want} requests parked`);
            await new Promise((r) => setTimeout(r, 20));
          }
        }
      } finally {
        release();
        await holder;
      }
      return Promise.all(pending);
    }

    it('undo against a concurrent issue on the same ledger: exactly one succeeds', async () => {
      const id = await imported('MOVEMENTS', [{ date: daysAgo(3), type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '5' }]);
      const [issueRes, undoRes] = await inOrder([
        () => post('/movements/issue', { projectId: a.projectId, itemId: cem.id, qty: '6', occurredAt: ago(HOUR) }).then((r) => r),
        () => undo(id).then((r) => r),
      ]);
      expect([issueRes!.status, undoRes!.status]).toEqual([201, 409]);
      expect(undoRes!.body.code).toBe(ERROR_CODES.IMPORT_UNDO_UNSAFE);
      expect(await ctx.owner.movement.count({ where: { companyId: a.companyId, type: 'VOID' } })).toBe(0);
      expect(await qtyOf(cem.id)).toBe('4');

      // The other order: the undo first, then the issue finds nothing to issue.
      const id2 = await imported('MOVEMENTS', [{ date: daysAgo(2), type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '5' }]);
      const [undo2, issue2] = await inOrder([
        () => undo(id2).then((r) => r),
        () => post('/movements/issue', { projectId: a.projectId, itemId: cem.id, qty: '6', occurredAt: ago(HOUR) }).then((r) => r),
      ]);
      expect([undo2!.status, issue2!.status]).toEqual([200, 409]);
      expect(issue2!.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      expect(await qtyOf(cem.id)).toBe('4');
    });

    it('undo against a concurrent return naming an imported issue: exactly one succeeds (the lock guards the dependents read)', async () => {
      const day = daysAgo(3);
      const id = await imported('MOVEMENTS', [
        { date: day, type: 'RECEIPT', itemCode: 'CEM-001', qty: 10, unitPrice: '5' },
        { date: day, type: 'ISSUE', itemCode: 'CEM-001', qty: 4 },
      ]);
      const issue = (await tagged(id)).find((m) => m.type === 'ISSUE')!;
      const [retRes, undoRes] = await inOrder([
        () =>
          post('/movements/return-from-site', {
            projectId: a.projectId,
            itemId: cem.id,
            qty: '1',
            sourceMovementId: issue.id,
            returnReason: 'EXCESS',
            occurredAt: ago(HOUR),
          }).then((r) => r),
        () => undo(id).then((r) => r),
      ]);
      expect([retRes!.status, undoRes!.status]).toEqual([201, 409]);
      expect(undoRes!.body.details.reasons).toEqual([{ code: 'MOVEMENT_HAS_DEPENDENTS', movementId: issue.id }]);
      // Never a live return naming a voided issue.
      const live = await ctx.owner.movement.count({
        where: { companyId: a.companyId, type: 'RETURN_FROM_SITE', voided: false, sourceMovementId: issue.id },
      });
      expect(live).toBe(1);
      expect((await ctx.owner.movement.findUniqueOrThrow({ where: { id: issue.id } })).voided).toBe(false);
    });

    it('ITEMS undo against a concurrent movement on an imported item: the movement first refuses the undo cleanly; the undo first leaves nothing to move', async () => {
      const id = await imported('ITEMS', items(['NEW-001'], 'Imported cat'), null);
      const n1 = await ctx.owner.item.findFirstOrThrow({ where: { companyId: a.companyId, importJobId: id } });
      const receipt = () =>
        post('/movements/receipt', { projectId: a.projectId, itemId: n1.id, qty: '2', unitPrice: '5', occurredAt: ago(HOUR) }).then((r) => r);
      const [recRes, undoRes] = await inOrder([receipt, () => undo(id).then((r) => r)], n1.id);
      expect([recRes!.status, undoRes!.status]).toEqual([201, 409]);
      expect(undoRes!.body.details.reasons).toEqual([{ code: 'ITEM_IN_USE', itemCode: 'NEW-001' }]);

      const id2 = await imported('ITEMS', items(['NEW-002'], 'Second cat'), null);
      const n2 = await ctx.owner.item.findFirstOrThrow({ where: { companyId: a.companyId, importJobId: id2 } });
      const [undo2, rec2] = await inOrder(
        [
          () => undo(id2).then((r) => r),
          () => post('/movements/receipt', { projectId: a.projectId, itemId: n2.id, qty: '2', unitPrice: '5', occurredAt: ago(HOUR) }).then((r) => r),
        ],
        n2.id,
      );
      expect([undo2!.status, rec2!.status]).toEqual([200, 404]);
      expect(await ctx.owner.movement.count({ where: { companyId: a.companyId, itemId: n2.id } })).toBe(0);
    });
  });
});
