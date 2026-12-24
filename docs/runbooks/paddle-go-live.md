# Runbook: going live on Paddle

Owner: the owner. Written 2026-12-23 (M31, plan task 14; rulings in D-209). Not before about 2027-01-06 (the owner).
Every step in Paddle's live account and on Railway is the owner's. **Agent** marks what an agent can do or check.

Paddle's live account shares nothing with the test one: products, keys, webhook and settings are all made again.
**No key, secret or token ever goes into a chat, a file or the repository.** Copy it from Paddle straight into Railway.

## 1. Before the day

- [ ] **The test run is finished:** `docs/runbooks/release-qa.md` "M31 checks". The last one is the declined renewal,
      read-only on 2026-12-28, then paid with a working card.
- [ ] **Paddle has answered** on two questions. No answer by 2026-12-28: write again.
  - The tax category for the setup fee. If it is refused, Terms clause 8.5 needs a new version first
    (`docs/runbooks/legal-publish.md`). If it is only late, subscriptions can start; the setup fee cannot be sold.
  - Who pays Kenya's 3% tax on foreign digital services. Keep the answer in writing.
- [ ] **The live account can sell and pay out.** Paddle shows it as verified, and the payout details are filled in.
- [ ] **Both addresses are approved in the live account:** `raseedstock.com` and `pay.raseedstock.com` (Checkout, Website
      approval). Approved 2026-12-23, the owner says; look once that this is the live account.

## 2. Set up the live account

Nothing here touches the running site, so it can be done days ahead.

- [ ] **Five products** (Catalog, Products), all with the tax category "SaaS". No prices: Raseed sends the price with each
      checkout (D-201). Note which id (`pro_...`) belongs to which.

| Key | Name | Description |
|---|---|---|
| `BASIC` | Raseed Stock Basic | Basic plan: 1 project, 3 users per project. |
| `PROFESSIONAL` | Raseed Stock Professional | Professional plan: up to 3 projects, 3 users per project. |
| `ENTERPRISE` | Raseed Stock Enterprise | Enterprise plan: up to 5 projects, 3 users per project. |
| `EXTRA_SEAT` | Raseed Stock Extra user | One extra user on one project. |
| `EXTRA_PROJECT` | Raseed Stock Extra project | One project beyond the plan's limit. |

- [ ] **Checkout settings:**

| Setting | Value | Why |
|---|---|---|
| Default payment link | `https://pay.raseedstock.com/pay` | Where every checkout opens |
| Payment methods | Card only | The only one we have tested. Add another later, after one full test of it: payment, renewal, refund |
| Discount box | Off | Prices are ours |
| Saved payment methods, marketing opt-in | Off, never | As in the test account |
| Abandoned-checkout emails (Checkout recovery) | **Off** (the test account has it on) | An old link can be paid after the company has subscribed, which charges it twice |

- [ ] **Sales tax:** prices exclude tax. **Balance currency:** USD. **Currency conversions:** all off.
- [ ] **Card statement name:** something a customer recognises, at most 10 characters. The test account has `RASEEDSTOC`.
- [ ] **Retain, Payment Recovery:** Tactical Retries on, Payment recovery emails on, and Subscription Status: **cancel after
      5 days** (Paddle's default is 30). The test account did not offer this page. If the live one does not either, ask
      Paddle before taking customers: otherwise it may charge a card for weeks after the account went read-only.
- [ ] **Webhook** (Developer tools, Notifications). Address `https://raseedstock.com/api/billing/webhooks/paddle`, API
      version 1, events: `transaction.completed`, every `subscription.*`, `adjustment.created`, `adjustment.updated`.
      **Create it switched off**, and switch it on in section 4: until then the site refuses its messages.
- [ ] **API key** (Developer tools, Authentication) with only `transaction.read`, `transaction.write`,
      `subscription.read`, `subscription.write`. **It expires:** put a reminder two weeks before the date Paddle shows,
      and in `docs/operations-calendar.md`. An expired key stops checkouts, changes and cancels.
- [ ] **Client token** (same page). It starts with `live_` and is public.

## 3. End the test subscriptions first

While the site still runs on the test keys, or our records never learn that they ended (D-209).

- [ ] **Agent, on the owner's yes:** in the test account, cancel every active or past-due subscription **immediately**.
- [ ] **Agent:** each test company's Billing page shows no card. No row may be left that is not `canceled`: one would
      refuse that company a live checkout, and the daily check would report it.
- [ ] **End the access the test payments gave.** A cancelled subscription keeps its paid time, up to 2027-12-30 for one
      company. For each: `billing:override --period-ends <a few minutes ahead> --allow-shorten`, dry run first
      (`docs/runbooks/subscription-override.md`).
- [ ] **Accept what stays:** the test payments remain listed on those companies' Billing pages and in the console, in
      dollars nobody paid, and their invoice links stop working. Never count them as income. Do not use these companies for
      the real test in section 5.

## 4. Switch over

Pick a quiet hour, not within 15 minutes of 03:30, 09:30, 15:30 or 21:30 Nairobi (the backup and billing runs). Do it in
one sitting.

- [ ] On Railway, service `api`, change these five **together**, then deploy once:

| Variable | New value |
|---|---|
| `PADDLE_ENV` | `live` |
| `PADDLE_API_KEY` | the live key (`pdl_live_apikey_...`) |
| `PADDLE_WEBHOOK_SECRET` | the live webhook's secret (`pdl_ntfset_...`) |
| `PADDLE_CLIENT_TOKEN` | the live token (`live_...`) |
| `PADDLE_PRODUCT_IDS` | `{"BASIC":"pro_...","PROFESSIONAL":"pro_...","ENTERPRISE":"pro_...","EXTRA_SEAT":"pro_...","EXTRA_PROJECT":"pro_..."}` with the **live** ids |

      `PAYMENT_PROVIDER` and `PADDLE_PAY_ORIGIN` stay as they are. `web` and `pay` need no change.
- [ ] If the deploy fails, a key and `PADDLE_ENV` do not match: the API refuses to start, and Railway keeps the old version
      running. The log names the variable. **It cannot catch test product ids**: check those five by eye.
- [ ] Switch the live webhook **on**. Switch the test account's webhook **off**.
- [ ] **Agent:** `https://raseedstock.com/api/health/ready` is 200, `https://pay.raseedstock.com/api/billing/paddle/config` says
      `live`, and the log has no errors.

## 5. One real payment

- [ ] Sign up a **new** company. Subscribe to Basic monthly with your own card: USD 75 plus tax. There must be no "test mode"
      sign on Paddle's window.
- [ ] **Agent:** Billing shows Active, the payment and its invoice; the log shows the webhook as applied.
- [ ] Paddle's receipt arrives, and the card statement shows the right name.
- [ ] Refund it in full in Paddle. It appears on Billing as refunded, and access does not change. Paddle may keep its fee.
- [ ] Cancel the subscription, so the card is not charged again.
- [ ] After the next 00 UTC run (03:30 Nairobi): the log has no `paddle mismatch` line. **Agent** can check.

## 6. Afterwards

- [ ] Before selling in a new country, try one card from there. Banks in Kenya, Egypt and Turkey may refuse dollar or repeat
      charges.
- [ ] Watch the **first automatic renewal** in Paddle and on Billing.
- [ ] Watch the **first failed renewal**: our email within about 6 hours, Paddle's after a retry, and Paddle cancelling after
      5 days. This could not be tried in test mode.
- [ ] While Paddle is live, do not change a dollar price (`plan_prices`) without a plan for existing subscribers (D-203).
- [ ] Update `docs/AGENT-HANDOVER.md`: live since which date.

## If something goes wrong

- **Before any real customer has paid:** put the five test values back together and deploy. End your own live subscription
  in Paddle first, or its cancel is never recorded here.
- **After:** do not go back to the test keys. Real renewals would no longer be recorded. Use
  `docs/runbooks/paddle-stop.md`; for an outage, `docs/runbooks/payment-outage.md`.
