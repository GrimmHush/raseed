# M3b: Dashboard, Reports, PDF and Excel Exports Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give management and stores managers a live dashboard. Every report in HANDOVER §8.10 should be viewable on screen and downloadable as a PDF (Chromium, Arabic right-to-left) and as Excel. The item card also gets its PDF export (§8.5).

**Architecture:**
- **One report definition, three renderers.** Each report is one service method returning a typed `ReportResult` (columns, rows, totals, meta). A JSON endpoint serves the screen. An Excel renderer (exceljs) and a PDF renderer (an HTML template printed by a shared, pooled headless Chromium) read the same `ReportResult`, so screen, PDF and Excel cannot disagree.
- **Server-side figures only.** Every figure is computed on the server, in the company timezone (D-024), from existing computations: the valuation engine's item balances, plan actuals, the transfer discrepancy helpers and the audit reader. No second formula is written for anything that already has one.

**Tech Stack:** existing, plus `exceljs` (Excel) and `playwright-core` (Chromium, server-side PDF) in `apps/api`. An Arabic-capable font file (Noto Naskh Arabic, OFL) is bundled in the API and embedded with `@font-face` so PDFs shape Arabic correctly with no network access. Charts are plain SVG (no chart library), following the dataviz skill's rules.

**Spec:** `HANDOVER.md`, the second half of row M3 of §16. It argues from §2 (PDF: "Server-side HTML to PDF with Playwright + Chromium… Do not use pdfkit, jsPDF"; Excel: exceljs), §4 (who sees what), §8.3 (dashboard), §8.5 (item card PDF), §8.6 (stock on hand, master view for management only), §8.10 (reports), §12 ("PDFs and Excel exports follow the user's language (Arabic PDFs right-to-left)"), §13 and §17. Supporting records: `docs/DECISIONS.md` (D-024, D-027, D-029) and `docs/M3A-CLOSEOUT.md`.

**Done when (§16):** every §8.10 report renders correctly on screen, as a PDF and as an Excel file, in both Arabic and English, proven by API e2e on the generated files and by a browser e2e in Arabic.

**Branch:** `m3b-dashboard-reports` from `master` after the hardening merge.

---

## Global Constraints

The M1, M2, M3a and hardening Global Constraints apply word for word. That covers:
- tenancy and RLS;
- grants to `raseed_app` only;
- no client-side formulas, Decimal only;
- stable error codes with en and ar;
- logical CSS;
- zod from `@raseed/shared` on every endpoint;
- tests proven to fail first;
- never `pnpm dev`;
- migrations via `migrate diff` and `deploy`;
- every server and web day in the company zone, using `dayInZone`/`zonedDayBounds`, with no ISO slicing for instants.

In addition:
- **One definition per report.** The screen, PDF and Excel all render the same `ReportResult`. A renderer never computes, filters or reorders business data. It only formats.
- **Reuse existing computations by pointer:**
  - balances and values come from `item_balances`, which the valuation engine writes;
  - plan figures come from `PlansService` actuals;
  - transfer discrepancies come from the transfers `discrepancy` and `shortfall` helpers;
  - audit rows come from `AuditService.list`;
  - effective minimums come from `EFFECTIVE_MIN_QTY_SQL`.
- **Language and direction follow the requesting user's locale** (`user.locale`). Arabic PDFs use `dir="rtl"` with the bundled Arabic font, and Arabic workbooks set the sheet view `rightToLeft: true`. Digits are Western (0-9) with thousands separators in both languages (§12). Item names use `nameAr` in Arabic (falling back to `nameEn`) and the reverse in English.
- **Chromium:**
  - one shared browser per process, launched lazily;
  - at most 2 concurrent PDF renders, with others queued;
  - a 20-second render timeout, refused with `EXPORT_FAILED`;
  - pages never load remote resources (request interception blocks every non-`data:` URL).
- **Exports blocked in READ_ONLY are M6.** Every export endpoint is a plain authenticated GET that M6's guard will cover. No M3b endpoint may be exempted from that later.

---

## Decisions this plan makes

The user asked the builder to proceed without design questions. Each decision below becomes a `docs/DECISIONS.md` entry in the task named.

### D-030: the report engine (Task 2)

`ReportResult = { id, title, filters, generatedAt, locale, columns: {key, label, kind: 'text'|'qty'|'money'|'percent'|'date'|'int'}[], rows: Record<string, string|null>[], totals?: Record<string,string> }`.
- Values cross as strings: Decimals as strings, dates as `YYYY-MM-DD` company days.
- Labels are resolved on the server from an API-side catalogue for en and ar, so PDF and Excel need no web code.
- Each report has a fixed sort, stated in its definition.
- A request returns at most 5,000 rows. A larger result is refused with `REPORT_TOO_LARGE`, with the count in the details, and the user narrows the filters. There is no silent truncation.

### D-031: roles and scope per report (Task 2)

Scoped roles see only their home project's rows.

| Report | STOREKEEPER | ACCOUNTANT | STORES_MANAGER | MANAGEMENT |
|---|---|---|---|---|
| Stock on hand | own project | own project | any project or consolidated | any project or consolidated |
| Stock valuation | – | own project | all | all |
| Fast/slow movers | – | own project | all | all |
| Consumption by project/block/element | – | own project | all | all |
| Plan vs actual | own project | own project | all | all |
| Transfers | own (from or to) | own (from or to) | all | all |
| Returns | own project | own project | all | all |
| Audit log | – | – | – | all (D-023) |
| Item card PDF | as for the item card | as for the item card | as for the item card | as for the item card |

The consolidated stock on hand (all projects) is the master view of §8.6, for MANAGEMENT and STORES_MANAGER only (§4).

### D-032: report definitions (Tasks 2 and 3)

Every report takes the period (`from`/`to`, company days) and an optional `projectId`.
- **Stock on hand:**
  - Per project: item, unit, qty, avg cost, value, effective min, below-min flag.
  - Consolidated: per item the summed qty and value, avg = value/qty, plus in-transit qty.
  - "As of now" (not period-based), from `item_balances`.
  - The valuation is marked provisional when any price is pending.
- **Stock valuation:** the same rows grouped by category, with a value subtotal per category and a grand total. A `provisional` flag shows when price-pending receipts exist in scope.
- **Fast/slow movers:**
  - Per item over the period: the number of live ISSUE movements, issued qty and issued value.
  - Sorted by issue count descending (fast), with a `rank`. Slow = the bottom of the same list, plus items with stock but zero issues in the period (`issues: 0`).
  - One report, two sections in PDF and Excel.
- **Consumption by project/block/element:**
  - Net issued (issues minus returns from site, with D-026 attribution through the source issue) per project, block and element over the period.
  - Value at the issue's `totalValue`; returns subtract their own `totalValue`.
- **Plan vs actual:** `PlansService.vsActual` rows per project, unchanged, plus a period-independent note.
- **Transfers:** transfers dispatched in the period, with status, from, to, line count, sent, received, short qty and short value (from the existing helpers).
- **Returns:** RETURN_FROM_SITE and RETURN_TO_SUPPLIER in the period, with reason, note, qty and value.
- **Audit log:** `AuditService.list` over the period (all pages, capped by D-030's limit), with action labels.

### D-033: the PDF and Excel formats (Tasks 4 and 5)

**PDF:**
- A4, with portrait or landscape chosen per report (landscape when more than 6 columns).
- Header: company name, report title, filters in words, generation time (company zone) and page "n / N".
- Body: a table whose number columns are aligned to the end edge (logical alignment).
- Footer: totals.
- A self-contained HTML template with the embedded fonts. Arabic text is escaped and isolated with `<bdi>`.

**Excel:**
- One sheet per section, a frozen header row and an autofilter.
- Number cells are real numbers with `numFmt` (qty `#,##0.000`, money `#,##0.00`, percent `0.0"%"`), so users can sum them. Converting to a JS number happens only at this display boundary.
- Dates are real Excel dates.
- Arabic sheets are `rightToLeft`.
- Filenames: `<report>-<company-day>.pdf` and `.xlsx`, ASCII only.

### D-034: the dashboard (Task 3)

`GET /dashboard` (MANAGEMENT, STORES_MANAGER) returns:
- total stock value;
- value per project;
- the top 10 and bottom 10 items by issued qty over the last 30 company days (bottom = items with stock and the fewest issues);
- the open alerts count (`AlertsService.list` counts);
- in-transit value (sum over DISPATCHED lines of sentQty × line unitCost, computed on the server).

All figures are provisional-flagged when prices are pending.

---

## Review Focus

1. **Arabic PDF shaping and direction.** An Arabic report's PDF must contain joined Arabic text in right-to-left order, not isolated letters or left-to-right order. The test extracts text from the generated PDF and compares known Arabic item names. It also checks the HTML has `dir="rtl"` and the embedded font. *Task 5.*
2. **Report totals equal the screen.** For the same filters, the PDF and Excel totals equal the JSON totals to the cent. The Excel cell values are numbers equal to the Decimal strings. *Tasks 4–5.*
3. **Scope leakage through exports.** A storekeeper requesting `projectId` of another project, or the consolidated view, gets 403 on JSON, PDF and Excel alike. The audit log PDF is refused for non-management. *Tasks 2, 4, 5.*
4. **Period boundaries in the company zone.** A movement at 22:30Z on the 18th (Nairobi, the 19th) is inside `from=to=2026-11-19`, in every report and every format. *Task 2.*
5. **Chromium failure and concurrency.** A render that throws or hangs returns `EXPORT_FAILED` within the timeout and leaks no pages. Five concurrent PDF requests all complete, with at most 2 rendering at once. *Task 5.*

---

## File Structure

### `apps/api/src/reports/` (create)
| File | Responsibility |
|---|---|
| `report.types.ts` | `ReportResult`, `ReportColumn`, report ids |
| `report-labels.ts` | API-side en and ar labels for columns, titles and filters |
| `reports.service.ts` | One method per report, plus scope resolution (D-031) |
| `reports.controller.ts` | `GET /reports/:id` (json), `/reports/:id.xlsx`, `/reports/:id.pdf` |
| `excel.renderer.ts` | `renderXlsx(result): Buffer` |
| `pdf/browser-pool.ts` | Shared Chromium, a limit of 2, timeout, request blocking, shutdown hook |
| `pdf/report-template.ts` | `renderReportHtml(result, company): string` |
| `pdf/fonts/` | The Noto Naskh Arabic and Noto Sans woff2 files (OFL licence file included) |
| `pdf.renderer.ts` | `renderPdf(result, company): Buffer` |

### Also
- `apps/api/src/dashboard/*` (create).
- Item card export: `GET /items/:id/card.pdf` in `movements/item-card.controller.ts`.
- Shared: `packages/shared/src/schemas/report.ts` (filter schemas, report ids, dashboard shape) and `enums.ts` (`ReportId`).
- Web:
  - `routes/Dashboard.tsx` (filled in);
  - `components/charts/BarChart.tsx` (SVG);
  - `routes/Reports.tsx` (picker, filters, table, download buttons);
  - `routes/ItemCard.tsx` (PDF button);
  - locales `reports.json` and `dashboard` keys.
- CI: install Chromium for the API e2e job (`pnpm exec playwright install --with-deps chromium`).

---

## Task 0: Branch

- [ ] `git checkout -b m3b-dashboard-reports master` once the hardening PR is merged. Then `pnpm install`, then add `exceljs` and `playwright-core` to `apps/api` (pin exact versions; `playwright-core` must match the root `@playwright/test` 1.61.0). Then `pnpm --filter @raseed/api exec playwright install chromium`. Run lint, typecheck and test: all green.

## Task 1: Shared report vocabulary

**Files:** `packages/shared/src/schemas/report.ts` (+ test), `enums.ts`, `errors.ts`, `index.ts`, web `errors.json` en and ar.

**Produces:**
- `ReportId = { STOCK_ON_HAND, STOCK_VALUATION, MOVERS, CONSUMPTION, PLAN_VS_ACTUAL, TRANSFERS, RETURNS, AUDIT_LOG }`.
- `reportQuerySchema = { from?: calendarDay, to?: calendarDay, projectId?: uuid }`, refined `from ≤ to`. `from`/`to` are required for the period-based reports; the refine takes the report id.
- `DashboardResponse` type.
- Error codes: `REPORT_TOO_LARGE` (details `{ count, limit }`) and `EXPORT_FAILED`.

- [ ] Steps: failing schema tests (period required for MOVERS and not for STOCK_ON_HAND; `from > to` refused; impossible day refused), then implement, then the parity test, then commit `feat(shared): report vocabulary`.

## Task 2: Report engine and the stock, valuation, movers and consumption reports

**Files:** `apps/api/src/reports/{report.types,report-labels,reports.service,reports.controller,reports.module}.ts`, `app.module.ts`. Tests: `reports.e2e-spec.ts`, `reports.service.test.ts`. Docs: D-030, D-031, D-032.

**Produces:**
- `ReportsService.run(id: ReportIdValue, query, locale): Promise<ReportResult>`, plus one private method per report.
- `GET /reports/:id` with `reportQuerySchema` returns the JSON `ReportResult`. Roles and scope follow D-031: a forbidden project or the consolidated view gives 403.
- Labels come from the user's locale.

- [ ] **Step 1: Failing e2e tests:**
  - Stock on hand per project and consolidated, matching the item balances by hand.
  - Valuation category subtotals summing to the grand total, with `provisional` true when a receipt is price-pending.
  - Movers rank and the zero-issue slow items.
  - Consumption with a sourced and an unsourced return (D-026 attribution).
  - Review Focus 4, the period boundary in Nairobi.
  - Review Focus 3, scope 403s per role (storekeeper consolidated → 403; accountant other project → 403).
  - `REPORT_TOO_LARGE`, using a limit lowered by an injectable config so the test needs no 5,000 rows.
  - Arabic labels when `user.locale = ar`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Queries are tenant-scoped through `prisma.db` with an explicit `companyId` on raw SQL. Reuse `EFFECTIVE_MIN_QTY_SQL`. Consumption matching reuses `planLineMatches` semantics (`lower()`) only if comparing tags; here, group by stored canonical tags.
- [ ] **Step 4:** Pass, plus the full api e2e.
- [ ] **Step 5:** Write D-030, D-031 and D-032. Commit `feat(api): report engine with stock, valuation, movers and consumption`.

## Task 3: Remaining reports and the dashboard

**Files:** `reports.service.ts` (PLAN_VS_ACTUAL, TRANSFERS, RETURNS, AUDIT_LOG) and `apps/api/src/dashboard/*`. Tests: extend `reports.e2e-spec.ts` and add `dashboard.e2e-spec.ts`. Docs: D-034.

**Consumes:** `PlansService.vsActual` / `linesWithActuals`, the transfers `discrepancy`/`shortfall` helpers, `AuditService.list`, and `AlertsService.list` (counts).

- [ ] Tests:
  - Plan vs actual rows equal `/plans/vs-actual`.
  - Transfers short value equals the transfer detail's.
  - Returns with reasons in Arabic.
  - Audit log refused for SM (403) and allowed for MANAGEMENT.
  - Dashboard: totals equal the stock-on-hand totals; top and bottom movers; open alerts equal `/alerts` counts total; in-transit value by hand; storekeeper and accountant get 403.
- [ ] Implement, write D-034, commit `feat(api): plan, transfer, return and audit reports, and the dashboard`.

## Task 4: Excel exports

**Files:** `apps/api/src/reports/excel.renderer.ts` (+ unit test) and `reports.controller.ts` (`GET /reports/:id.xlsx`). Docs: D-033 (Excel part).

- [ ] Tests:
  - Unit: a workbook is produced from a fixture `ReportResult` with a frozen header, autofilter, `rightToLeft` for ar, numeric cells with the right `numFmt` and values equal to the Decimal strings, and real date cells.
  - e2e: the endpoint returns `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` with an ASCII `Content-Disposition` filename. The workbook is parsed back with exceljs and its totals equal the JSON totals (Review Focus 2). Scope 403 holds for the xlsx route (Review Focus 3).
- [ ] Implement, commit `feat(api): Excel exports for every report`.

## Task 5: PDF exports via Chromium, and the item card PDF

**Files:** `apps/api/src/reports/pdf/*`, `pdf.renderer.ts`, `reports.controller.ts` (`.pdf`), `movements/item-card.controller.ts` (`GET /items/:id/card.pdf`, same query as the card), the fonts with their licence, `.github/workflows/ci.yml` (Chromium for the API e2e job), and `apps/api/package.json`. Docs: D-033 (PDF part).

**Produces:**
- `BrowserPool.render(html: string, opts: {landscape: boolean}): Promise<Buffer>`.
- One `chromium.launch()` per process, created lazily and closed on module destroy.
- Concurrency limited to 2 by a semaphore, with a 20-second timeout per render.
- Each render uses a fresh page in a fresh context, closed in `finally`.
- `page.route('**/*')` aborts every non-`data:` request.

- [ ] Tests:
  - Unit, template: the Arabic HTML has `dir="rtl"`, `lang="ar"`, the `@font-face` data URL, escaped content, `<bdi>` on names, and Western digits.
  - e2e:
    - The PDF route returns `application/pdf` starting with `%PDF`.
    - Text extraction (add `pdf-parse` as an API devDependency) finds a known Arabic item name as a contiguous string, plus the English title for en (Review Focus 1).
    - Totals text equals the JSON totals.
    - Scope 403 holds (Review Focus 3).
    - The item card PDF for an item with movements.
    - Review Focus 5: an injected failing render gives `EXPORT_FAILED`; 5 concurrent requests all succeed while the pool's in-flight gauge never exceeds 2.
- [ ] Implement. Add the CI Chromium install step. Commit `feat(api): Arabic-capable PDF exports via Chromium, and the item card PDF`.

## Task 6: Web dashboard

**Files:** `routes/Dashboard.tsx`, `components/charts/BarChart.tsx` (+ tests), `api/queries.ts`, and locales. Read the dataviz skill before writing the chart.

- [ ] Tests:
  - Tiles show the server figures (no arithmetic), with a provisional badge when flagged.
  - The bar chart renders one bar per item from the server list with accessible labels, mirrors correctly in RTL (bars start at the inline start), and uses Western digits.
  - A storekeeper is not served the dashboard data and sees the existing welcome state.
- [ ] Commit `feat(web): live dashboard with value, projects, movers, alerts and in-transit`.

## Task 7: Web reports screen and the item card PDF button

**Files:** `routes/Reports.tsx` (+ test), `App.tsx`, `AppNav.tsx`, `routes/ItemCard.tsx`, `api/queries.ts`, and locales (`reports.json`).

The screen:
- A report picker limited to the reports the role may see (D-031).
- Filters: period (company days) and project, with a consolidated option for company-wide roles.
- A results table rendering `ReportResult` columns by kind, using the server's values.
- Download PDF and Excel buttons that fetch with the auth header and save the blob with the server's filename.
- Translated `REPORT_TOO_LARGE`, including the count.

Also on the item card:
- A "PDF" button that downloads `card.pdf` with the card's current filters.
- Fix the parked hardening item: `canEnterPrice` hides when a row's project is missing from the loaded list.

- [ ] Tests:
  - The picker hides the audit log for SM.
  - Filters build the query with company days.
  - The table shows the server values untouched.
  - Download uses the server filename.
  - `REPORT_TOO_LARGE` is translated.
  - The card PDF button sends the card's filters.
  - The missing-project price control is hidden.
- [ ] Commit `feat(web): reports screen with PDF and Excel downloads, and the item card PDF`.

## Task 8: Browser e2e and the close-out

**Files:** `e2e/m3b-flow.spec.ts`, `docs/M3B-CLOSEOUT.md` (also closing M3 overall), and `HANDOVER.md` §17.

- [ ] In Arabic against the built bundle:
  1. MANAGEMENT opens the dashboard, which shows the stock value tile and the movers chart.
  2. Opens the stock-on-hand report, which shows rows.
  3. Downloads the PDF and Excel (Playwright `download` events: non-empty, correct filenames).
  4. Opens an item card and downloads its PDF.
- [ ] Run the full gate step by step and record the counts.
- [ ] Tick §17:
  - "Dashboard charts: stock value, most and least requested items";
  - "Item filter with in/out/dates and PDF print";
  - "Reports: qty available, fast/slow movers, stock value, plan vs actual";
  - "Arabic and English, user-switchable, full RTL" (now reaching PDF and Excel);
  - "Master view for management only".
  Note residues.
- [ ] Write `docs/M3B-CLOSEOUT.md` in the M3a close-out's shape. It must contain the suite table, what M3 as a whole delivered, D-030…D-034, every controller ruling quoted in full, known gaps, and what remains for M4–M7. Commit `docs: close out M3b and M3`.

## Deferred to M4 and beyond
- `FieldDefinition` custom fields and hiding built-in optional fields (§9) go to M4, with the import centre.
- READ_ONLY blocking of exports (§6) is M6.
- Chromium on Railway (Docker image with Chromium) is M7, part of the deploy.
- Scheduled or emailed reports have no spec line.
