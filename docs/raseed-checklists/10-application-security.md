# 10 Application Security

Reference: OWASP Top 10 (2025), OWASP API Security Top 10 (2023), OWASP ASVS Level 2.

## Input and output [v1]
- [ ] Zod validation on every endpoint (body, query, params), shared schemas from `packages/shared`
- [ ] Unknown fields stripped or rejected (no mass assignment of `companyId`, `role`, `unitCost`, `voided`)
- [ ] String length, numeric range, and array size limits on every field
- [ ] Request body size limit at the HTTP layer
- [ ] React escaping relied on; no `dangerouslySetInnerHTML` with user data
- [ ] Prisma parameterization used; any raw SQL uses tagged templates, never string building

## PDF rendering (Playwright + Chromium) [v1]
- [ ] User content (item names, notes, supplier names) HTML-escaped in templates
- [ ] Chromium page has JavaScript disabled for rendering, or templates contain no user-controlled script contexts
- [ ] All network requests from the rendering page blocked except local fonts/assets (request interception), preventing SSRF to internal services or cloud metadata
- [ ] Rendering runs with a timeout, memory limit, and in a job queue, not inline in the request
- [ ] Chromium kept updated (security patches)

## File uploads (Excel import, item images) [v1]
- [ ] Size limits enforced before parsing
- [ ] File type checked by content (magic bytes), not extension or MIME header
- [ ] Excel parsed with row and column limits; protects against zip bombs (xlsx is a zip)
- [ ] Uploaded files stored outside the web root in private object storage, keyed by `companyId`
- [ ] Downloads served via short-lived signed URLs after authorization
- [ ] Images re-encoded server-side (strips metadata and payloads)

## Exports [v1]
- [ ] CSV/Excel formula injection prevented: cells starting with `=`, `+`, `-`, `@`, tab, or carriage return are prefixed or stored as text
- [ ] Exports include only data within the caller's scope

## HTTP security
- [ ] helmet configured: HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors 'none'`
- [x] Content-Security-Policy for the web app: `default-src 'self'`, no `unsafe-inline` scripts, `connect-src` limited to the API origin and payment provider, `object-src 'none'`, `base-uri 'self'` — evidence: `apps/web/security-headers.ts`, `apps/web/Caddyfile`, `apps/web/public/locale-boot.js`; enforced in the browser suite (`e2e/fixtures.ts`, self-check `e2e/csp-fixture.spec.ts`) and in `scripts/staging-smoke.sh`; commits `5b0de0a`, `85bdb75`, `95b8391`; D-081. `connect-src` is `'self'` plus Sentry's EU ingest; Paystack checkout is a top-level navigation, which CSP does not restrict.
- [ ] CORS allowlist of exact origins; credentials only for those origins
- [ ] API responses `Cache-Control: no-store`
- [ ] TLS everywhere; HTTP redirects to HTTPS

## Rate limiting and abuse
- [ ] Global rate limit per IP and per user; stricter on auth, signup, reset, import, export, and sync
  - M10 evidence, partly done (`db5fd64`, `069e93a`, `24a07f2`, D-085, D-086): the throttle store is Postgres and shared by every API instance, and sign-in has a per-account limit on top of the per-IP one (`test/pg-throttler-storage.e2e-spec.ts`, `test/auth-account-lock.e2e-spec.ts`). **Still open:** no global per-user limit, and none on import, export or sync.
- [ ] Signup abuse controls (CAPTCHA/Turnstile, email/phone verification) to stop fake trial farming
  - M11 evidence, partly done (`e92d880`, `58aad4b`, D-090, `test/email-verification.e2e-spec.ts`): an unverified signup gets a 3-day trial and verifying the email restores 7 days; the per-IP signup throttle stays. **Still open:** no CAPTCHA (Ruling M11-b; revisit if the platform console shows farming), and no phone verification (D-094: signup now requires an email, so only owners who signed up phone-only before that keep 3 days).
  - D-095 (2026-12-12): one trial per mailbox (UNIQUE `companies."signupEmailKey"`: plus-tags on every domain and Gmail dots/googlemail.com count as one address, a variant is `EMAIL_TAKEN`; no backfill, so pre-change owners can reuse a variant once) and throwaway domains refused with `DISPOSABLE_EMAIL` (vendored CC0 list, refreshed quarterly, checklist 24). Evidence: `test/auth.e2e-spec.ts` "one mailbox, one trial". Custom-domain catch-all mailboxes are not covered.
- [ ] Expensive endpoints (reports, exports) limited per tenant

## Secrets and configuration
- [ ] Secrets in Railway environment variables; validated at boot with Zod (app refuses to start on missing/invalid config)
  - M10 note (`dd47624`, `1c834b3`, D-088): `PLATFORM_MFA_KEY` joins the boot guard, which refuses a missing, wrong-length or development-placeholder key in production (`src/config/env.test.ts`, `test/boot-guard.e2e-spec.ts`).
- [ ] No secrets in the repo, client bundle, logs, or error responses
- [ ] Separate secrets per environment
- [x] Git history scanned (gitleaks); pre-commit or CI secret scanning on
  - M11 evidence (`d3cce83`, `4234597`, D-092): `.github/workflows/secrets.yml` runs gitleaks 8.30.1 (checksum-verified) over the full history on every PR with `.gitleaks.toml`. Run locally over 498 commits: 12 candidates, all fixtures, none to rotate; a planted `ghp_` token, an extra API-key line and a fake `sk_live_` key each failed the scan. Re-run at the end of M11 over the full history: the `VerifyEmail.test.tsx` fake token was allowlisted (12th entry), then no leaks found. The workflow's first real run is the M11 PR's CI; this tick stands once that run is green.
- [ ] Payment provider keys and webhook secrets rotated on any suspicion of exposure

## Error handling
- [ ] Production errors return stable codes and generic messages; no stack traces or SQL
- [x] Unhandled errors logged with request ID and reported to error tracking — evidence: `apps/api/src/common/errors/all-exceptions.filter.ts` logs `reqId` and reports 5xx to Sentry (`2bfc24a`, `f92b1cd`, `test/sentry.e2e-spec.ts`, `test/logging.e2e-spec.ts`); the web reports through global handlers (`ba30642`, `3fa8b9e`); D-078, D-079. Reporting goes live when the owner sets the DSNs.

## Dependencies and supply chain
- [ ] Lockfile committed; `pnpm install --frozen-lockfile` in CI
- [ ] `pnpm audit` and Dependabot/Renovate; zero high/critical at release
  - M11 evidence, partly done (`1c64f61`, `d3cce83`, D-092): `pnpm audit --prod --audit-level high` gates `ci.yml` (39 production findings down to 9), and `.github/dependabot.yml` is monthly and grouped. **Still open:** one high, zod GHSA-mrhx-c7xc-m3w5, is ignored until zod 4 (gap 26), so "zero high" is not literally true; six moderates and two lows remain.
- [ ] New dependencies reviewed (maintenance, downloads, install scripts)
- [ ] Docker base images pinned and updated; containers run as non-root
- [ ] SBOM generated for releases (optional before GA)

## Security process
- [ ] Threat model written for: tenancy, offline sync, payments webhooks, imports, PDF rendering
- [ ] `security.txt` and a responsible disclosure email
  - M11 evidence, partly done (`a41ef3d`, D-091, `apps/web/security-txt.test.ts`): `/.well-known/security.txt` is served by Caddy with the WhatsApp support line as contact. **Still open:** a monitored security mailbox, which the owner has not named (Ruling M11-f).
- [ ] Security review of each milestone's diff before merge
- [ ] External penetration test or at least an OWASP ZAP baseline scan before GA

## Verify before done
- [ ] OWASP ZAP baseline scan against staging; report
- [ ] securityheaders.com grade A for the web app origin (owner: run it against https://raseedstock.com after the first release that carries the CSP)
- [ ] Formula injection test: export an item named `=HYPERLINK("http://evil","x")`; confirm it renders as text
- [ ] PDF SSRF test: item named with `<img src="http://169.254.169.254/">`; confirm no request leaves the renderer
- [ ] Mass assignment test: send `companyId`, `role`, `unitCost` in bodies; confirm ignored or rejected
- [ ] `pnpm audit` and gitleaks output attached
- [ ] Live CSP check after the first release that carries it: sign in, Arabic, PDF and Excel export, a test-mode Paystack checkout, a clean browser console (owner: needs the release; rollback is redeploying the previous `web` deployment, `docs/runbooks/rollback.md`)
