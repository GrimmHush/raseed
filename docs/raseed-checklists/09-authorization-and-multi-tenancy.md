# 09 Authorization and Multi-Tenancy

The worst possible bug in Raseed is one company seeing another company's stock or prices. Treat tenancy as the top security property.

*M14 (2026-12-14, branch `m14-checklists-08-10`, record in `docs/M14-CLOSEOUT.md`): each done item carries an "M14 evidence" pointer (a `file:symbol`, a test name or a D-number; paths under `apps/api/` unless they start with another top folder). Items marked "(audit-09)" were found already done when the code was read for the M14 audit (`.superpowers/sdd/2026-12-13-m14-checklists-08-10/audit-09.md`). **[owner]** items wait on the client's answer to HANDOVER Q1 or Q2. Threat model: `docs/THREAT-MODEL.md` section 1.*

## Tenant isolation [v1]
- [x] `companyId` on every tenant table, non-null, indexed
  - M14 evidence (audit-09): every tenant model in `prisma/schema.prisma` has a required `companyId` and an index or unique that leads with it; global tables are listed in `src/tenancy/tenant-models.ts` `GLOBAL_MODELS`. Guards: `src/tenancy/tenant.extension.test.ts` (every model accounted for), `test/rls.e2e-spec.ts` coverage guard.
- [x] `companyId` taken only from the authenticated token, never from request body, query, or path
  - M14 evidence (audit-09): `src/tenancy/tenant-session-check.ts` `TenantSessionCheck.contextFor` builds the context from the token's `cid`; no tenant schema carries `companyId`; `src/tenancy/tenant.extension.ts` `assertNotForged` refuses a forged key. Tests: `test/tenant-isolation.e2e-spec.ts`, `test/mass-assignment.e2e-spec.ts` (B's `companyId` in bodies is ignored).
- [x] Prisma client extension injects `companyId` filters on every tenant model query
  - M14 evidence (audit-09): `src/tenancy/tenant.extension.ts` `applyTenantExtension`, `buildTenantArgs` (filtered ops, creates, upserts; unique-keyed ops and raw SQL are left to RLS, as the file says). Tests: `tenant.extension.test.ts`, `test/tenant-isolation.e2e-spec.ts`.
- [x] Postgres Row Level Security enabled and forced (`FORCE ROW LEVEL SECURITY`) on tenant tables
  - M14 evidence (audit-09): `ENABLE` + `FORCE` and the `tenant_isolation` policy on every tenant table (D-004), including M14's `user_mfa` (D-110). Tests: `test/rls.e2e-spec.ts` (from the catalog); `src/prisma/prisma.service.ts` `assertConstrained` refuses to boot otherwise.
- [x] App connects as a non-owner, non-superuser role so RLS applies; migrations run as a separate role
  - M14 evidence (audit-09): `docker/provision-roles.sql` (`raseed_owner` migrates; `raseed_app`, `raseed_auth`, `raseed_platform` are `NOBYPASSRLS`); `PrismaService.assertConstrained` refuses a superuser, BYPASSRLS, a table owner or a context-free read. Tests: `test/boot-guard.e2e-spec.ts`, `test/rls.e2e-spec.ts`. D-003, D-004, D-055.
- [x] Tenant context set per transaction (`SET LOCAL app.company_id`), never per connection, so pooled connections cannot leak context
  - M14 evidence (audit-09): `src/prisma/prisma.service.ts` `runInTenant` sets `app.current_company_id` with `set_config(..., true)` (transaction-local) first; `TenantTransactionInterceptor` opens one per request. Test: `test/rls.e2e-spec.ts` "does not leak the context across transactions on a pooled connection".
- [x] Raw SQL (`$queryRaw`) reviewed: every query includes the tenant filter or runs under RLS
  - M14 evidence (audit-09, `7875907`): every tenant `$queryRaw`/`$executeRaw` runs on the tenant transaction's client, under RLS; the cross-tenant clients touch global tables only. `apps/api/eslint.config.mjs` bans `$queryRawUnsafe`, `$executeRawUnsafe` and `Prisma.raw` under `src` (since M18, D-164; it was `apps/api/.eslintrc.cjs`).
- [x] Background jobs carry `companyId` explicitly and set tenant context before DB access
  - N/A: there are no in-process background jobs (no `@Cron`, `@Interval` or queue). Subscription transitions are lazy (D-048); the payment webhook and the platform console already run `runInTenant(systemTenantContext(companyId, requestId))` (`src/tenancy/tenant-context.ts`, D-052, D-055). The Railway crons (backup, synthetic check) run outside the app role. The rule for a future job is in `docs/AGENT-HANDOVER.md` §4.
  - M15 (D-122): background jobs now exist and follow that rule. `POST /jobs/:job` (`src/jobs/jobs.controller.ts` `JobsController`, called by the `backup` cron) runs each company through `runInTenant(systemTenantContext(companyId, requestId))` as `raseed_app` under RLS; the only cross-tenant read is the company id list (`PlatformDirectoryService.listCompanyIdsAfter`). Test: `test/jobs.e2e-spec.ts` "pages companies with nextCursor and skips JOBS_SKIP_COMPANY_IDS".
- [x] Caches, file storage paths, and exports keyed by `companyId`
  - M14 evidence (audit-09): there is no server cache or file store; exports are rendered in the request from RLS-scoped data with `Cache-Control: no-store`; uploads are parsed in memory into `import_jobs.rows` (RLS); the service worker caches no API response (D-047). The offline store is keyed by user id (`apps/web/src/offline/db.ts`).
- [x] Unique constraints scoped per company where business-unique (item codes)
  - M14 evidence (audit-09): `Item @@unique([companyId, code])`, categories, projects, field definitions, invoice numbers and payment events are per company. Sign-in identifiers (`users.email`, `users.phone`) and `companies.signupEmailKey` are global on purpose (D-095).

## Object-level authorization (IDOR) [v1]
- [x] Every endpoint taking an ID checks the object belongs to the caller's company AND is within the caller's project scope
  - M10 evidence, path ids done (`f47bc07`, `2f2ad98`, gap 13): `test/tenancy-generated.e2e-spec.ts` probes every route with a path-parameter id, and the read-scope routes with `?projectId`, from the route inventory. **Scope:** ids in the request BODY (a foreign `itemId` in a movement) are not generated; `test/cross-tenant-fk.e2e-spec.ts` and RLS cover them. Not ticked: the body-id half is covered by other tests, not by this one.
  - M14 evidence (`47cb750`, `c5863e6`, `66ec2b4`): the body-id half is generated too. `test/tenancy-generated.e2e-spec.ts` `BODY_ID_FIXTURES` and `NO_BODY_IDS` cover every non-GET tenant route; "every body id field has a fixture" reads each body's zod schema and fails on an unmapped id field; "cross-tenant: a body naming any of B's rows is refused and writes nothing"; the cross-project body probes for a P1 STOREKEEPER and ACCOUNTANT; "an ACCOUNTANT of project 1 cannot reach project 2 by id". It found and fixed one gap: an edit request stored a foreign `itemId` (now 404 at submit, `EditRequestsService`).
- [x] UUIDs used for IDs (not sequential), but authorization never relies on unguessability
  - M14 evidence (audit-09): every tenant primary key is `@default(uuid()) @db.Uuid`; the generated probes use real foreign ids, so they prove RLS and `assertCanAccess`, not the id's secrecy.
- [x] STOREKEEPER restricted to `homeProjectId` for reads and writes, including item card, transfers, and sync
  - M14 evidence (`47cb750`): `src/projects/project-access.service.ts` `assertCanAccess`, `scopeFilter`, `resolveReadScope`, re-checked per request. Tests: `test/item-card.e2e-spec.ts`, `test/transfers.e2e-spec.ts`, `test/sync-reference.e2e-spec.ts`, and since M14 `test/sync.e2e-spec.ts` "a storekeeper command naming another project is FORBIDDEN" (RECEIPT, ISSUE, RETURN_TO_SUPPLIER and TRANSFER_RECEIVE naming project B are REJECTED, an own-project command applies). Assets too (D-107, below).
- [x] Destination storekeeper sees only transfers addressed to their project
  - M14 evidence (audit-09): `TransfersService` visibility. Test: `test/transfers.e2e-spec.ts` "A's storekeeper lists A's outgoing; B's sees it incoming; C's storekeeper sees neither"; the generated probes cover `GET /transfers/:id`.
- [ ] ACCOUNTANT scope follows the decision on Q2 **[owner]**
  - M14 note (audit-09): built on the working assumption (DECISIONS open questions, Q2: ACCOUNTANT scoped to `homeProjectId`; `ProjectAccessService` treats it as scoped; D-107 scopes its asset reads). **[owner]:** confirm with the client; AGENT-HANDOVER §7 still lists Q2 as open.

## Role and function-level authorization [v1]
- [x] Guards on every controller (deny by default; endpoints without an explicit role decorator fail a test)
  - M14 evidence (`4d8d2b8`, ruling M14-h): `src/auth/guards/roles.guard.ts` `RolesGuard` refuses a non-public route with no or empty roles (403 `NO_ROLE_DECLARED`); `src/auth/decorators/roles.decorator.ts` `AnyTenantRole` marks each route that admits every role. Tests: `roles.guard.test.ts`, `test/guards.e2e-spec.ts` "refuses a route that declares no roles…", `test/role-matrix.e2e-spec.ts` "every tenant route has a matrix entry".
- [x] Service-level checks for business rules (catalog edits only by STORES_MANAGER; prices only by ACCOUNTANT or when `storekeeperCanEnterPrices`)
  - M14 evidence (`4781a82`, `62fb46c`, D-106, owner ruling O3): catalog writes are `@Roles(STORES_MANAGER)` (audit-09, `test/catalog.e2e-spec.ts`). A STOREKEEPER's price on entry is now refused: `src/movements/movements.service.ts` `createReceipt` calls `assertMayEnterPrices`, and `src/movements/corrections.service.ts` `entersNewPrice` refuses a changed price in a correction (403 `PRICE_NOT_ALLOWED`; a queued command becomes a REJECTED sync issue). Tests: `test/movements.e2e-spec.ts` "a storekeeper receipt with a price is refused when storekeepers may not enter prices", `test/corrections.e2e-spec.ts`, `test/sync.e2e-spec.ts` (O3).
- [x] Field-level rules: ACCOUNTANT can change prices but not quantities; enforced server-side
  - M14 evidence (`4d8d2b8`, `47cb750`): ACCOUNTANT is on no quantity route's roles; `PATCH /movements/:id/price` writes only the price. Tests: `test/role-matrix.e2e-spec.ts` "an ACCOUNTANT cannot post a quantity movement" (13 quantity routes refused by the guard, nothing written; positive control on the price route), and `test/sync.e2e-spec.ts` (an ACCOUNTANT RECEIPT command is REJECTED FORBIDDEN).
- [x] Master consolidated view never accessible to STOREKEEPER
  - M14 evidence (audit-09): `ProjectAccessService.resolveReadScope` refuses no-project reads to scoped roles; `GET /dashboard` is MANAGEMENT and STORES_MANAGER; `REPORT_ROLES` (D-031). Tests: `test/item-card.e2e-spec.ts`, `test/reports.e2e-spec.ts` (the consolidated view refused to scoped roles).
- [x] Role changes take effect immediately (re-checked per request, not only from token claims), or token invalidated on change
  - M14 evidence (audit-09): `TenantSessionCheck.verify` re-reads `role` and `homeProjectId` in every request's transaction and refuses a token whose claims differ. Tests: `test/guards.e2e-spec.ts` (a stale token after a demotion), `test/users.e2e-spec.ts`.
- [x] A user cannot change their own role or elevate others beyond their own role
  - M14 evidence (audit-09): only MANAGEMENT, the top role, changes roles (`PATCH /users/:id`); self-change is refused `SELF_CHANGE`; the last MANAGEMENT user is guarded under the company lock. Tests: `test/users.e2e-spec.ts` "refuses to let a manager demote or deactivate themselves", `test/mass-assignment.e2e-spec.ts` (`role` on oneself refused).
- [x] STORES_MANAGER sees the Users screen read-only (list only; add, edit, deactivate, reactivate are MANAGEMENT only, enforced by `@Roles`), and the UI and user manual say "view only" *(added 2026-12-10, partner feedback)*
  - M8 evidence: the API already enforces MANAGEMENT-only writes with `@Roles`. `Users.test.tsx` "a STORES_MANAGER sees no action" (`d58f828`). The manual says the screen is for viewing only (chapters 2 and 4). Still open: the UI itself does not say "view only".
  - M14 evidence (`39e6cbd`): the UI says it. `apps/web/src/routes/Users.tsx` shows `settings:users.viewOnly` ("View only. Only management can add, edit or deactivate users.", en and ar) to a STORES_MANAGER; `Users.test.tsx` asserts it, and that MANAGEMENT does not see it.

## Plan and seat limits [v1]
- [x] Limits checked inside a transaction with `SELECT ... FOR UPDATE` on the company row
  - M14 evidence (audit-09, D-114): `src/entitlements/entitlements.service.ts` `lockCompany` takes `SELECT … FOR NO KEY UPDATE` on the company row, not `FOR UPDATE`: it serialises every limit check the same way but does not block the `FOR KEY SHARE` that every foreign-key insert referencing the company takes. Tests: `test/entitlements.lock.e2e-spec.ts` "serialises two concurrent limit checks on the same company", `test/users.e2e-spec.ts` "10 parallel adds at seat 2 of 3 give exactly 1 success".
- [x] API rejects with `PLAN_PROJECT_LIMIT` / `SEAT_LIMIT`; UI also disables
  - M14 evidence (audit-09): `EntitlementsService.assertCanAddProject`, `assertCanAddSeat`; web `routes/Projects.tsx` `limitReached`, `components/AddUserForm.tsx` `seatsFull`. Tests: `test/entitlements.limits.e2e-spec.ts`, `test/users.e2e-spec.ts`, `Projects.test.tsx`, `Users.test.tsx`.
- [ ] Seat counting rule follows Q1 decision **[owner]**
  - M14 note (audit-09): built as D-015 (every user takes a seat in one home project) and accepted by delegated judgement in D-029; AGENT-HANDOVER §7 still lists Q1 as open with the client. **[owner]:** confirm with the client.
- [x] Reactivating a user re-checks seat availability
  - M14 evidence (audit-09): reactivation calls `assertCanAddSeat`. Tests: `test/users.e2e-spec.ts` "refuses to reactivate a user when the project is full", `Users.test.tsx`.
- [x] Downgrade blocked unless usage fits
  - M14 evidence (audit-09): `EntitlementsService.downgradeFit` under the company lock, 409 `PLAN_DOWNGRADE_BLOCKED` (D-051, D-071). Tests: `test/entitlements.limits.e2e-spec.ts`, `test/billing.e2e-spec.ts`, `test/billing-extra-projects.e2e-spec.ts`.
- [x] Project limit = plan `maxProjects` + purchased extra projects, checked under the company lock; ENTERPRISE is no longer unlimited *(added 2026-12-10, partner feedback)*
  - M8 evidence (`0f2b318`, `ebc70f0`, D-067): `assertCanAddProject` counts `maxProjects + extraProjects` under the company lock. Tests: `entitlements.limits.e2e-spec.ts` (ENTERPRISE refuses the 6th; 1 extra allows the 6th; 5 parallel creations at 5 of 6 give exactly 1), `projects.e2e-spec.ts` "caps at 5".

## Subscription state enforcement [v1]
- [x] Global guard rejects all mutating endpoints and all export/print endpoints when READ_ONLY, with `SUBSCRIPTION_READ_ONLY`
  - M14 evidence (audit-09): `TenantTransactionInterceptor` with `TenantSessionCheck.verify`'s gate (D-049). Test: `test/subscription-readonly.e2e-spec.ts` (every write and export route from the route inventory, for READ_ONLY and CANCELLED).
- [x] Sync endpoint respects READ_ONLY
  - M14 evidence (audit-09): `src/billing/subscription-access.decorators.ts` `ReadOnlyCheckedPerCommand` on `POST /sync/commands` refuses each command. Tests: `test/sync.e2e-spec.ts`, `test/subscription-readonly.e2e-spec.ts` (`/sync/reference` says `writable: false`).
- [x] Allowlist of endpoints still permitted in READ_ONLY (login, view, pay, billing) is explicit and tested
  - M14 evidence (audit-09): `test/subscription-readonly.e2e-spec.ts` `NOT_WRITE_ALLOWLIST`, each entry with its D-049 to D-053 reason; an unlisted exemption fails it. M14's `/me/mfa` routes are `@AllowWhenReadOnly` (D-110).

## Platform admin
- [x] Separate module, separate guard, separate role; not reachable by any tenant role
  - M14 evidence (audit-09, `4d8d2b8`): `src/platform/` (its own token audience, `raseed_platform` role, mandatory TOTP; `@PlatformAuth()` on the class). Tests: `test/platform-admin.e2e-spec.ts`, and `test/role-matrix.e2e-spec.ts` "no tenant token reaches a platform route" and "keeps the platform realm behind its own guard, except the sign-in steps".
- [x] All platform admin actions audited
  - M10 evidence (`0c49259`, D-087, Ruling M10-g): `platform_audit_logs` records sign-in, failed sign-in, MFA events and every console write or per-company action (`COMPANY_VIEWED`, `PAYMENT_RECORDED`, `SETUP_FEE_RECORDED`, `EXPORT_SERVED`, `EXPORT_RESET`), with the admin, company, IP and request id. Append-only: `raseed_platform` holds SELECT and INSERT, and a trigger refuses UPDATE and DELETE to every role including the owner. Tests: `test/platform-audit.e2e-spec.ts` (each action writes its row; a refused action writes none; the grants and the trigger), `PlatformAudit.test.tsx`. Reads of the company list, the unmatched-payments list and the audit view itself are not audited.
  - M14 (D-109): the tripping refusal of a platform sign-in writes `PLATFORM_SIGN_IN_LOCKED`.
- [x] Cross-tenant queries only in platform admin code paths, reviewed
  - M14 evidence (audit-09): only `PrismaService.unsafeCrossTenantAuth` and `unsafeCrossTenantPlatform` cross tenants; `crossTenantSelectors` (`eslint-shared.cjs` `baseConfig`, with the per-name exemptions in `apps/api/eslint.config.mjs` since M18, D-164; it was the root `.eslintrc.cjs`) bans them outside `auth/auth.service.ts`, `auth/pg-throttler.storage.ts` and `platform/platform-directory.service.ts`; per-company platform work runs in `runInTenant(systemTenantContext(...))` (D-053). The `tenant:reset-mfa` CLI uses a system tenant context, not a cross-tenant client (D-110).

## Verify before done
- [x] Automated tenancy test: for every endpoint, company B's token against company A's resource IDs returns 404/403 (generated from the route list so new endpoints are covered automatically)
  - M10 evidence (`f47bc07`, `2f2ad98`, gap 13): `test/tenancy-generated.e2e-spec.ts` builds its cases from `test/helpers/route-inventory.ts`. A new route with a path parameter fails `every parameterised tenant route has a fixture` until it is mapped, then the cross-tenant read, write and list probes cover it without a new case. A positive control proves company B's own data is reachable. **Scope:** path-parameter and `?projectId` ids are generated; request-BODY ids are covered by `test/cross-tenant-fk.e2e-spec.ts` and RLS, not generated.
  - M14: body ids are generated too (see the IDOR item above).
- [x] Automated project-scope test: storekeeper of project 1 against project 2 resources for every endpoint
  - M10 evidence (`f47bc07`, `2f2ad98`, gap 13): the same spec's cross-project cases: a project 1 storekeeper cannot reach project 2 by id, and project 1 lists never hold project 2's ids. Same scope as above (path and `?projectId` ids; body ids are not generated).
  - M14: rerun for the ACCOUNTANT and extended to body ids (`c5863e6`).
- [x] Automated role matrix test: every role against every endpoint, compared to an expected permission matrix file
  - M14 evidence (`4d8d2b8`): `test/fixtures/role-matrix.ts` `ROLE_MATRIX` (route key → realm and roles); `test/role-matrix.e2e-spec.ts` "every role gets exactly the matrix answer" calls every tenant route with each role and asserts on the guard's own verdict, not on the status alone. Mutations (a flipped row, a removed decorator, an extra role) each fail it (Task 2 report).
- [x] RLS test: a raw query without tenant context returns zero rows
  - M14 evidence (audit-09): `test/rls.e2e-spec.ts` "returns no rows when no company context is set"; `test/tenant-isolation.e2e-spec.ts`; the boot guard's context-free `companies` read.
- [x] Concurrency test: 10 parallel "add user" requests at seat 2 of 3 result in exactly 1 success
  - M14 evidence (`47cb750`): `test/users.e2e-spec.ts` "10 parallel adds at seat 2 of 3 give exactly 1 success" (all ten parked on the company lock; 1 × 201, 9 × 409 `SEAT_LIMIT`, three seat holders). With `lockCompany` removed from `assertCanAddSeat` it fails with ten 201s. The e2e pool is `connection_limit=15` for it (D-114).
- [x] READ_ONLY test: every mutating and export endpoint rejected
  - M14 evidence (audit-09): `test/subscription-readonly.e2e-spec.ts`, generated from the route inventory, for READ_ONLY and CANCELLED.
