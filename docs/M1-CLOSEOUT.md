# M1 close-out — catalog, movements, valuation

Written at the end of the M1 session so the next one can start from this file rather than from
the ledger. Branch `m1-catalog-movements-2`, 62 commits off `master` at `d459ada`, head
`0d87864`, tree clean.

The binding spec is still `HANDOVER.md`. Where this file disagrees with it, HANDOVER wins.

## State of the suites, all run on `0d87864`

| suite | count | command |
|---|---|---|
| shared | 59 across 7 files | `pnpm --filter @raseed/shared test` |
| api unit | 159 across 17 suites | `pnpm --filter @raseed/api test` |
| web | 363 across 27 files | `pnpm --filter @raseed/web test` |
| api e2e | 411 across 23 suites | `pnpm --filter @raseed/api test:e2e` |
| RTL gate | 15, plus 15 of its own | `pnpm lint:rtl`, `pnpm lint:rtl:test` |
| database guard | 5 | `pnpm test:e2e:guard` |
| browser | 4 | `pnpm test:e2e:browser` |

`pnpm lint`, `pnpm lint:root`, `pnpm typecheck` and `pnpm build` are clean. ~1,016 tests, from
~330 at the end of M0.

**Never run `pnpm dev` or any API watcher.** It locks the Prisma engine DLL
(`query_engine-windows.dll.node`) and every later `prisma generate` fails with `EPERM`.
`pnpm test:e2e:browser` starting its own servers is fine: it builds and previews.

## What M1 delivered

Nine movement types valued by a full-ledger weighted-average replay; an append-only ledger with
`REVOKE UPDATE, DELETE` and a column grant for the five columns a revaluation touches; the item
card with running balances, paging and date windows; the catalog with categories and
code-immutability-after-first-movement; four roles enforced in the API and reflected in the UI;
plan and seat limits proven under genuinely interleaved concurrency; six mobile-first web screens
in Arabic and English with Western digits in both; login rate limiting; signup and login auditing.

§17's checklist carries **7 ticks**, two of them with their residue stated in HANDOVER itself
rather than implied — the entry screen's block/floor/element pickers wait for M3's plan lines, and
buying extra seats waits for M6's billing. Three lines were deliberately left unticked with the
missing piece named: calculations-protected, bilingual/full-RTL (it reaches Arabic PDFs and Excel
exports), and the master view.

## Decisions added this milestone

`docs/DECISIONS.md` now runs D-001 to D-017. New or amended here:

- **D-012** full-ledger replay rather than partial, with the measurement: a 10,000-movement item
  card renders in 475–600 ms against a 2,000 ms target.
- **D-013** the inbound cost falls back to the running average, and every stored money figure
  derives from the rounded unit cost printed beside it, so an item card multiplies out by hand.
  An untraceable inbound onto an *empty* balance enters at zero, deliberately, with a test pinning
  it.
- **D-014** every tenant-scoped foreign key is composite on `(companyId, id)`, because foreign keys
  bypass RLS. Consequence to meet as a rule rather than a runtime error: an optional composite
  reference cannot `ON DELETE SET NULL`, so `User.homeProjectId` no longer nulls when its project
  is deleted.
- **D-016** a movement is refused for the negative positions it *adds*, not for the ledger's
  history, so imported defective data is reported rather than blocking operation (§14).
- **D-017** the UTC/local day split: the card displays the reader's local day, the date *window*
  still filters by whole UTC days. Closing the window half needs a company timezone, which M3's
  reports already defer. **This entry is the whole list of what has to change when M3 adds one.**
- **D-003, D-008, D-009** amended: the cross-tenant client's enforcement, rate limiting, and
  auth auditing all moved from "M1 work" to implemented, each with its residue named.

## Owed to you, not to the code

1. **A native Arabic speaker's review of the wording.** Specifically: plural forms, the register of
   "تسجيل حركة", the "إيقاف" / "إعادة تفعيل" asymmetry, "تحت الصفر هنا" (colloquial — "أقل من
   الصفر" is more standard), and whether "الأصناف" and "حركات" are used consistently.
2. **§4 is self-contradictory on catalog writes.** The role table says MANAGEMENT has "(none)"
   under Cannot, while the catalog row says STORES_MANAGER is "the ONLY role". Implemented as the
   specific rule, so MANAGEMENT gets a 403 on the four catalog write routes. A client question.
3. **Q1's ruling is a pricing decision** (D-015): every user consumes a seat, company-wide roles
   included. Reversible, but it decides what a 3-seat plan means.
4. **Three deployment items**, none of them code:
   - The throttle store is per-process. The first horizontal scale-up silently multiplies every
     rate limit by the instance count. The replacement is named in D-008; nothing in the repo can
     enforce it, because the app cannot know its own instance count.
   - `TRUST_PROXY=0` behind a proxy is now a two-headed failure: every request carries the proxy's
     address, so all tenants share one bucket and the login limit becomes a platform-wide lockout
     at ten attempts a minute. Set above the real hop count and a forged `X-Forwarded-For` removes
     the throttle entirely. D-007, D-008 and `.env.example` all say so, and a deploy that forgets
     it still passes every check in the repo.
   - A refused login leaves no trace anywhere, throttled and unaudited, so "was this account
     attacked last Tuesday" is unanswerable. Left open on purpose: a row per failed attempt is a
     write-amplification vector from an unauthenticated endpoint.
5. **12 stray test companies in `raseed_dev`** from automated runs. Cleanup SQL is in
   `.superpowers/sdd/2026-11-08-m1-catalog-movements-valuation/task-1-report.md`. Your data, so
   nothing was deleted.

## Known gaps in the record itself

- **The last five commits have not been through a reviewer.** The scoped re-review ended at
  `f1d6756`. After it: `aec2efc` (the cross-tenant lint ban had not been loaded outside
  `apps/api`, so a plain member read from `e2e/` passed — fixed and verified by probing all five
  shapes in all three scopes), then `bd75a14`, `1f04751`, `7ade4ba`, `0d87864` (module resolution:
  the root project and both CommonJS packages moved off the deprecated node10 mode, and the root's
  e2e files now typecheck as the ESM they actually run as). Each was verified by probe and by the
  full suite, but a reviewer has seen none of them.
- **`e2e/m1-flow.spec.ts`'s date assertion computes its expectation the way the product does**, so
  on a UTC machine it passes with or without D-017's fix. The TZ-pinned unit test in
  `CardTable.test.tsx` is the real guard; the browser one is a smoke check.
- **A "contains no Eastern Arabic digits" assertion is a weak §12 guard.** Node's plain `ar` locale
  returns Latin digits; only `ar-EG` returns Eastern ones. Exact-form assertions are what hold
  §12, and a `toLocaleDateString` regression once sailed straight past the absence check.

## What is deferred, and to where

The full list with reasons is the "Deferred to M2 and beyond" section of
`docs/superpowers/plans/2026-11-08-m1-catalog-movements-valuation.md`. In short: returns,
adjustments, voids, transfers, the 24h lock and edit requests are M2 — including the entry
screen's Return and Transfer types, which §8.4 names and M1 does not ship. Plan lines, assets,
alerts, dashboard tiles, reports, PDF and Excel, `tracksExpiry` and the per-project `minQty`
override are M3. Import is M4, offline sync M5, billing and READ_ONLY enforcement M6.

One API residue for M2's plan: nothing else blocks it, but `setPrice` now refuses a voided receipt,
so M2's void flow has that half already done.

## To resume

```bash
cd "D:/Projects/Inventory System"
git checkout m1-catalog-movements-2   # if it was kept rather than merged
pnpm install
pnpm lint && pnpm typecheck && pnpm test     # expect the table above
```

The session ledger — every ruling, all 18 defects found in my own briefs, and the 16 corrections
subagents made to me — is at
`.superpowers/sdd/2026-11-08-m1-catalog-movements-valuation/progress.md`, with the per-task and
per-fix-round reports beside it. That directory is git-ignored scratch and was deliberately kept
rather than deleted, because it is the only record of *why* several of these decisions went the way
they did.
