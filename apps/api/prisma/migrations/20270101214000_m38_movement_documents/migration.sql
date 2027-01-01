-- Rollback: drop the index and the column. Keep the wider CHECK while any sync_commands row has one of the two new types. The previous release neither reads nor writes either.
-- M38 (D-240): several items on one receipt or issue. The lines share a "documentId", and the sync ledger records the
-- entry under its own two types. Expand-only.
-- Large table: both tables are still small, so the plain CREATE INDEX on movements and the re-checked CHECK on sync_commands take milliseconds.
SET TIME ZONE 'UTC';

-- AlterTable. raseed_app's UPDATE on movements is granted column by column, and this column is in no grant: insert-only.
ALTER TABLE "movements" ADD COLUMN     "documentId" UUID;

-- CreateIndex
CREATE INDEX "movements_companyId_documentId_idx" ON "movements"("companyId", "documentId");

-- The constraint keeps its name and its list; two values are added.
ALTER TABLE "sync_commands" DROP CONSTRAINT "sync_commands_type_known";
ALTER TABLE "sync_commands" ADD CONSTRAINT "sync_commands_type_known"
  CHECK ("type" IN ('RECEIPT', 'ISSUE', 'RETURN_FROM_SITE', 'RETURN_TO_SUPPLIER', 'ADJUSTMENT', 'OPENING_BALANCE', 'TRANSFER_RECEIVE', 'TRANSFER_DISPATCH', 'TRANSFER_RECEIVE_REST', 'RECEIPT_LINES', 'ISSUE_LINES'));
