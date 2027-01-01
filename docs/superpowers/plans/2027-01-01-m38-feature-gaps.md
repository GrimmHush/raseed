# M38: ten feature gaps

From a code review and a comparison with similar products on 2027-01-01. Seven pull requests, stacked in this order so that each can be reviewed alone
and merged in turn. Nothing here is merged or released without the owner's word, and none of it may delay the paid go-live on 2027-01-06.

**All ten findings were checked in the code first and hold.** One is narrower than reported: the API already filters items by category and active
state (`itemQuerySchema`); only the screen and the "below minimum" filter are missing.

| PR | Branch | Items | Decision |
|---|---|---|---|
| A1 | `feat/m38-item-details-filters` | 1, 2, 3 | D-237 |
| A2 | `feat/m38-restore-and-short-transfers` | 4, 5 | D-238, D-239 |
| B6 | `feat/m38-several-items` | 6 | D-240 |
| B7 | `feat/m38-movement-list` | 7 | D-241 |
| B8 | `feat/m38-purchases-report` | 8 | D-242 |
| B9 | `feat/m38-stock-count` | 9 | D-243 |
| B10 | `feat/m38-printed-notes` | 10 | D-244 |

## Rules for every task

- `docs/AGENT-HANDOVER.md` section 4 binds. Tests are written with the change; database tests run in CI only.
- Every string in English and Arabic, Western digits, logical CSS. Text is short: the locale chunk loads at start and about 8 KB is left.
- Migrations: expand-only, first line `-- Rollback:`, the previous release's API keeps running on them.
- New GET routes join `explain-routes.ts`. New tables follow the tenant table list (RLS forced, grants, `TENANT_MODELS`, TRUNCATE list, export sheets,
  tenant deletion, tenancy sweep).
- `CLIENT_LEVEL` stays 2: everything is additive.

## A1. Item details, movement custom fields, item filters

- **Custom fields on card rows.** Shown under supplier and delivery note as `Label: value`, active definitions only, as everywhere else. Definitions are
  read once by the card, not per row (the rows are memoised).
- **Exports.** The item card's PDF and Excel gain one **Details** text column: supplier, delivery note, place, then custom fields. It is there only when a
  row has any of them. Aggregated reports carry none: a custom value has no meaning in a sum.
- **Item form.** Dimensions, pieces per box, m² per box, picture link and notes, in a group below the minimum. The update schema takes `null` to clear each.
- **Picture link.** Shown on the card as a link that opens in a new tab (`rel="noopener noreferrer"`), never as an image: the CSP allows no outside images and is
  not widened. The link is rendered only when it parses as http or https, whatever is stored.
- **Filters.** Category, state (active, inactive, all) and "below minimum", in the address and remembered (`usePersistedFilters`). Below minimum is
  `GET /catalog/items?belowMin=true`, decided by the server with the alert's own condition and the caller's scope, so the filter and the Low mark agree.

## A2. Restore a project; receive the rest of a short transfer

- **`POST /projects/:id/restore`**, management only, refused in read-only mode (unlike archive, it adds usage). Lock order as archive: company, then
  project `FOR UPDATE`. New code `PROJECT_NOT_ARCHIVED` (409).
- **Limits.** `assertCanAddProject` decides the plan limit and the waiting smaller plan. **Seats:** the project's active people must fit, else `SEAT_LIMIT`.
- **Extra seats** return with the project in the trial. After it they return as 0: a card subscription was lowered when the project was archived, nothing
  raises it again by itself, and D-050 says a raise is bought. The dialog says so.
- **Invoices.** An open SUBSCRIPTION quote is voided when the restore changes the seats it priced. Invoices voided by the archive stay void.
- **`POST /transfers/:id/receive-rest`** on a PARTIALLY_RECEIVED transfer: `{ occurredAt, lines: [{ lineId, qty }] }`, each above zero and at most what is
  still missing, any subset of the short lines, as often as needed. Each writes one more TRANSFER_IN at the line's unit cost. `receivedQty` grows; the
  transfer becomes RECEIVED when nothing is missing, so the shortfall and its alert go by themselves. `receivedAt` stays the first receipt's. Not before it.
- **More than one TRANSFER_IN per line** is new. `ValuationService.carryTransferCosts` must re-source every live one, and `ledger-reconcile` must check every
  one. Both take the first today; a late price at the sender would leave the second at the old cost.
- **Online only,** with an optional `clientCommandId` (ledger type `TRANSFER_RECEIVE_REST`, as dispatch): the offline copy holds transfers in transit only.

## B6. Several items on one receipt or issue

- **`POST /movements/receipts` and `/movements/issues`:** the shared header (project, date, and supplier and delivery note, or the place and supervisor, and
  custom fields) and 1 to 50 `lines` (item, quantity; on a receipt also price and expiry). One transaction: all or none. An item appears once.
- **`movements."documentId"`** (nullable uuid, indexed, insert-only) ties the lines together. A correction's replacement keeps it, so a printed note shows
  the corrected figures. No header table: every header field is already a column of the movement.
- **All ledgers are locked in one `lockLedgers` call,** then each line goes through the checks a single entry has. A refusal carries `line` (its index) in its details.
- **Offline:** command types `RECEIPT_LINES` and `ISSUE_LINES`; `resultId` is the document. One command, so the phone's queue also keeps all or none. The early
  balance check counts the lines of queued commands.
- **Over the plan:** a line that needs approval refuses the whole issue and names the item. It is recorded alone, where approval can be asked for.
- **Screen** `/movements/several`, opened from Record movement; Edit and retry works for a refused one.

## B7. All movements

- **`GET /movements`:** project, type, item, from, to (company days), cursor, limit. Newest first by business date. Scope as the item card. Voided rows and their
  reversals are listed, marked. Two indexes for the order, company-wide and per project.
- **Screen** `/movements`, every role, in the Records group. Filters in the address. No running balance: it has no meaning across items.

## B8. Purchases by supplier

- **`ReportId.PURCHASES`,** a period report for the accountant, stores manager and management. Live receipts by supplier, then item: receipts, quantity,
  value; a subtotal per supplier and a total. Receipts without a price are counted and mark the report provisional. Returns to suppliers are not taken off; a note says so.
- **Spelling variants** are joined by a key: the search fold (case, Arabic letter forms, harakat), without spaces and punctuation. The most used spelling is
  shown, and a note lists what was joined. Nothing stored changes. Different words stay apart: guessing that two names are one firm is worse than two rows.
  On entry, the supplier field suggests names already used in the project.

## B9. Stock count

- **One open count per project.** The stores manager starts it; the storekeeper and the stores manager enter counts; the stores manager posts or cancels.
- **The sheet** is every item with a balance or movement in the project, plus any active item added by hand. Printable (PDF, Excel) with an empty column
  for the count and no book quantity, so that it is counted and not copied.
- **Stock that moves.** A line keeps the moment it was counted. The difference is the count less the book quantity of everything dated up to that moment,
  worked out again at the review and at the posting, under the locks. Later movements therefore stay as they are. A line whose item has entries recorded
  after it was counted is marked, since a late entry may belong before the count.
- **What is posted is what was reviewed.** The review carries a key over its figures; posting sends it, and if anything moved the answer is
  `STOCK_COUNT_CHANGED` and the new figures are shown. All adjustments are written in one transaction, dated at each line's count. Uncounted lines are left alone.
- Online only.

## B10. Printed notes

- `GET /movements/:id/note.pdf` (the whole document when the movement has one) and `GET /transfers/:id/note.pdf`: company, number, date, project, supplier or
  place, lines, and signature lines. In the reader's language. No prices: the note goes with the driver. Opened from the confirmation, the movement list and the transfer.
- A file export like the others: `@SubscriptionExport`, the export rate limit, an audit row.

## Last

Help pages, What's new, API changelog and error table in each PR; the close-out with every ruling in the last one.
