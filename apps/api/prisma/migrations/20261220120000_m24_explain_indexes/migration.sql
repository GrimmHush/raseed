-- Rollback: forward-fix only; DROP INDEX IF EXISTS "movements_companyId_expiryDate_receipt_idx", "movements_companyId_occurredAt_return_idx", "movements_companyId_projectId_itemId_void_idx" (nothing depends on them).
--
-- M24 Task 8 (D-105's rule, D-195): the indexes the M24 EXPLAIN run justifies. Every GET route's statements were
-- explained as raseed_app with the tenant GUC set, on the large tenant with two years of history and addBreadth's
-- transfers, VOIDs and returns (apps/api/test/perf/load.e2e-spec.ts, out/perf/m24/, git-ignored). Each index below
-- removed a Seq Scan on movements, or a filter over 1,000 rows, when it was built inside a rolled-back transaction on the
-- local test database and the captured statement explained again. The plans that no index fixes are listed in the
-- Task 8 commit message.
--
-- Plain CREATE INDEX, not CONCURRENTLY, for the m13 reason: production movements held 1,983 rows on 2026-12-19, so each
-- build is a fraction of a second. docs/OPERATIONS.md section 4 says to build by hand with CONCURRENTLY once movements is
-- large. IF NOT EXISTS makes each statement a no-op where an operator already built the index that way.
--
-- All three are partial, so each holds a small share of movements and costs a write only on the rows it holds. SQL only:
-- Prisma cannot model a partial index, and migrate diff ignores them (as it does movements_companyId_occurredAt_issue_idx),
-- so the drift check stays clean; schema.prisma lists them in a comment on Movement.

-- The expiry alert (AlertsService, the dashboard's alerts-expiry read): live receipts with an expiry date up to a day.
-- Before, a Seq Scan on movements removing 50,554 rows; with it, an index scan of the 1,402 dated receipts.
CREATE INDEX IF NOT EXISTS "movements_companyId_expiryDate_receipt_idx" ON "movements"("companyId", "expiryDate")
  WHERE "type" = 'RECEIPT' AND NOT "voided" AND "expiryDate" IS NOT NULL;

-- Returns by time: the CONSUMPTION report's RETURN_FROM_SITE branch, the counterpart of the ISSUE partial index.
-- Before, a Seq Scan on movements removing 51,956 rows; with it, a bitmap index scan.
CREATE INDEX IF NOT EXISTS "movements_companyId_occurredAt_return_idx" ON "movements"("companyId", "occurredAt")
  WHERE "type" IN ('RETURN_FROM_SITE', 'RETURN_TO_SUPPLIER') AND NOT "voided";

-- A ledger's VOIDs: the item card's readSegments statement looks up which rows a live VOID reverses. Before, a bitmap
-- scan of the item's rows removing 10,000 of them on the 10,000-row ledger; with it, an index scan of the ledger's VOIDs.
CREATE INDEX IF NOT EXISTS "movements_companyId_projectId_itemId_void_idx" ON "movements"("companyId", "projectId", "itemId")
  WHERE "type" = 'VOID';
