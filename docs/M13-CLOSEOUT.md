# M13 close-out: backend performance, devices and PWA, i18n and RTL, offline (checklists 04, 05, 06, 07)

This record covers branch `m13-checklists-04-07`, off master `31ee2ab` (M12 merged and released). The commits run from
the plan (`e9744a0`) through the Task 9 fix (`59c6f3e`), the docs commit that adds this file (`2694ae9`), the final fix
wave (`3821d56` to `8d4147e`) and the commit that completes this record. `git log --oneline
31ee2ab..m13-checklists-04-07` lists them. The plan is `docs/superpowers/plans/2026-12-13-m13-checklists-04-07.md`; the
decisions are D-101 to D-105. The audits it started from are `.superpowers/sdd/2026-12-13-m13-checklists-04-07/audit-0{4,5,6,7}.md`.

**Status:**
- Tasks 1 to 10 are implemented and committed on the branch. Task 1, 4, 5, 6 and 8 each needed one fix round after their
  review; Tasks 2, 3, 7, 9 and 10 were approved as built (Task 9: "complete (commits d7d08af..59c6f3e, review clean)", with
  the minors listed under "Known gaps: deferred minors"). Task 11 is this documentation.
- **The final whole-branch review answered "with fixes"** (I1 to I6, M1 to M10); the fix wave is listed under "Final review
  and fix wave". Nothing is merged and nothing was released. No Railway command was run and no production URL was touched.
- The only schema change is one migration, `20261213100000_m13_indexes` (three `movements` indexes). No error code was
  added, Dexie stays at `version(1)`, and there is no new dependency (the browser-floor lint guard, `eslint-browser-floor.cjs`,
  uses ESLint's own rules).

## What M13 built

| Task | What | Commits |
|---|---|---|
| 0 | Housekeeping: handover says M12 is released and M13 in progress; Ruling R34 recorded; the plan | `e9744a0` |
| 1 | A transaction-local `statement_timeout` equal to each tenant transaction's own timeout; role backstops in the provisioning SQL, both CI role steps and `DEPLOY-RAILWAY.md`; `Cache-Control: no-store` and no ETag on API responses; `planVsActual` in one query (D-101) | `e9744a0..5c8f001` (`8143635`, fix `5c8f001`) |
| 2 | `buildLargeTenant` (2,000 items, 10 projects, 50,000 movements), a concurrent load run with p95, 36 EXPLAIN plans under `raseed_app`, and a dashboard query count that is the same for 10 projects and 1 (opt-in `pnpm --filter @raseed/api test:perf`) | `5c8f001..1369e60` (`1369e60`) |
| 3 | Three `movements` indexes in a plain migration: two foreign keys and one partial ISSUE index (D-105) | `1369e60..6532a18` (`6532a18`) |
| 4 | Browser floor (`browserslist`, `build.target`), manifest shortcuts, `cleanupOutdatedCaches`, `dvh` and safe-area, the apple meta tags, the landing devices line, `?tab=incoming` on Transfers (D-102) | `6532a18..e2073d6` (`b00382e`, fix `e2073d6`) |
| 5 | Honest offline status: a connectivity ping (`/api/health/live`), two pings before offline mode, a re-ping backoff, Try again, a refresh on return to the app, "last refreshed", the 24-hour unsynced warning, the quota warning, the offline sign-in message | `e2073d6..7f7fa2d` (`16484c2`, `ab5b9ee`, fix `7f7fa2d`) |
| 6 | The advisory client level: `X-Raseed-Min-Client`, `CLIENT_LEVEL`, `MIN_CLIENT_LEVEL`, `updateStore.requireUpdate()` (D-103) | `ab5b9ee..872a9c0` (`b1ba505`, fix `872a9c0`) |
| 7 | Three browser tests: two offline devices issue the last stock, a replaced session, a reload with a pending outbox | `7f7fa2d..4747c76` (`4747c76`) |
| 8 | The install banner after the first successful write, and the iOS guide (D-104) | `4747c76..581659f` (`0d8ccd5`, fix `581659f`) |
| 10 | An Arabic and English sample of every report (PDF and Excel), and a test that pins RTL | `581659f..d7d08af` (`d7d08af`) |
| 9 | i18n correctness: plurals with `count`, label and value as one key, `dir="auto"` on free-text inputs, mirrored icons, end-aligned platform money, the `react/jsx-no-literals` guard, a generic Arabic plural test | `d7d08af..59c6f3e` (`c5566d0`, `59c6f3e`) |
| 11 | Checklists 04 to 07 and the audit ticked, D-101 to D-105, this file, the handover | the docs commit |

Task 10 ran before Task 9 (Ruling O-1).

### Performance evidence (Task 2 and 3, local stack only)

One Windows machine (AMD Ryzen 7 260, 16 threads, 15 GiB), Node 24.17.0, PostgreSQL 16.16 in Docker. The client and the
server share one Node process, and other agents were using the machine, so the numbers are indications. The fixture is
one tenant with 51,206 movements. Files are in `out/perf/m13/` (git-ignored), so the numbers are copied here.

| Endpoint (concurrency 10, 200 requests) | p50 | p95 | max | Budget |
|---|---|---|---|---|
| `POST /movements` (receipts and issues) | 52 | 62 | 98 | p95 under 500 |
| `POST /sync/commands` (batch of 5) | 204 | 226 | 231 | recorded only |
| `GET` item card of the 10,000-row hot ledger | 1,560 | 1,633 | 1,642 | p95 under 2,000 |
| `GET /dashboard` | 285 | 322 | 357 | recorded only |

- After the indexes (Task 3, same fixture): save 61 / 89 / 102, sync 212 / 231 / 247, card 1,522 / 1,628 / 1,687, dashboard
  274 / 318 / 645. Nothing moved beyond noise.
- **The dashboard runs 21 queries for a tenant with 10 projects and for one with 1.** The statements are identical; the one
  difference is the length of an `IN` list (the movers' item read carries 2,000 parameters on the large tenant).
- **EXPLAIN:** 36 plans, `raseed_app` with the tenant set, inside `runInTenant`, with Prisma's logged parameters inlined (so
  they are custom plans; a generic plan after five executions could differ). Seq Scans on `movements`: issued-by-item
  12.84 ms, alerts-expiry 20.55 ms, consumption 62.38 ms, sync-reference-09 44.61 ms. Seq Scans on `item_balances` read the
  tenant's 2,000 rows on purpose.
- **The history-shaped experiment behind the ISSUE partial index** (`out/perf/m13/task3-history-shaped/`): rolled back, on
  `raseed_test`, 95% of the movements moved back 31 to 730 days. Without the index: Seq Scans removing 48,597 to 50,204
  rows. With it: the partial index is chosen in all three queries (execution 7.70 to 7.28 ms, 18.09 to 16.35 ms, 9.82 to
  6.81 ms). It is synthetic data, and on the fixture itself the planner still prefers the Seq Scan (D-105).
- Statement timeout, measured by mutation (Task 1): with the `set_config` for `statement_timeout` removed, all three
  `db-timeouts` tests fail; the cancel test fails at 30,008 ms on its 5 s bound.

## Decisions

- **D-101:** a per-transaction `statement_timeout`, role backstops, and a cancelled statement stays a 500 (Rulings M13-a, M13-b).
- **D-102:** the browser floor, Chrome and Edge 92, Safari and iOS 15.4, Firefox 98, Samsung Internet 16 (Ruling M13-d;
  Firefox from 90 to 98 by Ruling F-2), kept by a lint rule (Ruling F-1), with a `vh` fallback for `dvh`.
- **D-103:** the client level is advisory, and never refuses a request (Ruling M13-e, T6-a).
- **D-104:** the install prompt, after the first successful write, for every tenant role (Rulings M13-g, P-1, T8-a, T8-b).
- **D-105:** indexes in a plain migration at pilot size, and only those the EXPLAIN run justifies (Rulings M13-c, T3-a, T3-b).
  `docs/OPERATIONS.md` §4 cites D-105 and says the same: a pilot-size exception, with `CONCURRENTLY` the rule again once
  `movements` is large, and one partial index that lives in SQL only.

## Rulings (verbatim from the plan header and the ledger)

### From the plan header (made at plan time)

- **M13-a: the statement timeout is per transaction, from `runInTenant`'s own timeout.** `SET LOCAL statement_timeout` is set to the transaction's `timeoutMs`, so the import commit gets 120 s for free. Role-level defaults (`raseed_app` 30 s, `raseed_auth` 10 s, `raseed_platform` 120 s) go into the provisioning SQL and ci.yml as a backstop. Production gets them as an owner release step (`railway` is the owner's). No `lock_timeout`: a save that waits behind an import on the same item must not start failing. [A runaway query outside `runInTenant` on an unprovisioned production role still runs unbounded until the owner applies the role step.]
- **M13-b: a cancelled statement (57014) stays a reported 500 INTERNAL.** It is a server fault, not a client error, so there is no new error code. [Users see the generic error text on a timeout.]
- **M13-c: indexes go in a normal migration with `CREATE INDEX IF NOT EXISTS`, and only those the Task 3 EXPLAIN run justifies.** OPERATIONS §4 (CONCURRENTLY) stays the rule once `movements` is large; the close-out says so. [A brief write block on `movements` during the deploy, well under a second at pilot size.]
- **M13-d: browser floor Chrome/Edge 92, Safari/iOS 15.4, Firefox 90, Samsung Internet 16.** This is the `Object.hasOwn` floor. `build.target` matches. [iPhones stuck on iOS 15.0–15.3 get a broken app, about 0.1% of iOS today.]
- **M13-e: the client level is advisory.** The API sends `X-Raseed-Min-Client: <int>`. A web build whose own `CLIENT_LEVEL` is lower asks the service worker for an update and shows the update banner. It never refuses a request, so `/sync/commands` from an old offline client still applies (the outbox is never dropped, D-044). [A truly incompatible old client keeps sending until the user reloads; the server's validation still rejects bad commands as sync issues.]
- **M13-f: the unsynced-age warning shows when the oldest pending command is over 24 hours old.** It appears in the sync indicator and on `/sync`. [Too early or too late a nag; a constant is easy to change.]
- **M13-g: install prompt.** Offered to every signed-in tenant role, never on first load. It appears after the first successful online save or sync of the session, as a dismissible banner. A dismissal is remembered for 30 days per device. iOS Safari (not standalone) gets the same banner, linking to a two-step guide dialog in both languages. Platform screens never show it. *Who-sees-what: surfaced to the owner with this recommendation; Task 8 is scheduled last so the answer can still change it.* [A nag for desktop users who never wanted it.]
- **M13-h: connectivity ping is `GET /api/health/live`** (unauthenticated, no database). It runs when the browser says online but a request failed with NETWORK, and on the 5-minute tick while `offline` is true. It reports into `AuthProvider`'s existing `reconnect()` path, so there is no second source of truth.

### From the ledger (`.superpowers/sdd/2026-12-13-m13-checklists-04-07/progress.md`), in ledger order

- Ruling P-1: M13-g (install prompt audience) asked to owner at plan time; T8 runs last so answer can change it — cost: none if answered before T8.
- Owner answers 2026-12-13 (AskUserQuestion): M13-g install prompt = all roles after first save, 30-day dismissal, never platform (as recommended); M13-f 24 h (as recommended); M13-d floor iOS/Safari 15.4+, Chrome 92+ (as recommended). Ruling P-1 closed.
- Ruling T3-a: keep the ISSUE partial index — the brief's evidence rule is met on history-shaped data (rolled-back experiment, filters of ~50k rows removed); the skewed fixture puts all issues in 30 days, which production won't — cost if wrong: one unused partial index (write overhead on ISSUE inserts).
- Ruling T3-b: alerts-expiry and consumption RETURN_FROM_SITE seq scans (~50k rows filtered, ms-scale) not indexed in M13 — no budget pressure; recorded as a known gap — cost: revisit when a tenant passes ~100k movements.
- Ruling T4-a: accept Transfers ?tab=incoming support (plan's implementer check found no param; shortcut needs it) — cost: tiny extra surface.
- Ruling T5-a: offline only after 2 consecutive failed pings ~3s apart, cancel on any success/newer session; backoff re-ping 15s/30s/60s/5min; Try again button on NeedsConnection — cost: brief delay before offline UI.
- Ruling T5-b: 502/503/504 also trigger the ping (Railway/Caddy down-API case), other 5xx not — cost: none (ping also fails only if API down).
- Ruling T5-c: accept implementer's baseline reset on every checkConnection call (departure from ruling (a)) for now — it fixes the real MovementEntry case; the narrow race (success during ping 2 then an older request's timeout failure joins and moves baseline; also overwrites generation) goes to the final wave as N1 with the reviewer's fix (capture answered+generation at request send) — cost if wrong: rare spurious offline entry, recovered by backoff/Try again.
- Ruling T6-a: in that state Reload runs the dirty guard then window.location.reload() — cost: a full reload with no new SW is harmless (fetches latest index). ("That state" is the review finding "required + no waiting worker => Reload no-op".)
- Ruling T8-a: update banner wins over install banner — cost: install prompt delayed while an update is pending.
- Ruling O-1: run Task 10 before Task 9 — Task 10 is api-only and disjoint from Task 8's review/fix files; Task 9 touches locales/common shared with Task 8 — cost: none (no dependency between 9 and 10).
- Ruling T8-b: engagement also on any 2xx POST/PUT/PATCH/DELETE via api/client.ts, excluding auth/session endpoints and /sync (own hook) — owner said "all roles, after first save"; a read-only user who never writes still never sees it (surface to owner) — cost if wrong: prompt appears after e.g. an approval rather than a stock save.
- Ruling T11-a: delegate drafting to keep controller context; controller verifies before final review — cost: a doc review pass.
- Ruling F-1: Object.hasOwn (Chrome/Edge 93, Firefox 92) is below the owner-approved floor chrome92/firefox90 (used in MovementTypeBadge.tsx:48, Transfers.tsx:76; also R34 in M12) — keep the owner's floor, replace the calls and add a guard — cost if wrong: none (hasOwnProperty.call is equivalent).
- Ruling F-2: raise the Firefox floor 90 -> 98 (browserslist, build.target, pwaConfig pin, D-102). The owner's answer named iOS/Safari 15.4+ and Chrome 92+; Firefox 90 was the plan's own detail. Cost if wrong: Firefox 90-97 users (ESR 91 is end-of-life) are unsupported.
- Ruling F-3: the fix wave also takes M1 (a dvh fallback for Chrome <108; :has usage checked and degraded or accepted), M2 (with I3), M3, M4, M5, M6, M7, M9. Deferred: M8 (the shortcut target is lost when signed out), M10 (Try again shows nothing when the ping succeeds but the refresh fails). Cost: a larger fix wave.

**A plan error, not an implementation one:** M13-d above says "This is the `Object.hasOwn` floor". It was not:
`Object.hasOwn` needs Chrome/Edge 93 and Firefox 92, one version above the floor, so the build shipped a `TypeError` on it
(final review I1). Ruling F-1 kept the owner's floor and removed the calls; D-102 records it.

Two other ledger lines settle a point and are kept here: "Audit 'high' = ignored zod GHSA (exit 0). Trailer Sonnet vs Opus:
accepted (harness attribution per agent)", and the pre-flight line "T1 self | ci.yml edit | pushing needs gh workflow scope |
note at push time".

## Gates

Each task's gate was run by its implementer and is recorded in `.superpowers/sdd/2026-12-13-m13-checklists-04-07/task-N-report.md`.
These are the implementers' numbers, not the controller's:

- **Task 1** (`5c8f001`): root `pnpm lint` and `pnpm typecheck` exit 0; `db-timeouts` 3/3, `http-security` 7/7, `reports` 36/36,
  `imports-*` 69/69. The root `pnpm test` had one failure, `apps/api/scripts/pilot/convert.test.ts` under load; it passes alone.
- **Task 2:** `pnpm --filter @raseed/api test:perf` 2 suites, 4 tests in 102.5 s.
- **Task 3:** full API e2e 73 suites and 1,316 tests passed; drift check clean (shadow database and `raseed_test`); `test:perf` passed.
- **Task 4** (`e2073d6`): web vitest 113 files and 1,428 tests, `pnpm build` (initial JS 169.51 KB of 200), `test:scripts` 6/6,
  browser suite 105 passed.
- **Task 5** (`7f7fa2d`): web 116 files and 1,488 tests; `e2e/m5-offline.spec.ts` 4/4.
- **Task 6** (`872a9c0`): `env.test` 66, `http-security` 9, web pwa and api tests; lint, typecheck, build. No browser e2e.
- **Task 7:** `e2e/m5-offline.spec.ts` 7/7, three runs in a row.
- **Task 8** (`581659f`): web 118 files and 1,521 tests; `e2e/a11y.spec.ts` 75 passed.
- **Task 10:** `report-samples.e2e-spec.ts` 32/32; api 62 suites and 679 tests.
- **Task 9** (`59c6f3e`): web 119 files and 1,541 tests; `e2e/a11y.spec.ts` 75 passed; `e2e/m8-partner-feedback.spec.ts`
  landing prices 1 passed; root `pnpm lint` and `pnpm typecheck` pass.

### Gate (SHA `8d4147e`)

Every step of `.github/workflows/ci.yml`, in order, at `8d4147e`; every step exited 0:

- `pnpm install --frozen-lockfile`, `pnpm audit --prod --audit-level high`, `pnpm --filter @raseed/api db:generate`.
- `pnpm lint`, `pnpm typecheck`, `lint:rtl:test`, `lint:tokens:test`, `docs:errors:test`, `test:e2e:guard`.
- `pnpm -r --workspace-concurrency=1 test` (CI's command and the root `pnpm test` since `01da0f4`): 67 s; web 119 files
  and 1,562 tests. An earlier run of the gate was stopped by the host for low system memory during this step; the
  rerun passed.
- `pnpm --filter @raseed/web test:scripts`, `pnpm --filter @raseed/shared build`.
- `pnpm --filter @raseed/api test:e2e` (`NODE_OPTIONS=--max-old-space-size=4096`): 74 suites, 1,361 tests.
- `pnpm --filter @raseed/api build`, `pnpm build`.
- `pnpm test:e2e:browser`: 110 passed.
- Docker builds: `apps/api/Dockerfile`, `apps/web/Dockerfile`, `docker/ops/Dockerfile`.
- gitleaks v8.30.1 over the full history: 608 commits, no leaks.
- Ports 3000, 4173 and 5173 free afterwards.

The commit that completes this record changes documentation only.

## Owed to you

1. **Run the production role SQL (D-101).** `docs/DEPLOY-RAILWAY.md` §2 has it: as the `postgres` superuser, `ALTER ROLE
   raseed_app SET statement_timeout = '30s'`, `raseed_auth` `'10s'`, `raseed_platform` `'120s'`, and
   `idle_in_transaction_session_timeout = '60s'` on all three. A migration cannot do this (`raseed_owner` is NOCREATEROLE),
   and `railway` is yours. Until then a runaway query outside `runInTenant` runs unbounded on production; inside it the
   per-transaction timeout already applies. The new roles' settings take effect on the next connection, so restart the `api`
   service after.
2. **Optionally set `log_min_duration_statement`.** `ALTER DATABASE railway SET log_min_duration_statement = '500ms';` (same
   section). It turns on slow-query logging, which checklist 04 asks for.
3. **Real-device checks on iOS Safari and Android Chrome.** Everything below was tested with synthetic events or in
   Chromium only:
   - **The install prompt (Android Chrome):** make a first save (any write); the banner should appear, Install should raise
     the real prompt, "Not now" should keep it away for 30 days, and the installed app should not show it.
   - **The iOS guide (Safari):** the banner's button opens a two-step guide in both languages; check the wording against
     Safari's real Share sheet and "Add to Home Screen" label. iOS is detected from the user agent, so Chrome on iOS sees
     the Safari wording.
   - **Also on real devices:** the safe-area inset on a notched phone, `dvh` with the address bar, the on-screen keyboard
     against the sticky Record button (R24, carried from M12), an installed airplane-mode launch, the iOS next-day test
     (close with a pending outbox, reopen the next day), a shipped test update with a form open, Edge and the installed app on
     a laptop, and the 360 px screenshots (checklists 05 and 07).
4. **A native Arabic read.** New Arabic copy written by an agent: the install banner and guide, `common:update.required`,
   the offline status strings (`sync.lastRefreshed`, `sync.quota`, `sync.tooLong`, `indicator.tooLong`, `login.offlineFirstUse`,
   the Try again strings), the `facts.*` labels and `fromTo` on the sync issue card, the six plural forms of the five count
   strings and `assets:assign.insufficient`, and the landing devices line. **Also read the Arabic PDFs** in
   `out/reports-samples/ar/` (40 files; regenerate with `pnpm --filter @raseed/api reports:samples`): Task 10 asserts
   direction and headers, and nobody has opened them. Every sample now has rows (RETURNS included, final review M3).
5. **Decide the read-only user (D-104, Ruling T8-b).** A MANAGEMENT or ACCOUNTANT user who only reads never makes a write,
   so never sees the install prompt. Options: leave it, or add a second trigger (for example the third visit).
6. **Decide `clearEngaged` at sign-out.** The implementer made sign-out clear the in-memory engagement (beyond the brief),
   so the next user on a shared page needs a save of their own. The 30-day dismissal is kept per device. The alternative is
   to keep the engagement for the page's lifetime.
7. **Release notes for the deploy:** the migration `20261213100000_m13_indexes` runs on deploy and briefly blocks writes to
   `movements` (well under a second at pilot size). `MIN_CLIENT_LEVEL` is optional and defaults to the build's level
   (`docs/DEPLOY-RAILWAY.md`). Pushing `.github/workflows/ci.yml` (Task 1 edited both role steps) needs the `gh` workflow scope.
8. **Visible changes to expect when M13 is released:**
   - A server that stops answering now puts the app into offline mode after two failed pings about 3 seconds apart, even
     while the phone says it is online. It leaves offline mode on its own once the server answers, or with "Try again".
   - A "Not synced for over a day" warning, "last updated {{time}}" and a storage warning on `/sync`.
   - A refresh when the user returns to the app.
   - An install banner after the first save, and the iOS guide.
   - An update banner (`common:update.required`) after a breaking API change.
   - Arabic count strings read correctly in every plural form; free-text inputs follow the typed script.
   - API responses carry `Cache-Control: no-store` and no ETag.

## Deferred from this milestone (with reasons)

- **Item-card SQL windowing or checkpoints, and background or provisional replay for the 9.4 s first save on an unvalued 10k ledger (audit gap 22).** The targets are met; it rewrites valuation reads; it gets its own milestone. `buildLargeTenant` and `load.e2e-spec.ts` are the before and after harness.
- **A job queue (pg-boss) and an application cache.** The checklist ties the queue to a second API instance; no cache pain is measured.
- **A generic deadlock or serialization retry.** Re-running a handler repeats side effects outside the transaction (email, after-commit files). It stays at the one named site (payment webhook).
- **`lock_timeout` (M13-a).**
- **`:lang(ar)` size and line-height.** It reflows every route under the 320 px and text-spacing axe suites, and it is a visual call for the partner's review.
- **`docs/glossary-ar-en.md` and the native Arabic review (gap 28).** These need the partner.
- **k6 or Artillery.** A no-dependency concurrent runner inside the perf spec gives the p95 (Task 2).
- **Owner (real devices):** the device matrix, the browser matrix, installs on Android and iOS, airplane-mode launch, sunlight, the iOS next-day test, Edge and the installed app on a laptop, and enabling `log_min_duration_statement` and the role timeouts on production.

## Known gaps

- **The item card's p95 is 1,633 ms, 82% of its 2 s budget** (concurrency 10, the 10,000-row ledger, `1369e60`). It passes. The
  card replays the whole ledger in JS per page, so ten callers queue on one event loop; sequentially it is about 250 ms, and
  the SQL ledger read is 6 ms. It is the endpoint closest to its budget, and the reason gap 22 should not wait long.
- **The sequential scans left on `movements` (Ruling T3-b).** `alerts-expiry` (49,804 rows removed, about 20 ms) and the
  `consumption` RETURN_FROM_SITE branch (51,206 removed, 0 returned; the fixture has no returns). Revisit when a tenant
  passes about 100,000 movements. A possible index for the first is `(companyId, expiryDate) WHERE type = 'RECEIPT' AND NOT
  voided AND expiryDate IS NOT NULL`. `catalog-search-ids` is a Seq Scan on `items` (the search fold, 10 ms at 2,000 items).
- **The root `pnpm test` load flake: fixed in the fix wave (final review I2, `01da0f4`).** Under the parallel
  `pnpm -r test`, `apps/api/scripts/pilot/convert.test.ts` (5,000 ms timeout; seen five times, the fifth at the pre-final
  gate) and several web files timed out: `MovementEntry.offline.test.tsx` (every run from Task 5 on), `SyncIssues`,
  `Assets`, `Users`. Each passed alone. The cause was API jest and web vitest running side by side, each sizing its workers
  to every core. CI and the root `test` script now run `pnpm -r --workspace-concurrency=1 test` (on this machine 66 s
  against 79 s; the api suite 14.4 s against 41.9 s), both configs have a 15 s `testTimeout` backstop, and the
  `MovementEntry` and `TransferDetail` "no server" tests jump the 3 s ping wait on a test clock.
- **The RETURNS report sample had no rows** (Task 10): fixed (final review M3, `26ec834`). The fixture seeds a return of each
  kind, and the spec asserts at least one data row for every report and language.
- **About 18 label:value splits are hidden by the `:` allow-list** in `react/jsx-no-literals` (Task 9; the Task 9 review's count; the rule gave 45 hits,
  all punctuation, and the brief asked for `:` to be allowed). Sites: `CompanyDetail.tsx` 332-339 (8), `AssetDetail.tsx`
  146, 150, 153, `EditRequests.tsx` 30, 187, 295, `Billing.tsx` 329, `CardTable.tsx` 168, `CustomFieldInputs.tsx` 160,
  `AppShell.tsx` 128. Template strings such as `` `${t(x)}: ${v}` `` are invisible to the rule. A follow-up converts them and
  drops `:` from `allowedStrings`.
- **Arabic plurals outside Task 9's list.** `auth.json` `verifyEmail.done`, `verifyBanner.available`, `availableNoDate` and
  `readOnly` say «لمدة {{days}} أيام» with the trial length; if it is 14 days, Arabic needs «14 يومًا» (the many form).
  `billing downgrade.projectsCount` «لديك {{active}} مشروعًا نشطًا» is also a count string. They predate M13.
- **The Task 5 N1 race (Ruling T5-c): fixed (final review I4, `3821d56`).** `authedFetch` records `answered` and the
  generation when each request is sent, and the check's baseline only moves forward to the newest send among its joiners,
  so an older request's failure cannot revive a check a newer success called off.
- **Deferred by Ruling F-3:**
  - **M8:** the "Record movement" shortcut lands ACCOUNTANT, MANAGEMENT and PM users on `/` without a word, and a
    signed-out launch loses the target (`RequireAuth.tsx`, then Login navigates to `/`). Recorded in D-102.
  - **M10:** Try again gives no feedback when the ping succeeds but the refresh fails (Postgres down, or a 500 on
    `/auth/refresh`): `checkConnection` resolves true, so `NeedsConnection` shows nothing.
- **Other known limits:**
  - Manifest shortcut names, `lang` and `dir` are English and LTR only (a static manifest has one language).
  - No test drives a real service worker update: the client-level tests are unit tests, and the reload test (Task 7) cannot
    prove a different worker (it asserts one registered worker).
  - The install prompt is unit-tested with synthetic events; iOS is detected by user agent.
  - The EXPLAIN plans use inlined literals (custom plans), and the fixture has no transfers or returns.
  - The dashboard's movers read sends a 2,000-parameter `IN` list on the large tenant.
  - The FKs outside `movements` were not audited for indexes (checklist 04).
  - The capacity estimate (checklist 04) was not done.
  - `pnpm audit --prod --audit-level high` reports one high that is the ignored zod advisory (exit 0, as in M11 and M12).

## Known gaps: deferred minors from the task reviews (verbatim from the ledger)

Every ledger line marked "minor", "Watch" or a concern a task left open, in ledger order, copied from the ledger. Text in
parentheses that starts "fixed" or "done" is mine, from the task reports: it says which fix round closed the item, and the
item is kept so the list is complete. Two Task 8 and Task 10 lines are summaries of the re-review and the report, not ledger
text; they say so.

- Task 1: review Approved, minors (vacuous release poll, unpinned connection, 2 set_config round trips, detached JSDoc, untested own-Cache-Control). Fix round 1 sent to implementer. (fixed in fix round 1, `5c8f001`: pg_sleep(30) with an elapsed bound, a pinned-backend leak test, one `set_config` statement, the JSDoc restored, a probe route that sets its own Cache-Control)
- Task 1: Audit 'high' = ignored zod GHSA (exit 0). Trailer Sonnet vs Opus: accepted (harness attribution per agent).
- Task 2: minors parked: card p95 headroom 18% note for close-out, N+1 test order-dependent, opt-in spec
- Task 3: review clean; close-out must: write D-105, say ISSUE index rests on synthetic history-shaped experiment, not claim no write cost (save p95 62->89 noise)
- Task 4: review Needs fixes — Important: UpdateBanner double safe-area inset; minor: scan misses h-screen; T4-a judged sound. (both fixed in fix round 1, `e2073d6`)
- Task 4: Flake: api scripts/pilot/convert.test.ts 5000ms timeout under full root test (3rd sighting) -> fix in final wave.
- Task 5: minor (deferred): M2 no 24h boundary/quota-reject test; M3 act() warnings 11->26; M5 relative time/24h never re-evaluated over time; M6 oldest-age computed twice; M7 quota % rounded (80.4->80); M9 "24 hours" hard-coded in copy; M10 ar test checks digit only; M11 ping path repeats /api prefix; M12 must-change-password user gets no tick/visibility ping.
- Task 5: minor (deferred): N1 (above, final wave candidate); N2 3s confirm timer not cleared on unmount; N3 cancelled check resolves true vs doc; N4 502-504 while offline counts as answer; !overtaken() after ping 2 untested; tick+engine queued path untested; cold-start offline gets no backoff (doc it); watch MovementEntry/TransferDetail sibling tests now wait real 3s (15s timeout) in CI.
- Task 5: stubApi answers /health/live 200 by default (98 tests depended on unstubbed requests); losing the server mid-session -> offline mode after failed ping (accepted: that is M13-h); no test hits real /api/health/live -> Task 7 asserts it (done, `4747c76`); act() warnings 11->26; 24 h hard-coded in copy.
- Task 6: minor (deferred): module-level latch hides missing requireUpdate in 'resolves normally' test (add test reset); dismissal lasts until next load (accepted); ar string needs native read; browser e2e not run for real SW.
- Task 6: minor (deferred): reload with no new SW installed reloads the old bundle; banner reappears on the next response.
- Task 6: implementer concerns: module-level latch test-order dependent; dismissal per load; header via separate middleware; convert.test flake 4th sighting.
- Task 7: minor (deferred): reload test can't prove a different SW (count==1 only); relies on online flip to trigger sync; no-op asUser for login side effect. Cannot-verify (3 green runs, detail shape) -> covered by final-gate full e2e run.
- Task 7: implementer concerns: reload test aborts sync POST until after reload — judgement; pre-check rejection shape; extraSeats=10 via admin conn; health/live 200 asserted; 7/7 x3.
- Task 8: minor (deferred): dismiss with blocked storage only resets engaged; future-dated stamp suppresses indefinitely; 30-day boundary not pinned exactly; untested clearEngaged/corrupt storage/iPad/prompt reject/appinstalled/registerInstallCapture; non-Safari iOS sees Safari copy; focus to body after Install/Not now; guide dialog nested in role=status; banner no flex-wrap at 320px; a11y e2e consumes 1 stock/lang; MovementEntry.test redundant unstub + {...navigator} drops getters. Surface clearEngaged-on-session-end to owner.
- Task 8 (summary of the re-review, not ledger text): review spec OK with a warning (ACCOUNTANT/MANAGEMENT may never engage), confirmed as a gap and fixed by Ruling T8-b (`581659f`). Re-review: the remaining minors are that `client.ts:115` ignores query strings and trailing-slash variants of the excluded paths (harmless), and that `/auth/signup`, `/auth/verify-email` and `/auth/forgot-password` are not named in the tests (the prefix regex covers them).
- Task 8: implementer concerns: load-sensitive timeouts in full root test; in-memory engagement also reset at sign-out (decision beyond brief); iOS detection is UA-based and includes non-Safari iOS browsers; the e2e issue lowers seeded stock by 1.
- Task 10: minor (deferred): guard compares TEST_* names only (precedent); RETURNS sample empty (no return seeded) + no row-count assertion — final-wave candidate; ar assertions headers/flag/dir only; asserted HTML is a 2nd render call; ar regex literal chars; sample tenant stays until next resetDb.
- Task 10 (summary of the report, not ledger text): implementer concern: `tsx` cannot boot Nest (esbuild emits no decorator metadata), so the script is an importable core and `pnpm --filter @raseed/api reports:samples` runs the spec under Jest with `REPORT_SAMPLES_OUT=1`; `reports:samples` runs `resetDb` (TRUNCATE on the test database) like every e2e spec.
- Task 9: complete (commits d7d08af..59c6f3e, review clean). Minor (deferred): assign.insufficient_* duplicates errors.json text; ':' allow-list hides ~18 label:value splits (Billing.tsx:329 touched); Billing seatOver project name without <bdi>; ar Latin exemption matches key w/o namespace; thMoney/tdMoney duplicated; inputMode=numeric branch untested; plural test uses fresh i18next instance; MovementEntry.offline flake. (`seatOver` fixed in the fix wave, final review M9; the flake fixed by I2)
- Watch: root `pnpm test` web timeouts under load (SyncIssues, MovementEntry.offline, Assets, Users) seen in T2 and T3 — check at the final gate against CI's `pnpm -r test`.

## Final review and fix wave

The final whole-branch review (`31ee2ab..2694ae9`, most capable model, with the seam table below) found six Important
items and ten Minor ones:

- **I1:** `Object.hasOwn` shipped below the Chrome 92 floor, with nothing guarding it.
- **I2:** CI's parallel `pnpm -r test` went red under load (`convert.test.ts` at 31.5 s); the cause was parallel Jest and
  Vitest, not the tests.
- **I3:** a cold start with the API down behind the proxy (502 to 504) showed the login page, not offline mode.
- **I4:** an older request's failure could move the evidence baseline past a newer success (the Task 5 N1 race).
- **I5:** the docs made claims the code and the ledger contradicted.
- **I6:** native `<dialog>` needs Firefox 98, above the planned Firefox 90 floor.
- **M1 to M10:** CSS above the floor without a fallback, a gateway status on the mid-session refresh signing the user
  out, the empty RETURNS sample, preference writes engaging the install prompt, two install-banner layout issues, a
  future-dated dismissal stamp, the client-level latch with no test reset, two manifest-shortcut gaps (M8), an
  unisolated project name, and no feedback from Try again when the refresh fails (M10).

The fix wave took I1 to I6, M1 to M7 and M9. A scoped re-review (`2694ae9..8d4147e`) found every one ADDRESSED and no new
Critical or Important breakage. Its two doc residues (checklist 06 said "~15" colon splits, and this table lacked the
last two commits) are fixed in the commit that completes this record.

Fix-wave commits (the report is `.superpowers/sdd/2026-12-13-m13-checklists-04-07/final-fix-report.md`):

| Commit | Findings |
|---|---|
| `3821d56` | I3 (502/503/504 at cold start open offline mode; Login's offline hint), M2 (a gateway status on the mid-session refresh keeps the session and its cache), I4 (failures dated by their send), M4 (`/me/locale` and `/me/verification-email` are not a save), M7 (client-level latch reset) |
| `4242bb2` | I1 (no `Object.hasOwn`; `eslint-browser-floor.cjs`, Ruling F-1), I6 (Firefox 98, Ruling F-2), M1 (`dvh` fallback; `:has()` accepted as progressive) |
| `ebeb27e` | M5 (iOS guide outside `role="status"`, wrapping banner), M6 (future or non-numeric dismissal stamp), M9 (`seatOver` isolated) |
| `26ec834` | M3 (a return of each kind in the samples; a row per report and language asserted) |
| `01da0f4` | I2 (`pnpm -r --workspace-concurrency=1 test` in CI and the root script, 15 s backstop, fake timers for the 3 s ping wait) |
| `6a1a0ea` | I5 (D-102, D-103, D-104, this file, checklists 04 to 07 and the audit counts) |
| `663f5e7` | I4, I2 (the I4 race with the success during the second ping; no stall window before the manual ping advance) |
| `8d4147e` | M4, I5 (checklist 05's install-prompt evidence names the writes that do not engage it) |

Deferred (Ruling F-3): M8 and M10, under "Known gaps".

## Seams (for the final review)

| Producer | Consumer | Crossing value |
|---|---|---|
| Task 1 `runInTenant` timeout and `set_config` | every tenant request, imports (60 s, 120 s), sync (15 s) | the statement timeout follows `timeoutMs`; the import commit is not cut at the role's 30 s |
| Task 1 `no-store` middleware | Task 6 `X-Raseed-Min-Client` middleware | two separate middlewares in `configure-app.ts`; a handler's own `Cache-Control` survives |
| Task 2 `buildLargeTenant` | Tasks 3 (EXPLAIN evidence) and 10 (report samples) | the fixture shape; no transfers, no returns (the samples add a transfer and two returns) |
| Task 5 `checkConnection`, `reconnect()` | Tasks 7 (browser tests) and 8 (`markEngaged` after an applying sync) | one `offline` flag in `AuthProvider`; `OfflineProvider` refresh wrapper |
| Task 6 `requireUpdate()` | `UpdateBanner`, Task 8 (the update banner hides the install banner) | `common:update.required`; the dirty-form guard |
| Task 8 `apiFetch` engagement | every role's first successful write | excluded prefixes `/auth`, `/sync`, `/platform`, and `/me/locale`, `/me/verification-email` |
| Task 9 `Input` `dir`, `isolateValues` | Tasks 5 and 8 strings, the sync issue card | `jsx-no-literals` over the new components (no hits) |

## What comes next

The M13 PR. After it merges, the release is
`git push origin origin/master:release` (owner), with the migration `20261213100000_m13_indexes` on deploy, and the
production role SQL from "Owed to you" run separately. Then come the next checklists: the next plan starts from 08
(authentication and sessions). Anything that breaks the API contract bumps `CLIENT_LEVEL` (Task 6) and sets
`MIN_CLIENT_LEVEL` only after the web release. The item-card rewrite and background replay (gap 22) use `buildLargeTenant`
and `load.e2e-spec.ts` as their harness.
