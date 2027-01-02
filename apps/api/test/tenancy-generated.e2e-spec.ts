import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { DiscoveryModule } from '@nestjs/core';
import {
  createEditRequestSchema,
  createReturnFromSiteSchema,
  dispatchTransferSchema,
  movementInputByType,
  Role,
  syncTransferReceivePayloadSchema,
  type RoleValue,
} from '@raseed/shared';
import { createTestApp, resetDb, resetThrottle, type TestApp } from './helpers/app';
import { discoverRoutes, pathParams, type Route } from './helpers/route-inventory';
import { withoutRequestId } from './helpers/error-contract';
import { buildTenantFixture, snapshotTenant, type TenantFixture } from './helpers/tenancy-fixtures';

/**
 * Audit gap 13: cross-tenant and cross-project isolation, generated from the route inventory. A new route
 * with a path parameter fails `every parameterised tenant route has a fixture` until it is mapped here, and is
 * then probed by every test below without anyone writing a case for it.
 *
 * Scope: ids in path parameters (and the `projectId` query of the read-scope routes), and ids in request BODIES
 * (`BODY_ID_FIXTURES`, audit-09 T-09c): a foreign `itemId`, `projectId`, `lineId` ... in an otherwise valid body.
 * `every body id field has a fixture` reads each route's zod body schema, and for a correction's `replacement` (a
 * `z.unknown()` parsed later by the target's type) every correctable type's schema, so a new id field fails until it is
 * mapped.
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
  'GET /billing/invoices/:id.pdf:id': 'invoice',
  'POST /billing/invoices/:id/pay:id': 'invoice',
  'POST /billing/paddle/payments/:id/invoice:id': 'cardPayment',
  'GET /billing/invoices/:id/attempt:id': 'invoice',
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
  'POST /imports/:id/undo:id': 'importJob',
  'GET /movements/:id/note.pdf:id': 'movement',
  'PATCH /movements/:id/price:id': 'movement',
  'POST /movements/:id/void:id': 'movement',
  'POST /movements/:id/correct:id': 'movement',
  'PATCH /plans/:id:id': 'planLine',
  'DELETE /plans/:id:id': 'planLine',
  'DELETE /projects/:projectId/lists/:id:id': 'listEntry',
  'GET /projects/:id:id': 'projectP2',
  'PATCH /projects/:id:id': 'projectP2',
  'POST /projects/:id/archive:id': 'projectP2',
  'POST /projects/:id/restore:id': 'projectP2',
  'GET /reports/:id:id': 'reportKind',
  'GET /reports/:id.pdf:id': 'reportKind',
  'GET /reports/:id.xlsx:id': 'reportKind',
  'GET /stock-counts/:id:id': 'stockCount',
  'GET /stock-counts/:id/review:id': 'stockCount',
  'GET /stock-counts/:id/sheet.pdf:id': 'stockCount',
  'GET /stock-counts/:id/sheet.xlsx:id': 'stockCount',
  'POST /stock-counts/:id/items:id': 'stockCount',
  'PATCH /stock-counts/:id/lines:id': 'stockCount',
  'POST /stock-counts/:id/post:id': 'stockCount',
  'POST /stock-counts/:id/cancel:id': 'stockCount',
  'GET /transfers/:id/note.pdf:id': 'transfer',
  'GET /transfers/:id:id': 'transfer',
  'POST /transfers/:id/receive:id': 'transfer',
  'POST /transfers/:id/receive-rest:id': 'transfer',
  'POST /transfers/:id/cancel:id': 'transfer',
  'PATCH /users/:id:id': 'user',
  'POST /users/:id/deactivate:id': 'user',
  'POST /users/:id/reset-password:id': 'user',
  'POST /users/:id/mfa/reset:id': 'user',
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
  'GET /items/:itemId/card.xlsx',
]);

/** Company-wide resources: any project's storekeeper reaches them by design, so the cross-project test skips their routes. */
const COMPANY_WIDE_FIXTURES: Record<string, string> = {
  item: 'the catalog is company-wide (HANDOVER 7.1); stock per project is the card, behind its projectId',
  category: 'the catalog is company-wide',
  customField: 'field definitions are company-wide (D-035)',
  invoice: 'billing is the company\'s (and MANAGEMENT-only)',
  cardPayment: 'billing is the company\'s (and MANAGEMENT-only)',
};

/**
 * Rows inside P2: a P1 storekeeper's (or accountant's) lists must never hold one. P2's own id is not here: GET
 * /transfers/destinations names it by design. The asset is here since O4 (D-107): its only assignment is P2's.
 */
const P2_SCOPED_FIXTURES = ['movement', 'transfer', 'transferLine', 'editRequest', 'asset', 'assetAssignment', 'planLine', 'listEntry', 'importJob', 'stockCount', 'stockCountLine'];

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
    'POST /transfers/:id/receive-rest': { occurredAt: anHourAgo, lines: [{ lineId: ids.transferLine, qty: '1' }] },
    'POST /transfers/:id/cancel': { reason: 'tenancy probe' },
    'POST /stock-counts/:id/items': { itemId: ids.item },
    'PATCH /stock-counts/:id/lines': { lines: [{ lineId: ids.stockCountLine, version: 1, countedQty: '1' }] },
    'POST /stock-counts/:id/post': { reviewKey: '0'.repeat(64) },
    'POST /imports/:id/undo': { reason: 'tenancy probe' },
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

// ---- Body ids (audit-09 T-09c) ----

/**
 * Body fields named like an id that do not name a tenant row, so are not probed. Anything else ending in `Id` or
 * `Ids` in a body schema needs a fixture below.
 */
const NOT_ROW_REFERENCES: Record<string, string> = {
  clientCommandId: 'an idempotency key the client mints; the ledger is keyed per company (composite key), so a foreign one is just a new key',
  planId: 'a plan code (BASIC, PROFESSIONAL, ...), the same word in every company',
};

/** One body for a route: built from the caller's own tenant, with each listed path naming a fixture row. */
interface BodyIdCase {
  body: (ids: Record<string, string>) => object;
  /** Dotted path in the body (`lines[].itemId` is the first line's) -> the fixture name it holds in `body`. */
  ids: Record<string, string>;
  /** Path parameters for this case only (param -> fixture name), where the route's own fixture is the wrong target. */
  params?: Record<string, string>;
}
interface BodyIdFixture {
  cases: BodyIdCase[];
  /** The token that sends it, when `tokenFor`'s choice (management first) is not admitted to what the body does. */
  token?: keyof TenantFixture['tokens'];
  /**
   * The body carries a movement `replacement` (a `z.unknown()` the service parses by the target's type): its id paths
   * are `REPLACEMENT_ID_PATHS`, read from the correctable types' schemas, and every one must be declared.
   */
  replacement?: true;
  /** For a route that answers 200 with per-item results (sync): whether the answer is a refusal. */
  refused?: (res: request.Response) => boolean;
  /** Multipart instead of JSON (the import upload). */
  multipart?: boolean;
  /**
   * A domain refusal accepted for one field instead of 403/404, with why. Each is the answer any unknown uuid gets
   * there (it says nothing about the foreign row) and writes nothing.
   */
  refusedWith?: Record<string, { code: string; why: string }>;
  /** What the own-tenant body answers when it is not a 2xx, and why that still proves the ids were checked first. */
  ownAnswer?: { code: string; why: string };
}

const anHourAgoIso = () => new Date(Date.now() - 3_600_000).toISOString();
const twoHoursAgoIso = () => new Date(Date.now() - 7_200_000).toISOString();
const syncCommand = (type: string, payload: object) => ({
  commands: [{ id: randomUUID(), type, payload, createdAt: new Date().toISOString(), deviceId: 'device-tenancy' }],
});
/** The sync answer is 200 with one result per command: the command's refusal is in it. */
const syncCode = (res: request.Response): string | undefined =>
  res.status === 200 && res.body.results?.[0]?.status === 'REJECTED' ? (res.body.results[0].code as string) : undefined;
const RETURN_SOURCE = { code: 'RETURN_SOURCE_INVALID', why: 'a source issue not found in the return\'s own project and item (returns-adjustments.e2e-spec.ts)' };
const LINES_MISMATCH = { code: 'TRANSFER_LINES_MISMATCH', why: 'the lines must be exactly the transfer\'s own; any other line id is a mismatch' };
const SAME_PROJECT = { code: 'VALIDATION_FAILED', why: 'a correction keeps its movement\'s project (parseReplacementFor); another project is a field error' };
const movementBody = (ids: Record<string, string>, extra: object = {}) => ({
  projectId: ids.projectP1,
  itemId: ids.item,
  qty: '1',
  occurredAt: anHourAgoIso(),
  ...extra,
});
const PROJECT_AND_ITEM = { projectId: 'projectP1', itemId: 'item' };
const linesBody = (ids: Record<string, string>) => ({ projectId: ids.projectP1, occurredAt: anHourAgoIso(), lines: [{ itemId: ids.item, qty: '1' }] });
const PROJECT_AND_LINE = { projectId: 'projectP1', 'lines[].itemId': 'item' };
/** A return from site of P1 against its issue: a correction's replacement for a return target. */
const returnBody = (ids: Record<string, string>) => movementBody(ids, { returnReason: 'EXCESS', sourceMovementId: ids.issueP1 });

/**
 * Every write route whose body names a tenant row, with a valid own-tenant body. The probes swap ONE id at a time
 * for a foreign one (another company's, or P2's for the P1 roles), so each check is proven on its own. Own-tenant
 * values are P1's: the P1 storekeeper's and accountant's bodies must be their own project's to mean anything.
 */
export const BODY_ID_FIXTURES: Record<string, BodyIdFixture> = {
  'POST /billing/extra-seats': { cases: [{ body: (ids) => ({ projectId: ids.projectP1, qty: 1 }), ids: { projectId: 'projectP1' } }] },
  'PUT /billing/extra-seats': { cases: [{ body: (ids) => ({ projectId: ids.projectP1, extraSeats: 3 }), ids: { projectId: 'projectP1' } }] }, // D-233: what it has (tenancy-fixtures.ts)
  'POST /assets/:id/assign': {
    cases: [{ body: (ids) => ({ qty: 1, projectId: ids.projectP1, issuedAt: anHourAgoIso() }), ids: { projectId: 'projectP1' } }],
  },
  'PUT /items/:itemId/project-settings': { cases: [{ body: (ids) => ({ projectId: ids.projectP1, minQty: '1' }), ids: { projectId: 'projectP1' } }] },
  'POST /users': {
    cases: [{ body: (ids) => ({ name: 'Probe user', email: `probe-${ids.company}@example.com`, role: 'STOREKEEPER', homeProjectId: ids.projectP1 }), ids: { homeProjectId: 'projectP1' } }],
  },
  'PATCH /users/:id': { cases: [{ body: (ids) => ({ homeProjectId: ids.projectP1 }), ids: { homeProjectId: 'projectP1' } }] },
  'POST /catalog/items': {
    cases: [{ body: (ids) => ({ code: 'PRB-01', nameEn: 'Probe item', categoryId: ids.category, unit: 'bag' }), ids: { categoryId: 'category' } }],
  },
  'PATCH /catalog/items/:id': { cases: [{ body: (ids) => ({ categoryId: ids.category }), ids: { categoryId: 'category' } }] },
  'POST /plans': { cases: [{ body: (ids) => ({ projectId: ids.projectP1, itemId: ids.item, plannedQty: '5' }), ids: PROJECT_AND_ITEM }] },
  'POST /movements/opening-balance': { cases: [{ body: (ids) => movementBody(ids, { unitCost: '5' }), ids: PROJECT_AND_ITEM }] },
  'POST /movements/receipt': { cases: [{ body: (ids) => movementBody(ids), ids: PROJECT_AND_ITEM }] },
  'POST /movements/issue': { cases: [{ body: (ids) => movementBody(ids), ids: PROJECT_AND_ITEM }] },
  // D-240: several items.
  'POST /movements/receipts': { cases: [{ body: (ids) => linesBody(ids), ids: PROJECT_AND_LINE }] },
  'POST /movements/issues': { cases: [{ body: (ids) => linesBody(ids), ids: PROJECT_AND_LINE }] },
  'POST /movements/return-from-site': {
    cases: [
      {
        body: (ids) => movementBody(ids, { returnReason: 'EXCESS', sourceMovementId: ids.issueP1 }),
        ids: { ...PROJECT_AND_ITEM, sourceMovementId: 'issueP1' },
      },
    ],
    refusedWith: { sourceMovementId: RETURN_SOURCE },
  },
  'POST /movements/return-to-supplier': { cases: [{ body: (ids) => movementBody(ids, { returnReason: 'EXCESS' }), ids: PROJECT_AND_ITEM }] },
  'POST /movements/adjustment': { cases: [{ body: (ids) => movementBody(ids, { direction: 'IN', reason: 'tenancy probe' }), ids: PROJECT_AND_ITEM }] },
  'POST /movements/:id/correct': {
    replacement: true,
    cases: [
      {
        // 99 of the 100 received: P2 has sent 10 on, so a smaller receipt would take it negative.
        // Two hours back, before P2's transfers out, as the receipt it replaces is.
        body: (ids) => ({ reason: 'tenancy probe', replacement: { projectId: ids.projectP2, itemId: ids.item, qty: '99', unitPrice: '800', occurredAt: twoHoursAgoIso() } }),
        ids: { 'replacement.projectId': 'projectP2', 'replacement.itemId': 'item' },
      },
      {
        // A return of P1's as the target, so the replacement names a source.
        params: { id: 'returnP1a' },
        body: (ids) => ({ reason: 'tenancy probe', replacement: returnBody(ids) }),
        ids: { 'replacement.sourceMovementId': 'issueP1' },
      },
    ],
    refusedWith: { 'replacement.projectId': SAME_PROJECT, 'replacement.sourceMovementId': RETURN_SOURCE },
  },
  'POST /edit-requests': {
    token: 'storekeeperP1',
    replacement: true,
    cases: [
      // Two receipts: one pending request per movement (EDIT_REQUEST_PENDING).
      { body: (ids) => ({ kind: 'VOID', movementId: ids.movementP1b, reason: 'tenancy probe' }), ids: { movementId: 'movementP1b' } },
      {
        body: (ids) => ({ kind: 'CORRECT', movementId: ids.movementP1, reason: 'tenancy probe', replacement: movementBody(ids, { qty: '200' }) }),
        ids: { 'replacement.projectId': 'projectP1', 'replacement.itemId': 'item' },
      },
      {
        body: (ids) => ({ kind: 'ISSUE', reason: 'tenancy probe', proposed: movementBody(ids) }),
        ids: { 'proposed.projectId': 'projectP1', 'proposed.itemId': 'item' },
      },
      {
        body: (ids) => ({ kind: 'CORRECT', movementId: ids.returnP1b, reason: 'tenancy probe', replacement: returnBody(ids) }),
        ids: { 'replacement.sourceMovementId': 'issueP1' },
      },
    ],
    refusedWith: { 'replacement.projectId': SAME_PROJECT, 'replacement.sourceMovementId': RETURN_SOURCE },
  },
  'POST /transfers': {
    cases: [
      {
        body: (ids) => ({ fromProjectId: ids.projectP1, toProjectId: ids.projectP3, occurredAt: anHourAgoIso(), lines: [{ itemId: ids.item, qty: '1' }] }),
        ids: { fromProjectId: 'projectP1', toProjectId: 'projectP3', 'lines[].itemId': 'item' },
      },
    ],
  },
  'POST /transfers/:id/receive': {
    cases: [{ body: (ids) => ({ occurredAt: anHourAgoIso(), lines: [{ lineId: ids.transferLine, receivedQty: '1' }] }), ids: { 'lines[].lineId': 'transferLine' } }],
    refusedWith: { 'lines[].lineId': LINES_MISMATCH },
  },
  // M38 (D-243): P1 has no open count; the fixture's is P2's.
  'POST /stock-counts': { cases: [{ body: (ids) => ({ projectId: ids.projectP1 }), ids: { projectId: 'projectP1' } }] },
  'POST /stock-counts/:id/items': { cases: [{ body: (ids) => ({ itemId: ids.item }), ids: { itemId: 'item' } }] },
  'PATCH /stock-counts/:id/lines': {
    cases: [{ body: (ids) => ({ lines: [{ lineId: ids.stockCountLine, version: 1, countedQty: '1' }] }), ids: { 'lines[].lineId': 'stockCountLine' } }],
  },
  // D-239: the lines are checked before the state, and the control above has just received 1 of this transfer's 5.
  'POST /transfers/:id/receive-rest': {
    cases: [{ body: (ids) => ({ occurredAt: anHourAgoIso(), lines: [{ lineId: ids.transferLine, qty: '1' }] }), ids: { 'lines[].lineId': 'transferLine' } }],
    refusedWith: { 'lines[].lineId': LINES_MISMATCH },
  },
  'POST /imports': {
    multipart: true,
    ownAnswer: { code: 'IMPORT_NO_ROWS', why: 'the template has no rows; the project is checked before the rows are (ImportsService.upload)' },
    cases: [{ body: (ids) => ({ kind: 'OPENING_BALANCES', projectId: ids.projectP1 }), ids: { projectId: 'projectP1' } }] },
  // M31 (D-203)
  'POST /billing/paddle/change': { ownAnswer: { code: 'BILLING_ACTION_UNAVAILABLE', why: 'the fixture company has no card subscription; the project is checked first' }, cases: [{ body: (ids) => ({ kind: 'EXTRA_SEATS', projectId: ids.projectP1, qty: 1 }), ids: { projectId: 'projectP1' } }] },
  'POST /billing/paddle/change/preview': { ownAnswer: { code: 'BILLING_ACTION_UNAVAILABLE', why: 'the fixture company has no card subscription; the project is checked first' }, cases: [{ body: (ids) => ({ kind: 'EXTRA_SEATS', projectId: ids.projectP1, qty: 1 }), ids: { projectId: 'projectP1' } }] },
  'POST /sync/commands': {
    token: 'storesManager',
    refused: (res) => ['FORBIDDEN', 'NOT_FOUND'].includes(syncCode(res) ?? ''),
    refusedWith: { 'commands[].payload.sourceMovementId': RETURN_SOURCE, 'commands[].payload.lines[].lineId': LINES_MISMATCH },
    cases: [
      { body: (ids) => syncCommand('RECEIPT', movementBody(ids)), ids: { 'commands[].payload.projectId': 'projectP1', 'commands[].payload.itemId': 'item' } },
      { body: (ids) => syncCommand('ISSUE_LINES', linesBody(ids)), ids: { 'commands[].payload.projectId': 'projectP1', 'commands[].payload.lines[].itemId': 'item' } },
      {
        body: (ids) => syncCommand('RETURN_FROM_SITE', movementBody(ids, { returnReason: 'EXCESS', sourceMovementId: ids.issueP1 })),
        ids: { 'commands[].payload.sourceMovementId': 'issueP1' },
      },
      {
        body: (ids) =>
          syncCommand('TRANSFER_RECEIVE', {
            transferId: ids.transferToP1,
            occurredAt: anHourAgoIso(),
            lines: [{ lineId: ids.transferToP1Line, receivedQty: '1' }],
          }),
        ids: { 'commands[].payload.transferId': 'transferToP1', 'commands[].payload.lines[].lineId': 'transferToP1Line' },
      },
    ],
  },
};

/** Write routes whose body names no tenant row (or that take no body). A new route must be placed in one of the two lists. */
export const NO_BODY_IDS = new Set([
  'POST /billing/checkout',
  'POST /billing/paddle/checkout', // M31 (D-201): a plan and an interval
  'POST /billing/paddle/card', // no body
  'POST /billing/paddle/payments/:id/invoice', // no body
  'POST /billing/invoices/:id/pay',
  'POST /billing/upgrade',
  'POST /billing/extra-projects',
  'PUT /billing/extra-projects',
  'POST /billing/plan',
  'POST /billing/cancel',
  'POST /billing/cancel/undo', // M17-e: empty body
  'POST /legal/banner-seen', // M17c Task 3: no body; the server takes the current version
  'POST /legal/banner-dismiss', // M17c Task 3: no body
  'POST /edit-requests/seen', // D-219: ids that are not the caller's own are ignored (edit-requests.e2e-spec.ts proves it)
  'POST /billing/export-request',
  'POST /auth/change-password',
  'POST /auth/logout',
  'POST /me/verification-email',
  'PATCH /me/locale',
  // M14 (D-110): the user's own two-step sign-in; codes and a password, no ids.
  'POST /me/mfa/enroll/start',
  'POST /me/mfa/enroll/confirm',
  'POST /me/mfa/disable',
  'POST /me/mfa/recovery-codes',
  'PATCH /company',
  'PATCH /company/item-codes', // M37 (D-235): one yes or no
  'POST /projects',
  'PATCH /projects/:id',
  'POST /projects/:id/archive',
  'POST /projects/:id/restore',
  'POST /projects/:projectId/lists',
  'DELETE /projects/:projectId/lists/:id',
  'PATCH /plans/:id',
  'DELETE /plans/:id',
  'POST /assets',
  'PATCH /assets/:id',
  'POST /assets/assignments/:id/return',
  'POST /custom-fields',
  'PATCH /custom-fields/:id',
  'POST /users/:id/deactivate',
  'POST /users/:id/reset-password',
  'POST /users/:id/mfa/reset',
  'POST /users/:id/reactivate',
  'POST /catalog/categories',
  'PATCH /catalog/categories/:id',
  'PATCH /movements/:id/price',
  'POST /movements/:id/void',
  'POST /edit-requests/:id/approve',
  'POST /edit-requests/:id/reject',
  'POST /edit-requests/:id/cancel',
  'POST /transfers/:id/cancel',
  'POST /stock-counts/:id/post', // a review key
  'POST /stock-counts/:id/cancel', // no body
  'POST /imports/:id/commit',
  'POST /imports/:id/undo',
]);

/**
 * Every path in a zod schema whose last key ends in `Id` or `Ids` (`lines[].itemId` for an array of objects). Read
 * through zod 4's public `def` (`def.type`); a `.refine()` keeps its object, so there is no effects wrapper.
 */
export function bodyIdPaths(schema: unknown, prefix = ''): string[] {
  const def = (schema as { def: Record<string, unknown> & { type: string } }).def;
  const inner = (s: unknown, p = prefix) => bodyIdPaths(s, p);
  switch (def.type) {
    case 'object': {
      const shape = (schema as { shape: Record<string, unknown> }).shape;
      return Object.entries(shape).flatMap(([key, value]) => [...(/Ids?$/.test(key) ? [`${prefix}${key}`] : []), ...inner(value, `${prefix}${key}.`)]);
    }
    case 'optional':
    case 'nullable':
    case 'nonoptional':
    case 'default':
    case 'prefault':
    case 'catch':
    case 'readonly':
      return inner(def.innerType);
    case 'array':
      return inner(def.element, `${prefix.replace(/\.$/, '')}[].`);
    case 'union':
      return [...new Set((def.options as unknown[]).flatMap((o) => inner(o)))];
    case 'intersection':
      return [...inner(def.left), ...inner(def.right)];
    case 'pipe': {
      // `.transform()` and `.pipe()` read their input; `z.preprocess()` is a pipe whose input is the transform.
      const input = def.in as { def: { type: string } };
      return inner(input.def.type === 'transform' ? def.out : input);
    }
    default:
      return [];
  }
}

/** The id paths of a correction's `replacement`: every correctable movement type's, read from its schema. */
const REPLACEMENT_ID_PATHS = [...new Set(Object.values(movementInputByType).flatMap((schema) => bodyIdPaths(schema)))].map((p) => `replacement.${p}`);

/** The route's path for one case: the case's own parameter fixtures where it names them, else the route's. */
function casePath(route: Route, c: BodyIdCase, ids: Record<string, string>): string {
  if (!c.params) return resolveParams(route, ids);
  return route.path.replace(/:(\w+)/g, (_m, param: string) => {
    const name = c.params![param];
    if (name === undefined || ids[name] === undefined) throw new Error(`casePath: ${route.key} case names no fixture for :${param}`);
    return ids[name]!;
  });
}

/** A copy of `body` with the value at a dotted path (`a[].b` is `a[0].b`) replaced. */
function withPath(body: object, path: string, value: string): object {
  const copy = structuredClone(body) as Record<string, unknown>;
  const keys = path.split('.');
  let node: Record<string, unknown> = copy;
  keys.forEach((raw, i) => {
    const isArray = raw.endsWith('[]');
    const key = isArray ? raw.slice(0, -2) : raw;
    if (i === keys.length - 1) {
      if (!(key in node)) throw new Error(`withPath: ${path} is not in the fixture body`);
      node[key] = value;
      return;
    }
    const next = node[key];
    node = (isArray ? (next as Record<string, unknown>[])[0] : next) as Record<string, unknown>;
    if (node === undefined) throw new Error(`withPath: ${path} is not in the fixture body`);
  });
  return copy;
}

/** Queries a parameterless list needs to answer 200 at all, naming the caller's own project and item. */
const listQuery = (route: Route, ids: Record<string, string>, ownProjectId: string): string => {
  const q: Record<string, string> = {
    'GET /plans': `projectId=${ownProjectId}`,
    'GET /plans/vs-actual': `projectId=${ownProjectId}`,
    'GET /users': `projectId=${ownProjectId}`,
    'GET /stock/balance': `itemId=${ids.item}&projectId=${ownProjectId}`,
    'GET /movements/returnable-issues': `projectId=${ownProjectId}&itemId=${ids.item}`,
    'GET /movements/suppliers': `projectId=${ownProjectId}`,
    'GET /transfers/destinations': `fromProjectId=${ownProjectId}`,
    'GET /custom-fields': 'entity=ITEM',
    'GET /catalog/items/code-suggestion': `categoryId=${ids.category}`,
    // Both tenants' fixture items are named "Cement <slug>" (helpers/tenancy-fixtures.ts), so this term matches B's item as
    // well as A's: A's own item is found (the list answers non-empty) and a leak of B's would carry B's item id. This probe
    // reaches only the items query: the fixtures hold no document number, so the transfers and movements queries find
    // nothing here. Their isolation is covered by search.e2e-spec.ts "finds nothing of another company's".
    'GET /search': 'q=cement',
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

  /** The role whose token a route is sent with: management when it may, so the guard is never the refusal. */
  const roleFor = (route: Route): RoleValue => {
    const roles = route.roles ?? [];
    if (roles.length === 0 || roles.includes(Role.MANAGEMENT)) return Role.MANAGEMENT;
    if (roles.includes(Role.STORES_MANAGER)) return Role.STORES_MANAGER;
    return Role.STOREKEEPER;
  };

  /** A token of the fixture's for `roleFor(route)` (the P1 storekeeper's for STOREKEEPER). */
  const tokenFor = (route: Route, f: TenantFixture): string => {
    const role = roleFor(route);
    if (role === Role.MANAGEMENT) return f.tokens.management;
    if (role === Role.STORES_MANAGER) return f.tokens.storesManager;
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
    for (const f of [a, b]) {
      const { id } = await ctx.owner.providerTransactionRecord.create({
        data: {
          companyId: f.companyId, provider: 'paddle', status: 'COMPLETED', transactionId: `txn_${f.companyId}`, origin: 'api', currency: 'USD',
          netMinor: 7500, taxMinor: 0, totalMinor: 7500, paidAt: new Date(),
        },
      });
      f.ids.cardPayment = id;
    }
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

  /**
   * M15 (C13, audit-12 T-12e): no existence oracle. Another company's id must get exactly the answer a uuid nobody holds
   * gets (the status and the whole body, code and details, the request id aside: it differs per request by design), on
   * every tenant route that names a row, reads and writes alike; 403-or-404 above is not enough,
   * since a 403 for a found-but-foreign row and a 404 for a missing one would tell the two apart. The random variant
   * swaps every row id in the path, and the read-scope query's project, for a fresh uuid; the token and the body are
   * the same for both sends, and the body names only A's own rows (A's valid body), so the path id alone differs.
   */
  it("cross-tenant: B's id and a random uuid get the same (status, code, details) on every tenant :id route", async () => {
    const differ: string[] = [];
    const notRefused: string[] = [];
    const notAdmitted: string[] = [];
    const ownBodies = bodies(a.ids);
    let compared = 0;
    for (const route of byIdRoutes()) {
      const fresh: Record<string, string> = { projectP2: randomUUID() };
      for (const p of pathParams(route.path)) {
        const name = fixtureFor(route, p)!;
        if (!(name in CONSTANT_FIXTURES)) fresh[name] = randomUUID();
      }
      const randomIds = { ...b.ids, ...fresh };
      const body = route.method === 'GET' ? undefined : (ownBodies[route.key] ?? {});
      const answer = async (ids: Record<string, string>) => {
        const res = await send(route, withQuery(route, resolveParams(route, ids), ids.projectP2!), tokenFor(route, a), body);
        return { status: res.status, body: withoutRequestId(res.body) };
      };
      const foreign = await answer(b.ids);
      const unknown = await answer(randomIds);
      compared += 1;
      if (!isDeepStrictEqual(foreign, unknown)) {
        differ.push(`${route.key}: B's id -> ${JSON.stringify(foreign)}, a random uuid -> ${JSON.stringify(unknown)}`);
      }
      // Not vacuous, as far as this test can tell: both sends were refused with 403 or 404, not stopped by validation
      // (422) or accepted, and with a role the route admits (asserted below), so a 403 is not the role guard's. It does
      // not prove the refusal came from the row lookup itself (a project-scope or permission rule may answer first, for
      // both sends alike); the equality above is what C13 asks for.
      if (![403, 404].includes(foreign.status)) notRefused.push(`${route.key} ${JSON.stringify(body ?? null)} -> ${JSON.stringify(foreign)}`);
      if ((route.roles ?? []).length > 0 && !route.roles!.includes(roleFor(route))) notAdmitted.push(`${route.key} (sent as ${roleFor(route)})`);
    }
    expect(differ).toEqual([]);
    expect(notRefused).toEqual([]);
    expect(notAdmitted).toEqual([]);
    expect(compared).toBeGreaterThan(30);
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

  /** The project-scoped roles of P1 (Q2: an ACCOUNTANT is scoped like a STOREKEEPER), with the routes each is admitted to. */
  const scopedReaders: { role: RoleValue; token: (f: TenantFixture) => string }[] = [
    { role: Role.STOREKEEPER, token: (f) => f.tokens.storekeeperP1 },
    { role: Role.ACCOUNTANT, token: (f) => f.tokens.accountantP1 },
  ];
  const admits = (route: Route, role: RoleValue) => (route.roles ?? []).length === 0 || route.roles!.includes(role);

  const crossProjectById = async (role: RoleValue, token: string) => {
    const wrong: string[] = [];
    const valid = bodies(a.ids);
    const admitted = byIdRoutes().filter((r) => admits(r, role));
    // A company-wide param skips a route, unless the route is read-scoped by its projectId query (D-031): the item
    // card names a company-wide item, but what it shows is one project's stock.
    const probed = admitted.filter(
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
      const res = await send(route, path, token, valid[route.key]);
      if (res.status !== 403 && res.status !== 404) wrong.push(`${route.key} ${path} -> ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
    }
    return { probed, wrong };
  };

  it('cross-project: a P1 storekeeper cannot reach P2 by id', async () => {
    const { probed, wrong } = await crossProjectById(Role.STOREKEEPER, a.tokens.storekeeperP1);
    expect(probed.length).toBeGreaterThan(5);
    expect(probed.map((r) => r.key)).toContain('GET /assets/:id');
    expect(wrong).toEqual([]);
  });

  it('an ACCOUNTANT of project 1 cannot reach project 2 by id', async () => {
    const { probed, wrong } = await crossProjectById(Role.ACCOUNTANT, a.tokens.accountantP1);
    expect(probed.length).toBeGreaterThan(5);
    expect(probed.map((r) => r.key)).toEqual(expect.arrayContaining(['GET /assets/:id', 'GET /transfers/:id', 'PATCH /movements/:id/price']));
    expect(wrong).toEqual([]);
  });

  it('positive control: the P1 storekeeper and accountant reach P1 and their own lists answer', async () => {
    for (const { token } of scopedReaders) {
      const card = await http().get(`/items/${a.ids.item}/card?projectId=${a.ids.projectP1}`).set('Authorization', `Bearer ${token(a)}`).expect(200);
      expect(card.text).toContain(a.ids.movementP1);
    }
  });

  it.each(scopedReaders.map((r) => [r.role, r] as const))('cross-project: P1 %s lists never contain P2 project-scoped ids', async (_role, reader) => {
    const wrong: string[] = [];
    const p2Ids = P2_SCOPED_FIXTURES.map((n) => a.ids[n]!);
    const admitted = listRoutes().filter((r) => admits(r, reader.role));
    let answered = 0;
    for (const route of admitted) {
      const path = withQuery(route, resolveParams(route, a.ids), a.ids.projectP1!) + (PROJECT_QUERY_ROUTES.has(route.key) ? '' : listQuery(route, a.ids, a.ids.projectP1!));
      const res = await send(route, path, reader.token(a));
      if (res.status === 200) answered += 1;
      const found = leaked(res.text ?? '', p2Ids);
      if (found.length > 0) wrong.push(`${route.key} -> holds P2's ${found.map((id) => Object.keys(a.ids).find((k) => a.ids[k] === id)).join(', ')}`);
    }
    expect(answered).toBeGreaterThan(5);
    expect(wrong).toEqual([]);
  });

  // ---- Body ids (audit-09 T-09c) ----

  /** Non-GET tenant routes: what the body-id lists must cover. */
  const writeRoutes = () => tenantRoutes().filter((r) => r.method !== 'GET');

  it('every body id field has a fixture', () => {
    const keys = writeRoutes().map((r) => r.key);
    // Every write route is placed exactly once, and every placed key is a real route.
    expect(keys.filter((k) => !(k in BODY_ID_FIXTURES) && !NO_BODY_IDS.has(k))).toEqual([]);
    expect(keys.filter((k) => k in BODY_ID_FIXTURES && NO_BODY_IDS.has(k))).toEqual([]);
    expect([...Object.keys(BODY_ID_FIXTURES), ...NO_BODY_IDS].filter((k) => !keys.includes(k))).toEqual([]);

    const missing: string[] = [];
    const stale: string[] = [];
    let read = 0;
    for (const route of writeRoutes()) {
      const fixture = BODY_ID_FIXTURES[route.key];
      const declared = new Set(fixture?.cases.flatMap((c) => Object.keys(c.ids)) ?? []);
      const schema = route.body?.schema;
      if (schema === undefined) {
        // Parsed by hand or by a custom pipe: the fixture's declaration is all there is, so it must declare something
        // if the route is in BODY_ID_FIXTURES. The opaque bodies are listed so a new one is noticed.
        if (route.body !== undefined && !['PATCH /company', 'POST /imports', 'POST /sync/commands'].includes(route.key)) {
          missing.push(`${route.key}: a body with no readable zod schema; add it to the opaque list after mapping its ids`);
        }
        continue;
      }
      read += 1;
      const inSchema = [...bodyIdPaths(schema), ...(fixture?.replacement ? REPLACEMENT_ID_PATHS : [])].filter(
        (p) => !(p.split('.').pop()! in NOT_ROW_REFERENCES),
      );
      for (const path of inSchema) if (!declared.has(path)) missing.push(`${route.key}: ${path}`);
      for (const path of declared) if (!inSchema.includes(path)) stale.push(`${route.key}: ${path}`);
    }
    expect(missing).toEqual([]);
    expect(stale).toEqual([]);
    expect(read).toBeGreaterThan(40);
    // Every fixture name a body names exists in the fixture.
    const names = Object.values(BODY_ID_FIXTURES).flatMap((f) => f.cases.flatMap((c) => [...Object.values(c.ids), ...Object.values(c.params ?? {})]));
    // A route whose body carries a replacement has a `replacement` (z.unknown) field the schema reader cannot enter.
    expect(REPLACEMENT_ID_PATHS).toEqual(expect.arrayContaining(['replacement.projectId', 'replacement.itemId', 'replacement.sourceMovementId']));
    expect(names.filter((n) => !(n in a.ids))).toEqual([]);
  });

  it('the schema reader finds nested, array and union ids', () => {
    const route = routes.find((r) => r.key === 'POST /edit-requests')!;
    expect(bodyIdPaths(route.body!.schema).sort()).toEqual(['movementId', 'proposed.clientCommandId', 'proposed.itemId', 'proposed.projectId'].sort());
    expect(bodyIdPaths(routes.find((r) => r.key === 'POST /transfers')!.body!.schema)).toEqual(['fromProjectId', 'toProjectId', 'clientCommandId', 'lines[].itemId']);
  });

  // M25 Task 5: pinned on zod 3 and unchanged on zod 4. The reader returns [] where it cannot descend, so these exact
  // lists are what shows it still enters a refined object, an array, a discriminated union and an intersection.
  it('the schema reader, read straight from the shared schemas (zod 4 move)', () => {
    expect(bodyIdPaths(dispatchTransferSchema)).toEqual(['fromProjectId', 'toProjectId', 'clientCommandId', 'lines[].itemId']);
    expect(bodyIdPaths(createReturnFromSiteSchema)).toEqual(['projectId', 'itemId', 'clientCommandId', 'sourceMovementId']);
    expect(bodyIdPaths(createEditRequestSchema)).toEqual(['movementId', 'proposed.projectId', 'proposed.itemId', 'proposed.clientCommandId']);
    expect(bodyIdPaths(syncTransferReceivePayloadSchema)).toEqual(['transferId', 'clientCommandId', 'lines[].lineId']);
  });

  const tokenOf = (route: Route, f: TenantFixture) => {
    const name = BODY_ID_FIXTURES[route.key]?.token;
    return name ? f.tokens[name] : tokenFor(route, f);
  };

  let importTemplate: Buffer | undefined;
  /** Sends one body: JSON, or multipart with the import template as the file. */
  const sendBody = async (route: Route, path: string, token: string, body: object) => {
    if (!BODY_ID_FIXTURES[route.key]?.multipart) return send(route, path, token, body);
    importTemplate ??= (
      await http()
        .get('/imports/templates/OPENING_BALANCES.xlsx')
        .set('Authorization', `Bearer ${a.tokens.storesManager}`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200)
    ).body as Buffer;
    let r = http().post(path).set('Authorization', `Bearer ${token}`);
    for (const [k, v] of Object.entries(body)) r = r.field(k, String(v));
    return r.attach('file', importTemplate, 'opening.xlsx');
  };
  const isRefusal = (route: Route, field: string, res: request.Response) => {
    const fixture = BODY_ID_FIXTURES[route.key]!;
    const accepted = fixture.refusedWith?.[field]?.code;
    if (accepted !== undefined && (res.body?.code === accepted || syncCode(res) === accepted) && (res.status >= 400 || fixture.refused)) return true;
    return fixture.refused ? fixture.refused(res) : res.status === 403 || res.status === 404;
  };

  /** Extra seats are free in a trial (BILLING_ACTION_UNAVAILABLE before the project is read): A is put on a paid period. */
  const activateA = () =>
    ctx.owner.subscription.update({
      where: { companyId: a.companyId },
      data: { status: 'ACTIVE', trialEndsAt: null, periodEndsAt: new Date(Date.now() + 30 * 86_400_000) },
    });

  /** Fixture rows a P1 role must not reach: P2 itself and everything inside it. */
  const p2Scoped = (name: string) => name === 'projectP2' || P2_SCOPED_FIXTURES.includes(name);
  /** P1's own row in a body -> P2's row of the same kind, for the cross-project body probes. */
  const P2_COUNTERPART: Record<string, string> = {
    projectP1: 'projectP2',
    movementP1: 'movement',
    movementP1b: 'movement',
    issueP1: 'movement',
    transferToP1: 'transfer',
    transferToP1Line: 'transferLine',
  };

  /**
   * A's snapshot without `company_activity_weeks`: the sync route counts the caller's own refusals in the caller's own
   * week row (D-197), so a refused POST /sync/commands probe changes that one table of A by design. B's snapshot stays
   * whole: any week row a probe created in B would change B's hash.
   */
  const snapshotAWithoutWeeks = async () => {
    const { company_activity_weeks: _weeks, ...rest } = await snapshotTenant(ctx, a.companyId);
    return rest;
  };
  const appliedInA = async () =>
    (await ctx.owner.companyActivityWeek.findMany({ where: { companyId: a.companyId } })).reduce((n, r) => n + r.syncApplied, 0);

  it('cross-tenant: a body naming any of B\'s rows is refused and writes nothing', async () => {
    await activateA();
    const snapshotA = await snapshotAWithoutWeeks();
    const appliedBefore = await appliedInA();
    const wrong: string[] = [];
    let probes = 0;
    for (const route of writeRoutes().filter((r) => r.key in BODY_ID_FIXTURES)) {
      for (const c of BODY_ID_FIXTURES[route.key]!.cases) {
        const path = casePath(route, c, a.ids);
        for (const [field, name] of Object.entries(c.ids)) {
          const body = withPath(c.body(a.ids), field, b.ids[name]!);
          const res = await sendBody(route, path, tokenOf(route, a), body);
          probes += 1;
          if (!isRefusal(route, field, res)) wrong.push(`${route.key} ${field}=B.${name} -> ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(probes).toBeGreaterThan(30);
    expect(await snapshotAWithoutWeeks()).toEqual(snapshotA);
    expect(await appliedInA()).toBe(appliedBefore); // the excluded table still shows that nothing was applied
    expect(await snapshotTenant(ctx, b.companyId)).toEqual(snapshotB);
  });

  // For the ACCOUNTANT this is a guard for the future: today the only body-id route admitting it is POST /sync/commands,
  // where the role check refuses every movement command before any id is read.
  it.each([
    ['STOREKEEPER naming P2 in a body is refused', scopedReaders[0]!],
    ['ACCOUNTANT naming P2 in a body is refused (a future guard: today only sync admits it, and its role refuses first)', scopedReaders[1]!],
  ] as const)('cross-project: a P1 %s', async (_title, reader) => {
    const snapshotA = await snapshotAWithoutWeeks();
    const appliedBefore = await appliedInA();
    const wrong: string[] = [];
    let probes = 0;
    // Routes the role is admitted to whose path names nothing of P2's (those are the by-id probes' business).
    const probed = writeRoutes().filter(
      (r) => r.key in BODY_ID_FIXTURES && admits(r, reader.role) && !pathParams(r.path).some((p) => p2Scoped(fixtureFor(r, p) ?? '')),
    );
    for (const route of probed) {
      for (const c of BODY_ID_FIXTURES[route.key]!.cases) {
        const path = casePath(route, c, a.ids);
        for (const [field, name] of Object.entries(c.ids)) {
          // Swap the field for P2's own row of the same kind, where the fixture has one.
          const p2Name = P2_COUNTERPART[name] ?? name;
          if (!p2Scoped(p2Name)) continue;
          const res = await sendBody(route, path, reader.token(a), withPath(c.body(a.ids), field, a.ids[p2Name]!));
          probes += 1;
          if (!isRefusal(route, field, res)) wrong.push(`${route.key} ${field}=${p2Name} -> ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(probes).toBeGreaterThan(reader.role === Role.STOREKEEPER ? 10 : 0);
    expect(await snapshotAWithoutWeeks()).toEqual(snapshotA);
    expect(await appliedInA()).toBe(appliedBefore);
  });

  // Last, since it writes: each probe above swapped one id in a body that is otherwise accepted. Without this, a
  // body refused for some other reason (a drifted schema, a business rule) would make every probe pass vacuously.
  it('positive control: every own-tenant body is accepted', async () => {
    const wrong: string[] = [];
    const accepted = (res: request.Response) =>
      res.status >= 200 && res.status < 300 && (res.body?.results === undefined || res.body.results[0]?.status === 'APPLIED');
    await activateA();
    let sent = 0;
    for (const route of writeRoutes().filter((r) => r.key in BODY_ID_FIXTURES)) {
      // Each body is sent once (most are not repeatable), by the P1 storekeeper where the route admits it and its path
      // names nothing of P2's, else by the probes' token: a body a storekeeper may send, a stores manager may too.
      const byStorekeeper = admits(route, Role.STOREKEEPER) && !pathParams(route.path).some((p) => p2Scoped(fixtureFor(route, p) ?? ''));
      const token = byStorekeeper ? a.tokens.storekeeperP1 : tokenOf(route, a);
      for (const [i, c] of BODY_ID_FIXTURES[route.key]!.cases.entries()) {
        const res = await sendBody(route, casePath(route, c, a.ids), token, c.body(a.ids));
        sent += 1;
        if (!accepted(res) && res.body?.code !== BODY_ID_FIXTURES[route.key]!.ownAnswer?.code) wrong.push(`${route.key} case ${i} (${byStorekeeper ? 'storekeeper' : 'probe token'}) -> ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(sent).toBeGreaterThan(20);
  });
});
