# M16 close-out: privacy and legal, observability, backups and DR, testing (checklists 15, 16, 17, 18)

This record covers branch `m16-checklists-15-18`, off master `2013021` (M15 merged, not released). It was merged to
master as PR #33 (merge `fe85c27`, 2026-12-15). `git log --oneline 2013021..fe85c27 --no-merges` lists its 59
commits:
- the plan is `docs/superpowers/plans/2026-12-15-m16-checklists-15-18.md`;
- the decisions are D-133 to D-147.

**Written after the merge, on 2026-12-16.** The SDD workspace (`.superpowers/sdd/2026-12-15-m16-checklists-15-18/`) was
deleted at merge, before this file existed. Its contents are gone: `ledger.md`, `progress.md`, the audits
`audit-1{5,6,7,8}.md`, the task reports and `final-review.md`. The rulings and review results below were recovered from
the build session's own record of what it wrote to `ledger.md` and `progress.md`, and cross-checked against the D-entries
and the commit messages. The task reports and the final review's full text were not recovered. Where this file names
"the audit", the findings it held are now in checklists 15 to 18, `docs/raseed-checklists/00-AUDIT.md` and
`docs/THREAT-MODEL.md`.

**Status:**
- Tasks 0 to 19 are implemented. Each was reviewed by a fresh reviewer, and every Critical or Important finding was fixed
  in a fix round and re-reviewed. Task 19 (docs) ticked the checklists.
- The final whole-branch review passed all 11 seams. It found:
  - one Critical, C1: never pushed, so CI never ran. PR #33 resolved it;
  - three Important (I1 to I3);
  - five Minor (M1 to M5).

  One fix wave (`6ffb6ec..5dd6d10`, 12 commits) addressed them. Its scoped re-review found all 7 addressed and left two nits, N1 and
  N2 ("Owed to you").
- **CI is green on the PR head** (see "Gates"). Then the owner answered the close-out questions (D-146) and the
  counsel-brief questions (D-147), and the merge followed.
- **Nothing was released.** `release` is still `cd8a4fe` (M13). M14, M15 and M16 are all merged and unreleased, and
  their release prerequisites stack (`docs/runbooks/release-qa.md`).

## What M16 delivered against checklists 15 to 18

| Checklist | Ticked | Left open |
|---|---|---|
| 15 Privacy, legal and compliance | 13 | 21 |
| 16 Observability and reliability | 26 | 7 |
| 17 Backups and disaster recovery | 17 | 2 |
| 18 Testing and QA | 31 | 8 |

Checklist 18's count includes the CI line ticked by this file (see "Evidence"). The open lines are listed with their
reasons in `docs/raseed-checklists/00-AUDIT.md` "Checklists 15 to 18". Most are **[owner]** or counsel items.

What was built, by area:
- **Carry-over (D-144, D-143):**
  - the expand half of the `plans` price-column removal;
  - the fourth movement value rule (`pricePending` true → false needs a `unitPrice`);
  - the deferred keyset and FK indexes;
  - the UNAPPLIED-payment resolve action;
  - "unconfirmed" ledger suspects past the re-check cap.
- **Personal data (D-133 to D-137):**
  - `tenant:delete` under the owner's retention windows, with a separate `billing-export`;
  - `privacy:user-export` and `privacy:user-anonymise`;
  - a manager's correction of another user's email or phone;
  - the Terms and Privacy acceptance plumbing, switched off (`LEGAL_VERSIONS = null`);
  - the remaining personal-data leftovers in logs and Sentry;
  - the privacy docs (`docs/privacy/`);
  - the counsel drafts (`docs/legal/drafts/`).
- **Reliability (D-138 to D-140):**
  - graceful shutdown that drains HTTP before the pools close;
  - a log-based latency report (`scripts/perf/log-latency-report.mjs`) and `docs/SLO.md`;
  - the `sync batch` log line;
  - hour-stamped backup objects;
  - an optional database-size heartbeat.
- **Backups and recovery (D-141):**
  - forward-fix migrations, with a `-- Rollback:` header lint;
  - `valuation:recompute`;
  - `scripts/offsite-drill.sh` with a richer schema compare;
  - the mass-void and single-tenant restore runbooks (`restore.md` §C rewritten and rehearsed).
- **Tests (D-142):**
  - the missing API and browser tests;
  - coverage reported as a CI artifact;
  - the Playwright report kept on green runs;
  - `seed:demo` and the large seed;
  - the pilot workbook's names pseudonymised (D-135);
  - the PR template's failing-test rule.

## Rulings

### Owner (2026-12-15, binding; plan header)

- **O1 Retention:**
  - cancelled or formerly paying companies (90 or more days read-only) are deleted 12 months later, with an export
    offered first;
  - never-paid trials are deleted 6 months after the trial ends;
  - deletion runs from a platform CLI, never automatically (D-133).
- **O2 Acceptance:**
  - English, fact-based drafts go in `docs/legal/drafts/` for counsel, unpublished;
  - the acceptance plumbing is built, with the checkbox off (D-134).
- **O3 Pilot names:** pseudonymised in HEAD, with history kept (D-135).
- **O4 Erasure:**
  - a user is erased by anonymising the row;
  - requests come through the tenant's managers, with Raseed assisting (D-136).

### Controller rulings in the plan (M16-a to M16-r)

The table is in the plan's "Rulings" section, M16-a and M16-c to M16-r. **M16-b**, which is in the ledger only, recorded
that `railway` CLI checks are soft-blocked in auto mode. The first production check was `/api/health/ready` only (200,
2026-12-15).

**One id names two rulings.** In the plan, M16-r is "`platform_audit_logs` stays forever". D-147 then calls its
lifting of the `tenant:delete --execute` hold "Ruling M16-r" as well. Both stand:
- the audit table is never purged;
- production `--execute` is allowed once the billing export is kept 7 years in two places, one of them offline
  (D-147, `docs/runbooks/tenant-deletion.md`).

Read "M16-r" in D-147 and the runbook as the second ruling.

### Controller rulings during the build (ledger order)

- **T0 pre-flight:** the API reads the legal versions through an injectable provider that defaults to the shared
  `LEGAL_VERSIONS` constant, so that tests can switch acceptance on. The `-- Rollback:` header is required from Task 1's
  migration on, and the lint cut-off is that timestamp.
- **T1:**
  - the index lands as `import_jobs("companyId","reversedById")`, because the column is on `import_jobs`, not
    `movements`; D-144 corrects D-132;
  - no new invoice index (`number DESC` is served by the unique `(companyId, number)`);
  - `companies ("createdAt" DESC, id)` is accepted;
  - HANDOVER §4 notes the expected 8 `DROP COLUMN`s in the drift check.
- **T2:**
  - the partial index `platform_audit_logs(company_id) WHERE action='PAYMENT_UNAPPLIED_RESOLVED'` went into Task 6's
    migration;
  - the FR-M4 unconfirmed count is in the log line only, not in `JobRunResult`.
- **T3:**
  - the counsel hold was kept in the help text and the runbook only, with no code gate (the owner is the only
    operator). D-147 has since lifted it on its condition;
  - `set-plan-price.ts` was added to `tsconfig.scripts`, so `billing:set-price` runs through `railway ssh`. This fixes
    a pre-existing M15 gap;
  - a restore re-applies deletions with `--reapply-register <date>`, which skips the retention, export and billing
    checks, still refuses the skip list, and records `details.reapplied`;
  - a setup-fee-only company was first treated as never-paid. The owner reversed this (D-146 item 1);
  - the operator checks the saved billing JSON with `jq` before `--billing-saved`;
  - a cancelled company is "read-only since" `max(cancelledAt, periodEndsAt ?? cancelledAt)`, so its 12 months run from
    the end of the paid period;
  - a pending export request refuses `--execute`;
  - re-apply deletes any company not on the skip list, by design. The register drives it, and THREAT-MODEL records it
    as a residual risk.
- **T4:**
  - anonymise runs as the owner role with the company GUC set, because the token tables lack an app DELETE grant;
  - the per-company user lookup reuses cross-tenant call 23;
  - who receives a manager-requested export was an owner question (answered, D-146 item 2).
- **T5:**
  - staff emails are exact-unique only (D-095 keys signup emails only);
  - a manager cannot change their own email or phone (403 `SELF_CHANGE`). A company with one manager is handled with SQL
    by runbook, now an M17 CLI (D-146 item 4);
  - the notice to the old address never reveals the new one.
- **T6:**
  - `privacyVersion` is optional on the wire, and both versions must match when acceptance is on;
  - setting `LEGAL_VERSIONS` must add the `/legal` routes and links in the same change;
  - `privacy:user-export` includes the acceptance record;
  - malformed acceptance fields are still validated while acceptance is off.
- **T8:**
  - a READ_ONLY company had to cancel to export, which restarts its 12 months. That is the safe direction, and D-146
    item 3 makes it an M17 build;
  - the **[owner]** facts list (disk encryption, log retention, subprocessor regions, legal entity, DPIA scale, ODPC
    channel). The owner answered part of it in D-147, and the rest is in "Owed to you".
- **T9:** the API's own SIGTERM handler replaces `enableShutdownHooks`, so that Sentry is flushed. Railway's default
  draining window is 0 s, so the change does nothing in production until the owner sets it.
- **T11:** the size heartbeat gets a success ping while the database is under the limit, so the heartbeat can recover.
  `daily/` holds about 140 objects of about 330 KB each, a negligible R2 cost.
- **T12:** the recompute's per-item transaction gets an explicit timeout. The default of 15 s was too close: a
  10,000-row recompute took about 9.4 s.
- **T13:** two fix rounds and a local rehearsal on scratch databases corrected `restore.md` §C3. The fixes were the
  `edit_requests`/`movements` cycle, `CREATE SCHEMA` denied to `raseed_owner`, the insert order, the `ON CONFLICT`
  targets, the back-link nulling and the re-insertion of rows deleted on purpose. The root cause was audit-17 §1.
- **T14:** re-seeding `raseed_test` through the focused jobs spec counts as a focused test run.
- **T16:** a new user starts in Arabic even in an English company. It was raised as an owner question and answered:
  M17 starts them in their manager's language (D-146 item 5).
- **T18:** `seed:demo` is the a11y screen seed. 12 names in 86 cells were pseudonymised.
- **Final review:**
  - **I3:** a gateway 502, 503 or 504 that arrives before the offline indicator flips now queues the entry or receipt
    under the same command id. The command-id dedupe absorbs a replay;
  - **M1:** a manager may re-add contact details to an anonymised user and reactivate them. This is accepted and
    documented, and a 409 guard can follow in M17.

**Incident (T12/T13).** While the T12 fixer was mid-edit, the T13 implementer reverted `valuation-recompute.ts` with
`git checkout`. The T12 fixer re-applied the edit. Lesson recorded in the ledger: a writer working in parallel never
reverts files outside its own list.

## Decisions

| D | Subject |
|---|---|
| D-133 | Tenant retention and deletion by an operator CLI |
| D-134 | Terms and Privacy acceptance at signup, off until counsel publishes |
| D-135 | Pilot names pseudonymised in HEAD only |
| D-136 | Erasure is anonymisation; a manager corrects another user's email or phone |
| D-137 | Personal data in logs and error reports: the leftovers |
| D-138 | Graceful shutdown: one handler; the pools close after HTTP drains |
| D-139 | Metrics from logs; SLOs and the monthly error-budget review |
| D-140 | Every 6-hourly backup keeps its own object; the optional database-size heartbeat |
| D-141 | Forward-fix migrations, the rollback header, and recovery tools for one tenant |
| D-142 | Testing policy: coverage reported, not gated; deferrals; serial e2e; a bug fix brings its failing test |
| D-143 | Resolving an old UNAPPLIED payment; "unconfirmed" ledger suspects (amends D-122, D-124) |
| D-144 | The `plans` price columns leave the model (expand half); corrections to D-132 and the m14 migration comment |
| D-145 | Where M16 meets checklists 15 to 18 differently, on purpose |
| D-146 | The owner's answers to the close-out questions |
| D-147 | The owner's legal position, from the counsel-brief answers |

## Gates

- **CI on PR #33**, at the final pre-merge head `17ab553`:
  - CI: https://github.com/GrimmHush/raseed/actions/runs/49576170307 (5 of 5 jobs green: lint, typecheck and unit;
    API e2e; browser e2e; production build; images);
  - secrets: https://github.com/GrimmHush/raseed/actions/runs/49576170240.

  The run at `ec7a833` is green too (run 49572982827).
- **One red run before that.** `d037657` failed in the images job: Alpine replaced curl 8.23 with 8.24 in alpine3.25,
  and the `~8.23` pin in the ops image stopped resolving. `ec7a833` pins curl to its major (`~8`).
- **Final review M5 (CI time):** the 10,000-run property tests now run under coverage. The check job took 4 min on
  `17ab553`, well inside its 20 min limit.
- **Local:** only the focused tests each task touched, plus root `pnpm lint`, `pnpm typecheck` and
  `bash scripts/ops-job-test.sh` for the ops changes (owner rule: CI runs the suites).

## Final review and fix wave

- **C1, never pushed:** resolved when the owner allowed the push; PR #33 ran CI.
- **I1, a full restore undid anonymisation:**
  - `restore.md` and `privacy-requests.md` now re-apply the erasures after the deletion register;
  - users stay out until both are re-applied;
  - the request log records the id, the flags and the UTC time (`4b0bd04`, `8be26fc`).
- **I2, the common path of `restore.md` §C3:**
  - every table is staged from one list;
  - plan ids are normalised;
  - a recovery covers a failed merge in step 3, 4 or 6;
  - billing is merged in case (c) (`3f2cb50`, `a7da259`).
- **I3, a gateway error before the offline indicator flips:** fixed in the web client, with an e2e submit inside the
  window (`953b8ae`, `c755dde`).
- **Minors:**
  - M1: an anonymised user can be reused, accepted (`def5e9c`);
  - M2: how the backup cron is held during a restore (`0a62c17`);
  - M3: `LEGAL_VERSIONS` validation (`bc0deea`);
  - M4: count `platform_audit_logs` before the deploy, and build the partial index `CONCURRENTLY` by hand if it is
    large (`a7b0856`);
  - M5: the CI time, above.
- The two checklist ticks held for the fix wave were reverted (`5dd6d10`) and ticked again only after CI passed
  (`17ab553`).

**Deferred minors.** These are the reviewers' Minor items that were not fixed. None is a data-loss path.

The ledger tagged two kinds:
- "deferred": listed first below;
- "deferred → final fix wave": none of the 12 fix-wave commits names one. A spot check on 2026-12-16 found three still
  open: no `NEW_USER_FIRST_LOCALE`, no `Promise.allSettled` in the shutdown, and `--min-count` still parses to `NaN`
  on a bad value. One was done: the `BACKUP_HOUR` row is in `DEPLOY-RAILWAY.md`. The rest are listed as the ledger
  states them, unverified one by one; treat them as open (M17).
- **Deletion and anonymise CLIs:**
  - skip-list case normalisation inside dry-run and execute;
  - the defensive "rows survived" checks are untested;
  - `parseRegisterDate` accepts impossible days;
  - the anonymise reminder prints only after execute;
  - one transaction per company in the user lookup.
- **Email correction:** no rate limit on the mails a change sends; the target's sessions survive an email change (no
  `sessionVersion` bump); a template that throws after commit answers 500 on a saved change.
- **Acceptance:** EXPLAIN of the partial index under Prisma's generic plans.
- **Others:**
  - the `ci.yml` package filter is a hard-coded negation pair;
  - a benign `@babel/types` lockfile dedupe.
- **Tagged "→ final fix wave", carried to M17:**
  - **T7:** a comment that `sentry-scrub.test.ts` is the test that discriminates the user-agent assertion; the
    billing-notices `failed()` path sends the raw (scrubbed) error to Sentry; the non-Error branch is untested.
  - **T8:** the IndexedDB session row (`deviceId`, `storagePersisted`) stays after sign-out in
    `storage-and-cookies.md`; terms §6 on what read-only still allows; `incident.md` §4 attributes the 72 h to
    checklist 15; the DPA Annex 3 "(M16)" wording.
  - **T9:** the shutdown e2e `afterAll` should release the latch on early failure; the `main.ts` signal wiring is
    untested; `Promise.allSettled` in the shutdown; the budget note (PDF 20 s + drain 3 s + Sentry 2 s exceeds 25 s,
    so the deadline exits 1, by design).
  - **T10:** the `sync batch` line is not emitted on an auth-aborted batch; (the "never in CI" header comment is done,
    re-checked 2026-12-16);
    `--min-count NaN`.
  - **T11:** a limit over 19 digits falls to a success ping.
  - **T12:** the report understates what `--execute` rewrites; a mid-run failure prints nothing; the refusal test only
    uses the nil uuid; re-indent the wrapped callback.
  - **T13:** M1 to M5 of its review (the owner is not stopped by grants, wording; global uniques; the replay-failure
    grant list; the side database uses `migrate deploy`, not `db:release`; `check-migration-headers` catches only
    `ENOENT`).
  - **T14:** function-body escaping and the known-limits list in `restore.md`; the `_prisma_migrations`-empty branch;
    a `TRUNCATE` without `CASCADE`; the drill seeds its own two companies.
  - **T15:** `try/finally` and a race in the transfers concurrency test; the generators never omit a key.
  - **T16:** `NEW_USER_FIRST_LOCALE`; the checkbox-absence check waits for render; the accountant spec reloads.
  - **T18:** the seed guard lower-cases the hostname, runs before `loadDeps()`, and documents that `seed:demo` cannot
    confirm the API's database host.

## Owner questions this milestone raised

All are answered. The close-out questions are answered in D-146 (all as recommended):
1. A setup-fee-only company counts as paying.
2. A manager-requested export goes to the signup email.
3. A read-only company gets one export without cancelling (M17).
4. A single-manager email correction is accepted for now, with a support CLI in M17.
5. A new user starts in their manager's language (M17).
6. 99.5% is an internal target only.
7. A fallback, not a circuit breaker.
8. Payments after the backup come from Paystack's records.
9. Both the cron and the synthetic check pause during a restore.

The counsel brief is answered in D-147 (`docs/legal/legal-answers-2026-12-15.md`). This is the owner's own position
from legal research. No lawyer has reviewed it.

**The D-145 items you may still reverse.** Each one is a contained build:
- no VAT wording until Q8 (now an M17 build per D-147);
- English governs the legal texts;
- auth emails are not retried;
- no "queue depth" metric;
- validation is proven statically rather than with a 422 per route;
- voids are not reversible;
- "extraction on staging" means on a restored real backup;
- the kill-the-DB proof in two halves;
- serial e2e (D-142).

## Owed to you

### Before the release that carries M14, M15 and M16

`docs/runbooks/release-qa.md` is the single ordered list (M14, M15 and M16 prerequisites, migrations, post-release
checks). The M16 items in it:
1. **`RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30` on `api`.** Without it the graceful shutdown does nothing (Railway's
   default is 0 s).
2. **The `db-size` heartbeat:**
   - create it in Better Stack (period 6 h, grace 1 h);
   - on `backup`, set `DB_SIZE_HEARTBEAT_URL` to it and `DB_SIZE_ALERT_MB` to about 80% of the Postgres volume;
   - leave either one unset to switch the check off.
3. **Count `platform_audit_logs`** before the deploy. If it is over about 1 million rows, build the partial index by
   hand first (`release-qa.md` item 13).
4. **Migrations** `20261215180000_m16_carryover` and `20261215190000_m16_legal_acceptance` run with the M15 ones through
   `db:release`, at a quiet time.
5. **Release order (M16-a, D-144):** the M17 migration that drops the eight `plans` price columns must ship in a later
   release, once an M16 container is live, and never in the same push to `release`.

### Owner checks

6. **The synthetic tenant's trial lapses about 2026-12-18.** Its heartbeat should stay green after that. Watch it.
7. **N1:** the synthetic check and the heartbeats alert while the web service is scaled to zero. Expect it, or keep web
   up.
8. **N2:** the billing export is one JSON stream, and its rows are never listed one by one to the operator. Check it
   with `jq` before `--billing-saved`, as the runbook says.
9. **A read-only R2 token** for the drill and restores (T13 review, Minor M6), instead of the read-write one.
10. **The [owner] lines in checklists 15 to 18.** Checklists 15 and 16 and `00-AUDIT.md` were ticked in Task 19,
    before D-146 and D-147. They still mark as **[owner]** several items those entries answered:
    - the provider (the owner, trading as Raseed Stock, until a company is incorporated);
    - ODPC registration (not required today);
    - the roles split;
    - the statutory timelines (2 working days to forward a request, 48 h to tell a customer of a breach);
    - VAT wording (an M17 build);
    - 99.5% as an internal target;
    - the fallback without a breaker.

    Re-ticking those lines is doc work owed at the start of M17. Still open after D-146 and D-147:
    - incorporation, then voluntary ODPC registration;
    - `info@` and `security@` moved to a business mailbox with a DPA;
    - Railway disk encryption;
    - the backup and log retention stated in the policy (R2 keeps 35 and 400 days, Railway logs 7 days, Sentry 30);
    - the Paystack retention and the Gmail location (`docs/privacy/subprocessors.md`);
    - the DPIA figures;
    - the access-review calendar;
    - a production log sample;
    - the native Arabic read;
    - the release QA on an Android phone and a desktop;
    - the partner's Arabic walkthrough.
11. **Checklist 18 "Playwright HTML report for the release"** is ticked when the release run's artifact is linked. It
    stays open until M14 to M16 are released.

### The leftover branch

`m16-checklists-15-18` is merged, but the branch still exists locally and on GitHub. Delete it when you like
(`git push origin --delete m16-checklists-15-18`, `git branch -d m16-checklists-15-18`).

## M17

- **From D-146:**
  - one export for a read-only company without cancelling or restarting its clock;
  - a support CLI to correct a single manager's email;
  - a new user starts in the creating manager's language.
- **From D-147:**
  - a VAT line;
  - the refund rule at checkout;
  - a terms-change flow;
  - de-identifying free-text notes;
  - transfer impact assessments per provider.
- **The contract half of M16-a:** `DROP COLUMN` of the eight `plans` price columns, released after an M16 container is
  live.
- **An index on `import_jobs."createdById"`** (D-144).
- **Deferred by D-142:** visual regression, the mobile Playwright project, k6, and a coverage threshold gate.
- **M1's possible 409 guard:** refuse re-adding contact details to an anonymised user.
- **Carried from M15 (plan "Not in M16"):**
  - the reactivation path (checklist 13);
  - item-minimum A-B-A (D-128);
  - the T1 backfill month-clamp and proration after an early renewal;
  - the checklist 11–14 polish list (report → item-card links, `40P01` retry, API changelog, transition table, "2 months
    free" from prices, template dropdowns and version, planned counts, pilot reconciliation script, report windowing,
    5,000-row PDF timing, screenshots).
- **The deferred minors above.**
- **Docs first:** re-tick checklists 15 and 16 and `00-AUDIT.md` for what D-146 and D-147 answered ("Owed to you" item 10).

## Evidence the checklists promise to this file

**Checklist 18 "CI run with all suites green; link attached":**
- https://github.com/GrimmHush/raseed/actions/runs/49576170307, PR #33 head `17ab553`, all 5 jobs green;
- artifacts `coverage` and `playwright-report`, kept until 2026-12-29.

**Coverage (D-142, measured in Task 17):** API domain paths 50.4% statements, 47.4% branches; shared 99.7% statements,
97.0% branches. This is report-only, with no gate.
