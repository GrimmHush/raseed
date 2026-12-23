# Runbook: business metrics from the database and the logs

There is no metrics service and no `/metrics` endpoint (M16 Ruling M16-k). Request rate, error % and
latency come from the logs (section 1); business counts come from read-only SQL (section 2).

## 1. Request rate, error % and p50/p95/p99 per route (logs)

Export the API's JSON logs (check with `railway logs --json`, `--service api`; the window is the plan's log
retention, see `monitoring.md`) to a file, then:

```
node scripts/perf/log-latency-report.mjs api-logs.ndjson
node scripts/perf/log-latency-report.mjs --help
```

It prints, per `METHOD route-template`, the count, req/min, 4xx %, 5xx % and p50/p95/p99 in ms. `/health*`
is ignored. The spec target is `POST /movements` p95 under 500 ms.

Two other things live only in the logs, because no table records them:

- **Sync batches:** one `sync batch` line per `POST /sync/commands` with `applied`, `rejected`, `duplicate`
  counts and `companyId` / `userId` (no payload). A rejected command is not stored server-side; the device
  keeps it. Count them with `grep '"msg":"sync batch"'` on the export. The sync backlog itself is in each
  device's outbox: visible per user on `/sync` and in the 24 h warning, not centrally.
- **Job findings:** each `POST /jobs/:job` logs `job <name> processed= passed= findings= more=`. Find the
  non-zero ones with `grep -E 'job .* findings=[1-9]'`. There is no queue, so no queue depth.

## 2. SQL (read-only)

Run through `railway connect postgres` as `raseed_backup` (BYPASSRLS, SELECT only), which reads across
tenants. Never as an app role (RLS would show nothing) and never as the owner or a superuser. Every query is
a SELECT. Names are the real table and column names (camelCase columns are quoted).

**Movements per hour, last 48 h** (is the app being used, did a day go quiet):

```sql
SELECT date_trunc('hour', "createdAt") AS hour, count(*) AS movements
FROM movements
WHERE "createdAt" > now() - interval '48 hours'
GROUP BY 1 ORDER BY 1;
```

**Movements per company, last 7 days** (who is active):

```sql
SELECT "companyId", count(*) AS movements
FROM movements
WHERE "createdAt" > now() - interval '7 days'
GROUP BY 1 ORDER BY 2 DESC;
```

**Idempotent commands applied per hour, last 48 h** (every write the client sent with a `clientCommandId`, online
POSTs included, so this is NOT the offline share; rejects are in the logs, see above):

```sql
SELECT date_trunc('hour', "appliedAt") AS hour, type, count(*) AS applied
FROM sync_commands
WHERE "appliedAt" > now() - interval '48 hours'
GROUP BY 1, 2 ORDER BY 1, 2;
```

**Movements through the offline queue per day, last 14 days** (M18, D-170: the one marker of "came through
`/sync/commands`" is the audit row's `requestId` of the form `<request>:<command>`, `sync.service.ts`). The console's
Metrics page shows the same share per week (`docs/analytics-events.md`, "Via the offline queue"); this query is for a
day-level look. It counts MOVEMENT_CREATED rows only; a received transfer's TRANSFER_IN lines are counted by the rollup
through their TRANSFER_RECEIVED row:

```sql
SELECT date_trunc('day', a."at") AS day,
       count(*) FILTER (WHERE a."requestId" LIKE '%:%') AS via_queue,
       count(*) AS all_created
FROM audit_logs a
WHERE a.action = 'MOVEMENT_CREATED' AND a."at" > now() - interval '14 days'
GROUP BY 1 ORDER BY 1;
```

**Failed payment attempts per day, by source and reason, last 30 days** (checkout failures):

```sql
SELECT date_trunc('day', "recordedAt") AS day, source, reason, count(*) AS failed
FROM payment_attempt_outcomes
WHERE outcome = 'FAILED' AND "recordedAt" > now() - interval '30 days'
GROUP BY 1, 2, 3 ORDER BY 1 DESC, 4 DESC;
```

**Payment attempts with no outcome older than 1 hour** (started, never settled or failed; KES invoices
only, so none are expected since D-205):

```sql
SELECT a."companyId", a.provider, a.method, a."createdAt", a."providerRef"
FROM payment_attempts a
LEFT JOIN payment_attempt_outcomes o ON o."attemptId" = a.id
WHERE o."attemptId" IS NULL AND a."createdAt" < now() - interval '1 hour'
  AND a."createdAt" > now() - interval '7 days'
ORDER BY a."createdAt" DESC;
```
(A succeeded payment also has no outcome row, so check each row against the invoice before acting.)

**Cancellation reasons, last 90 days** (why companies leave; M18, owner answer O7, D-168). Reason codes only: never
select `after->>'note'` for a report. The note is the manager's free text, kept in the append-only audit row (owner
answer Q1 = A), and is read only for a specific company when the owner needs it. A cancel from a client older than M18
has no reason and counts as `(none)`.

```sql
SELECT COALESCE(after->>'reason', '(none)') AS reason, count(*) AS cancels,
       count(*) FILTER (WHERE after ? 'note') AS with_note
FROM audit_logs
WHERE action = 'SUBSCRIPTION_CANCELLED' AND at > now() - interval '90 days'
GROUP BY 1 ORDER BY 2 DESC;
```

**Billing notices reserved and never sent, older than a day** (M19, the weekly review, `docs/runbooks/ops-review.md`):
a notice reserved (`reservedAt`) whose send never completed (`sentAt` is null; `billing-notices.service.ts`).
- The exempt kinds `PRICE_CHANGE` and `PAYMENT_RECEIVED` are sent again by the billing sweep after `NOTICE_RETRY_MS`
  (an hour), and `TERMS_CHANGE` by the terms-notice job. One of these older than a day is **stuck**: the retries are
  not fixing it (a price rise waits for its notice).
- The capped reminders (`READ_ONLY`, `GRACE_DAY`, `RENEWAL_DUE_1`, `TRIAL_ENDING`, `RENEWAL_DUE_7`) are sent at most
  once: when every send failed, the row stays unsent **by design** and is never retried. One here is a reminder the
  company did not get; worth a look only when many appear (a provider outage). One exception: a `GRACE_DAY` whose key is a
  timestamp, not a day, is the failed-renewal email of a card subscription (D-208), and the sweep retries it while the
  charge is owed. If the company is still in grace, it is **stuck**.

```sql
SELECT "companyId", kind, key, "reservedAt",
       (kind IN ('PRICE_CHANGE', 'PAYMENT_RECEIVED', 'TERMS_CHANGE') OR (kind = 'GRACE_DAY' AND key LIKE '%T%')) AS retried_kind
FROM billing_notices
WHERE "sentAt" IS NULL AND "reservedAt" < now() - interval '1 day'
ORDER BY retried_kind DESC, "reservedAt";
```

**Terms emails not sent or bounced** (M19, the weekly review; M17c, D-161). `sendStatus` is `PENDING`, `FAILED` or
`SENT`; `deliveryStatus` is the latest Resend event (`delivered`, `bounced`, `complained`, `failed`, `suppressed`,
`delivery_delayed`, or null before any event):

```sql
SELECT "companyId", "userId", version, "sendStatus", "deliveryStatus", attempts, "lastAttemptAt"
FROM terms_email_sends
WHERE ("sendStatus" <> 'SENT' AND "lastAttemptAt" < now() - interval '1 day')
   OR "deliveryStatus" IN ('bounced', 'complained', 'failed', 'suppressed')
ORDER BY "lastAttemptAt" DESC;
```
(User ids only: look a user up in the platform console when one needs a reply, never paste addresses into the review.)
