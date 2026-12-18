# M20: API log shipping to Better Stack, and the M19 carries — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The API sends a copy of every log line it already writes to stdout to Better Stack Logs over HTTPS, so logs are retained and searchable (checklist 16, line 16); and the small items the M19 close-out deferred are closed.

**Architecture:** A small in-process batching sink (`LogShipper`) sits beside stdout in a `pino.multistream`. It parses each JSON line, adds Better Stack's `dt` field, batches, and POSTs a JSON array with a bearer token. It never blocks a request, never throws into pino, bounds its memory, drops (and counts) what it cannot send, and is flushed during graceful shutdown. Stdout is unchanged: Railway's own log view stays the source of truth. Off unless both env vars are set. When on, stdout is `pino.destination(1)` (pino's own sync stdout destination, as today), never `process.stdout`.

**Tech Stack:** NestJS 10, nestjs-pino 4.6 / pino 9.14, Node `fetch` + `AbortController`, zod env schema, **jest** in `apps/api` (`pnpm --filter @raseed/api exec jest --config jest.config.js <paths>`), vitest in `apps/web`, React 18 (web carries).

**Spec:** `docs/M19-CLOSEOUT.md` ("Owed to you" §1 "Moved to M20 as a code task: the log drain", §3 "Log drain", "Deferred (not blocking)"); `docs/raseed-checklists/16*.md` line 16; Better Stack's HTTP ingest page (read 2026-12-18, facts below).

## Global Constraints

- **Owner rule (CLAUDE.md):** tests run in CI, not locally. Locally run only focused unit tests that need no database, root `pnpm lint` and `pnpm typecheck`. Never run API e2e, browser e2e or anything with a DB locally.
- **Never** `prisma migrate dev`, never reset a database you did not create, never point a command at a non-local database URL. M20 adds **no migration**.
- No new npm dependency (no `@logtail/*`): the sink is ~150 lines of our code, and every dependency is a supply-chain review (D-158 lineage).
- A new env key needs a row in `docs/INFRASTRUCTURE.md` (pinned by `apps/api/src/config/env-doc.test.ts`, D-183).
- Editing `docs/INFRASTRUCTURE.md` or `docs/operations-calendar.md` is a code change for CI (`scripts/ci/changes.mjs` `TEST_READ_DOCS`).
- Decisions start at **D-188**. Cite symbols and paths, not SHAs.
- Every commit green; `git add <paths> && git commit`; check `git show --stat HEAD`.
- Push budget: **4 CI runs**; stop and ask the owner before a 5th. Merge and release only on the owner's word.
- Better Stack facts (their HTTP ingest and JSON-format pages, read 2026-12-18): `POST https://$INGESTING_HOST`, path `/` (the docs do not say where the host is shown; the owner copies it from the source in the Better Stack UI); their examples carry the text in `message`, never `msg`; a source's data region (europe, us, singapore) is chosen at creation and cannot change; header `Authorization: Bearer $SOURCE_TOKEN`; `Content-Type: application/json` accepts one object or an array; timestamp field `dt`, Unix ms or RFC 3339; 10 MiB per request; no request-rate limit; 202 = accepted; 402 quota, 403 bad token, 406 bad JSON, 413 too large.

## Review Focus

1. **Better Stack down, slow or refusing (402/403/5xx/timeout) for hours:** memory stays bounded, requests are unaffected, stdout keeps every line, and stderr gets at most one warning a minute with counts and the status (never the token or a body). → T1 tests "bounded queue drops oldest", "a failed batch is dropped and warned once per window", "a hung request is aborted at timeoutMs".
2. **A burst (an import, a sync storm) of thousands of lines in a second:** batches respect the byte and line caps, one request in flight at a time. → T1 "splits a burst into capped batches, one in flight".
3. **SIGTERM on deploy:** what is queued is sent within a short deadline that fits inside `SHUTDOWN_TIMEOUT_MS` (25 s); a dead endpoint cannot hold up the exit. → T1 "close() sends the queue and gives up at its deadline", plus the `gracefulShutdown` wiring test.
4. **The shipper must not log about itself through pino** (recursion: a warning line would be shipped, fail, warn again). → T1 "warnings go to the warn sink, never to write()".
5. **Misconfiguration:** only one of the two vars set, an `http://` URL, or a URL with credentials, a query or a hash: boot fails with a clear message (both-or-neither, https only; a path is allowed). → T1 env schema tests.

---

### Task 1: The log shipper (API), its env vars, its wiring, and its docs

**Files:**
- Create: `apps/api/src/common/logging/log-shipper.ts`, `apps/api/src/common/logging/log-shipper.test.ts`
- Modify: `apps/api/src/config/env.ts` (two keys + both-or-neither refine), its env test (find with `grep -rln "SENTRY_DSN" apps/api/src/config`), `apps/api/src/common/logging/pino-options.ts` (`buildPinoHttpOptions`), `pino-options.test.ts`, `apps/api/src/app.module.ts` (`LoggerModule.forRootAsync` factory), `apps/api/src/main.ts` (shutdown flush)
- Docs: `docs/INFRASTRUCTURE.md` (env rows + the provider row for Better Stack adds Logs + retention line), `docs/DEPLOY-RAILWAY.md` (owner step: create the source, set the two vars on `api`), `docs/runbooks/monitoring.md` (a "Logs" section: where to search, what the shipper's stderr warning means), `docs/runbooks/credential-rotation.md` (the source token), `docs/privacy/subprocessors.md`, `data-inventory.md`, `transfer-impact-assessments.md`, `dpia-screening.md`, and check `docs/legal/drafts/privacy.en.md`, `dpa.en.md`, `docs/legal/counsel-brief.md` for what they say Better Stack receives (Better Stack now also receives every API log line: the request line — path without query, route, status, duration, user agent, companyId, userId, request id — AND every Nest Logger line; before writing the claim, grep the `Logger`/`logger.` call sites in `apps/api/src` for emails, phone numbers, IPs or names in messages and list what you found in the report; fix a leak by removing the value from the line, not by filtering in the shipper), the checklist 16 "every outbound call has a timeout" list (line ~73) gains the shipper, `docs/raseed-checklists/16*.md` line 16 (M20 evidence; stays `[ ]` until the token is set and one line is seen in Better Stack — owner), `docs/DECISIONS.md` D-188.

**Interfaces:**
- Produces (`log-shipper.ts`):
  - `export interface LogShipperOptions { url: string; token: string; fetch?: typeof fetch; warn?: (line: string) => void; maxBatchLines?: number /* 500 */; maxBatchBytes?: number /* 1_000_000 */; maxQueueBytes?: number /* 8_000_000 */; flushIntervalMs?: number /* 1_000 */; timeoutMs?: number /* 5_000 */; warnEveryMs?: number /* 60_000 */; now?: () => number }`
  - Timeouts and deadlines use `AbortController` plus an `unref`'d `setTimeout` (NOT `AbortSignal.timeout`, which jest fake timers do not advance).
  - Each shipped item keeps every original key, adds `dt` (from pino's numeric `time`) and adds `message` (copied from `msg`) when `message` is absent, so Better Stack shows the text.
  - `export class LogShipper { write(line: string): void; flush(): Promise<void>; close(deadlineMs: number): Promise<void>; stats(): { sent: number; dropped: number; failedBatches: number } }` — `write` satisfies pino's `DestinationStream`.
  - `export function logShipperFromEnv(env: Pick<Env, 'BETTERSTACK_LOGS_URL' | 'BETTERSTACK_LOGS_TOKEN'>): LogShipper | null` — memoised per process (one instance shared by the logger factory and `main.ts`); `null` when unset.
  - `buildPinoHttpOptions(env, stream?, shipper?: LogShipper | null)`: with a shipper, `pinoHttp.stream` becomes `pino.multistream([{ level: 'trace', stream: stream ?? pino.destination(1) }, { level: 'trace', stream: shipper }])` (the logger's own `level` still governs); without one, exactly today's behaviour.
- Env (`env.ts`): `BETTERSTACK_LOGS_URL` (optional; `''` → unset like `SENTRY_DSN`; must parse as a URL with protocol `https:`, no username/password, no query or hash; a path is allowed — the docs do not rule one out) and `BETTERSTACK_LOGS_TOKEN` (optional; `''` → unset; non-empty, no whitespace). Refine: both or neither, message names both keys.

Behaviour the tests pin (jest, fake `fetch`, fake timers; no network, no DB):

- [ ] **Step 1: Write the failing tests in `log-shipper.test.ts`:**
  - "posts a JSON array with the bearer token and dt from time": two `write()` lines `{"level":"info","time":1766000000123,"msg":"a"}` → after `flush()`, one call to `url`, method POST, headers `Authorization: Bearer tok`, `Content-Type: application/json`; body parses to an array of 2 whose items keep every original key and add `dt: 1766000000123` and `message: "a"`; a line that already has `message` keeps its own.
  - "a line that is not JSON is dropped and counted, not sent": `write('oops\n')` → no fetch on flush; `stats().dropped === 1`.
  - "splits a burst into capped batches, one in flight": `maxBatchLines: 3`, 7 lines, a fetch that resolves only when released → exactly one call pending at a time; total calls 3 with 3, 3, 1 items. Also a byte cap case: `maxBatchBytes` smaller than two lines → one item per batch.
  - "bounded queue drops oldest": `maxQueueBytes` fits ~3 lines, fetch never resolves (first batch in flight), write 10 more → `stats().dropped` > 0 and the next batch sent after release holds the newest lines, not the oldest.
  - "a failed batch is dropped and warned once per window": fetch answers 403, then 500, then throws → batches are not retried; `failedBatches === 3`; `warn` called once in the 60 s window, its text names the status counts and dropped count, and contains neither the token nor any line's `msg`; advancing 60 s and failing again → a second warn.
  - "a hung request is aborted at timeoutMs": fetch that honours its `signal` and never resolves otherwise → after 5 000 ms the batch counts as failed.
  - "close() sends the queue and gives up at its deadline": with a working fetch, `close(2000)` resolves after sending everything queued; with a hung fetch, `close(2000)` resolves by 2 000 ms (fake timers) and later `write()` calls are ignored.
  - "warnings go to the warn sink, never to write()": spy on `write` while forcing a failure → `write` not re-entered.
  - "the timer never keeps the process alive": the interval handle is `unref`'d (assert via a spy on the returned timer's `unref`, or `hasRef() === false`).
  - `logShipperFromEnv`: unset → `null`; set → same instance on two calls.
- [ ] **Step 2: Env tests** (in the existing env test file): only URL set → parse fails naming both keys; only token → fails; `http://…` → fails; `https://u:p@logs.example.test` → fails; `https://logs.example.test/?x=1` → fails; `https://logs.example.test` + token → passes; both `''` → passes (off).
- [ ] **Step 3: `pino-options.test.ts`:** with a shipper, one info log line reaches both the given stream and the shipper's `write`, with the string `level` label (the existing formatter); without a shipper, today's assertions unchanged.
- [ ] **Step 3b: `app-shutdown.test.ts` (find the existing test file with `grep -rln gracefulShutdown apps/api/src`):** move the flush composition into an exported `flushOnShutdown(deps: { flushErrors: () => Promise<unknown>; flushLogs?: () => Promise<unknown> }): Promise<void>` in `app-shutdown.ts` (`Promise.allSettled`, never rejects). Tests: "flushOnShutdown waits for both flushes" and "a rejecting log flush does not stop the Sentry flush".
- [ ] **Step 4: Run `pnpm --filter @raseed/api exec jest --config jest.config.js src/common/logging src/config src/app-shutdown` (check the paths reach jest — the scoped count must be a few files, not the whole suite) → the new tests FAIL for the right reason (module/exports missing).**
- [ ] **Step 5: Implement** `log-shipper.ts`, the env keys, the `buildPinoHttpOptions` third parameter, the `app.module.ts` factory (`buildPinoHttpOptions(getEnv(), undefined, logShipperFromEnv(getEnv()))`), and in `main.ts` pass `flushErrors: () => flushOnShutdown({ flushErrors: closeSentry, flushLogs: shipper ? () => shipper.close(2_000) : undefined })` (the 2 s deadline runs beside Sentry's 2 s, inside `SHUTDOWN_TIMEOUT_MS`; update the budget comment in `app-shutdown.ts` by one clause).
  Implementer checks: (i) `tsconfig.scripts.json` includes `src/common/logging/request-id.middleware.ts` — if anything it reaches imports `pino-options.ts`, `env.ts` or the new file, the image build needs it listed (the M17 images-job failure); run `pnpm --filter @raseed/api exec tsc -p tsconfig.scripts.json --noEmit` or the image's build command to prove it. (ii) Add both keys, commented out, to `.env.example`; grep `.github/workflows`, `docker/`, `scripts/` for other env-key lists and add them where a list must be complete. Warnings write with `process.stderr.write` (default `warn`), one line of JSON with `level: "warn"`, `msg: "log shipping failing"`, counts — so Railway shows it and the shipper never sees it.
- [ ] **Step 6: Run the same scoped jest → PASS; then a mutation check:** remove the drop-oldest line → "bounded queue drops oldest" fails; remove the `signal` → the timeout test fails; restore. Record both in the task report.
- [ ] **Step 7: Docs** as listed under Files. D-188 records: own sink not `@logtail/pino`; drop-not-retry (stdout is the record; retries grow memory during an outage); one in flight; caps; stderr warnings; only the `api` service ships (the `backup` and `synthetic` cron services stay on Railway's log view — their lines are few and their failures already page through heartbeats); retention is the owner's Better Stack plan setting (fill the number in `INFRASTRUCTURE.md` when the source exists; mark `[owner]`).
- [ ] **Step 8: Root `pnpm lint` and `pnpm typecheck` → exit 0; `iconv -f UTF-8 -t UTF-8` over every touched doc.**
- [ ] **Step 9: Commit** `feat(api): ship log lines to Better Stack Logs when configured (D-188)`.

### Task 2: Web carries — trial days from the date, one Arabic-landing path check

**Files:** `apps/web/src/components/VerificationBanner.tsx` (+ its test), `apps/web/src/i18n/index.ts`, `apps/web/src/routes/landing/Landing.tsx`, `apps/web/src/seo/head.ts` (+ tests), the landing language toggle (find with `grep -rn "landingPath(" apps/web/src`), the landing pricing footnote (M19 T3: hard-coded text reading `plans[0]` only — find with `grep -rn "plans\[0\]" apps/web/src/routes/landing`).

- [ ] **(a) M19 final review M4:** after `billing:override --trial-days 30`, `VerificationBanner` still says "7-day trial". Derive the day count from the trial end the banner already has (implementer check: what the `/me` or company payload gives it — if `trialEndsAt` is not on the payload, say so in the report and use `TRIAL_DAYS` only as the fallback). Test: banner with a trial end 30 days after its start shows 30, and with none shows `TRIAL_DAYS`. Keep the plural `count` wired to the same number (D-184's six Arabic forms). Same treatment for `VerifyEmail.tsx`'s `verifyEmail.done` only if the restored-trial length is available there; otherwise leave it (verification restores exactly `TRIAL_DAYS`, D-090) and say why.
- [ ] **(b) M19 final review M3 / T2 deferred:** one `export function isArabicLandingPath(pathname: string): boolean` in `apps/web/src/seo/site.ts`, true for `/ar`, `/AR`, `/ar/` (case-insensitive, one optional trailing slash), false for `/ar/x`, `/arx`, `/`. Use it in `i18n/index.ts`, `Landing.tsx` (canonical stays `/ar`) and wherever else `pathname === '/ar'` appears (grep). Test the table above. Do not change Caddy or the indexable list (D-177: `/ar/` stays noindexed; the canonical points to `/ar`).
- [ ] **(c) T2 deferred:** the language toggle keeps `location.hash`. Test: toggling at `/#pricing` lands on `/ar#pricing`.
- [ ] **(d) T3 ruling 6 minor:** the pricing footnote reads every plan, not `plans[0]` — implementer reads the M19 T3 ruling 6 text in `docs/M19-CLOSEOUT.md` and fixes exactly what it names; if the hard-coded text needs a new string, add en + ar keys and list the ar key for the native read.
- [ ] Scoped web vitest for the touched files RED then GREEN; root `pnpm lint`, `pnpm typecheck`; commit per sub-item or one commit `fix(web): M19 carries (trial days, /ar path check, toggle hash, footnote)`.

### Task 3: API carry — overrides and MRR (M19 final review M6)

**Files:** `apps/api/src/jobs/metrics-rollup.ts`, `apps/api/src/platform/platform-metrics.ts`, their tests; `docs/DECISIONS.md` (amend D-180 or D-172 with a dated update note).

- [ ] Implementer check first: how `billing:override` marks a subscription or period (read `docs/runbooks/subscription-override.md` and the override CLI; the platform audit action `SUBSCRIPTION_OVERRIDDEN`). **Ruling M20-a:** if the subscription row carries a durable marker for "current period granted by override" with no payment behind it, exclude such companies from MRR in the rollup and the platform metrics (test: two companies, one paid, one overridden → MRR counts only the paid). If no such marker exists without a migration, do not add one: add the sentence to D-180 ("an override period shows in MRR at list price; MRR is an estimate, not revenue") and stop. Report which branch was taken.
- [ ] These are DB-backed tests if they touch Prisma: write them, do not run them locally (CI). A pure function split (for example `mrrFor(subscriptions)`) can be unit-tested locally; prefer it.
- [ ] Root `pnpm lint`, `pnpm typecheck`; commit.

### Task 4: CI and guard carries

**Files:** `scripts/ci/changes.mjs`, `scripts/ci/ci-scripts.test.mjs`, `scripts/ops/ops-calendar.mjs` / `.test.mjs`, the offline lint guard (D-182; find with `grep -rn "offline/db" eslint.config.* apps/web/eslint.config.* 2>/dev/null`), `scripts/ci/web-image-smoke.sh` (T1 M-4 numbering), the M-2 placement test (find from M19 T1: `grep -rn "before first handle" apps scripts`).

- [ ] **(a) T6 deferred:** a docs-only rename of a runbook the calendar names skips `check` and breaks master later. Fix: `changes.mjs` treats every `docs/runbooks/**` path named in `docs/operations-calendar.md` as code — computed by reading the calendar, not a second hand-kept list. Test in `ci-scripts.test.mjs`: a change list of only `docs/runbooks/<a calendar-named runbook>.md` → not docs-only; `docs/runbooks/<a runbook the calendar does not name>.md` → docs-only (pick both from the live files; if every runbook is named, use a made-up path for the second).
- [ ] **(b) T7 deferred:** the offline-store lint pattern also catches `db.ts` / `db/index` spellings of the import (RED: a fixture import that slips past today's pattern; GREEN after).
- [ ] **(c) T1 M-2 and M-4:** the noindex placement test checks site level, not only "before first handle"; renumber the smoke section 4b. Only if each is a small, clearly-scoped change; otherwise record as deferred with the reason.
- [ ] `node --test scripts/ci/ci-scripts.test.mjs`, `pnpm ops:test` (no Docker needed for the calendar test — implementer confirms), root lint + typecheck; commit.

### Task 5: Close-out

- [ ] `docs/M20-CLOSEOUT.md` (owner question, recommended answer: create the source in the **europe** region, matching the EU-only Sentry rule; the region cannot change later): what shipped, every ruling verbatim with its cost if wrong, D-188 onward, pushes and CI runs, gates, deferred, "Owed to you" (owner: create the Better Stack Logs source, set `BETTERSTACK_LOGS_URL` + `BETTERSTACK_LOGS_TOKEN` on Railway `api` **after** the M14–M20 release or with it, confirm one line arrives, fill the retention number, then 16:16 is ticked with the date; the native Arabic reads if T2 added keys).
- [ ] `docs/AGENT-HANDOVER.md` §1 update note (also fix "approved for merge" → "merged" for M19); `docs/API-CHANGELOG.md` only if an API surface changed (none expected); release notes: operator step for the two vars (optional; the API boots without them).
- [ ] Commit `docs(m20): close-out`.

## What later work needs from this

- The release that carries M14–M20 gains one optional operator step (the two vars). Shipping is off until set, so the release is not blocked on it.
