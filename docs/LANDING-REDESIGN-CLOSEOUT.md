# Landing page and teal redesign close-out

Branch `landing-and-redesign`, off `master`. Plan: `docs/superpowers/plans/2026-12-04-landing-and-redesign.md`;
spec: `docs/superpowers/specs/2026-12-04-landing-and-redesign-design.md`. `git log --oneline master..landing-and-redesign`
lists the commits (twelve tasks plus their review fix rounds).

## What shipped

- A public landing page at logged-out `/` (and any unknown path): hero, features, pricing read from the
  new public endpoint `GET /public/plans`, final call to action (D-064, D-065).
- English is the default language. A stored choice still wins.
- One teal design: tokens in `tailwind.config.ts`, a UI kit in `apps/web/src/components/ui/`, a sidebar
  (from 1024px) and a drawer (below it) in place of the old header, and every screen moved onto the kit (D-066).
- Login and signup restyled to match.
- The import guide screenshots were retaken in both languages with the new look.

## State of the suites

| suite | result | command |
|---|---|---|
| lint (includes `lint:rtl`) | clean | `pnpm lint` |
| shared | 279 | `pnpm --filter @raseed/shared test` |
| api unit | 531 across 50 suites | `pnpm --filter @raseed/api test` |
| web | 1,008 across 81 files | `pnpm --filter @raseed/web test` |
| api e2e | 1,071 across 57 suites | `pnpm --filter @raseed/api test:e2e` |
| browser | 16 (12 before, plus 4 in `e2e/landing.spec.ts`) | `pnpm exec playwright test` |

The browser suite starts every context Arabic-first (`e2e/arabic-first.storage.json`), because the specs
assert Arabic text. `landing.spec.ts` overrides that with an empty state to test the real default.

## What the browser suite caught

Four things only a real browser showed; all fixed in Task 12:
- **Focus after the password dialog.** Closing the temporary-password dialog did not return focus to the
  button that opened it: the page behind a native modal cannot take focus until the dialog is out of the tree.
  `Users.tsx` now removes the dialog (`flushSync`) before it hands focus back.
- **Phone navigation.** Below 1024px the links live in the drawer, so `m1-flow` opens it first.
- **A removed element id.** The password dialog lost `#temporary-password-body`; the two specs that read the
  password now find the `code` element inside the dialog.
- **Sign-out lands on the landing page.** `auth-session` raced the sign-out request with its next `goto`;
  it now waits for the landing heading.
- **The guide config's `en` project** used the Arabic storage state; it now uses the English default.

## The builder's calls

Each of these is reversible and cheap to change.
1. **Logged-out `/` and unknown paths show the landing page; every other protected route goes to `/login`.**
   Recorded in D-065. This branch changed the PWA `start_url` from `/` to `/login`, so an installed app opens at
   sign-in (the login screen shows the splash while a signed-in user's session restores). The manifest gains
   `id: '/'` so an existing install keeps its identity.
2. **English is the default.** The existing browser specs and web tests pin Arabic through a shared setup so
   their Arabic assertions stay meaningful.
3. **Arabic landing text is the builder's draft.** It has not been reviewed by a native reader.
4. **Plan prices on the landing page come from the database, not from copy.** Changing a price in the
   plans table changes the page. The public endpoint has its own throttle bucket (D-064).
5. **"Popular" badge sits on Professional.** The spec chose it; nothing in the data says which plan sells best.
6. **Chart bars and every status colour moved to the tokens.** No raw red, amber, emerald or blue palette class
   is left outside the platform console (which the spec excludes); neutral `slate-*` stays for borders and
   dividers (D-066).
7. **Design-kit rules are binding for new screens** (D-066).

## Questions for the client

1. **The Arabic landing text needs review by the business partner** (`apps/web/src/locales/ar/landing.json`).
   Wording, tone, and the footer line in particular. Nothing else blocks on it.
2. **Should the "Popular" badge stay on Professional?** It is one line to move or remove.

## Minor items not fixed

Parked by the review rounds, grouped by task. None blocks release; they are listed so they are not lost.
(The chart bar colour was fixed by ruling T9-a and is not listed.)

**Task 1 (language default, Arabic-first test pin)**
- A login test for restoring the stored language is missing.
- A redundant `setLocale` call in a test.
- The Signup test title is misleading.

**Task 2 (public plans endpoint)**
- A comment line in `auth.throttle.ts` (line 15) is too long.
- No test shows the platform-login and public throttle buckets are isolated.
- The `PlanIdValue` cast is unchecked.

**Task 3 (tokens and base components)**
- Button tests only assert that the classes differ.
- No counter-case for a writable subscription.
- The Alert success tone is untested.
- The primary button hover (brand-600) has about 3.7:1 contrast; consider brand-800.
- No test pins the white background on an invalid Input.

**Task 4 (UI kit)**
- `ConfirmDialog` has a dead `id` prop and call sites still pass it.
- `Badge` duplicates the `InactiveBadge` in AssetDialogs.
- Modal and VoidDialog bypass the footer slot.
- Cancel plus a native close can call `onClose` twice (harmless for current callers).

**Task 5 (app shell)**
- The pending count is fetched twice on phones (the sidebar is always mounted).
- The brand block is duplicated in Sidebar and MobileDrawer.
- `MOVEMENT_ROLES` is defined twice.
- The comment in `Users.tsx` about inert overstates.
- No test for a route change without a click closing the drawer.
- Children are not re-indented inside the shell.
- The drawer dialog and the nav share an accessible name.
- Printing a wide paper shows the sidebar (cosmetic).

**Task 6 (landing page)**
- The hero preview hard-codes "KES 14.2M"; use `formatMoney` or add a comment.
- The white call-to-action styling is duplicated with `!` overrides; extract a shared constant.
- The notice banner sits outside `<main>`.
- The dismissed state does not reset when the notice changes.
- The Arabic footer adds "all rights reserved" (for partner review).
- The Task 6 report lacked command output.
- Task 6 also surfaced a `dec(): undefined` throw in `formatMoney` on the Dashboard against the local API; it was parked for Task 9 and final verification and was not seen again in the Task 12 browser runs.

**Task 7 (landing pricing)**
- The Monthly/Annual radio group on the landing pricing section lacks a roving tab index and arrow-key support.
- An empty plans list shows no cards and no "unavailable" line.
- The interval toggle is shown in the failed state.
- Only a 500 failure is tested (429, network and schema failures are not).
- No unmount test.
- Arabic "حتى n مشاريع" is ungrammatical for n above 10.
- The Arabic pricing test covers only the monthly interval.

**Task 8 (login and signup)**
- The absolutely positioned language toggle may overlap the logo at very narrow widths (checked fine at 360px).
- White-on-gradient contrast is unchecked.

**Task 9 (dashboard, items, catalog)**
- `StatTile` lost its dimmed loading dash.
- `ItemCard`'s `!canAsk` EmptyState sits outside the Card.
- `ItemForm` is not re-indented.
- The Catalog list is hand-styled with slate borders.
- The Dashboard empty-state heading is left-aligned while its body is centred.

**Task 10 (transfers, plan, assets, alerts, reports, imports, sync)**
- Alerts row dividers are invisible (danger-50 on danger-50).
- No single-h1 test for `AssetDetail`.
- ImportGuide card titles are smaller than the step headings.

**Task 11 (settings, billing)**
- The `SubscriptionBanner` warning is now warning-50: contrast fell from 9:1 to 4.8:1; consider warning-100 or a border.
- `AlertBanner` hover is lighter (danger-600).
- The Billing invoice date cell lost `tabular-nums`.
- `CompanySettings` and `Projects` have `</form>` indentation off.
- `AuditLog` duplicates the Card classes by hand.

**Task 12 (browser suite)**
- `Billing.test.tsx` timed out once in a full `pnpm test` run under load (a 26-test file that took about 9.6 s); it passed alone and on a full rerun.
- `Users.test` does not pin that the password dialog is removed before focus returns to the opener.
- `m1-flow` line 495 clicks `nav.movements` directly instead of going through `goTo`.

## Review focus notes

- **Price list down.** The failed-price state shows plan names but not limits: limits come from the API's
  `/public/plans` response, which is the call that failed. The plan's wording ("names, limits") was off;
  the code is right.

## Left on the owner's machine

- The local dev database `raseed_dev` holds throwaway companies from the build ("Task Nine Co",
  "T10 Check Co", user `t11-sm@example.com`). Delete them whenever convenient. The test database is
  reset by its own runs.
