# 07 Offline-First and Sync

Scope in v1: movement entry and transfer receive confirmation work offline. Reports and admin can require connectivity.

*M13 (2026-12-13, branch `m13-checklists-04-07`, record in `docs/M13-CLOSEOUT.md`): each done item carries a one-line evidence pointer. Items marked "(audit-07)" were found already done when the code was read for the M13 audit (`.superpowers/sdd/2026-12-13-m13-checklists-04-07/audit-07.md`); the file named is where to look. **[owner]** items need a real device. The browser tests run Chromium against a local stack, never a real phone.*

## Service worker and caching [v1]
- [x] App shell precached (vite-plugin-pwa / Workbox)
  - Evidence (audit-07, M12 `check-sw.mjs`): `apps/web/vite.config.ts` `pwaOptions`; every chunk precached (checked in the build by `apps/web/scripts/check-sw.mjs`).
- [x] API responses for reference data cached in IndexedDB (Dexie), not in the HTTP cache
  - Evidence (audit-07): `apps/web/src/offline/reference.ts` and `cache.ts` read `GET /sync/reference` into Dexie.
- [x] Cache versioned; old caches cleaned on activate
  - Evidence (`b00382e`): `workbox.cleanupOutdatedCaches: true` set explicitly in `vite.config.ts` and pinned by `apps/web/src/pwa/pwaConfig.test.ts` (`pins cleanupOutdatedCaches`); it was only the plugin's default before.
- [x] Authenticated API responses never cached by the service worker in a shared cache
  - Evidence: D-047. `check-sw.mjs` and `pwaConfig.test.ts` forbid `runtimeCaching`; `8143635` adds `Cache-Control: no-store` to every API response (`apps/api/src/common/configure-app.ts`); the connectivity ping uses `cache: 'no-store'` (`16484c2`).
- [x] Offline fallback page for screens that need connectivity, explaining what still works
  - Evidence (audit-07): `apps/web/src/routes/NeedsConnection.tsx`; `7f7fa2d` added a "Try again" button and a still-offline status line.

## Local data [v1]
- [x] Reference data per user: items, project lists (blocks, floors, elements), own project balances, incoming transfers
  - Evidence (audit-07): `GET /sync/reference` (`apps/api/src/sync/sync-reference.service.ts`, `test/sync-reference.e2e-spec.ts`, under 1 s with EXPLAIN) into `apps/web/src/offline/reference.ts`.
- [x] Refreshed on login, on reconnect, on app focus, and periodically; last refresh time shown
  - Evidence (`16484c2`, `ab5b9ee`): a `visibilitychange` to visible syncs and refreshes a stale cache (`OfflineProvider.test.tsx`); `/sync` shows "last updated {{relative}} ({{time}})" in the company zone from `lastRefreshedAt` (`SyncIssues.test.tsx`). Login, boot, `online`, an applying sync and the 5-minute tick refresh as before. The line is hidden when the cache is marked stale after an applied sync; the text is not re-evaluated as time passes (known minor).
- [x] Local data scoped to user and company; cleared on logout and on user switch
  - Evidence (audit-07): `apps/web/src/offline/session.ts` `clearSessionData`; `session.test.ts`. M13 added the install engagement to it (`0d8ccd5`).
- [x] Schema versioned with Dexie migrations
  - Evidence: `apps/web/src/offline/db.ts` (`version(1)`, and the header rule that a new table is a `version(2)` that keeps v1). M13 added no table.
- [x] Offline works the same on desktop and phone (no device gating); users told the app must be opened online once on each device first, in the manual too *(added 2026-12-10, partner feedback)*
  - M8 evidence: there is no device gating in code. Browser `e2e/m8-partner-feedback.spec.ts` (e) runs at desktop 1440x900 (`4952a7a`). Manual chapter 7 says offline works the same on a computer after one online visit on each device (Task 14).
  - M13 evidence (`16484c2`): a failed sign-in with a network error now says "To work offline, open Raseed online and sign in once on this device…" (`auth:login.offlineFirstUse`, en and ar; `Login.test.tsx`).

## Outbox [v1]
- [x] Every offline write is a command `{ id: uuid, type, payload, createdAt, userId, deviceId }`
  - Evidence (audit-07): `apps/web/src/offline/outbox.ts` (D-046); `packages/shared/src/schemas/sync.ts`.
- [x] Commands stored durably before the UI confirms "Saved offline"
  - Evidence (audit-07): the enqueue in `outbox.ts` completes before `MovementEntry.tsx` shows the queued status; `MovementEntry.offline.test.tsx`.
- [x] Local balance adjusted optimistically so the next entry sees the reduced stock
  - Evidence (audit-07): `outbox.ts` and the reference cache adjustment, tested in `MovementEntry.offline.test.tsx`.
- [x] Client blocks obvious over-issue against cached balance
  - Evidence (audit-07): `earlyBalanceCheck` in `outbox.ts`, used by `MovementEntry.tsx` (`sync.test.ts`).
- [x] Commands sent in order; a failure does not block later independent commands unless they depend on it
  - Evidence (audit-07): `apps/web/src/offline/sync.ts` (oldest first, per-command results); `sync.test.ts`.

## Sync protocol [v1]
- [x] `/sync/commands` processes each command idempotently by `clientCommandId` (unique constraint, returns previous result on replay)
  - Evidence: `sync_commands` is the idempotency authority (D-044; `movements.clientCommandId` is deliberately not unique). `apps/api/test/sync.e2e-spec.ts`: a resend returns DUPLICATE with the original results.
- [x] Per-command result returned: accepted, rejected (with stable error code), or retry later
  - Evidence (audit-07): APPLIED, DUPLICATE and REJECTED in `apps/api/src/sync/sync.service.ts`; `sync.e2e-spec.ts`.
- [x] Server remains authoritative; balances recomputed server-side
  - Evidence (audit-07): the sync service applies each command through the ledger service (`sync-command-ledger.service.ts`); the client's cached balance is advice only.
- [x] Rejected commands become visible "sync issues" with reason and options (edit and retry, discard); never silently dropped
  - Evidence (audit-07): `apps/web/src/routes/SyncIssues.tsx`; M13 `4747c76` adds a browser test where the second of two offline issues is rejected with `INSUFFICIENT_STOCK` and shown there.
- [x] Commands from a replaced session wait for re-login, then sync (outbox kept)
  - Evidence (`4747c76`): `e2e/m5-offline.spec.ts` `a session replaced while offline keeps the outbox, and it syncs after signing in again` (two entries queued, session replaced from another device, the notice shown, sign in, both APPLIED).
- [x] Commands for a READ_ONLY subscription are rejected with a clear message and kept for later
  - Evidence (audit-07): `apps/web/src/offline/syncReadOnly.test.ts`.
- [x] Clock skew handled: server records its own `createdAt`; client `occurredAt` validated against back-dating rules
  - Evidence (audit-07): the back-date limit travels in the reference (`sync-reference.service.ts` `backdateLimitDays`) and the server validates `occurredAt` (`sync.service.test.ts`).
- [x] Batch size limits and timeouts; partial batch success handled
  - Evidence (audit-07): batch limits of 50 commands, 1 MB and 2 MB in the shared sync schema (`packages/shared/src/schemas/sync.test.ts`), a 15 s per-command transaction (`COMMAND_TX_TIMEOUT_MS`, now with a matching statement timeout, `8143635`), and per-command results.

## Status and UX [v1]
- [x] Online/offline indicator always visible
  - Evidence (audit-07, `16484c2`, `7f7fa2d`): `apps/web/src/components/SyncIndicator.tsx`. Its `online` is still `navigator.onLine && !offline` with one flag owned by `AuthProvider`; the ping reports into it (below).
- [x] "N movements waiting to sync" counter with a list view
  - Evidence (audit-07): `SyncIndicator.tsx` and the pending list on `/sync` (`SyncIssues.tsx`).
- [x] Manual "Sync now" button
  - Evidence (audit-07): `/sync` (`SyncIssues.tsx`).
- [x] Warning if unsynced data is older than N hours, or before logout with pending commands (logout blocked or explicit discard with confirmation)
  - Evidence (`16484c2`, Ruling M13-f): a warning at over 24 hours, in the indicator and on `/sync` (`SyncIndicator.test.tsx`, `SyncIssues.test.tsx`, silent at 23 h). The sign-out warning is `apps/web/src/components/SignOutButton.tsx` (audit-07). The "24 hours" in the copy is hard-coded; it must change with `UNSYNCED_WARN_MS`.
- [x] `navigator.onLine` not trusted alone; real connectivity checked with a lightweight API ping
  - Evidence (`16484c2`, `7f7fa2d`, Rulings M13-h, T5-a, T5-b): `apps/web/src/offline/connectivity.ts` `pingServer` (`GET /api/health/live`, `no-store`, 4 s timeout). A NETWORK failure while the browser says online, or a 502, 503 or 504, pings; offline mode needs two failed pings about 3 s apart, then re-pings at 15 s, 30 s, 60 s and every 5 minutes; while offline the tick and a return to the app ping, and a 200 calls `reconnect()`. 18 tests in `apps/web/src/auth/checkConnection.test.tsx`, 8 mutations killed. A real `/api/health/live` through the web origin is asserted once in `e2e/m5-offline.spec.ts` (`4747c76`). One known race (N1) is in the close-out.

## Storage and durability
- [x] `navigator.storage.persist()` requested
  - Evidence (audit-07): `apps/web/src/offline/session.ts`.
- [x] Storage quota checked; user warned when near limit
  - Evidence (`16484c2`): `/sync` warns over 80% of `navigator.storage.estimate()` and is silent when `estimate` is missing (`SyncIssues.test.tsx`). The percentage is rounded for display (80.4 shows as 80).
- [x] Outbox survives app updates and service worker updates
  - Evidence (`4747c76`): `e2e/m5-offline.spec.ts` `entries queued before a reload under a new service worker survive and sync`. **Stated judgment:** it unregisters the worker and reloads (the worker registers again), because driving a real second build is out of reach, and it asserts one registered worker, so it cannot prove a different one. The outbox is in IndexedDB, which a worker change does not touch.

## Verify before done
- [ ] Airplane-mode test (spec M5): record 10 movements offline, reconnect, all sync or surface issues; screen recording attached **[owner]**
  - The test half is done: `e2e/m5-offline.spec.ts` `ten movements and a transfer receipt recorded offline sync on reconnect, and the one refused is edited and retried` (M5; passes at the end of M13). **No screen recording is attached**, so the item stays open (final review I5); the recording on a real device is the owner's, with the installed airplane-mode launch (checklist 05).
- [x] Conflict test: two devices issue the last stock offline; one is rejected and shown as a sync issue
  - Evidence (`4747c76`): `e2e/m5-offline.spec.ts` `two storekeepers issue the last stock offline; the second to sync is rejected and shown as a sync issue` (two browser contexts, A APPLIED, B REJECTED with `INSUFFICIENT_STOCK`; 7 of 7 three runs in a row).
- [x] Duplicate send test: same command posted twice creates one movement
  - Evidence: `apps/api/test/sync.e2e-spec.ts` (resend gives `DUPLICATE, DUPLICATE, REJECTED`).
- [x] Session replaced while offline: outbox survives and syncs after re-login
  - Evidence (`4747c76`): as above, `a session replaced while offline keeps the outbox, and it syncs after signing in again`.
- [x] App update with pending outbox: nothing lost
  - Evidence (`4747c76`): the reload-under-a-new-worker test above, with its stated limit. A real two-build update with entries pending is part of the owner's "ship a test update" check (checklist 05).
- [ ] iOS test: close app with pending outbox, reopen next day, sync succeeds **[owner]**
  - A real iPhone, overnight. The outbox is in IndexedDB; whether iOS evicts it is exactly what this checks.
