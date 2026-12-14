# Runbook: payments are failing

Paystack is the only card provider (D-052). The product keeps working for users: subscriptions lapse by
date, not by a missing payment, and manual payments recorded by the platform admin still apply.

**Symptoms:** card checkout errors for users; the webhook monitor in Better Stack alerts (a 5xx or a
timeout on `/api/billing/webhooks/paystack`); Sentry issues from `billing/`.

1. **Is it us or Paystack?** Check Paystack's status page and `status.paystack.com` incidents. Then check
   our side: `curl -s https://raseedstock.com/api/health/ready`, and the API logs filtered on the route
   (the `path` contains `/billing/webhooks/paystack`), looking at `statusCode`.
2. **Webhook returns 401:** the signature failed. The secret in `PAYSTACK_SECRET_KEY` does not match the
   Paystack account that is sending (a test key on a live account, or the key was rotated). Fix the
   variable (`docs/runbooks/credential-rotation.md`), apply the staged change (`docs/DEPLOY-RAILWAY.md`
   section 11), and replay the missed events from the Paystack dashboard (Settings, API keys & Webhooks,
   Events). A replayed event applies once (idempotent by event id).
3. **Webhook returns 5xx:** read the Sentry issue and the log line for the `reqId`. A migration or database
   problem shows in `/api/health/ready` too (`docs/runbooks/rollback.md` or `restore.md`).
4. **Paystack is down:** nothing to fix on our side. Tell affected customers. If a customer pays another
   way (a bank transfer), record it as the platform admin so their subscription is not cut off: sign in at
   `https://raseedstock.com/platform`, open the company, and fill in **Record a payment** for its open invoice
   (amount, method bank transfer or other, the bank's reference, the date paid). That form calls
   `POST /api/platform/companies/:id/payments`, the same `applyPayment` path a Paystack charge takes
   (D-050), and answers APPLIED or UNAPPLIED with a reason. If that customer's Paystack charge for the same
   invoice also succeeds later, it is not applied a second time: the invoice is no longer OPEN, so the
   payment is recorded as UNAPPLIED (`INVOICE_NOT_OPEN`) and shows under the company's payments for a
   refund or a credit by hand. Do not disable `PAYMENT_PROVIDER`: that removes card checkout for everyone
   and needs a redeploy.
5. **Afterwards:** in Paystack, replay failed events for the outage window. Reconcile: every invoice that
   shows PAID in Paystack is PAID in the platform console.

**M-Pesa offered to a company outside Kenya (M15, D-123):** a company that signed up between the M15
migration and the new API going live has `country` NULL, so M-Pesa is still offered to it. Set its
country in the platform console (open the company, **Country**) if it is not in Kenya.
