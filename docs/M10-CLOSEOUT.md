# M10 close-out: account security

I wrote this at the end of the M10 session so that the next session can start from it rather than from the
ledger. It covers branch `m10-account-security`, which is stacked on the opener branch `docs/opener-16-17`
(`a84253c`, PR #20). The commits run from the plan (`612440c`) through the final fix wave (`adb4d6d`),
plus this close-out commit. `git log --oneline a84253c..m10-account-security` lists them.

**Status:**
- All 10 tasks are implemented, and each passed its task review. Tasks 1, 4 and 6 needed one fix round
  each.
- The final review of the whole branch returned "with fixes", with 4 Important and 0 Critical findings.
  Its fix wave (`5dc4804`..`adb4d6d`) passed a scoped re-review. The minors left over are under Known gaps.
- **Suites, run locally after the fix wave** (the fixer's full run before its docs follow-up `adb4d6d`;
  lint, typecheck, `load-pilot` and `platform-mfa` re-run at `9c38789`):
  - API e2e, full and in band: 1256/1256 (70 suites).
  - API unit: 664. Web: 1122 (90 files). Browser: 26/26.
  - Lint, typecheck, RTL lint, the e2e guard and the production build pass (`pnpm build` on `adb4d6d`).
  - `scripts/staging-smoke.sh` passes on the built api and web images (production mode, so the
    `PLATFORM_MFA_KEY` boot guard and the pilot loader's opt-in enrolment are exercised).
  - `scripts/ops-job-test.sh` passes (backup, restore, extraction, synthetic), and so does
    `scripts/backup-restore-drill.sh` (re-run at `9c38789`). The drill restores `rate_limit_buckets` and
    `platform_audit_logs`; the ops test checks `raseed_backup` reads every table, the new ones included.
  - The smoke, ops and drill logs are in `out/evidence/m10-gates-9c38789/` (git-ignored).
- **The branch is not merged.** That waits on the owner. Merging it also merges the opener (PR #20).

M10 closes audit gaps 8, 10, 12 and 13 in `docs/raseed-checklists/00-AUDIT.md`, and gap 7 for platform
admins only: tenant-user 2FA stays open. It also fixes the Railway log-level bug found in the opener. The
plan is `docs/superpowers/plans/2026-12-11-m10-account-security.md`; the decisions are D-085 to D-089.

## What M10 built

1. **A generated cross-tenant suite (gap 13).** `apps/api/test/tenancy-generated.e2e-spec.ts` discovers
   every route, needs a fixture for every path parameter, and probes each with tenant B's and project P2's
   ids. Request-body ids are covered by the cross-tenant-fk tests and RLS, not generated. No leak was found.
2. **Railway log levels.** pino writes `"level":"warn"` labels, so Railway shows warnings as warnings.
3. **A Postgres rate-limit store (gap 10).** `rate_limit_buckets`, used by the throttler through the
   `raseed_auth` client. Buckets now survive restarts and are shared between replicas.
4. **A per-account failed-sign-in limit (gap 8).** 10 failures per 15 minutes per account, reserved
   atomically before the password check. Unknown identifiers are keyed by HMAC. A password reset (self or
   MANAGEMENT) or change clears it.
5. **A platform audit table (gap 12).** `platform_audit_logs`, append-only by trigger, shown in the console
   at Platform → Audit.
6. **Mandatory TOTP for platform admins (gap 7, platform only).** Enrolment at the next sign-in, 10 recovery
   codes, a recovery-code count after use, and a CLI reset that can also set a new password
   (`docs/runbooks/platform-mfa.md`).
7. **A breached-password check.** HIBP k-anonymity on signup, change, reset and platform-admin creation;
   fail-open after 3 s.

## Rulings I made

Quoted verbatim from the ledger and the plan, in the order made. Each says what it costs if it is wrong.

**Plan rulings (made while writing the plan):**

- **M10-a:** 2FA ships for **platform admins only**, mandatory. Tenant-user TOTP (optional for MANAGEMENT) is deferred to a later milestone: it touches offline login and the single-device rule. *Cost if wrong:* a tenant account takeover by password alone stays possible until then.
- **M10-b:** Enrolment is forced at the next platform sign-in, not pre-provisioned. *Cost if wrong:* someone who already holds an un-enrolled admin's password could enrol first. **The owner should sign in and enrol both admins right after the release.**
- **M10-c:** Lost-device recovery has two paths: one of 10 single-use recovery codes, or `pnpm --filter @raseed/api platform:reset-mfa --email` run with production DB access (`docs/runbooks/platform-mfa.md`). *Cost if wrong:* if both admins lose their devices and codes, recovery needs Railway access.
- **M10-d:** The per-account limit is **10 failures per 15 minutes per identifier**, answered as `RATE_LIMITED` (429) like the IP throttle, for known and unknown identifiers alike. A success clears it. *Cost if wrong:* an attacker can keep a known user locked out for 15-minute windows; password reset still works.
- **M10-e:** The shared rate-limit store is **Postgres**, not Redis (the $30 spend cap). *Cost if wrong:* a few extra small writes per auth request; fine at pilot scale.
- **M10-f:** The breached-password check is **fail-open** with a 3 s timeout (logs `warn`). Any count ≥ 1 is refused with `PASSWORD_BREACHED`. It runs on signup, change, reset and platform-admin creation, never on login. Server-generated temporary passwords are not checked. *Cost if wrong:* during an HIBP outage a breached password can be chosen.
- **M10-h:** The rate-limit store uses the `raseed_auth` client (pre-authentication traffic already runs as that role). `src/auth/pg-throttler.storage.ts` becomes a second ESLint-allowed consumer of `unsafeCrossTenantAuth`, with its call sites marked and counted like `auth.service.ts`'s. `raseed_auth` gets rights on `rate_limit_buckets` only. *Cost if wrong:* one more file holds the pre-auth client; the table holds hashes and counters, no tenant data.
- **M10-g:** Platform audit rows are kept indefinitely, with the IP (D-063's reason to keep the IP only in logs is gone). A failed sign-in stores the admin id when the email matches an admin, otherwise null, and never the typed email. *Cost if wrong:* the retention policy needs a purge job later (checklist 15).

**Execution rulings (ledger):**

- R1: Task 5 updates the route-count comments for its own new route (GET /platform/audit) and any allowlist need; Task 7 adds its 3. — keeps each task's suite green — cost: none.
- R2: Each task bumps the directory "N of M" markers by its own new call sites; the final number is stated in each commit message. — the plan's "9 to 11" was an estimate — cost: comment churn only.
- R3: PLATFORM_MFA_KEY is required at boot in production only; outside production, when absent, MFA operations throw INTERNAL. .env.example, .env.test.example and ci.yml carry a fixed non-secret dev/test key. — tests and CI need a key; dev stays bootable — cost: a dev without the key cannot sign in to the platform console (clear error).
- R4: Browser e2e uses its own copy e2e/helpers/totp.ts (RFC 6238, ~20 lines), with the RFC vector asserted in one line. — the e2e TS project does not compile apps/api source — cost: a duplicated small algorithm.
- R5: Task 6 pins the pure replay rule (step > lastStep); Task 7 pins the DB-level race (conditional UPDATE, parallel-call test). — matches the plan's own amendments — cost: none.
- Task 4: Ruling R6: reserve atomically — hit(key) BEFORE verify, refuse 429 when returned count > limit; success clears; ACCOUNT_INACTIVE stays counted. Overrides the plan's assertNotLocked-then-recordFailure order — the control must hold under concurrency (spec intent) — cost: a correct-password login also bumps the count before clear (harmless).
- Task 4: Ruling R7: unresolved-identifier key uses HMAC-SHA256 under a key derived (HKDF-SHA256, info "raseed-account-lock") from JWT_ACCESS_SECRET instead of plain sha256 — plain sha256 of an email/phone is dictionary-reversible, which defeats "never plaintext" — cost: rotating JWT_ACCESS_SECRET resets unresolved-identifier counts (acceptable).
- Task 4: Ruling R8 (⚠️ platform lockout): accepted DoS risk on a known admin email; escape hatch added in Task 7: the CLI reset (platform:reset-mfa) also clears acct:platform:id:<adminId>, and the runbook documents `platform:unlock`-equivalent use. Carry into Task 7 dispatch — cost: recovery needs Railway access.
- Task 5: Ruling R9: keep auditing a correct-password inactive-admin sign-in as PLATFORM_SIGN_IN_FAILED reason ACCOUNT_INACTIVE — useful forensic signal, no PII — cost: none.
- Task 7: Ruling R10: the platform password step no longer clears the account lock while MFA is pending; clear only when a full token is issued — the password is no longer the whole sign-in — cost: none.
- Task 7: Ruling R11: confirm/verify return the existing session shape {accessToken, expiresIn, admin} not {token} — consistent with today's platform session — cost: none (Task 8 builds on it).
- Task 7: Ruling R12: web console sign-in + e2e/m6-subscriptions.spec.ts are broken between Task 7 and Task 8; Task 8 must restore both (carry) — branch is not pushed until all tasks done — cost: none.
- Task 7: Ruling R13: runbook uses `railway ssh --service api -- node dist/scripts/reset-platform-mfa.js` (private DB host) — matches DEPLOY-RAILWAY §6 — cost: none.
- Task 7: Ruling R14: enroll/start does not spend the account budget — nothing is guessed there; IP-throttled — cost: an attacker with a valid password can churn pending secrets (no gain).
- Final: Ruling R15: I3 is fixed by (a) surfacing recoveryCodesRemaining in the console after a recovery-code sign-in (en/ar), and (b) an optional new breach-checked password on reset-platform-mfa (env PLATFORM_ADMIN_PASSWORD, same as create-admin) set in the same statement; deactivation stays an owner-run SQL step documented in the runbook until an M11 admin-maintenance CLI — cost: deactivation still needs Railway SQL access.
- Final: Ruling R16: R15(c) corrected — the SQL uses the real column "sessionVersion" and runs via `railway connect postgres` (the repo's established superuser SQL route), not railway ssh — the ruling's text was wrong on both — cost: none.
- Final: parked — runbook §3 non-interactive railway ssh form puts the new password on local argv/history — Ruling: real but minor; mirrors the existing create-platform-admin form; close-out lists it, M11 admin CLI should read from stdin — cost: password in the operator's shell history if they use that form.

## Owed to you

Items 1–3 must happen in this order around the release; the release itself is yours
(`git push origin origin/master:release` after merging).

1. **Before the release: set `PLATFORM_MFA_KEY` on the Railway `api` service.** Generate it with
   `openssl rand -base64 32` and keep a copy in `out/railway/platform-mfa-key.txt`. Without it the
   production boot guard stops the deploy (`docs/DEPLOY-RAILWAY.md`). Losing it later means every admin
   re-enrols (`docs/runbooks/credential-rotation.md`).
2. **Right after the release: sign in to the console and enrol both platform admins** with an
   authenticator app (Ruling M10-b). Until you do, whoever holds an admin's password can enrol first.
3. **Store each admin's 10 recovery codes offline** (printed, or next to the age key). They are shown once.
4. **Only after step 2, run any `pilot:load` against production.** The loader now refuses an un-enrolled
   admin unless `PILOT_PLATFORM_ENROL=1` is set, which only the staging scripts pass.
5. **A WhatsApp number for the incident runbook** (`docs/runbooks/incident.md`), and a native review of its
   Arabic templates (D-029).
6. **Merge PR #20 (opener) and the M10 PR** when you are happy with them.

## Client questions

- **Tenant-user 2FA (M10-a):** should MANAGEMENT users get optional TOTP, and when? It interacts with
  offline login and the single-device rule.
- **Lockout notification:** a locked account is not told by email or SMS today. Is that wanted?
- **Platform audit retention (M10-g):** rows are kept indefinitely. Is there a retention period the
  business or the ODPC expects?

## Known gaps

- **Tenant users still sign in with a password only** (gap 7 remains open for them).
- **The per-account limit has no progressive delay and no notification.** A known email can be kept locked
  out in 15-minute windows (R8); the escape hatches are a password reset for tenants and the CLI reset for
  platform admins.
- **Deactivating a platform admin is an owner-run SQL statement** (runbook §3) until an admin-maintenance
  CLI exists. That CLI should read passwords from stdin (the parked ruling above).
- **Gap 13's generated suite does not generate request-body ids**; those rely on the cross-tenant-fk tests
  and RLS. Its B snapshot excludes `companies` and `subscriptions`, which are not tenant models.
- **The verify-stage MFA token is reusable for its 5 minutes** (each try spends budget; D-088).
- **Unknown-email failed sign-ins add unbounded audit rows** under a distributed attack (capacity note,
  checklist 15). A purge needs a migration that changes the append-only trigger (D-087).
- **A refused pilot run spends one unit of the admin's sign-in budget.**
- **Deferred task minors,** none needed before merge per the final review: the rate-limit purge runs in
  the request path without an index on `expires_at`; the shared email/phone count reveals the link between
  them; a store fault on the success clear answers 500; the QR import failure is swallowed without Sentry;
  the breach check runs before the current-password and reset-token checks; plus test-only nits (fixture
  codes, selectors, a stale `railway ssh` comment in `platform-mfa.e2e-spec.ts`).
- **Checklist 17 "PITR or more frequent dumps"** stays open until a scheduled 6-hourly backup run is seen
  in `railway cron list --service backup`.

## What comes next

M11: audit gaps 9, 14, 15 and 24 (`docs/AGENT-HANDOVER.md`), plus the platform admin-maintenance CLI.
