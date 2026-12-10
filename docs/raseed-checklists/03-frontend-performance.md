# 03 Frontend Performance

Target devices are mid-range and low-end Android phones on mobile data.

## Targets
- [ ] First load of app shell under 3s on a mid-range Android over 4G; repeat loads under 1s from service worker cache
- [ ] INP under 200ms on movement entry and item picker
- [ ] CLS under 0.1
- [ ] Initial JS under 200KB gzipped; each lazy route chunk under 100KB where possible
- [ ] Performance budget enforced in CI (bundle size check)

## Bundle
- [ ] Route-level code splitting with `React.lazy` and Vite dynamic imports
- [ ] Heavy features lazy-loaded: charts, reports, import centre, admin, date libraries
- [ ] No full lodash, moment, or large icon packs; icons imported individually
- [ ] Locale data (i18n catalogs) loaded per language, not both
- [ ] Bundle analyzed (`rollup-plugin-visualizer`); top 10 modules reviewed
- [ ] Dependencies checked for duplicates in the lockfile

## Rendering
- [ ] Long lists (item catalog with 600+ items, item card with 10k movements) virtualized or paginated
- [ ] Expensive derived values memoized; no recalculation of balances in render
- [ ] Item picker search debounced and runs against an indexed in-memory or IndexedDB structure
- [ ] No unnecessary re-renders on keystroke in large forms (React DevTools profiler checked)
- [ ] Charts render with sampled data when ranges are large

## Data fetching
- [ ] Server state layer (`apps/web/src/api`) deduplicates requests and invalidates the right data after mutations
- [ ] Paginated or cursor-based fetching for lists
- [ ] Prefetch next likely screen data on hover/intent where cheap
- [ ] No waterfalls: parallel requests for independent data
- [ ] Responses compressed (gzip/brotli) and only include needed fields

## Assets
- [ ] Fonts self-hosted, subset; Arabic font loaded only when Arabic is active or present
- [ ] `font-display: swap` with metric-matched fallbacks
- [ ] Item images resized server-side or via CDN; thumbnails in lists
- [ ] SVG icons inline or sprite

## IndexedDB
- [ ] Indexed lookups for item search and balances
- [ ] Bulk reads/writes in transactions; no per-row transactions for large syncs
- [ ] Storage usage measured for the largest pilot tenant

## Verify before done
- [ ] Lighthouse mobile on login and dashboard; report scores
- [ ] Chrome DevTools performance trace of movement entry on CPU 4x slowdown; report INP
- [ ] Item card with 10k movements renders and scrolls smoothly; report timing
- [ ] Bundle visualizer output attached
