-- M3a: the company timezone and alert settings (D-024), project block/floor/element lists,
-- plan lines, per-project minimums, assets and their assignments, and ISSUE edit requests
-- (no movement until approved). Every tenant reference is composite on (companyId, id)
-- (D-014); optional ones are ON DELETE NO ACTION, as in 20261108130000_m1_tenant_composite_fks.
-- Existing companies take the defaults: Africa/Nairobi, 30 and 3 days.

-- CreateEnum
CREATE TYPE "ProjectListKind" AS ENUM ('BLOCK', 'FLOOR', 'ELEMENT');

-- CreateEnum
CREATE TYPE "AssetCondition" AS ENUM ('GOOD', 'NEEDS_MAINTENANCE', 'DAMAGED', 'LOST');


-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "expiryAlertDays" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "timezone" VARCHAR(64) NOT NULL DEFAULT 'Africa/Nairobi',
ADD COLUMN     "transferOverdueDays" INTEGER NOT NULL DEFAULT 3;

-- AlterTable
ALTER TABLE "edit_requests" ALTER COLUMN "movementId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "project_list_entries" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "kind" "ProjectListKind" NOT NULL,
    "value" VARCHAR(100) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_list_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plan_lines" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "block" VARCHAR(100),
    "element" VARCHAR(100),
    "plannedQty" DECIMAL(18,3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plan_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_item_settings" (
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "minQty" DECIMAL(18,3),

    CONSTRAINT "project_item_settings_pkey" PRIMARY KEY ("projectId","itemId")
);

-- CreateTable
CREATE TABLE "assets" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "category" VARCHAR(80),
    "unitPrice" DECIMAL(18,4) NOT NULL,
    "totalQty" INTEGER NOT NULL,
    "notes" VARCHAR(1000),
    "serialNumbers" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_assignments" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "qty" INTEGER NOT NULL,
    "projectId" UUID,
    "personName" VARCHAR(120),
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "expectedReturn" DATE,
    "returnedAt" TIMESTAMP(3),
    "condition" "AssetCondition",
    "notes" VARCHAR(1000),
    "issuedById" UUID NOT NULL,
    "returnedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "project_list_entries_companyId_projectId_kind_idx" ON "project_list_entries"("companyId", "projectId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "project_list_entries_companyId_id_key" ON "project_list_entries"("companyId", "id");

-- CreateIndex
CREATE INDEX "plan_lines_companyId_projectId_itemId_idx" ON "plan_lines"("companyId", "projectId", "itemId");

-- CreateIndex
CREATE UNIQUE INDEX "plan_lines_companyId_id_key" ON "plan_lines"("companyId", "id");

-- CreateIndex
CREATE INDEX "project_item_settings_companyId_idx" ON "project_item_settings"("companyId");

-- CreateIndex
CREATE INDEX "assets_companyId_active_idx" ON "assets"("companyId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "assets_companyId_id_key" ON "assets"("companyId", "id");

-- CreateIndex
CREATE INDEX "asset_assignments_companyId_assetId_returnedAt_idx" ON "asset_assignments"("companyId", "assetId", "returnedAt");

-- CreateIndex
CREATE INDEX "asset_assignments_companyId_projectId_idx" ON "asset_assignments"("companyId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "asset_assignments_companyId_id_key" ON "asset_assignments"("companyId", "id");

-- AddForeignKey
ALTER TABLE "project_list_entries" ADD CONSTRAINT "project_list_entries_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_list_entries" ADD CONSTRAINT "project_list_entries_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "projects"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_lines" ADD CONSTRAINT "plan_lines_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_lines" ADD CONSTRAINT "plan_lines_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "projects"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_lines" ADD CONSTRAINT "plan_lines_companyId_itemId_fkey" FOREIGN KEY ("companyId", "itemId") REFERENCES "items"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_item_settings" ADD CONSTRAINT "project_item_settings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_item_settings" ADD CONSTRAINT "project_item_settings_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "projects"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_item_settings" ADD CONSTRAINT "project_item_settings_companyId_itemId_fkey" FOREIGN KEY ("companyId", "itemId") REFERENCES "items"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_companyId_assetId_fkey" FOREIGN KEY ("companyId", "assetId") REFERENCES "assets"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "projects"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_companyId_issuedById_fkey" FOREIGN KEY ("companyId", "issuedById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_companyId_returnedById_fkey" FOREIGN KEY ("companyId", "returnedById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;



-- ---------------------------------------------------------------------------
-- Row Level Security, following 20261107054430_m0_rls (HANDOVER section 13).
-- No auth_bootstrap policy on any of these: nothing pre-authentication touches them.
-- ---------------------------------------------------------------------------

ALTER TABLE "project_list_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_list_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "project_list_entries"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

ALTER TABLE "plan_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "plan_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "plan_lines"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

ALTER TABLE "project_item_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_item_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "project_item_settings"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

ALTER TABLE "assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "assets" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "assets"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

ALTER TABLE "asset_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset_assignments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "asset_assignments"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- Grants, least privilege per table:
--   project_list_entries   added and removed, never renamed: a value is what movements were
--                          tagged with, so a rename would silently retag history.
--   plan_lines             only the planned quantity changes; the line is otherwise deleted
--                          and re-added.
--   project_item_settings  only the minimum changes.
--   assets                 edited freely except identity; deactivated, never deleted.
--   asset_assignments      closed by its return, never deleted.
--
-- The REVOKE is load-bearing and MUST come first, as in m2_corrections_transfers: `ALTER
-- DEFAULT PRIVILEGES` in docker/init-db.sql already granted table-level UPDATE and DELETE on
-- every new table to raseed_app, and a column-level GRANT on top of a table-level one
-- restricts nothing.
-- ---------------------------------------------------------------------------
REVOKE UPDATE, DELETE ON "project_list_entries", "plan_lines", "project_item_settings", "assets", "asset_assignments"
  FROM "raseed_app";

GRANT SELECT, INSERT, DELETE ON "project_list_entries" TO "raseed_app";

GRANT SELECT, INSERT, DELETE ON "plan_lines" TO "raseed_app";
GRANT UPDATE ("plannedQty", "updatedAt") ON "plan_lines" TO "raseed_app";

GRANT SELECT, INSERT, DELETE ON "project_item_settings" TO "raseed_app";
GRANT UPDATE ("minQty") ON "project_item_settings" TO "raseed_app";

GRANT SELECT, INSERT ON "assets" TO "raseed_app";
GRANT UPDATE ("name", "category", "unitPrice", "totalQty", "notes", "serialNumbers", "active", "createdAt", "updatedAt")
  ON "assets" TO "raseed_app";

GRANT SELECT, INSERT ON "asset_assignments" TO "raseed_app";
GRANT UPDATE ("returnedAt", "condition", "returnedById", "notes") ON "asset_assignments" TO "raseed_app";

-- ---------------------------------------------------------------------------
-- Invariants the app role cannot repair once written.
-- ---------------------------------------------------------------------------
ALTER TABLE "plan_lines" ADD CONSTRAINT "plan_lines_planned_positive"
  CHECK ("plannedQty" > 0);
ALTER TABLE "assets" ADD CONSTRAINT "assets_total_qty_non_negative"
  CHECK ("totalQty" >= 0);
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_qty_positive"
  CHECK ("qty" > 0);
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_target_required"
  CHECK ("projectId" IS NOT NULL OR "personName" IS NOT NULL);
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_return_consistent"
  CHECK (("returnedAt" IS NULL) = ("condition" IS NULL));
-- An ISSUE request names no movement (the issue is written on approval); every other kind names
-- one. Existing rows are all VOID or CORRECT with a movement, so this holds for them. The partial
-- unique index edit_requests_one_pending stays: NULL movement ids are distinct in it, so pending
-- ISSUE requests never collide with each other.
ALTER TABLE "edit_requests" ADD CONSTRAINT "edit_requests_issue_without_movement"
  CHECK (("kind" = 'ISSUE') = ("movementId" IS NULL));

-- Unique ignoring case: "Block A" and "block a" are one block. Prisma cannot express an
-- expression index, so it exists only here.
CREATE UNIQUE INDEX "project_list_entries_unique" ON "project_list_entries" ("projectId", "kind", lower("value"));
-- A missing block or element counts as one value, so two lines for the same item with no block
-- and no element are duplicates (plain NULLs would be distinct and let both in).
CREATE UNIQUE INDEX "plan_lines_unique" ON "plan_lines" ("projectId", "itemId", coalesce("block", ''), coalesce("element", ''));

-- ---------------------------------------------------------------------------
-- raseed_auth holds nothing on the new tables. The same role-independent aclexplode() form as
-- m2_corrections_transfers: table- and column-level ACLs both.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  offenders text;
BEGIN
  SELECT string_agg(DISTINCT holder, ', ') INTO offenders FROM (
    SELECT c.relname::text AS holder
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE n.nspname = 'public'
      AND c.relname IN ('project_list_entries', 'plan_lines', 'project_item_settings', 'assets', 'asset_assignments')
      AND a.grantee = 'raseed_auth'::regrole
    UNION ALL
    SELECT c.relname::text || '.' || t.attname::text
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute t ON t.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE n.nspname = 'public'
      AND c.relname IN ('project_list_entries', 'plan_lines', 'project_item_settings', 'assets', 'asset_assignments')
      AND a.grantee = 'raseed_auth'::regrole
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'raseed_auth must hold no privilege on the M3a tables, but holds one on: %', offenders;
  END IF;
END $$;
