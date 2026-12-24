# Operations calendar

Every recurring operations task, when it is due, the runbook that says how, and where it is recorded (M19, checklist 24,
rulings R6 and M19-g, D-185). This file is the source; the reminders are generated from it.

- **What to do on each review:** `docs/runbooks/ops-review.md` (daily to yearly), plus the runbook each row names.
- **Where a review is recorded:** the "log" column. `docs/operations-log.md` is the index: one dated line per review
  of any cadence, pointing to the detailed log where one exists (R7).
- **Production commands in the runbooks are the owner's to run.** An agent never points a command at production.

## The reminders (an `.ics` file you import once)

The tables below are read by `scripts/ops/ops-calendar.mjs`. Every row of a table whose header is exactly
`| id | cadence | first | what | runbook | log |` becomes one all-day calendar event, with a stable id, a 09:00 alert
and the runbook and log in its description. `scripts/ops/ops-calendar.test.mjs` (CI's `pnpm ops:test`) pins that every
row parses, names a runbook that exists, and is one event.

**[owner], once:**

1. `pnpm ops:calendar`. It writes `out/operations-calendar.ics` (git-ignored: the file is generated, never committed,
   M19-g).
2. In Google Calendar, create a calendar of its own named "Raseed operations" (Settings, "Add calendar", "Create new
   calendar"), then "Import" the file into **that** calendar. Set its default notifications (the calendar's settings)
   if you want more than the 09:00 alert: Google may not keep alerts from an imported file (other calendar apps do).
3. **After this file changes,** run `pnpm ops:calendar` again, delete the "Raseed operations" calendar and import the
   new file into a fresh one. Google's import may add events rather than update them by their id, so importing over
   the old calendar could duplicate every reminder.

Cadences: `daily`; `weekly` (Mondays); `monthly` (the first working day, Monday to Friday, of each month); `quarterly`
(every three months from the first date); `yearly`; `once`. `first` is the first occurrence. No scheduled GitHub
Actions workflow sends reminders (R6): the calendar works whether the repository is public or private and costs no
Actions minutes.

### Daily

The daily lines are automated: a failure arrives by email (Better Stack heartbeats, Sentry alert rules). The daily
event is the look at the inbox and at Sentry.

| id | cadence | first | what | runbook | log |
|---|---|---|---|---|---|
| daily-check | daily | 2026-12-21 | Daily check: answer any backup, reconcile or Sentry alert; triage new Sentry issues | `docs/runbooks/ops-review.md` | `docs/operations-log.md`, only when something was found or fixed |

### Weekly

| id | cadence | first | what | runbook | log |
|---|---|---|---|---|---|
| weekly-review | weekly | 2026-12-21 | Weekly review: security dependency PRs, failed jobs and unsent emails, sync rejections, support requests | `docs/runbooks/ops-review.md` | `docs/operations-log.md` |

### Monthly

| id | cadence | first | what | runbook | log |
|---|---|---|---|---|---|
| monthly-review | monthly | 2027-01-01 | Monthly review: SLO and error budget, metrics with the business partner, cost per active company | `docs/SLO.md` | `docs/SLO.md` "Review log" |
| slow-queries | monthly | 2027-01-01 | Slow query log review and index tuning | `docs/runbooks/ops-review.md` | `docs/operations-log.md` |
| dependency-updates | monthly | 2027-01-01 | Non-security dependency updates: the grouped Dependabot PRs | `docs/runbooks/ops-review.md` | `docs/operations-log.md` |
| retention-list | monthly | 2027-01-01 | List the companies whose retention window has passed (`tenant:delete list`) | `docs/runbooks/tenant-deletion.md` | the deletion register (outside git) for a deletion; `docs/operations-log.md` |

### Quarterly

| id | cadence | first | what | runbook | log |
|---|---|---|---|---|---|
| restore-drill | quarterly | 2027-03-11 | Restore drill from the offsite backup | `docs/runbooks/restore.md` | `docs/runbooks/restore.md` "Drill log" |
| access-review | quarterly | 2027-01-01 | Access review: production, Railway, GitHub, payment provider, domain | `docs/runbooks/access-review.md` | `docs/runbooks/access-review.md` "Review log" |
| secret-rotation | quarterly | 2027-01-01 | Secret rotation: rotate every key the schedule says is due | `docs/runbooks/credential-rotation.md` | `docs/runbooks/credential-rotation.md` "Rotation log" |
| security-scans | quarterly | 2027-01-15 | Accessibility and security scans re-run (the local ZAP baseline) | `docs/runbooks/security-scans.md` | `docs/runbooks/security-scans.md` "Scan log" |
| translation-review | quarterly | 2027-01-15 | Native Arabic read of the strings added or changed (`pnpm locale:diff`) | `docs/runbooks/ops-review.md` | `docs/operations-log.md` |
| disposable-domains | quarterly | 2027-03-01 | Refresh the disposable-email-domain list | `docs/runbooks/ops-review.md` | the commit; `docs/operations-log.md` |
| dedupe-check | quarterly | 2027-03-01 | Lockfile duplicates: `pnpm dedupe --check`; when it fails, `pnpm dedupe` in one commit | `docs/runbooks/ops-review.md` | the commit; `docs/operations-log.md` |
| help-review | quarterly | 2027-03-20 | Help articles and What's new read against the current screens, both languages | `docs/runbooks/ops-review.md` | `docs/operations-log.md` |

### Yearly

| id | cadence | first | what | runbook | log |
|---|---|---|---|---|---|
| framework-upgrades | yearly | 2027-06-01 | Major framework upgrades: review the register below and plan one upgrade per milestone | `docs/operations-calendar.md` | the register below; `docs/operations-log.md` |
| domain-tls | yearly | 2027-10-01 | Domain and TLS renewals confirmed | `docs/INFRASTRUCTURE.md` | `docs/INFRASTRUCTURE.md` section 2; `docs/operations-log.md` |
| legal-review | yearly | 2027-12-01 | Legal documents and subprocessor list re-read | `docs/runbooks/ops-review.md` | `docs/operations-log.md` |
| security-review | yearly | 2027-12-01 | Thorough security review: `THREAT-MODEL.md` re-read | `docs/runbooks/security-scans.md` | `docs/runbooks/security-scans.md` "Scan log" |
| checklists-reread | yearly | 2027-12-01 | The quality checklists re-read and updated for current practice | `docs/raseed-checklists/README.md` | the commit; `docs/operations-log.md` |

### One-off dates

| id | cadence | first | what | runbook | log |
|---|---|---|---|---|---|
| security-txt-2027 | once | 2027-11-01 | Renew `security.txt` before it expires on 2027-12-11 | `docs/runbooks/ops-review.md` | the commit; `docs/operations-log.md` |
| paddle-api-key | once | 2027-03-08 | Replace the Paddle API key before it expires (the test key: 2027-03-23). At go-live, change this date to two weeks before the live key expires | `docs/runbooks/credential-rotation.md` | the commit; `docs/operations-log.md` |

The restore drill's next date, 2027-03-11, is the first occurrence of the `restore-drill` row. After each `security.txt`
renewal, move the `security-txt-*` row to the new `Expires` date less about 40 days (`apps/web/security-txt.test.ts`
goes red inside 30 days of `Expires`, but CI runs only on a pull request, so the calendar is the reminder and the test
the backstop).

**Waiting on the owner (no date yet, so no row):**
- **Domain expiry, less 60 days. [owner]:** read the expiry date and the auto-renew state at the registrar, record them
  in `docs/INFRASTRUCTURE.md` section 2, then add a `once` row here dated 60 days before the expiry.
- **ODPC registration renewal:** only once Raseed is registered (checklist 15). Add a `yearly` row then.

## Checklist 24, line by line

Each cadence line of `docs/raseed-checklists/24-ongoing-operations-and-maintenance.md`, the calendar row that reminds
of it, and where it is recorded.

| Checklist 24 line | Row | Runbook | Recorded in |
|---|---|---|---|
| Daily: backups succeeded | `daily-check` | `docs/runbooks/monitoring.md` "Backup service" | the `backup` heartbeat; a miss in `docs/operations-log.md` |
| Daily: payment reconciliation job clean | `daily-check` | `docs/runbooks/monitoring.md` "Scheduled jobs" | the `reconcile` heartbeat (live from the M14 to M18 release); a finding in `docs/operations-log.md` |
| Daily: balance reconciliation job clean | `daily-check` | `docs/runbooks/monitoring.md` "Scheduled jobs" | as above |
| Daily: subscription state transitions ran | `daily-check` | `docs/runbooks/monitoring.md` "Scheduled jobs" (`billing-sweep`) | as above |
| Daily: error tracking reviewed for new issues | `daily-check` | `docs/runbooks/ops-review.md` "Daily" | `docs/operations-log.md` when an issue was opened |
| Weekly: security dependency updates merged | `weekly-review` | `docs/runbooks/ops-review.md` "Weekly" 1 | `docs/operations-log.md` |
| Weekly: failed jobs and dead letters reviewed | `weekly-review` | `docs/runbooks/ops-review.md` "Weekly" 2 | `docs/operations-log.md` |
| Weekly: sync issue reports reviewed for patterns | `weekly-review` | `docs/runbooks/ops-review.md` "Weekly" 3 | `docs/operations-log.md` |
| Weekly: support requests reviewed and turned into issues | `weekly-review` | `docs/runbooks/ops-review.md` "Weekly" 4 | the support log (outside git, R10); `docs/operations-log.md` |
| Monthly: metrics review with the business partner | `monthly-review` | `docs/SLO.md` "The monthly review" step 5 | `docs/SLO.md` "Review log" |
| Monthly: SLO and error budget review | `monthly-review` | `docs/SLO.md` "The monthly review" | `docs/SLO.md` "Review log" |
| Monthly: infrastructure cost vs tenants | `monthly-review` | `docs/SLO.md` "The monthly review" step 6 | `docs/SLO.md` "Review log", "Cost per active company" |
| Monthly: slow query log review and index tuning | `slow-queries` | `docs/runbooks/ops-review.md` "Monthly" | `docs/operations-log.md` |
| Monthly: non-security dependency updates | `dependency-updates` | `docs/runbooks/ops-review.md` "Monthly" | `docs/operations-log.md` |
| Quarterly: restore drill | `restore-drill` | `docs/runbooks/restore.md` "Running the quarterly drill" | `docs/runbooks/restore.md` "Drill log" |
| Quarterly: access review | `access-review` | `docs/runbooks/access-review.md` | its "Review log" |
| Quarterly: secret rotation for long-lived keys | `secret-rotation` | `docs/runbooks/credential-rotation.md` "Schedule" | its "Rotation log" |
| Quarterly: full accessibility and security scans re-run | `security-scans` | `docs/runbooks/security-scans.md` | its "Scan log" |
| Quarterly: help center and in-app guides updated | `help-review` | `docs/runbooks/ops-review.md` "Quarterly" 7 | `docs/operations-log.md` |
| Quarterly: translation review by a native Arabic speaker | `translation-review` | `docs/runbooks/ops-review.md` "Quarterly" | `docs/operations-log.md` |
| Quarterly: refresh the disposable-email-domain list | `disposable-domains` | `docs/runbooks/ops-review.md` "Quarterly" | the commit; `docs/operations-log.md` |
| Quarterly: lockfile duplicates checked (`pnpm dedupe --check`) | `dedupe-check` | `docs/runbooks/ops-review.md` "Quarterly" 8 | the commit; `docs/operations-log.md` |
| Yearly: legal documents and subprocessor list reviewed | `legal-review` | `docs/runbooks/ops-review.md` "Yearly" | `docs/operations-log.md` |
| Yearly: ODPC registration renewal | none until registered | | |
| Yearly: penetration test or thorough security review | `security-review` | `docs/runbooks/security-scans.md` "Yearly" | its "Scan log" |
| Yearly: major framework upgrades | `framework-upgrades` | the register below | the register; `docs/operations-log.md` |
| Yearly: these checklists re-read | `checklists-reread` | `docs/raseed-checklists/README.md` | the commit; `docs/operations-log.md` |
| Yearly: domain and TLS renewals confirmed | `domain-tls` | `docs/INFRASTRUCTURE.md` section 2 | `docs/INFRASTRUCTURE.md` section 2; `docs/operations-log.md` |
| Yearly: renew `security.txt` | `security-txt-2027` | `docs/runbooks/ops-review.md` "Yearly" | the commit; `docs/operations-log.md` |

Other recurring work outside checklist 24: `retention-list` (monthly, `docs/runbooks/tenant-deletion.md` section 1).

## Framework upgrade register

Dependabot proposes minor and patch updates monthly and ignores majors on purpose (`.github/dependabot.yml`). A major
is milestone work, one at a time, between milestones (`docs/raseed-checklists/00-AUDIT.md` gap 26). Read this table at
the yearly `framework-upgrades` review: fill in the newest major and its end-of-life date from each project's own
release page, and name the milestone that takes the next upgrade.

| Component | In use (2026-12-18) | Where pinned | Held or noted | Newest major and end of life |
|---|---|---|---|---|
| NestJS | 10.4.22 | `apps/api/package.json` | NestJS 11 is a planned gap-26 upgrade (`dependabot.yml`) | [read at the review] |
| React | 18.3.1 | `apps/web/package.json` | | [read at the review] |
| Vite | 6.4.6 | `apps/web/package.json` | | [read at the review] |
| Prisma (`prisma`, `@prisma/client`) | 6.1.0 | `apps/api/package.json` | **Held at 6.1**: 6.19 pulls in high advisories (`dependabot.yml`, gap 26); D-144's drop of the old price columns is its own PR | [read at the review] |
| zod | 4.6.7 (since 2026-12-20, M25) | `packages/shared`, `apps/api` (the web gets it through `@raseed/shared`) | Was 3.25.76 with `GHSA-mrhx-c7xc-m3w5` ignored (D-092); the ignore list is gone since zod 4. zod 4 costs about 14 KB of the initial JS (budget 210 KB, D-196) | [read at the review] |
| Node.js (LTS) | 24.17 | `engines` (root `package.json`), `ARG NODE_IMAGE` in both app Dockerfiles, CI `node-version` | The `ARG NODE_IMAGE` bump is manual (`docs/AGENT-HANDOVER.md` section 4, D-115) | [read at the review] |
| Base images | `node:24.17-bookworm-slim`, `caddy:2.11.9-alpine`, `postgres:16.16-alpine3.25` (ops) | the Dockerfiles | Dependabot's docker ecosystem proposes the next tag | [read at the review] |
| PostgreSQL server | 16 (Railway) | `docs/DEPLOY-RAILWAY.md` | A major moves with a dump and restore (`docs/runbooks/restore.md`) | [read at the review] |
| TypeScript | 5.9.3 | root and package `package.json` | | [read at the review] |
