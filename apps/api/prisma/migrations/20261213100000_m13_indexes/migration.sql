-- M13 Task 3: the indexes the M13 EXPLAIN run justifies (out/perf/m13, Ruling M13-c).
--
-- A plain migration, not CREATE INDEX CONCURRENTLY: at pilot size movements is small enough that the write
-- lock is brief. docs/OPERATIONS.md section 4 stays the rule once movements is large. IF NOT EXISTS makes each
-- statement a no-op where an operator already built the index by hand with CONCURRENTLY.

-- The createdBy and editRequest foreign keys (companyId, createdById) -> users and (companyId, editRequestId)
-- -> edit_requests are NoAction: without these, deleting a user or an edit request scans movements.
-- Both are in schema.prisma.
CREATE INDEX IF NOT EXISTS "movements_companyId_createdById_idx" ON "movements"("companyId", "createdById");

CREATE INDEX IF NOT EXISTS "movements_companyId_editRequestId_idx" ON "movements"("companyId", "editRequestId");

-- Issues by time: the dashboard's issued-by-item read, the CONSUMPTION report's ISSUE branch and the
-- /sync/reference recent-issues read all filter companyId + type = 'ISSUE' + NOT voided + an occurredAt range.
-- Partial, so it holds only live issues. SQL only: Prisma cannot model a partial index, and migrate diff ignores
-- it (as it does edit_requests_one_pending), so the drift check stays clean.
CREATE INDEX IF NOT EXISTS "movements_companyId_occurredAt_issue_idx" ON "movements"("companyId", "occurredAt")
  WHERE "type" = 'ISSUE' AND NOT "voided";
