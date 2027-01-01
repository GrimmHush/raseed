-- Rollback: DROP INDEX IF EXISTS "movements_companyId_occurredAt_createdAt_id_idx", "movements_companyId_projectId_occurredAt_createdAt_id_idx" (nothing depends on them).
-- M38 (D-241): the order of GET /movements, newest first, for the whole company and for one project. The existing
-- indexes lead with the item, so without these every page would read and sort all the movements in scope. Expand-only.
--
-- Large table: pilot size (1,983 rows in production when last counted, 2026-12-19, M24), so each build blocks writes for a fraction of a second.
-- IF NOT EXISTS makes both a no-op where an operator built them first with CONCURRENTLY (docs/OPERATIONS.md section 4);
-- count the rows before the release, and do that if the table has grown large.
CREATE INDEX IF NOT EXISTS "movements_companyId_occurredAt_createdAt_id_idx" ON "movements"("companyId", "occurredAt", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "movements_companyId_projectId_occurredAt_createdAt_id_idx" ON "movements"("companyId", "projectId", "occurredAt", "createdAt", "id");
