# 01 Product UX and App Design

Users are storekeepers on site (phones, gloves, sun, bad network), accountants (desktop, numbers), stores managers, and management (dashboards). Design for the storekeeper first.

## Movement entry (the most-used screen) [v1]
- [ ] One screen, type selector (Receipt / Issue / Return / Transfer) as large segmented control
- [ ] Recording an issue takes under 30 seconds for a trained storekeeper
- [ ] Item picker searches code, English name, and Arabic name, tolerant of partial input and diacritics
- [ ] Recently used items and items in the current project shown first
- [ ] Current balance shown next to the selected item before entering quantity
- [ ] Over-issue blocked inline with the available balance shown, not only on submit
- [ ] Numeric inputs use `inputmode="decimal"` and show the unit beside the field
- [ ] Block/floor/apartment/element pickers come from project lists; last used values remembered
- [ ] Date defaults to today; back-dating clearly flagged
- [ ] Submit button reachable with the thumb, sticky at the bottom on mobile
- [ ] Clear confirmation after save (what was recorded, new balance), with "Record another" as the next action
- [ ] Works offline with the same flow (see checklist 07)

## Navigation and information architecture
- [ ] Navigation adapts to role: a storekeeper sees only what they can use
- [ ] Bottom navigation on mobile for the top 4 storekeeper actions; sidebar on desktop
- [ ] Current project always visible; project switcher only for roles that span projects
- [ ] Global search (items, transfers, documents) for manager roles
- [ ] Breadcrumbs or clear back paths on nested screens
- [ ] Deep links work for every screen (item card, transfer, report)

## Tables and lists
- [ ] Sortable columns, sticky header, numeric columns aligned to the end (right in LTR, left in RTL)
- [ ] Filters persist per user per screen and are visible as removable chips
- [ ] Pagination or virtualization for long lists (see checklist 03)
- [ ] On mobile, tables become cards with the 3 to 4 most important fields
- [ ] Voided movements visible as struck through with reason
- [ ] Running balance column on item card stays correct with filters applied
- [ ] Empty states explain why it is empty and what to do next
- [ ] Bulk actions only where safe; destructive bulk actions confirmed

## Dashboard
- [ ] Answers management's questions in one screen: total stock value, value per project, in-transit value, open alerts, most and least requested items
- [ ] Every number links to the report behind it
- [ ] Provisional values (price pending) visibly marked
- [ ] Date range control with sensible default
- [ ] Charts have legends at the bottom, readable labels, and a table alternative

## Alerts
- [ ] Red alert bar at top of screen and an alerts page, as specified
- [ ] Each alert says what happened, where, and what to do, with a direct action link
- [ ] Alerts can be acknowledged; acknowledged alerts move out of the main view but stay findable
- [ ] Alert fatigue avoided: grouped by type and project, not one row per movement

## Forms (all)
- [ ] Labels above fields, always visible
- [ ] Inline validation on blur with specific, translated messages
- [ ] Unsaved changes warning before navigating away
- [ ] Submit disabled while saving; no double submissions
- [ ] Server errors mapped to the field they belong to where possible

## Feedback and states
- [ ] Every async action has loading, success, and error states
- [ ] Skeletons for page loads; spinners only for short actions
- [ ] Toasts for non-blocking confirmations; dialogs only when a decision is needed
- [ ] Destructive actions (void, archive, cancel transfer) require a reason and confirmation, and say what will happen
- [ ] Optimistic UI only where the server will almost certainly accept (never for over-issue checks)
- [ ] Session replaced (`SESSION_REPLACED`), read-only (`SUBSCRIPTION_READ_ONLY`), seat and plan limit errors each have a dedicated, friendly screen or message with the next step

## Subscription and limits in the UI
- [ ] Seat counter ("2 of 3 used") wherever users are added
- [ ] Disabled "Add project" / "Add user" explains why and links to upgrade
- [ ] Trial days remaining visible to MANAGEMENT only
- [ ] Grace and read-only banners visible to all users, payment action shown to MANAGEMENT

## Design system
- [ ] Tokens for color, spacing (4/8px), type scale, radius, elevation, defined once in Tailwind config/theme
- [ ] Component library (shadcn/ui or Radix-based) with app-specific variants: money, quantity, status badge, alert, movement type badge
- [ ] Movement types and statuses have consistent colors and icons app-wide, never color alone
- [ ] Money always formatted the same way (KES, thousands separators, 2 decimals) through one helper
- [x] The money helper takes the currency from the company setting instead of assuming KES *(added 2026-12-10, partner feedback)*
  - M8 evidence (`50b5481`, D-073): `formatMoney` prints the digits only, with no currency word. The currency next to an amount comes from `useCompanyCurrency()` (session, then the cached reference offline, then KES). Tests: `MovementEntry.test.tsx` (EGP «سعر الوحدة (جنيه)»; a session without a currency falls back to KES) and `ItemCard.test.tsx`.
- [ ] Quantities formatted with unit through one helper
- [ ] Light theme default (outdoor readability); dark theme optional
- [ ] High contrast suitable for direct sunlight on site
- [ ] Tap targets 44px minimum; spacing suitable for gloved or hurried use

## Verify before done
- [ ] Timed test: a new user records a receipt, an issue, and a transfer on a mid-range Android; report times
- [ ] Screenshot every screen per role at 360px and 1440px, in Arabic and English
- [ ] List every error code and the UI message shown for it
- [ ] Grep components for raw hex/px values and inline number formatting; report zero
