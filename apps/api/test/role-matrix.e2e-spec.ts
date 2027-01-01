import request from 'supertest';
import { DiscoveryModule } from '@nestjs/core';
import { ERROR_CODES, Role, type RoleValue } from '@raseed/shared';
import { RolesGuard } from '../src/auth/guards/roles.guard';
import { AfterCommitInterceptor } from '../src/reports/pdf/after-commit';
import { PlatformAuthGuard } from '../src/platform/platform-auth.guard';
import { ROLE_MATRIX, rolesOf, type MatrixEntry } from './fixtures/role-matrix';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { discoverRoutes, fill, type Route } from './helpers/route-inventory';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const DEVICE = 'device-x';
const ROLES: readonly RoleValue[] = [Role.MANAGEMENT, Role.STORES_MANAGER, Role.STOREKEEPER, Role.ACCOUNTANT];

/** The realm a route is in, read from its own metadata. */
const realmOf = (route: Route): MatrixEntry['realm'] =>
  route.path.startsWith('/platform/') ? 'platform' : route.isPublic ? 'public' : 'tenant';

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * Everything wrong between the app's routes and the matrix, one line each: a route with no matrix row,
 * a row with no route, a realm that differs, a platform route without the platform guard, and a tenant
 * route whose declared roles are absent, empty, or not the row's.
 */
function matrixMismatches(routes: readonly Route[], matrix: Readonly<Record<string, MatrixEntry>>): string[] {
  const out: string[] = [];
  for (const route of routes) {
    const entry = matrix[route.key];
    if (!entry) {
      out.push(`${route.key}: no matrix entry`);
      continue;
    }
    const realm = realmOf(route);
    if (entry.realm !== realm) out.push(`${route.key}: realm ${realm}, matrix says ${entry.realm}`);
    if (route.usesGuard(PlatformAuthGuard) !== (realm === 'platform' && !route.path.startsWith('/platform/auth/'))) {
      out.push(`${route.key}: PlatformAuthGuard ${route.usesGuard(PlatformAuthGuard) ? 'present' : 'missing'}`);
    }
    if (entry.realm === 'tenant' && realm === 'tenant') {
      const declared = route.roles ?? [];
      if (declared.length === 0) out.push(`${route.key}: no role declared`);
      else if (!sameSet(declared, rolesOf(entry.roles))) {
        out.push(`${route.key}: declares [${[...declared].sort().join(', ')}], matrix says [${[...rolesOf(entry.roles)].sort().join(', ')}]`);
      }
    }
  }
  const keys = new Set(routes.map((r) => r.key));
  for (const key of Object.keys(matrix)) if (!keys.has(key)) out.push(`${key}: in the matrix, no such route`);
  return out;
}

/** A route nobody mapped or decorated, as `discoverRoutes` would report one. */
const planted = (overrides: Partial<Route> = {}): Route => ({
  key: 'GET /__planted',
  method: 'GET',
  path: '/__planted',
  isPublic: false,
  roles: undefined,
  access: 'read',
  flag: () => false,
  meta: () => undefined,
  usesGuard: () => false,
  inputs: [],
  ...overrides,
});

describe('role matrix (checklist 09, M14-h)', () => {
  let ctx: TestApp;
  let routes: Route[];
  let companyId: string;
  let projectId: string;
  let tokens: Record<RoleValue, string>;
  // The guard's own verdict per request, and whether anything past the guards ran (the outermost
  // interceptor wraps every handler). Both are real calls, only observed.
  let guardSpy: jest.SpyInstance;
  let pastGuards: jest.SpyInstance;

  const http = () => request(ctx.app.getHttpServer());

  beforeAll(async () => {
    ctx = await createTestApp([DiscoveryModule]);
    routes = discoverRoutes(ctx.app);
    guardSpy = jest.spyOn(RolesGuard.prototype, 'canActivate');
    pastGuards = jest.spyOn(AfterCommitInterceptor.prototype, 'intercept');
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await ctx.close();
  });

  /** A fresh company (trial, so no READ_ONLY gate masks anything) with one signed-in user per role. */
  const arrange = async () => {
    await resetDb(ctx);
    const email = 'founder@example.com';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Matrix Co', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    companyId = signup.body.company.id;
    const login = await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: DEVICE }).expect(200);
    const founder: string = login.body.accessToken;
    projectId = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;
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
  };

  /** One call as `role`, with the guard's verdict: 'admitted', or the exception it threw. */
  const probe = async (route: Route, role: RoleValue, body: object = {}) => {
    guardSpy.mockClear();
    pastGuards.mockClear();
    const verb = route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
    const call = http()[verb](fill(route.path));
    const res = await call.set('Authorization', `Bearer ${tokens[role]}`).send(verb === 'get' ? undefined : body);
    const results = guardSpy.mock.results;
    const verdict =
      results.length !== 1
        ? `guard ran ${results.length} times`
        : results[0]!.type === 'throw'
          ? (results[0]!.value as { code?: string; details?: Record<string, unknown> })
          : 'admitted';
    return { res, verdict, reachedPastGuards: pastGuards.mock.calls.length > 0 };
  };

  describe('completeness (static, from Nest metadata)', () => {
    it('every tenant route has a matrix entry', () => {
      expect(matrixMismatches(routes, ROLE_MATRIX)).toEqual([]);
      // The check bites: a route nobody mapped fails it, and so does a stale row.
      expect(matrixMismatches([...routes, planted()], ROLE_MATRIX)).toEqual(['GET /__planted: no matrix entry']);
      expect(matrixMismatches(routes.slice(1), ROLE_MATRIX)).toEqual([`${routes[0]!.key}: in the matrix, no such route`]);
    });

    it('every tenant route declares exactly the matrix roles, never none', () => {
      const withRow = { ...ROLE_MATRIX, 'GET /__planted': { realm: 'tenant', roles: 'ANY' } as const };
      expect(matrixMismatches([...routes, planted()], withRow)).toEqual(['GET /__planted: no role declared']);
      expect(matrixMismatches([...routes, planted({ roles: [] })], withRow)).toEqual(['GET /__planted: no role declared']);
      expect(matrixMismatches([...routes, planted({ roles: [Role.MANAGEMENT] })], withRow)).toEqual([
        'GET /__planted: declares [MANAGEMENT], matrix says [ACCOUNTANT, MANAGEMENT, STOREKEEPER, STORES_MANAGER]',
      ]);
    });

    it('keeps the platform realm behind its own guard, except the sign-in steps', () => {
      const platform = routes.filter((r) => realmOf(r) === 'platform');
      expect(platform.length).toBeGreaterThan(0);
      expect(platform.filter((r) => !r.usesGuard(PlatformAuthGuard)).map((r) => r.key).sort()).toEqual([
        'POST /platform/auth/login',
        'POST /platform/auth/mfa/enroll/confirm',
        'POST /platform/auth/mfa/enroll/start',
        'POST /platform/auth/mfa/verify',
      ]);
    });
  });

  describe('anonymous requests (audit-18 B2)', () => {
    /** The platform sign-in steps: `@Public()` and credential-taking by design (each has its own e2e). */
    const SIGN_IN = ['POST /platform/auth/login', 'POST /platform/auth/mfa/enroll/confirm', 'POST /platform/auth/mfa/enroll/start', 'POST /platform/auth/mfa/verify'];
    /**
     * Chosen by the hand-written matrix, never by the route's own metadata: a route someone made `@Public` (or whose
     * guard someone dropped) stays in the sweep, because its matrix row still says tenant or platform. The matrix and
     * the app's routes are held equal by "every tenant route has a matrix entry" above, so a new route is swept too.
     */
    const mustRefuse = (key: string) => {
      const realm = ROLE_MATRIX[key]?.realm;
      return realm === 'tenant' || (realm === 'platform' && !SIGN_IN.includes(key));
    };

    it('every tenant and platform route answers 401 UNAUTHENTICATED with no token, and nothing past the guards runs', async () => {
      const swept = routes.filter((r) => mustRefuse(r.key));
      // Every matrix row of those realms is a route here, so the sweep is the whole of them.
      expect(swept.length).toBe(Object.keys(ROLE_MATRIX).filter(mustRefuse).length);
      expect(swept.filter((r) => r.path.startsWith('/platform/')).length).toBeGreaterThan(0);
      const wrong: string[] = [];
      for (const route of swept) {
        pastGuards.mockClear();
        const verb = route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
        const res = await http()[verb](fill(route.path)).send(verb === 'get' ? undefined : {});
        if (res.status !== 401 || res.body.code !== ERROR_CODES.UNAUTHENTICATED) wrong.push(`${route.key}: ${res.status} ${JSON.stringify(res.body)}`);
        if (pastGuards.mock.calls.length > 0) wrong.push(`${route.key}: refused, yet the request went past the guards`);
      }
      expect(wrong).toEqual([]);

      // Positive control: a public route answers an anonymous request, so the 401s above are the guards' and not the
      // harness's.
      expect((await http().get('/health/live')).status).toBe(200);
    });
  });

  describe('behaviour (every role on every tenant route)', () => {
    // Session-ending routes last: logout ends the caller's session, and MANAGEMENT's empty-body cancel
    // may really cancel. Each role also gets a fresh company, so nothing carries over between roles.
    const LAST = ['POST /billing/cancel', 'POST /auth/logout'];
    const ordered = () =>
      routes
        .filter((r) => ROLE_MATRIX[r.key]?.realm === 'tenant')
        .sort((a, b) => LAST.indexOf(a.key) - LAST.indexOf(b.key));

    it('every role gets exactly the matrix answer', async () => {
      const wrong: string[] = [];
      let cells = 0;
      for (const role of ROLES) {
        await arrange();
        for (const route of ordered()) {
          const entry = ROLE_MATRIX[route.key] as Extract<MatrixEntry, { realm: 'tenant' }>;
          const allowed = rolesOf(entry.roles);
          const { res, verdict, reachedPastGuards } = await probe(route, role);
          cells++;
          const cell = `${role} ${route.key}`;
          if (allowed.includes(role)) {
            // Admitted by the guard; the answer after that (400, 404, a business 403) is not the guard's.
            if (verdict !== 'admitted') wrong.push(`${cell}: expected admitted, guard said ${JSON.stringify(verdict)}`);
            // A 401 means the probe lost its session, which would prove nothing about roles.
            if (res.status === 401) wrong.push(`${cell}: 401, the probe lost its session`);
          } else {
            // Refused by RolesGuard itself, naming the row's roles, and nothing past the guards ran.
            const refusal = typeof verdict === 'object' ? verdict : null;
            const required = (refusal?.details?.required ?? []) as string[];
            if (refusal?.code !== ERROR_CODES.FORBIDDEN || !sameSet(required, allowed)) {
              wrong.push(`${cell}: expected the guard's refusal, guard said ${JSON.stringify(verdict)}`);
            }
            if (res.status !== 403 || res.body.code !== ERROR_CODES.FORBIDDEN || !sameSet(res.body.details?.required ?? [], allowed)) {
              wrong.push(`${cell}: answered ${res.status} ${JSON.stringify(res.body)}`);
            }
            if (reachedPastGuards) wrong.push(`${cell}: refused, yet the request went past the guards`);
          }
        }
      }
      expect(wrong).toEqual([]);
      expect(cells).toBe(ROLES.length * ordered().length);
    }, 180_000);

    it('no tenant token reaches a platform route', async () => {
      await arrange();
      const wrong: string[] = [];
      for (const route of routes.filter((r) => r.usesGuard(PlatformAuthGuard))) {
        for (const role of ROLES) {
          const { res } = await probe(route, role);
          if (res.status !== 401) wrong.push(`${role} ${route.key}: ${res.status}`);
        }
      }
      expect(wrong).toEqual([]);
    });

    it('an ACCOUNTANT cannot post a quantity movement', async () => {
      await arrange();
      const category = await ctx.owner.category.create({ data: { companyId, nameEn: 'Cement' } });
      const item = await ctx.owner.item.create({ data: { companyId, code: 'C-1', nameEn: 'Cement 50kg', categoryId: category.id, unit: 'bag' } });
      // A well-formed movement, so a refusal cannot be blamed on the body.
      const movement = { projectId, itemId: item.id, qty: '5', occurredAt: new Date().toISOString() };
      const QUANTITY_ROUTES = [
        'POST /movements/receipt',
        'POST /movements/issue',
        'POST /movements/receipts',
        'POST /movements/issues',
        'POST /movements/return-from-site',
        'POST /movements/return-to-supplier',
        'POST /movements/adjustment',
        'POST /movements/opening-balance',
        'POST /movements/:id/void',
        'POST /movements/:id/correct',
        'POST /transfers',
        'POST /transfers/:id/receive',
        'POST /transfers/:id/receive-rest',
        'POST /edit-requests',
        'POST /imports',
        'POST /imports/:id/commit',
        'POST /imports/:id/undo',
      ];
      const byKey = new Map(routes.map((r) => [r.key, r]));
      const wrong: string[] = [];
      for (const key of QUANTITY_ROUTES) {
        const { res, verdict, reachedPastGuards } = await probe(byKey.get(key)!, Role.ACCOUNTANT, movement);
        const refused = typeof verdict === 'object' && verdict.code === ERROR_CODES.FORBIDDEN && Array.isArray(verdict.details?.required);
        if (!refused || res.status !== 403 || reachedPastGuards) wrong.push(`${key}: ${res.status} ${JSON.stringify(verdict)}`);
      }
      expect(wrong).toEqual([]);
      expect(await ctx.owner.movement.count({ where: { companyId } })).toBe(0);
      expect(await ctx.owner.transfer.count({ where: { companyId } })).toBe(0);

      // Positive control: the price is the one movement field an ACCOUNTANT reaches (404 for a random id).
      const price = await probe(byKey.get('PATCH /movements/:id/price')!, Role.ACCOUNTANT, { unitPrice: '1.00' });
      expect(price.verdict).toBe('admitted');
      expect(price.res.status).toBe(404);
    });
  });
});
