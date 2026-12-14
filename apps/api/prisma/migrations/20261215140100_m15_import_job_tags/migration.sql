-- M15 Task 4 (C23, C24, A3; audit-14 headline 1, T-14a): every row an import writes carries its job's id, and a job
-- can be marked REVERSED. Task 5 builds the undo on this: it voids the imported movements, deletes the imported items,
-- categories and plan lines, and deletes the imported assets never assigned.
--
-- The DDL is `prisma migrate diff`'s; the grants, the CHECKs and the trigger are hand SQL.

-- The pattern every M15 migration copies (C2, D-119); nothing below depends on the session zone.
SET TIME ZONE 'UTC';

-- AlterTable
ALTER TABLE "assets" ADD COLUMN     "importJobId" UUID;

-- AlterTable
ALTER TABLE "categories" ADD COLUMN     "importJobId" UUID;

-- AlterTable
ALTER TABLE "import_jobs" ADD COLUMN     "reversedAt" TIMESTAMP(3),
ADD COLUMN     "reversedById" UUID;

-- AlterTable
ALTER TABLE "items" ADD COLUMN     "importJobId" UUID;

-- AlterTable
ALTER TABLE "movements" ADD COLUMN     "importJobId" UUID;

-- AlterTable
ALTER TABLE "plan_lines" ADD COLUMN     "importJobId" UUID;

-- CreateIndex
CREATE INDEX "assets_companyId_importJobId_idx" ON "assets"("companyId", "importJobId");

-- CreateIndex
CREATE INDEX "categories_companyId_importJobId_idx" ON "categories"("companyId", "importJobId");

-- CreateIndex
CREATE INDEX "items_companyId_importJobId_idx" ON "items"("companyId", "importJobId");

-- CreateIndex
CREATE INDEX "movements_companyId_importJobId_idx" ON "movements"("companyId", "importJobId");

-- CreateIndex
CREATE INDEX "plan_lines_companyId_importJobId_idx" ON "plan_lines"("companyId", "importJobId");

-- AddForeignKey (composite per D-014: a row can name only its own company's job)
ALTER TABLE "categories" ADD CONSTRAINT "categories_companyId_importJobId_fkey" FOREIGN KEY ("companyId", "importJobId") REFERENCES "import_jobs"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_companyId_importJobId_fkey" FOREIGN KEY ("companyId", "importJobId") REFERENCES "import_jobs"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_companyId_importJobId_fkey" FOREIGN KEY ("companyId", "importJobId") REFERENCES "import_jobs"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_lines" ADD CONSTRAINT "plan_lines_companyId_importJobId_fkey" FOREIGN KEY ("companyId", "importJobId") REFERENCES "import_jobs"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_companyId_importJobId_fkey" FOREIGN KEY ("companyId", "importJobId") REFERENCES "import_jobs"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_companyId_reversedById_fkey" FOREIGN KEY ("companyId", "reversedById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- import_jobs: the reversal is an outcome column like the commit's (D-039's column grant), and a REVERSED job keeps
-- its commit stamp. Replaces m4b's import_jobs_committed_iff_status.
-- ---------------------------------------------------------------------------
GRANT UPDATE ("reversedAt", "reversedById") ON "import_jobs" TO "raseed_app";

ALTER TABLE "import_jobs" DROP CONSTRAINT "import_jobs_committed_iff_status";
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_committed_iff_status"
  CHECK (("status" IN ('COMMITTED', 'REVERSED')) = ("committedAt" IS NOT NULL AND "committedById" IS NOT NULL));
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_reversed_iff_status"
  CHECK (("status" = 'REVERSED') = ("reversedAt" IS NOT NULL AND "reversedById" IS NOT NULL));

-- ---------------------------------------------------------------------------
-- "importJobId" is written once, at insert (C24). On movements, assets and plan_lines the app role's column UPDATE
-- grants do not include it, so the grant refuses first. items and categories hold table-level UPDATE
-- (m1_catalog_movements), so only a trigger can refuse it there; it is on all five, so the rule does not rest on the
-- grants alone. It binds every role, the owner and a superuser included (a trigger is not a grant).
--
-- `UPDATE OF "importJobId"`: it fires only when a statement names the column, so the replay's unitCost/totalValue
-- writes, Task 3's value trigger (BEFORE UPDATE OF "voided", "pricePending", "unitPrice") and an import undo's void or
-- delete never reach it. IS DISTINCT FROM: writing the tag back unchanged changes nothing and is let through.
-- SECURITY INVOKER (the default, written out): it reads nothing but OLD and NEW. SQLSTATE P0001 (raise_exception).
-- ---------------------------------------------------------------------------
CREATE FUNCTION "import_job_id_fixed"() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER AS $$
BEGIN
  IF NEW."importJobId" IS DISTINCT FROM OLD."importJobId" THEN
    RAISE EXCEPTION '%."importJobId" is set once, at insert: it cannot be changed (C24)', TG_TABLE_NAME
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "movements_import_job_id_fixed" BEFORE UPDATE OF "importJobId" ON "movements"
  FOR EACH ROW EXECUTE FUNCTION "import_job_id_fixed"();
CREATE TRIGGER "items_import_job_id_fixed" BEFORE UPDATE OF "importJobId" ON "items"
  FOR EACH ROW EXECUTE FUNCTION "import_job_id_fixed"();
CREATE TRIGGER "categories_import_job_id_fixed" BEFORE UPDATE OF "importJobId" ON "categories"
  FOR EACH ROW EXECUTE FUNCTION "import_job_id_fixed"();
CREATE TRIGGER "assets_import_job_id_fixed" BEFORE UPDATE OF "importJobId" ON "assets"
  FOR EACH ROW EXECUTE FUNCTION "import_job_id_fixed"();
CREATE TRIGGER "plan_lines_import_job_id_fixed" BEFORE UPDATE OF "importJobId" ON "plan_lines"
  FOR EACH ROW EXECUTE FUNCTION "import_job_id_fixed"();

-- ---------------------------------------------------------------------------
-- assets: DELETE for an asset import's undo (C23). RLS (tenant_isolation, FOR ALL) keeps it to the company's own
-- rows; asset_assignments' foreign key (NO ACTION) refuses the delete of any asset ever assigned, open or returned,
-- so an asset with a history is still only deactivated.
-- ---------------------------------------------------------------------------
GRANT DELETE ON "assets" TO "raseed_app";
