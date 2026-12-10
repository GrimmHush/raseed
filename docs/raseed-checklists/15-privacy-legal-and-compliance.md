# 15 Privacy, Legal, and Compliance

Not legal advice. Have a Kenyan lawyer review the terms and privacy documents before general availability.

## Roles under the Kenya Data Protection Act 2019
- [ ] Raseed (the operating company) is a **data controller** for account and billing data and a **data processor** for the data tenants enter (users, suppliers, supervisors)
- [ ] **[owner]** Legal entity that operates Raseed decided (company name, registration)
- [ ] **[owner]** Registration with the Office of the Data Protection Commissioner (ODPC) as controller and processor checked against current thresholds and completed if required
- [ ] Data Protection Impact Assessment considered (processing at scale for many companies)

## Documents
- [ ] Terms of Service: subscription terms, trial, payment, grace, read-only, cancellation, export, acceptable use, liability limits, governing law (Kenya)
- [ ] Privacy Policy: what is collected, why, legal basis, processors, retention, international transfers, rights, contact
- [ ] Data Processing Agreement (DPA) template for tenants
- [ ] Subprocessor list (Railway, payment provider, email/SMS provider, error tracking, analytics) with locations
- [ ] Documents available in Arabic and English; the governing version stated
- [ ] Acceptance recorded at signup (version and timestamp)

## Data handling
- [ ] Data inventory: every table and field containing personal data, purpose, retention
- [ ] Data minimization: only collect what the product needs (phone or email, name, role)
- [ ] Retention policy: active tenants, cancelled tenants (e.g. 12 months then deletion), backups, logs **[owner]**
- [ ] Tenant deletion process: full deletion of a company's data on verified request after the retention window, including backups aging out
- [ ] Personal data export for individual users on request
- [ ] Correction and deletion requests handled within statutory timelines
- [ ] No personal data in logs, analytics events, or error reports (scrubbing configured)

## Cross-border transfers
- [ ] Hosting region of Railway services known and documented
- [ ] Cross-border transfer basis documented in the privacy policy (Kenya DPA requires safeguards for transfers outside Kenya)
- [ ] Before selling in Egypt or Turkey: Egypt's Personal Data Protection Law (151/2020) and Turkey's KVKK reviewed (registration, cross-border transfer rules, local-language notices) **[owner: lawyer]** *(added 2026-12-10, partner feedback)*

## Breach response
- [ ] Incident response plan: detection, containment, assessment, notification
- [ ] ODPC notification within 72 hours of becoming aware of a qualifying breach; affected tenants notified without undue delay
- [ ] Contact list and templates ready in Arabic and English

## Security commitments
- [ ] Encryption in transit (TLS) and at rest (provider-managed disk encryption confirmed)
- [ ] Access to production limited to named people with 2FA; access reviewed quarterly

## Tax and commerce
- [ ] **[owner]** KRA PIN, VAT registration status, eTIMS invoicing for subscriptions (Q8)
- [ ] Prices displayed inclusive or exclusive of VAT, clearly
- [ ] Refund and cancellation policy published

## Cookies and tracking
- [ ] App uses only strictly necessary cookies/storage (auth, preferences); documented
- [ ] Marketing site analytics privacy-friendly; consent if non-essential cookies are used

## Verify before done
- [ ] Data inventory document committed (`docs/privacy/data-inventory.md`)
- [ ] Legal documents reviewed by counsel (record date and reviewer)
- [ ] Log sample reviewed for personal data leakage; none found
- [ ] Tenant deletion run end to end on a test tenant
