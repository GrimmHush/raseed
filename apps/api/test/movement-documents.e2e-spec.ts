import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, MOVEMENT_LINES_MAX, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const DEVICE = 'device-x';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

interface Movement {
  id: string;
  type: string;
  itemId: string;
  qty: string;
  unitPrice: string | null;
  unitCost: string | null;
  pricePending: boolean;
  expiryDate: string | null;
  supplier: string | null;
  docNo: string | null;
  block: string | null;
  documentId: string | null;
}
interface SyncResult {
  id: string;
  status: string;
  resultId?: string;
  code?: string;
  details?: Record<string, unknown>;
  fields?: { path: string; code: string }[];
}

/** D-240: several items on one receipt or issue, recorded together or not at all. */
describe('receipts and issues of several items', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectId: string;
  let otherProjectId: string;
  let founderToken: string;
  let sm: string;
  let sk: string;
  let sk2: string;
  /** Cement, sand, steel: created in this order. */
  let items: string[];

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t = sm) => http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const patch = (path: string, body: object, t = sm) => http().patch(path).set('authorization', `Bearer ${t}`).send(body);
  const ago = (ms = 0) => new Date(Date.now() - ms).toISOString();

  async function userToken(role: RoleValue, home: string | null): Promise<string> {
    const user = await ctx.owner.user.create({
      data: {
        companyId,
        homeProjectId: home,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${randomUUID()}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: DEVICE,
      },
    });
    return forgeAccess(founderToken, { sub: user.id, role, hpid: home, sv: 1, did: DEVICE });
  }

  beforeEach(async () => {
    await resetDb(ctx);
    const email = 'founder@example.com';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Company', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    companyId = signup.body.company.id;
    const login = await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: 'device-founder' }).expect(200);
    founderToken = login.body.accessToken;
    projectId = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;
    otherProjectId = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
    sm = await userToken('STORES_MANAGER', projectId);
    sk = await userToken('STOREKEEPER', projectId);
    sk2 = await userToken('STOREKEEPER', projectId);
    const category = await ctx.owner.category.create({ data: { companyId, nameEn: 'Materials' } });
    items = [];
    for (const code of ['CEM-01', 'SND-01', 'STL-01']) {
      items.push((await ctx.owner.item.create({ data: { companyId, code, nameEn: code, categoryId: category.id, unit: 'bag' } })).id);
    }
  });

  const line = (i: number, qty: string, extra: object = {}) => ({ itemId: items[i]!, qty, ...extra });
  const receipts = (lines: object[], extra: object = {}, t = sm) => post('/movements/receipts', { projectId, occurredAt: ago(2 * HOUR), lines, ...extra }, t);
  const issues = (lines: object[], extra: object = {}, t = sk) => post('/movements/issues', { projectId, occurredAt: ago(HOUR), lines, ...extra }, t);
  /** Puts stock in: 100 of each item at 10. */
  const stock = (qty = '100') => receipts(items.map((_id, i) => line(i, qty, { unitPrice: '10' })), { occurredAt: ago(10 * HOUR) }).expect(201);
  const command = (type: string, payload: object, id = randomUUID()) => ({ id, type, payload, createdAt: new Date().toISOString(), deviceId: DEVICE });
  const sync = async (commands: object[], t = sk): Promise<SyncResult[]> => (await post('/sync/commands', { commands }, t).expect(200)).body.results as SyncResult[];

  const rows = () => ctx.owner.movement.findMany({ where: { companyId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const qtys = async () => {
    const balances = await ctx.owner.itemBalance.findMany({ where: { companyId, projectId } });
    return items.map((id) => balances.find((b) => b.itemId === id)?.qty.toString() ?? '0');
  };
  const written = async () => ({
    movements: await ctx.owner.movement.count({ where: { companyId } }),
    audit: await ctx.owner.auditLog.count({ where: { companyId, action: 'MOVEMENT_CREATED' } }),
    sync: await ctx.owner.syncCommand.count({ where: { companyId } }),
    balances: await qtys(),
  });

  describe('recording', () => {
    it('a receipt: a movement a line, in the order sent, with the shared supplier and note and each line\'s own price and expiry', async () => {
      const res = await receipts(
        [line(2, '5', { unitPrice: '40' }), line(0, '100', { expiryDate: '2030-01-31' }), line(1, '7.5', { unitPrice: '0' })],
        { supplier: 'Bamburi', docNo: 'DN-7' },
      ).expect(201);
      const doc = res.body as { id: string; movements: Movement[] };
      expect(Object.keys(doc).sort()).toEqual(['id', 'movements']);
      expect(doc.movements.map((m) => [m.itemId, m.qty, m.unitPrice, m.pricePending, m.expiryDate])).toEqual([
        [items[2], '5', '40', false, null],
        [items[0], '100', null, true, '2030-01-31'],
        [items[1], '7.5', '0', false, null],
      ]);
      for (const m of doc.movements) expect(m).toMatchObject({ type: 'RECEIPT', supplier: 'Bamburi', docNo: 'DN-7', documentId: doc.id });
      expect(await qtys()).toEqual(['100', '7.5', '5']);
      // One audit row a movement: what counts the movements of a week counts these one by one.
      const audits = await ctx.owner.auditLog.findMany({ where: { companyId, action: 'MOVEMENT_CREATED' } });
      expect(audits.map((a) => a.entityId).sort()).toEqual(doc.movements.map((m) => m.id).sort());
      for (const a of audits) expect(a.after).toMatchObject({ documentId: doc.id });
    });

    it('an issue: each line leaves at its own item\'s average, to the one place', async () => {
      await receipts([line(0, '100', { unitPrice: '10' }), line(1, '100', { unitPrice: '30' })]).expect(201);
      const res = await issues([line(1, '4'), line(0, '6')], { block: 'Block A' }).expect(201);
      const doc = res.body as { id: string; movements: Movement[] };
      expect(doc.movements.map((m) => [m.itemId, m.qty, m.unitCost, m.block, m.documentId])).toEqual([
        [items[1], '4', '30', 'Block A', doc.id],
        [items[0], '6', '10', 'Block A', doc.id],
      ]);
      expect(await qtys()).toEqual(['94', '96', '0']);
    });

    it('a single entry has no document', async () => {
      const single = (await post('/movements/receipt', { projectId, occurredAt: ago(HOUR), ...line(0, '1') }).expect(201)).body as Movement;
      expect(single.documentId).toBeNull();
    });

    it(`takes ${MOVEMENT_LINES_MAX} lines within the request's time`, async () => {
      const { categoryId } = await ctx.owner.item.findUniqueOrThrow({ where: { id: items[0]! } });
      const many = Array.from({ length: MOVEMENT_LINES_MAX }, (_, i) => ({ id: randomUUID(), companyId, code: `M-${i}`, nameEn: `M ${i}`, categoryId, unit: 'pc' }));
      await ctx.owner.item.createMany({ data: many });
      const all = many.map((m) => ({ itemId: m.id, qty: '2' }));
      const received = (await receipts(all).expect(201)).body as { movements: Movement[] };
      // The answer, and so a printed note, keeps the order of the lines.
      expect(received.movements.map((m) => m.itemId)).toEqual(all.map((l) => l.itemId));
      const [result] = await sync([command('ISSUE_LINES', { projectId, occurredAt: ago(HOUR), lines: all })]);
      expect(result).toMatchObject({ status: 'APPLIED' });
      expect(await ctx.owner.movement.count({ where: { documentId: result!.resultId } })).toBe(MOVEMENT_LINES_MAX);
    });
  });

  describe('all or none', () => {
    it('an issue whose third line is short: nothing is written, and the refusal names the line', async () => {
      await receipts([line(0, '100'), line(1, '100'), line(2, '5')]).expect(201);
      const before = await written();
      const res = await issues([line(0, '10'), line(1, '10'), line(2, '6')], { clientCommandId: randomUUID() }).expect(409);
      expect(res.body).toMatchObject({
        code: ERROR_CODES.INSUFFICIENT_STOCK,
        details: { line: 2, projectId, itemId: items[2], available: '5', requested: '6' },
      });
      expect(await written()).toEqual(before);
    });

    it('the same through sync: one REJECTED, nothing written or recorded, and the next command applies', async () => {
      await receipts([line(0, '100'), line(1, '100'), line(2, '5')]).expect(201);
      const before = await written();
      const results = await sync([
        command('ISSUE_LINES', { projectId, occurredAt: ago(HOUR), lines: [line(0, '10'), line(1, '10'), line(2, '6')] }),
        command('ISSUE', { projectId, occurredAt: ago(HOUR), ...line(0, '1') }),
      ]);
      expect(results[0]).toMatchObject({ status: 'REJECTED', code: ERROR_CODES.INSUFFICIENT_STOCK, details: { line: 2, available: '5' } });
      expect(results[1]).toMatchObject({ status: 'APPLIED' });
      expect(await written()).toEqual({ movements: before.movements + 1, audit: before.audit + 1, sync: before.sync + 1, balances: ['99', '100', '5'] });
    });

    it('a back-dated line that leaves a later issue short is refused with its line too', async () => {
      await receipts([line(0, '10')], { occurredAt: ago(10 * HOUR) }).expect(201);
      await receipts([line(1, '10')], { occurredAt: ago(2 * HOUR) }).expect(201);
      // Sand arrived after this date: enough now, not then.
      const res = await issues([line(0, '1'), line(1, '1')], { occurredAt: ago(5 * HOUR) }).expect(409);
      expect(res.body).toMatchObject({ code: ERROR_CODES.INSUFFICIENT_STOCK, details: { line: 1, itemId: items[1], addedAt: [expect.any(String)] } });
      expect(await qtys()).toEqual(['10', '10', '0']);
    });

    it('a receipt with an inactive item names its line; an unknown item is NOT_FOUND with its line', async () => {
      await patch(`/catalog/items/${items[1]}`, { active: false }).expect(200);
      const inactive = await receipts([line(0, '1'), line(1, '1')]).expect(409);
      expect(inactive.body).toMatchObject({ code: ERROR_CODES.ITEM_INACTIVE, details: { line: 1, itemId: items[1] } });
      const unknown = await receipts([line(0, '1'), { itemId: randomUUID(), qty: '1' }]).expect(404);
      expect(unknown.body).toMatchObject({ code: ERROR_CODES.NOT_FOUND, details: { line: 1 } });
      expect(await rows()).toHaveLength(0);
    });
  });

  describe('what the body may hold', () => {
    it('an item twice, 51 lines and no lines are 422, and write nothing', async () => {
      const twice = await receipts([line(0, '1'), line(1, '1'), line(0, '2')]).expect(422);
      expect(twice.body).toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED, details: { fields: [{ path: 'lines.2.itemId', code: 'custom' }] } });
      const upper = await issues([line(0, '1'), { itemId: items[0]!.toUpperCase(), qty: '1' }]).expect(422);
      expect(upper.body.details.fields).toEqual([{ path: 'lines.1.itemId', code: 'custom' }]);
      const many = Array.from({ length: MOVEMENT_LINES_MAX + 1 }, () => ({ itemId: randomUUID(), qty: '1' }));
      expect((await receipts(many).expect(422)).body.details.fields).toEqual([{ path: 'lines', code: 'too_big' }]);
      expect((await receipts([]).expect(422)).body.details.fields).toEqual([{ path: 'lines', code: 'too_small' }]);
      expect(await rows()).toHaveLength(0);
    });

    it('through sync a bad payload is REJECTED with the same fields', async () => {
      const [result] = await sync([command('RECEIPT_LINES', { projectId, occurredAt: ago(HOUR), lines: [line(0, '1'), line(0, '1')] })]);
      expect(result).toMatchObject({ status: 'REJECTED', code: ERROR_CODES.VALIDATION_FAILED, fields: [{ path: 'lines.1.itemId', code: 'custom' }] });
    });

    it('a documentId in the body is ignored: the server makes it', async () => {
      const mine = randomUUID();
      const res = await receipts([line(0, '1', { documentId: mine })], { documentId: mine }).expect(201);
      expect(res.body.id).not.toBe(mine);
      expect((await rows()).map((m) => m.documentId)).toEqual([res.body.id]);
    });
  });

  describe('replays', () => {
    it('online twice with one id: 200 with the first answer, recorded once as RECEIPT_LINES; then through sync, DUPLICATE', async () => {
      const x = randomUUID();
      const first = await receipts([line(2, '3'), line(0, '1'), line(1, '2')], { clientCommandId: x }, sk).expect(201);
      const again = await receipts([line(0, '99')], { clientCommandId: x }, sk).expect(200);
      expect(again.body).toEqual(first.body);
      const [synced] = await sync([command('RECEIPT_LINES', { projectId, occurredAt: ago(HOUR), lines: [line(0, '1')] }, x)]);
      expect(synced).toEqual({ id: x, status: 'DUPLICATE', resultId: first.body.id });
      const recorded = await ctx.owner.syncCommand.findMany({ where: { companyId } });
      expect(recorded.map((r) => [r.id, r.type, r.resultId])).toEqual([[x, 'RECEIPT_LINES', first.body.id]]);
      // Every line carries the command's id (D-044, B2).
      expect((await rows()).map((m) => m.clientCommandId)).toEqual([x, x, x]);
      expect(await qtys()).toEqual(['1', '2', '3']);
    });

    it('through sync, then online: 200 with the same document, and each line counts as sent from the queue', async () => {
      await stock();
      const x = randomUUID();
      const [synced] = await sync([command('ISSUE_LINES', { projectId, occurredAt: ago(HOUR), block: 'A', lines: [line(1, '2'), line(0, '1')] }, x)]);
      expect(synced).toMatchObject({ status: 'APPLIED' });
      const replay = await issues([line(0, '50')], { clientCommandId: x }).expect(200);
      expect(replay.body.id).toBe(synced!.resultId);
      expect((replay.body.movements as Movement[]).map((m) => [m.itemId, m.qty, m.block])).toEqual([[items[1], '2', 'A'], [items[0], '1', 'A']]);
      const ids = (replay.body.movements as Movement[]).map((m) => m.id);
      const audits = await ctx.owner.auditLog.findMany({ where: { companyId, action: 'MOVEMENT_CREATED', entityId: { in: ids } } });
      expect(audits).toHaveLength(2);
      // The queue's mark in the weekly figures (jobs/metrics-rollup.ts).
      for (const a of audits) expect(a.requestId).toMatch(new RegExp(`:${x}$`));
    });

    it('the id in capitals is the same entry: 200 with the first document, and through sync DUPLICATE under the id as sent', async () => {
      const x = randomUUID();
      const first = await receipts([line(0, '1')], { clientCommandId: x.toUpperCase() }, sk).expect(201);
      expect((await receipts([line(0, '1')], { clientCommandId: x }, sk).expect(200)).body).toEqual(first.body);
      const [synced] = await sync([command('RECEIPT_LINES', { projectId, occurredAt: ago(HOUR), lines: [line(0, '1')] }, x.toUpperCase() as typeof x)]);
      expect(synced).toEqual({ id: x.toUpperCase(), status: 'DUPLICATE', resultId: first.body.id });
      expect((await ctx.owner.syncCommand.findMany({ where: { companyId } })).map((r) => r.id)).toEqual([x]);
      expect((await rows()).map((m) => m.clientCommandId)).toEqual([x]);
      expect(await qtys()).toEqual(['1', '0', '0']);
    });

    it('two at once with one id write one document', async () => {
      const x = randomUUID();
      const [a, b] = await Promise.all([receipts([line(0, '1'), line(1, '1')], { clientCommandId: x }, sk), receipts([line(0, '1'), line(1, '1')], { clientCommandId: x }, sk)]);
      expect([a.status, b.status].sort()).toEqual([200, 201]);
      expect(a.body).toEqual(b.body);
      expect(await qtys()).toEqual(['1', '1', '0']);
    });

    it('an id recorded for another kind of entry, or by another person, is SYNC_ID_CONFLICT', async () => {
      await stock();
      const x = randomUUID();
      await post('/movements/receipt', { projectId, occurredAt: ago(HOUR), ...line(0, '1'), clientCommandId: x }, sk).expect(201);
      const before = await written();
      expect((await receipts([line(0, '1')], { clientCommandId: x }, sk).expect(409)).body.code).toBe(ERROR_CODES.SYNC_ID_CONFLICT);
      const y = randomUUID();
      await issues([line(0, '1')], { clientCommandId: y }).expect(201);
      expect((await receipts([line(0, '1')], { clientCommandId: y }, sk).expect(409)).body.code).toBe(ERROR_CODES.SYNC_ID_CONFLICT);
      expect((await issues([line(0, '1')], { clientCommandId: y }, sk2).expect(409)).body.code).toBe(ERROR_CODES.SYNC_ID_CONFLICT);
      expect((await written()).movements).toBe(before.movements + 1);
    });
  });

  it('two documents over the same items in opposite orders: no deadlock, and no more leaves than there is', async () => {
    await stock();
    const [a, b] = await Promise.all([issues([line(0, '60'), line(1, '60'), line(2, '10')]), issues([line(2, '10'), line(1, '60'), line(0, '60')], {}, sk2)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect([a, b].find((r) => r.status === 409)!.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
    expect(await qtys()).toEqual(['40', '40', '90']);
  });

  it('item ids in capitals in some of the entries: still one lock order, so nobody deadlocks', async () => {
    const category = await ctx.owner.category.findFirstOrThrow({ where: { companyId } });
    // As text 'B' sorts before 'a', and 'b' after it.
    const [a, b] = ['aaaaaaaa-0000-4000-8000-00000000000a', 'bbbbbbbb-0000-4000-8000-00000000000b'] as const;
    for (const id of [a, b]) await ctx.owner.item.create({ data: { id, companyId, code: id.slice(0, 4), nameEn: id.slice(0, 4), categoryId: category.id, unit: 'bag' } });
    const entry = (second: string) => receipts([{ itemId: a, qty: '1' }, { itemId: second, qty: '1' }], {}, sk);
    const answers = await Promise.all([b, b.toUpperCase(), b, b.toUpperCase(), b, b.toUpperCase()].map((id) => entry(id)));
    expect(answers.map((r) => r.status)).toEqual([201, 201, 201, 201, 201, 201]);
    const balances = await ctx.owner.itemBalance.findMany({ where: { companyId, itemId: { in: [a, b] } } });
    expect(balances.map((r) => r.qty.toFixed(0))).toEqual(['6', '6']);
  });

  describe('who may', () => {
    it('a storekeeper\'s price on any line is refused where the project forbids it, accepted where it allows it', async () => {
      const priced = [line(0, '1'), line(1, '1', { unitPrice: '5' })];
      const refused = await receipts(priced, {}, sk).expect(403);
      expect(refused.body).toMatchObject({ code: ERROR_CODES.PRICE_NOT_ALLOWED, details: { projectId } });
      const [synced] = await sync([command('RECEIPT_LINES', { projectId, occurredAt: ago(HOUR), lines: priced })]);
      expect(synced).toMatchObject({ status: 'REJECTED', code: ERROR_CODES.PRICE_NOT_ALLOWED });
      expect(await rows()).toHaveLength(0);
      await receipts([line(0, '1'), line(1, '1')], {}, sk).expect(201);
      await ctx.owner.project.update({ where: { id: projectId }, data: { storekeeperCanEnterPrices: true } });
      await receipts(priced, {}, sk).expect(201);
    });

    it('a storekeeper enters no other project, and nobody an archived one', async () => {
      expect((await receipts([line(0, '1')], { projectId: otherProjectId }, sk).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
      await ctx.owner.project.update({ where: { id: otherProjectId }, data: { status: 'ARCHIVED' } });
      expect((await receipts([line(0, '1', { unitPrice: '1' })], { projectId: otherProjectId }).expect(409)).body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
      expect((await issues([line(0, '1')], { projectId: otherProjectId }, sm).expect(409)).body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
      expect(await rows()).toHaveLength(0);
    });

    it('management and the accountant record neither, online or through sync', async () => {
      for (const role of ['MANAGEMENT', 'ACCOUNTANT'] as const) {
        const token = await userToken(role, projectId);
        await receipts([line(0, '1')], {}, token).expect(403);
        await issues([line(0, '1')], {}, token).expect(403);
        const [result] = await sync([command('RECEIPT_LINES', { projectId, occurredAt: ago(HOUR), lines: [line(0, '1')] })], token);
        expect(result).toMatchObject({ status: 'REJECTED', code: ERROR_CODES.FORBIDDEN });
      }
    });

    it('a storekeeper is held to the back-date limit, a stores manager is not', async () => {
      const old = { occurredAt: ago(30 * DAY) };
      expect((await receipts([line(0, '1'), line(1, '1')], old, sk).expect(403)).body).toMatchObject({ code: ERROR_CODES.BACKDATE_NOT_ALLOWED, details: { limitDays: 7, line: 0 } });
      await receipts([line(0, '1'), line(1, '1')], old).expect(201);
    });

    it('a read-only company records none', async () => {
      await ctx.owner.subscription.update({ where: { companyId }, data: { status: 'READ_ONLY' } });
      expect((await receipts([line(0, '1')]).expect(403)).body.code).toBe(ERROR_CODES.SUBSCRIPTION_READ_ONLY);
      const [result] = await sync([command('RECEIPT_LINES', { projectId, occurredAt: ago(HOUR), lines: [line(0, '1')] })]);
      expect(result).toMatchObject({ status: 'REJECTED', code: ERROR_CODES.SUBSCRIPTION_READ_ONLY });
      expect(await rows()).toHaveLength(0);
    });

    it('another company\'s item or project is NOT_FOUND, and its document stays out of reach', async () => {
      const other = await ctx.owner.company.create({ data: { name: 'Other' } });
      const category = await ctx.owner.category.create({ data: { companyId: other.id, nameEn: 'C' } });
      const foreignItem = (await ctx.owner.item.create({ data: { companyId: other.id, code: 'X', nameEn: 'X', categoryId: category.id, unit: 'u' } })).id;
      const foreignProject = (await ctx.owner.project.create({ data: { companyId: other.id, name: 'X' } })).id;
      const res = await receipts([line(0, '1'), { itemId: foreignItem, qty: '1' }]).expect(404);
      expect(res.body).toMatchObject({ code: ERROR_CODES.NOT_FOUND, details: { line: 1 } });
      await receipts([line(0, '1')], { projectId: foreignProject }).expect(404);
      expect(await ctx.owner.movement.count()).toBe(0);
    });
  });

  it('the project\'s lists and the custom fields are checked once, for the whole entry', async () => {
    await stock();
    await ctx.owner.projectListEntry.create({ data: { companyId, projectId, kind: 'BLOCK', value: 'Block A' } });
    await ctx.owner.fieldDefinition.create({ data: { companyId, entity: 'MOVEMENT', key: 'gate', labelEn: 'Gate', type: 'SELECT', options: ['N', 'S'] } });
    const tag = await issues([line(0, '1'), line(1, '1')], { block: 'Nowhere' }).expect(422);
    expect(tag.body).toMatchObject({ code: ERROR_CODES.TAG_NOT_IN_PROJECT_LIST, details: { field: 'block' } });
    expect((await issues([line(0, '1')], { customFields: { gate: 'W' } }).expect(422)).body.code).toBe(ERROR_CODES.CUSTOM_FIELD_INVALID);
    const ok = await issues([line(0, '1'), line(1, '1')], { block: 'block a', customFields: { gate: 'N' } }).expect(201);
    const saved = await ctx.owner.movement.findMany({ where: { documentId: ok.body.id } });
    expect(saved.map((m) => [m.block, m.customFields])).toEqual([['Block A', { gate: 'N' }], ['Block A', { gate: 'N' }]]);
  });

  it('a storekeeper\'s line beyond the plan refuses the whole issue and names it; a stores manager\'s does not', async () => {
    await stock();
    await ctx.owner.project.update({ where: { id: projectId }, data: { requireApprovalOverPlan: true } });
    await post('/plans', { projectId, itemId: items[0], plannedQty: '50' }).expect(201);
    await post('/plans', { projectId, itemId: items[1], plannedQty: '5' }).expect(201);
    const before = await written();
    const lines = [line(0, '10'), line(1, '6')];
    const refused = await issues(lines).expect(409);
    expect(refused.body).toMatchObject({
      code: ERROR_CODES.PLAN_APPROVAL_REQUIRED,
      details: { line: 1, lines: [{ planned: '5', actual: '0', requested: '6' }] },
    });
    expect(await written()).toEqual(before);
    await issues([line(0, '10'), line(1, '5')]).expect(201);
    await issues(lines, {}, sm).expect(201);
  });

  it('a correction keeps its line on the document; a replay still answers what was first entered', async () => {
    const x = randomUUID();
    const first = await receipts([line(0, '100'), line(1, '20')], { clientCommandId: x, docNo: 'DN-9' }, sk).expect(201);
    const wrong = (first.body.movements as Movement[])[0]!;
    const fixed = await post(
      `/movements/${wrong.id}/correct`,
      { reason: 'miscounted', replacement: { projectId, itemId: items[0], qty: '90', occurredAt: ago(2 * HOUR), docNo: 'DN-9' } },
      sk,
    ).expect(201);
    expect(fixed.body.replacement).toMatchObject({ qty: '90', documentId: first.body.id });
    expect(fixed.body.void.documentId).toBeNull();
    // What stands of the document: the corrected line and the other one.
    const standing = await ctx.owner.movement.findMany({ where: { documentId: first.body.id, voided: false } });
    expect(standing.map((m) => m.qty.toString()).sort()).toEqual(['20', '90']);
    const replay = await receipts([line(0, '100')], { clientCommandId: x }, sk).expect(200);
    expect((replay.body.movements as Movement[]).map((m) => [m.id, m.qty])).toEqual((first.body.movements as Movement[]).map((m) => [m.id, m.qty]));
    expect(await qtys()).toEqual(['90', '20', '0']);
  });

  it('a late price on one line values that item\'s later issues, and no other line', async () => {
    const received = await receipts([line(0, '100'), line(1, '100')], {}, sk).expect(201);
    const issued = await issues([line(0, '10'), line(1, '10')]).expect(201);
    await patch(`/movements/${(received.body.movements as Movement[])[0]!.id}/price`, { unitPrice: '8' }).expect(200);
    const cost = async (m: Movement) => (await ctx.owner.movement.findUniqueOrThrow({ where: { id: m.id } })).totalValue?.toString();
    const [cement, sand] = issued.body.movements as Movement[];
    expect([await cost(cement!), await cost(sand!)]).toEqual(['80', '0']);
  });
});
