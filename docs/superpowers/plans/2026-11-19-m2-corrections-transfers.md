# M2: Returns, Adjustments, Voids, Edit Requests, Audit Log and Transfers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A storekeeper can return material and move it between projects in two steps, and fix a mistake within 24 hours or ask a stores manager to fix it after. A stores manager can adjust stock after a count, approve or reject edit requests, and void directly. Management can read the audit trail. Every number stays server-computed and replayable.

**Architecture:** M2 adds workflow, not a second valuation path. Every new write goes through the M1 pattern: take the ledger lock on the item row, write append-only rows, call `ValuationService.recompute`, then compare negative positions before and after. Two engine changes. A `RETURN_FROM_SITE` that names its issue takes that issue's *replayed* cost from the same replay. A `TRANSFER_IN` takes its source `TRANSFER_OUT`'s cost, and `recompute` propagates that cost across ledgers until nothing changes. New tables: `transfers`, `transfer_lines` and `edit_requests`. Each has RLS and grants to `raseed_app` only, and nothing is deleted.

**Tech Stack:** Unchanged from M1. NestJS 10, Prisma 6.1 + PostgreSQL 16, zod 3.23, decimal.js 10.4, React 18 + Vite 6 + Tailwind 3.4, Jest 29, Vitest 2.1, Playwright.

**Spec:** `HANDOVER.md`. M2 is row M2 of §16, argued from §4 (roles), §7.2 (movement types, return reasons, balance validation), §7.3 (transfer and return costs, replay), §7.4 (24h lock, edit requests, voids), §7.5 (transfers), §13 (audit). The supporting records are `docs/DECISIONS.md` (D-001…D-017, the Q-table, and Q6 ruled), `docs/M1-CLOSEOUT.md`, and the M1 plan's "Deferred to M2 and beyond".

**Done when (§16):** full transfer and approval flows are covered by e2e tests, in both the API suite and the browser suite.

**Branch:** `m2-corrections-transfers`, created from `master` at `219a1be`.

---

## Global Constraints

The M1 plan's Global Constraints carry over word for word (tenancy, `TENANT_MODELS`, no `raseed_auth` grants, no client-side formulas, Decimal only, stable error codes with both locale halves, logical CSS, zod on every endpoint, audit inside the transaction, authenticated by default, tests proven to fail first, small commits). In addition:

- **Never run `pnpm dev` or any API watcher.** It locks the Prisma engine DLL and every later `prisma generate` fails with `EPERM` (M1-CLOSEOUT).
- **The ledger stays append-only.** A correction is a `VOID` row plus a new row. The only new column-level `UPDATE` grant on `movements` is `"sourceUnitCost"`, which the system writes and no user enters (D-018). `qty`, `occurredAt`, `projectId`, `itemId` and `direction` stay unwritable.
- **One lock order.** A request that touches several items takes their ledger locks in ascending `itemId` order, before reading anything it decides on. A request that touches a transfer or an edit request locks that row (`FOR UPDATE`) *first*, then the items.
- **Negative positions are judged on the final state of the request**, not per row (D-016 generalised): snapshot `negativeAt` for every affected ledger before writing, recompute after all writes, and refuse with `INSUFFICIENT_STOCK` only for positions that are new.
- **The 24h window runs from `createdAt`** (server time), never from `occurredAt` (§7.4).
- **Error codes are added, never renamed** (`errors.ts` header).
- **Arabic copy is provisional** until the native-speaker review owed from M1. New keys follow the M1 register and get listed in the close-out for that review.

---

## Decisions this plan makes

The user asked to skip the design questions, so these are the builder's calls. Each one becomes a `docs/DECISIONS.md` entry in the task named, written in the M1 style (Context / Decision / Consequences).

- **D-018: transfer costs propagate across ledgers** (Task 7). The `TRANSFER_IN.sourceUnitCost` and `TransferLine.unitCost` columns are kept equal to the source `TRANSFER_OUT`'s replayed `unitCost`. This happens inside `recompute`, so a late price, a back-dated movement or a void at the source revalues the destination too. Termination: a receipt's `occurredAt` must be ≥ its dispatch's `occurredAt`, so cost only flows forward in time. A cap of 100 ledgers per request throws `INTERNAL` as a safety net, never a business answer.
- **D-019: a return from site takes the replayed cost of the issue it names** (Task 3). It reads that cost in the same fold, not a stored copy, so a later price on an earlier receipt revalues the return too. With no issue named, it enters at the current average (Q6 as ruled). The return's `occurredAt` must be ≥ the issue's.
- **D-020: void and correct rules** (Task 5). Stores managers and management can void any movement directly with a reason. The creator can void or correct their own movement within 24h of `createdAt`. A `VOID` row carries the target's `occurredAt`, so the pair cancels in place. Some rows cannot be voided: `TRANSFER_OUT` and `TRANSFER_IN` (use the transfer's cancel), `VOID` (re-enter instead), and an `ISSUE` that live returns name (void those first). A correction keeps the type and project and may change everything else, the item included.
- **D-021: edit requests** (Task 6). Only the movement's creator may file one, at any age. Within 24h the UI offers direct action instead, but the API accepts a request either way, so no clock edge can strand one. One pending request per movement. Only `STORES_MANAGER` decides (§4 and §7.4 name only that role). On approval, the void and replacement rows are created by the approver, with the request linked. The approver's role therefore applies to the back-date limit, which is the point of sanctioning it. An approval that fails (stock, an already-voided target) leaves the request `PENDING` with the error returned, and the manager can reject it.
- **D-022: transfers** (Task 7). Receiving is one confirmation per transfer, and any shortfall is final: §7.5 has no second receipt, and a later correction is an `ADJUSTMENT`. Inactive items may be dispatched and received, because the stock physically exists and refusing it would strand goods in transit. A project with a `DISPATCHED` transfer in either direction cannot be archived. The discrepancy (`sentQty − receivedQty` × line `unitCost`) is stored and listed. The red alert surface that §7.5 point 3 asks for is M3's alerts engine, which reads the same records.
- **D-023: the audit log reader is `MANAGEMENT` only** (Task 8). §4 gives management users, settings and billing, and the trail exposes all three. Stores managers see a movement's void and approval history on the item card instead.

---

## Review Focus

These are five conditions the spec implies but no happy path exercises. Each has a test in its owning task.

1. **Voiding a receipt whose stock has since been issued.** The receipt brought 100 and 90 were issued. Voiding it would leave −90. Expected: `INSUFFICIENT_STOCK` with `addedAt`, and nothing written. A *correction* of that receipt from 100 to 95 succeeds, because the final state is judged, not the intermediate void. *Task 5.*
2. **Receive and cancel racing on the same transfer.** Exactly one wins and the other gets `TRANSFER_NOT_IN_TRANSIT`. No transfer may ever end up with both `TRANSFER_IN` rows and voided `TRANSFER_OUT` rows. *Task 7.*
3. **A late price at the source after the transfer was received.** The source receipt was price-pending at dispatch. When priced, the destination's `TRANSFER_IN`, its balance, and any issue made from it all revalue. *Task 7.*
4. **Two stores managers approving the same request at once, or approving after a direct void.** One approval executes; the other gets `EDIT_REQUEST_NOT_PENDING`. Approving a request whose movement was voided meanwhile gets `MOVEMENT_ALREADY_VOIDED` and the request stays `PENDING`. *Task 6.*
5. **Archiving a project with goods in transit to or from it.** Refused with `PROJECT_HAS_TRANSFERS_IN_TRANSIT`. Otherwise the destination can never receive (`PROJECT_ARCHIVED`) and the goods belong nowhere. *Task 7.*

---

## File Structure

### `packages/shared/src/`
| File | Responsibility |
|---|---|
| `enums.ts` *(modify)* | `TransferStatus`, `EditRequestKind`, `EditRequestStatus`, `CORRECTABLE_TYPES`, `EDIT_WINDOW_HOURS = 24`; replace `M1_MOVEMENT_TYPES` with `ENTRY_MOVEMENT_TYPES` |
| `errors.ts` *(modify)* | The M2 codes (Task 1) |
| `schemas/movement.ts` *(modify)* | Return, adjustment, void, correct schemas; `movementInputByType` |
| `schemas/edit-request.ts` *(create)* | Create, decide and list schemas |
| `schemas/transfer.ts` *(create)* | Dispatch, receive, cancel and list schemas |
| `schemas/audit.ts` *(create)* | Audit list query |

### `apps/api/src/`
| File | Responsibility |
|---|---|
| `valuation/replay.ts` *(modify)* | In-window return cost (D-019) |
| `valuation/valuation.service.ts` *(modify)* | `snapshotNegatives`, `assertNoNewNegatives`, `lockLedgers`, transfer cost propagation |
| `movements/movements.service.ts` *(modify)* | Returns, adjustment; `create` split into reusable `insertMovement` |
| `movements/corrections.service.ts` *(create)* | `voidMovement`, `correctMovement`, `assertMayActDirectly`: the void/correct core used by the controller and by edit-request approval |
| `movements/movement-actions.ts` *(create)* | `actionsFor(row, actor, now)`: the per-row `{void, correct, requestEdit}` flags the card returns |
| `movements/item-card.service.ts` *(modify)* | `voidReason`, `actions`, `transferId` on each row; `inTransitQty` on the balance |
| `edit-requests/*` *(create)* | Service, controller and module |
| `transfers/*` *(create)* | Service, controller and module |
| `audit/audit.controller.ts` *(create)*, `audit.service.ts` *(modify)* | The reader |
| `projects/projects.service.ts` *(modify)* | The archive guard |
| `prisma/schema.prisma` + `migrations/2026111x_m2_corrections_transfers` *(create)* | Tables, columns, grants, RLS, checks |
| `tenancy/tenant-models.ts` *(modify)* | `Transfer`, `TransferLine`, `EditRequest` |

### `apps/web/src/`
| File | Responsibility |
|---|---|
| `routes/MovementEntry.tsx` *(modify)* | Return, return-to-supplier and adjustment types; `mode: 'new' \| 'correct' \| 'request'` |
| `components/ReturnSourcePicker.tsx` *(create)* | Pick the issue a return comes from |
| `components/VoidDialog.tsx` *(create)* | Reason input and confirm |
| `components/CardTable.tsx` *(modify)* | Row actions, void reason, transfer link |
| `routes/EditRequests.tsx` *(create)* | Manager queue with original vs proposed; storekeeper's own list |
| `routes/Transfers.tsx`, `TransferNew.tsx`, `TransferDetail.tsx` *(create)* | List, dispatch and receive/cancel |
| `routes/AuditLog.tsx` *(create)* | Management's trail |
| `App.tsx`, `components/AppNav.tsx`, `api/queries.ts` *(modify)* | Routes, nav and API calls |
| `locales/{en,ar}/{movements,transfers,errors,settings}.json` | `transfers.json` is new |

### `e2e/`
| File | Responsibility |
|---|---|
| `m2-flow.spec.ts` *(create)* | Transfer with a short receipt, and an edit request approved, in Arabic |

---

## Task 0: Branch, and review the five unreviewed M1 commits

M1-CLOSEOUT says `aec2efc`, `bd75a14`, `1f04751`, `7ade4ba` and `0d87864` never went through a reviewer. M2 builds on the lint ban and the module resolution they changed, so they are reviewed before anything stands on them.

- [ ] **Step 1:** `git checkout -b m2-corrections-transfers master`, then `pnpm install && pnpm lint && pnpm typecheck && pnpm test`. Expected: the counts in the M1-CLOSEOUT table.
- [ ] **Step 2:** Dispatch a reviewer on `f1d6756..0d87864` with the closeout's description of each commit. The question for the reviewer: does the cross-tenant ban now cover `apps/api`, `apps/web`, `packages/shared` and `e2e/` with no gap, and does every package resolve modules the way it runs?
- [ ] **Step 3:** Fix whatever the reviewer confirms, one commit per finding, before Task 1. If nothing is confirmed, record "reviewed, no findings" in the session ledger.

---

## Task 1: Shared vocabulary for M2

**Files:**
- Modify: `packages/shared/src/enums.ts`, `errors.ts`, `schemas/movement.ts`, `index.ts`
- Create: `packages/shared/src/schemas/edit-request.ts`, `transfer.ts`, `audit.ts`
- Modify: `apps/web/src/locales/{en,ar}/errors.json`
- Test: `packages/shared/src/schemas/m2.test.ts`, `enums.test.ts`

**Interfaces (produces):**
- `TransferStatus = { DISPATCHED, RECEIVED, PARTIALLY_RECEIVED, CANCELLED }`, `EditRequestKind = { VOID, CORRECT }`, `EditRequestStatus = { PENDING, APPROVED, REJECTED, CANCELLED }`, each with a `…Value` type, mirroring Prisma enums value for value.
- `EDIT_WINDOW_HOURS = 24`
- `CORRECTABLE_TYPES: readonly MovementTypeValue[]` = `OPENING_BALANCE, RECEIPT, ISSUE, RETURN_FROM_SITE, RETURN_TO_SUPPLIER, ADJUSTMENT`
- `ENTRY_MOVEMENT_TYPES` = `RECEIPT, ISSUE, RETURN_FROM_SITE, RETURN_TO_SUPPLIER, ADJUSTMENT, OPENING_BALANCE`. Remove `M1_MOVEMENT_TYPES` and update its importers.
- Error codes: `MOVEMENT_ALREADY_VOIDED`, `MOVEMENT_NOT_VOIDABLE`, `MOVEMENT_HAS_DEPENDENTS`, `EDIT_WINDOW_CLOSED`, `RETURN_SOURCE_INVALID`, `RETURN_EXCEEDS_ISSUED`, `EDIT_REQUEST_PENDING`, `EDIT_REQUEST_NOT_PENDING`, `TRANSFER_SAME_PROJECT`, `TRANSFER_NOT_IN_TRANSIT`, `TRANSFER_LINES_MISMATCH`, `PROJECT_HAS_TRANSFERS_IN_TRANSIT`. Each gets a JSDoc line saying when it fires.
- Schemas and their inferred types:
  - `createReturnFromSiteSchema`: `movementBase` + `returnDetailsSchema` fields + optional `sourceMovementId: uuid`.
  - `createReturnToSupplierSchema`: `movementBase` + return details + optional `supplier`, `docNo`.
  - `createAdjustmentSchema`: `movementBase` + `direction: 'IN' | 'OUT'` + `reason` (trimmed, 3–1000 chars, required) + optional `unitCost` (only allowed when `direction === 'IN'`, a refine on path `unitCost`).
  - `voidMovementSchema`: `{ reason: 3–1000 chars }`.
  - `movementInputByType`: a record from each `CORRECTABLE_TYPES` member to its create schema.
  - `correctMovementSchema`: `{ reason, replacement: unknown }`. The service validates `replacement` against `movementInputByType[target.type]`, because the type comes from the stored row, not the body.
  - `createEditRequestSchema`: discriminated on `kind`: `{ kind: 'VOID', movementId, reason }` | `{ kind: 'CORRECT', movementId, reason, replacement: unknown }`.
  - `decideEditRequestSchema`: `{ note?: ≤1000 }`.
  - `editRequestListQuerySchema`: `{ status?, cursor?, limit 1–100 default 50 }`.
  - `dispatchTransferSchema`: `{ fromProjectId, toProjectId, occurredAt, docNo?, note?, lines: [{ itemId, qty }] 1..100 }`, refined for `from ≠ to` (path `toProjectId`) and unique `itemId`s (path `lines`).
  - `receiveTransferSchema`: `{ occurredAt, lines: [{ lineId, receivedQty: decimalString(QTY_DP), zero allowed }] ≥1 }`, refined for unique `lineId`s.
  - `cancelTransferSchema`: `{ reason }`.
  - `transferListQuerySchema`: `{ direction?: 'incoming' | 'outgoing', status?, projectId?, cursor?, limit }`.
  - `auditListQuerySchema`: `{ entity?, entityId?, actorId?, from?, to?, cursor?, limit 1–200 default 50 }`, with `from ≤ to`.

- [ ] **Step 1: Write the failing tests** in `m2.test.ts`:
  - `createAdjustmentSchema` rejects a missing `reason`, rejects `unitCost` with `direction: 'OUT'` (issue path `['unitCost']`), and accepts `direction: 'IN'` without `unitCost`.
  - `createReturnFromSiteSchema` rejects `returnReason: 'OTHER'` with no note (path `['returnNote']`).
  - `dispatchTransferSchema` rejects `fromProjectId === toProjectId` (path `['toProjectId']`), a duplicate `itemId` (path `['lines']`), zero lines and 101 lines.
  - `receiveTransferSchema` accepts `receivedQty: '0'` and rejects `'-1'` and `'1.0001'`.
  - `createEditRequestSchema` rejects `kind: 'CORRECT'` without `replacement`.
  - In `enums.test.ts`: `CORRECTABLE_TYPES` excludes `VOID`, `TRANSFER_OUT` and `TRANSFER_IN`.
- [ ] **Step 2:** `pnpm --filter @raseed/shared test`. Expected: FAIL, the schemas are not exported.
- [ ] **Step 3:** Implement the interfaces above. Add each error code to both `errors.json` files (English text and an Arabic draft).
- [ ] **Step 4:** `pnpm --filter @raseed/shared test && pnpm --filter @raseed/web test -- locales`. Expected: PASS, locale parity included.
- [ ] **Step 5:** Commit `feat(shared): M2 vocabulary for returns, adjustments, voids, edit requests and transfers`.

---

## Task 2: Schema, migration, RLS and grants

**Files:**
- Modify: `apps/api/prisma/schema.prisma`, `apps/api/src/tenancy/tenant-models.ts`
- Create: `apps/api/prisma/migrations/<ts>_m2_corrections_transfers/migration.sql`
- Test: `apps/api/test/append-only.e2e-spec.ts`, `rls.e2e-spec.ts`, `cross-tenant-fk.e2e-spec.ts`, `ledger-checks.e2e-spec.ts` (extend each)

**Schema:**
- `Movement` gains:
  - `reason String? @db.VarChar(1000)`, used by `ADJUSTMENT` and `VOID`.
  - `replacesMovementId String? @db.Uuid`, set on a correction's new row, with a composite FK to `movements(companyId, id)` and `@unique`.
  - A real composite FK `transferLine` on `(companyId, transferLineId)` → `transfer_lines(companyId, id)`.
  - `editRequestId String? @db.Uuid`, with a composite FK.
  - `@@index([companyId, sourceMovementId])`.
- `Transfer`: `id`, `companyId`, `fromProjectId`, `toProjectId` (composite FKs to projects), `status TransferStatus @default(DISPATCHED)`, `occurredAt` (dispatch business date), `dispatchedById`, `docNo? VarChar(100)`, `note? VarChar(1000)`, `receivedAt?` (business date), `receivedById?`, `cancelledAt?`, `cancelledById?`, `cancelReason? VarChar(1000)`, `createdAt`, `updatedAt`. Plus `@@unique([companyId, id])`, `@@index([companyId, status])`, `@@index([companyId, toProjectId, status])` and `@@index([companyId, fromProjectId, status])`.
- `TransferLine`: `id`, `companyId`, `transferId`, `itemId`, `sentQty Decimal(18,3)`, `receivedQty Decimal(18,3)?`, `unitCost Decimal(18,4)?`. All references are composite. `@@unique([transferId, itemId])`. **No movement ids on the line.** The link runs one way only, `movements.transferLineId → transfer_lines`, and a line's out/in movements are found by `(transferLineId, type)`. Two-way foreign keys would make the first insert of either row impossible without a `DEFERRABLE` constraint, which Prisma cannot model. Add `@@index([companyId, transferLineId])` on `Movement`.
- `EditRequest`: `id`, `companyId`, `projectId`, `movementId`, `kind`, `status @default(PENDING)`, `proposed Json?`, `reason VarChar(1000)`, `requestedById`, `decidedById?`, `decidedAt?`, `decisionNote? VarChar(1000)`, `voidMovementId?`, `replacementMovementId?`, `createdAt`, `updatedAt`. `@@index([companyId, status, createdAt])`.

**Migration SQL, beyond what Prisma generates:**
- RLS `ENABLE` + `FORCE` + `tenant_isolation` on the three new tables, copying the M1 policy text.
- `REVOKE UPDATE, DELETE` on all three. Then:
  - `transfers`: `GRANT SELECT, INSERT`, plus `UPDATE ("status","receivedAt","receivedById","cancelledAt","cancelledById","cancelReason","updatedAt")`.
  - `transfer_lines`: `GRANT SELECT, INSERT`, plus `UPDATE ("receivedQty","unitCost")`.
  - `edit_requests`: `GRANT SELECT, INSERT`, plus `UPDATE ("status","decidedById","decidedAt","decisionNote","voidMovementId","replacementMovementId","updatedAt")`.
- `GRANT UPDATE ("sourceUnitCost") ON "movements" TO "raseed_app"` (D-018). The existing five-column grant stays.
- CHECKs:
  - `transfers_distinct_projects`: `"fromProjectId" <> "toProjectId"`
  - `transfer_lines_sent_positive`: `"sentQty" > 0`
  - `transfer_lines_received_range`: `"receivedQty" IS NULL OR ("receivedQty" >= 0 AND "receivedQty" <= "sentQty")`
  - `movements_reason_required`: `"type" NOT IN ('ADJUSTMENT','VOID') OR "reason" IS NOT NULL`
- A partial unique index `edit_requests_one_pending` on `("movementId") WHERE "status" = 'PENDING'`.
- Re-run the M1 `aclexplode` check so that `raseed_auth` holds nothing on the three new tables.

- [ ] **Step 1: Write the failing e2e tests:**
  - `append-only`: as `raseed_app`, `UPDATE movements SET "sourceUnitCost"` succeeds. `UPDATE movements SET "direction"` and `SET "reason"` fail with 42501. `DELETE FROM transfers`, `transfer_lines` and `edit_requests` fail with 42501. `UPDATE transfer_lines SET "sentQty"` and `UPDATE transfers SET "fromProjectId"` fail with 42501.
  - `rls`: a second tenant reads zero rows from each new table, and an insert with a foreign `companyId` fails.
  - `cross-tenant-fk`: a transfer line referencing another company's item fails with 23503.
  - `ledger-checks`: each of the four CHECKs fires with its constraint name, and a second `PENDING` request on one movement fails with 23505 on `edit_requests_one_pending`.
  - `tenant.extension.test.ts` (unit): the guard passes with the three models registered.
- [ ] **Step 2:** `pnpm --filter @raseed/api db:migrate:test` is not run yet. `pnpm --filter @raseed/api test:e2e -- append-only rls cross-tenant-fk ledger-checks`. Expected: FAIL, the tables and columns are missing.
- [ ] **Step 3:** Write the schema and migration, then `pnpm --filter @raseed/api db:migrate` (named `m2_corrections_transfers`), append the SQL above to the generated file, and `db:deploy:test`. Register the models in `TENANT_MODELS`.
- [ ] **Step 4:** The same e2e command, plus `pnpm --filter @raseed/api test`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): M2 schema with transfers, edit requests, void reasons, and least-privilege grants`.

---

## Task 3: Engine and guard: return cost from its issue, negatives judged on the final state

**Files:**
- Modify: `apps/api/src/valuation/replay.ts`, `valuation.service.ts`, `movements/movements.service.ts`
- Test: `replay.test.ts`, `valuation.service.test.ts`, `movements.service.test.ts`
- Docs: `docs/DECISIONS.md` (D-019)

**Interfaces (produces):**
- `LedgerMovement.sourceMovementId: string | null`, and `LEDGER_SELECT` and `toEngine` carry it.
- `ValuationService.lockLedgers(keys: { projectId: string; itemId: string }[]): Promise<Map<string, Decimal>>` locks the distinct items in ascending `itemId` and returns the available qty keyed `${projectId}:${itemId}`. `lockLedger` becomes a one-key call to it.
- `ValuationService.snapshotNegatives(keys): Promise<Map<string, string[]>>` replays each ledger read-only.
- `ValuationService.assertNoNewNegatives(before: Map<string, string[]>): Promise<void>` recomputes each ledger in `before` and throws `INSUFFICIENT_STOCK` `{ projectId, itemId, negativeAt, addedAt }` for the first ledger with an added position.
- `MovementsService.insertMovement(type, direction, input, specific, opts?: { skipActiveCheck?: boolean; skipBalanceGuard?: boolean }): Promise<{ id: string }>` does checks 1–6 of today's `create` minus the replay, so callers can batch several inserts before one guard. `create` becomes: snapshot → `insertMovement` → `assertNoNewNegatives` → read → audit.
- Remove `negativeWithout`. Its only caller now uses the snapshot path. Keep the cheap outer condition: an inbound-only request skips the snapshot, as today.

**Engine rule (D-019):** while folding, keep `costById: Map<id, Decimal>` of the unrounded `unitCost` of every contributing row so far. For an inbound row, the cost is the first of these that applies: `pricePending → 0`; `type === RETURN_FROM_SITE && sourceMovementId && costById.has(sourceMovementId) → costById.get(...)`; `sourceUnitCost`; `unitPrice`; the running average.

- [ ] **Step 1: Write the failing engine tests** (`replay.test.ts`):
  - `return from site re-enters at its issue's cost, not the current average`: receipt 100 @ 800, issue 60 (@800), receipt 50 @ 1000 (avg now 920), return 10 naming the issue. Assert the return's `unitCost` = `800.0000` and the balance avg = `(40·800 + 50·1000 + 10·800) / 100` = `900.0000`.
  - `a late price on the earlier receipt revalues the return that names the issue`: the same ledger with the first receipt pending; then price it at 700. The return's `unitCost` follows to `700.0000`.
  - `a return naming a voided issue falls back to the average`.
  - `a return with no source enters at the running average` (existing Q6 behaviour, pinned).
  - The cement example still passes unchanged.
- [ ] **Step 2:** `pnpm --filter @raseed/api test -- replay`. Expected: the first two FAIL (the return enters at the average).
- [ ] **Step 3:** Implement the rule. Then write the guard's unit tests in `valuation.service.test.ts`:
  - `lockLedgers takes item locks in ascending itemId order regardless of input order`, asserted on the sequence of `$queryRaw` calls.
  - `assertNoNewNegatives passes a ledger already negative at the same positions`.
  - `assertNoNewNegatives throws with addedAt for a new position`.
- [ ] **Step 4:** Refactor `create` onto `insertMovement` + snapshot + guard. `pnpm --filter @raseed/api test && pnpm --filter @raseed/api test:e2e -- movements item-card`. Expected: PASS with no change to M1's e2e assertions; the refactor is behaviour-preserving.
- [ ] **Step 5:** Write D-019. Commit `feat(api): a return takes its issue's replayed cost; negatives judged on a request's final state`.

---

## Task 4: Returns and adjustments

**Files:**
- Modify: `apps/api/src/movements/movements.service.ts`, `movements.controller.ts`
- Test: `apps/api/test/returns-adjustments.e2e-spec.ts` (create)

**Interfaces (produces):**
- `POST /movements/return-from-site` with `@Roles(STOREKEEPER, STORES_MANAGER)`, body `CreateReturnFromSiteInput`.
- `POST /movements/return-to-supplier`, same roles.
- `POST /movements/adjustment` with `@Roles(STORES_MANAGER)`. Direction comes from the body: an `IN` with `unitCost` stores it as `unitPrice`, and one without falls back to the average.
- `GET /movements/returnable-issues?projectId&itemId` with `@Roles(STOREKEEPER, STORES_MANAGER)`. Returns `{ id, occurredAt, qty, returnedQty, returnableQty, block, element }[]` for live `ISSUE`s with `returnableQty > 0`, newest first, at most 50.
- `MovementsService.returnedQtyAgainst(issueId): Promise<Decimal>` sums the live `RETURN_FROM_SITE` rows naming it, and is used by the validation and the listing.

**Return-from-site validation, after the ledger lock:** if `sourceMovementId` is given, the source must be a live `ISSUE` in the same `projectId` and `itemId`, else `RETURN_SOURCE_INVALID` (409). `qty` must be ≤ `issue.qty − returnedQtyAgainst(issue)`, else `RETURN_EXCEEDS_ISSUED` `{ returnableQty }`. `occurredAt` must be ≥ `issue.occurredAt`, else `VALIDATION_FAILED` on path `occurredAt`. Store `sourceMovementId`, `returnReason` and `returnNote`. `RETURN_TO_SUPPLIER` is outbound and goes through the M1 balance check and the guard.

- [ ] **Step 1: Write the failing e2e tests:**
  - `a storekeeper returns 10 of an issue of 60 and the return is valued at the issue's cost`, using the Task 3 numbers through HTTP.
  - `a return beyond what remains returnable is RETURN_EXCEEDS_ISSUED`: after two returns of 30 against an issue of 60, a third of 1 fails with `returnableQty: '0'`.
  - `a return naming another project's issue, or a receipt, is RETURN_SOURCE_INVALID`.
  - `a return dated before its issue is VALIDATION_FAILED on occurredAt`.
  - `OTHER without a note is 422`.
  - `return to supplier beyond the balance is INSUFFICIENT_STOCK`.
  - `an accountant cannot return (403); a storekeeper cannot adjust (403)`.
  - `an inbound adjustment without a cost enters at the average; an outbound one beyond the balance is INSUFFICIENT_STOCK`.
  - `an adjustment without a reason is 422`.
  - `returnable-issues lists remaining quantities and omits fully returned and voided issues`.
  - Every create writes a `MOVEMENT_CREATED` audit row whose `after` carries `returnReason` or `reason`.
- [ ] **Step 2:** `pnpm --filter @raseed/api test:e2e -- returns-adjustments`. Expected: FAIL with 404s.
- [ ] **Step 3:** Implement. The new response fields (`returnReason`, `returnNote`, `reason`, `sourceMovementId`) join `MOVEMENT_SELECT` and `toResponse`.
- [ ] **Step 4:** Re-run, plus the `movements` suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): returns from site and to supplier, and stock adjustments`.

---

## Task 5: Voids and direct corrections

**Files:**
- Create: `apps/api/src/movements/corrections.service.ts`, `movement-actions.ts` (+ `movement-actions.test.ts`)
- Modify: `movements.controller.ts`, `movements.module.ts`, `item-card.service.ts`
- Test: `apps/api/test/corrections.e2e-spec.ts` (create), `item-card.e2e-spec.ts` (extend)
- Docs: D-020

**Interfaces (produces):**
- `actionsFor(row: { type; createdById; createdAt; voided; transferLineId: string | null }, actor: { userId; role }, now: Date): { void: boolean; correct: boolean; requestEdit: boolean }`. This is pure and is the single source of the D-020 permission table:
  - Not voidable (`voided`, `VOID`, has `transferLineId`) → all false.
  - Company-wide role (SM or MANAGEMENT) → `void: true`. `correct` is true for SM, and for MANAGEMENT only when it is `CORRECTABLE_TYPES` (true). `requestEdit` is false.
  - Creator within `EDIT_WINDOW_HOURS` of `createdAt` → `void` true, `correct` true for correctable types, `requestEdit` false.
  - Creator after the window → `requestEdit` true only.
  - Anyone else → all false.
- `CorrectionsService.voidMovement(id: string, reason: string, ctx?: { editRequestId?: string }): Promise<{ voidMovementId: string }>`
- `CorrectionsService.correctMovement(id: string, reason: string, replacement: unknown, ctx?: { editRequestId?: string }): Promise<{ voidMovementId: string; replacementMovementId: string }>`
- `ctx.editRequestId` present means the caller is approval (Task 6): permission is the approver's role, which is always company-wide, and both rows get `editRequestId`.
- Routes:
  - `POST /movements/:id/void` with body `voidMovementSchema` and `@Roles(STOREKEEPER, STORES_MANAGER, MANAGEMENT)`.
  - `POST /movements/:id/correct` with body `correctMovementSchema` and `@Roles(STOREKEEPER, STORES_MANAGER, MANAGEMENT)`.
  - Both return the movements created.
- The item card rows gain `voidReason: string | null` (from the live VOID row targeting it), `replacedBy: string | null`, `transferId: string | null`, `createdById` and `actions`.

**Void algorithm:**
1. Read the target (NOT_FOUND).
2. `assertCanAccess` and `assertWritable` on its project.
3. Lock its ledger.
4. Re-read it under the lock.
5. If already voided → `MOVEMENT_ALREADY_VOIDED`. If `VOID` or a transfer row → `MOVEMENT_NOT_VOIDABLE`. If an `ISSUE` with live returns naming it → `MOVEMENT_HAS_DEPENDENTS`. If a permission check via `actionsFor` fails → `EDIT_WINDOW_CLOSED` (403) for the creator after 24h, `FORBIDDEN` otherwise.
6. Snapshot negatives.
7. Insert the VOID: opposite direction, same qty, the target's `occurredAt`, `voidsMovementId`, `reason`, `createdById` = the actor.
8. Set `target.voided = true`.
9. `assertNoNewNegatives`.
10. Write the audit row `MOVEMENT_VOIDED` (before: the target summary; after: `{ voidMovementId, reason, editRequestId? }`).

The back-date limit does not apply to a VOID: it reverses a row at that row's own date.

**Correct:**
- Validate `replacement` against `movementInputByType[target.type]`. Its `projectId` must equal the target's, else `VALIDATION_FAILED` on path `replacement.projectId`.
- Lock both ledgers in one `lockLedgers` call, then snapshot both.
- Do the void steps without their own guard, then call `insertMovement` for the replacement with `replacesMovementId`.
- Run one `assertNoNewNegatives` over both ledgers.
- Write the audit row `MOVEMENT_CORRECTED`.
- The replacement passes the full create checks (back-date by the actor's role, inactive item, return source rules).

- [ ] **Step 1: Write the failing unit tests** (`movement-actions.test.ts`):
  - The creator at 23h59m → void and correct, at 24h00m → requestEdit only. Measured from `createdAt` with a back-dated `occurredAt` a month earlier.
  - Another storekeeper → nothing.
  - An accountant → nothing.
  - MANAGEMENT and SM → void, correct, no requestEdit.
  - A transfer row, a VOID row or a voided row → nothing for every role.
- [ ] **Step 2: Write the failing e2e tests** (`corrections.e2e-spec.ts`):
  - `the creator voids their own receipt within 24h; the balance and the card reflect it, struck through with the reason`.
  - `after 24h the creator's void is EDIT_WINDOW_CLOSED`. Age the row with the admin client setting `createdAt`, which the owner role may write.
  - `a stores manager voids a week-old movement`.
  - `voiding a receipt whose stock was issued is INSUFFICIENT_STOCK and writes nothing` (Review Focus 1).
  - `correcting that receipt from 100 to 95 succeeds; correcting it to 80 is INSUFFICIENT_STOCK` (Review Focus 1).
  - `correcting an issue onto a different item moves the quantity between both ledgers`.
  - `a second void is MOVEMENT_ALREADY_VOIDED; voiding a VOID is MOVEMENT_NOT_VOIDABLE`.
  - `voiding an issue with a live return is MOVEMENT_HAS_DEPENDENTS`.
  - `voiding a voided receipt's late price: setPrice is still PRICE_NOT_PENDING` (M1 residue, pinned end to end).
  - `two concurrent voids of one movement: exactly one succeeds`.
  - `the card returns actions per row matching actionsFor`.
  - Audit rows exist for both operations.
- [ ] **Step 3:** Run both. Expected: FAIL.
- [ ] **Step 4:** Implement. Run `pnpm --filter @raseed/api test && pnpm --filter @raseed/api test:e2e -- corrections item-card movements`. Expected: PASS.
- [ ] **Step 5:** Write D-020. Commit `feat(api): voids and corrections under the 24h window, judged on the final ledger`.

---

## Task 6: Edit requests

**Files:**
- Create: `apps/api/src/edit-requests/edit-requests.service.ts`, `.controller.ts`, `.module.ts`
- Modify: `app.module.ts`
- Test: `apps/api/test/edit-requests.e2e-spec.ts`
- Docs: D-021

**Interfaces (produces):**
- `POST /edit-requests` with `@Roles(STOREKEEPER)` and body `createEditRequestSchema`. The target must be in scope, not voided, voidable per D-020, and created by the caller (`FORBIDDEN` otherwise). For `CORRECT`, `replacement` is validated now against the target type's schema (422 on failure) and stored as `proposed`. A unique violation on `edit_requests_one_pending` → `EDIT_REQUEST_PENDING`. Audit `EDIT_REQUEST_CREATED`.
- `GET /edit-requests?status&cursor&limit`: STORES_MANAGER sees all, STOREKEEPER sees their own, other roles get 403. Each row: `{ id, kind, status, reason, createdAt, requestedBy: { id, name }, movement: <the movement summary + item code/names>, proposed, decidedBy?, decidedAt?, decisionNote? }`.
- `POST /edit-requests/:id/approve` with `@Roles(STORES_MANAGER)` and body `decideEditRequestSchema`:
  1. `SELECT … FOR UPDATE` the request.
  2. If its status is not `PENDING` → `EDIT_REQUEST_NOT_PENDING`.
  3. Call `CorrectionsService.voidMovement` or `.correctMovement` with `{ editRequestId }`.
  4. Set `APPROVED` with the decider, the time and the result ids.
  5. Audit `EDIT_REQUEST_APPROVED`.

  An error from step 3 propagates and rolls back. The request stays `PENDING`.
- `POST /edit-requests/:id/reject` with `@Roles(STORES_MANAGER)` → `REJECTED`, audited.
- `POST /edit-requests/:id/cancel` with `@Roles(STOREKEEPER)`, the requester only → `CANCELLED`, audited.
- `GET /edit-requests/pending-count` with `@Roles(STORES_MANAGER)` → `{ count }`, for the nav badge. §7.8's alert is M3.

- [ ] **Step 1: Write the failing e2e tests:**
  - `full approval flow: storekeeper corrects a 2-day-old issue via request; manager approves; card shows the original struck through and the replacement; both rows carry editRequestId`.
  - `a VOID request approved voids the movement`.
  - `reject leaves the ledger untouched`.
  - `the requester cancels their pending request; a second user cannot (403)`.
  - `a second pending request on one movement is EDIT_REQUEST_PENDING; after rejection a new one is accepted`.
  - `a request for someone else's movement is FORBIDDEN`.
  - `an invalid replacement is 422 at submit time`.
  - `two concurrent approvals: one APPROVED, one EDIT_REQUEST_NOT_PENDING, exactly one VOID row` (Review Focus 4).
  - `approving after a direct void is MOVEMENT_ALREADY_VOIDED and the request stays PENDING` (Review Focus 4).
  - `an approval that would go negative is INSUFFICIENT_STOCK and the request stays PENDING`.
  - `a storekeeper lists only their own requests; an accountant gets 403`.
  - `cross-tenant: another company's request id is NOT_FOUND on approve`.
- [ ] **Step 2:** `pnpm --filter @raseed/api test:e2e -- edit-requests`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Re-run. Expected: PASS.
- [ ] **Step 5:** Write D-021. Commit `feat(api): edit requests with manager approval executed as void plus replacement`.

---

## Task 7: Transfers

**Files:**
- Create: `apps/api/src/transfers/transfers.service.ts`, `.controller.ts`, `.module.ts`
- Modify: `valuation/valuation.service.ts` (propagation), `projects/projects.service.ts` (archive guard), `movements/item-card.service.ts` (`inTransitQty`), `app.module.ts`
- Test: `apps/api/test/transfers.e2e-spec.ts`, `valuation.service.test.ts`
- Docs: D-018, D-022

**Interfaces (produces):**
- `POST /transfers` with `@Roles(STOREKEEPER, STORES_MANAGER)`, body `dispatchTransferSchema`:
  1. `assertCanAccess(from)`.
  2. `assertWritable(from)` and `assertWritable(to)`; the destination must exist in this company (NOT_FOUND).
  3. Back-date check.
  4. `lockLedgers` over the lines, then snapshot.
  5. Insert the transfer.
  6. Per line: insert the `TransferLine`, then a `TRANSFER_OUT` through `insertMovement` (with `skipActiveCheck`) carrying that `transferLineId` at insert. `transferLineId` is not an updatable column.
  7. `assertNoNewNegatives`.
  8. Write `line.unitCost` from the replayed out-movement.
  9. Audit `TRANSFER_DISPATCHED`.

  Returns the detail.
- `POST /transfers/:id/receive` with `@Roles(STOREKEEPER, STORES_MANAGER)`, body `receiveTransferSchema`:
  1. Lock the transfer `FOR UPDATE`.
  2. If its status is not `DISPATCHED` → `TRANSFER_NOT_IN_TRANSIT`.
  3. `assertCanAccess(to)` and `assertWritable(to)`.
  4. The line ids must equal the transfer's set exactly, else `TRANSFER_LINES_MISMATCH`. `receivedQty > sentQty` → `VALIDATION_FAILED` on `lines.N.receivedQty`. `occurredAt` < the dispatch `occurredAt` → `VALIDATION_FAILED` on `occurredAt`.
  5. `lockLedgers(to, items)`.
  6. For each line with `receivedQty > 0`, insert a `TRANSFER_IN` with `sourceUnitCost = line.unitCost`, `sourceMovementId` = the line's live `TRANSFER_OUT` id, `transferLineId`, and `skipActiveCheck`. Set every line's `receivedQty`, zero included.
  7. The status is `RECEIVED` if every line has `receivedQty == sentQty`, else `PARTIALLY_RECEIVED`.
  8. Recompute the destination ledgers.
  9. Audit `TRANSFER_RECEIVED` with `after.discrepancies: [{ lineId, itemId, shortQty, shortValue }]`.
- `POST /transfers/:id/cancel` with `@Roles(STOREKEEPER, STORES_MANAGER, MANAGEMENT)`, body `cancelTransferSchema`:
  1. Lock the transfer.
  2. If not `DISPATCHED` → `TRANSFER_NOT_IN_TRANSIT`.
  3. `assertCanAccess(from)` and `assertWritable(from)`.
  4. Lock the ledgers.
  5. Per line, insert a VOID of the `TRANSFER_OUT` (the D-020 void steps without the voidable check, at the dispatch's `occurredAt`) and set `voided`.
  6. Set `CANCELLED` and the cancel fields.
  7. Recompute.
  8. Audit `TRANSFER_CANCELLED`.
- `GET /transfers?direction&status&projectId&cursor&limit`:
  - A scoped role (STOREKEEPER, ACCOUNTANT) sees transfers with `toProjectId = home` (incoming) or `fromProjectId = home` (outgoing). §7.5: a destination storekeeper sees only those addressed to it, which this satisfies, because an outgoing transfer is their own.
  - Company-wide roles see all.
  - Each row: `{ id, status, from: {id,name}, to: {id,name}, occurredAt, receivedAt, lineCount, hasDiscrepancy, discrepancyValue }`.
- `GET /transfers/:id`: header plus lines `{ id, item: {id, code, nameEn, nameAr, unit}, sentQty, receivedQty, unitCost, shortQty, shortValue }`. Plus `canReceive` and `canCancel`, computed server-side from the role, scope and status.
- `ValuationService.recompute(projectId, itemId)` gains the propagation (D-018), with a worklist starting at `[(projectId,itemId)]` and `visited` counting:
  1. Recompute the ledger.
  2. For each `TRANSFER_OUT` in it whose stored `unitCost` changed, update `transfer_lines.unitCost`.
  3. If the line has a live `TRANSFER_IN` (found by `transferLineId`), update that movement's `sourceUnitCost` and enqueue `(toProjectId, itemId)`.

  Stop when the worklist is empty. Throw `INTERNAL` after 100 ledgers. The item lock covers every project's ledger of that item, so no new lock is needed. Return the *first* ledger's result, as today.
- `ProjectsService.archive` refuses with `PROJECT_HAS_TRANSFERS_IN_TRANSIT` (409) when a `DISPATCHED` transfer names the project on either side.
- `GET /stock-balance` (the item card's balance) gains `inTransitQty`: the sum of `sentQty` over `DISPATCHED` lines for the item, outgoing from or incoming to the projects in scope. It is reported separately from `qty` (§7.5: in-transit belongs to neither store).

- [ ] **Step 1: Write the failing e2e tests** (`transfers.e2e-spec.ts`):
  - `full flow: dispatch 2 lines from A to B; A's balance drops; in-transit shows; B receives one line short; status PARTIALLY_RECEIVED; B's TRANSFER_IN enters at A's average; the discrepancy value = short × unitCost`.
  - `full receipt gives RECEIVED and no discrepancy`.
  - `cancel restores A's balance and leaves the transfer CANCELLED; the out rows are struck through on A's card`.
  - `receive and cancel racing: one wins, the other is TRANSFER_NOT_IN_TRANSIT; never both` (Review Focus 2). Use the `raceOnCompanyLock` pattern adapted to the transfer row.
  - `a late price on A's pending receipt after B received revalues B's TRANSFER_IN, B's balance, and an issue B made from it` (Review Focus 3).
  - `dispatch beyond A's balance is INSUFFICIENT_STOCK and creates no transfer`.
  - `dispatch to the same project is 422; to another company's project is NOT_FOUND; to an archived one is PROJECT_ARCHIVED`.
  - `B's storekeeper cannot dispatch from A (403) and cannot cancel (403); A's storekeeper cannot receive (403)`.
  - `A's storekeeper lists A's outgoing; C's storekeeper sees neither`.
  - `receive with a missing line is TRANSFER_LINES_MISMATCH; receivedQty > sent is 422; dated before dispatch is 422`.
  - `archiving A or B with a DISPATCHED transfer is PROJECT_HAS_TRANSFERS_IN_TRANSIT; after receipt it succeeds` (Review Focus 5).
  - `voiding a TRANSFER_OUT directly is MOVEMENT_NOT_VOIDABLE`.
  - `an inactive item can be dispatched and received`.
  - Audit rows exist for all three operations.
- [ ] **Step 2: Write the failing unit test** in `valuation.service.test.ts`: `propagation stops at a fixpoint across A→B then B→A`. With a stubbed Prisma, assert each ledger is recomputed at most twice and the cap is not hit.
- [ ] **Step 3:** `pnpm --filter @raseed/api test:e2e -- transfers`. Expected: FAIL.
- [ ] **Step 4:** Implement. `pnpm --filter @raseed/api test && pnpm --filter @raseed/api test:e2e`. Expected: PASS, the full e2e suite included (propagation touches every write).
- [ ] **Step 5:** Write D-018 and D-022. Commit `feat(api): two-step transfers with in-transit state, discrepancies and cross-ledger cost propagation`.

---

## Task 8: Audit log reader

**Files:**
- Create: `apps/api/src/audit/audit.controller.ts`
- Modify: `audit.service.ts`, `audit.module.ts`
- Test: `apps/api/test/audit-log.e2e-spec.ts`
- Docs: D-023

**Interfaces (produces):** `GET /audit-logs` with `@Roles(MANAGEMENT)`, query `auditListQuerySchema`. It returns `{ rows: { id, at, action, entity, entityId, actor: { id, name } | null, before, after, ip, deviceId }[], nextCursor }`, newest first, with a `(at, id)` keyset cursor encoded like the item card's. `AuditService.list(query)`.

- [ ] **Step 1: Write the failing e2e tests:**
  - `management reads its company's trail newest first, filtered by entity and entityId`.
  - `paging is stable across an insert between pages`.
  - `stores manager, storekeeper and accountant get 403`.
  - `another company's rows never appear`.
  - `a garbage cursor is 422`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Write D-023. Commit `feat(api): management's audit log reader`.

---

## Task 9: Web: the entry screen's new types, and correct/request modes

**Files:**
- Modify: `apps/web/src/routes/MovementEntry.tsx`, `api/queries.ts`, `App.tsx`, `locales/{en,ar}/movements.json`
- Create: `apps/web/src/components/ReturnSourcePicker.tsx`
- Test: `MovementEntry.test.tsx`, `ReturnSourcePicker.test.tsx`

**Interfaces (produces):**
- The type selector offers Receipt, Issue, Return from site, Return to supplier, and Transfer. Transfer navigates to `/transfers/new`. Adjustment and Opening balance appear for `STORES_MANAGER` only.
- Return types show a reason select (the four reasons, with the note required for OTHER, both enforced by the shared schema). Return from site shows `ReturnSourcePicker` after an item is picked: it lists `returnable-issues`, and choosing one caps the quantity hint at `returnableQty`. "Not from a specific issue" is a valid choice.
- Adjustment shows direction (IN/OUT), a required reason, and a cost field for IN only.
- New routes:
  - `/movements/:id/correct` with mode `correct`: the form is prefilled from the movement, the type is locked, and a reason field is required. It submits to `POST /movements/:id/correct`.
  - `/movements/:id/request-edit` with mode `request`: the same form, prefilled, a reason, and a choice between "Correct it" and "Void it". It submits to `POST /edit-requests`.
  - Both routes allow every role that the server's `actions` flag may permit. The server decides.

- [ ] **Step 1: Write the failing tests:**
  - `a storekeeper sees Return from site and Return to supplier and no Adjustment; a stores manager sees Adjustment`.
  - `OTHER without a note shows the field error and sends nothing`.
  - `picking a source issue shows its returnable quantity with Western digits in Arabic`.
  - `the correct mode prefills qty and locks the type, and submits replacement and reason`.
  - `RETURN_EXCEEDS_ISSUED renders its translated message`.
  - `the request mode posts kind CORRECT with replacement`.
- [ ] **Step 2:** `pnpm --filter @raseed/web test -- MovementEntry ReturnSourcePicker`. Expected: FAIL.
- [ ] **Step 3:** Implement. If `MovementEntry.tsx` passes ~350 lines, split the per-type field groups into `components/movement-fields/*.tsx`.
- [ ] **Step 4:** Re-run, plus `pnpm lint:rtl`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(web): returns, adjustments, and correct/request modes on the entry screen`.

---

## Task 10: Web: card actions, void dialog, edit-requests screen

**Files:**
- Create: `apps/web/src/components/VoidDialog.tsx`, `routes/EditRequests.tsx`
- Modify: `components/CardTable.tsx`, `routes/ItemCard.tsx`, `components/AppNav.tsx`, `App.tsx`, `api/queries.ts`, locales
- Test: `CardTable.test.tsx`, `VoidDialog.test.tsx`, `EditRequests.test.tsx`

**Interfaces (produces):**
- Each card row renders only the actions its `actions` flags allow: Void (opens `VoidDialog`), Correct (→ `/movements/:id/correct`), Request change (→ `/movements/:id/request-edit`). A struck-through row shows `voidReason`, and a transfer row links to `/transfers/:transferId`.
- `VoidDialog` is a native `<dialog>`, never `window.confirm` (the browser-automation rule, and it is RTL-safe). It requires a reason of at least 3 characters, posts the void, and invalidates the card query on success.
- `/edit-requests` (STOREKEEPER and STORES_MANAGER):
  - The manager sees the pending queue, each with the original movement beside the proposed values (changed fields highlighted), plus Approve and Reject with an optional note. A rejected approval shows the translated error in place and the request stays in the list.
  - The storekeeper sees their own requests with a status badge and Cancel while pending.
- The nav shows Edit requests, with the pending count badge for STORES_MANAGER.

- [ ] **Step 1: Write the failing tests:**
  - `a row with actions.void shows Void; without, nothing`.
  - `a voided row is struck through and shows its reason`.
  - `the void dialog will not submit an empty reason`.
  - `approve calls the endpoint and removes the request from the queue`.
  - `an approval error MOVEMENT_ALREADY_VOIDED renders translated and keeps the row`.
  - `the changed fields are highlighted in the comparison`.
  - `the storekeeper's list offers Cancel only on PENDING`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Re-run, plus `pnpm lint:rtl`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(web): void and correct from the item card, and the edit-requests queue`.

---

## Task 11: Web: transfers screens

**Files:**
- Create: `apps/web/src/routes/Transfers.tsx`, `TransferNew.tsx`, `TransferDetail.tsx`, `locales/{en,ar}/transfers.json`
- Modify: `App.tsx`, `AppNav.tsx`, `api/queries.ts`, `i18n/index.ts` (register the namespace)
- Test: one `*.test.tsx` per route

**Interfaces (produces):**
- `/transfers` has Incoming / Outgoing tabs (company-wide roles get an All tab and a project filter). Status badges: in transit (amber), received (green), short (red, with the discrepancy value), cancelled (slate).
- `/transfers/new` (STOREKEEPER, STORES_MANAGER):
  - The source is the home project for a storekeeper and a select for a stores manager.
  - The destination is a select of the other active projects.
  - The date, the doc number and the note.
  - Lines of item picker plus qty, each with the available-quantity line M1's entry screen uses. Add and remove line.
  - Submit posts `dispatchTransferSchema`.
- `/transfers/:id`: header and lines. When `canReceive`, a received-quantity input per line, prefilled with `sentQty`, with any shortfall highlighted red before submit, and a confirm. When `canCancel`, a cancel with reason via the same `<dialog>` pattern.

- [ ] **Step 1: Write the failing tests:**
  - `a storekeeper's dispatch form fixes the source to the home project and excludes it from destinations`.
  - `a duplicate item line is refused client-side by the shared schema`.
  - `receiving a line short highlights it and shows the short value from the server only after submit`. The client never multiplies (Global Constraints).
  - `canReceive false hides the receive form`.
  - `TRANSFER_NOT_IN_TRANSIT renders translated`.
  - `the list's red badge shows the discrepancy value with Western digits in Arabic`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Re-run, plus `pnpm lint:rtl`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(web): transfer list, dispatch and receive screens`.

---

## Task 12: Web: audit log screen

**Files:**
- Create: `apps/web/src/routes/AuditLog.tsx` (+ test)
- Modify: `App.tsx` (`/settings/audit`, `RequireRole [MANAGEMENT]`), `AppNav.tsx`, `api/queries.ts`, `locales/{en,ar}/settings.json`

**Interfaces (produces):** a paged table showing time (the reader's local day, per D-017), actor, action (a translated label per action code, with the raw code as fallback), entity, and an expandable before/after. Filters for entity and date range. A "Load more" button driven by `nextCursor`.

- [ ] **Step 1: Write the failing tests:**
  - `non-management is redirected`.
  - `rows render translated actions with an unknown code falling back to the raw code`.
  - `Load more appends the next page`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Re-run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(web): management's audit log screen`.

---

## Task 13: Browser e2e for both flows, and the close-out

**Files:**
- Create: `e2e/m2-flow.spec.ts`, `docs/M2-CLOSEOUT.md`
- Modify: `HANDOVER.md` §17, `docs/DECISIONS.md` (check D-018…D-023 are all present)

- [ ] **Step 1: Write `m2-flow.spec.ts`**, in Arabic and against the built bundle as M1's spec runs. It needs three users (a storekeeper at A, a storekeeper at B, and a stores manager) seeded through the API in `beforeAll`, as `m1-flow.spec.ts` does.
  - **Transfer:**
    1. Storekeeper A receives 100 and dispatches 40 to B.
    2. Storekeeper B opens the transfer, receives 35, and sees the shortfall highlighted.
    3. The manager's transfer list shows the red short badge with the value.
    4. A's card shows 60, and B's card shows 35 at A's unit cost.
  - **Approval:**
    1. Storekeeper A issues 10. The row's `createdAt` is aged past 24h via the admin client.
    2. A opens the card and sees only Request change. A requests a correction to 8.
    3. The manager approves it on `/edit-requests`.
    4. A's card shows the 10 struck through with the reason, and an 8 issue.
- [ ] **Step 2:** `pnpm test:e2e:browser`. Expected: the 4 M1 tests and the new ones pass.
- [ ] **Step 3:** Tick §17 "Inter-project transfers with in-transit state", "Returns with reason" and "24h lock with manager approval". Note the residue below each in the M1 style: the discrepancy alert surface waits for M3's alerts engine, and so does in-transit reporting beyond the balance and list.
- [ ] **Step 4:** Run the full gate: `pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm --filter @raseed/api test:e2e && pnpm test:e2e:guard && pnpm test:e2e:browser`. Record the counts.
- [ ] **Step 5:** Write `docs/M2-CLOSEOUT.md` in M1-CLOSEOUT's shape: suite table, what M2 delivered, decisions added, owed to Saif (new Arabic keys for the language review; D-021's "approver executes" and D-022's "shortfall is final" as client questions), known gaps, and deferred items.
- [ ] **Step 6:** Commit `docs: close out M2`.

---

## Deferred to M3 and beyond

- **The discrepancy and pending-approval red alerts** (§7.8) are M3's alerts engine. M2 stores everything they read: `TransferLine` short quantities and values, `EditRequest.status`, and the `DISPATCHED` age from `Transfer.occurredAt`.
- **The "transfer not received after N days" alert** is M3, for the same reason. It also needs a company setting.
- **In-transit reporting** beyond the list and the balance's `inTransitQty` is M3's reports.
- **Correcting a received transfer** has no workflow. D-022 makes the shortfall final, and a later fix is an `ADJUSTMENT` with a reason.
- **"Require approval for issues beyond plan"** (§7.6) waits for M3's plan lines. `Project.requireApprovalOverPlan` exists, and that approval will reuse the `EditRequest` machinery or a sibling.
- **READ_ONLY enforcement** on every M2 mutation is M6's global guard. No M2 endpoint is exempt.
- **Offline replay of voids, corrections and transfers** is M5. `clientCommandId` exists on `movements`. Transfers and edit requests will need their own idempotency key when the outbox lands.
