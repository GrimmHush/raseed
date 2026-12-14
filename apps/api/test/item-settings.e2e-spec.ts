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
      { projectId: projectA, projectName: 'Site A', minQty: null, version: 0 },
      { projectId: projectB, projectName: 'Site B', minQty: null, version: 0 },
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

  describe('stale saves (O8, D-128)', () => {
    /**
     * Waits until `n` statements (`verb`: INSERT or UPDATE) on project_item_settings in this test database are waiting
     * on a lock, and returns how many are. Only this database's sessions and only those statements count, so a lock
     * wait elsewhere on the server (another suite, another shard) cannot satisfy it early.
     */
    async function waitForBlocked(verb: 'INSERT' | 'UPDATE', n: number): Promise<number> {
      let waiting = 0;
      for (let i = 0; i < 250 && waiting < n; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        const rows = await ctx.owner.$queryRaw<{ n: bigint }[]>`
          SELECT count(*)::bigint AS n FROM pg_stat_activity
          WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'
            AND ltrim(query) ILIKE ${`${verb}%`} AND query LIKE '%"project_item_settings"%'`;
        waiting = Number(rows[0]!.n);
      }
      return waiting;
    }

    const stored = () => ctx.owner.projectItemSetting.findUnique({ where: { projectId_itemId: { projectId: projectA, itemId } } });
    const audits = () => ctx.owner.auditLog.count({ where: { companyId, action: 'ITEM_MIN_SET' } });

    it('two saves from the same version: 200 then 409 STALE_WRITE with the current row', async () => {
      const loaded = (await get(path(), sm).expect(200)).body.find((r: { projectId: string }) => r.projectId === projectA);
      expect(loaded.version).toBe(0);
      const first = await put(path(), { projectId: projectA, minQty: '5', version: loaded.version }, sm).expect(200);
      expect(first.body).toEqual({ projectId: projectA, itemId, minQty: '5', version: 1 });

      // The second save also changes the value, so only the version condition can refuse it.
      const second = await put(path(), { projectId: projectA, minQty: '9', version: loaded.version }, sm).expect(409);
      expect(second.body).toMatchObject({
        code: ERROR_CODES.STALE_WRITE,
        details: { current: { projectId: projectA, itemId, minQty: '5', version: 1 } },
      });
      expect(await stored()).toMatchObject({ version: 1 });
      expect((await stored())!.minQty!.toString()).toBe('5');
      expect(await audits()).toBe(1);

      // From the current version it saves, and the version moves on.
      const third = await put(path(), { projectId: projectA, minQty: '9', version: 1 }, sm).expect(200);
      expect(third.body).toEqual({ projectId: projectA, itemId, minQty: '9', version: 2 });
    });

    it('a stale update of an existing override is refused at the write itself', async () => {
      await put(path(), { projectId: projectA, minQty: '5' }, sm).expect(200);
      await put(path(), { projectId: projectA, minQty: '6', version: 1 }, sm).expect(200);
      const res = await put(path(), { projectId: projectA, minQty: '7', version: 1 }, sm).expect(409);
      expect(res.body).toMatchObject({ code: ERROR_CODES.STALE_WRITE, details: { current: { minQty: '6', version: 2 } } });
      expect((await stored())!.minQty!.toString()).toBe('6');
    });

    it('a clear from an outdated copy is refused and the override stays', async () => {
      await put(path(), { projectId: projectA, minQty: '5' }, sm).expect(200);
      await put(path(), { projectId: projectA, minQty: '6', version: 1 }, sm).expect(200);
      const res = await put(path(), { projectId: projectA, minQty: null, version: 1 }, sm).expect(409);
      expect(res.body).toMatchObject({ code: ERROR_CODES.STALE_WRITE, details: { current: { minQty: '6', version: 2 } } });
      expect(await stored()).not.toBeNull();
      // From the current version the clear goes through; the absent override reads as version 0 again.
      const cleared = await put(path(), { projectId: projectA, minQty: null, version: 2 }, sm).expect(200);
      expect(cleared.body).toEqual({ projectId: projectA, itemId, minQty: null, version: 0 });
      expect(await stored()).toBeNull();
    });

    it('a save that expects an override someone else has cleared is refused with the absent row', async () => {
      await put(path(), { projectId: projectA, minQty: '5' }, sm).expect(200);
      await put(path(), { projectId: projectA, minQty: null, version: 1 }, sm).expect(200);
      const res = await put(path(), { projectId: projectA, minQty: '8', version: 1 }, sm).expect(409);
      expect(res.body).toMatchObject({
        code: ERROR_CODES.STALE_WRITE,
        details: { current: { projectId: projectA, itemId, minQty: null, version: 0 } },
      });
      expect(await stored()).toBeNull();
    });

    it('a save without version still succeeds (old client) and bumps the version', async () => {
      const created = await put(path(), { projectId: projectA, minQty: '5' }, sm).expect(200);
      expect(created.body.version).toBe(1);
      const updated = await put(path(), { projectId: projectA, minQty: '6' }, sm).expect(200);
      expect(updated.body).toEqual({ projectId: projectA, itemId, minQty: '6', version: 2 });
      expect(await stored()).toMatchObject({ version: 2 });
    });

    it('an old client (no version) whose override is cleared meanwhile sets it again, last-write-wins, not a 409', async () => {
      await put(path(), { projectId: projectA, minQty: '5' }, sm).expect(200);
      // Another writer's clear is held uncommitted: the PUT still reads the override, then its UPDATE waits on the row
      // and finds nothing once the clear commits.
      let deleted!: () => void;
      let release!: () => void;
      const deletedNow = new Promise<void>((resolve) => { deleted = resolve; });
      const held = new Promise<void>((resolve) => { release = resolve; });
      const other = ctx.owner.$transaction(async (tx) => {
        await tx.projectItemSetting.delete({ where: { projectId_itemId: { projectId: projectA, itemId } } });
        deleted();
        await held;
      }, { timeout: 15_000 });
      await deletedNow;

      const pending = put(path(), { projectId: projectA, minQty: '6' }, sm).then((res) => res);
      expect(await waitForBlocked('UPDATE', 1)).toBe(1);
      release();
      await other;

      const res = await pending;
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ projectId: projectA, itemId, minQty: '6', version: 1 });
      expect((await stored())!.minQty!.toString()).toBe('6');
    });

    it('a concurrent insert of the same override answers 409 STALE_WRITE, never a 500', async () => {
      // Another writer's insert is held uncommitted, so each PUT reads no override and inserts too; the insert waits on
      // the primary key, then finds the row taken once the other commits.
      let inserted!: () => void;
      let release!: () => void;
      const insertedNow = new Promise<void>((resolve) => { inserted = resolve; });
      const held = new Promise<void>((resolve) => { release = resolve; });
      const other = ctx.owner.$transaction(async (tx) => {
        await tx.projectItemSetting.create({ data: { companyId, projectId: projectA, itemId, minQty: '3', version: 1 } });
        inserted();
        await held;
      }, { timeout: 15_000 });
      await insertedNow;

      // One PUT naming the version it loaded (0: no override then), one from an old client without a version.
      const puts = [{ projectId: projectA, minQty: '5', version: 0 }, { projectId: projectA, minQty: '5' }].map((body) =>
        put(path(), body, sm).then((res) => res),
      );
      expect(await waitForBlocked('INSERT', 2)).toBe(2);
      release();
      await other;

      for (const res of await Promise.all(puts)) {
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({
          code: ERROR_CODES.STALE_WRITE,
          details: { current: { projectId: projectA, itemId, minQty: '3', version: 1 } },
        });
      }
      expect((await stored())!.minQty!.toString()).toBe('3');
      expect(await audits()).toBe(0);
    });
  });
});
