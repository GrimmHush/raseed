# M26: Help and Growth Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the M26 line of D-190 part 4: contextual help, a help centre in both languages with What's new, a
planned-maintenance notice, a welcome email, signup source, the sync issue rate, and the setup-service and
maintenance-window documents.

**Architecture:** Help is static Markdown bundled in one lazy chunk per language and rendered by the existing
`Markdown` component on a public page shaped like `Terms`; nothing new is fetched. The maintenance notice is two API
environment variables carried on `GET /me`, which every signed-in client already re-reads. Signup source is one
nullable column on `companies`; the sync counters are two columns on `company_activity_weeks`, written by the sync
route and read by the platform metrics.

**Tech Stack:** NestJS, Prisma (hand-written migrations), zod 4, React, react-router, i18next, Vitest, Jest,
Playwright. No new dependency.

**Spec:** `docs/DECISIONS.md` D-190 part 4 (the M26 line); checklists `docs/raseed-checklists/21-…`, `22-…`, and the
lines of 20, 23 and 24 named in Task 8. Binding rules: `docs/AGENT-HANDOVER.md` §4 and §5.

## Owner answers (2026-12-20)

1. The help centre is **public and not indexed**: anyone with the link reads `/help`; search engines stay blocked (D-177).
2. Signup source is **optional**: search engine, social media, friend or colleague, sales contact, other.
3. Of the missing emails, **only the welcome** is built, sent once after the owner verifies their email.
4. The maintenance notice is shown to **every signed-in user**; each can dismiss it.

## Plan rulings (the controller's, under D-190's delegation; each reversible)

1. No payment-failed email: Paystack sends no failed-charge event (`PaystackProvider.parseWebhook` accepts only
   `charge.success`), and a failure is seen only by the user watching the pay panel.
2. No invite email (D-011: users are created, not invited).
3. What's new is one hand-written help article per language (`whats-new`), not generated from `pnpm release:notes`,
   which is English and developer-facing. No unread badge.
4. The sync counters are two columns on `company_activity_weeks`; no new table. `SUBSCRIPTION_READ_ONLY` rejections
   and duplicates are not counted (the client resends the first; the second changed nothing).
5. The maintenance notice is set by two API environment variables; no table, no console screen, no email.
6. `companies."signupSource"` has no CHECK constraint: zod validates, and a new source needs no migration.
7. An announced maintenance window still counts against availability (`docs/SLO.md` is not amended).
8. The help page is not `offlineOk`-gated: it is a public route whose chunk the service worker precaches, so it opens
   offline without a rule.
9. One local web build is allowed in Tasks 2 and 4 to read the bundle figures (`check-bundle-size.mjs`); no test suite
   that CI runs is run locally.

## Global Constraints

- **Tests run in CI, not locally.** Locally: `pnpm lint && pnpm typecheck` (the root commands) before every commit, and
  focused unit files that need no database: web `cd apps/web && pnpm exec vitest run <files>`; api and shared
  `pnpm --filter <package> exec jest <file>` (or vitest where the package uses it). Never the API e2e suite, the
  browser suite, a whole package suite, docker builds or gitleaks. e2e and browser specs are written and left for CI.
- Never `pnpm dev` or a watcher. Never `prisma migrate dev`. Never reset or drop a database to get past a prompt:
  report NEEDS_CONTEXT. No command against a non-local database URL.
- A migration is hand-written SQL in `apps/api/prisma/migrations/<name>/migration.sql`, first line
  `-- Rollback: <how>`, expand-only (the previous release's API must run on it), plus the matching
  `schema.prisma` change. It is not applied locally in this milestone; CI's `upgrade` and `e2e` jobs apply it.
- Every string has en and ar text, Western digits in both; Arabic plurals take six forms; CSS logical properties only
  (`pnpm lint` runs `lint:rtl` and `lint:tokens`). An unused export or file fails `pnpm lint` (knip).
- Initial JS has about 4.35 KB of headroom under 210 KB; a lazy chunk must stay under 100 KB. Help content never goes
  in a locale namespace (the locale chunk loads at start).
- Error codes are append-only; this plan adds none. It adds no audit action and no dependency.
- `GET /legal/status` is parsed strictly by installed clients: do not change it. `CLIENT_LEVEL` stays 2.
- Screenshot baselines come only from CI's `visual-snapshots` artifact (`docs/runbooks/visual-baselines.md`).
- Commits: `git add <your files> && git commit`, then compare `git show --stat HEAD` with the intended list. Every
  commit passes the root lint and typecheck. Never revert or check out a file outside your task's list.
- Never read or write `docs/source/` or `out/pilot-original/`.
- Cite code by symbol, not line number. Where this plan says "implementer check", read the named file first and
  report a mismatch with the plan as a plan defect before building around it.

## Review Focus

1. **Maintenance variables set badly** (only one set, the end before the start, no UTC offset): the API refuses to
   boot with a message naming the variable; a window already over shows no banner. Tests in Task 4.
2. **The sync counter write fails or the company is on the skip list:** the sync response is unchanged, and a company
   in `JOBS_SKIP_COMPANY_IDS` (the synthetic tenant) gets no row. Tests in Task 6.
3. **Help search in Arabic and with no match:** a query typed with different hamza forms, diacritics or Arabic-Indic
   digits finds the article through `searchFold`; no match shows an empty state that is announced. Tests in Task 2.
4. **The welcome email is sent once:** a reused link, a manager-changed address being verified, and an unset email
   provider send none. Tests in Task 7.
5. **A row created before the rollup has run:** a `company_activity_weeks` row created by the sync route has a null
   `status`; `computeMetrics` must not throw on it, and the next rollup must give it its snapshot even when its week
   is by then the previous one. Tests in Task 6.

---

### Task 1: `HelpTip` and three placements

**Files:**
- Create: `apps/web/src/components/ui/HelpTip.tsx`, `apps/web/src/components/ui/HelpTip.test.tsx`
- Modify: `apps/web/src/routes/ItemCard.tsx` (the `Figure` for `card.avgCost`, and beside `card.provisional`),
  `apps/web/src/routes/Transfers.tsx` (one tip under the page header), their tests,
  `apps/web/src/locales/{en,ar}/movements.json`, `…/transfers.json`, `…/common.json`
- Delete: the four `item-card-{en,ar}-{chromium,mobile}.png` baselines in `e2e/visual.spec.ts-snapshots/`

**Interfaces:**
- Produces: `HelpTip({ label, children, href?, hrefLabel? }: { label: string; children: ReactNode; href?: string; hrefLabel?: string })`.
  A `<button type="button">` with accessible name `label`, `aria-expanded` and `aria-controls`; when open, a sibling
  element with that id and `role="note"` holds `children` and, when `href` is given, a router `Link` to it with text
  `hrefLabel`. Tasks 2 and 9 rely on `data-testid="help-tip"` on the button.

- [ ] **Step 1: Write the failing tests** in `HelpTip.test.tsx`:
  - "closed by default: the note is not in the document and aria-expanded is false"
  - "a click opens it, a second click closes it"
  - "Escape closes it and focus stays on the button"
  - "moving focus outside closes it"
  - "with href it renders a link to it inside the note"
- [ ] **Step 2: Run** `cd apps/web && pnpm exec vitest run src/components/ui/HelpTip.test.tsx`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `HelpTip`.** No portal, no positioning library: the note is rendered in flow after the
  button. Use the icon library the kit already uses (implementer check: `shell/TermsLink.tsx` imports `LifeBuoy`).
  The button is at least the kit's minimum touch size (implementer check: `ui/control.ts`).
- [ ] **Step 4: Place three tips** with these exact strings (Arabic uses the pinned terms in `locales.test.ts` and
  `docs/glossary-ar-en.md`):
  - `movements:card.avgCostHelpLabel` "What is average cost?" / `card.avgCostHelp` "The weighted average of what the
    stock on hand cost. Each priced receipt moves it; an issue leaves at this cost." `href="/help/valuation"`.
  - `movements:card.pricePendingHelpLabel` "What does price pending mean?" / `card.pricePendingHelp` "This receipt was
    saved without a price. Its value is provisional until the accountant sets the price; the figures then update."
    `href="/help/valuation"`.
  - `transfers:inTransitHelpLabel` "What does in transit mean?" / `transfers:inTransitHelp` "Dispatched from
    one project and not yet received by the other. It counts in neither project's stock until it is received."
    `href="/help/transfers"`. On `Transfers`, under the page header, once (not per row).
  - `common:help.learnMore` "Learn more" for `hrefLabel`.
  A tip is never placed inside a link, a button or a `role="status"` element (the dashboard's in-transit tile is a
  `StatTile` wrapped in a `Link`, which is why the tip is on `Transfers`). In `ItemCard`, `Figure` is local with a
  `<p>` label: the tip is a sibling of that label, and the price-pending tip sits outside the `<p role="status">`.
  Add one assertion per placement to `ItemCard.test.tsx` and `Transfers.test.tsx` (the tip button is present by its
  accessible name).
- [ ] **Step 5: Run** the three test files, then `pnpm lint && pnpm typecheck`. Expected: PASS.
- [ ] **Step 6: Delete the four item-card baselines** in the same commit (`docs/runbooks/visual-baselines.md`: a
  screen changed on purpose). The controller restores them from CI.
- [ ] **Step 7: Commit** `feat(web): contextual help on average cost, price pending and in transit`.

### Task 2: The help centre: page, search, two articles, links

**Files:**
- Create: `apps/web/src/help/articles.ts`, `apps/web/src/help/articles.test.ts`,
  `apps/web/src/help/content/en/index.ts`, `apps/web/src/help/content/ar/index.ts`,
  `apps/web/src/help/content/{en,ar}/getting-started.md`, `…/faq.md`, `apps/web/src/routes/Help.tsx`,
  `apps/web/src/routes/Help.test.tsx`
- Modify: `apps/web/src/App.tsx` (routes), `apps/web/src/components/SupportDialog.tsx` and its test (two links),
  `apps/web/src/locales/{en,ar}/common.json` (`help.*`), `docs/THREAT-MODEL.md` §12 (one sentence: help is static
  content in the bundle; it calls no API), `scripts/ci/web-image-smoke.sh` (add `/help` to its noindex loop)

**Interfaces:**
- Produces (`help/articles.ts`):
  - `HELP_SLUGS = ['getting-started','roles','movements','transfers','valuation','imports','offline','billing','faq','whats-new'] as const`; `type HelpSlug`.
  - `interface HelpArticle { slug: HelpSlug; title: string; body: string }` (`title` is the file's first line without
    `# `; `body` is the rest).
  - `parseArticles(files: Record<string, string>): HelpArticle[]` in `HELP_SLUGS` order; a slug with no file is left
    out; CRLF is normalised to LF first (a Windows checkout gives `?raw` text with `\r`).
  - **Heading rule:** `Markdown` renders `#` as h2 and `##` as h3, and the page's h1 is the article title. So a body
    section is written `# Section` and a subsection `## Subsection` directly under a `# Section`; nothing deeper.
    (`e2e/a11y.spec.ts` enables `heading-order`.)
  - `loadArticles(locale: string): Promise<HelpArticle[]>`: a dynamic `import()` of `./content/ar` when the locale is
    Arabic, else `./content/en`; each `index.ts` is `export default import.meta.glob('./*.md', { query: '?raw', import: 'default', eager: true })`.
  - `filterArticles(articles: HelpArticle[], query: string): HelpArticle[]`: both sides through shared `searchFold`;
    an empty query returns all; title matches come before body-only matches.
- Produces (routes): `/help` and `/help/:slug`, both public, `Help` lazy via `lazyRoute(() => import('./routes/Help'), 'Help')`.
- Consumes: `components/Markdown.tsx` `Markdown`; `routes/Terms.tsx` as the page model (`BrandMark`, `LanguageToggle`,
  `usePageTitle`, `useAuth().session` to choose the back link).

- [ ] **Step 1: Write the failing tests.**
  - `articles.test.ts`:
    - "parseArticles keeps HELP_SLUGS order and splits the title from the body"
    - "filterArticles: an empty query returns every article"
    - "filterArticles: a title match sorts before a body match"
    - "filterArticles folds Arabic: 'إرسال' finds a body that says 'ارسال', and '٢' finds '2'"
    - "filterArticles: no match returns []"
    - "every article file in en and ar is a HELP_SLUGS member, starts with '# ', and Arabic bodies hold no
      Arabic-Indic digits" (reads the two `content` folders with `import.meta.glob`; it must pass with two articles
      now and ten after Task 3, so it asserts membership, not the full set)
    - "every link in every article points at /help/<a HELP_SLUGS member> or at a path that resolves in appRoutes"
    - "parseArticles reads a CRLF file the same as an LF one"
    - "no article body has a '##' heading before its first '#' heading, and none has '###'"
  - `Help.test.tsx`:
    - "the index lists the loaded articles by title, each a link to /help/<slug>"
    - "typing a query narrows the list; no match shows the empty state and announces it"
    - "an article page renders its title as the h1 and its body"
    - "an unknown slug says the article was not found and links back to /help"
    - "signed out, the back link goes to /login; signed in, to /"
    - "a click on an in-app link inside an article navigates in the router and does not reload the page"
- [ ] **Step 2: Run** `cd apps/web && pnpm exec vitest run src/help src/routes/Help.test.tsx`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement `help/articles.ts` and the two `content/*/index.ts`.**
- [ ] **Step 4: Implement `routes/Help.tsx`.** One component for both routes. `<main id="main">`; the search input is
  `type="text"` with a visible label (`common:help.search`); results are a plain list of links (no combobox); the
  count or the empty state is announced with `useAnnounce` (implementer check: `LiveAnnouncer` is mounted in
  `TenantApp`, above the public routes; the advisor review found that it is). `Markdown` renders a link as a plain
  `<a href>`; do not change `Markdown`. `Help` wraps the article body in an element whose click handler, for an
  unmodified primary click on an anchor whose `href` starts with `/`, calls `preventDefault()` and `navigate(href)`.
  Implementer check: what else `Markdown` supports (lists, bold); if it lacks something an article needs, change the
  article, not `Markdown`.
- [ ] **Step 5: Write `getting-started.md` and `faq.md`** in en and ar. Getting started follows the setup checklist's
  order (D-173; `components/SetupChecklist.tsx`): company profile, first project, the team, first item, first
  receipt. The FAQ has 8 to 12 questions drawn from the chapter "أسئلة شائعة ومسرد المصطلحات" of
  `out/manual/src/manual.html` (git-ignored; read it, do not copy what the app no longer does). Every statement must
  be true of the current screens: check each against the component or the API service before writing it.
- [ ] **Step 6: Add the links.** In `SupportDialog` (mode `support`), two router links above the channels:
  `common:support.helpCentre` "Help centre" to `/help` and `common:support.whatsNew` "What's new" to
  `/help/whats-new`; following one closes the dialog. Tests: both links present, signed in and signed out.
- [ ] **Step 7: Add the routes** to `appRoutes` beside `/terms`. Implementer check: `App.test.tsx` (`NAV_ENTRIES`,
  `OFFLINE_SCREENS`) and `seo/seo.test.ts` still hold with no change (`/help` is not indexable and not in the sitemap).
- [ ] **Step 8: Run** the focused tests, `pnpm lint && pnpm typecheck`, then one `pnpm --filter @raseed/web build`
  and the bundle check it runs. Expected: PASS; record the initial-JS figure and the two help chunks' sizes in the report.
- [ ] **Step 9: Commit** `feat(web): a public help centre with search, in both languages`.

### Task 3: The other eight articles

**Files:**
- Create: `apps/web/src/help/content/{en,ar}/{roles,movements,transfers,valuation,imports,offline,billing,whats-new}.md`
- Modify: `apps/web/src/help/articles.test.ts`

**Interfaces:**
- Consumes: Task 2's file format (first line `# Title`), `HELP_SLUGS`, and the article tests.

- [ ] **Step 1: Tighten the test:** change the membership case to "en and ar each hold exactly the ten HELP_SLUGS".
  Run it. Expected: FAIL (two of ten).
- [ ] **Step 2: Write the articles**, 250 to 500 words each in English with the Arabic a faithful rendering in the
  glossary's terms (`docs/glossary-ar-en.md`). Sources: the matching chapters of `out/manual/src/manual.html`, checked
  against the current code. What each must cover:
  - `roles`: the four roles and what each may do (source of truth: `apps/api/test/fixtures/role-matrix.ts` and the
    web's `RequireRole` lists); managers create users with a temporary password.
  - `movements`: receipt, issue, return, correction and void with a reason; backdating within the company's limit;
    an issue that would overdraw warns and the server decides.
  - `transfers`: dispatch, in transit, receive, cancel; in-transit stock counts in neither project.
  - `valuation`: weighted average cost; price pending and provisional figures; a late price or a correction
    recomputes from that row forward.
  - `imports`: what the import centre takes, who may import (STORES_MANAGER), undo within 7 days; links to
    `/imports/guide`.
  - `offline`: what works offline, the queue, sync issues (`/sync`), the single active device per user.
  - `billing`: the trial, plans and seats, grace and read-only, cancelling to the end of the paid period; prices are
    read from the Billing screen, never quoted in the article.
  - `whats-new`: newest first, `# <Month YYYY>` headings (the heading rule in Task 2). The first entry, "December 2026", lists what a user can see
    that is new since November: search in the top bar, the bottom navigation on phones, cards for wide tables,
    remembered filters, the help centre and "?" tips, the maintenance notice. One line each; no version numbers.
- [ ] **Step 3: Run** `cd apps/web && pnpm exec vitest run src/help`, then `pnpm lint && pnpm typecheck`. Expected: PASS.
- [ ] **Step 4: Commit** `docs(web): eight help articles and What's new, in both languages`.

### Task 4: The maintenance notice

**Files:**
- Create: `apps/api/src/me/maintenance.ts`, `apps/api/src/me/maintenance.test.ts`,
  `apps/web/src/components/MaintenanceBanner.tsx`, `apps/web/src/components/MaintenanceBanner.test.tsx`
- Modify: `apps/api/src/config/env.ts`, `apps/api/src/config/env.test.ts`, `apps/api/src/me/me.service.ts`,
  `apps/api/src/me/me.service.test.ts`, `.env.example`, `docs/INFRASTRUCTURE.md` §3 `### api` (pinned by
  `apps/api/src/config/env-doc.test.ts`), `apps/web/src/auth/SubscriptionProvider.tsx`,
  the AppShell file that renders `UpdateBanner` (implementer check: `components/shell/AppShell.tsx`),
  `apps/web/src/locales/{en,ar}/common.json`

**Interfaces:**
- Produces (api): env `MAINTENANCE_STARTS_AT` and `MAINTENANCE_ENDS_AT`, both optional, each an ISO 8601 instant with
  an offset or `Z`; `maintenanceNotice(env: { MAINTENANCE_STARTS_AT?: string; MAINTENANCE_ENDS_AT?: string }, now: Date): { startsAt: string; endsAt: string } | null`
  (ISO strings in UTC; null when unset or when `now >= endsAt`); `GET /me` gains `maintenance` with that value.
- Produces (web): `useSubscription()` gains `maintenance: { startsAt: string; endsAt: string } | null`;
  `MaintenanceBanner()` with `data-testid="maintenance-banner"`.

- [ ] **Step 1: Write the failing tests.**
  - `env.test.ts`: "both unset is valid"; "only MAINTENANCE_STARTS_AT set is refused, naming MAINTENANCE_ENDS_AT";
    "the end at or before the start is refused"; "a value without an offset ('2027-01-10T21:00:00') is refused";
    "'2027-01-10T21:00:00+03:00' and '2027-01-10T23:00:00+03:00' are accepted".
  - `maintenance.test.ts`: "unset returns null"; "before the start returns both instants in UTC"; "during the window
    returns them"; "at the end instant returns null".
  - `me.service.test.ts`: "the answer carries maintenance from the environment, and null when unset".
  - `MaintenanceBanner.test.tsx`: "null renders nothing"; "before the start it names the day and both times in the
    company's zone"; "during the window it says maintenance is under way until the end time"; "Dismiss hides it and
    it stays hidden for the same startsAt after a remount"; "a different startsAt shows it again"; "a malformed value
    from /me renders nothing".
- [ ] **Step 2: Run** the four files (jest for api, vitest for web). Expected: FAIL.
- [ ] **Step 3: Implement the api side.** In `env.ts` write both variables with the file's
  `z.preprocess('' → undefined)` convention (on Railway "unset" may be an empty string), and put the both-or-neither
  and end-after-start rules in the schema's existing object `.superRefine`; mind D-196's `{ abort: true }` rule if a
  check sits before a transform. `MeService` today injects neither config nor a clock: it calls `getEnv()` and gains
  an injected `Clock` (implementer check: the `Clock` provider other services inject), so the constructor calls in
  `me.service.test.ts` change.
- [ ] **Step 4: Implement the web side.** `SubscriptionProvider` reads `me.maintenance` defensively (two parseable
  strings or null). On the context's value type `maintenance` is optional, as `mfaEnrolled` is: `Button.test.tsx`,
  `useDownload.test.tsx` and `FakeCheckout.test.tsx` build that value by hand and must keep compiling unchanged. The banner renders after `UpdateBanner`, uses the kit `Alert`, formats times in the context's
  `timeZone` with the app's existing date and time helpers (implementer check: how `SubscriptionBanner` formats a
  date; `lint:tokens` refuses ad hoc formatting), and stores dismissal in `localStorage` under
  `raseed.maintenanceDismissed.<startsAt>`. Strings:
  - `common:maintenance.planned` "Planned maintenance on {{date}}, {{from}} to {{to}}. Raseed may be unavailable then;
    entries saved offline will sync afterwards."
  - `common:maintenance.underWay` "Maintenance is under way until {{to}}. Entries saved offline will sync afterwards."
  - `common:maintenance.dismiss` "Dismiss".
  The banner needs no new hold: `/me` is already in the shell's settle set (`shell/useShellSettled.ts`).
- [ ] **Step 5: Run** the focused tests, `pnpm lint && pnpm typecheck`, and one web build for the initial-JS figure.
  If the figure is over 210 KB, load the banner with `lazyRoute`-style `React.lazy` and say so; do not raise the limit.
- [ ] **Step 6: Commit** `feat: a planned-maintenance notice on /me, shown to every signed-in user`.

### Task 5: Signup source

**Files:**
- Create: `packages/shared/src/signup-source.ts`,
  `apps/api/prisma/migrations/20261222100000_m26_signup_source/migration.sql`
- Modify: `packages/shared/src/index.ts`, `packages/shared/src/schemas/auth.ts` and its test,
  `packages/shared/src/schemas/platform.ts` and its test, `apps/api/prisma/schema.prisma` (`Company`),
  `apps/api/src/auth/auth.service.ts` (`signup`), the platform directory's `listMetricsCompanies`,
  `apps/api/src/platform/platform-metrics.ts` and `platform-metrics.test.ts`, `apps/api/test/auth.e2e-spec.ts` (or the
  spec that covers signup: implementer check), `apps/api/test/platform-metrics.e2e-spec.ts`,
  `apps/web/src/routes/Signup.tsx` and `Signup.test.tsx`, `apps/web/src/platform/Metrics.tsx` and `Metrics.test.tsx`,
  `apps/web/src/locales/{en,ar}/auth.json`, `…/platform.json`, `docs/privacy/data-inventory.md` (the `companies` row),
  `docs/analytics-events.md` ("Cohort numbers" and the "Not answered here" sentence)

**Interfaces:**
- Produces: `SIGNUP_SOURCES = ['SEARCH', 'SOCIAL', 'REFERRAL', 'SALES', 'OTHER'] as const`; `type SignupSource`;
  `signupSchema.signupSource: z.enum(SIGNUP_SOURCES).optional()`; column `companies."signupSource" VARCHAR(20)` NULL;
  `platformMetricsWeekSchema.signupsBySource`: a strict object with exactly the five `SIGNUP_SOURCES` keys plus
  `UNKNOWN` (a null source), each a non-negative integer, every key always present (zero-filled), never null, typed
  the way `cancelReasons` is in the same schema.

- [ ] **Step 1: Write the failing tests.**
  - shared `auth` test: "signupSource is optional"; "each SIGNUP_SOURCES value is accepted"; "'TV' is refused".
  - `platform-metrics.test.ts`: "signupsBySource counts each company in its signup week by source, null as UNKNOWN";
    "its values sum to signups for every week".
  - `Signup.test.tsx`: "the source select is optional: submitting without it sends no signupSource"; "choosing
    'Friend or colleague' sends signupSource REFERRAL".
  - `Metrics.test.tsx`: "the signups-by-source table shows one row per source with its 12-week total".
  - e2e (written, run by CI): signup with `signupSource: 'SEARCH'` stores it; without it stores null; `'TV'` answers
    422 with a field error; `PATCH /company` with `signupSource` does not change it
    (`test/mass-assignment.e2e-spec.ts` pattern); `GET /platform/metrics` carries `signupsBySource`.
- [ ] **Step 2: Run** the focused unit files. Expected: FAIL.
- [ ] **Step 3: Write the migration.**

```sql
-- Rollback: ALTER TABLE "companies" DROP COLUMN "signupSource"; (safe: nothing else reads it)
-- M26 (D-197): how the signup owner heard of Raseed. Optional, never backfilled. Not personal data.
-- Table-level grants on "companies" cover the new column (see 20261212110000_m11_signup_email_key).
ALTER TABLE "companies" ADD COLUMN "signupSource" VARCHAR(20);
```

  Add `signupSource String? @db.VarChar(20)` to `Company`. Implementer check: `test/catalog-schema.e2e-spec.ts` lists
  varchar columns of some tables; if `companies` is listed, add the column there.
- [ ] **Step 4: Implement** the shared enum and schema, `AuthService.signup` (writes the value or null),
  `listMetricsCompanies` (selects it), `computeMetrics`, the Signup select (`SelectField`, first option empty with the
  text `auth:signup.sourceNone` "Prefer not to say"; label `auth:signup.source` "How did you hear about us?
  (optional)"; options `auth:signup.sources.SEARCH` "Search engine", `SOCIAL` "Social media", `REFERRAL` "Friend or
  colleague", `SALES` "Sales contact", `OTHER` "Other"), and the Metrics table (heading
  `platform:metrics.signupSources`, row labels `platform:metrics.source.<KEY>` including `UNKNOWN` "Not given").
- [ ] **Step 5: Update the two documents.**
- [ ] **Step 6: Run** the focused tests and `pnpm lint && pnpm typecheck`. Expected: PASS.
- [ ] **Step 7: Delete the four signup screenshot baselines** `signup-{en,ar}-{chromium,mobile}.png` in
  `e2e/visual.spec.ts-snapshots/` in this same commit, as `docs/runbooks/visual-baselines.md`
  says for a screen changed on purpose. The controller restores them from CI.
- [ ] **Step 8: Commit** `feat: an optional signup source, counted per week on the platform metrics`.

### Task 6: Sync issue rate

**Files:**
- Create: `apps/api/prisma/migrations/20261222110000_m26_sync_outcomes/migration.sql`,
  `apps/api/src/sync/sync-outcomes.ts`, `apps/api/src/sync/sync-outcomes.test.ts`
- Modify: `apps/api/prisma/schema.prisma` (`CompanyActivityWeek`), `apps/api/src/sync/sync.service.ts`
  (`SyncService.run`), `apps/api/src/jobs/metrics-rollup.ts` (`MetricsRollupJob.runCompany`) and its unit test if one
  exists, the platform directory's `listActivityWeeks`, `apps/api/src/platform/platform-metrics.ts` and
  its test, `packages/shared/src/schemas/platform.ts` and its test, `apps/api/test/metrics-rollup.e2e-spec.ts`
  (`WEEK_COLUMNS`), `apps/api/test/sync.e2e-spec.ts` (implementer check: the spec that covers `/sync/commands`),
  `apps/api/test/platform-metrics.e2e-spec.ts`, `apps/web/src/platform/Metrics.tsx` (`columns`) and its test,
  `apps/web/src/locales/{en,ar}/platform.json`, `docs/analytics-events.md` ("Activity numbers", "Not answered here"),
  `docs/THREAT-MODEL.md` §2

**Interfaces:**
- Produces: columns `company_activity_weeks."syncApplied"` and `"syncRejected"`, `INTEGER NOT NULL DEFAULT 0`;
  `countOutcomes(results: readonly { status: string; code?: string }[]): { applied: number; rejected: number }`
  (APPLIED counts as applied; REJECTED counts as rejected unless its code is `SUBSCRIPTION_READ_ONLY`; DUPLICATE
  counts as neither); `platformMetricsWeekSchema` gains `syncApplied`, `syncRejected` (non-negative integers) and
  `syncIssueRate` (`rejected / (applied + rejected)`; implementer check: follow `viaQueueShare` for the zero
  denominator and the rounding).
- Consumes: `mondayOf` (`apps/api/src/jobs/metrics-rollup.ts`), `dayInZone` (`@raseed/shared`),
  `getEnv().JOBS_SKIP_COMPANY_IDS` (already parsed and lower-case; `jobs.controller.ts` and `platform.service.ts` each
  build `new Set(...)` from it: do the same and compare against the tenant's company id lower-cased). `SyncService`
  has no clock and no company timezone today: inject the `Clock` other services use, and read `company.timezone`
  inside the counter's own `runInTenant`.
- **The reporting rule does not change:** `computeMetrics` keeps `reportingCompanies` as the number of rows in the
  week. A row the sync route created has a null `status` (already legal: a company with no subscription row) until
  the next rollup fills its snapshot, the same day's lag every current-week figure already has. The three sync
  figures sum every row of the week.

- [ ] **Step 1: Write the failing tests.**
  - `sync-outcomes.test.ts`: "two APPLIED, one DUPLICATE, one REJECTED ITEM_NOT_FOUND and one REJECTED
    SUBSCRIPTION_READ_ONLY count as applied 2, rejected 1"; "an empty list counts as 0 and 0".
  - `platform-metrics.test.ts`: "syncIssueRate is rejected over applied plus rejected, summed across companies";
    "a week with no sync commands gives a null syncIssueRate, as viaQueueShare does" (`ratio()`); "a row with a null
    status and only sync counts does not throw and its counts are summed" (Review Focus 5).
  - e2e (written, run by CI) in the sync spec: "a batch of two applied and one rejected adds 2 and 1 to this week's
    row, and a second batch adds to it"; "the rollup run after it keeps both counts" (run `POST /jobs/metrics-rollup`
    as the existing rollup spec does, then read the row); "a row the sync route created in a week the rollup first
    sees as the previous week gets its status and plan from that run" (Review Focus 5; insert the row for last
    week's Monday directly, then run the job); "a company on JOBS_SKIP_COMPANY_IDS gets no row"; "when the
    counter write throws, the sync answer is unchanged" (implementer check: the cheapest honest way to make it throw
    in e2e; if there is none, pin it as a unit test of `run` with a failing writer and say so).
  - `metrics-rollup.e2e-spec.ts`: add `['syncApplied','integer']` and `['syncRejected','integer']` to `WEEK_COLUMNS`.
    Its "via-queue" case posts `/sync/commands` before the job runs, so the week's row now exists before the rollup:
    re-read that spec's assertions and adjust any that assumed the rollup creates the row.
- [ ] **Step 2: Run** the focused unit files. Expected: FAIL.
- [ ] **Step 3: Write the migration.**

```sql
-- Rollback: ALTER TABLE "company_activity_weeks" DROP COLUMN "syncApplied", DROP COLUMN "syncRejected";
-- M26 (D-197): offline-queue commands the server applied and refused, per company per week, written by /sync/commands.
-- Counts only. Table-level grants and the tenant_isolation policy cover the new columns.
ALTER TABLE "company_activity_weeks"
  ADD COLUMN "syncApplied" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "syncRejected" INTEGER NOT NULL DEFAULT 0;
```

- [ ] **Step 4: Implement the write** in `SyncService.run`'s `finally`, after the `sync batch` log line, only when
  `applied + rejected > 0` and the company is not on the skip list: one statement in its own
  `runInTenant` with the request's tenant context, as the per-command runs do, wrapped in a try/catch that logs
  `{ msg: 'sync counters failed' }` with the error class and swallows it.

```sql
INSERT INTO "company_activity_weeks" ("companyId", "weekStart", "syncApplied", "syncRejected", "computedAt")
VALUES ($1::uuid, $2::date, $3, $4, now())
ON CONFLICT ("companyId", "weekStart") DO UPDATE
SET "syncApplied" = "company_activity_weeks"."syncApplied" + EXCLUDED."syncApplied",
    "syncRejected" = "company_activity_weeks"."syncRejected" + EXCLUDED."syncRejected"
```

  `$2` is `mondayOf(dayInZone(now, company timezone))`. Write it as a tagged `$executeRaw` (the form
  `test/lint-guards.test.ts` accepts; it states `"companyId"` itself), with the `::uuid` and `::date` casts as
  `test/rls.e2e-spec.ts` writes them. The advisor review confirmed: the app role has INSERT and UPDATE on the table,
  the `tenant_isolation` WITH CHECK holds inside `runInTenant`, and the rollup's `create` and `update` name neither
  new column.
- [ ] **Step 4b: Fix the rollup for a row it did not create.** `MetricsRollupJob.runCompany` updates with
  `...(week === current ? snapshot : {})`, so a previous-week row the sync route created would never get a status or
  plan. Change it so the snapshot is also applied when the existing row has a null `status` and a null `planId`
  (read the row first, in the same tenant run).
- [ ] **Step 5: Implement the read:** `listActivityWeeks` selects the two columns; `computeMetrics` sums them; the
  schema and the Metrics `columns` array gain `syncIssueRate` (label `platform:metrics.col.syncIssueRate` "Sync issue
  rate").
- [ ] **Step 6: Update the two documents** (what is counted, what is left out and why; §2 of the threat model: the
  counters hold counts only and are written under RLS as the app role).
- [ ] **Step 7: Run** the focused tests and `pnpm lint && pnpm typecheck`. Expected: PASS.
- [ ] **Step 8: Commit** `feat: the sync issue rate, counted per company per week`.

### Task 7: The welcome email

**Files:**
- Modify: `apps/api/src/email/templates.ts`, `apps/api/src/email/templates.test.ts`,
  `apps/api/src/auth/auth.service.ts` (`verifyEmail`), `apps/api/test/email-verification.e2e-spec.ts`

**Interfaces:**
- Produces: `welcomeEmail(locale: string, helpUrl: string): EmailContent`.
- Consumes: `AuthService.deliver`, `EmailRegistry.provider()`, the env value the reset and verify links are built
  from (implementer check: `PUBLIC_WEB_URL`); `helpUrl` is that value plus `/help/getting-started`.

- [ ] **Step 1: Write the failing tests.**
  - `templates.test.ts`, a new `describe('welcomeEmail')`: "English is ltr and Arabic is rtl"; "both hold the help
    link exactly once in text and in html"; "the Arabic text holds no Arabic-Indic digits"; "it names the three first
    steps in order: a project, the team, the first receipt".
  - e2e (written, run by CI): "verifying the signup owner's email sends one welcome email in the owner's language";
    "opening the same link again sends no second one"; "verifying an address a manager changed sends none";
    "the signup owner verifying a different address than the one signed up with sends none";
    "a user who is not the signup owner verifying sends none" (if no such path exists, say so and drop the case).
- [ ] **Step 2: Run** `pnpm --filter @raseed/api exec jest src/email/templates.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `welcomeEmail`** in the style of `verifyEmailEmail`. English subject "Welcome to Raseed:
  three first steps". Body: one line of thanks for verifying; "1. Create your first project. 2. Add your team. 3. Add
  an item and record your first receipt."; "The getting-started guide: <helpUrl>"; the support address the other
  templates sign with. Arabic renders the same in the glossary's terms.
- [ ] **Step 4: Send it** from `AuthService.verifyEmail`, in the `outcome.verified` branch after the commit, through
  `deliver` with kind `'welcome'` (the kinds are lower-case phrases, as `'email verification'`). The rule, with no new
  column: send only when the verified user is the signup owner (`signupOwner(db)?.id === row.userId`) and the
  verified address is the one the company signed up with (`emailIdentityKey(row.email) === company.signupEmailKey`),
  both read inside the verification's transaction and returned on `outcome`. A changed email sets `emailVerifiedAt`
  back to null (`UsersService`), which is why "first verification" alone is not enough. Accepted gap: an owner who
  changes A to B and back to A, verifying each time, gets a second welcome. No provider means nothing is sent.
- [ ] **Step 5: Run** the focused test and `pnpm lint && pnpm typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(email): a welcome email after the owner verifies their address`.

### Task 8: The two documents, the calendar and the checklists

**Files:**
- Create: `docs/runbooks/setup-service.md`, `docs/runbooks/maintenance-window.md`
- Modify: `docs/operations-calendar.md`, `docs/runbooks/ops-review.md` (item 7), `docs/runbooks/release-qa.md`,
  `docs/raseed-checklists/20-…md`, `21-…md`, `22-…md`, `23-…md`, `24-…md`, `docs/raseed-checklists/00-OWNER-ACTIONS.md`

- [ ] **Step 1: Write `setup-service.md`**, from intake to sign-off, each command checked against the script it names
  before it is written down (`apps/api/scripts/migrate-pilot.ts`, `load-pilot.ts`, `apps/api/scripts/pilot/*`,
  `apps/api/package.json` scripts, `docs/OPERATIONS.md` §5, `docs/runbooks/platform-mfa.md`,
  `docs/runbooks/subscription-override.md`). Sections: 1 Intake (what to ask for; where the customer's files go:
  `out/pilot-original/`, never committed, D-163); 2 Convert (`pilot:migrate`, reading the issues workbook); 3 Rehearse
  on a local database (`pilot:load`, `pilot:reconcile`, the pass criterion "0 differences"); 4 Load into production
  (the owner runs it; agents never run a command against a non-local database); 5 Plan and billing
  (`billing:override`); 6 Users and hand-over (temporary passwords, the help centre links by role); 7 Sign-off (a
  checklist the customer's manager confirms: stock on hand per project, one item card, one report); 8 The first
  month (a named contact, a weekly check-in); 9 Without migration (the same from section 5, using the setup
  checklist on the dashboard).
- [ ] **Step 2: Write `maintenance-window.md`.** When a window is needed (the rehearsal shows a lock over 30 s on
  `movements`, `audit_logs`, `subscriptions` or `users`, per `release-rehearsal.md`; or planned infrastructure work);
  that a normal release needs none (D-138 draining; expand and contract); notice of at least 48 hours; how to
  announce (set `MAINTENANCE_STARTS_AT` and `MAINTENANCE_ENDS_AT` on the Railway `api` service, which redeploys
  with no downtime; post the same times on the status page); what users see (the banner text, both languages; saves
  made offline sync afterwards); afterwards (unset both variables; log it in `docs/operations-log.md`); availability
  (an announced window still counts against the 99.5% target, plan ruling 7); the quiet window to prefer (quote
  `release-qa.md` §A item 3; do not invent hours: leave "the owner's choice" as an open line for
  `00-OWNER-ACTIONS.md`).
- [ ] **Step 3: Calendar.** Add under "### Quarterly" the row
  `| help-review | quarterly | 2027-03-20 | Help articles and What's new read against the current screens, both languages | `docs/runbooks/ops-review.md` | `docs/operations-log.md` |`,
  replace the "skip until one exists" text and the checklist-24 table line, and update `ops-review.md` item 7. Run
  `node --test scripts/ops/ops-calendar.test.mjs`. Expected: PASS.
- [ ] **Step 4: `release-qa.md`:** in the pre-release list, one line: "If users will see something new, add an entry
  to `apps/web/src/help/content/{en,ar}/whats-new.md` before the release."
- [ ] **Step 5: Checklists.** Under each line this milestone meets, add an "M26 evidence" note naming the file and
  symbol and the test, and tick it only where the repository proves the whole line (D-190 part 1); otherwise
  `Amended (D-197)` or `N/A today (D-197)` with the box left open. Lines: 21 contextual help; 21 help centre and
  "Searchable"; 21 transactional templates (welcome built; invite and payment-failed ruled out; SMS and WhatsApp
  unchanged); 21 What's new; 21 planned maintenance notices; 21 setup service documented; 22 signups by source; 22
  sync issue rate; 20 maintenance window policy (written; the hours stay the owner's); 23 "help center live" (built,
  live at release); 24 help centre updated (status `mechanism in place`). Add the owner's new steps to
  `00-OWNER-ACTIONS.md`: choose the quiet window; read the Arabic articles.
- [ ] **Step 6: Run** `pnpm lint`. Commit `docs: the setup-service and maintenance-window runbooks; checklist evidence for M26`.

### Task 9: Browser coverage

**Files:**
- Modify: `e2e/a11y.spec.ts`, one `e2e/mobile-*.spec.ts` (implementer check: the storekeeper flow spec),
  `e2e/visual.spec.ts` only if a helper needs it

**Interfaces:**
- Consumes: `data-testid="help-tip"`, `data-testid="maintenance-banner"`, routes `/help` and `/help/:slug`.

- [ ] **Step 1: Add a11y scans** in the file's own style (`visit(page, name, { url, h1, loaded })`, en and ar, desktop,
  320 px and text-spacing): `help-index` signed out; `help-article` (`/help/valuation`) signed in; `help-search-empty`
  (a query with no match); `item-card-helptip-open` (the average-cost tip opened); `transfers` already exists and now
  covers the in-transit tip closed; `signup` already exists and now
  covers the source select (check its `loaded` condition still holds); `maintenance-banner` (the dashboard with the
  `/me` answer given a `maintenance` value by `page.route`, a stated channel change: the API variable is not set in CI).
- [ ] **Step 2: Add one step to the phone storekeeper spec** (`e2e/mobile-storekeeper.spec.ts`, which has no drawer
  or support step today: first find in the shell source how a phone storekeeper reaches Help & support): open Help &
  support, follow "Help centre", open "Working offline", go back to the app; assert no sideways scroll with the
  spec's existing helper.
- [ ] **Step 3:** These run only in CI. Check every selector against the component source before committing (name the
  control and the assertion target for each in the report). `pnpm lint && pnpm typecheck`.
- [ ] **Step 4: Commit** `test(e2e): help centre, help tips, the maintenance banner and the phone help step`.

### Task 10: Records

**Files:**
- Create: `docs/M26-CLOSEOUT.md`
- Modify: `docs/DECISIONS.md` (D-197 at the top), `docs/API-CHANGELOG.md` (a `### M26` block under "Client level 2":
  `/me.maintenance`, `signupSchema.signupSource`, the three `GET /platform/metrics` keys; "Additive only;
  `CLIENT_LEVEL` stays 2"), `docs/AGENT-HANDOVER.md` (§1 block; §4 "Help and growth (M26, D-197)" rules: help content
  never in a locale namespace; a What's new entry per user-visible release; never extend `/legal/status`; the sync
  counter write must stay outside the commands' transactions and never fail the answer), `docs/runbooks/release-qa.md`
  ("M26 checks": the two migrations applied; `/help` opens signed out and answers noindex; the welcome email arrives
  once; set and unset the maintenance variables once and see the banner; the Metrics page shows the new columns after
  a reload of the console)

- [ ] **Step 1:** Written by the controller after the final review, quoting every ruling in the ledger verbatim, the
  CI runs, the Deferred list (every parked finding, since the ledger is deleted at merge) and "Owed to you".
- [ ] **Step 2:** `pnpm lint`. Commit `docs: M26 records`.

---

## Seams (for the final review)

| Producer | Consumer | What crosses |
|---|---|---|
| Task 1 `HelpTip href` | Task 2/3 routes and slugs | `/help/valuation`, `/help/transfers` must exist as articles |
| Task 2 `HELP_SLUGS`, file format | Task 3 articles; Task 7 `helpUrl` | slug `getting-started`; first line `# Title` |
| Task 4 `/me.maintenance` | Task 4 banner; Task 9 route mock | `{ startsAt, endsAt }` ISO strings or null |
| Task 5 `signupSchema.signupSource` | `AuthService.signup`, Signup select | the five codes; absent means null |
| Task 5 and Task 6 schema keys | `Metrics.tsx`, strict `platformMetricsWeekSchema` | `signupsBySource`, `syncApplied`, `syncRejected`, `syncIssueRate` |
| Task 6 sync write | `MetricsRollupJob` upsert, `computeMetrics` | a row that may exist with null `status`; counts the rollup must not overwrite |
| Tasks 1 and 5 deleted baselines | controller, CI `visual-snapshots` | four item-card and four signup PNGs |

## Order

Tasks run strictly one after another, in number order; no two implementers overlap. Shared files: Tasks 5 and 6
(`schemas/platform.ts`, `platform-metrics.ts` and its test, `Metrics.tsx`, `platform.json`, `schema.prisma`,
`platform-metrics.e2e-spec.ts`, `analytics-events.md`); Tasks 1, 2 and 4 (`common.json`); Tasks 2 and 6
(`THREAT-MODEL.md`); Tasks 5 and 7 (`auth.service.ts`).

## CI pushes

Budget: 6 runs, the owner asked before the 6th. Planned: push 1 after Tasks 1 to 9 (expected red only on the eight
deleted screenshots); push 2 with the baselines from run 1 and any fixes; push 3 after the final review's fix wave and
the records.

## What later work needs from this one

- Role guides, videos, support hours and the WhatsApp number stay the owner's (`00-OWNER-ACTIONS.md`); the hours go in
  `SupportDialog` when chosen.
- A hosted demo company and phone verification stay N/A (D-190).
- If help content outgrows ten articles or needs images, move it out of the bundle before the lazy limit is reached.
