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
| web | 1,002 across 81 files | `pnpm --filter @raseed/web test` |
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

## The builder's calls

Each of these is reversible and cheap to change.
1. **Logged-out `/` and unknown paths show the landing page; every other protected route goes to `/login`.**
   Recorded in D-065. The PWA `start_url` stays `/login`, so an installed app opens at sign-in.
2. **English is the default.** The existing browser specs and web tests pin Arabic through a shared setup so
   their Arabic assertions stay meaningful.
3. **Arabic landing text is the builder's draft.** It has not been reviewed by a native reader.
4. **Plan prices on the landing page come from the database, not from copy.** Changing a price in the
   plans table changes the page. The public endpoint has its own throttle bucket (D-064).
5. **"Popular" badge sits on Professional.** The spec chose it; nothing in the data says which plan sells best.
6. **Chart bars and every status colour moved to the tokens.** No blue remains.
7. **Design-kit rules are binding for new screens** (D-066).

## Questions for the client

1. **The Arabic landing text needs review by the business partner** (`apps/web/src/locales/ar/landing.json`).
   Wording, tone, and the footer line in particular. Nothing else blocks on it.
2. **Should the "Popular" badge stay on Professional?** It is one line to move or remove.

## Minor items not fixed

The review rounds parked these. None blocks release; they are listed so they are not lost:
- Password dialog has lost `aria-describedby` (Dialog could take a `describedBy` prop).
- The pending-count request is made twice on phones (sidebar always mounted); resizing to desktop with the
  drawer open leaves the page inert.
- Drawer: roving tab index and arrow keys are missing on the billing interval radio group.
- Plan and asset numeric cells are end-aligned under start-aligned headers.
- Alerts row dividers are invisible (danger-50 on danger-50); the subscription warning banner is less
  visible than before (contrast 4.8:1, was 9:1).
- `document.title` is not restored when the landing page unmounts.
- Several small duplications (brand block in Sidebar and MobileDrawer, `MOVEMENT_ROLES` defined twice).

## Left on the owner's machine

- The local dev database `raseed_dev` holds throwaway companies from the build ("Task Nine Co",
  "T10 Check Co", user `t11-sm@example.com`). Delete them whenever convenient. The test database is
  reset by its own runs.
