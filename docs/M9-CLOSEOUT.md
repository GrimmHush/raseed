# M9 close-out: ship blockers

I wrote this at the end of the M9 session so that the next session can start from it rather than from the
ledger. It covers branch `m9-ship-blockers`, which starts from `master` at `28f65d3`. The commits run from
the plan (`4e7b51b`) through the final fix wave (`3a8234c`), the close-out (`4204f42`) and ruling R8 (`c1677a5`), plus this documentation commit.
`git log --oneline master..m9-ship-blockers` lists them.

**Status:**
- All 7 tasks are implemented, and each passed its task review. Tasks 3, 4 and 5 needed fix rounds:
  one, one and two.
- The final review of the whole branch returned "with fixes", with 2 Important and 0 Critical. Its fix
  wave (`037409a`..`3a8234c`) passed a scoped re-review. The minors left over are under Known gaps.
- **Suites, run locally on `4204f42` (after the fix wave):**
  - API e2e, full and in band: 1175/1175 (64 suites).
  - API unit: 611; shared: 280; web: 1100.
  - Browser: 24/24. That is the 21 feature specs plus the CSP self-check spec, all under the enforced CSP.
  - Lint, typecheck, RTL lint, the e2e guard and the production build pass.
  - `scripts/staging-smoke.sh` passes on the built api and web images.
  - The ops job test and both backup/restore drills pass.
- **After that,** `c1677a5` (ruling R8) passed the API unit tests for its area (106), the sentry and boot-guard e2e (25), lint and typecheck.
- **The branch is not merged or pushed.** That waits on the owner.

M9 closes the Priority 1 gaps in `docs/raseed-checklists/00-AUDIT.md`: gaps 2–6. Gap 5 is N/A, because
local staging was retired on 2026-12-10. It also carries the evidence for checklists 10, 16 and 17.
`HANDOVER.md` is still the binding spec. The plan is
`docs/superpowers/plans/2026-12-10-m9-ship-blockers.md`.

## What M9 built

| # | Feature | Commits | Decision |
|---|---|---|---|
| 1 | JSON request logs (nestjs-pino 4.6.1). Headers, bodies and query strings are never logged. The request id is shared with the response and the audit log. `companyId` and `userId` are logged when signed in. `/health*` is not logged. | `69b8c3d` | D-078 |
| 2 | `GET /health/live` (no DB) and `GET /health/ready`, which returns 503 `{status:'unavailable',db:'down'}` within 2 s. `GET /health` is unchanged. | `fa1580d` | D-080 |
| 3 | API error reporting through `@sentry/node` 11.26.0, from the exception filter, 5xx only. It is **off unless `SENTRY_DSN` is set**. The DSN must be in the EU region (`*.ingest.de.sentry.io`), or boot refuses it. PII is scrubbed. Prisma errors are reduced to class, code and field names in both the logs and Sentry. | `2bfc24a`, `f92b1cd`, `e83787c` | D-079 |
| 4 | Web error reporting through `@sentry/react`, built in only when `VITE_SENTRY_DSN` is set at build time. A build without it contains no Sentry code; a build check enforces that. With a DSN the chunk is about 33 KB gzip. Source maps are hidden and deleted after upload. | `ba30642`, `3fa8b9e`, `61d3431` | D-079 |
| 5 | An enforced Content-Security-Policy on the web origin. The inline locale script moved to `/locale-boot.js`, which is precached. Every browser spec fails on a CSP violation, and a self-check proves the detector is live. | `5b0de0a`, `85bdb75`, `95b8391` | D-081 |
| 6 | Ops image `docker/ops/`: a nightly encrypted offsite backup (`raseed_backup` role, `age`, `rclone`), a synthetic login check every 15 minutes, and `scripts/extract-tenant.sh`. `restore.sh` provisions `raseed_backup` and re-grants it after a restore. | `69644f6`, `037409a` | D-082, D-083 |
| 7 | Runbooks in `docs/runbooks/`: restore, rollback, payment outage, stuck sync, replay failure, credential rotation, region outage and monitoring. Also decisions D-078 to D-084 and the evidence in checklists 10, 16 and 17. | `a4b563d`, `d9eee30`, `3a8234c` | D-084 |

**Data changes:** none. No migrations. The new `raseed_backup` role is created by hand on production,
by the owner, following `docs/runbooks/monitoring.md`.

**Deploy safety:** no new required variables. The Railway healthcheck (`/health`) and the `db:release`
pre-deploy are unchanged. CI also builds the ops image, and nothing is pushed.

## Rulings I made

Quoted verbatim from the SDD ledger. Each ends with its cost if wrong.

- **R1:** T4 "no Sentry code in a no-DSN build" is satisfied by gating the dynamic import on a build-time constant (`if (import.meta.env.VITE_SENTRY_DSN)`) so Vite/Rollup tree-shakes the import away when the DSN is empty; the grep check asserts no `sentry.io`/`@sentry` in dist for that build — why: a dynamic import alone still emits a chunk — cost if wrong: an unused ~80 KB chunk precached by the SW.
- **R2:** subagent commit trailers name their own model (e.g. Sonnet 5.5) — accurate attribution; not amended — cost if wrong: cosmetic trailer edit
- **R3:** the Prisma-message fix also covers the filter's pino `err` log line (Task 1 code) — the never-log constraint is global, and one reduce function should serve both — cost if wrong: less detail in logs for Prisma 500s (class + code + meta.target kept)
- **R4:** the web app has no React error boundary; Task 4 does not add one (that would be new UI + copy). Errors are captured by Sentry's default GlobalHandlers integration (uncaught errors and unhandled rejections, which include React 18 render errors rethrown to window); the brief's 'boundary calls reportError' test becomes 'init keeps globalHandlers on'. — why: YAGNI on new UI in a ship-blocker milestone — cost if wrong: a render crash still blanks the page (pre-existing), but it is reported
- **R5:** fix round also sets workbox sourcemap off for token builds (sw.js sourceMappingURL would fail check-no-sourcemaps on the first real token build — Review Focus 5) and refuses a token build without VITE_RELEASE — cheap and on the spec's Review Focus — cost if wrong: one extra config line
- **R6:** fix round also pins locale-boot.js in the built precache (sw.js) and moves instrumented.add after the report check — both small and on Review Focus 3 — cost if wrong: one extra assertion
- **R7:** the fix wave includes the reviewer's beforeSend Prisma reduction (item 8) — it closes the unhandled-rejection path the filter can't see — cost if wrong: a few lines
- **R8:** with a DSN set, @sentry/node 11.26's default onUnhandledRejectionIntegration (mode 'warn') adds a process listener, which stops Node's default crash on an unhandled rejection, and it console.errors the raw reason.stack (bypassing toSafeError). Set mode 'strict' so the process still exits and Railway restarts it, as it does with no DSN, and pass the reason through toSafeError before it is captured or printed if the SDK allows; record this in D-079 — why: behaviour with a DSN must match behaviour without one; never-log constraint — cost if wrong: a process that keeps running in a bad state instead of restarting. (The SDK has no hook for a safe print, so strict mode prints the full reason. That is the same as Node's own crash output without a DSN.)

The design calls that are not rulings are recorded as D-078 to D-084. The ones that need your
confirmation:
- Sentry in the EU region as a subprocessor (D-079);
- a dedicated synthetic test tenant, whose login writes audit rows every 15 minutes (D-083);
- `raseed_backup` with BYPASSRLS, read-only by grant (D-082);
- RPO 24 h and RTO 4 h as proposed defaults (D-084).

## Owed to you

None of these block the merge. Items 1–7 are needed before the new monitoring and backups actually run.

**Status 2026-12-11 (end of day):** items 1–9 are done, except item 2's phone alerts (Better Stack's free
plan sends email only) and its optional status page. Sentry, Better Stack, the R2 bucket and the age key
exist; the backup role, both cron services and the synthetic tenant are live; the first real offsite
restore drill passed; the checklist 16 screenshots are taken. Item 10 stays open. Item 5 changed: Railway volume backups need
a Pro workspace, so the offsite backup runs every 6 hours instead, and the owner set RPO 6 h and RTO 4 h
(D-084). Current state: `docs/AGENT-HANDOVER.md` §1.

1. **Sentry account, EU region.** Create two projects, `raseed-api` and `raseed-web`, plus an org auth
   token for source-map upload. Then set:
   - on `api`: `SENTRY_DSN`;
   - on `web` (build variables): `VITE_SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT`.
2. **Better Stack account (free tier).** Set up the monitors, the two heartbeats, your phone for alerts,
   and optionally a status page. `docs/runbooks/monitoring.md` lists each one.
3. **An S3-compatible bucket** at a provider other than Railway (Cloudflare R2 suggested). It needs a
   bucket-scoped key and lifecycle rules: `daily/` 35 days, `monthly/` 400 days, `.incoming/` 1 day (`docs/runbooks/monitoring.md`).
4. **An `age` key pair**, made offline with `age-keygen -o age-key.txt` (`docs/runbooks/credential-rotation.md`). The public key goes to Railway.
   The private key goes into your password manager and stays offline: losing it makes every offsite
   backup unreadable.
5. **Confirm Railway volume backups are enabled** on Postgres: daily, kept at least 7 days.
6. **RPO, RTO and backup retention** (D-084).
7. **Your go to:**
   - create `raseed_backup` on production;
   - add the `backup` and `synthetic` cron services and their variables;
   - create the synthetic test tenant and user;
   - run one restore drill from a real offsite backup into a scratch database.
8. **The "Verify before done" evidence in checklist 16:** screenshots of a test error in Sentry and of
   green monitors. This needs items 1, 2 and 7.
9. **A live check after the first release that carries the CSP:**
   - sign in, in English and in Arabic;
   - export a PDF and an Excel file;
   - run a test-mode Paystack checkout;
   - check that the browser console is clean.
   To roll back, redeploy the previous deployment. Installed PWAs keep the cached shell until users press
   Reload on the update banner (`docs/runbooks/rollback.md`).
10. Still open from M8 and the handover: Paystack verification, Egypt/Turkey payments, the trademark
    check, T9-e, the partner's sales summary, and which viewer showed the broken manual glyphs.

## Known gaps

**Accepted minors from the task reviews and the final review**, each triaged "defer" by the final reviewer:

- **Tests:**
  - The Sentry e2e leaves process-global hooks after `close()`.
  - The ops test does not cover a failed upload. It shares the trap path with the bad-URL case.
  - The CSP fixture does not assert `afterAll` violations.
  - The ops stub restates `loginSchema` rather than importing it.
  - The API unit run prints a Jest "worker failed to exit gracefully" warning, not investigated.
- **Privacy, low exposure:**
  - `toSafeError` does not walk `cause` chains. Nothing in the code wraps errors with `cause` today.
  - `server_name` is the container hostname.
  - `logentry.params` is not scrubbed.
  - Non-Error rejection values are pattern-scrubbed only.
  - `password_reset_tokens` is exported by `extract-tenant.sh`. Strip it before sharing.
  - The pino `redact` paths are dead backup code: the serializers already drop headers and bodies.
  - In a linked-error chain, `scrubEvent` can stamp the outer error's Prisma `code` on an inner value. This mislabels; it does not leak.
- **Ops:**
  - `pg_dump` sees the backup password in its argv inside the container.
  - The ops image is 624 MB (alpine plus `postgresql16-client` would be smaller).
  - The `extract-tenant.sh` host guard fails open on an unparsable URL, and it keys on host alone. Railway's TCP-proxy hosts are shared, so host plus port is the better key. The session is read-only.
  - The rotation block in `docs/runbooks/monitoring.md` does not repeat how to rebuild `BACKUP_DATABASE_URL` or the `unset` of the password variables.
  - The provision script does not assert the attributes of an existing `raseed_backup`.
  - The drill no longer compares grant options (`is_grantable`); the ops test still compares exactly.
- **Config:**
  - A timed-out readiness query is not cancelled. A role-level `statement_timeout` is audit gap 21.
  - `check-no-sourcemaps.mjs` reads the DSN from the process env only, not `.env.production`.
  - `SENTRY_URL` is not a Docker ARG. The EU default applies.
  - The Sentry token is a build ARG and stays in build-stage layers (D-079).
- **Not built:**
  - **Single-tenant restore.** Extraction is built; the merge back is not. See `docs/runbooks/restore.md`.
  - **Log retention and a log drain.** Railway keeps logs per its plan. A drain is your choice.
  - **Metrics, SLO reviews and a status page.** These are checklist 16 items outside `[v1]`, left for GA.

## What comes next

These are the checklists after the ship blockers, in audit order: the Priority 2 gaps (7–18) before
public signups, then the files from 01 onward. Merge this branch first, and make a release once the
owner's accounts exist, so the cron services can be added in the same window.
