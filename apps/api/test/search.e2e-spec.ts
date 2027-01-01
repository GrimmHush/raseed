import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { apiErrorSchema, ERROR_CODES, globalSearchResponseSchema, type GlobalSearchResponse, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;

/** GET /search (M23-b): items by code or name, transfers and movements by the start of a document number or by a note's reference (D-244). */
describe('global search', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectA: string;
  let projectB: string;
  let founder: { id: string; token: string };
  let sm: { id: string; token: string };
  let sk: { id: string; token: string };
  let acc: { id: string; token: string };
  let cat: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t: string) => http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const get = (path: string, t: string) => http().get(path).set('authorization', `Bearer ${t}`);
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

  /** The answer for `q`, through the shared response schema (strict: a key added or dropped fails here). */
  const search = async (q: string, token = sm.token): Promise<GlobalSearchResponse> =>
    globalSearchResponseSchema.parse((await get(`/search?q=${encodeURIComponent(q)}`, token).expect(200)).body);
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

  /** As `userIn` of dashboard.e2e-spec.ts, for any company: a user made through the admin client, with a token forged from that company's own. */
  async function userIn(company: string, homeProjectId: string | null, foundersToken: string, role: RoleValue) {
    const user = await ctx.owner.user.create({
      data: {
        companyId: company,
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
    return { id: user.id, token: forgeAccess(foundersToken, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: 'device-x' }) };
  }

  const newItem = async (code: string, nameEn: string | null, nameAr: string | null, token = sm.token, categoryId = cat) =>
    (await post('/catalog/items', { code, ...(nameEn ? { nameEn } : {}), ...(nameAr ? { nameAr } : {}), unit: 'pcs', categoryId }, token).expect(201)).body
      .id as string;
  const receipt = async (
    itemId: string,
    docNo: string | undefined,
    occurredAt = ago(HOUR),
    projectId = projectA,
    token = sm.token,
    qty = '10',
  ): Promise<{ id: string; occurredAt: string }> =>
    (await post('/movements/receipt', { projectId, itemId, qty, unitPrice: '5', ...(docNo ? { docNo } : {}), occurredAt }, token).expect(201)).body;
  const dispatch = async (itemId: string, docNo: string | undefined, occurredAt = ago(HOUR), from = projectA, to = projectB, token = sm.token) =>
    (await post('/transfers', { fromProjectId: from, toProjectId: to, occurredAt, ...(docNo ? { docNo } : {}), lines: [{ itemId, qty: '1' }] }, token).expect(201)).body;

  beforeEach(async () => {
    await resetDb(ctx);
    const email = 'founder@example.com';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Company', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    companyId = signup.body.company.id;
    const login = await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: 'device-founder' }).expect(200);
    founder = { id: signup.body.user.id, token: login.body.accessToken };
    projectA = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;
    projectB = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
    sm = await userIn(companyId, projectA, founder.token, 'STORES_MANAGER');
    sk = await userIn(companyId, projectA, founder.token, 'STOREKEEPER');
    acc = await userIn(companyId, projectA, founder.token, 'ACCOUNTANT');
    cat = (await post('/catalog/categories', { nameEn: 'General', nameAr: 'عام' }, sm.token).expect(201)).body.id;
    // The day cases below name this zone; set it, rather than rely on the signup default.
    await ctx.owner.company.update({ where: { id: companyId }, data: { timezone: 'Africa/Nairobi' } });
  });

  describe('items', () => {
    it('finds an item by a code fragment, an English name and an Arabic name, folded', async () => {
      // Stored with a hamza (أ) and with tatweel (ــ); the terms are typed without them (the fold of D-099 removes both).
      const cement = await newItem('CEM-01', 'Portland cement', 'أسمنت');
      const steel = await newItem('STL-01', 'Steel bar', 'حديــد');
      await newItem('SND-01', 'Sand', 'رمل'); // matches none of the terms below

      expect(ids((await search('em-0')).items)).toEqual([cement]); // a fragment from the middle of the code
      expect(ids((await search('PORTLAND')).items)).toEqual([cement]); // English name, any case
      expect(ids((await search('اسمنت')).items)).toEqual([cement]); // no hamza typed, hamza stored
      expect(ids((await search('حديد')).items)).toEqual([steel]); // no tatweel typed, tatweel stored
      const row = (await search('اسمنت')).items[0]!;
      expect(row).toEqual({ id: cement, code: 'CEM-01', nameEn: 'Portland cement', nameAr: 'أسمنت', active: true });
    });

    it('puts a code-prefix match before a name match', async () => {
      // A-9 sorts before CEM-1 by code, so only the prefix-first ordering can put CEM-1 ahead of it.
      const byName = await newItem('A-9', 'Cement board', null);
      const byCode = await newItem('CEM-1', 'Plain', null);
      expect(ids((await search('cem')).items)).toEqual([byCode, byName]);
    });

    it('includes an inactive item and marks it', async () => {
      const live = await newItem('LIVE-1', 'Lamp live', null);
      const gone = await newItem('LAMP-2', 'Lamp retired', null);
      await ctx.owner.item.update({ where: { id: gone }, data: { active: false } });
      const { items } = await search('lamp');
      expect(items.map((i) => [i.id, i.active])).toEqual([
        [gone, false], // code prefix first
        [live, true],
      ]);
    });

    it('an underscore matches only itself', async () => {
      const under = await newItem('A_1', null, 'قطعة');
      await newItem('AB1', null, 'قطعة'); // `A_1` unescaped would match this too
      expect(ids((await search('A_1')).items)).toEqual([under]);
      // document numbers: D_1 and DX1
      const item = await newItem('STK-1', 'Stock', null);
      const d1 = await receipt(item, 'D_1');
      await receipt(item, 'DX1'); // `d_%` unescaped would match this too
      expect(ids((await search('d_')).movements)).toEqual([d1.id]);
    });

    it('a term that folds to nothing finds no items', async () => {
      await newItem('CEM-01', 'Cement', 'أسمنت'); // a bug that treats an empty fold as "everything" would return this
      const body = await search('ــ'); // two tatweels: long enough for the schema, nothing after the fold
      expect(body.items).toEqual([]);
    });
  });

  describe('documents', () => {
    it('finds a transfer by a prefix of its document number, in any case, with both projects and the dispatch day', async () => {
      const item = await newItem('CEM-01', 'Cement', null);
      await receipt(item, undefined, '2026-03-09T08:00:00.000Z');
      // 21:30 UTC on the 10th is already the 11th in Nairobi.
      const transfer = await dispatch(item, 'TR-0042', '2026-03-10T21:30:00.000Z');

      for (const q of ['tr-00', 'TR-00', ' tr-00 ', 'TR-0042']) {
        const body = await search(q);
        expect(body.transfers).toEqual([
          { id: transfer.id, docNo: 'TR-0042', reference: null, status: 'DISPATCHED', fromProjectName: 'Site A', toProjectName: 'Site B', day: '2026-03-11' },
        ]);
      }
    });

    it('does not match the middle of a document number', async () => {
      const item = await newItem('CEM-01', 'Cement', null);
      await receipt(item, 'GRN-0042');
      await dispatch(item, 'TR-0042');
      // positive control: the same documents are found from their start
      expect((await search('tr-0042')).transfers).toHaveLength(1);
      expect((await search('grn-0042')).movements).toHaveLength(1);
      const middle = await search('0042');
      expect(middle.transfers).toEqual([]);
      expect(middle.movements).toEqual([]);
    });

    it('finds a receipt by its document number, with its item, project and day', async () => {
      const item = await newItem('CEM-01', 'Cement', 'أسمنت');
      const rec = await receipt(item, 'GRN-7', '2026-03-10T08:00:00.000Z', projectB);
      expect((await search('grn-7')).movements).toEqual([
        {
          id: rec.id,
          docNo: 'GRN-7',
          reference: null,
          voided: false,
          type: 'RECEIPT',
          itemId: item,
          itemCode: 'CEM-01',
          itemNameEn: 'Cement',
          itemNameAr: 'أسمنت',
          projectId: projectB,
          projectName: 'Site B',
          day: '2026-03-10',
        },
      ]);
    });

    it("a movement's day is the company's day", async () => {
      const item = await newItem('CEM-01', 'Cement', null);
      await receipt(item, 'DAY-1', '2026-03-10T21:30:00.000Z'); // 00:30 on the 11th in Africa/Nairobi
      expect((await search('day-1')).movements.map((m) => m.day)).toEqual(['2026-03-11']);
    });

    it("leaves out a voided receipt, its VOID row and a transfer's own movements", async () => {
      const item = await newItem('CEM-01', 'Cement', null);
      const first = await receipt(item, 'LV-1', '2026-03-09T08:00:00.000Z');
      const fixed = (
        await post(
          `/movements/${first.id}/correct`,
          { reason: 'wrong quantity', replacement: { projectId: projectA, itemId: item, qty: '12', unitPrice: '5', docNo: 'LV-1', occurredAt: first.occurredAt } },
          sm.token,
        ).expect(201)
      ).body as { void: { id: string }; replacement: { id: string } };
      // The VOID row carries no document number of its own; give it the same one, so only the type test can leave it out.
      await ctx.owner.movement.update({ where: { id: fixed.void.id }, data: { docNo: 'LV-1' } });
      const transfer = await dispatch(item, 'LV-T1', '2026-03-10T08:00:00.000Z');
      // Preconditions: each row the search must leave out exists and would match by document number alone.
      const matching = await ctx.owner.movement.findMany({ where: { companyId, docNo: { startsWith: 'LV-' } }, select: { id: true, type: true, voided: true, transferLineId: true } });
      expect(matching.map((m) => m.type).sort()).toEqual(['RECEIPT', 'RECEIPT', 'TRANSFER_OUT', 'VOID']);
      expect(matching.find((m) => m.id === first.id)!.voided).toBe(true);
      expect(matching.find((m) => m.type === 'TRANSFER_OUT')!.transferLineId).not.toBeNull();

      const body = await search('lv-');
      expect(ids(body.movements)).toEqual([fixed.replacement.id]); // only the replacement receipt
      expect(ids(body.transfers)).toEqual([transfer.id]);
    });

    it('returns at most five a group, newest first', async () => {
      const item = await newItem('CEM-01', 'Cement', null);
      const made: Record<number, string> = {};
      // Created out of order, so the answer cannot be creation order or document-number order by accident.
      for (const n of [4, 7, 1, 6, 2, 5, 3]) made[n] = (await receipt(item, `MX-${n}`, ago(n * HOUR), projectA, sm.token, '1')).id;
      // occurredAt is n hours ago, so MX-1 is the newest.
      expect(ids((await search('mx-')).movements)).toEqual([made[1], made[2], made[3], made[4], made[5]]);
    });
  });

  describe('the reference of a printed note (D-244)', () => {
    const several = async (itemIds: string[], qty = '10'): Promise<{ id: string; movements: { id: string }[] }> =>
      (await post('/movements/receipts', { projectId: projectA, occurredAt: ago(HOUR), lines: itemIds.map((itemId) => ({ itemId, qty, unitPrice: '5' })) }, sm.token).expect(201)).body;
    const ref = (id: string) => id.slice(0, 8).toUpperCase();

    it('finds a receipt, an issue and a transfer that carry no document number, in either case', async () => {
      const item = await newItem('CEM-01', 'Cement', null);
      const rec = await receipt(item, undefined);
      const issue = (await post('/movements/issue', { projectId: projectA, itemId: item, qty: '1', occurredAt: ago(HOUR) }, sm.token).expect(201)).body as { id: string };
      const sent = await dispatch(item, undefined);
      for (const [id, type] of [[rec.id, 'RECEIPT'], [issue.id, 'ISSUE']] as const) {
        for (const q of [ref(id), ref(id).toLowerCase(), ` ${ref(id)} `]) {
          const { movements } = await search(q);
          expect(movements).toHaveLength(1);
          expect(movements[0]).toMatchObject({ id, type, docNo: null, reference: ref(id), voided: false, itemId: item, projectId: projectA });
        }
      }
      const found = (await search(ref(sent.id))).transfers;
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ id: sent.id, docNo: null, reference: ref(sent.id), fromProjectName: 'Site A', toProjectName: 'Site B' });
      // Exactly eight characters: seven, or the id itself, are an ordinary term.
      expect((await search(ref(rec.id).slice(0, 7))).movements).toEqual([]);
      expect((await search(rec.id)).movements).toEqual([]);
    });

    it('finds the lines of an entry of several items by the one reference of its note, five at most, a corrected line once', async () => {
      const list: string[] = [];
      for (const n of [1, 2, 3]) list.push(await newItem(`MAT-${n}`, `Material ${n}`, null));
      const doc = await several(list);
      expect((await search(ref(doc.id))).movements.map((m) => [m.id, m.reference])).toEqual(doc.movements.map((m) => [m.id, ref(doc.id)]));

      const first = doc.movements[0]!.id;
      await post(`/movements/${first}/correct`, { reason: 'Counted again', replacement: { projectId: projectA, itemId: list[0], qty: '9', unitPrice: '5', occurredAt: ago(HOUR) } }, sm.token).expect(201);
      const replacement = await ctx.owner.movement.findFirstOrThrow({ where: { companyId, replacesMovementId: first } });
      const after = (await search(ref(doc.id))).movements;
      expect(new Set(ids(after))).toEqual(new Set([replacement.id, doc.movements[1]!.id, doc.movements[2]!.id]));
      expect(after.every((m) => !m.voided)).toBe(true);

      for (const n of [4, 5, 6]) list.push(await newItem(`MAT-${n}`, `Material ${n}`, null));
      const long = await several(list, '1');
      expect(ids((await search(ref(long.id))).movements)).toEqual(long.movements.slice(0, 5).map((m) => m.id));
    });

    it('still finds a receipt by the reference on its first paper after it was corrected, marked as voided', async () => {
      const item = await newItem('CEM-01', 'Cement', null);
      const rec = await receipt(item, undefined);
      await post(`/movements/${rec.id}/correct`, { reason: 'Counted again', replacement: { projectId: projectA, itemId: item, qty: '9', unitPrice: '5', occurredAt: rec.occurredAt } }, sm.token).expect(201);
      expect((await search(ref(rec.id))).movements).toMatchObject([{ id: rec.id, voided: true, reference: ref(rec.id) }]);
      const replacement = await ctx.owner.movement.findFirstOrThrow({ where: { companyId, replacesMovementId: rec.id } });
      expect((await search(ref(replacement.id))).movements).toMatchObject([{ id: replacement.id, voided: false }]);
      // The VOID row has no note, so its id is no reference.
      const reversal = await ctx.owner.movement.findFirstOrThrow({ where: { companyId, voidsMovementId: rec.id } });
      expect((await search(ref(reversal.id))).movements).toEqual([]);
    });

    it('a term of eight such characters still finds the ordinary results too, and the same row once', async () => {
      const stocked = await newItem('CEM-01', 'Cement', null);
      const byReference = await receipt(stocked, undefined, ago(3 * HOUR));
      const term = ref(byReference.id);
      const item = await newItem(`${term}-A`, 'Item of that code', null);
      const byNumber = await receipt(item, `${term}/1`);
      const sentByNumber = await dispatch(stocked, `${term}-T`);
      const body = await search(term);
      expect(ids(body.items)).toEqual([item]);
      expect(body.transfers.map((t) => [t.id, t.reference])).toEqual([[sentByNumber.id, null]]);
      expect(body.movements.map((m) => [m.id, m.reference])).toEqual([[byReference.id, term], [byNumber.id, null]]);
      // Its own document number begins with its own reference: both ways find it, and it is listed once.
      await ctx.owner.movement.update({ where: { id: byReference.id }, data: { docNo: `${term}/2` } });
      expect((await search(term)).movements.map((m) => [m.id, m.docNo])).toEqual([[byReference.id, `${term}/2`], [byNumber.id, `${term}/1`]]);
    });

    it("keeps to the caller's company, and to the roles that may search", async () => {
      const other = await makeTenant(app, ctx, 'other');
      const bSm = await userIn(other.companyId, other.projectId, other.token, 'STORES_MANAGER');
      const bProject2 = (await ctx.owner.project.create({ data: { companyId: other.companyId, name: 'Site B2' } })).id;
      const bCat = (await post('/catalog/categories', { nameEn: 'General' }, bSm.token).expect(201)).body.id as string;
      const bItem = await newItem('ZQ-B1', 'Zephyr B', null, bSm.token, bCat);
      const bReceipt = await receipt(bItem, undefined, ago(2 * HOUR), other.projectId, bSm.token);
      const bTransfer = await dispatch(bItem, undefined, ago(HOUR), other.projectId, bProject2, bSm.token);
      const bItem2 = await newItem('ZQ-B2', 'Zephyr B2', null, bSm.token, bCat);
      const bDoc = (
        await post('/movements/receipts', { projectId: other.projectId, occurredAt: ago(HOUR), lines: [bItem, bItem2].map((itemId) => ({ itemId, qty: '1' })) }, bSm.token).expect(201)
      ).body as { id: string };
      for (const id of [bReceipt.id, bTransfer.id, bDoc.id]) {
        expect(await search(ref(id))).toEqual({ items: [], transfers: [], movements: [] });
        const theirs = await search(ref(id), bSm.token);
        expect(theirs.movements.length + theirs.transfers.length).toBeGreaterThan(0);
      }
      // Two references that read the same in two companies: each finds its own.
      const aItem = await newItem('ZQ-A1', 'Zephyr A', null);
      const aDoc = await several([aItem, await newItem('ZQ-A2', 'Zephyr A2', null)]);
      await ctx.owner.movement.updateMany({ where: { documentId: aDoc.id }, data: { documentId: `${bDoc.id.slice(0, 8)}-0000-4000-8000-000000000001` } });
      expect(new Set((await search(ref(bDoc.id))).movements.map((m) => m.itemCode))).toEqual(new Set(['ZQ-A1', 'ZQ-A2']));
      expect(new Set((await search(ref(bDoc.id), bSm.token)).movements.map((m) => m.itemCode))).toEqual(new Set(['ZQ-B1', 'ZQ-B2']));

      // A storekeeper, of this project or of another, and an accountant have no search, by reference either.
      const skB = await userIn(companyId, projectB, founder.token, 'STOREKEEPER');
      for (const who of [sk, skB, acc]) await get(`/search?q=${ref(bDoc.id)}`, who.token).expect(403);
    });
  });

  describe('other companies', () => {
    it("finds nothing of another company's", async () => {
      // Company B holds an item, a receipt and a transfer that all start with the term A will search.
      const other = await makeTenant(app, ctx, 'other');
      const bSm = await userIn(other.companyId, other.projectId, other.token, 'STORES_MANAGER');
      const bProject2 = (await ctx.owner.project.create({ data: { companyId: other.companyId, name: 'Site B2' } })).id;
      const bCat = (await post('/catalog/categories', { nameEn: 'General' }, bSm.token).expect(201)).body.id as string;
      const bItem = await newItem('ZQ-B1', 'Zephyr B', null, bSm.token, bCat);
      const bReceipt = await receipt(bItem, 'ZQ-RB', ago(2 * HOUR), other.projectId, bSm.token);
      const bTransfer = await dispatch(bItem, 'ZQ-TB', ago(HOUR), other.projectId, bProject2, bSm.token);

      // Company A holds its own decoys, so an empty answer cannot pass.
      const aItem = await newItem('ZQ-A1', 'Zephyr A', null);
      const aReceipt = await receipt(aItem, 'ZQ-RA');
      await receipt(aItem, undefined, ago(3 * HOUR)); // stock for the transfer
      const aTransfer = await dispatch(aItem, 'ZQ-TA');

      for (const q of ['zq-', 'zephyr']) {
        const a = await search(q);
        expect(ids(a.items)).toEqual([aItem]);
        if (q === 'zq-') {
          expect(ids(a.movements)).toEqual([aReceipt.id]);
          expect(ids(a.transfers)).toEqual([aTransfer.id]);
        }
        expect(JSON.stringify(a)).not.toContain(bItem);
        expect(JSON.stringify(a)).not.toContain(bReceipt.id);
        expect(JSON.stringify(a)).not.toContain(bTransfer.id);
        expect(JSON.stringify(a)).not.toContain('Site B2');
      }
      // The same term in B's own hands finds B's rows: the term did match them, so A's answer above is isolation, not emptiness.
      const b = await search('zq-', bSm.token);
      expect(ids(b.items)).toEqual([bItem]);
      expect(ids(b.movements)).toEqual([bReceipt.id]);
      expect(ids(b.transfers)).toEqual([bTransfer.id]);
    });
  });

  describe('the query and the roles', () => {
    it('refuses a short, missing or over-long q', async () => {
      const cases: [string, string][] = [
        ['/search?q=a', 'too_small'],
        ['/search', 'invalid_type'],
        ['/search?q=', 'too_small'],
        [`/search?q=${'a'.repeat(101)}`, 'too_big'],
        ['/search?q=%20a%20', 'too_small'], // trimmed before it is counted
      ];
      for (const [path, code] of cases) {
        const res = await get(path, sm.token).expect(422);
        const body = apiErrorSchema.parse(res.body);
        expect(body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
        expect(body.details).toEqual({ fields: [{ path: 'q', code }] });
      }
      // The limits are inclusive: two and one hundred characters are fine.
      await get(`/search?q=${'a'.repeat(100)}`, sm.token).expect(200);
      await get('/search?q=ab', sm.token).expect(200);
    });

    it('refuses ACCOUNTANT and STOREKEEPER, and admits MANAGEMENT and STORES_MANAGER', async () => {
      for (const who of [sk, acc]) {
        const res = await get('/search?q=cem', who.token).expect(403);
        apiErrorSchema.parse(res.body);
      }
      for (const who of [sm, founder]) {
        globalSearchResponseSchema.parse((await get('/search?q=cem', who.token).expect(200)).body);
      }
      apiErrorSchema.parse((await http().get('/search?q=cem').expect(401)).body);
    });
  });
});
