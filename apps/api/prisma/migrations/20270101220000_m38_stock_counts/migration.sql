-- Rollback: DROP TABLE IF EXISTS stock_count_lines; DROP TABLE IF EXISTS stock_counts; DROP TYPE IF EXISTS "StockCountStatus"; (the previous release reads none of them; the adjustments a count posted stay in the ledger).
-- M38 (D-243): stock counts. A count lists a project's items; each line holds what was counted and when. Posting writes
-- one ADJUSTMENT per difference and names it on the line. The book quantity is never stored.
--
-- Expand-only: two new tables and a type. The previous release's API touches neither.
SET TIME ZONE 'UTC';

-- ---------------------------------------------------------------------------
-- 1. The type and the tables (as `prisma migrate diff` writes them from schema.prisma).
-- ---------------------------------------------------------------------------
CREATE TYPE "StockCountStatus" AS ENUM ('OPEN', 'POSTED', 'CANCELLED');

CREATE TABLE "stock_counts" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "status" "StockCountStatus" NOT NULL DEFAULT 'OPEN',
    "note" VARCHAR(500),
    "startedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "postedAt" TIMESTAMP(3),
    "postedById" UUID,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_counts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "stock_count_lines" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "countId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "countedQty" DECIMAL(18,3),
    "countedAt" TIMESTAMP(3),
    "countedById" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "adjustmentMovementId" UUID,

    CONSTRAINT "stock_count_lines_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "stock_counts_companyId_createdAt_idx" ON "stock_counts"("companyId", "createdAt");

CREATE INDEX "stock_counts_companyId_projectId_createdAt_idx" ON "stock_counts"("companyId", "projectId", "createdAt");

CREATE INDEX "stock_counts_startedById_idx" ON "stock_counts"("startedById");

CREATE INDEX "stock_counts_postedById_idx" ON "stock_counts"("postedById");

CREATE INDEX "stock_counts_cancelledById_idx" ON "stock_counts"("cancelledById");

CREATE UNIQUE INDEX "stock_counts_companyId_id_key" ON "stock_counts"("companyId", "id");

CREATE INDEX "stock_count_lines_companyId_itemId_idx" ON "stock_count_lines"("companyId", "itemId");

CREATE INDEX "stock_count_lines_countedById_idx" ON "stock_count_lines"("countedById");

CREATE INDEX "stock_count_lines_adjustmentMovementId_idx" ON "stock_count_lines"("adjustmentMovementId");

CREATE UNIQUE INDEX "stock_count_lines_countId_itemId_key" ON "stock_count_lines"("countId", "itemId");

ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "projects"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_companyId_startedById_fkey" FOREIGN KEY ("companyId", "startedById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_companyId_postedById_fkey" FOREIGN KEY ("companyId", "postedById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_companyId_cancelledById_fkey" FOREIGN KEY ("companyId", "cancelledById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_companyId_countId_fkey" FOREIGN KEY ("companyId", "countId") REFERENCES "stock_counts"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_companyId_itemId_fkey" FOREIGN KEY ("companyId", "itemId") REFERENCES "items"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_companyId_countedById_fkey" FOREIGN KEY ("companyId", "countedById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_companyId_adjustmentMovementId_fkey" FOREIGN KEY ("companyId", "adjustmentMovementId") REFERENCES "movements"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 2. What Prisma cannot express (not in schema.prisma, so the drift check does not see it).
-- ---------------------------------------------------------------------------
-- One open count per project. Two starts at once: the second insert fails here (409 STOCK_COUNT_ALREADY_OPEN).
CREATE UNIQUE INDEX "stock_counts_one_open" ON "stock_counts" ("projectId") WHERE "status" = 'OPEN';

-- A count is closed by exactly the columns of its status.
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_closed_by_status" CHECK (
  (("status" = 'POSTED') = ("postedAt" IS NOT NULL)) AND (("postedAt" IS NULL) = ("postedById" IS NULL))
  AND (("status" = 'CANCELLED') = ("cancelledAt" IS NOT NULL)) AND (("cancelledAt" IS NULL) = ("cancelledById" IS NULL)));
-- A count, its moment and its person come together; nothing counts below zero.
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_counted_together" CHECK (
  (("countedQty" IS NULL) = ("countedAt" IS NULL)) AND (("countedQty" IS NULL) = ("countedById" IS NULL)));
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_counted_nonnegative" CHECK ("countedQty" >= 0);
-- Only a counted line is adjusted.
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_adjusted_when_counted" CHECK ("adjustmentMovementId" IS NULL OR "countedQty" IS NOT NULL);

-- ---------------------------------------------------------------------------
-- 3. Row Level Security, as every tenant table (rls.e2e-spec.ts coverage guard).
-- ---------------------------------------------------------------------------
ALTER TABLE "stock_counts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_counts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "stock_counts"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

ALTER TABLE "stock_count_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_count_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "stock_count_lines"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- 4. Grants. The default privileges hand raseed_app everything on a new table, so all is revoked first. No DELETE: a
-- count is closed, never removed. UPDATE only on what closing a count and counting a line write (the row lock a posting
-- takes, FOR UPDATE, needs no more than that). raseed_auth and raseed_platform hold nothing. raseed_backup keeps the
-- SELECT its default privileges give it.
-- ---------------------------------------------------------------------------
REVOKE ALL ON "stock_counts", "stock_count_lines" FROM PUBLIC;
REVOKE ALL ON "stock_counts", "stock_count_lines" FROM "raseed_app";
REVOKE ALL ON "stock_counts", "stock_count_lines" FROM "raseed_auth";
REVOKE ALL ON "stock_counts", "stock_count_lines" FROM "raseed_platform";

GRANT SELECT, INSERT ON "stock_counts", "stock_count_lines" TO "raseed_app";
GRANT UPDATE ("status", "postedAt", "postedById", "cancelledAt", "cancelledById", "updatedAt") ON "stock_counts" TO "raseed_app";
GRANT UPDATE ("countedQty", "countedAt", "countedById", "version", "adjustmentMovementId") ON "stock_count_lines" TO "raseed_app";

-- ---------------------------------------------------------------------------
-- 5. The ACLs hold exactly that for the three request roles (table- and column-level), nothing for PUBLIC at either
--    level, and no privilege WITH GRANT OPTION.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  offenders text;
  writable text;
BEGIN
  SELECT string_agg(holder, ', ') INTO offenders FROM (
    SELECT c.relname::text || ' ' || CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END
             || ' ' || a.privilege_type AS holder
    FROM pg_class c
    CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE c.relname IN ('stock_counts', 'stock_count_lines')
      AND c.relnamespace = 'public'::regnamespace
      AND (a.grantee = 0
        OR (a.is_grantable AND a.grantee <> c.relowner)
        OR a.grantee = 'raseed_auth'::regrole
        OR a.grantee = 'raseed_platform'::regrole
        OR (a.grantee = 'raseed_app'::regrole AND a.privilege_type NOT IN ('SELECT', 'INSERT')))
    UNION ALL
    SELECT 'column ' || c.relname::text || '.' || t.attname::text || ' '
             || CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END || ' ' || a.privilege_type
    FROM pg_class c
    JOIN pg_attribute t ON t.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE c.relname IN ('stock_counts', 'stock_count_lines')
      AND c.relnamespace = 'public'::regnamespace
      AND (a.grantee = 0
        OR (a.is_grantable AND a.grantee <> c.relowner)
        OR a.grantee IN ('raseed_auth'::regrole, 'raseed_platform'::regrole)
        OR (a.grantee = 'raseed_app'::regrole AND a.privilege_type <> 'UPDATE'))
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'the stock count tables grant an unexpected privilege: %', offenders;
  END IF;

  SELECT string_agg(c.relname::text || '.' || t.attname::text, ',' ORDER BY c.relname::text COLLATE "C", t.attname::text COLLATE "C") INTO writable
  FROM pg_class c
  JOIN pg_attribute t ON t.attrelid = c.oid
  CROSS JOIN LATERAL aclexplode(t.attacl) a
  WHERE c.relname IN ('stock_counts', 'stock_count_lines')
    AND c.relnamespace = 'public'::regnamespace
    AND a.grantee = 'raseed_app'::regrole;
  IF writable IS DISTINCT FROM 'stock_count_lines.adjustmentMovementId,stock_count_lines.countedAt,stock_count_lines.countedById,'
      || 'stock_count_lines.countedQty,stock_count_lines.version,stock_counts.cancelledAt,stock_counts.cancelledById,'
      || 'stock_counts.postedAt,stock_counts.postedById,stock_counts.status,stock_counts.updatedAt' THEN
    RAISE EXCEPTION 'raseed_app may update other stock count columns than the code needs: %', writable;
  END IF;

  IF NOT (has_table_privilege('raseed_app', 'public.stock_counts', 'SELECT')
      AND has_table_privilege('raseed_app', 'public.stock_counts', 'INSERT')
      AND has_table_privilege('raseed_app', 'public.stock_count_lines', 'SELECT')
      AND has_table_privilege('raseed_app', 'public.stock_count_lines', 'INSERT')) THEN
    RAISE EXCEPTION 'raseed_app is missing a grant the stock counts need';
  END IF;
END $$;
