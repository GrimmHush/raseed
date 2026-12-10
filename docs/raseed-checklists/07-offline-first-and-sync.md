# 07 Offline-First and Sync

Scope in v1: movement entry and transfer receive confirmation work offline. Reports and admin can require connectivity.

## Service worker and caching [v1]
- [ ] App shell precached (vite-plugin-pwa / Workbox)
- [ ] API responses for reference data cached in IndexedDB (Dexie), not in the HTTP cache
- [ ] Cache versioned; old caches cleaned on activate
- [ ] Authenticated API responses never cached by the service worker in a shared cache
- [ ] Offline fallback page for screens that need connectivity, explaining what still works

## Local data [v1]
- [ ] Reference data per user: items, project lists (blocks, floors, elements), own project balances, incoming transfers
- [ ] Refreshed on login, on reconnect, on app focus, and periodically; last refresh time shown
- [ ] Local data scoped to user and company; cleared on logout and on user switch
- [ ] Schema versioned with Dexie migrations
- [ ] Offline works the same on desktop and phone (no device gating); users told the app must be opened online once on each device first, in the manual too *(added 2026-12-10, partner feedback)*
  - M8 evidence: there is no device gating in code. Browser `e2e/m8-partner-feedback.spec.ts` (e) runs at desktop 1440x900 (`4952a7a`). Manual chapter 7 says offline works the same on a computer after one online visit on each device (Task 14). Still open: no in-app message tells users to open the app online once on each device.

## Outbox [v1]
- [ ] Every offline write is a command `{ id: uuid, type, payload, createdAt, userId, deviceId }`
- [ ] Commands stored durably before the UI confirms "Saved offline"
- [ ] Local balance adjusted optimistically so the next entry sees the reduced stock
- [ ] Client blocks obvious over-issue against cached balance
- [ ] Commands sent in order; a failure does not block later independent commands unless they depend on it

## Sync protocol [v1]
- [ ] `/sync/commands` processes each command idempotently by `clientCommandId` (unique constraint, returns previous result on replay)
- [ ] Per-command result returned: accepted, rejected (with stable error code), or retry later
- [ ] Server remains authoritative; balances recomputed server-side
- [ ] Rejected commands become visible "sync issues" with reason and options (edit and retry, discard); never silently dropped
- [ ] Commands from a replaced session wait for re-login, then sync (outbox kept)
- [ ] Commands for a READ_ONLY subscription are rejected with a clear message and kept for later
- [ ] Clock skew handled: server records its own `createdAt`; client `occurredAt` validated against back-dating rules
- [ ] Batch size limits and timeouts; partial batch success handled

## Status and UX [v1]
- [ ] Online/offline indicator always visible
- [ ] "N movements waiting to sync" counter with a list view
- [ ] Manual "Sync now" button
- [ ] Warning if unsynced data is older than N hours, or before logout with pending commands (logout blocked or explicit discard with confirmation)
- [ ] `navigator.onLine` not trusted alone; real connectivity checked with a lightweight API ping

## Storage and durability
- [ ] `navigator.storage.persist()` requested
- [ ] Storage quota checked; user warned when near limit
- [ ] Outbox survives app updates and service worker updates

## Verify before done
- [ ] Airplane-mode test (spec M5): record 10 movements offline, reconnect, all sync or surface issues; screen recording attached
- [ ] Conflict test: two devices issue the last stock offline; one is rejected and shown as a sync issue
- [ ] Duplicate send test: same command posted twice creates one movement
- [ ] Session replaced while offline: outbox survives and syncs after re-login
- [ ] App update with pending outbox: nothing lost
- [ ] iOS test: close app with pending outbox, reopen next day, sync succeeds
