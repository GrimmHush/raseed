# 21 Onboarding, Support, and Customer Success

A 7-day trial is short. The first session decides whether a company converts.

## Signup and activation
- [ ] Signup asks only what is needed: company name, name, phone or email, password, language
- [ ] Phone/email verification
  - M11 evidence, email only (`e92d880`, `ab16c5f`, D-090, `test/email-verification.e2e-spec.ts`, `e2e/email-verification.spec.ts`): the signup owner verifies by a 48-hour link, with a banner and a resend in the app. Verification shortens the trial rather than blocking (Ruling M11-a). **Still open:** phone verification, which needs an SMS channel and is not needed for new signups (D-094 requires an email).
- [ ] Onboarding wizard: company profile, first project, invite users, first item, first receipt
- [ ] Activation milestone defined (e.g. first 10 movements recorded by a storekeeper within 3 days) **[owner]**
- [ ] Sample data option ("explore with demo data") that can be cleared in one click
- [ ] Checklist widget on the dashboard showing setup progress

## In-app help
- [ ] Bilingual import guide with screenshots (spec requirement)
- [ ] Contextual help ("?" next to complex fields: weighted average, price pending, in transit)
- [ ] Short role-specific guides: storekeeper (one page, mostly pictures), accountant, stores manager, management
- [ ] Short video walkthroughs (under 2 minutes each) in Arabic and English **[owner]**
- [ ] Arabic user manual (PDF) kept in step with the app: cover/TOC glyphs fixed, terms unified (06), desktop sentence (05), offline on desktop (07), Users screen view-only for STORES_MANAGER (09), password recovery and temporary-password change (08), current prices in USD and the 5-project Enterprise limit (13) *(added 2026-12-10, partner feedback)*
  - M8 evidence (Task 14, git-ignored `out/manual/`, 46 pages): terms unified; the desktop sentence; offline on a computer; Users for viewing only for STORES_MANAGER; the password section with screenshots 44–49; USD prices, Enterprise up to 5 projects and extra projects on every plan; the company currency note. `check-labels` 0 missing. Still open: the cover/TOC glyph defect was not reproduced and is waiting for the partner's viewer (see 06).
- [ ] Short sales summary (3 to 4 pages) sent to prospects before the full manual; partner's draft reviewed against what the app actually does (no promises of features not yet built) **[owner: draft]** *(added 2026-12-10, partner feedback)*

## Support channels
- [ ] WhatsApp support number shown in app (the expected channel in Kenya and Egypt) **[owner]**
- [ ] Support channel and hours cover the new markets (Egypt, Turkey) **[owner]** *(added 2026-12-10, partner feedback)*
- [ ] Email support address on the product domain
- [ ] In-app "Report a problem" that attaches app version, user, company, last request IDs, and sync status
- [ ] Support hours and response-time commitment published
- [ ] Support inbox/tool chosen (shared inbox or help desk) **[owner]**

## Help center
- [ ] Public help center with articles in Arabic and English: getting started, roles, movements, transfers, valuation, imports, offline, billing, FAQ
- [ ] Searchable

## Communication
- [ ] Transactional emails/SMS/WhatsApp templates in AR/EN: welcome, invite, password reset, trial ending, payment received, payment failed, grace, read-only, cancellation
- [ ] In-app changelog ("What's new")
- [ ] Planned maintenance notices

## Customer success
- [ ] Pilot customer has a named contact and weekly check-in during the first month
- [ ] Feedback capture: in-app feedback button and a log of requests in GitHub Issues or a board
- [ ] Churn reasons captured at cancellation (short form)
- [ ] Setup service (with or without migration) process documented end to end

## Verify before done
- [ ] New person completes signup to first receipt without help; time and stuck points recorded
- [ ] Every transactional message sent once in each language; screenshots
- [ ] "Report a problem" payload reviewed: useful and free of secrets
