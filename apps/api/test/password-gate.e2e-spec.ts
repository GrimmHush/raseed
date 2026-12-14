import request from 'supertest';
import { DiscoveryModule } from '@nestjs/core';
import { ERROR_CODES, Role, type RoleValue } from '@raseed/shared';
import { ALLOW_WHEN_PASSWORD_CHANGE_REQUIRED_KEY } from '../src/auth/decorators/allow-when-password-change-required.decorator';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { discoverRoutes, fill, type Route } from './helpers/route-inventory';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const DEVICE = 'device-x';

/**
 * The only authenticated routes a user with `mustChangePassword` may call (M8 Task 9). Adding a line here is a
 * decision: everything else answers 403 PASSWORD_CHANGE_REQUIRED until the password is changed.
 */
const PASSWORD_GATE_ALLOWLIST = ['POST /auth/change-password', 'POST /auth/logout', 'GET /me', 'PATCH /me/locale'];

/** The inventory, with whether each route carries @AllowWhenPasswordChangeRequired(). */
const withAllowed = (routes: Route[]) => routes.map((r) => ({ ...r, allowed: r.flag(ALLOW_WHEN_PASSWORD_CHANGE_REQUIRED_KEY) }));

describe('password-change gate (M8 Task 9): route inventory', () => {
  let ctx: TestApp;
  let companyId: string;
  let tokens: Record<RoleValue, string>;
  let routes: (Route & { allowed: boolean })[];

  const http = () => request(ctx.app.getHttpServer());
  const auth = (r: request.Test, token: string) => r.set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    ctx = await createTestApp([DiscoveryModule]);
    routes = withAllowed(discoverRoutes(ctx.app));
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    const email = 'founder@example.com';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Gate Co', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    companyId = signup.body.company.id;
    const login = await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: DEVICE }).expect(200);
    const founder: string = login.body.accessToken;
    const projectId = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;

    // One flagged user per role, each with a token the session check accepts; the founder is flagged too.
    await ctx.owner.user.update({ where: { id: signup.body.user.id }, data: { mustChangePassword: true } });
    const userFor = async (role: RoleValue) => {
      const homeProjectId = role === Role.STOREKEEPER ? projectId : null;
      const user = await ctx.owner.user.create({
        data: {
          companyId,
          homeProjectId,
          role,
          name: `${role} user`,
          email: `${role.toLowerCase()}@example.com`,
          passwordHash: 'not-a-real-hash',
          sessionVersion: 1,
          activeDeviceId: DEVICE,
          mustChangePassword: true,
        },
      });
      return forgeAccess(founder, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: DEVICE });
    };
    tokens = {
      MANAGEMENT: founder,
      STORES_MANAGER: await userFor(Role.STORES_MANAGER),
      STOREKEEPER: await userFor(Role.STOREKEEPER),
      ACCOUNTANT: await userFor(Role.ACCOUNTANT),
    };
  });

  /** One request to a route as a role it admits, with an empty body. */
  const call = (route: Route, body: object = {}) => {
    const role = route.roles?.[0] ?? Role.MANAGEMENT;
    const verb = route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
    return auth(http()[verb](fill(route.path)), tokens[role]).send(verb === 'get' ? undefined : body);
  };

  it('finds the routes', () => {
    expect(routes.length).toBeGreaterThan(100);
    expect(routes.map((r) => r.key)).toEqual(expect.arrayContaining(['POST /movements/receipt', 'POST /sync/commands', 'POST /users/:id/reset-password']));
  });

  it('the allowlist is exactly the four routes, each authenticated', () => {
    const allowed = routes.filter((r) => r.allowed).map((r) => r.key);
    expect(allowed.sort()).toEqual([...PASSWORD_GATE_ALLOWLIST].sort());
    expect(routes.filter((r) => r.allowed && r.isPublic).map((r) => r.key)).toEqual([]);
  });

  it('every other authenticated route refuses a flagged user with 403 PASSWORD_CHANGE_REQUIRED, before the handler', async () => {
    const gated = routes.filter((r) => !r.isPublic && !r.allowed);
    expect(gated.length).toBeGreaterThan(80);
    const wrong: string[] = [];
    for (const route of gated) {
      const res = await call(route);
      const ok = res.status === 403 && res.body.code === ERROR_CODES.PASSWORD_CHANGE_REQUIRED;
      if (!ok) wrong.push(`${route.key} -> ${res.status} ${JSON.stringify(res.body)}`);
    }
    expect(wrong).toEqual([]);
  });

  it('the allowed routes answer a flagged user (logout last: it ends the session)', async () => {
    await auth(http().get('/me'), tokens.STOREKEEPER).expect(200);
    await auth(http().patch('/me/locale'), tokens.STOREKEEPER).send({ locale: 'ar' }).expect(200);
    // Past the gate: the forged user's hash is not a real one, so the current password is wrong.
    const change = await auth(http().post('/auth/change-password'), tokens.STOREKEEPER).send({ currentPassword: PASSWORD, newPassword: 'another long passphrase' });
    expect({ status: change.status, body: change.body }).toEqual({ status: 401, body: { requestId: expect.any(String), code: ERROR_CODES.WRONG_CURRENT_PASSWORD } });
    await auth(http().post('/auth/logout'), tokens.STOREKEEPER).expect(204);
  });
});
