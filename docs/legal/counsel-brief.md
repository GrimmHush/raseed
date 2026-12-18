# Raseed Stock: brief for a lawyer (Kenya, data protection and SaaS terms)

Answered 2026-12-15 (legal research adopted by the owner, not a lawyer's opinion): docs/legal/legal-answers-2026-12-15.md; decisions D-146, D-147.

Prepared 2026-12-15. A one-off review before the first paying customer. Nothing here is published yet.

## 1. Who we are

- **Raseed Stock** is a web app (software as a service) for construction companies in Kenya: stock, receipts,
  issues, transfers between sites, stock valuation and reports. It works in English and Arabic and works offline on
  site.
- It is run by its owner as an individual, with one other person (Mr Eid) as backup. There is no registered
  business, no revenue yet, and no customers yet.
- Customers pay a monthly or yearly subscription through Paystack (cards and M-Pesa). A one-off setup fee may be
  charged.

## 2. What we ask you to review

Three drafts. They state facts about how the product works and leave every legal clause to you:

1. Terms of Service: `docs/legal/drafts/terms.en.md`
2. Privacy Policy: `docs/legal/drafts/privacy.en.md`
3. Data Processing Agreement (with each customer company): `docs/legal/drafts/dpa.en.md`

The facts behind them are in `docs/privacy/` (data inventory, subprocessors, storage and cookies, impact
screening) and `docs/runbooks/data-breach.md` and `docs/runbooks/privacy-requests.md`. Every point we need you to
decide is marked **[counsel]** in those files.

## 3. The questions

**Business form and registration**
1. Should we register a company (for example a limited company) before taking paying customers, and who should be
   the contracting party until then?
2. ODPC registration: we are below the reg 13(2) thresholds (under KES 5,000,000 turnover and under 10 people).
   Does taking subscription payments through Paystack count as "provision of financial services" under the Third
   Schedule, which would require registration anyway?

**Roles**
3. Is our split right: the customer company is the controller of its staff's and suppliers' data in the app, and we
   are its processor; we are the controller for our own billing, sign-in security and support? Where does a staff
   member's sign-in identity (email or phone, password, devices) fall?

**Transfers outside Kenya**
4. Every provider processes outside Kenya: Railway (servers in Amsterdam, but its DPA says primary processing in the
   US), Resend email (stored in the US), Sentry error reports (Germany), Paystack (Ireland), Better Stack (US; since M20 also a copy of
   the technical logs, with user and company ids and user-agents, in a region the owner chooses),
   ImprovMX (France), Gmail and WhatsApp (US). They rely on standard contractual clauses, the EU-US Data Privacy
   Framework or binding corporate rules. Is that enough under the Act's transfer rules, and what must the Privacy
   Policy say?
5. Our inbound email (info@, security@) lands in a personal Gmail account, which has no data processing agreement.
   Must we move it to a business account (for example Google Workspace)?

**Retention and deletion**
6. Our rule: a company that cancelled or stopped paying is deleted 12 months after its paid period ends (export
   offered first); a trial that never paid is deleted 6 months after the trial ends. Is this acceptable?
7. Before deleting a company, must we keep our own billing records (invoices, payments) for tax or accounting, and
   for how long? (Company deletion is on hold until you answer this.)
8. May a customer ask us to delete earlier, and must we then also delete billing records?

**People's rights**
9. Erasure: we de-identify a person (name replaced, email and phone removed) but keep the stock records they made under
   their id, because the customer's stock history must stay accurate. Is that acceptable?
10. Access requests: the General Regulations 2021 give 7 days (reg 9(4)) and 14 days for corrections (reg 10(4)).
    Do these apply to us as a processor, or only to the customer? What do we owe the customer as its processor?

**Breaches**
11. The 72-hour notice to the ODPC (s43): what counts as "qualifying", what must the notice contain (reg 38), and
    what deadline do we owe a customer when the breach is in our systems?

**The terms**
12. Refunds: unused paid time is not refunded on cancellation today. Is that enforceable, and what must we say?
13. Changes to the terms: how must they be notified and accepted? Today (M17c): a clickwrap tick at signup, then a
    material change takes effect 30 days after it is published, every manager is emailed and shown a banner, and
    continued use after the effective date is acceptance, with no accept or reject step. We record which version each
    user accepted, when, how and from which IP. Is that enough for a business customer, and for an annual customer
    who objects (we refund the unused whole months if they cancel before the effective date)?
14. Governing law Kenya and English as the governing language, with an Arabic translation for convenience: confirm.
15. Liability, warranties, availability (we aim for 99.5% a month but promise nothing yet), suspension for misuse:
    please write these clauses.
16. Taxes: we have no tax registration yet and the drafts say nothing about VAT. What should they say?

## 4. What we are not asking

Tax registration itself, employment matters, and trademarks are out of scope for this review.
