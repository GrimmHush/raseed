# 09 Authorization and Multi-Tenancy

The worst possible bug in Raseed is one company seeing another company's stock or prices. Treat tenancy as the top security property.

## Tenant isolation [v1]
- [ ] `companyId` on every tenant table, non-null, indexed
- [ ] `companyId` taken only from the authenticated token, never from request body, query, or path
- [ ] Prisma client extension injects `companyId` filters on every tenant model query
- [ ] Postgres Row Level Security enabled and forced (`FORCE ROW LEVEL SECURITY`) on tenant tables
- [ ] App connects as a non-owner, non-superuser role so RLS applies; migrations run as a separate role
- [ ] Tenant context set per transaction (`SET LOCAL app.company_id`), never per connection, so pooled connections cannot leak context
- [ ] Raw SQL (`$queryRaw`) reviewed: every query includes the tenant filter or runs under RLS
- [ ] Background jobs carry `companyId` explicitly and set tenant context before DB access
- [ ] Caches, file storage paths, and exports keyed by `companyId`
- [ ] Unique constraints scoped per company where business-unique (item codes)

## Object-level authorization (IDOR) [v1]
- [ ] Every endpoint taking an ID checks the object belongs to the caller's company AND is within the caller's project scope
  - M10 evidence, path ids done (`f47bc07`, `2f2ad98`, gap 13): `test/tenancy-generated.e2e-spec.ts` probes every route with a path-parameter id, and the read-scope routes with `?projectId`, from the route inventory. **Scope:** ids in the request BODY (a foreign `itemId` in a movement) are not generated; `test/cross-tenant-fk.e2e-spec.ts` and RLS cover them. Not ticked: the body-id half is covered by other tests, not by this one.
- [ ] UUIDs used for IDs (not sequential), but authorization never relies on unguessability
- [ ] STOREKEEPER restricted to `homeProjectId` for reads and writes, including item card, transfers, and sync
- [ ] Destination storekeeper sees only transfers addressed to their project
- [ ] ACCOUNTANT scope follows the decision on Q2 **[owner]**

## Role and function-level authorization [v1]
- [ ] Guards on every controller (deny by default; endpoints without an explicit role decorator fail a test)
- [ ] Service-level checks for business rules (catalog edits only by STORES_MANAGER; prices only by ACCOUNTANT or when `storekeeperCanEnterPrices`)
- [ ] Field-level rules: ACCOUNTANT can change prices but not quantities; enforced server-side
- [ ] Master consolidated view never accessible to STOREKEEPER
- [ ] Role changes take effect immediately (re-checked per request, not only from token claims), or token invalidated on change
- [ ] A user cannot change their own role or elevate others beyond their own role
- [ ] STORES_MANAGER sees the Users screen read-only (list only; add, edit, deactivate, reactivate are MANAGEMENT only, enforced by `@Roles`), and the UI and user manual say "view only" *(added 2026-12-10, partner feedback)*
  - M8 evidence: the API already enforces MANAGEMENT-only writes with `@Roles`. `Users.test.tsx` "a STORES_MANAGER sees no action" (`d58f828`). The manual says the screen is for viewing only (chapters 2 and 4). Still open: the UI itself does not say "view only".

## Plan and seat limits [v1]
- [ ] Limits checked inside a transaction with `SELECT ... FOR UPDATE` on the company row
- [ ] API rejects with `PLAN_PROJECT_LIMIT` / `SEAT_LIMIT`; UI also disables
- [ ] Seat counting rule follows Q1 decision **[owner]**
- [ ] Reactivating a user re-checks seat availability
- [ ] Downgrade blocked unless usage fits
- [x] Project limit = plan `maxProjects` + purchased extra projects, checked under the company lock; ENTERPRISE is no longer unlimited *(added 2026-12-10, partner feedback)*
  - M8 evidence (`0f2b318`, `ebc70f0`, D-067): `assertCanAddProject` counts `maxProjects + extraProjects` under the company lock. Tests: `entitlements.limits.e2e-spec.ts` (ENTERPRISE refuses the 6th; 1 extra allows the 6th; 5 parallel creations at 5 of 6 give exactly 1), `projects.e2e-spec.ts` "caps at 5".

## Subscription state enforcement [v1]
- [ ] Global guard rejects all mutating endpoints and all export/print endpoints when READ_ONLY, with `SUBSCRIPTION_READ_ONLY`
- [ ] Sync endpoint respects READ_ONLY
- [ ] Allowlist of endpoints still permitted in READ_ONLY (login, view, pay, billing) is explicit and tested

## Platform admin
- [ ] Separate module, separate guard, separate role; not reachable by any tenant role
- [x] All platform admin actions audited
  - M10 evidence (`0c49259`, D-087, Ruling M10-g): `platform_audit_logs` records sign-in, failed sign-in, MFA events and every console write or per-company action (`COMPANY_VIEWED`, `PAYMENT_RECORDED`, `SETUP_FEE_RECORDED`, `EXPORT_SERVED`, `EXPORT_RESET`), with the admin, company, IP and request id. Append-only: `raseed_platform` holds SELECT and INSERT, and a trigger refuses UPDATE and DELETE to every role including the owner. Tests: `test/platform-audit.e2e-spec.ts` (each action writes its row; a refused action writes none; the grants and the trigger), `PlatformAudit.test.tsx`. Reads of the company list, the unmatched-payments list and the audit view itself are not audited.
- [ ] Cross-tenant queries only in platform admin code paths, reviewed

## Verify before done
- [x] Automated tenancy test: for every endpoint, company B's token against company A's resource IDs returns 404/403 (generated from the route list so new endpoints are covered automatically)
  - M10 evidence (`f47bc07`, `2f2ad98`, gap 13): `test/tenancy-generated.e2e-spec.ts` builds its cases from `test/helpers/route-inventory.ts`. A new route with a path parameter fails `every parameterised tenant route has a fixture` until it is mapped, then the cross-tenant read, write and list probes cover it without a new case. A positive control proves company B's own data is reachable. **Scope:** path-parameter and `?projectId` ids are generated; request-BODY ids are covered by `test/cross-tenant-fk.e2e-spec.ts` and RLS, not generated.
- [x] Automated project-scope test: storekeeper of project 1 against project 2 resources for every endpoint
  - M10 evidence (`f47bc07`, `2f2ad98`, gap 13): the same spec's cross-project cases: a project 1 storekeeper cannot reach project 2 by id, and project 1 lists never hold project 2's ids. Same scope as above (path and `?projectId` ids; body ids are not generated).
- [ ] Automated role matrix test: every role against every endpoint, compared to an expected permission matrix file
- [ ] RLS test: a raw query without tenant context returns zero rows
- [ ] Concurrency test: 10 parallel "add user" requests at seat 2 of 3 result in exactly 1 success
- [ ] READ_ONLY test: every mutating and export endpoint rejected
