# 16 Observability and Reliability

## Logging [v1]
- [x] Structured JSON logs (e.g. nestjs-pino) instead of Nest's default text logger — evidence: `apps/api/src/common/logging/pino-options.ts`, `test/logging.e2e-spec.ts`; commit `69b8c3d`; D-078
- [x] Request ID generated at the edge, propagated to logs, jobs, and error responses — evidence: `reqId` on every request and error line equals the `x-request-id` header (`test/logging.e2e-spec.ts`, `69b8c3d`). There is no job queue, so nothing to propagate to there.
- [x] `companyId`, `userId`, route, status, and duration on every request log — evidence: `pino-options.ts` (`companyId` and `userId` from `req.auth`, only when authenticated), `test/logging.e2e-spec.ts`; `69b8c3d`
- [x] No passwords, tokens, personal data, or full payloads in logs (redaction config tested) — evidence: a whitelisted line shape plus a redaction backup (`pino-options.test.ts`, `test/logging.e2e-spec.ts`); Prisma error text reduced to class, code and target (`safe-error.ts`, `f92b1cd`); D-078
- [x] Log levels sensible; debug off in production — evidence: `LOG_LEVEL`, default `info`, `silent` under test (`apps/api/src/config/env.ts`); `69b8c3d`
- [ ] Logs retained and searchable (Railway logs plus a log drain such as Better Stack or Axiom) (owner: Railway's retention depends on the plan, and a log drain such as Better Stack Logs or Axiom is an owner choice; nothing is set up)

## Error tracking [v1]
- [x] Sentry (or equivalent) on API and web, with source maps uploaded for the web build — evidence (2026-12-11): live on Railway, org `raseed-5y` (EU), projects `raseed-api` and `raseed-web` (D-079, `docs/runbooks/monitoring.md` "Live since 2026-12-11"); `RASEED-WEB-1` from production resolved through the uploaded source maps. No production API event has been seen yet (the API reports 5xx only); API events are proven from local runs with the real DSN (`RASEED-API-1`, `RASEED-API-2`).
- [x] Release and environment tagged on every event — evidence: `apps/api/src/instrument.ts` (release `RAILWAY_GIT_COMMIT_SHA`, environment) and `apps/web/src/observability/sentry.ts` (`VITE_RELEASE`, `VITE_SENTRY_ENVIRONMENT`); the web build refuses a token build without a release (`3fa8b9e`). Takes effect when the DSNs are set.
- [x] Personal data scrubbing enabled — evidence: `sentry-scrub.ts`, `scrubWebEvent`, real-SDK test `test/sentry.e2e-spec.ts`; D-079
- [x] Alert rules for new error types and error spikes — evidence (2026-12-11, read back with `sentry api organizations/raseed-5y/workflows/`): "New issue" (first seen) and "Spike: >10 events in 5 minutes" (`event_frequency_count` 10 in 5m) on both projects, each emailing the team

## Metrics
- [ ] Request rate, error rate, and latency (p50/p95/p99) per endpoint
- [ ] Business metrics: movements per hour, sync backlog, failed syncs, failed payments, job queue depth and failures
- [ ] Database: connections, slow queries, storage growth

## Health and uptime [v1]
- [x] `/health/live` and `/health/ready` (ready checks DB and queue) — evidence: `apps/api/src/health/health.controller.ts`, `test/health.e2e-spec.ts`; commit `fa1580d`; D-080. There is no queue, so ready checks the database only.
- [x] Railway health checks configured so bad deploys do not receive traffic — evidence: `/health` gates each deploy (`docs/DEPLOY-RAILWAY.md` sections 3 and 4); `/health` is unchanged by M9
- [x] External uptime monitoring on API, web, and webhook endpoint — evidence (2026-12-11): Better Stack monitors Web, API ready and Paystack webhook (expects 404/405), all Up; `docs/runbooks/monitoring.md`. A live alert test on 2026-12-11 (a throwaway monitor, see Verify below) proved incident creation and the alert email.
- [x] Synthetic check: scripted login and dashboard load every 15 minutes on a test tenant — evidence (2026-12-11): Railway cron service `synthetic` (`*/15 * * * *`) runs `docker/ops/synthetic.sh` against tenant "Raseed Synthetic"; `railway cron list --service synthetic` shows runs exiting every 15 minutes; Better Stack heartbeat `synthetic` Up; D-083. Its trial lapses about 2026-12-18; re-check the heartbeat after that.

## Alerting
- [ ] Alerts go to a phone (not only email) for: API down, error spike, DB near capacity, job failures, webhook failures, backup failure (owner: Better Stack's free plan refuses call, SMS and push, and Sentry emails only. Today every alert is an email (proven 2026-12-11), so a phone needs email notifications on, or a paid Better Stack plan. "DB near capacity" has no alert yet.)
- [ ] Alert thresholds tuned to avoid noise; every alert has a short runbook entry (runbook entries are written, `docs/runbooks/` and `monitoring.md`; owner: tune the thresholds after the monitors have run for a while)

## SLOs
- [ ] Availability target defined (e.g. 99.5% monthly) **[owner]**
- [ ] Latency SLOs from the spec (movement save p95 < 500ms)
- [ ] Error budget reviewed monthly

## Resilience
- [ ] Graceful shutdown: in-flight requests and jobs finish on deploy
- [ ] Timeouts on every outbound call (payment provider, email, SMS) with retries and backoff
- [ ] Circuit breaking or fallback when the payment provider is down (users can still work; payment retried)
- [ ] Offline PWA design means site work continues during short API outages (verify)

## Incidents
- [x] Status page (e.g. Better Stack or Instatus) for customers — evidence (2026-12-11): https://raseed.betteruptime.com (Better Stack status page "Raseed", id 286835) over the three monitors, shown as Web app, API and Payments webhook; no subscriptions; no custom domain yet (a `status.raseedstock.com` CNAME is optional).
- [x] Incident process: declare, communicate (status page + WhatsApp to affected tenants), resolve, write a short postmortem — evidence: `docs/runbooks/incident.md` (severities, status-page and WhatsApp templates in en and ar, the fix runbooks per symptom, a one-page postmortem template under `docs/incidents/`). The WhatsApp support number is the owner's to add.
- [x] Runbooks in `docs/runbooks/` for: DB restore, rollback, payment outage, stuck sync, replay failure — evidence: `docs/runbooks/restore.md`, `rollback.md`, `payment-outage.md`, `stuck-sync.md`, `replay-failure.md`, plus `credential-rotation.md`, `region-outage.md`, `monitoring.md`

## Verify before done
- [x] Trigger a test error in staging; screenshot it in error tracking with source-mapped stack and no personal data — evidence (2026-12-11): `RASEED-WEB-1` from production (release `6c8511f`, frame resolved to `@sentry/browser/.../helpers.js:69:14` through the uploaded source maps, Users 0) and `RASEED-API-1` from a local run with the real DSN (readable frame `HealthController.sentryTestError`, Users 0, no headers or body). Screenshots kept off git in `out/evidence/16-sentry-*.jpg` (dashboards show the owner's account).
- [x] Uptime and synthetic monitors green; screenshot — evidence (2026-12-11): Better Stack monitors Web, API ready, Paystack webhook all Up; heartbeats `synthetic` (15 min) and `backup` (6 h) Up. Screenshots in `out/evidence/16-betterstack-*.jpg`.
- [ ] Kill the DB connection in staging; confirm readiness fails and alerts fire (the 503 is proven in `test/health.e2e-spec.ts`. The alert half is proven on 2026-12-11 with a throwaway monitor on `/api/health/ready` that expected 418: an incident opened within seconds, the email "ALERT TEST (delete me)" reached the owner's inbox, and it recovered when corrected. The kill itself is not done: there is no staging any more, and it is not done to production.)
- [x] Log sample showing request ID across API, job, and error report — evidence (2026-12-11): (a) a local run of the built API with the real Sentry DSN and a temporary failing route (not committed): request id `d24a030f-4aa4-4e12-af13-f9d5dbd8d856` sent as `x-request-id` appears as `reqId` on both the `AllExceptionsFilter` error line and the `request errored` line (500), and as the `requestId` tag on Sentry issue `RASEED-API-2` (environment `local-test`). (b) Production: id `38e84503-dc08-453a-8826-d77cb6bc1370` sent to `https://raseedstock.com/api/auth/me` came back in the `x-request-id` header and appears as `reqId` in the Railway `api` log. There is no job queue. No production API Sentry event exists yet to pair with a production log line.
