# Reports: what each one computes

One section per `ReportId` (`packages/shared/src/enums.ts`). Each states the report's inputs, filters, the roles
`REPORT_ROLES` gives it (`packages/shared/src/schemas/report.ts`), its formula, its sort order, its totals, when it is
provisional, its cap, and the decisions that define it. `apps/api/src/reports/reports-doc.test.ts` fails when a
`ReportId` has no section here, when a section's roles differ from `REPORT_ROLES`, or when a field is missing.

The code is `ReportsService` (`apps/api/src/reports/reports.service.ts`). The screen, the PDF and the Excel workbook
all render the same `ReportResult` (D-030). They format it; they never compute, filter or reorder it.

## Rules every report follows

- **One result, three renderings (D-030, D-033).** `GET /reports/:id` returns JSON, `GET /reports/:id.pdf` a PDF
  (Chromium, A4, landscape above 6 columns) and `GET /reports/:id.xlsx` a workbook. Every value crosses as a string:
  Decimals in their string form, days as `YYYY-MM-DD` company days. A figure becomes a number only in a renderer.
- **Roles and scope (D-031).** `REPORT_ROLES` decides who may run a report at all (403 otherwise). On top of that,
  `ProjectAccessService.resolveReadScope` applies the project scope. A STOREKEEPER or ACCOUNTANT reads their home
  project only; another project, or the consolidated view (no `projectId`), is 403. STORES_MANAGER and MANAGEMENT
  read any project or all of them. A project outside the company is 404. Company-wide reports (`COMPANY_WIDE_REPORTS`:
  audit log, assets, asset assignments) ignore `projectId` and name no project (Ruling M3b-R7).
- **Periods (D-024, D-032).** A period report (`PERIOD_REPORTS`) requires `from` and `to`, with `from <= to`. They are
  company days: the period runs from the start of `from` to the end of `to` in the company's timezone. A report that
  is not period-based is "as of now" and shows no period, even if one was sent.
- **Cap (D-030, D-130).** A result above 5,000 rows (`REPORT_MAX_ROWS`, subtotal rows counted) is refused with
  `422 REPORT_TOO_LARGE { count, limit }`, never truncated. Transfers, returns and the audit log count their rows
  before reading them (C26, D-130).
- **Provisional (D-032).** A report with a money column is provisional while a live RECEIPT in scope is price-pending
  (`pricesPending`): its values may still move when the price is entered. The asset register is never provisional,
  and a report with no money column never is. Purchases by supplier looks only at the receipts it lists (D-242).
- **Order.** Every sort is code-point order (`compare`), not the database collation, so the same codes and names sort
  the same way in every view. A blank block or element sorts before a named one.
- **Exports are audited (O7, D-130).** Each PDF or workbook writes one `REPORT_EXPORTED` row with the resolved filters
  and the row count, after the read and before the render. Filenames are `<report>_<project>_<company-day>.<ext>`
  (C27, D-130).

## Stock on hand (`STOCK_ON_HAND`)

- **Inputs:** `item_balances` (written by the valuation engine, never recomputed here), the effective minimum
  `EFFECTIVE_MIN_QTY_SQL`, and for the consolidated view the in-transit quantity `inTransitQtyByItem`.
- **Filters:** optional `projectId`. As of now; no period.
- **Roles:** `STOREKEEPER`, `ACCOUNTANT`, `STORES_MANAGER`, `MANAGEMENT`.
- **Formula:** One row per item with a balance that has a quantity or a value (a zero line is not stock). For one
  project: that project's `qty`, `avgCost` and `value` as stored, the effective minimum, and "Below minimum" when the
  minimum is above 0 and `qty <= minimum`. Consolidated: per item, `qty` and `value` summed over the projects and
  `avgCost = value / qty` (half-up to the unit-cost places, 0 when qty is 0, `combineBalances`), plus `inTransitQty`,
  the sent quantity of every DISPATCHED transfer line of the item. An item whose only stock is on the road is listed
  with zeros.
- **Sort:** item code, then item id.
- **Totals:** `value`, the sum of the rows' values.
- **Provisional:** yes, while a receipt in scope is price-pending.
- **Cap:** 5,000 rows.
- **Decisions:** D-030, D-031, D-032, H-R2 (below-minimum flag), section 7.5 (in transit).

## Stock valuation (`STOCK_VALUATION`)

- **Inputs:** the same stock lines as stock on hand (`item_balances`), with each item's category.
- **Filters:** optional `projectId`. As of now; no period.
- **Roles:** `ACCOUNTANT`, `STORES_MANAGER`, `MANAGEMENT`.
- **Formula:** One `ITEM` row per stock line: category, code, name, unit, `qty`, `avgCost`, `value` (the stored or
  consolidated balance, as in stock on hand). Each category closes with a `SUBTOTAL` row whose `value` is the sum of
  its items' values. A note explains that each value is rounded per row, as each movement's is, so a sum of movement
  values and a sum of balances can differ by cents (C5, D-118).
- **Sort:** category name in the reader's language, then category id, then item code.
- **Totals:** `value`, the grand total (equal to the sum of the subtotals).
- **Provisional:** yes, while a receipt in scope is price-pending.
- **Cap:** 5,000 rows, subtotals included.
- **Decisions:** D-030, D-031, D-032, D-118.

## Fast and slow movers (`MOVERS`)

- **Inputs:** `issuedByItem`, the live (not voided) ISSUE movements in the period (the same read as the dashboard's
  movers), and the stock quantity per item from `item_balances`.
- **Filters:** optional `projectId`; `from` and `to` required.
- **Roles:** `ACCOUNTANT`, `STORES_MANAGER`, `MANAGEMENT`.
- **Formula:** Per item: `issues`, the count of live ISSUE rows in the period; `issuedQty`, their quantity summed;
  `issuedValue`, their `totalValue` summed; `stockQty`, the item's quantity now. Items with stock now and no issue in
  the period are listed with zeros. `rankMovers` ranks the issued items, and FAST is the top half of them (rounded up).
  SLOW is the rest plus every zero-issue item. Rendered in two sections, FAST then SLOW (one workbook sheet each).
- **Sort:** issue count descending, then issued quantity descending, then item code. Zero-issue items follow, by code.
- **Totals:** none.
- **Provisional:** yes, while a receipt in scope is price-pending.
- **Cap:** 5,000 rows.
- **Decisions:** D-030, D-031, D-032.

## Consumption by project, block and element (`CONSUMPTION`)

- **Inputs:** live ISSUE movements and live RETURN_FROM_SITE movements in the period. A return takes the block and
  element of its source issue (`sourceMovementId`) through the same join as plan actuals; an unsourced return has none.
- **Filters:** optional `projectId`; `from` and `to` required.
- **Roles:** `ACCOUNTANT`, `STORES_MANAGER`, `MANAGEMENT`.
- **Formula:** Grouped by project, block, element and item, on the stored canonical tags:
  `netQty = issuedQty - returnedQty` and `netValue = issuedValue - returnedValue`. Each value is the movement's own
  `totalValue` (a return keeps its own value; it is not re-priced). Each (project, block, element) closes with a
  value-only `SUBTOTAL` row. Quantities stay per item, so units are never added across items.
- **Sort:** project name, then project id, block and element (blank first), item code, item id.
- **Totals:** `issuedValue`, `returnedValue` and `netValue` over all rows.
- **Provisional:** yes, while a receipt in scope is price-pending.
- **Cap:** 5,000 rows, subtotals included.
- **Decisions:** D-026 (return attribution), D-030, D-031, D-032.

## Plan vs actual (`PLAN_VS_ACTUAL`)

- **Inputs:** `PlansService.vsActual` (one project) or `vsActualAllProjects` (every project the caller may read, from
  one actuals query). The rows pass through unchanged.
- **Filters:** optional `projectId`. Not period-based: a plan line counts every live issue and return matched to it.
- **Roles:** `STOREKEEPER`, `ACCOUNTANT`, `STORES_MANAGER`, `MANAGEMENT`.
- **Formula:** Per plan line: `planned`; `issued` and `returned`, the live movements matched to the line (D-026);
  `actual = issued - returned`; `remaining = planned - actual` (may be negative); `pctUsed = actual / planned x 100`
  to one decimal place; and "Over plan" when `actual > planned`. A note says the figures are not period-based.
- **Sort:** project name, then project id, item code, block and element (blank first), plan line id: the order of the
  plan screen.
- **Totals:** none (quantities of different items are never added).
- **Provisional:** never. It has no money column.
- **Cap:** 5,000 rows.
- **Decisions:** D-026, D-030, D-031, D-032.

## Transfers (`TRANSFERS`)

- **Inputs:** transfers dispatched in the period (any status) with their lines; `shortfall` and `discrepancy` from
  `TransfersService`, the transfer detail's own figures.
- **Filters:** optional `projectId` (a transfer leaving or entering it); `from` and `to` required, on the dispatch time.
- **Roles:** `STOREKEEPER`, `ACCOUNTANT`, `STORES_MANAGER`, `MANAGEMENT`.
- **Formula:** One `ITEM` row per line: reference, dispatch day, status, from, to, item, `sentQty`, `receivedQty`, and
  `shortQty` and `shortValue` from `shortfall` (blank until the line is received). Each transfer closes with a
  value-only `SUBTOTAL` row carrying `discrepancy().discrepancyValue`.
- **Sort:** dispatch time, then transfer id; lines by item code, then line id.
- **Totals:** `shortValue`, the sum of the transfers' discrepancy values.
- **Provisional:** yes, while a receipt in scope is price-pending.
- **Cap:** 5,000 rows (lines plus one subtotal per transfer), counted before any row is read (C26, D-130).
- **Decisions:** D-030, D-031, D-032, Ruling M3b-R2, D-130.

## Returns (`RETURNS`)

- **Inputs:** live RETURN_FROM_SITE and RETURN_TO_SUPPLIER movements in the period.
- **Filters:** optional `projectId`; `from` and `to` required.
- **Roles:** `STOREKEEPER`, `ACCOUNTANT`, `STORES_MANAGER`, `MANAGEMENT`.
- **Formula:** One row per return: day, type, project, item, `qty`, `value` (the movement's `totalValue`), the reason
  in the reader's language, and the note.
- **Sort:** time, then movement id.
- **Totals:** `value`, the sum of the rows' values.
- **Provisional:** yes, while a receipt in scope is price-pending.
- **Cap:** 5,000 rows, counted before any row is read (C26, D-130).
- **Decisions:** D-030, D-031, D-032, D-130.

## Purchases by supplier (`PURCHASES`)

- **Inputs:** live (not voided) RECEIPT movements in the period. Opening balances, transfers and returns are not in it.
- **Filters:** optional `projectId`; `from` and `to` required.
- **Roles:** `ACCOUNTANT`, `STORES_MANAGER`, `MANAGEMENT`.
- **Formula:** One `ITEM` row per supplier and item: `receipts` (the **Receipt lines** column), how many receipt
  movements, one per item received, so a delivery of three items counts three; `qty`, their quantity summed; `value`, the
  sum of their `totalValue`; `unpricedReceipts`, how many have no price yet. A receipt line without a price counts in the
  lines and the quantity and not in the value; with no priced line the value is blank, never 0.00. Spellings that
  share a `supplierKey` (the search fold, without spaces and punctuation) are one supplier, shown in the spelling used
  most in the report, then the latest. Receipts that name nobody are under "No supplier". Each supplier closes with a
  `SUBTOTAL` row with no quantity: units are never added across items. Notes say that returns to suppliers are not
  taken off, that unpriced receipts have no value in it, and which spellings were joined (five suppliers at most).
- **Sort:** supplier by value, highest first, then name; suppliers with nothing priced after the others, "No supplier"
  last. Items by code, then item id.
- **Totals:** `receipts`, `unpricedReceipts` and `value` (left out when there are receipts and none is priced).
- **Provisional:** yes, when a receipt in the report is price-pending. One outside the period does not count: it cannot
  change a figure here.
- **Cap:** 5,000 rows, subtotals included.
- **Decisions:** D-030, D-031, D-032, D-242.

## Audit log (`AUDIT_LOG`)

- **Inputs:** `AuditService.list` over the period, read page by page (200 a page, keyset) until the last.
- **Filters:** `from` and `to` required. Company-wide: `projectId` is ignored.
- **Roles:** `MANAGEMENT`.
- **Formula:** One row per audit row: the time in the company zone, the actor (the user's name, "Platform admin" or
  "System"), the action label in the reader's language, entity, entity id, IP. No figure is computed.
- **Sort:** newest first.
- **Totals:** none.
- **Provisional:** never. It has no money column.
- **Cap:** 5,000 rows, counted before the first page is read.
- **Decisions:** D-023, D-030, D-032, Ruling M3b-R7, D-109.

## Asset register (`ASSETS`)

- **Inputs:** `AssetsService.register`, the asset list's own figures (no second formula).
- **Filters:** none. Company-wide: `projectId` is ignored. As of now.
- **Roles:** `STORES_MANAGER`, `MANAGEMENT`.
- **Formula:** One row per asset, inactive ones included and marked: total, assigned out, lost, available, unit price,
  and `value = unitPrice x (total - lost)`, rounded half-up to money places.
- **Sort:** asset name, then asset id.
- **Totals:** `value`, the sum of the rows' values.
- **Provisional:** never. Asset prices are never pending (D-038).
- **Cap:** 5,000 rows.
- **Decisions:** D-028, D-030, D-038.

## Asset assignments (`ASSET_ASSIGNMENTS`)

- **Inputs:** asset assignments whose issue time falls in the period.
- **Filters:** `from` and `to` required, on the issue time in company days. Company-wide: `projectId` is ignored.
- **Roles:** `STORES_MANAGER`, `MANAGEMENT`.
- **Formula:** One row per assignment: asset, qty, project, person, assigned at, returned at, and the return condition
  in the reader's language. No figure is computed.
- **Sort:** issue time, then assignment id.
- **Totals:** none.
- **Provisional:** never. It has no money column.
- **Cap:** 5,000 rows.
- **Decisions:** D-030, D-038.

## The item card, and how the reports agree with it

The item card (`GET /items/:itemId/card`, HANDOVER section 8.5) is not a `ReportId`. It is the ledger of one item in
one project, or in every project the caller may read, and each movement carries the running balance from the
valuation replay. It exports as a PDF (`card.pdf`, D-033) and, beside it, as an Excel workbook (`card.xlsx`, C28,
D-131). Both come from the same `ItemCardService.printable`, so they have the card's scope, 403s, 5,000-row cap and
figures. Each download writes one `ITEM_CARD_EXPORTED` row (O7, D-130).

For the same scope, every figure below equals the card's. `reports.e2e-spec.ts` ("reports reconcile with the item
card", T-14e) checks this for two items in two projects and for the consolidated view, with a received transfer, a
voided issue and a return from site:

- stock on hand `qty`, `avgCost` and `value`, and the valuation row's `value`, equal the card's closing balance;
- movers `issues`, `issuedQty` and `issuedValue` equal the count and the sums of the card's live ISSUE rows in the
  period (a voided issue is in neither);
- purchases `receipts`, `qty` and `value`, summed over the item's rows, equal the card's live RECEIPT rows in the period;
- consumption `netQty` and `netValue`, summed over the item's rows, equal the card's live issues less its live returns
  from site in the period.

The invoice PDF (`GET /billing/invoices/:id.pdf`, C20, D-131) prints through the same template but is not a report:
it holds no stock figure.
