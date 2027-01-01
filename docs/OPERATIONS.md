# Operations runbook

For the person running Raseed in production or staging. First deploy and the Railway services are in
`docs/DEPLOY-RAILWAY.md`; this file is everything after: roles and environment, backups, restore,
migrations on large tables, the platform-admin tool, logs and the performance targets. It absorbs the
M6 runbook (`docs/OPERATIONS-M6.md`, kept for its history).

## 1. Database roles and environment

Four app roles, none a superuser, all NOBYPASSRLS (the boot guard refuses to start otherwise), plus a fifth,
`raseed_backup`, which is the one deliberate exception: BYPASSRLS, SELECT only, for the offsite backup job
(D-082). It is never an app role and never goes on `api`; the boot guard refuses it there.

| Role | Used by | Env var | Notes |
|---|---|---|---|
| `raseed_owner` | migrations, `db:release` | `MIGRATION_DATABASE_URL` | owns the schema and tables; FORCE RLS still binds it |
| `raseed_app` | the API at runtime | `DATABASE_URL` | owns nothing; subject to RLS |
| `raseed_auth` | login lookups and signup | `AUTH_DATABASE_URL` | reaches only the `auth_bootstrap` policies |
| `raseed_platform` | platform admin, payment webhooks | `PLATFORM_DATABASE_URL` | D-055; the migration grants it exactly what it needs |
| `raseed_backup` | the offsite backup cron service only | `BACKUP_DATABASE_URL` (on that service, not `api`) | BYPASSRLS, NOSUPERUSER, SELECT only; `docker/provision-backup-role.sql`, D-082 |

`docker/provision-roles.sql` creates them (idempotent; passwords as psql variables, never in the repo).
Do not grant `raseed_auth` or `raseed_platform` anything by hand, and never reuse the published dev
passwords. A role that exists keeps its password; rotate with `ALTER ROLE raseed_app WITH PASSWORD '...'`
and then update the matching URL. See `docs/DEPLOY-RAILWAY.md` section 2.

API environment (validated at boot; every problem is listed at once):

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL`, `AUTH_DATABASE_URL`, `PLATFORM_DATABASE_URL`, `MIGRATION_DATABASE_URL` | one URL per role above |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `PLATFORM_JWT_SECRET` | 32+ random characters, all three different |
| `TRUST_PROXY` | the real proxy hop count (1 or more in production). **Railway: 3** (D-077). Local stacks: 2. |
| `LOG_LEVEL` | optional: `fatal`, `error`, `warn`, `info` (default), `debug`, `trace`, `silent` (D-078) |
| `SENTRY_DSN`, `SENTRY_ENVIRONMENT` | optional: error tracking is off without a DSN; a malformed or non-EU DSN is refused at boot (D-079) |
| `PAYMENT_PROVIDER` | `paddle`, or unset for manual payments only. `fake` is refused outside development and test. |
| `PADDLE_*` | required with `paddle`: `docs/DEPLOY-RAILWAY.md` section 3 |
| `PUBLIC_WEB_URL` | the web app's public origin; card payments return to `<PUBLIC_WEB_URL>/settings/billing?ref=...` |

The Paddle webhook is `https://<web domain>/api/billing/webhooks/paddle`
(`docs/DEPLOY-RAILWAY.md` section 7). A bad `Paddle-Signature` is 401 and records nothing; a replayed
event applies once.

### If a migration failed because a role was missing

Prisma records the attempt as failed and `migrate deploy` refuses to run again until it is resolved.
Create the role (`docker/provision-roles.sql`), then
`prisma migrate resolve --rolled-back <migration>` and redeploy.

## 2. Backups

### Railway volume backups (NOT available on this plan)

Railway volume backup schedules need a Pro workspace and this project is not on one (checked 2026-12-11, D-084).
The offsite backup below is the only routine backup layer. The steps are kept for the day the workspace moves to Pro.

1. Open the Postgres service, **Backups**, and enable scheduled backups on its volume. Set **daily**
   and keep the retention your plan allows (7 days is the floor for a pilot).
2. Know what they are: a copy of the volume, kept inside Railway, restored in place. They protect
   against a bad deploy or a deleted table. They do not protect against losing the Railway project, so
   also keep an offsite backup (next subsection).
3. To restore from the console: Postgres service, **Backups**, pick the backup, **Restore**. This
   overwrites the live volume with that backup, so stop the `api` service first (scale to zero or
   remove its deployment), and start it again after checking the data. Anything written after the
   backup is lost.

### Offsite backups (every 6 hours, encrypted, another provider)

A Railway cron service (`docker/ops/backup.sh`, every 6 hours at minute 30 UTC) dumps the whole database with the
`raseed_backup` role, encrypts it with `age` to a public key, and uploads it to a bucket at a provider
other than Railway: `daily/YYYY-MM-DDTHH.dump.age` (one per run, M16-l), and on the 1st `monthly/YYYY-MM.dump.age`. Bucket
lifecycle rules delete `daily/` after 35 days and `monthly/` after 400 (defaults, owner to confirm). A
Better Stack heartbeat (`backup`, 6 h period, 1 h grace) alerts when a run is missed or the job fails.
The age PRIVATE key is kept offline (`out/backup/age-key.txt` on the owner's workstation, plus the owner's offline
copy; the owner has no password manager, `docs/AGENT-HANDOVER.md` section 1); without it no offsite backup can be read. Setup and
variables: `docs/runbooks/monitoring.md`. Design: D-082. Targets: RPO 6 h, RTO 4 h (owner, D-084).

Uploaded files are not backed up because the app does not store any: import workbooks are read in memory and
only their hash and parsed rows are kept (D-082).

### An on-demand `pg_dump` before every migration deploy

Migrations are forward-only (`docs/DEPLOY-RAILWAY.md` section 9). Before a release that carries a
migration, take a dump you can restore from:

```bash
bash scripts/backup.sh "$DATABASE_PUBLIC_URL" out/backups/pre-<release>-$(date +%Y%m%d-%H%M).dump
```

- The URL is the Postgres superuser's (`postgres`, Railway's `DATABASE_PUBLIC_URL`); a superuser is
  needed to read every tenant's rows through FORCE RLS. It is read from an argument you type, not
  printed.
- It uses `pg_dump --format=custom` from the `postgres:16` Docker image, so the client matches the
  server and nothing needs installing. It dumps schema, data, policies, grants and owners. Docker must
  be running on the workstation.
- `out/` is git-ignored. A dump holds every tenant's data: store it encrypted, and do not email or
  commit it.
- The script refuses to overwrite an existing file, and reads the dump back before it reports success.

## 3. Restore

The step-by-step restore (Railway volume, offsite with `age -d`, one tenant's extraction, and the drill
log) is in **`docs/runbooks/restore.md`**. The rules in short: restore into a NEW, EMPTY database, never over
a live one; stop `api` first; roles are per server, so `scripts/restore.sh` creates the four app roles from
`OWNER_PASSWORD`, `APP_PASSWORD`, `AUTH_PASSWORD` and `PLATFORM_PASSWORD` when they are missing, and it
always makes sure `raseed_backup` exists (optional `BACKUP_PASSWORD`; otherwise a throwaway password).
Rolling back a bad migration deploy: `docs/runbooks/rollback.md`.

### The drill: proof that this works

```bash
bash scripts/backup-restore-drill.sh                              # the local dev database
DRILL_SOURCE_DB=raseed_test bash scripts/backup-restore-drill.sh  # a source that has data (read only)
```

Needs Docker and `pnpm db:up`; about 40 seconds. It backs up the source with `backup.sh`, then:

- **Roles exist:** restores with `restore.sh` into a uniquely named scratch database on the same
  cluster (the roles are cluster-wide), with no passwords set.
- **Roles missing:** starts a throwaway `postgres:16` container with no `raseed_*` roles, proves
  `restore.sh` refuses without the passwords and changes nothing, then restores with them and checks
  `raseed_app` can log in.
- **For both copies:** per-table row counts for every table in `public` equal the source; every
  RLS-enabled table is FORCE RLS; RLS flags, policy counts and grants are identical to the source; the
  four app roles are non-superuser and non-BYPASSRLS, and `raseed_backup` is BYPASSRLS, not superuser,
  with SELECT only.

It only reads the source, drops only its own scratch database and container (removed on exit, also on
failure), and exits non-zero on the first difference. Run it after any change to the scripts, to
`docker/provision-roles.sql`, or to how tables are owned. Run it against a copy of production data
before relying on it for a real recovery. `bash scripts/ops-job-test.sh` (about a minute) proves the offsite
path: it encrypts a backup with `age`, uploads it to a local stub, decrypts it and restores it with the real
`restore.sh`, and covers extraction and the synthetic check. Drill results are logged in
`docs/runbooks/restore.md`.

## 4. Migrations on large tables

`prisma migrate deploy` runs each migration in a transaction, and a plain `CREATE INDEX` blocks writes
to the table until it finishes. That is invisible at pilot size and matters later:

- The M5 migration (`20261204090000_m5_sync_commands`) built `movements_companyId_clientCommandId_idx`
  with a plain `CREATE INDEX` (`docs/M5-CLOSEOUT.md`, "What is deferred"). It is already applied; leave it.
- For a new index on a large table (`movements`, `audit_logs`), do not put it in a Prisma migration.
  Run it by hand, outside a transaction, as `raseed_owner`:

  ```sql
  CREATE INDEX CONCURRENTLY IF NOT EXISTS <name> ON <table> (<columns>);
  ```

  It cannot run inside a transaction, takes longer, and leaves an INVALID index if it fails: check
  `\d <table>`, drop the invalid one (`DROP INDEX CONCURRENTLY`) and retry. Then add the same index
  to `schema.prisma` and a migration that is a no-op for it (`CREATE INDEX IF NOT EXISTS`), so
  `prisma migrate diff` shows no drift.
- A measured need comes first: nothing needed a new index in the M7 performance pass.
- M13 (Ruling M13-c, D-105) added three `movements` indexes in a plain migration
  (`20261213100000_m13_indexes`, `CREATE INDEX IF NOT EXISTS`), because at pilot size the write lock is
  brief. That was a pilot-size exception: once `movements` is large, the `CONCURRENTLY` steps above are
  the rule again. One of the three is partial and lives in SQL only (Prisma cannot model it); see the
  comment in `schema.prisma`.
- M24 (D-195) made the same pilot-size exception for two partial `movements` indexes
  (`20261220120000_m24_explain_indexes`, plain `CREATE INDEX IF NOT EXISTS`): production `movements`
  held 1,983 rows when it was written. Both live in SQL only; see the same `schema.prisma` comment.
  M38 (D-241) made it again for the two orders of `GET /movements` (`20270101210000_m38_movement_list_indexes`):
  count the rows before that release.
  The next index on `movements` follows the `CONCURRENTLY` steps above unless the table is still that
  small and a ruling says so.
- `pnpm lint:migrations` (M28) refuses a new migration that may lock or rewrite a large table for long: a plain
  `CREATE INDEX`, an `UPDATE` of the whole table, a rewriting `ALTER TABLE`, a constraint without `NOT VALID`. If it is
  all right, say why on a line of its own: `-- Large table: <reason>`. The list of tables is `LARGE_TABLES` in
  `scripts/check-migration-headers.mjs`. It reads patterns, so the rehearsal still has the last word.
- Take the section 2 dump before any of this.

## 5. Platform admin

Platform admins are not tenant users: they sign in at `/platform` and see every company.

```bash
# development or a workstation with the repo
PLATFORM_ADMIN_PASSWORD='<a strong password>' pnpm --filter @raseed/api platform:create-admin --email ops@example.com --name "Ops"

# against a deployed API image (Railway: an api shell; compose: docker compose run)
PLATFORM_ADMIN_PASSWORD='<...>' node dist/scripts/create-platform-admin.js --email ops@example.com --name "Ops"
```

The password is read from the environment, never the command line. A second run with the same email is
refused. Check by signing in at `/platform`: the companies list shows every company with its resolved
status.

A trial extension, a plan set by hand or a period end is the operator CLI `billing:override` (dry run by default; not a
payment): [runbooks/subscription-override.md](runbooks/subscription-override.md).

**Where the operator CLIs are audited** (audit-24 row 30, D-181). The tenant-only CLIs (`privacy:anonymise-user`,
`billing:refund`, `tenant:reset-mfa`, `tenant:correct-email`) write their row in the company's own audit log with
`via: 'cli'`: the company's audit report shows it, and the console's platform trail does not. These write to the
platform trail (`/platform/audit`), with no admin (the CLI has no signed-in admin) and ids and counts only, never an
email or a name: `platform:create-admin` (`PLATFORM_ADMIN_CREATED`), `tenant:delete billing-export`
(`BILLING_EXPORT_SERVED`), `privacy:user-export` (`PERSONAL_DATA_EXPORTED`), `valuation:recompute --execute`
(`VALUATION_RECOMPUTED`; a dry run writes none), plus the earlier `tenant:delete --execute` (`COMPANY_DELETED`),
`legal:publish`, `billing:set-price` and `billing:override` (also in the company's log). For the four and
`billing:override` the write is strict: if it fails, the command exits 1. The two exports write it before any JSON reaches stdout, so a failed write prints nothing
there; a created admin or a committed recompute stays, and the command says the row is missing.

## 6. Logs

The API logs JSON to stdout, one object per line (Railway's log viewer; D-078). Set `LOG_LEVEL` to change
the level (default `info`). Every request has an id: the `x-request-id` response header, or the caller's if
it is a well-formed UUID; it is the `reqId` field.

- **Request lines:** `{level,time,pid,hostname,reqId,[companyId,userId],method,path,route,statusCode,responseTime,userAgent,msg}`.
  `companyId` and `userId` appear only on authenticated requests. `path` has no query string; `route` is the
  route pattern. Level 40 for a 4xx, 50 for a 5xx.
- **Error lines** (5xx only): `{reqId,method,path,code,err{type,message,stack}}`. Prisma errors are
  reduced to class, code and target fields, because their message would embed values.
- `/health`, `/health/live` and `/health/ready` are not logged.
- **Find a request** from the id the app shows on an error: search the log viewer for the `reqId` value,
  and the same id is a tag in Sentry (`requestId`).
- Logs do not carry email, phone, names, passwords, tokens, cookies, request bodies or query strings (the
  line is built from a whitelist). Audit-write failures are logged with the same id.
- The audit log (Settings, Audit) is the record of who did what; its `ip` is the client address as seen
  through `TRUST_PROXY`. On Railway (Railway's edge counts as two hops, then Caddy) that is `TRUST_PROXY=3`
  (D-077); local stacks use 2.
- **Retention:** Railway keeps logs for a period that depends on the plan. Since M20 the API also sends a copy
  of every line to Better Stack Logs once the owner sets `BETTERSTACK_LOGS_URL` and `BETTERSTACK_LOGS_TOKEN` on
  `api` (D-188; searching and the shipper's warning: `docs/runbooks/monitoring.md` "Logs"). Errors are kept in
  Sentry, and who-did-what in the audit log.

**Health endpoints.** `GET /api/health` is `{status, db}` (in production it does not name the database); the
Railway deploy gate uses it. `GET /api/health/live` is `{"status":"ok"}` with no database call. `GET
/api/health/ready` runs `SELECT 1` with a 2 second timeout and answers `503
{"status":"unavailable","db":"down"}` when it fails; uptime monitors use it (D-080).

**Monitoring and alerts:** `docs/runbooks/monitoring.md` (Sentry, Better Stack, the two cron services).
Other runbooks are in `docs/runbooks/`: restore, rollback, payment outage, stuck sync, replay failure,
credential rotation, region outage.

## 7. Performance targets and how to re-run them

HANDOVER section 13 targets, with the numbers measured on a local machine (Postgres 16 in Docker):

| Target | Measured |
|---|---|
| Movement save, p95 under 500 ms | p95 47 to 75 ms over 200 sequential saves (M24, 2026-12-19, eight runs) |
| Item card on a 10,000-row ledger, under 2 s | 58 to 60 ms (default page of 50, from ledger checkpoints; M24, three runs). Before M24 the full ledger was replayed: about 250 ms |

```bash
pnpm db:up
pnpm --filter @raseed/api db:deploy:test
pnpm --filter @raseed/api test:perf     # about 30 s; excluded from test:e2e and CI
```

It writes to the test database only. Re-run it on production-class hardware before a larger rollout;
the margins here are about 6x and 30x.

Known cost (M24, D-195): two saves still replay a whole 10,000-row ledger, because no checkpoint lies
before the row they change. Measured on the same machine with `perf.e2e-spec.ts`:
- the FIRST save onto a ledger that was bulk-inserted by SQL and never valued: 975, 646, 1,089, 1,077
  and 1,106 ms, then 1,065, 1,114 and 1,092 ms with the M24 indexes (13,306 ms before M24, one run; M13 recorded 9.4 s for the same case). This is over
  one second in 6 of 8 runs; checklist 04's replay line is amended for it, with no background job;
- a priced receipt back-dated to before the ledger's first row: 387 to 632 ms over the same 8 runs
  (5,165 ms before M24, one run).
A save that lands after the ledger's last checkpoint resumes from it and took 56 to 84 ms on that
ledger in the runs recorded. The first case is one-off per ledger and affects only a bulk path that leaves a big ledger
unvalued; the pilot load goes through the API. If you ever bulk-insert movements by SQL, make one real
movement save afterwards, off-hours.

A full-ledger PDF of 10,000 rows is refused with `REPORT_TOO_LARGE` (D-032, 5,000-row cap); use a date
window.

## 8. Releasing, and before and after a deploy

**Railway deploys from the `release` branch, not `master`** (since 2026-12-10). Merging a pull request
to master deploys nothing. A release moves `release` forward to a tested master commit, so testers see
one update per batch. Each update brings one set of migrations and one "new version" prompt in the app.

- **Watch patterns:**
  - the api rebuilds only when `apps/api/**`, `packages/**`, the root `package.json`,
    `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig*.json` or `docker/**` change;
  - the web app rebuilds on `apps/web/**`, `packages/**` and the same root files.

  A docs-only release deploys nothing.
- **CI runs once per change**, on the pull request (`.github/workflows/ci.yml`). Its jobs take about 15 minutes
  per run against GitHub's free private-repo minutes. Run it by hand from the Actions tab (`workflow_dispatch`)
  when needed; that runs every job.
- **How to read the checks (M18, D-165).** Every pull request runs `changes` and `gate`. The other jobs run only
  when the change needs them:

  | Job | Runs when | What it proves |
  |---|---|---|
  | `changes` | always | Classifies the changed paths (`scripts/ci/changes.mjs`): `code` is anything but `docs/**`, `out/**` and `*.md` outside `apps/`, `packages/` and `e2e/`; the docs a test reads (`TEST_READ_DOCS`) and the root `README.md` (the `fresh-clone` job runs its setup block) count as code. `migrations` is `apps/api/prisma/**`, the upgrade fixture, `apps/api/package.json`, `packages/shared/**`, `pnpm-lock.yaml`, `scripts/ci/**`, `scripts/lib/pg-compare.sh` or `ci.yml` |
  | `check`, `unit-web`, `e2e`, `browser`, `build`, `images`, `fresh-clone` | `code` | Lint, types, unit tests, the API and browser suites, the build, the images, and the README's setup block run on a clean checkout (compose Postgres, `.env.example`, a booted API answering `/health/ready`) |
  | `upgrade` | `migrations` | Release's migrations, the fixture data, then this branch's migrations, give the same schema as a fresh deploy; the drift is D-144's eight `plans` columns only |
  | `gate` | always | Fails unless each job above passed, or was skipped because its flag was false (`scripts/ci/gate.mjs`) |

  - **`gate` is the one `ci.yml` check to look at.** Once branch protection is on (an owner item, tied to the GitHub
    plan), `master` requires two checks: `gate` and `gitleaks` (from `secrets.yml`). A docs-only pull request shows `changes` and `gate` green and the rest
    skipped; that is a pass. A skipped job with its flag true is a failure, and `gate` says which.
  - **`upgrade` failed?** Its log names the step.
    - Step 2: a release migration was edited. Never edit a shipped migration: restore it and fix forward (D-141).
    - Step 4: the fixture no longer loads on the release schema. Rewrite it (below).
    - Step 5: a migration failed on real data, or the fixture's rows did not come through
      (`release-fixture-check.sql` names the backfill).
    - Step 6: the upgraded schema differs from a fresh one. The printed SQL or `schema_snapshot` diff shows what.
    - Step 7: `schema.prisma` and the migrations disagree. Write the missing migration. If D-144's contract half has
      just dropped the eight `plans` columns, empty `scripts/ci/drift-allow.txt` in the same pull request.
  - **When `release` moves**, the fixture (`apps/api/test/fixtures/upgrade/release-fixture.sql`) must be rewritten
    against the new release schema (`docs/runbooks/release-qa.md` §A, "Gates", item 1).

To release:

1. Check that every PR merged since the last release was green, and list the migrations they bring:
   `git diff --stat origin/release origin/master -- apps/api/prisma/migrations`.
2. Run `bash scripts/staging-smoke.sh` if the images changed (`docs/DEPLOY-RAILWAY.md` section 10).
3. If the release carries a migration, rehearse it on a restored copy first (`docs/runbooks/release-rehearsal.md`),
   and take the section 2 dump just before the push.
4. Write the release notes from the commit subjects: `pnpm release:notes <previous release tag>`
   (`docs/runbooks/release-qa.md` item 16). Read them and keep them with the release record.
   If the release has something users should be told, `LATEST_NEWS` and `news.message` were changed in its pull request (D-230).
   Move the branch forward, but **not within 15 minutes of 00:30, 06:30, 12:30 or 18:30 UTC** (03:30, 09:30, 15:30, 21:30
   Nairobi): a deploy that replaces the `backup` service at that minute skips its run, the backup and the billing jobs with
   it (it happened on 2026-12-23). It must be a fast-forward, never a force push:
   `git fetch origin && git push origin origin/master:release`. Then tag it `release-YYYY-MM-DD`
   (`docs/runbooks/release-qa.md` item 16 has the commands). The first time, tag the live M13 release before this
   push (`release-qa.md` §A, "M18 checks").
5. Railway builds the changed services, and the api's pre-deploy runs the migrations. Then check
   `curl -s https://raseedstock.com/api/health` and sign in.
   The `release guard` workflow then checks that the pushed commit is on master. If it fails, the commit is already
   deploying without having passed CI: redeploy the previous deployment (step 6), then bring the change in through a pull
   request to master. Do not move `release` back.
6. **Rolling back:** redeploy the previous deployment in Railway (`docs/DEPLOY-RAILWAY.md` section 9).
   Do not move `release` backwards.

If something goes wrong, see `docs/runbooks/rollback.md` and `docs/DEPLOY-RAILWAY.md` section 9.

## 9. Local staging for client review

**Retired 2026-12-10.** Testers use https://raseedstock.com (Railway) now. The stack was stopped with
`staging-down.sh`; its volume and `out/staging/` are kept, and its data was copied to Railway. What
follows is how it worked, kept in case it is needed again.

Until the Railway deploy (Ruling M7-j), the pilot client tests on this workstation: the production
images and Postgres from `docker-compose.staging.yml` (project `raseed-staging`), published through a
free Cloudflare quick tunnel (no account, no DNS). Needs Docker, pnpm, node, curl and `cloudflared`
(`winget install --id Cloudflare.cloudflared`; the script also finds it in `C:\Program Files (x86)\cloudflared`).

```bash
bash scripts/staging-up.sh            # start (first run: build, load the pilot); prints the URL
bash scripts/staging-up.sh --build    # rebuild the images first, after a code change
bash scripts/staging-down.sh          # stop the tunnel and the containers; data kept
bash scripts/staging-down.sh --destroy   # also delete the database and out/staging/ (type "destroy")
```

- **What the client gets:** an `https://<words>.trycloudflare.com` URL. It lives as long as the tunnel:
  every `staging-up.sh` after a stop (or a reboot of this machine) gives a NEW URL, so send the new one.
  Rerunning `staging-up.sh` while it is up keeps the current tunnel and URL. Data and logins persist;
  only the address changes, and a browser signs in again at the new address.
- **State, all in `out/staging/` (git-ignored):** `secrets.env` (database passwords, JWT secrets, the
  owner and platform-admin passwords; generated once, reused on every start), `owner-credentials.txt`
  (the MANAGEMENT owner), `pilot/stores-manager-credentials.txt` (the stores manager's temporary
  password), `pilot/` (the migration output and data quality report), `cloudflared.log`,
  `cloudflared.pid`, `url`. The script prints these paths, never a password. On Windows `chmod 600`
  is best-effort; the folder inherits the user profile's ACL, so keep the repository on a disk only
  you can read. Lose `secrets.env` and the database can no longer be opened: `--destroy` and start over.
- **First run:** generates the secrets, builds the images, provisions the roles, runs the release,
  creates the platform admin, runs `pilot:migrate` into `out/staging/pilot` and loads it with
  `pilot:load` through the tunnel URL's `/api` (the real path), ACTIVE for 3 months via manual payments
  the platform admin records. Every later start reruns only the idempotent provisioning and release
  (so a `--build` with a new migration applies it). Defaults: company `Raseed Pilot`, owner
  `owner@pilot.example.com`, stores manager `stores@pilot.example.com`, platform admin
  `ops@pilot.example.com`; set `STAGING_COMPANY`, `STAGING_OWNER_EMAIL`, `STAGING_SM_EMAIL` or
  `STAGING_PLATFORM_EMAIL` before the FIRST run to change them.
- **The platform admin and MFA (M10):** `pilot:load` signs the staging platform admin in through the API to
  record the activation payments, and platform sign-in needs a second factor. `staging-up.sh` therefore passes
  `PILOT_PLATFORM_ENROL=1` for its throwaway admin, and the loader enrols that admin with a code it computes
  itself and **discards the secret and the recovery codes**. Before using that admin in the console, run
  `platform:reset-mfa` for it (the staging command is in `docs/runbooks/platform-mfa.md`, section 5) and enrol
  your own device. Without `PILOT_PLATFORM_ENROL=1` the loader refuses an un-enrolled admin
  (`PILOT_PLATFORM_MFA_ENROLL_REQUIRED`: enrol in the console first, and record the payments there); an admin
  that has already enrolled stops it with `PILOT_PLATFORM_MFA_ENROLLED`. Both refusals come before any write. `staging-up.sh` generates
  `PLATFORM_MFA_KEY` and (M14) `TENANT_MFA_KEY` per stack, in `out/staging/secrets.env`; an older `secrets.env`
  gets `TENANT_MFA_KEY` added on the next run.
- **A first-run load that fails part-way** leaves a half-loaded company that the API cannot delete, and
  the next `staging-up.sh` refuses to continue. Fix the cause, then `staging-down.sh --destroy` and
  start again.
- **The URL is the API's origin:** `PUBLIC_WEB_URL` and `CORS_ORIGINS` are the tunnel URL. Compose
  recreates the API container when it changes; Postgres and its volume (`raseed-staging_staging-pgdata`)
  are never recreated or removed except by `--destroy`.
- **Client IP (`TRUST_PROXY=2`, measured 2026-12-04):** the chain is client, Cloudflare's edge (appends
  the client's address to `X-Forwarded-For`), `cloudflared` on this machine, Docker's port forwarding,
  Caddy (appends its peer, Docker's gateway), API. A login through the tunnel with a forged
  `X-Forwarded-For: 198.51.100.9` recorded: at `TRUST_PROXY=1` the Docker gateway `172.19.0.1`; at `2`
  the workstation's public IP; at `3` the forged value. Every start repeats this check with the
  platform admin (its own realm, never handed to the client, so no tenant session is touched and a
  password the client changes does not matter), reading the address from the API's sign-in log line. Since M20
  (D-188) that line no longer carries the address, so the probe reports "skipped".
  A forged result exits 1 with the value to use; a too-low result (Docker, Cloudflare or private
  address) is repeated as a `!!` line under the final banner; a probe that cannot run prints
  `TRUST_PROXY check skipped: <reason>` and the start goes on. `STAGING_TRUST_PROXY=<n>` overrides the
  measured value (announced with a warning); rerunning `staging-up.sh` applies it and keeps the URL.
- **Loopback only:** the web port is published on `127.0.0.1:8080`, so a host on the LAN cannot reach
  Caddy directly (one hop short of the chain above) and choose its recorded address.
- **The smoke test** (`scripts/staging-smoke.sh`) runs as its own project, `raseed-staging-smoke`, with
  its own volume, so it cannot delete this one; both publish port 8080, so `staging-down.sh` first. A
  smoke run rebuilds the shared `raseed-staging-api` and `raseed-staging-web` images, which the next
  `staging-up.sh` then uses.
- **Not production:** the machine must stay on and awake for the client to reach it; quick tunnels have
  no uptime guarantee; the backups in section 2 are not set up for this stack. For a copy of its data,
  `docker compose -f docker-compose.staging.yml -p raseed-staging exec -T postgres pg_dump -U postgres -Fc raseed > staging.dump`
  (with `out/staging/secrets.env` sourced, since the compose file needs its variables).
