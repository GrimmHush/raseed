# Service level objectives (SLOs)

Written in M16 (checklist 16 "SLOs", rulings M16-k and M16-q, D-139). Raseed runs one API instance in one Railway
region (`ams`) with no failover (`docs/runbooks/region-outage.md`). These targets are set for that.

## The objectives

| Objective | Target | Measured by | Status |
|---|---|---|---|
| Availability | **99.5% per calendar month** (about 3 h 36 min of downtime in a 30-day month) | the Better Stack "API ready" monitor (`https://raseedstock.com/api/health/ready`, checked every minute, down when not 200; `docs/runbooks/monitoring.md`): its availability % for the month | **[owner] to confirm** (M16-q). The number is the audit's recommendation, not an owner answer. |
| Movement save latency | `POST /movements` **p95 < 500 ms** | `scripts/perf/log-latency-report.mjs` over the month's exported `api` logs: the `POST /movements` row's p95 | From the spec (`HANDOVER.md`, "Performance targets") |
| Item card latency | item card for 10,000 movements **p95 < 2 s** | the same report: the item card route's p95 (`GET` on `items/:itemId/card`) | From the spec (`HANDOVER.md`, "Performance targets") |

**Lab baseline** (M13, `apps/api/test/perf/load.e2e-spec.ts`, concurrency 10, 200 requests; `docs/M13-CLOSEOUT.md`):
- `POST /movements`: p95 62 ms;
- the item card of a 10,000-row ledger: p95 1,633 ms.

Production has not been measured against these yet.

What does not count against availability:
- a planned release whose deploy passes `/health` (Railway keeps the old container serving until then);
- an outage of Paystack alone, since site work does not depend on it (D-145);
- a phone working offline, since the outbox queues and syncs later (checklist 07).

An API outage still counts, even when the phones queue through it.

## The error budget

- **Availability.** The budget is 0.5% of the month's minutes: about 216 minutes in 30 days, 223 in 31.
- **Latency.** The budget is spent when either p95 is over its target for the month.

## The monthly review

Who: the owner (or whoever they name). When: the first working day of each month, for the month before (the
`monthly-review` row of `docs/operations-calendar.md`). Record the outcome in the table at the end of this file, and a
line in `docs/operations-log.md`.

1. **Availability.** In Better Stack, open the "API ready" monitor and read the availability % for last month. Note
   the incidents it lists.
2. **Latency and errors per route.** Export last month's `api` logs and run the report:

   ```bash
   railway logs --json --service api > out/logs/api-YYYY-MM.ndjson   # the owner runs this; see the script's --help for the filters
   node scripts/perf/log-latency-report.mjs --min-count 20 out/logs/api-YYYY-MM.ndjson
   ```

   - `--min-count N` hides routes with fewer than N requests; it is the script's only option (`--help`).
   - The input is the API's pino JSON lines. A line wrapped by the export is unwrapped. Health checks and other log
     lines are ignored.
   - Read the `POST /movements` and item card rows (p95), and the 5xx % of every route.
   - **The window is only as long as Railway keeps logs on the plan.** Since M20 the API can also send its lines to
     Better Stack Logs (D-188; on once the owner creates the source, `docs/runbooks/monitoring.md` "Logs"), whose
     retention is the Better Stack plan's; a line there keeps every key, so an export from it reads the same, but it
     may have gaps (a dropped batch), so prefer Railway's export for the days it still holds. If the export covers less
     than the month, write down the dates it covers.
   - Run the report on the workstation, never in CI, and keep the export under the git-ignored `out/`: the lines carry
     user and company ids and the raw user-agent (`docs/privacy/data-inventory.md`).
3. **Errors.** In Sentry (`raseed-api` and `raseed-web`), count last month's new issues and the unresolved ones.
4. **Incidents.** Read the incident notes in `docs/incidents/` dated last month (`docs/runbooks/incident.md`).
5. **Business signals** (optional): the queries in `docs/runbooks/business-metrics.md` (movements per hour, sync
   rejections, failed payments, job findings).
   **Product metrics (M18, D-172; audit-22 owner question 6):** the same meeting is the monthly review with the business
   partner. Open the console's Metrics page (`/platform/metrics`, last 12 weeks) and read signups, activation, trial to
   paid, active companies and storekeepers, MRR and its movement, and the cancel reasons (definitions in
   `docs/analytics-events.md`). Write the month's totals in the Action column: a deleted company's rows go with it, so
   the log keeps the platform totals. Who the partner is and the day are the owner's to name.
6. **Cost per active company** (M19, ruling R9; checklist 24 "Infrastructure cost vs tenants"). Add last month's
   bills: the Railway usage total (Railway, the project's Usage page), plus Cloudflare R2, Sentry, Better Stack and
   Resend where any is on a paid plan. Divide by last month's **active companies** from the console's Metrics page
   (`docs/analytics-events.md`). Write the total and the result in the log's "Cost per active company" column, e.g.
   `$12.40 / 4 = $3.10`, and note the headroom to Railway's hard stop (`docs/DEPLOY-RAILWAY.md` section 11: an alert
   at $15, a hard stop at $30). A month that ends within $5 of the hard stop needs a decision: raise the limit or cut
   the spend.
7. **Decide.**
   - **Budget spent** (availability under 99.5%, or a p95 over target): the next month's work starts with
     reliability. Fix what spent it, from the incident notes and the report, before new features.
   - **Budget left:** no action.
   - Either way, note one line below.

## Review log

| Month reviewed | Date | By | Availability | `POST /movements` p95 | Item card p95 | Log window covered | Cost per active company | Budget spent? | Action |
|---|---|---|---|---|---|---|---|---|---|
| | | | | | | | | | |

Checklist 16 "Error budget reviewed monthly" is ticked after the first row is filled in.
