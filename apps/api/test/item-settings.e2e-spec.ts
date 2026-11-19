import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant } from './helpers/tenants';
import { ItemSettingsService } from '../src/item-settings/item-settings.service';
import { PrismaService } from '../src/prisma/prisma.service';

const PASSWORD = 'correct horse battery';

/** Per-project minimum quantity overrides (HANDOVER 7.1). */
describe('item settings (per-project minimum quantities)', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectA: string;
  let projectB: string;
  let itemId: string;
  let founderToken: string;
  let sm: string;
  let sk: string;
  let mgmt: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const get = (p: string, t: string) => http().get(p).set('authorization', `Bearer ${t}`);
  const put = (p: string, body: object, t: string) => http().put(p).set('authorization', `Bearer ${t}`).send(body);
  const path = (id = itemId) => `/items/${id}/project-settings`;

  async function newUser(role: RoleValue, homeProjectId: string | null, cid = companyId, base = founderToken) {
    const user = await ctx.owner.user.create({
      data: {
        companyId: cid,
        homeProjectId,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return forgeAccess(base, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: 'device-x' });
  }

  beforeEach(async () => {
    await resetDb(ctx);
    const email = 'founder@example.com';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Company', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    companyId = signup.body.company.id;
    founderToken = (
      await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: 'device-founder' }).expect(200)
    ).body.accessToken;

    projectA = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;
    projectB = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
    await ctx.owner.project.create({ data: { companyId, name: 'Site Old', status: 'ARCHIVED' } });
    sm = await newUser('STORES_MANAGER', null);
    mgmt = await newUser('MANAGEMENT', null);
    sk = await newUser('STOREKEEPER', projectA);

    const categoryId = (
      await http().post('/catalog/categories').set('authorization', `Bearer ${sm}`).send({ nameEn: 'Tiles' }).expect(201)
    ).body.id;
    itemId = (
      await http()
        .post('/catalog/items')
        .set('authorization', `Bearer ${sm}`)
        .send({ code: 'TIL-01', nameEn: 'Floor tile', categoryId, unit: 'm2', minQty: '20' })
        .expect(201)
    ).body.id;
  });

  const effective = (projectId: string) =>
    app
      .get(PrismaService)
      .runInTenant({ companyId, userId: 'test', role: 'STORES_MANAGER', homeProjectId: null }, () =>
        app.get(ItemSettingsService).effectiveMinQty(projectId, itemId),
      );

  it('lists every active project with null where there is no override', async () => {
    const res = await get(path(), sm).expect(200);
    expect(res.body).toEqual([
      { projectId: projectA, projectName: 'Site A', minQty: null },
      { projectId: projectB, projectName: 'Site B', minQty: null },
    ]);
  });

  it('sets, reads, updates and clears an override; another project is unaffected', async () => {
    await put(path(), { projectId: projectA, minQty: '5' }, sm).expect(200);
    let rows = (await get(path(), mgmt).expect(200)).body as { projectId: string; minQty: string | null }[];
    expect(rows.find((r) => r.projectId === projectA)!.minQty).toBe('5');
    expect(rows.find((r) => r.projectId === projectB)!.minQty).toBeNull();

    await put(path(), { projectId: projectA, minQty: '7.5' }, sm).expect(200);
    rows = (await get(path(), sm).expect(200)).body;
    expect(rows.find((r) => r.projectId === projectA)!.minQty).toBe('7.5');
    expect(await ctx.owner.projectItemSetting.count({ where: { projectId: projectA, itemId } })).toBe(1);

    await put(path(), { projectId: projectA, minQty: null }, sm).expect(200);
    rows = (await get(path(), sm).expect(200)).body;
    expect(rows.find((r) => r.projectId === projectA)!.minQty).toBeNull();
    expect(await ctx.owner.projectItemSetting.count({ where: { projectId: projectA, itemId } })).toBe(0);
    // Clearing what is not set is a no-op, not an error.
    await put(path(), { projectId: projectB, minQty: null }, sm).expect(200);

    const audits = await ctx.owner.auditLog.findMany({ where: { companyId, action: 'ITEM_MIN_SET' } });
    expect(audits.length).toBe(4);
  });

  it('effectiveMinQty: override, else the item default, else none', async () => {
    expect(await effective(projectA)).toBe('20');
    await put(path(), { projectId: projectA, minQty: '5' }, sm).expect(200);
    expect(await effective(projectA)).toBe('5');
    expect(await effective(projectB)).toBe('20');
    await put(path(), { projectId: projectA, minQty: '0' }, sm).expect(200);
    expect(await effective(projectA)).toBe('0');
    await ctx.owner.item.update({ where: { id: itemId }, data: { minQty: null } });
    expect(await effective(projectB)).toBeNull();
  });

  it('storekeeper is forbidden on both routes', async () => {
    const r = await get(path(), sk).expect(403);
    expect(JSON.stringify(r.body)).toContain(ERROR_CODES.FORBIDDEN);
    await put(path(), { projectId: projectA, minQty: '5' }, sk).expect(403);
  });

  it('management reads but cannot write', async () => {
    await put(path(), { projectId: projectA, minQty: '5' }, mgmt).expect(403);
  });

  it('an item or project from another company is 404', async () => {
    const other = await makeTenant(app, ctx, 'other');
    const otherSm = await newUser('STORES_MANAGER', null, other.companyId, other.token);
    await get(path(), otherSm).expect(404);
    await put(path(), { projectId: other.projectId, minQty: '5' }, otherSm).expect(404);
    // Own item, a project of another company.
    await put(path(), { projectId: other.projectId, minQty: '5' }, sm).expect(404);
    expect(await ctx.owner.projectItemSetting.count()).toBe(0);
  });

  it('rejects a bad quantity', async () => {
    await put(path(), { projectId: projectA, minQty: '-1' }, sm).expect(422);
    await put(path(), { projectId: projectA, minQty: 'abc' }, sm).expect(422);
  });
});
