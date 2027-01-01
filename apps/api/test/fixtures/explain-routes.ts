/**
 * Which GET routes have an EXPLAIN source in the opt-in perf spec (`test/perf/load.e2e-spec.ts`) and which are exempt.
 * Kept apart from the perf spec so CI can check it (`validation-coverage.e2e-spec.ts`) without the 50,000-row fixture;
 * the perf spec asserts its own `sources()` equal `EXPLAIN_ROUTES`. Keys are `Route.key` (`METHOD /path`, from
 * `discoverRoutes`).
 */

/** Every distinct route of the perf spec's `sources()`. */
export const EXPLAIN_ROUTES: readonly string[] = [
  'GET /dashboard',
  'GET /reports/:id',
  'GET /catalog/items',
  'GET /catalog/items/:id',
  'GET /catalog/categories',
  'GET /items/:itemId/card',
  'GET /items/:itemId/project-settings',
  'GET /stock/balance',
  'GET /movements',
  'GET /movements/returnable-issues',
  'GET /movements/suppliers',
  'GET /transfers',
  'GET /transfers/destinations',
  'GET /transfers/:id',
  'GET /stock-counts',
  'GET /stock-counts/:id',
  'GET /stock-counts/:id/review',
  'GET /edit-requests',
  'GET /edit-requests/pending-count',
  'GET /alerts',
  'GET /search',
  'GET /audit-logs',
  'GET /sync/reference',
  'GET /assets',
  'GET /assets/:id',
  'GET /plans',
  'GET /plans/vs-actual',
  'GET /imports',
  'GET /imports/:id',
  'GET /imports/templates/:kind.xlsx',
  'GET /projects',
  'GET /projects/:id',
  'GET /projects/:projectId/lists',
  'GET /users',
  'GET /custom-fields',
  'GET /company',
  'GET /me',
  'GET /legal/status',
  'GET /billing/plans',
  'GET /billing/summary',
  'GET /billing/quote',
  'GET /billing/invoices',
  'GET /billing/invoices/:id',
  'GET /billing/invoices/:id.pdf',
  'GET /billing/invoices/:id/attempt',
];

/**
 * GET routes with no EXPLAIN source, each with its reason. A reason is one of: "one row by primary key"; "same
 * statements as `<route>`" (a file export of a route that has a source: the same statement shapes, with as many rows
 * as the export's window or page holds, so the plan is the source's but the row count may be larger); "no database
 * read"; "platform route, not tenant data" (no tenant table is read; the health routes run one constant query).
 * A route is either sourced or exempt, never both: the CI check fails on a route that is both.
 */
export const EXPLAIN_EXEMPT: Readonly<Record<string, string>> = {
  'GET /reports/:id.pdf': 'same statements as `GET /reports/:id`, rows set by the report window',
  'GET /reports/:id.xlsx': 'same statements as `GET /reports/:id`, rows set by the report window',
  'GET /items/:itemId/card.pdf': 'same statement shapes as `GET /items/:itemId/card`, over the whole window, not one page',
  'GET /items/:itemId/card.xlsx': 'same statement shapes as `GET /items/:itemId/card`, over the whole window, not one page',
  'GET /transfers/:id/note.pdf': 'same statements as `GET /transfers/:id`',
  'GET /movements/:id/note.pdf': 'one row by primary key, then its document\'s lines (at most 50, and their corrections) by `(companyId, documentId)`',
  'GET /stock-counts/:id/sheet.pdf': 'same statement shapes as `GET /stock-counts/:id`, the items alone',
  'GET /stock-counts/:id/sheet.xlsx': 'same statement shapes as `GET /stock-counts/:id`, the items alone',
  'GET /catalog/items/code-suggestion': 'same statements as `GET /sync/reference`, whose items read takes every item of the company too',
  'GET /catalog/items/same-name': 'same statements as `GET /catalog/items`: the search fold over the company\'s two name columns',
  'GET /imports/:id/issues.xlsx': 'same statement shapes as `GET /imports/:id`, over every issue, not one page',
  'GET /health': 'platform route, not tenant data: one `SELECT current_database()`',
  'GET /billing/paddle/config': 'no database read',
  'GET /health/live': 'no database read',
  'GET /health/ready': 'platform route, not tenant data: one `SELECT 1`',
  'GET /public/plans': 'platform route, not tenant data',
  'GET /legal/terms': 'platform route, not tenant data',
  'GET /legal/terms/current': 'platform route, not tenant data',
  'GET /legal/terms/current/meta': 'platform route, not tenant data',
  'GET /legal/terms/:version': 'platform route, not tenant data',
  'GET /platform/companies': 'platform route, not tenant data',
  'GET /platform/companies/:id': 'platform route, not tenant data',
  'GET /platform/payment-events/unmatched': 'platform route, not tenant data',
  'GET /platform/audit': 'platform route, not tenant data',
  'GET /platform/metrics': 'platform route, not tenant data',
};
