-- M15 Task 12 (O8, A2, P-f; D-128): stale saves. Items, categories, company settings, project settings and per-project
-- item minimums carry an edit version. A save that names a version is written only while the row still has it
-- (UPDATE ... WHERE "version" = $expected) and bumps it; otherwise the API answers 409 STALE_WRITE. A save without one
-- (an older client, A2) is written as before and still bumps it.
--
-- A dedicated column, not "updatedAt" (P-f): invoice numbering bumps companies."updatedAt" and the extra-seat payment
-- effect bumps projects."updatedAt", and neither may make a settings save stale. Only the covered save paths write
-- "version"; there is deliberately no trigger.
--
-- Grants: categories, companies, items and projects carry table-level UPDATE for raseed_app, which covers the new
-- column. project_item_settings has a column-level UPDATE ("minQty") only (m3a_plans_assets_alerts), so "version"
-- joins it. raseed_auth (INSERT on companies) and raseed_platform (SELECT on companies) need nothing new.
--
-- The DDL is `prisma migrate diff`'s; the project_item_settings backfill and the grant are hand SQL.

-- The pattern every M15 migration copies (C2, D-119); nothing below depends on the session zone.
SET TIME ZONE 'UTC';

-- AlterTable
ALTER TABLE "categories" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "items" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
-- An absent override reads as version 0 and the service's insert writes 1, so a row that exists is at least 1. The
-- overrides already stored are given 1 by the column default as it is added (DDL fills every row; no UPDATE, so FORCE
-- ROW LEVEL SECURITY does not hide them), then the default drops to 0 like the other four tables.
ALTER TABLE "project_item_settings" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "project_item_settings" ALTER COLUMN "version" SET DEFAULT 0;

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- The service bumps the version with the minimum; raseed_app's UPDATE on this table is per column.
GRANT UPDATE ("version") ON "project_item_settings" TO "raseed_app";
