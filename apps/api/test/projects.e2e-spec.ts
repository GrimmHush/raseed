import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, Role, projectListSchema, projectSchema, type RoleValue } from '@raseed/shared';
import { PrismaService } from '../src/prisma/prisma.service';
import { ProjectsService } from '../src/projects/projects.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { raceOnCompanyLock } from './helpers/company-lock';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';

describe('/projects', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let founderId: string;
  let founderEmail: string;
  let token: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t = token) =>
    http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const get = (path: string, t = token) => http().get(path).set('authorization', `Bearer ${t}`);
  const patch = (path: string, body: object, t = token) =>
    http().patch(path).set('authorization', `Bearer ${t}`).send(body);

  async function signupAndLogin(slug: string) {
    const email = `${slug}@example.com`;
    const res = await http()
      .post('/auth/signup')
      .send({ companyName: `Company ${slug}`, name: `Founder ${slug}`, email, password: PASSWORD, locale: 'en' })
      .expect(201);
    return { email, companyId: res.body.company.id as string, userId: res.body.user.id as string };
  }

  async function login(email: string): Promise<string> {
    const res = await http()
      .post('/auth/login')
      .send({ identifier: email, password: PASSWORD, deviceId: 'device-founder' })
      .expect(200);
    return res.body.accessToken;
  }

  /** A user created with the admin client, plus an access token the interceptor will accept for it. */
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
    return forgeAccess(token, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: 'device-x' });
  }

  const setPlan = (planId: string) => ctx.owner.subscription.update({ where: { companyId }, data: { planId } });

  beforeEach(async () => {
    await resetDb(ctx);
    const f = await signupAndLogin('founder');
    companyId = f.companyId;
    founderId = f.userId;
    founderEmail = f.email;
    token = await login(founderEmail);
  });

  /**
   * Creating the first project gives the founder a home project, and the
   * interceptor revalidates that claim on every request, so the token that made
   * the call is stale straight afterwards. Callers that go on to use the founder
   * must log in again.
   */
  async function createProject(name: string, t = token) {
    const res = await post('/projects', { name }, t).expect(201);
    return res.body as { id: string; name: string };
  }

  it('creates the first project and assigns the founding MANAGEMENT user to it', async () => {
    const res = await post('/projects', { name: 'SYMPHONY' }).expect(201);
    const founder = await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } });
    expect(founder.homeProjectId).toBe(res.body.id);
  });

  it('does not reassign the founder when a second project is created', async () => {
    await setPlan('PROFESSIONAL');
    const first = await createProject('SYMPHONY');
    token = await login(founderEmail);
    const second = await createProject('OSTREA');
    const founder = await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } });
    expect(second.id).not.toBe(first.id);
    expect(founder.homeProjectId).toBe(first.id);
  });

  it('rejects a duplicate project name with PROJECT_NAME_TAKEN', async () => {
    await setPlan('PROFESSIONAL');
    await createProject('SYMPHONY');
    token = await login(founderEmail);
    const res = await post('/projects', { name: 'SYMPHONY' }).expect(409);
    expect(res.body.code).toBe(ERROR_CODES.PROJECT_NAME_TAKEN);
    expect(await ctx.owner.project.count({ where: { companyId } })).toBe(1);
  });

  it('refuses project creation to a STORES_MANAGER', async () => {
    const t = await userToken('STORES_MANAGER', null);
    const res = await post('/projects', { name: 'SYMPHONY' }, t).expect(403);
    expect(res.body.code).toBe(ERROR_CODES.FORBIDDEN);
    expect(await ctx.owner.project.count({ where: { companyId } })).toBe(0);
  });

  describe('scoping', () => {
    let a: string;
    let b: string;
    beforeEach(async () => {
      a = (await ctx.owner.project.create({ data: { companyId, name: 'A' } })).id;
      b = (await ctx.owner.project.create({ data: { companyId, name: 'B' } })).id;
    });

    it('lists only the home project for a STOREKEEPER', async () => {
      const t = await userToken('STOREKEEPER', a);
      const res = await get('/projects', t).expect(200);
      expect(res.body.projects.map((p: { id: string }) => p.id)).toEqual([a]);
    });

    it('lists only the home project for an ACCOUNTANT', async () => {
      const t = await userToken('ACCOUNTANT', b);
      const res = await get('/projects', t).expect(200);
      expect(res.body.projects.map((p: { id: string }) => p.id)).toEqual([b]);
    });

    it('lists every project for a STORES_MANAGER', async () => {
      const t = await userToken('STORES_MANAGER', null);
      const res = await get('/projects', t).expect(200);
      expect(res.body.projects.map((p: { id: string }) => p.id).sort()).toEqual([a, b].sort());
    });

    it('refuses a STOREKEEPER another project of the same company with FORBIDDEN', async () => {
      const t = await userToken('STOREKEEPER', a);
      await get(`/projects/${a}`, t).expect(200);
      const res = await get(`/projects/${b}`, t).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.FORBIDDEN);
    });

    it('withholds the company usage counter from a STOREKEEPER and an ACCOUNTANT', async () => {
      for (const role of ['STOREKEEPER', 'ACCOUNTANT'] as const) {
        const res = await get('/projects', await userToken(role, a)).expect(200);
        expect(res.body).not.toHaveProperty('usage');
        projectListSchema.parse(res.body);
      }
      const manager = await get('/projects', await userToken('STORES_MANAGER', null)).expect(200);
      expect(manager.body.usage).toEqual({ used: 2, max: 1, extraProjects: 0 });
      // M15 Task 13 (C8, D-129): both shapes parse strictly with the shared schema.
      projectListSchema.parse(manager.body);
    });

    it("never lists another company's projects, for any role", async () => {
      const other = await signupAndLogin('other-list');
      const foreign = await ctx.owner.project.createMany({
        data: [
          { companyId: other.companyId, name: 'Foreign 1' },
          { companyId: other.companyId, name: 'Foreign 2' },
        ],
      });
      expect(foreign.count).toBe(2);
      const tokens = [
        token,
        await userToken('STORES_MANAGER', null),
        await userToken('STOREKEEPER', a),
        await userToken('ACCOUNTANT', b),
      ];
      for (const t of tokens) {
        const res = await get('/projects', t).expect(200);
        const names = res.body.projects.map((p: { name: string }) => p.name);
        expect(names.filter((n: string) => n.startsWith('Foreign'))).toEqual([]);
        expect(names.length).toBeGreaterThan(0);
      }
    });

    it('returns the project usage beside the list', async () => {
      const res = await get('/projects').expect(200);
      expect(res.body.usage).toEqual({ used: 2, max: 1, extraProjects: 0 });
    });
  });

  it('returns 404, not 403, for another company project', async () => {
    const other = await signupAndLogin('other');
    const foreign = await ctx.owner.project.create({ data: { companyId: other.companyId, name: 'Foreign' } });
    const res = await get(`/projects/${foreign.id}`).expect(404);
    expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
    await patch(`/projects/${foreign.id}`, { name: 'Taken over' }).expect(404);
    await post(`/projects/${foreign.id}/archive`, {}).expect(404);
    const row = await ctx.owner.project.findUniqueOrThrow({ where: { id: foreign.id } });
    expect(row).toMatchObject({ name: 'Foreign', status: 'ACTIVE' });
  });

  it('rejects a non-uuid project id with VALIDATION_FAILED, not a 500', async () => {
    const res = await get('/projects/not-a-uuid');
    expect(res.status).toBeLessThan(500);
    expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('each project answer parses strictly with the shared schemas (M15 Task 13, C8, D-129)', async () => {
    const created = projectSchema.parse((await post('/projects', { name: 'SYMPHONY' }).expect(201)).body);
    expect(created).toMatchObject({ name: 'SYMPHONY', status: 'ACTIVE', version: 0 });
    token = await login(founderEmail);
    projectSchema.parse((await get(`/projects/${created.id}`).expect(200)).body);
    const updated = projectSchema.parse((await patch(`/projects/${created.id}`, { requireApprovalOverPlan: true, version: 0 }).expect(200)).body);
    expect(updated.version).toBe(1);
    expect(projectSchema.parse((await post(`/projects/${created.id}/archive`, {}).expect(201)).body).status).toBe('ARCHIVED');
    expect(projectSchema.safeParse({ ...updated, extra: 1 }).success).toBe(false);
  });

  it('frees a project slot when the project is archived', async () => {
    const first = await createProject('SYMPHONY');
    token = await login(founderEmail);
    const refused = await post('/projects', { name: 'OSTREA' }).expect(409);
    expect(refused.body.code).toBe(ERROR_CODES.PLAN_PROJECT_LIMIT);

    await post(`/projects/${first.id}/archive`, {}).expect(201);
    await post('/projects', { name: 'OSTREA' }).expect(201);
    expect(await ctx.owner.project.count({ where: { companyId, status: 'ACTIVE' } })).toBe(1);
  });

  it('rejects a PATCH against an archived project with PROJECT_ARCHIVED', async () => {
    const p = await createProject('SYMPHONY');
    token = await login(founderEmail);
    await post(`/projects/${p.id}/archive`, {}).expect(201);
    const res = await patch(`/projects/${p.id}`, { name: 'Renamed' }).expect(409);
    expect(res.body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
    expect((await ctx.owner.project.findUniqueOrThrow({ where: { id: p.id } })).name).toBe('SYMPHONY');
  });

  it('refuses to archive an already archived project with PROJECT_ARCHIVED', async () => {
    const p = await createProject('SYMPHONY');
    token = await login(founderEmail);
    await post(`/projects/${p.id}/archive`, {}).expect(201);
    const res = await post(`/projects/${p.id}/archive`, {}).expect(409);
    expect(res.body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
  });

  describe('restore (D-238)', () => {
    const DAY = 86_400_000;
    let p: string;
    const restore = (id = p, t = token) => post(`/projects/${id}/restore`, {}, t);
    const stored = (id = p) => ctx.owner.project.findUniqueOrThrow({ where: { id } });
    const activate = () =>
      ctx.owner.subscription.update({
        where: { companyId },
        data: { status: 'ACTIVE', trialEndsAt: null, periodEndsAt: new Date(Date.now() + 15 * DAY) },
      });
    const seat = (n: number, projectId = p) =>
      ctx.owner.user.createMany({
        data: Array.from({ length: n }, (_, i) => ({
          companyId,
          homeProjectId: projectId,
          role: 'STOREKEEPER' as const,
          name: `Seat ${i}`,
          email: `restore-${i}-${Math.random().toString(36).slice(2)}@example.com`,
          passwordHash: 'x',
        })),
      });
    const restoredAudits = () => ctx.owner.auditLog.findMany({ where: { companyId, action: 'PROJECT_RESTORED' } });

    beforeEach(async () => {
      p = (await ctx.owner.project.create({ data: { companyId, name: 'SYMPHONY', extraSeats: 2 } })).id;
      await post(`/projects/${p}/archive`, {}).expect(201);
    });

    it('in the trial it comes back with its extra seats, is audited, and takes the slot again', async () => {
      const body = projectSchema.parse((await restore().expect(201)).body);
      expect(body).toMatchObject({ id: p, name: 'SYMPHONY', status: 'ACTIVE', extraSeats: 2, version: 0 });
      const rows = await restoredAudits();
      expect(rows.map((r) => [r.entityId, r.before, r.after])).toEqual([
        [p, { status: 'ARCHIVED', extraSeats: 2 }, { status: 'ACTIVE', extraSeats: 2 }],
      ]);
      expect((await post('/projects', { name: 'OSTREA' }).expect(409)).body.code).toBe(ERROR_CODES.PLAN_PROJECT_LIMIT);
      // It takes changes again, and can be archived again.
      await patch(`/projects/${p}`, { storekeeperCanEnterPrices: true }).expect(200);
      await post(`/projects/${p}/archive`, {}).expect(201);
    });

    it('after the trial it comes back without extra seats', async () => {
      await activate();
      expect((await restore().expect(201)).body).toMatchObject({ status: 'ACTIVE', extraSeats: 0 });
      expect((await restoredAudits())[0]!.after).toEqual({ status: 'ACTIVE', extraSeats: 0 });
    });

    it('over the plan limit is PLAN_PROJECT_LIMIT and it stays archived', async () => {
      await ctx.owner.project.create({ data: { companyId, name: 'OSTREA' } });
      const res = await restore().expect(409);
      expect(res.body).toMatchObject({ code: ERROR_CODES.PLAN_PROJECT_LIMIT, details: { used: 1, max: 1 } });
      expect(await stored()).toMatchObject({ status: 'ARCHIVED', extraSeats: 2 });
      expect(await restoredAudits()).toEqual([]);
    });

    it('more active people than seats is SEAT_LIMIT: 5 fit with the extra seats of the trial and not after it', async () => {
      await seat(5);
      await activate();
      const res = await restore().expect(409);
      expect(res.body).toMatchObject({ code: ERROR_CODES.SEAT_LIMIT, details: { projectId: p, used: 5, total: 3 } });
      expect(await stored()).toMatchObject({ status: 'ARCHIVED', extraSeats: 2 });

      // People who are deactivated hold no seat.
      const two = await ctx.owner.user.findMany({ where: { homeProjectId: p }, take: 2, select: { id: true } });
      await ctx.owner.user.updateMany({ where: { id: { in: two.map((u) => u.id) } }, data: { active: false } });
      await restore().expect(201);
    });

    it('in the trial, the same five people fit and a sixth does not', async () => {
      await seat(6);
      expect((await restore().expect(409)).body).toMatchObject({ code: ERROR_CODES.SEAT_LIMIT, details: { used: 6, total: 5 } });
      const one = await ctx.owner.user.findFirstOrThrow({ where: { homeProjectId: p }, select: { id: true } });
      await ctx.owner.user.update({ where: { id: one.id }, data: { active: false } });
      await restore().expect(201);
    });

    it('a smaller plan waiting for the next payment counts: NEXT_PAYMENT_LIMIT; seats that waited for this project are forgotten', async () => {
      await setPlan('PROFESSIONAL');
      await activate();
      await ctx.owner.project.create({ data: { companyId, name: 'OSTREA' } });
      const card = { provider: 'paddle', subscriptionId: 'sub_restore' };
      await ctx.owner.providerSubscription.create({
        data: { companyId, ...card, customerId: 'ctm_restore', status: 'active', items: [], lastEventAt: new Date(), nextChanges: { planId: 'BASIC' } },
      });
      expect((await restore().expect(409)).body).toMatchObject({ code: ERROR_CODES.NEXT_PAYMENT_LIMIT, details: { used: 1, max: 1 } });
      expect((await stored()).status).toBe('ARCHIVED');

      // One extra seat was to stay from the next payment. It came back with none, so that payment must not add one.
      await ctx.owner.providerSubscription.updateMany({ where: card, data: { nextChanges: { seats: { [p]: 1 } } } });
      await restore().expect(201);
      expect((await ctx.owner.providerSubscription.findFirstOrThrow({ where: card })).nextChanges).toBeNull();
    });

    it('a read-only company is refused with SUBSCRIPTION_READ_ONLY', async () => {
      await ctx.owner.subscription.update({ where: { companyId }, data: { trialEndsAt: new Date(Date.now() - DAY) } });
      expect((await restore().expect(403)).body.code).toBe(ERROR_CODES.SUBSCRIPTION_READ_ONLY);
      expect((await stored()).status).toBe('ARCHIVED');
    });

    it('a project that is not archived is PROJECT_NOT_ARCHIVED', async () => {
      await restore().expect(201);
      expect((await restore().expect(409)).body.code).toBe(ERROR_CODES.PROJECT_NOT_ARCHIVED);
      expect(await restoredAudits()).toHaveLength(1);
    });

    it("another company's archived project is NOT_FOUND; a STORES_MANAGER and a STOREKEEPER are refused", async () => {
      const other = await signupAndLogin('other-restore');
      const foreign = await ctx.owner.project.create({ data: { companyId: other.companyId, name: 'Theirs', status: 'ARCHIVED' } });
      expect((await restore(foreign.id).expect(404)).body.code).toBe(ERROR_CODES.NOT_FOUND);
      expect((await stored(foreign.id)).status).toBe('ARCHIVED');
      for (const role of ['STORES_MANAGER', 'STOREKEEPER', 'ACCOUNTANT'] as const) {
        expect((await restore(p, await userToken(role, p)).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
      }
      expect((await stored()).status).toBe('ARCHIVED');
    });

    it('an open SUBSCRIPTION quote is voided when seats came back, and kept when none did', async () => {
      const checkout = async () => (await post('/billing/checkout', { planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body.id as string;
      const statusOf = async (id: string) => (await ctx.owner.invoice.findUniqueOrThrow({ where: { id } })).status;
      const priced = await checkout();
      await restore().expect(201);
      expect(await statusOf(priced)).toBe('VOID');

      await ctx.owner.project.update({ where: { id: p }, data: { extraSeats: 0 } });
      await post(`/projects/${p}/archive`, {}).expect(201);
      const same = await checkout();
      await restore().expect(201);
      expect(await statusOf(same)).toBe('OPEN');
    });

    it('two restores racing for one free slot: one wins, the other is PLAN_PROJECT_LIMIT', async () => {
      const q = (await ctx.owner.project.create({ data: { companyId, name: 'OSTREA', status: 'ARCHIVED' } })).id;
      const results = await raceOnCompanyLock({
        owner: ctx.owner,
        companyId,
        waiters: 2,
        fire: () => Promise.all([restore(p).then((r) => r), restore(q).then((r) => r)]),
      });
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.code).toBe(ERROR_CODES.PLAN_PROJECT_LIMIT);
      expect(await ctx.owner.project.count({ where: { companyId, status: 'ACTIVE' } })).toBe(1);
    });

    it('stock moves again after it, on the balance it had', async () => {
      const sm = await userToken('STORES_MANAGER', null);
      await restore().expect(201);
      const categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }, sm).expect(201)).body.id;
      const itemId = (await post('/catalog/items', { code: 'CEM-01', nameEn: 'Cement', categoryId, unit: 'bag' }, sm).expect(201)).body.id;
      const receipt = (qty: string) =>
        post('/movements/receipt', { projectId: p, itemId, qty, unitPrice: '800', occurredAt: new Date(Date.now() - 3_600_000).toISOString() }, sm);
      await receipt('10').expect(201);
      await post(`/projects/${p}/archive`, {}).expect(201);
      expect((await receipt('5').expect(409)).body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
      await restore().expect(201);
      await receipt('5').expect(201);
      const balance = await ctx.owner.itemBalance.findUniqueOrThrow({ where: { projectId_itemId: { projectId: p, itemId } } });
      expect([balance.qty.toFixed(0), balance.value.toFixed(0)]).toEqual(['15', '12000']);
    });
  });

  describe('PATCH roles (HANDOVER section 4)', () => {
    let p: string;
    beforeEach(async () => {
      p = (await ctx.owner.project.create({ data: { companyId, name: 'A' } })).id;
    });

    it('lets a STORES_MANAGER toggle the two project settings', async () => {
      const t = await userToken('STORES_MANAGER', null);
      const res = await patch(
        `/projects/${p}`,
        { storekeeperCanEnterPrices: true, requireApprovalOverPlan: true },
        t,
      ).expect(200);
      expect(res.body).toMatchObject({ storekeeperCanEnterPrices: true, requireApprovalOverPlan: true });
    });

    it('refuses a STORES_MANAGER the name and extra seats', async () => {
      const t = await userToken('STORES_MANAGER', null);
      await patch(`/projects/${p}`, { name: 'Renamed' }, t).expect(403);
      await patch(`/projects/${p}`, { extraSeats: 5 }, t).expect(403);
      expect(await ctx.owner.project.findUniqueOrThrow({ where: { id: p } })).toMatchObject({
        name: 'A',
        extraSeats: 0,
      });
    });

    it('refuses a STOREKEEPER any PATCH', async () => {
      const t = await userToken('STOREKEEPER', p);
      await patch(`/projects/${p}`, { storekeeperCanEnterPrices: true }, t).expect(403);
    });

    it('lets MANAGEMENT change the name and extra seats', async () => {
      const res = await patch(`/projects/${p}`, { name: 'Renamed', extraSeats: 2 }).expect(200);
      expect(res.body).toMatchObject({ name: 'Renamed', extraSeats: 2 });
    });

    describe('stale saves (O8, D-128)', () => {
      const stored = () => ctx.owner.project.findUniqueOrThrow({ where: { id: p } });

      it('two saves from the same version: 200 then 409 STALE_WRITE with the current row', async () => {
        const t = await userToken('STORES_MANAGER', null);
        const loaded = (await get('/projects', t).expect(200)).body.projects.find((x: { id: string }) => x.id === p);
        expect(loaded.version).toBe(0);
        // A STORES_MANAGER may send the version with the two settings: it is not a third field.
        const first = await patch(`/projects/${p}`, { storekeeperCanEnterPrices: true, version: loaded.version }, t).expect(200);
        expect(first.body).toMatchObject({ storekeeperCanEnterPrices: true, version: 1 });

        // The second save changes the other setting, so only the version condition can refuse it.
        const second = await patch(`/projects/${p}`, { requireApprovalOverPlan: true, version: loaded.version }, t).expect(409);
        expect(second.body).toMatchObject({
          code: ERROR_CODES.STALE_WRITE,
          details: { current: { id: p, name: 'A', storekeeperCanEnterPrices: true, requireApprovalOverPlan: false, version: 1 } },
        });
        expect(await stored()).toMatchObject({ requireApprovalOverPlan: false, version: 1 });
        const audits = await ctx.owner.auditLog.findMany({ where: { companyId, action: 'PROJECT_UPDATED' } });
        expect(audits).toHaveLength(1);
        // The version is a precondition, not a field: it is never audited.
        expect(audits[0]).toMatchObject({ before: { storekeeperCanEnterPrices: false }, after: { storekeeperCanEnterPrices: true } });
        expect(Object.keys(audits[0]!.after as object)).toEqual(['storekeeperCanEnterPrices']);
      });

      it('a save without version still succeeds (old client) and bumps the version', async () => {
        const res = await patch(`/projects/${p}`, { name: 'Renamed' }).expect(200);
        expect(res.body).toMatchObject({ name: 'Renamed', version: 1 });
        await patch(`/projects/${p}`, { requireApprovalOverPlan: true }).expect(200);
        expect(await stored()).toMatchObject({ name: 'Renamed', requireApprovalOverPlan: true, version: 2 });
      });

      it('a stale save that changes nothing is refused too, and writes nothing', async () => {
        await patch(`/projects/${p}`, { name: 'Renamed' }).expect(200);
        const res = await patch(`/projects/${p}`, { name: 'Renamed', version: 0 }).expect(409);
        expect(res.body).toMatchObject({ code: ERROR_CODES.STALE_WRITE, details: { current: { name: 'Renamed', version: 1 } } });
        expect((await patch(`/projects/${p}`, { name: 'Renamed', version: 1 }).expect(200)).body.version).toBe(1);
        expect(await stored()).toMatchObject({ version: 1 });
      });

      it('a PATCH racing an archive does not write to the archived project; it answers PROJECT_ARCHIVED', async () => {
        // The archive is held uncommitted: the PATCH's early read still sees ACTIVE, then its UPDATE waits on the row
        // and re-checks its WHERE against the archived row once the archive commits.
        let archived!: () => void;
        let release!: () => void;
        const archivedNow = new Promise<void>((resolve) => { archived = resolve; });
        const held = new Promise<void>((resolve) => { release = resolve; });
        const other = ctx.owner.$transaction(async (tx) => {
          await tx.project.update({ where: { id: p }, data: { status: 'ARCHIVED' } });
          archived();
          await held;
        }, { timeout: 15_000 });
        await archivedNow;

        const pending = patch(`/projects/${p}`, { name: 'Renamed', version: 0 }).then((res) => res);
        let waiting = 0;
        for (let i = 0; i < 250 && waiting < 1; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          const rows = await ctx.owner.$queryRaw<{ n: bigint }[]>`
            SELECT count(*)::bigint AS n FROM pg_stat_activity
            WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'
              AND ltrim(query) ILIKE 'UPDATE%' AND query LIKE '%"projects"%'`;
          waiting = Number(rows[0]!.n);
        }
        expect(waiting).toBe(1);
        release();
        await other;

        const res = await pending;
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: ERROR_CODES.PROJECT_ARCHIVED });
        expect(await stored()).toMatchObject({ name: 'A', status: 'ARCHIVED', version: 0 });
        expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'PROJECT_UPDATED' } })).toBe(0);
      });

      it('an archived project answers PROJECT_ARCHIVED, not STALE_WRITE', async () => {
        await ctx.owner.project.update({ where: { id: p }, data: { status: 'ARCHIVED' } });
        const res = await patch(`/projects/${p}`, { name: 'Renamed', version: 7 }).expect(409);
        expect(res.body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
      });
    });

    async function seatUsers(projectId: string, active: number, inactive = 0) {
      const rows = Array.from({ length: active + inactive }, (_, i) => ({
        companyId,
        homeProjectId: projectId,
        role: 'STOREKEEPER' as const,
        name: `Seat ${i}`,
        email: `seat-${projectId.slice(0, 6)}-${i}-${Math.random().toString(36).slice(2)}@example.com`,
        passwordHash: 'x',
        active: i < active,
      }));
      await ctx.owner.user.createMany({ data: rows });
    }

    it('refuses lowering extraSeats below the active users with EXTRA_SEATS_IN_USE and the usage', async () => {
      await ctx.owner.project.update({ where: { id: p }, data: { extraSeats: 2 } }); // 5 seats
      await seatUsers(p, 5);
      const res = await patch(`/projects/${p}`, { extraSeats: 1 }).expect(409);
      expect(res.body).toMatchObject({ code: ERROR_CODES.EXTRA_SEATS_IN_USE, details: { used: 5, total: 4 } });
      expect((await ctx.owner.project.findUniqueOrThrow({ where: { id: p } })).extraSeats).toBe(2);
    });

    it('allows lowering extraSeats to exactly the active users, and ignores deactivated users', async () => {
      await ctx.owner.project.update({ where: { id: p }, data: { extraSeats: 2 } });
      await seatUsers(p, 3, 2); // 3 active, 2 deactivated
      const res = await patch(`/projects/${p}`, { extraSeats: 0 }).expect(200);
      expect(res.body.extraSeats).toBe(0);
    });

    /**
     * Sends a PATCH while another transaction holds the company lock, waits until the PATCH is
     * observably parked on that lock, then lets `whileHeld` change the world inside the holder
     * before committing it. Whatever the PATCH decides afterwards was decided after the commit.
     */
    async function patchWhileLockHeld(
      body: object,
      whileHeld: (tx: Parameters<Parameters<typeof ctx.owner.$transaction>[0]>[0]) => Promise<void>,
    ) {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let held!: () => void;
      const heldLock = new Promise<void>((r) => (held = r));
      const holder = ctx.owner.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "companies" WHERE "id" = ${companyId}::uuid FOR NO KEY UPDATE`;
        held();
        await gate;
        await whileHeld(tx);
      });
      await heldLock;
      const pending = patch(`/projects/${p}`, body).then((r) => r);
      try {
        for (let i = 0; ; i++) {
          const rows = await ctx.owner.$queryRaw<{ n: bigint }[]>`
            SELECT count(*) AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND query LIKE '%FOR NO KEY UPDATE%' AND query NOT LIKE '%pg_stat_activity%'`;
          if ((rows[0]?.n ?? 0n) > 0n) break;
          if (i > 250) throw new Error('the PATCH never waited on the company lock');
          await new Promise((r) => setTimeout(r, 20));
        }
      } finally {
        release();
        // Settle both even when the poll threw, so nothing is left running or unhandled.
        await Promise.allSettled([holder, pending]);
      }
      await holder;
      return pending;
    }
    const addActiveUsers = (tx: { user: typeof ctx.owner.user }, projectId: string, count: number) =>
      tx.user.createMany({
        data: Array.from({ length: count }, (_, i) => ({
          companyId,
          homeProjectId: projectId,
          role: 'STOREKEEPER' as const,
          name: `Meanwhile ${i}`,
          email: `meanwhile-${i}-${Math.random().toString(36).slice(2)}@example.com`,
          passwordHash: 'x',
        })),
      });

    it('checks the reduction under the company lock, so a user added meanwhile is counted', async () => {
      await ctx.owner.project.update({ where: { id: p }, data: { extraSeats: 1 } }); // 4 seats
      await seatUsers(p, 3);
      // 3 active users fit in 3 seats, so a check that ran now, unlocked, would pass.
      const res = await patchWhileLockHeld({ extraSeats: 0 }, async (tx) => {
        await addActiveUsers(tx, p, 1);
      });
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: ERROR_CODES.EXTRA_SEATS_IN_USE, details: { used: 4, total: 3 } });
      expect((await ctx.owner.project.findUniqueOrThrow({ where: { id: p } })).extraSeats).toBe(1);
    });

    it('decides whether a PATCH is a reduction under the lock, not from a read taken before it', async () => {
      await ctx.owner.project.update({ where: { id: p }, data: { extraSeats: 1 } }); // 4 seats
      await seatUsers(p, 3);
      // Read before the lock, extraSeats 2 is a RAISE (1 to 2). While it waits, another admin raises
      // the project to 4 extra seats and fills them (7 users, 7 seats), so 2 is now a reduction that
      // leaves 7 users on 5 seats.
      const res = await patchWhileLockHeld({ extraSeats: 2 }, async (tx) => {
        await tx.project.update({ where: { id: p }, data: { extraSeats: 4 } });
        await addActiveUsers(tx, p, 4);
      });
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: ERROR_CODES.EXTRA_SEATS_IN_USE, details: { used: 7, total: 5 } });
      expect((await ctx.owner.project.findUniqueOrThrow({ where: { id: p } })).extraSeats).toBe(4);
    });

    it('maps a rename onto an existing name to PROJECT_NAME_TAKEN', async () => {
      await ctx.owner.project.create({ data: { companyId, name: 'Bb' } });
      const res = await patch(`/projects/${p}`, { name: 'Bb' }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.PROJECT_NAME_TAKEN);
    });
  });

  it('audits the creation with the project id and name', async () => {
    const p = await createProject('SYMPHONY');
    const rows = await ctx.owner.auditLog.findMany({ where: { companyId, action: 'PROJECT_CREATED' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entity: 'Project', entityId: p.id, actorId: founderId });
    expect(rows[0]!.after).toMatchObject({ name: 'SYMPHONY' });
  });

  it('audits the founder assignment, the settings change and the archive', async () => {
    const p = await createProject('SYMPHONY');
    token = await login(founderEmail);
    await patch(`/projects/${p.id}`, { storekeeperCanEnterPrices: true }).expect(200);
    await post(`/projects/${p.id}/archive`, {}).expect(201);
    const actions = (await ctx.owner.auditLog.findMany({ where: { companyId } })).map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining(['USER_HOME_PROJECT_ASSIGNED', 'PROJECT_UPDATED', 'PROJECT_ARCHIVED']),
    );
  });

  it('leaves no extra project or creation audit row when the plan limit refuses a creation', async () => {
    await createProject('SYMPHONY');
    token = await login(founderEmail);
    await post('/projects', { name: 'OSTREA' }).expect(409);
    expect(await ctx.owner.project.count({ where: { companyId } })).toBe(1);
    expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'PROJECT_CREATED' } })).toBe(1);
  });

  // Relocated here by pre-flight ruling F2. HANDOVER 5.4 names the mechanism and
  // 16 makes it a milestone gate, so it is proven in the task that owns the route.
  type Res = { status: number; body: { code?: string } };
  const settled = (promises: PromiseSettledResult<unknown>[]): Res[] =>
    promises.map((r) => {
      if (r.status !== 'fulfilled') throw new Error(`request rejected: ${String(r.reason)}`);
      return r.value as Res;
    });
  const race = (names: string[], t: string) =>
    Promise.allSettled(
      names.map((name) => request(app.getHttpServer()).post('/projects').set('authorization', `Bearer ${t}`).send({ name })),
    ).then(settled);

  it('rejects all but one of three concurrent project creations on BASIC', async () => {
    // BASIC allows 1 project; signup creates none. The caller is a MANAGEMENT user who
    // already has a home project (an archived one, which does not count against the
    // limit), so the winner does not reassign anyone and every loser reaches the lock
    // with a valid token. Using the founder here is racy: the winner's commit changes
    // the founder's homeProjectId, and a request that has not yet passed the
    // interceptor then gets 401 instead of 409 (covered separately below).
    const archived = await ctx.owner.project.create({ data: { companyId, name: 'Closed', status: 'ARCHIVED' } });
    const t = await userToken('MANAGEMENT', archived.id);

    // All three are parked on the company lock before any of them counts the projects: a bare
    // fan-out from one client lets the first request finish its protected read -- usually its
    // whole transaction -- before the second arrives, so the statuses come out right even with
    // the lock deleted, and the gate would be proven only at the transaction layer.
    const results = await raceOnCompanyLock({
      owner: ctx.owner,
      companyId,
      waiters: 3,
      fire: () => race(['Alpha', 'Beta', 'Gamma'], t),
    });
    const created = results.filter((r) => r.status === 201);
    const refused = results.filter((r) => r.status === 409);

    expect(created).toHaveLength(1);
    expect(refused).toHaveLength(2);
    expect(refused.map((r) => r.body.code)).toEqual([
      ERROR_CODES.PLAN_PROJECT_LIMIT,
      ERROR_CODES.PLAN_PROJECT_LIMIT,
    ]);
    // The row count is the assertion that matters: a service returning 409 AFTER
    // inserting passes a response-only check. Two rows: the archived one plus the winner.
    expect(await ctx.owner.project.count({ where: { companyId } })).toBe(2);
    expect(await ctx.owner.project.count({ where: { companyId, status: 'ACTIVE' } })).toBe(1);
  });

  it('creates exactly one project when the founder races three creations, whatever the losers read', async () => {
    const results = await race(['Alpha', 'Beta', 'Gamma'], token);
    const created = results.filter((r) => r.status === 201);

    expect(created).toHaveLength(1);
    // A loser is refused by the limit (409) or, if it reached the interceptor after the
    // winner committed, by the founder's now-stale homeProjectId claim (401). Never a 5xx,
    // never a second project.
    for (const r of results.filter((r) => r.status !== 201)) {
      expect([401, 409]).toContain(r.status);
      if (r.status === 409) expect(r.body.code).toBe(ERROR_CODES.PLAN_PROJECT_LIMIT);
    }
    expect(await ctx.owner.project.count({ where: { companyId } })).toBe(1);
    const founder = await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } });
    expect(founder.homeProjectId).toBe((created[0] as unknown as { body: { id: string } }).body.id);
  });

  it('assigns the founder exactly once when two creations race past the same null home project', async () => {
    await setPlan('PROFESSIONAL');
    // Driven through runInTenant against the service, not HTTP: the interceptor would
    // revalidate the founder's claim and could 401 a loser, which would make the contention
    // a matter of timing. Here both calls are handed homeProjectId: null, so both reach the
    // assignment with the stale value, and they serialise on the company lock.
    const prisma = app.get(PrismaService);
    const projects = app.get(ProjectsService);
    const asFounder = () => ({
      companyId,
      userId: founderId,
      role: Role.MANAGEMENT,
      homeProjectId: null,
    });
    const [one, two] = await Promise.all([
      prisma.runInTenant(asFounder(), () => projects.create({ name: 'Alpha' })),
      prisma.runInTenant(asFounder(), () => projects.create({ name: 'Beta' })),
    ]);
    expect(await ctx.owner.project.count({ where: { companyId } })).toBe(2);

    const founder = await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } });
    const assignments = await ctx.owner.auditLog.findMany({
      where: { companyId, action: 'USER_HOME_PROJECT_ASSIGNED' },
    });
    // One assignment, recorded truthfully: its target is where the founder actually is.
    expect(assignments).toHaveLength(1);
    expect(assignments[0]!.before).toEqual({ homeProjectId: null });
    expect(assignments[0]!.after).toEqual({ homeProjectId: founder.homeProjectId });
    expect([one.id, two.id]).toContain(founder.homeProjectId);
  });

  it('caps ENTERPRISE at 5 projects (M8)', async () => {
    await setPlan('ENTERPRISE');
    await createProject('P1');
    token = await login(founderEmail);
    for (const name of ['P2', 'P3', 'P4']) await createProject(name);
    expect(await ctx.owner.project.count({ where: { companyId } })).toBe(4);
    const res = await get('/projects').expect(200);
    expect(res.body.usage).toEqual({ used: 4, max: 5, extraProjects: 0 });
    await createProject('P5');
    await post('/projects', { name: 'P6' }).expect(409);
  });

  it('does not count an archived project against the project limit', async () => {
    await ctx.owner.project.create({ data: { companyId, name: 'Old', status: 'ARCHIVED' } });
    await post('/projects', { name: 'New' }).expect(201);
    expect(await ctx.owner.project.count({ where: { companyId } })).toBe(2);
  });
});
