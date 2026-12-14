# M14 close-out: authentication and sessions, authorization and multi-tenancy, application security (checklists 08, 09, 10)

This record covers branch `m14-checklists-08-10`, off master `cd8a4fe` (M13 merged and released). The commits run from
the plan (`37ef46f`) through the final fix wave (`156e675` to `c734368`) and the commit that adds this file. `git log
--oneline cd8a4fe..m14-checklists-08-10` lists them. The plan is `docs/superpowers/plans/2026-12-13-m14-checklists-08-10.md`;
the decisions are D-106 to D-116. The audits it started from are `.superpowers/sdd/2026-12-13-m14-checklists-08-10/audit-{08,09,10}.md`
(git-ignored scratch; the findings they held are now in the checklists and `docs/THREAT-MODEL.md`).

**Status:**
- Tasks 0 to 13 are implemented, each reviewed by a fresh reviewer; every Critical or Important finding was fixed in a fix
  round and re-reviewed. The final whole-branch review (10 cross-task seams traced) found no Critical or Important issue;
  its six Minors and two controller rulings were fixed in one wave and re-reviewed clean.
- Nothing was released. No Railway command was run and no production URL was touched. **Two Railway settings must change
  before this release (see "Owed to you"), or the API will not boot.**

## Owner rulings this milestone carries

| # | Ruling |
|---|---|
| O1 | Tenant two-step sign-in (TOTP) is optional for every user, with recovery codes; MANAGEMENT gets a dismissible nudge and can reset another user's lost authenticator. |
| O2 | A lockout emails the user and writes audit rows (with IP and device). |
| O3 | A storekeeper's price on a receipt is refused (`PRICE_NOT_ALLOWED`), not silently dropped. |
| O4 | Asset screens are scoped to the user's own project for STOREKEEPER and ACCOUNTANT. |
| O5 | Users of archived projects keep read-only sign-in. |
| O6 | Last sign-in device and IP are visible to MANAGEMENT only. |
| O7 | The OWASP ZAP baseline runs against the local production stack only. |

## What M14 built

| Task | What | Decision |
|---|---|---|
| 0 | Handover: M13 released, M14 in progress | |
| 1 | A storekeeper's price is refused on receipts and corrections; a correction that changes the item counts as a new price; the sync-issue retry form hides the price | D-106 |
| 2 | Deny-by-default roles: `RolesGuard` refuses a route with no declared roles (`NO_ROLE_DECLARED`); `@AnyTenantRole()`; a role matrix test over every route | |
| 3 | IDOR fixtures for body ids, a seat-race test (10 parallel requests at seat 2 of 3), asset scope for scoped roles (`availableQty`/`value` null), `CLIENT_LEVEL` 1 → 2, edit-request source checks at submit | D-107 |
| 4 | Schema caps (lines, serial numbers, quantities, timezone), named-field company update, a validation-coverage test, a mass-assignment test, lint bans on `dangerouslySetInnerHTML` and `$queryRawUnsafe` | |
| 5 | Tokens carry `iss`/`aud`; refresh cookie `__Host-raseed_refresh` (dual-written with `raseed_rt` for 30 days); same-origin CSRF check (`CSRF_REJECTED`) | D-108 |
| 6 | Last sign-in device and IP; `USER_LOGIN_FAILED`/`USER_LOGIN_LOCKED` audit rows; lockout email; platform lock row | D-109 |
| 7 | Tenant TOTP API: `user_mfa` (RLS), `TENANT_MFA_KEY`, `MFA_REQUIRED` challenge, `/auth/mfa/verify`, `/me/mfa/*`, MANAGEMENT reset, CLI `tenant:reset-mfa` (`--email` or `--phone`); change-password spends the shared lock budget | D-110 |
| 8 | Tenant TOTP web: code step, QR enrolment, recovery codes shown once, the nudge, the Users-row reset; the menu reads "Password and sign-in" | D-110 |
| 9 | Per-user, per-company and heavy-route rate limits on signed-in routes (user 600/60 s, sync 60/60 s, import 20/10 min, export 30/60 s per company); one PDF render per company; logout never throttled | D-111 |
| 10 | Import zip limits counted on real inflated bytes (50 MiB total, 100:1 per entry past 1 MiB, 10,000 entries, no overlapping entries), 200 columns per sheet (closes M4B gap A2) | D-112 |
| 11 | Real-Chromium SSRF proof (found `<link rel=prefetch>` escaping `page.route`; the PDF context is now offline and routed), formula-injection table over the four xlsx writers, API helmet (frame DENY, CSP `default-src 'none'`), `caddy:2.11.9-alpine`, Dependabot docker, `onlyBuiltDependencies`, a Playwright version-drift test | D-115 |
| 12 | argon2 cost from `ARGON2_MEMORY_KIB`/`ARGON2_TIME_COST` with an upgrade-only rehash at sign-in; `normalizeLoginIdentifier` (one phone rule everywhere); Users "View only" note; a browser test that no token reaches web storage | D-113 |
| 13 | `docs/THREAT-MODEL.md`; checklists 08–10 ticked with evidence; ZAP baseline; D-114 (the company row `FOR NO KEY UPDATE` lock) | D-114 |
| Fix wave | Permissions-Policy header, D-116 passkeys considered and deferred, device on change-password lockouts, generic 500 for a missing `TENANT_MFA_KEY`, MFA events in the audit filter, doc corrections | D-116 |

## Gates (all on `c734368`, the head before this file)

| Gate | Result |
|---|---|
| `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `lint:rtl:test`, `lint:tokens:test`, `docs:errors:test`, `test:e2e:guard` | exit 0 |
| `pnpm -r --workspace-concurrency=1 test`, `pnpm --filter @raseed/web test:scripts` | exit 0 |
| API e2e (three sequential shards, `--runInBand`) | 457 + 581 + 482 = **1,520 passed**, 80 suites |
| Browser e2e (`pnpm test:e2e:browser`) | **121 passed** |
| `pnpm build`; docker builds of `api`, `web`, `ops` | exit 0 |
| `pnpm audit --prod --audit-level high` | exit 0: 2 low, 6 moderate, 1 high (the zod advisory `GHSA-mrhx-c7xc-m3w5`, ignored in `auditConfig`, gap 26, owner item) |
| gitleaks (full history, redacted) | 653 commits scanned, no leaks found |
| Staging smoke (`scripts/staging-smoke.sh`) at `1928947` | PASS |

The machine is short of memory, so the API e2e ran in three shards one after another rather than in one jest process;
CI runs it whole.

## ZAP baseline (O7)

`zap-baseline.py -t http://web:8080` against the local production stack (`raseed-staging-smoke`) at `1928947`. Report:
`out/zap/zap-report.html` (git-ignored). **FAIL 0, WARN 4, PASS 64.**

| Alert | Disposition |
|---|---|
| 10049 Storable and cacheable content | Intended. Hashed `/assets/*` are `public, max-age=31536000, immutable`; `index.html`, `locale-boot.js` and the service worker are `no-cache`. |
| 10063 Permissions-Policy header not set | **Fixed** in the fix wave (`156e675`): every powerful feature the app does not use is denied; the clipboard is left alone for the copy buttons. |
| 10109 Modern web application | Informational (ZAP noting a single-page app). |
| 90004 Cross-Origin-Embedder-Policy missing | Not adopted. The app needs no cross-origin isolation (no `SharedArrayBuffer`), and `require-corp` would risk the Paystack hand-off and font loads for no gain. |

## Security review (M14-m)

The final whole-branch review (`final-review.md` in the plan workspace) traced ten seams: MFA API to web, rate limits to
the MFA and sync paths, the PDF slot to the offline render context, the refresh cookie and CSRF rule to sign-in and the
pilot loader, the account lock to MFA verify, change-password and rehash, the phone rule to every lookup, the role matrix
and validation coverage to every new route, asset scope to the web, `PRICE_NOT_ALLOWED` to the retry form, and API
headers to downloads. All held. It also checked: the new tenant table `user_mfa` has RLS forced, a tenant policy and
grants for the app role only; no new raw SQL with interpolation; no TOTP secret, recovery code, `mfaToken` or token in
logs, audit rows, Sentry or web storage; en/ar key parity across all namespaces.

Residual risks are listed per area in `docs/THREAT-MODEL.md`. The ones worth knowing:
- An enrolled user's sign-in costs 2 of the 10-a-minute per-IP login allowance, so one office NAT gets about 5 two-step
  sign-ins a minute (`AUTH_LOGIN_RATE_LIMIT` raises it; D-111).
- A revoked or replaced session's access token still spends its user's rate-limit bucket for up to 15 minutes (D-111).
- Raising the argon2 cost opens a temporary account-enumeration timing gap until each user signs in again (D-113).
- The heap cost of a worst-case 50 MiB sheet was not measured (D-112).
- Each PDF guard layer rests on one Chromium behaviour; the SSRF spec is the signal on a Playwright bump (D-115).

## Owed to you

1. **Set `TENANT_MFA_KEY` on the Railway `api` service before releasing**, or the API will not boot: `openssl rand -base64 32`,
   different from `PLATFORM_MFA_KEY`; keep a copy in `out/railway/tenant-mfa-key.txt` (DEPLOY-RAILWAY.md).
2. **Raise `AUTH_DATABASE_URL`'s `connection_limit` from 5 to 10** on Railway with this release (D-111).
3. If `MIN_CLIENT_LEVEL` is pinned on Railway, raise it to 2 only after this web release is live (D-103, Task 3).
4. After the release: `curl -X POST -H "Origin: https://raseedstock.com" https://raseedstock.com/api/auth/refresh` with no
   cookie answers 401, not 403 (the CSRF rule lets same-origin through).
5. After the release: the HTTP → HTTPS redirect, a securityheaders.com grade, a live CSP walk through the app, a screenshot
   of the refresh cookie's attributes (`__Host-`, Secure, HttpOnly, SameSite), and one live forgot-password email to an inbox.
6. Q1 (seat counting) and Q2 (ACCOUNTANT scope) sign-off; a pen test before GA; HSTS preload if wanted; the security.txt
   mailbox (M11-f); accepting or fixing the zod high (gap 26).
7. A native Arabic speaker to read the new copy (two-step sign-in screens, the phone hint, "View only").
8. A real `scripts/staging-smoke.sh` run before the release (it passed locally at `1928947`).
9. **Dated follow-up, 2027-01-13** (30 days after release): make the refresh token's `iss`/`aud` strict and stop reading the
   legacy `raseed_rt` cookie (D-108).
10. Check the first monthly Dependabot docker run: the Node base image comes through `ARG NODE_IMAGE` and may need a manual
    bump (D-115). A Playwright Dependabot PR stays red until the `apps/api/Dockerfile` line is edited, by design.

## Known gaps: deferred minors

- A CORRECT edit request with a changed price is not refused at submit; the approver approves it explicitly (D-106).
- `apps/api/src/platform/platform.service.ts` still puts the `PLATFORM_MFA_KEY` reason in a 500 body (production cannot reach
  it: the boot guard). Fix in M15 with the tenant change's pattern.
- A secret stored under an unknown key gives a 500 on TOTP sign-in; a recovery code still works, and `tenant:reset-mfa`
  recovers (runbook). A stable error code can come later.
- The MFA nudge is hidden for the whole trial of a phone-only founder while the verification banner shows; nudge keys are
  never pruned (tiny).
- Role matrix: platform-realm routes should also be required to be public; no probe that public routes answer without a
  token. Validation coverage misses `@Req().body`, custom decorators and pipes passed as a class (documented in the spec).
- Flakes seen once and not reproduced: `VerificationBanner.test.tsx` teardown ("window is not defined"),
  `guards.e2e` "refuses a stale token after the home project changes".
- The background lock audit takes a second pool connection while the caller's transaction is open (never awaited inside
  it; covered by the pool raise).
- The trusted-proxy test uses `TRUST_PROXY=1`, production uses 3.

## What M15 inherits

M15 (checklists 11–14) branches from master after this merges. Every new route needs a role-matrix row and a validation
pipe for every argument; new import or export routes take the `import`/`export` throttle decorator; a new xlsx writer
joins the formula-injection table; trust-boundary changes update `docs/THREAT-MODEL.md`.
