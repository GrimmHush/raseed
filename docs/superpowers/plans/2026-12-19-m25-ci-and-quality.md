# M25: CI and quality — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Load sdd-extras alongside. Steps use checkbox
> (`- [ ]`) syntax for tracking.

**Goal:** Close the D-190 part 4 scope for CI and quality, and pay what the 2026-12-19 release left owed:
- the upgrade fixture rewritten against the new release schema;
- the M23-b `docNo` search pinned with an EXPLAIN as the app role, and its two unused indexes dropped;
- `valuation:recompute` finding a stale stored movement cost;
- a CI check that every GET route has an EXPLAIN entry;
- zod 4, which empties the audit ignore list;
- one `pnpm dedupe`;
- knip in the root lint;
- release notes from commits;
- an SBOM for each production image;
- a fresh-clone job that runs the README's own commands;
- a phone project in the browser suite, with a storekeeper flow and a layout-shift measurement;
- screenshot comparison of key screens, English and Arabic, phone and desktop.

Checklist lines: 03 "CLS under 0.1" and "Dependencies checked for duplicates"; 06 "Screenshot every screen";
10 the zod advisory line and "SBOM generated for releases"; 18 "Mobile viewport runs for storekeeper flows" and
"Screenshots of key screens … compared on each PR"; 19 "knip output" and "Fresh clone to running app";
20 "Release notes generated from conventional commits".

**Architecture:**
- No product behaviour changes. One migration (drops two indexes). No new route, error code or screen.
- zod moves from 3.25.76 to the newest 4.x at or above 4.6.6, in `packages/shared` and `apps/api`, keeping
  `import { z } from 'zod'`. Deprecated-but-working forms (`.strict()`, `z.nativeEnum`, `.email()`, `.uuid()`,
  `.datetime()`) stay as they are.
- knip is the one new npm dependency (root devDependency). It joins the root `pnpm lint`, so CI runs it with no
  workflow edit.
- `ci.yml` gains one job (`fresh-clone`) and steps in two existing jobs (`images`: SBOM; `browser`: snapshot upload).
- The browser suite gains a `mobile` project that runs only `e2e/mobile-*.spec.ts`, and a `visual.spec.ts` that both
  projects run.

**Tech Stack:** NestJS 10 + Prisma 6 + Postgres 16 with RLS; zod; jest (api), vitest (shared, web); Playwright 1.66;
GitHub Actions; pnpm 9.12; Node 24.17.

**Spec:** `docs/DECISIONS.md` D-190 part 4 (the M25 line), D-175, D-142, D-098, D-092, D-195; `docs/M24-CLOSEOUT.md`
"Deferred" and "Owed to you"; `docs/runbooks/release-qa.md` §A "Gates" item 1; the checklist lines named above in
`docs/raseed-checklists/`. Binding rules: `docs/AGENT-HANDOVER.md` §4 and §5; `docs/OPERATIONS.md` §8.
Research (git-ignored scratch, read the one your task names): `.superpowers/sdd/m25-research/audit-browser.md`,
`audit-ci.md`, `audit-zod-carries.md`.

**Branch:** `m25-ci-and-quality`, cut from `master` at the 2026-12-19 release-records merge. `master` is protected:
land by pull request; `gate` and `gitleaks` must pass. Decision record: **D-196** (new). **CI push budget: 10 runs;
stop and ask the owner before the 10th.** CI cancels the previous run on each push, so push in batches:
after Tasks 1-4, after 5, 7 and 6, after 8-10, after 11, after 12 (expected red: baselines are written), then the
baselines together with Task 13. **Task 6 (dedupe) runs after Task 7 (knip),** so knip's own tree is deduped too.
Pushes that change `.github/workflows/ci.yml` (Tasks 9, 10, 12) need the gh `workflow` scope: if such a push is
refused, the owner runs `! gh auth refresh -h github.com -s workflow`; a refused push is not a CI run.
The API e2e job ran 17.5 of its 20 minutes on the last M24 run, so no task adds a new e2e spec file that boots its own
app: new cases join an existing spec.

## Global Constraints

- **Tests that CI runs are never run locally** (owner rule, `docs/AGENT-HANDOVER.md` §5). Locally: `pnpm lint`,
  `pnpm typecheck`, one focused unit file that needs no database (`cd apps/web && pnpm exec vitest run <file>`;
  `pnpm --filter @raseed/api exec jest <file>`), and `node --test <file>`. The API e2e suite, the browser suite, image
  builds and gitleaks are read from CI. An implementer writes an e2e or browser test, runs lint and typecheck, and
  reports "not run; CI" for it.
- **Never** `prisma migrate dev`; never reset or drop a database to get past a prompt (report NEEDS_CONTEXT); never
  point a command at a non-local database URL; never run `pnpm dev` or any watcher.
- A migration's first line is `-- Rollback: <how>`; `pnpm lint` checks it (`scripts/check-migration-headers.mjs`).
- A new dependency is reviewed before it is added (§4): maintained, install scripts, licence, "would a few lines do".
  Pin it exactly. An install script runs only if the package is in root `package.json` `pnpm.onlyBuiltDependencies`.
- A new CI job needs three edits or the gate fails: the job in `.github/workflows/ci.yml`, the `gate` job's `needs`,
  and `CODE_JOBS` in `scripts/ci/gate.mjs`. `scripts/ci/ci-scripts.test.mjs` pins that the three agree.
- GitHub Actions are pinned by major tag, as the workflow does today.
- Held versions do not move: Prisma 6.1.0, `@playwright/test` and `playwright-core` 1.66.0, every `pnpm.overrides`
  entry.
- Every commit passes `pnpm lint && pnpm typecheck`. A test and its fixture land in the same commit. Commit with
  `git add <your files> && git commit`, then compare `git show --stat HEAD` with your file list.
- Docs are plain: no em dashes in new text, cite symbols and paths, never commit SHAs.
- Never edit `docs/source/` or `out/pilot-original/`.
- Scratch files go under `.superpowers/sdd/` (git-ignored) at an absolute path, never in the working tree.

## Rulings made while planning (recorded in D-196 by Task 13)

1. **Lighthouse stays manual; layout shift is measured in the browser suite.** D-175 kept Lighthouse out of CI because
   timings on shared runners are noise, and that reason still holds: LCP today is 3.6 to 3.8 s against a 3 s target, so
   a gate would be red from day one and a report nobody reads is not a check. Layout shift does not depend on runner
   speed in the same way, so Task 11 measures it with a `PerformanceObserver` in a Playwright spec and asserts under
   0.1. *Cost if wrong:* D-190 named "a Lighthouse job"; this ruling does not close that item. D-196 records it as
   waiting for the owner's word, and LCP stays unmeasured in CI. If the owner wants the job, it is a job plus
   `scripts/perf/lighthouse.mjs`.
2. **The phone project runs its own specs,** `e2e/mobile-*.spec.ts`, not the desktop specs at a small size. Contexts a
   spec opens with `browser.newContext` ignore a project's device, and desktop specs look for table headers that are
   not shown below `sm`. *Cost:* phone coverage is what Task 11 writes, not the whole suite.
3. **Baselines come from CI.** A screenshot made on Windows does not match Linux. A missing baseline makes Playwright
   write the actual image and fail; the `browser` job uploads `e2e/**/*-snapshots/`; the controller downloads the
   artifact and commits it. Changing a screen on purpose is the same loop: delete its PNG, push, download, commit.
   *Cost:* two pushes per intended visual change.
4. **SBOMs are made in the `images` job on every pull request,** as artifacts kept 90 days, not by a tag-triggered
   workflow that would first run on release day. *Cost:* the release operator downloads the artifact from the released
   commit's run (a `release-qa.md` step). While the repository is public, any signed-in GitHub user can download
   them; the source and Dockerfiles they describe are public too (an "Owed to you" line).
5. **The `docNo` indexes are dropped, not replaced.** Under RLS they cannot serve the match, production holds 168
   document numbers, and the query is bounded by `companyId`. *Cost:* at a very large tenant the search reads that
   tenant's rows with a document number; reopen with a stored folded column then.
6. **`pnpm dedupe` runs once and joins the quarterly dependency review;** it is not a CI gate (about 8 minutes,
   network-bound). *Cost:* duplicates can return between reviews.
7. **A screenshot that is still unstable after two CI attempts is removed from the set** and listed in the close-out.
8. **If zod 4 takes initial JS over 200 KB gzip (D-098), the implementer stops and reports;** the budget is not raised
   inside the task.

## Review Focus

1. **An id that is not an RFC 4122 UUID** (a hand-written seed id such as `00000000-0000-0000-0000-000000000001`).
   zod 4's `.uuid()` checks version and variant bits; zod 3's did not. A request naming such a row must still be
   accepted. Task 5 greps for such ids and pins the answer with a test.
2. **An email zod 3 accepted and zod 4 refuses** (or the reverse). A user who signed up last month must still sign in.
   Task 5 pins `emailField` with a table of addresses.
3. **A queued offline command from an older phone.** The sync schemas must accept exactly what they accepted, and a
   rejection must carry the same `code` values the web reads (`custom`, `too_small`, `too_big`, `invalid_type`).
   Task 5 pins the rejection shape.
4. **A missing or empty environment variable at boot.** `env.ts` mixes `z.preprocess`, `.optional()`, `z.coerce` and
   `.default()`, whose handling of an absent key changed in zod 4. Task 5 pins: absent, empty string, and a set value,
   for one key of each shape.
5. **A document-number search by a user of another company.** Dropping the indexes must not change results or
   isolation. Task 2's test searches as a second tenant.

---

### Task 1: Rewrite the upgrade fixture for the 2026-12-19 release

**Files:**
- Modify: `apps/api/test/fixtures/upgrade/release-fixture.sql` (rows and header) and
  `apps/api/test/fixtures/upgrade/release-fixture-check.sql` (its assertions)
- Modify: `scripts/ci/upgrade-from-release.sh` (the step-4 table list)
- Modify: `docs/runbooks/release-qa.md` (§A "Gates" item 1 note)

**Read first:** `audit-zod-carries.md` Part B item 1; the fixture's own header; `git show origin/release:apps/api/prisma/schema.prisma`
(read-only).

**Interfaces:**
- Produces: a fixture that loads into a database built by `origin/release`'s migrations and holds at least one row in
  every table the release schema has and the fixture can fill without the application (the audit lists the tables
  still empty: `ledger_checkpoints`, `transfers`, `transfer_lines`, `edit_requests`, `project_list_entries`,
  `field_definitions`, `asset_assignments`, `payment_events` and four more; find the four by comparing the schema's
  `@@map` names with the fixture's `INSERT` targets).

- [ ] **Step 1:** List the release schema's tables and the fixture's insert targets; write the difference into the
  report.
- [ ] **Step 2:** Add rows for the missing tables, in foreign-key order. `ledger_checkpoints` rows belong to an existing
  `(projectId, itemId)` ledger of the fixture; set that ledger's `item_balances."checkpointStamp"` equal to its
  `"updatedAt"` so the checkpoint is trusted. `release-fixture-check.sql` has a `DO` block that RAISEs unless
  `"checkpointStamp" IS NULL` and `ledger_checkpoints` is empty: rewrite it to assert the written stamp still equals
  `"updatedAt"` and the fixture's checkpoint rows survive with their values (the count, and one row's `qty` and
  `avgCost`). Fix the header text that says the column is absent, and state the release tag the fixture was written
  against (`release-2026-12-19`).
- [ ] **Step 3:** Add every table the fixture now fills to the script's step-4 list (the row-count comparison).
- [ ] **Step 4:** Update the release-qa note: the fixture matches `release-2026-12-19`.
- [ ] **Step 5:** `pnpm lint && pnpm typecheck`; `node --test scripts/ci/ci-scripts.test.mjs`. The `upgrade` job is read
  from CI (this task's files set `migrations=true`).
- [ ] **Step 6:** Commit: `test(upgrade): rewrite the fixture against release-2026-12-19`.

### Task 2: Pin the document-number search as the app role, drop its two indexes

**Files:**
- Create: `apps/api/prisma/migrations/20261221100000_m25_drop_docno_search_indexes/migration.sql`
- Modify: `apps/api/prisma/schema.prisma` (two doc comments name the indexes; nothing is declared, so no drift
  change and no `drift-allow.txt` change)
- Modify: `apps/api/src/search/search.service.ts` (the two queries become exported builders; two comments)
- Modify: `apps/api/test/schema-indexes.e2e-spec.ts` (a new describe)

**Read first:** `audit-zod-carries.md` Part B item 2; the describe titled "... (M24 Task 8)" in
`schema-indexes.e2e-spec.ts`, **all of it, including its comment on why a near-empty table fails** (seed several
thousand rows as admin, `ANALYZE`, `SET LOCAL enable_seqscan = off`, `SET LOCAL ROLE raseed_app`, set the tenant
setting, `PREPARE`, `EXPLAIN EXECUTE`, roll back); `apps/api/src/search/search.service.ts` (`transfers()`,
`movements()`); `apps/api/prisma/migrations/20261219100000_m23b_docno_search/migration.sql`.

**Interfaces:**
- Produces: in `search.service.ts`, the two tagged `$queryRaw` calls move to two exported functions returning
  `Prisma.Sql` (`Prisma.sql` is allowed by `apps/api/eslint.config.mjs`); the private methods call them. The test
  uses a builder's `.text` (the `$n` placeholders) in `PREPARE ... AS` and its `.values` in `EXECUTE`, so it explains
  the text production runs, not a copy.

- [ ] **Step 1: Write the plan test** in `schema-indexes.e2e-spec.ts`, describe
  `document-number search under RLS (M25 Task 2)`, following the M24 Task 8 recipe in full, with only a minority of
  the seeded rows carrying a `docNo` (production: 168 of 1,983). For `movements` and for `transfers`, and for each of
  `plan_cache_mode` `force_custom_plan` and `force_generic_plan`:
  - **With the M23-b indexes present** (inside the rolled-back transaction, before `SET LOCAL ROLE`, run the two
    `CREATE INDEX` statements exactly as the M23-b migration has them; DDL is transactional, so this works after the
    drop too): as `raseed_app` with the tenant set, no node's `Index Cond` mentions `docNo` or `lower(`; the LIKE
    appears only in a `Filter`. This is the case that proves why they go: the planner may still pick a partial index
    as a small `companyId` index, but it can never use it for the match.
  - **Without them** (the state after this task's migration): the plan has no `Seq Scan` on the table.
  If the first case fails in CI, D-195's premise is wrong: the controller stops and reverts the migration.
- [ ] **Step 2:** The isolation case exists already (`search.e2e-spec.ts`, "finds nothing of another company's");
  confirm it covers a `docNo` match for both tables and add the missing one if it does not.
- [ ] **Step 3: The migration.**

```sql
-- Rollback: recreate both with the CREATE INDEX statements of 20261219100000_m23b_docno_search (fix forward).
DROP INDEX IF EXISTS "movements_companyId_docNo_search_idx";
DROP INDEX IF EXISTS "transfers_companyId_docNo_search_idx";
```

  The previous release's API runs unchanged without them (no code names an index).
- [ ] **Step 4:** Apply to the local dev and test databases with `pnpm --filter @raseed/api db:deploy` and
  `db:deploy:test`; run the drift check (§4) and confirm it reports only D-144's eight `plans` columns.
- [ ] **Step 5:** Update the two comments in `search.service.ts` that say the indexes serve the predicate, and the two
  doc comments in `schema.prisma` that name the indexes; keep the predicate (it is still correct).
- [ ] **Step 6:** `pnpm lint && pnpm typecheck`. e2e: not run; CI.
- [ ] **Step 7:** Commit: `perf(search): pin the docNo search plan under RLS and drop its unused indexes`.

### Task 3: `valuation:recompute` lists a ledger whose stored movement cost is stale

**Files:**
- Modify: `apps/api/scripts/valuation-recompute.ts`
- Modify: `apps/api/src/` the ledger-reconcile job file that holds `compareLedger` (export a helper)
- Test: `apps/api/scripts/valuation-recompute.test.ts` (a mocked unit test: no database, so it runs locally)
- Modify: `docs/runbooks/monitoring.md` (one sentence in its reconcile section)

**Read first:** `audit-zod-carries.md` Part B item 3; `compareLedger` in the ledger-reconcile job (its decimal
equality is the one to call, not copy).

**Interfaces:**
- Produces: `Drift` gains optional `staleMovements?: number`, set only when above zero, exactly as
  `staleCheckpoints` is (the existing `toEqual` on `drifted` must keep passing). It counts rows whose stored
  `unitCost` or `totalValue` differs from the replay. A ledger with stale movements is listed even when its balance
  and checkpoints agree. `--execute` is unchanged: `recompute(projectId, itemId, 'FULL')` already rewrites differing
  costs (covered by the valuation e2e specs).
- Produces: from the reconcile job file, one exported pure helper holding the movement loop of `compareLedger`
  (stored rows against replayed `ValuedMovement`s, returning the differing rows); `compareLedger` calls it. Do not
  export or copy the file-private `same`.

- [ ] **Step 1: Failing unit test,** in the file's `world()` style: `project` returns `rows` where one row's stored
  `unitCost` differs from `movements` (the replay's rows) while figures and checkpoints agree. Assert the dry run
  lists the ledger with `staleMovements: 1` and prints a detail line for it, and that `--execute` calls
  `recompute(project, item, 'FULL')`. A second case: two stale rows in one ledger give `staleMovements: 2`. Add
  `movements: []` to every existing `project` mock (reading it would throw otherwise). See it fail first
  (`pnpm --filter @raseed/api exec jest scripts/valuation-recompute.test.ts`).
- [ ] **Step 2:** Implement with the exported helper. No extra query: `project()` already returns both sides.
- [ ] **Step 3:** One sentence in `monitoring.md`'s reconcile section: a `movement.*` finding on a row before the last
  checkpoint is listed and repaired by `valuation:recompute`. Add a dated note under the matching Deferred item of
  `docs/M24-CLOSEOUT.md`.
- [ ] **Step 4:** `pnpm lint && pnpm typecheck`. Commit: `fix(valuation): recompute lists and repairs a stale stored movement cost`.

### Task 4: CI knows every GET route has an EXPLAIN entry

**Files:**
- Create: `apps/api/test/fixtures/explain-routes.ts` (exports `EXPLAIN_ROUTES: readonly string[]` and `EXPLAIN_EXEMPT`)
- Modify: `apps/api/test/validation-coverage.e2e-spec.ts` (one new `it`; it already boots
  `createTestApp([DiscoveryModule, PlantedModule])` and calls `discoverRoutes`, so no second app boot)
- Modify: `apps/api/test/perf/load.e2e-spec.ts` (imports both from the fixture; asserts its `sources()` routes equal
  `EXPLAIN_ROUTES`)

**Read first:** `audit-zod-carries.md` Part B item 4; `apps/api/test/validation-coverage.e2e-spec.ts` (the pattern:
`createTestApp([DiscoveryModule])` and `discoverRoutes`).

- [ ] **Step 1:** Move `EXPLAIN_EXEMPT` (a `Record` of route to reason) out of the perf spec into the fixture, and add
  `EXPLAIN_ROUTES`: each distinct `.route` of the perf spec's `sources()` array, once (routes repeat there), in the
  `METHOD path` form `discoverRoutes` yields.
- [ ] **Step 2: The CI case,** a new `it` in `validation-coverage.e2e-spec.ts` (leave out the `PLANTED` routes): every
  discovered `GET` route is in `EXPLAIN_ROUTES` or `EXPLAIN_EXEMPT`; no entry of either names a route that no longer
  exists; no route is in both. Failure text names the route and says "add a source to test/perf/load.e2e-spec.ts or
  an exemption with its reason".
- [ ] **Step 3:** In the perf spec, replace its own coverage `it` with one assertion:
  `[...new Set(sources().map((s) => s.route))].sort()` equals `[...EXPLAIN_ROUTES].sort()`, so the list cannot claim a
  route the perf spec does not explain.
- [ ] **Step 4:** `pnpm lint && pnpm typecheck`. e2e: not run; CI. The perf spec is opt-in and is not run here; say so
  in the report.
- [ ] **Step 5:** Commit: `test(perf): a CI check that every GET route has an EXPLAIN source or an exemption`.

### Task 5: zod 4

**Files:**
- Modify: `packages/shared/package.json`, `apps/api/package.json`, `pnpm-lock.yaml`, root `package.json`
  (`pnpm.auditConfig.ignoreGhsas` loses `GHSA-mrhx-c7xc-m3w5`; drop the empty `auditConfig`)
- Modify: `packages/shared/src/**` (nine single-argument `z.record(...)`: six under `schemas/`, one in
  `errors.ts`, two in `imports/issues.ts`; `required_error` in `schemas/auth.ts`; the `z.intersection` in
  `schemas/sync.ts` if its behaviour moves)
- Modify: `apps/api/src/common/pipes/` (the `ZodType<T, ZodTypeDef, unknown>` signature), `apps/api/src/sync/sync.service.ts`
  (the same type; `rejectionOf`), `apps/api/src/config/env.ts`, the import pipelines (three
  `createItemSchema.innerType().shape.code`; path types in `row-schema.ts` and `items.pipeline.ts`; the `ZodError`
  rebuild in `items.pipeline.ts`), `apps/api/src/corrections/corrections.service.ts` (the `ZodError` rebuild)
- Modify: `apps/api/test/tenancy-generated.e2e-spec.ts`, `apps/api/test/catalog-schema.e2e-spec.ts` (they walk
  `_def.typeName` and `ZodEffects`)
- Modify: `apps/web/src/api/client.test.ts` (its mock's `invalid_string`)
- Test: `packages/shared/src/schemas/zod4-contract.test.ts` (new), `apps/api/src/config/env.test.ts` (new cases)
- Modify: `docs/raseed-checklists/10-application-security.md` (the advisory line), `docs/DECISIONS.md` D-092's table
  (an update note, not a rewrite), `docs/operations-calendar.md` (the advisory row)

**Read first:** `audit-zod-carries.md` Part A (counts, the wire contract, the five riskiest spots); zod's own v4
migration guide in `node_modules/zod` after the install, or its changelog. **Do not work from memory of zod 4:**
check each changed API against the installed package's types.

**Interfaces:**
- The wire contract that must not change: an error body carries each issue's dot-joined `path` and `code`, never
  `message` (`apiErrorSchema`; the filter; `sync.service.ts` `rejectionOf`). The web reads `custom`, `too_small`,
  `too_big`, `invalid_type`. Web forms use `issue.message` only as an i18n key set by our own schemas
  (`apps/web/src/auth/formErrors.ts` `forIssues`).
- Persisted import detail (`detail.message`, `zodCode`) keeps its field names; a code zod renamed
  (`invalid_string` to `invalid_format`) is stored as zod 4 names it. Say so in the report; Task 13 records it.

- [ ] **Step 1: Pin today's behaviour first, on zod 3,** in `zod4-contract.test.ts` (vitest, no database), and see it
  pass before the bump:
  - `emailField`: a table of at least twelve addresses with the accept or refuse zod 3 gives each (plain, plus tag,
    subdomain, uppercase, leading and trailing space, a quoted local part, an IP-literal domain, a single-label
    domain, a trailing dot, consecutive dots, a non-ASCII local part, 255 characters).
  - A `.uuid()` field with: a v4 id, an upper-case v4 id, and every distinct non-v4 id found by grepping the seeds,
    fixtures and migrations for hand-written ids (`grep -rE "'0{8}-|'[0-9a-f]{8}-[0-9a-f]{4}-0" apps/api/prisma apps/api/scripts apps/api/src`).
  - One sync command per command schema, valid, and the issue list (`path` and `code` only) for: a missing required
    key, a wrong type, an unknown key, a too-long string, a failed `superRefine`.
  - Each schema that uses `.default()` under `.optional()` or inside an object: parse `{}` and snapshot the output.
  - **Messages that are error codes.** The web uses `issue.message` as a translation key. For each schema whose
    custom message is an `ERROR_CODES` value (grep `message:` and `required_error` in `packages/shared/src`), pin the
    `message` of the issue that triggers it, starting with a missing email giving `EMAIL_REQUIRED`.
  - The file imports the schemas **from the package index** (`../index` or as the sibling tests do), so loading it
    loads every schema.
  Also in this zod 3 commit, in `apps/api/test/tenancy-generated.e2e-spec.ts`: pin `bodyIdPaths` exactly for three
  schemas read from source (`createTransferSchema` giving its `fromProjectId`, `toProjectId` and `lines[].itemId`; one
  refined schema; one union). That walker falls through silently when it cannot descend, so after the bump these
  three pins are what shows it still descends (not run; CI).
- [ ] **Step 2: Pin `env.ts`** in its unit test: for one key of each shape (`z.preprocess(...optional())`,
  `z.coerce.number().default()`, `z.coerce.boolean()` or its local equivalent, a plain required string), the result
  of absent, `''` and a set value; and the `superRefine` failure text for one bad combination. See them pass on zod 3.
- [ ] **Step 3: Bump.** `pnpm view zod version` and `pnpm view zod dist-tags`; take the newest 4.x at or above 4.6.6;
  pin it exactly in both packages; `pnpm install`. Dependency note for the commit: maintained, no install script
  (check `pnpm view zod scripts`), MIT.
- [ ] **Step 4: Fix until `pnpm typecheck` passes,** then until the pinned tests of Steps 1 and 2 pass **unchanged**.
  Where zod 4 differs:
  - an id that zod 3's `.uuid()` accepted and zod 4's refuses: if Step 1 found any such id in the seeds or
    migrations, define `idField` once in `packages/shared` as `z.guid()` and use it for those fields; otherwise keep
    `.uuid()` and record that none exists;
  - an email whose answer changed: keep zod 3's answer by giving `emailField` an explicit pattern only if the table
    shows a real difference on an address a person would have; record each difference in the report;
  - `invalid_string` became `invalid_format`: update the web mock; grep `apps/web/src` for any other read of it;
  - rewrite the two schema-walking e2e specs against zod 4's introspection (`schema.def.type` and the public
    accessors). `catalog-schema`'s `maxLength` and `shapeOf` already throw when they cannot descend;
    `tenancy-generated`'s three `bodyIdPaths` pins from Step 1 must pass unchanged;
  - **module load:** zod 4 can throw when a schema module loads (`.pick`, `.omit` or `.extend` on an object that
    carries refinements), which typecheck does not see. `pnpm --filter @raseed/shared build && node -e "require('./packages/shared/dist/index.js')"`
    must exit 0, and so must `pnpm --filter @raseed/api build`.
- [ ] **Step 5: The bundle.** `NODE_ENV=production pnpm --filter @raseed/web build` and
  `pnpm --filter @raseed/web test:scripts` (the budget check; a build and a node test, not the CI suites). Record
  initial JS before and after. Over 200 KB gzip: stop and report (ruling 8).
- [ ] **Step 6:** Remove the GHSA from `ignoreGhsas`; `pnpm audit --prod --audit-level high` exits 0. Tick checklist
  10's advisory line with a dated note; add update notes to D-092's table and the calendar row; fix the two other
  places that name the ignore list (grep `ignoreGhsas\|until zod 4` in `docs/AGENT-HANDOVER.md` and the comment
  above `pnpm audit` in `.github/workflows/ci.yml`; the workflow comment edit needs the `workflow` scope at push
  time, so leave that one comment to Task 9 and say so in the report).
- [ ] **Step 7:** `pnpm lint && pnpm typecheck`; the two new unit files and `apps/web/src/api/client.test.ts` and
  `apps/web/src/auth/formErrors.test.tsx` (focused, no database). The API unit suite, API e2e and browser suite: CI.
- [ ] **Step 8:** Commit in two commits, each green: `test(shared): pin validation behaviour before the zod 4 move`
  (Steps 1-2, on zod 3), then `build(deps): zod 4 (clears GHSA-mrhx-c7xc-m3w5)`.

### Task 6: One `pnpm dedupe` (runs after Task 7)

**Files:**
- Modify: `pnpm-lock.yaml`
- Modify: `docs/operations-calendar.md` (the quarterly dependency review row gains `pnpm dedupe --check`) and the
  runbook that row names; `docs/raseed-checklists/03-frontend-performance.md` (the duplicates line)

- [ ] **Step 1:** `pnpm dedupe` (about 8 minutes). `git diff --stat` must show `pnpm-lock.yaml` only.
- [ ] **Step 2:** Confirm the held versions did not move: `pnpm why prisma @prisma/client playwright-core @playwright/test zod express`
  shows one version each, the pinned one. `pnpm dedupe --check` exits 0.
- [ ] **Step 3:** `pnpm install --frozen-lockfile && pnpm lint && pnpm typecheck`;
  `NODE_ENV=production pnpm --filter @raseed/web build && pnpm --filter @raseed/web test:scripts` (the bundle moved
  packages: rollup, browserslist, babel).
- [ ] **Step 4:** Calendar row and runbook step; tick the checklist line with a dated note. If
  `scripts/ops/ops-calendar.test.mjs` pins the calendar's text, run `pnpm ops:test`.
- [ ] **Step 5:** Commit: `build(deps): pnpm dedupe`.

### Task 7: knip in the root lint

**Files:**
- Modify: root `package.json` (devDependency `knip`, pinned; script `"lint:unused": "knip"`; `lint` gains
  `&& pnpm lint:unused`)
- Create: `knip.json`
- Modify or delete: whatever knip proves unused
- Modify: `docs/raseed-checklists/19-code-quality-and-architecture.md` (the knip line)

**Read first:** `audit-ci.md` (the knip section: entry points and likely false flags).

- [ ] **Step 1: Review the dependency** and write the answers in the commit body: `pnpm view knip version time.modified license`,
  weekly use, and install scripts of knip and of what it pulls in (`pnpm view oxc-resolver scripts`; after the
  install, read pnpm's "ignored build scripts" line). If it needs an install script to work, add nothing to
  `onlyBuiltDependencies`: stop and report.
- [ ] **Step 2: `knip.json`,** one `workspaces` entry per package and one for the root:
  - `apps/api`: entries `src/main.ts`, `scripts/*.ts`, `scripts/pilot/*.ts`, `prisma/seed.ts`, the jest configs,
    `test/**/*.ts`, `src/**/*.{test,spec}.ts`;
  - `apps/web`: `index.html`, `src/main.tsx`, the service worker entry, `vite.config.ts`, `scripts/*.mjs`,
    `src/**/*.test.{ts,tsx}`;
  - `packages/shared`: `src/index.ts`, `src/**/*.test.ts`;
  - root: `scripts/**/*.mjs`, `e2e/**/*.ts`, the three `playwright*.config.ts`, the eslint configs.
  Take each path from the package's own `package.json` scripts and configs, not from this list where they differ.
- [ ] **Step 3: Run `pnpm lint:unused` and clear it.** For each finding, in this order of preference: delete the
  unused file, export or dependency; else add the missing entry point; else ignore it in `knip.json`. JSON has no
  comments, so put each ignore's reason in a `"//"`-keyed sibling, the way root `package.json` does (`"//ignoreDependencies": "sharp: used by apps/web/scripts/make-icons.mjs, run by hand"`).
  Never delete: a NestJS provider or module reached only through DI, a locale key, anything under
  `apps/api/prisma/migrations`, an export of `packages/shared` that either app imports, a file a workflow or
  Dockerfile names (`grep -r <name> .github docker apps/*/Dockerfile` before deleting any script).
- [ ] **Step 4:** `pnpm lint && pnpm typecheck`; `NODE_ENV=production pnpm build` (a deleted file a build needs shows
  here). Then run `pnpm lint:unused` once more **with `packages/shared/dist` moved away and a `.env` copied from
  `.env.example`**, which is the state of CI's `check` job when it runs `pnpm lint` (shared is not built there, and
  knip loads `playwright.config.ts`); it must give the same result. Restore `dist` afterwards. Report the count deleted, the count ignored, and each ignore's reason.
- [ ] **Step 5:** Tick the checklist line with the counts. Commit in two commits: `chore: remove what knip found unused`,
  then `build(lint): knip in the root lint`. The second must be the one that adds the script, so both are green.

### Task 8: Release notes from commits

**Files:**
- Create: `scripts/ops/release-notes.mjs`, `scripts/ops/release-notes.test.mjs` (`pnpm ops:test` globs it)
- Modify: root `package.json` (script `"release:notes": "node scripts/ops/release-notes.mjs"`)
- Modify: `docs/runbooks/release-qa.md`, `docs/OPERATIONS.md` "Releasing";
  `docs/raseed-checklists/20-devops-ci-cd-and-environments.md` (the release-notes line)

**Read first:** `audit-ci.md` (commit convention, tags, the release procedure); a sibling script and its test in
`scripts/ops/` for the house shape (pure functions exported, `main` guarded by `pathToFileURL`).

**Interfaces:**
- `parseSubject(subject: string): { type: string, scope: string | null, breaking: boolean, text: string } | null`
  (null when the subject is not `type(scope)!: text`).
- `render(commits: { hash: string, subject: string }[], title: string): string`, Markdown: a `## <title>` line, then
  one section per group in this order and with these headings, omitting empty ones: **Breaking** (any `!`),
  **Features** (`feat`), **Fixes** (`fix`), **Performance** (`perf`), **Other changes** (`refactor`, `build`, `ci`,
  `chore`), **Unlabelled** (subjects that do not parse). `docs` and `test` commits are left out. Each line is
  `- <scope>: <text>` or `- <text>`; no hashes (the history was rewritten once; D-163).
- CLI: `pnpm release:notes <fromRef> [toRef=origin/master]` runs
  `git log --no-merges --format=%H%x09%s <from>..<to>` and prints `render(...)` to stdout, titled
  `<from> to <to>`. A ref git does not know exits 1 with the ref named.

- [ ] **Step 1: Failing tests** (`node --test`): `parseSubject` on `feat(search): x`, `fix: y`, `feat(api)!: z`,
  `Merge M22: forms`, `docs(release): r`; `render` on a list holding one of each type gives the sections in order,
  drops docs and test, puts the breaking commit under Breaking only, and puts an unparsed subject under Unlabelled;
  an empty list renders the title and the line `No user-facing commits.`
- [ ] **Step 2:** Implement. No dependency.
- [ ] **Step 3:** Run it once for real: `pnpm release:notes release-2026-12-18 release-2026-12-19`; paste the first
  twenty lines into the report.
- [ ] **Step 4:** Docs: a release-qa step before the push ("generate the notes, read them, keep them with the release
  record") and one line in OPERATIONS "Releasing". Tick the checklist line; its note says this reverses D-175's
  "not built" on D-190's word.
- [ ] **Step 5:** `pnpm ops:test && pnpm lint && pnpm typecheck`. Commit: `feat(ops): release notes from commits`.

### Task 9: An SBOM for each production image

**Files:**
- Modify: `.github/workflows/ci.yml` (job `images`)
- Modify: `docs/runbooks/release-qa.md`, `docs/raseed-checklists/10-application-security.md` (the SBOM line),
  `docs/THREAT-MODEL.md` only if it lists CI's third-party actions

**Read first:** `audit-ci.md` (the SBOM section). Check the action's current major and inputs on its own README
(`gh api repos/anchore/sbom-action/releases/latest -q .tag_name`; `gh api repos/anchore/sbom-action/contents/action.yml -q .content | base64 -d`):
do not write its inputs from memory.

- [ ] **Step 1:** After the three `docker build` steps and before "Image sizes", add one step per image
  (`raseed-api:ci`, `raseed-web:ci`, `raseed-ops:ci`) using `anchore/sbom-action` at its current major tag: scan the
  local image, format `spdx-json`, artifact names `sbom-api.spdx.json`, `sbom-web.spdx.json`, `sbom-ops.spdx.json`,
  retention 90 days, the action's `output-file` input set explicitly per image (a path under `$RUNNER_TEMP` or the
  workspace), and its release-upload behaviour off (the job has no release and no write token).
- [ ] **Step 2:** Add a step that fails if any of the three files is missing or has no `packages` array with at least
  one element (`node -e` on the three `output-file` paths). In the same edit, fix the comment above `pnpm audit` in
  the `check` job: the ignore list is empty since Task 5.
- [ ] **Step 3:** `.github/dependabot.yml` already groups `github-actions`; confirm the new action falls in it.
- [ ] **Step 4:** release-qa: "download the three SBOM artifacts from the released commit's CI run into
  `out/releases/<tag>/`" (`gh run download <run> -n sbom-api.spdx.json …`). Tick the checklist line.
- [ ] **Step 5:** `pnpm lint`; `node --test scripts/ci/ci-scripts.test.mjs`. The job itself: CI.
- [ ] **Step 6:** Commit: `ci(images): an SPDX SBOM for each production image`.

### Task 10: The fresh-clone job

**Files:**
- Modify: `README.md` (two marker comments around the setup block)
- Create: `scripts/ci/readme-setup.mjs`; cases in `scripts/ci/ci-scripts.test.mjs`
- Modify: `.github/workflows/ci.yml` (job `fresh-clone`; `gate` `needs`), `scripts/ci/gate.mjs` (`CODE_JOBS`),
  `scripts/ci/changes.mjs` (`README.md` is code)
- Modify: `docs/raseed-checklists/19-code-quality-and-architecture.md` (the fresh-clone line), `docs/OPERATIONS.md` §8

**Read first:** `audit-ci.md` (the fresh-clone section: the README block, port 5433, `docker/init-db.sql`).

**Interfaces:**
- `extractSetup(readme: string): string[]`, exported from `readme-setup.mjs`: the command lines of the one fenced
  `bash` block between `<!-- setup:start -->` and `<!-- setup:end -->`, without blank lines and `#` comment lines.
  Throws if the markers are missing, appear twice, or hold no block. CLI: `node scripts/ci/readme-setup.mjs README.md`
  prints the commands one a line.

- [ ] **Step 1: Failing tests** in `ci-scripts.test.mjs`: `extractSetup` on a sample; the three throws; the real
  `README.md` yields at least `pnpm install` and a `db:deploy` line and **no line containing `pnpm dev` or
  `--watch`**; `isDocsOnly('README.md')` is false; `CODE_JOBS` contains `fresh-clone` (the existing agreement test
  then covers the workflow). Two existing cases assert `README.md` is docs-only (the `classify('docs/OPERATIONS.md\nREADME.md\n...')`
  samples): drop `README.md` from those samples and add `classify('README.md\n').code === true`.
- [ ] **Step 2:** The README's one setup block ends with `pnpm dev`, a watcher. Split it: the markers wrap a block
  that ends at `db:seed`; `pnpm dev` moves to its own fenced block after `<!-- setup:end -->`, introduced by the line
  "Then start both apps:". No command text changes.
- [ ] **Step 3:** `changes.mjs`: `README.md` returns false from `isDocsOnly` (a `ROOT_CODE_DOCS = ['README.md']` list
  beside `TEST_READ_DOCS`, with the reason in a comment). Update its header comment and the `changes` comment at the
  top of `ci.yml`, which both define docs-only as any `*.md` outside the code trees.
- [ ] **Step 4: The job** `fresh-clone` ("fresh clone to a running app, by the README"), `needs: changes`,
  `if: needs.changes.outputs.code == 'true'`, `timeout-minutes: 20`, **no service container**:
  1. `actions/checkout`;
  2. `actions/setup-node` with `node-version-file: .nvmrc`, then pnpm installed by the README's own command
     (`npm i -g pnpm@9.12.0`; if that line is inside the marked block, the block does it and this step adds nothing).
     No corepack: the repo uses it nowhere;
  3. `node scripts/ci/readme-setup.mjs README.md > "$RUNNER_TEMP/setup.sh"`, print it, `bash -euo pipefail "$RUNNER_TEMP/setup.sh"`;
  4. `pnpm build`;
  5. start the API without a watcher and with the README's `.env` loaded, because `start` is plain
     `node dist/main.js` and reads no file: `set -a; . ./.env; set +a; node apps/api/dist/main.js > "$RUNNER_TEMP/api.log" 2>&1 &`,
     keep the PID, wait up to 60 s for `curl -fsS http://localhost:3000/health/ready` (the API has no `/api` prefix;
     that exists only behind the web proxy), print the body, stop it by PID, and print the log if the wait fails. If
     `.env` holds a value the shell cannot source as written, use `node --env-file=.env apps/api/dist/main.js`;
  6. `docker compose down -v` with `if: always()` (a throwaway runner's own compose project; nothing else lives there).
  If a README command inside the marked block cannot run on a runner as written (it needs a TTY), fix the README,
  not the job, and say so in the report.
- [ ] **Step 5:** Add `fresh-clone` to `gate` `needs` and to `CODE_JOBS`. OPERATIONS §8 lists the new job. Tick the
  checklist line.
- [ ] **Step 6:** `node --test scripts/ci/ci-scripts.test.mjs && pnpm lint && pnpm typecheck`. The job: CI.
- [ ] **Step 7:** Commit: `ci: a fresh-clone job that runs the README's setup block`.

### Task 11: A phone project, a storekeeper flow, and layout shift

**Files:**
- Modify: `playwright.config.ts` (projects)
- Create: `e2e/mobile-storekeeper.spec.ts`, `e2e/mobile-cls.spec.ts`
- Modify: `e2e/helpers/seed-screens.ts` (export `adminClient`)
- Modify: `docs/raseed-checklists/18-testing-and-qa.md` (the mobile line), `03-frontend-performance.md` (CLS)

**Read first:** `audit-browser.md`; `e2e/m1-flow.spec.ts` (its seeding and its 360 px steps) and `e2e/helpers/`
(`seedScreens` and the sign-in helpers: use them, do not write new seeding); `e2e/fixtures.ts` (import `test` from
it so the CSP check applies); the components a step touches, for every selector (sdd-extras: name the control and
the assertion target in the source).

**Interfaces:**
- `playwright.config.ts` `projects`:
  - `chromium`: as today plus `testIgnore: /mobile-.*\.spec\.ts/`;
  - `mobile`: `use: { ...devices['Pixel 7'] }` (confirm the name in the installed `@playwright/test`'s `devices`;
    else the nearest Chromium phone it has), `testMatch: /(mobile-.*|visual)\.spec\.ts/` (Task 12 adds `visual`).
  A spec in the phone project must not open its own `browser.newContext` without passing the project's options.

- [ ] **Step 1: `mobile-storekeeper.spec.ts`,** one test, as the storekeeper `seedScreens` creates on its project A:
  sign in; the bottom navigation is visible and the desktop sidebar is not; open movement entry from the bottom
  navigation; on `item2` (which `seedScreens` leaves at 35 on project A: read the helper and confirm the figure)
  record a receipt of 10, then an issue of 4; open `item2`'s card and read the balance 41 from the card layout (below
  `sm` the ledger is cards: assert on a card's own labelled cell, not a column header); no horizontal scroll at any
  step (`document.documentElement.scrollWidth <= clientWidth`). Run it in English and in Arabic: one
  `test.describe` per locale with `test.use({ storageState: ... })` as `landing.spec.ts` does, **not**
  `browser.newContext({ storageState })` as `a11y.spec.ts` does, which drops the phone device. Seed once per describe
  (`beforeAll`), not per test.
- [ ] **Step 2: `mobile-cls.spec.ts`.** Helper `measureCls(page, url)`: before navigation,
  `page.addInitScript` registers a `PerformanceObserver` for `layout-shift` (buffered) summing `value` of entries
  without `hadRecentInput` into `window.__cls`; navigate; wait for `networkidle` inside a short timeout that is
  swallowed (the app polls; see `settled()` in `e2e/capture-screens.ts`) and then 1,500 ms (longer than
  `SHELL_SETTLE_CAP_MS`, 800); read `window.__cls`. `seedScreens`' founder is unverified and no helper verifies a
  user: for the verified case, export `adminClient` from `e2e/helpers/seed-screens.ts` and, after `seedScreens`, set
  the founder's verified column with one SQL `UPDATE` on the admin connection (name the column from `schema.prisma`),
  the way `seedScreens` itself writes `subscriptions`. Cases, each `expect(cls).toBeLessThan(0.1)` and each annotating
  the figure (`test.info().annotations.push({ type: 'cls', description: String(cls) })`) so the report shows it:
  `/login` signed out; `/` signed out (the landing); `/` signed in as a verified MANAGEMENT user (the dashboard, cold
  load: sign in, then `page.goto('/')` in a fresh page of the same context); `/` signed in as an **unverified**
  founder (the verify-email banner shows; this is the case that measured 0.164 in M12).
- [ ] **Step 3:** `pnpm lint && pnpm typecheck`. Browser suite: not run; CI. In the report, list every selector with
  the source file it was read from.
- [ ] **Step 4:** Commit: `test(e2e): a phone project with a storekeeper flow and a layout-shift check`.
- [ ] **Step 5 (controller, after CI):** read the four CLS figures from the Playwright report. Under 0.1: tick 03's
  CLS line with the figures. A case at or over 0.1 is a product finding: record it, mark that one case
  `test.fixme` with the figure and a pointer to the close-out's Deferred list, and leave the line open. Tick 18's
  mobile line when the storekeeper spec is green. Record the `browser` job's time in the ledger (it was about 8 of
  20 minutes before this task).

### Task 12: Screenshot comparison

**Files:**
- Create: `e2e/visual.spec.ts`; later `e2e/visual.spec.ts-snapshots/*.png` (from CI)
- Modify: `playwright.config.ts` (`expect.toHaveScreenshot`, `snapshotPathTemplate`), `.github/workflows/ci.yml`
  (job `browser`: upload), `.gitattributes` (PNG binary, if not already)
- Create: `docs/runbooks/visual-baselines.md` (there is no runbook index; the handover's §4 line in Task 13 points
  at it)
- Modify: `docs/raseed-checklists/18-testing-and-qa.md`, `06-internationalization-and-rtl.md` (the screenshot lines)

**Read first:** `audit-browser.md` (surprises 3 and 4: baselines on Linux, non-deterministic seed data);
`e2e/capture-screens.ts` for which screens matter and how each is reached (do not reuse it as the spec).

**Interfaces:**
- Config: `expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled', caret: 'hide' } }`;
  `snapshotPathTemplate: '{testDir}/{testFileName}-snapshots/{arg}-{projectName}{ext}'` (no platform in the name: one
  set, made on Linux). **`updateSnapshots` is not set:** Playwright 1.66's default (`'default'`) writes a missing
  baseline and fails the test, which ruling 3's loop relies on. Never set `'missing'` (it writes and passes) or
  `'all'` in the config.
- The set, each in `en` and `ar`, in both projects (`chromium` 1280 wide and `mobile`), named
  `<screen>-<locale>`: `landing`, `login`, `signup`, `dashboard`, `items`, `movement-entry`, `item-card`. 28 images.

- [ ] **Step 1: `visual.spec.ts`.** Signed-out screens: go, wait for fonts (`await page.evaluate(() => document.fonts.ready)`),
  `await expect(page).toHaveScreenshot('<name>.png', { fullPage: true })`. Signed-in screens: seed with `seedScreens` as it
  is, once per locale (`beforeAll`, serial mode). Its item codes, project names and company name come from
  `Date.now()`, and its movements are dated relative to real time, so do **not** install a fixed past clock (the
  seeded rows would be in the future); pass `mask: [...]` for every element whose text changes between runs: item
  codes, project names, the company name, dates and times, document numbers, and the day counts in the trial and
  verify-email banners. Name each masked locator and its source file in the report. Wait for the shell to settle (the
  page's `LoadingStatus` gone) before the shot. A screen whose shot would be mostly mask is left out of the set
  (ruling 7) and named in the report; do not extend the seed helper to rescue it.
- [ ] **Step 2:** `browser` job: after the suite, with `if: always()`, upload `e2e/**/*-snapshots/` as artifact
  `visual-snapshots` (retention 14 days, `if-no-files-found: ignore`). The existing report upload already carries
  the diff images of a failure.
- [ ] **Step 3: The runbook,** one page: what the check compares; how to accept an intended change (delete the PNG,
  push, the run fails and writes it, `gh run download <run> -n visual-snapshots -D e2e`, look at the image, commit);
  how to add a screen; ruling 7; never generate a baseline on Windows.
- [ ] **Step 4:** `pnpm lint && pnpm typecheck`. Commit (no PNGs): `test(e2e): screenshot comparison of key screens`.
- [ ] **Step 5 (controller):** push; the `browser` job fails on the missing baselines (28, less any screen left out); download the artifact into
  `e2e/`; open each PNG and check it shows the screen, in the right language and direction, with the masks over the
  moving text only; commit `test(e2e): visual baselines from CI`; push; the job must pass. A screen that fails this
  second run is unstable: one more attempt after a fix (a missing mask, a wait), then ruling 7.
- [ ] **Step 6 (controller):** tick 18's screenshot line; add to 06's two lines what the set covers (it is seven
  screens at two widths, not every screen: 06's "every screen" line stays open with that note, and the currency-label
  placement note is answered by `dashboard-en-mobile.png` and `dashboard-ar-mobile.png`).

### Task 13: Records

**Files:**
- Modify: `docs/DECISIONS.md` (**D-196** at the top), `docs/AGENT-HANDOVER.md` (§1 update block; §4 new rules; §5 the
  local command list gains `pnpm lint:unused`), `docs/runbooks/release-qa.md` ("M25 checks"),
  `docs/raseed-checklists/00-AUDIT-2026-12-18.md` or its successor if it tracks counts, `docs/M24-CLOSEOUT.md`
  (a dated note under each Deferred item this milestone paid)
- Create: `docs/M25-CLOSEOUT.md`

- [ ] **Step 1: D-196,** in the house form: context; the eight planning rulings above verbatim with their costs;
  every ledger ruling made during the build; what changed in CI; consequences. It amends nothing in D-175 (ruling 1
  keeps it) and records that D-190's "Lighthouse job" was answered by the layout-shift spec.
- [ ] **Step 2: Handover.** §1: an M25 block (what it built, the migration and that it is contract-only on indexes
  no code names, easy-to-break notes). §4: "A screen change needs a new visual baseline, made by CI
  (`docs/runbooks/visual-baselines.md`)"; "A phone spec is named `e2e/mobile-*.spec.ts`"; "A new GET route needs a
  line in `apps/api/test/fixtures/explain-routes.ts`"; "`pnpm lint` runs knip: an unused export fails it".
- [ ] **Step 3: release-qa "M25 checks":** the migration drops two indexes (plain `DROP INDEX`, a brief lock on two
  small tables; production `movements` is about 2,000 rows); after the deploy, one document-number search as a
  manager; the SBOM download; the release notes command; the upgrade fixture is rewritten again once `release` moves.
- [ ] **Step 4: The close-out,** in the shape of `docs/M24-CLOSEOUT.md`: what was built per task, the CI runs used
  against the budget, checklist lines ticked and those left open with why, every ruling verbatim, Deferred (every
  parked finding, since the ledger is deleted at merge), "Owed to you" (decisions to glance at, starting with
  ruling 1; owner actions), release notes generated by Task 8's own command.
- [ ] **Step 5:** `pnpm lint` (the docs checks) and `pnpm ops:test` if the calendar moved. Commit:
  `docs(m25): D-196, the close-out and the handover`.

## What later milestones need from this one

- **M26 (help and growth)** adds screens: each new key screen joins `visual.spec.ts`, and a storekeeper-facing one
  gets a step in a `mobile-*.spec.ts`.
- The next release rewrites the upgrade fixture again (Task 1 is the worked example) and is the first to carry SBOMs
  and generated notes.
