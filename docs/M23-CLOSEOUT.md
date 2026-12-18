# M23 close-out: tables and lists

M23 closes the table and list lines that D-190 part 4 gave it, and pays M22's four debts. It adds:
- sorting with `aria-sort` on the lists that are wholly on screen;
- sticky headers inside a bounded box;
- cards on phones for the wide tables;
- filters remembered per user per screen and shown as removable chips;
- a date range with presets, including the dashboard's movers;
- paging for import history;
- a bottom navigation bar on phones.

The four debts are paid: specific messages on the item form, a summary on movement entry, and the transfer form's parallel
read and unique picker ids. Global search moves to **M23-b** (D-192 ruling 3).

- **Plan:** `docs/superpowers/plans/2026-12-19-m23-tables-and-lists.md`.
- **Rulings and the run log:**
  - the SDD ledger, `.superpowers/sdd/2026-12-19-m23-tables-and-lists/progress.md`;
  - the pre-flight rulings, `preflight-rulings.md`, in the same folder;
  - the task reports and reviews, beside them.
- **Decision:** D-192 (new).
- **Branch:** `m23-tables-and-lists`, cut from master after M22 merged (PR #49). Pull request #50.
- **Process:** subagent-driven, with one fresh implementer and one fresh reviewer per task. Reviews found something in
  Tasks 1, 2, 6, 10, 11 and 13, and each had a fix round. Two test-only CI fixes were checked by the controller. The
  whole-branch final review found one critical (a CI strict-mode failure), four important and seven minor issues to
  fix; one fix wave fixed them (the table's last row, and "Deferred" below for what was left).

**Status:** built on the branch, not merged, not released.

## Release position

- **Two API changes, both additive and opt-in** (`docs/API-CHANGELOG.md` "M23"). `CLIENT_LEVEL` stays 2.
  - `GET /dashboard?from=&to=` sets the movers window. The answer always carries `moversFrom` and `moversTo`.
  - `GET /imports?limit=&cursor=` pages import history.
- **What else changed.** `packages/shared` gains `dashboardQuerySchema`, the two echoed dashboard fields (typed
  optional, as an older API omits them; this API always sends both) and `importJobPageSchema`. There is no migration, no new route, no new error code and no new dependency.
- **The timed rollback drill** (`docs/runbooks/release-qa.md`) can run on this release; web and API are compatible both
  ways.
  - **An older web on the new API** sends no new keys, so it gets today's answers. The dashboard answer carries two
    extra fields, which the older web does not read.
  - **A newer web on an older API.** The older API ignores `from` and `to`, so the dashboard shows the server's default
    30 days. The web labels it with the old caption, because the answer has no `moversFrom` or `moversTo`. Import
    history arrives as the bare array and reads as one last page.
- **Rollback safety.** Rolling the web back loses the screens' new behaviour only; no data shape changed. One thing
  stays behind: the filters stored under `raseed.filters.*`. An older web's sign-out does not know that prefix, so on a
  shared phone they stay in `localStorage` until a newer web signs out there. They hold only filter ids and words,
  never dates or figures.
- **Initial JS size:** 191.75 KB gzip of the 200 KB budget (CI `check-bundle-size` at `a596acb9`; M22 closed at 191.52 KB).
  `BottomNav` is inside `AppShell`, which is not in the first load (plan premises).

## What M23 delivered, per task

| Task | What changed | Symbols and tests | Commits |
|---|---|---|---|
| 1 | Kit sorting, a sortable header, a sticky header box | `components/ui/sorting.ts` (`sortRows`, `nextSort`, `parseSort`), `SortableTh.tsx` (`SortableTh`, `useSortAnnouncer`), `table.ts` (`THEAD_STICKY`, `TABLE_SCROLL_Y`, `TH_BASE_NO_PAD`), `TableWrap` `sticky`, `.table-scroll-y`; `sorting.test.ts`, `SortableTh.test.tsx`, `TableWrap.test.tsx` | `a3326311`, `89c15f09` |
| 2 | Flat reports sort by column (sort in the address), with a sticky header | `Reports.tsx`; `Reports.test.tsx` "sorting" (including the currency label in a sortable money header) | `d71921e3`, `632dba4c` |
| 3 | The stacked-table kit; Assets and the audit log as cards; Catalog on the kit's classes | `STACK_*` in `table.ts`, `components/ui/cellLabel.ts`; `Assets.test.tsx`, `AuditLog.test.tsx`, `cellLabel.test.ts`, `Catalog.test.tsx` | `8faa4882` |
| 4 | The plan: sort, sticky header, cards | `Plan.tsx`; `Plan.test.tsx` (sorting and card tests) | `860a1a3f` |
| 5 | The item card ledger and import history as cards, with sticky headers | `components/CardTable.tsx`, `components/imports/ImportHistory.tsx`; `CardTable.test.tsx`, `ImportHistory.test.tsx` | `905e29b6` |
| 6 | Filter chips, remembered filters, a date range with presets | `components/ui/FilterChips.tsx`, `components/ui/DateRangeFields.tsx` (`presetRange`, `presetOf`, `periodChipText`), `components/usePersistedFilters.ts`, `LOCAL_USER_PREFIX.filters`; `test/setup.ts` clears `localStorage` | `dd0b2441`, `6b294929` |
| 7 | Reports remember the report and project; reports and the item card get presets and chips | `Reports.tsx`, `ItemCard.tsx`; `Reports.test.tsx` "remembered filters and chips (M23)", `ItemCard.test.tsx` | `af39ebae` |
| 8 | Transfers and the audit log remember their filters and show chips | `Transfers.tsx` (`tab`, `status`, `projectId`; `enabled: !offline`), `AuditLog.tsx`; `Transfers.test.tsx`, `AuditLog.test.tsx` | `0f416431` |
| 9 | A date range for the dashboard's movers, opt-in on the API | `dashboardQuerySchema`, `DashboardService.get(query)`, `Dashboard.tsx`; `report.test.ts`, `Dashboard.test.tsx`, `dashboard.e2e-spec.ts` "the movers window"; CI fix: `HomeGate.test.tsx` spies `useCompanyTimeZone` | `6815376f`, `096fa2a0` |
| 10 | Import history pages | `importJobPageSchema`, `ImportsService.list`, `api.listImportPage`, `Imports.tsx`; `Imports.test.tsx`, `imports-upload.e2e-spec.ts` | `8765233c`, `65e5f0d1` |
| 11 | Bottom navigation on phones; the R7 browser checks | `components/shell/BottomNav.tsx` (`BOTTOM_NAV`, `bottomEntries`), `AlertsCountBadge`, `--bottom-nav` and the print rule in `index.css`; `BottomNav.test.tsx`, `AppShell.test.tsx`, `AppNav.test.tsx`; `e2e/m1-flow.spec.ts`, `e2e/a11y.spec.ts` | `d83416f9`, `0d7f9763`, `4a76118c`, `b384fa00` |
| 12 | `ItemForm` says what is wrong with each field | `itemFieldErrors` `forIssue` (`auth/formErrors.ts`), `specificItemError` (`ItemForm.tsx`), `catalog:form.errors.*`; `ItemForm.test.tsx` "specific messages (M23 Task 12)", `formErrors.test.tsx` | `dd50d82f` |
| 13 | Movement entry lists its problems in a summary that takes focus | `ErrorSummary` (`fieldId` optional), `MovementEntry.tsx` (`movement-form-errors`), `customFieldReasonText`; `MovementEntry.test.tsx`, `ErrorSummary.test.tsx` | `fbdbeee0`, `57594477` |
| 14 | `TransferNew` reads destinations with the project list; one id per line's picker | `TransferNew.tsx` (`prefetched`), `ItemPicker` `inputId`; `TransferNew.test.tsx`, `ItemPicker.test.tsx` | `2c565a25` |
| 15 | Checklist notes, D-192, this file, the handover and release-qa entries | docs only | `55e9dcee`, `0c71ce21` |
| Final | The final review's fix wave: C1 m4a's strict-mode selector; I1 a stacked table's header row is not displayed below `sm`; I2 the audit log's entity box keeps a draft and commits after 300 ms or on blur; I3 the dashboard sends only a valid movers window, else the default and a status note; M-a and M-b the dashboard echo tests and optional type; m1 chip focus waits for the removal; m2 presets keep the mount day; m3 the hook's one-path JSDoc; the docs | `e2e/m4a-flow.spec.ts`, `table.ts` (`STACK_THEAD`), `AuditLog.tsx` (`useEntityDraft`), `Dashboard.tsx`, `common:dashboard.invalidRange`, `FilterChips.tsx`, `DateRangeFields.tsx` (`today`); `table.test.ts`, `AuditLog.test.tsx`, `Dashboard.test.tsx`, `FilterChips.test.tsx`, `DateRangeFields.test.tsx`, `e2e/m1-flow.spec.ts`, `e2e/a11y.spec.ts` | `2623e220`, `ea4ca704`, `d5182861`, `e7efb4d9`, `0156ec09`, `6efd2466`, `0fc87ada`, and a follow-up |

## Implementer checks, answered

- **Task 1:** the vh fallback for `.table-scroll-y` sits in the `@supports not (height: 1dvh)` block
  (`pwaConfig.test.ts`), and print unbounds the box. `useSortAnnouncer` was chosen over calling `LiveAnnouncer`
  directly.
- **Task 2:** a report is sortable only with no sections and no `rowKind` rows, so the grouped reports (stock valuation,
  plan against actual, consumption) offer no sort. The download query carries no sort.
- **Task 3:** `locales/locales.test.ts` allows `table.cellLabel`, whose Arabic value is a placeholder and a colon. The
  `Catalog` hook-order warning was there before.
- **Task 5:** the `getByRole('cell').nth(` hits in `e2e/` are transfer and plan tables, not the ledger or import history.
- **Task 6:** the full web suite ran once (2352 of 2353). The one failure was `HomeGate` timing out on a lazy chunk
  under load, and it passed alone. The later CI failure in `HomeGate.test.tsx` had another cause (Task 9).
- **Task 7:** it exposed a kit defect, which Task 6's fix round fixed (`6b294929`). A restore cleared its pending values
  in the same tick as the address write, so for one render the filters read null and the screen asked twice.
- **Task 8:** the tests mount Transfers behind a signed-in gate, because the hook reads storage at mount. `RequireAuth`
  mounts a screen only with a session, so the real app has no gap there.
- **Task 10:** the `import_jobs` `[companyId, createdAt]` index exists in `schema.prisma`, so no migration was needed.
  `createdAt` has millisecond precision, which the ISO cursor keeps.
- **Task 11:**
  - `--bottom-nav` includes the bar's 1px border.
  - R7(a) reads the `thead`, not `thead th`.
  - `outOfView()` excuses text under `.bottom-nav` by its rectangle, never the bar's or the submit bar's own content.
  - The bar is hidden in print, and the room kept for it is released.
  - The drawer scans at 375 px run with the bar `aria-hidden` and `inert`.
- **Task 13:** summary entries carry the field label (a ruling overriding the brief). The summary stays up while a
  resubmitted request is out. A refused custom key that is not among the shown definitions is covered by the form-level
  alert.
- **Task 14:** the page's reads now wait for a session. `lines === 'none'` cannot happen from the UI (a form always has a
  line), and its link branch is untested.

## Lines touched, and why some stay open

Ticked (`[x]` with a dated M23 note):
- **01:** bottom navigation; sortable columns, sticky header and end-aligned numbers; filters that persist, as chips;
  cards on phones; the date range; inline validation on blur with specific messages.
- **02:** sortable headers use `aria-sort`; the error summary on submit for long forms; the mobile card view keeps
  label/value pairs readable (ticked by the final review's I1: below `sm` the header row is not displayed, so no header
  names a dropped column, and each card cell names itself; `table.test.ts`, `e2e/a11y.spec.ts`).
- **03:** no waterfalls.

`Amended (D-192)`: 01 "Pagination or virtualization for long lists" and 03 "Paginated or cursor-based fetching". Import
history is paged; users, projects and alerts stay unpaged under ruling 11.

Left open, with a dated note:
- **01 global search:** M23-b, ruling 3.

Also noted, in passing:
- 01 "Submit button reachable with the thumb": the submit bar now sits above the bottom bar.
- 02's axe note: `outOfView`'s third case, and the stale "exactly those two cases" wording.

`docs/raseed-checklists/00-AUDIT-2026-12-18.md` is unchanged. Its totals were last updated by D-190 and M22 did not
update them, so adding M23's change to a stale figure would mislead. A recount belongs to the next audit.

## E2E specs touched

- **`e2e/m1-flow.spec.ts`.** The geometry step at 360 and 320 px now also checks:
  - the bottom bar's height (at most 57.5 px);
  - the bottom bar at the viewport's foot;
  - the submit bar above it;
  - both boxes unchanged after a blur.
- **`e2e/m1-flow.spec.ts`, final review I1.** The item card step runs at 360 px, where the ledger's header row is not
  displayed, so the Project column header is read from the DOM (`thead th`), not by role.
- **`e2e/m4a-flow.spec.ts`, final review C1.** The gate's error is matched exactly, and the summary's entry by its link
  name ("البوابة: هذا الحقل مطلوب."). A standard field's summary entry repeats its hint text, so `getByText` on a
  movement error string needs `exact` or a scope.
- **`e2e/a11y.spec.ts`:**
  - a new test, "sticky table headers and asset cards, as the browser computes them (M23)"; since the final review it
    also reads `display: none` on the Assets header at 360 px;
  - `outOfView()`'s bottom-bar case;
  - `offlineReadyLanded()`, used before the first scan of both signed-in fresh contexts.
- **API e2e:** `apps/api/test/dashboard.e2e-spec.ts` "the movers window" and the import-history paging tests in
  `apps/api/test/imports-upload.e2e-spec.ts`.
- **Run by CI, not locally.**
  - CI run 50368966874 at `4a76118c`: 1 failed, 120 passed (Playwright). The failure was the stores manager's
    heading-order race, fixed by `b384fa00`.
  - CI run 50372464227: 1 failed, 132 passed (Playwright). The failure was `e2e/m4a-flow.spec.ts`'s strict-mode match
    of the gate's error, which the new movement summary repeats; fixed by `2623e220` (final review C1).
  - The API e2e for Tasks 9 and 10 passed in the green run at `096fa2a0`.
- **No e2e changed for:** the top bar's record link (`m1-flow` now finds the bottom bar's link at 360 px), the summary
  on movement entry, or the transfer picker ids (e2e selects by label).

## Deferred (not blocking)

The final review triaged every minor the task reviews deferred. Fixed in the fix wave: T9's echo tests and optional
type (M-a, M-b), T3 and T5's header and hidden-cell mismatch (I1, whose `table.test.ts` case uses word-boundary
matches), and the review's own m1 to m3. Left, one line each with the reason:

- **T1:** the inactive sort icon's `opacity-60` against 3:1 non-text contrast: a release-QA check by eye.
- **T2:** M1, the scratch-report note about a transient failure: parked (D-192 item 13).
- **T3:** the audit-log header tint (`surface`, not `slate-50`) and the details row under a `divide-y` rule: cosmetic;
  `table.test.ts`'s older cases assert substrings: the new header case uses word-boundary matches, the rest is test
  style.
- **T4:** the Arabic sort test takes the first header button; no post-reload order assertion (the plan's sort is
  component state, ruling 5); `SORT_KINDS` typing: test and typing polish, behaviour pinned elsewhere.
- **T5:** the running-quantity tint's padding below `sm`, a cell found by content regex, `toContain('hidden')` in
  `CardTable.test.tsx` and `ImportHistory.test.tsx`, and the `STACK_HIDE` mutation: the mutation's reason went with the
  hidden header row (I1); the rest is cosmetic or test style.
- **T6:** the empty-restore test does not discriminate: the restore is discriminated by the main I3 test.
- **T7:** the item card preset test on the real clock, the weak "stores nothing", a loose regex, and no one-sided-window
  chip test on Reports: the presets are pinned by `DateRangeFields.test.tsx`'s fixed-clock cases, and `periodChipText`'s
  one-sided wording by its own unit test.
- **T8:** the raw project id chip until `/projects` answers, and no restore after an offline mount reconnects (ruling 8,
  D-192 item 14); the regex, the duplicate `useTranslation`, the Clear-all test: test or code style.
- **T9:** the e2e edge pins at end, end plus 1 ms and `from`: the 23:59 pins guard the whole `to` day. Accepted at task
  review and unchanged: no cap on the window (as reports), and the partial address (R3, narrowed by I3).
- **T10:** moving the cursor helpers to a common `cursor.ts`: a refactor for its third consumer; the `createdAt`-tie e2e:
  the query breaks ties on `id`.
- **T11:** the submit bar's print offset: its rule is `max-width: 639.98px`, and print widths are wider, so it never
  applies; `BottomNav.test.tsx`'s working-directory CSS path; the Arabic two-line label (watched in CI); `act()`
  warnings (parked, D-192 item 13).
- **T12:** an over-indented `describe` and literal limits in the messages: style; the limits (50, 120, 30 and 3 decimal
  places) match `packages/shared/src/schemas/catalog.ts` and `QTY_DP` today.
- **T13:** a Latin label without `<bdi>` in the summary (plain strings), the Safari post-submit shift (owner, D-192 item
  14), and the retirement, `refusedTags` and isolate tests: the paths were traced and are correct.
- **T14:** the dead `'none'` branch, StrictMode's double prefetch (development only), the unchecked rejection test and a
  test-name mismatch: no behaviour at stake.

## Gates

- **CI is the gate** (the owner's rule): the full web, API and Playwright suites run on the pull request. This file is
  written before the final run.
- **CI result (run 50380395936 at `a596acb9`):** lint, typecheck and unit tests; production build; production images; gitleaks; upgrade from release; browser e2e (Playwright) all passed on the first attempt. API e2e failed 2 of 2,101 on two flakes outside M23's files: `item-card.e2e-spec.ts` "shows a STOREKEEPER their home project" asserts the 403 body does not contain `900`, and the random `requestId` UUID contained `900` (a test defect, left to the owner); `sync-reference.e2e-spec.ts` measured 1,054 ms against its 1,000 ms budget on the runner. The failed job was re-run and passed; `gate` passed.
- **Local, per task:** focused vitest, root `pnpm lint` and root `pnpm typecheck`, as each task report records.
- **Not run locally:** Playwright, the API suites, a production build. The CSS (sticky headers, card display, the bar
  stacking) is proven only by CI's browser checks (R4, R7).

## Owed to you

### 1. Decisions

1. **The twelve rulings in D-192.** Each is reversible, with its alternative and cost. The ones most worth a glance:
   - the bottom bar for every role, not only the storekeeper (ruling 1);
   - filters cleared at sign-out, with dates never remembered (ruling 8);
   - global search for MANAGEMENT and STORES_MANAGER only (ruling 3, built in M23-b);
   - users, projects and alerts left unpaged (ruling 11);
   - the movement-entry summary taking focus (ruling 12).
2. **A post-submit blur on desktop Safari can still move Submit** (D-192 item 14). Offered, not built: say whether it
   matters.
3. **Phones do not sort the plan.** The final review's I1 hides a stacked table's header row below `sm`, sort buttons
   included, so the plan sorts from `sm` up (a phone turned sideways). Checklist 02's card line is ticked on that code;
   your screen-reader pass (the `[owner]` line in 02) still applies.

### 2. Your actions

The release checks are in `docs/runbooks/release-qa.md` "M23 checks":
- an Android run of movement entry with the bottom bar and the keyboard;
- cards on assets and the ledger;
- a report sorted and exported, and a report printed;
- remembered filters, and signing out;
- the Arabic cards and copy.

## Release notes (M23)

### What users see

- On a phone, a bar at the foot of the screen holds your four most used screens. On movement entry, Save sits just
  above it.
- Reports and the plan sort by any column; tap a header again to reverse it. On a phone the plan sorts when turned
  sideways, as its cards have no header. Long tables keep their header in view.
- On a phone held upright, assets, the audit log, the plan, the item card's movements and import history show as cards
  with the main figures.
- Reports, transfers and the audit log remember your filters until you sign out. Filters show as chips you can remove
  one by one. Dates always start from the screen's default.
- Date fields offer Last 7, 30 and 90 days and This month. The dashboard's top and bottom movers can be shown for any
  period.
- Import history goes back past the latest 50 with "Load more".
- The item form says what is wrong with each field. Movement entry lists every problem at the top after a failed save.

### Operator steps

- None: no migration, no variable, no service. Deploy the API and web together as usual. Either order is safe.
