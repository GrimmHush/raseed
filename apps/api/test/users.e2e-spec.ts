import request from 'supertest';
import type { Response } from 'supertest';
import { Logger, type INestApplication } from '@nestjs/common';
import { ERROR_CODES, createdUserSchema, userChangeSchema, userListSchema, userSchema, type RoleValue } from '@raseed/shared';
import { AuthService } from '../src/auth/auth.service';
import { EmailRegistry } from '../src/email/email.registry';
import * as templates from '../src/email/templates';
import { FakeEmailProvider } from '../src/email/fake.provider';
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

  /**
   * M27 (D-198, plan rulings 7 to 11): a user created with an email is mailed a set-password link, a reset link that
   * lives 72 hours; one without an email is created as before. EMAIL_PROVIDER=fake (test/setup-env.ts).
   */
  describe('the invite email (M27)', () => {
    let fake: FakeEmailProvider;
    const NEW_PASSWORD = 'a brand new passphrase 27';
    const inviteToken = (text: string): string => {
      const m = /\/reset-password\?token=([A-Za-z0-9_-]+)&invite=1/.exec(text);
      if (!m) throw new Error('no invite link');
      return m[1]!;
    };

    beforeEach(() => {
      const provider = app.get(EmailRegistry).provider();
      if (!(provider instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
      fake = provider;
      fake.sent.length = 0;
    });

    it('mails one invite to the new address, stores only the link digest, valid 72 hours, and says invited', async () => {
      const before = Date.now();
      const res = await post('/users', newUser('keeper', { locale: 'en' })).expect(201);
      expect(createdUserSchema.parse(res.body)).toEqual(res.body);
      expect(res.body.invited).toBe(true);
      expect(fake.sent).toHaveLength(1);
      const [mail] = fake.sent;
      expect(mail!.to).toBe('keeper@example.com');
      expect(mail!.subject).toBe('You have been invited to Raseed Stock by Company founder');
      const token = inviteToken(mail!.text);
      const rows = await ctx.owner.passwordResetToken.findMany({ where: { userId: res.body.user.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.usedAt).toBeNull();
      expect(rows[0]!.tokenHash).not.toContain(token);
      expect(rows[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      const lives = rows[0]!.expiresAt.getTime() - before;
      expect(lives).toBeGreaterThan(71.9 * 3_600_000);
      expect(lives).toBeLessThanOrEqual(72 * 3_600_000 + 60_000);
      // Plan ruling 9: the audit row says so, and holds neither the link nor the temporary password.
      const [created] = await audits('USER_CREATED');
      expect(created).toMatchObject({ entityId: res.body.user.id, after: { invited: true } });
      expect(JSON.stringify(await ctx.owner.auditLog.findMany({ where: { companyId } }))).not.toContain(token);
    });

    it('the link sets the password once, clears the forced change, and the user signs in with it', async () => {
      const res = await post('/users', newUser('keeper')).expect(201);
      const token = inviteToken(fake.sent[0]!.text);
      await http().post('/auth/reset-password').send({ token, newPassword: NEW_PASSWORD }).expect(204);
      const user = await ctx.owner.user.findUniqueOrThrow({ where: { id: res.body.user.id } });
      expect(user.mustChangePassword).toBe(false);
      await login('keeper@example.com', NEW_PASSWORD, 'device-keeper').expect(200);
      // The temporary password no longer works, and the link is spent.
      await login('keeper@example.com', res.body.temporaryPassword, 'device-keeper').expect(401);
      const again = await http().post('/auth/reset-password').send({ token, newPassword: `${NEW_PASSWORD} again` }).expect(400);
      expect(again.body.code).toBe(ERROR_CODES.RESET_LINK_INVALID);
    });

    it('a user without an email gets no invite, no link, and invited false', async () => {
      const { email: _none, ...noEmail } = newUser('phone-only', { phone: '+254700000099' });
      const res = await post('/users', noEmail).expect(201);
      expect(res.body.invited).toBe(false);
      expect(fake.sent).toHaveLength(0);
      expect(await ctx.owner.passwordResetToken.count({ where: { userId: res.body.user.id } })).toBe(0);
      const [created] = await audits('USER_CREATED');
      expect(created).toMatchObject({ after: { invited: false } });
    });

    it('a forgot-password request voids the invite: only the newest link works', async () => {
      await post('/users', newUser('keeper')).expect(201);
      const invite = inviteToken(fake.sent[0]!.text);
      await http().post('/auth/forgot-password').send({ email: 'keeper@example.com' }).expect(202);
      const res = await http().post('/auth/reset-password').send({ token: invite, newPassword: NEW_PASSWORD }).expect(400);
      expect(res.body.code).toBe(ERROR_CODES.RESET_LINK_INVALID);
    });

    it('a lapsed invite is refused', async () => {
      await post('/users', newUser('keeper')).expect(201);
      const token = inviteToken(fake.sent[0]!.text);
      // The row's CHECK keeps expiresAt after createdAt, so the clock moves instead.
      ctx.clock.advance(72 * 3_600_000 + 1_000);
      try {
        const refused = await http().post('/auth/reset-password').send({ token, newPassword: NEW_PASSWORD }).expect(400);
        expect(refused.body.code).toBe(ERROR_CODES.RESET_LINK_INVALID);
      } finally {
        ctx.clock.reset();
      }
    });
  });

  /**
   * M16 Task 5 (audit-15 L25, Ruling M16-h): MANAGEMENT corrects another user's email or phone. The suite runs with
   * EMAIL_PROVIDER=fake (test/setup-env.ts), so what was mailed is read from the fake.
   */
  describe('contact correction (M16 Task 5)', () => {
    let fake: FakeEmailProvider;
    let targetId: string;
    let targetPassword: string;
    const OLD = 'keeper@example.com';
    const NEW = 'keeper.new@example.com';
    const tokenIn = (text: string): string => {
      const m = /\/verify-email\?token=([A-Za-z0-9_-]+)/.exec(text);
      if (!m) throw new Error('no verification link');
      return m[1]!;
    };
    const row = () => ctx.owner.user.findUniqueOrThrow({ where: { id: targetId } });

    beforeEach(async () => {
      const provider = app.get(EmailRegistry).provider();
      if (!(provider instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
      fake = provider;
      // English, so the mails below read in the user's own locale (named, though the founder's English is the default).
      const created = (await post('/users', newUser('keeper', { locale: 'en' })).expect(201)).body;
      targetId = created.user.id;
      targetPassword = created.temporaryPassword;
      // As if the keeper had verified: the change must clear it.
      await ctx.owner.user.update({ where: { id: targetId }, data: { emailVerifiedAt: new Date() } });
      fake.sent.length = 0;
    });

    it('an email change clears emailVerifiedAt, mails a link to the new address that verifies it, and a notice to the old one', async () => {
      const res = await patch(`/users/${targetId}`, { email: '  Keeper.New@Example.com ' }).expect(200);
      expect(userChangeSchema.parse(res.body)).toEqual(res.body);
      // M17 (carry E2): the user is signed out by the change, which the screen says.
      expect(res.body).toMatchObject({ user: { email: NEW }, reauthRequired: true });
      expect((await row()).emailVerifiedAt).toBeNull();

      expect(fake.sent.map((m) => m.to).sort()).toEqual([OLD, NEW].sort());
      const link = fake.sent.find((m) => m.to === NEW)!;
      expect(link.text).toContain('A manager of Company founder set this address');
      const notice = fake.sent.find((m) => m.to === OLD)!;
      expect(notice.text).toContain('Your sign-in email was changed by a manager of Company founder.');
      // Privacy: the old mailbox may no longer be the user's, so the notice never carries the new address.
      expect(`${notice.subject}${notice.text}${notice.html}`).not.toContain('keeper.new');

      const verified = await http().post('/auth/verify-email').send({ token: tokenIn(link.text) }).expect(200);
      expect(verified.body).toEqual({ verified: true, trialRestored: false });
      expect((await row()).emailVerifiedAt).not.toBeNull();
    });

    it("an email change ends the user's sessions: their old access token is refused; a phone change does not (M17-k, carry E2)", async () => {
      const old: string = (await login(OLD, targetPassword, 'device-keeper').expect(200)).body.accessToken;
      await get('/me', old).expect(200);
      // Control: a phone correction leaves the session alone, so the refusal below is the email's.
      expect((await patch(`/users/${targetId}`, { phone: '+254712345678' }).expect(200)).body.reauthRequired).toBe(false);
      await get('/me', old).expect(200);
      await patch(`/users/${targetId}`, { email: NEW }).expect(200);
      // The moved sessionVersion's code, as after a password reset.
      expect((await get('/me', old).expect(401)).body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.SESSION_REPLACED });
    });

    it('a template that throws after the commit: the change is saved and answered 200, the error class logged without the address (M17-k, carry E3)', async () => {
      class TemplateFault extends Error {
        constructor(message: string) {
          super(message);
          this.name = 'TemplateFault';
        }
      }
      const template = jest.spyOn(templates, 'verifyEmailEmail').mockImplementation(() => {
        throw new TemplateFault(`cannot render for ${NEW}`);
      });
      const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      try {
        const res = await patch(`/users/${targetId}`, { email: NEW }).expect(200);
        expect(userChangeSchema.parse(res.body)).toMatchObject({ user: { email: NEW } });
        expect(template).toHaveBeenCalledTimes(1);
        expect((await row()).email).toBe(NEW);
        const lines = logged.mock.calls.map((args) => args.map(String).join(' '));
        // Final review M2: the new-address send fails on its own (logged by kind), the failure still reaches this
        // caller's own line, and the anti-takeover notice to the old address still goes.
        expect(lines.find((l) => l.includes(`email verification email for user ${targetId} was not sent`))).toContain('TemplateFault');
        expect(lines.find((l) => l.includes(`email-change emails for user ${targetId} were not sent`))).toContain('TemplateFault');
        expect(lines.join('\n')).not.toContain('keeper.new');
        expect(fake.sent.map((m) => m.to)).toEqual([OLD]);
      } finally {
        template.mockRestore();
        logged.mockRestore();
      }
    });

    it('spends the reset links that went to the old mailbox', async () => {
      await ctx.owner.passwordResetToken.create({
        data: { companyId, userId: targetId, tokenHash: 'a'.repeat(64), expiresAt: new Date(Date.now() + 600_000) },
      });
      await patch(`/users/${targetId}`, { email: NEW }).expect(200);
      expect(await ctx.owner.passwordResetToken.count({ where: { userId: targetId, usedAt: null } })).toBe(0);
    });

    it('the same email again is no change: still verified, nothing mailed, nothing audited', async () => {
      await patch(`/users/${targetId}`, { email: OLD.toUpperCase() }).expect(200);
      expect((await row()).emailVerifiedAt).not.toBeNull();
      expect(fake.sent).toHaveLength(0);
      expect(await audits('USER_UPDATED')).toHaveLength(0);
    });

    it('an email taken in another company, or in this one, is the same plain EMAIL_TAKEN; nothing changes or is mailed', async () => {
      await signup('other');
      fake.sent.length = 0;
      for (const email of ['other@example.com', founderEmail]) {
        const res = await patch(`/users/${targetId}`, { email, name: 'Renamed' }).expect(409);
        expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.EMAIL_TAKEN });
      }
      // The whole change rolled back: the rename that preceded the email in the same request included.
      expect(await row()).toMatchObject({ email: OLD, name: 'User keeper' });
      expect((await row()).emailVerifiedAt).not.toBeNull();
      expect(fake.sent).toHaveLength(0);
      expect(await audits('USER_UPDATED')).toHaveLength(0);
    });

    it('a phone taken after the email changed in the same request rolls the email back too, and mails nothing (sent after the commit)', async () => {
      const other = await signup('other');
      await ctx.owner.user.update({ where: { id: other.userId }, data: { phone: '+254700000001' } });
      fake.sent.length = 0;
      const res = await patch(`/users/${targetId}`, { email: NEW, phone: '+254700000001' }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.PHONE_TAKEN);
      expect(await row()).toMatchObject({ email: OLD, phone: null });
      expect((await row()).emailVerifiedAt).not.toBeNull();
      expect(await ctx.owner.emailVerificationToken.count({ where: { userId: targetId } })).toBe(0);
      expect(fake.sent).toHaveLength(0);
    });

    it('a throwaway domain is DISPOSABLE_EMAIL, as at signup', async () => {
      const res = await patch(`/users/${targetId}`, { email: 'x@mailinator.com' }).expect(400);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.DISPOSABLE_EMAIL });
      expect((await row()).email).toBe(OLD);
      expect(fake.sent).toHaveLength(0);
    });

    it('a phone is normalised as at creation, keeps the email verified, and one taken in another company is PHONE_TAKEN', async () => {
      const res = await patch(`/users/${targetId}`, { phone: '00254 712 345 678' }).expect(200);
      expect(res.body.user.phone).toBe('+254712345678');
      expect((await row()).emailVerifiedAt).not.toBeNull();
      expect(fake.sent).toHaveLength(0);

      const other = await signup('other');
      await ctx.owner.user.update({ where: { id: other.userId }, data: { phone: '+254700000001' } });
      const taken = await patch(`/users/${targetId}`, { phone: '+254700000001' }).expect(409);
      expect(taken.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.PHONE_TAKEN });
      expect((await row()).phone).toBe('+254712345678');
    });

    it('audits USER_UPDATED with the contact field names only, never an address or a number', async () => {
      await patch(`/users/${targetId}`, { email: NEW, phone: '+254712345678', name: 'Keeper Two' }).expect(200);
      const rows = await audits('USER_UPDATED');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actorId: founderId,
        entityId: targetId,
        before: { name: 'User keeper' },
        after: { name: 'Keeper Two', contactChanged: ['email', 'phone'] },
      });
      const serialised = JSON.stringify(rows);
      for (const value of ['keeper@', 'keeper.new@', '712345678']) expect(serialised).not.toContain(value);

      // A contact-only change still writes its row, with no before.
      await patch(`/users/${targetId}`, { phone: '+254712345679' }).expect(200);
      const last = (await audits('USER_UPDATED')).find((r) => r.id !== rows[0]!.id)!;
      expect(last.before).toBeNull();
      expect(last.after).toEqual({ contactChanged: ['phone'] });
    });

    it('a non-MANAGEMENT caller is refused 403 and nothing changes', async () => {
      const t = await userToken('STORES_MANAGER', projectId);
      const res = await patch(`/users/${targetId}`, { email: NEW, phone: '+254712345678' }, t).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.FORBIDDEN);
      expect(await row()).toMatchObject({ email: OLD, phone: null });
      expect(fake.sent).toHaveLength(0);
    });

    it('a manager may not change their own email or phone (SELF_CHANGE), even with the id re-cased', async () => {
      await userToken('MANAGEMENT', projectId);
      for (const body of [{ email: NEW }, { phone: '+254712345678' }]) {
        const res = await patch(`/users/${founderId.toUpperCase()}`, body).expect(403);
        expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.FORBIDDEN, details: { reason: 'SELF_CHANGE' } });
      }
      // The own name is still the founder's to change, as before.
      await patch(`/users/${founderId}`, { name: 'Founder Renamed' }).expect(200);
      expect(await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } })).toMatchObject({ email: founderEmail, phone: null });
    });

    it("another manager changing the signup owner's email leaves companies.signupEmailKey unchanged (D-095)", async () => {
      const before = await ctx.owner.company.findUniqueOrThrow({ where: { id: companyId }, select: { signupEmailKey: true } });
      expect(before.signupEmailKey).toBe(founderEmail);
      const second = await userToken('MANAGEMENT', projectId);
      await patch(`/users/${founderId}`, { email: 'owner.fixed@example.com' }, second).expect(200);
      expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } })).email).toBe('owner.fixed@example.com');
      expect(await ctx.owner.company.findUniqueOrThrow({ where: { id: companyId }, select: { signupEmailKey: true } })).toEqual(before);
    });
  });

  /** M17 (M17-h, D-146 item 5). The founder signed up in English. */
  describe("a new user's language", () => {
    const stored = async (id: string) => (await ctx.owner.user.findUniqueOrThrow({ where: { id } })).locale;

    beforeEach(async () => {
      await ctx.owner.project.update({ where: { id: projectId }, data: { extraSeats: 5 } });
    });

    it("an en manager's new user is en, an ar manager's is ar, and a locale the request names wins", async () => {
      const en = (await post('/users', newUser('en-user')).expect(201)).body.user;
      expect(en.locale).toBe('en');
      expect(await stored(en.id)).toBe('en');

      // The language toggle stores the manager's choice (PATCH /me/locale); the next user follows it.
      await http().patch('/me/locale').set('authorization', `Bearer ${token}`).send({ locale: 'ar' }).expect(200);
      const ar = (await post('/users', newUser('ar-user')).expect(201)).body.user;
      expect(ar.locale).toBe('ar');
      expect(await stored(ar.id)).toBe('ar');

      const named = (await post('/users', newUser('named', { locale: 'en' })).expect(201)).body.user;
      expect(named.locale).toBe('en');
      expect(await stored(named.id)).toBe('en');
    });
  });

  /**
   * M17 (M17-i, audit 10): a user is de-identified when a USER_ANONYMISED audit row names them, the row
   * privacy:anonymise-user writes (privacy-cli.e2e-spec.ts runs the CLI itself).
   */
  describe('a de-identified user', () => {
    let targetId: string;
    const anonymisedRow = (entityId: string, action = 'USER_ANONYMISED') =>
      ctx.owner.auditLog.create({ data: { companyId, action, entity: 'User', entityId, after: { name: 'Former user #1', via: 'cli' } } });
    const target = () => ctx.owner.user.findUniqueOrThrow({ where: { id: targetId } });

    beforeEach(async () => {
      targetId = (await post('/users', newUser('erased')).expect(201)).body.user.id;
      // As the CLI leaves the row: inactive, no contact, the placeholder name.
      await ctx.owner.user.update({ where: { id: targetId }, data: { active: false, email: null, phone: null, name: 'Former user #1' } });
      await anonymisedRow(targetId);
    });

    it('refuses an email, phone, name or active: true change, a reactivation and a temporary password with 409 USER_DE_IDENTIFIED; nothing is written', async () => {
      const before = await target();
      const auditsBefore = await ctx.owner.auditLog.count({ where: { companyId } });
      const attempts: [string, () => request.Test][] = [
        ['email', () => patch(`/users/${targetId}`, { email: 'new.person@example.com' })],
        ['phone', () => patch(`/users/${targetId}`, { phone: '+254712345678' })],
        ['name', () => patch(`/users/${targetId}`, { name: 'New Person' })],
        ['active: true', () => patch(`/users/${targetId}`, { active: true })],
        ['reactivate', () => post(`/users/${targetId}/reactivate`)],
        ['reset-password', () => post(`/users/${targetId}/reset-password`)],
      ];
      for (const [label, send] of attempts) {
        const res = await send();
        expect({ label, status: res.status, body: res.body }).toEqual({
          label,
          status: 409,
          body: { requestId: expect.any(String), code: ERROR_CODES.USER_DE_IDENTIFIED },
        });
      }
      expect(await target()).toEqual(before);
      expect(await ctx.owner.auditLog.count({ where: { companyId } })).toBe(auditsBefore);
    });

    it('allows a role, home project or language change and a deactivation', async () => {
      const second = (await ctx.owner.project.create({ data: { companyId, name: 'OSTREA' } })).id;
      const res = await patch(`/users/${targetId}`, { role: 'ACCOUNTANT', homeProjectId: second, locale: 'ar' }).expect(200);
      expect(res.body.user).toMatchObject({ role: 'ACCOUNTANT', homeProjectId: second, locale: 'ar', active: false });
      await post(`/users/${targetId}/deactivate`).expect(201);
    });

    it('the list marks the row deIdentified, for MANAGEMENT and a STORES_MANAGER, and no other row', async () => {
      for (const t of [token, await userToken('STORES_MANAGER', projectId)]) {
        const users = userListSchema.parse((await get('/users', t).expect(200)).body).users;
        expect(users.length).toBeGreaterThan(1);
        for (const u of users) expect({ id: u.id, deIdentified: u.deIdentified }).toEqual({ id: u.id, deIdentified: u.id === targetId });
      }
    });

    it('controls: a USER_ANONYMISED row naming another user, or another action naming this one, refuses nothing', async () => {
      const other = (await post('/users', newUser('other')).expect(201)).body.user.id as string;
      // The beforeEach row names the target, another user; this one names `other` with another action.
      await anonymisedRow(other, 'USER_UPDATED');
      await patch(`/users/${other}`, { name: 'Other Renamed', email: 'other.new@example.com' }).expect(200);
      await post(`/users/${other}/deactivate`).expect(201);
      await post(`/users/${other}/reactivate`).expect(201);
      await post(`/users/${other}/reset-password`).expect(201);
    });
  });
});
