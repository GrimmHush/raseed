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
| `backup` | `/ops/backup.sh`: encrypted `pg_dump` to R2, then the scheduled jobs over the private network (`POST /jobs/<job>`) | `docker/ops/Dockerfile` | Better Stack heartbeats `backup`, `reconcile` (and optional `db-size`) | cron `30 */6 * * *` UTC | `docs/runbooks/monitoring.md`; `docker/ops/railway.backup.json` |
| `synthetic` | `/ops/synthetic.sh`: health, sign-in and dashboard as the synthetic tenant | `docker/ops/Dockerfile` | Better Stack heartbeat `synthetic` | cron `*/15 * * * *` | `docs/runbooks/monitoring.md`; `docker/ops/railway.synthetic.json` |

What is deliberately not there:
- **No Redis, queue or worker.** Scheduled work is the `backup` cron calling `POST /jobs/<job>`: `billing-sweep`,
  `terms-notice`, `ledger-reconcile` every run, and `paystack-reconcile` and `metrics-rollup` on the 00 UTC run
  (D-122, D-170). The rate-limit store is a Postgres table (D-111).
- **No public API domain.** The browser calls `/api` on the web origin (D-006), so the refresh cookie stays
  same-origin and the Paystack and Resend webhooks come in through `web`.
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
| Paystack (test mode today) | Card payments and their webhook | `PAYSTACK_SECRET_KEY` on `api` | `credential-rotation.md`; `docs/runbooks/payment-outage.md` |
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
| `PAYMENT_PROVIDER`, `PAYSTACK_SECRET_KEY` | O | `paystack` with its key; unset means manual payments only |
| `EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM` | R in practice | `resend`. Unset sends no email at all: no resets, receipts or price notices |
| `MAIL_FROM` | R | An email address, no default (`config/env.ts`). Older: the mail itself goes from `EMAIL_FROM` |
| `RESEND_WEBHOOK_SECRET` | O | The Resend delivery webhook (D-161); unset, the route answers 404 |
| `JOBS_TOKEN` | R | Bearer for `POST /jobs/<job>`; the same value as on `backup`. Unset, the route answers 404 |
| `JOBS_SKIP_COMPANY_IDS` | R | The synthetic tenant's company id: the jobs and the platform metrics leave it out (D-083, D-170) |
| `SENTRY_DSN`, `SENTRY_ENVIRONMENT` | O | EU DSN only; unset turns error tracking off |
| `BETTERSTACK_LOGS_URL`, `BETTERSTACK_LOGS_TOKEN` | O, as a pair | Log shipping to Better Stack Logs (D-188): the source's ingesting host (https) and its source token. Both unset: off, stdout only; one without the other refuses to boot |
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
| `VITE_SENTRY_DSN`, `VITE_SENTRY_ENVIRONMENT` | O | Browser error tracking (D-079); a non-EU host fails the build |
| `VITE_RELEASE` | set by the Dockerfile | The build's release, copied from `RAILWAY_GIT_COMMIT_SHA`; never set it by hand |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | O, as a set | Source-map upload at build time; needs `RAILWAY_GIT_COMMIT_SHA` |
| `VITE_SUPPORT_EMAIL` | O | The Help & support dialog's address; unset or malformed means `info@raseedstock.com` (D-167) |
| `VITE_SUPPORT_WHATSAPP` | O | The support WhatsApp number as E.164 digits; unset means no WhatsApp entry (D-167) |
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
| `DB_SIZE_ALERT_MB`, `DB_SIZE_HEARTBEAT_URL` | O, as a pair | The database-size alert (D-140) |
| `DB_CONN_ALERT_PCT` | O, with `DB_SIZE_HEARTBEAT_URL` | Connections alert, 1 to 100: sessions logged in as a role, server-wide, over this percent of `max_connections` minus reserved. One ping with the size check. A 6-hourly sample catches mis-sized pools and leaks, not spikes. Counts parallel workers and replication senders too (slightly high) |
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
