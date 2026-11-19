# M3a: Company Timezone, Project Lists, Plan vs Actual, Assets and Alerts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A stores manager can define each project's blocks, floors and elements, plan quantities per item (optionally per block or element), and track tools and equipment. Every role sees the red alerts that apply to it on top of every screen. Every day boundary the server computes runs in the company's own timezone.

**Architecture:** The new data lives in five new tenant tables and a few new columns. Alerts and plan-vs-actual are **computed on read** from the ledger and settings. Nothing is cached, and no alert has stored state to fall out of sync. Plan-vs-actual is a read query over live ISSUE and RETURN_FROM_SITE rows. The optional "approval beyond plan" reuses M2's edit-request queue as a new request kind.

**Tech Stack:** Unchanged. NestJS 10, Prisma 6.1 + PostgreSQL 16, zod, decimal.js, React 18 + Vite + Tailwind, Jest, Vitest, Playwright. Timezone math uses `Intl.DateTimeFormat` (Node 24 ships full ICU), with no new date library.

**Spec:** `HANDOVER.md`. This plan is the first half of row M3 of §16, argued from §4 (roles), §7.1 (`minQty` per-project override, `tracksExpiry`), §7.6 (planned vs actual), §7.7 (assets), §7.8 (alerts, except the subscription banners, which are M6), §8.3/8.8/8.9/8.12, §12 and §13. Supporting records are `docs/DECISIONS.md` (D-017, which this plan supersedes, and D-018…D-023) and `docs/M2-CLOSEOUT.md`. M3b covers the dashboard, reports, PDF and Excel; it is out of scope here.

**Done when:** every M3a alert type appears for the right roles and projects and nowhere else. Plan vs actual matches a hand calculation for block/element-scoped lines. An asset's available quantity follows assignments and returns. A browser e2e covers plan, issue, alert, and asset assign/return in Arabic.

**Branch:** `m3a-plans-assets-alerts`, created from `master` at `9b28439`.

---

## Global Constraints

The M1 and M2 Global Constraints carry over word for word (see `docs/superpowers/plans/2026-11-19-m2-corrections-transfers.md`). In particular:
- tenancy plus `TENANT_MODELS`, RLS `ENABLE`+`FORCE`, grants to `raseed_app` only;
- REVOKE before column grants;
- no client-side formulas;
- Decimal only;
- stable error codes with both locale halves;
- logical CSS;
- zod on every endpoint;
- audit inside the transaction;
- tests proven to fail first;
- never run `pnpm dev`;
- generate migrations with `prisma migrate diff` and apply with `db:deploy` / `db:deploy:test`, because `migrate dev` does not work non-interactively. Never reset a database.

In addition:
- **One timezone rule.** Every calendar day the server computes is a day in `Company.timezone`. That covers the back-date limit, the item card window, expiry "within N days", and "not received after N days". The web displays instants as days in the same zone, using one shared helper. No code path may slice an ISO string to get a day.
- **Alerts are derived, never stored.** There is no alerts table and no acknowledge state. An alert disappears when its cause does.
- **Nothing here touches valuation.** Plan lines, project lists, assets and alerts never change a balance, a cost or a movement row. The only new write path to `movements` is an approved over-plan issue, and it goes through the existing `MovementsService.createIssue` flow.
- **Arabic copy is provisional.** List new keys in the close-out for the native review.

---

## Decisions this plan makes

The user asked to skip design questions, so these are the builder's calls. Each becomes a `docs/DECISIONS.md` entry in the task named.

- **D-024: Company timezone** (Task 2). `Company.timezone` is an IANA name, default `Africa/Nairobi`, validated against `Intl.supportedValuesOf('timeZone')` and editable by MANAGEMENT. It governs every server-computed day. The item card `from`/`to` query params become calendar days (`YYYY-MM-DD`), turned into instants in the company zone. Rows are displayed as days in the company zone, not the reader's zone. This supersedes D-017; mark D-017 "Superseded by D-024".
- **D-025: Project lists constrain issues once they exist** (Task 3). A project has optional lists of BLOCK, FLOOR and ELEMENT values. While a kind's list is empty, an issue accepts free text for it, as in M1, so the pilot's data and spreadsheets keep working. Once a list has entries, the server accepts only listed values, matched case-insensitively and stored in the list's canonical spelling. That normalises `slab`/`Slab` (§14). `apartment` stays free text, since §8.4 names only block, floor and element.
- **D-026: Plan matching and the over-plan approval** (Task 4).
  - A plan line `(item, block?, element?)` matches an issue for the same project and item when each field the line sets is equal. A line with no block counts every block. A return from site counts against a line only through the issue it names: it inherits that issue's block and element. A return with no source counts only against lines that set neither field.
  - Actual = issued − returned, live rows only.
  - With `Project.requireApprovalOverPlan`, a STOREKEEPER's issue that would push any matching line's actual above its plan is refused with `PLAN_APPROVAL_REQUIRED`. The details name the lines, and the UI offers "request approval", which files an `EditRequest` of the new kind `ISSUE` (`movementId` null, `proposed` = the issue body). A stores manager's approval creates the issue as the approver, re-checking stock. STORES_MANAGER issues are never blocked. They are the approvers.
- **D-027: Alert rules** (Task 7). The alert types and exact conditions are below. Settings: `Company.expiryAlertDays` (default 30) and `Company.transferOverdueDays` (default 3). TRANSFER_SHORT shows for 30 days after receipt (`TRANSFER_SHORT_ALERT_DAYS = 30`, a constant, not a setting). Scope: a scoped role sees only its home project's alerts. Company-wide roles see all projects. `EDIT_REQUESTS_PENDING` goes to STORES_MANAGER only.
- **D-028: Assets** (Task 6).
  - Quantities are whole numbers (`Int`). Assets are company-wide stock, not per project.
  - An assignment goes to a project and/or a named person.
  - Returning is whole-assignment only. A partial return is a return plus a new assignment.
  - Condition on return is GOOD, NEEDS_MAINTENANCE, DAMAGED or LOST. LOST quantity never comes back to available. NEEDS_MAINTENANCE and DAMAGED come back and are counted per condition.
  - `available = totalQty − outstanding − lost`, and `value = (totalQty − lost) × unitPrice`.
  - Only STORES_MANAGER writes (§4). Every role reads.

---

## Review Focus

1. **Day boundaries near midnight in the company zone.** A Nairobi company (UTC+3) at 00:30 local is still "yesterday" in UTC. A receipt expiring "today", the back-date limit counted in days, and an item-card window of "today" must all use the company's day. *Tasks 1, 2, 7.*
2. **Plan matching with absent fields.** An issue to block A counts toward the line (item, A) and the line (item, no block), never toward (item, B). A return naming that issue reduces both. A return without a source reduces only the (item, no block, no element) line. *Task 4.*
3. **Two concurrent storekeeper issues, each within plan alone but over plan together, with approval required.** The second is refused. The over-plan check runs after the item ledger lock, which both issues take. *Task 4.*
4. **Expiry alert on a voided receipt, or on an item whose project balance is zero.** No alert in either case. *Task 7.*
5. **Alert leakage.** A storekeeper of A never sees B's alerts, another tenant's alerts, or the edit-request alert. *Task 7.*

---

## File Structure

### `packages/shared/src/`
| File | Responsibility |
|---|---|
| `time.ts` *(create)* | `zonedDayBounds(day, tz)`, `dayInZone(instant, tz)`, `addDays(day, n)`, `isValidTimeZone(tz)` (pure, Intl-only) |
| `enums.ts` *(modify)* | `ProjectListKind`, `AssetCondition`, `AlertType`, `EditRequestKind.ISSUE`, `TRANSFER_SHORT_ALERT_DAYS` |
| `errors.ts` *(modify)* | New codes (Task 1) |
| `schemas/company.ts`, `project-list.ts`, `plan.ts`, `asset.ts`, `alert.ts` *(create)*; `edit-request.ts`, `movement.ts` *(modify)* | Request and response schemas |

### `apps/api/src/`
| Folder | Responsibility |
|---|---|
| `company/` *(create)* | `GET/PATCH /company` (settings) |
| `project-lists/` *(create)* | List CRUD, plus `normaliseIssueTags` used by the issue path |
| `plans/` *(create)* | Plan line CRUD, `planVsActual`, `assertWithinPlan` |
| `item-settings/` *(create)* | Per-project `minQty` overrides |
| `assets/` *(create)* | Assets and assignments |
| `alerts/` *(create)* | `AlertsService.list()`, one query per alert type |
| `movements/`, `edit-requests/`, `me/` *(modify)* | Timezone, tags, plan check, ISSUE request kind |

### `apps/web/src/`
New routes: `Alerts`, `Assets`, `AssetDetail`, `Plan`, `CompanySettings`. New component: `AlertBanner`. Modified: `ItemForm` (tracksExpiry, per-project min), `Catalog` (project lists section), `MovementEntry` (pickers, expiry field, over-plan request), `CardTable`/`ItemCard` (company-zone days), `EditRequests` (ISSUE kind), `AppHeader`/`AppNav`, `App.tsx`, `queries.ts`, plus `locales/{en,ar}/*` with new `assets.json`, `plan.json` and `alerts.json`.

---

## Task 0: Branch

- [ ] `git checkout -b m3a-plans-assets-alerts master`, then `pnpm install && pnpm lint && pnpm typecheck && pnpm test`. Expected: green (shared 73, api unit 209, web 433). Docker Postgres must be up for later tasks (`pnpm db:up`).

---

## Task 1: Shared vocabulary and time helpers

**Files:** `packages/shared/src/time.ts` (+ `time.test.ts`), `enums.ts`, `errors.ts`, the schema files above, `index.ts`; `apps/web/src/locales/{en,ar}/errors.json`.

**Interfaces (produces):**
- `zonedDayBounds(day: string /* YYYY-MM-DD */, tz: string): { start: Date; end: Date }`. `start` is the first instant of that local day and `end` the last millisecond, so DST days have the right length.
- `dayInZone(instant: Date | string, tz: string): string`, returns `YYYY-MM-DD` with Western digits.
- `addDays(day: string, n: number): string` (calendar arithmetic, zone-free).
- `isValidTimeZone(tz: string): boolean`.
- `ProjectListKind = { BLOCK, FLOOR, ELEMENT }`; `AssetCondition = { GOOD, NEEDS_MAINTENANCE, DAMAGED, LOST }`; `AlertType = { MIN_QTY, EXPIRY_SOON, EXPIRED, PLAN_REACHED, PLAN_EXCEEDED, TRANSFER_OVERDUE, TRANSFER_SHORT, PRICE_PENDING, EDIT_REQUESTS_PENDING }`; add `ISSUE` to `EditRequestKind`; `TRANSFER_SHORT_ALERT_DAYS = 30`; `DEFAULT_EXPIRY_ALERT_DAYS = 30`; `DEFAULT_TRANSFER_OVERDUE_DAYS = 3`; `DEFAULT_TIMEZONE = 'Africa/Nairobi'`.
- Error codes: `INVALID_TIMEZONE`, `PROJECT_LIST_VALUE_TAKEN`, `TAG_NOT_IN_PROJECT_LIST` (details `{ field: 'block'|'floor'|'element', value }`), `PLAN_LINE_TAKEN`, `PLAN_APPROVAL_REQUIRED` (details `{ lines: [{ planLineId, planned, actual, requested }] }`), `ASSET_INSUFFICIENT_QTY`, `ASSET_ASSIGNMENT_RETURNED`, `ASSET_QTY_BELOW_ASSIGNED`.
- Schemas:
  - `updateCompanySchema`: `{ name?, timezone?, backdateLimitDays? 0–365, expiryAlertDays? 1–365, transferOverdueDays? 1–90 }`, with a refine on `isValidTimeZone`.
  - `createProjectListEntrySchema`: `{ kind, value: trimmed 1–100 }`.
  - `createPlanLineSchema`: `{ projectId, itemId, block?, element?, plannedQty: positiveDecimalString(QTY_DP) }`; `updatePlanLineSchema`: `{ plannedQty }`.
  - `upsertItemMinSchema`: `{ projectId, itemId, minQty: decimalString(QTY_DP) | null }`.
  - `createAssetSchema`: `{ name 1–120, category? ≤80, unitPrice: decimalString(UNIT_COST_DP), totalQty: int ≥0, notes? ≤1000, serialNumbers?: string[] ≤200 }`; `updateAssetSchema` (partial).
  - `assignAssetSchema`: `{ qty: int ≥1, projectId?, personName? ≤120, issuedAt: occurredAt, expectedReturn?: YYYY-MM-DD, notes? }`, with a refine requiring at least one of projectId/personName.
  - `returnAssetSchema`: `{ returnedAt: occurredAt, condition, notes? }`.
  - `createEditRequestSchema` gains the branch `{ kind: 'ISSUE', reason, proposed: createIssueSchema }`, with no movementId.
  - `itemCardQuerySchema`: `from`/`to` become `YYYY-MM-DD` strings, with `from ≤ to`.

- [ ] **Step 1: Failing tests** in `time.test.ts`:
  - `zonedDayBounds('2026-11-19','Africa/Nairobi')` → start `2026-11-18T21:00:00.000Z`, end `2026-11-19T20:59:59.999Z`.
  - `zonedDayBounds('2026-03-29','Europe/London')` → end − start = 23h − 1ms (DST).
  - `dayInZone('2026-11-18T22:30:00Z','Africa/Nairobi')` → `'2026-11-19'`, and `dayInZone` of the same instant in `'UTC'` → `'2026-11-18'`.
  - `addDays('2026-02-27', 2)` → `'2026-03-01'`.
  - `isValidTimeZone('Mars/Base')` → false.

  Schema tests:
  - `assignAssetSchema` refuses with neither projectId nor personName.
  - `updateCompanySchema` refuses `timezone: 'Mars/Base'`.
  - `createEditRequestSchema` accepts an ISSUE request without movementId and refuses one with an invalid `proposed`.
  - `itemCardQuerySchema` refuses `from: '2026-11-19T00:00:00Z'`.
- [ ] **Step 2:** `pnpm --filter @raseed/shared test`. Expected: FAIL.
- [ ] **Step 3:** Implement. `dayInZone` uses `Intl.DateTimeFormat('en-CA', { timeZone, year:'numeric', month:'2-digit', day:'2-digit' })`. `zonedDayBounds` finds the zone offset at local midnight by formatting a probe instant and correcting it once for DST.
- [ ] **Step 4:** Shared tests and the web locale parity test pass.
- [ ] **Step 5:** Commit `feat(shared): M3a vocabulary and company-zone day helpers`.

---

## Task 2: Schema, migration, and the company timezone wired through

**Files:** `apps/api/prisma/schema.prisma` + new migration; `tenancy/tenant-models.ts`; create `apps/api/src/company/*`; modify `me/me.controller.ts`, `movements/movements.service.ts` (`isBeyondBackdateLimit`), `movements/item-card.service.ts`, `apps/web/src/routes/ItemCard.tsx` + `components/CardTable.tsx` + `components/movementBody.ts` (display and window), `docs/DECISIONS.md` (D-024, D-017 marked superseded). Tests: extend `append-only`, `rls`, `cross-tenant-fk`, `ledger-checks` e2e; new `company.e2e-spec.ts`; card web tests.

**Schema:**
- `Company`: `timezone VarChar(64) @default("Africa/Nairobi")`, `expiryAlertDays Int @default(30)`, `transferOverdueDays Int @default(3)`.
- `ProjectListEntry`: `id, companyId, projectId, kind ProjectListKind, value VarChar(100), createdAt`, with a unique index on `(projectId, kind, lower(value))` (raw SQL) and composite FKs.
- `PlanLine`: `id, companyId, projectId, itemId, block VarChar(100)?, element VarChar(100)?, plannedQty Decimal(18,3), createdAt, updatedAt`, with unique index `plan_lines_unique` on `(projectId, itemId, coalesce(block,''), coalesce(element,''))` (raw SQL) and CHECK `plannedQty > 0`.
- `ProjectItemSetting`: `companyId, projectId, itemId, minQty Decimal(18,3)?`, with `@@id([projectId, itemId])`.
- `Asset`: `id, companyId, name VarChar(120), category VarChar(80)?, unitPrice Decimal(18,4), totalQty Int, notes VarChar(1000)?, serialNumbers String[], active Boolean @default(true), createdAt, updatedAt`, with CHECK `totalQty >= 0`.
- `AssetAssignment`: `id, companyId, assetId, qty Int, projectId?, personName VarChar(120)?, issuedAt, expectedReturn Date?, returnedAt?, condition AssetCondition?, notes VarChar(1000)?, issuedById, returnedById?, createdAt`. CHECKs: `qty > 0`; `projectId IS NOT NULL OR personName IS NOT NULL`; `(returnedAt IS NULL) = (condition IS NULL)`.
- `EditRequest.movementId` becomes nullable, and `EditRequestKind` gains `ISSUE`. Add CHECK `("kind" = 'ISSUE') = ("movementId" IS NULL)`. The partial unique index on `movementId` stays (NULLs are distinct).

**Grants:**
- All tables get the same RLS policy text. `project_list_entries` and `plan_lines`: SELECT, INSERT, DELETE, plus UPDATE of `plannedQty`, `updatedAt` on plan_lines.
- `project_item_settings`: SELECT, INSERT, UPDATE (minQty), DELETE.
- `assets`: SELECT, INSERT, UPDATE on all columns except `companyId`/`id`, with no DELETE (deactivate).
- `asset_assignments`: SELECT, INSERT, UPDATE (`returnedAt`, `condition`, `returnedById`, `notes`), with no DELETE.
- Re-assert that `raseed_auth` holds nothing.

**Company module:** `GET /company` (every role: name, timezone, the three day settings) and `PATCH /company` (`@Roles(MANAGEMENT)`, `updateCompanySchema`, audited `COMPANY_UPDATED`). `GET /me` adds `company: { timezone }`.

**Timezone wiring:**
- `isBeyondBackdateLimit(occurredAt, limitDays, tz, now = new Date())` compares `dayInZone(occurredAt, tz)` with `addDays(dayInZone(now, tz), -limitDays)`.
- The item card service turns `from`/`to` days into `zonedDayBounds(...).start/.end`.
- The web card sends days, not instants, and displays `dayInZone(row.occurredAt, me.company.timezone)`.
- `localDay` callers in the card switch to it. `movementBody`'s entry-side `localDay`/`instantFor` stay (entry happens on the reader's device and sends instants).

- [ ] **Step 1: Failing tests:**
  - Grants and RLS e2e for the new tables, each CHECK and unique index by name (including `plan_lines_unique` treating two NULL-block lines as duplicates), and the EditRequest kind/movementId CHECK.
  - `company.e2e-spec.ts`: management updates the timezone; a storekeeper gets 403 on PATCH and 200 on GET; `Mars/Base` gives 422 `INVALID_TIMEZONE`.
  - Back-date unit test: tz `Africa/Nairobi`, `now = 2026-11-19T21:30:00Z` (00:30 on the 20th locally), limit 1. `occurredAt 2026-11-19T09:00:00Z` (the 19th local) is within the limit, and `2026-11-18T09:00:00Z` is beyond it.
  - Card e2e: a row at `2026-11-18T22:30:00Z` is inside `from=to=2026-11-19` for a Nairobi company and outside it for a UTC company.
  - Web: CardTable shows `2026-11-19` for that row with company tz Nairobi, whatever the process TZ (pin `TZ=UTC` in the test).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Write D-024 and mark D-017 superseded.
- [ ] **Step 4:** api unit, the full api e2e, and web all pass.
- [ ] **Step 5:** Commit `feat: M3a schema, and every server day in the company timezone (D-024)`.

---

## Task 3: Project lists, and issues constrained by them

**Files:** create `apps/api/src/project-lists/*`; modify `movements/movements.service.ts` (`entryFor` ISSUE path via a hook), `app.module.ts`. Tests: `project-lists.e2e-spec.ts`. Docs: D-025.

**Interfaces (produces):**
- `GET /projects/:projectId/lists` (every role with access to the project) returns `{ BLOCK: {id,value}[], FLOOR: [...], ELEMENT: [...] }`, sorted by value.
- `POST /projects/:projectId/lists` (`@Roles(STORES_MANAGER)`, `createProjectListEntrySchema`). A duplicate (case-insensitive) is 409 `PROJECT_LIST_VALUE_TAKEN`.
- `DELETE /projects/:projectId/lists/:id` (STORES_MANAGER). Deleting never touches movements that used the value.
- `ProjectListsService.normaliseIssueTags(projectId, { block?, floor?, element? }): Promise<{ block?, floor?, element? }>`. Per kind: an empty list means pass-through. A non-empty list means a case-insensitive match returns the canonical value, and a miss throws 422 `TAG_NOT_IN_PROJECT_LIST` `{ field, value }`. Absent values stay absent.
- The ISSUE create path (direct and correction replacement, both through `entryFor`) calls it after the scope check and before insert. Mutations are audited (`PROJECT_LIST_ADDED` / `PROJECT_LIST_REMOVED`).

- [ ] **Step 1: Failing e2e:**
  - `an issue with free-text block is accepted while the BLOCK list is empty`.
  - `once the list has "Block A", an issue with "block a" is stored as "Block A"`.
  - `an issue with "Block Z" is 422 TAG_NOT_IN_PROJECT_LIST {field:'block'}`.
  - `a correction replacement is held to the same rule`.
  - `a storekeeper cannot add list entries (403) but can read their project's lists; another project's lists are 403`.
  - `a duplicate entry differing only in case is 409`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Write D-025.
- [ ] **Step 4:** Pass, plus the corrections and movements suites.
- [ ] **Step 5:** Commit `feat(api): project lists, and issues held to them once they exist`.

---

## Task 4: Plan lines, plan vs actual, and approval beyond plan

**Files:** create `apps/api/src/plans/*`; modify `movements/movements.service.ts` (ISSUE `afterLock` hook), `edit-requests/edit-requests.service.ts` (ISSUE kind), `app.module.ts`. Tests: `plans.e2e-spec.ts`, `plan-matching.test.ts` (unit). Docs: D-026.

**Interfaces (produces):**
- `planLineMatches(line: {block: string|null; element: string|null}, tags: {block: string|null; element: string|null}): boolean`. Pure: each field the line sets must be equal (canonical values are already normalised by Task 3).
- `GET /plans?projectId` (scope as the item card) returns plan lines with item `{id, code, nameEn, nameAr, unit}`.
- `POST /plans` and `PATCH /plans/:id` (STORES_MANAGER), `DELETE /plans/:id` (STORES_MANAGER). Unique violation → 409 `PLAN_LINE_TAKEN`. Block and element on a line are normalised through `normaliseIssueTags`. Audited.
- `GET /plans/vs-actual?projectId` returns `{ rows: [{ planLineId, item, block, element, planned, issued, returned, actual, remaining, pctUsed, overrun: boolean }] }`. `actual = issued − returned`, `remaining = planned − actual` (may be negative), `pctUsed = round(actual/planned × 100, 1)`. Computed by SQL over live ISSUE rows and live RETURN_FROM_SITE rows joined to their source issue for block/element (D-026).
- `PlansService.assertWithinPlan(projectId, itemId, tags, qty): Promise<void>`. Refuses `PLAN_APPROVAL_REQUIRED` with the over lines, only when `Project.requireApprovalOverPlan` is set and the caller is STOREKEEPER. It runs inside `createIssue`'s `afterLock` hook (after the item lock, so Review Focus 3 holds), and it never runs for corrections (D-026 scope is new issues).
- Edit requests: `kind: 'ISSUE'` is filed by STOREKEEPER with `proposed` = the issue body, whose projectId must be the caller's project. Approval (STORES_MANAGER) calls `MovementsService.createIssue(proposed)` as the approver. The plan check is skipped because the approver is SM. The normal stock and tag checks apply, and a failure leaves the request PENDING (D-021). The list endpoint returns ISSUE requests with `movement: null` and `proposed`.

- [ ] **Step 1: Failing tests:**
  - Unit `plan-matching.test.ts`: the Review Focus 2 cases.
  - e2e:
    - `plan vs actual: lines (item), (item, Block A), (item, Block B, slab); issues A 30, B/slab 20, B/columns 5; return 10 naming the A issue; unsourced return 5` → actual: item-line 30+20+5−10−5 = 40, A-line 30−10 = 20, B/slab line 20.
    - `overrun flagged when actual > planned`.
    - `with requireApprovalOverPlan, a storekeeper issue taking the A-line from 20 to 25 of 22 planned is 409 PLAN_APPROVAL_REQUIRED naming that line; a stores manager's identical issue succeeds`.
    - `two concurrent storekeeper issues of 2 each against 3 remaining: exactly one succeeds` (the lock-holding pattern from `corrections.e2e-spec.ts`).
    - `ISSUE edit request: storekeeper files it, manager approves, the issue exists created by the manager, request APPROVED`.
    - `approval that would overdraw stock stays PENDING with INSUFFICIENT_STOCK`.
    - `duplicate plan line is 409 PLAN_LINE_TAKEN`.
    - `storekeeper cannot write plan lines (403)`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Write D-026.
- [ ] **Step 4:** Pass, plus the edit-requests, movements and corrections suites.
- [ ] **Step 5:** Commit `feat(api): plan lines, plan vs actual, and stores-manager approval beyond plan`.

---

## Task 5: Per-project minimum quantities

**Files:** create `apps/api/src/item-settings/*`. Tests: `item-settings.e2e-spec.ts`.

**Interfaces (produces):** `GET /items/:itemId/project-settings` (STORES_MANAGER, MANAGEMENT) returns `[{ projectId, projectName, minQty }]` for every active project, null where there is no override. `PUT /items/:itemId/project-settings` (STORES_MANAGER, `upsertItemMinSchema` with itemId from the path): `minQty: null` deletes the override. Audited `ITEM_MIN_SET`. `effectiveMinQty(projectId, itemId)` is the override when set, else `Item.minQty`, else none. It is exported for Task 7 as a SQL fragment or service method; document which.

- [ ] **Steps 1–5:** e2e: override set, read and cleared; another project unaffected; storekeeper 403; cross-tenant item 404. Commit `feat(api): per-project minimum quantity overrides`.

---

## Task 6: Assets and assignments

**Files:** create `apps/api/src/assets/*`. Tests: `assets.e2e-spec.ts`. Docs: D-028.

**Interfaces (produces):**
- `GET /assets` (every role) returns `[{ id, name, category, unitPrice, totalQty, outstandingQty, lostQty, availableQty, value, active }]`. `GET /assets/:id` returns the same plus `assignments` (full history, newest first, with project name and issuer/returner names) and `byCondition` counts of returned quantities.
- `POST /assets`, `PATCH /assets/:id` (STORES_MANAGER). Lowering `totalQty` below outstanding + lost → 409 `ASSET_QTY_BELOW_ASSIGNED`.
- `POST /assets/:id/assign` (STORES_MANAGER, `assignAssetSchema`): locks the asset row `FOR UPDATE`; qty > available → 409 `ASSET_INSUFFICIENT_QTY` `{ available }`; a projectId must be an active project.
- `POST /assets/assignments/:id/return` (STORES_MANAGER, `returnAssetSchema`): locks the asset row, then the assignment; an already returned assignment → 409 `ASSET_ASSIGNMENT_RETURNED`.
- Everything is audited (`ASSET_CREATED`, `ASSET_UPDATED`, `ASSET_ASSIGNED`, `ASSET_RETURNED`). Values are computed server-side.

- [ ] **Steps 1–5:** e2e:
  - `assign 3 of 5 → available 2; assign 3 more → 409 with available 2`.
  - `return GOOD → available back to 5; return LOST of 1 → available 4, value (5−1)×price`.
  - `two concurrent assigns of 3 against 5: one succeeds`.
  - `double return → 409`.
  - `lowering totalQty below outstanding → 409`.
  - `storekeeper reads but cannot write`.
  - `cross-tenant 404`.

  Write D-028. Commit `feat(api): assets with assignments, returns and condition`.

---

## Task 7: Alerts engine

**Files:** create `apps/api/src/alerts/*`. Tests: `alerts.e2e-spec.ts`. Docs: D-027.

**Interfaces (produces):** `GET /alerts` (every role) returns `{ alerts: Alert[], counts: Record<AlertType, number> }`, where `Alert = { type, projectId: string|null, projectName: string|null, itemId?, itemCode?, itemNameEn?, itemNameAr?, transferId?, movementId?, planLineId?, qty?, threshold?, date?, value? }`. It is sorted by type order then project then item. "today" = `dayInZone(now, company.timezone)`.

Rules (each one query, scoped by `scopeFilter()`):
- `MIN_QTY`: `item_balances.qty ≤ effectiveMinQty`, for active items where an effective min exists. `qty` = balance and `threshold` = min.
- `EXPIRY_SOON` / `EXPIRED`: live RECEIPT rows of items with `tracksExpiry`, `expiryDate ≤ addDays(today, expiryAlertDays)`, where the project's balance for the item > 0. EXPIRED when `expiryDate < today`, otherwise SOON. `date` = expiryDate.
- `PLAN_REACHED` / `PLAN_EXCEEDED`: plan-vs-actual rows with `actual ≥ planned`. EXCEEDED when `>`.
- `TRANSFER_OVERDUE`: DISPATCHED transfers where `dayInZone(occurredAt) ≤ addDays(today, −transferOverdueDays)`, shown to roles that reach the source or destination project.
- `TRANSFER_SHORT`: RECEIVED or PARTIALLY_RECEIVED with any short line, received within the last `TRANSFER_SHORT_ALERT_DAYS`. `value` = the discrepancy value from the M2 read model.
- `PRICE_PENDING`: live pending receipts (one alert per receipt).
- `EDIT_REQUESTS_PENDING`: STORES_MANAGER only, one alert with `qty` = count.

- [ ] **Step 1: Failing e2e,** one test per rule, plus:
  - Review Focus 4 (a voided receipt or zero balance gives no expiry alert).
  - Review Focus 5 (a storekeeper of A sees none of B's, another company's, or the edit-request alert).
  - Review Focus 1 (an expiry date equal to the company's "today" at 00:30 Nairobi is EXPIRY_SOON, not EXPIRED; one day earlier is EXPIRED).
  - `counts` matches `alerts`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Write D-027.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `feat(api): derived alerts for stock, expiry, plans, transfers, prices and approvals`.

---

## Task 8: Web: company settings, company-zone days, expiry, per-project minimums

**Files:** create `routes/CompanySettings.tsx` (MANAGEMENT, `/settings/company`); modify `ItemForm.tsx` (tracksExpiry checkbox; a "minimum per project" table for SM via Task 5's endpoints), `MovementEntry.tsx` (receipt shows an optional expiry date field only when the picked item `tracksExpiry`), `AppNav.tsx`, `App.tsx`, `queries.ts`, locales. Tests per route or component.

- [ ] **Steps:** Tests:
  - `management saves a timezone; an invalid one shows INVALID_TIMEZONE translated`.
  - `the expiry field appears only for a tracksExpiry item and is posted as YYYY-MM-DD`.
  - `per-project minimum saves and clears`.
  - `non-SM sees no per-project table`.

  Implement, run the full web suite and lint:rtl. Commit `feat(web): company settings, expiry entry and per-project minimums`.

---

## Task 9: Web: project lists and issue pickers

**Files:** modify `routes/Catalog.tsx` (or a new `routes/ProjectLists.tsx` under `/settings/projects/:id/lists`, SM, linked from Projects) and `MovementEntry.tsx`: for an ISSUE, block/floor/element become a select of the project's list when it has entries, and free text when empty (D-025). Translated `TAG_NOT_IN_PROJECT_LIST`.

- [ ] **Steps:** Tests:
  - `with a BLOCK list the issue form offers a select, without one a text field`.
  - `adding a duplicate in different case shows PROJECT_LIST_VALUE_TAKEN`.
  - `storekeeper sees no list management`.

  Commit `feat(web): project lists and issue pickers`.

---

## Task 10: Web: plan screen and the over-plan request

**Files:** create `routes/Plan.tsx` (`/plan`, every role reads, SM edits), the `plan.json` namespace; modify `MovementEntry.tsx` (on `PLAN_APPROVAL_REQUIRED` show the over lines and a "Request approval" action that posts the ISSUE edit request with a reason) and `EditRequests.tsx` (render ISSUE requests: proposed issue, no original).

- [ ] **Steps:** Tests:
  - `plan table shows planned/actual/remaining/% from the server; overrun rows red; no client arithmetic` (assert values pass through untouched).
  - `SM adds and edits a line; PLAN_LINE_TAKEN translated`.
  - `an over-plan issue offers Request approval, which posts kind ISSUE with the same body`.
  - `the manager queue shows an ISSUE request and approves it`.

  Commit `feat(web): plan vs actual screen and approval beyond plan`.

---

## Task 11: Web: assets

**Files:** create `routes/Assets.tsx`, `routes/AssetDetail.tsx`, `assets.json`; assign and return use the native `<dialog>` pattern (VoidDialog, no close in effect cleanup).

- [ ] **Steps:** Tests:
  - `list shows server available/value with Western digits`.
  - `SM assigns; ASSET_INSUFFICIENT_QTY translated with the available figure`.
  - `return with condition LOST updates the row`.
  - `storekeeper sees no write actions`.
  - `history renders newest first`.

  Commit `feat(web): assets list, assignment and return`.

---

## Task 12: Web: alert banner and alerts page

**Files:** create `components/AlertBanner.tsx` (rendered by `AppHeader` on every authenticated screen: red, the total count, link to `/alerts`, refetched on route change, hidden at zero) and `routes/Alerts.tsx` (grouped by type, each alert linking to its item card, transfer, plan or the edit-request queue), plus `alerts.json`.

- [ ] **Steps:** Tests:
  - `banner hidden at zero, red with the count otherwise`.
  - `page groups by type with translated headings and links`.
  - `expiry date shown as the company-zone day`.
  - `an unknown future alert type renders a generic row instead of crashing`.

  Commit `feat(web): red alert banner and alerts page`.

---

## Task 13: Browser e2e and close-out

**Files:** create `e2e/m3a-flow.spec.ts` and `docs/M3A-CLOSEOUT.md`; modify `HANDOVER.md` §17.

- [ ] **Step 1:** Write the spec in Arabic against the built bundle, reusing the m2-flow harness and admin guard:
  1. SM adds Block A to the project list and a plan line (item, Block A, 10).
  2. Project setting `requireApprovalOverPlan` on.
  3. Storekeeper issues 8 to "block a". The card shows "Block A".
  4. A second issue of 5 is refused, and the storekeeper requests approval.
  5. The SM approves. The plan screen shows 13 of 10 in red, and the alert banner shows PLAN_EXCEEDED.
  6. The SM creates an asset (5), assigns 2 to the project, and returns 1 LOST. Available shows 3.
- [ ] **Step 2:** `pnpm test:e2e:browser` passes.
- [ ] **Step 3:** Tick §17 "Tools and assets with price, qty, available, history" and "Red alerts: min qty, expiry, planned qty fully issued, general", with residue noted (the subscription banners are M6). Leave "Reports: … plan vs actual" for M3b, noting the plan screen exists.
- [ ] **Step 4:** Run the full gate (the same command as M2's close-out) and record the counts.
- [ ] **Step 5:** Write `docs/M3A-CLOSEOUT.md` in M2-CLOSEOUT's shape, with D-024…D-028 and every controller ruling quoted in full. Commit `docs: close out M3a`.

---

## Deferred to M3b and beyond

- **M3b:** dashboard tiles and charts (§8.3), the reports of §8.10 (stock on hand, fast/slow movers, valuation, consumption by project/block/element, plan vs actual, transfers, returns, audit log), PDF (Chromium, Arabic RTL) and Excel for each, and the item card's PDF export (§8.5). `FieldDefinition` (§9) goes with M3b or M4.
- **Hiding built-in optional fields per company (§9)** is M3b, with the custom-fields work.
- **Subscription grace/read-only banners (§7.8)** are M6, where the subscription state machine lives. AlertBanner is built to take another type.
- **Alert notifications by email or push** have no spec line, and nothing in M3a sends anything.
