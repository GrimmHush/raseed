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
4. **Paystack is down:** nothing to fix on our side. Tell affected customers. Record their payment manually
   as the platform admin (the manual payment path, `docs/OPERATIONS.md` section 9 and `/platform`) so their subscription is not cut off; Paystack
   events that arrive later for the same invoice are matched by reference and do not double-apply. Do not
   disable `PAYMENT_PROVIDER`: that removes card checkout for everyone and needs a redeploy.
5. **Afterwards:** in Paystack, replay failed events for the outage window. Reconcile: every invoice that
   shows PAID in Paystack is PAID in the platform console.
