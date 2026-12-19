-- Rollback: forward-fix only; to undo, a new migration runs DROP INDEX IF EXISTS on the two indexes (nothing reads them but GET /search, which works without them).
--
-- M23-b (D-192 ruling 3, D-193): the indexes behind the document-number prefix match of global search.
--
-- Plain, not CREATE INDEX CONCURRENTLY, for the m13 reason: at pilot size transfers and movements are small enough
-- that the write lock is brief. docs/OPERATIONS.md section 4 stays the rule once movements is large. IF NOT EXISTS
-- makes each statement a no-op where an operator already built the index by hand with CONCURRENTLY.
--
-- text_pattern_ops, because the database's collation is not C: a plain btree cannot serve lower("docNo") LIKE 'abc%'.
-- Partial, because most movements carry no document number. The search queries repeat "docNo" IS NOT NULL so the
-- planner can use them. SQL only: Prisma cannot model an expression or partial index, and migrate diff ignores
-- them (as it does movements_companyId_occurredAt_issue_idx), so the drift check stays clean.
CREATE INDEX IF NOT EXISTS "transfers_companyId_docNo_search_idx" ON "transfers"("companyId", lower("docNo") text_pattern_ops)
  WHERE "docNo" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "movements_companyId_docNo_search_idx" ON "movements"("companyId", lower("docNo") text_pattern_ops)
  WHERE "docNo" IS NOT NULL;
