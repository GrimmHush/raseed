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
  whole-branch final review is the controller's next step.

**Status:** built on the branch, not merged, not released.

## Release position

- **Two API changes, both additive and opt-in** (`docs/API-CHANGELOG.md` "M23"). `CLIENT_LEVEL` stays 2.
  - `GET /dashboard?from=&to=` sets the movers window. The answer always carries `moversFrom` and `moversTo`.
  - `GET /imports?limit=&cursor=` pages import history.
- **What else changed.** `packages/shared` gains `dashboardQuerySchema`, the two echoed dashboard fields and
  `importJobPageSchema`. There is no migration, no new route, no new error code and no new dependency.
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
- **Initial JS size:** pending; the controller fills this in from CI's `check-bundle-size` after the final run.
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
| 15 | Checklist notes, D-192, this file, the handover and release-qa entries | docs only | this commit |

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
- **02:** sortable headers use `aria-sort`; the error summary on submit for long forms.
- **03:** no waterfalls.

`Amended (D-192)`: 01 "Pagination or virtualization for long lists" and 03 "Paginated or cursor-based fetching". Import
history is paged; users, projects and alerts stay unpaged under ruling 11.

Left open, with a dated note:
- **01 global search:** M23-b, ruling 3.
- **02 "Mobile card view keeps label/value pairs readable by screen readers":** PARTIAL.
  - Built: explicit roles and the generated `data-label` (Tasks 3 to 5).
  - The problem: below `sm`, cells hidden with `STACK_HIDE` leave the accessibility tree while the sr-only header row
    keeps every column. A reader that announces column headers can name the wrong column.
  - What closes it: the owner's screen-reader pass, or header cells that hide with their columns (D-192 item 14). The
    brief listed this line for a tick; it was left open because the code does not prove the whole line.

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
- **`e2e/a11y.spec.ts`:**
  - a new test, "sticky table headers and asset cards, as the browser computes them (M23)";
  - `outOfView()`'s bottom-bar case;
  - `offlineReadyLanded()`, used before the first scan of both signed-in fresh contexts.
- **API e2e:** `apps/api/test/dashboard.e2e-spec.ts` "the movers window" and the import-history paging tests in
  `apps/api/test/imports-upload.e2e-spec.ts`.
- **Run by CI, not locally.**
  - CI run 50368966874 at `4a76118c`: 120 of 121 Playwright tests passed. The failure was the stores manager's
    heading-order race, fixed by `b384fa00`.
  - The API e2e for Tasks 9 and 10 passed in the green run at `096fa2a0`.
- **No e2e changed for:** the top bar's record link (`m1-flow` now finds the bottom bar's link at 360 px), the summary
  on movement entry, or the transfer picker ids (e2e selects by label).

## Deferred (not blocking)

Minors the task reviews found, **deferred at task review, for the final review** (not yet triaged):

- **Kit (T1, T3):**
  - Check by eye that the inactive sort icon (`opacity-60`) meets 3:1 non-text contrast (release QA).
  - The audit-log header tint is `surface`, not `slate-50`, from `sm` up.
  - An opened details row sits under a `divide-y` rule.
  - The sr-only header's column count does not match the hidden cells (the 02 line above).
  - `table.test.ts` asserts substrings only.
- **Plan (T4):**
  - The Arabic sort test selects the first header button; it should select by label.
  - There is no post-reload order assertion.
  - `SORT_KINDS` is a `Record<string, …>` with a `?? 'text'` fallback.
- **Cards (T5):**
  - The running-quantity tint has no padding below `sm`.
  - A test selects cells by content regex.
  - `toContain('hidden')` is loose (T3 and `ImportHistory` too).
  - A suggested mutation: drop `STACK_HIDE` on the empty In or Out cell.
- **Filters (T6, T7, T8):**
  - The "restore of only empty values is spent" test does not discriminate the clearing effect.
  - The item card preset test uses the real clock near Nairobi midnight.
  - "The card stores nothing" is weak.
  - There is no one-sided-window chip test on Reports.
  - The `/from|to=/` regex is loose.
  - The project chip shows the raw id until `/projects` answers.
  - A screen mounted offline does not restore after reconnecting (D-192 item 14).
  - The `AuditLog` test regex alternation is loose.
  - `useTranslation('common')` is called twice.
  - No test covers Transfers' "Clear all" keeping the direction.
- **Dashboard (T9):**
  - The caption and link tests should answer days other than those requested.
  - The e2e edge pins should sit at the exact end, end plus 1 ms, and the `from` edge.
  - `moversFrom` and `moversTo` are typed required, but an older API answers without them.
  - Accepted, not deferred: no cap on the window (as reports), and the partial address (R3).
- **Imports (T10):**
  - The cursor helpers are imported from `audit.service.ts`, which makes three consumers; move them to a common
    `cursor.ts`.
  - There is no e2e for a `createdAt` tie.
- **Bottom bar (T11):**
  - The submit bar's print offset (`inset-block-end: var(--bottom-nav)`) is not reset for print.
  - `BottomNav.test.tsx` reads `src/index.css` relative to the working directory (it works under `pnpm --filter`).
  - Watch in CI: an Arabic two-line label against the 57.5 px bound.
  - Parked: the `act()` warnings (D-192 item 13).
- **Item form (T12):**
  - A `describe` block is over-indented.
  - The limits in the messages (50, 120, 30, 3) are literals that could drift from `catalog.ts`; interpolate `{{max}}`.
- **Movement entry (T13):**
  - A Latin custom-field label in an Arabic summary is not in a `<bdi>`.
  - The desktop post-submit blur shift in Safari (D-192 item 14, for the owner).
  - From the re-review: no test pins the summary retiring on save, queue or over-plan.
  - From the re-review: clearing `refusedTags` is not pinned on its own.
  - From the re-review: the label could optionally be wrapped in U+2068 and U+2069.
- **Transfer form (T14):**
  - The `'none'` link branch is dead; simplify it or comment it.
  - StrictMode prefetches twice (development only).
  - The unhandled-rejection test is not mutation-checked.
  - A test name does not match what it tests.

## Gates

- **CI is the gate** (the owner's rule): the full web, API and Playwright suites run on the pull request. This file is
  written before the final run.
- **CI result: pending; the controller fills this in after the final run.**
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
3. **Checklist 02, the card view and screen readers.** It stays open on the header and hidden-cell mismatch. Your
   screen-reader pass (the `[owner]` line in 02), or a code fix in M23's final wave, closes it.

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
- Reports and the plan sort by any column; tap a header again to reverse it. Long tables keep their header in view.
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
