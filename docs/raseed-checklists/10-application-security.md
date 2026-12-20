# 10 Application Security

Reference: OWASP Top 10 (2025), OWASP API Security Top 10 (2023), OWASP ASVS Level 2.

*M14 (2026-12-14, branch `m14-checklists-08-10`, record in `docs/M14-CLOSEOUT.md`): each done item carries an "M14 evidence" pointer (a `file:symbol`, a test name or a D-number; paths under `apps/api/` unless they start with another top folder). Items marked "(audit-10)" were found already done when the code was read for the M14 audit (`.superpowers/sdd/2026-12-13-m14-checklists-08-10/audit-10.md`). **[owner]** items need the owner on production or a decision; items marked "M14 close-out" are run by the controller at the end of M14 (ZAP baseline, audit and gitleaks output, the security review) and recorded there. Threat model: `docs/THREAT-MODEL.md`.*

## Input and output [v1]
- [x] Zod validation on every endpoint (body, query, params), shared schemas from `packages/shared`
  - M14 evidence (`42651ce`): `src/common/pipes/zod-validation.pipe.ts` `ZodValidationPipe` on every argument; `test/validation-coverage.e2e-spec.ts` "every body, query and param argument has a zod pipe" reads Nest's route-argument metadata for every route, allowlists the four manual parses by name (import upload, report files, sync batch, the raw webhook body), and a planted unvalidated route proves it fails. It found `UpdateCompanyPipe` was not a zod pipe (now a subclass).
- [x] Unknown fields stripped or rejected (no mass assignment of `companyId`, `role`, `unitCost`, `voided`)
  - M14 evidence (`2cea066`): zod strips by default (no `.passthrough()` anywhere); `src/company/company.service.ts` `update` writes only named fields (`settingsOf`); `EditRequestsService` stores the parsed replacement, not the raw body. Test: `test/mass-assignment.e2e-spec.ts` (`companyId`, `role`, `unitCost`, `voided`, `id`, `createdById`, `plan`, `status`, `exportUsed` on issue, company, item, user, locale, project and edit-request writes; the stored rows are unchanged).
- [x] String length, numeric range, and array size limits on every field
  - M14 evidence (`b9de4b3`): the four unbounded fields audit-10 found are capped in `packages/shared` (`receiveTransferSchema.lines` 100, asset `serialNumbers` elements 100, asset assign `qty` `ASSET_TOTAL_QTY_MAX`, `timezone` 64); every other input was already bounded (audit-10). Tests: `packages/shared/src/schemas/m2.test.ts`, `m3a.test.ts` (one boundary each).
- [x] Request body size limit at the HTTP layer
  - M14 evidence (audit-10, `2cea066`): Nest's 100 KB default; `SYNC_COMMANDS_BODY_LIMIT` 2 MB and `WEBHOOK_BODY_LIMIT` 100 KB (`src/common/configure-app.ts`); multer `IMPORT_MAX_FILE_BYTES` 5 MB. Tests: `test/mass-assignment.e2e-spec.ts` (a 150 KB body on `PATCH /me/locale` is 413 `REQUEST_TOO_LARGE`), `test/sync.e2e-spec.ts`, `test/imports-upload.e2e-spec.ts`.
- [x] React escaping relied on; no `dangerouslySetInnerHTML` with user data
  - M14 evidence (audit-10, `7875907`): no `dangerouslySetInnerHTML`, `innerHTML` or `document.write` in `apps/web`; `apps/web/eslint.config.mjs` has `react/no-danger: error` (since M18, D-164; it was `apps/web/.eslintrc.cjs`).
- [x] Prisma parameterization used; any raw SQL uses tagged templates, never string building
  - M14 evidence (audit-10, `7875907`): `apps/api/src` uses only tagged-template `$queryRaw`/`$executeRaw`; `apps/api/eslint.config.mjs` bans `$queryRawUnsafe`, `$executeRawUnsafe` and `Prisma.raw` under `src` (since M18, D-164; it was `apps/api/.eslintrc.cjs`).

## PDF rendering (Playwright + Chromium) [v1]
- [x] User content (item names, notes, supplier names) HTML-escaped in templates
  - M14 evidence (audit-10): `src/reports/pdf/report.template.ts` `escapeHtml` on every value through `renderReportHtml`. Tests: `report.template.test.ts`, and `test/pdf-ssrf.e2e-spec.ts` (an item named like an `<img>` is inert even rendered unguarded).
- [x] Chromium page has JavaScript disabled for rendering, or templates contain no user-controlled script contexts
  - M14 evidence (audit-10): `src/reports/pdf/browser-pool.ts` `BrowserPool` renders in `newContext({ javaScriptEnabled: false, offline: true })` (D-033, D-115); the script variants of the SSRF spec fire only with JavaScript on.
- [x] All network requests from the rendering page blocked except local fonts/assets (request interception), preventing SSRF to internal services or cloud metadata
  - M14 evidence (`9895154`, `894c7e7`, D-115): two guards, the `page.route` that aborts all but `data:` and an `offline: true` context. The real-Chromium spec found the route alone let `<link rel=prefetch>` out; it is now fixed. Test: `test/pdf-ssrf.e2e-spec.ts` (17 variants plus 4 nested in `data:` and `srcdoc` documents, a local proxy tap, a positive control; each guard removed alone fails it).
- [ ] Rendering runs with a timeout, memory limit, and in a job queue, not inline in the request — *2026-12-18 audit: PARTIAL; timeout, concurrency and per-company caps exist; no job queue or memory cap by D-111.*
  - M14 evidence (`52b535c`, D-111): a 20 s render timeout and a 20 s slot wait (`PDF_TIMEOUT_MS`, `queueTimeoutMs`), a wedged browser killed, `REPORT_MAX_ROWS`, the render after the commit with no database connection held (D-033), and since M14 at most one render per company (`PdfLimits.perCompany`; `browser-pool.test.ts` "one company cannot hold every slot").
  - **Not built by decision (D-111):** rendering stays in the request, not a job queue, and Chromium has no memory cap beyond the service's. A queue is deferred until renders get longer or instances many.
  - M19 (owner answer Q-gate, D-187): counts as met for checklist 23's pilot gate.
- [x] Chromium kept updated (security patches)
  - M14 evidence (`9895154`, D-115): `.github/dependabot.yml` proposes `playwright-core` and `@playwright/test` minors and patches as one `playwright` group (majors held); `test/playwright-version.test.ts` fails unless the `apps/api/Dockerfile` Chromium install, the API's `playwright-core` and the root `@playwright/test` agree.

## File uploads (Excel import, item images) [v1]
- [x] Size limits enforced before parsing
  - M14 evidence (audit-10): multer `limits.fileSize` = `IMPORT_MAX_FILE_BYTES` (5 MB) in `src/imports/imports.controller.ts`, before `loadWorkbook`; the read-only gate answers before the body is read (D-049). Tests: `test/imports-upload.e2e-spec.ts` (a 6 MB file is 413), `test/subscription-readonly.e2e-spec.ts`.
- [x] File type checked by content (magic bytes), not extension or MIME header
  - M14 evidence (audit-10): `src/imports/workbook/read-workbook.ts` `loadWorkbook` checks the `PK` magic and needs exceljs to load it; the MIME type is never read. Test: `test/imports-upload.e2e-spec.ts` (a `.txt` is 422 `IMPORT_FILE_INVALID`).
- [x] Excel parsed with row and column limits; protects against zip bombs (xlsx is a zip)
  - M14 evidence (`e983573`, `2fd09a9`, D-112, ruling M14-j; closes M4B gap A2): `src/imports/workbook/zip-limits.ts` `checkZipLimits` inflates every entry with `zlib.createInflateRaw` and counts real bytes before exceljs loads the file (50 MiB in all, 100:1 per entry past 1 MiB, 10,000 entries, overlapping entries refused); then at most 200 columns in any sheet and 5,000 rows. Refusals are `IMPORT_TOO_LARGE` with `details.reason`. Tests: `src/imports/workbook/read-workbook-limits.test.ts` (bombs with lying headers, a 1 GB entry, the ratio boundary, other writers' zip shapes as positive controls), `test/imports-upload.e2e-spec.ts` (the bomb and a 201-column upload, no job created).
- [x] Uploaded files stored outside the web root in private object storage, keyed by `companyId`
  - N/A: no uploaded file is stored. Multer `memoryStorage()`; the buffer is parsed and dropped, and only the parsed cells are kept in `import_jobs.rows` under RLS. There is no object storage.
- [x] Downloads served via short-lived signed URLs after authorization
  - N/A: there is no object storage. Every file (report PDF and xlsx, templates, issue reports, the D-053 export) is streamed by an authenticated handler behind the tenant guard, roles and the subscription gate, with `Cache-Control: no-store`.
- [x] Images re-encoded server-side (strips metadata and payloads)
  - N/A: there is no image upload. Item `imageUrl` is a typed http(s) string the server never fetches and the web never renders (audit-10).

## Exports [v1]
- [x] CSV/Excel formula injection prevented: cells starting with `=`, `+`, `-`, `@`, tab, or carriage return are prefixed or stored as text
  - M14 evidence (`9895154`, ruling M14-l): there is no CSV writer; all four xlsx writers write user text as typed string cells, never formulas (`src/reports/excel.renderer.ts` `cellValue`, `src/imports/workbook/write-issues.ts` `cellValue`, `src/imports/workbook/write-template.ts`, `src/platform/full-export.service.ts` `writeWorkbook`). No `'` prefix: the issue report is re-uploaded and a prefix would corrupt it. Test: `test/xlsx-formula-injection.test.ts`.
- [x] Exports include only data within the caller's scope
  - M14 evidence (audit-10): the `.pdf` and `.xlsx` routes call the same `ReportsService.run` as the JSON route (D-030, D-031); the item card reads as the JSON card; the full export runs in the tenant transaction (D-053). Tests: `test/reports.e2e-spec.ts`, `test/tenancy-generated.e2e-spec.ts`, `test/platform-export.e2e-spec.ts`.

## HTTP security
- [x] helmet configured: HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors 'none'`
  - M14 evidence (`9895154`, D-115, ruling M14-k): the API's helmet (`src/common/configure-app.ts`) sends `X-Frame-Options: DENY` and CSP `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, HSTS 1 year with includeSubDomains, nosniff and `no-referrer`; the web origin's Caddy headers (`apps/web/Caddyfile`, `apps/web/security-headers.ts`) were already HSTS, nosniff, DENY, `strict-origin-when-cross-origin` and CSP `frame-ancestors 'none'`. Tests: `test/http-security.e2e-spec.ts` (exact values on a 200, 404 and 401), `apps/web/security-headers.test.ts`. HSTS preload is not set: an owner item.
- [x] Content-Security-Policy for the web app: `default-src 'self'`, no `unsafe-inline` scripts, `connect-src` limited to the API origin and payment provider, `object-src 'none'`, `base-uri 'self'` — evidence: `apps/web/security-headers.ts`, `apps/web/Caddyfile`, `apps/web/public/locale-boot.js`; enforced in the browser suite (`e2e/fixtures.ts`, self-check `e2e/csp-fixture.spec.ts`) and in `scripts/staging-smoke.sh`; commits `5b0de0a`, `85bdb75`, `95b8391`; D-081. `connect-src` is `'self'` plus Sentry's EU ingest; Paystack checkout is a top-level navigation, which CSP does not restrict.
- [x] CORS allowlist of exact origins; credentials only for those origins
  - M14 evidence (audit-10): `src/common/configure-app.ts` `enableCors` with `CORS_ORIGINS` (exact origins; production refuses non-https). Tests: `test/http-security.e2e-spec.ts` (a listed origin with credentials; an unlisted one refused; preflights).
- [x] API responses `Cache-Control: no-store`
  - M14 evidence (audit-10, M13 `8143635`): `noStoreByDefault` in `src/common/configure-app.ts`, ETag off. Test: `test/http-security.e2e-spec.ts` "authenticated API responses are Cache-Control: no-store and carry no ETag".
- [x] TLS everywhere; HTTP redirects to HTTPS — *2026-12-18 audit: `docs/runbooks/release-qa.md` item 23 records the live check after the release: HTTP to HTTPS 301, `www` 301 to the apex with path and query kept. Internal Railway hops stay plain (THREAT-MODEL section 7).*
  - M14 note (audit-10): TLS ends at Railway's edge (`apps/web/Caddyfile` `auto_https off`); HSTS is sent on both origins. Not in the repo: proof that `http://raseedstock.com` redirects. **[owner]:** confirm `http://raseedstock.com/` and `http://www.raseedstock.com/` answer 301/308 to https and record it in `docs/DEPLOY-RAILWAY.md`. The private-network hops (web to API, API to Postgres) are plain inside Railway's network (`docs/THREAT-MODEL.md` section 7).

## Rate limiting and abuse
- [x] Global rate limit per IP and per user; stricter on auth, signup, reset, import, export, and sync
  - M10 evidence, partly done (`db5fd64`, `069e93a`, `24a07f2`, D-085, D-086): the throttle store is Postgres and shared by every API instance, and sign-in has a per-account limit on top of the per-IP one (`test/pg-throttler-storage.e2e-spec.ts`, `test/auth-account-lock.e2e-spec.ts`). **Still open:** no global per-user limit, and none on import, export or sync.
  - M14 evidence (`52b535c`, `f315797`, D-111, ruling M14-i): `src/common/user-throttler.guard.ts` `UserThrottlerGuard`, a second guard with its own buckets: `user` 600/60 s on every signed-in tenant route, `sync` 60/60 s and `import` 20/10 min per user, `export` 30/60 s per company (`src/common/throttle/tenant-throttle.ts` `TenantRateLimit`). **Scope as built:** per IP on the public pre-auth routes only (login, signup, reset, verify, public plans); signed-in routes are keyed per user or company and never per IP, because a site office's phones share one NAT address. Test: `test/tenant-throttle.e2e-spec.ts` (each bucket's N+1th call is 429; "two users behind one IP each get their own user bucket"; sign-in is not charged to the new buckets; the route inventory of tagged routes).
- [ ] Signup abuse controls (CAPTCHA/Turnstile, email/phone verification) to stop fake trial farming — *2026-12-18 audit: PARTIAL; email verification, one trial per mailbox, disposable-domain refusal and per-IP throttle exist (D-090, D-095); no CAPTCHA or phone check by Ruling M11-b.*
  - M11 evidence, partly done (`e92d880`, `58aad4b`, D-090, `test/email-verification.e2e-spec.ts`): an unverified signup gets a 3-day trial and verifying the email restores 7 days; the per-IP signup throttle stays. **Still open:** no CAPTCHA (Ruling M11-b; revisit if the platform console shows farming), and no phone verification (D-094: signup now requires an email, so only owners who signed up phone-only before that keep 3 days).
  - D-095 (2026-12-12): one trial per mailbox (UNIQUE `companies."signupEmailKey"`: plus-tags on every domain and Gmail dots/googlemail.com count as one address, a variant is `EMAIL_TAKEN`; no backfill, so pre-change owners can reuse a variant once) and throwaway domains refused with `DISPOSABLE_EMAIL` (vendored CC0 list, refreshed quarterly, checklist 24). Evidence: `test/auth.e2e-spec.ts` "one mailbox, one trial". Custom-domain catch-all mailboxes are not covered.
  - M14: unchanged. No CAPTCHA by decision (Ruling M11-b); the owner watches the platform console.
  - *2026-12-18 close-out: counts as met (M11-b, D-190): no CAPTCHA or phone check by decision.*
- [x] Expensive endpoints (reports, exports) limited per tenant
  - M14 evidence (`52b535c`, D-111): the `export` bucket is keyed by company (30 per 60 s across every `.pdf` and `.xlsx` route), and `BrowserPool` gives one company at most one of the two render slots. Tests: `test/tenant-throttle.e2e-spec.ts` (company A refused across two users and three routes, company B served), `src/reports/pdf/browser-pool.test.ts`, `test/reports.e2e-spec.ts` (five concurrent requests from one company render one at a time).

## Secrets and configuration
- [x] Secrets in Railway environment variables; validated at boot with Zod (app refuses to start on missing/invalid config)
  - M10 note (`dd47624`, `1c834b3`, D-088): `PLATFORM_MFA_KEY` joins the boot guard, which refuses a missing, wrong-length or development-placeholder key in production (`src/config/env.test.ts`, `test/boot-guard.e2e-spec.ts`).
  - M14 evidence (audit-10, `b4dbf75`): `src/config/env.ts` `envSchema` and `productionProblems`, run before Nest starts; M14 adds `TENANT_MFA_KEY` (required in production, 32 bytes, not a placeholder, different from `PLATFORM_MFA_KEY`), the argon2 parameters and the rate limits. Tests: `src/config/env.test.ts`, `test/boot-guard.e2e-spec.ts`.
- [x] No secrets in the repo, client bundle, logs, or error responses
  - M14 evidence (audit-10): gitleaks over the full history on every PR (`.github/workflows/secrets.yml`, D-092); the only client env read is the public Sentry DSN; `src/common/logging/pino-options.ts` `buildPinoHttpOptions` redacts authorization, cookies and bodies; errors render codes only (below). Tests: `test/security-headers.e2e-spec.ts` (a 500 logs neither body nor authorization), `test/tenant-mfa.e2e-spec.ts` and `test/platform-mfa.e2e-spec.ts` `logs`.
- [x] Separate secrets per environment
  - M14 evidence (audit-10): local stacks generate their own secrets each run (`scripts/lib/staging.sh`); development placeholders contain `dev-only` and the production boot guard refuses them. The code cannot see two environments sharing a value: if a Railway staging environment is added, generate fresh values for it (`docs/runbooks/credential-rotation.md`).
- [x] Git history scanned (gitleaks); pre-commit or CI secret scanning on
  - M11 evidence (`d3cce83`, `4234597`, D-092): `.github/workflows/secrets.yml` runs gitleaks 8.30.1 (checksum-verified) over the full history on every PR with `.gitleaks.toml`. Run locally over 498 commits: 12 candidates, all fixtures, none to rotate; a planted `ghp_` token, an extra API-key line and a fake `sk_live_` key each failed the scan. Re-run at the end of M11 over the full history: the `VerifyEmail.test.tsx` fake token was allowlisted (12th entry), then no leaks found. The workflow's first real run is the M11 PR's CI; this tick stands once that run is green.
- [x] Payment provider keys and webhook secrets rotated on any suspicion of exposure
  - M14 evidence (audit-10): `docs/runbooks/credential-rotation.md` "Paystack (`PAYSTACK_SECRET_KEY`)" (the same key signs webhooks; how to replay the 401s), plus the database roles, JWT, both MFA keys and the backup role; its opening line says to rotate at once on suspicion. Carrying it out is the owner's.

## Error handling
- [x] Production errors return stable codes and generic messages; no stack traces or SQL
  - M14 evidence (audit-10): `src/common/errors/all-exceptions.filter.ts` `AllExceptionsFilter` (domain codes, `VALIDATION_FAILED` with paths and codes only, `REQUEST_TOO_LARGE`, otherwise `INTERNAL` with no message). Tests: `all-exceptions.filter.test.ts`, `safe-error.test.ts`.
- [x] Unhandled errors logged with request ID and reported to error tracking — evidence: `apps/api/src/common/errors/all-exceptions.filter.ts` logs `reqId` and reports 5xx to Sentry (`2bfc24a`, `f92b1cd`, `test/sentry.e2e-spec.ts`, `test/logging.e2e-spec.ts`); the web reports through global handlers (`ba30642`, `3fa8b9e`); D-078, D-079. Reporting goes live when the owner sets the DSNs.

## Dependencies and supply chain
- [x] Lockfile committed; `pnpm install --frozen-lockfile` in CI
  - M14 evidence (audit-10): `pnpm-lock.yaml` is tracked; every install in `.github/workflows/ci.yml` and both app Dockerfiles is `--frozen-lockfile`.
- [x] `pnpm audit` and Dependabot/Renovate; zero high/critical at release — *2026-12-18 audit (superseded 2026-12-20 by M25, see the last note): PARTIAL; `ci.yml` gates `pnpm audit --prod --audit-level high` and `.github/dependabot.yml` is live; one ignored high (zod, gap 26) remains.*
  - M11 evidence, partly done (`1c64f61`, `d3cce83`, D-092): `pnpm audit --prod --audit-level high` gates `ci.yml` (39 production findings down to 9), and `.github/dependabot.yml` is monthly and grouped. **Still open:** one high, zod GHSA-mrhx-c7xc-m3w5, is ignored until zod 4 (gap 26), so "zero high" is not literally true; six moderates and two lows remain.
  - M14: unchanged on 2026-12-13 (audit-10: exit 0; 2 low, 6 moderate, 1 high, the ignored zod advisory). **Deferred (gap 26, zod 4); [owner]:** accept the zod high until then. Dependabot gained a docker ecosystem and a playwright group (D-115).
  - *2026-12-18 close-out: the zod advisory (`GHSA-mrhx-c7xc-m3w5`, root `package.json` `pnpm.auditConfig.ignoreGhsas`) is accepted until the zod 4 move, planned in M25 (D-190). Tick when the ignore list is empty.*
  - *2026-12-20 M25 Task 5: ticked. zod 4.6.7 (fixed in 4.6.6) replaces 3.25.76 in `packages/shared` and `apps/api`; `pnpm.auditConfig` is gone from the root `package.json`, so nothing is ignored. `pnpm audit --prod --audit-level high` exits 0 (6 moderate, 2 low, none high).*
- [x] New dependencies reviewed (maintenance, downloads, install scripts)
  - M14 evidence (`9895154`, D-115): the new-dependency rule in `docs/AGENT-HANDOVER.md` §4 (maintenance, downloads, install scripts, licence, pin exactly); install scripts run only for the root `package.json` `pnpm.onlyBuiltDependencies` (`@prisma/client`, `@prisma/engines`, `argon2`, `esbuild`, `prisma`). M14 added no runtime dependency.
- [x] Docker base images pinned and updated; containers run as non-root
  - M14 evidence (audit-10, `9895154`, D-115): non-root `USER node`, `USER web`, `USER ops`; `caddy:2.11.9-alpine` pinned (was `caddy:2-alpine`), `node:24.17-bookworm-slim` and `postgres:16.16-alpine3.25` pinned by minor tag; `.github/dependabot.yml` watches `/apps/api`, `/apps/web` and `/docker/ops` monthly. The node base (`ARG NODE_IMAGE`) may need a manual bump if Dependabot does not follow the `ARG` (D-115).
- [x] SBOM generated for releases (optional before GA)
  - M14 note (audit-10): not built. Optional before GA; a `docker buildx --sbom=true` step or an SBOM action on the CI images would close it.
  - M25 note: closed. The `images` job in `.github/workflows/ci.yml` writes an SPDX JSON SBOM per production image (`sbom-api.spdx.json`, `sbom-web.spdx.json`, `sbom-ops.spdx.json`) with `anchore/sbom-action`, kept 90 days; `docs/runbooks/release-qa.md` item 16 downloads them from the pull request's final run (`ci.yml` has no push trigger, so the release commit has no run of its own) into the release record. While the repository is public, any signed-in GitHub user can download workflow artifacts; accepted, since the source and Dockerfiles are public too.
  - *2026-12-20 M25: the SBOM steps first ran, and passed, in CI run 50518517325 (the `images` job was green); Task 12 downloaded `sbom-api.spdx.json` from that run.*

## Security process
- [x] Threat model written for: tenancy, offline sync, payments webhooks, imports, PDF rendering
  - M14 evidence: `docs/THREAT-MODEL.md` (those five, plus tenant MFA and sign-in/sessions): assets, entry points, STRIDE threats, controls as `file:symbol` and residual risk per area. `docs/AGENT-HANDOVER.md` §4 asks each change to a trust boundary to update it.
- [x] `security.txt` and a responsible disclosure email — *2026-12-18 audit: D-091 update (2026-12-12): `security@raseedstock.com` is live (ImprovMX forwarder, test message arrived) and is the first Contact; `apps/web/security-txt.test.ts` pins it.*
  - M11 evidence, partly done (`a41ef3d`, D-091, `apps/web/security-txt.test.ts`): `/.well-known/security.txt` is served by Caddy with the WhatsApp support line as contact. **Still open:** a monitored security mailbox, which the owner has not named (Ruling M11-f).
  - M14: unchanged. **[owner]:** name the mailbox; then one `Contact: mailto:` line and a test update.
- [x] Security review of each milestone's diff before merge
  - M14 note: each M14 task had its own reviewer briefed with the `code-review-extras` checklist, plus a final whole-branch review. Ruling M14-m makes a "Security review" section part of every close-out from M14 on. **M14 close-out:** done: `docs/M14-CLOSEOUT.md` "Security review".
- [x] External penetration test or at least an OWASP ZAP baseline scan before GA
  - M14 note: the ZAP baseline is run against the local production Docker stack (owner ruling O7) at the end of M14. ZAP done (`docs/M14-CLOSEOUT.md`, FAIL 0, WARN 4 with dispositions); ticked for the ZAP half, **[owner]:** an external pen test before GA.

## Verify before done
- [x] OWASP ZAP baseline scan against staging; report
  - **M14 close-out:** done: the controller ran `zap-baseline.py` against the local production stack (never raseedstock.com, ruling O7) and records each WARN's disposition in `docs/M14-CLOSEOUT.md`.
- [x] securityheaders.com grade A for the web app origin — *2026-12-18 audit: `release-qa.md` item 23: grade A+ reported by the owner after the release.* (owner: run it against https://raseedstock.com after the first release that carries the CSP)
  - M14: unchanged, **[owner]**. The headers the grade needs are all sent (HTTP security above).
- [x] Formula injection test: export an item named `=HYPERLINK("http://evil","x")`; confirm it renders as text
  - M14 evidence (`9895154`): `test/xlsx-formula-injection.test.ts` writes `=HYPERLINK("http://evil","x")`, `+1`, `-1`, `@SUM(1)`, tab and CR payloads into every user-text sink of the four xlsx writers, reloads each workbook with exceljs, and asserts no formula cell anywhere and each sink a string equal to the payload. Seven writer mutations each fail only their own writer's row (Task 11 report).
- [x] PDF SSRF test: item named with `<img src="http://169.254.169.254/">`; confirm no request leaves the renderer
  - M14 evidence (`9895154`, `894c7e7`, D-115): `test/pdf-ssrf.e2e-spec.ts` "BrowserPool.render: no variant reaches the network, not even a TCP connection" (real Chromium through a local proxy tap that sees any host, 169.254.169.254 included), with a positive control that sees every variant unguarded, and an item named `<img src="http://169.254.169.254/…">` through the report template.
- [x] Mass assignment test: send `companyId`, `role`, `unitCost` in bodies; confirm ignored or rejected
  - M14 evidence (`2cea066`): `test/mass-assignment.e2e-spec.ts` (decoy values; the stored rows are unchanged, `role` on oneself is 403 `SELF_CHANGE`, the issue cost stays the weighted average).
- [x] `pnpm audit` and gitleaks output attached
  - **M14 close-out:** done: `docs/M14-CLOSEOUT.md` "Gates" records `pnpm audit --prod --audit-level high` (exit 0) and gitleaks over the full history (653 commits, no leaks).
- [ ] Live CSP check after the first release that carries it — *2026-12-18 audit: PARTIAL; `release-qa.md` item 23 records a live walk (sign-in, every sidebar page, Arabic switch, no `securitypolicyviolation`, 42 requests 200). Not walked: PDF and Excel downloads, a test-mode Paystack checkout, admin-only settings.* : sign in, Arabic, PDF and Excel export, a test-mode Paystack checkout, a clean browser console (owner: needs the release; rollback is redeploying the previous `web` deployment, `docs/runbooks/rollback.md`)
  - M14: unchanged, **[owner]**. The 2026-12-11 check covered `/`, `/login` and `/sw.js` (00-AUDIT gap 6); the sign-in, Arabic, exports, checkout and console walk-through is still owed.
