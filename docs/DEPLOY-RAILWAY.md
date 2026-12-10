# Deploying Raseed on Railway

The runbook for a Raseed deployment on Railway (M7): one project with three services, Postgres, `api`
and `web`. The same steps make a staging environment and the production one. Do them in order.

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
- **Two proxies sit in front of the API**, Railway's edge and the web service's Caddy, so the API runs
  with `TRUST_PROXY=2` (D-007). Caddy trusts every peer for `X-Forwarded-For` (the web service is only
  reachable through the edge), keeps the edge's header and appends the edge's address. The API takes the
  address the edge recorded. Get this wrong and every audit row and every login rate-limit bucket
  carries a proxy's address instead of the client's.
- **No secret is in the repo or an image.** Every value below is set in Railway's variables.

## 1. Create the project and Postgres

1. In Railway, create a new project from the GitHub repository (`master` for production, the release
   branch for staging). Remove any service Railway auto-creates from the repo root; sections 3 and 4
   create the two services explicitly.
2. Add a **PostgreSQL** service (Postgres 16). Turn on its volume backups (see `docs/OPERATIONS.md`).
3. From the Postgres service's **Variables**, note `PGHOST`, `PGPORT`, `PGDATABASE` and the superuser
   `postgres` password. The private host is `postgres.railway.internal` (port 5432); the public TCP
   proxy (`DATABASE_PUBLIC_URL`) is only for the one-off commands below.

## 2. Provision the database roles (once, as `postgres`)

The app never connects as `postgres`. It uses four roles, created by `docker/provision-roles.sql`
(the production version of `docker/init-db.sql`'s role section, for one database).

Generate one password per role, URL-safe (hex), and keep them in your password manager:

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

- **Idempotent:** a second run changes nothing. A role that exists keeps its password; rotate one with
  `ALTER ROLE raseed_app WITH PASSWORD '…'` and then update the matching URL in section 3.
- **No hand grants:** the migrations grant table privileges. Do not grant `raseed_auth` or
  `raseed_platform` anything by hand; the m6 migration checks that `raseed_platform` holds nothing more
  than it grants.

## 3. The `api` service

Create a service from the same repository and set, under **Settings**:

| Setting | Value |
|---|---|
| Root directory | empty (the repository root: both Dockerfiles build from it) |
| Config-as-code file | `/apps/api/railway.json` |
| Public networking | none. The API is reached through the web service. |
| Private networking | service name `api`, so it is `api.railway.internal` |

`apps/api/railway.json` selects the Dockerfile builder with `apps/api/Dockerfile`, health check
`/health`, and the pre-deploy command `npm run db:release`, which is
`prisma migrate deploy && node dist/prisma/seed.js`: the migrations, then the plan rows (signup needs
them; the seed is an upsert and safe on every deploy). The schema's `directUrl =
env("MIGRATION_DATABASE_URL")` sends the migrations through `raseed_owner`, so no override is needed.

### Variables

Railway's reference syntax (`${{Postgres.PGHOST}}`) works in the URLs; the passwords are the ones from
section 2. `<host>` is `postgres.railway.internal:5432` and `<db>` is `${{Postgres.PGDATABASE}}`.

| Variable | Value | Where it comes from |
|---|---|---|
| `NODE_ENV` | `production` | Fixed. The image sets it too; production turns on the boot guard's extra refusals. |
| `PORT` | `3000` | Fixed; the web service's `API_UPSTREAM` uses it. |
| `TRUST_PROXY` | `2` | Fixed: Railway's edge + Caddy. Re-count if a CDN is ever put in front (D-007). |
| `DATABASE_URL` | `postgresql://raseed_app:<APP>@<host>/<db>?schema=public&connection_limit=10` | Section 2. `connection_limit` is required in production: it is the ceiling on in-flight requests. |
| `MIGRATION_DATABASE_URL` | `postgresql://raseed_owner:<OWNER>@<host>/<db>?schema=public` | Section 2. Migrations and the seed only. |
| `AUTH_DATABASE_URL` | `postgresql://raseed_auth:<AUTH>@<host>/<db>?schema=public&connection_limit=5` | Section 2. Login lookup and signup. |
| `PLATFORM_DATABASE_URL` | `postgresql://raseed_platform:<PLATFORM>@<host>/<db>?schema=public&connection_limit=5` | Section 2. Webhooks and the platform console (D-055). |
| `JWT_ACCESS_SECRET` | 32+ random characters | `openssl rand -base64 48`. Never a `dev-only…` value: production refuses it. |
| `JWT_REFRESH_SECRET` | 32+ random characters, different from the access secret | `openssl rand -base64 48` |
| `PLATFORM_JWT_SECRET` | 32+ random characters, different from both | `openssl rand -base64 48` (D-053) |
| `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL` | omit (900 s and 30 days) | Defaults. |
| `AUTH_LOGIN_RATE_LIMIT`, `AUTH_LOGIN_RATE_TTL`, `AUTH_SIGNUP_RATE_LIMIT`, `AUTH_SIGNUP_RATE_TTL`, `PUBLIC_RATE_LIMIT`, `PUBLIC_RATE_TTL` | omit (10/60 s, 5/900 s, 60/60 s) | Defaults (D-008, D-064). |
| `CORS_ORIGINS` | `https://<web domain>` | Section 4's public domain. https only in production. |
| `PUBLIC_WEB_URL` | `https://<web domain>` | Same. Card payments return to `<PUBLIC_WEB_URL>/settings/billing?ref=…`. |
| `MAIL_FROM` | for example `no-reply@<your domain>` | Your mail domain. |
| `PAYMENT_PROVIDER` | `paystack`, or unset for manual payments only | `fake` is refused in production. |
| `PAYSTACK_SECRET_KEY` | `sk_live_…` (`sk_test_…` on staging) | Paystack dashboard, API keys. Required with `paystack`. |
| `EMAIL_PROVIDER` | `resend`, or unset to send no email | `fake` is refused in production. Unset: forgot-password still answers 202 and sends nothing (R9); MANAGEMENT resets passwords instead. |
| `RESEND_API_KEY` | `re_…` | Resend dashboard, API keys (a sending-only key is enough). Required with `resend`. |
| `EMAIL_FROM` | `Raseed <no-reply@<your domain>>` or `no-reply@<your domain>` | An address on a domain verified in Resend (see below). Required with `resend`. `MAIL_FROM` is older and sends nothing; keep it set. |

`config/env.ts` checks all of them at boot and lists every problem at once; the deploy's log shows the
list and the health check fails, so a misconfigured release never takes traffic.

**Email through Resend (M8 Task 11).** Before setting `EMAIL_PROVIDER=resend`, add your domain in the
Resend dashboard (Domains) and create the DNS records it lists at your DNS host: the SPF record (TXT, on
the sending subdomain Resend names) and the DKIM record (TXT, `resend._domainkey`), plus the MX record
Resend asks for on that subdomain. Wait until Resend shows the domain as verified; until then it refuses
to send from it and every reset email fails (logged at error level, the user still sees "check your
email"). A DMARC record (`_dmarc`, TXT, for example `v=DMARC1; p=none;`) is recommended so mail providers
trust the domain. Reset links are built on `PUBLIC_WEB_URL` (`<PUBLIC_WEB_URL>/reset-password?token=…`),
valid 30 minutes and single use.

## 4. The `web` service

Create a second service from the same repository:

| Setting | Value |
|---|---|
| Root directory | empty (the repository root) |
| Config-as-code file | `/apps/web/railway.json` |
| Public networking | generate a Railway domain, or add your custom domain. This is `<web domain>`. |

| Variable | Value | Where it comes from |
|---|---|---|
| `PORT` | `8080` | Fixed (Railway routes the public domain to it). |
| `API_UPSTREAM` | `api.railway.internal:3000` | The api service's private name and `PORT`. |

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
4. **Check the client IP that reaches the audit log (`TRUST_PROXY`).** `TRUST_PROXY=2` assumes
   Railway's edge is exactly one hop in front of Caddy and that it appends the client's address to
   `X-Forwarded-For`. The local smoke test cannot check that, so check it once on every new
   environment. From a workstation, as a MANAGEMENT user of any company (on production, the first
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
5. On staging, sign up a throwaway company in the browser to prove the flow end to end. There is no
   delete route for a company, so do NOT do this on production; there, the first company is the
   real one (section 8, or the customer's own signup).

## 6. The first platform admin

The image carries the command, compiled, so it runs without tsx or dotenv. In the api service,
open a shell in the running container (the Railway CLI's `railway ssh`, with the project linked and
the `api` service selected), where every variable above is already set:

```bash
PLATFORM_ADMIN_PASSWORD='<a strong password>' node dist/scripts/create-platform-admin.js --email ops@example.com --name "Ops"
```

The password comes from the environment, never the command line. A second run with the same email is
refused. The admin signs in at `https://<web domain>/platform`.

## 7. The Paystack webhook

In the Paystack dashboard (where the API keys are), set the webhook URL to:

```
https://<web domain>/api/billing/webhooks/paystack
```

The API has no public domain of its own, so the webhook comes in through the web service like every
other call. It is verified with `x-paystack-signature`; a bad signature is 401 and records nothing.

## 8. Loading the pilot into staging

`pilot:migrate` reads the customer's workbooks in `docs/source/`, which are never in an image (or the
repository's build context). So run both halves from a workstation with the repository, and point the
load at the deployment's web origin:

```bash
pnpm --filter @raseed/api pilot:migrate          # writes out/pilot/ and the data quality report

export PILOT_OWNER_EMAIL=… PILOT_OWNER_PASSWORD=… PILOT_SM_EMAIL=…
export PILOT_PLATFORM_EMAIL=… PILOT_PLATFORM_PASSWORD=… PILOT_ACTIVATE_MONTHS=1   # optional: ACTIVE past the trial
pnpm --filter @raseed/api pilot:load --url https://<web domain>/api --company "<company name>"
```

- **Review first:** read `out/pilot/data-quality-report.xlsx` before loading; the migration reports
  changes, it does not silently fix them.
- **Credentials:** the stores manager's temporary password is written to
  `out/pilot/stores-manager-credentials.txt`, never printed. Hand it over and delete the file.
- **Idempotency:** a second load with the same owner email is refused (`PILOT_COMPANY_EXISTS`).
- **A failed load leaves its company.** Signup is the first write, so if a later step fails the company and
  owner remain, and there is no delete route. Fix the cause and rerun with a new `PILOT_OWNER_EMAIL` and a
  new `--company` name (and a new `PILOT_SM_EMAIL` if the stores manager was already created). The stray
  company is harmless on staging.
- **Rate limit:** the signup limit is 5 per 15 minutes per address. A failed load followed by
  retries from the same workstation can hit it; wait out the window.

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
