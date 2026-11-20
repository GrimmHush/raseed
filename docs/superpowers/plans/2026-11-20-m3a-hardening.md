# M3a Hardening: Close the Known Gaps Before M3b Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the code gaps listed in `docs/M3A-CLOSEOUT.md` and `docs/M2-CLOSEOUT.md` under "Known gaps", and record the owner's sign-off on the open client questions, so M3b starts from a clean base.

**Architecture:** These are small, local fixes to existing modules. There is one additive migration. Business rules stay in the API, and the web shows the server's verdicts.

**Tech Stack:** Unchanged.

**Spec:** `HANDOVER.md` (binding); `docs/DECISIONS.md` D-016…D-028; `docs/M2-CLOSEOUT.md` and `docs/M3A-CLOSEOUT.md` (the gap lists this plan closes).

**Branch:** `m3a-hardening` from `master` at `2a54e5d`.

## Global Constraints

These are the M1, M2 and M3a Global Constraints, word for word. In particular:
- tenancy and RLS;
- grants to `raseed_app` only, REVOKE before column grants;
- no client-side formulas, Decimal only;
- stable error codes with both locale halves, logical CSS;
- zod from `@raseed/shared` on every endpoint;
- audit inside the transaction;
- tests proven to fail first;
- never `pnpm dev`;
- migrations via `prisma migrate diff` and `db:deploy`, never `migrate dev`, never a reset;
- every server and web day in the company zone (D-024).

## Decisions this plan makes

The owner asked the builder to settle these by judgement. They are recorded in Task 1.

- **D-029: owner sign-off.**
  - The Arabic copy is accepted as is.
  - Each client question stays as implemented:
    - §4 catalog writes: STORES_MANAGER only.
    - D-015: every user takes a seat.
    - D-021: the approver executes.
    - D-022: a shortfall is final.
    - D-026: only storekeepers are held, as refined by M3a-R10 and this plan's H-R1.
    - D-027: the thresholds as built.
  - The controller rulings from M2 and M3a are accepted.
  - The three deployment items become M7 requirements:
    - a shared rate-limit store, Redis via `@nestjs/throttler` storage, before any second instance;
    - a deploy checklist line setting `TRUST_PROXY` to the platform's real hop count (Railway: 1);
    - a per-account failed-login counter (one row per account, updated in place: `failedLoginCount` and `lastFailedLoginAt`). This avoids one row per attempt and the write amplification that would cause.
- **H-R1: R10 refined.** A storekeeper's direct correction of an ISSUE is refused for the plan only when it **raises** the actual of a line that ends over plan. A correction that lowers or keeps a line's actual, or only changes tags or date, is allowed. On a `PLAN_APPROVAL_REQUIRED` refusal in correct mode, the web offers "Request approval". That files a CORRECT edit request, which the API accepts at any age (D-021).
- **H-R2: zero minimum.** A minimum of 0 means "no minimum alert". MIN_QTY fires only when the effective minimum is above 0 and the balance is at or below it.
- **H-R3: archived projects in item-card actions.** `actionsFor` returns no actions for a row whose project is ARCHIVED. The service already refuses those writes, so the card now stops offering them.

## Review Focus

1. **Plan-line uniqueness made case-insensitive while duplicates already exist.** The migration must detect existing case-duplicates and refuse with a clear message, not fail halfway. *H2.*
2. **A correction that lowers an over-plan line.** It must be allowed, and one that raises it must still be refused. *H3.*
3. **Impossible calendar days** (2026-02-30) are refused by every day schema and helper with a 422, never a 500. *H4.*
4. **A deactivated asset** cannot be assigned, but can still be returned and read. *H2.*
5. **Card actions on an archived project** are absent, and the API still refuses. *H5.*

---

## Task H1: Owner sign-off and close-out notes

**Files:** `docs/DECISIONS.md` (D-029), `docs/M2-CLOSEOUT.md` and `docs/M3A-CLOSEOUT.md` (a one-line "Resolved by D-029 / closed in m3a-hardening" note on each item this plan resolves; written last, in H6).

- [ ] Write D-029 (Context, Decision, Consequences) from the bullet above, including the three M7 requirements as numbered items.
- [ ] Commit `docs: D-029, owner sign-off on client questions and the M7 deployment requirements`.

## Task H2: API and data: asset lifecycle and case-insensitive plan lines

**Files:** `apps/api/prisma/schema.prisma` + a new migration; `apps/api/src/assets/*`; `apps/api/src/plans/*`; shared asset schemas; tests in `assets.e2e-spec.ts`, `plans.e2e-spec.ts`, `append-only.e2e-spec.ts` (grants).

**Changes:**
- **Asset deactivation:** `updateAssetSchema` gains `active?: boolean` (STORES_MANAGER). Assigning an inactive asset → 409 `ASSET_INACTIVE` (new code, en and ar). Returns and reads still work. `GET /assets` keeps listing inactive assets with `active: false`.
- **Return notes:** a new column `asset_assignments."returnNotes" VARCHAR(1000)`, added to the assignment UPDATE grant. A return writes `returnNotes`, and the issue `notes` are never overwritten. Detail and history return both.
- **Empty strings become null:** on asset create and update, a blank `category` or `notes` is stored as null, normalised in the service.
- **Case-insensitive plan-line uniqueness:**
  - Replace `plan_lines_unique` with a unique index on `("projectId","itemId", lower(coalesce(block,'')), lower(coalesce(element,'')))`.
  - Before creating the index, the migration runs a DO block. If case-duplicates exist, it RAISEs an exception listing them (project, item, values), so a deploy fails loudly and atomically.
  - The 23505 translation to `PLAN_LINE_TAKEN` keeps working.
- **Tests:**
  - an inactive asset's assign is 409 and its return is 201;
  - a return keeps the issue notes and stores the return notes;
  - a blank category is stored as null;
  - "Block A" then "block a" on the same item is 409 PLAN_LINE_TAKEN;
  - grants: `returnNotes` is updatable.

- [ ] Steps: failing tests → migration (diff + hand SQL, deploy to dev and test, no drift) → implement → full api e2e → commit `feat(api): asset deactivation and return notes; plan lines unique regardless of case`.

## Task H3: R10 refined (H-R1), and the request path from correct mode

**Files:** `apps/api/src/plans/plans.service.ts`, `apps/api/src/movements/corrections.service.ts`, `apps/web/src/routes/MovementEntry.tsx`, tests (`plans.e2e-spec.ts`, `MovementEntry.test.tsx`), D-026 amended.

**Interfaces:** `PlansService.assertCorrectionWithinPlan(projectId, before: {itemId, tags, qty}, after: {itemId, tags, qty})`. It refuses `PLAN_APPROVAL_REQUIRED` only for lines whose actual after the correction is above both planned and the line's actual before it. It reuses the same actuals query; do not add a second plan SQL. It is STOREKEEPER only, as before.

- [ ] Tests:
  - lowering an issue on an over-plan line from 5 to 3 → 201;
  - a tag-only change on an over-plan line → 201;
  - raising it → 409;
  - moving to an item over plan → 409;
  - web: correct mode on PLAN_APPROVAL_REQUIRED shows "Request approval", which posts `{kind:'CORRECT', movementId, reason, replacement}` with the exact refused body.
- [ ] Implement, then run plans, corrections and edit-requests e2e, the web suite, lint and typecheck. Amend D-026. Commit `fix: a correction is held to the plan only when it raises an over-plan line (H-R1)`.

## Task H4: Strict days, DST-gap day starts, zero minimum

**Files:** `packages/shared/src/time.ts` (+ tests), `packages/shared/src/schemas/*` (every day-string schema uses one strict `calendarDay`), `apps/api/src/alerts/alerts.service.ts` (MIN_QTY), D-027 amended.

- [ ] Changes:
  - **Strict days:** `parseDay` rejects impossible days, so `addDays('2026-02-30', 0)` throws. Every shared day schema refuses them with 422.
  - **DST-gap day starts:** `zonedDayBounds` returns a start such that `dayInZone(start, tz) === day`. When local midnight falls in a DST gap (Asia/Beirut, America/Havana), the start is the first existing instant of that day.
  - **Zero minimum:** MIN_QTY requires an effective minimum above 0 (H-R2).
- [ ] Tests:
  - `zonedDayBounds('2026-03-29','Asia/Beirut')` (the gap day) starts on the 29th local;
  - Kolkata start is 18:30Z on the previous day;
  - New York days are 23h and 25h on its DST days;
  - an impossible day is refused by the shared schemas;
  - alerts: a minimum of 0 with a balance of 0 raises no MIN_QTY alert.
- [ ] Commit `fix(shared): strict calendar days and DST-gap day starts; a zero minimum raises no alert`.

## Task H5: Web: card tags, archived actions, apartment reset, asset lifecycle UI

**Files:** `apps/api/src/movements/movement-actions.ts` + `item-card.service.ts` (H-R3: archived-project rows get no actions), `apps/web/src/components/CardTable.tsx` (block / floor / element column, shown only when some row has a tag), `MovementEntry.tsx` (apartment clears after a successful save, like item and qty), `routes/AssetDetail.tsx` and `AssetDialogs.tsx` (Deactivate/Reactivate for SM; a deactivated asset shows a badge and no Assign; return notes in history). Locales en and ar.

- [ ] Tests:
  - `actionsFor` gives nothing for an archived project's row (unit);
  - an item-card e2e shows no actions on an archived project's rows;
  - the card shows "Block A / 3 / slab" for a tagged row and hides the column when no row has tags;
  - apartment is empty after a save;
  - SM deactivates an asset, Assign disappears, and ASSET_INACTIVE is translated;
  - history shows return notes separately.
- [ ] Commit `feat: card tags column, no actions on archived projects, asset deactivation UI`.

## Task H6: Gate and close-out notes

- [ ] Full gate, step by step: lint, typecheck, build, shared, api unit, web (`--maxWorkers=2 --minWorkers=1`), api e2e, guard, browser. Record the counts.
- [ ] In `docs/M3A-CLOSEOUT.md` and `docs/M2-CLOSEOUT.md`, mark each closed known gap and each resolved owed item "Closed in m3a-hardening (D-029 / H-Rn)". In `M3A-CLOSEOUT.md`, add a short "Hardening" section with the counts and the rulings H-R1…H-R3 quoted in full.
- [ ] Commit `docs: close the M2/M3a known gaps closed by m3a-hardening`.

## Deferred (unchanged)

- Corrections inside an already-negative stretch: M4 import.
- Per-row reads in returnable-issues and the edit-request queue: performance, fine at pilot scale.
- Other open sessions keep the old timezone until refresh.
- `instantFor` noon-UTC beyond ±11h (documented in D-024).
