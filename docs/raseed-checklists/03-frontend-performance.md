# 03 Frontend Performance

Target devices are mid-range and low-end Android phones on mobile data.

*M12 (2026-12-13, branch `m12-ux-a11y-perf`, record in `docs/M12-CLOSEOUT.md`): each done item carries a one-line evidence pointer. "Deferred (M12 close-out)" items have their reason in the close-out. **[owner]** items need the owner's phone. Lab numbers below were measured at `c97a5c9` on the local stack (`vite preview` + the API on the test database), never against production.*

## Targets
- [ ] First load of app shell under 3s on a mid-range Android over 4G; repeat loads under 1s from service worker cache **[owner]**
  - Lab only: Lighthouse mobile (simulated Moto G Power, slow 4G, 4x CPU) gives FCP 2.1 s and LCP 3.6 s on `/login`, FCP 2.1 s and LCP 3.8 s on the signed-in dashboard (`scripts/perf/lighthouse.mjs`). LCP is over 3 s under that throttling (a gap). The real-device first and repeat loads belong to the owner's Android run.
- [x] INP under 200ms on movement entry and item picker
  - M12 evidence (`scripts/perf/inp-trace.mjs`): INP **48 ms** (good) at 4x CPU slowdown on a 412x915 viewport, three storekeeper issues (type, picker search by code, pick, recent pick, quantity, record, Record another); the slowest interaction was Record another (48 ms). A desktop CPU at 4x is not a mid-range phone; the owner's Android run is the real check.
- [x] CLS under 0.1
  - Lab: `/login` 0.000, signed-in dashboard **0.164** (a gap): `<main>` shifts twice while the dashboard loads, about 0.10 and 0.07 (Lighthouse `layout-shifts`), about 95 px and 69 px, 164 px in all. That matches the banner stack (subscription, verify-email, alert strip) mounting after `/api/me` and `/api/alerts` answer; Lighthouse's web-font attribution of the larger shift is proximity (the fonts arrive next to the `/api/me` answer). Measured with the seeded founder's verify-email banner showing. Not fixed in M12: the fix is to reserve the banner space or settle `/me` and `/alerts` before the first paint. *2026-12-18 audit: not re-measured since M12; M21 tiered the alerts banner (D-189) but no Lighthouse rerun is recorded, so the 0.164 stands.*
  - *2026-12-18 M22 (D-191): stays open; the cause is removed, the figure is not measured. `components/shell/useShellSettled.ts` (`ShellSettleProvider`, `SHELL_SETTLE_CAP_MS` = 800) makes `AppShell` hold the banners and the page together, behind a `LoadingStatus`, until the first `/me`, the alerts read and (for a manager) the terms-status read settle, then show them in one frame. It never holds offline or on later navigations, and the cap (800 ms) means a slow `/me` never hides the page (`useShellSettled.test.tsx`: `holds the page until the first /me and alerts read settle`, `shows the page after the cap`, `does not hold offline`, `does not hold on the next navigation`). The cost is that first paint of a signed-in page can wait up to 800 ms; LCP was already over budget (3.6 to 3.8 s). Measured by the Lighthouse rerun in M25. Not fixed here: the phone header's project chip can still pop in on a cold load.*
  - *2026-12-20 M25: measured in CI now, not by Lighthouse: `e2e/mobile-cls.spec.ts` (the `mobile` project, Pixel 7, English) sums every `layout-shift` entry without `hadRecentInput` over the load (a `PerformanceObserver` with `buffered: true`, registered by `addInitScript` before the page's own scripts), read once the h1 is up, the network is idle (5 s at most) and 1,500 ms more (past `SHELL_SETTLE_CAP_MS`, 800). That sum is never lower than Chrome's session-window CLS, so it is the stricter figure. Four cases, each `toBeLessThan(0.1)` and each figure in the Playwright report (a `cls` annotation) and the job log: `/login` and `/` signed out, and the dashboard on a cold load (a fresh page after sign-in) for a verified MANAGEMENT founder and for an unverified one with the verify-email banner (M12's 0.164 case). The figures are added here from the first CI run.*
  - *2026-12-20 M25: ticked. CI run 50561788055, phone project (Pixel 7): `/login` signed out 0; `/` signed out (landing) 0; the dashboard for a verified owner 0; the dashboard for an unverified owner with the verify-email banner 0; the forced-shift control passed, so the observer reports. Limit 0.1. These are zeros from one run of headless Chromium on the CI runner with the data already present, not field data; M12 measured 0.164 on the dashboard before the banner fix (D-191). The spec runs on every pull request, so a regression fails CI.*
- [ ] Initial JS under 200KB gzipped; each lazy route chunk under 100KB where possible
  - Intentional deviation (D-196, amends D-098; a controller ruling for the owner to confirm, `docs/M25-CLOSEOUT.md` "Owed to you" 1): the initial-JS budget is 210 KB gzip since M25. Initial JS is **205.65 KB**, over the line's 200 KB, so the box is unticked on 2026-12-20 (Task 5 had left it ticked). The lazy-chunk half is met: the largest lazy chunk is `ar`, 37.18 KB, against 100 KB.
  - *2026-12-20 M25 (D-196): the initial-JS budget is now 210 KB gzip (zod 4's JSON-schema code is in every schema; was 200, D-098). Initial JS 205.93 KB on zod 4.6.7, from 191.86 KB on zod 3.25.76; 205.65 KB after the jitless fix (`packages/shared/src/zod-config.ts`). The 100 KB per lazy chunk is unchanged.*
  - M12 evidence (`983125a`, `21d4360`, D-098): initial JS **170.38 KB** gzip (from 281 KB before M12); the largest lazy chunks are the language catalogs, 26.86 KB (ar) and 22.47 KB (en).
- [x] Performance budget enforced in CI (bundle size check)
  - M12 evidence (`21d4360`, `f9d8e03`): `apps/web/scripts/check-bundle-size.mjs` runs in the web `build` script (CI's build job) and fails over 200 KB initial or 100 KB per lazy chunk, with `node --test` fixtures.
  - *2026-12-20 M25 (D-196): fails over 210 KB initial now (`INITIAL_LIMIT`); 100 KB per lazy chunk unchanged.*

## Bundle
- [x] Route-level code splitting with `React.lazy` and Vite dynamic imports
  - M12 evidence (`983125a`, D-098): every route and `PlatformApp` through `lazyRoute`, reload-once on a failed chunk (`lazyRoute.test.ts`); never-visited offline screens open from precache (`a never-visited offline screen opens from precache`).
- [x] Heavy features lazy-loaded: charts, reports, import centre, admin, date libraries
  - M12 evidence (`983125a`): Reports, Imports, the platform console and the dashboard chart are their own chunks; the QR library is a lazy chunk (9.88 KB). The app has no date library.
- [x] No full lodash, moment, or large icon packs; icons imported individually
  - Evidence: no lodash, moment or date library in `apps/web/package.json`; lucide icons are named imports (lucide-react is about 8 KiB gzip in the entry).
- [x] Locale data (i18n catalogs) loaded per language, not both
  - M12 evidence (`21d4360`, `2c4275a`): `loads only the active language at start`, `setLocale loads the new language before switching`.
- [x] Bundle analyzed (`rollup-plugin-visualizer`); top 10 modules reviewed
  - M12 evidence (`983125a`): `ANALYZE=1 pnpm --filter @raseed/web build`. Top 10 of the entry at `c97a5c9` (161 modules, gzip per module): dexie 50.3 KiB, react-dom 41.7, decimal.js 31.3, react-router (production build) 20.8, i18next 17.5, zod 16.3, shared `errors.ts` 5.3, `api/queries.ts` 3.5, shared import templates 3.1, `offline/sync.ts` 2.9. All are needed by the shell or the offline engine on first paint.
- [x] Dependencies checked for duplicates in the lockfile
  - Checked 2026-12-13: `pnpm dedupe --check` fails (80 lockfile lines would change, among them a second `decimal.js` 10.4.3 and duplicate `browserslist`, `rollup`, `lru-cache`). Not applied in M12 (a lockfile change wants its own gated PR). *2026-12-18 audit: still open; two `@babel/types` versions remain (M18 close-out, D-158 own-PR dedupe not done).* *2026-12-20 (M25): `pnpm dedupe` applied once (`pnpm-lock.yaml` only, 43 entries; one `@babel/types`, `decimal.js`, `browserslist`, `rollup`, `lru-cache` 11.x left); `pnpm dedupe --check` exits 0; the initial JS stayed 205.93 KB gzip. Rechecked every quarter by the `dedupe-check` calendar row (`docs/runbooks/ops-review.md` "Quarterly" 8); not a CI gate, because a transitive release anywhere would turn unrelated pull requests red.*

## Rendering
- [x] Long lists (item catalog with 600+ items, item card with 10k movements) virtualized or paginated
  - Partly: the catalog and the item card ledger are cursor-paginated (the ledger 50 a page). Item card windowing and the 10k-movement fixture: Deferred (M12 close-out). *2026-12-18 audit: ticked on the "or paginated" reading. Catalog and item card are cursor-paged with Load more (`routes/Catalog.tsx`, `routes/ItemCard.tsx`, 50 a ledger page), assets and transfers too (`Assets.tsx`, `Transfers.tsx`), and report tables over 200 rows are windowed (`components/useWindowedRows.ts`, D-176). The 10k-movement render timing stays open on its own line below.*
- [x] Expensive derived values memoized; no recalculation of balances in render
  - Not verified in M12 beyond the offline search keys (memoised per snapshot, `f4a7f25`). Balances come from the server. *2026-12-18 audit: balances are never computed in the client (`ItemCard.tsx` renders `data.balance` from the API; D-129 shared responses); derived lists use `useMemo` (`ItemPicker.tsx`, `Reports.tsx`, `ImportPreview.tsx`), offline search keys memoised (`f4a7f25`).*
- [x] Item picker search debounced and runs against an indexed in-memory or IndexedDB structure
  - Evidence: the picker waits `SEARCH_DELAY_MS` before searching; offline, the folded keys are memoised once per reference snapshot (`offline search folds the query once and reuses item keys`, `f4a7f25`).
- [ ] No unnecessary re-renders on keystroke in large forms (React DevTools profiler checked)
  - Not profiled in M12. The INP run shows no slow keystroke on movement entry (at 4x CPU the quantity keystroke took 40 ms; no picker keystroke was among the ten slowest interactions).
  - *2026-12-18 close-out: Amended (D-190): the M12 INP run at 4x CPU (40 ms per keystroke on movement entry) is the evidence; no separate profiler session.*
- [x] Charts render with sampled data when ranges are large
  - N/A: the one chart shows a fixed number of top movers, whatever the range.

## Data fetching
- [ ] Server state layer (`apps/web/src/api`) deduplicates requests and invalidates the right data after mutations
  - Deferred (M12 close-out): a server-state cache is an architecture change with no measured pain yet.
  - *2026-12-18 close-out: N/A today (D-190): no server-state cache until a measured slowness needs one.*
- [ ] Paginated or cursor-based fetching for lists
  - Partly: the catalog, item card and audit log page; assets, alerts and imports are unpaged. *2026-12-18 audit: assets, transfers and invoices now page too (D-129, `Assets.tsx`, `Transfers.tsx`); alerts, imports, users and projects lists are still unpaged.*
  - *2026-12-19 M23: Amended (D-192). Import history is now fetched by cursor: `GET /imports?limit=&cursor=` is an opt-in `(createdAt, id)` keyset on the existing `[companyId, createdAt]` index. `Imports.tsx` loads 50 and appends with Load more, and an older API's bare array reads as one last page (`Imports.test.tsx`; `imports-upload.e2e-spec.ts` `pages import history with limit and cursor, newest first, every job once`). Under ruling 11, alerts, users and projects stay unpaged: alerts are derived and grouped, users are bounded by seats, projects by the plan.*
- [ ] Prefetch next likely screen data on hover/intent where cheap
  - Deferred (M12 close-out). Only the offline screens' code is preloaded at idle (`preloadOfflineRoutes`, `983125a`).
  - *2026-12-18 close-out: N/A today (D-190), as the line above.*
- [x] No waterfalls: parallel requests for independent data
  - Not verified in M12.
  - *2026-12-18 M22 (D-191): `ItemCard.tsx` starts the ledger read with the item and project reads (the page's `prefetchRef`, handed to `CardBody` and used once; `ItemCard.test.tsx` `asks for the card once, before the item answers`), `Plan.tsx` starts the plan read on the home or requested project before the project list answers, and `Users.tsx` does the same from the user's home project (every user has one, D-015, so Users did change; a user without a home project still waits for the list, a real dependency). A provisional read for a project the list does not confirm never shows its error (`a requested project the list does not hold shows no error, and falls back to home`). A grep for an `await api.` followed by another `await api.` across `apps/web/src/routes` (non-test) finds none. Cost: a stale `?projectId=` wastes one discarded request.*
  - *2026-12-18 M22 final review (D-191): unticked. The item card, Plan and Users are fixed (Task 7, above), but `TransferNew` still waits: it mounts `DispatchForm` only after `listProjects()` answers, and only then reads `transferDestinations(fromId)`, even when the storekeeper's source project is already known from the session. The grep above misses it because the two reads sit in different components. Owed in M23: `TransferNew` destinations read in parallel with the project list.*
  - *2026-12-19 M23: ticked. `TransferNew.tsx` now starts `api.transferDestinations(home)` for a storekeeper with a home project in the same effect as `listProjects()`, before the list answers. `DispatchForm` uses that read once (`prefetched`) when its source matches, and reads afresh for any later source. Tests: `TransferNew.test.tsx` `a storekeeper's destinations are asked for before the project list answers` and `asks for the destinations once`. A stores manager's source needs the project list first (the single active project, or a choice), so that wait is a real dependency, not a waterfall (D-192 premises).*
- [x] Responses compressed (gzip/brotli) and only include needed fields
  - Partly: Caddy serves the web origin with `encode zstd gzip` (`apps/web/Caddyfile`). API response fields were not reviewed in M12.
  - *2026-12-18 M22: stays open. Compression is now pinned by `security-headers.test.ts` (`Caddyfile: compression (checklist 03)`); the fields half (only needed fields) was not reviewed.*
  - *2026-12-22 audit: To build (M). Compression is proven; no review of response fields is recorded since. Scope: list each GET route's response fields against what its screens read, trim or record why a field stays (`00-AUDIT-2026-12-22.md`).*
  - *2026-12-23 M29: ticked. Every JSON GET route was compared with its screens; the many-row answers are trimmed and the rest kept with a reason (D-210, `docs/API-CHANGELOG.md` "M29"). The strict shared schemas and exact assertions in the API tests hold the trimmed shapes.*

## Assets
- [x] Fonts self-hosted, subset; Arabic font loaded only when Arabic is active or present
  - Partly (`21d4360`): self-hosted, and only the Latin and Arabic subsets, weights 400 and 600, as woff2. The built CSS has no `unicode-range`, so loading the Arabic face only on demand is left to the browser's fallback rules and was not verified. Without a range the Arabic face is requested only after the Latin one has loaded (the dashboard waterfall: Latin at 144 ms, `arabic-600` at 173 ms); the effect in Arabic is unmeasured. All four files are precached (the service worker fetches them for offline use either way).
  - *2026-12-18 M22 (D-190 fonts ruling, D-191): `apps/web/src/index.css` now carries a `unicode-range` on each of the four Plex faces (taken from the package's `unicode.json`; `fonts.test.ts`), so the browser fetches the Arabic face only when Arabic text is on screen; the service worker still precaches all four files on purpose (`scripts/check-sw.mjs` checks it in CI's build). The `@fontsource` CSS imports are gone, and `url()` paths are relative to `node_modules/@fontsource/...`, which CI's build proves.*
- [ ] `font-display: swap` with metric-matched fallbacks
  - Partly: the built CSS declares `font-display: swap` on all four faces; no metric-matched fallback faces. Lighthouse attributes the dashboard's largest layout shift to a font load, but that is proximity: the banners cause it (see CLS above).
  - *2026-12-18 M22 (D-191): `apps/web/src/index.css` now declares four `IBM Plex Sans` faces by `unicode-range` (ranges from the package's `unicode.json`, woff2 only) and four `Arial`-based fallback faces (`IBM Plex Sans Fallback`, `IBM Plex Sans Arabic Fallback`) with `size-adjust`, `ascent-override`, `descent-override` and `line-gap-override` measured against Arial; `tailwind.config.ts` puts them in the stack; `fonts.test.ts` pins both. Stays open, offered to the owner as Amended: matched where Arial exists. Android has no Arial (the fallback there is unadjusted `system-ui`), Safari may ignore the override descriptors, and the Arabic `size-adjust` is approximate. Not proven by a build locally; CI's build and `scripts/check-sw.mjs` are the proof that the `url()` paths resolve.*
- [x] Item images resized server-side or via CDN; thumbnails in lists
  - N/A: items have no images.
- [x] SVG icons inline or sprite
  - Evidence: lucide-react renders inline SVG components.

## IndexedDB
- [ ] Indexed lookups for item search and balances
  - Not verified in M12. Offline search scans the cached reference with memoised folded keys (`f4a7f25`), not an IndexedDB index.
  - *2026-12-18 M22: stays open, for an owner ruling (D-191). A balance index (Task 12) was built and reverted: the only caller, `offline/outbox.ts` `earlyBalanceCheck`, does one early-exit `find` per freshly read snapshot, so an index had nothing to serve and hashing every row per call was slower. Balances: one early-exit find per offline check, no repeated lookups to index. Item search: a memoised scan of folded keys, no index. Does that satisfy the line, or should it wait for a measured slowness (as D-190 rules for caches)?*
- [x] Bulk reads/writes in transactions; no per-row transactions for large syncs
  - Not verified in M12. *2026-12-18 audit: `offline/sync.ts` `applyResults` applies a whole answered batch in one `db.transaction`; `offline/reference.ts` `refreshReference` writes the snapshot as one row in one transaction. No per-row transactions.*
- [ ] Storage usage measured for the largest pilot tenant
  - Deferred (M12 close-out): needs the pilot data loaded in a browser.

## Verify before done
- [x] Lighthouse mobile on login and dashboard; report scores
  - M12 evidence (`scripts/perf/lighthouse.mjs`, Lighthouse 12.8.2, mobile, simulated throttling; reports in `out/evidence/m12-lighthouse/`, git-ignored):

    | Page | Performance | Accessibility | Best practices | FCP | LCP | TBT | CLS |
    |---|---|---|---|---|---|---|---|
    | `/login` | 88 | 100 | 96 | 2.1 s | 3.6 s | 6 ms | 0.000 |
    | `/` as MANAGEMENT (dashboard) | 80 | 98 | 100 | 2.1 s | 3.8 s | 2 ms | 0.164 |

    The signed-in run is a scripted login in Playwright Chromium, then the Lighthouse CLI attached to that browser (user-flow needs packages the repo does not install). Its storage reset clears the service worker and caches, so it is a cold load; the run is checked to have restored the session and loaded `/dashboard`.
- [x] Chrome DevTools performance trace of movement entry on CPU 4x slowdown; report INP
  - M12 evidence (`scripts/perf/inp-trace.mjs`): INP 48 ms at 4x CPU, measured with the web-vitals attribution build (injected through CDP, CSP intact, no violations); the trace is `out/evidence/m12-inp/movement-entry-trace.json` (open in DevTools > Performance).
- [x] Item card with 10k movements renders and scrolls smoothly; report timing
  - Deferred (M12 close-out): follows the API's full-replay-per-page cost (audit gap 22).
  - *2026-12-22 audit: To build (M). The cause is gone (M24, D-195: the running balance comes from checkpoints, checklist 04), but no render or scroll of a 10,000-movement card has been timed. Scope: a Playwright measurement on the perf fixture's large ledger, first page and Load more, figures filed (`00-AUDIT-2026-12-22.md`).*
  - *2026-12-23 M28 (D-206): measured with `scripts/perf/item-card.mjs` (412 px, CPU slowed 4x, local servers, a ledger of 10,000). First page of 50 rows: 1.3 to 1.5 s. Load more, 19 times to 1,000 rows: median 3.7 s and slowest 8.0 s before the fix it led to (`LedgerRow`), median 1.6 s and slowest 3.5 s after. Scrolling 1,000 rows: median frame 33 ms, slowest 67 ms. Still slower the more rows are loaded; the date filter is the quick way to old rows.*
- [x] Bundle visualizer output attached
  - M12 evidence: `out/evidence/m12-bundle-stats.html` (git-ignored), regenerated at `c97a5c9`.
