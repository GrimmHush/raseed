-- M15 Task 10 (C11, A2; D-126): an online transfer dispatch goes through the sync command ledger as type
-- TRANSFER_DISPATCH, so sync_commands."type" must accept it. The constraint keeps its name and list; one value is added.
-- The offline /sync/commands endpoint still refuses the type (syncCommandTypeSchema is unchanged). The m5 migration is not edited.
SET TIME ZONE 'UTC';

ALTER TABLE "sync_commands" DROP CONSTRAINT "sync_commands_type_known";
ALTER TABLE "sync_commands" ADD CONSTRAINT "sync_commands_type_known"
  CHECK ("type" IN ('RECEIPT', 'ISSUE', 'RETURN_FROM_SITE', 'RETURN_TO_SUPPLIER', 'ADJUSTMENT', 'OPENING_BALANCE', 'TRANSFER_RECEIVE', 'TRANSFER_DISPATCH'));
