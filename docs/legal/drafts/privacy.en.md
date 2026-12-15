# DRAFT for counsel — not legal advice — not published

# Raseed Privacy Policy: facts sheet and skeleton (English)

**What this is.** A skeleton for the owner's lawyer, written in M16 (2026-12-15, Task 8; owner ruling M16 O2). It
holds the facts a Privacy Policy needs, each with its source, and no legal wording. Legal bases, statutory rights,
response deadlines and transfer mechanisms are **[counsel]**; business facts not in the repository are **[owner]**.
Nothing here is served by the app. Once approved, the text is served at `/legal/privacy/<version>` and the version goes
into `LEGAL_VERSIONS.privacy` (`packages/shared/src/legal.ts`; Ruling M16-g). No Arabic version until the English text
is approved (M16 O2).

The detailed facts live in `docs/privacy/` (the inventory, the subprocessors, storage and cookies). This draft points
at them instead of copying them, so a change there is a change here.

---

## 1. Who we are

- The controller: the owner as an individual, trading under the product name Raseed Stock (Raseed Stock is the product, not a
  company; owner, 2026-12-15). No registered business, address or registration number yet. ODPC registration: none; exempt below the reg 13 thresholds
  (`docs/privacy/dpia-screening.md`), **[counsel]** on the "financial services" point.
- Contact for privacy questions: `info@raseedstock.com` (`docs/runbooks/privacy-requests.md`, "Intake"). Security
  reports: `security@raseedstock.com` (`apps/web/public/.well-known/security.txt`).

## 2. Whose data, and in which role

- **Raseed decides (controller)** for: the companies that sign up and their billing; the signup owner's account;
  security records (sign-in IPs and devices, audit trails); Raseed's own logs and error reports.
- **Raseed processes on the customer's behalf (processor)** for: the customer's staff accounts and everything the
  customer enters (stock movements, transfers, equipment custody, imports, free-text names of supervisors, suppliers
  and equipment holders). For that data the customer's own privacy notice applies, and the DPA
  (`docs/legal/drafts/dpa.en.md`) governs Raseed's part.
- Source: `docs/privacy/data-inventory.md`, "Roles". **[counsel]** confirms the split, including the grey zone of a
  staff member's sign-in identity.

## 3. What we collect

- **At signup:** company name, the person's name, an email address (required, D-094), an optional phone number, a
  password (stored only as an argon2id hash) and a language (`signupSchema`, `packages/shared/src/schemas/auth.ts`).
- **When signing in:** the time, the IP address, a coarse device label ("Browser · OS") and a device id (D-109).
- **Two-step sign-in, if turned on:** an encrypted authenticator secret and hashed recovery codes (D-110).
- **When using the app:** what the customer's users record, and an audit trail of who did what (D-009, D-109).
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
(error reports), Resend (email), Paystack (payments), Better Stack (uptime; no customer personal data), ImprovMX and
Gmail (inbound email), WhatsApp (support). **[counsel]**: whether the policy lists them by name or by category.

Law-enforcement or other third-party requests: **[counsel]** (the privacy-requests runbook sends them to the owner and
counsel).

## 6. Where it is processed (cross-border)

- Hosting in Amsterdam (Railway), though Railway's DPA states primary processing is in the United States; backups in
  an EU-jurisdiction bucket (Cloudflare R2); error reports stored in Frankfurt (Sentry); email sent from `eu-west-1`
  but stored in the United States (Resend); payments stored in Ireland (Paystack); uptime monitoring processed in the
  United States and other locations (Better Stack); inbound mail handled in France (ImprovMX). Gmail's location is
  not stated by Google (**[owner]**). The providers state transfers under the SCCs, the EU-US DPF or, for Paystack,
  Binding Corporate Rules. Source: `docs/privacy/subprocessors.md`.
- The data is therefore processed outside Kenya. The transfer basis and safeguards to state: **[counsel]** (checklist
  15 line 30). Facts available: backups encrypted before upload (D-082), TLS to Railway's edge, scrubbing of logs and
  error reports (D-079).

## 7. How long we keep it

As decided by the owner (M16 O1) and built (`docs/runbooks/tenant-deletion.md`):
- while the company is a customer, its data is kept;
- a cancelled company is deleted 12 months after the later of the cancellation and the end of its paid period;
- a company that paid and then stayed read-only is deleted 12 months after 90 days of read-only;
- a trial that never paid is deleted 6 months after the trial ended;
- the company is offered its data export before deletion; deletion is done by Raseed's operator, not automatically;
- deleted data remains in encrypted backups for up to about 13 months (`daily/` 35 days, `monthly/` 400 days;
  `docs/runbooks/monitoring.md`), and a restore re-applies the deletion;
- Raseed's own billing records for the company: **[counsel]** (Ruling M16-c);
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
  - erasure by anonymisation: the name is replaced by "Former user #n", the email, phone and sign-in details are
    cleared and the account is closed; records and audit entries keep an id (M16 O4). Earlier audit entries keep the
    values they recorded (**[counsel]**: legal-obligation or legitimate-interest grounds).
- A customer's staff ask their employer (the customer's managers) first; Raseed assists the customer (M16 O4).
- The list of rights, how to complain to the ODPC, and the response deadlines: **[counsel]**. (The runbook's internal
  working target is not a commitment to state here.) Facts for counsel: the Data Protection (General) Regulations 2021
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
