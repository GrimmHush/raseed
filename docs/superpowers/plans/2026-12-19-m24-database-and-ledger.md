# M24: Database and ledger — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Load sdd-extras alongside. Steps use checkbox
> (`- [ ]`) syntax for tracking.

**Goal:** Close the D-190 part 4 scope for the database and the ledger. That means:
- index every foreign key;
- give billing an explicit, typed table of payment outcomes;
- run one valuation engine that can resume from a stored checkpoint, so a save replays only from the affected row
  onward, and the item card's running balance comes from checkpoints instead of a whole-ledger replay;
- measure line 47's worst cases;
- cover every report and list endpoint with EXPLAIN on a realistic fixture;
- watch database connections from the `db-size` job;
- write a capacity estimate.

Checklist 04 lines 10, 31, 35, 43, 47 and 87, checklist 13's state-machine line, and checklist 16's connections line.

**Architecture:**
- `replay.ts` gains `replayFrom(initial, rows, context)`. `replay(rows)` becomes `replayFrom` from the zero state, so
  there is one fold.
- A new tenant table, `ledger_checkpoints`, stores the fold's state after every 256th contributing row of a
  `(projectId, itemId)` ledger. It is written only by `ValuationService` under the item lock.
- `item_balances` gains `checkpointStamp`. A checkpoint is trusted only while that column equals `updatedAt`, so a
  write by the previous release (rolling deploy or rollback) quietly retires every checkpoint of that ledger.
- The write path replays from the last trusted checkpoint before the earliest row a request touched, writes the changed
  rows in one statement, and rewrites the checkpoints after the replay start.
- `ItemCardService.card` reads, per project and in one statement, a checkpoint and its tail for each of the opening,
  page and closing positions.
- The billing gate becomes a table in `@raseed/shared`.
- `backup.sh` gains a count-only connections check.
- The perf harness gains a broader fixture, EXPLAIN coverage of every GET route, and two worst-case timings.
- No API response changes, no web change, no new error code, no new dependency.

**Tech Stack:** NestJS 10 + Prisma 6 + Postgres 16 with RLS; Decimal.js (precision 28); zod 3 and vitest 2 in
`@raseed/shared`; jest + fast-check in `apps/api`; bash and Docker for the ops jobs.

**Spec:** `docs/DECISIONS.md` D-190 part 4 (M24 scope) and part 2 (no queue); HANDOVER §7.3 (replay from the affected
row); checklist lines in `docs/raseed-checklists/04-backend-and-database-performance.md` (10, 31, 35, 43, 47, 87),
`13-billing-and-subscriptions.md` (line 8, "explicit state machine"), `16-observability-and-reliability.md` (line 40,
"Database: connections"). Binding rules: `docs/AGENT-HANDOVER.md` §4 and §5; `docs/OPERATIONS.md` §4, §7, §8. Research:
`.superpowers/sdd/m24-research.md`.

**Branch:** `m24-database-and-ledger`, cut from `master` after the D-194 merge. `master` is protected: land by pull
request. `gate` and `gitleaks` must pass. Decision record: **D-195** (new). CI push budget: 6 runs (CI cancels the
previous run on each push, so push in batches: after Tasks 1-2, after 4, after 5, after 6, after 7-8, after 9).

## Premises re-checked against the code (2026-12-19)

- **One fold, whole ledgers only.** `replay(movements)` (`apps/api/src/valuation/replay.ts`) decides contribution with
  `contributes(movement, idsInWindow, voidedInWindow)`:
  - a VOID whose target is not in the window applies its own reversal;
  - a RETURN_FROM_SITE takes its issue's unrounded cost from `costById`, filled in the same fold (D-019).
  Every caller today passes a whole ledger (`ValuationService.recomputeOne`, `project`, `ItemCardService.card`,
  `ledger-reconcile.ts`, the import pipelines).
- **The write path replays and writes the whole ledger.** `recomputeOne`:
  - takes the item lock (`takeLock`, `FOR NO KEY UPDATE` on `items`);
  - reads with `readLedger`;
  - issues one `movement.updateMany` per changed row;
  - upserts `itemBalance` with `tenantCreate`.
  It is the only writer of `item_balances` (grep: no other `itemBalance` write in `src` or `scripts`).
- **Every write reaches `recomputeOne` through `recompute(projectId, itemId)` or
  `assertNoNewNegatives({ keys, insertedIds, voidedIds, replaces })`.** The callers:
  - `movements.service.ts`: an inbound create calls `recompute`, an outbound create calls `assertNoNewNegatives`, and
    `setPrice` calls `recompute(target.projectId, target.itemId)`.
  - `corrections.service.ts`: `insertedIds: [voidMovementId]` or `[voidMovementId, created.id]`, with
    `voidedIds: [target.id]`.
  - `transfers.service.ts`: dispatch and cancel call `assertNoNewNegatives`; receive calls `recompute` per key.
  - `imports/pipeline/ledger-import.ts` `writeImportedLedgers`.
  - `imports/import-undo.service.ts`.
  - `propagate` calls `recomputeOne(next, itemId)` for the destination ledgers that `carryTransferCosts` returns.
  - Callers that use the full replay: `scripts/valuation-recompute.ts` (`new ValuationService(prisma)`),
    `scripts/render-report-samples.ts` and `test/perf/large-tenant.ts`.
- **A VOID row takes its target's `occurredAt`, with `createdAt = now`** (`corrections.service.ts`), so in real data
  a VOID sorts after its target, and always in the target's ledger.
- **The card replays every project's whole ledger** (`ItemCardService.card` → `valuation.project`), walks the merged
  rows, and takes `voided = row.voided || voidTargets.has(row.id)`. It also computes:
  - `opening`: the state before `windowStart` (`zonedDayBounds(from).start`);
  - the closing state: rows with `occurredAt <= windowEnd`;
  - `pricePendingCount`: valued pending rows up to `windowEnd`.
  The test "is not a write" (`test/item-card.e2e-spec.ts`) corrupts `item_balances.qty` to 999 and expects the card
  to show 10, so the card must never read `item_balances` for its balance.
- **`combineBalances([one])` returns that balance unchanged** (`movements/stock-figures.ts`). Whether a project is
  present in the combine therefore matters: it is present once it has a valued row.
- **The billing gate is a status test repeated in three cases** of `BillingService.planEffect`:
  `sub.status !== 'ACTIVE' || planId/interval mismatch || !sub.periodEndsAt` gives `SUBSCRIPTION_CHANGED`, for
  UPGRADE, EXTRA_SEAT and EXTRA_PROJECT. SUBSCRIPTION and SETUP_FEE have no status gate.
  - `sub` is a `CurrentSubscription`, so its `status` is already resolved at `now`.
  - `UnappliedReason` (7 values) is declared in `billing.service.ts`.
  - The transitions test is `packages/shared/src/subscription-transitions.test.ts`: 6 from-states × 4 events, 24 rows.
- **The env is parsed once and cached** (`config/env.ts` `getEnv`, `resetEnvCache`). `src/config/env-doc.test.ts`
  pins the `### api` table of `docs/INFRASTRUCTURE.md` to `ENV_KEYS`.
- **`backup.sh` `check_db_size`** is called as `check_db_size || true` after the backup reports. It pings
  `DB_SIZE_HEARTBEAT_URL` once per run. `scripts/ops-job-test.sh` §9 asserts exactly one ping per case
  (`size_pings`).
- **The upgrade job's content rule** (`scripts/ci/upgrade-from-release.sh` step 4): a row in every table a migration
  since release alters. Its list has no `item_balances`, and `release-fixture.sql` inserts none.
- **The backup role gets SELECT on new tables by default privileges** (`docker/provision-backup-role.sql`), so a new
  table needs no backup grant.

## Rulings (the caller's 11, plus what the code forced; owner may reverse)

1. **Foreign keys: index exactly the 27 that the research's "27-rule" finds uncovered.**
   - One migration, `20261220100000_m24_fk_indexes`: plain `CREATE INDEX IF NOT EXISTS` with Prisma's default names,
     mirrored as `@@index` in `schema.prisma`.
   - Plain, not `CONCURRENTLY`: production `movements` held 1,983 rows on 2026-12-19.
   - Guard: a pg_catalog query in a new e2e spec, with a negative control.
   - *Alternative:* index all 97 or none.
   - *Cost if wrong:* an unused index costs write time and disk; a missing one costs a sequential scan when a parent
     row is deleted or locked.
2. **Billing: an exhaustive typed table**, by invoice kind and effective subscription state, in `@raseed/shared`.
   - `planEffect` takes its status gate from the table. The plan, interval and period guards stay, as one named helper.
   - Behaviour does not change. `UnappliedReason` moves to shared.
   - *Alternative:* a test-only table.
   - *Cost if wrong:* nothing at runtime (the cells encode today's rules); a missed cell fails the coverage test.
3. **One engine.** `replayFrom(initial, rows, context)`, with `replay(rows)` defined through it.
   - The ruling's "a VOID whose target is earlier in the same ledger never contributes" is applied as "anywhere else in
     the same ledger", in both directions (see Notes 1).
   - A RETURN_FROM_SITE naming an issue before the window makes the caller move the start back before that issue.
   - Proof: a fast-check property over every split.
   - *Cost if wrong:* wrong costs from a partial replay. The property and the e2e oracle are the net.
4. **Checkpoints:** the tenant table `ledger_checkpoints`.
   - Sparse: K = 256 contributing rows per ledger. K is configurable for tests, as `LEDGER_CHECKPOINT_EVERY`.
   - Each row holds a position plus `qty`, the unrounded average as `text`, `pricePendingCount` and `rowsFolded`.
   - Derived data: not exported. Written only on the write path, under the item lock.
   - *Alternative:* a checkpoint column on `movements`.
   - *Cost if wrong:* a stale checkpoint gives wrong costs. Hence ruling 12 and reconcile's new check.
5. **Write path.** Replay from the last trusted checkpoint strictly before the earliest affected row, then delete and
   rewrite the checkpoints after it.
   - Full replay stays for: no usable checkpoint, `valuation:recompute`, `ledger-reconcile`, and the refusal path.
   - Changed rows are written in one `UPDATE … FROM unnest(...)`.
   - Reconcile checks stored checkpoints and repairs nothing.
   - Supersedes D-012 and returns to HANDOVER §7.3.
   - *Alternative:* keep the full replay with only the batched write.
   - *Cost if wrong:* see ruling 3.
6. **Item card from checkpoints.**
   - For each project, one statement reads the opening, page and closing segments, each a checkpoint plus its tail.
   - The response shape does not change; the web is untouched.
   - The closing balance comes from a checkpoint plus its tail, **not `item_balances`** (Notes 3).
   - The consolidated view is exact: per-project segments, merged (Task 6 says how).
7. **Line 47: no queue** (D-190 part 2 stands). Measure the two worst cases before and after; tick the line under 1 s,
   otherwise `Amended (D-195)` with the figure.
8. **EXPLAIN coverage.**
   - Broaden `buildLargeTenant`.
   - Give every GET route an EXPLAIN source or a reasoned exemption, checked in the perf spec. Output goes to
     `out/perf/m24/`.
   - Add an index only where a plan shows a Seq Scan, or a filter over 1,000 rows that the index removes (D-105). Any
     such index goes in `20261220120000_m24_explain_indexes`.
9. **`db-size` connections:** count-only, no new privilege.
   - Enabled by `DB_CONN_ALERT_PCT` (1 to 100) and reported on the same heartbeat.
   - Never changes the backup's result.
10. **Capacity estimate:** a section in `docs/INFRASTRUCTURE.md` giving a formula over four ceilings, with named blanks
    for the owner's unknowns.
11. **Records last.** D-195, `docs/M24-CLOSEOUT.md`, the checklist ticks and the docs listed in Task 9.
12. **(Forced by expand-only.) The `checkpointStamp` trust rule.**
    - The previous release's API writes `item_balances` with Prisma's `@updatedAt` and never touches checkpoints.
    - The new API writes `updatedAt` and `checkpointStamp` to the same instant in one raw upsert, and trusts
      checkpoints only while the two are equal.
    - *Alternative:* a schema-version flag.
    - *Cost if wrong:* after a rollback and a roll-forward, the next save on each touched ledger is a full replay. That
      is the intended price.
13. **(Forced by the card's existing test.) The card never reads `item_balances`.** See ruling 6.

## Global Constraints

- **Money and quantities (D-013):**
  - Decimal.js only, rounded on output: unit cost 4dp, money 2dp, qty 3dp.
  - The average is carried unrounded.
  - A checkpoint stores it as `Decimal#toFixed()` with no argument: every digit, never exponent notation.
  - It is read back with `new Decimal(text)`.
- **Ledger order** is `compareMovements` (`valuation/movement-order.ts`): `(occurredAt, createdAt, id)`.
  - In SQL it is the row comparison `("occurredAt", "createdAt", id)`. A checkpoint's own position is
    `("occurredAt", "movementCreatedAt", "movementId")`.
  - Postgres uuid order equals lowercase-hex string order, and `timestamp(3)` round-trips a JS `Date` exactly.
- **Raw SQL is the tagged `$queryRaw` / `$executeRaw` only**, on `this.prisma.db`, and states
  `"companyId" = ${currentTenant().companyId}::uuid` itself (the tenancy extension does not rewrite raw SQL; RLS
  applies as well).
- **Migrations:**
  - Hand-written SQL in a new folder; the first line is `-- Rollback: …` (`scripts/check-migration-headers.mjs`).
  - Expand-only: the previous release's API runs on them.
  - Applied only by CI (`db:deploy`).
  - Never `prisma migrate dev`. Never reset or drop a database you did not create. Never point a command at a
    non-local database URL.
- **A new tenant table carries everything in `docs/AGENT-HANDOVER.md` §4:**
  - RLS ENABLE and FORCE, with the `tenant_isolation` policy on `app_current_company()`;
  - REVOKE from PUBLIC, raseed_app, raseed_auth and raseed_platform, then a narrow GRANT and the ACL-asserting DO block
    (copy `20261218100000_m18_metrics_rollup/migration.sql`);
  - composite tenant FKs `ON DELETE NO ACTION`, each with a covering index, plus `companyId → companies ON DELETE
    CASCADE`;
  - an entry in `TENANT_MODELS` and in the TRUNCATE list of `test/helpers/app.ts` `resetDb`.
- **Tests run in CI, not locally** (owner rule, `docs/OPERATIONS.md` §8). Locally, only:
  - focused no-database unit files: `cd apps/api && pnpm exec jest <file>`,
    `cd packages/shared && pnpm exec vitest run <file>`;
  - root `pnpm lint` and root `pnpm typecheck`.
  `apps/api/test/*.e2e-spec.ts` is proven by CI's `e2e` job, and every step that edits one says so. The exception is
  steps marked **run locally**: `pnpm --filter @raseed/api test:perf` and `bash scripts/ops-job-test.sh`, opt-in
  jobs run only against the local `raseed_test` database and local Docker. Never the API e2e suite, Playwright,
  `pnpm dev` or a production build.
- **Pre-commit gate for every task:** the task's focused unit files, root `pnpm lint`, root `pnpm typecheck`.
- **Commits:**
  - Commit with `git add <paths> && git commit -m "..."`, then compare `git show --stat HEAD` with the task's file
    list.
  - Each commit green.
  - End the message with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- **Scratch files** (probe SQL, captured plans) go in the session scratchpad by absolute path, never in the repo.
  `out/` is git-ignored.
- **Meta-guards that new tables, columns or env vars trip** (each task names its own):
  - `src/tenancy/tenant.extension.test.ts` (TENANT_MODELS registry);
  - `test/rls.e2e-spec.ts` (coverage guard "every tenant table must be protected", and the raseed_auth guard);
  - `test/boot-guard.e2e-spec.ts` (RLS catalog check);
  - `test/tenant-delete.e2e-spec.ts` (`fullTenant` seeds every TENANT_MODELS table);
  - `test/cross-tenant-fk.e2e-spec.ts`, `test/company-cascade.e2e-spec.ts`, `test/ledger-checks.e2e-spec.ts`;
  - `src/config/env-doc.test.ts`;
  - `scripts/ci/upgrade-from-release.sh` step 4;
  - CI's drift check (`scripts/ci/check-drift.mjs`, `drift-allow.txt`);
  - `lint:migrations`.

## Review Focus

1. **A partial replay equals the whole replay.** From any split, over ledgers with voids, returns and pending rows on
   both sides, the resumed fold gives the same rows, final state and checkpoints. Pinned: Task 3
   `replayFrom from any split equals the whole replay's tail`. In CI: Task 5's checkpoint oracle in
   `valuation-property.e2e-spec.ts`.
2. **A checkpoint the previous release did not maintain is never used.** Pinned: Task 5 e2e
   `a balance written without a stamp makes the next save replay the whole ledger`.
3. **The card from checkpoints equals the card read in full.** This holds for a deep consolidated page, a window and a
   cursor. Pinned: Task 6 e2e `a deep consolidated page from checkpoints equals the same page read in full`.
4. **The FK guard can fail.** Pinned: Task 1 `reports an unindexed foreign key (negative control)`.
5. **Billing behaviour is unchanged**, including an add-on paid while a cancel is scheduled. Pinned: Task 2
   `an UPGRADE paid while a cancel is scheduled is applied and keeps the scheduled cancel`.

**Highest risk: Task 5** (the write path), then Task 6. A reviewer of Task 5 traces:
- `earliestAffected` for each caller's ids;
- the checkpoint's strict `<` against that position;
- the return-source restart loop;
- the delete bound (`>` the resume checkpoint);
- the fallback in `assertNoNewNegatives`;
- `propagate`'s per-project id accumulation.

---

### Task 1: Foreign-key indexes and their guard

**Closes:** checklist 04 line 10, "Every foreign key indexed" (ticked in Task 9).

**Files:**
- Create: `apps/api/prisma/migrations/20261220100000_m24_fk_indexes/migration.sql`
- Modify: `apps/api/prisma/schema.prisma` (27 `@@index` lines)
- Create: `apps/api/test/fk-indexes.e2e-spec.ts`

**Interfaces:**
- Consumes: the FK table and the 27-rule in `.superpowers/sdd/m24-research.md`; the admin-client pattern of
  `apps/api/test/schema-indexes.e2e-spec.ts` (`new PrismaClient({ datasourceUrl: process.env.TEST_ADMIN_DATABASE_URL })`
  after `config({ path: … '.env' })`).
- Produces, by exact name (Prisma default `<table>_<db columns>_idx`; if a column's database name differs from the
  model field, the database name wins):
  - Tenant, `("companyId", x)`:
    - `movements_companyId_itemId_idx`
    - `item_balances_companyId_itemId_idx`
    - `transfer_lines_companyId_itemId_idx`
    - `plan_lines_companyId_itemId_idx`
    - `project_item_settings_companyId_itemId_idx`
    - `import_jobs_companyId_projectId_idx`
    - `sync_commands_companyId_userId_idx`
    - `payments_companyId_recordedById_idx`
  - Tenant, one column:
    - `transfers_dispatchedById_idx`, `transfers_receivedById_idx`, `transfers_cancelledById_idx`
    - `edit_requests_projectId_idx`, `edit_requests_movementId_idx`, `edit_requests_requestedById_idx`,
      `edit_requests_decidedById_idx`, `edit_requests_voidMovementId_idx`, `edit_requests_replacementMovementId_idx`
    - `asset_assignments_issuedById_idx`, `asset_assignments_returnedById_idx`
    - `payment_attempt_outcomes_companyId_idx`
  - Platform:
    - `subscriptions_planId_idx`
    - `payments_platformAdminId_idx`
    - `billing_notices_planPriceId_idx`
    - `platform_audit_logs_platform_admin_id_idx`
    - `terms_acceptances_version_idx`, `terms_banner_states_version_idx`, `terms_email_sends_version_idx`
  - `uncoveredForeignKeys(db: { $queryRaw: PrismaClient['$queryRaw'] }): Promise<{ table: string; constraint: string;
    columns: string[] }[]>`. It is local to the spec and sorted by table, then constraint. Task 4's new table must
    pass it.

- [ ] **Step 1: Write the failing spec** `apps/api/test/fk-indexes.e2e-spec.ts`.
  - The doc comment states the coverage rule verbatim: a non-partial, non-expression, valid index whose first n key
    columns, as a set, equal the FK's n columns; or, for a two-column FK containing `companyId`, an index whose first
    column is the other column.
  - `uncoveredForeignKeys` joins `pg_constraint` (`contype = 'f'`, `connamespace = 'public'::regnamespace`) to
    `pg_index` (`indisvalid`, `indpred IS NULL`, `indexprs IS NULL`) and applies the rule in SQL.
  - Three tests:
    ```ts
    it('every foreign key in the public schema has an index that covers it', async () => {
      expect(await uncoveredForeignKeys(admin)).toEqual([]);
    });
    it('reports an unindexed foreign key (negative control)', async () => {
      const ROLLBACK = new Error('rollback');
      await expect(admin.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('CREATE TABLE m24_fk_probe (id uuid PRIMARY KEY, "itemId" uuid REFERENCES items(id))');
        expect(await uncoveredForeignKeys(tx)).toEqual([{ table: 'm24_fk_probe', constraint: 'm24_fk_probe_itemId_fkey', columns: ['itemId'] }]);
        throw ROLLBACK;
      })).rejects.toBe(ROLLBACK);
    });
    it('accepts a two-column tenant key covered by an index on its other column', async () => {
      // same shape: CREATE TABLE m24_fk_probe2 ("companyId" uuid, "itemId" uuid,
      //   FOREIGN KEY ("companyId", "itemId") REFERENCES items("companyId", id));
      // CREATE INDEX ON m24_fk_probe2 ("itemId"); expect no m24_fk_probe2 entry; roll back.
    });
    ```
- [ ] **Step 2: Do not run it** (database-backed). It fails in CI until Step 3: the first test lists the 27.
- [ ] **Step 3: Write the migration.**
  - First line: `-- Rollback: forward-fix only; a new migration runs DROP INDEX IF EXISTS on the 27 indexes below
    (nothing depends on them).`
  - Then a comment: M24, D-195, the coverage rule, and why plain (production `movements` 1,983 rows and `transfers` 0
    on 2026-12-19; `docs/OPERATIONS.md` §4 says CONCURRENTLY by hand for large tables).
  - Then the 27 `CREATE INDEX IF NOT EXISTS "<name>" ON "<table>" (<cols>);`.
- [ ] **Step 4: Mirror each index as `@@index([...])`** on its model in `schema.prisma`, with field names. Then run
  `cd apps/api && pnpm exec prisma validate` (expected: exit 0), then root `pnpm lint` (it runs `lint:migrations`) and
  root `pnpm typecheck`.
- [ ] **Step 5: Commit.**
  ```
  git add apps/api/prisma/migrations/20261220100000_m24_fk_indexes/migration.sql apps/api/prisma/schema.prisma apps/api/test/fk-indexes.e2e-spec.ts && git commit -m "feat(api): index every foreign key, with a catalog guard (M24 T1)"
  ```
  CI's drift check and `e2e` job are the proof.

### Task 2: The payment-outcome table

**Closes:** checklist 13 line 8, "explicit state machine with allowed transitions only" (ticked in Task 9).

**Files:**
- Create: `packages/shared/src/payment-transitions.ts`
- Modify: `packages/shared/src/index.ts` (`export * from './payment-transitions';`)
- Modify: `packages/shared/src/subscription-transitions.test.ts`
- Modify: `apps/api/src/billing/billing.service.ts`
- Modify: `apps/api/test/billing.e2e-spec.ts`

**Interfaces:**
- Consumes: `InvoiceKindValue`, `SubscriptionStatusValue` (`packages/shared/src/enums.ts`); `resolveSubscription`,
  `cancelScheduled`, `SubscriptionTimes` (`packages/shared/src/subscription.ts`).
- Produces (`payment-transitions.ts`):
  ```ts
  export type EffectiveSubscriptionState = SubscriptionStatusValue | 'ACTIVE_CANCEL_SCHEDULED';
  /** `status` already resolved at `now` (a CurrentSubscription's). ACTIVE with `cancelsAt` after `now` is ACTIVE_CANCEL_SCHEDULED. */
  export function effectiveState(status: SubscriptionStatusValue, cancelsAt: Date | null, now: Date): EffectiveSubscriptionState;
  export type PaymentGate = 'APPLY' | 'SUBSCRIPTION_CHANGED';
  export const PAYMENT_TRANSITIONS: { readonly [K in InvoiceKindValue]: { readonly [S in EffectiveSubscriptionState]: PaymentGate } };
  export function paymentGate(kind: InvoiceKindValue, state: EffectiveSubscriptionState): PaymentGate;
  export const UNAPPLIED_REASONS = ['INVOICE_NOT_OPEN', 'SHORT_PAYMENT', 'PRICE_CHANGED', 'PLAN_DOWNGRADE_BLOCKED',
    'SUBSCRIPTION_CHANGED', 'PROJECT_NOT_ACTIVE', 'EXTRA_PROJECTS_MAX'] as const;
  export type UnappliedReason = (typeof UNAPPLIED_REASONS)[number];
  ```
  The cells:
  - SUBSCRIPTION and SETUP_FEE: `APPLY` in all six states.
  - UPGRADE, EXTRA_SEAT and EXTRA_PROJECT: `APPLY` in ACTIVE and ACTIVE_CANCEL_SCHEDULED, `SUBSCRIPTION_CHANGED` in
    TRIALING, GRACE, READ_ONLY and CANCELLED.

- [ ] **Step 1: Extend the transitions test.**
  - Add the events `'pay UPGRADE' | 'pay EXTRA_SEAT' | 'pay EXTRA_PROJECT' | 'pay SETUP_FEE'`.
  - In `apply`, compute `state = effectiveState(resolveSubscription(row, NOW).status, row.cancelsAt, NOW)`.
    - For those four events, return `'unapplied SUBSCRIPTION_CHANGED'` when `paymentGate(kind, state)` says so.
      Otherwise return `` `${resolveSubscription(row, NOW).status} applied` `` (an add-on changes no status or
      `cancelsAt`).
    - Keep `'pay renewal'` as the SUBSCRIPTION event (its name is in the doc comment), now also gated by
      `paymentGate('SUBSCRIPTION', state)`.
  - Add 24 literal rows to `TABLE`, e.g. `['ACTIVE (cancel scheduled)', 'pay UPGRADE', 'ACTIVE applied']`,
    `['GRACE', 'pay EXTRA_SEAT', 'unapplied SUBSCRIPTION_CHANGED']`, `['READ_ONLY', 'pay SETUP_FEE', 'READ_ONLY applied']`.
  - Extend the coverage test's `events`.
  - Add:
    ```ts
    it('the pay rows reach every PAYMENT_TRANSITIONS cell', () => {
      const reached = new Set(Object.values(FROM).flatMap(({ row }) =>
        INVOICE_KINDS.map((k) => `${k} ${effectiveState(resolveSubscription(row, NOW).status, row.cancelsAt, NOW)}`)));
      expect(reached.size).toBe(Object.keys(PAYMENT_TRANSITIONS).length * 6);
    });
    ```
    `INVOICE_KINDS` is `Object.keys(PAYMENT_TRANSITIONS) as InvoiceKindValue[]`.
- [ ] **Step 2: Run** `cd packages/shared && pnpm exec vitest run src/subscription-transitions.test.ts`. Expected:
  FAIL (no module `./payment-transitions`).
- [ ] **Step 3: Implement `payment-transitions.ts`** and the index export. Run Step 2 again; expected PASS (48 table
  rows).
- [ ] **Step 4: Use it in `BillingService`.**
  - Delete the local `UnappliedReason` and import it from `@raseed/shared`.
  - In `planEffect`, before the `switch`: `const gate = paymentGate(invoice.kind, effectiveState(sub.status,
    sub.cancelsAt, now));`.
  - Add the private helper `subscriptionMoved(sub: CurrentSubscription, planId: string, interval:
    BillingIntervalValue): boolean`, which returns `sub.planId !== planId || sub.interval !== interval ||
    !sub.periodEndsAt`.
  - In UPGRADE, EXTRA_SEAT and EXTRA_PROJECT, replace each condition with `gate === 'SUBSCRIPTION_CHANGED' ||
    subscriptionMoved(sub, <the case's plan id>, effect.interval)`. The plan id is `effect.fromPlanId` for UPGRADE and
    `effect.planId` for the other two. Keep each case's `details` object byte-identical.
  - SUBSCRIPTION and SETUP_FEE open with `if (gate === 'SUBSCRIPTION_CHANGED') return { reason:
    'SUBSCRIPTION_CHANGED', details: { status: sub.status } };`. This is unreachable while the table says APPLY.
- [ ] **Step 5: Add one e2e case** to `billing.e2e-spec.ts`, in the "L2: the UPGRADE apply paths" describe:
  `an UPGRADE paid while a cancel is scheduled is applied and keeps the scheduled cancel`.
  - Copy that describe's pattern: `quoteUpgrade()`, then `ctx.owner.subscription.update({ data: { cancelsAt:
    <periodEndsAt> } })`, then pay.
  - Expect the outcome `APPLIED`, the plan moved, and `cancelsAt` unchanged.
  - If a case already asserts UPGRADE in GRACE gives `SUBSCRIPTION_CHANGED` with `details.status === 'GRACE'`, leave
    it. Otherwise add `an UPGRADE paid in GRACE is SUBSCRIPTION_CHANGED with status GRACE` with `expectUnapplied`.
  - Proven by CI's `e2e` job.
- [ ] **Step 6: Gate.** Run `cd apps/api && pnpm exec jest src/billing/billing.service.test.ts`, then root `pnpm lint`
  and root `pnpm typecheck`.
- [ ] **Step 7: Commit.**
  ```
  git add packages/shared/src/payment-transitions.ts packages/shared/src/index.ts packages/shared/src/subscription-transitions.test.ts apps/api/src/billing/billing.service.ts apps/api/test/billing.e2e-spec.ts && git commit -m "feat(billing): payment outcomes as one typed table (M24 T2)"
  ```

### Task 3: `replayFrom` and its property

**Closes:** nothing alone (the engine Tasks 4 to 6 run on).

**Files:**
- Modify: `apps/api/src/valuation/replay.ts`
- Modify: `apps/api/src/valuation/replay.test.ts`
- Modify: `apps/api/src/valuation/replay.property.test.ts`

**Interfaces:**
- Consumes: `LedgerMovement`, `ValuedMovement`, `ReplayResult`, `replay` and the private `voidTargets`,
  `contributes`, `inboundCost` (`replay.ts`); `MovementOrderKey`, `compareMovements` (`movement-order.ts`).
- Produces (`replay.ts`), used by Tasks 4, 5, 6 and the e2e oracle:
  ```ts
  export interface LedgerState { qty: Decimal; avgCost: Decimal; pricePendingCount: number; rowsFolded: number }
  export const ZERO_STATE: LedgerState; // all zero
  export interface ReplayContext {
    /** Window rows a live VOID of the same ledger reverses, wherever that VOID sorts. A superset is harmless. */
    readonly reversed: ReadonlySet<string>;
    /** Window VOID rows whose target is a row of the same ledger, wherever it sorts. Such a VOID never contributes. */
    readonly voidsOfLedgerRows: ReadonlySet<string>;
    /** Emit a checkpoint after each contributing row whose `rowsFolded % checkpointEvery === 0`; null for none. */
    readonly checkpointEvery: number | null;
  }
  export const WHOLE_LEDGER: ReplayContext; // empty sets, checkpointEvery null
  export interface StateAt extends MovementOrderKey { state: LedgerState } // `id` is the movement's
  export type ReplayFromResult = ReplayResult & { final: LedgerState; checkpoints: StateAt[] };
  export function replayFrom(initial: LedgerState, rows: readonly LedgerMovement[], context: ReplayContext): ReplayFromResult;
  /** A row's stored balance triple, as replay computes balanceQty/balanceAvgCost/balanceValue. One definition for both. */
  export function balanceOf(state: LedgerState): Pick<ValuedMovement, 'balanceQty' | 'balanceAvgCost' | 'balanceValue'>;
  export function voidTargets(movements: readonly LedgerMovement[]): ReadonlySet<string>; // now exported, unchanged
  ```
  Semantics:
  - `rows` is the window, in ledger order.
  - A row contributes iff `contributes(...)` holds, the row is not in `context.reversed`, and it is not a VOID in
    `context.voidsOfLedgerRows`.
  - `rowsFolded` counts contributing rows from the ledger's start (it continues from `initial`).
  - `ReplayResult.movements` and `negativeAt` hold window rows only. `qty`, `avgCost`, `value` and
    `pricePendingCount` derive from `final` exactly as `replay` derives them today.
  - `replay(rows)` is `replayFrom(ZERO_STATE, rows, WHOLE_LEDGER)` with `final` and `checkpoints` dropped.

- [ ] **Step 1: Write the failing unit cases** in `replay.test.ts`:
  - `replay equals replayFrom from ZERO_STATE over the whole ledger` (a five-row fixture; compare `snapshot`s).
  - `replayFrom continues from a state: a receipt of 10 at 20 after a state of 10 at 10 averages to 15`.
  - `a VOID whose target is a ledger row outside the window never contributes` (window `[VOID]`,
    `voidsOfLedgerRows = {void.id}`; expect `final` equal to `initial` and `movements` empty).
  - `a window row reversed by a VOID elsewhere in the ledger does not contribute`.
  - `emits a checkpoint after every Kth contributing row, counting from initial.rowsFolded` (initial `rowsFolded: 2`,
    K = 3, four contributing rows: one checkpoint, after the first row, with `rowsFolded: 3`).
- [ ] **Step 2: Run** `cd apps/api && pnpm exec jest src/valuation/replay.test.ts`. Expected: FAIL (no export
  `replayFrom`).
- [ ] **Step 3: Implement.** Turn the body of `replay` into `replayFrom`, and use `balanceOf` for each row's balance.
  Run Step 2 again; expected PASS, the existing cases included.
- [ ] **Step 4: Write the property** in `replay.property.test.ts`, at seed `SEED`, `numRuns: RUNS / 10`, over
  `ledgerArb` and `fc.nat()` for a cut:
  ```ts
  it(`replayFrom from any split equals the whole replay's tail (seed ${SEED})`, () => {
    fc.assert(fc.property(ledgerArb, fc.nat(), (rows0, cut) => {
      const rows = byLedgerOrder(rows0);
      const whole = replayFrom(ZERO_STATE, rows, { ...WHOLE_LEDGER, checkpointEvery: 1 });
      const wholeK3 = replayFrom(ZERO_STATE, rows, { ...WHOLE_LEDGER, checkpointEvery: 3 });
      for (let split = 0; split <= rows.length; split++) {
        const s = backPastReturnSources(rows, split);
        const prefixIds = new Set(rows.slice(0, s).map((r) => r.id));
        const window = rows.slice(s, s + (cut % (rows.length - s + 1)));
        const at = [...whole.checkpoints].reverse().find((c) => prefixIds.has(c.id))?.state ?? ZERO_STATE;
        const tail = replayFrom(at, window, { ...contextIn(rows, window), checkpointEvery: 3 });
        const ids = new Set(window.map((r) => r.id));
        expect(snapshot(tail).movements).toEqual(snapshot(whole).movements.filter((m) => ids.has(m.id)));
        expect(stateText(tail.final)).toEqual(stateText(lastStateIn(whole, window) ?? at));
        expect(tail.checkpoints.map(cpText)).toEqual(wholeK3.checkpoints.filter((c) => ids.has(c.id)).map(cpText));
      }
    }), { seed: SEED, numRuns: RUNS / 10 });
  });
  ```
  Test-local helpers, in this file:
  - `backPastReturnSources(rows, split)` lowers `split` while any RETURN_FROM_SITE at or after it names a row before
    it.
  - `contextIn(rows, window)`: `reversed` = window ids in `voidTargets(rows)`; `voidsOfLedgerRows` = window VOIDs whose
    `voidsMovementId` is the id of any row of `rows`.
  - `lastStateIn(whole, window)` is the state of the last checkpoint of `whole` (K = 1) whose id is in the window.
  - `stateText` and `cpText` print `qty`, `avgCost.toFixed()`, `pricePendingCount` and `rowsFolded` (plus `id` for a
    checkpoint).
- [ ] **Step 5: Run** `cd apps/api && pnpm exec jest src/valuation/replay.property.test.ts`. Expected: PASS (the
  engine already exists; a failure here is a Step 3 bug, so fix the engine, never the property).
- [ ] **Step 6: Gate** (root `pnpm lint`, root `pnpm typecheck`). Then commit:
  ```
  git add apps/api/src/valuation/replay.ts apps/api/src/valuation/replay.test.ts apps/api/src/valuation/replay.property.test.ts && git commit -m "feat(valuation): replayFrom, one fold that resumes from a state (M24 T3)"
  ```

### Task 4: The checkpoint table, written by the full replay, and the batched write

**Closes:** nothing alone. Every write now leaves checkpoints that Tasks 5 and 6 read.

**Files:**
- Modify: `apps/api/test/perf/perf.e2e-spec.ts` (Step 1 only, before any other change)
- Create: `apps/api/prisma/migrations/20261220110000_m24_ledger_checkpoints/migration.sql`
- Modify: `apps/api/prisma/schema.prisma` (model `LedgerCheckpoint` and its back-relations on `Company`, `Project`,
  `Item` and `Movement`; `ItemBalance.checkpointStamp DateTime?`)
- Modify: `apps/api/src/tenancy/tenant-models.ts`, `apps/api/test/helpers/app.ts`,
  `apps/api/test/helpers/ledger-fixture.ts`
- Modify: `apps/api/src/config/env.ts`, `docs/INFRASTRUCTURE.md` (`### api` table)
- Modify: `apps/api/src/valuation/valuation.module.ts`, `apps/api/src/valuation/valuation.service.ts`,
  `apps/api/src/valuation/valuation.service.test.ts`
- Modify (e2e): `rls`, `cross-tenant-fk`, `company-cascade`, `tenant-delete`, `ledger-checks` and
  `valuation-property` `.e2e-spec.ts` under `apps/api/test/`
- Modify: `scripts/ci/upgrade-from-release.sh`, `apps/api/test/fixtures/upgrade/release-fixture.sql`,
  `apps/api/test/fixtures/upgrade/release-fixture-check.sql`

**Interfaces:**
- Consumes:
  - Task 3: `replayFrom`, `ZERO_STATE`, `WHOLE_LEDGER`, `StateAt`, `LedgerState`.
  - `ValuationService`: `recomputeOne`, `readLedger`, `LedgerRow`, `ChangedTransferOut`, `toEngine`, `takeLock`.
  - `currentTenant()`.
  - Task 1's guard, which the new table's FKs must pass.
- Produces:
  - Table `ledger_checkpoints`:
    - columns `"movementId" uuid PRIMARY KEY`, `"companyId" uuid`, `"projectId" uuid`, `"itemId" uuid`,
      `"occurredAt" timestamp(3)`, `"movementCreatedAt" timestamp(3)`, `"rowsFolded" integer`, `qty decimal(18,3)`,
      `"avgCost" text`, `"pricePendingCount" integer`, `"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP`, all NOT
      NULL;
    - CHECKs `ledger_checkpoints_rows_folded_positive` (`"rowsFolded" > 0`),
      `ledger_checkpoints_price_pending_nonnegative` (`"pricePendingCount" >= 0`) and
      `ledger_checkpoints_avg_cost_decimal` (`"avgCost" ~ '^-?[0-9]+(\.[0-9]+)?$'`);
    - FKs `companyId → companies(id) ON DELETE CASCADE`, and `(companyId, projectId) → projects`,
      `(companyId, itemId) → items`, `(companyId, movementId) → movements`, each `("companyId", id)` and NO ACTION;
    - indexes `ledger_checkpoints_lookup_idx` on `("companyId", "projectId", "itemId", "occurredAt",
      "movementCreatedAt", "movementId")` and `ledger_checkpoints_companyId_itemId_idx`;
    - Prisma model `LedgerCheckpoint` (delegate `ledgerCheckpoint`).
  - `item_balances."checkpointStamp" timestamp(3) NULL`.
  - `config/env.ts`: `LEDGER_CHECKPOINT_EVERY: z.coerce.number().int().min(1).max(65_536).default(256)`.
  - `valuation.service.ts`:
    ```ts
    export const LEDGER_CHECKPOINT_EVERY = Symbol('LEDGER_CHECKPOINT_EVERY');
    export const DEFAULT_CHECKPOINT_EVERY = 256;
    constructor(prisma: PrismaService, @Optional() @Inject(LEDGER_CHECKPOINT_EVERY) checkpointEvery?: number) // ?? DEFAULT
    export interface ValuationWrite { id: string; unitCost: string; totalValue: string }
    /** Pure: the rows whose stored pair differs from `valued`, and the TRANSFER_OUTs whose unit cost moved (today's rules). */
    export function diffValuations(stored: readonly LedgerRow[], valued: readonly ValuedMovement[]): { writes: ValuationWrite[]; changedTransferOuts: ChangedTransferOut[] };
    ```
    `ChangedTransferOut` becomes exported.
  - `ValuationModule` provides `{ provide: LEDGER_CHECKPOINT_EVERY, useFactory: () => getEnv().LEDGER_CHECKPOINT_EVERY }`.
  - Private `ValuationService` methods Task 5 reuses:
    - `writeValuations(writes: readonly ValuationWrite[]): Promise<void>`: one `UPDATE "movements" AS m SET
      "unitCost" = v."unitCost", "totalValue" = v."totalValue" FROM unnest(${ids}::uuid[], ${costs}::numeric[],
      ${totals}::numeric[]) AS v(id, "unitCost", "totalValue") WHERE m."companyId" = ${companyId}::uuid AND m.id =
      v.id`. It returns without a statement for `[]`, and throws `Error('batched valuation write touched <n> of <m>
      rows')` when the count differs.
    - `writeBalance(key: LedgerKey, result: ReplayResult, stamp: Date): Promise<void>`: one raw `INSERT INTO
      item_balances (...) VALUES (...) ON CONFLICT ("projectId", "itemId") DO UPDATE SET qty, "avgCost", value,
      "updatedAt" = ${stamp}, "checkpointStamp" = ${stamp}`, with `"companyId"` stated and `updatedAt` equal to the
      stamp on insert too.
    - `replaceCheckpoints(key: LedgerKey, after: MovementOrderKey | null, checkpoints: readonly StateAt[]):
      Promise<void>`: `DELETE … WHERE <ledger> AND (${after} IS NULL OR ("occurredAt", "movementCreatedAt",
      "movementId") > (${after.occurredAt}, ${after.createdAt}, ${after.id}::uuid))`, then one `INSERT … SELECT FROM
      unnest(...)`. `avgCost` is written as `state.avgCost.toFixed()`.

- [ ] **Step 1: Record the "before" timings (run locally, before any code change).**
  - In `perf.e2e-spec.ts`, after the existing first-save line, add the back-dated case: insert a second bulk-unvalued
    10,000-row ledger `BIG-BACKDATED` the same way and make it valued with one current receipt (not timed). Then time
    `post('/movements/receipt', { …, qty: '10', unitPrice: '90', occurredAt: <one minute before its first row> })`.
  - Log `PERF back-dated priced receipt at row 1 of a 10,001-row ledger: <ms> ms`.
  - Run locally: `pnpm --filter @raseed/api test:perf -- perf.e2e-spec` (local `raseed_test`). Copy the two `PERF`
    lines (first save and back-dated) into the commit message body.
  - Commit only the spec:
    ```
    git add apps/api/test/perf/perf.e2e-spec.ts && git commit -m "test(perf): time a back-dated receipt at row 1 of a 10k ledger (M24 T4, before)"
    ```
- [ ] **Step 2: Write the failing unit tests** in `valuation.service.test.ts`.
  - Rewrite these three tests to call `diffValuations` directly, with the same fixtures and assertions on `writes`:
    "writes the balance and only the movements whose stored valuation differs", "rewrites a stored valuation…" and
    "writes every movement when none has been valued yet".
  - Add `diffValuations reports a TRANSFER_OUT whose unit cost moved, and not one whose total alone moved`.
  - Give the mock `db` a `$executeRaw: jest.fn().mockResolvedValue(<rows>)`. Its first argument is the template
    strings array, so a test can assert one call whose SQL contains `unnest`.
  - Add `recompute writes changed rows in one statement` (two changed rows: one `$executeRaw` call whose SQL contains
    `UPDATE "movements"`, and no `movement.updateMany`).
  - Add `recompute stamps updatedAt and checkpointStamp with the same instant` (the balance statement's values hold the
    same `Date` twice).
- [ ] **Step 3: Run** `cd apps/api && pnpm exec jest src/valuation/valuation.service.test.ts`. Expected: FAIL (no
  export `diffValuations`).
- [ ] **Step 4: Write the migration.**
  - First line: `-- Rollback: DROP TABLE IF EXISTS ledger_checkpoints; ALTER TABLE item_balances DROP COLUMN IF EXISTS
    "checkpointStamp"; (the previous release reads neither).`
  - Then `SET TIME ZONE 'UTC';`, the column, the table with the CHECKs and FKs above, and the two indexes.
  - RLS ENABLE and FORCE, and `CREATE POLICY tenant_isolation ON ledger_checkpoints USING ("companyId" =
    app_current_company()) WITH CHECK ("companyId" = app_current_company())` (copy the m18 wording).
  - `REVOKE ALL … FROM PUBLIC, "raseed_app", "raseed_auth", "raseed_platform"`, then `GRANT SELECT, INSERT, DELETE ON
    ledger_checkpoints TO "raseed_app"`.
  - The DO block asserting exactly those ACLs (m18's block, with this table's privilege list).
  - Comment: derived data, rebuilt by any full replay. Not in the platform export (D-053's sheet list). No UPDATE
    grant: a checkpoint is replaced, never edited.
- [ ] **Step 5: Schema, registry and fixtures.**
  - Model `LedgerCheckpoint` with `@@map("ledger_checkpoints")`, the two `@@index`es with `map:` names, and composite
    relations `onDelete: NoAction` (`companyId` relation `onDelete: Cascade`). `ItemBalance.checkpointStamp
    DateTime?`.
  - `TENANT_MODELS`: `LedgerCheckpoint: 'companyId'`.
  - `resetDb`: add `ledger_checkpoints` to the TRUNCATE string.
  - `deleteLedgerFixture`: `DELETE FROM ledger_checkpoints WHERE "companyId" = …` before `DELETE FROM movements`.
  - Not added to `FULL_EXPORT_SHEETS` (`src/platform/full-export.service.ts`); `EXPECTED_SHEETS` unchanged.
- [ ] **Step 6: Env and provider.**
  - `LEDGER_CHECKPOINT_EVERY` in `env.ts`.
  - A row in the `### api` table of `docs/INFRASTRUCTURE.md`: ``| `LEDGER_CHECKPOINT_EVERY` | D | `256`: contributing
    rows between two ledger checkpoints (D-195). Leave unset; tests set it lower. |``
  - The provider in `ValuationModule`.
- [ ] **Step 7: Implement the full path.**
  - `recomputeOne` keeps its signature and replays the whole ledger with `replayFrom(ZERO_STATE, toEngine(rows), {
    ...WHOLE_LEDGER, checkpointEvery: this.checkpointEvery })`.
  - It takes `diffValuations`, calls `writeValuations(writes)`, `replaceCheckpoints(key, null, result.checkpoints)`
    and `writeBalance(key, result, new Date())`.
  - It returns as today.
  - Run Step 3 again; expected PASS (the propagation and `assertNoNewNegatives` describes included).
- [ ] **Step 8: Meta-guard cases** (each proven by CI's `e2e` job):
  - `rls.e2e-spec.ts`: a `describe('M24 ledger checkpoints')` in the M18 block's shape (`asApp`). Use
    `insertLedgerFixture(admin)` for a movement of each of two companies. The test is `the app role inserts, reads and
    deletes its own company's checkpoints, cannot update one, and sees no other company's`. UPDATE is refused with
    `/permission denied/`; a row for the other company is refused with `/row-level security/`.
  - `cross-tenant-fk.e2e-spec.ts`: `ledger_checkpoints: refuses another company project, item or movement, accepts its
    own`.
  - `company-cascade.e2e-spec.ts`: insert one checkpoint on the fixture's movement and add `ledger_checkpoints` to the
    zero count.
  - `tenant-delete.e2e-spec.ts` `fullTenant`: `ctx.owner.ledgerCheckpoint.create` on `f.ids.movement` (read its
    `projectId` and `itemId` with `ctx.owner.movement.findUniqueOrThrow`).
  - `ledger-checks.e2e-spec.ts`: `ledger_checkpoints: refuses rowsFolded 0, a negative pricePendingCount and an avgCost
    in exponent notation, accepts the boundary values`.
- [ ] **Step 9: The e2e oracle sees checkpoints** (`valuation-property.e2e-spec.ts`, proven by CI's `e2e` job).
  - In `beforeAll`, before `createTestApp()`: `process.env.LEDGER_CHECKPOINT_EVERY = '3'; resetEnvCache();`. Restore
    and `resetEnvCache()` in `afterAll`.
  - `stored(itemId)` also returns the item's checkpoints as `` `${movementId} ${rowsFolded} ${qty} ${avgCost}
    ${pricePendingCount}` `` in ledger order, so "a refused request writes nothing" covers them.
  - After the oracle's balance check, add:
    ```ts
    const expected = replayFrom(ZERO_STATE, toEngine(ledger), { ...WHOLE_LEDGER, checkpointEvery: 3 }).checkpoints;
    expect((await stored(itemId)).checkpoints).toEqual(expected.map((c) =>
      `${c.id} ${c.state.rowsFolded} ${c.state.qty.toFixed(3)} ${c.state.avgCost.toFixed()} ${c.state.pricePendingCount}`));
    count(expected.length > 0 ? 'ledger with checkpoints' : 'ledger without checkpoints');
    ```
  - Read `qty` as `toFixed(3)`.
- [ ] **Step 10: Upgrade fixture.** The migration alters `item_balances`, so under the content rule:
  - add `item_balances` to the step 4 list in `upgrade-from-release.sh`, and to the fixture's header list;
  - insert one `item_balances` row in `release-fixture.sql`, in the style of its `movements` insert and against the
    release schema (no `checkpointStamp`);
  - in `release-fixture-check.sql`, check that the row is still there with `"checkpointStamp" IS NULL`, in that file's
    existing style.
  CI's `upgrade` job is the proof.
- [ ] **Step 11: Gate** (unit files of Steps 2 and 3, `cd apps/api && pnpm exec jest src/tenancy/tenant.extension.test.ts
  src/config/env-doc.test.ts`, root `pnpm lint`, root `pnpm typecheck`). Commit:
  ```
  git add apps/api/prisma/migrations/20261220110000_m24_ledger_checkpoints/migration.sql apps/api/prisma/schema.prisma apps/api/src/tenancy/tenant-models.ts apps/api/test/helpers/app.ts apps/api/test/helpers/ledger-fixture.ts apps/api/src/config/env.ts docs/INFRASTRUCTURE.md apps/api/src/valuation/valuation.module.ts apps/api/src/valuation/valuation.service.ts apps/api/src/valuation/valuation.service.test.ts apps/api/test/rls.e2e-spec.ts apps/api/test/cross-tenant-fk.e2e-spec.ts apps/api/test/company-cascade.e2e-spec.ts apps/api/test/tenant-delete.e2e-spec.ts apps/api/test/ledger-checks.e2e-spec.ts apps/api/test/valuation-property.e2e-spec.ts scripts/ci/upgrade-from-release.sh apps/api/test/fixtures/upgrade/release-fixture.sql apps/api/test/fixtures/upgrade/release-fixture-check.sql && git commit -m "feat(valuation): ledger checkpoints written by the full replay; one-statement valuation write (M24 T4)"
  ```

**Regression net (CI):**
- `valuation-property`, `movements`, `corrections`, `transfers`, `returns-adjustments`, `imports-ledger`,
  `imports-undo`, `item-card`, `jobs` (ledger-reconcile), `valuation-recompute-cli` and `report-samples`
  (`.e2e-spec.ts`);
- `valuation.service.test.ts`, `replay*.test.ts`.

New cases: Steps 2, 8 and 9.

### Task 5: Partial replay on the write path, and reconcile's checkpoint check

**Closes:** checklist 04 line 43, "Replay limited to one item/project from the affected `occurredAt` forward" (ticked
in Task 9).

**Files:**
- Modify: `apps/api/src/valuation/valuation.service.ts`, `apps/api/src/valuation/valuation.service.test.ts`
- Modify (callers):
  - `apps/api/src/movements/movements.service.ts`
  - `apps/api/src/transfers/transfers.service.ts`
  - `apps/api/src/imports/pipeline/ledger-import.ts`
  - `apps/api/scripts/valuation-recompute.ts`
  - `apps/api/scripts/render-report-samples.ts`
  - `apps/api/test/perf/large-tenant.ts`
- Modify: `apps/api/src/jobs/ledger-reconcile.ts`, `apps/api/src/jobs/ledger-reconcile.test.ts`
- Create: `apps/api/test/ledger-checkpoints.e2e-spec.ts`
- Modify: `apps/api/test/jobs.e2e-spec.ts`

**Interfaces:**
- Consumes:
  - Task 3: `replayFrom`, `ReplayContext`, `StateAt`, `LedgerState`, `ZERO_STATE`.
  - Task 4: `writeValuations`, `writeBalance`, `replaceCheckpoints`, `diffValuations`, `this.checkpointEvery`.
  - `MovementOrderKey`.
- Produces (`valuation.service.ts`), Task 6 consumes `readSegments` and its types:
  ```ts
  export type ReplayStart = { readonly movementIds: readonly string[] } | 'FULL';
  async recompute(projectId: string, itemId: string, from: ReplayStart): Promise<ReplayResult>; // third param required
  /** A position bound: "position < bound". */
  export type LedgerBound =
    | { kind: 'START' }                               // nothing is before it
    | { kind: 'BEFORE_DATE'; date: Date }             // occurredAt < date
    | { kind: 'BEFORE_ROW'; key: MovementOrderKey }   // (occurredAt, createdAt, id) < key
    | { kind: 'AFTER_ROW'; key: MovementOrderKey }    // (occurredAt, createdAt, id) <= key
    | { kind: 'END' };                                // everything is before it
  export interface SegmentRequest {
    /** The replay resumes from the latest trusted checkpoint whose position is before this bound. */
    stateAt: LedgerBound;
    /** Rows not before `stateAt` to include, the first ones in ledger order; null = all of them. */
    rowsAfter: number | null;
    /** Only rows before this bound. */
    until: LedgerBound;
  }
  export interface SegmentRow extends LedgerRow { reversed: boolean; voidOfLedgerRow: boolean }
  export interface LedgerSegment {
    from: (MovementOrderKey & { state: LedgerState }) | null; // null: the segment starts at the ledger's first row
    rows: SegmentRow[];   // after `from`, before `until`, in ledger order
    tailLength: number;   // how many of `rows` are before `stateAt`
    /** The earliest position of a same-ledger row that a RETURN_FROM_SITE in `rows` names and that is at or before `from`. */
    returnSourceBefore: MovementOrderKey | null;
  }
  /** One statement for all requests, read-only, no lock. Untrusted checkpoints (stamp != updatedAt, or no balance row) read as none. */
  async readSegments(key: LedgerKey, requests: readonly SegmentRequest[]): Promise<LedgerSegment[]>;
  export function segmentContext(rows: readonly SegmentRow[], checkpointEvery: number | null): ReplayContext;
  ```
  - `segmentContext` sets `reversed` from `row.reversed` and `voidsOfLedgerRows` from `row.voidOfLedgerRow`.
  - In SQL, `reversed` is `EXISTS` a VOID of the same ledger with `NOT voided` and `"voidsMovementId" = m.id`.
    `voidOfLedgerRow` is `m.type = 'VOID' AND EXISTS` a row of the same ledger with `id = m."voidsMovementId"`.
  - `readSegments` implements a bound as one private builder, `before(bound, cols): Prisma.Sql`, used for the
    checkpoint lookup (on its `movementCreatedAt` and `movementId`), the tail, `rowsAfter` and `until`.
  - It reads `item_balances` trust, each checkpoint and each segment's rows in one `$queryRaw` (CTEs per request,
    `UNION ALL`, each row tagged with its request index), using `ledger_checkpoints_lookup_idx` and the movements
    replay index.
  - `ledger-reconcile.ts`: `LedgerField` gains `'checkpoint.qty' | 'checkpoint.avgCost' | 'checkpoint.pricePendingCount'
    | 'checkpoint.rowsFolded' | 'checkpoint.orphan'`.
    - `compareLedger(rows, balance, replayed, transferLines, checkpoints: { trusted: boolean; rows: readonly
      StoredCheckpoint[] })`, where `StoredCheckpoint = { movementId: string; rowsFolded: number; qty: string;
      avgCost: string; pricePendingCount: number }`.
    - The comparison runs only when trusted, against `replayFrom(ZERO_STATE, rows, { ...WHOLE_LEDGER,
      checkpointEvery: 1 })`'s states by movement id. A checkpoint at a movement with no such state is
      `checkpoint.orphan`. A missing checkpoint is not a finding.

- [ ] **Step 1: Write the failing unit tests.**
  - `ledger-reconcile.test.ts`:
    - `reports a stored checkpoint whose qty, average or pending count differs from a fresh replay`;
    - `reports a checkpoint at a voided row as checkpoint.orphan`;
    - `ignores checkpoints when the balance is not stamped`.
  - `valuation.service.test.ts`:
    - Make the `$queryRaw` mock dispatch on the joined template strings: the lock query returns the item row, and the
      earliest-affected query returns `[]`. So `{ movementIds }` with no matching row runs the full path and the
      existing propagation tests keep their meaning.
    - Add `recompute with movement ids that are not in the ledger replays the whole ledger`.
- [ ] **Step 2: Run** `cd apps/api && pnpm exec jest src/jobs/ledger-reconcile.test.ts
  src/valuation/valuation.service.test.ts`. Expected: FAIL (`compareLedger` arity, `recompute` arity).
- [ ] **Step 3: Implement the write path.**
  - `recompute(projectId, itemId, from)` → `recomputeLedger(projectId, itemId, from)` → `recomputeOne(projectId,
    itemId, from)`.
  - `recomputeOne`:
    1. `takeLock(itemId)`. If `from === 'FULL'`, run the Task 4 path.
    2. Earliest affected row: `SELECT "occurredAt", "createdAt", id FROM movements WHERE <ledger, companyId stated>
       AND id = ANY(${ids}::uuid[]) ORDER BY 1, 2, 3 LIMIT 1`. If there is none, run the full path.
    3. `let stateAt: LedgerBound = { kind: 'BEFORE_ROW', key: earliest }`. Loop: `[seg] = await readSegments(key, [{
       stateAt, rowsAfter: null, until: { kind: 'END' } }])`; while `seg.returnSourceBefore`, set `stateAt = {
       kind: 'BEFORE_ROW', key: seg.returnSourceBefore }` and read again.
    4. If `seg.from === null`, run the full path.
    5. Otherwise `result = replayFrom(seg.from.state, toEngine(seg.rows), segmentContext(seg.rows,
       this.checkpointEvery))`. Then `diffValuations(seg.rows, result.movements)`, `writeValuations`,
       `replaceCheckpoints(key, seg.from, result.checkpoints)` and `writeBalance(key, result, new Date())`.
    6. Return `{ result, rows: seg.rows, changedTransferOuts }`.
  - `carryTransferCosts` returns `{ projectId: string; movementId: string }[]` (the TRANSFER_IN whose `sourceUnitCost`
    it rewrote). `propagate` keeps a `Map<projectId, Set<movementId>>` worklist, merges ids into a pending project,
    and calls `recomputeOne(next, itemId, { movementIds: [...ids] })`. The bound and the INTERNAL throw are unchanged.
  - `assertNoNewNegatives`:
    - Run `recomputeLedger(projectId, itemId, { movementIds: [...delta.insertedIds, ...delta.voidedIds] })`. If its
      `negativeAt` is empty, `continue`.
    - Otherwise run `recomputeLedger(projectId, itemId, 'FULL')` and run the existing D-016/D-037 logic unchanged on
      that result and its rows.
    - Add a sentence to the doc comment: rows before the earliest affected row keep their running balance, so a
      replayed window with no negative position adds none.
  - The class doc comment's D-012 paragraph becomes a D-195 paragraph (HANDOVER §7.3 restored; full replay only for
    the four cases in ruling 5).
- [ ] **Step 4: Update every caller** (the required parameter makes `pnpm typecheck` list them):
  - `movements.service.ts`: the inbound create passes `{ movementIds: [created.id] }`; `setPrice` passes `{
    movementIds: [id] }`.
  - `transfers.service.ts` `receive`: collect each `insertMovement(...)` result's `id` and pass them per key.
  - `ledger-import.ts` (the `acceptNegative` branch): `{ movementIds: plan.rows.map((r) => r.id) }`.
  - `valuation-recompute.ts`, `render-report-samples.ts` and `large-tenant.ts`: `'FULL'`.
- [ ] **Step 5: Implement reconcile's check.**
  - `LedgerReconcileJob.check` reads, for the same keys, `ledger_checkpoints` (`ledgerCheckpoint.findMany`) and the
    balance's `checkpointStamp` and `updatedAt`.
  - It passes `{ trusted, rows }` to `compareLedger` and repairs nothing.
  - Run Step 2 again; expected PASS.
- [ ] **Step 6: Write the e2e spec** `apps/api/test/ledger-checkpoints.e2e-spec.ts`.
  - Set `LEDGER_CHECKPOINT_EVERY = '3'` with `resetEnvCache()` before `createTestApp()`; restore it in `afterAll`.
  - Each test builds a ledger of about 12 rows through the API and ends by comparing the stored checkpoints with
    `replayFrom(ZERO_STATE, toEngine(ledger), { ...WHOLE_LEDGER, checkpointEvery: 3 }).checkpoints` (Task 4's
    format).
  - A full replay is detected by a canary: an early row's `unitCost` set to `'1'` by owner SQL before the request.
    The partial path leaves it at `'1'`; a full replay repairs it.
  - Tests:
    - `a save after the last checkpoint replays only the rows after it`: the canary survives.
    - `a back-dated receipt replays from the checkpoint before it and rewrites the checkpoints after it`: a canary
      before it survives, and the rows after it are revalued.
    - `a void replays from the checkpoint before its target`.
    - `a return naming an issue before the checkpoint replays from before that issue`: the return's `unitCost` equals
      the issue's.
    - `a late price on an early pending receipt replays from before it`.
    - `a transfer receipt whose source cost moved replays the destination from the TRANSFER_IN`: price the source's
      pending receipt after the transfer.
    - `a balance written without a stamp makes the next save replay the whole ledger`: owner SQL `UPDATE
      item_balances SET "updatedAt" = "updatedAt" + interval '1 millisecond'` (what the previous release's
      `@updatedAt` write leaves); the canary is repaired, and the stamp equals `updatedAt` afterwards.
    - `an outbound refused on a ledger with checkpoints leaves rows, balance and checkpoints unchanged`.
  - Proven by CI's `e2e` job.
- [ ] **Step 7: Reconcile e2e** in `jobs.e2e-spec.ts`, beside the existing `item_balances` corruption case:
  `ledger-reconcile reports a corrupted checkpoint and repairs nothing`. Owner SQL `UPDATE ledger_checkpoints SET qty =
  qty + 1` on a ledger that has one (K = 3, set as in Step 6). Expect a `checkpoint.qty` mismatch and the row
  unchanged. Proven by CI's `e2e` job.
- [ ] **Step 8: Gate** (Step 2's files, root `pnpm lint`, root `pnpm typecheck`). Commit:
  ```
  git add apps/api/src/valuation/valuation.service.ts apps/api/src/valuation/valuation.service.test.ts apps/api/src/movements/movements.service.ts apps/api/src/transfers/transfers.service.ts apps/api/src/imports/pipeline/ledger-import.ts apps/api/scripts/valuation-recompute.ts apps/api/scripts/render-report-samples.ts apps/api/test/perf/large-tenant.ts apps/api/src/jobs/ledger-reconcile.ts apps/api/src/jobs/ledger-reconcile.test.ts apps/api/test/ledger-checkpoints.e2e-spec.ts apps/api/test/jobs.e2e-spec.ts && git commit -m "feat(valuation): replay from the last checkpoint before the affected row (M24 T5, D-195)"
  ```

**Regression net (CI):**
- Task 4's list. Its `valuation-property` oracle now runs on the partial path at K = 3, over back-dating, voids,
  corrections, prices and refusals.
- `imports-perf` and `transfers` for propagation.

New cases: Steps 1, 6 and 7.

### Task 6: The item card from checkpoints

**Closes:** checklist 04 line 31, "Running balance on item card computed … from checkpoints, not in JS over 10k rows"
(ticked in Task 9).

**Files:**
- Modify: `apps/api/src/movements/item-card.service.ts`
- Modify: `apps/api/test/item-card.e2e-spec.ts`, `apps/api/test/valuation-property.e2e-spec.ts`

**Interfaces:**
- Consumes:
  - Task 5: `readSegments`, `SegmentRequest`, `LedgerBound`, `LedgerSegment`, `SegmentRow`, `segmentContext`.
  - Task 3: `replayFrom`, `balanceOf`, `ZERO_STATE`, `LedgerState`.
  - `combineBalances`, `Balance` (`stock-figures.ts`); `zonedDayBounds`; `encodeCursor`/`decodeCursor`;
    `compareMovements`.
  - No `ValuationService` change: the card never writes checkpoints.
- Produces: the same `card(itemId, query)` response, field for field. `printable()` and `balance()` are unchanged.

The computation, per project `p` in `projectIds`:

| Segment | `stateAt` | `rowsAfter` | `until` |
|---|---|---|---|
| opening (only with `from` and a cursor) | `BEFORE_DATE(windowStart)` | `0` | same as `stateAt` |
| page | cursor ? `AFTER_ROW(cursor)` : `from` ? `BEFORE_DATE(windowStart)` : `START` | `limit + 1` | `to` ? `BEFORE_DATE(windowEnd + 1 ms)` : `END` |
| closing | the page's `until` | `0` | the page's `until` |

- One `readSegments(key, [...])` call per project.
- If any segment's `returnSourceBefore` is set, re-issue the whole call for that project with that segment's
  `stateAt` replaced by `BEFORE_ROW(returnSourceBefore)`, repeating while it is set. One statement per call keeps the
  segments of a project in one snapshot.
- Each segment is replayed with `replayFrom(seg.from?.state ?? ZERO_STATE, toEngine(seg.rows),
  segmentContext(seg.rows, null))`.
- The state at `stateAt`: the state after the last of the first `tailLength` rows that contributed, else
  `seg.from?.state ?? ZERO_STATE`. Read it from K = 1 checkpoints: `segmentContext(seg.rows, 1)` for the replay is
  allowed.
- A project enters a combine only when its state has `rowsFolded > 0`.
- `opening`, the page's start state and `closing` = `combineBalances` over the present projects' `balanceOf(state)`.
  Without a cursor, `opening` is the page's start state.
- Page rows: merge every project's rows after its `tailLength`, sort with `compareMovements`, and take `limit + 1`.
  The first `limit` are the page; an extra row sets `nextCursor`.
  - This is exact because each project supplied its first `limit + 1` rows after the start.
  - Walk them from the page start states, updating the row's project with `balanceOf` of its row state, so
    `runningBalance` is the combine after the row.
  - `valued`, `negative` and `inBalance` come from each project's page replay.
  - `voided` is `row.voided || row.reversed`.
- `pricePendingCount` is the sum of the present projects' closing `pricePendingCount`; `provisional` is
  `pricePendingCount > 0`.

- [ ] **Step 1: Write the failing e2e cases** in `item-card.e2e-spec.ts`. Set `LEDGER_CHECKPOINT_EVERY = '3'` with
  `resetEnvCache()` before `createTestApp()` and restore it in `afterAll`, so every existing case in the file now runs
  over checkpoints. That is the parity net, the 10,000-movement timing case included. Add:
  - `a deep consolidated page from checkpoints equals the same page read in full`.
    - Two projects, about 30 interleaved rows, back-dated rows and a void.
    - Page through with `limit=4` and collect every body.
    - Then owner SQL `UPDATE item_balances SET "updatedAt" = "updatedAt" + interval '1 millisecond'` (untrusted), page
      again, and `expect(bodiesUntrusted).toEqual(bodiesTrusted)`.
  - `reads balances from checkpoints: a corrupted checkpoint changes the answer` (positive control). Owner SQL `UPDATE
    ledger_checkpoints SET qty = qty + 1000`; the trusted card's closing `balance.qty` moves by 1000.
  - `a window and a cursor resume from checkpoints: opening, page and closing equal the full read`. Use `from` and `to`
    in the middle, with trusted and untrusted bodies equal.
  - `a VOID on a later page strikes its target on this page and leaves it out of the running balance`.
  - `a return whose issue sorts before the page's checkpoint takes the issue's cost`.
  Proven by CI's `e2e` job.
- [ ] **Step 2: The property walks the card** (`valuation-property.e2e-spec.ts`, proven by CI's `e2e` job). After
  the oracle:
  ```ts
  const walked = await walkCard(itemId, 2); // GET /items/:id/card?projectId=…&limit=2, following nextCursor
  expect(walked.rows.map((r) => `${r.id} ${r.runningBalance?.qty ?? '-'} ${r.unitCost}`)).toEqual(
    expectedCard(fresh, ledger)); // ledger order; '-' for rows fresh.movements omits; unitCost from fresh, else the stored one
  expect(walked.balance.qty).toBe(fresh.qty.toFixed(3));
  expect(walked.pricePendingCount).toBe(fresh.pricePendingCount);
  ```
  `walkCard` and `expectedCard` are local helpers in the spec. Format `runningBalance.qty` as the API does (3dp
  string).
- [ ] **Step 3: Do not run them** (database-backed); they pass on today's code except the positive control, which
  fails until Step 4.
- [ ] **Step 4: Implement `card`** as the table above. Delete the `valuation.project` loop and the whole-walk
  `voidTargets` set. Keep `PAGE_SELECT`, `archived` and `actionsFor`, and the row mapping, except the two lines that
  read `valued` and `voidTargets`.
- [ ] **Step 5: Gate** (`cd apps/api && pnpm exec jest src/movements`, root `pnpm lint`, root `pnpm typecheck`).
  Commit:
  ```
  git add apps/api/src/movements/item-card.service.ts apps/api/test/item-card.e2e-spec.ts apps/api/test/valuation-property.e2e-spec.ts && git commit -m "feat(card): running balances from ledger checkpoints (M24 T6)"
  ```

**Regression net (CI):**
- `item-card.e2e-spec.ts`, whole, at K = 3, including "is not a write", the page and window cases, provisional,
  negative, void, the scope and consolidated cases, PDF and xlsx, and the 10k timing;
- `reports` (the card PDF);
- `valuation-property` (the card walk).

New cases: Steps 1 and 2.

### Task 7: Database connections on the `db-size` heartbeat

**Closes:** checklist 16 line 40's connections part (ticked in Task 9).

**Files:**
- Modify: `docker/ops/backup.sh`, `scripts/ops-job-test.sh`
- Modify: `docs/INFRASTRUCTURE.md` (`### backup` table only)

**Interfaces:**
- Consumes: `size_ping`, `say` and the call `check_db_size || true` in `backup.sh`; `run_size_backup`, `size_pings`
  and `req_line` in `ops-job-test.sh` §9.
- Produces:
  - `DB_CONN_ALERT_PCT`: optional, a whole number from 1 to 100. It works only with `DB_SIZE_HEARTBEAT_URL`.
  - Functions:
    - `check_db_size` no longer pings. It appends a failure message to the global `db_failures` (newline-separated)
      and logs as today.
    - `check_db_connections` does the same.
    - `report_db_checks` sends one ping: `size_ping /fail "$db_failures"` if any check failed, `size_ping ""` if a
      check ran and passed, nothing if none ran.
  - The call becomes `run_db_checks || true`. It runs the two checks, then the report.
  - Messages, exact:
    - `DB_CONN_ALERT_PCT is not a whole number from 1 to 100; connections were not checked`
    - `could not read the database connections (alert at <pct>%)`
    - `database connections <used> of <usable> usable is over DB_CONN_ALERT_PCT=<pct>%`
    - the passing log line: `database connections <used> of <usable> usable (alert at <pct>%)`
  - Query, as the backup role, with the same `psql` options as the size read: `SELECT (SELECT count(*) FROM
    pg_stat_activity WHERE datname = current_database() AND backend_type = 'client backend') || ' ' ||
    (current_setting('max_connections')::int - current_setting('superuser_reserved_connections')::int)`.
  - Over means `used * 100 > usable * pct`.

- [ ] **Step 1: Check visibility (run locally).** As a non-superuser role on the local Postgres, run the query above
  and record in the commit message body that `datname` and `backend_type` are visible for other roles' sessions.
  Create a throwaway role with LOGIN only, and drop it afterwards. If they are not visible, stop and report
  NEEDS_CONTEXT (no new privilege, ruling 9).
- [ ] **Step 2: Write the failing ops cases** in `ops-job-test.sh`, a new block after §9's last case: `step
  "backup.sh connections check (DB_CONN_ALERT_PCT)"`. Each case asserts exactly one ping, or none, with `size_pings`:
  - `conn-over`: `DB_CONN_ALERT_PCT=1` with the size URL → one `POST …/fail`, and the log matches `^backup: database
    connections [0-9]+ of [0-9]+ usable is over DB_CONN_ALERT_PCT=1%`.
  - `conn-under`: `100` → one `GET`, and the passing line is logged.
  - `conn-bad`: `0`, `101` and `50%` → one `POST …/fail` each, and the message is named.
  - `conn-and-size`: `DB_SIZE_ALERT_MB=1 DB_CONN_ALERT_PCT=100` → exactly one `POST …/fail` (no success ping after
    it).
  - `conn-only`: `DB_CONN_ALERT_PCT=100` without `DB_SIZE_ALERT_MB` → one `GET`, and no `database size` line.
  - The existing §9 cases stay as they are (`size-nolimit` still gets no ping).
- [ ] **Step 3: Run locally** `bash scripts/ops-job-test.sh` (Docker). Expected: the new block fails.
- [ ] **Step 4: Implement** in `backup.sh`:
  - the header comment entry for `DB_CONN_ALERT_PCT`, which says a 6-hourly sample catches mis-sized pools and leaks,
    not spikes;
  - the functions above. Validate with the size check's pattern (digits only, at most 3, 1 to 100).
- [ ] **Step 5: Run locally** `bash scripts/ops-job-test.sh`. Expected: every step passes.
- [ ] **Step 6:** Add a `DB_CONN_ALERT_PCT` row to the `### backup` table of `docs/INFRASTRUCTURE.md` in its column
  format. Gate: root `pnpm lint`, root `pnpm typecheck`. Commit:
  ```
  git add docker/ops/backup.sh scripts/ops-job-test.sh docs/INFRASTRUCTURE.md && git commit -m "feat(ops): connections check on the db-size heartbeat (M24 T7)"
  ```

### Task 8: Perf fixture, EXPLAIN coverage, measurements and the capacity estimate

**Closes:** checklist 04 lines 35, 47 and 87 (ticked in Task 9 with this task's numbers).

**Files:**
- Modify: `apps/api/test/perf/large-tenant.ts`, `apps/api/test/perf/load.e2e-spec.ts`,
  `apps/api/test/perf/perf.e2e-spec.ts`
- Modify: `docs/INFRASTRUCTURE.md` (new section 5)
- Create, only if a plan qualifies: `apps/api/prisma/migrations/20261220120000_m24_explain_indexes/migration.sql`,
  plus its `@@index` lines in `apps/api/prisma/schema.prisma`

**Interfaces:**
- Consumes:
  - `buildLargeTenant`, `runConcurrent`, `ledgerProjectIndex` (`large-tenant.ts`);
  - `capture`, `isSelect`, `literal`, `inlineParams`, `SEQ_SCAN_TABLES`, the `named` and `plan` lists in
    `load.e2e-spec.ts`;
  - `discoverRoutes(app): Route[]` with `Route.key` as `METHOD /path` (`test/helpers/route-inventory.ts`);
  - `insertLedgerFixture`, `insertTransferFixture`, `insertM3aFixture` (`test/helpers/ledger-fixture.ts`) as the
    column sets for the new rows.
- Produces:
  - `export async function addBreadth(ctx: TestApp, big: LargeTenant): Promise<Breadth>` in `large-tenant.ts`,
    called by `load.e2e-spec.ts` after `buildLargeTenant`. It inserts by owner SQL, then runs `recompute(...,
    'FULL')` on every touched ledger, sources before destinations. It inserts:
    - 200 transfers from project k to k+1 on spread items: 150 RECEIVED (TRANSFER_OUT plus TRANSFER_IN, `sourceMovementId`
      set) and 50 DISPATCHED;
    - 100 edit requests (50 PENDING, 50 REJECTED);
    - 200 VOIDs of spread ISSUEs (target `voided = true`, the VOID at the target's `occurredAt` and `createdAt = now()`,
      direction IN);
    - 200 RETURN_FROM_SITE of qty 2 naming spread ISSUEs, one minute after each;
    - 500 plan lines; 100 assets and 200 assignments (half returned);
    - one COMMITTED import job, with `importJobId` set on 1,000 spread movements.
  - `buildLargeTenant` spreads the spread rows' `occurredAt` and `createdAt` uniformly over the last 730 days, still
    in per-ledger order. The hot ledger is unchanged.
  - `load.e2e-spec.ts`:
    - `OUT = …/out/perf/m24`.
    - The sources become `{ route: string; name: string; path: string; caller: Caller }[]`, where `route` is a
      `Route.key`.
    - `EXPLAIN_EXEMPT: Readonly<Record<string, string>>` (route key → reason).
    - A new test, `every GET route has an EXPLAIN source or a reasoned exemption`:
      ```ts
      const gets = discoverRoutes(app).filter((r) => r.method === 'GET').map((r) => r.key);
      const covered = new Set(sources.map((s) => s.route));
      expect(gets.filter((k) => !covered.has(k) && !(k in EXPLAIN_EXEMPT))).toEqual([]);
      expect(Object.keys(EXPLAIN_EXEMPT).filter((k) => !gets.includes(k))).toEqual([]); // no stale exemption
      ```
    - Sources cover every report id under `GET /reports/:id` (one source per id), every list endpoint, `/search`,
      and the consolidated card (no `projectId`).
    - Valid exemption reasons: "one row by primary key", "same statements as `<route>`" (exports), "no database read",
      "platform route, not tenant data".

- [ ] **Step 1: Write the coverage test and the sources.** Run locally `pnpm --filter @raseed/api test:perf --
  load.e2e-spec`. Expected: the new test fails, listing the uncovered routes. Add a source or a reasoned exemption for
  each until it passes.
- [ ] **Step 2: Broaden the fixture** (`addBreadth`, the 730-day spread). Run locally again. Expected: PASS. Every
  plan is in `out/perf/m24/explain/`, and `load.md` lists Seq Scans per query.
- [ ] **Step 3: Decide indexes (D-105).**
  - For each plan with a `Seq Scan` on a table over 1,000 rows, or a `Rows Removed by Filter` over 1,000, check
    whether an index would remove it, using `EXPLAIN` on a scratch `CREATE INDEX` inside a rolled-back transaction on
    the local test database.
  - Only those indexes go in `20261220120000_m24_explain_indexes` (header `-- Rollback: forward-fix only; DROP INDEX IF
    EXISTS <names>`, plain, with the m13 reason), mirrored as `@@index`.
  - If none qualify, create no migration.
  - Either way, write the result per query (name, plan node, rows, decision) into the commit message body.
- [ ] **Step 4: Measure line 47 after** (run locally `pnpm --filter @raseed/api test:perf -- perf.e2e-spec`). Record
  the two `PERF` lines (first save on the bulk-unvalued 10k ledger; back-dated receipt at row 1) beside Task 4 Step
  1's "before" lines (in that commit's message: `git log --grep "M24 T4, before"`).
- [ ] **Step 5: Measure bytes per movement** on the large fixture. Add a log line in `load.e2e-spec.ts`:
  `pg_total_relation_size('movements') / count(*)`, and the same for `audit_logs` per movement, and
  `pg_total_relation_size('ledger_checkpoints')`.
- [ ] **Step 6: Write section `## 5. Capacity estimate (M24, D-195)`** at the end of `docs/INFRASTRUCTURE.md` (after
  §4, outside the `### api` table that `env-doc.test.ts` reads).
  - `tenants ≤ min(C_conn, C_cpu, C_disk, C_spend)`, each with its formula:
    - `C_conn = (connection_limit × api replicas) / peak concurrent requests per tenant`;
    - `C_cpu = sustained requests/s at p95 < 500 ms (load.md, concurrency 10) / peak requests/s per tenant`;
    - `C_disk = (volume bytes − used bytes) / (bytes per movement × movements per tenant per month × months kept)`;
    - `C_spend = monthly budget / cost per tenant`.
  - Today's measured inputs: Step 5's bytes; `load.md`'s throughput; production database 13 MB on 2026-12-18;
    `movements` 1,983 rows / 1.3 MB on 2026-12-19.
  - The owner's named blanks: `RAILWAY_PLAN`, `VCPU`, `RAM_GB`, `MAX_CONNECTIONS`, `MONTHLY_BILL_USD`.
  - One worked example, with the blanks left as symbols.
- [ ] **Step 7: Gate** (root `pnpm lint`, root `pnpm typecheck`, and `cd apps/api && pnpm exec jest
  src/config/env-doc.test.ts`, since the doc is test-read). Commit, adding the migration and schema only if Step 3
  created them:
  ```
  git add apps/api/test/perf/large-tenant.ts apps/api/test/perf/load.e2e-spec.ts apps/api/test/perf/perf.e2e-spec.ts docs/INFRASTRUCTURE.md && git commit -m "test(perf): EXPLAIN every GET route on a broader fixture; capacity estimate (M24 T8)"
  ```

### Task 9: Records

**Closes:** the milestone's records.

**Files:**
- Modify: `docs/DECISIONS.md`
- Create: `docs/M24-CLOSEOUT.md`
- Modify: the checklists `docs/raseed-checklists/04-backend-and-database-performance.md`,
  `13-billing-and-subscriptions.md` and `16-observability-and-reliability.md`
- Modify: `docs/OPERATIONS.md` (§7), `docs/runbooks/monitoring.md`, `docs/DEPLOY-RAILWAY.md` (variable table),
  `docs/AGENT-HANDOVER.md` (§1, §4), `docs/runbooks/release-qa.md`, `docs/privacy/data-inventory.md`
- Modify only if changed: `docs/THREAT-MODEL.md`. `docs/API-CHANGELOG.md` is not touched (no response changes).

**Interfaces:**
- Consumes:
  - Task 1's index list; Task 2's table; Task 4's table, stamp and K;
  - Task 5's write rule and reconcile fields; Task 6's segment rule; Task 7's variable and messages;
  - Task 8's EXPLAIN decisions, the before and after timings, the bytes per movement and §5;
  - Task 4 Step 1's commit body.
- Produces: no code.

- [ ] **Step 1: D-195** at the top of `DECISIONS.md`, in the house format:
  - It supersedes D-012 (whole-ledger replay on every write) and amends D-105 (the index rule now includes FK
    coverage).
  - It states the FK coverage rule, verbatim from Task 1.
  - The checkpoint design: K, the columns, the `toFixed()` text, the stamp trust rule and why, written only on the
    write path, no export.
  - The write rule: the earliest affected row, the strict `<` checkpoint, the return restart, the delete bound, and
    the four full-replay cases.
  - The batched write.
  - The card's segments and why the closing balance does not read `item_balances`.
  - The billing table.
  - The connections check.
  - Line 47's outcome with both figures.
  - Rulings 1 to 13 with their alternatives and costs.
- [ ] **Step 2: Checklist ticks with evidence** (file and test names; the measured numbers):
  - 04: line 10 (Task 1 spec), 31 (Task 6), 35 (Task 8: `out/perf/m24/`, the coverage test), 43 (Task 5).
  - 04 line 47: `[x]` if both "after" figures are under 1,000 ms. Otherwise `Amended (D-195): <figure> ms for <case>;
    no queue (D-190 part 2)`.
  - 04 line 87: §5 of `INFRASTRUCTURE.md`, with its blanks named.
  - 13 line 8: Task 2. Also update line 144's "Deferred" note.
  - 16 line 40: the connections part (Task 7). Slow queries and storage stay as they are.
- [ ] **Step 3: Operations docs.**
  - `OPERATIONS.md` §7: replace the "Known cost" 9.4 s paragraph with Task 8's figures.
  - `monitoring.md`: the `db-size` heartbeat now carries the connections check; the meaning of a `/fail` body; the
    6-hourly-sample caveat.
  - `DEPLOY-RAILWAY.md` variable table: `DB_CONN_ALERT_PCT` (backup service), with a suggested `80`.
  - `data-inventory.md`: add `ledger_checkpoints` to the "None" row with `item_balances`.
  - `AGENT-HANDOVER.md` §1: the M24 state. §4: "a write path calls `recompute(projectId, itemId, { movementIds })` with
    the rows it touched; `'FULL'` only in the four ruling-5 cases", and "`ledger_checkpoints` is written only by
    `ValuationService`".
- [ ] **Step 4: `release-qa.md`.**
  - Add `### M24 checks` with these items:
    - after the deploy, `ledger-reconcile` reports no `checkpoint.*` field;
    - set `DB_CONN_ALERT_PCT=80` on the backup service and read the next run's log line;
    - the owner fills §5's blanks.
  - Under `### M23-b checks`, record the controller's results of 2026-12-19:
    - production `movements` held 1,983 rows / 1.3 MB, 168 with a `docNo`, and `transfers` 0 rows, so the plain index
      build is safe;
    - on a throwaway Postgres 16 with 2,000,000 movements and 200,000 transfers, both document-number queries used the
      new indexes with a literal pattern, and still did on the seventh prepared execution;
    - under `plan_cache_mode = force_generic_plan`, the movements query fell back to the company-and-date index and
      took about 0.2 s at 100,000 rows for one company;
    - a prefix matching 50,000 rows took about 0.25 s;
    - the real-phone pass is still the owner's job after release;
    - the owner approved the Arabic copy on 2026-12-19.
- [ ] **Step 5: `docs/M24-CLOSEOUT.md`** in the shape of the newest `docs/M*-CLOSEOUT.md`:
  - what shipped, per task;
  - the measured numbers;
  - "Owed to you": §5's blanks, `DB_CONN_ALERT_PCT`, the release QA block;
  - parked items.
- [ ] **Step 6: Gate** (root `pnpm lint`, root `pnpm typecheck`). Commit:
  ```
  git add docs/DECISIONS.md docs/M24-CLOSEOUT.md docs/raseed-checklists/04-backend-and-database-performance.md docs/raseed-checklists/13-billing-and-subscriptions.md docs/raseed-checklists/16-observability-and-reliability.md docs/OPERATIONS.md docs/runbooks/monitoring.md docs/DEPLOY-RAILWAY.md docs/AGENT-HANDOVER.md docs/runbooks/release-qa.md docs/privacy/data-inventory.md && git commit -m "docs(m24): D-195, close-out, checklist evidence (M24 T9)"
  ```
  Add `docs/THREAT-MODEL.md` to the command only if it changed.

## Seams between tasks

| Producer | Consumer | What crosses |
|---|---|---|
| T1 | T4 | `uncoveredForeignKeys` must stay `[]` with `ledger_checkpoints`' FKs (the PK covers the movement FK, the lookup index covers the project FK, and `ledger_checkpoints_companyId_itemId_idx` covers the item FK) |
| T2 | T9 | `PAYMENT_TRANSITIONS` cells, `UnappliedReason` now in `@raseed/shared` |
| T3 | T4, T5, T6 | `replayFrom`, `ReplayContext` (`reversed`, `voidsOfLedgerRows`, `checkpointEvery`), `LedgerState`, `StateAt` (`id` = movement), `balanceOf`, `ZERO_STATE`, `WHOLE_LEDGER`, exported `voidTargets` |
| T4 | T5 | `diffValuations`, `writeValuations`, `writeBalance(key, result, stamp)`, `replaceCheckpoints(key, after, checkpoints)`, `this.checkpointEvery`, `LEDGER_CHECKPOINT_EVERY` env and provider token |
| T4 | T5, T6, the oracle | checkpoint text format `` `${movementId} ${rowsFolded} ${qty.toFixed(3)} ${avgCost.toFixed()} ${pricePendingCount}` ``; trust = `checkpointStamp = updatedAt` |
| T4 Step 1 | T8, T9 | the "before" `PERF` lines in the commit body (`git log --grep "M24 T4, before"`) |
| T5 | T6 | `readSegments(key, requests)`, `SegmentRequest`, `LedgerBound` (five kinds), `LedgerSegment` (`from`, `rows`, `tailLength`, `returnSourceBefore`), `SegmentRow` (`reversed`, `voidOfLedgerRow`), `segmentContext`. `rowsAfter` and `BEFORE_DATE`/`AFTER_ROW` are first exercised by T6's e2e |
| T5 | T8 | `recompute(…, 'FULL')` in `large-tenant.ts` and `addBreadth` |
| T7 | T9 | `DB_CONN_ALERT_PCT`, the four messages |
| T8 | T9 | EXPLAIN decisions, the after timings, bytes per movement, INFRASTRUCTURE §5 |

## Self-review (done while writing)

- **Spec coverage.** Each scope item in D-190 part 4 maps to a task:

  | D-190 part 4 item | Task |
  |---|---|
  | FK indexes | T1 |
  | Billing state table | T2 |
  | Replay from the affected row | T3, T5 |
  | Checkpoints for the card | T4, T6 |
  | Line 47 measured, no queue | T4 Step 1, T8 Step 4 |
  | EXPLAIN on realistic data | T8 |
  | Connections | T7 |
  | Capacity | T8 Step 6 |

  Every checklist line named in the header is ticked in T9 Step 2.
- **One reasonable implementation per step.** Signatures, table and index names, the env name and bounds, messages
  and test names are given. Function bodies are not: the SQL of `readSegments` is specified by its predicates and
  output, not written. That is deliberate: it is the reviewer's trace in Task 5.
- **Consistent names across tasks:**
  - `LedgerState` fields are `qty`, `avgCost`, `pricePendingCount` and `rowsFolded` everywhere.
  - A checkpoint position is `("occurredAt", "movementCreatedAt", "movementId")` in SQL and a `MovementOrderKey` in
    TS.
  - `checkpointEvery` is the context field, the service property and the provider value.
  - `ReplayStart` is `{ movementIds } | 'FULL'` at every caller.
- **Review Focus tests exist in their owning tasks:**
  - RF1: T3 Step 4;
  - RF2: T5 Step 6;
  - RF3: T6 Step 1;
  - RF4: T1 Step 1;
  - RF5: T2 Step 5.
- **Proportion.** Nine tasks. The plan describes about 1,500 lines of code and tests and is shorter than that. Tasks 4
  and 5 are the largest because the meta-guards and callers are many; each step names its files.
- **Green commits:**
  - T4 keeps `recompute`'s signature, so its callers are untouched until T5 changes them all in one commit.
  - T6 changes no signature.
  - T4 Step 1 commits a test-only change.

## Plan author's notes

1. **Ruling 3's VOID rule is generalized.** The ruling says a VOID whose target is *earlier* in the same ledger never
   contributes. The plan applies it to a target anywhere else in the same ledger, and adds the mirror case (a window
   row reversed by a VOID anywhere else in the ledger). Three reasons:
   - The property generator (`ledgerArb`) produces VOIDs that sort before their targets and missing flag flips.
   - The card's segments end before the ledger's end, so a VOID on a later page must still strike its target.
   - A real VOID always sorts after its target in the target's ledger, so the generalization changes nothing for
     stored data.
2. **The `checkpointStamp` trust rule (ruling 12) is my addition.** Without it, a write by the previous release
   (rolling deploy, or a rollback per `docs/OPERATIONS.md` §8) would change a ledger and leave checkpoints that a
   later new-release save or card read trusts. That would mean silently wrong costs. Prisma's `@updatedAt` on the old
   release breaks the equality automatically. The new release writes the balance with raw SQL so both columns get the
   same instant, without relying on Prisma's handling of an explicit `@updatedAt` value.
3. **The card's closing balance comes from a checkpoint and its tail, not `item_balances`** (deviates from ruling 6).
   The existing test `is not a write: stored valuation is neither refreshed nor repaired by reading` sets
   `item_balances.qty` to 999 and expects the card to show 10. Reading the closing state from checkpoints also keeps
   `pricePendingCount` exact and the closing balance in the same statement as the page.
4. **The average is stored as `Decimal#toFixed()`, not `toString()`** (deviates from ruling 4's wording).
   `toString()` switches to exponent notation for small magnitudes (`1e-7`). `toFixed()` without an argument gives the
   same digits in plain notation, and a CHECK enforces that form.
5. **K is configurable** (`LEDGER_CHECKPOINT_EVERY`, default 256, through a Nest provider so `scripts/valuation-recompute.ts`'s
   `new ValuationService(prisma)` keeps working). `valuation-property.e2e-spec.ts` builds ledgers of 4 to 12 requests,
   which never reach 256. Without a lower K in that spec, it could not prove Tasks 4 to 6. The env var is documented
   in the `### api` table because `env-doc.test.ts` requires it.
6. **The "before" timings are taken at Task 4 Step 1**, a test-only commit before any write-path change. Task order is
   otherwise as the caller gave it.
7. **Line 47 is likely to stay over 1 s.** A back-dated row at position 1 has no checkpoint before it, so it is a full
   replay by construction. The same holds for the first save on a bulk-unvalued ledger, which has no checkpoints yet.
   Checkpoints do not help these two cases. The batched write is what shrinks them. If either "after" figure is 1 s or
   more, the line is `Amended (D-195)` with the figure, as ruled.
8. **The two DB checks report through one ping per run.** If the size and connections checks each pinged the same
   heartbeat, a passing second ping would hide a failing first one. `check_db_size` therefore stops pinging and
   `report_db_checks` pings once. The existing §9 cases keep their one-ping assertions.
9. **`item_balances` joins the upgrade fixture's table list,** because the migration adds a column to it (the M18-f
   content rule). M23-b's ruling 9 exempted indexes only.
10. **`recompute` gains a required third parameter** (`{ movementIds } | 'FULL'`). This matches the house rule in
    `assertNoNewNegatives`' doc comment: an omission must be visible at the call site, never a default.
    `assertNoNewNegatives` keeps its signature and derives the ids. When its replayed window shows a negative, it
    falls back to a full replay and the unchanged D-016/D-037 logic. That costs extra only on ledgers that read
    negative.
11. **The card narrows `voided` for cross-ledger VOIDs.** It now honours a live VOID only in the row's own ledger
    (it used to honour one in any project of the item). `corrections.service.ts` always writes a VOID into its
    target's ledger, so no stored data changes.
12. **The EXPLAIN check covers every GET route, not only "list" routes.** `GET /reports/:id` ends in a parameter, so
    no path rule separates lists from single reads. Each exemption carries a reason instead.
13. **The load spec's output moves from `out/perf/m13` to `out/perf/m24`** (git-ignored). The M13 evidence stays as
    cited in `docs/M13-CLOSEOUT.md`.
14. **`'pay renewal'` keeps its name** as the SUBSCRIPTION event in the transitions test. Renaming it would churn 6
    rows and the doc comment for nothing.
15. **For the 27 indexes,** the eight tenant FKs that the research lists with `companyId` get two-column indexes, and
    the rest get one column on the non-company column. Both forms satisfy the 27-rule. The names assume database
    column names equal field names, except `platform_admin_id`, which the research gives as the column name.
