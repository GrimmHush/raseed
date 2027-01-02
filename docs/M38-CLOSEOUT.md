# M38 close-out: ten feature gaps

**Built (2027-01-01), D-237 to D-244, in seven stacked pull requests.** Merged to `master` on 2027-01-02, after a separate session tested the whole. Not released: that waits for the owner.

| Part | PR | What | Decision | Migration |
|---|---|---|---|---|
| 1 | #109 | Item details and a picture link on the form and card; your own fields on the item card, its PDF and Excel; item filters | D-237 | none |
| 2 | #110 | All movements in one list | D-241 | none |
| 3 | #111 | Purchases by supplier; supplier names suggested | D-242 | none |
| 4 | #112 | Restore an archived project; receive the rest of a short transfer | D-238, D-239 | `20270101213000_m38_sync_type_receive_rest` |
| 5 | #113 | Several items on one receipt or issue, offline too | D-240 | `20270101214000_m38_movement_documents` |
| 6 | #114 | Stock count | D-243 | `20270101220000_m38_stock_counts` |
| 7 | #115 | Notes to sign for a receipt, an issue and a transfer | D-244 | none |

**How to merge.** In order, each into `master` after the one before it. They are stacked: merge with a merge commit, or update the next one after each
merge. Point the next pull request at `master` before the merged branch is deleted: GitHub closes a pull request whose base branch is gone. A
release may stop after any part. Every migration only adds. Release the API before the web, as always (D-240).

## Calls made without asking

Each is in `docs/DECISIONS.md` with its reasons. What it costs if it is wrong:

- **The item's picture is a link, never shown** (D-237). One more press to see it.
- **Extra seats do not come back with a restored project, except in the trial** (D-238). A company that archives by mistake buys them again. In return, a
  restore never raises a charge by itself.
- **The rest of a transfer comes in at the sender's cost, not before the first receipt** (D-239). Two phones with different clocks may see a refusal just
  after the first receipt.
- **Several items are recorded together or not at all, each item once** (D-240). One bad line holds back the rest; one item at two prices is two entries.
- **All movements has no index of its own** (D-241). The list slows when one company holds hundreds of thousands of movements.
- **Supplier names that differ only in spaces, punctuation or letter forms are one supplier** (D-242). Two firms with such names share a row, and a note says
  which were joined.
- **A count is compared with the books at the moment each item was counted, and all its adjustments post together** (D-243). A wrong adjustment is voided
  like any other.
- **Notes to sign show no prices and have no running number** (D-244). A company that numbers its papers uses the delivery note field.

## Found while building

- **An index for the movement list made the item card 90 times slower** in a database without statistics: 9 seconds instead of 0.1 for 10,000 movements,
  measured in CI with each index alone. Both were removed. Before adding any index on `movements` that starts with the company and a date, prove the item
  card with and without statistics (D-241).
- **Seats that waited for a project's next payment** would have been charged after a restore. They are forgotten (D-238).

- **An independent review of the whole stack found four faults, all fixed.** A receipt of the missing goods sent again after a lost answer could be counted
  twice, if its quantity was edited in between (D-239). A count sheet lost what was typed when the signal dropped (D-243). It also did not say which line
  held up the review. The note of a line corrected and then voided printed both versions (D-244).

- **The tester's first round on the whole stack found twenty faults, five of them major; all are fixed.** The ones to remember: a count is dated when
  it is made, not when it is sent, and half a typed number is never saved (D-243); a form that receives stock must survive a lost signal with what was
  typed (D-239); a custom field may be called "Constructor", so a value is read through `ownField` (D-237); ids are compared in lower case (D-240).
- **A request that waits too long for a lock answers `SERVER_BUSY`, on every route** (D-243, amending D-101).
- **Its second round found a fault that is live too:** one offline entry refused for a required custom field held back every other entry on that phone. It has
  its own pull request on `master`, #116 (D-245), so that it can be released alone. Merge it first; every part here already holds it. The round's other
  findings are fixed here. The ones to remember: going into a count box selects its number, or typing it again makes 5 into 55; a count
  is dated in the server's time even when its save is long on its way; a clash waits for an answer (all D-243).
- **Its third round found eleven more, three of them major; nine are fixed.** Safari puts the caret down after the click is over, so what a box does with the
  first digit may not depend on a selection (D-243). A question that hides itself while a save runs, and whose opening starts a save, never ends. A field that
  takes the focus must not pass others the person should see: on an issue the item leads to the block (D-240).
- **Its fourth round passed the whole.** The six small faults it left are fixed after the merge (D-246).
- **Its fifth round, on those fixes, found nine more small faults;** all are fixed with them, and counts that wait for a signal now survive a dropped page (D-246).
  The one to remember: a browser sends `selectionchange` to the input, and React 18 hears only the document's, so it told of a moved caret at the next key. A test
  that sends the event to the document hides that.
- **Its sixth round found thirteen more, none of which blocks the merge;** all are fixed too (D-246). The one to remember: a lock that is let go and asked for again is free in
  between.

## Left open

- No note to sign for returns. No list of counts by project. No note per counted line.
- Counts other people save appear on the sheet only after a reload, or when two saves clash.
- While ten entries wait for one locked item they hold every database connection, and other requests answer `SERVER_BUSY` for some seconds. It needs a large
  count or import on a busy item. To think about: a limit on how many requests of one company may wait at once.
- To try on a real iPhone: the first tap in a count box selects its number, its handles move the caret, counts typed in flight mode are there again after the app was
  closed, and the keyboard stays up when a picked item leads to its quantity.
- The list of issues a return is charged to writes the block and the element side by side without keeping their directions apart.
- The news card still names M37: change `LATEST_NEWS` and `news.message` with the release.
- After the release: move the upgrade fixture to it, and bring the manuals up to date.
- Not built, as the owner has not asked: delivery-note photos, barcodes, stock alerts by email or WhatsApp, a storekeeper on several projects, bulk item
  changes from Excel, purchase orders, batches.
