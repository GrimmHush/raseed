import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, assetListSchema, assetPageSchema, type RoleValue } from '@raseed/shared';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { pgRejection } from './helpers/pg-error';
import { forgeAccess, makeTenant } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;

/** Assets, assignments, returns and condition (HANDOVER 7.7, D-028). */
describe('assets', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectId: string;
  let founderToken: string;
  let sm: { id: string; token: string };
  let sk: { id: string; token: string };

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t: string) => http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const patch = (path: string, body: object, t: string) => http().patch(path).set('authorization', `Bearer ${t}`).send(body);
  const get = (path: string, t: string) => http().get(path).set('authorization', `Bearer ${t}`);
  const ago = (ms = 0) => new Date(Date.now() - ms).toISOString();

  async function newUser(cid: string, token: string, role: RoleValue, homeProjectId: string | null) {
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
    return { id: user.id, token: forgeAccess(token, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: 'device-x' }) };
  }

  const makeAsset = async (body: Record<string, unknown> = {}) =>
    (await post('/assets', { name: 'Drill', unitPrice: '250.5', totalQty: 5, ...body }, sm.token).expect(201)).body;
  const assign = (assetId: string, body: Record<string, unknown> = {}, t = sm.token) =>
    post(`/assets/${assetId}/assign`, { qty: 3, projectId, issuedAt: ago(2 * HOUR), ...body }, t);
  const giveBack = (id: string, body: Record<string, unknown> = {}, t = sm.token) =>
    post(`/assets/assignments/${id}/return`, { returnedAt: ago(HOUR), condition: 'GOOD', ...body }, t);
  const one = async (assetId: string) => (await get(`/assets/${assetId}`, sm.token).expect(200)).body;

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
    sm = await newUser(companyId, founderToken, 'STORES_MANAGER', projectId);
    sk = await newUser(companyId, founderToken, 'STOREKEEPER', projectId);
  });

  it('assign 3 of 5 -> available 2; assign 3 more -> 409 with available 2', async () => {
    const asset = await makeAsset();
    expect(asset).toMatchObject({ totalQty: 5, outstandingQty: 0, lostQty: 0, availableQty: 5, value: '1252.5' });

    const a = (await assign(asset.id).expect(201)).body;
    expect(a).toMatchObject({ qty: 3, projectId, projectName: 'Site A', returnedAt: null, condition: null });
    expect(await one(asset.id)).toMatchObject({ outstandingQty: 3, availableQty: 2 });

    const refused = await assign(asset.id).expect(409);
    expect(refused.body.code).toBe(ERROR_CODES.ASSET_INSUFFICIENT_QTY);
    expect(refused.body.details).toMatchObject({ available: 2 });
    expect(await ctx.owner.assetAssignment.count({ where: { assetId: asset.id } })).toBe(1);
  });

  it('a person-only assignment works; a project must exist and be active', async () => {
    const asset = await makeAsset();
    await assign(asset.id, { projectId: undefined, personName: 'Omar', qty: 1 }).expect(201);
    await ctx.owner.project.update({ where: { id: projectId }, data: { status: 'ARCHIVED' } });
    expect((await assign(asset.id, { qty: 1 }).expect(409)).body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
    await assign(asset.id, { qty: 1, projectId: '00000000-0000-4000-8000-000000000000' }).expect(404);
  });

  it('return GOOD -> available back to 5; return LOST of 1 -> available 4, value (5-1) x price', async () => {
    const asset = await makeAsset();
    const a = (await assign(asset.id).expect(201)).body;
    await giveBack(a.id, { condition: 'GOOD' }).expect(201);
    expect(await one(asset.id)).toMatchObject({ outstandingQty: 0, availableQty: 5, lostQty: 0 });

    const b = (await assign(asset.id, { qty: 1 }).expect(201)).body;
    const returned = (await giveBack(b.id, { condition: 'LOST' }).expect(201)).body;
    expect(returned).toMatchObject({ condition: 'LOST', returnedById: sm.id, returnedByName: 'STORES_MANAGER user' });

    const detail = await one(asset.id);
    expect(detail).toMatchObject({ totalQty: 5, outstandingQty: 0, lostQty: 1, availableQty: 4, value: '1002' });
    expect(detail.byCondition).toEqual({ GOOD: 3, NEEDS_MAINTENANCE: 0, DAMAGED: 0, LOST: 1 });
    expect(detail.assignments).toHaveLength(2);
    expect(detail.assignments[0]).toMatchObject({ issuedByName: 'STORES_MANAGER user', projectName: 'Site A' });

    // NEEDS_MAINTENANCE and DAMAGED come back to available and are counted per condition.
    const c = (await assign(asset.id, { qty: 2 }).expect(201)).body;
    await giveBack(c.id, { condition: 'DAMAGED' }).expect(201);
    const after = await one(asset.id);
    expect(after).toMatchObject({ availableQty: 4, lostQty: 1 });
    expect(after.byCondition.DAMAGED).toBe(2);

    // The list carries the same figures (a storekeeper's is scoped, O4: "the asset scope" below).
    const list = (await get('/assets', sm.token).expect(200)).body;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: asset.id, availableQty: 4, value: '1002' });
  });

  it('two concurrent assigns of 3 against 5: one succeeds', async () => {
    const asset = await makeAsset();

    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let held!: () => void;
    const holding = new Promise<void>((r) => (held = r));
    const holder = ctx.owner.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "assets" WHERE "id" = ${asset.id}::uuid FOR UPDATE`;
        held();
        await released;
      },
      { timeout: 20_000 },
    );
    await holding;

    const pending = Promise.all([assign(asset.id).then((r) => r), assign(asset.id).then((r) => r)]);
    const start = Date.now();
    for (;;) {
      const rows = await ctx.owner.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND query LIKE '%FROM "assets"%FOR UPDATE%' AND query NOT LIKE '%pg_stat_activity%'`;
      if ((rows[0]?.n ?? 0n) >= 2n) break;
      if (Date.now() - start > 5_000) {
        release();
        await Promise.allSettled([holder, pending]);
        throw new Error('the two assigns never both parked on the asset lock');
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    release();
    await holder;
    const results = await pending;

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.code).toBe(ERROR_CODES.ASSET_INSUFFICIENT_QTY);
    expect(await ctx.owner.assetAssignment.count({ where: { assetId: asset.id } })).toBe(1);
  });

  describe('sent again under the same clientCommandId (D-246)', () => {
    const id = '7B1E8C1A-5D0B-4C8E-9B7A-2F1D3C4B5A69';

    it('an asset is made once: the second answer is that asset as it is now, in 200, and writes nothing', async () => {
      const made = await makeAsset({ clientCommandId: id });
      expect(made.id).toBe(id.toLowerCase());
      await assign(made.id).expect(201);
      await patch(`/assets/${made.id}`, { totalQty: 6 }, sm.token).expect(200);
      const again = (await post('/assets', { name: 'Drill', unitPrice: '250.5', totalQty: 5, clientCommandId: id.toLowerCase() }, sm.token).expect(200)).body;
      expect(again).toEqual({ ...made, totalQty: 6, outstandingQty: 3, availableQty: 3, value: '1503' });
      expect(await ctx.owner.asset.count({ where: { companyId } })).toBe(1);
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'ASSET_CREATED' } })).toBe(1);
    });

    it('two at once make one asset', async () => {
      const both = await Promise.all([1, 2].map(() => post('/assets', { name: 'Drill', unitPrice: '1', totalQty: 1, clientCommandId: id }, sm.token).then((r) => r)));
      expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
      expect(await ctx.owner.asset.count({ where: { companyId } })).toBe(1);
    });

    it('units are assigned once, also when none are left for a second time or the asset is inactive since', async () => {
      const asset = await makeAsset();
      const first = (await assign(asset.id, { clientCommandId: id }).expect(201)).body;
      await patch(`/assets/${asset.id}`, { active: false }, sm.token).expect(200);
      expect((await assign(asset.id, { clientCommandId: id }).expect(200)).body).toEqual(first);
      expect(await ctx.owner.assetAssignment.count({ where: { assetId: asset.id } })).toBe(1);
    });

    it('an id another company has used is refused, and says nothing of theirs', async () => {
      await makeAsset({ clientCommandId: id });
      const other = await makeTenant(app, ctx, 'asset-other');
      const osm = await newUser(other.companyId, other.token, 'STORES_MANAGER', other.projectId);
      const refused = await post('/assets', { name: 'X', unitPrice: '1', totalQty: 1, clientCommandId: id }, osm.token).expect(409);
      expect(refused.body.code).toBe(ERROR_CODES.SYNC_ID_CONFLICT);
      expect(JSON.stringify(refused.body)).not.toContain('Drill');
      expect(await ctx.owner.asset.count({ where: { companyId: other.companyId } })).toBe(0);
    });

    it('the id of one asset\'s assignment is no assignment of another', async () => {
      const [a, b] = [await makeAsset(), await makeAsset()];
      await assign(a.id, { clientCommandId: id }).expect(201);
      expect((await assign(b.id, { clientCommandId: id }).expect(409)).body.code).toBe(ERROR_CODES.SYNC_ID_CONFLICT);
    });

    it('a malformed id is 422, and a storekeeper is refused as before', async () => {
      // The second is hexadecimal in the right places but no uuid: as an asset's id, no route would take it.
      for (const bad of ['x', '7b1e8c1a-5d0b-0c8e-1b7a-2f1d3c4b5a69']) {
        await post('/assets', { name: 'X', unitPrice: '1', totalQty: 1, clientCommandId: bad }, sm.token).expect(422);
      }
      await post('/assets', { name: 'X', unitPrice: '1', totalQty: 1, clientCommandId: id }, sk.token).expect(403);
    });
  });

  it('double return -> 409 ASSET_ASSIGNMENT_RETURNED', async () => {
    const asset = await makeAsset();
    const a = (await assign(asset.id).expect(201)).body;
    await giveBack(a.id).expect(201);
    expect((await giveBack(a.id, { condition: 'LOST' }).expect(409)).body.code).toBe(ERROR_CODES.ASSET_ASSIGNMENT_RETURNED);
    expect(await one(asset.id)).toMatchObject({ lostQty: 0, availableQty: 5 });
  });

  it('lowering totalQty below outstanding + lost -> 409; raising and renaming work', async () => {
    const asset = await makeAsset();
    const a = (await assign(asset.id).expect(201)).body;
    const lost = (await assign(asset.id, { qty: 1 }).expect(201)).body;
    await giveBack(lost.id, { condition: 'LOST' }).expect(201);

    // outstanding 3 + lost 1 = 4
    const refused = await patch(`/assets/${asset.id}`, { totalQty: 3 }, sm.token).expect(409);
    expect(refused.body.code).toBe(ERROR_CODES.ASSET_QTY_BELOW_ASSIGNED);
    expect((await one(asset.id)).totalQty).toBe(5);

    const ok = (await patch(`/assets/${asset.id}`, { totalQty: 4, name: 'Hammer drill', unitPrice: '300' }, sm.token).expect(200)).body;
    expect(ok).toMatchObject({ name: 'Hammer drill', totalQty: 4, availableQty: 0, value: '900' });
    expect(a.qty).toBe(3);
  });

  it('an inactive asset refuses a new assignment (409 ASSET_INACTIVE) but still returns and lists', async () => {
    const asset = await makeAsset();
    const a = (await assign(asset.id, { qty: 2 }).expect(201)).body;
    const off = (await patch(`/assets/${asset.id}`, { active: false }, sm.token).expect(200)).body;
    expect(off.active).toBe(false);

    const refused = await assign(asset.id, { qty: 1 }).expect(409);
    expect(refused.body.code).toBe(ERROR_CODES.ASSET_INACTIVE);
    expect(await ctx.owner.assetAssignment.count({ where: { assetId: asset.id } })).toBe(1);

    await giveBack(a.id).expect(201);
    expect(await one(asset.id)).toMatchObject({ active: false, outstandingQty: 0, availableQty: 5 });
    const list = (await get('/assets', sk.token).expect(200)).body;
    expect(list).toEqual([expect.objectContaining({ id: asset.id, active: false })]);

    // Reactivating lets it be assigned again.
    await patch(`/assets/${asset.id}`, { active: true }, sm.token).expect(200);
    await assign(asset.id, { qty: 1 }).expect(201);
  });

  it('a return stores its own notes and keeps the issue notes', async () => {
    const asset = await makeAsset();
    const a = (await assign(asset.id, { notes: 'For the east wing' }).expect(201)).body;
    expect(a).toMatchObject({ notes: 'For the east wing', returnNotes: null });
    const back = (await giveBack(a.id, { condition: 'DAMAGED', notes: 'Chuck cracked' }).expect(201)).body;
    expect(back).toMatchObject({ notes: 'For the east wing', returnNotes: 'Chuck cracked' });
    const row = await ctx.owner.assetAssignment.findUniqueOrThrow({ where: { id: a.id } });
    expect(row).toMatchObject({ notes: 'For the east wing', returnNotes: 'Chuck cracked' });
    expect((await one(asset.id)).assignments[0]).toMatchObject({ notes: 'For the east wing', returnNotes: 'Chuck cracked' });
  });

  it('blank assignment notes are stored as null, as the asset fields and the return notes are', async () => {
    const asset = await makeAsset();
    for (const notes of ['', '   ']) {
      const made = (await assign(asset.id, { qty: 1, notes }).expect(201)).body;
      expect(made.notes).toBeNull();
      expect((await ctx.owner.assetAssignment.findUniqueOrThrow({ where: { id: made.id } })).notes).toBeNull();
    }
  });

  it('a blank category or notes is stored as null on create and update', async () => {
    const asset = await makeAsset({ category: '   ', notes: '' });
    expect(asset.category).toBeNull();
    let row = await ctx.owner.asset.findUniqueOrThrow({ where: { id: asset.id } });
    expect(row).toMatchObject({ category: null, notes: null });

    await patch(`/assets/${asset.id}`, { category: 'Power tools', notes: 'serviced' }, sm.token).expect(200);
    const cleared = (await patch(`/assets/${asset.id}`, { category: '', notes: '  ' }, sm.token).expect(200)).body;
    expect(cleared.category).toBeNull();
    row = await ctx.owner.asset.findUniqueOrThrow({ where: { id: asset.id } });
    expect(row).toMatchObject({ category: null, notes: null });
  });

  it('storekeeper reads but cannot write', async () => {
    const asset = await makeAsset();
    const a = (await assign(asset.id).expect(201)).body;
    await get('/assets', sk.token).expect(200);
    await get(`/assets/${asset.id}`, sk.token).expect(200);
    await post('/assets', { name: 'X', unitPrice: '1', totalQty: 1 }, sk.token).expect(403);
    await patch(`/assets/${asset.id}`, { name: 'Y' }, sk.token).expect(403);
    await patch(`/assets/${asset.id}`, { active: false }, sk.token).expect(403);
    await assign(asset.id, {}, sk.token).expect(403);
    await giveBack(a.id, {}, sk.token).expect(403);
  });

  it('cross-tenant: another company reads, assigns, returns and edits as NOT_FOUND', async () => {
    const asset = await makeAsset();
    const a = (await assign(asset.id, { qty: 1 }).expect(201)).body;
    const other = await makeTenant(app, ctx, 'asset-other');
    const osm = await newUser(other.companyId, other.token, 'STORES_MANAGER', other.projectId);

    await get(`/assets/${asset.id}`, osm.token).expect(404);
    await patch(`/assets/${asset.id}`, { name: 'Mine now' }, osm.token).expect(404);
    await post(`/assets/${asset.id}/assign`, { qty: 1, personName: 'Eve', issuedAt: ago(HOUR) }, osm.token).expect(404);
    await giveBack(a.id, {}, osm.token).expect(404);
    expect((await get('/assets', osm.token).expect(200)).body).toEqual([]);
    // A foreign project cannot be assigned to either.
    await assign(asset.id, { qty: 1, projectId: other.projectId }).expect(404);
  });

  // C23 (Task 4): the app role holds DELETE on assets (an asset import's undo), but an asset ever assigned keeps its
  // history: asset_assignments' foreign key (NO ACTION) refuses the delete, open or returned.
  it('an assigned asset cannot be deleted (FK)', async () => {
    const tenant = { companyId, userId: sm.id, role: 'STORES_MANAGER' as const, homeProjectId: projectId };
    const remove = (id: string) =>
      app.get(PrismaService).runInTenant(tenant, (db) => db.$executeRaw`DELETE FROM assets WHERE id = ${id}::uuid`);
    const assigned = await makeAsset();
    const open = (await assign(assigned.id, { qty: 1 }).expect(201)).body;
    expect((await pgRejection(remove(assigned.id))).code).toBe('23503');
    await giveBack(open.id).expect(201);
    expect((await pgRejection(remove(assigned.id))).code).toBe('23503');
    expect(await ctx.owner.asset.count({ where: { id: assigned.id } })).toBe(1);

    // Control: a never-assigned asset is deleted.
    const spare = await makeAsset({ name: 'Spare' });
    await expect(remove(spare.id)).resolves.toBe(1);
    expect(await ctx.owner.asset.count({ where: { id: spare.id } })).toBe(0);
  });

  /**
   * O4 (D-107, amends D-028): a STOREKEEPER or ACCOUNTANT sees an asset only through its assignments in their home
   * project, and only figures derived from those. Every figure below differs between the scoped and the full view.
   */
  describe('the asset scope (O4)', () => {
    let projectB: string;
    let drill: { id: string };
    let ladder: { id: string };
    let unused: { id: string };
    let ownIds: string[];
    let otherIds: string[];

    beforeEach(async () => {
      projectB = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
      drill = await makeAsset({ name: 'Drill', unitPrice: '100', totalQty: 20 });
      // Site A (the scoped users' home): 2 out, 1 back DAMAGED.
      const aOut = (await assign(drill.id, { qty: 2 }).expect(201)).body;
      const aBack = (await assign(drill.id, { qty: 1 }).expect(201)).body;
      await giveBack(aBack.id, { condition: 'DAMAGED' }).expect(201);
      // Site B: 3 out, 4 LOST, 5 back GOOD. A person: 1 out.
      const bOut = (await assign(drill.id, { qty: 3, projectId: projectB }).expect(201)).body;
      const bLost = (await assign(drill.id, { qty: 4, projectId: projectB }).expect(201)).body;
      await giveBack(bLost.id, { condition: 'LOST' }).expect(201);
      const bGood = (await assign(drill.id, { qty: 5, projectId: projectB }).expect(201)).body;
      await giveBack(bGood.id).expect(201);
      const person = (await assign(drill.id, { qty: 1, projectId: undefined, personName: 'Omar' }).expect(201)).body;
      ownIds = [aOut.id, aBack.id];
      otherIds = [bOut.id, bLost.id, bGood.id, person.id];
      // Only Site B holds the ladder; nobody holds the unused asset.
      ladder = await makeAsset({ name: 'Ladder', unitPrice: '40', totalQty: 4 });
      await assign(ladder.id, { qty: 1, projectId: projectB }).expect(201);
      unused = await makeAsset({ name: 'Unused', unitPrice: '1', totalQty: 1 });
    });

    const full = { totalQty: 20, outstandingQty: 6, lostQty: 4, availableQty: 10, value: '1600' };
    const fullConditions = { GOOD: 5, NEEDS_MAINTENANCE: 0, DAMAGED: 1, LOST: 4 };

    const expectScoped = async (token: string) => {
      const list = await get('/assets', token).expect(200);
      expect(list.body.map((a: { name: string }) => a.name)).toEqual(['Drill']);
      // The asset's own fields stay; the figures are Site A's; available and value (which need every project) are not served.
      expect(list.body[0]).toEqual({
        id: drill.id,
        name: 'Drill',
        category: null,
        unitPrice: '100',
        totalQty: 20,
        outstandingQty: 2,
        lostQty: 0,
        availableQty: null,
        value: null,
        active: true,
      });

      const one = await get(`/assets/${drill.id}`, token).expect(200);
      expect(one.body).toMatchObject({ outstandingQty: 2, lostQty: 0, availableQty: null, value: null });
      expect(one.body.byCondition).toEqual({ GOOD: 0, NEEDS_MAINTENANCE: 0, DAMAGED: 1, LOST: 0 });
      expect(one.body.assignments.map((a: { id: string }) => a.id).sort()).toEqual([...ownIds].sort());
      for (const text of [list.text, one.text]) {
        expect(otherIds.filter((id) => text.includes(id))).toEqual([]);
        expect(text).not.toContain(projectB);
        expect(text).not.toContain('Site B');
        expect(text).not.toContain('Omar');
      }

      // No assignment in Site A: the asset reads as missing, the same answer as another company's.
      for (const id of [ladder.id, unused.id]) {
        const res = await get(`/assets/${id}`, token).expect(404);
        expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
      }
    };

    it('a project-1 storekeeper sees a two-project asset with only its project-1 assignment', async () => {
      await expectScoped(sk.token);
    });

    it('an ACCOUNTANT of project 1 sees the same, and only that', async () => {
      const accountant = await newUser(companyId, founderToken, 'ACCOUNTANT', projectId);
      await expectScoped(accountant.token);
    });

    it('MANAGEMENT and the STORES_MANAGER still see every asset, every assignment and the full figures', async () => {
      const mgmt = await newUser(companyId, founderToken, 'MANAGEMENT', projectId);
      for (const token of [mgmt.token, sm.token]) {
        const list = await get('/assets', token).expect(200);
        expect(list.body.map((a: { name: string }) => a.name)).toEqual(['Drill', 'Ladder', 'Unused']);
        expect(list.body[0]).toMatchObject(full);
        const one = await get(`/assets/${drill.id}`, token).expect(200);
        expect(one.body).toMatchObject(full);
        expect(one.body.byCondition).toEqual(fullConditions);
        expect(one.body.assignments.map((a: { id: string }) => a.id).sort()).toEqual([...ownIds, ...otherIds].sort());
        await get(`/assets/${ladder.id}`, token).expect(200);
        await get(`/assets/${unused.id}`, token).expect(200);
      }
    });

    it('the stores manager\'s writes still judge every project: assigning past what is free is refused at the full figure', async () => {
      const refused = await assign(drill.id, { qty: 11 }).expect(409);
      expect(refused.body.details).toMatchObject({ available: 10 });
    });
  });

  it('every write is audited', async () => {
    const asset = await makeAsset();
    await patch(`/assets/${asset.id}`, { notes: 'serviced' }, sm.token).expect(200);
    const a = (await assign(asset.id, { qty: 1 }).expect(201)).body;
    await giveBack(a.id).expect(201);
    const actions = (await ctx.owner.auditLog.findMany({ where: { companyId }, select: { action: true } })).map((r) => r.action);
    for (const action of ['ASSET_CREATED', 'ASSET_UPDATED', 'ASSET_ASSIGNED', 'ASSET_RETURNED']) {
      expect(actions).toContain(action);
    }
  });

  describe('opt-in pages (M15 Task 13, C12, D-129)', () => {
    /** Assets made with the admin client. Each name is used three times, so the id tie-break orders within a name. */
    const seed = async (cid: string, n: number, prefix: string) => {
      const data = Array.from({ length: n }, (_, i) => ({
        id: randomUUID() as string,
        companyId: cid,
        name: `${prefix} ${String(i % Math.ceil(n / 3)).padStart(3, '0')}`,
        unitPrice: '10',
        totalQty: 1,
      }));
      await ctx.owner.asset.createMany({ data });
      return data.map((a) => a.id);
    };
    const pageAll = async (token: string, limit: number) => {
      const seen: string[] = [];
      const sizes: number[] = [];
      let cursor: string | null = null;
      do {
        const path: string = `/assets?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
        const page = assetPageSchema.parse((await get(path, token).expect(200)).body);
        sizes.push(page.assets.length);
        seen.push(...page.assets.map((a) => a.id));
        cursor = page.nextCursor;
      } while (cursor !== null);
      return { seen, sizes };
    };

    it('pages through 120 assets in 3 pages with no gap or repeat, in the unpaged order, and never another company\'s', async () => {
      const ids = await seed(companyId, 120, 'Asset');
      const other = await makeTenant(app, ctx, 'asset-pages');
      const foreign = await seed(other.companyId, 5, 'Foreign');

      const { seen, sizes } = await pageAll(sm.token, 50);
      expect(sizes).toEqual([50, 50, 20]);
      expect(new Set(seen).size).toBe(120);
      expect([...seen].sort()).toEqual([...ids].sort());
      expect(seen.filter((id) => foreign.includes(id))).toEqual([]);
      // Fix round 1 (I2): (name, id) ascending, the same order as the unpaged list, so the screen stays A to Z.
      const all = assetListSchema.parse((await get('/assets', sm.token).expect(200)).body);
      expect(seen).toEqual(all.map((a) => a.id));
      const names = new Map(all.map((a) => [a.id, a.name]));
      for (let i = 1; i < seen.length; i += 1) {
        if (names.get(seen[i - 1]!) === names.get(seen[i]!)) expect(seen[i - 1]! < seen[i]!).toBe(true);
      }
    });

    it('a cursor alone pages at 50; a page boundary inside a long Arabic name holds', async () => {
      await seed(companyId, 60, 'Asset');
      const long = 'ب'.repeat(120);
      const first = (await makeAsset({ name: long })) as { id: string };
      const second = (await makeAsset({ name: long })) as { id: string };
      const one = assetPageSchema.parse((await get('/assets?limit=1', sm.token).expect(200)).body);
      const rest = assetPageSchema.parse((await get(`/assets?cursor=${encodeURIComponent(one.nextCursor!)}`, sm.token).expect(200)).body);
      expect(rest.assets).toHaveLength(50);
      expect(rest.nextCursor).not.toBeNull();
      // Arabic sorts after the Latin names: the last two, split across pages of one.
      const { seen } = await pageAll(sm.token, 1);
      expect(seen.slice(-2).sort()).toEqual([first.id, second.id].sort());
      expect(seen).toHaveLength(62);
    });

    it('limit 101 is 422', async () => {
      const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const forged = [
        b64(['x', 'y']),
        // Fix round 1 (I1): well formed, but values the database would refuse with a 500.
        b64([3_000_000_000]),
        b64(['a\u0000b', randomUUID()]),
        b64(['\ud800', randomUUID()]),
        b64(['x'.repeat(121), randomUUID()]),
      ];
      for (const query of ['limit=101', 'limit=0', 'limit=abc', 'cursor=not-a-cursor', ...forged.map((c) => `cursor=${c}`)]) {
        const res = await get(`/assets?${query}`, sm.token).expect(422);
        expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      }
    });

    it('no limit or cursor gives today\'s shape: the bare array, by name', async () => {
      await makeAsset({ name: 'Zeta' });
      await makeAsset({ name: 'Alpha' });
      const res = await get('/assets?unrelated=1', sm.token).expect(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(assetListSchema.parse(res.body).map((a) => a.name)).toEqual(['Alpha', 'Zeta']);
    });

    it('a scoped STOREKEEPER\'s pages hold only their project\'s assets, with the scoped figures', async () => {
      const held = await makeAsset({ name: 'Held' });
      await assign(held.id, { qty: 1 }).expect(201);
      // Fix round 1 (M8): assigned, but only to another project of the same company.
      const elsewhere = await makeAsset({ name: 'Elsewhere' });
      const projectB = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
      await assign(elsewhere.id, { qty: 1, projectId: projectB }).expect(201);
      await seed(companyId, 3, 'Unheld');
      const page = assetPageSchema.parse((await get('/assets?limit=10', sk.token).expect(200)).body);
      expect(page).toEqual({
        assets: [{ id: held.id, name: 'Held', category: null, unitPrice: '250.5', totalQty: 5, outstandingQty: 1, lostQty: 0, availableQty: null, value: null, active: true }],
        nextCursor: null,
      });
      // The stores manager's page does hold it.
      const full = assetPageSchema.parse((await get('/assets?limit=10', sm.token).expect(200)).body);
      expect(full.assets.map((a) => a.id)).toContain(elsewhere.id);
    });
  });

  it('a return before the day of hand-out is 422 on returnedAt; the same day is taken at any hour (D-236)', async () => {
    const asset = await makeAsset();
    const a = (await assign(asset.id).expect(201)).body;
    const refused = await giveBack(a.id, { returnedAt: ago(72 * HOUR) }).expect(422);
    expect(refused.body.details.fields).toEqual([{ path: 'returnedAt', code: 'custom' }]);
    expect(await one(asset.id)).toMatchObject({ outstandingQty: 3 });
    await giveBack(a.id, { returnedAt: a.issuedAt }).expect(201);
  });
});
