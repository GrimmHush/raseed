-- Ruling R7: the 24h edit window runs from a movement's FIRST entry, not from its latest
-- correction. A correction's replacement is inserted with editWindowFrom = the replaced row's
-- (editWindowFrom ?? createdAt); actionsFor measures from (editWindowFrom ?? createdAt).
--
-- Additive and nullable: existing rows keep NULL and their window still runs from createdAt.
-- Insert-only on purpose: the table-level INSERT the app role already holds covers the new
-- column, and it is deliberately NOT added to the column-level UPDATE grant on "movements"
-- (unitCost, totalValue, unitPrice, pricePending, voided, sourceUnitCost) -- a writable window
-- start would let the app reopen a closed window.

-- AlterTable
ALTER TABLE "movements" ADD COLUMN     "editWindowFrom" TIMESTAMP(3);
