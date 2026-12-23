# Infrastructure and environment inventory

Written in M18 (checklist 20, "Infrastructure and env-var inventory documented" and "Environment and service inventory
committed"; audit-20 rows 24 to 29 and 35). It lists in one place what runs, which outside accounts it depends on, and
every variable each service reads. It is an index: the values, how to set them and why live in the documents it cites,
and those win when the two disagree (fix this file). The checks run against Railway's dashboard are the owner's; this
file records the setup as the runbooks describe it, last confirmed live 2026-12-11 to 2026-12-12.

## 1. Services

Railway project `raseed`, one environment (production), region Amsterdam (`ams`), one replica each. There is no
staging environment (retired 2026-12-10; owner answer O6 in M18). Every service but Postgres builds from the GitHub
repository and deploys on a push to the `release` branch (`docs/OPERATIONS.md` §8), subject to its watch patterns.

| Service | Runs | Built from | Health check | Schedule | Detail |
|---|---|---|---|---|---|
| `Postgres` | Postgres 16, volume in `ams`, private host `postgres.railway.internal:5432` | The image `ghcr.io/railwayapp-templates/postgres-ssl:16`, not the repository | Railway's own | always on | `docs/DEPLOY-RAILWAY.md` §1 and §2 |
| `api` | NestJS API; Chromium for PDF exports in the same container (D-033, no PDF worker) | `apps/api/Dockerfile`; pre-deploy `npm run db:release` (migrations in a UTC session, then the plan seed) | `/health`, 120 s; restart on failure up to 5 times | always on; no public domain (D-006) | `docs/DEPLOY-RAILWAY.md` §3; `apps/api/railway.json` is the record |
| `web` | Caddy serving the PWA, and `/api/*` proxied to `api` with the prefix stripped | `apps/web/Dockerfile` | `/`, 60 s | always on; public domains `raseedstock.com` and `www.raseedstock.com` | `docs/DEPLOY-RAILWAY.md` §4; `apps/web/railway.json` |
| `pay` | The same image as `web`, for the Paddle checkout page only: with `PAY_HOST` set, that host answers 404 to everything but a static front page (D-207), the checkout page, its files and the public Paddle settings (D-203). A service of its own because the plan allows two custom domains per service and `web` has both | `apps/web/Dockerfile` (through `RAILWAY_DOCKERFILE_PATH`), branch `release` | none was set when it was created | always on; public domain `pay.raseedstock.com` | `docs/DEPLOY-RAILWAY.md` §4 |
| `backup` | `/ops/backup.sh`: encrypted `pg_dump` to R2, then the scheduled jobs over the private network (`POST /jobs/<job>`) | `docker/ops/Dockerfile` | Better Stack heartbeats `backup`, `reconcile` (and optional `db-size`) | cron `30 */6 * * *` UTC | `docs/runbooks/monitoring.md`; `docker/ops/railway.backup.json` |
| `synthetic` | `/ops/synthetic.sh`: health, sign-in and dashboard as the synthetic tenant | `docker/ops/Dockerfile` | Better Stack heartbeat `synthetic` | cron `*/15 * * * *` | `docs/runbooks/monitoring.md`; `docker/ops/railway.synthetic.json` |

What is deliberately not there:
- **No Redis, queue or worker.** Scheduled work is the `backup` cron calling `POST /jobs/<job>`: `billing-sweep`,
  `terms-notice`, `ledger-reconcile` every run, and `paddle-reconcile` and `metrics-rollup` on the 00 UTC run
  (D-122, D-170). The rate-limit store is a Postgres table (D-111).
- **No public API domain.** The browser calls `/api` on the web origin (D-006), so the refresh cookie stays
  same-origin and the Paddle and Resend webhooks come in through `web`.
- **No Railway volume backups** (they need a Pro workspace): the offsite backup is the only layer (D-084: RPO 6 h,
  RTO 4 h).

Spend limits: an alert at $15 a month and a hard stop at $30 for the workspace (`docs/DEPLOY-RAILWAY.md` §11). The hard
stop takes every service down.

## 2. Outside accounts

Who holds each, two-factor status and recovery codes are in the register of `docs/runbooks/access-review.md`, reviewed
each quarter. Where the local copies of secrets are kept: `docs/AGENT-HANDOVER.md` §1, "Where the secrets live".

| Account | What it is for | Its secret lives in | Rotation |
|---|---|---|---|
| GitHub, repository `GrimmHush/raseed` | Code, CI (Actions), and the deploy trigger (a push to `release`) | `gh` on the owner's machine | `docs/runbooks/access-review.md` |
| Railway, project `raseed` | Every service above and all their variables | The Railway CLI login; every app secret is a Railway variable | `docs/runbooks/credential-rotation.md` |
| Cloudflare R2, bucket `raseed-backups` (EU jurisdiction) | Offsite backups; lifecycle `daily/` 35 days, `monthly/` 400 days | A bucket-scoped key in the `backup` service's `RCLONE_CONFIG_OFFSITE_*` | `credential-rotation.md` |
| `age` key pair | Encrypts the backups; only the private half decrypts | Public key on `backup` (`BACKUP_AGE_RECIPIENT`); the private key offline with the owner | `credential-rotation.md`, "The age key pair" |
| Sentry, org `raseed-5y` (EU) | Error tracking, projects `raseed-api` and `raseed-web` | `SENTRY_DSN` on `api`; `VITE_SENTRY_DSN` and the build-time `SENTRY_AUTH_TOKEN` on `web` | `credential-rotation.md` |
| Better Stack (free plan) | Uptime monitors, heartbeats, the status page; since M20, Logs: a copy of every `api` log line (D-188) into the source `raseed-api`, region `us_west` (US), 3 days' retention | Heartbeat URLs on `backup` and `synthetic`; `BETTERSTACK_LOGS_URL` and `BETTERSTACK_LOGS_TOKEN` (the source token) on `api` | `docs/runbooks/monitoring.md`; the source token in `credential-rotation.md` |
| Resend (region `eu-west-1`) | Outgoing email from `no-reply@raseedstock.com`; the delivery webhook | `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET` on `api` | `credential-rotation.md` |
| Paddle (test mode today, D-201) | Card payments, as the seller of record, and their webhook | `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET` on `api` | `credential-rotation.md`; `docs/runbooks/payment-outage.md` |
| ImprovMX | Inbound mail: `info@` and `security@raseedstock.com` forward to the owner's mailbox | The ImprovMX login | `access-review.md` |
| Hostinger | DNS for `raseedstock.com` (the domain's records, mail included) | The Hostinger login | `access-review.md`; the MX gotcha in `docs/DEPLOY-RAILWAY.md` §3 |

**Better Stack Logs retention** (M20, D-188): the retention of the `raseed-api` log source is a setting of the owner's Better
Stack plan, not of the code: **3 days** on the free plan (2026-12-18; a paid bundle keeps 30), data region **`us_west`**
(United States; the only region the account offers, `europe` was refused; see the M20 close-out). The source is source id
2989437, ingesting host `s2989437.us-west-2a.betterstackdata.com`; its variables are set on `api`, and it ships once the
M14 to M20 release deploys. Only `api` ships; `backup` and `synthetic` stay on Railway's log view.

The subprocessors as a privacy matter (what personal data each receives) are listed in `docs/privacy/subprocessors.md`.

**The domain `raseedstock.com`** (M19, checklist 24 "Domain and TLS renewals confirmed"; read at the yearly `domain-tls`
review, `docs/operations-calendar.md`). A lapsed domain takes the site, the API and the mail down at once, and the
monitors only notice afterwards. TLS certificates are Railway's: it issues and renews them itself
(`docs/DEPLOY-RAILWAY.md`).

| Registrar | Expiry date | Auto-renew | Renewal payment method | Last checked |
|---|---|---|---|---|
| **[owner]** (DNS is at Hostinger; the registrar may be Hostinger too) | **[owner]** | **[owner]** | **[owner]** | **[owner]** |

Once the expiry date is known, add a `once` row 60 days before it to `docs/operations-calendar.md`.

## 3. Variables per service

R = required in production (the API refuses to boot without it, or the feature does nothing), O = optional, T = tests
only (leave unset in production), D = has a safe default (leave unset unless there is a reason). The authoritative
table for each service is cited in its heading. The API reads its variables through `apps/api/src/config/env.ts`
`parseEnv`, which lists every problem at boot; `.env.example` is the local template for the same keys.

### `api` (`docs/DEPLOY-RAILWAY.md` §3, "Variables")

| Variable | | Purpose |
|---|---|---|
| `NODE_ENV` | R | `production`: turns on the boot guard's extra refusals |
| `PORT` | D | `3000` (the default); `web`'s `API_UPSTREAM` points at it |
| `TRUST_PROXY` | R | `3` on Railway (D-077): the proxy hops before the API |
| `DATABASE_URL` | R | `raseed_app`, with `connection_limit` |
| `MIGRATION_DATABASE_URL` | R | `raseed_owner`: migrations and the seed only |
| `AUTH_DATABASE_URL` | R | `raseed_auth`: sign-in, signup, the rate-limit store (`connection_limit=10`, D-111) |
| `PLATFORM_DATABASE_URL` | R | `raseed_platform`: webhooks and the platform console |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `PLATFORM_JWT_SECRET` | R | Three different token secrets |
| `PLATFORM_MFA_KEY` | R | Encrypts platform admins' authenticator secrets (D-088) |
| `TENANT_MFA_KEY` | R | Encrypts tenant users' authenticator secrets (D-110) |
| `TENANT_MFA_KEY_PREVIOUS` | O | Only during a rotation |
| `CORS_ORIGINS`, `PUBLIC_WEB_URL` | R | The web origins; the base of links in emails and payment returns |
| `PAYMENT_PROVIDER` | O | `paddle`; unset means manual payments only |
| `PADDLE_ENV`, `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_CLIENT_TOKEN`, `PADDLE_PRODUCT_IDS` | O | Paddle (D-201). All five are required with `PAYMENT_PROVIDER=paddle` |
| `PADDLE_PAY_ORIGIN` | O | `https://pay.raseedstock.com`: the checkout page's own origin (D-203); set together with the web service's `PAY_HOST` |
| `EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM` | R in practice | `resend`. Unset sends no email at all: no resets, receipts or price notices |
| `MAIL_FROM` | R | An email address, no default (`config/env.ts`). Older: the mail itself goes from `EMAIL_FROM` |
| `RESEND_WEBHOOK_SECRET` | O | The Resend delivery webhook (D-161); unset, the route answers 404 |
| `JOBS_TOKEN` | R | Bearer for `POST /jobs/<job>`; the same value as on `backup`. Unset, the route answers 404 |
| `JOBS_SKIP_COMPANY_IDS` | R | The synthetic tenant's company id: the jobs and the platform metrics leave it out (D-083, D-170) |
| `SENTRY_DSN`, `SENTRY_ENVIRONMENT` | O | EU DSN only; unset turns error tracking off |
| `BETTERSTACK_LOGS_URL`, `BETTERSTACK_LOGS_TOKEN` | O, as a pair | Log shipping to Better Stack Logs (D-188): the source's ingesting host (https) and its source token. Both unset: off, stdout only; one without the other refuses to boot |
| `MAINTENANCE_STARTS_AT`, `MAINTENANCE_ENDS_AT` | O, as a pair | A planned-maintenance window (M26): ISO 8601 instants with an offset or `Z` (`2027-01-10T21:00:00+03:00`), the end after the start. Set, every signed-in user sees a dismissible banner until the end instant; unset (or empty), none. One without the other refuses to boot |
| `LOG_LEVEL` | D | `info` |
| `BREACHED_PASSWORD_CHECK` | D | `hibp` in production |
| `MIN_CLIENT_LEVEL` | D | The oldest web client allowed without a reload prompt (M13-e) |
| `LEDGER_CHECKPOINT_EVERY` | D | `256`: contributing rows between two ledger checkpoints (D-195). Leave unset; tests set it lower. |
| `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL` | D | 900 s, 30 days |
| `AUTH_LOGIN_RATE_*`, `AUTH_SIGNUP_RATE_*`, `AUTH_VERIFY_RATE_*`, `AUTH_ACCOUNT_FAIL_*`, `PUBLIC_RATE_*`, `USER_RATE_*`, `SYNC_RATE_*`, `IMPORT_RATE_*`, `EXPORT_RATE_*` (each `_LIMIT` and `_TTL`) | D | Rate limits (D-008, D-064, D-111) |
| `ARGON2_MEMORY_KIB`, `ARGON2_TIME_COST` | D | Password hashing cost; the defaults are the floor (D-113) |
| `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` | R | `30`. Railway reads it, not the app: without it a deploy cuts requests in flight (D-138) |
| `RAILWAY_GIT_COMMIT_SHA` | set by Railway | The Sentry release |
| `FAKE_PAYMENT_SECRET` | T | The fake payment provider; `fake` is refused in production |

### `web` (`docs/DEPLOY-RAILWAY.md` §4)

Every `VITE_*` value is a Docker build argument, baked into the public bundle: never a secret, and a change needs a
rebuild (Railway rebuilds on a variable change) and reaches phones after the PWA update prompt.

| Variable | | Purpose |
|---|---|---|
| `PORT` | R | `8080` |
| `API_UPSTREAM` | R | `api.railway.internal:3000` |
| `PAY_HOST` | O | `pay.raseedstock.com`: the checkout page's own host (D-203); with the API's `PADDLE_PAY_ORIGIN`. Set on both `web` (which then sends `/pay` there) and `pay` (which serves it). `pay` has only this, `PORT` and `API_UPSTREAM` |
| `VITE_SENTRY_DSN`, `VITE_SENTRY_ENVIRONMENT` | O | Browser error tracking (D-079); a non-EU host fails the build |
| `VITE_RELEASE` | set by the Dockerfile | The build's release, copied from `RAILWAY_GIT_COMMIT_SHA`; never set it by hand |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | O, as a set | Source-map upload at build time; needs `RAILWAY_GIT_COMMIT_SHA` |
| `VITE_SUPPORT_EMAIL` | O | The Help & support dialog's address; unset or malformed means `info@raseedstock.com` (D-167) |
| `VITE_SUPPORT_WHATSAPP` | O | The support WhatsApp number as E.164 digits; unset means the built-in +254 795 029 950 (D-167, D-198) |
| `VITE_STATUS_URL` | O | The status page the landing footer links to, an `https://` URL with no query (owner sets `https://raseed.betteruptime.com`); unset or malformed hides the link (D-179) |

### `backup` (`docs/runbooks/monitoring.md`, "Backup service" and "Scheduled jobs"; `docker/ops/backup.sh` header)

| Variable | | Purpose |
|---|---|---|
| `BACKUP_DATABASE_URL` | R | The read-only `raseed_backup` role (`docker/provision-backup-role.sql`) |
| `BACKUP_AGE_RECIPIENT` | R | The age public key |
| `BACKUP_BUCKET_PATH` | R | `offsite:raseed-backups` |
| `RCLONE_CONFIG_OFFSITE_TYPE`, `_PROVIDER`, `_ENDPOINT`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY`, `_NO_CHECK_BUCKET` | R | rclone's remote for R2 |
| `BACKUP_HEARTBEAT_URL` | R | The `backup` heartbeat |
| `JOBS_URL` | R | `http://api.railway.internal:3000` (no `/api`) |
| `JOBS_TOKEN` | R | The same value as on `api` |
| `RECONCILE_HEARTBEAT_URL` | R | The jobs' own heartbeat |
| `DB_SIZE_ALERT_MB`, `DB_SIZE_HEARTBEAT_URL` | O | The database-size alert (D-140) needs both. `DB_SIZE_HEARTBEAT_URL` without `DB_SIZE_ALERT_MB` still serves the connections check below (D-195) |
| `DB_CONN_ALERT_PCT` | O, with `DB_SIZE_HEARTBEAT_URL` | Connections alert (D-195), 1 to 100, suggested `80`; unset means no connections check. Counts `pg_stat_activity` rows with `usesysid IS NOT NULL` (sessions logged in as a role), server-wide, against `max_connections` minus `superuser_reserved_connections`; no extra privilege for `raseed_backup`. One ping with the size check. A 6-hourly sample catches mis-sized pools and leaks, not spikes. Counts parallel workers and replication senders too (slightly high, the safe side) |
| `JOBS_DEADLINE_SECONDS` | D | 2700: no job call starts after it |
| `BACKUP_DATE`, `BACKUP_HOUR`, `JOBS_HOUR_UTC` | T | Tests only |

### `synthetic` (`docs/runbooks/monitoring.md`, "Synthetic service")

| Variable | | Purpose |
|---|---|---|
| `SYNTHETIC_BASE_URL` | R | `https://raseedstock.com` |
| `SYNTHETIC_EMAIL`, `SYNTHETIC_PASSWORD` | R | The synthetic tenant's dedicated user, never a real user's |
| `SYNTHETIC_HEARTBEAT_URL` | O (set it in production) | The `synthetic` heartbeat; unset, the script pings nothing (`synthetic.sh`) |
| `SYNTHETIC_DEVICE_ID` | D | `raseed-synthetic-check` |

### Local and CI only

`ADMIN_DATABASE_URL` (the local bootstrap superuser `raseed`, provisioning and fixtures only) and the `TEST_*` URLs
(`raseed_test`, which the e2e suite truncates) exist only in `.env`, `.env.test` and CI (`scripts/ci/write-env.sh`).
Never set them on Railway, and never point a `TEST_*` URL at a database you care about.

## 4. Keeping this file true

When a change adds a variable to `config/env.ts`, a Dockerfile `ARG` or an ops script, add it here, in the service's
authoritative table and in `.env.example` where it applies, in the same pull request. When a service, an account or a
schedule changes, update sections 1 and 2.

## 5. Capacity estimate (M24, D-195)

How many tenants the current Railway setup supports (checklist 04, "Capacity estimate"). It is a model, not a
measurement of production: the throughput figures come from one workstation, and five inputs are the owner's. Refresh it
at the monthly review (`docs/operations-calendar.md`) with the month's bill and the current tenant count.

Every number is tagged:
- **(M)** measured, with where and when;
- **(A)** an assumption, to be replaced by a production figure when one exists;
- **(O)** the owner's blank, left as a symbol.

### The bound

```
tenants <= min(C_conn, C_cpu, C_disk, C_spend)

C_conn  = (connection_limit x api replicas) / peak concurrent requests per tenant
C_cpu   = sustained requests/s at p95 < 500 ms (load.md, concurrency 10) / peak requests/s per tenant
C_disk  = (volume bytes - used bytes) / (bytes per movement x movements per tenant per month x months kept)
C_spend = monthly budget / cost per tenant
```

"Peak concurrent requests per tenant" is the number of requests a tenant has in flight on average during its busiest
hour. By Little's law it is that tenant's peak requests per second times the mean time a request holds a connection.

### The owner's blanks (O)

| Symbol | What it is | Where to read it |
|---|---|---|
| `RAILWAY_PLAN` | The workspace plan (Hobby or Pro) | Railway, workspace settings |
| `VCPU` | vCPUs the `api` service may use | Railway, `api` service, settings and metrics |
| `RAM_GB` | Memory of the `Postgres` service | Railway, `Postgres` service |
| `MAX_CONNECTIONS` | Postgres `max_connections` | `SHOW max_connections;` as the owner |
| `MONTHLY_BILL_USD` | The last full month's Railway bill | Railway, billing |

**Recorded on 2026-12-19** (the owner's answers, and one read-only query on production):

- `RAILWAY_PLAN`: Hobby.
- `VCPU`: up to 8 for a service. This is the plan's ceiling, not an allocation, and Hobby vCPUs are shared, so it does
  not replace `k` below; only a load run against Railway does.
- `RAM_GB`: up to 8 GB for a service, also a ceiling. The database is 13 MiB, so memory is not a limit today.
- `MAX_CONNECTIONS`: 500 (`SHOW max_connections`; `superuser_reserved_connections` 3, `reserved_connections` 0), so
  497 are usable. The pools need about 50 (see "Connections, separately" below), so the server is not the limit;
  `connection_limit` in C_conn still is. `shared_buffers` is 128 MB.
- `MONTHLY_BILL_USD`: none yet; no full month has been billed. C_spend stays blank.

None of these changes the worked example's figure.

### Today's inputs

| Input | Value | Tag and source |
|---|---|---|
| `connection_limit` of `DATABASE_URL` (`raseed_app`, every tenant request) | 10 | (M) `docs/DEPLOY-RAILWAY.md` §3 |
| `api` replicas | 1 | (M) section 1 above |
| Throughput, `POST /movements/{receipt,issue}` at concurrency 10 | 78.2, 157.1 and 81.1 requests/s; p95 136 to 142 ms in the two slower runs | (M) `load.e2e-spec.ts`, three runs on 2026-12-19, local workstation (Ryzen 7 260, 16 threads, 15 GiB; API and Postgres on the same machine) |
| Throughput, `GET /dashboard` at concurrency 10 | 19.4, 30.9 and 19.4 requests/s; in the two runs at 19.4, p50 509 to 538 ms and p95 555 to 592 ms, so over the 500 ms line; in the run at 30.9, p95 366 ms. A fourth run: 17.7 requests/s, p95 617 ms | (M) same runs, plus a fourth |
| Throughput, `GET /items/:id/card` (10,000-row ledger) | 169.2, 168.3 and 84.3 requests/s; p95 70 to 144 ms; the fourth run's p95 171 ms | (M) same runs, plus a fourth |
| Bytes per movement row, `movements` with its TOAST and indexes | 851, 977 and 960 B | (M) same runs: `pg_total_relation_size('movements') / count(*)` on about 53,000 rows |
| `audit_logs` bytes per movement | 390, 391 and 385 B | (M) same runs: `pg_total_relation_size('audit_logs') / count(*)` of movements |
| `ledger_checkpoints` | 65,536 B for 39 rows (one row per 256 contributing rows of a ledger) | (M) same runs; negligible next to the two above |
| Production database | 13 MiB | (M) `backup` log, 2026-12-18 12:30 UTC (`docs/runbooks/release-qa.md` item 22) |
| Production `movements` | 1,983 rows, 1.3 MiB (about 690 B a row, under the fixture's figure) | (M) 2026-12-19 |
| Postgres volume | 5,000 MB; the `db-size` alert at 4,000 MiB (`DB_SIZE_ALERT_MB=4000`) | (M) `docs/runbooks/release-qa.md` item 12; Railway's unit for the volume is not recorded, see the worked example |
| Monthly budget | $30, the workspace's hard stop | (M) section 1 above |
| Railway's speed per request relative to the workstation, `k` | 0.5 | (A) a shared vCPU against a desktop core; replace it with a load run against Railway or with `VCPU` and the service metrics |
| A tenant's peak requests/s, `r` | 0.15: 3 users active at once, each one action a minute, 3 requests an action | (A) the pilot shape (a BASIC company has 3 seats a project) |
| Mean time a request holds a connection on the workstation, `t_w` | 0.5 s: the dashboard's p50 under load, the slowest common request | (M, chosen high) the runs above |
| The same on Railway, `t` | `t_w / k` = 1.0 s | (A) follows from `k`: the same speed factor as C_cpu |
| Movements per tenant per month, `m` | 500 | (A) the pilot's history is about 2,000 movements over three sites; its time span is not recorded |
| Months kept, `n` | 24 | (A) nothing is ever deleted; 24 months is the horizon this estimate covers |

### Worked example

Bytes per movement, `b`: the largest of each measured figure, 977 B plus 391 B, so `b` = 1,368 B. Sizes are in MiB
(1,048,576 bytes), the unit `backup.sh` reports the database size and checks `DB_SIZE_ALERT_MB` in. Every result is
rounded down. The same speed factor `k` scales every workstation figure: the throughput in C_cpu and the connection
time in C_conn.

```
C_conn  = (10 x 1) / (r x t)                   = 10 / (0.15 x 1.0)                     = 10 / 0.15     = 66 tenants
C_cpu   = (17.7 x k) / r                       = (17.7 x 0.5) / 0.15                   = 8.85 / 0.15   = 59 tenants (the slowest run; not the p95 rate; see below)
C_disk  = (4,000 MiB - 13 MiB) / (b x m x n)   = 3,987 MiB / (1,368 B x 500 x 24)      = 3,987 / 15.65 = 254 tenants
          (to the full volume: 4,987 / 15.65 = 318 if its 5,000 MB are MiB; 4,755 / 15.65 = 303 if they are 10^6 B)
C_spend = 30 / (MONTHLY_BILL_USD / tenants today)
```

(1,368 B x 500 x 24 = 16,416,000 B = 15.65 MiB a tenant over 24 months.)

- **C_cpu binds today, at about 59 tenants**, if every tenant peaks in the same hour; C_conn (66) is close behind.
  They are nearly one limit seen twice: 10 connections each held 1.0 s carry 10 requests/s, and the dashboard at
  `k` = 0.5 carried 8.85 in the slowest run.
- **Neither is the p95 < 500 ms rate the formula asks for, and the runs disagree.** In the two runs that gave 19.4
  requests/s the dashboard's p95 was 555 to 592 ms, over the line; the third run gave 30.9 requests/s at p95 366 ms,
  under it; a fourth gave 17.7 requests/s at p95 617 ms, over it (at 19.4, C_cpu would be 19.4 x 0.5 / 0.15 = 64). The sustained rate at which the dashboard holds p95 under 500 ms was not found: no run at a lower
  concurrency was made, and the workstation was shared. Until it is found, 59 is a working figure from the slowest run,
  not a bound in either direction; do not plan on more. The dashboard is the heaviest request a manager makes often,
  so the figure is low on purpose; a mix of saves and card reads runs four to eight times faster. It is also the most uncertain input: `k` is a guess, and the
  workstation shares one Node event loop between the test client and the API.
- **Connections, separately:** the pools must fit the server. One replica opens up to 25 connections (`raseed_app` 10,
  `raseed_auth` 10, `raseed_platform` 5), a deploy briefly runs two, so `MAX_CONNECTIONS` must exceed 50 plus the
  migration and backup roles' sessions and the reserved superuser slots.
- **C_disk** is far off: at 500 movements a month a tenant adds about 0.65 MiB a month. The ceiling is taken to the
  4,000 MiB alert, not the full volume, because the database size `backup.sh` reads (`pg_database_size`) leaves out the
  WAL (up to `max_wal_size`, 1 GB by default) and anything else on the volume. The production figure per row is lower
  than the fixture's, and the 13 MiB used is mostly fixed overhead, so the estimate errs on the safe side.
- **C_spend** needs the bill: with one paying tenant today, cost per tenant is the whole bill, which overstates it,
  because most of the bill is the fixed cost of the services in section 1. Record cost per active company in
  `docs/SLO.md` each month and put it here.
- **Memory:** the measured latencies assume the working set is cached. Once the database outgrows `RAM_GB` the card and
  report reads start reading from disk; compare the `db-size` figure with `RAM_GB` at each review.

**Before the first figure here is relied on:** fill the one blank left (`MONTHLY_BILL_USD`, after the first full month), replace `k` with a load run against Railway (or the
`api` service's CPU at a known request rate), find the dashboard's rate at p95 < 500 ms by stepping the concurrency
down, and replace `r` and `m` with a month of production traffic (the platform
metrics' movements per company, D-170).
