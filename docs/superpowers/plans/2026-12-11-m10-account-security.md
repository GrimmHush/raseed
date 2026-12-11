# M10 Account Security Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close audit Priority 2 gaps 13, 12, 8, 7 and 10 in `docs/raseed-checklists/00-AUDIT.md`:
- generated cross-tenant and cross-project tests;
- a platform audit table;
- a shared rate-limit store and a per-account failed-login limit;
- TOTP 2FA for platform admins;
- a breached-password check.

It also fixes the Railway log-level parsing found on 2026-12-11.

**Architecture:**
- **Tenancy suite:** the route inventory from `subscription-readonly.e2e-spec.ts` moves into a shared test helper. A new spec drives every tenant route as tenant A, using tenant B's real ids and a STOREKEEPER confined to another project, and fails when a new route has no fixture.
- **Rate limiting:** a Postgres `ThrottlerStorage` replaces the in-memory Map, so every API instance shares one count. The per-account limit reuses the same store with a key derived from the login identifier, so it works the same for unknown identifiers (no enumeration).
- **Platform audit:** a global, append-only `platform_audit_logs` table, written through `PlatformDirectoryService` (the only holder of the platform client). It is read in the platform console.
- **Platform 2FA:** RFC 6238 TOTP, implemented on `node:crypto`. The secret is encrypted at rest with AES-256-GCM. There are ten one-time recovery codes, and a CLI reset for a lost device. Login becomes two steps with a short-lived MFA token. Enrolment is forced at the next sign-in, so neither existing admin can be locked out.
- **Breached passwords:** a `BreachedPasswordChecker` provider (HIBP range API, padded, 3 s timeout, fail-open) is called wherever a user chooses a password.

**Tech Stack:** NestJS 10, Prisma 6.1, PostgreSQL 16 (FORCE RLS), `@nestjs/throttler` 6.4.0, argon2 0.41.1, React 18 + Vite, zod (`packages/shared`), Jest/Vitest, Playwright.

**Spec:**
- `docs/raseed-checklists/00-AUDIT.md` gaps 7, 8, 10, 12 and 13.
- Checklists `08-authentication-and-sessions.md`, `09-authorization-and-multi-tenancy.md` and `10-application-security.md`.
- `docs/AGENT-HANDOVER.md` §1, "M10".
- D-008, D-009, D-029, D-053 and D-063 (`docs/DECISIONS.md`).
- `HANDOVER.md` wins on business rules.

## Global Constraints

- **Branch:** `m10-account-security`, stacked on `docs/opener-16-17` (PR #20, docs only; master `b161fbb` plus the opener). It lands as one PR, merged only on the owner's word. Nothing touches the live Railway project: no variables, no pushes to `release`.
- **Migrations:**
  - Write them with `prisma migrate diff` plus hand-written SQL, and apply them with `db:deploy:test` and `db:deploy`.
  - Never use `migrate dev`.
  - Run the drift check after each migration (`docs/AGENT-HANDOVER.md` §4).
  - The new tables are **not tenant tables**: no RLS policy and no `TENANT_MODELS` entry. Every table is REVOKEd from `PUBLIC`, `raseed_app` and `raseed_auth` except where a task grants it. New tables are added to the TRUNCATE list in `apps/api/test/helpers/app.ts`.
- **Error codes are append-only** (`packages/shared/src/errors.ts`, new codes at the end). Each new code needs en and ar text in `apps/web/src/locales/{en,ar}/errors.json`.
- **Web copy:** en and ar for every string, Western digits, logical CSS only, and `pnpm lint` includes `lint:rtl`.
- **Never log or store** a password, a TOTP code, a TOTP secret in plaintext, a recovery code in plaintext, or a login identifier in plaintext outside the users table. Rate-limit keys use `sha256(normalized identifier)` hex.
- **Pin exact dependency versions.** Prefer no new runtime dependency. The one allowed is a QR encoder for the web enrolment screen (`qrcode`, exact version, with a peer-range check). The CSP already allows `img-src data:`.
- **New env variables (API):**
  - `PLATFORM_MFA_KEY`: base64 of 32 bytes. Required when `NODE_ENV=production` (a D-058 boot-guard failure if absent or the wrong length). Tests and dev use a fixed key from `.env.test` / `.env.example`.
  - `BREACHED_PASSWORD_CHECK`: `hibp|off`. Default `hibp` in production, `off` otherwise.
  - `AUTH_ACCOUNT_FAIL_LIMIT` (default 10) and `AUTH_ACCOUNT_FAIL_TTL` (seconds, default 900).
  - All of them are documented in `.env.example` and `docs/DEPLOY-RAILWAY.md`.
- **Backups:** `raseed_backup` reads new tables through `ALTER DEFAULT PRIVILEGES FOR ROLE raseed_owner` (`docker/provision-backup-role.sql`:43). Migrations must be created as `raseed_owner` (they are). The final gate runs `bash scripts/ops-job-test.sh` and `bash scripts/backup-restore-drill.sh`, and both must pass with the new tables.
- **Production-mode stacks outside Railway:** `docker-compose.staging.yml` (`NODE_ENV: production`, used by `staging-smoke.sh` and `staging-up.sh`) gets `PLATFORM_MFA_KEY` (generated per stack, like its other secrets) and `BREACHED_PASSWORD_CHECK: off`. Check every other place that boots the API in production mode (`playwright.config.ts`, CI) and give it the same treatment.
- **`PLATFORM_MFA_KEY` is a recovery secret:** add it to `docs/runbooks/credential-rotation.md` (losing it means every admin re-enrols through the CLI reset; rotating it means the same) and to the secrets table in `docs/AGENT-HANDOVER.md` §1.
- **CI budget:** the API e2e job uses about 15 of its 20 minutes. Before Task 1 and Task 7 add heavy specs, read the last run's job time (`gh run list`, `gh run view`). If the job would pass about 18 minutes, raise its timeout in `ci.yml`, keeping the pool limits, and say so in the PR.
- **Single active device, offline login and existing sessions stay as they are.** Tenant-user 2FA is out of scope (Ruling M10-a).
- **Before pushing,** read `.github/workflows/ci.yml` and run every step it runs. The full API e2e may exhaust local memory; CI is the authority.

## Rulings made in this plan (quote verbatim in `docs/M10-CLOSEOUT.md`)

- **M10-a:** 2FA ships for **platform admins only**, mandatory. Tenant-user TOTP (optional for MANAGEMENT) is deferred to a later milestone: it touches offline login and the single-device rule. *Cost if wrong:* a tenant account takeover by password alone stays possible until then.
- **M10-b:** Enrolment is forced at the next platform sign-in, not pre-provisioned. *Cost if wrong:* someone who already holds an un-enrolled admin's password could enrol first. **The owner should sign in and enrol both admins right after the release.**
- **M10-c:** Lost-device recovery has two paths: one of 10 single-use recovery codes, or `pnpm --filter @raseed/api platform:reset-mfa --email` run with production DB access (`docs/runbooks/platform-mfa.md`). *Cost if wrong:* if both admins lose their devices and codes, recovery needs Railway access.
- **M10-d:** The per-account limit is **10 failures per 15 minutes per identifier**, answered as `RATE_LIMITED` (429) like the IP throttle, for known and unknown identifiers alike. A success clears it. *Cost if wrong:* an attacker can keep a known user locked out for 15-minute windows; password reset still works.
- **M10-e:** The shared rate-limit store is **Postgres**, not Redis (the $30 spend cap). *Cost if wrong:* a few extra small writes per auth request; fine at pilot scale.
- **M10-f:** The breached-password check is **fail-open** with a 3 s timeout (logs `warn`). Any count ≥ 1 is refused with `PASSWORD_BREACHED`. It runs on signup, change, reset and platform-admin creation, never on login. Server-generated temporary passwords are not checked. *Cost if wrong:* during an HIBP outage a breached password can be chosen.
- **M10-h:** The rate-limit store uses the `raseed_auth` client (pre-authentication traffic already runs as that role). `src/auth/pg-throttler.storage.ts` becomes a second ESLint-allowed consumer of `unsafeCrossTenantAuth`, with its call sites marked and counted like `auth.service.ts`'s. `raseed_auth` gets rights on `rate_limit_buckets` only. *Cost if wrong:* one more file holds the pre-auth client; the table holds hashes and counters, no tenant data.
- **M10-g:** Platform audit rows are kept indefinitely, with the IP (D-063's reason to keep the IP only in logs is gone). A failed sign-in stores the admin id when the email matches an admin, otherwise null, and never the typed email. *Cost if wrong:* the retention policy needs a purge job later (checklist 15).

## Review Focus

1. **A replayed TOTP code** (the same code twice within its 30 s window, or an old code within ±1 step after a newer one was used) must be refused. Pinned in Task 6 (`totpLastStep`).
2. **An admin who is half-way through enrolment** (password accepted, QR shown, never confirmed) and signs in again must get a fresh secret and must not be treated as enrolled. A pending secret never satisfies MFA. Pinned in Task 7.
3. **Two API instances, or a restart, during a brute-force run** must not reset the count. Pinned in Task 3 by building two Nest apps on one DB and counting across them.
4. **A route added later with a new path parameter name** must fail the tenancy suite until it has a fixture. Pinned in Task 1 (`unregistered param` test).
5. **The HIBP request hangs or returns garbage** (non-200, HTML, a truncated body): the password is accepted, a `warn` line is logged with no password or hash prefix, and the request returns within about 3.5 s. Pinned in Task 9.

---

### Task 1: Generated cross-tenant and cross-project suite (gap 13)

**Files:**
- Create: `apps/api/test/helpers/route-inventory.ts` (moved from `subscription-readonly.e2e-spec.ts`:69-100)
- Create: `apps/api/test/helpers/tenancy-fixtures.ts`
- Create: `apps/api/test/tenancy-generated.e2e-spec.ts`
- Modify: `apps/api/test/subscription-readonly.e2e-spec.ts` and the mustChangePassword route-inventory spec (`grep -ln discoverRoutes\|getControllers apps/api/test`): both import the helper; behaviour unchanged

**Interfaces:**
- Produces: `discoverRoutes(app: INestApplication): Route[]` with `Route = { key: string; method: string; path: string; isPublic: boolean; roles?: Role[]; access: Access }`. This is the existing shape. Tasks 5 and 7 add platform routes; they are `isPublic` to the tenant guard and excluded here.
- Produces: `buildTenantFixture(app, ctx, slug): Promise<TenantFixture>`. It holds a company with two projects, P1 and P2. P2 has one of every resource a path parameter can name, created through the API or `ctx.owner` (item, store, movement, transfer, asset, alert, edit request, import job, custom field, plan/list rows, user). It returns `{ ids: Record<string, string>; tokens: { management: string; storekeeperP1: string } }`, where `ids` is keyed by the fixture name.
- Produces: `PARAM_FIXTURES: Record<string, string>`, mapping `"METHOD /path:param"` (exact key) or `":param"` (fallback) to a fixture name in `ids`.

- [ ] **Step 1: Extract `discoverRoutes`** into the helper. Run `subscription-readonly.e2e-spec.ts`; it must still pass with the same route count.
- [ ] **Step 2: Write `tenancy-generated.e2e-spec.ts`** with tenants A and B (both built with `buildTenantFixture` once, in `beforeAll`; the throttle is reset between groups). Before the tests run, snapshot B with `snapshotTenant(ctx, companyIdB)`: for every table in `TENANT_MODELS`, `md5(string_agg(t::text, ',' ORDER BY id))` over B's rows, read through `ctx.owner`. Scope note for the close-out and checklist 09: ids sent in request **bodies** (for example a foreign `itemId` in a movement) are not generated here. `cross-tenant-fk.e2e-spec.ts` and RLS cover them. The tests:
  - `every parameterised tenant route has a fixture`: for each non-public route whose path has `:params`, every param resolves through `PARAM_FIXTURES`. A failure lists the missing keys.
  - `cross-tenant: A cannot read B by id`: each GET with B's ids and A's MANAGEMENT token gets 403 or 404, never 2xx.
  - `cross-tenant: A cannot write B by id`: each non-GET with B's ids and body `{}` gets a non-2xx. After all calls, `snapshotTenant(B)` is unchanged.
  - `cross-tenant: no list leaks B`: each parameterless GET (export routes included) returns a body that contains none of B's ids, and not B's company name.
  - `cross-project: a P1 storekeeper cannot reach P2 by id`: for each route whose role list includes STOREKEEPER (or has no list), call it with P2's ids and `storekeeperP1` → 403 or 404. Company-wide resources (items, stores, catalog, custom fields: list them in `COMPANY_WIDE_FIXTURES` with a one-line reason each) are skipped by name.
  - `cross-project: P1 storekeeper lists never contain P2 project-scoped ids`.
  - `unregistered param`: `resolveParams` on a synthetic route `GET /x/:brandNewParam` throws `no fixture for GET /x/:brandNewParam`.
- [ ] **Step 3: Run** `NODE_OPTIONS=--max-old-space-size=4096 pnpm --filter @raseed/api test:e2e -- tenancy-generated`. Every real leak it finds is a bug: stop and report it to the controller with the route and the response. Do not weaken the assertion.
- [ ] **Step 4: Commit** `test(api): generated cross-tenant and cross-project suite over the route inventory (13)`.

### Task 2: Log levels Railway can read

**Files:** Modify `apps/api/src/common/logging/pino-options.ts` and `pino-options.test.ts`.

- [ ] **Step 1: Failing test** `writes the level as a label`: a 404 request line has `"level":"warn"`, a 500 line `"level":"error"`, and a 200 line `"level":"info"`.
- [ ] **Step 2: Implement** `formatters: { level: (label) => ({ level: label }) }` in `pinoHttp`. Also give the app logger the same formatter if `AllExceptionsFilter` lines go through a separate pino instance: check that `logging.e2e-spec.ts` error lines carry the label too, and extend that e2e test with one assertion.
- [ ] **Step 3: Run** the unit tests and `test:e2e -- logging`, then commit `fix(api): log level labels, which Railway parses (16)`.

### Task 3: Shared rate-limit store in Postgres (gap 8, part 1)

**Files:**
- Create: migration `apps/api/prisma/migrations/<ts>_m10_rate_limits/migration.sql`, plus the model `RateLimitBucket` in `schema.prisma`
- Create: `apps/api/src/auth/pg-throttler.storage.ts` (+ `.test.ts`)
- Modify: `apps/api/src/auth/auth.throttle.ts` (`storage`), `apps/api/test/helpers/app.ts` (`resetThrottle` truncates the table; TRUNCATE list), `apps/api/.eslintrc.cjs` (Ruling M10-h). Check whether any test, drill or boot guard pins `raseed_auth`'s privileges exactly (`scripts/lib/pg-compare.sh`, `prisma.service.ts`, `test/*role*`) and update it to include the new table.
- Test: `apps/api/test/auth-throttle.e2e-spec.ts`

**Interfaces:**
- Table `rate_limit_buckets(key varchar(200) PK, hits int not null, expires_at timestamptz not null, blocked_until timestamptz null)`. GRANT SELECT, INSERT, UPDATE, DELETE to `raseed_auth` only.
- Produces: `class PgThrottlerStorage implements ThrottlerStorage`, whose `increment(key, ttlMs, limit, blockDurationMs, throttlerName): Promise<ThrottlerStorageRecord>` matches throttler 6.4's interface. It uses the `unsafeCrossTenantAuth` client (`raseed_auth`).
- Produces (for Task 4): `hit(key: string, ttlMs: number): Promise<number>` (returns the hits in the current window), `peek(key): Promise<number>`, `clear(key): Promise<void>`.

- [ ] **Step 1: Failing unit test** against the test DB (`pg-throttler.storage.test.ts`, or e2e if unit tests have no DB):
  - `counts within a window`: 3 increments → `totalHits` 3.
  - `resets after expiry`.
  - `blocks for blockDuration after the limit`.
  - `concurrent increments are not lost`: 20 parallel increments → 20.
- [ ] **Step 2: Implement** one atomic statement per increment: `INSERT … ON CONFLICT (key) DO UPDATE SET hits = CASE WHEN rate_limit_buckets.expires_at < now() THEN 1 ELSE rate_limit_buckets.hits + 1 END, expires_at = CASE … END RETURNING …`. Purge expired rows on roughly 1 in 100 increments (`DELETE … WHERE expires_at < now() - interval '1 hour'`), injectable for tests.
- [ ] **Step 3: Wire** `storage: new PgThrottlerStorage(prisma)` into `authThrottlerOptions`. Delete the in-memory comment that D-008 relied on, and point it to D-085.
- [ ] **Step 4: e2e** in `auth-throttle.e2e-spec.ts`: `the limit holds across two app instances`. Build two apps with `createTestApp` on the same DB, send 6 logins to app 1 and 5 to app 2 with the same IP and limit 10, and the 11th gets 429.
- [ ] **Step 5: Run** the migration drift check, the unit tests and `test:e2e -- auth-throttle`. Commit `feat(api): Postgres rate-limit store shared by every instance (8)`.

### Task 4: Per-account failed-login limit (gap 8, part 2)

**Files:** Create `apps/api/src/auth/account-lock.service.ts` (+ test). Modify `auth.service.ts` (login), `platform/platform.service.ts` (platform login), `config/env.ts`, `.env.example`. Test: `apps/api/test/auth-account-lock.e2e-spec.ts`.

**Interfaces:**
- Consumes: `PgThrottlerStorage.hit/peek/clear` (Task 3).
- Produces: `AccountLockService.assertNotLocked(key: string): Promise<void>` (throws `RATE_LIMITED` 429), `recordFailure(key)`, `clear(key)`, and `keyFor(scope: 'user'|'platform', resolvedId: string|null, identifier: string): string`.
  - When the identifier resolves to an account, the key is `acct:<scope>:id:<account id>`. One user signing in by email or by phone shares one count.
  - When it does not resolve, the key is `acct:<scope>:h:<sha256(identifier.trim().toLowerCase())>`.
  - The limit is `AUTH_ACCOUNT_FAIL_LIMIT` and the window `AUTH_ACCOUNT_FAIL_TTL`.
- MFA failures (Task 7) count against the same platform key as the password, `acct:platform:id:<adminId>`, so password plus code guesses share one budget.
- A successful **password reset** (`resetPassword`) and a successful **change-password** clear the user's key. M10-d relies on this.

- [ ] **Step 1: Failing e2e tests:**
  - `10 wrong passwords then the right one is refused with RATE_LIMITED`. Raise the IP throttle limit in this spec, or vary `x-forwarded-for` with TRUST_PROXY, so that only the account limit triggers.
  - `an unknown email locks out identically` (same status and same body as a known one).
  - `a success before the limit clears the count`.
  - `the lock is per identifier`: another user from the same IP still logs in.
  - `the platform login has the same limit`.
  - `no plaintext identifier in rate_limit_buckets.key`.
  - `the same user by email and by phone shares one count`.
  - `a password reset clears the lock`: lock the user, complete a reset through the token flow, then log in with the new password and get 200.
- [ ] **Step 2: Implement.** `assertNotLocked` runs before the password verify, and `recordFailure` runs on both `INVALID_CREDENTIALS` paths (unknown user, wrong password). `ACCOUNT_INACTIVE` is not counted.
- [ ] **Step 3: Run and commit** `feat(api): per-account failed-login limit, 10 per 15 minutes (8)`.

### Task 5: Platform audit table (gap 12)

**Files:**
- Create: the migration `<ts>_m10_platform_audit` and the model `PlatformAuditLog`.
- Modify: `platform-directory.service.ts` (two methods; the call count goes from 9 to 11, and the ESLint and boot comments are updated) and `platform.service.ts` (record every action).
- Modify: `platform.controller.ts` (`GET /platform/audit`).
- Modify: `packages/shared/src/schemas/platform.ts` (`platformAuditListSchema`, `platformAuditEntrySchema`).
- Modify: the web `apps/web/src/platform/` (a "Sign-ins and actions" view) and the locales `platform.json` en/ar.
- Test: `apps/api/test/platform-audit.e2e-spec.ts`.

**Interfaces:**
- **Table** `platform_audit_logs`, columns:
  - `id uuid PK`
  - `platform_admin_id uuid null` (FK to `platform_admins`)
  - `action varchar(80)`
  - `company_id uuid null` (no FK: companies may be deleted later)
  - `details jsonb null`
  - `ip varchar(64) null`
  - `request_id varchar(128) null`
  - `at timestamptz default now()`
  - index on `(at desc)`
- **Grants:** `raseed_platform` gets SELECT and INSERT only. A trigger refuses UPDATE and DELETE (mirror the tenant append-only mechanism used by `test/append-only.e2e-spec.ts`).
- **Actions** (exported `PLATFORM_AUDIT_ACTIONS`, append-only):
  - `PLATFORM_SIGNED_IN`, `PLATFORM_SIGN_IN_FAILED`
  - `PLATFORM_MFA_ENROLLED`, `PLATFORM_MFA_FAILED`, `PLATFORM_RECOVERY_CODE_USED`, `PLATFORM_MFA_RESET`
  - `COMPANY_VIEWED`, `PAYMENT_RECORDED`, `SETUP_FEE_RECORDED`, `EXPORT_SERVED`, `EXPORT_RESET`
- **Produces:** `directory.recordPlatformAudit(entry: { platformAdminId: string|null; action: PlatformAuditAction; companyId?: string; details?: object; ip?: string; requestId?: string }): Promise<void>`, best-effort like D-009 (a failure logs an error and never fails the action), and `directory.listPlatformAudit({ cursor?, limit≤100 }): Promise<{ items; nextCursor }>`, with a cursor in the `[at,id]` base64url style of `AuditService.list`.

- [ ] **Step 1: Failing e2e tests:**
  - A sign-in writes `PLATFORM_SIGNED_IN` with the ip and requestId.
  - A wrong password for an existing admin writes `PLATFORM_SIGN_IN_FAILED` with that admin's id. An unknown email writes it with a null id, and the typed email appears nowhere in the row.
  - Each of the 5 platform actions writes its row with `company_id`.
  - `GET /platform/audit` pages newest first.
  - UPDATE and DELETE as `raseed_platform` fail.
  - `raseed_app` and `raseed_auth` cannot SELECT the table.
- [ ] **Step 2: Implement.** Keep the existing Logger lines (D-063) as well.
- [ ] **Step 3: Web.** Add a table on the platform console (time in the browser zone, admin name, action label, company name/id, IP), with "Load more", and labels for every action in en and ar. Add a Vitest test for the render and the label coverage: every action in `PLATFORM_AUDIT_ACTIONS` has en and ar labels.
- [ ] **Step 4: Run** the drift check, the e2e test, the web tests and `pnpm lint`. Commit `feat: platform audit table for sign-ins and admin actions (12)`.

### Task 6: TOTP core (gap 7, part 1)

**Files:**
- Create: `apps/api/src/platform/mfa/totp.ts`, `mfa-crypto.ts` and `recovery-codes.ts`, each with a `.test.ts`.
- Create: the migration `<ts>_m10_platform_mfa`, which adds these columns to `platform_admins`:
  - `totp_secret_enc text null`
  - `totp_pending_enc text null`
  - `totp_enabled_at timestamptz null`
  - `totp_last_step bigint null`
  - `recovery_code_hashes text[] not null default '{}'`
- Modify: `config/env.ts` (`PLATFORM_MFA_KEY` plus the production boot guard), `.env.example` and `.env.test.example`.

**Interfaces (produces):**
- `generateSecret(): Buffer` (20 random bytes), `base32Encode(buf): string`, `otpauthUri(secretB32, accountEmail): string` (issuer `Raseed Platform`, SHA1, 6 digits, period 30).
- `totpAt(secret: Buffer, step: bigint): string` and `verifyTotp(secret, code, nowMs, lastStep: bigint|null): { ok: true; step: bigint } | { ok: false }`. Verification accepts steps −1, 0 and +1, only if `step > lastStep`, and compares in constant time.
- `encryptSecret(plain: Buffer, key: Buffer): string` and `decryptSecret(blob, key): Buffer`: AES-256-GCM, `v1.<iv>.<tag>.<ct>` base64url.
- `generateRecoveryCodes(): { codes: string[]; hashes: string[] }`: 10 codes of the form `xxxxx-xxxxx` (base32 lowercase, 50 bits), with sha256 hex hashes. `consumeRecoveryCode(hashes, input): { ok: boolean; remaining: string[] }` normalises case and the hyphen.

- [ ] **Step 1: Failing tests.**
  - The RFC 6238 SHA1 vectors: T=59 → `94287082` (8 digits for the vector check; the function takes a digits parameter, default 6), T=1111111109 → `07081804`, T=1234567890 → `89005924`.
  - Window ±1 accepted, ±2 refused.
  - Replay at the same step refused.
  - Encrypt/decrypt round-trip; a tampered tag throws; the wrong key throws.
  - Recovery codes are 10 and unique, and each is consumed once.
  - The env guard: production without `PLATFORM_MFA_KEY`, or with a key that is not 32 bytes, fails boot validation.
- [ ] **Step 2: Implement, run, drift check. Commit** `feat(api): TOTP, secret encryption and recovery codes for platform admins (7)`.

### Task 7: Platform MFA sign-in flow (gap 7, part 2)

**Files:**
- Modify: `platform.service.ts`, `platform-auth.controller.ts`, `platform-token.service.ts` (an MFA token: aud `raseed-platform-mfa`, TTL 300 s, claim `stage: 'verify'|'enroll'`, `sv`), and `platform-directory.service.ts`. Every new directory method is a new counted call site: bump the "N of M" markers and the `.eslintrc.cjs` comment to the final number, and state it in the commit message.
- Modify: the shared `schemas/platform.ts`. `platformLoginResultSchema` becomes a discriminated union on `status`: `'MFA_REQUIRED' {mfaToken}` | `'MFA_ENROLL_REQUIRED' {mfaToken}`. A full token is never returned by `/login` any more.
- Modify: `errors.ts`, adding `MFA_INVALID_CODE` and `MFA_TOKEN_INVALID`.
- Create: `apps/api/scripts/reset-platform-mfa.ts` (+ the `platform:reset-mfa` script) and `docs/runbooks/platform-mfa.md`.
- Test: `apps/api/test/platform-mfa.e2e-spec.ts`. Update `platform-admin.e2e-spec.ts` and the other platform specs through a helper `platformLogin(app, email, password)` in `test/helpers/platform.ts` that enrols when needed and returns a full token.

**Interfaces:**
- `POST /platform/auth/login` → `{status:'MFA_REQUIRED'|'MFA_ENROLL_REQUIRED', mfaToken}`. It is still throttled and still account-limited (Task 4).
- `POST /platform/auth/mfa/enroll/start` `{mfaToken(stage enroll)}` → `{otpauthUri, secret}`. It stores `totp_pending_enc`, replacing any earlier pending secret.
- `POST /platform/auth/mfa/enroll/confirm` `{mfaToken, code}` → `{token, recoveryCodes: string[]}`. It moves pending to `totp_secret_enc`, sets `totp_enabled_at`, stores the hashes and audits `PLATFORM_MFA_ENROLLED`.
- `POST /platform/auth/mfa/verify` `{mfaToken(stage verify), code?: string, recoveryCode?: string}` (exactly one of the two) → `{token, recoveryCodesRemaining?: number}`. Every MFA endpoint is `@Public`, uses the login throttle bucket, and counts failures in `AccountLockService` scope `platform`. A wrong code answers `MFA_INVALID_CODE` and audits `PLATFORM_MFA_FAILED`. A recovery code audits `PLATFORM_RECOVERY_CODE_USED`.
- **Race-safety (Review Focus 1):**
  - The code check commits with ONE conditional statement, `UPDATE platform_admins SET totp_last_step = $step WHERE id = $id AND (totp_last_step IS NULL OR totp_last_step < $step)`. Success requires exactly 1 row; 0 rows means a replay, which answers `MFA_INVALID_CODE`.
  - A recovery code is consumed with `UPDATE … SET recovery_code_hashes = array_remove(recovery_code_hashes, $hash) WHERE id = $id AND $hash = ANY(recovery_code_hashes)`, also requiring 1 row. The pure helper in Task 6 only normalises and hashes.
- **Enrolment is one-shot:**
  - `enroll/start` and `enroll/confirm` refuse with `MFA_TOKEN_INVALID` once `totp_enabled_at` is set.
  - Confirm bumps `sessionVersion`, so every outstanding MFA token (they carry `sv`) dies. The new full token is issued with the new `sv`.
- The CLI `platform:reset-mfa --email x` clears every MFA column, bumps `sessionVersion` and audits `PLATFORM_MFA_RESET` with a null admin id and `details.via='cli'`.

- [ ] **Step 1: Failing e2e tests:**
  - The full enrol path, then a second sign-in needs verify.
  - Review Focus 2: start, abandon, sign in again; the stage is still enroll and a new secret differs.
  - Review Focus 1: a replayed code is refused. Two parallel `verify` calls with the same code: exactly one gets 200. Two parallel calls with the same recovery code: exactly one gets 200.
  - An enrol-stage MFA token issued before confirmation is rejected after confirmation (it cannot overwrite the secret).
  - Five wrong codes plus five wrong passwords lock the admin (one shared budget, Task 4).
  - A recovery code works once.
  - The MFA token cannot be used as a platform bearer token, and a platform token cannot be used as an MFA token.
  - An expired MFA token (forge `exp` in the past) gives `MFA_TOKEN_INVALID`.
  - After the CLI reset, the next sign-in is `MFA_ENROLL_REQUIRED` and old tokens are rejected (`sessionVersion`).
  - No secret, code or recovery code appears in any log line (capture stream).
- [ ] **Step 2: Implement.**
  - The new routes are 4: three MFA POSTs (Task 7) and `GET /platform/audit` (Task 5). Update the route-count comments, and add any allowlist entries the route-inventory specs need for the new non-GET platform routes.
  - Grep `platform/auth/login` across `e2e/`, `scripts/`, `docker/` and `docs/` for callers that expect a token from `/login` (`scripts/staging-up.sh` mentions it), and update them.
  - Run every platform e2e spec.
- [ ] **Step 3: Runbook** `docs/runbooks/platform-mfa.md`. It covers enrolling after the release, using a recovery code, and the CLI reset: run through `railway run` against production with the owner's go, then sign in and re-enrol. It also says to store the recovery codes offline, as with the age key.
- [ ] **Step 4: Commit** `feat: mandatory TOTP for platform admins with recovery codes and CLI reset (7)`.

### Task 8: Platform MFA screens (gap 7, part 3)

**Files:** Modify `apps/web/src/platform/PlatformLogin.tsx` and `platformClient.ts`. Create `PlatformMfa.tsx` (verify and enrol states) and `PlatformMfa.test.tsx`. Update the locales `platform.json` en/ar and `package.json` (`qrcode` exact plus its types if needed). Add an e2e spec `e2e/platform-mfa.spec.ts` (browser), or extend the existing platform browser spec.

- [ ] **Step 1: Failing Vitest tests:**
  - `MFA_REQUIRED` shows a 6-digit code field (`inputMode="numeric"`, `autoComplete="one-time-code"`) and a "Use a recovery code" toggle.
  - `MFA_ENROLL_REQUIRED` shows the QR (an `img` with a `data:image/png` src) and the secret in groups of 4 for manual entry. Confirming shows the 10 recovery codes once, with "Copy" and "I have saved them", and only then the console.
  - `MFA_INVALID_CODE` shows the translated error and clears the field.
  - Arabic renders RTL with Western digits.
- [ ] **Step 2: Implement.** Keep the token in memory only, as today. Do not put the secret in the URL or in `localStorage`.
- [ ] **Step 3: Browser e2e:** enrol with a TOTP computed in the test (import `totpAt` from the API source, or a copy in `e2e/helpers`), then sign out, then sign in with verify. Run it under the CSP fixture (no violations).
- [ ] **Step 4: Run** `pnpm lint`, the web tests and `pnpm test:e2e:browser -- platform`. Commit `feat(web): platform sign-in with TOTP enrolment and verification (7)`.

### Task 9: Breached-password check (gap 10)

**Files:**
- Create: `apps/api/src/auth/breached-password/` with `breached-password.checker.ts` (interface plus `HibpChecker` and `OffChecker`) and a `.test.ts`, and the registry in `auth.module.ts`.
- Modify: `auth.service.ts` (signup, changePassword, resetPassword), `scripts/create-platform-admin.ts`, `config/env.ts`, `errors.ts` (`PASSWORD_BREACHED`), the locales `errors.json` en/ar, and `.env.example`.
- Test: `apps/api/test/breached-password.e2e-spec.ts`.

**Interfaces:**
- `interface BreachedPasswordChecker { isBreached(password: string): Promise<boolean> }`.
- `HibpChecker(opts: { fetch?: typeof fetch; timeoutMs?: number /* 3000 */; logger })`:
  - computes SHA-1 uppercase hex, sends GET `https://api.pwnedpasswords.com/range/<first5>` with headers `Add-Padding: true` and `User-Agent: raseed-api`;
  - parses `SUFFIX:COUNT` lines, ignoring padding rows with count 0;
  - returns `count >= 1`.
  - On a timeout, non-200 or an unparsable body it returns `false` and logs `warn {msg:'breached-password check unavailable', reason}`, with no hash or prefix (Ruling M10-f).
- Copy the injectable-fetch and AbortController pattern from `src/email/resend.provider.ts`:9-55.

- [ ] **Step 1: Failing unit tests** with a fake fetch:
  - A known suffix with count 5 → true.
  - Count 0 (padding) → false.
  - Not present → false.
  - Only the 5-character prefix is in the URL (assert the URL ends with exactly 5 hex characters).
  - A timeout → false, within `timeoutMs` + 200 ms.
  - A 503 → false, plus a warn line.
  - An HTML body → false.
- [ ] **Step 2: Failing e2e tests:** with `jest.spyOn(globalThis,'fetch')` returning a hit, and `BREACHED_PASSWORD_CHECK=hibp` for the spec, each of signup, change-password and reset-password answers 400 `PASSWORD_BREACHED`, and login with an existing breached password still works. The platform CLI refuses with a clear message.
- [ ] **Step 3: Implement.** The check runs after schema validation and before hashing. Web: the signup, change-password and reset forms already render API error codes, so add the en and ar text ("This password has appeared in a known data breach. Choose a different one.") and a test that the code has both strings.
- [ ] **Step 4: Run and commit** `feat: refuse passwords found in known breaches (HIBP range API, fail-open) (10)`.

### Task 10: Decisions, docs and checklist evidence

**Files:** `docs/DECISIONS.md`, `docs/DEPLOY-RAILWAY.md` (new variables; `PLATFORM_MFA_KEY` generation with `openssl rand -base64 32`, set BEFORE releasing M10 or the boot guard stops the deploy), `docs/runbooks/monitoring.md` (drop the "planned for M10" level note), `docs/raseed-checklists/08`, `09`, `10` and `00-AUDIT.md` (gaps 8, 10, 12 and 13 closed with evidence; gap 7 recorded as **platform admins done, tenant users still open** per M10-a), `docs/runbooks/credential-rotation.md` (`PLATFORM_MFA_KEY`), `docs/AGENT-HANDOVER.md` §1 secrets table and §8.

- [ ] Add the decisions, newest first:
  - **D-085:** the Postgres rate-limit store (supersedes D-008's in-memory note, and D-029's "before scale").
  - **D-086:** the per-account limit.
  - **D-087:** the platform audit table (amends D-063).
  - **D-088:** platform TOTP, recovery and enrolment.
  - **D-089:** the breached-password check.

  Each one gets Context, Decision and Consequences, in the existing style.
- [ ] Tick checklist items only with evidence (commit, test file). Commit `docs: M10 decisions, deploy variables, checklist evidence`.

The close-out (`docs/M10-CLOSEOUT.md`) is written after the final review, by the controller.
