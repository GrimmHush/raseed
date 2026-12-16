# Runbook: a valuation replay fails or an item's numbers look wrong

Every write that adds or voids a movement recomputes that item's ledger in the same transaction
(`apps/api/src/valuation/valuation.service.ts`; replay is a pure function in `replay.ts`). A failure rolls
the whole request back, so the ledger never holds a half-valued state.

**Symptoms:** a save answers 500 `INTERNAL`; a Sentry issue from `valuation`; a saved movement answers
409 `INSUFFICIENT_STOCK` that the user disputes; an item card total that disagrees with a report.

1. **Find it.** The user's Request ID, or search the logs for the item. The log line has `reqId`, `route`,
   `companyId`, `userId` and, on a 5xx, the `err` object. Open the Sentry issue for the same `reqId` tag.
2. **`INTERNAL` after many replays.** The recompute cascades to later ledgers (transfers) and stops at a
   per-ledger bound rather than loop; it throws `INTERNAL` and rolls back. This points at a data problem (an
   unexpected chain of dependent ledgers), not at load. Capture the project and item ids from the issue.
3. **A disputed `INSUFFICIENT_STOCK`.** The save is checked against the balance at the movement's own date
   (back-dated entries are checked at that date). Open the item card for the item, check the ledger around
   the date. If the ledger is right, explain it to the user; if not, find the movement that is wrong.
4. **A bad entry is fixed by a void, never an UPDATE.** The ledger is append-only: `raseed_app` may UPDATE only six
   `movements` columns, by column grant: `unitCost`, `totalValue`, `unitPrice`, `pricePending`, `voided` and
   `sourceUnitCost`. The trigger `movements_value_rules` refuses an un-void for every role (D-120;
   `test/append-only.e2e-spec.ts`). Void the wrong movement from the app (by a role allowed to void) and record the correct one; the replay then reprices.
   The column grants bind `raseed_app` only. `raseed_owner` owns the tables and is not stopped by them; only the
   trigger `movements_value_rules` still binds it. So do not edit rows as `raseed_owner` either. Many voids by mistake: `docs/runbooks/mass-void.md`.
5. **Valuation state looks stale** (after a bulk SQL insert, a restore merge, or a hand-edited `item_balances`;
   the app does none of these): recompute it with the CLI, dry run first. It replays each ledger with the app's own
   `ValuationService` and compares the result with the stored `item_balances` row:

   ```
   railway ssh --service api -- node dist/scripts/valuation-recompute.js --company <companyId> [--item <itemId>]
   railway ssh --service api -- node dist/scripts/valuation-recompute.js --company <companyId> [--item <itemId>] --execute
   ```

   The dry run lists each drifted ledger (item id, project id, stored vs replayed quantity, value and average cost)
   and a total, and writes nothing. `--execute` recomputes the drifted ledgers, one item per transaction, under the
   same item lock a movement save takes, so it cannot race a live save; it prints the count. Run it again: it must
   report 0 drifted. Run it off-hours: the first replay of a large unvalued ledger takes about 9.4 s for 10,000
   rows (`docs/OPERATIONS.md` section 7), and `--execute` holds each item's lock for the length of that item's
   recompute (up to 5 minutes before it gives up), so a save on that item waits: run it off-hours. Without the CLI, one real movement save on the item does the same.
6. **Not resolved.** Restore the database into a side database (`docs/runbooks/restore.md` B), reproduce on
   the copy, and keep production untouched. Report to the developer with the company id, item id and the
   Sentry link. Never paste customer data into the report.
