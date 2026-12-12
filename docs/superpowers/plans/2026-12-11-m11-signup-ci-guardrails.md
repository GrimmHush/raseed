# M11 Signup and CI Guardrails Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close audit gaps 9, 14, 15 and 24 in `docs/raseed-checklists/00-AUDIT.md`, and add the platform
admin-maintenance CLI that `docs/M10-CLOSEOUT.md` deferred:
- signup abuse protection through email verification tied to the trial length (gap 9);
- automated accessibility tests in the browser suite, English and Arabic (gap 14);
- dependency and secret scanning in CI (gap 15);
- `/.well-known/security.txt` (gap 24);
- `platform:admin` (list, deactivate, reactivate) and passwords read from stdin.

**Architecture:**
- **Gap 9, verification shortens the trial; it never blocks.** A self-serve signup gets a 3-day trial
  (`UNVERIFIED_TRIAL_DAYS`). Verifying the signup email restores the full 7-day trial, counted from the company's
  creation. The existing D-049 state machine does the rest: an unverified company lapses to READ_ONLY after 3 days
  through the same path as an expired trial. That path already has sync handling, web handling, the exempt routes
  and billing. **There is no new request gate**, so login, GETs, the synthetic check and every test that signs up
  and writes at once are untouched.
- The verification token follows `PasswordResetToken` exactly: a tenant table with RLS, sha256 hash, single use,
  pre-auth consumption through `raseed_auth`, and its own throttle bucket.
- **No third-party CAPTCHA in M11** (Ruling M11-b). Turnstile needs `https://challenges.cloudflare.com` in both
  `script-src` and `frame-src`. The CSP is one header on an SPA document, so that would widen it for the whole
  authenticated app, add a subprocessor (gap 11) and need owner-created keys.
- **Gap 15:** upgrade within majors to clear every high production advisory that has an in-major fix. Each residue
  that needs a major upgrade (gap 26) is listed in `pnpm.auditConfig.ignoreGhsas` with a reason. CI runs
  `pnpm audit --prod --audit-level high`. Gitleaks runs in its own small workflow on every PR (docs included) over
  the full history, with an allowlist of verified fixtures. Dependabot is grouped and monthly.
- **Gap 14:** `@axe-core/playwright` scans the key screens in both languages. Serious and critical findings are
  fixed; any rule that is disabled is named per page, with a reason.

**Tech Stack:** NestJS 10, Prisma 6.1, PostgreSQL 16 (FORCE RLS), React 18 + Vite, zod (`packages/shared`), Jest/Vitest,
Playwright, Caddy, GitHub Actions.

**Spec:**
- `docs/raseed-checklists/00-AUDIT.md` gaps 9, 14, 15 and 24.
- Checklists 02, 10, 20, 21 and 24.
- `docs/AGENT-HANDOVER.md` §1, "M11".
- `docs/M10-CLOSEOUT.md`: R15, the parked stdin ruling, and the "deactivating a platform admin" known gap.
- D-048, D-049, D-058 and D-087 (`docs/DECISIONS.md`).
- `HANDOVER.md` wins on business rules. Its auth line is "Email or phone + password": phone-only signup stays
  allowed.

## Global Constraints

- **Branch:** `m11-signup-ci-guardrails` off master `f7f592d`. It lands as one PR, merged only on the owner's word.
  Nothing touches the live Railway project: no variables, no pushes to `release`.
- **Migrations:**
  - Write them with `prisma migrate diff` plus hand-written SQL, and apply them with `db:deploy:test` and
    `db:deploy`. Never use `migrate dev`.
  - Run the drift check after each migration (`docs/AGENT-HANDOVER.md` §4).
  - Add new tables to the TRUNCATE list in `apps/api/test/helpers/app.ts`. A new tenant table gets the RLS policy,
    a `TENANT_MODELS` entry and its grants, mirroring `password_reset_tokens` in every place it appears
    (`grep -rn password_reset_tokens`).
- **Error codes are append-only** (`packages/shared/src/errors.ts`, new codes at the end). Each new code needs en
  and ar text in `apps/web/src/locales/{en,ar}/errors.json`.
- **Web copy:** en and ar for every string, Western digits, logical CSS only. `pnpm lint` includes `lint:rtl`.
- **Never log** a token, a password or an email address. Audit rows carry ids, never the address.
- **Pin exact dependency versions.** The only new dependency is `@axe-core/playwright` (dev). Upgrades in Task 1
  stay within their current major.
- **Pre-auth call sites:** each new `unsafeCrossTenantAuth` call site is counted in its "N of M" comment and
  marked as in `auth.service.ts`. State the final count in the commit message.
- **Route inventory:** every new route is added to the route-inventory test, its allowlists and its counts
  (`apps/api/test/helpers/route-inventory.ts`, `subscription-readonly.e2e-spec.ts`,
  `tenancy-generated.e2e-spec.ts`).
- **CI budget:** about 15 minutes a run on free private-repo minutes. The new a11y spec must add under 2 minutes to
  the browser job. Read the last run's job times (`gh run list`, `gh run view`) before Task 6. If the job would
  pass about 18 minutes, raise its timeout and say so in the PR.
- **Before pushing,** read `.github/workflows/ci.yml` and run every step it runs. CI is the authority for the full
  API e2e suite, which may exhaust local memory.

## Rulings made in this plan (quote verbatim in `docs/M11-CLOSEOUT.md`)

- **M11-a:** Verification shortens the trial; it does not block. A self-serve signup starts with a **3-day** trial.
  Verifying the signup email sets `trialEndsAt` to company creation + 7 days. The status is re-resolved, so a
  company that had lapsed to READ_ONLY returns to TRIALING when the new end is still ahead. That happens only
  while the company has never paid (`periodEndsAt` null). *Cost if wrong:* a farmer gets 3 free days per mailbox
  instead of 7, and a real customer who misses the email has 3 days and a visible banner to fix it.
- **M11-b:** No third-party CAPTCHA in M11. Turnstile would widen the whole app's `script-src` and `frame-src`,
  add a subprocessor and need owner-created keys. The per-IP signup throttle (5 per 15 minutes) and M11-a are the
  controls. **Trigger to revisit:** farming seen in the platform console (many unverified short-trial companies).
  *Cost if wrong:* scripted signups remain possible, each limited to a 3-day read-write window.
- **M11-c:** Phone-only signups get the 3-day trial and cannot extend it until an SMS channel exists. They can
  still pay. *Cost if wrong:* a phone-only owner has 3 days to evaluate. **This is a client question.**
- **M11-d:** Existing users with an email are marked verified by the migration (`email_verified_at = now()`). That
  includes the synthetic user. Existing trials keep their `trialEndsAt`. Users created by a manager, the pilot
  loader or `migrate-pilot` are not signup owners, and verification does not apply to them (their
  `email_verified_at` stays null and nothing reads it for them). *Cost if wrong:* none for the trial. The column
  only means "this address was proven", so null for a manager-created user is true.
- **M11-e:** The verification token lives for **48 hours**, is single use, and is bound to the address it was sent
  to. If the user's email has changed since, the token is refused as invalid. A resend replaces every earlier
  unspent token. *Cost if wrong:* a link opened after 48 hours needs a resend (one click in the banner).
- **M11-f:** The `security.txt` contact is the published WhatsApp support line
  (`https://wa.me/254795029950`, from `docs/runbooks/incident.md`). A `mailto:` is added when the owner names a
  monitored security mailbox. `Expires` is one year ahead, and its renewal goes in checklist 24. *Cost if wrong:*
  researchers reach the support line instead of a security inbox.
- **M11-g:** `pnpm audit --prod --audit-level high` gates CI. Advisories fixed only in a new major (zod 4,
  i18next 26, NestJS 11, and transitive ones) are ignored by GHSA id in `package.json` `pnpm.auditConfig`. Each
  has a one-line reason and the gap-26 upgrade that removes it. Dev-only advisories are reported, never gating.
  *Cost if wrong:* an ignored advisory that is reachable stays until its major upgrade. The task checks
  reachability for each high before ignoring it.
- **M11-h:** Dependabot runs **monthly**, with npm grouped into one PR for production and one for development, and
  github-actions grouped. `open-pull-requests-limit: 2`. Security updates stay on (GitHub's default). *Cost if
  wrong:* routine bumps wait up to a month. Advisories still arrive at once.
- **M11-i:** Gitleaks runs as a pinned, checksum-verified binary, not the marketplace action (whose licence terms
  differ by account type). It runs in `.github/workflows/secrets.yml` on every PR, docs-only ones included,
  scanning the full history. Its allowlist names each verified fixture by path and rule. Any real secret found in
  history is an owner rotation item, never a history rewrite. *Cost if wrong:* about 30 seconds of CI a PR.
- **M11-j:** Deactivating the **last active** platform admin is refused. Deactivation bumps `sessionVersion`, so
  every token that admin holds dies at once. Passwords for `platform:create-admin` and `platform:reset-mfa` are
  read from stdin when `--password-stdin` is given, and the environment variable stays as a fallback. *Cost if
  wrong:* none known.

## Review Focus

- **Task 4** is the risky one. Check the trial maths at boundaries (sign up, verify on day 2, day 5 and day 8),
  the READ_ONLY → TRIALING path and its audit row, the never-paid condition, and token binding to the address.
  Check there are no timing or wording differences between "no such token" and "used or expired" that would allow
  enumeration.
- **Task 1:** each upgrade within its major must keep every suite green. Each ignored high needs a reachability
  note.
- **Task 6:** no blanket rule disables.

---

### Task 1: Dependency advisories and the audit gate (gap 15, part 1)

**Files:** `package.json` (root `pnpm.overrides`, `pnpm.auditConfig`), `apps/*/package.json`, `pnpm-lock.yaml`,
`.github/workflows/ci.yml` (`check` job).

Baseline on 2026-12-11 (`pnpm audit --prod`): 39 findings (19 high). The high ones are:
- react-router 7.1.1 (fixed in 7.18.5);
- multer 1.4.4-lts.1 (fixed in 2.0.2, via `@nestjs/platform-express`);
- body-parser 1.20.3, path-to-regexp 0.1.12 and qs 6.13.0 (via express 4);
- turbo-stream 2.4.0 (via react-router);
- unzipper 0.10.14 (fixed in 0.12.4);
- zod 3.23.8 (fixed only in 4.6.6).

The moderates include @nestjs/common and @nestjs/core, glob, i18next, terser, uuid and webpack.

- [ ] Run `pnpm audit --prod --json` and record the per-package table.
- [ ] Raise to the newest version **within the current major**: react-router(-dom) 7.x, `@nestjs/*` 10.4.x (its
  latest bundles multer 2 and a patched express), express 4.x, unzipper, terser and any other with an in-major
  fix. Where the parent pins an old transitive (qs, body-parser, path-to-regexp, glob, uuid), use a root
  `pnpm.overrides` entry bounded to the patched minor.
- [ ] Check unzipper's 0.10 → 0.12 API against `apps/api/src/imports` before you take it, and run the import
  suites.
- [ ] Each high that remains (expected: zod) gets a reachability check: where it is used, and whether the advisory's
  input path is reachable from a request. Then add a `pnpm.auditConfig.ignoreGhsas` entry, and a comment row in
  the D-entry draft (id, package, why it is unreachable or acceptable, the gap-26 upgrade that removes it).
- [ ] Add `pnpm audit --prod --audit-level high` to the `check` job after install.
- [ ] Verify: `pnpm audit --prod --audit-level high` exits 0; then lint, typecheck, `pnpm -r test`, the API e2e
  suite (at least the imports, sync and auth specs locally) and `pnpm build`.
- [ ] Commit: `fix(deps): clear high production advisories within majors; audit gate in CI (gap 15)`.

### Task 2: Secret scanning and Dependabot (gap 15, part 2)

**Files:** `.gitleaks.toml`, `.github/workflows/secrets.yml`, `.github/dependabot.yml`.

Baseline on 2026-12-11 (gitleaks 8.21.2, full history, 495 commits): 12 findings, all apparently fixtures, in
`.env.example`, `.env.test.example`, `ci.yml` (2), `boot-guard.e2e-spec.ts`, `logging.e2e-spec.ts`,
`security-headers.e2e-spec.ts`, `ResetPassword.test.tsx`, `Users.test.tsx`,
`paystack-initialize-response.json`, `paystack.provider.test.ts` (stripe-access-token rule) and
`apps/api/src/users/users.service.ts`. The redacted report is at `out/gitleaks-history.json`.

- [ ] Look at each finding unredacted, locally only, and never paste the value into a commit or a report. Confirm
  it is a fixture or a placeholder. **`users.service.ts` is source code, so read that one carefully.** If any is
  a real secret, stop and report it as an owner rotation item.
- [ ] Write `.gitleaks.toml`: `[extend] useDefault = true` and an allowlist by exact path, plus the rule or regex
  for each verified fixture. No directory-wide or rule-wide allowlist.
- [ ] Write `.github/workflows/secrets.yml`:
  - `pull_request` with no paths filter, and `workflow_dispatch`;
  - `actions/checkout@v4` with `fetch-depth: 0`;
  - download a pinned gitleaks release tarball, verify its sha256 against the release checksums file, and pin
    that hash in the workflow;
  - run `gitleaks git --redact --exit-code 1 .`;
  - `timeout-minutes: 5`.
- [ ] Write `.github/dependabot.yml` per Ruling M11-h: npm at `/`, monthly, groups `production` and `development`
  by dependency type; github-actions monthly, grouped; `open-pull-requests-limit: 2`.
- [ ] Verify locally: `docker run` gitleaks with the new config over the full history exits 0. Then plant a
  throwaway fake key in an uncommitted scratch commit on a temporary branch, check that gitleaks exits 1, and
  delete the branch.
- [ ] Commit: `ci: gitleaks over full history on every PR; grouped monthly Dependabot (gap 15)`.

### Task 3: security.txt (gap 24)

**Files:** `apps/web/public/.well-known/security.txt`, `apps/web/Caddyfile`, the PWA config in
`apps/web/vite.config.ts` (workbox `navigateFallbackDenylist`), a test beside `apps/web/security-headers.test.ts`,
`docs/raseed-checklists/24-*.md`.

- [ ] Write the file to RFC 9116, with fields `Contact: https://wa.me/254795029950` (Ruling M11-f),
  `Expires` (one year ahead, ISO 8601 UTC), `Preferred-Languages: en, ar` and
  `Canonical: https://raseedstock.com/.well-known/security.txt`.
- [ ] Make sure Caddy serves it as `text/plain; charset=utf-8` and that a missing file under `/.well-known/` is a
  404, never the SPA `index.html`. Make sure the service worker's navigation fallback skips `/.well-known/`.
- [ ] Test: a unit test that parses the file. It must have Contact, a future Expires within 366 days, and
  Canonical. Also assert the Caddyfile and the PWA config exclusions, in the existing test style.
- [ ] Checklist 24: an "Every year before Expires" renewal line with the date.
- [ ] Verify with the production web build served by Caddy if available locally (`docker compose` staging or
  `caddy run`). Otherwise assert from the built `dist/` and the Caddyfile, and say which.
- [ ] Commit: `feat(web): /.well-known/security.txt (gap 24)`.

### Task 4: Email verification and the trial length (gap 9, API)

**Files:**
- `apps/api/prisma/schema.prisma` and a new migration;
- `packages/shared/src` (constants `UNVERIFIED_TRIAL_DAYS = 3`, a `verifyEmailSchema`, `MeUser.emailVerified`,
  new error codes, new audit actions);
- `apps/api/src/auth/*` (signup, `verifyEmail`, throttle bucket);
- `apps/api/src/me/me.controller.ts` (resend);
- `apps/api/src/email/templates.ts` (en/ar `verifyEmailEmail`);
- `apps/api/test/email-verification.e2e-spec.ts` (new) and whatever specs assert a 7-day trial after signup;
- the route inventory.

- [ ] **Migration.**
  - Add `users.email_verified_at timestamptz null`. Backfill `now()` where `email IS NOT NULL` (Ruling M11-d).
  - Add the table `email_verification_tokens` (id, companyId, userId, tokenHash char(64) unique, email varchar(254),
    expiresAt, usedAt, createdAt). It is a tenant table, mirroring `password_reset_tokens` in RLS, grants,
    `TENANT_MODELS`, CI role SQL if any, the TRUNCATE list and backup-role reach.
- [ ] **Signup.**
  - `trialEndsAt = now + UNVERIFIED_TRIAL_DAYS`.
  - When the signup has an email, create a token in the same transaction, after commit send `verifyEmailEmail`
    (link `PUBLIC_WEB_URL/verify-email?token=…`), and do it fire-and-forget like password reset. A failed send
    never fails signup.
  - The signup response and `/me` carry `emailVerified: false`.
- [ ] **`POST /auth/verify-email {token}`.**
  - Pre-auth, on its own throttle bucket, which mirrors the password-reset consume path.
  - In one transaction: look up the hash; refuse unknown, used or expired tokens, or one whose `email` differs
    from the user's current email, all with one code `VERIFICATION_TOKEN_INVALID` (400). The wording and the
    timing must be the same for every refusal.
  - Mark the token used, other unspent tokens for the user used, and the user verified.
  - Then, if the user is the company's signup owner (the earliest-created MANAGEMENT user; check how signup's audit
    row marks it and prefer an explicit marker if one exists) and the subscription has never paid
    (`periodEndsAt` null) and its status is TRIALING or READ_ONLY, set `trialEndsAt = company.createdAt +
    TRIAL_DAYS` and let `resolveSubscription` decide the status. On a status change, write the row and audit
    `SUBSCRIPTION_STATUS_CHANGED` with `source: 'email-verified'`, as `SubscriptionService.current()` does.
  - Audit `EMAIL_VERIFIED` (ids only).
  - Idempotent for an already-verified user: answer 200 with nothing changed.
  - Return `{ verified: true }`. Never issue tokens or a session here.
- [ ] **`POST /me/verification-email`** (resend).
  - Authenticated, `@AllowWhenReadOnly`, throttled per user (3 an hour).
  - A 409 `ALREADY_VERIFIED` when verified, and `CONTACT_REQUIRED`-style refusal when the user has no email.
  - Replaces unspent tokens and sends a new one.
- [ ] **Tests** (TDD, red first):
  - trial 3 days on signup;
  - verify on day 2 → `trialEndsAt` = creation + 7 days, TRIALING;
  - verify on day 5, after a lapse at day 3, → TRIALING again, plus an audit row;
  - verify on day 8 → stays READ_ONLY;
  - verify after a payment → trial untouched;
  - phone-only signup → 3 days and no email sent;
  - token reuse, expiry, a changed email and an unknown token → the same 400;
  - resend throttle, and resend when verified → 409;
  - login and GET `/dashboard` for a migrated (verified) user unaffected;
  - `emailVerified` on `/me`.
- [ ] Fix every existing spec that asserted a 7-day trial straight after signup: either assert 3 days, or verify
  in the helper where the test's point is the 7-day path. Do not weaken any assertion.
- [ ] Verify: lint, typecheck, unit tests, the new spec plus the auth, billing, subscriptions,
  subscription-readonly, tenancy-generated, route-inventory, platform-admin and sync specs.
- [ ] Commit: `feat(auth): email verification restores the 7-day trial; unverified signups get 3 days (gap 9)`.

### Task 5: Verification screens (gap 9, web)

**Files:** `apps/web/src/routes` (a `VerifyEmail` route, public), the signed-in shell's banner component,
`apps/web/src/api`, `apps/web/src/locales/{en,ar}/*.json`, unit tests, `e2e/email-verification.spec.ts` (new).

- [ ] Add `/verify-email?token=` as a public route, outside the auth gate and like reset-password. It posts once
  on load and shows success (with "Continue" to the app or to login), invalid/expired (with a resend hint when
  signed in) or offline. The token is never logged and never kept in history: `replaceState` to strip it after
  reading.
- [ ] Add a banner for an unverified MANAGEMENT user with an email: "Verify your email to keep your 7-day trial.
  Without it the trial ends on <date>." It has a "Resend email" button with a cooldown and a confirmation toast. A
  phone-only owner sees a different line: the trial is 3 days, plus how to upgrade (Ruling M11-c). The banner is
  hidden once verified, and refreshes from `/me` after the verify page.
- [ ] Add en and ar copy and error texts, with Western digits.
- [ ] Unit tests for the route states and the banner variants.
- [ ] Browser e2e: sign up, see the banner, make a token directly in the test DB (as the other browser specs do
  for fixtures), open the link, see success, and the banner is gone. One case in Arabic.
- [ ] Verify: `pnpm --filter @raseed/web test`, lint (including rtl), typecheck, and the new browser spec plus
  `auth-session.spec.ts`.
- [ ] Commit: `feat(web): verify-email page and unverified-trial banner, en/ar (gap 9)`.

### Task 6: Accessibility tests (gap 14)

**Files:** root `package.json` (`@axe-core/playwright`, exact version, dev), `e2e/a11y.spec.ts`, fixes in
`apps/web/src`.

- [ ] Read the browser job's recent time first (CI budget constraint).
- [ ] The spec covers these screens, each in en and ar: landing, login, signup, verify-email, dashboard, items
  list, movement entry, reports, users, billing, platform console sign-in. Use the existing fixtures and storage
  states. Run with `AxeBuilder` and the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`. Fail on `serious` and
  `critical` impact, and attach the full result as a test attachment.
- [ ] Fix what it finds in app code (labels, contrast tokens, landmark and heading order, `lang`/`dir`, button
  names). A rule may be disabled only per page, by id, with a comment giving the reason and a checklist 02 entry.
  No global disables.
- [ ] Verify: the a11y spec green in both languages, the full browser suite green, `pnpm --filter @raseed/web test`
  green, and the time added recorded.
- [ ] Commit: `test(a11y): axe over key screens in en and ar; fixes (gap 14)`.

### Task 7: Platform admin-maintenance CLI

**Files:** `apps/api/scripts/platform-admin.ts` (new), `create-platform-admin.ts`, `reset-platform-mfa.ts`,
`apps/api/package.json` (script `platform:admin`), the build config that emits `dist/scripts/*` (confirm how
`reset-platform-mfa` gets there), `PlatformDirectoryService`, `packages/shared` audit actions (plus the web
label scanner allowlist), `docs/runbooks/platform-mfa.md` §3, tests in `apps/api/test/`.

- [ ] Add `platform:admin list`, which prints id, email, active, MFA enrolled and createdAt, and nothing secret.
- [ ] Add `platform:admin deactivate --email x` and `reactivate --email x`.
  - Deactivate refuses the last active admin (Ruling M11-j) and bumps `sessionVersion`.
  - Both audit `PLATFORM_ADMIN_DEACTIVATED` / `PLATFORM_ADMIN_REACTIVATED` with a null acting admin,
    `details.via = 'cli'` and the target id (never the email), like `PLATFORM_MFA_RESET`.
  - Both go through `PlatformDirectoryService`. Check `raseed_platform`'s column grants on `active` and
    `sessionVersion`, and add a migration if they are missing.
- [ ] Add `--password-stdin` to `create-platform-admin` and `reset-platform-mfa`. It reads one line from stdin and
  strips the trailing newline. It refuses when stdin is a TTY without the flag's input, and it refuses an empty
  value. `PLATFORM_ADMIN_PASSWORD` stays as a fallback. Both together is an error.
- [ ] Tests:
  - list output contains no hash or secret;
  - deactivate → that admin's token is refused on the next platform request;
  - the last-active refusal;
  - reactivate;
  - an audit row each;
  - stdin parsing (newline, empty, both sources).
- [ ] Rewrite runbook §3 with the CLI forms, including the piped `railway ssh` form
  (`printf '%s\n' "$PW" | railway ssh --service api -- node dist/scripts/reset-platform-mfa.js --email … --password-stdin`),
  and state that it keeps the password out of argv. If `railway ssh` does not forward stdin, say so and give the
  interactive form instead. Check this against the Railway CLI docs or `railway ssh --help`, and record which.
- [ ] Verify: lint, typecheck, the new tests and the platform specs, then `pnpm --filter @raseed/api build`, and
  check that `dist/scripts/platform-admin.js` exists.
- [ ] Commit: `feat(platform): platform:admin list/deactivate/reactivate; passwords from stdin`.

### Task 8: Decisions, docs and checklist evidence

- [ ] `docs/DECISIONS.md`: new entries from D-090 on, for M11-a/b/c together (signup abuse), M11-g/h/i (supply
  chain and CI scanning, with the ignored-GHSA table) and M11-j. Use the house format, newest first.
- [ ] `docs/raseed-checklists/00-AUDIT.md`: mark gaps 9, 14, 15 and 24 done, with commits, in the style used for
  M10.
- [ ] Tick checklists 02, 10, 20, 21 and 24 with evidence, and add the security.txt renewal line.
- [ ] `docs/M11-CLOSEOUT.md`: delivered, rulings verbatim, execution rulings from the ledger, owed to the owner,
  client questions (M11-c phone-only trial; a security mailbox for M11-f; whether 3 days is the right unverified
  trial), known gaps, and what comes next.
- [ ] `docs/AGENT-HANDOVER.md` §1: M11 state and the release notes. There are no new env variables. Say so
  explicitly, and say that the migration backfills verification.
- [ ] Commit: `docs: M11 close-out, decisions, audit and checklists`.

## Final gate (before push)

Run every `ci.yml` step locally. That includes `pnpm audit --prod --audit-level high`, gitleaks with the config,
the full browser suite, the API e2e (CI is authoritative if local memory fails), `bash scripts/ops-job-test.sh`
and `bash scripts/backup-restore-drill.sh` (the new table must back up and restore). Then a final whole-branch
review, then push and open the PR. **Do not merge or release.**
