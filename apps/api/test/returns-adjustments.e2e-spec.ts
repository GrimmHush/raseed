import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;

/** Returns from site, returns to supplier and adjustments (HANDOVER section 7.2), through HTTP. */
describe('returns and adjustments', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectId: string;
  let otherProjectId: string;
  let itemId: string;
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
  const post = (path: string, body: object, t = smToken) =>
    http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const get = (path: string, t = smToken) => http().get(path).set('authorization', `Bearer ${t}`);

  async function userToken(role: RoleValue, homeProjectId: string | null): Promise<string> {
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

  const ago = (ms = 0) => new Date(Date.now() - ms).toISOString();

  const receipt = (body: Record<string, unknown> = {}, t = smToken) =>
    post('/movements/receipt', { projectId, itemId, qty: '1', occurredAt: ago(10 * HOUR), ...body }, t);
  const issue = (body: Record<string, unknown> = {}, t = smToken) =>
    post('/movements/issue', { projectId, itemId, qty: '1', occurredAt: ago(5 * HOUR), ...body }, t);
  const returnSite = (body: Record<string, unknown> = {}, t = skToken) =>
    post(
      '/movements/return-from-site',
      { projectId, itemId, qty: '1', occurredAt: ago(HOUR), returnReason: 'EXCESS', ...body },
      t,
    );
  const returnSupplier = (body: Record<string, unknown> = {}, t = skToken) =>
    post(
      '/movements/return-to-supplier',
      { projectId, itemId, qty: '1', occurredAt: ago(HOUR), returnReason: 'DAMAGED', ...body },
      t,
    );
  const adjust = (body: Record<string, unknown> = {}, t = smToken) =>
    post(
      '/movements/adjustment',
      { projectId, itemId, qty: '1', occurredAt: ago(HOUR), direction: 'IN', reason: 'stock count', ...body },
      t,
    );

  const balanceOf = () =>
    ctx.owner.itemBalance.findUniqueOrThrow({ where: { projectId_itemId: { projectId, itemId } } });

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
    smToken = await userToken('STORES_MANAGER', projectId);
    skToken = await userToken('STOREKEEPER', projectId);
    accToken = await userToken('ACCOUNTANT', projectId);

    const categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }).expect(201)).body.id;
    itemId = (
      await post('/catalog/items', { code: 'CEM-01', nameEn: 'Cement 50kg', categoryId, unit: 'bag' }).expect(201)
    ).body.id;
  });

  describe('return from site', () => {
    it("a storekeeper returns 10 of an issue of 60 and the return is valued at the issue's cost", async () => {
      await receipt({ qty: '100', unitPrice: '800' }).expect(201);
      const iss = (await issue({ qty: '60' }).expect(201)).body;
      // Replay moves the average after the issue; the return must still come back at 800.
      await receipt({ qty: '40', unitPrice: '1000', occurredAt: ago(4 * HOUR) }).expect(201);

      const res = await returnSite({ qty: '10', sourceMovementId: iss.id, returnNote: 'unused' }).expect(201);
      expect(res.body).toMatchObject({
        type: 'RETURN_FROM_SITE',
        direction: 'IN',
        sourceMovementId: iss.id,
        returnReason: 'EXCESS',
        returnNote: 'unused',
        reason: null,
        unitCost: '800',
        totalValue: '8000',
      });
      expect((await balanceOf()).qty.toFixed(0)).toBe('90');
    });

    it('a return beyond what remains returnable is RETURN_EXCEEDS_ISSUED', async () => {
      await receipt({ qty: '100', unitPrice: '800' }).expect(201);
      const iss = (await issue({ qty: '60' }).expect(201)).body;
      await returnSite({ qty: '30', sourceMovementId: iss.id }).expect(201);
      await returnSite({ qty: '30', sourceMovementId: iss.id }).expect(201);

      const res = await returnSite({ qty: '1', sourceMovementId: iss.id }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.RETURN_EXCEEDS_ISSUED);
      expect(res.body.details).toMatchObject({ returnableQty: '0' });
    });

    it('a project never gets back more than it issued, with or without a named issue (D-217)', async () => {
      await receipt({ qty: '100', unitPrice: '800' }).expect(201);
      const none = await returnSite({ qty: '1' }).expect(409);
      expect(none.body).toMatchObject({ code: ERROR_CODES.RETURN_EXCEEDS_ISSUED, details: { returnableQty: '0' } });

      const iss = (await issue({ qty: '8' }).expect(201)).body;
      expect((await returnSite({ qty: '50' }).expect(409)).body.details).toMatchObject({ returnableQty: '8' });
      await returnSite({ qty: '6' }).expect(201);
      // The same material cannot come back again against the issue it was not named against.
      expect((await returnSite({ qty: '3', sourceMovementId: iss.id }).expect(409)).body.details).toMatchObject({ returnableQty: '2' });
      await returnSite({ qty: '2', sourceMovementId: iss.id }).expect(201);
      expect((await balanceOf()).qty.toFixed(0)).toBe('100');
    });

    it('an issue whose material came back without naming it can be neither voided nor cut below it (D-217)', async () => {
      await receipt({ qty: '100', unitPrice: '800' }).expect(201);
      const iss = (await issue({ qty: '10' }).expect(201)).body;
      await returnSite({ qty: '6' }).expect(201);
      const replacement = (qty: string) => ({ projectId, itemId, qty, occurredAt: iss.occurredAt });
      expect((await post(`/movements/${iss.id}/void`, { reason: 'entered twice' }).expect(409)).body.code).toBe(ERROR_CODES.MOVEMENT_HAS_DEPENDENTS);
      expect((await post(`/movements/${iss.id}/correct`, { reason: 'miscounted', replacement: replacement('5') }).expect(409)).body.code).toBe(ERROR_CODES.MOVEMENT_HAS_DEPENDENTS);
      await post(`/movements/${iss.id}/correct`, { reason: 'miscounted', replacement: replacement('6') }).expect(201);
      expect((await balanceOf()).qty.toFixed(0)).toBe('100');
    });

    it("a return naming another project's issue, or a receipt, is RETURN_SOURCE_INVALID", async () => {
      const rec = (await receipt({ qty: '100', unitPrice: '800' }).expect(201)).body;
      await post('/movements/receipt', {
        projectId: otherProjectId,
        itemId,
        qty: '50',
        unitPrice: '800',
        occurredAt: ago(10 * HOUR),
      }).expect(201);
      const foreign = (
        await post('/movements/issue', { projectId: otherProjectId, itemId, qty: '5', occurredAt: ago(5 * HOUR) }).expect(
          201,
        )
      ).body;

      const a = await returnSite({ qty: '1', sourceMovementId: foreign.id }, smToken).expect(409);
      expect(a.body.code).toBe(ERROR_CODES.RETURN_SOURCE_INVALID);
      const b = await returnSite({ qty: '1', sourceMovementId: rec.id }).expect(409);
      expect(b.body.code).toBe(ERROR_CODES.RETURN_SOURCE_INVALID);
    });

    it('a return naming a voided issue is RETURN_SOURCE_INVALID', async () => {
      await receipt({ qty: '100', unitPrice: '800' }).expect(201);
      const iss = (await issue({ qty: '10' }).expect(201)).body;
      await ctx.owner.movement.update({ where: { id: iss.id }, data: { voided: true } });
      const res = await returnSite({ qty: '1', sourceMovementId: iss.id }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.RETURN_SOURCE_INVALID);
    });

    it('a return dated before its issue is VALIDATION_FAILED on occurredAt', async () => {
      await receipt({ qty: '100', unitPrice: '800' }).expect(201);
      const iss = (await issue({ qty: '10', occurredAt: ago(2 * HOUR) }).expect(201)).body;
      const res = await returnSite({ qty: '1', sourceMovementId: iss.id, occurredAt: ago(3 * HOUR) }).expect(422);
      expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect(res.body.details.fields).toEqual([{ path: 'occurredAt', code: 'custom' }]);
    });

    it('OTHER without a note is 422', async () => {
      await returnSite({ returnReason: 'OTHER' }).expect(422);
    });

    it('an accountant cannot return (403)', async () => {
      await returnSite({}, accToken).expect(403);
      await returnSupplier({}, accToken).expect(403);
    });
  });

  describe('return to supplier', () => {
    it('is outbound and stores its reason', async () => {
      await receipt({ qty: '10', unitPrice: '800' }).expect(201);
      const res = await returnSupplier({ qty: '4', supplier: 'ACME' }).expect(201);
      expect(res.body).toMatchObject({
        type: 'RETURN_TO_SUPPLIER',
        direction: 'OUT',
        returnReason: 'DAMAGED',
        supplier: 'ACME',
      });
      expect((await balanceOf()).qty.toFixed(0)).toBe('6');
    });

    it('beyond the balance is INSUFFICIENT_STOCK', async () => {
      await receipt({ qty: '10', unitPrice: '800' }).expect(201);
      const res = await returnSupplier({ qty: '11' }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
    });
  });

  describe('adjustment', () => {
    it('an inbound adjustment without a cost enters at the average; an outbound one beyond the balance is INSUFFICIENT_STOCK', async () => {
      await receipt({ qty: '10', unitPrice: '800' }).expect(201);
      const inb = await adjust({ qty: '5', direction: 'IN' }).expect(201);
      expect(inb.body).toMatchObject({
        type: 'ADJUSTMENT',
        direction: 'IN',
        reason: 'stock count',
        unitPrice: null,
        unitCost: '800',
        totalValue: '4000',
      });
      const withCost = await adjust({ qty: '5', direction: 'IN', unitCost: '1000' }).expect(201);
      expect(withCost.body).toMatchObject({ unitPrice: '1000', unitCost: '1000' });

      const out = await adjust({ qty: '20', direction: 'OUT' }).expect(201);
      expect(out.body.direction).toBe('OUT');
      const refused = await adjust({ qty: '1000', direction: 'OUT' }).expect(409);
      expect(refused.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
    });

    it('an adjustment without a reason is 422', async () => {
      await adjust({ reason: undefined }).expect(422);
    });

    it('a storekeeper cannot adjust (403)', async () => {
      await adjust({}, skToken).expect(403);
    });
  });

  describe('returnable-issues', () => {
    it('lists remaining quantities and omits fully returned and voided issues', async () => {
      await receipt({ qty: '100', unitPrice: '800' }).expect(201);
      const a = (await issue({ qty: '10', occurredAt: ago(9 * HOUR), block: 'B1' }).expect(201)).body;
      const b = (await issue({ qty: '20', occurredAt: ago(8 * HOUR), element: 'slab' }).expect(201)).body;
      const c = (await issue({ qty: '5', occurredAt: ago(7 * HOUR) }).expect(201)).body;
      const d = (await issue({ qty: '5', occurredAt: ago(6 * HOUR) }).expect(201)).body;
      await returnSite({ qty: '5', sourceMovementId: b.id }).expect(201);
      await returnSite({ qty: '5', sourceMovementId: c.id }).expect(201);
      await ctx.owner.movement.update({ where: { id: d.id }, data: { voided: true } });

      const res = await get(`/movements/returnable-issues?projectId=${projectId}&itemId=${itemId}`, skToken).expect(200);
      expect(res.body.map((r: { id: string }) => r.id)).toEqual([b.id, a.id]);
      expect(res.body[0]).toMatchObject({
        id: b.id,
        qty: '20',
        returnedQty: '5',
        returnableQty: '15',
        element: 'slab',
        block: null,
      });
      expect(res.body[1]).toMatchObject({ returnedQty: '0', returnableQty: '10', block: 'B1' });
    });

    it('an accountant gets 403', async () => {
      await get(`/movements/returnable-issues?projectId=${projectId}&itemId=${itemId}`, accToken).expect(403);
    });
  });

  describe('supplier names to suggest (M38, D-242)', () => {
    const names = async (project: string, t = skToken): Promise<string[]> => (await get(`/movements/suppliers?projectId=${project}`, t).expect(200)).body.suppliers;

    it('one spelling for each supplier of the project, most recent first, from live receipts and returns to supplier', async () => {
      expect(await names(projectId)).toEqual([]);
      await receipt({ qty: '9', supplier: 'Bamburi Cement', occurredAt: ago(10 * HOUR) }).expect(201);
      await receipt({ supplier: 'Bamburi Cement', occurredAt: ago(9 * HOUR) }).expect(201);
      await receipt({ supplier: 'شركة الأمل', occurredAt: ago(8 * HOUR) }).expect(201);
      await receipt({ occurredAt: ago(7 * HOUR) }).expect(201);
      const mistake = (await receipt({ supplier: 'Mistake', occurredAt: ago(6 * HOUR) }).expect(201)).body;
      await post(`/movements/${mistake.id}/void`, { reason: 'entered twice' }).expect(201);
      await returnSupplier({ supplier: 'Simba', occurredAt: ago(5 * HOUR) }).expect(201);
      // The other spelling is the newest, so the supplier comes first, in the spelling used most.
      await receipt({ supplier: 'BAMBURI-CEMENT', occurredAt: ago(4 * HOUR) }).expect(201);
      await receipt({ projectId: otherProjectId, supplier: 'Elsewhere' }).expect(201);

      expect(await names(projectId)).toEqual(['Bamburi Cement', 'Simba', 'شركة الأمل']);
      expect(await names(otherProjectId, smToken)).toEqual(['Elsewhere']);
    });

    it('is for who records receipts, in their own project', async () => {
      await get(`/movements/suppliers?projectId=${otherProjectId}`, skToken).expect(403);
      await get(`/movements/suppliers?projectId=${projectId}`, accToken).expect(403);
      await get(`/movements/suppliers?projectId=${projectId}`, founderToken).expect(403);
      await get('/movements/suppliers', smToken).expect(422);
    });

    it("finds nothing of another company's project", async () => {
      const other = await makeTenant(app, ctx, 'other');
      const category = await ctx.owner.category.create({ data: { companyId: other.companyId, nameEn: 'Theirs' } });
      const item = await ctx.owner.item.create({ data: { companyId: other.companyId, categoryId: category.id, code: 'THEIRS', nameEn: 'Theirs', unit: 'pcs' } });
      await ctx.owner.movement.create({
        data: {
          companyId: other.companyId, projectId: other.projectId, itemId: item.id, type: 'RECEIPT', direction: 'IN', qty: 1, unitPrice: 1,
          supplier: 'Their supplier', occurredAt: new Date(), createdById: other.userId,
        },
      });
      expect(await names(other.projectId, smToken)).toEqual([]);
    });
  });

  describe('audit', () => {
    it('every create writes MOVEMENT_CREATED with its reason', async () => {
      await receipt({ qty: '100', unitPrice: '800' }).expect(201);
      const iss = (await issue({ qty: '10' }).expect(201)).body;
      const r1 = (await returnSite({ qty: '2', sourceMovementId: iss.id }).expect(201)).body;
      const r2 = (await returnSupplier({ qty: '2' }).expect(201)).body;
      const r3 = (await adjust({ qty: '2' }).expect(201)).body;

      const after = async (id: string) =>
        (await ctx.owner.auditLog.findFirstOrThrow({ where: { entityId: id, action: 'MOVEMENT_CREATED' } }))
          .after as Record<string, unknown>;
      expect(await after(r1.id)).toMatchObject({ returnReason: 'EXCESS', sourceMovementId: iss.id });
      expect(await after(r2.id)).toMatchObject({ returnReason: 'DAMAGED' });
      expect(await after(r3.id)).toMatchObject({ reason: 'stock count' });
    });
  });
});
