# Operations runbook

For the person running Raseed in production or staging. First deploy and the Railway services are in
`docs/DEPLOY-RAILWAY.md`; this file is everything after: roles and environment, backups, restore,
migrations on large tables, the platform-admin tool, logs and the performance targets. It absorbs the
M6 runbook (`docs/OPERATIONS-M6.md`, kept for its history).

## 1. Database roles and environment

Four roles, none a superuser, all NOBYPASSRLS (the boot guard refuses to start otherwise):

| Role | Used by | Env var | Notes |
|---|---|---|---|
| `raseed_owner` | migrations, `db:release` | `MIGRATION_DATABASE_URL` | owns the schema and tables; FORCE RLS still binds it |
| `raseed_app` | the API at runtime | `DATABASE_URL` | owns nothing; subject to RLS |
| `raseed_auth` | login lookups and signup | `AUTH_DATABASE_URL` | reaches only the `auth_bootstrap` policies |
| `raseed_platform` | platform admin, payment webhooks | `PLATFORM_DATABASE_URL` | D-055; the migration grants it exactly what it needs |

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
| `TRUST_PROXY` | the real proxy hop count (1 or more in production) |
| `PAYMENT_PROVIDER` | `paystack`, or unset for manual payments only. `fake` is refused outside development and test. |
| `PAYSTACK_SECRET_KEY` | required with `paystack`; signs API calls and verifies webhooks |
| `PUBLIC_WEB_URL` | the web app's public origin; card payments return to `<PUBLIC_WEB_URL>/settings/billing?ref=...` |

The Paystack webhook is `https://<web domain>/api/billing/webhooks/paystack`
(`docs/DEPLOY-RAILWAY.md` section 7). A bad `x-paystack-signature` is 401 and records nothing; a replayed
event applies once.

### If a migration failed because a role was missing

Prisma records the attempt as failed and `migrate deploy` refuses to run again until it is resolved.
Create the role (`docker/provision-roles.sql`), then
`prisma migrate resolve --rolled-back <migration>` and redeploy.

## 2. Backups

### Railway volume backups (the routine safety net)

1. Open the Postgres service, **Backups**, and enable scheduled backups on its volume. Set **daily**
   and keep the retention your plan allows (7 days is the floor for a pilot).
2. Know what they are: a copy of the volume, kept inside Railway, restored in place. They protect
   against a bad deploy or a deleted table. They do not protect against losing the Railway project, so
   also take an off-platform dump now and then (below) and keep it somewhere that is not Railway.
3. To restore from the console: Postgres service, **Backups**, pick the backup, **Restore**. This
   overwrites the live volume with that backup, so stop the `api` service first (scale to zero or
   remove its deployment), and start it again after checking the data. Anything written after the
   backup is lost.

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

## 3. Restore, step by step

Always restore into a NEW, EMPTY database, never over a live one. The old one stays as the fallback.

1. Stop the `api` service so nothing writes while you work.
2. Create an empty database on the target server (a new Railway Postgres service, or `CREATE DATABASE
   raseed_restored` on the same one) and note its superuser URL.
3. Roles are per server. If the target server has no `raseed_*` roles (a brand-new Postgres), export
   four fresh passwords; `restore.sh` runs `docker/provision-roles.sql` for you. If the roles already
   exist, nothing is needed and nothing is changed.

   ```bash
   export OWNER_PASSWORD=$(openssl rand -hex 24) APP_PASSWORD=$(openssl rand -hex 24) \
          AUTH_PASSWORD=$(openssl rand -hex 24) PLATFORM_PASSWORD=$(openssl rand -hex 24)
   ```
4. Restore:

   ```bash
   bash scripts/restore.sh "<superuser URL of the empty database>" out/backups/<file>.dump
   ```

   It refuses a database that already has tables, runs `pg_restore --exit-on-error` (the first error
   stops it, nothing is skipped), then prints `count(*)` for `companies`, `movements` and `audit_logs`.
   Compare them with what you expect from the source.
5. Point the API at the restored database: update the four URLs to the new database name (and, on a new
   server, the new role passwords from step 3). Start `api`, then check `GET /api/health` and sign in.
6. Roll back a bad migration deploy this way: restore the pre-deploy dump, redeploy the previous API
   image (`docs/DEPLOY-RAILWAY.md` section 9), and resolve the failed migration if Prisma recorded one.
   `_prisma_migrations` comes back with the dump, so Prisma sees the schema as it was.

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
  four roles are non-superuser and non-BYPASSRLS.

It only reads the source, drops only its own scratch database and container (removed on exit, also on
failure), and exits non-zero on the first difference. Run it after any change to the scripts, to
`docker/provision-roles.sql`, or to how tables are owned. Run it against a copy of production data
before relying on it for a real recovery.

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

## 6. Logs

The API logs to stdout (Railway's log viewer). Every request has an id: the `x-request-id` response
header, or the caller's if it is a well-formed UUID. Error lines read
`[<request id>] <METHOD> <path> -> <error code>`. Audit-write failures are logged with the same id.

- Logs carry the request id, method, path and error code. They do not carry email, phone, names,
  passwords, tokens or request bodies. If a support request quotes an `x-request-id` (the web app shows
  it on an error), search for it.
- The audit log (Settings, Audit) is the record of who did what; its `ip` is the client address as seen
  through `TRUST_PROXY`. On Railway behind Caddy that is `TRUST_PROXY=2`.
- `GET /api/health` is `{status, db}`; in production it does not name the database.

## 7. Performance targets and how to re-run them

HANDOVER section 13 targets, with the numbers measured on a local machine (Postgres 16 in Docker):

| Target | Measured |
|---|---|
| Movement save, p95 under 500 ms | p50 26 ms, p95 37 ms (200 sequential saves) |
| Item card on a 10,000-row ledger, under 2 s | about 250 ms (first page of 50; the full ledger is replayed server-side) |

```bash
pnpm db:up
pnpm --filter @raseed/api db:deploy:test
pnpm --filter @raseed/api test:perf     # about 30 s; excluded from test:e2e and CI
```

It writes to the test database only. Re-run it on production-class hardware before a larger rollout;
the margins here are 13x and 8x.

Known cost: the FIRST save onto a large ledger (10,000 rows) that has no valuation state written
replays the whole ledger and writes the values back, about 9.4 s. It is one-off per ledger; steady-state
saves are about 270 ms. It affects only a bulk path that leaves a big ledger unvalued. The pilot load
goes through the API, so it does not hit it. If you ever bulk-insert movements by SQL, make one real
movement save afterwards, off-hours.

A full-ledger PDF of 10,000 rows is refused with `REPORT_TOO_LARGE` (D-032, 5,000-row cap); use a date
window.

## 8. Before and after a deploy, in short

1. Run `bash scripts/staging-smoke.sh` if the images changed (`docs/DEPLOY-RAILWAY.md` section 10).
2. Release carries a migration: take the section 2 dump first.
3. Deploy; the pre-deploy command runs migrations. Check `GET /api/health` and sign in.
4. Trouble: section 3 step 6 and `docs/DEPLOY-RAILWAY.md` section 9.
