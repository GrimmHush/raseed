-- Rollback: nothing to undo; the previous release never writes the added value. To restore the old list anyway, first delete the sync_commands rows of type TRANSFER_RECEIVE_REST, then re-add the constraint without it.
-- M38 (D-239): receiving the rest of a short transfer goes through the sync command ledger as type TRANSFER_RECEIVE_REST,
-- so sync_commands."type" must accept it. The constraint keeps its name and list; one value is added. The offline
-- /sync/commands endpoint still refuses the type (syncCommandTypeSchema is unchanged). Expand-only.
-- Large table: sync_commands is read once to check the new list, with no rewrite. NOT VALID and then VALIDATE in this one transaction would hold the same lock for as long.
SET TIME ZONE 'UTC';

ALTER TABLE "sync_commands" DROP CONSTRAINT "sync_commands_type_known";
ALTER TABLE "sync_commands" ADD CONSTRAINT "sync_commands_type_known"
  CHECK ("type" IN ('RECEIPT', 'ISSUE', 'RETURN_FROM_SITE', 'RETURN_TO_SUPPLIER', 'ADJUSTMENT', 'OPENING_BALANCE', 'TRANSFER_RECEIVE', 'TRANSFER_DISPATCH', 'TRANSFER_RECEIVE_REST'));
