# 24 Ongoing Operations and Maintenance

M19 note (D-185): every cadence below has a row in `docs/operations-calendar.md` (the calendar, its line-by-line map, and the `.ics` the owner imports once), a procedure in a runbook (`docs/runbooks/ops-review.md` for the daily, weekly and monthly reviews), and a log (`docs/operations-log.md`, an index pointing to the detailed logs). A cadence line is ticked only once a cycle has run and been logged (D-185); until then it stays open with its pointers. The jobs behind the daily lines run on production only from the M14 to M18 release on (they are merged, not released).

## Daily (automated)
- [ ] Backups succeeded
  - M19: live signal, the `backup` heartbeat (`docs/runbooks/monitoring.md` "Backup service"); calendar row `daily-check`, procedure `docs/runbooks/ops-review.md` "Daily". Open as a cadence line (D-185): the owner answers the alert, and no daily check is logged yet.
- [ ] Payment reconciliation job clean
  - M19: `PaystackReconcileJob`, the `reconcile` heartbeat (`docker/ops/backup.sh` `run_jobs`); **not live until the M14 to M18 release** (release-qa items 7, 8, 21). Calendar `daily-check`.
- [ ] Balance reconciliation job clean
  - M19: `LedgerReconcileJob`, the same `reconcile` heartbeat; not live until the release. Calendar `daily-check`.
- [ ] Subscription state transitions ran
  - M19 (D-181): `run_jobs` now counts `billing-sweep` and `terms-notice` findings, so a company whose sweep throws fails the `reconcile` heartbeat (`metrics-rollup` stays uncounted, D-170). **Docker proof passed 2026-12-18:** `bash scripts/ops-job-test.sh` on master exited 0, including "jobs-sweepfail: a failed company in billing-sweep (findings 1): reconcile /fail, backup OK, exit 0", "jobs-termsfail: a failed company in terms-notice (findings 1): reconcile /fail, backup OK, exit 0" and "jobs-metricsfail: a metrics-rollup finding is not counted (D-170): reconcile OK, exit 0" (`scripts/ops-job-test.sh`, `docker/ops/backup.sh` `run_jobs`). **Still open, for another reason:** it is a daily cadence line, ticked only once a cycle has run and been logged (D-185), and the jobs are not live on production until the M14 to M19 release.
- [ ] Error tracking reviewed for new issues
  - M19: Sentry "New issue" and spike alerts email the owner (`monitoring.md`); the daily triage is `ops-review.md` "Daily" (public-repo rule: no customer data in an issue). Open as a cadence line.

## Weekly
- [ ] Security dependency updates merged
  - M11: Dependabot security updates stay on (a repository setting), and routine updates arrive as at most 2 grouped PRs a month (`.github/dependabot.yml`, D-092). Not ticked: this is a recurring task, and no cycle has run yet.
  - M19: procedure `ops-review.md` "Weekly" 1 (security PRs and alerts within 7 days); calendar `weekly-review`. Still open: no weekly cycle logged.
- [ ] Failed jobs and dead letters reviewed
  - M19 (D-181, D-185): `ops-review.md` "Weekly" 2: the `jobs: FAILED` and `job .* failed company=` log filters, and the two read-only queries in `docs/runbooks/business-metrics.md` (unsent billing notices, Terms emails not sent or bounced). There is no queue or dead-letter store by design (D-122, D-145). Open as a cadence line; the jobs are not live until the release.
- [ ] Sync issue reports reviewed for patterns
  - M19: `ops-review.md` "Weekly" 3, the sync-rejection `jq` filter grouped by company (not yet run on a real export; the runbook says to check the first run by hand). A central counter stays deferred (checklist 22). Open as a cadence line.
- [ ] Support requests reviewed and turned into issues where needed
  - M19 (ruling R10): `ops-review.md` "Weekly" 4; the support log lives outside git, beside the privacy request log; a GitHub issue only for a reproducible bug with no customer details. Open as a cadence line (owner).

## Monthly
- [ ] Metrics review with business partner (checklist 22)
  - M19: `docs/SLO.md` "The monthly review" step 5; calendar `monthly-review`. Open: the partner and the day are the owner's (M18 close-out), and the rollup is not live until the release.
- [ ] SLO and error budget review
  - M19: `docs/SLO.md` "The monthly review"; calendar `monthly-review`, first due 2027-01-01. Open as a cadence line.
- [ ] Infrastructure cost vs tenants
  - M19 (ruling R9): `SLO.md` step 6, cost per active company, and its log column. Open as a cadence line.
- [ ] Slow query log review and index tuning
  - M19: `ops-review.md` "Monthly" (export the `Postgres` log, `grep 'duration:'`, `EXPLAIN` only on a restored copy, never production); calendar `slow-queries`. Open as a cadence line.
- [ ] Non-security dependency updates
  - M19: `ops-review.md` "Monthly"; calendar `dependency-updates`. The grouped Dependabot PRs of 2026-12-12 to 2026-12-14 predate the calendar. Open as a cadence line.

## Quarterly
- [x] Restore drill (checklist 17)
  - M19 evidence (audit-24 row 15): a real offsite restore drill on 2026-12-11 is in `docs/runbooks/restore.md` "Drill log" (`scripts/offsite-drill.sh`) and in `docs/operations-log.md`. The next is due 2027-03-11: calendar row `restore-drill`, procedure `restore.md` "Running the quarterly drill". A missed drill re-opens this line.
- [ ] Access review: who has production, Railway, GitHub, payment provider, domain access
  - M19: `docs/runbooks/access-review.md` (step 6 now records the owner's public-by-choice repository); calendar `access-review`, first due 2027-01-01. Open: owner; the review log is empty.
- [ ] Secret rotation for long-lived keys
  - M19 (ruling R8, D-185): `docs/runbooks/credential-rotation.md` gains `JOBS_TOKEN`, `RESEND_WEBHOOK_SECRET`, `SYNTHETIC_PASSWORD`, the heartbeat URLs, platform admin passwords and the `gh`/`railway` logins, a "Schedule" and a "Rotation log"; calendar `secret-rotation`. **The schedule (R8) was confirmed by the owner on 2026-12-18** ("yearly for provider keys and DB role passwords; MFA keys, JWT secrets and the age pair on suspicion or holder change only"). **Still open as a cadence line (D-185):** the procedure exists, but the "Rotation log" is empty and every "Last rotated" cell is `[owner]`; it is ticked once a first rotation (or the schedule's first review) is logged.
- [ ] Full accessibility and security scans re-run
  - M19 (ruling R12): `docs/runbooks/security-scans.md` (the quarterly ZAP baseline against the local staging-smoke stack, never raseedstock.com; the CI a11y run; `pnpm audit`), its "Scan log" seeded with the M14 baseline; calendar `security-scans`. Open as a cadence line.
- [ ] Help center and in-app guides updated for new features
  - M19: nothing to update: there is no help center or contextual help (checklist 21, deferred). `docs/operations-calendar.md` lists it as "skip until a help center exists".
- [ ] Translation review of new strings by a native Arabic speaker
  - M19: `pnpm locale:diff --since <ref>` (`scripts/ops/locale-diff.mjs`, tested) lists the Arabic strings added or changed, each with its English; `ops-review.md` "Quarterly"; calendar `translation-review`. Open: owner. The M19 list is in `docs/M19-CLOSEOUT.md`.
- [ ] Refresh the disposable-email-domain list: `pnpm --filter @raseed/api disposable:update`, review the diff (a real provider appearing in it is a reason to stop), commit `apps/api/src/auth/disposable-domains.generated.ts` (D-095)
  - M19: calendar `disposable-domains`, first due 2027-03-01. Open as a cadence line.

## Yearly
- [ ] Legal documents and subprocessor list reviewed
  - M19: `ops-review.md` "Yearly"; calendar `legal-review`. Open: owner and counsel (the policies are not yet published, checklist 15).
- [ ] ODPC registration renewal (if registered)
  - M19: applies only once registered (checklist 15, owner); no calendar row until a registration date exists.
- [ ] Penetration test or thorough security review
  - M19 (ruling R12): the yearly `THREAT-MODEL.md` re-read is calendar `security-review` (`security-scans.md` "Yearly"); an external test before GA is the owner's budget.
- [ ] Major framework upgrades (NestJS, React, Vite, Prisma, Node LTS)
  - M19: the upgrade register in `docs/operations-calendar.md` (versions in use, what is held and why); calendar `framework-upgrades`. The upgrades themselves are milestone work (gap 26).
- [ ] These checklists re-read and updated for current best practices
  - M19: calendar `checklists-reread`. Open as a cadence line.
- [ ] Domain and TLS renewals confirmed
  - M19: `docs/INFRASTRUCTURE.md` §2 has the domain table (registrar, expiry, auto-renew, payment method, last checked), every cell `[owner]`; calendar `domain-tls`. Open: the owner reads them in Hostinger; the "expiry − 60 days" reminder follows.
- [ ] Every year before Expires (2027-12-11): renew `apps/web/public/.well-known/security.txt` (push `Expires` one year ahead, confirm both Contacts are still monitored: `security@raseedstock.com` via ImprovMX, and the support line). `apps/web/security-txt.test.ts` goes red inside 30 days of Expires, so a red CI is the reminder
  - M19: calendar row `security-txt-2027` (2027-11-01) is now the primary reminder; the test stays the backstop (CI runs only on pull requests). Not due.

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
- [ ] `docs/operations-log.md` updated at each review
  - M19 (ruling R7, D-185): the file exists as an index, seeded with the 2026-12-11 drill. Open: each review writes its line; none has run since.
