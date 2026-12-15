# 15 Privacy, Legal, and Compliance

Not legal advice. Have a Kenyan lawyer review the terms and privacy documents before general availability.

*M16 (2026-12-15, branch `m16-checklists-15-18`, record in `docs/M16-CLOSEOUT.md`). Each done item carries an "M16
evidence" pointer: a `file:symbol`, a test name, a commit or a D-number. Paths are under `apps/api/` unless they start
with another top folder. The audit is `.superpowers/sdd/2026-12-15-m16-checklists-15-18/audit-15.md`. Lines that a
decision meets differently keep their wording and are ticked "Amended", with the D-entry under them. What is left is
marked **[owner]** (the owner, counsel or the partner), or "Deferred" with where. The owner's answers O1 to O4 are in
D-133 to D-136. The counsel drafts in `docs/legal/drafts/` are not published.*

## Roles under the Kenya Data Protection Act 2019
- [x] Raseed (the operating company) is a **data controller** for account and billing data and a **data processor** for the data tenants enter (users, suppliers, supervisors)
  - M16 evidence: `docs/privacy/data-inventory.md` "Roles" and its per-table role column (Task 8, `8644f16`). **[owner]**: counsel confirms the grey zone that file names (tenant users' sign-in identity and security records).
  - Status 2026-12-15 (D-147; owner's working position from legal research, not a lawyer's opinion): sign-in identity is a dual role. Raseed is processor for the account as it exists in the tenant and controller for credentials and security data (`docs/privacy/data-inventory.md` "Roles"). **[counsel]** still confirms the split.
- [ ] **[owner]** Legal entity that operates Raseed decided (company name, registration)
  - Status 2026-12-15 (D-147): decided in principle. The owner contracts personally, trading as Raseed Stock, until a private limited company is incorporated (planned before or soon after the first paying customer); the Terms draft carries an assignment clause. Not done: no company exists yet, so this stays open.
- [ ] **[owner]** Registration with the Office of the Data Protection Commissioner (ODPC) as controller and processor checked against current thresholds and completed if required
  - Status 2026-12-15 (D-147; `docs/privacy/dpia-screening.md`): checked against the reg 13 thresholds; registration is not required today (below the thresholds; subscriptions through Paystack are very probably not "financial services"). Voluntary registration is planned once the company exists. Not registered, so this stays open. **[counsel]** may still confirm the "financial services" point.
- [x] Data Protection Impact Assessment considered (processing at scale for many companies)
  - M16 evidence: `docs/privacy/dpia-screening.md` (processing, categories, scale, risks and controls; `8644f16`). **[owner]**: the scale figures and the "full DPIA needed: yes or no" sign-off in its section 5 are blank for the owner or counsel.

## Documents
- [ ] Terms of Service: subscription terms, trial, payment, grace, read-only, cancellation, export, acceptable use, liability limits, governing law (Kenya)
  - **[owner]** (counsel). An English draft with only facts from the code is in `docs/legal/drafts/terms.en.md` (marked "DRAFT for counsel — not legal advice — not published").
  - Status 2026-12-15 (D-147): the refund, change-notice, governing-law, dispute, warranty, availability, liability, suspension, VAT and assignment clauses are now drafted in the file from the owner's legal answers (`docs/legal/legal-answers-2026-12-15.md`; counsel to refine). Not a lawyer's opinion and not published, so the box stays open.
- [ ] Privacy Policy: what is collected, why, legal basis, processors, retention, international transfers, rights, contact
  - **[owner]** (counsel). Draft: `docs/legal/drafts/privacy.en.md`.
  - Status 2026-12-15 (D-146, D-147): the draft now carries the controller and processor split with an account-and-security-data section, the transfer countries, providers and safeguards, retention including backups and the 7-year billing records, and Raseed's own 7, 14 and 14 day deadlines (counsel to refine). Not published and not counsel-reviewed, so the box stays open.
- [ ] Data Processing Agreement (DPA) template for tenants
  - **[owner]** (counsel). Draft with annexes (processing description, subprocessors, measures): `docs/legal/drafts/dpa.en.md`.
  - Status 2026-12-15 (D-147): the draft now carries subprocessors and countries with customer authorisation, retention with reasons, deletion within 30 days of written request, the 2 working day forwarding rule and the 48 hour breach notice (counsel to refine). Not counsel-reviewed, so the box stays open.
- [ ] Subprocessor list (Railway, payment provider, email/SMS provider, error tracking, analytics) with locations
  - Written: `docs/privacy/subprocessors.md` (Railway `ams`, R2 EU jurisdiction, Sentry EU, Resend `eu-west-1`; no SMS provider and no analytics). **[owner]**: the regions of Paystack, Better Stack and ImprovMX are not documented ("Open for the owner" in that file).
- [ ] Documents available in Arabic and English; the governing version stated
  - **[owner]** (counsel and a native Arabic translation, D-029). The drafts state English governs as a draft position (ruling M16-q, D-145). No Arabic text until the English is approved.
  - Status 2026-12-15 (D-147): the draft sentence "If the English and Arabic versions conflict, the English version prevails" is in `docs/legal/drafts/terms.en.md`. The Arabic text is still not written, so the box stays open.
- [ ] Acceptance recorded at signup (version and timestamp)
  - Built and switched off (owner ruling O2, ruling M16-g, D-134). `users.termsVersion`, `termsAcceptedAt` and `privacyVersion`; `LEGAL_VERSIONS` (`packages/shared/src/legal.ts`) is `null`, so nothing is recorded yet. Test: `test/auth.e2e-spec.ts` "Terms and Privacy acceptance (O2, Ruling M16-g)" (`ff37c9c`). Ticked when counsel's texts are published and `LEGAL_VERSIONS` is set, together with the `/legal` routes (D-134's release gate).

## Data handling
- [x] Data inventory: every table and field containing personal data, purpose, retention
  - M16 evidence: `docs/privacy/data-inventory.md` "Tables" (every `TENANT_MODELS` table plus the platform tables, with role, purpose, retention and source) and "Outside the database" (`8644f16`).
- [x] Data minimization: only collect what the product needs (phone or email, name, role)
  - M16 evidence: `docs/privacy/data-inventory.md` "Minimisation: why each field beyond identity is kept". Signup takes company name, name, email, optional phone, password and locale (`packages/shared/src/schemas/auth.ts` `signupSchema`).
- [ ] Retention policy: active tenants, cancelled tenants (e.g. 12 months then deletion), backups, logs **[owner]**
  - Tenants decided (owner ruling O1, D-133): cancelled 12 months, formerly paying 90 days read-only then 12 months, never-paid trials 6 months; `docs/privacy/data-inventory.md` "Retention in one place". `platform_audit_logs` kept forever (ruling M16-r). **[owner]**: the backup windows (35 days daily, 400 days monthly) are still defaults (D-082). Railway log retention (plan, no drain) and Sentry's retention are not decided.
  - Status 2026-12-15 (D-146, D-147): written. A company that paid only the setup fee counts as paying (D-146 item 1); backups age out within 400 days and deletion is complete when they do; billing records are kept 7 years apart from app data; reasons for 12 months are in `docs/legal/drafts/dpa.en.md`. Counsel has not reviewed it, and a notice-before-deletion flow is not built (by hand today), so the box stays open.
- [x] Tenant deletion process: full deletion of a company's data on verified request after the retention window, including backups aging out
  - M16 evidence (D-133): `scripts/tenant-delete.ts` (`retentionVerdict`, `billing-export`, dry run, `--execute`, `--reapply-register`) and `docs/runbooks/tenant-deletion.md` (verify, offer the export, save billing, dry run, execute, register, what ages out). A restore re-applies the register (`docs/runbooks/restore.md`). Controls: `docs/THREAT-MODEL.md` §10 (`6246fc0`, `11d315e`, `919c6b7`). **No production `--execute` until counsel answers** on billing records (ruling M16-c).
- [x] Personal data export for individual users on request
  - M16 evidence (D-136): `scripts/privacy-user-export.ts` (`privacy:user-export <email|userId>`, an allowlisted JSON on stdout); `docs/runbooks/privacy-requests.md` "Access". Test: `test/privacy-cli.e2e-spec.ts` "privacy:user-export" (`1f700ae`, `c78aafa`, `9496fb9`).
- [ ] Correction and deletion requests handled within statutory timelines
  - The tools are built (D-136):
    - correction: MANAGEMENT corrects another user's email or phone, `PATCH /users/:id` (`users/users.service.ts:UsersService.update`); test `test/users.e2e-spec.ts` "contact correction (M16 Task 5)";
    - erasure: `scripts/privacy-anonymise-user.ts`; test `test/privacy-cli.e2e-spec.ts` "privacy:anonymise-user";
    - process: `docs/runbooks/privacy-requests.md`.
  - Status 2026-12-15 (D-147): user erasure is now called de-identification (the records stay personal data); Raseed forwards a customer's staff request to the customer within 2 working days; for Raseed's own controller data the deadlines are 7 days access, 14 rectification, 14 erasure (`docs/runbooks/privacy-requests.md`). Clearing the person's free-text notes is M17, so the box stays open.

    **[owner]** (counsel): the statutory response times, written into the runbook's request log.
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
  - **[owner]** (counsel). The facts for counsel are in `docs/privacy/subprocessors.md` "Cross-border transfers (facts for counsel)".
  - Status 2026-12-15 (D-147): the draft policy lists countries, providers and safeguards per provider and how to get a copy. A transfer impact assessment per provider and a check against the ODPC's Kenyan Standard Clauses are planned for M17, not done, and the policy is not published, so the box stays open. **[counsel]**: no processor-to-processor clause set; what "proof to the Data Commissioner" requires.
- [ ] Before selling in Egypt or Turkey: Egypt's Personal Data Protection Law (151/2020) and Turkey's KVKK reviewed (registration, cross-border transfer rules, local-language notices) **[owner: lawyer]** *(added 2026-12-10, partner feedback)*
  - Deferred (`00-AUDIT.md` gap 37): before the first Egyptian or Turkish customer.

## Breach response
- [x] Incident response plan: detection, containment, assessment, notification
  - M16 evidence: `docs/runbooks/data-breach.md` (detect and declare, contain, assess, notify, keep the evidence, afterwards), linked from `docs/runbooks/incident.md` §3 (`8644f16`).
- [ ] ODPC notification within 72 hours of becoming aware of a qualifying breach; affected tenants notified without undue delay
  - `docs/runbooks/data-breach.md` starts the clock on becoming aware ("1. Detect and declare") and quotes the 72 hours from this checklist ("4. Notify" has the templates). **[owner]** (counsel): confirm the deadline and the processor-to-controller timeline, and name the decision maker.
  - Status 2026-12-15 (D-147): the runbook now states the split: Raseed tells a customer within 48 hours; the customer, as controller, notifies the ODPC within 72 hours; Raseed notifies the ODPC directly for its own controller data. The reg 37 categories stay **[counsel]**, so the box stays open.
- [ ] Contact list and templates ready in Arabic and English
  - Templates drafted in `docs/runbooks/data-breach.md` (ODPC in English; tenant email and WhatsApp in en and ar, the Arabic marked for native review, D-029). **[owner]**: the contact list ("Contacts": ODPC channel, counsel, the backup person) and the native Arabic read.

## Security commitments
- [ ] Encryption in transit (TLS) and at rest (provider-managed disk encryption confirmed)
  - In transit: TLS at Railway's edge and HSTS (checklist 10). At rest: backups `age`-encrypted (D-082) and TOTP secrets AES-256-GCM (D-110). **[owner]**: confirm Railway volume disk encryption from Railway's security page and record it in `docs/DEPLOY-RAILWAY.md`.
- [ ] Access to production limited to named people with 2FA; access reviewed quarterly
  - Procedure and register: `docs/runbooks/access-review.md`. **[owner]**: fill in each console's holders and 2FA state, and put the quarterly review on the calendar.

## Tax and commerce
- [ ] **[owner]** KRA PIN, VAT registration status, eTIMS invoicing for subscriptions (Q8)
- [ ] Prices displayed inclusive or exclusive of VAT, clearly
  - **[owner]** (Q8). No VAT wording anywhere until the owner rules (ruling M16-q, D-145). After the ruling it is one line under the landing pricing, Billing and the invoice PDF, in en and ar.
  - Status 2026-12-15 (D-147): decided ("exclusive of VAT; not registered" on pricing, Billing and the invoice PDF, reversing D-145's "No VAT wording"). Not built: that is M17, so the box stays open.
- [ ] Refund and cancellation policy published
  - **[owner]** (counsel; part of the Terms, `docs/legal/drafts/terms.en.md`).
  - Status 2026-12-15 (D-147): the refund wording is drafted in `docs/legal/drafts/terms.en.md` (counsel to refine); showing the rule at checkout is M17. Not published, so the box stays open.

## Cookies and tracking
- [x] App uses only strictly necessary cookies/storage (auth, preferences); documented
  - M16 evidence: `docs/privacy/storage-and-cookies.md` (the refresh cookie, localStorage, sessionStorage, IndexedDB, Cache Storage, each with its source file; nothing third-party).
- [x] Marketing site analytics privacy-friendly; consent if non-essential cookies are used
  - M16 evidence (audit-15, N/A): there are no analytics. The landing page is the logged-out `/` of the PWA, the CSP allows no third-party script (`apps/web/security-headers.ts`), so no consent banner is needed. Reopen if checklist 22 adds a tool.

## Verify before done
- [x] Data inventory document committed (`docs/privacy/data-inventory.md`)
  - M16 evidence: `docs/privacy/data-inventory.md` (`8644f16`).
- [ ] Legal documents reviewed by counsel (record date and reviewer)
  - **[owner]** (counsel). The drafts are in `docs/legal/drafts/`.
  - Status 2026-12-15 (D-147): no lawyer is retained. The drafts carry the owner's adopted research (`docs/legal/legal-answers-2026-12-15.md`), which is not counsel review; the box stays open.
- [ ] Log sample reviewed for personal data leakage; none found
  - **[owner]**: needs production logs (`railway logs` is the owner's). After the M16 release, pull a day of `api` logs, grep for `@`, `+254`, `Bearer`, `password` and `phone`, and record the date here.
- [x] Tenant deletion run end to end on a test tenant
  - M16 evidence: `test/tenant-delete.e2e-spec.ts` "--execute as the owner empties every TENANT_MODELS table for A; B, plans, plan_prices and payment_events are unchanged". It seeds a row in every `TENANT_MODELS` table, runs the spawned CLI as `raseed_owner`, and runs in CI (`6246fc0`).
