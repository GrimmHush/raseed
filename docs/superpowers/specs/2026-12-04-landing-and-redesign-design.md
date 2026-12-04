# Landing page and UI redesign: design

Date: 2026-12-04. Branch: `landing-and-redesign`.

## Why

The owner raised two problems:

1. **Nobody can find out that Raseed exists or how it works.** A logged-out visitor to `/` goes straight
   to `/login`. Potential customers have nothing to read and no obvious way to start a trial.
2. **The app doesn't look professional and isn't friendly enough.** Every screen styles itself with
   Tailwind utilities on top of five small primitives (`components/ui`: Button, Input, Field,
   SelectField, Alert). The result is plain and inconsistent from one screen to the next.

The owner chose **Trello as the visual reference**: bold colour, white rounded cards on a soft
background, a coloured sidebar and generous spacing. Raseed is inspired by that feel. It does not copy
Trello's logo, illustrations, typeface or exact layouts.

Annual pricing stays as it is. Plans are 10× monthly and extra seats are 12× (ruling M6-a). The owner
confirmed this is correct.

## Decisions the owner made

- **Landing page approach A:** a public page inside the existing web app, not a separate marketing
  site. A logged-out visitor to `/` sees the landing page. A logged-in user at `/` still gets the
  dashboard.
- **Redesign approach 1:** build a shared design kit (tokens plus components) first, then move screens
  onto it in batches. The app stays usable between batches.
- **Colour direction B, deep teal.** Raseed keeps its own teal, deepened toward navy (gradient
  `#0f766e` → `#0c4a6e`), with Trello-style cards and layout. The blue option was rejected.
- **Language button placement:** in the landing page's top bar the language switch sits at the
  **end** of the bar, grouped with "Log in" and "Start free trial" (top-right in English, top-left in
  Arabic). It is not in the middle with the section links.
- **Landing page sections, as mocked up and accepted:** top bar, hero with a product preview, six
  feature cards, three plan cards, footer. The mockup is at
  `.superpowers/brainstorm/1111-1796400787/content/look-v1.html` (git-ignored scratch).

## Goals

- A logged-out visitor understands within one screen what Raseed is, who it's for and how to start a
  free trial, in English or Arabic.
- The landing page shows the real plan prices from the database and states the annual offer as
  "2 months free", which is true of the plan prices (10×).
- Every app screen sits in one consistent shell (sidebar, top bar, page header) and uses the same
  cards, tables, buttons, badges and empty states.
- Phones still come first for storekeepers. Every screen works at 360px wide, in both directions.

## Non-goals

- No behaviour, permission, API-contract or pricing changes, with four deliberate exceptions:
  - logged-out `/` shows Landing;
  - English is the default language;
  - the PWA `start_url` becomes `/login`;
  - the new public plans endpoint.
- No separate marketing site, blog, CMS, analytics or contact form.
- No redesign of the platform-admin console (`/platform/*`) in this work. It is internal, and it will
  pick up the new tokens automatically only where it already uses `brand-*` and the `ui` primitives.
- No dark mode.

## Anti-goals (this fails even if it technically works)

- RTL breaks anywhere, or physical left/right CSS creeps in. The `lint:rtl` check must stay green.
- A logged-in user sees the landing page flash before their dashboard while the session restores.
- The new shell makes storekeepers' phone workflow slower, for example by burying "Record movement"
  behind extra taps.
- Raseed ends up looking like a Trello clone: Trello's blue, its logo shapes or its illustrations.
- Existing tests are weakened to make restyled screens pass. Accessible names and roles stay the same.
  Tests change only where the structure really changed, such as nav moving into a sidebar.

## Constraints (from the project)

- Stack is fixed: React 18, Vite 6, Tailwind 3.4, react-router 7, react-i18next. Fonts stay IBM Plex
  Sans and IBM Plex Sans Arabic.
- Bilingual with RTL. The static default in `index.html` becomes English (see Landing page). Western digits in both languages
  (HANDOVER §12). Logical CSS only (`scripts/check-logical-css.mjs`).
- PWA with offline support. Workbox `navigateFallback` serves `index.html`, so `/` must work offline
  for a signed-in user, and the landing page must not break that.
- Print rules: `html[data-readonly] main` is hidden in print (D-054). The new shell must keep the page
  content inside `<main>`.
- Test suites: Vitest (web), Jest e2e (API), Playwright flows `e2e/*.spec.ts`, and the guide screenshot
  capture `e2e/capture-guide-screenshots.ts`. The guide images in `apps/web/public/guide/{en,ar}/`
  need regenerating once the screens they show have been restyled.
- Plan prices live in the `plans` table, never in code (HANDOVER §5).

## Approaches considered

**Landing page**

- **A. A public route in the existing SPA (chosen).** It reuses the styling, i18n and deploy. Its
  search-engine indexing is weaker than a static site's, which is mitigated by static meta tags in
  `index.html`.
- B. A separate static site. It would be the best for search engines, but it means a second deploy,
  duplicated translations and duplicated prices that drift.
- C. A static page added to the same Vite build. It conflicts with `/` being the dashboard and with
  the service worker's navigation fallback.

**Redesign**

- **1. A design kit, then screens in batches (chosen).** It is reviewable and keeps the app working
  throughout.
- 2. Change only colours and fonts. It's quick, but it doesn't fix inconsistent layouts.
- 3. A Trello-style board metaphor. It doesn't suit ledgers and quantity tables.

## Design

### Tokens (`tailwind.config.ts`, `index.css`)

- `brand` becomes a full teal scale (50–950), with 700 = `#0f766e`, and a `navy` accent at
  `#0c4a6e` for gradients. `bg-brand-gradient` is a utility for the sidebar, the landing page hero
  and the auth screens.
- Surfaces: the app background is a soft neutral (`#f7f8f9`) and cards are white. Body text is a
  deep blue-grey (`#172b4d` family), which reads softer than pure slate-900.
- Radii: 8px for controls, 12px for cards and dialogs. Shadows: one subtle card shadow and one raised
  shadow for menus and dialogs.
- Status colours (success, warning, danger, info) as named tokens, so badges and alerts stop choosing
  ad-hoc colours.
- `theme-color` in `index.html` and the PWA manifest move to the new teal.

### Design kit (`apps/web/src/components/ui/`)

Restyle the existing primitives and keep their props and accessible names: Button (primary, secondary,
ghost and danger variants, plus sizes), Input, Field, SelectField, Alert. Add:

- `PageHeader`: a title, an optional subtitle and an optional primary-action slot.
- `Card`, plus `StatTile` for the dashboard figures.
- `DataTable` styling: a header row, row hover, numeric columns aligned to the end. Phones keep the
  existing card or scroll behaviour each table already has (`CardTable`).
- `Badge` (status pill), `EmptyState` (icon, title, body, action) and a `Dialog` frame that
  `ConfirmDialog`, `VoidDialog` and the others adopt.
- Icons: the builder adds `lucide-react` (tree-shaken, MIT). Icons that point a direction must be
  mirrored in RTL.

### App shell

- **Desktop (≥1024px):** a fixed sidebar on the **start** side with the brand gradient. It holds the
  logo and company name, the main links (Dashboard, Items, Record movement, Transfers, Plan, Assets,
  Alerts, Reports, Edit requests, Import) and a "Settings" group (Users, Projects, Company, Custom
  fields, Billing, Audit log). Role filtering stays exactly as `NAV_ENTRIES` does it now. The pending
  edit-request badge moves with its link. The top bar over the content holds the sync indicator,
  language toggle and sign-out.
- **Phone and tablet (<1024px):** a top bar with a menu button opens the sidebar as a drawer from the
  start side. Escape and the backdrop close it, focus is trapped while it's open and it closes when
  the route changes. For storekeepers and stores managers a "Record movement" action stays visible in
  the top bar, one tap away as it is now.
- The banners (update, subscription, alert) stay at the top of the content column, above the page
  header.
- Every route's content stays inside `<main>`.

### Landing page (`routes/Landing.tsx`)

- **Routing:** `/` renders a gate. While the session is `restoring`, it shows a neutral splash (the
  logo on the soft background) so neither screen flashes. With a session, it shows the Dashboard
  exactly as now. **Without one, everyone sees Landing** (owner's decision). This includes people who
  have signed in before and have now signed out or expired.
  - Other protected routes keep `RequireAuth`'s redirect to `/login`. Only `/` changes.
  - If the auth layer holds a `notice` (signed in on another device, session expired, account
    deactivated), Landing shows it as a dismissible banner under the top bar with a "Log in" button.
    The explanation is not lost.
  - *Builder's call:* the installed PWA's `start_url` changes from `/` to `/login`, so a storekeeper
    opening the home-screen app goes straight to the login form. `/login` must redirect a signed-in
    user to `/` (add it if missing), so a signed-in storekeeper still lands on the dashboard.
  - `/login` and `/signup` are otherwise unchanged. Both gain a link back to the landing page
    (the logo). "Log in" goes
  to `/login`, and every "Start free trial" goes to `/signup`.
- **Top bar:** the logo on the start side. "Features" and "Pricing" anchor links in the middle, hidden
  on phones. The language toggle, "Log in" and "Start free trial" grouped at the end.
- **Hero:** the brand gradient, a headline, a supporting paragraph, the main call to action, the
  small print "7-day free trial · No card needed · English and Arabic", and a product preview built
  in HTML/CSS (KPI tiles and value-by-project bars) so it localises and mirrors in RTL. It is not a
  screenshot.
- **Features (six cards):** works offline on site; transfers between projects; reports in PDF and
  Excel; low-stock alerts; import from Excel; a role for everyone. The wording follows the mockup.
- **Pricing:** three cards (Basic, Professional, Enterprise) with the monthly price, project limit and
  "3 users per project". Professional is marked "Popular". There's an "extra users 2,000 KES/month"
  line, and the annual line reads "Pay annually and get 2 months free", shown only when every plan's
  annual price is 10× its monthly price, so the claim can't go stale. A monthly/annual toggle shows
  the annual price.
- **Final call to action and footer:** a repeat of the trial button, the copyright, Log in and the
  language toggle.
- **Default language (owner's decision):** a visitor with no stored choice gets **English**.
  - `detectLocale()` falls back to `en` instead of `ar`.
  - `index.html`'s static `lang="en" dir="ltr"` flips to Arabic before first paint when
    `raseed.locale === 'ar'`, which reverses the current script.
  - A stored choice, from the toggle or a user's saved preference, always wins, so existing Arabic
    users see no change.
  - Tests that assume Arabic first are updated to state the language they need. This is a real change
    of default, not a weakened test.
- **SEO:** static English `<title>`, `<meta name="description">` and Open Graph tags in
  `index.html`. Landing also sets `document.title` per language.
- **Copy:** English and Arabic in a new `landing` i18n namespace. The builder drafts the Arabic. The
  owner's Arabic-speaking partner should review it before launch (recorded as a client question).

### New server surface

- `GET /public/plans`: `@Public()`, no tenant. It returns the same price list as `GET /billing/plans`
  (id, monthly, annual, max projects, seats per project, extra-seat price) and no company data. It
  gets its **own** throttle bucket (per IP, in memory, with a generous default such as 60 requests a
  minute, overridable through `config/env.ts`). It must never share the login or signup buckets,
  because landing-page loads from a shared office IP must not use up login attempts. It also needs an
  e2e test. *Builder's call (from the review).* If it fails, the landing page
  shows the plans without prices and a "See pricing after sign-up" line rather than an error.

### Screen batches

Every batch keeps behaviour identical and the existing tests green.

1. **Tokens, kit and shell.** Every screen gets the new frame at once.
2. **Landing page, plus Login and Signup.** Auth screens get a split layout: brand gradient panel
   and form card. On phones the form comes first.
3. **Dashboard, Items/Catalog, Item card, Record movement.**
4. **Transfers (list, new, detail), Plan, Assets, Alerts, Reports, Edit requests, Imports, Sync
   issues.**
5. **Settings:** Users, Projects and lists, Company, Custom fields, Billing, Audit log. Then
   regenerate the guide screenshots.

Each batch is checked in a browser at 360px and 1280px, in English and Arabic, before it's done.

## Left to the builder

- Exact component APIs, file split and class names inside the kit.
- The icon choice per nav entry and feature card.
- The final English wording within the agreed sections, and the Arabic draft.
- How each existing table looks on phones within the kit, provided it doesn't scroll sideways.
