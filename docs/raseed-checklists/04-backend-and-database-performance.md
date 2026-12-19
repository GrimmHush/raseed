# 04 Backend and Database Performance

Spec targets: movement save under 500ms p95 online; item card for 10k movements under 2s.

*M13 (2026-12-13, branch `m13-checklists-04-07`, record in `docs/M13-CLOSEOUT.md`): each done item carries a one-line evidence pointer. Items marked **[owner]** need the owner on production; "Deferred (M13 close-out)" items have their reason in the close-out. Load, EXPLAIN and query-log numbers are in `out/perf/m13/` (git-ignored; the figures that matter are copied into the close-out) and come from the local stack: one machine, client and server in one Node process, never production. The audit this was built from is `.superpowers/sdd/2026-12-13-m13-checklists-04-07/audit-04.md`.*

## Database design
- [x] Composite indexes match the real query patterns, starting with `(companyId, projectId, itemId, occurredAt)` on Movement
  - Evidence: the replay index `(companyId, projectId, itemId, occurredAt, createdAt, id)` in `apps/api/prisma/schema.prisma` (Movement). Its EXPLAIN (`item-card-ledger`, Bitmap Index Scan, 6 ms) was captured in `1369e60`; M13 added three more by migration (`6532a18`, D-105).
- [x] Every foreign key indexed
  - **M24 evidence (2026-12-19, D-195):** migration `20261220100000_m24_fk_indexes` adds the 27 indexes, mirrored as `@@index` in `schema.prisma`. The guard is `apps/api/test/fk-indexes.e2e-spec.ts` "every foreign key in the public schema has an index that covers it", which checks the whole catalog, so a later table with an unindexed key fails CI; "reports an unindexed foreign key (negative control)" proves it can fail. Passed in CI run 1 on the M24 branch (the run failed only on an unrelated timing leg, D-195).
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
- [x] Running balance on item card computed with a window function or from checkpoints, not in JS over 10k rows
  - **M24 evidence (2026-12-19, D-195):** `ItemCardService.card` reads, per project and in one `ValuationService.readSegments` statement, a stored checkpoint (`ledger_checkpoints`, one every 256 contributing rows) plus its tail for the page, the closing balance and, with a cursor and a window, the opening balance; it no longer replays the ledger. Tests: `apps/api/test/item-card.e2e-spec.ts` "from ledger checkpoints (M24 Task 6)", including "a deep consolidated page from checkpoints equals the same page read in full" and "reads balances from checkpoints: a corrupted checkpoint changes the answer"; the card walk in `valuation-property.e2e-spec.ts`; the no-database `src/movements/item-card.service.test.ts` against the old algorithm. Measured (local, `perf.e2e-spec.ts`): the 10k ledger's default page 108 ms after the change (one run), 58, 60 and 60 ms with the ledger-VOID index, against about 250 ms before. These specs passed in CI run 2 (D-195); the final fix wave's two added cases (every page's balances, `nextCursor`) have not run yet.
  - *Superseded by the M24 evidence above:* **Deferred (M13 close-out; audit gap 22).** `card()` still replays the whole ledger in JS per page. Both spec targets are met (about 250 ms sequential; p95 **1,633 ms** against 2,000 ms at concurrency 10, `1369e60`), so the rewrite is its own milestone; `buildLargeTenant` and `load.e2e-spec.ts` are its before and after harness.
- [x] Heavy reports run as SQL aggregates, not row-by-row in Node
  - Evidence: `apps/api/src/reports/reports.service.ts`; rows are capped at 5,000 (`report-limits.ts`); `stock-lines` 2.2 ms and `consumption` 62 ms on the 51k-movement fixture (`1369e60`).
- [x] `EXPLAIN ANALYZE` reviewed for every report and list endpoint on realistic data volume
  - **M24 evidence (2026-12-19, D-195):** `apps/api/test/perf/load.e2e-spec.ts` "every GET route has an EXPLAIN source or a reasoned exemption": 51 sources (every report id, every list, `/search`, the cards and the detail routes) and 18 exemptions, each with its reason, over the broader fixture `addBreadth` in `large-tenant.ts` (two years of history, transfers, VOIDs, returns, plan lines, assets, an import). Plans as `raseed_app` with the tenant set go to `out/perf/m24/` (git-ignored). The decisions per plan are in the Task 8 commit message; two indexes came of it (`20261220120000_m24_explain_indexes`). The test runs in the opt-in perf spec only, not in CI, so a new GET route is not flagged by CI (deferred, `docs/M24-CLOSEOUT.md`).
  - *Superseded by the M24 evidence above:* Partly (`1369e60`): 36 plans under `raseed_app` with the tenant set, covering the dashboard, stock lines, issued-by-item, consumption, alerts, catalog search, item card ledger, transfers list, audit log and the sync reference. Not every report and list was captured, and the transfers plans ran on empty tables.
- [ ] Statement timeout set at the DB role level to stop runaway queries **[owner]**
  - Built (`8143635`, D-101): a per-transaction `statement_timeout` from `runInTenant`, and the role backstops (`raseed_app` 30 s, `raseed_auth` 10 s, `raseed_platform` 120 s, idle-in-transaction 60 s) in `docker/init-db.sql`, `docker/provision-roles.sql` and both CI role steps. **The production role SQL (`docs/DEPLOY-RAILWAY.md` §2) has not been run; it is the owner's.** *2026-12-18 audit: no dated record that `DEPLOY-RAILWAY.md` §2 `ALTER ROLE ... statement_timeout` was run on production (not in `release-qa.md`, `operations-log.md` or any close-out). Owner: run it and record the date.*
- [ ] Slow query logging enabled (`log_min_duration_statement`) and reviewed **[owner]**
  - The optional `ALTER DATABASE … SET log_min_duration_statement = '500ms'` is written in `docs/DEPLOY-RAILWAY.md` §2; the owner enables it on production. *2026-12-18 audit: `docs/runbooks/ops-review.md` (monthly "slow-queries") says it was set at the M13 release, but no dated record of the `ALTER DATABASE` exists. Owner: confirm with `SHOW log_min_duration_statement` on production and record it.*

## Valuation replay
- [x] Replay limited to one item/project from the affected `occurredAt` forward
  - **M24 evidence (2026-12-19, D-195, superseding D-012):** `ValuationService.recompute(projectId, itemId, { movementIds })` replays one ledger from the last trusted checkpoint strictly before the earliest row the write touched, restarting before a return's issue when needed, and rewrites only the checkpoints after it. The whole ledger is replayed only with no usable checkpoint, in `valuation:recompute`, in `ledger-reconcile` and on the refusal path. Tests: `apps/api/test/ledger-checkpoints.e2e-spec.ts` (eight cases, each compared with a whole replay), the checkpoint oracle in `valuation-property.e2e-spec.ts`, and the property `replayFrom from any split equals the whole replay's tail` (`replay.property.test.ts`). The e2e specs passed in CI run 2 (D-195); the final fix wave's two added `ledger-checkpoints` cases have not run yet.
  - *Superseded by the M24 evidence above (D-012 is superseded by D-195):* Not done, by decision: a replay is the whole ledger of one item and project (D-012). The `occurredAt`-forward version belongs with the item-card rewrite (audit gap 22, deferred).
- [x] Replay runs inside a transaction with a lock on the item/project balance
  - Evidence: `apps/api/src/valuation/valuation.service.ts` `takeLock` (a `FOR NO KEY UPDATE` lock on the item row, taken inside the request transaction).
- [ ] Replay time measured for 10k movements; moved to a background job if over 1s, with the valuation marked provisional meanwhile
  - **Amended (D-195): about 1,100 ms (646 to 1,114 ms over 8 runs, 6 of them over 1,000 ms) for the first save onto a 10,001-row ledger loaded by SQL and never valued; no queue (D-190 part 2).** Measured with `apps/api/test/perf/perf.e2e-spec.ts` on a local workstation: that case 13,306 ms before M24 (one run; M13 recorded 9.4 s for the same case), then 975, 646, 1,089, 1,077 and 1,106 ms (5 runs) and 1,065, 1,114 and 1,092 ms (3 runs with the M24 indexes); a back-dated receipt at row 1, 5,165 ms before (one run), then 387 to 632 ms (8 runs). Both are full replays by construction (no checkpoint before row 1, or none at all yet). Not moved to a background job and not marked provisional.
  - *Superseded by the M24 figures above (M13's run, kept for the record):* Measured (`apps/api/test/perf/perf.e2e-spec.ts`: first save on a bulk-unvalued 10k ledger 9.4 s, steady about 270 ms; M13 load run: save p95 62 ms). **Not moved to a background job and not marked provisional: deferred with audit gap 22** (only a bulk SQL load meets an unvalued ledger).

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
  - *Superseded by the amendment below:* Not done.
  - **Amended (D-195): a model with the owner's blanks named; its working figure is 59 tenants, not a bound.** `docs/INFRASTRUCTURE.md` §5 gives `tenants <= min(C_conn, C_cpu, C_disk, C_spend)` with each input tagged measured, assumed or owner's. The owner's blanks are `RAILWAY_PLAN`, `VCPU`, `RAM_GB`, `MAX_CONNECTIONS` and `MONTHLY_BILL_USD`. The worked example's C_cpu (about 59, from the slowest of four runs) binds, with C_conn (66) close behind. They rest on two assumptions (`k`, Railway's speed against the workstation, and `r`, a tenant's peak requests per second), the rate at which the dashboard holds p95 under 500 ms was not found, and the four load runs disagree (19.4 requests/s at p95 555 to 592 ms in two, 17.7 at p95 617 ms in one, 30.9 at p95 366 ms in one). Not ticked: the figure waits on the blanks and a load run against Railway.

## Verify before done
- [x] p95 latency report for movement save and item card from the load test
  - Evidence (`1369e60`, `out/perf/m13/load.md`): save p50 52 / p95 62 / max 98 ms; item card (10,000-row ledger) p50 1,560 / **p95 1,633** / max 1,642 ms, 82% of its 2,000 ms budget; sync batch of 5 p95 226 ms; dashboard p95 322 ms. After the indexes (`6532a18`): save p95 89 ms, card p95 1,628 ms, within noise on a shared machine.
- [x] `EXPLAIN ANALYZE` output for top 10 queries attached
  - Evidence (`1369e60`, `6532a18`): `out/perf/m13/explain/` (36 files, git-ignored), `explain-before-task3/` and `task3-history-shaped/`. Seq Scans left on `movements`: alerts-expiry and the consumption RETURN_FROM_SITE branch (D-105, Ruling T3-b).
- [x] Query log for a dashboard request showing no N+1
  - Evidence (`1369e60`): `out/perf/m13/dashboard-queries.txt`, 21 queries for a tenant with 10 projects and for one with 1, asserted equal.
- [x] Replay benchmark result attached
  - Evidence: the item card replay is in `load.md` (above); the first-save replay figures are in `apps/api/test/perf/perf.e2e-spec.ts` output (9.4 s unvalued, about 270 ms steady), recorded in audit gap 22. *Superseded for the replay by M24 (D-195): the figures under "Replay time measured" above.*
