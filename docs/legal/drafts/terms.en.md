# DRAFT for counsel — not legal advice — not published

# Raseed Terms of Service: facts sheet and skeleton (English)

**What this is.** A skeleton for the owner's lawyer, written in M16 (2026-12-15, Task 8; owner ruling M16 O2). Each
section holds only facts about how Raseed works as built, each with its source in the repository, so counsel's time
goes on the law rather than on finding out how the product behaves. Until 2026-12-15 it contained no legal
wording. Since then (D-147) the clauses marked "draft from `docs/legal/legal-answers-2026-12-15.md`; counsel to refine"
are the owner's adopted working position, taken from legal research that is not a lawyer's opinion: no lawyer has
reviewed them. Where a clause still has no draft, the section says **[counsel]**. Where a business fact is the owner's to give, it says **[owner]**.

**Not published.** Nothing here is served by the app. After counsel approves a text, it moves to a versioned file served
at `/legal/terms/<version>`, and that version string goes into `LEGAL_VERSIONS.terms` in
`packages/shared/src/legal.ts`, which switches on the signup checkbox (Ruling M16-g). No Arabic version is drafted
until the English text is approved (M16 O2).

Sources: `D-NNN` is an entry in `docs/DECISIONS.md`; "M16 O-n" and "Ruling M16-x" are in the header of
`docs/superpowers/plans/2026-12-15-m16-checklists-15-18.md`.

---

## 1. Who the parties are

- The provider: the owner, trading as Raseed Stock (Raseed Stock is the product, not a company; owner, 2026-12-15). No
  registered business, address or registration number yet. The owner plans to incorporate a private limited company
  before or soon after the first paying customer (D-147); until then the owner contracts personally. An unregistered
  trader carries the liability personally. Whether to register the business name under the Registration of Business
  Names Act, and the tax position of the move to a company, are for counsel and an accountant. **[counsel]**.
- Assignment (draft from `docs/legal/legal-answers-2026-12-15.md`; counsel to refine): "We may transfer this agreement
  to a company we control on written notice; your rights are not reduced."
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
- A flow to ask existing customers to accept a new version is built and switched off while `LEGAL_VERSIONS` is `null`
  (D-151, D-152). When a version is published with a notice date and an effective date, every active manager gets an
  email and an in-app banner from the notice date; a manager accepts with an authority tick and their typed capacity
  ("Director"), recorded on their account and in the audit log. For a material change, after the effective date (for
  the company, the start of its next paid period on or after that date, either interval; M17b O3) managers see a blocking accept-or-cancel dialog (not while a cancellation
  is scheduled); other users keep working. A minor change needs no action: managers see the same notice and may accept it, and continued use after the
  effective date counts as acceptance. The owner marks each version material or not.
- Changes to the terms (draft from `docs/legal/legal-answers-2026-12-15.md`; counsel to refine): material changes need
  at least 30 days' notice by email and in the app, with click-through acceptance by an account admin, who confirms
  authority to accept for the company; Raseed records who accepted and in what capacity. A customer that objects can
  cancel (M17b O1): on a monthly plan the subscription ends at the end of the month paid for, with no refund; on an
  annual plan the whole months not yet started are refunded (a month counts as used once it has started: used for one
  and a half months, ten months come back), and access ends at the end of the last started month. Minor changes:
  notice plus continued use. A subscription runs on the terms it was paid under: a material change applies from the
  company's next paid period (M17b O3). The Privacy Policy is a notice: changes are notified, not accepted.

## 3. The service

- A web app (installable on a phone) for recording construction stock and equipment: items, movements in and out,
  transfers between projects, equipment custody, imports from Excel, reports.
- It works offline on a phone and syncs when the connection returns (D-046).
- Plans differ by the number of projects and the seats per project; more seats and projects can be bought (D-050,
  D-051). The plans and prices are those on the pricing page at the time **[owner]**.
- Availability (draft from `docs/legal/legal-answers-2026-12-15.md`; counsel to refine): "We aim for 99.5% monthly
  availability, excluding scheduled maintenance announced at least 24 hours ahead and events beyond our reasonable
  control. This is a target, not a commitment, and no service credits apply." The text should mention offline mode.
  99.5% is an internal target (`docs/SLO.md`; D-146 item 6), not a promise.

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
- Taxes and VAT (draft from `docs/legal/legal-answers-2026-12-15.md`; counsel to refine): "Prices are exclusive of VAT
  and other applicable taxes. We are not currently registered for VAT. If we become registered, VAT at the applicable
  rate will be added to invoices from the date of registration, and we will give you notice." Withholding: "If you are
  required by law to withhold tax, you will provide the withholding certificate." The VAT registration threshold is
  KES 5 million of taxable supplies in 12 months. The product states "Prices exclude VAT. Raseed Stock is not registered
  for VAT." under the pricing, on Billing, on the invoice PDF and in the receipt email (D-148).

## 6. Renewal, grace and read-only

- If a renewal is not paid by the end of the period, the company has 5 days of grace, during which it works
  normally; then it becomes read-only (`GRACE_DAYS`; D-048).
- Read-only: the company's users can sign in and view their data, but cannot change it or export reports, item cards
  or import templates until a payment is made (D-049). A manager may ask once for a full export of the company's data
  without cancelling (D-149, D-146 item 3). Paying makes it writable again (D-048).

## 7. Price changes

- A price rise reaches an existing customer only after a notice email, and applies from the later of its effective
  date and 30 days after the notice was sent (D-117; the notices: D-125).
- A paid period keeps the price it was paid at until it ends: an annual subscriber keeps its price to the end of
  its year, and a renewal is priced at the start of the new period (D-117, "Which date prices a charge").
- A quote shown to the customer is honoured for 7 days (D-117, `QUOTE_HONOUR_MS`).

## 8. Changing plan and cancelling

- A move to a smaller plan takes effect at once, with no refund for the rest of the period, and only if the company's
  active projects and users fit the smaller plan (D-051, Ruling M6-d).
- Cancellation is by a MANAGEMENT user. For a paid period it takes effect at the end of that period, with full access
  until then, and can be undone until then; after it the company becomes read-only. A trial, or a company already in
  grace or read-only, is cancelled at once. The rest of a paid period is not refunded, except as the next point says
  (D-148, amending D-051's Ruling M6-e; M17b O1).
- Refunds (draft from `docs/legal/legal-answers-2026-12-15.md` and the owner's answer M17b O1; counsel to refine):
  cancellation takes effect at the end of the paid period, with access until then; no refund of unused time, except:
  - in a dispute: the customer forgot to cancel before a renewal, chose the wrong plan, or the app did not work as
    promised (each handled case by case, `docs/runbooks/refunds.md`);
  - when the customer rejects a change to the terms on an annual plan: the whole months not yet started are refunded
    (a monthly plan just ends at the end of the month paid for, with no refund);
  - pro-rata where Raseed ends the service for convenience, materially breaches the terms, or the law requires it.

  The setup fee is non-refundable once setup is done. Refunds are paid back through the payment provider by Raseed's
  operator. The product shows the rule at checkout, above Pay: "Payments are not refunded for unused time, except in a
  dispute (you forgot to cancel before a renewal, chose the wrong plan, or the app did not work as promised) or when you
  reject a change to our terms on an annual plan. The setup fee is not refundable once setup is done." (D-148, M17b O1).
  The research says no
  refund of unused time is probably enforceable against businesses if shown clearly before payment and accepted, but
  not completely safe (the Competition Act's "consumer" may include a company buying software for its own use; the
  Consumer Protection Act ss31 to 33 on internet agreements may reach companies). A 14-day refund window on annual
  plans was declined by the owner for now (O1, 2026-12-16). **[counsel]**: the consumer-law exposure.
- After cancelling, or while read-only, the company may ask once for a full export of its data (an Excel workbook),
  which Raseed's operator serves (D-051, D-053, D-149). One export per lapse: if it pays again and lapses or cancels
  again, it gets one more; a company that took its export while read-only and then cancels has used it.

## 9. Data after the service ends

As decided by the owner (M16 O1; `docs/runbooks/tenant-deletion.md`). Deletion is done by Raseed's operator, never
automatically, and the export is offered first:
- a cancelled company: deleted 12 months after the later of the cancellation and the end of the period it had paid;
- a company that paid and then stayed read-only: deleted 12 months after it has been read-only for 90 days;
- a trial that never paid: deleted 6 months after the trial ended.

Copies in encrypted backups age out within 400 days of a deletion (`docs/privacy/data-inventory.md`, "Retention in one
place"). Raseed's own billing records for the company are saved before deletion and kept for 7 years, apart from app data
(D-147; Ruling M16-r). A customer's early deletion request never removes billing records. Exact minimum period for a
company once incorporated (Companies Act): **[counsel]**.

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

No suspension or termination-for-misuse feature exists in the product today, beyond managers deactivating their own
users. Acceptable-use rules: no draft. **[counsel]**.

Suspension (draft from `docs/legal/legal-answers-2026-12-15.md`; counsel to refine): "We may suspend access immediately
where needed to protect the Service, other customers or the law. Otherwise we will give 7 days' written notice to cure
non-payment or misuse. During suspension we will keep your data and, on request, provide an export."

## 13. Liability, warranties, indemnities, force majeure

The service runs on third-party infrastructure listed in `docs/privacy/subprocessors.md`. Drafts from
`docs/legal/legal-answers-2026-12-15.md`; counsel to refine:

- Warranties: "We will provide the Service with reasonable skill and care. Otherwise the Service is provided as is.
  Stock valuations and reports are tools, not accounting, tax or professional advice, and you remain responsible for
  your records and filings."
- Liability: "Our total liability in any 12 months is limited to the fees you paid in the 12 months before the claim."
  "Neither party is liable for indirect or consequential loss, loss of profit, or loss of data that could have been
  restored from our backups or your exports." Carve-outs: fraud; death or personal injury caused by negligence; the
  customer's payment obligations. Nothing removes what is owed to individuals under the Data Protection Act (s65
  compensation). **[counsel]**: whether to add a separate higher cap for data protection breaches.
- Indemnities and force majeure: no draft. **[counsel]**.

## 14. Governing law, disputes and language

- Governing law: Kenya (checklist 15 line 12, `docs/raseed-checklists/15-privacy-legal-and-compliance.md`; confirmed
  in the owner's answers, D-147).
- Disputes (draft from `docs/legal/legal-answers-2026-12-15.md`; counsel to refine): 30 days of negotiation, then the
  courts of Kenya at Nairobi; small claims may go to the Small Claims Court. Arbitration is possible but costly.
  **[counsel]**: whether a Kenyan judgment can be enforced against a customer outside Kenya.
- Governing language: English governs (Ruling M16-q). The sentence for an Arabic version (draft from the same answers;
  counsel to refine): "If the English and Arabic versions conflict, the English version prevails." D-029 covers the
  native review of the Arabic.

## 15. Contact

`info@raseedstock.com` (`docs/AGENT-HANDOVER.md` §1 "Email"). Postal address: **[owner]**.
