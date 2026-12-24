# Deploying Raseed on Railway

The runbook for a Raseed deployment on Railway (M7): one project with three services, Postgres, `api`
and `web`. The same steps would make a second environment; today there is only production (the local staging stack
was retired on 2026-12-10, and in M18 the owner chose no Railway staging: O6, D-165). Do them in order.

**Live since 2026-12-10.** Project `raseed`, region Amsterdam, at https://raseedstock.com. That first
deploy corrected this runbook in three places: the proxy hop count is 3 (D-077), Railway has retired
config-as-code, and dashboard variable edits stay staged until you press Deploy (section 11).

The production images are `apps/api/Dockerfile` and `apps/web/Dockerfile`. `scripts/staging-smoke.sh`
runs both images locally the way this runbook wires them, so run it before a first deploy and after any
change to the images (see section 10).

## How the pieces fit

```
browser ──https──> Railway edge ──> web (Caddy, $PORT)
                                     ├── /api/*  ──> api.railway.internal:3000 (prefix stripped)
                                     └── /*      ──> the PWA build (SPA fallback to index.html)
api ──> Postgres (private network), as four roles (raseed_owner, raseed_app, raseed_auth, raseed_platform)
```

- **One public domain, the web service's.** The web app always calls `/api` on its own origin
  (D-006), so the API needs no public domain at all, and the refresh cookie stays same-origin.
- **Three hops sit in front of the API on Railway**, so the API runs with `TRUST_PROXY=3` (D-077,
  measured 2026-12-10). Railway's edge adds two hops, and the web service's Caddy adds one. D-060 had
  reasoned 2. Caddy trusts every peer for `X-Forwarded-For` (the web service is only reachable through
  the edge), keeps the edge's header and appends its peer's address. Get this wrong and every audit row
  and every login rate-limit bucket carries a proxy's address instead of the client's: at 2, Railway
  recorded a different `152.233.x.x` edge address on each request.
- **No secret is in the repo or an image.** Every value below is set in Railway's variables.

## 1. Create the project and Postgres

1. In Railway, create a new project from the GitHub repository. **Production deploys from the `release` branch**,
   never `master`: set each service's branch to `release` (merging to `master` deploys nothing; a release is a
   fast-forward push to `release`, `docs/OPERATIONS.md` §8). Remove any service Railway auto-creates from the repo
   root; sections 3 and 4 create the two services explicitly.
2. Add a **PostgreSQL** service, and turn on its volume backups (see `docs/OPERATIONS.md`).
   - **Pin Postgres 16.** Railway's template now deploys `ghcr.io/railwayapp-templates/postgres-ssl:18`.
     Before anything is stored, set the service's image to `…/postgres-ssl:16`, the version CI and the
     local stacks run.
   - **Put every service in one region** (Amsterdam, `ams`, for Kenya), including the database's volume.
     The template creates its volume in the workspace's default region (US East the first time). On an
     empty database: delete that volume, create one at `/var/lib/postgresql/data` in the right region,
     then deploy.
3. From the Postgres service's **Variables**, note `PGHOST`, `PGPORT`, `PGDATABASE` and the superuser
   `postgres` password. The private host is `postgres.railway.internal` (port 5432); the public TCP
   proxy (`DATABASE_PUBLIC_URL`) is only for the one-off commands below.

## 2. Provision the database roles (once, as `postgres`)

The app never connects as `postgres`. It uses four roles, created by `docker/provision-roles.sql`
(the production version of `docker/init-db.sql`'s role section, for one database).

Generate one password per role, URL-safe (hex), and keep them where the other secrets live (the owner has no
password manager: files under the git-ignored `out/`, `docs/AGENT-HANDOVER.md` §1):

```bash
for r in OWNER APP AUTH PLATFORM; do echo "$r=$(openssl rand -hex 24)"; done
```

Run the script once against the Railway database, through its public URL, from a workstation with
`psql` 16 (or `railway connect postgres` and `\i`):

```bash
psql "$DATABASE_PUBLIC_URL" -v ON_ERROR_STOP=1 \
  -v owner_password="$OWNER" -v app_password="$APP" \
  -v auth_password="$AUTH" -v platform_password="$PLATFORM" \
  -f docker/provision-roles.sql
```

- **No public URL until you make one.** The Postgres service has no `DATABASE_PUBLIC_URL` until a TCP
  proxy exists: `railway tcp-proxy create --service Postgres --port 5432`. **Delete it when the one-off
  work is done** (`railway tcp-proxy delete <id> --service Postgres --yes`). It exposes the superuser
  to the internet.
- **Without a local `psql`,** Docker's image works:
  `docker run --rm -v "$PWD/docker:/sql:ro" -e PGPASSWORD=… postgres:16 psql "host=<proxy> port=<port> user=postgres dbname=railway sslmode=require" …  -f /sql/provision-roles.sql`
  (on Git Bash set `MSYS_NO_PATHCONV=1`).
- **Idempotent:** a second run changes nothing. A role that exists keeps its password; rotate one with
  `ALTER ROLE raseed_app WITH PASSWORD '…'` and then update the matching URL in section 3.
- **Timeout backstops (M13-a).** `provision-roles.sql` also sets, per role, `statement_timeout`
  (`raseed_app` 30s, `raseed_auth` 10s, `raseed_platform` 120s) and `idle_in_transaction_session_timeout = '60s'`
  (all three), so a re-run of it is the way to apply them. The app additionally sets a transaction-local
  `statement_timeout` equal to each transaction's own timeout, which overrides the role value. On an
  already-provisioned production database, run once as the Postgres superuser (no password needed, no lock_timeout):

  ```sql
  ALTER ROLE raseed_app SET statement_timeout = '30s';
  ALTER ROLE raseed_auth SET statement_timeout = '10s';
  ALTER ROLE raseed_platform SET statement_timeout = '120s';
  ALTER ROLE raseed_app SET idle_in_transaction_session_timeout = '60s';
  ALTER ROLE raseed_auth SET idle_in_transaction_session_timeout = '60s';
  ALTER ROLE raseed_platform SET idle_in_transaction_session_timeout = '60s';
  -- Optional: log statements slower than 500 ms (replace the name with the app database, `railway` on Railway).
  ALTER DATABASE railway SET log_min_duration_statement = '500ms';
  ```

  Role settings apply to NEW sessions: restart the api service (or wait for the pool to recycle) afterwards.
- **No hand grants:** the migrations grant table privileges. Do not grant `raseed_auth` or
  `raseed_platform` anything by hand; the m6 migration checks that `raseed_platform` holds nothing more
  than it grants.

## 3. The `api` service

Create a service from the same repository and set, under **Settings**:

| Setting | Value |
|---|---|
| Root directory | empty (the repository root: both Dockerfiles build from it) |
| Dockerfile path | `apps/api/Dockerfile` |
| Pre-deploy command | `npm run db:release` |
| Health check | `/health`, timeout 120 s; restart on failure, at most 5 times |
| Region | the same as Postgres (`ams`) |
| Public networking | none. The API is reached through the web service. |
| Private networking | service name `api`, so it is `api.railway.internal` |

**Config-as-code is retired.** Railway no longer accepts a config-as-code file: setting one answers
"Config as Code (railway.json / railway.toml) is deprecated". So set the values above directly, in the
dashboard or through the CLI's GraphQL access:

```bash
railway api 'mutation { serviceInstanceUpdate(serviceId: "<api id>", environmentId: "<env id>", input: {
  dockerfilePath: "apps/api/Dockerfile", preDeployCommand: ["npm run db:release"],
  healthcheckPath: "/health", healthcheckTimeout: 120, restartPolicyType: ON_FAILURE,
  restartPolicyMaxRetries: 5, multiRegionConfig: { ams: { numReplicas: 1 } } }) }'
```

`apps/api/railway.json` stays in the repository as the record of those values. Railway's replacement,
`.railway/railway.ts`, is not adopted yet.

**Draining window (M16, D-138): set `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30` on `api`.** On a redeploy Railway sends
the old container SIGTERM, then kills it once the draining window ends. The API's shutdown lets in-flight requests
finish, then closes the pools and Chromium within 25 s (`apps/api/src/app-shutdown.ts`). That only helps if the
window is longer than zero. Task 9 read Railway's docs as giving a default of 0 s. Without this variable a deploy
still cuts requests in flight, and the graceful shutdown does nothing in production. It is an owner action; a
config-as-code file cannot set it (see above).

The 25 s budget is a ceiling, not a promise. The steps run as `apps/api/src/app-shutdown.ts` orders them: the HTTP
drain first; then, in parallel, the PDF close (up to 20 s, `PDF_TIMEOUT_MS`) and the sign-in drain (3 s) followed by
the Prisma close; then the Sentry flush (2 s). The worst case is the HTTP drain + max(20 s, 3 s + the Prisma close) +
2 s, so a long HTTP drain plus a slow PDF close exceeds it. Such a shutdown hits the deadline and exits 1 with a log
line, by design (still before Railway's SIGKILL at 30 s).

The pre-deploy command `npm run db:release` is
`node dist/scripts/migrate-release.js && node dist/prisma/seed.js`: the migrations (`prisma migrate deploy` with
`MIGRATION_DATABASE_URL` pinned to a UTC session, D-119), then the plan rows (signup needs
them; the seed is an upsert and safe on every deploy). The schema's `directUrl =
env("MIGRATION_DATABASE_URL")` sends the migrations through `raseed_owner`, so no override is needed.

### Variables

Railway's reference syntax (`${{Postgres.PGHOST}}`) works in the URLs; the passwords are the ones from
section 2. `<host>` is `postgres.railway.internal:5432` and `<db>` is `${{Postgres.PGDATABASE}}`.

| Variable | Value | Where it comes from |
|---|---|---|
| `NODE_ENV` | `production` | Fixed. The image sets it too; production turns on the boot guard's extra refusals. |
| `PORT` | `3000` | Fixed; the web service's `API_UPSTREAM` uses it. |
| `TRUST_PROXY` | `3` | Measured on Railway (D-077): Railway's edge counts as two hops, plus Caddy. Re-check with section 5 step 4 on every new environment and after any CDN or proxy change. |
| `DATABASE_URL` | `postgresql://raseed_app:<APP>@<host>/<db>?schema=public&connection_limit=10` | Section 2. `connection_limit` is required in production: it is the ceiling on in-flight requests. |
| `MIGRATION_DATABASE_URL` | `postgresql://raseed_owner:<OWNER>@<host>/<db>?schema=public` | Section 2. Migrations and the seed only. |
| `AUTH_DATABASE_URL` | `postgresql://raseed_auth:<AUTH>@<host>/<db>?schema=public&connection_limit=10` | Section 2. Login lookup and signup, and (M14-i, D-111) the rate-limit store's write on every signed-in tenant request. **Release step for M14:** raise `connection_limit` from 5 to 10. A store failure fails closed (500), deliberately. |
| `PLATFORM_DATABASE_URL` | `postgresql://raseed_platform:<PLATFORM>@<host>/<db>?schema=public&connection_limit=5` | Section 2. Webhooks and the platform console (D-055). |
| `JWT_ACCESS_SECRET` | 32+ random characters | `openssl rand -base64 48`. Never a `dev-only…` value: production refuses it. |
| `JWT_REFRESH_SECRET` | 32+ random characters, different from the access secret | `openssl rand -base64 48` |
| `PLATFORM_JWT_SECRET` | 32+ random characters, different from both | `openssl rand -base64 48` (D-053) |
| `PLATFORM_MFA_KEY` | base64 of exactly 32 random bytes | `openssl rand -base64 32` (M10, D-088). Encrypts the platform admins' authenticator secrets. **Set it on the `api` service BEFORE releasing M10: in production the boot guard refuses a missing key, one that is not 32 bytes, or a development placeholder, and the deploy stops.** Keep a copy offline (`out/railway/platform-mfa-key.txt`): losing or rotating it means every admin is reset and re-enrols (`docs/runbooks/credential-rotation.md`). |
| `TENANT_MFA_KEY` | base64 of exactly 32 random bytes, different from `PLATFORM_MFA_KEY` | `openssl rand -base64 32` (M14, D-110). Encrypts tenant users' authenticator secrets (optional two-step sign-in). **Set it on the `api` service BEFORE releasing M14: in production the boot guard refuses a missing key, one that is not 32 bytes, a development placeholder, or the platform key, and the deploy stops.** Keep a copy offline (`out/railway/tenant-mfa-key.txt`). Rotation needs no reset: see `docs/runbooks/credential-rotation.md`. |
| `TENANT_MFA_KEY_PREVIOUS` | omit | Set only during a `TENANT_MFA_KEY` rotation (the old key), then remove (D-110). |
| `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL` | omit (900 s and 30 days) | Defaults. |
| `AUTH_LOGIN_RATE_LIMIT`, `AUTH_LOGIN_RATE_TTL`, `AUTH_SIGNUP_RATE_LIMIT`, `AUTH_SIGNUP_RATE_TTL`, `PUBLIC_RATE_LIMIT`, `PUBLIC_RATE_TTL` | omit (10/60 s, 5/900 s, 60/60 s) | Defaults (D-008, D-064). |
| `AUTH_ACCOUNT_FAIL_LIMIT`, `AUTH_ACCOUNT_FAIL_TTL` | omit (10 failures per 900 s) | Defaults. The per-account failed-login limit (M10-d). |
| `AUTH_VERIFY_RATE_LIMIT`, `AUTH_VERIFY_RATE_TTL` | omit (10 per 60 s) | Defaults. The per-IP limit on `POST /auth/verify-email`, the signup email's link (M11, D-090). Optional: nothing needs setting. |
| `USER_RATE_LIMIT`/`_TTL`, `SYNC_RATE_LIMIT`/`_TTL`, `IMPORT_RATE_LIMIT`/`_TTL`, `EXPORT_RATE_LIMIT`/`_TTL` | omit (600/60 s, 60/60 s, 20/600 s, 30/60 s) | Defaults. The per-user limits on signed-in tenant routes, `/sync/*` and import upload/commit, and the per-company limit on `.pdf`/`.xlsx` downloads (M14-i, D-111). Raise one if a heavy user hits 429 in normal work. |
| `ARGON2_MEMORY_KIB`, `ARGON2_TIME_COST` | omit (19456 KiB, 2 passes) | Defaults: OWASP's minimum, which is also the floor (lower is refused at boot). The API logs `argon2id m=… KiB t=… p=1: one hash took … ms` at boot; raise them if that time is far below what the box can afford. Older hashes upgrade at each user's next sign-in (M14-a, D-113). |
| `CORS_ORIGINS` | `https://<web domain>`, comma-separated if several | Section 4's domains, https only in production. Live: `https://raseedstock.com,https://www.raseedstock.com,https://web-production-b9b533dd.up.railway.app`. |
| `PUBLIC_WEB_URL` | `https://<web domain>` | Same. Card payments return to `<PUBLIC_WEB_URL>/settings/billing?ref=…`. |
| `MAIL_FROM` | for example `no-reply@<your domain>` | Your mail domain. |
| `PAYMENT_PROVIDER` | `paddle`, or unset for manual payments only | `fake` is refused in production, and so is `paystack` since it was removed (D-205). Never unset it to stop Paddle: `docs/runbooks/paddle-stop.md`. |
| `PADDLE_ENV`, `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_CLIENT_TOKEN`, `PADDLE_PRODUCT_IDS` | from Paddle's dashboard; required with `paddle` | `PADDLE_PAY_ORIGIN` = `https://pay.raseedstock.com` goes with them (D-203). Before the live keys: every sandbox subscription cancelled and the time it gave ended, because the rows do not say which account they came from (D-209). The whole switch: `docs/runbooks/paddle-go-live.md`. Set all of them before `PAYMENT_PROVIDER=paddle`. The API refuses to boot when the key or token is not of the environment `PADDLE_ENV` names. |
| `EMAIL_PROVIDER` | `resend`, or unset to send no email | `fake` is refused in production. Unset: forgot-password still answers 202 and sends nothing (R9); MANAGEMENT resets passwords instead. Unset also holds every price-change email and receipt unsent, so a scheduled price rise does not reach any company until email works again (FR-I2, D-125). |
| `RESEND_API_KEY` | `re_…` | Resend dashboard, API keys (a sending-only key is enough). Required with `resend`. |
| `RESEND_WEBHOOK_SECRET` | optional: `whsec_…` | M17c (D-161). The signing secret of the Resend webhook endpoint `https://<web domain>/api/webhooks/resend`. Unset: the route answers 404 and the terms-change emails keep only their send result, not their delivery status. Setup and the one-real-event check: `docs/runbooks/legal-publish.md`. |
| `EMAIL_FROM` | `Raseed <no-reply@<your domain>>` or `no-reply@<your domain>` | An address on a domain verified in Resend (see below). Required with `resend`. `MAIL_FROM` is older and sends nothing; keep it set. |
| `BREACHED_PASSWORD_CHECK` | optional: `hibp` or `off` | M10 gap 10 (Ruling M10-f). Refuses a chosen password found in a known breach (400 `PASSWORD_BREACHED`) through the Have I Been Pwned range API: only a 5-character hash prefix leaves the server. Fail-open with a 3 s timeout. Default `hibp` in production, `off` elsewhere. |
| `MIN_CLIENT_LEVEL` | optional: a whole number, default the current `CLIENT_LEVEL` | M13-e. The minimum web-client level, sent on every response as `X-Raseed-Min-Client`. A web client below it asks the user to reload; no request is refused. Bump `CLIENT_LEVEL` (`packages/shared/src/client-level.ts`) only with a breaking API change, and raise this only after that web release is live. |
| `LOG_LEVEL` | optional: `fatal`, `error`, `warn`, `info` (default), `debug`, `trace`, `silent` | M9 (D-078). Logs are JSON, one object per line. |
| `SENTRY_DSN` | optional: an EU DSN (`https://…@….ingest.de.sentry.io/…`) | M9 (D-079). Unset means error tracking is off; a malformed value or a non-EU host is refused at boot. Sentry project `raseed-api`. |
| `SENTRY_ENVIRONMENT` | optional, default `NODE_ENV` | M9. |
| `RAILWAY_GIT_COMMIT_SHA` | set by Railway; do not set it | M9. The Sentry release (default `dev` when absent). |
| `BETTERSTACK_LOGS_URL` | optional: `https://<ingesting host>` of the Better Stack source | M20 (D-188). Set together with the token, or neither: one alone refuses to boot. https only; no query string. See "Logs to Better Stack" below. |
| `BETTERSTACK_LOGS_TOKEN` | optional: the source token | M20 (D-188). A secret (`docs/runbooks/credential-rotation.md`). |

`config/env.ts` checks all of them at boot and lists every problem at once; the deploy's log shows the
list and the health check fails, so a misconfigured release never takes traffic.

**Logs to Better Stack (M20, D-188; owner step).** The API sends a copy of every log line to Better Stack Logs when
both variables are set; until then it writes to stdout only, as before. **State (2026-12-18): steps 1 to 3 are done.**
The source `raseed-api` exists (region `us_west`; `europe` was refused, see D-188; 3 days' retention) and both variables
are set on `api` with `--skip-deploys`, so nothing ships until the M14 to M20 release deploys; after it, only step 4
remains (the owner accepted Better Stack's DPA in the account on 2026-12-18). The steps stay for a re-creation:
1. In Better Stack, create a logs source named `raseed-api` with platform `http` (the first one was created through the
   Telemetry API with platform `http`). The data region is chosen here and cannot change later (the account offered only
   `us_west`). Record the region and the plan's log retention in
   `docs/INFRASTRUCTURE.md` §2 and `docs/privacy/subprocessors.md`.
2. Copy the source's ingesting host and its source token from the source's page.
3. On the `api` service set `BETTERSTACK_LOGS_URL` to `https://<ingesting host>` and `BETTERSTACK_LOGS_TOKEN` to the
   token, in one change, and deploy (`railway variables --set ... --skip-deploys` sets them without a restart).
4. Within a minute the boot line (`Raseed API listening on :3000 (production)`) and the next request lines appear in
   the source's live tail. If they do not, read the `api` deploy log for `log shipping failing`
   (`docs/runbooks/monitoring.md` "Logs"). Then tick checklist 16, "Logs retained and searchable".
Only `api` ships; `backup` and `synthetic` stay on Railway's log view.

**Email through Resend (M8 Task 11).** Before setting `EMAIL_PROVIDER=resend`, add your domain in the
Resend dashboard (Domains) and create the DNS records it lists at your DNS host: the SPF record (TXT, on
the sending subdomain Resend names) and the DKIM record (TXT, `resend._domainkey`), plus the MX record
Resend asks for on that subdomain. Wait until Resend shows the domain as verified; until then it refuses
to send from it and every reset email fails (logged at error level, the user still sees "check your
email"). A DMARC record (`_dmarc`, TXT, for example `v=DMARC1; p=none;`) is recommended so mail providers
trust the domain. Reset links are built on `PUBLIC_WEB_URL` (`<PUBLIC_WEB_URL>/reset-password?token=…`),
valid 30 minutes and single use.

How the live setup was done (2026-12-10), with the Resend CLI signed in through `npx resend-cli@latest login --web`:
- **Domain:** a sending subdomain, `mail.raseedstock.com`, in region `eu-west-1`:
  `resend domains create --name mail.raseedstock.com --region eu-west-1`.
- **DNS records:**
  - `resend._domainkey.mail` TXT (DKIM);
  - `send.mail` MX `10 feedback-smtp.eu-west-1.amazonses.com`;
  - `send.mail` TXT `v=spf1 include:amazonses.com ~all`;
  - `rsend.mail` CNAME `send.forge.rmta.net`.
- **The root domain's records stay strict:** `v=spf1 -all`, a null MX (until 2026-12-12; see below), and `_dmarc` `p=reject`.
  DKIM on the subdomain aligns with the `From` address, so Resend's mail passes DMARC, and nobody can
  send as `@raseedstock.com`.
- **The API key** is a `sending_access` key scoped to that domain, piped straight into the variable
  without printing it:
  `resend api-keys create … --json | … | railway variable set RESEND_API_KEY --stdin --service api`.
- **Sender:** `EMAIL_FROM=Raseed <no-reply@mail.raseedstock.com>`.

**Changed 2026-12-12: the sender is now the root domain.** `raseedstock.com` (Resend domain id
`d082c902-…`, `eu-west-1`) was added and verified through the Resend API, with records `resend._domainkey` TXT (DKIM),
`send` MX `10 feedback-smtp.eu-west-1.amazonses.com`, `send` TXT `v=spf1 include:amazonses.com ~all`, and `rsend` CNAME
`send.forge.rmta.net`. The root's own `v=spf1 -all` and `_dmarc p=reject` stay: Resend's mail passes DMARC on
DKIM `d=raseedstock.com`, and on SPF through `send.raseedstock.com` (relaxed alignment).
- `EMAIL_FROM=Raseed <no-reply@raseedstock.com>`; `RESEND_API_KEY` is a new `sending_access` key scoped to
  `raseedstock.com`, piped in with `--stdin`. The `mail.raseedstock.com` domain, its four DNS records and its old key
  (`raseed-api-railway`) were deleted on 2026-12-12, after a test from the new sender arrived.
- The root domain's MX points at ImprovMX (`mx1`/`mx2.improvmx.com`), which forwards `security@` and `info@` to the
  owner. The owner replies as those addresses from Gmail ("Send mail as") through `smtp.resend.com:465`, user `resend`,
  with a separate `sending_access` key scoped to `raseedstock.com`, which is not the app's key.
- **Hostinger DNS gotcha:** adding real MX records deletes Hostinger's placeholder `v=spf1 -all` and `_dmarc` records.
  Use the add-one-record operation, never a whole-name overwrite, and re-list the zone after any mail change.

## 4. The `web` service

Create a second service from the same repository:

| Setting | Value |
|---|---|
| Root directory | empty (the repository root) |
| Dockerfile path | `apps/web/Dockerfile` (set directly, as for the api; `apps/web/railway.json` records it) |
| Health check | `/`, timeout 60 s; restart on failure, at most 5 times |
| Region | the same as the api (`ams`) |
| Public networking | generate a Railway domain (`railway domain --service web --port 8080`), and add your custom domain. This is `<web domain>`. |

**Custom domain.** `railway domain raseedstock.com --service web --port 8080` prints the records to
create; do the same for `www`. Each name needs two records at the DNS host: one routing it to its own
`….up.railway.app` target, and one TXT that proves ownership.

| Name | Type | Value |
|---|---|---|
| `@` | ALIAS (or CNAME with flattening) | `<target>.up.railway.app` |
| `www` | CNAME | `<target>.up.railway.app` |
| `_railway-verify` | TXT | `railway-verify=…` |
| `_railway-verify.www` | TXT | `railway-verify=…` |

**The `www` domain must stay attached to the `web` service** (M19, D-177). The web Caddyfile answers
`www.raseedstock.com` with a 301 to `https://raseedstock.com` (path and query kept), so a search engine sees one
origin. If `www` is detached from the service, the name still resolves (the CNAME stays), but it stops redirecting:
Railway's edge answers it with an error page instead of the 301. No DNS change was needed: `www` already
resolves to Railway through the CNAME above. (Implementer check: the table above lists it; the live DNS was not
queried from here, so confirm `www` still resolves after the release.) The Railway-issued domain
(`web-production-….up.railway.app`) stays reachable, but every response on it carries `X-Robots-Tag: noindex`.

Hostinger supports ALIAS at the root, so no move to Cloudflare was needed. Remove the parking `A` record
first. Railway issues the HTTPS certificates itself once the records resolve, which took minutes.

| Variable | Value | Where it comes from |
|---|---|---|
| `PORT` | `8080` | Fixed (Railway routes the public domain to it). |
| `API_UPSTREAM` | `api.railway.internal:3000` | The api service's private name and `PORT`. |
| `PAY_HOST` | `pay.raseedstock.com` | M31 (D-203). Create the `pay` service below first. `web` then sends `/pay` to that host. Set together with the API's `PADDLE_PAY_ORIGIN`. |
| `VITE_SENTRY_DSN` | optional: an EU DSN for project `raseed-web` | M9 (D-079). Baked into the bundle at build time and passed as a Docker `ARG`. Empty means the build contains no Sentry code; a non-EU host fails the build. |
| `VITE_SENTRY_ENVIRONMENT` | optional | M9. Build argument. |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | optional, as a set | M9. Source-map upload at build time only. With the token set the build also needs `RAILWAY_GIT_COMMIT_SHA` (Railway sets it) or it fails. The token stays in the build stage's layers, not in the runtime image (D-079). |
| `VITE_SUPPORT_EMAIL` | optional: the customer-facing support address, e.g. `support@raseedstock.com` | M18 (D-167). Shown in the in-app Help & support dialog and used for its "Send by email" links. A build argument, baked into the bundle, so it is public. Unset or malformed means `info@raseedstock.com`. |
| `VITE_SUPPORT_WHATSAPP` | optional: the support WhatsApp number as E.164 digits, e.g. `254700000000` (a leading `+` is allowed) | M18 (D-167). A build argument, baked into the bundle. Unset or malformed means the built-in number, +254 795 029 950 (M27, D-198). The dialog links to `https://wa.me/<digits>` with no prefilled text (D-147). Use a WhatsApp Business number, not a personal one. |
| `VITE_STATUS_URL` | optional: the public status page, e.g. `https://raseed.betteruptime.com` | M19 (D-179). A build argument, baked into the bundle. Only a plain `https://` URL (no query, fragment or credentials) is accepted; unset or malformed hides the landing footer's "System status" link. |

Changing either support variable needs a new web build (Railway rebuilds on a variable change). Phones see the new
value after the PWA update prompt.

The Content-Security-Policy is sent by Caddy on every document response (D-081); it allows
`https://*.ingest.de.sentry.io` only. After the first release that carries it, check in a browser with
the console open: sign in, switch to Arabic, export a PDF and an Excel file, and a test-mode Paddle checkout.

### The `pay` service (the checkout page's own host, M31)

Railway's Hobby plan allows two custom domains per service and `web` uses both, so the checkout page has a service of
its own, created on 2026-12-23. It runs the `web` image from the same repository and the `release` branch:

| Variable | Value |
|---|---|
| `RAILWAY_DOCKERFILE_PATH` | `apps/web/Dockerfile` |
| `PORT` | `8080` |
| `API_UPSTREAM` | `api.railway.internal:3000` |
| `PAY_HOST` | `pay.raseedstock.com` |

Custom domain: `railway domain pay.raseedstock.com --service pay --port 8080` prints the CNAME (and the ownership TXT) for
the DNS zone. No watch patterns were set when it was created, so expect it to rebuild on every push to `release`, a
docs-only one included. It has no health check either; if you add one, use `/pay`.
Check after a deploy: `https://pay.raseedstock.com/` (its front page, which Paddle's reviewers open, D-207) and `/pay` are
200, and `/items` and `/api/me` there are 404.

In Paddle, the default payment link is `https://pay.raseedstock.com/pay` and the webhook goes to
`https://raseedstock.com/api/billing/webhooks/paddle`. The live account needs `pay.raseedstock.com` approved as a checkout
domain; the test account does not.

### Cron services (backup and synthetic check)

Two more services in the same project run the ops image (`docker/ops/Dockerfile`): the 6-hourly encrypted
offsite backup and the 15-minute synthetic login check. Their settings, variables, the one-time
`raseed_backup` role and the Better Stack heartbeats are in `docs/runbooks/monitoring.md`. They are
created only with the owner's go and are not needed for the app to run.

**Backup objects and the database alerts (M16-l; connections M24, D-195).** Each run writes
`daily/YYYY-MM-DDTHH.dump.age` (the UTC date and hour), so all four runs a day are kept; the bucket's `daily/` lifecycle
rule (35 days) still applies. Optional variables on the `backup` service turn on the database-size alert and the
connections alert. Each needs `DB_SIZE_HEARTBEAT_URL`; both report on that one heartbeat with one ping a run, and
neither touches the backup's own heartbeat or result:

| Variable | Service | Value |
|---|---|---|
| `DB_SIZE_ALERT_MB` | `backup` | a whole number of MB, about 80% of the Postgres volume |
| `DB_CONN_ALERT_PCT` | `backup` | a whole number from 1 to 100; suggested `80`. Fails the heartbeat when sessions on the server pass that percentage of `max_connections` minus the reserved slots. Unset: no connections check. Needs no new privilege for `raseed_backup` |
| `DB_SIZE_HEARTBEAT_URL` | `backup` | a SEPARATE Better Stack heartbeat (`db-size`, period 6 h, grace 1 h); `/fail` when the database is over the limit, connections are over their percentage, or a check could not run |
| `BACKUP_HOUR` | leave unset | tests only, like `BACKUP_DATE`: the hour in the object name |

Response to an alert: `docs/runbooks/monitoring.md` ("Database size").

**Scheduled jobs (M15, C17, D-122).** After each successful backup, the `backup` service also calls the API's
`POST /jobs/<job>` over the private network (`http://api.railway.internal:3000`, no `/api` prefix; the web
service's Caddy answers 404 to `/api/jobs/*`, so the route is never reachable from the public domain). It runs
`billing-sweep` every run, then `terms-notice` every run (M17), then `paddle-reconcile` on the 00 UTC run (the hour the backup started), then
`ledger-reconcile` every run, then `metrics-rollup` on the 00 UTC run (M18, D-170). Set the same
random `JOBS_TOKEN` (`openssl rand -hex 32`) on the `api` service and on the `backup` service, `JOBS_URL` on the
`backup` service, and `JOBS_SKIP_COMPANY_IDS` (the synthetic tenant's company id) on the `api` service. The jobs'
result goes to their own heartbeat (`RECONCILE_HEARTBEAT_URL`) and never fails the backup's; until `JOBS_TOKEN`
is set the route answers 404 and the reconcile heartbeat reports `/fail`. Variables and the alert response are in
`docs/runbooks/monitoring.md` ("Scheduled jobs").

**A job call cut by a deploy is safe (M16, D-138).**
- Each company runs in its own transaction (`apps/api/src/jobs/jobs.controller.ts`, `JobsController`). A company cut
  mid-run rolls back as a whole, and the companies before it stay committed.
- Billing notices are reserved under the unique key (company, kind, key) before they are sent
  (`BillingNoticesService.reserve`, `ON CONFLICT DO NOTHING`), so a rerun never sends a second copy.
  - The emails go out after the company's commit. If the deploy cuts the call between the commit and the send, a
    price notice or a receipt is sent by a later sweep (`EXEMPT_KINDS`).
  - A capped reminder cut that way is not retried; that one reminder is lost. The capped kinds are trial ending,
    renewal due, grace day and read-only (`CAPPED_KINDS`).
- A call that fails `/fail`s the reconcile heartbeat. The next cron run, 6 hours later, calls `billing-sweep` and
  `ledger-reconcile` again; `paddle-reconcile` runs on the next 00 UTC run, and its 48-hour window covers the gap.

The image is Caddy running as a non-root user with `apps/web/Caddyfile`: the PWA from `/srv`, `/api/*`
to `API_UPSTREAM` with the prefix stripped, `no-cache` on `index.html`, `sw.js`, `registerSW.js` and
`manifest.webmanifest` (so a new release is picked up), and a year's `immutable` on `/assets/*`
(hashed file names).

## 5. First deploy

1. Deploy `api`. The pre-deploy command migrates and seeds; then `/health` must answer before the
   deploy is marked live. If the pre-deploy fails, the old version keeps serving.
2. Deploy `web`.
3. Check, from anywhere:
   ```bash
   curl -s https://<web domain>/api/health            # {"status":"ok","db":"up"}
   curl -sI https://<web domain>/ | grep -i cache-control   # no-cache
   ```
4. **Check the client IP that reaches the audit log (`TRUST_PROXY`).** `TRUST_PROXY=3` is what this
   check found on Railway on 2026-12-10 (D-077). At 2, each request recorded a different `152.233.x.x`
   address, which is Railway's edge. The local smoke test cannot check this, so check it once on every
   new environment. From a workstation, as a MANAGEMENT user of any company (on production, the first
   real owner), send a forged header with each call:
   ```bash
   WEB=https://<web domain>
   curl -s https://api.ipify.org; echo        # this workstation's public IP: the value to expect
   TOKEN=$(curl -s -X POST "$WEB/api/auth/login" -H 'content-type: application/json' \
     -H 'X-Forwarded-For: 198.51.100.9' \
     --data '{"identifier":"<email>","password":"<password>","deviceId":"deploy-check"}' \
     | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).accessToken')
   curl -s -X PATCH "$WEB/api/me/locale" -H "authorization: Bearer $TOKEN" \
     -H 'content-type: application/json' -H 'X-Forwarded-For: 198.51.100.9' --data '{"locale":"en"}'
   curl -s "$WEB/api/audit-logs?entity=User&limit=5" -H "authorization: Bearer $TOKEN" \
     | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).rows.map(r => r.action + " " + r.ip).join("\n")'
   ```
   The `USER_LOCALE_CHANGED` and `USER_LOGGED_IN` rows must show the **workstation's public IP**.
   This login ends that user's session on other devices, so sign in again in the browser afterwards.
   - **`198.51.100.9`:** the API trusts one hop too many, so any client can choose its recorded
     address and its rate-limit bucket. Lower `TRUST_PROXY` by one and redeploy the api.
   - **A Railway or private address** (`10.x`, `100.64.x`, `fd…`, or an address that is the same for
     every client): the API trusts too few hops, so every client shares one rate-limit bucket. Raise
     `TRUST_PROXY` by one and redeploy.
   - **Repeat the check after any change**, including adding a CDN or another proxy. Record the value
     that worked in the environment's notes.
5. On a new non-production environment, sign up a throwaway company in the browser to prove the flow end to
   end. There is no delete route for a company (only the operator's `tenant:delete`), so do NOT do this on
   production; there, the first company is the real one (section 8, or the customer's own signup).

## 6. The first platform admin

The image carries the command, compiled, so it runs without tsx or dotenv. In the api service,
open a shell in the running container (the Railway CLI's `railway ssh`, with the project linked and
the `api` service selected), where every variable above is already set:

```bash
PLATFORM_ADMIN_PASSWORD='<a strong password>' node dist/scripts/create-platform-admin.js --email ops@example.com --name "Ops"
```

The password comes from the environment, never the command line. A second run with the same email is
refused. The admin signs in at `https://<web domain>/platform`.

Since M10 the admin's first sign-in is forced through authenticator enrolment (D-088): scan the QR code,
type the first code, and store the 10 recovery codes offline. **Enrol right after the release**, because until
an admin enrols, whoever knows the password could enrol first. `PLATFORM_MFA_KEY` (section 3) must be set. A
lost device is recovered with a recovery code, or with `node dist/scripts/reset-platform-mfa.js --email …` in
the same `railway ssh` shell (`docs/runbooks/platform-mfa.md`). The creation command refuses a password found
in a known breach when `BREACHED_PASSWORD_CHECK` is `hibp`.

`railway ssh` needs two things set up once per workstation:
- **A registered SSH key:**
  `ssh-keygen -t ed25519`, then `railway ssh keys add --key "<path to id_ed25519.pub>" --name <name>`.
  On Windows, give the full Windows path.
- **Railway's host key in `known_hosts`:** `ssh-keyscan ssh.railway.com >> ~/.ssh/known_hosts`.
  Without it, the command fails with "Host key verification failed".

It also runs non-interactively: `railway ssh --service api -- sh -c "PLATFORM_ADMIN_PASSWORD='…' node dist/scripts/create-platform-admin.js --email … --name …"`.

## 7. The Paddle webhook

In Paddle (Developer tools, Notifications), the destination is:

```
https://<web domain>/api/billing/webhooks/paddle
```

The API has no public domain of its own, so the webhook comes in through the web service like every
other call. It is verified with the `Paddle-Signature` header and `PADDLE_WEBHOOK_SECRET`; a bad signature is 401 and
records nothing. The test and the live account have a destination and a secret each.

## 8. Loading the pilot into a deployment

Written when the pilot was loaded into the local client-review stack ("staging", retired 2026-12-10). The same
commands load a deployment; on production, the company created is real and stays.

`pilot:migrate` reads the customer's original workbooks from `out/pilot-original/` (its default `--source`), kept
locally and git-ignored: they are never in an image, the build context or the repository (D-163). So run both halves
from a workstation that holds them, and point the load at the deployment's web origin:

```bash
pnpm --filter @raseed/api pilot:migrate          # writes out/pilot/ and the data quality report

export PILOT_OWNER_EMAIL=… PILOT_OWNER_PASSWORD=… PILOT_SM_EMAIL=…
pnpm --filter @raseed/api pilot:load --url https://<web domain>/api --company "<company name>"
```

- **The originals are not in the repository** (D-163, 2026-12-17). `docs/source/` is no longer tracked and the
  history was rewritten on 2026-12-17 to remove it; the customer's workbooks are in the git-ignored `out/pilot-original/` on the
  workstation that holds them, with any client-confirmed mapping files in `out/pilot-original/mappings/` (the
  `--mappings` default). The tests use the synthetic fixture (`apps/api/test/fixtures/pilot-synthetic/generate.ts`),
  never the originals. To try the commands without the originals, write the fixture with
  `pnpm --filter @raseed/api exec tsx test/fixtures/pilot-synthetic/generate.ts out/pilot-synthetic` and pass
  `--source out/pilot-synthetic`.
- **Review first:** read `out/pilot/data-quality-report.xlsx` before loading; the migration reports
  changes, it does not silently fix them.
- **Credentials:** the stores manager's temporary password is written to
  `out/pilot/stores-manager-credentials.txt`, never printed. Hand it over and delete the file.
- **Idempotency:** a second load with the same owner email is refused (`PILOT_COMPANY_EXISTS`).
- **The platform admin and MFA (M10):** against this deployment, leave `PILOT_PLATFORM_ENROL` unset. The loader
  then never enrols anyone: an admin who has not enrolled stops it with `PILOT_PLATFORM_MFA_ENROLL_REQUIRED`,
  and one who has with `PILOT_PLATFORM_MFA_ENROLLED`, both before anything is written. Load without
  `PILOT_PLATFORM_*` instead, then sign in to the console (enrolling first if you have not) and record the
  activation payments there. `PILOT_PLATFORM_ENROL=1` lets the loader enrol a fresh admin itself and discard the
  secret and recovery codes; it is only for the throwaway admins of the staging scripts, because a real admin
  enrolled that way is locked out until `reset-platform-mfa.js` runs (`docs/runbooks/platform-mfa.md`). Never use it
  against production.
- **A failed load leaves its company.** Signup is the first write, so if a later step fails the company and
  owner remain, and there is no delete route. Fix the cause and rerun with a new `PILOT_OWNER_EMAIL` and a
  new `--company` name (and a new `PILOT_SM_EMAIL` if the stores manager was already created). The stray
  company is harmless on a throwaway environment; on production it stays until the operator removes it
  (`docs/runbooks/tenant-deletion.md`).
- **Rate limit:** the signup limit is 5 per 15 minutes per address. A failed load followed by
  retries from the same workstation can hit it; wait out the window.

### Moving an existing environment's data in

That is how the local client-review stack's data reached Railway on 2026-12-10. Do it after the first
api deploy, so the migrations and the plan seed have run. Then copy the data only, without the
`plans` rows, which the seed owns with the current prices and limits, and without Prisma's migration
history:

```bash
docker exec raseed-staging-postgres-1 pg_dump -U postgres -d raseed --data-only --disable-triggers \
  --no-owner --no-privileges --exclude-table-data=public.plans \
  --exclude-table-data=public._prisma_migrations -f /tmp/data.sql
# restore as `postgres` through a temporary TCP proxy, in one transaction
psql "<superuser URL>" -v ON_ERROR_STOP=1 --single-transaction -f data.sql
```

- **Superuser only.** `--disable-triggers` needs the superuser, which also bypasses FORCE RLS. That is
  why this is the one restore that runs as `postgres`.
- **An older source schema works.** Each `COPY` names its columns, so columns that only exist in the
  newer schema take their defaults.
- **Afterwards:** compare row counts with the source, and delete the TCP proxy.

## 9. Rolling back

- **Code:** in the service's **Deployments**, redeploy the previous successful deployment (its image is
  kept). Roll `web` and `api` back together if a release changed the API contract.
- **Database:** migrations are forward-only. A rollback of the code does not undo a migration, so a
  release whose migration must be reversed is a restore: take the on-demand `pg_dump` before every
  migration deploy, and restore per `docs/OPERATIONS.md`. Before redeploying an older API over a
  newer schema, read the release's migrations: not every migration is additive (some drop or
  rename columns and constraints), and an older API may not run against a schema it predates.
- **A failed pre-deploy:** nothing went live. If Prisma recorded a failed migration, fix the cause, then
  `node_modules/.bin/prisma migrate resolve --rolled-back <migration>` in an api shell, and redeploy.

## 10. Before deploying a change to the images: the local smoke test

```bash
bash scripts/staging-smoke.sh
```

It builds both images, runs them with `docker-compose.staging.yml` (project `raseed-staging-smoke`, web
on `localhost:8080`, its own volume; it never touches the dev database or the persistent client-review
stack, project `raseed-staging`, `docs/OPERATIONS.md` section 9, which must be stopped first because
both publish port 8080), provisions the roles with
generated passwords, runs `npm run db:release` in a one-off API container, starts the services, and
checks through the web origin: the app shell and its cache headers, `/api/health`, a JSON 404 under
`/api`, a hashed asset's `immutable`, the compiled `create-platform-admin` and `load-pilot`, a full
`pilot:migrate` + `pilot:load` through `http://localhost:8080/api`, that an audit row records the
client address the edge sent (`X-Forwarded-For` through Caddy with `TRUST_PROXY=2`), and an Arabic
item-card PDF from the image's Chromium. It removes its containers and volume on exit
(`STAGING_KEEP=1` leaves them up).

## 11. Changing variables later

- **Dashboard edits are staged.** A variable added or changed in the dashboard does nothing until you
  press **Deploy** on the "N changes" bar at the top of the project canvas. On 2026-12-10 a payment
  key sat staged and unseen by the API. Check what is waiting with
  `railway api '{ environmentStagedChanges(environmentId: "<env id>") { status patch } }'` (values come
  back masked), and apply it with
  `railway api 'mutation { environmentPatchCommitStaged(environmentId: "<env id>", commitMessage: "…") }'`.
- **The CLI applies at once.** `railway variable set …` redeploys the service unless given
  `--skip-deploys`. For a secret, pipe it with `--stdin`, so it never appears in a command line or the
  shell history.
- **Add a variable to the service, not as a shared variable.** A shared variable reaches a service only
  when that service references it.
- **Spending limits:** the workspace has an alert at $15 a month and a hard stop at $30
  (`railway usage limit set --target workspace --soft 15 --hard 30`). The hard stop takes every service
  down, so raise it before it bites.
