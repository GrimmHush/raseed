# 11 Data Integrity and Financial Correctness

Raseed reports stock value in money. Customers will make purchasing and accounting decisions from it. Numbers must be exact, reproducible, and explainable.

## Numeric types [v1]
- [ ] No JavaScript floats for persisted or computed money and quantities; Prisma `Decimal` (decimal.js) or integer minor units end to end
- [ ] Shared money/qty helpers in `packages/shared` used by API and web; lint rule bans arithmetic on raw numbers in valuation code
- [ ] Rounding mode defined and documented (e.g. half-even for unit cost, half-up for display) and applied in one place
- [ ] Precision defined: unit cost to 4 decimals, values to 2 decimals (or as decided) **[owner]**
- [ ] Decimals serialized as strings in JSON, never as JS numbers

## Ledger [v1]
- [ ] Movements append-only: no UPDATE of qty, price, cost, or date fields after creation (enforced by service layer and a DB trigger or revoked UPDATE privilege on those columns)
- [ ] Corrections only by VOID + new movement, atomically, linked
- [ ] Nothing hard-deleted; deletes revoked at the DB role level for ledger tables
- [ ] Every movement stores computed `unitCost` and `totalValue` at the time of posting
- [ ] Deterministic ordering for all ledger computations: `occurredAt`, then `createdAt`, then `id`

## Balances
- [ ] `ItemBalance` updated in the same transaction as the movement
- [ ] Negative stock impossible: check and update under row lock
- [ ] Reconciliation job recomputes balances from the ledger and compares with `ItemBalance`; any mismatch alerts
- [ ] In-transit stock tracked separately and included in totals only where specified

## Valuation (moving weighted average) [v1]
- [ ] Replay is a pure function over ordered movements, unit-tested in isolation
- [ ] The cement example from the client spec is a test (100 @ 800, 50 @ 860, avg 820, issue 60, remaining 90 @ 820 = 73,800)
- [ ] Property-based tests (fast-check): random sequences of receipts/issues/voids/back-dated entries never produce negative stock, and replay from scratch equals incremental result
- [ ] Price-pending receipts: quantity counted, cost provisional, reports flag provisional values
- [ ] Setting a price triggers replay from that receipt forward; result identical to having entered the price originally (tested)
- [ ] Transfers carry source average cost to destination exactly
- [ ] Return-from-site valuation rule decided (Q6) and tested **[owner]**
- [ ] Zero-quantity edge cases handled (avg cost when balance returns to zero, then a new receipt)

## Concurrency and idempotency [v1]
- [ ] Two simultaneous issues of the last unit: exactly one succeeds
- [ ] Every mutating endpoint that can be retried accepts an idempotency key (offline commands use `clientCommandId`; online forms send one too)
- [ ] Payment webhooks idempotent by provider event ID
- [ ] Transaction isolation level chosen per operation; serialization failures retried

## Dates and time
- [ ] All timestamps stored as `timestamptz` in UTC
- [ ] Business date (`occurredAt`) interpreted in the company timezone
- [ ] Back-dating limit enforced server-side
- [ ] Period boundaries in reports computed in the company timezone

## Auditability [v1]
- [ ] Audit log for every create, void, approve, setting, user, and billing change with before/after JSON
- [ ] Audit log append-only (same protections as the ledger)
- [ ] Any reported value can be traced back to the movements that produced it (drill-down from report to item card)

## Data quality
- [ ] Import validation rejects or flags invalid rows instead of guessing (see checklist 14)
- [ ] Database constraints back up application validation (CHECK qty > 0, FK constraints, NOT NULL)

## Verify before done
- [ ] Cement example test passing
- [ ] Property-based test run with at least 10,000 generated sequences; output attached
- [ ] Reconciliation job run on the migrated pilot data; zero mismatches
- [ ] Attempted UPDATE on a movement's qty via SQL as the app role fails
- [ ] Concurrency test output for last-unit issue
