# 01 Product UX and App Design

Users are storekeepers on site (phones, gloves, sun, bad network), accountants (desktop, numbers), stores managers, and management (dashboards). Design for the storekeeper first.

*M12 (2026-12-13, branch `m12-ux-a11y-perf`, record in `docs/M12-CLOSEOUT.md`): each done item carries a one-line evidence pointer. "Deferred (M12 close-out)" items have their reason in the close-out. **[owner]** items need the owner's device or screen reader.*

## Movement entry (the most-used screen) [v1]
- [x] One screen, type selector (Receipt / Issue / Return / Transfer) as large segmented control
  - M12 evidence (`ad55cd2`): `SegmentedControl` radiogroup, 44 px options; Transfer is a link to `/transfers/new` (its own screen). Test `type is a radiogroup; Transfer is a link to /transfers/new` (`MovementEntry.test.tsx`).
- [ ] Recording an issue takes under 30 seconds for a trained storekeeper **[owner]**
  - The timed run on a mid-range Android, with the on-screen keyboard over the sticky submit (Ruling R24). Lab INP of the flow at 4x CPU: checklist 03.
- [x] Item picker searches code, English name, and Arabic name, tolerant of partial input and diacritics
  - M12 evidence (`f4a7f25`, D-099): one fold online (SQL `raseed_search_fold`) and offline (`searchFold`). Tests `catalog search ignores harakat and alef variants` (`catalog.e2e-spec.ts`), `finds an item by a folded or unfolded Arabic spelling when the search falls back to the cache` (`ItemPicker.test.tsx`).
- [x] Recently used items and items in the current project shown first
  - Partly done (`818e3b7`): per-user, per-project recent items when the box is empty (`shows recent items for this project when the box is empty`). Not done: search results are not ordered by the current project's stock.
  - **M19: ticked Amended (ruling R14, D-187).** For the pilot the line reads "recent items for this project first", which is built: `ItemPicker` shows the user's recent items for the current project when the box is empty (`ItemPicker.test.tsx` "shows recent items for this project when the box is empty"). Search results ordered by the current project's stock are deferred to GA.
- [x] Current balance shown next to the selected item before entering quantity
  - Evidence: `shows the available quantity for the picked item and project`; M12 (`ad55cd2`) makes the line part of the quantity's description (`the quantity field is described by the available line`).
- [ ] Over-issue blocked inline with the available balance shown, not only on submit
  - Intentional deviation (D-097, owner): the inline warning with the available balance stays and Save is not disabled; the server decides. Test `over-issue still warns and still submits (D-097)`.
  - M19 (owner answer Q-gate, D-187): left open as not built by decision; it counts as met for checklist 23's pilot gate.
- [x] Numeric inputs use `inputmode="decimal"` and show the unit beside the field
  - Evidence: `inputMode="decimal"` on quantity and price (`MovementEntry.tsx`); M12 (`ad55cd2`) puts the unit in the quantity label (`the quantity label carries the unit`, en and ar).
- [x] Block/floor/apartment/element pickers come from project lists; last used values remembered
  - Evidence: lists per project (`sends the chosen list value and the typed tags`); M12 (`ad55cd2`) remembers the last values per user and project, cleared at sign-out (`block, floor and element from the last save are restored on the next visit`).
- [x] Date defaults to today; back-dating clearly flagged
  - Evidence: `defaults to today and sends the moment of entry`; M12 (`ad55cd2`): `a date before today shows the back-dated hint`.
- [x] Submit button reachable with the thumb, sticky at the bottom on mobile
  - M12 evidence (`ad55cd2`, `711f482`): `.entry-submit-bar` sticky below 640 px with the safe-area inset; `e2e/a11y.spec.ts` checks it inside 320 px for every movement type. The on-screen keyboard check is part of the owner's Android run (R24).
  - *2026-12-19 M23 (D-192 ruling 2): below `sm` (where the bar is sticky) the submit bar sits directly above the bottom navigation bar (`index.css` `.entry-submit-bar` at `inset-block-end: var(--bottom-nav)`), never moving with focus. `e2e/m1-flow.spec.ts`'s geometry step pins it at 360 and 320 px: the submit bar's bottom is at or above the bottom bar's top, and both boxes are unchanged after the date field blurs. Passed in CI run 50368966874 (at `4a76118c`). The keyboard-up check stays the owner's Android run (R24).*
- [x] Clear confirmation after save (what was recorded, new balance), with "Record another" as the next action
  - M12 evidence (`ad55cd2`, `0d2801f`): `after save the confirmation names type, item, quantity with unit and the new balance, with Record another and Open item card`; `Record another focuses the item picker`.
- [x] Works offline with the same flow (see checklist 07)
  - Evidence: `e2e/m5-offline.spec.ts`, `MovementEntry.offline.test.tsx` (queued entries keep an inline status; the confirmation panel is for online saves, R24).

## Navigation and information architecture
- [x] Navigation adapts to role: a storekeeper sees only what they can use
  - Evidence: `AppNav` role filters; M12 (`fa838d2`, D-100) hides Dashboard from the roles it does not serve and opens each role on its own home (`HomeGate.test.tsx`).
- [x] Bottom navigation on mobile for the top 4 storekeeper actions; sidebar on desktop
  - Deferred (M12 close-out). The sidebar and the phone drawer exist.
  - *2026-12-19 M23 (D-192 rulings 1 and 2): `components/shell/BottomNav.tsx` renders a fixed bar of four links below `lg` (the sidebar takes over from `lg`). `BOTTOM_NAV` gives the storekeeper Record movement, Transfers, Items and Alerts; the other roles get four of their own (ruling 1). Labels and icons come from `NAV_ENTRIES`, and Alerts carries the open count (`AlertsCountBadge`). While the drawer is open the bar is `aria-hidden` and `inert`. The top bar's own record link is gone. Tests: `BottomNav.test.tsx` (`each role gets its four links`, `every bottom path is a nav entry the role may use`, `is hidden from assistive tech while the drawer is open`, `is fixed at the foot below lg and gone from lg up`, `is left off a printed page, with the room kept for it`) and `AppShell.test.tsx` (the top bar has no record link). In a real browser, `e2e/m1-flow.spec.ts` checks the bar against the submit bar at 360 and 320 px.*
- [x] Current project always visible; project switcher only for roles that span projects
  - M12 evidence (`fa838d2`, `3e78dfe`): the header chip for single-project roles (`a single-project role sees its project name`, `AppShell.test.tsx`); project selects appear only for company-wide roles.
- [x] Global search (items, transfers, documents) for manager roles
  - Deferred (M12 close-out).
  - *2026-12-19 M23: still open. It moved to **M23-b**, built to D-192 ruling 3: MANAGEMENT and STORES_MANAGER only, a new `GET /search?q=` under RLS, expand-only `docNo` indexes, and online only. It needs a new route and a migration, so it is its own milestone.*
  - *2026-12-19 M23-b (D-193, `docs/M23B-CLOSEOUT.md`): built. `GET /search?q=` (`apps/api/src/search/`) is open to MANAGEMENT and STORES_MANAGER only; `q` is 2 to 100 characters after trimming; the answer holds up to five items, transfers and movements. Items match by code or name through the Arabic fold; transfers and movements match the start of their document number, in any case, through two partial indexes (migration `20261219100000_m23b_docno_search`, expand-only). The top bar's search button (`GlobalSearchDialog`, `AppShell`) is shown to those two roles only, and offline the dialog says it needs a connection. Tests: `search.e2e-spec.ts` (`refuses ACCOUNTANT and STOREKEEPER, and admits MANAGEMENT and STORES_MANAGER`, `finds nothing of another company's`, `an underscore matches only itself`, `a movement's day is the company's day`), `like.test.ts`, `GlobalSearchDialog.test.tsx` (`a slower earlier answer is dropped`, `Escape with the list open closes the list first, then the dialog`), `AppShell.test.tsx` (the button for the two roles and not for the others), `e2e/m23b-search.spec.ts` and the search scans in `e2e/a11y.spec.ts`. The audit totals in `00-AUDIT-2026-12-18.md` are not recounted (as M23 ruled). **[owner]** The Arabic copy awaits the native read (D-029).*
- [x] Breadcrumbs or clear back paths on nested screens
  - M12 evidence (`fa838d2`): `TransferNew and EditRequests have a back link`; detail screens already linked back.
- [x] Deep links work for every screen (item card, transfer, report)
  - M12 evidence (`fa838d2`): Reports (`?report=&projectId=&from=&to=`), ItemCard and Transfers (`?status=`) keep their state in the URL (`opening /reports?report=X&projectId=Y runs that report`); every route is a URL (`e2e/capture-screens.ts` opens each one by address).

## Tables and lists
- [x] Sortable columns, sticky header, numeric columns aligned to the end (right in LTR, left in RTL)
  - Partly done (`7ab83d7`): numeric ledger columns are `text-end` (`numeric columns are end-aligned`). Sorting and sticky headers: Deferred (M12 close-out).
  - 2026-12-18 (M21, D-189): the new item-list "On hand" column and the item card's Running qty column are numeric columns end-aligned the same way (`TH_NUM`, `TD_NUM`); table text is 15 px (`text-md`). Sorting and sticky headers stay deferred.
  - 2026-12-18 audit: PARTIAL: end-aligned numeric columns are in; no sorting and no sticky header in `components/ui/table.ts` or `TableWrap.tsx` (M21 deferred list).
  - *2026-12-19 M23 (D-192 rulings 4 to 6): ticked.*
    - *Sorting: `components/ui/sorting.ts` (`sortRows`, numbers and dates on the raw value, empty values last) and `components/ui/SortableTh.tsx` (`SortableTh`, `useSortAnnouncer`). They are used by flat reports (`Reports.tsx`, sort in the address as `sort` and `dir`) and the plan (`Plan.tsx`, component state). These are the only lists wholly on screen. Keyset-paged lists keep the server's order, ledgers stay chronological and exports are unchanged (ruling 4). Tests: `sorting.test.ts`; `Reports.test.tsx` "sorting" (`sorts a flat report by a number column and marks the header`, `a grouped report offers no sort buttons`, `a windowed report sorts every row, not the window`, `the totals row stays last after sorting`, `the download sends no sort`); `Plan.test.tsx` (`sorts plan lines by remaining and marks the header`).*
    - *Sticky header: `TableWrap sticky` bounds the box (`TABLE_SCROLL_Y`, `.table-scroll-y` in `index.css`, 70 % of the screen from `sm` up). `THEAD_STICKY` (reports) or `STACK_THEAD_STICKY` (the plan, assets, the audit log, the item card ledger, import history) keeps the header at its top (`TableWrap.test.tsx` `sticky bounds the box vertically`). In a real browser, `e2e/a11y.spec.ts` "sticky table headers and asset cards, as the browser computes them (M23)" checks that the report `thead` and, at 640 px, the Assets `thead` compute `position: sticky`.*
    - *End-aligned numbers: `TH_NUM`, `TD_NUM` and `STACK_TD_NUM` (`sm:text-end`), with logical alignment that flips in RTL.*
- [x] Filters persist per user per screen and are visible as removable chips
  - Deferred (M12 close-out). Report and item-card filters now live in the URL (`fa838d2`).
  - *2026-12-19 M23 (D-192 ruling 8): ticked.*
    - *How it works: `components/usePersistedFilters.ts` keeps a screen's filters in the address and in `localStorage` under `raseed.filters.<userId>.<screen>` (`LOCAL_USER_PREFIX.filters`, so sign-out clears them). A link always wins. Dates are never stored. Offline, nothing is restored or written.*
    - *Where: Reports (report, project), Transfers (direction `tab`, status, project) and the audit log (entity, action) persist their filters and show them as `FilterChips` (`components/ui/FilterChips.tsx`; values in `<bdi>`, focus moves to the next chip). The item card shows chips and stores nothing.*
    - *Tests: `usePersistedFilters.test.tsx` (`restores stored filters when the address has none`, `the address beats stored filters (a deep link)`, `stores per user and per screen`, `does nothing when disabled`, `sign-out clears stored filters`); `FilterChips.test.tsx`; `Transfers.test.tsx` (`?status=IN_TRANSIT beats the stored status`, `offline shows the cached incoming list and stores nothing`); `Reports.test.tsx` "remembered filters and chips (M23)"; `AuditLog.test.tsx` (`a chip removes its filter and the list is read again`).*
    - *Screens outside ruling 8: the item list has a text search, not filters; the plan's project picker chooses whose plan to show (component state, seeded from `?projectId=`), a scope rather than a list filter; the dashboard's movers range is in the address only (ruling 10).*
    - *Known limits (D-192 item 14): a partial address such as `?tab=incoming` suppresses restoring the other keys (R5), and a screen that mounts offline and then reconnects restores nothing until the next visit.*
- [ ] Pagination or virtualization for long lists (see checklist 03)
  - Partly: the item card ledger is cursor-paginated (50 a page); assets, alerts and imports are unpaged. Item card windowing: Deferred (M12 close-out).
  - 2026-12-18 audit: PARTIAL: now cursor-paginated with Load more: item card ledger, item list (`Catalog.tsx`), assets, transfers, edit requests, audit log; report tables over 200 rows are windowed (`useWindowedRows`, D-176, `Reports.test.tsx`). Still unpaged: alerts (grouped, five rows a project, Show all) and import history.
  - *2026-12-19 M23: Amended (D-192). Import history now pages with Load more (`Imports.tsx`, `api.listImportPage`, `GET /imports?limit=&cursor=`; `Imports.test.tsx` `loads the next page of history and appends it`, `an older API's bare array is one last page`; `imports-upload.e2e-spec.ts` `pages import history with limit and cursor, newest first, every job once`). Under ruling 11, alerts (derived, grouped, "Show all"), users (bounded by seats) and projects (bounded by the plan) stay unpaged.*
- [x] On mobile, tables become cards with the 3 to 4 most important fields
  - Deferred (M12 close-out). Wide tables scroll inside a focusable labelled region (`TableWrap`, `50d3f56`).
  - 2026-12-18 (M21, D-189): the item list is now a table from `sm` up and stacked rows below it (code, name, quantity and unit, Low mark). Still open: the other wide tables (reports, assets, audit log, users).
  - 2026-12-18 audit: PARTIAL: `Catalog.tsx` stacks below `sm` and keeps table roles with an sr-only header (M21). Reports, assets, audit log, users and the other wide tables still scroll in `TableWrap`.
  - *2026-12-19 M23 (D-192 ruling 7): ticked for the wide tables.*
    - *Cards below `sm`, each with explicit roles and the `STACK_*` constants (`components/ui/table.ts`) and labelled cells through `cellLabel`:*
      - *`Assets.tsx`: name, total, assigned, and available (or lost);*
      - *`AuditLog.tsx`: time, actor, action, entity;*
      - *`Plan.tsx`: item, planned, actual, remaining;*
      - *`components/CardTable.tsx`, the item card ledger: date, type, quantity, running quantity;*
      - *`components/imports/ImportHistory.tsx`: kind, file, status, date.*
    - *Other fields show from `sm` up.*
    - *Tests: `Assets.test.tsx` (`each asset row keeps table roles and its cells carry labels for the card view`), `AuditLog.test.tsx`, `Plan.test.tsx` (`each row labels planned, actual and remaining for the card view`), `CardTable.test.tsx` (`a ledger row keeps table roles and labels date, type, quantity and running quantity for the card view`), `ImportHistory.test.tsx`. In a real browser, `e2e/a11y.spec.ts` checks that an asset row computes `display: flex` at 360 px.*
    - *Still tables on a phone, by ruling 7 or because they are not wide lists:*
      - *Reports: documents with exports, and windowing needs one row height.*
      - *Narrow tables: the edit-request diff, transfer lines, asset assignments, invoices, the import preview and the import guide.*
      - *The platform console.*
      - *Users and Transfers are lists, not tables.*
- [x] Voided movements visible as struck through with reason
  - 2026-12-18 (M21, D-189): a voided row strikes through its figures and its type badge in `text-ink-subtle`, with the Voided badge and its reason under the row (`CardTable`, `MovementTypeBadge`; tests in `ItemCard.test.tsx`). Supersedes the earlier "not struck through" note (Ruling R27).
- [x] Running balance column on item card stays correct with filters applied
  - Not verified in M12.
  - 2026-12-18 audit: `apps/api/test/item-card.e2e-spec.ts` "continues the running balance across page boundaries, where client-side accumulation cannot" and "opens a window mid-ledger at the balance carried into it, and keeps the running balance" (the server computes it over the whole ledger, so the date window and project scope do not change it; D-020).
- [x] Empty states explain why it is empty and what to do next
  - M12 evidence (`7ab83d7`): every list's `EmptyState` names the next step and offers the role's action; one test or more per screen (Catalog, Transfers, Assets, Alerts, EditRequests, ImportHistory, SyncIssues, AuditLog, Plan). Copy awaits the owner's review (R25).
- [x] Bulk actions only where safe; destructive bulk actions confirmed
  - N/A: the app has no bulk actions. The one bulk write, an import, goes through a preview and an explicit Confirm import.

## Dashboard
- [x] Answers management's questions in one screen: total stock value, value per project, in-transit value, open alerts, most and least requested items
  - Evidence: `Dashboard.tsx` tiles (stock value, per project, in transit, open alerts) and the most and least requested movers cards (`Dashboard.test.tsx`).
- [x] Every number links to the report behind it
  - M12 evidence (`fa838d2`): `every figure links to its report`.
- [x] Provisional values (price pending) visibly marked
  - Evidence: the `provisional-badge` on stock value and in transit (`Dashboard.tsx`).
- [x] Date range control with sensible default
  - Deferred (M12 close-out): needs API parameters.
  - *2026-12-19 M23 (D-192 rulings 9 and 10): ticked.*
    - *The control: `components/ui/DateRangeFields.tsx` offers Last 7, 30 and 90 days, This month, Custom (only when the dates match no preset) and, where allowed, All dates. It counts company-zone days (`DateRangeFields.test.tsx` `presets span 7, 30 and 90 days ending today`, `custom shows when the dates match no preset`).*
    - *The dashboard: its movers take the range (`Dashboard.tsx`, `/?from=&to=`, default the last 30 days), sent as `GET /dashboard?from=&to=`. The answer echoes `moversFrom` and `moversTo`, which label the caption (`Dashboard.test.tsx` `asks for the chosen window and labels the movers with the window the server answers`, `a date the reader cleared sends neither day, and the preset window shows`; `apps/api/test/dashboard.e2e-spec.ts` "the movers window", including `an issue at 23:59 company time on the to day is counted, one a minute later is not`).*
    - *Elsewhere: reports (default the last 30 days), the item card and the audit log use the same control.*
- [x] Charts have legends at the bottom, readable labels, and a table alternative
  - M12 evidence (`50d3f56`): the movers bar chart is a captioned table with the bar as decoration (`svg is hidden from assistive tech and a table carries the values`). One series, so no legend is needed.

## Alerts
- [x] Red alert bar at top of screen and an alerts page, as specified
  - Evidence: `AlertBanner` in the header and `/alerts`; M12 (`50d3f56`) announces a rise in the count.
- [x] Each alert says what happened, where, and what to do, with a direct action link
  - M12 evidence (`7ab83d7`): `each alert type says what to do`; item alerts link to the card with `?projectId=`. Copy awaits the owner's review (R25); the overdue-transfer and plan-reached lines were corrected in the final fix wave (`f08b09d`).
- [ ] Alerts can be acknowledged; acknowledged alerts move out of the main view but stay findable
  - Deferred (M12 close-out): derived alerts (D-027) have no identity to acknowledge.
  - 2026-12-18 (M21, D-189): not done, but the alerts are now tiered (urgent, to check, follow-ups) so a backlog of follow-ups no longer buries the urgent ones: the banner is red only for urgent alerts, and groups show five rows a project with "Show all". Acknowledging stays deferred.
  - *2026-12-18 close-out: N/A today (D-190): derived alerts have no identity to acknowledge (D-027); the tiers (D-189) move follow-ups out of the urgent view.*
- [x] Alert fatigue avoided: grouped by type and project, not one row per movement
  - M12 evidence (`7ab83d7`): `groups each type by project`.

## Forms (all)
- [x] Labels above fields, always visible
  - Evidence: `Field` renders a visible `<label>` above every control (`components/ui/Field.tsx`).
- [x] Inline validation on blur with specific, translated messages
  - Deferred (M12 close-out). Messages are specific and translated, shown on submit; movement entry focuses the first invalid field (`ad55cd2`).
  - *2026-12-18 M22 (D-191): scope ruled to the long forms: `ItemForm`, `Signup`, `TransferNew` (date, document number, note) and `MovementEntry` (quantity); short forms (sign-in, password, dialogs) keep submit validation. `components/ui/formValidation.ts` `blurUpdate` and `useChangedFields` validate only a field edited since its last check, keep a server error (`ITEM_CODE_TAKEN`, `DISPOSABLE_EMAIL`) until that field changes, and raise the item-names pair error only on submit (tests `blur keeps a server error until the field changes`, `tabbing past an untouched field shows no error`, `blur on one name does not raise the names-pair error`). `ItemForm`'s per-field text is the generic `VALIDATION_FAILED` message through `itemFieldErrors`, as on submit. Open at task review: a blur error that appears when the blur comes from clicking Save can shift the submit button and lose that first click on desktop widths.*
  - *2026-12-18 M22 final review (D-191): unticked. Blur validation is on the four long forms, but `ItemForm`'s per-field text is the generic "Please check the highlighted fields.", not a specific message, so the line is not met. Owed in M23: specific per-field messages for `ItemForm`. The lost-click issue above is fixed: a blur whose `relatedTarget` is the submit button (`blurIntoSubmit`, `formValidation.ts`) changes no error, since the submit validates anyway (each form's test `a blur toward the submit button leaves the error as it is`; `formValidation.test.ts` `blurIntoSubmit`). Known limit: Safari on macOS does not focus a clicked button, so its `relatedTarget` is null and the blur still runs there.*
  - *2026-12-19 M23: ticked. `ItemForm` now gives a specific, translated message for each field and zod issue code. `specificItemError` in `ItemForm.tsx` feeds `itemFieldErrors`'s new `forIssue` (`auth/formErrors.ts`) with `catalog:form.errors.*`, en and ar, so blur, submit and a server 422 share one mapper. Examples: code required, code over 50, name over 120, unit required, minimum decimals, choose a category. `CategoryPanel` keeps the generic text (no `forIssue`). Tests: `ItemForm.test.tsx` "specific messages (M23 Task 12)" (`the schema raises the codes the messages are keyed on`, `a blurred empty code says to enter an item code`, `the server's 422 on unit shows the same specific text`, `the Arabic text is used in Arabic`) and `formErrors.test.tsx` `itemFieldErrors forIssue`. The M22 final review found only `ItemForm` generic among the four long forms. The Safari limit above stands (D-192 item 14).*
- [x] Unsaved changes warning before navigating away
  - Not built in M12: only the app-update banner protects a dirty form (`useDirtyForm`).
  - *2026-12-18 M22 (D-191): `pwa/unsavedChanges.tsx` `useUnsavedChanges` and `UnsavedChangesGuard` ask in a `ConfirmDialog` before an in-app route change and set a `beforeunload` prompt for tab close, on `ItemForm`, `TransferNew`, `MovementEntry` and `TransferDetail`'s receive form. The router is now a data router (`createBrowserRouter`, needed for `useBlocker`). Never blocks the form's own post-save navigation, the session ending, or a confirmed update reload (`pwa/unsavedChanges.test.tsx`: `lets the form's own navigation after saving through`, `does not block when the session ends`, `a confirmed update reload raises no beforeunload prompt`; `App.test.tsx`: `asks before a nav link leaves a typed movement, through the real App and its data router`). Deferred at task review: `ItemForm`'s per-project minimums and `MovementEntry`'s block/floor/element tags are not counted as dirty.*
- [x] Submit disabled while saving; no double submissions
  - Evidence: `Button loading` disables the button while the request is in flight (`components/ui/Button.tsx`).
- [x] Server errors mapped to the field they belong to where possible
  - Evidence: `auth/formErrors.ts` maps `details.fields` to fields; `shows a CUSTOM_FIELD_INVALID reason under its field` (`MovementEntry.test.tsx`).

## Feedback and states
- [x] Every async action has loading, success, and error states
  - Partly (`50d3f56`): list screens show a loading status with `aria-busy` (`shows a loading status until the first page arrives`); not every action was audited.
  - *2026-12-18 M22: stays open. Task 6 audited the 95 `void`-wrapped handlers under `apps/web/src` by reading the call sites (grouped table in `docs/M22-CLOSEOUT.md`) and fixed three gaps (`SignOutButton`, the list-remove button, `UserRow` Reactivate). Gaps left: the language toggle (`LanguageToggle`, shell and platform) has no busy state while its chunk loads; download buttons use `disabled` plus a "Downloading" status line (`useDownload`), not `aria-busy` on the button; retry buttons rely on the region's loading state, not their own busy. The audit read code and did not drive each flow.*
  - *2026-12-22 audit: To build (S). The three gaps M22 named are unchanged: the language toggle's busy state while its chunk loads, `aria-busy` on download buttons (`useDownload`), and retry buttons' own busy state (`00-AUDIT-2026-12-22.md`).*
  - *2026-12-23 M28 (D-206): closed. `RetryButton` is busy until its load settles; download buttons and the language toggles carry `aria-busy` (`RetryButton.test.tsx`, `LanguageToggle.test.tsx`).*
- [x] Skeletons for page loads; spinners only for short actions
  - Partly (`983125a`): `PageSkeleton` is the route-chunk fallback. Skeletons beyond it: Deferred (M12 close-out).
  - *2026-12-18 M22: `LoadingStatus` (`components/ui/LoadingStatus.tsx`) now renders one `role="status"` "Loading" plus an `aria-hidden` `TableSkeleton` (header bar and five rows, `motion-safe:animate-pulse`), so every list and data screen that used it shows a skeleton; spinners remain only inside `Button loading`. Pinned in `LoadingStatus.test.tsx`. Deferred at task review: the item card's page-level skeleton shape.*
- [ ] Toasts for non-blocking confirmations; dialogs only when a decision is needed
  - Deferred (M12 close-out). Confirmations are inline status plus the polite live region (`useAnnounce`).
  - *2026-12-18 close-out: Amended (D-190): inline status plus the one polite live region (`LiveAnnouncer`, R14) are the non-blocking confirmations; dialogs are kept for decisions. No toast component.*
- [ ] Destructive actions (void, archive, cancel transfer) require a reason and confirmation, and say what will happen
  - Partly: void and cancel transfer take a reason in a dialog. Archive project and deactivate user or asset take no reason (not built in M12).
  - 2026-12-18 audit: PARTIAL, unchanged: `ArchiveProject` in `Projects.tsx` is an inline confirm with no reason; `UserRow` deactivate acts at once with no confirm or reason; void and cancel transfer take a reason.
  - *2026-12-18 close-out: Amended (D-190): a reason only where the ledger or money changes (void, correction, transfer cancel, import undo: built); reversible actions get a confirmation that says what happens, no reason. The missing confirmations (deactivate user, deactivate asset, remove list entry, cancel own edit request) are M22.*
  - *2026-12-18 M22: built, line stays open as `Amended (D-190)`. Four `ConfirmDialog`s (`confirmVariant="danger"`, `busy` disables Cancel) say what happens: deactivate user (`settings:users.deactivateConfirm`, `Users.tsx`; `Users.test.tsx` `asks before deactivating and says what happens`), deactivate asset (`assets:deactivateConfirm`, `AssetDetail`; `asks before deactivating an asset`; Reactivate asks nothing, `reactivates without asking`), remove list value (`settings:lists.removeConfirm`, `ProjectLists.tsx`; `asks before removing a value and shows it busy`), cancel own edit request (`movements:editRequests.cancelConfirm`, `EditRequests.tsx`; `asks before cancelling own request`). The plan-line delete keeps its inline Confirm delete / Cancel and gains a sentence saying what goes (`plan:deleteQuestion`; `the delete confirmation says what happens`). Archive project keeps its inline confirm. Copy gaps deferred at task review: the list-remove text omits that removing the last value makes the field free text again (D-025), and the edit-request dialog's dismiss button reads "Cancel" next to "Cancel request".*
  - *2026-12-18 M22 final review: both copy gaps fixed. The list-remove body says that removing the last value lets issues take free text again (`ProjectLists.test.tsx` `asks before removing a value and shows it busy`), and the edit-request dialog dismisses with "Keep request" (`movements:editRequests.cancelConfirm.keep`, `ConfirmDialog` `dismiss`; `EditRequests.test.tsx` `asks before cancelling own request`).*
- [x] Optimistic UI only where the server will almost certainly accept (never for over-issue checks)
  - Evidence: no optimistic UI; online saves wait for the server, and an offline entry shows as queued, not done (`MovementEntry.offline.test.tsx`).
- [x] Session replaced (`SESSION_REPLACED`), read-only (`SUBSCRIPTION_READ_ONLY`), seat and plan limit errors each have a dedicated, friendly screen or message with the next step
  - Partly: every code's message is listed in `docs/ERROR-CODES.md` (`e4fc761`), the read-only banner and sweep exist (D-054), and full seats link MANAGEMENT to an upgrade (`7ab83d7`). Not reviewed screen by screen in M12.
  - *2026-12-18 M22 (D-191): all four read in `locales/{en,ar}/errors.json` and each names the next step. `SESSION_REPLACED` now says "Sign in again to use it here" and `SUBSCRIPTION_READ_ONLY` says Management can renew it under Billing («الإدارة» in Arabic; Billing is Management's alone) (both reworded in M22, `docs/ERROR-CODES.md` regenerated; `SESSION_REPLACED` pinned in `Login.test.tsx` and `ChangePassword.test.tsx`); `SEAT_LIMIT` ("Add an extra seat or deactivate a user") and `PLAN_PROJECT_LIMIT` ("Upgrade to add another") already did.*

## Subscription and limits in the UI
- [x] Seat counter ("2 of 3 used") wherever users are added
  - Evidence: the Users screen's seat usage beside Add user (`Users.tsx`, `AddUserForm.tsx`); projects show "N of M projects in use".
- [x] Disabled "Add project" / "Add user" explains why and links to upgrade
  - Partly (`7ab83d7`): full seats explain and link MANAGEMENT to Billing (`seats full shows an upgrade link to MANAGEMENT only`). The Add project limit was not re-checked in M12.
  - 2026-12-18 audit: Add project: `Projects.test.tsx` "at the limit on %s, links to billing to buy an extra project" (Add project disabled, hint, link to `/settings/billing`, upgrade text except on Enterprise); Add user: `AddUserForm.test.tsx` "seats full shows an upgrade link to MANAGEMENT only".
- [x] Trial days remaining visible to MANAGEMENT only
  - M12 evidence (`7ab83d7`, D-096): `trial countdown shows to MANAGEMENT only`.
- [x] Grace and read-only banners visible to all users, payment action shown to MANAGEMENT
  - Evidence (D-054): `grace and read-only show to every role` (`SubscriptionBanner.test.tsx`).

## Design system
- [x] Tokens for color, spacing (4/8px), type scale, radius, elevation, defined once in Tailwind config/theme
  - Evidence: `apps/web/tailwind.config.ts`; M12 (`294e959`) adds `pnpm lint:tokens`, which fails on a raw hex colour or an arbitrary px class in the web app.
- [x] Component library (shadcn/ui or Radix-based) with app-specific variants: money, quantity, status badge, alert, movement type badge
  - Partly: own primitives in `components/ui/` (Badge, Alert, MovementTypeBadge `6ae6322`, TransferStatusBadge). Money and quantity are helpers (`formatMoney`, `formatQtyUnit`), not components; not Radix-based.
  - 2026-12-18 audit: PARTIAL, unchanged: `components/ui/` holds Badge, Alert, MovementTypeBadge, StatTile (M21), Page; money and quantity stay helpers, not Radix-based.
  - *2026-12-22 audit: To build (S), no ruling covers it. Recommended: a D-entry that amends "shadcn/ui or Radix-based" to the house kit in `components/ui/` (no new dependency), plus `Money` and `Quantity` components over `formatMoney` and `formatQtyUnit` (`00-AUDIT-2026-12-22.md`).*
  - *2026-12-23 M28 (D-206): closed with an amendment: the kit is our own `components/ui/`, now with `Money` and `Quantity` (`Figures.tsx`), not shadcn/ui or Radix.*
- [x] Movement types and statuses have consistent colors and icons app-wide, never color alone
  - M12 evidence (`6ae6322`): `MovementTypeBadge`, a colour and an icon per family plus the type's name, on the item card ledger; transfer statuses use `TransferStatusBadge` with text.
- [x] Money always formatted the same way (KES, thousands separators, 2 decimals) through one helper
  - Evidence: `formatMoney` (`packages/shared/src/format.ts`); `pnpm lint:tokens` (`294e959`) fails on `toFixed`/`toLocaleString`/`Intl.NumberFormat` elsewhere.
- [x] The money helper takes the currency from the company setting instead of assuming KES *(added 2026-12-10, partner feedback)*
  - M8 evidence (`50b5481`, D-073): `formatMoney` prints the digits only, with no currency word. The currency next to an amount comes from `useCompanyCurrency()` (session, then the cached reference offline, then KES). Tests: `MovementEntry.test.tsx` (EGP «سعر الوحدة (جنيه)»; a session without a currency falls back to KES) and `ItemCard.test.tsx`.
- [x] Quantities formatted with unit through one helper
  - M12 evidence (`6ae6322`): `formatQtyUnit` (narrow no-break space, unit isolated), every quantity-and-unit join replaced; Arabic percentages through `formatPercent` (٪).
- [x] Light theme default (outdoor readability); dark theme optional
  - Light theme only (M12 global constraint); dark theme not built (optional).
- [ ] High contrast suitable for direct sunlight on site
  - Partly: WCAG AA everywhere, judged by `contrast.test.ts` (`e4fc761`, `c97a5c9`) and axe (`07ab98c`); field borders darkened to 3:1 (R30). Sunlight is judged in the owner's Android run.
  - 2026-12-18 (M21, D-189): larger type (`text-md`, 15 px, in tables, nav and tile labels) and new contrast pairs (the amber banner, ink-subtle on brand-50). Still **[owner]**: the sunlight run.
- [x] Tap targets 44px minimum; spacing suitable for gloved or hurried use
  - M12 evidence (`34122be`): Button `md` `min-h-11`, `sm` 44 px on coarse pointers (`md has the 44px minimum class`); small links and toggles padded to 44 px; segmented options and picker options `min-h-11`.

## Verify before done
- [ ] Timed test: a new user records a receipt, an issue, and a transfer on a mid-range Android; report times **[owner]**
  - Owner-owed, with the on-screen keyboard over the sticky submit (R24).
- [x] Screenshot every screen per role at 360px and 1440px, in Arabic and English
  - M12 evidence (`e4fc761`): `pnpm screens:capture` wrote 272 screens (4 roles, 2 widths, 2 languages) to `out/evidence/m12-screens/` (git-ignored, not in CI).
- [x] List every error code and the UI message shown for it
  - M12 evidence (`e4fc761`): `docs/ERROR-CODES.md`, generated by `pnpm docs:errors`, with a staleness test in `pnpm test` and CI.
- [x] Grep components for raw hex/px values and inline number formatting; report zero
  - M12 evidence (`294e959`): `pnpm lint:tokens` in root lint and CI reports zero outside a reasoned allow-list (`scripts/design-tokens-allow.json`) that fails when stale.
