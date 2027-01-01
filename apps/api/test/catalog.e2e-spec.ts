import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { ERROR_CODES, SEARCH_FOLD_PAIRS, itemCodeSuggestionSchema, itemDetailSchema, itemPageSchema, itemSameNameSchema, itemSchema, searchFold, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant } from './helpers/tenants';

const PASSWORD = 'correct horse battery';

describe('/catalog', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let founderToken: string;
  let smToken: string;
  let categoryId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t = smToken) =>
    http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const get = (path: string, t = smToken) => http().get(path).set('authorization', `Bearer ${t}`);
  const patch = (path: string, body: object, t = smToken) =>
    http().patch(path).set('authorization', `Bearer ${t}`).send(body);
  const del = (path: string, t = smToken) => http().delete(path).set('authorization', `Bearer ${t}`);

  /** A user created with the admin client, plus an access token the interceptor will accept for it. */
  async function userToken(role: RoleValue, homeProjectId: string | null = null): Promise<string> {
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
    return forgeAccess(founderToken, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: 'device-x' });
  }

  const newItem = (over: Record<string, unknown> = {}) => ({
    code: 'CEM-01',
    nameEn: 'Cement 50kg',
    categoryId,
    unit: 'bag',
    ...over,
  });
  const createItem = async (over: Record<string, unknown> = {}) =>
    (await post('/catalog/items', newItem(over)).expect(201)).body as { id: string; code: string };

  /** The first movement, inserted as the admin role (the movement endpoint is a later task). */
  async function addMovement(itemId: string) {
    const project = await ctx.owner.project.create({ data: { companyId, name: `Site ${randomUUID()}` } });
    const user = await ctx.owner.user.findFirstOrThrow({ where: { companyId } });
    await ctx.owner.movement.create({
      data: {
        companyId,
        projectId: project.id,
        itemId,
        type: 'RECEIPT',
        direction: 'IN',
        qty: '10',
        unitPrice: '800',
        occurredAt: new Date(),
        createdById: user.id,
      },
    });
  }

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
    smToken = await userToken('STORES_MANAGER');
    categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }).expect(201)).body.id;
  });

  describe('a suggested code and the same name (M37, D-235)', () => {
    const suggest = async (id: string) => itemCodeSuggestionSchema.parse((await get(`/catalog/items/code-suggestion?categoryId=${id}`).expect(200)).body).code;
    const sameName = async (query: string) => itemSameNameSchema.parse((await get(`/catalog/items/same-name?${query}`).expect(200)).body).items.map((i) => i.code);

    it('starts from the category, then follows what was saved', async () => {
      expect(await suggest(categoryId)).toBe('CEM-001');
      await createItem({ code: 'CEM-001' });
      expect(await suggest(categoryId)).toBe('CEM-002');
      const tiles = (await post('/catalog/categories', { nameAr: 'بلاط' }).expect(201)).body.id as string;
      expect(await suggest(tiles)).toBe('BLA-001');
    });

    it('finds the name in either language, past case, spaces and hamza, and leaves the edited item out', async () => {
      const item = await createItem({ code: 'CEM-01', nameEn: 'Cement 50kg', nameAr: 'أسمنت' });
      await createItem({ code: 'CEM-02', nameEn: 'Cement 50kg white' });
      expect(await sameName(`nameEn=${encodeURIComponent('CEMENT  50 KG')}`)).toEqual(['CEM-01']);
      expect(await sameName(`nameAr=${encodeURIComponent('اسمنت')}`)).toEqual(['CEM-01']);
      expect(await sameName(`nameEn=${encodeURIComponent('Cement 50kg')}&excludeId=${item.id}`)).toEqual([]);
      expect(await sameName('')).toEqual([]);
    });

    it("never reads another company's items or categories", async () => {
      await createItem({ code: 'CEM-01' });
      const other = await makeTenant(app, ctx, 'codes-b');
      const theirs = await ctx.owner.category.create({ data: { companyId: other.companyId, nameEn: 'Cement' } });
      await ctx.owner.item.create({ data: { companyId: other.companyId, code: 'ZZ-1', nameEn: 'Sand', categoryId: theirs.id, unit: 'm3' } });
      expect(await sameName('nameEn=Sand')).toEqual([]);
      await get(`/catalog/items/code-suggestion?categoryId=${theirs.id}`).expect(404);
    });

    it("is the stores manager's, as adding an item is", async () => {
      const keeper = await userToken('STOREKEEPER');
      await get(`/catalog/items/code-suggestion?categoryId=${categoryId}`, keeper).expect(403);
      await get('/catalog/items/same-name?nameEn=Cement', keeper).expect(403);
    });
  });

  describe('categories', () => {
    it('creates a category with an Arabic name only and lists it', async () => {
      const res = await post('/catalog/categories', { nameAr: 'إسمنت' }).expect(201);
      expect(res.body).toMatchObject({ nameAr: 'إسمنت', nameEn: null });
      const list = await get('/catalog/categories').expect(200);
      expect(list.body.map((c: { id: string }) => c.id)).toContain(res.body.id);
    });

    it('rejects a category with neither name', async () => {
      await post('/catalog/categories', {}).expect(422);
    });

    it('rejects a duplicate English name with CATEGORY_NAME_TAKEN', async () => {
      const res = await post('/catalog/categories', { nameEn: 'Cement' }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.CATEGORY_NAME_TAKEN);
    });

    it('rejects a duplicate Arabic name with CATEGORY_NAME_TAKEN', async () => {
      await post('/catalog/categories', { nameAr: 'حديد' }).expect(201);
      const res = await post('/catalog/categories', { nameEn: 'Steel', nameAr: 'حديد' }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.CATEGORY_NAME_TAKEN);
    });

    it('does not collide Arabic-only categories with each other or with English-only ones', async () => {
      await post('/catalog/categories', { nameAr: 'حديد' }).expect(201);
      await post('/catalog/categories', { nameAr: 'رمل' }).expect(201);
      await post('/catalog/categories', { nameEn: 'Sand' }).expect(201);
    });

    it('renames a category, rejects a clash on rename, and audits the change', async () => {
      await post('/catalog/categories', { nameEn: 'Steel' }).expect(201);
      const res = await patch(`/catalog/categories/${categoryId}`, { nameEn: 'Cements' }).expect(200);
      expect(res.body.nameEn).toBe('Cements');
      const clash = await patch(`/catalog/categories/${categoryId}`, { nameEn: 'Steel' }).expect(409);
      expect(clash.body.code).toBe(ERROR_CODES.CATEGORY_NAME_TAKEN);
      const rows = await ctx.owner.auditLog.findMany({ where: { companyId, action: 'CATEGORY_UPDATED' } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ before: { nameEn: 'Cement' }, after: { nameEn: 'Cements' } });
    });

    it('returns a 422, not a 500, when a PATCH clears the last name of a category', async () => {
      const res = await patch(`/catalog/categories/${categoryId}`, { nameEn: '' }).expect(422);
      expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect((await ctx.owner.category.findUniqueOrThrow({ where: { id: categoryId } })).nameEn).toBe('Cement');
    });

    it('refuses category writes to a STOREKEEPER and to MANAGEMENT, but lets them read', async () => {
      const keeper = await userToken('STOREKEEPER');
      await post('/catalog/categories', { nameEn: 'X' }, keeper).expect(403);
      await post('/catalog/categories', { nameEn: 'X' }, founderToken).expect(403);
      await patch(`/catalog/categories/${categoryId}`, { nameEn: 'X' }, founderToken).expect(403);
      await get('/catalog/categories', keeper).expect(200);
    });
  });

  describe('items', () => {
    it('creates an item with an Arabic name only', async () => {
      const res = await post('/catalog/items', newItem({ nameEn: undefined, nameAr: 'إسمنت' })).expect(201);
      expect(res.body).toMatchObject({ code: 'CEM-01', nameAr: 'إسمنت', nameEn: null, active: true });
    });

    it('creates an item with an English name only', async () => {
      const res = await post('/catalog/items', newItem()).expect(201);
      expect(res.body).toMatchObject({ nameEn: 'Cement 50kg', nameAr: null });
    });

    it('each item answer parses strictly with the shared schemas (M15 Task 13, C8, D-129)', async () => {
      const full = newItem({ nameAr: 'إسمنت', minQty: '2.5', tracksExpiry: true, dimensions: '50kg', pcsPerBox: 4, m2PerBox: '1.25', imageUrl: 'https://example.com/c.png', notes: 'n' });
      const created = itemSchema.parse((await post('/catalog/items', full).expect(201)).body);
      expect(created).toMatchObject({ minQty: '2.5', m2PerBox: '1.25', version: 0 });
      const page = itemPageSchema.parse((await get('/catalog/items').expect(200)).body);
      expect(page.items.map((i) => i.id)).toEqual([created.id]);
      const detail = itemDetailSchema.parse((await get(`/catalog/items/${created.id}`).expect(200)).body);
      expect(detail.hasMovements).toBe(false);
      const updated = itemSchema.parse((await patch(`/catalog/items/${created.id}`, { unit: 'sack', version: created.version }).expect(200)).body);
      expect(updated.version).toBe(created.version + 1);
      // Strict: a key the API added would fail the parse, not pass silently.
      expect(itemSchema.safeParse({ ...updated, extra: 1 }).success).toBe(false);
    });

    it('rejects an item with neither name', async () => {
      const res = await post('/catalog/items', { code: 'X1', categoryId, unit: 'bag' }).expect(422);
      expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('normalises the code to upper case', async () => {
      const res = await post('/catalog/items', newItem({ code: ' cement-01 ' })).expect(201);
      expect(res.body.code).toBe('CEMENT-01');
    });

    it('rejects a duplicate code with ITEM_CODE_TAKEN', async () => {
      await createItem();
      const res = await post('/catalog/items', newItem()).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.ITEM_CODE_TAKEN);
    });

    it('rejects a code differing only in case as a duplicate', async () => {
      await createItem({ code: 'CEM-01' });
      const res = await post('/catalog/items', newItem({ code: 'cem-01' })).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.ITEM_CODE_TAKEN);
    });

    it('allows the same code in a different company', async () => {
      await createItem();
      const other = await makeTenant(app, ctx, 'other');
      const otherCategory = await ctx.owner.category.create({ data: { companyId: other.companyId, nameEn: 'Cement' } });
      const otherSm = await ctx.owner.user.create({
        data: {
          companyId: other.companyId,
          role: 'STORES_MANAGER',
          name: 'Other SM',
          email: 'other-sm@example.com',
          passwordHash: 'x',
          sessionVersion: 1,
          activeDeviceId: 'device-y',
        },
      });
      const t = forgeAccess(other.token, {
        sub: otherSm.id,
        role: 'STORES_MANAGER',
        hpid: null,
        sv: 1,
        did: 'device-y',
      });
      await post('/catalog/items', newItem({ categoryId: otherCategory.id }), t).expect(201);
    });

    it('refuses a category from another company, or one that does not exist, with NOT_FOUND', async () => {
      const other = await makeTenant(app, ctx, 'other');
      const foreign = await ctx.owner.category.create({ data: { companyId: other.companyId, nameEn: 'Foreign' } });
      const res = await post('/catalog/items', newItem({ categoryId: foreign.id })).expect(404);
      expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
      await post('/catalog/items', newItem({ categoryId: randomUUID() })).expect(404);
    });

    it('allows a code change before the first movement', async () => {
      const item = await createItem();
      const res = await patch(`/catalog/items/${item.id}`, { code: 'cem-02' }).expect(200);
      expect(res.body.code).toBe('CEM-02');
    });

    it('rejects a code change after the first movement with ITEM_CODE_IMMUTABLE', async () => {
      const item = await createItem();
      await addMovement(item.id);
      const res = await patch(`/catalog/items/${item.id}`, { code: 'CEM-02' }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.ITEM_CODE_IMMUTABLE);
      expect((await ctx.owner.item.findUniqueOrThrow({ where: { id: item.id } })).code).toBe('CEM-01');
    });

    it('accepts a PATCH that repeats the unchanged code after the first movement', async () => {
      const item = await createItem();
      await addMovement(item.id);
      const res = await patch(`/catalog/items/${item.id}`, { code: 'cem-01', unit: 'sack' }).expect(200);
      expect(res.body).toMatchObject({ code: 'CEM-01', unit: 'sack' });
    });

    it('reports a code change onto an existing code as ITEM_CODE_TAKEN', async () => {
      await createItem({ code: 'A-1' });
      const b = await createItem({ code: 'B-1' });
      const res = await patch(`/catalog/items/${b.id}`, { code: 'a-1' }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.ITEM_CODE_TAKEN);
    });

    it('deactivates an item that has movements', async () => {
      const item = await createItem();
      await addMovement(item.id);
      const res = await patch(`/catalog/items/${item.id}`, { active: false }).expect(200);
      expect(res.body.active).toBe(false);
      expect(await ctx.owner.item.count({ where: { id: item.id } })).toBe(1);
    });

    it('refuses to delete an item', async () => {
      const item = await createItem();
      await del(`/catalog/items/${item.id}`).expect(404);
      expect(await ctx.owner.item.count({ where: { id: item.id } })).toBe(1);
    });

    it('refuses catalog writes to a STOREKEEPER', async () => {
      const keeper = await userToken('STOREKEEPER');
      const item = await createItem();
      const res = await post('/catalog/items', newItem({ code: 'Z' }), keeper).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.FORBIDDEN);
      await patch(`/catalog/items/${item.id}`, { unit: 'x' }, keeper).expect(403);
    });

    it('refuses catalog writes to a MANAGEMENT user', async () => {
      // HANDOVER 4: "one person controls the codes". See the task report on the table/row tension.
      const item = await createItem();
      const res = await post('/catalog/items', newItem({ code: 'Z' }), founderToken).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.FORBIDDEN);
      await patch(`/catalog/items/${item.id}`, { unit: 'x' }, founderToken).expect(403);
      expect(await ctx.owner.item.count({ where: { companyId } })).toBe(1);
    });

    it('lets every role read the catalog', async () => {
      const item = await createItem();
      for (const role of ['STOREKEEPER', 'ACCOUNTANT', 'MANAGEMENT', 'STORES_MANAGER'] as const) {
        const t = await userToken(role);
        const res = await get(`/catalog/items/${item.id}`, t).expect(200);
        expect(res.body.id).toBe(item.id);
        await get('/catalog/items', t).expect(200);
      }
    });

    it('clears minQty when a PATCH sends null, keeps it when the field is absent, and audits the clear', async () => {
      const item = await createItem({ minQty: '5' });
      const kept = await patch(`/catalog/items/${item.id}`, { unit: 'sack' }).expect(200);
      expect(kept.body.minQty).toBe('5');
      const cleared = await patch(`/catalog/items/${item.id}`, { minQty: null }).expect(200);
      expect(cleared.body.minQty).toBeNull();
      expect((await ctx.owner.item.findUniqueOrThrow({ where: { id: item.id } })).minQty).toBeNull();
      const audit = await ctx.owner.auditLog.findFirstOrThrow({
        where: { companyId, entityId: item.id, action: 'ITEM_UPDATED' },
        orderBy: { at: 'desc' },
      });
      expect(audit.after).toEqual({ minQty: null });
    });

    it('takes the optional details, clears each with null, and refuses a picture link that is not http or https (D-237)', async () => {
      const details = { dimensions: '60 x 60', pcsPerBox: 4, m2PerBox: '1.44', imageUrl: 'https://example.com/a.png', notes: 'Matt' };
      const item = await createItem(details);
      expect((await get(`/catalog/items/${item.id}`).expect(200)).body).toMatchObject(details);
      const cleared = { dimensions: null, pcsPerBox: null, m2PerBox: null, imageUrl: null, notes: null };
      expect((await patch(`/catalog/items/${item.id}`, cleared).expect(200)).body).toMatchObject(cleared);
      // A blank text is nothing written, never an empty string.
      await patch(`/catalog/items/${item.id}`, { notes: 'x' }).expect(200);
      expect((await patch(`/catalog/items/${item.id}`, { notes: '  ' }).expect(200)).body.notes).toBeNull();
      for (const imageUrl of ['javascript:alert(1)', 'data:text/html,x', 'example.com/a.png']) {
        await patch(`/catalog/items/${item.id}`, { imageUrl }).expect(422);
      }
    });

    it('belowMin lists what the low-stock alert names, for the projects the caller reaches (D-237)', async () => {
      const mine = await ctx.owner.project.create({ data: { companyId, name: 'Low A' } });
      const theirs = await ctx.owner.project.create({ data: { companyId, name: 'Low B' } });
      const gone = await ctx.owner.project.create({ data: { companyId, name: 'Low C', status: 'ARCHIVED' } });
      const balance = (projectId: string, itemId: string, qty: string) =>
        ctx.owner.itemBalance.create({ data: { companyId, projectId, itemId, qty, avgCost: '1', value: qty } });
      const low = await createItem({ code: 'L-1', minQty: '10' });
      const elsewhere = await createItem({ code: 'L-2', minQty: '10' });
      const fine = await createItem({ code: 'L-3', minQty: '10' });
      const noMin = await createItem({ code: 'L-4' });
      const inactive = await createItem({ code: 'L-5', minQty: '10' });
      const archived = await createItem({ code: 'L-6', minQty: '10' });
      await balance(mine.id, low.id, '10');
      await balance(theirs.id, elsewhere.id, '3');
      await balance(mine.id, elsewhere.id, '30');
      await balance(mine.id, fine.id, '11');
      await balance(mine.id, noMin.id, '0');
      await balance(mine.id, inactive.id, '0');
      await balance(gone.id, archived.id, '0');
      await patch(`/catalog/items/${inactive.id}`, { active: false }).expect(200);
      const codes = async (query: string, t?: string) =>
        (await get(`/catalog/items?${query}`, t).expect(200)).body.items.map((i: { code: string }) => i.code);
      expect(await codes('belowMin=true')).toEqual(['L-1', 'L-2']);
      expect(await codes('belowMin=true&q=L-2')).toEqual(['L-2']);
      expect(await codes('belowMin=true&active=false')).toEqual([]);
      const named = (await get('/alerts').expect(200)).body.alerts.filter((a: { type: string }) => a.type === 'MIN_QTY');
      expect(named.map((a: { itemCode: string }) => a.itemCode).sort()).toEqual(['L-1', 'L-2']);
      // A storekeeper's own project only.
      expect(await codes('belowMin=true', await userToken('STOREKEEPER', mine.id))).toEqual(['L-1']);
      const other = await makeTenant(app, ctx, 'other');
      expect(await codes('belowMin=true', other.token)).toEqual([]);
      await get('/catalog/items?belowMin=1').expect(422);
    });

    it('reports on the item read whether it has movements, to every role that may read it', async () => {
      const item = await createItem();
      const keeper = await userToken('STOREKEEPER');
      expect((await get(`/catalog/items/${item.id}`, keeper).expect(200)).body.hasMovements).toBe(false);
      await addMovement(item.id);
      expect((await get(`/catalog/items/${item.id}`, keeper).expect(200)).body.hasMovements).toBe(true);
      // Per item: another item in the same company is unaffected.
      const other = await createItem({ code: 'OTHER-1' });
      expect((await get(`/catalog/items/${other.id}`).expect(200)).body.hasMovements).toBe(false);
    });

    it('does not leak an item to another company', async () => {
      const item = await createItem();
      const other = await makeTenant(app, ctx, 'other');
      await get(`/catalog/items/${item.id}`, other.token).expect(404);
      expect((await get('/catalog/items', other.token).expect(200)).body.items).toHaveLength(0);
    });

    it('finds an item by code fragment, English name or Arabic name', async () => {
      const cement = await createItem({ code: 'CEM-01', nameEn: 'Portland Cement', nameAr: 'إسمنت بورتلاند' });
      await createItem({ code: 'STL-09', nameEn: 'Rebar', nameAr: 'حديد تسليح' });
      const ids = async (q: string) =>
        (await get(`/catalog/items?q=${encodeURIComponent(q)}`).expect(200)).body.items.map(
          (i: { id: string }) => i.id,
        );
      expect(await ids('em-0')).toEqual([cement.id]);
      expect(await ids('portland')).toEqual([cement.id]);
      expect(await ids('بورتلاند')).toEqual([cement.id]);
      expect(await ids('nothing-like-this')).toEqual([]);
    });

    it('filters by category and by active, and returns both names', async () => {
      const other = (await post('/catalog/categories', { nameEn: 'Steel' }).expect(201)).body.id;
      await createItem({ code: 'A-1', nameAr: 'أ' });
      const b = await createItem({ code: 'B-1', categoryId: other });
      await patch(`/catalog/items/${b.id}`, { active: false }).expect(200);
      const byCat = (await get(`/catalog/items?categoryId=${other}`).expect(200)).body.items;
      expect(byCat.map((i: { code: string }) => i.code)).toEqual(['B-1']);
      const active = (await get('/catalog/items?active=true').expect(200)).body.items;
      expect(active.map((i: { code: string }) => i.code)).toEqual(['A-1']);
      expect(active[0]).toMatchObject({ nameEn: 'Cement 50kg', nameAr: 'أ' });
    });

    it('paginates by code with a cursor and no repeats', async () => {
      for (const code of ['C-3', 'C-1', 'C-5', 'C-2', 'C-4']) await createItem({ code });
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 5; i++) {
        const res: request.Response = await get(
          `/catalog/items?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        ).expect(200);
        seen.push(...res.body.items.map((x: { code: string }) => x.code));
        cursor = res.body.nextCursor;
        if (!cursor) break;
      }
      expect(seen).toEqual(['C-1', 'C-2', 'C-3', 'C-4', 'C-5']);
    });

    it('rejects a malformed cursor with a 422', async () => {
      await get('/catalog/items?cursor=garbage').expect(422);
    });

    it('refuses a cursor naming what the database cannot hold with 422, never a 500', async () => {
      const item = await createItem();
      for (const position of [['C-1', '-'.repeat(36)], ['C-1', 'a'.repeat(36)], ['C\u0000', item.id], ['C\ud800', item.id]]) {
        const cursor = Buffer.from(JSON.stringify(position)).toString('base64url');
        const res = await get(`/catalog/items?cursor=${cursor}`).expect(422);
        expect(res.body).toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED, details: { fields: [{ path: 'cursor' }] } });
      }
    });

    it('stores customFields without affecting any other field', async () => {
      const item = await createItem({ minQty: '5', unit: 'bag' });
      const before = await ctx.owner.item.findUniqueOrThrow({ where: { id: item.id } });
      const fields = { grade: '42.5N', qty: '99999', price: '1', active: 'false', code: 'HACK' };
      // Values are held to the company's definitions (D-035), so each key needs one. Names that collide with columns stay harmless.
      await ctx.owner.fieldDefinition.createMany({
        data: Object.keys(fields).map((key) => ({ companyId, entity: 'ITEM' as const, key, labelEn: key, type: 'TEXT' as const })),
      });
      const res = await patch(`/catalog/items/${item.id}`, { customFields: fields }).expect(200);
      expect(res.body.customFields).toEqual(fields);
      const after = await ctx.owner.item.findUniqueOrThrow({ where: { id: item.id } });
      const { customFields: _c, updatedAt: _u, ...restAfter } = after;
      const { customFields: _c0, updatedAt: _u0, ...restBefore } = before;
      // The save's own edit version moves on (D-128); no other column does.
      expect(restAfter).toEqual({ ...restBefore, version: restBefore.version + 1 });
    });

    it('treats LIKE metacharacters in a search term as literal text', async () => {
      const underscore = await createItem({ code: 'A_1', nameEn: 'Underscore' });
      await createItem({ code: 'A-1', nameEn: 'Hyphen' });
      await createItem({ code: 'AB1', nameEn: 'Plain' });
      const percent = await createItem({ code: 'P-1', nameEn: 'Paint 50% gloss' });
      await createItem({ code: 'P-2', nameEn: 'Paint 500 matt' });
      const slash = await createItem({ code: 'S-1', nameEn: 'Cut\\Fill' });
      const ids = async (q: string) =>
        (await get(`/catalog/items?q=${encodeURIComponent(q)}`).expect(200)).body.items.map(
          (i: { id: string }) => i.id,
        );
      expect(await ids('A_1')).toEqual([underscore.id]);
      expect(await ids('50%')).toEqual([percent.id]);
      expect(await ids('%')).toEqual([percent.id]);
      expect(await ids('t\\F')).toEqual([slash.id]);
    });

    it('a search for 50% or A_1 is literal', async () => {
      // The term is folded before it is escaped: NFKC turns a full-width ％ or ＿ into the real metacharacter, and
      // Eastern digits into Western ones, so the escaping has to see the folded term.
      const underscore = await createItem({ code: 'A_1', nameEn: 'Underscore' });
      await createItem({ code: 'A-1', nameEn: 'Hyphen' });
      await createItem({ code: 'AB1', nameEn: 'Plain' });
      const percent = await createItem({ code: 'P-1', nameEn: 'Paint 50% gloss' });
      await createItem({ code: 'P-2', nameEn: 'Paint 500 matt' });
      const ids = async (q: string) =>
        (await get(`/catalog/items?q=${encodeURIComponent(q)}`).expect(200)).body.items.map(
          (i: { id: string }) => i.id,
        );
      expect(await ids('50%')).toEqual([percent.id]);
      expect(await ids('５０％')).toEqual([percent.id]);
      expect(await ids('٥٠%')).toEqual([percent.id]);
      expect(await ids('A_1')).toEqual([underscore.id]);
      expect(await ids('a＿١')).toEqual([underscore.id]);
      expect(await ids('＿')).toEqual([underscore.id]);
    });

    it('catalog search ignores harakat and alef variants', async () => {
      const cement = await createItem({ code: 'CEM-01', nameEn: 'Cement', nameAr: 'إسمنت' });
      await createItem({ code: 'STL-09', nameEn: 'Rebar', nameAr: 'حديد تسليح' });
      const school = await createItem({ code: 'SCH-1', nameEn: 'School block', nameAr: 'مدرسة' });
      const ids = async (q: string) =>
        (await get(`/catalog/items?q=${encodeURIComponent(q)}`).expect(200)).body.items.map(
          (i: { id: string }) => i.id,
        );
      expect(await ids('اسمنت')).toEqual([cement.id]);
      expect(await ids('إِسْمَنْت')).toEqual([cement.id]);
      expect(await ids('أسمـــنت')).toEqual([cement.id]);
      expect(await ids('مدرسه')).toEqual([school.id]);
      expect(await ids('cem-٠١')).toEqual([cement.id]);
      // A term that folds to nothing finds nothing, as offline, rather than every item.
      expect(await ids('ـ')).toEqual([]);
    });

    it('raseed_search_fold matches the shared searchFold for every pair', async () => {
      // As the app role, which is who calls it in the search: this also proves the role may execute it.
      const appDb = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL });
      try {
        for (const [input, folded] of SEARCH_FOLD_PAIRS) {
          expect(searchFold(input)).toBe(folded);
          const [row] = await appDb.$queryRaw<{ f: string }[]>`SELECT raseed_search_fold(${input}) AS f`;
          expect({ input, sql: row!.f }).toEqual({ input, sql: folded });
        }
      } finally {
        await appDb.$disconnect();
      }
    });

    describe('across companies', () => {
      let foreign: { itemId: string; categoryId: string; token: string };

      beforeEach(async () => {
        const other = await makeTenant(app, ctx, 'other');
        const category = await ctx.owner.category.create({ data: { companyId: other.companyId, nameEn: 'Theirs' } });
        const item = await ctx.owner.item.create({
          data: { companyId: other.companyId, code: 'THEIRS-1', nameEn: 'Theirs', categoryId: category.id, unit: 'bag' },
        });
        foreign = { itemId: item.id, categoryId: category.id, token: other.token };
      });

      const untouched = async () =>
        expect(await ctx.owner.item.findUniqueOrThrow({ where: { id: foreign.itemId } })).toMatchObject({
          code: 'THEIRS-1',
          unit: 'bag',
          categoryId: foreign.categoryId,
        });

      it('cannot PATCH another company\'s item, with or without a code', async () => {
        // The code path takes its own lock first, which has its own NOT_FOUND branch.
        const plain = await patch(`/catalog/items/${foreign.itemId}`, { unit: 'x' }).expect(404);
        expect(plain.body.code).toBe(ERROR_CODES.NOT_FOUND);
        const withCode = await patch(`/catalog/items/${foreign.itemId}`, { code: 'HIJACK', unit: 'x' }).expect(404);
        expect(withCode.body.code).toBe(ERROR_CODES.NOT_FOUND);
        await untouched();
        expect(await ctx.owner.auditLog.count({ where: { action: 'ITEM_UPDATED' } })).toBe(0);
      });

      it('cannot PATCH another company\'s category', async () => {
        const res = await patch(`/catalog/categories/${foreign.categoryId}`, { nameEn: 'Hijacked' }).expect(404);
        expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
        expect((await ctx.owner.category.findUniqueOrThrow({ where: { id: foreign.categoryId } })).nameEn).toBe(
          'Theirs',
        );
      });

      it('does not list another company\'s categories or items', async () => {
        const categories = (await get('/catalog/categories').expect(200)).body as { id: string }[];
        expect(categories.map((c) => c.id)).not.toContain(foreign.categoryId);
        await createItem();
        const items = (await get('/catalog/items?q=THEIRS').expect(200)).body.items;
        expect(items).toHaveLength(0);
      });

      it('cannot move an own item into another company\'s category', async () => {
        const item = await createItem();
        const res = await patch(`/catalog/items/${item.id}`, { categoryId: foreign.categoryId }).expect(404);
        expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
        expect((await ctx.owner.item.findUniqueOrThrow({ where: { id: item.id } })).categoryId).toBe(categoryId);
      });
    });

    it('holds a code change behind a lock on the item, so a movement cannot slip in before it', async () => {
      const item = await createItem();
      const project = await ctx.owner.project.create({ data: { companyId, name: 'Lock site' } });
      const user = await ctx.owner.user.findFirstOrThrow({ where: { companyId } });
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let held!: () => void;
      const holding = new Promise<void>((resolve) => (held = resolve));

      // The holder takes the row lock first, as a movement being posted would.
      const holder = ctx.owner.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "items" WHERE "id" = ${item.id}::uuid FOR UPDATE`;
          held();
          await released;
          await tx.movement.create({
            data: {
              companyId, projectId: project.id, itemId: item.id, type: 'RECEIPT', direction: 'IN',
              qty: '1', unitPrice: '1', occurredAt: new Date(), createdById: user.id,
            },
          });
        },
        { timeout: 20_000 },
      );
      await holding;

      const pending = patch(`/catalog/items/${item.id}`, { code: 'CEM-02' }).then((r) => r);
      const start = Date.now();
      for (;;) {
        const rows = await ctx.owner.$queryRaw<{ n: bigint }[]>`
          SELECT count(*) AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
            AND query LIKE '%FROM "items"%FOR UPDATE%' AND query NOT LIKE '%pg_stat_activity%'`;
        if ((rows[0]?.n ?? 0n) > 0n) break;
        if (Date.now() - start > 5_000) {
          release();
          await Promise.allSettled([holder, pending]);
          throw new Error('the PATCH never parked on the item lock');
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      release();
      await holder;
      const res = await pending;
      expect(res.status).toBe(409);
      expect(res.body.code).toBe(ERROR_CODES.ITEM_CODE_IMMUTABLE);
      expect((await ctx.owner.item.findUniqueOrThrow({ where: { id: item.id } })).code).toBe('CEM-01');
    });

    it('returns a 422 with a translated code, not a 500, when a PATCH clears the last name', async () => {
      const item = await createItem(); // English name only
      const res = await patch(`/catalog/items/${item.id}`, { nameEn: '' }).expect(422);
      expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect((await ctx.owner.item.findUniqueOrThrow({ where: { id: item.id } })).nameEn).toBe('Cement 50kg');
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'ITEM_UPDATED' } })).toBe(0);
    });

    it('lets a PATCH clear one name while another remains', async () => {
      const item = await createItem({ nameAr: 'إسمنت' });
      const res = await patch(`/catalog/items/${item.id}`, { nameEn: '   ' }).expect(200);
      expect(res.body.nameEn).toBeNull();
      expect(res.body.nameAr).toBe('إسمنت');
      await patch(`/catalog/items/${item.id}`, { nameAr: '' }).expect(422);
    });

    it('audits item creation and every field change', async () => {
      const item = await createItem();
      await patch(`/catalog/items/${item.id}`, { unit: 'sack', minQty: '4', nameAr: 'إسمنت' }).expect(200);
      await patch(`/catalog/items/${item.id}`, { unit: 'sack' }).expect(200); // no-op: no audit row
      await patch(`/catalog/items/${item.id}`, { active: false }).expect(200);
      const rows = await ctx.owner.auditLog.findMany({
        where: { companyId, entity: 'Item', entityId: item.id },
        orderBy: { at: 'asc' },
      });
      expect(rows.map((r) => r.action)).toEqual(['ITEM_CREATED', 'ITEM_UPDATED', 'ITEM_UPDATED']);
      expect(rows[0]!.after).toMatchObject({ code: 'CEM-01', unit: 'bag' });
      expect(rows[1]).toMatchObject({
        before: { unit: 'bag', minQty: null, nameAr: null },
        after: { unit: 'sack', minQty: '4', nameAr: 'إسمنت' },
      });
      expect(rows[2]).toMatchObject({ before: { active: true }, after: { active: false } });
    });

    it('audits a code change', async () => {
      const item = await createItem();
      await patch(`/catalog/items/${item.id}`, { code: 'NEW-1' }).expect(200);
      const row = await ctx.owner.auditLog.findFirstOrThrow({ where: { companyId, action: 'ITEM_UPDATED' } });
      expect(row).toMatchObject({ before: { code: 'CEM-01' }, after: { code: 'NEW-1' } });
    });
  });

  describe('stale saves (O8, D-128)', () => {
    const audits = (action: string) => ctx.owner.auditLog.count({ where: { companyId, action } });

    describe('items', () => {
      it('two saves from the same version: 200 then 409 STALE_WRITE with the current row', async () => {
        const item = await createItem();
        const loaded = (await get(`/catalog/items/${item.id}`).expect(200)).body;
        expect(loaded.version).toBe(0);
        const first = await patch(`/catalog/items/${item.id}`, { unit: 'sack', version: loaded.version }).expect(200);
        expect(first.body).toMatchObject({ unit: 'sack', version: 1 });

        // The second save changes another field, so only the version condition can refuse it.
        const second = await patch(`/catalog/items/${item.id}`, { notes: 'from the old copy', version: loaded.version }).expect(409);
        expect(second.body).toMatchObject({
          code: ERROR_CODES.STALE_WRITE,
          details: { current: { id: item.id, code: 'CEM-01', unit: 'sack', notes: null, version: 1 } },
        });
        expect(await ctx.owner.item.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ unit: 'sack', notes: null, version: 1 });
        expect(await audits('ITEM_UPDATED')).toBe(1);

        // Reloaded, the same change saves.
        await patch(`/catalog/items/${item.id}`, { notes: 'from the old copy', version: 1 }).expect(200);
        expect(await ctx.owner.item.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ notes: 'from the old copy', version: 2 });
      });

      it('a stale save that changes nothing is refused too, and writes nothing', async () => {
        const item = await createItem();
        await patch(`/catalog/items/${item.id}`, { unit: 'sack' }).expect(200);
        const before = await ctx.owner.item.findUniqueOrThrow({ where: { id: item.id } });
        const res = await patch(`/catalog/items/${item.id}`, { unit: 'sack', version: 0 }).expect(409);
        expect(res.body).toMatchObject({ code: ERROR_CODES.STALE_WRITE, details: { current: { unit: 'sack', version: 1 } } });
        // A current one that changes nothing is a 200 with no write (no bump, no audit).
        const same = await patch(`/catalog/items/${item.id}`, { unit: 'sack', version: 1 }).expect(200);
        expect(same.body.version).toBe(1);
        expect(await ctx.owner.item.findUniqueOrThrow({ where: { id: item.id } })).toEqual(before);
      });

      it('a save without version still succeeds (old client) and bumps the version', async () => {
        const item = await createItem();
        const res = await patch(`/catalog/items/${item.id}`, { unit: 'sack' }).expect(200);
        expect(res.body.version).toBe(1);
        await patch(`/catalog/items/${item.id}`, { code: 'CEM-02' }).expect(200);
        expect(await ctx.owner.item.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ unit: 'sack', code: 'CEM-02', version: 2 });
        // What the next save starts from: the item itself. The list does not carry it (D-210).
        expect((await get(`/catalog/items/${item.id}`).expect(200)).body).toMatchObject({ id: item.id, version: 2 });
      });

      it('another company\'s item or category is NOT_FOUND, never STALE_WRITE', async () => {
        const other = await makeTenant(app, ctx, 'stale-other');
        const theirs = await ctx.owner.category.create({ data: { companyId: other.companyId, nameEn: 'Theirs' } });
        const item = await ctx.owner.item.create({
          data: { companyId: other.companyId, code: 'THEIRS-1', nameEn: 'Theirs', categoryId: theirs.id, unit: 'bag' },
        });
        for (const version of [0, 5]) {
          const res = await patch(`/catalog/items/${item.id}`, { unit: 'sack', version }).expect(404);
          expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
          const cat = await patch(`/catalog/categories/${theirs.id}`, { nameEn: 'Mine', version }).expect(404);
          expect(cat.body.code).toBe(ERROR_CODES.NOT_FOUND);
        }
        expect(await ctx.owner.item.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ unit: 'bag', version: 0 });
      });
    });

    describe('categories', () => {
      it('two saves from the same version: 200 then 409 STALE_WRITE with the current row', async () => {
        const loaded = (await get('/catalog/categories').expect(200)).body.find((c: { id: string }) => c.id === categoryId);
        expect(loaded.version).toBe(0);
        const first = await patch(`/catalog/categories/${categoryId}`, { nameEn: 'Cement bags', version: loaded.version }).expect(200);
        expect(first.body).toMatchObject({ nameEn: 'Cement bags', version: 1 });

        const second = await patch(`/catalog/categories/${categoryId}`, { nameAr: 'إسمنت', version: loaded.version }).expect(409);
        expect(second.body).toMatchObject({
          code: ERROR_CODES.STALE_WRITE,
          details: { current: { id: categoryId, nameEn: 'Cement bags', nameAr: null, version: 1 } },
        });
        expect(await ctx.owner.category.findUniqueOrThrow({ where: { id: categoryId } })).toMatchObject({ nameAr: null, version: 1 });
        expect(await audits('CATEGORY_UPDATED')).toBe(1);
      });

      it('a save without version still succeeds (old client) and bumps the version', async () => {
        const res = await patch(`/catalog/categories/${categoryId}`, { nameEn: 'Cement bags' }).expect(200);
        expect(res.body.version).toBe(1);
        await patch(`/catalog/categories/${categoryId}`, { nameAr: 'إسمنت' }).expect(200);
        expect(await ctx.owner.category.findUniqueOrThrow({ where: { id: categoryId } })).toMatchObject({ version: 2 });
      });
    });
  });
});
