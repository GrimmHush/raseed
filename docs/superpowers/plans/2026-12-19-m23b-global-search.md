# M23-b: Global search — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Load sdd-extras alongside. Steps use checkbox
> (`- [ ]`) syntax for tracking.

**Goal:** Close checklist 01 "Global search (items, transfers, documents) for manager roles": a search box in the top
bar, for MANAGEMENT and STORES_MANAGER, that finds items, transfers and movements and opens the screen for the one
picked.

**Architecture:** One new read route, `GET /search?q=`, in its own Nest module, running three small queries on
`this.prisma.db` inside the request's tenant transaction (RLS). One expand-only migration adds two SQL-only indexes on
`lower("docNo")`. On the web, a top-bar button (company-wide roles only) opens a kit `Dialog` holding a combobox with a
grouped listbox. No new error code, no new dependency, no `CLIENT_LEVEL` bump.

**Tech Stack:** NestJS 10 + Prisma 6 + Postgres 16 with RLS; zod 3 in `@raseed/shared`; React 18.3 + Vite 6 +
TypeScript + Tailwind 3, react-router-dom 7 (data router), i18next (en/ar), lucide-react, vitest 2 + Testing Library,
Playwright (CI only).

**Spec:** `docs/DECISIONS.md` D-192 ruling 3; `docs/superpowers/plans/2026-12-19-m23-tables-and-lists.md` "Moved to
M23-b, and why"; checklist line in `docs/raseed-checklists/01-product-ux-and-app-design.md` ("Global search (items,
transfers, documents) for manager roles"). Binding rules: `HANDOVER.md` §4 (roles), §11 (offline), §12 (i18n/RTL);
`docs/AGENT-HANDOVER.md` §4.

**Branch:** `m23b-global-search`, cut from `master` at `bf087056`. `master` is protected: land by pull request; `gate`
and `gitleaks` must pass. Decision record: **D-193** (new). CI push budget: 4 runs (CI cancels the previous run on each
push, so push in batches).

## Premises re-checked against the code (2026-12-19, `master` at `bf087056`)

- **`docNo` is trimmed, never case-folded** (`packages/shared/src/schemas/movement.ts` `optionalText`). A blank one is
  stored as `''`. Only RECEIPT and RETURN_TO_SUPPLIER take one from the user (`createReceiptSchema`,
  `createReturnToSupplierSchema`); imports may set it (`imports/pipeline/movements.pipeline.ts`).
- **A transfer's `docNo` is copied onto its TRANSFER_OUT rows** (`transfers.service.ts` `dispatch`), not onto
  TRANSFER_IN. VOID rows carry none. A corrected movement stays in the table with `voided = true`.
- **The web never shows a movement's `docNo`** (`components/CardTable.tsx` does not render it, though
  `cardRowSchema.docNo` is in the answer). So a movement result must itself say what it is.
- **The item card takes `?projectId=&from=&to=`** as company-zone days (`routes/ItemCard.tsx` `initialScope`;
  `itemCardQuerySchema`). `dayInZone(instant, tz)` is in `packages/shared/src/time.ts`.
- **Routes register themselves in the test inventory** (`apps/api/test/helpers/route-inventory.ts` `discoverRoutes`).
  What a new route must add by hand: a `ROLE_MATRIX` row (`apps/api/test/fixtures/role-matrix.ts`) and, because `q` is
  required, a `listQuery` entry in `apps/api/test/tenancy-generated.e2e-spec.ts`.
- **`AppShell` is not in the initial JS** (only lazy route modules import it), and `SupportDialog` is a static import
  inside it. `lazyRoute` reloads the page once when a chunk fails (`lazyRoute.ts` `loadOnce`).
- **No existing index uses `text_pattern_ops`.** Two SQL-only expression indexes on `lower(...)` exist
  (`project_list_entries_unique`, `plan_lines_unique`) and are documented by `///` comments in `schema.prisma`.
- **(not found) The "audit-log entity-draft edge" and the "pre-filled role=status notes"** that an earlier note queued
  for M23-b have no record in D-192, `docs/M23-CLOSEOUT.md` or the SDD workspaces. They are not in this plan; the
  close-out says so.

## Rulings the controller makes (owner may reverse)

D-192 ruling 3 already fixes: the two roles, items plus document numbers, five a group, online only, `q` of 2 to 100
characters, RLS, expand-only indexes. These add to it and go into D-193 with their alternative and cost.

1. **The dialog is a static import in `AppShell`, not a lazy chunk** (the M23 plan suggested lazy). A lazy chunk that
   fails after a deploy makes `loadOnce` reload the page, and the search button sits above every form, so a reload
   could discard a half-entered movement. `AppShell` is already outside the initial JS, and `SupportDialog` is imported
   the same way. *Alternative:* `lazyRoute(..., { clearsFlag: false })`. *Cost if wrong:* a few KB in the shell chunk;
   CI's `check-bundle-size` (100 KB a lazy chunk) is the proof.
2. **Movement results leave out voided rows, VOID rows and transfer movements** (`voided`, `type = 'VOID'`,
   `transferLineId IS NOT NULL`). A corrected receipt would otherwise show twice, and a transfer's document number
   already finds the transfer. *Cost if wrong:* a manager looking for a voided receipt by number does not find it here;
   the item card still shows it.
3. **One result per movement, newest first.** A delivery note with twelve lines can fill the five rows with one
   document. *Alternative:* one row per document with a line count; but a document has no screen of its own to open.
   *Cost if wrong:* the manager types more of the number, or opens one line and reads the day's ledger.
4. **Document numbers match by `lower()` prefix, not through the D-099 fold.** An index on `raseed_search_fold` would
   go stale whenever the fold function is replaced. So `٤٥` does not find document `45`. *Cost if wrong:* a new index
   and a `REINDEX` rule for fold changes.
5. **Item results put a code-prefix match first, then code order; inactive items are included and marked.** The
   catalog shows inactive items to these roles too.
6. **No keyboard shortcut.** A single-key shortcut needs an off switch (WCAG 2.1.4) and Ctrl+K belongs to the browser
   in Firefox. *Cost if wrong:* one `keydown` listener later.
7. **No "see all" link and no paging.** Five a group is the ruling; the item list has its own search.
8. **The button shows offline too, and the dialog then says it needs a connection** (D-192 ruling 3), rather than the
   button vanishing with the network.
9. **`transfers` is not added to the upgrade fixture's table list** (`scripts/ci/upgrade-from-release.sh` step 4: "a
   row in every table a migration since release alters, backfills or constrains"). An index does none of the three,
   and `lower()` cannot fail on a `varchar`. *Cost if wrong:* nothing at runtime; one fixture row later.
10. **The plan gets no advisor review** (`docs/AGENT-HANDOVER.md` §6 step 3): the owner turned the advisor off for this
    session. The self-review below stands in.

## Global Constraints

- **Roles:** `@Roles(Role.MANAGEMENT, Role.STORES_MANAGER)` on the route; the web offers the button only when
  `COMPANY_WIDE_ROLES` (`packages/shared/src/enums.ts`) includes the session's role. The server decides.
- **Limits, exact:** `q` is trimmed, then 2 to 100 characters; at most 5 results in each of three groups.
- **Queries run on `this.prisma.db`** inside the request's tenant transaction. Raw SQL is the tagged `$queryRaw` only,
  and states `"companyId" = ${currentTenant().companyId}::uuid` itself, as `items.service.ts` `searchIds` does (the
  tenancy extension does not rewrite raw SQL; RLS applies as well). No controller imports `PrismaService`.
- **No `@TenantRateLimit` on the route** (`tenant-throttle.e2e-spec.ts` allows it only on exports, sync and imports).
- **Error codes are append-only; this milestone adds none.** A bad `q` is `422 VALIDATION_FAILED` with
  `details.fields`, through the existing `ZodValidationPipe`. Every API e2e error body is parsed with `apiErrorSchema`.
- **The migration is expand-only**, its first line is `-- Rollback: …` (`scripts/check-migration-headers.mjs`), and the
  previous release's API runs unchanged on it. Never `prisma migrate dev`; never reset or drop a database to get past a
  prompt (report NEEDS_CONTEXT); never point a command at a non-local database URL.
- **Web kit rules (D-066):** kit `Dialog`, `Field`, `Badge` tones; token classes only; logical CSS only
  (`pnpm lint:rtl`, `pnpm lint:tokens`); touch targets `min-h-11`; one visible focus indicator.
- **Every string in `locales/en` and `locales/ar`**, Western digits; plural keys carry en `_one/_other` and ar
  `_zero/_one/_two/_few/_many/_other`; every Arabic value contains Arabic script (`locales/locales.test.ts`). User text
  (item names, project names, document numbers, the typed term) sits in `<bdi>`.
- No new dependency. Icons from `lucide-react`.
- **Tests run in CI, not locally** (owner rule, `docs/OPERATIONS.md` §8). Locally only: focused vitest or jest files
  that need no database, root `pnpm lint`, root `pnpm typecheck`. Never Playwright, the API e2e suites, `pnpm dev` or a
  production build.
- Pre-commit gate for every task: the task's focused unit paths, then root `pnpm lint` and root `pnpm typecheck`.
- Commit with `git add <paths> && git commit -m "..."`, then compare `git show --stat HEAD` with the task's file list.
  Each commit green. End the message with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Tool intermediates (generated diffs, probes) go in the session scratchpad by absolute path, never in the repo.
- **Meta-guards these tasks trip or may trip:** `test/role-matrix.e2e-spec.ts` (row required),
  `test/tenancy-generated.e2e-spec.ts` (`listQuery`), `test/validation-coverage.e2e-spec.ts` (the pipe),
  `test/lint-guards.test.ts`, `lint:migrations`, CI's drift check (`scripts/ci/check-drift.mjs`, `drift-allow.txt`);
  on the web `locales/locales.test.ts`, `components/ui/contrast.test.ts`, `components/ui/tokens.test.ts`,
  `components/shell/AppShell.test.tsx`, CI's `check-bundle-size` and `check-sw.mjs`, `e2e/a11y.spec.ts`.

## Review Focus

1. **Nothing crosses a tenant.** Company B's item, transfer and movement with the very term searched never appear for
   company A. Pinned: Task 2 `finds nothing of another company's`, plus the generated probe through `listQuery`.
2. **`%`, `_` and `\` in the term are literal.** `A_1` does not find `AB1`; `%%` finds nothing rather than everything.
   Pinned: Task 2 unit `likePrefix escapes the three LIKE characters` and e2e `an underscore matches only itself`.
3. **A stale answer never replaces a newer one.** Typing `ce` then `cem` with the first answer arriving last shows the
   `cem` results. Pinned: Task 3 `a slower earlier answer is dropped`.
4. **The term is user text in both directions.** An Arabic term finds an item by its Arabic name; a Latin document
   number inside the Arabic interface reads left to right (`<bdi>`). Pinned: Task 2 e2e `finds an item by its Arabic
   name, folded`; Task 3 `a document number sits in bdi`.
5. **A movement's link opens the day it happened in the company's zone.** A receipt at 23:30 UTC in a `+03:00` company
   links to the next calendar day. Pinned: Task 2 e2e `a movement's day is the company's day`.

---

### Task 1: Migration: `docNo` search indexes

**Closes:** nothing alone (Task 2's queries use them).

**Files:**
- Create: `apps/api/prisma/migrations/20261219100000_m23b_docno_search/migration.sql`
- Modify: `apps/api/prisma/schema.prisma` (comments only, on `Movement` and `Transfer`)

**Interfaces:**
- Consumes: the header rule in `scripts/check-migration-headers.mjs`; the style of
  `apps/api/prisma/migrations/20261213100000_m13_indexes/migration.sql` (plain `CREATE INDEX IF NOT EXISTS`, the
  comment on why not `CONCURRENTLY`).
- Produces, by exact name:
  - `transfers_companyId_docNo_search_idx` on `"transfers" ("companyId", lower("docNo") text_pattern_ops) WHERE "docNo"
    IS NOT NULL`
  - `movements_companyId_docNo_search_idx` on `"movements" ("companyId", lower("docNo") text_pattern_ops) WHERE "docNo"
    IS NOT NULL`
  - Task 2's queries repeat `"docNo" IS NOT NULL` and `lower("docNo") LIKE …` so the planner can use them.

- [ ] **Step 1: Write the migration.** First line: `-- Rollback: forward-fix only; to undo, a new migration runs DROP
  INDEX IF EXISTS on the two indexes (nothing reads them but GET /search, which works without them).` Then a comment
  block: M23-b, D-192 ruling 3 and D-193; plain (not `CONCURRENTLY`) for the m13 reason; `text_pattern_ops` because the
  database's collation is not `C`, so a plain btree cannot serve `LIKE 'abc%'`; partial because most movements carry no
  document number; SQL only, so Prisma's diff ignores them. Then the two `CREATE INDEX IF NOT EXISTS` statements.
- [ ] **Step 2: Document them in `schema.prisma`** with a `///` line on each model, in the wording style of the
  existing "the project_list_entries_unique index … which Prisma cannot express, lives in the m3a migration" comment.
  No model or `@@index` change.
- [ ] **Step 3: Run `pnpm lint`** (it runs `lint:migrations`). Expected: exit 0.
- [ ] **Step 4: Drift check, only if a local Postgres is already running on `localhost`** (do not start Docker for it):
  the `migrate diff --from-migrations … --to-schema-datamodel …` command of `docs/AGENT-HANDOVER.md` §4 against a
  scratch shadow database you create and then drop. Expected: only the eight known `plans` `DROP COLUMN`s (D-144). If
  no local Postgres answers, record that in the report: CI's `upgrade` job step 7 is the proof.
- [ ] **Step 5: Commit** `feat(api): docNo search indexes for global search (M23-b T1)`.

### Task 2: API: `GET /search`

**Closes:** nothing alone (the checklist line needs the screen).

**Files:**
- Create: `apps/api/src/search/search.module.ts`, `search.controller.ts`, `search.service.ts`, `like.ts`,
  `like.test.ts`; `apps/api/test/search.e2e-spec.ts`
- Modify: `apps/api/src/app.module.ts`; `packages/shared/src/schemas/report.ts` or a new
  `packages/shared/src/schemas/search.ts` (exported from `packages/shared/src/index.ts`);
  `packages/shared/src/schemas/responses.ts`; `apps/api/test/fixtures/role-matrix.ts`;
  `apps/api/test/tenancy-generated.e2e-spec.ts` (`listQuery`); `docs/API-CHANGELOG.md`

**Interfaces:**
- Consumes: `searchFold` (`packages/shared/src/search-fold.ts`); `raseed_search_fold` and the escape-after-fold rule in
  `items.service.ts` `searchIds`; `currentTenant` (`apps/api/src/tenancy/tenant-context.ts`); `dayInZone`
  (`packages/shared/src/time.ts`); the company's time zone as `item-card.controller.ts` / `item-card.service.ts` obtain
  it (read it there and use the same call); `ZodValidationPipe`; the module shape of `dashboard.module.ts`; Task 1's
  two indexes.
- Produces (in `@raseed/shared`):
  - `GLOBAL_SEARCH_MIN = 2`, `GLOBAL_SEARCH_MAX = 100`, `GLOBAL_SEARCH_GROUP_LIMIT = 5`.
  - `globalSearchQuerySchema`: `{ q: z.string().trim().min(2).max(100) }`, with unknown keys treated as
    `dashboardQuerySchema` treats them; `type GlobalSearchQuery`.
  - `globalSearchResponseSchema` in `responses.ts`, strict, and `type GlobalSearchResponse = z.infer<…>`:
    ```ts
    {
      items: { id: string; code: string; nameEn: string; nameAr: string; active: boolean }[];
      transfers: { id: string; docNo: string; status: TransferStatus; fromProjectName: string;
                   toProjectName: string; day: string }[];
      movements: { id: string; docNo: string; type: MovementType; itemId: string; itemCode: string;
                   itemNameEn: string; itemNameAr: string; projectId: string; projectName: string; day: string }[];
    }
    ```
    Type the two name fields exactly as the existing item response schema in `responses.ts` types them (nullable or
    not); `day` is the `calendarDay` schema. Group order in the object is fixed: items, transfers, movements.
  - `apps/api/src/search/like.ts`: `likePrefix(term: string): string` (lower-cases with `toLowerCase()`, escapes `\`,
    `%`, `_` with a backslash, appends `%`) and `likeContains(folded: string): string` (escapes, wraps in `%`).
  - `SearchService.search(query: GlobalSearchQuery): Promise<GlobalSearchResponse>`.

- [ ] **Step 1: Unit test `like.test.ts`** (jest, no database):
  - `likePrefix escapes the three LIKE characters`: `likePrefix('A_1%\\')` is `'a\\_1\\%\\\\%'`.
  - `likePrefix lower-cases`: `likePrefix('GRN-7')` is `'grn-7%'`.
  - `likeContains wraps and escapes`: `likeContains('a_b')` is `'%a\\_b%'`.
  Run `pnpm --filter @raseed/api exec jest src/search/like.test.ts`; expected: fails (module missing).
- [ ] **Step 2: Implement `like.ts`;** run the test; expected: 3 passed.
- [ ] **Step 3: Add the shared constants and schemas.** Run `pnpm typecheck`.
- [ ] **Step 4: Write `apps/api/test/search.e2e-spec.ts`** (CI runs it), booting as `dashboard.e2e-spec.ts` does
  (`createTestApp`, `resetDb`, signup, `newUser`, `forgeAccess`). Every success body goes through
  `globalSearchResponseSchema.parse`; every error body through `apiErrorSchema.parse`. Cases, by name:
  - `finds an item by a code fragment, an English name and an Arabic name, folded` (an Arabic name stored with a
    hamza or tatweel form the fold removes; the term typed without it).
  - `puts a code-prefix match before a name match` (item `CEM-1` and item `X-9` named "Cement board"; `q=cem` lists
    `CEM-1` first).
  - `includes an inactive item and marks it`.
  - `finds a transfer by a prefix of its document number, in any case` (`docNo` `TR-0042`; `q=tr-00`), with both
    project names and the dispatch day; and `does not match the middle of a document number` (`q=0042` finds none).
  - `finds a receipt by its document number, with its item, project and day`.
  - `a movement's day is the company's day` (company zone `Africa/Nairobi`; a receipt whose `occurredAt` is
    `2026-03-10T21:30:00Z` answers `day: '2026-03-11'`).
  - `leaves out a voided receipt, its VOID row and a transfer's own movements` (correct a receipt, dispatch a
    transfer with a `docNo`; the movements group holds only the replacement receipt, the transfers group the transfer).
  - `returns at most five a group, newest first` (seven receipts sharing a `docNo` prefix; five come back, the newest
    `occurredAt` first).
  - `an underscore matches only itself` (items `A_1` and `AB1`; `q=A_1` finds only `A_1`; document numbers `D_1` and
    `DX1`; `q=d_` finds only `D_1`).
  - `finds nothing of another company's` (company B holds an item, a transfer and a receipt whose code, name and
    `docNo` all start with the term A searches; A's answer holds none of B's ids, and A's own decoy is found, so an
    empty answer cannot pass).
  - `a term that folds to nothing finds no items` (`q=ــ`, two tatweels: 200 with `items: []`).
  - `refuses a short, missing or over-long q` (`q=a`, no `q`, `q=` of 101 characters, `q=%20a%20`: each 422
    `VALIDATION_FAILED`, `details.fields` `[{ path: 'q', code: … }]` with the zod code the schema gives).
  - `refuses ACCOUNTANT and STOREKEEPER` (403, `apiErrorSchema`), and `admits MANAGEMENT and STORES_MANAGER`.
- [ ] **Step 5: Implement the module.** Controller: `@Controller('search')`, `@Get()`, the two roles, the pipe.
  Service, three reads in order, each `LIMIT 5`:
  - items: `$queryRaw` on `"items"`, the three folded columns `LIKE likeContains(searchFold(q))` (skip the query and
    return `[]` when the fold is empty), `ORDER BY (raseed_search_fold("code") LIKE <folded prefix pattern>) DESC,
    "code", "id"`.
  - transfers: `"docNo" IS NOT NULL AND lower("docNo") LIKE likePrefix(q)`, joined to both projects' names,
    `ORDER BY "occurredAt" DESC, "id" DESC`.
  - movements: the same `docNo` predicate, `NOT "voided" AND "type" <> 'VOID' AND "transferLineId" IS NULL`, joined to
    the item and the project, same order.
  Every raw query states the company id. `day` is `dayInZone(occurredAt, tz)`. Register `SearchModule` in
  `app.module.ts`.
- [ ] **Step 6: Registries.** `'GET /search': tenant([M, SM]),` in `ROLE_MATRIX`; a `listQuery` entry for
  `'GET /search'` whose term is chosen, after reading how that spec seeds company B, to match B's seeded names (so the
  probe would see a leak), with a comment saying so.
- [ ] **Step 7: `docs/API-CHANGELOG.md`:** a `### M23-b (branch \`m23b-global-search\`, not released)` block under the
  current client level: "Additive only; `CLIENT_LEVEL` stays 2.", then the route, its roles, the `q` limits, the three
  groups with five each, the 422.
- [ ] **Step 8: Gate.** `pnpm --filter @raseed/api exec jest src/search/like.test.ts`, `pnpm lint`, `pnpm typecheck`.
- [ ] **Step 9: Commit** `feat(api): GET /search for manager roles (M23-b T2)`.

### Task 3: Web: the search button and dialog

**Closes:** checklist 01 "Global search (items, transfers, documents) for manager roles" (ticked in Task 5, after CI).

**Files:**
- Create: `apps/web/src/components/shell/GlobalSearchDialog.tsx`, `GlobalSearchDialog.test.tsx`
- Modify: `apps/web/src/components/shell/AppShell.tsx`, `AppShell.test.tsx`; `apps/web/src/api/queries.ts`;
  `apps/web/src/locales/{en,ar}/common.json`

**Interfaces:**
- Consumes: `GlobalSearchResponse`, `GLOBAL_SEARCH_MIN`, `COMPANY_WIDE_ROLES` (`@raseed/shared`); kit `Dialog`
  (`components/ui/Dialog.tsx`: `{ open, onClose, title, children, footer?, describedBy? }`), `Field`, `Input`,
  `LoadingStatus`; the combobox pattern of `components/ItemPicker.tsx` (roles, `aria-activedescendant`, `useId` ids,
  `onMouseDown` preventDefault on options, `SEARCH_DELAY_MS` debounce and the `latest` ref); `useAnnounce`
  (`components/ui/LiveAnnouncer.tsx`); `useErrorText().forError`; `useApi()`; `useOffline().online`
  (`offline/OfflineProvider.tsx`); `useAuth()`; the item-name helper in `components/itemName.ts`;
  `MovementTypeBadge` and `TransferStatusBadge` for the type and status words.
- Produces:
  - `api.search(q: string): Promise<GlobalSearchResponse>` in `createApi`: `fetcher(\`/search${qs({ q })}\`)`.
  - `GlobalSearchDialog({ open, onClose }: { open: boolean; onClose: () => void })`.
  - The top-bar button: `data-testid="topbar-search"`, accessible name `common:search.open`; Task 4 selects by both.
  - Result targets: item → `/items/${id}/card`; transfer → `/transfers/${id}`; movement →
    `/items/${itemId}/card?projectId=${projectId}&from=${day}&to=${day}`.
  - Locale keys under `common:search`: `open`, `title`, `label`, `hint` ("Type at least 2 characters."), `groups.items`,
    `groups.transfers`, `groups.movements`, `inactive`, `route` (from/to project names, with placeholders), `none`
    ("Nothing found for {{term}}."), `count` (plural: results announced), `offline` ("Search needs a connection.").

- [ ] **Step 1: Write `GlobalSearchDialog.test.tsx`** (vitest, the API mocked the way `ItemPicker.test.tsx` mocks it,
  fake timers for the debounce). Cases, by name:
  - `asks nothing below two characters, and says why` (type `c`; `api.search` not called; the hint is the input's
    description).
  - `searches the trimmed term after the pause` (type ` cem `; after 300 ms `api.search` called once with `cem`).
  - `shows three named groups and leaves out an empty one` (answer with items and movements only: two `group`s named by
    their headings inside one `listbox`; no transfers heading).
  - `arrow keys walk every option across groups and wrap` (`aria-activedescendant` follows; from the last option
    ArrowDown returns to the first).
  - `Enter opens the active item's card and closes the dialog` (router location `/items/<id>/card`; `onClose` called).
  - `a transfer opens its detail` and `a movement opens the item card for its project and day` (the exact search string
    `?projectId=<id>&from=2026-03-11&to=2026-03-11`).
  - `a click opens a result` (no keyboard).
  - `a slower earlier answer is dropped` (answers resolved out of order; the list shows the later term's results).
  - `says when nothing was found, naming the term` and `announces the count` (`useAnnounce` spy).
  - `shows the API's error text` (reject with an `ApiError`; the alert carries `forError`'s text; a new term retries).
  - `offline it says search needs a connection and sends nothing`.
  - `a document number sits in bdi`, `an inactive item is marked`, and `the Arabic interface shows the Arabic item
    name`.
  - `Escape with the list open closes the list first, then the dialog` only if the kit `Dialog`'s cancel handling
    makes two steps possible; otherwise `Escape closes the dialog`, and say which in the report.
  Run `pnpm --filter @raseed/web exec vitest run src/components/shell/GlobalSearchDialog.test.tsx`; expected: fails.
- [ ] **Step 2: Add `api.search` and the locale keys** (en and ar; the ar `count` key in six forms).
- [ ] **Step 3: Implement `GlobalSearchDialog.tsx`.** Kit `Dialog` titled `search.title`; the input is `type="search"`,
  `role="combobox"`, focused on open; one `role="listbox"` whose children are `role="group"` elements labelled by their
  heading, each holding `role="option"` rows; option ids run in one sequence across groups. An option shows: item, code
  and localized name (and the inactive mark); transfer, document number, status, from and to project names, day;
  movement, document number, type, item code and name, project name, day. Picking calls `onClose()` then `navigate()`.
  The dialog resets its term and results each time it opens.
- [ ] **Step 4: Run the test file;** expected: all pass.
- [ ] **Step 5: Add the button to `AppShell.tsx`:** first control inside the `ms-auto` group, a `button` with the
  `Search` icon from `lucide-react`, `aria-haspopup="dialog"`, classes as the KeyRound link's
  (`flex min-h-11 min-w-11 items-center justify-center rounded-control px-2 text-brand-700 hover:bg-brand-50`), rendered
  only for a company-wide role; state `searchOpen`; `{searchOpen && <GlobalSearchDialog open onClose={…} />}` beside the
  support dialog. In `AppShell.test.tsx` add: `a stores manager and management get the search button`, `a storekeeper
  and an accountant do not`, `the button opens the search dialog and focus returns to it on close`.
- [ ] **Step 6: Gate.** The two test files, `pnpm --filter @raseed/web exec vitest run src/locales/locales.test.ts`,
  `pnpm lint`, `pnpm typecheck`.
- [ ] **Step 7: Commit** `feat(web): global search dialog in the top bar (M23-b T3)`.

### Task 4: Browser checks (CI only)

**Files:**
- Modify: `e2e/a11y.spec.ts`; `e2e/helpers/seed-screens.ts` only if the seed lacks what a step needs
- Create: `e2e/m23b-search.spec.ts`

**Interfaces:**
- Consumes: Task 3's `data-testid="topbar-search"` and the `common:search.*` copy; `e2e/a11y.spec.ts` `dialog(page,
  screen, open, close?)` and `signIn(page, copy, seeded.storesManager, common.dashboard.title)`; `seeded` from
  `e2e/helpers/seed-screens.ts`; `expectNoHorizontalScroll` and `PHONE` in `e2e/m1-flow.spec.ts` (copy the pattern, do
  not import across specs unless a helper already exports it).

- [ ] **Step 1: Read the components first.** For every step below, name in the report the control and the assertion
  target in the source (the option's accessible name as the component builds it; exact names can drop spaces between
  visually separate parts, so match with a scoped `getByRole('option', { name: /…/ })`).
- [ ] **Step 2: `e2e/a11y.spec.ts`:** scan the dialog as the stores manager, twice: empty, and with results shown for a
  seeded item's code prefix; in English and Arabic wherever that spec already scans both; and at the phone width the
  spec already uses, where the top bar must not scroll sideways.
- [ ] **Step 3: `e2e/m23b-search.spec.ts`,** one test, as the stores manager: open the dialog from the top bar; type a
  seeded item's code prefix; the Items group lists it; ArrowDown then Enter; the item card's heading shows that item
  and the dialog is gone. Then, as a storekeeper from the same seed: the top bar has no search button. If the seed
  already holds a transfer or a receipt with a document number, add one step that finds it; if not, drive that one
  write through the API as the same role (sdd-extras: keep the intent, change only the channel) and say so in the
  report.
- [ ] **Step 4: Gate.** `pnpm lint`, `pnpm typecheck`. Playwright is not run locally.
- [ ] **Step 5: Commit** `test(e2e): global search flow and a11y scan (M23-b T4)`.

### Task 5: Records

**Files:**
- Modify: `docs/DECISIONS.md` (D-193 at the top), `docs/raseed-checklists/01-product-ux-and-app-design.md`,
  `docs/AGENT-HANDOVER.md` §1, `docs/runbooks/release-qa.md`
- Create: `docs/M23B-CLOSEOUT.md`

- [ ] **Step 1: D-193,** in D-192's form: what was built, then the ten rulings above and every `Ruling:` line of the
  SDD ledger, verbatim, each with its alternative and cost.
- [ ] **Step 2: Checklist 01:** tick the global search line with a dated M23-b note naming the route, the two roles and
  the tests that pin it. Do not recount the audit totals (as M23 ruled).
- [ ] **Step 3: Handover §1:** a dated "M23-b built" block at the top (what it built, the API line, the migration and
  that it is expand-only, what is easy to break), and correct the M23 block's "not merged" to merged (PR #50).
- [ ] **Step 4: `release-qa.md`:** `### M23-b checks`: the migration applies before the API (expand-only, either order
  is safe); `EXPLAIN` of the two `docNo` queries on production-sized data shows the new indexes (the owner's or a
  rehearsal's job); a manager's search by item, by transfer number and by receipt number, in English and Arabic, on a
  phone; a storekeeper sees no button.
- [ ] **Step 5: `docs/M23B-CLOSEOUT.md`,** in `docs/M23-CLOSEOUT.md`'s shape: scope, what was built by task, lines
  touched, e2e specs touched, deferred minors, gates with the CI run and SHA, "Owed to you" (decisions: the rulings
  most worth a glance; actions: the release checks), release notes. State that the two notes queued for M23-b have no
  record and were not built.
- [ ] **Step 6: Gate and commit.** `pnpm lint` (docs are read by tests: `TEST_READ_DOCS`), then
  `docs(m23b): D-193, close-out, checklist and handover`.

---

## Seams between tasks

| Producer | Consumer | What crosses |
| --- | --- | --- |
| T1 index names and predicate | T2 queries | `"docNo" IS NOT NULL AND lower("docNo") LIKE …` so the partial index applies |
| T2 `globalSearchResponseSchema` | T3 dialog | field names; `day` as a company-zone `YYYY-MM-DD` |
| T2 `movements[].projectId`, `itemId`, `day` | T3 link, then `ItemCard.tsx` `initialScope` | `?projectId=&from=&to=` opens the ledger on that day |
| T2 `GLOBAL_SEARCH_MIN` | T3 hint and the no-request rule | 2, after trim, on both sides |
| T2 roles | T3 `COMPANY_WIDE_ROLES` gate | the button is shown exactly to the roles the route admits |
| T3 `topbar-search`, `common:search.*` | T4 specs | selectors and copy |
| T3 option accessible names | T4 `getByRole('option')` | scoped regex, not exact |

## Self-review (done while writing)

- **Spec coverage:** D-192 ruling 3's parts: the two roles (T2 controller, T3 gate), items through the fold (T2),
  document numbers of transfers and movements (T1, T2), five a group (T2), online only with the offline message (T3),
  one route under RLS (T2), expand-only indexes (T1). The M23 plan's hand-over list: role matrix, inventory (automatic),
  tenancy probe, lint guards, changelog, `apiErrorSchema` (T2); `-- Rollback:` and the drift check (T1); the top-bar
  button, the listbox pattern, the offline message, `e2e/a11y.spec.ts` (T3, T4). The lazy dialog is replaced by
  ruling 1.
- **Types:** `GlobalSearchResponse` is defined once (T2) and consumed by name in T3; `likePrefix` and `likeContains`
  are defined in T2 Step 1 and used in Step 5; `topbar-search` is produced in T3 and consumed in T4.
- **Who sees what:** MANAGEMENT and STORES_MANAGER, by the owner-delegated D-192 ruling 3; nothing here widens it.
- **Guards around slow work:** none; the route only reads.
