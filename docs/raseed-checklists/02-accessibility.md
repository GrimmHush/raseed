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
- [ ] Keyboard-only run: login, record issue, confirm transfer, run a report
- [ ] Screen reader pass (NVDA + Chrome, TalkBack on Android) on movement entry and item card in Arabic and English
- [ ] Contrast report for all token color pairs
