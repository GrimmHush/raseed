# M5 close-out — the offline PWA

Written at the end of the M5 session so the next one can start from this file rather than from
the ledger. Branch `m5-offline`, off `m4b-import-centre` at `647c954` (PR #6, then open; rebase onto
`master` once it merges). Its commits run from the plan (`ad8a0b3`) through the sync endpoint
(Tasks 1a and 1b), the reference snapshot (Task 2), the local store and offline boot (Task 3), the
outbox and sync engine (Task 4), offline entry (Task 5), the service worker (Task 6), the sync
issues page (Task 7), Task 8: two fixes found by the browser suite (`55def3c`, `5f8df5e`), the
airplane-mode browser test (`cd7b222`) and this close-out, then the final fix wave after the
whole-branch review (`git log --oneline 647c954..m5-offline` lists them). M5 is HANDOVER section 11: movement entry and transfer receipt work offline against a
cached reference, entries queue in an outbox, a sync endpoint applies them idempotently, and every
refusal becomes a sync issue the user edits, retries or discards.

The binding spec is still `HANDOVER.md`. Where this file disagrees with it, HANDOVER wins.

## State of the suites

Run after the final fix wave, on the working tree committed unchanged as its code and test commits
(the docs commit that records these counts changes no code). Each step was run separately, in this
order, each green before the next: `pnpm lint`, `pnpm typecheck`, `pnpm build`,
`pnpm --filter @raseed/shared test`, `pnpm --filter @raseed/api test`,
`pnpm --filter @raseed/web test -- --maxWorkers=2 --minWorkers=1`, `pnpm --filter @raseed/api test:e2e`,
`pnpm test:e2e:guard`, `pnpm exec playwright test` (all specs). The API e2e suite and the browser
suite share the test database (the API suite truncates it), so run them one after the other, never
at once.

| suite | count | command |
|---|---|---|
| lint, typecheck, build | clean (`logical-css: ok`, `check-sw: ok`) | `pnpm lint`, `pnpm typecheck`, `pnpm build` |
| shared | 236 across 19 files | `pnpm --filter @raseed/shared test` |
| api unit | 412 across 39 suites | `pnpm --filter @raseed/api test` |
| web | 819 across 60 files | `pnpm --filter @raseed/web test -- --maxWorkers=2 --minWorkers=1` |
| api e2e | 852 across 45 suites | `pnpm --filter @raseed/api test:e2e` |
| database guard | 5 | `pnpm test:e2e:guard` |
| browser | 11 (the 10 from M0–M4b, plus 1 in `e2e/m5-offline.spec.ts`) | `pnpm exec playwright test` |

2,335 tests (236 + 412 + 819 + 852 + 5 + 11), from 2,316 at Task 8 (`cd7b222`) and 2,077 at the
end of M4b. The final wave added 19: shared 2 (forward-compatible result statuses), api unit 1 (413
`REQUEST_TOO_LARGE` from the filter), web 13 (the engine's size split, halving, set-aside and
unknown-status cases, the snapshot read inside the refresh, `SYNC_STUCK` and `SYNC_ID_CONFLICT` on
the sync page, the changed-user refusal on movement entry and transfer receive, `expectUserId` on all
seven entry calls), api e2e 3 (2 MB accepted on the sync route, 413 past it, 100 KB kept elsewhere).

Two things the browser suite found in Task 8, each fixed in its own commit before the test:

- **`55def3c` fix(e2e): the browser suite built a development bundle.** `playwright.config.ts`
  loads `.env`, whose `NODE_ENV` is `development` locally and `test` in CI, and the web webServer
  inherited it. Vite then built React's development bundle and Workbox an unminified `sw.js`, which
  `scripts/check-sw.mjs` (D-047, added in Task 6) refuses by its exact minified text, so
  `pnpm test:e2e:browser` failed at build before any spec ran, locally and (by the same path) in CI.
  The web webServer now builds with `NODE_ENV=production`, which is also what ships
  (`playwright.guide.config.ts` inherits the base config's webServers, so `pnpm guide:screenshots`
  gets the same fix). Confirmed: `NODE_ENV=test pnpm --filter @raseed/web build` fails `check-sw`,
  and the plain build passes. Task 6 ran `auth-session.spec.ts` at `452c0ea`; `check-sw` joined the
  web build in its fix round (`30f5ffd`), and the browser suite was not re-run after that.
- **`5f8df5e` fix(web): the header made every screen scroll sideways on a phone.** The sync
  indicator (Task 4) widened the header row to 428 px at 360 px; `m1-flow.spec.ts`'s phone check
  failed on the entry screen and the item card. The row now wraps. The same commit adds the
  established `logical-css-ignore` comment to two `dir="ltr"` `<bdi>` on the sync page (a quantity
  and a day): Task 7's `pnpm --filter @raseed/web lint` does not run `lint:rtl`, the root `pnpm lint`
  does, and it refused them.

**`context.setOffline` is enough in Chromium.** The spec proves it on each offline step: in the page,
`navigator.onLine` is false and `fetch('/api/health')` rejects. No `page.route` block of `/api` was
needed. The worker serves only navigations (no runtime caching of `/api`, D-047), so API calls go to
the network from the page, where the emulation applies.

**Never run `pnpm dev` or any API watcher.** It locks the Prisma engine DLL
(`query_engine-windows.dll.node`) and every later `prisma generate` fails with `EPERM`.
`pnpm test:e2e:browser` starting its own servers is fine: it builds and previews. With servers
already on :3000 or :5173 it reuses them (outside CI), so stop them first to test the bundle.

**Environment note (Windows).** Windows Smart App Control must stay off (it blocks Prisma's engine
binaries). Docker Postgres must be running (`docker compose up -d`). The API e2e and browser suites
print real PDFs and need the API's Chromium (`pnpm --filter @raseed/api exec playwright-core install chromium`).

## What M5 delivered

- **Sync endpoint (D-044, Tasks 1a and 1b).** `POST /sync/commands`, at most 50 commands, each
  `{ id, type, payload, createdAt, deviceId }`, of the six movement types plus `TRANSFER_RECEIVE`.
  Each command runs in its own tenant transaction through the SAME schema, service method and role
  check as its online endpoint (one rule per field); the sync layer adds only idempotency and
  isolation. Table `sync_commands` (RLS forced, `SELECT, INSERT` only) records a command exactly when
  its effect is written, in the same transaction. Idempotency is lock, check, apply, insert under
  `pg_advisory_xact_lock` (B1): two concurrent requests with one id give one APPLIED and one
  DUPLICATE. A `DomainException` is REJECTED with its code, details and fields and rolls back only
  that command; any other error stops the batch and the rest stay queued. The six movement
  endpoints and transfer receive accept an optional `clientCommandId` routed through the same
  ledger, and a replay returns the original result (B1, B9). New codes `SYNC_WRONG_DEVICE`,
  `SYNC_BATCH_TOO_LARGE`, `SYNC_UNKNOWN_TYPE`, `SYNC_ID_CONFLICT`. Server time judges the back-date
  limit (§7.2) at sync, never the device's clock.
- **Reference snapshot (D-045, Task 2).** `GET /sync/reference`: company settings, accessible
  projects and their lists, active items, custom fields, balances (read from `item_balances`, the
  figure `availableQty` reads; Ruling T2-a), incoming DISPATCHED transfers, returnable issues for the
  return picker (B4) and `asOf`, in the ordinary request transaction. The perf test asserts under 1 s for
  2,000 items by 5 projects (about 90 ms measured).
- **Local store and offline boot (D-046, Task 3).** IndexedDB (Dexie, database `raseed`): a
  non-secret session snapshot (no token at rest), the device id (mirrored to localStorage, B5),
  `navigator.storage.persist()` on first sign-in. A cold start with no network and a snapshot for
  this device opens **offline mode**: entry, transfer receipt, the incoming transfer list and `/sync`
  work; every other screen says it needs a connection. Sign-out, `SESSION_REPLACED`,
  `ACCOUNT_INACTIVE` and a refused refresh clear the snapshot and reference cache and keep the
  outbox (B7); sign-out warns when the user has queued entries.
- **Outbox, sync engine and indicator (D-046, Task 4).** Commands carry `userId`, `userName` and
  `deviceId`; only the signed-in user's are sent or shown, others are "waiting for <name> to sign
  in". The engine sends oldest first in batches of 50 on `online`, at start, after a queued submit,
  every 5 minutes and on Sync now; APPLIED/DUPLICATE leave, REJECTED become sync issues, network
  and 5xx back off 30 s to 5 min, any 401 stops it with everything kept. One runner across tabs
  (Web Locks, else a localStorage lease). The header shows Online/Offline, "N waiting to sync" and
  an amber issues badge linking to `/sync`.
- **Offline entry (D-046, Task 5).** `MovementEntry` and the transfer receive form read from the
  cache offline (or on a NETWORK failure) and queue; while the user's outbox is non-empty, new
  submits queue even online so nothing overtakes (B3). The early balance check (cached less queued
  out plus queued in) blocks an over-issue over a fresh cache and warns over a stale one (B8); an
  entry near the back-date limit is queued with a warning (B6). Corrections and edit requests wait
  for the queue (Ruling T5-f).
- **Service worker (D-047, Task 6).** `generateSW` precaches the shell with a navigation fallback
  that denies `/api/`; no runtime caching of `/api`; `registerType: 'prompt'` with an update banner
  that never reloads by itself and asks first while a movement form is dirty; apple-touch-icon;
  `check-sw.mjs` in the web build.
- **Sync issues page (D-046, Task 7).** `/sync`: status and Sync now, the waiting list, and each
  issue with its reason in words (both `INSUFFICIENT_STOCK` shapes, B8), Retry, Edit and retry (the
  entry form prefilled, original `occurredAt` kept unless the day changes, issue replaced in one
  transaction), Discard (confirmed), Copy details for back-date refusals, Request approval for
  plan refusals.
- **The airplane-mode test (Task 8, HANDOVER §16 row M5).** `e2e/m5-offline.spec.ts`, in Arabic,
  against the built bundle with its service worker, one context with `serviceWorkers: 'allow'`.
  It waits for `navigator.serviceWorker.ready`, reloads online until a worker controls the page and
  the reference has been downloaded and written (B8's timing rule), then:
  1. goes offline (and proves the API unreachable);
  2. records 10 movements: three receipts, five issues across two items, a return from site against
     a source read from the cache (B4), checking "N waiting" after each;
  3. meanwhile, a stores manager (a different user: sessions are single-device) issues 60 bags of
     the same item through the API and then receives 50;
  4. reloads while offline: the worker serves the shell, the refresh fails with NETWORK, and the app
     opens in offline mode on the entry screen with "10 waiting";
  5. opens the transfer dispatched to her project before she went offline from the cached incoming
     list and receives it (11 waiting);
  6. reconnects: one `/sync/commands` request returns 10 APPLIED and 1 REJECTED. The refused one is
     B8's case: the offline issue of 70 recorded before the stores manager's issue of 60. Judged on
     its own (D-044), the current balance covers it, so the online pre-check passes, but inserted at
     its recorded instant it leaves the later issue short, and `assertNoNewNegatives` refuses it with
     the **added-negative shape** `{ negativeAt, addedAt }`, which the sync page renders as
     `reasons.insufficientLater` with the day. (Without the stores manager's later receipt the
     refusal is the pre-check shape `{ available, requested }`: every other movement on that ledger
     is earlier than the offline issue or queued after it.)
  7. Edit and retry with 30: one APPLIED, no issues, nothing waiting;
  8. reads the balances through the API as the stores manager: 92 and 50 in the storekeeper's
     project, 20 in the source project, the transfer RECEIVED.

  The spec was shown RED by skipping step 3: the issue of 70 was then APPLIED.

- **Final fix wave (after the whole-branch review).** Two Important findings fixed, with the minors
  and Task 8's carry-overs:
  - **A stuck head command no longer wedges the queue (I-1, Ruling F-1).** `POST /sync/commands`
    parses bodies up to 2 MB (the 100 KB default stays everywhere else), and a body past its limit is
    413 `REQUEST_TOO_LARGE` instead of 500 (D-044). Before, a 50-entry batch over 100 KB came back as
    500, which the engine retried unchanged forever. The engine splits batches by UTF-8 size (about
    1 MB) as well as count, halves a batch refused as a whole with a 4xx (not 401, 408 or 429), and
    moves an entry refused alone, or left unanswered three runs in a row as the head, to the sync
    issues as `SYNC_STUCK`, whole, with the last error (D-046).
  - **Online entry refuses a changed user (I-2, Ruling F-2).** The six movement creates and transfer
    receive carry `expectUserId`; a refresh that adopts another tab's sign-in refuses with
    `USER_CHANGED` (shown; nothing recorded or queued) instead of replaying the entry as the other
    user. A `SYNC_ID_CONFLICT` issue offers Discard, and Retry only behind a "may already be
    recorded" confirmation (Ruling F-3).
  - Minors: the reference refresh reads the sign-in snapshot inside its write transaction (M-1); the
    D-047 wording of `check-sw` (it fails the build, never skips; M-2); result statuses a client does
    not know leave the command queued (M-3); `retryIssue` requires the user (M-4); `SYNC_WRONG_DEVICE`
    wording (M-5); the movements index note below (M-6). The browser spec takes the refused entry's
    day from the command it sent, and asserts the issue of 70 was recorded before the issue of 60
    (C-3).

## Decisions added this milestone

`docs/DECISIONS.md` now runs D-001 to D-047. All four M5 entries are present, each as built:

- **D-044** the sync endpoint and per-command idempotency: `sync_commands`, lock, check, apply,
  insert (B1), per-command transactions and roles, `clientCommandId` on the online endpoints (B9),
  device ownership, server-time back-dating. Quoted: "A row is written only when the command's effect
  is written, in the same transaction, so "recorded" means "applied"."
- **D-045** the offline reference snapshot. Quoted: "open to every authenticated role, in the
  interceptor's ordinary request transaction" and "a ledger with no row has never moved and holds
  qty 0"
- **D-046** the offline session, outbox and sync on the client, with the entry screens and the sync
  page. Quoted: "Offline mode opens with no authentication (B7). Anyone holding the unlocked phone
  sees the cached reference data and can queue entries under the snapshot's user. Those entries sync
  only after that user signs in, and the server re-checks everything" and "Browser eviction is a
  known gap."
- **D-047** the service worker, caching and the update prompt. Quoted: "No runtime caching of
  `/api`. Reference data lives in Dexie (D-045, D-046), not the HTTP cache, so a stale cached
  response can never be shown as live" and "Nothing reloads automatically."

## Owed to you, not to the code

1. **Client questions.**
   1. **A back-date grace period for offline entries (B6, Ruling M5-P1).** Today a storekeeper's
      offline entry is judged against the back-date limit (§7.2, default 7 days) on SERVER time at
      sync, so an entry made on site and synced after the limit is refused with
      `BACKDATE_NOT_ALLOWED`, and a stores manager must record it (the sync issue offers Copy
      details). Should an offline entry instead be judged against its recorded time, within a grace
      period? Trusting the device's time would let a phone clock bypass §7.2.
   2. **Offline mode opens with no authentication (Ruling M5-P2, D-046 B7).** Anyone holding the
      unlocked phone sees the cached reference data (items, balances, incoming transfers) and can
      queue entries under the last user's name. Nothing syncs until that user signs in, and the
      server re-checks everything, but the client should accept that, or ask for an offline PIN.
   3. **Still owed from earlier milestones:** D-035 to D-038 as definitions to confirm (custom
      fields, hidden issue fields, negative-stretch corrections, asset reports; `docs/M4A-CLOSEOUT.md`),
      and the M4b items in `docs/M4B-CLOSEOUT.md` "Owed to you": the document number on issues and
      tags on receipts, D-042's negative history, the pilot's Date-typed date cells, the 194 items
      with no description or unit, and D-039 to D-043 to confirm.
2. **A native Arabic speaker's review of every new M5 string** (welcome, not blocking: D-029
   accepted the Arabic copy as is): `apps/web/src/locales/ar/offline.json` whole (with its six-form
   plurals), and in `errors.json` `SYNC_WRONG_DEVICE`, `SYNC_BATCH_TOO_LARGE`, `SYNC_UNKNOWN_TYPE`,
   `SYNC_ID_CONFLICT`, and from the final fix wave `REQUEST_TOO_LARGE`, `SYNC_STUCK` and
   `USER_CHANGED` (with `SYNC_WRONG_DEVICE` and `SYNC_ID_CONFLICT` reworded).
3. **D-044 to D-047 as definitions to confirm with the client** (each stays as built under the same
   owner delegation as D-029 unless the client reverses it): offline covers movement entry and
   transfer receipt only (§11); the server is authoritative and nothing is dropped; only the user
   discards a sync issue; dispatch, corrections, edit requests and admin need a connection.
4. **The controller's rulings, for you to check.** They were made during execution and are quoted
   here verbatim from the ledger, each with what it costs if it is wrong where one was given. Where
   the build went further than a ruling's words, an italic note after it says so; the ruling itself is
   left as recorded (a "fix round" ruling was fixed in that round):

   Pre-flight:
   - **Ruling M5-P1:** back-date stays judged on server time at sync (§7.2 cannot be bypassed by device clock); client warns near the limit; client question recorded — cost if wrong: a grace-window rule later.
   - **Ruling M5-P2:** offline mode opens without authentication from a non-secret snapshot (no token at rest); server re-checks on sync — cost if wrong: add an offline PIN later.
   - **Ruling M5-P3:** reference balances via one aggregate query, early check warns when cache older than 1 h — cost if wrong: a stricter check.
     *As built:* the balances read `item_balances` (Ruling T2-a).

   Task 1a (sync table and endpoint):
   - **Ruling T1a-a:** audit_logs.requestId widened 64→128 (composite request:command id) — accepted.
   - **Ruling T1a-b:** unknown command type REJECTED per command (SYNC_UNKNOWN_TYPE), not whole-batch — never block the queue.
   - **Ruling T1a-c:** route without @Roles; per-command role check read from the online route's @Roles — accepted.
   - **Ruling T1a-d:** duplicate check before device check (applied command stays DUPLICATE after device-id regeneration) — accepted.

   Task 1b (`clientCommandId` on the online endpoints):
   - **Ruling T1b-a:** id reused by another user/type → 409 SYNC_ID_CONFLICT online, REJECTED in sync.
   - **Ruling T1b-b:** same id on a different transfer's receive URL must be 409 SYNC_ID_CONFLICT, not the other transfer — goes into the fix round.
     *As built after fix round 2:* a recorded id whose TRANSFER_RECEIVE payload names no string `transferId` is also REJECTED `SYNC_ID_CONFLICT`, never DUPLICATE, and transfer ids compare case-insensitively.
   - **Ruling T1b-c:** corrections/imports accept but ignore clientCommandId (shared schema) — accepted, record in D-044; cost if wrong: replay protection for corrections later.

   Task 2 (reference snapshot):
   - **Ruling T2-a:** balances must read item_balances (the stored figure availableQty reads), not re-sum movements — one rule per field; a second replay rule would drift. Fix round.
   - **Ruling T2-b:** returnable issues only for STOREKEEPER/STORES_MANAGER (online endpoint roles) — accepted.
   - **Ruling T2-c:** offline return list 500/project, 90 days vs online 50/ledger — accepted, known gap in close-out.
   - **Ruling T2-d:** active-item filter applied in memory, not SQL join (join measured 1.5 s) — accepted.
   - **Ruling T2-e:** perf asserts best of 3 requests (one unexplained 2 s outlier in a full run) — accepted; a real slow query still fails; cost if wrong: a missed one-off stall.

   Task 3 (local store and offline boot):
   - **Ruling T3-a:** refresh UNAUTHENTICATED also clears snapshot+reference (outbox kept) — accepted; signed-out is signed-out.
   - **Ruling T3-b:** offline sign-out sets logoutPending; next online boot calls /auth/logout — accepted (shared phone).
   - **Ruling T3-c:** refresh NETWORK after 401 keeps session, throws NETWORK — accepted.
   - **Ruling T3-d:** ask persistent storage also after a boot refresh when never asked — fix round.
   - **Ruling T3-e:** needs-connection page shows "Record a movement" only to entry roles — fix round.

   Task 4 (outbox, engine, indicator):
   - **Ruling T4-a:** staleness must be measured from a device-clock fetchedAt stored at download, not server asOf vs device now (clock-offset proof) — fix round.
   - **Ruling T4-b:** accepted extras — refresh whenever signed in online; early check counts only signed-in user's queue; no cache → warn; any 401 stops engine; cut-short batch ends the run.

   Task 5 (offline entry):
   - **Ruling T5-a:** earlyBalanceCheck imported from outbox.ts — accepted.
   - **Ruling T5-b:** client id added only under OfflineProvider (always present in app) — accepted.
   - **Ruling T5-c:** after a NETWORK-failed POST the early check only warns — accepted (the POST may have landed).
   - **Ruling T5-d:** REVERSED — transfer receive IS back-date checked (transfers.service.ts:278 → insertMovement:528); B6 warning applies to receive too — fix round.
   - **Ruling T5-e:** offline, /transfers must list cached incoming transfers so a storekeeper can reach one without a direct link — fix round.
   - **Ruling T5-f:** correct/request modes refuse while outbox non-empty ("sync first") — a replacement must not overtake queued entries; cost if wrong: a correction waits for a sync.
   - **Ruling T5-g:** hasPending storage error → true (queue), never let a direct POST jump.

   Task 6 (service worker):
   - **Ruling T6-a:** workbox-window devDependency (bundled by vite) — accepted.
   - **Ruling T6-b:** simple dirty detection (qty non-empty) — accepted.

   Task 7 (sync issues page):
   - **Ruling T7-a:** TRANSFER_RECEIVE issues get Retry + Discard only — accepted.
   - **Ruling T7-b:** retry mode locks type, project changeable — accepted.
   - **Ruling T7-c:** approval filed but local delete failed → duplicate request risk — accepted known gap (rare storage failure; stores manager sees two requests).
   - **Ruling T7-d:** retry form counts as dirty — accepted.
   - **Ruling T7-e:** Request approval on /sync exempt from sync-first (request about the refused entry itself).
   - **Ruling T7-f:** test-after with stash-proven RED accepted for Tasks 4–7 (recorded for the close-out).

   Task 8 (the airplane-mode test and close-out):
   - **Ruling T8m-a:** three out-of-brief fixes accepted (browser build NODE_ENV=production; header wrap at 360px; lint:rtl ignores on /sync).
   - **Ruling T8m-b:** setOffline sufficed in Chromium; no /api route block.
   - **Ruling T8m-c:** tick HANDOVER §17 "Calculations protected (server-side only)" — every stored figure is computed and validated server-side; the offline client's balance check is advisory only (server re-checks every command). Goes in the final fix wave.
     *Done in the final fix wave:* ticked in HANDOVER §17 (below, "What is deferred").
   - Choices made in Task 8 itself: the outbox holds 11 commands at reconnect, not 10 (the 10
     movements of §16's row plus the transfer receipt the brief adds; 10 apply and 1 is refused, and
     after Edit and retry all 11 are in); the stores manager also receives 50 after the issue of 60, so
     the refusal is the added-negative shape B8 names (see step 6 above).

   Final fix wave:
   - **Ruling F-1:** SYNC_STUCK after 3 runs stuck at the same head / single-command 4xx → issue (whole command kept) — cost if wrong: manual Retry for an entry the server would later accept.
   - **Ruling F-2:** online entry POSTs carry expectUserId; changed user refuses — cost if wrong: one refused submit after a cross-tab sign-in.
   - **Ruling F-3:** SYNC_ID_CONFLICT Retry behind a "may already be recorded" confirmation.

5. **Deployment items, still M7 launch requirements** (unchanged from M4b): the shared rate-limit
   store, `TRUST_PROXY` at the platform's hop count, a per-account failed-login counter, and Chromium
   in the API's Docker image.

## Known gaps in the record itself

- **Parked after the final re-review (Rulings F-8 to F-10).** The re-review of the final fix wave
  found no Critical or Important breakage. It found three Minor items, parked here because the
  process allows no second fix wave:
  - **Ruling F-8:** Retry of a `SYNC_STUCK` issue re-queues under a new id (`outbox.ts` `retryIssue`).
    A head set aside after three unanswered runs may carry the id of a direct POST that already
    landed, so Retry could record it twice. This is unlikely, because the server's duplicate check
    runs before apply. Cost if wrong: one doubled entry, which a void corrects. Fix early in M6:
    Retry of `SYNC_STUCK` keeps the original id.
  - **Ruling F-9:** a hand-typed `/movements/new?retry=<id>` opens a `SYNC_ID_CONFLICT` issue for
    Edit and retry without the F-3 confirmation. The link is hidden. Cost if wrong: the same
    doubling as F-3, reachable only by URL. Fix with F-8.
  - **Rulings F-4 to F-7** (accepted from the fix wave):
    - **F-4:** an over-limit body gets a new code, `REQUEST_TOO_LARGE` (413), instead of a 500.
    - **F-5:** any whole-batch 4xx that keeps happening halves the batch. 408 and 429 count as temporary.
    - **F-6:** a whole-request 4xx that keeps happening, such as a proxy error or a future M6 read-only refusal, sets entries aside one at a time as `SYNC_STUCK`. M6 should refuse per command instead.
    - **F-7:** the three-runs rule has no minimum time, so manual triggers can set an entry aside within seconds. This stays within F-1's cost.
  - **Ruling F-10:** after a narrowed batch succeeds, the batch size stays small for the rest of
    that run. Only efficiency is affected.

- **Browser eviction (B5, D-046).** If the browser refuses persistent storage, it may clear
  IndexedDB, outbox included, under storage pressure. The sync page says so when persistence was
  refused; nothing can prevent it.
- **The offline return list differs from online (Ruling T2-c).** Offline the return-source picker
  lists up to 500 returnable issues per project from the last 90 days, as of the last reference
  download; online it lists 50 per ledger, live. A return recorded offline can name an issue the
  online list would not show, and the reverse; a return with no source takes D-019's fallback cost.
- **A duplicate approval request if the local delete fails (Ruling T7-c).** Request approval on
  `/sync` files the edit request, then deletes the issue locally; if that delete fails (a storage
  error), the issue stays and a second tap files a second request. The stores manager sees two.
- **Tasks 4 to 7 were test-after (Ruling T7-f).** Their tests were written after the first
  implementation pass and proved RED by stashing the implementation, not written first.
- **An open form does not pick up a cache refresh.** A reference refresh that lands while an entry
  form is open does not update what the form already read from the cache.
- **The outgoing-transfer list is not offline.** Offline, `/transfers` lists only the cached
  incoming transfers; dispatching (`/transfers/new`) and the outgoing tab need a connection (§11
  asks only for receipt).
- **The reference perf test asserts the best of 3 requests (Ruling T2-e).** A one-off stall on a
  single request would not fail it.

## What is deferred, and to where

- **Not offline, by §11:** dispatch, corrections and edit requests, cancellation, reports, imports
  and every admin screen need a connection. HANDOVER §17's "Works online and offline" is ticked with
  that residue.
- **"Calculations protected (server-side only)" in §17 is now ticked (Ruling T8m-c, final fix
  wave).** `docs/M4B-CLOSEOUT.md` deferred it to M5 with the offline work. Every stored figure is
  computed and validated server-side; the offline client's early balance check is advisory only, and
  the server re-checks every synced command. HANDOVER §17 carries the note.
- **M6**: subscriptions and READ_ONLY blocking. The sync endpoint is a write and will need the same
  guard as the online endpoints it calls (it runs their service methods, so a guard there covers it).
  Mind the client (Ruling F-1): a READ_ONLY refusal must come back per command (REJECTED, as the
  service-level guard would give), or as a status the engine treats as transient. A whole-request
  403 or 402 would make the engine narrow every batch and set each queued entry aside as
  `SYNC_STUCK`, one by one.
- **M7**: the migration script, transfer and element-case mappings, the performance pass, backup and
  restore, and the Railway deployment with Chromium (unchanged from M4b).
- **The movements index is built without `CONCURRENTLY` (final wave M-6).** The M5 migration
  (`20261204090000_m5_sync_commands`) drops the global unique index on `movements.clientCommandId` and
  creates `movements_companyId_clientCommandId_idx` with a plain `CREATE INDEX`, which blocks writes
  to `movements` while it builds. That is fine at pilot size. The M7 production migration should
  consider `CREATE INDEX CONCURRENTLY` (outside a transaction) if `movements` is large by then.

## To resume

```bash
cd "D:/Projects/Inventory System"
git checkout m5-offline   # if it was kept rather than merged; rebase onto master after PR #6
pnpm install
pnpm --filter @raseed/api exec playwright-core install chromium   # the API prints PDFs
docker compose up -d
pnpm lint && pnpm typecheck && pnpm build && pnpm test   # expect the table above
pnpm --filter @raseed/api test:e2e && pnpm test:e2e:guard && pnpm test:e2e:browser   # one after the other
```

The working notes, with every task brief, report and review round, are git-ignored scratch, so
they are not part of the record: the rulings above are quoted in full here, and D-044 to D-047
carry the decisions.
