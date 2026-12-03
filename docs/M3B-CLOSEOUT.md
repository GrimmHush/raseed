# M3b close-out — dashboard, reports, PDF and Excel exports (and M3 as a whole)

Written at the end of the M3b session so the next one can start from this file rather than from
the ledger. Branch `m3b-dashboard-reports`, off `master` at `956cca9` (the m3a-hardening merge);
23 commits including the browser e2e, a dashboard empty-state fix the full gate found, the final
fix wave after the whole-branch review (`c111b55`..`8d5443e`, below), and this close-out. M3 was split in two: M3a
(`docs/M3A-CLOSEOUT.md`, then the m3a-hardening pass recorded there) is the data and its screens:
company timezone, project lists, plans, assets and alerts. M3b, this file, is the dashboard, the
reports and their PDF and Excel exports. With it, HANDOVER §16's M3 row is done: "Reports render
correctly in Arabic and English".

The binding spec is still `HANDOVER.md`. Where this file disagrees with it, HANDOVER wins.

## State of the suites

Run on `8d5443e`, the last commit of the final fix wave (the close-out commit after it is docs
only), step by step rather than in one chain to keep memory bounded, each step green before the next: `pnpm lint`,
`pnpm typecheck`, `pnpm build`, `pnpm --filter @raseed/shared test`, `pnpm --filter @raseed/api test`,
`pnpm --filter @raseed/web test -- --maxWorkers=2 --minWorkers=1`, `pnpm --filter @raseed/api test:e2e`,
`pnpm test:e2e:guard`, `pnpm test:e2e:browser`. The chain form,
`pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm --filter @raseed/api test:e2e && pnpm test:e2e:guard && pnpm test:e2e:browser`,
runs the same suites.

| suite | count | command |
|---|---|---|
| lint, typecheck, build | clean (`logical-css: ok`) | `pnpm lint`, `pnpm typecheck`, `pnpm build` |
| shared | 108 across 11 files | `pnpm --filter @raseed/shared test` |
| api unit | 260 across 25 suites | `pnpm --filter @raseed/api test` |
| web | 567 across 41 files | `pnpm --filter @raseed/web test -- --maxWorkers=2 --minWorkers=1` |
| api e2e | 702 across 36 suites | `pnpm --filter @raseed/api test:e2e` |
| database guard | 5 | `pnpm test:e2e:guard` |
| browser | 8 (the 7 from M0–M3a, plus 1 in `e2e/m3b-flow.spec.ts`) | `pnpm test:e2e:browser` |

1,650 tests, from 1,535 at the end of m3a-hardening (1,640 before the final fix wave, which added
6 api unit, 3 web and 1 api e2e test). Every suite was run on `8d5443e`. The API e2e and the browser
suite print real PDFs: both need the API's Chromium
(`pnpm --filter @raseed/api exec playwright-core install chromium` locally; the api package has
playwright-core only, so its CLI is `playwright-core`, not `playwright`; CI runs the same command
with `--with-deps` in both the API e2e job and the browser job).

**Never run `pnpm dev` or any API watcher.** It locks the Prisma engine DLL
(`query_engine-windows.dll.node`) and every later `prisma generate` fails with `EPERM`.
`pnpm test:e2e:browser` starting its own servers is fine: it builds and previews.

## What M3b delivered

- **One report engine (D-030).** Every report is one service method returning a `ReportResult`
  (title, filters, columns with a kind, rows, totals, sections, notes, provisional flag); the
  screen, the PDF and the workbook render that object and never compute, filter or reorder. Values
  cross as strings (Decimals, company days, company-zone date-times). More than 5,000 rows is
  refused `REPORT_TOO_LARGE` (422, with the count), never truncated.
- **Roles and scope (D-031).** One role table per report (`REPORT_ROLES`) and one project rule
  (`ProjectAccessService.resolveReadScope`) shared with the item card and the stock balance. A
  scoped role that asks for every project gets 403, not a silently narrowed "all projects". The
  audit log report is MANAGEMENT's alone and company-wide only (ruling M3b-R7, final fix wave): the
  API ignores a `projectId` for it, its PDF header names no project, and the web shows no project
  picker for it. `REPORT_ROLES` and `COMPANY_WIDE_REPORTS` live in `@raseed/shared`.
- **Eight reports (D-032).** Stock on hand (per project or consolidated, with the effective
  minimum and below-min flag, and in-transit on the consolidated view); stock valuation by
  category with subtotals; fast and slow movers over a period; consumption by project, block,
  element and item with value subtotals per (project, block, element); plan vs actual (cumulative,
  with a printed note saying so); transfers, line by line with a per-transfer short-value subtotal;
  returns with the reason in the reader's language; and the audit log. Every figure comes from the
  code that already computes it (`item_balances`, `PlansService.vsActual`, the transfer
  `discrepancy`/`shortfall` helpers, `AuditService.list`, `EFFECTIVE_MIN_QTY_SQL`); every sort is one
  code-point comparator in the API. A report with a money column is flagged provisional while a
  receipt in scope waits for its price; one without (the audit log, plan vs actual) never is
  (ruling M3b-R7, final fix wave).
- **Excel (D-033).** `GET /reports/:id.xlsx`: one sheet per section, frozen bold header,
  autofilter, typed number formats, real Excel dates and date-times, subtotal rows bold, totals and
  notes below, text never written as a formula, right-to-left sheets for Arabic. exceljs 4.4.0. In a
  sectioned report the totals, the provisional note and the notes sit on the LAST section's sheet,
  as in the PDF and on screen (final fix wave; they were on the first).
- **PDF (D-033).** `GET /reports/:id.pdf` and `GET /items/:itemId/card.pdf`: server-side HTML
  printed by Chromium (playwright-core 1.61.0), one shared browser per process, at most two renders
  at once, 20 s timeout, every non-`data:` request blocked, rendered after the request transaction
  commits (ruling M3b-R5). `dir="rtl"` and IBM Plex Sans Arabic for Arabic (ruling M3b-R4), Western
  digits with separators in both languages, A4 and landscape past six columns, repeating headers,
  page "n / N". A failed render is 503 `EXPORT_FAILED`. A hung Chromium never stalls exports (final
  fix wave): the context close is cut off after 5 s; after a render or close timeout the browser is
  discarded (bounded close, SIGKILL when a process handle is exposed) and the next render launches a
  new one; a request that cannot get a render slot within 20 s answers 503 `EXPORT_FAILED` and leaves
  the queue. Filenames are ASCII:
  `<report>-<company-day>.pdf|.xlsx` and `item-card-<code>-<company-day>.pdf`.
- **Dashboard (D-034).** `GET /dashboard` for MANAGEMENT and the stores manager: total stock value
  and value by project (summed from the stock on hand report's own source), open alerts (the
  `/alerts` total), value in transit, and the most and least requested items over the last 30
  company days. The web dashboard shows four tiles, the value by project and two bar charts drawn
  from the inline start in either direction. While the company has no project yet the tiles show
  the server's zeros and the empty state replaces the lists (`89307ab`: the live dashboard had
  dropped M0's "empty dashboard" for company-wide roles, and the full gate's
  `e2e/auth-session.spec.ts` caught it).
- **Web.** `/reports`: picker of the reports the role may run, project and period filters, the
  table with sections, subtotals and totals, and PDF and Excel buttons; the item card gains a PDF
  button. Downloads keep the server's filename; `REPORT_TOO_LARGE` names its count and
  `EXPORT_FAILED` has its own text. Stale responses are dropped on every async load. Item names and
  the totals label follow the report's own language (`result.locale`), like the server's column
  labels (final fix wave).
- **Browser e2e** (`e2e/m3b-flow.spec.ts`), in Arabic against the built bundle: MANAGEMENT signs in
  to the dashboard, whose stock value tile reads 1,800.00 (100 bags received at 20, 10 issued) and
  whose most-requested chart has one bar named for the Arabic item with "10 bag"; opens the stock on
  hand report (consolidated), which has the item's row with its Arabic name and 90 on hand and a
  total of 1,800.00; downloads the PDF and the workbook through the browser's download event, each
  non-empty, starting `%PDF-` and `PK`, and named `stock-on-hand-<day>.pdf` / `.xlsx` with the same
  day; then opens the item card and downloads `item-card-CEM-50-<day>.pdf`. The data is seeded
  through the API; no admin database connection.

§17's checklist now carries **17 ticks**: M3b added "Dashboard charts: stock value, most and least
requested items", "Item filter with in/out/dates and PDF print", "Reports: qty available, fast/slow
movers, stock value, plan vs actual", "Master view for management only" and "Arabic and English,
user-switchable, full RTL", each with its residue stated in HANDOVER itself (READ_ONLY export
blocking is M6; Chromium in the deploy image is M7; the "Projects" tile and the movers' ranking
across units are stated as built).

## What M3 as a whole delivered

M3's row in HANDOVER §16 names plan lines and plan vs actual, assets, the alerts engine, the
dashboard, the reports, and PDF (Chromium, Arabic RTL) and Excel exports. All are in:

- **M3a**: one company clock for every server and web day (D-024); project block, floor and element
  lists that constrain issues once they exist (D-025); plan lines with the plan screen and the
  optional stores-manager approval for issues beyond plan (D-026, refined by H-R1); expiry tracking
  and per-project minimums; assets with assignment, return conditions and history (D-028); nine
  alert types derived on read with the red strip on every screen (D-027).
- **m3a-hardening**: the owner-delegated settlement of every open client question and the M7
  deployment requirements (D-029), asset deactivation, case-insensitive unique plan lines, strict
  calendar days, DST-gap day starts, the zero minimum, and the card's tag columns.
- **M3b**: the report engine and eight reports, the dashboard, and every report and the item card
  exported to PDF and Excel in the reader's language (D-030 to D-034).

§17 went from 10 ticks at the end of M2 to 17 at the end of M3. Still open: works online and
offline (M5), calculations protected (closes with M5's sync path, which must not compute on the
device), add/hide fields (M4, `FieldDefinition`), Excel import and in-app guide (M4), no copyable
file (the SaaS deploy, M7), and the trial, grace and read-only rules (M6).

## Decisions added this milestone

`docs/DECISIONS.md` now runs D-001 to D-034. All five M3b entries are present:

- **D-030** the report engine: one `ReportResult` per report rendered unchanged by the screen, the
  PDF and the workbook; values as strings; the 5,000-row cap refused with `REPORT_TOO_LARGE` (the
  count includes subtotal rows); period filters echoed only by period reports (ruling M3b-R3).
- **D-031** roles and scope per report: the role table (`REPORT_ROLES` in `@raseed/shared`,
  re-exported by the API), one `resolveReadScope` rule, and 403 (not a narrowed result) for a scoped
  role asking for every project.
- **D-032** the eight report definitions: columns, sources, sort, subtotals, the provisional flag
  (money reports only), the transfers report at line level (ruling M3b-R2; an in-transit transfer's
  subtotal shows 0.00 short value until received), and the audit log company-wide (ruling M3b-R7).
- **D-033** PDF and Excel: the workbook's layout and cell types (end-of-report material on the last
  section sheet; the `Number()` precision note), the PDF template, font, browser pool,
  render-after-commit and 503 `EXPORT_FAILED` (rulings M3b-R4, M3b-R5), filenames.
- **D-034** the dashboard: its figures, each from the code that already owns it, and the 30-day
  mover window.

## Owed to you, not to the code

1. **A native Arabic speaker's review of every new M3b string** (welcome, not blocking: D-029
   accepted the Arabic copy as is). 33 new keys in `apps/web/src/locales/ar/`:
   - `reports.json`, all of it (23 keys, a new file): `title`, `picker`, `names.*` (the eight report
     names), `project`, `allProjects`, `from`, `to`, `invalidFilters`, `noHomeProject`, `pdf`,
     `excel`, `downloading`, `total`, `empty`, `provisional`, `tooLarge`;
   - `common.json`, 7 keys: `nav.reports` and `dashboard.{provisional,topMovers,bottomMovers,moversCaption,noMovers,valueByProject}`;
   - `errors.json`, the 2 new codes `REPORT_TOO_LARGE` and `EXPORT_FAILED`;
   - `movements.json`, `card.pdf`.

   And the Arabic half of the API-side catalogue `apps/api/src/reports/report-labels.ts`: report
   titles, every column label, the row words (below-min flag, "Over plan", transfer statuses,
   return reasons, movement types, the card's notes), the audit action labels (kept equal to the web's
   `settings.json` `audit.actions` by a parity test), the PDF header words and the plan-vs-actual
   note. Worth a specific look: "المخزون الحالي" names both the stock on hand report and nothing
   else on screen, while the dashboard's tile says "إجمالي قيمة المخزون"; "الأصناف الأكثر طلباً"
   (dashboard) and the MOVERS report's FAST/SLOW section labels describe the same ranking idea in
   different words; "مؤقت" alone is the dashboard badge and the longer sentence is the reports badge.
2. **Three report definitions worth confirming with the client** (each stays as built under the
   same owner delegation as D-029 unless the client reverses it; each is reversible):
   - **D-031, the role table.** The accountant runs valuation, movers and consumption for his own
     project; the storekeeper does not; only MANAGEMENT reads the audit log report; the
     consolidated view is MANAGEMENT's and the stores manager's (§4 "for operations").
   - **D-032, fast and slow movers.** FAST is the top half (rounded up) of the items issued in the
     period, ranked by number of issues, then quantity; SLOW is the rest of that list plus every
     item with stock and no issue. There is no fixed threshold.
   - **D-032, the transfers report at line level** (ruling M3b-R2): one row per transfer line with
     a per-transfer short-value subtotal, longer than one row per transfer, because quantities in
     different units cannot be added.
3. **The controller's rulings, for you to check.** They were made during execution and are recorded
   here in full, each with what it costs if it is wrong:
   - **Ruling M3b-R1:** Task 0's dependency installs move into the tasks that need them — exceljs in Task 4, playwright-core (pinned to 1.61.0) + chromium in Task 5 — so each dependency lands with the code and tests that justify it; Task 0 is just the branch (already created) — cost if wrong: none.
   - **Ruling M3b-R2:** the Transfers report emits line-level rows (transfer, item, unit, sent, received, short qty, short value) with a per-transfer value-only subtotal row (rowKind SUBTOTAL), like Consumption — quantities never sum across units (D-032's own rule) — cost if wrong: a longer report.
   - **Ruling M3b-R3:** non-period reports drop from/to from ReportResult.filters, and PLAN_VS_ACTUAL carries a `notes` entry (localised "Plan vs actual is cumulative, not period-based") for renderers to print; a new column kind 'datetime' (company-zone 'YYYY-MM-DD HH:mm') is used for audit `at` and rendered as a real Excel date-time — D-032's period-independent note and D-033's "real dates" — cost if wrong: one more column kind.
   - **Ruling M3b-R4:** accept IBM Plex Sans Arabic instead of Noto Naskh Arabic (HANDOVER §2 names both; Naskh's separate dot glyphs break text extraction) and a test-local PDF text reader instead of pdf-parse (pdf.js/MuPDF/PDFium ignore Chromium's /ActualText for RTL runs; the reader is test-only) — cost if wrong: a font swap later is a one-file change; the reader is test code only.
   - **Ruling M3b-R5:** accept EXPORT_FAILED = 503 and rendering after the request transaction commits (DeferredFile + interceptor) — a 20s render cannot hold a pooled connection inside the 15s tenant transaction — cost if wrong: none; Task 7 handles 503 as a coded error.
   - **Ruling M3b-R6:** accept Task 8's out-of-brief Dashboard fix (empty state also for company-wide roles while valueByProject is empty) — it restores HANDOVER §16 M0's "Signup -> login -> empty dashboard"; the per-task web reviews never ran the browser suite — cost if wrong: none (tiles still show server zeros).
   - **Ruling M3b-R7:** AUDIT_LOG is company-wide only — the API ignores projectId for it (filters.projectName null) and the web hides the project picker for it; `provisional` is false for reports with no money columns (AUDIT_LOG) — an audit document must not carry a project label over company rows (D-031) — cost if wrong: a later per-project audit filter is additive.
   - **Ruling M3b-R8:** accept R7's provisional rule as applied — PLAN_VS_ACTUAL (quantities only) is never provisional, since provisional means values pending prices; accept that SIGKILL is unreachable with playwright-core 1.61 (no Browser.process()) — the bounded close plus dropping the reference already relaunches; recorded as a known gap — cost if wrong: one line each.
4. **Deployment items, still M7 launch requirements** (none of them code here):
   - The three carried from M1 and M2 and made requirements by D-029: a shared rate-limit store
     before a second API instance; `TRUST_PROXY` set to the platform's real hop count (Railway: 1);
     a per-account failed-login counter.
   - **New in M3b: Chromium must ship in the deploy image.** The API prints PDFs with
     playwright-core's Chromium; an image without it (and its system libraries) answers every PDF
     with 503 `EXPORT_FAILED` while the Excel exports keep working. The image needs
     `pnpm --filter @raseed/api exec playwright-core install --with-deps chromium` (the API's
     playwright-core 1.61.0) or a
     base image that carries the same revision.

## Known gaps in the record itself

- **Closed by the final fix wave** (after the whole-branch review): the hung-Chromium close and the
  unbounded queue wait (`c111b55`), the audit log's project label (`314cc84`, `3c90586`, ruling
  M3b-R7), the Excel totals on the first section sheet (`15684ed`), and the Excel precision note,
  now in D-033.
- **Asset reports and exports are deferred to M4 or later.** *Closed in M4a: both reports ship with PDF and Excel (D-038).* HANDOVER said assets would join the
  reports and exports with M3b; M3b's eight reports and the item card cover stock only. HANDOVER
  now says so.
- **The SIGKILL of a wedged Chromium only runs when the browser exposes a process handle.**
  playwright-core 1.61's `Browser` (from `chromium.launch()`) types none, so in production the
  discard relies on the bounded `browser.close()` and on dropping the reference; a Chromium whose
  close also hangs is left to exit with the process. The next render gets a new browser either way.
- **A client that disconnects keeps its render slot** until the render finishes or times out
  (review item M9, deferred).
- **Excel cells lose precision above about 1e13**: a Decimal string becomes a JS number at the
  cell, so a quantity or value beyond that is rounded in the workbook (never on screen or in the
  PDF). Far outside pilot volumes; noted in D-033.
- **Consolidated plan vs actual runs 2N queries** (`vsActual` per project); fine at pilot scale.
- **The dashboard movers rank by quantity across units** (10 bags beat 5 tonnes), as the plan
  defined; each bar shows its unit. D-034 states the ranking; a value-based ranking would be a
  definition change.
- **The "Projects" tile counts active projects plus archived ones still holding stock** (it is
  `valueByProject.length`), not every project; the label says "المشاريع"/"Projects".
- **The audit log report's time drops the seconds** (`YYYY-MM-DD HH:mm`); the order is the audit
  log's own keyset order and is unaffected.
- Smaller items the per-task reviews left: the company row is read three times per card PDF;
  `ReportLimits` lives in `PdfModule`; the PDF e2e asserts peak concurrency ≥ 1 (the unit test
  proves the cap of 2); sheet names do not collapse spaces or strip apostrophes; the
  formula-injection test checks the cell type weakly; `filenameFrom`'s RFC 5987 branch is untested;
  the timezone is read once more per export; the bar colour is hard-coded (the app is light-only).
- **`e2e/m3b-flow.spec.ts` checks the files, not their contents**: each download is asserted by
  name, size and magic bytes. That the PDF holds the right Arabic text and the workbook the same
  values as the screen is proved in the API e2e (`test/helpers/pdf-text.ts` and the workbook
  parse-back, D-033). The opening stock and the issue are posted through the API; only MANAGEMENT's
  part runs through the screens.
- Still open from earlier milestones (unchanged by M3b): `instantFor` beyond UTC±11 (D-024);
  `isValidTimeZone` accepts non-canonical names; `returnedAt >= issuedAt` is not checked; a
  transfer is overdue from the start of its overdue day; other open sessions keep the old timezone
  until refresh; the N reads in returnable-issues and the edit-request queue; and the two M2 gaps in
  `docs/M2-CLOSEOUT.md` (the back-date-limit correction gap and the RETURN_FROM_SITE migration
  comment).

## What is deferred, and to where

From the "Deferred to M4 and beyond" section of
`docs/superpowers/plans/2026-11-20-m3b-dashboard-reports-exports.md`:

- **M4**: `FieldDefinition` custom fields and hiding built-in optional fields per company (§9), with
  the import centre, its templates, validation preview, transactional commit and in-app bilingual
  guide (§16). **Asset reports and exports** go to M4 or later (no milestone row names them yet).
- **M5**: the offline PWA: caching, the outbox, the sync endpoint and the sync issues screen.
- **M6**: subscriptions, the trial, grace and read-only states, and **READ_ONLY blocking of every
  export** (§6). Every M3b export is a plain authenticated GET, so M6's guard covers them all; none
  may be exempted. The subscription grace and read-only banners (§7.8) also land there.
- **M7**: the pilot migration and data quality report, hardening, the performance pass,
  backup/restore, and the Railway deployment, which must ship **Chromium in the API's Docker image**
  and meet D-029's three deployment requirements.
- **No milestone**: scheduled or emailed reports, and alert notifications by email or push, have no
  spec line.

## To resume

```bash
cd "D:/Projects/Inventory System"
git checkout m3b-dashboard-reports   # if it was kept rather than merged
pnpm install
pnpm --filter @raseed/api exec playwright-core install chromium   # the API prints PDFs
pnpm lint && pnpm typecheck && pnpm test     # expect the table above
```

The working notes, with every task brief, report and review round, are git-ignored scratch, so
they are not part of the record: the rulings above are quoted in full here, and D-030 to D-034
carry the decisions.
