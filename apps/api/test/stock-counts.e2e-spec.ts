import request from 'supertest';
import ExcelJS from 'exceljs';
import type { INestApplication } from '@nestjs/common';
import {
  ERROR_CODES,
  stockCountLinesSavedSchema,
  stockCountPageSchema,
  stockCountReviewSchema,
  stockCountViewSchema,
  type RoleValue,
  type StockCountReview,
  type StockCountView,
} from '@raseed/shared';
import { PrismaService } from '../src/prisma/prisma.service';
import { ValuationService } from '../src/valuation/valuation.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Stock counts (M38, D-243), through HTTP. */
describe('stock counts', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectId: string;
  let otherProjectId: string;
  let categoryId: string;
  let cement: string;
  let sand: string;
  let founderToken: string;
  let smToken: string;
  let skToken: string;
  let accToken: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const bearer = (r: request.Test, t: string) => r.set('authorization', `Bearer ${t}`);
  const post = (path: string, body: object = {}, t = smToken) => bearer(http().post(path), t).send(body);
  const patch = (path: string, body: object, t = skToken) => bearer(http().patch(path), t).send(body);
  const get = (path: string, t = smToken) => bearer(http().get(path), t);
  const ago = (ms = 0) => new Date(Date.now() - ms).toISOString();
  /** Past the millisecond of the save before it, so that "later" is later. */
  const tick = () => new Promise((resolve) => setTimeout(resolve, 15));

  async function signup(slug: string) {
    const email = `${slug}@example.com`;
    const made = await http()
      .post('/auth/signup')
      .send({ companyName: `Company ${slug}`, name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    const login = await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: `device-${slug}` }).expect(200);
    return { companyId: made.body.company.id as string, token: login.body.accessToken as string };
  }

  async function userToken(role: RoleValue, homeProjectId: string): Promise<string> {
    const user = await ctx.owner.user.create({
      data: {
        companyId,
        homeProjectId,
        role,
        locale: 'en',
        name: `${role} user`,
        email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return forgeAccess(founderToken, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: 'device-x' });
  }

  const itemNamed = async (code: string) =>
    (await post('/catalog/items', { code, nameEn: `Item ${code}`, categoryId, unit: 'bag' }).expect(201)).body.id as string;
  const receipt = (itemId: string, qty: string, over: object = {}) =>
    post('/movements/receipt', { projectId, itemId, qty, unitPrice: '800', occurredAt: ago(10 * HOUR), ...over }).expect(201);
  const issue = (itemId: string, qty: string, occurredAt = ago()) =>
    post('/movements/issue', { projectId, itemId, qty, occurredAt }).expect(201);

  const start = async (project = projectId): Promise<StockCountView> => (await post('/stock-counts', { projectId: project }).expect(201)).body;
  const read = async (id: string, t = smToken): Promise<StockCountView> => (await get(`/stock-counts/${id}`, t).expect(200)).body;
  const review = async (id: string): Promise<StockCountReview> =>
    stockCountReviewSchema.parse((await get(`/stock-counts/${id}/review`).expect(200)).body);
  const lineOf = (view: StockCountView, itemId: string) => view.lines.find((l) => l.item.id === itemId)!;
  /** Saves one item's count at the line's present version. */
  const count = async (id: string, itemId: string, countedQty: string | null, t = skToken, countedAgoMs?: number) => {
    const { id: lineId, version } = lineOf(await read(id), itemId);
    return patch(`/stock-counts/${id}/lines`, { lines: [{ lineId, version, countedQty, countedAgoMs }] }, t);
  };
  /** As if the count had been started that long ago: a count is never dated before it. */
  const startedAgo = (id: string, ms: number) => ctx.owner.stockCount.update({ where: { id }, data: { createdAt: new Date(Date.now() - ms) } });
  const postCount = (id: string, reviewKey: string) => post(`/stock-counts/${id}/post`, { reviewKey });
  const postReviewed = async (id: string) => postCount(id, (await review(id)).key);
  const onHand = async (itemId: string) =>
    (await ctx.owner.itemBalance.findUniqueOrThrow({ where: { projectId_itemId: { projectId, itemId } } })).qty.toString();
  const adjustments = () => ctx.owner.movement.findMany({ where: { companyId, type: 'ADJUSTMENT' } });
  const codesOf = (answers: request.Response[]) => answers.map((r) => [r.status, r.body.code]);

  beforeEach(async () => {
    await resetDb(ctx);
    ({ companyId, token: founderToken } = await signup('founder'));
    projectId = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;
    otherProjectId = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
    smToken = await userToken('STORES_MANAGER', projectId);
    skToken = await userToken('STOREKEEPER', projectId);
    accToken = await userToken('ACCOUNTANT', projectId);
    categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }).expect(201)).body.id;
    cement = await itemNamed('CEM-01');
    sand = await itemNamed('SND-01');
    await receipt(cement, '100');
    await receipt(sand, '40');
  });

  describe('the sheet', () => {
    it('lists every item the project has moved, without its book quantity; an item with no stock there is added by hand', async () => {
      const paint = await itemNamed('PNT-01');
      // The answer's schema is strict: a book quantity on the sheet would fail this parse.
      const view = stockCountViewSchema.parse(await start());
      expect(view).toMatchObject({ status: 'OPEN', counted: 0, total: 2, canCount: true, canPost: true, canCancel: true, closedAt: null });
      expect(view.lines.map((l) => l.item.code)).toEqual(['CEM-01', 'SND-01']);

      const added = await post(`/stock-counts/${view.id}/items`, { itemId: paint }, skToken).expect(201);
      expect(added.body).toMatchObject({ item: { id: paint }, countedQty: null, version: 0 });
      // The same item again answers the same line.
      expect((await post(`/stock-counts/${view.id}/items`, { itemId: paint }, skToken).expect(201)).body.id).toBe(added.body.id);
      expect((await read(view.id)).total).toBe(3);
    });

    it('an inactive item is added only where the project has had stock of it', async () => {
      const paint = await itemNamed('PNT-01');
      const glue = await itemNamed('GLU-01');
      const { id } = await start();
      await receipt(glue, '3');
      await ctx.owner.item.updateMany({ where: { id: { in: [paint, glue] } }, data: { active: false } });
      expect(codesOf([await post(`/stock-counts/${id}/items`, { itemId: paint })])).toEqual([[409, ERROR_CODES.ITEM_INACTIVE]]);
      await post(`/stock-counts/${id}/items`, { itemId: glue }).expect(201);
    });

    it('is an Excel file and a PDF with an empty column to write in, each with an audit row', async () => {
      const { id } = await start();
      expect((await count(id, cement, '97')).status).toBe(200);
      const res = await get(`/stock-counts/${id}/sheet.xlsx`, skToken)
        .buffer(true)
        .parse((r, done) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(res.headers['content-disposition']).toMatch(/filename="stock-count_Site-A_\d{4}-\d\d-\d\d\.xlsx"/);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as never);
      const cells: string[] = [];
      wb.worksheets[0]!.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.value))));
      expect(cells).toEqual(expect.arrayContaining(['CEM-01', 'Item CEM-01', 'SND-01', 'Item SND-01', 'bag']));
      // Neither the book (100, 40) nor the count already entered (97).
      expect(cells.filter((c) => ['100', '40', '97'].includes(c))).toEqual([]);

      expect((await get(`/stock-counts/${id}/sheet.pdf`).expect(200)).headers['content-type']).toBe('application/pdf');
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'STOCK_COUNT_SHEET_EXPORTED', entityId: id } })).toBe(2);
    });
  });

  describe('one open count per project', () => {
    it('a second start is refused; another project, or the same one after a cancel, is not', async () => {
      const { id } = await start();
      const again = await post('/stock-counts', { projectId }).expect(409);
      expect(again.body).toMatchObject({ code: ERROR_CODES.STOCK_COUNT_ALREADY_OPEN, details: { projectId } });
      await start(otherProjectId);
      const cancelled = (await post(`/stock-counts/${id}/cancel`).expect(200)).body;
      expect(cancelled).toMatchObject({ status: 'CANCELLED', canCount: false, canPost: false, canCancel: false, closedAt: expect.any(String) });
      await start();
      expect(await adjustments()).toEqual([]);
    });

    it('two starts at once make one count', async () => {
      const both = await Promise.all([post('/stock-counts', { projectId }), post('/stock-counts', { projectId })]);
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(both.find((r) => r.status === 409)!.body.code).toBe(ERROR_CODES.STOCK_COUNT_ALREADY_OPEN);
      expect(await ctx.owner.stockCount.count({ where: { projectId } })).toBe(1);
    });
  });

  describe('counting', () => {
    it('saves a count with who and when, clears it, and refuses what is not a count', async () => {
      const { id } = await start();
      const before = Date.now();
      const saved = stockCountLinesSavedSchema.parse((await count(id, cement, '97.5')).body).lines[0]!;
      expect(saved).toMatchObject({ countedQty: '97.5', version: 1, countedBy: { name: 'STOREKEEPER user' } });
      expect(new Date(saved.countedAt!).getTime()).toBeGreaterThanOrEqual(before);
      expect(await read(id)).toMatchObject({ counted: 1, total: 2 });

      expect((await count(id, cement, null)).body.lines[0]).toMatchObject({ countedQty: null, countedAt: null, countedBy: null, version: 2 });
      for (const bad of ['-1', '1.0001', '1000000000', 'ten', '']) expect((await count(id, cement, bad)).status).toBe(422);
      expect((await read(id)).counted).toBe(0);
    });

    it('a line someone else saved refuses the whole save and shows theirs', async () => {
      const view = await start();
      const [a, b] = [lineOf(view, cement), lineOf(view, sand)];
      await count(view.id, cement, '90', smToken);
      const res = await patch(`/stock-counts/${view.id}/lines`, {
        lines: [
          { lineId: b.id, version: b.version, countedQty: '40' },
          { lineId: a.id, version: a.version, countedQty: '95' },
        ],
      }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.STALE_WRITE);
      expect(res.body.details.current).toEqual([expect.objectContaining({ id: a.id, countedQty: '90', version: 1 })]);
      expect(lineOf(await read(view.id), sand).countedQty).toBeNull();
    });

    it('two people saving one line at once: one of them is told', async () => {
      const view = await start();
      const { id: lineId, version } = lineOf(view, cement);
      const save = (countedQty: string, t: string) => patch(`/stock-counts/${view.id}/lines`, { lines: [{ lineId, version, countedQty }] }, t);
      const both = await Promise.all([save('90', skToken), save('95', smToken)]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(lineOf(await read(view.id), cement)).toMatchObject({ countedQty: both[0].status === 200 ? '90' : '95', version: 1 });
    });

    it('a line of another count is not found, and nothing of the batch is saved', async () => {
      const mine = await start();
      await receipt(cement, '5', { projectId: otherProjectId });
      const theirs = await start(otherProjectId);
      await patch(`/stock-counts/${mine.id}/lines`, {
        lines: [
          { lineId: lineOf(mine, cement).id, version: 0, countedQty: '1' },
          { lineId: theirs.lines[0]!.id, version: 0, countedQty: '1' },
        ],
      }).expect(404);
      expect((await read(mine.id)).counted).toBe(0);
    });
  });

  describe('stock that moves while it is counted', () => {
    it('a movement after the count changes no difference: the adjustment goes in at the count, and stock now is right', async () => {
      const { id } = await start();
      await count(id, cement, '97');
      await tick();
      await issue(cement, '20');
      const r = await review(id);
      expect(r).toMatchObject({ uncounted: 1, differences: 1, value: '-2400' });
      expect(r.lines).toHaveLength(1);
      expect(r.lines[0]).toMatchObject({ bookQty: '100', countedQty: '97', difference: '-3', value: '-2400', enteredSince: true });

      const posted = stockCountViewSchema.parse((await postCount(id, r.key).expect(200)).body);
      expect(posted).toMatchObject({ status: 'POSTED', canCount: false, canPost: false, closedBy: { name: 'STORES_MANAGER user' } });
      expect(lineOf(posted, cement).adjustment).toEqual({ direction: 'OUT', qty: '3', value: '2400', voided: false });
      expect(lineOf(posted, sand)).toMatchObject({ countedQty: null, adjustment: null });
      expect(await onHand(cement)).toBe('77');

      const [adjustment] = await adjustments();
      expect(adjustment).toMatchObject({ projectId, itemId: cement, direction: 'OUT', pricePending: false });
      expect(adjustment!.occurredAt.toISOString()).toBe(lineOf(posted, cement).countedAt);
      expect(adjustment!.reason).toMatch(/^Stock count \d{4}-\d\d-\d\d$/);

      const logged = await ctx.owner.auditLog.findMany({ where: { companyId, entityId: { in: [id, adjustment!.id] } } });
      expect(logged.map((a) => a.action).sort()).toEqual(['MOVEMENT_CREATED', 'STOCK_COUNT_POSTED', 'STOCK_COUNT_SAVED', 'STOCK_COUNT_STARTED']);
      expect(logged.find((a) => a.action === 'STOCK_COUNT_POSTED')!.after).toEqual({
        projectId,
        counted: 1,
        adjustments: 1,
        increased: 0,
        decreased: 1,
      });
    });

    it('an entry made late and dated before the count explains the difference, and the line is marked', async () => {
      const { id } = await start();
      await count(id, cement, '90');
      await count(id, sand, '40');
      const seen = await review(id);
      expect(seen.lines.map((l) => l.difference)).toEqual(['-10', '0']);
      await tick();
      await issue(cement, '10', ago(HOUR));
      const now = await review(id);
      expect(now.lines.map((l) => [l.item.code, l.difference, l.enteredSince])).toEqual([
        ['CEM-01', '0', true],
        ['SND-01', '0', false],
      ]);
      // What was reviewed first is no longer what would be posted.
      expect(codesOf([await postCount(id, seen.key)])).toEqual([[409, ERROR_CODES.STOCK_COUNT_CHANGED]]);
      await postCount(id, now.key).expect(200);
      expect(await adjustments()).toEqual([]);
      expect(await onHand(cement)).toBe('90');
    });

    it('a receipt that a fast phone clock dated after the count that followed it is in the book', async () => {
      await receipt(cement, '50', { occurredAt: new Date(Date.now() + 2 * MINUTE).toISOString() });
      const { id } = await start();
      await tick();
      await count(id, cement, '150');
      expect((await review(id)).lines[0]).toMatchObject({ bookQty: '150', difference: '0', enteredSince: false });
    });

    it('a correction counts as entered when the row it replaces was, whatever it changes', async () => {
      const at = Date.now();
      const ahead = new Date(at + 3 * MINUTE).toISOString();
      const [wrong, right, day] = [await itemNamed('ITM-01'), await itemNamed('ITM-02'), await itemNamed('DAY-01')];
      const entered = async (itemId: string, occurredAt: string) => (await receipt(itemId, '50', { occurredAt })).body.id as string;
      const [supplier, item, date] = [await entered(cement, ahead), await entered(wrong, ahead), await entered(day, ago(30 * HOUR))];
      const { id } = await start();
      await post(`/stock-counts/${id}/items`, { itemId: right }).expect(201);
      await tick();
      await count(id, cement, '150');
      await count(id, wrong, '0');
      await count(id, right, '50');
      await count(id, day, '50');
      await tick();
      const correct = (movementId: string, itemId: string, occurredAt: string) =>
        post(`/movements/${movementId}/correct`, {
          reason: 'Entered wrong', replacement: { projectId, itemId, qty: '50', unitPrice: '800', occurredAt, supplier: 'Bamburi' },
        }).expect(201);
      await correct(supplier, cement, ahead);
      await correct(item, right, ahead);
      // Entered under the wrong day: put right, it is dated after the count, though it was on the shelf.
      await correct(date, day, ago());
      // A correction of a correction too.
      const again = await ctx.owner.movement.findFirstOrThrow({ where: { replacesMovementId: supplier } });
      await correct(again.id, cement, ahead);

      const r = await review(id);
      expect(r.lines.map((l) => [l.item.code, l.bookQty, l.difference, l.enteredSince])).toEqual([
        ['CEM-01', '150', '0', true], ['DAY-01', '50', '0', true], ['ITM-01', '0', '0', true], ['ITM-02', '50', '0', true],
      ]);
    });

    it('a save that was long on its way is dated when it was sent', async () => {
      const { id } = await start();
      await startedAgo(id, HOUR);
      const { lines, serverTime } = await read(id);
      expect(Math.abs(Date.now() - Date.parse(serverTime))).toBeLessThan(MINUTE);
      const { id: lineId } = lines.find((l) => l.item.id === cement)!;
      const save = async (version: number, sentAgo: number, countedAgoMs = 1_000) => {
        const sentAt = Date.now() - sentAgo;
        const res = await patch(`/stock-counts/${id}/lines`, {
          sentAt: new Date(sentAt).toISOString(), lines: [{ lineId, version, countedQty: '100', countedAgoMs }],
        }).expect(200);
        return Date.parse(res.body.lines[0].countedAt) - (sentAt - countedAgoMs);
      };
      expect(await save(0, 30_000)).toBe(0);
      // Further back than a save can be: a clock that is wrong. It was sent just now.
      expect(await save(1, 10 * MINUTE)).toBeGreaterThanOrEqual(10 * MINUTE);
      // A little ahead of this clock: the span still counts from it, and nothing is counted after it arrived.
      expect(await save(2, -MINUTE, 10 * MINUTE)).toBe(0);
      expect(await save(3, -MINUTE)).toBeLessThan(0);
    });

    it('a count sent late is compared with the books when it was made, and the line is marked', async () => {
      const { id } = await start();
      await startedAgo(id, HOUR);
      // Counted half an hour ago, 100 there; 10 went out since, and only now is the count sent.
      await issue(cement, '10', ago(10 * MINUTE));
      await tick();
      const saved = (await count(id, cement, '100', skToken, 30 * MINUTE)).body.lines[0];
      expect(Math.abs(Date.now() - 30 * MINUTE - new Date(saved.countedAt).getTime())).toBeLessThan(MINUTE);
      const r = await review(id);
      expect(r.lines[0]).toMatchObject({ bookQty: '100', difference: '0', enteredSince: true, countedAt: saved.countedAt });
      expect(r.lines[0]!.version).toBe(saved.version);
      await postCount(id, r.key).expect(200);
      expect(await onHand(cement)).toBe('90');
    });

    it('a save that waits for another one is not dated later for it', async () => {
      const { id } = await start();
      const { id: lineId, version } = lineOf(await read(id), cement);
      let saved!: Promise<request.Response>;
      await ctx.owner.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "stock_counts" WHERE "id" = ${id}::uuid FOR UPDATE`;
        saved = patch(`/stock-counts/${id}/lines`, { lines: [{ lineId, version, countedQty: '100' }] }).then((r) => r);
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      });
      const released = Date.now();
      const res = await saved;
      expect(res.status).toBe(200);
      expect(new Date(res.body.lines[0].countedAt).getTime()).toBeLessThan(released - 500);
    });

    it('no count is dated before the count was started', async () => {
      const view = await start();
      const saved = (await count(view.id, cement, '100', skToken, 5 * HOUR)).body.lines[0];
      expect(saved.countedAt).toBe(view.createdAt);
      for (const bad of [-1, 1.5]) expect((await count(view.id, cement, '100', skToken, bad)).status).toBe(422);
    });

    it('an item counted twice is compared at the second count', async () => {
      const { id } = await start();
      await count(id, cement, '100');
      await tick();
      await issue(cement, '30');
      await tick();
      await count(id, cement, '69', smToken);
      expect((await review(id)).lines[0]).toMatchObject({ bookQty: '70', difference: '-1', enteredSince: false });
      expect((await postReviewed(id)).status).toBe(200);
      expect(await onHand(cement)).toBe('69');
    });

    it('a voided entry and its void are both out of the book, as in the valuation', async () => {
      const wrong = (await receipt(cement, '500', { occurredAt: ago(2 * HOUR) })).body.id as string;
      await issue(cement, '7', ago(HOUR));
      await post(`/movements/${wrong}/void`, { reason: 'Entered twice' }).expect(201);
      const { id } = await start();
      await tick();
      await count(id, cement, '93');
      expect((await review(id)).lines[0]).toMatchObject({ bookQty: '93', difference: '0', enteredSince: false });

      // The SQL's live rows against the engine's, over the same ledger.
      const valuation = app.get(ValuationService);
      const tenant = { companyId, userId: null, role: 'STORES_MANAGER' as const, homeProjectId: null };
      const [sql, engine] = await app.get(PrismaService).runInTenant(tenant as never, async () => [
        (await valuation.positionsAt(projectId, [{ itemId: cement, at: new Date() }])).get(cement)!,
        await valuation.project(projectId, cement),
      ] as const);
      expect([sql.now.toString(), sql.qty.toString()]).toEqual([engine.qty.toString(), engine.qty.toString()]);

      // A void made after the count changes the book behind it, so the line is marked.
      const issued = (await issue(sand, '4', ago(HOUR))).body.id as string;
      await tick();
      await count(id, sand, '40');
      await tick();
      await post(`/movements/${issued}/void`, { reason: 'It never left' }).expect(201);
      expect((await review(id)).lines[1]).toMatchObject({ bookQty: '40', difference: '0', enteredSince: true });
    });
  });

  describe('the value that is reviewed is the value that is posted', () => {
    const postedValue = async (itemId: string) => {
      const m = (await adjustments()).find((a) => a.itemId === itemId)!;
      return m.direction === 'OUT' ? m.totalValue!.negated().toString() : m.totalValue!.toString();
    };

    it('at the cost where the adjustment goes in, whatever the cost is now', async () => {
      const gone = await itemNamed('GON-01');
      await receipt(gone, '10', { unitPrice: '100' });
      const { id } = await start();
      await count(id, cement, '98');
      await count(id, gone, '12');
      await tick();
      // Cement gets cheaper, and the other item runs out: both after they were counted.
      await receipt(cement, '900', { unitPrice: '10', occurredAt: ago() });
      await issue(gone, '10');
      const r = await review(id);
      expect(r.lines.map((l) => [l.item.code, l.difference, l.value])).toEqual([['CEM-01', '-2', '-1600'], ['GON-01', '2', '200']]);
      expect(r.value).toBe('-1400');
      await postCount(id, r.key).expect(200);
      expect([await postedValue(cement), await postedValue(gone)]).toEqual(['-1600', '200']);
    });

    it('a price entered after the review is a change to read again', async () => {
      const late = await itemNamed('LAT-01');
      const { id: receiptId } = (await receipt(late, '10', { unitPrice: undefined })).body as { id: string };
      const { id } = await start();
      await count(id, late, '5');
      const before = await review(id);
      expect(before.value).toBe('0');
      await patch(`/movements/${receiptId}/price`, { unitPrice: '50' }, smToken).expect(200);
      expect(codesOf([await postCount(id, before.key)])).toEqual([[409, ERROR_CODES.STOCK_COUNT_CHANGED]]);
      const now = await review(id);
      expect(now.value).toBe('-250');
      await postCount(id, now.key).expect(200);
      expect(await postedValue(late)).toBe('-250');
    });

    it('stock that a fast phone clock dated after the count is there to adjust, at its cost', async () => {
      const [less, more] = [await itemNamed('FST-01'), await itemNamed('FST-02')];
      const ahead = { unitPrice: '5', occurredAt: new Date(Date.now() + 4 * MINUTE).toISOString() };
      await receipt(less, '10', ahead);
      await receipt(more, '10', ahead);
      const { id } = await start();
      await tick();
      await count(id, less, '8');
      await count(id, more, '12');
      const r = await review(id);
      expect(r.lines.map((l) => [l.bookQty, l.difference, l.value])).toEqual([['10', '-2', '-10'], ['10', '2', '10']]);
      await postCount(id, r.key).expect(200);
      expect([await onHand(less), await onHand(more)]).toEqual(['8', '12']);
      expect([await postedValue(less), await postedValue(more)]).toEqual(['-10', '10']);
    });
  });

  it('an entry that waits too long for an item answers SERVER_BUSY, and writes nothing', async () => {
    const held = ctx.owner.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "items" WHERE "id" = ${cement}::uuid FOR NO KEY UPDATE`;
        const answer = await post('/movements/issue', { projectId, itemId: cement, qty: '1', occurredAt: ago() });
        expect(codesOf([answer])).toEqual([[503, ERROR_CODES.SERVER_BUSY]]);
      },
      { timeout: 20_000 },
    );
    await held;
    expect(await onHand(cement)).toBe('100');
    await issue(cement, '1');
  }, 30_000);

  describe('posting', () => {
    it('equal to the book writes nothing, zero empties the item, and more than the book comes in at the average cost', async () => {
      const paint = await itemNamed('PNT-01');
      await receipt(paint, '10');
      const { id } = await start();
      await count(id, cement, '100');
      await count(id, sand, '0');
      await count(id, paint, '12.5');
      const r = await review(id);
      expect(r).toMatchObject({ uncounted: 0, differences: 2, value: '-30000' });
      await postCount(id, r.key).expect(200);
      const written = (await adjustments()).map((m) => [m.itemId, m.direction, m.qty.toString(), m.totalValue?.toString()]);
      expect(written).toHaveLength(2);
      expect(written).toEqual(expect.arrayContaining([[sand, 'OUT', '40', '32000'], [paint, 'IN', '2.5', '2000']]));
      expect([await onHand(cement), await onHand(sand), await onHand(paint)]).toEqual(['100', '0', '12.5']);
    });

    it('takes an item made inactive since, and one with no cost yet', async () => {
      const paint = await itemNamed('PNT-01');
      const { id } = await start();
      await post(`/stock-counts/${id}/items`, { itemId: paint }).expect(201);
      await count(id, paint, '4');
      await count(id, cement, '101');
      await ctx.owner.item.update({ where: { id: cement }, data: { active: false } });
      expect((await postReviewed(id)).status).toBe(200);
      expect([await onHand(cement), await onHand(paint)]).toEqual(['101', '4']);
    });

    it('a stale review posts nothing: one more count saved since is enough', async () => {
      const { id } = await start();
      await count(id, cement, '97');
      const { key } = await review(id);
      await count(id, sand, '39');
      expect(codesOf([await postCount(id, key)])).toEqual([[409, ERROR_CODES.STOCK_COUNT_CHANGED]]);
      expect(await adjustments()).toEqual([]);
      expect((await read(id)).status).toBe('OPEN');
    });

    it('two posts at once write one set of adjustments', async () => {
      const { id } = await start();
      await count(id, cement, '97');
      await count(id, sand, '41');
      const { key } = await review(id);
      const both = await Promise.all([postCount(id, key), postCount(id, key)]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(both.find((r) => r.status === 409)!.body).toMatchObject({ code: ERROR_CODES.STOCK_COUNT_CLOSED, details: { status: 'POSTED' } });
      expect(await adjustments()).toHaveLength(2);
      expect([await onHand(cement), await onHand(sand)]).toEqual(['97', '41']);
    });

    it('names every item that would fall below zero since its count, and leaves nothing behind', async () => {
      const paint = await itemNamed('PNT-01');
      await receipt(paint, '10');
      const { id } = await start();
      await count(id, cement, '40');
      await count(id, sand, '10');
      await count(id, paint, '11');
      await tick();
      // Cement: 10 are left and the count would take 60. Sand: 130 are left, but 35 went out when the count says 10 were there.
      await issue(cement, '90');
      await issue(sand, '35');
      await tick();
      await receipt(sand, '125', { occurredAt: ago() });

      const res = await postReviewed(id);
      expect(res.body).toMatchObject({ code: ERROR_CODES.INSUFFICIENT_STOCK, details: { projectId } });
      expect(res.status).toBe(409);
      expect((res.body.details.items as { itemCode: string }[]).map((i) => i.itemCode).sort()).toEqual(['CEM-01', 'SND-01']);
      // Paint alone would have passed: all or none.
      expect(await adjustments()).toEqual([]);
      expect([await onHand(cement), await onHand(sand), await onHand(paint)]).toEqual(['10', '130', '10']);
      expect(await read(id)).toMatchObject({ status: 'OPEN', counted: 3 });
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'STOCK_COUNT_POSTED' } })).toBe(0);

      // What the screen says to do: count them again.
      await tick();
      await count(id, cement, '9');
      await count(id, sand, '130');
      expect((await postReviewed(id)).status).toBe(200);
      expect([await onHand(cement), await onHand(sand), await onHand(paint)]).toEqual(['9', '130', '11']);
    });

    it('an adjustment it wrote is voided and corrected like any other, and the count says so', async () => {
      const { id } = await start();
      await count(id, cement, '97');
      await count(id, sand, '38');
      expect((await postReviewed(id)).status).toBe(200);
      const rows = await adjustments();
      const [first, second] = [rows.find((m) => m.itemId === cement)!, rows.find((m) => m.itemId === sand)!];
      await post(`/movements/${first.id}/void`, { reason: 'Found behind the shelf' }).expect(201);
      const replacement = { projectId, itemId: sand, qty: '1', direction: 'OUT', reason: 'Stock count', occurredAt: second.occurredAt.toISOString() };
      await post(`/movements/${second.id}/correct`, { reason: 'Misread', replacement }).expect(201);
      expect([await onHand(cement), await onHand(sand)]).toEqual(['100', '39']);
      expect((await read(id)).lines.map((l) => l.adjustment?.voided)).toEqual([true, true]);
    });

    it('a closed count takes no count, item, review, post or cancel', async () => {
      const view = await start();
      await count(view.id, cement, '97');
      const { key } = await review(view.id);
      await postCount(view.id, key).expect(200);
      const answers = [
        await count(view.id, cement, '1'),
        await post(`/stock-counts/${view.id}/items`, { itemId: sand }),
        await get(`/stock-counts/${view.id}/review`),
        await postCount(view.id, key),
        await post(`/stock-counts/${view.id}/cancel`),
      ];
      expect(codesOf(answers)).toEqual(answers.map(() => [409, ERROR_CODES.STOCK_COUNT_CLOSED]));
      expect(await adjustments()).toHaveLength(1);
    });
  });

  describe('who may do what', () => {
    it('only the stores manager starts, reviews, posts and cancels; the storekeeper counts; the accountant and management read', async () => {
      const { id } = await start();
      for (const t of [skToken, accToken, founderToken]) {
        await post('/stock-counts', { projectId: otherProjectId }, t).expect(403);
        await get(`/stock-counts/${id}/review`, t).expect(403);
        await post(`/stock-counts/${id}/post`, { reviewKey: '0'.repeat(64) }, t).expect(403);
        await post(`/stock-counts/${id}/cancel`, {}, t).expect(403);
      }
      expect(await read(id, skToken)).toMatchObject({ canCount: true, canPost: false, canCancel: false });
      for (const t of [accToken, founderToken]) {
        expect(await read(id, t)).toMatchObject({ canCount: false, canPost: false, canCancel: false });
        expect((await count(id, cement, '1', t)).status).toBe(403);
        await post(`/stock-counts/${id}/items`, { itemId: cement }, t).expect(403);
      }
    });

    it("the list and a count stay inside the reader's project; the list pages newest first", async () => {
      const mine = await start();
      await tick();
      const theirs = await start(otherProjectId);
      const list = async (t: string, query = '') => stockCountPageSchema.parse((await get(`/stock-counts${query}`, t).expect(200)).body);
      expect((await list(smToken)).items.map((c) => c.id)).toEqual([theirs.id, mine.id]);
      for (const t of [skToken, accToken]) {
        expect((await list(t)).items.map((c) => c.id)).toEqual([mine.id]);
        await get(`/stock-counts/${theirs.id}`, t).expect(403);
        await get(`/stock-counts/${theirs.id}/sheet.xlsx`, t).expect(403);
      }
      await post(`/stock-counts/${theirs.id}/items`, { itemId: cement }, skToken).expect(403);

      const first = await list(smToken, '?limit=1');
      expect(first.items.map((c) => c.id)).toEqual([theirs.id]);
      const second = await list(smToken, `?limit=1&cursor=${first.nextCursor}`);
      expect(second).toMatchObject({ items: [{ id: mine.id, counted: 0, total: 2 }], nextCursor: null });
      await get('/stock-counts?cursor=nonsense').expect(422);
    });

    it('another company finds nothing', async () => {
      const { id } = await start();
      const other = await signup('other');
      await get(`/stock-counts/${id}`, other.token).expect(404);
      expect((await get('/stock-counts', other.token).expect(200)).body).toEqual({ items: [], nextCursor: null });
    });

    it('an archived project: nothing is started, counted, added or posted, and its count can only be cancelled', async () => {
      const view = await start();
      await count(view.id, cement, '97');
      const { key } = await review(view.id);
      await ctx.owner.project.update({ where: { id: projectId }, data: { status: 'ARCHIVED' } });
      const refused = [
        await post('/stock-counts', { projectId }),
        await count(view.id, sand, '1'),
        await post(`/stock-counts/${view.id}/items`, { itemId: cement }),
        await postCount(view.id, key),
      ];
      expect(codesOf(refused)).toEqual(refused.map(() => [409, ERROR_CODES.PROJECT_ARCHIVED]));
      expect(await read(view.id)).toMatchObject({ status: 'OPEN', canCount: false, canPost: false, canCancel: true });
      await post(`/stock-counts/${view.id}/cancel`).expect(200);
      expect(await adjustments()).toEqual([]);
    });

    it('a read-only company reads its counts and changes nothing', async () => {
      const { id } = await start();
      await ctx.owner.subscription.update({
        where: { companyId },
        data: { status: 'READ_ONLY', trialEndsAt: null, periodEndsAt: new Date(Date.now() - 400 * 24 * HOUR) },
      });
      await get('/stock-counts').expect(200);
      await get(`/stock-counts/${id}`).expect(200);
      const refused = [
        await post('/stock-counts', { projectId: otherProjectId }),
        await count(id, cement, '1'),
        await postCount(id, '0'.repeat(64)),
        await post(`/stock-counts/${id}/cancel`),
        await get(`/stock-counts/${id}/sheet.xlsx`),
      ];
      expect(codesOf(refused)).toEqual(refused.map(() => [403, ERROR_CODES.SUBSCRIPTION_READ_ONLY]));
    });
  });
});
