# M23: Tables and lists — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Load sdd-extras alongside. Steps use checkbox
> (`- [ ]`) syntax for tracking.

**Goal:** Close the agent-doable table and list lines D-190 part 4 gives M23: sorting with `aria-sort`, sticky table
headers, cards on phones for the wide tables, filter chips that persist, a date range with a sensible default, paging
for the one list that still cannot reach its older rows, and bottom navigation on phones. Also pay M22's four debts
(D-191 item 13 and the M22 close-out's "Deferred to M23"). Global search moves to M23-b (see the end); its rulings are
made here.

**Architecture:** Mostly web (`apps/web`): shared pieces go into the design kit (`components/ui/`, D-066) first, then
the screens adopt them. Two **additive, opt-in** API changes, both backward compatible in both directions:
`GET /dashboard?from=&to=` (Task 9) and `GET /imports?limit=&cursor=` (Task 10, D-129's pattern). No migration, no new
route, no new error code, no new dependency. Filters live in the URL (deep links win) and are mirrored per user and
per screen in `localStorage`. Sorting is client-side and only where the whole list is on screen.

**Tech Stack:** React 18.3 + Vite 6 + TypeScript + Tailwind 3, react-router-dom 7.18.7 (data router since M22),
i18next (en/ar), Dexie, lucide-react, vitest 2 + Testing Library (jsdom), Playwright (CI only); NestJS 10 + Prisma 6 +
Postgres 16 with RLS; zod 3 in `@raseed/shared`.

**Spec:** `docs/DECISIONS.md` D-190 part 4, "M23, tables and lists"; D-191 item 13 and `docs/M22-CLOSEOUT.md`
"Deferred to M23". The checklist lines, quoted in each task's **Closes:** line, are in
`docs/raseed-checklists/01-product-ux-and-app-design.md`, `02-accessibility.md` and `03-frontend-performance.md`.
Binding rules: `HANDOVER.md` §4 (roles), §8 (screens), §11 (offline), §12 (i18n/RTL); `docs/AGENT-HANDOVER.md` §4.

**Branch:** `m23-tables-and-lists`, cut from `master` after M22 (`m22-forms-and-actions`) merges. `master` is
protected (D-190 part 3): land by pull request; `gate` and `gitleaks` must pass. Decision record: **D-192** (new).

## Premises re-checked against the code (2026-12-19, on `m22-forms-and-actions` at `2ad34609`)

False or shifted premises are marked **(shifted)**; each changed the plan.

- **(shifted) "A date range" is the dashboard's line, and needs the API.** The open line is checklist 01 "Dashboard":
  "Date range control with sensible default", noted "needs API parameters". Reports already have a period with a
  30-day default (`Reports.tsx` `DEFAULT_WINDOW_DAYS = 29`), as do the item card and audit log (no default). `GET
  /dashboard` takes no input (`dashboard.controller.ts`: "The route takes no input"); the movers window is the fixed
  `DASHBOARD_MOVER_DAYS = 30` (`packages/shared/src/schemas/report.ts`). M23 is therefore **not web-only** (Task 9).
- **(shifted) "Paging for the unbounded lists" is one list.** Already keyset-paged: catalog, item card ledger, audit
  log, transfers, edit requests, assets, invoices (D-129). Unpaged: `GET /imports` (capped at `LIST_LIMIT = 50` newest
  in `imports.service.ts` `list()`, so older jobs cannot be reached at all), `GET /alerts` (derived, D-027, grouped
  with five rows a project and "Show all", D-189), `GET /users` (bounded by seats) and `GET /projects` (bounded by the
  plan's project limit; on a plan with `max: null` it is bounded only by use, and archived projects stay listed). Only
  imports is paged (Task 10); the others are ruled (Ruling 11). `import_jobs` already has `@@index([companyId,
  createdAt])`, so the keyset needs no migration.
- **(shifted) Sticky headers cannot stick to the page.** `TABLE_WRAP` is `relative overflow-x-auto`; a box that scrolls
  on one axis is the sticky container on both, so a `sticky` `thead` sticks to a wrap that never scrolls vertically.
  Reports' windowed tables already stick (`thead sticky top-0` inside a `maxHeight` box). The header can only stick
  inside a vertically bounded box (Ruling 6). A `dvh` utility trips `pwa/pwaConfig.test.ts` ("every dvh utility in src
  has a vh fallback"), so the bound is a CSS class with its own vh line (Task 1).
- **(shifted) Cards on phones: fewer wide tables than listed.** The item list is done (M21, `Catalog.tsx`, stacked
  below `sm` with explicit roles). `Users` and `Transfers` are not tables (`UserRow` list, transfer list). The edit
  request table is a three-column diff, not a list. Reports' windowing pins every row to one height
  (`useWindowedRows`, `ROW_HEIGHT = 44`), which a stacked card cannot keep. The wide tables left: Assets, AuditLog,
  Plan, the item card ledger (`components/CardTable.tsx`) and import history (`components/imports/ImportHistory.tsx`).
- **(shifted) The `TransferNew` summary-id bug is in `ItemPicker`.** `ItemPicker` hard-codes `INPUT_ID =
  'movement-item'` (`components/ItemPicker.tsx`), so two unselected lines render two inputs with one DOM id (an a11y
  defect beyond the summary). Its list and option ids already use `useId()`. The picker renders no input once an item
  is selected, but an item error only exists while none is selected, so the input is there when the link needs it.
  `ErrorSummary` keys its `<li>` by `fieldId` (`components/ui/ErrorSummary.tsx`), so a repeated id is a React key
  collision. The same collision waits in `MovementEntry`: `FIELD_IDS.future` and `FIELD_IDS.date` are both
  `movement-date`.
- **(shifted) Only the storekeeper's `TransferNew` read can be parallel.** `DispatchForm` sets `fromId` to the home
  project only for `Role.STOREKEEPER` (`fixedSource`); a stores manager's source is the single active project or a
  choice, which needs `listProjects()` first: a real dependency.
- **(shifted) `MovementEntry`'s summary changes focus.** Today a failed submit focuses the first invalid control (the
  `focusInvalid` effect; test `on submit with errors focus moves to the first invalid field`,
  `MovementEntry.test.tsx`). The summary takes focus instead (Ruling 12), so that test changes.
- **`itemFieldErrors` has two callers** (`ItemForm.tsx` and `CategoryPanel.tsx`, which passes `generic: ''`); Task 12
  keeps the second working. Server 422s carry `{ path, code }` only (`ServerField`), so a specific message is keyed on
  field plus zod issue code, never on server text.
- **Offline screens** are `ChangePassword`, `MovementEntry`, `Transfers`, `TransferDetail`, `SyncIssues`
  (`App.tsx` `OFFLINE_SCREENS`). Of the screens M23 touches, only `Transfers` (cached incoming list, no filters) and
  `MovementEntry` work offline today; both keep working offline (Tasks 8, 11, 13).
- **Bundle:** initial JS is 191.52 KB gzip of 200 KB (D-191 item 5). `AppShell` is no longer in the first load (it
  comes with the route chunks), so the bottom navigation inside it costs the first load nothing; every new kit piece is
  imported only by lazy routes. CI's `check-bundle-size` (`apps/web/scripts/check-bundle-size.mjs`) proves it.
- **e2e at phone widths** that the bottom navigation can break: `e2e/m1-flow.spec.ts` clicks
  `getByRole('link', { name: common.nav.movements })` at 360 px (today the top bar's record link, `data-testid=
  "topbar-record-movement"`) and its `goTo()` opens the drawer then clicks a link by exact name; it also asserts the
  focused date field stays above `.entry-submit-bar` at 360 and 320 px. `m1-flow` and `m8-partner-feedback` assert
  `getByRole('navigation')` has count 0 on the forced password change, which renders `AuthScreen`, not `AppShell`
  (`ChangePassword.tsx`), so a nav inside `AppShell` is safe there.
- **Global search has no API.** Only items have a `q` (`GET /catalog/items?q=`); transfers and movements carry `docNo`
  (`schema.prisma`, `VarChar(100)`) with no index and no search route. Moved to M23-b.

## Rulings the controller makes (owner may reverse)

The owner delegated these (D-190, "go with your recommendations"). Each goes into D-192 with its alternative and cost.

1. **Bottom navigation: every role, below `lg`, four links, no "More".** Per role, from `NAV_ENTRIES` (so labels and
   icons cannot drift from the drawer): STOREKEEPER: Record movement, Transfers, Items, Alerts. STORES_MANAGER:
   Dashboard, Record movement, Items, Alerts. MANAGEMENT: Dashboard, Reports, Items, Alerts. ACCOUNTANT: Reports,
   Items, Transfers, Alerts. Alerts carries the open count from the alert store, as the sidebar does. The menu button
   stays in the top bar for everything else; the top bar's own "Record movement" link goes (the bottom one replaces it,
   so a phone shows one link of that name). *Alternative:* storekeeper only, as the checklist words it. *Cost if
   wrong:* the other roles get a bar they did not ask for; removing it per role is one line in `BOTTOM_NAV`.
2. **The bottom bar shares the foot of the screen with movement entry's sticky submit.** The submit bar sits directly
   above it (below `sm`), always: the bar never appears or disappears with focus, because a tap on Submit blurs the
   field first, and a bar that came back on that blur would shift the submit button under the finger (the lost click
   of D-191 item 14). A fixed bar stays at the foot of the layout viewport, behind an Android keyboard, not above it.
   *Alternative:* no bottom bar on form screens; but the storekeeper's home is movement entry (D-100), where the bar
   matters most. *Cost if wrong:* about 56 px less height on movement entry at every moment; the owner's Android run
   (R24) checks it.
3. **Global search (built in M23-b): MANAGEMENT and STORES_MANAGER only.** It searches items (code and both names,
   D-099 fold) and document numbers of transfers and movements, five results a group, online only; offline the dialog
   says it needs a connection (HANDOVER §11: manager screens need one). ACCOUNTANT and STOREKEEPER are not offered it:
   the checklist says "manager roles", a storekeeper's search is the item picker, and an accountant's scope is assigned
   projects with reports as their tool. One new route `GET /search?q=` (2 to 100 characters) under RLS, and expand-only
   indexes on `docNo`. *Alternative:* add ACCOUNTANT, scoped to their projects. *Cost if wrong:* an accountant asks
   for it; adding the role is a decorator, a scope filter and a role-matrix row.
4. **Sort only lists that are wholly on screen:** reports without subtotals or sections, and the plan. Keyset-paged
   lists (item list, assets, transfers, audit log, import history, edit requests) keep the server's order, because a
   column sort over the loaded pages would claim an order the data does not have. Ledgers stay chronological (the
   running balance is the point). Exports (PDF, Excel) keep the server's order. *Alternative:* server-side sort keys on
   the paged lists. *Cost if wrong:* a manager wants the item list by name; that is a new cursor shape per sort key
   plus indexes (M24 territory).
5. **Sort state:** a report's sort is in the address (`sort`, `dir`), so a link or reload keeps it; it is not
   persisted and is cleared when the report changes. The plan's sort is component state. First activation sorts
   ascending for every column; the next flips it. *Cost if wrong:* nothing stored to migrate.
6. **Sticky headers inside a bounded box, from `sm` up:** the long tables (reports, plan, assets, audit log, item card
   ledger, import history) scroll inside a box at most 70 % of the screen tall, with the header stuck to its top.
   Below `sm` those tables are cards and the box is unbounded. *Alternative:* a JavaScript-synchronised page-level
   header. *Cost if wrong:* a nested scroll on desktop; reversing is one class.
7. **Cards on phones:** Assets, AuditLog, Plan, the item card ledger and import history stack below `sm`, the
   item list's M21 pattern, showing the fields listed in Tasks 3 to 5; the other fields show from `sm` up (a phone
   turned sideways is `sm`). Reports stay a named, keyboard-scrollable table at every width (they are documents with
   exports, and windowing needs one row height). *Cost if wrong:* an accountant on a phone held upright does not see
   unit cost and value on the ledger; landscape or the PDF shows them.
8. **Filters persist per user per screen in `localStorage`, under `raseed.filters.<userId>.<screen>`**, a new
   `LOCAL_USER_PREFIX` entry, so sign-out clears them with the recent items (shared phones, D-046's privacy stance).
   The address always wins: a link (`?status=IN_TRANSIT` from the dashboard, `?projectId=` from an alert) is never
   overridden by a stored filter. Persisted: Reports (report, project), Transfers (direction, status, project), Audit
   log (entity, action). **Dates are never persisted:** a stored absolute window goes stale ("last 7 days" chosen on
   Monday would reopen as last Monday's week), so dates stay in the address and each screen's default applies when
   the address has none. The item card shows chips but persists nothing (its filters belong to one item). Offline,
   stored filters are neither applied nor written (the offline transfer list has no filters).
   *Alternative:* keep filters across sign-out, or persist a preset name. *Cost if wrong:* a user re-picks filters
   after signing in again, or re-picks a period.
9. **Date range presets:** Last 7 days, Last 30 days, Last 90 days, This month, and Custom (shown when the dates match
   no preset); "All dates" only where an empty range is allowed (item card, audit log). Days are company-zone days
   (D-024). Defaults stay as they are: reports the last 30 days, the dashboard's movers the last 30 days, the item card
   and audit log none.
10. **The dashboard's range applies to the movers cards only.** Stock value, value by project, in transit and open
    alerts are "now" figures; a range on them would be a different report (valuation at a date). The range is in the
    address (`/?from=&to=`), not persisted. The answer echoes the window it used (`moversFrom`, `moversTo`), so a newer
    web on an older API labels what it really got.
11. **Unpaged lists that stay unpaged:** users (bounded by seats), projects (bounded by the plan, and at pilot size by
    use), alerts (derived per item and project, grouped, "Show all"). The two checklist lines are offered as
    `Amended (D-192)`. *Cost if wrong:* a company with hundreds of archived projects scrolls; paging it is Task 10's
    pattern.
12. **`MovementEntry` gets the summary other long forms have, and the summary takes focus** (replacing
    focus-first-invalid), so all four long forms behave alike (D-191 item 2). The over-issue warning is not an error
    (D-097) and is not listed. *Cost if wrong:* a sighted storekeeper lands on the summary, one tab from the field.

## Global Constraints

- D-066 kit rules: `PageHeader`, `Card`, `StatTile`, `Badge` tones, `table.ts`, `Dialog`; token classes only (no hex, no
  raw palette classes for status or brand; neutral `slate-*` allowed); `rounded-card`, `rounded-control`.
- Logical CSS only (`pnpm lint:rtl`); no `[Npx]` arbitrary classes and numbers only through `format.ts`
  (`pnpm lint:tokens`). A `dvh` Tailwind utility needs its vh line in `index.css`'s `@supports not (height: 1dvh)`
  block (`pwaConfig.test.ts`); prefer a plain CSS class with both declarations.
- **Every string in `locales/en` and `locales/ar`**, Western digits; a plural key carries en `_one/_other` and ar
  `_zero/_one/_two/_few/_many/_other` (`locales/locales.test.ts`). Never build one sentence from two plurals. User text
  (project names, item names, file names, filter values) sits in `<bdi>`.
- Error codes are append-only; this milestone adds none. A 422 from the new query schemas is `VALIDATION_FAILED` with
  `details.fields`, through the existing `ZodValidationPipe`.
- **API changes are additive and opt-in** (D-129, D-103): with no new query keys an endpoint answers byte for byte as
  today; no `CLIENT_LEVEL` bump; each gets a `docs/API-CHANGELOG.md` entry. Queries run on `this.prisma.db` inside the
  request's tenant transaction (RLS). No controller imports `PrismaService` (`apps/api/test/lint-guards.test.ts`).
  Every API e2e body on an error is checked with `apiErrorSchema`. No migration in M23 (a task that finds it needs one
  reports NEEDS_CONTEXT; never `prisma migrate dev`).
- No new dependency. Icons come from `lucide-react` (already a dependency). Throwaway scripts live in the scratchpad.
- Accessible names stay stable: existing control ids and label keys are kept (`report-from`, `card-to`, `audit-from`,
  `movement-item` on movement entry), so `getByLabel` selectors in unit tests and e2e keep matching.
- Touch targets keep `min-h-11` (or `coarse:min-h-11`); one visible focus indicator; reduced motion respected.
- **Tests run in CI, not locally** (owner rule, `docs/OPERATIONS.md` §8). Locally only:
  `pnpm --filter @raseed/web exec vitest run <paths>` and `pnpm --filter @raseed/shared exec vitest run <paths>`
  (focused unit tests, no database), root `pnpm lint`, root `pnpm typecheck`. Never run Playwright, the API e2e suites,
  `pnpm dev` or a production build locally. API e2e and Playwright edits are proven by CI's `gate`.
- Pre-commit gate for every task: the task's vitest paths, then root `pnpm lint` and root `pnpm typecheck`.
- Commit with `git add <paths> && git commit -m "..."`, then compare `git show --stat HEAD` with the task's file list.
  Each commit green (a test and its fixture land together). End the message with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Unit tests that touch persisted filters clear `localStorage` in `beforeEach` (`test/setup.ts` only sets
  `raseed.locale`; a stored filter would otherwise leak between tests in one file and reopen the wrong report).
- **Meta-guards these tasks can trip:** `locales/locales.test.ts` (key parity, plural sets);
  `components/ui/contrast.test.ts` (any new colour pair: chips, the bottom bar); `components/ui/tokens.test.ts`;
  `components/ui/table.test.ts` (class constants); `pwa/pwaConfig.test.ts` (dvh fallback, no `100vh`);
  `components/shell/skipLinkTarget.test.ts` (every route's `<main id="main">`); `App.test.tsx` (`OFFLINE_SCREENS`
  against the route table); `scripts/check-logical-css.mjs`, `scripts/check-design-tokens.mjs`; CI's
  `check-bundle-size` and `check-sw.mjs`; on the API side `test/lint-guards.test.ts`, `test/role-matrix.e2e-spec.ts`
  and `test/helpers/route-inventory.ts` (no new route, so neither should fire; if one does, stop and report).

## Review Focus

1. **A sort never misrepresents the data.** Only whole lists sort; the totals row stays last; a windowed report sorts
   all its rows, not the rendered window; a report with subtotals or sections offers no sort; exports are unchanged.
   Pinned in Task 2: `a windowed report sorts every row, not the window`, `the totals row stays last after sorting`,
   `a grouped report offers no sort buttons`, `the download sends no sort`.
2. **A link beats a stored filter, and offline ignores stored filters.** The dashboard's `?status=IN_TRANSIT` and an
   alert's `?projectId=` open what they name; offline, the transfer list is the cached incoming list whatever was
   stored, and nothing is written. Pinned: Task 6 `the address beats stored filters`, `does nothing when disabled`;
   Task 8 `?status=IN_TRANSIT beats the stored status`, `offline shows the cached incoming list and stores nothing`.
3. **The bottom bar never hides the submit button or the focused field, and never moves under a tap.** At 320 and
   360 px on movement entry the submit bar sits above the bottom bar; focusing or blurring a field changes neither;
   a field the focus moves to is scrolled above both; a phone shows one "Record movement" link; the bar is out of the
   accessibility tree while the drawer is open. Pinned: Task 11 unit tests, plus `e2e/m1-flow.spec.ts`'s existing
   geometry step and its `enterMovement` submits at 360 px, in CI.
4. **Company-zone days at the edges.** A preset at 23:30 in Nairobi (20:30 UTC) and at 00:30 Nairobi (21:30 UTC the
   day before) counts from the company's day, not the device's; the dashboard API includes the whole `to` day. Pinned:
   Task 6 `Last 7 days counts company days, not device days`; Task 9 API e2e `an issue at 23:59 company time on the to
   day is counted`.
5. **Arabic / RTL.** Sort arrows point up and down (not start or end); chip values sit in `<bdi>`; the collator sorts
   Arabic names; a card's label/value pair reads in order in `dir=rtl`. Pinned: Task 1 `sorts Arabic names with the
   Arabic collator`, Task 6 `a chip's accessible name is Arabic`, Task 3 `a card cell carries its label in Arabic`.

---

### Task 1: Kit: sorting, sortable headers, sticky header box

**Closes:** nothing alone (shared pieces for Tasks 2 to 5).

**Files:**
- Create: `apps/web/src/components/ui/sorting.ts`, `apps/web/src/components/ui/SortableTh.tsx`
- Modify: `apps/web/src/components/ui/table.ts`, `apps/web/src/components/ui/TableWrap.tsx`, `apps/web/src/index.css`,
  `apps/web/src/locales/{en,ar}/common.json`
- Test: `apps/web/src/components/ui/sorting.test.ts` (create), `apps/web/src/components/ui/SortableTh.test.tsx`
  (create), `apps/web/src/components/ui/TableWrap.test.tsx`, `apps/web/src/components/ui/table.test.ts`

**Interfaces:**
- Consumes: `dec` and `LocaleValue` from `@raseed/shared` (Decimal strings, as `dashboard.service.ts` uses them);
  `useAnnounce()` (`components/ui/LiveAnnouncer.tsx`); `TableWrap` (`components/ui/TableWrap.tsx`).
- Produces:
  - `sorting.ts`:
    - `type SortDir = 'asc' | 'desc'`; `type SortKind = 'text' | 'number' | 'date'`;
      `interface SortState { key: string; dir: SortDir }`.
    - `nextSort(current: SortState | null, key: string): SortState`: a new key sorts `asc`; the same key flips.
    - `parseSort(key: string | null, dir: string | null, allowed: readonly string[]): SortState | null`: null for an
      unknown key; a `dir` other than `desc` reads as `asc`.
    - `sortRows<T>(rows: readonly T[], state: SortState | null, cell: (row: T, key: string) => { value: string | null |
      undefined; kind: SortKind }, locale: LocaleValue): T[]`: a new array; `state === null` returns the rows in their
      order. Numbers compare as Decimal strings through `dec`; dates as ISO strings; text with one
      `Intl.Collator(locale, { numeric: true, sensitivity: 'base' })`. Empty, null and unparseable values go **last in
      both directions**. Stable: ties keep their input order.
  - `SortableTh({ label, sortKey, sort, onSort, align = 'start', className, role }: { label: ReactNode; sortKey:
    string; sort: SortState | null; onSort: (key: string) => void; align?: 'start' | 'end'; className?: string; role?:
    'columnheader' })`: `role` is passed through for a stacked table (Task 4), whose parts carry explicit roles. A
    `<th scope="col">` carrying `aria-sort="ascending" | "descending"` **only when it is the sorted column** (no
    attribute otherwise, per APG), holding a `<button type="button">` whose accessible name is the label alone, with
    an `aria-hidden` lucide icon (`ArrowUp`, `ArrowDown`, or `ArrowUpDown` when unsorted; up and down are not
    direction-dependent). The button fills the header cell, `coarse:min-h-11`, `text-end` when `align='end'`.
  - `useSortAnnouncer(): (columnLabel: string, dir: SortDir) => void`: announces
    `common:table.sorted` ("Sorted by {{column}}, {{direction}}") through `useAnnounce()`, with
    `common:table.ascending` / `common:table.descending`.
  - `table.ts`: `THEAD_STICKY = 'sticky top-0 z-10 bg-surface'`; `TABLE_SCROLL_Y = 'table-scroll-y'`.
  - `TableWrap` gains `sticky?: boolean`: adds `TABLE_SCROLL_Y` unless `maxHeight` is given (a windowed table keeps its
    own height).
  - `index.css`: `@media (min-width: 640px) { .table-scroll-y { max-block-size: 70vh; max-block-size: 70dvh;
    overflow-y: auto; } }` (a plain class, so no Tailwind dvh utility and no fallback line is needed), and
    `@media print { .table-scroll-y { max-block-size: none; overflow: visible; } }`, so a printed report still has
    every row (D-176's promise; `usePrinting` turns windowing off, and this turns the bound off).
  - Copy (`common.json`): `table.sortableHint` ("Columns with a button in their header can be sorted."),
    `table.sorted`, `table.ascending`, `table.descending`; ar text for each.

- [ ] **Step 1: Failing tests.**
  - `sorting.test.ts`: `nextSort starts ascending and flips the same key`; `parseSort ignores an unknown key and reads
    a bad dir as asc`; `sorts Decimal strings as numbers` (`['10', '9', '100.5', '0.25']` asc →
    `['0.25', '9', '10', '100.5']`); `puts empty values last in both directions` (`['3', '', null, '1']` asc and desc
    both end with the two empties); `is stable for equal values`; `sorts Arabic names with the Arabic collator`
    (`['يوسف', 'أحمد', 'باب']` with `'ar'` → `['أحمد', 'باب', 'يوسف']`); `sorts text numerically` (`'Item 2'` before
    `'Item 10'`); `returns the input order when no sort is set`.
  - `SortableTh.test.tsx`: `sets aria-sort only on the sorted column` (two headers; the other has no attribute);
    `the button is named by the label alone`; `clicking calls onSort with its key`; `an end-aligned header aligns its
    button to the end`.
  - `TableWrap.test.tsx`: `sticky bounds the box vertically` (class contains `table-scroll-y`); `a windowed table
    keeps its own height and no bound class` (`maxHeight` set → no `table-scroll-y`).
  - `table.test.ts`: `THEAD_STICKY is sticky at the top with a background`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/components/ui/sorting.test.ts src/components/ui/SortableTh.test.tsx src/components/ui/TableWrap.test.tsx src/components/ui/table.test.ts` → FAIL (modules missing).
- [ ] **Step 3: Implement** as in Produces.
- [ ] **Step 4: Run** the same command → PASS; then root `pnpm lint`, root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/components/ui/sorting.ts apps/web/src/components/ui/SortableTh.tsx apps/web/src/components/ui/table.ts apps/web/src/components/ui/TableWrap.tsx apps/web/src/index.css apps/web/src/components/ui/sorting.test.ts apps/web/src/components/ui/SortableTh.test.tsx apps/web/src/components/ui/TableWrap.test.tsx apps/web/src/components/ui/table.test.ts apps/web/src/locales/en/common.json apps/web/src/locales/ar/common.json && git commit -m "feat(web): sorting, sortable headers and a sticky header box in the kit (M23 T1)"`

### Task 2: Reports: sortable flat reports, sticky header

**Closes:** checklist 02 "Sortable headers use `aria-sort`" (with Task 4); part of 01 "Sortable columns, sticky
header, numeric columns aligned to the end (right in LTR, left in RTL)" (closes with Tasks 3 to 5).

**Files:**
- Modify: `apps/web/src/routes/Reports.tsx`
- Test: `apps/web/src/routes/Reports.test.tsx`

**Interfaces:**
- Consumes: Task 1's `sortRows`, `parseSort`, `nextSort`, `SortableTh`, `useSortAnnouncer`, `THEAD_STICKY`,
  `TableWrap sticky`; `cellText` and `isNumeric` (already in `Reports.tsx`); `useWindowedRows`
  (`components/useWindowedRows.ts`).
- Produces: the address keys `sort` and `dir` on `/reports` (Task 7 must keep them out of the persisted keys).

Rules:
- **Sortable** when `!result.sections?.length && !result.rows.some((r) => r.rowKind)`; otherwise headers stay plain
  `<th>` (a subtotal row has no place in a sorted list).
- The sort reads `parseSort(params.get('sort'), params.get('dir'), result.columns.map((c) => c.key))` and writes both
  keys with `setParams(..., { replace: true })`. Choosing another report deletes `sort` and `dir` in the same write.
- Kind by column: `qty`, `money`, `percent`, `int` → `number`; `date`, `datetime` → `date`; else `text`. The text
  value is `cellText(column, row, result.locale)` (so `name` sorts by the name the reader sees).
- The sorted rows go **into** `ReportTable`'s `rows`, before windowing, so `aria-rowindex` and the window follow the
  sorted order. The totals row is rendered after the rows as today. `download.run(() => api.downloadReport(id,
  format, query))` is unchanged: `query` carries no sort.
- `thead` uses `THEAD_STICKY` at all times; `TableWrap` gets `sticky` (a windowed table already passes `maxHeight`).
- The caption appends `common:table.sortableHint` when sortable. Each sort calls `useSortAnnouncer()`.

- [ ] **Step 1: Failing tests** (fixtures: a flat report with columns `code` text, `name` text, `qty` qty, `value`
  money, and a totals object).
  - `sorts a flat report by a number column and marks the header` (click the Qty header's button: its `columnheader`
    has `aria-sort="ascending"`, first body row's qty is the smallest; the address has `sort=qty&dir=asc`).
  - `a second click sorts descending`.
  - `opening /reports?report=X&sort=qty&dir=desc shows it sorted`.
  - `an unknown sort key in the address is ignored`.
  - `the totals row stays last after sorting` (`getByTestId('totals-row')` is the last `row` in the table).
  - `a grouped report offers no sort buttons` (a fixture with a `rowKind: 'SUBTOTAL'` row: no `button` inside any
    `columnheader`), and the same for a sectioned report.
  - `a windowed report sorts every row, not the window` (250 rows with ascending qty; sort desc; the first rendered
    data row holds the largest qty, which was row 250 and outside the first window).
  - `changing the report clears the sort` (address loses `sort` and `dir`).
  - `the download sends no sort` (the `downloadReport` mock's query has no `sort` key).
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/routes/Reports.test.tsx` → FAIL.
- [ ] **Step 3: Implement** per the rules.
- [ ] **Step 4: Run** → PASS (all existing Reports tests too); root `pnpm lint`, root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/routes/Reports.tsx apps/web/src/routes/Reports.test.tsx && git commit -m "feat(web): reports sort by column with aria-sort; sticky header (M23 T2)"`

### Task 3: Kit for cards on phones; Assets and Audit log as cards

**Closes:** part of 01 "On mobile, tables become cards with the 3 to 4 most important fields" and 02 "Mobile card
view keeps label/value pairs readable by screen readers" (both close with Tasks 4 and 5).

**Files:**
- Modify: `apps/web/src/components/ui/table.ts`, `apps/web/src/routes/Catalog.tsx` (switch its local `TD_CELL` and
  row classes to the shared constants; no visible change), `apps/web/src/routes/Assets.tsx`,
  `apps/web/src/routes/AuditLog.tsx`
- Create: `apps/web/src/components/ui/cellLabel.ts`
- Test: `apps/web/src/components/ui/table.test.ts`, `apps/web/src/components/ui/cellLabel.test.ts` (create),
  `apps/web/src/routes/Assets.test.tsx`, `apps/web/src/routes/AuditLog.test.tsx`, `apps/web/src/routes/Catalog.test.tsx`

**Interfaces:**
- Consumes: the M21 stacked pattern in `routes/Catalog.tsx` (explicit `role` attributes because `display:block` drops
  table semantics in Safari; the file's eslint-disable header for `jsx-a11y/no-redundant-roles`); Task 1's
  `THEAD_STICKY`, `TableWrap sticky`.
- Produces (in `table.ts`, used by Tasks 4 and 5):
  - `STACK_TABLE = 'block sm:table'`, `STACK_THEAD = 'sr-only sm:not-sr-only sm:table-header-group'`,
    `STACK_TBODY = 'block divide-y divide-slate-200 sm:table-row-group sm:divide-y-0'`,
    `STACK_TR = 'flex flex-wrap items-baseline gap-x-4 gap-y-1 p-4 sm:table-row sm:p-0'`,
    `STACK_TD = 'sm:border-b sm:border-slate-100 sm:px-3 sm:py-2'` (Catalog's `TD_CELL`),
    `STACK_TD_NUM = \`${STACK_TD} tabular-nums sm:text-end\``, `STACK_FULL = 'basis-full sm:basis-auto'` (a cell that
    takes its own line in the card), `STACK_HIDE = 'hidden sm:table-cell'` (a cell the card leaves out).
  - `STACK_THEAD_STICKY = \`${STACK_THEAD} sm:sticky sm:top-0 sm:z-10 sm:bg-surface\``: a bare `sticky` loses to
    `sm:not-sr-only` (which sets `position: static` inside the `sm` media block), so a stacked table's header sticks
    through `sm:sticky`. Implementer check: read the generated rule order in the Tailwind output or a computed style in
    a scratch page; do not rely on the unit test (jsdom applies no CSS).
  - **The card label is CSS-generated, not a text node:** `STACK_LABEL = 'before:me-1 before:text-xs
    before:text-ink-muted before:content-[attr(data-label)] sm:before:content-none'`, and
    `cellLabel(label: string, t: TFunction): { 'data-label': string }` returning `common:table.cellLabel` ("{{label}}:"
    / ar «{{label}}:»). A labelled cell gets `className={\`${STACK_TD} ${STACK_LABEL}\`}` and
    `{...cellLabel(...)}`. Why not a `<span>` in the cell: a cell's `textContent` would change at every width
    (`display:none` text still counts), and e2e asserts whole-cell text with `toHaveText`
    (`m1-flow.spec.ts` "the item card": `getByRole('row').nth(1).getByRole('cell').first()` must equal the day;
    `m2-flow` and `m3a-flow` read `[data-cell="qty"]` and `plan-row` cells). Chrome, Safari and Firefox expose
    generated content to screen readers, so below `sm` the pair is read as "Assigned: 3"; from `sm` up it is gone and
    the column header names the cell.
  - Every stacked table sets `role="table"`, `rowgroup`, `row`, `columnheader`, `rowheader` (for `scope="row"`
    headers) and `cell` explicitly, keeps its `TableWrap` name and `sr-only` caption, and keeps existing `data-testid`s
    and every cell's text unchanged.

Card contents:
- **Assets:** name (rowheader, links to the asset, with the Inactive badge), total, assigned, and available when
  `fullFigures` (else lost). `STACK_HIDE`: category, lost (when available shows), unit price, value.
- **Audit log:** time, actor, action, entity; the details toggle takes its own line (`STACK_FULL`); the opened details
  row spans the card.
- Both tables: `STACK_THEAD_STICKY` and `TableWrap sticky`.

- [ ] **Step 1: Failing tests.**
  - `cellLabel.test.ts`: `gives the label with a colon as data-label`; `a card cell carries its label in Arabic` (ar
    text with the Arabic colon form from the locale).
  - `table.test.ts`: `stacked rows are flex below sm and table rows from sm`; `the label is generated content, gone
    from sm up` (`STACK_LABEL` holds `before:content-[attr(data-label)]` and `sm:before:content-none`);
    `a stacked header sticks through sm:sticky` (`STACK_THEAD_STICKY` holds `sm:sticky`).
  - `Assets.test.tsx`: `each asset row keeps table roles and its cells carry labels for the card view`
    (`getAllByRole('row')`; the assigned `cell` has `data-label="Assigned:"` and its text is the figure alone);
    `the card leaves category and unit price to wider screens` (those cells have `hidden sm:table-cell`); `the header
    sticks inside its box` (`thead` class holds `sm:sticky`).
  - `AuditLog.test.tsx`: `each row keeps table roles and labels its time, actor, action and entity`; the details
    toggle still opens its row.
  - `Catalog.test.tsx`: existing tests pass unchanged (roles, sr-only header).
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/components/ui/cellLabel.test.ts src/components/ui/table.test.ts src/routes/Assets.test.tsx src/routes/AuditLog.test.tsx src/routes/Catalog.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** Copy key `common:table.cellLabel` in en and ar.
- [ ] **Step 4: Run** → PASS; root `pnpm lint`, root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/components/ui/table.ts apps/web/src/components/ui/cellLabel.ts apps/web/src/components/ui/cellLabel.test.ts apps/web/src/components/ui/table.test.ts apps/web/src/routes/Catalog.tsx apps/web/src/routes/Assets.tsx apps/web/src/routes/AuditLog.tsx apps/web/src/routes/Assets.test.tsx apps/web/src/routes/AuditLog.test.tsx apps/web/src/routes/Catalog.test.tsx apps/web/src/locales/en/common.json apps/web/src/locales/ar/common.json && git commit -m "feat(web): cards on phones for assets and the audit log; stacked-table kit (M23 T3)"`

**E2E note (no edit expected):** `e2e/a11y.spec.ts` runs axe at 320 px on Assets and the audit log; the explicit
roles keep `role="table"` valid there, as on the item list since M21. If CI's `gate` reports an axe failure on these
screens, fix the markup, not the spec.

### Task 4: Plan: sort, sticky header, cards on phones

**Closes:** with Tasks 2, 3 and 5: 02 "Sortable headers use `aria-sort`"; part of 01 "Sortable columns, sticky
header, …".

**Files:**
- Modify: `apps/web/src/routes/Plan.tsx`
- Test: `apps/web/src/routes/Plan.test.tsx`

**Interfaces:**
- Consumes: Task 1 (`sortRows`, `nextSort`, `SortableTh`, `useSortAnnouncer`, `THEAD_STICKY`, `TableWrap sticky`);
  Task 3 (`STACK_*`, `STACK_THEAD_STICKY`, `STACK_LABEL`, `cellLabel`); `displayName` (`components/itemName.ts`); `PlanVsActualRow`
  (`api/queries.ts`).
- Produces: nothing for other tasks.

Rules:
- Sort keys: `item` (text: `displayName(row.item, locale)`), `block`, `element` (text), `planned`, `issued`,
  `returned`, `actual`, `remaining`, `pctUsed` (number). Sort state is component state (`useState<SortState |
  null>(null)`), reset when the project changes. The actions column is not sortable.
- Card: item (rowheader; below `sm` the block / element line shows under the name, `sm:hidden`), planned, actual,
  remaining (with the overrun mark it has today); `STACK_HIDE`: block, element, issued, returned, % used. The stores
  manager's row controls (edit, delete with its confirmation from M22) take their own line (`STACK_FULL`).
- The header is `STACK_THEAD_STICKY`; each sortable header is `SortableTh role="columnheader"`. Every cell keeps its
  text (e2e `m3a-flow.spec.ts` reads `plan-row` cells 0 and 2 at desktop: block and planned).

- [ ] **Step 1: Failing tests.** `sorts plan lines by remaining and marks the header` (aria-sort ascending, first row
  is the smallest remaining); `sorts items by their name in the reader's language` (ar fixture names);
  `changing the project clears the sort`; `a row's edit and delete still work after sorting` (edit the second line
  after a sort and assert the PATCH targets that line's id); `each row labels planned, actual and remaining for the
  card view`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/routes/Plan.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; root `pnpm lint`, root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/routes/Plan.tsx apps/web/src/routes/Plan.test.tsx && git commit -m "feat(web): the plan sorts by column, sticks its header and stacks on phones (M23 T4)"`

### Task 5: Item card ledger and import history as cards on phones, sticky headers

**Closes:** 01 "On mobile, tables become cards with the 3 to 4 most important fields" and 02 "Mobile card view keeps
label/value pairs readable by screen readers" (with Tasks 3 and 4; the owner's screen-reader pass stays on its own
line); 01 "Sortable columns, sticky header, numeric columns aligned to the end (right in LTR, left in RTL)" (with
Tasks 2 to 4: sorting where the list is whole, per Ruling 4; sticky everywhere a long table is).

**Files:**
- Modify: `apps/web/src/components/CardTable.tsx`, `apps/web/src/components/imports/ImportHistory.tsx`
- Test: `apps/web/src/components/CardTable.test.tsx`, `apps/web/src/routes/ItemCard.test.tsx`,
  `apps/web/src/routes/Imports.test.tsx`

**Interfaces:**
- Consumes: Task 1 (`TableWrap sticky`); Task 3 (`STACK_*`, `STACK_THEAD_STICKY`, `STACK_LABEL`, `cellLabel`).
- Produces: nothing for other tasks.

Card contents:
- **Item card ledger (`CardTable`):** date, type (the badge column with its voided, not-counted, negative and
  price-pending badges, the void reason and the transfer link, as today), the quantity (one cell below `sm`, labelled
  `movements:card.in` or `movements:card.out` by direction; the empty other column is `STACK_HIDE`), running quantity.
  `STACK_HIDE`: project, place, unit cost, total, running value. The actions cell takes its own line (`STACK_FULL`).
  The price form row and the void dialog are unchanged. Keep `data-testid="running-qty"`, `"running-value"`,
  `"row-actions"`, `data-cell="qty"` and `FIRST_PENDING_ROW_ID`.
- **Import history:** kind, file, status, date; `STACK_HIDE`: project, rows, who. The Open button takes its own line.
- Both: `STACK_THEAD_STICKY` and `TableWrap sticky`. Every cell keeps its text: `m1-flow.spec.ts` asserts the first
  ledger cell equals the day at 360 px and reads `running-qty`; `m2-flow` and `m3a-flow` read `[data-cell="qty"]` with
  `toHaveText`, a whole-text match, so the label must stay generated content (Task 3).

- [ ] **Step 1: Failing tests.**
  - `CardTable.test.tsx`: `a ledger row keeps table roles and labels date, type, quantity and running quantity for the
    card view`; `an issue's card shows its quantity under Out, a receipt's under In`; `the card leaves cost and value
    to wider screens`; existing voided-row tests stay green.
  - `ItemCard.test.tsx`: existing ledger and price tests stay green (the anchor row id, the pending notice's link).
  - `Imports.test.tsx`: `each history row labels its kind, file, status and date for the card view`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/components/CardTable.test.tsx src/routes/ItemCard.test.tsx src/routes/Imports.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; root `pnpm lint`, root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/components/CardTable.tsx apps/web/src/components/imports/ImportHistory.tsx apps/web/src/components/CardTable.test.tsx apps/web/src/routes/ItemCard.test.tsx apps/web/src/routes/Imports.test.tsx && git commit -m "feat(web): the item card ledger and import history stack on phones; sticky headers (M23 T5)"`

**E2E note:** `e2e/a11y.spec.ts` "item card with a voided row" reads the ledger at desktop through `tableRegion()`;
`e2e/m1-flow.spec.ts` reads `running-qty` and the first cell's day at 360 px, and checks the Project `columnheader`
is visible (the `sr-only` header row keeps a 1 px box, which Playwright counts as visible). They keep working because
the test ids, the roles and every cell's text stay. Before committing, grep `e2e/` for `getByRole('cell')` with
`.nth(` on these tables: a `STACK_HIDE` cell is `display:none` below `sm` and drops out of Playwright's role query, so
an index read at a phone width would shift (none known: `m3a-flow`'s plan read runs at desktop).

### Task 6: Kit: filter chips, persisted filters, date range with presets

**Closes:** nothing alone (shared pieces for Tasks 7 to 9).

**Files:**
- Create: `apps/web/src/components/ui/FilterChips.tsx`, `apps/web/src/components/ui/DateRangeFields.tsx`,
  `apps/web/src/components/usePersistedFilters.ts`
- Modify: `apps/web/src/offline/localUserState.ts`, `apps/web/src/locales/{en,ar}/common.json`
- Test: `apps/web/src/components/ui/FilterChips.test.tsx`, `apps/web/src/components/ui/DateRangeFields.test.tsx`,
  `apps/web/src/components/usePersistedFilters.test.tsx` (all create)

**Interfaces:**
- Consumes: `useSearchParams` (react-router-dom); `useAuth()` (`auth/AuthProvider.tsx`, for `session.user.id`);
  `useCompanyTimeZone()` (`auth/AuthProvider.tsx`); `dayInZone`, `addDays` (`@raseed/shared`, as `Reports.tsx` uses
  them); `Field`, `Input`, `SelectField` (`components/ui/`); `LOCAL_USER_PREFIX` and `clearLocalUserState`
  (`offline/localUserState.ts`).
- Produces:
  - `LOCAL_USER_PREFIX.filters = 'raseed.filters.'` (so `clearLocalUserState` removes them at every sign-out).
  - `usePersistedFilters<K extends string>(screen: string, keys: readonly K[], options?: { enabled?: boolean }):
    { values: Record<K, string | null>; set(key: K, value: string | null): void; setMany(next: Partial<Record<K,
    string | null>>, options?: { drop?: readonly string[] }): void }`.
    - `keys` are the **persisted** keys only. A screen's other address keys (dates, `sort`, `dir`) are read and written
      with `useSearchParams` as today, or dropped through `setMany`'s `drop` in the same write (two
      `setSearchParams` updaters in one tick do not queue, so a report change must clear `sort` and `dir` in the one
      call that sets `report`).
    - The address is the source of truth: `values[k]` is `params.get(k)` (`null` when absent; `''` when present and
      empty).
    - **Restore is synchronous:** on the first render with a session, if `enabled !== false` and the address holds
      none of `keys`, `values` already holds the stored record (`raseed.filters.<userId>.<screen>`, JSON
      `Record<K, string>`), read in a `useState` initialiser, so the screen's first request already carries them; an
      effect then writes them into the address once (`replace: true`). A stored value that is not a string or is over
      200 characters is dropped; a key not in `keys` is ignored.
    - `set` / `setMany` write the address (`replace: true`; `null` deletes the key), keep any other keys, and, when
      enabled, store the present `keys` as JSON. Storage errors are swallowed.
    - `enabled: false` neither restores nor stores (offline).
  - `FilterChips({ label, chips, emptyFocusId, onClearAll }: { label: string; chips: { key: string; label: string;
    value: string; onRemove: () => void }[]; emptyFocusId: string; onClearAll?: () => void })`: nothing when `chips` is
    empty; else a `<ul aria-label={label}>` of buttons showing `{label}: <bdi>{value}</bdi>` and an `aria-hidden` `X`
    icon, each named `common:filters.remove` ("Remove filter {{label}}: {{value}}"). After a removal, focus goes to the
    next chip's button, else the previous, else `document.getElementById(emptyFocusId)`. A "Clear all"
    (`common:filters.clearAll`) button follows when there are two chips or more and `onClearAll` is given. Chip colours
    from existing tokens (`bg-brand-50 text-brand-700`, border `border-brand-200`); `contrast.test.ts` decides.
  - `type RangePreset = 'last7' | 'last30' | 'last90' | 'thisMonth' | 'custom' | 'all'`;
    `presetRange(preset: Exclude<RangePreset, 'custom' | 'all'>, today: string): { from: string; to: string }`
    (`last7` = today − 6 to today, `last30` = today − 29, `last90` = today − 89, `thisMonth` = the 1st to today);
    `presetOf(from: string, to: string, today: string, allowAll: boolean): RangePreset`.
  - `DateRangeFields({ idPrefix, from, to, onChange, fromLabel, toLabel, allowAll = false }: { idPrefix: string;
    from: string; to: string; onChange: (range: { from: string; to: string }) => void; fromLabel: string; toLabel:
    string; allowAll?: boolean })`: a preset `SelectField` (`${idPrefix}-preset`, label `common:range.label`
    "Period") whose value is `presetOf(...)` (no state of its own), then the two date `Input`s with ids
    `${idPrefix}-from` and `${idPrefix}-to`, the given labels, `ltr`, `max`/`min` bound to each other as today. A
    preset calls `onChange` once with both days (one address write). "All dates" sends `{ from: '', to: '' }`. Today
    is `dayInZone(new Date(), useCompanyTimeZone())`.
  - Copy (`common.json`): `filters.label` ("Active filters"), `filters.remove`, `filters.clearAll`, `range.label`,
    `range.last7`, `range.last30`, `range.last90`, `range.thisMonth`, `range.custom`, `range.all`,
    `range.chip` ("{{from}} to {{to}}"), `range.from` / `range.to` for an open end ("From {{from}}", "Until {{to}}").

- [ ] **Step 1: Failing tests.**
  - `usePersistedFilters.test.tsx` (`MemoryRouter` with a location probe; `beforeEach(() => localStorage.clear())`):
    `restores stored filters when the address has none`; `the first render already holds the restored filters`
    (a probe component records `values` on its first render); `the address beats stored filters (a deep link)` (address
    `?status=X`, stored `{ status: 'Y' }` → `X`, and storage is not read into the address); `stores per user and per
    screen` (user B and another screen see nothing of user A's); `keeps other address keys when setting` (`sort`
    survives); `setMany drops the given keys in the same write` (`sort` and `dir` gone, `report` set, one history
    entry replaced); `a cleared value stays an empty key`; `does nothing when disabled` (no restore, no write);
    `drops a stored value that is not a string or is too long`; `sign-out clears stored filters`
    (`clearLocalUserState()` removes `raseed.filters.*`).
  - `FilterChips.test.tsx`: `renders nothing without chips`; `a chip's accessible name says what it removes`;
    `a chip's accessible name is Arabic` (after `setLocale('ar')`); `removing a chip moves focus to the next chip`;
    `removing the last chip moves focus to the empty-focus target`; `clear all appears from two chips`.
  - `DateRangeFields.test.tsx` (fake timers, company zone `Africa/Nairobi`): `derives the preset from the dates`;
    `Last 7 days counts company days, not device days` (system time `2026-12-18T20:30:00Z`, which is 23:30 on the
    18th in Nairobi: from `2026-12-12`, to `2026-12-18`; and `2026-12-18T21:30:00Z`, 00:30 on the 19th: from
    `2026-12-13`, to `2026-12-19`); `This month starts on the 1st`; `a preset writes both days in one change`
    (`onChange` called once); `custom shows when the dates match no preset`; `All dates only when allowed`; `keeps the
    given labels and ids` (`getByLabelText('From')` has id `x-from`).
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/components/usePersistedFilters.test.tsx src/components/ui/FilterChips.test.tsx src/components/ui/DateRangeFields.test.tsx` → FAIL.
- [ ] **Step 3: Implement** as in Produces.
- [ ] **Step 4: Run** → PASS; also `src/offline/session.test.ts` (it exercises `clearLocalUserState`); root `pnpm lint`,
  root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/components/ui/FilterChips.tsx apps/web/src/components/ui/DateRangeFields.tsx apps/web/src/components/usePersistedFilters.ts apps/web/src/offline/localUserState.ts apps/web/src/components/ui/FilterChips.test.tsx apps/web/src/components/ui/DateRangeFields.test.tsx apps/web/src/components/usePersistedFilters.test.tsx apps/web/src/locales/en/common.json apps/web/src/locales/ar/common.json && git commit -m "feat(web): filter chips, per-user persisted filters and a date range with presets in the kit (M23 T6)"`

### Task 7: Reports and the item card: date presets and chips; reports remember their filters

**Closes:** part of 01 "Filters persist per user per screen and are visible as removable chips" (closes with Task 8).

**Files:**
- Modify: `apps/web/src/routes/Reports.tsx`, `apps/web/src/routes/ItemCard.tsx`
- Test: `apps/web/src/routes/Reports.test.tsx`, `apps/web/src/routes/ItemCard.test.tsx`

**Interfaces:**
- Consumes: Task 6 (`usePersistedFilters`, `FilterChips`, `DateRangeFields`); Task 2's `sort`/`dir` keys (not
  persisted; a report change still deletes them).
- Produces: nothing for other tasks.

Rules:
- **Reports:** `usePersistedFilters('reports', ['report', 'projectId'])` replaces `setParam`'s writes for those two;
  a report change is `setMany({ report }, { drop: ['sort', 'dir'] })`. Dates stay address-only (Ruling 8), written as
  today. The reading rules stay (a report the role may not run opens the first it may; a scoped role's `projectId` is never
  read from the address; `has('to')` keeps a cleared day). The period fields become `DateRangeFields idPrefix="report"`
  with the existing labels `reports:from` / `reports:to`, so ids `report-from` / `report-to` are unchanged. Chips:
  the project (company-wide roles, when one is chosen; removing it is "all projects") and the period when it differs
  from the default 30 days (removing it deletes `from` and `to`, which falls back to the default). The report itself
  is not a chip. `emptyFocusId="report-id"`.
- **Item card:** `DateRangeFields idPrefix="card" allowAll` with `movements:card.from` / `card.to`; chips for the
  project (only when it differs from the scope the card opens on) and the dates; nothing persisted (Ruling 8). The
  card's `setFilter` keeps writing the address as today. `emptyFocusId="card-project"` when the select is shown, else
  `card-from`.

- [ ] **Step 1: Failing tests** (`beforeEach(() => localStorage.clear())` in `Reports.test.tsx`).
  - Reports: `opening Reports from the navigation restores the last report and project, and asks once` (one
    `getReport` call, already for the stored report); `dates are not restored: the default 30 days apply`; `a link's
    report wins over the stored one`; `a scoped role's stored project is never sent` (stored `projectId` of another project → the
    request still names the home project); `the period chip removes the window and goes back to the last 30 days`;
    `the project chip goes back to all projects`; `Last 7 days writes from and to in one change`; existing deep-link
    and period tests stay green.
  - Item card: `the preset select sets the window`; `All dates clears both days`; `a date chip clears the window`;
    `the card stores nothing` (`localStorage` has no `raseed.filters.` key after a filter change).
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/routes/Reports.test.tsx src/routes/ItemCard.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; root `pnpm lint`, root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/routes/Reports.tsx apps/web/src/routes/ItemCard.tsx apps/web/src/routes/Reports.test.tsx apps/web/src/routes/ItemCard.test.tsx && git commit -m "feat(web): date presets and filter chips on reports and the item card; reports remember their filters (M23 T7)"`

### Task 8: Transfers and the audit log: persisted filters and chips

**Closes:** 01 "Filters persist per user per screen and are visible as removable chips" (with Task 7).

**Files:**
- Modify: `apps/web/src/routes/Transfers.tsx`, `apps/web/src/routes/AuditLog.tsx`
- Test: `apps/web/src/routes/Transfers.test.tsx`, `apps/web/src/routes/AuditLog.test.tsx`

**Interfaces:**
- Consumes: Task 6 (`usePersistedFilters`, `FilterChips`, `DateRangeFields`); `useCacheRead()` (`offline/cache.ts`,
  its `offline` flag), `URL_STATUS` and `cachedIncoming` (already in `Transfers.tsx`).
- Produces: nothing for other tasks.

Rules:
- **Transfers:** `usePersistedFilters('transfers', ['tab', 'status', 'projectId'], { enabled: !offline })`. `tab` moves
  fully into the address (`all | incoming | outgoing`; anything else falls back to the role default as today, and the
  installed app's `?tab=incoming` shortcut still works); `projectId` moves from component state into the address. The
  status read keeps `URL_STATUS` and its own-keys check. Offline: no tabs, no filters, no chips, the cached incoming
  list (as today), and nothing stored. Chips: status and project (company-wide roles); the direction is the segmented
  control, not a chip. `emptyFocusId`: the status select's id.
- **Audit log:** filters move from `useState` into the address: `usePersistedFilters('audit', ['entity', 'action'])`
  for those two, and `from` / `to` through `useSearchParams` (address-only, Ruling 8); the dates become `DateRangeFields idPrefix="audit" allowAll` with the existing labels (ids `audit-from` /
  `audit-to` unchanged). Chips for each set filter (the action chip shows its translated label). The empty state's
  "Clear filters" is one `setMany({ entity: null, action: null }, { drop: ['from', 'to'] })`. Latest-wins (`latest` ref) is unchanged.

- [ ] **Step 1: Failing tests** (`beforeEach(() => localStorage.clear())`).
  - Transfers: `restores the last direction, status and project online, and asks once`; `?status=IN_TRANSIT beats the stored status`;
    `?tab=incoming from the installed shortcut still opens incoming`; `offline shows the cached incoming list and
    stores nothing` (with a stored status of CANCELLED, offline lists the cached rows and `localStorage` is unchanged);
    `removing the status chip lists every status` (request has no `status`).
  - Audit log: `filters live in the address` (typing an entity writes `?entity=`); `restores the last entity and
    action, not the dates`;
    `a chip removes its filter and the list is read again`; `Clear filters clears the address and the stored record`;
    `the dates use the presets, with All dates`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/routes/Transfers.test.tsx src/routes/AuditLog.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS (the existing offline, segmented-control and latest-answer tests too); root `pnpm lint`,
  root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/routes/Transfers.tsx apps/web/src/routes/AuditLog.tsx apps/web/src/routes/Transfers.test.tsx apps/web/src/routes/AuditLog.test.tsx && git commit -m "feat(web): transfers and the audit log remember their filters and show them as chips (M23 T8)"`

**E2E note:** `e2e/m2-flow.spec.ts` opens Transfers from the nav as a storekeeper and then as a stores manager. A
stored filter cannot cross users (the key holds the user id) and sign-out clears it, so no spec should change; a spec
that opens `/transfers?status=…` keeps its filter because the address wins. Implementer check: grep `e2e/` for
`/transfers` and confirm no spec relies on the project filter being forgotten between two visits by one user.

### Task 9: A date range on the dashboard's movers (API and web)

**Closes:** 01 "Date range control with sensible default".

**Files:**
- Modify: `packages/shared/src/schemas/report.ts` (query schema; `DashboardResponse` gains the window),
  `apps/api/src/dashboard/dashboard.controller.ts`, `apps/api/src/dashboard/dashboard.service.ts`,
  `apps/web/src/api/queries.ts`, `apps/web/src/routes/Dashboard.tsx`, `apps/web/src/locales/{en,ar}/common.json`,
  `docs/API-CHANGELOG.md`
- Test: `packages/shared/src/schemas/report.test.ts` (implementer check: the existing test file for `report.ts`;
  create beside it if none), `apps/api/test/dashboard.e2e-spec.ts`, `apps/web/src/routes/Dashboard.test.tsx`

**Interfaces:**
- Consumes: `calendarDay` (`packages/shared/src/schemas/movement.ts`, as `reportQueryShape` uses it); the
  `fromNotAfterTo` rule in `report.ts`; `ZodValidationPipe` (`apps/api/src/common/pipes/zod-validation.pipe.ts`);
  `zonedDayBounds`, `addDays`, `dayInZone`, `DASHBOARD_MOVER_DAYS` (`@raseed/shared`, as the service uses them);
  Task 6's `DateRangeFields`.
- Produces:
  - `dashboardQuerySchema`: `{ from?: calendarDay, to?: calendarDay }`, refined so both or neither are sent (issue on
    the missing one's path) and `from <= to` (`FROM_AFTER_TO`). `type DashboardQuery = z.infer<...>`.
  - `DashboardResponse` gains `moversFrom: string` and `moversTo: string` (company days). Additive (the web types this
    answer with an interface and does not parse it strictly).
  - `DashboardController.get(@Query(new ZodValidationPipe(dashboardQuerySchema)) query: DashboardQuery)`;
    `DashboardService.get(query: DashboardQuery = {})`: with no query the window is today − (`DASHBOARD_MOVER_DAYS` −
    1) to today, exactly as now; with one, `start = zonedDayBounds(from, tz).start`, `end = zonedDayBounds(to,
    tz).end`. Only the movers use it. Roles unchanged (`MANAGEMENT`, `STORES_MANAGER`).
  - `api.getDashboard(params: DashboardQuery = {})` (`qs({ ...params })`).
  - Dashboard: the range is in the address (`?from=&to=`), read with `useSearchParams` (not persisted, Ruling 10);
    `DateRangeFields idPrefix="dashboard"` above the movers cards, labelled `common:dashboard.from` / `.to`; the
    caption reads `common:dashboard.moversRange` ("Issued from {{from}} to {{to}}") from the answer's
    `moversFrom`/`moversTo`, or the old `moversCaption` when they are absent (an older API); `MOVERS_LINK` adds
    `&from=&to=` from the answer's window. A range change reads the dashboard again with latest-wins.

- [ ] **Step 1: Failing tests.**
  - Shared: `the dashboard query takes both days or neither`; `refuses from after to`; `an empty query is valid`.
  - API e2e (`dashboard.e2e-spec.ts`; the existing seed helpers): `with no query the movers cover the last 30 days and
    the answer says so` (`moversFrom`, `moversTo`); `with from and to the movers count only issues in that window` (an
    issue 40 days back is absent by default and present with `from` 45 days back); `an issue at 23:59 company time on
    the to day is counted`; `from without to is 422 VALIDATION_FAILED on to` and `from after to is 422` (each body
    through `apiErrorSchema`); `a scoped role is still refused` (existing 403 test stays).
  - Web: `asks for the chosen window and labels the movers with the window the server answers`; `the movers report
    link carries the window`; `an older answer without the window keeps the 30-day caption`; `a preset reads the
    dashboard again`; existing `every figure links to its report` stays green.
- [ ] **Step 2: Run** `pnpm --filter @raseed/shared exec vitest run src/schemas/report.test.ts` and
  `pnpm --filter @raseed/web exec vitest run src/routes/Dashboard.test.tsx` → FAIL. (The API e2e runs in CI only.)
- [ ] **Step 3: Implement**, and add a `docs/API-CHANGELOG.md` entry under a new M23 heading: "`GET /dashboard`
  accepts optional `from` and `to` (company days, both or neither) for the movers window; the answer gains
  `moversFrom` and `moversTo`. Additive; no `CLIENT_LEVEL` change."
- [ ] **Step 4: Run** the two commands → PASS; root `pnpm lint`, root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add packages/shared/src/schemas/report.ts packages/shared/src/schemas/report.test.ts apps/api/src/dashboard/dashboard.controller.ts apps/api/src/dashboard/dashboard.service.ts apps/api/test/dashboard.e2e-spec.ts apps/web/src/api/queries.ts apps/web/src/routes/Dashboard.tsx apps/web/src/routes/Dashboard.test.tsx apps/web/src/locales/en/common.json apps/web/src/locales/ar/common.json docs/API-CHANGELOG.md && git commit -m "feat: a date range for the dashboard's movers, opt-in on GET /dashboard (M23 T9)"`

### Task 10: Import history pages (API and web)

**Closes:** 01 "Pagination or virtualization for long lists (see checklist 03)" and 03 "Paginated or cursor-based
fetching for lists": imports paged; users, projects and alerts `Amended (D-192)` per Ruling 11 (Task 15 writes the
notes).

**Files:**
- Modify: `packages/shared/src/schemas/responses.ts` (or `packages/shared/src/imports/issues.ts` if importing
  `importJobListItemSchema` into `responses.ts` makes a cycle; implementer check), `apps/api/src/imports/
  imports.controller.ts`, `apps/api/src/imports/imports.service.ts`, `apps/web/src/api/queries.ts`,
  `apps/web/src/routes/Imports.tsx`, `apps/web/src/locales/{en,ar}/imports.json`, `docs/API-CHANGELOG.md`
- Test: `apps/api/test/imports-upload.e2e-spec.ts` (it already reads `GET /imports` as two tenants),
  `apps/web/src/routes/Imports.test.tsx`

**Interfaces:**
- Consumes: `pageQuerySchema`, `pageSize`, `PageQuery`, `nextCursorSchema` (`packages/shared/src/schemas/paging.ts`);
  `importJobListItemSchema` (`packages/shared/src/imports/issues.ts`); `encodeCursor` / `decodeCursor`
  (`apps/api/src/audit/audit.service.ts`, the `(at, id)` cursor that `platform.service.ts` already reuses);
  `PageParams` (`apps/web/src/api/queries.ts`).
- Produces:
  - `importJobPageSchema = z.object({ imports: z.array(importJobListItemSchema), nextCursor: nextCursorSchema
    }).strict()`; `type ImportJobPage`.
  - `ImportsController.list(@Query(new ZodValidationPipe(pageQuerySchema)) query: PageQuery)`;
    `ImportsService.list(query: PageQuery = {}): Promise<ImportJobListItem[] | ImportJobPage>`. With neither key
    (`pageSize(query) === null`) the answer is today's, byte for byte (the 50 newest, bare array). With either, a
    keyset page in the same order `(createdAt DESC, id DESC)`, `take: size + 1`, after the cursor
    `{ createdAt < at } OR { createdAt = at AND id < id }`; the severity counts query runs for the page's ids only, as
    now. A malformed cursor is 422 `VALIDATION_FAILED` on `cursor` (the decoder's own refusal). On `this.prisma.db`
    (RLS).
  - `api.listImportPage(params: PageParams): Promise<ImportJobPage>`: reads a bare array (an API from before this
    change) as `{ imports: array, nextCursor: null }`.
  - `Imports.tsx`: history loads `limit: 50`; a "Load more" button (`imports:history.loadMore`) appends with the
    cursor, `loading` while it runs; a commit or undo reloads the first page (as `loadHistory` does now).

- [ ] **Step 1: Failing tests.**
  - API e2e: `pages import history with limit and cursor, newest first, every job once` (create 3 jobs, `limit=2`,
    then the cursor: 2 + 1, no repeats, `nextCursor` null at the end; each page parsed with `importJobPageSchema`);
    `with neither key the answer is the bare array as before`; `a forged cursor is 422 VALIDATION_FAILED on cursor`
    (body through `apiErrorSchema`); `another company's jobs never appear on a page` (tenant B pages, sees none of
    A's); `limit=101 is 422`.
  - Web: `loads the next page of history and appends it`; `an older API's bare array is one last page` (no Load more
    button); `a commit reloads the first page`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/routes/Imports.test.tsx` → FAIL. (API e2e in CI.)
- [ ] **Step 3: Implement**, with a `docs/API-CHANGELOG.md` entry: "`GET /imports` accepts the opt-in `limit` and
  `cursor` (D-129); with either it answers `{ imports, nextCursor }`, newest first; with neither, the bare array of
  the 50 newest as before. Additive."
- [ ] **Step 4: Run** → PASS; root `pnpm lint`, root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add packages/shared/src/schemas/responses.ts apps/api/src/imports/imports.controller.ts apps/api/src/imports/imports.service.ts apps/api/test/imports-upload.e2e-spec.ts apps/web/src/api/queries.ts apps/web/src/routes/Imports.tsx apps/web/src/routes/Imports.test.tsx apps/web/src/locales/en/imports.json apps/web/src/locales/ar/imports.json docs/API-CHANGELOG.md && git commit -m "feat: import history pages with an opt-in cursor (M23 T10)"`
  (swap `responses.ts` for `imports/issues.ts` if that is where the schema went).

### Task 11: Bottom navigation on phones

**Closes:** 01 "Bottom navigation on mobile for the top 4 storekeeper actions; sidebar on desktop".

**Files:**
- Create: `apps/web/src/components/shell/BottomNav.tsx`
- Modify: `apps/web/src/components/shell/AppShell.tsx`, `apps/web/src/components/AppNav.tsx` (export the alerts
  count badge it renders, so both navs share it), `apps/web/src/routes/MovementEntry.tsx` (the submit bar's `bottom-0`
  class only), `apps/web/src/index.css`, `apps/web/src/locales/{en,ar}/common.json`
- Test: `apps/web/src/components/shell/BottomNav.test.tsx` (create), `apps/web/src/components/shell/AppShell.test.tsx`,
  `apps/web/src/components/AppNav.test.tsx`, `apps/web/src/routes/Billing.test.tsx` (its
  `findByRole('link', { name: 'Dashboard' })` now meets two links: the sidebar's and the bar's; scope it to
  `getByRole('navigation', { name: 'Main navigation' })`)

**Unit-test fallout (jsdom applies no CSS, so `lg:hidden` hides nothing there):** every test that renders `AppShell`
with a session now sees the bar's four links beside the sidebar's. A grep on 2026-12-19
(`grep -rnE "(get|find|query)(All)?ByRole\('link', \{ name: '(Items|Alerts|Transfers|Reports|Dashboard|Record movement)'" apps/web/src`)
found one single-match query that breaks, `Billing.test.tsx` (above). The others take `[0]` of `getAllByRole`
(`App.test.tsx`, `MovementEntry.test.tsx` ×5, `SyncIssues.test.tsx`), and the sidebar comes first in the DOM, so they
still click the sidebar's link: render the bar **after** the content column so that stays true. Re-run the grep
before committing and fix any new single-match hit the same way.

**Interfaces:**
- Consumes: `NAV_ENTRIES` and `NavEntry` (`components/AppNav.tsx`); `useKnownAlertCounts` (`auth/alertStore.ts`) and
  `totalOf` (`components/alertSeverity.ts`), as `AppNavLinks` uses them; `useAuth()`; `NavLink` (react-router-dom).
- Produces:
  - `AlertsCountBadge({ counts, testId }: { counts: AlertCounts; testId: string })` exported from `AppNav.tsx`: the
    markup `AppNavLinks` renders today (number `aria-hidden`, the words in `sr-only`, two phrases joined by
    `nav.listSeparator`). The sidebar keeps `testId="alerts-count"`; the bottom bar uses `"bottom-nav-alerts-count"`.
  - `BOTTOM_NAV: Record<RoleValue, readonly string[]>` in `BottomNav.tsx`: STOREKEEPER `['/movements/new',
    '/transfers', '/items', '/alerts']`; STORES_MANAGER `['/', '/movements/new', '/items', '/alerts']`; MANAGEMENT
    `['/', '/reports', '/items', '/alerts']`; ACCOUNTANT `['/reports', '/items', '/transfers', '/alerts']`. Each path
    is looked up in `NAV_ENTRIES` for its `labelKey` and `icon`; a unit test fails if one is missing.
  - `BottomNav({ hidden }: { hidden: boolean })`: `<nav aria-label={t('nav.bottomLabel')} className="bottom-nav fixed
    inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white lg:hidden">`, four `NavLink`s in a row (icon above a
    `text-xs` label, `min-h-14`, active: `text-brand-700 font-semibold`, `aria-current="page"` from `NavLink`,
    `end` for `/`). With `hidden` it carries `aria-hidden="true"` and `inert` (React 18.3 types have no boolean
    `inert`: spread `{ inert: '' } as Record<string, string>` and pin the attribute in a test). Renders nothing
    without a session.
  - `AppShell`: renders `<BottomNav hidden={drawerOpen} />` after the content column; removes the top bar's
    `topbar-record-movement` link (the bottom bar has it); the content column gets `bottom-nav-space`.
  - `index.css` (below `lg`, `@media (max-width: 1023.98px)`): `:root { --bottom-nav: calc(3.5rem +
    env(safe-area-inset-bottom, 0px)); }`; `.bottom-nav { padding-block-end: env(safe-area-inset-bottom, 0px); }`;
    `.bottom-nav-space { padding-block-end: var(--bottom-nav); }`; `html { scroll-padding-block-end:
    var(--bottom-nav); }` (a focused control is scrolled above the bar). **No focus-dependent rule** (Ruling 2): the
    bar and the variable never change with focus. Movement entry (below `sm`): `.entry-submit-bar { inset-block-end:
    var(--bottom-nav, 0px); padding-block-end: 0.75rem; }` (the bar below it already clears the home indicator), and
    `html:has(.entry-form) { scroll-padding-block-end: calc(7rem + var(--bottom-nav, env(safe-area-inset-bottom,
    0px))); }`. The `bottom-0` class in `MovementEntry.tsx` goes (the inset lives in the CSS rule alone, so no utility
    competes with it).
  - Copy: `nav.bottomLabel` ("Quick links" / «روابط سريعة»).

- [ ] **Step 1: Failing tests.**
  - `BottomNav.test.tsx`: `each role gets its four links` (`it.each` over the four roles: names in order);
    `every bottom path is a nav entry`; `the alerts link carries the open count in its name`; `marks the current page`
    (`aria-current="page"` on `/items` at `/items`); `is hidden from assistive tech while the drawer is open`
    (`aria-hidden="true"` and `inert`); `renders nothing signed out`.
  - `AppShell.test.tsx`: replace the two `topbar-record-movement` tests with `the top bar has no record link of its
    own` and `a storekeeper's bottom bar holds Record movement`; `opening the drawer hides the bottom bar from
    assistive tech`; `the bottom bar has its own name, not Main navigation` (`getByRole('navigation', { name: 'Quick
    links' })`, and `Main navigation` still resolves to one).
  - `AppNav.test.tsx`: `AlertsCountBadge` keeps the sidebar's accessible text (the existing assertions, now through
    the export).
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/components/shell/BottomNav.test.tsx src/components/shell/AppShell.test.tsx src/components/AppNav.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; also `src/App.test.tsx`, `src/routes/Billing.test.tsx`, `src/routes/MovementEntry.test.tsx`,
  `src/routes/SyncIssues.test.tsx` and `src/pwa/pwaConfig.test.ts` (no `100vh`, dvh rule) → PASS; root `pnpm lint`,
  root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/components/shell/BottomNav.tsx apps/web/src/components/shell/BottomNav.test.tsx apps/web/src/components/shell/AppShell.tsx apps/web/src/components/shell/AppShell.test.tsx apps/web/src/components/AppNav.tsx apps/web/src/components/AppNav.test.tsx apps/web/src/routes/MovementEntry.tsx apps/web/src/routes/Billing.test.tsx apps/web/src/index.css apps/web/src/locales/en/common.json apps/web/src/locales/ar/common.json && git commit -m "feat(web): bottom navigation on phones, four links per role (M23 T11)"`

**E2E checks (CI proves them; read each before pushing):**
- `e2e/m1-flow.spec.ts` at 360 px: `getByRole('link', { name: common.nav.movements })` must now find exactly the
  bottom bar's link (sidebar `display:none`, drawer closed, top-bar link gone). `goTo()` opens the drawer, so the bar is
  `aria-hidden` and the drawer's link is the only match. The sticky-bar geometry step parks the date field at the foot
  of the screen and expects focus to scroll it above `.entry-submit-bar`; the scroll padding now covers the submit bar
  plus the bottom bar, so the expectation holds. `enterMovement` fills fields and clicks Submit: nothing moves on that
  blur (Ruling 2).
- `e2e/a11y.spec.ts` phone checks (axe at 320 px, "no sideways scroll", the drawer at 375 px) and
  `e2e/keyboard-only.spec.ts` (desktop, `Main navigation`) need no edit; if axe flags the fixed bar overlapping
  content, fix the spacing class, not the spec.
- `m1-flow` and `m8-partner-feedback`'s `getByRole('navigation')` count 0 on the forced password change: `AuthScreen`,
  no `AppShell`, so still 0.

### Task 12: ItemForm: specific messages on blur and submit

**Closes:** 01 "Inline validation on blur with specific, translated messages".

**Files:**
- Modify: `apps/web/src/auth/formErrors.ts`, `apps/web/src/routes/ItemForm.tsx`,
  `apps/web/src/locales/{en,ar}/catalog.json`
- Test: `apps/web/src/routes/ItemForm.test.tsx`, `apps/web/src/components/CategoryPanel.test.tsx`

**Interfaces:**
- Consumes: `itemFieldErrors`, `ShownField`, `ServerField` (`auth/formErrors.ts`); `createItemSchema` /
  `updateItemSchema` (`packages/shared/src/schemas/catalog.ts`: `code` 1 to 50, `unit` 1 to 30, names up to 120,
  `categoryId` uuid, `minQty` `decimalString(QTY_DP)` with `QTY_DP = 3`).
- Produces: `itemFieldErrors(fields: ServerField[], text: { names: string; generic: string; forIssue?: (field:
  ShownField, code: string) => string | undefined }): FieldErrors`: per field, `forIssue(field, code)` when it returns
  text, else `generic`; the names pair rule is unchanged. `CategoryPanel` (no `forIssue`) behaves as today.

Messages (`catalog:form.errors.*`, en and ar), keyed on field and zod issue code:

| Field | Code | en |
|---|---|---|
| `code` | `too_small` | Enter an item code. |
| `code` | `too_big` | An item code is at most 50 characters. |
| `nameEn`, `nameAr` | `too_big` | A name is at most 120 characters. |
| `categoryId` | any | Choose a category. |
| `unit` | `too_small` | Enter a unit, such as bag or m³. |
| `unit` | `too_big` | A unit is at most 30 characters. |
| `minQty` | any | Enter 0 or more, with at most 3 decimal places. |

The names pair keeps `catalog:form.namesRequired`; any other code falls back to the generic text. The same mapper
serves the blur and the submit and the server's 422 (`serverFields`), so they cannot drift.

- [ ] **Step 1: Failing tests** in `ItemForm.test.tsx`: `a blurred empty code says to enter an item code`; `a code over
  50 characters says the limit`; `a unit left empty says to enter a unit`; `a bad minimum says how many decimals`;
  `no category says to choose one, on submit`; `the server's 422 on unit shows the same specific text`
  (`details.fields: [{ path: 'unit', code: 'too_small' }]`); `the summary lists the specific messages`; `the Arabic
  text is used in Arabic`. `CategoryPanel.test.tsx`: existing tests stay green.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/routes/ItemForm.test.tsx src/components/CategoryPanel.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** In `ItemForm`, `errorText` gains `forIssue`. Implementer check: confirm each zod issue
  code by parsing a bad value with `createItemSchema.safeParse` in the test (the transform on `code` runs after
  `min`/`max`, so `too_small` and `too_big` are what reach `issues`).
- [ ] **Step 4: Run** → PASS; root `pnpm lint`, root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/auth/formErrors.ts apps/web/src/routes/ItemForm.tsx apps/web/src/routes/ItemForm.test.tsx apps/web/src/components/CategoryPanel.test.tsx apps/web/src/locales/en/catalog.json apps/web/src/locales/ar/catalog.json && git commit -m "feat(web): the item form says what is wrong with each field (M23 T12)"`

### Task 13: MovementEntry: an error summary; ErrorSummary keys and text-only entries

**Closes:** 02 "Errors announced and linked via `aria-describedby`; error summary on submit for long forms" (with
Task 14's id fixes).

**Files:**
- Modify: `apps/web/src/components/ui/ErrorSummary.tsx`, `apps/web/src/routes/MovementEntry.tsx`
- Test: `apps/web/src/components/ui/ErrorSummary.test.tsx`, `apps/web/src/routes/MovementEntry.test.tsx`

**Interfaces:**
- Consumes: `ErrorSummary` (`components/ui/ErrorSummary.tsx`); `MovementEntry`'s `FIELD_IDS`, `errorText`, `errors`,
  `refusedTags`, `customErrors` and the `focusInvalid` effect (all in `routes/MovementEntry.tsx`).
- Produces: `ErrorSummary` `errors: { fieldId?: string; message: string }[]`: an entry without `fieldId` renders as
  plain text (no link); `<li>` keys are `${index}-${fieldId ?? 'text'}` (never a collision). Task 14 relies on both.

Rules (MovementEntry):
- A failed submit (client `buildEntry` errors, server-mapped field errors, refused tags, custom-field issues) sets
  `summaryShown` and bumps a `submitCount` passed as `focusKey`; the summary renders at the top of the form
  (`id="movement-form-errors"`) and takes focus. The `focusInvalid` effect is removed (Ruling 12).
- Entries in form order: project, item, quantity, return reason, return note, direction, adjustment reason, price,
  expiry, date (one entry: `future` if set, else `date`), the tags in their field order, custom fields in definition
  order, change reason. Each text is the field's own error text (`errorText(key)`, the tag's refusal text, the custom
  field's reason), and each links to its control's id.
- The over-issue warning (D-097) is never an entry. Blur changes an entry's text only after a submit has shown the
  summary (the M22 forms' pattern); a clean form hides it.

- [ ] **Step 1: Failing tests.**
  - `ErrorSummary.test.tsx`: `an entry without a field id is text, not a link`; `two entries for one field id render
    both without a key warning` (spy on `console.error`).
  - `MovementEntry.test.tsx`: replace `on submit with errors focus moves to the first invalid field` with `on submit
    with errors the summary takes focus and links to the first invalid field`; add `each problem is listed in form
    order`; `a summary link focuses its field`; `the date's future and blank errors make one entry`; `a refused tag
    and a custom field error are listed`; `the over-issue warning is not in the summary`; `the summary uses the
    Arabic plural for two problems`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/components/ui/ErrorSummary.test.tsx src/routes/MovementEntry.test.tsx src/routes/MovementEntry.offline.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS (offline tests too); root `pnpm lint`, root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/components/ui/ErrorSummary.tsx apps/web/src/components/ui/ErrorSummary.test.tsx apps/web/src/routes/MovementEntry.tsx apps/web/src/routes/MovementEntry.test.tsx && git commit -m "feat(web): movement entry lists its problems in a summary (M23 T13)"`

**E2E check:** `grep -rn "entry.errors" e2e` before committing; a spec that expects focus on the first invalid field
after a failed submit needs the summary instead (none is known; `keyboard-only.spec.ts` checks headings).

### Task 14: TransferNew: destinations read in parallel; summary ids per line

**Closes:** 03 "No waterfalls: parallel requests for independent data"; with Task 13, 02 "Errors announced and linked
via `aria-describedby`; error summary on submit for long forms".

**Files:**
- Modify: `apps/web/src/components/ItemPicker.tsx`, `apps/web/src/routes/TransferNew.tsx`
- Test: `apps/web/src/components/ItemPicker.test.tsx`, `apps/web/src/routes/TransferNew.test.tsx`

**Interfaces:**
- Consumes: Task 13's `ErrorSummary` (optional `fieldId`, safe keys); the `prefetchRef` pattern in `routes/ItemCard.tsx`
  (a read started by the page, handed to the child and used once); `api.transferDestinations(fromProjectId)`
  (`api/queries.ts`); `session.user.homeProjectId`.
- Produces: `ItemPicker` gains `inputId?: string` (default `'movement-item'`, so `MovementEntry`, its tests and every
  e2e selector by label stay as they are).

Rules:
- **Parallel read:** `TransferNew` starts `api.transferDestinations(home)` in the same effect as `listProjects()` when
  the role is `STOREKEEPER` and `homeProjectId` is set, and passes `prefetched: { fromId: string; list:
  Promise<TransferProjectRef[]> } | null` to `DispatchForm`. `DispatchForm`'s destinations effect uses it once, when
  `fromId === prefetched.fromId` on its first run; any later `fromId` reads afresh. A retry (`attempt`) prefetches
  again. The page attaches a no-op `.catch` to the prefetched promise when it starts it (the form shows the failure
  through its own `.then(…, onError)`), so a list that fails first leaves no unhandled rejection. A stores manager's
  form is unchanged (the source needs the list).
- **Ids:** each `LineRow` passes `inputId={\`transfer-item-${line.key}\`}`; the summary's item entry for a line links
  to that id. A missing source for a storekeeper (`fixedSource`, no `transfer-from` select) is a text-only entry.
  `errors.lines === 'none'` links to the first line's first empty control (`transfer-item-<key>` when it has no item,
  else `transfer-qty-<key>`), never to `ADD_LINE_ID` (disabled while a line is empty).

- [ ] **Step 1: Failing tests.**
  - `ItemPicker.test.tsx`: `takes the input id it is given`; `defaults to movement-item`.
  - `TransferNew.test.tsx`: `a storekeeper's destinations are asked for before the project list answers` (hold
    `listProjects`; `transferDestinations` already called with the home id); `asks for the destinations once` (one call
    after the list answers); `a stores manager still waits for the source`; `two lines' item errors link to their own
    pickers` (two distinct ids; clicking the second link focuses line 2's input); `no two inputs share an id` (two
    empty lines: `document.querySelectorAll('#movement-item').length === 0` and the two line ids differ); `a failed
    project list with a failed prefetch raises no unhandled rejection`; `a
    storekeeper's missing source is listed without a link`; `no complete line links to the first line's item, never the
    disabled add button`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/components/ItemPicker.test.tsx src/routes/TransferNew.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; also `src/routes/MovementEntry.test.tsx` (the picker's default id); root `pnpm lint`,
  root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/components/ItemPicker.tsx apps/web/src/components/ItemPicker.test.tsx apps/web/src/routes/TransferNew.tsx apps/web/src/routes/TransferNew.test.tsx && git commit -m "fix(web): transfer destinations load with the project list; one id per line's picker (M23 T14)"`

**E2E check:** `e2e/m2-flow.spec.ts` fills the transfer line's picker by label (`arMovements.picker.label`, exact),
which follows the new id through `htmlFor`; `e2e/a11y.spec.ts` opens `/transfers/new`. No edit expected.

### Task 15: Checklist notes, D-192, the close-out, the handover

**Closes:** the documentation for every line above.

**Files:**
- Modify: `docs/raseed-checklists/01-product-ux-and-app-design.md`, `02-accessibility.md`, `03-frontend-performance.md`,
  `docs/raseed-checklists/00-AUDIT-2026-12-18.md` (the summary counts, if it keeps them; implementer check),
  `docs/DECISIONS.md` (D-192 at the top), `docs/AGENT-HANDOVER.md` §1 (where the build stands),
  `docs/runbooks/release-qa.md` ("M23 checks")
- Create: `docs/M23-CLOSEOUT.md`

Content:
- **Tick, with a dated M23 note naming the file, symbol and test** (D-190 part 1): 01 bottom navigation; 01 sortable
  columns, sticky header, end-aligned numbers; 01 filters persist and chips; 01 cards on mobile; 01 date range;
  01 inline validation on blur with specific messages; 02 sortable headers use `aria-sort`; 02 error summary on submit
  for long forms; 02 mobile card view keeps label/value pairs readable (explicit roles plus the generated `data-label`, Tasks 3 to 5;
  the owner's NVDA/TalkBack pass stays on its own `[owner]` line); 03 no waterfalls.
- **`Amended (D-192)`:** 01 pagination for long lists and 03 paginated fetching (imports paged; users, projects and
  alerts per Ruling 11).
- **Stays open:** 01 global search (M23-b, D-192 Ruling 3).
- **D-192:** the twelve rulings with alternative and cost, the two API changes, the premises found false.
- **`docs/M23-CLOSEOUT.md`** in `docs/M22-CLOSEOUT.md`'s shape: release position (two additive API changes, no
  migration, rollback drill: an older web on the new API sees today's answers; a newer web on an older API gets the
  dashboard's default window labelled by the old caption and the import history as one page), per-task table, E2E
  specs touched, deferred, gates (CI result left for the controller), owed to the owner, release notes.
- **Release QA, "M23 checks":** on an Android phone, movement entry with the bottom bar (the keyboard up, then down),
  cards on assets and the ledger, a report sorted and exported (the export keeps server order), filters remembered
  after leaving and coming back (dates back to their defaults), then gone after signing out.

- [ ] **Step 1: Write** the notes and documents.
- [ ] **Step 2: Run** root `pnpm lint` (docs are linted only where scripts read them) → PASS.
- [ ] **Step 3: Commit** `git add docs/raseed-checklists/01-product-ux-and-app-design.md docs/raseed-checklists/02-accessibility.md docs/raseed-checklists/03-frontend-performance.md docs/DECISIONS.md docs/AGENT-HANDOVER.md docs/runbooks/release-qa.md docs/M23-CLOSEOUT.md && git commit -m "docs(m23): checklist notes, D-192, close-out and handover (M23 T15)"`
  (add `00-AUDIT-2026-12-18.md` if changed).

---

## Seams for the final review

| Producer | Consumer | What crosses |
|---|---|---|
| T1 `sortRows`, `SortableTh` | T2 Reports, T4 Plan | sort state, kinds, empty-last rule |
| T1 `THEAD_STICKY`, `TableWrap sticky` | T2 to T5 | the bounded box (not on windowed tables) |
| T3 `STACK_*`, `STACK_THEAD_STICKY`, `STACK_LABEL`, `cellLabel` | T4, T5 | explicit roles, the generated label, cell text unchanged |
| T2 `sort`, `dir` in the address | T7 persisted keys | never persisted; a report change deletes them |
| T6 `usePersistedFilters` | T7, T8 | address-first, synchronous restore; `setMany` `drop`; `enabled: !offline`; storage key per user and screen; dates never persisted |
| T6 `LOCAL_USER_PREFIX.filters` | `clearLocalUserState` (sign-out) | stored filters cleared |
| T6 `DateRangeFields` | T7, T8, T9 | ids `<prefix>-from` / `-to`, company days |
| T9 `moversFrom`, `moversTo` | Dashboard caption and the movers link | the window the server used |
| T10 `ImportJobPage` | `Imports.tsx` history | bare array from an older API = one last page |
| T11 `AlertsCountBadge` | sidebar and bottom bar | one alert store read, two test ids |
| T11 `--bottom-nav` | `.entry-submit-bar`, scroll padding | constant below `lg`; never changes with focus |
| T13 `ErrorSummary` optional `fieldId` | T14 TransferNew | text-only entries, safe keys |
| T14 `ItemPicker inputId` | MovementEntry (default) and TransferNew lines | one id per picker |

## Moved to M23-b, and why

**M23-b, global search** (checklist 01 "Global search (items, transfers, documents) for manager roles"), built to
Ruling 3. Moved because it is the one piece that needs a new route (role scoping, the route inventory, the role matrix,
a cross-tenant probe), a hand-written expand-only migration for `docNo` indexes on `movements` and `transfers`, and a
new lazy dialog, all proven only in CI; with it M23 would be 17 tasks and two independent review surfaces. It needs
nothing from M23 except the kit's conventions.

What M23-b needs to know (read before writing its plan):
- The route: `GET /search?q=` (2 to 100 characters after trim), `@Roles(Role.MANAGEMENT, Role.STORES_MANAGER)`, on
  `this.prisma.db`; items through the D-099 fold (`raseed_search_fold`, as `items.service.ts` searches), transfers and
  movements by a case-insensitive prefix of `docNo`; five a group, each with what its link needs (item id; transfer id;
  a movement's item, project and day for the item card's `?projectId=&from=&to=`).
- Its tests and guards: `apps/api/test/role-matrix.e2e-spec.ts`, `test/helpers/route-inventory.ts`,
  `test/tenancy-generated.e2e-spec.ts` (no path parameter, so only the matrix), `test/lint-guards.test.ts`,
  `docs/API-CHANGELOG.md`, and an `apiErrorSchema` check on its 422.
- The migration: `-- Rollback:` first line (`lint:migrations`), expand only, indexes on `("companyId", lower("docNo")
  text_pattern_ops)`; the drift check per `docs/AGENT-HANDOVER.md` §4.
- The web: a top-bar button (company-wide roles only) opening a lazy dialog (a combobox with grouped options, the
  `ItemPicker`'s listbox pattern); a lazy non-route component loads with `lazyRoute(..., { clearsFlag: false })`
  (D-191 item 12); offline the dialog says it needs a connection; add the screen to `e2e/a11y.spec.ts`.

## Self-review (done while writing)

- **Spec coverage:** D-190 part 4's eight items: sorting (T1, T2, T4), sticky headers (T1 to T5), cards (T3 to T5),
  chips that persist (T6 to T8), a date range (T6, T9), paging (T10, Ruling 11), bottom navigation (T11), global search
  (M23-b, Ruling 3). M22's four debts: T12, T13, T14 (parallel read and ids).
- **Types:** `SortState`, `SortDir`, `SortKind` (T1) are used as defined in T2 and T4; `usePersistedFilters` returns
  `values` / `set` / `setMany` everywhere; `ErrorSummary`'s `fieldId?` is produced in T13 and consumed in T14;
  `ItemPicker` `inputId` (T14) defaults so T13's MovementEntry is untouched.
- **Who sees what:** every role and default choice is under the rulings, with its alternative and cost.
