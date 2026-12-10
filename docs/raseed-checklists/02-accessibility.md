# 02 Accessibility

Target: WCAG 2.2 Level AA, in both Arabic and English.

## Structure
- [ ] `<html lang dir>` updated on language switch
- [ ] Landmarks: header, nav, main; one main per view
- [ ] One `h1` per view; headings in order
- [ ] Route changes move focus to the new view's `h1` and announce the page title
- [ ] Document title updated per route (`Item card: Cement 50kg | Raseed`)
- [ ] Skip link to main content

## Keyboard
- [ ] Every action reachable and operable by keyboard
- [ ] Visible focus indicator (2px minimum, 3:1 contrast) on every interactive element
- [ ] Logical tab order in both LTR and RTL
- [ ] Item picker (combobox) follows the ARIA combobox pattern: arrow keys, Enter, Esc, announced result count
- [ ] Dialogs trap focus, close on Esc, return focus to the trigger
- [ ] Menus, tabs, and segmented controls follow ARIA Authoring Practices patterns
- [ ] Keyboard shortcuts for power users (accountants) are documented and do not clash with screen reader keys

## Forms
- [ ] Every input has a programmatic label
- [ ] Required fields indicated in text
- [ ] Errors announced and linked via `aria-describedby`; error summary on submit for long forms
- [ ] Units and currency included in the accessible name or description ("Quantity, bags")
- [ ] Date pickers usable by keyboard and allow typed input
- [ ] Correct `autocomplete` on login and profile fields

## Data tables
- [ ] Real `<table>` with `<th scope>` for tabular data
- [ ] Sortable headers use `aria-sort`
- [ ] Table caption or `aria-label` describing the data
- [ ] Mobile card view keeps label/value pairs readable by screen readers
- [ ] Virtualized lists keep correct `aria-rowcount` / `aria-rowindex`

## Dynamic content
- [ ] Toasts announced via a polite live region and stay long enough to read (or until dismissed)
- [ ] Alerts bar announced politely on new critical alerts, not on every render
- [ ] Sync status changes ("3 movements synced") announced politely
- [ ] Loading states announced (`aria-busy`)

## Charts
- [ ] Every chart has a text summary and a data table alternative
- [ ] Series distinguishable without color (labels, patterns, markers)
- [ ] Chart colors meet 3:1 against background

## Color and contrast
- [ ] Text 4.5:1, large text and UI components 3:1, in every theme
- [ ] Red alerts also use icon and text, never color alone
- [ ] Status badges readable for color-blind users

## Touch and motion
- [ ] Targets at least 24x24px (aim 44x44px)
- [ ] No drag-only interactions
- [ ] Respects `prefers-reduced-motion`

## Zoom and reflow
- [ ] Usable at 200% zoom and 320px width
- [ ] Text spacing overrides do not break layout
- [ ] Arabic text remains legible at all sizes (no clipping of diacritics)

## Verify before done
- [ ] axe (via @axe-core/playwright) on every route, both languages, zero serious or critical
- [ ] Keyboard-only run: login, record issue, confirm transfer, run a report
- [ ] Screen reader pass (NVDA + Chrome, TalkBack on Android) on movement entry and item card in Arabic and English
- [ ] Contrast report for all token color pairs
