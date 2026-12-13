# M12 close-out: UX, accessibility and frontend performance (checklists 01, 02, 03)

I wrote this at the end of the M12 build so that the next session can start from it rather than from the ledger. It
covers branch `m12-ux-a11y-perf`, off master `cde88c6`. The commits run from the plan (`f69842a`) to the Task 13 fix
(`c97a5c9`), plus the Task 14 commit that adds this file. `git log --oneline cde88c6..m12-ux-a11y-perf` lists them.
The plan is `docs/superpowers/plans/2026-12-12-m12-ux-a11y-perf.md`; the decisions are D-096 to D-100.

**Status:**
- All 14 tasks are implemented. Tasks 1 to 13 each passed their task review; tasks 2, 3, 4, 5, 7, 8, 9, 10 and 13 needed
  one fix round each. Task 14 is this documentation plus the two performance scripts.
- **The controller's final whole-branch review approved the branch with fixes, and the final fix wave made them**
  (`f08b09d` to the docs commit that updates this file; see "Final fix wave" below). The two wrong alert instructions are fixed ("Owed to
  you", item 1).
- **The branch is not merged and nothing was released.** No Railway command was run and no production URL was touched.

## What M12 built

| Task | What | Commits |
|---|---|---|
| 1 | API: a body-parser client error (aborted body, malformed JSON) is a 4xx and never reported. Production Sentry RASEED-API-3 (2026-12-12, an aborted `POST /auth/refresh` body) was the first API event seen from production. Dependabot holds Prisma and Playwright minors for the toolchain upgrade. | `f69842a..d07e2b1` |
| 2 | Route-level code splitting: `lazyRoute` with reload-once, `ChunkErrorBoundary`, `PageSkeleton`, offline screens preloaded at idle, every chunk precached (`check-sw.mjs`), the bundle visualizer behind `ANALYZE=1` | `d07e2b1..d8591c0` |
| 3 | Per-language locale chunks, Latin and Arabic font subsets (woff2, precached), react-router's production build, the JS budget in the build (200 KB initial, 100 KB per lazy chunk) | `d8591c0..2c4275a` |
| 4 | Accessible shell and primitives: contrast fixes, a global 2 px focus outline, 44 px targets, per-route titles, skip link, `RouteFocus`, dialog focus return, reduced motion, axe on WCAG 2.2 with heading rules | `2c4275a..50b7e2b` |
| 5 | `TableWrap` (focusable labelled table regions, captions), one polite `LiveAnnouncer` above the routes, loading status with `aria-busy`, a table behind the bar chart, alert icons, `scope="col"` on platform tables | `50b7e2b..a1586d4` |
| 6 | One Arabic/Latin search fold, shared (`searchFold`) and SQL (`raseed_search_fold`, migration `20261212120000_m12_search_fold`), memoised offline keys (D-099) | `a1586d4..c12ae0b` |
| 7 | The item picker as an ARIA 1.2 combobox with per-user, per-project recent items, wiped at sign-out | `c12ae0b..8db5ebc` |
| 8 | Movement entry: segmented type radiogroup, unit in the quantity label, back-dated hint, sticky submit on phones, remembered block/floor/element, a confirmation with the new balance and Record another, focus on the first invalid field | `fa838d2..0d2801f` (excluding `3e78dfe`) |
| 9 | Home per role (D-100), deep links for Reports, ItemCard and Transfers, dashboard figures linked to their reports, the project chip, back links | `8db5ebc..3e78dfe` |
| 10 | Trial countdown for MANAGEMENT only (D-096), the seats-full upgrade link, what-to-do guidance per alert type grouped by project, empty states that name the next step, end-aligned ledger figures | `7ab83d7`, `101f8c3` |
| 11 | `formatQtyUnit`, `formatPercent` (Arabic ٪), `MovementTypeBadge`, and the design-token guard in root lint (`pnpm lint:tokens`) | `7ab83d7..294e959` |
| 12 | axe on every route and the platform console in en and ar, at 320 px and with text spacing, plus dialogs and states (`e2e/helpers/seed-screens.ts`) | `101f8c3..f0a50b6` |
| 13 | Keyboard-only e2e, `pnpm screens:capture` (272 screens), `docs/ERROR-CODES.md` with a staleness test, the token contrast table, form-control borders at 3:1 (R30) | `f0a50b6..c97a5c9` |
| 14 | `scripts/perf/lighthouse.mjs`, `scripts/perf/inp-trace.mjs` (run by hand), `web-vitals` 6.2.3 as a root dev dependency, checklists 01 to 03 and the audit ticked, D-096 to D-100, this file, the handover | this commit |

### Performance evidence (Task 14, local stack only, at `c97a5c9`)

Measured against `vite preview` (which serves gzip) and the API on the test database, both started by hand and stopped
afterwards. Reports are in `out/evidence/` (git-ignored), so the numbers are copied here.

- **Bundle:** initial JS 170.38 KB gzip (281 KB before M12); largest lazy chunks the language catalogs, 26.86 KB (ar) and
  22.47 KB (en). Entry top modules: dexie 50.3 KiB, react-dom 41.7, decimal.js 31.3, react-router 20.8, i18next 17.5,
  zod 16.3. `out/evidence/m12-bundle-stats.html` was regenerated at `c97a5c9`.
- **Lighthouse 12.8.2, mobile, simulated throttling** (`node scripts/perf/lighthouse.mjs`, reports in
  `out/evidence/m12-lighthouse/`):

  | Page | Performance | Accessibility | Best practices | FCP | LCP | TBT | CLS |
  |---|---|---|---|---|---|---|---|
  | `/login` | 88 | 100 | 96 | 2.1 s | 3.6 s | 6 ms | 0.000 |
  | `/` as MANAGEMENT (dashboard) | 80 | 98 | 100 | 2.1 s | 3.8 s | 2 ms | 0.164 |

  - **How the signed-in run works.** Lighthouse's user-flow API needs the `lighthouse` and `puppeteer` packages, which
    the repo does not install. Instead Playwright's Chromium signs in through the login form, and the Lighthouse CLI
    attaches to that browser (`--port`).
  - **It is a cold load.** Lighthouse's storage reset clears the service worker and caches but keeps the refresh cookie.
  - **It is checked.** The script fails unless the run restored the session and `/dashboard` answered 200.
- **INP at 4x CPU** (`node scripts/perf/inp-trace.mjs`): **48 ms (good)**, on a 412x915 viewport. The run makes three
  storekeeper issues: choose the type, search the picker by code key by key, pick, pick from recents, type the
  quantity, record, then Record another.
  - The slowest interaction was Record another (48 ms). The quantity keystroke took 40 ms; no picker keystroke was
    among the ten slowest interactions (each 24 ms or less).
  - There were no CSP violations. web-vitals is the package's own file, added through CDP, never an inline script.
  - The trace is `out/evidence/m12-inp/movement-entry-trace.json` (open it in DevTools > Performance).
  - A desktop CPU at 4x is not a mid-range phone; the owner's Android run is the real check.
- **Gaps found (recorded, not fixed; Task 14 measures only):**
  - **Dashboard CLS is 0.164 against a target of 0.1, and the banners cause it, not the fonts.** `<main>` shifts twice
    while the dashboard loads, by about 0.10 and 0.07. Solved for distance, that is about 95 px and 69 px of downward
    movement, about 164 px in all: the height of the banner stack between the header and `<main>`. The banners mount
    after the first paint: the subscription and verify-email banners once `/api/me` answers (142 ms), the alert strip
    once `/api/alerts` answers (207 ms). Lighthouse attributes the larger shift to a web font loading, but the fonts
    arrive at 144–166 ms, next to the `/api/me` answer: the attribution is proximity, and a font swap does not move
    `<main>`'s top by 95 px. M12 did not change `font-display`, the families or the weights. The fix is to reserve the
    banner space or settle `/me` and `/alerts` before the shell's first paint (a design change, not done in M12).
  - **A separate, unmeasured effect: the Arabic face loads after the Latin one.** Task 3's per-subset font CSS carries no
    `unicode-range`, so the browser cannot know the Arabic glyphs are missing until the Latin file has loaded (Latin
    requested at 144 ms, `arabic-600` only at 173 ms). On this English run the effect is 0.00015; in Arabic, Arabic text
    paints in a system font until both files have arrived in turn. Restoring `unicode-range` is a measured perf task.
  - **LCP is 3.6 to 3.8 s under the simulated slow 4G.** The LCP element is text (the login footer link, and the
    dashboard's verify-email banner).
  - **The dashboard was measured with the verify-email banner showing**, because the seeded founder is unverified
    (`seed-screens.ts`). A verified manager does not see that banner, so their CLS and LCP may differ.
  - **Lighthouse's `skip-link` audit failed the skip link** on the dashboard: its `href="#main"` named no element.
    Fixed in the final fix wave (item 4): every screen's `<main>` has `id="main"`, and the axe scan now runs the
    `skip-link` rule.
  - **The signed-out `/login` logs a 401 from `/auth/refresh` and a 404 for `/favicon.ico`.** That costs best practices
    96.
  - **`pnpm dedupe --check` fails.** 80 lockfile lines would change, among them a second `decimal.js` (10.4.3).

## Decisions

- **D-096:** the trial countdown is shown to MANAGEMENT only; grace and read-only banners stay for every role (amends D-054).
- **D-097:** over-issue warns, and the server decides (an intentional deviation from checklist 01).
- **D-098:** lazy route chunks with reload-once, per-language locales, and the budget of 200 KB initial / 100 KB per lazy chunk, gzip.
- **D-099:** one Arabic/Latin search fold, shared and SQL, pinned by one fixture table.
- **D-100:** each role opens on its own home screen (STOREKEEPER Record, ACCOUNTANT Reports, the others the dashboard).

## Rulings (verbatim from the ledger)

Copied from `.superpowers/sdd/2026-12-12-m12-ux-a11y-perf/progress.md`, every line starting "Ruling R", in ledger order.
Two rulings have no line of their own, so their ledger lines are quoted after the list: R17 appears only inside the
Task 5 fix-round line, and R20 inside a Task 6 cannot-verify line.

- Ruling R1: Task 8 shows quantity with unit using the existing isolateName/formatQty pattern; Task 11 replaces every such join with formatQtyUnit (it greps) — why: keeps T8 independent of T11 order — cost if wrong: one extra edit in T11.
- Ruling R2: Task 4 Step 6 means: enable the best-practice rules heading-order and page-has-heading-one in addition to the WCAG tags (e.g. `.withTags(TAGS)` plus `.options({ rules: {...enabled:true} })` or `.withRules` in a second pass) — why: plan wording garbled — cost if wrong: none, intent is clear.
- Ruling R3: Task 1 e2e (malformed JSON) is a regression guard, not RED — Nest wraps entity.parse.failed in BadRequestException before the filter; the live bug (request.aborted) is pinned by unit test since supertest cannot observe an aborted client — cost if wrong: none
- Ruling R4: commit trailers may name the subagent model that wrote the commit (d07e2b1 says Sonnet 5.5); not rewritten — history rewrite on a shared branch costs more than it buys — cost if wrong: cosmetic
- Ruling R5 (T3 concern 1): precache must not carry the 12 guide screenshots (~1.1 MB) — add globIgnores for the guide images; the import guide is an online screen — cost if wrong: guide images not offline (acceptable). Goes into T3 fix round.
- Ruling R6 (T3 concern 3): a failed language-chunk load must never turn a successful sign-in into an error — catch in AuthProvider.adopt/setLocale, keep the current language — goes into T3 fix round.
- Ruling R7 (T3 concern 4): "Arabic h1 of the landing screen" = the screen an offline reload at / lands on (NeedsConnection for a manager) in Arabic — accepted as implemented.
- Ruling R8 (T3 concern 5): weights 400/600 only, as before; faux 500/700 stays — deferred minor (font weights review) — cost: slightly synthetic bold.
- Ruling R9 (T3 concern 6): `pnpm --filter @raseed/web test <file>` must keep reaching vitest — move the node test to its own script and make sure CI still runs it — T3 fix round.
- Ruling R10 (T4 concern 1): axe color-contrast skipping most Arabic text predates M12; not fixed in T4 — carry to Task 12 dispatch (consider a contrast check that does not depend on axe for ar, e.g. Task 13's contrast test over tokens) and note in checklist 02 at close-out — cost if wrong: an ar-only contrast bug slips (en scans catch shared tokens).
- Ruling R11 (T4 concern 2): heading-order/page-has-heading-one block at any impact, with a ran-assertion — accepted (R2 intent).
- Ruling R12 (T4 concern 3): out-of-list edits accepted (same defect class / required by the change).
- Ruling R13 (T4 concern 4): Arabic tab titles must use the localized app name (common:app.name = رصيد), not the Latin 'Raseed' — the brief's template meant the app name — goes into T4 fix round.
- Ruling R14 (T5 concern 3): LiveAnnouncer must sit above the routes (TenantApp and PlatformApp, beside RouteFocus), not in AppShell which remounts per route — otherwise an announcement made on submit-then-navigate (Task 8 "Record another"/confirmation) is lost — T5 fix round. Cost if wrong: one more provider level.
- Ruling R15 (T5 concern 1): region name "Table: <label>" (common:tableRegion) accepted — avoids duplicate names with the Card title.
- Ruling R16 (T5 concern 2): aria-busy on <main> accepted.
- Ruling R18 (T6 concern 1): a term that folds to empty (only tatweel/harakat) returns no items online and offline — accepted, consistent both ends — cost if wrong: a user searching a lone diacritic sees nothing.
- Ruling R19 (T6 concern 2): locale-special case mappings (final sigma, Turkish İ) out of scope — Arabic/Latin inventory names.
- Ruling R21 (T7 concerns 1-5): nameEn nullable accepted (matches Item); recents only where projectId is passed (MovementEntry) accepted — Plan/TransferNew may adopt later; localUserState.ts + LOCAL_USER_PREFIX accepted, Task 8 must use LOCAL_USER_PREFIX.tags; typed results staying open after blur accepted (phone keyboard); count via shared useAnnounce accepted.
- Ruling R22 (T4 carried minor x T9 D-100): load-time redirects (role home, RequireAuth, catch-all, platform login) must not move focus; real user navigations still do — mechanism left to T9 implementer with a test — cost if wrong: focus ring drawn at cold start.
- Ruling R23 (T9 concerns): EditRequests back -> "/" (role home) accepted; ?status=IN_TRANSIT mapped to DISPATCHED with a visible Status filter accepted (brief named a non-existent status; the link text, not the enum, is the contract); STOCK_VALUATION/MOVERS ids accepted; Dashboard nav entry hidden for STOREKEEPER/ACCOUNTANT accepted (their / redirects); chip from reference cache accepted (hidden when not cached).
- Ruling R24 (T8 concerns): online save -> confirmation replaces the form with "Record another" accepted (brief); queued entries keep inline status without a balance (no server balance offline) accepted; scroll-padding on html:has(.entry-form) accepted (iOS<15.4 negligible), on-screen-keyboard check owner-owed with the Android run; Field.label ReactNode and movementTags.read lists arg accepted; balance re-read via api.stockBalance accepted.
- Ruling R25 (T10 concerns): new alert guidance + empty-state copy (en+ar) accepted for now — OWNER REVIEW at close-out (client-facing copy, Arabic especially); duplicate action names header+empty state accepted (different regions); upgrade link on every plan accepted (seats bought on billing for any plan); storekeeper edit-requests empty state -> catalog accepted.
- Ruling R26 (T11 concern 2): token guard scope is apps/web/src (brief); API Decimal->wire toFixed and build scripts are out of scope by design — cost if wrong: none (not UI formatting).
- Ruling R27 (T11 concerns 3-4): formatPercent + Arabic ٪ accepted (locale-correct; digits stay Western); ADJUSTMENT for the brief's CORRECTION accepted (real enum); transfer in/out sharing colour+icon accepted if labels differ; voided badge not struck through -> reviewer to check voided rows still read as voided; ItemCard balance figure and qtyWithUnit label left as isolateName accepted.
- Ruling R28 (T12 concerns): out-of-view contrast exception at 320 px accepted (judged at desktop width) — add a note to checklist 02 at close-out; storekeeper 4 types correct; run time 2.15x accepted (CI browser job timeout-minutes 20, local 4.3 min); seeding back-dating via admin connection guarded to test DB accepted; Arabic contrast 0 judged on platform tables -> Task 13 token contrast test is the backstop (R10); third platform admin in global-setup accepted.
- Ruling R29 (T13 concern 1): native date input calendar button (closed shadow root) not measurable — accepted, recorded as annotations.
- Ruling R30 (T13 concern 2): input/select borders slate-300 on white ~1.5:1 fail WCAG 1.4.11 (3:1 for boundaries that identify a control) — this milestone's job is AA, so FIX: form-control borders move to a token >=3:1 on white and on the page background, pinned in the contrast table — T13 fix round — cost if wrong: slightly darker field borders (visual change, mention to owner).
- Ruling R31 (T13 concern 3): "audit list" absent; Handled-in column from ERROR_CODES.X / forCode('X') references accepted.
- Ruling R32: invalid border vs default differ by hue only (1.01:1) — accepted: invalid state also has error text + aria-invalid (WCAG 1.4.1 met by text).
- Ruling R33: final fix wave = the reviewer's list items 1-10 including optional item 8 (link hover contrast; a11y milestone) — one fixer. CLS/unicode-range/preload timing/D-098 "initial" meaning (R-2, R-5..R-7) stay recorded as perf follow-ups, surfaced to owner — cost if wrong: CLS stays 0.164 on banner-heavy screens until a perf task.

R17 and R20, as the ledger has them:

- Task 5: review Needs fixes (2 Important: live region never cleared; CardTable ledger not a focusable region). Fix round 1 sent with R14 + R17 (platform scroll containers wrapped too).
- Task 6: ⚠️ cannot-verify: production DB must be PG>=13, UTF8 for normalize(NFKC) in the migration. Ruling R20: verify before release (railway commands are owner-gated; the m12 migration runs on deploy) — put in the handover's release checklist — cost if wrong: deploy migration fails (rolled back, no data loss).

## Gates

**Task 14 gate:** run 2026-12-13 by the Task 14 implementer on `c97a5c9` plus this commit's changes (the Task 14 commit; its
code changes are the two perf scripts, their helper and the `web-vitals` dev dependency; nothing under `apps/` or
`packages/` changed):
- `pnpm lint` exit 0 (eslint for all packages, logical CSS, design tokens 175 files with 1 allow-listed, root eslint).
  Root lint does not reach `scripts/`; `pnpm exec eslint --max-warnings 0 --ext .mjs scripts/perf` exits 0 as well.
- `pnpm typecheck` exit 0.
- `pnpm test` exit 0: shared 325, api 678, web 112 files and 1384 tests, `test:scripts` 6/6, `docs:errors:test` 5/5.
- `pnpm audit --prod --audit-level high` exit 0 (9 known: 2 low, 6 moderate, 1 high ignored by GHSA, as in M11).
- `NODE_ENV=production pnpm --filter @raseed/web build` passed (budget: initial JS 170.38 KB of 200 KB).
- Not run by Task 14: the API e2e suite and the browser suite (no app code changed). The two perf scripts were run once
  each against the local stack, with the results above.

**Fix wave gate:** run 2026-12-13 by the fix-wave implementer at `ec408ab` (`8f4ece8` after it changes two markdown
files only); recorded in `.superpowers/sdd/2026-12-12-m12-ux-a11y-perf/fix-wave-report.md`.

**Final gate:** run 2026-12-13 by the controller at `8f4ece8`, every step of `.github/workflows/ci.yml` and
`secrets.yml` in order, all exit 0:
- `pnpm audit --prod --audit-level high`, api `db:generate`, `pnpm lint`, `pnpm typecheck`, `lint:rtl:test`,
  `lint:tokens:test`, `docs:errors:test`, `test:e2e:guard`.
- `pnpm -r test` (web 1421), web `test:scripts`, api `test:e2e` (1311/1311), api build.
- `pnpm test:e2e:browser` (105 passed, 4.3 min), `pnpm build` (initial JS 170.41 KB of 200 KB).
- `docker build` of the api, web and ops images; gitleaks 8.30.1 over full history (579 commits, no leaks).

The only later commit adds this paragraph.

## Owed to you

1. **Copy review (Ruling R25): please read the new alert guidance and empty-state text, in en and ar, Arabic
   especially, and send corrections.** It is client-facing and was written by an agent.
   - **Fixed in the final fix wave (`f08b09d`), with the wording the final review proposed:**
     - `alerts:todo.TRANSFER_OVERDUE` assumed the reader was the sender ("Ask them to receive it"), but the alert reaches
       both projects. It now names no reader: "Sent but not yet received. If it has arrived, the receiving project
       should receive it on the transfer; if not, follow up between the two projects."
     - `alerts:todo.PLAN_REACHED` ("Raise the plan before issuing more") read as if the plan were enforced for everyone
       and told storekeepers to raise it. It now says: "Everything planned has been issued. If more is needed, a stores
       manager can raise the plan. Further issues are reported as over plan; where the project requires approval, a
       storekeeper's further issue needs a stores manager's approval."
     - Still yours to judge: `todo.PLAN_EXCEEDED` ("…or raise the plan") has the same "who" question in a milder form,
       and `settings.json` says «مدير مخازن» where `movements.json` says «مدير المخزن».
   - **The keys** (in `apps/web/src/locales/en/` and `ar/`):
     - `alerts`: `empty`, `emptyNext`, and `todo.MIN_QTY`, `todo.EXPIRY_SOON`, `todo.EXPIRED`, `todo.PLAN_REACHED`,
       `todo.PLAN_EXCEEDED`, `todo.TRANSFER_OVERDUE`, `todo.TRANSFER_SHORT`, `todo.PRICE_PENDING`,
       `todo.EDIT_REQUESTS_PENDING`
     - `assets`: `emptyNext`, `emptyAsk`
     - `catalog`: `emptyNext`, `emptyAsk`, `noResultsNext`
     - `imports`: `history.emptyNext`, `history.openGuide`
     - `movements`: `editRequests.emptyQueueNext`, `editRequests.emptyOwnNext`, `editRequests.openCatalog`
     - `offline`: `sync.pendingEmptyNext`, `sync.issuesEmptyNext`
     - `plan`: `emptyNext`, `emptyAsk`, `noProjectsAsk`, `addProject`, `noProjectsNext`
     - `settings`: `users.seatsUpgrade`, `audit.emptyAll`, `audit.emptyFiltered`, `audit.clearFilters`
     - `transfers`: `list.emptyNext`, `list.emptyView`
   - The screens that show them are in `out/evidence/m12-screens/` (`pnpm screens:capture`).
2. **Release check (Ruling R20): before the M12 release, please run three queries on the production database.** The
   migration `20261212120000_m12_search_fold` uses `normalize(..., NFKC)` and runs on deploy; the online search calls
   `raseed_search_fold`, which uses `lower()`. Railway's Postgres is version 16.
   - `SHOW server_encoding;` must say `UTF8`. If it does not, the migration fails and rolls back, with no data loss.
   - `SELECT datctype FROM pg_database WHERE datname = current_database();` must not be `C` or `POSIX`. (The review
     asked for `SHOW lc_ctype;`, but Postgres 16 no longer has that setting and the command errors; this query reads
     the same value.) Under a `C` ctype `lower()` folds ASCII letters only, so an item named with É or Ş would be
     found offline and not online. UTF8 alone does not rule this out.
   - The decisive one: `SELECT lower('É') = 'é';` must return `true`.
   - The local test database (`raseed_test`, `postgres:16-alpine`) reports `en_US.utf8` and `true`; CI uses the same
     image. Railway commands are yours to run.
3. **Manual checks only you can do:**
   - **The timed run on a mid-range Android phone (checklist 01).** A new user records a receipt, an issue and a
     transfer. Please report the times, and check that the on-screen keyboard does not hide the sticky Record button
     (R24).
   - **A screen-reader pass with NVDA + Chrome and TalkBack (checklist 02),** on movement entry and the item card in
     Arabic and English. Please also listen for two things:
     - whether a repeated polite message (the same confirmation twice) is read again;
     - how the narrow no-break space (U+202F) and the FSI/PDI marks around units ("4 bag") are voiced.
   - **The backup cron (carried from M11):** run `railway cron list --service backup` and confirm that scheduled runs,
     not only the manual one, appear.
4. **Visible changes to expect when M12 is released:**
   - Form-field borders are darker, so a field's edge meets 3:1 contrast (R30).
   - Arabic percentages use ٪ (digits stay Western).
   - Each role opens on its own home: a storekeeper on Record, an accountant on Reports. Management and stores managers
     keep the dashboard (D-100). The Dashboard link is hidden for the first two.
   - The "trial ends in N days" banner shows to MANAGEMENT only. Grace and read-only banners still show to everyone
     (D-096).
   - An online save on Record shows a confirmation panel (type, item, quantity, new balance) with "Record another".
     It replaces the cleared form.
   - The first visit to a screen downloads its chunk, so the page skeleton can flash on a slow network.

## Deferred from this milestone (with reasons)

- **Global search; alert acknowledgement.** Both are L-sized, and acknowledgement needs a design for derived alerts
  (D-027), which have no identity.
- **Server-state cache (TanStack Query); prefetch on hover.** These are architecture changes with no measured pain yet.
  Revisit after the INP and Lighthouse numbers. The numbers above show no interaction pain (INP 48 ms). The gaps they
  show are load-time ones: CLS on the dashboard, and LCP under slow 4G.
- **Toast system; skeletons beyond the route fallback; on-blur validation app-wide.** Feedback works through inline
  status; revisit with user feedback.
- **Sortable columns, sticky headers, persisted filters with chips, and mobile card views for wide tables.** Each
  touches every list. This is a later "lists" milestone.
- **Mobile bottom navigation and a dashboard date range.** Design first; the date range needs API parameters.
- **Item card windowing and the 10k-movement fixture.** These follow the API's full-replay-per-page cost
  (`item-card.service.ts`, audit gap 22).
- **Keyboard shortcuts.** Optional in checklist 02.
- **IndexedDB storage measured for the pilot tenant.** This needs the pilot data loaded in a browser.
- **Owner items:** the timed run on a mid-range Android, and the NVDA and TalkBack passes.

## Not built, and not on the deferred list

These checklist items were neither in M12's plan nor deferred by it. They stay open in the checklists:

- **Checklist 01:**
  - an unsaved-changes warning before leaving a form (only the app-update banner protects a dirty form);
  - a reason on archive project and on deactivate user or asset;
  - search results ordered by the current project's stock (recent items are done);
  - a strikethrough on voided rows (they carry the Voided badge and the reason instead);
  - the Add project limit's upgrade link, which was not re-checked.
- **Checklist 02:**
  - required fields indicated in text;
  - an error summary on long forms;
  - arrow keys and `aria-controls` on the Transfers tabs.
- **Checklist 03:**
  - lockfile duplicates (`pnpm dedupe --check` fails);
  - metric-matched fallback fonts;
  - unpaged assets, alerts and imports lists.
  - **Not verified in M12:** waterfalls, memoisation, IndexedDB indexes and transactions, and API response fields.

## Known gaps: deferred minors from the task reviews (verbatim from the ledger)

Every ledger line marked "minor (deferred…)", "owner-owed" or "cannot-verify", in ledger order (Ruling R24, which the
ledger records among them, is under Rulings above). The final fix wave fixed these lines: Task 2's ChunkErrorBoundary
reporting, Task 4's Dialog restoreFocus, Task 6's parity fixtures, Task 10's two copy lines, and Task 11's
MovementTypeBadge `Object.hasOwn` (see "Final fix wave"). Task 12's 320 px dialog check stays deferred (the final
review's triage).

- Task 2: minor (deferred): one global reload flag relies on no nested lazyRoute (doc added in fix round)
- Task 2: minor (deferred): flag can stay '1' after reload to a chunkless screen (fails safe)
- Task 2: minor (deferred): ChunkErrorBoundary never reports to Sentry; module-eval bugs in a chunk look like "check your connection"
- Task 2: minor (deferred): first-failure promise never settles if a beforeunload prompt cancels the reload
- Task 2: minor (deferred): App.test.tsx:193-203 stub cleanup not in afterEach/finally
- Task 2: minor (deferred): common:loading duplicates common:app.loading
- Task 2: minor (deferred): ANALYZE=1 deploy build would ship public stats.html (write outside dist?)
- Task 2: minor (deferred): act() stderr noise in ~20 web test files (predates M12; verify)
- Task 3: minor (deferred): namespace list in 3 places (NAMESPACES, en/index.ts, ar/index.ts) with no tying test
- Task 3: minor (deferred): Reports.tsx:241 swallows ensureLocale failure -> totals label stays ''
- Task 3: minor (deferred): budget counts only type=module scripts; comment that classic blocking scripts are excluded
- Task 3: minor (deferred): .woff fallbacks emitted but not precached (harmless; do not "fix" check-sw)
- Task 3: minor (deferred): initI18n's { reloadOnce: true } call site not pinned by a test
- Task 3: minor (deferred): flag can linger after a locale-triggered reload until a lazy route loads (safe direction)
- Task 3: minor (deferred): platform toggle catch untested; Reports gives no feedback on a failed locale load
- Task 4: minor (deferred): platform screens set no document title (no PageHeader)
- Task 4: minor (deferred, CARRY TO TASK 9): RouteFocus focuses h1 on any pathname change incl. load-time redirects and late h1s; no "focus moved since navigation" guard -> HomeGate role-home (D-100) must not be a client <Navigate> redirect that steals focus/draws ring at cold start, or add the guard there
- Task 4: minor (deferred): Dialog restoreFocus does not verify focus landed (disabled/inert opener -> body)
- Task 4: minor (deferred): usePageTitle has no cleanup; screens before PageHeader keep previous title (AssetDetail loading/error)
- Task 4: minor (deferred): CardTable link min-h-11 unconditional (desktop rows +28px); coarse: would keep desktop dense
- Task 4: minor (deferred): a11y.spec reduced-motion reset not in finally
- Task 5: minor (deferred): BarChart sr-only <thead> (position:absolute) may drop column-header relationships in real browsers
- Task 5: minor (deferred): loading-state tests only on Catalog/Plan
- Task 5: minor (deferred): ItemCard comments now above wrong line; duplicated loading comment in 6 files
- Task 5: minor (deferred): useSubscription.test "is writable while unknown" flaked once under full-suite load
- Task 5: owner-owed: real screen-reader check that repeated polite messages re-announce (NVDA/TalkBack pass)
- Task 6: ⚠️ cannot-verify: production DB must be PG>=13, UTF8 for normalize(NFKC) in the migration. Ruling R20: verify before release (railway commands are owner-gated; the m12 migration runs on deploy) — put in the handover's release checklist — cost if wrong: deploy migration fails (rolled back, no data loss).
- Task 6: minor (deferred, cheap — final review should fix): parity fixtures don't pin all 20 SQL translate digits or the btrim list; fixture comment about NBSP/ideographic space wrong (NFKC maps them first; those btrim entries are dead)
- Task 6: minor (deferred): per-row fold ~10x ILIKE CPU (~0.3 s at 20k items) — note path: generated column + pg_trgm
- Task 6: minor (deferred): fixtures exported from shared runtime barrel (plan-mandated); two copies of the digit map (westernDigits.ts and search-fold.ts)
- Task 6: minor (deferred): load-induced timeouts in MovementEntry.offline.test and api pilot/convert.test under full root run
- Task 7: minor (deferred): aria-activedescendant can point at a removed option for one commit (clamp at render)
- Task 7: minor (deferred): recent option has no Inactive badge; deleted recent (404) stays listed
- Task 7: minor (deferred): focusAfter ref can stay 'change' if onSelect declines (latent)
- Task 7: minor (deferred): Down/Up wrapping untested; 'remembers nothing when refused' lacks mutation evidence / waits on any alert
- Task 7: owner-owed/manual: Escape twice in a real browser clears type=search box and may show recents (acceptable per ARIA)
- Task 7: minor (deferred): Change-meanwhile test passes via onChange bump (title overstates); no busy state while a recent resolves; loadError not cleared on typing/pick
- Task 9: ⚠️ cannot-verify: full browser suite on fa838d2 — implementer reports 52/52 after its changes (single commit); controller re-runs full suite at the final gate.
- Task 9: minor (deferred): Reports doesn't validate company-wide ?projectId= against the list (ItemCard does)
- Task 9: minor (deferred): invalid ?from=/?to= show blank date input + error; drop unparseable days on read
- Task 9: minor (deferred): e2e homeHeading accepts any role's home (loss of e2e precision)
- Task 9: minor (deferred): R22 latch never resets; SR browse-mode click case unlatched (comment)
- Task 9: minor (deferred): disallowed ?report= stays in URL after fallback
- Task 9: minor (deferred): HomeProject read not reset at session end (same user re-sign-in briefly shows previous name; corrected by live query)
- Task 8: minor (deferred): failed lists read restores delisted tags as free text (server refuses; offline -> sync issue)
- Task 8: minor (deferred): focusInvalid stays true after an error-free submit (latent)
- Task 8: minor (deferred): SegmentedControl reads dir from closest('[dir]') (dir=auto reads ltr; use computed direction)
- Task 8: minor (deferred): untested: item combobox as first invalid; Record another before re-read settles
- Task 8: minor (deferred, OWNER NOTE): arrowing through types clears typed price each step (matches old select reset)
- Task 8: minor (deferred): save never announced if Record another pressed before re-read settles
- Task 8: minor (deferred): act() warnings in touched route tests incl. new SyncIssues retry test
- Task 8: ⚠️ cannot-verify: Card px-4 assumed by sticky bar -mx-4 (320px e2e partly covers) — check in Task 12's 320px axe/visual pass
- Task 10: minor (deferred, FIX IN FINAL WAVE — wrong copy): TRANSFER_OVERDUE guidance assumes sender ("ask them to receive it") but receiving storekeeper also sees it; suggest "Receive it if it has arrived, or follow up with the receiving project."
- Task 10: minor (deferred, FIX IN FINAL WAVE — misleading copy): PLAN_REACHED "Raise the plan before issuing more" reads as enforced; overrun is report-only
- Task 10: minor (deferred): projectId with no projectName loses project heading; readOnlySweep lacks empty-catalog case; AuditLog Clear filters drops focus to body; single-project roles see redundant project h3
- Task 11: minor (deferred): U+202F makes quantity+unit one word on select/paste (paste fails validation safely)
- Task 11: minor (deferred, cheap): hex rule false-positives on #add/#bad/#faced and "issue #123" comments; misses Intl.NumberFormat without new and px inside calc/multi-value arbitrary classes
- Task 11: minor (deferred, cheap): MovementTypeBadge fallback indexes plain object (constructor/__proto__ crash) -> Object.hasOwn; unknown-type label untested; locale reset not in afterEach
- Task 12: minor (deferred, cheap): storekeeper type count asserts >0 not toHaveLength(4)
- Task 12: minor (deferred, cheap — final wave): dialogs/states scanned at desktop only; add a 320 sidewaysOverflow check in dialog()
- Task 12: minor (deferred): bgOverlap exception checks intersection not elementFromPoint; clipped-text check horizontal only; platform-company marker weak; a11y.spec ~830 lines
- Task 13: minor (deferred): parseCodes silently skips non-matching lines (throw instead); keyboard report check matches "Table: " prefix only; context closed only on success; duplicate white-on-brand-700 rows
- Task 13: minor (deferred): PAIRS misses nav white on black/20 over gradient, text-white/90, slate-700/500 uses; gradient stops are hex in tailwind config, not tokens
- Task 13: minor (deferred): focus 'differs from backdrop' is exact RGB equality, not a ratio

## Final fix wave

The final whole-branch review (`cde88c6..6095d42`) approved the branch with fixes and listed ten items. All ten are
done; item 8, the only optional one, was ruled in (Ruling R33). Each test was shown failing before its fix; the
evidence is in `.superpowers/sdd/2026-12-12-m12-ux-a11y-perf/fix-wave-report.md`.

| Item | What | Commit |
|---|---|---|
| 1 | `todo.TRANSFER_OVERDUE` names no reader (en, ar); a test renders it for the sending project's storekeeper | `f08b09d` |
| 2 | `todo.PLAN_REACHED` says who can raise the plan and what happens to further issues (en, ar) | `f08b09d` |
| 3 | `ChunkErrorBoundary` reports a chunk failure's cause to error tracking when online; the screen is unchanged | `f218ac9` |
| 4 | `id="main"` on the `<main>` of all 27 screens that render AppShell, pinned by a source test; axe's `skip-link` rule runs in the a11y e2e, blocking at any impact | `54ef5c2` |
| 5 | `Dialog` moves focus to the screen's h1 when the opener refuses focus (disabled or inert) | `e6d1dab` |
| 6 | `Transfers` (`?status=constructor`) and `MovementTypeBadge` look up own keys only (`Object.hasOwn`) | `9674079` |
| 7 | The fold fixtures pin every digit of both ranges, U+066B, the trim characters that survive NFKC, and `É`/`Ş` (the `lower()` ctype dependence); a swapped digit in the SQL function, on the test database only, fails the API e2e | `33a16b2` |
| 8 | Text links darken to brand-800 on hover (7.58:1), not brand-600 (3.74:1); the pair is in the contrast table and a source check bans `hover:text-brand-600` | `7a2150c` |
| 9 | The R20 release check adds the ctype and `lower('É')` queries ("Owed to you", item 2; the handover) | the docs commit |
| 10 | This section, the CLS paragraph, the duplicated R24 dropped, checklists 01–03 updated | the docs commit |

- Ruling R34 (2026-12-13, after this close-out, on the owner's review of item 6): `Object.hasOwn` is accepted, and the browser floor (browserslist and the Vite build target) is deferred to checklist 05. M13 declares it (`docs/superpowers/plans/2026-12-13-m13-checklists-04-07.md`, M13-d).

## Seams (for the final review)

| Producer | Consumer | Crossing value |
|---|---|---|
| Task 2 `lazyRoute`, `PageSkeleton`, `preloadOfflineRoutes` | Tasks 3, 4 (`RouteFocus`), 12 | chunk names in the budget; offline precache |
| Task 3 `loadLocaleResources` | Tasks 4–13 | every new string is present in both languages at runtime, not just in JSON |
| Task 4 `usePageTitle`, Dialog focus, `RouteFocus` | Tasks 5, 8, 12, 13 | dialogs used by MovementEntry/TransferDetail; titles asserted by axe/screens |
| Task 6 `searchFold` | Task 7 picker, API catalog | same results online and offline for the same query |
| Task 7 `recentItems`, `clearLocalUserState` | Task 8 MovementEntry and `movementTags` | push after save/queue, read per user+project; both cleared on sign-out |
| Task 9 report URL params, HomeGate landing | Task 9 Dashboard links, Tasks 12–13 screens and flows | report ids and param names; where each role lands |
| Task 11 `formatQtyUnit` | Tasks 8, 9 (replace ad hoc joins landed earlier) | quantity-with-unit text in confirmation, dashboard, card |

## What comes next

The controller's final gate, then the M12 PR. After it merges, the release is
`git push origin origin/master:release`, after the R20 check (owner). Then come the next checklists (04 onward),
audit Priority 3, and the M12 deferred list above.
