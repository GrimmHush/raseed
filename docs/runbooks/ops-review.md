# Runbook: the operations reviews (daily to yearly)

Owner: the owner (or whoever they name). Written in M19 (checklist 24, rulings R7 to R12, D-185). The calendar that
reminds of each review is `docs/operations-calendar.md`; record each review with one dated line in
`docs/operations-log.md` (the index), plus the detailed log a section names.

**The rules, always:**
- Every production command below is **the owner's to run** (Railway, `gh` with the owner's login, SQL through
  `railway connect`). An agent never points a command at production.
- SQL is read-only: SELECT only, as `raseed_backup` (`docs/runbooks/business-metrics.md` section 2).
- Log exports and query output stay under the git-ignored `out/` on the owner's machine: the lines carry user and
  company ids and user-agents (`docs/privacy/data-inventory.md`). Never commit or paste them.
- **The repository is public** (the owner's choice, 2026-12-17). A GitHub issue carries no customer name, email,
  phone, company name or diagnostic block: a description of the fault and a request id only.
- The scheduled jobs and the `reconcile` heartbeat are merged, not released: they run in production from the release
  that carries M15 to M18 (`docs/runbooks/release-qa.md` items 7, 8 and 21). Until then the job steps below have
  nothing to read.

## Daily (`daily-check`)

The automated lines (backups, payment and balance reconciliation, subscription transitions) report by email: Better
Stack emails on a missed or `/fail` heartbeat (`backup`, `reconcile`, `synthetic`, `db-size`), Sentry on a new issue or
a spike (`docs/runbooks/monitoring.md`).

1. **Alerts.** Answer any heartbeat email by its runbook: `docs/runbooks/monitoring.md` "Backup service" (backup and
   database size) and "Scheduled jobs" (reconcile, every finding kind and its response).
2. **Sentry triage.** Open `raseed-api` and `raseed-web`, Issues, "Unresolved", sorted by first seen. For each new
   issue: resolve it as noise, ignore it with a reason, or, for a real bug, open a GitHub issue under the public-repo
   rule above (the Sentry issue's short id and the request id, no customer data). An incident (users blocked, data
   wrong) goes to `docs/runbooks/incident.md`.
3. Write a line in `docs/operations-log.md` only when something was found or fixed.

## Weekly (`weekly-review`, Mondays)

1. **Security dependency updates.** Open Dependabot security PRs and alerts:

   ```bash
   gh pr list --author app/dependabot --state open
   gh api repos/GrimmHush/raseed/dependabot/alerts --jq '.[] | select(.state=="open") | [.security_advisory.severity, .dependency.package.name, .html_url] | @tsv'
   ```

   Merge a security PR within **7 days** for high or critical: read its changelog, let CI's `gate` run (a Dependabot PR
   is a pull request, so it does), merge. It reaches production with the next release, on the owner's word
   (`docs/OPERATIONS.md` "Releasing"). A major that a fix needs is milestone work: note it in the upgrade register
   (`docs/operations-calendar.md`).
2. **Failed jobs and dead letters.** There is no queue and no dead-letter store (D-122, D-145). What can fail silently:
   - **job calls:** the `backup` service log, `grep 'jobs: FAILED'` (a failed call or a finding; the `reconcile`
     heartbeat also got `/fail`);
   - **a company whose job run threw:** the `api` log, `grep -E 'job .* failed company='` (and its Sentry event). The
     next run retries it; the same company failing two weeks running is a bug to find;
   - **emails never sent:** the two queries "Billing notices reserved and never sent" and "Terms emails not sent or
     bounced" in `docs/runbooks/business-metrics.md` section 2.
3. **Sync rejections, for patterns.** Since M26 the server keeps a **count** of the commands it applied and
   refused, per company per week (`syncApplied` and `syncRejected` on `company_activity_weeks`), shown as the sync issue
   rate on the platform console's Metrics page (`docs/analytics-events.md`): look there first for a week that rose.
   The rejected **commands themselves are still not stored on the server**, and the count says neither which command nor
   why. Each batch also logs one `sync batch` line with `applied`, `rejected`, `duplicate`, `companyId` and `userId`
   (`SyncService.run`), kept about 7 days. Export the
   week's `api` log as in `docs/SLO.md` step 2, then keep the batches with a rejection and group them by company:

   ```bash
   # the owner runs the export; the rest reads the file. A line may be the pino JSON itself, an export wrapping it as a
   # string in "message", or an export with the fields at the top and the text in "message": all three are read.
   jq -cR 'fromjson? | select(type=="object") | ((.message | strings | fromjson?) // .)
     | select(type=="object" and (.msg // .message) == "sync batch" and (.rejected // 0) > 0)' out/logs/api-week.ndjson \
     > out/logs/sync-rejections.ndjson
   jq -s 'group_by(.companyId) | map({companyId: .[0].companyId, batches: length,
     rejected: (map(.rejected) | add), users: (map(.userId) | unique | length)}) | sort_by(-.rejected)' \
     out/logs/sync-rejections.ndjson
   ```

   This filter has not yet been run on a real export: on the first run, check a few lines of the file by hand.
   One company with many rejections across several users is a pattern (a role, a setting, a bad import); one user is
   `docs/runbooks/stuck-sync.md`. The rejection codes themselves are on the user's phone: the "Report a problem"
   message (Help & support) carries the last failure code and the request ids (D-167).
4. **Support requests.** Read the week's `info@` mail, WhatsApp messages and in-app "Report a problem" messages. Keep
   one row per request in the **support log**, which lives **outside git, in the same place as the privacy request
   log** (`docs/runbooks/privacy-requests.md` "Request log"; R10): date, channel, company, what was asked, request ids,
   outcome. A privacy request goes to `privacy-requests.md`; a billing question to `docs/runbooks/refunds.md` or the
   platform console. Open a GitHub issue only for a reproducible bug, under the public-repo rule above.
5. Write one line in `docs/operations-log.md`: the counts (security PRs merged, failed companies, unsent emails,
   companies with rejections, support requests) and any issue opened.

## Monthly (first working day)

1. **The monthly review** (`monthly-review`): `docs/SLO.md` "The monthly review": availability, latency, errors,
   incidents, the business metrics with the business partner, and the **cost per active company** (step 6). It is
   recorded in the `SLO.md` "Review log".
2. **Slow queries** (`slow-queries`). Production logs every statement slower than 500 ms
   (`log_min_duration_statement`, set on the database at the M13 release, `docs/DEPLOY-RAILWAY.md` section 2). There
   is no `pg_stat_statements`.
   1. The owner exports the month's `Postgres` service log: `railway logs --service Postgres > out/logs/postgres-YYYY-MM.log`
      (the window is the plan's log retention, as in `docs/SLO.md` step 2).
   2. `grep 'duration:' out/logs/postgres-YYYY-MM.log`. Group the statements by shape (the same query with different
      values is one), and note each shape's count and worst duration.
   3. For a shape worth tuning, run `EXPLAIN (ANALYZE, BUFFERS)` **only on a restored copy** (the quarterly drill's
      kept copy, `docs/runbooks/restore.md` "Running the quarterly drill" step 4, or a restore B), **never on
      production**: `ANALYZE` executes the statement.
   4. An index that follows is a migration under the usual rules (`docs/AGENT-HANDOVER.md` section 4: the Rollback
      header, expand before contract; `docs/OPERATIONS.md` section 4 for a large table).
   5. Log line: the number of slow shapes, the worst, and any index planned.
3. **Non-security dependency updates** (`dependency-updates`). Dependabot opens at most two grouped PRs a month (minor
   and patch, `.github/dependabot.yml`, D-092). Review, let the `gate` run, merge. The Playwright version moves with
   the API Dockerfile's `npx -y playwright-core@…` line, and `ARG NODE_IMAGE` is a manual bump
   (`docs/AGENT-HANDOVER.md` section 4). Log line: the PRs merged.
4. **Retention** (`retention-list`): `tenant:delete list` (`docs/runbooks/tenant-deletion.md` section 1). Ask the owner
   before deleting anyone listed.

## Quarterly

1. **Restore drill** (`restore-drill`): `docs/runbooks/restore.md` "Running the quarterly drill"; its "Drill log".
2. **Access review** (`access-review`): `docs/runbooks/access-review.md`; its "Review log".
3. **Secret rotation** (`secret-rotation`): the "Schedule" table of `docs/runbooks/credential-rotation.md`; rotate
   what is due, and write each rotation in its "Rotation log".
4. **Scans** (`security-scans`): `docs/runbooks/security-scans.md`; its "Scan log".
5. **Translation review** (`translation-review`). List the Arabic strings added or changed since the code production
   runs, for the native reader (D-029):

   ```bash
   git fetch origin release
   pnpm locale:diff --since origin/release > out/locale-diff.tsv   # key, English, Arabic; tab-separated
   ```

   Send the file to the Arabic reviewer, apply the corrections in `apps/web/src/locales/ar/`, and keep
   `docs/glossary-ar-en.md` in step. Log line: the number of strings read and corrected. Each close-out's "Reads" list
   names the strings a milestone owes.
6. **Disposable-email domains** (`disposable-domains`): `pnpm --filter @raseed/api disposable:update`, review the diff
   (a real provider appearing in it is a reason to stop), commit
   `apps/api/src/auth/disposable-domains.generated.ts` (D-095).
7. **Help articles and What's new** (`help-review`). The ten articles in `apps/web/src/help/content/{en,ar}/`
   (`HELP_SLUGS` in `apps/web/src/help/articles.ts`; public at `/help`, not indexed) and the contextual `HelpTip`
   notes (item card, transfers) say what the screens do today. Open each article beside the current screen, in both
   languages, and check the steps, the button names, the limits (the imports article quotes 5,000 rows and 5 MB) and
   every link. A screen that changed since the last review gets its article fixed in the same pull request as a
   rule: `release-qa.md` section A asks for a `whats-new.md` entry before any release users will notice, which is
   hand-written for each release (M26 plan ruling 3; `pnpm release:notes` is developer-facing and not the source). The
   Arabic text is read by the native reader as in item 5. Log line: the articles changed and the What's new entries
   added since the last review.
8. **Lockfile duplicates** (`dedupe-check`): `pnpm dedupe --check` (needs the network, several minutes). It is not a CI
   gate: any transitive release anywhere would turn unrelated pull requests red. When it fails, run `pnpm dedupe`, then
   confirm it moved nothing it must not: the held versions in `pnpm-lock.yaml` (`prisma` and `@prisma/client`,
   `playwright` and `@playwright/test`, `zod`, `knip`, `typescript`) and every `pnpm.overrides` entry in the root
   `package.json` are unchanged, the `importers:` section is unchanged, and `pnpm.onlyBuiltDependencies` is untouched.
   Then `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, the web build and `pnpm --filter @raseed/web
   test:scripts`. Commit `pnpm-lock.yaml` alone as `build(deps): pnpm dedupe`, with the before and after package counts
   in the body. A runtime package that moved a major version goes to its own pull request instead.

## Yearly

1. **Legal documents and subprocessors** (`legal-review`). With counsel where needed: re-read the published Terms
   (`docs/runbooks/legal-publish.md`; a change is a new version), the privacy documents in `docs/privacy/`, and every
   row of `docs/privacy/subprocessors.md` against the provider's current terms and region. Log line: what changed and
   any new Terms version.
2. **Security review** (`security-review`): `docs/runbooks/security-scans.md` "Yearly".
3. **Framework upgrades** (`framework-upgrades`): the register in `docs/operations-calendar.md`.
4. **Checklists re-read** (`checklists-reread`): `docs/raseed-checklists/README.md`.
5. **Domain and TLS** (`domain-tls`): at the registrar, confirm the expiry date and that auto-renew is on, and record
   both in `docs/INFRASTRUCTURE.md` section 2. Railway issues and renews the certificates itself
   (`docs/DEPLOY-RAILWAY.md`); confirm `https://raseedstock.com` serves a certificate valid for more than 30 days.
6. **`security.txt`** (`security-txt-*`): push `Expires` in `apps/web/public/.well-known/security.txt` one year ahead,
   confirm both contacts are still monitored (`security@raseedstock.com` via ImprovMX, and the support line), commit,
   and move the calendar row to the new date (`docs/operations-calendar.md`).
7. **ODPC registration:** renew once registered (checklist 15).
