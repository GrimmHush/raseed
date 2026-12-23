# Runbook: monitoring and alerting

Everything here is configured in third-party dashboards by the owner. Nothing in the code needs these
accounts to run: with no DSN and no heartbeat URL, error tracking and heartbeats are simply off.

**Live since 2026-12-11** (what was actually set up, where it differs from the plan below):
- **Sentry:** org `raseed-5y` (EU, `de.sentry.io`), projects `raseed-api` and `raseed-web`, team `raseed`.
  Alert rules "New issue" and "Spike: >10 events in 5 minutes" on both, emailing the team; "Prevent
  storing of IP addresses" on. The web build's org token is `SENTRY_AUTH_TOKEN` on the `web` service.
- **Better Stack (free):** monitors Web, API ready and Paystack webhook (API ready is set to 1 min, but the free plan's dashboard shows
  every 3 min); heartbeats
  `backup` and `synthetic`. **Alerts are email only**: the free plan refuses call, SMS and push.
  The webhook route answers a GET with **404** (it is POST only), so its monitor expects 404 or 405.
- **Railway cron services** `backup` and `synthetic` exist and deploy from `release` like `api` and `web`.
  `BACKUP_BUCKET_PATH` is `offsite:raseed-backups` with NO prefix, so objects land at the bucket root
  (`daily/`, `monthly/`, `.incoming/`) where the lifecycle rules point. Trigger a run by hand with
  `railway cron run --service <name> --yes`.
- **Synthetic tenant:** company "Raseed Synthetic", owner on a plus-address of the owner's mailbox. It stays
  TRIALING (activating a company means recording a payment, and a fake payment is not entered); a lapsed
  trial makes it read-only, which the check survives.
- **Status page:** https://raseed.betteruptime.com (Better Stack, "Raseed", id 286835), showing the three
  monitors as Web app, API and Payments webhook. Customer subscriptions are off; there is no custom domain.
  How to use it in an incident: `docs/runbooks/incident.md`.
- **Alert tests (2026-12-11):** a throwaway monitor on `/api/health/ready` expecting 418 opened an incident
  within seconds, emailed "ALERT TEST (delete me)" to the owner and recovered when corrected (then deleted);
  a `/fail` ping to the `synthetic` heartbeat opened an incident and emailed; a Sentry "New issue" email
  arrived for `RASEED-API-2` (a local test event). All alerts arrive as email only, from
  `alerts@alerts.betterstack.com` and `noreply@md.getsentry.com`.
- **Railway log levels:** since M10 the API writes level labels (`"level":"warn"`), so Railway's level filter
  finds warnings and errors. Before that, pino wrote numbers (`"level":40`), which Railway read as `info`:
  log lines from older deploys still show that way, and a text search (`"statusCode":5`, `request errored`)
  is the way to find them.

## Sentry (errors)

Region: **EU** (`*.ingest.de.sentry.io`). The CSP allows only that host (D-081). Both sides enforce it
(D-079): the API refuses at boot a `SENTRY_DSN` whose host is not `*.ingest.de.sentry.io`, and the web
build fails on a `VITE_SENTRY_DSN` on any other host. Create the projects in the EU region.

| Project | Platform | Variable | Where |
|---|---|---|---|
| `raseed-api` | Node | `SENTRY_DSN`, optional `SENTRY_ENVIRONMENT` | `api` service variables |
| `raseed-web` | React | `VITE_SENTRY_DSN`, `VITE_SENTRY_ENVIRONMENT` and the upload trio `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | `web` service, available to the Docker build |

- The release is `RAILWAY_GIT_COMMIT_SHA`, which Railway sets (the web build copies it into `VITE_RELEASE`).
  A web build with `SENTRY_AUTH_TOKEN` and no release fails by design.
- The API reports only 5xx errors (a 4xx is a user mistake and sends nothing). Events carry the request id,
  `companyId`, `userId`, route and method as tags; no email, name, phone, body, headers or query string.
- The web build with a DSN adds a Sentry chunk (about 97 KB, 33 KB gzipped) that the service worker
  precaches. A build without a DSN has no Sentry code at all. Source maps are uploaded and then deleted from
  the image.
- **Alert rules** (each project, Alerts, Create alert, Issues):
  1. **A new issue:** when "a new issue is created", notify the owner's channel.
  2. **A spike:** when the issue "happens more than 10 times in 5 minutes", notify.
- Find a customer's error by Request ID: search the issue's tag `requestId`.

## Better Stack (uptime and heartbeats; free tier)

Alert channel: **email** to the owner. The free plan refuses push, SMS and calls; keep email notifications
on the phone, or move to a paid plan for calls (checklist 16).

| Monitor | Type | Target | Interval | Alert when |
|---|---|---|---|---|
| API ready | HTTP | `https://raseedstock.com/api/health/ready` | 1 minute | not 200 (it answers 503 when the database is unreachable) |
| Web | HTTP | `https://raseedstock.com/` | 3 minutes | not 200 |
| Paystack webhook | HTTP | `https://raseedstock.com/api/billing/webhooks/paystack` | 3 minutes | a 5xx or a timeout. A GET is expected to answer a 4xx: set the expected status range to 4xx so a healthy route is "up". |
| `backup` | Heartbeat | the cron service pings it | period 6 h, grace 1 h | no ping in 7 hours, or a `/fail` ping |
| `synthetic` | Heartbeat | the cron service pings it | period 15 minutes, grace 10 minutes | no ping in 25 minutes, or a `/fail` ping |
| `reconcile` | Heartbeat | the `backup` service pings it after its scheduled jobs (D-122) | period 6 h, grace 1 h | no ping in 7 hours, or a `/fail` ping |
| `db-size` | Heartbeat | the `backup` service pings it once after each backup, when `DB_SIZE_HEARTBEAT_URL` is set with `DB_SIZE_ALERT_MB`, `DB_CONN_ALERT_PCT` or both (audit-16 L20, M16-l; connections M24, D-195) | period 6 h, grace 1 h | no ping in 7 hours, or a `/fail` ping: the database is over its size limit, connections are over their percentage, or a check could not run (the body says which) |

- `GET /api/health` is what Railway uses to gate deploys; do not point the monitor at it. `GET
  /api/health/live` only says the process is up (no database); `/ready` checks the database with a 2 second
  timeout. Neither is written to the request log.
- Heartbeat URLs are secrets in practice: they go in `BACKUP_HEARTBEAT_URL`, `SYNTHETIC_HEARTBEAT_URL`,
  `RECONCILE_HEARTBEAT_URL` and `DB_SIZE_HEARTBEAT_URL`, never in a commit. The scripts append `/fail` to report a failure at once.
- Status page for customers: https://raseed.betteruptime.com (see "Live since" above).
- Every alert has a response: ready failing is `docs/runbooks/restore.md` (database) or
  `docs/runbooks/rollback.md` (a bad release); the webhook monitor is `docs/runbooks/payment-outage.md`;
  the backup heartbeat is section "Backup service" below; the synthetic heartbeat is "Synthetic service"; the
  reconcile heartbeat is "Scheduled jobs"; the db-size heartbeat is "Database size".

## Railway cron services

Both run the ops image (`docker/ops/Dockerfile`, D-082): Postgres 16 client, `age`, `rclone`, `curl`, `jq`,
as a non-root user. They are NOT part of `api` or `web`. Create each in the same project and environment,
from the same repository, then set (dashboard settings; Railway has retired config-as-code, so the
`docker/ops/railway.*.json` files record the values but the dashboard is what applies):

| Setting | Backup service | Synthetic service |
|---|---|---|
| Name | `backup` | `synthetic` |
| Root directory | empty (repository root) | empty |
| Dockerfile path | `docker/ops/Dockerfile` | `docker/ops/Dockerfile` |
| Start command | `/ops/backup.sh` | `/ops/synthetic.sh` |
| Cron schedule (UTC) | `30 */6 * * *` (every 6 hours, D-084) | `*/15 * * * *` |
| Restart policy | Never | Never |
| Public networking | none | none |
| Watch paths | `docker/ops/**` | `docker/ops/**` |

Cron services start, run and exit; a run that stays up past the next schedule is skipped by Railway, so the
scripts must exit (they do, and every call has a timeout).

### Backup service

Variables (set with `--stdin` or the dashboard; never in git):

| Variable | Value |
|---|---|
| `BACKUP_DATABASE_URL` | the `raseed_backup` role's URL on the private network (`postgres...railway.internal`) |
| `BACKUP_AGE_RECIPIENT` | the age PUBLIC key (`age1...`) |
| `BACKUP_BUCKET_PATH` | `offsite:<bucket>/<prefix>` |
| `RCLONE_CONFIG_OFFSITE_TYPE` | `s3` |
| `RCLONE_CONFIG_OFFSITE_PROVIDER` | `Cloudflare` for R2 (or the provider's name) |
| `RCLONE_CONFIG_OFFSITE_ENDPOINT` | the provider's S3 endpoint |
| `RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID`, `RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY` | an access key scoped to this bucket |
| `RCLONE_CONFIG_OFFSITE_NO_CHECK_BUCKET` | `true` if the key cannot create buckets |
| `BACKUP_HEARTBEAT_URL` | the Better Stack `backup` heartbeat URL |
| `DB_SIZE_ALERT_MB` | optional: a whole number of MB, about 80% of the Postgres volume (see "Database size") |
| `DB_SIZE_HEARTBEAT_URL` | optional: the Better Stack `db-size` heartbeat URL (a separate heartbeat, never the backup's); without it neither database check runs |
| `DB_CONN_ALERT_PCT` | optional: a whole number from 1 to 100, suggested `80`; with `DB_SIZE_HEARTBEAT_URL`, the connections check (see "Database size"). Unset: no connections check |

Leave `BACKUP_DATE` and `BACKUP_HOUR` unset in production (they exist for tests).

One-time, with the owner's go: create the role on production as the Postgres superuser. Generate the
password into a shell variable FIRST: you need it twice (the role, then `BACKUP_DATABASE_URL`), and a value
generated inline on the psql line is gone once the command ends. The workstation is Windows, so run psql
from the `postgres:16` image (a temporary TCP proxy gives the public host and port, `docs/DEPLOY-RAILWAY.md`
section 2; delete the proxy afterwards). The SQL goes in on stdin and both passwords travel as environment
variables, so neither is on the host command line or in shell history (psql inside the throwaway
container does receive the value as an argument):

```bash
BACKUP_PW=$(openssl rand -hex 24)      # hex, so it is safe inside a URL; save it to out/backup/backup-role-password.txt now
export BACKUP_PW
read -rs PGPASSWORD; export PGPASSWORD # the Postgres superuser's password, typed, not echoed
docker run --rm -i -e PGPASSWORD -e BACKUP_PW postgres:16 \
  sh -c 'psql "host=<proxy host> port=<proxy port> user=postgres dbname=railway sslmode=require" \
         -v ON_ERROR_STOP=1 -v backup_password="$BACKUP_PW" -f -' \
  < docker/provision-backup-role.sql
```

The script grants CONNECT, USAGE and SELECT only, and sets default privileges for tables `raseed_owner`
creates later. Then build the backup service's URL from the same variable, with the private host (the job
runs inside Railway), and paste it into the `backup` service's `BACKUP_DATABASE_URL`:

```bash
printf 'postgresql://raseed_backup:%s@postgres.railway.internal:5432/railway\n' "$BACKUP_PW"
unset BACKUP_PW PGPASSWORD
```

(`railway` is `${{Postgres.PGDATABASE}}`; use the real name if it differs.) **Rotation**, or after a
restore that created the role with a throwaway password (`docs/runbooks/restore.md` B7): the script never
changes an existing role's password, so set the new one with `ALTER ROLE` the same way, then update
`BACKUP_DATABASE_URL`:

```bash
BACKUP_PW=$(openssl rand -hex 24); export BACKUP_PW
read -rs PGPASSWORD; export PGPASSWORD
printf '%s\n' "ALTER ROLE raseed_backup WITH PASSWORD :'backup_password';" \
  | docker run --rm -i -e PGPASSWORD -e BACKUP_PW postgres:16 \
      sh -c 'psql "host=<proxy host> port=<proxy port> user=postgres dbname=railway sslmode=require" \
             -v ON_ERROR_STOP=1 -v backup_password="$BACKUP_PW" -f -'
```

(`:'backup_password'` is expanded by psql only in a script read with `-f`, not in `-c`, which is why the
statement goes in on stdin.)

Check it: redeploy the service to run it now, wait for `backup: done` in the service log and the heartbeat to
turn green, and list the bucket (`rclone lsl offsite:<bucket>/<prefix>/daily/`). The backup writes
`.incoming/<name>` first and moves it to `daily/YYYY-MM-DDTHH.dump.age` (the UTC date and hour, so each of the four
runs a day keeps its own object and a re-run in the same hour replaces it; M16-l), plus `monthly/YYYY-MM.dump.age` on
the 1st (each run on the 1st replaces it, so the last run of the 1st stays), so a final key never holds a partial file. A failed run pings `/fail` and leaves no final object.
**Then do a restore drill from that object** (`docs/runbooks/restore.md` B) before trusting it.

#### Scheduled jobs (M15, O2, C17, D-122)

After `backup: done`, the same run calls the API's `POST /jobs/<job>` over the private network, every page of
each job (`nextCursor`, at most 200 calls a job, 120 s a call), in this order: `billing-sweep` every run,
`terms-notice` every run (M17: the Terms-change email, idle while no Terms version is published),
`paystack-reconcile` and `paddle-reconcile` (D-203) on the 00 UTC run only (the hour is read when the backup starts, so a slow backup keeps it), then
`ledger-reconcile` every run (FR-M6), then `metrics-rollup` on the 00 UTC run only (M18, D-170: the platform metrics'
weekly counts; a failed call pings the reconcile heartbeat `/fail`, and the next day's run recomputes what it missed).
It runs last on purpose (ledger-reconcile matters more), so a long ledger-reconcile can use up the deadline before it:
a missed day is recomputed by the next run, but each run covers only the current and the previous week, so more than
about 7 missed days in a row loses a week's counts for good. A reconcile `/fail` that repeats for days is the signal. Their result never changes the backup's: the backup heartbeat is
already pinged, and the script exits 0 whatever the jobs did. A failed backup exits before them, so that run has no
jobs (the backup heartbeat's `/fail` is the alert).

| Variable | Service | Value |
|---|---|---|
| `JOBS_URL` | `backup` | `http://api.railway.internal:3000` (the API's private address; no `/api` prefix) |
| `JOBS_TOKEN` | `backup` and `api` | the same random value, `openssl rand -hex 32`; never in git or a log |
| `RECONCILE_HEARTBEAT_URL` | `backup` | the Better Stack `reconcile` heartbeat URL |
| `JOBS_SKIP_COMPANY_IDS` | `api` | the synthetic tenant's company id (P-c), comma-separated if more |
| `JOBS_HOUR_UTC` | leave unset | tests only: the hour the paystack gate reads |
| `JOBS_DEADLINE_SECONDS` | leave unset | default 2700 (45 minutes): no job call starts after it, then `/fail` |

The `reconcile` heartbeat gets a success ping only when every job call succeeded and both reconciliations,
`billing-sweep` and `terms-notice` found nothing; it gets `/fail` on any failed call (the API down, a 401 or 404 because `JOBS_TOKEN` is missing or differs,
an answer that is not the job's JSON) or any finding, and also when `JOBS_URL` or `JOBS_TOKEN` is unset on the
`backup` service, when a job's cursor does not advance, or when the step passes its 45-minute deadline. **Response to
a `/fail`:** read the `backup` service's log for the `jobs:` lines (which job, which call, `findings: N`), then the
API's log and Sentry. **A company whose run threw, in any job but `metrics-rollup`, fails the heartbeat** (M19, D-181; live from
the release that carries it): `JobsController` counts a company whose run threw as one finding and logs `job <name> failed company=…`
with a Sentry event. `billing-sweep` and `terms-notice` report no findings of their own, so a finding there is always
such a company: its run rolled back, so its reminders, price notices or Terms emails were not sent this run (the next
run retries them); find the error by that log line. An email that fails to send after the commit (a provider outage)
is caught and logged as `job <name> alerting failed company=…`, not counted: it does not fail the heartbeat. `metrics-rollup` findings are not counted (D-170): a company that fails there shows only as
that log line and Sentry event, and the next 00 UTC run recomputes the week. A company's ledger findings are ONE `LedgerMismatchError` event (counts by field, the first 10 ledgers) and up
to 200 log lines `reconcile mismatch company=… project=… item=… field=…`. A `reconcile unconfirmed` line is not a
finding: either a ledger lock was busy (the next run checks it again), or the company had more suspect items than the
50 the run re-checks under lock (`items=N` counts the rest; FR-M4, M16). The first 50 are still checked, so a real
drift that wide still shows as findings; a tail with no findings beside it was most likely a big import landing during
the scan. Nothing is fixed automatically (C7): a mismatch means a
stored balance or cost disagrees with the replayed ledger, so find the cause (a hand edit, a bug) before anything is
rewritten; the replay is the truth, and the next movement on that ledger rewrites its balance from it.
Since M24 (D-195) there is one exception: a `movement.*` finding on a row that sits before the ledger's last checkpoint
is not rewritten by the next movement, which resumes after it. The wrong cost stays on that row and does not spread;
`valuation:recompute` lists that ledger even when its balance and checkpoints agree (a `movements N stored cost(s)`
line in the dry run) and `--execute` repairs it.
**A `checkpoint.*` finding is different (M24, D-195): the next movement does NOT heal it.** A stored checkpoint that
disagrees with the replay (usually a movement inserted or changed by SQL, outside the app) is still trusted, so the
next save resumes from it and stores wrong balances and costs for every row after it. Once the cause is found, rewrite
the item by a full replay with the `valuation:recompute` CLI: a dry run first,
`node dist/scripts/valuation-recompute.js --company <companyId> --item <itemId>`, then the same with `--execute`
(on Railway, as in `docs/runbooks/replay-failure.md` step 5). The dry run lists a ledger as drifted when its stored
figures differ from a whole replay, and also when the figures agree but the balance is stamped (so a save would
resume from its checkpoints) and its checkpoints differ from the replay; such a ledger shows equal stored and replayed
figures and the line `checkpoints N mismatch(es) with a whole replay: the next save would resume from a stale
checkpoint`. `--execute` rewrites each drifted ledger, checkpoints included. Run the dry run again: it should report
`0 ledger(s) drifted`.

`paystack-reconcile` (00 UTC run, D-124) compares Paystack's last 48 h with the payments: ONE `PaystackMismatchError`
event per company (counts by kind, the first 10 references or payment ids) and log lines `paystack mismatch
company=… kind=…`. Kinds: `PAID_NOT_RECORDED` (Paystack took the money, no payment row: replay the webhook from the
Paystack dashboard, `docs/runbooks/payment-outage.md`, or record it manually), `AMOUNT_MISMATCH`, `RECORDED_NOT_PAID`
(a webhook payment Paystack does not list as paid: check the transaction in the dashboard before anything else; a
`reversed` one whose refunds recorded with `billing:refund` total its full amount is matched and not reported, M17c C8,
so a reported reversal means the refund is not recorded in full: record it, `docs/runbooks/refunds.md`),
`UNAPPLIED` (a payment that did not apply, recorded in the last 48 h: refund or apply it by hand, then press Resolve on
it in the platform console's company page, with a note saying what was done), and
`UNKNOWN_REFERENCE` (`company=none`: a success in Raseed's `rsd_…` format that no attempt owns). Not findings (info
lines `paystack info …`, never counted): unapplied payments older than 48 h (one line per company per run with the count
and the first 10 payment ids; they are not alerted again; work them from this line or the platform console, and Resolve each once
dealt with, after which it leaves this line too), an unapplied payment Paystack lists as `reversed` (refunded), and the count of
successes in other reference formats (another integration on the same Paystack account). A reference with unusual
characters is logged as `<invalid len=N>`; look it up in the dashboard by date. A `jobs: paystack-reconcile failed` line with a 503 is Paystack unreachable (or the key refused): nothing
was compared; the next 00 UTC run tries again. Nothing is fixed automatically.

`paddle-reconcile` (00 UTC run, D-203; nothing unless `PAYMENT_PROVIDER=paddle`) compares Paddle's last 48 h of payments
and its live subscriptions with ours: ONE `PaddleMismatchError` per company and log lines `paddle mismatch company=…
kind=… id=…` with Paddle's ids. Look the id up in Paddle's dashboard.

- `PAID_NOT_RECORDED`, `STATUS_DIFFERS`: a webhook was missed. Replay it (Developer tools, Notifications).
- `UNAPPLIED`: a payment that gave no access; the reason is on the company's page in the console. Refund it in Paddle.
- `UNKNOWN_COMPANY` (`company=none`), `CHARGES_CANCELLED_COMPANY`, `TWO_SUBSCRIPTIONS`: a card is charged for nothing.
  Cancel that subscription in Paddle and refund what it took.
- `CANCEL_DIFFERS`: make both sides agree with what the customer asked for.
- `ITEMS_DIFFER`: when ours is the smaller, the same run lowers Paddle's and the next run is clean. Otherwise the customer
  has more than they pay for: compare the items and settle it with them.

A `jobs: paddle-reconcile failed` line with a 503 is Paddle unreachable or the key refused.

#### Database size (audit-16 L20, M16-l; the connections check, M24, D-195)

With both `DB_SIZE_ALERT_MB` and `DB_SIZE_HEARTBEAT_URL` set on the `backup` service, each run, after the backup is
uploaded and its heartbeat pinged (and before the scheduled jobs), reads `pg_database_size(current_database())` as
`raseed_backup` (it needs only CONNECT, which the role has) and logs `backup: database size N MB (limit L MB)`, which
gives a growth series in the service log. Over the limit it logs `backup: database size N MB is over
DB_SIZE_ALERT_MB=L MB (B bytes)`. A limit that is not a whole number, or a size that cannot be read, is also a failure.
`DB_SIZE_ALERT_MB` unset: no size check.

**Connections (M24).** With `DB_CONN_ALERT_PCT` (1 to 100) and `DB_SIZE_HEARTBEAT_URL` set, the same run counts the
sessions logged in as a role on the whole server (`pg_stat_activity` rows with `usesysid IS NOT NULL`;
`max_connections` is server-wide) against `max_connections` minus `superuser_reserved_connections`. It needs no
privilege beyond what `raseed_backup` has. Postgres's own background processes are not counted; parallel workers and
replication senders are, so the count runs slightly high, the safe side. Its log lines:
- `backup: database connections U of N usable (alert at P%)`: under the line, a pass;
- `backup: database connections U of N usable is over DB_CONN_ALERT_PCT=P%`: over it, a failure;
- `backup: could not read the database connections (alert at P%)`: the count failed, a failure;
- `backup: DB_CONN_ALERT_PCT is not a whole number from 1 to 100; connections were not checked`: a failure.
A value with a leading zero is read as decimal (`080` is 80%, `050` is 50%, `08` is 8%); more than three characters is
rejected (`0100` is not checked). **It is a 6-hourly sample:** it catches pools sized
past the server and connections that leak and stay, not a burst between two runs. A burst shows as Prisma `P2028`
errors in the API's log; between runs, Railway's Postgres Metrics tab is the only view.

**One ping for both checks.** A run sends the `db-size` heartbeat exactly one ping: `/fail` with every failure message
as the body (one per line) if either check failed, a success ping if at least one check ran and none failed, nothing
if neither ran. `DB_SIZE_HEARTBEAT_URL` unset: neither check runs. The checks never change the backup's heartbeat or
exit status.

Set `DB_SIZE_ALERT_MB` to about 80% of the Postgres volume (Railway, Postgres service, Metrics or volume settings), and
`DB_CONN_ALERT_PCT` to `80`.
**Response to a `/fail`:** read the `/fail` body in Better Stack, or the `backup:` lines in the service log; each line
names its check.
- **Size:** either grow the volume in Railway and raise `DB_SIZE_ALERT_MB` with it, or find what grew (`SELECT relname,
  pg_total_relation_size(oid) FROM pg_class WHERE relkind = 'r' ORDER BY 2 DESC LIMIT 10` as the superuser). Nothing is
  deleted automatically.
- **Connections over:** as the superuser, `SELECT usename, application_name, state, count(*) FROM pg_stat_activity
  GROUP BY 1, 2, 3 ORDER BY 4 DESC` shows who holds them. The app's ceiling is its pools: `raseed_app` 10, `raseed_auth`
  10 and `raseed_platform` 5 per API replica, and a deploy briefly runs two replicas (`docs/INFRASTRUCTURE.md` §5).
  Many `idle in transaction` sessions point at a leak (the role backstop in `docs/DEPLOY-RAILWAY.md` §2, once it is run
  on production, ends them after 60 s, D-101). A total near the pools' sum at a quiet hour means the pools are too
  large for `max_connections`: lower a `connection_limit` or raise `max_connections` in Railway. Nothing is ended
  automatically.
- **Could not read, or a bad value:** check `BACKUP_DATABASE_URL` and the variable's value; the next run checks again.

### Synthetic service

Variables: `SYNTHETIC_BASE_URL` (`https://raseedstock.com`), `SYNTHETIC_EMAIL`, `SYNTHETIC_PASSWORD`,
`SYNTHETIC_HEARTBEAT_URL`, and optionally `SYNTHETIC_DEVICE_ID`.

- **Device id.** The login body is `{identifier, password, deviceId}`: the API's login schema requires a
  non-empty `deviceId` (sessions are bound to one device), and a login without one is a 422 that would
  ping `/fail` on every run. The script sends `SYNTHETIC_DEVICE_ID`, or `raseed-synthetic-check` when it
  is unset or empty. Leave it unset; the fixed value keeps the synthetic user on one device id run after
  run.

- **Use a DEDICATED tenant and user (D-083), never a real one.** Each login ends that user's other
  session (the single active device rule), so sharing an account with a person signs them out every 15
  minutes. Create a company called, say, "Raseed Synthetic" through the normal signup with an address you
  control, and use its owner as the synthetic user. It writes a login audit row every 15 minutes (about 96
  a day) in that tenant only. A signup trial that lapses makes the company read-only, which the check
  survives (it only reads), but keep it ACTIVE so the check also exercises a normal tenant.
- The script calls `/api/health/ready`, then `POST /api/auth/login`, then `GET /api/dashboard`, and prints
  only the step, status and time. A non-2xx or a timeout exits non-zero and pings `/fail`.

## Logs

Railway keeps logs for a period that depends on the plan; it is not a record. Everything that matters is in
Sentry (errors) and the audit log (who did what). The logs are JSON, one object per line; `docs/OPERATIONS.md`
section 6 gives the shape.

**Better Stack Logs (M20, D-188).** When `BETTERSTACK_LOGS_URL` and `BETTERSTACK_LOGS_TOKEN` are set on `api`
(`docs/DEPLOY-RAILWAY.md`), the API sends a copy of every log line it writes to stdout to the Better Stack source
(`apps/api/src/common/logging/log-shipper.ts`). Only `api` ships; `backup` and `synthetic` stay on Railway's log view
(their lines are few, and their failures page through the heartbeats). Retention is the Better Stack plan's
(`docs/INFRASTRUCTURE.md` §2).

- **Where to search.** In Better Stack, the `raseed-api` source (its live tail and search; the menu names were not
  checked when this was written). Each line keeps its JSON keys:
  `level` (`info`, `warn`, `error`), `message` (a copy of pino's `msg`), `dt` (pino's `time`), and on a request line
  `reqId`, `method`, `path` (no query string), `route`, `statusCode`, `responseTime`, `userAgent`, `companyId`,
  `userId`. Start from a request id a user reports (`reqId`, the `x-request-id` header and every error body carry it),
  or filter `level = error`, or by `companyId`.
- **Railway stays the source of truth.** The shipper is best-effort: a batch Better Stack refuses or that times out
  (5 s) is dropped, never retried; when the queue (8 MB of lines, plus the batch in flight) is full the oldest lines go first; at shutdown it has 2 s.
  A gap in Better Stack is therefore not a gap in the logs: read the same window in Railway's log view.
- **The warning `log shipping failing`.** The shipper reports its own trouble on stderr (never through the logger, so
  it is never shipped), at most once a minute: one JSON line, `level: "warn"`, with `failures` (counts by HTTP status,
  `network` or `timeout` since the last warning), `queueFull` (lines dropped because the queue was full), and the
  running totals `sent`, `dropped`, `failedBatches`. It never holds the token or a log line. What to do, by status:
  - `403`: the token is wrong or was rotated; set the source's current token (`docs/runbooks/credential-rotation.md`).
  - `402`: the plan's quota is used up; raise the plan or wait for the period to reset.
  - `413` or `406`: a batch Better Stack would not take; report it as a bug with the warning line.
  - `5xx`, `network`, `timeout`: Better Stack is down or slow; check its status page. Nothing to do on our side; the
    requests are unaffected and Railway still has every line.
  - `queueFull` only: Better Stack is slower than the log rate (an import or a sync storm); it passes.
- **Turning it off.** Unset both variables on `api` and redeploy. One without the other refuses to boot.

## Bucket lifecycle rules (set in the provider's dashboard)

| Prefix | Delete after | Why |
|---|---|---|
| `daily/` | 35 days | a month of 6-hourly backups (four objects a day, `daily/YYYY-MM-DDTHH.dump.age`) plus a margin |
| `monthly/` | 400 days | a year plus a margin |
| `.incoming/` | 1 day | a killed run's partial object |

Also enable the provider's "abort incomplete multipart uploads" rule (for example after 1 day). These are
defaults pending the owner's retention decision (D-082). Lifecycle rules, not the script, delete objects:
a wrong rule deletes backups, so re-read it after editing and check the listing a day later.
