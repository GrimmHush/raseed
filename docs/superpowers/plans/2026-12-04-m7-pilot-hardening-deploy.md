# M7: Pilot Migration, Hardening, Performance, Backup and Deployment — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The pilot customer's workbooks become import-ready templates plus a data quality report from one repeatable script; one command loads them into a staging tenant through the real import centre; the API and web ship as production container images (the API with Chromium for PDFs) that run on Railway; the security and performance targets of HANDOVER §13 are measured and met; and a backup/restore procedure exists and has been drilled. (HANDOVER §13, §14, §16 row M7, §17 "No copyable file (SaaS)".)

**Architecture:**
- **Migration is two steps, both repeatable.** `migrate-pilot.ts` reads `docs/source/` (and optional client-confirmed mapping files) and writes `out/pilot/`: template workbooks per kind and project, the data quality report workbook, and two proposed mapping workbooks (element case; inter-site free text → item code). It never touches a database. `load-pilot.ts` is an HTTP client of the running API: it signs a staging company up, creates its projects and a stores manager, and uploads and commits those templates through `/imports` — the same path a stores manager uses, so the import centre's validation is the gate, not the script. Needing only a base URL and credentials, it works the same against local Docker and Railway (amendment A1: the services take their tenant context from the request interceptor, so an application context cannot drive them).
- **The converter moves out of `test/`.** `apps/api/test/helpers/pilot-to-template.ts` becomes `apps/api/scripts/pilot/` (reader, converter, report, mappings). The M4b pilot e2e spec imports it from there and its `PILOT COUNTS` stay as they are.
- **Deployment is three Railway services:** `api` (Dockerfile, Node 24, Playwright Chromium + Arabic fonts, `prisma migrate deploy` as pre-deploy), `web` (Dockerfile, Caddy serving the PWA bundle and reverse-proxying `/api/*` to the API's private address with the prefix stripped — D-006's same-origin rule), and Railway Postgres. A role-provisioning SQL script, run once as the Railway superuser, creates the four roles with real passwords. A local `docker-compose.staging.yml` builds both images and is the smoke test for everything above.

**Tech Stack:** existing; new: Caddy 2 (web image only), `@playwright` Chromium installed in the API image. No new npm runtime dependency.

**Spec:** `HANDOVER.md` §13 (security, backups, performance targets, logging), §14 (pilot migration), §16 row M7, §17. Deferred items from `docs/M6-CLOSEOUT.md` ("Known gaps", "What is deferred"), `docs/M5-CLOSEOUT.md` and `docs/M4B-CLOSEOUT.md` ("What is deferred"); `docs/AGENT-HANDOVER.md` §8.

**Done when:**
- `pnpm --filter @raseed/api pilot:migrate` writes the templates, the quality report and the two mapping proposals, byte-stable across two runs (same inputs → identical row content).
- `pnpm --filter @raseed/api pilot:load` loads items, OSTREA, SYMPHONY and PAVO into a fresh staging company against any `DATABASE_URL`; an e2e test proves it against the test DB.
- `docker compose -f docker-compose.staging.yml up --build` brings up Postgres + API + web; provisioning, migrations, pilot load, login through the web origin and a PDF export (Arabic) all succeed — scripted as `scripts/staging-smoke.sh`.
- The two §13 targets are measured by an opt-in perf spec and met: movement save p95 < 500 ms; item card over 10k movements < 2 s.
- Backup and restore are documented in `docs/OPERATIONS.md` and drilled by `scripts/backup-restore-drill.sh` (dump → restore into a scratch DB → row counts match).
- §17 "No copyable file (SaaS)" is ticked with its evidence.
- Every suite is green, including CI.

**Not done here (needs the owner) — §16's done-when is not met until this happens; the close-out must not call M7 done without it:** the actual Railway project creation and first deploy need Saif's Railway account. `docs/DEPLOY-RAILWAY.md` is the runbook; the close-out asks for the login (Ruling M7-a).

**Branch:** `m7-pilot-deploy` from master `dbf76fb`.

---

## Global Constraints

- **Unchanged constraints from M1–M6:** tenancy, RLS, grants, TENANT_MODELS / TRUNCATE for any new tenant table; zod from `@raseed/shared` on every endpoint; append-only error codes with en and ar; logical CSS; tests proven to fail first; **never `pnpm dev`**; migrations by `migrate diff` plus hand SQL, then a drift check; company-zone days.
- **§14: the migration reports, it does not silently fix.** Every value the script changes is listed, row by row, in the quality report's `Changes` sheet with the source file, sheet, row, column, old value and new value. Nothing else changes.
- **No secret in the repo or in an image.** Passwords, JWT secrets and provider keys come from env at runtime. The provisioning SQL takes passwords as psql variables (`-v app_password=...`), never literals.
- **Images run as a non-root user.** `NODE_ENV=production` in the API image.
- **Logs carry the request id and no personal data** (§13): no email, phone, name, password, token or request body.
- **Scripts write only under `out/`** (git-ignored) and never into `docs/source/`.

## Review Focus

1. **Running `pilot:load` twice.** A second run against the same database must refuse cleanly (company name already exists) and change nothing — not create a duplicate company or half-load. Test in Task 3.
2. **A mapping file the client edited by hand** (blank rows, extra spaces, lower-case codes, a code not in the directory, duplicate source text). The script must refuse the bad rows with a listed reason in the report and apply the rest, never crash. Test in Task 2.
3. **The production API booted with a development secret or a missing var** (`dev-only-…` JWT secret, `PAYMENT_PROVIDER=fake`, `TRUST_PROXY=0`, missing `PUBLIC_WEB_URL`). It must refuse to start with every problem listed. Test in Task 4.
4. **A cold service worker after a deploy.** The web server must send `index.html` and `sw.js` with `Cache-Control: no-cache`, hashed assets with long immutable caching, and SPA fallback for unknown paths but never for `/api/*` (an unknown API path is the API's 404, not `index.html`). Test in Task 6 (smoke script curls).
5. **Restoring a dump into a database whose roles do not exist yet.** The restore procedure must create roles first (the RLS policies and grants name them), or the restore fails half-way. Drilled in Task 7.

---

## Rulings this plan makes

- **M7-a: Deploy readiness, not the deploy.** Everything is built and smoke-tested locally against production images; creating the Railway project, setting secrets and the first deploy is the owner's step from `docs/DEPLOY-RAILWAY.md`, or the agent's if the owner logs the Railway CLI in. Cost if wrong: the staging tenant exists locally, not on Railway, until the owner acts.
- **M7-b: Import-ready means "validates", with every substitution reported.** The script keeps M4b's three mechanical fills (an empty item name becomes its code; a `-` in an optional number column becomes blank; an empty unit becomes `TBC`) and lists each in `Changes`. Rows the import centre would refuse with an ERROR are left out of the templates and listed in the report's `Excluded rows` sheet with the error the import would give. Cost if wrong: the client may want excluded rows fixed by hand rather than dropped — they are all listed, so nothing is lost.
- **M7-c: Dates are not swapped.** D-040 stands: a Date cell is imported as stored. The 249 `DATE_MAY_BE_SWAPPED` rows go in a `Dates to confirm` sheet with both readings. An optional client file `date-corrections.xlsx` (row id → confirmed date) is applied if present and every applied correction is listed in `Changes`. Cost if wrong: SYMPHONY's history stays in the probably-wrong order until the client answers.
- **M7-d: Element case is normalised only through a confirmed mapping.** The script emits `element-mapping.proposed.xlsx` (every distinct element value with its count and a proposed canonical form: trimmed, lower-cased, singular by dropping one trailing `s` when the singular also occurs). If `docs/source/mappings/element-mapping.xlsx` exists (column `confirmed` filled), it is applied; otherwise elements import unchanged. Cost if wrong: none beyond a mapping row the client corrects.
- **M7-e: Transfers are mapped, not imported, in M7.** The script parses the 14 inter-site blocks into a transfer register (from, to, date, free-text item, quantity, unit, page) and emits `transfer-mapping.proposed.xlsx` (each distinct free text, its count, the best directory match by normalised token overlap with a score, and a blank `confirmed code`). No transfer import kind is built: four of the seven sites (ELITE, WILMA, DIVINE, MOONVALLEY) have no stock history, so imported transfers would only produce negative ledgers, and the client has not confirmed a single mapping yet. Cost if wrong: one later task to add transfer import once the client confirms (the register and mapping format are ready for it).
- **M7-f: PAVO is loaded too.** The consolidated log's 81 PAVO rows go through the same converter as SYMPHONY. Cost if wrong: none (an extra project in staging).
- **M7-g: The web is served by Caddy, not by the API.** Keeps the API stateless and the PWA's caching headers in one file (`apps/web/Caddyfile`). Cost if wrong: one more Railway service (~$5/month).
- **M7-h: Railway's daily volume backups are the primary backup; a `pg_dump` of the whole database is the portable secondary,** run on demand before each migration deploy and documented. Cost if wrong: restoring needs Railway's console rather than a file, for the daily copy.
- **M7-i: The platform audit table (M6 T6-a) stays deferred.** The effect-audit `platformAdminId` (Task 1) closes the "System" gap; a separate platform audit log is post-pilot. Cost if wrong: platform-admin logins and CLI actions are not audited in-app until then.

---

## Task 1: M6 leftovers — web archive control and `platformAdminId` on effect audits

**Files:**
- Modify: `apps/api/src/billing/billing.service.ts` (the effect audits written from `applyPayment` / the manual payment path)
- Modify: `apps/api/src/billing/payments.service.ts`, `apps/api/src/platform/platform.service.ts` (pass the admin id through)
- Modify: `apps/web/src/routes/Projects.tsx`, `apps/web/src/locales/{en,ar}/*.json`
- Test: `apps/api/test/billing-manual-payment.e2e-spec.ts` (or the existing M6 manual-payment spec), `apps/web/src/routes/Projects.test.tsx`

**Interfaces:**
- Produces: effect audit rows (`INVOICE_PAID`, `SUBSCRIPTION_RENEWED`, `SUBSCRIPTION_PLAN_CHANGED`, `EXTRA_SEATS_PURCHASED`, `SETUP_FEE_RECORDED`, `INVOICE_VOIDED`, and any other row written while applying a manual payment — grep `action: '` in `billing.service.ts`) carry `after.platformAdminId: string` when the payment was recorded by a platform admin, and no such key otherwise.
- Consumes: the existing `POST /projects/:id/archive` (allowed while READ_ONLY, Ruling F-c).

- [ ] **Step 1: Failing API e2e** — `records the platform admin on every effect audit of a manual payment`: record a manual payment as a platform admin; every audit row written in that transaction has `after.platformAdminId === admin.id`, and the audit-log report (`GET /reports/audit-log` or its export) shows the actor "Platform admin" for each (the label code already exists: `report-labels.ts` `actorWord`, web `AuditLog.tsx` `byPlatformAdmin`); a webhook-applied payment's rows have no `platformAdminId` and read "System".
- [ ] **Step 2: Failing web test** — `Projects: MANAGEMENT archives an active project after confirming`: an Archive button on each active, non-archived project row for MANAGEMENT only; clicking opens an inline confirm (no `window.confirm`); confirming POSTs `/projects/:id/archive` and the row then shows "Archived". Also: the button is present while the subscription is READ_ONLY; absent for STORES_MANAGER; an API refusal shows the translated error.
- [ ] **Step 3: Run both, see them fail.**
- [ ] **Step 4: Implement.** Thread an optional `actor: { platformAdminId?: string }` from the platform manual-payment call into `BillingService.applyPayment` and spread it into each effect audit's `after`. Web: en + ar copy for the button, confirm and cancel.
- [ ] **Step 5: Run `pnpm --filter @raseed/api test:e2e -- billing` and `pnpm --filter @raseed/web test -- Projects`; PASS.**
- [ ] **Step 6: Commit** `feat: archive control on the projects screen; name the platform admin on payment effect audits`.

## Task 2: The pilot migration script and data quality report

**Files:**
- Create: `apps/api/scripts/pilot/read.ts` (workbook reading, raw cell copy — moved from the test helper)
- Create: `apps/api/scripts/pilot/convert.ts` (directory and log → template rows; moved)
- Create: `apps/api/scripts/pilot/transfers.ts` (inter-site block parser)
- Create: `apps/api/scripts/pilot/mappings.ts` (element and transfer proposals; reading confirmed files)
- Create: `apps/api/scripts/pilot/report.ts` (quality report workbook)
- Create: `apps/api/scripts/migrate-pilot.ts` (CLI entry)
- Delete: `apps/api/test/helpers/pilot-to-template.ts` (its importers switch to `scripts/pilot/`)
- Modify: `apps/api/package.json` (`"pilot:migrate": "tsx scripts/migrate-pilot.ts"`), `.gitignore` (`out/`)
- Test: `apps/api/scripts/pilot/*.test.ts` (unit, run by the api unit jest config — extend its `roots`/`testMatch` to `scripts`), existing `apps/api/test/imports-pilot.e2e-spec.ts` unchanged in its counts.

**Interfaces:**
- Produces: `runMigration(opts: { sourceDir: string; mappingsDir: string; outDir: string; asOf: Date }): Promise<MigrationSummary>` in `scripts/pilot/index.ts`, where
  `MigrationSummary = { templates: { kind: ImportKindValue; project: string | null; file: string; rows: number }[]; reportFile: string; excluded: number; changes: number }`.
  Output files, all under `outDir`: `items.xlsx`, `movements-OSTREA.xlsx`, `movements-SYMPHONY.xlsx`, `movements-PAVO.xlsx`, `data-quality-report.xlsx`, `element-mapping.proposed.xlsx`, `transfer-mapping.proposed.xlsx`, `summary.json`.
- `asOf` is the "today" used for the future-date check (CLI default: now; tests pin it to 2026-12-04T09:00Z as T8-c does).
- Report sheets (exact names): `Summary`, `Changes`, `Excluded rows`, `Dates to confirm`, `Missing prices`, `Items needing details`, `Element values`, `Transfer register`. `Summary` counts, per source: rows read, rows kept, rows excluded, text dates, invalid dates, receipts priced/unpriced, items with empty description, placeholder names (a name matching `/0{4,}/`), items with a critical quantity.
- Exclusion rule: a row is excluded when the import pipeline would give it an ERROR. The script decides this by calling the pipeline's own pure functions from `apps/api/src/imports/pipeline/row-schema.ts` (`readRow`, `zodIssues`, `swappedDateIssues`) with the template's columns, plus the two context checks the pipeline makes (`UNKNOWN_ITEM` against the directory's codes, `DATE_IN_FUTURE` against `asOf` in the company zone `Africa/Nairobi`). Read `movements.pipeline.ts` and `items.pipeline.ts` first and reuse, never re-implement; if a check lives inside a pipeline class, extract it to a pure exported function there (no behaviour change, its existing tests stay green). The `Excluded rows` sheet carries the same error code the import would report. The Task 2 e2e's 1,042 / 860 assertions are the proof the two agree.
- A source row's id everywhere (Changes, Excluded rows, Dates to confirm, `date-corrections.xlsx`) is the triple `file`, `sheet`, `row` (1-based Excel row number).

- [ ] **Step 1: Move the converter** to `scripts/pilot/{read,convert}.ts` with no behaviour change; repoint `imports-pilot.e2e-spec.ts`; run it — `PILOT COUNTS` unchanged.
- [ ] **Step 2: Failing unit tests** (`scripts/pilot/*.test.ts`), with small in-memory workbooks:
  - `convert: a '-' in pieces per box becomes blank and is listed in Changes`;
  - `convert: an empty description takes the code as name and TBC as unit, both listed`;
  - `convert: a row the pipeline would refuse (quantity 0) is excluded with INVALID_VALUE and is not in the template`;
  - `dates: a Date cell on day ≤ 12 differing from its month is listed in Dates to confirm with both readings, and imported as stored`;
  - `dates: date-corrections.xlsx applies a confirmed date and lists the change`;
  - `elements: proposal maps 'Slab' and 'slab ' to 'slab', 'columns' to 'column' when 'column' occurs; applying a confirmed file rewrites the element and lists each change`;
  - `mappings: a confirmed file with a blank row, a lower-case code, an unknown code and a duplicate source text applies the good rows, upper-cases the code, and lists the unknown and the duplicate as refused with reasons` (Review Focus 2);
  - `transfers: parses a FROM X TO Y block with header row NO/DATE/ITEM/QUATITY/UNIT/PAGE into register rows, trimming the doubled spaces in 'FROM  WILMA TO DIVINE'`;
  - `transfers: the proposal's best match for 'STEEL  d10' is a directory item whose normalised tokens contain 'steel' and 'd10', score in (0,1]`.
- [ ] **Step 3: Run, see them fail.**
- [ ] **Step 4: Implement** `transfers.ts`, `mappings.ts`, `report.ts`, `index.ts`, `migrate-pilot.ts` (CLI flags `--source`, `--mappings`, `--out`, `--as-of`; defaults `docs/source`, `docs/source/mappings`, `out/pilot`, now). Token-overlap score: Jaccard over upper-cased alphanumeric tokens with `PIP`→`PIPE` style suffix tolerance not required — plain Jaccard.
- [ ] **Step 5: Integration test** `migrate-pilot.e2e-spec.ts` (api e2e config, no DB needed): runs `runMigration` on the real `docs/source` with `asOf` pinned; asserts the four templates exist, items template has 647 rows, report `Summary` totals equal the counts the M4b spec measures (OSTREA kept 1,042; SYMPHONY kept 860), and two runs produce identical `summary.json` and identical template cell values.
- [ ] **Step 6: Run unit + the new e2e; PASS. Run `pnpm --filter @raseed/api pilot:migrate` once by hand and open the report's Summary in the task report.**
- [ ] **Step 7: Commit** `feat(api): pilot migration script with data quality report and mapping proposals`.

## Task 3: Load the pilot into a staging tenant

**Files:**
- Create: `apps/api/scripts/load-pilot.ts` (CLI), `apps/api/scripts/pilot/load.ts`
- Modify: `apps/api/package.json` (`"pilot:load": "tsx scripts/load-pilot.ts"`)
- Test: `apps/api/test/load-pilot.e2e-spec.ts`

**Interfaces:**
- Consumes: Task 2's `out/pilot/` files and `summary.json`; the public HTTP API only.
- Produces: `loadPilot(opts: { baseUrl: string; outDir: string; companyName: string; ownerEmail: string; ownerPassword: string; storesManagerEmail: string; storesManagerPassword: string; platformAdmin?: { email: string; password: string; months: number } }): Promise<LoadResult>` using global `fetch`, where `LoadResult = { companyId: string; projects: Record<string, string>; jobs: { file: string; status: 'COMMITTED'; rows: number; negatives: number }[]; activatedUntil: string | null }`.
- Flow: `POST /auth/signup` (company + MANAGEMENT owner, BASIC trial) → if the plan's project limit is below 3, switch plan during the trial (`POST /billing/plan`, free, D-048) → `POST /projects` for OSTREA, SYMPHONY, PAVO → `POST /users` for a STORES_MANAGER → log in as the stores manager (a different user, so the owner's session is untouched) → upload `items.xlsx`, then each movements file with its project id → `POST /imports/:id/commit`, with `acceptNegative: true` and the job's `negativeKey` when it has `NEGATIVE_BALANCE` warnings (D-042), printing the count. Any job not VALIDATED stops the load: the issue report is downloaded to `outDir/<file>.issues.xlsx` and the CLI exits 1. Read the controllers for exact bodies; `test/imports-pilot.e2e-spec.ts` shows the multipart shape.
- Before writing anything, it refuses with `PILOT_COMPANY_EXISTS` (a script error, not an API code) if signup reports the company or email already exists (Review Focus 1) — check how signup refuses a duplicate and map that.
- Staging stays usable past the 7-day trial (amendment A5: M6-h ends a trial straight in READ_ONLY): with `platformAdmin` given, it logs in to `/platform` and records a manual payment for `months` months of the current plan, so the company is ACTIVE; `activatedUntil` is the new period end. Without it, the CLI prints the trial end date, after which the tenant is READ_ONLY.
- CLI: flags `--url` (default `http://localhost:3000`), `--out`, `--company`; secrets only from env `PILOT_OWNER_EMAIL`, `PILOT_OWNER_PASSWORD`, `PILOT_SM_EMAIL`, `PILOT_SM_PASSWORD`, optional `PILOT_PLATFORM_EMAIL`, `PILOT_PLATFORM_PASSWORD`, `PILOT_ACTIVATE_MONTHS`; passwords are never printed.

- [ ] **Step 1: Failing e2e** `load-pilot.e2e-spec.ts` (clock pinned as in the pilot spec): start the test app listening on an ephemeral port, run Task 2's `runMigration` into a temp dir, then `loadPilot` with a platform admin created by the test helper; assert 647 items, three projects, OSTREA 1,042 and SYMPHONY 860 movements, PAVO's count equal to its template's rows, every job COMMITTED, the subscription ACTIVE with `activatedUntil` set; a second `loadPilot` with the same company and owner rejects with `PILOT_COMPANY_EXISTS` and the company count is unchanged.
- [ ] **Step 2: Run, see it fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the spec; PASS.** (The by-hand run against a real server happens in Task 6's smoke script, never against a `pnpm dev` server.)
- [ ] **Step 5: Commit** `feat(api): load the pilot templates into a staging tenant through the import centre`.

## Task 4: Hardening

**Files:**
- Modify: `apps/api/src/config/env.ts` (+ its test)
- Modify: `apps/api/src/common/configure-app.ts` (helmet options), request logging middleware if missing
- Modify: `apps/api/src/platform/full-export.service.ts`, `apps/api/src/platform/platform-auth.guard.ts`
- Modify: `apps/web/vite.config.ts` (`build.sourcemap: false`, explicit)
- Test: `apps/api/src/config/env.test.ts`, `apps/api/test/security-headers.e2e-spec.ts`, `apps/api/test/platform-full-export.e2e-spec.ts` (existing), `apps/web/src/pwa/pwaConfig.test.ts` (or a new build-config test)

**Interfaces:**
- Produces: `getEnv()` in `NODE_ENV=production` additionally refuses (all listed together, Review Focus 3): any of `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `PLATFORM_JWT_SECRET` containing `dev-only` or shorter than 32; two of them equal; `TRUST_PROXY` = 0; `PUBLIC_WEB_URL` or any `CORS_ORIGINS` entry not `https://`, except an `http://` URL whose host is exactly `localhost` or `127.0.0.1` (amendment A3: the staging smoke test runs the production image at `http://localhost:8080`; a real deploy has no localhost origin); any `*DATABASE_URL` missing `connection_limit` on the app URL; `PAYMENT_PROVIDER=fake` (already refused — keep the test).
- Full export: rows streamed to the workbook with exceljs's streaming `WorkbookWriter` and fetched in id-ordered pages of 1,000 instead of one IN-list; `maxRowsPerSheet` becomes a `readonly` constant; the platform guard selects only `id`, `active`, `tokenVersion` (no `passwordHash`).

- [ ] **Step 1: Failing tests:** env refusals (one test per rule plus `lists every problem at once`); `security-headers`: a GET returns `x-request-id`, `strict-transport-security`, `x-content-type-options: nosniff`, no `x-powered-by`; a 500 from a probe route logs a line with the request id and without the request body or `authorization` value (capture the logger); full export of a company with 2,500 movements produces the same row count as before with `maxRowsPerSheet` frozen (`Object.isFrozen` or a TS `readonly` + a test that the value cannot be reassigned at runtime); web: the production build config has `sourcemap: false`.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.** Audit the current request logger first (`grep -rn requestId apps/api/src`); extend rather than replace it.
- [ ] **Step 4: Run `pnpm --filter @raseed/api test`, the touched e2e specs, `pnpm --filter @raseed/web test`; PASS.**
- [ ] **Step 5: Commit** `feat: production env guard, security headers, streamed full export, no web source maps`.

## Task 5: Performance pass

**Files:**
- Create: `apps/api/test/perf/perf.e2e-spec.ts`, `apps/api/jest-perf.config.js`
- Modify: `apps/api/package.json` (`"test:perf": "jest --config jest-perf.config.js --runInBand"`); `apps/api/prisma/schema.prisma` + a migration only if the measurement demands an index
- Test: the perf spec itself

**Interfaces:**
- Produces: `pnpm --filter @raseed/api test:perf`, excluded from the normal e2e config, printing `PERF movement-save p95=…ms` and `PERF item-card-10k=…ms`.

- [ ] **Step 1: Write the perf spec.** Seed one item with 10,000 movements in one project through the ledger fixture (`test/helpers/ledger-fixture.ts`) or bulk SQL as the owner role followed by the valuation replay the app would do; then (a) 200 sequential `POST /movements` receipts/issues on a second item, measure each round trip, assert p95 < 500 ms; (b) `GET` the item card for the 10k item (full range, the default page the web requests) 5 times, assert the median < 2,000 ms; (c) the item card PDF for the same item, recorded only, no assertion — reports refuse more than 5,000 rows by design (D-032), so a refusal is the expected answer at 10k and is recorded as such; also time a filtered 4,000-row range.
- [ ] **Step 2: Run it.** If both pass, record the numbers. If either fails, `EXPLAIN ANALYZE` the slow query (log it in the task report), add the index or fix the query, and add a migration (with drift check). Consider `CREATE INDEX CONCURRENTLY` notes from M5 M-6 in `docs/OPERATIONS.md` rather than changing the shipped migration.
- [ ] **Step 3: Run until both assertions pass; run the normal api e2e for any touched area.**
- [ ] **Step 4: Commit** `test(api): performance spec for the §13 targets` (+ `perf:` fixes if any).

## Task 6: Production images, Railway config and the staging smoke test

**Files:**
- Create: `apps/api/Dockerfile`, `apps/web/Dockerfile`, `apps/web/Caddyfile`, `.dockerignore`
- Create: `apps/api/railway.json`, `apps/web/railway.json`
- Create: `docker/provision-roles.sql` (parameterised by psql variables; created from `init-db.sql`'s role section for one database), keeping `init-db.sql` for local dev
- Create: `docker-compose.staging.yml`, `scripts/staging-smoke.sh` (it runs `pilot:migrate` on the host, then `load-pilot` against the web origin `http://localhost:8080/api` with a platform admin created by `node dist/scripts/create-platform-admin.js` in a one-off API container)
- Create: `docs/DEPLOY-RAILWAY.md`
- Modify: `apps/api/src/health/health.controller.ts` only if it lacks a DB check (readiness must fail when the DB is unreachable)

**Interfaces:**
- API image: multi-stage on `node:24.17-bookworm-slim`; pnpm 9.12 via corepack; `pnpm install --frozen-lockfile`, build shared + api, `pnpm deploy --filter @raseed/api --prod` into the runtime stage; Prisma client generated in the image; Chromium installed with `npx playwright-core install --with-deps chromium` plus `fonts-noto-core` (Arabic); runs as `node`; `CMD ["node","dist/main.js"]`; `PORT` from env. `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright` set at build and run time, the directory readable by `node`. Tools in the image (amendment A2): `pnpm deploy --prod` drops dev dependencies, so move `prisma` (6.1.0, already pinned) to `dependencies`, and compile `scripts/create-platform-admin.ts` and `scripts/load-pilot.ts` (+ `scripts/pilot/`) to `dist/scripts/` with a `tsconfig.scripts.json`, run as `node dist/scripts/<name>.js` — no `tsx` or `dotenv-cli` at runtime (env comes from the platform). `migrate-pilot` reads `docs/source`, which is not in the image: run it on a workstation and point `load-pilot --url` at the deployment. Railway pre-deploy: `node_modules/.bin/prisma migrate deploy` — the schema's `directUrl = env("MIGRATION_DATABASE_URL")` already routes migrations to the owner role, so no override is needed.
- Web image: build stage runs `pnpm --filter @raseed/web build`; runtime `caddy:2-alpine` with the `dist` and `Caddyfile`. Caddyfile: `:{$PORT}`; `handle_path /api/*` → `reverse_proxy {$API_UPSTREAM}` (Railway private address, e.g. `api.railway.internal:3000`) ; Caddy (v2.5+) REPLACES an incoming `X-Forwarded-For` unless the peer is a trusted proxy, which would record Railway's edge address on every audit row and rate-limit bucket (amendment A4). So the global block sets `servers { trusted_proxies static 0.0.0.0/0 ::/0 }` (the web service is reachable only through Railway's edge) and Caddy appends the edge's address; the API then runs with `TRUST_PROXY=2` (Caddy + edge) and Express takes the client address the edge recorded, ignoring any forged prefix; everything else `root * /srv`, `try_files {path} /index.html`, `file_server`; `Cache-Control: no-cache` on `/index.html`, `/sw.js`, `/registerSW.js`, `/manifest.webmanifest`; `public, max-age=31536000, immutable` on `/assets/*`. TRUST_PROXY on Railway behind Caddy is 2 (Railway edge + Caddy): state it in the runbook and update `.env.example`'s comment (which says 1). The compose stack also runs `TRUST_PROXY=2`, with curl playing the edge.
- `provision-roles.sql`: `CREATE ROLE raseed_owner … PASSWORD :'owner_password'` etc. for the four roles, schema ownership, CONNECT grants and default privileges, for the database it is connected to; idempotent (skip a role that exists, via `\gexec` or a DO block that checks `pg_roles`).
- `staging-smoke.sh`: `docker compose -f docker-compose.staging.yml up -d --build --wait`; runs provisioning, migrations (one-off API container), `pilot:migrate` + `pilot:load` (one-off container with `out/` mounted, or the host against the published DB port); then through the **web** origin (`http://localhost:8080`): `GET /` 200 HTML with `no-cache`; `GET /some/spa/path` 200 HTML; `GET /api/health` 200 JSON; `GET /api/does-not-exist` 404 JSON (not HTML); `GET /assets/<first asset>` has `immutable`; login as the pilot owner via `POST /api/auth/login` sending `X-Forwarded-For: 203.0.113.7` (curl as the edge), then make one audited change the same way and assert its audit row's `ip` is `203.0.113.7` (amendment A4 — read through the audit log API or `psql`); an Arabic item-card PDF via the API returns `application/pdf` > 10 KB. Exits non-zero on the first failure, and `docker compose down -v` on exit.

- [ ] **Step 1: Write `staging-smoke.sh` first** (it is this task's test); run it — fails (no images).
- [ ] **Step 2: Write the Dockerfiles, Caddyfile, compose file, provisioning SQL.**
- [ ] **Step 3: Run the smoke script until it passes end to end.** Record image sizes and the run log in the task report.
- [ ] **Step 4: Write `docs/DEPLOY-RAILWAY.md`:** create project; add Postgres; run `provision-roles.sql` once as `postgres` with generated passwords; services `api` (root `apps/api/railway.json`, Dockerfile path) and `web`; every env var with where its value comes from (the list in `docs/OPERATIONS-M6.md` plus `MIGRATION_DATABASE_URL`, `API_UPSTREAM`, `TRUST_PROXY=2`, `CORS_ORIGINS`/`PUBLIC_WEB_URL` = the web domain); first deploy; `platform:create-admin`; Paystack webhook URL `https://<web domain>/api/billing/webhooks/paystack`; loading the pilot into staging; rollback (redeploy previous image; migrations are forward-only, restore per `docs/OPERATIONS.md`).
- [ ] **Step 5: Commit** `feat: production images, Railway config and a staging smoke test`.

## Task 7: Backup, restore and the operations doc

**Files:**
- Create: `docs/OPERATIONS.md` (supersedes and absorbs `docs/OPERATIONS-M6.md`; leave a one-line pointer in the old file)
- Create: `scripts/backup.sh`, `scripts/restore.sh`, `scripts/backup-restore-drill.sh`

**Interfaces:**
- `backup.sh <DATABASE_URL_superuser> <out.dump>`: `pg_dump --format=custom` of the whole database (schema + data + policies + grants), via the `postgres:16` image so the client version matches.
- `restore.sh <superuser URL of an EMPTY database> <in.dump>`: runs `provision-roles.sql` first if the roles are missing (Review Focus 5), then `pg_restore --exit-on-error`, then verifies `SELECT count(*)` on companies, movements and audit_logs and prints them.
- `backup-restore-drill.sh`: against the local docker Postgres — create a scratch DB from the dev DB's backup, restore, compare per-table row counts for every table in `public` with the source, and confirm RLS is still FORCED on each tenant table (`relforcerowsecurity`); drop the scratch DB.

- [ ] **Step 1: Write the drill script** (the test); run it — fails (no backup/restore scripts).
- [ ] **Step 2: Write `backup.sh` and `restore.sh`.**
- [ ] **Step 3: Run the drill after Task 3's pilot load on the dev DB; PASS; paste the count table into the task report.**
- [ ] **Step 4: Write `docs/OPERATIONS.md`:** roles and env (from OPERATIONS-M6); Railway backups (enable on the Postgres volume, retention, how to restore from the Railway console); the on-demand `pg_dump` before every migration deploy; restore procedure step by step with the drill as proof; `CREATE INDEX CONCURRENTLY` guidance for large tables; platform-admin CLI; log fields; the perf targets and how to re-run `test:perf`.
- [ ] **Step 5: Commit** `docs: operations runbook with a drilled backup and restore`.

## Task 8: Close-out

**Files:**
- Modify: `HANDOVER.md` §17 (tick "No copyable file (SaaS)" with its residue paragraph: no business logic or formulas in the client; production bundle without source maps; data leaves only through role-checked exports refused in READ_ONLY; a browser can always save what it shows — same residue as M6-j), `docs/DECISIONS.md` (D-056 onward for decisions this milestone made), `docs/AGENT-HANDOVER.md`, CI (`.github/workflows/ci.yml`: add a job that builds both Docker images — no push — and keeps `test:perf` out of CI)
- Create: `docs/M7-CLOSEOUT.md` (suites table, delivered, rulings M7-a…i and execution rulings quoted in full, "Owed to you": the Railway login and secrets, the mapping files and date confirmations from the quality report, the 194 units; known gaps; deferred)

- [ ] **Step 1: Run every CI step locally** (read `ci.yml`, run its commands), plus the smoke script and the drill.
- [ ] **Step 2: Write the docs.**
- [ ] **Step 3: Commit** `docs: M7 close-out` and push the branch; open the PR "M7: pilot migration, hardening, deployment".

## Task 9 (added 2026-12-04, owner decision): local staging behind a Cloudflare tunnel

The owner chose to run client testing on the local production stack exposed through a free Cloudflare quick tunnel, and to deploy to Railway only when shipping (Ruling M7-j). Runs after the final-review fix wave, before Task 8.

**Files:**
- Create: `scripts/staging-up.sh`, `scripts/staging-down.sh`
- Modify: `docker-compose.staging.yml` only if needed (e.g. a host port for the tunnel), `docs/OPERATIONS.md` (a "Local staging for client review" section), `.gitignore` if the state dir is not already under `out/`

**Interfaces:**
- `staging-up.sh` (bash, `set -euo pipefail`):
  1. State lives in `out/staging/` (git-ignored): `secrets.env` (mode 600) generated ONCE on first run (JWT secrets, role passwords, platform admin, pilot owner credentials) and reused after, so restarts keep logins and data.
  2. Starts `cloudflared tunnel --url http://localhost:8080` (quick tunnel, no account) in the background, logs to `out/staging/cloudflared.log`, waits for and parses the `https://<random>.trycloudflare.com` URL, writes it to `out/staging/url`. If `cloudflared` is missing, prints the install command (`winget install --id Cloudflare.cloudflared`) and exits 1.
  3. Brings the `raseed-staging` stack up with `PUBLIC_WEB_URL` and `CORS_ORIGINS` = the tunnel URL (the API is recreated when the URL changes, since a quick tunnel's URL changes per run), `TRUST_PROXY=2` (Cloudflare edge → cloudflared/host → Caddy; verify, see below), reusing the persistent volume — never `down -v`.
  4. First run only (marker `out/staging/loaded`): provision roles, release (migrate + plan seed), create the platform admin, run `pilot:migrate` on the host and `load-pilot` through the tunnel URL's `/api` with the platform admin so the company is ACTIVE for 3 months.
  5. Prints the URL, the owner and stores-manager login files' paths (never the passwords), and how to stop.
- `staging-down.sh`: stops the tunnel and `docker compose -p raseed-staging stop` (keeps data). `--destroy` additionally runs `down -v` and deletes `out/staging/` after a typed confirmation.
- IP check: after start, one audited request through the tunnel URL with a forged `X-Forwarded-For: 198.51.100.9`; print the recorded audit IP and warn loudly if it is the forged value or a private/Cloudflare address (then TRUST_PROXY needs adjusting — say which way).

- [ ] **Step 1:** run `staging-up.sh` with no scripts present → fails; write the scripts.
- [ ] **Step 2:** run `staging-up.sh`; through the printed https URL: `/` 200 HTML, `/api/health` 200, owner login works, the item card PDF (Arabic) downloads, the IP check prints the workstation's public IP. Run `staging-down.sh`, then `staging-up.sh` again: same data, owner can still log in, new URL works.
- [ ] **Step 3:** `docs/OPERATIONS.md` section; commit `feat: local staging behind a Cloudflare tunnel for client review`.
