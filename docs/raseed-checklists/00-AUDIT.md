# Audit: Raseed against these checklists

Snapshot of `master` at `ca0ddb0`, 2026-12-07, after M7. Every milestone in HANDOVER §16 is merged and §17 is fully ticked. This file records what the checklists ask for that the code already does, and what is still missing. It is a starting point for planning, not a substitute for running each checklist's **Verify before done** section.

Method: read `docs/AGENT-HANDOVER.md`, `docs/M7-CLOSEOUT.md` (Owed to you, Known gaps), `docs/DECISIONS.md`, CI, and spot-checked the code. Items not listed below were not checked individually.

## Already strong (evidence in the repo)

| Area | What is in place | Where |
|---|---|---|
| Tenancy | FORCE RLS, `raseed_app` role with NOBYPASSRLS, tenant transaction per request, CI asserts the owner cannot bypass RLS, cross-tenant FK tests | `apps/api/src/tenancy/`, `test/rls.e2e-spec.ts`, `test/tenant-isolation.e2e-spec.ts`, `test/cross-tenant-fk.e2e-spec.ts`, `ci.yml` |
| Ledger integrity | Append-only ledger enforced by the database, valuation replay as a pure function, deterministic movement order | `test/append-only.e2e-spec.ts`, `src/valuation/replay.ts`, `movement-order.ts` |
| Read-only enforcement | Every route classified; a route-inventory test proves writes and exports are refused | `billing/subscription-access.decorators.ts`, `test/subscription-readonly.e2e-spec.ts` |
| PDF rendering | JavaScript disabled, every non-`data:` request aborted (blocks SSRF), HTML escaped, `<bdi>` for bidi | `reports/pdf/browser-pool.ts`, `report.template.ts` |
| Excel exports | Text written as strings, never formulas | `reports/excel.renderer.ts` |
| Passwords | argon2id at the OWASP baseline (19 MiB, t=2, p=1) | `auth/password.service.ts` |
| Sessions | Single active device via `sessionVersion`, access and refresh secrets separate, algorithm pinned | `auth/token.service.ts`, `auth.service.ts` |
| Boot safety | Production refuses dev-shaped secrets, http origins, `TRUST_PROXY=0`, fake payments | D-058, `test/boot-guard.e2e-spec.ts` |
| HTTP security | helmet on the API; HSTS, nosniff, frame and referrer headers on the web origin | `test/security-headers.e2e-spec.ts`, `test/http-security.e2e-spec.ts`, `apps/web/Caddyfile` |
| Rate limiting | Auth throttling, separate bucket for public plans; the store is Postgres and a per-account limit applies (M10) | `auth/auth.throttle.ts`, `auth/pg-throttler.storage.ts`, `auth/account-lock.service.ts`, `test/auth-throttle.e2e-spec.ts`, D-064, D-085, D-086 |
| Offline sync | Idempotent command ledger, read-only pause, stuck-command rule, browser offline test | `sync/`, `e2e/m5-offline.spec.ts` |
| Payments | Provider seam, signed webhooks over raw body, idempotent by event, deadlock-safe lock order | D-052, `test/payments*.e2e-spec.ts` |
| i18n and RTL | Logical-CSS lint in CI, key parity tests, six Arabic plural forms, Western digits, `<bdi>` widely | `scripts/check-logical-css.mjs`, `locales/locales.test.ts` |
| Item card | Cursor pagination on the ledger | `movements/item-card.service.ts` |
| PWA | Update banner that protects dirty forms, `storage.persist()` | `apps/web/src/pwa/` |
| Backups | `backup.sh`, `restore.sh`, a scripted restore drill | `scripts/`, D-061, `docs/OPERATIONS.md` |
| CI | Lint, typecheck, unit, API e2e on real Postgres, browser e2e, production build, both Docker images | `.github/workflows/ci.yml` |
| Pilot migration | Reports and excludes, never fixes silently | D-056, `scripts/migrate-pilot.ts` |

## Gaps

### Priority 1: before shipping to Railway with the pilot client (all closed as of 2026-12-11)

| # | Gap | Checklist | Notes |
|---|---|---|---|
| 1 | No way for a user to change their own password, and no "forgot password" | 08 | The pilot's stores manager is stuck on a temporary password (M7 T3-a). Needed before handover, not only for GA. **Done in M8** (branch `m8-partner-feedback`, final review pending): self-service change, forced first-login change, MANAGEMENT reset, and forgot-password by email (`991e193`, `267870a`, `d58f828`, `fe7c5c1`, `f7377e4`, `c03315a`, `c655cc6`, `4952a7a`; D-074, D-075, D-076). The live Resend send waits on the domain. |
| 2 | No error tracking (Sentry or similar) and logs are Nest's default text format | 16 | On Railway, an exception is invisible unless someone reads logs. Add error tracking with PII scrubbing and JSON logs with the existing request ID. **Built in M9, live when the owner sets it up** (branch `m9-ship-blockers`): JSON logs with the request id and redaction (`69b8c3d`, D-078); API Sentry, EU, 5xx only, PII scrubbed, Prisma errors reduced (`2bfc24a`, `f92b1cd`, D-079); web Sentry with hidden source maps (`ba30642`, `3fa8b9e`). Off until the DSNs and token exist (owner). **LIVE 2026-12-11**: Sentry org `raseed-5y` (EU), both projects, alert rules, IP scrubbing; merged in PR #16 and released. |
| 3 | No uptime or synthetic monitoring | 16 | Add when the Railway deploy exists: API `/health`, web, webhook endpoint. **Built in M9, live when the owner sets it up**: `/health/live` and `/health/ready` (`fa1580d`, D-080), the synthetic login check and heartbeat jobs (`69644f6`, D-083), and the monitor list and alert rules in `docs/runbooks/monitoring.md`. Needs the Better Stack account and the synthetic tenant (owner). **LIVE 2026-12-11**: Better Stack monitors and both heartbeats, the `synthetic` cron service every 15 minutes; screenshots ticked in checklist 16. |
| 4 | Railway first-deploy checks not done | 17, 20 | **Remaining:** confirm that Railway volume backups are enabled (daily, at least 7 days), and run one restore drill from a real offsite backup into a scratch database. The hop count was measured (`TRUST_PROXY=3`, D-077). The restore walk-through is `docs/runbooks/restore.md`; the offsite backup is built (`69644f6`, D-082) and waits on the owner's bucket, age key and go. **Closed 2026-12-11**: Railway volume backups are unavailable on this plan (Pro only), so the offsite backup to R2 runs every 6 hours (D-084, RPO 6 h, RTO 4 h), and the first real offsite restore drill passed (drill log in `docs/runbooks/restore.md`). |
| 5 | Local staging has no backups | 17 | The client's test data lives on one Docker volume (M7 known gap). A scheduled `pg_dump` closes it. **N/A**: local staging was retired on 2026-12-10 and its data copied to Railway, which gets the offsite backup (gap 4). |
| 6 | No Content-Security-Policy on the web origin | 10 | Known gap. Vite's build plus `registerSW.js` as a file allows a hash-free `script-src 'self'`; test the service worker registration under the policy. **Done in M9** (`5b0de0a`, `85bdb75`, `95b8391`; D-081): enforced on the web origin, the inline locale script moved to `/locale-boot.js`, and the browser suite fails on any violation. A live check after the first release that carries it is owed (owner). **Live-checked 2026-12-11**: exact policy on `/`, `/login` and `/sw.js`, no violations in a real browser. |

### Priority 2: before public signups (general availability)

| # | Gap | Checklist | Notes |
|---|---|---|---|
| 7 | No 2FA, including for the platform admin | 08 | Platform admin first: it can see every company. **Platform admins done in M10, TENANT USERS STILL OPEN** (branch `m10-account-security`, not yet merged): mandatory TOTP with enrolment at the next sign-in, 10 recovery codes, `platform:reset-mfa`, secrets encrypted under `PLATFORM_MFA_KEY` (`ead42a1`, `1c834b3`, `dd47624`, `ed503b4`, `eebb7b8`, `13f3000`; D-088; `test/platform-mfa.e2e-spec.ts`, `e2e/platform-mfa.spec.ts`). Tenant-user TOTP is deferred (Ruling M10-a: it touches offline login and the single active device rule), so a tenant account takeover by password alone stays possible. **Tenant users done in M14** (branch `m14-checklists-08-10`, not yet merged; `daadd27`..`8b58ec0`, `1db10b7`..`ee9f4d3`; D-110, owner ruling O1): optional TOTP for every tenant role with recovery codes, a MANAGEMENT nudge and reset, and `tenant:reset-mfa`; offline sign-in on a trusted device is unchanged. Optional, so users who do not enrol stay password-only. **Owner release step: set `TENANT_MFA_KEY` on Railway first.** |
| 8 | No per-account failed-login counter; rate-limit store is in memory | 08, 10 | Must be shared (Redis or Postgres) before a second API instance (D-029). **Done in M10** (not yet merged): the store is Postgres (`db5fd64`, D-085, `test/pg-throttler-storage.e2e-spec.ts`), and each account has a limit of 10 failures per 15 minutes (`069e93a`, `24a07f2`, D-086, `test/auth-account-lock.e2e-spec.ts`). No progressive delay and no lockout notification. **M14** (not yet merged; `daa0e5a`, `47bcd78`, D-109, owner ruling O2): the first lockout of a window emails the user and writes `USER_LOGIN_LOCKED`; tenant sign-in failures are audited with IP and device. Progressive delay is not built by decision (ruling M14-b, D-113). Per-user, sync, import and export limits added (`52b535c`, D-111). |
| 9 | No signup abuse protection (CAPTCHA/Turnstile, email or phone verification) | 10, 21 | Prevents trial farming once signup is public. **Done in M11** (not yet merged; `e92d880`, `58aad4b`, `ab16c5f`, D-090, `test/email-verification.e2e-spec.ts`): an unverified signup gets 3 days and verifying the email restores the 7; no CAPTCHA (M11-b), and phone-only signups no longer exist (D-094 requires an email); only older phone-only owners cannot extend. |
| 10 | No breached-password check | 08 | HIBP k-anonymity range API, no personal data leaves. **Done in M10** (not yet merged; `2ccf0d2`, D-089, `test/breached-password.e2e-spec.ts`): signup, change, reset and platform-admin creation; fail-open with a 3 s timeout; never on login. |
| 11 | No Terms of Service, Privacy Policy, DPA, subprocessor list | 15 | Also the ODPC registration question and Q8 (VAT, eTIMS). Owner and lawyer items. **Drafted in M16** (branch `m16-checklists-15-18`, not yet merged; `8644f16`, `ff37c9c`, D-134): fact-only English drafts for counsel in `docs/legal/drafts/` (not published), `docs/privacy/subprocessors.md` and the data inventory. The acceptance plumbing at signup is built and switched off until counsel's texts are published. Counsel review, ODPC and Q8 remain owner items. **Merged** (PR #33). **M17** (branch `m17-carryover`, not merged): D-147 answered the ODPC question (registration not required today; voluntary once incorporated) and decided the VAT display, now built (D-148); a transfer impact assessment per provider (`docs/privacy/transfer-impact-assessments.md`); the re-acceptance flow is built and dormant (D-151, D-152). Counsel review remains. |
| 12 | Platform audit table deferred | 09, 24 | Platform sign-ins exist only in logs (M7-i, D-063). **Done in M10** (not yet merged; `0c49259`, D-087, `test/platform-audit.e2e-spec.ts`): `platform_audit_logs`, append-only, with the IP, read at `GET /platform/audit`. Rows are kept indefinitely, so a purge job is a checklist 15 question. **M19** (PR #40, not merged; D-180, D-181): the operator CLIs that wrote no row now write one (`PLATFORM_ADMIN_CREATED`, `BILLING_EXPORT_SERVED`, `PERSONAL_DATA_EXPORTED`, `VALUATION_RECOMPUTED`, `SUBSCRIPTION_OVERRIDDEN`), strictly, through `recordPlatformAuditStrict`. |
| 13 | Tenancy tests are hand-written per endpoint | 09, 18 | The read-only suite already enumerates routes. Reuse that inventory so every new endpoint is automatically tested for cross-tenant and cross-project access. **Done in M10** (not yet merged; `f47bc07`, `2f2ad98`, `test/tenancy-generated.e2e-spec.ts`): generated from the route inventory for path-parameter and `?projectId` ids. Request-BODY ids are not generated; `test/cross-tenant-fk.e2e-spec.ts` and RLS cover them. **Body ids generated in M14** (not yet merged; `47cb750`, `c5863e6`): `BODY_ID_FIXTURES` with a completeness test over the body schemas, ACCOUNTANT cross-project reruns, and a generated role matrix (`4d8d2b8`, `test/role-matrix.e2e-spec.ts`). |
| 14 | No automated accessibility tests | 02, 18 | Add `@axe-core/playwright` to the existing browser suite, both languages. **Done in M11** (not yet merged; `0416e2c`, `fe84a9d`, `5c33edd`, `e2e/a11y.spec.ts`): axe in en and ar over 11 screens, zero violations, plus a guard for text on the brand gradient. Not every route is scanned (checklist 02). **Every route in M12** (branch `m12-ux-a11y-perf`, not yet merged; `34122be`, `07ab98c`, `f0a50b6`): WCAG 2.2 tags, every route and the platform console in en and ar, at 320 px and with text spacing, plus dialogs and states; a keyboard-only e2e and a token contrast table (`e4fc761`). |
| 15 | No dependency or secret scanning | 10, 20 | Dependabot or Renovate, `pnpm audit` in CI, gitleaks on history and PRs. **Done in M11** (not yet merged; `1c64f61`, `d3cce83`, `4234597`, D-092, `.github/workflows/secrets.yml`): the audit gate in `ci.yml` (one zod advisory ignored until zod 4), gitleaks over full history on every PR, and monthly grouped Dependabot. |
| 16 | Paystack unverified against a live sandbox | 13 | Plus the webhook signature scheme decision. |
| 17 | Plan seed overwrites prices on every deploy | 13 | Known gap; decide whether prices stay in code or move to admin-managed DB values. **Done in M15** (branch `m15-checklists-11-14`, not yet merged; `66aeb11`..`0505a35`, `2c4525a`; D-117, owner rulings O3 to O5): prices live in `plan_prices` with effective dates, the seed is create-only, the `billing:set-price` CLI writes rows and refuses a rise dated under 30 days ahead, and a rise reaches a company only 30 days after its emailed notice (D-125). The `plans` price columns are dropped in M16. |
| 18 | Status page and support channels not set up | 16, 21 | WhatsApp support number, help centre (built in M26, D-197; live at release), status page. |

### Priority 3: strengthen over time

| # | Gap | Checklist | Notes |
|---|---|---|---|
| 19 | No property-based tests for valuation | 11, 18 | fast-check over random receipt/issue/void/back-date sequences: no negative stock, replay equals incremental. Cheap, high value. **Done in M15** (not yet merged; `3136590`, `c703206`, ruling C3): `apps/api/src/valuation/replay.property.test.ts`, seven properties at 10,000 runs each (fixed seed), and `apps/api/test/valuation-property.e2e-spec.ts`, 60 generated HTTP histories whose stored ledger equals a fresh replay and whose refused requests write nothing. |
| 20 | Refresh tokens are stateless JWTs without rotation or reuse detection | 08 | Mitigated by `sessionVersion` and single-device sessions. Record the trade-off as a D-entry; revisit if tokens are ever stolen in practice. **Recorded:** D-005 holds the trade-off (checklist 08 ticks it); M14 adds `iss`/`aud` and the `__Host-` cookie (`18dde02`, D-108). Reuse detection stays a future option. |
| 21 | No DB-level `statement_timeout` | 04 | Transaction timeouts exist per route; a role-level statement timeout is a backstop. **Addressed in M13** (branch `m13-checklists-04-07`, not yet merged; `8143635`, `5c8f001`, D-101): every tenant transaction sets a transaction-local `statement_timeout` equal to its own timeout, and the role backstops (`raseed_app` 30 s, `raseed_auth` 10 s, `raseed_platform` 120 s, idle-in-transaction 60 s) are in the provisioning SQL and CI. **Owed (owner): run the role SQL on production** (`docs/DEPLOY-RAILWAY.md` §2), and optionally `log_min_duration_statement`. |
| 22 | First save on a bulk-unvalued 10k ledger takes about 9.4 s | 04 | Known gap; only after SQL bulk inserts. M12 deferred item card windowing and the 10k-movement fixture (checklist 03) behind this gap. **Deferred again in M13** (`docs/M13-CLOSEOUT.md`): both spec targets are met (card about 250 ms sequential, and p95 1,633 ms of 2,000 ms at concurrency 10; save p95 62 ms), so the item card's SQL windowing (or checkpoints) and background or provisional replay get their own milestone. M13 left `buildLargeTenant` and `load.e2e-spec.ts` as the before and after harness (`1369e60`). |
| 23 | No OpenAPI spec | 12 | Low priority while the only client is the PWA and schemas are shared. Useful if integrations come. **Still not built, by decision in M15** (ruling C8, D-127): no OpenAPI and no `/v1` until an outside integration is committed. M15 built the groundwork instead: a shared strict error schema checked on every e2e error answer (D-127) and shared strict response schemas for the main resources (D-129). |
| 24 | No `security.txt` | 10 | Five-minute fix once the domain (Q7) exists. **Done in M11** (not yet merged; `a41ef3d`, D-091, `apps/web/security-txt.test.ts`): `/.well-known/security.txt` with the support line as contact, and a CI reminder before it expires on 2027-12-11. |
| 25 | No Android install prompt or iOS install guide | 05 | Helps storekeepers get the app onto their home screens. **Addressed in M13** (not yet merged; `0d8ccd5`, `581659f`, D-104): an install banner after the first successful write (every tenant role, 30-day dismissal, never on platform screens) and a text guide for iOS Safari, in both languages. Unit-tested with synthetic events only: **real-device checks on Android Chrome and iOS Safari are owed (owner).** |
| 26 | Ageing toolchain | 19, 24 | ESLint 8 is end-of-life; React 19, NestJS 11, Prisma 6.x latest, Vite 7 available. Plan upgrades between milestones, one at a time. **ESLint done in M18** (merged, PR #38; D-164): ESLint 9.39 with flat config, one `eslint.config.mjs` per package plus `eslint-shared.cjs`, every lint guard pinned by `apps/api/test/lint-guards.test.ts`. ESLint 10 waits for `eslint-plugin-react` and `jsx-a11y` to declare it. React, NestJS, Prisma and Vite are still open. **M19** (D-185): the versions in use and what is held are tracked in the upgrade register in `docs/operations-calendar.md`, reviewed yearly. |
| 27 | No product analytics | 22 | Activation and conversion metrics matter once there is more than one tenant. **Built in M18** (merged, PR #38; D-170, D-172): no third-party tool (owner answer O1); a nightly count-only rollup and the platform console's Metrics page, defined in `docs/analytics-events.md`. Signups by source and the sync issue rate were built in M26 (D-197; merged, not yet released): an optional signup field and `companies."signupSource"`, and per-week `syncApplied` and `syncRejected` counts, both on the Metrics page. |
| 28 | Native Arabic review of strings from M4a to M7 | 06 | Welcome, not blocking (D-029). |

### Added 2026-12-10: business partner's feedback on the Arabic manual

Checked against the code on 2026-12-10 (`ca0ddb0`). Gap 1 above already covers password change and reset; the feedback adds a forced change of the temporary password at first login.

**Status after M8** (branch `m8-partner-feedback`, commits `2f3a930..4952a7a`, final review pending):
- gaps 1, 29–31, 33 and 34 are done;
- gap 35 is mostly done;
- gaps 32, 36 and 37 are still open.

Details are in `docs/M8-CLOSEOUT.md`.

| # | Gap | Checklist | Notes |
|---|---|---|---|
| 29 | ENTERPRISE is unlimited; it should be capped at 5 projects at the same 30,000 KES, and every plan should be able to buy extra projects (5,000 KES/month each) on the Billing page | 09, 13 | Modelled on extra seats: price column, prorated invoice kind, company counter, `assertCanAddProject` counts it. No grandfathering (not live, owner 2026-12-10). Owner: annual multiplier. **Done in M8**: ENTERPRISE `maxProjects` 5; extra projects on every plan at 5,000 KES, bought, lowered and renewed like seats; annual 12× (`0f2b318`, `ebc70f0`, `1eb2e33`, `cb24d25`, `40e4041`, `c2a9124`; D-067 to D-071). |
| 30 | Prices exist only in KES; the partner wants USD shown ("or the equivalent in local currency"): $75/$140/$230 a month, $40 extra project, $15 extra user | 13, 23 | The USD list matches the KES prices at about 129 KES/USD. Showing it is small; real USD billing waits on Paystack (gap 32). **Done in M8**: USD on the landing page (no KES) and `≈ $` on Billing; every invoice stays in KES (`0f2b318`, `43109ec`, `6d24e6f`; D-072). Real USD billing is still gap 32. |
| 31 | Currency is hardcoded to KES («سعر الوحدة (شلن)», `amountKes`) | 01, 06 | A per-company currency (KES, EGP, TRY, USD) for labels, PDFs and exports; no conversion inside a company. Timezone per company too. **Done in M8**: `companies.currency` (KES, EGP, TRY, USD) for labels, PDFs and Excel, locked after the first movement, no conversion (`d8b0623`, `d8e08d8`, `50b5481`; D-073). Timezone was already per company (D-024). |
| 32 | Payments only in KES through a Kenyan Paystack account; M-Pesa is Kenya-only | 13 | Test Egyptian and Turkish cards; confirm USD with Paystack or add a second provider. Owner decision on invoice currency. |
| 33 | Temporary password is never forced to change | 08 | Add `mustChangePassword`; together with gap 1 this needs Resend for reset email. **Done in M8**: `mustChangePassword` with the API gate and the forced web screen (`991e193`, `d58f828`, `006acb2`, `fe7c5c1`; D-074). |
| 34 | Terms differ: «المؤسسات»/«المؤسسية» and «قيد الشحن»/«قيد النقل» | 06 | Inconsistent in the manual and in `locales/ar` («قيد النقل» once). **Done in M8**: «المؤسسات» and «قيد الشحن» everywhere, with a test banning the other forms (`0dc90a4`). The manual was updated in Task 14. |
| 35 | Manual fixes: broken glyphs on the cover and TOC, desktop sentence, offline on desktop, Users screen view-only for STORES_MANAGER, password section, new prices | 05, 06, 07, 09, 21 | Source in `out/manual/src/` (git-ignored). The app already does what the manual should say about desktop, offline and view-only. **Mostly done in M8 (Task 14, git-ignored)**: terms, the desktop sentence, offline on a computer, Users for viewing only, the password section with new screenshots, USD prices, and the currency note. The cover/TOC glyph defect was not reproduced (clean in pdfium and pdf.js; no system-font fallback), so the partner needs to name the viewer. |
| 36 | Short sales summary (3 to 4 pages) for the first prospect | 21, 23 | The partner's draft has to be reviewed against what the app actually does. |
| 37 | Selling in Egypt and Turkey | 15, 21, 23 | Egypt PDPL 151/2020 and Turkey KVKK, trademark in Turkey, support coverage, a possible Turkish language. Owner and lawyer items. |

### Checklists 01 to 03 (M12, 2026-12-13)

Branch `m12-ux-a11y-perf` (not yet merged), record in `docs/M12-CLOSEOUT.md`, decisions D-096 to D-100. Each checklist is ticked item by item with an evidence pointer; what is left is marked there as Deferred (M12 close-out), **[owner]**, not built, or not verified.

| Checklist | Ticked | Left open | Main open items |
|---|---|---|---|
| 01 Product UX | 39 | 24 | the owner's Android timing run; over-issue warns by design (D-097); global search, acknowledgement, bottom navigation, sortable and sticky tables, chips, card views, toasts, on-blur validation, dashboard date range (deferred); unsaved-changes guard and reasons on archive/deactivate (not built) |
| 02 Accessibility | 34 | 10 | the NVDA/TalkBack pass (owner); required-field text, error summary, Transfers tab arrow keys (not built); keyboard shortcuts (deferred, optional); four items that apply once a deferred feature lands (sorting, card views, virtualization, toasts) |
| 03 Frontend performance | 15 | 17 | dashboard CLS 0.164 and LCP 3.6 to 3.8 s in Lighthouse's simulated mobile (lab gaps); server-state cache, prefetch, item card windowing, pilot storage (deferred); lockfile duplicates (`pnpm dedupe --check` fails) |

### Checklists 04 to 07 (M13, 2026-12-13)

Branch `m13-checklists-04-07` (not yet merged), record in `docs/M13-CLOSEOUT.md`, decisions D-101 to D-105. Each checklist is ticked item by item with an evidence pointer; what is left is marked there as Deferred (M13 close-out), **[owner]**, or not verified. Gaps 21 and 25 are addressed above; gap 22 is deferred.

| Checklist | Ticked | Left open | Main open items |
|---|---|---|---|
| 04 Backend and database performance | 22 | 13 | k6 or Artillery (a dependency-free runner instead, deferred); production role timeouts and `log_min_duration_statement` (owner); item card windowing and background replay, `occurredAt`-forward replay (deferred, gap 22); deadlock retry (ticked Amended in M18, D-171, re-counted below), queue and dead-letter, application cache (deferred); capacity estimate; foreign keys outside `movements` not audited; EXPLAIN not captured for every report and list |
| 05 Devices, browsers and PWA install | 15 | 13 | the device and browser matrix, 360 px and landscape, keyboard, sunlight, splash, installed airplane-mode launch, a shipped test update, Edge on a laptop (all owner); a static manifest keeps `lang` `en` and Latin names |
| 06 Internationalization and RTL | 32 | 12 | native Arabic review and the glossary (partner); `:lang(ar)` size and line height (deferred); about 18 label:value splits hidden by the `:` allow-list and the Arabic trial and billing `projectsCount` plurals (known gaps); Arabic PDFs not read by a person; thousands separators, currency placement and horizontal animations not checked; 360/1440 screenshot matrix |
| 07 Offline-first and sync | 35 | 2 | the iOS next-day test and the airplane-mode screen recording (owner) |

### Checklists 08 to 10 (M14, 2026-12-14)

Branch `m14-checklists-08-10` (not yet merged), record in `docs/M14-CLOSEOUT.md`, decisions D-106 to D-116, threat model `docs/THREAT-MODEL.md`. Each checklist is ticked item by item with an evidence pointer; N/A items are ticked with their reason (invitations D-011, impersonation, background jobs, stored uploads and image re-encoding); lines a decision amends (argon2 cost and archived-project sign-in, D-113) keep their wording with the amendment under them. What is left is marked there as **[owner]**, not built by decision, or M14 close-out. Gaps 7, 8, 13 and 20 are updated above.

| Checklist | Ticked | Left open | Main open items |
|---|---|---|---|
| 08 Authentication and sessions | 42 | 3 | progressive delay (not built, ruling M14-b, D-113); one live reset email to the inbox, the DevTools cookie screenshot (owner); passkeys considered and deferred (D-116, ticked) |
| 09 Authorization and multi-tenancy | 38 | 2 | Q2 ACCOUNTANT scope and Q1 seat rule (owner, with the client) |
| 10 Application security | 42 | 8 | PDF job queue and memory cap (not built, D-111); CAPTCHA (Ruling M11-b); zero high in `pnpm audit` (zod, gap 26); SBOM (optional before GA); HTTP-to-HTTPS redirect check, security mailbox, securityheaders grade, live CSP walk-through, pen test (owner) |

### Checklists 11 to 14 (M15, 2026-12-15)

Branch `m15-checklists-11-14` (not yet merged), record in `docs/M15-CLOSEOUT.md`, decisions D-117 to D-132. Each checklist is ticked item by item with an evidence pointer. Lines a decision meets differently keep their wording and are ticked "Amended" with the D-entry under them (D-103 versioning and deprecation, HANDOVER §12 no `message`, D-040/C25 dates, D-048/C16 trial ends, D-111/C26 synchronous exports, D-039 parsing in the request, D-056 pilot mapping, and the D-132 deviations); signed download links are N/A. What is left is marked there as **[owner]**, not built by decision, or Deferred (M15 close-out). Gaps 17, 19 and 23 are updated above.

| Checklist | Ticked | Left open | Main open items |
|---|---|---|---|
| 11 Data integrity and financial correctness | 36 | 4 | Q6 return cost (owner, C6); the deadlock retry outside the webhook and report-to-item-card links (deferred; built in M17, D-157 and D-158; the retry line was left open for the interceptor-held routes until M18 opted them in, D-171, re-counted in M18 below); the reconciliation run on production pilot data (owner) |
| 12 API design | 21 | 3 | OpenAPI and its coverage test (not built by decision, C8, D-127, gap 23); the API changelog (deferred; re-counted in M17, below) |
| 13 Billing and subscriptions | 36 | 16 | the transition table and its test, "2 months free" derived from prices (deferred); the in-app webhook replay (no ruling; the Paystack dashboard replays); merchant account and sandbox run, signature scheme, currency and USD, Egypt and Turkey cards, eTIMS, VAT, refunds, retention (owner, gaps 16 and 32); reactivation text (not built) (re-counted in M17, below) |
| 14 Imports, exports and reports | 31 | 7 | template dropdowns, template version, planned counts in the preview, the pilot reconciliation script, web report windowing and the 5,000-row PDF timing, the error screenshots (deferred) (re-counted in M17, below) |

### Checklists 15 to 18 (M16, 2026-12-15)

Branch `m16-checklists-15-18`, merged as PR #33 (`fe85c27`, not released), record in `docs/M16-CLOSEOUT.md`, decisions D-133 to D-147.
- Each checklist is ticked item by item with an evidence pointer.
- Lines a decision meets differently keep their wording and are ticked "Amended", with the D-entry under them:
  - the outbound timeouts and the payment fallback without a breaker (D-145);
  - business metrics without a queue (D-145);
  - a static validation proof (D-145);
  - voids not reversible (D-145, D-141);
  - forward-fix migrations (D-141);
  - serial e2e (D-142).
- What is left is marked there as **[owner]**, or Deferred with where.
- Gap 11 is updated above.

| Checklist | Ticked | Left open | Main open items |
|---|---|---|---|
| 15 Privacy, legal and compliance | 14 | 20 | counsel review of the drafted Terms, Privacy Policy and DPA; acceptance at signup (built, off until those texts are published, D-134); legal entity, ODPC, DPIA sign-off; backup and log retention; statutory timelines; Gmail location; disk encryption; access review; KRA PIN and eTIMS (Q8); the production log sample (re-counted in M17: the VAT display line is ticked, D-148) |
| 16 Observability and reliability | 27 | 6 | log drain; phone alerts; threshold tuning; database connections; the first error-budget review (`docs/SLO.md`); kill-the-DB in two halves (re-counted in M17: the 99.5% internal target is ticked Amended, D-146 item 6) |
| 17 Backups and disaster recovery | 17 | 2 | backup owner and recovery codes; extraction on a restored real backup at the next drill |
| 18 Testing and QA | 31 | 8 | the mobile project, visual regression and k6 (M17, D-142); coverage at 90% (report-only, D-142); the manual release QA (`docs/runbooks/release-qa.md`); the release's Playwright report (at release) |

**[owner] items in checklists 15 to 18** (each is marked **[owner]** on its line):
- **15:**
  - counsel: the controller/processor grey zone (owner position D-147; counsel confirms), the Terms, Privacy Policy and DPA (drafts in `docs/legal/drafts/`), the Arabic texts and the governing language, the transfer basis (TIAs written in M17), statutory timelines for privacy requests, the reg 37 breach categories, the refund and cancellation policy (drafted, D-147; shown at checkout since M17, D-148; counsel publishes), and the counsel review record;
  - statutory timelines and the breach clock: owner position D-147 (2 working days to forward a request; 48 hours to tell a customer of a breach); the reg 37 categories are **[counsel]**;
  - legal entity; ODPC registration: decided in principle (D-147: a sole trader until incorporation; registration not required today, voluntary later), open until done;
  - the DPIA scale figures and sign-off (`docs/privacy/dpia-screening.md`);
  - Paystack and Better Stack retention (ask their support, M17-p); Gmail's location (`docs/privacy/subprocessors.md`);
  - backup and log retention (tenant retention is decided, D-133);
  - the breach contact list and the native Arabic read of its templates;
  - Railway disk encryption at rest;
  - holders, 2FA and the quarterly calendar entry (`docs/runbooks/access-review.md`);
  - KRA PIN and eTIMS (Q8); VAT: not registered (D-147), and the VAT line is built (M17, D-148);
  - a production log sample checked for leakage;
  - Egypt PDPL and Turkey KVKK before selling there (deferred, gap 37).
- **16:**
  - a log drain;
  - phone delivery of alerts, and tuning the thresholds;
  - database connections on Railway's Metrics tab;
  - the `db-size` heartbeat with `DB_SIZE_ALERT_MB` and `DB_SIZE_HEARTBEAT_URL`;
  - 99.5% is internal (D-146 item 6); put the monthly error-budget review on the calendar;
  - `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30` on `api` (graceful shutdown is inert without it);
  - accept or defer the two-halves kill-the-DB proof;
  - a production job log line once `JOBS_TOKEN` is set.
- **17:**
  - create the `db-size` heartbeat;
  - name a backup owner and store the 2FA recovery codes (and a second sealed copy of the `age` key);
  - at the next drill (due 2027-03-11), the R2 fetch and decryption for the extraction on a restored real backup.
- **18:**
  - the release checklist on an Android phone and a desktop;
  - the partner's Arabic walkthrough;
  - an exploratory session per release (`docs/runbooks/release-qa.md`).

**Not in M16** (from the M15 close-out's "M16" list and M16's own findings, with reasons):
- **Reactivation path (checklist 13):** a billing-flow design question for the owner (who reactivates, at what price). → M17, with checklist 13. **Documented in M17** (audit 11a, D-150): any manager, at current prices, as built.
- **"2 months free" (checklist 13):** already derived on the landing page (`annualIsTenMonths`, `75fcbb8`); ticked in M17.
- **Item-minimum A-B-A (D-128):** needs a sequence and a migration on the item-settings form; rare, accepted by D-128. → M17.
- **T1 backfill month-clamp; proration after an early renewal that changed plan or interval:** pre-existing billing arithmetic. It needs a test-first task with the owner's examples. → M17.
- **The plan's deferred list:**
  - report → item-card links;
  - the `40P01` retry outside the webhook;
  - the API changelog;
  - the subscription transition table;
  - "2 months free" derived from prices;
  - template dropdowns and a template version;
  - planned counts in the preview;
  - the pilot reconciliation script;
  - report windowing;
  - the 5,000-row PDF timing;
  - the screenshots.

  These are checklist 11–14 polish. → M17+.
- **CI `db:deploy` UTC pin:** test databases only, harmless. Not added in M16.
- **An index on `import_jobs."createdById"`** (a NO ACTION foreign key to `users` without an index; found in Task 1, D-144). It needs a migration. → M17.
- **Dropping the `plans` price columns** (the contract half of ruling M16-a, D-144). It ships in a release after an M16 container is live. → M17.

### M17: the M16 close-out carry list (2026-12-16)

Branch `m17-carryover` (not merged), record in `docs/M17-CLOSEOUT.md`, decisions D-148 to D-158. It builds the D-146 and
D-147 items and the M15 and M16 carry-overs, and re-ticks the lines they touch with an "M17" sub-line (commit, test or
D-entry). Lines it changed:
- checklist 12: the API changelog (`docs/API-CHANGELOG.md`);
- checklist 13: "2 months free" (already derived), the transition table, the reactivation text; status lines for the
  end-of-period cancel and undo (D-148), the read-only export (D-149), the refund rule at checkout and the VAT line
  (D-148);
- checklist 14: template dropdowns and version, planned counts, report windowing and the 5,000-row PDF timing (D-158);
  the pilot reconciliation script is built and its real run is owed;
- checklists 15 and 16: as above (D-146, D-147, D-148, D-151 to D-155);
- checklists 04 and 11: the deadlock retry is built where nothing leaves the transaction before the commit (D-157);
  the interceptor-held lock routes are carried to M18, so both lines stay open. (Closed in M18, D-171: both lines are
  ticked Amended, re-counted below.)

| Checklist | Ticked | Left open | Main open items |
|---|---|---|---|
| 12 API design | 22 | 2 | OpenAPI and its coverage test (not built by decision, C8, D-127) |
| 13 Billing and subscriptions | 39 | 13 | the payment refusals outside the shared transition functions; the in-app webhook replay (no ruling); merchant account and sandbox run, signature scheme, currency and USD, Egypt and Turkey cards, eTIMS, VAT once registered, refund tooling, retention (owner) |
| 14 Imports, exports and reports | 35 | 3 | the pilot reconciliation run on the real workbooks (two lines); the error screenshots (M18, M17-c) |

Not in M17 (ruling M17-a to M17-c): the `plans` `DROP COLUMN` (its own PR once an M16+ container is live); the
screenshots and the D-142 deferrals (M18); checklists 19 to 24 (M18+).

### Checklists 19 to 22 (M18, 2026-12-17)

PR #38, merged 2026-12-18 (`ed38db27`), not released; record in `docs/M18-CLOSEOUT.md`, decisions D-163 to D-176.
- Each checklist is ticked item by item with an evidence pointer (a file, a test, a CI run id or a D-number).
- Lines a decision meets differently keep their wording and are ticked "Amended" with the D-entry (D-175 collects the
  checklist 19 and 20 ones; D-170 and D-172 the analytics ones). N/A lines are ticked with their reason.
- "Not built by decision" lines stay open with their D-entry. Two D-175 calls are still **pending owner confirmation**
  (release notes hand-written, the rollback drill's scope on production); their lines stay open until the owner
  confirms. The third, no `app.`/`api.` subdomains, was confirmed on 2026-12-18 (Q-origin, D-177); its line stays open
  as "not built by decision".
- What is left is marked **[owner]**, or Deferred (M18 close-out).
- Re-counted in M18: checklists 04 and 11, whose deadlock-retry lines are ticked Amended (D-171: the 17
  interceptor-held lock routes re-run once). 04 is now 23 ticked and 12 open; 11 is 37 ticked and 3 open.
- Gaps 26 (ESLint) and 27 (product analytics) are updated above.

| Checklist | Ticked | Left open | Main open items |
|---|---|---|---|
| 19 Code quality and architecture | 26 | 11 | `exactOptionalPropertyTypes`, shared response types, feature folders, the offline-module leaks, the shared permission matrix (optional T15, dropped), knip (deferred); import rules (no plugin); domain events and Prettier (not built by decision, D-175); the glossary's native read and the fresh-clone run (owner) |
| 20 DevOps, CI/CD and environments | 15 | 20 | branch protection and limited production access, the release tag, the rollback drill, the production-size rehearsal, the SW update check at a release, maintenance window, resource review, cost, usage alerts (owner); staging, its config and seeding, previews, deploy on merge (not built by decision, D-175); release notes, subdomains, the staging rollback (D-175, pending owner confirmation); the lock check on new migrations; feature flags (deferred) |
| 21 Onboarding, support and customer success | 15 | 15 | the WhatsApp number, support hours, inbox, coverage for new markets, videos, role guides, sales summary, pilot contact, the request log, the unaided signup run, sent-message screenshots (owner); phone verification; demo data, the manual refresh (deferred); the transactional-templates line, left open: SMS and WhatsApp (the welcome email, the help centre with search, contextual help, "What's new", the maintenance notice and the setup-service runbook were built in M26, D-197; the invite and payment-failed emails are ruled out; the service's price and time allowance are the owner's) |
| 22 Product analytics | 19 | 2 | the monthly review and the production Metrics screenshot (owner); signups by source and the sync issue rate were built in M26 (D-197) |

### Checklists 23 and 24 (M19, 2026-12-18)

PR #40 (branch `m19-checklists-23-24`), open, not merged, not released; record in `docs/M19-CLOSEOUT.md`, decisions
D-177 to D-187.
- Each checklist is ticked item by item with an evidence pointer (a file and symbol, a test name or a D-number; no SHAs).
- Lines a decision meets differently are ticked "Amended" with the D-entry (D-177 the social image, D-179 the setup
  offer, D-180 and D-186 the platform tools, D-187 01:14 and 08:64). "Not built by decision" lines stay open with their
  D-entry.
- **Answered by the owner on 2026-12-18:** Q-origin (yes), so checklist 23's two "app subdomain noindex" lines are
  ticked Amended (D-177); R18, so 08:64 is ticked Amended (D-187); R8, so checklist 24's secret-rotation line carries a
  confirmed schedule but stays open as a cadence line until a first rotation is logged (D-185), per amendment A6.
- **Checklist 24's cadence lines** stay open until a cycle has run and been logged (D-185); each carries its calendar
  row, runbook and log. Only the restore drill (run 2026-12-11) is ticked. The daily job lines also wait on the M14 to
  M19 release. The Docker run of `scripts/ops-job-test.sh` passed on 2026-12-18 (exit 0), so it no longer holds any
  line; no tick changed.
- **Checklist 23's pilot gate ("All `[v1]` items verified for pilot")** stays open: owner answer Q-gate (D-187) counts
  01:18, 08:27 and 10:28 as met, and six owner lines remain (01:10, 08:76, 09:40, 09:65, 11:54, 16:16).
- **Re-counted in M19:** 01 (01:14 ticked Amended, D-187): 40 ticked, 23 open. 08 (08:64 ticked Amended, D-187): 42 and
  3. 23 (the two noindex lines, D-177): 15 and 15. 06 (06:12, 06:14, 06:16, D-184): 35 and
  9. 11 (11:86, the report-to-item-card link): 38 and 2. 14 (14:91 Amended, M17 close-out O6 and D-175): 36 and 2.
  19 (the offline module isolated, D-182): 27 and 10. 20 gains an M19 evidence line (the env-doc test, D-183), no
  count change.

| Checklist | Ticked | Left open | Main open items |
|---|---|---|---|
| 23 Marketing site and launch | 15 | 15 | the `[v1]` pilot gate (six owner lines); help center (built in M26, live at release) and the status link's variable; real screenshots (not built by decision, R1); legal pages (counsel, R5); trademarks, Turkish, testimonials, target searches, pilot period, live Paystack, phone alerts, launch plan, sales summary (owner); a manual Lighthouse run of the released landing |
| 24 Ongoing operations and maintenance | 4 | 29 | every cadence line until its first logged cycle (D-185); the daily jobs (live only from the release; `ops-job-test.sh` passed 2026-12-18); secret rotation (R8 confirmed; open until a first rotation is logged); the `.ics` import and the operations-log lines (owner); help center (`help-review` row added in M26, no cycle logged); ODPC (only once registered) |

## Open owner and client decisions (not code)

HANDOVER §18 Q1 to Q8 (Q4 Paystack chosen, merchant account pending; Q7 product name and domain blocks several items above), confirmations of D-035 to D-063, the pilot mapping files, the 119 excluded rows, and a stable staging URL. Full list: `docs/AGENT-HANDOVER.md` §7 and `docs/M7-CLOSEOUT.md` "Owed to you".
