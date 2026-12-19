# M24 close-out: database and ledger

**In plain words.** M24 changes nothing a user sees: no screen, response or error message is different. Underneath:
- every foreign key in the database now has an index, and a test keeps it that way;
- the rules for what a payment does to a subscription are one table instead of code spread through the billing service;
- saving a movement recalculates costs only from the changed row onward, from a stored "checkpoint" of the running
  totals, instead of from the item's first movement; the item card reads the same checkpoints;
- the 6-hourly backup job can now warn when the database is running out of connections;
- every read route was explained against a large test company, two indexes came of it, and there is a first capacity
  estimate.

What was measured: on a 10,001-row item history, the worst save fell from 13.3 s to about 1.1 s and a back-dated
receipt from 5.2 s to about 0.6 s; the item card's first page from about 250 ms to about 60 ms. The worst save is still
just over one second, so that checklist line is amended, not met. What is still owed: a CI run over Tasks 5 to 8, the
owner's blanks in the capacity estimate and one backup variable, and a fix for the M23-b search indexes (a correction,
below).

- **Plan:** `docs/superpowers/plans/2026-12-19-m24-database-and-ledger.md`.
- **Rulings and the run log:** the SDD ledger, `.superpowers/sdd/2026-12-19-m24-database-and-ledger/progress.md`, with
  the task briefs, reports and review packages beside it.
- **Decision:** D-195 (new), with an update note under D-193.
- **Branch:** `m24-database-and-ledger`, cut from master after D-194 merged (PR #52). Draft pull request #53.
- **Process:** subagent-driven, one fresh implementer and one fresh reviewer per task. Task 7 and Task 8 each had one fix
  round, both verified by a scoped re-review. Tasks 1 to 6 were approved without a fix round. A final review of the
  whole branch and its fix wave come after this file (pending final review: the controller adds the outcome).

**Status:** built on the branch, not merged, not released.

## Release position

- **No API change.** No response, route or error code changed; `docs/API-CHANGELOG.md` is untouched. `CLIENT_LEVEL`
  is unchanged. No web change. No new dependency.
- **Three migrations, all expand-only** (the previous release's API runs on each):
  - `20261220100000_m24_fk_indexes`: 27 indexes;
  - `20261220110000_m24_ledger_checkpoints`: the tenant table `ledger_checkpoints` and the nullable column
    `item_balances."checkpointStamp"`;
  - `20261220120000_m24_explain_indexes`: two partial indexes on `movements`.
  All indexes are plain `CREATE INDEX IF NOT EXISTS`, safe at today's size (production `movements` 1,983 rows and
  `transfers` 0 on 2026-12-19). See `docs/runbooks/release-qa.md` "M24 checks".
- **One new variable,** optional: `DB_CONN_ALERT_PCT` on the `backup` service. `LEDGER_CHECKPOINT_EVERY` on `api` has a
  default (256) and stays unset in production.
- **Rollback.** The previous release's API ignores the new table and column. Its writes to `item_balances` move
  `updatedAt` without `checkpointStamp`, which retires that ledger's checkpoints (D-195 ruling 12): after a roll-forward
  the first save on each such ledger is a full replay, once.

## What M24 delivered, per task

| Task | What changed | Symbols and tests |
|---|---|---|
| 1 (`feat(api): index every foreign key, with a catalog guard (M24 T1)`) | 27 FK indexes, mirrored as `@@index` | `20261220100000_m24_fk_indexes`; `test/fk-indexes.e2e-spec.ts` "every foreign key in the public schema has an index that covers it", "reports an unindexed foreign key (negative control)", "accepts a two-column tenant key covered by an index on its other column" |
| 2 (`feat(billing): payment outcomes as one typed table (M24 T2)`) | The payment table; `planEffect` asks it first; `UnappliedReason` moves to shared | `PAYMENT_TRANSITIONS`, `paymentGate`, `effectiveState`, `UNAPPLIED_REASONS` in `packages/shared/src/payment-transitions.ts`; `BillingService.subscriptionHeld`; `subscription-transitions.test.ts` (48 rows); `billing.e2e-spec.ts` "an UPGRADE paid while a cancel is scheduled is applied and keeps the scheduled cancel", "an UPGRADE paid in GRACE is SUBSCRIPTION_CHANGED with status GRACE" |
| 3 (`feat(valuation): replayFrom, one fold that resumes from a state (M24 T3)`) | One fold that can resume from a state | `replayFrom`, `ZERO_STATE`, `WHOLE_LEDGER`, `LedgerState`, `balanceOf`, `voidTargets` in `valuation/replay.ts`; `replay.property.test.ts` "replayFrom from any split equals the whole replay's tail" (six mutants and one control red) |
| 4 (`test(perf): time a back-dated receipt at row 1 of a 10k ledger (M24 T4, before)`, `feat(valuation): ledger checkpoints written by the full replay; one-statement valuation write (M24 T4)`) | The "before" timings; the checkpoint table and stamp; the batched write | `20261220110000_m24_ledger_checkpoints`; `diffValuations`, `writeValuations`, `writeBalance`, `replaceCheckpoints`, `LEDGER_CHECKPOINT_EVERY`; meta-guard cases in `rls`, `cross-tenant-fk`, `company-cascade`, `tenant-delete`, `ledger-checks`; the oracle in `valuation-property.e2e-spec.ts`; the upgrade fixture's `item_balances` row |
| 5 (`feat(valuation): replay from the last checkpoint before the affected row (M24 T5, D-195)`) | The partial write path; reconcile's checkpoint check | `ValuationService.recompute(…, from: ReplayStart)`, `readSegments`, `segmentContext`; `compareLedger`'s `checkpoint.*` fields; `test/ledger-checkpoints.e2e-spec.ts` (eight cases); `jobs.e2e-spec.ts` "ledger-reconcile reports a corrupted checkpoint and repairs nothing"; `ledger-reconcile.test.ts` "stored checkpoints (M24, D-195)" (13 mutants red) |
| JIT fix (`test(sync): load JIT before timing the forced-JIT snapshot leg`) | One untimed JIT statement before the timed one | `test/sync-reference.e2e-spec.ts` |
| 6 (`feat(card): running balances from ledger checkpoints (M24 T6)`) | The item card from checkpoints | `ItemCardService.card`; `SegmentRequest.checkpointBefore`; `item-card.e2e-spec.ts` "from ledger checkpoints (M24 Task 6)" (five cases); the card walk in `valuation-property.e2e-spec.ts`; `src/movements/item-card.service.test.ts` against the old algorithm (12 mutants killed) |
| 7 (`feat(ops): connections check on the db-size heartbeat (M24 T7)`, `fix(ops): reject a leading-zero connections percentage; cover the unreadable-count branch (M24 T7)`) | The connections check; one ping for both database checks; the octal fixes | `check_db_connections`, `report_db_checks`, `run_db_checks` in `docker/ops/backup.sh`; `scripts/ops-job-test.sh` "backup.sh connections check (DB_CONN_ALERT_PCT)" |
| 8 (`test(perf): EXPLAIN every GET route on a broader fixture; capacity estimate (M24 T8)`, `fix(perf): cover the import template read; drop the returns index; correct the capacity estimate (M24 T8)`) | EXPLAIN coverage, the broader fixture, two indexes, the after timings, the capacity estimate | `load.e2e-spec.ts` "every GET route has an EXPLAIN source or a reasoned exemption"; `addBreadth` in `large-tenant.ts`; `20261220120000_m24_explain_indexes`; `schema-indexes.e2e-spec.ts` cases for both indexes; `docs/INFRASTRUCTURE.md` §5 |
| 9 | D-195, the checklist evidence, the operations docs, the release checks and this file | docs only |

## The measured numbers

All local: one workstation, Postgres 16 in Docker, `apps/api/test/perf/perf.e2e-spec.ts` and `load.e2e-spec.ts`. Never
production.

| Measure | Before M24 | After |
|---|---|---|
| First save onto a 10,001-row ledger loaded by SQL and never valued | 13,306 ms (1 run) | 975, 646, 1,089, 1,077, 1,106 ms (Task 8, 5 runs, without the Task 8 indexes); 1,065, 1,114, 1,092 ms (controller, 3 runs, with them) |
| Back-dated priced receipt at row 1 of that ledger | 5,165 ms (1 run) | 497, 387, 610, 543, 527 ms; then 601, 624, 632 ms |
| Movement save p95, n = 200 | 62 ms (M13) | 55, 47, 64, 64, 63 ms (Task 8, without the Task 8 indexes); 75, 61, 62 ms with all three. One of the three was then dropped, so the figure with the two that remain is not measured |
| Save onto the 10k ledger after its last checkpoint | (full replay, about 270 ms, M13) | 56 to 84 ms (six runs) |
| Item card, default page, 10k ledger | about 250 ms (sequential, M13) | 108 ms after Task 6 (1 run); 58, 60, 60 ms with the ledger-VOID index |
| Item card p95 under load (concurrency 10) | 1,633 ms (M13) | 75, 70, 144 ms (3 runs) |
| Bytes a movement | | `movements` 851, 977, 960 B a row; `audit_logs` 390, 391, 385 B a movement (3 runs) |
| Checkpoints | | 39 on a 10k ledger; 65,536 B for 39 rows |

**Line 47** (replay over 1 s moves to a background job) is **not met** and is `Amended (D-195)`: the first-save case
is over 1,000 ms in 6 of 8 runs. Both worst cases have no checkpoint before the affected row, so they are full replays
by construction. No queue was built (D-190 part 2).

**The capacity estimate** (`docs/INFRASTRUCTURE.md` §5): C_cpu about 64 and C_conn 66 bind together. 64 is a working
figure, not a bound: it rests on two assumptions, the dashboard's rate at p95 under 500 ms was not found, and the runs
disagree (two at 19.4 requests/s had p95 555 to 592 ms; one at 30.9 requests/s had p95 366 ms). Do not plan on more.

## Lines touched

- **04 line 10, "Every foreign key indexed":** ticked (Task 1; passed in CI run 1).
- **04 line 31, "Running balance … from checkpoints":** ticked (Task 6; CI pending).
- **04 line 35, "`EXPLAIN ANALYZE` reviewed for every report and list endpoint":** ticked (Task 8; the coverage test
  runs in the opt-in perf spec, not CI).
- **04 line 43, "Replay limited … from the affected `occurredAt` forward":** ticked (Task 5; CI pending).
- **04 line 47, "Replay time measured … moved to a background job if over 1s":** `Amended (D-195)` with the figures.
- **04 line 87, "Capacity estimate":** `Amended (D-195)`: the model exists, its figure waits on the owner's blanks and a
  load run against Railway. Not ticked.
- **13 line 8, "explicit state machine with allowed transitions only":** ticked (Task 2; its e2e cases passed in CI run
  1). The "Deferred" note under "State machine tests … transition table attached" now says it is no longer deferred.
- **16 line 40, "Database: connections, slow queries, storage growth":** the connections part has its evidence (Task 7);
  the box stays open for the slow-query item, which is the owner's.

`docs/raseed-checklists/00-AUDIT-2026-12-18.md` is unchanged, as in M23 and M23-b.

## The controller's rulings

D-195 holds the plan's thirteen rulings, each with its alternative and cost, and the ledger's sixteen `Ruling:` lines
verbatim with the alternative each set aside. In short:

Plan rulings: 1 index exactly the 27 uncovered keys; 2 a typed payment table in shared; 3 one engine, `replayFrom`;
4 sparse checkpoints, K = 256; 5 resume strictly before the earliest affected row, four full-replay cases; 6 the card
from checkpoints; 7 line 47 measured, no queue; 8 EXPLAIN coverage of every GET route; 9 connections, count-only, no new
privilege; 10 the capacity formula with owner blanks; 11 records last; 12 the `checkpointStamp` trust rule; 13 the card
never reads `item_balances` for a figure.

Ledger rulings: 1 the plan by a subagent, no advisor; 2 the plan author's notes 1 to 15 accepted; 3 line 47 amended if
either case stays at 1 s or more; 4 the zero-crossing case carried into Task 5; 5 push after Task 4 (CI run 1); 6 the
stamp-equality assertion carried into Task 5; 7 diagnose the JIT failure locally; 8 Task 5 minors 1 to 3 to the final
fix wave; 9 fix the JIT test, not the code; 10 count `usesysid IS NOT NULL` server-wide; 11 accept
`SegmentRequest.checkpointBefore`; 12 Task 6 minors (a) to (c) to the final fix wave, the closing-segment cost deferred;
13 the INFRASTRUCTURE and monitoring gaps to Task 9; 14 keep the expiry and VOID indexes, drop the returns index; 15 the
M23-b finding recorded and owed; 16 the Prisma enum-cast rule recorded.

## A correction to M23-b (the controller's own error)

The controller's M23-b release check on 2026-12-19 found that both document-number queries used the new indexes. It was
run in a throwaway `postgres:16` container as the owner role, without `raseed_app` and FORCE row-level security, so it
did not test what the app does. M24's EXPLAIN as `raseed_app` shows that under RLS `lower("docNo") LIKE …` cannot be
an index condition (`lower(text)` and `textlike` are not leakproof), so the two indexes of
`20261219100000_m23b_docno_search` are not used for the match; the tenant's rows are reached through a `companyId`
index and filtered. The pattern is also a bound parameter, so a prefix bound needs a custom plan even for the owner.
What stays true: production held 1,983 movements (168 with a `docNo`) and 0 transfers, so the plain build was safe and
the effect today is negligible. The release-qa M23-b section now says so, and D-193 has an update note.

## Deferred (not blocking; none is wrong data today)

**Owed fix, from the correction above:** pin the search queries with an EXPLAIN-as-`raseed_app` e2e, then drop the two
M23-b expression indexes or replace them with a stored folded column compared with leakproof operators (check
`proleakproof` first; never mark a function LEAKPROOF).

**Parked minors:**
- **A rule learnt:** an index on `type` is not usable from a Prisma enum filter (`CAST($1 AS "MovementType")` is not
  folded to a constant); a type-filtered index needs tagged raw SQL with enum literals. `ReportsService.returns()` is the
  one current case (7 to 9 ms, bounded).
- The import template download reads every active item of the tenant: Prisma runs `distinct` and `take` in memory
  (0.77 ms on 2,000 items today).
- A recent return naming an old issue makes a card request with no `to` fold its closing segment from that issue: the
  default page went from 100 to 184 ms to 286 to 471 ms on the 10k ledger (medians, five runs).
- The EXPLAIN coverage test runs only in the opt-in perf spec, not in CI, so a new GET route is not flagged by CI.
- Task 1: the FK-guard probe holds a lock on `items` for its transaction; one rejects message is misleading if an inner
  assertion fails.
- Task 2: the test name "the pay rows reach every PAYMENT_TRANSITIONS cell" overstates what it checks.
- Task 5 minor 4: `recompute()`'s returned `movements` and `negativeAt` cover only the replayed window (no caller reads
  them).
- Railway's unit for the 5,000 MB volume is not recorded (C_disk 318 if MiB, 303 if 10^6 bytes).
- The dashboard reads every item by an IN list of 2,000 ids, and the consolidated card reads all of an item's movement
  ids to find its projects (2.1 ms): cheap today, both grow with the tenant (Task 8).
- The final whole-branch review's parked items: pending final review (the controller adds them).

**Taken by the final fix wave** (pending final review; the controller replaces this note): a pure `isTrusted` with a
unit test in ledger-reconcile; an e2e refusal case asserting `negativeAt` includes a position before the window; each
ledger given only its own ids in ledger-import and `assertNoNewNegatives`; item-card e2e case 3 asserting every page's
opening and closing equal page 1's; removing `ValuationService.project()` if it has no production caller; an e2e
comparing `nextCursor` with one built from `findMany` dates.

## Gates

- **CI is the gate** (the owner's rule). This file is written before the final run.
- **CI run 1 (on the Task 4 commit):** every job passed except API e2e, where 2,122 of 2,123 passed. The one failure
  was the forced-JIT leg of `sync-reference.e2e-spec.ts` (1,048 ms against 1,000), a timing leg that was slow in 3 of
  the last 15 CI runs, two of them before M24; it is fixed by `test(sync): load JIT before timing the forced-JIT
  snapshot leg`. So Tasks 1, 2 and 4's e2e specs, migrations, drift check and upgrade fixture passed in CI.
- **Tasks 5 to 8: CI pending.** No CI run has covered them yet; the controller records the final run here.
- **Local, per task:** the focused jest and vitest files with their mutation runs, root `pnpm lint` and root `pnpm
  typecheck`, as each report records; the opt-in perf specs; `bash scripts/ops-job-test.sh` (passed in Task 7, and again
  at the controller's run on the Task 8 commit with the four cases Task 7's fix round added).
- **Not run locally:** the API e2e suite, Playwright, a production build.

## Owed to you

### 1. Decisions

D-195 holds every ruling, each reversible. The ones most worth a glance:
1. **Line 47 is amended, with no background job** (ruling 7). The first save onto a big ledger loaded straight into the
   database takes about 1.1 s. *Alternative:* a queue and a "provisional" valuation. *Cost:* one slow save, once per
   such ledger, only after a bulk SQL load.
2. **Checkpoints are trusted only while the balance's two stamps agree** (ruling 12). *Cost:* after a rollback, one full
   replay per touched ledger.
3. **The capacity figure is a working figure** (ruling 10): 64 tenants, not a bound.
4. **The connections check counts sessions server-wide with no new privilege** (ledger ruling 10): it runs slightly high,
   so it may warn a little early.
5. **The expiry-alert index replaces D-105 T3-b for that read; the returns index was dropped** (ledger ruling 14).

### 2. Your actions

In `docs/runbooks/release-qa.md` "M24 checks":
- fill the capacity estimate's five blanks (`docs/INFRASTRUCTURE.md` §5): `RAILWAY_PLAN`, `VCPU`, `RAM_GB`,
  `MAX_CONNECTIONS`, `MONTHLY_BILL_USD`;
- set `DB_CONN_ALERT_PCT=80` on the `backup` service and read the next run's connections line;
- after the deploy, confirm `ledger-reconcile` reports no `checkpoint.*` field;
- from M23-b, still: the search pass on a real phone after the release.

## Release notes (M24)

### What users see

- Nothing new on screen. Saving a movement on an item with a long history, and opening its card, are faster.

### Operator steps

- Three migrations add indexes, one table and one column. Apply them as usual; either order with the API is safe.
- Optional: `DB_CONN_ALERT_PCT=80` on `backup` turns on the connections warning on the `db-size` heartbeat.
