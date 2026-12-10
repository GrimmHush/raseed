# 13 Billing and Subscriptions

## State machine
- [ ] States TRIALING, ACTIVE, GRACE, READ_ONLY, CANCELLED implemented as an explicit state machine with allowed transitions only
- [ ] Every transition audited with reason and actor (system, payment, admin)
- [ ] Transitions driven by a scheduled job using server time; job idempotent and safe with multiple instances
- [ ] Simulated clock in tests covers every transition and edge (trial ends at midnight Nairobi time, renewal during grace, payment during READ_ONLY)
- [ ] Reminders: 2 days before trial end, at renewal, daily during grace, on entering READ_ONLY; in the user's language
- [ ] Data never deleted for non-payment

## Plans and prices
- [ ] Plans and prices stored in DB, not hardcoded
- [ ] Price changes apply to new periods only; existing subscribers notified in advance **[owner: notice period]**
- [ ] Annual = 10x monthly; displayed savings correct
- [ ] Extra seat add-on (2,000 KES/month) attached to a project, billed with the subscription, prorated when added mid-period
- [x] ENTERPRISE capped at 5 active projects (was unlimited), price unchanged at 30,000 KES/month; `plans.maxProjects` = 5 for ENTERPRISE *(added 2026-12-10, partner feedback)*
  - M8 evidence (`0f2b318`, D-067): migration `20261210090000_m8_plans_extra_projects` and `prisma/seed.ts`. Tests: `test/seed.e2e-spec.ts`, `prisma/seed.test.ts`.
- [ ] Extra project add-on on every plan (BASIC, PROFESSIONAL, ENTERPRISE; owner, 2026-12-10): 5,000 KES/month for each project above the plan limit, bought on the Billing page like extra seats, billed with the subscription and prorated mid-period; annual multiplier decided (12x like seats or 10x like plans) **[owner]** *(added 2026-12-10, partner feedback)*
  - M8 evidence (`1eb2e33`, `cb24d25`, `40e4041`, `c2a9124`, D-067, D-070): `POST`/`PUT /billing/extra-projects`, the `EXTRA_PROJECT` invoice prorated mid-period, extras in every renewal, and the Billing page card. Annual = 12× (D-068). Tests: `test/billing-extra-projects.e2e-spec.ts`, `Billing.test.tsx`, browser `m8-partner-feedback.spec.ts` (c). Left open for the owner's final yes on the annual multiplier (recorded as confirmed in the M8 ledger).
- [x] N/A: existing ENTERPRISE companies with more than 5 active projects (grandfathered or charged). The app is not live and no company is over its limit (owner, 2026-12-10) *(added 2026-12-10, partner feedback)*
  - Evidence: D-069, owner 2026-12-10. No data fix; an over-limit company keeps its projects and cannot add more (`entitlements.limits.e2e-spec.ts`).
- [x] USD price list (at about 129 KES/USD): BASIC $75/month or $750/year, PROFESSIONAL $140 or $1,400, ENTERPRISE (up to 5 projects) $230 or $2,300, extra project $40/month, extra user $15/month; shown as "$X, or the equivalent in local currency" *(added 2026-12-10, partner feedback)*
  - M8 evidence (`0f2b318`, `43109ec`, `6d24e6f`, D-072): the USD columns on `plans`, the landing page in USD only, and Billing with `≈ $X`. Tests: `LandingPricing.test.tsx`, `Landing.test.tsx`, `Billing.test.tsx`, browser `landing.spec.ts` and `m8-partner-feedback.spec.ts` (f).
- [ ] Charging currency decided: KES only (USD shown for reference) or real USD billing; prices, invoices and proration stay in one currency per invoice **[owner]** *(added 2026-12-10, partner feedback)*
  - M8 evidence: the interim rule is D-072 (R6), under which every invoice, payment and Paystack charge stays in KES and USD is for display. Still open **[owner]**: the final decision after Paystack answers.

## Upgrades and downgrades
- [ ] Upgrade immediate with prorated charge; proration formula documented and tested
- [ ] Downgrade only when usage fits; otherwise shows what to archive
- [x] Downgrade usage check counts purchased extra projects, and removing an extra project is blocked while that many projects are active *(added 2026-12-10, partner feedback)*
  - M8 evidence (`ebc70f0`, `1eb2e33`, D-070, D-071): `downgradeFit` uses `maxProjects + extraProjects`, and a lower below usage answers 409 `EXTRA_PROJECTS_IN_USE`. Tests: `entitlements.limits.e2e-spec.ts`, `billing-extra-projects.e2e-spec.ts` (R5 and ACTIVE lower cases).
- [ ] Downgrade takes effect at period end (or immediately with credit) **[owner]**
- [ ] Monthly to annual switch handled

## Payments
- [ ] `PaymentProvider` interface; Paystack chosen (M6-f); merchant account and live sandbox verification **[owner]**
- [ ] Paystack webhook signature scheme confirmed (`x-paystack-signature` vs newer `Paystack-Signature`) before go-live **[owner]**
- [ ] M-Pesa STK push flow: pending state, timeout, user cancellation, wrong PIN, insufficient funds, all handled with clear messages
- [ ] Card payments through the provider's hosted fields/checkout only; no card data touches Raseed servers (keeps PCI scope minimal)
- [ ] Card payment from Egypt and Turkey tested with real cards against the Kenyan Paystack account (international payments enabled; Egyptian banks have capped foreign online spend at times, Turkish cards may decline cross-border charges) *(added 2026-12-10, partner feedback)*
- [ ] USD acceptance on the Paystack Kenya account confirmed with Paystack, or a second provider chosen for USD/EGP/TRY **[owner]** *(added 2026-12-10, partner feedback)*
- [ ] M-Pesa shown only where it applies (Kenyan customers); non-Kenyan customers see card or bank transfer *(added 2026-12-10, partner feedback)*
  - Not done in M8: the pay form in `routes/Billing.tsx` still offers M-Pesa (the default) to every company. Belongs with the payment-currency decision (gap 32).
- [ ] Payment status confirmed from webhook or server-to-server verification, never from the client redirect alone
- [ ] Manual payments (bank transfer) recorded by platform admin with reference and evidence
- [ ] Setup fee (20,000 / 30,000 KES) recorded as its own invoice type

## Webhooks
- [ ] Signature verified on every webhook
- [ ] Idempotent by provider event ID (stored, unique)
- [ ] Out-of-order events handled (state machine guards)
- [ ] Webhook endpoint returns quickly; processing in a job
- [ ] Reconciliation job compares provider records with local invoices daily; mismatches alert
- [ ] Replay tool for failed webhooks in platform admin

## Invoices and receipts
- [ ] Every charge produces an invoice/receipt with sequential number, company details, plan, period, amount, payment reference
- [ ] Invoice currency decided: KES, USD or the customer's currency **[owner]**; the currency code is printed on every invoice and receipt *(added 2026-12-10, partner feedback)*
- [ ] Receipts downloadable as PDF in AR/EN and emailed
- [ ] KRA eTIMS requirements for subscription invoices confirmed (Q8) and implemented if required **[owner]**
- [ ] VAT registration status and VAT handling decided (16% VAT if registered) **[owner]**
- [ ] Refund policy defined and supported by admin tooling **[owner]**

## Cancellation
- [ ] MANAGEMENT can cancel; clear confirmation of what happens
- [ ] One-time full Excel export on request, fulfilled by platform admin, `exportUsed` enforced
- [ ] Data retention after cancellation defined (checklist 15) **[owner]**
- [ ] Reactivation path documented

## Verify before done
- [ ] State machine tests with simulated clocks passing; transition table attached
- [ ] Sandbox payment run: successful STK push, cancelled push, timeout, card success, card failure
- [ ] Duplicate webhook test creates one payment
- [ ] Proration test cases with expected amounts
- [x] Extra project tests: 6th ENTERPRISE project refused without the add-on and allowed after paying; mid-period proration amounts *(added 2026-12-10, partner feedback)*
  - M8 evidence: `entitlements.limits.e2e-spec.ts` (6th refused; allowed with 1 extra), `billing-extra-projects.e2e-spec.ts` (ENTERPRISE 15 days left quoted 5,000 for 2; BASIC 2,500 prorated, then the 2nd project created after the fake webhook; PROFESSIONAL annual 73 days 12,000).
- [ ] Sample invoice PDFs in Arabic and English attached
