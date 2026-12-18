# 11 Data Integrity and Financial Correctness

Raseed reports stock value in money. Customers will make purchasing and accounting decisions from it. Numbers must be exact, reproducible, and explainable.

*M15 (2026-12-15, branch `m15-checklists-11-14`, record in `docs/M15-CLOSEOUT.md`): each done item carries an "M15 evidence" pointer (a `file:symbol`, a test name or a D-number; paths under `apps/api/` unless they start with another top folder). Items marked "(audit-11)" were found already done when the code was read for the M15 audit (`.superpowers/sdd/2026-12-14-m15-checklists-11-14/audit-11.md`). Lines that a decision meets differently keep their wording and are ticked with "Amended" and the D-entry under them (D-132 collects the M15 ones). What is left is marked **[owner]** or "Deferred (M15 close-out)" with its reason.*

## Numeric types [v1]
- [x] No JavaScript floats for persisted or computed money and quantities; Prisma `Decimal` (decimal.js) or integer minor units end to end
  - M15 evidence (audit-11): `prisma/schema.prisma` has no `Float`; `Movement.qty` `Decimal(18,3)`, costs `Decimal(18,4)`, `totalValue` `Decimal(18,2)`; billing is whole-KES `Int` with CHECKs. `src/valuation/replay.ts` and `packages/shared/src/money.ts` `weightedAverage` use decimal.js only. The one float conversion is the Excel cell at the display boundary (`src/reports/excel.renderer.ts`, D-033), and it is the lint rule's named exemption (next line).
- [x] Shared money/qty helpers in `packages/shared` used by API and web; lint rule bans arithmetic on raw numbers in valuation code
  - M15 evidence (`6a925d1`, D-118, C1): `packages/shared/src/money.ts` exports `roundUnitCost`, now the one unit-cost rounder used by `src/valuation/replay.ts`, `src/movements/movements.service.ts` and `src/movements/stock-figures.ts` `combineBalances`. An override bans `Number(`, `parseFloat`, `parseInt` and `Math.round` in `apps/api/src/{valuation,movements,reports,dashboard}` and `packages/shared/src/money.ts`, with `excel.renderer.ts` as the named exemption. Since M18 (D-164) it is `NO_FLOAT_ARITHMETIC` over `VALUATION_FILES` in `eslint-shared.cjs` `baseConfig`, used by `apps/api/eslint.config.mjs` and `packages/shared/eslint.config.mjs` (it was the root `.eslintrc.cjs`). Test: `test/valuation-lint.test.ts` "the valuation float ban (C1, D-118)".
- [x] Rounding mode defined and documented (e.g. half-even for unit cost, half-up for display) and applied in one place
  - M15 evidence (`6a925d1`, D-118, C1): half-up everywhere, set once in `packages/shared/src/money.ts`, with every stored money figure derived from the rounded unit cost beside it (D-013). Half-even was not chosen: it would make the item card disagree with the client's spreadsheets by a cent. Test: `packages/shared/src/money.test.ts` "roundUnitCost rounds half-up at 4 dp".
- [x] Precision defined: unit cost to 4 decimals, values to 2 decimals (or as decided) **[owner]**
  - M15 evidence (D-013, D-118, C1): quantity 3 places, unit and average cost 4, money 2; `MONEY_DP`, `QTY_DP`, `UNIT_COST_DP` in `money.ts`; the wire schemas refuse more places with a 422. Test (audit-11): `test/movements.e2e-spec.ts` "stores qty at 3 and prices at 4 decimal places, and returns the stored values". Kept as built by ruling C1; the owner can still change it before release.
- [x] Decimals serialized as strings in JSON, never as JS numbers
  - M15 evidence (audit-11): `packages/shared/src/schemas/decimal.ts` `decimalString` takes strings only; services answer `.toString()`. Test: `test/movements.e2e-spec.ts` (the stored-values case above asserts `'1.5'` and `'10.2525'`).

## Ledger [v1]
- [x] Movements append-only: no UPDATE of qty, price, cost, or date fields after creation (enforced by service layer and a DB trigger or revoked UPDATE privilege on those columns)
  - M15 evidence (`6a925d1`, `add9601`, D-120, C4): the column grants (audit-11) now have a `BEFORE UPDATE` trigger beside them (migration `20261215130000_m15_movement_value_trigger`). It refuses un-voiding, `pricePending` back to true, re-pricing a priced receipt and pricing a voided one, for every role. Tests: `test/append-only.e2e-spec.ts` "movement value rules hold for every role (C4, D-120)" ("un-voiding a movement is refused", "setting pricePending back to true is refused", "re-pricing a priced receipt is refused", "pricing a voided pending receipt is refused", as the app role and the owner connection) and "the trigger allows every app UPDATE" (the five writers, `CorrectionsService.voidImported` included); "refuses to rewrite a movement quantity" and the per-column refusals stay.
- [x] Corrections only by VOID + new movement, atomically, linked
  - M15 evidence (audit-11): `src/movements/corrections.service.ts` `correctMovement` (`writeVoid`, then `insertMovement` with `replacesMovementId`, then `assertNoNewNegatives`) in one request transaction; `voidsMovementId` and `replacesMovementId` are unique. Test: `test/corrections.e2e-spec.ts` "two concurrent voids of one movement: exactly one succeeds". An import undo uses the same VOID rows (D-121).
- [x] Nothing hard-deleted; deletes revoked at the DB role level for ledger tables
  - M15 evidence (audit-11): DELETE revoked on `movements`, `transfers`, `transfer_lines`, `edit_requests` and `audit_logs`. Test: `test/append-only.e2e-spec.ts` "refuses to delete a movement". M15 grants DELETE on `assets` only (an import undo deletes never-assigned assets, D-121); it is not a ledger table, and `test/append-only.e2e-spec.ts` "refuses to delete from %s (return instead)" keeps `asset_assignments` closed.
- [x] Every movement stores computed `unitCost` and `totalValue` at the time of posting
  - M15 evidence (audit-11): every write path ends in `ValuationService.recomputeOne`, which writes the replayed pair (kept current, D-012, D-018). Test: `src/valuation/valuation.service.test.ts` "writes the balance and only the movements whose stored valuation differs". The ledger reconciliation (D-122) now checks every live row's pair against a fresh replay.
- [x] Deterministic ordering for all ledger computations: `occurredAt`, then `createdAt`, then `id`
  - M15 evidence (audit-11): `src/valuation/movement-order.ts` `compareMovements`. Test: `src/valuation/movement-order.test.ts` "orders by occurredAt, then createdAt, then id". The `createdAt` time-zone caveat the audit found is closed by D-119 (sessions set to UTC).

## Balances
- [x] `ItemBalance` updated in the same transaction as the movement
  - M15 evidence (audit-11): `ValuationService.recomputeOne` upserts the balance inside the request transaction, under the item lock.
- [x] Negative stock impossible: check and update under row lock
  - M15 evidence (audit-11): `ValuationService.lockLedgers` then `assertNoNewNegatives` (D-016). Test: `test/movements.e2e-spec.ts` "rejects the second of two concurrent issues that together exceed the balance". Imported negative history stays an acknowledged exception (D-016, D-042), kept by ruling C5 (D-118).
- [x] Reconciliation job recomputes balances from the ledger and compares with `ItemBalance`; any mismatch alerts
  - M15 evidence (`b31a61d`, `6f8221a`, D-122, C7, O2): `src/jobs/ledger-reconcile.ts` `LedgerReconcileJob`, called through `POST /jobs/ledger-reconcile` by the `backup` cron every 6 hours (`docker/ops/backup.sh` `run_jobs`). It replays each ledger with the pure `replay`, never `recompute`, and compares balance qty, average and value, each live row's cost pair, and the D-018 transfer copies. A mismatch is a log line naming the ledger and one Sentry event per company; the reconcile heartbeat gets `/fail`. Tests: `src/jobs/ledger-reconcile.test.ts` "compareLedger (C7, D-122)"; `test/jobs.e2e-spec.ts` "an item_balances row corrupted by the owner connection is reported, names the ledger, and is left as it was"; `scripts/ops-job-test.sh`.
- [x] In-transit stock tracked separately and included in totals only where specified
  - M15 evidence (audit-11, D-022): `src/movements/stock-figures.ts` `inTransitQtyByItem` and `inTransitValue`; in-transit is reported beside `qty`, never inside it.

## Valuation (moving weighted average) [v1]
- [x] Replay is a pure function over ordered movements, unit-tested in isolation
  - M15 evidence (audit-11): `src/valuation/replay.ts` `replay()`. Test: `src/valuation/replay.test.ts` "does not mutate its input array".
- [x] The cement example from the client spec is a test (100 @ 800, 50 @ 860, avg 820, issue 60, remaining 90 @ 820 = 73,800)
  - M15 evidence (audit-11): `src/valuation/replay.test.ts` "values the cement example from HANDOVER 7.3"; `test/movements.e2e-spec.ts` "values the cement example end-to-end through the HTTP API".
- [x] Property-based tests (fast-check): random sequences of receipts/issues/voids/back-dated entries never produce negative stock, and replay from scratch equals incremental result
  - M15 evidence (`3136590`, `c703206`, C3; fast-check pinned as a dev dependency, reviewed in the commit message): `src/valuation/replay.property.test.ts` (seed 20261214, 10,000 runs each): "gives the same answer in any input order", "a void pair gives the same answer as removing the voided row", "a price-pending receipt counts its quantity at once and its cost not at all", "every stored pair multiplies out by hand (D-013)", "agrees with a plainly written moving average on every feasible ledger", "a feasible ledger reports no negative position". Under D-012 "incremental" is the stored state: `test/valuation-property.e2e-spec.ts` "stores what a fresh replay computes, and a refused request writes nothing" (60 generated HTTP histories of receipts, issues, voids, corrections, back-dated entries and late prices).
- [x] Price-pending receipts: quantity counted, cost provisional, reports flag provisional values
  - M15 evidence (audit-11): `replay.ts` enters a pending receipt at cost 0 and counts it; the item card, reports, PDF and Excel carry `provisional`. Test: `src/valuation/replay.test.ts` "treats a price-pending receipt as qty-only and counts it as pending".
- [x] Setting a price triggers replay from that receipt forward; result identical to having entered the price originally (tested)
  - M15 evidence (audit-11, `c703206`): `MovementsService.setPrice` replays the ledger (D-012); `replay.test.ts` "revalues every later movement once a pending price is set". The row-for-row claim is the HTTP property in `test/valuation-property.e2e-spec.ts` (late prices through `PATCH /movements/:id/price`, the stored ledger compared with a fresh replay).
- [x] Transfers carry source average cost to destination exactly
  - M15 evidence (audit-11, D-018): `ValuationService.carryTransferCosts`. Test: `test/transfers.e2e-spec.ts` "a late price keeps an in-transit line's unitCost equal to its TRANSFER_OUT". The ledger reconciliation checks both copies (D-122).
- [ ] Return-from-site valuation rule decided (Q6) and tested **[owner]**
  - Built and tested (D-019): `replay.test.ts` "a RETURN_FROM_SITE that names its issue (D-019)"; `test/returns-adjustments.e2e-spec.ts`. **[owner]**: Q6 still needs the client's confirmation (C6, D-132).
  - *2026-12-18 audit: OWNER. D-019 / the Q6 ruling in `docs/DECISIONS.md` keeps the rule as built (replayed cost of the named issue, else current average, else zero); owner and client confirmation still not recorded.*
- [x] Zero-quantity edge cases handled (avg cost when balance returns to zero, then a new receipt)
  - M15 evidence (`3136590`, C3): `src/valuation/replay.test.ts` "returns to the new receipt's price after the balance reaches zero" (100 @ 800, issue 100, receive 10 @ 900, average 900), and the same as a property in `replay.property.test.ts`.

## Concurrency and idempotency [v1]
- [x] Two simultaneous issues of the last unit: exactly one succeeds
  - M15 evidence (audit-11): `test/movements.e2e-spec.ts` "rejects the second of two concurrent issues that together exceed the balance" (one 201, one `INSUFFICIENT_STOCK`, one ISSUE row).
- [x] Every mutating endpoint that can be retried accepts an idempotency key (offline commands use `clientCommandId`; online forms send one too)
  - M15 evidence (`2f6bd04`, D-126, C11): `POST /transfers` (dispatch), the one gap the audit found, now takes an optional `clientCommandId` through `SyncCommandLedger.online`; the web sends one per submit (`apps/web/src/routes/TransferNew.tsx`). Tests: `test/transfers.e2e-spec.ts` "a replayed dispatch answers 200 with the same transfer and one set of TRANSFER_OUT rows", "without clientCommandId two posts make two transfers (old client)". Movement entries, receive and sync already had it (D-044); other writes refuse a repeat by state (audit-11). Pay is held 3 minutes per company instead of keyed (D-123).
- [x] Payment webhooks idempotent by provider event ID
  - M15 evidence (audit-11, D-052): `PaymentEvent` primary key `(provider, eventId)`. Test: `test/payments.e2e-spec.ts` "the same signed body twice: one payment; the replay leaves the event APPLIED".
- [x] Transaction isolation level chosen per operation; serialization failures retried
  - The choice is recorded (D-132): READ COMMITTED with ordered row locks, no SERIALIZABLE, so there are no serialization failures. Deferred (M15 close-out): a one-time retry on a deadlock (`40P01`) outside the payment webhook.
  - M17 status (M17-n, D-157, `257790c`): built for the transactions with no outside effect before the commit (the webhook, invoice pay, the platform manual payment and setup fee, `PATCH /users/:id`; `test/deadlock-retry.e2e-spec.ts`). The routes whose company lock is taken in the interceptor's transaction still answered 500 on a deadlock (ruling, carried to M18).
  - **M18 evidence (D-171): ticked Amended.** Those 17 routes now opt in with `@RetryOnDeadlock()` (`apps/api/src/tenancy/transaction-timeout.decorator.ts`): `TenantTransactionInterceptor` re-runs the handler once in a fresh transaction. Each was read for effects outside its transaction first; `RETRY_REVIEWED` in `test/deadlock-retry.e2e-spec.ts` lists them and a meta-test fails a route that opts in unlisted. The e2e forces a real deadlock per lock path (CI run 50074639566). One immediate re-run, no backoff (D-157's clamp to 1); a second deadlock still answers 500.

## Dates and time
- [x] All timestamps stored as `timestamptz` in UTC
  - **Amended (D-119, C2): stored in UTC, the type stays `TIMESTAMP(3)`.** `src/prisma/prisma.service.ts` sets every session to UTC two ways: `withUtcSession` adds the startup option to the connection URL, and `runInTenant` sets `TimeZone` to UTC in each transaction. Boot logs `SHOW TimeZone`. Tests: `test/db-timezone.e2e-spec.ts` "a raw INSERT … DEFAULT and now()::timestamp inside runInTenant are UTC" under a non-UTC role default, with "without either layer the same raw insert is not UTC (negative control)". **[owner]**: run `SHOW TimeZone` on production.
- [x] Business date (`occurredAt`) interpreted in the company timezone
  - M15 evidence (audit-11, D-024): `Company.timezone`, `dayInZone`, `zonedDayBounds`, `instantFor`.
- [x] Back-dating limit enforced server-side
  - M15 evidence (audit-11): `src/movements/movements.service.ts` `isBeyondBackdateLimit`, called in `insertMovement`; `BACKDATE_NOT_ALLOWED`.
- [x] Period boundaries in reports computed in the company timezone
  - M15 evidence (audit-11): `src/reports/reports.service.ts` with `zonedDayBounds(query.from, timezone)`.

## Auditability [v1]
- [x] Audit log for every create, void, approve, setting, user, and billing change with before/after JSON
  - M15 evidence (audit-11): `AuditLog` `before`/`after` JSON on every movement, edit-request, transfer, setting, user, billing and import action. Test: `test/movements.e2e-spec.ts` "audits a price entry with the price before and after". M15 adds `IMPORT_REVERSED` (D-121), the export rows (D-130, D-131) and the platform actions `PLAN_PRICE_SCHEDULED` and `PLATFORM_COMPANY_COUNTRY_SET`.
- [x] Audit log append-only (same protections as the ledger)
  - M15 evidence (audit-11): `REVOKE UPDATE, DELETE ON "audit_logs"` and an INSERT-only RLS policy; tested in `test/rls.e2e-spec.ts`.
- [x] Any reported value can be traced back to the movements that produced it (drill-down from report to item card)
  - **M19 evidence (the M17 link, missed tick):** `apps/web/src/routes/Reports.tsx` renders the code and name cells of every non-subtotal row with an `itemId` as a link to `/items/:id/card`; every item-row report fills `itemId` through `ReportsService.itemCells` (`apps/api/src/reports/reports.service.ts`; stockOnHand, stockValuation, movers, consumption, planVsActual, transfers, returns); only subtotal rows have `itemId: null`. Test: `Reports.test.tsx` "an item cell is a link to the item card, a subtotal row has none". Earlier note (M15 close-out, audit-11 task 7): the report rows did not link to the item card yet. The figures agree: `test/reports.e2e-spec.ts` "stock on hand, valuation, movers and consumption equal the item card for two items in two projects, one with a transfer and a void" (D-131).

## Data quality
- [x] Import validation rejects or flags invalid rows instead of guessing (see checklist 14)
  - M15 evidence (audit-11, D-040, D-042, D-056): strict cell parsing in `packages/shared/src/imports`; negative history is an acknowledged warning. Checklist 14 holds the detail.
- [x] Database constraints back up application validation (CHECK qty > 0, FK constraints, NOT NULL)
  - M15 evidence (audit-11): `movements_qty_positive` and the other CHECKs, composite tenant FKs (D-014). Test: `test/ledger-checks.e2e-spec.ts`. M15 adds the value trigger (D-120) and `importJobId` locked by trigger (D-121).

## Verify before done
- [x] Cement example test passing
  - M15 evidence: `replay.test.ts` and `test/movements.e2e-spec.ts` (above) pass in the M15 API unit and e2e runs; the final gate output is in `docs/M15-CLOSEOUT.md`.
- [x] Property-based test run with at least 10,000 generated sequences; output attached
  - M15 evidence (`c703206`): `replay.property.test.ts` runs 10,000 sequences per property (seed 20261214); seven properties passed in the Task 14 fix-round run (controller log `t14-fr1-unit-api.log`), carried into `docs/M15-CLOSEOUT.md`.
- [ ] Reconciliation job run on the migrated pilot data; zero mismatches
  - **[owner]**: the job exists (D-122); its first production run over the pilot company, with zero findings, is owed after release.
  - *2026-12-18 audit: PARTIAL. `pilot:reconcile` ran locally 2026-12-16, 178 items, 0 differences (`docs/M17-CLOSEOUT.md` O6; M18 repeated it). The daily ledger-reconcile cron and its heartbeat are up in production (`docs/runbooks/release-qa.md` items 21-22), but no pilot data has been loaded there; the run on the real company is still owed.*
- [x] Attempted UPDATE on a movement's qty via SQL as the app role fails
  - M15 evidence (audit-11): `test/append-only.e2e-spec.ts` "refuses to rewrite a movement quantity" (`permission denied`).
- [x] Concurrency test output for last-unit issue
  - M15 evidence (audit-11): `test/movements.e2e-spec.ts` "rejects the second of two concurrent issues that together exceed the balance", green in every M15 shard run.
