import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, MovementType, movementListSchema, type MovementListRow, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;

/**
 * GET /movements (M38, D-241): every movement in the caller's scope, newest first by business date, through the real
 * guards, interceptor and request transaction. Rows whose dates must be exact are written with the admin client.
 */
describe('GET /movements', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectA: string;
  let projectB: string;
  let itemId: string;
  let otherItemId: string;
  let categoryId: string;
  let founderToken: string;
  let sm: { id: string; token: string };
  let skToken: string;
  let accToken: string;
  let mgmtToken: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t = sm.token) => http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const get = (path: string, t = sm.token) => http().get(path).set('authorization', `Bearer ${t}`);
  /** One page, strictly parsed: the answer is the shared schema and nothing more (D-129). */
  const list = async (query = '', t = sm.token) => movementListSchema.parse((await get(`/movements${query}`, t).expect(200)).body);
  const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id);
  const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();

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
    return { id: user.id, token: forgeAccess(founderToken, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: 'device-x' }) };
  }

  /** A movement written with the admin client: no write-path checks, no valuation. */
  const raw = (data: Record<string, unknown> = {}) =>
    ctx.owner.movement.create({
      data: { companyId, projectId: projectA, itemId, createdById: sm.id, type: 'RECEIPT', direction: 'IN', qty: '1', occurredAt: new Date(ago(5)), ...data } as never,
    });

  /** Every page of a query, following the cursor. */
  async function allPages(query: string, limit: number, t = sm.token): Promise<MovementListRow[][]> {
    const pages: MovementListRow[][] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof list>> = await list(`?limit=${limit}${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, t);
      pages.push(page.rows);
      cursor = page.nextCursor;
      expect(pages.length).toBeLessThan(50);
    } while (cursor);
    return pages;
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

    projectA = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;
    projectB = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
    sm = await newUser('STORES_MANAGER', projectA);
    skToken = (await newUser('STOREKEEPER', projectA)).token;
    accToken = (await newUser('ACCOUNTANT', projectA)).token;
    mgmtToken = (await newUser('MANAGEMENT', null)).token;

    categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }).expect(201)).body.id;
    itemId = (await post('/catalog/items', { code: 'CEM-01', nameEn: 'Cement 50kg', categoryId, unit: 'bag' }).expect(201)).body.id;
    otherItemId = (await post('/catalog/items', { code: 'CEM-02', nameEn: 'White cement', nameAr: 'أسمنت أبيض', categoryId, unit: 'kg' }).expect(201)).body.id;
  });

  describe('the rows', () => {
    it('carries what was entered, the stored value, and the names of the item and the project', async () => {
      await post('/movements/receipt', {
        projectId: projectA, itemId: otherItemId, qty: '12.5', unitPrice: '800', occurredAt: ago(3), supplier: 'Bamburi', docNo: 'DN-42',
      }).expect(201);
      const issue = (await post('/movements/issue', {
        projectId: projectA, itemId: otherItemId, qty: '2', occurredAt: ago(2), block: 'B1', floor: '2', apartment: '7', element: 'Slab', supervisor: 'Omar',
      }).expect(201)).body;

      const { rows, nextCursor } = await list();

      expect(nextCursor).toBeNull();
      expect(rows.map((r) => r.type)).toEqual(['ISSUE', 'RECEIPT']);
      expect(rows[0]).toMatchObject({
        id: issue.id, direction: 'OUT', qty: '2', unitPrice: null, unitCost: '800', totalValue: '1600', pricePending: false,
        block: 'B1', floor: '2', apartment: '7', element: 'Slab', supervisor: 'Omar', voided: false, voidReason: null, transferId: null,
        project: { id: projectA, name: 'Site A' },
        item: { id: otherItemId, code: 'CEM-02', nameEn: 'White cement', nameAr: 'أسمنت أبيض', unit: 'kg' },
      });
      expect(rows[1]).toMatchObject({ direction: 'IN', qty: '12.5', unitPrice: '800', supplier: 'Bamburi', docNo: 'DN-42' });
    });

    it('carries the custom values, and a receipt that waits for its price', async () => {
      const row = await raw({ customFields: { gate: 'North' }, pricePending: true });
      expect((await list()).rows[0]).toMatchObject({ id: row.id, customFields: { gate: 'North' }, pricePending: true, unitPrice: null, unitCost: null });
    });

    it('names the entry of several items a row is a line of, and nothing on a single one (D-244)', async () => {
      const doc = (
        await post('/movements/receipts', { projectId: projectA, occurredAt: ago(2), lines: [{ itemId, qty: '1' }, { itemId: otherItemId, qty: '2' }] }).expect(201)
      ).body as { id: string };
      const alone = await raw({ occurredAt: new Date(ago(1)) });
      expect((await list()).rows.map((r) => [r.id === alone.id, r.documentId])).toEqual([[true, null], [false, doc.id], [false, doc.id]]);
    });

    it('sorts by business date, not by entry: a back-dated row sits at its own day', async () => {
      const today = await raw({ occurredAt: new Date(ago(1)) });
      const backdated = await raw({ occurredAt: new Date(ago(100)) });
      const between = await raw({ occurredAt: new Date(ago(50)) });
      expect(ids((await list()).rows)).toEqual([today.id, between.id, backdated.id]);
    });
  });

  describe('types and voids', () => {
    it('lists each of the nine types, and the filter finds each alone', async () => {
      const entry = (path: string, hours: number, qty: string, extra: object = {}) =>
        post(path, { projectId: projectA, itemId, qty, occurredAt: ago(hours), ...extra }).expect(201);
      await entry('/movements/opening-balance', 20, '100', { unitCost: '10' });
      await entry('/movements/receipt', 18, '50', { unitPrice: '10' });
      const issue = (await entry('/movements/issue', 16, '20')).body;
      await entry('/movements/return-from-site', 14, '5', { returnReason: 'OTHER', returnNote: 'Left over', sourceMovementId: issue.id });
      await entry('/movements/return-to-supplier', 12, '5', { returnReason: 'DAMAGED' });
      const adjustment = (await entry('/movements/adjustment', 10, '1', { direction: 'OUT', reason: 'Count difference' })).body;
      const transfer = (await post('/transfers', { fromProjectId: projectA, toProjectId: projectB, occurredAt: ago(8), lines: [{ itemId, qty: '30' }] }).expect(201)).body;
      await post(`/transfers/${transfer.id}/receive`, { occurredAt: ago(6), lines: [{ lineId: transfer.lines[0].id, receivedQty: '30' }] }).expect(201);
      await post(`/movements/${adjustment.id}/void`, { reason: 'Counted twice' }).expect(201);

      const all = (await list()).rows;
      expect(all).toHaveLength(9);
      expect(new Set(all.map((r) => r.type))).toEqual(new Set(Object.values(MovementType)));
      for (const type of Object.values(MovementType)) {
        const only = (await list(`?type=${type}`)).rows;
        expect({ type, ids: ids(only) }).toEqual({ type, ids: ids(all.filter((r) => r.type === type)) });
        expect(only).toHaveLength(1);
      }

      const byType = (type: string) => all.find((r) => r.type === type)!;
      expect(byType('RETURN_FROM_SITE')).toMatchObject({ returnReason: 'OTHER', returnNote: 'Left over' });
      expect(byType('TRANSFER_OUT')).toMatchObject({ transferId: transfer.id, project: { id: projectA }, direction: 'OUT' });
      expect(byType('TRANSFER_IN')).toMatchObject({ transferId: transfer.id, project: { id: projectB }, direction: 'IN' });
      // The voided row is marked and says why; the VOID is listed too, and leaves the reason to the row it reverses.
      expect(byType('ADJUSTMENT')).toMatchObject({ voided: true, voidReason: 'Counted twice', reason: 'Count difference' });
      expect(byType('VOID')).toMatchObject({ voided: false, voidReason: null, reason: null, direction: 'IN' });
    });

    it('marks a voided row exactly as its item card does, its flag set or not', async () => {
      const plain = await raw({ unitPrice: '10', occurredAt: new Date(ago(9)) });
      const flagged = await raw({ unitPrice: '10', voided: true, occurredAt: new Date(ago(8)) });
      const unflagged = await raw({ unitPrice: '10', occurredAt: new Date(ago(7)) });
      for (const target of [flagged, unflagged]) {
        await raw({ type: 'VOID', direction: 'OUT', voidsMovementId: target.id, reason: 'Entered twice', occurredAt: target.occurredAt });
      }
      const marks = (rows: { id: string; voided: boolean; voidReason: string | null }[]) =>
        rows.map(({ id, voided, voidReason }) => ({ id, voided, voidReason })).sort((a, b) => (a.id < b.id ? -1 : 1));

      const listed = (await list()).rows;
      const card = (await get(`/items/${itemId}/card?projectId=${projectA}`).expect(200)).body.rows as MovementListRow[];

      expect(marks(listed)).toEqual(marks(card));
      const of = (id: string) => listed.find((r) => r.id === id)!;
      expect(of(plain.id).voided).toBe(false);
      expect(of(unflagged.id)).toMatchObject({ voided: true, voidReason: 'Entered twice' });
    });
  });

  describe('paging', () => {
    it('loses and repeats nothing across ties on the date and on the entry time', async () => {
      const occurred = new Date(ago(30));
      const created = new Date(ago(10));
      const base = { companyId, projectId: projectA, itemId, createdById: sm.id, type: 'RECEIPT' as const, direction: 'IN' as const, qty: '1' };
      // Seven rows equal on both instants, four equal on the date alone, and one on each side.
      await ctx.owner.movement.createMany({
        data: [
          ...Array.from({ length: 7 }, () => ({ ...base, id: randomUUID(), occurredAt: occurred, createdAt: created })),
          ...Array.from({ length: 4 }, (_, i) => ({ ...base, id: randomUUID(), occurredAt: occurred, createdAt: new Date(created.getTime() + (i - 2) * 1000 + 1) })),
          { ...base, id: randomUUID(), occurredAt: new Date(occurred.getTime() + 1), createdAt: created },
          { ...base, id: randomUUID(), occurredAt: new Date(occurred.getTime() - 1), createdAt: created },
        ],
      });
      const stored = await ctx.owner.movement.findMany({ where: { companyId }, orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] });
      expect(stored).toHaveLength(13);

      for (const limit of [1, 3, 5, 13]) {
        const pages = await allPages('', limit);
        expect({ limit, ids: ids(pages.flat()) }).toEqual({ limit, ids: ids(stored) });
        expect(pages.every((p) => p.length > 0)).toBe(true);
      }
    });

    it('keeps the filters on every page', async () => {
      for (let i = 0; i < 6; i++) await raw({ occurredAt: new Date(ago(10 + i)), type: i % 2 ? 'ISSUE' : 'RECEIPT', direction: i % 2 ? 'OUT' : 'IN' });
      const pages = await allPages('&type=ISSUE', 2);
      expect(pages.map((p) => p.length)).toEqual([2, 1]);
      expect(pages.flat().every((r) => r.type === 'ISSUE')).toBe(true);
    });

    it('a row entered between two pages moves nothing on the next one', async () => {
      for (let i = 0; i < 4; i++) await raw({ occurredAt: new Date(ago(10 + i)) });
      const before = ids((await list()).rows);
      const first = await list('?limit=2');
      await raw({ occurredAt: new Date(ago(1)) });
      const second = await list(`?limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`);
      expect([...ids(first.rows), ...ids(second.rows)]).toEqual(before);
    });
  });

  // D-024: from and to are the company's days.
  describe('the period', () => {
    it('opens and closes on the company day in Nairobi, and on the UTC day for a UTC company', async () => {
      const at = (iso: string) => raw({ occurredAt: new Date(iso) });
      const before = await at('2026-11-18T20:59:59.999Z'); // 23:59:59.999 on the 18th in Nairobi
      const first = await at('2026-11-18T21:00:00.000Z'); // 00:00 on the 19th
      const last = await at('2026-11-19T20:59:59.999Z'); // 23:59:59.999 on the 19th
      const next = await at('2026-11-19T21:00:00.000Z'); // 00:00 on the 20th

      expect(ids((await list('?from=2026-11-19&to=2026-11-19')).rows)).toEqual([last.id, first.id]);
      expect(ids((await list('?from=2026-11-19')).rows)).toEqual([next.id, last.id, first.id]);
      expect(ids((await list('?to=2026-11-18')).rows)).toEqual([before.id]);

      await ctx.owner.company.update({ where: { id: companyId }, data: { timezone: 'UTC' } });
      expect(ids((await list('?from=2026-11-19&to=2026-11-19')).rows)).toEqual([next.id, last.id]);
    });
  });

  describe('scope', () => {
    it('company-wide roles read every project or the one they name; a scoped role reads its own alone', async () => {
      const inA = await raw({ occurredAt: new Date(ago(2)) });
      const inB = await raw({ projectId: projectB, occurredAt: new Date(ago(1)) });

      for (const token of [sm.token, mgmtToken, founderToken]) {
        expect(ids((await list('', token)).rows)).toEqual([inB.id, inA.id]);
        expect(ids((await list(`?projectId=${projectB}`, token)).rows)).toEqual([inB.id]);
      }
      for (const token of [skToken, accToken]) {
        expect(ids((await list('', token)).rows)).toEqual([inA.id]);
        expect(ids((await list(`?projectId=${projectA}`, token)).rows)).toEqual([inA.id]);
        expect((await get(`/movements?projectId=${projectB}`, token).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
      }
    });

    it("never answers another company's rows, and its project and item are not found", async () => {
      const other = await makeTenant(app, ctx, 'other');
      const cat = await ctx.owner.category.create({ data: { companyId: other.companyId, nameEn: 'Theirs' } });
      const theirs = await ctx.owner.item.create({ data: { companyId: other.companyId, code: 'X-1', nameEn: 'Theirs', categoryId: cat.id, unit: 'bag' } });
      const row = await ctx.owner.movement.create({
        data: { companyId: other.companyId, projectId: other.projectId, itemId: theirs.id, createdById: other.userId, type: 'RECEIPT', direction: 'IN', qty: '1', occurredAt: new Date(ago(1)) },
      });
      const ours = await raw();

      expect(ids((await list('', mgmtToken)).rows)).toEqual([ours.id]);
      expect(ids((await list('', other.token)).rows)).toEqual([row.id]);
      for (const query of [`projectId=${other.projectId}`, `itemId=${theirs.id}`, `itemId=${randomUUID()}`, `projectId=${randomUUID()}`]) {
        expect((await get(`/movements?${query}`, mgmtToken).expect(404)).body.code).toBe(ERROR_CODES.NOT_FOUND);
      }
    });

    it('still lists an archived project, and answers a read-only company', async () => {
      const row = await raw();
      await ctx.owner.project.update({ where: { id: projectA }, data: { status: 'ARCHIVED' } });
      await ctx.owner.subscription.update({ where: { companyId }, data: { status: 'READ_ONLY' } });
      expect(ids((await list()).rows)).toEqual([row.id]);
      expect(ids((await list(`?projectId=${projectA}`)).rows)).toEqual([row.id]);
    });

    it('needs a session', async () => {
      await http().get('/movements').expect(401);
    });
  });

  it('combines the filters: each row differs from the one wanted in a single way', async () => {
    const day = new Date('2026-11-19T09:00:00.000Z');
    const wanted = await raw({ occurredAt: day, type: 'ISSUE', direction: 'OUT' });
    await raw({ occurredAt: day, type: 'RECEIPT' });
    await raw({ occurredAt: day, type: 'ISSUE', direction: 'OUT', projectId: projectB });
    await raw({ occurredAt: day, type: 'ISSUE', direction: 'OUT', itemId: otherItemId });
    await raw({ occurredAt: new Date('2026-11-20T09:00:00.000Z'), type: 'ISSUE', direction: 'OUT' });
    await raw({ occurredAt: new Date('2026-11-17T09:00:00.000Z'), type: 'ISSUE', direction: 'OUT' });

    const query = `?projectId=${projectA}&itemId=${itemId}&type=ISSUE&from=2026-11-18&to=2026-11-19`;
    expect(ids((await list(query)).rows)).toEqual([wanted.id]);
    expect((await list(`${query.replace('ISSUE', 'ADJUSTMENT')}`)).rows).toEqual([]);
  });

  it.each([
    ['a type that is not one', '?type=LOST'],
    ['an impossible day', '?from=2026-02-30'],
    ['a period that ends before it starts', '?from=2026-11-20&to=2026-11-19'],
    ['a cursor that is not one the list issued', '?cursor=not-a-cursor'],
    ['a limit over the cap', '?limit=101'],
    ['a limit of zero', '?limit=0'],
    ['a projectId that is not a uuid', '?projectId=nope'],
    ['an itemId that is not a uuid', '?itemId=nope'],
  ])('refuses %s with VALIDATION_FAILED', async (_name, query) => {
    expect((await get(`/movements${query}`).expect(422)).body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('refuses a cursor whose date the database cannot hold, in either instant, with 422 and never a 500', async () => {
    const now = new Date().toISOString();
    for (const far of ['+275760-09-13T00:00:00.000Z', '-271821-04-20T00:00:00.000Z', '+010000-01-01T00:00:00.000Z']) {
      for (const instants of [[far, now], [now, far]]) {
        const cursor = Buffer.from(JSON.stringify([...instants, itemId])).toString('base64url');
        const res = await get(`/movements?cursor=${cursor}`).expect(422);
        expect(res.body).toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED, details: { fields: [{ path: 'cursor' }] } });
      }
    }
  });
});
