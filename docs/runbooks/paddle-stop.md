# Runbook: stopping Paddle

Owner: the owner. Every Paddle and Railway step below is the owner's. Written 2026-12-23 (M31, plan task 14 "Way back").
Rehearsed in part in Paddle's test mode on 2026-12-23: archiving a product (section 2), and cancelling at the end of the
period and at once (section 3, step 2). **Not rehearsed:** ending a refunded company's access by hand, removing
`PAYMENT_PROVIDER` on the live site, and whether a renewal is still charged on an archived product.

**Unsetting `PAYMENT_PROVIDER` does not stop Paddle.** Paddle holds the subscriptions and the cards, and keeps charging
on every renewal. With the variable unset, Raseed also:
- answers Paddle's webhook with 404, so a renewal the customer paid for is **not** applied and they lapse to read-only;
- refuses every checkout, and no longer tells Paddle when a customer cancels in the app;
- runs `paddle-reconcile` as an empty check, so nothing reports the difference.

So the order is always: stop the charging in Paddle first, the variable last.

## 1. Which case is it

| What is wrong | What to do |
|---|---|
| Paddle is down for a while | Nothing. Paddle repeats its webhooks for about three days. `docs/runbooks/payment-outage.md` |
| New checkouts must stop, existing customers are fine | Section 2 |
| One customer must stop being charged | They cancel in Settings, Billing; or cancel that subscription in Paddle. The app follows |
| Raseed leaves Paddle altogether | Section 3 |

## 2. Stop new checkouts only

There is no switch for this. Archive the products in Paddle (Catalog, Products). Tried on 2026-12-23 in test mode: Paddle
then refuses a new checkout, and also an upgrade or an add-on for existing customers on that product
(`entity_archived`). The app says it could not reach the payment provider and that nothing was charged. Making the
product active again undoes it. Whether renewals keep being charged was not tested: check the first one. Leave `PAYMENT_PROVIDER=paddle` in place, so renewals keep being recorded.

## 3. Leave Paddle

1. **List who is affected.** In Paddle, Subscriptions, filter on active, past due, paused and trialing. Note each
   subscription's id and next billing date.
2. **Cancel each one, "at the end of the billing period".** Not "immediately", unless you also refund: the customer has paid
   for that time. Raseed follows each cancel from its webhook: the company keeps its access to the end of the paid period
   and Billing shows the cancel.
   - **A past-due one:** cancel it immediately. Otherwise the next retry may still take the money.
   - **Do not pause instead.** A paused subscription still belongs to Paddle, the app offers no other way to pay beside
     it, and resuming it can charge the card at once.
   - **A refund does not end access**, and neither does cancelling immediately: the company keeps the period it paid for
     until you end it by hand (step 5).
   - The customer can undo a scheduled cancel in the app, but not one made immediately (D-208). Tell them first, and check the list again before step 5.
3. **Check that Raseed agrees.** After the next 00 UTC run, the API log has no `paddle mismatch` line
   (`docs/runbooks/monitoring.md`, `paddle-reconcile`). The company's page in the console shows the cancel date.
4. **Settle what is open.** Refund what must be refunded, in Paddle, and wait until each refund shows in the console
   (`docs/runbooks/refunds.md`): a refund approved after step 5 is not recorded.
5. **Wait until no subscription is left** in the filter of step 1. For a yearly plan that is up to a year. To finish
   sooner, cancel immediately and refund the unused time, then extend or end the company's access by hand
   (`docs/runbooks/subscription-override.md`).
6. **Only now** remove `PAYMENT_PROVIDER` on the `api` service and deploy. Customers can then only pay by a payment you
   record in the console (`docs/runbooks/payment-outage.md` "Paying another way").
7. **Afterwards**, turn off the webhook in Paddle (Developer tools, Notifications), and revoke the API key
   (Developer tools, Authentication). Keep the account: refunds and chargebacks can still arrive for past payments, and
   you then handle them in Paddle by hand.

## 4. The variable was unset too early

Set `PAYMENT_PROVIDER=paddle` again and deploy. Every `PADDLE_*` variable must still be there or the API does not start.
Then, in Paddle (Developer tools, Notifications), replay the events that failed while it was off. A replayed event is
applied once. The next `paddle-reconcile` run names anything still missing from the last 48 hours; for a longer gap,
compare Paddle's transactions with the console by hand.
