# 16 Observability and Reliability

## Logging [v1]
- [x] Structured JSON logs (e.g. nestjs-pino) instead of Nest's default text logger — evidence: `apps/api/src/common/logging/pino-options.ts`, `test/logging.e2e-spec.ts`; commit `69b8c3d`; D-078
- [x] Request ID generated at the edge, propagated to logs, jobs, and error responses — evidence: `reqId` on every request and error line equals the `x-request-id` header (`test/logging.e2e-spec.ts`, `69b8c3d`). There is no job queue, so nothing to propagate to there.
- [x] `companyId`, `userId`, route, status, and duration on every request log — evidence: `pino-options.ts` (`companyId` and `userId` from `req.auth`, only when authenticated), `test/logging.e2e-spec.ts`; `69b8c3d`
- [x] No passwords, tokens, personal data, or full payloads in logs (redaction config tested) — evidence: a whitelisted line shape plus a redaction backup (`pino-options.test.ts`, `test/logging.e2e-spec.ts`); Prisma error text reduced to class, code and target (`safe-error.ts`, `f92b1cd`); D-078
- [x] Log levels sensible; debug off in production — evidence: `LOG_LEVEL`, default `info`, `silent` under test (`apps/api/src/config/env.ts`); `69b8c3d`
- [ ] Logs retained and searchable (Railway logs plus a log drain such as Better Stack or Axiom) (owner: Railway's retention depends on the plan, and a log drain such as Better Stack Logs or Axiom is an owner choice; nothing is set up)

## Error tracking [v1]
- [ ] Sentry (or equivalent) on API and web, with source maps uploaded for the web build (owner: code is built and off by default (`2bfc24a`, `f92b1cd`, `ba30642`, `3fa8b9e`; D-079); live needs the EU Sentry account, the two DSNs and an org auth token. The upload path was never run against Sentry.)
- [x] Release and environment tagged on every event — evidence: `apps/api/src/instrument.ts` (release `RAILWAY_GIT_COMMIT_SHA`, environment) and `apps/web/src/observability/sentry.ts` (`VITE_RELEASE`, `VITE_SENTRY_ENVIRONMENT`); the web build refuses a token build without a release (`3fa8b9e`). Takes effect when the DSNs are set.
- [x] Personal data scrubbing enabled — evidence: `sentry-scrub.ts`, `scrubWebEvent`, real-SDK test `test/sentry.e2e-spec.ts`; D-079
- [ ] Alert rules for new error types and error spikes (owner: the two rules are written in `docs/runbooks/monitoring.md`; they are created in the Sentry dashboard)

## Metrics
- [ ] Request rate, error rate, and latency (p50/p95/p99) per endpoint
- [ ] Business metrics: movements per hour, sync backlog, failed syncs, failed payments, job queue depth and failures
- [ ] Database: connections, slow queries, storage growth

## Health and uptime [v1]
- [x] `/health/live` and `/health/ready` (ready checks DB and queue) — evidence: `apps/api/src/health/health.controller.ts`, `test/health.e2e-spec.ts`; commit `fa1580d`; D-080. There is no queue, so ready checks the database only.
- [x] Railway health checks configured so bad deploys do not receive traffic — evidence: `/health` gates each deploy (`docs/DEPLOY-RAILWAY.md` sections 3 and 4); `/health` is unchanged by M9
- [ ] External uptime monitoring on API, web, and webhook endpoint (owner: Better Stack account and monitors; the list is in `docs/runbooks/monitoring.md`)
- [ ] Synthetic check: scripted login and dashboard load every 15 minutes on a test tenant (owner: `docker/ops/synthetic.sh` is built and tested against a stub (`scripts/ops-job-test.sh`, `69644f6`); it needs the dedicated tenant and user, the cron service and the heartbeat; D-083)

## Alerting
- [ ] Alerts go to a phone (not only email) for: API down, error spike, DB near capacity, job failures, webhook failures, backup failure (owner: Better Stack and Sentry alert channels with the owner's number)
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
- [ ] Status page (e.g. Better Stack or Instatus) for customers (owner: a Better Stack or Instatus status page)
- [ ] Incident process: declare, communicate (status page + WhatsApp to affected tenants), resolve, write a short postmortem
- [x] Runbooks in `docs/runbooks/` for: DB restore, rollback, payment outage, stuck sync, replay failure — evidence: `docs/runbooks/restore.md`, `rollback.md`, `payment-outage.md`, `stuck-sync.md`, `replay-failure.md`, plus `credential-rotation.md`, `region-outage.md`, `monitoring.md`

## Verify before done
- [x] Trigger a test error in staging; screenshot it in error tracking with source-mapped stack and no personal data — evidence (2026-12-11): `RASEED-WEB-1` from production (release `6c8511f`, frame resolved to `@sentry/browser/.../helpers.js:69:14` through the uploaded source maps, Users 0) and `RASEED-API-1` from a local run with the real DSN (readable frame `HealthController.sentryTestError`, Users 0, no headers or body). Screenshots kept off git in `out/evidence/16-sentry-*.jpg` (dashboards show the owner's account).
- [x] Uptime and synthetic monitors green; screenshot — evidence (2026-12-11): Better Stack monitors Web, API ready, Paystack webhook all Up; heartbeats `synthetic` (15 min) and `backup` (6 h) Up. Screenshots in `out/evidence/16-betterstack-*.jpg`.
- [ ] Kill the DB connection in staging; confirm readiness fails and alerts fire (owner: the 503 is proven in `test/health.e2e-spec.ts`; the alert half needs Better Stack)
- [ ] Log sample showing request ID across API, job, and error report (owner: needs Sentry live; the log half is covered by `test/logging.e2e-spec.ts`)
