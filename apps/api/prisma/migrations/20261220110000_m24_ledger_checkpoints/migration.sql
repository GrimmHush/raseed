-- Rollback: DROP TABLE IF EXISTS ledger_checkpoints; ALTER TABLE item_balances DROP COLUMN IF EXISTS "checkpointStamp"; (the previous release reads neither).
-- M24 Task 4 (D-195): ledger checkpoints. The full replay writes the fold's running state after every
-- LEDGER_CHECKPOINT_EVERY-th contributing row of a (projectId, itemId) ledger, so a later write can resume the fold
-- from a stored state instead of replaying the whole ledger. item_balances."checkpointStamp" records when the full
-- replay last wrote a ledger's balance and checkpoints together.
--
-- Derived data: any full replay deletes and rewrites a ledger's checkpoints, so nothing here needs backfilling and a
-- lost row costs only speed. Not in the platform export (D-053's sheet list). No UPDATE grant: a checkpoint is
-- replaced, never edited.
--
-- Expand-only: a new table and a nullable column. The previous release's API reads neither, and its upsert of
-- item_balances leaves "checkpointStamp" alone.
--
-- C2 (D-119): the migration pattern pins a UTC session first. Nothing below depends on it.
SET TIME ZONE 'UTC';

-- ---------------------------------------------------------------------------
-- 1. The column and the table (as `prisma migrate diff` writes them from schema.prisma).
-- ---------------------------------------------------------------------------
ALTER TABLE "item_balances" ADD COLUMN "checkpointStamp" TIMESTAMP(3);

CREATE TABLE "ledger_checkpoints" (
    "movementId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "movementCreatedAt" TIMESTAMP(3) NOT NULL,
    "rowsFolded" INTEGER NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "avgCost" TEXT NOT NULL,
    "pricePendingCount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_checkpoints_pkey" PRIMARY KEY ("movementId")
);

-- The resume lookup: the last checkpoint of one ledger at or before a position, in ledger order. It also covers the
-- companyId and (companyId, projectId) foreign keys.
CREATE INDEX "ledger_checkpoints_lookup_idx" ON "ledger_checkpoints"("companyId", "projectId", "itemId", "occurredAt", "movementCreatedAt", "movementId");

-- The (companyId, itemId) foreign key. The (companyId, movementId) key is covered by the primary key.
CREATE INDEX "ledger_checkpoints_companyId_itemId_idx" ON "ledger_checkpoints"("companyId", "itemId");

-- Rows go with the company; the tenant composite keys are NO ACTION, as on every tenant table (D-014).
ALTER TABLE "ledger_checkpoints" ADD CONSTRAINT "ledger_checkpoints_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_checkpoints" ADD CONSTRAINT "ledger_checkpoints_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "projects"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "ledger_checkpoints" ADD CONSTRAINT "ledger_checkpoints_companyId_itemId_fkey" FOREIGN KEY ("companyId", "itemId") REFERENCES "items"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "ledger_checkpoints" ADD CONSTRAINT "ledger_checkpoints_companyId_movementId_fkey" FOREIGN KEY ("companyId", "movementId") REFERENCES "movements"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 2. CHECKs (not in schema.prisma, so the drift check does not see them).
-- ---------------------------------------------------------------------------
-- A checkpoint is taken after a contributing row, so at least one row has been folded.
ALTER TABLE "ledger_checkpoints" ADD CONSTRAINT "ledger_checkpoints_rows_folded_positive" CHECK ("rowsFolded" > 0);
ALTER TABLE "ledger_checkpoints" ADD CONSTRAINT "ledger_checkpoints_price_pending_nonnegative" CHECK ("pricePendingCount" >= 0);
-- D-013: the unrounded average as Decimal#toFixed() writes it: plain digits, never exponent notation.
ALTER TABLE "ledger_checkpoints" ADD CONSTRAINT "ledger_checkpoints_avg_cost_decimal" CHECK ("avgCost" ~ '^-?[0-9]+(\.[0-9]+)?$');

-- ---------------------------------------------------------------------------
-- 3. Row Level Security, as every tenant table (rls.e2e-spec.ts coverage guard).
-- ---------------------------------------------------------------------------
ALTER TABLE "ledger_checkpoints" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_checkpoints" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "ledger_checkpoints"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- 4. Grants. docker/init-db.sql's default privileges hand raseed_app SELECT, INSERT, UPDATE and DELETE on every new
-- table, so everything is revoked first and re-granted narrowly: the full replay deletes a ledger's checkpoints and
-- inserts the new ones. No UPDATE. raseed_auth and raseed_platform hold nothing. raseed_backup keeps the SELECT its
-- default privileges give it.
-- ---------------------------------------------------------------------------
REVOKE ALL ON "ledger_checkpoints" FROM PUBLIC;
REVOKE ALL ON "ledger_checkpoints" FROM "raseed_app";
REVOKE ALL ON "ledger_checkpoints" FROM "raseed_auth";
REVOKE ALL ON "ledger_checkpoints" FROM "raseed_platform";

GRANT SELECT, INSERT, DELETE ON "ledger_checkpoints" TO "raseed_app";

-- ---------------------------------------------------------------------------
-- 5. The ACLs hold exactly that for the three request roles (table- and column-level), nothing for PUBLIC at either
--    level, and no privilege WITH GRANT OPTION.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  offenders text;
BEGIN
  SELECT string_agg(holder, ', ') INTO offenders FROM (
    SELECT c.relname::text || ' ' || CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END
             || ' ' || a.privilege_type AS holder
    FROM pg_class c
    CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE c.relname = 'ledger_checkpoints'
      AND c.relnamespace = 'public'::regnamespace
      AND (a.grantee = 0
        OR (a.is_grantable AND a.grantee <> c.relowner)
        OR a.grantee = 'raseed_auth'::regrole
        OR a.grantee = 'raseed_platform'::regrole
        OR (a.grantee = 'raseed_app'::regrole AND a.privilege_type NOT IN ('SELECT', 'INSERT', 'DELETE')))
    UNION ALL
    SELECT 'column ' || c.relname::text || '.' || t.attname::text || ' ' || pg_get_userbyid(a.grantee) || ' ' || a.privilege_type
    FROM pg_class c
    JOIN pg_attribute t ON t.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE c.relname = 'ledger_checkpoints'
      AND c.relnamespace = 'public'::regnamespace
      AND (a.grantee = 0 OR a.grantee IN ('raseed_app'::regrole, 'raseed_auth'::regrole, 'raseed_platform'::regrole))
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'ledger_checkpoints grants an unexpected privilege: %', offenders;
  END IF;
  IF NOT (has_table_privilege('raseed_app', 'public.ledger_checkpoints', 'SELECT')
      AND has_table_privilege('raseed_app', 'public.ledger_checkpoints', 'INSERT')
      AND has_table_privilege('raseed_app', 'public.ledger_checkpoints', 'DELETE')) THEN
    RAISE EXCEPTION 'ledger_checkpoints is missing a grant the full replay needs';
  END IF;
END $$;
