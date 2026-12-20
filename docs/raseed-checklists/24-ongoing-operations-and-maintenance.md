# 24 Ongoing Operations and Maintenance

M19 note (D-185): every cadence below has a row in `docs/operations-calendar.md` (the calendar, its line-by-line map, and the `.ics` the owner imports once), a procedure in a runbook (`docs/runbooks/ops-review.md` for the daily, weekly and monthly reviews), and a log (`docs/operations-log.md`, an index pointing to the detailed logs). A cadence line is ticked only once a cycle has run and been logged (D-185); until then it stays open with its pointers. The jobs behind the daily lines run on production only from the M14 to M18 release on (they are merged, not released).

## Daily (automated)
- [ ] Backups succeeded
  - M19: live signal, the `backup` heartbeat (`docs/runbooks/monitoring.md` "Backup service"); calendar row `daily-check`, procedure `docs/runbooks/ops-review.md` "Daily". Open as a cadence line (D-185): the owner answers the alert, and no daily check is logged yet.
  - *2026-12-18 audit: Mechanism in place and live: `backup` heartbeat up, `backup: wrote daily/2026-12-18T12.dump.age` on the 12:30 UTC run (release-qa item 22); calendar row `daily-check` starts 2026-12-21. No daily check logged yet.*
  - *Status (D-190), 2026-12-18: live; last ran 2026-12-18 (`backup` heartbeat).*
- [ ] Payment reconciliation job clean
  - M19: `PaystackReconcileJob`, the `reconcile` heartbeat (`docker/ops/backup.sh` `run_jobs`); **not live until the M14 to M18 release** (release-qa items 7, 8, 21). Calendar `daily-check`.
  - *2026-12-18 audit: Mechanism in place and live since the 2026-12-18 release: `reconcile` heartbeat up, `jobs:` lines with 0 findings on the 12:30 UTC run (release-qa item 21); calendar `daily-check`.*
  - *Status (D-190), 2026-12-18: live; last ran 2026-12-18 (`reconcile` heartbeat).*
- [ ] Balance reconciliation job clean
  - M19: `LedgerReconcileJob`, the same `reconcile` heartbeat; not live until the release. Calendar `daily-check`.
  - *2026-12-18 audit: Mechanism in place and live: `ledger-reconcile` ran with 0 findings on the 2026-12-18 12:30 UTC run, same heartbeat; calendar `daily-check`.*
  - *Status (D-190), 2026-12-18: live; last ran 2026-12-18 (`reconcile` heartbeat).*
- [ ] Subscription state transitions ran
  - M19 (D-181): `run_jobs` now counts `billing-sweep` and `terms-notice` findings, so a company whose sweep throws fails the `reconcile` heartbeat (`metrics-rollup` stays uncounted, D-170). **Docker proof passed 2026-12-18:** `bash scripts/ops-job-test.sh` on master exited 0, including "jobs-sweepfail: a failed company in billing-sweep (findings 1): reconcile /fail, backup OK, exit 0", "jobs-termsfail: a failed company in terms-notice (findings 1): reconcile /fail, backup OK, exit 0" and "jobs-metricsfail: a metrics-rollup finding is not counted (D-170): reconcile OK, exit 0" (`scripts/ops-job-test.sh`, `docker/ops/backup.sh` `run_jobs`). **Still open, for another reason:** it is a daily cadence line, ticked only once a cycle has run and been logged (D-185), and the jobs are not live on production until the M14 to M19 release.
  - *2026-12-18 audit: Mechanism in place and live: `billing-sweep` ran with 0 findings on the 2026-12-18 12:30 UTC run, same heartbeat; calendar `daily-check`. The 'not live until the release' wording above is out of date.*
  - *Status (D-190), 2026-12-18: live; last ran 2026-12-18 (`reconcile` heartbeat).*
- [ ] Error tracking reviewed for new issues
  - M19: Sentry "New issue" and spike alerts email the owner (`monitoring.md`); the daily triage is `ops-review.md` "Daily" (public-repo rule: no customer data in an issue). Open as a cadence line.
  - *2026-12-18 audit: Mechanism in place: Sentry new-issue and spike alerts email the owner; calendar `daily-check` from 2026-12-21; no review logged.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*

## Weekly
- [ ] Security dependency updates merged
  - M11: Dependabot security updates stay on (a repository setting), and routine updates arrive as at most 2 grouped PRs a month (`.github/dependabot.yml`, D-092). Not ticked: this is a recurring task, and no cycle has run yet.
  - M19: procedure `ops-review.md` "Weekly" 1 (security PRs and alerts within 7 days); calendar `weekly-review`. Still open: no weekly cycle logged.
  - *2026-12-18 audit: Mechanism in place: `.github/dependabot.yml` (monthly grouped), Dependabot security updates on, calendar `weekly-review` from 2026-12-21. No weekly cycle logged.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] Failed jobs and dead letters reviewed
  - M19 (D-181, D-185): `ops-review.md` "Weekly" 2: the `jobs: FAILED` and `job .* failed company=` log filters, and the two read-only queries in `docs/runbooks/business-metrics.md` (unsent billing notices, Terms emails not sent or bounced). There is no queue or dead-letter store by design (D-122, D-145). Open as a cadence line; the jobs are not live until the release.
  - *2026-12-18 audit: Mechanism in place: calendar `weekly-review`, `ops-review.md` 'Weekly' 2. Jobs are live on production since 2026-12-18; no cycle logged.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] Sync issue reports reviewed for patterns
  - M19: `ops-review.md` "Weekly" 3, the sync-rejection `jq` filter grouped by company (not yet run on a real export; the runbook says to check the first run by hand). A central counter stays deferred (checklist 22). Open as a cadence line.
  - *2026-12-18 audit: Mechanism in place: calendar `weekly-review`, `ops-review.md` 'Weekly' 3 (first run to be checked by hand). No cycle logged.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] Support requests reviewed and turned into issues where needed
  - M19 (ruling R10): `ops-review.md` "Weekly" 4; the support log lives outside git, beside the privacy request log; a GitHub issue only for a reproducible bug with no customer details. Open as a cadence line (owner).
  - *2026-12-18 audit: Mechanism in place: calendar `weekly-review`, `ops-review.md` 'Weekly' 4; the support log is outside git. Owner-run; none logged.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*

## Monthly
- [ ] Metrics review with business partner (checklist 22)
  - M19: `docs/SLO.md` "The monthly review" step 5; calendar `monthly-review`. Open: the partner and the day are the owner's (M18 close-out), and the rollup is not live until the release.
  - *2026-12-18 audit: Mechanism in place on paper: calendar `monthly-review` first due 2027-01-01; the business partner and day are not fixed (owner).*
  - *Status (D-190), 2026-12-18: not set up (the partner and the day are not named; `00-OWNER-ACTIONS.md` §3).*
- [ ] SLO and error budget review
  - M19: `docs/SLO.md` "The monthly review"; calendar `monthly-review`, first due 2027-01-01. Open as a cadence line.
  - *2026-12-18 audit: Mechanism in place: `docs/SLO.md` review plus 'Review log' (empty), calendar `monthly-review` first due 2027-01-01.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] Infrastructure cost vs tenants
  - M19 (ruling R9): `SLO.md` step 6, cost per active company, and its log column. Open as a cadence line.
  - *2026-12-18 audit: Mechanism in place: `docs/SLO.md` step 6, calendar `monthly-review`; no figure recorded yet (see checklist 20 cost lines).*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] Slow query log review and index tuning
  - M19: `ops-review.md` "Monthly" (export the `Postgres` log, `grep 'duration:'`, `EXPLAIN` only on a restored copy, never production); calendar `slow-queries`. Open as a cadence line.
  - *2026-12-18 audit: Mechanism in place: calendar `slow-queries` first due 2027-01-01, `ops-review.md` 'Monthly'; `log_min_duration_statement` set. No review logged.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] Non-security dependency updates
  - M19: `ops-review.md` "Monthly"; calendar `dependency-updates`. The grouped Dependabot PRs of 2026-12-12 to 2026-12-14 predate the calendar. Open as a cadence line.
  - *2026-12-18 audit: Mechanism in place: monthly grouped `.github/dependabot.yml` PRs plus calendar `dependency-updates` first due 2027-01-01. No cycle logged.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*

## Quarterly
- [x] Restore drill (checklist 17)
  - M19 evidence (audit-24 row 15): a real offsite restore drill on 2026-12-11 is in `docs/runbooks/restore.md` "Drill log" (`scripts/offsite-drill.sh`) and in `docs/operations-log.md`. The next is due 2027-03-11: calendar row `restore-drill`, procedure `restore.md` "Running the quarterly drill". A missed drill re-opens this line.
- [ ] Access review: who has production, Railway, GitHub, payment provider, domain access
  - M19: `docs/runbooks/access-review.md` (step 6 now records the owner's public-by-choice repository); calendar `access-review`, first due 2027-01-01. Open: owner; the review log is empty.
  - *2026-12-18 audit: Mechanism in place: `access-review.md` and calendar `access-review` first due 2027-01-01; holders table `[owner]`, review log empty.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] Secret rotation for long-lived keys
  - M19 (ruling R8, D-185): `docs/runbooks/credential-rotation.md` gains `JOBS_TOKEN`, `RESEND_WEBHOOK_SECRET`, `SYNTHETIC_PASSWORD`, the heartbeat URLs, platform admin passwords and the `gh`/`railway` logins, a "Schedule" and a "Rotation log"; calendar `secret-rotation`. **The schedule (R8) was confirmed by the owner on 2026-12-18** ("yearly for provider keys and DB role passwords; MFA keys, JWT secrets and the age pair on suspicion or holder change only"). **Still open as a cadence line (D-185):** the procedure exists, but the "Rotation log" is empty and every "Last rotated" cell is `[owner]`; it is ticked once a first rotation (or the schedule's first review) is logged.
  - *2026-12-18 audit: Mechanism in place: `credential-rotation.md` schedule (confirmed by the owner 2026-12-18) and calendar `secret-rotation` first due 2027-01-01; rotation log empty.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] Full accessibility and security scans re-run
  - M19 (ruling R12): `docs/runbooks/security-scans.md` (the quarterly ZAP baseline against the local staging-smoke stack, never raseedstock.com; the CI a11y run; `pnpm audit`), its "Scan log" seeded with the M14 baseline; calendar `security-scans`. Open as a cadence line.
  - *2026-12-18 audit: Mechanism in place: `security-scans.md` and calendar `security-scans` first due 2027-01-15; CI a11y job runs on every PR. No scan logged since the M14 baseline.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] Help center and in-app guides updated for new features
  - M26 (D-197), status `mechanism in place`; no cycle logged yet: the calendar row `help-review` (quarterly, first 2027-03-20) points at `docs/runbooks/ops-review.md` "Quarterly" 7, and `docs/runbooks/release-qa.md` section A asks for a `whats-new.md` entry before a release users will notice. Ticked when the first review is logged in `docs/operations-log.md`.
  - *Superseded by the M26 note above (a help centre now exists):* M19: nothing to update: there is no help center or contextual help (checklist 21, deferred). `docs/operations-calendar.md` lists it as "skip until a help center exists".
  - *Superseded by the M26 note above:* *2026-12-18 audit: N/A until a help center exists: there is none (checklist 21 deferred); the calendar skips it. Reopen when one is built.*
  - *Superseded by the M26 note above:* *Status (D-190), 2026-12-18: N/A today (no help centre yet; M26 builds one).*
- [ ] Translation review of new strings by a native Arabic speaker
  - M19: `pnpm locale:diff --since <ref>` (`scripts/ops/locale-diff.mjs`, tested) lists the Arabic strings added or changed, each with its English; `ops-review.md` "Quarterly"; calendar `translation-review`. Open: owner. The M19 list is in `docs/M19-CLOSEOUT.md`.
  - *2026-12-18 audit: Mechanism in place: `pnpm locale:diff`, calendar `translation-review` first due 2027-01-15. Owner/partner native read pending; M21 added Arabic strings awaiting it (`docs/M21-CLOSEOUT.md`).*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] Refresh the disposable-email-domain list: `pnpm --filter @raseed/api disposable:update`, review the diff (a real provider appearing in it is a reason to stop), commit `apps/api/src/auth/disposable-domains.generated.ts` (D-095)
  - M19: calendar `disposable-domains`, first due 2027-03-01. Open as a cadence line.
  - *2026-12-18 audit: Mechanism in place: calendar `disposable-domains` first due 2027-03-01. Not due.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] Lockfile duplicates checked: `pnpm dedupe --check`; when it fails, `pnpm dedupe` in one commit (D-196)
  - *2026-12-20 M25 (D-196 item 8): calendar `dedupe-check`, first due 2027-03-01; `docs/runbooks/ops-review.md` "Quarterly" 8. Not a CI gate (about 8 minutes, network-bound, and a transitive release would turn unrelated pull requests red). M25 applied `pnpm dedupe` once (checklist 03, "Dependencies checked for duplicates"). Open as a cadence line; no cycle logged yet.*

## Yearly
- [ ] Legal documents and subprocessor list reviewed
  - M19: `ops-review.md` "Yearly"; calendar `legal-review`. Open: owner and counsel (the policies are not yet published, checklist 15).
  - *2026-12-18 audit: Mechanism in place: calendar `legal-review` 2027-12-01. Policies unpublished (checklist 15); owner and counsel.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] ODPC registration renewal (if registered)
  - M19: applies only once registered (checklist 15, owner); no calendar row until a registration date exists.
  - *2026-12-18 audit: N/A: not registered (D-147), so there is nothing to renew. Add a calendar row when a registration date exists.*
  - *Status (D-190), 2026-12-18: N/A today (not registered, D-147).*
- [ ] Penetration test or thorough security review
  - M19 (ruling R12): the yearly `THREAT-MODEL.md` re-read is calendar `security-review` (`security-scans.md` "Yearly"); an external test before GA is the owner's budget.
  - *2026-12-18 audit: Mechanism in place: calendar `security-review` 2027-12-01 (THREAT-MODEL re-read). An external penetration test is not scheduled or budgeted (owner).*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] Major framework upgrades (NestJS, React, Vite, Prisma, Node LTS)
  - M19: the upgrade register in `docs/operations-calendar.md` (versions in use, what is held and why); calendar `framework-upgrades`. The upgrades themselves are milestone work (gap 26).
  - *2026-12-18 audit: Mechanism in place: upgrade register and calendar `framework-upgrades` 2027-06-01. Not due.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] These checklists re-read and updated for current best practices
  - M19: calendar `checklists-reread`. Open as a cadence line.
  - *2026-12-18 audit: Mechanism in place: calendar `checklists-reread` 2027-12-01. Not due.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] Domain and TLS renewals confirmed
  - M19: `docs/INFRASTRUCTURE.md` §2 has the domain table (registrar, expiry, auto-renew, payment method, last checked), every cell `[owner]`; calendar `domain-tls`. Open: the owner reads them in Hostinger; the "expiry − 60 days" reminder follows.
  - *2026-12-18 audit: Mechanism in place on paper: calendar `domain-tls` 2027-10-01; the `docs/INFRASTRUCTURE.md` §2 domain table is still all `[owner]`. Needs the owner to read the registrar.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
- [ ] Every year before Expires (2027-12-11): renew `apps/web/public/.well-known/security.txt` (push `Expires` one year ahead, confirm both Contacts are still monitored: `security@raseedstock.com` via ImprovMX, and the support line). `apps/web/security-txt.test.ts` goes red inside 30 days of Expires, so a red CI is the reminder
  - M19: calendar row `security-txt-2027` (2027-11-01) is now the primary reminder; the test stays the backstop (CI runs only on pull requests). Not due.
  - *2026-12-18 audit: Mechanism in place: calendar `security-txt-2027` 2027-11-01 plus the CI test; `security.txt` Expires is 2027-12-11. Not due.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*

## Tenant operations
- [x] Platform admin tools for: plan override, manual payment, extend trial, one-time export, tenant deletion after retention, feature flags per tenant
  - **M19 evidence: ticked Amended (D-186 for the flags part).** Plan override and extend trial: the operator CLI `billing:override` (owner answer Q-override, D-180; `apps/api/scripts/billing-override.ts` `planOverride`, `overrideSubscription`; runbook `docs/runbooks/subscription-override.md`; unit `billing-override.test.ts`, API e2e `billing-override-cli.e2e-spec.ts`, green in CI). Manual payment: `POST /platform/companies/:id/payments` (D-053). One-time export: `POST /platform/companies/:id/export` (D-051). Deletion after retention: `tenant:delete` (`docs/runbooks/tenant-deletion.md`). Per-tenant feature flags: deferred until a feature needs a staged rollout (ruling R11, D-186).
- [x] Every platform admin action audited
  - M19 evidence (D-180, D-181): every console route that changes data writes a platform row (audit-24 row 30). The CLIs that had none now write one through `recordPlatformAuditStrict`: `PLATFORM_ADMIN_CREATED` (`create-platform-admin.ts`), `BILLING_EXPORT_SERVED` (`tenant-delete.ts` `writeBillingExport`), `PERSONAL_DATA_EXPORTED` (`privacy-user-export.ts` `writeUserExport`), `VALUATION_RECOMPUTED` (`valuation-recompute.ts` `recomputeAndRecord`), and `SUBSCRIPTION_OVERRIDDEN` (`billing-override.ts`, plus the tenant row). The exports write the row before anything reaches stdout. Tenant-only CLIs audit in the company's own log (`docs/OPERATIONS.md` §5). Tests: the four `scripts/*.test.ts` units; e2e `platform-admin-cli`, `privacy-cli`, `tenant-delete`, `valuation-recompute-cli`; `PlatformAudit.test.tsx` (labels). The console's list views and the metrics page write no row by design (D-053, D-172); the company detail writes `COMPANY_VIEWED`.
- [x] Procedure for customer data requests (export, correction, deletion)
  - M19 evidence (audit-24 row 31): `docs/runbooks/privacy-requests.md` (intake, deadlines D-147, identity check, `privacy:user-export`, correction, `privacy:anonymise-user`, the request log); `docs/runbooks/tenant-deletion.md` step 6 now also logs a requested deletion in the privacy request log (D-185). No request has been handled yet.

## Verify
- [ ] Recurring reminders created for each cadence
  - M19 (ruling R6, D-185, M19-g): `docs/operations-calendar.md` holds every cadence; `pnpm ops:calendar` writes `out/operations-calendar.ics` (one event per row, stable UIDs; `scripts/ops/ops-calendar.test.mjs` in CI's `check` job). **Open: [owner]** generates the file and imports it into a calendar of its own.
  - *2026-12-18 audit: OWNER. `pnpm ops:calendar` generates the 18-row `.ics` (tested in CI); the owner has not imported it, so no reminder exists outside the repo.*
  - *Status (D-190), 2026-12-18: not set up (the owner imports the `.ics`; `00-OWNER-ACTIONS.md` §6).*
- [ ] `docs/operations-log.md` updated at each review
  - M19 (ruling R7, D-185): the file exists as an index, seeded with the 2026-12-11 drill. Open: each review writes its line; none has run since.
  - *2026-12-18 audit: PARTIAL. `docs/operations-log.md` exists with one line (2026-12-11 restore drill); no review since.*
  - *Status (D-190), 2026-12-18: mechanism in place; no cycle logged yet.*
