import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { pgRejection } from './helpers/pg-error';
import { forgeAccess, makeTenant, type Tenant } from './helpers/tenants';

/** Custom field definitions (D-035). */
describe('custom fields', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let a: Tenant;
  let b: Tenant;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (body: object, t: string) => http().post('/custom-fields').set('authorization', `Bearer ${t}`).send(body);
  const patch = (id: string, body: object, t: string) =>
    http().patch(`/custom-fields/${id}`).set('authorization', `Bearer ${t}`).send(body);
  const get = (entity: string, t: string) =>
    http().get(`/custom-fields?entity=${entity}`).set('authorization', `Bearer ${t}`);
  const brand = { entity: 'ITEM', key: 'brand', labelEn: 'Brand', type: 'TEXT' };

  async function roleToken(t: Tenant, role: RoleValue) {
    const user = await ctx.owner.user.create({
      data: {
        companyId: t.companyId,
        homeProjectId: role === 'STOREKEEPER' ? t.projectId : null,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return forgeAccess(t.token, { sub: user.id, role, hpid: user.homeProjectId, sv: 1, did: 'device-x' });
  }

  beforeEach(async () => {
    await resetDb(ctx);
    a = await makeTenant(app, ctx, 'cf-a');
    b = await makeTenant(app, ctx, 'cf-b');
  });

  it('MANAGEMENT creates a definition, audited; a repeat key is 409, the same key on MOVEMENT is 201', async () => {
    const res = await post(brand, a.token).expect(201);
    expect(res.body).toMatchObject({ entity: 'ITEM', key: 'brand', labelEn: 'Brand', labelAr: null, type: 'TEXT', required: false, options: [], active: true, sortOrder: 0 });
    expect(await ctx.owner.auditLog.count({ where: { companyId: a.companyId, action: 'CUSTOM_FIELD_CREATED', entityId: res.body.id } })).toBe(1);
    const dup = await post(brand, a.token).expect(409);
    expect(dup.body.code).toBe(ERROR_CODES.CUSTOM_FIELD_KEY_TAKEN);
    await post({ ...brand, entity: 'MOVEMENT' }, a.token).expect(201);
  });

  it('only MANAGEMENT writes; every role reads', async () => {
    for (const role of ['STORES_MANAGER', 'ACCOUNTANT', 'STOREKEEPER'] as const) {
      const t = await roleToken(a, role);
      await post({ ...brand, key: 'x' }, t).expect(403);
      await get('ITEM', t).expect(200);
    }
    await get('ITEM', a.token).expect(200);
    const id = (await post(brand, a.token).expect(201)).body.id;
    await patch(id, { active: false }, await roleToken(a, 'STORES_MANAGER')).expect(403);
  });

  it('PATCH {active:false} keeps it listed as inactive; list is ordered by sortOrder then key', async () => {
    const id = (await post(brand, a.token).expect(201)).body.id;
    await post({ ...brand, key: 'aaa', sortOrder: 5 }, a.token).expect(201);
    await post({ ...brand, key: 'zzz', sortOrder: 0 }, a.token).expect(201);
    const upd = await patch(id, { active: false, labelAr: 'العلامة' }, a.token).expect(200);
    expect(upd.body).toMatchObject({ active: false, labelAr: 'العلامة' });
    expect(await ctx.owner.auditLog.count({ where: { companyId: a.companyId, action: 'CUSTOM_FIELD_UPDATED' } })).toBe(1);
    const list = (await get('ITEM', a.token).expect(200)).body as { key: string; active: boolean }[];
    expect(list.map((d) => d.key)).toEqual(['brand', 'zzz', 'aaa']);
    expect(list[0]!.active).toBe(false);
  });

  it('a PATCH with type, key or entity is 422', async () => {
    const id = (await post(brand, a.token).expect(201)).body.id;
    for (const body of [{ type: 'NUMBER' }, { key: 'other' }, { entity: 'MOVEMENT' }]) {
      const res = await patch(id, body, a.token).expect(422);
      expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    }
  });

  it('options are checked against the stored type: SELECT needs distinct non-empty, others take none', async () => {
    const text = (await post(brand, a.token).expect(201)).body.id;
    const sel = (await post({ ...brand, key: 'grade', type: 'SELECT', options: ['A', 'B'] }, a.token).expect(201)).body.id;
    const textOptions = await patch(text, { options: ['A'] }, a.token).expect(422);
    expect(textOptions.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    await patch(sel, { options: [] }, a.token).expect(422);
    await patch(sel, { options: ['A', 'A'] }, a.token).expect(422);
    expect((await patch(sel, { options: ['A', 'B', 'C'] }, a.token).expect(200)).body.options).toEqual(['A', 'B', 'C']);
    // Clearing both labels leaves none.
    await patch(text, { labelEn: null }, a.token).expect(422);
    // A blank label means null (clear it): fine while the other label stays, 422 when none would.
    await patch(text, { labelAr: 'العلامة' }, a.token).expect(200);
    expect((await patch(text, { labelEn: '   ' }, a.token).expect(200)).body).toMatchObject({ labelEn: null, labelAr: 'العلامة' });
    const none = await patch(text, { labelAr: '  ' }, a.token).expect(422);
    expect(none.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('a 51st definition for an entity is 409 CUSTOM_FIELD_LIMIT; the other entity is unaffected', async () => {
    await ctx.owner.fieldDefinition.createMany({
      data: Array.from({ length: 50 }, (_, i) => ({ companyId: a.companyId, entity: 'ITEM' as const, key: `f${i}`, labelEn: `F${i}`, type: 'TEXT' as const })),
    });
    const res = await post({ ...brand, key: 'one_more' }, a.token).expect(409);
    expect(res.body.code).toBe(ERROR_CODES.CUSTOM_FIELD_LIMIT);
    await post({ ...brand, entity: 'MOVEMENT' }, a.token).expect(201);
  });

  it("company B does not see A's definitions and cannot patch them", async () => {
    const id = (await post(brand, a.token).expect(201)).body.id;
    expect((await get('ITEM', b.token).expect(200)).body).toEqual([]);
    await patch(id, { active: false }, b.token).expect(404);
  });

  it('raseed_app cannot DELETE from field_definitions or UPDATE key', async () => {
    const id = (await post(brand, a.token).expect(201)).body.id;
    const { PrismaClient } = await import('@prisma/client');
    const appDb = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL });
    try {
      const run = (sql: string) =>
        appDb.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SELECT set_config('app.current_company_id', '${a.companyId}', true)`);
          return tx.$executeRawUnsafe(sql);
        });
      expect((await pgRejection(run(`DELETE FROM "field_definitions" WHERE id = '${id}'`))).code).toBe('42501');
      expect((await pgRejection(run(`UPDATE "field_definitions" SET "key" = 'hacked' WHERE id = '${id}'`))).code).toBe('42501');
      expect((await pgRejection(run(`UPDATE "field_definitions" SET "type" = 'NUMBER' WHERE id = '${id}'`))).code).toBe('42501');
      expect(await run(`UPDATE "field_definitions" SET "sortOrder" = 3 WHERE id = '${id}'`)).toBe(1);
    } finally {
      await appDb.$disconnect();
    }
  });
});
