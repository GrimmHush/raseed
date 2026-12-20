-- Rollback: ALTER TABLE "company_activity_weeks" DROP COLUMN "syncApplied", DROP COLUMN "syncRejected";
-- M26 (D-197): offline-queue commands the server applied and refused, per company per week, written by /sync/commands.
-- Counts only. Table-level grants and the tenant_isolation policy cover the new columns.
ALTER TABLE "company_activity_weeks"
  ADD COLUMN "syncApplied" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "syncRejected" INTEGER NOT NULL DEFAULT 0;
