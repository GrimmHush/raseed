-- M5: offline sync commands (D-044, Amendments B1 and B2). A row records one applied offline
-- command and is written in the same transaction as the command's effect. Tenant references are
-- composite per D-014.

-- B2: movements.clientCommandId is no longer unique. A multi-line TRANSFER_RECEIVE writes several
-- TRANSFER_IN rows with one command id; sync_commands is the only idempotency authority.
-- DropIndex
DROP INDEX "movements_clientCommandId_key";

-- CreateIndex
CREATE INDEX "movements_companyId_clientCommandId_idx" ON "movements"("companyId", "clientCommandId");

-- A synced command's audit rows carry `<request id>:<command id>` (73 characters for two uuids).
-- AlterTable
ALTER TABLE "audit_logs" ALTER COLUMN "requestId" SET DATA TYPE VARCHAR(128);

-- CreateTable
CREATE TABLE "sync_commands" (
    "companyId" UUID NOT NULL,
    "id" VARCHAR(64) NOT NULL,
    "userId" UUID NOT NULL,
    "deviceId" VARCHAR(200) NOT NULL,
    "type" VARCHAR(32) NOT NULL,
    "resultId" UUID NOT NULL,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_commands_pkey" PRIMARY KEY ("companyId","id")
);

-- AddForeignKey
ALTER TABLE "sync_commands" ADD CONSTRAINT "sync_commands_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_commands" ADD CONSTRAINT "sync_commands_companyId_userId_fkey" FOREIGN KEY ("companyId", "userId") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Invariants the app role cannot repair once written.
ALTER TABLE "sync_commands" ADD CONSTRAINT "sync_commands_type_known"
  CHECK ("type" IN ('RECEIPT', 'ISSUE', 'RETURN_FROM_SITE', 'RETURN_TO_SUPPLIER', 'ADJUSTMENT', 'OPENING_BALANCE', 'TRANSFER_RECEIVE'));
ALTER TABLE "sync_commands" ADD CONSTRAINT "sync_commands_id_not_blank"
  CHECK (length("id") > 0 AND length("deviceId") > 0);

-- ---------------------------------------------------------------------------
-- Row Level Security, following 20261107054430_m0_rls. No auth_bootstrap policy.
-- ---------------------------------------------------------------------------
ALTER TABLE "sync_commands" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sync_commands" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "sync_commands"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- Grants (D-044): insert-only. A recorded command is never rewritten or removed, or a replay could
-- apply it twice. The REVOKE comes first because docker/init-db.sql's default privileges already
-- grant table-level UPDATE and DELETE.
-- ---------------------------------------------------------------------------
REVOKE UPDATE, DELETE ON "sync_commands" FROM "raseed_app";
GRANT SELECT, INSERT ON "sync_commands" TO "raseed_app";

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
      AND c.relname IN ('sync_commands')
      AND a.grantee = 'raseed_auth'::regrole
    UNION ALL
    SELECT c.relname::text || '.' || t.attname::text
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute t ON t.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE n.nspname = 'public'
      AND c.relname IN ('sync_commands')
      AND a.grantee = 'raseed_auth'::regrole
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'raseed_auth must hold no privilege on the M5 tables, but holds one on: %', offenders;
  END IF;
END $$;
