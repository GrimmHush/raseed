# API changelog

Written in M17 (2026-12-16, Task 18; audit 11g, checklist 12 "Changelog of breaking changes"). The API has no `/v1`
and no OpenAPI document (D-127, ruling C8). Its contract is the route inventory, the shared request and response
schemas in `packages/shared/src/schemas/`, and the shared error schema (`packages/shared/src/errors.ts`). This file
records what changed in that contract, release by release, so an older client's behaviour can be worked out.

**How clients are kept compatible (D-103).** The API answers every request with
`X-Raseed-Min-Client: <MIN_CLIENT_LEVEL>`; the web compares it with its own `CLIENT_LEVEL`
(`packages/shared/src/client-level.ts`, read in `apps/web/src/api/client.ts`), and a client whose level is lower asks
the user to update. No request is ever refused for its level. A **breaking** change (one an installed PWA would
misread) bumps `CLIENT_LEVEL`, and `MIN_CLIENT_LEVEL` is raised on the API only after the web release is live. An
**additive** change (a new route, a new optional field, a new key in an answer, a new error code) does not bump it:
the web reads error bodies leniently (D-127, FR-M5) and types most answers without parsing them, so an added key is
ignored.

**Two answers are parsed strictly by the web**, so a new key in them is a breaking change for an installed client
(bump `CLIENT_LEVEL`, or loosen the schema in one release and add the key in a later one):
- `GET /public/plans`: each plan through `billingPlanSchema` (`apps/web/src/api/publicPlans.ts`);
- `GET /legal/status`: `legalStatusSchema` (`apps/web/src/api/legal.ts`).

The sync answer is parsed with `syncResponseSchema`, which is not strict.

**Error codes are append-only** (`docs/AGENT-HANDOVER.md` §4). Each code's statuses are in `ERROR_HTTP_STATUS` and in
the generated `docs/ERROR-CODES.md`.

Routes are written without the `/api` prefix the web origin adds.

---

## Client level 2 (current; set in M14)

### A new asset and an assignment are made once (D-246)

`CLIENT_LEVEL` stays 2. No migration.

- `POST /assets` and `POST /assets/:id/assign` take an optional `clientCommandId`, which becomes the id of the asset or the assignment. Sent again, it is answered
  200 with that row as it is now, and nothing is written. An id that another company, or another asset's assignment, has is 409 `SYNC_ID_CONFLICT`.
- An API from before this ignores the field and behaves as it did.

### A refused custom field in a sync answer (D-245)

`CLIENT_LEVEL` stays 2: an installed web app reads the new shape, and could not read the old one.

- `POST /sync/commands`: a result refused with `CUSTOM_FIELD_INVALID` carries its `{ key, reason }` list in `details.fields`, as the online
  endpoints do. It was in `fields`, which holds only `{ path, code }`.

### Purchases by supplier (D-242)

`CLIENT_LEVEL` stays 2.

- New report `GET /reports/PURCHASES` (and `.pdf`, `.xlsx`): `from` and `to` required, `projectId` optional; accountant, stores manager, management.
  `receipts` counts receipt lines, one per item received.
- New route `GET /movements/suppliers?projectId=`, answering `{ suppliers: string[] }`; storekeeper, stores manager.

### All movements in one list (D-241)

`CLIENT_LEVEL` stays 2.

- New route `GET /movements`, every role: `projectId`, `itemId`, `type`, `from`, `to`, `cursor` and `limit` (1–100, 50 when left out). It answers
  `{ rows, nextCursor }`, newest first.
- A `cursor` whose date is outside years 1 to 9999 is 422 `VALIDATION_FAILED` here and on the item card, `/transfers` and `/edit-requests`, which answered 500.
  So is one whose id is no uuid on `/transfers`, `/edit-requests` and `/catalog/items`.

### Printed notes (D-244)

`CLIENT_LEVEL` stays 2.

- New routes `GET /movements/:id/note.pdf` (a receipt or an issue, with every line of its entry; 404 for any other type) and `GET /transfers/:id/note.pdf`.
  Every role that may read the entry; refused in read-only mode, and under the export rate limit.
- New audit action `NOTE_EXPORTED`.
- `GET /movements`: a row gains `documentId` (the entry of several items it is a line of, or null).
- `GET /search`: a `q` of exactly eight hexadecimal characters also finds receipts, issues and transfers by the reference on their note, before the ordinary
  results, so `transfers` and `movements` can then hold up to ten rows each. Their rows gain `reference` (null unless found by it), a movement also gains
  `voided`, and `docNo` may be null. An installed older client shows such a row without its number.

### Stock counts (D-243)

`CLIENT_LEVEL` stays 2. No existing route changes its shape.

- New routes: `GET` and `POST /stock-counts`; `GET /stock-counts/:id`, `/:id/review`, `/:id/sheet.pdf` and `/:id/sheet.xlsx`; `POST /stock-counts/:id/items`;
  `PATCH /stock-counts/:id/lines`; `POST /stock-counts/:id/post` (`{ reviewKey }`) and `POST /stock-counts/:id/cancel`.
- New codes, all 409: `STOCK_COUNT_ALREADY_OPEN`, `STOCK_COUNT_CLOSED`, `STOCK_COUNT_CHANGED`.
- A saved line may carry `countedAgoMs`, how long ago it was counted; left out, it was counted just now. The save may carry `sentAt`, when it was sent in
  the server's time, worked out from the `serverTime` in the answers of `GET /stock-counts/:id` and of a save.
- New code `SERVER_BUSY` (503), on every route: the request waited too long for others to finish and wrote nothing. Send it again. It was 500
  `INTERNAL`. `POST /sync/commands` answers it when the first command waited too long for a lock; that command was left without a result before.
- `STALE_WRITE` on the lines route: `details.current` is a list of lines. `INSUFFICIENT_STOCK` on the post route: `details` is
  `{ projectId, items: [{ itemId, itemCode }] }`.

### Several items on one receipt or issue (D-240)

`CLIENT_LEVEL` stays 2. Release the API before the web.

- New routes `POST /movements/receipts` and `POST /movements/issues` (STOREKEEPER, STORES_MANAGER): the fields of the single entry, with `lines` (1 to 50,
  each item once) holding `itemId`, `qty` and, on a receipt, `unitPrice` and `expiryDate`. They answer 201 `{ id, movements }`, or 200 in the same shape
  for a replayed `clientCommandId`.
- `POST /sync/commands` accepts the types `RECEIPT_LINES` and `ISSUE_LINES`; `resultId` is the document's id.
- Ids in movement and transfer writes are taken in any letter case and answered in lower case. A `clientCommandId` or sync command `id` is one command in
  any case; the sync answer echoes it as it was sent. The same item twice on `POST /transfers`, once in capitals, is 422 (it was 500).
- Movement answers gain `documentId`, null for a single entry.
- A refusal caused by one line carries `details.line`, its index as sent. An item sent twice is 422 `VALIDATION_FAILED` at `lines.N.itemId`.

### Restore a project, receive the rest of a transfer (D-238, D-239)

`CLIENT_LEVEL` stays 2.

- New route `POST /projects/:id/restore` (MANAGEMENT): 201 with the project. 409 `PROJECT_NOT_ARCHIVED` (new), `PLAN_PROJECT_LIMIT`, `SEAT_LIMIT` or
  `NEXT_PAYMENT_LIMIT`.
- New route `POST /transfers/:id/receive-rest` (STOREKEEPER, STORES_MANAGER): `{ occurredAt, lines: [{ lineId, qty, missingQty? }], clientCommandId? }`. 201 with the
  transfer, 200 on a replay. 409 `TRANSFER_NOT_SHORT` (new, `{ status }`) or `TRANSFER_LINES_MISMATCH`; 422 on `lines.N.qty` above what is missing, or
  when `missingQty` is no longer what is missing, or on `occurredAt` before the first receipt.
- A transfer's view gains `canReceiveRest` and `toArchived`, also in `GET /sync/reference`.
- New audit actions `PROJECT_RESTORED` and `TRANSFER_REST_RECEIVED`.

### Item details and filters (D-237)

`CLIENT_LEVEL` stays 2.

- `GET /catalog/items?belowMin=true`: only items at or below their minimum in an active project the caller reaches.
- `PATCH /catalog/items/:id`: `dimensions`, `pcsPerBox`, `m2PerBox`, `imageUrl` and `notes` take `null`, which clears them; a blank `dimensions` or `notes` does too.

### Six slips caught (D-236)

`CLIENT_LEVEL` stays 2.

- New code `VALUE_TOO_LARGE` (422, `{ projectId, itemId }`): a movement whose figures, or the item's after it, are more than can be stored.
- A movement's or a dispatched line's `qty` has at most 9 digits before the point (it was 15). `occurredAt`, an asset's `issuedAt` and `returnedAt`, and a transfer's `occurredAt` refuse a date before 2000.
- `POST /assets/assignments/:id/return`: 422 on `returnedAt` when it is before the day of `issuedAt`.
- NUL and lone surrogates are dropped from every validated string, passwords excepted.

### M37: item codes and same names (D-235, `release-2027-01-01`)

`CLIENT_LEVEL` stays 2.

- New, STORES_MANAGER: `GET /catalog/items/code-suggestion?categoryId=` `{ code }`, and `GET /catalog/items/same-name?nameEn=&nameAr=&excludeId=` `{ items }` (at most 5).
- `GET` and `PATCH /company`: `autoItemCodes`. New: `PATCH /company/item-codes` `{ autoItemCodes }`, MANAGEMENT and STORES_MANAGER, for that setting alone.
- `POST /imports`, `ITEMS`: `DUPLICATE_NAME` warnings, with `detail.itemCode` or `detail.firstRow`. With `autoItemCodes` on, a blank code is made. Rows with a blank code that were imported before are `ALREADY_IMPORTED`.

### M35: extra seats in the trial, and what is in use (D-233, `release-2026-12-27`)

`CLIENT_LEVEL` stays 2.

- New: `PUT /billing/extra-seats` `{ projectId, extraSeats }` (0 to 500, as `PATCH /projects/:id` now takes too; it was 100), MANAGEMENT, by the rules of `PUT /billing/extra-projects`: more is free only in the trial; fewer in every status, read-only included, while the seats are not in use.
- New code `EXTRA_SEATS_IN_USE` (409, `{ projectId, used, total }`). `PATCH /projects/:id` answers it, instead of `SEAT_LIMIT`, when `extraSeats` is lowered too far.
- `POST /billing/paddle/change` and `/change/preview`: `FEWER_SEATS` and `FEWER_PROJECTS` that do not fit answer `EXTRA_SEATS_IN_USE` or `EXTRA_PROJECTS_IN_USE`, no longer `PLAN_DOWNGRADE_BLOCKED`.
- `POST /users/:id/deactivate` is allowed while the company is read-only or cancelled.

### M35: extra projects a larger plan includes (D-231, `release-2026-12-26.5`)

`CLIENT_LEVEL` stays 2.

- `POST /billing/paddle/change` and `/change/preview`: `PLAN` takes an optional `extraProjects`, how many there are from the next payment. Left out, that number stays as it is.

### M35: when a change starts (D-229, released 2026-12-26 as `.2`)

`CLIENT_LEVEL` stays 2: an installed client that sends no `when` starts a larger plan, seats and projects now, as before.

- `POST /billing/paddle/change` and `/change/preview`: `PLAN`, `EXTRA_SEATS` and `EXTRA_PROJECTS` take an optional `when` (`NOW`, the default, or
  `RENEWAL`). New kinds: `FEWER_SEATS`, `FEWER_PROJECTS` and `KEEP` (takes back all that waits). A smaller plan is accepted here and starts with the
  next payment. Another billing period now always does; before, monthly to annual was charged at once.
- `GET /billing/summary`: `paddle.subscription` gains `next`: what the company has from its next payment, or null.
- `POST /billing/plan`, `PUT /billing/extra-projects` and the project's seats refuse a lower number on a card subscription:
  `BILLING_ACTION_UNAVAILABLE`, reason `AT_RENEWAL`. An installed client shows its general message until it updates.
- Reasons: `AT_RENEWAL` and `NO_CHANGE` are new; `USE_DOWNGRADE` and `INTERVAL_AT_RENEWAL` are no longer sent.
- New error code `NEXT_PAYMENT_LIMIT` (409): a new project or user would not fit the smaller plan that is waiting.

### M35: monthly and annual billing (D-227, released 2026-12-26)

`CLIENT_LEVEL` stays 2.

- `POST /billing/paddle/change` and `/change/preview`: `PLAN` takes an optional `interval`. Left out, the billing period stays as it is.
- The preview gains an optional `atRenewal`: nothing is charged today, and the change starts at `nextBilledAt`.
- `GET /billing/summary`: `paddle.subscription` gains `nextInterval`, or null.
- `BILLING_ACTION_UNAVAILABLE` gains the reason `INTERVAL_AT_RENEWAL`.

### M35: which urgent alerts are new (D-223, not released)

`CLIENT_LEVEL` stays 2.

- `GET /alerts`, with or without `only=counts`: gains `urgent`, one short opaque id per urgent alert, the same on every read.

### M34: answers to edit requests (D-219, not released)

`CLIENT_LEVEL` stays 2: all additive.

- `POST /edit-requests/seen` (new, storekeeper, 204): marks the caller's own answered requests as read. Allowed read-only.
- `GET /edit-requests`: a row gains `decisionNew`.
- `GET /billing/summary`: `paddle` gains `card` (`type`, `last4`) or null (D-221).
- `GET /alerts`: a new `type`, `EDIT_REQUESTS_DECIDED`, for storekeepers. An installed client counts it as one to check.
- `GET /items/:id/card`: `order` (`asc`, the default, or `desc`); a row gains `reason`, `returnReason` and `returnNote` (D-222).
- `GET /company`: gains `currencyLocked` (D-222).
- `GET /reports/STOCK_ON_HAND` and `STOCK_VALUATION`: `avgCost` and `value` are null for stock with no price yet, with a line in
  `notes` (D-222). Both could already be null in a report row.

### M29: smaller answers (D-210, not released)

`CLIENT_LEVEL` stays 2. Keys are removed, which this file otherwise treats with care: the web source at the tags
`release-2026-12-13` to `release-2026-12-23.5` was searched, and no installed client needs one of them.

- `GET /catalog/items`: a row is `id, code, nameEn, nameAr, unit, tracksExpiry, active` (`itemSummarySchema`). The item's own
  routes are unchanged.
- `GET /items/:id/card`: rows lose `createdAt`, `createdById`, `replacedBy`.
- `GET /reports/:id`: rows lose `nameEn` and `nameAr`. An installed client falls back to `name`.
- `GET /sync/reference`: `items[]` lose `customFields`. An installed client stores `undefined`, which nothing offline reads.
- `GET /edit-requests` and the answers of its writes lose `decidedAt`, `voidMovementId`, `replacementMovementId`, and in
  `movement` `projectId`, `itemId`, `createdAt`, `voided`, `docNo`.
- New, optional: `GET /alerts?only=counts` (an empty `alerts`, the usual `counts`) and
  `GET /reports/STOCK_ON_HAND?only=quantities` (rows of `itemId` and `qty`, no columns or totals).

### The failed-renewal email and the ended subscription (D-208, `release-2026-12-23.5`)

Additive only; `CLIENT_LEVEL` stays 2.

- `GET /billing/summary` answers a new key, `paddle.ended` (boolean): the card subscription that paid for this period is over
  at Paddle. The web types this answer without parsing it, so an installed client ignores the key.
- `POST /billing/cancel/undo` is then refused `409 BILLING_ACTION_UNAVAILABLE { reason: 'SUBSCRIPTION_ENDED' }`. An installed
  client shows its general message for a reason it does not know.
- `POST /jobs/billing-sweep` (the cron job) also sends the failed-renewal email. Its answer is unchanged.

### The Paystack removal (D-205, pull request #72, not released)

`CLIENT_LEVEL` stays 2: no installed client calls what is gone.

- `POST /billing/webhooks/paystack` answers `404`, like any provider name the API does not know.
- The job `paystack-reconcile` is gone from the jobs the API accepts; the daily payment check is Paddle's.

### M27 (branch `m27-owner-answers`, pull request #61, not released; D-198)

Additive only; `CLIENT_LEVEL` stays 2. No route added or removed; no error code added.

- `POST /users` answers a new key, `invited` (boolean): true when the new user has an email and an email provider is
  configured, so a set-password link was emailed after the commit. `temporaryPassword` is still answered in every case
  (plan ruling 8). The web types this answer without parsing it, so an installed client ignores the key.
  `createdUserSchema` (strict, used by the API tests) gains it.
- `POST /auth/reset-password` also accepts an invite link's token (the same `password_reset_tokens` row kind, 72 hours
  instead of 30 minutes). The request and the answers are unchanged; a lapsed or used invite answers
  `400 RESET_LINK_INVALID` as a reset link does.
- `POST /jobs/billing-sweep` (the cron job) also sends maintenance and payment-failed emails, and reads the payment
  provider's transaction list once per call. Its answer is unchanged.

### M26 (branch `m26-help-and-growth`, pull request #57, not released; D-197)

Additive only; `CLIENT_LEVEL` stays 2. `GET /legal/status` is unchanged (installed clients parse it strictly).

- `POST /auth/signup` accepts an optional `signupSource`, one of `SEARCH`, `SOCIAL`, `REFERRAL`, `SALES`, `OTHER`
  (`SIGNUP_SOURCES`, `signupSchema` in `@raseed/shared`). Absent means none (stored as null); any other value is
  `422 VALIDATION_FAILED` with `details.fields` naming `signupSource`. An older client that does not send it is
  unaffected.
- `GET /me` gains `maintenance`: `{ startsAt, endsAt }` (both ISO 8601 instants, UTC) while a planned-maintenance
  window is announced and not over, otherwise `null`. It is set by the API's `MAINTENANCE_STARTS_AT` and
  `MAINTENANCE_ENDS_AT` (both or neither). Installed clients read `/me` loosely, so the extra key is ignored by them.
- `GET /platform/metrics` (platform admin realm), each week of `weeks` gains four keys. `platformMetricsWeekSchema` is
  strict, but it constrains only the API's output and its tests; the console never parses the answer. An old console
  works with the new API (it ignores the extra keys), and the new console reads the four keys defensively, so against
  an API without them the Metrics page shows zeros and dashes. Release the API first, then the web (`docs/DEPLOY-RAILWAY.md`
  section 5).
  - `signupsBySource`: a strict object `{ SEARCH, SOCIAL, REFERRAL, SALES, OTHER, UNKNOWN }`, each a non-negative
    integer, every key always present. It splits the week's `signups`; `UNKNOWN` is the companies that gave none
    (including every company that signed up before M26).
  - `syncApplied` and `syncRejected`: non-negative integers, or `null` when no company has a rollup row for the week
    (as `movementsViaQueue`). Offline-queue commands the server applied and refused, summed over the companies.
    Duplicates and `SUBSCRIPTION_READ_ONLY` rejections are not counted.
  - `syncIssueRate`: `syncRejected / (syncApplied + syncRejected)`, a number in 0 to 1, or `null` when neither
    happened.
- No new route, error code or audit action.

### M23-b (branch `m23b-global-search`, not released)

Additive only; `CLIENT_LEVEL` stays 2.

- New route `GET /search?q=`, for MANAGEMENT and STORES_MANAGER (an ACCOUNTANT or STOREKEEPER gets 403). `q` is trimmed,
  then 2 to 100 characters; a missing, shorter or longer `q` is `422 VALIDATION_FAILED` with `details.fields` naming
  `q`. Other query keys are ignored.
- The answer is `{ items, transfers, movements }`, each group at most 5 rows:
  - `items`: `{ id, code, nameEn, nameAr, active }` (either name may be null), whose code or either name contains the
    term under the Arabic search fold, code matches starting with the term first, then by code; inactive items are
    included. A term that folds to nothing (only tatweel, say) gives `items: []`.
  - `transfers`: `{ id, docNo, status, fromProjectName, toProjectName, day }`, whose document number starts with the
    term in any case, newest dispatch first.
  - `movements`: `{ id, docNo, type, itemId, itemCode, itemNameEn, itemNameAr, projectId, projectName, day }`, whose
    document number starts with the term in any case, newest first; voided rows, VOID rows and a transfer's own
    movements are left out. `day` is the company's calendar day.
- Schemas: `globalSearchQuerySchema` and `globalSearchResponseSchema` in `@raseed/shared`.

### M23 (branch `m23-tables-and-lists`, not released)

Additive only; `CLIENT_LEVEL` stays 2.

- `GET /imports` accepts the opt-in `limit` (1 to 100) and `cursor` (D-129); with either it answers
  `{ imports, nextCursor }`, newest first by `(createdAt, id)`; with neither, the bare array of the 50 newest as before.
  A malformed cursor is `422 VALIDATION_FAILED` on `cursor`. Roles are unchanged (STORES_MANAGER).
- `GET /dashboard` accepts optional `from` and `to` (company days, `YYYY-MM-DD`, both or neither, `from` not after
  `to`) for the movers window; the answer gains `moversFrom` and `moversTo`, the first and last company day it used
  (the `to` day is included whole). With neither key the answer is as before (the last 30 company days, today
  included) plus the two echoed days. Only the movers use the window; the stock value, value by project, in-transit
  value and open-alert figures stay "now" figures. One day without the other, `from` after `to` or an impossible day
  is `422 VALIDATION_FAILED` with `details.fields`. Roles are unchanged (MANAGEMENT and STORES_MANAGER).

### M19 (branch `m19-checklists-23-24`, not released)

Additive only; `CLIENT_LEVEL` stays 2. No new route, error code, request or response schema.

**New audit `action` values** (plain strings: neither `audit_logs.action` nor `platform_audit_logs.action` has a
CHECK, the platform list schema is `action: z.string()`, and the web labels fall back to the raw code, so an older web
or a rolled-back API shows the code and nothing fails):
- `GET /audit-logs` (tenant audit list, and the audit report) can return `SUBSCRIPTION_OVERRIDDEN`, written by the
  operator CLI `billing:override` (D-180). Its `after` holds the changed subscription columns plus
  `{ via: 'cli', ops }`, never the operator's reason or name (amendment A3). Labelled en+ar in `settings.json` and
  `report-labels.ts`.
- `GET /platform/audit` can return five new values (appended to `PLATFORM_AUDIT_ACTIONS`): `SUBSCRIPTION_OVERRIDDEN`
  (`details`: `via`, `by`, `reason`, `ops`, `voidedInvoices`), `PLATFORM_ADMIN_CREATED`, `BILLING_EXPORT_SERVED`,
  `PERSONAL_DATA_EXPORTED` and `VALUATION_RECOMPUTED` (D-181; `details` hold ids and counts only). All five come from
  operator CLIs, never from a route.
- **`INVOICE_VOIDED` gains the `after.reason` value `OVERRIDDEN`:** `billing:override` voids the company's open
  invoices on a plan or period change (never on a trial change). A new value, not a new action.

**Changed behaviour of existing routes**
- `GET /legal/terms` (the version list) now sends `Cache-Control: public, max-age=60`, like `GET /legal/terms/current/meta`;
  before it was the API's default `no-store`. `GET /legal/terms/current` and `GET /legal/terms/:version` stay `no-store`
  (D-183).
- The invoice PDF (`GET /billing/invoices/:id.pdf`) carries a new notes line above the VAT
  note: en "Issued by Raseed Stock, info@raseedstock.com", ar draft «صادرة عن رصيد، info@raseedstock.com» (`report-labels.ts`
  `invoice.issuedBy`; D-179, ruling R2). The answer's type and headers are unchanged.
- The billing refund CLI (`billing:refund`) counts unused months only to the end of the paid period, never into time
  granted by `billing:override` (D-180, amending D-162). Not a route; listed because it changes a refund amount an
  operator may quote.

### M18 (branch `m18-checklists-19-22`, not released)

Additive only; `CLIENT_LEVEL` stays 2.

**New routes**
- `GET /platform/metrics` (platform admin realm only; a tenant token or none is 401): query `?weeks=1..26`, default 12
  (`platformMetricsQuerySchema`; anything else is 422 `VALIDATION_FAILED`). It answers `platformMetricsSchema`
  (`packages/shared/src/schemas/platform.ts`): one row per week, oldest first, the last being the week in progress, with the signup cohort (`signups`,
  `activated`, `activationPending`, `activationRate`, `paid`, `trialToPaidRate`, `medianHoursToFirstMovement`), the
  rollup's activity numbers, MRR at list price and its movement, and the cancel reason counts. Counts, codes and
  ratios only, never a company id or name; it writes no platform audit row (owner answer O1, D-172). Definitions are
  in `docs/analytics-events.md`.

**Changed behaviour of existing routes**
- A tenant transaction on these 17 routes is re-run once on a deadlock instead of answering 500 (`@RetryOnDeadlock()`,
  D-171, amending D-157's "not retried" list): `POST /billing/checkout`, `/billing/upgrade`, `/billing/extra-seats`,
  `/billing/extra-projects`, `PUT /billing/extra-projects`, `POST /billing/plan`, `/billing/cancel`,
  `/billing/cancel/undo`, `/billing/export-request`, `POST /projects`, `PATCH /projects/:id`,
  `POST /projects/:id/archive`, `POST /users`, `POST /users/:id/deactivate`, `/users/:id/reactivate`,
  `PATCH /company` and `POST /custom-fields`. A second deadlock still answers 500. The answer is the committed
  attempt's: `POST /users` answers the temporary password that was stored, and the cancellation email goes once.
- `POST /billing/cancel/undo` is refused `BILLING_ACTION_UNAVAILABLE { reason: 'REFUND_ENDED_ACCESS' }` (409) when the
  scheduled cancel is one a refund ended access with: a `billing:refund` run with `--end-access now` or `month-end`
  recorded at or after the cancel's date (owner answer O4, D-166). A new `details.reason` value, not a new code; an
  older client shows the generic billing-unavailable message. A renewal checkout stays allowed.
- A paid renewal now clears `subscription.cancelledAt` as well as `cancelsAt` (the billing summary and the platform
  company detail read `null` after it; D-166).
- `POST /billing/cancel` accepts two optional body keys (owner answer O7, D-168): `reason`, one of `TOO_EXPENSIVE`,
  `MISSING_FEATURE`, `TOO_HARD`, `PROJECT_FINISHED`, `SWITCHED_TOOL`, `OTHER` (`CANCEL_REASONS`), and `note`, trimmed,
  1 to 300 characters. The body stays strict, so an unknown reason, a longer or blank note, or any other key is 422
  `VALIDATION_FAILED`; an older client's `{ confirm: true }` still cancels. Both are stored in the
  SUBSCRIPTION_CANCELLED audit row's `after`, only when given. The answer is unchanged (the billing summary); after the
  cancel commits, each active manager with an email gets a cancellation email in their own language, and the answer
  waits for that send (a failed send does not change it).
- `GET /dashboard` answers a new key, `setup` (`DashboardSetup` in `packages/shared/src/schemas/report.ts`; D-173):
  `companySaved` (boolean), `projects` (0 or 1), `users` (active, 0 to 2), `items` (0 or 1), `firstReceipt` (boolean:
  a RECEIPT that is not voided) and `storekeeperMovements` (the company's storekeepers together, `activationMovementWhere` unwindowed,
  capped at `ACTIVATION.movements`). An added key: an older client ignores it, and the new web shows no checklist when
  it is missing. Roles unchanged (MANAGEMENT and STORES_MANAGER).
- **Job route:** `POST /jobs/:job` accepts the new job name `metrics-rollup` (`JOB_NAMES`; called by the cron on its
  00 UTC run; D-170). It writes the count-only `company_activity_weeks` and `company_milestones` rows and answers the
  usual job result (`findings` always 0). Not a client route.

### M17 (branch `m17-carryover`, not released)

Additive only; `CLIENT_LEVEL` stays 2.

**New routes**
- `POST /billing/cancel/undo` (MANAGEMENT, empty strict body, 200 with the billing summary): undoes a scheduled
  cancel while `now < cancelsAt`; otherwise `BILLING_ACTION_UNAVAILABLE { reason: 'CANCEL_NOT_SCHEDULED' }`. Once
  `cancelsAt` has passed, the company is CANCELLED and the read-only gate answers 403 `SUBSCRIPTION_READ_ONLY` first
  (D-148).
- `GET /legal/status` (any tenant role; **reshaped in M17c, see below**): `legalStatusSchema` `{ current, accepted, noticeFrom, effectiveFrom,
  mustAccept, material }` (`packages/shared/src/legal.ts`). While no version is published (`LEGAL_VERSIONS` is null, as
  shipped), nothing is due (D-151).
- `POST /company/terms-acceptance` (**removed in M17c, see below**; MANAGEMENT, allowed while read-only, 200 with the new status): body
  `termsAcceptanceSchema` (the versions, `authority: true`, `capacity` 2 to 80 characters). 409 `TERMS_NOT_PUBLISHED`
  while nothing is published; 422 `TERMS_NOT_ACCEPTED` for a stale version (D-151).

**Changed behaviour of existing routes**
- `POST /billing/cancel` on an ACTIVE company with paid time left schedules the end at `periodEndsAt` and keeps it
  ACTIVE (`cancelsAt` set); TRIALING, GRACE and READ_ONLY still cancel at once. A second cancel while scheduled is
  `ALREADY_CANCELLED` (D-148, amending D-051).
- Upgrade, extra-seat and extra-project quotes and purchases are refused `BILLING_ACTION_UNAVAILABLE` with the new
  reasons `CANCEL_SCHEDULED` (a cancel is scheduled) and `RENEWAL_PENDING` (a paid early renewal has not started),
  checked in that order (D-148, D-150). New `details.reason` values, not new codes.
- `POST /billing/export-request` is also allowed for a READ_ONLY company (before: CANCELLED only); one export per lapse
  (D-149).
- `POST /users` without `locale` creates the user in the creating manager's stored language (before: the column
  default `ar`) (D-153).
- `PATCH /users/:id`: an email change now answers `reauthRequired: true` and ends that user's sessions
  (`SESSION_REPLACED` on their old token) (D-153).
- `PATCH /users/:id` (an email, phone or name change, or `active: true`), `POST /users/:id/reactivate` and
  `POST /users/:id/reset-password` on a de-identified user: 409 `USER_DE_IDENTIFIED` (D-153).
- A tenant transaction on the webhook, `POST /billing/invoices/:id/pay`, `POST /platform/companies/:id/payments`,
  `POST /platform/companies/:id/setup-fee` and `PATCH /users/:id` is re-run once on a deadlock instead of answering
  500 (D-157).
- `PUT /items/:itemId/project-settings`: `version` values now come from a global sequence, so they jump in steps
  (D-156). Still an opaque precondition (D-128).
- An import file whose hidden template-version cell is not the current version is refused 422
  `IMPORT_TEMPLATE_MISMATCH { version, expected }`, before the column checks (D-158).

**New keys in answers**
- Billing summary: `subscription.cancelsAt` (ISO or null).
- Platform company row: `cancelsAt` (ISO or null).
- `GET /users` rows: `deIdentified` (boolean; optional in `userSchema`, which the create and change answers share).
- Import job (`ImportJobDto`): `planned { create, update, skip }`; absent from the list item.

**New error codes**: `TERMS_NOT_PUBLISHED` (409; removed again in M17c), `USER_DE_IDENTIFIED` (409).

**Job route:** `POST /jobs/:job` accepts the new job name `terms-notice` (`JOB_NAMES`; called by the cron after
`billing-sweep`; sends nothing while no terms version is published; M17c).

**Audit actions** (read in the audit log, not a route contract): `SUBSCRIPTION_CANCEL_UNDONE`.

**M17b (branch `m17b-owner-rulings`, owner answers of 2026-12-16).** Not additive for `GET /legal/status`: it gains a
required field under the web's strict parse (below), which by the rule above is breaking for an installed client.
`CLIENT_LEVEL` stays 2 only because M17 and M17b ship in the same release, with the web and the API deployed together:
no released web build parses `/legal/status` yet (it arrives with M17). If M17 is released alone first, bump
`CLIENT_LEVEL` or loosen `legalStatusSchema` before releasing M17b.
- **`effectiveFrom` in `GET /legal/status` changed meaning (D-160).** For a material change it is now the first paid
  period boundary at or after `max(termsEffectiveFrom, the end of what the company paid for before the notice)`, for
  both intervals (before: monthly companies took `termsEffectiveFrom` itself, annual ones the first boundary at or
  after it). A minor change still gives `termsEffectiveFrom`. This change of meaning alone keeps the shape; the new
  `cancelsAt` key (last item) does not. A refund recorded by `billing:refund-unused` (now `billing:refund`, M17c) cuts the covered end.
- **No new route for refunds.** The refund is a CLI, `billing:refund-unused` (renamed `billing:refund` in M17c; it was `apps/api/scripts/billing-refund-unused.ts`,
  `pnpm --filter @raseed/api billing:refund-unused`; flags `--company`, `--reason`, `--execute`, `--expect-kes`,
  `--paystack-ref`; D-159). It shows through existing routes: `periodEndsAt` and `cancelsAt` in the billing summary
  move to the cutoff, and open invoices are voided with reason `REFUNDED`.
- **Audit action:** `SUBSCRIPTION_REFUND_RECORDED` (null actor).
- **Copy only:** `billing.refundRule`, `billing.cancel.warning`, the decline dialog and the Terms-change email state
  the new refund rule (D-159).
- **`GET /legal/status` gains a required field, `cancelsAt`** (`legalStatusSchema`): an ISO string while a cancel is
  scheduled and not yet effective, otherwise null. The web parses this answer strictly, so this is safe only because
  M17 and M17b ship in the same release, with the web and the API deployed together (see the condition above).

### M17c (branch `m17b-owner-rulings`, owner answers of 2026-12-16; D-161, D-162)

`CLIENT_LEVEL` stays 2 on the same condition as M17b: M17, M17b and M17c ship in one release, with the web and the API
deployed together. `GET /legal/status` is parsed strictly by the web and is reshaped, and a route the M17 web calls is
removed, so an M17 or M17b web build against this API (or the reverse) breaks the terms banner. If M17 or M17b is
released alone first, bump `CLIENT_LEVEL` or loosen `legalStatusSchema` first.

**Removed**
- `POST /company/terms-acceptance` and the error code `TERMS_NOT_PUBLISHED` (409). Terms are accepted by continued
  use; nothing is asked or gated (D-161). `TERMS_NOT_ACCEPTED` stays, for signup without the checkbox. Error codes
  are append-only, but nothing can answer `TERMS_NOT_PUBLISHED` now; it is gone from the shared map and `errors.json`.
- The old `LegalStatus` keys `accepted`, `noticeFrom`, `effectiveFrom`, `mustAccept`, `material`.

**Reshaped**
- `GET /legal/status` (any tenant role): `{ current, effectiveAt, bannerFrom, bannerUntil, dismissed, cancelsAt }`
  (`legalStatusSchema`, strict). `current` is the latest published version's label, or null while none is (dormant,
  and then the four terms fields are null and `dismissed` is false). The window is `publishedAt` to `effectiveAt` +
  14 days; `dismissed` is the caller's own dismissal of `current`; `cancelsAt` is answered while dormant too.

**New routes**
- `GET /legal/terms` (public): `{ versions: [{ version, publishedAt, effectiveAt, isMaterial }] }`, newest first, no
  texts; `{ versions: [] }` while dormant.
- `GET /legal/terms/current` (public): `{ current: TermsVersion | null }`, with the summaries and bodies in both
  languages.
- `GET /legal/terms/current/meta` (public, `Cache-Control: public, max-age=60`): `{ current: { version, publishedAt,
  effectiveAt, isMaterial } | null }`, all the signup form needs.
- `GET /legal/terms/:version` (public): one version, or 404 `NOT_FOUND` for an unknown or malformed label.
- `POST /legal/banner-seen` and `POST /legal/banner-dismiss` (MANAGEMENT, no body, 204, allowed while read-only): the
  server takes the latest version; a no-op outside the banner window. Seen counts an impression; dismiss keeps the
  first dismissal.
- `POST /webhooks/resend` (public, never throttled; Svix signature; 404 while `RESEND_WEBHOOK_SECRET` is unset; 401
  `WEBHOOK_SIGNATURE_INVALID` on a bad signature): sets a terms email's delivery status by Resend's `email_id`; any
  other event or unknown id is 200 and dropped.

**Changed behaviour of existing routes**
- Every authenticated tenant request may write one `terms_acceptances` row (method `CONTINUED_USE`) at a user's first
  request on or after a version's `effectiveAt`. It never changes a response.
- `POST /auth/signup` with `acceptTerms` and the version: the checkbox is required only while a version is published,
  and the version is the latest published one. A stale version or a missing tick is 422 `TERMS_NOT_ACCEPTED`.

**New keys in answers**
- `tenant:delete billing-export`: `refunds` (every `payment_refunds` column); the format stays
  `raseed-billing-export/1`.
- `GET /platform/companies/:id`: each `payments[]` row gains `refundedKes` (strict schema; 0 when none).

**Operator CLIs (not routes)**
- `legal:publish` (`apps/api/scripts/legal-publish.ts`; `docs/runbooks/legal-publish.md`): `--version --effective-at
  now|YYYY-MM-DD|instant --material --summary-en --summary-ar --body-en-file --body-ar-file [--by] [--execute]`.
- `billing:refund` (replaces `billing:refund-unused`; `docs/runbooks/refunds.md`): `--company [--payment] --reason
  [--amount-kes --note] [--override-note] [--end-access now|month-end|period-end|none] [--execute --expect-kes
  --paystack-ref --by]`. Reasons are `TERMS_CHANGE` (was `TERMS_OBJECTION`), `FORGOT_TO_CANCEL`, `WRONG_PLAN`,
  `NOT_AS_PROMISED`.
- `privacy:anonymise-user` also clears `terms_acceptances.ip`; `privacy:user-export` also carries `termsAcceptances`,
  `termsBannerStates` and `termsEmailSends`.

**Job route:** `POST /jobs/terms-notice` now sends per manager from `publishedAt` until `effectiveAt`, or until 14 days
after `publishedAt` if that is later (a version in effect at once is still emailed; D-161), and logs each send; it is
idle while no version is published.

**Config:** `RESEND_WEBHOOK_SECRET` (optional).

**Audit actions:** `TERMS_VERSION_PUBLISHED` (platform audit, null admin id, `via: 'cli'`).

### M16 (merged as PR #33, not released)

Additive only.
- `POST /platform/payments/:id/resolve` (platform admin, note 1 to 500 characters): marks an old UNAPPLIED payment
  resolved; a second resolve is 409 `PAYMENT_ALREADY_RESOLVED` (D-143).
- `PATCH /users/:id` takes optional `email` and `phone`: MANAGEMENT corrects another user's contact (D-136). Collisions
  and throwaway domains are the existing `EMAIL_TAKEN`, `PHONE_TAKEN` and `DISPOSABLE_EMAIL`.
- Platform payment rows gain `resolvedAt` and `resolvedNote` (both null until resolved).
- Signup accepts `acceptTerms` and the two legal versions. While no terms version is published (M17c; was `LEGAL_VERSIONS`) they are ignored; once one is,
  a missing or stale acceptance is 422 `TERMS_NOT_ACCEPTED` (D-134).
- New error codes: `PAYMENT_ALREADY_RESOLVED` (409), `TERMS_NOT_ACCEPTED` (422).

### M15 (merged as PR #32, not released)

Additive only.
- **Error body** (D-127): every error is `apiErrorSchema` `{ code, details?, requestId }`, strict, with `requestId`
  equal to the `x-request-id` header. Each code's statuses are written down in `ERROR_HTTP_STATUS`; none moved.
- **Opt-in paging** (D-129): `GET /platform/companies`, `GET /assets` and `GET /billing/invoices` take optional
  `limit` (1 to 100) and `cursor`; with either, the answer is `{ <list key>, nextCursor }`. Without them, the answer
  is unchanged byte for byte.
- **Edit versions** (D-128): PATCH `/catalog/items/:id`, PATCH `/catalog/categories/:id`, PATCH `/company`, PATCH
  `/projects/:id` and PUT `/items/:itemId/project-settings` take an optional `version`; a stale one is 409
  `STALE_WRITE { current }`. Their answers and reads carry `version`. A save without it works as before.
- **New routes:**
  - `GET /billing/invoices/:id.pdf` (D-131);
  - `GET /billing/invoices/:id/attempt` (the pay panel's poll, D-123);
  - `POST /imports/:id/undo` (D-121);
  - `GET /items/:itemId/card.xlsx` (D-131);
  - `PUT /platform/companies/:id/country` (D-123);
  - `POST /jobs/:job` (bearer `JOBS_TOKEN`, for the cron only; D-122).
- `POST /transfers` takes an optional `clientCommandId` (D-126). The billing summary gains `paymentMethods` (D-123),
  and the platform company row gains `country`.
- New error codes: `IMPORT_NOT_COMMITTED`, `IMPORT_ALREADY_REVERSED`, `IMPORT_UNDO_EXPIRED`, `IMPORT_UNDO_UNSAFE`,
  `PAYMENT_IN_PROGRESS`, `PAYMENT_METHOD_UNAVAILABLE`, `STALE_WRITE`.

### M14 (merged as PR #29, not released): the level 2 change

- **Breaking:** `GET /assets` and `GET /assets/:id` send `availableQty` and `value` as `null` to a STOREKEEPER or
  ACCOUNTANT (D-107). `CLIENT_LEVEL` 1 → 2.

## Client level 1 (M13, released)

The level in production today (`release` = M13). D-103 introduced the header; earlier releases had no level.
