# M11 close-out: signup and CI guardrails

I wrote this at the end of the M11 session so that the next session can start from it rather than from the
ledger. It covers branch `m11-signup-ci-guardrails`, off master `f7f592d` (the M10 release). The commits run from
the plan (`b7957f5`) to the last a11y fix (`5c33edd`), plus this close-out commit. `git log --oneline
f7f592d..m11-signup-ci-guardrails` lists them.

**Status:**
- All 8 tasks are implemented, and each of tasks 1 to 7 passed its task review. Tasks 1, 2, 4, 5 and 6 needed fix rounds
  (1, 1, 1, 1 and 2). Task 8 is this documentation.
- **Suites, run locally by each task** (the controller's final gate is recorded in the PR):
  - API unit: 664. Web: 1143 (93 files). Shared: 281.
  - New and touched API e2e specs pass, run as focused groups (`email-verification` 16 of 16, `platform-admin-cli`, the
    changed `auth`, `subscriptions`, `billing`, `rls` and `tenancy-generated` specs). **The full API e2e suite was not run
    locally; CI is the authority.**
  - Browser: the a11y spec adds 22 tests, about 14 s inside the full local run (49 tests, 1m45s). The last green CI
    browser job on master took 3m05s against a 20-minute timeout, so the timeout is unchanged.
  - Lint, typecheck, RTL lint and the production build pass.
- **The branch is not merged and nothing was released.** No Railway variable was touched. That waits on the owner.

M11 closes audit gaps 9, 14, 15 and 24 in `docs/raseed-checklists/00-AUDIT.md`, plus the platform admin-maintenance
CLI that M10 promised. The plan is `docs/superpowers/plans/2026-12-11-m11-signup-ci-guardrails.md`; the decisions are
D-090 to D-093, with the owner's follow-ups D-094 and D-095.

## What M11 built

1. **Email verification and a shorter unverified trial (gap 9).** A signup starts with 3 days. The owner verifies by a
   48-hour single-use link, which restores creation + 7 days. A banner in the app shows the state and a resend button;
   `/verify-email` is a public page. Migration `20261212100000_m11_email_verification` adds
   `users."emailVerifiedAt"`, backfills it for every user with an email, and adds `email_verification_tokens`
   (D-090).
2. **A11y tests (gap 14).** `e2e/a11y.spec.ts` runs axe over 11 screens in en and ar (22 scans, zero violations) and
   a guard that measures text on the brand gradient. Five colour pairs failed 4.5:1 by hand and were fixed in the
   classes, with the gradient token unchanged.
3. **Dependency and secret scanning (gap 15).** The audit gate in `ci.yml`, 39 production findings reduced to 9, one
   high ignored (zod). Gitleaks on every PR over full history (12 allowlist entries; re-run over the full history
   at the end of the M11 fix wave: no leaks), and monthly grouped Dependabot for minor and patch bumps, majors left to gap 26
   (D-092).
4. **`security.txt` (gap 24).** Served by Caddy at `/.well-known/security.txt`, with a CI test that fails before it
   expires (D-091).
5. **`platform:admin` (list, deactivate, reactivate) and `--password-stdin`** for the two older platform scripts
   (D-093). The last active admin cannot be deactivated.

## Rulings I made

Quoted verbatim from the plan, in the order made. Each says what it costs if it is wrong.

**Plan rulings (made while writing the plan):**

- **M11-a:** Verification shortens the trial; it does not block. A self-serve signup starts with a **3-day** trial. Verifying the signup email sets `trialEndsAt` to company creation + 7 days. The status is re-resolved, so a company that had lapsed to READ_ONLY returns to TRIALING when the new end is still ahead. That happens only while the company has never paid (`periodEndsAt` null). *Cost if wrong:* a farmer gets 3 free days per mailbox instead of 7, and a real customer who misses the email has 3 days and a visible banner to fix it.
- **M11-b:** No third-party CAPTCHA in M11. Turnstile would widen the whole app's `script-src` and `frame-src`, add a subprocessor and need owner-created keys. The per-IP signup throttle (5 per 15 minutes) and M11-a are the controls. **Trigger to revisit:** farming seen in the platform console (many unverified short-trial companies). *Cost if wrong:* scripted signups remain possible, each limited to a 3-day read-write window.
- **M11-c:** Phone-only signups get the 3-day trial and cannot extend it until an SMS channel exists. They can still pay. *Cost if wrong:* a phone-only owner has 3 days to evaluate. *Superseded in part by D-094: the owner decided signup requires an email, so this applies only to owners who signed up phone-only before that change.*
- **M11-d:** Existing users with an email are marked verified by the migration (`email_verified_at = now()`). That includes the synthetic user. Existing trials keep their `trialEndsAt`. Users created by a manager, the pilot loader or `migrate-pilot` are not signup owners, and verification does not apply to them (their `email_verified_at` stays null and nothing reads it for them). *Cost if wrong:* none for the trial. The column only means "this address was proven", so null for a manager-created user is true.
- **M11-e:** The verification token lives for **48 hours**, is single use, and is bound to the address it was sent to. If the user's email has changed since, the token is refused as invalid. A resend replaces every earlier unspent token. *Cost if wrong:* a link opened after 48 hours needs a resend (one click in the banner).
- **M11-f:** The `security.txt` contact is the published WhatsApp support line (`https://wa.me/254795029950`, from `docs/runbooks/incident.md`). A `mailto:` is added when the owner names a monitored security mailbox. `Expires` is one year ahead, and its renewal goes in checklist 24. *Cost if wrong:* researchers reach the support line instead of a security inbox.
- **M11-g:** `pnpm audit --prod --audit-level high` gates CI. Advisories fixed only in a new major (zod 4, i18next 26, NestJS 11, and transitive ones) are ignored by GHSA id in `package.json` `pnpm.auditConfig`. Each has a one-line reason and the gap-26 upgrade that removes it. Dev-only advisories are reported, never gating. *Cost if wrong:* an ignored advisory that is reachable stays until its major upgrade. The task checks reachability for each high before ignoring it.
- **M11-h:** Dependabot runs **monthly**, with npm grouped into one PR for production and one for development, and github-actions grouped. `open-pull-requests-limit: 2`. Security updates stay on (GitHub's default). *Cost if wrong:* routine bumps wait up to a month. Advisories still arrive at once.
- **M11-i:** Gitleaks runs as a pinned, checksum-verified binary, not the marketplace action (whose licence terms differ by account type). It runs in `.github/workflows/secrets.yml` on every PR, docs-only ones included, scanning the full history. Its allowlist names each verified fixture by path and rule. Any real secret found in history is an owner rotation item, never a history rewrite. *Cost if wrong:* about 30 seconds of CI a PR.
- **M11-j:** Deactivating the **last active** platform admin is refused. Deactivation bumps `sessionVersion`, so every token that admin holds dies at once. Passwords for `platform:create-admin` and `platform:reset-mfa` are read from stdin when `--password-stdin` is given, and the environment variable stays as a fallback. *Cost if wrong:* none known.

**Owner decision after the build (D-094, 2026-12-12):** `POST /auth/signup` requires an email; phone stays optional beside it.
The missing-email error is the new code `EMAIL_REQUIRED`. Manager-created staff may still be phone-only. `'phone-only'`,
`EMAIL_NOT_SET` and the banner line stay for owners from before this change; their tests null the email after an email signup.
This supersedes M11-c.

**Owner decision after the build (D-095, 2026-12-12):** one trial per mailbox. Signup keys the owner email
(`emailIdentityKey`: plus-tag dropped on every domain, Gmail dots dropped, googlemail.com folded into gmail.com) into the new
UNIQUE `companies."signupEmailKey"`, and a variant of a taken mailbox is the same 409 `EMAIL_TAKEN`. Throwaway domains on the
vendored CC0 disposable-email-domains list (and their subdomains) are refused with 400 `DISPOSABLE_EMAIL`, shown under the
email field. No backfill: companies from before the change keep a NULL key, so their owners can reuse a variant once.

**Execution rulings (ledger):**

- **Ruling P1** (plan): a resend for a user with no email answers 409 with the new code `EMAIL_NOT_SET`, an explicit code rather than a reused schema code. *Cost:* one extra error code.
- **Ruling P2** (plan): the signup owner is an explicit marker if one exists, otherwise the earliest MANAGEMENT user by `createdAt`. No marker exists, so the rule is the earliest MANAGEMENT user (then `id`), deactivated users included, documented on `AuthService.restoreTrial`. *Cost:* if the owner is deleted or demoted, the next manager becomes the owner, or nobody gets an extension.
- **R1:** `multer` crossed from 1 to 2 although the plan said "within major". The advisories have no 1.x fix and the code only uses `memoryStorage`. *Cost:* a multer 2 behaviour change in upload parsing, covered by the import e2e specs.
- **R2:** the `Users.test.tsx` flake under `pnpm -r test` is noted and re-checked at the final gate. If it reproduces there, it is fixed as a test-only task. *Cost:* a possible CI flake.
- **R3:** `/me` exposes the banner state, not just `emailVerified`: `trialVerification: 'available' | 'phone-only' | null`. The banner must not key on `emailVerified`, which is false for manager-created users. *Cost:* one more `/me` field.
- **R4:** `POST /me/verification-email` is restricted to the signup owner. Others get 403 `FORBIDDEN`. The email copy promises the trial, so non-owners never receive a link. *Cost:* a manager-created user cannot prove their email (nothing reads it).
- **R5:** `pilot:load` owners get 3 days and a verification email like any signup, because the loader uses the real signup path. They verify, or pay. *Cost:* a note in the pilot runbook.
- **R6:** `trialVerification` is `'available'` only for a company in TRIALING or READ_ONLY (the implementer's deviation, accepted). Verifying gives a GRACE or CANCELLED never-paid company nothing. *Cost:* none.
- **R7:** the signup page copy changes to "7-day free trial when you verify your email" (en and ar), so it matches M11-a. The landing hero, the landing meta description and `apps/web/index.html` got the same wording. *Cost:* none.

## Owed to you

1. **Security mailbox: done (2026-12-12).** `security@raseedstock.com` forwards through ImprovMX (apex MX on Hostinger DNS);
   it is the first `security.txt` Contact, the WhatsApp line second. `info@raseedstock.com` is in the landing footer.
   Hostinger removes its placeholder `v=spf1 -all` and `_dmarc p=reject` records when real MX records are added: they were
   re-added by hand, so re-list the zone after any mail-record change.
2. **`security.txt` expires on 2027-12-11.** CI goes red on every PR from about 2027-11-11 until the file is renewed.
   That is intended: it is the reminder (`apps/web/security-txt.test.ts`, checklist 24).
3. **Watch the first PR CI run.** It is the first real run of `secrets.yml`, the audit gate and the a11y spec. Their
   YAML and timing were checked locally only. Read the browser job's time against the 3m05s it took on the M10 PR.
4. **Merge the PR when you are happy with it.** The release is `git push origin origin/master:release`.
   - **Two new environment variables, both optional:** the verify throttle's `AUTH_VERIFY_RATE_LIMIT` and
     `AUTH_VERIFY_RATE_TTL` (defaults 10 per 60 s), so nothing needs setting on Railway (`.env.example`,
     `docs/DEPLOY-RAILWAY.md`).
   - **The migration backfills `users."emailVerifiedAt"`** for every existing user with an email, so existing customers and the
     synthetic check are unaffected. Existing trials keep their end dates.
   - **`pilot:load` companies** now start with 3 days and get a verification email (R5).
   - **A second migration, `20261212110000_m11_signup_email_key` (D-095),** adds the nullable UNIQUE
     `companies."signupEmailKey"`. It writes no rows (no backfill), so it cannot collide on existing data. No grant changes.
     From the release on, a plus-tag or Gmail-dot variant of an existing new-style owner email is refused at signup, and
     throwaway email domains are refused. A rerun of `pilot:load` needs a different mailbox, not a plus-tag.
   - **One visible change:** the active and hovered sidebar item now darkens instead of lightening. It is a contrast fix
     (Task 6).

## Client questions

- **Phone-only trial (M11-c): answered.** The owner decided (D-094, 2026-12-12) that signup requires an email, so a new
  company can always verify. The phone-only banner line (Ruling R3's `'phone-only'` state) is now reachable only by owners who signed up before that change.
- **Is 3 days the right unverified trial?** Verifying restores 7 days. The window is the main control against farming.
- **Turnstile later (M11-b)?** Does the owner want it when farming shows in the platform console? It needs owner-created
  keys, a subprocessor entry and a wider CSP.

## Known gaps

- **No CAPTCHA (M11-b).** Scripted signups are limited by the per-IP throttle, the 3-day window, one trial per mailbox
  and the throwaway-domain list (D-095). Custom-domain mailboxes (catch-all) still give a farmer unlimited addresses.
- **The disposable-domain list goes stale.** It is refreshed by hand each quarter (`disposable:update`, checklist 24).
- **zod 3 advisory ignored until zod 4 (gap 26)**, with GHSA-mrhx-c7xc-m3w5 as the one ignored high. A cheap length check
  before zod on `/sync/commands` (2 MB body) would cut its authenticated worst case, and is not done (D-092).
- **The `unzipper` override under `exceljs` must be removed when `exceljs` changes** (D-092). Also left: `@types/multer`
  stays at 1.4.12, and the comment at `imports.service.ts:146` still says multer 1.4.
- **Moderate advisories remain** (`@nestjs/core`, `i18next`, `glob`, `uuid`, `file-type`): fixed only in new majors or
  under exceljs. They do not gate.
- **The gradient contrast guard has holes.** Hover tints and ancestor opacity are not exercised, and its parser assumes
  Tailwind 3 colour formats (rgb and hex), so a Tailwind 4 upgrade breaks it. Only 11 screens are scanned (checklist 02).
- **`railway ssh` stdin forwarding is unconfirmed.** The runbook gives a check and an interactive fallback
  (`docs/runbooks/platform-mfa.md` section 3). Two small CLI minors: no read timeout on a silent stdin pipe, and
  `--name --password-stdin` lets the first flag swallow the second.
- **The resend email always promises 7 days**, even past creation + 7 days. Only an API call reaches that; the banner is hidden.
- **`/me` runs extra queries** (owner, user, company) for `trialVerification`.
- **`restoreTrial` returns null silently** after two lost writes.
- **A 429 on the verify page** leaves "Try again" clickable at once, and its footer switches between the login and app
  variants while the session settles.
- **The renewal test for `security.txt` has no fake-clock boundary test.**
- **Load-sensitive tests under a parallel `pnpm -r test`.** The three ~5,000-row workbook cases now have a 30 s Jest
  timeout, and the web suite's Testing Library async utils wait 3 s instead of 1 s (`apps/web/src/test/setup.ts`); two
  sequential `pnpm -r test` runs then passed. `write-issues` and the HIBP wall-clock check were left unchanged: they
  failed only in one run where the whole machine stalled (API suite 165 s against a usual 24 to 33 s), and widening the
  HIBP bound would weaken an assertion. Watch them on CI (R2).
- **`out/manual/tools/shoot.spec.ts`** (git-ignored manual tooling) still captions "7-day trial".
- **The platform console shows no verified flag.** The M11-b revisit trigger ("many unverified short-trial companies")
  has to be read from `trialEndsAt - createdAt` or with SQL until a later milestone adds it.
- **A verify in another tab does not clear the banner in the first tab** until that tab reads `/me` again (a refresh or
  the next subscription read).
- **Dependabot security-update grouping** is a repository setting I did not change.

## What comes next

Audit Priority 3 (gaps 19 to 28), and the checklist files from 01 onward, batched into milestone PRs
(`docs/AGENT-HANDOVER.md`). The owner track (gaps 11, 16, 17, 32, 36 and 37) is unchanged. Gap 26 (the major upgrades)
now also removes the ignored zod advisory.
