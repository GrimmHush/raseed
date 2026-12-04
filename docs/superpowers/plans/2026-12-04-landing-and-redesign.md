# Landing Page and UI Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give logged-out visitors a bilingual landing page at `/`, and move every tenant screen onto a
teal, Trello-inspired design kit and app shell, without changing behaviour beyond the four deliberate
exceptions in the spec.

**Architecture:**
- Tokens live in `tailwind.config.ts`, and the kit lives in `apps/web/src/components/ui/`.
- A new `AppShell` replaces `AppHeader`. It provides the sidebar, the drawer and the top bar, and each
  route keeps its own `<main>` inside it.
- `/` becomes a gate: a splash while the session restores, the Dashboard when signed in, Landing
  otherwise.
- Landing reads prices from a new throttled `GET /public/plans`.

**Tech Stack:** React 18, Vite 6, Tailwind 3.4, react-router 7, react-i18next, Vitest + Testing
Library, NestJS + @nestjs/throttler, Jest e2e, Playwright, and `lucide-react` (new).

**Spec:** `docs/superpowers/specs/2026-12-04-landing-and-redesign-design.md`. Read it before any task.

## Global Constraints

**Colours and fonts**
- Brand: teal `brand` scale with `brand-700 = #0f766e`; gradient `#0f766e` → `#0c4a6e` (`navy`).
- Do not use Trello's blue, its logo shapes or its illustrations.
- Fonts stay IBM Plex Sans and IBM Plex Sans Arabic. No dark mode.

**Layout and direction**
- Logical CSS only (`ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`, `text-start`). `pnpm lint:rtl` must
  pass.
- Icons that point a direction get `rtl:-scale-x-100`.
- Western digits in both languages. Format numbers with `formatInt` and `formatMoney` from
  `@raseed/shared`.
- Every route's content stays inside one `<main>`, which the D-054 print rule hides.
- Every screen must work at 360px wide with no horizontal page scroll, in both `dir="ltr"` and
  `dir="rtl"`.

**Tests**
- Keep accessible names and roles. Change a test only where the structure really changed (nav into a
  sidebar, `/` showing Landing, English default). Say why in the commit message.

**Behaviour changes allowed (spec non-goals)**
- Logged-out `/` shows Landing.
- English is the default language.
- PWA `start_url` is `/login`.
- `GET /public/plans`.

Nothing else changes behaviour.

**Prices**
- Prices come from the `plans` table, never from constants.
- The "2 months free" line shows only when every plan's `annualPriceKes === 10 * monthlyPriceKes`.

**Decisions log**
- Record decisions as D-064 onward, newest first, at the top of `docs/DECISIONS.md` in its existing
  format.

## Review Focus

1. **Cold start while signed in:** a signed-in user opening `/` must never see Landing flash while the
   session restores. Pinned in Task 6: with `restoring: true`, the gate renders the splash and no
   Landing heading.
2. **Offline cold start:** a signed-in storekeeper opening the app offline gets a session from the
   snapshot (`offline: true`, a non-null `session`). They must get the Dashboard frame, not Landing.
   Pinned in Task 6.
3. **Price list down:** `/public/plans` failing (500, network error or 429) must leave Landing
   readable, with plan names, limits and a "See pricing after sign-up" line instead of prices. Pinned
   in Task 7.
4. **Shared office IP:** public price reads from a shared office IP must not use up login attempts,
   and logins must not use up price reads. Pinned in Task 2.
5. **Signed out for a reason:** a user signed out because of `SESSION_REPLACED` must still see why,
   now on Landing. Pinned in Task 6.

---

## File Structure

**API**
- `apps/api/src/public/public.controller.ts`: `GET /public/plans`, `@Public()`, its own throttle
  bucket.
- `apps/api/src/public/public.module.ts`: the module, registered in `app.module.ts`.
- `apps/api/src/billing/plan-view.ts`: `planView` moved out of `billing.service.ts` so both
  controllers use one mapper.
- `apps/api/src/auth/auth.throttle.ts`: adds `PUBLIC_THROTTLER`.
- `apps/api/src/config/env.ts`: `PUBLIC_RATE_LIMIT` and `PUBLIC_RATE_TTL`.
- `apps/api/test/public-plans.e2e-spec.ts`: the e2e test for the endpoint.

**Web, design kit**
- `apps/web/tailwind.config.ts` and `src/index.css`: the tokens.
- `src/components/ui/`: Button, Input, Field, SelectField, Alert (restyled), plus PageHeader, Card,
  StatTile, Badge, EmptyState, Dialog and `table.ts` (new).

**Web, shell**
- `src/components/shell/AppShell.tsx`: the app frame.
- `src/components/shell/Sidebar.tsx`: the nav column.
- `src/components/shell/MobileDrawer.tsx`: the nav on phones and tablets.
- `src/components/AppNav.tsx`: keeps `NAV_ENTRIES` with `group` and `icon` added, and renders the links
  for the Sidebar.
- `src/components/AppHeader.tsx`: deleted once every route uses `AppShell`.

**Web, landing**
- `src/routes/HomeGate.tsx`: the `/` gate.
- `src/routes/landing/Landing.tsx`: the page.
- `src/routes/landing/LandingTopBar.tsx`, `LandingHero.tsx`, `LandingFeatures.tsx`,
  `LandingPricing.tsx` and `LandingFooter.tsx`: the sections.
- `src/api/publicPlans.ts`: fetches the public price list.
- `src/locales/{en,ar}/landing.json`: the landing text.

**Web, auth**
- `src/components/AuthScreen.tsx`: the split layout.
- `src/routes/Login.tsx`: redirects a signed-in user to `/`.

**Web, i18n and PWA**
- `src/i18n/index.ts`, `index.html` and `vite.config.ts` (the manifest).

**E2E**
- `e2e/arabic-first.storage.json`: the new storage state.
- `playwright.config.ts` and `playwright.guide.config.ts`: their `use.storageState` setting.

---

### Task 1: English by default, PWA opens on login

**Files:**
- Modify: `apps/web/src/i18n/index.ts` (`detectLocale`), `apps/web/index.html`, `apps/web/vite.config.ts`
  (`pwaOptions.manifest`), `apps/web/src/routes/Login.tsx`, `apps/web/src/test/setup.ts`,
  `playwright.config.ts`, `playwright.guide.config.ts`
- Create: `e2e/arabic-first.storage.json`
- Test: `apps/web/src/i18n/i18n.test.ts`, `apps/web/src/pwa/pwaConfig.test.ts`,
  `apps/web/src/routes/Login.test.tsx`

**Interfaces:**
- Produces: `detectLocale(): LocaleValue`, which returns the stored choice or `Locale.EN`.
  `pwaOptions.manifest` has `start_url: '/login'`, `lang: 'en'` and `dir: 'ltr'`.

- [ ] **Step 1: Write the failing tests**
  - `i18n.test.ts`: rename `'defaults to Arabic when nothing is stored'` to
    `'defaults to English when nothing is stored'` and expect `i18n.language` to be `'en'`. Add
    `'keeps a stored Arabic choice'`: set `localStorage.setItem('raseed.locale', 'ar')`, run `initI18n`
    and expect `'ar'`.
  - `pwaConfig.test.ts`: add `expect(pwaOptions.manifest).toMatchObject({ start_url: '/login', lang: 'en', dir: 'ltr' })`.
  - `Login.test.tsx`: add `'sends a signed-in user to the dashboard'`. Mock `useAuth` with a session,
    render `/login` in a `MemoryRouter` with a `/` route that renders `"home"`, and expect `"home"` on
    screen.

- [ ] **Step 2: Run them and confirm they fail**

  Run: `pnpm --filter @raseed/web exec vitest run src/i18n src/pwa src/routes/Login.test.tsx`

  Expected: the three new assertions fail.

- [ ] **Step 3: Implement**
  - `detectLocale` falls back to `Locale.EN`. Keep `fallbackLng` as it is.
  - `index.html` becomes static `lang="en" dir="ltr"`. The inline script now flips to `ar` and `rtl`
    when `localStorage['raseed.locale'] === 'ar'`, and keeps its `logical-css-ignore` comment.
  - The manifest gets `lang: 'en'`, `dir: 'ltr'` and `start_url: '/login'`.
  - `Login` returns `<Navigate to="/" replace />` when `session` is set and `restoring` is false.

- [ ] **Step 4: Pin Arabic where existing tests assume it**
  - In `src/test/setup.ts`'s `beforeEach`, add
    `localStorage.setItem('raseed.locale', 'ar')` after `resetLocalStore()`, with this comment:
    "Most suites were written Arabic-first; the product default is now English (spec 2026-12-04).
    Suites that test the default clear storage themselves."
  - Create `e2e/arabic-first.storage.json`:
    `{"cookies":[],"origins":[{"origin":"http://localhost:5173","localStorage":[{"name":"raseed.locale","value":"ar"}]}]}`.
  - Set `use.storageState: './e2e/arabic-first.storage.json'` in both Playwright configs.

- [ ] **Step 5: Run the web suite**

  Run: `pnpm --filter @raseed/web test`

  Expected: PASS. If a suite still fails because of language, give it an explicit `setLocale` rather
  than weakening an assertion.

- [ ] **Step 6: Commit**: `feat(web): English by default, installed app opens on login`

---

### Task 2: `GET /public/plans` with its own throttle bucket

**Files:**
- Create: `apps/api/src/billing/plan-view.ts`, `apps/api/src/public/public.controller.ts`,
  `apps/api/src/public/public.module.ts`, `apps/api/test/public-plans.e2e-spec.ts`
- Modify: `apps/api/src/billing/billing.service.ts` (import `planView`, delete the local copy),
  `apps/api/src/auth/auth.throttle.ts`, `apps/api/src/auth/auth.controller.ts`,
  `apps/api/src/config/env.ts`, `apps/api/src/app.module.ts`, `.env.example` if it lists the auth
  rate variables, and `docs/DECISIONS.md` (D-064)

**Interfaces:**
- Produces:
  - `planView(p: Plan): BillingPlan`;
  - `PUBLIC_THROTTLER = 'public'`;
  - `GET /public/plans → { plans: BillingPlan[] }`, the same shape and order as `GET /billing/plans`.
- Env: `PUBLIC_RATE_LIMIT` (int > 0, default 60) and `PUBLIC_RATE_TTL` (seconds, default 60).

- [ ] **Step 1: Write the failing e2e tests** in `public-plans.e2e-spec.ts`. Follow the structure of
  `auth-throttle.e2e-spec.ts`: env set before boot, `resetEnvCache()`.
  - `'serves the price list without a session'`: `GET /public/plans` with no auth returns 200, and
    `z.object({ plans: z.array(billingPlanSchema) }).strict()` parses the body. Expect
    `plans.map(p => p.id)` to equal `['BASIC', 'PROFESSIONAL', 'ENTERPRISE']` and BASIC to have
    `monthlyPriceKes: 10000` and `annualPriceKes: 100000`.
  - `'throttles on its own bucket'`: with `PUBLIC_RATE_LIMIT=3`, the 4th request is 429.
  - `'does not spend login attempts'`: with `PUBLIC_RATE_LIMIT=3` and `AUTH_LOGIN_RATE_LIMIT=2`, send 3
    public reads, then 2 logins with a wrong password. Both logins return 401, not 429.
  - `'login does not spend public reads'`: the reverse. 2 logins at the limit, then a public read
    returns 200.
  - In `auth-throttle.e2e-spec.ts`, add `PUBLIC_RATE_LIMIT` to any env block that lists all the limits.

- [ ] **Step 2: Run them and confirm they fail**

  Run: `pnpm --filter @raseed/api test:e2e -- public-plans`

  Expected: 404 on `/public/plans`.

- [ ] **Step 3: Implement**
  - Add the env vars next to `AUTH_SIGNUP_RATE_TTL`.
  - Add the third throttler in `authThrottlerOptions()`, reading the env per request like the others.
  - Both auth routes get `[PUBLIC_THROTTLER]: true` added to their `@SkipThrottle`.
  - `PublicController` is `@Controller('public')`. `plans()` has `@Get('plans')`, `@Public()`,
    `@UseGuards(ThrottlerGuard)` and `@SkipThrottle({ [LOGIN_THROTTLER]: true, [SIGNUP_THROTTLER]: true })`.
    It reads through `PrismaService.raw.plan.findMany` with
    `orderBy: [{ monthlyPriceKes: 'asc' }, { id: 'asc' }]`. `plans` has no RLS (migration m0_rls).
    Do not use `unsafeCrossTenantAuth`.
  - Update the doc comment in `auth.throttle.ts` to name three buckets.
  - D-064: why the endpoint exists, why it has its own bucket and its default limits.

- [ ] **Step 4: Run the tests**

  Run: `pnpm --filter @raseed/api test:e2e -- public-plans auth-throttle billing`, then
  `pnpm --filter @raseed/api test`

  Expected: PASS.

- [ ] **Step 5: Commit**: `feat(api): public price list with its own throttle bucket (D-064)`

---

### Task 3: Design tokens and restyled primitives

**Files:**
- Modify: `apps/web/tailwind.config.ts`, `apps/web/src/index.css`, `apps/web/index.html`
  (`theme-color`), `apps/web/src/components/ui/{Button,Input,Field,SelectField,Alert}.tsx`,
  `apps/web/package.json` (add `lucide-react`)
- Test: `apps/web/src/components/ui/tokens.test.ts` (new), `Button.test.tsx` (new), and the existing
  Field and SelectField tests

**Interfaces:**
- Produces, as Tailwind theme keys:
  - `brand` 50–950, with `brand-700 #0f766e`;
  - `navy` `#0c4a6e`;
  - `surface` `#f7f8f9`;
  - `ink` DEFAULT `#172b4d`, muted `#44546f`, subtle `#626f86`;
  - `success`, `warning`, `danger` and `info`, each with `50`, `600` and `700`;
  - `borderRadius.card` `12px` and `borderRadius.control` `8px`;
  - `boxShadow.card` `0 1px 2px rgba(9,30,66,.12)` and `boxShadow.raised` `0 8px 24px rgba(9,30,66,.18)`;
  - `backgroundImage['brand-gradient']` `linear-gradient(135deg,#0f766e,#0c4a6e)`, used as
    `bg-brand-gradient`.
- Produces: `Button` with `variant?: 'primary' | 'secondary' | 'ghost' | 'danger'` (default
  `'primary'`) and `size?: 'sm' | 'md'` (default `'md'`). All existing props are unchanged.

- [ ] **Step 1: Write the failing tests**
  - `tokens.test.ts`: import the config and expect `brand[700]` to be `'#0f766e'`, `navy` to be
    `'#0c4a6e'`, and `backgroundImage['brand-gradient']` to contain both hexes.
  - `Button.test.tsx`: expect `'danger'` and `'secondary'` to render with distinct classes. Expect
    `writes` to still disable it when the subscription is read-only (reuse `subscriptionFixtures`), and
    `loading` to set `aria-busy`.

- [ ] **Step 2: Run them and confirm they fail**

  Run: `pnpm --filter @raseed/web exec vitest run src/components/ui`

- [ ] **Step 3: Implement**
  - Add the tokens.
  - `body` gets `bg-surface text-ink`.
  - `theme-color` and the manifest `theme_color` stay `#0f766e`.
  - Restyle the primitives: `rounded-control` controls with a visible `focus-visible` ring in
    `brand-600`.
  - `Alert` tones map to the status tokens.
  - Run `pnpm --filter @raseed/web add lucide-react`.

- [ ] **Step 4: Run the checks**

  Run: `pnpm --filter @raseed/web test && pnpm lint`

  Expected: PASS.

- [ ] **Step 5: Commit**: `feat(web): teal design tokens and restyled primitives`

---

### Task 4: New kit components

**Files:**
- Create in `apps/web/src/components/ui/`: `PageHeader.tsx`, `Card.tsx`, `StatTile.tsx`, `Badge.tsx`,
  `EmptyState.tsx`, `Dialog.tsx`, `table.ts`, and a `.test.tsx` for each component
- Modify: `apps/web/src/components/ConfirmDialog.tsx`, `VoidDialog.tsx`, `TemporaryPasswordDialog.tsx`
  and the dialogs in `AssetDialogs.tsx`, to adopt `Dialog`

**Interfaces (produced; later tasks use exactly these):**
- `PageHeader({ title: string; subtitle?: ReactNode; actions?: ReactNode })` renders an `<h1>`.
- `Card({ title?: string; actions?: ReactNode; children; className?: string })`. When `title` is set,
  it renders a `<section aria-labelledby>` with an `<h2>`.
- `StatTile({ label: string; value: string; to?: string; tone?: 'default' | 'danger' })`. It is a
  `Link` when `to` is set.
- `Badge({ tone: 'neutral' | 'success' | 'warning' | 'danger' | 'info'; children })`.
- `EmptyState({ icon?: LucideIcon; title: string; body?: ReactNode; action?: ReactNode })`.
- `Dialog({ open: boolean; onClose: () => void; title: string; children; footer?: ReactNode })`. It
  wraps the existing `<dialog>` + `showModal` pattern, with the title as the accessible name.
- `table.ts` exports the class-name constants `TABLE`, `TH`, `TD` and `TD_NUM` (numbers aligned to the
  end, `tabular-nums`), plus `TABLE_WRAP` (`overflow-x-auto` inside the card, never on the page).

- [ ] **Step 1: Write the failing tests**
  - `PageHeader` renders a heading of level 1 with the title, and the actions.
  - `Card` with a title is a region named by that title.
  - `StatTile` with `to` is a link whose name includes label and value.
  - `EmptyState` shows its title and action.
  - `Dialog` with `open` has role `dialog` named by the title. Escape (the `cancel` event) calls
    `onClose`.
  - The existing `VoidDialog.test.tsx` still passes unchanged.

- [ ] **Step 2: Run them and confirm they fail**

  Run: `pnpm --filter @raseed/web exec vitest run src/components`

- [ ] **Step 3: Implement**, adopting `Dialog` in the four dialog files. Keep each one's accessible
  names.

- [ ] **Step 4: Run the checks**

  Run: `pnpm --filter @raseed/web test && pnpm lint`

  Expected: PASS.

- [ ] **Step 5: Commit**: `feat(web): page header, card, stat tile, badge, empty state and dialog`

---

### Task 5: App shell, with every route moved onto it

**Files:**
- Create: `apps/web/src/components/shell/{AppShell,Sidebar,MobileDrawer}.tsx` and `AppShell.test.tsx`
- Modify: `apps/web/src/components/AppNav.tsx` and `AppNav.test.tsx`, all 27 route files that render
  `<AppHeader />` (the list is in `grep -l AppHeader apps/web/src/routes/*.tsx`), and `NeedsConnection.tsx`
- Delete: `apps/web/src/components/AppHeader.tsx`

**Interfaces:**
- Produces: `AppShell({ children: ReactNode })`. Routes change from
  `<><AppHeader /><main …>…</main></>` to `<AppShell><main …>…</main></AppShell>`, keeping their own
  `<main>` and its width classes for now.
- Produces: `NavEntry` gains `group: 'main' | 'settings'` and `icon: LucideIcon`.
  - `main`: Dashboard through Import.
  - `settings`: Users, Projects, Company, Custom fields, Billing, Audit log.
  - Role filtering and order are unchanged.
- Produces: `AppNavLinks({ onNavigate?: () => void })`, which renders the grouped, role-filtered links
  with the pending edit-request badge. Both Sidebar and MobileDrawer use it.

**Layout:**
- **At `lg` and up:** a sticky `Sidebar`, `w-60`, on the inline-start side, with `bg-brand-gradient`,
  the logo, the company name and `AppNavLinks`. The active link is `bg-white/20 font-semibold`. Next
  to it sits a column with:
  - a top bar holding `SyncIndicator`, `LanguageToggle` and `SignOutButton`;
  - the banners (`UpdateBanner`, `SubscriptionBanner`, `AlertBanner`);
  - `children`.
- **Below `lg`:** the top bar shows a menu button (`aria-label` from `common:nav.open`, new key in en
  and ar), the logo, and for STOREKEEPER and STORES_MANAGER a "Record movement" link to
  `/movements/new`, then the same controls. The drawer is a modal `<dialog>`. It closes on Escape, on
  a backdrop click and on a route change, and focus returns to the menu button.

- [ ] **Step 1: Write the failing tests** in `AppShell.test.tsx`:
  - `'groups settings links for management'`: the MANAGEMENT nav contains the "Settings" group heading
    with Billing and Audit log under it.
  - `'hides settings from a storekeeper'`.
  - `'opens and closes the drawer'`: the menu button opens a dialog containing the nav, Escape closes
    it, and focus is back on the menu button.
  - `'closes the drawer on navigation'`: clicking a link in the drawer closes it.
  - `'keeps record movement one tap away for a storekeeper'`: the top bar has a link named
    `nav.movements` outside the drawer.
  - `'renders children in place'`: one `main` landmark when a route passes `<main>`.

  Update `AppNav.test.tsx` for the grouping. The role filtering assertions stay.

- [ ] **Step 2: Run them and confirm they fail**

  Run: `pnpm --filter @raseed/web exec vitest run src/components`

- [ ] **Step 3: Implement the shell, then move every route onto it and delete `AppHeader.tsx`.**

- [ ] **Step 4: Run the full web suite and lint**

  Run: `pnpm --filter @raseed/web test && pnpm lint && pnpm --filter @raseed/web build`

  Expected: PASS.

- [ ] **Step 5: Check it in a browser.** Run `pnpm dev`, then open `/` and `/items` at 360px and
  1280px, in English and Arabic.
  - The sidebar is on the right in Arabic.
  - There's no sideways scroll at 360px.
  - Print preview of a read-only company still hides `<main>`.

- [ ] **Step 6: Commit**: `feat(web): sidebar app shell on every screen`

---

### Task 6: The `/` gate and the landing page

**Files:**
- Create: `apps/web/src/routes/HomeGate.tsx`, `HomeGate.test.tsx`, `apps/web/src/routes/landing/`
  (`Landing.tsx`, `LandingTopBar.tsx`, `LandingHero.tsx`, `LandingFeatures.tsx`, `LandingFooter.tsx`,
  `Landing.test.tsx`), and `apps/web/src/locales/{en,ar}/landing.json`
- Modify: `apps/web/src/App.tsx` (the `/` route), `apps/web/src/i18n/index.ts` (register `landing`),
  `apps/web/index.html` (meta and OG), `apps/web/src/App.test.tsx`, `docs/DECISIONS.md` (D-065)

**Interfaces:**
- Consumes: `useAuth()` (`session`, `restoring`, `notice`), `LanguageToggle`, and
  `LandingPricing` from Task 7. Until Task 7 lands, Landing renders `<section id="pricing" />`.
- Produces: `HomeGate()`, mounted as `{ path: '/', element: <HomeGate /> }`. `RequireAuth` stays on
  every other route.

**Behaviour:**
- `restoring` renders a `Splash`: the logo on `bg-surface`, `role="status"`, with the accessible name
  from `common:app.loading` (new key).
- A non-null `session` renders `<Dashboard />` inside the same `RequireAuth` as before, so offline mode
  still works.
- Otherwise it renders `<Landing />`.

**Landing content:**
- **Top bar:**
  - the logo (`<a href="/">`) on the start side;
  - Features and Pricing anchor links (`#features`, `#pricing`), hidden below `md`;
  - at the end: `LanguageToggle`, a "Log in" link to `/login`, and a primary "Start free trial" link to
    `/signup`.
- **Notice banner:** when `notice` is set, a dismissible `Alert tone="warning"` under the top bar
  shows the same `errors` text Login shows, with a "Log in" link.
- **Hero:** `bg-brand-gradient`, an `<h1>`, a paragraph, the call to action, the small print, and the
  HTML/CSS preview (three tiles and four bars, `aria-hidden`).
- **Features:** `<section id="features">` with six cards. Each has a lucide icon.
- **Footer:** © year Raseed, Log in, `LanguageToggle`.
- `document.title` is `landing:meta.title`.

**English text for `landing.json`.** The Arabic draft has the same keys, and D-065 notes it is
awaiting review by the owner's partner.
- `nav.features` "Features", `nav.pricing` "Pricing", `nav.login` "Log in", `nav.trial` "Start free trial"
- `hero.title` "Know what's in every site store, right now."
- `hero.body` "Raseed tracks materials across all your projects and warehouses. Storekeepers record
  movements on their phones, even with no signal. Management sees live stock and value everywhere."
- `hero.cta` "Start your 7-day free trial"
- `hero.small` "No card needed · English and Arabic"
- `features.offline.title` "Works offline on site", `.body` "Receipts and issues are saved on the
  phone and sync when the signal comes back."
- `features.transfers.title` "Transfers between projects", `.body` "Send materials from one store to
  another and track them until they arrive."
- `features.reports.title` "Reports in PDF and Excel", `.body` "Stock, value and movement reports per
  project, in English or Arabic."
- `features.alerts.title` "Low-stock alerts", `.body` "Set minimums per project and see what needs
  ordering before work stops."
- `features.imports.title` "Bring your Excel sheets", `.body` "Import your item list and history from
  spreadsheets in a few steps."
- `features.roles.title` "A role for everyone", `.body` "Storekeepers, stores manager and management
  each see what they need."
- `final.title` "Ready to see your stores clearly?", `final.cta` "Start free trial"
- `meta.title` "Raseed: construction stores and inventory, online and offline"
- `meta.description` "Track materials across every project and warehouse. Works offline on site,
  in English and Arabic. 7-day free trial."

**`index.html`:**
- static English `<title>` = `meta.title`;
- `<meta name="description">`;
- `og:title`, `og:description`, `og:type=website`.

- [ ] **Step 1: Write the failing tests**
  - `HomeGate.test.tsx`:
    - `'shows the splash, not the landing page, while restoring'`: the status is present and there is
      no heading named `hero.title`.
    - `'shows the dashboard to a signed-in user'`.
    - `'shows the dashboard frame to an offline snapshot session'`: `offline: true` with a session
      shows no Landing heading.
    - `'shows the landing page when signed out'`.
    - `'shows why a replaced session was signed out'`: `notice: SESSION_REPLACED` shows the errors text
      and a Log in link.
  - `Landing.test.tsx`:
    - `'puts the language toggle at the end of the top bar'`: within the `banner` landmark, the
      toggle's `compareDocumentPosition` is after the Pricing link and before "Log in".
    - `'links the trial buttons to signup and log in to login'`.
    - `'renders in Arabic with dir rtl'`.
  - In `App.test.tsx`, a logged-out `/` no longer redirects to `/login`.

- [ ] **Step 2: Run them and confirm they fail**

  Run: `pnpm --filter @raseed/web exec vitest run src/routes/HomeGate.test.tsx src/routes/landing src/App.test.tsx`

- [ ] **Step 3: Implement.** Write D-065: logged-out `/` shows Landing for everyone, the notice moves
  with it, PWA `start_url` is `/login`, English is the default, and the Arabic text awaits review.

- [ ] **Step 4: Run the checks**

  Run: `pnpm --filter @raseed/web test && pnpm lint && pnpm --filter @raseed/web build`

  Expected: PASS. `locales.test.ts` confirms en and ar have the same keys.

- [ ] **Step 5: Commit**: `feat(web): landing page for logged-out visitors (D-065)`

---

### Task 7: Landing pricing from the public price list

**Files:**
- Create: `apps/web/src/api/publicPlans.ts`, `apps/web/src/routes/landing/LandingPricing.tsx` and
  `LandingPricing.test.tsx`
- Modify: `apps/web/src/routes/landing/Landing.tsx` (replace the placeholder) and
  `locales/{en,ar}/landing.json`

**Interfaces:**
- Produces: `fetchPublicPlans(): Promise<BillingPlan[]>`. It calls `apiFetch('/public/plans')`
  with no token and validates with `billingPlanSchema`.
- Produces: `annualIsTenMonths(plans: BillingPlan[]): boolean`, which is true when the list is
  non-empty and every plan has `annualPriceKes === 10 * monthlyPriceKes`.

**Behaviour:**
- `<section id="pricing">` has three cards in API order. Each shows:
  - the plan name (`landing:plans.BASIC`, `PROFESSIONAL`, `ENTERPRISE`: "Basic", "Professional",
    "Enterprise");
  - the price "KES {formatInt}" with "per month" or "per year";
  - the project limit: "1 project", "Up to {{n}} projects", or "Unlimited projects" when
    `maxProjects` is null;
  - "{{n}} users per project";
  - a Start free trial link to `/signup`.
- PROFESSIONAL gets `Badge tone="info"` "Popular" and a `brand-700` border.
- The Monthly/Annual switch is `role="radiogroup"` with two `radio` buttons and defaults to Monthly.
- The sub-heading "Pay annually and get 2 months free." appears only when `annualIsTenMonths`.
- The "Extra users: KES {{price}} per user per month" line appears only when every plan's
  `extraSeatPriceKes` is equal.
- On a failed fetch, the cards render without prices, followed by `landing:pricing.unavailable`:
  "See current prices after you sign up."

- [ ] **Step 1: Write the failing tests**
  - `'shows each plan's monthly price from the API'`: with the seed numbers, the page shows
    "KES 10,000", "KES 18,000" and "KES 30,000" in English.
  - `'switches to annual prices'`: "KES 100,000".
  - `'claims two months free only when it is true'`: with ENTERPRISE `annualPriceKes: 330000`, the line
    is absent.
  - `'shows unlimited projects for enterprise'`.
  - `'still renders when the price list fails'`: a stub returning 500 shows the plan names and the
    unavailable line, with no error alert.
  - `'uses Western digits in Arabic'`: in `ar`, the text contains "10,000" and no Eastern Arabic
    digits (reuse `westernDigits` from the tests).

- [ ] **Step 2: Run them and confirm they fail**

  Run: `pnpm --filter @raseed/web exec vitest run src/routes/landing`

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run the checks**

  Run: `pnpm --filter @raseed/web test && pnpm lint`

  Expected: PASS.

- [ ] **Step 5: Commit**: `feat(web): landing pricing from the live price list`

---

### Task 8: Split-layout auth screens

**Files:**
- Modify: `apps/web/src/components/AuthScreen.tsx`, and `Login.test.tsx` and `Signup.test.tsx` only if
  the structure assertions change

**Interfaces:**
- `AuthScreen` props are unchanged.

**Layout:**
- At `lg` and up: a `bg-brand-gradient` panel on the start side with the logo (linked to `/`),
  `app.tagline` and three short feature lines reused from `landing:features.*.title`. The form sits in
  a white `rounded-card shadow-card` card on the end side.
- Below `lg`: the logo bar and the form card only, form first. There's no gradient panel.
- `LanguageToggle` stays in the top-end corner.

- [ ] **Step 1: Write the failing test** in `Login.test.tsx`: `'links the logo back to the landing page'`.
  The link with the name `app.name` has `href="/"`.
- [ ] **Step 2: Run it and confirm it fails**: `pnpm --filter @raseed/web exec vitest run src/routes/Login.test.tsx`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the checks**: `pnpm --filter @raseed/web test && pnpm lint`. Then check `/login` and
  `/signup` in a browser at 360px and 1280px, in en and ar.
- [ ] **Step 5: Commit**: `feat(web): split-layout login and signup`

---

### Tasks 9–11: Screen batches

The same rules apply to every screen in these tasks:

- Behaviour is identical, and existing tests pass with their assertions unchanged.
- The page's existing `<h1>` becomes `PageHeader`. The page's main call to action moves into
  `actions`.
- Each logical section becomes a `Card` with a title. Section `<h2>`s become the card title.
- Tables use the `table.ts` classes. Phone layouts that already use `CardTable` keep it.
- Status text (transfer state, alert state, import state, subscription state) becomes `Badge`. Keep
  the text exactly as it is.
- "Nothing here yet" texts become `EmptyState`, with the same text.
- `rounded-xl border border-slate-200 bg-white` tiles become `Card` or `StatTile`.
- `slate-*` text colours become `ink`, `ink-muted` or `ink-subtle`.

**Test step for each screen:** add `'has one page heading'` to the screen's existing test file if it
lacks one. It expects `getAllByRole('heading', { level: 1 })` to have length 1.

**Check for each task:**
- Run `pnpm --filter @raseed/web test && pnpm lint && pnpm --filter @raseed/web build`.
- Open each screen in the task at 360px and 1280px, in en and ar, signed in as the role that sees the
  most.
- There must be no sideways page scroll, and the sidebar must be on the right in Arabic.

#### Task 9: Dashboard, Catalog, ItemCard, ItemForm, MovementEntry

**Files:**
- Modify: `apps/web/src/routes/{Dashboard,Catalog,ItemCard,ItemForm,MovementEntry}.tsx` and their tests
- The Dashboard's tiles become `StatTile`. Open alerts uses `tone="danger"` when the count is above 0.
  The charts sit in `Card`s.
- Commit: `feat(web): redesign dashboard, items and movement entry`

#### Task 10: Transfers, TransferNew, TransferDetail, Plan, Assets, AssetDetail, Alerts, Reports, EditRequests, Imports, ImportGuide, SyncIssues

**Files:**
- Modify: the twelve route files, their tests, and `TransferStatusBadge.tsx`, which becomes a thin
  wrapper over `Badge`
- Commit: `feat(web): redesign transfers, plan, assets, alerts, reports, edit requests, imports and sync`

#### Task 11: Users, Projects, ProjectLists, CompanySettings, CustomFieldsSettings, Billing, AuditLog, FakeCheckout, NeedsConnection

**Files:**
- Modify: the nine route files and their tests
- Billing's price table uses the `table.ts` classes. Prices are unchanged.
- Commit: `feat(web): redesign settings and billing`

---

### Task 12: End-to-end flows, guide screenshots and close-out

**Files:**
- Modify: `e2e/*.spec.ts` where a flow asserted that logged-out `/` goes to `/login`, or relied on the
  old header structure; `e2e/capture-guide-screenshots.ts` if selectors changed; the images in
  `apps/web/public/guide/{en,ar}/`; and `docs/DECISIONS.md` (D-066)
- Create: `e2e/landing.spec.ts`, and `docs/LANDING-REDESIGN-CLOSEOUT.md` in the existing close-out
  format, listing the builder's calls and the client questions

- [ ] **Step 1: Write the failing e2e** in `landing.spec.ts`:
  - `'a new visitor sees the English landing page and reaches signup'`: use a fresh context with
    `storageState: { cookies: [], origins: [] }`. `goto('/')` shows an `<h1>` with the English
    `hero.title`, `html[lang=en]`, and at least one "KES" price. Clicking Start free trial reaches
    `/signup`.
  - `'signing out lands on the landing page'`: sign up, sign out, and expect the landing heading at
    `/`.
  - `'no sideways scroll at 360px'`: `document.documentElement.scrollWidth <= 360` on `/` in `en` and
    `ar`.

- [ ] **Step 2: Run the whole browser suite**

  Run: `pnpm exec playwright test`

  Expected: `landing.spec.ts` passes. Fix the other specs only where Task 5 or Task 6 changed the
  structure they relied on.

- [ ] **Step 3: Regenerate the guide screenshots**

  Run: `pnpm exec playwright test -c playwright.guide.config.ts`

  Look at every regenerated image in `apps/web/public/guide/{en,ar}/` before committing.

- [ ] **Step 4: Run every check**

  Run: `pnpm lint && pnpm test && pnpm --filter @raseed/api test:e2e`

  Expected: everything PASSES.

- [ ] **Step 5: Write up D-066 and the close-out.**
  - D-066 covers the design-kit rules for future screens: use `PageHeader`, `Card`, `Badge` and the
    `table.ts` classes; no ad-hoc colours.
  - The close-out lists two client questions:
    - the Arabic landing text needs review by the business partner;
    - should the "Popular" badge stay on Professional?

- [ ] **Step 6: Commit**: `test(e2e): landing flows, refreshed guide screenshots, close-out (D-066)`
