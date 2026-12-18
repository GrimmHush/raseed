# 21 Onboarding, Support, and Customer Success

A 7-day trial is short. The first session decides whether a company converts.

*M18 (2026-12-17, branch `m18-checklists-19-22`, record in `docs/M18-CLOSEOUT.md`). Each done item carries an "M18
evidence" pointer: a `file:symbol`, a test, a CI run id or a D-number. Items marked "(audit-21)" were found already
done when the M18 audit read master `57086f7` (`.superpowers/sdd/2026-12-17-m18-checklists-19-22/audit-21.md`) and were
checked again for this tick. Lines a decision meets differently keep their wording and are ticked "Amended" with the
D-entry. What is left is **[owner]**, or "Deferred" with where. Lines ticked before M18 keep their evidence.*

## Signup and activation
- [x] Signup asks only what is needed: company name, name, phone or email, password, language
  - M18 evidence (audit-21): `packages/shared/src/schemas/auth.ts` `signupSchema` (company name, name, email, optional phone, password, locale); `apps/web/src/routes/Signup.tsx` shows four fields, and the language comes from the screen's toggle (`components/AuthScreen.tsx`). The email is required by D-094.
- [ ] Phone/email verification
  - M11 evidence, email only (`e92d880`, `ab16c5f`, D-090, `test/email-verification.e2e-spec.ts`, `e2e/email-verification.spec.ts`): the signup owner verifies by a 48-hour link, with a banner and a resend in the app. Verification shortens the trial rather than blocking (Ruling M11-a). **Still open:** phone verification, which needs an SMS channel and is not needed for new signups (D-094 requires an email).
- [x] Onboarding wizard: company profile, first project, invite users, first item, first receipt
  - **Amended (D-173): a setup checklist on the dashboard, not a modal wizard.** Its steps are those five plus the activation step, in the order D-015 forces (a project before the team), and each links into the existing screen where the viewer's role may act (owner answer Q2). Users are created, not invited (D-011). `apps/web/src/components/SetupChecklist.tsx`, fed by `GET /dashboard` `setup` (`DashboardService.setup`). Tests: `SetupChecklist.test.tsx`, `test/dashboard.e2e-spec.ts`, the a11y scans; CI run 50087074631, with the T9 review fixes in 50094876544.
- [x] Activation milestone defined (e.g. first 10 movements recorded by a storekeeper within 3 days) **[owner]**
  - M18 evidence (owner answers O2 and Q3, ruling M18-b, D-170): activated means the company's STOREKEEPERs together record 10 counted movements within 72 hours of signup, by server time. One definition: `activationMovementWhere` (`apps/api/src/metrics/activation.ts`) with `ACTIVATION` (`packages/shared/src/activation.ts`); `company_milestones.activatedAt` latches. Written down in `docs/analytics-events.md`, "Activation".
- [ ] Sample data option ("explore with demo data") that can be cleared in one click
  - M18 status (audit-21 row 5): not built. Demo rows inside a customer's company would sit in an append-only ledger and audit trail (voids, not deletes) and count against seats and valuation. A hosted read-only demo company is the alternative. **Deferred (M18 close-out); [owner]** to choose.
- [x] Checklist widget on the dashboard showing setup progress
  - M18 evidence (D-173): `SetupChecklist` above the dashboard figures for MANAGEMENT and STORES_MANAGER; each step says "Done:" or "To do:" in text, the card hides when all are done, and "Hide this list" is kept per user in localStorage. The storekeeper step is unwindowed progress, not the activation metric (`docs/analytics-events.md`).

## In-app help
- [x] Bilingual import guide with screenshots (spec requirement)
  - M18 evidence (audit-21): `apps/web/src/routes/ImportGuide.tsx` (`/imports/guide`), six steps with `apps/web/public/guide/{en,ar}/step-1..6.png`, strings in `locales/{en,ar}/guide.json`; test `ImportGuide.test.tsx`. Whether the screenshots still match the current import screens was not checked.
- [ ] Contextual help ("?" next to complex fields: weighted average, price pending, in transit)
  - M18 status (audit-21 row 8): the states are labelled, not explained. A `HelpTip` was out of the M18 cut (controller scope ruling). **Deferred (M18 close-out).**
- [ ] Short role-specific guides: storekeeper (one page, mostly pictures), accountant, stores manager, management
  - M18 status: none; the content comes first. **[owner]** (the partner's text), then a small renderer.
- [ ] Short video walkthroughs (under 2 minutes each) in Arabic and English **[owner]**
  - M18 status: none. **[owner].**
- [ ] Arabic user manual (PDF) kept in step with the app: cover/TOC glyphs fixed, terms unified (06), desktop sentence (05), offline on desktop (07), Users screen view-only for STORES_MANAGER (09), password recovery and temporary-password change (08), current prices in USD and the 5-project Enterprise limit (13) *(added 2026-12-10, partner feedback)*
  - M8 evidence (Task 14, git-ignored `out/manual/`, 46 pages): terms unified; the desktop sentence; offline on a computer; Users for viewing only for STORES_MANAGER; the password section with screenshots 44–49; USD prices, Enterprise up to 5 projects and extra projects on every plan; the company currency note. `check-labels` 0 missing. Still open: the cover/TOC glyph defect was not reproduced and is waiting for the partner's viewer (see 06).
  - M18 status (audit-21 row 11): the manual predates M9 to M18 (tenant MFA, the scheduled cancel and undo, refunds, terms by continued use, the VAT line, de-identification, the setup checklist and Help & support). **Deferred (M18 close-out):** one refresh pass after the UI settles.
- [ ] Short sales summary (3 to 4 pages) sent to prospects before the full manual; partner's draft reviewed against what the app actually does (no promises of features not yet built) **[owner: draft]** *(added 2026-12-10, partner feedback)*
  - M18 status: the draft is not in the repository. **[owner].**

## Support channels
- [ ] WhatsApp support number shown in app (the expected channel in Kenya and Egypt) **[owner]**
  - M18 status (D-167, owner answers O3 and Q4): built and hidden until set. Help & support (`apps/web/src/components/SupportDialog.tsx`) shows a bare `https://wa.me/<digits>` link once `VITE_SUPPORT_WHATSAPP` is set on the `web` service (`apps/web/src/support/supportConfig.ts` `readSupportConfig`; a malformed value counts as unset). **[owner]:** set the number.
- [ ] Support channel and hours cover the new markets (Egypt, Turkey) **[owner]** *(added 2026-12-10, partner feedback)*
  - M18 status: not decided. **[owner].**
- [x] Email support address on the product domain
  - M18 evidence (D-167, owner answer Q4): the dialog shows `VITE_SUPPORT_EMAIL` when set and `info@raseedstock.com` until then (`CONTACT_EMAIL` in `supportConfig.ts`, shared with the landing footer). Reached from "Help & support" in the sidebar and drawer (every role) and below every sign-in screen. Tests: `supportConfig.test.ts`, `SupportDialog.test.tsx`; CI run 50062239594. A dedicated `support@` address is the owner's to create.
- [x] In-app "Report a problem" that attaches app version, user, company, last request IDs, and sync status
  - M18 evidence (D-167): `apps/web/src/support/diagnostic.ts` `buildDiagnostic` builds a plain-text block: release, time, user id, company id, role, language, online state, queued-entry count, last sync failure code and the last 5 request ids (`apps/web/src/api/client.ts` `recentRequestIds`). The user copies it or opens their mail app with it; the app sends nothing. Tests: `diagnostic.test.ts`, `client.test.ts`, `SupportDialog.test.tsx`.
- [ ] Support hours and response-time commitment published
  - M18 status (D-167): not shown; the hours are the owner's to decide (audit-21 item 17). **[owner].**
- [ ] Support inbox/tool chosen (shared inbox or help desk) **[owner]**
  - M18 status: forwarders only (`info@`, `security@`). **[owner].**

## Help center
- [ ] Public help center with articles in Arabic and English: getting started, roles, movements, transfers, valuation, imports, offline, billing, FAQ
  - M18 status: none; content-heavy, and checklist 23 owns "help center live". **Deferred (M18 close-out).**
- [ ] Searchable
  - Comes with the help center. **Deferred.**

## Communication
- [ ] Transactional emails/SMS/WhatsApp templates in AR/EN: welcome, invite, password reset, trial ending, payment received, payment failed, grace, read-only, cancellation
  - M18 status: email only, every template in both languages (`apps/api/src/email/templates.ts`). M18 adds the cancellation email (`cancellationEmail`, D-168; sent after the commit through `AfterCommitEffect`; tests in `templates.test.ts` and `test/billing.e2e-spec.ts`). Password reset, trial ending, payment received, grace and read-only exist. Still open: no standalone welcome (the verification email opens with one), no invite (D-011: a manager creates the user with a temporary password), no payment-failed email (no charge is made without the user; the renewal and grace emails are the dunning), and no SMS or WhatsApp channel.
- [ ] In-app changelog ("What's new")
  - M18 status: none; `UpdateBanner.tsx` prompts for a new version with no notes. **Deferred (M18 close-out).**
- [ ] Planned maintenance notices
  - M18 status: none in the app; the status page (checklist 16) can post one. **Deferred (M18 close-out).**

## Customer success
- [ ] Pilot customer has a named contact and weekly check-in during the first month
  - M18 status: nothing in the repository. **[owner].**
- [ ] Feedback capture: in-app feedback button and a log of requests in GitHub Issues or a board
  - M18 status (D-167): the button is built: Help & support → "Suggest an improvement" opens a `mailto:` with a subject (`SupportDialog.tsx`, mode `suggest`). The request log is not kept yet. **[owner]:** log requests (for example GitHub Issues with a label).
- [x] Churn reasons captured at cancellation (short form)
  - M18 evidence (owner answers O7 and Q1 = A, D-168): `cancelSchema` takes an optional `reason` (`CANCEL_REASONS`) and an optional `note` (1 to 300 characters), kept in the `SUBSCRIPTION_CANCELLED` audit row; the cancel card in `apps/web/src/routes/Billing.tsx` offers the list and "Prefer not to say". The rollup counts codes only, never the note (D-170). Tests: `packages/shared/src/schemas/billing.test.ts`, `test/billing.e2e-spec.ts`, `Billing.test.tsx`; CI run 50062239594.
- [ ] Setup service (with or without migration) process documented end to end
  - M18 status (audit-21 row 27): the tooling exists (`apps/api/scripts/pilot/*`, the import centre); no runbook from intake to sign-off. **Deferred (M18 close-out).**

## Verify before done
- [ ] New person completes signup to first receipt without help; time and stuck points recorded
  - M18 status: not run. Best done now the setup checklist has shipped. **[owner].**
- [ ] Every transactional message sent once in each language; screenshots
  - M18 status: rendering is unit-tested in both languages (`apps/api/src/email/templates.test.ts`); no send-and-screenshot record. The render script was out of the M18 cut. **[owner]**, with the partner's Arabic walkthrough (release-qa).
- [x] "Report a problem" payload reviewed: useful and free of secrets
  - M18 evidence (D-167): `apps/web/src/support/diagnostic.test.ts` "never carries a token, cookie, email, phone, password or name, from a session that holds all of them" and "quotes the 401's request id, and nothing of the bearer, the cookie or the answer"; the block's lines are pinned. Reviewed in the T10 review (Review Focus 5). `docs/THREAT-MODEL.md` §12 records what it holds.
