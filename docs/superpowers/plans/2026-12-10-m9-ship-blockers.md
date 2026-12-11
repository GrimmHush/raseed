# M9 Ship Blockers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the Priority 1 gaps in `docs/raseed-checklists/00-AUDIT.md` (gaps 2–6) before real customers use the live Railway deployment:
- structured JSON logs;
- error tracking on the API and the web app;
- liveness and readiness endpoints, external uptime checks and a synthetic login;
- an encrypted nightly offsite backup with a tested restore;
- a Content-Security-Policy on the web origin.

**Architecture:**
- **Logs:** `nestjs-pino` replaces Nest's text logger. pino-http reuses the request id that `RequestIdMiddleware` already sets. Header and body redaction lives in one exported options builder, which the tests drive with an in-memory stream.
- **Error tracking:** `@sentry/node` on the API and `@sentry/react` on the web app. Both stay **off unless a DSN is set** (no DSN means a no-op, and boot still passes). The API reports from the existing `AllExceptionsFilter` (5xx only) through an `ErrorReporter` seam. One pure `scrubEvent` per app strips personal data, and tests cover it. The web app loads the SDK with a dynamic import, so a build without a DSN ships none of it.
- **Ops jobs:** one small image, `docker/ops/`, runs as two Railway cron services:
  - `backup` (nightly): `pg_dump` as a least-privilege `raseed_backup` role over Railway's private network, `age` encryption, `rclone` upload to S3-compatible storage at another provider;
  - `synthetic` (every 15 minutes): a curl login and dashboard read as a dedicated test user.

  Both ping a heartbeat URL, so a missed or failed run raises an alert.
- **CSP:** the CSP string lives in the Caddyfile and in `apps/web/security-headers.ts`, and a test pins them equal. `vite preview` sends the same header, so the existing browser suite runs under the policy. A shared Playwright fixture fails a spec on any CSP violation.

**Tech Stack:** NestJS 10, Prisma 6, PostgreSQL 16, React 18 + Vite 6, Caddy 2, Playwright, Jest/Vitest, pino / nestjs-pino, Sentry SDKs, postgres:16-alpine + age + rclone.

**Spec:**
- `docs/raseed-checklists/00-AUDIT.md`: gaps 2–6.
- The `[v1]` sections they map to in checklist 16 (Logging, Error tracking, Health and uptime), checklist 17 (Backups, Restore) and checklist 10 (the HTTP security CSP line).
- `HANDOVER.md`, which wins on business rules.
- `docs/DECISIONS.md` D-077 (`TRUST_PROXY=3`).

## Global Constraints

- **Branch:** `m9-ship-blockers`, off master `28f65d3`. It lands as one PR, merged only on the owner's word.
- **Nothing here touches the live Railway project.** No variable changes, no new services, no pushes to `release`, no DNS. Task 7 writes the steps; the owner runs them or approves them.
- **Every new integration is env-gated.** Unset means off, and production boot still passes. Unset variables must not add D-058 boot-guard failures.
- **Pin exact dependency versions,** as the repo does (no `^`). Check peer ranges against `@nestjs/common` 10.4.15 and React 18 with `npm view <pkg> peerDependencies` before adding.
- **Never log or send to a third party:** passwords, tokens, the `authorization`, `cookie` or `set-cookie` headers, request or response bodies, query strings, email, phone or names. The ids allowed are request id, `companyId`, `userId`, route, method, status and duration.
- **Keep `GET /health` exactly as it is.** The Railway healthcheck, `staging-smoke.sh` and `e2e/assert-test-database.ts` depend on it.
- **New env variables:**
  - API: `LOG_LEVEL` (`fatal|error|warn|info|debug|trace|silent`, default `info`; `silent` under `NODE_ENV=test`), `SENTRY_DSN` (optional url), `SENTRY_ENVIRONMENT` (optional, default `NODE_ENV`), and `RAILWAY_GIT_COMMIT_SHA` as the release (Railway sets it; default `dev`).
  - Web build: `VITE_SENTRY_DSN`, `VITE_SENTRY_ENVIRONMENT`, `VITE_RELEASE`, plus the upload-only `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT`.
- **Sentry region: EU** (`*.ingest.de.sentry.io`). The pilot is in Kenya, and the EU keeps the data under GDPR-grade terms. The CSP allows `https://*.ingest.de.sentry.io` only.
- **Copy rules still hold:** en + ar for any new UI string, logical CSS, and `pnpm lint` (which includes `lint:rtl`).
- **Railway is `TRUST_PROXY=3`** (D-077). Fix the stale "2" wherever it describes Railway: the `main.ts` comment, the Caddyfile comment and `docs/OPERATIONS.md` §6. Local stacks keep 2.
- **Before pushing,** read `.github/workflows/ci.yml` and run every step it runs.

## Review Focus

1. **A 5xx thrown while handling a request with a JSON body that holds a password.** Neither the log line nor the Sentry event contains the body, the password or the authorization header. Pinned in Task 1 (log capture) and Task 3 (`scrubEvent` plus filter test).
2. **The DB is down.** `/health/ready` answers 503 within about 2 s instead of hanging. `/health/live` still answers 200, and `/health` behaves as before. Pinned in Task 2.
3. **A page or flow the browser suite does not visit trips the CSP,** for example a download, a PDF opened in a new tab, the service-worker update banner or the Arabic boot script. Every existing browser spec runs under the policy with the violation fixture (Task 5), and the smoke stack checks the header on `/`, an SPA route and `/sw.js` (Task 5).
4. **The backup job half-fails:** `pg_dump` errors after writing part of a file, the upload fails, or the age recipient is missing. The job exits non-zero, uploads nothing partial under the dated key, and pings the heartbeat's `/fail`. Pinned in Task 6 (`ops-job-test.sh` failure cases).
5. **A build without a Sentry DSN or token** contains no `.map` files and no Sentry SDK code, and a build with them never serves maps. Pinned in Task 4 (`check-no-sourcemaps` plus a bundle grep).

---

### Task 1: Structured JSON logs (checklist 16, Logging)

**Files:**
- Create: `apps/api/src/common/logging/pino-options.ts`
- Create: `apps/api/src/common/logging/pino-options.test.ts`
- Modify: `apps/api/src/app.module.ts` (`LoggerModule.forRootAsync`), `apps/api/src/main.ts` (`app.useLogger(app.get(Logger))`, fix the TRUST_PROXY comment), `apps/api/src/config/env.ts` (`LOG_LEVEL`), `apps/api/src/common/errors/all-exceptions.filter.ts` (+ test), `.env.example`
- Test: `apps/api/test/logging.e2e-spec.ts`

**Interfaces:**
- Produces: `buildPinoHttpOptions(env: Pick<Env,'NODE_ENV'|'LOG_LEVEL'>, stream?: DestinationStream): Params` (nestjs-pino `Params`). Task 3 relies on the filter still logging through Nest's `Logger`, which nestjs-pino backs.

- [ ] **Step 1: Write failing unit tests** in `pino-options.test.ts`. Drive pino-http through `buildPinoHttpOptions` with a memory stream and a fake req/res pair (or supertest on a bare express app):
  - `logs one JSON line per request with reqId, method, path, route, statusCode, responseTime`: assert the line parses as JSON and `reqId` equals the `x-request-id` the middleware set.
  - `drops the query string`: url `/auth/login?email=a@b.c` is logged as path `/auth/login`, and `a@b.c` appears nowhere in the line.
  - `redacts authorization, cookie and set-cookie`: the header values `Bearer secret-token` and `rt=secret` appear nowhere.
  - `never logs bodies`: the body `{"password":"hunter2hunter2"}` does not appear.
  - `adds companyId and userId when the request is authenticated`: they are read from `req.user`. Check the auth guard for the property it sets.
  - `level is silent under NODE_ENV=test unless LOG_LEVEL is given`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/api test -- pino-options`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement.**
  - Add `nestjs-pino`, `pino-http` and `pino` at exact versions.
  - `genReqId` returns `req.requestId`. `RequestIdMiddleware` must run first: register pino-http after it (`LoggerModule` `forRoutes`/`exclude` or middleware order). `customProps` adds `companyId` and `userId`.
  - Serializers whitelist fields (no bodies, no headers except `user-agent`). `redact` is the belt-and-braces backup.
  - No `pino-pretty` in production. Dev may pretty-print only if it is already a dev dep; otherwise leave JSON.
  - `autoLogging` ignores `/health*` so the healthcheck does not flood logs.
- [ ] **Step 4: Update `AllExceptionsFilter`** to log an object: `{ reqId, method, path, code, err }` (pino's `err` serializer gives the stack). Update `all-exceptions.filter.test.ts` to the new call shape. Keep "path only, no query".
- [ ] **Step 5: e2e test `logging.e2e-spec.ts`.**
  - Build the test app with a capture stream. If `createTestApp` cannot inject one, add an optional `logStream` parameter in `test/helpers/app.ts`.
  - POST `/auth/login` with a wrong password, and assert that one log line has the response's `x-request-id`, `statusCode` 401, and no password text.
  - Force a 500 through an existing test-only seam, or a provider override, and assert that the error line carries `reqId` and `code: INTERNAL` and has no body.
  - Make an authenticated call (a real login, then a GET through the real guard) and assert that the request line carries that user's `companyId` and `userId`. The unit test presets them, so only this proves the guard's property is read.
- [ ] **Step 6: Run** the unit tests and `NODE_ENV=test ... test:e2e -- logging`. Expected: PASS. Then run the full API unit suite, because other tests may assert on logger calls.
- [ ] **Step 7: Commit** `feat(api): structured JSON request logs with redaction (16)`.

### Task 2: Liveness and readiness (checklist 16, Health and uptime)

**Files:**
- Modify: `apps/api/src/health/health.controller.ts` (+ `health.controller.test.ts`)
- Test: `apps/api/test/health.e2e-spec.ts` (create it, or extend the existing health e2e if there is one)

**Interfaces:**
- Produces: `GET /health/live` → 200 `{status:'ok'}`, with no DB access. `GET /health/ready` → 200 `{status:'ok', db:'up'}`, or **503** `{status:'unavailable', db:'down'}` when the DB query fails or exceeds `READINESS_DB_TIMEOUT_MS = 2000`. Both are `@Public()`, and both are exempt from the read-only, mustChangePassword and throttle gates in the same way `/health` is. Look at how `/health` is classified in the route-inventory tests and copy that.
- Task 6's synthetic job and Task 7's monitors use `/api/health/ready`.

- [ ] **Step 1: Failing unit tests:**
  - `live never touches prisma`: the mock `$queryRaw` is not called.
  - `ready returns 503 when the query rejects`.
  - `ready returns 503 when the query takes longer than 2000 ms`: fake timers, and assert it resolves without waiting for the query.
  - `/health response is unchanged`: the existing tests still pass.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Use `Promise.race` with a timer that is cleared afterwards. The 503 is thrown as an `HttpException` with the exact body, so `AllExceptionsFilter` does not rewrite it. Either special-case it or set the status with `@Res({passthrough:true})`; pick one and test the body.
- [ ] **Step 4: e2e test:** live → 200, ready → 200 with `db:'up'`, and both appear in every route-inventory test that enumerates routes (subscription read-only, mustChangePassword).
- [ ] **Step 5: Run** the unit tests, the e2e test and the route-inventory e2e specs. Expected: PASS.
- [ ] **Step 6: Commit** `feat(api): /health/live and /health/ready (16)`.

### Task 3: API error tracking (checklist 16, Error tracking)

**Files:**
- Create: `apps/api/src/common/errors/error-reporter.ts`, `apps/api/src/common/errors/sentry-scrub.ts` (+ `.test.ts` for both), `apps/api/src/instrument.ts`
- Modify: `apps/api/src/main.ts` (import `./instrument` first), `apps/api/src/common/errors/all-exceptions.filter.ts` (+ test), `apps/api/src/common/configure-app.ts` (pass the reporter), `apps/api/src/config/env.ts`, `.env.example`
- Test: `apps/api/test/boot-guard.e2e-spec.ts` (production boots with Sentry unset)

**Interfaces:**
- Produces:
  - `interface ErrorReporter { report(err: unknown, ctx: { requestId?: string; companyId?: string; userId?: string; route?: string; method?: string }): void }`;
  - `noopReporter`;
  - `sentryReporter`;
  - `scrubEvent(event: ErrorEvent): ErrorEvent | null`.
- `AllExceptionsFilter` is constructed as `new AllExceptionsFilter(logger?, reporter = getErrorReporter())`. `getErrorReporter()` returns `sentryReporter` when `SENTRY_DSN` is set, and `noopReporter` otherwise.

- [ ] **Step 1: Failing tests:**
  - `scrubEvent`: an event with `request.data`, `request.cookies`, `request.query_string`, headers `authorization`, `cookie` and `x-device-id`, and `user: {email, ip_address, id}`. Afterwards the body, cookies, query string and all headers except `user-agent` and `x-request-id` are gone, and `user` is `{ id }` only. Exception `value`s and the `message` are kept but **scrubbed**: credentialed URLs (`postgres://u:p@h/db` → `postgres://[redacted]@h/db`), email addresses and `Bearer …` tokens are replaced. Test each pattern.
  - `scrubEvent` drops any breadcrumb whose `data.url` has a query string, or keeps it with the query stripped. Pick one and assert it.
  - The filter calls `reporter.report` for an unknown `Error` (500), with requestId, companyId and userId. It does not call it for a `DomainException`, a 400, a 401 or a 429.
  - `getErrorReporter()` returns the noop when `SENTRY_DSN` is unset.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Add `@sentry/node` at an exact version.
  - `instrument.ts` calls `Sentry.init` only if `SENTRY_DSN` is set, with:
    - `release: RAILWAY_GIT_COMMIT_SHA ?? 'dev'`;
    - `environment: SENTRY_ENVIRONMENT ?? NODE_ENV`;
    - `sendDefaultPii: false`;
    - `tracesSampleRate: 0`;
    - `beforeSend: scrubEvent`;
    - default integrations minus anything that captures request bodies. Check `requestDataIntegration` options and set `include: { data: false, cookies: false, query_string: false }`.
  - Read the env through `getEnv()`, so validation stays in one place.
- [ ] **Step 3b: e2e on the SDK's real event:** init Sentry in the test app with a stub transport (`transport: () => ({ send: capture, flush })`) and a dummy DSN. Force a 500 on a request with a JSON body `{"password":"hunter2hunter2"}` and `authorization: Bearer secret-token`, whose thrown message includes `postgres://raseed_app:pw@host/db`. Assert the captured envelope contains none of `hunter2hunter2`, `secret-token` or `:pw@`, and does contain the request id tag. A hand-built event only tests a guess at the SDK's shape.
- [ ] **Step 4: Boot-guard e2e:** a production env without `SENTRY_*` boots. A malformed `SENTRY_DSN` is refused with a clear message.
- [ ] **Step 5: Run** the unit tests and the boot-guard plus logging e2e. Expected: PASS.
- [ ] **Step 6: Commit** `feat(api): Sentry error reporting from the exception filter, PII scrubbed (16)`.

### Task 4: Web error tracking and source maps (checklist 16, Error tracking)

**Files:**
- Create: `apps/web/src/observability/sentry.ts` (+ `sentry.test.ts`), `apps/web/scripts/check-no-sourcemaps.mjs`
- Modify: `apps/web/src/main.tsx`, the app's top-level error boundary (find it with `grep -rn "componentDidCatch\|ErrorBoundary" apps/web/src`), `apps/web/vite.config.ts`, `apps/web/package.json` (the build runs `check-no-sourcemaps` after `check-sw`), `apps/web/Dockerfile` (ARGs: `VITE_SENTRY_DSN`, `VITE_SENTRY_ENVIRONMENT`, `RAILWAY_GIT_COMMIT_SHA` → `VITE_RELEASE`, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`)

**Interfaces:**
- Produces:
  - `initErrorTracking(): Promise<void>`. It is a no-op when `import.meta.env.VITE_SENTRY_DSN` is empty, and otherwise does `await import('@sentry/react')` and init.
  - `reportError(err: unknown, ctx?: { requestId?: string }): void`. It queues until init finishes and drops errors when there is no DSN.
  - `scrubWebEvent(event): event | null`.

- [ ] **Step 1: Failing tests:**
  - `scrubWebEvent` strips `request.url` query strings and `request.headers`. It reduces `user` to `{ id }`. It removes breadcrumbs of category `ui.input`. It strips query strings from fetch or xhr breadcrumb URLs.
  - `initErrorTracking` with no DSN never imports the SDK: mock the dynamic import and assert it is not called.
  - The error boundary calls `reportError`.
  - `initErrorTracking` never delays or breaks first render: `main.tsx` mounts without awaiting it, and a rejected dynamic import is swallowed (test: the import rejects, nothing throws, and `reportError` stays a no-op). This is an offline-first app: the SDK chunk may be missing from the cache.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Add `@sentry/react`, plus `@sentry/vite-plugin` as a dev dep, at exact versions.
  - `vite.config.ts`: `build.sourcemap = process.env.SENTRY_AUTH_TOKEN ? 'hidden' : false`. Add `sentryVitePlugin({ org, project, authToken, release: { name: VITE_RELEASE }, sourcemaps: { filesToDeleteAfterUpload: ['dist/**/*.map'] } })` only when the token is set.
  - Init options: `sendDefaultPii: false`, `tracesSampleRate: 0`, and no replay integration.
- [ ] **Step 4:** `check-no-sourcemaps.mjs` exits 1 if any `dist/**/*.map` exists, or if any `.js` file contains `sourceMappingURL=`. A test-run build without a DSN must also contain no `@sentry` code: grep `dist/assets` for `sentry.io` and expect none.
- [ ] **Step 5: Run** `pnpm --filter @raseed/web test` and `pnpm --filter @raseed/web build`. Expected: PASS, and the build passes both checks.
- [ ] **Step 6: Commit** `feat(web): opt-in Sentry with hidden, deleted-after-upload source maps (16)`.

### Task 5: Content-Security-Policy on the web origin (checklist 10, audit gap 6)

**Files:**
- Create: `apps/web/public/locale-boot.js`, `apps/web/security-headers.ts`, `apps/web/security-headers.test.ts`, `e2e/fixtures.ts`
- Modify: `apps/web/index.html` (the inline script becomes `<script src="/locale-boot.js"></script>`, a classic blocking script in `<head>`), `apps/web/src/i18n/i18n.test.ts` (pin the key in the new file), `apps/web/Caddyfile` (CSP header, fix the TRUST_PROXY comment, drop the "Known gap" note, add `/locale-boot.js` to `@revalidate`), `apps/web/vite.config.ts` (`preview.headers` from `security-headers.ts`), every `e2e/*.spec.ts` (import `test`/`expect` from `./fixtures`), `scripts/staging-smoke.sh`

**Interfaces:**
- Produces: `CONTENT_SECURITY_POLICY: string` and `SECURITY_HEADERS: Record<string,string>` in `apps/web/security-headers.ts`. The exact policy:

```
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://*.ingest.de.sentry.io; worker-src 'self'; manifest-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

  No `upgrade-insecure-requests`: the smoke stack is plain http, and HSTS covers production. Paystack checkout is a top-level `window.location.assign` (`Billing.tsx`), which CSP does not restrict, so it needs no source.

- [ ] **Step 1: Failing tests:**
  - `security-headers.test.ts`: read `apps/web/Caddyfile` and assert that its `Content-Security-Policy "<...>"` value equals `CONTENT_SECURITY_POLICY`, and that its other four headers equal `SECURITY_HEADERS`.
  - `index.html` contains no inline `<script>` without a `src`.
  - `i18n.test.ts` reads `public/locale-boot.js` for the key.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** the boot file, the header, `preview.headers`, and `e2e/fixtures.ts`:
  - the listener is installed at **context** level (`context.addInitScript`), and the fixture wraps `browser.newContext` so contexts that specs open themselves (the multi-user specs do) get it too. It registers a `securitypolicyviolation` listener that pushes onto `window.__cspViolations`;
  - the page fixture also records `console` messages matching `/Content Security Policy/`;
  - after each test, assert both lists are empty. Pages that close themselves read the array before teardown. Add an `allowCspViolations` option only if a spec genuinely needs one, and none should.
- [ ] **Step 4: Run the full browser suite:** `pnpm test:e2e:browser`. Expected: 21/21 green with zero violations.
  - If a library injects `<style>` or a style attribute and nothing else works, the only allowed relaxation is `style-src 'self' 'unsafe-inline'`. Record it as a ruling with the library named. Scripts are never relaxed.
- [ ] **Step 5: `staging-smoke.sh`:** assert the CSP header is present and exact on `/`, on `/some/spa/route` and on `/sw.js`, and absent on `/api/health` (helmet's own CSP is fine there; just don't assert Caddy's on it). Run `bash scripts/staging-smoke.sh` if port 8080 is free. Otherwise record that it is pending, for the final review.
- [ ] **Step 6: Commit** `feat(web): Content-Security-Policy on the web origin, enforced in the browser suite (10)`.

### Task 6: Ops image: offsite backup, synthetic check, tenant extraction (checklist 17, checklist 16 uptime)

**Files:**
- Create:
  - `docker/ops/Dockerfile` (`postgres:16-alpine` + `age` + `rclone` + `curl` + `jq`; non-root);
  - `docker/ops/backup.sh`, `docker/ops/synthetic.sh`;
  - `docker/ops/railway.backup.json`, `docker/ops/railway.synthetic.json`;
  - `docker/provision-backup-role.sql`;
  - `scripts/extract-tenant.sh`;
  - `scripts/ops-job-test.sh`.
- Modify:
  - `.github/workflows/ci.yml`, only to add `docker/ops` to the `images` job build (nothing pushed). This needs the gh `workflow` scope at push time;
  - `scripts/restore.sh` and `scripts/backup-restore-drill.sh`. Dumps now carry `GRANT … TO raseed_backup` and default-privilege entries, so a fresh-server restore must create `raseed_backup` first. Use `provision-backup-role.sql` with a `BACKUP_PASSWORD` that is optional: generate a throwaway one when absent, since a restored copy does not need the backup login. The drill's role assertions become "the four app roles are non-superuser and NOBYPASSRLS; `raseed_backup` is BYPASSRLS, NOSUPERUSER, and holds only SELECT". Grep `apps/api/test` and `scripts/` for every other assertion that no role has BYPASSRLS, and keep them true for the app roles.

**Interfaces:**
- **`backup.sh` env:**
  - `BACKUP_DATABASE_URL`, the `raseed_backup` role over `postgres.railway.internal`;
  - `BACKUP_AGE_RECIPIENT`, an `age1…` public key;
  - `RCLONE_CONFIG_OFFSITE_*`, rclone's env config for a remote named `offsite`;
  - `BACKUP_BUCKET_PATH`, e.g. `offsite:raseed-backups/prod`;
  - optional `BACKUP_HEARTBEAT_URL`.

  It writes `daily/YYYY-MM-DD.dump.age`, and on the 1st of a month also `monthly/YYYY-MM.dump.age`. It uploads to a temp key, then moves it to the final key (no partial final objects). It pings `$BACKUP_HEARTBEAT_URL` on success and `$BACKUP_HEARTBEAT_URL/fail` on failure (Better Stack heartbeat convention). Retention is the bucket's lifecycle rules (Task 7 documents them), not the script.
- **`synthetic.sh` env:** `SYNTHETIC_BASE_URL`, `SYNTHETIC_EMAIL`, `SYNTHETIC_PASSWORD`, `SYNTHETIC_HEARTBEAT_URL`. It checks `GET /api/health/ready`, then `POST /api/auth/login`, then `GET` the dashboard endpoint with the bearer token. Find the route in `apps/api/src/dashboard/`. Every call has `--max-time 10`. Any non-2xx exits 1 and pings `/fail`. It never prints the password or the token.
- **`raseed_backup`:** `LOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE`, with:
  - `CONNECT`;
  - `USAGE` on `public`;
  - `SELECT` on all tables and sequences;
  - `ALTER DEFAULT PRIVILEGES FOR ROLE raseed_owner IN SCHEMA public GRANT SELECT ON TABLES TO raseed_backup` (and on sequences).

  The password comes as `-v backup_password`, and the script is idempotent, in the same style as `provision-roles.sql`. BYPASSRLS is required, because without it `pg_dump` sees zero tenant rows. Record that in the D-entry. It is read-only by grant.
- **`extract-tenant.sh <side-db-superuser-url> <companyId> <outdir>`:** it finds every `public` table with a `"companyId"` column, plus `companies` filtered on `id`, and writes one CSV per table via `\copy (SELECT …) TO`. It refuses a URL whose **host** equals `PROTECTED_DB_HOST`, if that is set. A database name is no guard, because every Railway Postgres is named `railway`. It only reads. The table set it finds is asserted against `TENANT_MODELS` (plus `companies`), so a new tenant table missing a `companyId` column fails the test.

- [ ] **Step 1: Write `scripts/ops-job-test.sh` first.** It is local, Docker-based, and not in CI. It:
  - builds the image;
  - creates `raseed_backup` on the local `raseed_test` database with a scratch password;
  - runs `backup.sh` with `RCLONE_CONFIG_OFFSITE_TYPE=local` into a temp dir, and a fresh `age-keygen` identity;
  - asserts that the dated `.dump.age` exists, decrypts it, and **restores it with the real `restore.sh` into a throwaway `postgres:16` container that has no roles** (as the drill does). Per-table row counts must equal the source, and FORCE RLS and policies must be intact. `pg_restore --list` alone proves nothing;
  - **failure cases:**
    - a bad `BACKUP_DATABASE_URL` exits non-zero, writes no final object, and hits `/fail`. The heartbeat stub is a small Node script (Node is guaranteed; `nc` and `python` are not, in Git Bash) that records request paths. Reach it from the container via `host.docker.internal`, and follow the helpers in `scripts/lib/`;
    - a missing `BACKUP_AGE_RECIPIENT` exits non-zero before dumping;
  - runs `extract-tenant.sh` against `raseed_test` for one company and asserts that `companies.csv` has 1 row and no CSV contains another company's id;
  - runs `synthetic.sh` against a stub server that answers 200, then 500, and expects exit codes 0 and 1.
- [ ] **Step 2: Run it.** Expected: FAIL (the scripts are missing).
- [ ] **Step 3: Implement** the scripts and the role SQL with `set -euo pipefail`. Stream `pg_dump -Fc` through `age`, writing to a temp file in `/tmp`. Upload with `rclone copyto` to `…/.incoming/<name>`, then `rclone moveto`.
  - `railway.backup.json`: `cronSchedule "30 0 * * *"` (00:30 UTC = 03:30 Nairobi), `restartPolicyType NEVER`, and `startCommand /ops/backup.sh`.
  - `railway.synthetic.json`: `cronSchedule "*/15 * * * *"` and `startCommand /ops/synthetic.sh`.
- [ ] **Step 4: Run** `bash scripts/ops-job-test.sh`. Expected: all checks pass, and the scratch role and dirs are cleaned up on exit.
- [ ] **Step 5: Commit** `feat(ops): encrypted offsite backup job, synthetic login check, tenant extraction (16, 17)`.

### Task 7: Runbooks, decisions, checklist evidence

**Files:**
- Create:
  - `docs/runbooks/restore.md` (moved and expanded from OPERATIONS §3: Railway volume restore, offsite restore including `age -d`, single-tenant extraction via `extract-tenant.sh`, a drill log table with columns date | backup used | duration | checks | by);
  - `docs/runbooks/rollback.md`;
  - `docs/runbooks/payment-outage.md`;
  - `docs/runbooks/stuck-sync.md`;
  - `docs/runbooks/replay-failure.md`;
  - `docs/runbooks/credential-rotation.md` (DB roles, JWT secrets, Paystack, Resend, Sentry, age key);
  - `docs/runbooks/region-outage.md`;
  - `docs/runbooks/monitoring.md`:
    - Sentry projects and alert rules: a new issue, and more than 10 events in 5 minutes;
    - Better Stack monitors: `https://raseedstock.com/api/health/ready` every 1 minute, `https://raseedstock.com/` every 3 minutes, the webhook URL expecting a 4xx on GET and alerting on a 5xx or a timeout, and heartbeats for `backup` (period 24 h, grace 2 h) and `synthetic` (period 15 minutes, grace 10 minutes);
    - the owner's phone as the alert channel;
    - the Railway setup steps for the two cron services;
    - the bucket lifecycle rules: `daily/` 35 days and `monthly/` 400 days.
- Modify:
  - `docs/OPERATIONS.md` (§2 offsite backups, §3 pointing to the runbook, §6 log format and `TRUST_PROXY=3`, new health endpoints);
  - `docs/DEPLOY-RAILWAY.md` (variables table: the new optional vars);
  - `docs/DECISIONS.md` D-078 onwards:
    - JSON logs and the redaction policy;
    - Sentry as a subprocessor (EU region, scrubbing, 5xx only, off by default);
    - liveness and readiness, with `/health` kept;
    - the CSP and the moved boot script;
    - offsite backups (the `raseed_backup` BYPASSRLS role, age, another provider, retention defaults pending the owner);
    - the synthetic test tenant;
  - RPO 24 h and RTO 4 h as proposed defaults marked **[owner]**;
  - the D-entries also record:
    - that `SENTRY_AUTH_TOKEN` as a Docker build `ARG` stays in build-stage layers (not the runtime image), and whether Railway offers a build secret mount instead;
    - a cost estimate for the two cron services against the $30 hard stop;
  - checklists 10, 16 and 17: tick only items now true, with a one-line evidence pointer as M8 did (file or test or commit), mark N/A with a reason, and leave owner-dependent verification unticked with "(owner: …)". Specifically unticked, with a reason:
    - single-tenant restore: extraction is built, the merge is not;
    - log retention and a log drain: Railway's retention is per plan; a drain is an owner choice;
    - uploaded files and import originals in backups: check where import originals live; if they are not stored, this is N/A with that reason;
  - `docs/raseed-checklists/00-AUDIT.md`: status for gaps 2–6, gap 5 N/A (local staging retired 2026-12-10), and gap 4 rewritten to what remains.
- Create at the end: `docs/M9-CLOSEOUT.md` (the controller writes it after the final review, quoting every ruling verbatim).

- [ ] **Step 1:** Write the runbooks and doc changes. Every command in them must be one that exists: run `bash -n` on the scripts, and check each referenced path with `ls`.
- [ ] **Step 2: Restore drill evidence (local):** run `DRILL_SOURCE_DB=raseed_test bash scripts/backup-restore-drill.sh` and the Task 6 `ops-job-test.sh`, and record both in the drill log table as local drills. A drill against a Railway dump is listed as owed. It needs the owner's go, because it pulls production data to the workstation.
- [ ] **Step 3:** `pnpm lint` (docs are not linted, but the RTL lint covers the web changes from earlier tasks) and `git diff --stat`, as a sanity check.
- [ ] **Step 4: Commit** `docs: M9 runbooks, decisions D-078+, checklist 10/16/17 evidence`.

---

## Owed by the owner (collected for the close-out; none blocks the code)

1. A Sentry account (EU region), with two projects (`raseed-api`, `raseed-web`), the DSNs and an org auth token for source-map upload.
2. A Better Stack account (free tier): the monitors, the two heartbeats, the phone number for alerts, and optionally the status page.
3. An S3-compatible bucket at a provider other than Railway (Cloudflare R2 suggested), an access key scoped to that bucket, and the lifecycle rules.
4. An `age` key pair generated on the owner's machine. The public key goes to Railway, and the private key goes offline into the password manager. Losing it makes every offsite backup unreadable.
5. Confirmation that Railway volume backups are enabled on the Postgres service (daily, at least 7 days).
6. RPO and RTO, and the backup retention policy.
7. The go to:
   - create `raseed_backup` on production;
   - add the two cron services and the variables;
   - run one restore drill from a real offsite backup into a scratch database;
   - create the synthetic test tenant and user.
8. The checklist 16 "Verify before done" screenshots, which need items 1, 2 and 7.
9. A live check after the first release that carries the CSP: login, Arabic, a PDF and Excel export, a test-mode Paystack checkout, and a clean browser console. Rollback is redeploying the previous deployment in Railway.
