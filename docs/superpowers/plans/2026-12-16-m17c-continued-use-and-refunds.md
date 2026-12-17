# M17c: Terms by continued use, and refunds tied to payments

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** Build the owner's second round of answers on PR #36, given on 2026-12-16 and binding. Terms
acceptance becomes "continued use = acceptance". Refunds become rows tied to the payment they refund.

**Base:** branch `m17b-owner-rulings` at `f8daae5`. The work continues on the same branch and PR #36, so the
superseded M17b logic is never merged on its own. Nothing is merged or released without the owner's word.

## Owner answers (2026-12-16, second round, binding)

**Terms (T1 to T8, the owner's numbering)**
- **T1. Signup.** Signup keeps a required "I agree to the Terms" checkbox (clickwrap). It records
  `termsVersion`, `userId`, the timestamp and the IP.
- **T2. TermsVersion rows.** Fields: `version`, `publishedAt`, `effectiveAt`, `isMaterial`, `summaryEn`, `summaryAr`,
  `bodyEn`, `bodyAr`. Old versions stay readable at `/terms/{version}`.
- **T3. Publishing a change.**
  - A material change needs `effectiveAt >= publishedAt + 30 days`.
  - On publish, email every MANAGEMENT user of every ACTIVE, TRIALING or GRACE company, in each user's locale (ar
    or en). Log each send and its delivery status.
  - Show a dismissible in-app banner from publish until 14 days after `effectiveAt`: "Our terms are changing on
    {date}. See what's changed. If you don't agree, you can cancel before {date}." Log banner impressions per
    user.
- **T4. When a change applies.** Non-price changes apply to all companies on `effectiveAt`. Price changes apply
  from each company's first renewal on or after `effectiveAt`.
- **T5.** Remove the accept/reject dialog and all acceptance gating.
- **T6.** On each user's first authenticated request after `effectiveAt`, write a `TermsAcceptance` row:
  `method = CONTINUED_USE`, `version`, `userId`, `companyId`, the timestamp and the IP.
- **T7. Scheduled-cancel banner.**
  - EN: "Your subscription ends on {date}. If you renew, the terms in effect at that time will apply."
  - AR: «ينتهي اشتراكك في {date}. إذا جددت، تسري عليك الشروط المعمول بها وقتها.»
- **T8.** An annual customer who cancels before the `effectiveAt` of a material change is eligible for a
  prorated refund of unused months. It uses the custom-amount refund with reason `TERMS_CHANGE`, tied to the
  payment and capped at the remaining refundable amount.

**Refunds (P5 and P9)**
- Every refund is tied to the payment it refunds. The total refunded against a payment never exceeds what was
  paid.
- **The command offers only what is left.** It reads the payment's amount and everything already refunded against
  it.
- **A payment with an earlier refund stops the command.** It goes on only with an explicit override carrying a
  written note, so a repeated run is caught whatever the reason.
- **A custom amount** is capped at what is left and needs a written note, saved with the refund.
- **Ending access is a separate choice:** now, at period end, or not at all.
- **The daily Paystack check matches:** each refund is recorded in a way that check understands, so it does not
  report the payment.

**Email date (P2)**
- **Owner's intent:** the app is always right. The email gives the expected date, not a promised one.

**Confirmed by the owner:** annual objectors get unused months back. Rulings 3, 4, 6 and 7 stand.

## Controller rulings (cost if wrong in brackets)

- **C1. Same branch.** This work continues on `m17b-owner-rulings` and PR #36, and replaces M17b's period-based terms
  timing (D-160, `coveredBeforeNotice`, the projected date) and its click-through flow. [one larger PR]
- **C2. P2 under T4 (owner confirmed 2026-12-16: prices stay separate).** A terms change now has one date for everyone (`effectiveAt`), so the terms email states
  `effectiveAt` and needs no expected-date logic.
  - Price changes already apply from each company's first period starting on or after the new price's date (M15
    plan price rows, D-117 and D-118). They keep their own `PRICE_CHANGE` notice.
  - That notice gets the owner's P2 wording: "applies from your first renewal on or after {date}; for you that is
    expected to be {renewal}; the app always shows your exact date."
  - [if the owner meant terms versions to carry prices too, that is a later change]
- **C3. Dormant until a version is published.** A version is published with a platform CLI, `legal:publish`, run
  like `set-plan-price`. It is checked: material versions need +30 days, and versions only increase.
  - Bodies are Markdown in the row.
  - No row means dormant: no checkbox, no banner and no emails.
  - `LEGAL_VERSIONS` (the constant) is removed, and the publish CLI replaces it.
  - [the owner publishes from a shell, not a console screen]
- **C4. Delivery status.**
  - Each send is logged: company, user, version, locale, provider message id, and send result.
  - Delivery status comes from a Resend webhook (`POST /webhooks/resend`) with signature verification. It stays
    dormant until `RESEND_WEBHOOK_SECRET` is set, and the owner sets it on Railway.
  - [without the secret, only the send result is logged]
- **C5. One acceptance row per user per version, kept.**
  - The table has a unique `(userId, version)` constraint.
  - The continued-use write is a guard step after authentication. It uses an in-process memo of (user, version)
    already written and `INSERT … ON CONFLICT DO NOTHING`, so each user costs at most one write per version per
    process.
  - The IP is stored as the legal record. De-identification keeps the row and clears the IP.
  - [an IP kept for proof is personal data: recorded in the data inventory]
- **C6. Banner (owner confirmed 2026-12-16: managers only).**
  - The banner shows only to MANAGEMENT, as the old one did, from `publishedAt` until `effectiveAt + 14d`.
  - Dismissal is stored per user and version, and survives devices.
  - The first impression per user and version is logged, with a count and the last time seen.
  - [other roles are not shown it; T3 names MANAGEMENT for the email only]
- **C7. Removal.**
  - Removed: `POST /company/terms-acceptance`, `mustAccept`, the dialog, `TERMS_NOT_ACCEPTED` gating after signup,
    and the M17b period logic.
  - `GET /legal/status` is reshaped (current version, banner window, dismissed).
  - The old `users.termsVersion`/`termsAcceptedAt`/`termsAcceptedCapacity` columns stay in the schema, unused.
    Dropping them is a later contract migration.
  - [none]
- **C8. Refunds as rows.**
  - New table `payment_refunds`: `paymentId`, `amountKes`, `reason`, `note`, `overrideNote`, `endAccess`,
    `providerRef`, `at`, plus a `recordedBy` text label for the operator.
  - The CLI takes `--payment <id>` or picks the company's latest subscription payment. It offers `remaining =
    amount - sum(refunds)`.
  - The default amount by reason:
    - `TERMS_CHANGE`: unused whole months. Annual only, with a material version published and the cancel
      before its `effectiveAt`.
    - `FORGOT_TO_CANCEL` and `WRONG_PLAN`: the PREPAID_ONLY rule.
    - `NOT_AS_PROMISED`: no default.
  - `--amount-kes` overrides the default, capped, and needs `--note`.
  - `--end-access now|period-end|none` is required with `--execute`. `--expect-kes` stays.
  - Paystack reconcile treats a payment whose Paystack status is `reversed` as matched when its recorded refunds
    total the full amount. A partial refund on a `success` transaction is matched as well.
  - [a partially refunded payment that Paystack reports as `reversed` is reported for a person to look at]

## Global constraints

- **Tests:** CI suites are never run locally. Implementers run the files they touch, plus root `pnpm lint` and
  `pnpm typecheck`. For any CLI that ships in the image, also run `tsc -p tsconfig.scripts.json --noEmit`.
- **Response shapes:** a task that changes a response shape greps every exact-equality assertion on it (`toEqual`,
  `toStrictEqual`, snapshots) and runs those files.
- **Migrations:** expand-only. Never reset, drop or truncate a database to get past a prompt. Never use a
  production URL.
- **Copy:** en and ar together. List every ar string for the owner's native read.
- **Commits:** every commit green. Trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

---

### Task 1: Migration and terms versions

- [ ] Migration `20261216120000_m17c_terms_refunds`:
  - `terms_versions` (platform-owned, readable by the app role);
  - `terms_acceptances` (tenant, FORCE RLS, unique `userId, version`, `method` in SIGNUP | CONTINUED_USE);
  - `terms_banner_states` (tenant: `userId`, `version`, `firstSeenAt`, `lastSeenAt`, `seenCount`, `dismissedAt`);
  - `terms_email_sends` (tenant: notice row, `userId`, `version`, locale, provider id, `sendStatus`,
    `deliveryStatus`, `deliveryAt`);
  - `payment_refunds` (tenant, FORCE RLS, foreign key to payments).
  - Grants follow the existing role pattern. Meta-guard tests are updated.
- [ ] Shared:
  - `TermsVersion` type;
  - `termsVersionProblems` (material ⇒ `effectiveAt >= publishedAt + 30d`, version format);
  - `bannerWindow(version, now)`.
- [ ] CLI `legal:publish --version --effective-at --material --summary-en/ar --body-en/ar-file [--execute]`
  (in `tsconfig.scripts.json`).
- [ ] `GET /legal/terms/:version` and `GET /legal/terms/current`: public, no auth.
- [ ] Remove `LEGAL_VERSIONS`. Signup reads the current version from the database: the checkbox shows only when
  one exists, and signup writes a SIGNUP `terms_acceptances` row with the IP (T1).

### Task 2: Continued use, removing the gating, and the publish notice

- [ ] Remove the dialog, `mustAccept`, `POST /company/terms-acceptance`, the M17b period logic and its tests (C7).
  Reshape `GET /legal/status` to `{ current, effectiveAt, bannerFrom, bannerUntil, dismissed, cancelsAt }`.
- [ ] Continued-use write (T6, C5). The e2e covers four cases: before `effectiveAt` (no row), the first request
  after it (one row with the IP), a second request (still one row), and a second user (their own row).
- [ ] Rework the `terms-notice` job (T3, C4):
  - it emails every active MANAGEMENT user of ACTIVE, TRIALING or GRACE companies once per version;
  - it writes a `terms_email_sends` row per user;
  - the email gives the `effectiveAt` date, a summary in the user's locale, and a link to `/terms/{version}`.
- [ ] `POST /webhooks/resend`: signature-verified, it updates `deliveryStatus`. It answers 404 while the secret is
  unset.

### Task 3: Web

- [ ] Terms banner (T3, C6):
  - It shows to managers from `bannerFrom` to `bannerUntil`, with the exact copy, a "See what's changed" link to
    `/terms/{version}`, and a dismiss button.
  - `POST /legal/banner-seen` and `POST /legal/banner-dismiss`.
- [ ] Scheduled-cancel banner with the T7 copy, replacing `legal:banner.leaving`.
- [ ] A public `/terms/:version` page that renders the Markdown body in the locale, with a version list.
- [ ] Signup checkbox wiring for a database-held version.
- [ ] Keep the T7a and T7b guards from M17b.

### Task 4: Refunds tied to payments (P5, P9, T8)

- [ ] Rework `billing:refund-unused` into `billing:refund` per C8. Keep the old script name only if the docs require
  it. Otherwise rename it and update `tsconfig.scripts.json` and the Dockerfile.
- [ ] Tests:
  - a second refund on the same payment is refused, and goes through with `--override-note`;
  - the cap holds, including with an override;
  - a custom amount without `--note` is refused;
  - the three `--end-access` choices;
  - `TERMS_CHANGE` eligibility: refused for monthly, and refused once `effectiveAt` has passed;
  - a dry run writes nothing.
- [ ] The Paystack reconcile matches refunded payments (C8), with a unit test and an e2e test.
- [ ] The `PRICE_CHANGE` notice copy (C2/P2), en and ar.

### Task 5: Docs

- [ ] **Decisions:**
  - D-161: terms by continued use. It supersedes the D-151, D-152 and D-160 acceptance and timing, and amends
    D-134.
  - D-162: refunds as payment rows. It amends D-159.
- [ ] **Runbooks:** `refunds.md`, and a new `legal-publish.md`. `release-qa.md` item 14 says publishing is now
  `legal:publish` after counsel's text, and that `RESEND_WEBHOOK_SECRET` is needed.
- [ ] **Privacy:** add the acceptance IP, banner state and email sends to the data inventory, with retention. The
  de-identification CLI clears the acceptance IP.
- [ ] **API-CHANGELOG:** the removed and reshaped routes, the new public routes and the webhook.
- [ ] **Close-out:** an M17c addendum in `docs/M17-CLOSEOUT.md`.
