-- M4a: company-defined custom field definitions (D-035). Deactivated, never deleted; key, type and
-- entity are immutable. Tenant reference is composite per D-014 (the company FK, as for assets).

-- CreateEnum
CREATE TYPE "CustomFieldEntity" AS ENUM ('ITEM', 'MOVEMENT');

-- CreateEnum
CREATE TYPE "CustomFieldType" AS ENUM ('TEXT', 'NUMBER', 'DATE', 'SELECT');

-- CreateTable
CREATE TABLE "field_definitions" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "entity" "CustomFieldEntity" NOT NULL,
    "key" VARCHAR(40) NOT NULL,
    "labelEn" VARCHAR(100),
    "labelAr" VARCHAR(100),
    "type" "CustomFieldType" NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "options" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "field_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "field_definitions_companyId_entity_key_key" ON "field_definitions"("companyId", "entity", "key");

-- CreateIndex
CREATE UNIQUE INDEX "field_definitions_companyId_id_key" ON "field_definitions"("companyId", "id");

-- AddForeignKey
ALTER TABLE "field_definitions" ADD CONSTRAINT "field_definitions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- ---------------------------------------------------------------------------
-- Row Level Security, following 20261107054430_m0_rls. No auth_bootstrap policy.
-- ---------------------------------------------------------------------------
ALTER TABLE "field_definitions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "field_definitions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "field_definitions"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- Grants: no DELETE (a definition is deactivated so stored values keep their meaning), and
-- column UPDATE on the editable columns only (never key, type, entity). The REVOKE comes first
-- because docker/init-db.sql's default privileges already grant table-level UPDATE and DELETE.
-- ---------------------------------------------------------------------------
REVOKE UPDATE, DELETE ON "field_definitions" FROM "raseed_app";
GRANT SELECT, INSERT ON "field_definitions" TO "raseed_app";
GRANT UPDATE ("labelEn", "labelAr", "required", "options", "active", "sortOrder", "updatedAt")
  ON "field_definitions" TO "raseed_app";

-- Invariants the app role cannot repair once written.
ALTER TABLE "field_definitions" ADD CONSTRAINT "field_definitions_has_label"
  CHECK ("labelEn" IS NOT NULL OR "labelAr" IS NOT NULL);
ALTER TABLE "field_definitions" ADD CONSTRAINT "field_definitions_options_by_type"
  CHECK (("type" = 'SELECT' AND cardinality("options") BETWEEN 1 AND 50) OR ("type" <> 'SELECT' AND cardinality("options") = 0));

-- ---------------------------------------------------------------------------
-- raseed_auth holds nothing on the new table (table- and column-level ACLs).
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
      AND c.relname IN ('field_definitions')
      AND a.grantee = 'raseed_auth'::regrole
    UNION ALL
    SELECT c.relname::text || '.' || t.attname::text
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute t ON t.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE n.nspname = 'public'
      AND c.relname IN ('field_definitions')
      AND a.grantee = 'raseed_auth'::regrole
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'raseed_auth must hold no privilege on the M4a tables, but holds one on: %', offenders;
  END IF;
END $$;
