# Handover for the next agent

Written 2026-12-04, after M4b (PR #6) and M5 (PR #7) merged to master; updated at the end of M6
(PR #8, merged), at the end of M7 (PR #9, merged as c409355), and on 2026-12-10 after M8 and the
first Railway deploy; and on 2026-12-11 after M9 went live. Read this file first. The
specification is `HANDOVER.md`: it is binding, and everything below explains how we have worked
from it.

## 1. Where the build stands (updated 2026-12-11, end of day)

- **Merged to master:** M0 to M8 (see `docs/M8-CLOSEOUT.md`), and **M9, the ship blockers** (audit gaps
  2–6; PR #16, merge `6c8511f`; record `docs/M9-CLOSEOUT.md`, D-078 to D-084). Then PR #17 (the Sentry
  token no longer printed in the web build log) and PR #18 (runbooks for the live setup, D-084 decided).
  master is `4877833`.
- **LIVE on Railway at https://raseedstock.com.** Project `raseed`, region Amsterdam, five services:

  | Service | What | Deploys |
  |---|---|---|
  | `Postgres` | Postgres 16 (volume `postgres-volume-trqm`) | image |
  | `api` | NestJS, `6c8511f` | on push to `release` |
  | `web` | Caddy + PWA, `2d6d15a` | on push to `release` |
  | `backup` | ops image, `/ops/backup.sh`, cron `30 */6 * * *` UTC | on push to `release` |
  | `synthetic` | ops image, `/ops/synthetic.sh`, cron `*/15 * * * *` | on push to `release` |

  - **A release is `git push origin origin/master:release`** (fast-forward only, `docs/OPERATIONS.md` §8).
    **Auto-deploy from `release` is CONFIRMED** (2026-12-11, `2d6d15a`: `web` built on the push, `api` was
    skipped by its watch patterns). It needed the Railway GitHub app to be given access to the repo; before
    that no push had ever deployed. Fallback: `railway api 'mutation { serviceInstanceDeployV2(serviceId,
    environmentId, commitSha) }'`.
  - **Watch patterns:** `api` includes `docker/**`, so a release that touches `docker/ops` rebuilds `api`
    too, not only the cron services. master `4877833` is NOT yet released (only comments in
    `docker/ops` and docs changed since `2d6d15a`; harmless to release, it rebuilds `api`, `backup` and
    `synthetic`).
  - **`TRUST_PROXY=3`** (D-077). **Spending limits:** alert at $15 a month, hard stop at $30.
  - **Railway volume backups are NOT available**: backup schedules need a Pro workspace. The offsite
    backup is the only backup layer, hence every 6 hours (D-084: **RPO 6 h, RTO 4 h**, decided by the owner).
  - An **unattached volume `postgres-volume`** (not the live DB) exists; the owner may delete it.
- **Observability (live, `docs/runbooks/monitoring.md` "Live since 2026-12-11"):**
  - **Sentry** org `raseed-5y` (EU), projects `raseed-api` and `raseed-web`, alert rules (new issue, spike),
    IP scrubbing on. Web events proven from production with source maps. **API events are proven only from
    a local run with the real DSN; no production API event has been seen yet** (it reports 5xx only).
  - **Better Stack (free, email alerts only):** monitors Web, API ready, Paystack webhook (expects 404/405);
    heartbeats `backup` (6 h, 1 h grace) and `synthetic` (15 min). The free plan checks every 3 minutes.
    The "Sample incident" (google.com) in its list is Better Stack's demo. **Alerts proven 2026-12-11**: a
    failing monitor, a heartbeat `/fail` and a Sentry new issue each emailed the owner (`monitoring.md`).
  - **Status page:** https://raseed.betteruptime.com over the three monitors; incident process in
    `docs/runbooks/incident.md`. The WhatsApp support number is still the owner's to add.
  - **Synthetic tenant** "Raseed Synthetic" (owner on a plus-address of the owner's mailbox), left
    TRIALING. **Its 7-day trial lapses about 2026-12-18 06:50 UTC**; the company then turns read-only, which
    the check should survive. Re-check the heartbeat after that date.
- **Offsite backups (live):** Cloudflare R2 bucket `raseed-backups` (EU jurisdiction), lifecycle `daily/`
  35 d, `monthly/` 400 d, `.incoming/` 1 d (owner confirmed), a bucket-scoped key, `age` 1.4 post-quantum
  key (restoring needs age >= 1.4). First run 2026-12-11 07:00Z wrote `daily/2026-12-11.dump.age`; the
  **first real offsite restore drill passed** (`docs/runbooks/restore.md`, drill log). Only the manual run
  has been observed; confirm the scheduled runs with `railway cron list --service backup`.
- **Email:** Resend, `mail.raseedstock.com`, sending as `Raseed <no-reply@mail.raseedstock.com>`. DNS on
  Hostinger. **Payments:** Paystack in TEST mode; going live needs Paystack's business verification.
- **Tools on the owner's machine:** Railway CLI (logged in; `railway api` for GraphQL, `railway cron`,
  `railway tcp-proxy`), Sentry CLI (`~/.local/bin/sentry.exe`, logged in to `raseed-5y`), Resend CLI, `gh`
  (with the `workflow` scope), the Hostinger MCP plugin (destructive operations need the owner's go).
- **CI** runs on pull requests only and skips docs-only PRs; about 15 minutes per run against the free
  private-repo minutes. **Batch work into milestone-sized PRs.**

### Where the secrets live (the owner has NO password manager; files under git-ignored `out/`)

| Secret | File |
|---|---|
| Platform admin login | `out/railway/platform-admin.txt` |
| Sentry DSNs / org auth token | `out/sentry/dsns.txt` / `out/sentry/sentry token.txt` |
| Better Stack API token / heartbeat URLs | `out/betterstack/betterstackapi.txt` / `out/betterstack/heartbeats.txt` |
| R2 key id, secret, endpoint | `out/cloudflare/api.txt` (line 1 key id, 2 secret, 3 endpoint) |
| age public / PRIVATE key | `out/backup/age-public-key.txt` / `out/backup/age-key.txt` (owner has an offline copy) |
| `raseed_backup` password | `out/backup/backup-role-password.txt` |
| Synthetic user | `out/synthetic/credentials.txt` |
| Checklist 16 screenshots | `out/evidence/` |

Never print these. Pass them with `--stdin` / environment variables, never on a command line.

### Next session: the plan (working assumption: audit order; the owner did not object when asked twice)

**First checks (10 minutes):** `railway cron list` for `backup` (scheduled runs at 00:30/06:30/12:30/18:30
UTC) and `synthetic`; both Better Stack heartbeats Up; no unresolved Sentry issues; `/api/health/ready`.

**Opener, docs and setup: DONE 2026-12-11** (PR `docs/opener-16-17`): incident runbook, status page, live alert
tests, request-ID sample, checklists 16 and 17 ticked with evidence. Still open there: a scheduled (not manual)
`backup` run to be seen (then tick 17 "PITR or more frequent dumps"), alerts to a phone (free plan: email only),
a log drain, metrics and SLOs. What was planned:
- Incident process in a runbook: declare, communicate (status page + WhatsApp to affected tenants), resolve,
  short postmortem.
- **Status page (gap 18):** Better Stack's free status page over the three monitors (can be made with its
  API, token in `out/betterstack/`). The WhatsApp support number is the owner's.
- Request-ID sample: one request (not `/health*`, which is not request-logged) traced through the API log
  and a Sentry event.
- A live alert test: pause or break one monitor briefly and confirm the email arrives; send one `/fail` ping
  to a heartbeat and confirm it alerts, then resume.

**M10, account security** (audit Priority 2; write the plan at milestone start with writing-plans):
1. **Gap 13 first:** generate cross-tenant and cross-project access tests from the existing route
   inventory, so every endpoint added later is covered automatically.
2. **Gap 12:** a platform audit table (platform sign-ins and admin actions; today they exist only in logs).
3. **Gap 8:** per-account failed-login counter and a shared rate-limit store. Prefer **Postgres** over a
   new Redis service (the $30 spend cap).
4. **Gap 7:** TOTP 2FA, platform admin first. There are **2 `platform_admins` rows**: design a recovery path
   (recovery codes, or a superuser reset documented in a runbook) BEFORE enforcing it, or the owner can be
   locked out of production.
5. **Gap 10:** breached-password check (HIBP k-anonymity range API). It is an outbound call from the API:
   decide fail-open versus fail-closed, give it a timeout, stub it in tests.

**M11, signup and CI guardrails:**
- **Gap 9:** signup abuse protection and contact verification.
  - The enforced CSP has `script-src 'self'` and `frame-src 'none'` (pinned by a test), so check exactly
    what Cloudflare Turnstile needs before choosing it.
  - Email verification must treat existing users as verified, including the synthetic user, or the
    15-minute check starts failing.
- **Gap 14:** `@axe-core/playwright` in the browser suite, both languages.
- **Gap 15:** Dependabot or Renovate, `pnpm audit` in CI, gitleaks. Every dependency PR costs a 15-minute CI
  run, so group updates and schedule them weekly or monthly.
- **Gap 24:** `/.well-known/security.txt` (the domain exists now).

**Owner track (not agent work):** gap 11 (Terms, Privacy, DPA, subprocessor list; ODPC; VAT/eTIMS), gap 16
(Paystack live verification and the webhook signature scheme), gap 17 (plan prices in code or in the DB),
gap 32 (Egypt/Turkey payments), gap 36 (the partner's sales summary), gap 37 (Egypt PDPL, Turkey KVKK).

**After M11:** the checklist files from 01 onward, each one's "Verify before done" section, batched into
milestone PRs; then audit Priority 3 (gaps 19–28).

## 2. Where to read

| What | Where |
|---|---|
| The spec (binding) | `HANDOVER.md`: §16 build order, §17 acceptance checklist, §18 open questions, §19 working agreements |
| Every design decision, newest first | `docs/DECISIONS.md`: D-001 to D-084, each with its consequences |
| Per-milestone record: delivered, rulings, client questions, known gaps, deferred | `docs/M0-RULINGS.md`, `docs/M1-CLOSEOUT.md` … `docs/M9-CLOSEOUT.md` |
| Operating a deployment: roles, backups, restore, logs, perf, local staging | `docs/OPERATIONS.md` (`docs/OPERATIONS-M6.md` is M6's older note) |
| Deploying to Railway | `docs/DEPLOY-RAILWAY.md` |
| Implementation plans (with binding amendments) | `docs/superpowers/plans/` |
| Client source workbooks | `docs/source/` |

Before you plan the next milestone, read `docs/M8-CLOSEOUT.md` (and `docs/M7-CLOSEOUT.md`): its "Owed to you", "Known gaps"
and "What is deferred" sections.

## 3. Stack and layout

- **Monorepo:** pnpm 9.12, Node ≥ 24.17.
- **`apps/api`:** NestJS and Prisma 6.1 on Postgres 16, with FORCE row-level security for
  tenancy.
- **`apps/web`:** React, Vite and Tailwind, run as a PWA with Dexie (IndexedDB) for offline use.
- **`packages/shared`:** zod schemas, enums, error codes and import templates. One schema serves
  both the API and the web app.
- **Postgres:** Docker, container `raseed-postgres`, on port **5433**. Start it with `pnpm db:up`.
- **API tenancy:** a global interceptor wraps each authenticated request in one tenant transaction
  and runs `TenantSessionCheck` first. Long or batched work opts out with
  `@ManualTenantTransaction()` and opens its own `runInTenant` per unit of work. Examples are the
  import upload and `/sync/commands`.

## 4. Rules that are easy to break

- **Never run `pnpm dev`, or any API watcher.** Build and test only.
- **Migrations:**
  - Write them with `prisma migrate diff` plus hand-written SQL, and apply them with
    `pnpm --filter @raseed/api db:deploy:test` and `db:deploy`.
  - Never use `migrate dev`, and never reset a database you did not create.
  - After each migration, run the drift check: `migrate diff --from-migrations … --to-schema-datamodel …`
    with a scratch shadow DB. It must report "No difference detected". Drop the scratch DB
    afterwards.
- **A new tenant table needs:**
  - RLS enabled and forced, with the `tenant_isolation` policy;
  - grants to `raseed_app` (REVOKE first, then GRANT);
  - the `raseed_auth` DO-block;
  - an entry in `apps/api/src/tenancy/tenant-models.ts` `TENANT_MODELS`;
  - an entry in the TRUNCATE list in `apps/api/test/helpers/app.ts`.
- **Error codes are append-only.** Never rename one, because offline phones may hold older
  commands. Each new code needs en and ar text in `apps/web/src/locales/{en,ar}/errors.json`. A new
  audit action needs labels in `settings.json` `audit.actions` and in
  `apps/api/src/reports/report-labels.ts`.
- **Web copy and layout:**
  - Every string needs en and ar text, with Western digits.
  - Arabic plurals take six forms.
  - CSS uses logical properties only. `pnpm lint:rtl` enforces this, and `pnpm lint` includes it.
- **Business rules live in API services.** The UI may warn early, but the server decides.
- **Days are company-zone calendar days** (D-024).
- **Single active device per user:** an API login for a user ends that user's browser session.
  Browser tests must use different users for side traffic.
- **Windows Smart App Control must stay off,** because it blocks Prisma's engine binaries.
- **The client's staging stack is live (D-062).** Never run `docker compose ... down -v` against
  project `raseed-staging`, never delete `out/staging/`, and never `staging-down.sh --destroy`
  without the owner. `scripts/staging-smoke.sh` runs as its own project (`raseed-staging-smoke`),
  but it needs port 8080. Stop staging first (`bash scripts/staging-down.sh`), then restart it
  (`bash scripts/staging-up.sh`), which gives a new URL for the client. Never write a
  `trycloudflare.com` URL into a committed file: it changes per run.
- **Scripts write only under `out/`** (git-ignored), never into `docs/source/`. The pilot scripts
  are `pnpm --filter @raseed/api pilot:migrate` and `pilot:load`.

## 5. Running the suites

```bash
pnpm install
pnpm db:up
pnpm --filter @raseed/api exec playwright-core install chromium   # the API prints PDFs
pnpm lint && pnpm typecheck && pnpm build && pnpm test
NODE_OPTIONS=--max-old-space-size=4096 pnpm --filter @raseed/api test:e2e   # run alone; heavy
pnpm test:e2e:guard
pnpm test:e2e:browser                     # builds and serves the production bundle
pnpm --filter @raseed/api test:perf       # opt-in, not in CI: the §13 performance targets
```

The production stack, outside CI:

```bash
bash scripts/staging-smoke.sh             # throwaway stack on :8080; stop staging first
bash scripts/backup-restore-drill.sh      # dump, restore twice, compare counts, RLS and ACLs
bash scripts/staging-up.sh                # client staging behind a quick tunnel (docs/OPERATIONS.md §9)
bash scripts/staging-down.sh              # stop it, data kept
```

- **Check the full CI workflow, not a remembered gate list.** Before you push, read
  `.github/workflows/ci.yml` and run its steps. Twice a step that the usual gate list missed was
  red: `lint:rtl` once, and once a build-mode difference in `apps/web/scripts/check-sw.mjs`.
- **The full api e2e can exhaust local memory.** If it is stopped, push and let CI run it. CI is
  the authority.
- **Pushing workflow files needs the gh `workflow` scope.** The user runs
  `! gh auth refresh -h github.com -s workflow`.
- **CI's e2e jobs need `connection_limit=10`** on the app DB URLs, and each job has a 20-minute
  timeout. Since M7, CI also builds both Docker images (job `images`, nothing pushed).

## 6. How the user wants milestones run

- **"Just start".**
  1. Echo the scope briefly.
  2. Write the plan with superpowers:writing-plans.
  3. Get an advisor review of the plan.
  4. Run superpowers:subagent-driven-development: a fresh implementer and a reviewer for each
     task, fix rounds, then one final whole-branch review and a single fix wave.
- **Make design calls yourself** as rulings in the SDD ledger or as D-entries. Do not stop to ask.
- **End each milestone with:**
  - the full rulings list, each with its cost if wrong;
  - the client questions;
  - a `docs/Mx-CLOSEOUT.md` that quotes every ruling verbatim. The SDD workspace under
    `.superpowers/sdd/` is git-ignored scratch and gets deleted.
- **Keep going across usage-limit resets.** "continue" resumes from the ledger.
- **Landing a milestone:**
  - It lands as a PR from a milestone branch, merged with a merge commit ("Merge Mx: …").
  - **Merge only when the user says so.**
  - A milestone may start on a branch stacked on the previous one while that PR waits.
- **The user is the developer and owner (Saif).** HANDOVER §18 questions go to them. Client-facing
  questions are collected in each close-out under "Owed to you".

## 7. Open with the client (not blocking the code)

Collected from the close-outs. The details are in each file's "Owed to you" section.

- **HANDOVER §18:**
  - Q1: seats for company-wide roles.
  - Q2: the accountant's scope.
  - Q3: stores per project.
  - Q4: the payment provider. M6 chose Paystack (Ruling M6-f); confirm, and supply the merchant account.
  - Q5: expiry versus batch tracking.
  - Q6: the cost basis for returns from site.
  - Q7: the product name and domain.
  - Q8: VAT / KRA eTIMS.
- **M4a:** confirm D-035 to D-038.
- **M4b:** confirm D-039 to D-043, plus:
  - Doc No on issues, and tags/supervisor on receipts;
  - negative history as an acknowledged warning;
  - 249 possibly day/month-swapped Excel dates;
  - units for 194 items.
- **M5:** confirm D-044 to D-047, plus:
  - a back-date grace period for offline entries (M5-P1);
  - offline mode opening with no authentication versus an offline PIN (M5-P2).
- **M6:** confirm D-048 to D-055, plus immediate cancellation (M6-e), no trial grace (M6-h),
  annual seats at 12× (M6-a) and Paystack's newer webhook signature scheme. See
  `docs/M6-CLOSEOUT.md` "Owed to you". The web archive button (F-c) shipped in M7.
- **M7:** confirm D-056 to D-063, plus:
  - the confirmed mapping files: `element-mapping.xlsx`, `transfer-mapping.xlsx` and
    `date-corrections.xlsx`;
  - the 119 excluded rows;
  - the transfer codes before any transfer import;
  - a stable staging URL (a named tunnel on a domain);
  - Railway's first-deploy checks.

  See `docs/M7-CLOSEOUT.md` "Owed to you".
- **A native Arabic review** of the new strings from M4a, M4b, M5 and M6. It is welcome but not
  blocking (D-029).

## 8. Known gaps worth fixing early

- **The plan seed resets plan prices on every deploy** (`db:release`, D-059).
- **The backup drill does not compare the `public` schema's owner and ACL** (D-061).
- **Passwords on the command line in the runbooks** (`docs/DEPLOY-RAILWAY.md` §5.4 and §6).
- **The docs say "password manager" for every secret, but the owner has none**: the secrets are in `out/`
  (§1, "Where the secrets live"). A real password manager is still recommended.
- **Restore drill gaps:** the first real offsite drill compared row counts only; the RLS/policy diff and a
  sign-in on a scratch API are owed at the next quarterly drill.
- **The other known gaps in `docs/M7-CLOSEOUT.md` and the earlier close-outs** are accepted, each
  with its cost.

## 9. Agent memory

Claude Code's per-project memory (`~/.claude/projects/D--Projects-Inventory-System/memory/`)
holds the work style, the GitHub details and the milestone status in short form. This file is the
fuller version for an agent without that memory.
