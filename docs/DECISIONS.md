# Decisions (lightweight ADRs)

Every non-obvious choice made while building goes here, newest first.
Format: **D-NNN — Title** / Date / Status / Context / Decision / Consequences.

Open questions from `HANDOVER.md` section 18 are tracked at the bottom until answered.

**Commit SHAs in entries written before the history rewrite on 2026-12-17 are stale.** History was rewritten that day
to remove the pilot originals (D-163), so every older SHA quoted here, in the close-outs and in the plans no longer resolves on GitHub.
Find the change by its symbol, file or commit subject instead.

---

## D-214 — The product is Raseed Stock: a new logo, a new look, and forms that help

**Date:** 2026-12-24
**Status:** Decided (owner: the name, the Paddle and Apple references, the colours kept, "Raseed" over "Stock" on the
icon, the forms; the rest are agent rulings, `docs/superpowers/plans/2026-12-24-m32-raseed-stock-redesign.md`). Replaces
the brand rule R2 of D-179 (the product was "Raseed" in running copy).

**In plain words.** Everything a person reads now says Raseed Stock (رصيد ستوك in Arabic). The app and the website look
calmer, and a form says what to enter, where, and as soon as it can be known.

**Decision, name and logo.** Internal names (`raseed_app`, `RaseedDb`, headers, the database) stay. The logo is outlined
letters (`apps/web/scripts/wordmark.json`), one drawing for both languages; a browser tab shows the letter R alone.

**Decision, look.** A brand-950 frame with a light rounded page, no gradient, pill buttons, borderless white panels.
Language, password and log out are in the account menu. Motion moves or scales and never fades text, so contrast holds on
every frame; `prefers-reduced-motion` turns it off.

**Decision, forms.** `useFormErrors` is the one behaviour: checked on leaving an edited field, re-checked at each change
while it shows an error, the first problem focused on submit. It listens to React's change event: re-rendering on a
select's earlier `input` event puts a controlled select back to its old value. `forIssues` turns each zod issue into what
to do; `VALIDATION_FAILED` is no longer shown under a field.

---

## D-213 — M30: a guide with pictures for each role, and the Arabic manual brought up to date

**Date:** 2026-12-24
**Status:** Decided (agent rulings, `docs/superpowers/plans/2026-12-24-m30-role-guides-and-manual.md`; costs in
`docs/M30-CLOSEOUT.md`).

**In plain words.** The storekeeper, the accountant, the stores manager and management each have a short help page made
mostly of pictures, in English and Arabic. The Arabic PDF manual matches the app again.

**Decision, guides.** Four help articles per language (`guide-*`), listed after Roles, with no new link in the shell.
The agent wrote the text; the partner reads it before the release that carries it. The storekeeper's pictures are of a
phone, the others' of a computer. A script takes them (`e2e/capture-role-guides.ts`) from a made-up company; they are
committed under `apps/web/public/guide/roles/` and never precached, so offline a reader gets the text and each picture's
description. `Markdown` gains one form for this: a picture on a line of its own, with its size, only from `/guide/`.

**Decision, manual.** It stays in `out/manual/`, outside the repository, and Arabic only. Its billing chapter describes
Paddle only: card, US dollars, automatic renewal.

**Found on the way.** On the Sync page in Arabic, a refused entry showed its item's name turned around when the name mixes
Arabic and Latin letters, and its quantity with the unit first. The code and the name
are now isolated apart, and the quantity takes its own unit's direction.

---

## D-212 — After an emailed password link, a browser signed in as someone else is told so

**Date:** 2026-12-24
**Status:** Decided (reported by the owner on the live site). Amends D-198 and the reset page of M8.

**In plain words.** The owner opened a new storekeeper's invite in their own browser, set the password, pressed "Log in" and
landed in the owner's account. Now the page says who is still logged in and offers "Log out and continue", which goes to the
login form.

**Decision.** The link needs no session and changes none, so a signed-in browser stays signed in. `/login` sends a signed-in
browser home, so the last screen shows the sign-out button in place of the link whenever there is a session. It does not
sign out by itself: that account may have unsent entries, and the button already warns about them.

---

## D-211 — A transfer's answers no longer carry the sending project's cost

**Date:** 2026-12-24
**Status:** Decided (agent ruling). Closes the point D-210 left open.

**In plain words.** The storekeeper who receives a transfer was sent the other project's average cost, although no screen
showed it. The server no longer sends it.

**Decision.** `lines[].unitCost` is gone from the transfer detail, from what dispatch, receive and cancel answer, and from
`incomingTransfers` in the offline snapshot. The line still stores the cost, the receipt is still valued at it (D-018), and
the `TRANSFER_DISPATCHED` audit row still records it.

**Kept.** `shortValue` and `discrepancyValue`, which the screen shows once a transfer is received. By then the receiver sees
the same cost on their own item card, except for a line received at zero: it never reaches their card, and its short value
still tells them the cost. That is accepted, because the value of a shortfall is what the screen is for.

**Consequences.** An installed app is not affected: no version reads the field or checks the answer's shape. A snapshot
already on a device keeps the old field until its next refresh.

---

## D-210 — M29: every screen by keyboard, and answers that carry what the screen shows

**Date:** 2026-12-23
**Status:** Decided (agent rulings, `docs/superpowers/plans/2026-12-23-m29-keyboard-and-payload.md`). Amends D-045 (the
snapshot's items) and D-129 (the item page).

**In plain words.** A test now goes through every screen in both languages with the keyboard alone. The server stopped
sending long lists of things no screen shows.

**Decision, keyboard.** `e2e/keyboard-routes.spec.ts` walks each screen in each language as every role that may open
it, and opens the main dialogs. A test plants five faults and requires each to be reported. The walk fails on a control Tab never reaches, a stop with no visible focus, a trap, a click handler on something that is not
a control, a dialog that does not open by Enter, close by Escape or give the focus back.

**Decision, answers.** Every JSON GET route was compared with what its screens read (2026-12-23).

- **Trimmed, because rows repeat:** the item list (seven fields a row; the rest is on the item), item card rows
  (`createdAt`, `createdById`, `replacedBy`), report rows (`nameEn`, `nameAr`: `name` is already in the reader's language),
  the offline snapshot's `items[].customFields`, and edit requests (`decidedAt`, `voidMovementId`,
  `replacementMovementId` and five movement fields).
- **Two reads that fetched a whole answer for a few numbers** ask for less: `GET /alerts?only=counts` for the banner on
  every screen, and `GET /reports/STOCK_ON_HAND?only=quantities` for the item list. The server does the same work and the
  same access checks; only the answer shrinks. An older API ignores the parameter and answers in full, which still works.
- **Kept:** spare fields in one-row and short answers (removing them risks an installed client for a few bytes), the two
  answers the web parses strictly, ids that tests use to tell report rows apart, and `docNo` and `supplier` on the item
  card. Those two are never shown; showing them is worth more than trimming them.

**Found on the way.** The item list asked for every project's stock whatever the role, and D-031 refuses that to a
storekeeper or an accountant, so both saw "Stock figures are not available". The web now names their project.

**Left open.** A transfer's lines carry `unitCost`, which no screen shows, so the receiving storekeeper is sent the sending
project's average cost before receiving. They see the same cost on their own item card afterwards.

---

## D-209 — Going live on Paddle: test subscriptions are ended, not erased, and only cards at first

**Date:** 2026-12-23
**Status:** Decided (agent rulings while writing `docs/runbooks/paddle-go-live.md`). Amends the note in
`docs/DEPLOY-RAILWAY.md` that test rows must be cleared before the live keys.

**In plain words.** Before real money moves, every test subscription is cancelled and the time it gave is ended. The test
payments stay in the history of the test companies. At first customers can pay by card only.

**Decision.**

- **Ended is enough.** Our rows do not say which Paddle account they came from. The ones that could do harm are those not
  `canceled`: they refuse a new checkout and the daily check reports them. So they are cancelled at Paddle while the site
  still listens to the test account. A completed test payment grants nothing by itself. Erasing would need a new tool that
  deletes payment records on production, used once: not worth its risk.
- **The real test uses a new company**, never one with test payments.
- **Card only at launch.** The test account also offers PayPal and Bancontact, and we never tried a renewal or a refund with
  them.
- **No abandoned-checkout emails.** Their link opens an old transaction, which can be paid after the company subscribed.
- **The API key expires** (the test key on 2027-03-23), so its replacement is a row in `docs/operations-calendar.md`.

---

## D-208 — Raseed writes once when a card renewal fails, and an ended subscription has no undo

**Date:** 2026-12-23
**Status:** Decided (the owner agreed to both; the details are agent rulings). Amends D-202 ("Emails").

**In plain words.** We had left the "your payment failed" email to Paddle. The test-mode run showed that Paddle does not
write when the renewal fails: its guide says it writes after each of its first four retries, at times it chooses. Meanwhile
our 5 days of grace are running. So we now write too, once.

**Decision.**

- **One email per grace period**, in each manager's language: the card could not be charged, the day the account becomes
  read-only, and where to pay (Billing, "Update card and pay"). The billing sweep sends it, so within about 6 hours.
- **Only when Paddle says `past_due`.** A sweep can run between the end of the paid time and Paddle's charge; then nothing
  has failed yet.
- **It is a `GRACE_DAY` notice** keyed by the end of grace, so there is no migration. Because no later email makes up for a
  lost one, the next sweep retries a send that failed, while the charge is still owed.
- **Not daily**, unlike a company that pays by hand: Paddle writes as well, and may charge the card without anyone acting.
- **An ended subscription cannot be un-cancelled.** When Paddle has ended the subscription that paid for the current period,
  Billing shows the end date without "Undo cancellation", and `POST /billing/cancel/undo` is refused `SUBSCRIPTION_ENDED`.
  Before this, the undo succeeded here and the company was told nothing was ending, though nothing would renew. The company
  subscribes again when its paid time ends.

**Consequence.** Paddle's own settings now matter at go-live: Payment recovery emails on, and cancel after 5 days, not
Paddle's default of 30 (plan task 14).

---

## D-207 — The payment address has a front page

**Date:** 2026-12-23
**Status:** Decided (agent ruling, after Paddle refused the address). Amends D-203.

**In plain words.** Paddle checks every address a checkout opens from. It refused `pay.raseedstock.com` because it "can't
reach the domain". The address worked, but its front page answered 404 by design, which is what a reviewer saw.

**Decision.**

- **`/` on the payment host is a page, `apps/web/pay-home.html`:** what Raseed Stock is, and links to the prices, Terms,
  Privacy Policy, Refund Policy, sign-in and `info@raseedstock.com`, in English and Arabic. Paddle asks that these be easy
  to find from the address it reviews.
- **It keeps D-203's point.** The page is static, runs no script and has the strictest policy of any page. The app and the
  API are still a 404 on that host.
- **A page, not a redirect** to the main site: a redirect would answer for another address than the one reviewed.
- It names no price, so a price change does not leave it wrong.

**Consequence.** The 404 is the likely cause, not a confirmed one: Paddle gave no more than the sentence above. The address
was submitted again once the page was live, and Paddle approved it the same day (the owner, 2026-12-23).

---

## D-206 — M28: the house component kit, and what each new guard does and does not stop

**Date:** 2026-12-23
**Status:** Decided (agent rulings; the plan is `docs/superpowers/plans/2026-12-23-m28-evidence-and-guards.md`).

**In plain words.** We keep our own small set of buttons, badges and figures instead of adopting a ready-made library.
Three rules that people had to remember are now checked by a machine.

**Decision.**

- **The kit.** Checklist 01 asked for a kit "shadcn/ui or Radix-based". Ours is `apps/web/src/components/ui/`: it has every
  part named there, now with `Money` and `Quantity`, and no new dependency. Those two are for display; text that needs a
  string (a sentence, an export, a label) still calls `formatMoney` and `formatQtyUnit`.
- **A busy button** is `Button loading` (disabled, `aria-busy`). A retry is `RetryButton`, busy until its load settles.
  The language toggles stay focusable while busy, so the keyboard user keeps their place; a second press does nothing.
- **The release guard reports, it does not prevent.** Railway deploys from the same push that starts the check. Blocking
  would need a required check on `release`, and CI runs on pull requests only. What to do when it fails:
  `docs/OPERATIONS.md` §8.
- **The large-table check** covers migrations from `20261224120000` on. It reads SQL with patterns, so it catches the usual
  slow statements, not every one; the rehearsal still measures. `-- Large table: <reason>` lets one through.
- **The screens workflow** is not required for merging and compares nothing. The pictures are for people.
- **Item card rows are remembered between draws** (`LedgerRow`): each Load more redrew every row already shown. Not
  windowed: the rows differ in height, and nobody has been seen to load 1,000 of them.
- **Lighthouse stays a manual run** (D-175, D-179).

**Consequence.** A prop of `LedgerRow` that is made anew on each draw would silently bring the slowness back; no test
measures it. `scripts/perf/item-card.mjs` does.

---

## D-205 — Paystack is removed; the KES seam stays for the test provider and manual payments

**Date:** 2026-12-23
**Status:** Decided (the owner asked for the removal; the details are agent rulings). Supersedes D-124 and the Paystack
parts of D-052 and D-123.

**In plain words.** Payments go through Paddle, so the code for the old payment company is gone. Everything it recorded
can still be read, and a bank payment can still be entered by hand.

**Context.** Paystack only ever ran in test mode, and production has used Paddle since 2026-12-23. Unused payment code
still has to be reviewed, patched and kept secret.

**Decision.**

- **Gone:** the Paystack adapter, `paystack-reconcile`, `PAYSTACK_SECRET_KEY`, and `paystack` as a value of
  `PAYMENT_PROVIDER` (the API now refuses to boot with it). A leftover `PAYSTACK_SECRET_KEY` is ignored, so it can be
  deleted after the release.
- **Kept:** every row it wrote, `billing:refund` with its `--paystack-ref`, and the KES screens. No migration.
- **The seam of D-052 stays** (`PaymentProvider`, the pay route, the KES webhook) with the `fake` provider only. The test
  suites drive billing through it, and a local provider is the plan's fallback if banks refuse dollar charges.
- **An unapplied manual payment is no longer in the daily check.** The old job reported it even with no provider. The
  console tells the admin at the moment of entry and lists it on the company's page until it is resolved.
- **Secret-scan exceptions stay** for the deleted files: the scan reads the whole history.

**Consequence.** The `backup` and `api` services must both be on this release. If the 00 UTC run falls between the two
deploys, the old script asks for a job that is gone and the reconcile heartbeat fails once.

---

## D-204 — The smallest card charge, and what the test in Paddle's test mode corrected

**Date:** 2026-12-23
**Status:** Decided (the owner ruled out a later charge; the rest are agent rulings). Amends D-203.

**In plain words.** Someone who buys an extra user on the last day of a month owes a few cents, and Paddle cannot take
that little from a card. They now pay the smallest amount a card can be charged, and get the user at once.

**Context.** Paddle refuses a change whose prorated charge, tax included, is above 0 and under 70 US cents
(`subscription_update_transaction_balance_less_than_charge_limit`). For one extra user that is about the last day and a
half of a month. The page then said Paddle could not be reached. Moving the cost to the next payment was rejected by the
owner: a company that does not renew would have used it for nothing.

**Decision.**

- **The smallest charge is USD 0.70 before tax**, taken on its own (`POST /subscriptions/{id}/charge`); the new items are
  then set with `do_not_bill`. The confirmation shows the amount and why. The next payment is the full price.
- **A lost answer is recovered.** The charge carries our change's id. Its payment event, the next change or the daily
  check finds it paid and finishes the change. For the first 2 minutes the event is refused, so that Paddle sends it
  again: the request may still be running.
- **It never pays past its own period.** If the renewal comes before a lost change could be finished, the change is
  dropped and the owner is alerted to refund it.
- **A confirmation is tied to the renewal its amount counted to.** Confirmed after that renewal, it is refused
  `PREVIEW_OUTDATED`: the same change would then cost almost a full period.
- **A change is refused `RENEWAL_DUE`** in the 30 minutes before a renewal, no longer `CHANGE_IN_PROGRESS`.
- **While a cancel is scheduled** the page offers nothing to buy or lower and says to undo the cancel first.
- **The message after a purchase names no amount.** Paddle prorates by the minute, so the charge can differ by a cent from
  the one confirmed; the payment list has the exact one.
- **An undone cancel** stores the next payment date from Paddle's answer, without waiting for its event.

**Consequence.** If the prorated amount falls under the limit between the preview and the confirmation, the charge can be
a few cents more than shown.

---

## D-203 — Changing, cancelling and checking a Paddle subscription; the payment page's own address

**Date:** 2026-12-23
**Status:** Decided (agent rulings while building M31 tasks 6 to 10). Off until `PAYMENT_PROVIDER=paddle`. Amends D-202.

**In plain words.** Buying more charges the card first and only then takes effect. Using less takes effect at once and
makes the next payment smaller. Cancelling stops the card first. A daily check compares Raseed with Paddle.

**Decision.**

- **Buying more** (a bigger plan, extra users, extra projects). The limits are checked under the company lock and the
  change is written down (`provider_subscriptions.pendingChange`). Paddle then charges the difference or changes nothing
  (`on_payment_failure: prevent_change`), and the change is applied. If the answer is lost, the webhook, the next change
  or the daily check compares what Paddle holds: it finishes the change, or forgets it after 2 minutes. One change at a
  time, and none in the 30 minutes before a renewal, while a payment is overdue or while a cancel is scheduled.
- **Using less** (a smaller plan, fewer add-ons, an archived project). Saved here first; Paddle is told after the commit
  with `do_not_bill`. No refund. A failed call is logged and the daily check tries again. That path can only lower a
  price, never raise one. It takes the same one-at-a-time place as a purchase.
- **Cancelling** asks Paddle first, for every subscription that can still charge the company. If Paddle cannot be reached the answer is 503 and nothing is cancelled. Paid time is
  kept; an overdue subscription ends at once, so that no retry charges the card. A cancel or undo made in Paddle is
  followed here.
- **Refunds** are made in Paddle by the owner. The webhook records them, alerts the owner and shows them in the console
  and on the Billing page. A refund does not end access; cancel as well when it should.
- **`paddle-reconcile`** runs daily (00 UTC). It reports differences and repairs only the two cases above.
- **`tenant:delete` refuses** while the company has a card subscription that has not ended.
- **`/pay` can have its own host** (`PAY_HOST` on the web service, `PADDLE_PAY_ORIGIN` on the API). That host serves the
  checkout page, its files and the public config route, and answers 404 to the rest.

**Not built.** The USD 155 setup fee (it waits for Paddle's answer on its tax category); monthly to yearly in the middle
of a period (cancel, then subscribe again when the period ends); raising the price of existing subscribers (a USD change
in `plan_prices` would reach a subscriber at their next change, so do not make one while Paddle is live).

---

## D-202 — How a Paddle subscription is opened, paid and renewed

**Date:** 2026-12-23
**Status:** Decided (agent rulings while building M31 tasks 3 to 5). Off until `PAYMENT_PROVIDER=paddle`.

**In plain words.** The server creates the payment, a separate page at `/pay` shows Paddle's window, and only Paddle's
signed message turns access on.

**Decision.**

- **Its own services, not the invoice path.** `PaddleCheckoutService` and `PaddleWebhookService` sit beside
  `BillingService`. Paddle is not in `PaymentProviderRegistry`: that seam pays our KES invoices, and Paddle has none.
- **A checkout is recorded before Paddle is called** (an OPEN `provider_transactions` row with our reference). If Paddle
  or the last write fails, a payment that arrives anyway still finds its company.
- **What was paid decides access.** The plan, interval and extra projects are read from the paid items. Anything that is
  not exactly one of our plans plus our add-ons is recorded, marked `PAYMENT_UNAPPLIED` and logged as an error. Extra
  users belong to a project, which Paddle does not know, so a difference is logged, not changed.
- **A period never moves backwards.** A late renewal is recorded and marked unapplied.
- **Unused trial days** are added to the first period in our database first, then at Paddle. If that call fails the
  webhook answers 503 and Paddle's next delivery finishes it; running it again changes nothing.
- **An event we need but cannot read is an error**, so Paddle repeats it, rather than a silent skip.
- **Emails** (amended by D-208: Raseed also writes once when a renewal fails). Paddle, as the seller, sends the receipt and the failed-card emails, so Raseed sends neither. A company
  Paddle charges gets one renewal email, 7 days before ("your card will be charged"), and the read-only one. It gets no
  "please pay" email the day before, no daily grace email, and no notice of a KES price change.
- **`/pay` is its own document** with its own policy; the app's policy is unchanged. The page reads Paddle's public client
  token from `GET /billing/paddle/config`, so one web image works with the sandbox and the live account. Both Paddle
  environments are therefore in its policy.

**Consequences.** The trial-days call happens before the webhook answers, so a slow Paddle can pass its own 5-second
limit; Paddle then repeats the event, which is harmless. A company whose card failed cannot open a second subscription
until Paddle cancels the first; the card-update link comes with the billing page (task 6). Payments, refunds and
unapplied ones are not yet on the platform console: until then they show only in the logs and the audit trail.

---

## D-201 — Paddle is the payment provider and the seller; what the sandbox spike settled

**Date:** 2026-12-23
**Status:** Decided (owner: Paddle, USD, automatic renewal, no M-Pesa, setup fee USD 155, tax added at checkout; agent:
the rulings in `docs/superpowers/plans/2026-12-22-m31-paddle.md` and below). Amends D-052 and D-147. Nothing is built yet.

**In plain words.** Customers will pay Paddle by card. Paddle adds the tax, renews automatically and pays refunds; Raseed
decides who can use what. Real test purchases in Paddle's sandbox answered the plan's open questions.

**Context.** Raseed has no customers yet (owner, 2026-12-23), so nothing has to be migrated or run side by side.

**What the sandbox showed (2026-12-22 and 23).**

1. A basic plan with two extra users for a Kenyan buyer is USD 105.00 plus 16% VAT, USD 121.80.
2. `custom_data` set by our server on the transaction reaches the subscription.
3. The paid events arrive within a second of each other. `transaction.paid` has no subscription id or invoice number;
   `transaction.completed` has both. `subscription.activated` came before it.
4. **The buyer could change the number of extra users on Paddle's page**, because the catalog price allows 1 to 500. An
   inline price on the same product with `quantity` minimum and maximum both set to the bought number removes the
   control. Such a price gets a new id (`type: custom`).
5. The discount box is an account setting and is now off in the sandbox. The email can still be changed on the page.
6. Moving `next_billed_at` with `do_not_bill` keeps unused trial days: no charge, and the current period ends later.
7. After that, an upgrade in the same period prices the new plan for the added days too, but credits only what was paid:
   Basic to Professional cost USD 83.06 before tax, about USD 65 without the four added days.
8. A downgrade with `do_not_bill` made no transaction. Cancel at period end sets `scheduled_change` and clears
   `next_billed_at`; setting `scheduled_change` to null undoes it.
9. The checkout works, bank approval (3-D Secure) included, with `script-src https://cdn.paddle.com`,
   `style-src https://sandbox-cdn.paddle.com` and `frame-src https://sandbox-buy.paddle.com`, and no Paddle entry in
   `connect-src`. Paddle.js also adds inline styles, which that policy blocked. It has Arabic.
10. **A declined renewal still moves the subscription's `current_billing_period` to the new month**, and for about two
    seconds its status is `active` with the new dates. The renewal that was paid sent `subscription.updated` first too.
11. Cancelling a `past_due` subscription immediately also cancelled its unpaid renewal transaction.
12. A refund starts as `pending_approval`, even in the sandbox.
13. The default payment link must be https. The sandbox's is `https://raseedstock.com/pay`, which does not exist yet.

**Decision.**

- Extra users and extra projects are sold with an inline price of fixed quantity. Items are recognised by product id, not
  price id, and access follows the items Paddle reports, never what the browser asked for.
- A company's paid period comes only from the `billing_period` of a `transaction.completed`, or from our own move of the
  first period's end for trial days. A subscription event never sets it (point 10); `parsePaddleEvent` leaves it out.
- Paddle's payments get tables of their own (`provider_subscriptions`, `provider_transactions`, `provider_adjustments`),
  not new columns on `invoices`, `payments` and `payment_refunds`. Paddle issues the invoice, so ours would be a second
  one, and no existing KES total can then read cents of a dollar as shillings.
- Every checkout item is an inline price on a Paddle product, with the amount from our `plan_prices`. Configuration holds
  five product ids, not price ids, so the two price lists cannot drift apart.
- Company matching uses our reference in `custom_data`, never the email, because the buyer can change it.
- The confirmation of an upgrade shows Paddle's own preview amount (point 7). The added days stay.
- `/pay` allows inline styles in its own policy only. The app's policy is unchanged.
- Paystack is removed as soon as Paddle works in the sandbox, not after a month of live renewals.

**Consequences.** Still open: the retry window is a dashboard setting, not yet set to 5 days. The live origins differ from
the sandbox ones and must be checked at launch.

## D-200 — The forced-JIT leg of the sync reference perf test asserts the plan shape and the second JIT run, not the first

**Date:** 2026-12-22
**Status:** Decided (agent, test-only change; M28 list of `docs/raseed-checklists/00-AUDIT-2026-12-22.md`). Amends the
fix of ledger ruling 9 (one untimed JIT statement before the timed snapshot), which it replaces. Pull request
`fix/sync-reference-jit-leg`.

**In plain words.** A CI test kept failing on a timing that says nothing about the app. Nothing changes for a person
using Raseed. The test now checks the thing it was written to catch directly, so it fails on that and not on a slow
runner.

**Context.** `sync-reference.e2e-spec.ts` "2,000 items x 5 projects" times the snapshot a second time with
`jit = on, jit_above_cost = 0` (D-045, B8). It was written after a returnable-issues query that rescanned a LATERAL
sum per issue paid JIT on every rescan (1.6 to 2.8 s). From 2026-12-21 the leg measured 502, 901, 925, 926, 1,094,
1,178 and 1,222 ms in 7 of 9 CI runs (failing at 1,000), against 95 to 248 ms before, while the same runs' real
request stayed 95 to 140 ms. Measured:

- **No per-execution cost.** Two instrumented CI runs on master's snapshot code (dispatch runs of this branch) showed
  every raw query's JIT at 3 to 8 ms total (`Inlining false, Optimization false`: estimated costs are about 6, far
  under `jit_inline_above_cost` and `jit_optimize_above_cost` of 500,000), every plan node run once, and three more
  forced-JIT snapshots in the same backend at 124 to 130 ms. Nothing in the snapshot pays JIT per row.
- **What changed was the order, not the code.** With no timing cache, jest runs the files largest first. M27 grew
  `deadlock-retry.e2e-spec.ts` from 29,559 to 29,909 bytes, past this spec's 29,746, so since M27 the spec runs right
  after it (position 30, not 29). Every slow run had that order; every run before it measured 95 to 178 ms. But two
  runs with that same order measured 134 ms, so the order is correlated, not sufficient: the slow cost is paid once,
  on the first JIT executions in the backend (the LLVM library and the code it pages in, which the one warm-up
  statement covers only in part), and depends on the runner's state at that moment.

**Decision.**

1. The leg asserts the guarded property directly: under forced JIT, `EXPLAIN (ANALYZE, FORMAT JSON)` of each raw query
   the snapshot ran shows no node with more than one loop and no SubPlan (`rescannedNodes`). The old LATERAL form fails
   this on any machine, fast or slow.
2. It runs two forced-JIT snapshots in the same backend and holds the 1,000 ms budget on the second: a per-rescan JIT
   cost is paid on every execution, so the second still fails on it; a one-time cost is not. The first is logged, with
   each raw query's JIT total, so a slow first run stays visible.
3. The warm-up statement is removed (the first run now plays that part).
4. *Alternatives:* raise the budget (hides a real regression up to the new number); mark the leg flaky (the same);
   pin the spec order (fixes this predecessor, not the next one-time cost).

**Consequences.** The leg no longer measures a backend's first JIT cost. Production pools connections, so a backend
pays it once; that is acceptable. A future raw query that joins with a nested loop (several loops on its inner side)
fails (1) on purpose: it is the shape to review for JIT per rescan before it is allowed.

---

## D-199 — Legal texts drafted by an agent without counsel, in English and Arabic, ready for the owner to publish as one version

**Date:** 2026-12-22
**Status:** Decided by the owner's instruction of 2026-12-22: "Legal docs should be drafted by you and put on the site."
Drafted, not published: publishing (`legal:publish`) is the owner's command. Pull request `legal-drafts-2026-12-22`.

**In plain words.**

- **What changes for a person using Raseed:** nothing until the owner publishes. Then `/terms` shows one page with the
  Terms of Service, the Privacy Policy and the Data Processing Agreement, in English or Arabic, with links to jump to
  each part; signup shows the checkbox with a "Read the Privacy Policy" link next to "Read the Terms".
- **What changes for the owner:** run the material command in `docs/legal/publish/2026-12-22/README.md` (30 days'
  notice, chosen 2026-12-22). The owner facts are in (below).
- **What is still owed:** running it, and a lawyer's review whenever one is retained
  (`docs/legal/drafts/REVIEW-2026-12-22.md`).

**Context.** The drafts in `docs/legal/drafts/` were facts sheets with **[counsel]** gaps (M16, D-147). No lawyer is
retained, and the owner chose not to wait for one.

**Decision.**

1. **The texts.** `terms.en.md`, `privacy.en.md` and `dpa.en.md` are rewritten as publishable documents: every former
   **[counsel]** gap drafted (acceptable use, the customer's duties for its users, indemnities, force majeure, the
   liability cap of 12 months' fees with a separate data-protection cap of twice that, governing law and disputes,
   assignment to a future company, a saving clause for the Consumer Protection Act and the Competition Act, the
   cross-references between the three), grounded in the Data Protection Act 2019 and its regulations, the Consumer
   Protection Act 2012, the Computer Misuse and Cybercrimes Act 2018 and the positions of D-147. Owner facts filled:
   setup fee KES 20,000 or the USD equivalent; WhatsApp +254 795 029 950, 08:00 to 17:00 Nairobi time; maintenance
   between 19:00 and 07:00; `info@raseedstock.com`; prices as on the pricing page; Paystack in KES by card and M-Pesa.
   Internal notes (D-numbers, markers, rulings) are out of the bodies. Arabic versions (`*.ar.md`) use the glossary's
   terms (الباقة for a subscription plan, الفترة التجريبية, فترة السماح); each document says the English prevails.
2. **Agent choices a lawyer should check** (listed with the law relied on and the residual risk in
   `docs/legal/drafts/REVIEW-2026-12-22.md`): the 2x data-protection cap; 14 days' notice of a new subprocessor with a
   right to object and cancel; 5 working days to help with a data-subject request; audits once a year on 30 days'
   notice; termination for convenience on 30 days with a pro-rata refund; suspension after 7 days' notice except in
   emergencies.
3. **How they reach the site: one body, three anchored parts, no schema change.** A version row holds one English and
   one Arabic body, and Terms and Privacy already share it (D-161). The bundle body is an introduction plus Parts A, B
   and C. The Markdown renderer gains heading anchors (`# Part B: Privacy Policy {#privacy}` becomes `id="privacy"`)
   and same-page links (`#privacy`); the Terms page scrolls to the anchor in the address once the body has loaded
   (`/terms/<version>#privacy`); signup links the Privacy Policy part. Footer and sidebar keep their one "Terms" link,
   which leads to the page with all three: adding links there would change the visual baselines (`e2e/visual.spec.ts`)
   for no gain.
4. **A guard.** `termsVersionProblems` refuses a body or summary that still contains `[[FILL:`, the mark of an owner
   fact not yet supplied (`TERMS_PLACEHOLDER_MARK`).
5. **Owner answers of 2026-12-22, filled in.** The provider is "Seifeldin Adel Elsayed Hassan Ali, trading as Raseed
   Stock" (in Arabic: the name in Arabic script with the Latin name in parentheses, "Raseed Stock" kept as the trading
   name). There is no postal or physical address: email to `info@raseedstock.com` is the formal channel for every notice,
   and a notice by email takes effect when sent unless the sender gets a delivery failure, in which case it is sent again
   (by us, to another Management User); WhatsApp +254 795 029 950 is for support only. Support is Monday to Friday,
   08:00 to 17:00 Africa/Nairobi, except Kenyan public holidays, with a reply within one business day. The owner read
   and approved the Arabic texts as a native reader on 2026-12-22 (D-029 is met for these texts). No placeholder remains.
6. **The publish choice: material, 30 days' notice** (owner, 2026-12-22). The bundle's README gives the dry-run and
   `--execute` commands: `--version` is the run day, `--effective-at` the run day plus 31 days (a bare date is 00:00
   Nairobi, so day plus 30 falls a few hours short of the CLI's 30 days for any run after midnight). Minor effective now
   was not chosen. The setup service (KES 20,000 or the USD equivalent) covers one walkthrough, one data import and one
   round of corrections within 30 days of payment; more is quoted separately (owner, 2026-12-22; Part A s8.5).

**Consequences.** Raseed can publish its legal texts without a lawyer, at the owner's risk. The top residual risks:
consumer-law exposure of the refund rule and the caps; cross-border transfers without lodged proof of safeguards;
the owner's personal liability while trading as an individual; enforcement against customers outside Kenya; no postal
or physical address, which the ODPC registration and some counterparties may still require (a P.O. Box would do). Checklist 15's document lines and 23's legal-pages line now read "drafted, awaiting
the owner's publish" and stay unticked until the version is live. `docs/runbooks/legal-publish.md` step 1 no longer
says "counsel first". Supersedes, for the texts only, the "counsel first" condition of D-161 and M16 O2's "no Arabic
until the English is approved"; counsel review stays an open owner item (checklist 15, "Legal documents reviewed by
counsel").

---

## D-198 — M27: the owner's answers of 2026-12-22: the setup price, the quiet window, the Arabic read, three emails (invite, maintenance, payment failed) and the support WhatsApp (M27)

**Date:** 2026-12-22
**Status:** Decided. The owner's answers settle D-197's open items and reverse two of its rulings. The plan's rulings
(`docs/superpowers/plans/2026-12-22-m27-owner-answers.md`) and the four build rulings below were made under D-190's
delegation; the owner can reverse any of them. Record: `docs/M27-CLOSEOUT.md`. Pull request #61. Not merged, not
released: both wait for the owner's word.

**The owner's answers, verbatim (2026-12-22).**

> 2
> - setup price is 20,000 KES or USD equivalent
> - anytime between 7pm and 7am Nairobi time
> - done and pass
> - there should be a maintenace email and notification in the app, an invite email should be sent when the owner
>   creates a user with an email and an email should be sent to them to create/ change their password, there should be
>   a failed payment email.
>
> 3. [...] whatsapp numbers are +254795029950 support hours are 8am to 5pm Nairobi time

**In plain words.**

- **What changes for a person using Raseed:** a new user with an email gets an email with a link to set their own
  password; everyone with an email hears of a planned maintenance window before it starts; management hears when a
  payment did not go through; Help & support shows WhatsApp +254 795 029 950, the hours (Monday to Friday, 08:00 to
  17:00 Nairobi time) and a reply within one business day.
- **What changes for the owner of Raseed:** the setup service has a price (KES 20,000 or the dollar equivalent); the
  quiet window for releases and maintenance is 19:00 to 07:00 Nairobi time; setting a maintenance window now emails
  every user, so a test window must never be set on production.
- **Reversed from D-197:** ledger ruling 1 (no invite email, D-011) and ledger ruling 2 (no payment-failed email). D-011
  stands in part: a manager still creates each user, and the temporary password is still issued. M26 plan ruling 7 (an
  announced window still counts against availability) stands.

**Settled.**

1. **The setup price:** KES 20,000, or the US dollar equivalent (`docs/runbooks/setup-service.md`).
2. **The quiet window:** any time between 19:00 and 07:00 Africa/Nairobi (16:00 to 04:00 UTC),
   `docs/runbooks/maintenance-window.md` section 2 and `docs/runbooks/release-qa.md` section A item 3.
3. **The native Arabic read** of the M26 help articles, tips, maintenance banner and welcome email: done and passed
   (owner, 2026-12-22). The M27 Arabic was approved the same day (item 5).
4. **Support:** WhatsApp +254 795 029 950; hours 08:00 to 17:00 Africa/Nairobi. Later the same day: Monday to Friday,
   a reply within one business day, Kenyan public holidays excluded (owner: "Monday to Friday, within 1 business day").
5. **The native Arabic read of the M27 text** (the three emails, the invite dialog and the form note, the support
   hours, the What's new entries): approved by the owner, 2026-12-22.

**Plan rulings (each with its cost if wrong).**

1. Setup allowance, **now the owner's answer (2026-12-22, "1 walkthrough, 1 round of corrections")**: one walkthrough
   (no length set) and one round of corrections; the ruling's one import from one workbook layout and 30 days from
   payment stand. Anything beyond is quoted separately. The dollar price is KES 20,000 at the day's rate on the
   invoice date, rounded up (the agent's ruling). Cost if wrong: a text change in the runbook.
2. The quiet window is not enforced by the API. Cost if wrong: a window set at noon by mistake is not refused; the
   runbook is the only guard.
3. No new job or table: `billing-sweep` reserves `MAINTENANCE` and `PAYMENT_FAILED` rows in `billing_notices` (the
   CHECK widened, migration `20261223100000_m27_notice_kinds`). Cost if wrong: emails wait up to 6 hours for the sweep.
4. Maintenance recipients: every active user with an email, verified or not, in their own language. Cost if wrong: a
   storekeeper gets an email they did not need, or a mistyped address gets one.
5. One maintenance email per company per window, keyed by the start and end instants; only before the start. Cost if
   wrong: a window announced less than 6 hours ahead may get no email; a moved end mails everyone again.
6. The in-app notification is the M26 banner; there is no notification list. Cost if wrong: an inbox is a new feature.
7. The invite is a `password_reset_tokens` row valid 72 hours, single use, digest only, created only with an email and
   an email provider; link `/reset-password?token=...&invite=1`. Cost if wrong: an invite unopened for 3 days lapses
   and the user needs "Forgot password?" or a manager's reset.
8. `POST /users` still answers `temporaryPassword`, plus `invited`; the web shows the invite and keeps the password
   behind a button. Cost if wrong: the manager still sees a password they no longer need.
9. No new audit action: `USER_CREATED`'s `after` gains `invited`; using the link is audited as a reset
   (`USER_PASSWORD_CHANGED`, `RESET_LINK`). Cost if wrong: the audit log does not show when an invite was used as such.
10. No resend route and no new rate limit. Creating users is MANAGEMENT-only and bounded by seats; forgot-password, a
    manager's reset, a password change, a deactivation and an email change void the invite. Cost if wrong: a lost
    invite needs "Forgot password?".
11. Using the invite does not mark the address verified. Cost if wrong: an invited user later asked to verify.
12. Payment-failed emails go to the active MANAGEMENT users with an email, once per attempt (key: the attempt id).
    Cost if wrong: a stores manager who paid is not told.
13. No email for a refusal shown at once (`source = 'INITIATE'`). Cost if wrong: a payer who closed the screen before
    reading the refusal is not told by email.
14. The sweep reads the provider's 48-hour list once per call and records a FAILED outcome (`source = 'VERIFY'`) for
    an attempt with none, at least 1 hour old, on an OPEN invoice, listed as failed or abandoned. A list that cannot be
    read is a warning. Cost if wrong: an abandoned card checkout later finished by the payer is already marked failed;
    the payment is still applied by the webhook, and the email says the invoice is open.
15. Mailed only for the invoice's newest attempt, while the invoice is OPEN, within 3 days. Cost if wrong: a failure
    followed by another failure mails only the second.
16. WhatsApp `254795029950` is the web default; a valid `VITE_SUPPORT_WHATSAPP` wins; shown `+254 795 029 950`.
    Cost if wrong: one constant.
17. The Arabic read is recorded as the owner reported it, with no reader's name.

**Build rulings.**

18. An unsent `MAINTENANCE` or `PAYMENT_FAILED` notice is retried by the sweep (after `NOTICE_RETRY_MS`) only while
    still true: the window still announced and ahead; the failure still mailable. Cost if wrong: a failed send is not
    retried after the window starts.
19. No maintenance email to a cancelled company, and no cancellation email for a removed window. Cost if wrong: a
    cancelled customer with data still in Raseed is not told; a cancelled window is told only on the status page.
20. The landing page's second button is always WhatsApp; the demo-email fallback and its two strings are gone. Cost if
    wrong: a buyer who prefers email uses the footer address.
21. A Kenyan number is grouped `+254 xxx xxx xxx`; any other is shown as `+` and its digits. Cost if wrong: display only.

**Owner answers to D-196's open items (M25; 2026-12-22, "approved": the owner accepted the agent's recommendations).**

- **The initial-JS budget stays 210 KB gzip** (M25 ledger ruling 7, amending D-098).
- **zod 4 stays.**
- **Lighthouse stays manual** (D-175); the Playwright layout-shift check is accepted in its place. This closes D-190
  part 4's M25 line ("a Lighthouse job").
- **SBOM artifacts** that anyone signed in to GitHub can download while the repository is public are acceptable.
- **`express` is an `apps/api` devDependency pinned at 4.22.3** (the version `pnpm.overrides` uses);
  `pino-options.test.ts` imports it. Its knip ignore is removed (`knip.jsonc`).
- **Accepted as Amended** (the 2026-12-18 audit's extra items): the font fallbacks and the IndexedDB lookups.
- **The item card's cut-off Actions column** (desktop, 1280 px) stays deferred to a later milestone; fixing it changes
  that screenshot baseline.

**Fix-wave rulings (after an independent whole-branch review: no Critical or Important findings).**

22. **A card attempt is marked failed from the provider list only once it is 24 hours old** (an M-Pesa one after an
    hour; one with no method, made before M15, is treated as a card). A card checkout can still be completed on the
    same reference after a declined card or an abandoned session, and a FAILED row releases the pay hold, so marking it
    early could tell the payer "no payment was recorded" wrongly and let a second attempt charge them twice
    (`settleMs` in `apps/api/src/jobs/payment-failed.ts`). Amends plan ruling 14. Cost if wrong: a card failure nobody
    watched is mailed a day late.
23. **A reference the list shows as paid or reversed is never marked failed**, even if it is also listed failed
    (`failedReferences`). Cost if wrong: none; money moved on it. A webhook payment after a FAILED outcome still makes
    the invoice PAID (`payments.e2e-spec.ts`, "a VERIFY failure, then the charge.success webhook").
24. **The invite goes to an address the manager typed and nobody verified.** The add-user form says so under the email
    field ("whoever reads this mailbox can sign in as this user"), and the invited dialog and the roles help article say
    that correcting the email or deactivating the user cancels the link (both already void reset links,
    `UsersService.voidResetLinks`). No new UI. Cost if wrong: a typo still hands a 72-hour link to the typed mailbox's
    owner until the manager notices.

**Not done, the owner's:** whether Paystack card
payments from Egypt and Turkey go through once the account is live (a Paystack question, not a code one); going live
on Paystack.

---

## D-197 — M26: help and growth: a public help centre, contextual help, What's new, a welcome email, the signup source, the sync issue rate, a planned-maintenance notice and two runbooks (M26)

**Date:** 2026-12-20
**Status:** Decided. D-190 part 4 set the scope (the M26 line). The four owner answers of 2026-12-20, the plan's nine
rulings (`docs/superpowers/plans/2026-12-20-m26-help-and-growth.md`) and the controller's `Ruling` lines in the SDD
ledger (`.superpowers/sdd/2026-12-20-m26-help-and-growth/progress.md`) were made under D-190's delegation, and the owner
can reverse any plan or ledger ruling. Record: `docs/M26-CLOSEOUT.md`. Pull request #57. Not merged, not released: both
wait for the owner's word.

**In plain words.**

- **What changes for a person using Raseed:** a help centre anyone with the link can read, in English and Arabic, with
  a search box, ten articles and a "What's new" page; a small "?" beside average cost, price pending and in transit,
  with a "Learn more" link; an optional "How did you hear about us?" question when signing up; a welcome email after
  the owner verifies their address; and, when the owner of Raseed announces one, a dismissible bar that says when
  maintenance is planned.
- **What changes for the owner of Raseed:** the platform console's Metrics page counts signups by source and shows the
  share of offline-queue commands the server refused; two runbooks say how to announce a maintenance window and how to
  set up a new customer; the quiet hours, the setup service's price and a native reading of the Arabic articles are the
  owner's to decide (below).
- **What is still owed:** the owner's word on those three, and on when to merge and release (`docs/M26-CLOSEOUT.md`
  "Owed to you").

**What it amends or supersedes** (each earlier entry was read before this was written):

- **Builds on D-177.** The help centre is public and not indexed: `/help` is not in `INDEXABLE_PATHS`
  (`apps/web/src/seo/site.ts`), so the web server still answers it `noindex`; `scripts/ci/web-image-smoke.sh` now
  checks `/help` and `/help/faq` for it.
- **Builds on D-011.** Users are created by a manager, not invited, so no invite email exists to build.
- **Builds on D-138 and D-170.** The notice is not a drain: a normal release still needs no window. The metrics are
  counts only, as D-170 set (`docs/analytics-events.md`).
- **Does not amend `docs/SLO.md`.** An announced window still counts against the 99.5% target (plan ruling 7).
- **Does not touch `GET /legal/status` or `CLIENT_LEVEL`** (stays 2). The new fields are additive
  (`docs/API-CHANGELOG.md` "M26").

**Decision: what was built** (D-190 part 4's M26 line, item by item).

1. **A public help centre** (`apps/web/src/routes/Help.tsx`; routes `/help` and `/help/:slug` in `App.tsx`; owner
   answer 1). Ten articles per language, plus a search box: `HELP_SLUGS`, `loadArticles` and `filterArticles` in
   `apps/web/src/help/articles.ts`; the Markdown files are `apps/web/src/help/content/{en,ar}/*.md`, rendered by the
   existing `Markdown` component. A title match ranks before a body match, and Arabic letters, hamza forms, diacritics
   and digits are folded through the shared `searchFold`. No match shows an empty state that is announced. **The
   content is one lazy chunk per language, never a locale namespace** (the locale chunk loads at start, and the initial
   JS has about 4 KB of headroom under 210 KB: it measured 205.94 KB after Task 4). The page is a public route, not
   `offlineOk`-gated: the service worker precaches its chunk, so it opens offline (plan ruling 8). It is linked from
   the Help & support dialog (`SupportDialog.tsx`).
2. **Contextual help** (`HelpTip`, `apps/web/src/components/ui/HelpTip.tsx`): a "?" button with `aria-expanded`, an
   in-flow note with `role="note"` and a "Learn more" link. Three placements: `ItemCard.tsx` beside average cost and
   beside the price-pending state (both link to `/help/valuation`) and `Transfers.tsx`, once under the page header,
   for in transit (links to `/help/transfers`). Not on the dashboard tile: a `StatTile` is a `Link`, and a button
   inside a link is invalid (ledger ruling 7).
3. **What's new** is one hand-written article per language, `whats-new.md` (plan ruling 3), linked from the Help &
   support dialog. It is not generated from `pnpm release:notes` (English, developer-facing) and has no unread badge.
   `docs/runbooks/release-qa.md` section A asks for an entry before a release users will notice, and the quarterly
   `help-review` (`docs/operations-calendar.md`) keeps the articles true.
4. **The welcome email** (`welcomeEmail`, `apps/api/src/email/templates.ts`), sent once from `AuthService.verifyEmail`
   to the **signup owner** only (owner answer 3): when the user verifying is the company's owner and the address
   verified is the one the company signed up with (`companies."signupEmailKey"`). A second valid link, a manager's
   address, a changed address and an unset email provider send none. It carries the getting-started guide's five steps, in the
   guide's order (the company settings first, so the owner sees the currency before a first receipt locks it), and a
   link to `/help/getting-started`, in the user's language, and is delivered through `AuthService.deliver` like the
   verification email, so a failed send is logged and never changes the answer.
5. **The signup source** (owner answer 2). `signupSchema.signupSource` is optional, one of `SEARCH`, `SOCIAL`,
   `REFERRAL`, `SALES`, `OTHER` (`SIGNUP_SOURCES`, `packages/shared/src/signup-source.ts`), asked on `Signup.tsx`
   ("How did you hear about us? (optional)", with "Prefer not to say"). It is stored in `companies."signupSource"`
   (`VARCHAR(20)`, nullable, never backfilled, migration `20261222100000_m26_signup_source`) and counted per signup
   week as `signupsBySource`: a strict object with all six keys, `UNKNOWN` for none given, so companies that signed up
   before M26 count under `UNKNOWN`. It is not personal data (`docs/privacy/data-inventory.md`).
6. **The sync issue rate.** `company_activity_weeks` gains `syncApplied` and `syncRejected` (`INTEGER NOT NULL DEFAULT
   0`, migration `20261222110000_m26_sync_outcomes`). `SyncService.recordOutcomes` adds each batch's counts after the
   `sync batch` log line, **outside every command's transaction**, in one statement of its own
   (`INSERT ... ON CONFLICT DO UPDATE` as the app role, so row-level security holds); a failure is logged by class and
   swallowed, so the sync answer never changes. `countOutcomes` (`apps/api/src/sync/sync-outcomes.ts`) counts APPLIED
   and REJECTED, and leaves out DUPLICATE and `SUBSCRIPTION_READ_ONLY` (plan ruling 4). A company on
   `JOBS_SKIP_COMPANY_IDS` gets no row. The metrics answer adds `syncApplied`, `syncRejected` and `syncIssueRate`
   (`syncRejected / (syncApplied + syncRejected)`, null when neither happened); `MetricsRollupJob` never writes the
   sync columns, and a week row the sync route made before the rollup ran (null `status`) takes the rollup's snapshot on
   its next run. **Cost, said here as ledger Task 6 minor 7 asked:** each non-empty batch costs one more pooled
   transaction (a tenant session, one `SELECT` of the company's time zone, one upsert), awaited before the response
   returns.
7. **The planned-maintenance notice** (owner answer 4; plan ruling 5). Two optional API variables,
   `MAINTENANCE_STARTS_AT` and `MAINTENANCE_ENDS_AT` (`apps/api/src/config/env.ts`, `docs/INFRASTRUCTURE.md` section 3):
   ISO 8601 with an offset or `Z`, both or neither, the end after the start, or **the API refuses to boot**. `GET /me`
   carries `maintenance: { startsAt, endsAt } | null` (`maintenanceNotice()`, `apps/api/src/me/maintenance.ts`: null
   when unset and from the end instant on; there is no earlier cut-off). Every signed-in client already re-reads `/me`
   (on load, when the tab becomes visible, when the device comes back online and every 5 minutes), so no new request
   exists. `apps/web/src/components/MaintenanceBanner.tsx` shows it to every signed-in user as a `role="status"`
   region (not the kit `Alert`, which is `role="alert"`: ledger ruling 10), with its own text before and after the
   start (a window crossing midnight shows both dates), times in the company's zone with Western digits, and a
   dismiss button whose choice is kept on the device for that start instant. **It is a notice, not a switch:** nothing
   stops the app at the start and nothing brings it back at the end. **An announced window still counts against
   availability** (plan ruling 7): the 99.5% target is measured by the "API ready" monitor, which does not know a window
   was announced, and `docs/SLO.md` is not amended.
8. **Two runbooks.** `docs/runbooks/maintenance-window.md` (when a window is needed, 48 hours' notice, the two
   variables, the status page, what users see, afterwards) and `docs/runbooks/setup-service.md` (the setup service
   from first message to sign-off and the first month, with and without migration; it says plainly that `pilot:migrate`
   reads the pilot customer's workbook layout only). A Railway dashboard variable change is staged until **Deploy** is
   pressed on the changes bar (`docs/DEPLOY-RAILWAY.md` section 11); both the announcing and the clearing steps say so.
9. **Emails ruled out.** **No invite email** (D-011; plan ruling 2). **No payment-failed email:** Paystack sends no
   failed-charge event (`PaystackProvider.parseWebhook` accepts only `charge.success`), so no server-side trigger
   exists, and a failure is seen only by the user watching the pay panel, who reads it on screen (plan ruling 1). The
   renewal, grace and read-only emails remain the dunning. No SMS or WhatsApp channel (unchanged, still open).
10. **The reporting rule is unchanged.** `computeMetrics` still counts a company as reporting when it has a rollup row
    for the week, and a null status is already legal there. The advisor proposed "status is not null"; ledger ruling 6
    declined it (below).
11. **The records and checks.** Checklists 20 to 24 and `00-AUDIT.md` carry the M26 evidence; `docs/analytics-events.md`,
    `docs/THREAT-MODEL.md`, `docs/privacy/data-inventory.md` and `docs/INFRASTRUCTURE.md` say what changed;
    `docs/operations-calendar.md` gains the quarterly `help-review` row; `e2e/a11y.spec.ts` (help centre, open tip,
    banner, in both languages) and `e2e/mobile-storekeeper.spec.ts` (the phone help step) cover the screens, with
    `e2e/helpers/help-articles.ts` reading article titles from the Markdown; eight screenshot baselines (the four
    `item-card-*` and four `signup-*` PNGs) were deleted and came back from CI's `visual-snapshots` artifacts
    (`docs/runbooks/visual-baselines.md`).

**The owner's answers (2026-12-20), all four as recommended:**

1. The help centre is **public and not indexed**: anyone with the link reads `/help`; search engines stay blocked (D-177).
2. Signup source is **optional**: search engine, social media, friend or colleague, sales contact, other.
3. Of the missing emails, **only the welcome** is built, sent once after the owner verifies their email.
4. The maintenance notice is shown to **every signed-in user**; each can dismiss it.

**The plan's rulings** (verbatim; each reversible):

1. No payment-failed email: Paystack sends no failed-charge event (`PaystackProvider.parseWebhook` accepts only
   `charge.success`), and a failure is seen only by the user watching the pay panel.
2. No invite email (D-011: users are created, not invited).
3. What's new is one hand-written help article per language (`whats-new`), not generated from `pnpm release:notes`,
   which is English and developer-facing. No unread badge.
4. The sync counters are two columns on `company_activity_weeks`; no new table. `SUBSCRIPTION_READ_ONLY` rejections
   and duplicates are not counted (the client resends the first; the second changed nothing).
5. The maintenance notice is set by two API environment variables; no table, no console screen, no email.
6. `companies."signupSource"` has no CHECK constraint: zod validates, and a new source needs no migration.
7. An announced maintenance window still counts against availability (`docs/SLO.md` is not amended).
8. The help page is not `offlineOk`-gated: it is a public route whose chunk the service worker precaches, so it opens
   offline without a rule.
9. One local web build is allowed in Tasks 2 and 4 to read the bundle figures (`check-bundle-size.mjs`); no test suite
   that CI runs is run locally.

*Costs if wrong:* 1 one template and a send in `recordOutcome`; 2 one template and a user-invite flow (a change of
D-011); 3 a generator and a locale of release notes; 4 a table and a write path for the counters; 5 a table and a
console screen; 6 a CHECK and a migration per new source; 7 an exclusion list in the availability figure and an
amendment of `docs/SLO.md`; 8 an `offlineOk` flag on two routes; 9 none.

**The ledger's rulings** (verbatim, in the order the ledger records them; each reversible by the owner). Where the
ledger line has no cost, the cost added by these records is marked:

- Ruling 1: a payment-failed email is not built. No server-side trigger exists (Paystack sends no failed-charge event;
  a failure is seen only by the user watching the pay panel, who reads it on screen). The renewal, grace and read-only
  emails remain the dunning. Cost if wrong: one template and a send in `recordOutcome`.
- Ruling 2: an invite email is not built (D-011: users are created with a temporary password, not invited). *Cost if
  wrong (added):* one template, and the invite flow D-011 rules out.
- Ruling 3: What's new is hand-written, in both languages; `pnpm release:notes` is not its source. *Cost if wrong
  (added):* a generator that writes Arabic, or a release-notes source in both languages.
- Ruling 4: the sync counters live on `company_activity_weeks` (two columns), written by the sync route; no new table.
  `SUBSCRIPTION_READ_ONLY` rejections are not counted (the client resends them). *Cost if wrong (added):* a table, or
  a count of those rejections, which would double-count every command the client resends after payment.
- Ruling 5: the maintenance notice comes from two API env vars and rides `GET /me`; no table, no console screen.
  *Cost if wrong (added):* a table and a console screen; the `/me` field stays.
- Ruling 6: the reporting rule in `computeMetrics` is NOT changed to "status is not null" (the advisor's proposal) — a
  null status is already legal and counted, and a sync-created row only lags the rollup by a day, as every current-week
  figure does — if wrong, `reportingCompanies` over-counts by companies that synced since the last rollup, for a day.
- Ruling 7: the in-transit tip sits on Transfers, not the dashboard — avoids a button inside a link and four dashboard
  baselines — if wrong, one `help` slot on `StatTile` and four baselines.
- Ruling 8: the reviewer's Minor "a press on the note's link in Safari closes the note before the click" is fixed now,
  not parked — on iPhones a tap does not focus a link, so "Learn more" could be dead for phone users — if wrong, one
  small commit.
- Ruling 9: tasks run 1, 2, 5, then 3, 4, 6, 7 … where a review is running, the next implementer is the next task that
  shares no file with the diff under review (Task 5 overlaps Task 2's review; Task 3 shares articles.test.ts, Task 4
  shares common.json) — saves a review's wall time per task — if wrong, a fix round waits for the overlapping
  implementer to finish. Never two writers at once.
- Ruling 10: the finding stands against the plan's "kit Alert": the banner becomes role="status", built like the other
  shell banners. Why: the plan named Alert for looks, not for urgency; an assertive routine notice is an accessibility
  defect. Cost if wrong: one small component restyle.
- Ruling 11: the e2e mutation checks the reviewer asks for cannot run locally (owner rule: database suites run only in
  CI). The cases are made discriminating by construction and the implementer argues each from the code; the unit
  mutations do run locally. Cost if wrong: an e2e case that still cannot fail, caught only by the final review.
- Ruling 12: the final review runs on opus, not the session's own model. Why: the weekly usage limit stood at 94% and a
  560 KB diff on the top model could stop the milestone mid-review. Cost if wrong: a seam defect a stronger reviewer
  would have caught reaches the owner's merge decision.
- Ruling 13: Task 10's fix round is folded into the final review's single fix wave. Why: the same five documents must be
  edited again for the final review and CI results; one writer, one pass. Cost if wrong: none to the code; the records
  stay wrong for one more step.
- Ruling 14: the three tenancy tests are fixed in the test, not the product: the caller's own company_activity_weeks is
  left out of its before/after comparison; tenant B's comparison stays complete. Why: counting a caller's own refused
  commands is the feature (D-197); the invariant that matters is nothing changes in another tenant. Cost if wrong: a
  refused request that should leave no trace keeps writing one counter row in the caller's own company.
- Ruling 15: the tenancy tests leave out A's whole company_activity_weeks table, not only its syncRejected column:
  stands; no request path writes that table's other columns, and tenant B's comparison is whole. Cost if wrong: a future
  probe that wrongly changes A's own week row goes unseen by these three tests.
- Ruling 16: the tight tip button's overlap with the average-cost value is judged on run 2's screenshots before the
  item-card baselines are accepted. Outcome: the screenshots show the tile lined up; baselines accepted. Still not seen:
  the open tip, and whether the closed button's lower 14 px, which overlaps the top of the value, feels wrong to tap.
  Cost if wrong: a slightly awkward tap target on one figure.
- Ruling 17: D-197 calls API-first "a tidy-up, not a requirement": stands; true since Metrics.tsx now degrades. Cost if
  wrong: none beyond a dashed cell during a deploy.
- Ruling 18: left as they are: the plan still quotes the old welcome-email subject (a historical record); the Arabic
  subject test only bans the word for three. Cost if wrong: none.

**What the owner must decide** (the runbooks and checklists invent none of these):

1. **The setup service's price and any allowance of the owner's time** (hours of walkthrough, rounds of corrections).
   `docs/runbooks/setup-service.md` quotes the customer only what the owner has decided
   (`docs/raseed-checklists/00-OWNER-ACTIONS.md` section 3).
2. **Which hours are the quiet window** for a maintenance window, in the customers' time zone
   (`00-OWNER-ACTIONS.md` section 6; `docs/runbooks/maintenance-window.md` section 2).
3. **A native read of the Arabic articles**, the Arabic tip strings and the welcome email's Arabic
   (`00-OWNER-ACTIONS.md` section 6). The glossary terms were used, but no native reader has seen the prose.

Still the owner's, unchanged: the WhatsApp support number and the support hours (they go in `SupportDialog` when
chosen), role guides and videos.

**Consequences.**

- Release the API first, then the web (`docs/DEPLOY-RAILWAY.md` section 5). `platformMetricsWeekSchema` is strict, but it
  constrains only the API's output and its tests; the console casts the answer and never parses it. An old console works
  with the new API. The new console's Metrics page threw against an API without `signupsBySource` and the sync keys; it
  now reads them defensively (zeros and dashes), so the order is a tidy-up, not a requirement.
  Two expand-only migrations apply first; the previous release's API runs on both.
- A new source needs a code in `SIGNUP_SOURCES`, text in both languages and a key in `signupsBySource`, and no
  migration (plan ruling 6).
- Help content grows the one lazy chunk per language. At ten articles each chunk is about 2 KB; if the content needs
  images or outgrows ten articles, move it out of the bundle before the 100 KB lazy limit is near.
- A user-visible release now needs a `whats-new.md` entry in both languages (release-qa section A).

---

## D-196 — M25: CI and quality: zod 4 with a 210 KB initial-JS budget, knip, release notes, SBOMs, a fresh-clone job, a phone project, layout shift and screenshot comparison (M25)

**Date:** 2026-12-20
**Status:** Decided. D-190 part 4 set the scope. The plan's eight rulings
(`docs/superpowers/plans/2026-12-19-m25-ci-and-quality.md`) and the controller's `Ruling:` lines in the SDD ledger
(`.superpowers/sdd/2026-12-19-m25-ci-and-quality/progress.md`) were made under D-190's delegation, and the owner can
reverse any of them. Record: `docs/M25-CLOSEOUT.md`. Pull request #56. Not merged, not released: both wait for the
owner's word.

**In plain words.**

- **What changes for a person using Raseed:** nothing on screen. The first load of the app fetches about 14 KB more
  (gzip), because zod 4 is bigger than zod 3 in the browser; the service worker caches it after that. A form's
  validation messages are the same. A few validation codes inside an error body have new names (zod 4's), and a few
  extreme inputs are reported differently (the list is under "Accepted zod 4 differences" below).
- **What changes for the people building it:** CI now also checks that every read route has an EXPLAIN entry, that no
  export or file is unused (knip, in `pnpm lint`), that the README's setup commands still bring the app up on a clean
  machine, that a storekeeper's phone journey works, and that four key loads do not shift their layout; and it
  compares 28 screenshots of seven key screens with baselines committed from CI. Each production image gets a software
  bill of materials, and release notes come from commit subjects.
- **What is still owed:** the owner's yes or no on the budget raise (item 6), on the Lighthouse job (ruling 1) and on
  the zod 4 move as a whole (`docs/M25-CLOSEOUT.md` "Owed to you"); the CI figures are recorded in
  `docs/M25-CLOSEOUT.md` "CI evidence".

**What it amends or supersedes** (each earlier entry was read before this was written):

- **Amends D-098** ("a JS budget of 200 KB initial / 100 KB per lazy chunk"): the initial-JS budget is **210 KB gzip**.
  The 100 KB per lazy chunk does not move. D-098 carries an update note.
- **Supersedes D-175 on release notes.** D-175 said release notes "stay hand-written ... nothing generates them from
  commit messages" (pending owner confirmation). D-190 part 4 listed "release notes from commits" for M25, so they are
  generated now (item 9). The close-outs and `docs/API-CHANGELOG.md` still carry the hand-written account.
- **Does not amend D-175 on Lighthouse.** Lighthouse stays manual (ruling 1). D-190 part 4 lists "a Lighthouse job"
  for M25; that line is **not closed**. Layout shift is measured in the browser suite instead, and the job waits for
  the owner's word.
- **Settles D-195's correction to M23-b:** the two `docNo` expression indexes are dropped (item 2). D-193's update note
  stands as history.
- **D-092:** the audit ignore list is empty since zod 4 (the note under D-092 says so).

**Decision: what was built.**

1. **The upgrade fixture, rewritten for `release-2026-12-19`** (`apps/api/test/fixtures/upgrade/release-fixture.sql`,
   `release-fixture-check.sql`, `scripts/ci/upgrade-from-release.sh`). It matches that release's schema (54
   migrations) and holds a row in every one of its 42 tables, including `ledger_checkpoints` with the balance's
   `"checkpointStamp"` equal to its `"updatedAt"`. The old `item_balances` value 50500.00 was wrong by the replay rule
   (`balanceOf`) and is 45500.00 now.
2. **The two M23-b `docNo` indexes are dropped** (migration `20261221100000_m25_drop_docno_search_indexes`: two plain
   `DROP INDEX IF EXISTS`, for `movements_companyId_docNo_search_idx` and `transfers_companyId_docNo_search_idx`).
   D-195 found that under row-level security `lower("docNo") LIKE ...` cannot be an index condition, because `lower()`
   and `textlike` are not leakproof, so the planner never used them for the app. The queries moved, byte for byte,
   into `transfersQuery` and `movementsQuery` in `apps/api/src/search/search.service.ts`.
   `apps/api/test/schema-indexes.e2e-spec.ts` "document-number search under RLS (M25 Task 2)" recreates the indexes in
   a rolled-back transaction and shows, as `raseed_app` with custom and generic plans, that the plan filters on
   `lower(` and never uses them in an index condition; one more case reads `pg_indexes` and fails if either index
   exists. The migration is contract-only on indexes no code names, so the previous release's API runs on it.
3. **`valuation:recompute` finds a stale stored movement cost** (`compareMovements`, exported from
   `apps/api/src/jobs/ledger-reconcile.ts` and shared with the reconcile job; `staleMovements` in
   `apps/api/scripts/valuation-recompute.ts`). A ledger whose balance and checkpoints agree but whose stored movement
   cost differs from the replay is listed and, with `--execute`, repaired. This pays the M24 deferred item.
4. **CI knows every GET route has an EXPLAIN entry.** `apps/api/test/fixtures/explain-routes.ts` holds `EXPLAIN_ROUTES`
   (40 routes with a source in the perf spec) and `EXPLAIN_EXEMPT` (18 with a reason): 58 GET routes, each in exactly
   one list. `apps/api/test/validation-coverage.e2e-spec.ts` fails on a route in neither, and on a stale entry, with
   the hint "add a source to test/perf/load.e2e-spec.ts or an exemption with its reason". The opt-in perf spec asserts
   its own sources equal `EXPLAIN_ROUTES`.
5. **zod 4.6.7** replaces 3.25.76 in `packages/shared` and `apps/api` (pinned exactly; the web gets it through
   `@raseed/shared`), which clears `GHSA-mrhx-c7xc-m3w5` and empties `pnpm.auditConfig`. `import { z } from 'zod'`
   stays. Before the bump, `packages/shared/src/schemas/zod4-contract.test.ts` and `apps/api/src/config/env.test.ts`
   pinned zod 3's answers (paths and codes); they pass on zod 4 unchanged, apart from the renamed codes mapped in one
   place (`RENAMED`). What had to be restored to keep zod 3's behaviour:
   - **Offset date-times.** zod 4's `.datetime({ offset: true })` needs seconds and `+HH:MM`. `offsetDateTime()` in
     `packages/shared/src/schemas/movement.ts` uses zod 3's own regex, so `occurredAt`, the sync envelope's `createdAt`
     and the platform's `paidAt` accept what they accepted (`+0300`, no seconds).
   - **An absent `z.unknown()` key** is refused by zod 4. `syncCommandSchema.payload` and
     `correctMovementSchema.replacement` are `z.unknown().optional()`, so a command with no payload fails alone, not
     the whole batch.
   - **A custom-field key over 100 characters** is `too_big` on that key again (a check in `customFieldsSchema`'s
     `superRefine`).
   - **`required_error`** is gone: `signupEmailField` uses an `error` function that gives `EMAIL_REQUIRED` for a
     missing value.
   - **`new ZodError()` is not an `Error` in zod 4:** `apps/api/src/movements/corrections.service.ts` throws
     `ZodRealError`, pinned by `corrections.service.test.ts`.
   - **jitless for every consumer of `packages/shared`.** zod 4 probes for `new Function` when the first `z.object` is
     built and compiles object parsers with it. The web's Content-Security-Policy has no `'unsafe-eval'`
     (`apps/web/security-headers.ts`), so the probe alone was a violation (CI run 50518517325: about 45 browser tests
     failed on "script-src blocked eval"). `packages/shared/src/zod-config.ts` calls `z.config({ jitless: true })`,
     and `packages/shared/src/index.ts` imports it as its first statement, before any schema is built; so the browser
     never attempts eval. `apps/web/src/zodConfig.test.ts` pins it. The API loses only the compiled object parser:
     about 0.7 microseconds per object parse, measured by the re-review. `apps/web` has no `zod` dependency of its own,
     so a web-only switch would have needed one, or zod's internal global.
   - **`{ abort: true }` on every check that precedes a `.transform`.** In zod 3 a failed check in a field that ends in
     a transform stopped the object's `.refine`; zod 4 runs the refine on the untransformed value and adds an issue
     (CI run 50518517325: the empty item form said 4 problems, not 3, in `ItemForm.test.tsx`). The sites:
     `packages/shared/src/schemas/catalog.ts` (`optionalName`, `clearableName`, `codeField`), `movement.ts`
     (`instant`, so every `occurredAt`), `custom-fields.ts` (`labelField`, `updateLabelField`), `m3a.ts`
     (`hiddenIssueFields`), `auth.ts` (`loginSchema.identifier`, `totpCodeField`), `platform.ts` (`totpCode`), and the
     API's `TRUST_PROXY` in `apps/api/src/config/env.ts`. Pinned by the contract test's describe "a failed check
     before a transform skips the object's refines" and an `env.test.ts` case; each fails with its fix reverted. **This
     is the house rule for new schemas:** a check before `.transform` takes `{ abort: true }`.
   - **A provider's whole number never uses `.int()`.** zod 4's `.int()` refuses integers past 2^53, which zod 3
     accepted. A Paystack `charge.success` webhook whose transaction id is past 2^53 was dropped (`parseWebhook`
     returned null), against D-052, which requires such ids to be accepted; a dropped `charge.success` leaves a paid
     invoice unpaid. The existing unit test `paystack.provider.test.ts` "a transaction id past 2^53" caught it, in CI
     run 50561788055, the first run in which the API unit suite ran on zod 4. `wholeNumber()` in
     `apps/api/src/billing/providers/payment-provider.ts` (`z.number().refine(Number.isInteger)`) replaces every
     provider `.int()`: the Paystack webhook's `data.id` and `data.amount`, the transaction list's `meta.pageCount`
     and `meta.total`, and the fake provider's `amountKes`. Pinned in `paystack.provider.test.ts` "whole numbers of any
     size are read, as on zod 3, and a fraction is not" and in `fake.provider.test.ts`; each fails with `.int()` put
     back. **The rule:** a number from a provider or any third party is read with `wholeNumber()`, never `.int()`. Our
     own request integers keep `.int()`: each has a `.max()`, so the 2^53 refusal cannot reach a real value.
   - Ids: zod 4's `.uuid()` checks version and variant bits; zod 3's took any 8-4-4-4-12 hex. Keys the server made
     (route params, foreign keys in bodies) stay on `.uuid()`: the database makes them as v4. **Corrected after the
     final review:** an id the device makes was not RFC-shaped everywhere. Where `crypto.randomUUID` is missing (any
     plain-http origin, such as a phone on a site LAN), `newId()` in `apps/web/src/auth/deviceId.ts` made 16 random
     bytes with no version or variant bits, and zod 4 refused about 7 in 8 of them, so online saves failed their
     `clientCommandId` and a sync batch holding such a command id was refused whole. The fallback now sets the v4 bits,
     and the ids a device makes and the server only stores and compares (`clientCommandId`, the sync command `id`) are
     `clientMadeId` (`z.guid()`, zod 3's shape) in `packages/shared/src/schemas/movement.ts`. Devices in the field
     may already hold queued ids from the old fallback, and refusing them would strand the queue. Their columns are
     VARCHAR(64). Device ids were never uuid-checked. Pinned in `zod4-contract.test.ts` "ids a device makes keep the
     zod 3 shape" and `deviceId.test.ts`. Emails: zod 3 and zod 4 agree on
     every address pinned (25) and compared (45).
6. **The initial-JS budget moves from 200 to 210 KB gzip** (`INITIAL_LIMIT` in `apps/web/scripts/check-bundle-size.mjs`,
   amending D-098). zod 4.6.7 took the initial JS from 191.86 KB to 205.93 KB (+14.07 KB, all in the entry chunk);
   after the jitless fix it measures **205.65 KB**, so the headroom is 4.35 KB. Why it cannot be split away:
   `v4/classic/schemas.js` statically imports zod's JSON-schema code (`to-json-schema.js`, `json-schema-processors.js`,
   about 16 KB of per-module gzip with `registries.js` and `doc.js`) and installs a memoiser (`memoizer.js`, 3.6 KB),
   and every schema type wires them in at construction, so the bundler cannot tree-shake them; the app never calls
   `toJSONSchema`. A one-schema bundle is 29,111 B gzip on zod 4 against 14,632 B on zod 3, the same gap. The import
   form and the module resolution were ruled out by measurement (shared is already bundled from source as ESM; only
   the English locale is in the chunk). **The lazy-chunk limit of 100 KB does not move** (the largest is `ar`, 37.18
   KB). *Alternatives set aside:* stay on zod 3, which is end of line, with the advisory open; stub zod's JSON-schema
   modules through a resolve alias (fragile across releases, and it changes runtime: `maxLength` and the format
   getters read that code); `zod/mini`, or load validation lazily in every form (a rewrite of the forms). *Cost if
   wrong:* 14.07 KB gzip on a first load. *To reverse:* revert the zod 4 commits (`build(deps): zod 4 (clears
   GHSA-mrhx-c7xc-m3w5)` and its four fixes), at the price of staying on zod 3 with `GHSA-mrhx-c7xc-m3w5` open and
   ignored again.
7. **knip in the root lint.** knip 6.57.0 is a root devDependency (ISC, no install script), run by `pnpm lint:unused`,
   which `pnpm lint` runs, so CI's `check` job runs it with no workflow edit. Config choices in `knip.jsonc`:
   - `.jsonc`, with a comment giving the reason beside every entry pattern and ignore (knip rejects unknown keys, so
     `"//"` keys are not possible);
   - every issue type is an error; nothing is a warning;
   - `ignoreExportsUsedInFile: true`: about 110 exports used only in their own file are not reported (stripping the
     keyword would be churn); an export nothing uses fails;
   - per-workspace entries (root scripts and `e2e/`, the API's `main.ts`, CLIs, configs and tests, the web's
     `main.tsx`, scripts and tests, shared's tests); `packages/shared/src/index.ts` is an entry through its
     `package.json`, so the barrel's own exports are never reported;
   - ignores: `web-vitals` (resolved by a string in `scripts/perf/inp-trace.mjs`), `@nestjs/schematics` (named by
     `nest-cli.json`), `express` in `apps/api` (an owner item, see the close-out) and the exports of
     `apps/web/src/pwa/unsavedChanges.tsx` (docs cite the re-export there).
   The first run removed one unused export (`IMPORT_ISSUE_CODES`) and four unused types (`ProjectUsage`, `SeatUsage`,
   `StockBalance`, `CardRowActions`) and found no unused file.
8. **`pnpm dedupe` once, then quarterly; not a CI gate.** One run changed 43 package names in `pnpm-lock.yaml` (names
   with more than one version 189 to 147; patch and minor moves only; held versions, overrides and importers
   unchanged). `pnpm dedupe --check` joins the quarterly review (calendar row `dedupe-check`, first due 2027-03-01;
   `docs/runbooks/ops-review.md` "Quarterly" 8; checklist 24). Not a gate: it takes about 8 minutes, is network-bound,
   and a transitive release anywhere would turn unrelated pull requests red.
9. **Release notes from commits.** `scripts/ops/release-notes.mjs` (`pnpm release:notes <fromRef> [toRef=origin/master]`)
   groups the non-merge commit subjects between two refs into Breaking, Features, Fixes, Performance, Other changes
   and Unlabelled, with no hashes; `docs` and `test` commits are left out. `docs/runbooks/release-qa.md` item 16 runs
   it before each release push.
10. **An SBOM for each production image, as CI artifacts from the pull request's run.** The `images` job runs
    `anchore/sbom-action@v0` on the api, web and ops images, writes SPDX JSON (`sbom-api.spdx.json`,
    `sbom-web.spdx.json`, `sbom-ops.spdx.json`), checks each lists packages, and keeps them 90 days. `ci.yml` runs only
    on pull requests and `workflow_dispatch`, so the release operator downloads them from the last milestone pull
    request's final green run (release-qa item 16). While the repository is public, any signed-in GitHub user can
    download them.
11. **The fresh-clone job** (`fresh-clone` in `.github/workflows/ci.yml`, in `gate`'s `needs` and `CODE_JOBS` in
    `scripts/ci/gate.mjs`). On a clean checkout it installs pnpm 9.12.0 (the README's prerequisite, outside the
    markers), runs the README block between `<!-- setup:start -->` and `<!-- setup:end -->` as a script
    (`scripts/ci/readme-setup.mjs` `extractSetup`), runs `pnpm build`, boots the API on the `.env.example` values,
    waits for `/health/ready` and stops it. `README.md` counts as code in `scripts/ci/changes.mjs` (`ROOT_CODE_DOCS`),
    so a README change runs the job.
12. **A phone project, a storekeeper flow and a layout-shift check.** `playwright.config.ts` has a second project,
    `mobile` (`devices['Pixel 7']`: 412 by 839, touch, a mobile user agent), which runs only `e2e/mobile-*.spec.ts` and
    `e2e/visual.spec.ts`; `chromium` ignores `mobile-*.spec.ts`. `e2e/mobile-storekeeper.spec.ts` (English and Arabic):
    the storekeeper uses the bottom bar, receives 10 and issues 4, and the item card reads 41. `e2e/mobile-cls.spec.ts`
    sums every `layout-shift` entry without recent input over the load (a buffered `PerformanceObserver` added before
    the page's scripts), which is never lower than Chrome's session-window CLS, and asserts under 0.1 for `/login`,
    `/` signed out, and the dashboard on a cold load for a verified and an unverified founder; a fifth case forces a
    shift to prove the observer reports one. Each figure goes to the Playwright report and the job log.
13. **Screenshot comparison.** `e2e/visual.spec.ts`: seven key screens (landing, login, signup, dashboard, items,
    movement entry, item card) in English and Arabic, in both projects: 28 images. `toHaveScreenshot` with
    `maxDiffPixelRatio` 0.01, animations disabled, the caret hidden, the service worker blocked, varying text masked;
    the signed-in screens are taken as the stores manager, so no trial or verify-email banner shows. Baselines come
    only from CI: the `browser` job uploads `e2e/**/*-snapshots/` as the artifact `visual-snapshots` (14 days), and
    `docs/runbooks/visual-baselines.md` says how to accept a change. The 28 baselines were written by CI run
    50561788055 and committed from its artifact under `e2e/visual.spec.ts-snapshots/`
    (`test(e2e): screenshot baselines from CI run 50561788055`).
14. **The `browser` and `e2e` jobs' timeouts go from 20 to 30 minutes.** The browser job ran 8.5 minutes before the
    phone project and was estimated at about 14 with it and the screenshots, about 17 to 18 on the run that writes
    every baseline. Measured: the baseline-writing run (50561788055) took 10.5 minutes for the job, far under the
    estimate. The API e2e job ran 19 of its 20 minutes in CI run 50518517325 (13.5 and 17.5 before), and 12 minutes in
    run 50561788055.

**What changed in CI**, in one place: `check` runs knip (through `pnpm lint`); `e2e` runs the EXPLAIN-coverage case and
the `docNo` plan cases, with a 30-minute limit; `browser` runs the `mobile` project, the layout-shift and screenshot
specs and uploads `visual-snapshots`, with a 30-minute limit; `images` writes three SBOMs; `fresh-clone` is new and in
`gate`; `upgrade` loads the rewritten fixture; `pnpm audit` has nothing to ignore.

**Decision: the plan's eight rulings, verbatim.**

1. **Lighthouse stays manual; layout shift is measured in the browser suite.** D-175 kept Lighthouse out of CI because
   timings on shared runners are noise, and that reason still holds: LCP today is 3.6 to 3.8 s against a 3 s target, so
   a gate would be red from day one and a report nobody reads is not a check. Layout shift does not depend on runner
   speed in the same way, so Task 11 measures it with a `PerformanceObserver` in a Playwright spec and asserts under
   0.1. *Cost if wrong:* D-190 named "a Lighthouse job"; this ruling does not close that item. D-196 records it as
   waiting for the owner's word, and LCP stays unmeasured in CI. If the owner wants the job, it is a job plus
   `scripts/perf/lighthouse.mjs`.
2. **The phone project runs its own specs,** `e2e/mobile-*.spec.ts`, not the desktop specs at a small size. Contexts a
   spec opens with `browser.newContext` ignore a project's device, and desktop specs look for table headers that are
   not shown below `sm`. *Cost:* phone coverage is what Task 11 writes, not the whole suite.
3. **Baselines come from CI.** A screenshot made on Windows does not match Linux. A missing baseline makes Playwright
   write the actual image and fail; the `browser` job uploads `e2e/**/*-snapshots/`; the controller downloads the
   artifact and commits it. Changing a screen on purpose is the same loop: delete its PNG, push, download, commit.
   *Cost:* two pushes per intended visual change.
4. **SBOMs are made in the `images` job on every pull request,** as artifacts kept 90 days, not by a tag-triggered
   workflow that would first run on release day. *Cost:* the release operator downloads the artifact from the released
   commit's run (a `release-qa.md` step). While the repository is public, any signed-in GitHub user can download
   them; the source and Dockerfiles they describe are public too (an "Owed to you" line).
5. **The `docNo` indexes are dropped, not replaced.** Under RLS they cannot serve the match, production holds 168
   document numbers, and the query is bounded by `companyId`. *Cost:* at a very large tenant the search reads that
   tenant's rows with a document number; reopen with a stored folded column then.
6. **`pnpm dedupe` runs once and joins the quarterly dependency review;** it is not a CI gate (about 8 minutes,
   network-bound). *Cost:* duplicates can return between reviews.
7. **A screenshot that is still unstable after two CI attempts is removed from the set** and listed in the close-out.
8. **If zod 4 takes initial JS over 200 KB gzip (D-098), the implementer stops and reports;** the budget is not raised
   inside the task.

Notes on them, from the build: ruling 4's "released commit's run" does not exist, because `ci.yml` has no push trigger
and milestones merge with a merge commit; the SBOMs come from the last milestone pull request's final run (Task 9's
fix round; release-qa item 16). Ruling 8's stop happened, twice, and the controller then raised the budget (ledger
ruling 7 below). Ruling 7: no screenshot was removed; the baseline-writing run took all 28 (see the close-out's "CI
evidence" for the comparison run).

**The controller's rulings during the build** (the ledger's fourteen `Ruling:` lines, in order, verbatim except that the
ledger's dashes are written as semicolons; the cost is in each line):

1. O1 is not asked up front; work style is "rulings, surfaced at the end"; Task 11 does not depend on it; cost: one
   extra job later if the owner wants it.
2. execution order is 1,2,3,4,5,7,6,8,9,10,11,12,13 (dedupe after knip); plan-review M5.
   - Changed later by ruling 8.
3. the plan-mandated "no Seq Scan" cases are replaced by one pg_indexes absence case that pins the drop; the reviewer
   is right, the plan's assertion could not fail; cost if wrong: none (the with-indexes cases still prove the
   premise). No admin positive control: unrun and could cost a CI run on a planner choice.
4. the budget is not raised and no second zod; implementer finds what unused zod code is bundled and removes the cause
   (a: import form / resolution so locales etc. tree-shake; b: vite alias so shared and zod bundle from ESM). Not
   allowed without coming back: budget, lazy chunks, zod/mini, splitting the barrel; why: +14 KB for a library
   advertised as smaller means dead code is bundled; cost if wrong: one more stop.
   - Neither (a) nor (b) changed the figure; the cause was measured (item 6), and ruling 7 superseded this one.
5. accepted zod 4 differences: enum non-string -> invalid_value; ints > 2^53 refused (+ duplicate too_big); over-long
   array reports only its length issue; plain .datetime() on provider responses needs seconds. Cost if wrong: a client
   reading those codes shows generic text. For the close-out.
   - Its "ints > 2^53 refused" part was withdrawn for provider payloads by ruling 13.
6. approved in principle (reviewer reads them): offsetDateTime() helper (offsets without seconds / +0300),
   .optional() on z.unknown() keys, custom-field key length keeps too_big, ZodRealError in corrections.
7. (supersedes planning ruling 8's "stop") the initial-JS budget moves 200 -> 210 KB gzip, amending D-098, recorded in
   D-196; lazy-chunk budget unchanged; why: the only alternatives are staying on end-of-line zod 3 with an open
   advisory, stubbing zod internals (fragile), or restructuring every form to load validation lazily; cost if wrong:
   14.07 KB gzip on a first load (the service worker caches it after); the owner can reverse by reverting the single
   zod 4 commit. FIRST item in "Owed to you".
   - Since then four fix commits sit on top of that commit (item 5), so reversing means reverting all five.
8. Task 8 (release notes) runs now, ahead of Task 7 (knip), so no implementer deletes files while Task 5 is under
   review. Order now 5, 8, 7, 6, 9, 10, 11, 12, 13.
9. knip.jsonc with every issue type an error plus ignoreExportsUsedInFile stands; why: knip rejects the brief's "//"
   keys; ~110 same-file exports would be churn; cost if wrong: a needless `export` keyword is not reported.
10. the web unit suite (vitest, jsdom, no database) may be run locally for this fix; why: it is what failed, needs no
    database, and a blind fix costs a budgeted CI run; cost if wrong: about two minutes of local time. The owner rule
    names focused unit tests; this is the smallest run that covers what the pins missed.
11. WITHDRAWN: the whole web unit suite is not run locally after all; the owner rule (tests CI runs stay in CI;
    focused unit files only) is not mine to stretch. Implementer told: focused files only (ItemForm.test.tsx, the new
    jitless test, zod4-contract.test.ts, and tests of forms sharing the affected construct). For the close-out: I
    first told the implementer to run the whole web suite, then corrected it; if it had already started, its report
    will say.
    - The implementer's report says the correction arrived before it ran anything: no whole suite was run. The slip is
      recorded in the close-out.
12. the API e2e job's timeout also goes 20 -> 30 in the same commit; why: 19 of 20 minutes on run 50518517325; cost if
    wrong: a hung job burns 10 more runner minutes before failing.
13. WITHDRAWN: "ints > 2^53 refused" as an accepted difference; wrong for provider payloads (D-052 requires Paystack ids
    past 2^53 to be accepted; a dropped charge.success leaves a paid invoice unpaid). Stays accepted for our own
    bounded request fields only if the implementer confirms each is bounded.
    - Fixed with `wholeNumber()` (item 5). The implementer listed every integer a client sends in `packages/shared`;
      each has a `.max()`, so the acceptance stands for them.
14. a Paystack transaction-list amount of Infinity (body value 1e400) stays refused on zod 4 though zod 3 accepted it;
    why: an infinite amount is never a real payment; refusing at a money boundary is the safer behaviour; cost if
    wrong: none plausible; the list page is treated as unreadable. Accepted difference no. 10 for the close-out.

**Accepted zod 4 differences** (behaviour that changed and was not restored; ledger rulings 5 and 6 and the reviews):

1. An enum given a non-string reports `invalid_value`, not `invalid_type`. No form sends one; the web shows its
   generic validation text for a code it does not know.
2. In our own request fields, an integer above 2^53 is refused (`too_big`), and the issue appears twice beside the
   field's `.max()`. Every such field has a `.max()` far below 2^53, so no real value is affected. **Not for provider
   payloads:** the first acceptance covered them too and was wrong (ledger ruling 13); they use `wholeNumber()`
   (item 5).
3. An array over its `.max()` reports only its length issue: the issues of its bad elements and the parent's
   refinements are no longer reported beside it (this early exit is the advisory's fix). Request schemas with such an
   array: `dispatchTransferSchema.lines` and `receiveTransferSchema.lines` (1 to 100, and so
   `syncTransferReceivePayloadSchema`), `syncBatchSchema.commands` (1 to `SYNC_BATCH_MAX`), the custom-field
   `optionList` (`MAX_OPTIONS`, 50), the m3a `serialNumbers` (200) and the company's `hiddenIssueFields` (5).
4. Plain `.datetime()` (no offset) needs seconds. It is used only on response schemas the web parses (the server sends
   `toISOString()`) and on payment-provider payloads, where every recorded Paystack timestamp has seconds.
5. A custom-field key over 100 characters whose value also has the wrong type reports only `invalid_union`; zod 3 also
   reported `too_big` on the key. (The key alone is still `too_big`, restored in item 5.)
6. `.url()` trims its value and strips tab, carriage return and line feed from its output: `PUBLIC_WEB_URL` in
   `apps/api/src/config/env.ts` and `payInvoiceResultSchema`'s `url` in `packages/shared/src/schemas/billing.ts`.
7. Renamed codes on the wire: `invalid_string` is `invalid_format`; `invalid_enum_value` and `invalid_literal` are
   `invalid_value`; `invalid_union_discriminator` is `invalid_union`. Import issue details store zod 4's code
   (`detail.zodCode`) and its default text. The codes the web reads (`custom`, `too_small`, `too_big`,
   `invalid_type`) are unchanged.
8. Every default message text changed. No custom message changed; the API's boot lines print zod's own text for a bad
   variable.
9. A field with more than one check and `{ abort: true }` reports only the first failing check, where zod 3 reported
   each. No current site can hit it (the sites pair a min with a max).
10. A Paystack transaction-list `amount` of Infinity (a body value such as `1e400`) is refused; zod 3's plain
    `z.number()` accepted it. An infinite amount is never a real payment, so the list page is treated as unreadable
    (ledger ruling 14).

**Consequences.**

- The browser depends on zod staying jitless. Removing the first import of `packages/shared/src/index.ts` brings the
  eval probe back, and every page under the Content-Security-Policy reports a violation.
- A new schema with a check before `.transform` needs `{ abort: true }`, or an object refine beside it reports an
  extra issue.
- A whole number from a provider or any third party is read with `wholeNumber()`, never `.int()`, or a real id past
  2^53 is refused.
- 4.35 KB of initial-JS headroom is left. The next raise needs a decision entry, as this one has (the comment in
  `check-bundle-size.mjs` says so).
- A new GET route fails CI until it has an EXPLAIN source or a reasoned exemption in `explain-routes.ts`.
- A new unused export or file fails `pnpm lint`; a deliberate exception goes in `knip.jsonc` with its reason.
- A screen changed on purpose costs two pushes: one that writes its new baseline, one that commits it.
- The next release is the first with generated notes and SBOMs, and it rewrites the upgrade fixture again
  (release-qa §A, "Gates", item 1; Task 1 of this milestone is the worked example).
- D-190 part 4's "a Lighthouse job" stays open; LCP is not measured in CI.
- **Tests.** The CI runs on pull request #56, and what each proved, are in `docs/M25-CLOSEOUT.md` "CI evidence".
  Locally: `pnpm lint`, `pnpm typecheck`, the focused unit files and script tests each task report names, and no
  whole suite.

---

## D-195 — M24: database and ledger: every foreign key indexed, saves replay from the affected row, the item card from checkpoints, a payment table, a connections check (M24)

**Date:** 2026-12-19
**Status:** Decided. D-190 part 4 set the scope. The plan's thirteen rulings
(`docs/superpowers/plans/2026-12-19-m24-database-and-ledger.md`) and the controller's `Ruling:` lines in the SDD ledger
(`.superpowers/sdd/2026-12-19-m24-database-and-ledger/progress.md`) were made under D-190's delegation, and the owner
can reverse any of them. Record: `docs/M24-CLOSEOUT.md`. Draft pull request #53. Not merged, not released.

**In plain words.**

- **What changes for a person using Raseed:** nothing on screen. No response, screen or error message changed (one edge
  is the plan's note 11: a VOID whose target sits in another ledger is honoured only in its own ledger, as the whole
  replay already treated it). Saving
  a movement onto an item with a long history is faster, because the server now recalculates costs only from the
  changed row onward instead of from the item's first movement. The item card opens faster on a long history for the
  same reason. Back-dated entries, late prices, voids and returns give the same costs as before; the tests below
  compare the new path with the old whole-history calculation, and those comparisons passed in CI run 2
  (`valuation-property.e2e-spec.ts` at K = 3, `ledger-checkpoints.e2e-spec.ts`, the card's trusted-against-untrusted
  cases in `item-card.e2e-spec.ts`).
- **What was measured** (local workstation, a 10,001-row ledger, `apps/api/test/perf/perf.e2e-spec.ts`): the first
  save onto a ledger that was loaded by SQL and never valued fell from 13,306 ms to about 1.1 s, and a back-dated
  receipt at row 1 fell from 5,165 ms to about 0.6 s. The first of these is still just over one second, so checklist
  04's "over 1 s moves to a background job" line is **not met**; it is marked `Amended (D-195)` with the figures, and
  no queue was built (D-190 part 2). The item card's default page fell from about 250 ms to about 60 ms.
- **What is still owed:** CI run 2 covered Tasks 5 to 9 and failed one case (an index test on near-empty data, fixed in
  the final fix wave, see item 10); the final run's result is recorded in `docs/M24-CLOSEOUT.md` "Gates". The owner
  fills five blanks in the capacity estimate and sets `DB_CONN_ALERT_PCT` on the backup service; and the M23-b
  document-number indexes turned out not to help the app (see "Correction to M23-b" below), which is a fix for a later
  milestone.

**What it supersedes or amends** (each earlier entry was read before this was written):

- **Supersedes D-012** ("A recomputation replays the whole ledger, never part of it"). D-012 decided: "Every
  recomputation replays the whole `(project, item)` ledger from its first movement, under the ledger lock, and rewrites
  what it finds." A write now replays from the last trusted checkpoint before its earliest affected row (ruling 5
  below), which returns to HANDOVER §7.3. D-012's reason, that a partial replay "has to trust the stored balance of the
  row before it ... so the cheap path is the one that cannot heal", is answered by trusting only checkpoints that the
  current release wrote together with the balance (ruling 12), by reconcile's new checkpoint check, and by the full
  replay that `valuation:recompute` still performs. D-012's consequence "A `(companyId, itemId)` index on `movements`
  is deliberately not added ... Revisit when M4's historical import raises per-company movements" is also overtaken:
  `movements_companyId_itemId_idx` is one of the 27 foreign-key indexes below.
- **Amends D-105** ("Indexes go in a plain migration at pilot size, and only those the EXPLAIN run justifies"). D-105's
  rule for a new index was "a captured plan with a Seq Scan, or a filter over 1,000 rows, that the index removes". An
  index is now also justified, whatever the plans show, by a foreign key with no covering index (the rule below).
- **Supersedes D-105 Ruling T3-b for one row.** T3-b recorded "the `alerts-expiry` Seq Scan on `movements` ... and the
  RETURN_FROM_SITE branch of `consumption`" as "Recorded, not indexed". The expiry read now has an index
  (`movements_companyId_expiryDate_receipt_idx`). T3-b still stands for the consumption RETURN_FROM_SITE branch.
- **Does not change D-190.** Part 2's "04 job queue, dead letters: Amended ... A queue comes with a second instance"
  is why line 47 is amended rather than met with a queue.

**Decision: what was built.**

1. **Every foreign key has an index** (migration `20261220100000_m24_fk_indexes`, 27 plain `CREATE INDEX IF NOT
   EXISTS`, mirrored as `@@index` in `schema.prisma`). The coverage rule, as `apps/api/test/fk-indexes.e2e-spec.ts`
   states it: "a foreign key is covered when a non-partial, non-expression, valid index has, among its first n key
   columns, as a set, exactly the foreign key's n columns; or, for a two-column foreign key that contains "companyId"
   (the tenant keys of D-014), when an index's first column is the other column." The spec's first test applies the
   rule to the whole catalog, so a later table with an unindexed key fails CI; `reports an unindexed foreign key
   (negative control)` proves the guard can fail. Plain, not `CONCURRENTLY`: production `movements` held 1,983 rows and
   `transfers` 0 on 2026-12-19.
2. **Billing's payment outcomes are one typed table** (`packages/shared/src/payment-transitions.ts`:
   `PAYMENT_TRANSITIONS`, `paymentGate`, `effectiveState`, `UNAPPLIED_REASONS`). Rows are invoice kinds, columns the
   subscription's effective state (TRIALING, ACTIVE, ACTIVE_CANCEL_SCHEDULED, GRACE, READ_ONLY, CANCELLED):
   - SUBSCRIPTION and SETUP_FEE apply in every state;
   - UPGRADE, EXTRA_SEAT and EXTRA_PROJECT apply in ACTIVE and ACTIVE_CANCEL_SCHEDULED, and are `SUBSCRIPTION_CHANGED`
     in the other four.
   `BillingService.planEffect` asks `paymentGate` first; the plan, interval and period checks stay in the service as
   `subscriptionHeld`. Behaviour is unchanged. `UnappliedReason` moved to `@raseed/shared`.
   `subscription-transitions.test.ts` has 48 rows and "the pay rows reach every PAYMENT_TRANSITIONS cell";
   `billing.e2e-spec.ts` adds "an UPGRADE paid while a cancel is scheduled is applied and keeps the scheduled cancel"
   and "an UPGRADE paid in GRACE is SUBSCRIPTION_CHANGED with status GRACE".
3. **One fold that can resume** (`apps/api/src/valuation/replay.ts`): `replayFrom(initial, rows, context)`;
   `replay(rows)` is `replayFrom(ZERO_STATE, rows, WHOLE_LEDGER)`. A VOID and its target count only when both sides of
   the pair are seen over the whole ledger (`context.reversed`, `context.voidsOfLedgerRows`). Pinned by the fast-check
   property `replayFrom from any split equals the whole replay's tail` (1,000 runs; six mutants and one control red,
   Task 3 report).
4. **Checkpoints** (migration `20261220110000_m24_ledger_checkpoints`). The tenant table `ledger_checkpoints` holds the
   fold's state after every K-th contributing row of a `(projectId, itemId)` ledger, K = 256 (`LEDGER_CHECKPOINT_EVERY`,
   default `DEFAULT_CHECKPOINT_EVERY`; tests set 3).
   - Columns: the position (`occurredAt`, `movementCreatedAt`, `movementId`, which is the primary key), `rowsFolded`,
     `qty`, `avgCost` and `pricePendingCount`.
   - `avgCost` is the unrounded average as `Decimal#toFixed()` writes it (every digit, never exponent notation; the
     CHECK `ledger_checkpoints_avg_cost_decimal` enforces the form), read back with `new Decimal(text)`.
   - **The stamp trust rule.** `item_balances` gains `checkpointStamp`. The write path writes `updatedAt` and
     `checkpointStamp` to the same instant in one raw upsert (`writeBalance`). A ledger's checkpoints are trusted only
     while the two are equal. Why: the previous release's API (during a rolling deploy, or after a rollback) writes
     `item_balances` through Prisma, whose `@updatedAt` moves `updatedAt` alone, and never touches checkpoints. The
     inequality then retires that ledger's checkpoints automatically, so a stale checkpoint is never resumed from.
   - Written only by `ValuationService`, under the item lock, on the write path. `raseed_app` has SELECT, INSERT and
     DELETE, no UPDATE: a checkpoint is replaced, never edited. Derived data: not in the platform export, nothing to
     backfill, and a lost row costs only speed.
   - On the 10,000-row perf ledger: 39 checkpoints (Task 4's read-back).
5. **The write rule** (`ValuationService.recompute(projectId, itemId, from)`, `from` a `ReplayStart`: `{ movementIds }`
   or `'FULL'`, required at every call site).
   - The replay starts at the earliest row among the ids the write touched.
   - It resumes from the last trusted checkpoint strictly before that row (`<`, never `<=`): a checkpoint at the
     affected row itself holds a state the write has changed.
   - **The return restart:** a RETURN_FROM_SITE takes its issue's cost from the fold it is replayed in (D-019). When a
     live return in the window names an issue at or before the chosen checkpoint, the read is repeated from before that
     issue (`readSegments` reports `returnSourceBefore`).
   - Checkpoints after the resume checkpoint (strictly `>`) are deleted and rewritten (`replaceCheckpoints`).
   - The whole ledger is replayed in four cases only: no usable checkpoint (none before the row, an unstamped balance,
     or ids not in the ledger); `valuation:recompute` (`'FULL'`); `ledger-reconcile` (its own read-only replay); and the
     refusal path, where a resumed window shows a negative position and `assertNoNewNegatives` judges the whole ledger
     (D-016, D-037). The report samples and the perf seed also pass `'FULL'`.
   - `propagate` replays each transfer destination from the TRANSFER_INs it re-sourced, merged per project.
6. **The batched write.** Changed rows are written in one `UPDATE … FROM unnest(...)` (`writeValuations`), which
   throws if it touches fewer rows than it was given. Before M24 each changed row was its own `updateMany`.
7. **The item card from checkpoints** (`ItemCardService.card`). Per project, one `readSegments` statement reads the
   page, the closing segment and, with a cursor and a `from`, the opening segment, each a checkpoint plus its tail;
   projects are merged for the consolidated card. `SegmentRequest.checkpointBefore` was added so the return restart
   moves only the checkpoint and not the page (the plan's restart rule would have paged the wrong rows). **The closing
   balance does not read `item_balances`:** the existing test `is not a write: stored valuation is neither refreshed
   nor repaired by reading` corrupts `item_balances.qty` and expects the card's own figure, and reading the closing
   state from checkpoints keeps `pricePendingCount` exact and in the same statement as the page. `item_balances` is
   read only for the trust stamp. **A known property (corrected by the final review, I1):** a movement inserted or
   changed outside the write path (an admin's SQL, bypassing `ValuationService`) does not move a trusted checkpoint.
   Every figure AFTER that stale checkpoint is then wrong: the card's balances that resume from it, and, worse, the next
   save on that ledger, which RESUMES from the stale checkpoint and stores wrong balances and costs for the rows after
   it. The earlier text here said the next save would repair it; it does not. Only a full replay does.
   `ledger-reconcile` reports the ledger as `checkpoint.*` findings (and `balance.*` when the final balance moved). **The
   response to a `checkpoint.*` finding**, once its cause is found, is a full recompute of the item with the CLI:
   `valuation:recompute --company <companyId> --item <itemId>` (a dry run), then the same with `--execute`
   (`docs/runbooks/replay-failure.md` step 5 has the production form, `node dist/scripts/valuation-recompute.js …`).
   **The drift rule the final fix wave added:** the CLI counts a ledger as drifted when its balance figures agree with
   a whole replay but its balance is stamped (`isTrusted`, so a save would resume from its checkpoints) and its stored
   checkpoints differ from that replay (`staleCheckpoints` in `apps/api/scripts/valuation-recompute.ts`, which calls
   `compareCheckpoints`, the reconcile job's own comparison, exported from `apps/api/src/jobs/ledger-reconcile.ts`).
   The dry run prints such a ledger with equal stored and replayed figures and the line `checkpoints N mismatch(es)
   with a whole replay: the next save would resume from a stale checkpoint`; `--execute` rewrites it by the full path,
   which replaces its checkpoints and stamps the balance. Before the fix wave an out-of-band change that left the final
   balance unchanged was never repaired by the CLI. The CLI also builds `ValuationService` with the configured
   `LEDGER_CHECKPOINT_EVERY` now, as the app does, instead of always 256.
8. **Reconcile checks checkpoints.** `compareLedger` gains `checkpoint.qty`, `checkpoint.avgCost`,
   `checkpoint.pricePendingCount`, `checkpoint.rowsFolded` and `checkpoint.orphan`, compared only while the ledger is
   trusted; a missing checkpoint is not a finding. It repairs nothing: the response is `valuation:recompute` (item 7).
   Pinned by `ledger-reconcile.test.ts` "stored checkpoints (M24, D-195)" and `jobs.e2e-spec.ts` "ledger-reconcile
   reports a corrupted checkpoint and repairs nothing". The final fix wave split the checkpoint branch out as
   `compareCheckpoints` and the trust test as `isTrusted` (both unit-tested), so the CLI shares them.
9. **The connections check** (`docker/ops/backup.sh` `check_db_connections`, `report_db_checks`). With
   `DB_CONN_ALERT_PCT` (a whole number from 1 to 100) and `DB_SIZE_HEARTBEAT_URL` set on the `backup` service, each run
   counts `pg_stat_activity` rows with `usesysid IS NOT NULL`, server-wide, against `max_connections` minus
   `superuser_reserved_connections` (only that: Postgres 16's `reserved_connections`, default 0, is not subtracted). No
   new privilege for `raseed_backup`. Its four log lines: `database connections U
   of N usable (alert at P%)`; `database connections U of N usable is over DB_CONN_ALERT_PCT=P%`; `could not read the
   database connections (alert at P%)`; and `DB_CONN_ALERT_PCT is not a whole number from 1 to 100; connections were
   not checked`. The last three fail the `db-size` heartbeat. Size and connections send **one** ping per run: `/fail`
   with every failure message as the body, a plain ping when a check ran and passed. A leading zero is read as decimal
   (`010` is 10%); the same octal defect in `JOBS_DEADLINE_SECONDS` was fixed (over 9 digits falls back to 2700). A
   6-hourly sample catches mis-sized pools and leaked connections, not spikes.
10. **Indexes from the EXPLAIN run** (migration `20261220120000_m24_explain_indexes`, two partial indexes on
    `movements`, SQL only):
    - `movements_companyId_expiryDate_receipt_idx`: the expiry alert's Seq Scan removing 50,554 rows became an index
      scan of 1,402 rows (execution 38.9 to 22.1 ms).
    - `movements_companyId_projectId_itemId_void_idx`: the card's live-VOID lookup, a filter removing 10,000 rows on the
      hot ledger, became an index scan (statement 7.15 to 1.35 ms; consolidated card 6.05 to 1.63 ms).
    - A third, returns by time, was written and removed: no measured gain, and T3-b stands for it.
    Both were checked usable by `raseed_app` under RLS with leakproof index conditions; `schema-indexes.e2e-spec.ts`
    pins them. In CI run 2 three of its four plan cases passed and "void, force_generic_plan" failed: on a near-empty
    table the planner chose `movements_companyId_itemId_idx`. The final fix wave makes each case seed a 4,000-row ledger
    with 5 VOIDs and 20 dated receipts in its own rolled-back transaction, `ANALYZE movements`, and keep the strict
    assertion; the statements and seed were proved by hand on the local test database (both plan modes, with and
    without `enable_seqscan`), and the spec itself has not run yet.
11. **EXPLAIN coverage.** `apps/api/test/perf/load.e2e-spec.ts` "every GET route has an EXPLAIN source or a reasoned
    exemption": 51 sources (Task 8's 50, plus the import template added in its fix round) and 18 reasoned exemptions,
    over a broader fixture (`addBreadth`: transfers, VOIDs, returns, plan lines, assets, an import). Plans go to
    `out/perf/m24/` (git-ignored). It runs only in the opt-in perf spec, not in CI.
12. **The capacity estimate** is `docs/INFRASTRUCTURE.md` §5, a formula over four ceilings with five owner blanks
    (`RAILWAY_PLAN`, `VCPU`, `RAM_GB`, `MAX_CONNECTIONS`, `MONTHLY_BILL_USD`). In its worked example
    C_cpu (about 59, from the slowest of four runs) binds, with C_conn (66) close behind, on two assumptions (`k` = 0.5, `r` = 0.15). **59 is not a bound:** the
    sustained rate at which the dashboard holds p95 under 500 ms was not found, and the four runs disagree (two at 19.4
    requests/s had p95 555 to 592 ms, one at 17.7 requests/s had p95 617 ms, one at 30.9 requests/s had p95 366 ms). Do not plan on more than 59. Checklist 04
    "Capacity estimate" is therefore `Amended (D-195)`, not ticked: the model exists, the figure waits on the blanks and
    a load run against Railway.

**Line 47's outcome.** "Replay time measured for 10k movements; moved to a background job if over 1s" is **not met**.
Measured on a 10,001-row ledger, local workstation, `perf.e2e-spec.ts`:

| Case | Before M24 | At the branch head, without the Task 8 indexes (Task 8, 5 runs) | With them (controller, 3 runs) |
|---|---|---|---|
| First save onto a ledger loaded by SQL and never valued (full replay and write-back) | 13,306 ms (1 run; M13 recorded 9.4 s for the same case) | 975, 646, 1,089, 1,077, 1,106 ms | 1,065, 1,114, 1,092 ms |
| Back-dated priced receipt at row 1 | 5,165 ms (1 run) | 497, 387, 610, 543, 527 ms | 601, 624, 632 ms |

Both cases have no checkpoint before the affected row, so both are full replays by construction; the batched write is
what shrank them. The first case is over 1,000 ms in 6 of 8 runs. No queue was built (ruling 7; D-190 part 2): one API
instance, and a bulk SQL load is the only way to meet an unvalued ledger. The "before" figures are in the body of the
commit `test(perf): time a back-dated receipt at row 1 of a 10k ledger (M24 T4, before)`; its first attempt hit the
15 s request-transaction timeout.

Other figures (same harness): movement save p95 at n = 200 was 55, 47, 64, 64, 63 ms without the Task 8 indexes (Task 8)
and 75, 61, 62 ms with all three; one of the three has since been dropped, so the figure with the two that remain is
not measured. The item card's default page on the 10k ledger was about 250 ms before M24 (sequential, M13), 108 ms
after Task 6 (one run) and 58, 60, 60 ms with the ledger-VOID index. In the load run (concurrency 10, four runs) the
card's p95 was 75, 70, 144 and 171 ms, against M13's 1,633 ms. Bytes per movement: `movements` 851, 977 and 960 B a row;
`audit_logs` 390, 391 and 385 B a movement; `ledger_checkpoints` 65,536 B for 39 rows.

**Decision: the plan's thirteen rulings** (each with its alternative and its cost if wrong; where the plan names no
alternative, the one given is the obvious other choice, marked "implied"):

1. **Index exactly the 27 foreign keys the coverage rule finds uncovered**, one plain migration, a catalog guard with a
   negative control. *Alternative:* index all 97 or none. *Cost if wrong:* an unused index costs write time and disk; a
   missing one costs a sequential scan when a parent row is deleted or locked.
2. **An exhaustive typed payment table in `@raseed/shared`**, used by `planEffect`. *Alternative:* a test-only table.
   *Cost if wrong:* nothing at runtime (the cells encode today's rules); a missed cell fails the coverage test.
3. **One engine, `replayFrom`;** a VOID counts only when both sides of its pair are seen over the whole ledger, in both
   directions; a return before the window moves the start back. *Alternative (implied):* a second, partial fold beside
   `replay`. *Cost if wrong:* wrong costs from a partial replay; the property and the e2e oracle are the net.
4. **Sparse checkpoints in their own tenant table,** K = 256, configurable. *Alternative:* a checkpoint column on
   `movements`. *Cost if wrong:* a stale checkpoint gives wrong costs; hence ruling 12 and reconcile's check.
5. **The write path resumes from the last trusted checkpoint strictly before the earliest affected row,** with the four
   full-replay cases and the batched write. *Alternative:* keep the full replay with only the batched write. *Cost if
   wrong:* as ruling 3.
6. **The item card from checkpoints,** one statement per project, response unchanged. *Alternative (implied):* keep the
   whole-ledger replay per page (about 250 ms then on the 10k ledger). *Cost if wrong:* a card figure that differs from
   the full read; `item-card.e2e-spec.ts` "a deep consolidated page from checkpoints equals the same page read in full"
   is the net.
7. **Line 47: no queue;** measure the two worst cases, tick under 1 s, otherwise amend with the figure. *Alternative
   (implied):* a background valuation job with the valuation marked provisional. *Cost if wrong:* a bulk-loaded 10k
   ledger's first save takes about 1.1 s on the workstation.
8. **EXPLAIN coverage of every GET route, an index only where D-105's rule is met.** *Alternative (implied):* cover only
   "list" routes (no path rule separates them: `GET /reports/:id`). *Cost if wrong:* an index too many or too few on
   `movements`; one line in a migration either way.
9. **`db-size` connections: count-only, no new privilege, one heartbeat.** *Alternative (implied):* grant
   `pg_read_all_stats` and count by `backend_type`. *Cost if wrong:* the alert fires a little early (the count runs
   slightly high).
10. **The capacity estimate as a formula with named owner blanks.** *Alternative (implied):* wait for production
    figures. *Cost if wrong:* an estimate read as more certain than it is; §5 says how to replace each assumption.
11. **Records last** (this entry, the close-out, the checklists). *Cost if wrong:* none at runtime.
12. **The `checkpointStamp` trust rule** (forced by expand-only). *Alternative:* a schema-version flag. *Cost if wrong:*
    after a rollback and a roll-forward, the next save on each touched ledger is a full replay; that is the intended
    price.
13. **The card never reads `item_balances` for a figure** (forced by its existing test). *Alternative (implied):* take
    the closing balance from `item_balances`. *Cost if wrong:* none found; the trusted and untrusted reads are compared
    in `item-card.e2e-spec.ts`.

The plan author's notes 1 to 15 were accepted as a whole (ledger ruling 2 below). Notes 1, 2, 3, 4, 5, 8 and 10 are
written into the decisions above; the rest are recorded in the plan.

**The controller's rulings during the build and the final review** (the ledger's twenty `Ruling:` lines, in order,
verbatim, each with the alternative it set aside; the cost is in the line; 17 to 20 came after Task 9):

1. plan written by an opus subagent from the controller's 11 rulings, no advisor (off) — keeps controller context —
   cost if wrong: a plan defect found in a task review.
   - *Alternative:* an advisor read of the plan before building.
2. accept plan author's notes 1-15 (VOID rule generalised both ways; checkpointStamp trust rule; card closing balance
   from checkpoints not item_balances; avg stored with toFixed(); K configurable via LEDGER_CHECKPOINT_EVERY; one ping
   per run for the db checks; recompute gains a required third parameter; EXPLAIN check covers every GET route) — each
   is forced by code or an existing test — cost if wrong: see the plan's rulings 12, 13.
   - *Alternative:* reopen any note before building; none was.
3. line 47 will be marked Amended (D-195) if either worst case stays >= 1 s; no queue (D-190 part 2).
   - *Alternative:* build the background job. It was amended: the first-save case is over 1 s.
4. carry Task 3 minor 1 into Task 5's dispatch — one unit case in replay.test.ts: resume from the state after a row
   that empties the stock, then an outbound, plus running the "checkpoint captured before the zero reset" mutant red —
   money-critical and cheap — cost if wrong: a stale average after a zero crossing would go unnoticed until reconcile.
   - *Alternative:* leave it as a parked minor. Done: the case is in `replay.test.ts` and the mutant ran red.
5. push after Task 4 and open draft PR (CI run 1 of 5) — Tasks 1, 2 and 4 carry e2e specs and two migrations no local
   run can prove, and Task 5 builds on them — cost if wrong: one CI run.
   - *Alternative:* push once at the end.
6. carry Task 4 minor 1 into Task 5 — one e2e assertion that item_balances.updatedAt equals checkpointStamp after a
   save — an unequal pair silently turns checkpoints off — cost if wrong: a regression shows only as slowness.
   - *Alternative:* leave it parked. Done: `ledger-checkpoints.e2e-spec.ts` checks it after every case.
7. diagnose locally with an uncommitted perf-style probe (opt-in local perf runs are allowed; the e2e suite is not)
   after Task 5's implementer releases the local raseed_test, rather than spending CI runs on diagnostics — cost if
   wrong: the local plan differs from CI's and a CI run is spent anyway.
   - *Alternative:* diagnose with CI runs.
8. take Task 5 minors 1-3 in the final fix wave (pure isTrusted + unit test in ledger-reconcile; an e2e refusal case
   asserting negativeAt includes a position before the window; pass each ledger only its own ids in ledger-import /
   assertNoNewNegatives) — none is wrong data today — cost if wrong: reconcile noise after a rollback; a slow large
   import.
   - *Alternative:* fix them in Task 5's own round. Done in the final fix wave: `isTrusted` with its unit test; the
     e2e "a refusal reports an old negative position before the resume checkpoint in negativeAt"; per-ledger ids in
     `apps/api/src/imports/pipeline/ledger-import.ts` and `ValuationService.assertNoNewNegatives` (`idsByLedger`).
9. fix the test, not the code — one untimed JIT statement before the timed snapshot in sync-reference.e2e-spec.ts
   (controller commit) — the leg still catches a per-execution JIT cost, which is what it was written for — cost if
   wrong: the flake recurs and a CI run is re-spent.
   - *Alternative:* raise the leg's budget, or change the snapshot queries. The diagnosis found the leg bimodal in CI
     before M24 (slow in 3 of the last 15 runs, two on M22) and no plan using a new index; the cause (the first JIT
     query loading the LLVM library) is of medium confidence.
10. count pg_stat_activity rows with usesysid IS NOT NULL, server-wide, against max_connections minus reserved
    (fallback: datname = current_database()); no new privilege; plus an ops-test case holding a second role's session
    open and asserting a count of at least 2 — max_connections is server-wide and a slight over-count is the safe
    direction — cost if wrong: the alert fires a little early.
    - *Alternative:* the brief's `backend_type` filter, which as `raseed_backup` saw only the job's own session.
11. accept the SegmentRequest.checkpointBefore extension — the brief's rule would page the wrong rows — cost if wrong:
    none found; the write path renders AND TRUE.
    - *Alternative:* a separate card-only reader.
12. final fix wave takes Task 6 minors: (a) item-card e2e case 3 asserts every page's openingBalance and balance equal
    page 1's; (b) remove ValuationService.project() if it has no production caller; (c) an e2e comparing nextCursor
    with one built from findMany dates. Deferred to close-out: the closing segment folding from an old issue when a
    recent return names it (performance only).
    - *Alternative:* fix the closing-segment cost now. (a) and (c) were done in the final fix wave (`item-card.e2e-spec.ts`
      "nextCursor names the page's last row by the dates findMany reads for it"); (b) was withdrawn by ruling 19.
13. Task 7 minor 2 (INFRASTRUCTURE.md row: default unset, no new privilege, usesysid basis) and the monitoring.md gaps
    (db-size row line ~70, env table, "Database size" section) go to Task 9 — Task 8 has uncommitted edits in
    INFRASTRUCTURE.md — cost if wrong: none, same PR.
    - *Alternative:* a Task 7 fix round on those files. Done in Task 9.
14. keep the expiry-receipt index (removes a 50k-row Seq Scan on the dashboard's alert read, supersedes T3-b for that
    row, recorded in D-195); DROP the returns-by-time index from the unreleased migration (no measured gain, T3-b
    stands); keep the ledger-VOID index (the card's reversed lookup) — cost if wrong: one index too many or too few on
    movements, a one-line migration either way.
    - *Alternative:* keep all three, as Task 8 first wrote, or none (T3-b throughout).
15. M23-b docNo index finding confirmed in substance by the reviewer (lower/LIKE not leakproof, so under RLS the
    condition cannot be an index condition; the tenant's rows are still reached through a companyId index, so "scans
    every tenant" was overstated). Not fixed in M24: recorded in the close-out as owed (pin with an EXPLAIN-as-raseed_app
    e2e, then drop or replace the two expression indexes) and corrected in release-qa, where the controller's own M23-b
    check was run without RLS and is therefore wrong — cost if wrong: search slows as one tenant's movements grow.
    - *Alternative:* fix it in M24.
16. Prisma enum-cast finding recorded in the close-out as a rule (type-filtered indexes need tagged raw SQL with enum
    literals); no code change.
    - *Alternative:* rewrite `ReportsService.returns()` in raw SQL now (7 to 9 ms today, bounded).
17. Task 9 fixes go into the single final fix wave with the whole-branch review's findings and CI run 2's results, not a
    separate round — one docs pass instead of two — cost if wrong: none, same PR. Checklist 04 line 43 stays ticked only
    if CI run 2 is green, else reverts to open. Production count of 1,983 movements WAS re-queried by the controller on
    2026-12-19 (read-only).
    - *Alternative:* a Task 9 fix round before the final review. CI run 2's one failure was the index case of ruling 20,
      not the write path, whose e2e net passed, so line 43 stays ticked.
18. fix I1 in code as well as docs — valuation-recompute counts a trusted ledger whose stored checkpoints differ from a
    fresh replay as drifted (reusing compareLedger's checkpoint branch), and the runbooks name that command as the
    response to checkpoint.* findings — the design's named risk needs a working repair — cost if wrong: a small CLI
    change that needs its own test.
    - *Alternative:* correct the docs only. Done: item 7's drift rule, unit-tested in
      `scripts/valuation-recompute.test.ts`, with a CI-only case in `valuation-recompute-cli.e2e-spec.ts`.
19. fix wave also takes final-review minors 2, 3, 4 (comment only), 5, 6 and withdraws the earlier "remove
    ValuationService.project()" item — all small — cost if wrong: fix wave grows; residuals get parked, no second wave.
    - *Alternative:* park the minors.
20. fix that test by seeding realistic data + ANALYZE and keeping the strict assertion, not by weakening it to 'no Seq
    Scan' — the claim worth pinning is that the app role's statement uses the partial index — cost if wrong: the case
    stays planner-sensitive and a CI run is re-spent.
    - *Alternative:* assert only "no Seq Scan".

**Correction to M23-b (the controller's own error).** The controller's M23-b release check on 2026-12-19 found that
both document-number queries used the new indexes, and `docs/AGENT-HANDOVER.md` said the partial indexes "can serve
them". That check ran in a throwaway `postgres:16` container as the owner role,
without `raseed_app` and without FORCE row-level security, so it did not test what the app does. Task 8's EXPLAIN as
`raseed_app` shows that under RLS the condition `lower("docNo") LIKE …` cannot be an index condition, because
`lower(text)` and `textlike` are not leakproof. The two expression indexes from `20261219100000_m23b_docno_search`
are therefore not used for the match; the tenant's rows are still reached through a `companyId` index and filtered.
The pattern is also a bound parameter, so a prefix bound needs a custom plan even for the owner. What stays true: on
2026-12-19 production held 1,983 movements (168 with a `docNo`) and 0 transfers, so the plain index build was safe and
the effect today is negligible. The fix is owed (`docs/M24-CLOSEOUT.md`): pin the behaviour with an EXPLAIN-as-`raseed_app`
e2e, then drop the two indexes or replace them with a stored folded column compared with leakproof operators (check
`proleakproof` first; never mark a function LEAKPROOF). D-193 carries an update note.

**A rule learnt.** An index on `type` is not usable from a Prisma enum filter: Prisma sends `CAST($1 AS
"MovementType")`, which the planner does not fold to a constant, so a partial or full index on `type` is not chosen.
A query that needs a type-filtered index is written as tagged raw SQL with enum literals.
`ReportsService.returns()` is the one current case (7 to 9 ms, bounded).

**Consequences.**

- The save and card paths depend on checkpoints being right. The nets: the property test, the checkpoint oracle in
  `valuation-property.e2e-spec.ts` at K = 3, `ledger-checkpoints.e2e-spec.ts` (Task 5's eight cases, each ending in a whole
  replay comparison, plus the final fix wave's two; all passed in CI run 3), the card's trusted-against-untrusted
  comparisons, reconcile's checkpoint check every run, and `valuation:recompute` as the repair.
- After a rollback and a roll-forward, the first save on each ledger the old release touched is a full replay.
- A recent return naming an old issue makes a card request with no `to` fold its closing segment from that issue:
  on the 10k ledger the default page went from 100 to 184 ms to 286 to 471 ms (medians, five runs). Performance only,
  deferred.
- **Tests.** Tasks 1 to 4's e2e specs passed in CI run 1, which failed only on the forced-JIT leg of
  `sync-reference.e2e-spec.ts` (ledger ruling 9 added a warm-up statement; the leg measured 157 ms in CI run 2, the one
  run since, so the failure is not seen since, and the cause stays of medium confidence). CI run 2, on the Task 9
  commit: API e2e 2,142 of 2,143 passed; the one failure was `schema-indexes.e2e-spec.ts` "void, force_generic_plan"
  (item 10, fixed in the final fix wave); unit, browser, build, images, upgrade-from-release and gitleaks passed. The
  final fix wave's e2e cases first ran, and passed, in CI run 3 (API e2e 2,147 of 2,147); the runs are recorded in `docs/M24-CLOSEOUT.md` "Gates". Locally,
  the unit files and mutation runs in each task report, the opt-in perf spec (`perf.e2e-spec.ts`, `load.e2e-spec.ts`)
  and `bash scripts/ops-job-test.sh` (passed in Task 7, then again in the controller's run on the Task 8 commit, which
  included the four cases Task 7's fix round added; the controller's first run there failed only because the local
  test database lacked the Task 8 migration).

---

## D-194 — Three minors parked by M23's final review: the audit entity box, the invalid-period notes, the catalogue's quantity cell

**Date:** 2026-12-19. **Status:** accepted. **Scope:** web only; no API, schema or migration change.

**Context.** M23's final re-review left three minor findings open, and the controller parked them for M23-b. M23-b
(D-193) did not take them: the only record was that plan's working ledger, which was deleted when M23 merged, so D-193
and `docs/M23B-CLOSEOUT.md` said the notes "have no record". They did. This entry is that record, and the fix.

**Decision.**

1. **Audit log, entity box** (`useEntityDraft` in `apps/web/src/routes/AuditLog.tsx`). Pressing "Clear filters" or
   "Clear all" blurs the box first, and the blur commits the typed text. When that write and the clear land as one
   address change, the address never shows the typed text, so no echo emptied the box and the cleared text stayed in
   it. The hook now has `reset()`, which drops a running pause, forgets pending echoes and empties the box.
   `clearFilters` and the entity chip's removal call it before they write the address.
2. **Dashboard and Reports, the invalid-period note.** Both notes were `role="status"` elements added to the page
   already filled, which screen readers do not reliably announce. Each screen now says its note through
   `useAnnounce` (the one live region, `LiveAnnouncer`) when the period becomes invalid, including on arrival from a
   link, and the visible paragraph is plain text.
3. **Dashboard, a link that names one day.** `?from=2026-01-05` alone showed the default end day in its field but
   sent neither day and said "both dates are needed" beside two filled fields. The dashboard now asks with the pair
   its fields show, as Reports already did. A day cleared by hand stays in the address as `from=` and is still
   invalid, with the note.
4. **Catalogue, the quantity cell with no figure.** Its hidden text was "not available". Below `sm` the column header
   is not shown, so the phrase stood alone. `catalog:notAvailable` now reads "quantity not available" (Arabic
   "الكمية غير متاحة").

**Consequences.** A dashboard link with one day now filters the movers by that day and the default for the other; it
used to show the default 30 days. The Arabic phrase wants the same native read as the rest of the copy.

**Tests.** `AuditLog.test.tsx` "Clear filters inside the pause empties the box and the address, and the text does not
come back" (fails with `reset()` removed); `Dashboard.test.tsx` "a link with only the start asks with the default end
its field shows" and the announcement assertions on the invalid-window cases; `Reports.test.tsx` "does not ask while
the period is invalid (from after to)"; `Catalog.test.tsx` "shows a dash with "not available" while stock loads, and
the list does not wait".

---

## D-193 — M23-b: global search: one read route, two document-number indexes, a search dialog in the top bar (M23-b)

**Date:** 2026-12-19
**Status:** Decided. D-192 ruling 3 fixed the shape (the two roles, what is searched, five a group, online only, one
route under RLS, expand-only indexes). The plan's ten rulings (`docs/superpowers/plans/2026-12-19-m23b-global-search.md`)
and the controller's `Ruling:` lines in the SDD ledger (`.superpowers/sdd/2026-12-19-m23b-global-search/progress.md`) add
to it. They were made under the same delegation as D-192's, and the owner can reverse any of them. Each has its
alternative and its cost if wrong. The change is additive: one new route, one migration that only adds indexes, no new
error code, no new dependency and no `CLIENT_LEVEL` bump (it stays 2). Record: `docs/M23B-CLOSEOUT.md`. Pull request #51.

**Context.** D-192 ruling 3 moved global search out of M23 because it needs a route and a migration. Checklist 01 held it
open as "Global search (items, transfers, documents) for manager roles".

**What was built.**

- **The route.** `GET /search?q=` (`apps/api/src/search/`: `SearchController`, `SearchService`, `like.ts`).
  - It is open to MANAGEMENT and STORES_MANAGER (`@Roles`). An ACCOUNTANT or a STOREKEEPER gets 403.
  - `q` is trimmed, then 2 to 100 characters (`globalSearchQuerySchema`, `GLOBAL_SEARCH_MIN`, `GLOBAL_SEARCH_MAX` in
    `packages/shared/src/schemas/search.ts`). Anything else is `422 VALIDATION_FAILED` with `details.fields` naming `q`,
    through the existing `ZodValidationPipe`. No error code was added.
  - The answer is `{ items, transfers, movements }` (`globalSearchResponseSchema` in
    `packages/shared/src/schemas/responses.ts`), at most five rows in each (`GLOBAL_SEARCH_GROUP_LIMIT`).
  - Four reads run in turn on `this.prisma.db` inside the request's tenant transaction. The first is a Prisma read of
    the company's time zone (`company.findFirstOrThrow`, selecting `timezone`, under RLS), used to turn each
    `occurredAt` into the company's `day`. The other three are the items, transfers and movements queries. Each raw
    query states `"companyId"` itself, as `ItemsService.searchIds` does, and RLS applies as well.
  - **Items:** the code, the English name or the Arabic name contains the folded term (`searchFold` and its SQL twin
    `raseed_search_fold`, D-099). A code that starts with the term sorts first, then code order. Inactive items are
    included. A term that folds to nothing (two tatweels, say) answers `items: []`, not every item.
  - **Transfers and movements:** the document number starts with the term, in any case (`lower("docNo") LIKE`). Newest
    first. A voided movement, a VOID movement and a transfer's own movements are left out of the movements group.
  - `day` is the company's calendar day of `occurredAt` (`dayInZone`, D-024), not a UTC date.
- **The migration** `20261219100000_m23b_docno_search`: two partial expression indexes,
  `transfers_companyId_docNo_search_idx` and `movements_companyId_docNo_search_idx`, each on
  `("companyId", lower("docNo") text_pattern_ops) WHERE "docNo" IS NOT NULL`.
  - It only adds indexes, so it is expand-only: the previous release's API runs unchanged on it, and the migration may
    run before or after the new API.
  - Plain `CREATE INDEX IF NOT EXISTS`, not `CONCURRENTLY` (the M13 reason, `docs/OPERATIONS.md` §4). `IF NOT EXISTS`
    makes it a no-op where an operator has already built an index of that name by hand.
  - `text_pattern_ops`, because the database's collation is not `C`, so a plain btree cannot serve `LIKE 'abc%'`.
  - SQL only. Prisma cannot express them, so `schema.prisma` documents them in `///` comments on `Movement` and
    `Transfer`, and the drift check is not changed.
- **The web** (`apps/web/src/components/shell/`): `GlobalSearchDialog` and a search button in `AppShell`'s top bar.
  - The button (`data-testid="topbar-search"`) is shown only when `COMPANY_WIDE_ROLES` includes the session's role,
    which is exactly the two roles the route admits. The server decides regardless.
  - The dialog is the kit `Dialog` holding one combobox and one listbox of three labelled groups, with the focus kept in
    the box (`aria-activedescendant`). Down and Up walk every option across the groups and wrap, Enter opens the active
    one, and a click opens one.
  - Nothing is asked below two characters after trimming, and nothing offline (the dialog says "Search needs a
    connection."). The term is sent after 300 ms. An answer to an earlier term never replaces a later one. The count is
    announced. User text (names, codes, document numbers, the typed term) sits in `<bdi>`.
  - An item opens `/items/<id>/card`, a transfer opens `/transfers/<id>`, and a movement opens the item card on the
    movement's project and day (`?projectId=&from=&to=`, the day as both ends).
  - Escape has two steps (see the ruling on `type="text"` below): with the list open it closes the list and keeps the
    text and the dialog; with the list closed it closes the dialog.
  - Copy is in `locales/en` and `locales/ar` (`common:search.*`).
- **Pinned by:** `apps/api/test/search.e2e-spec.ts`, `apps/api/src/search/like.test.ts`,
  `apps/web/src/components/shell/GlobalSearchDialog.test.tsx`, `AppShell.test.tsx`, `e2e/m23b-search.spec.ts` and the
  search cases in `e2e/a11y.spec.ts`. The role matrix row and the tenancy probe's `listQuery` entry for `GET /search`
  are in `apps/api/test/fixtures/role-matrix.ts` and `apps/api/test/tenancy-generated.e2e-spec.ts`.

**Decision: the plan's ten rulings.**

1. **The dialog is a static import in `AppShell`, not a lazy chunk** (the M23 plan suggested lazy).
   - A lazy chunk that fails after a deploy makes `lazyRoute`'s `loadOnce` reload the page, and the search button sits
     above every form, so a reload could discard a half-entered movement. `AppShell` is already outside the initial JS,
     and `SupportDialog` is imported the same way.
   - *Alternative:* `lazyRoute(..., { clearsFlag: false })`. *Cost if wrong:* a few KB in the shell chunk. CI's
     `check-bundle-size` (100 KB a lazy chunk, and the initial budget) is the proof.
2. **Movement results leave out voided rows, VOID rows and transfer movements** (`voided`, `type = 'VOID'`,
   `transferLineId IS NOT NULL`).
   - A corrected receipt would otherwise show twice, and a transfer's document number already finds the transfer.
   - *Alternative:* include them. *Cost if wrong:* a manager looking for a voided receipt by its number does not find it
     here; the item card still shows it.
3. **One result per movement, newest first.**
   - A delivery note with twelve lines can fill the five rows with one document.
   - *Alternative:* one row per document with a line count, but a document has no screen of its own to open. *Cost if
     wrong:* the manager types more of the number, or opens one line and reads that day's ledger.
4. **Document numbers match by `lower()` prefix, not through the D-099 fold.**
   - An index on `raseed_search_fold` would go stale whenever the fold function is replaced. So Arabic-Indic digits do
     not match: `٤٥` does not find document `45`.
   - The term is lower-cased in the API with JavaScript's `toLowerCase()` and the column with Postgres's `lower()`
     (the final review's minor 5). The two agree on ordinary letters, but they can differ on a few exotic ones, so a
     document number written with such a letter may not match its own lower-case typing. No test covers it.
   - *Alternative:* match through the fold. *Cost if wrong:* a new index and a `REINDEX` rule for fold changes.
5. **Item results put a code-prefix match first, then code order; inactive items are included and marked.**
   - The catalog shows inactive items to these roles too.
   - *Alternative:* plain code order, or active items only. *Cost if wrong:* a code match sits among name matches, or a
     manager cannot find a retired item by its code. Either is one line in the `ORDER BY` or the `WHERE`.
6. **No keyboard shortcut.**
   - A single-key shortcut needs an off switch (WCAG 2.1.4), and Ctrl+K belongs to the browser in Firefox.
   - *Cost if wrong:* one `keydown` listener later.
7. **No "see all" link and no paging.**
   - Five a group is D-192's ruling, and the item list has its own search.
   - *Alternative:* a link to the filtered list. *Cost if wrong:* a manager with a common term sees five rows and types
     more.
8. **The button shows offline too, and the dialog then says it needs a connection** (D-192 ruling 3), rather than the
   button vanishing with the network.
   - *Alternative:* hide the button offline. *Cost if wrong:* a tap that answers "Search needs a connection." instead
     of nothing to tap.
9. **`transfers` is not added to the upgrade fixture's table list** (`scripts/ci/upgrade-from-release.sh` step 4: "a row
   in every table a migration since release alters, backfills or constrains").
   - An index does none of the three, and `lower()` cannot fail on a `varchar`.
   - *Alternative:* add a transfer row to the fixture. *Cost if wrong:* nothing at runtime; one fixture row later.
10. **The plan gets no advisor review** (`docs/AGENT-HANDOVER.md` §6 step 3): the owner turned the advisor off for this
    session. The plan's self-review stands in.
    - *Alternative:* an advisor read before building. *Cost if wrong:* a flaw an advisor would have caught shows up
      during the build or review instead. The final review found no critical or important issue.

**The controller's rulings during the build** (the ledger's eleven `Ruling:` lines, in order, verbatim, each with the
alternative it set aside; the cost is in the line):

1. the shared query schema and constants go in a new packages/shared/src/schemas/search.ts — search is not a report —
   one more barrel line — nothing if wrong.
   - *Alternative:* `report.ts`, which the plan's Files line also allowed.
2. plan rulings 1-10 stand as written in the plan header (static dialog import; voided/VOID/transfer movements left
   out; one row per movement; lower() prefix; code-prefix first; no shortcut; no see-all; button shown offline;
   transfers not in the upgrade fixture; no advisor review).
   - *Alternative:* revise any of them before building; none was.
3. item and movement name fields are `string | null`, as the existing itemSchema — the brief delegated it — T3 must
   render a null name — nothing if wrong.
   - *Alternative:* non-null name strings, which would fail on an item with one name.
4. movements[].type and transfers[].status follow responses.ts's own convention (plain strings where the file uses
   them), not the brief's enums — a newer API must not break an older client that parses — none.
   - *Alternative:* enums for both. The movement type is a plain string; the transfer status stays the enum, as
     `transferViewSchema` has it.
5. the prefix-order test uses A-9 "Cement board", not the plan's X-9 — X-9 sorts after CEM-1 by code, so the plan's test
   could not fail — none.
   - *Alternative:* the plan's X-9, a test that cannot fail.
6. subagent commits keep a truthful `Claude Sonnet 5.5` trailer (M23 precedent), not the plan's Fable line — attribution
   only.
   - *Alternative:* the Fable trailer the plan names, which would misname the author.
7. the search box is type="text" + inputMode="search", not type="search" — Chromium's type=search consumes an Escape to
   clear the text, making three presses; T4 asserts two — loses the native clear "x" — one attribute.
   - *Alternative:* `type="search"`, with the native clear button and three Escape presses.
8. push and open a draft PR now (CI run 1 of 4), before Task 5 and alongside the final review — CI is the only test gate
   and the close-out must quote its result — one run of the budget.
   - *Alternative:* push once at the end, which would leave the close-out with no CI result to quote.
9. the one fix wave takes final-review minor 1 (a stale option must not be pickable), the two comment fixes (listQuery
   probe scope; likePrefix doc), and explicit en-CA date options in m23b-search.spec.ts, plus whatever CI run 1 fails — a
   second push is needed for Task 5 anyway — a few lines; the other minors are left as triaged.
   - *Alternative:* take every minor. *Cost:* more code in a fix wave that no review has read.
10. Fix wave: parked — the count announcement depends on `data`, not on what is shown, so an answer arriving after
    further typing is announced while hidden, and a re-fetch of the same term announces again — Ruling: real, minor,
    deferred to a later touch of the dialog — a screen-reader user hears a count for a list that is not shown yet.
    - *Alternative:* fix it in the fix wave (the announcement would depend on what is shown). The fix wave's re-review
      found it after the fix wave, and a second wave was not opened for it.
11. Fix wave: parked — during the pause after typing more, neither the list nor the loading status shows — Ruling:
    real, cosmetic, deferred — a blank box for about a quarter of a second.
    - *Alternative:* keep the loading status up through the pause. *Cost:* as the line says, a blank box for a short
      moment (the pause is 300 ms, `SEARCH_DELAY_MS`).

**Other decisions of the build, owed to the owner as questions** (none was in the plan; each is small and reversible):

- **The search box is `type="text"`** (ledger ruling 7 above, not plan ruling 7). It loses the browser's own clear "x".
- **A footer Close button, and two copy keys the plan did not list.** The plan's list of locale keys had no `close` and
  no `results`. The dialog has a footer Close button (`common:search.close`), and its listbox needs an accessible name
  (`common:search.results`). *Alternative:* no footer button (Escape and the dialog's own close only); the listbox name
  could not be dropped. *Cost if wrong:* two Arabic words more for the native read.
- **An unknown movement type is shown as it came, in a neutral badge** (a newer API than the web). Pinned by
  `GlobalSearchDialog.test.tsx` `an unknown movement type does not break the list`.

**What the reviews found.** Each task had its own review. Task 1, 2 (after one fix commit), 3 (after one fix round) and 4
were approved. The final review, over the whole branch at the commit before the fix wave, found no critical and no
important issue and called it ready to merge after CI. Its five minors and two open questions are in
`docs/M23B-CLOSEOUT.md`; the open questions went to `docs/runbooks/release-qa.md` "M23-b checks". CI run 1 failed one
test (`pwaConfig.test.ts`: every `dvh` utility in `src` needs a `vh` fallback, and the dialog used `max-h-[50dvh]`); a
fix wave, since landed, takes that failure with the final review's first minor. Its re-review found all five findings
addressed and no new critical or important issue, and left two new minors parked (ledger rulings 10 and 11, above; both are
listed in `docs/M23B-CLOSEOUT.md` "Deferred").

**Not built, and why.**

- A `/search` source in `apps/api/test/perf/load.e2e-spec.ts`, so no `EXPLAIN` of the new route is automated.
- E2E cases for the items limit, the transfers limit and the transfers order.
- A retry for the same term after an error (the box must change to ask again).
- ACCOUNTANT access (D-192 ruling 3's alternative).
- **The two notes an earlier session queued for M23-b** ("the audit-log entity-draft edge" and "the pre-filled
  role=status notes") have no record in D-192, `docs/M23-CLOSEOUT.md` or any workspace. Nothing was built for them. The
  question for the owner: what were they? (Update, D-194: they were minors parked by M23's final re-review, recorded
  only in that plan's deleted ledger. D-194 states and fixes them.)

**Update, D-195 (2026-12-19): a correction.** The two partial indexes under "What was built" were added to serve the
document-number queries, and the controller's M23-b release check on 2026-12-19 found that both queries used them.
That check was wrong: it ran as the owner role in a throwaway container, without `raseed_app` and without FORCE
row-level security. Under RLS, as the app runs, `lower("docNo") LIKE …` cannot be an index condition (`lower(text)` and
`textlike` are not leakproof), so neither index is used for the match; each tenant's rows are reached through a
`companyId` index and filtered. The route's answers are unaffected, and at today's size (1,983 movements, 168 with a
`docNo`, and 0 transfers on 2026-12-19) so is its speed. The fix is owed in `docs/M24-CLOSEOUT.md`; D-195 has the
detail.

---

## D-192 — M23: tables and lists: sorting, sticky headers, cards on phones, remembered filters, date ranges, import paging, bottom navigation (M23)

**Date:** 2026-12-19
**Status:** Decided. The plan's twelve rulings were made by the controller under D-190's delegation ("go with your
recommendations"); the owner can reverse any of them. The rest come from the pre-flight rulings R1 to R7
(`.superpowers/sdd/2026-12-19-m23-tables-and-lists/preflight-rulings.md`) and the controller's `Ruling:` lines in the
SDD ledger (`progress.md`, same folder), each with its cost if wrong. There are two additive, opt-in API changes. There
is no migration and no new route, error code or dependency, and no `CLIENT_LEVEL` bump. Record: `docs/M23-CLOSEOUT.md`.
Global search is built to ruling 3 in **M23-b**, not here. Item 14 is a note for the owner.

**Context.** D-190 part 4 gave M23 the table and list lines of checklists 01, 02 and 03. D-191 item 13 and the M22
close-out's "Deferred to M23" added four debts:
- specific blur messages on `ItemForm`;
- an error summary on `MovementEntry`;
- `TransferNew`'s destinations read in parallel;
- `TransferNew`'s summary ids.

**Premises found false** (the plan's "(shifted)" list, checked on 2026-12-19, plus four found while building):

- The date-range line is the dashboard's, and it needs the API. `GET /dashboard` took no input, and the movers window
  was the fixed `DASHBOARD_MOVER_DAYS`. Reports, the item card and the audit log already had a period. So M23 is not
  web-only.
- "Paging for the unbounded lists" means one list. Only `GET /imports` could not reach its older rows (the 50 newest,
  `LIST_LIMIT`). Alerts, users and projects are bounded or grouped (ruling 11).
- A sticky header cannot stick to the page. `TABLE_WRAP` scrolls on one axis, so it is the sticky container on both. A
  header sticks only inside a box bounded in height (ruling 6).
- There are fewer wide tables than the checklist implies. The item list already stacks (M21). Users and Transfers are
  not tables. The edit-request table is a three-column diff. Reports' windowing needs one row height. That leaves
  Assets, AuditLog, Plan, the item card ledger (`CardTable`) and import history.
- The `TransferNew` summary-id bug was in `ItemPicker`, which hard-coded `INPUT_ID = 'movement-item'`. Two unselected
  lines rendered one DOM id twice.
- Only the storekeeper's `TransferNew` read can run in parallel. A stores manager's source needs the project list first.
- `MovementEntry`'s summary changes focus. The old `focusInvalid` test changed with it (ruling 12).
- Found in execution: R7's wording "`thead th`" was wrong, because `position` is not inherited and `THEAD_STICKY` sits
  on the `thead` (item 13).
- Found in execution: "`e2e/a11y.spec.ts` needs no edit" was wrong. The fixed bar overlaps scrolled text by design
  (item 13).
- Found in execution: the plan's text for custom-field summary entries left them unlabelled. Two failing fields read
  the same (item 13).
- Found in execution: a full-suite "HomeGate timing flake" in Task 6 was not the CI failure later seen in
  `HomeGate.test.tsx`. That one came from Task 9's new `useCompanyTimeZone` read, which the test did not spy.

**Decision: the twelve rulings.**

1. **Bottom navigation for every role, below `lg`: four links and no "More".**
   - The links come from `BOTTOM_NAV` in `components/shell/BottomNav.tsx`, as paths looked up in `NAV_ENTRIES`, so
     labels and icons cannot drift from the drawer:
     - STOREKEEPER: Record movement, Transfers, Items, Alerts.
     - STORES_MANAGER: Dashboard, Record movement, Items, Alerts.
     - MANAGEMENT: Dashboard, Reports, Items, Alerts.
     - ACCOUNTANT: Reports, Items, Transfers, Alerts.
   - Alerts carries the open count through `AlertsCountBadge` (`AppNav.tsx`), from the store the sidebar reads.
   - The top bar's own "Record movement" link (`topbar-record-movement`) is gone, so a phone shows one link of that name.
   - While the drawer is open the bar is `aria-hidden` and `inert`.
   - The bar is left off paper. Task 11's review (I1) found it printed over every page, because print widths are below
     `lg`. A `@media print` rule in `index.css` hides `.bottom-nav` and releases `.bottom-nav-space`'s padding
     (`BottomNav.test.tsx` `is left off a printed page, with the room kept for it`). The submit bar's print offset
     (`inset-block-end: var(--bottom-nav)`) is left as it is (final review): its rule is `max-width: 639.98px`, and
     print widths are wider, so it never applies on paper.
   - *Alternative:* the storekeeper only, as the checklist words it. *Cost if wrong:* the other roles get a bar they did
     not ask for; removing it for a role is one line in `BOTTOM_NAV`.
2. **The bottom bar and movement entry's sticky submit share the foot of the screen.**
   - Below `sm`, the submit bar sits directly above the bottom bar. In `index.css`, `.entry-submit-bar` is at
     `inset-block-end: var(--bottom-nav)`.
   - Nothing depends on focus: a bar that came back on a blur would move Submit under the finger (D-191 item 14).
   - A fixed bar stays at the foot of the layout viewport, behind an Android keyboard.
   - Pinned in `e2e/m1-flow.spec.ts`'s geometry step at 360 and 320 px: the submit bar's bottom is at or above the bottom
     bar's top, and both boxes are the same after `date.blur()`.
   - *Alternative:* no bottom bar on form screens. But the storekeeper's home is movement entry (D-100). *Cost if wrong:*
     about 57 px less height on movement entry at every moment. The owner's Android run (R24) checks it.
3. **Global search (built in M23-b) is for MANAGEMENT and STORES_MANAGER only.**
   - It searches items (code and both names, the D-099 fold) and the document numbers of transfers and movements.
   - It shows five results a group, online only; offline the dialog says it needs a connection.
   - It uses one new route, `GET /search?q=` (2 to 100 characters), under RLS, and expand-only `docNo` indexes.
   - The checklist line stays open until M23-b.
   - *Alternative:* add ACCOUNTANT, scoped to their projects. *Cost if wrong:* an accountant asks for it; adding the role
     is a decorator, a scope filter and a role-matrix row.
4. **Only lists wholly on screen sort:** flat reports (no subtotal rows, no sections) and the plan.
   - Keyset-paged lists keep the server's order: the item list, assets, transfers, the audit log, import history and edit
     requests.
   - Ledgers stay chronological. Exports keep the server's order: `Reports.tsx` sends no sort to the download.
   - Pinned in `Reports.test.tsx`: `a grouped report offers no sort buttons`, `a sectioned report offers no sort buttons`,
     `a windowed report sorts every row, not the window`, `the totals row stays last after sorting`, `the download sends
     no sort`.
   - *Alternative:* server-side sort keys on the paged lists. *Cost if wrong:* a manager wants the item list by name,
     which needs a cursor shape per sort key plus indexes (M24 territory).
5. **Where sort state lives.**
   - A report's sort is in the address (`sort`, `dir`). It is never persisted, and a report change drops it in the same
     write (`setMany(..., { drop: ['sort', 'dir'] })`).
   - The plan's sort is component state, keyed to the project, so another project starts unsorted.
   - The first activation sorts ascending; the next flips.
   - *Alternative:* persist the sort with the filters. *Cost if wrong:* nothing stored to migrate.
6. **Sticky headers inside a bounded box, from `sm` up.**
   - `TableWrap sticky` adds `TABLE_SCROLL_Y` (`.table-scroll-y`: at most 70 % of the screen, with a vh fallback).
   - `THEAD_STICKY` (reports) or `STACK_THEAD_STICKY` (stacked tables) keeps the header at the box's top.
   - It is used by reports, the plan, assets, the audit log, the item card ledger and import history.
   - Below `sm` the stacked tables are cards and the box is unbounded. Print unbounds it.
   - *Alternative:* a page-level header synchronised by JavaScript. *Cost if wrong:* a nested scroll on desktop;
     reversing it is one class.
7. **Cards on phones, below `sm`: Assets, AuditLog, Plan, the item card ledger and import history.**
   - They use the item list's M21 pattern: explicit roles (`role="table"`, `row`, `cell`) and the `STACK_*` constants
     in `components/ui/table.ts`.
   - Labelled cells carry `data-label` from `cellLabel` (`components/ui/cellLabel.ts`), drawn by `STACK_LABEL` as
     generated content. Other fields show from `sm` up.
   - Reports stay a named, keyboard-scrollable table at every width: they are documents with exports, and windowing needs
     one row height.
   - Below `sm` a stacked table's header row is not displayed (`STACK_THEAD` is `hidden sm:table-header-group`, final
     review I1). An sr-only header kept the columns a card drops, so a reader could name the wrong one, and the plan's
     sort buttons took the focus while invisible (WCAG 2.4.7). Each card cell names itself: a `data-label`, the row
     header, a named button, or the item list's quantity with its unit. **So a phone held upright does not sort the
     plan**; it sorts from `sm` up, a phone turned sideways. Pinned in `table.test.ts` `a stacked header is not displayed
     below sm, never merely visually hidden` and `e2e/a11y.spec.ts`'s computed-style test.
   - *Alternative:* cards for every table, reports included. *Cost if wrong:* an accountant on an upright phone does not
     see unit cost and value on the ledger; landscape or the PDF shows them.
8. **Filters persist per user per screen** in `localStorage` under `raseed.filters.<userId>.<screen>`.
   - The hook is `components/usePersistedFilters.ts`; the prefix is `LOCAL_USER_PREFIX.filters`
     (`offline/localUserState.ts`). Sign-out clears the filters with the recent items.
   - The address always wins, so a link is never overridden by a stored filter.
   - Persisted: Reports (`report`, `projectId`), Transfers (`tab`, `status`, `projectId`), the audit log (`entity`,
     `action`).
   - **Dates are never persisted**, because a stored absolute window goes stale.
   - The item card shows chips but persists nothing.
   - Offline (`enabled: !offline` on Transfers), stored filters are neither applied nor written.
   - Chips are `components/ui/FilterChips.tsx`; values sit in `<bdi>`. After a removal, focus moves only once the
     removal has reached the chips, so a render before the router's transition lands does not spend it (final review m1).
   - The audit log's entity box keeps its own text and writes the address 300 ms after the last keystroke and on blur,
     taking the address's value only when it changes from elsewhere (final review I2: a box driven only by the address
     could drop characters or move the caret while each keystroke's navigation committed).
   - *Alternative:* keep filters across sign-out, or persist a preset name. *Cost if wrong:* a user re-picks filters
     after signing in again, or re-picks a period.
9. **Date-range presets** (`components/ui/DateRangeFields.tsx`).
   - The presets are Last 7 days, Last 30 days, Last 90 days and This month. Custom shows only while the dates match no
     preset.
   - "All dates" is offered only where an empty range is allowed (item card, audit log).
   - Days are company-zone days (D-024). `DateRangeFields` freezes today at mount, or takes the screen's frozen day
     (Reports, the dashboard), so a default window still reads as its preset after the company's midnight (final review
     m2).
   - Defaults are unchanged: reports and the dashboard's movers the last 30 days, the item card and the audit log none.
     Reports now take their default from `presetRange('last30')`.
   - *Alternative:* two free date fields with no presets. *Cost if wrong:* a user wants another preset, which is one
     entry in the list.
10. **The dashboard's range applies to the movers cards only.**
    - Stock value, value by project, in transit and open alerts stay "now" figures.
    - The range lives in the address (`/?from=&to=`) and is not persisted.
    - The answer echoes the window it used (`moversFrom`, `moversTo`), and the caption and the movers link use that
      echo. The shared type has them optional, as an older API omits them (final review M-b).
    - The web sends a window only when `dashboardQuerySchema` accepts it. A cleared day, or a reversed or garbled pair
      from a link, asks for the server's default, and a status note by the fields says so
      (`common:dashboard.invalidRange`), so a 422 never replaces the "now" figures (final review I3; `Dashboard.test.tsx`
      `a reversed window asks for the default and still shows the stock figures, with a note by the fields`).
    - *Alternative:* apply the range to every figure. That would be a valuation-at-a-date report, a different feature.
      *Cost if wrong:* a manager expects past stock values from the range; that is new report work.
11. **Lists that stay unpaged:** users (bounded by seats), projects (bounded by the plan and, at pilot size, by use) and
    alerts (derived, grouped, "Show all").
    - Only import history is paged.
    - Checklist 01 "Pagination or virtualization" and 03 "Paginated or cursor-based fetching" are offered as
      `Amended (D-192)`.
    - *Alternative:* page all three. *Cost if wrong:* a company with hundreds of archived projects scrolls; paging it
      follows Task 10's pattern.
12. **`MovementEntry` gets the summary the other long forms have, and the summary takes focus** (replacing
    `focusInvalid`), so all four long forms behave alike (D-191 item 2).
    - The over-issue warning is not an error (D-097) and is not listed.
    - The summary is `ErrorSummary` with `id="movement-form-errors"`. Its entries follow the page's order, and it stays
      up while a resubmitted request is out.
    - *Alternative:* keep focus-first-invalid on movement entry, as in M22. *Cost if wrong:* a sighted storekeeper lands
      on the summary, one tab from the field.

**The two API changes** (both additive and opt-in, `docs/API-CHANGELOG.md` "M23"):

- **`GET /dashboard?from=&to=`.** Company days, both or neither, `from` not after `to`, the `to` day included whole
  (`zonedDayBounds`). The schema is `dashboardQuerySchema` in `packages/shared/src/schemas/report.ts`.
  - Without the keys the endpoint answers as before, plus `moversFrom` and `moversTo`. "Byte for byte" here means every
    existing field is unchanged and two echoed fields are added (controller ruling; cost if wrong: a strict client sees
    two extra keys, and none exists).
  - One day without the other, or a bad window, is `422 VALIDATION_FAILED` with `details.fields`.
  - Pinned in `apps/api/test/dashboard.e2e-spec.ts` "the movers window".
- **`GET /imports?limit=&cursor=`.** A `(createdAt, id)` keyset (D-129) answering `{ imports, nextCursor }`
  (`importJobPageSchema` in `packages/shared/src/imports/issues.ts`).
  - With neither key it answers the bare array of the 50 newest, as before.
  - The existing `@@index([companyId, createdAt])` serves it, so there is no migration.
  - Pinned in `apps/api/test/imports-upload.e2e-spec.ts` (paging, the bare array, a forged cursor, tenant isolation,
    `limit=101`).
  - The web reads a bare array as one last page (`api.listImportPage`).

**Pre-flight rulings (binding on the briefs):**

- **R1.** Numbers and dates sort on the raw `row[key]` value (numbers through `dec`, dates as ISO strings). `cellText`
  is used only for text. A fixture value of 1,000 or more makes a formatted-string sort fail.
- **R2.** `Catalog` adopts `STACK_TD`, `STACK_TABLE`, `STACK_THEAD` and `STACK_TBODY` only, and keeps its own row class.
- **R3.** The dashboard computes its default window locally with `presetRange('last30', today)` and sends `from` and
  `to` only when both are set. One cleared date sends neither. The final review (I3) narrowed it: only a window
  `dashboardQuerySchema` accepts is sent.
- **R4.** No computed-style check is run locally; R7 moves that proof to CI.
- **R5.** Stored filters restore only when the address carries none of the screen's persisted keys. A partial address
  (the app shortcut `?tab=incoming`) suppresses restoring the others. Accepted.
- **R6.** The commit trailer stays the Opus line. Item 13 records the exception.
- **R7.** One Playwright check in a real browser, run by CI: `e2e/a11y.spec.ts` "sticky table headers and asset cards,
  as the browser computes them (M23)", plus the bar stacking in `e2e/m1-flow.spec.ts`.
  - It checks that the report `thead` computes `sticky` at 1024 px.
  - It checks that an Assets card row computes `flex` at 360 px.
  - Its addendum checks that the Assets `thead` computes `sticky` at 640 px.
  - The existing 320 px axe pass already covers Assets and the audit log.

**13. The controller's rulings during the build** (the ledger's 15 `Ruling:` lines, in order):

- R7 adds the Playwright step to Task 11, because jsdom cannot prove CSS. Cost: a flaky geometry check, fixed forward.
- Task 2's minor M1 is parked. It is a scratch-report note about a transient failure during a concurrent kit edit.
- Task 3's `locales/locales.test.ts` allow-list gains `table.cellLabel`: its Arabic value is a placeholder plus a colon,
  the same as `sync.facts.*`. Cost: one key escapes the Arabic-script guard.
- Task 6's fix round waited for Task 7's report, so that a consumed input was not changed mid-measurement. That fix round
  also fixed the kit defect Task 7 exposed: a restore cleared its pending values in the same tick as the address write,
  so one render read null.
- `/dashboard` "byte for byte" means the existing fields are unchanged plus `moversFrom` and `moversTo` (above).
- The one-line `HomeGate.test.tsx` spy fix (`useCompanyTimeZone`) was checked by the controller, not re-reviewed.
  Cost: CI catches it.
- `--bottom-nav` is `calc(3.5rem + 1px + env(safe-area-inset-bottom))`: the bar's top border is real height. Cost: 1px.
- R7(a) reads the `thead`, not `thead th`: `THEAD_STICKY` is on the `thead`, and `position` is not inherited. The
  plan's wording was wrong. Cost: none.
- `outOfView()` in `e2e/a11y.spec.ts` also excuses, at 320 px, a node whose box meets `.bottom-nav`'s rectangle.
  - Reason: a fixed opaque bar overlaps scrolled text by design, and axe reports that text as incomplete.
  - The review confirmed the excuse is scoped to the bar's rectangle. It never covers the bar's own text, and since the
    Task 11 fix round never excuses anything inside `.entry-submit-bar`, so Submit sliding under the bar still fails.
  - Cost if wrong: an overlap regression under the bar goes unseen.
- Task 11's minor M4 is parked: `act()` warnings from the alert store in `AppShell.test.tsx`, the same class as the
  existing `AlertBanner` and `AppNavLinks` warnings. Cost: noisy output.
- Three pushed commits keep a trailer naming Sonnet 5.5 (an exception to R6). The trailer is truthful about which model
  wrote them. Cost: attribution only.
- The Task 13 brief was overridden: summary entries carry the field label ("Gate: This field is required.", through
  `common:table.cellLabel`), per WCAG 2.4.4. Cost: slightly longer summary text.
- The CI a11y fix `b384fa00` was accepted without re-review.
  - `offlineReadyLanded()` waits for the service worker's "ready to work offline" status before the stores manager's
    first scan, mirroring the documented storekeeper fix.
  - Nothing about the verdict was relaxed. Cost: one more CI round.
- Task 15's review was folded into the final whole-branch review, as in M22: the docs-only diff was read against the code
  there. Cost: a wrong tick is caught there or by the owner.
- The final review's `STACK_THEAD` fix (hidden below `sm`) is taken in the fix wave, and checklist 02's card line is
  ticked on that code. It fixes a real 2.4.7 defect; phones lose the plan's sort (ruling 7: landscape is `sm`). Cost:
  a phone user held upright cannot sort the plan.

**Implementer deviations, accepted:**

- **Task 1.** The `70vh` fallback for `.table-scroll-y` sits inside `index.css`'s `@supports not (height: 1dvh)` block,
  because `pwaConfig.test.ts` forbids a vh figure outside it. `useSortAnnouncer` lives in `SortableTh.tsx`.
- **Task 10.** The page schema is in `packages/shared/src/imports/issues.ts`, not `responses.ts`, to avoid an import
  cycle. The cursor helpers are imported from `audit.service.ts`; a third consumer should move them to a common module
  (deferred). `listImports` was removed.
- **Task 9.** The range card renders only when the company has projects, inside the movers branch, as the movers cards
  do.
- **Task 14.** `TransferNew`'s reads now wait for a signed-in session; before, they fired even when signed out.
  `ItemPicker` takes `inputId` (default `movement-item`), and each transfer line's picker is `transfer-item-<key>`.

**14. Known limits, for the owner:**

- **Post-submit blur shift on desktop (Task 13 review, M3; offered, not built).** A failed submit shows the summary. A
  blur after that can shrink the summary and move Submit. `blurIntoSubmit` stops this except in Safari on macOS, where
  a clicked button gets no focus, so `relatedTarget` is null (D-191 item 14). There the shift can still lose a click.
  Not built; the owner decides whether it matters. One option is to keep the summary's entries fixed until the next
  submit.
- **A screen that mounts offline and then reconnects does not restore stored filters until the next visit.** The hook
  reads storage once, at mount, and offline it is disabled (Task 8 review).
- **A partial address suppresses restoring the other keys (R5).** The app shortcut `?tab=incoming` opens Transfers
  without the remembered status and project.
- **The project chip shows the raw id until `/projects` answers** (Task 8 review).
- **A Latin custom-field label inside an Arabic summary is not in a `<bdi>`.** Summary entries are plain strings
  (Task 13).
- **Resolved by the final review (I1): the sr-only header row no longer outlives the hidden cells.** Below `sm` the
  header row is not displayed (ruling 7), so no header names a column the card dropped. Checklist 02 "Mobile card view
  keeps label/value pairs readable" is ticked on that code; the owner's screen-reader pass still applies.

**Consequences.**
- A screen that remembers filters uses `usePersistedFilters` with module-constant keys, and never stores dates.
- A new stacked table sets explicit roles and uses the `STACK_*` constants.
- A new form screen below `lg` clears `var(--bottom-nav)`.
- The top bar has no record link; e2e at phone widths finds "Record movement" in the bottom bar.
- `docs/API-CHANGELOG.md` has an M23 section. Both API changes are compatible both ways, so the rollback drill can run
  on this release.

---

## D-191 — M22: forms and actions: the data router, the leave guard, the shell hold, the Arabic manifest, the fonts (M22)

**Date:** 2026-12-18
**Status:** Decided (the plan's rulings, D-190 part 4, and the controller's rulings in the SDD ledger
`.superpowers/sdd/2026-12-18-m22-forms-and-actions/progress.md`, each with its cost if wrong). Web only: no API,
schema, migration, error code or dependency change. Record: `docs/M22-CLOSEOUT.md`. Item 11 is for the owner to rule on.

**Context.** D-190 left the form, feedback and asset lines of checklists 01, 02, 03, 05 and 06 to M22. Most of the
work is ordinary; the choices below are the ones a later agent could undo by accident.

**Decision.**

1. **The router is a data router, and the leave guard is opt-in.** `App` renders `<RouterProvider>` over
   `createBrowserRouter(rootRoutes)`, created lazily in a `useState` initialiser (a module-level router would read
   `window.location` at import and break `App.test.tsx`). React Router's `useBlocker` needs a data router; the route
   table is kept by wrapping the existing `useRoutes` in one catch-all route. A data router's own boundary swallows
   render errors, so both root routes use `RethrowRouteError` (`throw useRouteError()`): the error still reaches
   Sentry's global handler as before (pinned in `App.test.tsx`). `pwa/unsavedChanges.tsx` `useUnsavedChanges(dirty)` is
   used by four forms, not `hasDirtyForm()`: `useDirtyForm` only knows "something is dirty" for the update banner, and
   cannot tell the guard that the form itself is about to navigate. The guard never blocks the form's own post-save
   navigation (`allowLeave()` is called first, synchronously, because the router asks its blocker inside `navigate()`),
   `RequireAuth`'s redirect when the session ends, or a reload the user already confirmed (`suppressUnloadWarning()`
   in `applyUpdate`). `test/setup.ts` shims jsdom's `AbortSignal` for Node's `Request`.
2. **Blur validation covers the long forms only:** `ItemForm`, `Signup`, `TransferNew`, `MovementEntry`. A field
   validates on blur only if it changed since its last check; a server error stays until that field changes; the
   item-names pair error is raised only on submit. Short forms keep submit validation.
3. **Required marks are text beside the label** (`common:form.required`), plus `aria-required`, never inside the
   label, so accessible names and Playwright exact names are unchanged. A control is required when its schema refuses
   the blank value; native `required` is removed.
4. **The shell holds the page, not the banner (CLS).** `useShellSettled` makes `AppShell` show the banners and the
   page together after the first `/me`, alerts read and (for a manager) terms-status read settle, behind one
   `LoadingStatus`, capped at `SHELL_SETTLE_CAP_MS` = 800. Reserving the banner space was rejected: the banners have
   no fixed height (tiers, wrapping, Arabic). The hold applies once per owner per session, never offline, never on later
   navigations; the content mounts while hidden, so nothing remounts. `RouteFocus` and the skip link wait while the
   content is hidden. Cost: the first paint of a signed-in page can wait up to 800 ms; the controller ruled 800 ms
   rather than 1500 because LCP is already over budget (3.6 to 3.8 s). CLS stays open; M25's Lighthouse run measures it.
5. **`NeedsConnection` is a lazy chunk.** The hold pushed the initial JS to 200.05 KB gzip against the 200 KB budget
   (`scripts/check-bundle-size.mjs`); `RequireAuth` imported `NeedsConnection` statically, which dragged `AppShell`, the
   banners and the shell icons into the first load. It is now `lazyRoute(...)` and preloaded with the offline screens.
   The budget was not raised (it guards pilot phones). Initial JS is now 191.52 KB gzip of 200 KB (CI
   `check-bundle-size` at `f91507a5`). It is not a route, so it loads with `{ clearsFlag: false }` (item 12).
6. **An Arabic manifest.** `public/manifest-ar.webmanifest` is static and has the same `id` as the English one; its link
   is swapped by `applyManifest` inside `applyDocumentDirection`. Limits: an installed app keeps the name it was
   installed with; whether Chrome updates an installed app when its manifest URL changes is **unverified**; on a first
   Arabic load the link changes only after JS runs. The static-manifest limit in D-102 is lifted for the name, `lang`
   and `dir`.
7. **Fonts by `unicode-range`, with Arial-based fallbacks.** Four Plex faces by range, four fallback faces whose
   `size-adjust` and overrides were measured against Windows Arial. Android has no Arial (unadjusted `system-ui`),
   Safari may ignore the descriptors, the Arabic adjustment is approximate. The metric-matched line stays open and is
   offered as Amended: matched where Arial exists.
8. **Destructive actions** follow D-190: four confirmations (deactivate user, deactivate asset, remove list value,
   cancel own edit request) that say what happens, plus the plan-line sentence; no reason (reversible).
9. **Parallel reads:** the item card, Plan and Users start their reads before the project list answers. Plan and Users
   start from the user's home project (every user has one, D-015; Users changed). The item card starts from the scope
   it would show first: a requested `?projectId=`, else the consolidated scope for a company-wide role (not the home
   project), else a scoped role's home project. A project the list does not confirm never shows its error and shows no
   add-line form or rows. `TransferNew` still waits (item 13).
10. **Currency label** is a `<bdi>` after the figure (`StatTile` `unit`, report headers), from the company currency.
11. **For the owner to rule on: "Indexed lookups for item search and balances" (checklist 03).** Task 12 built a keyed
    balance index and the controller reverted it: its only caller, `offline/outbox.ts` `earlyBalanceCheck`, does one
    early-exit find per freshly read snapshot, so an index had nothing to serve and hashing the rows made it slower;
    a snapshot revision field would be speculative schema. Item search stays a memoised scan of folded keys. The line
    stays open. Does that satisfy it, or is it Amended like the caches in D-190?

**Final review rulings (2026-12-18, the controller's final fix wave; `final-fixes.md` in the SDD folder):**

12. **Only route loads clear the chunk-reload flag.** `lazyRoute` takes `{ clearsFlag }` for `loadOnce`;
    `NeedsConnection` (item 5) is a lazy component but not a route, so it passes `clearsFlag: false`. Without it, after a
    failed route chunk's one reload the offline cold start showed `NeedsConnection`, whose load cleared
    `raseed.chunkReload`, the flag that counts that reload (e2e `m5-offline.spec.ts`, "a chunk failure reloads into the
    app", expects it still set). This keeps the invariant that only a route's own load clears it. Noted at
    `CHUNK_RELOAD_KEY`; pinned in `lazyRoute.test.ts`.
13. **Three lines unticked rather than built in M22, each owed to M23:** checklist 01 "Inline validation on blur with
    specific, translated messages" (`ItemForm`'s per-field text is the generic `VALIDATION_FAILED`; specific messages
    owed); checklist 02 "error summary on submit for long forms" (`MovementEntry` is a long form, as item 2 counts it,
    and has no `ErrorSummary`; it keeps focus-first-invalid; a summary owed); checklist 03 "No waterfalls"
    (`TransferNew` mounts `DispatchForm` after `listProjects()` and only then reads `transferDestinations(fromId)`;
    a parallel read owed).
14. **A blur toward the submit button changes no error.** A blur that changes an error moves the static submit row on
    sm+ widths, so the click's mouseup can land off the button and the click is lost. `blurIntoSubmit`
    (`components/ui/formValidation.ts`) returns early in the four blur handlers when `relatedTarget` is a
    `button[type="submit"]` or `[data-submit]`; the submit validates anyway. Known limit: Safari on macOS does not focus a
    clicked button, so `relatedTarget` is null there and the blur still runs (the shift can still lose that click).
15. **`SUBSCRIPTION_READ_ONLY` names Management** («الإدارة»), the role that holds Billing, not "a manager".

**Controller rulings on product behaviour (the ledger's `Ruling:` lines):**

- The shell hold's cap is 800 ms, not 1500 (item 4).
- The data-router migration is accepted, wrapping `useRoutes` in one catch-all route (item 1); the cost if wrong is
  navigation regressions, which CI's e2e run would show.
- Checklist 01 blur validation is scoped to the long forms (item 2); the reviewer concurred.
- Task 12 reverted (item 11).
- The bundle budget is kept; code leaves the first-paint path instead (item 5).

**Consequences.** Every form that used a native `required` or an " *" label now states required in text; e2e specs that
matched the asterisk label were updated. `SESSION_REPLACED` and `SUBSCRIPTION_READ_ONLY` have new text (`pnpm docs:errors`
regenerated `docs/ERROR-CODES.md`; codes unchanged). A form that uses the guard and navigates after saving must call `allowLeave()` first.

---

## D-190 — Closing the checklists: what "closed" means, and the rulings the owner delegated (2026-12-18)

**Date:** 2026-12-18
**Status:** Decided. The owner asked for every open checklist line to be closed one by one, the agent to do what it can
and "go with your recommendations for anything else" (2026-12-18). The rulings below are the agent's recommendations,
accepted by that delegation; each is reversible and is surfaced at the end of the close-out for review. Branch
protection (part 3) had the owner's explicit go the same day. Follows `docs/raseed-checklists/00-AUDIT-2026-12-18.md`;
the owner's own steps are in `docs/raseed-checklists/00-OWNER-ACTIONS.md`.

**Context.** The second audit left 239 open lines. About half need building, about a quarter need the owner, the
client or counsel, and the rest are recurring cadences or questions a ruling can settle. A box ticked on a ruling would
repeat the over-reach the audit reopened, so the close-out needs one definition of "closed".

**Decision.**

1. **What closes a line.**
   - **Ticked:** the repo proves the whole line (file and symbol, test, CI job, D-number, or a dated record), as in the
     audit.
   - **Decided:** a line ruled out, deferred or amended by a D-entry keeps its box open with a note `N/A today (D-NNN)` or
     `Amended (D-NNN)`, the house convention. For the pilot gate and for GA it counts as met (extends D-187 from `[v1]`
     to every line).
   - **Recurring (checklist 24 and the cadence lines elsewhere):** each carries a status, `live` (runs by itself and
     alerts on failure), `mechanism in place` (a calendar row and a runbook, run by a person) or `not set up`. A
     recurring line counts as met when it is `live` or `mechanism in place`; its box is ticked once the first cycle is
     logged in `docs/operations-log.md`. (The audit's proposal.)
   - **Owner:** stays open with the exact step in `00-OWNER-ACTIONS.md`.
2. **Rulings: decided, not built (box open, counts as met).**
   - **01 alert acknowledgement:** not built. Alerts are derived (D-027) and have no identity to acknowledge; the tiers
     (D-189) do the job of moving follow-ups out of the way.
   - **01 toasts:** Amended. Non-blocking confirmations are an inline status plus the one polite live region (R14);
     dialogs are used only for decisions. No toast component.
   - **01 destructive actions:** a **reason** is required only where the action changes the ledger or money (void,
     correction, transfer cancel, import undo; already built). Reversible actions (archive a project, deactivate a user
     or asset, remove a list value, delete a plan line, cancel one's own edit request) need a **confirmation that says
     what happens**, no reason. The audit log already records who and when.
   - **02 keyboard shortcuts for accountants:** not built (the checklist marks them optional).
   - **03 server-state cache, prefetch on intent; 04 reference-data cache:** not built until a measured slowness needs
     them. The fetch layer stays plain; waterfalls are fixed one by one.
   - **03 re-render profiling:** Amended. The M12 INP run at 4x CPU (40 ms per keystroke on movement entry) is the
     evidence; a profiler session is not repeated.
   - **03 fonts:** "loaded only when Arabic is present" means the browser renders with the Arabic face only when Arabic
     text is on screen (`unicode-range`). The service worker still precaches both faces, on purpose, for offline use.
   - **04 job queue, dead letters:** Amended. One API instance; long work is bounded by timeouts and safe to retry
     (D-111); daily jobs report through the `reconcile` heartbeat (D-181). A queue comes with a second instance.
   - **04 and 18 k6 or Artillery:** Amended (D-142). `apps/api/test/perf/load.e2e-spec.ts` is the load test.
   - **10 CAPTCHA:** not built (M11-b); email verification, one trial per mailbox and the per-IP throttle are the
     controls.
   - **10 zod advisory:** accepted until the zod 4 move, which is planned work (see part 4).
   - **13 failed-webhook replay in platform admin:** not built for the pilot; the runbook replay and the unmatched-events
     list are enough at pilot volume.
   - **13 refund tooling:** the `billing:refund` CLI (D-159) is the admin tooling; the policy itself is counsel's.
   - **13 charging and invoice currency:** **KES only**; USD is shown for reference; invoices print KES and the currency
     code. Reopen when a customer must be billed in another currency (and see Paystack's USD answer, owner).
   - **15 statutory timelines:** the runbook's times (`docs/runbooks/privacy-requests.md`, quoted from regs 9(4), 10(4),
     12(3)) stand until counsel says otherwise.
   - **15 encryption at rest:** Railway's DPA statement (Exhibit C, checked 2026-12-15, `docs/privacy/subprocessors.md`)
     is the confirmation.
   - **15 the two suspect ticks (roles; DPIA considered):** stay ticked. Counsel's confirmation and the DPIA sign-off are
     tracked on their own lines.
   - **16 kill the DB in staging:** Amended. There is no staging (D-175); the 503 is proven in
     `test/health.e2e-spec.ts` and the alert path on 2026-12-11.
   - **18 coverage at 90% gated:** Amended (D-142): reported, not gated.
   - **19 `exactOptionalPropertyTypes`:** not practical (309 errors measured in M18 for no behaviour change).
   - **19 shared response types; shared permission matrix:** request DTOs are shared; response types move to
     `packages/shared` when a screen changes, not in one sweep. The API is the permission authority; the web's role
     checks only hide what the API would refuse, and `test/role-matrix.e2e-spec.ts` proves the API side.
   - **19 feature folders:** not done (about 200 moves for no behaviour change).
   - **19 import lint rules:** Amended. TypeScript's resolution plus `no-restricted-imports` (D-169, D-182) are the
     import rules; no import plugin.
   - **20 feature flags:** D-186.
   - **21 phone verification:** email verification is enough for the pilot; phone verification comes with SMS, if ever.
   - **21 sample data:** not built for the pilot (the setup service loads real data); reopen with public signups.
   - **23 real screenshots:** D-179 (R1).
3. **Branch protection (owner's go).** `master` requires `gate` and `gitleaks` and a pull request, admins included, no
   force push or deletion; `release` refuses force pushes and deletion. Agents now land everything on `master` by pull
   request.
4. **What gets built.** The remaining agent-doable lines become milestones, each its own plan and PR:
   - **M22, forms and actions:** required fields in text, validation on blur, error summary, unsaved-changes warning,
     confirmations on reversible destructive actions, APG tabs and toggles, busy states, waterfalls, currency labels on
     screen, font `unicode-range` and fallback metrics, the Arabic manifest, page skeletons, the banner layout shift.
   - **M23, tables and lists:** sorting with `aria-sort`, sticky headers, cards on phones for the wide tables, filter
     chips that persist, a date range, paging for the unbounded lists, bottom navigation, global search.
   - **M24, database and ledger:** indexes for the 27 unindexed foreign keys and a guard test, the item card's running
     balance from checkpoints, replay from `occurredAt` forward, the billing transition table used by `applyPayment`,
     `EXPLAIN` coverage, a capacity estimate, database connections in the `db-size` job.
   - **M25, CI and quality:** a mobile Playwright project, screenshot comparison, SBOM, release notes from commits, knip,
     a fresh-clone job, a Lighthouse job, `pnpm dedupe`, zod 4.
   - **M26, help and growth:** contextual help, an in-app help centre in both languages, What's new, maintenance notices,
     the missing emails, signup source, sync issue rate, the setup-service and maintenance-window documents.

**Consequences.** Each ruled line carries a note naming this entry. The owner can reverse any ruling by saying so; the
line then reopens as build work. Agents cannot push to `master` directly any more.

---
## D-189 — M21: a UX pass inside the kit: alert tiers, stock on the item list, one place for movements, and public pages that update (M21)

**Date:** 2026-12-18
**Status:** Decided (owner rulings of 2026-12-18 in the M21 plan header: a UX pass inside the existing kit, alerts tiered
by severity, the setup checklist per role; controller rulings in the SDD ledger). The M21 plan's Tasks 1 to 9;
`docs/M21-CLOSEOUT.md`. Amends **HANDOVER §7.8** (the alerts line) and **D-047** (the update prompt), and supersedes part
of **D-173** (who sees which checklist step). Web only: no API, schema, migration or dependency change.

**Context.** A live review of production as a stores manager (2026-12-18) found: the red banner read "248 alerts need
attention" for 2 shortages and 246 prices to enter, so red meant nothing; data screens sat in one narrow width and the item
card's ledger wrapped every movement onto three or four lines; the item list showed no stock; the dashboard led with
chores a stores manager could not do; movement entry wrapped its six types onto two rows with Transfer as a stray link. A
second look at the signed-out pages found a landing that kept serving an old release after a deploy, a 404 for
`/favicon.ico`, and a landing grid with a hole in it.

**Decision.**
1. **Alert tiers (amends HANDOVER §7.8, "all shown in red").** `components/alertSeverity.ts` maps every `AlertType` to a
   tier in an exhaustive `Record` (a new type without a tier is a type error):
   **urgent** = `MIN_QTY`, `EXPIRED`, `PLAN_EXCEEDED`, `TRANSFER_OVERDUE`, `TRANSFER_SHORT`; **attention** = `EXPIRY_SOON`,
   `PLAN_REACHED`; **follow-up** = `PRICE_PENDING`, `EDIT_REQUESTS_PENDING`. A row type this build does not know (a newer
   server) counts as attention: shown and counted, never claimed urgent (`severityOfRow`).
   - **Banner (`AlertBanner`).** Urgent above zero: the red `bg-danger-700` bar says "{{count}} urgent alerts" and, when
     other tiers are open, a separate "{{count}} more to check" (two phrases, never one sentence built from two plurals;
     Arabic keeps its six plural forms). Only attention open: an amber `bg-warning-50` bar that counts the attention tier alone. Only follow-ups: no bar
     (they stay on the alerts page and in the nav count). The live announcement follows the **urgent** count rising.
     A failed read keeps the last known per-tier counts; with none known the muted "unknown" marker stays (unknown is
     not none).
   - **Nav and tile.** The Alerts entry in the navigation (`AppNav`: sidebar and drawer) shows the total as a `Badge` (red when urgent > 0,
     otherwise info) with the count in its accessible name, from the store the banner
     fills (no second fetch). The dashboard "Open alerts" tile keeps the total as its value, goes red only when urgent > 0,
     and says "{{count}} urgent" in its note; until the alerts read lands it is neither red nor "0 urgent".
   - **Alerts page.** Groups follow urgent, to check, follow-ups, each under an `h2`; rows take the tier's tone; within a
     group each project shows its first five rows and "Show all {{n}}". Severity is in text (the heading), not colour
     alone.
   - **Why amend rather than keep "all red".** Red that a backlog of 246 price entries sets off stops meaning "act now",
     and the banner is the one place every role sees. The owner agreed on 2026-12-18. Acknowledging alerts stays deferred
     (D-027: a derived alert has no identity to acknowledge).
2. **Page widths.** `components/ui/Page.tsx` renders the one `<main id="main">` with three widths: **data** (`max-w-7xl`:
   ItemCard, Catalog, Reports, Plan, Assets, AssetDetail, AuditLog, Imports, Users, Projects), **reading** (`max-w-5xl`:
   Dashboard, Alerts, EditRequests, ImportGuide, NeedsConnection, Billing, Transfers, TransferDetail, SyncIssues,
   CustomFieldsSettings, ProjectLists) and **form** (`max-w-xl`: MovementEntry, TransferNew, ItemForm, ChangePassword,
   CompanySettings, FakeCheckout). `Terms` keeps its own markup. A new text size `text-md` (15 px, 24 px line) is used by
   tables, nav links, `StatTile` labels and the page subtitle. The header's "Password and sign-in" link is icon-only at
   every width with its text as the accessible name.
3. **Stock on the item list, from the report, not the API.** `Catalog` joins `GET /catalog/items` with the JSON of
   `GET /reports/STOCK_ON_HAND` (no project, so the API scopes it to the caller) on `itemId`, and marks an item Low when a
   `MIN_QTY` alert from `GET /alerts` names its `itemId`. **No API change** because the report already carries `code`,
   `unit` and `qty` for the caller's scope, an API change would break the "web and API compatible both ways" property that
   lets the rollback drill run on this release, and a new `qty` field on the list would be a second place to compute stock
   (the figures stay the report's, as the plan screen and the card do). The cost: one extra read per page visit (not per
   "load more"), and `ReportsController.json` writes no audit row and has no throttle of its own; it runs `stockLines`
   for the caller's scope, which is acceptable at pilot size (hundreds of items) and is the thing to watch if a company
   has tens of thousands. The report's rows carry no `rowKind` (only the grouped reports set it), so every row with an
   `itemId` that is not a subtotal is an item's figure (a road-only item in the consolidated view reads 0). The list never
   waits for the report. While it loads, after it fails or offline, the column shows "—" with a hidden "not available";
   the muted line "Stock figures are not available right now" shows only when the read failed (offline counts as failed).
   An item with no stock row shows 0 only once the report loaded.
   A failed alerts read hides only the Low marks. From `sm` up the list is a real table (explicit table roles); below it,
   stacked rows. The alerts are also read by the banner, so `/alerts` is fetched twice on this page (deferred).
4. **The item card as a stock card.** A header block carries code, both names, unit, minimum quantity and the balance
   figures; the ledger's Running qty column is emphasised, dates do not wrap, and each row's actions sit in one wrapping
   row. A voided row strikes through its figures and its type badge and keeps its reason (closes the checklist 01 line).
   The category name is not on the header: the card's response does not carry it, and a second fetch was not worth it.
5. **The setup checklist per role (supersedes part of D-173).** D-173's table stays for MANAGEMENT. The stores manager no
   longer sees every step: only the ones it can act on (items, first receipt), counted on their own ("N of M" counts the
   steps shown), and the card hides when those are done. The owner's ruling of 2026-12-18; D-173's Q2 ("both company-wide
   roles see every step") no longer holds. On the dashboard the order is the four tiles, then the checklist, then value by
   project and the movers; "Provisional" moved into the stock value and in-transit tiles as a `StatTile` `note`
   (`data-testid="provisional-badge"` kept).
6. **Movement entry.** The types are ordered by daily use: Issue, Receipt, Return from site, Return to supplier. For a
   stores manager a second labelled group, "Corrections", holds Adjustment and Opening balance (each its own
   `SegmentedControl`, one shared value, so exactly one option is checked; arrow keys stay inside a group, so a stores
   manager has two tab stops). **Receipt is still the default selection**, and a prefilled correction or edit form is
   unchanged. **Transfer is a button-styled `Link`** to `/transfers/new` beside the group ("Transfer to another project"),
   not a radio option: it opens its own screen, and a radio that navigates away breaks the one-value contract.
7. **Plan and Transfers.** Plan with no `?projectId=` opens on the user's home project when the project list holds it,
   else on the only project; otherwise it keeps "Choose a project" and says in an `EmptyState` what the page shows and
   to pick one. Transfers' Status and Project filters sit side by side from `sm` up (`sm:grid-cols-2`).
8. **Signed-out pages apply a waiting update (amends D-047).** D-047 said "nothing reloads automatically" and only
   `AppShell` mounts `UpdateBanner`, so the landing, `/ar`, `/login`, `/signup` and the other public pages ran the old
   bundle until every tab closed (seen live: the new worker waiting while the page ran the M13 bundle).
   `pwa/PublicPageUpdate.tsx`, mounted once in `TenantApp`, now applies a waiting worker by itself, only when the session
   has settled signed out, the page shows no banner and holds no typed input (`dirtyForm`); typed input defers the apply to
   the next navigation. Signed-in screens keep the banner, unchanged. Because vite-plugin-pwa reloads **every** open tab
   of the site when the worker takes control, the asking tab first runs a BroadcastChannel handshake
   (`pwa/updateHandshake.ts`, channel `raseed-update`): it asks "may I apply?" and applies only if no tab answers "hold"
   within 400 ms. Every tab answers, including the platform console's. **Hold is the default:** a tab holds until it has
   reported a settled signed-out session, and holds while it shows the banner or has a dirty form. With no
   `BroadcastChannel` the other tabs cannot be checked, so the update is never applied automatically. Known limits:
   (a) a frozen or discarded background tab, or one whose main thread is busy for more than 400 ms, counts as silent, so
   a long-abandoned typed entry in such a tab can still be reloaded; (b) the fix reaches a browser only from the release
   after the one that ships it, so old tabs must close once before it works; (c) the `/platform` sign-in page gets no
   automatic apply (it is outside `TenantApp`). Entries already saved to the outbox survive any reload (D-047, D-046).
9. **`/favicon.ico`.** Browsers ask for it whatever the `<link rel="icon">` says. `apps/web/scripts/make-icons.mjs` now
   writes `public/favicon.ico` (PNG-in-ICO) beside the other icons; the navigate-fallback denylist is unchanged.
10. **The landing (sits with D-179).** The feature grid is four columns from `lg` (two from `sm`), so D-179's eight cards
    fill two even rows. The hero preview (`routes/landing/LandingPreview.tsx`) shows the product's item card, built from
    kit components and sample figures, instead of abstract bars. This stays inside D-179's R1 ("Screenshots stay the CSS
    preview"): it is still HTML and CSS, `aria-hidden`, with no fetch and no screenshot to go stale; only what it
    depicts changed, and real screenshots still wait for the owner's art. The hero button reads "Start your free trial"
    (it wrapped to two lines on a phone) and "7 days with a verified email" moved to the small line beneath it, so the
    claim D-179's pricing and trial evidence rests on is still on the page, in both languages. D-179's other wording
    (brand rule, setup "on request", status link) is untouched.

**Consequences.**
- A release of M21 changes only the web bundle. It has no migration and no API change, so it is the first since M13
  whose web and API are compatible both ways, and the timed rollback drill (`docs/runbooks/release-qa.md`) can run on it.
- The first release containing item 8 does not fix the browsers that already hold an older worker: they need the next
  release, or every tab closed once.
- The banner and the nav count now answer different questions from the alerts page total; the page still lists every
  alert, so nothing is hidden, only ranked.
- Phone-width screenshots are owed before release (the review saw desktop only): `docs/M21-CLOSEOUT.md`.

---

## D-188 — The API ships its log lines to Better Stack Logs with its own small sink; drop, never retry (M20)

**Date:** 2026-12-18
**Status:** Decided (the owner's M19 answer: "Better Stack Logs, yes", moved to M20 as a code task). The M20 plan's
Task 1; checklist 16 line 16 stays open until the owner creates the source and sees a line arrive. Amends D-087 on one
point (the platform sign-in log lines no longer carry the IP).

**Context.** Checklist 16 wants logs retained and searchable. Railway keeps them 7 days (Hobby) and has no log-drain
setting; Better Stack has no Railway guide (M19 close-out). The API already writes one JSON object per line to stdout
through pino (nestjs-pino), the Nest `Logger` included. Better Stack's HTTP ingest takes a JSON array with a bearer
source token, `dt` as the timestamp and `message` as the text; 202 means accepted.

**Decision.**
1. **Our own sink, not `@logtail/pino`.** `apps/api/src/common/logging/log-shipper.ts` `LogShipper` (about 300 lines with comments,
   Node `fetch` and `AbortController`) sits beside stdout in a `pino.multistream` (`buildPinoHttpOptions`'s third
   parameter). No new dependency: each is a supply-chain review (D-158 lineage), and a pino transport runs in a worker
   thread we would not control. Each shipped item keeps every key of the line and adds `dt` (pino's `time`) and
   `message` (a copy of `msg` when absent).
2. **Stdout is the record.** It is unchanged (`pino.destination(1)`, as before). The shipper is best-effort.
3. **Drop, never retry.** A batch answered non-2xx, failed on the network, or timed out (5 s, `AbortController`) is
   dropped and counted. A retry would hold memory for as long as Better Stack is down, and stdout already has every line.
4. **Bounded.** One request in flight; a batch is at most 500 lines and 1 MB (Better Stack takes 10 MiB); the queue is
   at most 8 MB of queued lines (a line is released as soon as it is sent or dropped), plus the batch in flight, and
   drops its OLDEST line first; a timer sends a partial batch every second. Every timer is `unref`'d. Sentry's fetch
   integration ignores the shipper's URL, so its POSTs add no breadcrumb and no trace header (M20 fix wave).
5. **Warnings on stderr, never through pino.** At most one line a minute, JSON, `level: "warn"`,
   `msg: "log shipping failing"`, with failure counts by status (`403`, `500`, …, `network`, `timeout`), `queueFull`,
   and the running `sent`, `dropped`, `failedBatches`. Never the token, a line or an error message. Through pino it
   would be shipped, fail and warn again.
6. **Shutdown.** `LogShipper.close(2_000)` runs beside Sentry's 2 s flush (`app-shutdown.ts` `flushOnShutdown`,
   `Promise.allSettled`), inside `SHUTDOWN_TIMEOUT_MS`; at its deadline it aborts the request in flight and drops the rest.
7. **Configuration.** `BETTERSTACK_LOGS_URL` (https, no credentials, query or hash; a path is allowed) and
   `BETTERSTACK_LOGS_TOKEN` (no whitespace), both or neither, refused at boot otherwise (`config/env.ts`). Unset: off.
   `logShipperFromEnv` is memoised, so the logger and the shutdown flush share one instance.
8. **Only `api` ships.** The `backup` and `synthetic` crons stay on Railway's log view: their lines are few, and their
   failures already page through the heartbeats.
9. **Leaks are fixed at the call site, never filtered in the shipper.** The `Logger` call sites were checked in M20:
   ids, counts, references and error classes only, except the platform admin sign-in lines (`platform.service.ts`,
   "platform admin password accepted" and "platform admin signed in"), which carried `ip`. D-087 kept that field only
   for `scripts/staging-up.sh`'s advisory `TRUST_PROXY` probe, and D-063 already said to drop it once the platform
   audit table existed; the local staging stack is retired (D-175), so the field is removed. That probe now reports
   "skipped", as D-063 foresaw. The trade-off: a completed sign-in and every failure keep the address in
   `platform_audit_logs`, but a correct password abandoned at the second-factor step (no audit row on that success)
   now leaves no address anywhere; the admin id and request id remain in the log line. Adding an audit row for that
   step is the owner's call (M20 close-out).
10. **Retention and region are the owner's.** The retention is the Better Stack plan's setting, and the source's data
    region is chosen at creation and cannot change: both **[owner]**, recorded in `docs/INFRASTRUCTURE.md` §2 once the
    source exists (region: see the M20 close-out).

**Consequences.** Better Stack becomes a recipient of pseudonymous customer data (user and company ids, user-agents):
`docs/privacy/subprocessors.md`, `data-inventory.md`, `transfer-impact-assessments.md`, `dpia-screening.md`, the
privacy and DPA drafts, the counsel brief and `docs/THREAT-MODEL.md` §14 say so. A Better Stack outage costs a gap in
Better Stack, never a request or a line in Railway. Runbooks: `docs/DEPLOY-RAILWAY.md` (the owner's setup steps),
`docs/runbooks/monitoring.md` "Logs" (searching, the warning), `docs/runbooks/credential-rotation.md` (the token).

**Update (2026-12-18, owner's answers, M20 close-out "Owed to you" §1):** the source is created in the `europe` region;
the platform sign-in IP gap is accepted (the lines stay without `ip`); retention is the free plan's 3 days for the pilot,
moving to a paid 30 days before public signups; Better Stack's DPA is accepted in the account before the two variables
are set.

**Update (2026-12-18, the source is in the US, not europe):** Better Stack refused `europe`. The account's data-region
list (Telemetry API `GET /api/v4/data-regions`) offers only "United States", and creating the source with `europe`
returned 422 "Data region 'europe' is invalid or not available for your organization. Valid options: 'us_west'". The
owner chose the US region ("Use the US region"). The source `raseed-api` was created through the Telemetry API:
platform `http`, region `us_west` (Better Stack reports `us-west-2a`), source id 2989437, ingesting host
`s2989437.us-west-2a.betterstackdata.com`, logs retention 3 days (free plan). One test line with no tenant data was
answered 202. `BETTERSTACK_LOGS_URL` and `BETTERSTACK_LOGS_TOKEN` are set on the Railway `api` service with
`--skip-deploys`, so production did not restart; production runs M13, which has no shipper, so nothing ships until the
M14 to M20 release deploys. The token is in the git-ignored `out/betterstack/raseed-api-source.txt`. The owner accepted
Better Stack's DPA in the account on 2026-12-18, before that release (decision 4 above). Transfer: the logs go
to the US; Better Stack's DPA says data may be processed "in the United States of America and other locations", with
transfers relying on the DPF and the SCCs as fallback (`docs/privacy/subprocessors.md`). The Sentry EU-only rule
(D-079) is unchanged and is not a precedent that binds Better Stack. Checklist 16 line 16 stays `[ ]` until a real API
line (the boot line) is seen in the source after the release.

---

## D-187 — The pilot gate counts decided lines as met; 01:14 is amended; the phone-only reset and the CLAUDE.md lines are confirmed (M19)

**Date:** 2026-12-18
**Status:** Decided for Q-gate (owner answer) and R14 (controller ruling, reversible). R18 and the two `CLAUDE.md`
lines were **confirmed by the owner 2026-12-18** ("yes to all and merge"). The M19 plan's Task 10; `docs/M19-CLOSEOUT.md`; checklists 01, 08, 10 and 23.

**Context.** Checklist 23's launch gate reads "All `[v1]` items verified for pilot". Three open `[v1]` lines were
deliberately not built, each by a recorded decision: 01:18 over-issue blocked inline (D-097: it warns, the server
decides), 08:27 progressive delay (D-113, ruling M14-b: a fixed lock plus the email) and 10:28 a PDF job queue and memory
cap (D-111). Read literally, the gate could never be met. Two more `[v1]` lines needed a ruling: 01:14 (search results
ordered by the project's stock, half built) and 08:64 (a reset for phone-only users with no email).

**Decision.**
1. **Q-gate (owner answer, 2026-12-18: "Yes, counts").** A `[v1]` line ticked Amended, or left open as "not built by
   decision" with its D-entry, counts as met for checklist 23's pilot gate. 01:18 (D-097), 08:27 (D-113) and 10:28
   (D-111) are met for the gate and stay unticked in their own checklists, each with a note pointing here.
2. **R14 (01:14).** The line is amended for the pilot to "recent items for this project first", which is built
   (`ItemPicker`, "shows recent items for this project when the box is empty"); search results ordered by the current
   project's stock are deferred to GA. 01:14 is ticked Amended.
3. **R18 (08:64), confirmed by the owner 2026-12-18.** The controller's ruling: the MANAGEMENT reset
   (`POST /users/:id/reset-password`, D-074) is the phone-only recovery path, and there is no SMS or WhatsApp provider
   before GA. By amendment A6 the line stayed open until the owner said yes; with the yes it is ticked Amended against
   this entry.
4. **The two `CLAUDE.md` lines, confirmed by the owner 2026-12-18.** M19 edited `CLAUDE.md` twice: the "Running and releasing" pointer gained
   "every recurring review: `docs/operations-calendar.md`" (R13, T6), and the prohibition line now reads "**Never**
   `prisma migrate dev` (the `db:migrate` scripts are gone, D-183), never reset a database you did not create, …" (T8).
   Amendment A5 said the pointer waits on the owner's one-line confirmation, which was asked at plan time and not
   answered. The final review's ruling I1 kept both (each is one line, true, and keeps the prohibition) and put them
   to the owner in the close-out; the owner confirmed both on 2026-12-18.

**Consequences.** With this entry the pilot gate is blocked only by owner work: 01:10, 08:76, 09:40, 09:65, 11:54 and
16:16 (08:64 is now ticked Amended, R18 confirmed). Cost if wrong: Q-gate, a reader who takes "verified" literally sees three unticked lines under
a met gate; R14, a storekeeper on a large catalog scrolls further to find a held item; R18, a phone-only user who
forgets a password waits for a manager; the `CLAUDE.md` lines, the owner reverts two lines.

---

## D-186 — Per-tenant feature flags stay deferred (M19)

**Date:** 2026-12-18
**Status:** Decided (controller ruling R11, surfaced to the owner at the M19 close-out; reversible). Checklist 24
"Platform admin tools for: … feature flags per tenant", and checklist 20's feature-flag line.

**Context.** Checklist 24 lists per-tenant feature flags among the platform admin tools. None exist: every company
runs the same build and the same features, and the plan (`plans`, `plan_prices`) is the only per-company switch.
`docs/M18-CLOSEOUT.md` "Deferred" and `00-AUDIT.md` row 20 say "deferred" with no D-number, so the line could be read as
forgotten rather than decided. No pilot-only or staged feature needs one yet.

**Decision.** Per-tenant feature flags are deferred until a feature needs to reach some companies before others (a
pilot-only screen, a staged rollout). Then they are built as a platform tool with an audit row, like the other
platform actions (D-087). The checklist-24 line is ticked **Amended** against this entry for the flags part; the other
tools on the line (plan override and extend trial, D-180; manual payment; one-time export; deletion) are evidence of
their own.

**Consequences.** A change that must not reach every company at once ships behind a release, not a flag. Cost if wrong:
the first staged feature waits for a small platform tool.

---

## D-185 — The operations calendar, the review runbook and the cadence logs (M19)

**Date:** 2026-12-18
**Status:** Decided (the M19 plan's Task 6; controller rulings R6 to R10, R12 and R13 and plan rulings M19-g and M19-h;
R8 was **confirmed by the owner 2026-12-18**). Checklist 24, every cadence line and its "Verify" section.

**Context.** Checklist 24 lists daily to yearly operations work and asks for "recurring reminders created for each
cadence" and "`docs/operations-log.md` updated at each review". Audit 24 found one owner act of any cadence on record
(the 2026-12-11 offsite drill), no single list of cadences, no reminder that fires on its own, no runbook for the weekly
and monthly reviews, the slow-query log, the ZAP re-run or the translation read, and gaps in `credential-rotation.md`
(no `JOBS_TOKEN`, webhook secret, synthetic password, heartbeat URLs, admin passwords or CLI logins; no schedule; no
log).

**Decision.**
1. **The calendar (R6, M19-g).** `docs/operations-calendar.md` holds every cadence as table rows
   (`| id | cadence | first | what | runbook | log |`) plus a line-by-line map of checklist 24 and the framework-upgrade
   register. `pnpm ops:calendar` (`scripts/ops/ops-calendar.mjs`, no dependency) generates
   `out/operations-calendar.ics` from it: one all-day event per row, a stable UID `raseed-ops-<id>@raseedstock.com`, an
   RRULE per cadence (weekly on Mondays, monthly on the first weekday, quarterly every three months, yearly), CRLF. The
   `.ics` is generated, never committed (a committed CRLF file churns on Windows). The owner imports it once into a
   calendar of its own, and re-imports into a fresh one after the doc changes. No scheduled Actions workflow: the file
   works whether the repository is public or private and costs no minutes.
2. **The log is an index (R7).** `docs/operations-log.md` gets one dated line per review, pointing to the detailed log
   where one exists (`SLO.md`, `access-review.md`, `restore.md`, the new rotation and scan logs). Seeded with the
   2026-12-11 drill.
3. **The review runbook.** `docs/runbooks/ops-review.md`, daily to yearly: Sentry triage under the public-repo rule
   (no customer data in an issue); weekly security PRs within 7 days, the `jobs: FAILED` and `job .* failed company=`
   filters, two new read-only queries in `business-metrics.md` (unsent billing notices, Terms emails not sent or
   bounced), the sync-rejection `jq` filter grouped by company, support triage; monthly slow queries (export the
   `Postgres` log, `grep 'duration:'`, `EXPLAIN` only on a restored copy, never production); quarterly
   `pnpm locale:diff --since origin/release` (`scripts/ops/locale-diff.mjs`) for the native Arabic reader; yearly the
   legal and subprocessor re-read.
4. **Rotation (R8, confirmed by the owner 2026-12-18).** `credential-rotation.md` gains the missing sections, a "Schedule" (yearly for
   the provider keys, the webhook secret, `JOBS_TOKEN`, the synthetic password and the database role passwords; the MFA
   keys, JWT secrets and the `age` pair on suspicion or a holder's change only) and a "Rotation log".
5. **Cost (R9).** One step and one column in the `SLO.md` monthly review: cost per active company.
6. **Support log (R10).** Outside git, in the same place as the privacy request log; GitHub issues only for a
   reproducible bug with no customer details.
7. **Scans (R12).** `docs/runbooks/security-scans.md`: the quarterly ZAP baseline against the local
   `raseed-staging-smoke` stack only, never raseedstock.com (O7), compared with M14's dispositions, plus the CI a11y run
   and `pnpm audit`; the yearly `THREAT-MODEL.md` re-read; an external test before GA is the owner's.
8. **Pointers (R13).** `CLAUDE.md` "Running and releasing" and `AGENT-HANDOVER.md` §1 "Recurring chores" point to the
   calendar. `access-review.md` step 6 records the owner's public-by-choice state; `tenant-deletion.md` logs a
   requested deletion in the privacy request log too; `INFRASTRUCTURE.md` §2 has `[owner]` cells for the registrar,
   expiry and auto-renew.
9. **CI (M19-h, amendment A2).** `ci.yml` `check` runs `pnpm ops:test` (`node --test "scripts/ops/*.test.mjs"`), so a
   later script test joins with no workflow edit; `docs/operations-calendar.md` is in `TEST_READ_DOCS`. The `images` job
   runs the built web image with no API and checks Caddy's indexing behaviour (`scripts/ci/web-image-smoke.sh`, D-177);
   `staging-smoke.sh` section 5 calls the same script, so the expectations live in one place.

**Consequences.** Editing `docs/operations-calendar.md` is a code change for CI (the calendar test reads it). The owner
re-runs `pnpm ops:calendar` and re-imports after each edit. Every line in the logs is the owner's act; the cadence lines
of checklist 24 stay unticked until a cycle has run. Cost if wrong: a reminder app that ignores RRULEs shows one event;
the doc stays the list.

---

## D-184 — A label, a colon and an isolated value is a label/value pair, not a concatenated sentence; the count strings are plurals (M19)

**Date:** 2026-12-18
**Status:** Decided (the M19 plan's Task 9; checklist 06 lines 12, 14 and 16). `apps/web/src/locales/{en,ar}/{auth,billing,common}.json`,
`locales.test.ts`.

**Context.** Checklist 06 asks for "no concatenated sentences" and "interpolation, never concatenation". About 16 sites
render `{t(label)}: <value>` (`CompanyDetail.tsx`, `AssetDetail.tsx`, `EditRequests.tsx`, `CardTable.tsx`,
`CustomFieldInputs.tsx`, the `AppShell.tsx` sr-only text, and `Billing.tsx`'s seat-usage line, an isolated `<bdi>`
project name, a colon and the translated usage, which checklist 06's note cites as `Billing.tsx` 329), and `apps/web/eslint.config.mjs` allows `':'` in
`react/jsx-no-literals` on purpose. The rule exists so a translator never gets half a sentence whose word order or
grammar depends on the other half. Two count strings were still not plurals: `billing:downgrade.projectsCount` and the
four trial-days strings (`auth:verifyEmail.done`, `verifyBanner.available`, `availableNoDate`, `readOnly`), plus
`common:dashboard.moversCaption`.

**Decision.**
1. **Label/value pairs stay.** A translated label, a colon and a value that renders in its own element (`<bdi>`, a
   `<dd>`, an input) is a label/value pair. The value carries its own direction, the label is a whole translated phrase,
   and nothing in the label depends on the value. 06:12 and 06:16 are ticked Amended against this. What the rule still
   forbids: a translated fragment joined to another translated fragment or to a value that changes its grammar (a number
   that selects a noun form, a name that takes a particle). Those must be one key with interpolation or plural forms.
2. **Count strings are suffix plurals with a numeric `count`.** English `_one/_other`, Arabic `_zero/_one/_two/_few/_many/_other`,
   Western digits. The callers pass `count` and keep the formatted `days`/`active` for display. The Arabic day phrase is
   «يوم واحد» (1), «يومين» (2), «N أيام» (3-10), «N يومًا» (11-99), «N يوم» (0 and 100+).
3. `locales.test.ts` pins the six bases as plurals, and renders the trial strings for 1, 2, 3, 11, 12, 30 and 90 days in
   Arabic, because `billing:override` (D-180) can grant trials up to 90 days.

**Consequences.** The ~16 colon sites stay as they are; a new site of the other kind is a review finding, not a lint
failure. The Arabic wording is a draft owed a native read (D-029).

---

## D-183 — The `migrate dev` scripts are removed, `db:reset` runs `migrate deploy` behind a local-only guard (M19)

**Date:** 2026-12-18
**Status:** Decided (the M19 plan's Task 8, audit-carry A12, A11, A9, A37). `apps/api/package.json`, root `package.json`,
`apps/api/scripts/db-reset-guard.ts`, `apps/api/src/config/env.ts` `ENV_KEYS`, `apps/api/src/config/env-doc.test.ts`,
`scripts/ci/ci-scripts.test.mjs`, `scripts/ci/changes.mjs` `TEST_READ_DOCS`, `legal.controller.ts` `termsList`.

**Context.** `db:migrate` and `db:migrate:test` ran `prisma migrate dev`, which the repo forbids (D-144 drift makes it
offer a reset), and `pnpm db:reset` called the first. The rule lived only in prose.

**Decision.**
1. Both scripts are deleted; the prohibition wording stays in `README.md`, `CLAUDE.md` and `docs/AGENT-HANDOVER.md` §4.
   A `node --test` case fails if any `package.json` script contains `migrate dev` or `migrate reset`.
2. `db:reset` is `db:reset:guard`, `docker compose down -v`, `up`, `db:deploy`, `db:deploy:test`, `db:seed`. The guard
   (`db-reset-guard.ts`, on `seed-guard.ts`) requires `DATABASE_URL` and `MIGRATION_DATABASE_URL`, as each deploy would
   read them, to be localhost URLs naming `raseed_dev` (dev) and `raseed_test` (test), before anything is destroyed.
3. `ENV_KEYS` is exported from `env.ts` and `env-doc.test.ts` pins the `api` table of `docs/INFRASTRUCTURE.md` to it, and
   the `web` table to the `VITE_*` names the web build uses. The doc is now in `TEST_READ_DOCS`: editing it is a code change.
4. The doc-read guard also finds `join(root, 'docs', 'x', 'y.md')`, so a test that builds the path from segments
   cannot hide a doc from `TEST_READ_DOCS`.
5. `GET /legal/terms` (the version list) sends `Cache-Control: public, max-age=60`, like `current/meta`; the full
   `terms/current` and `terms/:version` stay `no-store`.

**Consequences.** A new env key needs a row in `INFRASTRUCTURE.md` in the same change. `db:reset` refuses a non-local
or wrongly named database instead of wiping the volume first.

---

## D-182 — The drawer gets a close button, the support dialog links the status page, and the offline store is reached only through `src/offline` (M19)

**Date:** 2026-12-18
**Status:** Decided (the M19 plan's Task 7; audit-carry A25, A27, A4; controller ruling R15). Written at the M19
close-out: the T7 implementer's brief did not list `DECISIONS.md`, so the entry was owed. `MobileDrawer.tsx`,
`SupportDialog.tsx`, `apps/web/src/offline/device.ts`, `apps/web/src/offline/reference.ts` `watchReference`,
`auth/deviceId.ts`, `HomeProject.tsx`, `apps/web/eslint.config.mjs`, `apps/api/test/lint-guards.test.ts`.

**Context.** Three carries from the M18 close-out: `MobileDrawer` had no visible close button (only Escape and the
backdrop), the support dialog had no status-page link although a status page exists (`https://raseed.betteruptime.com`),
and three web files outside `src/offline` reached the offline store directly (`HomeProject.tsx` through `dexie`'s
`liveQuery`, `auth/deviceId.ts` through `offline/db`; `SyncIssues.tsx` only by type).

**Decision.**
1. **Drawer close button.** A 44 px icon button labelled `nav.close` (en "Close menu", ar draft «إغلاق القائمة»), the
   first focusable element, so the native `showModal` focuses it; logical `ms-auto` placement; closing returns focus to
   the menu button (`AppShell` test).
2. **Status link in the support dialog.** "Service status" with "Check for outages" (`support.status`,
   `support.statusLink`), opened in a new tab with `rel="noopener noreferrer"`. It reads the same
   `supportConfig().statusUrl` as the landing footer (D-179: `VITE_STATUS_URL`, `https://host(/path)` only), and is
   hidden while the variable is unset (R15). The owner sets `https://raseed.betteruptime.com` on the `web` service.
3. **Offline isolation.** `offline/device.ts` (`readStoredDeviceId`, `storeDeviceId`) and `offline/reference.ts`
   `watchReference` wrap what the two files used. An `@typescript-eslint/no-restricted-imports` block in
   `apps/web/eslint.config.mjs` refuses `dexie` and a value import of `offline/db` outside `src/offline`; type-only
   imports, test files and the `src/test/**` helpers are allowed. `lint-guards.test.ts` "the offline store is reached
   only through src/offline (M19)" pins it from both sides.

**Consequences.** A new component that needs offline data goes through a function in `src/offline`. Known gaps
(deferred; the `offline/db.ts`, `offline/db.js` and `offline/db/index` spellings were closed in M20 T4): the pattern `**/offline/db` did not match those spellings, and still does not match a dynamic
`import()`, and the guard test's allow cases would pass without the block (only the refuse case discriminates). The
Arabic strings are owed a native read (D-029). Cost if wrong: none to users; a looser guard than it looks.

---

## D-181 — A failed company fails the reconcile heartbeat; four operator CLIs write a platform audit row (M19)

**Date:** 2026-12-18
**Status:** Decided (the M19 plan's Task 5, ruling M19-f; audit-24 §0.4, §0.5, rows 4, 7 and 30). `docker/ops/backup.sh`
`run_jobs`, `scripts/ops-job-test.sh` step 8 (`scripts/lib/ops-stub.mjs` modes `sweepfail`, `termsfail`,
`metricsfail`), `PLATFORM_AUDIT_ACTIONS`, `apps/api/scripts/{create-platform-admin,privacy-user-export,tenant-delete,
valuation-recompute}.ts`, `docs/runbooks/monitoring.md`, `docs/OPERATIONS.md` §5, `docs/THREAT-MODEL.md` §10.

**Context.** `JobsController` counts a company whose run threw as one finding (`job <name> failed company=…`), but
`run_jobs` added only the two reconciliations' findings, so a `billing-sweep` or `terms-notice` run in which companies
failed still pinged the `reconcile` heartbeat's success: reminders, price notices or Terms emails that did not go out
raised no alert. Separately, four operator CLIs act on production data with no audit row anywhere: `platform:create-admin`
(a new console account), `tenant:delete billing-export` and `privacy:user-export` (data leaves the platform), and
`valuation:recompute --execute` (rewrites balances and movement costs; `ValuationService` writes no audit).

**Decision.**
- **`run_jobs` counts `billing-sweep` and `terms-notice` findings** with the reconciliations'. Their own findings are
  always 0 (`billing-sweep.ts`, `terms-notice.ts`), so any finding is a failed company. `metrics-rollup` findings stay
  uncounted (D-170). The `FAILED` line reads `findings: N`.
- **Four platform actions**, null admin id, ids and counts only (never an email or a name):
  `PLATFORM_ADMIN_CREATED` `{ via, targetAdminId }`; `BILLING_EXPORT_SERVED` `{ via, invoices, payments, refunds }` with
  the company id; `PERSONAL_DATA_EXPORTED` `{ via, companyId, targetUserId, targetAdminId }` (null where the person is
  not a tenant user or not a platform admin; one email can be both); `VALUATION_RECOMPUTED` `{ via, companyId, itemId,
  ledgers, changedMovements, stopped }` (`ledgers`: drifted ledgers rewritten; `changedMovements`: movements whose
  stored unit cost or value changed, counted as a before/after of the item's movements in every project inside each
  item's transaction, so the transfer cascade is included; `stopped`: the run failed part-way and the row covers the
  items that committed).
- **Strict, and before data leaves** (M19-f). Each is written through `recordPlatformAuditStrict`. The two exports
  write it after the read and BEFORE anything reaches stdout (`writeUserExport`, `writeBillingExport`): a failed write
  prints nothing there and exits 1, so no export is served unrecorded. A refusal (unknown company or person) writes no
  row. For `create-admin` and `--execute` the change has committed when the row is written: a failed write exits 1
  and says so. The dry run writes none. stdout of the exports stays the JSON alone (ruling M16-c); `billing-export`
  now boots `PrismaService` for the platform role, with Nest's log routed to stderr.
- **The console's GET routes stay unaudited** apart from `COMPANY_VIEWED`: the lists (companies, audit, metrics) show
  no one person's data (audit-24 row 30).

**Consequences.** The heartbeat change is live only after the release that carries it. The tenant-only CLIs
(`privacy:anonymise-user`, `billing:refund`, `tenant:reset-mfa`, `tenant:correct-email`) are still audited in the
company's own log only, as `OPERATIONS.md` §5 now says. An admin created, or a recompute committed, with its platform
row missing is possible and announced (exit 1), as for `billing:override`.

---

## D-180 — The subscription override is an operator CLI, not a payment (M19)

**Date:** 2026-12-18
**Status:** Decided (the M19 plan's Task 4, rulings M19-e and M19-f, amendment A3; owner question Q-override, answered
"CLI in M19"). `apps/api/scripts/billing-override.ts`, `PlatformDirectoryService.recordPlatformAuditStrict`,
`apps/api/scripts/billing-refund.ts` (`paidUntil`), `docs/runbooks/subscription-override.md`, `docs/THREAT-MODEL.md` §13.
**Amends D-162** (and the D-159 rule it carries): a refund counts a period's unused months only to the payment's paid
end, never to an end on record that an override moved; D-162 is not edited. **The owner confirmed the refund change
on 2026-12-18**, and that the override's reason and operator name stay in the platform audit row only (A3).

**Context.** HANDOVER item 15 promises a "Platform admin (separate guarded area for us): tenants list, plan and
subscription override, manual payments, setup fee records, one-time export for cancelled tenants". Checklist 24 asks
for "Platform admin tools for: plan override, manual payment, extend trial, ...". Neither the override nor the trial
extension was built, so the only way was SQL on production: no company lock, no rules and no audit row.

**Decision.**
- **A CLI, `billing:override`, dry run by default** (`--execute` applies). One company per run; `--trial-ends`,
  `--trial-days N`, `--plan`, `--period-ends` (with `--allow-shorten`), and a required `--reason`. No console form now:
  the console gains one only if the owner asks, on the same rules.
- **The rules (`planOverride`, pure, M19-e).** A company with no subscription, or stored or resolved CANCELLED (a
  scheduled cancel past its date included), is refused: reactivation is a recorded payment. A trial only when the
  company never paid (`periodEndsAt` null), ending after now and at most 90 days ahead (`--trial-days` 1 to 30, added to
  the later of now and the trial end); it sets TRIALING with no grace, and revives a lapsed trial. A period end only
  when the company has paid, after now, at most 400 days ahead, and not before the current end without
  `--allow-shorten` (A3, `PERIOD_SHORTENS`), and never at or before the start of the last paid period on record
  (`PERIOD_BEFORE_START`, fix round 1: a prepaid period still ahead is refunded, not cut); it sets ACTIVE with no grace
  and moves a scheduled cancel to the new end. A trial or period op that revives a READ_ONLY company resets
  `exportRequestedAt` and `exportUsed`, as a paid renewal from READ_ONLY does (D-146, M17-f: one export per lapse).
  A plan must differ and must fit the usage, checked by `downgradeFit` under the company lock; `extraProjects` is kept.
  The reason is 10 to 300 characters, with "no personal details" in the usage. A refusal writes nothing, in a dry run
  as well.
- **`--execute`** runs in one tenant transaction as the app role: `lockCompany()`, the read, the rules and the fit
  check, a compare-and-set update, the open invoices voided (reason `OVERRIDDEN`) only for a plan or period op (A3),
  and the tenant `SUBSCRIPTION_OVERRIDDEN` row. That row carries the columns before and after plus `{ via: 'cli', ops }`
  only: the customer's managers read it on the audit screen, so the reason and the operator are in the platform row
  alone (A3; reversible on the owner's word).
- **Both logs (M19-f).** After the commit, `recordPlatformAuditStrict` writes the platform `SUBSCRIPTION_OVERRIDDEN` row
  (`{ via, by, reason, ops, voidedInvoices }`). It throws on failure; the CLI then exits 1 with "committed; platform
  audit row not written" and prints the row's details on stderr, and the runbook gives the owner the row to insert.
  `recordPlatformAudit` is now the same write wrapped in its old catch-and-log, and both go through one private
  `insertPlatformAudit` (cross-tenant call 10; the count stays 34).
- **Not a payment (M19-e).** No invoice, payment or SUBSCRIPTION_RENEWED row, so the trial-to-paid metric does not move
  and the next renewal starts at the granted `periodEndsAt`. `billing:refund` counted a period's unused months to the
  end on record, which the override can move past what was paid; it now counts to the earlier of that and the paid end
  (`paidUntil`), and a period whose paid end has passed is ENDED. Granted time is never refunded. A paid extension is a
  recorded payment instead.
- **Skip-listed companies** (`JOBS_SKIP_COMPANY_IDS`) are not refused: the synthetic tenant is kept alive this way.

**Consequences.** The override is in the production image (`dist/scripts/billing-override.js`). An operator with
production access can grant time without a second approver; the audit rows are the control. A committed override can
lack its platform row, and the command says so. Tests: `apps/api/scripts/billing-override.test.ts` (each refusal, the
trial and period arithmetic, the command line, the exit path) and `apps/api/test/billing-override-cli.e2e-spec.ts` (CI).

**Update, 2026-12-18 (M20, ruling M20-a; M19 final review M6).** An override period shows in MRR at list price; MRR is
an estimate, not revenue. The override writes only the `subscriptions` columns (`status`, `periodEndsAt`, `planId`,
`trialEndsAt`, `graceEndsAt`, `cancelsAt`, the export flags): no column or row says "the current period was granted,
not paid", and the tenant `SUBSCRIPTION_OVERRIDDEN` audit row cannot stand in for one (it does not say whether a later
payment superseded it, and a plan override grants no period). Adding a marker needs a migration, which M20 does not
carry, so the rollup and `GET /platform/metrics` are unchanged. A trial extension is already outside MRR (TRIALING is
not in `MRR_STATUSES`); a period extension of a company that has paid counts at list price like any ACTIVE company,
and a plan override counts at the new plan's list price. A period override can also bring a READ_ONLY company (one
that has paid before) back to ACTIVE (`planOverride` in `scripts/billing-override.ts`); from then on it counts in MRR
at list price too, although nothing new was paid. A marker is a candidate for a later milestone if the owner
wants MRR to be paid-only.

---

## D-179 — Landing content, brand wording and price evidence (M19)

**Date:** 2026-12-18
**Status:** Decided (the M19 plan's Task 3; owner rulings R1, R2, R3 and R15; checklist 23 rows 5 to 8, 12, 15, 23, 27, 28).
`apps/web/src/routes/landing/` (`LandingProblems`, `LandingContact`, `LandingHero`, `LandingFeatures`, `LandingFooter`),
`apps/web/src/support/supportConfig.ts`, `apps/api/src/reports/report-labels.ts` (`invoice.issuedBy`),
`scripts/perf/lighthouse.mjs`.

**Context.** The landing page lacked the buyer's problems, two shipped features, a way to talk to a person, the setup
offer and a status link; the invoice PDF did not name its issuer.

**Decision.**
- **Brand rule (R2).** The product is "Raseed" in running copy; the legal issuer line is "Raseed Stock" with the
  general address. The invoice PDF's first note is `Issued by Raseed Stock, info@raseedstock.com` (Arabic a draft for the
  D-029 native read), above the VAT note. No new web twin: `report-labels.test.ts` pins only `auditActions` and `card`.
- **Screenshots stay the CSS preview (R1).** The hero keeps the HTML and CSS preview: no screenshot to go stale and
  nothing for a screen reader to read. Real screenshots wait for the owner's art.
- **Setup is "on request" (R3).** The contact block offers setup and training with no price and no digits
  (`contact.setupBody`); a price would be a second price list to keep true. The secondary call to action (hero and
  contact block) is a `wa.me` link when `VITE_SUPPORT_WHATSAPP` is set, else a `mailto:` demo request.
- **`VITE_STATUS_URL` (R15).** `readSupportConfig` is its single reader (`statusUrl`): only
  `^https://host(/plain/path)?$` is accepted, else null, and the footer shows "System status" only when it is set. The
  owner sets `https://raseed.betteruptime.com` on the Railway `web` service (a build argument, so a new web build).
- **What the price tests prove.** The API e2e proves the API serves the seeded `PLANS` on a fresh seed (API = seed, not
  production: prices move through `billing:set-price`). The browser spec proves each pricing card, the annual toggle
  and the extra-price footnotes equal `/api/public/plans`. Together: page = API = seed.
- **Lighthouse.** `lighthouse.mjs` measures the signed-out landing first and records `seo`; it stays manual (D-175).

**Consequences.** The landing has eight feature cards and four problem items, all en and ar (Arabic drafts owed a native
read, D-029). The pricing cards are `role="group"` wrappers labelled by their heading (`display: contents`).

---

## D-178 — The Arabic landing lives at /ar; canonical, hreflang and JSON-LD are set at runtime (M19)

**Date:** 2026-12-18
**Status:** Decided (the M19 plan's Task 2, rulings M19-b and M19-c; owner question Q-ar, answered "Yes, in M19").
`apps/web/src/seo/head.ts`, `seo/jsonLd.ts`, `routes/landing/LandingGate.tsx`, `i18n/index.ts` `detectLocale`,
`public/locale-boot.js`, `api/publicPlans.ts`.

**Context:** Google only ever saw English, because the landing's language lives in the browser. One shell serves every
route, so a static canonical or `og:url` in `index.html` would be wrong on all but one URL.

**Decision:**
- **M19-b, no static canonical.** `index.html` carries no canonical, no hreflang and no `og:url`. The landing's
  `useHead` sets the title, description, canonical, three alternates (`en` to `/`, `ar` to `/ar`, `x-default` to `/`)
  and a `SoftwareApplication` JSON-LD at runtime, and removes them on unmount. The JSON-LD is built from the live plan
  prices (one USD `Offer` per plan), as an element with `textContent` (never `dangerouslySetInnerHTML`), with `<`
  escaped. `/terms`, `/login` and `/signup` carry no canonical (the sitemap names `/terms`). A scraper that runs no
  JavaScript sees none of these; Google renders JavaScript.
- **M19-c, `/ar` language.** `detectLocale(pathname)` and `locale-boot.js` return Arabic at `/ar` before the stored
  choice, so the first paint is RTL. `LandingGate` then calls `setLocale('ar')` once on mount, which persists it. A
  stored `ar` at `/` still shows Arabic; the canonical follows the path, not the language. A signed-in user at `/ar`
  gets their own locale and is sent to `/` with `replace`. On the landing, the language toggle navigates `/` and `/ar`
  after switching (`LanguageToggle onSwitched`); elsewhere it is unchanged.
- **Row 9 nit.** `annualIsTenMonths` also requires the USD annual price to be ten months of the USD monthly price, since
  the "2 months free" line sits beside USD prices.

**Consequences:** A visitor from an Arabic search keeps Arabic at `/` afterwards: intended. The crawler never has a
stored language, so JSON-LD `inLanguage` and `url` always match the path it fetched. The Arabic text is owed the usual
native read (D-029).

---

## D-177 — One origin: the landing is indexable, the app is not (M19)

**Date:** 2026-12-18
**Status:** Decided on the controller's recommendation (the M19 plan's Task 1, rulings M19-a, M19-b, M19-d; audit-23
rows 4, 20, 30). Owner question Q-origin: the owner asked whether noindexing the app is the best move or whether to
index everything; the controller answered with this recommendation. **The owner confirmed it on 2026-12-18 (Q-origin:
yes): one origin, the landing indexed, the app noindexed.** The Caddyfile, `apps/web/src/seo/site.ts`,
`public/robots.txt`, `public/sitemap.xml`, `index.html`, `scripts/staging-smoke.sh`.

**Context.** Checklist 23 wants the marketing page in Google and the signed-in app kept out, and proposed a separate
app subdomain. D-175 keeps everything on `raseedstock.com`.

**Decision.**
- **One origin.** No app subdomain. The Caddyfile sends `X-Robots-Tag: noindex` on every response except the
  indexable pages, at the site level (not inside `handle`), so the matchers see the original path, not `/index.html`.
- **Indexable list:** `/`, `/ar`, `/terms`, `/terms/*` (any path under `/terms/`, as Caddy's trailing `*` matches), `/login`, `/signup`. The ledger said
  `/signin`; the app has no such route, `/login` is the real one, so that is what is listed. `robots.txt` and
  `sitemap.xml` are exempt too, so a crawler reads them plainly. `/assets/*`, `/icons/*`, `/guide/*` and
  `/favicon.ico` carry noindex: they are not pages, and Google still fetches them to render, which noindex does not block.
- **Other hosts.** `www.raseedstock.com` redirects 301 to the apex with its path and query. Any other host, the
  Railway domain included (R4), stays reachable but is noindex whole.
- **`robots.txt` disallows nothing.** Google's renderer obeys robots.txt for the page's own fetches, so a disallowed
  `/api/` would leave the crawled landing without its prices and structured data, and a disallowed path's
  `noindex` is never seen. Keeping the app out is the header's job.
- **`robotsTag` is the spec model only.** No runtime code calls it. `seo.test.ts` pins its table,
  `security-headers.test.ts` pins that the Caddyfile lines are built from the same constants, and Caddy's real
  behaviour is checked by `scripts/ci/web-image-smoke.sh`, which CI's `images` job runs against the built web image
  on every run (step "web image serves the indexing rule", first green at M19 CP4). `scripts/staging-smoke.sh`
  section 5 calls the same script and adds the one check that needs the API: noindex on `/api/*`
  (`/api/health`). (Update, M19 close-out: this bullet first said the staging-smoke curls, run by the controller,
  were the proof; T6 moved them into CI.)
- **No static canonical** in `index.html` (M19-b): one shell serves every route, so the landing sets canonical,
  hreflang and JSON-LD at runtime (T2).
- **Favicon and social image use existing assets** (M19-d): `<link rel="icon">` is `/icons/icon-192.png`, there is no static `og:url` (scrapers run no JS, so a fixed `/` would mislabel shared `/ar` and `/terms` links),
  `/favicon.ico` answers a plain 404, `og:image` is `/icons/icon-512.png` with `twitter:card` `summary`. A designed
  1200x630 image is an owner item.
- **The service worker** does not answer `/robots.txt`, `/sitemap.xml` or `/favicon.ico` with the shell
  (`navigateFallbackDenylist`).

**Consequences.** The owner's DNS note: `www` already resolves to Railway (`docs/DEPLOY-RAILWAY.md` §4), so no DNS
change; the `www` domain must stay attached to the `web` service or the redirect disappears. After release the owner
submits the sitemap in Search Console. CI's `images` job proves Caddy's behaviour on every run
(`scripts/ci/web-image-smoke.sh --image`). Only the `/api/*` noindex line rests on `scripts/staging-smoke.sh`, which
needs Docker and has not yet run (a release gate in `docs/M19-CLOSEOUT.md`). (Update, M19 close-out: this paragraph
first said the controller's local smoke run was the only proof until the `images` job ran the curls; the local run
never happened, and CI took over at CP4.)

---

## D-176 — Windowed report tables: row count, scroll coalescing, a measured row height, and print (M18)

**Date:** 2026-12-17
**Status:** Decided (the M18 plan's Task 14, optional; `audit-carry.md` W1). Web only: `useWindowedRows.ts`
(`useWindowedRows`, `usePrinting`) and `Reports.tsx` `ReportTable`.

**Context.** M17-o windows a report over 200 rows (D-158's Reports line). W1 found four gaps: the table did not say how
many rows it has, every scroll event re-rendered, the arithmetic assumed every row is exactly 44 px, and a browser
print showed only the rendered rows. The audit offered two fixes for the row height and two for print.

**Decision.**
- **Row count.** While windowed, the `<table>` carries `aria-rowcount` = header + data rows + the totals row when it
  renders, and the header row, each data row and the totals row carry `aria-rowindex` (1, 2…, last). Unwindowed,
  neither is set: every row is in the DOM.
- **Scroll.** `onScroll` keeps the last position and schedules at most one `requestAnimationFrame`; the frame sets the
  state, and a pending frame is cancelled on unmount.
- **Row height: measured once, not observed.** `ROW_HEIGHT` (44) stays the pinned minimum and the first estimate. The
  hook measures the first rendered data row's `getBoundingClientRect().height` once, the first time it is above 0, and
  uses it for the window and the spacers from then on. Browser zoom cannot drift it: zoom scales CSS pixels, so a row
  stays 44 CSS px. What can is a larger default font size or a minimum font size setting, which grows every row alike;
  cells stay on one line (`whitespace-nowrap`), so one measurement covers it. Not chosen: a `ResizeObserver` (the plan
  says once; a font setting changed after the first measurement is not followed), and pinning cell heights with
  `overflow:hidden` (it would clip text under a large font).
- **Print.** `usePrinting` listens for `beforeprint` and `afterprint`. While printing, windowing is paused
  (`useWindowedRows`' `paused`): every row, no spacers, no row count, no scroll box height. `beforeprint` updates with
  `flushSync`, because the browser lays the page out for print as soon as the listeners return. The pause keeps the
  reader's scroll position; when it ends the box's `scrollTop`, which fell to 0 while the box had no height limit, is
  put back and the window read from it. A table that stops being windowed for good (a shorter report) drops the
  position instead.
  - **Not for a read-only company.** Its `main` is left off the printout (D-054, `index.css` `html[data-readonly]`), so
    `beforeprint` renders nothing there.
  - **No `matchMedia('print')` fallback.** It was considered and not added: current browsers fire both
    `beforeprint` and `afterprint` (Safari since 13).

**Consequences.**
- Printing a 5,000-row report renders all 5,000 rows first, so the print dialog opens late on a slow phone. The PDF
  download stays the way to share a long report.
- A font size setting changed after the first measurement is not followed until the report is opened again.
- After printing, the reader is back at the row they were reading (M18 review m2).
- jsdom lays nothing out, so the unit tests stub the row's box; the real drift and print behaviour are not covered by a
  browser spec (`apps/web/src/components/useWindowedRows.test.tsx`, `apps/web/src/routes/Reports.test.tsx`).

## D-175 — Where M18 meets checklists 19 and 20 differently from their wording, on purpose (M18)

**Date:** 2026-12-17
**Status:** Decided (owner answers O6 and O8; the M18 plan's Task 12; the M18 audits' classifications, `audit-19.md`
rows 13 and 33 and `audit-20.md` rows 1 to 4, 9, 13, 19 to 21, 24, 26, 28 and 34). Written in M18 Task 12, docs only.
The M18 close-out lists them for the owner to reverse. Three calls had no owner or controller ruling and were
marked **pending owner confirmation**; the no-subdomain call was confirmed by the owner on 2026-12-18 (D-177, Q-origin).
The other two (release notes, the rollback drill's scope) are still pending.

**Context.** As in M15 (D-132) and M16 (D-145), checklists 19 and 20 ask for some things Raseed does another way. Each
item below keeps the line's wording in its checklist; the M18 close-out (Task 13) ticks it "Amended" or
"NOT-BY-DECISION" with this entry cited.

**Decision.**
- **No domain events (checklist 19, "Domain events trigger alerts and replays").** There is nothing for an event to
  trigger. Alerts are derived on read and never stored (D-027: no alerts table). A valuation replay runs inside the
  posting transaction, under the item's ledger lock, because the negative-stock check needs the replayed positions
  before the commit (D-016) and a recomputation replays the whole ledger (D-012). An event handled after the commit
  would break both. There is no event emitter in `apps/api/src`.
- **Lighthouse stays manual (checklist 20, "Bundle size and Lighthouse budgets").** The JS budget is gated in every
  build (`apps/web/scripts/check-bundle-size.mjs`, D-098). Lighthouse is run by hand against a local stack
  (`scripts/perf/lighthouse.mjs`, M12) when a release changes the landing or the app shell, because timings on shared
  CI runners are noise, as `ci.yml` already says of `test:perf`.
- **Releases go through the `release` branch, not "deploy on merge to main" (checklist 20).** Railway deploys `release`,
  which the owner fast-forwards to a tested `master` commit, one batch per release (`docs/OPERATIONS.md` §8, since
  2026-12-10), so testers get one update and one set of migrations at a time. "After CI passes" is the `gate` check
  (D-165) plus `docs/runbooks/release-qa.md` §A item 1. Each release is tagged `release-YYYY-MM-DD` (release-qa item
  16), with a one-time tag for the release that was live when tags started. Release notes stay hand-written in the
  close-outs and `docs/API-CHANGELOG.md`; nothing generates them from commit messages (**pending owner
  confirmation**: audit-20 row 21 suggested a `scripts/release-notes.mjs`).
- **No staging environment (owner answer O6, "Staging: not now"; checklist 20 rows on staging, PR previews and the
  staging rollback).** The local staging stack was retired on 2026-12-10, and the owner chose no Railway one for now. In its place:
  CI's `upgrade` job on every migration change (D-165); `docs/runbooks/release-rehearsal.md`, which applies a release's
  migrations to a restored copy of the newest production backup and times them; `scripts/staging-smoke.sh` for image
  changes; and a timed rollback drill on production, on a release whose web and API are compatible both ways
  (release-qa §C, "Once: a timed rollback drill"; **pending owner confirmation**: that it runs on production at all,
  and that its scope, `web` only on a compatible release, excludes the M14 to M18 release). Manual QA runs on production in a non-customer company (release-qa §D).
- **The Railway services are `api`, `web`, Postgres, `backup` and `synthetic` (checklist 20, "API, web, Postgres, Redis
  or queue, worker for jobs and PDF").** No Redis and no queue: scheduled work is the `backup` cron calling
  `POST /jobs/<job>` (D-122, D-145), and the rate-limit store is a table (D-111). No PDF worker: Chromium renders in the
  `api` container, one render per company at a time (D-033, D-111). `docs/INFRASTRUCTURE.md` is the inventory.
- **No `app.` or `api.` subdomain (checklist 20, "Custom domains"; **confirmed by the owner 2026-12-18**, see the update below).** `raseedstock.com` and `www` serve the PWA, whose
  signed-out `/` is the marketing page, and the API has no public domain: the browser calls `/api` on the web origin
  (`docs/DEPLOY-RAILWAY.md`, "How the pieces fit"). (Update, M19: for search indexing this point is superseded by
  D-177, one origin with the app noindexed by header and `www` redirected to the apex. D-177 rests on the controller's
  recommendation; the owner answered yes on 2026-12-18, so this point is confirmed.)
- **The checklist-20 note "email is unset on staging and Railway until a domain is verified" is out of date:** Resend
  has sent from `raseedstock.com` since 2026-12-12 (`docs/DEPLOY-RAILWAY.md` §3).
- **The Arabic glossary is a draft (checklist 19, `docs/glossary-ar-en.md`).** An agent built it from the shipped locale
  files and marked it "pending native review"; it lists the Arabic terms used two ways today. The business partner's
  read is owed (D-029: welcome, not blocking).
- **No Prettier and no pre-commit hooks (owner answer O8; checklist 19).** CI is the one gate, and every lint run is
  `--max-warnings 0` (D-164).

**Consequences.**
- A broken release is found by the owner's release-qa pass on production, not on a staging copy first. The upgrade job
  and the rehearsal cover the riskiest part, the migrations; the UI is covered by the browser suite in CI.
- Lighthouse regressions are seen only when someone runs it. The bundle budget catches the commonest cause.
- **Deferred:** a `node --test` that diffs the variables `config/env.ts`, the Dockerfile `ARG`s and the ops scripts read
  against `docs/INFRASTRUCTURE.md` (audit-20 T3, optional). Until it exists, that file's section 4 asks each pull
  request that adds a variable to list it there.

---

## D-174 — CLI and ops output says what happened (M18)

**Date:** 2026-12-17
**Status:** Decided (M18 Task 11; audit-carry D1, D2, T-log, O1, O2, O3, T-sync, T-seed, T-ar, T-loc).

**Context.** Several operator outputs and error reports said less, or something other, than what the code did. Each
fix below has a test that fails without it.

**Decision.**
- **D1: one attribution for import jobs.** `privacy:anonymise-user` counts a job the user uploaded **or committed**
  (`createdById OR committedById`), as it already counted those jobs' movements. The dry run reads "import jobs they
  uploaded or committed", and `USER_ANONYMISED.after.importJobs` follows. Rows written before M18 counted uploads only;
  the trail is append-only (D-136), so they are not rewritten. **Deferred:** a job the user only *reversed*
  (`import_jobs."reversedById"`) is not counted, though `privacy:user-export` lists it (`as: ['reversed']`). The count
  keeps the movement count's attribution (upload or commit); a third role is a separate change to both counts, made if
  counsel asks for every job a person touched.
- **D2: the email-change sends report which failed.** The closure `AuthService.prepareEmailChangeMail` returns still
  tries both sends. When one fails it throws `EmailChangeMailError`, not the first error, with three fields: `failed`
  (`'notice' | 'verification'`, in send order), `errorClasses` (at the same index) and `sent`. Its message names the
  sends only, never an address. `emailChangeErrorClass` gives the logged class, e.g. "verification TypeError". It is used
  by `UsersService.update` (its line still contains the root class) and by `tenant:correct-email`. With no failure the
  closure answers the sends it made (`sent`), so a manager with no old address is told of the link alone (T11 review
  M2). That CLI prints what was given to the provider and what was not (`formatResult`). When the fault does not say
  which send failed, no send is claimed. "Given" means handed to the provider: the sends are not awaited (`deliver`),
  so a provider refusal after the handover appears only in the log ("… email for user … was not sent"), never in the
  printout.
- **O2: a stopped `valuation:recompute` leads with its stop.** The partial report's first line is "STOPPED at item X:
  checked K of N ledger(s)". K counts the ledgers whose item's transaction committed (`RecomputeReport.checked`). The
  "N ledger(s) checked" header belongs to a finished run only.
- **O3: error reports carry a `kind` tag.** `ErrorReportContext.kind`, a short code and never free text, becomes the
  `kind` tag in `sentryReporter`. A billing notice failure passes the kind it was sending: the notice row's kind,
  `TERMS_CHANGE`, `PAYMENT_RECEIVED` or `CANCELLATION`. It passes `delivery` when the failure came before the rows were
  read. Sentry then groups notice failures by kind. The billing seam types it `NoticeFailureKind`; the reporter keeps
  `string`, so `common/` does not import from `billing/`.
- **T-seed:** `seed-demo.ts` exports `run(env, load = loadDeps)`. The guard runs before the e2e helpers load.
- **O1, T-sync, T-ar, T-loc:** a comment fix (the shutdown budget: the HTTP drain, then max(PDF close, sign-in drain +
  Prisma close), then the Sentry flush), plus tests of existing behaviour.

**Consequences.**
- An `importJobs` count in an older `USER_ANONYMISED` row may be lower than a new dry run's for the same person.
- A caller that matched the email-change error by its original class must now read `errorClasses`. No caller did.

---

## D-173 — The dashboard setup checklist: its facts, and who gets a link (M18)

**Date:** 2026-12-17
**Status:** Decided (M18 Task 9; audit-21 items 3 and 6; owner answers O2, Q2 and Q3; ruling M18-b). Builds on D-170.
**Amended by D-189 (M21):** the stores manager now sees only the steps it can act on; the table below holds for MANAGEMENT.

**Context.** A new company lands on an empty dashboard with no path through setup. The plan asked for a checklist
card fed by `GET /dashboard`, with each step done from data the app already writes, and Q2 settled who sees what:
both company-wide roles see every step, with a link only where the role may act.

**Decision.**
- **`GET /dashboard` answers `setup`** (`DashboardService.setup`, `DashboardSetup` in shared):
  - `companySaved`: `companies.version > 0`, or a `COMPANY_UPDATED` audit row. The plan named only the audit row, but
    `CompanyService.update` writes it only when a field changed, so a founder who saved the defaults could never finish
    the step. Every save bumps `version` (D-128); the audit row covers a save made before D-128.
  - `projects` and `items`: every row, counted only to 1 (`take: 1`). `users`: active users, the founder included,
    counted only to 2; the step is done at more than one.
  - `firstReceipt`: a RECEIPT with `voided = false`; a voided receipt was a mistake, not a first receipt. Imported
    receipts count.
  - `storekeeperMovements`: `activationMovementWhere(companyCreatedAt, { windowed: false })`, the one activation
    definition (M18-b), so the company's storekeepers together (Q3) and with no 72-hour window: it is progress, not the
    metric. The count stops at `ACTIVATION.movements` (Prisma `count` with `take`): it runs on every dashboard visit,
    and the step shows nothing above the threshold.
- **The card** (`apps/web/src/components/SetupChecklist.tsx`, above the figures on `Dashboard.tsx`). Six steps, in
  the order D-015 forces (a project before the team). Q2 overrides the plan's T9 table on the project and team rows:
  the plan gave the stores manager links there, but `POST /projects` and `POST /users` are MANAGEMENT's alone
  (`Projects.tsx`, `Users.tsx`), so the stores manager is told who does the step (T9 review I1):

  | Step | MANAGEMENT | STORES_MANAGER |
  |---|---|---|
  | Company settings | link `/settings/company` | text: management saves them |
  | First project | link `/settings/projects` | text: management creates projects |
  | Team (users > 1) | link `/settings/users`; text until a project exists (D-015) | text: management adds the team |
  | Items | text, plus a link to the read-only `/items` | links `/items/new` and `/imports/guide` |
  | First receipt | text | link `/movements/new` (it opens on RECEIPT; no `?type=` is needed) |
  | Storekeepers record `ACTIVATION.movements` | text with the count | text with the count |

  Each step says "Done:" or "To do:" in text (screen readers), not only by its icon. The card hides once every step is
  done. "Hide this list" stores `raseed.setupChecklistDismissed.<userId>` = `1` in localStorage, kept at sign-out like
  the two-step reminder's key (no server state), and moves focus to the page's h1. The threshold is never restated:
  the API, the card and the copy interpolate `ACTIVATION.movements`; Arabic uses the six plural forms.
- Link copy avoids most of the navigation's link names ("Users", "Record movement" and their Arabic), which some
  browser tests find without `exact`. Not all: the Arabic `items.view` ("فتح قائمة الأصناف") contains `nav.items`
  ("الأصناف"). That is safe because every locator for `nav.items` is `exact` or scoped to the navigation.

**Consequences.**
- More reads per dashboard visit: three counts, a capped count and up to two `findFirst`s, each within the one company (RLS).
- A company whose storekeepers recorded ten movements after its first three days finishes the checklist but is not
  ACTIVATED in the metrics (D-170's window). That is intended: the checklist shows progress, the metric measures
  activation.
- A step done once can come undone (the only receipt voided, the second user deactivated); the card then comes back
  unless the user dismissed it.
- The storekeeper count uses each author's current role (M18-b), so promoting a storekeeper lowers it and can bring
  the card back. The checklist has no latch; only the metric's `activatedAt` does.
- A company with no storekeepers can never finish the storekeeper step; its users can only dismiss the card.

## D-172 — The platform metrics: `GET /platform/metrics` and the console Metrics page, at list price (M18)

**Date:** 2026-12-17
**Status:** Decided (M18 Task 8; owner answer O1; rulings M18-a, M18-b and M18-c). Builds on D-170.

**Context.** The T7 rollups (`company_activity_weeks`, `company_milestones`) hold counts, codes and snapshots per company.
The console needed weekly totals:
- signups and activation;
- trial to paid;
- activity and the offline-queue share;
- MRR and its movement;
- cancel reasons.

All of it is read as `raseed_platform`, without recomputing anything from movements or audit rows. The plan named
`PlanPricesService` for MRR. Its company price (`companyPricesAt`) needs a tenant context and the company's
`billing_notices`, which the platform role cannot read.

**Decision.**
- **Four new cross-tenant reads** in `PlatformDirectoryService`, calls 31 to 34 of 34:
  - `listMetricsCompanies`: id, `createdAt` and `timezone`, never the name;
  - `listMetricsMilestones`;
  - `listPaidSubscriptionCompanies`: ids of companies with a PAID SUBSCRIPTION invoice, never an amount;
  - `listActivityWeeks`.
  The route also uses `listPlanPrices` (call 21).
- **One pure function** does the arithmetic: `computeMetrics` (`apps/api/src/platform/platform-metrics.ts`). `PlatformService.metrics` only reads and hands over.
- **The route** is `GET /platform/metrics?weeks=1..26` (default 12, `platformMetricsQuerySchema`). It answers `platformMetricsSchema`: counts, codes and ratios only, no company id or name. They are aggregates; with one reporting company they equal its figures. It writes no platform audit row.
- **Weeks** are each company's own-zone Monday, as the rollup keys them. The report anchors "this week" in `Africa/Nairobi` (`METRICS_ANCHOR_ZONE`).
- **Rollup numbers are null, not 0,** for a week no company has a row for.
- **MRR is at list price.**
  - Only ACTIVE and GRACE rows count.
  - Each is priced at the plan's newest `plan_prices` row at the week's end, plus `extraSeats`, by `subscriptionAmount`; an annual plan is divided by 12.
  - Extra projects are not included: the rollup has no column for them.
  - New, expansion, contraction and churn are worked out company by company against the week before. A company with no earlier row counts as new only if it signed up since the start of the week before (`computeMetrics`, `previousWeekFrom`).
- **Trial to paid** means a PAID SUBSCRIPTION invoice, not a `payments` row: an unapplied payment is a row too.
- **JOBS_SKIP_COMPANY_IDS** is dropped inside `computeMetrics`, from the companies and the rollup rows (milestones and paid ids are read only for the companies kept), so a synthetic row written before the id was listed still does not count.
- **The console page** (`apps/web/src/platform/Metrics.tsx`) has:
  - a KPI row for the last full week;
  - a 12-week table, newest first, always drawn (a week not counted shows a dash, with "Not counted" for screen readers);
  - the cancel reasons summed as company-weeks.
  It uses no chart library and writes Western digits.
- **Definitions, exclusions and the audit-action mapping** are in `docs/analytics-events.md`.

**Consequences.**
- **A list-price rise shows as expansion** for every company on the plan in the week it takes effect, before each company's notice has run. That is the cost of not reading `billing_notices` across tenants. Fixing it needs either a priced column in the rollup (a migration) or the job's own per-company price.
- **The first week with rollup rows shows no new MRR** for companies older than it: their week before is unknown.
- **The cohort numbers rise as a cohort ages.** Read `activationPending`, and trial to paid, with that in mind.
- **A deleted company leaves every past week**, because its rollup rows cascade with it. The monthly review (`docs/SLO.md`) records the totals.
- **Tests:**
  - `src/platform/platform-metrics.test.ts` (the arithmetic, each skip input, the schema);
  - `test/platform-metrics.e2e-spec.ts` (the reads, the realm, the skip, 422, no audit row);
  - `Metrics.test.tsx`;
  - the a11y scans `platform-metrics-{ar,en}`;
  - the role-matrix row.

## D-171 — Opt-in deadlock retry on the interceptor-held lock routes: `@RetryOnDeadlock()` (M18)

**Date:** 2026-12-17
**Status:** Decided (controller ruling M18-d; audit-carry R1 and C11). Built in M18 Task 6. **Amends D-157** (its
"Not retried, by ruling" list).

**Context.** D-157 left every route whose company lock is taken inside the transaction `TenantTransactionInterceptor`
holds answering 500 on a deadlock: a retry there re-runs the handler, which is unsafe only for a handler with an effect
outside its transaction. In Nest 10.4, `CallHandler.handle()` is a `defer` that runs the pipes and the handler again on
each subscription, bound to the async context it is called in, so a `next.handle()` inside the retried transaction
function re-runs them inside the new attempt's `tenantStorage` context.

**Decision.**
- `@RetryOnDeadlock()` (`RETRY_ON_DEADLOCK_KEY`, `apps/api/src/tenancy/transaction-timeout.decorator.ts`), opt-in per
  route on the handler, never on a class and never global. `TenantTransactionInterceptor` then passes
  `{ retryOnDeadlock: 1 }` (with the route's timeout, if any) to `runInTenant`: each attempt is a fresh transaction that
  runs `verifyCommitting` and the whole handler; `continuedUse.record` still runs once, in the `finally`. The retry sits
  inside `AfterCommitInterceptor`, so only the committed attempt's value reaches it: an `AfterCommitEffect` (D-168) or a
  `DeferredFile` runs once, and never for a rolled-back attempt. Meaningless on a `@ManualTenantTransaction()` route.
- **Opted in**, each handler read in full (including the five the audit had checked by grep only: project create, edit and
  archive, company update, custom-field create); none sends mail, calls a provider or HTTP, writes on another connection
  or keeps process state before it returns:
  - billing (`BillingService.locked()`): `POST /billing/checkout`, `/upgrade`, `/extra-seats`, `/extra-projects`,
    `PUT /billing/extra-projects`, `POST /billing/plan`, `/cancel` (its email is the committed attempt's
    `AfterCommitEffect`), `/cancel/undo` (re-reads `payment_refunds` per attempt), `/export-request`;
  - `POST /projects` (`assertCanAddProject`), `PATCH /projects/:id` (`assertExtraSeatsFit` when `extraSeats` is sent),
    `POST /projects/:id/archive` (the company lock, then the project row);
  - `POST /users` (`assertCanAddSeat`; the temporary password is made per attempt and only the committed one is stored
    and answered), `POST /users/:id/deactivate` and `/reactivate` (`UsersService.apply`);
  - `PATCH /company` (its lock when the currency is sent), `POST /custom-fields`.
- **Guard:** `RETRY_REVIEWED` in `apps/api/test/deadlock-retry.e2e-spec.ts` lists those 17; a meta-test compares it with
  every route carrying the flag (`route-inventory.ts` `flag`), so a route that opts in without review fails CI.
- **Proof:** a unit test (`tenant-transaction.interceptor.test.ts`, no database) runs both real interceptors over the real
  `runInTenant` loop: a deadlock on attempt 1 re-runs the check, the pipe and the handler in a new context, and the
  effect runs once; unflagged, a 500 and no effect. The e2e forces a real Postgres deadlock: first through a probe route
  (two runs, two transaction ids, one committed row; unflagged, a 500 and none), then once per lock path, each asserting
  the single retry warning and every effect once (one row, one audit, one email for cancel).

**Consequences.** A deadlock on these routes now costs one re-run instead of a 500; a second deadlock still answers 500.
The re-run is immediate, with no backoff (D-157's clamp): Postgres has already broken the deadlock by aborting this
transaction, so the other one holds or has released its locks and a fresh attempt is not racing the same cycle.
Backoff would only lengthen the request.
A new interceptor-held lock route answers 500 on a deadlock until it is reviewed and listed. The handover §4 bullet says
so.
`isDeadlock` (`apps/api/src/prisma/deadlock.ts`) also matches P2034's serialization failure (40001) and a message
regex, not only 40P01. That is harmless while every transaction runs at READ COMMITTED (D-132); if one ever raises its
isolation level, revisit which errors these 17 routes retry.

## D-170 — Product metrics from our own database: two count-only rollup tables, one activation definition (M18)

**Date:** 2026-12-17
**Status:** Decided (owner answers O1, O2 and Q3; controller rulings M18-a, M18-b and M18-c; audit-22 T1). Built in M18
Task 7. The platform read and the console page are Task 8.

**Context.** Checklist 22 asks for product metrics. The owner chose no third-party tool (O1): every number comes from
rows the company already has, so no subprocessor, client event, consent banner or CSP change. The platform role
(`raseed_platform`, D-055) cannot read movements, users or audit rows, and must not: audit `after` JSON holds prices,
quantities and names. The stored subscription status is written lazily, and tenant deletion and renewals overwrite
history, so a weekly snapshot is needed.

**Decision.**
- **Two tenant tables** (`20261218100000_m18_metrics_rollup`, the milestone's only migration, expand-only):
  `company_activity_weeks` (PK `companyId, weekStart`; `weekStart` is the Monday in the company's zone, D-024) and
  `company_milestones` (PK `companyId`). Counts, enums, dates, a plan id and a refunded-KES sum; never free text. A
  catalog test pins the columns. Each has the
  tenant-table recipe (RLS forced, `tenant_isolation`, REVOKE then GRANT SELECT, INSERT, UPDATE to `raseed_app`, nothing
  to `raseed_auth`) plus a `platform_directory` FOR SELECT policy and a table-wide `GRANT SELECT` to `raseed_platform`,
  which now holds privileges on thirteen tables. Rows cascade with the company.
- **The job** `metrics-rollup` (`apps/api/src/jobs/metrics-rollup.ts`, a `JobRunner`) runs per company under RLS and
  upserts the current and the previous week, so it is idempotent and a missed day is caught up; older weeks are never
  backfilled, and a week that ended before the company's signup gets no row. The cron calls it once a day, on the 00 UTC run, last (`docker/ops/backup.sh` `run_jobs`). A failed call
  fails the reconcile heartbeat like any job's; its findings are not counted.
- **What a week counts.** Counted movements are those not VOID, not imported, not a correction's replacement and not
  written for an edit request (`COUNTED_MOVEMENT_WHERE`; a voided original and both transfer legs count), by server
  `createdAt`. From them: `movements`, `activeProjects`, `activeUsers` (users who recorded one) and
  `activeStorekeepers` (of those, current role STOREKEEPER). `movementsViaQueue` is the ones whose MOVEMENT_CREATED
  audit row, or for a TRANSFER_IN its transfer's TRANSFER_RECEIVED row, has a `requestId` of the form
  `<request>:<command>` (`sync.service.ts`): through the offline queue, which neither `clientCommandId` nor
  `sync_commands` can tell, since online PWA posts carry a command id too. `transfersDispatched`, `transfersReceived`,
  `importsCommitted`, `reportsExported` (REPORT_EXPORTED and ITEM_CARD_EXPORTED) and `cancellations` count the week's
  audit rows; a cancel undone the same week still counts. `refundedKes` sums `payment_refunds`. `cancelReason` is the
  latest SUBSCRIPTION_CANCELLED row's reason **code** (M18-a: the note is never read), null when that row has none or
  holds anything outside CANCEL_REASONS (a CHECK on the column).
- **The snapshot** (`status`, `planId`, `interval`, `extraSeats` on ACTIVE projects, the sum billing charges) is taken at
  the job's clock, with the status resolved through `resolveSubscription` (never `SubscriptionService.current()`, which
  writes through and audits). It is refreshed only while the week is in progress; an ended week keeps the snapshot of
  its last run (taken within a day of its end), and only its counts are refreshed. A previous week first written by a
  run takes that run's snapshot.
- **Activation (O2, Q3, M18-b) has one definition**, `activationMovementWhere(companyCreatedAt, { windowed })` in
  `apps/api/src/metrics/activation.ts`, with the thresholds in `ACTIVATION` (`packages/shared/src/activation.ts`):
  counted movements whose creator's **current** role is STOREKEEPER (the storekeepers together) and, windowed, whose
  server `createdAt` is in `[companies.createdAt, +72 h)`. `company_milestones.activatedAt` is the 10th such movement's
  `createdAt`, and it latches: written once, never recomputed, so a later role change cannot un-activate a company.
  The other milestones (first project, first USER_CREATED audit row, first counted movement) are recomputed each run.

**Consequences.**
- The platform sees per-company counts and codes, never a name, quantity, price or note. A metric that needs anything
  else needs a new column here, reviewed like a grant.
- An offline entry synced after the 72 hours misses the activation window (server time); a storekeeper promoted before
  the job runs no longer counts. Each is a one-line change in `activationMovementWhere`.
- Metric history dies with a deleted tenant (audit-22 owner question 5); the monthly review keeps the platform totals.
- **The job runs last, on purpose** (review M4): ledger-reconcile matters more. A long ledger-reconcile can use up the
  cron's deadline before it. A missed day is recomputed by the next run, but each run covers only the current and the
  previous week, so more than about 7 missed days in a row loses a week's counts for good. A reconcile `/fail` that
  repeats for days is the signal (`docs/runbooks/monitoring.md`).
- **Promotion gap** (accepted under M18-b; for Task 8's docs): a storekeeper promoted after their 10th in-window movement
  but before the next run is never activated, because the role is read when the job runs, not when the movement was
  made. Promotions in a company's first 72 hours are rare; the latch protects every later change.
- **Later, if the weekly counts get slow:** a `movements ("companyId", "createdAt")` index. Today the week query reads
  a company's movements through `("companyId", ...)` indexes that do not lead with `createdAt` (review M5).
- Weeks before a company's first run are not backfilled beyond the previous week (to be said in
  `docs/analytics-events.md`, Task 8).
- **A new cancel reason code needs a migration**: `company_activity_weeks_cancel_reason_check` lists the codes and the
  column is `VARCHAR(20)`. The catalog test in `metrics-rollup.e2e-spec.ts` fails until the migration is written.

---

## D-169 — No controller imports PrismaService; a lint rule keeps it so (M18)

**Date:** 2026-12-17
**Status:** Decided (controller scope ruling T5; audit-19 row 11, task B). Built in M18 Task 5.

**Context.** Four controllers still queried the database themselves: `MeController` (the `GET /me` read, the
`PATCH /me/locale` update, and the client handed to `AuthService.trialVerification`), `ItemCardController` (the company's
zone and currency, and `callerLocale`), `PublicController` (`plans` read through the unscoped client) and
`BillingController` (`callerLocale` for the invoice PDF). Nothing stopped a fifth. T6 then adds a deadlock retry that
re-runs handlers, which is easier to review when a handler is a thin call into a service.

**Decision.**
- The queries move, unchanged in order, select and audit row: `MeService` (new, `me/me.service.ts`: `me`,
  `setLocale`), `ItemCardService.printable` (reads the locale, zone and currency itself and returns the last two),
  `PlanPricesService.publicPlans(now)`, and `BillingService.printableInvoice` (reads the locale itself; an explicit
  `locale` is still accepted for `scripts/render-report-samples.ts`, which prints both languages for one user). No
  route, decorator or transaction boundary changes.
- `apps/api/eslint.config.mjs` refuses `**/prisma/prisma.service` in `src/**/*.controller.ts` with
  `no-restricted-imports` (type-only imports included). Exempt: `src/health/**` (the readiness probe's own query) and
  `src/jobs/**` (the job trigger). `no-restricted-imports`, not `no-restricted-syntax`, so the per-file cross-tenant
  selectors are never replaced. `test/lint-guards.test.ts` pins both sides, and each side was shown to fail with its
  half of the rule removed.

**Consequences.** The rule matches the import specifier, with or without an explicit extension
(`**/prisma/prisma.service` and `**/prisma/prisma.service.*`; the second was added in the T5 review, because NodeNext also
compiles `'../prisma/prisma.service.js'`). It does not see:
- a client reached without the import (`currentTenant().db`, or a client a service returns);
- a dynamic `import()` of the service;
- an inline type, `import('../prisma/prisma.service').PrismaService`;
- `new PrismaClient()` from `@prisma/client`.

Review must catch these. A new controller that needs the database adds a service method.

---

## D-168 — Why a company cancels: a reason code and a kept note in the audit row; the cancellation email after the commit (M18)

**Date:** 2026-12-17
**Status:** Decided (owner answers O7 and Q1 = A, 2026-12-17; controller rulings M18-a and M18-g, amended in the T4
review). Built in M18 Task 4 (audit-21 items 21 and 26). The cancel card also offers "Prefer not to say", which sends no
reason (not a code).

**Context.** A cancel recorded nothing about why (audit-21 item 26), and the managers got no email saying what a cancel
means (item 21). The owner asked for a reason list plus an optional short note, with no migration (O7). `audit_logs` is
FORCE RLS with SELECT and INSERT policies only, so no role can change a row: a note stored there can never be cleared,
an erasure request included. The owner chose to keep it there anyway (Q1 = A), as D-136 and D-155 keep the audit trail's
other copies. A `CANCELLATION` kind in `billing_notices` would need a migration (`billing_notices_kind_check`), and T6 will
re-run `POST /billing/cancel` after a deadlock, so the email cannot be sent from inside the handler's transaction.

**Decision.**
- **Body.** `cancelSchema` (strict, `confirm: true` still required) gains an optional `reason`, one of
  `CANCEL_REASONS` (`TOO_EXPENSIVE`, `MISSING_FEATURE`, `TOO_HARD`, `PROJECT_FINISHED`, `SWITCHED_TOOL`, `OTHER`;
  append-only), and an optional `note`, trimmed, 1 to `CANCEL_NOTE_MAX` (300) characters. Anything else is 422.
- **Storage.** `BillingService.cancel` adds `reason` and `note` to the SUBSCRIPTION_CANCELLED row's `after`, each only
  when given, so an older client's row is as before. No new audit action and no migration. The note is **kept for good**;
  the cancel card asks for no personal details. `privacy:anonymise-user` counts the user's notes
  (`AnonymisePlan.cancelNotes`, by `actorId`) and never changes them; `docs/privacy/data-inventory.md` and
  `docs/runbooks/privacy-requests.md` say so. `privacy:user-export` gives the user the reason and note of each cancel
  they made (`cancellation: { reason, note }`, picked from `after` by name, never the rest of it; T4 review, controller
  ruling): the one exception to its "ids and dates only" for rows the user made, because this free text is the one copy
  that can never be erased. Reports count reason codes only (`docs/runbooks/business-metrics.md`; the T7
  rollup carries codes, never the note).
- **Email (M18-g, amended in the T4 review).** `AfterCommitEffect` (`reports/pdf/after-commit.ts`): a handler answers `new AfterCommitEffect(value,
  effect)`, and `AfterCommitInterceptor`, outside the tenant transaction, runs `effect` once after the commit, logs a
  failure by its error class and answers `value`. Only the committed attempt's answer reaches it, so a re-run after a
  deadlock sends once, and a refused or rolled-back cancel sends nothing. In the transaction,
  `BillingNoticesService.prepareCancellation` reads the recipients (`managerRecipients`: active MANAGEMENT users with an
  email, each in their own `users.locale`; now also the query `prepare` uses) and the company's zone; the effect only
  calls the provider. M18-g said "not retried"; the checklist-16 entry "billing emails retry once on 429/5xx" wins
  (controller ruling, T4 review), so each manager's email goes through `sendWithRetry` (one retry after at most 2 s,
  the same idempotency key, per cancel and manager), at most `CANCELLATION_SEND_CONCURRENCY` (2) at a time. A send that
  still fails is logged and reported (Sentry, class only). The response waits for the sends: up to about 22 s (two
  10-second Resend timeouts and the pause) per pair of managers, inside the web's 60 s for up to four managers in a full
  provider outage.
- **Copy** (`cancellationEmail`, en and ar): a scheduled cancel names the company-zone end date and says to choose "Undo
  cancellation" in Billing before it; an immediate one says the account is read-only today and how to subscribe again.
  Both say the data is kept, and point to Help & support in the app (no address in the email; M18-e is web-only).

**Consequences.**
- A Resend outage loses that cancel's email; the in-app banner still shows the end date. A company with five or more
  managers can see the cancel's answer outrun the web's 60 s timeout during such an outage; the cancel has still
  committed, and a reload shows it.
- If counsel later requires audit copies to be cleared (D-136's open question 6), the cancellation note joins it.
- `AfterCommitEffect` is the seam for any later "send after the commit" route answer.

---

## D-167 — In-app Help & support: build-time support channels and a client-only problem report (M18)

**Date:** 2026-12-17
**Status:** Decided (owner answers O3 and Q4, 2026-12-17; controller ruling M18-e). Built in M18 Task 10 (audit-21
items 13, 15, 16, 25 and 30).

**Context.** The app said "Contact support" and gave no channel (audit-21 item 13). Support had no way to match a user's
trouble to the server log: the API's request id reached the user only inside one error message (D-127). The owner wants
a support dialog with "Report a problem" that copies the app version and recent request ids, with the WhatsApp number
and support email set later and email only until then (O3); until the email is set, the dialog shows the existing
`info@raseedstock.com`, and WhatsApp stays hidden (Q4).

**Decision.**
- **Config is build-time web env (M18-e).** `VITE_SUPPORT_EMAIL` and `VITE_SUPPORT_WHATSAPP` (E.164 digits), Docker
  `ARG`s on the `web` service as `VITE_SENTRY_DSN` is (`docs/DEPLOY-RAILWAY.md` §4). Not an API endpoint: the dialog
  must work signed out and offline, and an endpoint would add a route, a throttle bucket and SW caching.
  `apps/web/src/support/supportConfig.ts:readSupportConfig` treats a malformed value as unset (an email with `?`, `&`,
  `%`, a comma or a space; a number that is not 7 to 15 digits), so a typo shows the fallback, never a broken link.
  `CONTACT_EMAIL` moved there from `LandingFooter.tsx`, which imports it.
- **The dialog** (`apps/web/src/components/SupportDialog.tsx`) is reached from "Help & support" at the foot of the
  sidebar and the drawer (every role, beside Terms, outside the role-filtered nav) and below every `AuthScreen` card. It
  has three modes: the channels; "Report a problem"; "Suggest an improvement" (a `mailto:` with a subject, audit-21 item
  25). WhatsApp is a bare `https://wa.me/<digits>` link, never with prefilled text (D-147).
- **The report is client-only.** `apps/web/src/support/diagnostic.ts:buildDiagnostic` builds a plain-text block from
  named fields: release (`VITE_RELEASE`), time, user id, company id, role, language, online state, queued-entry count,
  last sync failure code (only if it has a code's shape, `^[A-Z0-9_]{1,64}$`, else `other`) and the last 5 request
  ids. The user copies it, or "Send by email" opens their mail app with
  it in the body. Nothing is sent by the app. Labels stay in English in both languages, so support can search them.
- **Request ids.** `apps/web/src/api/client.ts:recentRequestIds` keeps the ids of the last 5 API answers, newest first,
  from the `x-request-id` header of every answer and an error body's `requestId`. Only UUID-shaped values are kept (the
  API's own format, `request-id.middleware.ts:assignRequestId`). A deliberate sign-out clears the list
  (`clearRecentRequestIds`, in `AuthProvider` `logout`'s `finally`; T10 review M1), so the next user's report starts
  empty. A session the server ended (a 401) does not go through `logout`, and its ids stay, so that 401 can be quoted.
  Final review Minor 4: a tenant session accepted for a different tenant user than the last one in this page load (a
  token refresh adopting a sign-in from another tab, the `USER_CHANGED` case, or a later sign-in; `AuthProvider`
  `acceptAs`) and the platform console's Sign out (`platformClient.ts:signOutPlatform`) clear them too; a platform 401
  keeps them, and a tenant sign-in after one does not clear them (`acceptAs` knows tenant users only).
- **Focus.** A mode switch moves focus to the new mode's title (WCAG 2.4.3); opened from the drawer, focus returns to
  the menu button on close. The block is captioned by a visible `<figcaption>`, not an `aria-label` on the `<pre>`.
- **Support hours are not shown.** audit-21 item 17 is still the owner's to decide.

**Consequences.**
- No server change, route, error code, dependency or CSP change (`mailto:` and `wa.me` are navigations). The dialog
  ships in the initial bundle (179.01 KB of 200 KB gzip after this change).
- Changing a support value needs a web rebuild, and a phone sees it only after the PWA update prompt.
- `docs/THREAT-MODEL.md` §12 records what the block holds. A report made on a shared device after another user's
  session was ended by the server (a 401, same page load, no deliberate sign-out), before anyone else signs in, can
  quote that user's last request ids; they are ids only, read by Raseed's own support.
- The owner sets `VITE_SUPPORT_EMAIL` (for example `support@raseedstock.com`, created as `info@` was) and a WhatsApp
  Business number on Railway when ready.

---

## D-166 — Billing state hygiene: a dateless price notice during a scheduled cancel, a renewal clears the cancel date, one export rule, and no undo after a refund ended access (M18)

**Date:** 2026-12-17
**Status:** Decided (owner answer O4 and the owner's rulings on the T3 review, 2026-12-17; controller rulings M18-h and
M18-i, M18-h's B1 part reversed by the owner). Built in M18 Task 3 (audit-carry
B1, B2, B3, T-tx, C3, C4). **Replaces D-162 N6** ("an undo after a `month-end` refund gives the standard 5 grace days");
D-162 is not edited.

**Context.** The M17 carry list held five billing loose ends. A company with a scheduled cancel still got PRICE_CHANGE
emails telling it what its "expected renewal" would cost (B1, D-148's deferred minor). A renewal cleared `cancelsAt` but
kept `cancelledAt`, so `billing:refund --end-access now|month-end` later stored the pre-renewal cancel date (B2). The web
restated the API's export rule in two places (B3). `billing:refund`'s "not included" add-on list showed add-ons already
refunded or never applied (C3, D-162 N5). And a customer refunded to the end of the month could undo the cancel and get 5
grace days the refund had paid back (C4, D-162 N6).

**Decision.**
- **B1 (owner ruling on the T3 review, reversing M18-h's hold).** The notice is still sent to a company with a
  scheduled cancel. M18-h first held it until an undo or a renewal; the review found that a renewal paid during the hold
  was then priced at the old rate for its whole period, because a rise applies only 30 days after its notice is sent
  (up to a year for an annual plan). So `BillingSweepJob.runCompany` is unchanged, and `BillingNoticesService.prepare`
  builds the email without the "expected renewal" date when `cancelsAt` is set (`PriceChangeFacts.reachesYouOn: null`).
  In its place, en and ar say the subscription is set to end and that a renewal pays the new price
  (`email/templates.ts:priceChangeEmail`).
- **B2 and T-tx.** A shared `renewedTimes(row, period)` (`packages/shared/src/subscription.ts`) is the renewal's columns:
  ACTIVE, the period, no grace, `cancelsAt` and `cancelledAt` null. The SUBSCRIPTION effect writes it (audited
  `cancelledAt` before/after when it was set) and the transition table calls it. `billing-refund.ts` keeps
  `cancelledAt` only while a scheduled cancel is live (`cancelsAt > now`), else writes now. **No data migration** (M18-h):
  a stale `cancelledAt` already on a non-cancelled row stays; `docs/runbooks/release-qa.md` gains a read-only count
  of such rows before the release (M18 Task 12).
- **B3.** `exportAllowed` moves to shared; the API (`requestExport`, `exportCompany`, `resetExport`), the web export
  card (`Billing.tsx`) and the platform detail (`CompanyDetail.tsx`) call it. `apps/api/src/billing/export-eligibility.ts`
  is deleted.
- **C3.** The add-on list leaves out a payment whose refunds reach its amount and one with a `PAYMENT_UNAPPLIED` row.
- **O4 (M18-i).** `BillingService.undoCancel` refuses `BILLING_ACTION_UNAVAILABLE { reason: 'REFUND_ENDED_ACCESS' }`
  (409, no new code) when a `payment_refunds` row has `endAccess IN ('NOW','MONTH_END')` and `at >= cancelledAt`.
  It fails closed: with no `cancelledAt` on record, any such refund binds (owner ruling, review M1).
  `payment_refunds` has no cut-date column, so the time order binds the refusal to the cancel the refund kept or
  recorded; a cancel made after a renewal (which clears `cancelledAt`) is a new one and can be undone. The refund CLI now
  writes `at` from the same `now` as `cancelledAt` (before, the database default `now()`, which a test clock or a slow
  run puts on the other side of `cancelledAt`). The web keeps the Undo button and shows the reason's en and ar copy.
- **No operator-attested cancel date on `billing:refund`** (M18-h): a cancel requested before `effectiveAt` but recorded
  after it is refunded by hand (`NOT_AS_PROMISED` or a custom goodwill amount with `--note`).

**Consequences.**
- A customer whose cancel came with a `now` or `month-end` refund leaves at the cut unless they pay a new period; there
  is no grace after it. Cost if wrong: one wasted click on Undo, with copy that says to subscribe again.
- A company with a scheduled cancel hears of a price rise like any other, and a renewal it pays later is priced from
  that notice's 30 days, never at a stale price for a whole period.
- **Refund rows written before M18 took `at` from the database's `now()`**, not from the run's clock, so their order
  against the `cancelledAt` that run wrote is approximate (milliseconds to seconds, and the operator machine's clock
  skew). The refunds runbook asks for a machine with a synced clock (owner ruling, review M2 and M3).
- A stale `cancelledAt` on production rows from before M18 survives (likely none: no paying tenants).
- Tests: `packages/shared/src/subscription.test.ts`, `subscription-transitions.test.ts`; `apps/api/src/jobs/billing-sweep.test.ts`,
  `billing/billing-notices.service.test.ts` and `email/templates.test.ts` (each with the unscheduled copy as a control);
  e2e in `billing-sweep.e2e-spec.ts` ("M18 (audit-carry B1; owner ruling …)"), `billing.e2e-spec.ts` (Review Focus 2, M1) and `billing-refund-cli.e2e-spec.ts` (C1 and
  O4, B2, C3); web `Billing.test.tsx` and `PlatformApp.test.tsx`.

---

## D-165 — CI always reports one `gate` check, and upgrades a release-built database with data on every migration change; D-141's deferral reversed (M18)

**Date:** 2026-12-17
**Status:** Decided (owner answer O6, 2026-12-17; ruling M18-f). Built in M18 Task 2. **Reverses D-141's "the CI
'upgrade with data' job is deferred"**; D-141 is not edited.

**Context.** `ci.yml` skipped docs-only pull requests with `paths-ignore`, so no check reported on them, and branch
protection could not require a check that sometimes never appears (checklist 20, audit-20 rows 11–12). CI applied the
migrations only to an empty database, so a migration that fails on real rows, or a backfill that silently touches
nothing, was first seen by production. The owner chose no staging environment (O6): a CI upgrade job and a local
rehearsal runbook replace it. History was rewritten on 2026-12-17, so `master` and `release` may share no ancestry.

**Decision.**
- **No `paths-ignore`.** A `changes` job diffs the PR's merge commit against its base SHA (two trees, depth 1,
  `--no-renames`) and sets `code` and `migrations` (`scripts/ci/changes.mjs`).
  - `code` is anything but docs-only paths. Docs-only is `docs/**`, `out/**`, and `*.md` outside `apps/`, `packages/`
    and `e2e/`. The `docs/` files a test reads (`TEST_READ_DOCS`) count as code, and a guard test in
    `scripts/ci/ci-scripts.test.mjs` scans the test sources for doc reads and file snapshots, so a new one fails
    until it is listed.
  - `migrations` is `apps/api/prisma/**`, the upgrade fixture, `apps/api/package.json`, `packages/shared/**`,
    `pnpm-lock.yaml`, `scripts/ci/**`, `scripts/lib/pg-compare.sh` and `ci.yml`.
  `workflow_dispatch` sets both. `check`, `e2e`, `browser`, `build` and `images` run on `code`; `upgrade` on
  `migrations`. A docs-only PR costs two short jobs.
- **`gate`** (`if: always()`, needs every job) passes only if `changes` succeeded with both outputs exactly
  `true`/`false`, and each job succeeded or was skipped with its flag false (`scripts/ci/gate.mjs`). A failed,
  cancelled or wrongly skipped job fails it, and so does any job in `needs` the gate does not know. A test checks
  that `ci.yml`'s jobs, `gate.needs` and the gate's lists are the same set. `master` should require two checks:
  `gate` and `gitleaks` (`secrets.yml`). Turning branch protection on is an owner item tied to the GitHub plan, not
  done here.
- **`upgrade`** (`scripts/ci/upgrade-from-release.sh`) reads `release`'s `apps/api/prisma` tree only
  (`git fetch --depth=1` and `git archive`; no merge-base) and never runs release's code. The steps are numbered as
  the script prints them:
  1. `release` is fetched and its `apps/api/prisma` tree extracted;
  2. every release migration file is byte-identical at HEAD (git blob ids);
  3. release's migrations go on with this checkout's Prisma CLI (`migrate deploy --schema <release copy>`);
  4. `apps/api/test/fixtures/upgrade/release-fixture.sql` is loaded as `raseed_owner`, tenant set per company. It
     covers two companies (one CANCELLED) and a row in every table a later migration alters, backfills or constrains;
  5. HEAD's `migrate deploy` and seed run on the upgraded database, and `release-fixture-check.sql` asserts that the
     rows came through each backfill (examples: plan prices copied from the release `plans` row, a future period
     start, the country) (5a); HEAD's `migrate deploy` and seed run on an empty database too (5b).
  6. The upgraded database must equal the fresh HEAD deploy on the same server, by `prisma migrate diff --from-url
     --to-url --exit-code` (6a) and by `schema_snapshot` (policies, grants, triggers, functions) (6b).
  7. **Drift:** `migrate diff --from-url <fresh> --to-schema-datamodel` is parsed. Its `plans` `DROP COLUMN` names
     must equal `scripts/ci/drift-allow.txt` (D-144's eight), and any other statement fails. It is a set compare, so
     whitespace and column order cannot fail it.
- **The role and `.env` steps are scripts** (`scripts/ci/create-roles.sh`, `scripts/ci/write-env.sh`), shared by
  `e2e`, `browser` and `upgrade`. Role creation is cluster-wide and runs once; the schema owner, USAGE grants and
  default privileges are per database, so they are applied to each database named. `.gitleaks.toml` allowlists the MFA
  test keys in `write-env.sh` as it did in `ci.yml`.

**Consequences.**
- A docs-only PR is green in about 2 minutes; a migration PR adds about 5 minutes for `upgrade`.
- **The fixture is tied to `release`.** It is written against the release schema (M13 today). After each release it
  is rewritten against the new one (`docs/runbooks/release-qa.md` §A item 1). Left stale, it can fail to load, or pass
  while leaving the tables the release added empty.
- The drift is read from a database the migrations built, not from `--from-migrations` with a shadow database, to
  avoid a shadow reset and its lost per-schema default privileges. The input is the same: the migrations as applied.
- When D-144's contract half lands, the same PR empties `drift-allow.txt`, or `upgrade` fails at step 7.

## D-164 — ESLint 9.39 with flat config, one config per package; jsx-a11y added; ESLint 10 later (M18)

**Date:** 2026-12-17
**Status:** Decided (owner answer O5, 2026-12-17). Built in M18 Task 1.

**Context.** ESLint 8 is end-of-life, and the repo ran 8.57.1 with legacy `.eslintrc.cjs` files (root, `apps/api`,
`apps/web`, `packages/shared`, `e2e`) plus `eslint-browser-floor.cjs` (checklist 19 rows 20–21). ESLint 10 is out,
but `eslint-plugin-react` 7.37.5 and `eslint-plugin-jsx-a11y` 6.10.2, the newest of each, declare peers only up to
`^9`. The lint config carries architectural guards: the per-name cross-tenant client bans (D-003, D-055), the raw-SQL
ban, the valuation float ban (D-118), the browser floor (D-102) and `react/jsx-no-literals` (checklist 06).

**Decision.**
- **ESLint 9.39.5**, with `@eslint/js` 9.39.5, `globals` 17.15.0 and `eslint-plugin-jsx-a11y` 6.10.2 (pinned; MIT;
  none runs an install script). The existing `@typescript-eslint/*` 8.75.0 and react plugins stay, through their flat
  configs.
- **One `eslint.config.mjs` per package** (`apps/api`, `apps/web`, `packages/shared`) and one at the root for
  `lint:root` (e2e/ and the Playwright configs). Flat config resolves a `files` glob against the directory of the
  config in use, so the package-relative globs (`src/valuation/**`, `src/money.ts`) keep working only this way.
  `eslint-shared.cjs` holds what they share: `baseConfig`, `CROSS_TENANT_FIELDS`, `crossTenantSelectors(allowed)`,
  `NO_FLOAT_ARITHMETIC`, the browser floor (absorbing `eslint-browser-floor.cjs`) and the typed promise rules.
  A cross-tenant exemption is still per name: the exempt file re-declares the rule with `crossTenantSelectors([name])`,
  never `'off'`.
- **Characterization first.** `apps/api/test/lint-guards.test.ts` pins every guard above from both sides (refused
  where it should be, allowed where it is exempt). It was committed green on ESLint 8, each case shown RED with its
  rule removed, and passes unchanged on 9.39. ESLint 9 loads its config with a native `import()`, which jest 29's vm
  refuses, so both lint suites run ESLint in a child `node` process (`test/helpers/lint-text.ts`).
- **What changed in effect.** ESLint 9's `eslint:recommended` drops `no-extra-semi`, `no-mixed-spaces-and-tabs` and
  `no-inner-declarations` and adds `no-constant-binary-expression`, `no-empty-static-block` and
  `no-unused-private-class-members`; every other resolved rule is unchanged for the 21 files compared (`--print-config`
  before and after). `apps/web` now
  also lints `vite.config.ts`, `security-headers.ts`, `sentry-dsn.ts` and `tailwind.config.ts` (Node globals, no
  browser floor). jsx-a11y `recommended` runs on `apps/web/src/**/*.tsx`; its 11 findings, at 10 sites, were deliberate
  patterns, each now an `eslint-disable-next-line` with its reason (autofocus on a step's single input, the combobox options
  the search box drives, the drawer's backdrop click, the focusable table scroll region). Unused disable directives
  are reported and fail `--max-warnings 0`; the seven stale ones were removed.

**Consequences.**
- ESLint 10 is a follow-up once `eslint-plugin-react` and `jsx-a11y` declare it (or with a reviewed
  `peerDependencyRules` override). On flat config it is a small step.
- No Prettier and no pre-commit hooks (O8): CI stays the gate.

---

## D-163 — The repository was public; the pilot originals leave git, and the tests use a synthetic fixture (M18)

**Date:** 2026-12-17
**Status:** Decided (owner rulings, 2026-12-17: make the repository private; rewrite history and untrack the source;
tests on a synthetic fixture; breach assessment "not notifiable"). Built in M18 Task 0 (branch `m18-scrub-source`).
**Amends D-135:** its "history is not rewritten: the repository is private" rested on a fact that was wrong.

**Context.** On 2026-12-17 the M18 checklist 20 audit found the GitHub repository `GrimmHush/raseed` public. It had
been public since it was created on 2026-11-19. Anyone could read `docs/source/`: the pilot customer's original
workbooks and system description, and, in the versions before `87abc33` (D-135), 11 real Supervisor first names. The
incident note is `docs/incidents/2026-12-17-public-repository.md`.

**Decision.**
- **Visibility.** The owner made the repository private on 2026-12-17 (`gh repo edit --visibility private`). The same
  day GitHub Actions refused to start any job on the private repository (the account's billing), and the owner made it
  public again while the work continues, accepting that the history is reachable until the rewrite and GitHub's purge;
  the owner makes it private again when the work is done. Making it private does not
  undo a clone or a fork made before. The traffic GitHub still holds (14 days) shows no fork, and views and clones
  judged to be the owner's and CI's; 2026-11-19 to 2026-12-01 cannot be checked.
- **Not in git.** `docs/source/` is no longer tracked; `.gitignore` names the whole folder. The originals are kept
  locally, git-ignored, in `out/pilot-original/` (the home D-135 gave them; a workstation may also still hold them in
  `docs/source/`). Client-confirmed mapping files live beside them in `out/pilot-original/mappings/`. `pilot:migrate`
  defaults to `--source out/pilot-original --mappings out/pilot-original/mappings`, and `pilot:reconcile`'s mappings
  default matches.
- **Synthetic fixture.** The tests that read the workbooks (`imports-pilot`, `load-pilot` and `migrate-pilot` e2e)
  now write `apps/api/test/fixtures/pilot-synthetic/generate.ts`'s workbooks to a temporary folder: the same file
  names, sheet names, headers and layout quirks, made-up items, sites and supervisors, and every edge case
  the pipeline handles. Their counts are derived for the fixture. Nothing binary is committed. The project names
  OSTREA, SYMPHONY and PAVO stay, since `openPilot` reads them by name.
- **History is rewritten** after this branch merges (owner ruling, 2026-12-17), to remove `docs/source/` from every
  commit. This reverses D-135's "history is not rewritten". The controller does it, not a task branch.
- **Breach assessment: not notifiable** (owner, 2026-12-17; DPA 2019 s43(1)): first names only, no sign of access
  from outside the project. The reasoning is in the incident note.

**Consequences.** A clone made while the repository was public still holds the old history; that cannot be recalled.
After the rewrite every SHA changes: open branches and local clones are re-cloned or rebased, and commit SHAs quoted
in older docs no longer resolve. A real re-load or reconcile needs the originals from `out/pilot-original/`, which
exist only on the workstation that holds them. The incident note's action items add a repository-visibility check to
the quarterly access review and to release QA (added in M18 Task 12: `access-review.md` step 6,
`release-qa.md` §A "M18 checks").

## D-162 — Refunds are payment rows: one payment, capped, access a separate choice (M17c)

**Date:** 2026-12-17
**Status:** Decided (owner answers P5, P9 and T8, 2026-12-16; controller ruling C8; Task 1 review M9; Task 4 rulings
c1 to c8). Built in `c6e3933` (table), `2f9c934`, `385cc92`, `5771e9d`, `8c92353`, `b970568` and, for the Task 4 fix round
(rulings C1, I1, I2, M1, M2, M6, migration `20261217120000_m17c_refund_month_end`), `7b8da01`, and fix round 2
(N1 to N4), `9aee84a`. **Amends D-159** (the
CLI name, its reasons, how a refund is recorded and what it does to access). D-159's cancel rule and its list of valid
reasons stand.

**Context.** M17b's `billing:refund-unused` recorded a refund only as an audit row and a cut to the subscription's
period. Nothing tied a refund to the payment it paid back, a repeated run with another reason could pay the same
months twice, and ending access was welded to the refund.

**Decision.**
- **A refund is a row.** The `payment_refunds` table (insert-only for the app role): `paymentId`, `amountKes`, `reason`
  (`TERMS_CHANGE`, `FORGOT_TO_CANCEL`, `WRONG_PLAN`, `NOT_AS_PROMISED`), `note`, `overrideNote`, `endAccess`
  (`NOW`, `MONTH_END`, `PERIOD_END`, `NONE`), `providerRef`, `at`, and `recordedBy` (`cli:<operator>`). The composite key
  `(companyId, paymentId)` ties it to the payment. A database trigger refuses a row that takes the payment's refunds
  past `payments.amountKes`, under a per-payment advisory lock (P9; the CLI also takes the company lock).
- **The CLI is `billing:refund`** (renamed; `apps/api/scripts/billing-refund.ts`). It takes `--payment <id>` or picks
  the company's latest **applied** subscription payment (fix round I2: a payment with a `PAYMENT_UNAPPLIED` audit row,
  the marker `BillingService.applyPayment` writes in the payment's own transaction, bought no period; it gets no
  period and no default, is labelled unapplied, and is refunded by `--payment` with a custom amount and a note), and offers `remaining = amount - sum(refunds)`. An earlier refund on the
  payment stops it, a dry run included, whatever the reason; `--override-note` goes on, still within what is left (P5).
  Earlier refunds are netted out of the default, so an override never offers the same months twice.
- **Default by reason:** `TERMS_CHANGE` is the unused whole months of an ANNUAL period in progress (and the refunded
  payment's own period must be ANNUAL, fix round M6), only when a material version is the latest material one and the cancel was recorded before its `effectiveAt` (T8);
  `FORGOT_TO_CANCEL` and `WRONG_PLAN` follow the PREPAID_ONLY rule of D-159; `NOT_AS_PROMISED` has none.
  `--amount-kes` replaces the default, is capped at what is left, and needs `--note`.
- **Access is a separate choice** (`--end-access now|month-end|period-end|none`, required with `--execute`). A
  prepaid period not yet started whose payment the refund completes is dropped in every mode.
  - **Fix round ruling C1 (supersedes c2):** a refund of unused months must stop them. `month-end` ends access at the
    end of the last started month of the period in progress (`addCalendarMonths(start, unusedWholeMonths(...).used)`,
    the cut the amount is counted from). `TERMS_CHANGE` (unless it pays a prepaid period back in full, which drops
    it) and the default unused-months amount of the period in progress accept only `month-end` or `now`;
    `period-end` and `none` are refused. Undoing the cancel leaves the paid time at the cut, and a renewal starts at
    the cut, so the refunded months are never free again (tested). Why: the owner's "1.5 months used, 10 back"
    implies the refunded months stop.
  - **Fix round I1:** `now` and `month-end` are refused while a later prepaid period is paid and not refunded in
    full. The order is the prepaid payment first (dropped), then the period in progress (runbook).
  - **Fix round 2, N1:** step 1 of that order is `--end-access period-end`. On a TERMS_CHANGE run that pays a prepaid
    period back in full, `period-end` records the cancel (so a customer who objected by email, with no cancel in the
    app, qualifies), and `now` and `month-end` are refused while a year is in progress, so the year in progress is
    cut only by its own run, at the month its refund is counted from. `none` still records nothing.
  - **Fix round 2, N2:** a prepaid period is paid back in full once its refunds reach `min(payment, invoice)`, so an
    overpaid period refunded at the PREPAID_FULL default (the invoice amount) is dropped.
  - **Fix round 2, N3:** a payment whose invoice has a second payment that also looks applied (no
    `PAYMENT_UNAPPLIED` row) is refused; the operator resolves it by hand.
  - **Fix round M1, M2:** the dry run lists the add-on payments of the period as not included; a flag with no value,
    or another flag as its value, is refused.
- **The daily Paystack check understands it.** A `reversed` Paystack transaction whose payments' refunds total their
  full amount is matched; a partial refund on a `success` transaction was already matched. A reversed transaction
  without a full refund on record is still reported.
- **Where it shows.** `tenant:delete billing-export` carries `refunds`; the platform company page's payments table has
  a "Refunded" column (`payments[].refundedKes`); the audit row `SUBSCRIPTION_REFUND_RECORDED` carries the refund id.
- **The price notice** (owner answer P2, with C2): "The new price applies from your first renewal on or after {date}.
  For you, that's expected to be {renewal}. The app will always show your exact date." The app is right in every case;
  the email gives an expected date, not a promised one.
- **Tests:** `test/billing-refund-cli.e2e-spec.ts` (32), `src/jobs/paystack-reconcile.test.ts`, `test/jobs.e2e-spec.ts`,
  `test/rls.e2e-spec.ts` (the cap at exactly the payment, and concurrent inserts).

**Consequences.** One dispute gets one refund unless an operator overrides in writing. Refunds are by hand in
Paystack, as before (D-159 R2): the CLI records, it does not pay.

**Rulings and their cost if wrong.**
- **Task 4 c1: a cancel recorded after `effectiveAt` is refused for `TERMS_CHANGE`** (the app has no record of an
  earlier request). Cost: a customer who asked by email before the date and was recorded after it needs a by-hand
  refund with another reason, a custom amount and a note. **Owed to the owner:** whether an operator may attest the
  cancel date with a flag.
- **c2 (superseded by fix-round ruling C1): `--end-access now` cuts at the refund moment.** Cost: the rest of the
  month in progress is lost to the customer; `month-end` keeps it.
- **Fix round C1: unused-month refunds take only `month-end` or `now`.** Cost: the operator cannot refund the months
  and keep access; a custom goodwill amount under another reason does that.
- **Fix round M3: the default nets out every earlier refund, goodwill ones included.** Cost: paying both needs a
  custom amount (runbook).
- **Fix round 2, N4: the C1 guarantee covers the default amount only.** A smaller custom amount, under any reason, is
  a goodwill refund and takes any mode (runbook). Cost: an operator can refund nearly all of the unused months and
  keep access by typing a different amount; the owner should know.
- **Fix round 2, N5 and N6: deferred.** N5: the "not included" list also shows add-on payments already refunded or
  unapplied (a listing only; P5 stops a repeat). N6: an undo after `month-end` gives the standard 5 grace days at the
  cut. Cost: a misleading line; up to 5 days of refunded time for a customer who undoes and does not renew.
- **Fix round M5: a `reversed` payment refunded in full on record is matched whatever caused the reversal,** so a
  chargeback on a payment also refunded by hand reads as matched, within the 48-hour window. Cost: money out twice
  unnoticed by the check; the runbook sends the operator to the Paystack dashboard. **Owed to the owner:** one
  test-mode partial refund to confirm Paystack keeps a partly refunded transaction at `success` with its amount.
- **c3: `TERMS_CHANGE` has no lower bound** (the owner's literal "cancel before `effectiveAt`"). Cost: a customer who
  cancelled before the version was even published also qualifies.
- **c4, c5: a by-hand amount, and a second run with `--payment` for a prepaid year, are documented** in the runbook.
  Cost: a manual step.
- **c7: M17b's end-to-end period check, the PAID-invoice check and the "company not ACTIVE" refusal were dropped**
  (the add-on list and the end-of-month cutoff came back in the fix round, M1 and C1) with the audit-row reconstruction of periods. Periods now
  come from the subscription row. Cost: add-on and unapplied payments are refunded by naming the payment.
- **A default computed from the invoice may be off for an invoice paid by several payments** (Task 4 concern 3). Cost:
  the operator uses a custom amount.
- **The reconcile sees only the 48-hour window** (Task 4 concern 5): a refund of an older payment is neither matched
  nor reported. Cost: none new; it is how the check always worked.

## D-161 — Terms change by continued use: one date for everyone, no accept or reject (M17c)

**Date:** 2026-12-17
**Status:** Decided (owner answers T1 to T8, 2026-12-16; owner confirmations of 2026-12-16 below; controller rulings C1
to C7). Built from `c6e3933` to `a264d8d` (tables, `legal:publish`, continued use, the `terms-notice` job and the
Resend webhook, the banner, `/terms`). **Supersedes the acceptance and timing parts of D-151, D-152 and D-160**
(each is marked in place; their history is not edited otherwise) **and amends D-134** (acceptance is by continued use
after signup, and a version is published by CLI, not by a constant). Replaces M17b's period-based timing on the same
branch (C1).

**Context.** M17 and M17b asked each customer to accept a material change in a dialog, blocked a manager who had not,
and gave each company its own effective date by its paid periods. The owner ruled for the usual SaaS model: one
version, one date, and continued use is acceptance.

**Decision.**
- **Signup (T1).** A required "I agree to the Terms" checkbox (clickwrap). A `terms_acceptances` row (method
  `SIGNUP`) records the version, user, company, time and IP. Signup accepts the latest published version.
- **Versions (T2, C3).** A `terms_versions` row: `version` (`YYYY-MM-DD`, or `YYYY-MM-DD.N`), `publishedAt`,
  `effectiveAt`, `isMaterial`, `summaryEn`, `summaryAr`, `bodyEn`, `bodyAr` (Markdown). Old versions stay readable at
  `/terms/{version}` and by `GET /legal/terms/:version`. A version is published by the platform CLI `legal:publish`
  (dry run, then `--execute`; `docs/runbooks/legal-publish.md`). The shared rules and database CHECKs and triggers
  agree: versions only increase; a material version takes effect at least 30 days after `publishedAt`; the database
  stamps `publishedAt`. **No row means dormant:** no checkbox, no banner, no emails. The `LEGAL_VERSIONS` constant is
  gone.
- **Publishing a material change (T3).** The `terms-notice` job emails every active MANAGEMENT user of every ACTIVE,
  TRIALING or GRACE company, in the user's language, from `publishedAt` until `effectiveAt`, or until 14 days after
  `publishedAt` if that is later (final review I2), and logs each send and its delivery status in
  `terms_email_sends`. A manager sees a dismissible in-app banner from `publishedAt` until 14
  days after `effectiveAt`; the first impression, the count and the dismissal are logged per user and version in
  `terms_banner_states`.
- **When a change applies (T4).** A non-price change applies to every company on `effectiveAt`. A price change keeps
  the price system (below).
- **No gating (T5).** The accept dialog, `mustAccept`, `POST /company/terms-acceptance` and `TERMS_NOT_PUBLISHED` are
  removed (C7).
- **Acceptance by continued use (T6, C5).** On a user's first authenticated request on or after `effectiveAt`, a
  `terms_acceptances` row is written (method `CONTINUED_USE`, version, user, company, time, IP). One row per user and
  version (unique key); an in-process memo and `INSERT ... ON CONFLICT DO NOTHING` keep it to at most one write per
  user and version per process. The IP is kept as the legal record; de-identification keeps the row and clears the IP
  (`docs/privacy/data-inventory.md`).
- **The scheduled-cancel banner (T7).** EN: "Your subscription ends on {date}. If you renew, the terms in effect at
  that time will apply." AR: «ينتهي اشتراكك في {date}. إذا جددت، تسري عليك الشروط المعمول بها وقتها.» It depends on
  `cancelsAt`, not on a version.
- **Annual objectors (T8)** are refunded the unused whole months, by D-162.
- **Prices stay separate (C2; owner confirmed 2026-12-16).** A price change uses the existing price rows, its 30-day
  `PRICE_CHANGE` email and each company's first renewal on or after the price date (D-117, D-118). Terms versions
  cover wording only.
- **Banner for managers only (C6; owner confirmed 2026-12-16).** The email goes to managers by T3; so does the banner,
  as the M17 banner did.
- **`GET /legal/status` is reshaped:** `{ current, effectiveAt, bannerFrom, bannerUntil, dismissed, cancelsAt }`. The
  old `users.termsVersion`, `termsAcceptedAt`, `termsAcceptedCapacity` columns stay in the schema, still written at
  signup and no longer read. Dropping them is a later contract migration.
- **Delivery status (C4).** `POST /webhooks/resend` (Svix signature, `RESEND_WEBHOOK_SECRET`; 404 while unset) sets a
  terms email's `deliveryStatus` by Resend's `email_id`, ranked so a late `sent` never overwrites `delivered`.
- **Migrations:** `20261216120000_m17c_terms_refunds`, `20261216120500_m17c_fixes`,
  `20261216120600_m17c_material_pending`, `20261216120700_m17c_send_attempts` (all expand-only).
- **Tests:** `test/legal.e2e-spec.ts`, `test/legal-terms.e2e-spec.ts`, `test/terms-notice.e2e-spec.ts`,
  `test/resend-webhook.e2e-spec.ts`, `test/legal-publish-cli.e2e-spec.ts`, `test/privacy-cli.e2e-spec.ts`,
  `packages/shared/src/terms.test.ts`, and the web `TermsNotice`, `Terms`, `Signup` and `Markdown` tests.

**Consequences.** A change takes effect for everyone at once, so a customer who objects must cancel before
`effectiveAt` (and an annual one gets months back). A running subscription is no longer held on old terms to the end
of its period: this reverses D-160 (owner answer, 2026-12-16, taking the usual model). Publishing is a shell command,
run by the owner.

**Rulings and their cost if wrong.**
- **C1 (same branch).** One larger PR (#36), with M17b's timing replaced.
- **C3 (publish by CLI, dormant until a row exists).** The owner publishes from a shell, not from a console screen.
- **C4 (delivery status needs `RESEND_WEBHOOK_SECRET`).** Without it only the send result is logged.
- **C5 (the acceptance row, with the IP, is kept).** An IP kept for proof is personal data: recorded in the data
  inventory; the CLI clears it on de-identification.
- **C7 (old columns stay).** None.
- **Privacy version = terms version** (Task 1). One document set. Cost: a separate privacy version needs a column later.
- **Signup accepts the latest published version**, not the version in effect (Task 1). Cost: none.
- **Version format `YYYY-MM-DD[.N]`** (Task 1) so string order is version order. Cost: none.
- **No version may take effect before the latest pending one, and a minor version is refused while a material one is
  pending** (Task 1, review M8; migration 120600). Cost: a typo fix during a pending material change must wait or be
  published as material.
- **`publishedAt` is stamped by the database, and `effectiveAt` is raised to it for `--effective-at now`** (Task 1).
  Cost: none.
- **The owner role bypasses the publish triggers** (Task 1 fix round; migrations and fixtures need it). Cost: a
  mistaken manual insert as the owner is not checked.
- **The meta read is cached 60 s** (`GET /legal/terms/current/meta`). Cost: a new version shows on signup up to a
  minute late; the server's 422 `TERMS_NOT_ACCEPTED` covers it and the form re-asks.
- **Terms emails: send window `[publishedAt, max(effectiveAt, publishedAt + 14 days))`, per manager** (Task 2 c1, c3;
  widened by the controller at the final review, I2: with `[publishedAt, effectiveAt)` a version published with
  `--effective-at now` has an empty window, because the insert raises `effectiveAt` to `now()`, so nobody would be
  emailed while acceptance by continued use is recorded at once; T3 promises an email on publish, material or minor).
  A version in effect at once, or within days, is therefore still emailed for 14 days from `publishedAt`, and the
  email names the day it took effect (`TERMS_NOTICE_MIN_SEND_DAYS`, `apps/api/src/jobs/terms-notice.ts`). Cost: a
  manager reached after `effectiveAt` reads "take effect on {date}" with that day already past (the copy is the
  owner's and counsel's, below), and has already been recorded as accepting by continued use. A manager added before
  the window ends is emailed; a FAILED send is retried up to 3 times, at least an hour apart; a PENDING send with no
  message id an hour old counts as failed. Cost: up to 3 extra emails to a flaky address. **A retried PENDING terms
  email may duplicate an email** (the first may have gone with the answer lost). Cost: one duplicate at worst.
- **A company that signed up on the version gets no notice for it** (Task 2 fix round), nor do managers added later:
  the signup owner ticked it. Cost: none.
- **Email copy beyond the owner's one sentence** (Task 2 c2): the refund rule and "If you keep using Raseed after
  that day, you accept the updated terms." Cost: a copy change; **owed to the owner and counsel**.
- **Signup still writes the old `users.terms*` columns and a `TERMS_ACCEPTED` audit row** (Task 2 c4). Cost: none.
- **The scheduled-cancel banner is independent of versions** (Task 2 c5, T7). Cost: none.
- **`email_id` is the key** (Task 2 c6) and equals the send API's `id` by the docs' intent, not their word. Cost: if
  not, delivery status never matches; confirm with one real event (`legal-publish.md`).
- **A delivery event that arrives before the send row holds its message id is dropped** (200). Cost: a status missing
  on a row, a gap of milliseconds.
- **No `CONTINUED_USE` row while a cancel is scheduled or the company is CANCELLED** (Task 2 review Q1; READ_ONLY still
  records). Cost: a scheduled-cancel customer who later undoes the cancel is recorded at their next request after the
  undo. **Surface to the owner.**
- **A continued-use row can be written up to 60 s late in a process** (version list cached; Task 2 concern 6). Cost:
  none; the first request is still recorded.
- **Banner POSTs are allowed while READ_ONLY** (Task 3 c3; a D-049 exemption, `@AllowWhenReadOnly()`): a personal UI
  record, like `PATCH /me/locale`. Cost: none.
- **Signup waits up to 5 s for the terms read and re-asks on `TERMS_NOT_ACCEPTED`** (Task 3 c4). Cost: a 5 s wait on a
  hung read.
- **The server picks the version** for banner seen and dismiss (Task 3 c5): the latest published one. Cost: a
  dismissal in the seconds around a publish is recorded against the newer version.
- **Past-tense banner after `effectiveAt`** (Task 3 c1, the controller's wording): "Our terms changed on {date}. See
  what's changed." **Owed to the owner.** The cancel line is hidden while a cancel is scheduled (c6).
- **A Terms link at the foot of the sidebar and drawer, for every role, and in the landing footer** (Task 3 c7 and
  fix round). Cost: none.
- **`GET /legal/terms` has no cache header** (Task 3 M5, deferred to the final wave). Cost: none (small, public
  bucket).
- **The signed-out `/terms` page uses the default time zone** (Task 3 M6). Cost: a date can read one day different
  near midnight.
- **Minors accepted (Task 2 re-review):** an extra status read while a cancel is scheduled.
- **Migration `120700` was edited after it was applied locally** (`now()` to `CURRENT_TIMESTAMP`, the same meaning).
  Cost: a local checksum warning only.

## D-160 — A subscription runs on the old terms; new terms apply from the next paid period (M17b)

**Date:** 2026-12-16
**Status:** Decided (owner answer O3, 2026-12-16; controller ruling R1; Task 1 rulings I1 and fix rounds). Built in
`18df308`, `2e5aea0` and `f8def0b`. Dormant while `LEGAL_VERSIONS` is null. **Superseded by D-161 (M17c, 2026-12-17):
there is one effective date for everyone (`effectiveAt`), no acceptance, and a subscription is not held on old terms.
The text below is history.** **Supersedes the "annual year prepaid"
part of D-151** (its `termsEffectiveAt` rule and its ruling 9). D-151 is not otherwise edited.

**Context.** D-151 bound an annual company at the first paid-period boundary at or after `termsEffectiveFrom`, which
could land inside a year already paid for, and bound a monthly company at `termsEffectiveFrom` itself. The owner
ruled the other way: a subscription runs to the end of what the customer paid for on the old terms, and the new terms
apply to the new period.

**Decision.**
- **The rule (O3, R1), both intervals, material changes only.** A company's effective date is the first paid-period
  boundary at or after `max(termsEffectiveFrom, coveredBeforeNotice)`. With no boundary that late, it is that max.
  `coveredBeforeNotice` is the latest `after.periodEndsAt` of the company's `SUBSCRIPTION_RENEWED` audit rows with
  `at < termsNoticeFrom`, or null. `termsEffectiveAt(versions, sub, coveredBeforeNotice)` in
  `packages/shared/src/legal.ts`; the helper is `apps/api/src/legal/covered-before-notice.ts`. A minor change still
  takes effect on `termsEffectiveFrom` (notice plus continued use).
- **A refund cuts coverage.** `coveredBeforeNotice` applies the `SUBSCRIPTION_REFUND_RECORDED` rows the same way
  `billing:refund-unused` does (D-159): a refund at or after a renewal row cuts that renewal's end at `after.cutoff`,
  so refunded time never holds a company on old terms. A refund recorded after the notice still counts.
- **The notice email states a projected date (ruling I1).** For an ACTIVE or GRACE company with a paid period and no
  scheduled cancel, `termsNoticeEffectiveAt` rolls `periodEndsAt` forward by the interval until it reaches the
  threshold, so the email names a real period start. It adds: "That is the start of your company's first billing
  period that begins on or after {D} and was not paid for before this notice." `GET /legal/status` keeps the real
  rule, without projection.
- **`mustAccept`** is unchanged in shape: published, material, not accepted, no scheduled cancel, not CANCELLED, and
  now at or after the company's date.

**Consequences.** A monthly company's date can move up to a month later than D-151's; a renewal paid before the
notice keeps the old terms to its end. A period that starts before `termsEffectiveFrom` keeps the old terms to its end,
even if paid after the notice, including a refunded objector who pays again early (final review I2, below). A company
that schedules a cancel after its effective date is told the new terms do not apply to it and keeps using the app
until its period ends without accepting (final review m3, below). Tests: `packages/shared/src/legal.test.ts`, `test/legal.e2e-spec.ts` and
`test/terms-notice.e2e-spec.ts`.

**Rulings and their cost if wrong.**
- **I1 (the email projects the date).** A company that lets its subscription lapse gets a later real date than the
  email said; status and the dialog show the true one. Projection applies only to ACTIVE or GRACE with a paid period
  and no scheduled cancel (cost: none; a scheduled cancel never renews, and READ_ONLY has no boundary to project).
- **The audit column `at` is the database's `now()`**, not the app clock (cost: none; production clock is real time;
  tests seed `at` explicitly).
- **The extra email clause** ("Any period you paid for before this notice...") was folded into one sentence in fix
  round 2 (cost: none).
- **Minors accepted:** no cross-company refund-row decoy in the e2e (the tenant database and RLS separate them); the
  RLS decoys are not proven by breaking RLS.
- **Task 3 (the web side, `76b3919`, `41010e9`).** `GET /legal/status` gains a required `cancelsAt` (ISO string while a
  cancel is scheduled and not yet effective, else null). Ruling: a required field is fine because the web and the API
  deploy together from `release` and the flow is dormant. Cost: a web/API version skew briefly hides the banner.
  The `legal.e2e` edit for it was not run locally; its first run is in CI. Review round: Billing did not re-read the
  terms status after cancel or undo, so the banner could be stale; the fix round makes Billing re-read it after
  either, with a generation counter so a late read for an earlier state cannot overwrite a newer one. Minors
  accepted: a `/me` failure hides the banner, and the held date stays after `cancelsAt` passes until `/me` flips (cost:
  a banner missing or stale until reload; the server still decides `mustAccept`).
- **Controller diff check stands in for a scoped re-review of the 3-line copy change in `f8def0b`** (cost: none).
- **Final review I2 (accepted; owed to the owner to confirm).** An objector who is refunded and pays again before
  `termsEffectiveFrom` buys a period on the OLD terms, consistent with O3: a customer who pays for a period that starts
  before the effective date buys it on the old terms. Example: notice 1 Dec, `termsEffectiveFrom` 15 Jan; an annual
  company paid 1 Nov, objects 5 Dec and is refunded with cutoff 1 Jan; it pays again on 10 Dec, and its new year runs
  1 Jan to 1 Jan. The threshold is 15 Jan and the first boundary at or after it is the next 1 Jan, so the whole new
  year is on the old terms. The same holds for a repay from CANCELLED (the period starts at payment) on any date
  before 15 Jan. D-151 had the same property for annual plans. Cost if wrong: an objector can pay for one more year
  on the old terms (the alternative, binding periods paid after the notice at `termsEffectiveFrom` itself, is a
  mid-period binding that O3 argues against). **Owed to the owner to confirm.**
- **Final review m3 (O2 as built; the owner is told).** The objector banner ("Your subscription ends on {date}. The new
  terms do not apply to you.") shows whenever a material version is not accepted and a cancel is scheduled. A company
  already past its effective date, and so blocked (`mustAccept`), can decline and schedule a cancel: `mustAccept` is
  then false, the banner says the new terms do not apply, and the company keeps using the app until its paid period
  ends (up to 11 months on an annual plan) without accepting and without a refund. Cost if wrong: a company runs past
  its effective date on terms it never accepted. No code change; **the owner is told**.

## D-159 — Refunds: disputes only, whole unused months for an annual objector, recorded by `billing:refund-unused` (M17b)

**Date:** 2026-12-16
**Amended by D-162 (M17c, 2026-12-17):** the command is now `billing:refund`, a refund is a `payment_refunds` row tied to one
payment, `TERMS_OBJECTION` is `TERMS_CHANGE`, and ending access is a separate `--end-access` choice. The CLI, reasons
and cutoff text below are history; the cancel rule and the valid reasons stand.
**Status:** Decided (owner answer O1, 2026-12-16; controller rulings R2, R3, R4; Task 2 rulings c2 and I2; final
review ruling I1). Built in `047b433`, `3157ecc`, `8aef651` and the final fix round. **Amends D-148's refund rule** ("Payments are not refunded for unused time", and
the cancel copy "Unused time is not refunded"). D-148 is not otherwise edited.

**Context.** D-148 said unused time is never refunded, while the terms-change dialog and email said it is. The owner
ruled which is true.

**Decision.**
- **Cancel (O1).** A cancel always runs to the end of the paid period (built in M17, D-148). Subscribe on 1 Nov,
  cancel on 13 Nov: the plan still ends a month after 1 Nov.
- **Refunds are only for disputes:** the customer forgot to cancel before a renewal, chose the wrong plan, or the app
  did not work as promised. Rejecting new terms is also a valid reason. MONTHLY: no refund; the plan ends at the end
  of the paid month. ANNUAL: the unused whole months are refunded (used 1.5 months, 10 months back).
- **Paid by hand (R2).** The refund is made in the Paystack dashboard. The app records it and ends access through a
  CLI; nothing calls a refund API.
- **Counting (R3).** Months count from each paid period's start, in calendar months (`addCalendarMonths`,
  `packages/shared/src/refunds.ts`); a month is used once it has started; a period that has not started refunds in
  full. Amount per period is `floor(invoice.amountKes x unusedMonths / monthsInPeriod)`, from the invoice its
  `SUBSCRIPTION_RENEWED` row names. Only SUBSCRIPTION invoices count; add-ons are listed as "not included" and are the
  owner's call.
- **The CLI (R4).** `pnpm --filter @raseed/api billing:refund-unused --company <uuid> --reason <reason>
  [--execute --expect-kes <n> [--paystack-ref <ref>]]` (`apps/api/scripts/billing-refund-unused.ts`). Reasons:
  `TERMS_OBJECTION`, `FORGOT_TO_CANCEL`, `WRONG_PLAN`, `NOT_AS_PROMISED` (the last two were added in Task 2's fix round, `8aef651`; R4 named the first two); `TERMS_OBJECTION` is refused for a MONTHLY
  period in progress. Without `--execute` it prints (company name, one line per period, how each was paid, the total,
  the cutoff, add-ons not included, and the company's terms date). `--execute` needs `--expect-kes` equal to the
  computed refund, then sets `periodEndsAt` and `cancelsAt` to the cutoff (below), drops the unstarted
  periods, voids open invoices (reason `REFUNDED`) and writes a `SUBSCRIPTION_REFUND_RECORDED` audit row (reason,
  months, KES, per-period lines, optional `paystackRef`). Undo cannot bring the refunded time back. A second run, or a
  refund, undo, renewal and refund again, never pays the same months twice. It runs under RLS in one transaction with
  the company row locked. Runbook: `docs/runbooks/refunds.md`.
- **Which periods are refunded (final review, I1).** The dry run, the result and the audit row state the rule.
  - `PREPAID_ONLY`: `FORGOT_TO_CANCEL` and `WRONG_PLAN`, when any paid period has not started (a renewal paid early).
    Only those periods are refunded, in full; the dispute is about the renewal. The cutoff is the END of the period in
    progress, which keeps its paid time.
  - `UNUSED_MONTHS`: otherwise, and always for `TERMS_OBJECTION` and `NOT_AS_PROMISED`. The unused whole months of the
    period in progress and any prepaid periods in full; the cutoff is the end of the last started month.
  - Before this ruling every reason took `UNUSED_MONTHS`: a forgot-to-cancel after an early annual renewal also refunded
    the unstarted months of the year in progress and ended its access early, against O1 ("a cancel always runs to the
    end of the paid period").
- **Copy** changed in en and ar: `billing:refundRule`, `billing:cancel.warning`, `legal:dialog.decline`, the material
  sentence of the Terms-change email, the draft Terms 2 and 8, and the audit label.

**Consequences.** For wrong-plan and not-as-promised disputes the CLI's amount is a suggestion and the owner decides;
when the owner decides a different amount the refund is made by hand and the CLI is not run. After a `PREPAID_ONLY`
refund a second run is not refused: with the prepaid period gone it falls to `UNUSED_MONTHS` and offers the unused
months of the period in progress. The runbook says one dispute gets one refund.

**Rulings and their cost if wrong.**
- **R2 (refunds by hand).** A manual step for the owner on every refund.
- **R3 (floor, whole months).** Rounding down costs the customer under 1 KES per period.
- **R4 (reasons, `--execute` ends access).** A dispute needing a partial refund is handled by hand.
- **c2 (the MONTHLY refusal follows the interval of the period in progress, not the latest paid).** By-hand cases
  where an annual period in progress is followed by a monthly prepaid one, or the reverse.
- **I2 (honour O1 literally).** Any annual objector gets the unused whole months back even while still on the old
  terms (D-160). Cost: refunds to a customer not yet bound by the new terms. **Surface to the owner.**
- **c3, c4, c5, c8 accepted (the runbook covers them).** Cost: by-hand cases (a monthly `FORGOT_TO_CANCEL` usually
  refunds nothing because the started month is used; mid-period upgrades and seats are not counted; a legacy period
  with no renewal row is refused "by hand").
- **c1: an owner-set dispute amount has no in-app record** (the CLI records only computed amounts). Carried to M18.
  Cost: such refunds are tracked outside the app.
- **c3b (fix 1): add-ons are listed by payment date** (on or after the start of the period in progress). Cost: a seat
  bought on the previous period's last day is not listed.
- **Minors accepted:** `--paystack-ref` takes no spaces (cost: none). The stranded comment was moved in the final fix
  round.
- **Final review I1 (prepaid periods only for `FORGOT_TO_CANCEL` and `WRONG_PLAN`).** Cost if wrong: a by-hand case
  when the owner wants a different split (for example the year in progress's unused months as well, which
  `NOT_AS_PROMISED` or a by-hand refund gives).
- **Final review m1 (accepted, runbook line).** A Paystack refund within about 48 h of the payment may make the next
  `paystack-reconcile` report `RECORDED_NOT_PAID` for it. Cost: one expected alert, checked in the dashboard. Skipping
  references with a `SUBSCRIPTION_REFUND_RECORDED` `paystackRef` in the reconcile is left for M18.

---

## D-158 — Imports, reports, the pilot check and the M16 minors: the calls made while building them (M17)

**Date:** 2026-12-16
**Status:** Decided (controller rulings recorded in M17 Tasks 13 to 17; M17-c, M17-o). Built in `76cacc1`, `6b93ffd`
(Task 13), `27fc036` (Task 14), `656525c`, `b583196` (Task 15), `117142d`..`bb0449e` (Task 16) and
`39a7b2a`..`3bf4fca` (Task 17). **Amends D-132** ("Header matching is the template version check").

**Context.** Audit items 11e, 11j to 11n and the M16 close-out's deferred minors were built without an owner
question, but some calls change what a customer or the operator sees.

**Decision.**
- **Template dropdowns (11j).** No import template has a role column, so the lists go on the enum columns (movement
  `type`, `returnReason`) and, for ITEMS, on `unit` (active units only) and `category` (at most 500 categories), all
  as warnings, so a new unit or category can still be typed. The values sit on a very hidden `_lists` sheet after the
  two visible ones (`apps/api/src/imports/workbook/write-template.ts`).
- **A template version (11k).** A very hidden `_raseed` sheet holds `_raseed_template_version = 1`
  (`IMPORT_TEMPLATE_VERSION`, `packages/shared/src/imports/templates.ts`). Any other value is refused
  `IMPORT_TEMPLATE_MISMATCH { version, expected }` before the column checks; a file with no cell (an older template, a
  hand-made file) is accepted. Header matching stays the column check. Tests:
  `src/imports/workbook/read-workbook.test.ts` "M17 (audit 11k): the template version cell".
- **Planned counts (11k).** Derived from the row count and the issues, not stored (no migration). While the file has
  any ERROR, the counts are skip-all and the preview hides them, because nothing can be confirmed (Task 13 review
  ruling). `update` is always 0: no import kind updates an existing record. Test:
  `apps/web/src/components/imports/ImportPreview.test.tsx` "shows no planned counts while the file has errors: nothing
  can be confirmed".
- **Reports (M17-o, 11e, 11m, 11n).** Item cells link to `/items/:id/card`. A report over 200 rows is windowed by our
  own hook (`useWindowedRows`, no new dependency). The 5,000-row PDF is timed by `apps/api/test/perf/report-pdf.e2e-spec.ts`
  (2,375 ms locally against the 20 s budget); CI has no perf job, so the timing is recorded locally only.
- **The pilot reconciliation (11l)** reuses the loader's pipeline (corrections, judging, replay per project and item
  ledger) and compares exactly; it runs only against a local database (the seed guard) and is not in the image
  (Task 15 review ruling: a pooled average was wrong).
- **Deferred to M18:** the `pnpm dedupe` of `@babel/types` (it moves 46 lockfile entries, so it gets its own reviewed
  PR); a non-partial index if a generic plan is ever seen to miss the partial audit index (pinned by
  `test/schema-indexes.e2e-spec.ts`; `plan_cache_mode=auto` keeps custom plans); the screenshots (11o) and the D-142
  deferrals (M17-c).

**Consequences.** A template downloaded before M17 has no version cell and is still read. A later template change
that breaks old files bumps `IMPORT_TEMPLATE_VERSION`.

## D-157 — A deadlocked tenant transaction is re-run once where nothing leaves it before the commit (M17)

**Date:** 2026-12-16
**Status:** Decided (ruling M17-n; Task 12 controller ruling). Built in `257790c`. **Amends D-132** (its bullet "A
deadlock (`40P01`) is retried once only on the payment webhook") **and D-052** (the webhook's own retry). **Amended by
D-171 (M18):** the interceptor-held routes below now retry through `@RetryOnDeadlock()`.

**Context.** Audit 11f: outside the webhook, a deadlock answered 500. A generic retry is safe only where the
transaction's body has no effect outside it before it commits.

**Decision.**
- `PrismaService.runInTenant(partial, fn, { retryOnDeadlock })` (`apps/api/src/prisma/prisma.service.ts`): on a
  deadlock the whole transaction is rolled back and `fn` runs again once in a new one. The count is clamped to 1
  (`MAX_DEADLOCK_RETRIES`); any other error is thrown at once; each retry logs one warning with ids only.
  `isDeadlock` (`apps/api/src/prisma/deadlock.ts`) also matches a raw query's P2010 carrying `40P01`, which is how the
  company lock's `$queryRaw` reports it.
- **Opted in** (each checked: mail, provider calls and the platform trail happen after `runInTenant` returns): the
  payment webhook (its hand-made retry removed), `POST /billing/invoices/:id/pay`,
  `POST /platform/companies/:id/payments`, `POST /platform/companies/:id/setup-fee` and `PATCH /users/:id`.
- **Not retried, by ruling (until D-171):** every route whose company lock is taken inside the transaction the
  `TenantTransactionInterceptor` holds: project create and archive; the project extra-seats edit
  (`PATCH /projects/:id` with `extraSeats`, `ProjectsService.update`, through `assertExtraSeatsFit`); user create,
  deactivation and reactivation (`UsersService.apply` and the seat checks in `EntitlementsService`); company update;
  custom-field create; and every `BillingService.locked()` caller (checkout, upgrade, plan change, extra seats, extra
  projects bought or set, cancel, undo, the export request). A retry there re-runs the handler. They answered 500 on a
  deadlock; M18 (D-171) opts each in with `@RetryOnDeadlock()` after reading it for outside effects. (The "terms
  acceptance" route this list once named was removed in M17c, D-161.)
- **Proof:** `apps/api/test/deadlock-retry.e2e-spec.ts` forces a real deadlock per opted-in route and shows each
  answer, with each opt-in removed, turn into a 500.

**Consequences.** A new caller passes the option only when its body has no outside effect before the commit (the
JSDoc says so). Checklists 04 and 11 keep their retry lines open for the interceptor-held routes. (**Amended by
D-171, M18:** those routes are retried now, and both lines are ticked Amended in the M18 close-out.)

## D-156 — Item-minimum versions come from a global sequence (M17)

**Date:** 2026-12-16
**Status:** Decided (rulings M17-m, M17-s; Task 1 review minor 2). Built in `78fef51` (the sequence) and `6bac267`;
the restore step in `39a7b2a`. **Amends D-128** (versions bumped by one, and its accepted A-B-A on a cleared and
re-set override).

**Context.** A per-project item minimum that was cleared (row deleted) and set again started again at version 1, so
a stale copy still holding 1 could save over the new value (D-128's A-B-A).

**Decision.**
- `project_item_settings.version` takes `nextval('project_item_settings_version_seq')` on insert, and
  `GREATEST(nextval(...), "version" + 1)` on update, so a version never moves backwards, even past a lagging sequence
  (`apps/api/src/item-settings/item-settings.service.ts`). An absent row is still version 0, and `STALE_WRITE` is
  unchanged.
- The sequence is global (M17-s): versions jump by other companies' edits. That reveals a count, never content, and
  only to the roles that see a version on a 409.
- After a restore, the sequence is set above `max(version)` (`docs/runbooks/restore.md` B step 6).
- Tests: `test/item-settings.e2e-spec.ts` "A-B-A: an override set, cleared and set again does not take back a version
  a stale copy still holds (M17-m)", "an update never moves a version backwards, even past the sequence (pre-M17 data,
  a restore) (M17-m)".

**Consequences.** The other four D-128 tables keep `version + 1`.

## D-155 — De-identification clears the text the person wrote (M17)

**Date:** 2026-12-16
**Status:** Decided (owner ruling O4, 2026-12-16; Task 10 controller rulings). Built in `b18b782`, `b9a0b23`,
`0e62288` and `28115ff`. **Amends D-136** (what `privacy:anonymise-user` changes) and closes D-147's "de-identification
also clears the person's free-text notes".

**Context.** D-136's de-identification left the notes and reasons the person had typed. O4: clear only the text they
wrote.

**Decision.**
- `privacy:anonymise-user --execute` (`apps/api/scripts/privacy-anonymise-user.ts`, `AUTHORED_TEXT`) clears, in the
  same owner transaction, each text column by its own author column: return notes, transfer notes (the dispatcher's)
  and cancel reasons (the canceller's), edit-request decision notes, assignment issue and return notes become NULL;
  movement reasons and edit-request reasons become `[removed: de-identified]` (the movement CHECK needs text); the
  same placeholder replaces `reason`, `notes`, `returnNote` and text-kind custom-field values in a request's proposed
  body, and text-kind custom-field values on their movements. Number, date and select values stay.
- **A movement an approval wrote is the requester's text** (ruling A): matched through `editRequestId` to the
  requester, not by `createdById` (the approver). Direct entries, transfer-cancel voids and import-undo voids stay
  with their recorder.
- **A movement an import wrote is never cleared** (ruling B): it is the company's spreadsheet, as `import_jobs.rows`
  is. The dry run counts the user's import jobs and the movements those imports wrote.
- **Counted, never changed:** others' `supervisor` and `personName` equal to the former name (case-insensitive); the
  managers decide. Audit rows keep their copies (D-136).
- `termsAcceptedCapacity` is kept (ruling): it is a role title, and the `TERMS_ACCEPTED` audit row is the legal proof.
- The dry run and the audit row (`USER_ANONYMISED.after`) carry counts only, never text.
- Per-company user lookups in `privacy:user-export` are accepted as they are (carry D5, O(companies)).
- `tenant:delete` (carry D1, D3): the skip list compares ids case-insensitively in every mode, and an impossible
  register date (2027-02-30, `T24:00`) is refused.
- Tests: `test/privacy-cli.e2e-spec.ts` "O4: the text the person wrote is cleared or replaced, …" and "ruling A: a
  requester's text on the movements an approval wrote is cleared with the requester, not with the approver".

**Consequences.**
- A user de-identified before M17 (staging only) cannot be re-run: the CLI refuses an already de-identified user.
- A person who typed a note into a spreadsheet keeps it, as the runbook says (`docs/runbooks/privacy-requests.md`
  "Erasure").

## D-154 — `tenant:correct-email`: an operator corrects a sole manager's sign-in contact (M17)

**Date:** 2026-12-16
**Status:** Decided (D-146 item 4; ruling M17-g; Task 9 review). Built in `5bc5d34` and `a278531`.

**Context.** A company with one manager cannot correct that manager's own email in the app (`SELF_CHANGE`).

**Decision.**
- `tenant:correct-email --company <id> --user <id> (--email <new> | --phone <+E.164>) [--execute]`
  (`apps/api/scripts/tenant-correct-email.ts`) runs as the app role under RLS in one transaction under the company
  lock. A dry run performs the whole update and rolls it back, so a collision in another company is found.
- It refuses when the company has another active MANAGEMENT user (whatever the target's role: the in-app route is the
  way then), and for an unknown, inactive or de-identified user, a disposable domain, the same contact or a collision.
- An email change has the in-app change's effects: verification cleared, `sessionVersion` moved, reset links spent,
  the verification link to the new address and a notice to the old one, sent after the commit. Audited
  `USER_UPDATED { contactChanged, via: 'cli' }` with a null actor. A phone change touches the phone only.
  `signupEmailKey` stays (D-095).
- A fault building or sending the mails after the commit is logged by its error class; the CLI says the change is saved
  but the emails were not sent, and exits 0 (Task 9 review).
- The operator does the identity check first (`docs/runbooks/privacy-requests.md` "Correction").
- Tests: `test/tenant-correct-email-cli.e2e-spec.ts`. Controls: `docs/THREAT-MODEL.md` §11 "Operator correction".

**Consequences.** The audit row cannot name the operator; the request log can.

## D-153 — A new user's language, the de-identified guard, and an email change ending sessions (M17)

**Date:** 2026-12-16
**Status:** Decided (D-146 item 5; rulings M17-h, M17-i, M17-k). Built in `cf3794f` and `a0330e2`. **Amends D-136**
(the contact correction's effects now include ending the user's sessions).

**Decision.**
- **Language (M17-h).** `POST /users` without `locale` uses the creating manager's stored `users.locale`; the column
  default stays `ar`. Test: `test/users.e2e-spec.ts` "a new user's language".
- **`USER_DE_IDENTIFIED` (409, M17-i).** A user with a `USER_ANONYMISED` audit row
  (`apps/api/src/users/de-identified.ts` `isDeIdentified`) cannot have an email, phone or name change, `active: true`,
  `POST /users/:id/reactivate` or `POST /users/:id/reset-password`. The guard fires when the field is in the request.
  Role, home project, language and deactivation stay allowed. `GET /users` marks such rows `deIdentified`, and the web
  hides Reactivate and the contact fields on them; Reset password is still shown and refused with the text (hiding it
  is a deferred minor). **Amended (M18 Task 12, D-175):** done in the M17 fix wave (M1): `UserRow.tsx` hides Reset
  password on a de-identified row too. A row a manager reused before M17 is refused the same way: the manager creates a new user.
  Test: `test/users.e2e-spec.ts` "a de-identified user".
- **Email change (M17-k).** It moves the user's `sessionVersion` (their sessions end) and answers
  `reauthRequired: true` (carry E2). A fault building or sending the emails after the commit is logged by class and
  the saved change still answers 200 (carry E3). The change mails stay without a rate limit, deliberately (carry E1:
  MANAGEMENT only, each change audited).

**Consequences.** A manager who needs a de-identified person back adds them as a new user.

## D-152 — The terms-change flow on the web (M17)

**Date:** 2026-12-16
**Status:** Decided (owner ruling O2; M17-r; Task 7 controller rulings). Built in `05a3eb1`, `b8f870a` and `fe02b10`.
Dormant while `LEGAL_VERSIONS` is null. **Superseded by D-161 (M17c, 2026-12-17):** the accept dialog and blocking mode are
removed; the banner is now "terms are changing", for managers, with no accept. History below.

**Decision.**
- MANAGEMENT only: the status is read once per signed-in manager (`apps/web/src/components/shell/LegalStatus.tsx`),
  never for other roles and never offline; the server's `mustAccept` wins.
- Inside the notice window, a banner with an accept dialog (Later or Accept), for a material and for a minor change
  alike. Accept needs a capacity of 2 or more characters and the authority box.
- Once `mustAccept` is true, the dialog blocks (no Later, Escape does nothing) and its decline path says "If you do not
  accept, you can cancel. We refund the unused part of your paid period; contact support." with a link to Billing. **The decline text
  changed in M17b (D-159): monthly, no refund and the plan ends at the end of the paid month; annual, the unused whole
  months are refunded. The banner for a manager who declined and scheduled a cancel changed too (owner answer O2):
  it drops "please accept" and says the plan ends on the date and the new terms do not apply, with a link to Billing.**
- **The dialog steps aside on the Billing page** (the banner stays), so a manager can reach the cancel button; a
  blocked manager can use Billing without accepting (ruling).
- **Nothing is shown to a CANCELLED company;** a scheduled cancel keeps the banner and never blocks (rulings).
- The banner names the version strings, not a `/legal` link: those routes come with publishing (D-134's gate).
- Tests: `apps/web/src/components/TermsNotice.test.tsx` "TermsNotice (M17 O2, M17-r)".

## D-151 — The terms-change flow: acceptance, effective dates and the notice job (M17)

**Date:** 2026-12-16
**Status:** Decided (owner ruling O2, 2026-12-16; rulings M17-l, M17-r; Task 6 controller rulings). Built in
`78fef51` (columns), `52b4ac2` and `4b48b6e`. Dormant while `LEGAL_VERSIONS` is null. **Amends D-134** ("There is no
re-acceptance flow yet"). **Its effective-date rule and ruling 9 are superseded by D-160 (M17b). Its acceptance flow
(`mustAccept`, `POST /company/terms-acceptance`, `TERMS_NOT_PUBLISHED`), its effective dates and the notice's send
rules are superseded by D-161 (M17c): continued use is acceptance, one date for everyone.**

**Decision.**
- **Storage (M17-l).** On the accepting user's row (`termsVersion`, `privacyVersion`, `termsAcceptedAt`, and the new
  `termsAcceptedCapacity`, up to 80 characters), history in `TERMS_ACCEPTED` audit rows. "The company accepted X" is
  any of its users holding `termsVersion = X`, a deactivated one included. No company-level row.
- **Routes.** `GET /legal/status` (any role) and `POST /company/terms-acceptance` (MANAGEMENT, allowed while read-only,
  under the company lock): 409 `TERMS_NOT_PUBLISHED` while nothing is published, 422 `TERMS_NOT_ACCEPTED` for a stale
  version. `LegalVersions` gains `termsNoticeFrom`, `termsEffectiveFrom` and `material`; a material version must give
  at least 30 days (`legalVersionProblems`). Bare dates are UTC midnight.
- **The company's effective date** (`termsEffectiveAt`, `packages/shared/src/legal.ts`): for a material change and an
  ANNUAL company, the first paid-period boundary at or after `termsEffectiveFrom` (from `earlierPeriodStarts`,
  `periodStartsAt` and `periodEndsAt`); otherwise `termsEffectiveFrom`. Ruling: not `max(termsEffectiveFrom,
  periodEndsAt)`, which slid a year further at every early renewal. **An annual year prepaid before the notice is
  still bound at that year's start** (ruling; owed to the owner in the close-out). **Superseded by D-160 (owner
  answer O3, 2026-12-16): a subscription runs on the old terms to the end of what was paid, and the new terms apply
  to the next paid period, for both intervals. The rule and ruling 9 in this bullet no longer apply.**
- **`mustAccept`** = published, material, not accepted, no scheduled cancel, not CANCELLED, and now at or after the
  company's date. READ_ONLY companies are still asked (they can accept while read-only).
- **The `terms-notice` job** (`apps/api/src/jobs/terms-notice.ts`) reserves one `billing_notices` row per company and
  version (kind `TERMS_CHANGE`, exempt from the daily cap) from `termsNoticeFrom`, emails every active manager in their
  language, and retries its own unsent row after an hour. It skips companies that already accepted the version and
  CANCELLED ones; a company with a scheduled cancel gets a non-blocking sentence. It is on the cron now
  (`docker/ops/backup.sh` `run_jobs`: billing-sweep, terms-notice, paystack-reconcile, ledger-reconcile), sending
  nothing while dormant. A duplicate email under two overlapping runs is accepted, as for the sweep (D-125).
- Tests: `test/legal.e2e-spec.ts`, `test/terms-notice.e2e-spec.ts`, `packages/shared/src/legal.test.ts`.

**Consequences.** Publishing a version means: set `LEGAL_VERSIONS`, add the `/legal` routes in the same change
(D-134), and let the cron's `terms-notice` send the notice.

## D-150 — No add-on or upgrade quote while a paid early renewal has not started (M17)

**Date:** 2026-12-16
**Status:** Decided (ruling M17-j, which also keeps reactivation as built; Task 5 review ruling). Built in `14d9f27`
and `25a7824`.

**Context.** After an early renewal the subscription row already names the coming period, and the running period's
plan is not stored, so a quote in the old period was prorated against the new plan and the wrong remaining time
(audit 11d).

**Decision.**
- While a paid early renewal has not started (`periodStartsAt > now` and `earlierPeriodStarts` not empty), upgrade,
  extra-seat and extra-project quotes and purchases are refused `BILLING_ACTION_UNAVAILABLE { reason:
  'RENEWAL_PENDING' }` (`billing.service.ts` `refuseAddOnWhileRenewalPending`). They price again once the new period
  starts. A schedule (`CANCEL_SCHEDULED`) is checked first.
- **A trial paid before it ends is a conversion, not a pending renewal** (ruling): its upgrades price as before.
- A legacy ACTIVE row with no `periodStartsAt` that renews early is not covered (no paying tenants in production).
- **Reactivation** stays as built: any MANAGEMENT user pays from READ_ONLY or CANCELLED at the prices in effect when the
  new period starts (D-050, D-117); written for customers in `billing:cancel.warning` and in
  `docs/runbooks/tenant-deletion.md`.
- Tests: `test/billing.e2e-spec.ts` "M17-j: …" (four cases).

**Consequences.** A customer who wants seats right after an early renewal waits for the new period.

## D-149 — A read-only company takes one export without cancelling (M17)

**Date:** 2026-12-16
**Status:** Decided (D-146 item 3; ruling M17-f). Built in `5a281be`. **Amends D-051** (the export request "CANCELLED
only") **and D-053** (the platform export and its reset, "refuse unless CANCELLED").

**Decision.**
- `exportAllowed(status)` (`apps/api/src/billing/export-eligibility.ts`): READ_ONLY or CANCELLED, shared by
  `POST /billing/export-request`, the platform serve and the platform reset.
- One export per lapse, a lapsed never-paid trial included. A payment from READ_ONLY or CANCELLED resets the flags; a
  READ_ONLY company that exported and then cancels has used it (the platform reset covers a lost download).
- The retention clock does not move (`retentionVerdict` reads dates only).
- Tests: `test/billing.e2e-spec.ts` "M17-f: one export for a READ_ONLY company, without cancelling";
  `test/platform-export.e2e-spec.ts` "M17-f: a READ_ONLY company, without cancelling".

**Consequences.** A platform serve racing a renewal can leave an ACTIVE company with `exportUsed` set (a deferred
minor, the pattern is older).

**Amended (M18 Task 12, D-175):** that race is closed. Since the M17 final review (M4) `exportCompany` refuses
without `exportRequestedAt` (`EXPORT_NOT_REQUESTED`) and sets `exportUsed` by compare-and-set on "not used and still
requested", and a renewal clears the request, so a serve racing a renewal loses (`platform/platform.service.ts`).
`export-eligibility.ts` no longer exists: `exportAllowed` is in `packages/shared/src/subscription.ts` (D-166).

## D-148 — Cancelling runs to the end of the paid period, with undo; the refund rule at checkout; the VAT line (M17)

**Date:** 2026-12-16
**Status:** Decided (owner rulings O1 and O3, 2026-12-16; rulings M17-d, M17-e, M17-q; Task 2 controller rulings).
Built in `78fef51` (`cancelsAt`), `12b7f3c`, `abc1f01`, `c2b94df`, `5175288` (Task 2) and `f622b2f` (Task 3).
**Amends D-051** (Ruling M6-e: cancellation immediate, the rest of a paid period forfeited) **and D-145** ("No VAT
wording anywhere yet", M16-q). Neither entry is edited. **The refund rule below ("Unused time is not refunded",
"Payments are not refunded for unused time") is amended by D-159 (M17b): refunds are for disputes, and an annual
objector gets the unused whole months back.**

**Context.** The legal answers (D-147) give access to the end of the paid period; the product cancelled at once. D-147
also decided the VAT position and that the refund rule is shown before payment.

**Decision.**
- **Cancel (O1, M17-d).** On an ACTIVE company with paid time left, `POST /billing/cancel` sets `cancelsAt =
  periodEndsAt` and `cancelledAt = now`, keeps it ACTIVE with full access, and voids open invoices.
  `resolveSubscription` answers CANCELLED (no grace) once `now >= cancelsAt`
  (`packages/shared/src/subscription.ts`). TRIALING, GRACE and READ_ONLY cancel at once, as before, and keep the old
  warning text (`billing:cancel.warningNow`). `cancelsAt` is the only scheduled-state column.
- **Undo (M17-e).** `POST /billing/cancel/undo` (MANAGEMENT) clears `cancelsAt` and `cancelledAt` while `now <
  cancelsAt`, audited `SUBSCRIPTION_CANCEL_UNDONE`; without a schedule, `CANCEL_NOT_SCHEDULED`. After `cancelsAt`
  the company is CANCELLED and the read-only gate answers 403 `SUBSCRIPTION_READ_ONLY` first (ruling: the truthful
  answer).
- **While scheduled (M17-q).** Upgrade and add-on quotes are refused `CANCEL_SCHEDULED` (undo first); a renewal
  checkout is allowed and clears `cancelsAt` (unconditionally, so a lapsed schedule cannot re-cancel a paid company);
  no renewal reminder is sent, including one reserved before the cancel; after `cancelsAt` the company gets the
  CANCELLED treatment, never grace or read-only emails. Price-change notices still go to a scheduled company (a
  deferred minor).
- **The copy.** "Your plan ends on <date>. You keep full access until then; after that the app becomes read-only.
  Unused time is not refunded. You can pay again at any time to reactivate." A scheduled company sees "Cancels on
  <date>; full access until then" with Undo; the platform console shows "Cancels on", and "Cancelled" only once the
  status is CANCELLED (ruling).
- **The transition table (11h)** is `packages/shared/src/subscription-transitions.test.ts`: every from-state × event
  (time, cancel, undo, pay renewal) through the shared `planCancel`, `canUndoCancel` and `resolveSubscription` the
  service runs.
- **The refund rule at checkout (O1).** "Payments are not refunded for unused time. The setup fee is not refundable
  once setup is done." in the pending-quote card and in the pay panel above Pay (`billing:refundRule`). No 14-day annual window.
- **The VAT line (O3).** "Prices exclude VAT. Raseed Stock is not registered for VAT." (and Arabic) under the landing
  pricing (also when the price list fails), on Billing, as a note on the invoice PDF, and in the receipt email. The
  full clause stays in the Terms draft.
- Tests: `test/billing.e2e-spec.ts` "O1/M17-d: …", "M17-e: …", "Review Focus 1: at cancelsAt the company is CANCELLED
  …", "M17-q: …"; `apps/web/src/routes/Billing.test.tsx` "cancellation at the end of the paid period (O1, M17-d,
  M17-e)", "O3, O1: the plan prices state the VAT position; the pay panel states the refund rule above Pay";
  `apps/web/src/routes/landing/LandingPricing.test.tsx` "O3: …"; `src/reports/pdf/invoice.view.test.ts` "O3: the VAT
  position is printed as a note, in both languages"; `src/email/templates.test.ts` (the receipt's VAT sentence).

**Consequences.**
- A future "pause" must not reuse `cancelsAt`.
- The retention clock already reads `max(cancelledAt, periodEndsAt)`, which equals `cancelsAt` for a scheduled cancel
  (`scripts/tenant-delete.ts` `retentionVerdict`, pinned in `scripts/tenant-delete.test.ts`).
- An M16 container during a rolling deploy treats a scheduled company as ACTIVE until its period end: harmless for
  minutes.

## D-147 — The owner's legal position, from the answers to the counsel brief (M16)

**Date:** 2026-12-15
**Status:** Decided by the owner (adopted 2026-12-15). Not a lawyer's opinion: no lawyer is retained. The answers are
in `docs/legal/legal-answers-2026-12-15.md`; points they flag stay **[counsel]** in the drafts.

**Context.** `docs/legal/counsel-brief.md` asked 16 questions. The owner supplied answers and adopted them.

**Decision.**
- **Provider.** The owner contracts personally, trading as Raseed Stock, until a private limited company is
  incorporated (planned before or soon after the first paying customer). The Terms carry an assignment clause so
  contracts move to the company on notice.
- **ODPC.** Not required to register today (below the reg 13 thresholds; subscriptions through Paystack are not
  "financial services"). Register voluntarily once the company exists.
- **Roles.** Processor for each customer's data, including the user account as it exists in that customer; controller
  for billing, support, and sign-in credentials and security data (password hashes, sessions, devices, sign-in
  abuse logs).
- **Transfers.** Every provider is a transfer out of Kenya (Railway counted as a US transfer). A short transfer impact
  assessment per provider, checked against the ODPC's Kenyan Standard Clauses; the customer DPA lists subprocessors
  and countries and the customer authorises them.
- **Billing records are kept 7 years** after the reporting period, apart from app data. Company deletion goes ahead
  once the billing export is kept for 7 years (Ruling M16-r below); a customer's early deletion request never removes
  billing records.
- **User erasure is "de-identification"**, not anonymisation: the records stay personal data and the customer
  decides. The words change in the docs; the CLI name `privacy-anonymise-user` stays.
- **Rights requests and breaches.** Raseed forwards a data subject's request to the customer within 2 working days
  and does not answer it unless told to. Raseed tells a customer of a breach within 48 hours; the customer notifies
  the ODPC within 72. For Raseed's own controller data, Raseed meets the 7-day access, 14-day rectification and
  14-day erasure deadlines and notifies the ODPC itself.
- **Terms.** Refund, change-notice, governing-law, dispute, warranty, availability, liability, suspension and VAT
  wording as in the answers, entered in `docs/legal/drafts/terms.en.md` as drafts.
- **Ruling M16-r (controller).** The hold on production `tenant:delete --execute` (M16-c) is lifted on one condition:
  the billing export from step 3 of `docs/runbooks/tenant-deletion.md` is kept for 7 years, in two places, one
  offline. Why: the billing rows are the only records the answers require to stay, and the export already keeps
  them apart from app data. Cost if wrong: a deleted company's billing must be rebuilt from Paystack's records.

**Consequences (M17 and owner actions).**
- Owner: incorporate; then register with the ODPC; move `info@` and `security@` to a business mailbox with a DPA
  (Google Workspace); keep customer data out of the personal WhatsApp, or move to the WhatsApp Business Platform.
- M17 build: the VAT line ("exclusive of VAT; not registered") on pricing, Billing and the invoice PDF, which
  reverses D-145's "No VAT wording"; the refund rule shown at checkout; a terms-change flow (30 days' notice, admin
  click-through recording who accepted and in what capacity); de-identification also clears the person's free-text
  notes; transfer impact assessments in `docs/privacy/`.

## D-146 — The owner's answers to the M16 close-out questions (M16)

**Date:** 2026-12-15
**Status:** Decided by the owner ("agree to all", 2026-12-15), on the recommendations given with each question.

**Decision.**
1. A company that paid only the setup fee counts as paying: deleted 12 months after its paid period, not 6 after
   its trial.
2. A manager-requested data export goes to the account holder's verified signup email.
3. A read-only company may take one export without cancelling, and without restarting its 12-month clock (M17).
4. A company with one manager cannot correct that manager's own email in the app: accepted for now; a support CLI
   in M17.
5. A new user starts in the language of the manager who creates them (M17).
6. 99.5% monthly availability is an internal target (`docs/SLO.md`); it is not promised in the Terms. D-147's
   availability wording states it as a target with no credits.
7. A fallback, not a circuit breaker, when Paystack is down (D-145 item confirmed).
8. When a whole company is restored, payments made after the backup are taken from Paystack's records, never
   typed in by hand (`docs/runbooks/restore.md` C3).
9. During a restore, both the backup cron and the synthetic check are paused (`docs/runbooks/restore.md`).

**Consequences.** Items 3, 4 and 5 are M17 builds. D-145's circuit-breaker item is no longer pending.

## D-145 — Where M16 meets checklists 15 to 18 differently from their wording, on purpose (M16)

**Date:** 2026-12-15
**Status:** Decided (rulings M16-p and M16-q). The other items are the M16 audits' classifications (`audit-16.md`,
`audit-17.md`, `audit-18.md`), which Task 19 applied as its brief directs. No controller or owner ruling covers them;
the M16 close-out lists them for the owner to reverse. Written in Task 19, docs only.

**Context.** As in M15 (D-132), checklists 15 to 18 ask for some things Raseed does another way. Each item below keeps
the line's wording in its checklist, ticked "Amended" (or left open where the owner must still answer) with this entry
cited under it.

**Decision.**
- **No VAT wording anywhere yet (M16-q).** Neither the landing pricing, Billing nor the invoice PDF says whether prices
  include VAT. That waits for the owner's VAT and eTIMS answer (Q8); checklist 15's VAT-display line stays **[owner]**.
- **English governs the legal texts (M16-q).** The counsel drafts in `docs/legal/drafts/` state it as a draft position
  for counsel; the Arabic translation comes after the English text is approved (D-029).
- **Outbound timeouts, with retries only where a retry is safe (checklist 16).** Every outbound call has a timeout
  (Paystack and Resend 10 s, HIBP 3 s, the ops scripts' `curl --max-time`). A charge is never retried automatically,
  because the M-Pesa prompt may already be on the phone: the invoice is held 180 s (`PAYMENT_HOLD_MS`) and the user
  retries. Billing emails retry once on 429/5xx; auth emails are not retried (the user asks again). There is no SMS
  provider.
- **A fallback, not a circuit breaker, when Paystack is down (checklist 16; confirmed by the owner, D-146).** Entitlements come from the
  subscription's dates, so no request outside billing calls Paystack and site work goes on. Paystack retries its
  webhooks, the verify poll retries, the daily reconciliation (D-124) catches a paid-but-unapplied payment, and the
  platform admin can record a bank payment (`docs/runbooks/payment-outage.md`). At tens of tenants a breaker adds
  state for a 10 s wait per checkout.
- **"Job queue depth" does not apply, and a device's sync backlog is per device (checklist 16).** Scheduled work is a
  route the cron calls (D-122), so there is no queue. A device's outbox is in its own IndexedDB; the server sees only
  the commands it receives, which the `sync batch` log line counts (D-139). The backlog shows per user on `/sync`.
- **Request validation is proven statically, not with a 422 per route (checklist 18).**
  `apps/api/test/validation-coverage.e2e-spec.ts` proves every route argument has a zod pipe. The 401, wrong-role,
  wrong-tenant and wrong-project answers are generated per route (`test/role-matrix.e2e-spec.ts`,
  `test/tenancy-generated.e2e-spec.ts`).
- **Voids are not reversible (checklist 17).** The line "recover via ledger (voids are reversible)" contradicts D-020
  and D-120: an un-void is refused for every role, a superuser included. A mass void is recovered by re-entering the
  voided movements (`docs/runbooks/mass-void.md`, D-141); a bad import by its undo (D-121).
- **"Extraction tested on staging" means on a restored real offsite backup (checklist 17).** There is no staging
  environment (retired 2026-12-10). `scripts/offsite-drill.sh --keep` leaves the restored copy running for the
  extraction step at the next quarterly drill (D-141).
- **Kill the database in staging (checklist 16).** Proven in two halves: the readiness 503 in
  `apps/api/test/health.e2e-spec.ts`, and the alert path with a throwaway Better Stack monitor on 2026-12-11. The line
  stays open for the owner to accept the two halves or defer it until a staging environment exists.
- **Serial e2e, visual regression, the mobile project and k6:** D-142.

**Consequences.**
- Checklists 15 to 18 cite this entry under each line it covers.
- The owner may reverse any audit-recommendation item above. Each one is a contained build: a VAT line, an auth-email
  retry, a breaker, a 422 sweep, or a staging environment.

## D-144 — The `plans` price columns leave the model (expand half); two corrections to earlier wording (M16)

**Date:** 2026-12-15
**Status:** Decided (ruling M16-a). Built in Task 1 (migration `20261215180000_m16_carryover`). **Corrects D-132**
(the `reversedById` index) and the m14 migration's grant comment; neither earlier text is edited.

**Context.** D-117 moved prices to `plan_prices` and kept the eight `plans` price columns for the M13 container that
production still runs. Prisma selects every column of a model, so a container whose schema lists a column breaks when
the column is dropped.

**Decision.**
- **Expand now, contract later.** The migration makes the eight `plans` price columns nullable with no default, and
  `model Plan` no longer lists them. The seed and every reader use `plan_prices` only. The `DROP COLUMN` ships in a
  release after an M16+ container is live (M17).
- **Until then `prisma migrate diff` reports eight expected `DROP COLUMN`s on `plans`.** It is the contract half
  waiting for M17. Never run `migrate dev` to "fix" it (`docs/AGENT-HANDOVER.md` §4).
- **Correction to D-132 and `docs/M15-CLOSEOUT.md` ("M16").** They name an index on `movements.reversedById`. There is
  no such column: `reversedById` is on `import_jobs` (migration `20261215140100_m15_import_job_tags`). Task 1 indexed
  `import_jobs("companyId", "reversedById")` (`import_jobs_companyId_reversedById_idx`). The FK
  `import_jobs."createdById"` has no index either; it is deferred to M17 (see `docs/raseed-checklists/00-AUDIT.md`).
- **Correction to the m14 migration comment.** The comment in
  `apps/api/prisma/migrations/20261214100000_m14_last_sign_in/migration.sql` says `raseed_auth` has SELECT only on
  `users`. In fact `raseed_auth` has table-level SELECT and INSERT on `users`
  (`20261107054430_m0_rls`, `GRANT SELECT, INSERT, UPDATE`), and only UPDATE was revoked
  (`20261107170000_m0_auth_revoke_update`). That INSERT grant is what lets signup write the acceptance columns
  (D-134). Applied migrations are never edited, so the comment stays and this entry corrects it.

**Consequences.**
- The M17 release that drops the columns must follow the M16 release, never ship with it.
- A one-off script that reads `plans` prices by raw SQL gets NULL for rows the seed created after M16.

## D-143 — An old UNAPPLIED payment can be marked resolved; ledger suspects past the re-check cap are unconfirmed (M16)

**Date:** 2026-12-15
**Status:** Decided (M15 rulings 36 and FR-M4, carried to M16). Built in Task 2 (`7ac5d86`, `983a1ca`). **Amends
D-124** (an UNAPPLIED payment "until refunded or applied by hand"; the resolve action as an "M16 follow-up") **and
D-122** (suspect items past the cap "reported from the scan without a re-check").

**Context.** D-124 counts an UNAPPLIED payment only for its first 48 h, and nothing could mark one as handled. D-122
reported suspects past the 50-item re-check from the unlocked scan, so a passing write could raise a false finding.

**Decision.**
- **Resolve.** `POST /platform/payments/:id/resolve` (`PlatformController.resolvePayment`) takes a note of 1 to 500
  characters. It writes no tenant row: the marker is a `PAYMENT_UNAPPLIED_RESOLVED` row in `platform_audit_logs`
  (`{ paymentId, invoiceId, note }`). It is written under `pg_advisory_xact_lock(4047, hashtext(paymentId))`
  (`RESOLVE_LOCK_CLASS`), so of two resolves one gets 200 and the other 409 `PAYMENT_ALREADY_RESOLVED` (a new
  append-only error code).
- **Readers.** The console shows "Resolved <day>" and the note. The Paystack reconciliation skips a resolved payment
  for findings but keeps it among the unapplied ids, so a resolved payment that Paystack reversed still reads
  "refunded".
- **The marker commits on its own connection.** It is written through the platform role while the tenant
  transaction (reads only, plus the lock) is still open, so it commits before that transaction ends. If the tenant
  transaction then failed, the marker would stand for a payment nobody wrote to. That is harmless: the resolve
  changes no tenant row (`docs/THREAT-MODEL.md` §3).
- **Unconfirmed past the cap (FR-M4).** Suspect items past `RECHECK_ITEM_CAP` (50) are no longer findings. One line,
  `reconcile unconfirmed company=… items=N: suspect items past the re-check cap of 50; …`, counts them, and a later run
  re-checks them. The first 50 suspects are still re-checked under lock, so a wide real drift is still reported.

**Consequences.**
- The reconciliation heartbeat stays green for a payment the operator has handled.
- A drift across more than 50 items surfaces through its first 50; the rest wait for later runs.

## D-142 — Testing policy: coverage reported, not gated; what is deferred; e2e serial by design; a bug fix brings its failing test (M16)

**Date:** 2026-12-15
**Status:** Decided (rulings M16-o and M16-p). Built in Task 17 (`b0470cb`); the PR template is from Task 19.

**Context.** Checklist 18 asks for 90% coverage on domain modules, parallel isolated tests, visual regression, a
mobile browser run and a k6 or Artillery load tool. CI time on GitHub Actions is limited, and the UI still changes
weekly.

**Decision.**
- **Coverage is report-only (M16-o).**
  - `apps/api/jest.config.js` collects unit coverage over the domain paths, and `packages/shared/vitest.config.ts`
    uses `@vitest/coverage-v8`.
  - CI uploads the `coverage` artifact for 14 days. No threshold fails a build.
  - First measurement (Task 17): API unit 50.4% of statements, shared 99.7%. The API's database logic is proven by the
    e2e suite, which is not measured.
  - A gate, at the measured level or 90% whichever is lower, is an M17 choice. UI code is never gated.
- **Deferred to M17 (M16-p):** visual regression (`pnpm screens:capture` gives a manual before and after), a mobile
  Playwright project, and k6. The in-spec runner `apps/api/test/perf/load.e2e-spec.ts` stays the load tool, as for
  checklist 04.
- **e2e is isolated by reset and serial by design (M16-p).**
  - Every API e2e test starts from `resetDb` (TRUNCATE) on one database, with `maxWorkers: 1`.
  - Playwright runs one worker (D-008 rate limits).
  - Parallel runs need a database per worker, roles and grants per database, and the plan-row and `process.env`
    mutations moved out. That waits until the e2e job nears its timeout.
- **A bug fix names the test that fails without it.** `.github/pull_request_template.md` asks for the test and how it
  was seen failing, and `docs/AGENT-HANDOVER.md` §4 states the rule. The same template reminds a migration author of
  the `-- Rollback:` first line (D-141).
- **The Playwright HTML report is kept on every run.** It is uploaded `if: always()` for 14 days, so a green release
  run keeps one.

**Consequences.** Checklist 18's 90% line stays open, as do visual regression, the mobile project and k6, each
citing this entry. The parallel line is ticked "Amended".

## D-141 — Bad migrations are fixed forward; every new migration says how; recovery tools for one tenant (M16)

**Date:** 2026-12-15
**Status:** Decided (rulings M16-m and M16-n). Built in Tasks 12 to 14 (`65ae506`, `984e2c8`, `501b087`, `e3344ab`,
`030a82c`, `1f149be`, `f88ba1d`).

**Context.** Checklist 17 asks for a tested rollback or a forward-fix plan for every migration, a mass-void recovery
and a single-tenant merge. Prisma has no down migrations. `migrate deploy` applies a release's migrations one
transaction each, so a failed third migration leaves the first two applied under the old API.

**Decision.**
- **Forward-fix only.** A bad migration is fixed by a new migration or by restoring the pre-deploy dump
  (`docs/runbooks/rollback.md`). Every migration must run under the previous release's API (expand, then contract a
  release later, as D-144 does).
- **Every migration from `20261215180000` on starts with `-- Rollback: <text>`,** saying how it is undone or fixed
  forward. `scripts/check-migration-headers.mjs` (`CUTOFF`) enforces it in `pnpm lint` (`lint:migrations`); its test is
  `scripts/check-migration-headers.test.mjs`. Earlier migrations are exempt.
- **The CI "upgrade with data" job is deferred** (Actions minutes).
- **A mass void is recovered by re-entry, with no re-entry CLI** (`docs/runbooks/mass-void.md`). Voids are not
  reversible (D-020, D-120, D-145).
- **Single-tenant merge is a manual procedure (M16-n).** `docs/runbooks/restore.md` §C: a side database, a staging
  schema created by a superuser, one owner transaction with `app.current_company_id` set, an owner-approved plan,
  per-table conflict keys, and movements and edit requests interleaved. It was rehearsed on two scratch databases. A
  `diff-tenant.sh` tool is deferred.
- **`valuation:recompute`** (`apps/api/scripts/valuation-recompute.ts`) recomputes one company's item balances from
  the ledger through `ValuationService`. It is a dry run by default, takes one item transaction at a time with a 300 s
  timeout, and runs as the app role. Proof: `test/valuation-recompute-cli.e2e-spec.ts`. It is step 5 of
  `docs/runbooks/replay-failure.md` and the last step of a merge.
- **The offsite drill is a script.** `scripts/offsite-drill.sh` restores a decrypted dump into a throwaway
  `postgres:16`. It refuses a dump whose migrations differ from the checkout, or a data-empty dump. It diffs the schema
  against a `migrate deploy` reference with `scripts/lib/pg-compare.sh` `schema_snapshot`: column grants, policy
  bodies, triggers and functions. `--keep` leaves the copy up for the scratch-API sign-in and the extraction. Proof:
  `scripts/ops-job-test.sh` step 4b: a planted policy body, a revoked column grant and a missing migration are each
  refused. Fetching from R2 and decrypting
  stay manual.

**Consequences.**
- A data-dependent migration bug is found at release, not in CI.
- A merge is slow and supervised, and the owner approves each one in writing.

## D-140 — Every 6-hourly backup keeps its own object; an optional database-size heartbeat (M16)

**Date:** 2026-12-15
**Status:** Decided (ruling M16-l). Built in Task 11 (`cb3b96b`). **Supersedes** the object-name wording of D-082
("moves it to `daily/YYYY-MM-DD.dump.age`") and D-084 ("Each run overwrites that day's `daily/YYYY-MM-DD.dump.age`,
so R2 keeps the last run of each day for 35 days").

**Context.** The backup runs four times a day (D-084), but each run overwrote the day's object. Only the 18:30 UTC run
of a past day survived, so "the state before this morning's mistake" usually meant yesterday evening's dump. Nothing
alerted before the database volume filled.

**Decision.**
- **Hour-stamped keys.** `docker/ops/backup.sh` writes `daily/YYYY-MM-DDTHH.dump.age` (UTC). Every run survives, and
  a re-run in the same hour replaces its object. The `daily/` prefix, and so the 35-day lifecycle rule, is unchanged.
  `monthly/YYYY-MM.dump.age` is unchanged. Storage: about 140 objects of about 330 KB each.
- **Database size.** When both `DB_SIZE_ALERT_MB` and `DB_SIZE_HEARTBEAT_URL` are set on `backup`, `check_db_size`
  reads `pg_database_size` after the backup. Over the limit it pings that heartbeat's `/fail`; under it, a success
  ping. Either variable unset means no check. The backup's own heartbeat and exit status are never affected. Proof:
  `scripts/ops-job-test.sh` §3 (object names, same-hour replace, monthly) and §9 (size).

**Consequences.**
- `docs/runbooks/restore.md` B lists objects by hour.
- **[owner]** Create the `db-size` Better Stack heartbeat and set both variables (`docs/runbooks/release-qa.md`).

## D-139 — Metrics come from the logs; the SLOs and the monthly error-budget review (M16)

**Date:** 2026-12-15
**Status:** Decided (rulings M16-k and M16-q). The 99.5% availability target is **[owner] to confirm**. Built in
Task 10 (`801e5a6`); `docs/SLO.md` is from Task 19.

**Context.** Checklist 16 asks for per-endpoint rate, error rate and latency, business metrics, and SLOs with a
monthly error-budget review. There is no metrics service. The request log already carries route, method, status and
response time on every line.

**Decision.**
- **No `/metrics` endpoint and no paid service.** `scripts/perf/log-latency-report.mjs` reads exported Railway JSON
  logs (or standard input) and prints count, req/min, 4xx %, 5xx % and nearest-rank p50/p95/p99 per `METHOD route`.
  Its one option is `--min-count N`. Tests: `scripts/perf/log-latency-report.test.mjs` (`pnpm perf:logs:test`, in CI).
- **One `sync batch` info line per `POST /sync/commands` batch** (`SyncService.run`): applied, rejected and duplicate
  counts with the company and user ids, no payloads. Business-metric SQL and log greps:
  `docs/runbooks/business-metrics.md`.
- **SLOs** (`docs/SLO.md`):
  - availability 99.5% a month, from the Better Stack "API ready" monitor (**[owner] to confirm**, M16-q);
  - movement save p95 < 500 ms and item card p95 < 2 s, from the spec (`HANDOVER.md`);
  - a monthly error-budget review using the report above.

**Consequences.**
- The report covers only as far back as Railway's log retention (no drain yet, an owner choice).
- The budget line in checklist 16 is ticked after the first review, not before.

## D-138 — Graceful shutdown: one handler, the pools close after the HTTP server drains (M16)

**Date:** 2026-12-15
**Status:** Decided (ruling M16-j). Built in Task 9 (`c6ee697`, `9f0a327`). **Supersedes D-109's wording** "On
shutdown `AuthService.onModuleDestroy` waits for them, at most 3 s". The 3 s drain (`SHUTDOWN_DRAIN_MS`) is kept; it
now runs from `AuthService.drain`, called by `AppShutdown`.

**Context.** Nest 10 calls the destroy hooks before the HTTP server closes. The Prisma pools and Chromium therefore
closed while a request could still be in flight: a movement save mid-transaction, a PDF, or a job call. Sentry was
never flushed on SIGTERM.

**Decision.**
- **One provider sequences the close.** `AppShutdown` (`apps/api/src/app-shutdown.ts`, `onApplicationShutdown`, which
  runs after the HTTP server has drained) calls `auth.drain()` then `prisma.close()`, with the PDF pool closing in
  parallel.
- **Our own signal handler.** `main.ts` registers `process.on` for SIGTERM and SIGINT → `gracefulShutdown`, instead
  of `enableShutdownHooks`. It is `on`, not `once`: a repeated signal must reach the handler, which ignores it, not
  Node's default, which kills the process mid-drain. Nest's handler re-raises the signal straight after the hooks, so nothing could run after
  it. The handler:
  - arms an unref'd 25 s deadline (`SHUTDOWN_TIMEOUT_MS`), which exits 1;
  - runs `app.close()`;
  - flushes Sentry (`closeSentry`, `Sentry.close(2000)`);
  - exits 0.
  A second signal is ignored.
- **Railway's draining window is an owner setting.** Config-as-code is retired, so `apps/api/railway.json` is not
  changed. The owner sets `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30` on `api`. Task 9 read Railway's docs as giving a
  default of 0 s; without the variable the old container is killed without the drain, and this work is inert.
- **A job call cut by a deploy is safe.**
  - Each company runs in its own transaction (`JobsController`), so a cut company rolls back.
  - Billing notices are reserved under a unique key, so a rerun never sends one twice.
  - The cron calls again six hours later, and the reconcile heartbeat `/fail`s meanwhile (`docs/DEPLOY-RAILWAY.md`).
  - One loss is possible: a capped reminder (trial ending, renewal due, grace day or read-only; `CAPPED_KINDS` in
    `billing-notices.service.ts`) whose reservation committed, but whose send (after the commit) was cut, is not
    retried. Only price notices and receipts (`EXEMPT_KINDS`) are.
- **Proof.** `apps/api/test/shutdown.e2e-spec.ts` (shown RED under the old hook order) and
  `apps/api/src/app-shutdown.test.ts`.

**Consequences.**
- A request longer than the draining window can still be cut.
- A PDF render (20 s) plus the drain (3 s) plus the Sentry flush (2 s) can outlive the 25 s deadline; the process
  then exits 1, by design.

## D-137 — Personal data in logs and error reports: the remaining leftovers (M16)

**Date:** 2026-12-15
**Status:** Decided (ruling M16-i). Built in Task 7 (`e796c01`).

**Context.** The request log is a whitelist and Sentry is scrubbed (D-078, D-079). Audit-15 found three leftovers: a
failed email send logged the provider's raw message, which can quote the recipient; the request log keeps the raw
user-agent; and API Sentry kept the `user-agent` header.

**Decision.**
- **A failed email send logs the error class only.** This applies to `AuthService.deliver` and to the billing notice
  whose every recipient failed. Tests in `auth.service.test.ts`: "a provider error that quotes the recipient leaves no
  address in the log".
- **The request log keeps the raw user-agent.** It is useful for debugging, and `docs/privacy/data-inventory.md`
  states it.
- **API Sentry keeps only the `x-request-id` header** (`sentry-scrub.ts` `KEPT_HEADERS`; test "drops the body,
  cookies, query string and every header but x-request-id").

**Consequences.**
- API Sentry events carry less browser detail.
- A sample of production logs is still to be read for leakage (checklist 15, **[owner]**).

## D-136 — Erasing one user is anonymisation; a manager corrects another user's email or phone (M16)

**Date:** 2026-12-15
**Status:** Decided (owner ruling O4, 2026-12-15; ruling M16-h). Built in Tasks 4 and 5 (`1f700ae`, `c78aafa`,
`778d6b5`, `4ddbdb7`, `1df912c`).

**Context.** Movements, transfers, edit requests, imports, asset assignments, payments and sync commands refer to users
with NO ACTION keys, so a user row cannot be deleted without breaking the ledger. A wrong email or phone had no fix
except SQL.

**Decision.**
- **Requests come through the tenant's managers; Raseed assists** (`docs/runbooks/privacy-requests.md`).
- **`privacy:user-export <email|userId>`** streams an allowlisted JSON export to stdout. It writes nothing on the
  container's disk (M16-c).
- **`privacy:anonymise-user <userId> [--execute] [--company-deleted-next]`** is a dry run by default. With
  `--execute` it runs one owner transaction with `app.current_company_id` set:
  - the name becomes `Former user #n`;
  - email, phone and the last sign-in fields become NULL;
  - the user is deactivated, with a random password hash and the session version bumped;
  - `user_mfa` and the link tokens are deleted;
  - one `USER_ANONYMISED` audit row is written.
  It refuses the signup owner and a company's last active manager. Audit rows and movements keep the id and render as
  the placeholder.
- **MANAGEMENT corrects ANOTHER user's email or phone** (`PATCH /users/:id`, M16-h).
  - The change clears `emailVerifiedAt`, spends every open link, and sends a fresh verification link to the new
    address and a notice to the old one, both after the commit.
  - It is audited as `USER_UPDATED` with the field names only (`contactChanged`).
  - Collisions and throwaway domains are refused with the existing `EMAIL_TAKEN`, `PHONE_TAKEN` and
    `DISPOSABLE_EMAIL`.
  - `companies.signupEmailKey` is never updated (D-095).
- **Proof.** `apps/api/test/privacy-cli.e2e-spec.ts` and `apps/api/test/users.e2e-spec.ts` "contact correction (M16
  Task 5)". Controls: `docs/THREAT-MODEL.md` §11.

**Consequences.**
- Earlier audit rows keep the names and addresses they recorded. Rewriting them waits for counsel.
- The signup owner's normalised address stays in `companies.signupEmailKey` until the company is deleted.

## D-135 — The pilot workbook's people's names are pseudonymised in HEAD only (M16)

**Date:** 2026-12-15
**Status:** Decided (owner ruling O3, 2026-12-15). Built in Task 18 (`87abc33`). **Amended by D-163 (M18,
2026-12-17):** the repository had been public since 2026-11-19, not private; it was made private on 2026-12-17 and then public again for CI (see D-163), `docs/source/` is no
longer tracked, the tests use a synthetic fixture, and history was rewritten on 2026-12-17 (after M18 Task 0 merged)
to remove `docs/source/`.

**Context.** The committed pilot workbook `docs/source/_MASTER_CONSOLIDATED_SYSTEM_FINANCI.xlsx` held real first
names in the Supervisor column of `Consolidated_Transactions_Log`, and three e2e specs read it.

**Decision.**
- Fake names replace the real ones in the current file. Every other cell is unchanged, so the pilot tests and their
  counts hold.
- History is not rewritten: the repository is private.
- The customer's original is kept, git-ignored, in `out/pilot-original/` on the workstation that made the change. A
  real re-load uses it (`docs/DEPLOY-RAILWAY.md`, the pilot load section).
- `seed:demo` and `seed:large` (`apps/api/scripts/seed-guard.ts`) refuse any database that is not local
  (`raseed_test` or `raseed_dev` on localhost).

**Consequences.** The real names stay reachable in git history and in `out/pilot-original/`.

## D-134 — Terms and Privacy acceptance is recorded at signup, switched off until counsel publishes (M16)

**Date:** 2026-12-15
**Status:** Decided (owner ruling O2, 2026-12-15; ruling M16-g). Built in Task 6 (`ff37c9c`, `9496fb9`; migration
`20261215190000_m16_legal_acceptance`). **Amended by D-161 (M17c, 2026-12-17):** the `LEGAL_VERSIONS` constant is gone (a
version is published with `legal:publish`; no `terms_versions` row means dormant), acceptance is recorded in
`terms_acceptances` (SIGNUP, then CONTINUED_USE), and the `/legal` routes exist. The `users.terms*` columns are no
longer read.

**Context.** The checklist wants the accepted version and time recorded at signup. No counsel-reviewed text exists yet:
`docs/legal/drafts/` holds English drafts for counsel, not published.

**Decision.**
- `users.termsVersion`, `termsAcceptedAt` and `privacyVersion` (nullable, no backfill).
- `LEGAL_VERSIONS` (`packages/shared/src/legal.ts`) is `null`. While it is null, no checkbox is rendered and the API
  ignores the fields.
- When it is set:
  - signup needs `acceptTerms: true` and both versions equal to the current ones, otherwise 422 `TERMS_NOT_ACCEPTED`
    (a new append-only code);
  - the user row stores both versions with `termsAcceptedAt` equal to the company's `createdAt`;
  - a `TERMS_ACCEPTED` audit row is written.
- Users a manager creates are covered by the company's acceptance. There is no re-acceptance flow yet.
- `privacy:user-export` includes the three columns, and anonymisation keeps them.
- **Release gate:** the change that sets `LEGAL_VERSIONS` must also add the `/legal` routes serving those versions and
  the links to them, in the same change.
- **Proof:** `apps/api/test/auth.e2e-spec.ts` "Terms and Privacy acceptance (O2, Ruling M16-g)".

**Consequences.**
- Switching it on is a code change and a release.
- Companies that signed up before it is switched on have no record. A one-time prompt for their managers is future
  work.

## D-133 — Tenant data retention and deletion by an operator CLI (M16)

**Date:** 2026-12-15
**Status:** Decided (owner ruling O1, 2026-12-15; rulings M16-c, M16-d, M16-e, M16-f, M16-r). Built in Task 3
(`6246fc0`, `11d315e`, `919c6b7`). **No production `--execute` until counsel answers** on billing records.

**Context.** Tenant data was kept forever, and no path deleted a company. Every tenant table cascades from
`companies`, but every role, the owner included, is NOBYPASSRLS under FORCE RLS.

**Decision.**
- **Retention (O1).**
  - A cancelled company is deleted 12 months after the later of `cancelledAt` and the end of its paid period.
  - A formerly paying company that has been read-only for 90 days is treated as cancelled, then the 12 months apply.
  - A never-paid trial is deleted 6 months after the trial ends.
  - An export is offered first. A requested export that has not been served blocks the deletion.
- **"Read-only since" is derived, not stored (M16-f).** It is the trial end (never paid) or the period end plus grace
  (formerly paying), through `resolveSubscription`. `apps/api/scripts/tenant-delete.ts` `retentionVerdict` applies the
  rules and fails closed on a missing date.
- **Deletion is run by a platform CLI, never automatically** (`tenant:delete list | billing-export <id> | <id>
  [--execute]`).
- **Billing records are exported first (M16-c).**
  - `billing-export` streams the company's invoices and payments as JSON to stdout; nothing is written in the
    container.
  - `--execute` needs `--billing-saved` and the export check.
  - Whether Raseed must keep billing records in the database is a counsel question. If counsel says yes, the cascade
    is broken for those two tables.
- **One company, the owner role, no superuser (M16-e).** One owner transaction sets `app.current_company_id`, locks
  the company, re-checks, then runs `DELETE FROM companies`. The cascade reaches every `TENANT_MODELS` table under
  FORCE RLS. A `COMPANY_DELETED` platform audit row (ids, dates, counts, no names) is written in the same transaction.
  The operator keeps a register line outside the database, and every restore re-applies the register
  (`--reapply-register`, `docs/runbooks/restore.md`).
- **No signup-email tombstone (M16-d).** A deleted mailbox can start a new trial, at least 6 months later.
- **`platform_audit_logs` is kept forever (M16-r).** A purge would mean changing its append-only trigger.
- **Proof.** `apps/api/test/tenant-delete.e2e-spec.ts` seeds a row in every `TENANT_MODELS` table, runs the spawned
  CLI as `raseed_owner`, and checks that the other company and the global tables are unchanged. Controls:
  `docs/THREAT-MODEL.md` §10.

**Consequences.**
- Deleted data persists in encrypted backups for up to 400 days (the `monthly/` rule).
- Backup and log retention beyond that are still owner items (checklist 15).
- The CLI does not enforce the counsel hold; the runbook (`docs/runbooks/tenant-deletion.md`) and its help text state
  it.

## D-132 — Where M15 meets checklists 11 to 14 differently from their wording, on purpose (M15)

**Date:** 2026-12-15
**Status:** Decided (C6, C16, C19, C25, the audits' recommendations, a Task 5 controller ruling). Written in Task 17,
docs only. Extended by the M15 final fix wave with the final review's rulings (`Ruling: FR-` lines); the code those
rulings changed is recorded in the entries each bullet cites.

**Context.** Checklists 11 to 14 ask for some things Raseed does another way, or not yet. The audits (`audit-11.md` to
`audit-14.md`) recommended recording each one as a decision rather than building it. Without that record, the
checklist line looks unticked by mistake. Each item below keeps the line's wording in the checklist, with this entry
cited under it.

**Decision.**
- **Q6, the cost of a return from site, stays as built (C6, D-019).** A return takes the replayed cost of the issue
  it names; with no issue named, the current average; onto an empty balance, zero. It stays an owner and client
  confirmation item. Changing it later is a replay rule, so a different answer needs no data migration.
- **Trial and grace end at the exact millisecond, not at midnight Nairobi (C16, D-048).** Checklist 13 says a trial
  "ends at midnight Nairobi time". D-048 counts `TRIAL_DAYS × DAY_MS` from signup instead, and grace the same way.
  The tests already pin the boundary at ±1 ms on the fake clock. Billing emails use company-zone days only for the
  once-a-day cap and the grace key (D-125).
- **A manual payment's evidence is its reference and note (C19, D-053).** `POST /platform/companies/:id/payments`
  keeps `reference` (1 to 100 characters) and `note` (up to 500). No bank slip is uploaded; the slip stays outside
  the app. An upload would bring in checklist 10's upload rules for one document.
- **Import dates are day first, with a warning, and the user is not asked (C25, D-040).** `parseImportDate` reads
  day first and refuses anything ambiguous or invalid. A Date-typed cell whose day is 12 or less gets
  `DATE_MAY_BE_SWAPPED`, a warning that shows both readings. No upload asks for the file's date order.
- **Transactions run at READ COMMITTED with explicit row locks in a fixed order.** No route sets an
  `isolationLevel`. Correctness comes from `ValuationService.lockLedgers` (items sorted by id), the transfer and edit
  request row locks, the import job and advisory locks, and `EntitlementsService.lockCompany` (D-114). SERIALIZABLE is
  not used, so there are no serialization failures to retry. A deadlock (`40P01`) is retried once only on the payment
  webhook (D-052). Anywhere else it is a 500 and the client's retry repeats the request. A one-retry on keyed routes
  is deferred to the M15 close-out's list.
- **The payment webhook is processed inline, not in a job queue (D-052).** `PaymentWebhookService.handle` applies the
  payment in the request. Paystack retries for 72 hours, and the event-id idempotency (D-052 A1) makes each retry
  safe, so a queue adds nothing at this scale. The daily Paystack reconciliation (D-124) catches a payment whose
  webhook never applied.
- **Subscription status is resolved lazily, and the billing sweep calls the resolver (D-048, D-125).**
  `SubscriptionService.current()` still decides the status at the next request, by the server clock, with a
  compare-and-set write. No job exists only for transitions. Since M15 the `billing-sweep` job calls `current()` for
  every company on each cron run (every 6 hours), so a company nobody opens is also written through and gets its
  emails.
- **Header matching is the template version check.** The reader matches columns by label or key (`matchHeader`,
  D-040). A file whose required columns changed is `IMPORT_TEMPLATE_MISMATCH { missing }`; one with only added
  columns still reads. No version number is written into the template. A version (and `TEMPLATE_OUTDATED`) is
  deferred, to be added when a column keeps its name but changes its meaning.
- **Imports are parsed in the request, with no progress bar (D-039, D-043).** A 2,100-row upload takes about 0.8 s
  and its commit about 5 s, inside the 60 s and 120 s transaction budgets. A background parse is revisited with the
  export job queue below.
- **Exports stay synchronous (D-111, C26).** Every export is rendered in the request, under the 5,000-row cap, the
  20 s render budget, one PDF slot per company and the `export` throttle bucket. `transfers()` and `returns()` count
  before reading (D-130). Async exports with a notification are revisited before a tenant passes about 3,000 items.
  Because no export is a link, "signed, short-lived download links" does not apply: each file is an authenticated GET
  with `Cache-Control: no-store` (D-031, D-033).
- **An imported category renamed by hand is not protected by an undo (Task 5 ruling).** An undo refuses an
  item, asset or plan line edited since the commit (`ITEM_EDITED`, `ASSET_EDITED`, `PLAN_LINE_EDITED`, D-121), but
  there is no `CATEGORY_EDITED`. A category the import created that no item uses any more is deleted, even if it was
  renamed. An empty category holds no work beyond its name.

**Final review rulings (M15 fix wave).** Each is marked **owner item**, **M16**, or **fixed** (with where).
- **Quote and notice windows are counted in 24-hour days from the moment, not in company calendar days (owner
  item).** `honourUntil` is 7×24 h after the quote (`QUOTE_HONOUR_MS`, D-117), and a price rise starts for a noticed
  company no earlier than 30×24 h after its notice was sent (`PRICE_NOTICE_MS`). A quote made at 15:00 Nairobi lapses
  at 15:00 a week later, not at that day's midnight; a notice sent at 06:00 UTC on 1 March holds the rise off until
  06:00 UTC on 31 March (09:00 in Nairobi), not at midnight.
  The owner is to confirm. Moving either to company midnight is a pricing change, not a migration.
- **Migrations run in a UTC session (fixed, D-119).** The probe on a scratch database whose default zone was
  Pacific/Kiritimati showed Prisma Migrate applying `options=-c TimeZone=UTC` from the URL (and ignoring `PGTZ`).
  `db:release` now runs `migrate-release.js`, which pins the option on `MIGRATION_DATABASE_URL` before
  `prisma migrate deploy`. Checking production's `SHOW TimeZone` through psql stays an owner check, no longer a
  blocking release step.
- **The fourth append-only trigger rule is deferred (M16).** A rule that `pricePending` may go true→false only with a
  `unitPrice` needs a migration. `MovementsService.setPrice`, the only writer, always writes both together, so the gap
  is defence in depth. Bundle it with the next migration.
- **A PDF whose render fails after the commit keeps its audit row (decided, D-130).** A row with no file is
  preferred to a file with no row; the export count may over-count by the failed renders.
- **An index on `movements.reversedById` is deferred (M16).** It needs a migration (final review, Task 4 minor).
- **The heartbeat tail past 50 items is deferred (M16, FR-M4).**
- **Fixed in the wave:** the price-notice cohort (FR-I1, D-117); no email provider leaves exempt notices unstamped
  (FR-I2, D-125); one retry of a refused send (FR-M3, D-125); an edit of a plan line an undo deleted is 404 (FR-M2);
  the backup job order and the hour read before the dump (FR-M6, D-122); the web reads error bodies leniently (FR-M5,
  D-127).

**Consequences.**
- Checklists 11 to 14 tick these lines "amended" or leave them open, citing this entry. The owner can reverse any of
  them, and each would be a task, not a data migration. A midnight-Nairobi trial end, for example, would change how
  `trialEndsAt` is computed for new signups only.
- Owner items stay open: Q6 (C6), whether a bank slip should be kept in the app (C19), the 24-hour-day windows, and
  production's `SHOW TimeZone`.
- Deferred to later work (the M15 close-out lists them): the `40P01` retry on keyed routes, a template version, a
  background parse and async exports; for M16, the fourth trigger rule, the `reversedById` index and the heartbeat
  tail.

---

## D-131 — The item card as a workbook, the invoice as a PDF, and `docs/reports.md` (M15)

**Date:** 2026-12-15
**Status:** Decided (C20 document, C28, P-b). Built on `m15-checklists-11-14` (Task 16). Audit-14 "Every report
exportable", T-14e, T-14h; audit-13 task 5.

**Context.** Every report exported to PDF and Excel, but the item card only to PDF. A company could not download an
invoice: the Billing page listed them, and the C20 receipt email (D-125) pointed there. No document said what each
report computes, and nothing checked that the reports agree with the item card.

**Decision.**
- **Item card workbook (C28).** `GET /items/:itemId/card.xlsx`, with the same decorators as `card.pdf`
  (`@AnyTenantRole()`, `@SubscriptionExport()`, the `export` throttle bucket). It renders the same
  `ItemCardService.printable` through `renderExcel`, which now takes a `PrintableReport`. So the workbook has the
  card's scope, 403s, row cap and figures. The closing balance row carries `totalLabel` ("Closing balance"), and the
  item line (`subtitle`: code, name, unit) goes below the data, so row 1 stays the column labels. Filename by
  `exportFileName`, `.xlsx`; one `ITEM_CARD_EXPORTED` row with `format: 'xlsx'` (O7, D-130). The web's item card
  has an Excel button beside the PDF one.
- **Invoice PDF (C20, P-b).** `GET /billing/invoices/:id.pdf`, declared before `invoices/:id`: MANAGEMENT only (the
  class's `@Roles`), `export` throttle bucket. It is not `@SubscriptionExport()`: a READ_ONLY or CANCELLED company
  downloads its invoices, because it needs them to pay and to account for what it paid (P-b). `@AllowWhenReadOnly()`
  records the choice; on a GET without `@SubscriptionExport()` the route classifies as `read`. The read-only
  inventory test lists it as the one file route that is not `export`. `invoiceReport(invoice, company, payment,
  locale)` (`reports/pdf/invoice.view.ts`) prints one "detail, value" row per fact:
  - the number (`formatInvoiceNumber`), what it is for, and the day it was issued;
  - the period. For a PAID SUBSCRIPTION it is the period the payment applied, from the `SUBSCRIPTION_RENEWED` row
    whose `after.invoiceId` is this invoice; payment recomputes the start (D-050), so the quote can be wrong.
    Otherwise it is the period `effect` quoted, labelled "(quoted)". An upgrade or an add-on quotes only an end
    ("until ..."). A kind with no period, or a malformed `effect`, prints none and never fails;
  - the amount in the web's `billing:kes` wording: `KES 10,000` in English, `10,000 شلن كيني` in Arabic (the figure
    isolated left to right; final-review T16 minor, wording pending the native-speaker review). The header's currency
    line says KES, whatever currency the company keeps its stock in (`PrintableReport.currency`);
  - the status, and for a paid invoice the payment's method, provider reference and day. The payment is the one the
    `INVOICE_PAID` row names, since an invoice can also carry short, unapplied payments.

  The company's name and "Generated by" are the template's header (`PdfRenderer.prepare`, the per-company PDF slot).
  In Arabic, a day inside the period sentence is isolated left to right (U+2066 ... U+2069). Another company's id is
  `404 NOT_FOUND`, the same answer as a random uuid. Each download writes one `INVOICE_DOWNLOADED` row (entity
  `Invoice`, `after { invoiceId, number }`), registered like Task 15's actions: in `report-labels.ts` (en and ar),
  both `settings.json` files and the audit screen's filter. A READ_ONLY company's download is audited too.
  Filename `invoice-INV-000123_<company-day>.pdf`. The Billing page has a PDF button on every invoice row, the rows
  "Load more" brings in included, and the button is not gated on writing.
- **`docs/reports.md` (C28, T-14h).** One section per `ReportId` covering inputs, filters, roles (from
  `REPORT_ROLES`), formula, sort, totals, the provisional rule, the cap and the decisions. `reports-doc.test.ts`
  fails when a `ReportId` has no heading, a section's roles differ from `REPORT_ROLES`, or a field is missing.
- **Reports agree with the item card (T-14e).** `reports.e2e-spec.ts` checks that stock on hand, valuation, movers and
  consumption equal `GET /items/:id/card` for the same scope. It covers two items in two projects and the
  consolidated view, with a received transfer, a voided issue and a return from site. This is the audit's spot check.

**Consequences.**
- An invoice PDF's audit row commits before Chromium renders, as for report PDFs (D-130). A failed render leaves an
  `INVOICE_DOWNLOADED` row for a file that was never delivered.
- The en and ar invoice samples (`pnpm --filter @raseed/api reports:samples`, `out/reports-samples/{ar,en}/invoice.pdf`)
  still need a native Arabic speaker's read before release. The close-out lists them.
- Not built: an invoice for VAT or eTIMS (Q8). The document is not a tax invoice and says nothing about tax.

## D-130 — Export trail, "Generated by" on PDFs, project filenames, and the row cap before reading (M15)

**Date:** 2026-12-14
**Status:** Decided (O7, C26, C27). Built on `m15-checklists-11-14` (Task 15). Audit-14 headlines 3 to 5, T-14d.

**Context.** No tenant download was audited: a report PDF or workbook, the item card or an import issue report could
take company data out of the system without a trace (only the platform's cancellation export was, `EXPORT_FULFILLED`).
A printed PDF did not say who printed it. Filenames carried neither project nor company
(`stock-on-hand-2026-12-07.xlsx`). `transfers()` and `returns()` read every row of the period before the 5,000-row
cap (D-030) refused it, so a long period on a large tenant loaded everything only to answer REPORT_TOO_LARGE.

**Decision.**
- **Export trail (O7).** Three tenant audit actions, written with `AuditService.record` inside the request
  transaction, after the data is read (so a 403, a 404 or REPORT_TOO_LARGE writes nothing) and before the render:
  - `REPORT_EXPORTED`, entity `Report`, entityId the report id, `after { reportId, format: 'pdf'|'xlsx', filters:
    { from, to, projectId }, rows }`. The filters are the resolved ones the report ran with (`ReportResult.filters`,
    so a company-wide report records `projectId: null` whatever was asked), `rows` the result's row count
    (`ReportsController`).
  - `ITEM_CARD_EXPORTED`, entity `Item`, `after { itemId, format, filters: { from, to, projectId } }`
    (`ItemCardController`). Task 16's `card.xlsx` reuses it with `format: 'xlsx'`.
  - `IMPORT_ISSUES_EXPORTED`, entity `ImportJob`, `after { jobId, kind }`, written in `ImportsService.issueReport`
    once the job is found and before the workbook is written. The blank import template holds no company data and is
    not audited.

  The labels are in `report-labels.ts` and the web's `settings.json` (en and ar, kept equal by
  `report-labels.test.ts`), and the three actions are in the audit screen's action filter. The JSON report and card
  routes are reads and stay unaudited. Volume is bounded by the `export` throttle bucket.
- **"Generated by" (O7).** The PDF header's generation stamp now reads "Generated by <name>, <date>" (Arabic
  "أنشئ بواسطة <name>، <date>"), with the date in the company zone. It replaces the old "Generated: <date>" part, so
  the date prints once. `PdfRenderer.prepare` reads the caller's `users.name` (`requireUserId()`) with the company,
  inside the request transaction. The name is escaped and isolated in `<bdi>` like any user text. Excel workbooks are
  unchanged.
- **Filenames (C27).** `exportFileName(base, projectName, projectId, day, ext)` in `pdf.renderer.ts` gives
  `<base>_<project>_<day>.<ext>`, or `<base>_<day>.<ext>` when the export has no project (consolidated or
  company-wide). The project part is `asciiPart` of the name. A name with no ASCII letter or digit (an Arabic name)
  falls back to the first 8 characters of the project id. Report and item-card PDFs and workbooks use it:
  `stock-on-hand_Site-A_2026-12-07.xlsx`, `item-card-CEM-01_Site-A_2026-12-07.pdf`. The separator between parts
  becomes `_` everywhere, so the old `<report>-<day>` names change. The web saves under the server's filename. The
  header stays ASCII-only (D-033); no `filename*` is added. The import issue report keeps
  `import-issues-<kind>-<day>.xlsx`.
- **Row cap before reading (C26).** `transfers()` counts the transfers and their lines with the report's own filter
  (its rows are each line plus one subtotal per transfer). `returns()` counts its movements. Each refuses
  REPORT_TOO_LARGE `{ count, limit }` before `findMany` runs, with the same count the built report would have had,
  as the audit log already did. The 5,000-row synchronous cap itself stays for v1 (D-030, D-111). Async exports are
  revisited before a tenant passes about 3,000 items.

**Consequences.**
- A PDF's audit row commits before Chromium renders (D-033 renders after the commit). A render that then fails with
  503 EXPORT_FAILED leaves a REPORT_EXPORTED or ITEM_CARD_EXPORTED row for a file the user never received. The row
  records that the data was requested and read, not that a file was delivered. A workbook renders inside the
  transaction, so a failed workbook rolls its row back.
- Every export now writes one row, so the audit log, and the AUDIT_LOG report counted against its cap, grow with
  downloads.
- **Residual (checklist 10, formula injection):** exported string cells are written as strings and read back
  unchanged (M14-l). A cell whose text starts with `=`, `+`, `-` or `@` becomes a formula if a user edits it in Excel
  and presses Enter. This is accepted: no `'` prefix is added, so a round trip through the import keeps the value
  exact. The import refuses formulas (`FORMULA_NOT_ALLOWED`, D-040).

## D-129 — Shared response schemas, and opt-in keyset pages for companies, assets and invoices (M15)

**Date:** 2026-12-14
**Status:** Decided (C8 responses, C12, A2). Built on `m15-checklists-11-14` (Task 13). Audit-12 T-12f, T-12h.

**Context.** C8 rules out OpenAPI and a `/v1`, so the only contract between the API and its clients was the request
schemas in `@raseed/shared`; every response type was written out by hand in the web's `queries.ts`, and nothing
noticed when the two drifted. Three lists had no paging at all and grow without bound: `GET /platform/companies`
(every tenant), `GET /assets` and `GET /billing/invoices`. Old web builds and the offline cache read those answers as
they are today, so paging could not change them (A2).

**Decision.**
- **Strict response schemas** in `packages/shared/src/schemas/responses.ts`: `itemSchema`, `itemDetailSchema`,
  `itemPageSchema`, `itemCardResponseSchema` (with `cardRowSchema` and `stockBalanceSchema`), `projectSchema` and
  `projectListSchema`, `userSchema`, `userListSchema`, `createdUserSchema`, `userChangeSchema`, `transferViewSchema`,
  `assetSchema`, and the page schemas below. `version` (D-128) is required where the endpoint returns it. The
  MANAGEMENT-only user keys (D-109, D-110) are optional, because they are absent for other readers. A movement `type`
  is a plain string, so a newer API's type does not fail an older client's parse. Each schema `.parse`s its endpoint's
  body in the existing e2e (catalog, item-card, projects, users, transfers), under each role whose body differs.
- **The web's response types are `z.infer` of them** (`Item`, `Project`, `User`, `CardRow`, `ItemCard`,
  `TransferView`, `Asset`, `ItemDetail` and the rest; `GET /stock/balance` has its own `stockBalanceLookupSchema`, the
  card balance plus `inTransitQty`), and the create bodies are `SchemaInput<typeof create…Schema>`, a re-export
  of `z.input` so the web needs no zod dependency of its own. The offline cache's placeholder item and project carry
  `version: 0`: no entry screen saves them, and a save that sent it would be refused STALE_WRITE, never applied.
- **Opt-in paging** (`pageQuerySchema`): `limit` 1 to 100 and an opaque `cursor`, both optional with no default.
  When either is sent, the answer is `{ <list key>, nextCursor }` (default size 50 when only `cursor` is sent, and
  `nextCursor` null on the last page). When neither is sent, the answer is today's, byte for byte: the same body, no
  `nextCursor` key, the same order. Each list pages in its unpaged order. `limit` 101, 0 or not a number is 422
  VALIDATION_FAILED from the pipe. A malformed or forged cursor is 422 VALIDATION_FAILED on `cursor` from the decoder,
  never a 500, and no new error code is added. The decoders bound what reaches the query (fix round 1): an `(at, id)`
  instant must be its own ISO form in years 2000 to 9999 (a year such as +275760 parses in JavaScript but not in
  Prisma or Postgres); an invoice number must be at most 2,147,483,647 (the INT4 column); an asset name must be at
  most 120 characters with no NUL or lone surrogate. The cursor itself may be up to 2,048 characters, room for a
  120-character Arabic name.
  The query is not strict: these routes ignored unknown keys before and still do.
  - **Companies:** `{ companies, nextCursor }` in today's order, `(createdAt DESC, id ASC)`, keyed on `(createdAt,
    id)`. Still cross-tenant call 4 of 24 (`PlatformDirectoryService.listCompanies` gains a `page` option; no new call
    site), and the open invoice totals are read for the page's companies only.
  - **Invoices:** `{ invoices, nextCursor }` in today's order, `number DESC`, keyed on the company-scoped unique
    `number` (index `(companyId, number)` already exists). Inside the request's tenant transaction, so RLS scopes it.
  - **Assets:** today's unpaged answer is a bare array with no key, so the paged answer names it: `{ assets,
    nextCursor }`. A page is in the unpaged order, `(name, id)` ascending, keyed on `(name, id)` as the item list is,
    so the screen stays A to Z (controller ruling, fix round 1: newest first was meant for platform companies only).
    The scope is the same as the unpaged list's (O4, D-107): a STOREKEEPER or ACCOUNTANT pages through their project's
    assets with the scoped figures. Inside RLS. `register()` (the ASSETS report) stays unpaged. The web reads a bare
    array (an API from before paging) as one last page.
- **The web lists send `limit=50`** and show "Load more" (en and ar): the platform Companies screen, Assets and the
  Billing invoices card.

**Consequences.**
- A key the API adds, drops or renames on these resources now fails an e2e parse rather than a screen.
- Billing's return-from-provider step looks for the returned invoice among the invoices loaded (now the 50 newest),
  then among the summary's open invoices, then reads it on its own (`GET /billing/invoices/:id`), so an older invoice
  still reopens the pay panel.
- No migration. `assets` has no index for its page order and `companies` none on `createdAt`, so a page sorts the
  company's assets (or every company) in memory. This is cheap at today's sizes; if either grows large, add
  `(companyId, name, id)` on assets and `(createdAt, id)` on companies. Invoices use the existing `(companyId, number)`.
- The web test stub (`stubApi`) now falls back to matching a path without its query, so a stub keyed `/assets`
  answers `/assets?limit=50`. `callsTo` still matches exactly; `callsToPath` ignores the query.

## D-128 — Stale saves: an edit version on five tables; users and assets stay last-write-wins (M15)

**Date:** 2026-12-14
**Status:** Decided (owner ruling O8; plan ruling P-f; addition A2). Built on `m15-checklists-11-14` (Task 12).
Audit-12 T-12d.

**Context.** Two people editing the same item, category, company settings, project settings or per-project item
minimum each saved over the other without knowing: the last save won and the first person's change vanished. The
audit proposed comparing `updatedAt`, but other writes move that stamp: an invoice takes its number from the company
row (`nextInvoiceNumber`), and an extra-seat purchase writes the project row. Either would have made an open settings
form refuse to save for a reason the user had nothing to do with. `project_item_settings` has no `updatedAt` at all.

**Decision.**
- **A dedicated `"version" integer NOT NULL DEFAULT 0`** on `items`, `categories`, `companies`, `projects` and
  `project_item_settings` (migration `20261215170000_m15_edit_versions`). The other four tables' table-level UPDATE
  grant covers it; `project_item_settings` gains `GRANT UPDATE ("version")` beside `("minQty")`. Overrides that already
  existed get version 1 (the column is added with default 1, then the default drops to 0), so a row that exists is
  always at least 1 and never looks like an absent one.
- **The covered saves** are PATCH `/catalog/items/:id`, PATCH `/catalog/categories/:id`, PATCH `/company`, PATCH
  `/projects/:id` and PUT `/items/:itemId/project-settings`. Each takes an optional `version` (`z.number().int().min(0)`,
  capped at the integer column's maximum so a huge number is a 422, not a database error). Their responses, and the
  reads they are loaded from (the item, the item list, the category list, GET `/company`, GET `/projects`, the
  per-project minimum list), carry `version`.
- **How a save is written.** `updateMany({ where: { id, version: <sent> }, data: { ...changes, version: { increment: 1
  } } })`: the database decides, under the row lock the UPDATE takes, whether the row still has the version the client
  loaded. A count of 0 is **409 `STALE_WRITE`** with `details: { current: <the row as the route answers it> }`, and
  nothing is written or audited. A save without `version` (a cached PWA, A2) is written as before and still bumps the
  version, so a newer client's copy goes stale; no `CLIENT_LEVEL` bump. `version` is a precondition, never a value:
  it is not written from the input, not audited, and not a field the STORES_MANAGER-only project check counts.
- **A save that changes nothing** writes nothing, as before (no bump; import undo reads `updatedAt <> createdAt` as
  "edited"), but from an outdated copy it is still refused, as the same save would be had it changed a field. PATCH
  `/company` always writes, so it always bumps.
- **Per-project minimums.** An absent override is version 0; the insert writes 1, an update bumps it, and a clear
  deletes the row (version 0 again). A save naming a version other than 0 for an absent override, or a clear naming
  an outdated one, is refused the same way. The insert is `INSERT ... ON CONFLICT DO NOTHING` (`createMany` with
  `skipDuplicates`): an insert racing another for the same override waits for it and then skips, and the skip is
  answered 409 `STALE_WRITE` with the row the other wrote, with or without a version. Catching the unique violation
  instead would leave the request's transaction aborted, so the 409's row could not be read.
- **Only these saves bump the version.** No trigger. Invoice numbering, the extra-seat payment effect and the platform
  admin's country edit write these rows without touching it, so none of them makes an open form stale. Import undo's
  "deactivate the imported items" does bump it: it changes the items as a save would, and an item form opened before
  the undo would otherwise save `active: true` over it.
- **The web** sends the loaded version from the item form, company settings, the project settings toggles and each row
  of the per-project minimum table. On `STALE_WRITE` it shows "Someone changed this since you opened it" with a Reload
  action that reads the row again (the minimum table reloads only that row and leaves other rows' typed input alone).
  Categories have no web edit today; the API covers them. None of these saves can be queued offline (the outbox holds
  movements and transfer receipts only), so a 409 is always an answer on an open form, never a sync issue.
- **Users and assets stay last-write-wins** (O8): no version, no stale check. Their edits are rare, made by MANAGEMENT
  or the stores manager alone, and a lost edit there is visible and cheap to redo; this is revisited if a client
  reports one.

**Consequences.**
- Deleting and re-creating a per-project minimum starts its version again at 0 then 1, so a copy loaded at version 1
  before a clear and a re-set saves over the re-set (an A-B-A the deleted row cannot remember). Accepted: keeping a
  cleared override as a row would change what import undo reads as the item being in use.
- A STALE_WRITE carries the whole current row; the web does not use it yet (Reload reads again), but a later client
  can show the other person's values without a round trip.

## D-127 — One error contract: a shared strict error schema with a request id, a written status rule, no existence oracle (M15)

**Date:** 2026-12-14
**Status:** Decided (controller rulings C8, C9, C10, C13). Built on `m15-checklists-11-14` (Task 11). Audit-12
T-12a, T-12b, T-12e.

**Context.** Error bodies were `{ code, details? }` by convention only: nothing checked the shape, a user reporting an
"Something went wrong" had nothing to quote, the HTTP status of each code was decided site by site and written down
nowhere, and the tenancy suite accepted "403 or 404" for another company's row, which would not notice a service that
answers 403 for a row that exists elsewhere and 404 for one that does not (an existence oracle).

**Decision.**
- **C8 — no OpenAPI and no `/v1` prefix** until an outside integration is committed (audit-12 owner item 2). What a
  spec would be built from is kept current instead: the route inventory, the shared request schemas, and now the shared
  error schema.
- **The error body is `apiErrorSchema`** (`packages/shared/src/errors.ts`): `{ code: <an ERROR_CODES value>, details?:
  record, requestId: string }`, strict. `AllExceptionsFilter` writes only that type. `details` stays free-form per code
  (VALIDATION_FAILED's `fields: [{ path, code }]`, CUSTOM_FIELD_INVALID's `fields: [{ key, reason }]`, unchanged).
- **C9 — `requestId`** is the id `RequestIdMiddleware`'s rule gave the request (an inbound `x-request-id` only when it
  is a well-formed UUID, else a fresh one), the same value as the `x-request-id` response header, and nothing else.
  The assignment moved to the first layer of `configureApp` (`assignRequestId`), so a body parser's refusal (a body
  that is not JSON, past its limit, aborted) carries an id too; the Nest middleware keeps any id already set. The web
  keeps it on `ApiError.requestId` (the body's, else the header's), shows the first 8 characters after INTERNAL's text
  ("Reference: 3f2a9c1e", the id isolated in Arabic), and reports an INTERNAL answer once, at `apiFetch`, with
  `reportError(err, { requestId })` (a gateway 502/503/504 is not reported: it is the same doubt as being offline).
  The sync engine keeps the id on its last error and on an entry it sets aside (`details.lastError.requestId`,
  optional: an issue stored before M15 has none), and the sync issues screen shows the same reference after
  INTERNAL's text. Additive: no `CLIENT_LEVEL` bump.
- **C10 — the status rule, written down, nothing re-mapped.** Validation is 422 (400 for a body that is not JSON,
  415 for one in a charset or content-encoding the parser cannot read). A business rule is 409 when it is a state or
  limit conflict, 403 when it is a permission-like rule (back-dating, the edit window, read-only), and 422 when the
  input is acceptable in shape but refused (imports, a declined payment). Existing codes keep the statuses they have,
  even where the rule would choose otherwise: the offline outbox's batch-halving and session rules key on statuses
  (D-046), and moving a code changes no screen.
  `ERROR_HTTP_STATUS: Record<ErrorCode, readonly number[]>` records each code's actual statuses (an empty list for
  a code that is never a response's top-level code: SYNC_UNKNOWN_TYPE, a per-command result; SYNC_STUCK, client-side;
  CONTACT_REQUIRED and EMAIL_REQUIRED, zod messages; TRANSFER_SAME_PROJECT, refused by the schema as
  VALIDATION_FAILED). `docs/ERROR-CODES.md` gains a generated Status column. A new code adds its line (the Record
  type refuses a missing one).
- **Found while building it:** body-parser answers an unreadable charset or `Content-Encoding` 415, which the filter
  renders VALIDATION_FAILED (its http-errors branch keeps the status). The e2e contract flagged it once probed; it is
  recorded as `VALIDATION_FAILED: [400, 415, 422]`, not re-mapped (`http-security.e2e-spec.ts` pins it).
- **C13 — no existence oracle.** For every tenant route whose path names a row, another company's id and a uuid
  nobody holds must get the same `(status, code, details)`.
- **The web reads error bodies leniently (FR-M5, final review).** `apps/web/src/api/client.ts` `apiFetch` does not
  parse with `apiErrorSchema`: it reads `code`, `details` and `requestId` when present and falls back otherwise, and
  `StaleWriteAlert` keys only on `code`. That is deliberate: an installed PWA can meet an older or newer API, and a
  strict parse would turn a harmless added field into an error. The strict schema binds the API (the filter and the
  e2e contract); in the web it holds only in the sense that nothing depends on a shape the schema forbids.

**Tests.**
- `apps/api/src/common/errors/error-http-status.test.ts` reads every DomainException throw site in `apps/api/src`
  (literal sites, the helpers, ternaries, subclasses, two listed wrappers) and fails on a pair missing from the map,
  or on a site it cannot read; and checks the filter's own status-to-code table.
- The e2e error contract: `createTestApp` installs a first layer (`test/helpers/error-contract.ts`) that checks
  every response with status 400 or more: written with `res.json`, `apiErrorSchema`-valid, `requestId` equal to the
  `x-request-id` header, and a status the map lists for its code. `test/setup-error-contract.ts`
  (`setupFilesAfterEnv`: `afterAll` does not exist in a `setupFiles` file) fails the file on any breach. So every e2e
  file is a contract test. Allowlisted: `/health/ready` (the readiness probe's own body).
- `test/tenancy-generated.e2e-spec.ts` "cross-tenant: B's id and a random uuid get the same (status, code, details)
  on every tenant :id route" (C13): the status and the whole body, the request id aside, compared deeply.
- `error-http-status.test.ts` also fails on any `new XException(` other than DomainException (and a listed
  DomainException subclass): a built-in carries no code and would render INTERNAL at a status off the map.
- `all-exceptions.filter.test.ts`, web `client.test.ts`, `auth/formErrors.test.tsx`, `offline/sync.test.ts` and
  `routes/SyncIssues.test.tsx`, `scripts/error-code-table.test.mjs`.

**Consequences.**
- A test comparing two error answers for sameness compares them without the request id (`withoutRequestId`), since
  that differs per request by design.
- M15 Task 12's `STALE_WRITE` (409) adds its `ERROR_HTTP_STATUS` line at the end of the map.
- A status the API answers that the map does not list fails the e2e file that caused it; the fix is a D-entry and a
  map line, never a silent re-map.

---

## D-126 — Transfer dispatch is idempotent: an optional clientCommandId through the sync command ledger (M15)

**Date:** 2026-12-14
**Status:** Decided (controller ruling C11; advisor addition A2; coordinator ruling: one migration). Built on
`m15-checklists-11-14` (Task 10). Audit-11 task 5; audit-12 T-12c.

**Context.** `POST /transfers` had no idempotency key: a dispatch whose answer was lost and was sent again made a
second transfer and a second set of TRANSFER_OUT rows. Receipt, and the six movement endpoints, already took a
`clientCommandId` through `SyncCommandLedger` (D-044).

**Decision.**
- `dispatchTransferSchema` gains an optional `clientCommandId` (uuid). `TransfersController.dispatch` mirrors
  `receive`: `ledger.online(clientCommandId, 'TRANSFER_DISPATCH', () => transfers.dispatch(input), (id) =>
  transfers.detail(id))`. A replay answers 200 with the transfer re-read (the shape of the first 201); the id used by
  another user or for another type (a RECEIPT) is 409 `SYNC_ID_CONFLICT`. Absent id: today's behaviour (A2, no
  `CLIENT_LEVEL` bump).
- The ledger's type widens to `LedgerCommandType = SyncCommandTypeValue | 'TRANSFER_DISPATCH'`. `SyncCommandType` and
  `syncCommandTypeSchema` are unchanged, so `SyncService.handlers` needs no handler and `POST /sync/commands` still
  refuses the type (REJECTED `SYNC_UNKNOWN_TYPE`). Dispatch is online-only; queueing it offline is a checklist 07 question.
- **One migration**, `20261215160000_m15_sync_type_dispatch`: the audit assumed `sync_commands.type` (VarChar(32)) needed
  none, but m5 added the CHECK `sync_commands_type_known`, which refused the new value. The migration drops and
  re-adds it under the same name with 'TRANSFER_DISPATCH' added; the m5 migration is not edited. A test proves the new
  value is accepted and an unknown one is still refused (23514, by constraint name).
- **Web.** `TransferNew` sends one uuid per submit and reuses it on a retry of the same form (as `MovementEntry`);
  any edit drops it, because an edited form is a different transfer.

**Consequences.** A dispatch can be retried safely. A cached PWA without the field keeps working. A rollback of the
migration (re-adding the older CHECK) fails while any `sync_commands` row of type TRANSFER_DISPATCH exists; delete
those rows first. A first attempt that fails (a 409, a rollback) leaves no ledger row, so a retry under the same id
applies fresh (`transfers.e2e-spec.ts`, final review T10).

---

## D-125 — Billing emails: a reserved sent-log, one capped reminder a company a day, price notices and receipts exempt (M15)

**Date:** 2026-12-14
**Status:** Decided (owner rulings O4, O6; controller ruling C20; advisor additions A1, A4; plan rulings P-a, P-c, P-g).
Built on `m15-checklists-11-14` (Task 9). Audit-13 task 4.

**Context.** Billing reminders were in-app only (the `SubscriptionBanner`, D-054): `email/templates.ts` had no billing
template and nothing sent one (audit-13 "Reminders ... in the user's language: PARTIAL"). The 30-day price notice A4
counts from (`billing_notices.sentAt`, D-117) had no writer, so a rise could never reach an existing company. A
company nobody opens stayed stored TRIALING or ACTIVE (D-048), harmless for enforcement but wrong for dunning.

**Decision.**
- **Sweep.** `jobs/billing-sweep.ts:BillingSweepJob`, `billing-sweep` on the job route (D-122), called by the backup
  cron every run (6-hourly). Per company, in its tenant transaction: `SubscriptionService.current()` (writes the status
  through: GRACE and READ_ONLY now happen on time for an unopened company), then it reserves and never sends:
  - at most one **capped** reminder, highest priority first (`READ_ONLY > GRACE_DAY > RENEWAL_DUE_1 > TRIAL_ENDING >
    RENEWAL_DUE_7`; the effective status makes at most one due): `dueReminders` — TRIAL_ENDING while `0 < trialEndsAt −
    now ≤ 2 d` (key `trialEndsAt`); RENEWAL_DUE_7 while `1 d < periodEndsAt − now ≤ 7 d` and RENEWAL_DUE_1 while
    `0 < … ≤ 1 d` (key `periodEndsAt`); GRACE_DAY each company-zone day of grace (key the day); READ_ONLY for 3 days
    after it was entered (key the instant: `graceEndsAt`, or `trialEndsAt` for a trial that ran out, whose READ_ONLY
    has no grace end — an interpretation of the brief's "key `graceEndsAt`"). `capDay` = the company-zone day; the
    partial unique index `billing_notices_one_capped_a_day` allows one per company per day, so a later run that day
    reserves nothing. CANCELLED: none;
  - a **PRICE_CHANGE** per row `priceRowsToNotice` returns (key and `planPriceId` = the `plan_prices` id, `capDay` null):
    a row of the company's plan that would RAISE this company's price, judged as `resolvePriceDetailed` does —
    against what the company would pay at the row's date without it (the older rows, with the notices actually sent),
    never the plan's previous row — so 10k → 12k (unsent) → 11k notices the 11k row too. Only for a company created
    before the row, never twice, and not when it is superseded (fix round 1 ruling): a row is skipped when a later row
    takes effect at or before `max(row.effectiveFrom, now + 30 d)`, the earliest a notice sent now could let it reach
    the company, so it would never price a charge (a past unsent 12k with an 11k dated under 30 days ahead: only the 11k
    is noticed). The rows are every row with `effectiveFrom > now`, plus the plan's current row when only a missing
    notice keeps it from the company (a sweep down past a rise's date: without it the rise would never apply). Not for
    a CANCELLED company. "Sent" is read by one function, `plan-prices.service.ts:sentPriceNotices`, which the resolver
    (`companyPricesAt`) uses too;
  - and picks up the exempt notices reserved over 1 h ago (`NOTICE_RETRY_MS`) and unsent that are still true (fix
    round 1): a price notice only while its row still needs one on the company's current plan (not after a plan change,
    a cancellation, a superseding row, or the row's deletion by owner SQL, which nulls `planPriceId`); a receipt only
    while its payment exists. A reserved notice that cannot be built at send time is left unsent with one warning line,
    and the retry filter never selects it again.
- **Reserve → commit → send → stamp.** `billing/billing-notices.service.ts:BillingNoticesService.reserve` is
  `INSERT … ON CONFLICT DO NOTHING RETURNING id` with no conflict target (both unique indexes answer "nothing", never
  23505), `reservedAt` = the app Clock. Only the transaction whose insert returned the id sends it. `deliver` runs from
  the job's `afterCommit` (now awaited by `JobsController`, `JobCompanyResult.afterCommit: () => void | Promise<void>`):
  a short read-only transaction reads what to send, the sends happen outside any transaction, a second short
  transaction stamps `sentAt` and `recipients` (`updateMany … where sentAt is null`; the only columns raseed_app may
  update). `sentAt` is fixed before the first send; a price notice's "reaches you on" date is
  `companyEffectiveFrom(row, predecessor, company, sentAt)`, then the company's next period start on or after it
  (`nextPeriodStartFrom`: `periodEndsAt` and every interval after while ACTIVE or GRACE, the trial end at the earliest
  while TRIALING, else the date itself), and that same `sentAt` is written, so the 30 days `priceAt` counts start at
  the instant the email states.
- **Recipients.** Every active MANAGEMENT user with an email, each in their own `users.locale` (the lockout email's
  precedent, A5). No recipient: stamped with `recipients = 0` and a warning line (P-g: a price notice then counts as
  sent). No email provider configured (FR-I2, final review; the earlier "counts as sent" widening was never put to the
  owner): only a capped reminder is stamped `recipients = 0`; a `PRICE_CHANGE` or `PAYMENT_RECEIVED` stays unsent and
  is retried by every sweep, with a warning line each time, so a rise slides until its notice is really sent (a rise
  can wait indefinitely while email is down; that is the ruling's accepted cost). With no provider P-g is not yet
  judged: a company with no MANAGEMENT email is stamped `recipients = 0` once a provider exists. A send the provider
  refuses with 429 or a 5xx is retried once, after its `Retry-After` (default 1 s, at most 2 s; FR-M3); a transport
  failure, a timeout or any other status is not. Both attempts carry one `Idempotency-Key`
  (`billing-notice/<notice>/<email>/<sentAt>`; Resend keeps it 24 hours), so a 5xx answered after Resend accepted the
  first does not send it twice (re-review N3). A later sweep's attempt has its own `sentAt`, so its own key. At least one recipient reached: sent, `recipients` = how many (a
  partial failure is a warning). Every send failed, the retry included: nothing stamped, an error line and a Sentry event; a capped reminder is then never
  retried (at most once), an exempt one is sent by the next sweep an hour or more later (a failed price notice slides
  the rise to 30 days after the retry; it never shortens notice). The job's `findings` stay 0: a failed email never
  turns the reconcile heartbeat red.
- **Receipt (C20, P-a).** `BillingService.applyPayment` reserves `PAYMENT_RECEIVED` (key the payment id) in its own
  transaction on APPLIED only. After the commit the caller sends it (`BillingNoticesService.sendReceipt`, never throws):
  `PaymentWebhookService.handle`, `PlatformService.recordPayment`, and `PlatformService.recordSetupFee`
  (`sendInvoiceReceipt`, by the invoice: the setup fee is a payment too), each after its own records are written (fix
  round 1): the webhook after the `payment_events` outcome, the platform after its `PAYMENT_RECORDED` /
  `SETUP_FEE_RECORDED` trail row. A replay (DUPLICATE) and an UNAPPLIED payment
  reserve nothing. `sendReceipt` is keyed by the payment id, so it cannot send a notice a concurrent sweep reserved.
- **Templates.** `email/templates.ts`: `trialEndingEmail`, `renewalDueEmail(locale, 7 | 1, …)`, `graceDayEmail`,
  `readOnlyEmail`, `priceChangeEmail`, `paymentReceivedEmail`. The price notice (fix round 1) carries every KES price
  of the plan before and after (`monthly`, `annual`, `seat`, `project`) and lists only those that change, the company's
  own interval first; when its own plan price does not change (a seat- or project-only rise, or a rise of the other
  interval only) it says "Your plan (… billing) stays at KES X". The Arabic grace days take their plural form by count
  (`arCount`). en and ar (any other locale reads Arabic), Western
  digits, company-zone dates as YYYY-MM-DD, amounts `KES 12,000` / `12,000 شلن كيني`, the plan names the web shows, no
  link (sign in and open Billing). Grace and read-only subjects carry no amount (no digit at all). In the Arabic HTML a
  date, an amount or an invoice number sits in `<span dir="ltr">`; plain text has no isolation (as the other templates).
- **Synthetic tenant (P-c).** `JOBS_SKIP_COMPANY_IDS` (the controller): the company is not read, so not even its status
  is written through.
- Tests: `jobs/billing-sweep.test.ts` (the windows to the millisecond, the notice rows, the period start),
  `email/templates.test.ts`, `apps/api/test/billing-sweep.e2e-spec.ts` (Review Focus 5, each kind once in each
  language, a second run, two concurrent runs, the cap, a notice beside a reminder, the failed notice and the slide,
  a failed reminder not retried, P-g both ways, P-c, receipts by webhook, replay and UNAPPLIED). Mutation-checked:
  a naive claim (the existing row's id on conflict) fails the concurrency test; `capDay` null fails the cap; no retry
  fails the slide; no receipt reservation fails the receipts; dropping the role filter fails Review Focus 5; one
  locale for all fails each kind; the plan's previous row as predecessor fails 10k → 12k → 11k; not awaiting
  `afterCommit` fails Review Focus 5 and the second run. Fix round 1: dropping the superseded rule fails the unit and
  e2e superseded tests; retrying every stale notice fails "not retried after a plan change…"; sending the receipt
  before the webhook's outcome write fails "the receipt is sent after the webhook recorded its outcome".

**Consequences.**
- Two sweeps running at once can both re-send an exempt notice whose first send failed over an hour before: the app
  role can update only `sentAt` and `recipients`, so a retry cannot be claimed. Fresh reservations are exactly-once.
  The cron is the only caller and runs one job call at a time, so this needs two cron runs overlapping by hours.
- A capped reminder whose every send failed is lost (O6: at most once), even to a one-off provider blip; the next
  reminder kind or day goes out as usual. The error line and the Sentry event say so.
- The sweep's emails are sent inside the job call (awaited `afterCommit`), so they count toward the call's 20 s company
  budget (`JOB_LIMITS.callBudgetMs`, checked before each company) and the cron's 120 s `curl --max-time`: a slow
  provider shortens a call to fewer companies (the cursor carries on), and one company with very many managers and
  notices could in theory pass 120 s (the cron then records that call as failed; the reserved notices stay and the
  exempt ones are retried).
- An exempt notice whose every send fails is retried every run (each 6 h) for as long as it fails and is still true;
  there is no attempt cap. Each failure is an error line and a Sentry event.
- The facts are read at send time, seconds after the reservation: a GRACE_DAY whose grace a payment ended in between
  is left unsent (and not retried); a renewal or read-only email reserved just before a payment still goes out. An
  exempt notice that cannot be built (its price row deleted by owner SQL, P-e) is left unsent with one warning line;
  the retry filter never selects it again.
- The renewal email does not state an amount: the price may change before the renewal is paid (O5); the Billing page
  quotes it.

---

## D-124 — The daily Paystack reconciliation: the last 48 h compared with payments, alerts only (M15)

**Date:** 2026-12-14
**Status:** Decided (owner ruling O2; controller rulings C14, C17). Built on `m15-checklists-11-14` (Task 8). Audit-13
task 3 (option (b), shared with D-122).

**Context.** Nothing compared what Paystack took with what Raseed recorded (audit-13 "Reconciliation job ... daily:
MISSING"): a webhook lost past Paystack's 72 h of retries, a payment recorded for a different amount, or a payment that
did not apply (UNAPPLIED, refunded by hand, M6-b) stayed invisible unless someone opened the platform console.

**Decision.**
- **Job.** `jobs/paystack-reconcile.ts:PaystackReconcileJob`, `paystack-reconcile` on the job route (D-122), which the
  backup cron calls on its 00 UTC run. `prepare`, once per HTTP call: `PaymentProvider.listTransactions(now - 48 h,
  now)` by the app's Clock (every page, D-123). A list that cannot be read (any page) throws 503
  `PAYMENT_PROVIDER_UNAVAILABLE` out of the call before any company runs, so the cron's `curl -f` fails and the
  reconcile heartbeat gets `/fail`: a partial list never reads as a clean run. No provider configured: no outbound call,
  only UNAPPLIED is checked (a warning line per run).
- **Findings** (pure `comparePaystack(txs, payments, unapplied, window)`; only Paystack SUCCESS counts, so FAILED,
  `abandoned`, `reversed` (REVERSED, fix round 1) and PENDING are never a finding by themselves):
  - `UNKNOWN_REFERENCE` (`runGlobal`, once per run, no company): a success in Raseed's own reference format
    (`billing/payments.service.ts:parseProviderReference`, the exact shape `providerReference` writes) whose reference
    is no company's attempt, found with `PlatformDirectoryService.findAttemptOwners(provider, references)` (cross-tenant
    call 24 of 24: reference to company id only). A success in any other format (another integration on a shared
    Paystack account) is one informational line per run with the count, never a finding (fix round 1 ruling).
  - `PAID_NOT_RECORDED`: a success of the company with no `payments` row for its reference (any payment: a manual one
    entered with the Paystack reference records it too).
  - `AMOUNT_MISMATCH`: the company's payments for the reference add up to another amount, or the transaction is not KES.
  - `RECORDED_NOT_PAID`: a webhook payment (the provider's id, `providerEventId` set) whose reference the list does not
    show as a success. A payment that never applied whose transaction Paystack lists as `reversed` is a refund: one
    informational line, not a finding (fix round 1).
  - `UNAPPLIED`: a payment of the company with a `PAYMENT_UNAPPLIED` audit row recorded less than 48 h before the list
    was read (`UNAPPLIED_ALERT_MS`; the audit row's `at`, written in the payment's own transaction, is when the payment
    row was recorded, since `payments` has no `createdAt`): it alerts on about two daily runs. Every older one is one
    informational line per company and run (count and the first 10 payment ids), not counted and no Sentry event (fix
    round 1 ruling: `PAYMENT_UNAPPLIED` rows are append-only and nothing marks one resolved, so counting them for ever
    would keep the heartbeat failed and hide new findings and outages). A resolve action
    (`PAYMENT_UNAPPLIED_RESOLVED`) is an M16 follow-up.
- **The window's edges.** Paystack may date a list entry by when it was created or when it was paid. RECORDED_NOT_PAID
  is judged only for a payment paid at least 1 h after the window opens (`PAYSTACK_EDGE_MS`) AND whose attempt (written
  just before the provider call: Paystack's created date, near enough) was created at least 1 h after it, so the
  transaction is in the list whichever date Paystack filters by; and only when paid at least 10 min before the list
  was read (`PAYSTACK_SETTLE_MS`), so a transaction PENDING at the read is not judged. A success paid in the last
  10 min is not PAID_NOT_RECORDED yet (its webhook may be in flight). The judged span (46 h 50 min) is more than a day,
  so the daily run judges every payment at least once; the next run judges what this one left.
- **Company work** runs in the company's `runInTenant` as the app role (RLS): its attempts among the listed references,
  its payments for those plus its webhook payments in the judged span, the attempts' dates, and its unapplied payments.
- **Alerts only, never a write** (as C7): per finding a log line `paystack mismatch company=<id|none> kind=<KIND>
  reference=… payment=… invoice=…` (at most 200 per company per run) and ONE `PaystackMismatchError` Sentry event per
  company per run (and one for the run's unknown references, with no company and the call's request id): counts by
  kind and the first 10 ids or references, never an amount. A reference is written only when it matches
  `^[A-Za-z0-9._=-]{1,100}$`, else as `<invalid len=N>` (`loggableReference`). Informational lines are
  `paystack info company=… …` at info level.
- **The list (fix round 1).** One list entry that does not parse (a reference over 100 characters, say) is skipped and
  counted in a warning rather than failing the page, unless its reference starts `rsd_` (this app's own: then 503, so
  our payment is never skipped; final review, T8 minor); an unreadable page or `meta`, and an empty page before
  `meta.pageCount` (only page 1 with `meta.total` 0, or a page at or past `pageCount`, ends the list empty), stay 503.
  `pageCount` may be absent only on that empty first page with `total` 0 (if Paystack omits it on a quiet day, the
  daily run must not fail; to confirm in the sandbox run). Sent from `afterCommit`. The caps are shared with the ledger job
  (`jobs/finding-summary.ts:summarizeFindings`; `summarizeMismatches` now delegates to it, unchanged output).
- **Fake provider.** `FakePaymentProvider.listTransactions` lists the paid webhooks the process parsed (process memory,
  like its method map), so a development run does not read every fake payment as RECORDED_NOT_PAID.

**Consequences.**
- An unapplied payment alerts (heartbeat `/fail`, Sentry) for its first 48 h only; after that it is visible in the
  daily informational log line and the platform console, until refunded or applied by hand. Marking one resolved is an
  M16 follow-up.
- A success in another reference format is never alerted (only counted in a log line).
- A payment whose checkout was opened more than 47 h before it was paid is never judged for RECORDED_NOT_PAID.
- The audit's "platform audit row" per mismatch is not written: the brief says alerts never write. Sentry and the log
  are the record.
- The 25-companies-per-call paging reads the provider list once per call (one page of 100 in practice).

---

## D-123 — The pay form: a 3-minute hold per company, M-Pesa by company country, failed pushes found by verify (M15)

**Date:** 2026-12-14
**Status:** Decided (controller rulings C14, C18, C19, C21; plan ruling P-d). Built on `m15-checklists-11-14` (Task 7).
Audit-12 "Idempotency-Key" payments paragraph; audit-13 tasks 6 and 7.

**Context.** Every Pay wrote attempt n+1 and sent a new M-Pesa prompt, so a second tab or an impatient retry could
charge twice (the second charge is UNAPPLIED and refunded by hand, M6-b). M-Pesa was offered to every company, and a
declined, cancelled or wrong-PIN push was invisible: Paystack documents no failure webhook for a charge, so the panel
simply timed out after 2 minutes (3 minutes since this decision).

**Decision.**
- **Hold (C14).** `PaymentsService.pay`, in order: the session check, the phone check and the country rule (before
  any lock); `EntitlementsService.lockCompany`; the invoice lookup (404) and `INVOICE_NOT_PAYABLE`; then the hold:
  any attempt of the COMPANY, on any invoice not PAID (an attempt on one paid since by another path holds nothing:
  final review, T7 minor; one on an invoice voided since still holds, since its M-Pesa prompt may still be live on the
  phone and a second prompt for the superseding quote could charge twice: re-review N2), younger than `PAYMENT_HOLD_MS` (180 s by the Clock: Paystack's M-Pesa
  approval window) with no outcome row is 409 `PAYMENT_IN_PROGRESS { retryAfterSeconds }` (whole seconds, at least 1,
  from the newest such attempt); then the attempt (with `method` and the Clock's `createdAt`). Under the company lock,
  two parallel pays write one attempt. The hold is per company (fix round 1 ruling: a renewal and an add-on quote are
  different invoices, and both would prompt the same phone) and for card too. `pay` voids and creates no invoice, so every refusal leaves D-117's honoured quotes and sibling voids as
  they were; `checkout` is unchanged.
- **Outcomes (C21, A5 C14 x C21).** `payment_attempt_outcomes` (tenant, insert-only, key `attemptId`, composite FK to
  `payment_attempts (companyId, id)`): `outcome` FAILED, `source` INITIATE | VERIFY | WEBHOOK, `reason` (the provider's
  text, cut to 60). Written with `createMany({ skipDuplicates: true })` (ON CONFLICT DO NOTHING), so racing writers
  never 500. A row releases the hold at once. Only a DEFINITE refusal from `initiate` (`PAYMENT_REQUEST_DECLINED`, or
  `VALIDATION_FAILED` for the phone) writes an INITIATE outcome, in its own short transaction; the provider's error is
  rethrown whatever that write does. A 503 (timeout, transport error, 5xx, 429) writes nothing and the hold stands:
  Paystack may have sent the prompt before the answer was lost, and verify learns the truth.
- **Verify (P-d).** `PaymentProvider.verifyTransaction(reference)` (Paystack `GET /transaction/verify/:reference`:
  failed → FAILED and abandoned → ABANDONED, with `gateway_response`; success → SUCCESS; anything else, a 4xx or
  `status: false` → PENDING; unreachable → 503) and `listTransactions(from, to)` (`GET /transaction?from&to&perPage=100&page=n`,
  every page, at most 50; any failure is 503, never a partial list; a non-empty page whose `meta.pageCount` is
  unreadable is 503 too, since it cannot tell whether more pages follow) for Task 8. **Abandoned (fix round 1):** an
  M-Pesa push Paystack reports `abandoned` may still be on the customer's phone, so the route counts ABANDONED as FAILED
  only once the attempt is at least `PAYMENT_HOLD_MS` (180 s) old; younger, it reads PENDING and records nothing.
  `failed` counts at once. `GET /billing/invoices/:id/attempt`
  (MANAGEMENT, `@ManualTenantTransaction`) answers NONE | PENDING | FAILED | PAID: one short read, then, for an MPESA
  attempt at least 15 s old with no outcome on an OPEN invoice through the configured provider, one provider call
  outside any transaction, at most once per attempt per 10 s per process (an in-process map, stamped before the call,
  stale stamps evicted on every insert and capped at 10,000). A FAILED answer is a VERIFY outcome. SUCCESS is not a
  payment: only the signed webhook pays (D-052), so it reads PENDING. A provider error reads PENDING, never 5xx. The
  invoice's latest attempt is the one with the highest attempt number n of `rsd_<invoice>_<n>` (deterministic; n is
  written under the company lock).
- **Method column (departure).** `payment_attempts.method` (MPESA | CARD, NULL before M15) was added, beyond the brief:
  without it the route could not tell a card checkout, which Paystack reports `abandoned` while the customer is still on
  its page, from an M-Pesa push; verifying a card attempt would release the hold falsely. Only MPESA attempts are verified.
- **No failure webhook.** Paystack's webhook event list (docs-v2, read 2026-12-14; the current docs answered 403) has
  `charge.success` and no failed-charge event, so the webhook is unchanged: a `charge.failed`-shaped body is IGNORED and
  writes no outcome (`payments-paystack.e2e-spec.ts`). The `WEBHOOK` source is kept for a provider that sends one.
- **Country (C18).** `companies.country` (two capitals, CHECK, or NULL), backfilled KE for Africa/Nairobi; signup
  writes `timezone: DEFAULT_TIMEZONE` and `country: countryForTimezone(DEFAULT_TIMEZONE)` (KE; signup takes no zone, so
  "another zone leaves null" is a unit test of `countryForTimezone`). `paymentMethodsFor(country)`: MPESA and CARD
  unless the country is set and is not KE, then CARD only. The summary's `paymentMethods` drives the web form; `pay`
  refuses MPESA by the same rule with 422 `PAYMENT_METHOD_UNAVAILABLE`. The platform admin sets or clears it with
  `PUT /platform/companies/:id/country` (`runInTenant(systemTenantContext)` as the app role), audited
  `PLATFORM_COMPANY_COUNTRY_SET { from, to }`. A later company zone change does not move the country.
- **Web.** The pay form lists `paymentMethods` (M-Pesa first when offered, CARD chosen when it is not); the poll asks
  `/attempt` every 5th tick (15 s) and stops with the provider's reason (bidi-isolated) on FAILED, with Try again. The
  poll gives up after `PAYMENT_HOLD_MS` (60 ticks of 3 s), never before the hold ends.
- **Manual payments (C19).** A manual payment keeps its reference and note as the evidence; no upload is built.

**Consequences.**
- A customer who closes a card checkout waits up to 3 minutes before paying again (card attempts are never verified).
- A company with two open invoices pays them one at a time: the second Pay waits for the first attempt's outcome or
  the 3 minutes.
- An initiate that times out holds the company for 3 minutes unless verify finds the push failed.
- Up to 12 verify calls per M-Pesa attempt (3 minutes / 15 s), per API instance.
- A failed push is shown within about 15 s of Paystack recording `failed`; an `abandoned` one at 3 minutes; or at the
  3-minute timeout if Paystack never reports either.
- Companies created by signup in the window between the migration and the new API going live (the old code is still
  serving) keep `country` NULL: M-Pesa stays offered to them, as before M15. `docs/runbooks/payment-outage.md`.

## D-122 — Scheduled work is an API job route the backup cron calls; the ledger reconciliation alerts, never fixes (M15)

**Date:** 2026-12-14
**Status:** Decided (owner ruling O2; controller rulings C7, C17; advisor addition A1; Ruling P-c). Built on
`m15-checklists-11-14` (Task 6). Audit-11 Task 1 (headline 1); audit-13 Task 3, option (b).

**Context.** Nothing compared `item_balances` with the ledger (audit-11 headline 1): `ValuationService.recomputeOne`
rewrites a balance on every write, so a bug or a hand edit between writes stayed invisible. The owner ruled the check
runs in the existing 6-hourly `backup` cron, with alerts through Sentry and Better Stack (O2). That cron is the ops
image (`postgres:16-alpine`, no Node) as `raseed_backup` (SELECT only), so the TypeScript engine cannot run there, and
the Paystack key and the email sender (Tasks 8 and 9) live in the API (C17).

**Decision.**
- **Route.** `POST /jobs/:job`, `job` in `JOB_NAMES` (`packages/shared/src/schemas/jobs.ts`: `ledger-reconcile`,
  `paystack-reconcile`, `billing-sweep`); body `jobRunBodySchema` `{ cursor?: string <= 200 }` (strict); answer
  `jobRunResultSchema` `{ job, processed, findings, nextCursor }`. A job named but not registered is 404 (Task 8 and
  Task 9 register theirs). `@Public()` to the tenant guard, `@SkipThrottle(SKIP_TENANT_THROTTLERS)`, no tenant
  transaction (the payment webhook's pattern); role-matrix realm `public` ("job realm: bearer JOBS_TOKEN, no tenant
  session").
- **Token (A1).** `JobsTokenGuard`: `JOBS_TOKEN` unset → 404 `NOT_FOUND` (no boot guard: the release step sets it); a
  missing or wrong bearer → 401 `UNAUTHENTICATED`, compared with `timingSafeEqual` over SHA-256 digests (equal-length
  buffers). `JOBS_TOKEN` is optional in `config/env.ts`, 32+ characters when set.
- **Paging, stateless.** Each call: the runner's `prepare`, then `runGlobal` on the call with no cursor, then up to 25
  companies after the cursor (`PlatformDirectoryService.listCompanyIdsAfter`, cross-tenant call 23 of 23, ids only,
  keyset by id), stopping early once 20 s have passed; `nextCursor` is the last company passed, or null when none
  remain. Each company runs in `runInTenant(systemTenantContext(companyId, requestId), ..., { timeoutMs: 60_000 })`.
  `JOBS_SKIP_COMPANY_IDS` (comma-separated uuids, P-c: the synthetic tenant) are passed over, still moving the cursor.
  Nothing survives between calls. A company whose run throws is logged, reported (`getErrorReporter`), counted as one
  finding, and the call goes on, so one broken company cannot stop every later one from being checked on every run.
- **Ledger reconcile (C7).** `LedgerReconcileJob`: keys = the distinct `(projectId, itemId)` of the company's movements
  UNION its `item_balances` rows; read in batches of whole items (~500 ledgers) with `ValuationService.readLedgers`, and
  replayed with `replay(toEngine(rows))`, never `recompute`. The pure `compareLedger` checks a missing or orphan balance
  row, its `qty`, `avgCost` and `value`; each LIVE row's `unitCost` and `totalValue` (exactly the rows the replay
  values: a voided row, a cancelled VOID pair and a row voided by an import undo, `CorrectionsService.voidImported`,
  keep history the write path never rewrites either); and D-018's copies: each live TRANSFER_IN's `sourceUnitCost` and
  each line's `TransferLine.unitCost` against its live TRANSFER_OUT's replayed unit cost (a cancelled line, whose OUT is
  voided, is not checked). Numbers are compared as decimals, not strings.
- **Concurrent writes (bounded, fix round 1).** The scan takes no lock, so a write committing between two of its reads
  could look like drift. Items with a finding are re-checked at the end of the company's transaction, at most 50 items
  (`RECHECK_ITEM_CAP`), in whole-item batches, each under `SET LOCAL lock_timeout = '3s'` and a savepoint, locked by
  `ValuationService.lockItems` (the item rows every writer takes, one statement, ascending id, no balance reads); only
  what that read still finds is reported. A batch whose lock is still busy after 3 s (a 120 s import commit, say) is
  UNCONFIRMED: one log line `reconcile unconfirmed company=... items=N`, not a finding and not a failed company,
  checked again next run. Suspect items past the cap are reported from the scan without a re-check (a cause drifting
  more than 50 items at once is not a passing write). Clean items take no lock.
- **Alerts only, bounded (controller ruling, fix round 1).** Per company per run: at most 200 log lines `reconcile
  mismatch company=... project=... item=... field=...` (plus `movement=`/`transferLine=`), then one line counting the
  rest; and at most ONE Sentry event, `LedgerMismatchError` `ledger mismatch company=... findings=N ledgers=L
  fields=<field>:<count>,... first=<the first 10 ledgers>` (`summarizeMismatches`). `findings` stays exact. Both are
  sent from the runner's `afterCommit`, which the controller calls once the company's transaction has committed, so no
  alert is sent while a lock is held. Never a write.
- **Cron.** `docker/ops/backup.sh` `run_jobs`, after `heartbeat ""` and `say "done"`, as `run_jobs || true` then
  `exit 0`, in this order (FR-M6, final review: the customer-facing job first): `billing-sweep` every run, then
  `paystack-reconcile` only when the hour read at the script's START, before the dump (`jobs_hour`,
  `${JOBS_HOUR_UTC:-$(date -u +%H)}`), is `00`, so a backup that runs past the hour keeps the day's check, then
  `ledger-reconcile` every run (a long sweep can push it out of a run: reconcile `/fail`, retried 6 h later); every page while `nextCursor` is non-null (at most 200 calls a job; `curl -fsS
  --max-time 120`, the bearer on stdin; a `nextCursor` equal to the one just sent stops the job; no call starts after
  the step's 45-minute deadline, `JOBS_DEADLINE_SECONDS`). Before the jobs the temp dump is removed and the EXIT trap
  cleared (`trap - EXIT`), so nothing during the jobs, a SIGTERM included, can ping the backup's `/fail`.
  `RECONCILE_HEARTBEAT_URL` gets a success ping when every call succeeded and both
  reconciliations found nothing, `/fail` otherwise or when `JOBS_URL`/`JOBS_TOKEN` is unset. A failed backup exits
  through its trap first, so its run has no jobs.
- **Public edge.** `apps/web/Caddyfile` answers `/api/jobs` and `/api/jobs/*` with 404 before `/api/*` is proxied; the
  cron calls `http://api.railway.internal:3000` directly.

**Consequences.**
- Tests: `jobs/ledger-reconcile.test.ts` (clean; drifted qty, value, avgCost; missing and orphan balance; stale
  `unitCost`/`totalValue`; stale `sourceUnitCost`; stale `TransferLine.unitCost`; voided rows skipped; numeric
  comparison); `apps/api/test/jobs.e2e-spec.ts` (404 unset, 401 same and different length, validation, a seeded clean
  ledger through every movement writer reports 0, an owner-corrupted balance reported and left as it was, three kinds
  of drift named, paging and the skip list, no tenant charged); `config/env.test.ts`; `scripts/ops-job-test.sh` step 8
  (Review Focus 2). Mutation-checked: comparing every stored row instead of the replay's live rows fails the clean
  ledger (unit and e2e). Fix round 1 adds `summarizeMismatches` unit tests (the caps) and e2e tests for a drift fixed
  before the re-check (suppressed; removing the re-check fails it), a busy lock past `lock_timeout` (unconfirmed;
  rethrowing the timeout fails it), a throwing company (one finding, the next company still runs) and the time budget
  (`JOB_LIMITS.callBudgetMs` = 0: one company per call, `nextCursor` the company it ran); ops step 8 adds a repeated
  cursor and the deadline; `apps/web/security-headers.test.ts` holds the Caddy block before the `/api/*` proxy.
- Until Tasks 8 and 9 register `paystack-reconcile` and `billing-sweep`, those calls answer 404 and the reconcile
  heartbeat reports `/fail`; nothing ships before the milestone does. (Task 8 registered `paystack-reconcile`, D-124;
  Task 9 `billing-sweep`, D-125.)
- Release items: set `JOBS_TOKEN` on `api` and `backup`, `JOBS_URL` and `RECONCILE_HEARTBEAT_URL` on `backup`,
  `JOBS_SKIP_COMPANY_IDS` on `api`; create the `reconcile` heartbeat (`docs/runbooks/monitoring.md`).
- A drifted ledger alerts every run until someone fixes its cause; the next movement on it rewrites the balance from
  the replay (C7: no automatic fix).

## D-121 — Import undo: VOIDs for the ledger kinds, deletes for the catalog kinds, all or nothing within 7 days (M15)

**Date:** 2026-12-14
**Status:** Decided (owner ruling O1; controller rulings C22-C24; advisor addition A5). Built on `m15-checklists-11-14`
(Task 5). Amends D-039 (job states), D-041 (what each template does) and D-043 (T4b-b, the re-import guard).

**Context.** Audit-14 T-14a. The owner ruled that a STORES_MANAGER can undo a whole import within 7 days of its commit,
only while nothing on top of it would go negative, voided with a reason and audited (O1). Task 4 (D-120's migration
neighbour `20261215140100_m15_import_job_tags`) tagged every row an import writes with its `importJobId` and added
`ImportStatus.REVERSED`, `reversedAt`/`reversedById` and a DELETE grant on `assets`.

**Decision.**
- **Route.** `POST /imports/:id/undo`, body `importUndoSchema` `{ reason: 1-500 characters after trimming,
  deactivateItems?: boolean }` (strict). STORES_MANAGER only (the controller's `@Roles`); MANAGEMENT gets 403. A write
  (refused while read-only, D-049), on the `import` bucket, with the commit's 120 s transaction (`COMMIT_TX_TIMEOUT_MS`).
  Answers 200 with the job, now REVERSED.
- **Order** (`ImportsService.undo`): the job row `FOR UPDATE`; REVERSED is 409 `IMPORT_ALREADY_REVERSED`; INVALID or
  VALIDATED is 409 `IMPORT_NOT_COMMITTED` `{ id, status }`; `deactivateItems: true` on another kind than ITEMS is 422
  `VALIDATION_FAILED`; `now > committedAt + 7 x 24 h` (`Clock`, exact milliseconds, D-048's rule: the instant itself is
  still inside) is 409 `IMPORT_UNDO_EXPIRED`, and so is a job no row carries the id of (committed before the tags, C24:
  no backfill); then the project's scope; then the kind's reversal (`ImportUndoService`); then REVERSED with
  `reversedAt`/`reversedById` and one audit row `IMPORT_REVERSED { jobId, kind, projectId, counts, reason, mode }`,
  `mode` one of `VOIDED`, `DELETED`, `DEACTIVATED`.
- **MOVEMENTS and OPENING_BALANCES (C22).** The ledgers the job wrote are locked in one `ValuationService.lockLedgers`
  call; then, under the locks, every reason is collected (never only the first). A tagged row voided or corrected since
  is `MOVEMENT_ALREADY_VOIDED` (found by its flag and by the untagged VOID or replacement on top of it,
  `voidsMovementId`/`replacesMovementId`); a live RETURN_FROM_SITE the job did not write naming a tagged issue is
  `MOVEMENT_HAS_DEPENDENTS` (a return the job wrote is voided with its issue; the returns query is `liveReturnsNaming`,
  the one `assertVoidableState` uses, with the job's own rows excluded); a PENDING edit request on a tagged row is
  `EDIT_REQUEST_PENDING`; a `MOVEMENT_PRICE_SET` audit row naming a tagged receipt is `LATE_PRICE`; an archived project
  is `PROJECT_ARCHIVED` (a reason, not a thrown refusal; a project the caller cannot see still throws). Then one VOID
  per live tagged row (`CorrectionsService.voidImported(jobId, ...)`: `createMany` of VOID rows and one
  `updateMany({ voided: true })` per 500 filtered on the ids, `companyId`, `importJobId = job` and `voided = false`, a
  count mismatch throws; the D-120 trigger allows false to true; the VOIDs are untagged, they are the undo's rows) and
  each ledger is judged on its own with its own VOIDs and targets (`assertNoNewNegatives`, D-016): every ledger left
  with a new negative position is `INSUFFICIENT_STOCK { projectId, itemId }`. Stock transferred to another project since
  is one of these: the TRANSFER_OUT goes negative. Any reason throws 409 `IMPORT_UNDO_UNSAFE { id, reasons }` and the
  transaction, VOIDs included, rolls back. The VOID pairs stay on the item card.
- **Edited since (audit-14, fix round 1).** A tagged item, asset or plan line edited by hand since the import refuses:
  `ITEM_EDITED { itemCode }`, `ASSET_EDITED { assetId }`, `PLAN_LINE_EDITED { planLineId }`, read under the row locks
  below. "Edited" is `updatedAt <> createdAt`, not the ruling's `updatedAt > committedAt`: the import's `createMany`
  stamps both columns with one instant and every edit path moves `updatedAt` only (Prisma `@updatedAt` on `Item`,
  `Asset`, `PlanLine`, `Category`; the edit paths are `ItemsService.update`, `AssetsService.update`,
  `PlansService.update`, all Prisma updates, and no raw UPDATE touches these tables), while `committedAt` is a later,
  separate clock reading: a fresh plan line was measured stamped 6 ms after its job's `committedAt`, so the ruling's
  comparison refused untouched imports. Any `update` counts as an edit, a deactivation or reactivation included.
- **ITEMS (C23).** The tagged items are locked `FOR UPDATE` in id order (it conflicts with the ledger lock and with the
  `FOR KEY SHARE` of any row naming an item), then the tagged categories `FOR UPDATE` in id order. Every reason is
  collected: an item with any movement (voided ones included: movements are never deleted), balance row, plan line,
  project item setting or transfer line is `ITEM_IN_USE { itemCode }`, and an edited one `ITEM_EDITED`. Any refuses;
  `details.canDeactivate: true` comes only with an ITEM_IN_USE. `deactivateItems: true` instead sets `active = false` on
  every tagged item (codes stay taken; in use or edited, it discards nothing) and deletes nothing. Otherwise the tagged
  items are deleted, then the tagged categories no item uses any more: a category the import created that a hand-made
  item was put in since is kept (it is not a refusal).
- **ASSETS (C23).** The tagged assets are locked `FOR UPDATE` in id order; every reason is collected: an asset ever
  assigned, open or returned, is `ASSET_ASSIGNED { assetId }` (the assignment row keeps it), an edited one
  `ASSET_EDITED`; otherwise they are deleted.
- **PLAN_LINES.** The tagged lines are locked `FOR UPDATE` in id order; an archived project is `PROJECT_ARCHIVED` and an
  edited line `PLAN_LINE_EDITED`, both collected; otherwise the lines are deleted. Nothing references a plan line.
- **Every delete and deactivation** filters `importJobId = job.id` and `companyId`: an undo never touches a row made
  by hand.
- **Re-import (amends D-043 T4b-b).** `alreadyImported` matches COMMITTED only, so an undone job no longer blocks the same
  file. `ImportsService.commit` refuses a REVERSED job with 409 `IMPORT_ALREADY_REVERSED` (it would otherwise reach the
  status CHECKs as a 500).
- **Offline (A5).** A device whose reference snapshot holds an item an undo deleted gets its queued command REJECTED
  `NOT_FOUND` at sync, and the next command applies.
- **Web.** `ImportPreview` offers "Undo import" on a COMMITTED job to a STORES_MANAGER until `committedAt + 7 x 24 h`
  (`canUndoImport`), with a dialog for the reason; a refusal lists its reasons once per kind (item codes listed), and
  `canDeactivate` offers "Deactivate the imported items". Item codes and the file name are isolated in `<bdi>`. The history label for REVERSED stays "Undone" / "تم التراجع عنه".

**Consequences.**
- Error codes `IMPORT_NOT_COMMITTED`, `IMPORT_ALREADY_REVERSED`, `IMPORT_UNDO_EXPIRED`, `IMPORT_UNDO_UNSAFE` (409), en and
  ar. Audit action `IMPORT_REVERSED` in both label catalogues.
- D-120's A3 list gains `CorrectionsService.voidImported` (`voided` to true, in bulk); its `writeVoid` remark about the
  undo is superseded.
- A job whose rows were all removed by hand since (plan lines can be deleted one by one) reads as having no tags and is
  `IMPORT_UNDO_EXPIRED`.
- Tests: `imports-undo.e2e-spec.ts` (one case per kind and per reason, each asserting nothing written; the 7-day
  boundary; a re-import; the role; two races on the ledger lock and one of an ITEMS undo against a movement on an
  imported item; ITEM_IN_USE through a transfer line and a project item setting; one edited-since refusal per kind with
  an untouched control), `append-only.e2e-spec.ts` (voidImported under the trigger), `sync.e2e-spec.ts` (A5), `ImportPreview.test.tsx`,
  the route inventories.

---

## D-120 — A database trigger enforces the movement value rules the grants cannot (M15)

**Date:** 2026-12-14
**Status:** Decided (controller ruling C4; advisor addition A3). Built on `m15-checklists-11-14` (Task 3).

**Context.** Audit-11 headline 4. `raseed_app` may UPDATE six movement columns (`unitCost`, `totalValue`,
`unitPrice`, `pricePending`, `voided`, `sourceUnitCost`; D-018). A column grant says which columns, not to what, so
the role could re-price a priced receipt, set `pricePending` back to true, or un-void a row. Only the services
prevented it (`MovementsService.setPrice`'s `PRICE_NOT_PENDING`; only `CorrectionsService.writeVoid` writes
`voided`). Checklist 11 asks for the database too.

**Decision.**
- Migration `20261215130000_m15_movement_value_trigger`: `movements_value_rules`, a `BEFORE UPDATE OF "voided",
  "pricePending", "unitPrice"` row trigger (plpgsql, `SECURITY INVOKER`, owned by the migration role). It raises
  SQLSTATE `P0001` with a message naming the column when:
  1. `OLD.voided AND NOT NEW.voided` (a void is never undone);
  2. `NOT OLD."pricePending" AND NEW."pricePending"`;
  3. `NEW."unitPrice" IS DISTINCT FROM OLD."unitPrice"`, unless `OLD."pricePending" AND NOT NEW."pricePending" AND
     OLD.type = 'RECEIPT' AND NOT OLD.voided` (pricing a pending, unvoided receipt is the only price change).
- It binds every role, the owner and a superuser included. `UPDATE OF` keeps it off the replay's hot path.
- **A3, every application UPDATE on movements, by symbol:** `CorrectionsService.writeVoid` (`voided` → true),
  `MovementsService.setPrice` (`unitPrice`, `pricePending` → false on a pending, unvoided RECEIPT),
  `ValuationService.recomputeOne` (`unitCost`, `totalValue`), `ValuationService.carryTransferCosts`
  (`sourceUnitCost`) and `CorrectionsService.voidImported` (`voided` → true in bulk, an import undo, D-121). Import
  commit makes no UPDATE on movements (it inserts). The test fixtures that update movements on the admin connection (`createdAt`, `editWindowFrom`,
  `voided` → true, `unitCost`/`totalValue`) are all allowed transitions.

**Consequences.**
- Tests: `append-only.e2e-spec.ts` "movement value rules hold for every role" (the four refusals as the app role and on
  the admin connection, with controls) and "the trigger allows every app UPDATE" (the five symbols, through HTTP). Its
  "allows the valuation columns to be written" now writes legal transitions only. Mutation-proved: with the trigger
  disabled the eight refusals and the presence check fail; without the `NOT OLD.voided` conjunct the voided-receipt
  refusal fails.
- A later change that needs another value transition (say, an un-void) changes the trigger in a migration, in review.

## D-119 — The API sets its database sessions to UTC itself (M15)

**Date:** 2026-12-14
**Status:** Decided (controller ruling C2). Built on `m15-checklists-11-14` (Task 3).

**Context.** Audit-11 headline 2. 53 columns, `movements.createdAt` and `audit_logs.at` among them, are `TIMESTAMP(3)`
without time zone. `DEFAULT CURRENT_TIMESTAMP` and `now()` write the session's wall clock there, and Prisma reads it
back as UTC, so a database whose `TimeZone` is not UTC would shift them by hours. `createdAt` is the ledger's second
sort key and starts the 24-hour edit window. Nothing set or checked the zone.

**Decision.** Two layers, each proven on its own (`test/db-timezone.e2e-spec.ts`, with the app role's default on the
test database set to Pacific/Kiritimati, UTC+14):
- **Per transaction.** `runInTenant` adds `set_config('TimeZone', 'UTC', true)` to its existing `set_config` round trip,
  so every tenant transaction, which is every ledger write, runs in UTC (pg_settings source `session`).
- **Per connection.** `withUtcSession(url)` adds the startup option `options=-c%20TimeZone%3DUTC` to each of the three
  `PrismaService` URLs, so the work outside a transaction (boot checks, the auth and platform clients) is UTC too
  (source `client`). Prisma 6.1's postgres connector passes `options` to the server: tested, not assumed. A
  client-sent option outranks role and database settings.
- **Boot log, no refusal.** `onModuleInit` logs one line with each client's `SHOW TimeZone`. Boot is not refused on a
  non-UTC answer, because both layers set UTC anyway and production's server default is unverified.
- **Migrations assume a UTC session.** They run as the migration role, outside `PrismaService`, and Task 1's
  (`20261215110000_m15_previous_period_start`, `20261215120000_m15_earlier_period_starts`) compare `TIMESTAMP(3)`
  columns with `now()`, which is only right in UTC. From `20261215130000_m15_movement_value_trigger` on, a migration
  begins with `SET TIME ZONE 'UTC';`. Since the final review (FR-I3) the release pins the migration session too:
  `db:release` runs `scripts/migrate-release.ts`, which applies `withUtcSession` (now in `src/prisma/utc-session.ts`,
  free of Nest) to `MIGRATION_DATABASE_URL`, the schema's `directUrl`, and then runs `prisma migrate deploy`. A probe
  on a scratch database on the test server, whose default was Pacific/Kiritimati, proved Prisma 6.1's schema engine
  honours the URL option: a migration recording `current_setting('TimeZone')` read `UTC` with source `client`
  (`Pacific/Kiritimati`, source `database`, without it). `PGTZ` is ignored. `scripts/migrate-release.test.ts` pins the
  URL and the `db:release` command. A `+` in an existing `options` value is read as a space.

**Consequences.**
- Mutation-proved: without the transaction `set_config` the `source = session` test fails; without `withUtcSession`
  the outside-a-transaction test fails; without both the raw `INSERT … DEFAULT` row is 14 hours out. The negative
  control (a connection with neither layer) is asserted to be more than 13 hours out.
- Owner items: run `SHOW TimeZone` on production through `psql` with a URL that carries no `options` parameter. The
  boot log line shows the session the API itself set, which is always UTC, not the server's default. Also confirm that
  nothing between the API and Postgres (a connection pooler) rejects a startup `options` parameter. If one does, the
  per-transaction layer still covers every ledger write, but the release migration would fail to connect.

## D-118 — Rounding is half-up everywhere, from one unit-cost rounder; a cents difference is explained, not fixed (M15)

**Date:** 2026-12-14
**Status:** Decided (controller rulings C1, C5). Built on `m15-checklists-11-14` (Task 3). **Records the rounding mode
D-013 left unstated.**

**Context.** Audit-11 headline 6. D-013 fixes the places (quantity 3, unit and average cost 4, money 2) and
`packages/shared/src/money.ts` sets `ROUND_HALF_UP` globally, but no decision named the mode, and the rounding of a
unit cost to 4 places was written three times (`replay.ts`, `movements.service.ts`, `stock-figures.ts`). Nothing stopped
a JavaScript number entering the valuation.

**Decision.**
- **Half-up (away from zero on a tie) everywhere.** 4/2/3 places as D-013; every stored money figure derives from the
  stored, rounded cost beside it (D-013). The mode is the one `Decimal.set` line in `money.ts`, so changing it later is
  a code change, not a migration.
- **One unit-cost rounder.** `roundUnitCost` is exported from `money.ts` and used by the replay, a late price entry,
  a correction's price comparison and `combineBalances`. (`money.test.ts`: `'1.00005'` → `'1.0001'`, `'-1.00005'` →
  `'-1.0001'`.)
- **No JavaScript numbers in the valuation.** The root `.eslintrc.cjs` bans `Number(`, `new Number(`, `parseFloat`,
  `parseInt` (bare and on `Number`) and `Math.round` in `apps/api/src/{valuation,movements,reports,dashboard}/**` and
  `packages/shared/src/money.ts`; the override spreads the cross-tenant selectors back in, because it replaces the base
  array. Its globs are package-relative, since each package's config extends the root one. Named exemption:
  `apps/api/src/reports/excel.renderer.ts` (exceljs numeric cells, D-033). One line-level exemption with its reason:
  `reports/pdf/report.template.ts`'s whole-count cell handed to `Intl`. `test/valuation-lint.test.ts` lints through the
  real config chain from both packages.
- **C5.** Negative stock from imported history stays an acknowledged exception (D-016, D-042); new negatives stay
  refused. A stock value can differ by cents from the sum of its movement values because each is rounded on its own
  (D-013). That is accepted, and explained: the stock valuation report's note (`valuationNote`, en and ar, in the PDF,
  the Excel file and on screen) and the Reports screen's help line (`reports:valuationHelp`).

**Consequences.**
- A reviewer no longer has to grep for a float in the valuation; the lint fails the build.
- Owner item (C1): the precision in D-013 stays to be confirmed by the owner.

## D-117 — Effective-dated plan prices, honoured quotes, and the 30-day notice (M15)

**Date:** 2026-12-14
**Status:** Decided (owner rulings O3, O4, O5; controller ruling C15; advisor addition A4; plan rulings P-e, P-g). Built on
`m15-checklists-11-14` (Task 1; Task 2 added the `billing:set-price` CLI). **Amends D-050** ("Prices come from
`plans`") **and D-067** (the price on each plan row).

**Context.** Audit-13 headlines 1 and 2. `db:release` runs the seed on every deploy and `seedPlans` upserted every
plan, so a price edited in the database went back to the code's `PLANS` at the next deploy: the database held the
prices in name only. And `BillingService.planEffect` re-quoted every invoice at payment from today's `plans` row, so a
price rise between a quote and its payment (an M-Pesa prompt approved late) recorded the money UNAPPLIED
(`PRICE_CHANGED`) and left the company unrenewed. Upgrades and seat or project prorations also read today's row
instead of the prices of the period they prorate.

**Decision.**
- **`plan_prices`** (migration `20261215100000_m15_plan_prices`): `id`, `planId → plans.id` (ON UPDATE CASCADE),
  `effectiveFrom timestamptz`, the four KES prices and the four USD display prices, `createdAt`, `createdBy`
  (`migration`, `seed`, `cli:<email>`); `UNIQUE(planId, effectiveFrom)`; every amount `>= 0`. Platform-global like
  `plans`: no RLS, `GLOBAL_MODELS`. `raseed_app` SELECT; `raseed_platform` SELECT and INSERT (the CLI); `raseed_auth`
  nothing. Append-only by grant (P-e): nobody but the owner updates or deletes, so a scheduled rise is cancelled by
  owner SQL from a runbook, not by the CLI. The migration copies each `plans` row's prices in at the epoch
  (`createdBy 'migration'`). The price columns on `plans` stay this release, unread by the new code, because the old
  container reads them during the pre-deploy window; M16 drops them.
- **The seed is create-only (C15).** `seedPlans` creates a missing plan and a missing epoch baseline price
  (`createdBy 'seed'`, `skipDuplicates` on the unique key) and updates nothing, so a deploy never puts the code prices
  back. Boot refuses when BASIC has no price row with `effectiveFrom <= now()` (`PrismaService.assertPlansSeeded`).
- **One reader: `PlanPricesService`.** `priceAt(planId, interval, at)` (tenant context required) and
  `companyPricesAt(at)` resolve with the pure `resolvePrice` (`pricing.ts`); `publicPricesAt(at)` is the latest row
  with `effectiveFrom <= at` per plan, with no company. `GET /billing/plans`, `GET /billing/summary`'s plan, the
  quotes, `planEffect`'s four price reads (SUBSCRIPTION, UPGRADE, EXTRA_SEAT, EXTRA_PROJECT), `changePlan`'s
  downgrade-or-upgrade comparison and `GET /public/plans` read it. Limits (`maxProjects`, `seatsPerProject`) stay on
  `plans`. `billingPlanSchema`'s shape is unchanged (A2).
- **Which date prices a charge (O5).** A new period: the prices in effect, for this company, on the period's start
  (`newPeriod(...).start`), so an annual subscriber keeps its price to the end of its period and the renewal pays the
  new one. A proration (upgrade, extra seat, extra project, and `changePlan`'s comparison): the prices in effect on the
  start of the period IN PROGRESS. That is `subscriptions."periodStartsAt"` (new column, backfilled as `periodEndsAt`
  minus one interval; written by every SUBSCRIPTION payment) once it has begun. After an early renewal it is the coming
  period's start, so the paid starts before it that have not all ended (the one in progress and any later one, after
  several early renewals) are kept in `subscriptions."earlierPeriodStarts"` (`timestamp[]`, ascending; migration
  `20261215120000_m15_earlier_period_starts`, fix round 2, replacing fix round 1's single
  `previousPeriodStartsAt`, which pointed two periods back after two early renewals). The proration date is the latest
  of these and `periodStartsAt` at or before now; now when none has begun (a trial). Each SUBSCRIPTION payment rebuilds
  the list (empty when the new period starts at once). The migration backfills it by the same rule (never a start
  before the trial's end, at most one start at or before now) and so also corrects fix round 1's backfill.
- **The 30-day notice, and the slide rule (O4, A4).** A row raises a price when any of its four KES amounts is above
  what the company would pay at that moment without it (`resolvePriceDetailed`: the same resolution over the older
  rows), never merely its plan predecessor row (fix round 1). So 10,000 → 12,000 (notice never sent) → 11,000 is a rise
  of 1,000 for a company still on 10,000 and needs its own notice; and a lower row dated before an earlier rise has
  slid in cannot reach the company before that rise does. A decrease applies at its `effectiveFrom`. A rise applies at
  its `effectiveFrom` to a company created at or after both that `effectiveFrom` and the row's `createdAt`
  (`exemptFromNotice`; FR-I1, final review: a company that signed up after the row was written but before it took
  effect saw the old price, since no plan list shows a row early; re-review N1: a row back-dated by a raw insert, its
  `effectiveFrom` in the past, exempts no company older than the insert); to any other company the rise applies only once that company's `PRICE_CHANGE` notice (`billing_notices`, Task 9) has a `sentAt`, and then from
  `max(effectiveFrom, sentAt + 30 days)` (`companyEffectiveFrom`). It is `sentAt`, not the reservation, that counts, so
  a failed or late sweep slides the date and can never shorten the notice. A notice with zero recipients counts as
  sent (P-g, owner to confirm). The CLI refuses a rise dated less than 30 days ahead (Task 2). The date a row reached
  the company (`effectiveForCompanyFrom`, which Task 9 dates notices with) is the first instant of the unbroken run,
  up to the charge date, in which it has priced that company (fix round 2): a lower row behind a rise that slid reaches
  the company with the rise, not on its own `effectiveFrom`.
- **The server stamps `createdAt` (Task 3).** For any role that is not a member of the table's owner role (so the
  platform role, the CLI's), a `BEFORE INSERT` trigger (`plan_prices_created_now`, migration
  `20261215130000_m15_movement_value_trigger`) sets `createdAt` to `now()`, so a stolen platform URL cannot back-date a
  row; a column-level grant was rejected because Prisma names `createdAt` in every insert. The notice exemption is
  keyed on the later of `effectiveFrom` and this stamped `createdAt` (FR-I1, re-review N1), so a row back-dated to a
  past `effectiveFrom` still owes every existing company its notice and prices none of them at once.
- **Honoured quotes (O5, A4).** Every quote stores the `plan_prices` row it used (`effect.priceId`; an upgrade also
  `fromPriceId`). `honourUntil(invoice)` is, for SUBSCRIPTION, the later of the period start it quoted and 7 days
  after the quote; for the other quoted kinds 7 days after the quote; null for a setup fee. The window is judged at
  the payment's `paidAt`, capped at now, and is inclusive (controller ruling, fix round 1): a manual payment entered
  late for money paid in time is honoured. An upgrade, seat or project invoice paid within its window is priced at its
  stored rows; outside it, at the period in progress. A SUBSCRIPTION paid within
  the window requires the amount at its quoted row, with seats and extra projects re-counted live as before (A3); if
  the live counts raised it, or the window has passed, it is re-priced at the prices in effect on the new period's
  start, and `PRICE_CHANGED { quoted, required }` stays for a genuinely stale quote. An open invoice from before this
  release (no `priceId`) is honoured at the row in effect when it was created, which is the baseline, so it keeps its
  amount.
- **An honoured renewal is not superseded (fix round 1).** `checkout` returns an open SUBSCRIPTION invoice for the
  same plan and interval when its amount equals the fresh quote (D-050 I3), and also when it is inside its honour
  window, its quoted prices with today's seats and extra projects still give its amount, and the fresh quote is higher
  (a rise since); a cheaper fresh quote still supersedes it. A seat or project quote no longer voids an open renewal
  inside its window (controller ruling: an add-on must not cancel a renewal the customer may be paying); an upgrade
  quote still voids it, because the renewal names the old plan. The two cannot both be paid, since each is priced
  against the subscription the other changes, so whichever of the spared renewal and the seat or project quote is
  applied first voids the other open one, in the same transaction (`INVOICE_VOIDED`, reason `SUPERSEDED`; controller
  ruling, fix round 2). A late payment of the voided one is recorded `UNAPPLIED INVOICE_NOT_OPEN`, as for any
  superseded quote, and nothing is applied twice.
- **`billing_notices`** (tenant, RLS forced, `TENANT_MODELS`, in `resetDb`): the billing email sent-log Task 9 writes.
  `kind` (CHECK: TRIAL_ENDING, RENEWAL_DUE_7, RENEWAL_DUE_1, GRACE_DAY, READ_ONLY, PRICE_CHANGE, PAYMENT_RECEIVED),
  `key`, `capDay date`, `planPriceId`, `reservedAt`, `sentAt`, `recipients`; `UNIQUE(companyId, kind, key)` and a
  partial `UNIQUE(companyId, capDay) WHERE capDay IS NOT NULL` (O6's one capped email a day; SQL only, Prisma cannot
  express it). `raseed_app` SELECT, INSERT and UPDATE of `sentAt` and `recipients` only; `raseed_auth` and
  `raseed_platform` nothing.

**Consequences.**
- Prices change only by adding `plan_prices` rows; the seed is a fresh-database starting list. HANDOVER §8 and audit
  gap 17 ("a deploy resets prices") are closed.
- Tests: `pricing.test.ts` (the slide rule with the 2027-01-01 notice and 2027-01-15 rise: old price at
  2027-01-30T23:59:59.999Z, new at 2027-01-31; no notice; a later company; a decrease; `honourUntil`),
  `plan-prices.service.test.ts`, `billing.e2e-spec.ts` "effective-dated prices" (Review Focus 1 both halves, annual,
  extra seat, a pre-release invoice), `seed.e2e-spec.ts` (create-only, fresh database), `plans-guard.e2e-spec.ts`,
  `public-plans.e2e-spec.ts`, `rls.e2e-spec.ts`, `platform-role.e2e-spec.ts`.
- The three edges first recorded here (predecessor comparison, prorations after an early renewal, a second Renew
  voiding an honoured invoice) are fixed in Task 1's fix round 1, above. Task 2's CLI also refuses a new row while an
  earlier rise for the plan awaits its notice (controller ruling).
- Owner item (controller ruling): O5's wording is kept, so an annual early renewal quoted before a noticed rise is
  honoured until its period starts, up to a year at the old price for an early annual payer.
- `docs/THREAT-MODEL.md` §8 records the price list's trust surface (the `raseed_platform` INSERT).
- **CLI (Task 2).** `pnpm --filter @raseed/api billing:set-price list | set --plan P --from YYYY-MM-DD [price flags]`
  (`apps/api/scripts/set-plan-price.ts`, through `PlatformDirectoryService.listPlanPrices` / `insertPlanPrice`, cross-tenant
  calls 21 and 22). `--from` is 00:00 Africa/Nairobi of that day; a field left out copies the row in effect at `--from`.
  It refuses a date before today, an increase (any KES price above the row in effect at `--from`, the same `raisesPrice`
  the resolver uses) dated less than 30 Nairobi calendar days ahead, annual KES not 10 x monthly without `--allow-non-10x`,
  a row that changes nothing, a second row for the plan and date, and ANY new row for a plan while a future-dated row
  for it exists (the platform role cannot see notices, so "awaiting notice" is read as "not yet effective"; rescheduling
  is owner SQL, `docs/runbooks/plan-prices.md`). The per-company notice slide is enforced at read time by `resolvePrice`,
  not by the CLI. Each run writes one `PLAN_PRICE_SCHEDULED` platform audit row (null admin id, `details.via = 'cli'`) and
  `createdBy = cli:<operator>` (`--by`, default the OS user). Test: `plan-prices-cli.e2e-spec.ts`.

---

## D-116 — Passkeys (WebAuthn) considered, deferred (M14)

**Date:** 2026-12-14
**Status:** Considered, deferred (controller ruling at M14 Task 13). Records checklist 08's "Passkeys (WebAuthn)
considered for a later version" (audit-08 item 35). Nothing is built.

**Context.** Passkeys would let a user sign in with the phone's screen lock instead of a password, and resist phishing
better than a password plus a TOTP code. M14 shipped optional TOTP with recovery codes for every tenant user (D-110,
owner ruling O1), which closes "a password alone takes over the account" for anyone who turns it on.

**Decision.** Not in this milestone. Revisit after the pilot's feedback on TOTP. Why not now:
- **Per-device enrolment.** A passkey lives on one device (or one platform's synced keychain). Raseed binds a session to
  one active device (D-005), site staff often move between phones, and low-end Android phones vary in authenticator
  support, so every device change would need a fresh enrolment.
- **No recovery story yet for shared phones.** Site staff share phones at a store; a passkey on a shared phone signs in
  whoever holds it, and a lost or wiped phone needs a fallback (a password, recovery codes or a manager reset) that
  has to be designed with the same care as D-110's.
- **Offline-first.** The PWA boots offline on a trusted device and never re-authenticates there; passkeys add nothing to
  that path, and the online sign-in already has TOTP.

**Consequences.**
- Cost: none now. Building it later is a new credential type (a WebAuthn table per user, registration and assertion
  routes, a server library, a browser flow per role, recovery and MANAGEMENT reset paths, and tests on real devices).
- Checklist 08's passkeys line is ticked as "considered" citing this entry.

---

## D-115 — The PDF render context is offline as well as routed; the API's CSP allows nothing; pinned images and install scripts (M14)

**Date:** 2026-12-14
**Status:** Decided (controller rulings M14-k and M14-l). Built on `m14-checklists-08-10` (Task 11, audit-10 items 9/44,
11, 20, 34 and 35). Amends D-033 (the PDF context) and the web image of the M7 deployment entry (`caddy:2-alpine`).

**Context.** The PDF renderer's network guard was believed to be the `page.route` handler that aborts everything but
`data:` URLs, and the only test drove it on a fake browser. A real-Chromium test (`apps/api/test/pdf-ssrf.e2e-spec.ts`)
routes the browser through a local proxy tap, so a request to any host (169.254.169.254 included) is seen. It renders
17 element variants and 4 requests nested in `data:` and `srcdoc` documents. A positive control renders each
unguarded and requires the tap to see every request, both nested requests included.
- **The route alone let `<link rel=prefetch>` out.** Chromium sends it without asking the route.
- **Offline alone (route removed) let `<iframe>`, `<object>` and `<embed>` load** their frames.
- **Both together stop every variant**, the nested ones included.
- **`data:` URLs never reach `page.route`.** A route that aborts everything still lets the bundled font load, so the
  route's `data:` exception is not what keeps the font.

Not exploitable before the change: the template escapes every user value, so no user text becomes an element. It
was a gap in the defence-in-depth layer.

**Decision.**
- **Two network guards.** `BrowserPool` renders in `newContext({ javaScriptEnabled: false, offline: true })` and keeps
  the route.
  - Which guard covers which case is Chromium's behaviour and may change with a Playwright bump. The SSRF spec is the
    signal: it fails if either guard stops covering its share.
  - Template escaping stays the first layer.
  - The spec also checks that the PDF still embeds the bundled font (`/BaseFont /…+IBMPlexSansArabic`).
  - Rejected: a CSP `<meta>` injected into the HTML. It also stopped the prefetch, but it edits the caller's
    document, and `setContent` has no response to carry a header.
- **The API's helmet CSP is `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`**, with
  `useDefaults: false`, plus `X-Frame-Options: DENY`.
  - The API serves JSON and attachments only. The web downloads them with fetch into a blob, and frames none.
  - helmet's merged defaults (`script-src 'self'`, `style-src … 'unsafe-inline'`, …) would only loosen a policy that
    has nothing to allow.
  - helmet's other defaults are unchanged. HSTS is 1 year with includeSubDomains and no preload (an owner item).
  - The web origin's CSP is Caddy's, unchanged.
- **The Caddy image is pinned to `caddy:2.11.9-alpine`**, the release `caddy:2-alpine` resolved to on 2026-12-14
  (same digest). Dependabot's docker ecosystem watches `/apps/api`, `/apps/web` and `/docker/ops`: monthly, grouped,
  majors held.
- **Node base image: a manual bump.** Both app Dockerfiles take the node base from `ARG NODE_IMAGE=…` /
  `FROM ${NODE_IMAGE}`, and Dependabot's docker updater may not follow an `ARG` default. Check its first monthly run;
  until it proposes a node bump, bump `NODE_IMAGE` by hand.
- **Install scripts are an allowlist.** The root `package.json` sets `pnpm.onlyBuiltDependencies` to `@prisma/client`,
  `@prisma/engines`, `argon2`, `esbuild` and `prisma`.
  - These are exactly the locked packages whose scripts do work.
  - `@nestjs/core` is excluded on purpose: its postinstall is a donation banner. The install prints "build scripts
    that were ignored: @nestjs/core".
  - A new package that needs its script is added only after the new-dependency review (AGENT-HANDOVER section 4).
- **The Playwright pins move together.** `apps/api/test/playwright-version.test.ts` fails unless these three agree:
  - the `npx -y playwright-core@…` line in `apps/api/Dockerfile`;
  - the API's `playwright-core`;
  - the root `@playwright/test`.

  Dependabot now proposes their minors and patches as one `playwright` group (majors stay held). Its PR stays red
  until the Dockerfile line is edited by hand.

**Consequences.**
- A Playwright bump that changes request handling shows up as a failing SSRF spec, not as a silent leak.
- A grouped Dependabot playwright PR needs a one-line Dockerfile edit before it merges.
- The npm Dependabot entry allows 3 open PRs, one per group.

---

## D-114 — The company lock is `SELECT … FOR NO KEY UPDATE` on the company row, not `FOR UPDATE` (M14)

**Date:** 2026-12-14
**Status:** Decided. It records a choice that was already built (`EntitlementsService.lockCompany`, before M14) and
that checklist 09 ("`SELECT ... FOR UPDATE` on the company row") and the earlier decisions describe only as "the
company lock". M14 Task 3 proved it at the checklist's shape. Recorded on `m14-checklists-08-10` (Task 13, from
audit-09).

**Context.** Plan and seat limits are read-then-decide: count the active projects or the seat holders, compare with
the plan, then insert. Two requests that both read before either inserts would both pass. The checklist asks for
`SELECT ... FOR UPDATE` on the company row, held for the rest of the request's transaction, so the second check waits
for the first to commit and then counts its row.

But nearly every tenant row has a composite foreign key to `companies` (D-014). Postgres takes `FOR KEY SHARE` on the
referenced company row for each insert or key update of such a row, and `FOR KEY SHARE` conflicts with `FOR UPDATE`.
Under `FOR UPDATE`, every movement, audit row, sync command or item written by anyone in the company would queue
behind a limit check, and an insert made before the lock in the same company (an insert-before-assert ordering
mistake) becomes a deadlock.

**Decision.**
- `apps/api/src/entitlements/entitlements.service.ts` `lockCompany()` runs
  `SELECT "id" FROM "companies" WHERE "id" = <current company> FOR NO KEY UPDATE` inside the caller's tenant
  transaction. `FOR NO KEY UPDATE` conflicts with itself and with `FOR UPDATE`, so two lock holders still serialise,
  but it does not conflict with `FOR KEY SHARE`, so foreign-key inserts that reference the company are not blocked.
- It fails closed: RLS scopes the statement, so a missing or forged context selects no row, and anything other than
  exactly one row is `TENANT_CONTEXT_MISSING` (500). A missing lock never reads as a taken one.
- **What it serialises.** Every caller that must decide from company-wide state:
  - the limit checks `assertCanAddProject`, `assertCanAddSeat`, `assertExtraSeatsFit` and `downgradeFit`
    (`EntitlementsService`);
  - `UsersService.update` (it takes the lock first and reads after it: the last-MANAGEMENT guard, home-project moves);
  - `ProjectsService.archive` (company lock, then `FOR UPDATE` on the project row: that mode is the one that waits for
    a transfer dispatch's `FOR KEY SHARE` on the project, which is why the project row lock is the stronger one);
  - `CompanyService.update`, `CustomFieldsService.create`;
  - billing: `BillingService.applyPayment`, `recordSetupFee`, `voidOpenInvoices` and `locked()` (checkout, upgrade,
    extra seats, plan change, cancel, export request), and `PaymentsService.pay` (attempt numbering).
- **Lock order.** Subscription row, then company row (D-052: `current()` before `lockCompany()`), then a project row.
  D-052 set this order (its Task 4 review for `applyPayment`, its I4 follow-up for `BillingService.locked()`), and
  `applyPayment`'s doc comment forbids taking the company lock before calling it. Each caller was not re-traced for
  M14.
- It is re-entrant within a transaction (taking it twice is a no-op) and is released only at commit or rollback.

**Consequences.**
- Movement writes, sync commands, imports and audit rows never wait on a limit check, billing action or settings
  change.
- Everything in the list above runs one at a time per company. A burst of user creations or billing actions queues;
  each waiter holds a pooled connection while it waits. Ten parked `POST /users` need ten connections, so the e2e
  `TEST_DATABASE_URL` runs with `connection_limit=15` (`.env.example`, both e2e jobs in `ci.yml`, M14 Task 3).
- A future check that is read-then-decide on company-wide state must call `lockCompany()` before its read, and must
  keep the order above. A plain `UPDATE` of a `companies` column that is not a key takes the same lock mode
  implicitly, so it serialises with these callers too; a key change or a `DELETE` of a company takes `FOR UPDATE` and
  waits for all of them.
- Tests: `apps/api/test/entitlements.lock.e2e-spec.ts` "serialises two concurrent limit checks on the same company"
  (and the seat check takes the same lock); `apps/api/test/users.e2e-spec.ts` "10 parallel adds at seat 2 of 3 give
  exactly 1 success" (with `lockCompany` removed from `assertCanAddSeat` it fails with ten 201s);
  `entitlements.limits.e2e-spec.ts` (five parallel creates with one slot left); `projects.e2e-spec.ts`. The parked
  requests use `apps/api/test/helpers/company-lock.ts`, which holds the row with `FOR UPDATE` from outside.

---

## D-113 — argon2id cost is env-tunable at OWASP's minimum and upgraded at sign-in; no progressive delay; one rule for typed phones; archived-project users keep read-only sign-in (M14)

**Date:** 2026-12-14
**Status:** Decided (controller rulings M14-a, M14-b and M14-c; owner ruling O5). Built on `m14-checklists-08-10`
(Task 12, audit-08 items 1, 2, 7, 9, 11 and 41; audit-09 T-09e). Amends checklist 08's "argon2id tuned to roughly 250 to
500 ms" line to "OWASP minimum, production time logged".

**Context.** The argon2id parameters were constants (19 MiB, t=2, p=1: OWASP's minimum), about 15 to 20 ms per hash on
the dev workstation, so roughly a tenth of the checklist's target. A stored hash could never move to a higher cost. The
login form takes an email or a phone, but the phone was matched exactly, so `+254 712 345 678` or `00254712345678`
failed with INVALID_CREDENTIALS. The login schema also held the typed password to the 12-character signup rule, so a
password saved before that rule got a 422 instead of being compared.

**Decision.**
- **M14-a, argon2 cost.**
  - `ARGON2_MEMORY_KIB` (default and floor 19456, max 262144) and `ARGON2_TIME_COST` (default and floor 2, max 10) are
    validated at boot (`config/env.ts`), so a value below OWASP's minimum stops the API. Parallelism stays 1.
  - `PasswordService` reads them on each hash, through `argon2Params()`, which validates only those two fields. The
    operator CLIs that build the service with `new` get the same rule without the rest of the API's environment.
  - **Upgrade on sign-in.** `AuthService.login` calls `needsRehash` once, after the password verified and the account
    proved active, and before the MFA branch. Both the plain sign-in and the password step of an enrolled user upgrade.
    - An unknown identifier, a wrong password and a deactivated account never reach it, so their timing is unchanged.
    - The write is a separate tenant write, compare-and-set on the old hash (`updateMany where { id, passwordHash }`).
      A password changed or reset in between is never overwritten with the old one.
    - It never touches `sessionVersion`, so the MFA challenge (bound to `sv`) stays valid.
    - It is best effort: a failure is logged with the user id only, and the sign-in goes on.
  - **`needsRehash` upgrades only.** It is true for fewer KiB or passes, an older argon2 version, or a type other than
    argon2id. A hash stronger than the current setting is kept, so lowering the env (still above the floor) never
    weakens stored hashes. argon2's own `needsRehash` flags any difference, so it is not used.
  - **Boot line.** `PasswordService.onModuleInit` logs `argon2id m=<KiB> KiB t=<passes> p=1: one hash took <n> ms`.
    That one hash is the dummy hash that unknown-identifier logins verify against, so boot pays nothing extra. A
    failure there warns and never stops boot; the dummy hash is retried at first use.
  - **Left alone, deliberately.**
    - Change-password and reset-password already write a fresh hash at the current cost.
    - `MfaService.checkPassword` (TOTP enrol and disable) is a step-up check inside a signed-in session, not a
      sign-in; the next sign-in upgrades.
    - Platform-admin login is not rehashed. It would add a 21st cross-tenant platform write for one or two accounts.
      `platform:reset-mfa --password-stdin` rewrites an admin's hash at the current cost.
- **M14-b, progressive delay: not built.** The fixed per-account lock (10 failures per 15 minutes, D-109/M10-d) plus the
  O2 lockout email is the control. Escalating windows make "keep someone locked out" easier for an attacker who only
  knows the identifier. The cost is an attacker's 40 guesses an hour per account.
- **M14-c, typed phones.** `normalizeLoginIdentifier` (`packages/shared`) is the one rule:
  - An email (anything with `@`) is trimmed and lowercased.
  - Anything else has spaces, dashes, dots and parentheses removed, and a leading `00` becomes `+`.
  - A national number (`07…`) is not guessed into a country: there is no company at login to take one from. It stays
    as typed and gets the generic 401. The login field's hint (en and ar) says to start with the country code.
  - `loginSchema.identifier` uses it. `phoneField` (signup, user create, the `tenant:reset-mfa` CLI's `--phone`) uses
    it before the E.164 check, so a number is stored exactly as login will look it up.
  - Forgot-password is email only and is unchanged.
  - The per-account lock keys an unknown identifier on the normalised value, so the typed variants of one number share
    one budget.
- **Login password `min(1).max(128)`** (audit-08 item 2). It is only compared, so any non-empty password up to the argon2
  input cap reaches the 401 path. The 12-character rule stays on every password that is set.
- **O5, archived-project users keep read-only sign-in.** This is the current behaviour (`UsersService` docblock,
  HANDOVER §5.5). Users homed in an ARCHIVED project sign in and read; every write refuses them through the archived
  check, and the offline scope narrows to ACTIVE projects. Checklist 08's "users of archived projects cannot log in" is
  amended to this.

**Consequences.**
- Raising the cost is an env change on Railway; the boot line shows the price. Each user's hash moves up at their next
  sign-in, at one extra hash and one small write, once. Memory per concurrent sign-in grows with `ARGON2_MEMORY_KIB`.
- Raising the cost opens a temporary enumeration-timing gap. An unknown identifier verifies against the dummy hash at
  the new cost, while a known account still holding a weaker hash verifies faster. The gap closes for each account at
  its next sign-in.
- If the compare-and-set matches nothing (the password changed during the sign-in), the API logs a warning with the user
  id only, and the newer hash stands.
- A user who types `07…` still fails sign-in; the hint tells them the form.
- Tests:
  - `password.service.test.ts`: env parameters, the floor, upgrade-only `needsRehash`, the boot line, and a boot that
    survives a failed hash.
  - `env.test.ts`.
  - `auth.e2e-spec.ts`:
    - A weak hash signs in and is upgraded, with exactly one `sessionVersion` bump.
    - A wrong password or a deactivated account leaves it untouched.
    - The MFA password step upgrades it and the challenge still verifies.
    - The spaced, `00` and parenthesised phone forms sign in; `07…` is the generic 401.
    - A spaced signup phone is stored as E.164.
    - A short stored password signs in.
  - Shared `auth.test.ts`.
  - `Login.test.tsx` and `Users.test.tsx` (the STORES_MANAGER "View only" note, T-09e).
  - The browser check `e2e/auth-session.spec.ts` "no token in localStorage or sessionStorage after sign-in and
    refresh" (audit-08 item 41). It reads localStorage, sessionStorage and every IndexedDB store.

---

## D-112 — Import uploads are inflated and counted before exceljs loads them; at most 200 columns in any sheet (M14)

**Date:** 2026-12-14
**Status:** Decided (controller ruling M14-j). Built on `m14-checklists-08-10` (Task 10, audit-10 item 14). Closes
`docs/M4B-CLOSEOUT.md` known gap A2 (the zip-expansion memory gap) and amends D-039's upload checks.

**Context.** The 5 MB upload cap (D-039) bounded the bytes on the wire, not what they expand to: exceljs (through
JSZip) inflated every entry of the zip into memory before a row was counted, so a few kilobytes could expand to
gigabytes before `IMPORT_TOO_LARGE` could refuse anything. The sizes in a zip's headers are written by the sender, so a
check on them alone is no check. And `loadWorkbook` walked `ws.columnCount` (up to 16,384) cells for every row.

**Decision.**
- **Counted on the bytes actually inflated, before exceljs sees the buffer.** `checkZipLimits`
  (`apps/api/src/imports/workbook/zip-limits.ts`) walks the zip and streams every entry through node's
  `zlib.createInflateRaw`, counting and discarding the output, and destroys the stream at the first breach. No new
  dependency. A stored (method 0) entry counts its real bytes. Refused with the existing `IMPORT_TOO_LARGE` (422) and
  a `details.reason`:
  - `INFLATED_SIZE` `{ maxBytes }`: more than 50 MiB (`IMPORT_MAX_INFLATED_BYTES`, 52,428,800) inflated in all,
    across entries (the running total is checked on every chunk, so one large entry stops inside itself);
  - `COMPRESSION_RATIO` `{ maxRatio }`: an entry past 1 MiB inflated at more than 100:1 to its compressed size;
  - `ZIP_ENTRIES` `{ max }`: more than 10,000 central-directory entries, refused before anything is inflated. The
    ruling names no entry cap; the dispatch asked for a too-many-entries refusal, so the number is this task's
    choice: a workbook has tens of entries, and the 5 MB cap alone allows about 69,000 empty ones.
  - Precedence: entries, then entry by entry in central-directory order, the total before the ratio on each chunk.
- **The walk mirrors JSZip 3.10 (exceljs's zip reader)**, so every byte exceljs would inflate is counted first: the
  last end-of-central-directory signature; zip64 records when its fields are saturated; the central directory walked
  by signature, not by its declared count; sizes and offsets from the central directory (zip64 extra field
  included), and the data after the LOCAL header's name and extra field. Shapes it does not mirror are
  `IMPORT_FILE_INVALID`, never passed on unchecked: bytes before the zip (JSZip shifts every offset), encryption, a
  method other than stored or deflate, a range past the buffer, two entries whose ranges overlap, a deflate stream
  that does not inflate.
- **Columns: at most 200 in any sheet** (`IMPORT_MAX_COLUMNS`), checked after the load and before the header and row
  loops: `IMPORT_TOO_LARGE` `{ reason: 'COLUMNS', columns, max }`. Every worksheet counts, as the ruling says, not
  only the first (the one read). The count is exceljs's `columnCount`: the widest row that holds a value, so a
  formatted empty cell past column 200 in such a row counts (a row with no value is skipped by exceljs). The web
  message says to delete empty formatted columns too.
- **The row cap is unchanged** (`{ rows, max }`, no `reason`). The web names each reason (`imports.form.tooManyColumns`,
  `imports.form.tooMuchData`, en and ar) instead of falling back to the row-cap text. No new error code.

**Consequences.**
- A legitimate workbook past the caps has to be split. Measured on exceljs-written files the worst entry ratio is
  10-13:1; 5,000 rows x 200 columns of mixed values inflate to about 29 MB. The largest that could pass the 5 MB cap
  (5,000 x 200 distinct strings, about 61 MB inflated) is already over 5 MB on the wire.
- Every upload is inflated twice (once counted, once by exceljs): about 1.5 MB more inflation for a 5,000-row file.
- Fixtures shaped like other writers' (data descriptors with and without the signature, stored entries, folder
  entries, local-only extra fields, zip64 records) load the same rows as the exceljs original
  (`read-workbook-limits.test.ts`, built by `test/helpers/zip.ts`, not by real Excel, LibreOffice or Google Sheets
  saves: none is in the repo).
- exceljs still builds the whole workbook in memory, now from at most 50 MiB of XML. Its heap cost for a worst-case
  sheet (50 MiB of minimal cells) was not measured (the machine had no memory to spare), so whether a streaming reader
  is still worth having is open, not settled.
- Entries whose ranges overlap are `IMPORT_FILE_INVALID` (fix round 1): otherwise thousands of central records could
  point at one local header whose data inflates to nothing, passing every cap while the walk spends minutes of
  threadpool time on one upload.

## D-111 — Per-user and per-company rate limits on signed-in routes, and one PDF render per company; rendering stays in the request (M14)

**Date:** 2026-12-14
**Status:** Decided (controller ruling M14-i). Built on `m14-checklists-08-10` (Task 9, audit-10 items 10, 24 and 26).
Amends D-033 (the PDF semaphore) and extends D-008/D-085 (the per-IP auth buckets, unchanged).

**Context.** Only the pre-authentication routes were limited (per IP, D-008, D-085) plus the per-account sign-in lock
(D-086). A signed-in user, or a script with a stolen token, could call any route, sync, import or export without limit,
and one company printing PDFs could hold both Chromium slots, so every other company got 503 `EXPORT_FAILED` after the
20 s queue wait. The audit's design traps: a global `ThrottlerGuard` would put every route under the login bucket
(every route under that guard is counted by every named throttler it does not skip); routes already under
`ThrottlerGuard` must not be counted twice by the same bucket; a per-user key needs `req.auth` first; `/auth/refresh`
stays unlimited (D-085).

**Decision.**
- **A second guard class, its own buckets.** `UserThrottlerGuard` (`src/common/user-throttler.guard.ts`) extends
  `ThrottlerGuard` with its own throttler list (`src/common/throttle/tenant-throttle.ts`), not the module's. The
  route-level `ThrottlerGuard` on the auth routes still reads only login, signup, public and verify; the new guard
  reads only `user`, `sync`, `import` and `export`. It is an `APP_GUARD` built by a factory (the parent's constructor
  injects the module's options), registered right after `JwtAuthGuard` and before `RolesGuard`, so `req.auth` is set
  and a refused (403) call is counted too.
- **Who is counted.** Only a request with `req.auth` (a signed-in tenant token). Every `@Public` route (sign-in,
  signup, password reset, `/auth/refresh`, health, the payment webhooks, the platform console) is passed untouched;
  refresh, health and the webhooks also carry `@SkipThrottle(SKIP_TENANT_THROTTLERS)` where they are declared.
  `POST /auth/logout` is signed in but carries the same skip (controller ruling, fix round 1): signing out always works.
- **Revoked tokens still spend.** The guard runs before `TenantTransactionInterceptor` checks `sessionVersion` and the
  device, so a token whose session was revoked or replaced still spends its user's bucket until it expires. Accepted:
  the access token lives at most 15 minutes, and it can only exhaust its own user's budget.
- **Limits** (env, with defaults; TTLs in seconds; same store and semantics as D-085: the limit is the count that
  succeeds, every request counts; the N+1th is 429 `RATE_LIMITED`, and the bucket then stays blocked for one full
  TTL from that refused hit (the throttler's `blockDuration` defaults to the TTL), not merely until the window ends):

  | Bucket | Routes | Key | Default |
  |---|---|---|---|
  | `user` (`USER_RATE_*`) | every signed-in tenant route | user id (`auth.sub`) | 600 / 60 s |
  | `sync` (`SYNC_RATE_*`) | `/sync/*` | user id | 60 / 60 s |
  | `import` (`IMPORT_RATE_*`) | `POST /imports`, `POST /imports/:id/commit` | user id | 20 / 600 s |
  | `export` (`EXPORT_RATE_*`) | every `.pdf` and `.xlsx` download (reports, item card, import template and issues) | company id (`auth.cid`) | 30 / 60 s |

  `sync`, `import` and `export` are opt-in per route (`@TenantRateLimit(...)`); an e2e inventory fails if a tenant
  `.pdf`/`.xlsx` route, a `/sync/*` route or the import upload/commit is not on its bucket, or another route is.
- **Keys, never the IP.** The bucket key is the bucket name and the user (or company) id, not the route: `user` is one
  budget across every route, and a company's PDF and Excel downloads share one `export` budget. The IP is never part
  of it: a site office's phones share one NAT address, and two users behind it have two buckets.
- **Counted by two buckets on purpose.** `/me/mfa/*` and `POST /auth/change-password` are signed-in routes already on
  the per-IP `login` bucket; they are counted there and in `user`. Two different buckets, so nothing is counted twice
  by one bucket. An enrolled user's sign-in costs 2 of the default 10-a-minute per-IP `login` allowance
  (`POST /auth/login`, then `POST /auth/mfa/verify`), so one office behind a NAT gets about 5 two-step sign-ins a minute
  before a 429; raise `AUTH_LOGIN_RATE_LIMIT` if a shared office sees 429 at shift start (final review, Minor 2).
- **Sync clients.** A 429 refuses the batch as a whole and the web client keeps it queued, unnarrowed, and retries
  later (`apps/web/src/offline/sync.ts` treats 408 and 429 as transient), so the limit loses no offline work.
- **One PDF render per company.** `BrowserPool` keeps its 2 slots and gives any one company at most 1
  (`PdfLimits.perCompany()`). A company's second render **waits** for its own slot, bounded by the existing queue wait
  (20 s, then 503 `EXPORT_FAILED`); a freed slot goes to the longest waiter whose company is not already rendering, so
  another company is never stuck behind it. `PdfRenderer.prepare` captures the company id inside the request's tenant
  context (the render itself runs after the commit, outside it).
- **Rendering stays in the request, not a job queue.** Checklist 10 item 10 asks for a job queue. At this scale the
  in-request render is kept: inputs are bounded (`REPORT_MAX_ROWS`), the render runs after the commit and holds no DB
  connection (D-033), each render has a 20 s budget and a wedged Chromium is killed, and the per-company slot plus the
  `export` bucket stop one tenant from starving the others. A background queue (and a download link) is deferred until
  renders get longer or instances many.

**Consequences.**
- **The auth pool now serves every signed-in request.** The store writes through `unsafeCrossTenantAuth`
  (`raseed_auth`, `AUTH_DATABASE_URL`), which until now served only sign-in and signup. **Owner release step:** raise
  production's `AUTH_DATABASE_URL` `connection_limit` from 5 to 10 before this release (`docs/DEPLOY-RAILWAY.md`). A
  throttle-store failure (pool exhausted, database error) fails CLOSED, deliberately: the request answers 500 rather
  than going on unlimited (the auth buckets share the store, and so the behaviour).
- Every signed-in request now does one or two extra upserts in `rate_limit_buckets` (one for `user`, one more on a
  `sync`/`import`/`export` route). The M13 load harness (`pnpm --filter @raseed/api test:perf`, concurrency 10, same
  machine) measured p95 before / after: movement save 71 / 73 ms, sync batch of 5 281 / 276 ms, item card 1,867 /
  1,850 ms, dashboard 481 / 378 ms: within run-to-run noise.
- Too tight for a heavy user is an env change (no deploy of code). The test suites raise every limit
  (`apps/api/test/setup-env.ts`, `playwright.config.ts`, `.env.test.example`) with the guard still running;
  `test/tenant-throttle.e2e-spec.ts` lowers them per case and proves each 429.
- The response carries `X-RateLimit-*-user` (and `-sync`/`-import`/`-export`) headers, as the auth buckets do.

---

## D-110 — Tenant users may turn on two-step sign-in (TOTP), with recovery codes, a MANAGEMENT reset and an operator CLI (M14)

**Date:** 2026-12-14
**Status:** Decided (owner ruling O1, controller ruling M14-g). **Amends Ruling M10-a (D-088)**: tenant-user 2FA is no
longer deferred; gap 7 is closed for tenants too. Built on `m14-checklists-08-10` (Task 7, audit-08 items 33 and 34;
migration `20261214110000_m14_tenant_mfa`). The web side is Task 8.

**Context.** D-088 made TOTP mandatory for the two platform admins and deferred it for tenant users, so a tenant account
could be taken over by its password alone. O1: optional TOTP for every tenant user, with recovery codes; a MANAGEMENT
user can reset another user's lost authenticator; offline sign-in keeps working on a device that already signed in.

**Decision.**
- **Optional, every role.** Nobody is forced to enrol. `GET /me` reports `mfaEnrolled` (the web nudges MANAGEMENT).
  `GET /users` reports each user's `mfaEnrolled` to a MANAGEMENT caller only (as D-109's last sign-in), so the reset
  action shows only where it applies.
- **Storage.** A separate tenant table `user_mfa` (one row per user, `companyId` NOT NULL, composite FK to
  `users (companyId, id)` per D-014, ENABLE + FORCE RLS `tenant_isolation`, `raseed_app` SELECT/INSERT/UPDATE/DELETE,
  **no `raseed_auth` grant**), so the pre-authentication role never reads a secret. The password step reads only
  `users."mfaEnabled"`. Lock order in any transaction that writes both: `user_mfa`, then `users`.
- **Shared code.** The pure TOTP, crypto and recovery-code helpers moved from `platform/mfa` to `common/mfa`, so `auth`
  does not import `platform`. `otpauthUri` takes an issuer (`Raseed` for tenants, `Raseed Platform` unchanged).
- **Key (`TENANT_MFA_KEY`).** Its own key, base64 of 32 bytes, required in production by the boot guard (D-058) with the
  platform key's rules (no dev placeholder, exactly 32 bytes) and it must differ from `PLATFORM_MFA_KEY`. The blob is
  `v2.<kid>.<iv>.<tag>.<ct>`: the key id is the first 8 base64url characters of sha256("raseed-mfa-kid" + key) and the
  user id is bound as AES-GCM additional data (a blob copied to another user does not decrypt). An optional
  `TENANT_MFA_KEY_PREVIOUS` is accepted on read, and a secret read under it is written back under the current key at
  the user's next successful code. **Rotation needs no mass reset** (`credential-rotation.md`). Outside production a
  missing key answers `INTERNAL` on the MFA routes, as the platform's does.
- **Password step (`POST /auth/login`).** Unchanged up to the `ACCOUNT_INACTIVE` check. For an enrolled user it then
  **writes nothing** (no `sessionVersion` bump, no device binding, no lock clear, no `USER_LOGGED_IN`, no cookie), so a
  password alone cannot sign the real device out, and answers **401 `MFA_REQUIRED` with `details.mfaToken`**. A 401 makes
  an old cached bundle fail closed with a generic error instead of mis-reading a 200 with no token; only users who
  enrolled from a new bundle can meet it, so no `CLIENT_LEVEL` bump.
- **Challenge.** `TokenService.signMfa`: HS256 with `JWT_ACCESS_SECRET`, issuer `raseed-api` (`TOKEN_ISSUER`, D-108), audience `raseed-tenant-mfa`,
  `typ: 'mfa'`, 5 minutes, claims `{ sub, cid, sv, did }`. `verifyAccess` already checks `typ` and the access audience
  positively, so a challenge is not a bearer token; `verifyMfa` checks both the other way round.
- **Verify (`POST /auth/mfa/verify`).** Public, login-throttled, and same-origin checked like refresh (403
  `CSRF_REJECTED`: it sets the refresh cookie). Body `{ mfaToken, code }` or `{ mfaToken, recoveryCode }`, exactly one.
  It reads the user in the challenge's company (an ordinary tenant context), spends one unit of the per-account budget,
  checks the code, then in **one transaction** claims the TOTP step (or removes the recovery code) and binds the session
  with a **compare-and-set** on `sessionVersion = claims.sv`, `active`, `mfaEnabled`. Of two verifies on one challenge,
  whatever codes they carry, exactly one signs in; the loser's spend rolls back with it. **The challenge is single use**,
  which closes for tenants the platform's "the verify token is reusable for 5 minutes" gap (D-088). The answer is
  login's, plus `recoveryCodesRemaining` after a recovery code. After the commit: the lock is cleared, `USER_LOGGED_IN`
  carries `after.mfa: 'totp' | 'recovery'`, and `USER_RECOVERY_CODE_USED` `{ remaining }`. A wrong code is 401
  `MFA_INVALID_CODE` and `USER_MFA_FAILED` (not awaited, as D-109's failures); a dead challenge is 401 `MFA_TOKEN_INVALID`.
- **One budget.** Password and code guesses (at sign-in, on `/me/mfa`, and the current password of
  `POST /auth/change-password`, which reserves before it verifies like login: a stolen session is no longer an
  unbudgeted password oracle; amends D-086. **Amends M10-d's "a password change clears the lock":** a correct change
  still clears the count, but once the account is locked change-password answers 429 like login; the ways past a lock
  are the forgot-password link and a MANAGEMENT reset) share the per-account budget (D-086, R10):
  10 per 15 minutes. A lock tripped by a code emails and audits as D-109's. A completed sign-in, a right code on a
  `/me/mfa` route (the caller already holds a session and the authenticator), or a MANAGEMENT or CLI reset clears it;
  the password step alone never does.
- **`completeLogin`.** The password-only login and the verify step share one tail: bind the session, clear the lock,
  write `USER_LOGGED_IN`, issue. **Order change:** the lock clear now runs after the session is bound and is
  best-effort (logged, not thrown), as after a password change; before, it ran first and a store fault failed the login.
- **mustChangePassword comes after the code.** Password, then code, then the forced-change screen. The `/me/mfa` routes
  stay outside the password gate's four routes.
- **Self-service (`/me/mfa`, every role, `@AllowWhenReadOnly`, `@ManualTenantTransaction`, login-throttled).**
  `enroll/start` (a pending secret; 409 `MFA_ALREADY_ENROLLED` when on), `enroll/confirm { currentPassword, code }`
  (ten recovery codes shown once; 409 `MFA_NOT_ENROLLED` with nothing pending; the password so that a stolen access
  token alone cannot bind an attacker's authenticator, Task 7 fix round 1), `disable { currentPassword, code }` and
  `recovery-codes { code }`. Each code check spends the per-account budget and claims the TOTP step, so the code that
  just signed the user in cannot also turn MFA off. Enrolling and disabling keep the calling session. Audited
  `USER_MFA_ENROLLED`, `USER_MFA_DISABLED`, `USER_RECOVERY_CODES_REGENERATED`.
- **Lost authenticator.** A recovery code; or **`POST /users/:id/mfa/reset` (MANAGEMENT)**, which refuses oneself (409
  `CANNOT_RESET_OWN_MFA`), and in one transaction deletes the `user_mfa` row, clears `mfaEnabled`, bumps
  `sessionVersion` (the phone may be in someone else's hands; every session and pending challenge dies) and writes
  `USER_MFA_RESET`; then clears the lock and emails the user (fire-and-forget, EN/AR `mfaResetEmail`). The sole
  MANAGEMENT user's own lost phone goes to the operator: **`tenant:reset-mfa --company <uuid> --email <email>`** (or
  `--phone <+E.164>` for a phone-only owner, exactly one of the two)
  (`dist/scripts/reset-tenant-mfa.js` in the image). It takes the company explicitly and runs as an ordinary system
  tenant context under RLS (no cross-tenant client), writes `USER_MFA_RESET` with a null actor and `via: 'cli'`, bumps
  `sessionVersion` and clears the lock. The password is not touched and no email is sent (the operator is already in
  contact). Runbook: `docs/runbooks/platform-mfa.md`.
- **A forgot-password reset keeps TOTP.** The link proves the mailbox, not the second factor.
- **Offline.** Nothing to gate: a device holds a snapshot only after a full online sign-in, which now includes the code.
  `POST /auth/refresh` never asks for a code. **No "remember this device"**: the device id is not a secret.
- **Error codes.** The platform's `MFA_INVALID_CODE` and `MFA_TOKEN_INVALID` are reused (append-only codes; same
  meaning). New: `MFA_REQUIRED`, `MFA_NOT_ENROLLED`, `MFA_ALREADY_ENROLLED`, `CANNOT_RESET_OWN_MFA`.

**Consequences.**
- **Owner release step: set `TENANT_MFA_KEY` on the Railway `api` service BEFORE this release** (`openssl rand -base64 32`,
  a copy in `out/railway/tenant-mfa-key.txt`), or the boot guard stops the deploy.
- Losing `TENANT_MFA_KEY` (not rotating it) makes every tenant authenticator unreadable: those users sign in with a
  recovery code, or a manager resets them. Keep it like the age key.
- A user who loses both the phone and the recovery codes, and is the company's only MANAGEMENT user, needs the operator.
- The challenge and the verify step add one short read and one transaction to an enrolled user's sign-in.

## D-109 — Tenant sign-ins are audited, failures and lockouts included; the lock emails the user; MANAGEMENT sees the last sign-in device (M14)

**Date:** 2026-12-14
**Status:** Decided (owner rulings O2 and O6). **Amends D-009, D-086 and D-087.** Built on `m14-checklists-08-10`
(Task 6, audit-08 items 9, 10, 22 and Task A; migration `20261214100000_m14_last_sign_in`).

**Context.** D-009 audited a tenant sign-in only when it succeeded, and a test pinned "no row for a refused login".
D-086's lock did not tell the user (its Consequences said so). D-087 wrote no platform row for a 429. A manager could
not see where anyone last signed in from: `GET /users` returned `lastLoginAt` alone and the AuditLog screen hid the IP
and device id it already received. O2: email the user when the per-account lock trips; audit sign-in success, failure
and lockout with IP and device; MANAGEMENT sees the last sign-in device per user. O6: the last sign-in IP and device
are for MANAGEMENT only; STORES_MANAGER keeps the plain user list.

**Decision.**
- **Device label.** Login reads the `User-Agent` header (`AuthRequestMeta.userAgent`) and keeps only a coarse
  "Browser · OS" label (`auth/device-label.ts`), built from fixed words and at most four version digits, never text
  copied from the header. No header, or nothing recognised: null.
- **Rows (amends D-009).** Every row is written in the account's company, carrying `ip`, `deviceId` (the request's) and
  `after.device` (the label). It never holds the typed identifier or password.
  - A success writes `USER_LOGGED_IN`, as before, now also with `after: { device }`. It is still awaited and best
    effort (D-009).
  - A refused sign-in for an account that exists writes `USER_LOGIN_FAILED`, with `actorId` null (a system actor:
    who typed it is unknown), `entityId` the account and `after: { reason, device }`. The reason is
    `INVALID_CREDENTIALS` or `ACCOUNT_INACTIVE`.
  - The refusal that trips the lock writes `USER_LOGIN_LOCKED`, once per window.
  - An unknown identifier writes nothing: `audit_logs` needs a company. The lock bounds the rows to at most
    `AUTH_ACCOUNT_FAIL_LIMIT` + 1 per account per window.
  - The failure and lock rows are **started and never awaited** (`AuthService.inBackground`), so a known account's
    refusal leaves in the same time as an unknown one's. `AuthService.settled()` lets tests wait for them; the e2e
    helpers call it before each reset and on close. On shutdown `AuthService.onModuleDestroy` waits for them, at
    most 3 s (`SHUTDOWN_DRAIN_MS`), so a stuck write cannot hang it.
  - The lockout side effects are started inside a guard: if starting them ever throws, the original 429 is still
    what the caller gets (a 500 only for known accounts would be an enumeration oracle), and the failure is logged
    by user id only.
- **The lockout email (amends D-086).** `reserveAttempt` throws `AccountLockedException`. Its `firstOfWindow` is true
  for exactly the refusal whose atomic count is `AUTH_ACCOUNT_FAIL_LIMIT + 1`, so a window trips once, however many
  refusals race. On that refusal, for a known, active user with an email, `accountLockedEmail` (EN/AR) goes out
  through the fire-and-forget `deliver`. It names the attempts, the pause and the way out ("Forgot password?"),
  carries no link, and puts the refused attempt's IP in the body, never the subject.
  - A phone-only or deactivated account gets the row and no email.
  - An unknown identifier gets neither, and the same 429.
  - At most one email per window (4 an hour at the defaults); no separate hourly cap.
  - The 429 body is unchanged: `firstOfWindow` is never serialised.
- **Platform (amends D-087).** The tripping refusal at all three platform reserve points (password, MFA enrol, MFA
  verify) writes `PLATFORM_SIGN_IN_LOCKED` (`PLATFORM_AUDIT_ACTIONS`, labelled en/ar). It carries the admin id when
  the email matched one, else null, and never the typed email. It is awaited like every platform sign-in row, for a
  known and an unknown email alike. Later refusals in the window still write nothing. Platform admins get no email.
- **Last sign-in (O2, O6).** `users` gains `lastLoginDeviceId` (varchar 200), `lastLoginDevice` (varchar 200, the
  label) and `lastLoginIp` (varchar 64, the value truncated to fit). They are written in the same `UPDATE` as
  `lastLoginAt` (and by signup, the first sign-in, in its user insert, through the same `lastSignInColumns`
  helper), so they are as reliable as the sign-in itself, not best effort. They are separate from
  `activeDeviceId`, which logout clears and no response exposes.
  - `GET /users` adds the three fields **for a MANAGEMENT caller only**; for a STORES_MANAGER the keys are absent.
    `lastLoginAt` stays in both lists.
  - The Users screen shows MANAGEMENT a "Last sign-in" line per user: time in the company zone, label, IP and short
    device id.
  - The AuditLog screen (MANAGEMENT only, D-023, unchanged) shows each row's IP, device label and device id when
    opened, and gains an action filter (`GET /audit-logs?action=`, one code, up to 100 characters).

**Consequences.**
- A failure or lock row can be lost if the process dies before it is written (D-009's trade, now for refusals too).
  An audit outage still cannot slow or fail a sign-in.
- Anyone who knows a user's email can make the lock email them at most once per 15-minute window; that is the price
  of telling the real owner.
- The cancellation export (D-053, `FullExportService`) names its Users columns and does not add the three new ones; its Audit log sheet does carry the new rows with their IPs.
- IPs of tenant users are now held on the user row and in the audit trail without end: retention moves to
  checklist 15 with the platform's (D-087).
- Tests: `auth.e2e-spec.ts` ("a refused login for a known account writes USER_LOGIN_FAILED with IP and device", "an
  unknown identifier writes no row", "a login records its device label and IP..."); `auth-account-lock.e2e-spec.ts`
  (one email and one lock row per window, silence for unknown and phone-only, `PLATFORM_SIGN_IN_LOCKED`, "the response
  time does not wait on the email" with a held provider); `users.e2e-spec.ts`; `audit-log.e2e-spec.ts`;
  `account-lock.service.test.ts`, `device-label.test.ts`, `templates.test.ts`; `Users.test.tsx`, `AuditLog.test.tsx`.

---

## D-108 — Tokens carry iss/aud/typ; the refresh cookie is `__Host-raseed_refresh`; refresh and logout refuse other sites (M14)

**Date:** 2026-12-14
**Status:** Decided (plan rulings M14-d, M14-e, M14-f). Amends D-005 and D-006. Built on `m14-checklists-08-10`
(Task 5, audit-08 items 12, 15, 36, 37, 39 and Task B). **Follow-up due 2027-01-13** (below).

**Context.** Tenant tokens had no `iss` or `aud`, and `verifyAccess` refused only a token whose `typ` was `refresh`, so
any other token signed with `JWT_ACCESS_SECRET` (a later tenant MFA challenge, Task 7) would pass as access. The refresh
cookie was `raseed_rt`: Secure, HttpOnly, Lax and `Path=/` with no Domain in production, but without the `__Host-`
prefix, so a sibling subdomain could plant one. D-006 made SameSite=Lax the only CSRF control on `POST /auth/refresh`.

**Decision.**
- **Tokens (M14-d, `token.service.ts`).** Access and refresh tokens are signed with `iss: 'raseed-api'` and
  `aud: 'raseed'` (`TOKEN_ISSUER`, `TOKEN_AUDIENCE`); access tokens now carry `typ: 'access'`. `verifyAccess` is strict
  at once: it passes `issuer` and `audience` to the library AND checks `typ === 'access'` and `aud === 'raseed'`
  exactly (the library accepts an audience array that merely contains `raseed`). An access token lives 15 minutes, so
  one issued before the release costs its holder one refresh. `verifyRefresh` accepts a claim-less refresh token (no
  `iss`, no `aud`: issued before M14); a token carrying either claim must carry both, exactly.
- **Cookie (M14-e, `refresh-cookie.ts`).** Wherever the cookie is Secure (the condition that set Secure before:
  `NODE_ENV === 'production'`, `refreshCookieIsSecure`), it is named `__Host-raseed_refresh`: HttpOnly, SameSite=Lax,
  `Path=/`, no Domain. Where it is not Secure (dev and test over http) it stays `raseed_rt`, because a browser drops a
  `__Host-` cookie without Secure; that remains the non-Secure name after the follow-up. For 30 days the API **writes
  both names** with the same value where Secure, so a rollback to an API that reads only `raseed_rt` signs nobody out,
  and **reads either**, the `__Host-` one first (it cannot be planted). Logout clears both; the `__Host-` deletion is
  always sent with Secure and `Path=/`, without which a browser ignores it.
- **CSRF (M14-f, `same-origin-check.ts`, amends D-006).** `POST /auth/refresh` and `POST /auth/logout` run
  `assertSameOriginRequest` before anything else in the handler (on refresh, before the cookie is read). `Sec-Fetch-Site`,
  when present, is decisive: `same-origin` and `none` pass, anything else is refused. Without it (Safari before 16.4),
  an `Origin`, if sent, must equal the request's own origin (`req.protocol` plus the Host, or `X-Forwarded-Host` only
  when `trust proxy` trusts the peer, port kept) or be in `CORS_ORIGINS`. Neither header passes (curl, server-side
  callers, stale clients). The refusal is **403 `CSRF_REJECTED`**, not 401, so the web client does not read it as a
  refused session and sign out. No custom header: an old cached bundle would not send one, and the browser sends
  `Sec-Fetch-Site` and `Origin` whatever the bundle. SameSite=Lax stays the first control, and D-006's Condition stands.
- **D-005 is unchanged in substance:** a stolen refresh cookie still works until the next login or logout; the prefix
  stops planting, not theft.

**Follow-up, after 2027-01-13** (30 days, `JWT_REFRESH_TTL`, after the release; dated TODOs in `token.service.ts`,
`refresh-cookie.ts` and `auth.controller.ts`):
1. `verifyRefresh` passes `issuer` and `audience` and drops the claim-less branch.
2. Where Secure, write and read only `__Host-raseed_refresh`; elsewhere only `raseed_rt`. Logout clears the name in use.
3. The pilot loader (`scripts/pilot/load.ts`) already accepts either name and needs no change.

**Consequences.**
- A browser that sends neither `Sec-Fetch-Site` nor `Origin` on a POST is protected by SameSite only (none in the
  browser floor: each sends `Origin` on a POST fetch).
- Rollback, then roll forward: a user who signed in on the rolled-back API has a fresh `raseed_rt` beside an older
  `__Host-` cookie, which is read first and carries the old `sessionVersion`, so that user signs in once more. Accepted.
- Behind Railway's edge the own-origin rule depends on the forwarded host and scheme Caddy passes on; it matters only
  for browsers without `Sec-Fetch-Site` and is an owner check after the release, with the DevTools cookie screenshot.
- Tests: `token.service.test.ts`, `refresh-cookie.test.ts` (production attributes, the only place Secure is proven),
  `same-origin-check.test.ts` (a trusted proxy), and `auth.e2e-spec.ts` "token and cookie hardening (D-108)".
- Today's production CORS_ORIGINS lists https://raseedstock.com, https://www.raseedstock.com and the Railway web host; that listing is what admits refreshes from browsers without Sec-Fetch-Site (Safari 15.4–16.3) if Railway's edge does not forward https. Keep the app's own origins in CORS_ORIGINS. Owner check after release: `curl -X POST https://raseedstock.com/api/auth/refresh -H 'Origin: https://raseedstock.com'` without a cookie answers 401, not 403.

---

## D-107 — A STOREKEEPER or ACCOUNTANT sees an asset only through their home project's assignments (M14)

**Date:** 2026-12-13
**Status:** Decided (owner ruling O4). Amends D-028 ("Every role reads"). Built on `m14-checklists-08-10` (Task 3,
audit-09 T-09g).

**Context.** D-028 let every role read every asset with every assignment, so a site's storekeeper saw which other projects
held equipment, how much, and what was lost there. D-038 already refused the asset reports to ACCOUNTANT and STOREKEEPER.

**Decision.**
- **Who is scoped.** STOREKEEPER and ACCOUNTANT, through `ProjectAccessService.scopeFilter()` (the one scoping rule).
  MANAGEMENT and STORES_MANAGER see everything, as before. Writes stay STORES_MANAGER-only and are unchanged: assign,
  edit and return still judge every project's assignments (an assign past what is free is refused at the full figure).
- **Which assets.** `GET /assets` lists an asset only if it has at least one assignment (open or returned) in the
  caller's home project. `GET /assets/:id` for any other asset is 404 `NOT_FOUND`, the same answer as another company's
  asset. An asset with no assignment at all, or assigned only to a person (`projectId` null), is not visible to them.
- **Which figures.** `outstandingQty`, `lostQty`, `byCondition` and `assignments` count the home project's assignments
  only. The asset's own fields (name, category, unit price, total, notes, serials, active) stay: they describe the asset,
  not another project. `availableQty` and `value` are derived from every project's assignments (D-028: total less all
  outstanding and lost), so a scoped reader could recover the other sites' figures by subtraction; served from the
  project's tally they would be wrong numbers. **They are not served: both are `null` for a scoped reader.**
- **Web.** The asset list and detail draw only what the server sends: no Available or Value column or figure when they
  are null, never a 0 in their place. A scoped reader's intro and empty state say the list is their project's.
- **One full-figure path.** `AssetsService.register()` returns the unscoped figures and refuses a scoped role (FORBIDDEN);
  the ASSETS report (D-038) and `list()` for a company-wide role use it, so there is still one formula.
- **`CLIENT_LEVEL` 1 → 2** (D-103): an old client would throw on a null `value` (`formatMoney`). The API's
  `MIN_CLIENT_LEVEL` defaults to `CLIENT_LEVEL`, so the release that ships this asks old clients to update. The level
  is advisory: until a scoped user reloads, an old open tab (level 1) fails to render the asset list and detail
  (`formatMoney(null)` throws) and shows blank; a reload fixes it, and nothing is lost. If Railway pins
  `MIN_CLIENT_LEVEL`, it goes to 2 with this release.

**Consequences.**
- A storekeeper cannot see that a piece of equipment exists until it is assigned to their project; asking the stores
  manager is the way to find it.
- Tests: `assets.e2e-spec.ts` "the asset scope (O4)" (two projects, a person, decoy figures that differ in every field;
  each of the six scope sites (the list and detail asset filters, both tallies, the history filter and the null figures)
  mutated in turn fails it); `tenancy-generated.e2e-spec.ts` now probes `GET /assets/:id`
  cross-project and lists the fixture asset among P2's rows; `Assets.test.tsx` for the web.
- **Cost if wrong:** a STOREKEEPER who needs to know what is free company-wide asks the stores manager. Reopening it is
  a change to `AssetsService.list`/`get` only.

---

## D-106 — A storekeeper's price on entry is refused, not stripped, where the project forbids it (M14)

**Date:** 2026-12-13
**Status:** Decided (owner ruling O3). Built on `m14-checklists-08-10` (Task 1, audit-09 T-09a).

**Context.** HANDOVER §4 lets a STOREKEEPER enter prices only where the project's `storekeeperCanEnterPrices` is on.
`MovementsService.assertMayEnterPrices` enforced it on the late price (`PATCH /movements/:id/price`) only. A
STOREKEEPER could still set a price by sending `unitPrice` on `POST /movements/receipt`, on a queued `RECEIPT` sync
command (the same `createReceipt`), or on a RECEIPT correction's replacement. The UI hid the field; the server did not
check it.

**Decision.**
- **Refused, never silently changed** (O3). Online the answer is 403 `PRICE_NOT_ALLOWED` with `details.projectId`, and
  nothing is written. An offline-queued command becomes a REJECTED sync issue with the same code: the existing per-command
  path (`rejectionOf`) maps the `DomainException`, and the next command in the batch still runs. The user retries the
  entry from the sync issue without a price; the receipt then waits for one.
- **One copy of the rule.** `createReceipt` and `CorrectionsService.correctMovement` both call `assertMayEnterPrices`
  (now public), which passes every role but STOREKEEPER. ACCOUNTANT, STORES_MANAGER and MANAGEMENT are unchanged.
- **"Carrying a price"** means `unitPrice` present (0 counts as a price).
- **A correction is refused only when its price differs from the stored one.** The comparison is made under the ledger
  lock, against the row being replaced, at the stored precision (4 dp). A storekeeper who fixes the quantity of a receipt
  the accountant priced, and re-sends that price unchanged, is accepted. A storekeeper who prices a price-pending receipt
  through a correction is refused. To make the first case real, the web correction and edit-request form now re-sends
  the corrected receipt's stored price when the price field is hidden. Before, it sent none, and the replacement silently
  went back to price-pending. The form re-sends it only while the item is unchanged.
- **A price moved onto another item is a new price.** A storekeeper correction that changes the receipt's item and
  sends any price (the stored one included) is refused while the setting is off: the stored price was per unit of the
  original item.
- **Edit and retry of a `PRICE_NOT_ALLOWED` sync issue hides the price field** whatever the project setting reads on the
  device. Offline that setting comes from the cached snapshot, which can still say "allowed", and re-queuing the price
  would only be refused again.
- A storekeeper's CORRECT **edit request** with a changed price is not refused at submit. It is executed by the approver
  (STORES_MANAGER), under the approver's role.
- **Nothing retroactive.** A priced storekeeper receipt already written (online, or synced before this change) is left
  as it is: no migration, no re-pricing, no audit sweep.

**Consequences.**
- An offline storekeeper with a stale project setting (allowed when they went offline, forbidden by the time they
  synced) gets a REJECTED sync issue, not a quietly price-pending receipt.
- The refusal order matches the late price: scope (FORBIDDEN), then an archived project (`PROJECT_ARCHIVED`), then
  `PRICE_NOT_ALLOWED`.
- Test fixtures where a storekeeper enters prices on purpose turn `storekeeperCanEnterPrices` on; fixtures about
  something else drop the price.

---

## D-105 — Indexes go in a plain migration at pilot size, and only those the EXPLAIN run justifies (M13)

**Date:** 2026-12-13
**Status:** Decided (Ruling M13-c, with rulings T3-a and T3-b made in Task 3). Built on `m13-checklists-04-07`
(`6532a18`). Migration `20261213100000_m13_indexes`. **Amended by D-195** (M24): an uncovered foreign key justifies
an index by itself, and the expiry read of Ruling T3-b now has one (`movements_companyId_expiryDate_receipt_idx`).

**Context.** `docs/OPERATIONS.md` §4 says a new index on a large table (`movements`, `audit_logs`) is created by hand with
`CREATE INDEX CONCURRENTLY`, outside a transaction, and that a measured need comes first. Production is pilot-sized (a few
thousand movements), where a plain `CREATE INDEX` takes well under a second. Task 2 (`1369e60`) built a large-tenant
fixture (2,000 items, 10 projects, about 51,000 movements) and captured `EXPLAIN (ANALYZE, BUFFERS)` for the top queries as
`raseed_app`.

**Decision.**
- **A normal Prisma migration, with `CREATE INDEX IF NOT EXISTS`** (Ruling M13-c). It adds three `movements` indexes:
  - `movements_companyId_createdById_idx` on `("companyId", "createdById")`, and `movements_companyId_editRequestId_idx`
    on `("companyId", "editRequestId")`. Both are foreign keys with no index, added regardless of the plans, so deleting a
    user or an edit request does not scan `movements`. The FKs are composite, so `companyId` leads.
  - `movements_companyId_occurredAt_issue_idx` on `("companyId", "occurredAt") WHERE "type" = 'ISSUE' AND NOT "voided"`.
    It is partial, so it lives in SQL only: Prisma cannot model it, and `prisma migrate diff` shows no drift (checked
    against a shadow database and against `raseed_test`, as for `edit_requests_one_pending`).
- **The ISSUE partial index rests on a rolled-back, synthetic, history-shaped experiment, not on the fixture** (Ruling
  T3-a).
  - On the fixture the planner still chooses the Seq Scan after the index exists (issued-by-item 12.84 ms before, 12.90
    after; consumption 62.38 and 67.58; sync-reference-09 44.61 and 46.92), because every ISSUE sits inside the 30-day
    window and one tenant holds nearly every row, so the filter matches about half the table.
  - The experiment: on `raseed_test`, as `raseed_app` with the tenant GUC set, inside a transaction that was rolled back, 95%
    of the large tenant's movements were moved back 31 to 730 days and the table was analysed, so the 30-day window was
    about 5% of the tenant's history. Without the index each of the three queries read the whole table and removed 48,597
    to 50,204 rows. With it, all three used the partial index and removed nothing (execution 7.70 to 7.28 ms, 18.09 to
    16.35 ms, 9.82 to 6.81 ms). The files are in `out/perf/m13/task3-history-shaped/` (git-ignored).
  - The data is synthetic. It models a tenant with a year or two of history and a 30-day movers window, which is what
    production will be; it is not production data.
- **Rejected, with the reason** (the rule was: a captured plan with a Seq Scan, or a filter over 1,000 rows, that the index
  removes):
  - `movements (companyId, itemId)`: no captured query filters by item without a project; the replay index serves them.
  - `item_balances (companyId, itemId)`: the Seq Scans read the tenant's 2,000 rows on purpose, with no filter.
  - `movements (companyId, projectId) WHERE pricePending AND NOT voided`: dashboard-12 and dashboard-15 already use the
    existing `(companyId, projectId, pricePending)` index and return no rows.
  - `transfers (companyId, …) WHERE status = 'DISPATCHED'`: the fixture has no transfers, so no plan can justify it.
- **Recorded, not indexed** (Ruling T3-b): the `alerts-expiry` Seq Scan on `movements` (49,804 rows removed, about 20 ms)
  and the RETURN_FROM_SITE branch of `consumption` (51,206 removed, no returns in the fixture). Both are milliseconds with
  no budget pressure.

**Consequences.**
- **The indexes are not free to write.** Each movement insert now maintains up to three more indexes (the partial one only
  for ISSUE rows). Save p95 went from 62 ms to 89 ms between the Task 2 and Task 3 runs. The machine was shared with
  other agents, so that is inside the noise, but the run cannot show that the cost is zero, and this entry does not claim
  it. Both numbers are far under the 500 ms budget.
- **`OPERATIONS.md` §4 stays the rule once `movements` is large.** M13 was a pilot-size exception; past it, the
  `CONCURRENTLY` steps apply again (the section now says so).
- **Revisit when a tenant passes about 100,000 movements:** the two Seq Scans above, and a transfers fixture for the
  DISPATCHED candidate.
- **Cost if wrong:** one unused partial index and its write overhead on ISSUE inserts. Dropping it is three lines (the
  third statement in the migration and the comment in `schema.prisma`); the two FK indexes stand on their own. A brief
  write block on `movements` during the deploy, well under a second at pilot size.

---

## D-104 — The install prompt: after the first successful write, every tenant role, a banner that stays dismissed for 30 days (M13)

**Date:** 2026-12-13
**Status:** Decided by the owner (Ruling P-1, 2026-12-13), with rulings T8-a and T8-b. Built on `m13-checklists-04-07`
(`0d8ccd5`, fix `581659f`).

**Context.** Raseed had no Android install prompt and no iOS install guide (audit gap 25). A storekeeper who opens the app in a
browser tab loses the home-screen icon, the standalone window and the better storage durability. Checklist 05 asks for a
custom prompt "at a sensible moment, not on first load", and an iOS guide in both languages. The plan's recommendation
(Ruling M13-g) was put to the owner, because who sees it is a product call.

**Decision.**
- **The owner's choice: offered to every signed-in tenant role, after the first successful save, as a dismissible banner,
  remembered for 30 days per device, and never on the platform screens.** (The owner answered "as recommended".)
- **Ruling T8-b: any successful write engages the prompt, for every role.** The first hook (an online movement save and the
  first sync that applies commands) would never fire for an ACCOUNTANT or a MANAGEMENT user whose first writes are not
  movements. `apiFetch` (`apps/web/src/api/client.ts`) now marks the session engaged on any 2xx POST, PUT, PATCH or
  DELETE, except under `/auth`, `/sync` and `/platform`, and except `PATCH /me/locale` (switching language) and
  `POST /me/verification-email` (final review M4: neither is work saved). `/sync` keeps its own hook in
  `OfflineProvider`, which fires only after a run that applied commands. A failed write, a network failure and a GET do
  not count.
- **`installStore`** (`apps/web/src/pwa/installStore.ts`, the `useSyncExternalStore` pattern of `updateStore`) captures
  `beforeinstallprompt` early (`main.tsx`), and exposes `markEngaged`, `clearEngaged`, `dismiss(now)` and `prompt()`. The
  dismissal is `localStorage` `raseed.installDismissedAt`, per device, and survives sign-out. A stamp in the future (the
  clock set back since) or one that is not a number reads as no dismissal (final review M6). Never shown in standalone mode.
- **iOS Safari (not standalone)** gets the same banner, whose button opens a two-step guide dialog (Share, then "Add to Home
  Screen"), text only, in both languages. iOS is detected from the user agent. The dialog is a sibling of the banner's
  `role="status"` region, not inside it, and the banner wraps on a narrow screen (final review M5).
- **Ruling T8-a: the update banner wins.** While an update is pending, the install banner is hidden.
- **Sign-out clears the in-memory engagement** (`clearSessionData` calls `clearEngaged`, added by the implementer beyond the
  brief), so the next user on the page needs a save of their own. The 30-day dismissal is kept.

**Consequences.**
- **A read-only user who never writes never sees the prompt.** A MANAGEMENT or ACCOUNTANT user who only reads reports is
  never engaged. Surfaced to the owner (see `docs/M13-CLOSEOUT.md`, "Owed to you"); the cost of changing it is a second
  trigger, for example a number of visits.
- **Clearing the engagement at sign-out** means a shared device shows the prompt again only after the next user's first
  write. The owner may prefer to keep it for the page's lifetime.
- **Real devices decide the rest:** the Android prompt and the iOS guide are unit-tested with synthetic events only. A real
  `beforeinstallprompt`, and Safari's real Share sheet, are owner checks.
- Non-Safari browsers on iOS see the Safari wording (UA detection), a known minor.
- **Cost if wrong:** a nag for desktop users who never wanted it, or a prompt after an approval rather than a stock save.
  Each is one constant or one predicate.

---

## D-103 — The client level is advisory: a breaking API change asks old clients to update, and never refuses a request (M13)

**Date:** 2026-12-13
**Status:** Decided (Ruling M13-e, with ruling T6-a). Built on `m13-checklists-04-07` (`b1ba505`, fix `872a9c0`).

**Context.** The service worker serves the old web build until the user accepts an update. After a breaking API change an
old client can keep talking to the new API for days (checklist 05, "old service worker does not serve stale code after a
breaking API change"). A hard cut-off would be wrong here: an old offline client may hold queued commands, and the outbox
is never dropped (D-044).

**Decision.**
- `CLIENT_LEVEL` (`packages/shared/src/client-level.ts`, now 1) is the level of the web build. The API sends
  `X-Raseed-Min-Client: <int>` on every response, from `MIN_CLIENT_LEVEL` (default `CLIENT_LEVEL`, validated in
  `env.ts`), and CORS exposes the header.
- `apiFetch` compares it with the build's own `CLIENT_LEVEL`. A higher minimum calls `updateStore.requireUpdate()` once,
  which asks the service worker for an update and shows the update banner with `common:update.required`. The dirty-form
  guard still applies, so an update never interrupts a form. **Advisory: the request still resolves normally.** The server's
  own validation still rejects commands it cannot read, as sync issues.
- **Ruling T6-a:** if the update is required and no waiting worker exists, Reload runs the dirty-form guard and then
  `window.location.reload()`. A full reload with no new worker is harmless; it fetches the latest `index.html`.
- **The rule for later milestones:** bump `CLIENT_LEVEL` only with a breaking API change, and raise `MIN_CLIENT_LEVEL` on the
  API only after that web release is live (`docs/DEPLOY-RAILWAY.md`, variables).

**Consequences.**
- A truly incompatible old client keeps sending until the user reloads.
- Dismissing the banner suppresses the prompt until the next page load; it reappears on the next response after a reload.
  A reload with no new worker installed reloads the old bundle.
- The latch is module-level; `resetClientLevelForTests()` resets it between tests (final review M7). The app never calls it.
- No real service worker was driven in a browser test; the owner's "ship a test update" check covers it.
- **Cost if wrong:** an incompatible old client keeps failing until the user reloads. The alternative (refusing requests)
  could strand an outbox, which D-044 forbids.

---

## D-102 — The browser floor: Chrome and Edge 92, Safari and iOS 15.4, Firefox 98, Samsung Internet 16 (M13)

**Date:** 2026-12-13
**Status:** Decided by the owner on 2026-12-13 (Ruling M13-d; Ruling R34 deferred it to checklist 05). Firefox raised from
90 to 98 by Ruling F-2; the `Object.hasOwn` calls removed by Ruling F-1. Built on `m13-checklists-04-07` (`b00382e`, fix
`e2073d6`; final fix wave `4242bb2`).

**Context.** The web app used `Object.hasOwn` (`MovementTypeBadge.tsx`, `Transfers.tsx`; Ruling R34 accepted it after M12).
There was no `build.target` and no `browserslist`, so the floor was implicit. The plan called the floor below "the
`Object.hasOwn` floor". It was not: `Object.hasOwn` needs Chrome and Edge 93 and Firefox 92 (MDN), one version above the
owner's Chrome 92, so the item card, every movement-type badge and `/transfers` threw a `TypeError` on the floor (final
review I1). The final review also found native `<dialog>` (Firefox 98) and `dvh` units (Chrome 108) above it.

**Decision.**
- **The floor is Chrome/Edge 92, Safari and iOS 15.4, Firefox 98, Samsung Internet 16.** `apps/web/package.json` carries
  `browserslist`: `chrome >= 92`, `edge >= 92`, `firefox >= 98`, `safari >= 15.4`, `ios_saf >= 15.4`, `samsung >= 16`.
  `apps/web/vite.config.ts` sets `build.target` to `['chrome92', 'edge92', 'firefox98', 'safari15.4', 'ios15.4']`.
  `apps/web/src/pwa/pwaConfig.test.ts` pins both. The owner named iOS/Safari 15.4 and Chrome 92; Firefox 90 was the plan's
  own detail, and 98 is native `<dialog>`, which every dialog, the mobile menu and sign-out use (Ruling F-2).
- **The floor is kept by a lint rule, not by the build.** esbuild lowers syntax to `build.target`; it never polyfills a
  library call. `Object.hasOwn` is replaced by `Object.prototype.hasOwnProperty.call` (Ruling F-1), and
  `eslint-browser-floor.cjs` (`no-restricted-properties`, `no-restricted-globals`) fails the root `pnpm lint` on
  `Object.hasOwn`, `structuredClone`, `Object.groupBy`, `Promise.withResolvers`, `AbortSignal.timeout`/`any`,
  `Array.fromAsync` and the ES2023 array methods (`findLast`, `toSorted`, ...), in `apps/web` and `packages/shared`.
  Test files, which run in Node, are exempt. The rule is syntactic: it sees a name where it is written, not an alias.
- **`dvh` has a fallback.** The shell uses `min-h-dvh`/`h-dvh` (a source scan bans `h-screen` and `vh` elsewhere), which
  needs Chrome/Edge 108, Firefox 101 and Samsung 21. Below those, an `@supports not (height: 1dvh)` block in
  `index.css` gives each `dvh` utility its `vh` value (the full screen, without the dynamic-toolbar adjustment). A test
  requires a fallback line for every `dvh` utility in `src`; the built CSS carries both.
- **`:has()` is progressive.** The one use, `html:has(.entry-form)` (`index.css`, M12), adds scroll padding under the
  sticky submit bar on a phone. Below Chrome 105 / Firefox 121 a focused field near the foot can sit behind the bar until
  the user scrolls; nothing else changes. Accepted (Ruling F-3).
- The same task set the safe-area inset on the top-edge elements only, `cleanupOutdatedCaches` explicitly (D-047 still
  forbids `runtimeCaching`), the `apple-mobile-web-app-*` meta tags, two manifest shortcuts (Record movement
  `/movements/new`, Incoming transfers `/transfers?tab=incoming`), and a devices line on the landing page ("Works on
  computer and phone, from any browser").
- **Ruling T4-a:** the plan's check found that `Transfers.tsx` read no `tab` parameter, so the incoming-transfers shortcut
  needed one. It now opens the Incoming tab when `?tab=incoming` is present.

**Consequences.**
- **iPhones stuck on iOS 15.0 to 15.3 get a broken app,** about 0.1% of iOS today. **Firefox 90 to 97 is unsupported**
  (ESR 91 is end-of-life).
- A new browser API needs a look at its support table; the lint list covers the likeliest ones, not all.
- Shortcut names are English only: a static manifest has one language. Known limit. The manifest `lang` and `dir` stay
  `en` and `ltr` for the same reason.
- **The "Record movement" shortcut cannot vary by role** (final review M8, deferred): ACCOUNTANT, MANAGEMENT and PM users
  land on `/` without a word, and a signed-out launch loses the target (Login navigates to `/`). Known limit.
- **Cost if wrong:** raising or lowering the floor is one `build.target` line, one `browserslist` entry and one test, plus
  the lint list.

---

## D-101 — A per-transaction statement timeout, role backstops, and a cancelled statement stays a 500 (M13)

**Date:** 2026-12-13
**Status:** Decided (Rulings M13-a and M13-b). Built on `m13-checklists-04-07` (`8143635`, fix `5c8f001`). **The production
role step is the owner's and has not been run.**

**Context.** No `statement_timeout` existed anywhere (audit gap 21). Prisma's interactive-transaction timeout is
client-side only: the caller gives up, but a running statement is not cancelled on the server. Long legitimate
transactions exist: an import upload (60 s) and commit (120 s, D-039), a sync command (15 s), the platform export (120 s).

**Decision.**
- **The timeout is per transaction, from `runInTenant`'s own `timeoutMs`** (Ruling M13-a). `runInTenant` runs one
  statement, `set_config('app.current_company_id', …, true)` and `set_config('statement_timeout', statementTimeoutFor(timeoutMs),
  true)`, so the import commit gets 120 s and a default transaction 15 s with no extra configuration. It is
  transaction-local, so it never leaks to the next transaction on the same connection (tested with a pinned backend).
- **Role defaults are a backstop:** `raseed_app` 30 s, `raseed_auth` 10 s, `raseed_platform` 120 s, and
  `idle_in_transaction_session_timeout = '60s'` on all three. They are in `docker/init-db.sql`,
  `docker/provision-roles.sql` (idempotent) and both CI role steps. A migration cannot set them: `raseed_owner` is
  NOCREATEROLE. **Production gets them from the owner**, as `postgres`, with the SQL in `docs/DEPLOY-RAILWAY.md` §2,
  plus the optional `ALTER DATABASE … SET log_min_duration_statement = '500ms'`.
- **No `lock_timeout`.** A save that waits behind an import on the same item must not start failing.
- **A cancelled statement (SQLSTATE 57014) stays a reported 500 INTERNAL** (Ruling M13-b): a server fault, not a client
  error, so no new error code and no new text. Error codes stay append-only.
- No transaction over 120 s was found: the longest are the import commit and the platform export, both 120 s through
  `runInTenant`; `pilot:load` is HTTP only.
- The same commit sets `Cache-Control: no-store` on every API response unless a handler set its own, and turns ETag off
  (checklist 04, "no-store on authenticated API responses"), and batches `planVsActual` into one actuals query.

**Consequences.**
- **Until the owner applies the role step, a runaway query outside `runInTenant` on production runs unbounded.** Inside
  `runInTenant` the per-transaction timeout already applies.
- Prisma's own timer, at the same `timeoutMs` and started earlier, rejects the caller first with "Transaction already
  closed". The server-side cancel still matters: it frees the backend. The test therefore asserts a bounded caller time (5 s
  against a 30 s sleep) and no leftover backend, and fails with the `set_config` removed.
- Users see the generic error text on a timeout.
- **Cost if wrong:** a timeout that is too short for a legitimate job shows as a generic 500. The per-route value
  (`@TenantTransactionTimeout`) is the lever, and it moves the statement timeout with it.

---

## D-100 — Each role opens on its own home screen (M12)

**Date:** 2026-12-12
**Status:** Decided by the owner. Built on `m12-ux-a11y-perf` (`fa838d2`, fix `3e78dfe`).

**Context.** Before M12, every role landed on `/`, the dashboard. The dashboard is for MANAGEMENT and STORES_MANAGER
(HANDOVER §4, §8.3), so a storekeeper or an accountant opened the app on a screen with nothing for them, and had to find
their own work in the navigation (checklist 01, "a storekeeper sees only what they can use").

**Decision.**
- **STOREKEEPER lands on Record (`/movements/new`); ACCOUNTANT lands on Reports (`/reports`).** MANAGEMENT and
  STORES_MANAGER keep the dashboard at `/`. `HomeGate` redirects (`<Navigate replace>`) once the session has restored,
  online and from an offline snapshot alike, so an offline storekeeper at `/` also opens the entry screen.
- **The "Dashboard" navigation entry is shown only to the company-wide roles**, since for the others `/` redirects.
  EditRequests' back link goes to `/`, so each role returns to its own home.
- **A load-time redirect never moves focus** (Ruling R22). `RouteFocus` leaves focus alone on the first location and on
  any `replace` navigation chained from it before the user acts (a keydown, a pointerdown, or a PUSH/POP navigation).
  User-caused replaces (sign-in, a forced password change, sign-out) still move focus to the new `h1`.
- A storekeeper or accountant with a home project sees the project's name as a chip in the header, read once per session
  in `TenantApp` from the offline reference cache (`3e78dfe`).

**Consequences.** Visible change for the owner and the pilot: a storekeeper's first screen is now Record, an
accountant's Reports. Tests that expected "the dashboard" for every role now expect the role's home
(`apps/web/src/test/roleHome.ts`); the browser specs wait for any of the three homes (`e2e/helpers/home.ts`).
**Cost if wrong:** one redirect line per role in `HomeGate.tsx`.

---

## D-099 — One Arabic/Latin search fold, shared by the offline picker and the SQL catalog search (M12)

**Date:** 2026-12-12
**Status:** Decided. Built on `m12-ux-a11y-perf` (`f4a7f25`, `c12ae0b`). Migration `20261212120000_m12_search_fold`.

**Context.** The offline picker folded harakat, tatweel and the alef, ya, ta marbuta and hamza variants
(`normaliseSearch` in `offline/search.ts`). The online catalog search (`items.service.ts` `searchIds`) used plain ILIKE,
so `اسمنت` found `إسمنت` offline but not online (checklist 01, "tolerant of partial input and diacritics").

**Decision.**
- **One rule, two implementations, one fixture table.** `searchFold(s)` in `packages/shared/src/search-fold.ts` replaces
  `normaliseSearch`: NFKC, Arabic-Indic and Persian digits to Western (and U+066B to `.`), lower case, drop tatweel and
  the diacritic range `[U+064B-065F U+0670 U+06D6-06ED]`, `آأإٱ`→ا, ة→ه, `ىئی`→ي, ؤ→و, ک→ك, drop ء, trim.
  The SQL function `raseed_search_fold(text)` (`LANGUAGE sql IMMUTABLE PARALLEL SAFE`, global, no table, EXECUTE left
  with PUBLIC) does the same with `normalize`, `translate`, `lower`, `regexp_replace` and `btrim`, every code point
  written as a `U&'\XXXX'` escape. `SEARCH_FOLD_PAIRS` (28 pairs) is the contract: the shared unit test and an API e2e
  test (`catalog.e2e-spec.ts`, as `raseed_app`) both run it, so the two cannot drift.
- **Fold first, then escape `\ % _`.** NFKC turns full-width `％` and `＿` into real LIKE metacharacters, so escaping
  first would let them through. The search is `raseed_search_fold(col) LIKE $pattern` over code, nameEn and nameAr.
- **A term that folds to nothing (only tatweel or harakat) finds nothing**, online and offline alike (Ruling R18).
  Locale-special case mappings (Greek final sigma, Turkish İ) are out of scope (Ruling R19).
- **Offline, each item's folded key is memoised per reference snapshot**, keyed on content (the picker re-reads the
  cache per term, so identity never repeats). `clearSessionData()` clears the memo at sign-out.

**Consequences.**
- **Release check (Ruling R20):** `normalize(..., NFKC)` needs Postgres 13 or later and a UTF8 database. Railway's
  database is Postgres 16; its encoding must be confirmed UTF8 before the migration deploys (an owner check; the
  migration fails and rolls back otherwise, with no data loss).
- The fold runs per row, about ten times the CPU of a plain ILIKE (about 0.3 s at 20,000 items). The names had no index
  before either. The path if it ever matters is a generated folded column with a `pg_trgm` index.
- **Cost if wrong:** a spelling one side folds and the other does not. The shared fixture table is where to add it.

---

## D-098 — Lazy route chunks that reload once, per-language locales, and a JS budget of 200 KB initial / 100 KB per lazy chunk (M12)

**Date:** 2026-12-12
**Status:** Decided. Built on `m12-ux-a11y-perf` (`983125a`, `6f9cb6c`, `d8591c0`, `21d4360`, `f9d8e03`, `2c4275a`).

**Context.** The web app shipped one entry chunk of 948,828 bytes raw, 281,193 gzip, with all 31 routes, the platform
console and both languages' catalogs in it (audit of checklist 03, 2026-12-12). The target devices are mid-range Android
phones on mobile data, and the app is an offline PWA, so splitting must not cost offline screens.

**Decision.**
- **Every route and `PlatformApp` is `lazyRoute(() => import(...), 'Name')`.** Only `Login`, `HomeGate` and the
  providers stay static. A failed chunk load sets `sessionStorage['raseed.chunkReload']` and reloads once (an old tab
  after a release asks for a hashed chunk that no longer exists). A second failure, or no storage to count with, throws
  `ChunkLoadError`, and `ChunkErrorBoundary` shows `errors:chunkLoad` with a Reload button. A successful load clears the
  flag. The same reload-once rule covers the language chunks.
- **Offline is kept.** Every emitted JS chunk is precached (`scripts/check-sw.mjs` fails the build otherwise), the five
  `offlineOk` screens are preloaded from `TenantApp` at idle (`preloadOfflineRoutes`, its list pinned to the routes by
  `App.test`), and a never-visited offline screen opens from precache (`e2e/m5-offline.spec.ts`).
- **Locales load per language** (`loadLocaleResources`): only the active language is fetched at boot, and a switch loads
  the new language before `changeLanguage`. A failed language load never turns a successful sign-in into an error; the
  current language is kept (Ruling R6).
- **Fonts:** only the Latin and Arabic subsets of weights 400 and 600, as woff2, all precached.
- **react-router's production build** is forced by a small Vite plugin, because the package's export conditions all
  point at its development build.
- **Budget, enforced by the build** (`apps/web/scripts/check-bundle-size.mjs`, run by `pnpm --filter @raseed/web build`,
  so by CI): initial JS, meaning the entry, its modulepreloads and every chunk they import statically (followed
  transitively), at most **200 KB** gzip (level 9); every other chunk at most **100 KB** gzip. The budget is not
  raised to make a change fit.
- `ANALYZE=1` adds `rollup-plugin-visualizer` (`dist/stats.html`, never precached).

**Consequences.** Initial JS is 170.38 KB gzip at `c97a5c9` (the largest lazy chunks are the two language chunks, 26.86
and 22.47 KB). The rest of the entry is what the shell needs on first paint: dexie, react-dom, decimal.js, zod, i18next.
The reload flag can outlive a reload that lands on a screen with no lazy chunk; it fails safe (the next failure shows
the error instead of reloading). **Cost if wrong:** a slow first visit to a screen on a bad network, shown as the page
skeleton.

**Update 2026-12-20 (M25):** the initial-JS budget is 210 KB, see D-196 (zod 4's JSON-schema code is in every schema).

---

## D-097 — Over-issue warns, and the server decides (M12; an intentional deviation from checklist 01)

**Date:** 2026-12-12
**Status:** Decided by the owner. Keeps the behaviour from before M12; recorded so the checklist item is not "fixed".

**Context.** Checklist 01 asks for over-issue to be "blocked inline with the available balance shown, not only on
submit". The entry screen shows the available balance and an inline warning, and still lets the user submit.

**Decision.** **The warning stays and Save is not disabled.** The server decides: it refuses an issue larger than the
available quantity with 409 `INSUFFICIENT_STOCK` (`movements.service.ts`), and an offline phone's issue is decided at
sync. (A rationale noted when recording this, not part of the owner's ruling: the local balance can be stale, through
another phone's movements or an offline cache, so blocking on it could stop a legitimate issue.) In M12 the quantity's description includes
the available line and the warning, and focusing the first invalid field after a submit never jumps to the warning,
because it is not an error (`'over-issue still warns and still submits (D-097)'`, `MovementEntry.test.tsx`).

**Consequences.** Checklist 01's item stays unticked, marked as this deviation. **Cost if wrong:** a storekeeper can
press Save on an issue the server then refuses, and sees the refusal instead of a disabled button.

---

## D-096 — The trial countdown is shown to MANAGEMENT only (M12; amends D-054)

**Date:** 2026-12-12
**Status:** Decided by the owner. Built on `m12-ux-a11y-perf` (`7ab83d7`). **Amends** D-054's banner table, for the
TRIALING row only.

**Context.** D-054 shows the amber "Trial ends in N days" banner to every role in the last two days of a trial, with
"Ask your manager" for the others. Only MANAGEMENT can pay, and checklist 01 asks for "trial days remaining visible to
MANAGEMENT only".

**Decision.** `SubscriptionBanner` renders the TRIALING countdown only for MANAGEMENT; other roles see nothing for a
trial. **GRACE, READ_ONLY and CANCELLED are unchanged** and show to every role, with the payment action for MANAGEMENT
only (checklist 01, "grace and read-only banners visible to all users"). Also in M12: when seats are full, MANAGEMENT gets
a "Buy a seat or upgrade your plan" link to Billing under the Add user form.

**Consequences.** A storekeeper is no longer told the trial is ending; the first they hear of a lapse is the read-only
banner, if it comes to that. Tests: `'trial countdown shows to MANAGEMENT only'` and
`'grace and read-only show to every role'` (`SubscriptionBanner.test.tsx`). **Cost if wrong:** one role check.

---

## D-095 — One trial per mailbox: address variants count as one, and throwaway domains are refused at signup (M11 follow-up)

**Date:** 2026-12-12
**Status:** Decided by the owner. Built on `m11-signup-ci-guardrails`. Signup only.

**Context.** D-094 requires an email at signup, and M11 gives 3 days until it is verified (7 after). One person could still
farm trials: a Gmail account receives `name+1@gmail.com`, `n.a.m.e@gmail.com` and `name@googlemail.com` alike, and throwaway
inbox services hand out verifiable addresses for free.

**Decision.**
- **Address variants are one address at signup.** `emailIdentityKey` (`packages/shared`) lowercases and trims, drops the local
  part from its first `+` on every domain, and for `gmail.com` and `googlemail.com` also drops every `.` and keys the domain as
  `gmail.com`. A local part the rules would empty is kept as typed. Signup writes the key to the new
  `companies."signupEmailKey"` (VARCHAR(254), NULL, UNIQUE); the UNIQUE constraint is the gate, so two racing signups cannot both
  win. A violation is the same 409 `EMAIL_TAKEN` as a literal duplicate and says nothing else. The literal pre-check and the
  hash-before-precheck timing are unchanged, and no cross-tenant call site is added (still seven).
- **No backfill (owner's ruling).** Existing companies keep NULL (UNIQUE allows many). Production already has a synthetic
  tenant whose owner is a plus-address of another owner's mailbox, so keying old rows could collide and fail the deploy.
- **The key is on the company and never changes.** Changing or nulling the owner's email later does not free it, and staff a
  manager creates are not keyed.
- **Throwaway domains are refused.** A domain, or any parent of it (`x.mailinator.com`), on the vendored CC0
  [disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains) list is refused with the new
  code `DISPOSABLE_EMAIL`, HTTP 400 (as `PASSWORD_BREACHED`, a server-side check on one field; 422 stays for zod-shaped
  `details.fields`). It is checked first, before the breach check and the hash: it is about the domain, not about an account,
  so answering early reveals nothing. The web shows "Temporary email addresses can't be used. Enter an email you will keep."
  (ar: "لا يمكن استخدام بريد إلكتروني مؤقت. أدخل بريداً دائماً.") under the email field.
- **The list** is `apps/api/src/auth/disposable-domains.generated.ts`, a generated TS module so the build carries it with no
  copy step (11,098 entries, fetched 2026-12-12). `pnpm --filter @raseed/api disposable:update` regenerates it: every line must
  be a plain domain, or nothing is written. Refresh quarterly and review the diff (checklist 24).

**Consequences.**
- Owners of companies from before this change can reuse a variant of their address once, because their company has no key. That is accepted.
- **Cost if wrong:** a real person who runs two companies from plus-addresses of one Gmail is refused the second. They can
  sign it up with another address. A legitimate provider that appears on the list is refused until the list is fixed upstream
  or the domain is removed by hand from the generated file, with a note here.
- The full export's Company sheet now carries `signupEmailKey` (that sheet exports every scalar column). It is derived from
  the owner's own email, which the Users sheet already holds.

---

## D-094 — The owner who signs a company up must give an email (M11 follow-up; supersedes Ruling M11-c and the M0 "email or phone" signup rule)

**Date:** 2026-12-12
**Status:** Decided by the owner. Built on `m11-signup-ci-guardrails`. **Supersedes in part** D-090's Ruling M11-c (a phone-only signup gets 3 days and no verification) and the M0 signup rule "an email or a phone" (`CONTACT_REQUIRED`, M0 plan Task 6), for signup only.

**Context.** M11 gives a 3-day trial until the signup owner verifies an email, and 7 days after. A phone-only signup could never
verify, so it was stuck on 3 days (M11-c, raised as a client question). SMS verification was rejected: cost, sender-ID
registration, and cheap SIMs that make a phone a weak proof.

**Decision.**
- **`POST /auth/signup` requires `email`.** `phone` stays optional beside it. A missing or blank email is a 422 on `email` (zod
  `invalid_type`), and the web form shows the new error code `EMAIL_REQUIRED` ("Enter an email address.") under the email field.
  A malformed email keeps the format message. The check is `signupSchema` in `packages/shared`, so the web form and the API cannot drift.
- **Staff are unchanged.** A manager may still create a phone-only user (`createUserSchema` keeps `CONTACT_REQUIRED`). Only the
  signup owner, who is the one verification restores a trial for, needs an email.
- **Existing phone-only owners stay.** `users.email` stays nullable, there is no migration, and `trialVerification: 'phone-only'`,
  its banner lines and `EMAIL_NOT_SET` are kept for owners who signed up phone-only before this change. Signup can no longer
  create that state. The tests build it by signing up with an email and nulling it in the database.
- **Copy is unchanged.** "7 days when you verify your email (3 days otherwise)" is still true for every new signup.

**Consequences.** Every new self-serve company can verify, so the phone-only banner line (Ruling R3's `'phone-only'` state) is reachable only by
owners from before this change. The `pilot:load` owner already had an email. No SMS channel is needed for trials.

---

## D-093 — Platform admins are maintained by a CLI; the last active admin cannot be deactivated (M11, Ruling M11-j; supersedes part of D-087)

**Date:** 2026-12-11
**Status:** Decided. Built in `apps/api/scripts/platform-admin.ts` and `password-input.ts` (`0d8132f`). **Supersedes D-087's SQL deactivation step.**

**Context.** M10 left deactivating a platform admin as an owner-run SQL statement (D-087, final review I3, Ruling R15), and
noted that the passwords for `platform:create-admin` and `platform:reset-mfa` travel in an environment variable, which can
end up in a shell history (the parked ruling in `docs/M10-CLOSEOUT.md`).

**Decision.**
- **`pnpm --filter @raseed/api platform:admin list | deactivate --email | reactivate --email`.** It runs with production
  database access, like the other platform scripts (`docs/runbooks/platform-mfa.md` section 3).
- **The last active admin cannot be deactivated.** The refusal is one statement (`WITH locked AS (SELECT ... WHERE active FOR
  UPDATE) UPDATE ... WHERE (SELECT count(*) FROM locked) > 1`), so two parallel deactivations of the last two admins cannot
  both win (tested).
- **Deactivation bumps `sessionVersion`**, so every token the admin holds dies at once. Reactivation does not bump it, and
  keeps the admin's MFA enrolment; reset the MFA if a new device is needed.
- **Passwords from stdin.** `platform:create-admin` and `platform:reset-mfa` read the password from the first line of stdin
  when `--password-stdin` is given. The environment variable stays as a fallback; giving both is an error. An empty line, or
  a terminal on stdin, is refused.
- **Audit.** `PLATFORM_ADMIN_DEACTIVATED` and `PLATFORM_ADMIN_REACTIVATED` rows have a null admin and the details
  `{ via: 'cli', targetAdminId }`. They never hold the email. Labels in en and ar are in the console's Audit view.
- **No migration.** `raseed_platform` already holds SELECT, INSERT and UPDATE on `platform_admins` (M6).
- The CLI is three more calls of `unsafeCrossTenantPlatform` in `platform-directory.service.ts` (18, 19 and 20 of 20).

**Consequences.**
- Deactivation no longer needs a Postgres superuser or the owner's SQL. It still needs production database access.
- **Not confirmed:** whether `railway ssh` forwards stdin, which the piped form of the runbook needs. The runbook gives a
  harmless check (`printf 'x\n' | railway ssh --service api -- head -n 1` must print `x`) and an interactive fallback. Nothing
  was run against Railway.
- Known minors: no read timeout on an open, silent stdin pipe, and `--name --password-stdin` lets the first flag swallow the second.
- Tests: `test/platform-admin-cli.e2e-spec.ts` (list without secrets, a token refused after deactivation, the last-admin
  refusal, the parallel race, reactivation, audit rows without the email, stdin forms for both older scripts).

---

## D-092 — Production advisories gate CI; secrets are scanned in every PR; Dependabot is monthly and grouped (M11, gap 15, Rulings M11-g, M11-h, M11-i)

**Date:** 2026-12-11
**Status:** Decided. Built (`1c64f61`, `1a0fd71`, `d3cce83`, `4234597`); the first real run of `secrets.yml` and of the audit gate is the PR's CI run.

**Context.** Gap 15: nothing scanned dependencies or history. `pnpm audit --prod` reported 39 findings at the start of
M11, 11 high react-router ones among them.

**Decision.**
- **Upgrades within the current major first.** 39 findings became 9 (1 high, 6 moderate, 2 low). `@nestjs/*` 10.4.15 to
  10.4.22, `react-router-dom` 7.1.1 to 7.18.7, `multer` 1.4.4-lts.1 to 2.5.0, and these exact-pin overrides in the root
  `package.json`: `unzipper` 0.12.5, `multer` 2.5.0, `terser` 5.51.4, `qs` 6.17.2, `body-parser` 1.20.9,
  `path-to-regexp@<0.2` 0.1.13, `express` 4.22.3, `react-router` 7.18.7.
  - The `path-to-regexp` override is scoped to the 0.1 line (express 4's copy). An unscoped one also forced
    `@nestjs/core`'s declared 3.3.0 down to 0.1.13, across a major; scoped, `@nestjs/core` resolves 3.3.0 again and the audit
    gate still passes. No other override crosses a major except `multer` (R1, below).
  - `multer` 1 to 2 crosses a major (Ruling R1). The advisories have no 1.x fix, the code imports only `memoryStorage`, and
    the import e2e specs cover the upload path.
  - **Remove the `unzipper` override when `exceljs` changes.** exceljs 4.4.0 (the latest) pins unzipper 0.10.x, which has a high
    advisory. The override forces 0.12.5 under it, and it was exercised only by the xlsx import specs. A later exceljs that
    brings its own fixed unzipper makes the override unnecessary, and a stale override would hide a newer one.
- **The gate.** `ci.yml`'s `check` job runs `pnpm audit --prod --audit-level high` after install. Moderates and lows, and
  dev-only advisories, are reported and never gate.
- **Ignored by GHSA id** in `package.json` `pnpm.auditConfig.ignoreGhsas`, for an advisory fixed only in a new major:

| GHSA | Package | Why acceptable | Gap-26 upgrade |
|---|---|---|---|
| GHSA-mrhx-c7xc-m3w5 | zod 3.23.8 | Advisory targets zod 4 `$ZodArray.handleArrayResult`, absent from 3.23.8 (flagged by version range only). Zod 3 has an analogous no-early-exit issue build, but it is reachable unauthenticated only under the 100 kb limit (few MB). Authenticated `/sync/commands` allows 2 MB (est. ~100 MB transient per request, no persistence). | zod 4 (>=4.6.6) |

  **Update 2026-12-20 (M25 Task 5):** done. zod is 4.6.7 (the row's 3.23.8 was 3.25.76 by then), and the ignore list and
  `pnpm.auditConfig` are removed from the root `package.json`; the audit gate passes with nothing ignored. An oversized
  array now stops at its length check, so the reachability note below no longer applies.

  Reachability, for the one ignored high: `/sync/commands` is authenticated and its outer array is capped at 50, but zod 3 still
  visits every element of an oversized array before reporting the cap. A body of tiny failing elements could allocate on
  the order of 100 MB of issue objects for one request. That is an estimate, not a measurement. Optional hardening, not
  done: a length check before zod on `/sync/commands`.
- **Moderates left, not ignored** (they do not gate): `@nestjs/core` GHSA-36xv-jgw5-4q75 (NestJS 11), `i18next`
  GHSA-6jcc-5g8w-32mx (i18next 26), `glob` GHSA-c6wh-w8c3-cv3g and `uuid` GHSA-w5hq-g745-h8pq (both under exceljs),
  `file-type` GHSA-5v7r-6r5c-r473 and GHSA-j47w-4g3g-c36v (NestJS 11), and two low `webpack` ones under the Sentry plugins.
- **Dependabot (M11-h).** `.github/dependabot.yml`: monthly, npm in two groups (production, development) and
  github-actions in one, `open-pull-requests-limit: 2`. The npm groups take `update-types: [minor, patch]` only, and an npm
  `ignore` drops `version-update:semver-major` for every dependency: majors (zod 4, NestJS 11, i18next 26 and the rest) are
  gap 26's planned upgrades, and in the monthly group they would keep the PR red so the routine bumps never land. GitHub's
  security updates stay on (a repository setting, unchanged) and are not affected by the version-update `ignore`, so an
  advisory still opens a PR at once. Cost if wrong: routine bumps wait up to a month, and a major arrives only by hand.
- **Gitleaks (M11-i).** `.github/workflows/secrets.yml` runs on every pull request (docs-only ones too) and on demand. It
  downloads gitleaks **8.30.1** and checks the tarball against a pinned sha256 before it runs, rather than using the
  marketplace action, whose licence terms differ by account type. It scans the full history:
  `gitleaks git --config .gitleaks.toml --redact --exit-code 1 .`. 8.21.2 was tried first and ignores `[[allowlists]]`.
- **The allowlist** (`.gitleaks.toml`) has 12 entries. Each names one file by an anchored path regex, one rule, and a regex
  for the exact value, so a real key of the same kind in the same file still fails. They cover: the fixed non-secret
  `PLATFORM_MFA_KEY` in `.env.example`, `.env.test.example`, `ci.yml` and `boot-guard.e2e-spec.ts`; the fake passwords in
  `logging` and `security-headers` specs; test constants in `ResetPassword.test.tsx`, `VerifyEmail.test.tsx` and `Users.test.tsx`; a sample Paystack
  response; the fake Paystack key in `paystack.provider.test.ts`; and the `PASSWORD_ALPHABET` character set in
  `users.service.ts`.
- **History.** Gitleaks found 12 candidates over 498 commits. All 12 were read unredacted and are fixtures or placeholders. **No
  secret needs rotating.** A real secret found later in history is an owner rotation item, never a history rewrite.
  Re-run over the full history at the end of M11 (gitleaks 8.30.1, this config): one more candidate, the fake token
  constant in `VerifyEmail.test.tsx` (added in M11 Task 5), allowlisted as the 12th entry; then no leaks found over the
  whole history. Every new fixture can
  trip the scan, so the final gate of a milestone re-runs it over the full history.

**Consequences.**
- An ignored advisory that is reachable stays until its major upgrade; each ignore names the gap-26 upgrade that removes it.
- The audit gate fails the PR when a new high lands, which will happen. The answer is an upgrade, or one more ignore with the
  same reachability note.
- Gitleaks costs about 30 seconds a PR. It is a separate workflow, so it does not lengthen `ci.yml`.
- An allowlisted fixture changing its value fails the scan until its regex is updated. That is intended.
- The YAML of `secrets.yml` and `dependabot.yml` was not machine-parsed locally. The first PR run is its first validation.

---

## D-091 — `/.well-known/security.txt` names the support line, and expires in a year (M11, gap 24, Ruling M11-f)

**Date:** 2026-12-11
**Status:** Decided. Built (`a41ef3d`); `apps/web/public/.well-known/security.txt`.

**Context.** Gap 24: no security contact for researchers. The domain exists now. There is no monitored security mailbox.

**Decision.**
- **Contact** is the published WhatsApp support line, `https://wa.me/254795029950` (the number in `docs/runbooks/incident.md`).
  A `mailto:` is added when the owner names a monitored security mailbox. Other fields: `Expires: 2027-12-11T00:00:00.000Z`,
  `Preferred-Languages: en, ar`, and `Canonical`.
  **Update 2026-12-12:** the owner set up `security@raseedstock.com` (ImprovMX forwarder, apex MX on Hostinger DNS) and a
  test message arrived; it is now the first Contact, with the support line second. `info@raseedstock.com` (same forwarder)
  is shown in the landing footer for general enquiries.
- **Serving.** Caddy has a `handle /.well-known/*` with `file_server`, ahead of the SPA fallback, so an unknown path under it
  is a 404 and not `index.html`. The response is `text/plain; charset=utf-8`, with `nosniff` and no cache. The service
  worker's `navigateFallbackDenylist` gains `/^\/\.well-known\//`, and `scripts/check-sw.mjs` now requires both denylist entries.
  Checked against a real Caddy in Docker: 200 text/plain for the file, 404 for `/.well-known/nope`, the SPA unchanged at `/items`.
- **Renewal is a CI reminder.** `apps/web/security-txt.test.ts` fails inside 30 days of `Expires` (and when `Expires` is more
  than 366 days ahead). **From about 2027-11-11 every PR's CI is red until the file is renewed. That is intended.** The yearly
  renewal line is in checklist 24.

**Consequences.**
- Researchers reach the support line, not a security inbox (the cost named in M11-f).
- The renewal test reads the real clock and has no fake-timer boundary test.

---

## D-090 — Signup abuse: verification shortens the trial, there is no CAPTCHA (M11, gap 9, Rulings M11-a to M11-e)

**Date:** 2026-12-11
**Status:** Decided. Built (`e92d880`, `cceccc5`, `58aad4b`, `ab16c5f`, `fa97373`). **Amends** HANDOVER §6's 7-day trial, as D-048 implemented it: a signup now starts with 3 days. **Superseded in part by D-094:** Ruling M11-c, a signup must now give an email.

**Context.** Gap 9: once signup is public, anyone can farm free trials with throwaway mailboxes. Cloudflare Turnstile would
widen the whole app's enforced `script-src 'self'` and `frame-src 'none'`, add a subprocessor and need keys the owner creates.

**Decision.**
- **Verification shortens the trial; it does not block (M11-a).** A self-serve signup starts with 3 days
  (`UNVERIFIED_TRIAL_DAYS`). Verifying the signup email sets `trialEndsAt` to company creation + 7 days, never shortening a trial
  that already ends later. The status is re-resolved, so a READ_ONLY company that has never paid (`periodEndsAt` null) returns to
  TRIALING when the new end is still ahead. The update is compare-and-set and retries once, so a lapse racing a verification
  cannot lose the restore. Only a TRIALING or READ_ONLY company is touched (Ruling R6): verifying gives a GRACE or CANCELLED
  never-paid company nothing.
- **No CAPTCHA (M11-b).** The per-IP signup throttle (5 per 15 minutes) and the 3-day window are the controls. **Trigger to
  revisit:** farming seen in the platform console (many unverified short-trial companies).
- **Phone-only signups (M11-c)** get 3 days and cannot extend until an SMS channel exists. They can still pay. The banner says
  so, with a link to billing. *Superseded by D-094: signup now requires an email, so only owners from before that change are phone-only.*
- **Existing users (M11-d).** The migration `20261212100000_m11_email_verification` sets `"emailVerifiedAt" = now()` for every
  user with an email, the synthetic user included, and asserts none is left unverified. Existing trials keep their
  `trialEndsAt`. Users created by a manager, the pilot loader or `migrate-pilot` are not signup owners: their column stays
  null and nothing reads it. The migration lifts FORCE RLS on `users` for the update and restores it in the same transaction.
- **The token (M11-e).** 48 hours, single use, stored as a sha256 digest (`email_verification_tokens`, the shape of
  `password_reset_tokens`), bound to the address it was sent to. If the user's email changed since, the token is refused. A resend
  replaces every earlier unspent token. Every refusal (unknown, used, replaced, expired, changed address, deactivated user)
  is one 400 `VERIFICATION_TOKEN_INVALID` with an identical body. A valid link of an already-verified user answers 200 and changes nothing.
- **The signup owner (Ruling P2).** No schema marker exists, so the owner is the earliest-created MANAGEMENT user of the
  company (by `createdAt`, then `id`), deactivated users included. Signup creates exactly one user, so this holds. If that user
  is demoted out of MANAGEMENT, the next-earliest manager becomes the owner, which allows at most one 7-day restore, and
  only while the company has never paid.
- **Routes.**
  - `POST /auth/verify-email`: public, no session issued, answers `{ verified: true, trialRestored }` (`trialRestored` is
    true only when this verification moved the trial to a creation + 7 days still ahead), with its own throttle bucket (10 per 60 s; `AUTH_VERIFY_RATE_LIMIT` and
    `AUTH_VERIFY_RATE_TTL`, defaults in `env.ts`, so no new variable is required). The existing `@SkipThrottle` uses now
    go through `skipAllBut(bucket)`, so the new bucket cannot silently count other routes. Its digest lookup is call 7 of 7 of
    `unsafeCrossTenantAuth` in `auth.service.ts`.
  - `POST /me/verification-email` (resend): 202, owner only (Ruling R4), so a manager-created user gets 403 `FORBIDDEN` and
    never a link. 409 `EMAIL_NOT_SET` (Ruling P1) for a user with no email, 409 `ALREADY_VERIFIED`, and 429 past 3 sends an hour per user.
  - `GET /me` carries `emailVerified` and `trialVerification: 'available' | 'phone-only' | null` (Ruling R3). The banner keys on
    that field and not on `emailVerified`, which is false for manager-created users.
- **Errors and audit.** `VERIFICATION_TOKEN_INVALID`, `ALREADY_VERIFIED` and `EMAIL_NOT_SET` are appended with en and ar text.
  `EMAIL_VERIFIED` is audited after the commit (D-009) with ids and `after.trialEndsAt`, never the address. A status change
  also audits `SUBSCRIPTION_STATUS_CHANGED` with `source: 'email-verified'`.
- **Web.** `/verify-email` (public, not in the PWA denylist; the token leaves the URL at once and the call is made once under StrictMode)
  and an unverified-trial banner in the app shell with a resend button and a 60 s cooldown. The page says the 7-day trial is
  restored only when the API says `trialRestored`, else just "your email is verified". The banner never shows a past end date:
  while READ_ONLY it says the trial has ended and verifying brings back 7 days. The phone-only line shows the company's real
  `trialEndsAt` (or "has ended"), never a 3-day count, because a phone-only company created before M11 keeps its 7 days
  (M11-d). The signup, landing and
  `index.html` copy now say "7 days when you verify your email (3 days otherwise)" (Ruling R7).
- **`pilot:load` owners (Ruling R5)** start with 3 days and get a verification email like any signup, because the loader uses the
  real signup path. They verify, or pay.

**Consequences.**
- A farmer gets 3 free days per mailbox, not 7. A real customer who misses the email has 3 days and a visible banner to fix it.
- Scripted signups remain possible, each limited to a 3-day read-write window.
- A manager-created user cannot prove their address (nothing reads it).
- `/me` runs extra owner, user and company queries for `trialVerification`. The resend email says 7 days even when the owner
  is past creation + 7 days (reachable only through the API; the banner is hidden). `restoreTrial` returns null silently
  after two lost writes.
- The signup path writes its first token inside the signup transaction, so `raseed_auth` has INSERT on `email_verification_tokens`
  (with an `auth_bootstrap_insert` policy), the one difference from `password_reset_tokens`. It has no UPDATE or DELETE.
- Tests: `test/email-verification.e2e-spec.ts` (16), the changed `auth`, `subscriptions`, `subscription-readonly`, `billing` and
  `load-pilot` specs, `rls.e2e-spec` and `platform-role.e2e-spec` for the new table, `routes/VerifyEmail.test.tsx`,
  `components/VerificationBanner.test.tsx`, and the browser spec `e2e/email-verification.spec.ts`.

---

## D-089 — Chosen passwords are checked against known breaches (M10, gap 10, Ruling M10-f)

**Date:** 2026-12-11
**Status:** Decided. Built in `src/auth/breached-password/`; live only when `BREACHED_PASSWORD_CHECK` resolves to `hibp`.

**Context.** Checklist 08 asks for a breached-password check. Password reuse across sites is the common way
a tenant account is taken over, and the per-IP and per-account limits (D-085, D-086) do not stop someone who
signs in with a password that is already on a public list.

**Decision.** When a password is **chosen**, the API asks the Have I Been Pwned range API
(`https://api.pwnedpasswords.com/range/<prefix>`) whether it appears in a breach.
- **k-anonymity.** Only the first 5 hex characters of the password's SHA-1 leave the server. The 35-character
  suffixes that come back are compared locally. The request sends `Add-Padding: true`, so every answer has a
  similar size, and padding rows (count 0) are ignored.
- **Any count of 1 or more is refused** with 400 `PASSWORD_BREACHED` (en and ar text in `errors.json`).
- **Where it runs:** signup, `POST /auth/change-password`, `POST /auth/reset-password`, and the platform-admin
  creation script (`create-platform-admin.ts`). **Where it does not:** login (a user whose password is already
  breached can still sign in and is not locked out), and server-generated temporary passwords (MANAGEMENT's
  reset and the pilot loader), which are random.
- **Fail-open, 3 second timeout.** A timeout, a transport error, a non-200 answer or a body that is not
  `SUFFIX:COUNT` lines lets the password through and logs one `warn` line holding the reason only: never the
  password, its hash or the prefix. An HIBP outage must not stop anyone setting a password or resetting a
  forgotten one.
- **Setting:** `BREACHED_PASSWORD_CHECK=hibp|off`. Default `hibp` in production, `off` everywhere else, so
  development, the test suite and the production-mode compose stacks (`docker-compose.staging.yml` sets it
  `off`) make no outbound call. The e2e suite replaces `fetch`.

**Consequences.**
- During an HIBP outage a breached password can be chosen (the cost named in M10-f). The `warn` line is the
  signal that the check is not running.
- The API makes an outbound HTTPS call to one third party on those four paths. Nothing that identifies the
  user or the password leaves the process; add `api.pwnedpasswords.com` to the subprocessor list when the
  legal documents are written (checklist 15).
- Existing passwords are not re-checked. Only a change, a reset or a new signup meets the check.
- Tests: `test/breached-password.e2e-spec.ts`, `src/auth/breached-password/breached-password.checker.test.ts`.

---

## D-088 — Platform admins sign in with a mandatory TOTP; recovery codes and a CLI reset (M10, gap 7, Rulings M10-a, M10-b, M10-c)

**Date:** 2026-12-11
**Status:** Decided. Built; the owner enrols both admins right after the release. **Superseded in part:**
D-053's statement that `POST /platform/auth/login` returns `accessToken`.

**Context.** A platform admin can open every company (D-053). One password was all that stood between the
internet and every tenant's stock and prices, and the audit listed 2FA as gap 7. Tenant users are a harder
case: TOTP for them touches offline login and the single active device rule.

**Decision.**
- **Scope (M10-a).** TOTP is mandatory for platform admins only. **Tenant-user 2FA is deferred to a later
  milestone**, and until then a tenant account takeover by password alone stays possible (the cost named
  in M10-a). Gap 7 is therefore half closed.
- **Enrolment is forced at the next sign-in (M10-b).** There is no pre-provisioning. An admin with no
  authenticator gets `MFA_ENROLL_REQUIRED` after the password and must enrol before any token is issued. The
  cost: anyone who already holds an un-enrolled admin's password could enrol first, so **the owner signs in
  and enrols both admins right after the release.**
- **Algorithm.** RFC 6238 TOTP (HMAC-SHA1, 6 digits, 30 second steps), implemented in `src/platform/mfa/totp.ts`
  with no new dependency. A code is accepted for the current step and one step either side, and only for a
  step **greater than the last accepted one**, so a code never verifies twice. The step is spent by one
  conditional UPDATE that must touch exactly one row, so two parallel requests with one code let exactly one
  through.
- **Recovery codes.** Enrolment issues 10 single-use codes (`xxxxx-xxxxx`, 50 bits), shown once. Only their
  sha256 is stored. A code is spent by one conditional UPDATE, case and hyphen ignored.
- **Secrets at rest.** The authenticator secret is stored AES-256-GCM encrypted (`v1.<iv>.<tag>.<ciphertext>`)
  under `PLATFORM_MFA_KEY`, base64 of 32 bytes. **The boot guard (D-058) refuses to start in production** when
  the key is missing, is not exactly 32 bytes, or decodes to a development placeholder (text containing
  `dev-only`). Outside production, with no key, the MFA routes answer `INTERNAL` (R3); `.env.example`,
  `.env.test.example` and `ci.yml` carry a fixed non-secret key.
- **The sign-in shape changes (R11).**
  - `POST /platform/auth/login` no longer returns a token. It returns `{ status: 'MFA_REQUIRED' | 'MFA_ENROLL_REQUIRED', mfaToken }`.
  - The `mfaToken` is a JWT with its own audience (`raseed-platform-mfa`), the stage it opens, and the admin's
    `sessionVersion`, valid **5 minutes**. It is not a bearer token, and a bearer token is not an MFA token.
  - Three new public, login-throttled routes finish the sign-in: `POST /platform/auth/mfa/enroll/start`,
    `/mfa/enroll/confirm` and `/mfa/verify`. Confirm and verify return `{ accessToken, expiresIn, admin, … }`
    (confirm adds `recoveryCodes`).
  - Enrolment is one-shot: confirming bumps `sessionVersion`, so every earlier MFA token dies, and `enroll/start`
    is refused once enrolled. An abandoned enrolment is replaced by the next `enroll/start`.
  - A verify-stage MFA token is **reusable within its 5 minutes**: a wrong code does not burn it, but each
    try spends the per-account budget (D-086).
- **Budget (R10, R14).** Password guesses and code guesses share one per-account budget (10 per 15 minutes).
  The password step alone does not clear it while MFA is pending; a full token does. `enroll/start` does not
  spend budget (it only stores a fresh secret); `enroll/confirm` and `verify` do.
- **Lost device (M10-c).** Two paths. One of the 10 recovery codes (`/mfa/verify` with `recoveryCode`), or
  `pnpm --filter @raseed/api platform:reset-mfa --email <email>` run with production database access, on
  Railway through `railway ssh` into the `api` service (R13). The reset clears every MFA column, bumps
  `sessionVersion`, clears the admin's per-account count (R8) and audits `PLATFORM_MFA_RESET` with no admin as
  actor and `via: cli`. With `PLATFORM_ADMIN_PASSWORD` set (never argv), it also replaces the password in the
  same UPDATE, after the create-admin length rule and breached-password check; a refused password changes
  nothing (Ruling R15). The runbook is `docs/runbooks/platform-mfa.md`. The cost: if both admins lose their
  device and their codes, recovery needs Railway access.
- **Audit.** Enrolment, a wrong code, a recovery code spent and a CLI reset each write a platform audit row
  (D-087). No code, secret or recovery code is logged or stored in plaintext (`platform-mfa.e2e-spec.ts` captures
  the log stream and searches it).
- **The pilot loader** (`pilot:load`) refuses by default: an un-enrolled `PILOT_PLATFORM_EMAIL` stops it with
  `PILOT_PLATFORM_MFA_ENROLL_REQUIRED` (an enrolled one with `PILOT_PLATFORM_MFA_ENROLLED`) before its first
  write, so a run against production cannot enrol, and lock out, a real admin. Only with `PILOT_PLATFORM_ENROL=1`,
  which `staging-up.sh` and `staging-smoke.sh` pass for their throwaway admin, does it enrol the admin through the
  API with a code it computes and discard the secret and the recovery codes. That admin is then not usable in the
  console until `platform:reset-mfa` runs and a person enrols a device (`docs/OPERATIONS.md`). Against production,
  the owner enrols in the console first and records the activation payments there (final review I1).

**Consequences.**
- **`PLATFORM_MFA_KEY` is a recovery secret.** Losing it or rotating it makes every stored authenticator
  secret unreadable, so every admin is reset by the CLI and re-enrols. It must be set on the `api` service
  **before** M10 is released, or the boot guard stops the deploy. Store it like the age key
  (`docs/runbooks/credential-rotation.md`).
- Any other client of `/platform/auth/login` breaks. The only one is the web console, which is updated in the
  same release.
- The per-account limit lets someone keep a known admin email locked out (D-086); the CLI reset is the way out.
- Tests: `test/platform-mfa.e2e-spec.ts`, `test/platform-audit.e2e-spec.ts`, `src/platform/mfa/*.test.ts`,
  `src/config/env.test.ts`, `PlatformMfa.test.tsx`, and the browser spec `e2e/platform-mfa.spec.ts`.

---

## D-087 — A platform audit table; the IP is stored in the rows (M10, gap 12, Ruling M10-g; amends D-063)

**Date:** 2026-12-11
**Status:** Decided. Built (migration `20261211120000_m10_platform_audit`). **Amends D-063.** **Superseded in part by D-093 (M11):** the SQL deactivation step is replaced by `platform:admin deactivate`.

**Context.** D-063 kept the platform admin's sign-in IP only in the log line, because the platform realm had
no audit table (Ruling M7-i) and HANDOVER §13 keeps personal data out of logs. A log line is not a record: it
rotates away, it is not queryable from the console, and it says nothing about what the admin did after
signing in.

**Decision.** `platform_audit_logs`: one row per platform sign-in, failed sign-in, MFA event and console
action.
- **Columns:** `id`, `platform_admin_id`, `action`, `company_id`, `details` (JSON), `ip`, `request_id`, `at`.
  Actions (`PLATFORM_AUDIT_ACTIONS`): `PLATFORM_SIGNED_IN`, `PLATFORM_SIGN_IN_FAILED`, `PLATFORM_MFA_ENROLLED`,
  `PLATFORM_MFA_FAILED`, `PLATFORM_RECOVERY_CODE_USED`, `PLATFORM_MFA_RESET`, `COMPANY_VIEWED`,
  `PAYMENT_RECORDED`, `SETUP_FEE_RECORDED`, `EXPORT_SERVED`, `EXPORT_RESET`.
- **The IP is now stored in the row (M10-g).** D-063's reason to keep it only in the log is gone. The log line
  keeps its `ip` field too, because `scripts/staging-up.sh` reads it for its `TRUST_PROXY` probe.
- **Kept indefinitely.** A purge job comes later if retention policy needs one (checklist 15). A purge of
  `platform_audit_logs` needs a migration that changes the append-only trigger, which refuses DELETE to every role.
- **A failed sign-in** stores the admin id when the typed email matches an admin, and null otherwise. **The
  typed email is never stored.** A sign-in refused 429 by the per-account limit writes nothing. A sign-in by
  an inactive admin is audited as failed (R9), after the password check.
- **Append-only.** `raseed_platform` holds SELECT and INSERT only; `raseed_app`, `raseed_auth` and PUBLIC hold
  nothing. A trigger (`platform_audit_logs_append_only`, **the repo's first trigger**) refuses UPDATE and DELETE
  to **every role, the owner included**, so whoever holds the migration role cannot rewrite the operators' own
  trail either. TRUNCATE fires no row trigger, which the test reset relies on.
- **`company_id` has no foreign key**, so a company's rows survive its deletion. `platform_admin_id` has one
  (NO ACTION): **an admin with audit rows cannot be deleted. Deactivate it instead.** Until an admin-maintenance
  CLI exists (M11), deactivation is an owner-run SQL step (as the Postgres superuser, `railway connect postgres`),
  and only with the owner's go:
  `UPDATE platform_admins SET active = false, "sessionVersion" = "sessionVersion" + 1 WHERE email = '...'`
  (`docs/runbooks/platform-mfa.md` section 3; final review I3, Ruling R15).
  *Superseded in M11 by D-093: `platform:admin deactivate --email` does this, refuses the last active admin, and the SQL step is retired.*
- **Writes are best-effort and after commit** (D-009), so an audit failure cannot undo a payment.
- **Read:** `GET /platform/audit`, newest first, keyset-paged by an opaque `(at, id)` cursor (limit 1 to 100).
  The console has a "Sign-ins and actions" view with en and ar labels for every action.
- The table is not a tenant table: no RLS, not in `TENANT_MODELS`.

**Consequences.**
- The platform realm now has the audit trail checklist 09 asks for ("all platform admin actions audited").
- IPs of platform admins are personal data held without end: the retention question moves to checklist 15.
- `PlatformDirectoryService` holds 20 cross-tenant call sites (17 by M10, 3 for the M11 admin-maintenance CLI), each marked "cross-tenant call N of 20".
- Tests: `test/platform-audit.e2e-spec.ts` (including the grants and the trigger), `PlatformAudit.test.tsx`.

---

## D-086 — A per-account failed-login limit of 10 per 15 minutes (M10, gap 8, Ruling M10-d)

**Date:** 2026-12-11
**Status:** Decided. Built; settings `AUTH_ACCOUNT_FAIL_LIMIT` and `AUTH_ACCOUNT_FAIL_TTL`. **Replaces D-029
requirement 3's per-account counter columns** (`failedLoginCount`, `lastFailedLoginAt`) with a bucket in the
shared store (D-085).

**Context.** The per-IP login throttle (D-008) stops one address. A guesser spread over many addresses meets
no ceiling per account. The audit asked for a counter per account.

**Decision.** **10 attempts per 15 minutes per identifier**, on top of the per-IP throttle, for tenant users
and platform admins. Over the limit the answer is `RATE_LIMITED` (429) with no details, the same as the IP
throttle, for a known and an unknown identifier alike, so the lock is not an account-existence oracle.
- **Reserve, then verify (R6).** Each attempt spends one unit in one atomic upsert **before** the password is
  checked, and a success gives it back. So at most 10 attempts per window reach the verify however many arrive
  at once (the test fires 20 in parallel).
- **What counts.** Everything that is not a success, an inactive account included (`ACCOUNT_INACTIVE` is not a
  success). The window is fixed: it opens at the first attempt and does not slide.
- **The key (R7).** Resolved to an account: `acct:<scope>:id:<id>` (scope `user` or `platform`), so one user
  signing in by email and by phone shares one budget. Not resolved: `acct:<scope>:h:<HMAC-SHA256 hex>` of the
  trimmed, lowercased identifier, under a key derived by HKDF-SHA256 from `JWT_ACCESS_SECRET` with info
  `raseed-account-lock`. Keyed, not a plain hash, because emails and phone numbers are a small enough space
  to reverse a bare digest by dictionary. No plaintext identifier is ever stored.
- **What clears it.** A successful sign-in, a password reset (the emailed link, and a MANAGEMENT reset through
  `POST /users/:id/reset-password`, which became a `@ManualTenantTransaction` route so the count is cleared
  after the reset commits: final review I2) and a password change. For a platform admin the
  password step alone does **not** clear it while MFA is pending; a full token does, so password and
  code guesses share one budget (R10, D-088).
- **Settings:** `AUTH_ACCOUNT_FAIL_LIMIT` (default 10), `AUTH_ACCOUNT_FAIL_TTL` seconds (default 900).

**Consequences.**
- **Anyone who knows an admin's or a user's email can keep that account locked out** in 15-minute windows
  (the cost named in M10-d). A tenant user's way out is a password reset, which clears the count. For a platform
  admin it is the CLI reset (D-088, R8). The lock does not notify the user; that is not built.
- Rotating `JWT_ACCESS_SECRET` changes the HMAC key, so counts held under an unresolved identifier start over.
  Counts for real accounts are keyed by id and are unaffected.
- Every login now costs a second small write (the account bucket) beside the IP bucket (D-085).
- Tests: `test/auth-account-lock.e2e-spec.ts`, `src/auth/account-lock.service.test.ts`.

---

## D-085 — The rate-limit store is Postgres, shared by every instance (M10, gap 8, Rulings M10-e, M10-h)

**Date:** 2026-12-11
**Status:** Decided. Built (migration `20261211100000_m10_rate_limits`). **Supersedes D-008's "per process"
note and D-029 requirement 1** (a shared store "before any second API instance runs"); the store is Postgres,
not Redis.

**Context.** `@nestjs/throttler`'s default storage is a Map in each process. With two API instances every
bucket exists twice and the effective limit is N times the setting; every restart forgot all counts. D-029
asked for Redis before a second instance. The project's spend cap leaves no room for a Redis service (M10-e).

**Decision.** A `PgThrottlerStorage` (`src/auth/pg-throttler.storage.ts`) implements the throttler's storage
contract over one table, `rate_limit_buckets` (`key`, `hits`, `expires_at`, `blocked_until`).
- **Fixed window.** A bucket counts hits until `expires_at`; the next hit opens a new window at 1. Over the
  limit the bucket is blocked until `blocked_until`; a blocked request is not counted.
- **One statement per increment** (an upsert), so concurrent requests on any instance cannot lose a hit. Time
  is the database's `now()`, the one clock every instance shares. About one increment in a hundred also deletes
  expired buckets.
- **The same storage serves the per-account limit** (D-086): `AuthModule` builds one instance and exports it.
- **Keys are hashes** (the throttler's own key, or an HMAC of an identifier), never a plaintext identifier.
- **Role (M10-h).** Requests reach the store before any tenant is known, so it uses the `raseed_auth` client.
  `raseed_auth` gets SELECT, INSERT, UPDATE and DELETE on `rate_limit_buckets` and nothing else new;
  `raseed_app` and PUBLIC get nothing, and the migration asserts the ACL. The table is platform-global: no RLS,
  not in `TENANT_MODELS`.
- **`src/auth/pg-throttler.storage.ts` is the second ESLint-allowed consumer of `unsafeCrossTenantAuth`**
  (after `src/auth/auth.service.ts`), with its call sites marked "rate-limit call N of 4" and counted by the lint
  rule.

**Consequences.**
- **Buckets persist across restarts and deploys.** A client who hit the limit is still limited after a
  redeploy, and a deploy no longer resets a lockout.
- A second API instance is now safe as far as rate limits go. `TRUST_PROXY` (D-077) still has to be right,
  or all clients share one bucket.
- A few extra small writes per auth request: one per throttled route hit, two on login. Fine at pilot scale
  (M10-e); the table stays small because windows expire and are purged.
- Tests: `test/pg-throttler-storage.e2e-spec.ts`, `test/auth-throttle.e2e-spec.ts`.

---

## D-084 — RPO 6 h and RTO 4 h (M9; owner decided 2026-12-11)

**Date:** 2026-12-11
**Status:** Decided by the owner on 2026-12-11 (first proposed as RPO 24 h, RTO 4 h).

**Context.** Checklist 17 asks for an RPO (data loss tolerated) and an RTO (downtime tolerated). The
nightly offsite backup (D-082) and Railway's daily volume backup both give at most a day of loss. The
restore drill (`docs/runbooks/restore.md`) takes under a minute locally for a small database, and a
real recovery adds fetch, decrypt, redeploy and DNS.

**Decision.** **RPO 6 hours, RTO 4 hours.** The `backup` cron service runs every 6 hours (`30 */6 * * *`
UTC) instead of nightly, and its Better Stack heartbeat expects a ping every 6 hours (1 hour grace).
- **Railway volume backups are not available**: backup schedules need a Railway Pro workspace, and this
  one is not (2026-12-11). The offsite R2 backup is therefore the only backup layer, which is why it runs
  four times a day. Each run overwrites that day's `daily/YYYY-MM-DD.dump.age`, so R2 keeps the last run
  of each day for 35 days.
- An RPO under 6 hours needs still more frequent logical backups or WAL archiving (point-in-time
  recovery). Neither is built. Railway's Postgres does not give PITR by default; check the plan before promising it.
- The offsite retention (35 daily, 400 monthly) is also a default awaiting the owner (D-082).

**Consequences.**
- The restore runbook and the region-outage runbook quote these numbers and mark them **[owner]**.
- The first real offsite restore drill ran on 2026-12-11 (`docs/runbooks/restore.md`, drill log): about
  2 minutes for the data itself. A full recovery adds a new Postgres service, the API's database URLs and
  checks, estimated at 1 to 2 hours, inside the 4 hour RTO.

---

## D-083 — A dedicated synthetic test tenant, probed every 15 minutes (M9)

**Date:** 2026-12-11
**Status:** Decided. The tenant and user are created by the owner; the script is built.

**Context.** `/health` says the process and database are up. It does not say a user can sign in and load
the dashboard through the web origin, the proxy chain and the auth path. Checklist 16 asks for a scripted
login and dashboard load every 15 minutes on a test tenant.

**Decision.** A Railway cron service (`docker/ops/synthetic.sh`, schedule `*/15 * * * *`) calls
`GET /api/health/ready`, `POST /api/auth/login` and `GET /api/dashboard` as one dedicated user in one
dedicated company, and pings a Better Stack heartbeat (`/fail` on a failure).
- **The user must be dedicated.** A login ends that user's other session (the single active device rule),
  so a real person's account would be signed out every 15 minutes.
- Each run writes a login audit row (about 96 a day) in that tenant. This is accepted: it is a test
  tenant, and audit rows are small.
- **The login carries a device id.** The login schema requires a non-empty `deviceId`, so the body is
  `{identifier, password, deviceId}` with `deviceId` from `SYNTHETIC_DEVICE_ID`, defaulting to the fixed
  `raseed-synthetic-check` when unset or empty. A fixed value keeps the user on one device across runs.
  The first build sent no `deviceId`, and every run would have been a 422 ping to `/fail`.
  `scripts/ops-job-test.sh` now runs the script against a stub that validates the body in the shape of
  the login schema (a missing or blank `deviceId` is a 422), so the same omission fails the test.
- The script keeps the password and token out of every argument list, and prints only the step, status and
  time. It sends no email and no real data.

**Consequences.**
- The test tenant appears in the platform console and any company counts. It must not be given real data
  and must stay out of customer-facing numbers (analytics, when they exist).
- A password rotation (`docs/runbooks/credential-rotation.md`) of this user needs the cron service variable
  updated too.
- **Cost, with D-082:** the two cron services bill only while running. The synthetic job is about 96 short
  runs a day and the backup one run a day. On a small container this is an estimate of well under $1 a
  month (a few tens of vCPU-minutes and a few GB-minutes of memory a day), against the $30 workspace hard
  stop and the $15 alert (`docs/DEPLOY-RAILWAY.md` section 11). It is an estimate, not a measurement:
  read the Railway usage page a week after the services go live and correct this entry.

---

## D-082 — Encrypted offsite backups to another provider; `raseed_backup` and `age` (M9)

**Date:** 2026-12-11
**Status:** Decided, except the retention defaults, which wait for the owner **[owner]**.

**Context.** Railway's volume backups live inside Railway: they do not survive losing the project or the
account (`docs/OPERATIONS.md` section 2). Checklist 17 asks for an independent, encrypted, offsite backup.

**Decision.**
- **A cron service** (`docker/ops/backup.sh`, image `docker/ops/Dockerfile`, `30 0 * * *` UTC) streams
  `pg_dump --format=custom` through `age` to a temporary file and uploads it with `rclone` to an
  S3-compatible bucket at a provider other than Railway (Cloudflare R2 suggested). It writes to
  `.incoming/<name>`, then moves it to `daily/YYYY-MM-DD.dump.age`, and on the 1st also to
  `monthly/YYYY-MM.dump.age`. A final key never holds a partial file. A failure pings `/fail`.
- **Encryption:** `age` to a public key held on Railway. The private key is generated on the owner's
  machine and kept offline in the password manager. The service cannot decrypt its own backups, so a
  compromised Railway project cannot read old ones. **Losing the private key makes every offsite backup
  unreadable.**
- **A role of its own, `raseed_backup`** (`docker/provision-backup-role.sql`): LOGIN, NOSUPERUSER,
  NOCREATEDB, NOCREATEROLE and **BYPASSRLS**, with only CONNECT, USAGE and SELECT. `pg_dump` runs with
  row security off, so a role subject to FORCE RLS fails or sees no tenant rows. This is the one role that
  reads every tenant. It is not an app role: the boot guard still refuses BYPASSRLS on every app URL, and
  it must never be set on `api`. `restore.sh` makes sure the role exists before `pg_restore` and grants
  it SELECT on every restored table and sequence after (`BACKUP_PASSWORD` optional), so a recovered server
  has it and the next backup can read it.
- **Retention is the bucket's lifecycle rules, not the script:** `daily/` 35 days, `monthly/` 400 days,
  `.incoming/` 1 day. These are defaults pending the owner's retention policy **[owner]**.
- **Uploaded files and import originals are not in the backup because they are not stored.** An import
  reads the workbook into memory (multer `memoryStorage`), keeps its hash and parsed rows
  (`import_jobs.fileSha256`, `rows`), and discards the file. Item `imageUrl` is a link, not a stored image.
  If file storage is ever added it needs its own backup (checklist 17).
- **Single-tenant recovery:** `scripts/extract-tenant.sh` writes one company's rows to CSV from a side
  database. The merge back into production is **not built**.
- **Monitoring:** a Better Stack heartbeat `backup` (period 24 h, grace 2 h).

**Consequences.**
- The CI `images` job builds the ops image. The image runs as a non-root user and is 624 MB (the Postgres
  base is 435 MB); a smaller Alpine plus `postgresql16-client` base would cut it and was not taken because
  the brief named `postgres:16-alpine`.
- `docs/OPERATIONS.md` section 1 now lists five roles. The restore drill and `ops-job-test.sh` assert
  `raseed_backup` is BYPASSRLS, not superuser, holds SELECT on every public table and sequence, and holds
  nothing else (`backup_role_check` in `scripts/lib/pg-compare.sh`).
- A dump taken before this role existed carries no `raseed_backup` grants, and the provision script run
  before `pg_restore` grants nothing on an empty database (nor do the default privileges: `pg_restore`
  creates tables as the superuser, then changes the owner). So `restore.sh` runs the idempotent provision
  script again after `pg_restore`. The drill's restore uses such a dump, so it covers this.
- The pg_dump connection string is on the dump's command line inside the single-purpose container, the
  same exposure as `scripts/backup.sh`.
- Until the owner provides the bucket, key pair and go, nothing runs; the services are not created. A
  real offsite restore drill is owed.

---

## D-081 — Content-Security-Policy on the web origin, and the moved boot script (M9)

**Date:** 2026-12-11
**Status:** Decided. Enforced (not report-only) from the first release that carries it.

**Context.** The web origin had HSTS, nosniff, frame and referrer headers but no CSP (audit gap 6). A
CSP limits what an injected script can do. The one inline script in `index.html` (it sets the document
language and direction before first paint) would have forced `'unsafe-inline'`.

**Decision.**
- `apps/web/security-headers.ts` holds the policy; Caddy sends it on every document response and Vite's
  preview sends it too, so the browser suite runs under the shipped policy. `script-src 'self'`, and
  `connect-src` allows the API origin, the payment provider and `https://*.ingest.de.sentry.io` only.
- **The inline script moved to `/locale-boot.js`**, a classic blocking script in `<head>`, served
  `no-cache`, in the service worker's precache, and **pinned by `scripts/check-sw.mjs`**: the web build
  fails if `sw.js` does not precache it (an offline first load would otherwise break).
- **The browser suite fails on any violation.** A fixture in `e2e/fixtures.ts` instruments every context
  (including those opened in `beforeAll`) and asserts none after each test; a self-check spec proves the
  detector is live. No `'unsafe-inline'` was needed for styles (`style-src 'self'` held across the suite).
- `scripts/staging-smoke.sh` asserts the exact header on `/`, an SPA path and `/sw.js`.

**Consequences.**
- The suite proves no violation on the paths specs exercise. Paths that inject styles at runtime and no
  spec covers, Sentry's own `connect-src` (the suite builds without a DSN), and violations inside service
  worker or worker contexts are not proven. **After the first release with the CSP**, check live with the
  console open: login, Arabic, a PDF export, an Excel export, a test-mode Paystack checkout. Rollback is
  redeploying the previous `web` deployment (`docs/runbooks/rollback.md`).
- Any new third-party origin (a font, an analytics script) needs a CSP change and a suite run first.
- A different Sentry region needs a CSP change too.

---

## D-080 — Liveness and readiness endpoints; `/health` kept as it is (M9)

**Date:** 2026-12-11
**Status:** Decided.

**Context.** `/health` runs one database query and Railway's deploy gate depends on it, as do
`staging-smoke.sh` and the browser suite's test-database guard. A monitor needs a cheap "the process is up"
and a "the database answers" that fails fast.

**Decision.**
- **`GET /health` is unchanged.**
- **`GET /health/live`** answers `200 {"status":"ok"}` and touches nothing else, so a database outage never
  makes a restart look necessary.
- **`GET /health/ready`** runs `SELECT 1` raced against a 2 second timer. On a failure or timeout it
  answers `503 {"status":"unavailable","db":"down"}`, exactly. The response is set directly, not thrown,
  so the error filter does not rewrite it or report it as a 5xx. The underlying error is dropped (it may
  carry a connection string).
- All three are public, unthrottled and not logged. The Better Stack monitor and the synthetic check use
  `/ready`.

**Consequences.**
- A query that times out is not cancelled; it keeps its pooled connection until it settles. A statement
  timeout is audit gap 21.
- The queue half of checklist 16's "ready checks DB and queue" does not apply: there is no job queue.
- The `/health` Railway check stays on `/health`.

---

## D-079 — Sentry as a subprocessor: EU region, scrubbing, 5xx only, off by default (M9)

**Date:** 2026-12-11
**Status:** Decided. Sentry is a new subprocessor and goes on the subprocessor list (audit gap 11).

**Context.** On Railway an exception is invisible unless someone reads logs (audit gap 2). Error tracking
needs a third party that receives stack traces, and the never-send rule is global: no passwords, tokens,
`authorization`, `cookie` or `set-cookie`, request or response bodies, query strings, email, phone or
names. Only request id, `companyId`, `userId`, route, method, status and duration may go.

**Decision.**
- **Provider and region:** Sentry, **EU region** (`*.ingest.de.sentry.io`), because the pilot is in Kenya
  and the EU keeps the data under GDPR-grade terms. The web CSP allows that host only (D-081). **The EU
  region is enforced:** the API refuses at boot a `SENTRY_DSN` whose host does not end in
  `.ingest.de.sentry.io` (`apps/api/src/config/env.ts`, with a message naming the EU requirement), and
  the web build fails on a `VITE_SENTRY_DSN` on any other host (`apps/web/sentry-dsn.ts`, called from
  `vite.config.ts`).
- **Off by default.** No `SENTRY_DSN`, no initialisation. A malformed DSN is refused at boot. A web build
  without `VITE_SENTRY_DSN` contains no Sentry code at all (the import is behind a build-time constant;
  `scripts/check-no-sourcemaps.mjs`, which runs on every web build, fails a DSN-less build in which any
  text file in `dist` mentions `sentry.io` or `@sentry/`);
  with one, a chunk of about 97 KB raw and 33 KB gzipped is added and precached.
- **5xx only.** The exception filter reports status 500 and up. A 4xx is the user's mistake and sends
  nothing. A throwing reporter is caught; the request still answers.
- **Scrubbing before send** (`sentry-scrub.ts`, `scrubWebEvent`): bodies, cookies, query strings and every
  header except user agent and request id are dropped; the user is reduced to its id; emails, bearer tokens
  and URL credentials are pattern-scrubbed from text; stack-frame source lines and variables are removed;
  `extra` is dropped. The SDK is configured with `dataCollection` all off (v11 has no `sendDefaultPii`),
  tracing 0, no session replay or user feedback, and the console integration removed.
- **Prisma errors are reduced** to their class, code and the field names of `meta.target`, because their
  free-text message embeds argument values (names, phones) that patterns cannot catch. The same reduction
  feeds the log line (D-078), including the two swallowed-failure log lines outside the filter (the
  auth-event audit write in `auth.service.ts` and an unexpected sync command failure in `sync.service.ts`,
  both through `safeTrace`). Sentry's global unhandled-rejection and uncaught-exception handlers bypass the
  filter, so `scrubEvent` also replaces the value of any `PrismaClient*Error` exception with its type name
  (and the code, when the original exception has one), keeping a value already in the reduced shape.
- **No React error boundary** (ruling R4): a boundary would be new UI and copy. Sentry's global handlers
  capture uncaught errors and unhandled rejections, which includes React 18 render errors. A render crash
  still blanks the page, as before, but is now reported.
- **Source maps** are built only with `SENTRY_AUTH_TOKEN`, uploaded as hidden maps, and deleted from the
  image after upload; `check-no-sourcemaps` fails the build if a `.map` remains. A token build without
  `VITE_RELEASE` fails by design.
- **`SENTRY_AUTH_TOKEN` as a Docker build `ARG`** stays in the **build stage's layers and cache**, visible in
  `docker history` of that stage, not in the runtime image. A BuildKit secret mount
  (`RUN --mount=type=secret`) would keep it out of the layers. Railway passes service variables to the
  build as `ARG`s; **whether Railway offers a build secret mount instead was not verified here** (no
  Railway access in this task): check Railway's Dockerfile documentation before the first token build, and
  switch if it does. Until then, keep the token to the minimum scopes and revoke it if the build cache
  could be exposed (`docs/runbooks/credential-rotation.md`).

**Consequences.**
- **Unhandled rejections still crash the process.** Sentry 11's default `OnUnhandledRejection` mode is `warn`,
  which registers a listener (so Node no longer exits) and prints the raw `reason.stack`, bypassing `toSafeError`.
  `instrument.ts` replaces it with `onUnhandledRejectionIntegration({ mode: 'strict' })`: capture, flush, exit 1,
  and Railway restarts the process, as without a DSN. Strict prints the reason with `console.error` (stack plus
  inspected properties). Without a DSN Node's own crash prints the full stack too, so this is parity, not new
  exposure; the SDK has no hook to print a safe form instead, and it is not monkey-patched. The Sentry event is
  still scrubbed by `scrubEvent`. Covered by `src/instrument.test.ts`.
- Deferred minors, accepted: the API sends the container host name (`server_name`); text in
  `logentry.params` is not scrubbed; `toSafeError` does not walk `cause` or `AggregateError`, so a wrapped
  Prisma error could reach the linked-errors list; non-Error promise rejection values on the web are only
  pattern-scrubbed; the URL-credential pattern misses a raw `/` or whitespace in the user info.
- The source-map upload path and the real SDK in a browser were not exercised (no token or network).
  The first token build on Railway is the test: confirm in Sentry that a stack is source-mapped and carries
  no personal data (checklist 16 "Verify before done", owner).
- Add Sentry to the subprocessor list before public signup.

---

## D-078 — Structured JSON request logs, with a redaction policy (M9)

**Date:** 2026-12-11
**Status:** Decided.

**Context.** Nest's default text logger gave one line per error and nothing per request. Railway's log
viewer and any later log drain search JSON far better, and the request id already exists
(`x-request-id`).

**Decision.**
- **`nestjs-pino` 4.6.1 (pino-http 10.5, pino 9.14), one JSON object per line.** The line is built from a
  whitelist, never from the request or response objects. Request lines:
  `{level,time,pid,hostname,reqId,[companyId,userId],method,path,route,statusCode,responseTime,userAgent,msg}`.
  `companyId` and `userId` come from `req.auth` and appear only when authenticated. Level 40 for 4xx, 50
  for 5xx. `path` is the path without the query string; `route` is the pattern.
- **The error line** from the exception filter (5xx only) is `{reqId,method,path,code,err{type,message,stack}}`.
  Prisma errors are reduced to class, code and target fields (D-079).
- **`/health*` is not logged** (an uptime monitor would drown the log).
- **Redaction policy:** passwords, tokens, the `authorization`, `cookie` and `set-cookie` headers, request
  and response bodies, query strings, email, phone and names are never logged. The whitelist is the
  mechanism; pino's `redact` paths are a backup. This is the same list as D-079.
- **`LOG_LEVEL`** (`fatal` to `trace`, or `silent`), default `info`, `silent` under `NODE_ENV=test`.

**Consequences.**
- `docs/OPERATIONS.md` section 6 documents the shape and how to find a request by id.
- Deferred minors: the `err.message` of a non-Prisma error may still carry free text from the thrown error;
  some redact paths are dead; no unit test for the `LOG_LEVEL` env; a jest "worker failed to exit" warning
  was seen and not investigated.
- A thrown non-Error value is logged as the filter received it (unchanged from before).

---

## D-077 — `TRUST_PROXY=3` on Railway, measured (first deploy)

**Date:** 2026-12-10
**Status:** Decided. It amends D-060's "Railway: 2", which was reasoned, not measured.

**Context.** D-060 set 2 for Railway: Railway's edge, then Caddy. It left the value for the first
deploy to verify with `docs/DEPLOY-RAILWAY.md` §5 step 4. That check ran on 2026-12-10 against the
live `raseed` project (Amsterdam). It signed in and changed the locale with a forged
`X-Forwarded-For: 198.51.100.9`, then read the audit IP.

**Decision.** **Railway runs with `TRUST_PROXY=3`.**
- At 2, every row recorded a Railway edge address (`152.233.x.x`), different on each request. Every
  client would have shared rate-limit buckets keyed on edge addresses, and the audit log would have
  shown no client.
- At 3, the row recorded the workstation's public IP, and the forged value was ignored.
- So Railway's edge counts as two hops, plus Caddy as the third.

**Consequences.**
- The runbook's variables table and §5 step 4 say 3.
- `.env.example` and the local stacks keep 2, because local staging and the smoke test have no
  Railway edge (D-060, D-062).
- Re-run §5 step 4 on every new Railway environment, and after any change of edge, CDN or proxy.
  Railway can change its edge without notice, so re-check after Railway networking announcements.

---

## D-076 — A password change signs out every other device (M8, R10)

**Date:** 2026-12-10
**Status:** Decided (M8 plan, Ruling R10). Built in Tasks 9 to 12.

**Context.** Until M8 nobody could change a password, so `sessionVersion` (HANDOVER's single active device rule)
was bumped only by sign-ins and user edits. A changed password that left another device signed in
would not protect anyone whose password had leaked.

**Decision.**
- **Every password change bumps `users.sessionVersion`** in the same transaction as the new hash.
  This covers the self-service change (`POST /auth/change-password`), the reset link
  (`POST /auth/reset-password`) and MANAGEMENT's reset (`POST /users/:id/reset-password`). Any older
  access or refresh token then answers 401 `SESSION_REPLACED`.
- **The self-service change keeps the calling device signed in.** The update is conditional on the
  token's `sv` (Ruling T9-g: of two concurrent changes, the second gets `SESSION_REPLACED`). The route
  returns the login-shaped body and a fresh refresh cookie for the same `activeDeviceId`, and the web
  client adopts it through `acceptSession` without a new sign-in.
- **A reset link signs out every device, this one too** (Ruling T11-g). It clears `activeDeviceId`
  and issues no tokens.
- **The change route is gated like sign-in.** It is `@AllowWhenReadOnly`,
  `@AllowWhenPasswordChangeRequired` and `@ManualTenantTransaction`, and it is throttled on the
  `login` bucket, per IP (Ruling T9-a). A wrong current password is 401 `WRONG_CURRENT_PASSWORD`. The
  web client does not treat that as a session failure, because it refreshes only on
  `UNAUTHENTICATED`.

**Consequences.**
- Review Focus 2 holds. A second tab, after a change in the first, gets `SESSION_REPLACED` and the
  "opened on another device" notice, with no loop (`ChangePassword.test.tsx`).
- **Gap 1, closed in the final fix wave (`6c40385`).** A request sent with the old token that lands
  after the change could come back `SESSION_REPLACED`, or `PASSWORD_CHANGE_REQUIRED` from before the
  change, and end or re-flag the brand-new session in that tab. `authedFetch` now keeps a session
  generation, bumped synchronously whenever a session is accepted or ends; a session refusal from a
  superseded generation ends, flags and refreshes nothing, and the call is replayed once with the
  current token if the session is still the same user's (these refusals are decided before any work,
  so a replay never doubles a write).
- **Gap 2, closed in the final fix wave (`ae0d605`).** The self-service change, MANAGEMENT's reset and
  a deactivation now void outstanding reset links in the same transaction as the change, as a new forgot request
  and a successful reset already did. There is no email-edit route; one added later must void them
  too.
- **Known gap 3.** A tab that receives `SESSION_REPLACED` clears the offline snapshot it shares with
  the tab that made the change. This predates M8.
- A reset through a link and a self-service change send the "password changed" email (the latter since
  `ae0d605`), to users with an email, never awaited. A MANAGEMENT reset sends none.
- Commits: `991e193`, `267870a`, `d58f828`, `fe7c5c1`, `f7377e4`, `c03315a`, `ae0d605`, `6c40385`, `c9e4833`.
- Tests: `test/password-change.e2e-spec.ts`, `test/password-reset.e2e-spec.ts`,
  `apps/web/src/routes/ChangePassword.test.tsx`, `apps/web/src/auth/AuthProvider.test.tsx`.

---

## D-075 — Email provider seam: `EMAIL_PROVIDER` is `fake`, `resend` or unset (M8, R9)

**Date:** 2026-12-10
**Status:** Decided (M8 plan, Ruling R9). Built in Task 11. **[owner]** The live Resend test waits on
a domain (Q7).

**Context.** Forgot-password (D-074) needs email. The owner chose Resend, whose free tier is 3,000
emails a month (checklists 08 and 20). There is still no domain (D-002), so nothing can be sent from
a verified address yet.

**Decision.**
- **`apps/api/src/email/`** follows the shape of `PaymentProviderRegistry`.
  - `EMAIL_PROVIDER=fake` keeps sent mail in memory, for tests and local work.
  - `EMAIL_PROVIDER=resend` POSTs to `https://api.resend.com/emails` with a Bearer key and a 10 s
    timeout. Errors carry the status only, never the body, the key or the recipient.
  - Unset (empty also counts as unset): forgot-password still answers 202. It writes no token and
    sends nothing, and logs a warning without the token (Ruling T11-d).
- **Boot guard.** `resend` requires `RESEND_API_KEY` and `EMAIL_FROM` (`addr` or `Name <addr>`).
  `fake` is refused unless `NODE_ENV` is explicitly `development` or `test`. That is the same line
  that refuses fake payments (D-052, D-058), so production refuses `fake`.
- **`EMAIL_FROM` is a new variable, and `MAIL_FROM` stays** (Ruling T11-a). `MAIL_FROM` is required
  by the env schema and set in CI, `.env` and staging, but nothing sends with it. Renaming it would
  break existing configs, so the docs say which one sends.
- **Staging stays unset** until a domain exists. `scripts/staging-up.sh` and
  `docker-compose.staging.yml` changed only in comments.
- **Delivery is fire-and-forget after the commit.** The provider's latency and failures never reach
  the response.

**Consequences.**
- Until a domain is verified in Resend, nobody on staging can recover a password by email. MANAGEMENT
  resets instead (D-074).
- **Owed by the owner:** register the domain (Q7); verify it in Resend with SPF, DKIM and DMARC; set
  `EMAIL_PROVIDER=resend`, `RESEND_API_KEY` and `EMAIL_FROM` on staging and Railway; then send one real
  reset email and check that it arrives (inbox, not spam), in Arabic and right to left.
- `.env.example`'s `fake` block gives no way to read the link during manual testing (deferred minor).
- Commits: `f7377e4`, `c03315a`.
- Tests: `test/boot-guard.e2e-spec.ts` (fake refused in production; resend without a key);
  `src/config/env.test.ts` (5 email-provider cases); `src/email/resend.provider.test.ts`; and the
  EMAIL_PROVIDER-unset suite in `test/password-reset.e2e-spec.ts`.

---

## D-074 — Password recovery: email link for email users, MANAGEMENT reset for everyone (M8, R8)

**Date:** 2026-12-10
**Status:** Decided (M8 plan, Ruling R8). Built in Tasks 9 to 12. **[owner]** Ruling T9-e needs
confirmation.

**Context.** Audit gaps 1 and 33: a user could not change their own password or recover a forgotten
one, and MANAGEMENT's temporary password (D-011) was never forced to change. The pilot's stores
manager was stuck on a temporary password (M7 T3-a). Many storekeepers sign in by phone and have no
email.

**Decision.**
- **Forced first-login change.** `users.mustChangePassword` is set when MANAGEMENT creates a user or
  resets a password. `TenantSessionCheck.verify` refuses a flagged user with 403
  `PASSWORD_CHANGE_REQUIRED` everywhere except four routes marked
  `@AllowWhenPasswordChangeRequired`: `POST /auth/change-password`, `POST /auth/logout`, `GET /me`
  and `PATCH /me/locale`.
  - The check fails closed: services that call `verify` themselves (sync, imports, pay) pass no
    allowance.
  - The manual-route pre-check now runs for every access class, so a flagged user is answered before
    any body is parsed (Ruling T9-b).
  - The gate comes after the session and role checks and before the subscription check (Ruling T9-c).
    A flagged user in a READ_ONLY company is told the one thing they can fix.
  - A route-inventory test pins the allowlist to exactly those four.
- **Offline (Review Focus 1, Ruling T10-a).** A flagged user is sent to the change screen even
  offline, and offline entry stays blocked until the change is made online. The flag only arises at
  an online sign-in or reset. A sync push from a flagged session is refused as a whole and kept, with
  no issue filed. It is retried after the change, and the same command id is then APPLIED.
- **Forgot-password works by email only.**
  - `POST /auth/forgot-password` always answers 202 with the same body.
  - A token is 32 random bytes, sent base64url in the link
    `${PUBLIC_WEB_URL}/reset-password?token=…` and stored as a SHA-256 digest in
    `password_reset_tokens` (FORCE RLS, `tenant_isolation`). It is valid 30 minutes and used once.
  - A new request voids the user's earlier unused tokens. Voided and redeemed links are not told
    apart: both set `usedAt` (Ruling T11-e).
  - Both routes take the user row lock first (Ruling T11-h), so concurrent requests cannot deadlock.
  - An unknown address runs a dummy argon2 verify to blunt timing. The small residual from one short
    transaction is accepted (Ruling T11-b).
  - A token-write failure is logged and still answers 202, so a 500 cannot reveal which addresses
    exist (Ruling T11-c).
  - A deactivated user's link answers 400 (Ruling T11-i).
  - The web pages are `/forgot-password` and `/reset-password`. The reset page reads the token once
    and strips it from the URL. A dead link shows «انتهت صلاحية الرابط أو استُخدم».
- **Phone-only users** see "ask your company's administrator". MANAGEMENT resets their password with
  `POST /users/:id/reset-password`: a 16-character temporary password shown once, the flag set, and
  `sessionVersion` bumped.
  - The call is refused on oneself, comparing the row id rather than the path parameter
    (`267870a`).
  - A reset of an inactive user is allowed.
  - The audit is `USER_PASSWORD_RESET`, with no password.
  - A reset through a link is audited `USER_PASSWORD_CHANGED` with `{via: 'RESET_LINK'}`
    (Ruling T11-f).

**Consequences.**
- **[owner] T9-e:** any MANAGEMENT user can reset another MANAGEMENT user, the founder included, and
  sees the new temporary password. Owner to confirm this, or restrict it to the founder or to
  non-MANAGEMENT targets.
- The pilot loader now changes the stores manager's password, imports, then resets it. The
  credentials file therefore holds a flagged temporary password, and the forced change happens at
  hand-over.
- Deferred minors (final review):
  - forgot, reset and change are throttled per IP only (mail-bomb, NAT at onboarding);
  - no company-status check on forgot or reset;
  - the reset button shows on inactive users;
  - the unknown-email wall-clock assertion may flake on slow CI.
- Commits: `991e193`, `0379bbc`, `267870a`, `d58f828`, `006acb2`, `fe7c5c1`, `f7377e4`, `c03315a`,
  `c655cc6`, `4952a7a`.
- Tests:
  - `test/password-change.e2e-spec.ts` (12 tests plus the re-cased self-id case);
  - `test/password-gate.e2e-spec.ts` (route inventory);
  - `test/password-reset.e2e-spec.ts` (16 tests, plus the reset-versus-forgot race);
  - `rls.e2e-spec.ts` "M8 table: password_reset_tokens";
  - `apps/web/src/offline/syncPasswordGate.test.ts`, `ChangePassword.test.tsx`,
    `ForgotPassword.test.tsx`, `ResetPassword.test.tsx`;
  - browser `e2e/m8-partner-feedback.spec.ts` (a)+(b).

---

## D-073 — Company currency is a label, changeable until the first movement (M8, R7)

**Date:** 2026-12-10
**Status:** Decided (M8 plan, Ruling R7). Built in Tasks 7 and 8.

**Context.** Audit gap 31: «سعر الوحدة (شلن)» and other labels said KES in every company. The
partner sells in Egypt and Turkey.

**Decision.**
- **`companies.currency`** is `VARCHAR(3) NOT NULL DEFAULT 'KES'`, with a CHECK for exactly
  `KES | EGP | TRY | USD`.
  - Arabic labels: «شلن», «جنيه», «ليرة», «دولار». English labels: the ISO code.
  - It travels with login, refresh, signup, `/me` and the sync reference.
- **It changes labels only and never converts.**
  - The web entry, price and item-card labels interpolate `{{currency}}` through
    `useCompanyCurrency()`. Offline, the label comes from the cached reference, and the fallback is
    KES.
  - PDFs carry «العملة: …» in the header. Excel carries the currency line below the data on every
    sheet (`d8e08d8`).
  - Import templates carry no currency word.
- **MANAGEMENT may change it only while the company has no movements.** `CompanyService.update` takes
  the company lock and counts movements. If there are any, it answers 409 `CURRENCY_LOCKED
  {movements}`. Re-sending the current value is allowed. The change is audited as `COMPANY_UPDATED`.
- **Billing screens and subscription invoices stay in KES** (D-072).
- **A movement created alongside a currency change is harmless** (Ruling T7-a), because the currency
  is a label. Movement creation does not take the company lock for this, and the code comment does
  not claim race safety.
- **Review Focus 5.** A currency change made after the first offline receipt was queued, but before
  it synced, goes through: the server decides from movements in the database, and there are none. The
  queued receipt then syncs with the amount it was typed with, unconverted, and is shown with the new
  label. Further changes are then locked.

**Consequences.**
- Choose the currency before entering opening balances. The manual (chapter 4) says so.
- The settings select is not disabled in advance. A locked company learns it on save, and the select
  reverts.
- Commits: `d8b0623`, `d8e08d8`, `50b5481`.
- Tests:
  - `test/company.e2e-spec.ts`: change, lock 409 with the count, EUR 422, roles 403, the DB CHECK,
    and Review Focus 5 (a receipt queued before the change, accepted after it at 800, then locked);
  - `excel.renderer.test.ts` (the line on both sheets, AR and EN);
  - web `MovementEntry`, `ItemCard` and `CompanySettings` tests (EGP «سعر الوحدة (جنيه)»; offline from
    the cached reference; `CURRENCY_LOCKED` revert);
  - browser `e2e/m8-partner-feedback.spec.ts` (d).

---

## D-072 — USD prices are display only; every invoice and charge stays in KES (M8, R6)

**Date:** 2026-12-10
**Status:** Decided (M8 plan, Ruling R6). Built in Tasks 2 and 6. **[owner]** Real USD billing waits
on Paystack (checklist 13).

**Context.** Audit gap 30: the partner wants prices shown in USD, "or the equivalent in local
currency". The Paystack merchant account is Kenyan and charges KES (D-052).

**Decision.**
- **The USD reference prices live on the `plans` row**, in whole dollars: `monthlyPriceUsd`,
  `annualPriceUsd`, `extraSeatPriceUsd` and `extraProjectPriceUsd`.
  - BASIC 75/750, PROFESSIONAL 140/1,400, ENTERPRISE 230/2,300.
  - An extra seat is 15 a month and an extra project 40 a month.
  - At about 129 KES/USD they match the KES prices.
- **The landing page shows USD only, with no KES.**
  - EN: "$75/month, or the equivalent in local currency". AR: «75 دولارًا شهريًا أو ما يعادلها
    بالعملة المحلية».
  - ENTERPRISE reads "Up to 5 projects", and the extra user and extra project appear as footnotes.
  - The hero preview's KES tile is gone (`6d24e6f`).
  - The prices are fixed USD, not converted by visitor country.
- **The Billing page shows KES**, with `≈ $X` under each price.
- **Every invoice, payment, proration and Paystack charge stays in KES.**

**Consequences.**
- **Owed by the owner:**
  - ask Paystack whether the Kenyan account can charge USD, or choose a second provider for
    USD/EGP/TRY;
  - decide the invoice currency;
  - test real Egyptian and Turkish cards against the Kenyan account.
- **For the partner's review:** after 1,400 and 2,300 the formally correct Arabic is the genitive
  «دولار». The app shows «دولارًا» everywhere; the manual's price table uses «دولار» there.
- Commits: `0f2b318`, `43109ec`, `6d24e6f`.
- Tests: `test/seed.e2e-spec.ts`, `prisma/seed.test.ts`, `LandingPricing.test.tsx`, `Landing.test.tsx`
  (no `KES|شلن` anywhere on the page, AR and EN), `Billing.test.tsx`, browser `e2e/landing.spec.ts` and
  `e2e/m8-partner-feedback.spec.ts` (f).

---

## D-071 — Extra projects carry across plan changes (M8, R5)

**Date:** 2026-12-10
**Status:** Decided (M8 plan, Ruling R5). Built in Tasks 3 and 4.

**Context.** Every plan now offers extra projects (D-067), so a plan change must decide what happens
to the ones bought.

**Decision.**
- **A plan change never resets `subscriptions.extraProjects`.**
- **The target plan must fit `maxProjects + extraProjects`.** `downgradeFit` counts the extras, and
  a misfit answers `PLAN_DOWNGRADE_BLOCKED` with the effective maximum.
- **An unpaid EXTRA_PROJECT invoice does not carry.** It is in `QUOTE_KINDS`, so a plan change voids
  it. One paid after a plan or interval change, or after lapsing, is unapplied
  `SUBSCRIPTION_CHANGED`: the price can differ by plan later (D-067), so the purchase is priced for
  one ACTIVE plan and interval, like a seat.

**Consequences.**
- ENTERPRISE with 2 extras and 6 active projects cannot drop to PROFESSIONAL (max 5). With 5 active it
  can, keeps its 2 extras, and renews at 28,000.
- Commits: `ebc70f0`, `1eb2e33`.
- Tests: `entitlements.limits.e2e-spec.ts` (downgradeFit with extras) and
  `billing-extra-projects.e2e-spec.ts` (the R5 cases, and a plan change voiding an open EXTRA_PROJECT
  invoice).

---

## D-070 — `subscriptions.extraProjects` follows extra seats (M8, R4)

**Date:** 2026-12-10
**Status:** Decided (M8 plan, Ruling R4, with sub-rulings T4-a, T4-b and T5-a). Built in Tasks 4 and 5.

**Context.** Extra projects need a counter, a way to buy them, a way to lower them and a place in the
renewal. Extra seats (D-050) already solve the same problem.

**Decision.**
- **The counter.** `subscriptions.extraProjects` is an integer with a CHECK of at least 0.
- **While TRIALING** it is raised and lowered freely with `PUT /billing/extra-projects`
  (`{extraProjects: 0..500}`). Each change voids the open SUBSCRIPTION invoices as
  `EXTRA_PROJECTS_CHANGED`, as the seat PATCH does (A3).
- **Outside the trial a raise is bought.**
  - `POST /billing/extra-projects` (`{qty: 1..50}`, MANAGEMENT, ACTIVE only) writes an
    `EXTRA_PROJECT` invoice, prorated to the period end with `extraProjectAmount`.
  - On payment the effect re-checks the plan, interval and price under the company lock, then adds
    `qty`. The audit is `EXTRA_PROJECTS_PURCHASED`.
  - A raise through `PUT` outside the trial answers 409 `EXTRA_PROJECTS_PAYMENT_REQUIRED`.
  - The web shows the quote and a confirm step before it posts, like seats (Ruling T5-a).
- **A lower is allowed at any time if the active projects still fit.** Otherwise it answers 409
  `EXTRA_PROJECTS_IN_USE {active, max}`, where `max` = `maxProjects` + the requested count. There is
  no refund.
  - **Ruling T4-a:** the `PUT` is `@AllowWhenReadOnly`, so a lapsed (READ_ONLY or CANCELLED) company
    can lower before it renews, as it can archive (D-049 I2). A raise there is still 403
    `SUBSCRIPTION_READ_ONLY`. Without this, a company that raised extras free in the trial would have
    to pay for them to come back.
- **Ruling T4-b:** the total is capped at 500, the `PUT` maximum. A purchase that would pass it
  answers 409 `EXTRA_PROJECTS_MAX`, and so does a payment applied after the count moved.
- **Renewals.** Every SUBSCRIPTION renewal amount includes the extras:
  `subscriptionAmount(plan, interval, seats, extraProjects)`.
- **One open quote at a time.** `EXTRA_PROJECT` is in `QUOTE_KINDS`, so a seat, upgrade, renewal or
  extra-project quote supersedes the others (Review Focus 4). Every decision reads under the company
  lock.

**Consequences.**
- The web Billing page has an "Extra projects" card on every plan and status. While ACTIVE it shows
  Buy, while TRIALING a free number field, and while lapsed a Lower field that stays enabled. The
  Projects page at the limit links to Billing.
- The extra-project purchase is hidden while TRIALING (the free `PUT` is the path there). The browser
  spec forces ACTIVE with SQL to test buying.
- Deferred minors (final review):
  - a GRACE raise through `PUT` says "buy from billing", but a purchase in GRACE is
    `SUBSCRIPTION_RENEWAL_DUE`;
  - the quote `qty` is bounded by the seat maximum (both are 50);
  - no e2e for paying an EXTRA_PROJECT invoice through the platform admin's manual payment;
  - the SUBSCRIPTION effect does not record the extras count it priced;
  - an extra seat cannot be lowered in READ_ONLY (the same lapse question, out of M8 scope).
- Commits: `1eb2e33`, `cb24d25`, `40e4041`, `c2a9124`.
- Tests:
  - `test/billing-extra-projects.e2e-spec.ts` (23 tests, plus `T4-a … READ_ONLY`, `T4-a … CANCELLED`
    and `T4-b`, including two ordered races between a lower and a project creation on the held company
    lock);
  - `test/subscription-readonly.e2e-spec.ts` (allowlist);
  - `Billing.test.tsx` (READ_ONLY lowering).

---

## D-069 — No grandfathering for the ENTERPRISE cap (M8, R3)

**Date:** 2026-12-10
**Status:** Decided by the owner (2026-12-10, M8 plan Ruling R3).

**Context.** ENTERPRISE was unlimited, and it is now capped at 5 projects (D-067). A company already
over the new limit would need a rule.

**Decision.**
- **No grandfathering and no data fix.** The app is not live, and no company is over its limit.
  Migration `20261210090000_m8_plans_extra_projects` only sets ENTERPRISE `maxProjects` to 5.
- **A company over its limit for any other reason keeps its projects.** It cannot add one until
  active projects < `maxProjects + extraProjects`.

**Consequences.**
- Checklist 13's grandfathering item is N/A.
- If a real company is ever over the limit, it is told to archive or to buy extra projects.
- Commits: `0f2b318`, `ebc70f0`.
- Tests: `entitlements.limits.e2e-spec.ts` ("over-limit company keeps its projects and is refused new
  ones").

---

## D-068 — An annual extra project costs 12 times the monthly price (M8, R2)

**Date:** 2026-12-10
**Status:** Decided by the owner (2026-12-10, M8 plan Ruling R2: "yes 12x is fine").

**Context.** Plans give two months free on an annual interval (annual = 10 × monthly). Extra seats on
an annual subscription cost 12 × the monthly seat price (M6-a). Extra projects needed one of the two.

**Decision.** On an annual subscription an extra project is priced at 12 × `extraProjectPriceKes`,
like seats, in renewals and in prorated purchases (`extraProjectAmount`).

**Consequences.**
- PROFESSIONAL annual with 73 days left: one extra project is quoted 12,000. The renewal with one
  extra is 240,000 (180,000 + 60,000).
- Changing to 10× later is a one-line change in `pricing.ts` plus its tests.
- Commit: `1eb2e33`.
- Tests: `billing-extra-projects.e2e-spec.ts` ("R2 annual") and `src/billing/pricing.test.ts`.

---

## D-067 — Extra projects on every plan; ENTERPRISE capped at 5 (M8, R1)

**Date:** 2026-12-10
**Status:** Decided by the owner (2026-12-10, M8 plan Ruling R1).

**Context.** Audit gap 29: the partner asked for ENTERPRISE capped at 5 projects at the same 30,000
KES. The owner extended paid extra projects to every plan.

**Decision.**
- **Every plan can buy extra projects** beyond its `maxProjects`.
- **The price lives on each plan row** (`plans.extraProjectPriceKes`), 5,000 KES a month on all three
  today. It can differ by plan later without a code change.
- **ENTERPRISE `maxProjects` is 5.** BASIC stays 1 and PROFESSIONAL 3.
- **The project limit is `maxProjects + subscriptions.extraProjects`.** `assertCanAddProject` checks
  it under the company lock, and the billing summary and `GET /projects` usage report it.
- **Prices** (whole KES, seeded by `prisma/seed.ts` and set by the migration):
  - BASIC 10,000/100,000, PROFESSIONAL 18,000/180,000, ENTERPRISE 30,000/300,000;
  - an extra seat 2,000 a month and an extra project 5,000 a month.

**Consequences.**
- `null` (unlimited) is still handled in code, but no seeded plan uses it.
- The web Projects page, at the limit, offers "buy an extra project" and links to Billing.
- Commits: `0f2b318`, `ebc70f0`, `1eb2e33`, `cb24d25`, `40e4041`, `c2a9124`.
- Tests:
  - `entitlements.limits.e2e-spec.ts`: ENTERPRISE refuses the 6th project; 1 extra allows the 6th and
    refuses the 7th; BASIC + 2 allows 3; 5 parallel creations at 5 of 6 give exactly 1 success;
  - `projects.e2e-spec.ts` ("caps at 5", the 6th POST 409);
  - `billing-extra-projects.e2e-spec.ts` (BASIC: the 2nd project refused, then allowed after paying
    2,500 prorated);
  - browser `e2e/m8-partner-feedback.spec.ts` (c).

---

## D-066 — Design-kit rules for every screen after the redesign

**Date:** 2026-12-05
**Status:** Decided (landing page and redesign, Task 12).

**Context.** The redesign gave the app one teal look: tokens in `tailwind.config.ts`, a sidebar and
drawer shell (`AppShell`), and a small kit in `apps/web/src/components/ui/`. Screens that go around
the kit would bring back the mixed blues, greys and one-off spacings the redesign removed.

**Decision.** A new or changed screen follows these rules:
- The page title and its actions come from `PageHeader`. One `<h1>` per page.
- Grouped content sits in `Card`. Counts and figures use `StatTile`. Empty lists use `EmptyState`.
- Status and category labels use `Badge`, with a status tone. Nothing hand-rolls a pill.
- Tables use the class strings in `table.ts` (`TH`, `TD`, `TD_NUM`, and the row and wrapper classes).
- Dialogs use `Dialog`, not a hand-made overlay.
- No ad-hoc colours: no hex values, and no raw Tailwind palette classes for status or brand
  (`bg-red-700`, `text-blue-600`, `text-emerald-800` and the like). Status uses the `danger`, `warning`,
  `success` and `info` scales; brand uses `brand`, `surface` and `ink`. Neutral `slate-*` is allowed for
  borders, dividers and quiet backgrounds. Charts use brand teal.
- Spacing and shape come from the tokens (`rounded-card`, `rounded-control`, `shadow-card`).
- Logical CSS only (`pnpm lint:rtl`), as before.
- Browser specs assert token classes (`bg-danger-700`), never palette classes, and find navigation
  by role and name so they hold at desktop (sidebar) and phone (drawer) widths.

**Consequences.** A reviewer can reject a screen on these rules alone. The kit is the place to change
the look: a change to a token or a kit component reaches every screen. The kit is not yet enforced by
a lint rule; that is review work for now.

---

## D-065 — Logged-out `/` is the landing page, for everyone

**Date:** 2026-12-05
**Status:** Decided (landing page and redesign, Task 6).

**Context.** `/` redirected a visitor without a session to `/login`, so the product had no public face.

**Decision.**
- `/` mounts `HomeGate`. While the boot-time refresh runs it shows a `Splash` (logo, `role="status"`).
  A non-null session (an offline snapshot session too) renders `Dashboard` inside the same `RequireAuth`
  as before, so offline mode behaves as it did. Anyone else sees `Landing`. Every other route keeps `RequireAuth`.
- The signed-out notice (`SESSION_REPLACED`, `ACCOUNT_INACTIVE`, `UNAUTHENTICATED`) moves with the visitor:
  Landing shows it as a dismissible warning `Alert` under the top bar, with a Log in link, using the same
  `errors` text as Login.
- The PWA `start_url` is `/login`, so an installed app opens at the sign-in screen, not the marketing page.
- English is the default language (the stored choice still wins); `index.html` carries the English title,
  description and Open Graph tags.
- The Arabic landing text (`locales/ar/landing.json`) is a draft written by the implementer. It awaits
  review by the owner's Arabic-speaking partner before it is treated as final.

**Consequences.** A bookmarked `/` for a logged-out user no longer lands on the login form; the Log in
link is one click away in the top bar. An unknown path, or a deliberate sign-out while on `/`, now lands a logged-out visitor on Landing (the
`*` route redirects to `/`). Every other protected route still redirects to `/login` through `RequireAuth`.
The pricing section is Task 7 (D-064).

---

## D-064 — The landing page reads prices from a public endpoint with its own throttle bucket

**Date:** 2026-12-04
**Status:** Decided (landing page and redesign, Task 2).

**Context.** The public landing page shows a pricing section. Prices live in the `plans` table, never
in constants, and until now only `GET /billing/plans` served them, behind a session. A visitor has
none. The `plans` table has no RLS (migration m0_rls) and holds no tenant data.

**Decision.** Add `GET /public/plans` (`@Public()`, `{ plans: BillingPlan[] }`, same shape and order
as `GET /billing/plans`; `planView` moved to `billing/plan-view.ts` so both share it). It reads through
`PrismaService.raw`, never `unsafeCrossTenantAuth`. It is throttled on a third named bucket, `public`
(`PUBLIC_RATE_LIMIT` / `PUBLIC_RATE_TTL`, default 60 requests per 60 s per client IP). Login, signup
and the platform-admin login skip it, and `/public/plans` skips theirs.

**Why its own bucket.** The buckets are keyed on `req.ip`, so people behind one office address share
them. A page that is open to the world and fetches on every visit must not use up that address's login
attempts (10 per 60 s), and a burst of failed logins must not take the price list away. The default is
generous because a reload or two per visitor is normal and the response is a few hundred bytes of
public data.

**Consequences.**
- Every route that uses `ThrottlerGuard` must now skip the buckets it does not use, including the
  third one. A new throttled route that forgets `[PUBLIC_THROTTLER]: true` would also spend public reads.
- The buckets are per process like the others (D-008). The landing page must stay readable when this
  endpoint fails or answers 429; it shows plan names and limits without prices.

---

## D-063 — The platform admin's sign-in log line keeps its IP: a deliberate §13 exception (M7, Ruling T9-a)

**Date:** 2026-12-04
**Status:** Decided (M7, Task 9 review). **Amended by D-087 (M10):** the IP is now also stored in the platform audit rows; the log line keeps it.

**Context.** HANDOVER §13 says logs carry the request id and no personal data. `PlatformService`
has logged each platform-admin sign-in with the caller's `ip` since D-053. The platform realm has no
audit table (Ruling M7-i keeps it deferred), so that line is the only record of operator access. The
local staging script (D-062) also reads it: its TRUST_PROXY probe signs the platform admin in with a
forged `X-Forwarded-For` and reads back the address the API recorded.

**Decision.** Keep the `ip` field on the platform-admin sign-in log line
(`apps/api/src/platform/platform.service.ts`). It is the one log line that carries an address. Tenant
sign-ins keep their address in `audit_logs.ip` (D-007), not in the log.

**Consequences.**
- An IP address, which is personal data in some readings, sits in the API's logs for platform
  operators only, never for a tenant user.
- When the platform audit table lands (post-pilot), move the address there and drop the field. The
  staging probe then has to read the new table. Until it is reworked it reports "skipped", never a
  false pass, because it matches the line by request id.

---

## D-062 — Client review runs on the local production stack behind a Cloudflare quick tunnel (M7, Task 9)

**Date:** 2026-12-04
**Status:** Decided by the owner (2026-12-04). It amends Ruling M7-a; Ruling M7-j chose the tunnel kind.

**Context.** HANDOVER §16's done-when for M7 is "client data live in a staging tenant". The plan
assumed staging would be a Railway deploy, which the owner would do or log the agent into (M7-a).
The owner chose not to pay for Railway until shipping. The client still needs a URL to test.

**Decision.**
- **The review stack** is `docker-compose.staging.yml` under project `raseed-staging`: the two
  production images (D-059) and Postgres 16, on this workstation.
  - It is published as `https://<words>.trycloudflare.com` by `cloudflared tunnel --url http://localhost:8080`.
    That is a quick tunnel: no Cloudflare account and no DNS.
  - The web port is bound to `127.0.0.1:8080` only, so a LAN host cannot reach Caddy one hop short of
    the chain and choose its recorded address.
- **`scripts/staging-up.sh`** generates the secrets once into `out/staging/secrets.env` and reuses
  them, so data and logins survive restarts. On every start it reruns the idempotent provisioning and
  release. The first run also creates the platform admin, runs `pilot:migrate` and loads the pilot
  through the tunnel URL's `/api` with `PILOT_ACTIVATE_MONTHS=3`. On each start it then checks
  TRUST_PROXY (D-060, D-063).
  - A forged result exits 1.
  - A too-low result is repeated under the final banner.
  - A probe that cannot run is reported as skipped.
- **`scripts/staging-down.sh`** stops the tunnel and the containers and keeps the data. `--destroy`
  needs `destroy` typed on a terminal.
- **The smoke test** (`scripts/staging-smoke.sh`) runs as its own project, `raseed-staging-smoke`, so
  its `down -v` cannot reach the review volume. Both stacks publish 8080, so the review stack must be
  stopped before a smoke run.
- **Railway (`docs/DEPLOY-RAILWAY.md`) is for shipping.**
- **State at M7 close:** the pilot is loaded: 647 items; 1,983 movements (OSTREA 1,042, SYMPHONY 860,
  PAVO 81); company `Raseed Pilot`, ACTIVE until 2027-03-11.

**Consequences.**
- §16's done-when is met by this stack, not by Railway.
- Every start after a stop or a reboot gives a new URL, which has to be sent to the client again.
  Quick tunnels carry no uptime guarantee, and the workstation must stay on and awake.
- A stable address needs a named tunnel on a domain the owner holds (Q7). The scripts need only a
  different `cloudflared` command.
- No scheduled backups run on this stack. `docs/OPERATIONS.md` §9 gives a one-line `pg_dump`.
- On NTFS, `chmod 600` on the state files is a no-op. They rely on the user profile's ACL.

---

## D-061 — Backups: Railway's daily volume backups, plus a portable `pg_dump` before each migration deploy (M7, Task 7)

**Date:** 2026-12-04
**Status:** Decided (M7, Ruling M7-h). The Railway half is unverified, because Railway was not
deployed in M7 (D-062).

**Context.** HANDOVER §13 asks for backups and a restore procedure. Restoring Raseed is harder than
restoring a plain database: the RLS policies and grants name four roles (D-003, D-004, D-055), so a
dump restored where those roles do not exist fails half-way (Review Focus 5).

**Decision.**
- **Primary:** Railway's scheduled daily volume backups. They are restored in place from the
  console, with the `api` service stopped first.
- **Secondary, portable:** `scripts/backup.sh <superuser URL> <file>`. It runs
  `pg_dump --format=custom`, keeping owners, grants and policies, from the `postgres:16` Docker image,
  so nothing is installed on the host. It is taken on demand before every release that carries a
  migration, because migrations are forward-only.
  - The script hands the URL to the dockerised client by environment variable, never on docker's
    command line, and never prints it.
  - The script refuses to overwrite an existing file and reads the dump back before it reports
    success.
- **Restore:** `scripts/restore.sh` refuses a database that is not empty. When fewer than four roles
  exist, it runs `docker/provision-roles.sql` with passwords taken from the environment; a missing
  password is named and nothing is created. It restores with `--exit-on-error` and prints counts.
- **The drill:** `scripts/backup-restore-drill.sh` dumps, restores into a scratch database (roles
  present) and into a throwaway Postgres container (roles missing). It then compares per-table counts,
  FORCE RLS flags, policy counts, owners and ACLs, and has `raseed_app` log in.
  - It passed both ways with `raseed_test` as a read-only source (1,983 movements, 27 tables; Ruling
    T7-a).
  - The procedure is `docs/OPERATIONS.md` §2–§3.

**Consequences.**
- Docker is needed on the operator's workstation.
- `PG_IMAGE` must match the server's major version. Check `SHOW server_version` at the first deploy.
- The Railway console steps are written from general knowledge of its UI and must be checked at the
  first deploy, retention included.
- The drill compares policy counts, not definitions. It does not compare the `public` schema's
  owner and ACL. Its role-missing path checks only that `raseed_app` can log in, not that it can read
  a table (final review M6).

---

## D-060 — `TRUST_PROXY=2` behind Caddy, on Railway and through the Cloudflare tunnel (M7, Ruling T6-a)

**Date:** 2026-12-04
**Status:** Decided. It amends D-007, D-008 and D-029's "Railway: 1 hop". The value 2 was measured for
the tunnel. It is reasoned, not measured, for Railway. **Superseded for Railway by D-077: the
measured value there is 3.**

**Context.** D-007 and D-008 set `TRUST_PROXY` to the real hop count, and their text says
"Railway = 1", for a single API service behind Railway's edge. M7 put Caddy in front of the API
(D-059), which adds a hop. Too low a value puts every client in one rate-limit bucket (a
platform-wide login lockout) and fills audit rows with a proxy address. Too high a value lets a
client forge its address and escape the throttle.

**Decision.**
- **Production behind Caddy is `TRUST_PROXY=2`.** On Railway the chain is client → Railway's edge
  (appends the client) → Caddy (`trusted_proxies static 0.0.0.0/0 ::/0`, appends its peer) → API.
  `.env.example`, `main.ts`'s comment, `docs/DEPLOY-RAILWAY.md` and the compose file all say 2.
- **The production guard refuses 0** (D-058).
- **Measured for the Cloudflare tunnel, 2026-12-04.** The chain is client → Cloudflare's edge →
  cloudflared → Docker port forward → Caddy → API. A sign-in through the tunnel with a forged
  `X-Forwarded-For: 198.51.100.9` recorded:
  - at 1, the Docker gateway;
  - at 2, the workstation's public IP;
  - at 3, the forged value.
- **The smoke test** plays the edge with curl. It asserts that the edge address is recorded and that a
  forged prefix is ignored.
- **Railway's hop count is not verified.** `docs/DEPLOY-RAILWAY.md` §5 step 4 is the first-deploy
  check: sign in and change the locale with a forged `X-Forwarded-For`, then read the audit IP.
  - A forged value recorded: lower `TRUST_PROXY` by one.
  - A Railway or private address recorded: raise it by one.

**Consequences.**
- Caddy trusts every peer for `X-Forwarded-For`. That is safe only while the web service is reachable
  solely through the platform's edge (Railway), or on loopback (local staging, D-062). Expose it
  another way and clients can choose their address.
- Re-check the hop count after any CDN or proxy change, as D-007 already says.

---

## D-059 — Deployment shape: an API image, a Caddy web image, role provisioning and `db:release` (M7, Task 6)

**Date:** 2026-12-04
**Status:** Decided (M7, Rulings M7-g and M7-h). It has been smoke-tested locally. It has not been
deployed to Railway.

**Context.** HANDOVER §16 row M7 asks for a deployment on Railway. The API prints PDFs with Chromium
(D-033). D-006 makes the web call `/api` on its own origin.

**Decision.**
- **`apps/api/Dockerfile`**
  - Built on `node:24.17-bookworm-slim` with pnpm from corepack.
  - Production closure via `pnpm deploy --prod`. Prisma is a runtime dependency.
  - Ships Playwright's Chromium headless shell only (`--only-shell`, pinned to playwright-core
    1.61.0), plus `fonts-noto-core` for Arabic.
  - Runs as `node`, with the app files owned by root. `NODE_ENV=production`. It has a healthcheck.
  - Compiles `create-platform-admin`, `load-pilot` and the seed with `tsconfig.scripts.json`, so they
    run with plain `node`.
  - Size: 1.47 GB, about 394 MB compressed, mostly Chromium's system libraries.
- **`apps/web/Dockerfile`**
  - `caddy:2-alpine`, run as a non-root user, with `admin off` and `auto_https off`. (Superseded: pinned to
    `caddy:2.11.9-alpine` in M14 Task 11, D-115.)
  - `handle_path /api/*` reverse-proxies to `{$API_UPSTREAM}` with the prefix stripped.
  - Everything else is the SPA, with `try_files` fallback. A bare `/api` gets the shell.
  - `index.html`, `sw.js`, `registerSW.js` and the manifest are sent `no-cache`; `/assets/*` is
    immutable.
  - It sends HSTS, `nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy` (final review I1). It
    sends no CSP.
  - The Caddyfile is validated in the build.
- **`docker/provision-roles.sql`** creates the four roles once, as the superuser, with passwords
  passed as psql variables, never as literals.
  - It is idempotent.
  - It refuses a missing variable before creating anything.
  - The owner role gets no `CREATEDB` in a deployment.
- **The release is `npm run db:release`:** `prisma migrate deploy` (since M15 FR-I3 through
  `dist/scripts/migrate-release.js`, which pins the session to UTC, D-119), then the compiled plan seed. It is
  Railway's pre-deploy command (`apps/api/railway.json`), because signup needs the BASIC plan row and
  no migration inserts plans.
- **`docker-compose.staging.yml`** wires the two images the way Railway runs them.
  `scripts/staging-smoke.sh` is the test: provisioning (twice), release, health, cache headers, SPA
  fallback, the 404 JSON for an unknown `/api` path, the security headers, the pilot load through
  `/api`, the audit IP, and an Arabic item-card PDF.
- **CI builds both images** on every pull request and every push to master (job `images`, no push). The perf spec stays out of CI.

**Consequences.**
- **The seed upserts plan prices on every deploy.** While prices live in code (HANDOVER §5), a price
  edited by hand in the database is overwritten at the next release.
- The runtime image still carries `src` and `test`. They hold no secret or customer data; the cost
  is size only.
- There are no `watchPatterns`, so every push, docs included, rebuilds both images and reruns the
  release.
- Railway specifics are unverified: the private network (`api.railway.internal`, IPv6), the
  config-as-code path and `railway ssh`. `docs/DEPLOY-RAILWAY.md` is the runbook.

---

## D-058 — The production API refuses to boot on a development-shaped environment (M7, Task 4)

**Date:** 2026-12-04
**Status:** Decided (M7, Task 4; tightened by the final review's M3 and M4).

**Context.** Review Focus 3: a production API booted with a `dev-only-…` secret, the fake payment
provider, `TRUST_PROXY=0` or a missing `PUBLIC_WEB_URL` would run and quietly be unsafe.

**Decision.** When the raw `NODE_ENV` is `production`, `getEnv()` adds its own checks to the zod
problems. It lists every problem at once and never prints a value.
- **Secrets:** each of the three JWT secrets must not contain `dev-only`, must be at least 32
  characters, and must differ from the other two.
- **`TRUST_PROXY`:** must be set and must not be 0, compared numerically, so `00` is refused too.
- **Origins:** `PUBLIC_WEB_URL` and every `CORS_ORIGINS` entry must be `https://`. The one exception
  is `http` on exactly `localhost` or `127.0.0.1`, with no userinfo.
- **The app's `DATABASE_URL`** must carry `connection_limit=N` with N ≥ 1.
- **`PAYMENT_PROVIDER=fake`** is refused, as since D-052.

The rest of the M7 hardening:
- **Logs:** the 500 log line carries the path, never the query string.
- **Web build:** the bundle ships without source maps (`vite.config.ts`, pinned by a test).
- **Full export:** it streams with 1,000-row pages, and `maxRowsPerSheet` is a read-only getter.
- **Platform guard:** it reads the admin through `findAdminSession`, which never selects
  `passwordHash`. That is the ninth cross-tenant call site (D-053, D-055).

**Consequences.**
- A deployment with a forgotten variable fails at boot with the whole list, not at the first request.
- Only the app URL is checked for `connection_limit`.
- A bad URL is reported twice: once by the schema and once as "must be https".

---

## D-057 — The pilot loader is an HTTP client of the running API (M7, Task 3)

**Date:** 2026-12-04
**Status:** Decided (M7, plan amendment A1; Rulings T3-a, T3-b and T3-c).

**Context.** The services take their tenant context from the request interceptor, so a script
cannot drive them from an application context. The pilot must also go through the same validation a
stores manager meets (M7-b).

**Decision.** `pnpm --filter @raseed/api pilot:load`, or `node dist/scripts/load-pilot.js` in the
image, takes a base URL and credentials and uses only the public API. URL joining keeps a path prefix
such as `/api`.
1. Sign the company up.
2. Move to the cheapest plan that holds the projects (PROFESSIONAL for three).
3. Create the projects, refreshing once after the first one, because it becomes the owner's home
   project.
4. Create a stores manager with `POST /users`. Its one-time temporary password is written to
   `<out>/stores-manager-credentials.txt` (0600) and never printed (T3-a).
5. Upload and commit each template through `/imports`.
   - A job that is not VALIDATED stops the load, and its issues workbook is saved.
   - NEGATIVE_BALANCE warnings are acknowledged at commit (D-042).
6. Optionally, with platform-admin credentials, buy `PILOT_ACTIVATE_MONTHS` monthly periods by
   checkout plus a recorded bank-transfer payment, so the company is ACTIVE.

A 409 `EMAIL_TAKEN` or `PHONE_TAKEN` at signup becomes `PILOT_COMPANY_EXISTS`, and nothing is written
(T3-c). Names are optional, with defaults (T3-b).

**Consequences.**
- It works the same against local Docker, the tunnel and Railway.
- A load that fails after signup leaves a half-loaded company, which no route can delete. The
  refusal, `--help` and `docs/DEPLOY-RAILWAY.md` §8 say to rerun with a new `PILOT_OWNER_EMAIL` and
  `--company`.
- A same-name company under a different owner email is not caught.
- The stores manager's temporary password is permanent until reset, because no route lets a user
  change their own password. Delete the credentials file after hand-over.

---

## D-056 — The pilot migration reports and excludes; it never fixes silently (M7, Task 2)

**Date:** 2026-12-04
**Status:** Decided (M7, Rulings M7-b to M7-f and T2-a).

**Context.** HANDOVER §14: the client's workbooks must become import-ready, and the migration
"reports, it does not silently fix". M4b proved the conversion in a test helper (D-039 to D-043).

**Decision.**
- **`pnpm --filter @raseed/api pilot:migrate`** (`scripts/migrate-pilot.ts`, `scripts/pilot/`)
  reads `docs/source/` and any confirmed mapping files, and writes only under `out/pilot/`. The
  output is byte-stable for the same inputs and `--as-of`. It writes:
  - `items.xlsx` and `movements-{OSTREA,SYMPHONY,PAVO}.xlsx`;
  - `data-quality-report.xlsx`;
  - `element-mapping.proposed.xlsx` and `transfer-mapping.proposed.xlsx`;
  - `summary.json`.
- **The import is the judge.** `judgeMovementRow` and `readItemRows`/`judgeItemRows` were lifted out
  of the import pipelines unchanged. The script writes each row into a real template, reads it back
  with the import's own reader and judges it in a fresh company's environment.
  - A row the import would refuse with an ERROR is left out and listed in `Excluded rows`, with that
    error.
  - The kept rows are judged again, and the run throws if any ERROR remains.
- **The report's sheets:** `Summary`, `Changes`, `Excluded rows`, `Dates to confirm`, `Missing prices`,
  `Items needing details`, `Element values`, `Transfer register` and `Refused mapping rows`.
  - `Refused mapping rows` is the ninth sheet (T2-a).
  - Every change is listed in `Changes` with file, sheet, row, column, old value, new value and
    reason. That covers M4b's three fills, each confirmed date and element, and the tidied transfer
    titles.
- **Dates are never swapped (M7-c, D-040).** A client file `date-corrections.xlsx` is applied when it
  exists. A row the client confirms leaves `Dates to confirm` whatever day was confirmed, the stored
  one included (final review I4).
- **Element case** is normalised only through a confirmed `element-mapping.xlsx` (M7-d).
- **Transfers are mapped, not imported (M7-e).** The 14 inter-site blocks over 7 sites form a
  register, and each distinct free text gets a Jaccard best match for the client to confirm in
  `transfer-mapping.xlsx` (T2-a).
- **PAVO is loaded too (M7-f).**
- **A mapping file edited by hand:**
  - a file missing its columns is refused whole;
  - blank rows are skipped;
  - a repeated, unknown or unreadable row is refused with a reason;
  - nothing crashes.
- **Pilot result (as of 2026-12-04):**
  - kept: 647 items; movements OSTREA 1,042, SYMPHONY 860, PAVO 81;
  - 119 rows excluded (OSTREA 14, SYMPHONY 105);
  - 2,298 changes listed;
  - dates to confirm: SYMPHONY 249 and PAVO 25 template rows;
  - 194 items with no unit (imported as `TBC`);
  - 307 distinct transfer free texts, none confirmed.

**Consequences.**
- Exclusion assumes a fresh company. Loading into a company with tag lists or existing codes would
  add errors the report does not predict.
- Numeric element cells are not collected into the element proposal. They import unchanged.
- The Jaccard proposals are weak for short texts, so the client must confirm every row.
- A confirmed `element` must match the logged text exactly, trailing spaces included.
- `pilot:migrate` runs under `tsx --no-experimental-require-module`, because of exceljs under tsx on
  Node 24.
- **Measured in the same milestone (Task 5, a synthetic 10,000-row ledger on the test database, not
  the pilot), and D-012 stands:**
  - a movement save has p95 37 ms;
  - an item card over 10,000 movements returns in about 250 ms;
  - no index was added;
  - the first save onto a bulk-inserted, unvalued 10,000-row ledger takes about 9.4 s. The import
    commit values its ledgers, so the pilot path does not hit this.

---

## D-054 — The web billing experience: banner, read-only UI, sync pause (M6, Task 7a)

**Date:** 2026-12-04
**Status:** Decided (M6, Task 7a). The billing page, fake checkout and the platform console pages are added by Tasks 7b and 8 under this number. **Amended by D-096 (M12):** the TRIALING countdown row now shows to MANAGEMENT only.

**Context.** D-048 and D-049 make a lapsed company read-only on the server. The web app must say so, stop offering what the server will refuse, and keep an offline phone's queue from being set aside as sync issues for it.

**Decision (web part).**
- **`useSubscription()`** (`auth/useSubscription.ts`, filled by `SubscriptionProvider` inside `AuthProvider`). It reads `GET /me` when a session is had online and keeps `company.subscription` (`meSubscriptionSchema`) and `company.timezone`. `useCanWrite()` returns `writable`, **true while unknown** (loading, no /me yet, a failed read, no provider): the server decides, the UI only disables and explains. A failed read keeps what is known.
- **Refetch.** `apiFetch` calls the listeners registered with `onSubscriptionReadOnly` whenever any answer is `SUBSCRIPTION_READ_ONLY`; the provider re-reads `/me`. The sync engine triggers the same listeners (below), so a command refused offline-then-online also brings the banner up.
  - *Implemented in the final M6 review (M5):* the provider also re-reads `/me` when the tab becomes visible (`visibilitychange`), on the `online` event, and every `SUBSCRIPTION_REFRESH_MS` (= `SYNC_INTERVAL_MS`, 5 minutes) while the tab is visible, so a lapse or a payment made elsewhere shows without a reload. It is its own timer at the sync tick's cadence, not the sync engine's tick, because that engine runs only for the offline-capable roles. Nothing runs offline or signed out.
- **Banner** (`SubscriptionBanner`, in `AppHeader`, above the alert strip, so on every signed-in screen):

  | State | Shows | Dismissible |
  |---|---|---|
  | TRIALING, `daysLeft` 2 or fewer | amber "Trial ends in N days" | no |
  | GRACE | red "Payment overdue: read-only in N days" | for the current company day only |
  | READ_ONLY, CANCELLED | red "Your subscription has expired / is cancelled: the app is read-only." | no |
  | ACTIVE, a longer trial | nothing | |

  A GRACE dismissal is the localStorage key `raseed.graceBannerDismissed.<companyId>.<company day>`; "today" is `dayInZone(now, company.timezone from /me)` (D-024), so it returns at the company's midnight, not the phone's. MANAGEMENT gets a "Go to billing" link to `/settings/billing` (the route is Task 7b's); every other role reads "Ask your manager". The `trialDays` placeholder on the dashboard is removed. Copy is the `billing` namespace (en and ar, Arabic plurals in six forms, Western digits).
- **Read-only sweep.** One shared mechanism: `Button writes` disables a button while `!useCanWrite()`, and `ReadOnlyReason` (one line, `data-testid="read-only-reason"`) says why. A link to a write-only screen is `WriteLink`, which becomes a link marked `aria-disabled` and goes nowhere. Swept, each with a test in `routes/readOnlySweep.test.tsx`: MovementEntry (submit, request approval), Catalog (Add item and Edit links), ItemForm (Save), CategoryPanel (Add category), Users (Add user, Edit, Deactivate, Reactivate), Projects (Add project and the two toggles), ProjectLists (Add, Remove), Plan (Add line, Edit, Delete), Assets and AssetDetail (New asset, Edit, Deactivate, Assign, Return), the asset dialogs (submit), TransferNew (Dispatch), TransferDetail (Confirm receipt, Cancel transfer), Imports (Upload, Confirm import), CompanySettings (Save), CustomFieldsSettings (Add field, Edit, dialog Save), EditRequests (Approve, Reject, Cancel request), VoidDialog (Void movement), ItemCard (the PDF button, with the download reason). A control missed here is harmless: the server refuses it.
- **Downloads.** `useDownload.run` refuses when not writable with the "downloads are turned off" message and **makes no request** (D-049 refuses exports). Every report, card and import download goes through it.
- **Print (M6-j).** `SubscriptionProvider` sets `data-readonly` on `<html>` while not writable, and `index.css` has `@media print { html[data-readonly] main { display: none; } }` (logical CSS rules are unaffected). Browser print cannot be prevented, only discouraged.
- **Offline.** The reference snapshot already stores `GET /sync/reference`'s top-level `writable` whole. In offline mode (no /me) the provider reads it from the cached reference, so offline entry and receipt disable with the same reason. A snapshot cached before M6 has no `writable`, and a missing value counts as writable (the server refuses on sync).
- **Sync pause (D-049).** In `offline/sync.ts` a per-command `REJECTED` with `SUBSCRIPTION_READ_ONLY` is **not** filed as a sync issue: the command stays in the outbox, answered for nothing, and the run stops (no later batch is sent). The engine calls `onReadOnly` (the provider re-reads `/me`, so the banner shows), does not count the entry towards the three-run SYNC_STUCK rule, and reports `retry`, so the normal backoff sends it again. Commands answered APPLIED earlier in the same batch are filed as usual. A whole-request `SUBSCRIPTION_READ_ONLY` (a gated route) is the same pause. Entries held through a long READ_ONLY can meet `BACKDATE_NOT_ALLOWED` when sync resumes (M6-n).

**Consequences.**
- Nothing here is authoritative: every refusal still comes from the API. The UI cannot unlock a write by guessing `writable`.
- Plan Task 7a's "useDownload on READ_ONLY" is for exports only; an offline queue keeps its entries across any length of READ_ONLY and drains after payment.
- Task 7b adds the billing page under D-054 and extends the `billing` namespace.

**Decision (billing page, Task 7b).**
- **Routes.** `/settings/billing` is MANAGEMENT only (`RequireRole`), with a Billing entry in the nav for MANAGEMENT. `/billing/fake-checkout?ref=…` is any signed-in user; its Pay button posts `POST /billing/fake/complete { ref }` and returns to `/settings/billing` (the API answers 404 unless `PAYMENT_PROVIDER=fake`, D-052).
- **Page** (`routes/Billing.tsx`): status and days left, plan, interval and the date the trial, period or grace ends (company zone, D-024); usage (projects used of max, seats per project); the plan table from `GET /billing/plans` and the invoices from `GET /billing/invoices`. The server's `GET /billing/summary` is the source for the subscription shown (not `/me`), and is re-read after every action.
- **Plan actions by status.** TRIALING: Choose (`POST /billing/plan`, free). ACTIVE: a plan with a higher monthly price shows Upgrade, any other shows Downgrade. Upgrade and extra seats read `GET /billing/quote` first and show the amount; only Confirm calls `POST /billing/upgrade` or `/extra-seats`, which creates an invoice and opens the pay panel. Downgrade calls `POST /billing/plan`; on `PLAN_DOWNGRADE_BLOCKED` the page lists the projects to archive and the seats to free from `details`. GRACE, READ_ONLY and CANCELLED: "Renew on this plan" per row (`POST /billing/checkout`). "Renew now" (current plan, chosen interval) is offered in every state, CANCELLED included: checkout is allowed in every status and from CANCELLED restores ACTIVE (D-051), so a cancelled company is never at a dead end. GRACE, READ_ONLY and CANCELLED also get "Renew on this plan" per row.
  - **An open renewal is paid, not replaced (final M6 review, I3).** When the summary holds an OPEN SUBSCRIPTION invoice, the Renew section names it and offers Pay on it ("Pay the open renewal invoice INV-…"), and "Renew now" becomes the secondary button. The server's checkout is idempotent for the same plan, interval and price (D-050), so pressing "Renew now" anyway returns the same invoice. Extra seats: ACTIVE buys per project (1 to 50); TRIALING says seats change on the Projects screen, free in the trial.
- **Paying** (`PayPanel`) is open to a read-only company because the server exempts pay, checkout, cancel and export-request (D-049). M-Pesa: phone, `STK_SENT`, then `GET /billing/invoices/:id` every 3 s, at most 40 polls (2 minutes), until PAID (the subscription and summary are re-read) or a timeout message that says the payment may still arrive. Card: `REDIRECT` goes to `window.location.assign(url)`.
  - **The return (final M6 review, I1).** The provider sends the browser back to `/settings/billing?ref=<reference>` (D-052; Paystack adds `trxref` and `reference`). The page derives the invoice id from the reference (`rsd_<32 hex>_<n>`, `invoiceIdFromReference`), finds it among the invoices, and opens its pay panel already in the polling phase with "Confirming your payment with the provider…"; on PAID it re-reads the summary and `/me` (`refetchSubscription`). It reads `ref`, else `reference`, then drops the three parameters (replace), so a reload does not reopen the panel. A reference that names no invoice of the company opens nothing.
  - `BILLING_EMAIL_REQUIRED` shows an email field and the same request is sent again with `email`. Only the plan change, upgrade, extra seats and the quote Confirm use `Button writes`, with `ReadOnlyReason` beside them.
- **Cancel** needs the company name typed exactly (locale-independent), then `POST /billing/cancel { confirm: true }`. **Request data export** shows only when CANCELLED, not yet requested and not used (`POST /billing/export-request`).
- Copy is the `billing` namespace (en and ar, six Arabic plural forms, Western digits); amounts are whole KES through `formatInt`. Nothing here decides: every refusal is the API's.

---

## D-053 — The platform-admin realm: sign-in, companies, manual payments, setup fees, the cancellation export

**Date:** 2026-12-04
**Status:** Decided (M6, Task 6). The console's web pages are D-054. **Superseded in part by D-088 (M10):** `POST /platform/auth/login` no longer returns `accessToken`; it returns an MFA step, and the token comes from the MFA routes.

**Context.** D-050 promised a setup fee "created only by the platform admin", D-051 a cancelled company's one export, and D-052 an operator view of unmatched and unapplied payments. D-055 gave the cross-tenant role that can find tenants. Nothing let an operator sign in, see the companies, record a bank transfer, or produce the export.

**Decision.**
- **Table `platform_admins`** (platform-global, D-048's migration; no schema change in this task): `id`, `email` unique, `name`, `passwordHash` (argon2id, the tenant `PasswordService`), `active`, `sessionVersion`, `createdAt`.
  - Created only by `PLATFORM_ADMIN_PASSWORD='…' pnpm --filter @raseed/api platform:create-admin --email … --name …` (`apps/api/scripts/create-platform-admin.ts`). The password comes from the environment, never argv. Input is `platformAdminCreateSchema` (password 12–128, the tenant rule). A taken email is refused by a pre-check and again by the affected-row count of an `ON CONFLICT DO NOTHING` insert, never a `P2002` (D-004). There is no signup route.
  - **As implemented, the script builds `PrismaService` and `PlatformDirectoryService` by hand** and calls `onModuleInit` (connect plus the boot guard) instead of a Nest application context: tsx (esbuild) emits no decorator metadata, so Nest's constructor injection cannot resolve them. `scripts/` is now in the api `tsconfig` include and the lint command (`no-console` off, like `prisma/`).
- **Database role** is D-055's, as implemented there: `FOR SELECT` policies and SELECT grants on the five billing tables (the plan's `FOR ALL` was superseded by Ruling P-7), SELECT on `plans`, SELECT/INSERT/UPDATE on `platform_admins` and `payment_events`.
- **Auth.**
  - `POST /platform/auth/login { email, password }` (`platformLoginSchema`), `@Public()`, `ThrottlerGuard` on the `login` throttler with `signup` skipped: the same `AUTH_LOGIN_RATE_LIMIT`/`AUTH_LOGIN_RATE_TTL` per client IP as tenant login, on this route's own key. Wrong password or unknown email: 401 `INVALID_CREDENTIALS` (unknown email burns a dummy argon2 verify). Inactive: 401 `ACCOUNT_INACTIVE`, checked after the password. 200 `{ accessToken, expiresIn: 3600, admin }` (`platformLoginResultSchema`), no cookie.
  - The token (`PlatformTokenService`): `{ sub, sv }` signed HS256 with **`PLATFORM_JWT_SECRET`**, `aud: 'raseed-platform'`, one hour. No refresh: sign in again. `PLATFORM_JWT_SECRET` is required, 32+ characters, and env.ts refuses it equal to either tenant secret. It is in `.env.example`, both CI `.env` blocks, `playwright.config.ts` and `test/setup-env.ts` (`??=`).
  - **`@PlatformAuth()`** = `@Public()` + `PlatformAuthGuard`, on the `PlatformController` CLASS so a route added there cannot be public and unguarded. The guard verifies secret, audience and expiry, then reads the admin through `PlatformDirectoryService.findAdmin` and requires `active` and `sessionVersion === sv`. Any failure is 401 `UNAUTHENTICATED`. The admin is put on `req.platformAdmin`, never `req.auth`, so the tenant transaction interceptor and `RolesGuard` stay asleep.
  - A tenant MANAGEMENT token on `/platform/companies` is 401 (wrong secret and no audience); a platform token on `/me` is 401 (the tenant `verifyAccess` uses another secret). Both proven in `platform-admin.e2e-spec.ts`, with the platform client refused (42501) on `movements` (Review Focus 6).
- **Where each read and write runs (Ruling P-7).** Finding tenants — the company list, sign-in, webhook events — goes through `PlatformDirectoryService`. Everything inside one company runs in `runInTenant(systemTenantContext(companyId, requestId))` as the app role. Platform routes are `@Public()`, so the tenant interceptor opens no transaction for them; `PlatformService` opens its own (the `@TenantTransactionTimeout` decorator would do nothing here).
- **Routes** (`PlatformController`; the four POSTs that touch a tenant are audited in it with `actorId` null and `after.platformAdminId`):
  - `GET /platform/companies` (`platformCompanyListSchema`): name, created, **effective** status from `resolveSubscription(row, Clock.now())` — pure, so a stale TRIALING row past its trial lists READ_ONLY and is not written through (D-048) — plan, interval, trial and period end, grace end, days left, cancelled at, open invoice total, export requested and used. From the platform client only.
  - `GET /platform/companies/:id` (`platformCompanyDetailSchema`): the row, plus invoices, payments (each with `applied` and `unappliedReason`, from its `PAYMENT_UNAPPLIED` audit: D-050's promised view of unapplied payments), project, user and seat counts (`seatCapacity` = Σ ACTIVE projects' `seatsPerProject + extraSeats`), read through `runInTenant`; and the webhook events whose reference is one of the company's payment attempts, through the directory. Unknown company 404; a malformed id 422.
  - **Choice (brief):** UNMATCHED events have no company by definition (D-052 step 3), so they are a platform-wide list, **`GET /platform/payment-events/unmatched`** (`platformUnmatchedEventsSchema`, newest 500), not part of a company's detail.
  - `POST /platform/companies/:id/payments { invoiceId, amountKes, method: BANK_TRANSFER | OTHER, reference, paidAt, note? }` (`platformManualPaymentSchema`) → `BillingService.applyPayment` with `recordedById` null, `platformAdminId`, `providerRef = reference`, no provider. A `paidAt` more than 5 minutes after the server's Clock (`PAID_AT_FUTURE_ALLOWANCE_MS`, room for clock skew) is refused 422 `VALIDATION_FAILED { fields: [{ path: 'paidAt', code: 'custom' }] }` before anything is read; the bound needs the Clock, so it is checked in `PlatformService`, not the zod schema. 200 with `{ outcome: APPLIED | UNAPPLIED, paymentId, invoiceId, reason?, details? }`; UNAPPLIED commits (the payment is kept). Another company's invoice is invisible in this tenant: 404, nothing recorded. `PAYMENT_RECORDED`'s `after` now carries `platformAdminId` when one is set; no new audit action.
  - `POST /platform/companies/:id/setup-fee { withMigration, amountKes, reference, paidAt, method? }` (`platformSetupFeeSchema`) → `BillingService.recordSetupFee`: under `current()` then the company lock (the `applyPayment` order), a `SETUP_FEE` invoice for the amount entered (`effect: { withMigration }`), `INVOICE_CREATED`, then `applyPayment`, so it ends PAID with its payment, then `SETUP_FEE_RECORDED`. It voids no open quote. 201 with the invoice. **As implemented, `method` is optional (BANK_TRANSFER when omitted)** because `payments.method` is required and the brief's body named none. `SETUP_FEE_SUGGESTIONS_KES` (20,000 / 30,000) is for the UI; the amount is never a constant.
    - *Implemented in the final M6 review (M2):* the same 5-minute future bound on `paidAt` as a manual payment (422 on `paidAt`, nothing recorded). A second setup fee whose `reference` this company already has on a SETUP_FEE invoice's payment is refused **409 `SETUP_FEE_ALREADY_RECORDED { reference, invoiceId }`** (new code, en and ar), decided under the company lock. A manual subscription payment stores its reference in the same column (`providerRef`) and does not count.
  - `POST /platform/companies/:id/export` → 200 `.xlsx` (`Content-Disposition: attachment; filename="raseed-export-<id8>-<company day>.xlsx"`, `Cache-Control: no-store`). One transaction, system context, **120 s** (`FULL_EXPORT_TIMEOUT_MS`): resolve the subscription; refuse unless CANCELLED (`BILLING_ACTION_UNAVAILABLE { reason: NOT_CANCELLED }`), then `EXPORT_ALREADY_USED`, then `EXPORT_NOT_REQUESTED` (the order of D-051's request); set `exportUsed` compare-and-set (a concurrent export waits on the row and then finds it set); audit `EXPORT_FULFILLED`; build. A failed build rolls the flag back (e2e: `writeWorkbook` is made to reject after the flag is set, the audit row written and every sheet counted, before any sheet is written; the flag is false and no `EXPORT_FULFILLED` row remains). The bytes are sent after the commit. The path has no `.xlsx` suffix: it is a POST that spends the export, not one of D-049's tenant file routes.
  - `POST /platform/companies/:id/export/reset` (**M6-l**, Ruling P-5): CANCELLED and `exportUsed` true → false, compare-and-set, audit `EXPORT_RESET { before: { exportUsed: true }, after: { exportUsed: false, platformAdminId } }`; 200 with the company row. Otherwise `BILLING_ACTION_UNAVAILABLE` with `NOT_CANCELLED` or `EXPORT_NOT_USED`.
  - The five platform POSTs are in the route-inventory allowlist (public to the tenant guard): 106 routes, 14 public.
- **The full export workbook** (`FullExportService`). Nineteen sheets, in this order, headers in English: Company, Projects, Users, Categories, Items, Movements, Balances, Transfers, Transfer lines, Plan lines, Project list entries, Project item settings, Assets, Asset assignments, Field definitions, Edit requests, Invoices, Payments, Audit log.
  - **Ruling T6-b:** "Project list entries" (the project's blocks, elements and other lists) and "Project item settings" (the per-project minimums) were added to the plan's seventeen because they are customer data. Import jobs and sync commands stay out: they are technical metadata.
  - Columns come from Prisma's DMMF (every scalar column but `companyId`, headers humanised: `createdAt` → "Created at"), so a column added later is exported. **Users is an allowlist** (id, name, email, phone, role, home project, locale, active, last login, created, updated): no hash, no `sessionVersion`, no `activeDeviceId`, and a new users column stays out until added.
  - Items carry one `Custom: <label>` column per ITEM field definition, beside the raw JSON. Decimals are number cells (D-033). Instants are date-time cells (`yyyy-mm-dd hh:mm:ss`) written in UTC, and their headers say so (`Created at (UTC)`); a `@db.Date` column (an expiry date, an expected return) is a calendar day (`yyyy-mm-dd`) with no suffix. JSON and lists are text, text over Excel's 32,767 characters is cut and marked.
  - Every sheet is `count()`ed first; one over **1,000,000 rows is refused `EXPORT_TOO_LARGE`** (409, `{ sheet, rows, max }`) before anything is written. Rows are read 2,000 at a time by cursor and written with exceljs `stream.xlsx.WorkbookWriter` into a buffer. Streaming the response is M7's.
  - The e2e compares every sheet's row count with the database, with a second company holding a row in every table, so the counts also prove the export reads one tenant.
- **`PlatformDirectoryService` now has nine call sites** ("cross-tenant call N of 9"): the three of D-055, plus `listCompanies` (4), `openInvoiceTotals` (5), `listEvents` (6), `findAdmin` (7), `createAdmin` (8), and, since M7 (D-058), `findAdminSession` (9), the platform guard's read, which never selects `passwordHash`; `findAdmin` is now used only by sign-in. Only 4 and 5 read tenant tables, and both span every company. It moved into its own `PlatformDirectoryModule`, which `BillingModule` and the new `PlatformModule` both import (the console needs `BillingService`).
- **The export after a resubscription (final M6 review, M1).** A SUBSCRIPTION payment applied from CANCELLED clears `exportRequestedAt` and `exportUsed` (D-050), so a later cancellation gets its one export again. The console offers "Download export" only to a CANCELLED company (it offered it to any requested, unused one; the API refuses it unless CANCELLED).
- **Who an audit row names (final M6 review, M7).** A row with no company user (`actorId` null) reads "Platform admin" when its `after` carries `platformAdminId`, else "System" (the subscription clock, a payment webhook), in the audit report (`report-labels.ts` `words.system` / `words.platformAdmin`, en and ar) and on the web audit screen (`settings:audit.platformAdmin`). The effect rows of a manual payment (`INVOICE_PAID`, `SUBSCRIPTION_RENEWED`, …) carry no `platformAdminId` and read "System"; the `PAYMENT_RECORDED` row beside them names the admin. *Closed in M7 (Task 1, 2026-12-04):* `applyPayment` now puts `platformAdminId` in the `after` of `PAYMENT_RECORDED`, `PAYMENT_UNAPPLIED`, `INVOICE_PAID`, `SUBSCRIPTION_RENEWED`, `SUBSCRIPTION_PLAN_CHANGED` and `EXTRA_SEATS_PURCHASED` when an admin records the payment, so they read "Platform admin"; a webhook's still read "System". `INVOICE_VOIDED` is written on the tenant quote path and carries none (Ruling T1-a).
- **"All audited", as implemented.** The four POSTs that touch a tenant write tenant audit rows as above. Reads and sign-in touch no tenant and there is no platform audit table, so they are logged (`PlatformService`'s logger: admin id, company id, request id), not audited. No new error code or audit action: `EXPORT_FULFILLED`, `EXPORT_RESET` and `SETUP_FEE_RECORDED` were labelled in D-050.

**Consequences.**
- The export holds one pooled connection for up to 120 s; one at a time is the expected use.
- A platform admin is revoked by setting `active` false or raising `sessionVersion` in SQL; there is no route for either yet.
- Import jobs and sync commands are not exported (Ruling T6-b).

---

## D-052 — The payment provider seam, the fake provider and idempotent webhooks

**Date:** 2026-12-04
**Status:** Decided (M6, Task 5b; the Paystack adapter and the pay route's transaction split added by Task 5c).

**Context.** D-050 can turn a payment into its effect (`BillingService.applyPayment`), but nothing took a payment: no provider, no pay button, no webhook. A webhook arrives with no tenant, may be replayed, and may race a manual payment or a write request.

**Decision.**
- **Interface** (`apps/api/src/billing/providers/payment-provider.ts`): `PaymentProvider { id: 'fake' | 'paystack'; requiresEmail; initiate(req) → { kind: 'STK_SENT' } | { kind: 'REDIRECT', url }; parseWebhook(rawBody, headers) → ParsedWebhook | null }`, as the plan wrote it. `parseWebhook` throws `WEBHOOK_SIGNATURE_INVALID` (401); null means an event the app ignores.
  - **As implemented, `requiresEmail` is added** to the plan's interface, so the pay endpoint refuses `BILLING_EMAIL_REQUIRED` (422) without knowing provider names. Fake: false; Paystack: true.
  - **Task 5c adds `requiresMpesaPhone`** on the same reasoning: an MPESA pay without `phone` through a provider that needs it is `422 VALIDATION_FAILED { fields: [{ path: 'phone', code: 'custom' }] }`, before any attempt is written. Fake: false (its MPESA still needs no phone); Paystack: true.
- **Registry** (`provider.registry.ts`, `PaymentProviderRegistry`): reads `PAYMENT_PROVIDER` once when the app is built. `fake` builds `FakePaymentProvider`; `paystack` builds `PaystackPaymentProvider` (Task 5c: the real adapter, below; until then a stub that failed closed); unset gives no provider.
- **Env** (`config/env.ts`): `PAYMENT_PROVIDER` (optional `fake | paystack`, empty = unset), `FAKE_PAYMENT_SECRET` (16+ chars, required with fake), `PAYSTACK_SECRET_KEY` (required with paystack). **Boot refuses `PAYMENT_PROVIDER=fake` unless `NODE_ENV` is explicitly `development` or `test`** (unit test). *Implemented in the final M6 review (M6):* the rule was "not production", but the schema defaults an unset `NODE_ENV` to development, so a host that forgot the variable would have booted with the fake. `parseEnv` now reads the raw `NODE_ENV` from the source, before the default; an unset one is refused with fake. The browser suite's API `webServer` sets `NODE_ENV=test`; CI's `.env` and jest already did. `PUBLIC_WEB_URL` was already required (M0) and stays so: it builds the callback and fake-checkout URLs. The e2e suite sets `PAYMENT_PROVIDER=fake` and a test secret in `test/setup-env.ts` (`??=`), mirrored in `playwright.config.ts` and both CI `.env` blocks.
- **Pay endpoint** `POST /billing/invoices/:id/pay { method: MPESA | CARD, phone?, email? }` (`payInvoiceSchema`), MANAGEMENT, `@AllowWhenReadOnly()` (in the route-inventory allowlist), **200** with `payInvoiceResultSchema`.
  - No provider: `503 PAYMENT_PROVIDER_UNAVAILABLE`. Unknown invoice 404; not OPEN: `409 INVOICE_NOT_PAYABLE { status }`.
  - Under the company lock it writes a `payment_attempts` row with `providerRef = rsd_<invoice uuid without dashes>_<attempt n>` (n = attempts for the invoice + 1, so the lock makes it collision-free), sets the invoice's `provider`/`providerRef`, **commits**, then calls `initiate` with the callback URL `${PUBLIC_WEB_URL}/settings/billing?ref=…` (*implemented in the final M6 review, I1:* it was `/billing?ref=…`, a path the web does not route, so a card payment returned to the dashboard; Paystack appends `trxref` and `reference`, which the page also reads, D-054). Earlier refs stay in `payment_attempts`, so a webhook for any of them still finds the invoice.
  - **No transaction is held across the provider call (Task 5c).** The route is `@ManualTenantTransaction()`. It is `exempt`, so the interceptor opens nothing (D-049's A4 pre-check is for `write`/`export` manual routes only) and the route classification is unchanged. `PaymentsService.pay` opens one short `runInTenant`: `TenantSessionCheck.verify(db, auth, { access: 'exempt' })` (the session check the interceptor used to run; no subscription lookup, as before), the company lock, the invoice checks, the attempt and the invoice ref; it commits, and only then calls `initiate`. If `initiate` fails, the attempt row remains: harmless, the next attempt is n+1 and a late webhook for it still matches. E2e (`payments-paystack.e2e-spec.ts`): inside the mocked `fetch`, no `runInTenant` is open and the attempt row and invoice ref are already visible through the admin client; a 503 leaves the attempt; a replaced session is 401 with no attempt and no call.
  - It does not resolve the subscription (the route is exempt, so the gate has not either), and takes no subscription row lock.
- **Fake provider** (`fake.provider.ts`): CARD → `REDIRECT ${PUBLIC_WEB_URL}/billing/fake-checkout?ref=<providerRef>`; MPESA → `STK_SENT`. Its webhook body is `{ id, reference, amountKes, currency, status, method, paidAt }`, signed HMAC-SHA256 hex with `FAKE_PAYMENT_SECRET` in `x-fake-signature`, compared with `timingSafeEqual` after a length check (a short header is 401, not 500). A signed body that is not that shape parses to null.
  - `POST /billing/fake/complete { ref }` (`@Public()`, allowlisted): a guard answers **404 unless the provider is fake**, before the body is validated. It finds the attempt, reads the invoice amount in a system tenant context, builds and signs the body (fresh uuid event id, the attempt's method, `paidAt` from the Clock) and passes it to `PaymentWebhookService.handle` — the same code the HTTP route runs, not a self-call.
  - **As implemented, the method comes from process memory:** `payment_attempts` has no method column, so the fake remembers each reference's method at `initiate`; after a restart a completion reports CARD. Only the fake needs this; a real provider's webhook carries the channel.
- **Webhook** `POST /billing/webhooks/:provider` (`@Public()`, allowlisted, 200 `{ received: true }`; 404 for a provider that is not the configured one). Flow (`PaymentWebhookService`, A1):
  1. `parseWebhook`. A bad or missing signature is 401 and nothing is recorded. Null: recorded `IGNORED` under the event id `ignored:<sha256(raw body), 48 hex>` (the event has no id the app reads), 200.
  2. `PlatformDirectoryService.recordEvent(RECEIVED)`. A replayed `(provider, eventId)` is not a stop signal.
  3. `findAttemptByRef`; none → `UNMATCHED`, 200.
  4. Currency not KES, or not paid → `IGNORED`, 200.
  5. `runInTenant(systemTenantContext(companyId))` → `applyPayment(invoiceId, { amountKes, method, provider, providerRef, providerEventId, paidAt, recordedById: null })`, which is idempotent by the payment row (A1: advisory lock 4046 and the `(companyId, provider, providerEventId)` unique).
  6. After commit, `updateEventOutcome(APPLIED | UNAPPLIED)`. A replay (`applyPayment` answers DUPLICATE) does **not** overwrite the row: only if it is still `RECEIVED` (a crash lost the first delivery's update) is it set to the first payment's real outcome, which `applyPayment`'s DUPLICATE now carries as `original` (UNAPPLIED if that payment has a `PAYMENT_UNAPPLIED` audit, else APPLIED). DUPLICATE remains the replay's own returned and logged outcome.
  - A failure in step 5 rolls back the payment with its effect and answers 500; the event stays `RECEIVED`, and the provider's retry applies once (e2e: an injected throw at `INVOICE_PAID`).
  - **`updateEventOutcome` now throws** when no row matches (Task 5a review: it silently no-oped). The flow always records first, so a missing row is a bug; the 500 makes the provider retry, which A1 keeps idempotent.
  - `updateEventOutcome(provider, eventId, outcome, { onlyIf })` is the conditional form the replay uses (still call 3 of 3); without `onlyIf` it throws on a missing row as above.
  - The system context carries the webhook request's `requestId` (`systemTenantContext(companyId, requestId)`, from the controller through `handle` and `completeFake`), so the payment's audit rows name the request.
  - Logs carry provider, event id, reference and outcome, never the body.
- **Paystack adapter (Task 5c, Ruling M6-f, A6)** (`providers/paystack.provider.ts`). Written from Paystack's public docs, read 2026-12-04 and cited in the file header: https://paystack.com/docs/api/ (base URL, subunits ×100, KES subunit cent, envelope), https://paystack.com/docs/api/charge/ (`mobile_money.provider` values, charge statuses), https://docs-v2.paystack.com/docs/api/transaction/ (initialize parameters, 64-bit transaction ids), https://paystack.com/docs/v2/raw/ke/payments/channels/mpesa.md and …/mobile-money.md (Kenya M-PESA: KES, `+254…` phone, `pay_offline`, 180 s, `charge.success` with `channel: mobile_money`), https://docs-v2.paystack.com/docs/payments/webhooks/ (`x-paystack-signature`, HMAC-SHA512 with the secret key, 72 h retries, source IPs), https://docs-v2.paystack.com/docs/payments/test-payments/ (test M-Pesa number +254 710 000 000), and Paystack's snippet repository https://github.com/PaystackOSS/doc-code-snippets, from which the docs render their samples. paystack.com/docs pages other than the API introduction, the charge reference and the raw Kenya pages answered 403 (a Cloudflare challenge) to automated fetches. The rest came from the **older** docs-v2 site and the snippet repository: facts found only on docs-v2 (initialize parameters, retry schedule, source IPs, the test M-Pesa number) are unconfirmed against the current pages, and where the two disagree (docs-v2's webhook sample hashes `JSON.stringify(req.body)` and compares with `==`) the snippet repository's 2026-11-02 version is followed. Fixtures: `providers/__fixtures__/paystack-*.json`, the response and event values verbatim from the snippet repository (re-indented; three taken out of the repository's per-status wrapper), the two request bodies composed from the documented parameters.
  - `initiate` CARD: `POST https://api.paystack.co/transaction/initialize` `{ email, amount: amountKes × 100, currency: 'KES', reference, callback_url, channels: ['card'] }` → `REDIRECT data.authorization_url` (must be an https URL). MPESA: `POST /charge` `{ email, amount, currency: 'KES', reference, mobile_money: { phone: '+254…', provider: 'mpesa' } }`; the phone is normalised to `+254…` (the docs' recommendation); `pay_offline`, `pending` and an immediate `success` are `STK_SENT` (payment is only ever taken from the signed webhook). Amounts are sent as JSON integers (the Kenya charge samples do; the reference types them "String").
  - `Authorization: Bearer PAYSTACK_SECRET_KEY`; global `fetch` with a 10 s `AbortController` timeout that also covers reading the body. Logs carry the path, HTTP status, charge status and reference, never the key or a body.
  - **Error mapping.** `503 PAYMENT_PROVIDER_UNAVAILABLE`: a network error, the timeout, HTTP 5xx, 429, 401/403 (our key is wrong: an operator problem, not the customer's), a body that is not Paystack's `{ status, message, data }` envelope, or a missing `authorization_url`/charge status. **New code `422 PAYMENT_REQUEST_DECLINED`** (en and ar): any other 4xx, `status: false`, a `failed` charge, or a status that asks for a step this app does not support (`send_otp`, `send_pin`, `open_url`, …). Nothing was charged; the user retries or pays another way.
  - `parseWebhook`: `x-paystack-signature` must match `/^[0-9a-f]{128}$/i` (`Buffer.from(hex)` silently drops an odd or non-hex tail), then `timingSafeEqual` against HMAC-SHA512 of the **raw bytes** keyed with `PAYSTACK_SECRET_KEY`; otherwise 401 `WEBHOOK_SIGNATURE_INVALID`. `charge.success` → `{ reference: data.reference, amountKes: data.amount / 100, currency: data.currency, paid: data.status === 'success', method: data.channel === 'mobile_money' ? MPESA : CARD, paidAt: data.paid_at (or data.paidAt) }`. Null (recorded IGNORED, 200, so Paystack does not retry for 72 h): any other event, an unreadable body, a `charge.success` missing a field the app needs, **an amount that is not a multiple of 100** (invoices are whole shillings; never rounded), and **an amount that is not positive** (a zero amount would reach the `payments_amount_positive` CHECK and answer 500 on every retry for 72 h).
  - **Event id.** Paystack events have no top-level id. `eventId = charge.success:<data.id>:<data.reference>`, cut to 100 characters (the column). `data.id` is the transaction id, so a redelivery of the event is the same id and A1 dedupes it; the reference, unique per Paystack transaction, keeps it unique even when a 64-bit id loses digits in `JSON.parse` (the docs say ids are unsigned 64-bit), and the cut keeps the id whole and 64+ reference characters.
  - **Not covered, deliberately.** Paystack's snippet repository added on 2026-11-02 a newer `Paystack-Signature` header (`t=<unix>,v1=<kid>:<hex>`, HMAC-SHA512 over `t.` + raw body with a per-endpoint `whsec_…` secret, 300 s tolerance) for its new webhook-endpoints API. The same change kept (and hardened) the `x-paystack-signature` check above, which the webhooks page documents for the webhook URL set on the dashboard. Supporting the newer scheme needs a new env var (the endpoint secret) and is a later ruling. Polling `GET /transaction/verify/:reference` (the docs' fallback after the 180 s STK window) is not implemented: the webhook is the only path that marks a payment.
  - **Unverified against a live sandbox** (no merchant account yet; HANDOVER Q4). Tests use the fixtures with a mocked `fetch`; no live call runs in tests or CI.
- **Raw body (A9).** Neither `main.ts` nor `createTestApp` creates Nest with `rawBody: true`, so `req.rawBody` is not populated; checked, not assumed. Rather than switch it on for every route in two places, `configureApp` mounts body-parser's `raw` (any content type, 100 KB) on `/billing/webhooks` before Nest's JSON parser, which then leaves the body alone; `req.body` is the exact bytes. The e2e posts a body with odd spacing (re-serialising it would change it) and a body altered after signing (401).
- **System tenant context (A8).** `TenantContext.userId` is `string | null`. `systemTenantContext(companyId, requestId?)` gives `userId: null, role: null, homeProjectId: null`. `requireUserId()` (`tenant-context.ts`) throws `INTERNAL` in a system context; **21 call sites** that need a real user now call it (assets issue and return, edit requests ×5, import upload and commit, corrections ×2, the item card, movements ×2, the report locale, transfers ×3, the sync ledger, the founder's home-project assignment, the users self-change guard), with no non-null `!`. `AuditService` already writes `actorId = context userId` when none is given, so a system context audits `actorId` null.
- **Lock order (Task 4 review).** The read-only gate resolves the subscription (and may write it through, taking its row lock) before the handler takes the company lock. `applyPayment` took the company lock and then called `current()`: a webhook queued on the company lock ahead of a boundary-crossing write would, once granted, wait on the subscription row that write holds while the write waits on the company lock — 40P01. **`applyPayment` now calls `current()` before `lockCompany()`** (after the replay check), so every path locks subscription row, then company; the post-lock `current()` is still the read the decision uses. Its doc comment says callers must not take the company lock first. The webhook also retries the transaction once on 40P01 (`isDeadlock`: Prisma P2034 or 40P01) and logs a warning. The e2e holds the company row, queues the webhook first, then a `POST /projects` whose gate writes GRACE through; it deadlocked (the write answered 500) before the change and passes with no retry after it.

**Consequences.**
- A new provider is one adapter file plus a registry line; the route, flow and billing do not change.
- **Implemented in the final M6 review (I4):** `BillingService.locked()`, the start of `checkout`, `upgrade`, `purchaseExtraSeats`, `changePlan`, `cancel` and `requestExport`, is now `current()`, then `lockCompany()`, then `current()` again (the read the decision uses), as `applyPayment` and `recordSetupFee` do. It was company lock, then `current()`, which the exempt routes (no gate before them) could invert against a webhook. `ProjectsService.update` resolves the subscription before `assertExtraSeatsFit` takes the company lock. Unit test: `billing.service.test.ts` asserts the call order.
- `initiate` runs after the attempt has committed (Task 5c), so a provider charge always has an attempt whose reference the webhook finds. The cost is an attempt row for every failed `initiate`, which nothing reads as a payment.

---

## D-055 — A fourth database role for platform administration and payment webhooks

**Date:** 2026-12-04
**Status:** Accepted

**Context.** Two M6 operations necessarily run before any tenant is known, or across all of
them. A payment provider's webhook arrives carrying only its own reference, and the server must
find which company and invoice that reference belongs to before it can open a tenant
transaction. The platform-admin console (Task 6) lists every company with its subscription and
open invoices. RLS keyed on `companyId` is fail-closed, so `raseed_app` sees nothing of either
without a context, and relaxing a policy when the GUC is unset would void the mechanism (the
argument of D-003). `raseed_auth` cannot be reused: it is reachable by unauthenticated login
traffic, and widening it to the billing tables would hand the most exposed role the most
sensitive reads.

**Decision.** A fourth login role `raseed_platform` (`NOSUPERUSER NOBYPASSRLS NOCREATEDB
NOCREATEROLE`), on its own connection `PLATFORM_DATABASE_URL` (`TEST_PLATFORM_DATABASE_URL`
in the suite). Migration `20261204130000_m6_platform_role` gives it:

- explicit `platform_directory` policies `FOR SELECT TO raseed_platform USING (true)` on
  `companies`, `subscriptions`, `invoices`, `payments` and `payment_attempts`;
- `SELECT` on those five and on `plans`;
- `SELECT, INSERT, UPDATE` on the platform-global `payment_events` and `platform_admins`
  (no `DELETE`);
- nothing else. It is in no `ALTER DEFAULT PRIVILEGES`, so a table added later gives it nothing,
  and the migration ends with an `aclexplode` check that fails on any other privilege, table- or
  column-level.

**It writes no tenant row (Ruling P-7).** The plan first said `FOR ALL`. Every tenant write a
platform action causes — a manual payment, a setup fee, the export flag — goes through
`BillingService` inside `runInTenant`, as `raseed_app` in a system context, under the ordinary
tenant policies and the ordinary audit trail. The cross-tenant role therefore only needs to
*find* tenants, and the policies are `FOR SELECT` to match the grants: a stray `GRANT UPDATE`
would still meet no policy that lets a row through.

**Creating the role.** `raseed_owner` runs migrations and has `NOCREATEROLE` (D-004), so the
migration never creates a role — as m0 relied on `init-db.sql` for `raseed_auth`. A fresh volume
gets it from `docker/init-db.sql`, CI from both jobs' "Create database roles" step in
`.github/workflows/ci.yml`, and an existing volume from the idempotent
`docker/m6-platform-role.sql`, run once per database as the bootstrap superuser. The migration
opens with a guard that raises, naming that script, if the role is missing.

*Implemented in the final M6 review (M4).* A failed migration is recorded as failed and `migrate
deploy` will not run again until it is resolved, so the guard's message now also gives
`prisma migrate resolve --rolled-back 20261204130000_m6_platform_role` before the re-run, and
points production at `docs/OPERATIONS-M6.md` rather than the dev script. `docker/m6-platform-role.sql`
says in its header that it is for development volumes only (the dev password, CONNECT on
`raseed_dev`/`raseed_test`); production creates the role with a real password (or `ALTER ROLE`)
and grants CONNECT on its own database. `docs/OPERATIONS-M6.md` is the operator runbook: the role,
CONNECT and schema USAGE, `PLATFORM_DATABASE_URL`, `PLATFORM_JWT_SECRET`, `PAYMENT_PROVIDER` and its
key, `PUBLIC_WEB_URL`, the migrations and seed, `platform:create-admin`, and the Paystack webhook URL
`/billing/webhooks/paystack`. Editing the applied migration's text changes no schema; `db:deploy`
and `migrate status` on the dev and test databases report nothing pending and no drift.

**The table-scoped exemption.** As with D-003, the exemption is visible in `pg_policies` and
reaches only the five billing-related tenant tables. The role is refused (42501) on `movements`,
`users`, `audit_logs`, `projects`, `items` and every other tenant table, and on every write to
the five; `test/platform-role.e2e-spec.ts` proves each, and pins the exact list of tables the
role holds any privilege on.

**The boot guard** checks this connection like the other two: not a superuser, not a member of a
BYPASSRLS role, owns no tenant table, and every tenant table has RLS enabled and forced. Like the
auth connection it skips the zero-rows half, since it legitimately sees companies.
`test/boot-guard.e2e-spec.ts` drives the superuser, owner and inherited-BYPASSRLS refusals for
`PLATFORM_DATABASE_URL`.

**The lint discipline — D-003's, extended.** The client is one field,
`PrismaService.unsafeCrossTenantPlatform`, on the same `@Global()` provider, so it is in reach of
every module, exactly as `unsafeCrossTenantAuth` is. The root `.eslintrc.cjs` `no-restricted-syntax`
rule (`CROSS_TENANT_CLIENT`) now builds the same six property-name selectors for both names from one
function, so the two bans cannot drift. It loads in `apps/api`, `apps/web` and `e2e`.

- **Exemptions are per name, not per rule.** Before this change `apps/api/.eslintrc.cjs` exempted
  `auth.service.ts` with `'no-restricted-syntax': 'off'`. Extended naively, that would have let
  `auth.service.ts` read the platform client, and an `'off'` for the platform file would let it
  read the auth client. Each exempt file now re-declares the rule without its own name's six
  selectors (`crossTenantRuleWithout`), which throws if it does not find exactly six — so
  `src/platform/platform-directory.service.ts` may read `unsafeCrossTenantPlatform` and nothing
  else, and `src/auth/auth.service.ts` may read `unsafeCrossTenantAuth` and nothing else.
- **Proven, not inferred:** a probe reading `unsafeCrossTenantPlatform` failed `pnpm lint` in
  `apps/api/src` (member, renaming destructure and computed-literal shapes), in `apps/api/test`
  and in `e2e/`; the platform name read inside `auth.service.ts`, and the auth name read inside
  `platform-directory.service.ts`, each failed too. The probes were then removed.
- **The four exemptions inside `prisma.service.ts`** — construct, connect, the boot guard,
  disconnect — carry their own `eslint-disable-next-line`, as for the auth client.
- What the rule cannot see is unchanged from D-003 and applies here word for word: a key reached
  indirectly (`x[NAME]`, concatenation, `Reflect.get`, `Object.getOwnPropertyDescriptor`) or a
  helper that returns the client. Each takes a deliberate line.

**The call sites.** `PlatformDirectoryService` (`src/platform/platform-directory.service.ts`, now in
its own `PlatformDirectoryModule`) is the sole consumer. **It has nine call sites since M7**
(eight since D-053 by Ruling T6-d, and M7's `findAdminSession`, D-058), each marked "cross-tenant call N of 9": the three below, plus D-053's
`listCompanies`, `openInvoiceTotals`, `listEvents`, `findAdmin`, `createAdmin` and `findAdminSession`. This task's three: `findAttemptByRef` (a `payment_attempts` lookup by the unique `(provider,
providerRef)`), `recordEvent` (an `INSERT … ON CONFLICT DO NOTHING` into `payment_events`,
reporting `inserted: false` for a replayed `(provider, eventId)` from the affected-row count,
never from a `P2002`, whose `meta.target` is null here — D-004) and `updateEventOutcome`. Task 6
added the platform-admin reads there (D-053); the count in the file's header is to be kept honest.

**Consequences.** A fourth connection pool, a fourth URL every environment must set (the app
refuses to boot without it), and a one-off provisioning step on any database that predates M6.
The structural fix D-003 deferred — moving each client behind its own provider — would now
retire two lint exemptions instead of one; it stays deferred for the same reason, the boot
guard's shared `assertConstrained`.

---

## D-051 — Downgrade and cancellation

**Date:** 2026-12-04
**Status:** Decided (M6, Task 4.)

**Context.** D-048 lets a trial switch plans freely, but nothing moved a paid company to a smaller plan, cancelled a subscription, or recorded a cancelled company's one export request (HANDOVER §6).

**Decision.**
- **Downgrade** (`POST /billing/plan` with a smaller plan, MANAGEMENT, `write`):
  - It takes effect immediately, with no refund for the rest of the period. **Ruling M6-d.**
  - It is allowed only if `activeProjects ≤ newPlan.maxProjects` (null: unlimited) and every active project's active users ≤ `newPlan.seatsPerProject + extraSeats`.
  - Otherwise it is refused `409 PLAN_DOWNGRADE_BLOCKED` with details `{ activeProjects, maxProjects, projects: [{ id, name }], seatOverflows: [{ projectId, used, total }] }`, which the UI shows as "archive these first". **As implemented**, `projects` lists every ACTIVE project, oldest first, when there are too many, and is empty when the project count fits.
  - The check (`EntitlementsService.downgradeFit(plan)`) runs under the company lock.
  - Allowed in TRIALING (any plan, free, D-048) and ACTIVE. In ACTIVE, a plan with a higher price at the current interval is refused `BILLING_ACTION_UNAVAILABLE { status, reason: 'USE_UPGRADE' }`; an equally priced plan counts as a downgrade. In GRACE it is refused `SUBSCRIPTION_RENEWAL_DUE`; in READ_ONLY and CANCELLED the read-only gate refuses it first (`SUBSCRIPTION_READ_ONLY`). The plan is chosen at checkout there.
  - **As implemented**, any plan change (trial or downgrade) voids every OPEN SUBSCRIPTION, UPGRADE and EXTRA_SEAT invoice (audit `INVOICE_VOIDED`, reason `PLAN_CHANGED`), because they were priced on the old plan. A3 named the trial change and SUBSCRIPTION invoices; this is the superset.
  - Audit `SUBSCRIPTION_PLAN_CHANGED` `{ before: { planId }, after: { planId, reason: TRIAL | DOWNGRADE } }`. The same action, with `reason: 'UPGRADE'`, records a paid upgrade (D-050).
- **Cancellation** (`POST /billing/cancel`, MANAGEMENT, `@AllowWhenReadOnly()`, body `{ confirm: true }`, else 422):
  - The status becomes CANCELLED immediately (§6 "on explicit cancellation"), with `cancelledAt = now` (the injectable clock).
  - Every OPEN invoice is voided (reason `CANCELLED`). Data is kept and read-only.
  - **Ruling M6-e:** cancellation is immediate, not at period end. The rest of a paid period is forfeited (client question).
  - A second cancellation is refused `BILLING_ACTION_UNAVAILABLE { reason: 'ALREADY_CANCELLED' }`.
  - A later checkout from CANCELLED restores ACTIVE, the period starting at the payment (D-050). `cancelledAt` is kept.
  - Audit `SUBSCRIPTION_CANCELLED`.
- **Export request** (`POST /billing/export-request`, MANAGEMENT, `@AllowWhenReadOnly()`, empty body): CANCELLED only, else `BILLING_ACTION_UNAVAILABLE { reason: 'NOT_CANCELLED' }`.
  - `exportUsed` is checked first: refused `EXPORT_ALREADY_USED`.
  - It sets `exportRequestedAt` (column added by D-048's migration) once, and is refused `EXPORT_ALREADY_REQUESTED` after that. Audit `EXPORT_REQUESTED`.
- `POST /billing/plan`, `/cancel` and `/export-request` answer 200 with the billing summary (`billingSummarySchema`).

**Consequences.**
- A company over the smaller plan's limits must archive projects or deactivate users first; nothing is archived for it.
- *Implemented in the final M6 review (I2):* a READ_ONLY or CANCELLED company renewing on a smaller plan meets the same `PLAN_DOWNGRADE_BLOCKED` at checkout, and the archive route is now exempt from the read-only gate (D-049), so it can free the slot and renew. Deactivating a user is still a `write` and stays refused while read-only; a seat overflow is resolved after renewing on a plan that fits, or by the platform admin. The web app has no archive control yet (archiving is an API route only), so the "archive these first" prompt points at a step the UI cannot take; that is a gap to close with the Projects screen, not M6's.
- *Implemented in the final M6 review (M1):* a SUBSCRIPTION payment applied from CANCELLED clears `exportRequestedAt` and `exportUsed` (D-050), so a later cancellation gets its one export again.
- A cancelled company keeps every row; only a payment makes it writable again.

---

## D-050 — Pricing, invoices and what a payment does

**Date:** 2026-12-04
**Status:** Decided (M6, Task 4.)

**Context.** D-048 moves a subscription through its states, and D-049 refuses a lapsed company's writes, but there was no way to pay: no quote, no invoice, and nothing that turned a payment into a renewal, an upgrade or seats.

**Decision.**
- **Tables** (D-048's migration): `invoices` (`number` is company-scoped from `companies.nextInvoiceNumber`, read and incremented under the company lock, shown as `INV-000123` by `formatInvoiceNumber`; `kind` SUBSCRIPTION | UPGRADE | EXTRA_SEAT | SETUP_FEE; `status` OPEN | PAID | VOID; `amountKes`; `effect` JSON; `description`) and `payments` (`invoiceId`, `amountKes`, `method`, `provider`, `providerRef`, `providerEventId`, `paidAt`, `recordedById`, `platformAdminId`, `note`). `createdAt`, `paidAt` and `voidedAt` are written from the injectable `Clock`, not the database default.
- **Prices come from `plans`** (§5). `Plan.extraSeatPriceKes` is the monthly seat price. No price is a code constant.
- **Quotes** (`apps/api/src/billing/pricing.ts`, pure, explicit `now`; integer shillings × milliseconds, one division, `ceil`, never negative; the product is computed in BigInt because 50 annual seats over a year passes 2^53):
  - **New period (`SUBSCRIPTION`):** `planPrice(interval) + Σ(ACTIVE projects' extraSeats) × extraSeatPriceKes × (ANNUAL ? 12 : 1)`. **Ruling M6-a:** an annual seat is 12 × monthly; the 10× discount is for plans only.
    - The period starts at: ACTIVE (early renewal) the current `periodEndsAt`; GRACE the missed `periodEndsAt` (grace days are paid); TRIALING `max(now, trialEndsAt)` (unused trial days are kept); READ_ONLY and CANCELLED `now`. It ends `addInterval(start, interval)`.
    - In ACTIVE the plan must stay the current one (else `BILLING_ACTION_UNAVAILABLE { reason: 'PLAN_CHANGE_WHILE_ACTIVE' }`); the interval may change, and **as implemented** applies to the row when the invoice is paid. In every other state the checkout picks plan and interval; a plan other than the current one must fit usage (D-051), checked at checkout and again at payment.
  - **Upgrade (`UPGRADE`, ACTIVE only):** `ceil((newPrice − oldPrice) × remainingMs / intervalMs)`; prices at the current interval; `remainingMs = periodEndsAt − now`, which may exceed one interval after an early renewal; `intervalMs` is 30 or 365 days. **M6-k:** periods are calendar months, so a day-0 upgrade in a 31-day month charges about 103% of the difference; accepted. A plan whose price is not higher is refused `BILLING_ACTION_UNAVAILABLE { reason: 'NOT_AN_UPGRADE' }`. In TRIALING it is refused `BILLING_ACTION_UNAVAILABLE { reason: 'TRIAL_PLAN_CHANGE_IS_FREE' }` (use `POST /billing/plan`). In GRACE it is refused `SUBSCRIPTION_RENEWAL_DUE { status }`; in READ_ONLY and CANCELLED the read-only gate answers `SUBSCRIPTION_READ_ONLY` first, because the route is `write`.
  - **Extra seats (`EXTRA_SEAT`, ACTIVE only):** `ceil(qty × extraSeatPriceKes × (ANNUAL ? 12 : 1) × remainingMs / intervalMs)` for one ACTIVE project, `qty` 1..50. In TRIALING it is refused `BILLING_ACTION_UNAVAILABLE { reason: 'TRIAL_SEATS_ARE_FREE' }`; GRACE as for an upgrade.
    - In TRIALING, extra seats change freely through `PATCH /projects/:id` (billed from the first checkout). Outside TRIALING (the effective status, read after the company lock) a PATCH that RAISES `extraSeats` is refused `409 EXTRA_SEATS_PAYMENT_REQUIRED { projectId, status }`. A reduction stays on PATCH (immediate, no refund, must fit). `assertExtraSeatsFit` now returns the value it read under the lock, which decides raise or reduction.
  - **Setup fee (`SETUP_FEE`):** created only by the platform admin, already paid (D-053).
  - `GET /billing/quote?kind=…` runs the same pricing and refusals and creates nothing.
- **One open quote at a time.** Creating a SUBSCRIPTION, UPGRADE or EXTRA_SEAT invoice voids every other OPEN invoice of those kinds (`voidedAt`, audit `INVOICE_VOIDED`, reason `SUPERSEDED`). Each void is compare-and-set on `status = OPEN`.
  - **The renewal checkout is idempotent (implemented in the final M6 review, I3).** `POST /billing/checkout` returns the existing OPEN SUBSCRIPTION invoice, as it is (no void, no new number, no audit), when its effect has the same plan and interval and its amount equals the re-priced amount. Voiding it would turn the late approval of an M-Pesa prompt already sent for it into an UNAPPLIED payment while the company stays read-only. Its stored period dates and description may be older than a fresh quote's; nothing reads them, because the payment recomputes the period from the row. Another plan, interval or price (for example a seat change made outside the void paths) still supersedes it. The web offers Pay on it in the Renew section (D-054). E2e: `billing.e2e-spec.ts` "I3".
- **A3, stale quotes.** A trial PATCH that changes `extraSeats` voids the OPEN SUBSCRIPTION invoices (reason `EXTRA_SEATS_CHANGED`); **as implemented** a reduction outside the trial does too, so a payment never overpays. Archiving a project voids the OPEN SUBSCRIPTION invoices and that project's OPEN EXTRA_SEAT invoices (reason `PROJECT_ARCHIVED`). There is no unarchive path (ARCHIVED never reverts). A plan change voids as D-051 says. `archive()` now takes the company lock before its project row lock, the order the billing paths use.
- **Applying a payment** (`BillingService.applyPayment(invoiceId, payment)`, in the caller's tenant transaction; Task 5 calls it from the webhook and the platform admin, this task's e2e calls it directly):
  - With a `providerEventId` (which needs a `provider`), it first takes `pg_advisory_xact_lock(4046, hashtext(provider || ':' || eventId))` and returns `DUPLICATE` without writing if a payment with that event already exists (A1). Then it takes the company lock, then reads the invoice.
  - The payment row is recorded first, always (audit `PAYMENT_RECORDED`).
  - It applies only if the invoice is OPEN, `amountKes ≥ invoice.amountKes`, and the re-quote at `Clock.now()` from the row is no more than was paid (A3: SUBSCRIPTION recomputes from the effect's plan and interval and the current ACTIVE projects' seats; EXTRA_SEAT and, **as implemented**, UPGRADE recompute the proration over what is left of the period). The invoice moves OPEN → PAID compare-and-set (audit `INVOICE_PAID`), then:
    - **SUBSCRIPTION:** status ACTIVE, `planId`/`interval` from the effect, `periodEndsAt = start + interval` with the start recomputed from the row's EFFECTIVE status at payment time (Review Focus 2: quoted in GRACE and paid after grace ended, or quoted in the trial and paid after it ended, starts at now), `graceEndsAt = null`, `cancelledAt` kept. Audit `SUBSCRIPTION_RENEWED`. A plan other than the row's must still fit (D-051). *Implemented in the final M6 review (M1):* applied from CANCELLED, it also clears `exportRequestedAt` and `exportUsed`, and the audit's `before`/`after` carry both; from any other status they are not written or audited.
    - **UPGRADE:** `planId`, if the subscription is still ACTIVE, still on the plan and interval the quote was made from. Audit `SUBSCRIPTION_PLAN_CHANGED` (`reason: 'UPGRADE'`).
    - **EXTRA_SEAT:** `project.extraSeats += qty`, if the project still exists and is ACTIVE. Audit `EXTRA_SEATS_PURCHASED`. *Implemented in the final M6 review (M3):* like an upgrade, only if the subscription is still ACTIVE on the plan and interval the quote was made for; otherwise `SUBSCRIPTION_CHANGED` (details `{ status, planId, interval, effectPlanId, effectInterval }`), checked before the project.
  - Otherwise the payment stays recorded and **unapplied**, the invoice unchanged, with audit `PAYMENT_UNAPPLIED` and an outcome reason: `INVOICE_NOT_OPEN` (VOID or PAID), `SHORT_PAYMENT`, `PRICE_CHANGED` (details `{ quoted, required }`), `PLAN_DOWNGRADE_BLOCKED`, `SUBSCRIPTION_CHANGED`, `PROJECT_NOT_ACTIVE`. Refunds and credits are handled outside the app. **Ruling M6-b.**
  - It returns `{ outcome: APPLIED | UNAPPLIED | DUPLICATE, paymentId, invoiceId, reason?, details? }`, so Task 5b only logs it. Audits carry `actorId = recordedById ?? null` (system).
  - **As implemented, "payment time" is `Clock.now()` when it is applied,** not the stored `paidAt`. The two differ only for a payment recorded after the fact; using now means the clock that resolved the status also places the period.
  - Two payments for one invoice (two events, or a webhook racing a manual payment) serialise on the company lock: one applies, the other is recorded unapplied (`INVOICE_NOT_OPEN`). The OPEN → PAID compare-and-set would hold that even without the lock.
- **Routes** (`BillingController`, MANAGEMENT unless noted):
  - `GET /billing/plans` (any role), `GET /billing/summary` (resolved subscription, plan, project and seat usage, open invoices), `GET /billing/quote`, `GET /billing/invoices`, `GET /billing/invoices/:id`: `read`.
  - `POST /billing/checkout` (201, SUBSCRIPTION invoice), `POST /billing/cancel`, `POST /billing/export-request`: `@AllowWhenReadOnly()`, in the route-inventory allowlist.
  - `POST /billing/upgrade` (201), `POST /billing/extra-seats` (201), `POST /billing/plan` (200): `write`.
- **Error code added:** `BILLING_ACTION_UNAVAILABLE` (409, details `{ status, reason }`, en and ar) for the state refusals the brief left unnamed (listed above). The other codes are D-049's.
- **Audit actions** labelled now (web `settings.json` and `report-labels.ts`): `SUBSCRIPTION_RENEWED`, `SUBSCRIPTION_PLAN_CHANGED`, `SUBSCRIPTION_CANCELLED`, `INVOICE_CREATED`, `INVOICE_VOIDED`, `INVOICE_PAID`, `PAYMENT_RECORDED`, `PAYMENT_UNAPPLIED`, `EXTRA_SEATS_PURCHASED`, `EXPORT_REQUESTED`, `EXPORT_FULFILLED`, `EXPORT_RESET`, `SETUP_FEE_RECORDED`. The last three are written by Tasks 5–6.
- **No automatic charging.** Renewal is a checkout the company starts. **Ruling M6-c.**
- **No tax lines.** Q8 (VAT/eTIMS) is open, so invoice amounts are the plan prices as stated.

**Consequences.**
- A price change in `plans` reaches the next quote; an open quote priced before it is not applied if it no longer covers the re-quote.
- A stale invoice can be paid at the provider (a VOID invoice cannot be voided there), so unapplied payments need a platform-admin view (Task 6).
- Invoice descriptions are short English text; the UI should render from `kind` and `effect`.

---

## D-049 — READ_ONLY enforcement

**Date:** 2026-12-04
**Status:** Decided (M6, Task 3.)

**Context.** D-048 makes a lapsed company READ_ONLY (or CANCELLED), but nothing refused its writes. HANDOVER §6 says a read-only company may view its data but not change or export it, and the M5 hand-off asked that an offline queue never be refused as a whole or set aside as `SYNC_STUCK` for it.

**Decision.**
- **Access class per route** (`apps/api/src/billing/subscription-access.decorators.ts`, `classifyAccess`):
  - `GET`/`HEAD` is `read`, unless the route carries `@SubscriptionExport()`, which makes it `export`.
  - Any other method is `write`, unless the route carries `@AllowWhenReadOnly()`, which makes it `exempt`.
  - `@ReadOnlyCheckedPerCommand()` (sync only) makes it `exempt` at the request level.
  - The marks are read from the handler, then the controller (`getAllAndOverride`), like `@Roles`.
- **Refusal.** In effective READ_ONLY or CANCELLED (`subscriptionWritable(status)` in `packages/shared/src/subscription.ts` is false), a `write` or `export` route is refused `403 SUBSCRIPTION_READ_ONLY` with details `{ status }`. The refusal comes from `TenantSessionCheck.verify(db, auth, gate)`, before the handler and after the session checks, so a stale token is still 401 first.
  - **As implemented, the signature is `verify(db, auth, gate?)` with `gate = { access, subscriptions }`, not `verify(db, auth, access, now)`.** `TenantSessionCheck` is a static object, and the status must come from `SubscriptionService.current()`, whose compare-and-set write-through and audit need the service. It reads the clock itself, so no `now` is passed.
  - **Commit, then refuse.** A throw inside `runInTenant` would roll back `current()`'s write-through. So the interceptor and sync call `TenantSessionCheck.verifyCommitting`, which returns the refusal instead of throwing it. The transaction commits, and the refusal is thrown (or the command rejected) after it. An expired trial's first request is a write: it is refused, and READ_ONLY is recorded and audited once.
  - `read` and `exempt` routes skip the lookup and are never refused. D-048's "on every request" is therefore on every write and export request. `GET /me` and `GET /sync/reference` call `current()` themselves.
  - A company with no subscription row is treated as READ_ONLY (fail closed, like D-048's missing dates). Only hand-made fixtures lack a row.
- **Manual-transaction routes (A4, Ruling P-3).** For a `@ManualTenantTransaction` route that is `write` or `export` (the import upload), the interceptor opens one short `runInTenant` before `next.handle()`, verifies the session and the subscription, commits, and refuses there. A read-only upload is refused before multer reads its body (final M6 review, L1: `subscription-readonly.e2e-spec.ts` declares an over-5 MB multipart body, sends only 64 KB of it, and gets the 403 back; a writable company's request waits for the rest, which proves the order). The upload's own transaction passes `{ access: 'write' }` to `verify` again (defence in depth). `/sync/commands` is exempt at this step. D-039's A5 rule now reads "no transaction is open while the body streams or is parsed": the pre-check has committed by then, and `imports-upload.e2e-spec.ts` asserts that.
- **Exempt routes:**
  - auth signup, login and refresh are `@Public` (no company session); `POST /auth/logout` is `@AllowWhenReadOnly()`;
  - `PATCH /me/locale` (a personal display setting, not company data);
  - every `/billing/*` route the read-only company needs to pay or cancel (Task 4 marks them);
  - `POST /projects/:id/archive` (*implemented in the final M6 review, I2*): still MANAGEMENT only. A lapsed company over the smaller plan's project limit is told at checkout to archive projects first (`PLAN_DOWNGRADE_BLOCKED`, D-051); archiving only reduces usage and deletes nothing, so it must stay possible while read-only. Every other project write stays `write`. E2e: `billing.e2e-spec.ts` "I2" for READ_ONLY and CANCELLED, and the allowlist line;
  - `POST /sync/commands` (`@ReadOnlyCheckedPerCommand()`).
- **Export routes** (all five file routes carry `@SubscriptionExport()`):
  - `GET /reports/:id.pdf`, `GET /reports/:id.xlsx`;
  - `GET /items/:itemId/card.pdf`;
  - `GET /imports/templates/:kind.xlsx`, `GET /imports/:id/issues.xlsx`.
  - Any future route whose path ends in `.pdf`, `.xlsx` or `.csv` must carry the decorator. The route-inventory test enforces it.
- **Route-inventory test** (`apps/api/test/subscription-readonly.e2e-spec.ts`).
  - It walks Nest's `DiscoveryService` and `MetadataScanner` for every controller route, reading the path, method, `@Public`, `@Roles` and the access marks.
  - It asserts that every `.pdf`/`.xlsx`/`.csv` route is `export`.
  - It asserts that the non-GET routes that are not `write` are exactly the allowlist in the test file. The allowlist holds only `@Public` routes and the exemptions above, by path.
  - It drives a real request through each `write`/`export` route as a READ_ONLY company, and again as a CANCELLED one. Each request uses a token of a role the route admits (A4: one user per role, and the storekeeper has a home project). Path parameters are random uuids and the body is empty. It expects 403 `SUBSCRIPTION_READ_ONLY { status }`, not 404, 400 or 422.
  - The same walk as a GRACE company expects no refusal and no 401.
  - At Task 3 it found 84 routes: 4 public, 30 read, 42 write, 5 export, 3 exempt.
- **Sync.** `/sync/commands` stays reachable. `SyncService` resolves the subscription in each command's transaction, after the session check and before the ledger. In READ_ONLY or CANCELLED, each command gets `REJECTED` `SUBSCRIPTION_READ_ONLY` `{ status }` without being applied or recorded in `sync_commands`. The refusal comes before the device, role and payload checks, so it is the one answer while read-only. Resent after payment, the same commands apply. The web sync engine treats that code as **pause** (Task 7a): it keeps the command queued (not a sync issue), stops the run, and shows the read-only banner. That satisfies the M5 hand-off: no whole-request 403, and nothing set aside as `SYNC_STUCK`.
- **What the client sees.**
  - `GET /me` returns `company.subscription` as exactly `meSubscriptionSchema` (`packages/shared/src/schemas/billing.ts`, strict): `{ status, planId, interval, trialEndsAt, periodEndsAt, graceEndsAt, daysLeft, writable }`, built from `current()`, not the stored row. It is null if the company has no subscription row.
  - `writable` is false in READ_ONLY and CANCELLED.
  - The reference snapshot (`/sync/reference`) carries the same `writable` at its top level, so offline entry knows.
- **Printing (M6-j).** "No printing" is satisfied by refusing the PDF exports. The web app has no `window.print` call (checked at Task 3). Browser printing of a screen cannot be prevented; Task 7a hides `main` in `@media print` when not writable.
- **Error codes.** The codes Tasks 3–6 refuse with are added now, append-only, with en and ar text: `SUBSCRIPTION_RENEWAL_DUE`, `EXTRA_SEATS_PAYMENT_REQUIRED`, `PLAN_DOWNGRADE_BLOCKED`, `EXPORT_ALREADY_REQUESTED`, `EXPORT_ALREADY_USED`, `EXPORT_NOT_REQUESTED`, `EXPORT_TOO_LARGE`, `PAYMENT_PROVIDER_UNAVAILABLE`, `BILLING_EMAIL_REQUIRED`, `WEBHOOK_SIGNATURE_INVALID`, `INVOICE_NOT_PAYABLE`.

**Consequences.**
- A new route is `write` (or `read` for a GET) by default, so it is refused in READ_ONLY without anyone remembering to do it. Exempting one means adding a decorator and an allowlist line in the test, which is a reviewed decision.
- Every write and export request costs one more subscription read, and a write-through when a boundary has passed.
- Fixtures that create ACTIVE subscriptions must give them a future `periodEndsAt` (Ruling T2-b), or they read as READ_ONLY.
- `syncReferenceSchema` gained a required `writable`. A pre-M6 snapshot cached on a phone lacks it, and PWA builds older than M6 turn the sync refusal into a sync issue (M6-m).

---

## D-048 — The subscription state machine and the clock

**Date:** 2026-12-04
**Status:** Decided (M6, Task 2.)

**Context.** HANDOVER §6 gives a 7-day trial, a 5-day grace period after a missed renewal, then read-only. Nothing moved a subscription between those states, and signup read `Date.now()` directly, so no test could reach a trial's end.

**Decision.**
- `resolveSubscription(row, now)` in `packages/shared/src/subscription.ts` returns `{ status, endsAt, daysLeft, graceEndsAt }`:

  | Stored status | Condition at `now` | Effective status |
  |---|---|---|
  | TRIALING | `now < trialEndsAt` | TRIALING |
  | TRIALING | `now ≥ trialEndsAt` | **READ_ONLY** (a trial is not a renewal: §6 grants grace only "after a missed renewal") |
  | ACTIVE / GRACE | `now < periodEndsAt` | ACTIVE |
  | ACTIVE / GRACE | `periodEndsAt ≤ now < periodEndsAt + 5 days` | GRACE (`graceEndsAt = periodEndsAt + 5 × 24 h`) |
  | ACTIVE / GRACE / READ_ONLY | `now ≥ periodEndsAt + 5 days` | READ_ONLY |
  | READ_ONLY | always | READ_ONLY (only a payment leaves it) |
  | CANCELLED | always | CANCELLED (only a payment leaves it) |

- Boundaries are half-open: at exactly `trialEndsAt` the trial has ended, and at exactly `periodEndsAt` grace has begun.
- Durations are exact milliseconds (`TRIAL_DAYS = 7`, `GRACE_DAYS = 5`, `DAY_MS`), never company-zone days. `TRIAL_REMINDER_DAYS = 2` is for the banners. The constants moved from `enums.ts` to `subscription.ts`.
- `addInterval(date, MONTHLY | ANNUAL)` adds a calendar month or year in UTC with the day clamped (31 Jan + 1 month = 28/29 Feb; 29 Feb + 1 year = 28 Feb).
- `daysLeft` is `ceil((endsAt − now) / 24 h)`, 0 at or after the end.
- As implemented: `endsAt` is the trial end (TRIALING), period end (ACTIVE) or grace end (GRACE), and null with a null `daysLeft` for READ_ONLY and CANCELLED. `graceEndsAt` is null for TRIALING and ACTIVE, `periodEndsAt + 5 d` for GRACE and for a period that ran out, and the stored value for a stored READ_ONLY or CANCELLED row. Resolving a written row again at the same instant gives the same result, so a write-through happens once. A TRIALING row with no `trialEndsAt`, or an ACTIVE or GRACE row with no `periodEndsAt`, resolves to READ_ONLY (fail closed, never throws).
- **Write-through, compare-and-set (amendment A2).** `SubscriptionService.current()` (`apps/api/src/billing`) resolves inside the request's tenant transaction. If the effective status or `graceEndsAt` differs from the row, it runs `updateMany` where `id`, `status` and `periodEndsAt` equal what it read (a null period matches only null). One row updated: it audits `SUBSCRIPTION_STATUS_CHANGED` (before and after status and grace end, actor null, `after.source: 'clock'`). Zero rows: a concurrent change, such as a payment, won. It writes no audit, re-reads and resolves once more, and may write once more; after a second lost write it returns the re-read resolution unwritten. It takes no company lock, so two requests may both write the same value and the audit may show it twice. That is accepted.
- `AuditService.record` takes an optional `actorId` (Ruling P-2): omitted means the context user, an explicit null means a system actor.
- **Clock.** `apps/api/src/common/clock.ts` exports `@Injectable() class Clock { now(): Date }`, provided by the `@Global() ClockModule`. `test/helpers/clock.ts` exports `FakeClock`, which follows the wall clock until `set(date)` or `advance(ms)`, then stands still. `createTestApp` overrides `Clock` with it and exposes it as `ctx.clock`; `resetDb` resets it. Signup's `trialEndsAt` comes from `Clock`. `AlertsClock` is unchanged.
- `GET /me` calls `current()` first, so it reports the effective status and the row is already up to date. Task 3 calls it from the session check on every request.
- **Trial plan.** The trial runs on the plan the company has chosen (BASIC at signup), and that plan's limits apply. MANAGEMENT may switch plans freely during the trial (`POST /billing/plan`, no invoice, Task 4). A downgrade still needs usage to fit.
- **Schema (migration `20261204120000_m6_billing`).**
  - `subscriptions.exportRequestedAt`; `companies.nextInvoiceNumber` (default 1, incremented under the company lock).
  - Tenant tables `invoices`, `payments` and `payment_attempts`, columns as D-050 lists them, with composite tenant references (D-014). Each has forced RLS with `tenant_isolation`, sits in `TENANT_MODELS` and is truncated by `resetDb`. Grants for `raseed_app` are revoked first, because the owner's default privileges grant everything, then re-granted: `invoices` SELECT, INSERT, UPDATE; `payments` and `payment_attempts` SELECT, INSERT. `raseed_auth` holds nothing, checked by the migration's DO-block.
  - `payments` has nullable `provider` (VarChar 20) and `providerEventId`, unique on `(companyId, provider, providerEventId)` (Ruling P-1). `payment_attempts.providerRef` is unique per provider.
  - Platform-global `payment_events` (PK `provider, eventId`) and `platform_admins` (unique email, `sessionVersion`). Neither has a tenant column; ALL is revoked from `raseed_app` and `raseed_auth`, and both are in `GLOBAL_MODELS`. The `raseed_platform` role and its policies come in Task 5.
  - Enums `InvoiceKind`, `InvoiceStatus` and `PaymentMethod`, mirrored in `packages/shared/src/enums.ts`.
  - CHECKs: invoice amount ≥ 0 and number > 0, payment amount > 0, `nextInvoiceNumber` > 0.
  - `raseed_app` already held UPDATE on `subscriptions`; the migration grants it explicitly.

**Consequences.** Status changes happen lazily, on the first request after a boundary, not at the boundary instant. A company nobody opens stays stored as TRIALING or ACTIVE past its end, so anything that reads `subscriptions.status` directly (for example a platform report) must resolve it with `resolveSubscription` too. Tests move time with `ctx.clock` instead of editing rows. Access tokens still expire on the wall clock.

---

## D-047 — Service worker, caching and the update prompt

**Date:** 2026-12-04
**Status:** Decided (M5, Task 6.) **Amended by D-189** (M21: signed-out pages apply a waiting update automatically, after asking the other tabs).

**Context.** The app has to open offline, and a new deploy must reach phones without ever throwing away a half-typed entry.

**Decision.**
- `vite-plugin-pwa` `generateSW` precaches the app shell. `navigateFallback: 'index.html'` with `navigateFallbackDenylist: [/^\/api\//]`, so an offline navigation gets the shell but an `/api` URL is never answered with HTML.
- No runtime caching of `/api`. Reference data lives in Dexie (D-045, D-046), not the HTTP cache, so a stale cached response can never be shown as live.
- `registerType: 'prompt'` with `injectRegister: false`. The only registration is `registerSW` from `virtual:pwa-register` in `src/pwa/updateStore.ts`, called once from `main.tsx`. (`workbox-window` is a dev dependency because the virtual module imports it.)
- `UpdateBanner` (in `AppHeader`, en and ar) shows "New version available" with Reload and Dismiss once `onNeedRefresh` fires. Reload calls `updateSW(true)`. Nothing reloads automatically.
- While a movement form (`MovementEntry`, the transfer `ReceiveForm`) has unsaved input, it holds a mark in the module-level counter in `src/pwa/dirtyForm.ts`, and Reload asks for confirmation first. Entries already saved to the outbox are in IndexedDB and survive the reload.
- `apple-touch-icon.png` (180x180) is generated by `scripts/make-icons.mjs` and linked from `index.html`. The manifest is unchanged.
- Storage upgrades: Dexie versions only go up and keep unnamed tables. `src/offline/upgrade.test.ts` proves a v1 to v2 bump keeps outbox and issues rows (Review Focus 5). The shipped schema is still version 1.

**Consequences.** A user who never taps Reload keeps the old version until the browser replaces it on a later visit. `pnpm build` runs `apps/web/scripts/check-sw.mjs` after `vite build`: it reads `dist/sw.js` and fails the build (exit 1) if the `/api/` navigation denylist is missing, `index.html` is not precached, a runtime caching route is registered, or `/api` appears anywhere else. It never skips: with no `dist/sw.js` it fails too (final wave M-2).

---

## D-046 — Offline session, outbox and sync on the client

**Date:** 2026-12-04
**Status:** Decided (M5, Task 3 session part, Amendments B5 and B7; Task 4 reference cache, outbox, sync engine and indicator, Amendments B1, B3, B7 and B8). Task 5 queuing from the entry screens, Amendments B3, B4, B6 and B8. Task 7 the sync page, Amendments B3, B5, B6 and B8. Final fix wave: a stuck head command becomes a sync issue (Ruling F-1), online entry refuses a changed user (Ruling F-2), SYNC_ID_CONFLICT retry behind a confirmation (Ruling F-3).

**Context.** A storekeeper on site opens the app with no signal. The access token lives in React state only and the refresh cookie is httpOnly, so a cold start without the network has no session at all. The phone still has to say who is signed in, let them record movements and receive transfers against the cached reference data (D-045), and queue those entries for sync, without storing a secret.

**Decision.**
- **Local store.** `apps/web/src/offline/db.ts`: IndexedDB through Dexie, database `raseed`, schema version 1. Versions only ever go up, so an update keeps the outbox. Four tables:

  | Table | Key | Holds |
  |---|---|---|
  | `session` | `key` | key/value rows: `snapshot`, `deviceId`, `storagePersisted`, `logoutPending`, `referenceGeneration` (Task 4) |
  | `reference` | `key` | the `GET /sync/reference` cache (Task 4) |
  | `outbox` | `id`; indexes `userId`, `createdAt` | `{ id, type, payload, createdAt, userId, userName, deviceId }` (B7; Task 4 writes it) |
  | `issues` | `id`; indexes `userId`, `createdAt` | refused commands (Task 4 writes them, Task 7 shows them) |

- **Snapshot.** `{ user, company, deviceId, savedAt }`, built field by field from the session so the token can never ride along. It is written whenever the provider holds a session the server issued: login, signup, boot refresh, token refresh, reconnect, and a company-settings change. All local writes go through one promise chain in `offline/session.ts`, in call order, so a save started before a sign-out can never land after that sign-out's clear. A storage failure never breaks sign-in.
- **Cold start offline.** If the boot `POST /auth/refresh` fails with `NETWORK` and a snapshot exists whose `deviceId` is this device's, the app opens in **offline mode**. `useAuth().offline` is true and the session is the snapshot with an empty `accessToken`. `restoring` stays true until the snapshot read settles, so the guards never bounce through `/login`. Any other refresh failure, no snapshot, another device's snapshot, or an unfinished offline sign-out (below) leaves the user signed out.
- **Offline mode opens with no authentication (B7).** Anyone holding the unlocked phone sees the cached reference data and can queue entries under the snapshot's user. Those entries sync only after that user signs in, and the server re-checks everything (role, scope, stock, back-date limit, device).
- **Routes.** `RequireAuth offlineOk` marks the screens that work offline: `/movements/new`, `/transfers` (Task 5 fix round 1), `/transfers/:id` and `/sync` (Task 7). It is a flag on each route element, not a path pattern, so `/transfers/new` and `/movements/:id/correct` stay blocked. Every other guarded route shows **"needs connection"** (the `offline` namespace, en and ar), with a link to `/sync`, and to movement entry for the roles that may open it (STOREKEEPER, STORES_MANAGER).
- **Reconnect.** In offline mode, a window `online` event and the first `authedFetch` both refresh through the existing single-flight call. Success leaves offline mode with a real token. `NETWORK` or a server error stays offline. `UNAUTHENTICATED`, `SESSION_REPLACED` or `ACCOUNT_INACTIVE` shows the login page with its notice, and the outbox is kept.
- **Snapshot lifecycle (B7).** Sign-out, `SESSION_REPLACED`, `ACCOUNT_INACTIVE` and a refused refresh (`UNAUTHENTICATED`) clear the snapshot and the reference cache and keep the outbox. They also keep the device's own rows, `deviceId` and `storagePersisted`. That covers the `endSession` path, a refusal at boot, and a refusal on reconnect. A refresh that fails with `NETWORK` after a 401 no longer signs the user out: the session and its snapshot are kept and the call reports `NETWORK`.
  - *Choice beyond B7:* a plain `UNAUTHENTICATED` from refresh clears too. The server holds no session for this device, so a snapshot claiming one would only widen who can open offline mode.
- **Sign-out warning.** `SignOutButton` (the header) counts the signed-in user's outbox entries. If there are any, a native `<dialog>` warns that they stay on this phone, unsent, until that user signs in again, with **Cancel** and **Log out anyway**. Other users' entries are not counted.
- **Sign-out with no connection or a server error.** If the logout fails for any reason other than the server refusing the session, the refresh cookie may still be valid. A `logoutPending` row makes the next online boot call `POST /auth/logout` with the refreshed token and stay signed out, so a shared phone does not restore the previous user's session. The row is cleared only when that logout succeeds or the server refuses the session; a network or server error keeps it for the next boot. While it is set, an offline cold start does not open offline mode. A later sign-in clears the row, since it replaced that cookie.
- **Device id (B5).** `resolveDeviceId()` in `auth/deviceId.ts` is the entry point the login body awaits. The id lives in `session.deviceId`, mirrored to localStorage `raseed.deviceId`. Either copy restores the other; IndexedDB wins when they disagree. A localStorage-only id, from every install before this change, is adopted, so existing device-bound sessions keep their device. Only when both copies are gone is a new id made; old commands then come back as `SYNC_WRONG_DEVICE` sync issues, shown and never dropped. Without IndexedDB it falls back to the localStorage layer (`getDeviceId`).
- **Persistent storage (B5).** On the first sign-in (login, signup, or a successful boot refresh, which covers users signed in before this shipped) the app calls `navigator.storage.persist()`, guarded when absent, and records the boolean as `session.storagePersisted`. `readStoragePersisted()` returns true, false, or null for never asked. The sync page shows a refusal (Task 7).
- **Reference cache (Task 4).** `offline/reference.ts`. One `reference` row, `snapshot`, holds `{ userId, asOf, fetchedAt, data }`, where `data` is the whole `GET /sync/reference` answer. `asOf` (server time) is for display only. `fetchedAt` is the device-clock instant the request started (Ruling T4-a). Age is measured from it on the same clock, so a skewed phone clock does not make an old cache look fresh. A clock that went backwards since the fetch counts as stale. Each refresh clears and puts in one transaction. The write goes through the session write chain (`queueLocalWrite`) and re-reads the session snapshot inside its write transaction (final wave M-1): if it no longer names the same user, nothing is written, so a refresh that lands after a sign-out never brings the cache back. Another tab's sign-out is its own transaction over the same tables, so it either committed first (nothing written) or runs after (and clears what was written). Readers return the row only for the user it was read for. The answer is not parsed with the strict shared schema at run time, so an older app shell still accepts a newer server's snapshot.
  - **Stale after an applied sync.** The transaction that files APPLIED or DUPLICATE results also clears `fetchedAt` and bumps the `referenceGeneration` counter. The counter lives in the `session` table, which neither a refresh's `reference.clear()` nor a sign-out touches, so it only ever goes up. The cached balances no longer include those entries, and the outbox no longer counts them, so the early check warns rather than blocks until a refresh succeeds. A refresh records the generation before its request; if the generation moved while it was in flight, it writes its data with `fetchedAt: null`.
  - **When it refreshes:** whenever a session is had online (sign-in, boot refresh, leaving offline mode, the device coming back online), after a sync run that applied anything (APPLIED or DUPLICATE), and on the 5-minute tick when the cache is stale (`fetchedAt` over an hour ago by the device clock, or cleared by the stale mark). *Choice beyond the plan:* the first two fill the cache for a user who has never queued anything.
- **Outbox (Task 4).** `offline/outbox.ts`. `enqueueCommand` writes `{ id, type, payload, createdAt, userId, userName, deviceId }`; the id is a client uuid, or the id of a direct POST that failed with `NETWORK`. `createdAt` is made strictly later than every queued row's (one rw transaction), so entries recorded in the same millisecond keep their order. `listMine` returns the user's rows oldest first. `hasPending(userId)` is B3's switch: while it is true, Task 5 queues every new submit even online. A row leaves the outbox only once the server has answered for it, so `hasPending` stays true while a sync is in flight. `outboxCounts` gives the user's pending and issue counts and, per other user, `waitingFor: { userId, userName, count }`. The name is taken from that user's newest command, never from a snapshot (B7). Changes are announced in the tab and to other tabs over a `BroadcastChannel`.
- **Sync issues (B3).** A REJECTED command moves to `issues` in the same transaction that removes it from the outbox, as `{ id, command, userId, code, details?, fields?, createdAt }`. The whole original command is kept for Retry and for Edit and retry; `fields` is the server's `{ path, code }[]`. `retryIssue(id, deviceId, userId)` (the user is required, final wave M-4; another user's issue answers null) queues the same type and payload (so the original `occurredAt`) under a new id, at the end of the queue, with this device's id, and deletes the issue. `discardIssue` removes one; only the user does that.
- **Early balance check (D-046, B8).** `earlyBalanceCheck({ userId, projectId, itemId, qty })` returns `{ status: 'ok' | 'warn' | 'block', reason, requested, cached, queuedOut, queuedIn, available, asOf }`, where `available = cached − queued outbound + queued inbound` for that project and item. A ledger with no balance row is zero. `dec` arithmetic is used throughout, never floats.
  - **Direction by type:** RECEIPT, RETURN_FROM_SITE and OPENING_BALANCE are inbound. ISSUE and RETURN_TO_SUPPLIER are outbound. ADJUSTMENT follows `payload.direction`. TRANSFER_RECEIVE is inbound to the transfer's destination: its lines are found through the cached `incomingTransfers`, and a transfer the cache does not hold counts for nothing.
  - **What it returns:** over a fresh cache it is `block` (`INSUFFICIENT`). Over a stale cache it is `warn` (`STALE`): `fetchedAt` more than an hour ago by the device clock, or cleared by the stale mark after an applied sync. With no cache it is `warn` (`NO_CACHE`), never `block`. Within the figure it is `ok`.
  - *Choice beyond the plan:* only the signed-in user's queue counts. Another user's entries on the phone may never be sent.
- **Sync engine (Task 4).** `offline/sync.ts`, `createSyncEngine`. Each run reads the user's queue once and sends it oldest first, in batches of at most `SYNC_BATCH_MAX` (50) entries and about `SYNC_BATCH_BYTES` (1,000,000 UTF-8 bytes of JSON; an entry larger than that still goes alone, and the server takes 2 MB, D-044) (final wave I-1). The wire carries only `{ id, type, payload, createdAt, deviceId }`. Commands are not filtered by `deviceId`: a command from an earlier device id reaches the server and comes back as a `SYNC_WRONG_DEVICE` issue (B5). Each batch's answers are filed in one transaction over `outbox` and `issues`; answers for ids that were not sent are ignored.

  | Outcome | Action |
  |---|---|
  | APPLIED or DUPLICATE | removed |
  | REJECTED | moved to issues |
  | A sent command with no answer, or with a status this build does not know (final wave M-3) | the run stops there and backs off; later batches are not sent, so nothing overtakes it. The third run in a row that stops at the same head command sets it aside (below) |
  | A whole-request 4xx other than a 401, 408 or 429 (a 413 too large, a 422 envelope) | the same entries are sent again at half the batch size, down to one; one entry refused that way alone is set aside (below) and the run goes on |
  | Network failure, timeout, 5xx, 408, 429, or an unparseable answer | everything kept; back off 30 s, doubling to a 5 min cap, reset by a successful run |
  | Any 401 (`SESSION_REPLACED`, `ACCOUNT_INACTIVE`, an `UNAUTHENTICATED` that refresh could not cure) | the engine stops for good, everything kept, no timer. The request goes through `authedFetch`, so its `endSession` path shows the login page. The next sign-in makes a new engine |

  - **Never wedged (final wave I-1, Ruling F-1).** An entry is set aside as a sync issue with the client-side code `SYNC_STUCK` (in `errors.ts`, never sent by the server) when the server refused it at request level while sent alone, or when three runs in a row stopped at it as the head command (the server answered the request but not it). The issue keeps the whole command and `details.lastError: { code, status }` (`INTERNAL`/200 for no answer), so Retry, Edit and retry and Discard work as for any refusal; nothing is dropped. Network failures, timeouts, 5xx, 408, 429, a session refusal and another tab's run neither count towards the three nor reset them, so an outage never moves entries. The count lives in the engine's memory: a reload, or a new engine for the next sign-in, starts it again. A result status this build does not know counts as no answer, so it too is set aside on the third run; Retry sends it again after the app updates. *Cost if wrong:* an entry the server would eventually have accepted needs a manual Retry.
  - **Triggers:** `start` when online (sign-in, boot), the window `online` event, after a queued submit, "Sync now" (`syncNow`), and a 5-minute tick while online. The first three and "Sync now" run at once even during a backoff; the tick and `trigger()` respect a pending backoff. With `navigator.onLine` false nothing is tried. In offline mode the request goes through `authedFetch`'s reconnect, and a `NETWORK` there is an ordinary retry.
  - **Never another user's session (fix round 1).** `authedFetch(path, init, { expectUserId })` refuses with a client-side 401 `USER_CHANGED` before anything is sent when the user the call is for is not the session's user. That is checked against the session as held, after the 401-refresh that precedes a replay, and after an offline-mode reconnect; the refresh cookie may by then be a user signed in from another tab. The new session is still adopted. The sync request and the reference refresh both pass it. The engine treats it as a 401 and stops with everything kept; the provider then makes the new user's engine.
  - **Timeouts.** `syncCommands`, `syncReference` and `AuthProvider`'s single-flight `/auth/refresh` each run under `withTimeout(60 s)`: an abort signal on setTimeout rather than `AbortSignal.timeout`, cleared once the request settles. An abort surfaces as `NETWORK`, which is an ordinary retry for the engine. For the refresh, the existing offline handling applies, so a half-open connection cannot hold the engine on "syncing".
  - **Failures visible.** The engine keeps `lastError: { code, status }` from the last run's whole-request failure that left entries queued (`NETWORK` with status 0, a timeout, a 5xx, a 408 or 429), or from a storage failure while filing answers. Any other 4xx narrows the batch and sets a lone refused entry aside, so it leaves no error behind. Each run replaces it: it is null after any run whose requests were answered, including a run the server cut short, which leaves entries queued with no error to show. `OfflineValue` exposes it with `stopped` for the sync page (Task 7). A storage failure while filing answers is caught and backs off, with nothing removed.
  - **Disposal.** An engine is disposed when its user's session ends or another user signs in. A disposed or stopped engine sends no further batch; answers already on their way are still filed, because those entries went out with their own user's session. The provider's sender also refuses (as a 401, which stops the engine) once the session's user is no longer the engine's, since `useApi` always sends with the current token (D-044: the token's user owns every command).
  - **One runner across tabs (B1).** Each run holds `navigator.locks.request('raseed-sync', …)` and waits its turn, so the second tab runs after the first and finds what is left. Without Web Locks, a localStorage lease `raseed.syncLease` (`{ owner: tabId, until }`, 60 s, renewed every 20 s, released in `finally`) is used. A tab that finds another tab's live lease skips and looks again in 30 s, which does not count as a failure. The server's idempotency stays the safety net.
- **Provider and indicator (Task 4).** `OfflineProvider` (inside `AuthProvider` in `App`) owns one engine per signed-in user. It exposes `online` (the device is online and the app is not in offline mode), `pending`, `issues`, `waitingFor`, `syncing`, `syncNow`, `enqueue({ type, payload, id? })` (queues as the session's user and device, then syncs at once) and `hasPending`. `useOffline()` is null outside the provider, so screens rendered alone show no indicator. `SyncIndicator` sits in `AppHeader`. It is a link to `/sync` showing Online or Offline, "N waiting to sync" when the user has queued entries, and an amber "N sync issues" badge when they have issues (`offline.json` `indicator.*`, en and ar).

- **Entry screens offline (Task 5).** `MovementEntry` (create mode) and `TransferDetail` work from the cache when `useWorkOffline()` is true (offline mode, or `navigator.onLine` false inside the provider). Online, every read they make (projects, `/me`, company settings, lists, custom fields, balance, item search, returnable issues, the transfer) falls back to the cache when it fails with `NETWORK`; with no cache the original failure stands. `offline/cache.ts` holds the readers and maps the narrower cached shapes to the screens' types in one place.
  - **Online entry as the submitting user (final wave I-2, Ruling F-2).** The six movement create POSTs and transfer receive pass `expectUserId` (the session user at submit) to `authedFetch` through `createApi`'s optional `options`. A token refresh that adopts another tab's sign-in therefore refuses with `USER_CHANGED` instead of replaying the entry under the other user's token: nothing is recorded, nothing is queued (it is not `NETWORK`), and the form shows "another account signed in on this phone" (`errors.json` `USER_CHANGED`, en and ar). *Cost if wrong:* one refused submit after a cross-tab sign-in.
  - **When a submit queues.** One client uuid per entry, kept in a ref until the form is edited or the entry is saved or queued, so a resubmit after a failed enqueue reuses the id a NETWORK-failed POST may have landed under (fix round 1). Offline, or while the user's outbox holds anything (B3), the entry is queued at once and synced. Otherwise it is a direct POST carrying the uuid as `clientCommandId`; if that fails with `NETWORK`, the same uuid becomes the queued command's id (Review Focus 1). The payload is exactly the `buildEntry` body the POST sends, less `clientCommandId`. TRANSFER_RECEIVE's payload is the receive body plus `transferId`. Correct and request modes never queue.
  - **Corrections wait for the queue (Ruling T5-f).** While the user's outbox is not empty, correct mode and request mode refuse to submit and show "Sync your waiting entries first" with a **Sync now** action (`offline.json` `syncFirst.*`). A correction goes straight to the server and must not overtake the entries recorded before it.
  - **`hasPending` on a storage error** answers true, so the submit is queued; a direct POST never jumps a queue that cannot be read (fix round 1). Outside an `OfflineProvider` (screens tested alone) nothing queues and the POST carries no id.
  - **Early check (B8).** Before queuing an outbound entry, `earlyBalanceCheck`: `block` refuses with the online over-issue messages and queues nothing; `warn` queues with "balance may be out of date"; `ok` says nothing. *Choice beyond the plan:* after a direct POST failed with `NETWORK` the check never refuses (`block` becomes the warning), because that POST may already have been applied and its id must be queued. Offline, the "Available" figure shown is the early check's (cached less queued out plus queued in).
  - **Back-date warning (B6).** A queued movement whose `occurredAt` company day is on or one day after the earliest allowed day (`nearBackdateLimit` in `movementBody.ts`) is queued with "this may be refused when it syncs; a stores manager can record it". Not shown to a STORES_MANAGER. A queued transfer receipt gets the same warning against the cached limit: its TRANSFER_IN movements go through `insertMovement`, which applies the limit (fix round 1, T5-d).
  - **Item search offline.** `offline/search.ts` matches code and both names, case-insensitive, on NFKC text with Western digits, folding alef forms, ta marbuta to ha, alef maqsura, ئ and Persian ی to ya, ؤ to waw, Persian ک to kaf, dropping a standalone hamza, and stripping tatweel and diacritics; at most 50 results.
  - **Transfer receipt.** An incoming transfer the cache does not hold says so ("not saved on this phone"). Once a TRANSFER_RECEIVE for the transfer is queued, the page shows the queued notice instead of the form. Cancel is not offered offline.
  - **Transfers list (fix round 1, T5-e).** `/transfers` is `offlineOk`. Offline it lists the cached incoming transfers ("Incoming transfers", no tabs, filter or New transfer), each linking to its detail; online a NETWORK failure on the All or Incoming tab falls back to them. "Needs connection" links to it for the receiving roles (STOREKEEPER, STORES_MANAGER).
  - The queued confirmation and both warnings are `offline.json` `queued.*`, en and ar.

- **Sync page (Task 7).** `routes/SyncIssues.tsx` at `/sync` (`offlineOk`; it replaces the placeholder). Everything on it is read from this phone: the user's outbox, their issues and the reference cache for names, and it refreshes on every outbox change (this tab or another).
  - **Status.** Online or offline, and **Sync now** (disabled offline, when stopped, or with nothing queued). A stopped engine (any 401, including the client-side `USER_CHANGED`) shows "Sign in again to sync"; otherwise the engine's `lastError` shows as a network failure, a server error, or "the last sync was refused: <errors.json text>" for a transient whole-request 4xx (408, 429).
  - **Persistent storage (B5).** When `readStoragePersisted()` is false, a one-line notice says the browser may clear entries waiting on this phone under storage pressure. Never asked (null) shows nothing.
  - **Waiting to sync.** The user's queued entries, oldest first: type, item code and name, qty with unit, company day, project. Names come from the reference cache; an id the cache does not hold reads "not saved on this phone", never a uuid. A pending movement within one day of the back-date boundary carries the B6 warning (not for a STORES_MANAGER). Other users' entries are one line each, "N entries waiting for <name> to sign in", from the commands' `userName` (B7).
  - **Issues.** Each shows the entry and the reason in words: the `errors.json` text for the code, except:
    - `INSUFFICIENT_STOCK` in its two shapes (B8): the pre-check's `{ available, requested }` reads "N unit available, M unit requested"; the added-negative `{ negativeAt, addedAt }` (from `assertNoNewNegatives`, ids only) reads "recorded on <day>, this entry would leave a later movement of this item short". Any other shape falls back to the plain text.
    - `BACKDATE_NOT_ALLOWED`, `SYNC_WRONG_DEVICE`, `SYNC_ID_CONFLICT` and `SYNC_STUCK` have sync-specific guidance (`offline.json` `reasons.*`): a stores manager must record it; the entry was saved under a regenerated device id and Retry sends it again from this phone (the `errors.json` text says the same, final wave M-5); it may already be recorded, check the item card first; it was set aside after several tries, with the last error's text.
    - `VALIDATION_FAILED` lists its fields in the entry form's words (`movementFieldErrors`); `PLAN_APPROVAL_REQUIRED` lists the over-plan lines.
  - **SYNC_ID_CONFLICT (Ruling F-3).** The id is already recorded on the server, possibly for this very entry, so the card offers Discard, and Retry only behind an in-page confirmation ("This entry may already be recorded: check the item card first"; **Retry anyway**). It offers no Edit and retry, which would queue it under a new id without that warning.
  - **Retry (B3)** on every issue: `retryIssue` with this device's id and the user's id (an issue that is gone or another user's queues nothing), then sync at once.
  - **Edit and retry** on movement issues: `/movements/new?retry=<issueId>`. `MovementEntry` reads the issue from this phone (the user's own, of a type the form records) and its item through the cache reader, then mounts the form prefilled from the payload: type (locked), project, item, qty, date, price or cost, expiry, tags, custom fields, return reason, note and source, direction and adjustment reason. The project may be changed. The day shown is the payload's company day, and an unchanged day sends the original `occurredAt` verbatim (`originalOccurredAt`, as corrections do). A submit always queues, through the early balance check, under a new id: `enqueueReplacingIssue` writes the command and deletes the issue in one transaction, and throws `IssueGoneError` (nothing queued) when the issue is already gone, so Retry in one tab and Edit and retry in another cannot double it. Then it returns to `/sync` with "Queued again". An issue that cannot be loaded says so, with a link back; the form is never shown blank.
    - *Fix round 1:* the issue is loaded once per issue and user (the cache reader is held in a ref, and a loaded issue is never reloaded or cleared), so an online/offline flip never remounts the form and loses the user's edits. A different issue or user in the URL clears the loaded one first, and the form is shown only for the issue the URL names and never while its load failed, so a failed load can never let a submit replace the previous issue (round 2). A prefilled return source the picker's list no longer holds is shown as "Original issue (not in the current list)", so the user sees what will be sent and can clear it.
  - *Choice:* a `TRANSFER_RECEIVE` issue gets Retry and Discard only, no Edit and retry. Its refusals (transfer no longer dispatched, cancelled, already received) are not fixed by editing quantities, and the receive form would need a replace-on-submit mode of its own.
  - **Request approval** on `PLAN_APPROVAL_REQUIRED` issues of type ISSUE: a reason (the shared reason rule) and `createEditRequest({ kind: 'ISSUE', reason, proposed: payload })`, as the online over-plan flow. Disabled offline with "needs a connection"; the issue is removed only once the request is filed.
    - *Ruling T7-e:* it does not wait for the queue (no "sync first", unlike corrections under T5-f). It files a request about the refused entry itself, which a manager approves later; nothing is posted ahead of the queued entries.
  - **Copy details (B6)** on `BACKDATE_NOT_ALLOWED`: a plain-text summary (type, item code and name, qty, day, project, then the type's own fields: adjustment direction, unit price or cost, expiry, issue tags; the entry's own reason if any, which the card shows too; and the refusal) through `navigator.clipboard.writeText`; with no clipboard, or a refused write, the text is shown in a read-only box to copy by hand.
  - **Discard** asks first in a native `<dialog>` (the sign-out warning's pattern), never `window.confirm`; Cancel keeps the issue. `discardIssue(id, userId)` (the user is required) removes only that user's issue; the page empties its lists when the user changes and drops a load that finishes for a previous user.
  - While a Retry or an approval request is in flight on a card, a second tap does nothing and Discard and Edit and retry are disabled (fix round 1).
  - Arabic renders RTL; quantities and days are Western digits; names and figures sit in `<bdi>`.

**Consequences.**
- **Browser eviction is a known gap.** If persistence is refused, the browser may clear IndexedDB, outbox included, under storage pressure. The sync page will say so; nothing can prevent it.
- The snapshot holds names, role, ids and company settings in IndexedDB, readable by anyone with the unlocked phone. It holds no token, so it cannot call the API.
- Tests use `fake-indexeddb/auto` (imported in `src/test/setup.ts`), which empties every table before each test. The engine tests fake only `setTimeout`, `setInterval`, their clears and `Date`; fake-indexeddb settles on `setImmediate`, which stays real.
- The early check is advice. Two phones each queuing against the same cached figure can both pass it; the server refuses the second with `INSUFFICIENT_STOCK`, which becomes a sync issue.
- A sync batch the server cuts short holds back every later entry until the next try. That is deliberate (B3): a later issue may depend on an earlier receipt. After three such runs at the same entry it is set aside (Ruling F-1), and the entries behind it are judged on their own, as after any refusal.

---

## D-045 — The offline reference snapshot

**Date:** 2026-12-04
**Status:** Decided (M5, Task 2, Amendments B4 and B8; balances per Ruling T2-a.)

**Context.** An offline phone needs, before it loses signal, everything the movement entry screens and transfer receipt read: projects and their lists, items, custom fields, the company's day settings, stock on hand for the early balance check (D-046), the issues a return can name, and the transfers waiting to be received. It must get only what its user could already read online, in one consistent read, fast enough to refresh often.

**Decision.**
- **`GET /sync/reference`**, open to every authenticated role, in the interceptor's ordinary request transaction (no raised timeout: the perf test needs none). Answers `syncReferenceSchema` (`@raseed/shared`, strict throughout):

  | Field | Contents |
  |---|---|
  | `asOf` | server instant at the start of the read |
  | `company` | `name, timezone, backdateLimitDays, hiddenIssueFields` |
  | `projects` | reachable ACTIVE projects: `id, name, status, storekeeperCanEnterPrices, requireApprovalOverPlan`, by name |
  | `projectLists` | keyed by project id: `{ BLOCK, FLOOR, ELEMENT }`, each exactly as `GET /projects/:id/lists` answers |
  | `items` | every ACTIVE item: `id, code, nameEn, nameAr, unit, tracksExpiry`, by code (`customFields` until D-210) |
  | `customFields` | active ITEM then MOVEMENT definitions (`CustomFieldsService.listActive`) |
  | `balances` | `{ projectId, itemId, qty }` per `item_balances` row of an ACTIVE item in a reachable project; a missing ledger holds qty 0 |
  | `returnableIssues` | B4, below |
  | `incomingTransfers` | DISPATCHED transfers into a reachable project, each as `GET /transfers/:id` answers (`TransfersService.toView`, so `canReceive`/`canCancel` are the online rule) |

- **One scope list.** The reachable projects are `ProjectAccessService.scopeFilter()` (the one scoping rule: the home project for STOREKEEPER and ACCOUNTANT, every project for company-wide roles) narrowed to ACTIVE. Lists, balances, returnable issues and transfers all take that list, so an archived project's ledgers never reach the cache, and a scoped user whose home project is archived gets no projects.
- **Balances (B8, Ruling T2-a): the replay's stored figure.** `ValuationService.ledgerQuantities(projectIds)` is ONE read of `item_balances` (the company, `projectId = ANY(scope ids)`); the snapshot keeps the rows of ACTIVE items, filtered against the items it read in the same transaction, so an inactive item's ledger is left out as the item is. The filter is in the service, not a SQL join to `items`: under a fresh company's statistics the planner ran that join as a probe of the company's items per balance row, 1.4 s for 10,000 ledgers (measured, EXPLAIN ANALYZE); the single-table read cannot plan that way. It is the `qty` `availableQty` and `GET /stock/balance` read, so the three agree by construction; an e2e test compares it with `GET /stock/balance` for a plain ledger, one with a voided issue, one with a corrected receipt, and one with an OUT adjustment and a transfer out.
  Every path that adds or voids a movement recomputes its ledger in the same transaction, and every recompute upserts the ledger's `item_balances` row (`recomputeOne`): the six movement endpoints (OPENING_BALANCE included) through `create` (`recompute` or `assertNoNewNegatives`), price entry, void and correct (`assertNoNewNegatives`), transfer dispatch and cancel (`assertNoNewNegatives`) and receive (`recompute`, TRANSFER_IN), and import commits (`writeImportedLedgers`: `recompute` or `assertNoNewNegatives` per touched ledger). So a ledger with any movement has a row; **a ledger with no row has never moved and holds qty 0**, and the client reads a missing ledger as 0.
- **Returnable issues (B4)**: `MovementsService.returnableIssuesIn(projectIds, since, perProject)`, two single-table reads (the live issues in scope since `since`, in the online order; the live returns' sums grouped by `sourceMovementId`) joined in the service, with `returnableIssues`'s predicate and order (a live ISSUE whose qty less its live RETURN_FROM_SITE rows is above zero; `occurredAt`, `createdAt`, `id` descending) and fields plus `projectId, itemId`, over the last 90 days (`SYNC_RETURNABLE_DAYS`), at most 500 per project (`SYNC_RETURNABLE_PER_PROJECT`). E2e tests check it equals the online list for one ledger within the 90 days, and that 501 open issues in a project give the newest 500. Only STOREKEEPER and STORES_MANAGER get rows, the roles `GET /movements/returnable-issues` admits (one shared constant, `RETURNABLE_ISSUE_READERS`, used by both); MANAGEMENT and ACCOUNTANT get `[]`, as the snapshot holds only what the reader can already read.
- **No correlated subplans (CI, fresh statistics).** The first returnable-issues query summed each issue's returns in a LATERAL subquery, rescanned once per issue. Wherever the planner's estimate passes `jit_above_cost` (CI's freshly migrated database did, every run), Postgres JIT-compiles the query and each rescan pays for it: 2.8 s per snapshot in CI, 1.6-1.9 s locally with `jit_above_cost = 0`, against 10 ms without JIT. The two reads have no rescans and no join for the planner to choose badly; with JIT forced the snapshot takes about 125 ms. The perf e2e times the snapshot a second time with JIT forced, logs a per-part breakdown on every run, and on an over-budget run prints the raw queries' `EXPLAIN (ANALYZE, BUFFERS)` and the tables' statistics.
- `ProjectListsService.listsOf` and `TransfersService.inTransitTo` are the batch forms of `list` and `detail`; `list` now goes through `listsOf`, so the two cannot drift.

**Consequences.**
- Measured: 2,000 items x 5 projects (10,000 ledgers, 2,000 returnable issues) answers in about 80–120 ms, about 1.9 MiB of JSON, against the 1,000 ms budget (logged by the e2e; `SKIP_PERF=1` skips it).
- The online per-ledger picker is capped at 50; the snapshot's per-project cap is 500 over 90 days, so offline the picker may list an issue the online picker would not reach on a ledger with more than 50 open issues, and lists none older than 90 days. A return with no source takes D-019's fallback cost, as online.
- Balances are the replay's stored `item_balances` figure, never a second computation, so the cache cannot disagree with the online stock balance by rule; it can only be older (`asOf`).

---

## D-044 — The sync endpoint and per-command idempotency

**Date:** 2026-12-04
**Status:** Decided (M5, Task 1a: the `sync_commands` table, `POST /sync/commands`, Amendments B1 and B2. Task 1b: `clientCommandId` on the online endpoints on the same ledger, Rulings T1b-a and T1b-b. Final fix wave: the 2 MB body limit, `REQUEST_TOO_LARGE`, forward-compatible result statuses.)

**Context.** An offline phone queues movements and transfer receipts and sends them later, perhaps more than once: the network can drop after the server applied a POST and before the answer arrived (Review Focus 1). The server must apply each command exactly once, judge it by the same rules as the online entry, and say per command what happened. A refusal of one command must not hold back the others.

**Decision.**
- **Table `sync_commands`**: `companyId`, `id` (the client's command uuid, `VARCHAR(64)`), `userId`, `deviceId`, `type`, `resultId` (the movement, or the transfer for TRANSFER_RECEIVE; no foreign key, since it names either table), `appliedAt`.
  - Primary key `(companyId, id)`, so two companies' equal uuids are two commands. Composite foreign key to users (D-014).
  - CHECKs: `type` is one of the seven types; `id` and `deviceId` are not blank.
  - RLS enabled and forced with `tenant_isolation`. Grants: `SELECT, INSERT` only (REVOKE first). raseed_auth holds nothing (DO-block).
  - A row is written only when the command's effect is written, in the same transaction, so "recorded" means "applied".
- **B2: `movements.clientCommandId`** loses its global unique index and gets a plain index on `(companyId, clientCommandId)`. A multi-line TRANSFER_RECEIVE writes several TRANSFER_IN rows with one id. `MovementsService` sets it on every row a command writes (`movementRow` reads `clientCommandId` from the tenant context), so a movement traces to its command. `sync_commands` is the only idempotency authority.
- **`audit_logs.requestId`** widens from 64 to 128 characters: a synced command's audit rows carry `<request id>:<command id>` (73 characters).
- **The ledger (B1): `SyncCommandLedger.once(command, apply)`**, in `SyncLedgerModule`, which depends on nothing but Prisma, so the movement and transfer modules can import it in Task 1b while `SyncModule` imports them. In the caller's transaction:
  1. `pg_advisory_xact_lock(4044, hashtext(companyId:commandId))`, the two-int form (the import commit uses 4043). Taken before any ledger lock, the order every caller shares.
  2. A recorded id returns `{ duplicate: true, resultId }`, the original result, and nothing runs, but only when the recorded row's `type` and `userId` equal the incoming command's. Otherwise it is 409 `SYNC_ID_CONFLICT` (REJECTED in a sync) and the recorded `resultId` is never handed back: an id reused for another type, or by another user of the company, must not disclose or replay someone else's result (Ruling T1b-a). The device is not compared, so a regenerated device id still answers DUPLICATE (B5).
  3. Otherwise `apply` runs with `clientCommandId` set in the tenant context and returns the result id.
  4. The `sync_commands` row is inserted.
  The session's device id is required before the lock is taken, so a context without one fails before `apply` writes anything.
  Two concurrent requests with one id: the second waits on the lock, then reads the first's row, so one is APPLIED and one DUPLICATE, never a primary-key error (an e2e test sends two in parallel; with the lock removed it fails). A hash collision only serialises two ids. `translate()` in `MovementsService` still maps no P2002: the lock makes it unreachable.
- **`POST /sync/commands`**: body `{ commands: SyncCommand[] }`, `SyncCommand = { id: uuid, type, payload, createdAt, deviceId }`. Answers 200 `{ results: [{ id, status: APPLIED | DUPLICATE | REJECTED, resultId?, code?, details?, fields? }] }`, one per command processed, in order.
  - **Body size (final wave I-1).** This route alone parses JSON bodies up to 2 MB (`SYNC_COMMANDS_BODY_LIMIT`, a route-scoped body-parser mounted in `configureApp`, which `main.ts` and the e2e app both call, so the suite exercises it); every other route keeps Nest's 100 KB default. A body past its route's limit is 413 `REQUEST_TOO_LARGE` from `AllExceptionsFilter` (it was 500 `INTERNAL`, which the client read as an outage and retried unchanged forever). The client keeps a batch under about 1 MB and halves it on a 413 (D-046).
  - More than 50 commands: 422 `SYNC_BATCH_TOO_LARGE` (`details { count, max }`), counted before the parse, nothing applied. A malformed envelope (an id that is not a uuid, no commands) is 422 `VALIDATION_FAILED`.
  - `type` is a plain string in the envelope, at most 32 characters (the `sync_commands.type` column); keep future command type names short. A type the server does not know is `REJECTED` `SYNC_UNKNOWN_TYPE` for that command alone, so one such command never blocks the queue behind it.
  - `createdAt` is the device's clock and decides nothing.
  - The route has no `@Roles`: every authenticated role reaches it, and each command is held to its own online route's roles, read from that route's `@Roles` metadata (`MovementsController`, `TransfersController.receive`), so the two cannot drift. A refusal is `FORBIDDEN` for that command: OPENING_BALANCE and ADJUSTMENT are the stores manager's; MANAGEMENT or ACCOUNTANT get `FORBIDDEN` per command rather than a 403 that would leave the queue stuck.
- **Processing.** `@ManualTenantTransaction()`: the interceptor opens no transaction.
  - The session is verified once in its own short transaction before the loop: `SESSION_REPLACED`, `ACCOUNT_INACTIVE` or a stale claim refuses the whole request with its 401 before any command runs (Review Focus 2).
  - Each command, in order, gets its own `runInTenant` (15 s) with `requestId = <request id>:<command id>`, which `AuditService` writes on its audit rows. Inside it:
    1. `TenantSessionCheck.verify` again. A failure here also refuses the whole request (401); commands already applied stay applied and answer DUPLICATE on the retry.
    2. The ledger's lock and duplicate check.
    3. `deviceId` must equal the session's device, else `REJECTED` `SYNC_WRONG_DEVICE`. After the duplicate check, so a command already applied answers DUPLICATE even after the client's device id was regenerated (B5).
    4. The role check, then the payload parsed with the online schema (`createReceiptSchema` and the rest; TRANSFER_RECEIVE uses `syncTransferReceivePayloadSchema`, the intersection of `{ transferId }` and `receiveTransferSchema`, so both halves report their field errors together).
    5. The online service method (`MovementsService.createReceipt` and the rest, `TransfersService.receive`), then the `sync_commands` row.
  - A `DomainException` below 500 (not 401) becomes `REJECTED` with its `code` and `details`; a `details.fields` list moves to `fields` (a non-array `fields` stays in `details`). The payload parse's failure becomes `REJECTED` `VALIDATION_FAILED` with `fields` (path and zod code only, as `AllExceptionsFilter` renders them). The command's transaction rolls back and the next command runs.
  - A payload's own `clientCommandId` (the online schemas now carry one) is dropped: the command's `id` is what the ledger records and stamps.
  - Anything else (a 5xx, a database or timeout error, a `ZodError` thrown inside a service rather than by the payload parse) is logged and stops the batch: the response carries the results so far, and the commands from the failed one on get none, so the client keeps them queued.
- **Clocks.** `occurredAt` is the instant fixed at entry. An `occurredAt` still in the future at sync (more than the schemas' 5-minute skew) is `REJECTED` with a field error on `occurredAt` (Review Focus 4). The back-date limit is judged against server time at sync: a storekeeper's entry past the limit is `BACKDATE_NOT_ALLOWED`. The 24-hour edit window starts at sync (`createdAt` is server time).
- **Online endpoints (Task 1b, B1).** The six movement routes (`POST /movements/opening-balance`, `receipt`, `issue`, `return-from-site`, `return-to-supplier`, `adjustment`) and `POST /transfers/:id/receive` accept an optional `clientCommandId` (uuid; the shared validator `clientCommandId` in `movementBase` and `receiveTransferSchema`).
  - The route, not the service, hands it to `SyncCommandLedger.online(id, type, create, reread)`, which goes through `once` in the request's transaction. So the advisory lock is taken before the service's ledger or transfer row lock, and services never read the id from the body (only `movementRow`, from the tenant context).
  - The command type is the route's (`RECEIPT`, …, `TRANSFER_RECEIVE`), so an online receipt and a synced RECEIPT with one id are one command: whichever comes second answers DUPLICATE (sync) or the original (online).
  - A first call answers 201 with the movement or transfer, as before. A replay of a recorded id answers 200 with the ORIGINAL result, re-read by `resultId` (`MovementsService.read`, `TransfersService.detail`), the same shape as the first answer; nothing is written, no audit row. Two concurrent requests with one id give one 201 and one 200 with equal bodies and one movement.
  - The replay re-reads CURRENT state, not a stored copy of the first answer: a movement voided since then comes back voided, and a transfer shows its present status and lines. A transfer replay goes through `TransfersService.detail`, so it still applies the reach check: a user who no longer reaches either side gets `FORBIDDEN`, not the transfer.
  - **Ruling T1b-b.** A TRANSFER_RECEIVE id names its transfer. A recorded id replayed for another transfer is refused, whichever path it arrives on: online, 409 `SYNC_ID_CONFLICT` (checked in the ledger before any re-read; the body carries no transfer id); in a sync, REJECTED `SYNC_ID_CONFLICT` when `payload.transferId` differs from the recorded `resultId`, not that other receipt's DUPLICATE. The other transfer is untouched (still DISPATCHED). `once` takes an optional `resultId` the command names up front; only TRANSFER_RECEIVE names one, read from the raw payload because the parse runs after the duplicate check. A TRANSFER_RECEIVE whose payload is not an object, or whose `transferId` is missing or not a string, names a sentinel no uuid equals, so a recorded id never answers DUPLICATE for it: REJECTED `SYNC_ID_CONFLICT`. The comparison ignores case, since the route and the payload accept an upper-case uuid and the stored one is lowercase; a legitimate replay never gets a false conflict.
  - Without `clientCommandId` nothing changes: no lock, no `sync_commands` row, `movements.clientCommandId` NULL.
- **Error codes** (append-only): `SYNC_WRONG_DEVICE`, `SYNC_BATCH_TOO_LARGE`, `SYNC_UNKNOWN_TYPE`, `SYNC_ID_CONFLICT` (Task 1b), `REQUEST_TOO_LARGE` and the client-side `SYNC_STUCK` (final wave), with en and ar.
- **Forward compatibility (final wave M-3).** `syncResultSchema`, what a client parses, takes any string `status`, so a client older than the server leaves a command with an unknown status queued rather than refusing the whole response. `SyncResult`, what the server sends, stays the closed union.

**Consequences.**
- A REJECTED command writes nothing, so sending it again judges it again: an issue refused for stock can pass once a receipt has synced.
- Commands are independent: a refused receipt does not stop a later issue, which may itself be refused with `INSUFFICIENT_STOCK`.
- Each command holds one pooled connection for its own transaction only; a batch of 50 holds one at a time.
- Review Focus 1 end to end: an online POST with `clientCommandId`, then the same id synced, answers DUPLICATE with the online movement's id, and the stock moves once (Task 1b e2e, movements and transfer receive).

---

## D-043 — Committing a ledger import, and the order within a day

**Date:** 2026-12-03
**Status:** Decided (M4b, Task 4a: MOVEMENTS; Task 4b: OPENING_BALANCES on the same path, `ALREADY_IMPORTED`, the measured budget)

**Context.** An imported row has a business day, not an instant, and many rows share a day. `compareMovements` orders a ledger by `occurredAt`, then `createdAt`, then a random uuid, and rows written in one transaction can share `createdAt`, so without an offset the file's order within a day would be lost and replay would value the day in an arbitrary order. The import also writes hundreds of rows, which the one-row-per-request `MovementsService.create` was not built for, yet the rows it writes must be the rows `create` would write.

**Decision.**
- **`occurredAt`** = the start of the row's company day (`zonedDayBounds(day, tz).start`, D-024) plus N milliseconds, N the row's 1-based position among the file's data rows (at most 5,000 ms). So within a day the file's order is the ledger's order. Existing movements on the same day keep their real times; imported rows sit in the day's first five seconds, before them (an e2e test pins it on the item card). The import guide states this (Task 6).
- **Write path**, inside the commit's request transaction (D-039, 120 s):
  1. Lock the job row (`FOR UPDATE`). Then, after the project checks, lock every ledger the file names in ONE `ValuationService.lockLedgers` call, which sorts by item: the order every writer shares.
  2. Re-run the pipeline under those locks: items, their `active` flags, project lists, custom definitions and the stored ledgers are read again.
  3. Write with `createMany` in chunks of 500 through `MovementsService.insertImportedMovements(rows)`. It maps each row with the pure `entryFor` and builds it with `movementRow`, the builder `insertMovement` itself now uses. Its contract, documented on it: the caller holds the locks and validated the rows; it takes no lock, checks nothing, recomputes nothing and writes no audit row. Each row's id is fixed at validation, so the ids the preview replayed are the ids written.
  4. Recompute each touched ledger once: plain `recompute` with `acceptNegative`, else `assertNoNewNegatives` with the written ids (A3's backstop, D-042).
  5. Save the job (COMMITTED, summary) and the one `IMPORT_COMMITTED` audit row.
- **The same data twice: `ALREADY_IMPORTED`** (A6, Ruling T3-a; Task 4b). A job of kind MOVEMENTS, OPENING_BALANCES or ASSETS whose `rowsSha256` equals that of a COMMITTED job of the same kind and the same project (no project for ASSETS) gets an ERROR `ALREADY_IMPORTED` on row 0 with `detail { jobId, fileName, committedAt }`, the earlier job (the preview and the issue report name its file and company day, else its id).
  - Compared on `rowsSha256`, not `fileSha256` (Review Focus 2's first wording): the same rows re-saved by Excel, with other bytes, are the same import. A different project is a different import. Since Rulings F-8 and F-8b `rowsSha256` is hashed from the loaded sheet's built-in columns, keyed by template column, not from the mapped rows (D-039): a custom field created between two uploads, a different header shape, or the file's own issue report does not make the same data a different import, and files differing only in custom or unknown cells are the same import.
  - The scope. MOVEMENTS would double the history, since every row of a second job is new. ASSETS names are not unique, so its re-validation finds nothing either. OPENING_BALANCES would be caught row by row by its own `ALREADY_EXISTS`, but the job-level code says what happened. ITEMS and PLAN_LINES are left out: their re-validation under the lock already turns a second job INVALID with `ALREADY_EXISTS`.
  - At upload the check is a courtesy: the job is saved INVALID, so it cannot be committed. At commit it is the guarantee. It runs after the job lock and the project checks, and before the ledger locks. Two commits of equal jobs each hold only their own job row, so they are serialised on a transaction-scoped advisory lock: `pg_advisory_xact_lock(4043, hashtext(company:kind:project:rowsSha256))`, the two-int form, which never meets a one-bigint key. Nothing else in the API takes advisory locks. The query for an earlier COMMITTED job runs after that lock, so under READ COMMITTED the second commit sees the first. Its job then turns INVALID with `ALREADY_IMPORTED` (200), nothing else is written, and its other issues are not re-run. A hash collision between different keys only serialises two unrelated commits. Row locks on the matching jobs were not used: each commit already holds its own job, so two commits locking each other's would deadlock.
  - Lock order of every commit: job row, then the duplicate advisory lock (guarded kinds), then the ledgers (ledger kinds).
  - A fully voided import cannot be re-imported with identical data either: the earlier job stays COMMITTED (Ruling T4b-b). A corrected file differs, and changing any row gets round it.
  - A consequence for ASSETS: a file identical to one already committed can never be imported again, even for a genuine second identical purchase; that needs a changed row (another serial number, a note) or `POST /assets`.
- **Lock hook (the choice this task made).** `ImportPipeline` gains an optional `lockLedgers(rows, ctx): Promise<ReadonlySet<string>>`. `ImportsService.commit` calls it after the job lock and the project checks and before `validate`, and passes the locked item ids to `validate` as `ctx.lockedItemIds`. The MOVEMENTS pipeline resolves the file's item codes (one read), then makes its one `lockLedgers` call. Chosen over locking inside `validate` because the service then states the order (job, project, ledgers, re-validate) in one place for every kind, and the upload, which never calls the hook, can never take a ledger lock by accident. Codes are resolved before the lock, so an item created between that read and `validate` would not be locked: `validate` throws (500, rollback, the job stays VALIDATED) rather than plan a row on an unlocked ledger.
- **Parity (A4).** `insertImportedMovements` writes rows equal, column for column, to what `create` writes: `direction`, `pricePending`, the per-type columns, `customFields`, `createdById`, and `editWindowFrom` left NULL. An e2e test compares whole stored rows, minus id, `createdAt` and `occurredAt`, of an imported RECEIPT and ISSUE against the same two posted over HTTP. The service-level checks of `create` are treated so:

  | Check | Treatment |
  |---|---|
  | Scope and project writable | Mirrored at upload, re-checked at commit (archived since the upload: `PROJECT_ARCHIVED`, row 0, D-041) |
  | Inactive item on an inbound row | Mirrored as `ITEM_INACTIVE`, read under the ledger lock at commit |
  | Back-date limit | Waived: every import is STORES_MANAGER's |
  | Available compare | Replaced by A3's warning (D-042) |
  | `assertReturnable` | Not applicable: an imported return names no source issue |
  | Over-plan approval | Waived: STORES_MANAGER, D-026 |
  | Tag normalisation | Mirrored (`matchTag`, the rule `normaliseIssueTags` calls) |
  | Custom fields | Mirrored (`validateCustomFields`, create mode, RECEIPT and ISSUE) |

**Consequences.**
- The import writes no `MOVEMENT_CREATED` audit rows; the job's stored rows and its `IMPORT_COMMITTED` row are the record (D-039).
- Imported rows open the 24-hour edit window from their `createdAt`, as any new movement does (`editWindowFrom` NULL).
- **Who sets `createdAt`.** `Movement.createdAt` is `@default(now())`, and Prisma fills it itself: the INSERT carries the value, taken by the query engine on the API server's clock when the statement runs (checked by logging a `createMany`; the column's `DEFAULT CURRENT_TIMESTAMP` is never reached by Prisma writes). Every row of one `createMany` chunk shares it, and each chunk gets its own.
- **The exact-millisecond tie.** The preview orders a file row after any stored row with the same `occurredAt` (a stored row at exactly day start + N ms, rare: HTTP movements carry real times). The real order is decided by `createdAt`, written at the commit's statement, which is later than any stored row's unless servers' clocks disagree. Without `acceptNegative`, the backstop judges the real order, so a disagreement can only refuse the commit. With `acceptNegative`, the user acknowledged the preview's positions and a disagreement in that tie case could differ from them; this is a recorded edge, not handled.
- `lockLedgers` reads each locked ledger's balance as well, one query per ledger, which the import does not need. The read lives in `ValuationService.lockLedgers`, which keeps `takeLock` private on purpose (no lock without its balance read). Task 4b measured it at pilot scale (below): the 300 balance reads cost about 0.2 s of a 5 s commit, so it is left in place.
- **Budget, measured** (`apps/api/test/imports-perf.e2e-spec.ts`, on by default, `SKIP_PERF=1` skips it). The fixture: 300 items; 10 of them with a receipt and 20 received transfers out of the import's project, so the recompute revalues the transfers and runs `propagate`; a 2,100-row MOVEMENTS file over 60 days (a receipt and six issues per item, mixed date and number cells) whose receipts are dated before the transfers, at another price. Measured locally (Windows, Docker Postgres), Task 4b:

  | Step | Budget | Measured |
  |---|---|---|
  | MOVEMENTS upload (parse, validate, preview of 300 ledgers) | 15,000 ms | 765 ms and 789 ms (two runs) |
  | MOVEMENTS commit (2,100 rows, 300 recomputes, propagate) | 60,000 ms | 5,014 ms and 4,898 ms |
  | of which `lockLedgers` (300 item locks and 300 balance reads) | none | 375 ms, of which the 300 balance reads 185 ms and 177 ms |
  | ITEMS commit, 647 rows, 8 new categories | 20,000 ms | 200 ms and 204 ms |

  The spec asserts the budgets, 2,100 movements and one `IMPORT_COMMITTED` row, and logs the times. A failing budget is reported, not raised.
- Items, categories, assets and plan lines use `createMany` the same way (D-041).

---

## D-042 — Imported negative history is a warning, acknowledged at commit

**Date:** 2026-12-03
**Status:** Decided (M4b, Task 4a). Amends HANDOVER section 10's wording; applies D-016 and D-037.

**Context.** In the pilot's consolidated log, 7 of 314 (project, item) ledgers go below zero, across 20 rows. HANDOVER section 14 wants such history imported and reported, not silently fixed, and section 10's preview listed "negative balance" among the row errors, which would make that history unimportable.

**Decision.**
- For each ledger a MOVEMENTS or OPENING_BALANCES file touches, the stored rows are replayed with the engine's pure `replay` twice: alone (before) and with the file's rows (after). This is `addedNegatives` in `apps/api/src/imports/pipeline/ledger-preview.ts`. The stored rows include voided rows and VOID rows, which the engine's void rule needs. File rows carry their D-043 `occurredAt`, the id the commit will write, and a `createdAt` later than any stored row's.
- Every ADDED negative position, as D-016 defines a position (a movement id in the after-verdict's `negativeAt` that is not in the before-verdict's), is a `NEGATIVE_BALANCE` WARNING with `detail { balance, itemCode, day }`:
  - on a file row, reported on that row (column `qty`); this includes an inbound file row that lands while the ledger is still below zero, since its id is new;
  - on a stored row a back-dated file row pushed below zero, reported on row 0 with `detail.movementId` and that row's company day;
  - a position negative before the import is not reported again.
- The warning leaves the job VALIDATED. At commit, after a re-validation with no error:
  - **The positions changed since the job was saved** (Ruling T4a-e): the fresh `NEGATIVE_BALANCE` warnings are compared with the stored ones, keyed by row, column, `detail.movementId` and `detail.balance`. If they differ (a new position, a deeper one, one gone), the refreshed issues are saved, the job stays VALIDATED, nothing else is written, and the job is returned with 200, even with `acceptNegative`. `acceptNegative` therefore only ever covers positions the user was shown; the web says the data changed since the upload.
  - **The acknowledgement names its set** (Ruling T6-c, Task 6). The job DTO (upload, `GET /imports/:id`, commit) carries `negativeKey`: the sha256 (hex) of `negativeSetKey` over its stored `NEGATIVE_BALANCE` issues, null when there are none (list items leave it out). The commit body is `{ acceptNegative?, negativeKey? }`; with `acceptNegative: true`, `negativeKey` is required (422 `VALIDATION_FAILED` without it) and must equal the key of the freshly re-validated set. If it differs, the refreshed issues are saved if they changed, nothing else is written, and the job is returned VALIDATED with 200, the same path as a changed set. The web sends the key of the job it displayed. This closes the stale acknowledgement across sessions: tab B's commit refreshes the stored set, so the changed-set rule alone would let tab A, still showing the old positions, acknowledge the new ones unseen.
  - **The same positions, not acknowledged:** refused with 422 `IMPORT_NEGATIVE_NOT_ACCEPTED` `{ id, negatives: ImportIssue[] }`; nothing is written or saved, and the job stays VALIDATED to be confirmed.
  - **The same positions, acknowledged with their key** (or none): the commit writes. With no fresh negative set (Ruling T6-d), `acceptNegative` and its key are ignored: the key is not checked, and the write runs as if `acceptNegative` were false, so A3's backstop still judges it. The changed-set rule runs first, so a job whose shown set is now gone is still refreshed rather than committed.
- **Backstop.** After the write, without `acceptNegative`, the commit recomputes through `assertNoNewNegatives` with the written ids, which re-derives the added positions from the recomputed ledgers as a row-by-row write is judged. If any exists, the preview missed it: the commit throws 422 `IMPORT_NEGATIVE_NOT_ACCEPTED` with `{ id, projectId, itemId, negativeAt, addedAt, backstop: true }` (the job id and the engine's details), and everything rolls back. Preview and backstop diff positions by id the same way, so on the same rows they agree.
- Committed negative ledgers then behave as D-016 and D-037 say: flagged on the item card (`negative: true`); a later outbound is refused only for positions it adds; a correction is judged at its own position.

**Spec change.** HANDOVER section 10's preview list keeps "negative balance", now as a warning the user acknowledges at confirm.

**Consequences.**
- A history that goes below zero imports as it is, flagged, after one explicit acknowledgement; the user sees every row where it happens before confirming.
- An issue in the file after the stock is back above zero is not warned, and a later HTTP issue against the repaired balance is accepted (D-016).
- A receipt in the file that lands inside an already-negative stretch is warned, although D-016 exempts an inbound HTTP movement from the check. By-id diffing is what the backstop computes, and the preview must agree with it; the receipt is a row where the balance reads below zero, which is what the user is asked to acknowledge.

---

## D-041 — What each import template does

**Date:** 2026-12-03
**Status:** Decided (M4b, Task 3: ITEMS, ASSETS and PLAN_LINES as built; Task 4a: MOVEMENTS; Task 4b: OPENING_BALANCES and `ALREADY_IMPORTED`)

**Context.** Each import kind (D-039, D-040) needs rules for turning a row into a record. Every field already has a rule in its create schema, and a second, import-only copy would drift from it. HANDOVER section 14 also says to report, never silently fix. Every template is create-only; none updates existing records.

**Decision.**
- **One rule per field.** Each row becomes the exact input of the existing create schema (`createItemSchema`, `createAssetSchema`, `createPlanLineSchema`) and is parsed with it. Custom fields go through the pure `validateCustomFields` (D-035) in create mode, with the active definitions read once per validation, and tags go through the project lists' one matching rule. That rule is now the pure `matchTag(list, value)` in `project-lists.service.ts`, which `normaliseIssueTags` also calls, and the import reads a project's lists once with `loadTagLists`. The import adds only template parsing, references by code or name, and cross-row checks.
- **The shared row helpers** (`apps/api/src/imports/pipeline/row-schema.ts`). `readCell` turns a cell into the schema's input by its `ImportColumn`:
  - Any column: a formula is `FORMULA_NOT_ALLOWED`, and a blank cell on a required column is `REQUIRED`.
  - Text: a number cell becomes its plain decimal text (a code typed as `1001`). A Date cell is `INVALID_VALUE` rather than a guessed spelling. Text longer than `max` characters is `TOO_LONG`.
  - Decimal and int: `parseImportDecimal` with the column's places (0 for int), else `INVALID_NUMBER`. Sign and range are left to the schema.
  - Bool: `parseImportBool`, else `INVALID_VALUE`.
  - Date: `parseImportDate`, giving `INVALID_DATE` or `AMBIGUOUS_DATE`.
  - Schema refusals: `zodIssues` gives one `INVALID_VALUE` per column, named by the issue's path (`categoryId` is the category column, `customFields.<key>` the field's key), with `detail { message, zodCode }`. A column the reader already refused is not reported twice.
  - Custom field cells: `readCustomFields` reads a NUMBER field as a number cell (Eastern digits, thousands groups) and a DATE field as a date cell, refuses formulas, and passes the rest to `validateCustomFields`. Its errors are `CUSTOM_FIELD_INVALID` with `detail.reason`. A field whose column the file lacks is absent, so a required one is `REQUIRED`.

| Kind | Project | Columns (required*) | Rules |
|---|---|---|---|
| ITEMS | none | code*, nameEn, nameAr, category*, unit*, minQty, tracksExpiry, dimensions, pcsPerBox, m2PerBox, notes, + ITEM custom fields | See below |
| ASSETS | none | name*, category, unitPrice*, totalQty*, serialNumbers, notes | See below |
| PLAN_LINES | chosen at upload | itemCode*, block, element, plannedQty* | See below |
| MOVEMENTS | chosen at upload | date*, type*, itemCode*, qty*, unitPrice, supplier, docNo, expiryDate, block, floor, apartment, element, supervisor, returnReason, note, + MOVEMENT custom fields | See below; writing and order in D-043, negative history in D-042 |
| OPENING_BALANCES | chosen at upload | itemCode*, qty*, unitCost*, date | See below; the MOVEMENTS write path (D-043) and warning (D-042) |

**ITEMS:**
- The code is trimmed and uppercased by the schema's own code rule. A code already in the catalog is `ALREADY_EXISTS` on every row naming it, read in one query (`ItemsService.findByCodes`). The codes are read before the row loop, so a row with any error, ALREADY_EXISTS included, never enters the plan. A repeat within the file is `DUPLICATE_IN_FILE` on the repeat, with `detail.firstRow`.
- At least one name is required. This is the schema's `hasAName` rule, asked directly because zod skips an object refine once any field fails. It is reported as `REQUIRED` on `nameEn`, with `detail.oneOf: ['nameEn', 'nameAr']`.
- The category is matched case-insensitively to an existing `nameEn` or `nameAr` (`CategoriesService.list`).
  - A name matching more than one existing category (`Tools` and `tools` both exist, or one's `nameAr` and another's `nameEn`) is an ERROR `INVALID_VALUE` on `category` with `detail { reason: 'AMBIGUOUS_CATEGORY', candidates: [{ id, nameEn, nameAr }] }` (Ruling T3-d). The import never picks one.
  - An unknown category is created at commit, with the name in `nameAr` if it contains Arabic script, else in `nameEn`. The name goes through `createCategorySchema`.
  - Its id is fixed at validation, so the items can name it.
  - Spellings that differ only in case are one new category.
  - It shows as a `NEW_CATEGORY` WARNING on its first row only.
- The commit writes categories, then items, with `createMany` in chunks of 500. The item columns are exactly what `ItemsService.create` writes (`tracksExpiry` false when blank, `customFields` SQL NULL when none). The summary is `{ items, categories }`.

**ASSETS:**
- `serialNumbers` is a text cell, split on commas and semicolons, each part trimmed, empties dropped (`splitSerials`).
- Names are not unique, so a repeated name is a `DUPLICATE_NAME` WARNING, never an error. A name is repeated if it is in the file before (trimmed, case-insensitive; `detail.firstRow`) or held by any stored asset, active or not (`detail.existing`; `AssetsService.names`).
- `totalQty` is capped at 1,000,000 in the shared `createAssetSchema` (`Asset.totalQty` is int4), so `POST /assets` and the import refuse the same values and a commit can never fail on it.
- The commit writes `AssetsService.create`'s columns (blank category and notes as NULL, no serials as `[]`). The summary is `{ assets }`.

**PLAN_LINES:**
- The item is found by code under the catalog's code rule (`cem-001` names `CEM-001`), else `UNKNOWN_ITEM`. An inactive item is accepted, as `PlansService.create` accepts it. An unknown item's row is still judged by the schema, with a placeholder id, so its other columns are reported.
- Block and element go through `matchTag` against the project's BLOCK and ELEMENT lists. The listed spelling is stored (`slab` becomes `Slab`). A value missing from a non-empty list is `TAG_NOT_IN_LIST` with `detail.list`.
- A duplicate under `plan_lines_unique`'s rule is reported on the row with column null, since the key spans three columns. The rule is (project, item, lower(coalesce(block, '')), lower(coalesce(element, ''))), computed by `planLineKey`; a blank tag is no tag. Against the stored lines (`PlansService.lineKeys`) it is `ALREADY_EXISTS`; within the file it is `DUPLICATE_IN_FILE` with `detail.firstRow`.
- The key folds case with JS `toLowerCase`, which agrees with Postgres `lower()` for ASCII and Arabic. Where exotic Unicode case folding disagrees, the duplicate is caught by the unique index instead: the accepted race below (500, rollback, the job stays VALIDATED).
- The commit writes `PlansService.create`'s columns (`roundQty`). The summary is `{ planLines }`.

**MOVEMENTS** (`movements.pipeline.ts`):
- `type` is a code (`RECEIPT`, `ISSUE`, `RETURN_FROM_SITE`, `RETURN_TO_SUPPLIER`, `ADJUSTMENT_IN`, `ADJUSTMENT_OUT`) or its en or ar label, case- and space-insensitive (`MOVEMENT_IMPORT_TYPE_LABELS` in shared). The four ledger types reuse the web's `movements.json` wording (`صرف` is ISSUE). ADJUSTMENT_IN and ADJUSTMENT_OUT exist only in the import: `Adjustment in` / `تسوية واردة`, `Adjustment out` / `تسوية صادرة` (Ruling T4a-a). Anything else, transfers and the bare `ADJUSTMENT` included, is `INVALID_VALUE` on `type` with `detail.allowed`.
- Each row becomes its type's `movementInputByType` input and is parsed with it. ADJUSTMENT_IN and ADJUSTMENT_OUT are `ADJUSTMENT` with that `direction`. `note` is the adjustment's `reason` or the return's `returnNote`; `unitPrice` is the adjustment's `unitCost`, so `createAdjustmentSchema` itself refuses a cost on an OUT. Schema paths are reported on template columns: `occurredAt` on `date`, `itemId` on `itemCode`, `unitCost` on `unitPrice`, `reason` and `returnNote` on `note`, `direction` on `type`.
- `returnReason` matches a `ReturnReason` code case-insensitively; anything else goes to the schema as typed and is refused there. A return names no source issue, so it enters at the running average (D-019's fallback).
- The date is the template's day-first date (D-040). A day after the company's today (D-024) is `DATE_IN_FUTURE` on `date`, with `detail.today`, judged before the schema's own future check, which is then not reported twice. `occurredAt` is set by D-043.
- The item is found by code under the catalog's code rule, else `UNKNOWN_ITEM`. An inactive item is `ITEM_INACTIVE` on an inbound row (RECEIPT, RETURN_FROM_SITE, ADJUSTMENT_IN) only, as `insertMovement` refuses it (A4); stock on hand stays issuable.
- An ISSUE's block, floor and element go through `matchTag` against the project's lists (`TAG_NOT_IN_LIST`, `detail.list`), and the listed spelling is stored, as `normaliseIssueTags` does.
- MOVEMENT custom fields are read with `readCustomFields` on RECEIPT and ISSUE rows only, in create mode; the stored value is the validated one, as `normaliseEntry` stores it.
- **A value in a column the row's type does not store** (a docNo on an ISSUE, a block on a RECEIPT, a custom field on a return) is a `NOT_FOR_TYPE` WARNING with `detail.type`: the value is ignored, and the preview says so (Ruling T4a-b). Not an ERROR, because the pilot's consolidated log carries a document number on 1,664 of its 1,667 issue rows, and an issue stores none. Not dropped silently either (section 14). A cell that fails its own parse in such a column keeps its ERROR.
- `NEGATIVE_BALANCE` WARNINGs come from D-042, over the rows with no error, against the stored ledgers read in one query (`ValuationService.readLedgers`).
- The summary is `{ movements, pricePending }`: rows written, and receipts written without a price.

**OPENING_BALANCES** (`opening-balances.pipeline.ts`):
- Each row becomes `createOpeningBalanceSchema`'s input (`movementInputByType.OPENING_BALANCE`) and is parsed with it; schema paths are reported on template columns (`occurredAt` on `date`, `itemId` on `itemCode`; `qty` and `unitCost` are the template's own names). The entered cost is stored as `unitPrice`, as `entryFor` maps an opening balance for `POST /movements/opening-balance`.
- The item is found by code under the catalog's code rule, else `UNKNOWN_ITEM`. An opening balance is inbound, and `insertMovement` refuses an inactive item on an IN movement, so an inactive item is `ITEM_INACTIVE` on every row (A4); read under the ledger lock at commit.
- The date is the template's day-first date. **A blank date is the job's `createdAt` company day (A1)**, never the commit's: a job uploaded on Monday and confirmed on Wednesday opens on Monday. A day after the company's today is `DATE_IN_FUTURE`. `occurredAt` is the day's start plus the row's position in ms (D-043), so on a shared day the file's order holds and the opening balance sits before the day's other movements.
- **One opening balance per ledger.** A ledger that already holds a live `OPENING_BALANCE` (not voided) is `ALREADY_EXISTS` on `itemCode`; a voided one does not count. A second row for the same item is `DUPLICATE_IN_FILE` on the repeat, with `detail.firstRow`, keyed by item, so `cem-001` repeats `CEM-001`. Other existing movements never block it: an opening balance dated before them is replayed first, one dated after them is replayed in its place. The stored ledgers of every item the file names are read in one query (`readLedgers`), which also feeds D-042's replay. `POST /movements/opening-balance` does not enforce one per ledger; the import does, because a file is where a second one arrives by mistake.
- `NEGATIVE_BALANCE` WARNINGs come from D-042: an opening balance dated inside a stretch already below zero is a new negative position.
- At commit `lockLedgers` locks every ledger the file names first (D-043), as MOVEMENTS does; both share `ledger-import.ts`: the codes, the one lock call, the replay preview, the warnings and the write with its backstop (`writeImportedLedgers`). The summary is `{ openingBalances }`.

**Project kinds.** The project must be accessible and ACTIVE. An archived one refuses the upload with 409 `PROJECT_ARCHIVED`, as `ImportsService` checks: after the sheet is read (phase A, D-039, before any transaction opens) and before the header is mapped and the rows validated. A project archived after the upload is a finding of the commit (Review Focus 5): the job turns INVALID with a `PROJECT_ARCHIVED` ERROR on row 0 (`detail.projectId`, a new issue code), the response is 200, and nothing else is written.

**Registration.** Each pipeline is a provider of `ImportsModule` that registers itself with `ImportPipelineRegistry` in `onModuleInit`. Every validation reads what it needs once (categories, codes, custom definitions, lists, plan keys); it makes no per-row queries.

**Consequences.**
- A field's rule changes in one place, the create schema, and the import follows.
- A row can carry several issues at once (cell, schema, reference, duplicate), so one preview shows everything to fix.
- The import writes no per-record audit rows (no `ITEM_CREATED`, `CATEGORY_CREATED`, `ASSET_CREATED` or `PLAN_LINE_CREATED`). The `IMPORT_COMMITTED` row and the job's stored rows are the record (D-039).
- Review Focus 2 holds for ITEMS and PLAN_LINES: a second job of the same file re-validates under its lock, finds `ALREADY_EXISTS`, turns INVALID and writes nothing.
- For MOVEMENTS, OPENING_BALANCES and ASSETS a second job of the same data would find nothing wrong row by row (new movements; names that are not unique), so `ALREADY_IMPORTED` (A6, Ruling T3-a; D-043) guards them: the same rows already COMMITTED for the kind and project are an ERROR on row 0, at upload and, serialised, at commit. Two equal jobs committed at once commit once. Data that merely overlaps an earlier file (one row changed) is a new import and is not refused; ASSETS still shows `DUPLICATE_NAME` warnings on it.
- A concurrent manual create between the re-validation and the write (the same code, or the same plan key) hits the unique index. The commit then rolls back and the job stays VALIDATED, to be retried, at which point it reports `ALREADY_EXISTS`.

---

## D-040 — Import template format and strict cell parsing

**Date:** 2026-12-03
**Status:** Decided (M4b, Task 1; includes plan amendments A1 and A6 as built; amended in Task 8 by Ruling T8-b, Date cells that may be swapped)

**Context.** Bulk import (items, opening balances, movements, assets, plan lines) reads Excel files people typed or pasted by hand. HANDOVER section 14 says to report, never silently fix: a wrong date or number guessed into the ledger is worse than a refused row. The template the app writes, the parser that reads it and the guide that explains it must also not drift apart, and the reader (exceljs, Task 2) must hand the pipelines input that is identical at upload, at commit and when an issue report is re-uploaded.

**Decision.**
- **One definition.** `IMPORT_TEMPLATES` in `@raseed/shared` lists, per `ImportKind`, ordered columns `{ key, labelEn, labelAr, required, type, dp?, max?, enumValues?, helpEn, helpAr, example }` and `needsProject`. The workbook writer, the parser and the guide all read it. The column lists are D-041's.
- **Cells are JSON-safe (A1).** The reader turns every cell into `ImportCell`: `{ t: 's', v }` text (rich text joined), `{ t: 'n', v }` number, `{ t: 'd', v: 'YYYY-MM-DD' }` a Date-typed cell as its UTC calendar day, `{ t: 'f' }` a formula (never trusted, never read for its cached result), or `null`. The reader, not shared, converts exceljs `Date` objects, so a Date cell typed in Nairobi is not shifted by the server's zone. `ImportJob.rows` and `ParsedRow.cells` hold only this shape.
- **Headers.** Row 1 is `"<labelAr> / <labelEn>"`, with ` *` on required columns (`bilingualHeader`). A company custom field is `"<labelAr> / <labelEn> [<key>]"` (`bilingualCustomHeader`; a missing label falls back to the key). `matchHeader(text, template, customDefs)` is trimmed, case-insensitive and ignores a trailing `*`. A built-in column matches by its bilingual label, either label or its key, tried first. A custom field matches by the bracketed key, or by either label, its bilingual form or its key. Unknown headers are ignored with a file-level warning (`UNKNOWN_COLUMN`); duplicate-key and missing-column refusals (`IMPORT_TEMPLATE_MISMATCH`) are the reader's.
- **Example row.** Its first cell is `EXAMPLE / مثال` (`EXAMPLE_MARKER`); such a row is skipped. If its other cells differ from the template's example values the reader adds a WARNING `EXAMPLE_ROW_EDITED`.
- **Dates: `parseImportDate(cell, { date1904 })`.** Day first only, result a real calendar day from 2000 to 2099, no `Date` constructor fallback. `t:'d'` is already a day; `t:'n'` is an Excel serial (integer part 1 to 2958465, 1900 or 1904 system, time dropped); `t:'s'` is `YYYY-MM-DD` or `D<sep>M<sep>Y` (1 to 2 digit D and M, 2 or 4 digit Y, the same separator from `/ \ . -` twice, two-digit years are 20YY). `t:'f'`, blank and text with no digits are INVALID. Text (Eastern digits normalised first) of only digits and separators in any other shape (`21/8//26`, `18/8/8/26`, `21/8.26`, `2026-8-21`, a bare `45500`) is AMBIGUOUS. Impossible or out-of-range days are INVALID.
- **Excel Date cells that may hold day and month swapped (Ruling T8-b, M4b Task 8).** A Date-typed cell is a day Excel already decided, and it is read as stored, never changed. But text typed day first (`10/8/26`) and saved by an Excel set to month-first dates becomes 8 October, and nothing in the cell says so: the pilot's consolidated log holds 381 Date cells in SYMPHONY's 958 rows, nearly all on the 8th, 9th or 10th of some month, where its text dates read as August and September. So in the MOVEMENTS and OPENING_BALANCES pipelines, a date column's `t:'d'` cell whose day is 12 or less and differs from its month gets a WARNING `DATE_MAY_BE_SWAPPED` on that row and column, with `detail { asStored, ifSwapped }` (`swappedDateIssues` in `row-schema.ts`). It applies to the date columns the row's type stores (`date` always; MOVEMENTS' `expiryDate` on a RECEIPT only, since on another type it is already `NOT_FOR_TYPE`, Ruling T8-d), to MOVEMENT custom fields of type DATE on the rows that validate custom fields (RECEIPT and ISSUE; `swappedCustomDateIssues`, Ruling F-9; a field already refused is not flagged, and on other types the value is `NOT_FOR_TYPE`), and also to a cell that is then refused as `DATE_IN_FUTURE`, since its other reading may be the day meant. Text dates (day first by rule) and serial numbers are not flagged, nor a cell its column already refused. The preview and the issue report show both readings; the guide's date rule says to check day and month. The warning does not block the commit.
- **Decimals: `parseImportDecimal(cell, dp)`.** A number cell is rounded to 15 significant digits first, so float noise (`0.1 + 0.2`) is not an error. Text may use Western or Eastern Arabic digits, an optional leading `-`, an optional `.` fraction, and commas only as proper thousands groups: `1,200.5` and `١٢٠٠` parse; `1,20`, `1.200,5`, `12a`, `1e3` and `+5` do not. More than `dp` decimals is refused, never rounded. The result is a canonical string (`1.2340` becomes `1.234`, `-0` becomes `0`).
- **Booleans: `parseImportBool(cell)`.** `yes / no / true / false / 1 / 0 / نعم / لا`, case-insensitive; blank is false; anything else is null (an issue).
- **Issues.** `ImportIssueCode` is D-041's list plus `ALREADY_IMPORTED` (row 0, ERROR: the same `rowsSha256` already committed for the kind and project), `EXAMPLE_ROW_EDITED`, `UNKNOWN_COLUMN` and `DATE_MAY_BE_SWAPPED` (WARNING, above). `importIssueSchema` and `importJobDtoSchema` (a job without its rows) are in shared. New error codes, in en and ar: `FILE_TOO_LARGE`, `IMPORT_FILE_INVALID`, `IMPORT_TEMPLATE_MISMATCH`, `IMPORT_TOO_LARGE`, `IMPORT_HAS_ERRORS`, `IMPORT_NEGATIVE_NOT_ACCEPTED`, `IMPORT_ALREADY_COMMITTED`, `IMPORT_NO_ROWS` (Ruling T2-a: a sheet with no data row).

**Consequences.**
- A typo is a visible issue on its row; nothing is guessed. The price is that a day typed as `2026-8-21` or `21 Aug 2026` is refused rather than read.
- The parsers take only `ImportCell`, so they are pure and run identically in the API, in tests and in the web guide.
- Eastern Arabic digits are accepted in numbers, in date text and in booleans (normalised to Western before matching); `0,500` (a leading-zero thousands group) is refused. Invisible direction marks (U+200E, U+200F, U+202A-202E, U+2066-2069) are dropped and NBSP is a space in cell text and headers, so a header pasted from a right-to-left editor still matches. A cross-check test pins each column's `max` and `dp` to the create schema that owns the field.
- The 15-significant-digit rounding means a number cell holding more precision than that is read at 15 digits; with the column scales used here (at most 4 decimals on 14 integer digits) nothing real is lost.

---

## D-039 — Import jobs, transport and transactions

**Date:** 2026-12-03
**Status:** Decided (M4b, Task 2; includes plan amendments A1, A2 and A5 as built)

**Context.** Bulk import (HANDOVER section 14) uploads a workbook of up to thousands of rows, shows a preview with every issue, and writes only when the user confirms. The preview must survive between the two requests, the confirm must not double-write, and a large upload must not hold one of the pool's few connections while a slow client sends it (`runInTenant`'s concurrency ceiling). Every request so far ran in one interceptor-held transaction with a fixed 15 s timeout.

**Decision.**
- **`ImportJob`** (`import_jobs`): `id`, `companyId`, `kind` (`ImportKind`: ITEMS, OPENING_BALANCES, MOVEMENTS, ASSETS, PLAN_LINES), `projectId?` (composite FK, D-014; set for the three project kinds), `status` (`ImportStatus`: INVALID, VALIDATED, COMMITTED), `fileName`, `fileSha256`, `rowsSha256` (A1 with Rulings F-8, F-8b: sha256 of the canonical JSON, keys sorted at every depth, of the loaded sheet's built-in cells: see "The data hash" below), `date1904` (A1: the workbook's date system), `rowCount`, `rows` (the parsed rows: `{ row, cells, custom }` with only `ImportCell` values, D-040), `issues` (`ImportIssue[]`), `summary?` (counts written), `createdById`, `createdAt`, `committedById?`, `committedAt?`. `createdById` and `committedById` are composite FKs to users. No `updatedAt`.
- **Grants.** RLS enabled and forced with `tenant_isolation`. REVOKE then `GRANT SELECT, INSERT`, and column UPDATE only on `status`, `issues`, `summary`, `committedById`, `committedAt`: the rows, their hash, the file identity, kind and project are fixed at upload. No DELETE: a job is the saved import report. `raseed_auth` holds nothing (DO-block). CHECKs: `rowCount` 0 to 5,000, both hashes lowercase hex, COMMITTED exactly when `committedAt` and `committedById` are set, `rows`/`issues` arrays and `summary` an object.
- **Routes**, every one `@Roles(STORES_MANAGER)` at the controller (every other role gets 403):
  - `GET /imports/templates/:kind.xlsx`: the template (D-040) in the caller's stored language, with the company's active custom fields (ITEM for ITEMS, MOVEMENT for MOVEMENTS), as `import-<kind>.xlsx` (`import-opening-balances.xlsx`).
  - `POST /imports`, `multipart/form-data`: fields `kind` and `projectId?` (`importUploadBodySchema`; an empty `projectId` means none) and the file part `file`. 201 with the job.
  - `GET /imports` (the newest 50, `importJobListItemSchema`: no issues, only `errorCount` and `warningCount`, Ruling T2-c) and `GET /imports/:id` (with its issues, `importJobDtoSchema`). Nothing, the upload and commit responses included, ever returns `rows`. Another company's job is 404 (RLS).
  - `POST /imports/:id/commit` `{ acceptNegative?: boolean, negativeKey?: string }` (`importCommitBodySchema`, strict; `negativeKey` names the negative set the caller displayed, D-042). 200 with the job.
- **Upload checks, in order.** The kind must have a registered pipeline (else 422 `VALIDATION_FAILED` on `kind`; Tasks 3 and 4 register them in `ImportPipelineRegistry`). `projectId` is required for exactly the project kinds (else 422 on `projectId`). The file part must exist (422 on `file`). multer's memory storage (set explicitly, `storage: memoryStorage()`; `multer` 1.4.4-lts.1, the version `@nestjs/platform-express` uses, and `@types/multer` are direct dependencies of the API for that import) caps the part at 5 MB (`IMPORT_MAX_FILE_BYTES`); past it multer throws `PayloadTooLargeException` and `AllExceptionsFilter` maps 413 to `FILE_TOO_LARGE`. A body without the `PK` zip magic, that exceljs cannot load, or with no worksheet is 422 `IMPORT_FILE_INVALID`. More than 5,000 non-blank data rows (`IMPORT_MAX_ROWS`; A2: formatted empty rows and the example row do not count) is 422 `IMPORT_TOO_LARGE` `{ rows, max }`. Then, in the transaction: the project must be accessible and writable (404, 409 `PROJECT_ARCHIVED`), and the header must map (422 `IMPORT_TEMPLATE_MISMATCH` `{ missing }` and/or `{ duplicate }`). A sheet with no data row (the untouched template) is then 422 `IMPORT_NO_ROWS` and no job is created (Ruling T2-a).
- **The reader in two phases (A5 with A6).** Phase A, `loadWorkbook(buffer)`, needs no database: magic check, `xlsx.load`, the first worksheet, row 1 as header texts, every non-blank row as `ImportCell`s by column, `date1904`, the row cap. Phase B, `mapSheet(sheet, template, customDefs)`, is pure but needs the company's custom field definitions: it maps headers with `matchHeader`, refuses missing or duplicate columns, skips the example row (warning `EXAMPLE_ROW_EDITED` with the edited column keys when it differs from the template's examples), lists unknown headers, and a blank header with data under it, as `UNKNOWN_COLUMN` warnings on row 0 (`detail.column` is the letter), and builds `ParsedRow { row, cells, custom }`. `cells` has every template key (null when absent). `custom` has only the custom fields whose column the file has (an absent column is an absent key, not null); it is kept apart from `cells` because a custom key may repeat a built-in one (`notes`). exceljs cell types each map deliberately: formula, plain or shared, is `{ t: 'f' }`; Date is its UTC day; rich text is joined; a hyperlink is its text; a boolean is text `true`/`false` and an error value its text (`#N/A`), so the column's parser reports them; a merged cell after the first is null. Text goes through `cleanCellText`, which also drops NUL (Postgres jsonb refuses it), the other C0 controls and DEL, and turns tab, newline and carriage return into spaces.
- **The data hash (Rulings F-8, F-8b).** `rowsSha256` is `sheetRowsSha256(sheet, template)`, computed from phase A's sheet before any transaction, never from phase B's rows: a custom field created between two uploads changes how a column maps (an unknown column becomes `custom.<key>`), and a hash of `rows` would then let the same file past `ALREADY_IMPORTED` (D-043). Per data row, in sheet order (blank rows and the example row skipped, row numbers left out), it takes an object of the row's non-null cells keyed by built-in template column key, each column identified with `matchHeader(h, template, [])`, and hashes the canonical JSON of that array. So the header's shape does not count: its language, the ` *` marker, the column order and an absent optional column change nothing, and a file hashes the same as its own issue report (which rewrites the header bilingual and in template order). Custom and unknown columns are left out entirely, and so is the issue report's `Issues / المشاكل` column. Consequence (F-8b): two files whose built-in cells are equal and that differ only in custom or unknown cells count as the same import. `rows` is unchanged. Jobs committed before this change carry a hash of the old meaning, so a file committed then is not matched by a new upload: accepted, since M4b is pre-release and no production data exists.
- **Transactions (A5).** `runInTenant(partial, fn, opts?: { timeoutMs })` (default 15 s). Two route decorators, read by `TenantTransactionInterceptor` through `Reflector`:
  - `@TenantTransactionTimeout(ms)`: the request transaction's timeout. The commit uses 120 s.
  - `@ManualTenantTransaction()`: the interceptor opens no transaction. JWT auth and `@Roles` still run (guards precede interceptors) and the token's uuid shape is still checked. The upload uses it, because `FileInterceptor` is a route interceptor and would otherwise buffer the body inside the global transaction. The handler buffers the body and runs phase A with no database access, then calls `runInTenant(ctx, fn, { timeoutMs: 60_000 })` once. `fn` first runs `TenantSessionCheck.verify(db, auth)` (active, sessionVersion, activeDeviceId, role, homeProjectId), the check factored out of the interceptor so both paths share it with `TenantSessionCheck.contextFor(req, auth)`; then the project check, phase B, the pipeline's `validate`, and the insert. The job id and `createdAt` are generated before `validate`, because the pipeline's context carries them.
- **Pipelines.** `ImportPipeline { kind; validate(rows, ctx) -> { issues, plan }; commit(plan, ctx) -> counts }` with `PipelineContext { jobId, projectId, date1904, acceptNegative, createdAt }`. `createdAt` is the job's, so a blank OPENING_BALANCES date is the upload's company day (A1). The upload stores the reader's issues followed by the pipeline's; any ERROR makes the job INVALID, otherwise VALIDATED.
- **Commit.** Locks the job row (`SELECT ... FOR UPDATE`). COMMITTED is 409 `IMPORT_ALREADY_COMMITTED`; INVALID is 422 `IMPORT_HAS_ERRORS`. The project, if any, is re-checked (404, 409 `PROJECT_ARCHIVED`). The stored rows are validated again under the lock with `acceptNegative` from the body; the reader's file-level warnings (`UNKNOWN_COLUMN`, `EXAMPLE_ROW_EDITED`) are carried over, since only the reader can make them. New errors are written with status INVALID and returned with 200: the handler returns normally, so that state commits and nothing else is written. *(Amended by Task 4a: a project archived since the upload is such a finding, `PROJECT_ARCHIVED` on row 0 (D-041); a ledger kind locks its ledgers before the re-validation (D-043); and negative positions that changed since the job was saved are written back with the job left VALIDATED and returned with 200, while unchanged ones need `acceptNegative` or give 422 (D-042).)* Otherwise `pipeline.commit` writes, then the job turns COMMITTED with its summary, `committedById`, `committedAt`, and one audit row `IMPORT_COMMITTED` `{ jobId, kind, projectId, summary }` (labels in both audit catalogues). An unexpected error throws and rolls back the whole transaction, job included: it stays VALIDATED and can be retried.
- **File name.** multer 1.4 reads the multipart file name as latin1; the service re-reads it as UTF-8 when that is valid (an Arabic name survives), drops directory parts and control characters, and keeps 255 characters.

**Consequences.**
- A slow or large upload holds no pooled connection while it streams or parses; it holds one for at most 60 s afterwards, and a commit for at most 120 s. Those two routes are the only ones past 15 s.
- One audit row per committed import, not one per created row; the job's stored rows are the per-row record (HANDOVER section 13 met at the import's grain).
- exceljs `xlsx.load` builds the whole workbook before the row count, so the 5 MB byte cap is what bounds memory; a highly compressed file can still expand large. There is no streaming reader (A2, a known gap).
- A job can never be deleted or its rows rewritten by the app; a wrong import is corrected by new movements, like any other.
- `TenantSessionCheck` is the one copy of the per-request session rules; a future manual-transaction route must call `contextFor` and then `verify` first inside its transaction.

---

## D-038 — Asset reports

**Date:** 2026-12-03
**Status:** Decided (M4a, Task 6)

Two more `ReportId` values, rendered by the M3b engine unchanged (D-030 to D-033), on screen, PDF and Excel. Both are company-wide (`COMPANY_WIDE_REPORTS`: a `projectId` is ignored and no project is shown) and for MANAGEMENT and STORES_MANAGER only. An ACCOUNTANT or STOREKEEPER gets 403, because assets are managed by the stores manager (section 4) and are not project-scoped stock.

- **ASSETS** (not period-based): one row per asset: name, category, total, assigned out, lost, available, unit price, value, and an `Inactive` word for inactive assets (which are listed). The figures are the ones `AssetsService.list` already computes; the report calls it, so there is no second formula. Sorted by name in code-point order, then id. The total is the sum of value. Never provisional: it has money columns but no pending prices.
- **ASSET_ASSIGNMENTS** (period report, `from` and `to` required): one row per assignment whose issue time (`issuedAt`, shown as "assigned at") falls in the period in company days: asset, qty, project, person, assigned at, returned at (both `datetime` columns), return condition (words in the user's language). Sorted by issue time, then id. No totals.
- Filenames follow the existing rule: `assets-<company-day>` and `asset-assignments-<company-day>`. The 5,000-row cap applies as for every report.

---

## D-037 — A correction may take over its target's negative position

**Date:** 2026-12-03
**Status:** Accepted (M4a plan decision, Task 5). Amends D-016.

**Context.** `assertNoNewNegatives` identifies positions by movement id. A correction voids target T
and inserts replacement R, so inside a stretch that was already negative, R's position always reads
"added" and the correction is refused (M2 close-out, Known gaps). M2 could not reach it; M4b's
import of the pilot's history (§14) will.

**Decision.**
- The delta gains a required `replaces: readonly { replacementId: string; targetId: string }[]`.
  Callers with nothing to report pass `[]`, the same convention as `voidedIds`. Only the correction
  path (`CorrectionsService.correctMovement`) passes a non-empty one.
- An added position at R is forgiven when all three hold (controller ruling T5-c):
  - R is named in `replaces` and its target T is in the same ledger;
  - the before-replay's running balance at R's own sort position -- the balance after every live
    before-row that sorts ahead of R in the movement order (`movement-order.ts`), or 0 if none --
    is negative;
  - R's running balance after the request (`balanceQty` in the after-replay) is greater than or
    equal to that before-balance.
- R is judged at the spot it lands, not at T's: its `occurredAt` comes from the request body and its
  `createdAt` is now, so it can sort elsewhere than T did (moved to another date, or after a row
  entered later at the same instant).
- Every other added position is still refused with `INSUFFICIENT_STOCK`. That covers rows after R
  that were not negative before.
- A correction onto a different item puts R in a ledger T was never in, so nothing is forgiven there.

**Consequences.**
- A correction that lowers the issue inside a stretch passes, and so does one that leaves the
  balance exactly where it was (a tag-only correction, even when it now sorts after a same-instant
  row). One that deepens its position is refused, and so is one moved to a spot where the ledger
  was not negative before.
- A plain new movement back-dated into the stretch is still refused at its own position, as D-016 says.
- A void of an inbound row that deepens positions that were already negative still passes, as under
  D-016 (positions, not depths, are judged). It is restated here so no one reads the amendment as
  tightening that.
- Lowering an inbound row (a receipt's quantity) by correction inside a negative stretch is refused when
  its replacement lands deeper, while voiding that same row passes: D-016 judges positions, not depths.

---

## D-036 — Hidden issue fields

**Date:** 2026-12-03
**Status:** Accepted (M4a plan decision, Task 3).

**Context.** Not every company tracks apartment or supervisor on an issue; the entry screen should
let management drop the fields it does not use without any ledger or report consequence.

**Decision.**
- `Company.hiddenIssueFields text[] NOT NULL DEFAULT '{}'`, a subset of `block`, `floor`, `apartment`,
  `element`, `supervisor` (a CHECK pins the set). Set by MANAGEMENT through the existing
  `PATCH /company` (a deduplicated set; unknown names are 422 `VALIDATION_FAILED`) and audited by the
  existing `COMPANY_UPDATED`. `companies` has table-level grants for `raseed_app`, so no column grant.
- It is presentation only:
  - the issue entry screen and the correction dialog do not render a hidden field;
  - the API still accepts the field from any client (M4b's imports, M5's queued commands written before the change);
  - stored values keep printing on the item card and in the consumption report.
- Plan lines keep their block and element whatever is hidden. A plan line is the BOQ, not an issue entry.
- When a hidden tag still has project list entries (D-025), issues simply arrive without it. An absent tag stays absent and passes, so hiding never makes an issue impossible.
- `supervisor` has never been rendered in the web, although the API accepts it. Task 4 adds it to the issue fields, and it is hideable like the others.

**Consequences.** The company audit diff compares arrays by value, so re-sending the same set records nothing.

---

## D-035 — Company-defined custom fields

**Date:** 2026-12-03
**Status:** Accepted (M4a plan decision, Tasks 1 and 2).

**Context.** HANDOVER §8.13 puts custom fields in Settings, and items and receipts/issues already
carried a free-form `customFields` JSON column that nothing validated: any key, any shape. A company
needs to say which fields exist, which are required and what shape each takes, without the ledger or
any report ever depending on them.

**Decision.**
- `FieldDefinition` (company, entity `ITEM` | `MOVEMENT`, key, labels, type `TEXT` | `NUMBER` | `DATE` |
  `SELECT`, `required`, `options`, `active`, `sortOrder`), at most 50 per (company, entity). Key, type
  and entity are immutable; there is no DELETE, only `active = false`, so stored values keep their
  meaning. MANAGEMENT writes (audited `CUSTOM_FIELD_CREATED` / `CUSTOM_FIELD_UPDATED`), every role reads.
  On update a blank label clears it; at least one label must remain. `options` is `NOT NULL DEFAULT '{}'`.
- A MOVEMENT definition applies to RECEIPT and ISSUE, the two types that carry `customFields`.
- Values are strings only (`customFieldsSchema` is `string | null`): TEXT up to 1,000 characters;
  NUMBER a decimal string `^-?\d{1,15}(\.\d{1,6})?$`, never a JSON number; DATE a `calendarDay`; SELECT
  one of the options, case-sensitive after trimming. `""`, whitespace and `null` mean absent and are not
  stored.
- Validation is `validateCustomFields` (pure) behind `CustomFieldsService.validate`, run against the
  ACTIVE definitions. Every failure is listed in 422 `CUSTOM_FIELD_INVALID { fields: [{ key, reason }] }`
  with reason `UNKNOWN` (no definition, or only an inactive one), `REQUIRED`, `TYPE` or `OPTION`.
- Required is enforced on every create: an item, a receipt, an issue, a correction's replacement and the
  row an approved edit request writes. An item update enforces it only when it sends `customFields`;
  one that leaves them alone is never blocked by a field made required later.
- An update that sends `customFields` replaces the active fields wholesale (the body is the complete set of
  active values: an active key it omits is dropped) and keeps the stored values of inactive definitions; a
  client may not set those (`UNKNOWN`). The web item form therefore sends no `customFields` while no value
  changed, and once any value differs sends every active definition's current value (a blank one as null).
  A refusal for a key the form does not render (a field made or required since the definitions were read)
  shows as a form-level error and re-reads the definitions.
- Where it runs: `ItemsService.create/update`, and `MovementsService.normaliseEntry` (now also taking a
  RECEIPT, called from `createReceipt` after the scope check). `normaliseEntry` is the path shared by a
  direct issue, a correction's replacement (`CorrectionsService`) and an approved ISSUE edit request
  (`EditRequestsService` calls `createIssue` / `correctMovement`), so none can skip it.
- Custom fields never reach the valuation replay (`LedgerMovement` has no such key; a test pins both the
  type and the result), the alerts or any report, and the movement audit payload stays without them.

**Consequences.**
- A value stored before its option was removed stays readable, but re-sending it is refused.
- Existing rows with numbers or booleans in `customFields` are not rewritten; they read back as stored
  and are carried over unchanged by an update, as a string.
- Every item and movement write costs one extra read of the entity's active definitions (at most 50 rows).
- Ruling T4-a: a correction's replacement does not carry the values of deactivated movement definitions (the replacement is a create, and inactive keys are UNKNOWN on create). The web sends only active definitions' values; an item edit sends only the custom values the user changed.
- Changing a field's type or key means a new definition, deactivating the old one.

---

## D-034 — The dashboard

**Date:** 2026-11-20
**Status:** Accepted (M3b plan decision, Task 3).

**Context.** HANDOVER §8.3 gives management one screen of company-wide figures. Each figure already
has an owner (§13: no second formula), so the dashboard only composes them.

**Decision.** `GET /dashboard`, MANAGEMENT and STORES_MANAGER only (403 for the others at the guard;
nothing on it is project-scoped), returns `DashboardResponse`:
- `totalStockValue` and `valueByProject`: sums of `item_balances.value`, the stock on hand report's
  source, so they equal its totals. Projects are listed by name: every ACTIVE project, plus an
  archived one that still holds stock.
- `topMovers` / `bottomMovers`: over the last `DASHBOARD_MOVER_DAYS` (30) company days, today
  included (`dayInZone`, `addDays`, `zonedDayBounds`, D-024), ranked by issued quantity from
  `issuedByItem`, the same read as the movers report. Top: up to 10 items issued at all, most first.
  Bottom: up to 10 items with stock now, least issued first (zero included), never an item already in
  the top, so a small catalogue does not show one item in both lists. Ties break by item code. Each
  mover carries both names (`nameEn`, `nameAr`), the unit and the issued quantity as a Decimal string.
- `openAlertsCount`: the total of `AlertsService.list().counts`, the figure `/alerts` shows.
- `inTransitValue`: `inTransitValue()` in `stock-figures.ts`, beside the in-transit quantity: the sum
  over DISPATCHED transfer lines of sent qty x the line's unit cost, each line rounded to money as a
  short value is (D-022), added in Decimal on the server. A line without a cost counts 0.
- `provisional`: true while a live receipt anywhere waits for its price (`pricesPending`, shared with
  the reports).

**Consequences.** The three shared reads (`issuedByItem`, `inTransitValue`, `pricesPending`) live in
`movements/stock-figures.ts`; reports and dashboard cannot drift apart.

---

## D-033 — PDF and Excel exports

**Date:** 2026-11-20
**Status:** Accepted (M3b plan decision; Task 4 the Excel half, Task 5 the PDF half).

**Context.** HANDOVER §2 names exceljs, and server-side HTML printed by Chromium (Playwright) for PDFs,
never pdfkit or jsPDF; §12 makes exports follow the user's language. An export that recomputed
figures would drift from the screen (D-030).

**Decision (Excel, Task 4).**
- `GET /reports/:id.xlsx` (same query schema, same `ReportsService.run`, so the same roles and the
  same 403s as the JSON route, D-031) returns `renderExcel(result)` from `excel.renderer.ts`. The
  route is declared before `:id` so the suffix is never read as part of an id. The renderer formats,
  never computes, filters or reorders; it uses the server's `name` (already in the user's language).
- One sheet per section (`sections`, in order; rows chosen by `row.section`), else one sheet named
  for the title. Sheet names drop `[]:*?/\`, are cut to 31 characters and made unique.
- Frozen header row, autofilter over the header and data rows, bold header; `SUBTOTAL` rows bold with
  the server's values. Arabic sheets set `rightToLeft`.
- Cells: `qty` `#,##0.000`, `money` `#,##0.00`, `percent` `0.0"%"`, `int` `#,##0`. A Decimal string
  becomes a JS number only here, at the display boundary. `date` cells are real Excel dates built with
  `Date.UTC` from the company day (no timezone shift), formatted `yyyy-mm-dd`. Text is always written
  as a string, never as a formula. `datetime` cells are real date-times built with `Date.UTC` from the
  components of the company-zone string (no timezone shift), formatted `yyyy-mm-dd hh:mm`.
- `notes` are printed in italics at the bottom of the sheet that carries the end-of-report material,
  after the totals and the provisional note, so the frozen header and the autofilter range stay as
  they are.
- The server's `totals` go in a bold row after one blank row, outside the autofilter, labelled with the
  catalogue word `total`; when `provisional`, a note (catalogue word) follows. For sectioned reports
  the totals, the provisional note and the notes are on the LAST section's sheet only (movers: the
  SLOW sheet), matching the PDF (the totals close the last table) and the screen, so a sum over the
  workbook never counts them twice. (Final fix wave: this was the first sheet before.)
- Excel numbers are IEEE doubles: a Decimal string becomes `Number()` at this boundary, so a cell
  above about 1e13 with cents (or qty with 3 decimals) can lose its last digits in the workbook; the
  JSON, the screen and the PDF keep the exact Decimal string.
- Filename `<report>-<company-day>.xlsx`, ASCII only (`stock-on-hand-2026-11-20.xlsx`); the day comes
  from `generatedAt` in the company zone (`ReportsService.companyDay`). `Cache-Control: no-store`.
- Dependency: `exceljs` 4.4.0 (MIT), pinned exactly (M3b-R1).

**Decision (PDF, Task 5).**
- `GET /reports/:id.pdf` (declared before `:id`, like `.xlsx`; same query schema, same `run`, so the
  same roles and 403s) and `GET /items/:itemId/card.pdf` (the card's query schema and its scope rule,
  `resolveReadScope`). Answer: `application/pdf`, `attachment; filename="<report>-<company-day>.pdf"`
  or `item-card-<code>-<company-day>.pdf` (ASCII only: anything else in the code is dropped),
  `Cache-Control: no-store`.
- Template (`reports/pdf/report.template.ts`): one self-contained HTML document rendered from the
  `ReportResult` alone; it formats, never computes, filters or reorders. `<html lang dir>` from the
  user's locale (`rtl` for Arabic). Header: company name, title, filters in words (project or "All
  projects", from, to, catalogue words) and the generation time in the company zone
  (`zonedStamp`). One table per section (`sections`, rows by `row.section`), else one table; the
  header row repeats on each page. Number columns align to the end edge (`text-align: end`, logical).
  `SUBTOTAL` rows bold. The server's `totals` in a bold last row labelled with the catalogue word
  `total` (in the first text column the totals leave empty, as in the workbook); for a sectioned
  report it closes the last table. Then the provisional note and `notes`. Page "n / N" is Chromium's
  footer. Every value is HTML-escaped; every text cell, the company and the project name are isolated
  in `<bdi>`; numbers, days and times in `<bdi dir="ltr">`. Numbers go through the shared
  `formatQty` / `formatMoney` / `formatInt` (Western digits with thousands separators in both
  languages); a percent is `formatQty` plus `%`, as on the plan screen.
- A4; landscape when the table has more than 6 columns.
- Font: IBM Plex Sans Arabic 1.1.0 (regular and bold, the complete woff2 files from IBM's
  `@ibm/plex-sans-arabic`, SIL OFL 1.1, licence beside them in `reports/pdf/fonts/OFL.txt`), embedded
  as base64 `@font-face` data URLs; `nest-cli.json` copies the folder into `dist`. Chosen over Noto
  Naskh Arabic (HANDOVER names both): Naskh draws dots as separate glyphs that map to no character in
  the PDF's ToUnicode table, so readers that ignore ActualText copy and search the Arabic with holes;
  Plex keeps one glyph per letter form, and one file covers Arabic and Latin, so a run of Arabic words
  is not split by a font switch at each space.
- Item card PDF: `ItemCardService.printable` reads `card()` for the whole window from its start
  (`cursor` and `limit` are not read; the PDF is the window), refuses more than the D-030 cap with
  REPORT_TOO_LARGE (`count` is then a lower bound, cap + 1: the card is read only one row past it),
  and `itemCardReport` maps the card's own rows to columns (date in the company zone, project on the
  consolidated card only, type, In/Out by direction, unit cost, value, running qty and value, and a
  notes column for voided / not counted / below zero / price pending, all with the web card's words).
  Totals are the card's closing balance, labelled "Closing balance"; the opening balance is a note.
  No new figure.
- `BrowserPool` (`reports/pdf/browser-pool.ts`): one `chromium.launch()` per process
  (playwright-core 1.61.0, matching the root @playwright/test), launched on first use, closed on
  module destroy, relaunched after a failed launch or a disconnect. A semaphore admits 2 renders at
  once; the rest queue. Each render: a fresh context (JavaScript disabled) and page, every request that
  is not a `data:` URL aborted by `page.route('**/*')`, `setContent`, wait for `document.fonts.ready`,
  `page.pdf`; the context is closed in `finally`. A render that throws or exceeds 20 s is refused with
  **503** `EXPORT_FAILED` (a server-side failure the client may retry, not a fault in the request); a
  context that opens after the timeout has fired is closed at once. The launcher and the limits are
  providers (`BrowserLauncher`, `PdfLimits`) so tests force failures; `inFlight` / `peakInFlight`
  are the concurrency gauge.
- Render after commit: the handlers read everything inside the request's tenant transaction and
  return a `DeferredFile`; `AfterCommitInterceptor`, registered before `TenantTransactionInterceptor`
  and so wrapping it, runs the render only after the transaction has committed, and sets the PDF
  headers only once the file exists (a failure is answered as JSON). A render therefore never holds a
  pooled connection or runs into the transaction's 15 s timeout (the warning on
  `PrismaService.runInTenant`).
- Dependency: `playwright-core` 1.61.0 pinned exactly (M3b-R1). CI installs the API's Chromium
  before the API e2e job.

**Consequences.** Excel and screen cannot disagree: the e2e parses the workbook back and compares
every value and the total with the JSON. The PDF e2e reads the PDF's text back
(`test/helpers/pdf-text.ts`, which follows the PDF's `/ReversedChars` and `/ActualText` marks) and
finds the JSON total, the Arabic names as right-to-left runs in reading order and the joined letter
forms. pdf.js (pdf-parse, named in M3b-R1) reads neither mark and returns Chromium's Arabic in visual
order as presentation forms, and poppler reverses the characters inside an ActualText span, so neither
can tell a correct Arabic PDF from a broken one; pdf-parse is therefore not added.

---

## D-032 — Report definitions: stock on hand, valuation, movers, consumption, plan vs actual, transfers, returns, audit log

**Date:** 2026-11-20
**Status:** Accepted (M3b plan decision; Task 2 implemented the first four, Task 3 the remaining four, below).

**Context.** HANDOVER §8.10 names the reports but not their columns, sort or edge cases. Every
figure must come from what already computes it (§13: no second formula).

**Decision.** Every report takes an optional `projectId`; MOVERS and CONSUMPTION also require the
period `from`/`to` (company days, D-024, resolved with `zonedDayBounds`, both ends inclusive).
- **Stock on hand**, as of now, from `item_balances` (never recomputed). A balance with neither
  quantity nor value is left out.
  - Per project: code, item, unit, qty, avg cost, value, effective minimum (`EFFECTIVE_MIN_QTY_SQL`)
    and a below-min flag, set exactly as the MIN_QTY alert reads it (a minimum above 0 and qty at
    or below it, H-R2). The flag cell carries the localised words, or null.
  - Consolidated: per item the summed qty and value, avg = value / qty (`combineBalances`, the item
    card's rule: one project's stored average is kept as is), plus the in-transit qty
    (`inTransitQtyByItem`, factored out of the item card). An item whose only stock is on the road
    is listed with qty 0.
  - Sorted by item code; total: value.
- **Stock valuation**: the same lines grouped by category (localised category name, then item
  code), each category closed by a `rowKind: 'SUBTOTAL'` row, and the grand total in `totals.value`.
  Without a project the lines are the consolidated ones.
- **Fast/slow movers**: per item over the period, the count of live ISSUE rows, their qty and their
  `totalValue`, plus the stock now. Ranked by issue count, then issued qty (both descending), then
  code; items with stock now and no issue in the period follow by code with `issues: 0`. `section`
  is FAST for the top half of the issued items (rounded up) and SLOW for the rest of the list, so
  SLOW is "the bottom of the same list, plus the zero-issue items". The result carries `sections`.
- **Consumption by project/block/element**: per project, block, element and item, live issues minus
  live returns from site in the period (each by its own `occurredAt`). A return takes its source
  issue's block and element through the same LEFT JOIN as plan actuals (D-026); an unsourced return
  carries none. Grouped by the stored canonical tags. Values: the issue's `totalValue`, less the
  return's own. Sorted by project name, block and element (blank first), then item code. Each
  (project, block, element) run closes with a value-only `rowKind: 'SUBTOTAL'` row (issued,
  returned and net value; quantities null), which is the figure at the grain this report names;
  totals: issued, returned and net value. The item is part of the row grouping so that quantities
  never sum across units.
- **Plan vs actual** (Task 3), not period-based: `PlansService.vsActual` rows unchanged, for the one
  project in scope or, when consolidated, rows grouped by project. Sorted by project name, item code,
  block and element (blank first), plan line id. `overrun` carries the localised "Over plan" or null;
  `pctUsed` is the percent column. The result carries `notes` (localised): plan vs actual is
  cumulative, not period-based (ruling M3b-R3).
- **Transfers** (Task 3, ruling M3b-R2): every transfer dispatched in the period (company days, any
  status), one row per LINE (transfer ref, dispatch day, status, from, to, item code and both names,
  unit, sent, received, short qty, short value) so quantities never add across units. Each transfer
  closes with a value-only `rowKind: 'SUBTOTAL'` row (quantities null) holding
  `discrepancy().discrepancyValue`, the transfer detail's figure. A line's short qty and value are
  `shortfall`'s, blank until the line is received. An in-transit transfer's SUBTOTAL therefore shows a
  short value of 0.00 until it is received, as the transfer detail does. A scoped role or a named project sees the transfers
  that leave or enter it. Sorted by dispatch time then id, lines by item code then id; total: short
  value (the sum of the subtotals).
- **Returns** (Task 3): live RETURN_FROM_SITE and RETURN_TO_SUPPLIER rows in the period with type,
  project, item, qty, value (`totalValue`), the reason in the reader's language (`reasonCode` keeps
  the code) and the note. Sorted by time then id; total: value.
- **Audit log** (Task 3), MANAGEMENT only: `AuditService.list` over the period, newest first (its
  keyset order), with the action label (an API-side catalogue mirroring the web's, the code when
  unlabelled) and the time in the company zone. The matching rows are counted first
  (`AuditService.count`, same filters) and a result over the D-030 cap is refused REPORT_TOO_LARGE
  before any page is read; otherwise every page (200 rows) is read by keyset. Company-wide only
  (ruling M3b-R7, final fix wave): the API ignores a `projectId` for it (no scope is resolved,
  `filters.projectId` and `filters.projectName` are null), its PDF header names no project, and the
  web shows no project picker for it (`COMPANY_WIDE_REPORTS` in `@raseed/shared`), because an audit
  document must not carry a project label over company rows.
- **Ordering**: every sort is applied in the API with one code-point comparator, never by the
  database collation, so the same codes and names order identically in every report and view.
- **Provisional**: every report with a money column is flagged while a live, non-voided RECEIPT in
  scope is price-pending (the PRICE_PENDING alert's read without its ACTIVE-project filter: an archived
  project's pending price still leaves its values provisional). A report with no money column (the
  audit log; plan vs actual, whose figures are quantities) is never provisional (ruling M3b-R7, final
  fix wave).

**Consequences.** Renderers group and label from `rowKind`, `section` and `sections` without
computing. Changing a definition changes all three formats at once.

---

## D-031 — Roles and scope per report

**Date:** 2026-11-20
**Status:** Accepted (M3b plan decision, Task 2).

**Context.** HANDOVER §4 gives scoped roles their own project only and reserves the master
consolidated view for MANAGEMENT and STORES_MANAGER. Reports and their exports must not leak around
that (Review Focus 3).

**Decision.**

| Report | STOREKEEPER | ACCOUNTANT | STORES_MANAGER | MANAGEMENT |
|---|---|---|---|---|
| Stock on hand | own project | own project | any project or consolidated | any project or consolidated |
| Stock valuation | – | own project | all | all |
| Fast/slow movers | – | own project | all | all |
| Consumption by project/block/element | – | own project | all | all |
| Plan vs actual | own project | own project | all | all |
| Transfers | own (from or to) | own (from or to) | all | all |
| Returns | own project | own project | all | all |
| Audit log | – | – | – | all (D-023) |
| Item card PDF | as for the item card | as for the item card | as for the item card | as for the item card |

- The role column is `REPORT_ROLES` in `@raseed/shared` (`packages/shared/src/schemas/report.ts`),
  re-exported by the API (`reports.service.ts`) and read by the web picker, so the two cannot drift; a role outside it gets
  403 FORBIDDEN. The audit log takes no project at all (ruling M3b-R7, D-032).
- The project rule is written once, `ProjectAccessService.resolveReadScope`, and the item card, the
  stock balance and every report call it: a named project must pass `assertCanAccess` (403
  otherwise) and exist (404 otherwise); it returns the project's name for the report header. No `projectId` means every project, which only a
  company-wide role may ask for: a STOREKEEPER or ACCOUNTANT gets 403 rather than being silently
  narrowed to their home project, because a result labelled "all projects" that is one site's is a
  wrong number.
- The guard admits every authenticated role on `GET /reports/:id`; the service decides, because the
  answer depends on the `projectId`.

**Consequences.** The Excel and PDF routes (Tasks 4–5) call the same `run`, so they inherit the same
403s. Task 3 applies the transfers "from or to" reach inside its own method.

---

## D-030 — The report engine

**Date:** 2026-11-20
**Status:** Accepted (M3b plan decision, Task 2).

**Context.** Every §8.10 report is shown on screen and exported to PDF and Excel. Three
implementations of each report would drift.

**Decision.**
- One service method per report returns a `ReportResult` (`apps/api/src/reports/report.types.ts`):
  `{ id, title, filters, generatedAt, locale, columns: {key, label, kind}[], rows, totals?,
  provisional, sections? }`, with `kind` one of `text | qty | money | percent | date | datetime | int`, and optional `notes: string[]`
  (sentences a renderer prints with the report). The
  screen, Excel and PDF render it unchanged; a renderer formats, never computes, filters or reorders.
- Values cross as strings: Decimals in their string form, dates as `YYYY-MM-DD` company days, a
  `datetime` as the company-zone `YYYY-MM-DD HH:mm` (the audit log's time).
- `filters` shows `from`/`to` only for a period-based report; STOCK_ON_HAND, STOCK_VALUATION and
  PLAN_VS_ACTUAL drop them even when the caller sent them (ruling M3b-R3).
  `generatedAt` is an ISO instant. Rows may carry non-column keys: ids, both item names (`nameEn`,
  `nameAr`, so the web can pick by locale, §12), `name` already resolved for the requesting user,
  `rowKind`, `section`.
- Titles, column labels and the few words a row carries come from an API-side catalogue for en and
  ar (`report-labels.ts`), in the requesting user's stored `locale`.
- Each report has a fixed sort, stated in D-032.
- At most 5,000 rows per request (`ReportLimits`, a provider so tests can lower it). A larger result
  is refused with 422 `REPORT_TOO_LARGE`, details `{ count, limit }`; nothing is truncated. The count
  is of the result's rows as rendered, so in the valuation (and every report with `SUBTOTAL` rows)
  the subtotal rows count toward the cap.
- `GET /reports/:id` validates the id with `reportIdSchema` and the query with
  `reportQuerySchemaFor(id)`.

**Consequences.** `provisional` and `sections` were added to the plan's shape: valuation needs the
flag (D-032) and movers renders in two sections without the renderer deciding where they split.
Every export is a plain authenticated GET that M6's READ_ONLY guard will cover.

---

## D-029 — Owner-delegated decisions on the open client questions, and M7 deployment requirements

**Date:** 2026-11-20
**Status:** Accepted. Settled by builder judgement at the owner's request; applies from the m3a-hardening pass. **Requirements 1 and 3 closed by D-085 and D-086 (M10):** the shared store is Postgres, not Redis, and the per-account counter is a bucket in it.

**Context.** The M1, M2 and M3a close-outs each ended with an "Owed to you" list of questions the
client or owner had to confirm; M1 and M2 raised three deployment items nothing in the repo can
enforce, and M3a carried them forward. They
were still open when M3a merged. The owner asked the builder to settle them by judgement rather
than carry them into M3b.

**Decision.**
- The Arabic copy is accepted as is.
- Each client question stays as implemented:
  - §4 catalog writes (M1 close-out item 2, where the role table says MANAGEMENT has "(none)" under
    Cannot but the catalog row names STORES_MANAGER "the ONLY role"): STORES_MANAGER only.
    MANAGEMENT gets a 403 on the catalog write routes.
  - D-015 (Q1): every user takes a seat in one home project, company-wide roles included.
  - D-021: the approver executes. Rows an approval writes are recorded as created by the approver.
  - D-022: a shortfall is final. A short receipt is fixed with an ADJUSTMENT.
  - D-026: only storekeepers are held for the over-plan approval, as refined by M3a-R10 and the
    hardening plan's H-R1.
  - D-027: the alert thresholds as built.
- The controller rulings recorded in the M2 close-out (R1 to R7 and the Task 2 migration-comment
  ruling) and the M3a close-out (M3a-R1 to M3a-R14) are accepted.
- The three deployment items carried from M1 and M2 become M7 requirements (see Consequences).

**Consequences.** The client-question items stop being open and need no further confirmation unless
the client later reverses one; each is a reversible choice. The deployment items are not code, so
they are recorded as requirements M7 must meet before launch:
1. **A shared rate-limit store**, Redis through the `@nestjs/throttler` storage option (D-008
   residue 1, to be wired in `apps/api/src/auth/auth.throttle.ts`), in place before any second API
   instance runs. Until then the deployment is one instance.
2. **A deploy checklist line setting `TRUST_PROXY` to the platform's real hop count** (Railway: 1).
   *Amended 2026-12-04 (D-060):* behind M7's Caddy web service the count is **2** (Railway's edge, then
   Caddy), measured as 2 through the Cloudflare tunnel; the first-deploy check is `docs/DEPLOY-RAILWAY.md` §5 step 4.
   Too low makes the login limit a platform-wide lockout; too high lets a forged `X-Forwarded-For`
   remove the throttle (D-007, D-008, `.env.example`).
3. **A per-account failed-login counter**: one row per account, updated in place, with
   `failedLoginCount` and `lastFailedLoginAt`. This answers "was this account attacked" (D-009
   residue 4, D-008 residue 3) without a row per attempt, which would be a write-amplification
   vector from an unauthenticated endpoint.

---

## D-028 — Assets: whole-number units, whole-assignment returns, and what LOST means

**Date:** 2026-11-20
**Status:** Accepted for M3a.

**Context.** HANDOVER 7.7 lists `Asset` and `AssetAssignment` and the derived figures (available,
assigned out, value, history) without saying what the quantities are, whether an assignment can be
returned in part, or what each condition does to the numbers.

**Decision.** Assets. Quantities are whole numbers (Int). Assets are company-wide stock, not per
project. An assignment goes to a project and/or a named person. Returning is whole-assignment only;
a partial return is a return plus a new assignment. Condition on return is GOOD, NEEDS_MAINTENANCE,
DAMAGED or LOST. LOST quantity never comes back to available; NEEDS_MAINTENANCE and DAMAGED come
back and are counted per condition. available = totalQty − outstanding − lost, and
value = (totalQty − lost) × unitPrice. Only STORES_MANAGER writes (§4). Every role reads (amended by D-107: a STOREKEEPER
or ACCOUNTANT reads only their home project's assignments).
- Outstanding (assignments with no return) and lost are derived on read from the assignment rows
  and never stored. Every write that depends on them (assign, edit, return) first takes the asset
  row `FOR UPDATE`, with an explicit `companyId` as well as RLS. Return locks the asset, then the
  assignment, so two requests cannot take them in opposite orders.
- An assignment to a project requires an active project (`assertWritable`). A refused assign is
  `ASSET_INSUFFICIENT_QTY` with `{ available }`. Lowering `totalQty` below outstanding + lost is
  `ASSET_QTY_BELOW_ASSIGNED`. A second return is `ASSET_ASSIGNMENT_RETURNED`.
- Value is rounded with the shared money rounding (`roundMoney`).
- Deactivation (amended 2026-11-20, M3a hardening). A STORES_MANAGER sets `active` through
  `PATCH /assets/:id`. An inactive asset refuses a new assignment with 409 `ASSET_INACTIVE`,
  decided under the asset row lock, so a concurrent deactivation and assign serialise. It still
  lists (`GET /assets`, `active: false`), reads, and takes returns of its open assignments:
  deactivating stops new use, not the closing of old use. Reactivating lifts the refusal.
- Return notes (amended 2026-11-20). A return's notes go in `asset_assignments."returnNotes"`;
  the issue's `notes` are never overwritten. Detail and history carry both.
- A blank `category` or `notes` on asset create or update is stored as null, normalised in the
  service.

**Consequences.** Figures never drift from the history: an assignment is closed once, by its
return. A partly returned batch is two rows, which the history shows. A deactivated asset keeps
its figures and history; it hides nothing.

---

## D-027 — Alert rules

**Date:** 2026-11-20
**Status:** Accepted for M3a.

**Context.** HANDOVER 7.8 lists the alerts (min qty, expiry, plan fully issued or exceeded,
transfers not received or received short, price pending, edit requests awaiting approval) without
exact conditions, settings or who sees which. The global constraint says alerts are derived, never
stored: there is no alerts table and no acknowledge state.

**Decision.** Alert rules. The alert types and exact conditions are below. "Today" is
`dayInZone(now, Company.timezone)` (D-024).
- `MIN_QTY`: an `item_balances` row whose qty ≤ the effective minimum (`EFFECTIVE_MIN_QTY_SQL`: the
  project override, else `Item.minQty`), for active items that have one **above 0** (amended
  2026-11-20, ruling H-R2: a minimum of 0 means "no minimum alert"; before, a zero minimum alerted
  at a balance of 0 and an override of 0 was the only way to silence the default). `qty` = balance,
  `threshold` = minimum. A (project, item) with no balance row raises nothing.
- `EXPIRY_SOON` / `EXPIRED`: a live (not voided) RECEIPT of an item with `tracksExpiry`, whose
  `expiryDate` ≤ today + `expiryAlertDays`, while some of the receipt may still be on hand: the
  project's balance of the item exceeds the summed quantity of the live RECEIPT rows of that
  project and item that come after it in the ledger order (occurredAt, then createdAt, then id).
  A FIFO approximation (ruling M3a-R11, amended 2026-11-20; it was "balance > 0", so an alert could
  never clear while the item was stocked at all, and an alert that can never clear gets ignored).
  Lots are not modelled: a site that does not issue FIFO can see the alert drop while old stock is
  physically still there. EXPIRED when `expiryDate` < today, otherwise SOON, so a date equal to today is SOON. One alert per
  receipt; `date` = expiryDate, `qty` = the receipt's quantity.
- `PLAN_REACHED` / `PLAN_EXCEEDED`: a plan line whose actual ≥ planned, from the same query plan vs
  actual reads (`PlansService.linesWithActuals`, D-026). EXCEEDED when actual > planned. `qty` =
  actual, `threshold` = planned.
- `TRANSFER_OVERDUE`: a DISPATCHED transfer whose dispatch day (`dayInZone(occurredAt)`) ≤ today −
  `transferOverdueDays`. `date` = dispatch day.
- `TRANSFER_SHORT`: a RECEIVED or PARTIALLY_RECEIVED transfer with any short line, received on or
  after today − 30 days. `value` = the transfer's discrepancy value from the transfer read model
  (`discrepancy`, D-022); `date` = receipt day.
- `PRICE_PENDING`: one alert per live RECEIPT still pending its price. `date` = its business day.
- `EDIT_REQUESTS_PENDING`: one alert, `qty` = the count of PENDING edit requests, when any exist.

Settings: Company.expiryAlertDays (default 30) and Company.transferOverdueDays (default 3).
TRANSFER_SHORT shows for 30 days after receipt (TRANSFER_SHORT_ALERT_DAYS = 30, a constant, not a
setting). Scope: a scoped role sees only its home project's alerts. Company-wide roles see all
projects. EDIT_REQUESTS_PENDING goes to STORES_MANAGER only.
- `GET /alerts` (every role) returns `{ alerts, counts }`, `counts` holding every type (zero
  included). Alerts sort by type in the order above, then project name, then item code.
- Archived projects (ruling M3a-R5): MIN_QTY, EXPIRY_SOON/EXPIRED, PLAN_REACHED/PLAN_EXCEEDED and
  PRICE_PENDING read ACTIVE projects only. An archived project refuses receipts, issues and price
  entry (`PROJECT_ARCHIVED`), so those alerts could never clear. TRANSFER_OVERDUE and
  TRANSFER_SHORT are unaffected: archiving is refused while a transfer is in transit, and a short
  receipt's alert ends after its 30 days anyway. Plan vs actual of an archived project still reads.
- Each rule is one query through `ProjectAccessService.scopeFilter()`. Transfer alerts reach a
  scoped role from either end (source or destination), as the transfers list does, and name the
  destination as their project.
- The clock is `AlertsClock.now()`, an injectable, so the boundaries are tested at fixed instants
  (00:30 in Nairobi is the next company day while UTC is still on the previous one).

**Consequences.** An alert disappears when its cause does: a top-up, a void, a price set, a
receipt, a decision, or a setting change. Nothing is acknowledged or snoozed. Every request
recomputes every rule, which is cheap at pilot scale; a slow tenant would get indexes or a cache
before any stored alert state.

---

## D-026 — Plan matching and the over-plan approval

**Date:** 2026-11-20
**Status:** Accepted for M3a.

**Context.** HANDOVER 7.6 defines a `PlanLine(projectId, itemId, block?, element?, plannedQty)` and
an actual of "net issued (issues minus returns-from-site) matching the same project/item and, when
set on the plan line, the same block/element". It leaves open how a return, which carries no tags,
is matched, and it offers a project setting to require STORES_MANAGER approval for issues beyond
plan without saying who is held to it or how the held issue reaches the manager.

**Decision.** Plan matching and the over-plan approval. A plan line (item, block?, element?) matches
an issue for the same project and item when each field the line sets is equal. A line with no block
counts every block. A return from site counts against a line only through the issue it names: it
inherits that issue's block and element. A return with no source counts only against lines that set
neither field. Actual = issued − returned, live rows only. With `Project.requireApprovalOverPlan`, a
STOREKEEPER's issue that would push any matching line's actual above its plan is refused with
`PLAN_APPROVAL_REQUIRED`. The details name the lines, and the UI offers "request approval", which
files an `EditRequest` of the new kind `ISSUE` (`movementId` null, `proposed` = the issue body). A
stores manager's approval creates the issue as the approver, re-checking stock. STORES_MANAGER
issues are never blocked. They are the approvers.
- `planLineMatches` (pure) and `PlansService.actuals` (SQL, a LEFT JOIN from each return to its
  source issue) state the one predicate. Plan-line block and element go through
  `ProjectListsService.normaliseIssueTags`, as issues do (D-025), so with lists both hold the
  list's canonical spelling. Tags compare case-insensitively, lower() on both sides in SQL and
  `toLowerCase` in the pure matcher (ruling M3a-R14, amended 2026-11-20): with a project's lists
  empty, issues keep free-text spellings, and "Block A" and "block a" name one block. `plan_lines_unique` on (project, item, lower(block),
  lower(element)), a missing tag counting as '', surfaces as 409 `PLAN_LINE_TAKEN`, so two lines
  that would match the same issues cannot both exist (amended 2026-11-20, M3a hardening; the
  index first compared exact spellings). The migration that made it case-insensitive refuses to
  deploy while case-duplicates exist and names them.
- `PlansService.assertWithinPlan` runs in `MovementsService.createIssue`'s `afterInsert` hook: after
  the issue row is inserted and the final-state stock guard has passed, still under the item's
  ledger lock that every issue of the item takes (ruling M3a-R13, amended 2026-11-20; it first ran
  before the insert, so an over-plan issue that was also short of stock or back-dated beyond the
  limit was told PLAN_APPROVAL_REQUIRED, and the approval then failed on the real refusal). The
  actual it reads counts the new row, and a line refuses when actual > planned; throwing rolls the
  insert back. Two concurrent issues each within plan alone therefore serialise, and the second
  reads the first's quantity and is refused. Reaching the plan exactly is within it; only exceeding
  it is refused.
- New issues are checked, and so is a STOREKEEPER's direct correction of an issue (ruling M3a-R10,
  amended 2026-11-20). `CorrectionsService.correctMovement` runs `assertWithinPlan` on the ISSUE
  replacement after the original is voided and the replacement inserted, so the actual excludes
  the one and counts the other; without it, issuing within plan and correcting upward was a
  two-step bypass of the rule. An approved CORRECT request (`ctx.editRequestId`) does not run it,
  and a STORES_MANAGER's correction passes it: both are the approver's act.
- H-R1 (amended 2026-11-20, M3a hardening) refines M3a-R10: the correction is held only when it
  raises the actual of a line that ends over plan. `PlansService.assertCorrectionWithinPlan` reads
  the same actuals query after the void and replacement, derives each line's actual before (the
  original put back, the replacement taken out, through `planLineMatches`), and refuses a line only
  when its actual after is above both its plan and its actual before. Lowering, keeping, or changing
  only tags or date is allowed, unless it moves quantity onto another line that ends over plan. In correct mode the web offers "Request approval" on the refusal,
  which files a CORRECT edit request carrying the refused replacement; the API accepts it at any
  age (D-021).
- An ISSUE request is filed by a STOREKEEPER for their own project (checked through
  `ProjectAccessService`), with `proposed` parsed by `createIssueSchema`. Approval locks the request
  row, then calls `createIssue(proposed)` as the approver, linking the row (`editRequestId`) and
  recording it as the request's `replacementMovementId`. Stock, project-list and back-date checks
  apply at the approver's role (D-021); any refusal leaves the request PENDING.

**Consequences.** Plan vs actual is computed on read and never stored, so voiding an issue or a
return moves the figures at once. Several ISSUE requests may be pending at once (the one-pending
index ignores null movement ids), and each is judged against the ledger at its own approval. A
manager approving an over-plan issue knowingly overruns the plan; the PLAN_EXCEEDED alert (D-027)
reports it.

---

## D-025 — Project lists constrain issues once they exist

**Date:** 2026-11-20
**Status:** Accepted for M3a.

**Context.** HANDOVER 8.4 names block, floor and element as the issue tags a project standardises,
and M1 let an issue carry any text for them, so the pilot's data and spreadsheets hold free spelling
(slab, Slab, SLAB). Making the lists mandatory at once would break every project that has none, and
leaving them advisory would never fix the spelling (section 14).

**Decision.** Project lists constrain issues once they exist. A project has optional lists of BLOCK,
FLOOR and ELEMENT values. While a kind's list is empty, an issue accepts free text for it, as in M1,
so the pilot's data and spreadsheets keep working. Once a list has entries, the server accepts only
listed values, matched case-insensitively and stored in the list's canonical spelling. That
normalises slab/Slab (section 14). Apartment stays free text, since section 8.4 names only block,
floor and element.
- `ProjectListsService.normaliseIssueTags` is the one rule. A miss is 422 `TAG_NOT_IN_PROJECT_LIST`
  `{ field, value }`; an absent tag stays absent.
- It runs after the scope check and before the pure `entryFor`, through
  `MovementsService.normaliseEntry`, which both a direct issue and a correction's replacement
  (so an approved edit request too) call. A foreign project is FORBIDDEN, not a tag error.
- Entries are added or removed, never renamed (no UPDATE grant), by STORES_MANAGER, audited as
  `PROJECT_LIST_ADDED` / `PROJECT_LIST_REMOVED`. Uniqueness is per (project, kind), ignoring case.

**Consequences.** Removing every entry of a kind returns that kind to free text. Removing an entry
never touches movements that used it: history keeps the spelling it was stored with, and a
correction of such a movement must pick a currently listed value. Returns and other types carry no
tags, so they are unaffected.

---

## D-024 — Every server-computed day is a day in the company's timezone

**Date:** 2026-11-19
**Status:** Accepted for M3a. Supersedes D-017.

**Context.** D-017 left the product with two clocks: the item card displayed the reader's local day
while the window and the back-dating limit counted whole UTC days, so at 01:00 in Nairobi a
storekeeper's own entry was dated the 4th and fell outside a `from=` window of the 4th. D-017 named
the fix (a company timezone) and the list of what it would change. M3a's alerts need it too:
"expires within 30 days" and "dispatched more than 3 days ago" are day counts somebody reads, and
a day that starts at 03:00 local time is the wrong day for half the morning shift.

**Decision.**
- `Company.timezone` is an IANA zone name, `VarChar(64)`, default `Africa/Nairobi`. It is read
  through `GET /company` (every role) and changed through `PATCH /company` (MANAGEMENT, audited
  `COMPANY_UPDATED`). A name the runtime's zone database does not know (`isValidTimeZone` in
  `packages/shared/src/time.ts`) is refused with 422 `INVALID_TIMEZONE`. `GET /me` and the session
  a login, signup or refresh returns carry `company.timezone`.
- Every day the server computes is a day on the company's wall clock, through the shared helpers
  (`dayInZone`, `addDays`, `zonedDayBounds`), never through UTC truncation:
  - `isBeyondBackdateLimit(occurredAt, limitDays, tz, now)` compares `dayInZone(occurredAt, tz)`
    with `addDays(dayInZone(now, tz), -limitDays)`.
  - The item card's `from`/`to` are `YYYY-MM-DD` days (`itemCardQuerySchema`; an ISO instant is
    refused). The service turns them into `zonedDayBounds(from, tz).start` and
    `zonedDayBounds(to, tz).end`, so a DST day keeps its true length.
  - M3a's alert windows (expiry, overdue transfers) use the same helpers.
  - Amended 2026-11-20 (H4): days are strict. `parseDay` rejects a day that is not on the calendar,
    so `addDays('2026-02-30', 0)` throws, and every day-string schema in `@raseed/shared` (item
    card window, receipt `expiryDate`, asset `expectedReturn`) is the one `calendarDay`, which
    answers 422. `zonedDayBounds(day, tz).start` is the first instant whose `dayInZone` is `day`:
    where local midnight falls in a DST gap (Asia/Beirut, America/Havana) the day starts at the
    first existing instant (01:00 local), not at a nonexistent midnight that resolved to the
    previous day.
- The web reads the zone through one hook, `useCompanyTimeZone()` (the session's
  `company.timezone`), and shows every instant as a day through one helper,
  `dayInZone(instant, timeZone)`. That covers the item card, the transfers list and detail, the
  return-source picker, edit requests and the audit log. No code path slices an ISO string or reads
  the device's calendar to get a day. The card sends its date inputs' days as they are, and the
  audit log turns its filter days into `zonedDayBounds` instants.
- Date inputs offer company days. A form defaults to the company's today, and its `max` is the
  company's today. On the movement and dispatch forms, the back-dating lower bound
  (`earliestAllowedDay`) counts from the company's today, so `min <= max` whatever zone the device
  is in. `instantFor(day, now, timeZone)` sends the moment of entry for the company's today and
  noon UTC for any other day. Noon UTC is the same calendar day in every zone from UTC-11 to
  UTC+11, which covers every market this is sold in.

**Consequences.**
- The card's display and its window agree by construction, whatever zone the reader's device is in.
  D-017's one-day disagreement at the boundary is gone.
- A reader travelling outside the company's zone sees company days, not their own. Accepted: the
  ledger is the company's record, and two readers must never date one row differently.
- Changing the timezone re-dates nothing stored (instants are instants) but moves every day
  boundary from then on, including which rows a saved window covers. It is audited for that reason.
- Every day the web displays is a company-zone day. No screen is deferred.
- Tested with the process zone pinned to UTC (web) and with explicit instants on either side of
  midnight in Nairobi (API), so a pass cannot come from the machine's own zone.

---

## D-023 — The audit log reader is MANAGEMENT only

**Date:** 2026-11-19
**Status:** Accepted for M2

**Context.** HANDOVER section 13 asks for a read-only audit log. Section 4 gives management users, settings and billing, and the trail exposes all three.

**Decision.** The audit log reader (`GET /audit-logs`) is MANAGEMENT only. Stores managers see a movement's void and approval history on the item card instead.

**Consequences.**
- Other roles get 403 `FORBIDDEN`; no per-project scoping is needed on the trail.
- Paging is a keyset over (at, id), newest first, so rows written between pages never shift later pages.
- Rows with no actor (signup, login) return `actor: null`.

---

## D-022 — Transfers: one receipt per transfer, shortfalls are final, in transit blocks archiving

**Date:** 2026-11-19
**Status:** Accepted for M2

**Context.** HANDOVER section 7.5 describes a two-step transfer: the source dispatches (status
DISPATCHED, TRANSFER_OUT rows, goods in transit), the destination confirms received quantity per
line (RECEIVED, or PARTIALLY_RECEIVED when any line is short, TRANSFER_IN rows), a discrepancy
raises a red alert with the difference and its value, and the source may cancel only while
DISPATCHED. It left open whether a short line can be received again later, what an inactive item
does, what happens to a project archived with goods on the road, and where the discrepancy lives.

**Decision.** Receiving is one confirmation per transfer, and any shortfall is final: section 7.5
has no second receipt, and a later correction is an ADJUSTMENT. Inactive items may be dispatched
and received, because the stock physically exists and refusing it would strand goods in transit.
A project with a DISPATCHED transfer in either direction cannot be archived
(`PROJECT_HAS_TRANSFERS_IN_TRANSIT`). The discrepancy ((sentQty − receivedQty) × line unitCost) is
listed with every transfer. It is computed when read, from the stored received quantity and the
line's current unitCost, so it follows a revaluation of the source (D-018); only the
TRANSFER_RECEIVED audit row's `discrepancies` is a frozen snapshot of the value at receipt. The red alert surface that section 7.5 point 3 asks for is M3's alerts engine,
which reads the same records.

**Consequences.**
- Receipt and cancel lock the transfer row FOR UPDATE before any item lock and re-check DISPATCHED
  under it, so a racing receive and cancel serialise: one wins, the other is
  `TRANSFER_NOT_IN_TRANSIT`. The transfer row therefore precedes the ledger locks in the global
  lock order, like an edit request (D-021).
- The receipt names every line exactly once (`TRANSFER_LINES_MISMATCH` otherwise); a line received
  at zero gets `receivedQty` 0 and no movement. The audit row carries the discrepancies per line.
- Cancel reverses each TRANSFER_OUT with the same VOID row and flag a void writes (D-020), at the
  dispatch's date, through a narrow `CorrectionsService.voidTransferMovement`; transfer rows stay
  refused by `/movements/:id/void` (`MOVEMENT_NOT_VOIDABLE`).
- Dispatch takes FOR KEY SHARE on both project rows and archive takes FOR UPDATE on its own, so a
  dispatch and an archive of either project cannot interleave.
- In-transit quantity is reported beside the balance (`inTransitQty`), never inside `qty`: it
  belongs to neither store until received.

---

## D-021 — Edit requests: who files, who decides, and what a failed approval leaves

**Date:** 2026-11-19
**Status:** Accepted for M2

**Context.** HANDOVER section 7.4 sends a storekeeper's edit after the 24-hour window through an
`EditRequest` that a STORES_MANAGER approves or rejects, executed as a void plus a new movement,
linked to the request. It left open who may file, whether the API should enforce the window at
filing time, how many requests may be open, who decides, and what a failed approval does.

**Decision.** Only the movement's creator may file one, at any age. Within 24h the UI offers
direct action instead, but the API accepts a request either way, so no clock edge can strand one.
One pending request per movement (a partial unique index, surfaced as `EDIT_REQUEST_PENDING`).
Only STORES_MANAGER decides (sections 4 and 7.4 name only that role). On approval, the void and
replacement rows are created by the approver, with the request linked. The approver's role
therefore applies to the back-date limit, which is the point of sanctioning it. An approval that
fails (stock, an already-voided target) leaves the request PENDING with the error returned, and
the manager can reject it.

**Consequences.** Approval locks the request row first, then calls `CorrectionsService`, which
takes the item locks; the request row precedes the ledger locks in the global lock order. The
whole request is one transaction, so an error from the correction rolls back the status change
and the request stays PENDING. Two concurrent approvals serialise on the request row: one is
APPROVED, the other `EDIT_REQUEST_NOT_PENDING`. The request's `projectId` is always derived from
the target movement, never from input. A CORRECT request's replacement is validated at filing
time by the same parser the direct correction uses, so the two cannot drift; it is validated
again at approval against the then-current ledger.

**Amendment (ruling H-R5, 2026-11-20): filing refuses an archived project.** `create` calls
`ProjectAccessService.assertWritable` on the target's project (the movement's, for VOID and
CORRECT; the proposed issue's, for ISSUE), so a request against an archived project is refused
`PROJECT_ARCHIVED` at submit rather than filed and then refused at approval.

**Amendment (M14 Task 3, audit-09 T-09c, 2026-12-14): filing checks the ids the body names.** The proposed item (a
CORRECT replacement's or an ISSUE's) must be the company's, else 404 `NOT_FOUND`; a RETURN_FROM_SITE replacement's
`sourceMovementId` must be a live ISSUE of the same project and item, else 409 `RETURN_SOURCE_INVALID`
(`MovementsService.assertReturnSource`). The returnable quantity is still judged at approval, after the target is voided.

---

## D-020 — Who may void or correct a movement, and which movements cannot be

**Date:** 2026-11-19
**Status:** Accepted for M2

**Context.** HANDOVER section 7.4 lets the creator void or edit their own movement within 24
hours of `createdAt`, sends anything later through an edit request, and lets STORES_MANAGER and
MANAGEMENT void directly with a reason. The ledger is append-only (section 7.2), so a void is a
reversal row and an edit is a void plus a re-entry. Three things were left open: what MANAGEMENT
may do beyond voiding, which rows a void may target at all, and what a correction may change.

**Decision.** Stores managers and management can void any movement directly with a reason. A
stores manager can also correct any movement directly; MANAGEMENT cannot correct (ruling R3:
section 7.4 names it for direct void only, and M1 gives it no movement-entry route, so it has no
replacement to enter). The creator, while a storekeeper, can void or correct their own movement
within 24h of `createdAt` -- server time, never `occurredAt`; for a correction's replacement, of
the first entry's (see the amendment below) -- and afterwards can only request an edit. Anyone else, an accountant included, can do neither.

A VOID row carries the target's `occurredAt`, opposite direction and same quantity, so the pair
cancels in place; the back-date limit does not apply to it, because it reverses a row at that
row's own date. Some rows cannot be voided: TRANSFER_OUT and TRANSFER_IN (use the transfer's
cancel), VOID (re-enter instead), and an ISSUE that live returns name (void those first). The
same holds for correcting them, because a correction voids the original: an issue's returns are
valued at its replayed cost (D-019), and would silently lose that source.

A correction keeps the type and project and may change everything else, the item included. Its
replacement passes every create check (scope, inactive item, back-date limit by the actor's
role, return-source rules) except the per-row balance compare, and the void and replacement are
judged together on the request's final ledgers (D-016): correcting a receipt of 100 to 95 after
90 were issued succeeds, though voiding it fails.

`actionsFor` (`apps/api/src/movements/movement-actions.ts`) is the single statement of this
table. The item card shows its result per row; `CorrectionsService` enforces it.

**Amendment (ruling R7, 2026-11-19): the window runs from the movement's first entry.** A
correction's replacement is a new row with a new `createdAt`, so measuring from the row's own
`createdAt` let a storekeeper keep a movement editable forever by correcting it at hour 23. The
replacement -- a direct correction's and an approved edit request's alike -- is now inserted with
`movements."editWindowFrom"` = the replaced row's `editWindowFrom ?? createdAt`, and `actionsFor`
measures the window from `editWindowFrom ?? createdAt`. Section 4 forbids editing "a movement older
than 24h without approval", and a movement's age is its first entry, not its latest correction.
The column is nullable (rows entered directly keep NULL and their window runs from `createdAt`),
added by an additive migration, and insert-only: it is in no UPDATE grant, so the application
cannot reopen a closed window. Cost if wrong: a storekeeper who corrects at hour 23 cannot correct
the correction an hour later without approval.

**Amendment (ruling H-R3, 2026-11-20): an archived project's rows carry no actions.** An archived
project is read-only (section 5.6) and `assertWritable` already refuses a void or correction in it
with `PROJECT_ARCHIVED`, but the card still offered the buttons. `actionsFor` now takes
`projectArchived` and gives nothing, to anyone, for a row in an ARCHIVED project; the item card
reads the status of the page's projects and passes it. The service's refusal is unchanged and
remains the guarantee; the card merely stops offering what it would refuse. `CorrectionsService`
passes `false`, having run `assertWritable` first, so an archived project still answers
`PROJECT_ARCHIVED` rather than `FORBIDDEN`.

The same ruling (H-R5) extends it to late price entry: the card's "enter price" control is hidden
on a row of an archived project (`setPrice` already refuses `PROJECT_ARCHIVED`), and the row still
reads "Price pending".

**Consequences.**
- A creator past the window is refused `EDIT_WINDOW_CLOSED` (403), not `FORBIDDEN`, so the
  client can offer the edit request instead.
- Edit-request approval (Task 6) runs the same void and correct paths as the approver, a stores
  manager, and both rows carry the request's id.
- A storekeeper whose role changes to accountant loses the window on their own rows: section 4
  gives accountants no quantity changes.
- The card's buttons do not know about live returns; voiding such an issue is refused
  `MOVEMENT_HAS_DEPENDENTS` by the service.

---

## D-019 — A return from site takes the replayed cost of the issue it names

**Date:** 2026-11-19
**Status:** Accepted for M2; answers Q6

**Context.** HANDOVER section 7.3 has a `RETURN_FROM_SITE` re-enter "at the cost it was issued
at (or current avg if not traceable; document choice)". The schema gives a return two ways to
carry that cost: `sourceMovementId`, naming the issue, and `sourceUnitCost`, a stored copy of a
cost. A stored copy is right when the cost is fixed somewhere this ledger cannot see -- a
transfer's source project (D-018) -- but an issue's cost is not fixed. It is the average at the
issue's position, and a late price on an earlier receipt, or a back-dated receipt, revalues it
on the next replay. A copy taken when the return was written would go stale at exactly that
moment, and keeping it true would need a second write path that rewrites returns whenever the
issues they name are revalued.

**Decision.** A return from site takes the replayed cost of the issue it names. It reads that
cost in the same fold, not a stored copy, so a later price on an earlier receipt revalues the
return too. With no issue named, it enters at the current average (Q6 as ruled). The return's
`occurredAt` must be ≥ the issue's.

In the engine (`replay.ts`, `inboundCost`) the fold keeps the unrounded unit cost of every row
that has contributed so far, and a priced inbound row enters at the first of: the named issue's
cost, for a `RETURN_FROM_SITE` whose `sourceMovementId` is in that map; `sourceUnitCost`;
`unitPrice`; the running average. `pricePending` still enters at zero ahead of all of them.

**Consequences.**
- `sourceUnitCost` is written only for `TRANSFER_IN` (D-018). A return never stores one.
- The issue is in the map only if it contributed and was replayed before the return. That is
  why the return write path must refuse a return dated before its issue; without that rule the
  return would silently fall back to the average. A return naming a voided issue also falls back
  to the average: the voided issue never left the store, so it has no cost to give back.
- While the receipt behind the issue is still price-pending, the issue leaves at the provisional
  average and the return follows it; pricing the receipt revalues both in one replay, which is
  what section 7.3's late price entry already promises for every later movement.
- An untraceable return onto an empty balance still enters at zero, as M1 pinned: the average
  of nothing is nothing, and inventing a cost would be worse.

---

## D-018 — Transfer costs propagate across ledgers

**Date:** 2026-11-19
**Status:** Accepted for M2

**Context.** HANDOVER section 7.3: a TRANSFER_OUT leaves at the source average and the matching
TRANSFER_IN enters the destination at that same unit cost. The destination's replay cannot see
the source ledger, so the cost has to be stored on the destination row (`sourceUnitCost`) and on
the transfer line (`unitCost`). The source average is not fixed: a late price, a back-dated
movement or a void at the source revalues its TRANSFER_OUT after the fact (D-012), and a stored
copy that is not kept in step goes stale silently.

**Decision.** Transfer costs propagate across ledgers. The TRANSFER_IN.sourceUnitCost and
TransferLine.unitCost columns are kept equal to the source TRANSFER_OUT's replayed unitCost. This
happens inside recompute, so a late price, a back-dated movement or a void at the source revalues
the destination too. Termination: a receipt's occurredAt must be ≥ its dispatch's occurredAt, so
cost only flows forward in time. A ledger replayed more often within one propagation than the
item has live transfer lines, plus one, throws INTERNAL as a safety net, never a business answer.

**Consequences.**
- It lives in `ValuationService`'s private per-ledger recompute, which both `recompute` and
  `assertNoNewNegatives` go through, so every write path propagates without knowing it. A
  worklist starts at the written ledger; each TRANSFER_OUT whose stored unit cost the replay moved
  rewrites its line and its live TRANSFER_IN, and enqueues the destination ledger.
- The common save pays nothing: only a TRANSFER_OUT whose unit cost actually changed triggers the
  extra reads. A line still in transit has no TRANSFER_IN, so only its `unitCost` moves.
- No new lock: the ledger lock is the item row, which covers that item's ledger in every project.
- The ledgers propagation reaches change cost, never quantity, so they cannot add a negative
  position; the caller still judges only the ledgers it wrote, on the first ledger's result. That
  result's cost figures can be stale after a cycle (a chain that comes back into the first ledger
  rewrites it later); no caller reads cost from it.
- The bound is per ledger, not a flat count (review ruling R5). The worklist converges one
  transfer hop per round at worst: each replay of a ledger revalues its outgoing transfers from
  TRANSFER_IN costs that are only one hop fresh. Because cost flows forward in time, each round
  settles at least the earliest stale hop, so no ledger needs more replays than the item has live
  (not cancelled) transfer lines, plus one; exceeding that is a true cycle, which the
  forward-in-time argument says cannot exist. A flat cap would have turned ordinary data -- two
  sites shuttling an item weekly for a year -- into a 500 on a legitimate late price or void.
- The worst case is quadratic in an item's transfer lines (k alternations between two sites take
  about 2k replays, each reading a ledger). Acceptable at pilot scale; revisit with M4's import
  volumes, measuring first.

---

## D-017 — A movement is DISPLAYED in the reader's local day and FILTERED by whole UTC days

**Date:** 2026-11-12
**Status:** Superseded by D-024

**Context.** `occurredAt` is not one shape. `movementBody.instantFor` sends a back-dated movement
as noon UTC -- the same calendar day in every timezone this product is sold in -- and today's
movement as the actual instant of entry, so that a delivery recorded at 08:00 is not filed at
midday. `CardTable` dated every row with `occurredAt.slice(0, 10)`, which is the UTC day. That is
correct for the first shape and wrong for the second: at 01:00 in Nairobi (UTC+3) the instant of
entry belongs to the previous UTC day, so the card dated a storekeeper's own entry yesterday.

An earlier ruling on this branch said the slice was right because `occurredAt` is always UTC
midnight. It is not, and that ruling is superseded here.

**Decision.** The item card renders the **local** calendar day, from local date components through
the existing `localDay` helper. That is right for both shapes: a noon-UTC row is the same day
everywhere, and today's real instant is by definition the reader's own day. Not
`toLocaleDateString` -- section 12 requires Western digits and a stable order in both languages,
and `toLocaleDateString('ar')` answers `4‏/11‏/2026` with embedded right-to-left marks (and
`٤‏/١١‏/٢٠٢٦` under a region variant such as `ar-EG`).

The date **window** is unchanged: `ItemCard`'s `startOfDay`/`endOfDay` send
`T00:00:00.000Z`/`T23:59:59.999Z`, because whole UTC days are what the API counts in. The Company
row carries no timezone, and adding one is the migration `isBeyondBackdateLimit` already defers to
M3's reports, where a day boundary changes a number somebody reads.

**Consequences.**
- The two halves disagree by one day at the boundary, for today's entries only: an entry made at
  01:00 in Nairobi now displays as the 4th while a `from=` window of the 4th excludes it. A reader
  who filters to "today" on an early-morning shift can see a row they just entered drop out of the
  window it is dated in. Accepted for M1 over guessing at a company timezone.
- **This is now the only place the UTC/local split is visible.** Everything else that reasons
  about a day -- the back-dating limit, the window, the replay's ordering -- is UTC throughout and
  consistent with itself. When M3 adds a company timezone, this entry is the whole list of what
  has to change.
- Tested with the process clock pinned to `Africa/Nairobi`, because on a UTC machine the defect and
  the fix render identically and the test would assert nothing.

---

## D-016 — A movement is refused for the negative positions it ADDS, not for the ledger's history

**Date:** 2026-11-11 (amended the same day: the residual below was ruled in, not deferred)
**Status:** Accepted

**Context.** `MovementsService.create` inserts, recomputes, and then refuses the request when
the replay reports any position where the running balance went below zero. That check was
unconditional, which refused two different things at once.

An inbound movement can only raise the running balance from its own position onward and leaves
every earlier row untouched, so a non-empty `negativeAt` after a receipt says the ledger was
ALREADY negative -- and the refused receipt is the movement that repairs it. HANDOVER section 14
has exactly that ledger arriving with the pilot's history, to be imported and REPORTED rather
than silently fixed. No M1 HTTP path can produce a pre-negative ledger, which is why nothing
reached the defect before M4 would have.

Scoping the check to outbound movements fixes that half and leaves the mirror of it: a
historical negative position stays in `negativeAt` for the life of the ledger, so every later
outbound is refused as well. An imported item whose balance has been repaired to 10 could be
received into and never issued from. That is not reporting a data-quality problem; it is an
outage with a 409 attached, and it reads as an intentional rule ("an outbound is refused
whenever this item was ever negative") rather than as an oversight.

**Decision.** Refuse a movement for the negative positions it ADDS, and nothing else. After the
replay, the ledger is replayed again WITHOUT the row just inserted
(`ValuationService.negativeWithout`), and only a position in the new verdict that is absent
from the old one is a refusal. *(Amended 2026-11-19, M2: `negativeWithout` is replaced by
`assertNoNewNegatives`, which rebuilds the old verdict from the request's whole delta -- inserts
and void-flag flips -- and only when the new one is non-empty. See the last consequence.)* The
response carries both: `addedAt` is why the movement was refused, `negativeAt` is every position the reader still has to fix.

The direction check stays as the outer condition. It is the cheap half of the same rule -- an
inbound movement cannot add a negative position, so it is not made to prove it with a second
replay -- and `setPrice` exempts itself on the same argument. Filtering `negativeAt` by position
instead of diffing it would be wrong rather than merely incomplete: on a deeply negative ledger
the rows after a legitimate receipt are still negative, and legitimate.

**Consequences.**
- Cost: one extra ledger replay, paid only by an outbound movement on a ledger that already
  reads negative somewhere. The healthy path pays nothing, and a pure replay over a ledger that
  was just read and replayed anyway is the cheapest half of the request.
- The identity the second replay relies on -- "the rows now, minus mine" is the ledger as it was
  -- holds only inside the transaction that inserted the row and still holds the ledger lock.
  `negativeWithout` documents that; it must never be called by a reader.
- `recompute` rewrites `unitCost` and `totalValue` only, and a negative position depends on
  quantities, directions and void state, so running the comparison after the write changes no
  answer.
- An imported negative ledger behaves as section 14 asks: every position below zero stays
  flagged on the item card (`negative: true`), the stock on hand is issuable, and a movement
  that would take the balance below zero at its own date is still refused -- including a
  back-dated one on an item whose history is already negative.
- A genuine over-issue is still refused before any row is written, by the available-quantity
  compare. That check and this one are independent: `movements.e2e-spec.ts` keeps both controls,
  because a refusal test satisfied by the compare proves nothing about the replay gate.
- **Amended 2026-11-19 (M2 Task 3).** The rule is now judged on a request's FINAL state, once,
  however many rows the request writes: `ValuationService.assertNoNewNegatives({ keys,
  insertedIds, voidedIds })` recomputes each ledger and diffs it against the ledger as it was.
  - **Healthy path: one replay.** A ledger that reads no negative position after the write cannot
    have gained one, so it passes on the recompute's own read and replay -- an outbound save costs
    what it cost in M1. The inbound exemption is unchanged: an inbound-only request is recomputed
    and not judged at all.
  - **Reconstruction only on a ledger that reads negative after the write.** The pre-request
    ledger is then rebuilt in memory from the same rows the recompute read: the request's inserted
    rows dropped, and the rows whose `voided` flag it flipped read as live again. No second read.
  - **Why it is exact.** The caller holds the item lock (`lockLedgers`) from before its first
    write to after the guard, so its own inserts and void-flag flips are the only changes those
    ledgers have seen. The other columns a request may update -- `unitPrice`, `pricePending`,
    `unitCost`, `totalValue`, `sourceUnitCost` -- never move a quantity, so they cannot change a
    negative position.
  - **Why the delta is required.** `negativeWithout` dropped the inserted row only, which stops
    being the old ledger once a request can void: a void flips its target's `voided` flag, and a
    ledger with the VOID row filtered out still reads the target as voided. Both arrays are
    therefore mandatory, and a caller with nothing to report passes `[]`. A void path that forgot
    its `voidedIds` would rebuild a "before" with the void already applied and could pass a
    request that created a negative, so the omission has to be visible at the call site.
- **Amended 2026-12-03 by D-037** (a correction's replacement may land in a stretch that was already negative, if it leaves the balance at its own position no lower than it was).

---

## D-015 — Every user takes a seat in exactly one project; a home project is mandatory

**Date:** 2026-11-08
**Status:** Accepted for M1

**Context.** HANDOVER section 5.3 excepts company-wide roles from "every user belongs to
exactly one project", while section 18's Q1 assumption says every user, management
included, consumes a seat. Q1 is still unanswered.

**Decision.** Follow Q1. `homeProjectId` is mandatory on create and cannot be set to null
on update, for every role. Making it nullable would let a company create unlimited
MANAGEMENT users that consume no seat, the free-seat hole the founder auto-assignment
closed. Seat revenue is the pricing mechanism, so an exception that large should be a
deliberate product decision, not a side effect of a nullable column.

**Consequences.**
- A second MANAGEMENT or STORES_MANAGER cannot be created before any project exists. This
  matches section 8.2's onboarding order (company profile, first project, invite users).
- A row that already has no home project (the founder, before their first project) may be
  renamed, but a role change must name a home project (`HOME_PROJECT_REQUIRED`).
- A user homed in an archived project can still be renamed or re-roled. Section 5.6 makes
  the project's data read-only, not its people unmanageable: a manager must be able to
  re-home someone out of an archived site. Only the home-project change and reactivation
  paths check the archive.

---

## D-014 — Every tenant-scoped foreign key is composite on `(companyId, id)`

**Date:** 2026-11-08
**Status:** Accepted

**Context.** Foreign keys are not subject to row level security. A single-column
reference such as `Movement.projectId -> projects(id)` is therefore checked against every
company's rows, and lets one tenant's row point at another tenant's: the constraint is
satisfied, RLS never sees the check, and the Prisma extension only filters queries the
application writes.

**Decision.** Every tenant table carries `@@unique([companyId, id])` as a reference target,
and every tenant-scoped reference names the pair: `User.homeProject`, `Item.category`,
`Movement.project`, `.item`, `.createdBy`, `.voidsMovement`, `.sourceMovement`, and
`ItemBalance.project`, `.item`. A row can only reference a row of its own company, and the
database is what says so.

**Consequences.**
- An optional composite reference cannot use `ON DELETE SET NULL`: nulling the pair would
  null the `NOT NULL` `companyId` beside the nullable id. Every composite reference is
  `ON DELETE NO ACTION` instead.
- So `User.homeProjectId` no longer nulls when its project is deleted, and
  `DELETE FROM projects` raises a foreign-key violation unless the caller clears
  `homeProjectId` first, in the same transaction. A whole-company cascade still succeeds,
  because `User.company` is the single-column reference it always was.
- Whoever writes the project-delete endpoint meets this as a stated rule rather than as a
  runtime error. M1 has no such endpoint: a project is archived (section 5.6), not deleted.

---

## D-013 — The inbound cost falls back to the running average, and every stored money figure derives from the cost printed beside it

**Date:** 2026-11-08
**Status:** Accepted

**Context.** Section 7.3 fixes the moving average but leaves two things undecided. An
inbound movement may arrive with no cost of its own (a return from site, a transfer in),
and open question Q6 asks what it is then worth. Separately, a user sees two groups of
money figures — a movement's `unitCost` with its `totalValue`, and a balance's
`balanceAvgCost` with its `balanceQty` and `balanceValue` — and if each is rounded from
full precision independently, the figures on an item card do not multiply out by hand.
That is a trust problem rather than an accuracy one: the client's requirement is a card
they can check against their own spreadsheet.

**Decision.** Two rules, each stated once. The wording is the valuation engine's own, from
Task 4's report, rather than a paraphrase of it.

**Inbound cost.** An inbound movement enters at `sourceUnitCost ?? unitPrice ?? the
current average` — the cost established where it came from, else the price entered on
it, else the average of what is already on hand (HANDOVER §7.3's "or current avg if
not traceable", Q6). At a zero balance there is no average, so an untraceable return
onto nothing enters at zero and adds no value. That is deliberate: the alternative is
inventing a cost for stock whose cost nothing records.

**Stored money figures.** Every stored money figure is derived from the rounded unit
cost printed beside it, so any pair a user can see multiplies out by hand:
`totalValue` from the row's stored `unitCost`, `balanceValue` from the stored
`balanceQty` and `balanceAvgCost`, and the `ItemBalance` value from the stored
quantity and average. Values are derived, never accumulated from earlier rows, so a
cached balance cannot drift from the numbers that explain it; and the running average
is carried at full precision for the whole fold, so a long ledger does not accumulate
rounding error. Rounding happens only on the way out: 4dp for unit and average costs,
2dp for money, 3dp for quantities. The accuracy given up is bounded by half a unit in
the fourth decimal place times the quantity — sub-cent on realistic data, and
invisible beside the trust cost of a column that does not multiply out.

**Consequences.**
- The fallback is stated for `RETURN_FROM_SITE` by section 7.3 and Q6 and generalised here
  to `TRANSFER_IN`: whichever inbound type arrives without a traceable cost, a missing
  source cost degrades the valuation to the current average instead of destroying it with a
  zero. The one case that does enter at zero is an untraceable inbound onto an empty
  balance, where there is no average to fall back to; a test pins it so it reads as
  deliberate.
- Section 7.3's own example multiplies out at every layer: 100 @ 800 with 50 @ 860 averages
  820, an issue of 60 is valued at 49,200.00, and 90 remain worth 73,800.00 — asserted in
  the engine's unit tests, in the API e2e suite, and on the rendered item card.
- Both return types are M2, so the inbound fallback is written and tested before any
  endpoint can reach it.

---

## D-012 — A recomputation replays the whole ledger, never part of it

**Date:** 2026-11-08
**Status:** Accepted for M1, on the measurement below. **Superseded by D-195** (M24): a write replays from the last
trusted checkpoint before its earliest affected row; the whole ledger only in D-195's four cases.

**Context.** The moving average is order-dependent, and three things reorder a ledger after
the fact: a back-dated entry, a price set late on a pending receipt, and a void (section
7.3). A partial replay from the affected row forward would be cheaper, but it has to trust
the stored balance of the row before it — the figure a bug or an earlier partial replay
would have corrupted — so the cheap path is the one that cannot heal.

**Decision.** Every recomputation replays the whole `(project, item)` ledger from its first
movement, under the ledger lock, and rewrites what it finds. The decision was explicitly
conditional on a measurement nobody had taken, and Task 10 took it: an item card over
**10,000 movements** renders in **475–600 ms** (four runs: 600, 532, 523, 475) against
section 13's 2,000 ms target, met with a three- to fourfold margin. The figure is an upper
bound, since it was taken before the card's two ledger reads were collapsed into one. The
timing test stays in the suite as a regression guard, asserting under 2,000 ms, with the
flake risk on a much slower machine accepted over having no guard at all.

**Consequences.**
- The cost of a replay grows with an item's history rather than with the edit, so the guard
  above is what keeps that honest as the pilot's history lands.
- A `(companyId, itemId)` index on `movements` is deliberately not added. The composite
  index leads with `(companyId, projectId)`, so the `hasMovements` probe and the movement
  `count` on the code-immutability path scan one company's index entries when no movement
  matches — milliseconds at the pilot's ~2,092 movements and at 100k per company alike,
  though the `count` is the costlier of the two because it runs while holding a row lock.
  **Revisit when M4's historical import raises per-company movements by an order of
  magnitude**; if it is added, one index should serve both callers.

---

## D-011 — A new user's temporary password is shown once, to the manager who created them

**Date:** 2026-11-08
**Status:** Accepted for M1; email invites are M2 or later

**Context.** HANDOVER section 8.2 wants invited users, but no mail transport exists
anywhere in the stack (`MAIL_FROM` is defined; nothing sends). An invited user therefore
cannot be emailed a link or a password.

**Decision.** `POST /users` generates a 16-character password with `randomBytes`
(unbiased, from an alphabet without `O/0`, `I/l/1`, because a manager reads it aloud or
types it on a phone) and returns it once, in the create response only. Only its argon2id
hash is stored. It is never returned by any later route, logged, or written to
`audit_logs` (the `USER_CREATED` row records name, role and home project). A test greps a
later `GET /users` and the whole audit trail for it.

**Consequences.** The password travels out of band, from the MANAGEMENT user to the new
one. There is no "resend"; a lost password needs a reset flow, which does not exist yet.
The account has no forced-change-on-first-login either. Email invites and that flow are
M2 or later.

---

## D-010 — Movements persist a `direction`; `qty` is always positive

**Date:** 2026-11-08
**Status:** Accepted

**Context.** HANDOVER section 7.2 lists nine movement types and says `qty` is "always
positive; direction from type". That holds for seven of them. `ADJUSTMENT` is a
stock-count correction in either direction, and `VOID` reverses whatever it voids, so
for those two the type alone does not say whether stock goes up or down.

**Decision.** Keep `qty` positive and give every `Movement` a persisted `direction`
(`IN` | `OUT`). It is fixed by the type for `OPENING_BALANCE`, `RECEIPT`,
`RETURN_FROM_SITE` and `TRANSFER_IN` (IN) and `ISSUE`, `RETURN_TO_SUPPLIER` and
`TRANSFER_OUT` (OUT); `fixedDirectionOf()` in `@raseed/shared` encodes this and returns
`null` for `ADJUSTMENT` (supplied by the user) and `VOID` (derived from the voided row).

**Consequences.** A signed `qty` was rejected because it would break every `SUM(qty)` in
later reports; with `direction`, signed totals are `SUM(CASE direction ...)`. The cost is
one more column that must agree with the type, which the ledger engine enforces and a
test (`fixedDirectionOf` is total over `MovementType`) guards against a new type being
added without a direction.

---

## D-009 — Signup and login write a best-effort audit row after the auth transaction

**Date:** 2026-11-08; **implemented** 2026-11-11
**Status:** Implemented in M1 (was: accepted for M0, deferred to M1)

**Context.** HANDOVER section 13 requires an audit row for every create. Signup creates a
company, a subscription and a user and wrote no audit row. Login's session writes
(`sessionVersion`, `activeDeviceId`, `lastLoginAt`) were also unaudited; logout already
wrote `USER_LOGGED_OUT` (M0-RULINGS ruling 38). M0 wrote exactly one audited action,
`USER_LOCALE_CHANGED`.

It was not a one-liner: signup runs on `raseed_auth` (D-003), which holds no privilege on
`audit_logs`, and there is no tenant context yet in which the app role could write one.
This record named two possible designs and said M1 must choose and implement one.

**Decision — the second design.** The audit row is written **after** the auth transaction
has committed, from a tenant context opened as the company in question
(`PrismaService.runInTenant`), by the ordinary app role under the ordinary tenant policies.
The alternative — granting `raseed_auth` a narrowly scoped INSERT on `audit_logs` with its
own RLS policy — was rejected: giving the **pre-authentication** role any write access to
the audit trail is a worse trade than a best-effort row, and D-003's whole argument is that
this role's surface stays minimal. The row is therefore indistinguishable from every other
audit row in origin and privilege, which is the point of choosing this half of the trade.

**What is written.**

| Event | Action | Entity | Carries |
|---|---|---|---|
| Signup | `COMPANY_CREATED` | `Company` | `after`: company id, first user id, role, plan, subscription status, trial end |
| Login | `USER_LOGGED_IN` | `User` | the `deviceId` the session was bound to |
| Logout | `USER_LOGGED_OUT` | `User` | (already shipped in M0) |

Signup and login have no tenant context to read `ip` and `requestId` from, so
`AuthController` passes them to `AuthService` explicitly (`AuthRequestMeta`) and they land
on the row like every other — section 13 asks for `ip` on all of them.

**A failed audit write does not fail the request.** `AuthService.auditAuthEvent` catches
everything, logs at error level and returns. A user who cannot log in because an audit
insert failed is a worse outcome than a missing audit row. Two consequences are deliberate
and pinned by unit tests in `auth.service.test.ts`, because neither is visible over HTTP:

1. **Login's audit row is NOT atomic with its session bump, by choice.** The session write
   already runs inside `runInTenant`, so the row could have gone in that transaction. It
   does not, because a failed INSERT aborts the enclosing Postgres transaction — so a
   caught error would still fail the commit, and "making it atomic" would convert an audit
   fault into a login outage. It is a second, separate transaction, and that is the whole
   reason. **Login therefore opens two transactions, and the second one is not redundant.**
   A reader optimising away the "extra" `runInTenant` is the realistic failure here, which
   is why a unit test asserts `runInTenant` is called exactly TWICE rather than merely
   asserting that the row is written.
2. The `try` encloses the `runInTenant` **call**, not merely the `await`, so a synchronous
   failure opening the context is swallowed too rather than escaping as a 500.

### Residue — what is deliberately still missing

**1. The crash window.** Between the committed auth transaction and the audit row there is
a gap. A process that dies in it leaves a created company, or a bumped session, with no
audit row — and nothing detects or repairs it. This record named that cost when it offered
the design; it is accepted, not solved. The only clean fixes are the rejected one (a
privilege grant to `raseed_auth`) or an outbox row written inside the auth transaction, and
neither is worth it at this scale. **An auditor must be told that account-creation and
login rows are best-effort, not guaranteed.** Everything else in `audit_logs` commits with
the change it describes (`AuditService.record` writes inside the caller's transaction,
proven by `guards.e2e-spec.ts`, "audit atomicity"); these two actions are the exception,
and they are the only exception.

**2. One row for three creates.** Signup inserts a company, a subscription and a user and
writes a single `COMPANY_CREATED` row. Its `after` names all three, so account creation is
reconstructable from it, but a strict reading of "an audit row for every create" wants
three. Deliberate: each extra row widens the crash window above and tells a reader nothing
the one row does not already carry.

**3. Refresh is unaudited.** `POST /auth/refresh` mints an access token many times a day
per user, and auditing it would bury every other action under token churn. The session it
refreshes is already represented by its `USER_LOGGED_IN` row.

**4. A refused login writes nothing.** There is no `USER_LOGIN_FAILED` action, so the trail
shows successes only and cannot evidence a guessing attempt. D-008's throttle is what
answers that, and it leaves no durable record either. Failed-attempt auditing is a
follow-up and needs care: a row per failure is itself a write-amplification vector from an
unauthenticated endpoint.

---

## D-008 — Login and signup are rate limited per IP, per process

**Date:** 2026-11-08; **implemented** 2026-11-11
**Status:** Implemented in M1 (was: accepted for M0, deferred to M1). **"Per process" superseded by D-085 (M10):** the buckets now live in Postgres and are shared by every instance.

**Context.** HANDOVER section 13 requires rate limiting on login. M0 had none, and the
plan never scheduled it; nothing in `apps`, `packages`, `docs` or `README` mentioned it.
It was deferred to M1 and recorded here so it would not be lost.

**Decision.** `@nestjs/throttler`, pinned to `6.4.0`, applied as a route-level
`ThrottlerGuard` on **two** endpoints with **separate buckets**:

| Route | Default | Environment variables |
|---|---|---|
| `POST /auth/login` | 10 per 60 s | `AUTH_LOGIN_RATE_LIMIT` / `AUTH_LOGIN_RATE_TTL` |
| `POST /auth/signup` | 5 per 900 s | `AUTH_SIGNUP_RATE_LIMIT` / `AUTH_SIGNUP_RATE_TTL` |

Login is the section 13 requirement: emails and phones are globally unique, so an online
guesser needs no company selector. Signup is throttled too because unauthenticated
company creation is the same abuse shape — the dev database had accumulated twelve stray
companies from automated runs. The buckets are separate so a burst of signups cannot lock
out logins, which `auth-throttle.e2e-spec.ts` asserts.

**`POST /auth/refresh` is deliberately not throttled.** It authenticates with a signed
httpOnly cookie, so it is not a guessing surface, and a limit there would log out whoever
shares an address with a busy tab. Pinned by a test, so the scope is a decision rather
than an omission.

**What landed with it,** as this record required: a `429` entry in `HTTP_STATUS_TO_CODE`
(`all-exceptions.filter.ts`), `RATE_LIMITED` in `@raseed/shared`, and Arabic and English
catalogue keys. Without all three a throttled response renders as `INTERNAL` and tells the
user "something went wrong", which reads as an outage rather than a lockout.

**Semantics worth knowing before changing a number.** The limit is the count that
SUCCEEDS — the N+1th request in a window is refused, and the refusal lasts another full
window (`blockDuration` defaults to `ttl`). The hit is counted by the guard, which runs
BEFORE the validation pipe and before the tenant interceptor, so a refused request neither
hashes a password nor opens a transaction — and so every request counts, whether it
succeeded, failed its password check or failed validation. Ten correct logins a minute
trip the login limit too. Size these above honest use.

### Residue — what is deliberately still missing

**1. The store is per process.** `@nestjs/throttler`'s default storage is an in-memory
`Map`, so two API instances mean two independent buckets and the effective limit is
`N × instances`. A per-process limiter is a real control; a silently-assumed-global one is
a lie, so it is stated here rather than implied. **What replaces it when the API scales
past one instance: a shared store** — `@nest-lab/throttler-storage-redis` or equivalent,
against a Redis the instances share, wired through the `storage` option in
`apps/api/src/auth/auth.throttle.ts`. That is the only change needed; the limits, the
error code and the tests already exist. **Until then, running more than one API instance
silently multiplies the ceiling**, and nothing in the code or the boot guards notices.

**2. It is keyed on `req.ip`, so it inherits every `TRUST_PROXY` mistake (D-007).** This
is the deployment-shaped failure mode, and it cuts both ways:

- With `TRUST_PROXY=0` **behind a proxy** — which is Railway — every request carries the
  **proxy's** address. All tenants then share ONE bucket and the limit becomes a
  **platform-wide lockout**: ten logins a minute across the whole product, after which
  nobody can sign in at all.
- With `TRUST_PROXY` **above the real hop count**, a client can forge `X-Forwarded-For`
  and mint itself a fresh bucket per request, which removes the throttle entirely.

So `TRUST_PROXY=1` in production (2 since M7 put Caddy in front, D-060) is no longer only about the audit IP (D-007): it is what
makes this control both correct and non-catastrophic. Re-check the hop count if a CDN or a
second proxy is ever put in front, and re-read this entry when doing so.

**3. There is no per-account counter.** The bucket is per IP only, so a shared-NAT office
is one bucket — colleagues fumbling passwords can lock each other out — and a distributed
guesser with many addresses gets the full allowance from each one. A per-identifier counter
beside the per-IP one is the follow-up; it needs the shared store from (1) to be worth
anything.

**4. No account lockout and no notification.** A throttled attacker waits out the window.
Progressive delay, a per-account lock after N failures, and telling the account owner are
all out of scope here.

**How it is tested, because a control switched off in every test run is not tested.** The
limits are passed to the throttler as resolver FUNCTIONS reading `getEnv()`, so they are
read per request rather than frozen into the built app. `apps/api/test/setup-env.ts`
therefore **raises** them for the other suites (the guard still runs, still counts, still
sets `X-RateLimit-*`) rather than disabling them; `test/helpers/app.ts` exposes
`resetThrottle()` to empty a bucket mid-suite; and `test/auth-throttle.e2e-spec.ts` lowers
them to 3 and 2 and proves the real refusal — a 429 whose body is
`{ code: 'RATE_LIMITED' }`, the correct password refused too once the limit is reached (a
lockout, not a credential check), the two buckets independent, refresh unaffected, and the
code carrying a non-generic entry in both catalogues. `playwright.config.ts` raises the
limits for the API it starts, and its `workers: 1` comment now says that one worker IS
partly a rate-limit concession.

---

## D-007 — The audit IP depends on TRUST_PROXY being set per environment

**Date:** 2026-11-07
**Status:** Accepted

**Context.** `HANDOVER.md` section 13 requires `ip` on audit rows. `AuditService` takes
it from `req.ip`, which Express resolves from the socket unless `trust proxy` is set.
Behind Railway's proxy that is the proxy's address on every row: populated, non-null,
and useless.

**Decision.** `TRUST_PROXY` is an environment variable holding a hop count, default `0`,
passed to `app.set('trust proxy', n)` in `main.ts`. It is not hardcoded: trusting more
hops than exist lets a client forge `X-Forwarded-For`, making the audited IP
attacker-controlled, which is worse than recording the proxy. A boolean string is
rejected at boot for the same reason.

**Consequences.** **Production must set `TRUST_PROXY=1`** (Railway terminates TLS and
adds one hop). A deploy that forgets it satisfies the schema and silently loses the data.
Re-check the hop count if a CDN or second proxy is ever put in front.

**It stopped being only about the audit IP (2026-11-11).** The auth rate limits (D-008)
are keyed on the same `req.ip`. At `TRUST_PROXY=0` behind a proxy every request carries
the proxy's address, so all tenants share one rate-limit bucket and the limit becomes a
platform-wide login lockout; above the real hop count a forged `X-Forwarded-For` gives a
client a fresh bucket per request and removes the throttle. Read D-008's residue before
changing this value.

**The count is 2 since M7 (2026-12-04, D-060).** The web service is Caddy in front of the API
(D-059), so on Railway the chain is the edge plus Caddy, and production sets `TRUST_PROXY=2`. It was
measured as 2 through the local staging's Cloudflare tunnel (1 recorded the Docker gateway, 3 the
forged value). It is unverified on Railway until the first-deploy check in `docs/DEPLOY-RAILWAY.md`
§5 step 4. The production env guard refuses 0 (D-058).

---

## D-006 — CSRF protection for the refresh cookie is SameSite=Lax

**Date:** 2026-11-07
**Status:** Accepted for M0. Amended by D-108 (M14): a Sec-Fetch-Site / Origin check on refresh and logout (403
`CSRF_REJECTED`), and the cookie is `__Host-raseed_refresh` where Secure.

**Context.** `HANDOVER.md` section 13 requires CSRF protection on cookie-authenticated
endpoints. `POST /auth/refresh` is cookie-authenticated (the `raseed_rt` cookie) and
`@Public`, and it has no CSRF token or Origin check.

**Decision.** `SameSite=Lax` is the control. Lax withholds the cookie from every
cross-site request except a top-level GET navigation, so a cross-site POST to
`/auth/refresh` arrives without the cookie and is rejected as unauthenticated. That meets
the intent of section 13 without a token. Every other endpoint authenticates with an
`Authorization: Bearer` header, which a cross-site form or image cannot set, and the
cookie was originally scoped to `Path=/auth` (see the correction below).

**Condition.** This holds only while the cookie is `SameSite=Lax` (or `Strict`) and no
state-changing endpoint accepts a cookie on GET. If the refresh cookie is ever changed to
`SameSite=None`, or any non-GET cross-site flow is introduced, a CSRF token (or a strict
Origin / Sec-Fetch-Site check) becomes mandatory **in the same change**. The comment on
`setRefreshCookie` in `auth.controller.ts` points here so the constraint travels with
the setting.

**Correction (2026-11-08): the cookie path is `/`, not `/auth`.** The original
`Path=/auth` scoping made `POST /auth/refresh` unreachable. The web client calls
`/api/auth/refresh`; the Vite proxy strips `/api` only on the outbound request, so the
browser stored the cookie for `/auth` while requesting `/api/auth/refresh`, and under
RFC 6265 path-matching `/auth` is not a prefix of that path. The cookie was never sent.
The same mismatch occurs with any same-origin `/api` routing in production. The API's
refresh tests called `/auth/refresh` directly, which is why they passed. Path scoping was
defence in depth only: `SameSite=Lax` is the CSRF control and `httpOnly` blocks script
access, so scoping bought little and coupled the cookie to proxy configuration. The path
is now `/` in both `setRefreshCookie` and `clearCookie` (a shared constant), and the e2e
suite pins it. A `cookiePathRewrite` in the dev proxy was rejected: it would be correct
only in dev.

**Deployment requirement this exposes.** Web and API must be **same-origin (the API
mounted at `/api` on the web origin) in production**. D-006's own requirement is
same-**site**, not same-origin: `app.example.com` calling `api.example.com` would carry a
`SameSite=Lax` cookie, whereas two subdomains under a public-suffix host (for example two
`*.up.railway.app` services) are different sites and would not. But the current client
configuration requires same-origin regardless: `apiFetch` always requests `/api/...` on
the page's own origin (there is no `VITE_API_URL`; Vite reads `.env` from `apps/web`, so
it never took effect), so the API must be reverse-proxied at `/api` in production just
as the Vite dev proxy does locally. Splitting origins would need a client change, and
the Condition above applies: a CSRF token becomes mandatory in that same change.

**Consequences.** No token plumbing in M0. Older browsers that ignore SameSite are not
covered; the supported baseline is evergreen browsers.

---

## D-005 — Refresh cookies are not theft-proof in M0

**Date:** 2026-11-07
**Status:** Accepted for M0. Amended by D-108 (M14): tokens carry `iss`/`aud`/`typ`; the cookie name and the dual write
are there. Theft is still not prevented.

**Context.** `POST /auth/refresh` authenticates with a signed, httpOnly cookie (path `/`,
see D-006's correction) and compares the token's `sv` with the user's `sessionVersion`. It also compares
the token's `did` with `activeDeviceId`, but both were written by the same login, so
that check passes for anyone holding the cookie; a client-supplied device id would not
help either, since `did` is readable from the JWT.

**Decision.** Accept it. A refresh cookie exfiltrated from a device works from any
device until the next login or logout, either of which increments `sessionVersion` and
kills it. The `did` comparison stays as a consistency check only and is documented as
such in `AuthService.refresh`.

**Consequences.** The follow-up is rotation with reuse detection: a stored token id
(`jti`) per session, rotated on every refresh, with replay of a superseded id revoking
the session. Not implemented in M0. The cookie is already re-issued on each refresh,
but that only slides the expiry; it is not reuse detection.

---

## D-004 — A non-superuser schema owner, so FORCE ROW LEVEL SECURITY binds

**Date:** 2026-11-07
**Status:** Accepted

**Context.** The Docker image makes `POSTGRES_USER` (`raseed`) a superuser with
`BYPASSRLS`. Superusers ignore every policy and `FORCE ROW LEVEL SECURITY`, so while
`raseed` owned the tables, the owner connection (the exact thing a careless
`DATABASE_URL` points at) bypassed RLS, and the FORCE statements constrained nothing.

**Decision.** Tables, schema and migrations belong to `raseed_owner`: `NOSUPERUSER`,
`NOBYPASSRLS`, `NOCREATEROLE`, with `CREATEDB` retained because `prisma migrate dev`
creates a shadow database and `CREATEDB` is neither superuser nor a bypass. `raseed`
stays as the bootstrap superuser that runs `init-db.sql`; afterwards it is used only
through `ADMIN_DATABASE_URL` / `TEST_ADMIN_DATABASE_URL`, for provisioning and test
fixtures that must act across tenants. Default privileges are declared
`FOR ROLE raseed_owner`, since that is now the creating role.

**Consequences.** `MIGRATION_DATABASE_URL` is subject to RLS like everything else, and
a test asserts it sees nothing without a context. Production must likewise migrate with a
non-superuser owner, and `PrismaService` (Task 6) is to refuse to start if the runtime
role is a superuser, bypasses RLS, or owns tables.

**Interaction: `meta.target` is always null.** Because no application role is
RLS-exempt, Postgres withholds the `DETAIL: Key (col)=(val) already exists` line of a
unique violation from all of them, and Prisma derives `meta.target` from that line. So
for every `P2002` this application can raise, `meta.target` is `null` (verified as
`raseed_auth`: `{modelName: "User", target: null}`; as the superuser it is
`["email"]`). The constraint name is dropped too. Any `P2002` handler must therefore
derive the field itself, from the input and, where several columns could collide, by
re-probing. `AuthService.signup` does this and a unit test pins it. M1 adds `Item.code`
unique per company and `Project(companyId, name)`, so the next handler would repeat
exactly this failure (a 500 instead of a 409) if it keyed on `meta.target`.

---

## D-003 — A third database role for pre-authentication queries

**Date:** 2026-11-07
**Status:** Accepted

**Context.** RLS keyed on `companyId` is fail-closed: with no `app.current_company_id`
set, every tenant table returns zero rows. Two operations necessarily run before a
tenant is known — finding a user by email/phone at login, and creating a company at
signup. Relaxing the policy when the GUC is unset would void the whole mechanism,
since that is exactly the state reached by simply not setting it.

**Decision.** A third login role `raseed_auth` (`NOBYPASSRLS`) gets explicit
`FOR ALL TO raseed_auth USING (true)` policies on `companies`, `subscriptions` and
`users` only. `AuthService` uses it for exactly two operations. All other traffic uses
`raseed_app` under the tenant policies.

**Consequences.** The exemption is table-scoped, visible in `pg_policies`, and cannot
reach `projects` or `audit_logs`. Cost: a third connection pool and the discipline that
nothing but `AuthService` may use it.

**Correction (2026-11-11): the client is NOT private to `AuthModule`.** This record
previously claimed the discipline was "enforced by that client being private to
`AuthModule`". It never was. `PrismaService` declares `readonly auth: PrismaClient` (now `unsafeCrossTenantAuth`)
(`apps/api/src/prisma/prisma.service.ts`) and `PrismaModule` is `@Global()`, so every
module that injects `PrismaService` can reach the cross-tenant client; M1 added six such
services. The only thing standing between a new service and a tenant-boundary bypass was
a comment in `AuthService` asking the reader to grep.

What is true now: **a public field on a global provider, guarded by a lint rule that
matches the field's name wherever it appears, and four audited call sites.** The rule is
`no-restricted-syntax` in the **root** `.eslintrc.cjs` (`CROSS_TENANT_CLIENT`), disabled by an
`overrides` entry in `apps/api/.eslintrc.cjs` only for `src/auth/auth.service.ts`. (Since D-055
that override no longer switches the rule off: it re-declares it without this name's selectors,
so `auth.service.ts` stays barred from the platform client.)

It lives at the root because it did not, at first. The rule was defined in
`apps/api/.eslintrc.cjs`, which covers only that package, while `pnpm lint` also lints `e2e/`
and `playwright.config.ts` with the root config -- so a plain `p.unsafeCrossTenantAuth`, the
very shape the rule documents itself against, passed both `pnpm lint` and `pnpm typecheck`
from `e2e/`. A Playwright fixture importing `PrismaService` to seed data is an ordinary thing
to write. A ban's scope is part of the ban: one loaded for some of the repo is not a guard,
and this one's whole deliverable is to fail the build.

**The field was renamed from `auth` to `unsafeCrossTenantAuth`** to make that possible. Two
things fall out of the name, and both are the point:

- It carries the warning to every call site. The most dangerous object in the codebase
  should not be spelled like a module directory.
- It is unique in this codebase, so the rule can restrict the **property name** and ignore
  the object entirely. `req.auth` and `this.auth` (the injected `AuthService`) are
  untouched, which a name-shaped rule on `auth` could never have managed.

**Why the property name and not the object.** The first version of this rule (2026-11-11)
matched the object expression — `this.prisma.auth`, `prisma.auth`, `prismaService.auth`.
Three shapes walked straight past it, confirmed by putting each in a spec file and watching
only one fail the build:

1. destructuring — `const { auth } = this.prisma;`
2. aliasing — `const p = this.prisma; p.auth`
3. reading it off a resolved provider — `app.get(PrismaService).auth`, whose object is a
   call expression with no `name` or `property.name` at all. That is the shape a test or a
   probe module reaches for first, so it was the likeliest of the three to appear.

**Nothing can avoid naming the property**, so the name is what is restricted. Six
selectors cover it: a member read in any shape, a computed read with a string literal, a
computed read with a single-part template literal (whose `quasis` match neither `name` nor
`value`), and three `ObjectPattern` selectors: a plain or renaming identifier key, a
string-literal key, and a computed template-literal key (a pattern is not a member
expression, so it needs its own). **All six shapes were run against the rule in
`apps/api`, `apps/web` and `e2e` — three scopes, six errors each — and each fails
`pnpm lint` with its own error.** That is the evidence for the claim in this paragraph; it
is not inferred from the selectors, and the scopes are listed because the first version of
this record proved the rule in one package and implied it everywhere.

**The four exemptions inside `prisma.service.ts`** are the ones the declaring class cannot
avoid: construct, connect, hand to the boot guard, disconnect. That file is deliberately
**not** exempted as a whole — each use carries its own `eslint-disable-next-line`, so every
exemption stays visible in review and a fifth could not be added there by accident either.

**What the rule still cannot do — stated exactly, because this record has overstated its
own enforcement twice.** It is syntactic: it matches the name where the name is *written*.
It does not see a key reached indirectly, and a review confirmed five such shapes lint
clean: a computed read through a `const` identifier (`p[NAME]`), string concatenation,
`Reflect.get`, `Object.getOwnPropertyDescriptor`, and a helper that *returns* the client or
takes it as a parameter. It is also not type-aware — ESLint 8 has no type-aware
member-access restriction — so an unrelated field that happened to carry this name would be
flagged too (harmless). None of the five happens by accident; each takes a deliberate line,
and every one of them still needs someone to write a flagged shape first in order to obtain
the client. That is the chokepoint the rule defends. The structural fix below removes the chokepoint instead of guarding it.
The gap is stated rather than papered over: a decision record that overstates its own
enforcement is worse than one that admits the gap, because the next reader stops checking.

**The structural fix, considered and deferred.** Moving the client into its own provider
inside `AuthModule` would make the boundary structural instead of lint-enforced, and it is
the right end state. It was not done here because it tangles with the boot guard, not with
the tenant interceptor: `PrismaService.onModuleInit` runs `assertCannotBypassRls` over BOTH
connections through the private `assertConstrained`, and `test/boot-guard.e2e-spec.ts`
drives five `AUTH_DATABASE_URL` refusals by constructing `new PrismaService()` and calling
`onModuleInit`. Relocating the client means extracting that guard, giving `AuthModule`'s
provider its own lifecycle hook, and rewriting the spec that proves the guard works --
a change to security-critical boot code that deserves its own commit and its own review,
not a ride-along.

**Hardening (review round 1).** `raseed_auth` was initially created with the same default
privileges as `raseed_app`, so it held full DML on `projects`, held off only by RLS.
Before: `raseed_auth=arwd` on `projects`. Round 1 revoked it by hand
(`REVOKE ALL ON "projects" FROM "raseed_auth"`); round 2 below replaced that approach by removing
the role from `ALTER DEFAULT PRIVILEGES` entirely, so it now has no privilege on `projects` at
all and RLS is a second barrier rather than the only one. `audit_logs` (no
UPDATE/DELETE) and `plans` (read-only) were already revoked the same way, and both app
roles lost INSERT/UPDATE/DELETE on `_prisma_migrations`.

**Least privilege (review round 2).** Revoking on `projects` by hand did not generalise: default
privileges would still have handed `raseed_auth` full DML on every future table. It is now
removed from `ALTER DEFAULT PRIVILEGES` entirely and receives, in the RLS migration, only
`SELECT, INSERT, UPDATE` on `companies`, `subscriptions` and `users` plus `SELECT` on `plans`
(no DELETE). The coverage guard also fails when `raseed_auth` holds any privilege on a tenant
table without an `auth_bootstrap` policy. `app_current_company()` pins
`search_path = pg_catalog, public`.

**Scope limit.** RLS here defends against a *forgotten* tenant context or a missing
`WHERE` clause. It does not defend against SQL injection, nor against an application
bug that computes the wrong tenant id and sets it as the context: the database will
faithfully enforce whatever `app.current_company_id` it is given. A standing e2e test
fails CI when any table with a `companyId` column lacks ENABLE and FORCE ROW LEVEL
SECURITY and a policy, because default privileges give the app roles DML on every new
table whether or not it is protected.

---

## D-002 — Product name is "Raseed"; domain deferred

**Date:** 2026-11-07
**Status:** Accepted

**Context.** Open question Q7 needed an answer before package names, the PWA manifest and
the email sender could be written. Saif confirmed the product name is **Raseed**
(Arabic رصيد, "balance") and that no domain is registered yet.

**Decision.** Scope packages as `@raseed/api`, `@raseed/web`, `@raseed/shared`. App title
comes from the i18n catalogues (`en: "Raseed"`, `ar: "رصيد"`), never a hardcoded string.
Because no domain exists, every absolute URL and the mail sender address come from
environment variables (`PUBLIC_WEB_URL`, `MAIL_FROM`) with local-dev defaults
(`http://localhost:5173`, `no-reply@raseed.local`). No domain is baked into source.

**Consequences.** Registering the domain later is a change to deployment environment
variables and the two manifest icon URLs — not a code change. The package scope `@raseed/*`
is independent of the domain, so it stays correct whatever domain is bought.

---

## D-001 — Local development database runs in Docker Compose

**Date:** 2026-11-07
**Status:** Accepted

**Context.** `HANDOVER.md` section 2 fixes local dev on Docker Compose (Postgres).
The development machine had neither Docker nor a native Postgres installed, and
Windows 11 Home requires WSL2 before Docker Desktop will run.

**Decision.** Keep the spec as written. `docker-compose.yml` at the repo root provides
Postgres 16 with two databases (`raseed_dev`, `raseed_test`). WSL2 + Docker
Desktop are documented as developer prerequisites in the README rather than worked
around.

**Consequences.** Prod (Railway Postgres) and local dev run the same major version.
The Jest e2e suite gets a disposable database it may truncate freely. Cost: a
one-time admin install + reboot per developer machine.

---

## Open questions (HANDOVER.md section 18)

Each carries the working assumption used until Saif answers. Code written against an
assumption must reference the question id in a comment so it is findable later.

| Id | Question | Working assumption | Blocks |
|---|---|---|---|
| Q1 | Do MANAGEMENT / STORES_MANAGER users consume one of a project's 3 seats? | Yes — every user consumes a seat in exactly one home project; company-wide roles still get cross-project visibility. (Stated in HANDOVER 18.) **Owner sign-off: D-029 (D-015 stays).** | M1 seat enforcement |
| Q2 | ACCOUNTANT scope: one project or all? | ACCOUNTANT is scoped to its `homeProjectId` in v1; no join table yet. A later `AccountantProject` table would be purely additive. (Revised in M1; previously an explicit join table.) | M1 roles |
| Q3 | Multiple stores per project? | One store per project in v1. `Movement.projectId` is the store key; a future `storeId` would be an additive migration. | M1 ledger |
| Q4 | Payment provider: Paystack, IntaSend or Pesapal? | Unresolved. `PaymentProvider` interface written first; no provider implemented until answered. | M6 |
| Q5 | Expiry: per-receipt date, or full lot/batch FEFO? | Per-receipt `expiryDate` only (HANDOVER 7.2). Batch tracking deferred. | M3 alerts |
| Q6 | RETURN_FROM_SITE valuation: original issue cost or current average? | **Answered** 2026-11-19 by D-019: a return that names its issue (`sourceMovementId`) re-enters at that issue's cost as replayed in the same fold, so a late price revalues it too; with no issue named, at the current project average. HANDOVER section 7.3's stated order of preference. (Revised in M1; replaces the M0 assumption "current average always".) | — |
| Q7 | Product name and domain? | **Answered** 2026-11-07: name is Raseed; domain still unregistered — see D-002. | — |
| Q8 | VAT / KRA eTIMS invoicing for subscription invoices? | Invoices store a nullable `taxAmountKes` and `taxRef` from the start so eTIMS can be added without a data migration. | M6 billing |
