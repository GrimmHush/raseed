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
just over one second, so that checklist line is amended, not met. What is still owed: a green CI run over the final fix
wave, the owner's blanks in the capacity estimate and one backup variable, and a fix for the M23-b search indexes (a correction,
below).

- **Plan:** `docs/superpowers/plans/2026-12-19-m24-database-and-ledger.md`.
- **Rulings and the run log:** the SDD ledger, `.superpowers/sdd/2026-12-19-m24-database-and-ledger/progress.md`, with
  the task briefs, reports and review packages beside it.
- **Decision:** D-195 (new), with an update note under D-193.
- **Branch:** `m24-database-and-ledger`, cut from master after D-194 merged (PR #52). Draft pull request #53.
- **Process:** subagent-driven, one fresh implementer and one fresh reviewer per task. Task 7 and Task 8 each had one fix
  round, both verified by a scoped re-review. Tasks 1 to 6 were approved without a fix round. A final review of the
  whole branch followed; its findings, Task 9's review findings and CI run 2's one failure went into one final fix wave
  (D-195 ledger rulings 17 to 20; "The final fix wave" below).

**Status:** merged to `master` on 2026-12-19 (pull request #53) and released the same day as `release-2026-12-19`
(with M21, M22, M23, M23-b and D-194). The rehearsal's per-migration table is in
`docs/runbooks/release-rehearsal.md`, Log.

## Release position

- **No API change.** No response, route or error code changed (the plan's note 11: a VOID whose target sits in another
  ledger is honoured only in its own ledger, as the whole replay already treated it); `docs/API-CHANGELOG.md` is untouched. `CLIENT_LEVEL`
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
| 5 (`feat(valuation): replay from the last checkpoint before the affected row (M24 T5, D-195)`) | The partial write path; reconcile's checkpoint check | `ValuationService.recompute(…, from: ReplayStart)`, `readSegments`, `segmentContext`; `compareLedger`'s `checkpoint.*` fields; `test/ledger-checkpoints.e2e-spec.ts` (eight cases); `jobs.e2e-spec.ts` "ledger-reconcile reports a corrupted checkpoint and repairs nothing"; `ledger-reconcile.test.ts` "stored checkpoints (M24, D-195)" (13 mutants red across all of Task 5's unit files, not this file alone) |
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
| First save onto a 10,001-row ledger loaded by SQL and never valued | 13,306 ms (1 run; M13 recorded 9.4 s for the same case) | 975, 646, 1,089, 1,077, 1,106 ms (Task 8, 5 runs, without the Task 8 indexes); 1,065, 1,114, 1,092 ms (controller, 3 runs, with them) |
| Back-dated priced receipt at row 1 of that ledger | 5,165 ms (1 run) | 497, 387, 610, 543, 527 ms; then 601, 624, 632 ms |
| Movement save p95, n = 200 | 62 ms (M13) | 55, 47, 64, 64, 63 ms (Task 8, without the Task 8 indexes); 75, 61, 62 ms with all three. One of the three was then dropped, so the figure with the two that remain is not measured |
| Save onto the 10k ledger after its last checkpoint | (full replay, about 270 ms, M13) | 56 to 84 ms (in the runs recorded) |
| Item card, default page, 10k ledger | about 250 ms (sequential, M13) | 108 ms after Task 6 (1 run); 58, 60, 60 ms with the ledger-VOID index |
| Item card p95 under load (concurrency 10) | 1,633 ms (M13) | 75, 70, 144, 171 ms (4 runs) |
| Bytes a movement | | `movements` 851, 977, 960 B a row; `audit_logs` 390, 391, 385 B a movement (3 runs) |
| Checkpoints | | 39 on a 10k ledger; 65,536 B for 39 rows |

**Line 47** (replay over 1 s moves to a background job) is **not met** and is `Amended (D-195)`: the first-save case
is over 1,000 ms in 6 of 8 runs. Both worst cases have no checkpoint before the affected row, so they are full replays
by construction. No queue was built (D-190 part 2).

**The capacity estimate** (`docs/INFRASTRUCTURE.md` §5): C_cpu (about 59, from the slowest of four runs) binds, with C_conn (66) close behind. 59 is a working
figure, not a bound: it rests on two assumptions, the dashboard's rate at p95 under 500 ms was not found, and the runs
disagree (two at 19.4 requests/s had p95 555 to 592 ms; one at 17.7 requests/s had p95 617 ms; one at 30.9 requests/s
had p95 366 ms). Do not plan on more than 59.

## Lines touched

- **04 line 10, "Every foreign key indexed":** ticked (Task 1; passed in CI run 1).
- **04 line 31, "Running balance … from checkpoints":** ticked (Task 6; passed in CI run 2).
- **04 line 35, "`EXPLAIN ANALYZE` reviewed for every report and list endpoint":** ticked (Task 8; the coverage test
  runs in the opt-in perf spec, not CI).
- **04 line 43, "Replay limited … from the affected `occurredAt` forward":** ticked (Task 5; its e2e net passed in CI run 2).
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
Done in M25 T2 (2026-12-20, D-196): `schema-indexes.e2e-spec.ts` pins the plan as `raseed_app` (custom and generic) and
the two indexes are dropped, not replaced (`20261221100000_m25_drop_docno_search_indexes`).

**Parked minors:**
- **A stale stored cost before a checkpoint has no repair command yet.** If a `movement.*` reconcile finding names a
  row that sits before its ledger's last checkpoint, an ordinary save no longer rewrites that row (it resumes after
  it), and `valuation:recompute` does not list the ledger while its balance and checkpoints agree. The wrong cost does
  not spread to later rows. Owed: the CLI also comparing each stored movement cost with the replay. Found by the fix
  wave's re-review; no code path produces this today.
  Done in M25 T3 (2026-12-19): `valuation:recompute` now also compares each stored movement cost with the replay
  (`compareMovements`, shared with the reconcile job) and lists and repairs such a ledger.
- The four reseeded `schema-indexes` cases run `ANALYZE movements` inside a rolled-back transaction, which leaves the
  table's row estimate changed until autovacuum; later specs' plan costs can shift slightly.
- **A rule learnt:** an index on `type` is not usable from a Prisma enum filter (`CAST($1 AS "MovementType")` is not
  folded to a constant); a type-filtered index needs tagged raw SQL with enum literals. `ReportsService.returns()` is the
  one current case (7 to 9 ms, bounded).
- The import template download reads every active item of the tenant: Prisma runs `distinct` and `take` in memory
  (0.77 ms on 2,000 items today).
- A recent return naming an old issue makes a card request with no `to` fold its closing segment from that issue: the
  default page went from 100 to 184 ms to 286 to 471 ms on the 10k ledger (medians, five runs).
- The EXPLAIN coverage test runs only in the opt-in perf spec, not in CI, so a new GET route is not flagged by CI.
  Done in M25 T4 (2026-12-20, D-196): `validation-coverage.e2e-spec.ts` checks every GET route against
  `apps/api/test/fixtures/explain-routes.ts` in CI.
- Task 1: the FK-guard probe holds a lock on `items` for its transaction; one rejects message is misleading if an inner
  assertion fails.
- Task 2: the test name "the pay rows reach every PAYMENT_TRANSITIONS cell" overstates what it checks.
- Task 5 minor 4: `recompute()`'s returned `movements` and `negativeAt` cover only the replayed window (no caller reads
  them).
- Railway's unit for the 5,000 MB volume is not recorded (C_disk 318 if MiB, 303 if 10^6 bytes).
- The dashboard reads every item by an IN list of 2,000 ids, and the consolidated card reads all of an item's movement
  ids to find its projects (2.1 ms): cheap today, both grow with the tenant (Task 8).
- Task 3 minors: no proof that the property's generator crosses zero; it never voids a VOID; `negativeAt` is not
  compared directly.
- Task 4's remaining minors: three timestamp idioms in the valuation code; the checkpoint migration's `CREATE TABLE`
  has no `IF NOT EXISTS` (house style for a new table). Its others were taken: the stamp-equality assertion (Task 5)
  and the CLI's fixed K = 256 (the final fix wave).
- Task 8: the `schema-indexes.e2e-spec.ts` cases use reduced statements, not the app's full queries, and run in CI
  only.
- Task 7: `JOBS_DEADLINE_SECONDS` longer than 9 digits falls back to 2700.

## The final fix wave

One wave (ledger ruling 17), from the whole-branch review, Task 9's review and CI run 2. Done:

- **CI run 2's failure.** `schema-indexes.e2e-spec.ts`: each of the four partial-index plan cases now seeds, as the
  owner and inside its own rolled-back transaction, a 4,000-row ledger with 5 VOIDs and 20 dated receipts, runs
  `ANALYZE movements`, then EXPLAINs as `raseed_app` with the strict assertion kept (ledger ruling 20). The statements
  and seed were proved by hand on the local test database: all four plans chose the partial index, with
  `enable_seqscan` on and off; with both partial indexes dropped (rolled back) the plans used other indexes.
- **The repair for a stale checkpoint (final review I1, ledger ruling 18).** `valuation:recompute` now also counts a
  ledger as drifted when its figures agree with a whole replay but its balance is stamped and its stored checkpoints
  differ (`staleCheckpoints`, calling `compareCheckpoints` from the reconcile job; `isTrusted` shared too). The dry run
  prints the line `checkpoints N mismatch(es) with a whole replay: the next save would resume from a stale
  checkpoint`; `--execute` rewrites such a ledger by the full path. The CLI now builds `ValuationService` with the
  configured `LEDGER_CHECKPOINT_EVERY`. D-195 item 7 is corrected, and `docs/runbooks/monitoring.md` and
  `docs/runbooks/release-qa.md` name the command as the response to a `checkpoint.*` finding.
- **Final-review minors.** `TransfersService.receive` skips the recompute for a ledger that gained no row (a line
  received at zero no longer replays the whole destination ledger); the `backup.sh` header says only
  `superuser_reserved_connections` is subtracted.
- **Task 5 minors 1 to 3 (ledger ruling 8).** `isTrusted` as a pure function with its unit test; the e2e refusal case
  with an old negative position before the resume checkpoint; each ledger given only its own ids in
  `apps/api/src/imports/pipeline/ledger-import.ts` (`acceptNegative`) and `ValuationService.assertNoNewNegatives` (`idsByLedger`, one query, used
  only when the write touched more than one ledger).
- **Task 6 minors (a) and (c) (ledger ruling 12).** Every page of the windowed walk carries page 1's opening and
  closing balances; `nextCursor` equals one built from `findMany`'s dates. (b), removing `ValuationService.project()`,
  was withdrawn (ledger ruling 19): the CLI calls it.
- **Task 9's review findings:** these records.

Not done: none of the wave's items was left. The wave's e2e cases are CI-only; they first ran, and passed, in CI run 3 (see Gates).

## E2E specs touched

| Spec | Cases | Status |
|---|---|---|
| `apps/api/test/fk-indexes.e2e-spec.ts` | new (Task 1) | passed in CI runs 1 and 2 |
| `apps/api/test/billing.e2e-spec.ts` | two new (Task 2) | passed in CI runs 1 and 2 |
| `apps/api/test/valuation-property.e2e-spec.ts` | the checkpoint oracle (Task 4), the card walk (Task 6) | oracle passed in CI runs 1 and 2; card walk in run 2 |
| `rls`, `cross-tenant-fk`, `company-cascade`, `tenant-delete`, `ledger-checks` e2e specs | meta-guard cases for `ledger_checkpoints` (Task 4) | passed in CI runs 1 and 2 |
| `apps/api/test/sync-reference.e2e-spec.ts` | the JIT warm-up (ledger ruling 9) | passed in CI run 2 |
| `apps/api/test/ledger-checkpoints.e2e-spec.ts` | eight (Task 5); two (final fix wave) | the eight passed in CI run 2; the two have not run |
| `apps/api/test/jobs.e2e-spec.ts` | "ledger-reconcile reports a corrupted checkpoint and repairs nothing" (Task 5) | passed in CI run 2 |
| `apps/api/test/item-card.e2e-spec.ts` | "from ledger checkpoints (M24 Task 6)", five; a page-balance assertion and one cursor case (final fix wave) | the five passed in CI run 2; the additions have not run |
| `apps/api/test/schema-indexes.e2e-spec.ts` | four plan cases (Task 8), reseeded (final fix wave) | three passed and one failed in CI run 2; the reseeded four have not run |
| `apps/api/test/valuation-recompute-cli.e2e-spec.ts` | one stale-checkpoint case (final fix wave) | has not run |
| `apps/api/test/perf/perf.e2e-spec.ts`, `apps/api/test/perf/load.e2e-spec.ts` | timings, EXPLAIN coverage (Tasks 4 and 8) | opt-in, local only, not in CI |

## Gates

- **CI is the gate** (the owner's rule).
- **CI run 1 (on the Task 4 commit):** every job passed except API e2e, where 2,122 of 2,123 passed. The one failure
  was the forced-JIT leg of `sync-reference.e2e-spec.ts` (1,048 ms against 1,000), a timing leg that was slow in 3 of
  the last 15 CI runs, two of them before M24. `test(sync): load JIT before timing the forced-JIT snapshot leg` added a
  warm-up; the leg measured 157 ms in CI run 2, the one run since, so the failure is not seen since (the cause is of
  medium confidence, so this is not proof of a fix). So Tasks 1, 2 and 4's e2e specs, migrations, drift check and upgrade fixture passed in CI.
- **CI run 2 (on the Task 9 commit):** API e2e 2,142 of 2,143 passed; unit, browser, build, images,
  upgrade-from-release and gitleaks passed. The one failure was `schema-indexes.e2e-spec.ts` "the M24 partial movements
  indexes as raseed_app, custom and generic plans (M24 Task 8) › void, force_generic_plan: the plan uses its partial
  index": on a near-empty table the planner chose `movements_companyId_itemId_idx`. Addressed in the final fix wave; the reseeded cases passed in CI run 3. The
  forced-JIT leg measured 157 ms.
- **CI run 3 (after the final fix wave, on the `docs(m24): the stale-checkpoint repair, CI run 2, the fix wave and
  corrected figures` commit):** every job passed, `gate` included. API e2e 2,147 of 2,147 in 105 suites; unit, browser,
  build, images, upgrade-from-release and gitleaks passed. That run is the first execution of the fix wave's e2e cases
  (the four reseeded `schema-indexes` plan cases, the recompute CLI's stale-checkpoint case, the two new
  `ledger-checkpoints` cases and the two item-card additions), and all passed. The forced-JIT leg measured 106 ms.
- **After run 3:** one documentation-only commit (this line, the capacity working figure lowered to 59, and the
  stale-cost note in `docs/runbooks/monitoring.md` and Deferred above). It changes no code or test; its own CI run is
  the pull request's last check.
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
3. **The capacity figure is a working figure** (ruling 10): 59 tenants, not a bound.
4. **The connections check counts sessions server-wide with no new privilege** (ledger ruling 10): it runs slightly high,
   so it may warn a little early.
5. **The expiry-alert index replaces D-105 T3-b for that read; the returns index was dropped** (ledger ruling 14).

### 2. Your actions

In `docs/runbooks/release-qa.md` "M24 checks":
- fill the capacity estimate's last blank (`docs/INFRASTRUCTURE.md` §5): `MONTHLY_BILL_USD`, after the first full
  billed month. (The other four were recorded on 2026-12-19; they do not change the working figure.)
- set `DB_CONN_ALERT_PCT=80` on the `backup` service and read the next run's connections line;
- after the deploy, confirm `ledger-reconcile` reports no `checkpoint.*` field;
- from M23-b, still: the search pass on a real phone after the release.

## Release notes (M24)

### What users see

- Nothing new on screen. Saving a movement on an item with a long history, and opening its card, are faster.

### Operator steps

- Three migrations add indexes, one table and one column. Apply them as usual; either order with the API is safe.
- Optional: `DB_CONN_ALERT_PCT=80` on `backup` turns on the connections warning on the `db-size` heartbeat.
