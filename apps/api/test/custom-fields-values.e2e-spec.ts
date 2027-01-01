import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant, type Tenant } from './helpers/tenants';

const HOUR = 3_600_000;

/** Custom field values are validated on every item and movement write (D-035). */
describe('custom field values', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let t: Tenant;
  let sm: string;
  let sk: string;
  let itemId: string;
  let categoryId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, token: string) =>
    http().post(path).set('authorization', `Bearer ${token}`).send(body);
  const patch = (path: string, body: object, token: string) =>
    http().patch(path).set('authorization', `Bearer ${token}`).send(body);
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

  async function tokenFor(role: RoleValue) {
    const user = await ctx.owner.user.create({
      data: {
        companyId: t.companyId,
        homeProjectId: t.projectId,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return forgeAccess(t.token, { sub: user.id, role, hpid: t.projectId, sv: 1, did: 'device-x' });
  }

  const define = async (body: object) => (await post('/custom-fields', body, t.token).expect(201)).body as { id: string };
  const issueBody = (extra: object = {}) => ({ projectId: t.projectId, itemId, qty: '1', occurredAt: ago(5 * HOUR), ...extra });
  const gate = { entity: 'MOVEMENT', key: 'gate', labelEn: 'Gate', type: 'SELECT', options: ['A', 'B'] };
  const brand = { entity: 'ITEM', key: 'brand', labelEn: 'Brand', type: 'TEXT' };

  beforeEach(async () => {
    await resetDb(ctx);
    t = await makeTenant(app, ctx, 'cfv');
    sm = await tokenFor('STORES_MANAGER');
    sk = await tokenFor('STOREKEEPER');
    categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }, sm).expect(201)).body.id;
    itemId = (await post('/catalog/items', { code: 'CEM-01', nameEn: 'Cement', categoryId, unit: 'bag' }, sm).expect(201)).body.id;
    await post('/movements/receipt', { projectId: t.projectId, itemId, qty: '100', occurredAt: ago(10 * HOUR) }, sk).expect(201);
  });

  it('refuses an item created with an unknown key', async () => {
    const res = await post('/catalog/items', { code: 'X-1', nameEn: 'X', categoryId, unit: 'bag', customFields: { nope: 'x' } }, sm).expect(422);
    expect(res.body.code).toBe(ERROR_CODES.CUSTOM_FIELD_INVALID);
    expect(res.body.details.fields[0]).toEqual({ key: 'nope', reason: 'UNKNOWN' });
  });

  it('a field made required later does not block an unrelated edit, but an explicit empty customFields does', async () => {
    await define({ ...brand, required: true });
    await patch(`/catalog/items/${itemId}`, { nameEn: 'Renamed' }, sm).expect(200);
    const res = await patch(`/catalog/items/${itemId}`, { customFields: {} }, sm).expect(422);
    expect(res.body.code).toBe(ERROR_CODES.CUSTOM_FIELD_INVALID);
    expect(res.body.details.fields[0]).toEqual({ key: 'brand', reason: 'REQUIRED' });
    await post('/catalog/items', { code: 'X-2', nameEn: 'X', categoryId, unit: 'bag' }, sm).expect(422);
  });

  it('refuses an issue whose SELECT value is not an option, and stores a valid one', async () => {
    await define(gate);
    const bad = await post('/movements/issue', issueBody({ customFields: { gate: 'C' } }), sk).expect(422);
    expect(bad.body.code).toBe(ERROR_CODES.CUSTOM_FIELD_INVALID);
    expect(bad.body.details.fields[0]).toEqual({ key: 'gate', reason: 'OPTION' });
    const ok = await post('/movements/issue', issueBody({ customFields: { gate: 'A' } }), sk).expect(201);
    const row = await ctx.owner.movement.findUniqueOrThrow({ where: { id: ok.body.id } });
    expect(row.customFields).toEqual({ gate: 'A' });
  });

  it('holds a receipt to the MOVEMENT definitions too', async () => {
    await define(gate);
    const res = await post('/movements/receipt', { projectId: t.projectId, itemId, qty: '1', occurredAt: ago(HOUR), customFields: { gate: 'Z' } }, sk).expect(422);
    expect(res.body.details.fields[0]).toEqual({ key: 'gate', reason: 'OPTION' });
  });

  it('a field whose key is "constructor" is blank until filled in, and is refused when it is required', async () => {
    const def = await define({ entity: 'MOVEMENT', key: 'constructor', labelEn: 'Constructor', type: 'TEXT' });
    const receipt = (customFields?: object) => post('/movements/receipt', { projectId: t.projectId, itemId, qty: '1', occurredAt: ago(HOUR), ...(customFields ? { customFields } : {}) }, sk);
    await receipt().expect(201);
    await patch(`/custom-fields/${def.id}`, { required: true }, t.token).expect(200);
    const res = await receipt().expect(422);
    expect(res.body.code).toBe(ERROR_CODES.CUSTOM_FIELD_INVALID);
    expect(res.body.details.fields).toEqual([{ key: 'constructor', reason: 'REQUIRED' }]);
    const ok = await receipt({ constructor: 'Ali' }).expect(201);
    expect((await ctx.owner.movement.findUniqueOrThrow({ where: { id: ok.body.id } })).customFields).toEqual({ constructor: 'Ali' });
  });

  it('a correction of an older issue must satisfy a field made required since', async () => {
    const old = (await post('/movements/issue', issueBody(), sk).expect(201)).body;
    await define({ ...gate, required: true });
    const refused = await post(`/movements/${old.id}/correct`, { reason: 'wrong quantity', replacement: issueBody({ qty: '2' }) }, sk).expect(422);
    expect(refused.body.details.fields[0]).toEqual({ key: 'gate', reason: 'REQUIRED' });
    await post(`/movements/${old.id}/correct`, { reason: 'wrong quantity', replacement: issueBody({ qty: '2', customFields: { gate: 'B' } }) }, sk).expect(201);
  });

  it('a stored SELECT value stays readable after its options shrink', async () => {
    const def = await define({ entity: 'ITEM', key: 'grade', labelEn: 'Grade', type: 'SELECT', options: ['X', 'Y'] });
    await patch(`/catalog/items/${itemId}`, { customFields: { grade: 'X' } }, sm).expect(200);
    await patch(`/custom-fields/${def.id}`, { options: ['Y'] }, t.token).expect(200);
    const res = await http().get(`/catalog/items/${itemId}`).set('authorization', `Bearer ${sm}`).expect(200);
    expect(res.body.customFields).toEqual({ grade: 'X' });
    // An unrelated edit leaves it; re-sending it is refused, since it is no longer an option.
    await patch(`/catalog/items/${itemId}`, { nameEn: 'Again' }, sm).expect(200);
    await patch(`/catalog/items/${itemId}`, { customFields: { grade: 'X' } }, sm).expect(422);
  });

  it('keeps the stored value of a deactivated definition across an update', async () => {
    const def = await define(brand);
    await patch(`/catalog/items/${itemId}`, { customFields: { brand: 'Acme' } }, sm).expect(200);
    await patch(`/custom-fields/${def.id}`, { active: false }, t.token).expect(200);
    await define({ entity: 'ITEM', key: 'size', labelEn: 'Size', type: 'NUMBER' });
    const res = await patch(`/catalog/items/${itemId}`, { customFields: { size: '12.5' } }, sm).expect(200);
    expect(res.body.customFields).toEqual({ brand: 'Acme', size: '12.5' });
    await patch(`/catalog/items/${itemId}`, { customFields: { brand: 'Nope' } }, sm).expect(422);
  });

  it('a PATCH sending both active values stores both; one sending a single key drops the other (the complete-set contract)', async () => {
    await define(brand);
    await define({ entity: 'ITEM', key: 'size', labelEn: 'Size', type: 'TEXT' });
    await patch(`/catalog/items/${itemId}`, { customFields: { brand: 'Acme', size: '50kg' } }, sm).expect(200);
    const both = await patch(`/catalog/items/${itemId}`, { customFields: { brand: 'Bamburi', size: '50kg' } }, sm).expect(200);
    expect(both.body.customFields).toEqual({ brand: 'Bamburi', size: '50kg' });
    const one = await patch(`/catalog/items/${itemId}`, { customFields: { brand: 'Savannah' } }, sm).expect(200);
    expect(one.body.customFields).toEqual({ brand: 'Savannah' });
  });
});
