# DRAFT for counsel — not legal advice — not published

# Raseed Privacy Policy: facts sheet and skeleton (English)

**What this is.** A skeleton for the owner's lawyer, written in M16 (2026-12-15, Task 8; owner ruling M16 O2). It
holds the facts a Privacy Policy needs, each with its source. Since 2026-12-15 it also carries working positions the
owner adopted from legal research that is not a lawyer's opinion (D-146, D-147; source
`docs/legal/legal-answers-2026-12-15.md`); no lawyer has reviewed them, and each is marked "counsel to refine".
Legal bases and the full list of statutory rights are still **[counsel]**; business facts not in the repository are
**[owner]**.
Nothing here is served by the app. Once approved, the text is published with `legal:publish`
(`docs/runbooks/legal-publish.md`) and is covered by the same version as the Terms (D-161; one document set). No Arabic version until the English text
is approved (M16 O2).

The detailed facts live in `docs/privacy/` (the inventory, the subprocessors, storage and cookies). This draft points
at them instead of copying them, so a change there is a change here.

---

## 1. Who we are

- The controller (for the data in section 2): the owner, trading as Raseed Stock (Raseed Stock is the product, not a
  company; owner, 2026-12-15), until a private limited company is incorporated (planned before or soon after the first
  paying customer, D-147). No registered business, address or registration number yet.
- ODPC registration: not required today, as Raseed is below the reg 13 thresholds and subscriptions through Paystack
  are very probably not "financial services" (`docs/privacy/dpia-screening.md`; D-147). Voluntary registration is
  planned once the company exists. Draft from the legal research; **[counsel]** to confirm.
- Contact for privacy questions: `info@raseedstock.com` (`docs/runbooks/privacy-requests.md`, "Intake"). Security
  reports: `security@raseedstock.com` (`apps/web/public/.well-known/security.txt`).

## 2. Whose data, and in which role

- **Raseed decides (controller)** for: the companies that sign up and their billing; the signup owner's account;
  security records (sign-in IPs and devices, audit trails); Raseed's own logs and error reports.
- **Raseed processes on the customer's behalf (processor)** for: the customer's staff accounts and everything the
  customer enters (stock movements, transfers, equipment custody, imports, free-text names of supervisors, suppliers
  and equipment holders). For that data the customer's own privacy notice applies, and the DPA
  (`docs/legal/drafts/dpa.en.md`) governs Raseed's part.
- **Sign-in identity has both roles** (D-147; draft from `docs/legal/legal-answers-2026-12-15.md`, answer 3; counsel to
  refine). Raseed is processor for the account as it exists inside a customer (name, email or phone, role,
  permissions). Raseed is controller for the credentials and security data it uses for its own purposes: password
  hashes, devices and sessions, failed-sign-in and abuse detection, and security logs. A login that can reach several
  companies sits above any one customer, and Raseed is its controller.
- Staff email addresses are not used for product marketing without consent (Data Protection Act s37).
- Source: `docs/privacy/data-inventory.md`, "Roles". **[counsel]** confirms the split.

### Account and security data (Raseed as controller)

The data in the sign-in bullet above (credentials, devices and sessions, abuse and security logs) is used to keep
accounts secure and to detect abuse. For this data the rights deadlines in section 10 are Raseed's own, and Raseed
notifies the ODPC itself of a breach (`docs/runbooks/data-breach.md`). Retention of this data: see section 7.

## 3. What we collect

- **At signup:** company name, the person's name, an email address (required, D-094), an optional phone number, a
  password (stored only as an argon2id hash) and a language (`signupSchema`, `packages/shared/src/schemas/auth.ts`).
- **When signing in:** the time, the IP address, a coarse device label ("Browser · OS") and a device id (D-109).
- **Two-step sign-in, if turned on:** an encrypted authenticator secret and hashed recovery codes (D-110).
- **When using the app:** what the customer's users record, and an audit trail of who did what (D-009, D-109).
- **When you accept the Terms** (at signup, or by continuing to use the service after a change takes effect): the
  version, the time and the IP address (`terms_acceptances`; M17c, D-161). Kept as the record of acceptance; the IP is
  cleared if the user is de-identified.
- **Terms change notices:** for each email telling a manager of a new Terms version, the version, the language, the
  send result and the delivery status the email provider reports (`terms_email_sends`; the address is not stored
  there); and when a manager saw or dismissed the in-app notice (`terms_banner_states`).
- **Billing:** invoices and payments. The payer's email and, for M-Pesa, the phone number are sent to Paystack and not
  stored by Raseed (`apps/api/src/billing/providers/paystack.provider.ts`).
- **Logs and error reports:** request logs (route, status, time, the browser's user-agent, company and user ids;
  Ruling M16-i) and error reports with user and company ids and no IP, cookie or form content (D-079).
- **On the device:** see section 8.
- Full list, field by field: `docs/privacy/data-inventory.md`.

## 4. Why we use it

From the inventory's "Purpose" column and its minimisation notes (`docs/privacy/data-inventory.md`):
- to provide the service and the customer's accounts;
- to keep accounts secure (sign-in records, lockouts, the device binding, two-step sign-in) (D-109, D-110);
- to bill the customer and keep billing records (D-050);
- to prevent repeated free trials from one mailbox (D-095);
- to find and fix faults (logs and error reports, D-079);
- to send service emails: verification, password reset, lockout, billing notices (`apps/api/src/email/templates.ts`).

No marketing emails, profiling, automated decisions, analytics or advertising (`docs/privacy/storage-and-cookies.md`).
**[owner]**: confirm no marketing use is planned.

Legal bases for each purpose: **[counsel]**.

## 5. Who receives it

The subprocessors in `docs/privacy/subprocessors.md`: Railway (hosting), Cloudflare R2 (encrypted backups), Sentry
(error reports), Resend (email), Paystack (payments), Better Stack (uptime monitoring, and a copy of the service's
technical logs: user and company ids, the pages requested and the browser's user-agent, never names, contact details or
what a customer enters), ImprovMX and
Gmail (inbound email), WhatsApp (support). **[counsel]**: whether the policy lists them by name or by category.

Law-enforcement or other third-party requests: **[counsel]** (the privacy-requests runbook sends them to the owner and
counsel).

## 6. Where it is processed (cross-border)

- Hosting in Amsterdam (Railway), though Railway's DPA states primary processing is in the United States; backups in
  an EU-jurisdiction bucket (Cloudflare R2); error reports stored in Frankfurt (Sentry); email sent from `eu-west-1`
  but stored in the United States (Resend); payments stored in Ireland (Paystack); uptime monitoring processed in the
  United States and other locations, and technical logs in the region chosen for them (Better Stack, **[owner]**); inbound mail handled in France (ImprovMX). Gmail's location is
  not stated by Google (**[owner]**). The providers state transfers under the SCCs, the EU-US DPF or, for Paystack,
  Binding Corporate Rules. Source: `docs/privacy/subprocessors.md`.
- The data is therefore processed outside Kenya. Railway is counted as a transfer to the United States (D-147). Facts
  available: backups encrypted before upload (D-082), TLS to Railway's edge, scrubbing of logs and error reports
  (D-079).
- What the policy says (draft from `docs/legal/legal-answers-2026-12-15.md`, answer 4; counsel to refine): that data
  goes abroad, to which countries and providers (the list above), the safeguard for each (the provider's own SCCs, the
  EU-US DPF or Paystack's Binding Corporate Rules, which are evidence of safeguards, not compliance by themselves,
  because Kenya publishes no adequacy list), and how a person gets a copy of the safeguards (by asking
  `info@raseedstock.com`).
- Written: a short transfer impact assessment per provider (`docs/privacy/transfer-impact-assessments.md`, D-147).
  Its check against the ODPC's Kenyan Standard Clauses is **[counsel]** for each provider. **[counsel]**: the Kenyan clauses have no processor-to-processor
  set, which is Raseed's position with its subprocessors; and whether "proof to the Data Commissioner" (s48) means
  lodging proof before transferring (checklist 15 line 30).

## 7. How long we keep it

As decided by the owner (M16 O1) and built (`docs/runbooks/tenant-deletion.md`):
- while the company is a customer, its data is kept;
- a cancelled company is deleted 12 months after the later of the cancellation and the end of its paid period;
- a company that paid and then stayed read-only is deleted 12 months after 90 days of read-only;
- a trial that never paid is deleted 6 months after the trial ended;
- the company is offered its data export before deletion; deletion is done by Raseed's operator, not automatically;
- before deleting a company, Raseed gives notice with a link to the data export (draft from the legal research;
  counsel to refine; the notice flow is not built, so today the operator sends it by hand);
- deleted data remains in encrypted backups for up to about 13 months (`daily/` 35 days, `monthly/` 400 days;
  `docs/runbooks/monitoring.md`); deletion is complete when the backups expire, and a restore re-applies the deletion;
- the reason for 12 months (draft; counsel to refine): reactivation, disputes, and the customer's access to its own
  stock history; customers may ask for earlier deletion (a written request is met within 30 days, `dpa.en.md`);
- Raseed's own billing records for the company (invoices, payments, credit notes, Paystack references) are kept 7
  years after the reporting period, apart from app data, and an early deletion request never removes them (D-147,
  Ruling M16-r; the statutory minimum is 5 years, Tax Procedures Act s23(1)(c)). **[counsel]**: the minimum under the
  Companies Act once a company exists;
- the platform operators' audit trail is kept without a time limit (Ruling M16-r); it holds no customer staff's
  personal data, but does keep the company id;
- logs and error reports: Railway logs 7 days (Hobby plan), Sentry events 30 days (Developer plan, the free
  plan), Resend email data 30 days, ImprovMX delivery logs 7 days (`docs/privacy/data-inventory.md`,
  "Outside the database", with sources).

Full table: `docs/privacy/data-inventory.md`, "Retention in one place".

## 8. Cookies and storage on the device

One strictly necessary cookie (the sign-in refresh token), and local storage for the language, the device id, the
offline copy and a few dismissed reminders. No third-party or tracking cookies, so no consent banner. Details and
lifetimes: `docs/privacy/storage-and-cookies.md`.

## 9. Security

A summary of the measures in `docs/legal/drafts/dpa.en.md` Annex 3: tenant isolation in the database, hashed
passwords, optional two-step sign-in, encrypted backups, scrubbed logs, EU-located error reports.

## 10. Your rights and how to use them

- What the product supports today (`docs/runbooks/privacy-requests.md`):
  - a copy of one person's data (`privacy:user-export`);
  - correction: managers correct name, role, project, language, email and phone in Users (Ruling M16-h);
  - erasure by de-identification: the name is replaced by "Former user #n", the email, phone and sign-in details are
    cleared and the account is closed; records and audit entries keep an id (M16 O4). The records stay personal data
    and the customer, as controller, decides (D-147). The notes and reasons the person wrote are cleared or replaced
    by `[removed: de-identified]`; text an import wrote stays with the company's spreadsheet (D-155).
    Earlier audit entries keep the values they recorded (**[counsel]**: legal-obligation or legitimate-interest
    grounds).
- A customer's staff ask their employer (the customer's managers) first; Raseed assists the customer (M16 O4).
- For Raseed's own controller data (billing, support, sign-in credentials and security data), Raseed's deadlines are 7
  days for access, 14 days for rectification and 14 days for erasure (D-147; draft from the legal research, answer 10;
  counsel to refine). For the customer's data, the customer answers, and Raseed forwards any request it receives to the
  customer within 2 working days and does not answer it unless the customer says so.
- The full list of rights and how to complain to the ODPC: **[counsel]**. Facts for counsel: the Data Protection (General) Regulations 2021
  provide for access within 7 days of the request and free of charge (reg 9(4), 9(6)), rectification within 14 days
  (reg 10(4)) and notice of a refusal within 7 days (reg 10(5)); the ODPC's breach page is
  https://www.odpc.go.ke/report-a-data-breach/.

## 11. Children

Raseed is a business tool for construction companies; nothing is designed for children. **[counsel]**: whether to say
so.

## 12. Changes to this policy

Each version is recorded at signup (Ruling M16-g); there is no re-acceptance flow yet (`packages/shared/src/legal.ts`).
**[counsel]**: how changes are notified.

## 13. Language

English governs is the draft's position (Ruling M16-q); **[counsel]** confirms. An Arabic translation, when made, gets
a native review (D-029).
