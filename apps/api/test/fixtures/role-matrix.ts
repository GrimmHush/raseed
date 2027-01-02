import { Role, type RoleValue } from '@raseed/shared';

/**
 * The permission matrix (checklist 09, M14 Task 2, ruling M14-h): every route the API serves, keyed
 * `METHOD /path` exactly as `discoverRoutes` names it, with the realm it lives in and, for a tenant
 * route, the roles the RolesGuard admits. `role-matrix.e2e-spec.ts` holds the app to this file both
 * ways: a route missing here, or here but gone, fails; a route whose `@Roles` differs fails; and every
 * role is called on every tenant route and must get exactly this answer from the guard.
 *
 * Adding or changing a line is a decision, reviewed like code. A new tenant route needs `@Roles(...)`
 * or `@AnyTenantRole()` (the guard refuses one with neither, NO_ROLE_DECLARED) AND a line here.
 *
 * `ANY` rows admit every tenant role at the guard; each was reviewed at M14 Task 2 and records what
 * the route served before deny-by-default, unchanged. Their narrowing, where there is one, is a
 * service rule (below), not a role.
 *
 * Service-level rows: rules the matrix cannot show, because the guard admits the role and the service
 * decides. Each stays proven in its own spec:
 * - report roles (`REPORT_ROLES`, D-031): `reports.e2e-spec.ts`;
 * - prices (`assertMayEnterPrices`, `storekeeperCanEnterPrices`, D-106): `movements.e2e-spec.ts`,
 *   `corrections.e2e-spec.ts`, `sync.e2e-spec.ts`;
 * - consolidated views refused to scoped roles (`ProjectAccessService.resolveReadScope`):
 *   `item-card.e2e-spec.ts`, `reports.e2e-spec.ts`;
 * - project scope for STOREKEEPER (home project) and ACCOUNTANT (Q2): `tenancy-generated.e2e-spec.ts`,
 *   `transfers.e2e-spec.ts`;
 * - sync, per command, the online route's roles (`SyncService.rolesOf`): `sync.e2e-spec.ts`;
 * - asset reads (O4, M14 Task 3 changes the scope, not these rows): `assets.e2e-spec.ts`.
 */

export type MatrixRoles = readonly RoleValue[] | 'ANY';

export type MatrixEntry =
  /** `@Public`, no session at all (sign-in, health, the provider webhooks, the public price list). */
  | { realm: 'public' }
  /** Under `/platform`: `@PlatformAuth()` (the platform token), or the platform sign-in steps. */
  | { realm: 'platform' }
  /** A company session; `roles` are what RolesGuard admits. */
  | { realm: 'tenant'; roles: MatrixRoles };

const M = Role.MANAGEMENT;
const SM = Role.STORES_MANAGER;
const SK = Role.STOREKEEPER;
const A = Role.ACCOUNTANT;

const tenant = (roles: MatrixRoles): MatrixEntry => ({ realm: 'tenant', roles });
const PUBLIC: MatrixEntry = { realm: 'public' };
const PLATFORM: MatrixEntry = { realm: 'platform' };

/** Every role, which `ANY` stands for. */
export const ALL_ROLES: readonly RoleValue[] = [M, SM, SK, A];

export const ROLE_MATRIX: Readonly<Record<string, MatrixEntry>> = {
  // Alerts: scope in the service.
  'GET /alerts': tenant('ANY'),

  // Assets (D-028). The reads are open to every role today; O4 (M14 Task 3) scopes them in the service.
  'GET /assets': tenant('ANY'),
  'POST /assets': tenant([SM]),
  'GET /assets/:id': tenant('ANY'),
  'PATCH /assets/:id': tenant([SM]),
  'POST /assets/:id/assign': tenant([SM]),
  'POST /assets/assignments/:id/return': tenant([SM]),

  'GET /audit-logs': tenant([M]),

  // Auth. Logout and change-password are a user's own session and credential.
  'POST /auth/change-password': tenant('ANY'),
  'POST /auth/forgot-password': PUBLIC,
  'POST /auth/login': PUBLIC,
  'POST /auth/logout': tenant('ANY'),
  // M14 (D-110): the second sign-in step; no session exists yet.
  'POST /auth/mfa/verify': PUBLIC,
  'POST /auth/refresh': PUBLIC,
  'POST /auth/reset-password': PUBLIC,
  'POST /auth/signup': PUBLIC,
  'POST /auth/verify-email': PUBLIC,

  // Billing: MANAGEMENT (D-050..D-052), except the price list every role reads (the upgrade prompt).
  'POST /billing/cancel': tenant([M]),
  'POST /billing/cancel/undo': tenant([M]), // M17-e
  'POST /billing/checkout': tenant([M]),
  'POST /billing/export-request': tenant([M]),
  'POST /billing/extra-projects': tenant([M]),
  'PUT /billing/extra-projects': tenant([M]),
  'PUT /billing/extra-seats': tenant([M]),
  'POST /billing/extra-seats': tenant([M]),
  'POST /billing/fake/complete': PUBLIC,
  'GET /billing/invoices': tenant([M]),
  'GET /billing/invoices/:id.pdf': tenant([M]), // M15 Task 16 (C20, P-b, D-131): the invoice document
  'GET /billing/invoices/:id': tenant([M]),
  'POST /billing/invoices/:id/pay': tenant([M]),
  'GET /billing/invoices/:id/attempt': tenant([M]), // M15 (C21, D-123): the pay panel's poll
  'POST /billing/paddle/checkout': tenant([M]), // M31 (D-201)
  'POST /billing/paddle/change': tenant([M]), // M31 (D-203), and the next three
  'POST /billing/paddle/change/preview': tenant([M]),
  'POST /billing/paddle/card': tenant([M]),
  'POST /billing/paddle/payments/:id/invoice': tenant([M]),
  'GET /billing/paddle/config': PUBLIC,
  'POST /billing/plan': tenant([M]),
  'GET /billing/plans': tenant('ANY'),
  'GET /billing/quote': tenant([M]),
  'GET /billing/summary': tenant([M]),
  'POST /billing/upgrade': tenant([M]),
  'POST /billing/webhooks/:provider': PUBLIC,

  // Catalog: everyone reads, STORES_MANAGER writes (D-029).
  'GET /catalog/categories': tenant('ANY'),
  'POST /catalog/categories': tenant([SM]),
  'PATCH /catalog/categories/:id': tenant([SM]),
  'GET /catalog/items': tenant('ANY'),
  'POST /catalog/items': tenant([SM]),
  'GET /catalog/items/code-suggestion': tenant([SM]),
  'GET /catalog/items/same-name': tenant([SM]),
  'GET /catalog/items/:id': tenant('ANY'),
  'PATCH /catalog/items/:id': tenant([SM]),

  'GET /company': tenant('ANY'),
  'PATCH /company': tenant([M]),
  'PATCH /company/item-codes': tenant([M, SM]),

  'GET /custom-fields': tenant('ANY'),
  'POST /custom-fields': tenant([M]),
  'PATCH /custom-fields/:id': tenant([M]),

  'GET /dashboard': tenant([M, SM]),

  'GET /edit-requests': tenant([SM, SK]),
  'POST /edit-requests': tenant([SK]),
  'POST /edit-requests/:id/approve': tenant([SM]),
  'POST /edit-requests/:id/cancel': tenant([SK]),
  'POST /edit-requests/:id/reject': tenant([SM]),
  'GET /edit-requests/pending-count': tenant([SM]),
  'POST /edit-requests/seen': tenant([SK]),

  'GET /health': PUBLIC,
  'GET /health/live': PUBLIC,
  'GET /health/ready': PUBLIC,

  'GET /imports': tenant([SM]),
  'POST /imports': tenant([SM]),
  'GET /imports/:id': tenant([SM]),
  'POST /imports/:id/commit': tenant([SM]),
  // O1 (D-121): STORES_MANAGER only; MANAGEMENT gets 403.
  'POST /imports/:id/undo': tenant([SM]),
  'GET /imports/:id/issues.xlsx': tenant([SM]),
  'GET /imports/templates/:kind.xlsx': tenant([SM]),

  // job realm: bearer JOBS_TOKEN, no tenant session (M15 Task 6, C17, A1, D-122). The backup cron's scheduled work.
  'POST /jobs/:job': { realm: 'public' },

  // M17c (C7): the terms status; every role reads it, the web shows the banners to managers only.
  'GET /legal/status': tenant('ANY'),
  // M17c Task 3 (T3, C6): the terms banner's impressions and dismissal; the banner is management's alone.
  'POST /legal/banner-seen': tenant([M]),
  'POST /legal/banner-dismiss': tenant([M]),

  // Item card: every role, scope and the consolidated view in the service.
  'GET /items/:itemId/card': tenant('ANY'),
  'GET /items/:itemId/card.pdf': tenant('ANY'),
  'GET /items/:itemId/card.xlsx': tenant('ANY'), // M15 Task 16 (C28, D-131): the card's scope, as the PDF
  'GET /items/:itemId/project-settings': tenant([M, SM]),
  'PUT /items/:itemId/project-settings': tenant([SM]),

  // The signed-in user's own record.
  'GET /me': tenant('ANY'),
  'PATCH /me/locale': tenant('ANY'),
  'POST /me/verification-email': tenant('ANY'),
  // M14 (D-110): every role may turn on its own two-step sign-in.
  'POST /me/mfa/enroll/start': tenant('ANY'),
  'POST /me/mfa/enroll/confirm': tenant('ANY'),
  'POST /me/mfa/disable': tenant('ANY'),
  'POST /me/mfa/recovery-codes': tenant('ANY'),

  // Movements. ACCOUNTANT is on no quantity route; it reaches only the price (D-106 holds the storekeeper's).
  'POST /movements/:id/correct': tenant([SM, SK]),
  'PATCH /movements/:id/price': tenant('ANY'),
  'POST /movements/:id/void': tenant([M, SM, SK]),
  'POST /movements/adjustment': tenant([SM]),
  'POST /movements/issue': tenant([SM, SK]),
  'POST /movements/issues': tenant([SM, SK]),
  'POST /movements/opening-balance': tenant([SM]),
  'POST /movements/receipt': tenant([SM, SK]),
  'POST /movements/receipts': tenant([SM, SK]),
  'POST /movements/return-from-site': tenant([SM, SK]),
  'POST /movements/return-to-supplier': tenant([SM, SK]),
  'GET /movements/returnable-issues': tenant([SM, SK]),
  'GET /movements/:id/note.pdf': tenant('ANY'), // M38 (D-244): the item card's scope, decided in the service
  'GET /movements/suppliers': tenant([SM, SK]),
  'GET /movements': tenant('ANY'), // M38 (D-241): the scope is the service's, as the item card's is

  'GET /plans': tenant('ANY'),
  'POST /plans': tenant([SM]),
  'DELETE /plans/:id': tenant([SM]),
  'PATCH /plans/:id': tenant([SM]),
  'GET /plans/vs-actual': tenant('ANY'),

  // Platform admin (D-053): a separate realm, no tenant token reaches it.
  'GET /platform/audit': PLATFORM,
  'POST /platform/auth/login': PLATFORM,
  'POST /platform/auth/mfa/enroll/confirm': PLATFORM,
  'POST /platform/auth/mfa/enroll/start': PLATFORM,
  'POST /platform/auth/mfa/verify': PLATFORM,
  'GET /platform/companies': PLATFORM,
  'GET /platform/companies/:id': PLATFORM,
  'POST /platform/companies/:id/export': PLATFORM,
  'POST /platform/companies/:id/export/reset': PLATFORM,
  'POST /platform/companies/:id/payments': PLATFORM,
  'POST /platform/companies/:id/setup-fee': PLATFORM,
  'PUT /platform/companies/:id/country': PLATFORM, // M15 (C18, D-123)
  'POST /platform/payments/:id/resolve': PLATFORM, // M16 (M15 ruling 36)
  'GET /platform/payment-events/unmatched': PLATFORM,
  'GET /platform/metrics': PLATFORM, // M18 Task 8 (D-172): aggregate counts, @PlatformAuth on the class

  // Projects: every role lists them (scoped in the service); MANAGEMENT creates, archives and restores.
  'GET /projects': tenant('ANY'),
  'POST /projects': tenant([M]),
  'GET /projects/:id': tenant('ANY'),
  'PATCH /projects/:id': tenant([M, SM]),
  'POST /projects/:id/archive': tenant([M]),
  'POST /projects/:id/restore': tenant([M]),
  'GET /projects/:projectId/lists': tenant('ANY'),
  'POST /projects/:projectId/lists': tenant([SM]),
  'DELETE /projects/:projectId/lists/:id': tenant([SM]),

  'GET /public/plans': PUBLIC,
  // M17c (T2, C3): the published Terms versions, for the signup form and the public /terms/{version} page.
  'GET /legal/terms': PUBLIC, // M17c Task 3: the version list (labels and dates)
  'GET /legal/terms/current': PUBLIC,
  'GET /legal/terms/current/meta': PUBLIC,
  'GET /legal/terms/:version': PUBLIC,
  // M17c (C4): Resend's delivery events, Svix-signed; 404 while RESEND_WEBHOOK_SECRET is unset.
  'POST /webhooks/resend': PUBLIC,

  // Reports: the guard admits every role; REPORT_ROLES (D-031) refuses per report in the service.
  'GET /reports/:id': tenant('ANY'),
  'GET /reports/:id.pdf': tenant('ANY'),
  'GET /reports/:id.xlsx': tenant('ANY'),

  'GET /search': tenant([M, SM]),

  'GET /stock/balance': tenant('ANY'),

  // Sync (D-044, D-045): every role; each command is held to its online route's roles.
  'POST /sync/commands': tenant('ANY'),
  'GET /sync/reference': tenant('ANY'),

  // M38 (D-243): the stores manager owns a count; the storekeeper counts; everyone in scope reads it.
  'GET /stock-counts': tenant('ANY'),
  'POST /stock-counts': tenant([SM]),
  'GET /stock-counts/:id': tenant('ANY'),
  'GET /stock-counts/:id/sheet.pdf': tenant('ANY'),
  'GET /stock-counts/:id/sheet.xlsx': tenant('ANY'),
  'POST /stock-counts/:id/items': tenant([SM, SK]),
  'PATCH /stock-counts/:id/lines': tenant([SM, SK]),
  'GET /stock-counts/:id/review': tenant([SM]),
  'POST /stock-counts/:id/post': tenant([SM]),
  'POST /stock-counts/:id/cancel': tenant([SM]),

  'GET /transfers': tenant('ANY'),
  'POST /transfers': tenant([SM, SK]),
  'GET /transfers/:id': tenant('ANY'),
  'GET /transfers/:id/note.pdf': tenant('ANY'), // M38 (D-244): whoever may open the transfer
  'POST /transfers/:id/cancel': tenant([M, SM, SK]),
  'POST /transfers/:id/receive': tenant([SM, SK]),
  'POST /transfers/:id/receive-rest': tenant([SM, SK]),
  'GET /transfers/destinations': tenant([SM, SK]),

  'GET /users': tenant([M, SM]),
  'POST /users': tenant([M]),
  'PATCH /users/:id': tenant([M]),
  'POST /users/:id/deactivate': tenant([M]),
  'POST /users/:id/reactivate': tenant([M]),
  'POST /users/:id/reset-password': tenant([M]),
  // M14 (D-110): a colleague's lost phone.
  'POST /users/:id/mfa/reset': tenant([M]),
};

/** The roles a matrix row admits, `ANY` spelled out. */
export const rolesOf = (roles: MatrixRoles): readonly RoleValue[] => (roles === 'ANY' ? ALL_ROLES : roles);
