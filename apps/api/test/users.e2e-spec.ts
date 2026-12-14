import request from 'supertest';
import type { Response } from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, createdUserSchema, userChangeSchema, userListSchema, userSchema, type RoleValue } from '@raseed/shared';
import { AuthService } from '../src/auth/auth.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { raceOnCompanyLock } from './helpers/company-lock';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';

describe('/users', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let founderId: string;
  let founderEmail: string;
  let projectId: string;
  let token: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object = {}, t = token) =>
    http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const get = (path: string, t = token) => http().get(path).set('authorization', `Bearer ${t}`);
  const patch = (path: string, body: object, t = token) =>
    http().patch(path).set('authorization', `Bearer ${t}`).send(body);

  async function signup(slug: string) {
    const email = `${slug}@example.com`;
    const res = await http()
      .post('/auth/signup')
      .send({ companyName: `Company ${slug}`, name: `Founder ${slug}`, email, password: PASSWORD, locale: 'en' })
      .expect(201);
    return { email, companyId: res.body.company.id as string, userId: res.body.user.id as string };
  }

  function login(identifier: string, password = PASSWORD, deviceId = 'device-founder') {
    return http().post('/auth/login').send({ identifier, password, deviceId });
  }

  const newUser = (k: string, extra: object = {}) => ({
    name: `User ${k}`,
    email: `${k}@example.com`,
    role: 'STOREKEEPER',
    homeProjectId: projectId,
    ...extra,
  });

  /** A user made with the admin client, plus a token the interceptor accepts for it. */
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

  const activeIn = (id: string) => ctx.owner.user.count({ where: { homeProjectId: id, active: true } });
  const audits = (action: string) => ctx.owner.auditLog.findMany({ where: { action, companyId } });

  beforeEach(async () => {
    await resetDb(ctx);
    const f = await signup('founder');
    companyId = f.companyId;
    founderId = f.userId;
    founderEmail = f.email;
    token = (await login(founderEmail)).body.accessToken;
    // The first project homes the founder, which makes the token above stale (the
    // interceptor revalidates hpid), so log in again. The founder holds seat 1 of 3.
    const project = await post('/projects', { name: 'SYMPHONY' }).expect(201);
    projectId = project.body.id;
    token = (await login(founderEmail)).body.accessToken;
  });

  it('creates a user and returns a one-time temporary password', async () => {
    const res = await post('/users', newUser('keeper')).expect(201);
    expect(res.body.temporaryPassword).toMatch(/^\S{16,}$/);
    expect(res.body.temporaryPassword).not.toMatch(/[O0Il1]/);
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.user).toMatchObject({ role: 'STOREKEEPER', homeProjectId: projectId, active: true });
  });

  it('each user answer parses strictly with the shared schemas, for MANAGEMENT and a STORES_MANAGER (M15 Task 13, C8, D-129)', async () => {
    const created = createdUserSchema.parse((await post('/users', newUser('keeper')).expect(201)).body);
    const mgmt = userListSchema.parse((await get('/users').expect(200)).body);
    expect(mgmt.users.find((u) => u.id === created.user.id)).toHaveProperty('mfaEnrolled', false);
    const sm = userListSchema.parse((await get('/users', await userToken('STORES_MANAGER', projectId)).expect(200)).body);
    expect(sm.users.every((u) => !('mfaEnrolled' in u) && !('lastLoginIp' in u))).toBe(true);
    userChangeSchema.parse((await patch(`/users/${created.user.id}`, { name: 'Keeper Renamed' }).expect(200)).body);
    userChangeSchema.parse((await post(`/users/${created.user.id}/deactivate`).expect(201)).body);
    userChangeSchema.parse((await post(`/users/${created.user.id}/reactivate`).expect(201)).body);
    expect(userSchema.safeParse({ ...created.user, passwordHash: 'x' }).success).toBe(false);
  });

  it('lets the new user log in with the temporary password', async () => {
    const created = await post('/users', newUser('keeper')).expect(201);
    const res = await login('keeper@example.com', created.body.temporaryPassword, 'device-keeper').expect(200);
    expect(res.body.user.id).toBe(created.body.user.id);
  });

  it('never returns the temporary password again, nor writes it to the audit trail', async () => {
    const created = await post('/users', newUser('keeper')).expect(201);
    const fetched = await get('/users').expect(200);
    expect(JSON.stringify(fetched.body)).not.toContain(created.body.temporaryPassword);
    const rows = await ctx.owner.auditLog.findMany({ where: { companyId } });
    expect(JSON.stringify(rows)).not.toContain(created.body.temporaryPassword);
  });

  it('rejects a user with no homeProjectId with HOME_PROJECT_REQUIRED', async () => {
    const { homeProjectId: _omit, ...body } = newUser('keeper');
    const res = await post('/users', body).expect(422);
    expect(res.body.code).toBe(ERROR_CODES.HOME_PROJECT_REQUIRED);
    expect(await ctx.owner.user.count({ where: { companyId } })).toBe(1);
  });

  describe('globally unique contacts', () => {
    let other: { email: string; userId: string };
    beforeEach(async () => {
      other = await signup('other');
      await ctx.owner.user.update({ where: { id: other.userId }, data: { phone: '+254700000001' } });
    });

    it('rejects an email already taken in another company with EMAIL_TAKEN, revealing nothing else', async () => {
      const res = await post('/users', newUser('x', { email: other.email })).expect(409);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.EMAIL_TAKEN });
      expect(await ctx.owner.user.count({ where: { companyId } })).toBe(1);
    });

    it('rejects an email taken in the same company with the same plain code', async () => {
      const res = await post('/users', newUser('x', { email: founderEmail })).expect(409);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.EMAIL_TAKEN });
    });

    it('rejects a phone taken in another company with PHONE_TAKEN', async () => {
      const { email: _e, ...rest } = newUser('x');
      const res = await post('/users', { ...rest, phone: '+254700000001' }).expect(409);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.PHONE_TAKEN });
    });

    it('names the phone when the email is free but the phone is taken, and keeps no half-created user', async () => {
      const res = await post('/users', newUser('x', { phone: '+254700000001' })).expect(409);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.PHONE_TAKEN });
      expect(await ctx.owner.user.count({ where: { companyId } })).toBe(1);
    });
  });

  it('reports seat usage per project', async () => {
    await post('/users', newUser('keeper')).expect(201);
    expect((await get('/users').expect(200)).body.seats).toEqual({ used: 2, total: 3 });
    expect((await get(`/users?projectId=${projectId}`).expect(200)).body.users).toHaveLength(2);
  });

  it('counts extraSeats toward the project total', async () => {
    await ctx.owner.project.update({ where: { id: projectId }, data: { extraSeats: 1 } });
    for (const k of ['a', 'b', 'c']) await post('/users', newUser(k)).expect(201);
    expect((await get('/users').expect(200)).body.seats).toEqual({ used: 4, total: 4 });
    const res = await post('/users', newUser('d')).expect(409);
    expect(res.body.code).toBe(ERROR_CODES.SEAT_LIMIT);
  });

  it('refuses a fourth user with SEAT_LIMIT', async () => {
    await post('/users', newUser('a')).expect(201);
    await post('/users', newUser('b')).expect(201);
    const res = await post('/users', newUser('c')).expect(409);
    expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.SEAT_LIMIT, details: { projectId, used: 3, total: 3 } });
    expect(await activeIn(projectId)).toBe(3);
  });

  it('frees the seat on deactivation and allows a replacement', async () => {
    const a = await post('/users', newUser('a')).expect(201);
    await post('/users', newUser('b')).expect(201);
    await post(`/users/${a.body.user.id}/deactivate`).expect(201);
    expect((await get('/users').expect(200)).body.seats).toEqual({ used: 2, total: 3 });
    await post('/users', newUser('c')).expect(201);
    expect(await activeIn(projectId)).toBe(3);
  });

  it('refuses to reactivate a user when the project is full', async () => {
    const a = await post('/users', newUser('a')).expect(201);
    await post(`/users/${a.body.user.id}/deactivate`).expect(201);
    await post('/users', newUser('b')).expect(201);
    await post('/users', newUser('c')).expect(201);
    const res = await post(`/users/${a.body.user.id}/reactivate`).expect(409);
    expect(res.body.code).toBe(ERROR_CODES.SEAT_LIMIT);
    expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: a.body.user.id } })).active).toBe(false);
  });

  it('reactivates into a free seat', async () => {
    const a = await post('/users', newUser('a')).expect(201);
    await post(`/users/${a.body.user.id}/deactivate`).expect(201);
    const res = await post(`/users/${a.body.user.id}/reactivate`).expect(201);
    expect(res.body.user.active).toBe(true);
  });

  describe('archived projects', () => {
    it('refuses to add a user to an ARCHIVED project with PROJECT_ARCHIVED', async () => {
      await ctx.owner.project.update({ where: { id: projectId }, data: { status: 'ARCHIVED' } });
      const res = await post('/users', newUser('a')).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
      expect(await ctx.owner.user.count({ where: { companyId } })).toBe(1);
    });

    it('does not lock out a user already homed in an archived project, who can move to an active one', async () => {
      const created = await post('/users', newUser('a')).expect(201);
      const second = await ctx.owner.project.create({ data: { companyId, name: 'OSTREA' } });
      await ctx.owner.project.update({ where: { id: projectId }, data: { status: 'ARCHIVED' } });

      await login('a@example.com', created.body.temporaryPassword, 'device-a').expect(200);
      const moved = await patch(`/users/${created.body.user.id}`, { homeProjectId: second.id }).expect(200);
      expect(moved.body.user.homeProjectId).toBe(second.id);
    });

    it('refuses to move a user into an ARCHIVED project', async () => {
      const created = await post('/users', newUser('a')).expect(201);
      const second = await ctx.owner.project.create({ data: { companyId, name: 'OSTREA', status: 'ARCHIVED' } });
      const res = await patch(`/users/${created.body.user.id}`, { homeProjectId: second.id }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
    });
  });

  describe('reassignment', () => {
    it('refuses a move into a full project with SEAT_LIMIT', async () => {
      const second = await ctx.owner.project.create({ data: { companyId, name: 'OSTREA' } });
      for (const k of ['x', 'y', 'z']) {
        await ctx.owner.user.create({
          data: { companyId, homeProjectId: second.id, role: 'STOREKEEPER', name: k, email: `${k}@example.com`, passwordHash: 'h' },
        });
      }
      const created = await post('/users', newUser('a')).expect(201);
      const res = await patch(`/users/${created.body.user.id}`, { homeProjectId: second.id }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.SEAT_LIMIT);
      expect(await activeIn(second.id)).toBe(3);
    });

    it('counts a same-project "move" as taking no new seat, even when the project is full', async () => {
      const a = await post('/users', newUser('a')).expect(201);
      await post('/users', newUser('b')).expect(201);
      expect(await activeIn(projectId)).toBe(3);
      const res = await patch(`/users/${a.body.user.id}`, { homeProjectId: projectId, name: 'Renamed' }).expect(200);
      expect(res.body.user.name).toBe('Renamed');
      expect(res.body.reauthRequired).toBe(false);
    });

    it('tells the caller the user must sign in again, and the old token fails', async () => {
      const keeperToken = await userToken('STOREKEEPER', projectId);
      const keeper = await ctx.owner.user.findFirstOrThrow({ where: { companyId, role: 'STOREKEEPER' } });
      const res = await patch(`/users/${keeper.id}`, { role: 'ACCOUNTANT' }).expect(200);
      expect(res.body.reauthRequired).toBe(true);
      const stale = await get('/projects', keeperToken).expect(401);
      expect(stale.body.code).toBe(ERROR_CODES.UNAUTHENTICATED);
    });

    it('refuses a role change for a user with no home project, even to a company-wide role (Q1: every user takes a seat)', async () => {
      const noHome = await ctx.owner.user.create({
        data: { companyId, homeProjectId: null, role: 'MANAGEMENT', name: 'M2', email: 'm2@example.com', passwordHash: 'h' },
      });
      const res = await patch(`/users/${noHome.id}`, { role: 'STORES_MANAGER' }).expect(422);
      expect(res.body.code).toBe(ERROR_CODES.HOME_PROJECT_REQUIRED);
      await patch(`/users/${noHome.id}`, { name: 'Renamed' }).expect(200);
      const ok = await patch(`/users/${noHome.id}`, { role: 'STORES_MANAGER', homeProjectId: projectId }).expect(200);
      expect(ok.body.user.homeProjectId).toBe(projectId);
    });

    it('refuses to make a project-scoped role out of a user with no home project', async () => {
      const keeperLess = await ctx.owner.user.create({
        data: { companyId, homeProjectId: null, role: 'MANAGEMENT', name: 'M', email: 'm@example.com', passwordHash: 'h' },
      });
      const res = await patch(`/users/${keeperLess.id}`, { role: 'STOREKEEPER' }).expect(422);
      expect(res.body.code).toBe(ERROR_CODES.HOME_PROJECT_REQUIRED);
    });

    it('refuses to let a manager demote or deactivate themselves', async () => {
      await patch(`/users/${founderId}`, { role: 'STOREKEEPER' }).expect(403);
      await post(`/users/${founderId}/deactivate`).expect(403);
      const row = await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } });
      expect([row.role, row.active]).toEqual(['MANAGEMENT', true]);
    });

    it('refuses the same with the own id upper-cased (Task 9 review r1: compared on the row id, not the path)', async () => {
      // A second active manager, so LAST_MANAGEMENT cannot be what refuses: only the self-check can.
      await userToken('MANAGEMENT', projectId);
      const own = founderId.toUpperCase();
      const demote = await patch(`/users/${own}`, { role: 'STOREKEEPER' });
      expect({ status: demote.status, body: demote.body }).toEqual({ status: 403, body: { requestId: expect.any(String), code: ERROR_CODES.FORBIDDEN, details: { reason: 'SELF_CHANGE' } } });
      const deactivate = await post(`/users/${own}/deactivate`);
      expect({ status: deactivate.status, body: deactivate.body }).toEqual({ status: 403, body: { requestId: expect.any(String), code: ERROR_CODES.FORBIDDEN, details: { reason: 'SELF_CHANGE' } } });
      const row = await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } });
      expect([row.role, row.active]).toEqual(['MANAGEMENT', true]);
    });

    it('never leaves the company with no active MANAGEMENT when two managers act on each other at once', async () => {
      const secondToken = await userToken('MANAGEMENT', projectId);
      const second = await ctx.owner.user.findFirstOrThrow({
        where: { companyId, id: { not: founderId }, role: 'MANAGEMENT' },
      });

      // Park both requests on the company lock AFTER their interceptors have passed, so both
      // reach the guard with valid tokens: the interleaving a plain Promise.all only hits by
      // luck (a winner that commits first stales the loser's token and it gets a 401 instead).
      const results = await raceOnCompanyLock({
        owner: ctx.owner,
        companyId,
        waiters: 2,
        fire: () =>
          Promise.all([
            patch(`/users/${second.id}`, { role: 'STOREKEEPER' }),
            patch(`/users/${founderId}`, { role: 'STOREKEEPER' }, secondToken),
          ]),
      });

      expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
      const loser = results.find((r) => r.status === 403)!;
      expect(loser.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.FORBIDDEN, details: { reason: 'LAST_MANAGEMENT' } });
      expect(await ctx.owner.user.count({ where: { companyId, role: 'MANAGEMENT', active: true } })).toBe(1);
    });

    it('answers NOT_FOUND for a user in another company', async () => {
      const other = await signup('other');
      const res = await patch(`/users/${other.userId}`, { name: 'Hijacked' }).expect(404);
      expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
      expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: other.userId } })).name).toBe('Founder other');
    });
  });

  it('refuses user management to a STORES_MANAGER but lets them read the list', async () => {
    const t = await userToken('STORES_MANAGER', projectId);
    const target = await post('/users', newUser('a')).expect(201);
    await get('/users', t).expect(200);
    expect((await post('/users', newUser('b'), t).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
    await patch(`/users/${target.body.user.id}`, { name: 'Nope' }, t).expect(403);
    await post(`/users/${target.body.user.id}/deactivate`, {}, t).expect(403);
    await post(`/users/${target.body.user.id}/reactivate`, {}, t).expect(403);
  });

  it('MANAGEMENT sees last sign-in device and IP; STORES_MANAGER does not', async () => {
    const ua = 'Mozilla/5.0 (Linux; Android 13; SM-A515F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36';
    token = (await login(founderEmail).set('User-Agent', ua).expect(200)).body.accessToken;
    const lastSignIn = ['lastLoginDeviceId', 'lastLoginDevice', 'lastLoginIp', 'mfaEnrolled'];

    const managed = (await get(`/users?projectId=${projectId}`).expect(200)).body.users as Record<string, unknown>[];
    const founder = managed.find((u) => u.id === founderId)!;
    expect(founder).toMatchObject({ lastLoginDeviceId: 'device-founder', lastLoginDevice: 'Chrome 119 · Android' });
    expect(founder.lastLoginIp).toEqual(expect.stringMatching(/\d|:/));
    expect(founder.lastLoginAt).toEqual(expect.any(String));
    // M14 (D-110): whether two-step sign-in is on, for MANAGEMENT only.
    expect(managed.every((u) => u.mfaEnrolled === false)).toBe(true);
    await ctx.owner.user.update({ where: { id: founderId }, data: { mfaEnabled: true } });
    expect(((await get(`/users?projectId=${projectId}`).expect(200)).body.users as Record<string, unknown>[]).find((u) => u.id === founderId)!.mfaEnrolled).toBe(true);
    await ctx.owner.user.update({ where: { id: founderId }, data: { mfaEnabled: false } });

    const t = await userToken('STORES_MANAGER', projectId);
    const listed = (await get(`/users?projectId=${projectId}`, t).expect(200)).body.users as Record<string, unknown>[];
    expect(listed.length).toBeGreaterThan(0);
    for (const u of listed) {
      for (const key of lastSignIn) expect(u).not.toHaveProperty(key);
    }
    // The plain list keeps what it had: the time of the last sign-in.
    expect(listed.find((u) => u.id === founderId)!.lastLoginAt).toEqual(expect.any(String));
  });

  it('refuses the user routes to a STOREKEEPER entirely', async () => {
    const t = await userToken('STOREKEEPER', projectId);
    await get('/users', t).expect(403);
  });

  it('audits a role change with before and after', async () => {
    const created = await post('/users', newUser('a')).expect(201);
    await patch(`/users/${created.body.user.id}`, { role: 'ACCOUNTANT' }).expect(200);
    const [row] = await audits('USER_UPDATED');
    expect(row).toMatchObject({
      actorId: founderId,
      entity: 'User',
      entityId: created.body.user.id,
      before: { role: 'STOREKEEPER' },
      after: { role: 'ACCOUNTANT' },
    });
    expect(await audits('USER_CREATED')).toHaveLength(1);
  });

  it('audits deactivation and reactivation', async () => {
    const created = await post('/users', newUser('a')).expect(201);
    await post(`/users/${created.body.user.id}/deactivate`).expect(201);
    await post(`/users/${created.body.user.id}/reactivate`).expect(201);
    expect(await audits('USER_DEACTIVATED')).toHaveLength(1);
    expect(await audits('USER_REACTIVATED')).toHaveLength(1);
  });

  it('audits a logout', async () => {
    await post('/auth/logout').expect(204);
    const rows = await audits('USER_LOGGED_OUT');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorId: founderId, entity: 'User', entityId: founderId, deviceId: 'device-founder' });
    const user = await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } });
    expect(user.activeDeviceId).toBeNull();
  });

  it('audits a logout that has no live tenant context, from the context it opens itself', async () => {
    await app.get(AuthService).logout(founderId, companyId);
    const rows = await audits('USER_LOGGED_OUT');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorId: founderId, entityId: founderId });
  });

  it('never exposes passwordHash or sessionVersion through any user route', async () => {
    const created = await post('/users', newUser('a', { phone: '+254700000009' })).expect(201);
    const id = created.body.user.id;
    const bodies = [
      created.body,
      (await get('/users').expect(200)).body,
      (await patch(`/users/${id}`, { name: 'Renamed' }).expect(200)).body,
      (await post(`/users/${id}/deactivate`).expect(201)).body,
      (await post(`/users/${id}/reactivate`).expect(201)).body,
    ];
    for (const body of bodies) {
      const text = JSON.stringify(body);
      expect(text).not.toMatch(/passwordHash|sessionVersion|activeDeviceId|argon2/);
    }
  });

  // The seat half of HANDOVER 16's "limits enforced under concurrent requests" gate.
  it('rejects all but two of four concurrent user creations in a 3-seat project', async () => {
    // The project already holds one active user (the founder), so exactly two of the four win.
    //
    // All four are parked on the company lock before any of them counts the seats: a bare
    // fan-out from one client lets the first request finish its protected read -- usually its
    // whole transaction -- before the second arrives, and then passes with the lock deleted.
    const results = await raceOnCompanyLock({
      owner: ctx.owner,
      companyId,
      waiters: 4,
      fire: () =>
        Promise.allSettled(
          ['a', 'b', 'c', 'd'].map((k) =>
            request(app.getHttpServer())
              .post('/users')
              .set('authorization', `Bearer ${token}`)
              .send({ name: `User ${k}`, email: `seat-${k}@example.com`, role: 'STOREKEEPER', homeProjectId: projectId }),
          ),
        ),
    });
    const fulfilled = results.filter((r): r is PromiseFulfilledResult<Response> => r.status === 'fulfilled');
    expect(fulfilled).toHaveLength(4);
    const created = fulfilled.filter((r) => r.value.status === 201);
    const refused = fulfilled.filter((r) => r.value.status === 409);

    expect(created).toHaveLength(2);
    expect(refused).toHaveLength(2);
    expect(refused.every((r) => r.value.body.code === ERROR_CODES.SEAT_LIMIT)).toBe(true);
    // The load-bearing half: a service that inserted and then refused would pass the checks above.
    expect(await activeIn(projectId)).toBe(3);
    expect(await ctx.owner.user.count({ where: { companyId } })).toBe(3);
  });

  // Checklist 09's own shape (audit-09, T-09d): ten at once against the last free seat. Ten parked
  // requests hold ten pooled connections, so TEST_DATABASE_URL's connection_limit is 15 (.env.example, ci.yml).
  it('10 parallel adds at seat 2 of 3 give exactly 1 success', async () => {
    await post('/users', newUser('second')).expect(201);
    expect(await activeIn(projectId)).toBe(2);

    const keys = Array.from({ length: 10 }, (_, i) => `ten-${i}`);
    const results = await raceOnCompanyLock({
      owner: ctx.owner,
      companyId,
      waiters: 10,
      timeoutMs: 10_000,
      fire: () =>
        Promise.allSettled(
          keys.map((k) =>
            request(app.getHttpServer())
              .post('/users')
              .set('authorization', `Bearer ${token}`)
              .send(newUser(k)),
          ),
        ),
    });
    const fulfilled = results.filter((r): r is PromiseFulfilledResult<Response> => r.status === 'fulfilled');
    expect(fulfilled).toHaveLength(10);
    const statuses = fulfilled.map((r) => r.value.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(9);
    expect(fulfilled.filter((r) => r.value.status === 409).every((r) => r.value.body.code === ERROR_CODES.SEAT_LIMIT)).toBe(true);
    // The persisted half: without the company lock every request counts 2 and inserts.
    expect(await activeIn(projectId)).toBe(3);
    expect(await ctx.owner.user.count({ where: { companyId } })).toBe(3);
  });
});
