# 16 Observability and Reliability

*M16 (2026-12-15, branch `m16-checklists-15-18`, record in `docs/M16-CLOSEOUT.md`). Lines ticked in M9 keep their
evidence. Lines M16 closes carry an "M16 evidence" pointer: a `file:symbol`, a test name, a commit or a D-number.
Paths are under `apps/api/` unless they start with another top folder. The audit is
`.superpowers/sdd/2026-12-15-m16-checklists-15-18/audit-16.md`. Lines that a decision meets differently are ticked
"Amended", with the D-entry. What is left is marked **[owner]**.*

## Logging [v1]
- [x] Structured JSON logs (e.g. nestjs-pino) instead of Nest's default text logger — evidence: `apps/api/src/common/logging/pino-options.ts`, `test/logging.e2e-spec.ts`; commit `69b8c3d`; D-078
- [x] Request ID generated at the edge, propagated to logs, jobs, and error responses — evidence: `reqId` on every request and error line equals the `x-request-id` header (`test/logging.e2e-spec.ts`, `69b8c3d`). There is no job queue, so nothing to propagate to there.
  - M16 (audit-16): the note above is out of date. Since M15, scheduled work is the job route `POST /jobs/:job` (D-122). `RequestIdMiddleware` gives each call a request id, and `jobs/jobs.controller.ts` `JobsController` passes it into `systemTenantContext(companyId, requestId)`, its request-scoped log lines and the Sentry report (`{ companyId, requestId }`).
- [x] `companyId`, `userId`, route, status, and duration on every request log — evidence: `pino-options.ts` (`companyId` and `userId` from `req.auth`, only when authenticated), `test/logging.e2e-spec.ts`; `69b8c3d`
- [x] No passwords, tokens, personal data, or full payloads in logs (redaction config tested) — evidence: a whitelisted line shape plus a redaction backup (`pino-options.test.ts`, `test/logging.e2e-spec.ts`); Prisma error text reduced to class, code and target (`safe-error.ts`, `f92b1cd`); D-078
- [x] Log levels sensible; debug off in production — evidence: `LOG_LEVEL`, default `info`, `silent` under test (`apps/api/src/config/env.ts`); `69b8c3d`
- [x] Logs retained and searchable (Railway logs plus a log drain such as Better Stack or Axiom) (owner: Railway's retention depends on the plan, and a log drain such as Better Stack Logs or Axiom is an owner choice; nothing is set up)
  - **Ticked 2026-12-18 (M20, D-188):** after the M14 to M20 release, the boot line `Raseed API listening on :3000 (production)` arrived in the Better Stack Logs source `raseed-api` (US, 3 days' retention on the free plan) at 10:00:06 UTC, followed by the request lines; searchable by SQL there (the Better Stack MCP `query` tool or the Live tail). Railway's own log view keeps the full record.
  - M19 (owner answer, 2026-12-18): Better Stack Logs, yes. The first plan, that the owner sets up a Railway log drain after the release, was dropped the same day: Railway has no log-drain setting (its docs: "Railway does not have a log drain setting, but you can forward stdout using a log forwarder (Vector, Fluent Bit) or emit logs from your app via a vendor SDK or OpenTelemetry"), and Better Stack has no Railway guide. **Moved to M20 as a code task, by the owner's decision:** the API sends its logs straight to Better Stack Logs over HTTPS, with a source token in an env var on the Railway `api` service; the owner creates the Better Stack source and pastes the token. Open until it exists.
  - M20 (D-188): built. `common/logging/log-shipper.ts` sends a copy of every API log line (the request lines and every Nest `Logger` line) to Better Stack Logs when `BETTERSTACK_LOGS_URL` and `BETTERSTACK_LOGS_TOKEN` are set on `api`; stdout is unchanged. Bounded queue, one request in flight, 5 s timeout, dropped and counted rather than retried, at most one stderr warning a minute (`log-shipper.test.ts`). Only `api` ships; `backup` and `synthetic` stay on Railway's log view. Stays `[ ]` until a real API line (the boot line `Raseed API listening on :3000 (production)`) is seen in the source after the release.
  - M20 state (2026-12-18): the source `raseed-api` exists in the US region (`us_west`; `europe` was refused, the owner chose the US), 3 days' retention (free plan); a test line was answered 202; `BETTERSTACK_LOGS_URL` and `BETTERSTACK_LOGS_TOKEN` are set on Railway `api` with `--skip-deploys`, and production (M13) has no shipper, so nothing ships until the M14 to M20 release. **[owner]** accepts Better Stack's DPA before that release, then ticks this line with the date once the boot line is seen in the source (D-188; `docs/INFRASTRUCTURE.md`).
  - M16: still **[owner]**. The logs are one JSON object per line, so any drain ingests them as they are. Until a drain exists, `scripts/perf/log-latency-report.mjs` reads an export (D-139), and its window is the plan's retention.
  - *2026-12-18 close-out: the older "open until" notes above are superseded by D-188: the API ships its logs to Better Stack source `raseed-api` (queried 2026-12-18 for checklist 15's log sample). The SUSPECT note is cleared.*

## Error tracking [v1]
- [x] Sentry (or equivalent) on API and web, with source maps uploaded for the web build — evidence (2026-12-11): live on Railway, org `raseed-5y` (EU), projects `raseed-api` and `raseed-web` (D-079, `docs/runbooks/monitoring.md` "Live since 2026-12-11"); `RASEED-WEB-1` from production resolved through the uploaded source maps. No production API event has been seen yet (the API reports 5xx only); API events are proven from local runs with the real DSN (`RASEED-API-1`, `RASEED-API-2`).
- [x] Release and environment tagged on every event — evidence: `apps/api/src/instrument.ts` (release `RAILWAY_GIT_COMMIT_SHA`, environment) and `apps/web/src/observability/sentry.ts` (`VITE_RELEASE`, `VITE_SENTRY_ENVIRONMENT`); the web build refuses a token build without a release (`3fa8b9e`). Takes effect when the DSNs are set.
- [x] Personal data scrubbing enabled — evidence: `sentry-scrub.ts`, `scrubWebEvent`, real-SDK test `test/sentry.e2e-spec.ts`; D-079
- [x] Alert rules for new error types and error spikes — evidence (2026-12-11, read back with `sentry api organizations/raseed-5y/workflows/`): "New issue" (first seen) and "Spike: >10 events in 5 minutes" (`event_frequency_count` 10 in 5m) on both projects, each emailing the team

## Metrics
- [x] Request rate, error rate, and latency (p50/p95/p99) per endpoint
  - M16 evidence (ruling M16-k, D-139): `scripts/perf/log-latency-report.mjs` reads exported `api` logs and prints, per `METHOD route`, the count, req/min, 4xx %, 5xx % and nearest-rank p50/p95/p99. Tests: `scripts/perf/log-latency-report.test.mjs` "prints p50, p95 and p99 per route template, with the error share", run in CI as `pnpm perf:logs:test` (`801e5a6`). It is a manual report from the logs, not a live metric; the monthly use is in `docs/SLO.md`.
- [x] Business metrics: movements per hour, sync backlog, failed syncs, failed payments, job queue depth and failures
  - M16 evidence (D-139): `docs/runbooks/business-metrics.md`, read-only SQL and log greps for each of these:
    - movements per hour;
    - failed payments (`payment_attempt_outcomes`);
    - job results (`job <name> processed= … findings=`);
    - failed syncs: one `sync batch` info line per batch, with applied, rejected and duplicate counts (`sync/sync.service.ts` `SyncService.run`; test `sync/sync.service.test.ts` "SyncService.run: one \"sync batch\" info line per batch (M16, audit-16 L19)", `801e5a6`).
  - Amended (D-145): "job queue depth" does not apply, because there is no queue (D-122). The sync backlog is per device, visible per user on `/sync` and in the 24 h warning, not centrally.
- [ ] Database: connections, slow queries, storage growth
  - Slow queries: `log_min_duration_statement = '500ms'`, applied at the M13 release (`docs/DEPLOY-RAILWAY.md`).
  - Storage growth: M16 evidence (ruling M16-l, D-140). `docker/ops/backup.sh` `check_db_size` logs `backup: database size N MB (limit L MB)` on every run and pings the `db-size` heartbeat's `/fail` over `DB_SIZE_ALERT_MB`. Test: `scripts/ops-job-test.sh` §9 (`cb3b96b`). Response: `docs/runbooks/monitoring.md` "Database size".
  - Connections: M24 evidence (2026-12-19, D-195). `docker/ops/backup.sh` `check_db_connections` counts sessions logged in as a role (`pg_stat_activity`, `usesysid IS NOT NULL`), server-wide, against `max_connections` minus `superuser_reserved_connections`, on every 6-hourly run, and logs `backup: database connections U of N usable (alert at P%)`. Over `DB_CONN_ALERT_PCT`, or when the count cannot be read, it fails the same `db-size` heartbeat; size and connections send one ping per run (`report_db_checks`). No new privilege for `raseed_backup`. A 6-hourly sample catches mis-sized pools and leaks, not spikes. Test: `scripts/ops-job-test.sh` "backup.sh connections check (DB_CONN_ALERT_PCT)" (conn-over holds a second role's session open and asserts a count of at least 2), run locally, not in CI. Response: `docs/runbooks/monitoring.md` "Database size".
  - **[owner]**:
    - connections between the 6-hourly samples are watched only on Railway's Postgres Metrics tab (each pool's ceiling is its `connection_limit`);
    - create the `db-size` heartbeat and set the two variables (`docs/runbooks/release-qa.md` item 12);
    - set `DB_CONN_ALERT_PCT=80` on the `backup` service (`docs/runbooks/release-qa.md` "M24 checks").
  - *2026-12-18 audit: PARTIAL. Storage growth is live: the `db-size` heartbeat exists with `DB_SIZE_ALERT_MB=4000`, and the 2026-12-18 12:30 UTC run logged `database size 13 MB (limit 4000 MB)` and pinged it (`docs/runbooks/release-qa.md` item 22). Slow queries: `log_min_duration_statement` per `docs/DEPLOY-RAILWAY.md`. Connections: only Railway's Postgres Metrics tab (a manual look, no alert).*

## Health and uptime [v1]
- [x] `/health/live` and `/health/ready` (ready checks DB and queue) — evidence: `apps/api/src/health/health.controller.ts`, `test/health.e2e-spec.ts`; commit `fa1580d`; D-080. There is no queue, so ready checks the database only.
- [x] Railway health checks configured so bad deploys do not receive traffic — evidence: `/health` gates each deploy (`docs/DEPLOY-RAILWAY.md` sections 3 and 4); `/health` is unchanged by M9
- [x] External uptime monitoring on API, web, and webhook endpoint — evidence (2026-12-11): Better Stack monitors Web, API ready and Paystack webhook (expects 404/405), all Up; `docs/runbooks/monitoring.md`. A live alert test on 2026-12-11 (a throwaway monitor, see Verify below) proved incident creation and the alert email.
- [x] Synthetic check: scripted login and dashboard load every 15 minutes on a test tenant — evidence (2026-12-11): Railway cron service `synthetic` (`*/15 * * * *`) runs `docker/ops/synthetic.sh` against tenant "Raseed Synthetic"; `railway cron list --service synthetic` shows runs exiting every 15 minutes; Better Stack heartbeat `synthetic` Up; D-083. Its trial lapses about 2026-12-18; re-check the heartbeat after that.
  - *2026-12-18 close-out: re-checked after the Better Stack trial date: heartbeat `synthetic` (15 min period, 10 min grace) is **up** at 2026-12-18 13:57 UTC, as are `backup`, `reconcile` and `db-size` and the three monitors (Web, API ready, Paystack webhook). The SUSPECT note is cleared.*

## Alerting
- [ ] Alerts go to a phone (not only email) for: API down, error spike, DB near capacity, job failures, webhook failures, backup failure (owner: Better Stack's free plan refuses call, SMS and push, and Sentry emails only. Today every alert is an email (proven 2026-12-11), so a phone needs email notifications on, or a paid Better Stack plan. "DB near capacity" has no alert yet.)
  - M16: still **[owner]** for the phone. "DB near capacity" now has an alert once the owner sets `DB_SIZE_ALERT_MB` and `DB_SIZE_HEARTBEAT_URL` (D-140). Job and webhook-reconciliation failures have one once `RECONCILE_HEARTBEAT_URL` is set (M15, D-122, D-124). Both go out by email like the rest.
  - *2026-12-18 audit: PARTIAL/OWNER. Alerts exist for API down, error spike, DB size (`db-size`), jobs/reconcile and backup (heartbeats `reconcile`, `db-size`, `backup` all up 2026-12-18), but every channel is email (`docs/runbooks/monitoring.md`: the free plan refuses call, SMS, push). Needs the owner: email push on the phone or a paid plan.*
- [ ] Alert thresholds tuned to avoid noise; every alert has a short runbook entry (runbook entries are written, `docs/runbooks/` and `monitoring.md`; owner: tune the thresholds after the monitors have run for a while)
  - M16: the `db-size` heartbeat has its runbook entry (`docs/runbooks/monitoring.md` "Database size"). Tuning is still **[owner]**.
  - *2026-12-18 audit: PARTIAL/OWNER. Runbook entries exist (`docs/runbooks/monitoring.md`, incl. 'Database size'); thresholds not yet tuned (the monitors are days old). Revisit after a month of data.*

## SLOs
- [x] Availability target defined (e.g. 99.5% monthly) **[owner]**
  - Written as 99.5% per calendar month in `docs/SLO.md`, measured by the Better Stack "API ready" monitor (ruling M16-q, D-139). M16 left it for the owner to confirm the number; answered below.
  - **Amended (D-146 item 6, D-147), M17:** the owner confirmed 99.5% monthly as an **internal** target (`docs/SLO.md`), not a promise in the Terms; the Terms draft's availability clause states it as a target with no service credits (`docs/legal/drafts/terms.en.md` §3).
- [x] Latency SLOs from the spec (movement save p95 < 500ms)
  - M16 evidence (D-139): `docs/SLO.md`: `POST /movements` p95 < 500 ms and the item card p95 < 2 s (from `HANDOVER.md` "Performance targets"). It names how each is measured (`scripts/perf/log-latency-report.mjs` over a month of logs) and the M13 lab baseline (p95 62 ms and 1,633 ms).
- [ ] Error budget reviewed monthly
  - The review is written: `docs/SLO.md` "The monthly review" (budget 0.5% of the month's minutes; inputs: Better Stack availability, the latency report, Sentry, incident notes; rule: budget spent → reliability first) with a review log. **[owner]**: put it on the calendar. Ticked after the first review row is filled in.
  - *2026-12-18 audit: GAP (recurring). Mechanism in place: `docs/SLO.md` 'The monthly review' and calendar row `monthly-review`, first due 2027-01-01; the review log is empty. Tick after the first row is filled.*

## Resilience
- [x] Graceful shutdown: in-flight requests and jobs finish on deploy
  - M16 evidence (ruling M16-j, D-138):
    - `src/app-shutdown.ts`: `AppShutdown` drains, then closes the pools and Chromium after the HTTP server has drained; `gracefulShutdown` has a 25 s deadline and flushes Sentry;
    - `main.ts` registers its own SIGTERM and SIGINT handler;
    - tests: `test/shutdown.e2e-spec.ts` "answers a request in flight at close() with its database read, refuses a new connection, then closes every pool" (RED under the old hook order) and `src/app-shutdown.test.ts` (`c6ee697`, `9f0a327`).
  - *2026-12-18 close-out: the "owner only" wording about the draining variable is out of date: `docs/runbooks/release-qa.md` records it set on production on 2026-12-18. The SUSPECT note is cleared.*

    A job call cut by a deploy is safe (`docs/DEPLOY-RAILWAY.md`). **[owner]**: in production it does nothing until `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30` is set on `api` (`docs/runbooks/release-qa.md` item 11).
- [x] Timeouts on every outbound call (payment provider, email, SMS) with retries and backoff
  - Amended (D-145; audit-16 found it already done). Every outbound call has a timeout:
    - Paystack and Resend 10 s (`billing/providers/paystack.provider.ts`, `email/resend.provider.ts`);
    - HIBP 3 s (`auth/breached-password/breached-password.checker.ts`);
    - the Better Stack log shipper 5 s per batch, and 2 s for the whole flush at shutdown (`common/logging/log-shipper.ts`, M20, D-188);
    - the ops scripts use `curl --max-time`.

    Retries only where a retry is safe:
    - a charge is never retried automatically (the 180 s hold, `PAYMENT_HOLD_MS`);
    - billing emails retry once on 429/5xx;
    - auth emails are asked for again by the user.
    - log batches are never retried: stdout holds every line, and a retry would grow memory while Better Stack is down (D-188).

    There is no SMS provider.
- [x] Circuit breaking or fallback when the payment provider is down (users can still work; payment retried)
  - Amended (D-145, confirmed by the owner in D-146; audit-16 found it already done, owner question 7): a fallback, no breaker.
    - Entitlements come from the subscription's dates, so site work never waits on Paystack.
    - Payment is retried through Paystack's webhook retries, the verify poll, the daily reconciliation (D-124) and the platform admin's manual payment (`docs/runbooks/payment-outage.md`).
- [x] Offline PWA design means site work continues during short API outages (verify)
  - M16 evidence: `e2e/offline-api-down.spec.ts` "a receipt queues while every /api request answers 502, and syncs on its own once the API is back". It has a no-route control, and the server-side balance is checked after the sync (`aca1fe3`, `1d19cba`).
  - M16 final fix wave (final review I3, `953b8ae`, `c755dde`): a 502, 503 or 504 in the first seconds of an outage, before offline mode starts, now queues the entry or receipt under the command id its POST carried (`isGatewayError`, the same "may have landed" path as NETWORK) instead of showing an error. Unit tests in `MovementEntry.offline.test.tsx` and `TransferDetail.offline.test.tsx` (an HTML 502, a 503 with the proxy's own JSON code, a 504; an API 500 is still shown), and the e2e step "I3: a 502 before the indicator flips …": the POST lands, the proxy answers 502, the receipt queues with no error, syncs once as DUPLICATE, and the server holds it once. RED before the fix and green locally; the CI run is pending with the branch's first push.

## Incidents
- [x] Status page (e.g. Better Stack or Instatus) for customers — evidence (2026-12-11): https://raseed.betteruptime.com (Better Stack status page "Raseed", id 286835) over the three monitors, shown as Web app, API and Payments webhook; no subscriptions; no custom domain yet (a `status.raseedstock.com` CNAME is optional).
- [x] Incident process: declare, communicate (status page + WhatsApp to affected tenants), resolve, write a short postmortem — evidence: `docs/runbooks/incident.md` (severities, status-page and WhatsApp templates in en and ar, the fix runbooks per symptom, a one-page postmortem template under `docs/incidents/`). The WhatsApp support number is the owner's to add.
- [x] Runbooks in `docs/runbooks/` for: DB restore, rollback, payment outage, stuck sync, replay failure — evidence: `docs/runbooks/restore.md`, `rollback.md`, `payment-outage.md`, `stuck-sync.md`, `replay-failure.md`, plus `credential-rotation.md`, `region-outage.md`, `monitoring.md`

## Verify before done
- [x] Trigger a test error in staging; screenshot it in error tracking with source-mapped stack and no personal data — evidence (2026-12-11): `RASEED-WEB-1` from production (release `6c8511f`, frame resolved to `@sentry/browser/.../helpers.js:69:14` through the uploaded source maps, Users 0) and `RASEED-API-1` from a local run with the real DSN (readable frame `HealthController.sentryTestError`, Users 0, no headers or body). Screenshots kept off git in `out/evidence/16-sentry-*.jpg` (dashboards show the owner's account).
- [x] Uptime and synthetic monitors green; screenshot — evidence (2026-12-11): Better Stack monitors Web, API ready, Paystack webhook all Up; heartbeats `synthetic` (15 min) and `backup` (6 h) Up. Screenshots in `out/evidence/16-betterstack-*.jpg`.
- [ ] Kill the DB connection in staging; confirm readiness fails and alerts fire (the 503 is proven in `test/health.e2e-spec.ts`. The alert half is proven on 2026-12-11 with a throwaway monitor on `/api/health/ready` that expected 418: an incident opened within seconds, the email "ALERT TEST (delete me)" reached the owner's inbox, and it recovered when corrected. The kill itself is not done: there is no staging any more, and it is not done to production.)
  - M16: **[owner]** to accept the two halves as Amended (D-145, audit-16 recommendation), or defer until a staging environment exists.
  - *2026-12-18 audit: OWNER. No staging exists (O6, D-175) and the kill is not run on production. The alert half was proven 2026-12-11. Needs the owner to accept this as Amended (503 in `test/health.e2e-spec.ts` plus the throwaway-monitor alert) or to run a drill.*
  - *2026-12-18 close-out: Amended (D-190): no staging (D-175); the 503 is proven in `test/health.e2e-spec.ts`, the alert path on 2026-12-11.*
- [x] Log sample showing request ID across API, job, and error report — evidence (2026-12-11): (a) a local run of the built API with the real Sentry DSN and a temporary failing route (not committed): request id `d24a030f-4aa4-4e12-af13-f9d5dbd8d856` sent as `x-request-id` appears as `reqId` on both the `AllExceptionsFilter` error line and the `request errored` line (500), and as the `requestId` tag on Sentry issue `RASEED-API-2` (environment `local-test`). (b) Production: id `38e84503-dc08-453a-8826-d77cb6bc1370` sent to `https://raseedstock.com/api/auth/me` came back in the `x-request-id` header and appears as `reqId` in the Railway `api` log. There is no job queue. No production API Sentry event exists yet to pair with a production log line.
  - M16 (audit-16): "There is no job queue" is out of date. Since M15 the job route carries the request id into its log lines and Sentry reports (see the request ID line above). **[owner]**: a production job log line can be added once `JOBS_TOKEN` is set and the cron has run.
