# 15 Privacy, Legal, and Compliance

Not legal advice. Have a Kenyan lawyer review the terms and privacy documents before general availability.

*M16 (2026-12-15, branch `m16-checklists-15-18`, record in `docs/M16-CLOSEOUT.md`). Each done item carries an "M16
evidence" pointer: a `file:symbol`, a test name, a commit or a D-number. Paths are under `apps/api/` unless they start
with another top folder. The audit is `.superpowers/sdd/2026-12-15-m16-checklists-15-18/audit-15.md`. Lines that a
decision meets differently keep their wording and are ticked "Amended", with the D-entry under them. What is left is
marked **[owner]** (the owner, counsel or the partner), or "Deferred" with where. The owner's answers O1 to O4 are in
D-133 to D-136. The counsel drafts in `docs/legal/drafts/` are not published.*

*M17 (2026-12-16, branch `m17-carryover`, not merged; record in `docs/M17-CLOSEOUT.md`): the owner answered most M16
**[owner]** points in D-146 and D-147, so those markers now read **[counsel]** where only counsel's part is left, and
lines M17 built carry an "M17" sub-line with the commit, test or D-entry (D-148 to D-155).*

## Roles under the Kenya Data Protection Act 2019
- [x] Raseed (the operating company) is a **data controller** for account and billing data and a **data processor** for the data tenants enter (users, suppliers, supervisors)
  - M16 evidence: `docs/privacy/data-inventory.md` "Roles" and its per-table role column (Task 8, `8644f16`). **[counsel]** (the owner answered in D-147): counsel confirms the grey zone that file names (tenant users' sign-in identity and security records).
  - Status 2026-12-15 (D-147; owner's working position from legal research, not a lawyer's opinion): sign-in identity is a dual role. Raseed is processor for the account as it exists in the tenant and controller for credentials and security data (`docs/privacy/data-inventory.md` "Roles"). **[counsel]** still confirms the split.
  - *2026-12-18 close-out (D-190): stays ticked. The roles are decided and written into the drafts; counsel's confirmation belongs to the counsel-review line (15:143), not to this one.*
- [ ] **[owner]** Legal entity that operates Raseed decided (company name, registration)
  - Status 2026-12-15 (D-147): decided in principle. The owner contracts personally, trading as Raseed Stock, until a private limited company is incorporated (planned before or soon after the first paying customer); the Terms draft carries an assignment clause. Not done: no company exists yet, so this stays open.
  - *2026-12-18 audit: OWNER. No company exists; owner trades personally as Raseed Stock (D-147) until incorporation. Needs the owner's incorporation decision and date.*
- [ ] **[owner]** Registration with the Office of the Data Protection Commissioner (ODPC) as controller and processor checked against current thresholds and completed if required
  - Status 2026-12-15 (D-147; `docs/privacy/dpia-screening.md`): checked against the reg 13 thresholds; registration is not required today (below the thresholds; subscriptions through Paystack are very probably not "financial services"). Voluntary registration is planned once the company exists. Not registered, so this stays open. **[counsel]** may still confirm the "financial services" point.
  - *2026-12-18 audit: OWNER. Not registered by decision (below thresholds, D-147). Needs the owner's go on voluntary registration after incorporation.*
- [x] Data Protection Impact Assessment considered (processing at scale for many companies)
  - M16 evidence: `docs/privacy/dpia-screening.md` (processing, categories, scale, risks and controls; `8644f16`). **[owner]**: the scale figures and the "full DPIA needed: yes or no" sign-off in its section 5 are blank for the owner or counsel.
  - *2026-12-18 close-out (D-190): stays ticked. The line asks that a DPIA be considered, and `docs/privacy/dpia-screening.md` is that consideration; the blank sign-off in its section 5 is owner work tracked in `00-OWNER-ACTIONS.md` §5, not a reason to untick.*

## Documents
- [x] Terms of Service: subscription terms, trial, payment, grace, read-only, cancellation, export, acceptable use, liability limits, governing law (Kenya)
  - **[counsel]**. An English draft with only facts from the code is in `docs/legal/drafts/terms.en.md` (marked "DRAFT for counsel — not legal advice — not published").
  - M17: the draft's facts now match the product: cancel at the end of the paid period with undo (D-148), one export while read-only (D-149), the VAT line and the refund rule shown at checkout (D-148), and the terms-change flow built and dormant (D-151, D-152).
  - Status 2026-12-15 (D-147): the refund, change-notice, governing-law, dispute, warranty, availability, liability, suspension, VAT and assignment clauses are now drafted in the file from the owner's legal answers (`docs/legal/legal-answers-2026-12-15.md`; counsel to refine). Not a lawyer's opinion and not published, so the box stays open.
  - *2026-12-18 audit: OWNER/counsel. Draft only (`docs/legal/drafts/terms.en.md`); no lawyer retained, not published (`docs/runbooks/legal-publish.md` has not run). Needs counsel review and `legal:publish`.*
  - D-199 (2026-12-22): drafted for publishing, without counsel, on the owner's instruction: every gap filled (acceptable use, liability, indemnities, force majeure, disputes, assignment), English and Arabic (`docs/legal/drafts/terms.*.md`; bundle `docs/legal/publish/2026-12-22/`). Owner facts filled 2026-12-22 (provider name, email-only notices, support hours). Material publish chosen 2026-12-22; awaiting the owner's run, so the box stays open.
  - **Published 2026-12-22** by the owner (`legal:publish`, material): version 2026-12-22, published 2026-12-22T12:16:55Z, effective 2027-01-21T21:00Z (2027-01-22 00:00 Nairobi); live at `/api/legal/terms/current` and `/terms/2026-12-22`, checked by the agent the same day. Not counsel-reviewed (D-199): the lawyer's review stays owed (`docs/legal/drafts/REVIEW-2026-12-22.md`).
  - **Version 2026-12-23** (selling through Paddle, M31) published 2026-12-23T12:48:06Z by the agent on the owner's instruction, material, effective 2027-01-22T21:00Z (2027-01-23 00:00 Nairobi); `/terms/2026-12-23`, `docs/legal/publish/2026-12-23/`. Not counsel-reviewed (D-199).
- [x] Privacy Policy: what is collected, why, legal basis, processors, retention, international transfers, rights, contact
  - **[counsel]**. Draft: `docs/legal/drafts/privacy.en.md`.
  - Status 2026-12-15 (D-146, D-147): the draft now carries the controller and processor split with an account-and-security-data section, the transfer countries, providers and safeguards, retention including backups and the 7-year billing records, and Raseed's own 7, 14 and 14 day deadlines (counsel to refine). Not published and not counsel-reviewed, so the box stays open.
  - *2026-12-18 audit: OWNER/counsel. Draft only (`docs/legal/drafts/privacy.en.md`), not counsel-reviewed, not published.*
  - D-199 (2026-12-22): drafted for publishing, without counsel: legal bases (s30), recipients, transfers, retention, rights and the ODPC complaint route, English and Arabic (`docs/legal/drafts/privacy.*.md`), served as Part B of the version body (`/terms/<version>#privacy`). Awaiting the owner's publish.
  - **Published 2026-12-22** by the owner (`legal:publish`, material): version 2026-12-22, published 2026-12-22T12:16:55Z, effective 2027-01-21T21:00Z (2027-01-22 00:00 Nairobi); live at `/api/legal/terms/current` and `/terms/2026-12-22#privacy`, checked by the agent the same day. Not counsel-reviewed (D-199): the lawyer's review stays owed (`docs/legal/drafts/REVIEW-2026-12-22.md`).
  - **Version 2026-12-23** (selling through Paddle, M31) published 2026-12-23T12:48:06Z by the agent on the owner's instruction, material, effective 2027-01-22T21:00Z (2027-01-23 00:00 Nairobi); `/terms/2026-12-23#privacy`, `docs/legal/publish/2026-12-23/`. Not counsel-reviewed (D-199).
- [x] Data Processing Agreement (DPA) template for tenants
  - **[counsel]**. Draft with annexes (processing description, subprocessors, measures): `docs/legal/drafts/dpa.en.md`.
  - Status 2026-12-15 (D-147): the draft now carries subprocessors and countries with customer authorisation, retention with reasons, deletion within 30 days of written request, the 2 working day forwarding rule and the 48 hour breach notice (counsel to refine). Not counsel-reviewed, so the box stays open.
  - *2026-12-18 audit: OWNER/counsel. Draft only (`docs/legal/drafts/dpa.en.md`), not counsel-reviewed.*
  - D-199 (2026-12-22): drafted for publishing, without counsel: the s42 processor terms, subprocessor notice and objection, breach, deletion, audits, annexes, English and Arabic (`docs/legal/drafts/dpa.*.md`), served as Part C (`/terms/<version>#dpa`). Awaiting the owner's publish.
  - **Published 2026-12-22** by the owner (`legal:publish`, material): version 2026-12-22, published 2026-12-22T12:16:55Z, effective 2027-01-21T21:00Z (2027-01-22 00:00 Nairobi); live at `/api/legal/terms/current` and `/terms/2026-12-22#dpa`, checked by the agent the same day. Not counsel-reviewed (D-199): the lawyer's review stays owed (`docs/legal/drafts/REVIEW-2026-12-22.md`).
  - **Version 2026-12-23** (selling through Paddle, M31) published 2026-12-23T12:48:06Z by the agent on the owner's instruction, material, effective 2027-01-22T21:00Z (2027-01-23 00:00 Nairobi); `/terms/2026-12-23#dpa`, `docs/legal/publish/2026-12-23/`. Not counsel-reviewed (D-199).
- [ ] Subprocessor list (Railway, payment provider, email/SMS provider, error tracking, analytics) with locations
  - Written: `docs/privacy/subprocessors.md` (Railway `ams`, R2 EU jurisdiction, Sentry EU, Resend `eu-west-1`; no SMS provider and no analytics). **[owner]**: the regions of Paystack, Better Stack and ImprovMX are not documented ("Open for the owner" in that file).
  - M17 status: that marker is out of date. The regions are documented in `docs/privacy/subprocessors.md` (Paystack AWS Ireland, Better Stack the United States and other locations, ImprovMX France; checked 2026-12-15), and each provider has a transfer impact assessment (`docs/privacy/transfer-impact-assessments.md`). It stays open only for Gmail, whose location Google does not state, until `info@` and `security@` move to a business mailbox (**[owner]** action, D-147).
  - *2026-12-18 audit: DONE. `docs/privacy/subprocessors.md` lists every provider this line names with its location (Railway `ams`, Paystack Ireland, Resend, Sentry EU, Better Stack US since D-188, R2 EU, ImprovMX France; no SMS or analytics provider). Gmail's location (not named by this line) stays an owner item: move `info@`/`security@` to a business mailbox (D-147).*
- [x] Documents available in Arabic and English; the governing version stated
  - **[counsel]** (and a native Arabic translation, D-029). The drafts state English governs as a draft position (ruling M16-q, D-145). No Arabic text until the English is approved.
  - Status 2026-12-15 (D-147): the draft sentence "If the English and Arabic versions conflict, the English version prevails" is in `docs/legal/drafts/terms.en.md`. The Arabic text is still not written, so the box stays open.
  - *2026-12-18 audit: GAP. No Arabic text exists; waits for approved English and a native translation (D-029, D-145).*
  - D-199 (2026-12-22): the Arabic texts are written (`docs/legal/drafts/*.ar.md`), agent-translated with the glossary's terms; each document says the English prevails. The owner read and approved the Arabic as a native reader on 2026-12-22. Awaiting the owner's publish.
  - **Published 2026-12-22** by the owner (`legal:publish`, material): version 2026-12-22, both languages (each states the English prevails), published 2026-12-22T12:16:55Z, effective 2027-01-21T21:00Z (2027-01-22 00:00 Nairobi); live at `/api/legal/terms/current` and `/terms/2026-12-22`, checked by the agent the same day. Not counsel-reviewed (D-199): the lawyer's review stays owed (`docs/legal/drafts/REVIEW-2026-12-22.md`).
  - **Version 2026-12-23** (selling through Paddle, M31) published 2026-12-23T12:48:06Z by the agent on the owner's instruction, material, effective 2027-01-22T21:00Z (2027-01-23 00:00 Nairobi); `/terms/2026-12-23`, `docs/legal/publish/2026-12-23/`. Not counsel-reviewed (D-199).
- [x] Acceptance recorded at signup (version and timestamp)
  - Built and switched off (owner ruling O2, ruling M16-g, D-134; amended by D-161). A signup checkbox and a `terms_acceptances` row appear only once a version is published with `legal:publish` (no row means dormant; `LEGAL_VERSIONS` no longer exists). Test: `test/auth.e2e-spec.ts` "Terms and Privacy acceptance (O2, Ruling M16-g)" (`ff37c9c`). Ticked when counsel's texts are published (`docs/runbooks/legal-publish.md`); the `/terms` pages exist (M17c).
  - M17c (D-161): existing customers are told by email and banner and accept by continued use, recorded in `terms_acceptances` (method CONTINUED_USE, with the IP, cleared on de-identification). The M17 click-through (`POST /company/terms-acceptance`) is removed. Tests: `test/legal.e2e-spec.ts`, `test/terms-notice.e2e-spec.ts`, `apps/web/src/components/TermsNotice.test.tsx`.
  - *2026-12-18 audit: PARTIAL. Built and dormant (`terms_acceptances`, tests in `test/auth.e2e-spec.ts`, `test/legal.e2e-spec.ts`); no version is published, so nothing is recorded in production. Done when counsel's texts are published with `legal:publish`.*
  - D-199 (2026-12-22): the texts to publish are ready (`docs/legal/publish/2026-12-22/README.md`); recording starts when the owner publishes.
  - Switched on 2026-12-22: version 2026-12-22 is published (12:16:55Z), so the signup checkbox and `terms_acceptances` rows are live from then. The box stays open until a production signup's row (version and timestamp) is seen: the owner checks it after the first new signup.
  - **Seen in production 2026-12-22:** the owner's test signup at 12:28:34Z has a `terms_acceptances` row (version 2026-12-22, method SIGNUP, the same instant) and the same version and time on its `users` row (`termsVersion`, `termsAcceptedAt`); read by the owner in the Railway Postgres console.

## Data handling
- [x] Data inventory: every table and field containing personal data, purpose, retention
  - M16 evidence: `docs/privacy/data-inventory.md` "Tables" (every `TENANT_MODELS` table plus the platform tables, with role, purpose, retention and source) and "Outside the database" (`8644f16`).
- [x] Data minimization: only collect what the product needs (phone or email, name, role)
  - M16 evidence: `docs/privacy/data-inventory.md` "Minimisation: why each field beyond identity is kept". Signup takes company name, name, email, optional phone, password and locale (`packages/shared/src/schemas/auth.ts` `signupSchema`).
- [ ] Retention policy: active tenants, cancelled tenants (e.g. 12 months then deletion), backups, logs **[owner]**
  - Tenants decided (owner ruling O1, D-133): cancelled 12 months, formerly paying 90 days read-only then 12 months, never-paid trials 6 months; `docs/privacy/data-inventory.md` "Retention in one place". `platform_audit_logs` kept forever (ruling M16-r). The backup windows (35 days daily, 400 days monthly) are written in the policy (D-082). Railway logs 7 days (Hobby) and Sentry 30 days (Developer) are confirmed by the owner (`docs/privacy/subprocessors.md` "Open for the owner"). Left: counsel review, and the notice-before-deletion flow (status line below).
  - Status 2026-12-15 (D-146, D-147): written. A company that paid only the setup fee counts as paying (D-146 item 1); backups age out within 400 days and deletion is complete when they do; billing records are kept 7 years apart from app data; reasons for 12 months are in `docs/legal/drafts/dpa.en.md`. Counsel has not reviewed it, and a notice-before-deletion flow is not built (by hand today), so the box stays open.
  - *2026-12-18 audit: PARTIAL. Tenant windows decided (D-133) and written; missing counsel review and the notice-before-deletion flow (by hand today). Backups 35/400 days and 7-day Railway logs documented; Better Stack Logs keep 3 days (free plan, D-188), now in `docs/privacy/subprocessors.md`.*
- [x] Tenant deletion process: full deletion of a company's data on verified request after the retention window, including backups aging out
  - M16 evidence (D-133): `scripts/tenant-delete.ts` (`retentionVerdict`, `billing-export`, dry run, `--execute`, `--reapply-register`) and `docs/runbooks/tenant-deletion.md` (verify, offer the export, save billing, dry run, execute, register, what ages out). A restore re-applies the register (`docs/runbooks/restore.md`). Controls: `docs/THREAT-MODEL.md` §10 (`6246fc0`, `11d315e`, `919c6b7`). **No production `--execute` until counsel answers** on billing records (ruling M16-c).
  - M17b (operator CLIs run as the app role, as a companion to the deletion CLIs above): the operator CLI `billing:refund` (`scripts/billing-refund.ts`) reads and writes one company's subscription, payment refund and audit rows under RLS as the app role, and writes no personal data beyond the company's own audit trail; see `docs/THREAT-MODEL.md` (system work).
- [x] Personal data export for individual users on request
  - M16 evidence (D-136): `scripts/privacy-user-export.ts` (`privacy:user-export <email|userId>`, an allowlisted JSON on stdout); `docs/runbooks/privacy-requests.md` "Access". Test: `test/privacy-cli.e2e-spec.ts` "privacy:user-export" (`1f700ae`, `c78aafa`, `9496fb9`).
- [x] Correction and deletion requests handled within statutory timelines
  - The tools are built (D-136):
    - correction: MANAGEMENT corrects another user's email or phone, `PATCH /users/:id` (`users/users.service.ts:UsersService.update`); test `test/users.e2e-spec.ts` "contact correction (M16 Task 5)";
    - erasure: `scripts/privacy-anonymise-user.ts`; test `test/privacy-cli.e2e-spec.ts` "privacy:anonymise-user";
    - process: `docs/runbooks/privacy-requests.md`.
  - Status 2026-12-15 (D-147): user erasure is now called de-identification (the records stay personal data); Raseed forwards a customer's staff request to the customer within 2 working days; for Raseed's own controller data the deadlines are 7 days access, 14 rectification, 14 erasure (`docs/runbooks/privacy-requests.md`). Clearing the person's free-text notes is M17, so the box stays open.
  - M17 evidence (O4, D-155, `b18b782`, `28115ff`): de-identification now clears the text the person wrote (notes and reasons by their own author column, text-kind custom-field values, an approval's movements by the requester), with `[removed: de-identified]` where a rule needs text; import-written rows are kept and counted. Test: `test/privacy-cli.e2e-spec.ts` "O4: the text the person wrote is cleared or replaced, …". A sole manager's own contact is corrected by `tenant:correct-email` (D-154; `test/tenant-correct-email-cli.e2e-spec.ts`). An in-app email correction now ends the person's sessions, and a de-identified user's contact, name or access can no longer be restored (409 `USER_DE_IDENTIFIED`; D-153, `cf3794f`; `test/users.e2e-spec.ts` "an email change ends the user's sessions: …", "a de-identified user"). The box stays open only for counsel's statutory list.
  - *2026-12-18 close-out: ticked (D-190): the tools (D-136; `UsersService.update`, the privacy CLI) and `docs/runbooks/privacy-requests.md`, which quotes regs 9(4), 10(4) and 12(3) with 7, 14 and 14 days, stand until counsel says otherwise.*

    **[counsel]**: the reg 9(4), 10(4) and 12(3) times as written. The owner's position (D-147): forward a customer's staff request within 2 working days; 7, 14 and 14 days for Raseed's own data.
  - *2026-12-18 audit: PARTIAL. Tools and runbook built and tested (D-136, D-153 to D-155); missing counsel's check of the statutory times (reg 9(4), 10(4), 12(3)).*
- [x] No personal data in logs, analytics events, or error reports (scrubbing configured)
  - M16 evidence (D-137, ruling M16-i; D-078, D-079):
    - a failed email send logs the error class only (`auth/auth.service.test.ts` "a provider error that quotes the recipient leaves no address in the log");
    - API Sentry keeps only `x-request-id` (`common/errors/sentry-scrub.ts` `KEPT_HEADERS`);
    - there are no analytics (`e796c01`).

    The request log keeps the raw user-agent and the ids by design, stated in `docs/privacy/data-inventory.md`. The production log sample is the Verify line below.

## Cross-border transfers
- [x] Hosting region of Railway services known and documented
  - M16 evidence (audit-15, already done): `docs/DEPLOY-RAILWAY.md` (every service and the volume in `ams`, Amsterdam); `docs/privacy/subprocessors.md`.
- [ ] Cross-border transfer basis documented in the privacy policy (Kenya DPA requires safeguards for transfers outside Kenya)
  - **[counsel]**. The facts for counsel are in `docs/privacy/subprocessors.md` "Cross-border transfers (facts for counsel)".
  - Status 2026-12-15 (D-147): the draft policy lists countries, providers and safeguards per provider and how to get a copy. A transfer impact assessment per provider and a check against the ODPC's Kenyan Standard Clauses are planned for M17, not done, and the policy is not published, so the box stays open. **[counsel]**: no processor-to-processor clause set; what "proof to the Data Commissioner" requires.
  - M17 evidence (D-147, ruling M17-p): `docs/privacy/transfer-impact-assessments.md`, one assessment per provider (purpose, data and people, recipient and country, the provider's safeguard, the country's law and government access, extra measures, residual risk, the check against the Kenyan clauses, date). The Kenyan clauses' text is not in the repository, so every comparison is **[counsel]** or a gap (Gmail, WhatsApp: no agreement), and the policy is not published, so the box stays open.
  - *2026-12-18 audit: PARTIAL. Facts, per-provider transfer assessments (`docs/privacy/transfer-impact-assessments.md`) and a draft policy exist; policy unpublished, Kenyan clauses unchecked (counsel). Better Stack Logs (US) added 2026-12-18 (D-188).*
- [ ] Before selling in Egypt or Turkey: Egypt's Personal Data Protection Law (151/2020) and Turkey's KVKK reviewed (registration, cross-border transfer rules, local-language notices) **[owner: lawyer]** *(added 2026-12-10, partner feedback)*
  - Deferred (`00-AUDIT.md` gap 37): before the first Egyptian or Turkish customer.
  - *2026-12-18 audit: OWNER. Deferred until a first Egyptian or Turkish customer (`00-AUDIT.md` gap 37); needs a lawyer.*

## Breach response
- [x] Incident response plan: detection, containment, assessment, notification
  - M16 evidence: `docs/runbooks/data-breach.md` (detect and declare, contain, assess, notify, keep the evidence, afterwards), linked from `docs/runbooks/incident.md` §3 (`8644f16`).
- [ ] ODPC notification within 72 hours of becoming aware of a qualifying breach; affected tenants notified without undue delay
  - `docs/runbooks/data-breach.md` starts the clock on becoming aware ("1. Detect and declare") and quotes the 72 hours from this checklist ("4. Notify" has the templates). Deadline and timeline answered (D-147: 48 hours to the customer; the customer's 72 hours to the ODPC). **[owner]**: name the decision maker. **[counsel]**: the reg 37 categories.
  - Status 2026-12-15 (D-147): the runbook now states the split: Raseed tells a customer within 48 hours; the customer, as controller, notifies the ODPC within 72 hours; Raseed notifies the ODPC directly for its own controller data. The reg 37 categories stay **[counsel]**, so the box stays open.
  - *2026-12-18 audit: PARTIAL. Runbook (`docs/runbooks/data-breach.md`) states the 48 h / 72 h split and names the decision maker (owner, backup Mr Eid, 2026-12-15). Missing counsel's reg 37 categories.*
- [ ] Contact list and templates ready in Arabic and English
  - Templates drafted in `docs/runbooks/data-breach.md` (ODPC in English; tenant email and WhatsApp in en and ar, the Arabic marked for native review, D-029). **[owner]**: the contact list ("Contacts": ODPC channel, counsel, the backup person) and the native Arabic read.
  - *2026-12-18 audit: PARTIAL. Templates en/ar and the Contacts table exist in `docs/runbooks/data-breach.md` (decision maker, backup, ODPC phone). Missing: the ODPC's email address (owner takes it from the ODPC), a retained counsel, native Arabic read.*

## Security commitments
- [x] Encryption in transit (TLS) and at rest (provider-managed disk encryption confirmed)
  - In transit: TLS at Railway's edge and HSTS (checklist 10). At rest: backups `age`-encrypted (D-082) and TOTP secrets AES-256-GCM (D-110). **[owner]**: confirm Railway volume disk encryption from Railway's security page and record it in `docs/DEPLOY-RAILWAY.md`.
  - *2026-12-18 audit: PARTIAL. TLS and HSTS in place; backups age-encrypted (D-082); TOTP secrets AES-256-GCM (D-110); `docs/privacy/subprocessors.md` records Railway's DPA statement that databases are encrypted at rest. Missing: the owner's confirmation of volume disk encryption recorded in `docs/DEPLOY-RAILWAY.md`.*
  - *2026-12-18 close-out: ticked (D-190): in transit, TLS and HSTS (checklist 10); at rest, Railway's DPA Exhibit C ("Databases are encrypted at rest", checked 2026-12-15, `docs/privacy/subprocessors.md`), backups age-encrypted (D-082), TOTP secrets AES-256-GCM (D-110).*
- [ ] Access to production limited to named people with 2FA; access reviewed quarterly
  - Procedure and register: `docs/runbooks/access-review.md`. **[owner]**: fill in each console's holders and 2FA state, and put the quarterly review on the calendar.
  - *2026-12-18 audit: PARTIAL/OWNER. Procedure and register exist (`docs/runbooks/access-review.md`, quarterly calendar row `access-review`, first due 2027-01-01, `docs/operations-calendar.md`); the holders table is `[owner]` and the review log is empty. Needs the owner to fill the register and run the first review.*

## Tax and commerce
- [ ] **[owner]** KRA PIN, VAT registration status, eTIMS invoicing for subscriptions (Q8)
  - Status 2026-12-16 (D-147, answer 16): not registered for VAT (threshold KES 5 million of taxable supplies in 12 months). KRA PIN and eTIMS stay **[owner]**, so the line stays open.
  - *2026-12-18 audit: OWNER. KRA PIN and eTIMS undecided; not VAT-registered (D-147).*
- [x] Prices displayed inclusive or exclusive of VAT, clearly
  - Answered (D-147); superseded by D-148, which amends D-145. Before: no VAT wording anywhere until the owner ruled (ruling M16-q, D-145).
  - Status 2026-12-15 (D-147): decided ("exclusive of VAT; not registered" on pricing, Billing and the invoice PDF, reversing D-145's "No VAT wording"). Not built: that is M17, so the box stays open.
  - M17 evidence (O3, D-148, `f622b2f`): "Prices exclude VAT. Raseed Stock is not registered for VAT." (and Arabic) under the landing pricing, also when the price list fails (`apps/web/src/routes/landing/LandingPricing.tsx`, `landing:pricing.vatNote`), on Billing (`apps/web/src/routes/Billing.tsx`, `billing:vatNote`), as a note on the invoice PDF (`apps/api/src/reports/pdf/invoice.view.ts` `invoiceReport`) and in the receipt email (`paymentReceivedEmail`). Tests: `LandingPricing.test.tsx` "O3: states the VAT position under the prices, also when the price list fails"; `Billing.test.tsx` "O3, O1: the plan prices state the VAT position; the pay panel states the refund rule above Pay"; `src/reports/pdf/invoice.view.test.ts` "O3: the VAT position is printed as a note, in both languages"; `src/email/templates.test.ts` (the receipt's VAT sentence).
- [x] Refund and cancellation policy published
  - **[counsel]** (part of the Terms, `docs/legal/drafts/terms.en.md`).
  - Status 2026-12-15 (D-147): the refund wording is drafted in `docs/legal/drafts/terms.en.md` (counsel to refine); showing the rule at checkout is M17. Not published, so the box stays open.
  - M17b (O1, D-159): the rule changed. Refunds are for disputes and for an annual customer who rejects new terms (the unused whole months back); a monthly plan ends at the end of the paid month. The draft Terms 2 and 8, `billing:refundRule`, `billing:cancel.warning`, the decline dialog and the Terms-change email follow it. Still counsel's to publish.
  - M17 status (O1, D-148, `f622b2f`; the "not refunded" wording there is amended by D-159): shown at checkout: `billing:refundRule` in the pending-quote card and the pay panel above Pay (`Billing.test.tsx` "O3, O1: …"), and cancelling now runs to the end of the paid period. It stays open until counsel publishes the Terms.
  - *2026-12-18 audit: OWNER/counsel. Rule is shown at checkout (D-148, D-159) and drafted in the Terms; nothing is published.*
  - D-199 (2026-12-22): the refund and cancellation clauses are in the publishable Terms (Part A s11), with a saving clause for the Consumer Protection Act. Awaiting the owner's publish.
  - **Published 2026-12-22** by the owner (`legal:publish`, material): version 2026-12-22, published 2026-12-22T12:16:55Z, effective 2027-01-21T21:00Z (2027-01-22 00:00 Nairobi); live at `/api/legal/terms/current` and `/terms/2026-12-22` (Part A s11), checked by the agent the same day. Not counsel-reviewed (D-199): the lawyer's review stays owed (`docs/legal/drafts/REVIEW-2026-12-22.md`).
  - **Version 2026-12-23** (selling through Paddle, M31) published 2026-12-23T12:48:06Z by the agent on the owner's instruction, material, effective 2027-01-22T21:00Z (2027-01-23 00:00 Nairobi); `/terms/2026-12-23`, `docs/legal/publish/2026-12-23/`. Not counsel-reviewed (D-199).

## Cookies and tracking
- [x] App uses only strictly necessary cookies/storage (auth, preferences); documented
  - M16 evidence: `docs/privacy/storage-and-cookies.md` (the refresh cookie, localStorage, sessionStorage, IndexedDB, Cache Storage, each with its source file; nothing third-party).
- [x] Marketing site analytics privacy-friendly; consent if non-essential cookies are used
  - M16 evidence (audit-15, N/A): there are no analytics. The landing page is the logged-out `/` of the PWA, the CSP allows no third-party script (`apps/web/security-headers.ts`), so no consent banner is needed. Reopen if checklist 22 adds a tool.

## Verify before done
- [x] Data inventory document committed (`docs/privacy/data-inventory.md`)
  - M16 evidence: `docs/privacy/data-inventory.md` (`8644f16`).
- [ ] Legal documents reviewed by counsel (record date and reviewer)
  - **[counsel]**. The drafts are in `docs/legal/drafts/`.
  - Status 2026-12-15 (D-147): no lawyer is retained. The drafts carry the owner's adopted research (`docs/legal/legal-answers-2026-12-15.md`), which is not counsel review; the box stays open.
  - *2026-12-18 audit: OWNER. No lawyer retained; drafts carry the owner's research only (`docs/legal/legal-answers-2026-12-15.md`).*
  - D-199 (2026-12-22): the owner chose to publish agent-drafted text without counsel. What a lawyer should review, with the law relied on and the residual risks: `docs/legal/drafts/REVIEW-2026-12-22.md`. Stays open until a lawyer reviews.
- [x] Log sample reviewed for personal data leakage; none found
  - **[owner]**: needs production logs (`railway logs` is the owner's). After the M16 release, pull a day of `api` logs, grep for `@`, `+254`, `Bearer`, `password` and `phone`, and record the date here.
  - *2026-12-18 audit: GAP, now unblocked. Production API logs have flowed into Better Stack source `raseed-api` since 2026-12-18 (D-188), so a day's sample can be queried (`@`, `+254`, `Bearer`, `password`, `phone`) and the date recorded here. Not done.*
  - *2026-12-18 close-out: done. Better Stack source `raseed-api`, 24 h to 2026-12-18 13:57 UTC, 637 lines, queried by count only: 0 email addresses, 0 Kenyan phone numbers, 0 `Bearer`, 0 JWT-shaped strings, 0 `token=`, 0 Arabic text (names), no `ip` field. The 11 `password` hits are route names (`/auth/forgot-password`, the route map) and the argon2 cost line; the 374 dotted-quad hits are browser versions inside `userAgent`. `companyId`/`userId` UUIDs are pseudonymous and expected. Re-run monthly with the security scans (`docs/runbooks/security-scans.md`).*
- [x] Tenant deletion run end to end on a test tenant
  - M16 evidence: `test/tenant-delete.e2e-spec.ts` "--execute as the owner empties every TENANT_MODELS table for A; B, plans, plan_prices and payment_events are unchanged". It seeds a row in every `TENANT_MODELS` table, runs the spawned CLI as `raseed_owner`, and runs in CI (`6246fc0`).
