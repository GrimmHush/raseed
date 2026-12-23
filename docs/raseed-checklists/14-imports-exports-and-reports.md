# 14 Imports, Exports, and Reports

*M15 (2026-12-15, branch `m15-checklists-11-14`, record in `docs/M15-CLOSEOUT.md`): each done item carries an "M15 evidence" pointer (a `file:symbol`, a test name or a D-number; paths under `apps/api/` unless they start with another top folder). Items marked "(audit-14)" were found already done when the code was read for the M15 audit (`.superpowers/sdd/2026-12-14-m15-checklists-11-14/audit-14.md`). Lines that a decision meets differently keep their wording and are ticked with "Amended" (or "N/A") and the D-entry under them. What is left is marked **[owner]** or "Deferred (M15 close-out)" with its reason.*

## Import templates
- [x] Templates for items, opening balances, historical movements, assets, plan lines
  - M15 evidence (audit-14, D-040, D-041): `IMPORT_TEMPLATES` in `packages/shared/src/imports/templates.ts` (ITEMS, OPENING_BALANCES, MOVEMENTS, ASSETS, PLAN_LINES), served by `GET /imports/templates/:kind.xlsx` (`writeTemplate`). Test: `src/imports/workbook/write-template.test.ts`.
- [x] Each template: bilingual headers, example row, "how to fill" sheet, data validation dropdowns for enums and units
  - Bilingual headers, the example row and the "how to fill" sheet are built (audit-14, `src/imports/workbook/write-template.ts`). Deferred (M15 close-out): dropdowns; enums and units are typed by hand and checked by the reader.
  - M17 evidence (audit 11j, D-158, `76cacc1`, `6b93ffd`): list validations on the enum columns (movement `type`, `returnReason`) and, for ITEMS, on `unit` (the tenant's active units) and `category` (its categories, en and ar), as warnings so a new value can still be typed; the lists are on a very hidden `_lists` sheet. Tests: `src/imports/workbook/write-template.test.ts` "M17 (audit 11j): data-validation lists".
- [x] Template version embedded; old template versions rejected with a clear message
  - Deferred (M15 close-out, D-132): header matching (`matchHeader`, D-040) is the version check today. A file whose required columns changed is `IMPORT_TEMPLATE_MISMATCH { missing }`. No version number is written into the template.
  - M17 evidence (audit 11k, D-158, `76cacc1`): a very hidden `_raseed` sheet carries `_raseed_template_version = 1` (`IMPORT_TEMPLATE_VERSION`); any other version is refused `IMPORT_TEMPLATE_MISMATCH { version, expected }` before the columns, and the upload form names the version. A file with no version cell (a pre-M17 template) is still accepted. Tests: `src/imports/workbook/read-workbook.test.ts` "M17 (audit 11k): the template version cell"; `src/imports/workbook/write-template.test.ts` "writes _raseed_template_version = 1 on a hidden sheet".

## Import processing [v1 for pilot]
- [x] Upload size and row limits (checklist 10)
  - M15 evidence (audit-14, D-039, D-112): the 5 MB multer cap, 5,000 rows, `checkZipLimits`, 200 columns. Tests: `src/imports/workbook/read-workbook-limits.test.ts`, `test/imports-upload.e2e-spec.ts`.
- [x] Parsing in a background job with progress shown
  - **Amended (D-039, D-043, D-132): parsed in the request, with no progress bar.** A 2,100-row upload takes about 0.8 s and its commit about 5 s (D-043), so a progress bar would only flash. Revisited with the export job queue (D-111).
- [x] Every row validated; errors reported per row and column with a translated reason
  - M15 evidence (audit-14): per-cell issues `{ row, column, code, severity, detail }` (`src/imports/pipeline/row-schema.ts` `readCell`), labelled in `src/imports/import-labels.ts` and `apps/web/src/locales/{en,ar}/imports.json`, shown in `ImportPreview.tsx`.
- [x] Date parsing accepts the formats in the spec and flags ambiguous or invalid values (e.g. `21/8//26`, `RETURN`) instead of guessing
  - M15 evidence (audit-14, D-040): `packages/shared/src/imports/parse-date.ts` `parseImportDate`, day first, no `Date` fallback. Test: `packages/shared/src/imports/parse-date.test.ts`.
- [x] Ambiguous day/month order detected and requires the user to choose the file's format
  - **Amended (D-040, C25, D-132): day first, with a warning; the user does not choose.** A Date-typed cell whose day is 12 or less gets `DATE_MAY_BE_SWAPPED` (both readings shown, `row-schema.ts` `swappedDateIssues`); an ambiguous text date is refused.
- [x] Unknown item codes, duplicates, missing quantities, and resulting negative balances reported
  - M15 evidence (audit-14, D-042, D-043): `UNKNOWN_ITEM`, `DUPLICATE_IN_FILE`, `ALREADY_EXISTS`, `REQUIRED`, the `NEGATIVE_BALANCE` warning from the replay, `ALREADY_IMPORTED`. Tests: `src/imports/pipeline/ledger-preview.test.ts`, `test/imports-ledger.e2e-spec.ts`.
- [x] Preview before commit, with counts of rows to create
  - The preview shows row, error and warning counts (`ImportPreview.tsx`). Deferred (M15 close-out): what will be created (items, categories, movements) shows only after the commit.
  - M17 evidence (audit 11k, D-158, `76cacc1`, `6b93ffd`): the job carries `planned { create, update, skip }` (`apps/api/src/imports/imports.service.ts` `plannedCounts`), and the preview shows them while the job is not committed; while the file has errors the counts are skip-all and hidden, since nothing can be confirmed. Tests: `apps/web/src/components/imports/ImportPreview.test.tsx` "M17 (audit 11k): shows the planned create, update and skip counts of a job ready to confirm", "shows no planned counts while the file has errors: nothing can be confirmed".
- [x] Commit in one transaction (all or nothing)
  - M15 evidence (audit-14, D-039, D-043): `ImportsService.commit` runs in the request transaction (job `FOR UPDATE`, advisory lock, `lockLedgers`, re-validation, write); any throw rolls back.
- [x] Import report saved and downloadable
  - M15 evidence (audit-14): the job keeps its rows and issues; `GET /imports/:id/issues.xlsx` (`writeIssuesWorkbook`). Test: `test/imports-catalog.e2e-spec.ts` "re-uploading the report unchanged gives the same issue set, apart from the blanked formula cell". Since M15 each download is audited (`IMPORT_ISSUES_EXPORTED`, D-130).
- [x] Imported movements tagged with the import job ID; an import can be fully reversed by voiding its movements **[owner: allow reversal?]**
  - M15 evidence (`6b201ae`, `add9601`, `528c333`, D-121, O1, C22 to C24): the owner ruled yes, 7 days, STORES_MANAGER only. Every row an import writes carries `importJobId` (movements, items, categories, assets, plan lines; a trigger refuses any change of it). `POST /imports/:id/undo` voids a ledger import's rows (VOID pairs visible on the card), deletes an unused catalog import's rows or deactivates its items, all or nothing, and refuses with `IMPORT_UNDO_UNSAFE` and every reason when later use would go negative, a return names an issue, a row was corrected, voided or edited since, an edit request is open, the project is archived or a late price was entered. A reversed import stops blocking a re-import. Tests: `test/imports-undo.e2e-spec.ts` "undo of a MOVEMENTS import writes one VOID per row, visible on the card, and REVERSED", "Review Focus 3: an imported receipt whose stock was since transferred to another project refuses, and writes nothing", "7 x 24 h boundary: 1 ms before accepted, at +1 ms IMPORT_UNDO_EXPIRED", "undo against a concurrent issue on the same ledger: exactly one succeeds", "MANAGEMENT gets 403"; `test/imports-catalog.e2e-spec.ts` "every row an import writes carries its job id"; `ImportPreview.test.tsx` "undo (O1, D-121)".
- [x] Mapping step for free-text values (transfer item names, element names) with saved mappings reused next time
  - **Amended (D-056): done for the pilot by the migration script; in-app mapping deferred.** `apps/api/scripts/migrate-pilot.ts` writes the proposed element and transfer mapping files and applies the confirmed ones (`apps/api/scripts/pilot/mappings.ts`, `mappings.test.ts`). In the app, block, floor and element must match the project lists (`TAG_NOT_IN_LIST`), and transfers are not importable (D-041).

## Pilot migration
- [x] `migrate-pilot.ts` repeatable and idempotent; runs against a staging tenant first
  - M15 evidence (audit-14, D-056, D-057): the output is byte-stable for the same inputs; the loader refuses a second company with the same owner (`PILOT_COMPANY_EXISTS`) and `ALREADY_IMPORTED` stops a repeated file; loaded into staging in M7. A load that fails half-way leaves a half-loaded company (D-057); an import undo (D-121) can now reverse a single job.
- [x] Data quality report produced for the client before import
  - M15 evidence (audit-14, D-056): `data-quality-report.xlsx`, nine sheets (`apps/api/scripts/pilot/report.ts`).
- [ ] Post-migration reconciliation: totals per project match the source workbooks (or differences explained)
  - Deferred (M15 close-out, audit-14 T-14c): a `pilot:reconcile` script comparing per-project totals with the source files.
  - M17 status (audit 11l, D-158, `656525c`, `b583196`): `pnpm --filter @raseed/api pilot:reconcile` (`apps/api/scripts/pilot/reconcile.ts`) values the original workbook through the loader's own pipeline, replayed per project and item ledger, and compares quantity and value per item code with the loaded `item_balances`, exactly. Tests: `apps/api/scripts/pilot/reconcile.test.ts`. Not run yet against the real workbooks (it needs the operator's `out/pilot-original/`, D-135), so the line stays open.
  - *2026-12-18 audit: PARTIAL. Local run 2026-12-16 against the real workbooks: 178 items, 0 differences, 88 template rows excluded by the loader (`docs/M17-CLOSEOUT.md` O6). It compares per item code across projects, not per project, and not against a production load.*

## Exports
- [x] Every report exportable to PDF and Excel (blocked in READ_ONLY)
  - M15 evidence (`5d11ba8`, D-131, C28): the ten reports already had both (audit-14); the item card now has `GET /items/:itemId/card.xlsx` beside its PDF, with the same decorators (`@SubscriptionExport()`, the `export` bucket). Tests: `test/item-card.e2e-spec.ts` "card.xlsx has the card's rows and closing balance; scoped roles keep the card's 403s"; `test/subscription-readonly.e2e-spec.ts` (every export route refused in READ_ONLY). The invoice PDF is a billing document, not a report, and stays open in READ_ONLY by ruling P-b (D-131).
- [x] Exports generated asynchronously for large data, with notification and download link
  - **Amended (D-111, C26, D-132): synchronous, under a 5,000-row cap.** Rendered in the request with the 20 s budget, one PDF slot per company and the `export` bucket; `transfers()` and `returns()` now count before reading rows (D-130; `src/reports/reports.service.test.ts` "transfers over the cap refuse before reading rows: lines plus one subtotal per transfer are counted first"). Async exports are revisited before a tenant passes about 3,000 items.
- [x] Download links signed, short-lived, and authorized
  - N/A (D-031, D-033, D-132): there are no links. Every export is an authenticated GET streamed in the response, with `Cache-Control: no-store` and the same role and scope checks as the JSON.
- [x] Formula injection protection (checklist 10)
  - M15 evidence (audit-14, M14-l): `test/xlsx-formula-injection.test.ts` covers every xlsx writer, the M15 item-card workbook included; the reader refuses formulas (`FORMULA_NOT_ALLOWED`). Residual: a string starting with `=` becomes a formula if a user edits the cell in Excel (D-130).
- [x] Excel numbers exported as numbers (not text) with correct number formats; dates as real dates
  - M15 evidence (audit-14, D-033): `src/reports/excel.renderer.ts` sets `numFmt` per kind and builds dates with `Date.UTC`. Test: `test/reports.e2e-spec.ts` "serves the workbook with the xlsx type and an ASCII filename; totals equal the JSON to the cent".
- [x] Export filenames meaningful and safe (`stock-on-hand_OSTREA_2026-12-07.xlsx`)
  - M15 evidence (`3badc5a`, D-130, C27): `src/reports/pdf.renderer.ts` `exportFileName` appends an ASCII slug of the project name, or the first 8 characters of the project id when the name has no ASCII (an Arabic name), for reports and the item card. Test: `test/reports.e2e-spec.ts` "an Arabic project name gives the id prefix in the filename".
- [x] Export events audited
  - M15 evidence (`3badc5a`, `5d11ba8`, D-130, D-131, O7): `REPORT_EXPORTED { reportId, format, filters, rows }`, `ITEM_CARD_EXPORTED`, `IMPORT_ISSUES_EXPORTED` and `INVOICE_DOWNLOADED`, written in the request transaction; blank templates write none. Tests: `test/reports.e2e-spec.ts` "a report PDF and Excel each write one REPORT_EXPORTED row with the filters"; `test/item-card.e2e-spec.ts` "the item card PDF writes ITEM_CARD_EXPORTED"; `test/imports-catalog.e2e-spec.ts` "an issue report writes IMPORT_ISSUES_EXPORTED; a template writes nothing".

## PDF reports
- [x] HTML templates rendered with Chromium (correct Arabic shaping and RTL)
  - M15 evidence (audit-14, D-033, D-115): `src/reports/pdf/browser-pool.ts` `BrowserPool` and `report.template.ts` (`<html lang dir>`, `<bdi>`, embedded Arabic font). Test: `test/reports.e2e-spec.ts` "arabic user: the Arabic title and item names extract as contiguous strings".
- [x] Company name, report name, filters, generation date, and generated-by on every PDF
  - M15 evidence (`3badc5a`, D-130, O7): `PrintContext.generatedBy` (the caller's name, read by `PdfRenderer.prepare`) printed as "Generated by <name>, <date>" in the header beside the company, title and filters. Tests: `src/reports/pdf/report.template.test.ts` "header: Generated by <name>, <date> in English and Arabic, the name escaped, the date printed once"; `test/reports.e2e-spec.ts` "the PDF text says Generated by <name> (en and ar)"; `test/item-card.e2e-spec.ts` "the item card PDF says Generated by <name>".
- [x] Page numbers, repeated table headers across pages, no rows split awkwardly
  - M15 evidence (audit-14): `browser-pool.ts` `FOOTER` (`pageNumber` / `totalPages`); `report.template.ts` `thead { display: table-header-group; }`, `tr { break-inside: avoid; }`.
- [x] Provisional values (price pending) marked
  - M15 evidence (audit-14, D-032): the report `provisional` note and the item card's per-row "price pending". Test: `test/reports.e2e-spec.ts` "is provisional while a receipt in scope is price-pending".
- [x] A4 default, landscape for wide tables
  - M15 evidence (audit-14): `format: 'A4'` with landscape past 6 columns (`report.template.ts` `isLandscape`).

## Reports
- [x] Every report defines its exact calculation in `docs/reports.md` (inputs, filters, formula)
  - M15 evidence (`5d11ba8`, D-131, C28): `docs/reports.md`, one section per `ReportId` (inputs, filters, roles, formula, sort, totals, provisional rule, cap, decisions). Test: `src/reports/reports-doc.test.ts` "docs/reports.md" (a heading per `ReportId`, roles equal to `REPORT_ROLES`, every field present).
- [x] Every report figure reconciles with the item card for the same scope
  - M15 evidence (`5d11ba8`, D-131): `test/reports.e2e-spec.ts` "stock on hand, valuation, movers and consumption equal the item card for two items in two projects, one with a transfer and a void" (the consolidated view included).
- [x] Reports respect role scope (storekeeper only sees own project)
  - M15 evidence (audit-14, D-031, D-038): `REPORT_ROLES` and `ProjectAccessService.resolveReadScope`. Test: `test/reports.e2e-spec.ts` "refuses the consolidated view and other projects to scoped roles, and the financial reports to a storekeeper".
- [x] Large reports paginated in UI and computed with SQL aggregates
  - The heavy reports use SQL (raw stock lines, `GROUP BY` consumption), and `transfers()` and `returns()` count before reading (D-130). Deferred (M15 close-out): windowing the web report table, and timing a 5,000-row PDF against the 20 s budget.
  - M17 evidence (audit 11m, 11n, M17-o, D-158, `27fc036`): **Amended: windowed, not paginated.** A report over 200 rows renders only the rows in view (`apps/web/src/components/useWindowedRows.ts`, our own code, no dependency); the item cells link to the item card (audit 11e). Tests: `apps/web/src/routes/Reports.test.tsx` "with 5,000 rows fewer than 100 are in the DOM, and scrolling renders later rows", "an item cell is a link to the item card, a subtotal row has none". The 5,000-row PDF: `apps/api/test/perf/report-pdf.e2e-spec.ts` "renders a 5,000-row stock-on-hand PDF inside the 20 s budget", 2,375 ms on the local stack (CI has no perf job).
- [x] Report filters reflected in the URL so a report can be shared within the company
  - M15 evidence (audit-14): `apps/web/src/routes/Reports.tsx` `useSearchParams` (`?report=&projectId=&from=&to=`); a scoped role's `projectId` is never read from the address.

## Verify before done
- [x] Pilot workbooks imported through the templates into staging; import report and reconciliation attached
  - **M19 evidence: ticked Amended (D-175).** The reconciliation was run (M17 close-out O6, `pilot:reconcile`, 2026-12-16): 178 items compared, 0 differences, locally against the workbooks and a local-only company, not against staging; the output is kept in git-ignored `out/pilot-reconcile-2026-12-16.txt`. The import itself: M7 (D-056; `test/imports-pilot.e2e-spec.ts`).
  - Imported in M7 (D-056; `test/imports-pilot.e2e-spec.ts`). Deferred (M15 close-out): the reconciliation, with the `pilot:reconcile` script above.
  - M17 status: the script exists (above); its run against the real workbooks is owed (operator, close-out).
- [x] Import with deliberately broken rows; screenshot of row-level errors in Arabic and English
  - Deferred (M15 close-out): the en and ar captures of an import preview with errors.
  - M17 status: deferred again to M18 (ruling M17-c): the captures come from a CI Playwright artifact run.
  - *2026-12-18 audit: GAP. Carried in `docs/M18-CLOSEOUT.md` (11o); no capture in `e2e/capture-screens.ts`.*
  - *2026-12-22 audit: To build (S), unchanged since M18. Scope: a Playwright case that uploads a workbook with broken rows and captures the preview's row errors in en and ar as a CI artifact (fits the 06 capture job) (`00-AUDIT-2026-12-22.md`).*
  - *2026-12-23 M28 (D-206): closed. `imports-row-errors.png` in the `screens` artifact, en and ar, both sizes: a repeated code, two missing values and a wrong number, each beside its row.*
- [x] Every report exported to PDF and Excel in both languages; attached
  - M15 evidence (M13 Task 10, `5d11ba8`): `pnpm --filter @raseed/api reports:samples` writes every report in PDF and Excel in en and ar under `out/reports-samples/` (`test/report-samples.e2e-spec.ts`); attached in the M13 and M15 close-outs. **[owner]**: a native Arabic speaker's read of the Arabic files.
- [x] Spot check: three report numbers traced to item card values
  - M15 evidence (`5d11ba8`, D-131): the reconciliation e2e above checks stock on hand, valuation, movers and consumption against the item card, which covers more than three numbers.
