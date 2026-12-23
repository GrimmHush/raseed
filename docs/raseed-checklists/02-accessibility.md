# 02 Accessibility

Target: WCAG 2.2 Level AA, in both Arabic and English.

*M12 (2026-12-13, branch `m12-ux-a11y-perf`, record in `docs/M12-CLOSEOUT.md`): each done item carries a one-line evidence pointer. "Deferred (M12 close-out)" items have their reason in the close-out. **[owner]** items need the owner's screen reader or device.*

## Structure
- [x] `<html lang dir>` updated on language switch
  - Evidence: `LanguageToggle.test.tsx` 'flips the document direction when clicked'; offline Arabic boot keeps `html[lang=ar][dir=rtl]` (`e2e/m5-offline.spec.ts` 'boots offline in Arabic', `21d4360`).
- [x] Landmarks: header, nav, main; one main per view
  - Evidence: `AppShell` renders one header, nav and `<main>` per screen; the skip link and `RouteFocus` target it (`34122be`).
- [x] One `h1` per view; headings in order
  - M12 evidence (`34122be`, Ruling R11): `heading-order` and `page-has-heading-one` block at any impact in `e2e/a11y.spec.ts`, which now visits every route (`07ab98c`).
- [x] Route changes move focus to the new view's `h1` and announce the page title
  - M12 evidence (`34122be`, `fa838d2`): `RouteFocus` (`moves focus to the new h1 after navigation, including through a lazy route that resolves later`); load-time redirects leave focus alone (Ruling R22).
- [x] Document title updated per route (`Item card: Cement 50kg | Raseed`)
  - M12 evidence (`34122be`, `50b7e2b`): `usePageTitle` from `PageHeader` (`sets the document title from a string title`); Arabic tabs use «رصيد» (R13). The platform console screens still have no per-screen title (deferred minor).
- [x] Skip link to main content
  - M12 evidence (`34122be`, `54ef5c2`): `skip link focuses main` and `skip link names an element` (`AppShell.test.tsx`, the href resolves to `<main>` without a click); every screen that renders AppShell gives its one `<main>` `id="main"` (`skipLinkTarget.test.ts`); the a11y e2e runs axe's `skip-link` rule on every route, blocking at any impact. Lighthouse's `skip-link` audit failed before the final fix wave.

## Keyboard
- [x] Every action reachable and operable by keyboard
  - Partly: the four core flows are proved keyboard-only in en and ar (`e2e/keyboard-only.spec.ts`, `e4fc761`). Not every screen's actions were walked.
  - *2026-12-22 audit: To build (M). Still the four core flows only; M22 to M26 added screens (bottom navigation, help centre, What's new, maintenance banner; global search has its own keyboard steps in `e2e/m23b-search.spec.ts`) that the keyboard-only walk does not cover. Scope: extend `e2e/keyboard-only.spec.ts` to every route's primary actions in en and ar (`00-AUDIT-2026-12-22.md`).*
  - *2026-12-23 M29: ticked (D-210). `e2e/keyboard-routes.spec.ts` walks every screen with Tab, as every role that may open it, in en and ar, with the public pages, the phone menu and the platform console, and opens the main dialogs by Enter and closes them by Escape. A test plants five faults and requires each to be reported. The walk found no fault in the app. Not walked: what shows only after an action the walk does not take, or with data the seed does not have.*
- [x] Visible focus indicator (2px minimum, 3:1 contrast) on every interactive element
  - M12 evidence (`34122be`, `c97a5c9`): a global 2 px `:focus-visible` outline (white on the gradient and the red banner); the keyboard-only spec checks an outline or ring of 2 px or more at all 88 stops per language, judged on the ring's outermost band; the 3:1 pairs are in `contrast.test.ts`. The native date input's calendar button is the one exception (Ruling R29, drawn by the browser).
- [x] Logical tab order in both LTR and RTL
  - M12 evidence (`e4fc761`): `e2e/keyboard-only.spec.ts` runs the same Tab sequence in en and ar.
- [x] Item picker (combobox) follows the ARIA combobox pattern: arrow keys, Enter, Esc, announced result count
  - M12 evidence (`818e3b7`, `849c49d`, `8db5ebc`): `arrow keys move the active option and Enter picks it`, `Escape closes the list`, `announces the result count`, `arrow keys behave the same in Arabic` (`ItemPicker.test.tsx`).
- [x] Dialogs trap focus, close on Esc, return focus to the trigger
  - Evidence: `Dialog` is a native `<dialog>` opened with `showModal()` (focus trapped, Esc closes); M12 (`34122be`): `returns focus to the trigger when closed`, `returns focus when the parent unmounts it`.
- [x] Menus, tabs, and segmented controls follow ARIA Authoring Practices patterns
  - Partly: the movement-type `SegmentedControl` is an APG radiogroup with roving tabindex and direction-aware arrows (`ad55cd2`). The Transfers tabs have `role="tab"` and `aria-selected` but no arrow keys or `aria-controls` (not built in M12).
  - 2026-12-18 audit: PARTIAL, unchanged: `Transfers.tsx` tabs still have `role="tab"` with no arrow-key handling or `aria-controls`.
  - *2026-12-18 M22 (D-191): the Transfers direction filter is now a `SegmentedControl` (`labelHidden`, name `transfer-direction`), so it gets the radiogroup pattern with roving tabindex and arrows that follow the visual order under `dir=rtl` (`Transfers.test.tsx` `arrow keys follow the visual order in Arabic`; `SegmentedControl.test.tsx` `in rtl, Left moves to the next option (it is further along to the left) and Right to the previous`; citation corrected at the M22 final review); `LandingPricing`'s interval switch uses the `toggle` variant. A grep of `apps/web/src` and `e2e/` for `role="tab"`, `role="menu"` and `aria-pressed` found no other pattern. `Transfers.tsx` also drops a slow answer for the previous direction (`a slow answer for the previous direction does not replace the current list`). Deferred at task review: the direction control is now pills, not underlined tabs; check it by eye.*
- [ ] Keyboard shortcuts for power users (accountants) are documented and do not clash with screen reader keys
  - Deferred (M12 close-out): optional in this checklist.
  - *2026-12-18 close-out: N/A today (D-190): optional in this checklist; not built.*

## Forms
- [x] Every input has a programmatic label
  - Evidence: `Field` ties each label to its control by `htmlFor`; axe's `label` rule passes on every route in en and ar (`07ab98c`).
- [x] Required fields indicated in text
  - Not built in M12.
  - 2026-12-18 audit: GAP: only custom-field labels add " *" (`CustomFieldInputs.tsx`); `Field` has no required prop and optional fields say "(optional)" in places only.
  - *2026-12-18 M22 (D-191): `Field` and `SelectField` take `required`: a "(required)" text (`common:form.required`, en and ar) sits beside the label, not inside it, plus `aria-required`; no native `required` (the forms are `noValidate`). A control counts as required when its schema refuses the blank value. Applied to every data-entry form (the list is in `docs/M22-CLOSEOUT.md`), and the custom-field " *" is gone (`CustomFieldInputs.test.tsx`, `marks a required custom field in text, not with an asterisk`; `grep "' \*'"` over `apps/web/src` finds nothing). Controls where the schema wants one of several are left unmarked on purpose. Deferred at task review: tests for the marks on the platform, MFA, Plan, TransferDetail and CompanySettings forms.*
- [x] Errors announced and linked via `aria-describedby`; error summary on submit for long forms
  - Partly: `Field` links errors through `aria-describedby`, and movement entry focuses the first invalid field (`on submit with errors focus moves to the first invalid field`, `ad55cd2`). No error summary on long forms (ItemForm, TransferNew, Signup).
  - *2026-12-18 M22 (D-191): `components/ui/ErrorSummary.tsx` (focused after a failed submit only, links focus the control by its real id; `ErrorSummary.test.tsx`) is rendered by `ItemForm`, `Signup` and `TransferNew` (pinned in `ItemForm.test.tsx`, `Signup.test.tsx` and `TransferNew.test.tsx`). `Field` and `SelectField` now link `${id}-error` through `aria-describedby` with `aria-invalid` (`Field.test.tsx`, `SelectField.test.tsx`); `MovementEntry` keeps focus-first-invalid (short form). Deferred at task review: `ItemForm`'s custom-field server errors are not in its summary, and `TransferNew`'s summary can link `movement-item` or `transfer-from` ids that are not rendered.*
  - *2026-12-18 M22 final review (D-191): unticked. `MovementEntry` is a long form (checklist 01's blur note and D-191 item 2 count it as one), but it has no `ErrorSummary`: it keeps focus-first-invalid, so "summary on submit for long forms" is not met; "short form" above was wrong. Owed in M23: an `ErrorSummary` on `MovementEntry`. The linking half now also covers the `CustomFieldsSettings` options textarea, whose error was missing from its `aria-describedby` (`id="cf-options-error"`; `CustomFieldsSettings.test.tsx` `links the options error to the options field`).*
  - *2026-12-19 M23 (D-192 ruling 12): ticked. All four long forms now show a summary after a failed submit.*
    - *`MovementEntry` renders `ErrorSummary` (`id="movement-form-errors"`, focused through `focusKey`), which replaces focus-first-invalid. Entries follow the page's order, tag and custom-field entries carry their field's label, and the over-issue warning (D-097) is not listed.*
    - *`ErrorSummary`'s `fieldId` is optional: an entry without one is text, not a link, and keys are unique per entry.*
    - *`TransferNew`'s summary links each line's own picker (`ItemPicker` `inputId`, `transfer-item-<key>`), so no two inputs share an id and no link names an id that is not rendered.*
    - *Tests: `MovementEntry.test.tsx` (`on submit with errors the summary takes focus and links to the first invalid field`, `a summary link focuses its field`, `the over-issue warning is not in the summary`, `a server refusal against a field shows the summary and gives it the focus`); `ErrorSummary.test.tsx` (`an entry without a field id is text, not a link`, `two entries for one field id render both without a key warning`); `TransferNew.test.tsx` `no two inputs share an id`; `ItemPicker.test.tsx` `takes the input id it is given`.*
- [x] Units and currency included in the accessible name or description ("Quantity, bags")
  - M12 evidence (`ad55cd2`): `the quantity label carries the unit`; the price label carries the company currency (M8, D-073).
- [x] Date pickers usable by keyboard and allow typed input
  - Evidence: native `<input type="date">`, typed and keyboard-operated in `e2e/keyboard-only.spec.ts` (`#movement-date`, `#receive-date`).
- [x] Correct `autocomplete` on login and profile fields
  - Evidence: `autoComplete="username"` and `"current-password"` on login (`Login.tsx`); new-password fields on change and reset.

## Data tables
- [x] Real `<table>` with `<th scope>` for tabular data
  - Evidence: real tables throughout; M12 (`50d3f56`) adds `scope="col"` on all 22 platform headers. Tenant headers sit in `<thead>`, where `col` is implied.
- [x] Sortable headers use `aria-sort`
  - N/A today: no table is sortable. Sorting is Deferred (M12 close-out); this applies when it lands.
  - *2026-12-19 M23 (D-192 rulings 4 and 5): ticked. `SortableTh` (`components/ui/SortableTh.tsx`) sets `aria-sort` on the sorted column only (`ascending` or `descending`) and none on the others. Its button is named by the column label alone, and its arrows are `aria-hidden` and point up and down in both directions. `useSortAnnouncer` says the column and direction through the polite live region. A sortable table's caption says it can be sorted. Tests: `SortableTh.test.tsx` (`sets aria-sort only on the sorted column`, `says descending when it is`, `sets no aria-sort anywhere when nothing is sorted`, `the button is named by the label alone`, `announces the column and direction in English and Arabic`); `Reports.test.tsx` `sorts a flat report by a number column and marks the header`, `a sortable report says so in the table caption`; `Plan.test.tsx` `sorts plan lines by remaining and marks the header`. Used by flat reports and the plan only (ruling 4).*
- [x] Table caption or `aria-label` describing the data
  - M12 evidence (`50d3f56`, `a1586d4`): every table is in a `TableWrap` region named "Table: …" with an `sr-only` caption (`TableWrap.test.tsx`).
- [x] Mobile card view keeps label/value pairs readable by screen readers
  - N/A today: there are no mobile card views. They are Deferred (M12 close-out); this applies when they land.
  - 2026-12-18 audit: PARTIAL: M21 stacked item list (`Catalog.tsx`) keeps `role="table"/"row"/"cell"` with an sr-only column header row and `aria-label`s; `Catalog.test.tsx` finds rows and columnheader by role. No screen reader pass (owner), and no other table has a card view. Supersedes the N/A note above for that screen.
  - *2026-12-19 M23 (D-192 ruling 7): still open, PARTIAL. Assets, the audit log, the plan, the item card ledger and import history now stack below `sm`, as the item list does.*
    - *What is built: explicit `role="table"`, `rowgroup`, `row`, `columnheader`, `rowheader` and `cell`, and an sr-only header row (`STACK_THEAD_STICKY`). Each card cell carries its label as `data-label` (`cellLabel`, `components/ui/cellLabel.ts`), drawn before the value as CSS generated content (`STACK_LABEL`), so the cell's own text is the value at every width. Tests: `cellLabel.test.ts` (`a card cell carries its label in Arabic`); `Assets.test.tsx`, `AuditLog.test.tsx`, `Plan.test.tsx`, `CardTable.test.tsx`, `ImportHistory.test.tsx` (each finds rows and cells by role and reads the labels).*
    - *Why still open: below `sm`, cells hidden with `STACK_HIDE` (`display: none`) leave the accessibility tree, while the sr-only header row keeps every column. On the item card ledger the hidden cell differs per row (the empty In or Out). A screen reader that announces column headers when moving across a card can therefore name the wrong column. The cell's own `data-label` still says the right one, but only if the reader voices generated content. This is a Task 3 review minor, deferred to the final review (D-192 item 14).*
    - *What closes it: the owner's screen-reader pass on the line below, or header cells that hide with their columns.*
  - *2026-12-19 M23 final review (I1): ticked. Below `sm` the header row of every stacked table is now not displayed (`STACK_THEAD` and `STACK_THEAD_STICKY` are `hidden sm:table-header-group`, `components/ui/table.ts`), rather than visually hidden. So no header names a column the card dropped, and the plan's sort buttons no longer take the keyboard focus while invisible (WCAG 2.4.7). Each card cell names itself: a `data-label` drawn as generated content (`STACK_LABEL`), the row header (asset, plan item), a button with its own name (details, actions, open), or on the item list a code, a name and a quantity with its unit. From `sm` up the header row is a normal, sticky header. Tests: `table.test.ts` `a stacked header is not displayed below sm, never merely visually hidden` (word-boundary matches, red with the old class); `e2e/a11y.spec.ts` `sticky table headers and asset cards, as the browser computes them (M23)` reads `display: none` on the Assets header at 360 px. A phone does not sort the plan (D-192). The owner's screen-reader pass (below) still applies.*
- [x] Virtualized lists keep correct `aria-rowcount` / `aria-rowindex`
  - N/A today: no list is virtualized. Item card windowing is Deferred (M12 close-out); this applies when it lands.
  - 2026-12-18 audit: Reports are windowed since M18 (D-176): `Reports.tsx` sets `aria-rowcount` on the table and `aria-rowindex` on header, rows and totals row; `Reports.test.tsx` "a windowed table announces its full row count, and the header and totals rows their indexes" and a case with no totals row. Not windowed below 200 rows (`not.toHaveAttribute('aria-rowcount')`). Supersedes the N/A note above.

## Dynamic content
- [ ] Toasts announced via a polite live region and stay long enough to read (or until dismissed)
  - N/A today: no toasts (Deferred, M12 close-out). Their job is done by one polite live region above the routes, which re-announces repeats and clears itself (`LiveAnnouncer`, `50d3f56`, `a1586d4`, Ruling R14).
  - *2026-12-22 audit: Decided, Amended (D-190, the checklist 01 toasts ruling): no toast component; the one polite live region carries non-blocking confirmations. The earlier note named no D-entry.*
- [x] Alerts bar announced politely on new critical alerts, not on every render
  - M12 evidence (`50d3f56`): `announces when the open-alert count rises, not on first render or a fall` (`AlertBanner.test.tsx`).
- [x] Sync status changes ("3 movements synced") announced politely
  - M12 evidence (`50d3f56`, `34ccd61`): `announces offline and synced transitions once` (`SyncIndicator.test.tsx`).
- [x] Loading states announced (`aria-busy`)
  - M12 evidence (`50d3f56`): `LoadingStatus` plus `aria-busy` on `<main>` for the list screens (`shows a loading status until the first page arrives`); `PageSkeleton` is `role="status"` `aria-busy` (`983125a`).

## Charts
- [x] Every chart has a text summary and a data table alternative
  - M12 evidence (`50d3f56`): `svg is hidden from assistive tech and a table carries the values` (`BarChart.test.tsx`).
- [x] Series distinguishable without color (labels, patterns, markers)
  - Evidence: the one chart has one series, and each bar's value is printed beside it.
- [x] Chart colors meet 3:1 against background
  - M12 evidence (`50d3f56`, `e4fc761`): bars are `fill-brand-700` on white, judged in `contrast.test.ts`.

## Color and contrast
- [x] Text 4.5:1, large text and UI components 3:1, in every theme
  - M12 evidence: the token contrast table (`contrast.test.ts`, 39 pairs, `e4fc761`, `c97a5c9`; text links darken to brand-800 on hover, 7.58:1, `7a2150c`); axe `color-contrast` on every route (`07ab98c`); primary hover and voided rows fixed (`34122be`); form-control borders `CONTROL_BORDER` slate-500, 4.76:1 on white (Ruling R30). Light theme only. Notes on what axe does not judge are under "Verify before done".
- [x] Red alerts also use icon and text, never color alone
  - M12 evidence (`50d3f56`): `danger and warning variants render an aria-hidden icon` (`Alert.test.tsx`).
- [x] Status badges readable for color-blind users
  - Evidence: every badge carries its text; movement types add an icon per family (`MovementTypeBadge`, `6ae6322`).

## Touch and motion
- [x] Targets at least 24x24px (aim 44x44px)
  - M12 evidence (`34122be`): Button `min-h-11` (`md has the 44px minimum class`), language toggles, platform nav, landing radios and the transfer link padded to 44 px.
- [x] No drag-only interactions
  - Evidence: the web app has no drag interactions (no `draggable` or drag handlers in `apps/web/src`).
- [x] Respects `prefers-reduced-motion`
  - M12 evidence (`34122be`): a global reduced-motion guard in `index.css`; `PageSkeleton` pulses only under `motion-safe`.

## Zoom and reflow
- [x] Usable at 200% zoom and 320px width
  - M12 evidence (`07ab98c`): every route and the platform console scanned at 320 px with no sideways scroll, in en and ar (`e2e/a11y.spec.ts`). 200% of a 640 px window is the same CSS width.
- [x] Text spacing overrides do not break layout
  - M12 evidence (`07ab98c`, `f0a50b6`): a WCAG 1.4.12 pass on every route (no clipped heading or button, axe re-run on the spaced screen).
- [x] Arabic text remains legible at all sizes (no clipping of diacritics)
  - M12 evidence (`34122be`): `rtl:tracking-normal rtl:normal-case` on table headers and nav headings, `leading-normal` in AuthScreen; the text-spacing check covers Arabic. The clipping check is horizontal only; the Arabic screens are in `out/evidence/m12-screens/ar/` for the owner's eye.

## Verify before done
- [x] axe (via @axe-core/playwright) on every route, both languages, zero serious or critical
  - *(2026-12-11, M11 Task 6, gap 14)* Partly done: `e2e/a11y.spec.ts` runs axe (tags `wcag2a`, `wcag2aa`,
    `wcag21a`, `wcag21aa`) in en and ar over landing, login, signup, verify-email, dashboard (with the
    unverified-trial banner), items list, movement entry, reports, users, billing and the platform console
    sign-in, and fails on serious or critical. All 22 scans: zero violations of any impact. The other routes
    are not scanned yet.
  - Per-page rule disables (each needs a reason in the spec and a line here): none.
  - What axe cannot judge: text on `bg-brand-gradient` comes back `incomplete` (bgGradient). Checked by hand
    against the lighter stop `#0f766e` (worst case; the `#0c4a6e` stop is darker). Before, then after the
    M11 fix, white text:
    - nav group heading (`text-white/70`, 12px): 3.54:1, now `text-white/90` 4.76:1
    - company name under the logo, sidebar and drawer (`text-white/80`, 14px): 4.13:1, now `text-white/90` 4.76:1
    - active nav item (white on a `bg-white/20` tint): 3.73:1, now `bg-black/20` 7.62:1
    - hovered nav item (white on `bg-white/10`): 4.48:1, now `bg-black/10` 6.44:1
    - landing hero small print (`text-white/85`, 13px): 4.42:1, now `text-white/90` 4.76:1
    - unchanged and passing: plain white 5.47:1, hero body and auth-panel list `text-white/90` 4.76:1
    The gradient token itself is unchanged (design spec 2026-12-04, colour direction B). Guarded since the
    Task 6 fix round: `gradientContrast()` in `e2e/a11y.spec.ts` measures every visible text on a gradient
    against each stop (through translucent tints) on every scanned screen and on the mobile drawer, and fails
    below 4.5:1 (3:1 large). Hover tints are not exercised by it.
  - *(2026-12-13, M12 Tasks 4 and 12, `34122be`, `07ab98c`, `f0a50b6`)* **Done.** Tags add `wcag22a` and `wcag22aa`;
    `heading-order` and `page-has-heading-one` block at any impact, and `skip-link` too since the final fix wave
    (`54ef5c2`). Every `appRoutes` route plus the platform console
    (companies, a company, the audit trail), in en and ar, each at desktop width, at 320 px and with WCAG 1.4.12 text
    spacing, plus every dialog, the picker with results, a report table, the dashboard chart, a voided card row, the
    offline screen, the primary button's hover and each movement type. Four distinct violations surfaced and were fixed.
  - Still no per-page rule disables.
  - **320 px out-of-view exception (Ruling R28).** At 320 px only, axe returns `color-contrast` *incomplete* for text it
    cannot see: a table cell scrolled out of its `TableWrap` box, and a movement-entry field under the sticky submit bar.
    `outOfView` in `e2e/a11y.spec.ts` excuses exactly those two cases, each checked on the page (the cell lies past the
    edge of a region that really scrolls; the field's box meets the bar), and the same nodes are judged at desktop width.
    Every other `incomplete` still fails. It is not a rule disable.
  - *2026-12-19 M23 (D-192 item 13): `outOfView` now has a third case.*
    - *What it excuses: at 320 px, a node whose box meets the fixed bottom navigation bar's rectangle (`.bottom-nav`). A fixed opaque bar overlaps scrolled text by design.*
    - *What it never excuses: anything inside `.bottom-nav` or `.entry-submit-bar`, so Submit sliding under the bar still fails.*
    - *Wording corrected: the old note's "exactly those two cases" and "the same nodes are judged at desktop width" no longer hold. The desktop scan judges the text both layouts share, but the M23 card labels exist only below `sm` and have no desktop twin.*
    - *CI fix: a fresh context's "ready to work offline" status could land mid-scan and unplace every heading. `offlineReadyLanded()` now waits for it before the stores manager's and the storekeeper's first scans (`b384fa00`).*
  - **axe skips most Arabic text for contrast (Ruling R10).** axe judges `color-contrast` on very little Arabic text
    (each scan records a `color-contrast judged` count; it is 0 on the platform tables in ar). The backstop is the token
    contrast table (`apps/web/src/components/ui/contrast.test.ts`), which judges every colour pair the UI uses whatever
    the language, and the en scans, which share the tokens.
- [x] Keyboard-only run: login, record issue, confirm transfer, run a report
  - M12 evidence (`e4fc761`, `c97a5c9`): `e2e/keyboard-only.spec.ts`, en and ar, a visible indicator at every stop (88 per language).
- [ ] Screen reader pass (NVDA + Chrome, TalkBack on Android) on movement entry and item card in Arabic and English **[owner]**
  - Owner-owed. Also listen for: whether a repeated polite message is re-announced (Task 5), and how the narrow no-break space (U+202F) and the FSI/PDI marks around units are voiced (Task 11).
- [x] Contrast report for all token color pairs
  - M12 evidence (`e4fc761`, `c97a5c9`): `contrast.test.ts` resolves the Tailwind theme and snapshots the table (39 pairs, all passing; 38 before the fix wave, which this line used to give as 40; tightest white/90 on brand-700 4.76, ring brand-600 on white 3.74; the link-hover pair brand-800 on white 7.58 since `7a2150c`).
