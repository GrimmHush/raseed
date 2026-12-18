# 04 Backend and Database Performance

Spec targets: movement save under 500ms p95 online; item card for 10k movements under 2s.

*M13 (2026-12-13, branch `m13-checklists-04-07`, record in `docs/M13-CLOSEOUT.md`): each done item carries a one-line evidence pointer. Items marked **[owner]** need the owner on production; "Deferred (M13 close-out)" items have their reason in the close-out. Load, EXPLAIN and query-log numbers are in `out/perf/m13/` (git-ignored; the figures that matter are copied into the close-out) and come from the local stack: one machine, client and server in one Node process, never production. The audit this was built from is `.superpowers/sdd/2026-12-13-m13-checklists-04-07/audit-04.md`.*

## Database design
- [x] Composite indexes match the real query patterns, starting with `(companyId, projectId, itemId, occurredAt)` on Movement
  - Evidence: the replay index `(companyId, projectId, itemId, occurredAt, createdAt, id)` in `apps/api/prisma/schema.prisma` (Movement). Its EXPLAIN (`item-card-ledger`, Bitmap Index Scan, 6 ms) was captured in `1369e60`; M13 added three more by migration (`6532a18`, D-105).
- [ ] Every foreign key indexed
  - Done for `movements` (`createdById` and `editRequestId`, `6532a18`, `20261213100000_m13_indexes`). The other tables' foreign keys were not audited in M13. *2026-12-18 audit: not true; a scan of `schema.prisma` finds about 54 FK columns that lead no index (e.g. `Movement.itemId`, `Movement.projectId`, `Transfer.fromProjectId`, `PlanLine.itemId`, `Payment.invoiceId`); some are covered by `companyId`-led composites, none audited.*
  - *2026-12-18 close-out: recounted: **27 of 97** foreign keys have no index whose leading columns are the key (20 tenant keys, e.g. `Movement (companyId, itemId)`, `EditRequest` x6, `Transfer` x3; 7 into small platform tables), not "about 54": most are covered by a `(companyId, X)` prefix. The migration and a guard test are M24 (D-190).*
- [x] `companyId` leads composite indexes on tenant tables (matches RLS filtering)
  - Evidence: every `@@index` in `schema.prisma` on a tenant table leads with `companyId`, including the three from `6532a18`. Exceptions, on purpose: `users (homeProjectId, active)`, `subscriptions (status, periodEndsAt)` (the subscription clock reads across tenants) and the platform audit log.
- [x] Partial indexes for hot filtered queries (e.g. `pricePending = true`, `status = 'DISPATCHED'`)
  - Evidence (`6532a18`, D-105): `movements_companyId_occurredAt_issue_idx` on `("companyId", "occurredAt") WHERE type = 'ISSUE' AND NOT voided`, SQL only. It rests on a rolled-back, synthetic, history-shaped experiment (`out/perf/m13/task3-history-shaped/`), not on the fixture's own plan. The `pricePending` and DISPATCHED candidates were rejected with reasons in D-105 (the first already uses the existing index; the fixture has no transfers).
- [x] Unique constraints enforce business rules (`(companyId, code)` on Item, `clientCommandId`, `voidsMovementId`)
  - Evidence: `schema.prisma` `@@unique([companyId, code])` on Item and `voidsMovementId @unique` on Movement. `clientCommandId` is no longer unique on `movements` by design (migration `20261204090000_m5_sync_commands`, D-044); idempotency is the `sync_commands` primary key, tested in `apps/api/test/sync.e2e-spec.ts` (resend gives DUPLICATE).
- [x] `ItemBalance` is the read model for current stock; reports do not sum the full ledger on every request
  - Evidence: `model ItemBalance` in `schema.prisma`; the stock-on-hand and min-qty reads go to `item_balances` (`stock-lines` and `alerts-min-qty` plans, `1369e60`).
- [x] Decimal precision and scale fixed per column (e.g. qty `Decimal(18,4)`, money `Decimal(18,2)` or integer minor units)
  - Evidence: `schema.prisma`: quantities `Decimal(18,3)`, unit prices and costs `Decimal(18,4)`, values `Decimal(18,2)`.

## Queries
- [x] No N+1 queries (Prisma `include`/`select` reviewed; query logging in dev)
  - Evidence: `8143635` batched `planVsActual` into one actuals query; `1369e60` captures Prisma `query` events and asserts `GET /dashboard` runs the same 21 queries for a tenant with 10 projects and with 1 (`dashboard-queries.txt`). `carryTransferCosts` still loops per transfer link (audit-04 gap 7, not touched).
- [x] `select` only needed columns on large tables
  - Evidence: the ledger read in `apps/api/src/movements/item-card.service.ts` (lines 63 to 66) selects only the fields it shows; audit-04 found no wide reads on `movements`.
- [x] Cursor pagination (by `occurredAt, createdAt, id`) for ledgers and audit logs; no deep `OFFSET`
  - Evidence: `item-card.service.ts` (`decodeCursor`, ledger order key) and `apps/api/src/audit/audit.service.ts` (cursor).
- [ ] Running balance on item card computed with a window function or from checkpoints, not in JS over 10k rows
  - **Deferred (M13 close-out; audit gap 22).** `card()` still replays the whole ledger in JS per page. Both spec targets are met (about 250 ms sequential; p95 **1,633 ms** against 2,000 ms at concurrency 10, `1369e60`), so the rewrite is its own milestone; `buildLargeTenant` and `load.e2e-spec.ts` are its before and after harness.
- [x] Heavy reports run as SQL aggregates, not row-by-row in Node
  - Evidence: `apps/api/src/reports/reports.service.ts`; rows are capped at 5,000 (`report-limits.ts`); `stock-lines` 2.2 ms and `consumption` 62 ms on the 51k-movement fixture (`1369e60`).
- [ ] `EXPLAIN ANALYZE` reviewed for every report and list endpoint on realistic data volume
  - Partly (`1369e60`): 36 plans under `raseed_app` with the tenant set, covering the dashboard, stock lines, issued-by-item, consumption, alerts, catalog search, item card ledger, transfers list, audit log and the sync reference. Not every report and list was captured, and the transfers plans ran on empty tables.
- [ ] Statement timeout set at the DB role level to stop runaway queries **[owner]**
  - Built (`8143635`, D-101): a per-transaction `statement_timeout` from `runInTenant`, and the role backstops (`raseed_app` 30 s, `raseed_auth` 10 s, `raseed_platform` 120 s, idle-in-transaction 60 s) in `docker/init-db.sql`, `docker/provision-roles.sql` and both CI role steps. **The production role SQL (`docs/DEPLOY-RAILWAY.md` §2) has not been run; it is the owner's.** *2026-12-18 audit: no dated record that `DEPLOY-RAILWAY.md` §2 `ALTER ROLE ... statement_timeout` was run on production (not in `release-qa.md`, `operations-log.md` or any close-out). Owner: run it and record the date.*
- [ ] Slow query logging enabled (`log_min_duration_statement`) and reviewed **[owner]**
  - The optional `ALTER DATABASE … SET log_min_duration_statement = '500ms'` is written in `docs/DEPLOY-RAILWAY.md` §2; the owner enables it on production. *2026-12-18 audit: `docs/runbooks/ops-review.md` (monthly "slow-queries") says it was set at the M13 release, but no dated record of the `ALTER DATABASE` exists. Owner: confirm with `SHOW log_min_duration_statement` on production and record it.*

## Valuation replay
- [ ] Replay limited to one item/project from the affected `occurredAt` forward
  - Not done, by decision: a replay is the whole ledger of one item and project (D-012). The `occurredAt`-forward version belongs with the item-card rewrite (audit gap 22, deferred).
- [x] Replay runs inside a transaction with a lock on the item/project balance
  - Evidence: `apps/api/src/valuation/valuation.service.ts` `takeLock` (a `FOR NO KEY UPDATE` lock on the item row, taken inside the request transaction).
- [ ] Replay time measured for 10k movements; moved to a background job if over 1s, with the valuation marked provisional meanwhile
  - Measured (`apps/api/test/perf/perf.e2e-spec.ts`: first save on a bulk-unvalued 10k ledger 9.4 s, steady about 270 ms; M13 load run: save p95 62 ms). **Not moved to a background job and not marked provisional: deferred with audit gap 22** (only a bulk SQL load meets an unvalued ledger).

## Connections and concurrency
- [x] Connection pooling configured (Prisma pool size tuned to Railway Postgres limits; PgBouncer if needed)
  - Evidence: one Prisma client per role (`apps/api/src/prisma/prisma.service.ts`); production boot refuses a `DATABASE_URL` without `connection_limit` (`apps/api/src/config/env.ts`). 10 for the app role, 5 for auth and platform. No PgBouncer.
- [x] Transactions short; no network calls inside DB transactions
  - Evidence: `runInTenant` carries a transaction timeout and, since `8143635`, a matching statement timeout; PDFs are rendered after the tenant transaction (`ReportsController`, and the same order in `apps/api/scripts/render-report-samples.ts`, `d7d08af`).
- [x] Row locks (`SELECT ... FOR UPDATE`) only where needed (limits, balances) and acquired in a consistent order to avoid deadlocks
  - Evidence: `valuation.service.ts` (locks in sorted order), `entitlements.service.ts`, `projects.service.ts`. No `lock_timeout` on purpose (D-101).
- [x] Deadlock and serialization failures retried with backoff
  - **Deferred (M13 close-out).** Only the payment webhook retries (`isDeadlock`). A generic retry would repeat side effects outside the transaction (email, after-commit files).
  - M17 status (M17-n, D-157, `257790c`): the first sentence is out of date. `runInTenant(..., { retryOnDeadlock: 1 })` (`apps/api/src/prisma/prisma.service.ts`) re-runs a deadlocked transaction once, whole, on the payment webhook, `POST /billing/invoices/:id/pay`, the platform manual payment and setup fee, and `PATCH /users/:id`, whose outside effects all happen after the commit. Test: `test/deadlock-retry.e2e-spec.ts`. One immediate retry, no backoff; the routes whose company lock is taken in the interceptor's transaction were not retried then (ruling, carried to M18).
  - **M18 evidence (D-171): ticked Amended, one immediate re-run and no backoff (D-157's clamp to 1).** The 17 interceptor-held lock routes now opt in with `@RetryOnDeadlock()`, each read for outside effects first and listed in `RETRY_REVIEWED` (`test/deadlock-retry.e2e-spec.ts`, which forces a real deadlock per lock path; CI run 50074639566). Serialization failures do not arise at READ COMMITTED (D-132). The other lock paths (items, assets, edit requests, imports) are not retried: they rely on locks taken in a fixed order (row above), and a deadlock there still answers 500.

## Background jobs
- [ ] Long work (exports, PDF generation, imports, replays, subscription clock) bounded by timeouts and safe to retry; move to a queue (pg-boss on Postgres, or BullMQ once Redis exists) when a second API instance or heavier load arrives
  - Bounded: the import upload (60 s) and commit (120 s) carry their own transaction and statement timeouts (`8143635`), the platform export 120 s. **The queue is deferred** (no second instance, no measured load).
  - *2026-12-18 close-out: Amended (D-190): bounded by timeouts and safe to retry (D-111); the queue comes with a second instance. The replay part moves with M24.*
- [ ] Jobs idempotent and retryable; dead-letter handling and alerting
  - Deferred with the queue.
  - *2026-12-18 close-out: Amended (D-190): the daily jobs are idempotent per company and report through the `reconcile` heartbeat (D-181, live 2026-12-18); no dead-letter store by design (D-122, D-145).*
- [x] Scheduled jobs (trial end, grace end, expiry alerts) run once per schedule even with multiple instances
  - N/A by decision: there is no scheduler. The subscription clock is lazy (D-048) and the alerts are derived on read (D-027); Railway crons run only the backup and the synthetic check.

## Caching
- [ ] Reference data (plans, catalog, project lists) cached with explicit invalidation
  - **Deferred (M13 close-out):** no application cache; no cache pain was measured.
  - *2026-12-18 close-out: N/A today (D-190): no application cache until a measured slowness needs one.*
- [x] HTTP caching headers on static assets; `no-store` on authenticated API responses
  - Evidence: `8143635` (`apps/api/src/common/configure-app.ts`: ETag off, `Cache-Control: no-store` unless a handler set its own; test `authenticated API responses are Cache-Control: no-store and carry no ETag`, `apps/api/test/http-security.e2e-spec.ts`). Static assets: `apps/web/Caddyfile` serves `/assets/*` `immutable` for a year and `index.html`, `sw.js` and the manifest `no-cache`.
- [x] No cross-tenant cache keys (every key includes `companyId`)
  - N/A: there is no application cache (above). `no-store` keeps shared caches off authenticated responses.

## Load and capacity
- [x] Seed script generates a large tenant (50k movements, 2k items, 10 projects)
  - Evidence (`1369e60`): `apps/api/test/perf/large-tenant.ts` `buildLargeTenant` (default 2,000 items, 10 projects, 50,000 movements, one hot ledger of 10,000), about 30 s to build.
- [ ] Load test (k6 or Artillery) on movement save, sync endpoint, item card, and dashboard
  - Open as written: **no k6 or Artillery** (deferred, M13 close-out). What exists instead (`1369e60`): `apps/api/test/perf/load.e2e-spec.ts`, 200 requests per endpoint at concurrency 10, a distinct user per slot, a dependency-free runner inside the spec. It gives the p95 report below; unticked because the item names the tool (final review I5).
  - *2026-12-18 close-out: Amended (D-142, D-190): `apps/api/test/perf/load.e2e-spec.ts` is the load test.*
- [ ] Capacity estimate: how many tenants the current Railway plan supports
  - Not done.

## Verify before done
- [x] p95 latency report for movement save and item card from the load test
  - Evidence (`1369e60`, `out/perf/m13/load.md`): save p50 52 / p95 62 / max 98 ms; item card (10,000-row ledger) p50 1,560 / **p95 1,633** / max 1,642 ms, 82% of its 2,000 ms budget; sync batch of 5 p95 226 ms; dashboard p95 322 ms. After the indexes (`6532a18`): save p95 89 ms, card p95 1,628 ms, within noise on a shared machine.
- [x] `EXPLAIN ANALYZE` output for top 10 queries attached
  - Evidence (`1369e60`, `6532a18`): `out/perf/m13/explain/` (36 files, git-ignored), `explain-before-task3/` and `task3-history-shaped/`. Seq Scans left on `movements`: alerts-expiry and the consumption RETURN_FROM_SITE branch (D-105, Ruling T3-b).
- [x] Query log for a dashboard request showing no N+1
  - Evidence (`1369e60`): `out/perf/m13/dashboard-queries.txt`, 21 queries for a tenant with 10 projects and for one with 1, asserted equal.
- [x] Replay benchmark result attached
  - Evidence: the item card replay is in `load.md` (above); the first-save replay figures are in `apps/api/test/perf/perf.e2e-spec.ts` output (9.4 s unvalued, about 270 ms steady), recorded in audit gap 22.
