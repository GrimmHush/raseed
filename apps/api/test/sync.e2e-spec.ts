import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ZodError } from 'zod';
import ExcelJS from 'exceljs';
import { bilingualHeader, ERROR_CODES, EXAMPLE_MARKER, IMPORT_TEMPLATES, type RoleValue } from '@raseed/shared';
import { MovementsService } from '../src/movements/movements.service';
import { DomainException } from '../src/common/errors/domain.exception';
import { PrismaService } from '../src/prisma/prisma.service';
import { TenantSessionCheck } from '../src/tenancy/tenant-session-check';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { pgRejection } from './helpers/pg-error';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const DEVICE = 'device-x';

interface SyncResult {
  id: string;
  status: 'APPLIED' | 'DUPLICATE' | 'REJECTED';
  resultId?: string;
  code?: string;
  details?: Record<string, unknown>;
  fields?: { path: string; code: string }[];
}

interface Company {
  companyId: string;
  projectA: string;
  projectB: string;
  itemId: string;
  item2Id: string;
  founderToken: string;
  sm: { id: string; token: string };
  skA: { id: string; token: string };
  skB: { id: string; token: string };
  mgmt: { id: string; token: string };
}

/** D-044: POST /sync/commands, per-command transactions and idempotency (Amendments B1, B2). */
describe('sync commands', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let c: Company;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t: string) => http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const sync = (commands: object[], t: string) => post('/sync/commands', { commands }, t);
  const ago = (ms = 0) => new Date(Date.now() - ms).toISOString();

  async function setupCompany(slug: string): Promise<Company> {
    const email = `founder-${slug}@example.com`;
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: `Company ${slug}`, name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    const companyId: string = signup.body.company.id;
    const login = await http()
      .post('/auth/login')
      .send({ identifier: email, password: PASSWORD, deviceId: `device-founder-${slug}` })
      .expect(200);
    const founderToken: string = login.body.accessToken;
    // The storekeepers here sync priced receipts to test the sync machinery, so both projects let storekeepers
    // enter prices (O3, D-106). "a priced storekeeper RECEIPT ..." turns it off to test the refusal.
    const projectA = (await ctx.owner.project.create({ data: { companyId, name: 'Site A', storekeeperCanEnterPrices: true } })).id;
    const projectB = (await ctx.owner.project.create({ data: { companyId, name: 'Site B', storekeeperCanEnterPrices: true } })).id;

    const newUser = async (role: RoleValue, homeProjectId: string | null) => {
      const user = await ctx.owner.user.create({
        data: {
          companyId,
          homeProjectId,
          role,
          name: `${role} user`,
          email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
          passwordHash: 'not-a-real-hash',
          sessionVersion: 1,
          activeDeviceId: DEVICE,
        },
      });
      return { id: user.id, token: forgeAccess(founderToken, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: DEVICE }) };
    };
    const sm = await newUser('STORES_MANAGER', projectA);
    const skA = await newUser('STOREKEEPER', projectA);
    const skB = await newUser('STOREKEEPER', projectB);
    const mgmt = await newUser('MANAGEMENT', projectA);
    const categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }, sm.token).expect(201)).body.id;
    const itemId = (await post('/catalog/items', { code: 'CEM-01', nameEn: 'Cement 50kg', categoryId, unit: 'bag' }, sm.token).expect(201))
      .body.id;
    const item2Id = (await post('/catalog/items', { code: 'SND-01', nameEn: 'Sand', categoryId, unit: 'm3' }, sm.token).expect(201))
      .body.id;
    return { companyId, projectA, projectB, itemId, item2Id, founderToken, sm, skA, skB, mgmt };
  }

  const command = (type: string, payload: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    type,
    payload,
    createdAt: new Date().toISOString(),
    deviceId: DEVICE,
    ...over,
  });
  const receiptCmd = (qty: string, over: Record<string, unknown> = {}, co = () => c) =>
    command('RECEIPT', { projectId: co().projectA, itemId: co().itemId, qty, unitPrice: '800', occurredAt: ago(2 * HOUR), ...over });
  const issueCmd = (qty: string, over: Record<string, unknown> = {}) =>
    command('ISSUE', { projectId: c.projectA, itemId: c.itemId, qty, occurredAt: ago(HOUR), ...over });

  const qtyOf = async (projectId = c.projectA, itemId = c.itemId) =>
    (await ctx.owner.itemBalance.findUnique({ where: { projectId_itemId: { projectId, itemId } } }))?.qty.toFixed(0) ?? '0';
  const syncRows = () => ctx.owner.$queryRaw<{ id: string; companyId: string; resultId: string; type: string; userId: string; deviceId: string }[]>`
    SELECT id, "companyId"::text, "resultId"::text, type, "userId"::text, "deviceId" FROM sync_commands ORDER BY "appliedAt"`;

  beforeEach(async () => {
    await resetDb(ctx);
    c = await setupCompany('a');
  });

  it('a RECEIPT queued before the company currency changed is accepted after it, amount unchanged (M8 R7)', async () => {
    const queued = receiptCmd('10');
    await http().patch('/company').set('authorization', `Bearer ${c.mgmt.token}`).send({ currency: 'EGP' }).expect(200);
    const res = await sync([queued], c.skA.token).expect(200);
    expect((res.body.results as SyncResult[])[0]).toMatchObject({ status: 'APPLIED' });
    const m = await ctx.owner.movement.findFirstOrThrow({ where: { companyId: c.companyId } });
    expect(m.unitPrice?.toFixed(0)).toBe('800');
    // The first movement now locks the currency.
    await http().patch('/company').set('authorization', `Bearer ${c.mgmt.token}`).send({ currency: 'USD' }).expect(409);
  });

  it('a refused custom field says which one in details, and the entries around it are applied (D-245)', async () => {
    const gate = { entity: 'MOVEMENT', key: 'gate', labelEn: 'Gate', type: 'TEXT', required: true };
    await post('/custom-fields', gate, c.founderToken).expect(201);
    const batch = [receiptCmd('10', { customFields: { gate: 'North' } }), receiptCmd('5'), issueCmd('4', { customFields: { gate: 'North' } })];
    const res = await sync(batch, c.skA.token).expect(200);
    const results = res.body.results as SyncResult[];
    expect(results.map((r) => r.status)).toEqual(['APPLIED', 'REJECTED', 'APPLIED']);
    expect(results[1]).toEqual({
      id: batch[1]!.id, status: 'REJECTED', code: ERROR_CODES.CUSTOM_FIELD_INVALID, details: { fields: [{ key: 'gate', reason: 'REQUIRED' }] },
    });
    expect(await qtyOf()).toBe('6');
  });

  it('applies commands in order, each judged on its own: receipt 10, issue 4, issue 20 leaves 6', async () => {
    const batch = [receiptCmd('10'), issueCmd('4'), issueCmd('20')];
    const res = await sync(batch, c.skA.token).expect(200);
    const results = res.body.results as SyncResult[];
    expect(results.map((r) => r.status)).toEqual(['APPLIED', 'APPLIED', 'REJECTED']);
    expect(results.map((r) => r.id)).toEqual(batch.map((b) => b.id));
    expect(results[2]).toMatchObject({ code: ERROR_CODES.INSUFFICIENT_STOCK, details: { available: '6', requested: '20' } });
    expect(await qtyOf()).toBe('6');

    // B2: every row a command creates carries its id; the sync table records the two applied ones.
    const movements = await ctx.owner.movement.findMany({ where: { companyId: c.companyId }, orderBy: { occurredAt: 'asc' } });
    expect(movements.map((m) => m.clientCommandId)).toEqual([batch[0]!.id, batch[1]!.id]);
    expect(movements.map((m) => m.id)).toEqual([results[0]!.resultId, results[1]!.resultId]);
    const rows = await syncRows();
    expect(rows.map((r) => r.id)).toEqual([batch[0]!.id, batch[1]!.id]);
    expect(rows[0]).toMatchObject({ type: 'RECEIPT', userId: c.skA.id, deviceId: DEVICE, resultId: results[0]!.resultId });

    // Resending: the applied two are DUPLICATE with their original results, the refused one is judged again.
    const again = (await sync(batch, c.skA.token).expect(200)).body.results as SyncResult[];
    expect(again.map((r) => r.status)).toEqual(['DUPLICATE', 'DUPLICATE', 'REJECTED']);
    expect(again.map((r) => r.resultId)).toEqual([results[0]!.resultId, results[1]!.resultId, undefined]);
    expect(again[2]!.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
    expect(await qtyOf()).toBe('6');
    expect(await ctx.owner.movement.count({ where: { companyId: c.companyId } })).toBe(2);
  });

  it('a queued issue naming an item deleted by an undo is REJECTED NOT_FOUND, the next command applies (A5, D-121)', async () => {
    // The item came from an ITEMS import, reached a storekeeper's device in the reference snapshot (D-045),
    // and the import was undone (deleted, C23) before the device synced its queued issue.
    const columns = IMPORT_TEMPLATES.ITEMS.columns;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('data');
    ws.addRow(columns.map((col) => bilingualHeader(col)));
    ws.addRow([EXAMPLE_MARKER, ...columns.slice(1).map((col) => col.example)]);
    const cells: Record<string, string> = { code: 'NEW-001', nameEn: 'Imported', category: 'Cement', unit: 'bag' };
    ws.addRow(columns.map((col) => cells[col.key] ?? null));
    const file = Buffer.from(await wb.xlsx.writeBuffer());
    const up = await http()
      .post('/imports')
      .set('authorization', `Bearer ${c.sm.token}`)
      .field('kind', 'ITEMS')
      .attach('file', file, { filename: 'items.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      .expect(201);
    await post(`/imports/${up.body.id}/commit`, {}, c.sm.token).expect(200);
    const imported = await ctx.owner.item.findFirstOrThrow({ where: { companyId: c.companyId, code: 'NEW-001' } });
    const queued = issueCmd('1', { itemId: imported.id });
    const next = receiptCmd('5');

    await post(`/imports/${up.body.id}/undo`, { reason: 'wrong list' }, c.sm.token).expect(200);
    expect(await ctx.owner.item.count({ where: { id: imported.id } })).toBe(0);

    const results = (await sync([queued, next], c.skA.token).expect(200)).body.results as SyncResult[];
    expect(results.map((r) => r.status)).toEqual(['REJECTED', 'APPLIED']);
    expect(results[0]).toMatchObject({ id: queued.id, code: ERROR_CODES.NOT_FOUND });
    expect(await qtyOf()).toBe('5');
    expect(await ctx.owner.movement.count({ where: { companyId: c.companyId, itemId: imported.id } })).toBe(0);
  });

  it('O3: a priced storekeeper RECEIPT is REJECTED PRICE_NOT_ALLOWED when storekeepers may not enter prices; the next command applies', async () => {
    await ctx.owner.project.update({ where: { id: c.projectA }, data: { storekeeperCanEnterPrices: false } });
    await post('/movements/receipt', { projectId: c.projectA, itemId: c.itemId, qty: '10', occurredAt: ago(3 * HOUR) }, c.sm.token).expect(201);
    const batch = [receiptCmd('5'), issueCmd('4')];
    const results = (await sync(batch, c.skA.token).expect(200)).body.results as SyncResult[];
    expect(results[0]).toEqual({ id: batch[0]!.id, status: 'REJECTED', code: ERROR_CODES.PRICE_NOT_ALLOWED, details: { projectId: c.projectA } });
    expect(results[1]).toMatchObject({ id: batch[1]!.id, status: 'APPLIED' });
    // Refused, not stripped: no row carries the rejected command, and it is not recorded as applied.
    expect(await ctx.owner.movement.count({ where: { clientCommandId: batch[0]!.id } })).toBe(0);
    expect((await syncRows()).map((r) => r.id)).toEqual([batch[1]!.id]);
    expect(await qtyOf()).toBe('6');

    // The same receipt without a price applies, waiting for one.
    const unpriced = receiptCmd('5', { unitPrice: undefined });
    const retried = (await sync([unpriced], c.skA.token).expect(200)).body.results as SyncResult[];
    expect(retried[0]).toMatchObject({ status: 'APPLIED' });
    expect((await ctx.owner.movement.findUniqueOrThrow({ where: { id: retried[0]!.resultId } })).pricePending).toBe(true);
  });

  describe('online endpoints with a clientCommandId share the ledger (Task 1b, Review Focus 1, B1)', () => {
    const receiptBody = (clientCommandId: string, qty = '10') => ({
      projectId: c.projectA,
      itemId: c.itemId,
      qty,
      unitPrice: '800',
      occurredAt: ago(2 * HOUR),
      clientCommandId,
    });

    it('an online POST /movements/receipt with clientCommandId X, then a sync command X, gives DUPLICATE with the same resultId', async () => {
      const x = randomUUID();
      const online = await post('/movements/receipt', receiptBody(x), c.skA.token).expect(201);
      const movement = await ctx.owner.movement.findUniqueOrThrow({ where: { id: online.body.id } });
      expect(movement.clientCommandId).toBe(x);
      expect(await syncRows()).toEqual([expect.objectContaining({ id: x, type: 'RECEIPT', userId: c.skA.id, deviceId: DEVICE, resultId: online.body.id })]);

      // The network dropped before the answer arrived; the phone queued the entry and syncs it now.
      const res = (await sync([{ ...receiptCmd('10'), id: x }], c.skA.token).expect(200)).body.results as SyncResult[];
      expect(res[0]).toMatchObject({ id: x, status: 'DUPLICATE', resultId: online.body.id });
      expect(await qtyOf()).toBe('10');
      expect(await ctx.owner.movement.count({ where: { companyId: c.companyId } })).toBe(1);
    });

    it('an online POST replayed with the same clientCommandId answers 200 with the original body; stock moves once', async () => {
      const x = randomUUID();
      const first = await post('/movements/receipt', receiptBody(x), c.skA.token).expect(201);
      // A replay with another quantity still answers the original: the id, not the body, names the command.
      const replay = await post('/movements/receipt', receiptBody(x, '99'), c.skA.token).expect(200);
      expect(replay.body).toEqual(first.body);
      expect(await qtyOf()).toBe('10');
      expect(await ctx.owner.movement.count({ where: { companyId: c.companyId } })).toBe(1);
      // One MOVEMENT_CREATED audit row: the replay wrote nothing.
      expect(await ctx.owner.auditLog.count({ where: { companyId: c.companyId, action: 'MOVEMENT_CREATED' } })).toBe(1);
    });

    it('a sync command X, then an online POST with clientCommandId X, answers 200 with the synced movement', async () => {
      const cmd = receiptCmd('10');
      const synced = (await sync([cmd], c.skA.token).expect(200)).body.results as SyncResult[];
      const replay = await post('/movements/receipt', receiptBody(cmd.id), c.skA.token).expect(200);
      expect(replay.body.id).toBe(synced[0]!.resultId);
      expect(await qtyOf()).toBe('10');
    });

    it('two concurrent online POSTs with the same clientCommandId write one movement (201 and 200, equal bodies)', async () => {
      const x = randomUUID();
      const [a, b] = await Promise.all([
        post('/movements/receipt', receiptBody(x), c.skA.token),
        post('/movements/receipt', receiptBody(x), c.skA.token),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 201]);
      expect(a.body).toEqual(b.body);
      expect(await qtyOf()).toBe('10');
      expect(await ctx.owner.movement.count({ where: { companyId: c.companyId } })).toBe(1);
      expect(await syncRows()).toHaveLength(1);
    });

    // Each route's command type is pinned: the recorded row's type is what a later sync must match (T1b-a).
    it.each([
      { route: 'opening-balance', type: 'OPENING_BALANCE', manager: true, body: () => ({ qty: '3', unitCost: '5' }), balance: '23' },
      { route: 'receipt', type: 'RECEIPT', manager: false, body: () => ({ qty: '3', unitPrice: '5' }), balance: '23' },
      { route: 'issue', type: 'ISSUE', manager: false, body: () => ({ qty: '3' }), balance: '17' },
      { route: 'return-from-site', type: 'RETURN_FROM_SITE', manager: false, body: () => ({ qty: '3', returnReason: 'EXCESS' }), balance: '18' },
      { route: 'return-to-supplier', type: 'RETURN_TO_SUPPLIER', manager: false, body: () => ({ qty: '3', returnReason: 'DAMAGED' }), balance: '17' },
      { route: 'adjustment', type: 'ADJUSTMENT', manager: true, body: () => ({ qty: '3', direction: 'IN', reason: 'stock count' }), balance: '23' },
    ])('POST /movements/$route replayed with its id answers 200 with the original; recorded as $type, applied once', async ({ route, type, manager, body, balance }) => {
      await post('/movements/receipt', receiptBody(randomUUID(), '20'), c.skA.token).expect(201);
      // Only what was issued can come back (D-217).
      if (type === 'RETURN_FROM_SITE') await post('/movements/issue', { projectId: c.projectA, itemId: c.itemId, qty: '5', occurredAt: ago(HOUR) }, c.skA.token).expect(201);
      const x = randomUUID();
      const token = manager ? c.sm.token : c.skA.token;
      const full = { projectId: c.projectA, itemId: c.itemId, occurredAt: ago(HOUR), ...body(), clientCommandId: x };
      const first = await post(`/movements/${route}`, full, token).expect(201);
      const replay = await post(`/movements/${route}`, full, token).expect(200);
      expect(replay.body).toEqual(first.body);
      expect(await qtyOf()).toBe(balance);
      expect((await syncRows()).find((r) => r.id === x)).toMatchObject({ type, resultId: first.body.id });
      expect(await ctx.owner.movement.count({ where: { companyId: c.companyId, clientCommandId: x } })).toBe(1);
    });

    it('a request without clientCommandId writes no sync_commands row and stamps nothing', async () => {
      const { clientCommandId: _omit, ...body } = receiptBody(randomUUID());
      const res = await post('/movements/receipt', body, c.skA.token).expect(201);
      expect((await ctx.owner.movement.findUniqueOrThrow({ where: { id: res.body.id } })).clientCommandId).toBeNull();
      expect(await syncRows()).toHaveLength(0);
    });

    it('a clientCommandId that is not a uuid is 422 VALIDATION_FAILED on clientCommandId', async () => {
      const res = await post('/movements/receipt', receiptBody('not-a-uuid'), c.skA.token).expect(422);
      expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect(JSON.stringify(res.body)).toContain('clientCommandId');
    });

    it("a sync payload's own clientCommandId is ignored: the command id stamps the movement", async () => {
      const cmd = receiptCmd('10', { clientCommandId: randomUUID() });
      const res = (await sync([cmd], c.skA.token).expect(200)).body.results as SyncResult[];
      expect(res[0]!.status).toBe('APPLIED');
      expect((await ctx.owner.movement.findUniqueOrThrow({ where: { id: res[0]!.resultId! } })).clientCommandId).toBe(cmd.id);
      expect((await syncRows()).map((r) => r.id)).toEqual([cmd.id]);
    });

    async function dispatch(): Promise<{ id: string; lines: { id: string; sentQty: string }[] }> {
      await post('/movements/receipt', { projectId: c.projectA, itemId: c.itemId, qty: '100', unitPrice: '800', occurredAt: ago(10 * HOUR) }, c.skA.token).expect(201);
      await post('/movements/receipt', { projectId: c.projectA, itemId: c.item2Id, qty: '50', unitPrice: '40', occurredAt: ago(10 * HOUR) }, c.skA.token).expect(201);
      return (
        await post(
          '/transfers',
          {
            fromProjectId: c.projectA,
            toProjectId: c.projectB,
            occurredAt: ago(5 * HOUR),
            lines: [
              { itemId: c.itemId, qty: '30' },
              { itemId: c.item2Id, qty: '20' },
            ],
          },
          c.skA.token,
        ).expect(201)
      ).body;
    }
    const receiveBody = (t: { lines: { id: string; sentQty: string }[] }, clientCommandId: string) => ({
      occurredAt: ago(4 * HOUR),
      lines: t.lines.map((l) => ({ lineId: l.id, receivedQty: l.sentQty })),
      clientCommandId,
    });

    it('transfer receive: online with X, replayed (200, same body), then synced as X (DUPLICATE); received once', async () => {
      const t = await dispatch();
      const x = randomUUID();
      const first = await post(`/transfers/${t.id}/receive`, receiveBody(t, x), c.skB.token).expect(201);
      expect(first.body.status).toBe('RECEIVED');
      const ins = await ctx.owner.movement.findMany({ where: { companyId: c.companyId, type: 'TRANSFER_IN' } });
      expect(ins).toHaveLength(2);
      expect(ins.every((m) => m.clientCommandId === x)).toBe(true);

      const replay = await post(`/transfers/${t.id}/receive`, receiveBody(t, x), c.skB.token).expect(200);
      expect(replay.body).toEqual(first.body);

      const { clientCommandId: _x, ...payload } = receiveBody(t, x);
      const res = (await sync([command('TRANSFER_RECEIVE', { transferId: t.id, ...payload }, { id: x })], c.skB.token).expect(200)).body
        .results as SyncResult[];
      expect(res[0]).toMatchObject({ status: 'DUPLICATE', resultId: t.id });
      expect(await qtyOf(c.projectB)).toBe('30');
      expect(await ctx.owner.movement.count({ where: { companyId: c.companyId, type: 'TRANSFER_IN' } })).toBe(2);
    });

    it('transfer receive: two concurrent online receives with the same X receive once (201 and 200)', async () => {
      const t = await dispatch();
      const x = randomUUID();
      const [a, b] = await Promise.all([
        post(`/transfers/${t.id}/receive`, receiveBody(t, x), c.skB.token),
        post(`/transfers/${t.id}/receive`, receiveBody(t, x), c.skB.token),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 201]);
      expect(a.body).toEqual(b.body);
      expect(await qtyOf(c.projectB)).toBe('30');
      expect(await ctx.owner.movement.count({ where: { companyId: c.companyId, type: 'TRANSFER_IN' } })).toBe(2);
    });
    describe('Ruling T1b-b: a recorded TRANSFER_RECEIVE id names its transfer', () => {
      const statusOf = async (id: string) => (await ctx.owner.transfer.findUniqueOrThrow({ where: { id } })).status;

      it('online: receive A with X, then B with X, is 409 SYNC_ID_CONFLICT with no transfer id; B stays DISPATCHED', async () => {
        const a = await dispatch();
        const b = await dispatch();
        const x = randomUUID();
        await post(`/transfers/${a.id}/receive`, receiveBody(a, x), c.skB.token).expect(201);
        const res = await post(`/transfers/${b.id}/receive`, receiveBody(b, x), c.skB.token).expect(409);
        expect(res.body.code).toBe(ERROR_CODES.SYNC_ID_CONFLICT);
        expect(JSON.stringify(res.body)).not.toContain(a.id);
        expect(JSON.stringify(res.body)).not.toContain(b.id);
        expect(await statusOf(b.id)).toBe('DISPATCHED');
      });

      it('sync: receive A with X, then B with X, is REJECTED SYNC_ID_CONFLICT with no transfer id; B stays DISPATCHED', async () => {
        const a = await dispatch();
        const b = await dispatch();
        const x = randomUUID();
        const cmd = (t: typeof a) => {
          const { clientCommandId: _x, ...payload } = receiveBody(t, x);
          return command('TRANSFER_RECEIVE', { transferId: t.id, ...payload }, { id: x });
        };
        expect(((await sync([cmd(a)], c.skB.token).expect(200)).body.results as SyncResult[])[0]!.status).toBe('APPLIED');
        const res = (await sync([cmd(b)], c.skB.token).expect(200)).body.results as SyncResult[];
        expect(res[0]).toEqual({ id: x, status: 'REJECTED', code: ERROR_CODES.SYNC_ID_CONFLICT });
        expect(await statusOf(b.id)).toBe('DISPATCHED');
        // The same transfer again is still the DUPLICATE it was.
        expect(((await sync([cmd(a)], c.skB.token).expect(200)).body.results as SyncResult[])[0]).toMatchObject({ status: 'DUPLICATE', resultId: a.id });
      });

      it('sync: a recorded id with no string transferId ({}, 123, a null payload) is REJECTED SYNC_ID_CONFLICT, never DUPLICATE', async () => {
        const a = await dispatch();
        const x = randomUUID();
        await post(`/transfers/${a.id}/receive`, receiveBody(a, x), c.skB.token).expect(201);
        const payloads = [{}, { transferId: 123, occurredAt: ago(HOUR), lines: [] }, null];
        const res = (await sync(payloads.map((p) => ({ ...command('TRANSFER_RECEIVE', {}, { id: x }), payload: p })), c.skB.token).expect(200)).body
          .results as SyncResult[];
        expect(res).toEqual(payloads.map(() => ({ id: x, status: 'REJECTED', code: ERROR_CODES.SYNC_ID_CONFLICT })));
      });

      it('an upper-case transfer id names the same transfer: online replay 200, sync DUPLICATE, no false conflict', async () => {
        const a = await dispatch();
        const x = randomUUID();
        const first = await post(`/transfers/${a.id}/receive`, receiveBody(a, x), c.skB.token).expect(201);
        const replay = await post(`/transfers/${a.id.toUpperCase()}/receive`, receiveBody(a, x), c.skB.token).expect(200);
        expect(replay.body).toEqual(first.body);
        const { clientCommandId: _x, ...payload } = receiveBody(a, x);
        const res = (await sync([command('TRANSFER_RECEIVE', { transferId: a.id.toUpperCase(), ...payload }, { id: x })], c.skB.token).expect(200))
          .body.results as SyncResult[];
        expect(res[0]).toMatchObject({ status: 'DUPLICATE', resultId: a.id });
      });
    });
  });

  describe('Ruling T1b-a: a recorded id is only a duplicate for the same type and user', () => {
    it('sync: the same id as another type or from another user is REJECTED SYNC_ID_CONFLICT, never the other resultId', async () => {
      const cmd = receiptCmd('10');
      await sync([cmd], c.skA.token).expect(200);
      await post('/movements/receipt', { projectId: c.projectA, itemId: c.itemId, qty: '1', unitPrice: '1', occurredAt: ago(HOUR) }, c.sm.token).expect(201);

      const asIssue = (await sync([{ ...issueCmd('1'), id: cmd.id }], c.skA.token).expect(200)).body.results as SyncResult[];
      expect(asIssue[0]).toEqual({ id: cmd.id, status: 'REJECTED', code: ERROR_CODES.SYNC_ID_CONFLICT });
      const otherUser = (await sync([cmd], c.sm.token).expect(200)).body.results as SyncResult[];
      expect(otherUser[0]).toEqual({ id: cmd.id, status: 'REJECTED', code: ERROR_CODES.SYNC_ID_CONFLICT });
      expect(await qtyOf()).toBe('11');
    });

    it('online: the same id as another type or from another user is 409 SYNC_ID_CONFLICT', async () => {
      const x = randomUUID();
      const receipt = { projectId: c.projectA, itemId: c.itemId, qty: '10', unitPrice: '800', occurredAt: ago(2 * HOUR), clientCommandId: x };
      await post('/movements/receipt', receipt, c.skA.token).expect(201);
      const asIssue = await post('/movements/issue', { projectId: c.projectA, itemId: c.itemId, qty: '1', occurredAt: ago(HOUR), clientCommandId: x }, c.skA.token).expect(409);
      expect(asIssue.body.code).toBe(ERROR_CODES.SYNC_ID_CONFLICT);
      expect(JSON.stringify(asIssue.body)).not.toContain('"id"');
      const otherUser = await post('/movements/receipt', receipt, c.sm.token).expect(409);
      expect(otherUser.body.code).toBe(ERROR_CODES.SYNC_ID_CONFLICT);
      expect(await qtyOf()).toBe('10');
    });
  });

  it('a ZodError thrown inside a service (not the payload parse) stops the batch like any unexpected error', async () => {
    const movements = app.get(MovementsService);
    const spy = jest.spyOn(movements, 'createIssue').mockRejectedValueOnce(new ZodError([]));
    try {
      const batch = [receiptCmd('10'), issueCmd('4'), receiptCmd('5')];
      const results = (await sync(batch, c.skA.token).expect(200)).body.results as SyncResult[];
      expect(results).toEqual([expect.objectContaining({ id: batch[0]!.id, status: 'APPLIED' })]);
    } finally {
      spy.mockRestore();
    }
  });

  it('B1: two parallel requests with the same command give one APPLIED and one DUPLICATE', async () => {
    const batch = [receiptCmd('10')];
    const [a, b] = await Promise.all([sync(batch, c.skA.token), sync(batch, c.skA.token)]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    const statuses = [a.body.results[0].status, b.body.results[0].status].sort();
    expect(statuses).toEqual(['APPLIED', 'DUPLICATE']);
    expect(a.body.results[0].resultId).toBe(b.body.results[0].resultId);
    expect(await qtyOf()).toBe('10');
    expect(await ctx.owner.movement.count({ where: { companyId: c.companyId } })).toBe(1);
  });

  it('refuses a command recorded on another device with SYNC_WRONG_DEVICE', async () => {
    const res = await sync([receiptCmd('10', {}), { ...receiptCmd('5'), deviceId: 'device-other' }], c.skA.token).expect(200);
    const results = res.body.results as SyncResult[];
    expect(results[0]!.status).toBe('APPLIED');
    expect(results[1]).toMatchObject({ status: 'REJECTED', code: ERROR_CODES.SYNC_WRONG_DEVICE });
    expect(await qtyOf()).toBe('10');
  });

  it('a replaced session refuses the whole request with 401 and applies nothing (Review Focus 2)', async () => {
    await ctx.owner.user.update({ where: { id: c.skA.id }, data: { activeDeviceId: 'device-phone-b' } });
    const res = await sync([receiptCmd('10'), receiptCmd('5')], c.skA.token).expect(401);
    expect(res.body.code).toBe(ERROR_CODES.SESSION_REPLACED);
    expect(await ctx.owner.movement.count({ where: { companyId: c.companyId } })).toBe(0);
    expect(await syncRows()).toHaveLength(0);
  });

  it('a session failure inside a later command refuses the request with 401; earlier commands stay applied', async () => {
    const real = TenantSessionCheck.verify.bind(TenantSessionCheck);
    let calls = 0;
    // Call 1 is the interceptor's pre-check (M8 Task 9), call 2 the pre-loop check, call 3 command 1's
    // transaction, call 4 command 2's.
    const spy = jest.spyOn(TenantSessionCheck, 'verify').mockImplementation(async (db, auth) => {
      calls += 1;
      if (calls === 4) throw DomainException.unauthenticated(ERROR_CODES.SESSION_REPLACED);
      return real(db, auth);
    });
    try {
      const batch = [receiptCmd('10'), receiptCmd('5'), receiptCmd('1')];
      const res = await sync(batch, c.skA.token).expect(401);
      expect(res.body.code).toBe(ERROR_CODES.SESSION_REPLACED);
      expect(calls).toBe(4);
      expect(await qtyOf()).toBe('10');
      expect((await syncRows()).map((r) => r.id)).toEqual([batch[0]!.id]);
      // The retry, with the session good again, answers DUPLICATE for command 1 and applies the rest.
      spy.mockRestore();
      const again = (await sync(batch, c.skA.token).expect(200)).body.results as SyncResult[];
      expect(again.map((r) => r.status)).toEqual(['DUPLICATE', 'APPLIED', 'APPLIED']);
      expect(await qtyOf()).toBe('16');
    } finally {
      spy.mockRestore();
    }
  });

  it('an applied command resent with a regenerated device id is DUPLICATE, not SYNC_WRONG_DEVICE (B5)', async () => {
    const cmd = receiptCmd('10');
    await sync([cmd], c.skA.token).expect(200);
    const res = await sync([{ ...cmd, deviceId: 'device-regenerated' }], c.skA.token).expect(200);
    expect(res.body.results[0]).toMatchObject({ status: 'DUPLICATE' });
    expect(await qtyOf()).toBe('10');
  });

  it('checks each command against its own endpoint roles: ADJUSTMENT as a STOREKEEPER is FORBIDDEN for that command only', async () => {
    const adjustment = command('ADJUSTMENT', {
      projectId: c.projectA,
      itemId: c.itemId,
      qty: '3',
      direction: 'IN',
      reason: 'stock count',
      occurredAt: ago(HOUR),
    });
    const opening = command('OPENING_BALANCE', { projectId: c.projectA, itemId: c.itemId, qty: '3', unitCost: '5', occurredAt: ago(HOUR) });
    const res = await sync([adjustment, opening, receiptCmd('10')], c.skA.token).expect(200);
    const results = res.body.results as SyncResult[];
    expect(results.map((r) => [r.status, r.code])).toEqual([
      ['REJECTED', ERROR_CODES.FORBIDDEN],
      ['REJECTED', ERROR_CODES.FORBIDDEN],
      ['APPLIED', undefined],
    ]);
    // The same ADJUSTMENT as a stores manager applies.
    const sm = (await sync([{ ...adjustment, id: randomUUID() }], c.sm.token).expect(200)).body.results as SyncResult[];
    expect(sm[0]!.status).toBe('APPLIED');
    expect(await qtyOf()).toBe('13');
  });

  // audit-09 T-09c: the STOREKEEPER scope on sync push. Each command is the online service method, so
  // assertCanAccess (or the transfer's destination check) judges it; nothing of project B is written.
  it('a storekeeper command naming another project is FORBIDDEN', async () => {
    // Stock in B for the ISSUE and the RETURN_TO_SUPPLIER, so only the project can refuse them.
    await post('/movements/receipt', { projectId: c.projectB, itemId: c.itemId, qty: '50', unitPrice: '800', occurredAt: ago(10 * HOUR) }, c.sm.token).expect(201);
    await post('/movements/receipt', { projectId: c.projectA, itemId: c.itemId, qty: '50', unitPrice: '800', occurredAt: ago(10 * HOUR) }, c.sm.token).expect(201);
    // A transfer from A to B: B's to receive, never A's storekeeper.
    const transfer = (
      await post('/transfers', { fromProjectId: c.projectA, toProjectId: c.projectB, occurredAt: ago(5 * HOUR), lines: [{ itemId: c.itemId, qty: '10' }] }, c.skA.token).expect(201)
    ).body as { id: string; lines: { id: string; sentQty: string }[] };
    const movementsBefore = await ctx.owner.movement.count({ where: { companyId: c.companyId } });

    const toB = { projectId: c.projectB };
    const batch = [
      command('RECEIPT', { projectId: c.projectB, itemId: c.itemId, qty: '5', occurredAt: ago(2 * HOUR) }),
      issueCmd('5', toB),
      command('RETURN_TO_SUPPLIER', { projectId: c.projectB, itemId: c.itemId, qty: '5', returnReason: 'DAMAGED', occurredAt: ago(HOUR) }),
      command('TRANSFER_RECEIVE', {
        transferId: transfer.id,
        occurredAt: ago(4 * HOUR),
        lines: transfer.lines.map((l) => ({ lineId: l.id, receivedQty: l.sentQty })),
      }),
      // The positive control in the same batch: the storekeeper's own project still applies.
      command('RECEIPT', { projectId: c.projectA, itemId: c.itemId, qty: '7', occurredAt: ago(2 * HOUR) }),
    ];
    const results = (await sync(batch, c.skA.token).expect(200)).body.results as SyncResult[];
    expect(results.map((r) => [r.status, r.code])).toEqual([
      ['REJECTED', ERROR_CODES.FORBIDDEN],
      ['REJECTED', ERROR_CODES.FORBIDDEN],
      ['REJECTED', ERROR_CODES.FORBIDDEN],
      ['REJECTED', ERROR_CODES.FORBIDDEN],
      ['APPLIED', undefined],
    ]);
    // Only the own-project receipt was written: B's stock is untouched and the transfer is still only dispatched.
    expect(await ctx.owner.movement.count({ where: { companyId: c.companyId } })).toBe(movementsBefore + 1);
    expect(await qtyOf(c.projectB)).toBe('50');
    expect(await qtyOf(c.projectA)).toBe('47');
    expect((await ctx.owner.transfer.findUniqueOrThrow({ where: { id: transfer.id } })).status).toBe('DISPATCHED');
  });

  // The checklist's "ACCOUNTANT can change prices but not quantities", on the one route admitting every role.
  it('an ACCOUNTANT RECEIPT command (a quantity) is REJECTED FORBIDDEN and writes no movement', async () => {
    const user = await ctx.owner.user.create({
      data: {
        companyId: c.companyId,
        homeProjectId: c.projectA,
        role: 'ACCOUNTANT',
        name: 'Accountant',
        email: `accountant-${randomUUID()}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: DEVICE,
      },
    });
    const accountant = forgeAccess(c.founderToken, { sub: user.id, role: 'ACCOUNTANT', hpid: c.projectA, sv: 1, did: DEVICE });
    const res = await sync([receiptCmd('10')], accountant).expect(200);
    expect(res.body.results[0]).toMatchObject({ status: 'REJECTED', code: ERROR_CODES.FORBIDDEN });
    expect(await ctx.owner.movement.count({ where: { companyId: c.companyId } })).toBe(0);
    // The same command from the project's storekeeper applies: the refusal is the role's.
    const sk = (await sync([receiptCmd('10')], c.skA.token).expect(200)).body.results as SyncResult[];
    expect(sk[0]!.status).toBe('APPLIED');
  });

  it('a role with no movement endpoint gets FORBIDDEN per command, not a refused batch', async () => {
    const res = await sync([receiptCmd('10')], c.mgmt.token).expect(200);
    expect(res.body.results[0]).toMatchObject({ status: 'REJECTED', code: ERROR_CODES.FORBIDDEN });
  });

  it('an occurredAt still in the future at sync is REJECTED with a field error on occurredAt (Review Focus 4)', async () => {
    const future = new Date(Date.now() + HOUR).toISOString();
    const res = await sync([receiptCmd('10', { occurredAt: future })], c.skA.token).expect(200);
    const result = res.body.results[0] as SyncResult;
    expect(result).toMatchObject({ status: 'REJECTED', code: ERROR_CODES.VALIDATION_FAILED });
    expect(result.fields).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'occurredAt' })]));
    expect(await ctx.owner.movement.count({ where: { companyId: c.companyId } })).toBe(0);
  });

  it('judges the back-date limit against server time: a STOREKEEPER entry 8 days back (limit 7) is BACKDATE_NOT_ALLOWED', async () => {
    await ctx.owner.company.update({ where: { id: c.companyId }, data: { backdateLimitDays: 7 } });
    const res = await sync([receiptCmd('10', { occurredAt: ago(8 * DAY) })], c.skA.token).expect(200);
    expect(res.body.results[0]).toMatchObject({ status: 'REJECTED', code: ERROR_CODES.BACKDATE_NOT_ALLOWED, details: { limitDays: 7 } });
  });

  it('TRANSFER_RECEIVE applies, stamps every TRANSFER_IN with the command id (B2), and a repeat is DUPLICATE', async () => {
    await post('/movements/receipt', { projectId: c.projectA, itemId: c.itemId, qty: '100', unitPrice: '800', occurredAt: ago(10 * HOUR) }, c.skA.token).expect(201);
    await post('/movements/receipt', { projectId: c.projectA, itemId: c.item2Id, qty: '50', unitPrice: '40', occurredAt: ago(10 * HOUR) }, c.skA.token).expect(201);
    const transfer = (
      await post(
        '/transfers',
        {
          fromProjectId: c.projectA,
          toProjectId: c.projectB,
          occurredAt: ago(5 * HOUR),
          lines: [
            { itemId: c.itemId, qty: '30' },
            { itemId: c.item2Id, qty: '20' },
          ],
        },
        c.skA.token,
      ).expect(201)
    ).body as { id: string; lines: { id: string; sentQty: string }[] };
    const receive = command('TRANSFER_RECEIVE', {
      transferId: transfer.id,
      occurredAt: ago(4 * HOUR),
      lines: transfer.lines.map((l) => ({ lineId: l.id, receivedQty: l.sentQty })),
    });

    const first = (await sync([receive], c.skB.token).expect(200)).body.results as SyncResult[];
    expect(first[0]).toMatchObject({ status: 'APPLIED', resultId: transfer.id });
    const ins = await ctx.owner.movement.findMany({ where: { companyId: c.companyId, type: 'TRANSFER_IN' } });
    expect(ins).toHaveLength(2);
    expect(ins.every((m) => m.clientCommandId === receive.id)).toBe(true);
    expect(await qtyOf(c.projectB)).toBe('30');

    const repeat = (await sync([receive], c.skB.token).expect(200)).body.results as SyncResult[];
    expect(repeat[0]).toMatchObject({ status: 'DUPLICATE', resultId: transfer.id });
    expect(await qtyOf(c.projectB)).toBe('30');
  });

  it('a malformed TRANSFER_RECEIVE payload is REJECTED with its field errors', async () => {
    const res = await sync([command('TRANSFER_RECEIVE', { transferId: 'nope', occurredAt: ago(HOUR), lines: [] })], c.skB.token).expect(200);
    const result = res.body.results[0] as SyncResult;
    expect(result).toMatchObject({ status: 'REJECTED', code: ERROR_CODES.VALIDATION_FAILED });
    expect(result.fields!.map((f) => f.path).sort()).toEqual(['lines', 'transferId']);
  });

  it('an unknown command type is REJECTED with SYNC_UNKNOWN_TYPE, and the rest of the batch still runs', async () => {
    const res = await sync([command('TELEPORT', {}), receiptCmd('10')], c.skA.token).expect(200);
    const results = res.body.results as SyncResult[];
    expect(results[0]).toMatchObject({ status: 'REJECTED', code: ERROR_CODES.SYNC_UNKNOWN_TYPE });
    expect(results[1]!.status).toBe('APPLIED');
  });

  it('a TRANSFER_DISPATCH sync command is REJECTED SYNC_UNKNOWN_TYPE (online-only, C11)', async () => {
    const payload = { fromProjectId: c.projectA, toProjectId: c.projectB, occurredAt: ago(HOUR), lines: [{ itemId: c.itemId, qty: '1' }] };
    const res = await sync([command('TRANSFER_DISPATCH', payload)], c.skA.token).expect(200);
    expect((res.body.results as SyncResult[])[0]).toMatchObject({ status: 'REJECTED', code: ERROR_CODES.SYNC_UNKNOWN_TYPE });
    expect(await ctx.owner.transfer.count({ where: { companyId: c.companyId } })).toBe(0);
  });

  it('refuses more than 50 commands with 422 SYNC_BATCH_TOO_LARGE', async () => {
    const batch = Array.from({ length: 51 }, () => receiptCmd('1'));
    const res = await sync(batch, c.skA.token).expect(422);
    expect(res.body.code).toBe(ERROR_CODES.SYNC_BATCH_TOO_LARGE);
    expect(await ctx.owner.movement.count({ where: { companyId: c.companyId } })).toBe(0);
  });

  describe('request size (D-044, final wave I-1): POST /sync/commands parses bodies up to 2 MB', () => {
    const padded = (bytes: number) => command('TELEPORT', { pad: 'x'.repeat(bytes) });

    it('accepts a 50-command batch past the 100 KB default, and judges every command', async () => {
      const batch = Array.from({ length: 50 }, () => padded(4_000));
      expect(JSON.stringify({ commands: batch }).length).toBeGreaterThan(150_000);
      const res = await sync(batch, c.skA.token).expect(200);
      const results = res.body.results as SyncResult[];
      expect(results).toHaveLength(50);
      expect(results.every((r) => r.status === 'REJECTED' && r.code === ERROR_CODES.SYNC_UNKNOWN_TYPE)).toBe(true);
    });

    it('refuses a body past 2 MB with 413', async () => {
      const res = await sync([padded(2_200_000)], c.skA.token).expect(413);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.REQUEST_TOO_LARGE });
    });

    it('keeps the 100 KB default on every other route', async () => {
      const res = await http().post('/auth/login').send({ email: 'x@example.com', password: 'x'.repeat(150_000), deviceId: DEVICE }).expect(413);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.REQUEST_TOO_LARGE });
    });
  });

  it('refuses a malformed envelope with 422 VALIDATION_FAILED', async () => {
    const res = await sync([{ ...receiptCmd('1'), id: 'not-a-uuid' }], c.skA.token).expect(422);
    expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it("company B's command with the same uuid as A's applies independently (composite key)", async () => {
    const b = await setupCompany('b');
    const a = receiptCmd('10');
    const sameId = { ...receiptCmd('7', {}, () => b), id: a.id };
    expect((await sync([a], c.skA.token).expect(200)).body.results[0].status).toBe('APPLIED');
    expect((await sync([sameId], b.skA.token).expect(200)).body.results[0].status).toBe('APPLIED');
    expect(await qtyOf(c.projectA, c.itemId)).toBe('10');
    expect(await qtyOf(b.projectA, b.itemId)).toBe('7');
    expect((await syncRows()).map((r) => r.companyId).sort()).toEqual([b.companyId, c.companyId].sort());
  });

  it('raseed_app cannot UPDATE or DELETE sync_commands', async () => {
    const cmd = receiptCmd('10');
    await sync([cmd], c.skA.token).expect(200);
    const prisma = app.get(PrismaService);
    const tenant = { companyId: c.companyId, userId: c.skA.id, role: 'STOREKEEPER' as const, homeProjectId: c.projectA };
    // Control: the row is visible to the app role in its company.
    const seen = await prisma.runInTenant(tenant, (db) => db.$queryRaw<{ id: string }[]>`SELECT id FROM sync_commands`);
    expect(seen.map((r) => r.id)).toEqual([cmd.id]);
    const update = await pgRejection(
      prisma.runInTenant(tenant, (db) => db.$executeRaw`UPDATE sync_commands SET "resultId" = gen_random_uuid() WHERE id = ${cmd.id}`),
    );
    expect(update.code).toBe('42501');
    const del = await pgRejection(prisma.runInTenant(tenant, (db) => db.$executeRaw`DELETE FROM sync_commands WHERE id = ${cmd.id}`));
    expect(del.code).toBe('42501');
    expect(await syncRows()).toHaveLength(1);
  });

  it("each applied command's audit requestId is <request id>:<command id>", async () => {
    const requestId = randomUUID();
    const batch = [receiptCmd('10'), issueCmd('4')];
    const res = await http()
      .post('/sync/commands')
      .set('authorization', `Bearer ${c.skA.token}`)
      .set('x-request-id', requestId)
      .send({ commands: batch })
      .expect(200);
    const results = res.body.results as SyncResult[];
    for (const [i, cmd] of batch.entries()) {
      const audit = await ctx.owner.auditLog.findFirstOrThrow({ where: { entityId: results[i]!.resultId, action: 'MOVEMENT_CREATED' } });
      expect(audit.requestId).toBe(`${requestId}:${cmd.id}`);
      expect(audit.deviceId).toBe(DEVICE);
    }
  });

  it('an unexpected error on command 2 of 3 stops the batch: command 1 is APPLIED, 2 and 3 have no result', async () => {
    const movements = app.get(MovementsService);
    const spy = jest.spyOn(movements, 'createIssue').mockRejectedValueOnce(new Error('injected failure'));
    try {
      const batch = [receiptCmd('10'), issueCmd('4'), receiptCmd('5')];
      const res = await sync(batch, c.skA.token).expect(200);
      const results = res.body.results as SyncResult[];
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({ id: batch[0]!.id, status: 'APPLIED' });
      expect(await qtyOf()).toBe('10');
      expect((await syncRows()).map((r) => r.id)).toEqual([batch[0]!.id]);
    } finally {
      spy.mockRestore();
    }
  });
  describe('a read-only company (D-049): each command is refused, the request is not', () => {
    it.each(['READ_ONLY', 'CANCELLED'] as const)(
      '%s: a batch of 2 gives two REJECTED SUBSCRIPTION_READ_ONLY, applies nothing, records nothing; after payment it applies',
      async (status) => {
        await ctx.owner.subscription.update({ where: { companyId: c.companyId }, data: { status } });
        const batch = [receiptCmd('10'), receiptCmd('5')];
        const res = await sync(batch, c.skA.token).expect(200);
        expect(res.body.results).toEqual(
          batch.map((b) => ({ id: b.id, status: 'REJECTED', code: ERROR_CODES.SUBSCRIPTION_READ_ONLY, details: { status } })),
        );
        expect(await qtyOf()).toBe('0');
        expect(await syncRows()).toEqual([]);
        expect(await ctx.owner.movement.count({ where: { companyId: c.companyId } })).toBe(0);

        // Paid (owner SQL): the same batch, resent unchanged, applies.
        await ctx.owner.subscription.update({
          where: { companyId: c.companyId },
          data: { status: 'ACTIVE', trialEndsAt: null, periodEndsAt: new Date(Date.now() + 30 * DAY) },
        });
        const after = await sync(batch, c.skA.token).expect(200);
        expect((after.body.results as SyncResult[]).map((r) => r.status)).toEqual(['APPLIED', 'APPLIED']);
        expect(await qtyOf()).toBe('15');
        expect((await syncRows()).map((r) => r.id)).toEqual(batch.map((b) => b.id));
      },
    );

    it('the refusal precedes the role and device checks: a FORBIDDEN or wrong-device command is also SUBSCRIPTION_READ_ONLY', async () => {
      await ctx.owner.subscription.update({ where: { companyId: c.companyId }, data: { status: 'READ_ONLY' } });
      const res = await sync([receiptCmd('10'), receiptCmd('5', {}, () => c)], c.mgmt.token).expect(200);
      expect((res.body.results as SyncResult[]).map((r) => r.code)).toEqual([ERROR_CODES.SUBSCRIPTION_READ_ONLY, ERROR_CODES.SUBSCRIPTION_READ_ONLY]);
      const wrongDevice = await sync([{ ...receiptCmd('10'), deviceId: 'device-other' }], c.skA.token).expect(200);
      expect(wrongDevice.body.results[0]).toMatchObject({ status: 'REJECTED', code: ERROR_CODES.SUBSCRIPTION_READ_ONLY });
    });

    it('an expired trial: the first sync records READ_ONLY once and refuses every command', async () => {
      ctx.clock.advance(15 * DAY);
      const res = await sync([receiptCmd('10'), receiptCmd('5')], c.skA.token).expect(200);
      expect((res.body.results as SyncResult[]).map((r) => r.code)).toEqual([ERROR_CODES.SUBSCRIPTION_READ_ONLY, ERROR_CODES.SUBSCRIPTION_READ_ONLY]);
      expect((await ctx.owner.subscription.findFirstOrThrow({ where: { companyId: c.companyId } })).status).toBe('READ_ONLY');
      expect(await ctx.owner.auditLog.count({ where: { companyId: c.companyId, action: 'SUBSCRIPTION_STATUS_CHANGED' } })).toBe(1);
    });

    it('SUBSCRIPTION_READ_ONLY refusals are not counted (M26): the batch leaves no week row', async () => {
      await ctx.owner.subscription.update({ where: { companyId: c.companyId }, data: { status: 'READ_ONLY' } });
      await sync([receiptCmd('10'), receiptCmd('5')], c.skA.token).expect(200);
      expect(await weekRows()).toEqual([]);
    });
  });

  /** The company's `company_activity_weeks` rows, on the owner connection; summed so a run across a Monday still adds up. */
  const weekRows = () => ctx.owner.companyActivityWeek.findMany({ where: { companyId: c.companyId } });
  const counted = async () => {
    const rows = await weekRows();
    return { applied: rows.reduce((n, r) => n + r.syncApplied, 0), rejected: rows.reduce((n, r) => n + r.syncRejected, 0) };
  };

  describe('the sync counters (M26, D-197)', () => {
    it("a batch of two applied and one rejected adds 2 and 1 to this week's row, and a second batch adds to it", async () => {
      const batch = [receiptCmd('10'), issueCmd('4'), issueCmd('20')];
      const first = await sync(batch, c.skA.token).expect(200);
      expect((first.body.results as SyncResult[]).map((r) => r.status)).toEqual(['APPLIED', 'APPLIED', 'REJECTED']);
      expect(await counted()).toEqual({ applied: 2, rejected: 1 });
      expect(await weekRows()).toHaveLength(1);

      // The two applied are resent (DUPLICATE: counted neither time), the refused one is refused again, and one more applies.
      const second = await sync([batch[0]!, batch[1]!, batch[2]!, receiptCmd('1')], c.skA.token).expect(200);
      expect((second.body.results as SyncResult[]).map((r) => r.status)).toEqual(['DUPLICATE', 'DUPLICATE', 'REJECTED', 'APPLIED']);
      expect(await counted()).toEqual({ applied: 3, rejected: 2 });
      expect(await weekRows()).toHaveLength(1);
    });

    it("the row is written for the caller's own company and no other", async () => {
      await sync([receiptCmd('10')], c.skA.token).expect(200);
      const other = await setupCompany('b');
      expect((await weekRows()).map((r) => r.companyId)).toEqual([c.companyId]);
      expect(await ctx.owner.companyActivityWeek.count({ where: { companyId: other.companyId } })).toBe(0);
    });
  });

  it('a broken character or a scanned barcode never stops the entries behind it (D-236)', async () => {
    const broken = receiptCmd('1') as { payload: Record<string, unknown> };
    broken.payload.supplier = 'A\u0000';
    const results = (await sync([broken, receiptCmd('6001234567890'), receiptCmd('2')], c.skA.token).expect(200)).body.results as SyncResult[];
    expect(results.map((r) => r.status)).toEqual(['APPLIED', 'REJECTED', 'APPLIED']);
  });
});
