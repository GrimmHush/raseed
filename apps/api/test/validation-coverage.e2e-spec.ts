import { Body, Controller, Module, Param, Post, Query } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { createTestApp, type TestApp } from './helpers/app';
import { EXPLAIN_EXEMPT, EXPLAIN_ROUTES } from './fixtures/explain-routes';
import { discoverRoutes, type Route, type RouteInput } from './helpers/route-inventory';

/**
 * The routes that parse a client argument by hand instead of through a `ZodValidationPipe` (audit-10 item 1), keyed by
 * route, with the unpiped argument kinds each has. Nothing else may: a new route ships with a pipe or a line here.
 */
const MANUAL_PARSES: Readonly<Record<string, { kinds: readonly RouteInput['kind'][]; reason: string }>> = {
  'POST /imports': {
    kinds: ['BODY'],
    reason: 'multipart: multer owns the body, then ImportsController.upload parses it with importUploadBodySchema',
  },
  'GET /reports/:id.pdf': { kinds: ['QUERY'], reason: 'the query schema depends on the report id: reportQuerySchemaFor(id)' },
  'GET /reports/:id.xlsx': { kinds: ['QUERY'], reason: 'the query schema depends on the report id: reportQuerySchemaFor(id)' },
  'GET /reports/:id': { kinds: ['QUERY'], reason: 'the query schema depends on the report id: reportQuerySchemaFor(id)' },
  'POST /sync/commands': {
    kinds: ['BODY'],
    reason: 'syncBatchSchema.parse(raw) by hand (its own 2 MB limit); each payload is then parsed by its command schema',
  },
  'GET /legal/terms/:version': {
    kinds: ['PARAM'],
    reason: 'M17c (T2): isTermsVersion(version) by hand, so a malformed label is the same 404 NOT_FOUND as an unknown one',
  },
  'POST /webhooks/resend': {
    kinds: [],
    reason: 'M17c (C4): takes no @Body: the raw Buffer comes through @Req and is verified by its Svix signature before it is parsed',
  },
  'POST /billing/webhooks/:provider': {
    kinds: [],
    reason: 'takes no @Body: the raw Buffer comes through @Req and is verified by HMAC before it is parsed (D-052)',
  },
};

/** One line per client argument no zod pipe checks, outside the allowlist. */
function unvalidated(routes: readonly Route[]): string[] {
  return routes.flatMap((route) =>
    route.inputs
      .filter((input) => !input.validated && !MANUAL_PARSES[route.key]?.kinds.includes(input.kind))
      .map((input) => `${route.key} ${input.kind}${input.name ? `(${input.name})` : ''}`),
  );
}

/** What a forgotten pipe looks like: each client argument read raw. Registered only in this spec's app. */
@Controller('__planted')
class PlantedController {
  @Post(':id')
  unvalidated(@Param('id') id: string, @Query() query: unknown, @Body() body: unknown) {
    return { id, query, body };
  }
}

@Module({ controllers: [PlantedController] })
class PlantedModule {}

const PLANTED = '/__planted';

/**
 * audit-10 items 1 and 2: every client argument is parsed by a shared zod schema at the boundary.
 *
 * Limits (M14 final review, T4-a): the check reads the route metadata Nest's built-in decorators write, so it sees
 * `@Body`, `@Query`, `@Param` (and the like) and their pipes, nothing else. It does not see:
 * - a body read through `@Req()` (`req.body`): the webhook's raw Buffer is one, and its MANUAL_PARSES line is
 *   documentation, not a check; an untyped `@Req().body` on any other route would pass unnoticed;
 * - an argument read through a custom param decorator (`createParamDecorator`), which is skipped;
 * - a pipe passed as a class (`@Body(ZodValidationPipe)`) rather than an instance, which counts as no zod pipe (so
 *   it is reported, not missed), and a global pipe, which this check does not read.
 * No route reads `@Req().body` untyped today; /me/mfa uses `@Body(pipe)`.
 */
describe('validation coverage', () => {
  let ctx: TestApp;
  let routes: Route[];

  beforeAll(async () => {
    ctx = await createTestApp([DiscoveryModule, PlantedModule]);
    routes = discoverRoutes(ctx.app);
  });
  afterAll(() => ctx.close());

  const appRoutes = () => routes.filter((r) => !r.path.startsWith(PLANTED));

  it('every body, query and param argument has a zod pipe', () => {
    // A floor, so an inventory that silently found nothing cannot pass.
    expect(appRoutes().length).toBeGreaterThan(100);
    expect(appRoutes().filter((r) => r.inputs.length > 0).length).toBeGreaterThan(80);
    expect(unvalidated(appRoutes())).toEqual([]);
  });

  it('every allowlisted route exists and still parses exactly those arguments by hand', () => {
    for (const [key, { kinds }] of Object.entries(MANUAL_PARSES)) {
      const route = appRoutes().find((r) => r.key === key);
      expect({ key, found: route !== undefined }).toEqual({ key, found: true });
      const raw = route!.inputs.filter((i) => !i.validated).map((i) => i.kind);
      expect({ key, raw }).toEqual({ key, raw: [...kinds] });
    }
  });

  it('every GET route has an EXPLAIN source in the perf spec or a reasoned exemption', () => {
    const gets = appRoutes()
      .filter((r) => r.method === 'GET')
      .map((r) => r.key);
    const sourced = new Set(EXPLAIN_ROUTES);
    const hint = 'add a source to test/perf/load.e2e-spec.ts or an exemption with its reason';
    expect({ hint, unlisted: gets.filter((k) => !sourced.has(k) && !(k in EXPLAIN_EXEMPT)) }).toEqual({ hint, unlisted: [] });
    expect(Object.keys(EXPLAIN_EXEMPT).filter((k) => !gets.includes(k))).toEqual([]); // no stale exemption
    expect(EXPLAIN_ROUTES.filter((k) => !gets.includes(k))).toEqual([]); // no source for a route that is gone
    expect(Object.keys(EXPLAIN_EXEMPT).filter((k) => sourced.has(k))).toEqual([]); // never both
  });

  it('a planted unvalidated route fails it, argument by argument', () => {
    expect(unvalidated(routes.filter((r) => r.path.startsWith(PLANTED))).sort()).toEqual(
      [`POST ${PLANTED}/:id BODY`, `POST ${PLANTED}/:id PARAM(id)`, `POST ${PLANTED}/:id QUERY`].sort(),
    );
  });

  it('sees a pipe given per argument and one given by @UsePipes', () => {
    const inputsOf = (key: string) => routes.find((r) => r.key === key)?.inputs;
    // Per argument: an idParam and an inline body pipe.
    expect(inputsOf('POST /imports/:id/commit')).toEqual(
      expect.arrayContaining([
        { kind: 'PARAM', name: 'id', validated: true },
        { kind: 'BODY', validated: true },
      ]),
    );
    // Method level: `@UsePipes(new ZodValidationPipe(loginSchema))` with a bare `@Body()`.
    expect(inputsOf('POST /auth/login')).toEqual([{ kind: 'BODY', validated: true }]);
  });
});
