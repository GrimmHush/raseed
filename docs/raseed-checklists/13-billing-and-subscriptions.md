# 13 Billing and Subscriptions

*M15 (2026-12-15, branch `m15-checklists-11-14`, record in `docs/M15-CLOSEOUT.md`): each done item carries an "M15 evidence" pointer (a `file:symbol`, a test name or a D-number; paths under `apps/api/` unless they start with another top folder). Items marked "(audit-13)" were found already done when the code was read for the M15 audit (`.superpowers/sdd/2026-12-14-m15-checklists-11-14/audit-13.md`). Lines that a decision meets differently keep their wording and are ticked with "Amended" and the D-entry under them (D-132 collects the M15 ones). The M8 lines keep their M8 evidence. What is left is marked **[owner]**, "Not built in M15" or "Deferred (M15 close-out)" with its reason.*

## State machine
- [ ] States TRIALING, ACTIVE, GRACE, READ_ONLY, CANCELLED implemented as an explicit state machine with allowed transitions only
  - Deferred (M15 close-out, audit-13 task 2): the clock-driven transitions are one pure table (`packages/shared/src/subscription.ts` `resolveSubscription`, D-048), but the event transitions (payment, cancel, refusals) are coded in `BillingService`, and no `(from, event) → to` table refuses every other pair.
- [x] Every transition audited with reason and actor (system, payment, admin)
  - M15 evidence (audit-13): `SUBSCRIPTION_STATUS_CHANGED` (system, `after.source: 'clock'`), `SUBSCRIPTION_RENEWED` (null actor for a webhook, the platform admin for a manual payment), `SUBSCRIPTION_CANCELLED`, `SUBSCRIPTION_PLAN_CHANGED` with its reason. Test: `test/subscriptions.e2e-spec.ts` "3 days on (unverified), /me reports READ_ONLY, the row is written through and audited once with a system actor".
- [x] Transitions driven by a scheduled job using server time; job idempotent and safe with multiple instances
  - **Amended (D-048, D-125, D-132): resolved lazily, and the billing sweep resolves every company.** `SubscriptionService.current()` decides the status by the server `Clock` and writes it with a compare-and-set, so it is idempotent and safe across instances. Since M15 the `billing-sweep` job (`src/jobs/billing-sweep.ts` `BillingSweepJob`, every cron run) calls `current()` for each company, so a company nobody opens is written through too. Tests: `test/billing-sweep.e2e-spec.ts` "one email per kind, once, in the user language" (its GRACE_DAY and READ_ONLY cases start from a stored ACTIVE row past its end, which only the sweep's `current()` resolves); `test/subscriptions.e2e-spec.ts` "3 days on (unverified), /me reports READ_ONLY, the row is written through and audited once with a system actor" (the compare-and-set write).
- [x] Simulated clock in tests covers every transition and edge (trial ends at midnight Nairobi time, renewal during grace, payment during READ_ONLY)
  - **Amended (D-048, C16, D-132): a trial and a grace period end at the exact millisecond, not at midnight Nairobi.** `FakeClock` (`test/helpers/clock.ts`) drives `test/subscriptions.e2e-spec.ts` "is still TRIALING 1 ms before the trial end", "a lapsed paid period moves to GRACE with its grace end, then READ_ONLY after 5 days"; `test/billing.e2e-spec.ts` "missed renewal: GRACE, checkout, pay: the period continues from the missed end", "READ_ONLY: the checkout is allowed, and the paid period starts now". The transition-table artifact is deferred with the table (Verify, below).
- [x] Reminders: 2 days before trial end, at renewal, daily during grace, on entering READ_ONLY; in the user's language
  - M15 evidence (`6d2639e`, `e342e16`, D-125, O6): the `billing-sweep` job emails every active MANAGEMENT user with an email, each in `users.locale`: trial ends in 2 days, renewal due in 7 days and in 1 day, daily in grace, once on read-only; at most one of these per company per company-zone day, reserved first in `billing_notices`. Tests: `test/billing-sweep.e2e-spec.ts` "one email per kind, once, in the user language", "Review Focus 5: two MANAGEMENT users (ar, en) and one without email, trial ending the day a price notice goes out", "the cap: grace day and renewal due the same day send one; read-only waits for the next day"; `src/email/templates.test.ts` "billing emails (D-125)".
- [x] Data never deleted for non-payment
  - M15 evidence (audit-13, D-051): no billing path deletes anything; `payments` and `payment_attempts` are insert-only by grant (`test/subscriptions.e2e-spec.ts`); a cancelled company keeps every row.

## Plans and prices
- [x] Plans and prices stored in DB, not hardcoded
  - M15 evidence (`66aeb11`, `2c4525a`, D-117, O3, C15): prices live in `plan_prices` with `effectiveFrom`, written by the `billing:set-price` CLI (`apps/api/scripts/set-plan-price.ts`, runbook `docs/runbooks/plan-prices.md`); the seed is create-only and never puts the code prices back. Every quote reads `PlanPricesService.priceAt`. Tests: `test/seed.e2e-spec.ts` "a re-seed leaves a CLI price row and the plans row untouched"; `test/plan-prices-cli.e2e-spec.ts` "billing:set-price (M15 Task 2)". The landing page's "2 months free" is still static copy (next line but one).
- [x] Price changes apply to new periods only; existing subscribers notified in advance **[owner: notice period]**
  - M15 evidence (`66aeb11`, `328d003`, `0505a35`, `6d2639e`, D-117, D-125, O4, O5): the owner ruled 30 days by email. A new period pays the price in effect on its start date; an open invoice is honoured at its quote until its period starts or for 7 days; annual subscribers keep their price to their period end. A rise reaches a company only 30 days after its notice was sent, and the CLI refuses a rise dated under 30 days ahead. Tests: `src/billing/pricing.test.ts` "resolvePrice: a rise applies 30 days after the notice was sent, not before", "a rise with no sent notice never applies"; `test/billing.e2e-spec.ts` "an annual period keeps its price to its end; the renewal pays the new price", "Review Focus 1: a rise during an open prompt"; `test/plan-prices-cli.e2e-spec.ts` "refuses an increase dated 29 days ahead; accepts 30"; `test/billing-sweep.e2e-spec.ts` "a failed price-notice send is retried and the rise slides to 30 days after the retry".
- [ ] Annual = 10x monthly; displayed savings correct
  - The CLI refuses annual ≠ 10 × monthly unless `--allow-non-10x` is passed (`test/plan-prices-cli.e2e-spec.ts` "refuses annual != 10 x monthly without --allow-non-10x", D-117). Deferred (M15 close-out): the landing "2 months free" is static copy, not derived from the prices, so an override would make it false.
- [x] Extra seat add-on (2,000 KES/month) attached to a project, billed with the subscription, prorated when added mid-period
  - M15 evidence (audit-13, D-050): `POST /billing/extra-seats`, the prorated `EXTRA_SEAT` invoice, seats in every renewal. Tests: `src/billing/pricing.test.ts`, `test/billing.e2e-spec.ts`. Since D-117 a seat bought mid-period uses the price of the period in progress (`billing.e2e-spec.ts` "an extra seat mid-period uses the current period's price after a rise").
- [x] ENTERPRISE capped at 5 active projects (was unlimited), price unchanged at 30,000 KES/month; `plans.maxProjects` = 5 for ENTERPRISE *(added 2026-12-10, partner feedback)*
  - M8 evidence (`0f2b318`, D-067): migration `20261210090000_m8_plans_extra_projects` and `prisma/seed.ts`. Tests: `test/seed.e2e-spec.ts`, `prisma/seed.test.ts`.
- [x] Extra project add-on on every plan (BASIC, PROFESSIONAL, ENTERPRISE; owner, 2026-12-10): 5,000 KES/month for each project above the plan limit, bought on the Billing page like extra seats, billed with the subscription and prorated mid-period; annual multiplier decided (12x like seats or 10x like plans) **[owner]** *(added 2026-12-10, partner feedback)*
  - M8 evidence (`1eb2e33`, `cb24d25`, `40e4041`, `c2a9124`, D-067, D-070): `POST`/`PUT /billing/extra-projects`, the `EXTRA_PROJECT` invoice prorated mid-period, extras in every renewal, and the Billing page card. Annual = 12×, confirmed by the owner on 2026-12-10 (D-068). Tests: `test/billing-extra-projects.e2e-spec.ts`, `Billing.test.tsx`, browser `m8-partner-feedback.spec.ts` (c).
- [x] N/A: existing ENTERPRISE companies with more than 5 active projects (grandfathered or charged). The app is not live and no company is over its limit (owner, 2026-12-10) *(added 2026-12-10, partner feedback)*
  - Evidence: D-069, owner 2026-12-10. No data fix; an over-limit company keeps its projects and cannot add more (`entitlements.limits.e2e-spec.ts`).
- [x] USD price list (at about 129 KES/USD): BASIC $75/month or $750/year, PROFESSIONAL $140 or $1,400, ENTERPRISE (up to 5 projects) $230 or $2,300, extra project $40/month, extra user $15/month; shown as "$X, or the equivalent in local currency" *(added 2026-12-10, partner feedback)*
  - M8 evidence (`0f2b318`, `43109ec`, `6d24e6f`, D-072): the USD columns on `plans`, the landing page in USD only, and Billing with `≈ $X`. Tests: `LandingPricing.test.tsx`, `Landing.test.tsx`, `Billing.test.tsx`, browser `landing.spec.ts` and `m8-partner-feedback.spec.ts` (f).
  - M15 (D-117): the USD columns moved into `plan_prices` with the KES ones; `GET /public/plans` keeps its shape (`test/public-plans.e2e-spec.ts`).
- [ ] Charging currency decided: KES only (USD shown for reference) or real USD billing; prices, invoices and proration stay in one currency per invoice **[owner]** *(added 2026-12-10, partner feedback)*
  - M8 evidence: the interim rule is D-072 (R6), under which every invoice, payment and Paystack charge stays in KES and USD is for display. Still open **[owner]**: the final decision after Paystack answers.

## Upgrades and downgrades
- [x] Upgrade immediate with prorated charge; proration formula documented and tested
  - M15 evidence (audit-13, D-050): `src/billing/pricing.ts` `ceil((new − old) × remainingMs / intervalMs)` in BigInt. Tests: `src/billing/pricing.test.ts` "upgrade (UPGRADE)"; `test/billing.e2e-spec.ts` "ACTIVE: a larger plan is an upgrade, not a plan change". Since D-117 `old` and `new` are the prices of the period in progress.
- [x] Downgrade only when usage fits; otherwise shows what to archive
  - M15 evidence (audit-13, D-051): `EntitlementsService.downgradeFit` → 409 `PLAN_DOWNGRADE_BLOCKED` with the overflowing projects and seats. Test: `test/billing.e2e-spec.ts` "downgrade is refused with the project list, then allowed after archiving".
- [x] Downgrade usage check counts purchased extra projects, and removing an extra project is blocked while that many projects are active *(added 2026-12-10, partner feedback)*
  - M8 evidence (`ebc70f0`, `1eb2e33`, D-070, D-071): `downgradeFit` uses `maxProjects + extraProjects`, and a lower below usage answers 409 `EXTRA_PROJECTS_IN_USE`. Tests: `entitlements.limits.e2e-spec.ts`, `billing-extra-projects.e2e-spec.ts` (R5 and ACTIVE lower cases).
- [x] Downgrade takes effect at period end (or immediately with credit) **[owner]**
  - **Amended (D-051, ruling M6-d): immediately, with no refund and no credit.** The owner ruled it in M6.
- [x] Monthly to annual switch handled
  - M15 evidence (audit-13, D-050): an ACTIVE early renewal may change the interval, applied when paid. Test: `test/billing.e2e-spec.ts` "ACTIVE early renewal: the next period starts at the current end; the interval may change; the plan may not".

## Payments
- [ ] `PaymentProvider` interface; Paystack chosen (M6-f); merchant account and live sandbox verification **[owner]**
  - Built (D-052): `src/billing/providers/payment-provider.ts`, now with `verifyTransaction` and `listTransactions` (D-123). **[owner]**: the merchant account and a test-mode run on staging.
- [ ] Paystack webhook signature scheme confirmed (`x-paystack-signature` vs newer `Paystack-Signature`) before go-live **[owner]**
  - Built for `x-paystack-signature` (D-052). **[owner]**: confirm which scheme the live dashboard sends.
- [x] M-Pesa STK push flow: pending state, timeout, user cancellation, wrong PIN, insufficient funds, all handled with clear messages
  - M15 evidence (`159a57e`, `2e2337a`, D-123, C21, P-d): the pay panel polls `GET /billing/invoices/:id/attempt`, which asks Paystack `GET /transaction/verify/:reference` for an M-Pesa attempt older than 15 s and records a FAILED outcome with Paystack's reason; the web stops waiting and shows that reason. Paystack's `failed` is FAILED at once; `abandoned` (a cancelled or ignored prompt) counts only once the attempt is 180 s old, since Paystack may still be prompting. The web gives up after 3 minutes with a timeout message. Paystack documents no failure webhook. Only a wrong-PIN fixture is tested; cancel and insufficient funds go through the same path with Paystack's own reason text, unverified until the sandbox run. Tests: `test/payments-paystack.e2e-spec.ts` "the attempt route reports FAILED with Paystack's reason (wrong PIN fixture); the call holds no transaction; the hold is released"; `apps/web/src/routes/Billing.test.tsx` "stops polling and shows the failure reason (%s; M15, C21)" (en and ar), "M-Pesa: gives up after 3 minutes (the server hold) with a timeout message"; `test/payments.e2e-spec.ts` "an abandoned M-Pesa push counts as failed only once the attempt is 180 s old (Paystack may still be prompting)". The sandbox run is owed (Verify, below).
- [x] Card payments through the provider's hosted fields/checkout only; no card data touches Raseed servers (keeps PCI scope minimal)
  - M15 evidence (audit-13): CARD is `POST /transaction/initialize` → a redirect to Paystack's `authorization_url` (`src/billing/providers/paystack.provider.ts`); `payInvoiceSchema` carries only `method`, `phone` and `email`.
- [ ] Card payment from Egypt and Turkey tested with real cards against the Kenyan Paystack account (international payments enabled; Egyptian banks have capped foreign online spend at times, Turkish cards may decline cross-border charges) *(added 2026-12-10, partner feedback)*
  - **[owner]**: a manual test with real cards (D-072, gap 32).
- [ ] USD acceptance on the Paystack Kenya account confirmed with Paystack, or a second provider chosen for USD/EGP/TRY **[owner]** *(added 2026-12-10, partner feedback)*
  - **[owner]**: D-072, gap 32.
- [x] M-Pesa shown only where it applies (Kenyan customers); non-Kenyan customers see card or bank transfer *(added 2026-12-10, partner feedback)*
  - M8: not done then; the pay form offered M-Pesa to every company.
  - M15 evidence (`159a57e`, D-123, C18): `companies.country` (nullable, backfilled KE for Africa/Nairobi, set at signup, edited by the platform admin). M-Pesa is hidden only when the country is set and is not KE: the summary's `paymentMethods` drives the form, and the API refuses with 422 `PAYMENT_METHOD_UNAVAILABLE`. Tests: `test/payments.e2e-spec.ts` "a non-KE company's MPESA pay is PAYMENT_METHOD_UNAVAILABLE; null country is accepted"; `test/auth.e2e-spec.ts` "signup in Africa/Nairobi sets KE (M15, C18, D-123): the zone and the country come from one constant, through raseed_auth"; `test/platform-admin.e2e-spec.ts` "the platform admin sets and clears country, audited"; `Billing.test.tsx` "hides M-Pesa when paymentMethods lacks it (M15, C18): card is the only choice and is chosen". **[owner]**: confirm who counts as Kenyan (who-sees-what ruling).
- [x] Payment status confirmed from webhook or server-to-server verification, never from the client redirect alone
  - M15 evidence (audit-13, D-052): only the signed webhook or the platform admin calls `applyPayment`. The M15 verify call never pays: a provider success reads PENDING until the webhook (D-123, `test/payments-paystack.e2e-spec.ts` "Paystack success, an unknown reference or Paystack down: PENDING, nothing recorded, and the hold stays").
- [x] Manual payments (bank transfer) recorded by platform admin with reference and evidence
  - **Amended (D-053, C19, D-132): the evidence is the reference and a note; no slip upload.** `POST /platform/companies/:id/payments` takes `reference` (1 to 100) and `note` (up to 500) through `applyPayment` (`test/platform-admin.e2e-spec.ts`).
- [x] Setup fee (20,000 / 30,000 KES) recorded as its own invoice type
  - M15 evidence (audit-13, D-053): `InvoiceKind.SETUP_FEE` through `POST /platform/companies/:id/setup-fee`, deduplicated by reference (`SETUP_FEE_ALREADY_RECORDED`).

## Webhooks
- [x] Signature verified on every webhook
  - M15 evidence (audit-13): `paystack.provider.ts` `parseWebhook` refuses with 401 before anything is recorded. Tests: `test/payments.e2e-spec.ts`, `test/payments-paystack.e2e-spec.ts` "a body altered after signing, or signed with another key, is 401".
- [x] Idempotent by provider event ID (stored, unique)
  - M15 evidence (audit-13, D-052 A1): `payment_events` primary key `(provider, eventId)` and `payments` unique `(companyId, provider, providerEventId)`. Test: `test/payments.e2e-spec.ts` "the same signed body twice: one payment; the replay leaves the event APPLIED".
- [x] Out-of-order events handled (state machine guards)
  - M15 evidence (audit-13, D-050): `applyPayment` applies only to an OPEN invoice whose quoted plan and interval still hold; otherwise UNAPPLIED with a reason. Only `charge.success` is consumed.
- [x] Webhook endpoint returns quickly; processing in a job
  - **Amended (D-052, D-132): processed inline.** `PaymentWebhookService.handle` applies the payment in the request, with one deadlock retry; Paystack retries for 72 hours and every retry is idempotent by event id. The daily reconciliation (next line) catches a payment whose webhook never applied.
- [x] Reconciliation job compares provider records with local invoices daily; mismatches alert
  - M15 evidence (`c335b5e`, `dc3f631`, `14bff23`, D-124, O2, C14): `src/jobs/paystack-reconcile.ts` `PaystackReconcileJob`, called once a day (the 00 UTC cron run) through `POST /jobs/paystack-reconcile`. It reads Paystack's list for the last 48 hours and reports `PAID_NOT_RECORDED`, `AMOUNT_MISMATCH`, `UNAPPLIED` (recent) and `RECORDED_NOT_PAID`, plus `UNKNOWN_REFERENCE` for Raseed-format references no company owns; it alerts only. Tests: `src/jobs/paystack-reconcile.test.ts` "comparePaystack (C14, D-124)"; `test/jobs.e2e-spec.ts` "paystack-reconcile pages the provider list (2 pages) and reports one finding per mismatch", "a provider outage makes the job call 503 and the cron pings /fail".
- [ ] Replay tool for failed webhooks in platform admin
  - No ruling: the platform console lists unmatched events (`GET /platform/payment-events/unmatched`), and `docs/runbooks/payment-outage.md` replays missed events from the Paystack dashboard, each applied once (idempotent by event id, D-052). Audit-13 recommends accepting that as the replay tool; an in-app replay would need the raw body, which Raseed does not keep. Open for the owner's or the controller's call.

## Invoices and receipts
- [x] Every charge produces an invoice/receipt with sequential number, company details, plan, period, amount, payment reference
  - M15 evidence (`5d11ba8`, D-131, C20): `GET /billing/invoices/:id.pdf` (`src/reports/pdf/invoice.view.ts` `invoiceReport`) prints the company name, the per-company number (`INV-000123`), what it is for, the period (for a paid subscription the period the payment applied), the amount in KES, the status and the payment's method, reference and day. Tests: `test/billing.e2e-spec.ts` "the invoice PDF names company, number, period, amount, status (en and ar)"; `src/reports/pdf/invoice.view.test.ts` "invoiceReport (C20, D-131)".
- [ ] Invoice currency decided: KES, USD or the customer's currency **[owner]**; the currency code is printed on every invoice and receipt *(added 2026-12-10, partner feedback)*
  - The invoice PDF prints `KES` on every amount, whatever currency the company keeps its stock in (D-131; `billing.e2e-spec.ts` "a company billed in another currency still reads KES on its invoice"). **[owner]**: the currency decision itself (D-072, gap 32).
- [x] Receipts downloadable as PDF in AR/EN and emailed
  - M15 evidence (`5d11ba8`, `6d2639e`, D-131, D-125, C20, P-a, P-b): every invoice row on the Billing page downloads its PDF in the reader's language, READ_ONLY and CANCELLED included; an applied payment sends a "payment received" email to the company's MANAGEMENT users in their language, exempt from the daily cap. Tests: `Billing.test.tsx` "each invoice row downloads its PDF under the server filename"; `test/billing-sweep.e2e-spec.ts` "a payment applied sends one receipt; UNAPPLIED and DUPLICATE send none". **[owner]**: P-b (a read-only company downloads its invoices) is a who-sees-what confirmation.
- [ ] KRA eTIMS requirements for subscription invoices confirmed (Q8) and implemented if required **[owner]**
  - **[owner]**: Q8. The invoice PDF is not a tax invoice and says nothing about tax (D-131).
- [ ] VAT registration status and VAT handling decided (16% VAT if registered) **[owner]**
  - **[owner]**: D-050 has no tax lines.
- [ ] Refund policy defined and supported by admin tooling **[owner]**
  - **[owner]**: refunds are outside the app (ruling M6-b); the Paystack reconciliation lists unapplied payments to refund (D-124). No customer policy text exists.

## Cancellation
- [x] MANAGEMENT can cancel; clear confirmation of what happens
  - M15 evidence (audit-13, D-051): `POST /billing/cancel` (MANAGEMENT, `{ confirm: true }`); the web copy `billing.cancel.warning` says it is read-only at once, data kept, one export.
- [x] One-time full Excel export on request, fulfilled by platform admin, `exportUsed` enforced
  - M15 evidence (audit-13, D-053): `POST /billing/export-request`, then `POST /platform/companies/:id/export` with a compare-and-set on `exportUsed`. Test: `test/platform-export.e2e-spec.ts`.
- [ ] Data retention after cancellation defined (checklist 15) **[owner]**
  - **[owner]**: checklist 15.
- [ ] Reactivation path documented
  - Not built in M15: D-050 and D-051 document it for developers (a checkout from CANCELLED restores ACTIVE), but no customer-facing text says it (audit-13: one line in `billing.cancel.warning`, en and ar, and a runbook line).

## Verify before done
- [ ] State machine tests with simulated clocks passing; transition table attached
  - Deferred (M15 close-out, audit-13 task 2): the clock tests pass (above); the transition table and its table-driven test come with the state machine table.
- [ ] Sandbox payment run: successful STK push, cancelled push, timeout, card success, card failure
  - **[owner]**: a Paystack test-mode run on staging, now that a failed push shows its reason (D-123).
- [x] Duplicate webhook test creates one payment
  - M15 evidence (audit-13): `test/payments.e2e-spec.ts` "the same signed body twice: one payment; the replay leaves the event APPLIED".
- [x] Proration test cases with expected amounts
  - M15 evidence (audit-13): `src/billing/pricing.test.ts` "prorate", "upgrade", "extra seats" and "extra projects" (exact amounts); `test/billing-extra-projects.e2e-spec.ts` (5,000; 2,500; 12,000).
- [x] Extra project tests: 6th ENTERPRISE project refused without the add-on and allowed after paying; mid-period proration amounts *(added 2026-12-10, partner feedback)*
  - M8 evidence: `entitlements.limits.e2e-spec.ts` (6th refused; allowed with 1 extra), `billing-extra-projects.e2e-spec.ts` (ENTERPRISE 15 days left quoted 5,000 for 2; BASIC 2,500 prorated, then the 2nd project created after the fake webhook; PROFESSIONAL annual 73 days 12,000).
- [x] Sample invoice PDFs in Arabic and English attached
  - M15 evidence (`5d11ba8`, D-131): `pnpm --filter @raseed/api reports:samples` writes `out/reports-samples/{en,ar}/invoice.pdf` (`test/report-samples.e2e-spec.ts` "the invoice sample prints in both languages (C20, D-131)"); attached in `docs/M15-CLOSEOUT.md`. **[owner]**: a native Arabic speaker's read.
