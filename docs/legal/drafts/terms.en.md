# DRAFT for counsel — not legal advice — not published

# Raseed Terms of Service: facts sheet and skeleton (English)

**What this is.** A skeleton for the owner's lawyer, written in M16 (2026-12-15, Task 8; owner ruling M16 O2). Each
section holds only facts about how Raseed works as built, each with its source in the repository, so counsel's time
goes on the law rather than on finding out how the product behaves. It contains no legal wording: no liability
limits, warranties, indemnities, dispute clauses or statutory deadlines. Where such a clause belongs, the section
says **[counsel]**. Where a business fact is the owner's to give, it says **[owner]**.

**Not published.** Nothing here is served by the app. After counsel approves a text, it moves to a versioned file served
at `/legal/terms/<version>`, and that version string goes into `LEGAL_VERSIONS.terms` in
`packages/shared/src/legal.ts`, which switches on the signup checkbox (Ruling M16-g). No Arabic version is drafted
until the English text is approved (M16 O2).

Sources: `D-NNN` is an entry in `docs/DECISIONS.md`; "M16 O-n" and "Ruling M16-x" are in the header of
`docs/superpowers/plans/2026-12-15-m16-checklists-15-18.md`.

---

## 1. Who the parties are

- The provider: the owner as an individual, trading under the product name Raseed Stock (Raseed Stock is the product, not a
  company; owner, 2026-12-15). No registered business, address or registration number yet. **[counsel]**: whether to register a company before
  publishing terms (an unregistered trader carries the liability personally).
- The customer: the company that signs up (the tenant). One person signs it up and becomes its first MANAGEMENT user
  (the signup owner); they must give an email address (D-094).
- Users: the people the customer's managers add. They are covered by the customer's acceptance; they do not accept
  these terms themselves (Ruling M16-g). **[counsel]**: is that enough, or do users need their own notice or
  acceptance?

## 2. Acceptance and versions

- At signup the signup owner ticks an unticked box accepting the Terms and the Privacy Policy. Raseed records the
  version of each and the time, on the signup owner's account (`users.termsVersion`, `privacyVersion`,
  `termsAcceptedAt`) and in the company's audit log (`TERMS_ACCEPTED`) (Ruling M16-g; `apps/api/src/auth/auth.service.ts`).
  This is switched off until counsel-approved text is published (`LEGAL_VERSIONS` is `null`).
- Companies that signed up before the switch have no record. **[owner]**: how they are asked to accept.
- There is no flow yet to ask existing customers to accept a new version: a new version only changes what new signups
  record (`packages/shared/src/legal.ts`). **[counsel]**: how changes to the terms are notified and take effect.

## 3. The service

- A web app (installable on a phone) for recording construction stock and equipment: items, movements in and out,
  transfers between projects, equipment custody, imports from Excel, reports.
- It works offline on a phone and syncs when the connection returns (D-046).
- Plans differ by the number of projects and the seats per project; more seats and projects can be bought (D-050,
  D-051). The plans and prices are those on the pricing page at the time **[owner]**.
- Service levels or availability commitments: none stated here. **[owner]** and **[counsel]**.

## 4. Trial

- A new company gets a free trial of 7 days (`TRIAL_DAYS` in `packages/shared/src/subscription.ts`).
- Until the signup email address is verified, the trial is 3 days; verifying it extends the trial to 7 days from
  signup (`UNVERIFIED_TRIAL_DAYS`; D-090).
- One trial per mailbox: address variants count as one, and throwaway email domains are refused (D-095).
- When the trial ends without payment, the company becomes read-only at once, with no grace period (D-048).

## 5. Payment

- Prices and invoices are in Kenyan shillings (KES). Prices shown in US dollars are for display only; every invoice
  and charge is in KES (D-072).
- Monthly or annual billing (`BillingInterval` in `apps/api/prisma/schema.prisma`; D-050).
- Payment by M-Pesa or card through Paystack (`apps/api/src/billing/providers/paystack.provider.ts`), or by bank
  transfer recorded by Raseed's operator (D-053).
- An optional one-off setup fee may be charged, recorded by Raseed's operator (D-050, D-053). **[owner]**: whether the
  terms mention it.
- Taxes: no tax wording until the owner's tax registration questions are settled (Ruling M16-q). **[owner]**.

## 6. Renewal, grace and read-only

- If a renewal is not paid by the end of the period, the company has 5 days of grace, during which it works
  normally; then it becomes read-only (`GRACE_DAYS`; D-048).
- Read-only: the company's users can sign in and view their data, but cannot change it or export it (reports, item
  cards, import templates) until a payment is made (D-049). Paying makes it writable again (D-048).

## 7. Price changes

- A price rise reaches an existing customer only after a notice email, and applies from the later of its effective
  date and 30 days after the notice was sent (D-117; the notices: D-125).
- A paid period keeps the price it was paid at until it ends: an annual subscriber keeps its price to the end of
  its year, and a renewal is priced at the start of the new period (D-117, "Which date prices a charge").
- A quote shown to the customer is honoured for 7 days (D-117, `QUOTE_HONOUR_MS`).

## 8. Changing plan and cancelling

- A move to a smaller plan takes effect at once, with no refund for the rest of the period, and only if the company's
  active projects and users fit the smaller plan (D-051, Ruling M6-d).
- Cancellation is by a MANAGEMENT user, takes effect at once (the company becomes read-only), and the rest of a paid
  period is not refunded (D-051, Ruling M6-e). **[owner]** and **[counsel]**: the refund policy (owed since the M15
  close-out).
- After cancelling, the company may ask once for a full export of its data (an Excel workbook), which Raseed's
  operator serves (D-051, D-053). If it later pays again and cancels again, it gets one more export (D-053).

## 9. Data after the service ends

As decided by the owner (M16 O1; `docs/runbooks/tenant-deletion.md`). Deletion is done by Raseed's operator, never
automatically, and the export is offered first:
- a cancelled company: deleted 12 months after the later of the cancellation and the end of the period it had paid;
- a company that paid and then stayed read-only: deleted 12 months after it has been read-only for 90 days;
- a trial that never paid: deleted 6 months after the trial ended.

Copies in encrypted backups age out within 400 days of a deletion (`docs/privacy/data-inventory.md`, "Retention in one
place"). Raseed's own billing records for the company are saved before deletion; whether they must be kept is
**[counsel]** (Ruling M16-c).

## 10. Customer data and privacy

- The customer owns the data it enters; Raseed processes it on the customer's behalf (`docs/privacy/data-inventory.md`,
  "Roles"). The Data Processing Agreement (`docs/legal/drafts/dpa.en.md`) and the Privacy Policy
  (`docs/legal/drafts/privacy.en.md`) cover it. **[counsel]**: how the three documents refer to each other.
- Requests from the customer's staff about their personal data go to the customer's managers first; Raseed assists
  (M16 O4; `docs/runbooks/privacy-requests.md`).

## 11. Accounts and security

- Managers create users, reset their passwords (`POST /users/:id/reset-password`, `docs/THREAT-MODEL.md` §7) and
  deactivate them; they may correct another user's email or phone (Ruling M16-h). A session is bound to one device
  (`docs/THREAT-MODEL.md` §7).
- Optional two-step sign-in (TOTP) for every user (D-110).
- **[counsel]**: the customer's duties for its users' conduct and credentials.

## 12. Acceptable use

**[counsel]**. No suspension or termination-for-misuse feature exists in the product today, beyond managers
deactivating their own users.

## 13. Liability, warranties, indemnities, force majeure

**[counsel]**. No facts from the product bear on these, except: the service runs on third-party infrastructure listed
in `docs/privacy/subprocessors.md`.

## 14. Governing law, disputes and language

- Governing law: Kenya is the draft's position (checklist 15 line 12, `docs/raseed-checklists/15-privacy-legal-and-compliance.md`). **[counsel]** confirms and writes the clause and the
  dispute forum.
- Governing language: **English governs** is the draft's position (Ruling M16-q); an Arabic translation, when made,
  states that the English text prevails (D-029 for the native review). **[counsel]** confirms or reverses.

## 15. Contact

`info@raseedstock.com` (`docs/AGENT-HANDOVER.md` §1 "Email"). Postal address: **[owner]**.
