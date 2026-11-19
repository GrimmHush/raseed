import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;

/** Project lists and issues held to them once they exist (D-025), through HTTP. */
describe('project lists', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectId: string;
  let otherProjectId: string;
  let itemId: string;
  let founderToken: string;
  let sm: { id: string; token: string };
  let sk: { id: string; token: string };

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t: string) =>
    http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const get = (path: string, t: string) => http().get(path).set('authorization', `Bearer ${t}`);
  const del = (path: string, t: string) => http().delete(path).set('authorization', `Bearer ${t}`);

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

  const ago = (ms = 0) => new Date(Date.now() - ms).toISOString();
  const addEntry = (kind: string, value: string, t = sm.token, p = projectId) =>
    post(`/projects/${p}/lists`, { kind, value }, t);
  const issue = (body: Record<string, unknown> = {}, t = sk.token) =>
    post('/movements/issue', { projectId, itemId, qty: '1', occurredAt: ago(2 * HOUR), ...body }, t);
  const movementRow = (id: string) => ctx.owner.movement.findUniqueOrThrow({ where: { id } });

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
    sm = await newUser('STORES_MANAGER', projectId);
    sk = await newUser('STOREKEEPER', projectId);

    const categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }, sm.token).expect(201)).body.id;
    itemId = (await post('/catalog/items', { code: 'CEM-01', nameEn: 'Cement 50kg', categoryId, unit: 'bag' }, sm.token).expect(201))
      .body.id;
    await post(
      '/movements/receipt',
      { projectId, itemId, qty: '100', unitPrice: '800', occurredAt: ago(10 * HOUR) },
      sk.token,
    ).expect(201);
  });

  it('an issue with free-text block is accepted while the BLOCK list is empty', async () => {
    const res = await issue({ block: 'Anything goes' }).expect(201);
    expect((await movementRow(res.body.id)).block).toBe('Anything goes');
  });

  it('once the list has "Block A", an issue with "block a" is stored as "Block A"', async () => {
    await addEntry('BLOCK', 'Block A').expect(201);
    const res = await issue({ block: 'block a' }).expect(201);
    expect((await movementRow(res.body.id)).block).toBe('Block A');
  });

  it('an issue with "Block Z" is 422 TAG_NOT_IN_PROJECT_LIST {field:\'block\'}', async () => {
    await addEntry('BLOCK', 'Block A').expect(201);
    const res = await issue({ block: 'Block Z' }).expect(422);
    expect(res.body.code).toBe(ERROR_CODES.TAG_NOT_IN_PROJECT_LIST);
    expect(res.body.details).toMatchObject({ field: 'block', value: 'Block Z' });
    // Another kind with an empty list, and an absent tag, are still free.
    await issue({ floor: 'Roof' }).expect(201);
    await issue().expect(201);
  });

  it('a correction replacement is held to the same rule', async () => {
    const original = (await issue({ block: 'whatever' }).expect(201)).body;
    await addEntry('BLOCK', 'Block A').expect(201);
    const body = (replacement: object) => ({ reason: 'wrong block', replacement });
    const base = { projectId, itemId, qty: '1', occurredAt: ago(2 * HOUR) };

    const bad = await post(`/movements/${original.id}/correct`, body({ ...base, block: 'Block Z' }), sk.token).expect(422);
    expect(bad.body.code).toBe(ERROR_CODES.TAG_NOT_IN_PROJECT_LIST);
    expect(bad.body.details).toMatchObject({ field: 'block' });

    const ok = await post(`/movements/${original.id}/correct`, body({ ...base, block: 'BLOCK a' }), sk.token).expect(201);
    expect((await movementRow(ok.body.replacement.id)).block).toBe('Block A');
  });

  it('a storekeeper cannot add list entries (403) but can read their project\'s lists; another project\'s lists are 403', async () => {
    await addEntry('BLOCK', 'Block A', sk.token).expect(403);
    await addEntry('BLOCK', 'Block B').expect(201);
    await addEntry('BLOCK', 'Block A').expect(201);
    await addEntry('ELEMENT', 'Slab').expect(201);

    const res = await get(`/projects/${projectId}/lists`, sk.token).expect(200);
    expect(res.body.BLOCK.map((e: { value: string }) => e.value)).toEqual(['Block A', 'Block B']);
    expect(res.body.ELEMENT).toHaveLength(1);
    expect(res.body.FLOOR).toEqual([]);

    await get(`/projects/${otherProjectId}/lists`, sk.token).expect(403);
    // An issue in a foreign project is FORBIDDEN, not a tag error.
    await issue({ projectId: otherProjectId, block: 'nope' }).expect(403);
  });

  it('a duplicate entry differing only in case is 409', async () => {
    await addEntry('BLOCK', 'Block A').expect(201);
    const dup = await addEntry('BLOCK', 'BLOCK a').expect(409);
    expect(dup.body.code).toBe(ERROR_CODES.PROJECT_LIST_VALUE_TAKEN);
    // The same value in another kind is a different entry.
    await addEntry('FLOOR', 'Block A').expect(201);
  });

  it('removing an entry leaves earlier movements alone and frees the project to accept free text again', async () => {
    const entry = (await addEntry('BLOCK', 'Block A').expect(201)).body;
    const res = await issue({ block: 'block a' }).expect(201);
    await del(`/projects/${projectId}/lists/${entry.id}`, sk.token).expect(403);
    await del(`/projects/${projectId}/lists/${entry.id}`, sm.token).expect(204);
    expect((await movementRow(res.body.id)).block).toBe('Block A');
    await issue({ block: 'Free text again' }).expect(201);
    await del(`/projects/${projectId}/lists/${entry.id}`, sm.token).expect(404);
    const actions = (await ctx.owner.auditLog.findMany({ where: { companyId } })).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['PROJECT_LIST_ADDED', 'PROJECT_LIST_REMOVED']));
  });
});
