# Runbook: many movements were voided by mistake, or an import was a mistake

There is no tool for this (Ruling M16-m). A void cannot be undone: the database trigger `movements_value_rules`
refuses `voided` true to false for every role, superuser included (D-120), and a VOID row cannot itself be voided
(D-020). Nothing is lost, though: the voided original stays in the ledger with `voided = true`, and every void has a
`MOVEMENT_VOIDED` audit row. Recovery is to **enter the movements again** through the app. Do not restore a backup
for this, and do not run SQL against `movements`.

A mass void happens in two ways only: many single `POST /movements/:id/void` calls (one request each), or an import
undo (D-121). Check which first.

## A. A bad import (undo it)

`Imports`, the job, **Undo import** (STORES_MANAGER only; `POST /imports/:id/undo`). It refuses, with the reason, when:
- the job was committed more than 7 days ago, or before the M15 import tags existed (`IMPORT_UNDO_EXPIRED`);
- anything built on the import would go negative, or any imported row was edited since.

Outside those limits, void the wrong movements one by one, or enter the correcting movements by hand.
Never edit ledger rows as `raseed_owner`: the column grants bind `raseed_app` only, and the owner owns the tables, so only
the trigger `movements_value_rules` stops it (`docs/runbooks/replay-failure.md` step 4).
**Undoing an undo:** a reversed job does not block importing the same file again (D-121), so upload the same file again.

## B. Movements voided by mistake (re-enter them)

1. **Find the voids.** In the app, the audit report filtered to `MOVEMENT_VOIDED`, the user and the time window.
   Each row has the voided movement's id as its entity id, the user, the time, the reason, and the movement as it was
   (`before`). Or, as `raseed_owner` on a copy of production (a restored side database, `docs/runbooks/restore.md`
   B), never on production by hand:

   ```sql
   BEGIN READ ONLY;
   SET LOCAL app.current_company_id = '<companyId>';
   SELECT "at", "actorId", "entityId" AS "voidedMovementId", "after"->>'reason' AS reason, "before"
     FROM audit_logs
    WHERE action = 'MOVEMENT_VOIDED' AND "at" >= '<from>' AND "at" < '<to>' AND "actorId" = '<userId>'
    ORDER BY "at";
   ROLLBACK;
   ```
2. **List the originals** (the same ids) from `movements`: type, project, item, `qty`, `unitPrice`, `occurredAt`.
   Leave out any whose replacement is live (`replacesMovementId` points at it from a newer row: that void was a
   correction, not a mistake), and any `type = 'VOID'` row.
3. **Re-enter each one through the app**, in `occurredAt` order, with its original date as the movement date and a
   reason naming the incident. A STORES_MANAGER is not limited by the back-date window. The save re-checks stock
   (D-016) and the ledger reprices itself.
   - A transfer cannot be voided, only cancelled; re-do it as a new transfer.
   - A RETURN_FROM_SITE whose issue was voided: re-enter the issue first, then the return.
   - A price-pending receipt comes back price-pending; set its price afterwards.
4. **Check.** The item cards show the quantities you expect, and the ledger reconciliation job reports nothing for
   the company (`docs/runbooks/monitoring.md`). If an item's numbers look wrong,
   `docs/runbooks/replay-failure.md` step 5.
5. **Write down** the incident: who, when, how many movements, and which copy of the data you compared against.
