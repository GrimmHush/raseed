# Runbook: payments are failing

Paddle takes the card payments (D-201). The product keeps working for users: a subscription lapses by date, not by a
missing payment, and there are days of grace before read-only.

**Symptoms:** the checkout page (`https://pay.raseedstock.com/pay`) does not open or says payments are unavailable;
Sentry issues from `billing/`; Paddle's dashboard lists failed notifications; the webhook monitor in Better Stack alerts.

1. **Is it us or Paddle?** Check Paddle's status page. Then our side: `curl -s https://raseedstock.com/api/health/ready`
   and `curl -s https://pay.raseedstock.com/api/billing/paddle/config` (it must answer with the environment and a
   token; a 503 means `PAYMENT_PROVIDER` is not `paddle`). In the API logs, filter on `/billing/webhooks/paddle` and look
   at `statusCode`.
2. **Only the checkout page fails:** it is its own Railway service, `pay`. Look at its last deployment. Existing
   customers and renewals do not need it.
3. **Webhook returns 401:** the signature failed. `PADDLE_WEBHOOK_SECRET` is not the secret of the notification
   destination that is sending, or it was rotated. Fix the variable (`docs/runbooks/credential-rotation.md`), deploy, and
   replay the failed events.
4. **Webhook returns 404:** `PAYMENT_PROVIDER` is not `paddle`. Go to `docs/runbooks/paddle-stop.md` section 4.
5. **Webhook returns 5xx:** read the Sentry issue and the log line for the `reqId`. Some are meant: a 503 asks Paddle to
   send the event again later. A database problem shows in `/api/health/ready` too (`rollback.md` or `restore.md`).
6. **Paddle is down:** nothing to fix. Tell customers who ask. Do not unset `PAYMENT_PROVIDER`: that turns renewals
   away and does not stop Paddle charging (`docs/runbooks/paddle-stop.md`).
7. **Afterwards:** in Paddle (Developer tools, Notifications) replay what failed; Paddle also repeats by itself for
   about three days. A replayed event is applied once. The next `paddle-reconcile` run (00 UTC) must report nothing
   (`docs/runbooks/monitoring.md`).

## Paying another way

If a customer pays by bank transfer, record it as the platform admin: sign in at `https://raseedstock.com/platform`, open
the company, and fill in **Record a payment** for its open invoice (amount, method, the bank's reference, the date paid).
It answers APPLIED, or UNAPPLIED with a reason. First make sure that the company has no card subscription at Paddle that
is still charging, or it pays twice.
