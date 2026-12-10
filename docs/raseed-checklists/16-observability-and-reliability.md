# 16 Observability and Reliability

## Logging [v1]
- [ ] Structured JSON logs (e.g. nestjs-pino) instead of Nest's default text logger
- [ ] Request ID generated at the edge, propagated to logs, jobs, and error responses
- [ ] `companyId`, `userId`, route, status, and duration on every request log
- [ ] No passwords, tokens, personal data, or full payloads in logs (redaction config tested)
- [ ] Log levels sensible; debug off in production
- [ ] Logs retained and searchable (Railway logs plus a log drain such as Better Stack or Axiom)

## Error tracking [v1]
- [ ] Sentry (or equivalent) on API and web, with source maps uploaded for the web build
- [ ] Release and environment tagged on every event
- [ ] Personal data scrubbing enabled
- [ ] Alert rules for new error types and error spikes

## Metrics
- [ ] Request rate, error rate, and latency (p50/p95/p99) per endpoint
- [ ] Business metrics: movements per hour, sync backlog, failed syncs, failed payments, job queue depth and failures
- [ ] Database: connections, slow queries, storage growth

## Health and uptime [v1]
- [ ] `/health/live` and `/health/ready` (ready checks DB and queue)
- [ ] Railway health checks configured so bad deploys do not receive traffic
- [ ] External uptime monitoring on API, web, and webhook endpoint
- [ ] Synthetic check: scripted login and dashboard load every 15 minutes on a test tenant

## Alerting
- [ ] Alerts go to a phone (not only email) for: API down, error spike, DB near capacity, job failures, webhook failures, backup failure
- [ ] Alert thresholds tuned to avoid noise; every alert has a short runbook entry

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
- [ ] Status page (e.g. Better Stack or Instatus) for customers
- [ ] Incident process: declare, communicate (status page + WhatsApp to affected tenants), resolve, write a short postmortem
- [ ] Runbooks in `docs/runbooks/` for: DB restore, rollback, payment outage, stuck sync, replay failure

## Verify before done
- [ ] Trigger a test error in staging; screenshot it in error tracking with source-mapped stack and no personal data
- [ ] Uptime and synthetic monitors green; screenshot
- [ ] Kill the DB connection in staging; confirm readiness fails and alerts fire
- [ ] Log sample showing request ID across API, job, and error report
