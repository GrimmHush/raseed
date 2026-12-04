-- M4b: import jobs (D-039). A job is the saved import report: never deleted, and only its outcome
-- columns change after upload. Tenant references are composite per D-014.

-- CreateEnum
CREATE TYPE "ImportKind" AS ENUM ('ITEMS', 'OPENING_BALANCES', 'MOVEMENTS', 'ASSETS', 'PLAN_LINES');

-- CreateEnum
CREATE TYPE "ImportStatus" AS ENUM ('INVALID', 'VALIDATED', 'COMMITTED');

-- CreateTable
CREATE TABLE "import_jobs" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "kind" "ImportKind" NOT NULL,
    "projectId" UUID,
    "status" "ImportStatus" NOT NULL,
    "fileName" VARCHAR(255) NOT NULL,
    "fileSha256" CHAR(64) NOT NULL,
    "rowsSha256" CHAR(64) NOT NULL,
    "date1904" BOOLEAN NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "rows" JSONB NOT NULL,
    "issues" JSONB NOT NULL,
    "summary" JSONB,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "committedById" UUID,
    "committedAt" TIMESTAMP(3),

    CONSTRAINT "import_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "import_jobs_companyId_createdAt_idx" ON "import_jobs"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "import_jobs_companyId_kind_projectId_status_idx" ON "import_jobs"("companyId", "kind", "projectId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "import_jobs_companyId_id_key" ON "import_jobs"("companyId", "id");

-- AddForeignKey
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "projects"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_companyId_createdById_fkey" FOREIGN KEY ("companyId", "createdById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_companyId_committedById_fkey" FOREIGN KEY ("companyId", "committedById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;




-- ---------------------------------------------------------------------------
-- Row Level Security, following 20261107054430_m0_rls. No auth_bootstrap policy.
-- ---------------------------------------------------------------------------
ALTER TABLE "import_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "import_jobs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "import_jobs"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- Grants (D-039): no DELETE (a job is the saved import report), and column UPDATE on the outcome
-- columns only, so the parsed rows, their hash, the file identity, the kind and the project are
-- fixed at upload. The REVOKE comes first because docker/init-db.sql's default privileges already
-- grant table-level UPDATE and DELETE.
-- ---------------------------------------------------------------------------
REVOKE UPDATE, DELETE ON "import_jobs" FROM "raseed_app";
GRANT SELECT, INSERT ON "import_jobs" TO "raseed_app";
GRANT UPDATE ("status", "issues", "summary", "committedById", "committedAt")
  ON "import_jobs" TO "raseed_app";

-- Invariants the app role cannot repair once written.
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_row_count"
  CHECK ("rowCount" BETWEEN 0 AND 5000);
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_sha256_hex"
  CHECK ("fileSha256" ~ '^[0-9a-f]{64}$' AND "rowsSha256" ~ '^[0-9a-f]{64}$');
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_committed_iff_status"
  CHECK (("status" = 'COMMITTED') = ("committedAt" IS NOT NULL AND "committedById" IS NOT NULL));
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_json_shapes"
  CHECK (jsonb_typeof("rows") = 'array' AND jsonb_typeof("issues") = 'array'
         AND ("summary" IS NULL OR jsonb_typeof("summary") = 'object'));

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
      AND c.relname IN ('import_jobs')
      AND a.grantee = 'raseed_auth'::regrole
    UNION ALL
    SELECT c.relname::text || '.' || t.attname::text
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute t ON t.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE n.nspname = 'public'
      AND c.relname IN ('import_jobs')
      AND a.grantee = 'raseed_auth'::regrole
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'raseed_auth must hold no privilege on the M4b tables, but holds one on: %', offenders;
  END IF;
END $$;
