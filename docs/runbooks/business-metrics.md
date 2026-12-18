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

**Payment attempts with no outcome older than 1 hour** (started, never settled or failed; the Paystack
reconcile job reports these as findings):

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
