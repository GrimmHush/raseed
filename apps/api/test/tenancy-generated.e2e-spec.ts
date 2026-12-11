import request from 'supertest';
import { DiscoveryModule } from '@nestjs/core';
import { Role } from '@raseed/shared';
import { createTestApp, resetDb, resetThrottle, type TestApp } from './helpers/app';
import { discoverRoutes, pathParams, type Route } from './helpers/route-inventory';
import { buildTenantFixture, snapshotTenant, type TenantFixture } from './helpers/tenancy-fixtures';

/**
 * Audit gap 13: cross-tenant and cross-project isolation, generated from the route inventory. A new route
 * with a path parameter fails `every parameterised tenant route has a fixture` until it is mapped here, and is
 * then probed by every test below without anyone writing a case for it.
 *
 * Scope: ids in path parameters (and the `projectId` query of the read-scope routes). Ids sent in request
 * BODIES (a foreign `itemId` in a movement) are not generated here: cross-tenant-fk.e2e-spec.ts and RLS cover them.
 */

/** `"METHOD /path:param"` (exact) or `":param"` (fallback) -> a fixture name in `TenantFixture.ids`. `:id` has no fallback on purpose. */
export const PARAM_FIXTURES: Record<string, string> = {
  ':itemId': 'item',
  ':projectId': 'projectP2',
  'GET /assets/:id:id': 'asset',
  'PATCH /assets/:id:id': 'asset',
  'POST /assets/:id/assign:id': 'asset',
  'POST /assets/assignments/:id/return:id': 'assetAssignment',
  'GET /billing/invoices/:id:id': 'invoice',
  'POST /billing/invoices/:id/pay:id': 'invoice',
  'PATCH /catalog/categories/:id:id': 'category',
  'GET /catalog/items/:id:id': 'item',
  'PATCH /catalog/items/:id:id': 'item',
  'PATCH /custom-fields/:id:id': 'customField',
  'POST /edit-requests/:id/approve:id': 'editRequest',
  'POST /edit-requests/:id/reject:id': 'editRequest',
  'POST /edit-requests/:id/cancel:id': 'editRequest',
  'GET /imports/:id:id': 'importJob',
  'GET /imports/:id/issues.xlsx:id': 'importJob',
  'POST /imports/:id/commit:id': 'importJob',
  'PATCH /movements/:id/price:id': 'movement',
  'POST /movements/:id/void:id': 'movement',
  'POST /movements/:id/correct:id': 'movement',
  'PATCH /plans/:id:id': 'planLine',
  'DELETE /plans/:id:id': 'planLine',
  'DELETE /projects/:projectId/lists/:id:id': 'listEntry',
  'GET /projects/:id:id': 'projectP2',
  'PATCH /projects/:id:id': 'projectP2',
  'POST /projects/:id/archive:id': 'projectP2',
  'GET /reports/:id:id': 'reportKind',
  'GET /reports/:id.pdf:id': 'reportKind',
  'GET /reports/:id.xlsx:id': 'reportKind',
  'GET /transfers/:id:id': 'transfer',
  'POST /transfers/:id/receive:id': 'transfer',
  'POST /transfers/:id/cancel:id': 'transfer',
  'PATCH /users/:id:id': 'user',
  'POST /users/:id/deactivate:id': 'user',
  'POST /users/:id/reset-password:id': 'user',
  'POST /users/:id/reactivate:id': 'user',
};

/** Fixture names that are not tenant rows but fixed values: a report kind is the same word in every company. */
const CONSTANT_FIXTURES: Record<string, string> = { reportKind: 'STOCK_ON_HAND' };

/** Routes not probed, with why. Each is reported as a concern. */
const SKIPPED_ROUTES: Record<string, string> = {
  'GET /imports/templates/:kind.xlsx': 'a static template per import kind; no tenant data behind it',
};

/** Read-scope routes (D-031) that take the project as a query: given the foreign P2 so the request reaches resolveReadScope. */
const PROJECT_QUERY_ROUTES = new Set([
  'GET /reports/:id',
  'GET /reports/:id.pdf',
  'GET /reports/:id.xlsx',
  'GET /items/:itemId/card',
  'GET /items/:itemId/card.pdf',
]);

/** Company-wide resources: any project's storekeeper reaches them by design, so the cross-project test skips their routes. */
const COMPANY_WIDE_FIXTURES: Record<string, string> = {
  item: 'the catalog is company-wide (HANDOVER 7.1); stock per project is the card, behind its projectId',
  category: 'the catalog is company-wide',
  customField: 'field definitions are company-wide (D-035)',
  asset: 'equipment is company-wide (HANDOVER 15); only its assignments name a project',
  invoice: 'billing is the company\'s (and MANAGEMENT-only)',
};

/** Rows inside P2: a P1 storekeeper's lists must never hold one. P2's own id is not here: GET /transfers/destinations names it by design. */
const P2_SCOPED_FIXTURES = ['movement', 'transfer', 'transferLine', 'editRequest', 'assetAssignment', 'planLine', 'listEntry', 'importJob'];

/** Minimal valid bodies, so a write reaches the ownership check instead of stopping at validation. */
const bodies = (ids: Record<string, string>): Record<string, object> => {
  const anHourAgo = new Date(Date.now() - 3_600_000).toISOString();
  return {
    'PATCH /movements/:id/price': { unitPrice: '10' },
    'POST /movements/:id/void': { reason: 'tenancy probe' },
    'POST /movements/:id/correct': {
      reason: 'tenancy probe',
      replacement: { projectId: ids.projectP2, itemId: ids.item, qty: '1', unitPrice: '800', occurredAt: anHourAgo },
    },
    'POST /transfers/:id/receive': { occurredAt: anHourAgo, lines: [{ lineId: ids.transferLine, receivedQty: '1' }] },
    'POST /transfers/:id/cancel': { reason: 'tenancy probe' },
    'POST /edit-requests/:id/approve': {},
    'POST /edit-requests/:id/reject': {},
    'PATCH /assets/:id': { name: 'Probe' },
    'POST /assets/:id/assign': { qty: 1, personName: 'Probe', issuedAt: anHourAgo },
    'POST /assets/assignments/:id/return': { returnedAt: anHourAgo, condition: 'GOOD' },
    'POST /billing/invoices/:id/pay': { method: 'CARD' },
    'PATCH /catalog/categories/:id': { nameEn: 'Probe' },
    'PATCH /catalog/items/:id': { nameEn: 'Probe' },
    'PATCH /custom-fields/:id': { active: false },
    'PATCH /plans/:id': { plannedQty: '1' },
    'POST /projects/:projectId/lists': { kind: 'BLOCK', value: 'Probe' },
    'PATCH /projects/:id': { name: 'Probe' },
    'PATCH /users/:id': { name: 'Probe' },
    'PUT /items/:itemId/project-settings': { projectId: ids.projectP2, minQty: '1' },
  };
};

/** Queries a parameterless list needs to answer 200 at all, naming the caller's own project and item. */
const listQuery = (route: Route, ids: Record<string, string>, ownProjectId: string): string => {
  const q: Record<string, string> = {
    'GET /plans': `projectId=${ownProjectId}`,
    'GET /plans/vs-actual': `projectId=${ownProjectId}`,
    'GET /users': `projectId=${ownProjectId}`,
    'GET /stock/balance': `itemId=${ids.item}&projectId=${ownProjectId}`,
    'GET /movements/returnable-issues': `projectId=${ownProjectId}&itemId=${ids.item}`,
    'GET /transfers/destinations': `fromProjectId=${ownProjectId}`,
    'GET /custom-fields': 'entity=ITEM',
    'GET /billing/quote': 'kind=SUBSCRIPTION&planId=PROFESSIONAL&interval=MONTHLY',
  };
  return q[route.key] ? `?${q[route.key]}` : '';
};

/** The fixture name behind one route parameter, exact key first. */
const fixtureFor = (route: Route, param: string): string | undefined =>
  PARAM_FIXTURES[`${route.key}:${param}`] ?? PARAM_FIXTURES[`:${param}`];

/** The route's path with every parameter replaced by a fixture's id (or constant). Throws on an unmapped parameter. */
export function resolveParams(route: Pick<Route, 'key' | 'path'>, ids: Record<string, string>): string {
  return route.path.replace(/:(\w+)/g, (_m, param: string) => {
    const name = fixtureFor(route as Route, param);
    if (name === undefined) throw new Error(`no fixture for ${route.key}`);
    const value = CONSTANT_FIXTURES[name] ?? ids[name];
    if (value === undefined) throw new Error(`fixture ${name} (for ${route.key}) is not in the fixture's ids`);
    return value;
  });
}

/** Whether any parameter of the route names a tenant row (not a constant). */
const namesATenantRow = (route: Route) =>
  pathParams(route.path).some((p) => {
    const name = fixtureFor(route, p);
    return name !== undefined && !(name in CONSTANT_FIXTURES);
  });

describe('tenancy, generated from the route inventory (gap 13)', () => {
  let ctx: TestApp;
  let routes: Route[];
  let a: TenantFixture;
  let b: TenantFixture;
  let snapshotB: Record<string, string>;

  const http = () => request(ctx.app.getHttpServer());
  const verbOf = (route: Route) => route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';

  /** A token of the fixture's for a role the route admits: management when it may, so the guard is never the refusal. */
  const tokenFor = (route: Route, f: TenantFixture): string => {
    const roles = route.roles ?? [];
    if (roles.length === 0 || roles.includes(Role.MANAGEMENT)) return f.tokens.management;
    if (roles.includes(Role.STORES_MANAGER)) return f.tokens.storesManager;
    return f.tokens.storekeeperP1;
  };

  const send = (route: Route, path: string, token: string, body?: object) => {
    const r = http()[verbOf(route)](path).set('Authorization', `Bearer ${token}`);
    return route.method === 'GET' ? r : r.send(body ?? {});
  };

  /** Tenant routes in scope: authenticated, not skipped. Platform routes are @Public to the tenant guard and drop out here. */
  const tenantRoutes = () => routes.filter((r) => !r.isPublic && !(r.key in SKIPPED_ROUTES));
  const byIdRoutes = () => tenantRoutes().filter(namesATenantRow);
  const listRoutes = () => tenantRoutes().filter((r) => r.method === 'GET' && !namesATenantRow(r));
  const withQuery = (route: Route, path: string, projectId: string) => (PROJECT_QUERY_ROUTES.has(route.key) ? `${path}?projectId=${projectId}` : path);

  beforeAll(async () => {
    ctx = await createTestApp([DiscoveryModule]);
    routes = discoverRoutes(ctx.app);
    await resetDb(ctx);
    a = await buildTenantFixture(ctx.app, ctx, 'tenant-a');
    await resetThrottle(ctx);
    b = await buildTenantFixture(ctx.app, ctx, 'tenant-b');
    await resetThrottle(ctx);
    snapshotB = await snapshotTenant(ctx, b.companyId);
  }, 120_000);
  afterAll(() => ctx.close());
  beforeEach(() => resetThrottle(ctx));

  it('every parameterised tenant route has a fixture', () => {
    const missing = routes
      .filter((r) => !r.isPublic && !(r.key in SKIPPED_ROUTES))
      .flatMap((r) => pathParams(r.path).filter((p) => fixtureFor(r, p) === undefined).map((p) => `${r.key}:${p}`));
    expect(missing).toEqual([]);
    // Every mapped name exists in the fixture, and every skip names a real route.
    const names = new Set(Object.values(PARAM_FIXTURES));
    expect([...names].filter((n) => !(n in CONSTANT_FIXTURES) && !(n in b.ids))).toEqual([]);
    expect(Object.keys(SKIPPED_ROUTES).filter((k) => !routes.some((r) => r.key === k))).toEqual([]);
    expect(byIdRoutes().length).toBeGreaterThan(30);
  });

  it('unregistered param: resolveParams throws for a route nobody mapped', () => {
    expect(() => resolveParams({ key: 'GET /x/:brandNewParam', path: '/x/:brandNewParam' }, b.ids)).toThrow(
      'no fixture for GET /x/:brandNewParam',
    );
  });

  it('cross-tenant: A cannot read B by id', async () => {
    const wrong: string[] = [];
    for (const route of byIdRoutes().filter((r) => r.method === 'GET')) {
      const path = withQuery(route, resolveParams(route, b.ids), b.ids.projectP2!);
      const res = await send(route, path, tokenFor(route, a));
      if (res.status !== 403 && res.status !== 404) wrong.push(`${route.key} ${path} -> ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
    }
    expect(wrong).toEqual([]);
  });

  it('cross-tenant: A cannot write B by id', async () => {
    const wrong: string[] = [];
    const valid = bodies(b.ids);
    for (const route of byIdRoutes().filter((r) => r.method !== 'GET')) {
      const path = resolveParams(route, b.ids);
      // As the brief has it, an empty body; then a valid one. The valid pass (and the empty one on a route with no
      // valid body listed, which takes none) must reach the ownership check: 403 or 404, never a validation 422 that
      // a drifted DTO would turn it into. The empty pass on a route with a body schema only has to be refused.
      const passes: { body: object; reachesOwnership: boolean }[] = [{ body: {}, reachesOwnership: valid[route.key] === undefined }];
      if (valid[route.key] !== undefined) passes.push({ body: valid[route.key]!, reachesOwnership: true });
      for (const { body, reachesOwnership } of passes) {
        const res = await send(route, path, tokenFor(route, a), body);
        const ok = reachesOwnership ? res.status === 403 || res.status === 404 : res.status < 200 || res.status >= 300;
        if (!ok) wrong.push(`${route.key} ${path} ${JSON.stringify(body)} -> ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(await snapshotTenant(ctx, b.companyId)).toEqual(snapshotB);
  });

  /** Every id in the fixture, as text, for a body search. */
  const leaked = (body: string, ids: string[]) => ids.filter((id) => body.includes(id));

  it('cross-tenant: no list leaks B', async () => {
    const wrong: string[] = [];
    const bIds = Object.values(b.ids);
    for (const route of listRoutes()) {
      const path = withQuery(route, resolveParams(route, a.ids), a.ids.projectP2!) + (PROJECT_QUERY_ROUTES.has(route.key) ? '' : listQuery(route, a.ids, a.ids.projectP1!));
      const res = await send(route, path, tokenFor(route, a));
      const text = res.text ?? '';
      if (res.status !== 200) wrong.push(`${route.key} -> ${res.status} (a list must answer to mean anything) ${text.slice(0, 200)}`);
      const found = leaked(text, bIds);
      if (found.length > 0 || text.includes(b.companyName)) wrong.push(`${route.key} -> holds B's ${found.join(', ') || 'company name'}`);
    }
    expect(wrong).toEqual([]);
  });

  it('positive control: B\'s own lists hold its movement and transfer', async () => {
    const movements = await http().get(`/items/${b.ids.item}/card?projectId=${b.ids.projectP2}`).set('Authorization', `Bearer ${b.tokens.management}`).expect(200);
    expect(movements.text).toContain(b.ids.movement);
    const transfers = await http().get('/transfers').set('Authorization', `Bearer ${b.tokens.management}`).expect(200);
    expect(transfers.text).toContain(b.ids.transfer);
  });

  it('cross-project: a P1 storekeeper cannot reach P2 by id', async () => {
    const wrong: string[] = [];
    const valid = bodies(a.ids);
    const storekeeperRoutes = byIdRoutes().filter((r) => (r.roles ?? []).length === 0 || r.roles!.includes(Role.STOREKEEPER));
    // A company-wide param skips a route, unless the route is read-scoped by its projectId query (D-031): the item
    // card names a company-wide item, but what it shows is one project's stock.
    const probed = storekeeperRoutes.filter(
      (r) => PROJECT_QUERY_ROUTES.has(r.key) || !pathParams(r.path).some((p) => fixtureFor(r, p)! in COMPANY_WIDE_FIXTURES),
    );
    // The read-scope routes whose params are constants (reports) or absent (stock balance) are not by-id routes:
    // probe them here too, every one with P2 as its project.
    const readScope = routes.filter((r) => PROJECT_QUERY_ROUTES.has(r.key) || r.key === 'GET /stock/balance');
    expect(readScope.map((r) => r.key).sort()).toEqual([...PROJECT_QUERY_ROUTES, 'GET /stock/balance'].sort());
    for (const route of [...new Set([...probed, ...readScope])]) {
      const resolved = resolveParams(route, a.ids);
      const path =
        route.key === 'GET /stock/balance' ? `${resolved}?itemId=${a.ids.item}&projectId=${a.ids.projectP2}` : withQuery(route, resolved, a.ids.projectP2!);
      const res = await send(route, path, a.tokens.storekeeperP1, valid[route.key]);
      if (res.status !== 403 && res.status !== 404) wrong.push(`${route.key} ${path} -> ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
    }
    expect(probed.length).toBeGreaterThan(5);
    expect(wrong).toEqual([]);
  });

  it('cross-project: P1 storekeeper lists never contain P2 project-scoped ids', async () => {
    const wrong: string[] = [];
    const p2Ids = P2_SCOPED_FIXTURES.map((n) => a.ids[n]!);
    const admitted = listRoutes().filter((r) => (r.roles ?? []).length === 0 || r.roles!.includes(Role.STOREKEEPER));
    let answered = 0;
    for (const route of admitted) {
      const path = withQuery(route, resolveParams(route, a.ids), a.ids.projectP1!) + (PROJECT_QUERY_ROUTES.has(route.key) ? '' : listQuery(route, a.ids, a.ids.projectP1!));
      const res = await send(route, path, a.tokens.storekeeperP1);
      if (res.status === 200) answered += 1;
      const found = leaked(res.text ?? '', p2Ids);
      if (found.length > 0) wrong.push(`${route.key} -> holds P2's ${found.map((id) => Object.keys(a.ids).find((k) => a.ids[k] === id)).join(', ')}`);
    }
    expect(answered).toBeGreaterThan(5);
    expect(wrong).toEqual([]);
  });
});
