# Answers to the counsel brief (2026-12-15)

**Source.** Supplied by the owner on 2026-12-15 in answer to `docs/legal/counsel-brief.md`. No lawyer is retained:
this is legal research, not a lawyer's opinion. The owner adopted it as Raseed's working position (D-147). Points it
flags for counsel stay marked **[counsel]** in the drafts. Facts it cites that the repository has not checked against
the source are marked *(unverified)* below; check them before relying on them in a published text.

## Business form and registration

**1. Register a company before paying customers? Who contracts until then?**
Yes: incorporate a private limited company before the first paying customer, or as soon after as possible. Until then
the owner contracts personally as "[full name] trading as Raseed Stock". Reasons: a sole trader is personally liable
without limit (contract claims, DPA fines and compensation); a private company may have one member and one director
(Companies Act 2015); corporate customers expect a registered entity with its own KRA PIN and ODPC registration; trading
under a name other than the owner's own needs registration under the Registration of Business Names Act. Put an
assignment clause in the Terms now: "We may transfer this agreement to a company we control on written notice; your
rights are not reduced." If Mr Eid is more than a contractor, record his role and a confidentiality obligation, since
he has access to customer data. Counsel and an accountant confirm the tax position of the move to a company (income in
the transition, any transfer of the software IP).

**2. Is taking subscriptions through Paystack "provision of financial services" (Third Schedule)?**
Very probably not: paying for your own subscription through a licensed provider is using a financial service, not
providing one. The Third Schedule names purposes of processing; Raseed's purpose is stock management. Exempt entities
are still bound by Parts IV and VI of the Act (principles, security, breach notification, transfers). The answer
changes if Raseed holds customer money, offers credit or instalments, or lets customers pay suppliers through the app,
or reaches KES 5 million turnover or 10 staff. Recommendation: register voluntarily anyway (micro and small entities:
KES 4,000 once, KES 2,000 every two years to renew *(unverified)*), as the company once it exists, not the owner
personally.

## Roles

**3. Controller and processor split; where sign-in identity falls.**
The split is right. Sign-in identity is a dual role: processor for the customer for the account as it exists in that
customer (name, email or phone, role, permissions); controller for the credentials and security data used for Raseed's
own purposes (password hashes, devices and sessions, failed-login and abuse detection, security logs). A login that can
reach several companies sits above any one customer, and Raseed is its controller. Consequences: the Privacy Policy
needs a section on account and security data with Raseed as controller; the DPA covers the rest; staff emails are not
used for product marketing without consent (s37).

## Transfers outside Kenya

**4. Are SCCs, the DPF or BCRs enough? What must the Privacy Policy say?**
They help but are not enough alone. Section 48 allows a transfer only with proof to the Data Commissioner of
appropriate safeguards, or where necessary for a listed purpose such as performing a contract. On 8 September 2026 the
ODPC published Kenyan Standard Clauses (controller-to-controller and controller-to-processor sets) and requires a
transfer impact assessment (purpose, categories of data and people, the recipient country's laws including government
access, extra measures); cloud processing abroad and remote access from abroad count as transfers *(unverified)*. Kenya
publishes no adequacy list, so the DPF, EU SCCs and BCRs are evidence of safeguards, not compliance by themselves. The
High Court's Worldcoin ruling found collection and transfer abroad incompatible with s48 *(unverified)*.
To do: treat Railway as a US transfer; write a short transfer impact assessment per provider; check each provider's DPA
against the Kenyan clauses and record where it gives equivalent protection; list subprocessors and countries in the
customer DPA and get the customer's authorisation. The Privacy Policy says that data goes abroad, to which countries and
providers, the safeguard for each, and how to get a copy. **[counsel]:** the Kenyan clauses have no processor-to-
processor set, which is Raseed's position with its subprocessors; and whether "has given proof to the Data
Commissioner" means lodging proof before transferring.

**5. Inbound email in a personal Gmail account.**
Move it: Google Workspace or any business mail service with a DPA. Section 42 requires a written contract with every
processor; consumer Gmail has none. `security@` may receive breach reports, which makes it a high-risk channel.
WhatsApp has the same problem: use the WhatsApp Business Platform, or keep WhatsApp free of customer data. Never send
data exports over WhatsApp.

## Retention and deletion

**6. 12 months after the paid period; trials 6 months after the trial.**
Acceptable if written into the DPA and agreed by the customer; 12 months is at the long end, so give the reason
(reactivation, disputes, the customer's access to its own stock history). Consider letting customers choose a shorter
period. Add: the backup retention period and that deletion is complete when backups expire; a notice before deletion
with an export link; a written retention schedule (General Regulations reg 19).

**7. Billing records before deleting a company.**
Keep invoices, payments, credit notes and Paystack references at least 5 years from the end of the reporting period
(Tax Procedures Act s23(1)(c)); 7 years is the safer policy. Once incorporated, Companies Act s628 also applies
(**[counsel]**: the minimum period in s630(2)). Keep only what is needed (legal name, KRA PIN, address, amounts,
dates). Store billing data apart from app data, so app data can be deleted now and the billing ledger kept.

**8. Earlier deletion on request; billing records too?**
Yes to earlier deletion: the customer, as controller, can instruct deletion at any time. DPA wording: "deleted within
30 days of written request; backups expire within [X] days". No to billing records: they are Raseed's own records kept
under a legal obligation (s30(1)(b); General Regulations reg 12(4), **[counsel]** confirms the list). Data subject
rights belong to natural persons; a company cannot use them to make Raseed destroy tax records.

## People's rights

**9. Erasure by replacing the name and keeping stock records under the id.**
Acceptable in substance, but it is pseudonymisation, not anonymisation: a customer can usually tell who a user was, so
the records remain personal data. Keeping them is defensible (the customer's own record-keeping duties, an intact
ledger for audit); the decision is the customer's as controller. Fixes: call it "de-identification"; also clean
free-text notes, attachments (receipt photos with signatures), application logs and, as they rotate, backups; tell
customers to cover it in their own staff privacy notices.

**10. Do the 7-day and 14-day deadlines apply to Raseed as processor?**
In practice the deadline is the customer's, but regs 9(4) and 10(4) are addressed to "a data controller or data
processor", so design the process so the customer can always meet them. Erasure requests: a response within 14 days
(reg 12(3)). Owed to the customer: forward any request received within 2 working days and do not answer it unless the
customer says so; self-service tools (export, edit, de-identify); help with the rest within a set time. For Raseed's
own controller data (billing, security, support) the 7 and 14 days are Raseed's own deadlines. No ODPC decision found
settles whether a processor is directly liable for a missed deadline.

## Breaches

**11. The 72-hour notice.**
Qualifying: a real risk of harm to the people concerned (s43(1)), plus the categories reg 37 deems notifiable. The
customer, as controller, notifies the ODPC within 72 hours; Raseed tells the customer within 48 hours. A notice after 72
hours states the reasons for the delay. Reg 38 contents: a description of the breach; the categories and approximate
number of people and records; the likely consequences; the measures taken or proposed; a contact point; reasons for any
delay. Affected people are told in writing within a reasonable time (s43). For Raseed's own controller data, Raseed
notifies the ODPC directly. Contract wording: "without undue delay and in any event within 48 hours of becoming aware,
with updates as facts emerge"; do not promise 24 hours. **[counsel]:** the exact reg 37 categories (the official copy
is a poor scan).

## The terms

**12. No refund of unused time.**
Probably enforceable against businesses if shown clearly before payment and accepted, but not completely safe: the
Competition Act's "consumer" may include a company buying software for its own use (s56, unconscionable conduct), and
the Consumer Protection Act ss31 to 33 on internet agreements may reach companies. Say: cancellation takes effect at
the end of the paid period, with access until then; no refund of unused time except pro-rata where Raseed ends the
service for convenience, materially breaches the terms, or the law requires it; the setup fee is non-refundable once
setup is done. Show the rule at checkout, not only in the Terms. Consider a 14-day refund window on annual plans.

**13. Changing the terms.**
Material changes: at least 30 days' notice by email and in the app, with click-through acceptance by an account admin;
a customer that objects can cancel with a pro-rata refund. Minor changes: notice plus continued use. Annual plans:
adverse changes take effect at renewal. Record who accepted and in what capacity, and have the admin confirm authority
to accept for the company. The Privacy Policy is a notice: notify changes, do not require acceptance.

**14. Kenyan law; English governs.**
Confirmed, plus: "If the English and Arabic versions conflict, the English version prevails", and a dispute clause:
30 days of negotiation, then the courts of Kenya at Nairobi; small claims may go to the Small Claims Court. Arbitration
is possible but costly. **[counsel]:** enforceability of a Kenyan judgment for customers outside Kenya.

**15. Clauses (drafts for counsel to refine).**
- Warranties: "We will provide the Service with reasonable skill and care. Otherwise the Service is provided as is.
  Stock valuations and reports are tools, not accounting, tax or professional advice, and you remain responsible for
  your records and filings."
- Availability: "We aim for 99.5% monthly availability, excluding scheduled maintenance announced at least 24 hours
  ahead and events beyond our reasonable control. This is a target, not a commitment, and no service credits apply."
  Mention offline mode.
- Liability: "Our total liability in any 12 months is limited to the fees you paid in the 12 months before the
  claim." "Neither party is liable for indirect or consequential loss, loss of profit, or loss of data that could
  have been restored from our backups or your exports." Carve-outs: fraud; death or personal injury caused by
  negligence; the customer's payment obligations; and, if counsel agrees, a separate higher cap for data protection
  breaches. Nothing removes what is owed to individuals under the Act (s65 compensation).
- Suspension: "We may suspend access immediately where needed to protect the Service, other customers or the law.
  Otherwise we will give 7 days' written notice to cure non-payment or misuse. During suspension we will keep your
  data and, on request, provide an export."

**16. VAT.**
"Prices are exclusive of VAT and other applicable taxes. We are not currently registered for VAT. If we become
registered, VAT at the applicable rate will be added to invoices from the date of registration, and we will give you
notice." The VAT registration threshold is KES 5 million of taxable supplies in 12 months. Add: "If you are required
by law to withhold tax, you will provide the withholding certificate."
