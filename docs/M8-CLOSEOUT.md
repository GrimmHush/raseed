# M8 close-out: partner feedback

I wrote this at the end of the M8 session so that the next session can start from it rather than from the
ledger. It covers branch `m8-partner-feedback`, off `master` at `ca0ddb0` (the landing page and redesign
merged, PR #11). The commits run from the plan and checklists (`2f3a930`) to the browser spec (`4952a7a`),
plus this documentation commit. `git log --oneline master..m8-partner-feedback` lists them.

**Status:**
- All 14 tasks are implemented. Tasks 1 to 13 each passed their task review. Task 14 (this
  documentation) had one review finding, R2 still listed as owed, which is fixed here.
- The whole-branch final review ran: "with fixes", 3 Important, 0 Critical. Its fix wave
  (`ae0d605`..`eefc4b4`) passed a scoped re-review. The leftover minors are listed under Known gaps.
- Suites after the fix wave: API e2e 1159/1159, API unit 552, shared 280, web 1079, browser 21/21.
- **The branch is not merged or pushed.** That waits on the owner.

M8 does what the business partner asked for on 2026-12-10, mapped to `docs/raseed-checklists/00-AUDIT.md`
gaps 1 and 29 to 35, plus the items in checklists 01, 05 to 09, 13, 20, 21 and 23 tagged *(added
2026-12-10, partner feedback)*. `HANDOVER.md` is still the binding spec. Where this file disagrees with
it, HANDOVER wins.

## What M8 built

| # | Feature | Commits | Decision |
|---|---|---|---|
| 1 | One Arabic term per concept: «المؤسسات» and «قيد الشحن», with a test that bans the other forms | `0dc90a4` | (Ruling F6) |
| 2–5 | Extra projects on every plan at 5,000 KES a month, and ENTERPRISE capped at 5 projects. They are bought, lowered and renewed like extra seats, and the Billing and Projects pages support them. | `0f2b318`, `ebc70f0`, `1eb2e33`, `cb24d25`, `40e4041`, `c2a9124` | D-067 to D-071 |
| 2, 6 | USD reference prices: USD only on the landing page, `≈ $` under the KES prices on Billing; invoices stay in KES | `0f2b318`, `43109ec`, `6d24e6f` | D-072 |
| 7–8 | Company currency (KES, EGP, TRY, USD) as a label in the app, PDFs and Excel; it cannot change after the first movement | `d8b0623`, `d8e08d8`, `50b5481` | D-073 |
| 9–10 | Self-service password change, a forced change of temporary passwords (API gate plus web screen, offline-safe), and MANAGEMENT's reset | `991e193`, `0379bbc`, `267870a`, `d58f828`, `006acb2`, `fe7c5c1` | D-074, D-076 |
| 11–12 | Forgot-password by email through a Resend provider seam; the reset link is valid 30 minutes and works once | `f7377e4`, `c03315a`, `c655cc6` | D-074, D-075, D-076 |
| 13 | Browser end-to-end tests for M8, specs (a) to (f) | `4952a7a` | — |
| 14 | The decisions, checklist evidence, this file, and the Arabic manual (git-ignored) | this commit | — |

**Data changes.** Four migrations, all additive. None needs a data fix, because the app is not live
(D-069).
- `20261210090000_m8_plans_extra_projects`: the `EXTRA_PROJECT` invoice kind, the plan USD and
  extra-project price columns, `subscriptions.extraProjects`, and ENTERPRISE `maxProjects` = 5.
- `20261210100000_m8_company_currency`: `companies.currency`.
- `20261210110000_m8_must_change_password`: `users.mustChangePassword`.
- `20261210120000_m8_password_reset_tokens`: the `password_reset_tokens` table, with FORCE RLS and `tenant_isolation`.
  Both `rls.e2e-spec.ts` coverage guards pick it up.

**New routes.** Each has an explicit `@Roles` or `@Public` and a subscription access class.
- `POST`/`PUT /billing/extra-projects`
- `POST /auth/change-password`
- `POST /users/:id/reset-password`
- `POST /auth/forgot-password`
- `POST /auth/reset-password`

**Pilot loader.** `scripts/pilot/load.ts` now changes the stores manager's temporary password, runs
the imports, and then has the owner reset it. The credentials file therefore holds a flagged temporary
password, and the forced change happens at hand-over. Staging data was not reloaded.

## Rulings

**Plan rulings R1 to R10**, recorded as D-067 to D-076 in `docs/DECISIONS.md`:

| Ruling | Decision | Summary |
|---|---|---|
| R1 | D-067 | Extra projects on every plan; the price is per plan row; ENTERPRISE `maxProjects` is 5 |
| R2 | D-068 | An annual extra project costs 12 × the monthly price, like seats |
| R3 | D-069 | No grandfathering; an over-limit company keeps its projects but cannot add one |
| R4 | D-070 | `extraProjects` follows extra seats: free while trialing, bought after, lowered when it fits, included in renewals |
| R5 | D-071 | Extra projects carry across plan changes; the target plan must fit `maxProjects + extraProjects` |
| R6 **[owner]** | D-072 | USD is display only; every invoice, payment and Paystack charge stays in KES |
| R7 | D-073 | The currency is a label, changeable by MANAGEMENT until the first movement (`CURRENCY_LOCKED`) |
| R8 | D-074 | Forgot-password works by email only; phone-only users get MANAGEMENT's reset |
| R9 **[owner]** | D-075 | `EMAIL_PROVIDER` is `fake`, `resend` or unset; production refuses `fake`; staging stays unset until a domain exists |
| R10 | D-076 | Any password change bumps `sessionVersion`; the self-service change returns fresh tokens to the calling device |

**Sub-rulings that change behaviour.** Each is recorded inside its D-entry:
- **T4-a:** a lapsed company can lower its extra projects (`PUT` is `@AllowWhenReadOnly`), but raising
  them stays refused (D-070).
- **T4-b:** the total is capped at 500 (`EXTRA_PROJECTS_MAX`), for purchases and for payments applied
  later (D-070).
- **T5-a:** buying an extra project shows a quote and a confirm step, like seats (D-070).
- **T7-a:** creating a movement does not take the company lock for the currency rule. A race there only
  affects a label (D-073).
- **T9-a:** change-password is throttled on the login bucket, per IP (D-076).
- **T9-b:** the manual-route pre-check runs for every access class, so the gate answers before any body
  is parsed (D-074).
- **T9-c:** the password gate sits after the session and role checks and before the subscription
  check (D-074).
- **T10-a:** a flagged user is sent to the change screen even offline, and offline entry waits until the
  password has been changed online (D-074).
- **T11-a:** `EMAIL_FROM` is a new variable. `MAIL_FROM` stays, required but unused (D-075).
- **T11-b to T11-j:** enumeration timing, swallowed token-write failures, no token when email is unset,
  voiding sets `usedAt`, the reset audit action, resets clearing the device, row locks, deactivated
  users, and the public route classes (D-074, D-076).
- **F6 and F8:** banned terms are reworded, never whitelisted; test fixtures were adjusted for the
  5-project ENTERPRISE cap.

## State of the suites

These counts come from the per-task reports and the ledger. **This task did not rerun the full suites.**
The final review should run CI order (lint, typecheck, unit, API e2e alone, browser, build) before
merging.

| Suite | Last recorded | At commit |
|---|---|---|
| shared | 280 tests, 21 files | `f7377e4` |
| api unit | 552 tests, 51 suites | `f7377e4` |
| api e2e (full, one run) | 1,151 tests, 62 suites | `f7377e4`. `c03315a` then added one race test, and its suites were rerun (106 passed). |
| web | 1,074 tests, 85 files | `c655cc6` |
| browser (`pnpm test:e2e:browser`) | 21 passed (5 of them new in M8) | `4952a7a` |

At the end of M7 the counts were: shared 279, api unit 531, web 922, api e2e 1,067, browser 12.

Two notes for running them:
- The browser suite's own API now allows 200 logins per window (`AUTH_LOGIN_RATE_LIMIT: '200'`),
  because every seeded user changes its temporary password.
- `pnpm test:e2e:browser -- m8` ignores the filter. Use `pnpm exec playwright test m8-partner`
  instead.

## The manual (git-ignored, `out/manual/`)

`out/manual/دليل-استخدام-رصيد.pdf` now has 46 pages (it had 43). How it was built is in
`out/manual/REPORT.md` under "M8 update". The changes:
- **Terms:** «المؤسسات» and «قيد الشحن» throughout, including the glossary.
- **Computers:** the sentence «يعمل على الكمبيوتر والهاتف من أي متصفح» is in chapter 1 and in the
  install section, which now also covers installing on a computer from Chrome or Edge.
- **Chapter 7:** offline works the same on a computer, after one online visit on each device.
- **Chapters 2 and 4:** the stores manager's view of «المستخدمون» is for viewing only. There is no UI
  string that says "view only", so the manual writes it as plain bold text.
- **Chapter 3:** a new password section covering the first sign-in with a temporary password, changing
  it at any time, and a forgotten password. **Chapter 4:** MANAGEMENT's reset.
  - New screenshots 44–49, plus re-shot 08, 13 and 40, from a new self-contained group P in
    `tools/shoot.spec.ts`.
  - Email addresses were tidied and the temporary password masked in the page before each shot.
- **Chapter 8:** USD prices «أو ما يعادلها بالعملة المحلية», Enterprise up to 5 projects, and extra
  projects on every plan. A note explains that invoices and Billing stay in KES.
- **Chapter 4:** the company currency setting, with a note that it is a label only and is locked after
  the first movement.
- **FAQ:** two new questions (a forgotten password; does it work on a computer).
- **Checks:**
  - `node out/manual/tools/check-labels.mjs`: 575 quoted, 332 unique, **0 missing**. The tool now
    expands `{{currency}}` with each currency name.
  - `node out/manual/tools/render-manual.mjs`: 46 pages, 6 fonts loaded, no broken images.
- **Cover and TOC glyphs:** not reproduced, so I am not calling this fixed.
  - Pages 1–2 are clean in Chromium (pdfium) and in Firefox (pdf.js).
  - Chromium reports every cover and TOC glyph drawn from the embedded IBM Plex Sans Arabic Regular,
    SemiBold and Bold, with no system fallback. The PDF embeds them as CIDFontType2 subsets.
  - Hardening: `font-synthesis: none`, no `opacity` on cover text, and `render-manual.mjs` now fails
    (exit 4) if a cover or TOC glyph ever falls back to a system font.

## Owed to you

1. **R6 and Paystack:**
   - ask Paystack whether the Kenyan account can charge USD (or EGP or TRY), or choose a second
     provider;
   - then decide the invoice currency (checklist 13, three **[owner]** items);
   - until then everything is charged in KES.
2. **Card tests:** an Egyptian and a Turkish card charged against the Kenyan Paystack account, with
   international payments enabled (checklist 13).
3. **R9 and Resend:**
   - register the domain (Q7) and verify it in Resend, with SPF, DKIM and DMARC;
   - set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY` and `EMAIL_FROM` on staging and Railway;
   - send one real reset email and check it: it arrives in the inbox, not spam; Arabic, right to left;
     the link works once and within 30 minutes.
   - Until then, staging users recover a password through MANAGEMENT's reset. On staging today,
     forgot-password shows its confirmation but sends no mail (`EMAIL_PROVIDER` is unset), although
     manual chapter 3 describes the email.
4. **T9-e:** today any MANAGEMENT user can reset another MANAGEMENT user's password, the founder
   included, and sees the new temporary password. Confirm that, or say whether it should be
   restricted (founder only, or no MANAGEMENT targets).
5. **For the partner's Arabic review:** after 1,400 and 2,300 the correct form is the genitive
   «دولار». The app shows «1,400 دولارًا». The manual's price table already uses «دولار» there.
   Should the app follow?
6. **Manual glyphs:** ask the partner which viewer or device showed the broken letters on the cover
   and TOC (a screenshot helps). It is clean in the two renderers checked.
7. **The partner's sales summary** (3–4 pages, gap 36): review it against what the app does when the
   draft arrives.
8. **Unchanged from M7:** Egypt and Turkey privacy law, the trademark, support hours and a Turkish
   language (gap 37); Q1 to Q8; and the M7 "Owed to you" list.

## Known gaps

- **Closed by the final fix wave** (final review I1–I3, M3):
  - **The old-token race (T10), `6c40385`.** `authedFetch` keeps a session generation, bumped whenever
    another session is accepted or the session ends. A session refusal of a token already replaced no
    longer ends or re-flags the new session: the call is replayed once with the current token (same
    user only). Test: `AuthProvider.test.tsx`.
  - **Reset links survive other password changes (T11), `ae0d605`.** The self-service change,
    MANAGEMENT's reset and a deactivation now void outstanding reset links in the same transaction (so
    a reactivation does not revive one). There is no email-edit route; whoever adds one must void them
    there too. Test: `test/password-change.e2e-spec.ts`.
  - **No email on a self-service change (08), `ae0d605`.** It now sends the "password changed" email.
- **Left after the fix wave** (final review and its re-review):
  - **Email copy, fix before Resend goes live.** The "password changed" email says every device was signed
    out, but after a self-service change the device that made the change stays signed in. It should say
    "every other device".
  - If a refusal lands between the server committing a password change and the response arriving, the
    screen briefly flickers through /login, then recovers. The outbox is kept.
  - D-076 and the `authedFetch` comment say a replayed refusal "never doubles a write". For a sync push
    refused part-way through a batch, what actually prevents doubling is the ledger's per-command
    idempotency.
  - A refusal on a superseded `reconnect` is rethrown, not replayed.
  - A refresh started before a change but delivered after it may leave an old refresh cookie, which signs
    the user out at the next refresh.
  - `forgotPassword` checks `active` before locking the user row, so it can race a deactivation.
  - Lowering extra projects takes one click, with no confirmation or "no refund" warning.
  - MANAGEMENT cannot reset a password while the company is read-only, though users can still change
    their own.
  - On staging, forgot-password says a link was sent, but nothing goes out until an email provider is
    configured.
  - MANAGEMENT's reset sends no email.
  - Stale comments in `queries.ts` and `SubscriptionProvider.tsx` still say `authedFetch` changes with
    every token refresh.
- **Other deferred minors.** The ledger lists all of them by task; the main ones:
  - extra-seat lowering in READ_ONLY has the same lapse question as T4-a;
  - a GRACE raise through `PUT` says "buy from billing", but buying in GRACE is
    `SUBSCRIPTION_RENEWAL_DUE`;
  - no e2e test pays an EXTRA_PROJECT invoice through the platform admin's manual payment;
  - the SUBSCRIPTION effect does not record the extras count it priced;
  - forgot, reset and change are throttled per IP only;
  - forgot and reset do not check the company's status;
  - the reset button is shown on inactive users;
  - the `SESSION_REPLACED` tab clears the shared offline snapshot (this predates M8);
  - the reset page could set `Referrer-Policy: no-referrer` before it strips the token from the URL;
  - the unknown-email wall-clock assertion may flake on slow CI.
- **Checklist items left open with partial evidence:**
  - the landing page has no computer-and-phone sentence (05);
  - Edge and the installed app have not been checked by hand on a laptop (05);
  - the Users screen does not itself say "view only" (09);
  - M-Pesa is still offered to every company (13);
  - the app never says that each device needs one online visit before offline use; only the manual
    says so (07);
  - the manual glyph defect is waiting on the partner (06, 21).
- **Out of scope and planned separately:**
  - ship blockers, audit gaps 2–6: error tracking and JSON logs, uptime monitoring, the Railway
    first-deploy checks, staging backups, and CSP;
  - real USD or local-currency billing;
  - Turkish, privacy law and trademarks;
  - the sales summary.
