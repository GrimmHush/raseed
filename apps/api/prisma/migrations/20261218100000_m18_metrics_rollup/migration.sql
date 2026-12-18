-- Rollback: forward-fix only. To undo, a new migration drops company_milestones and company_activity_weeks (their policies and grants go with them); nothing but the metrics-rollup job and the platform metrics read them, and the job rebuilds the current and previous week on its next run.
-- M18 Task 7 (owner answers O1, O2 and Q3; controller rulings M18-a, M18-b and M18-c; D-170): two count-only tenant
-- tables the `metrics-rollup` job writes, company by company under RLS, and the platform role reads across tenants.
-- Expand-only: two new tables, no change to any existing table, so the release before this one runs unchanged.
--
-- C2 (D-119): the migration pattern pins a UTC session first. Nothing below depends on it.
SET TIME ZONE 'UTC';

-- ---------------------------------------------------------------------------
-- 1. The tables (as `prisma migrate diff` writes them from schema.prisma).
-- ---------------------------------------------------------------------------

-- company_activity_weeks: one company's counts for one week (Monday in the company's zone). Counts, enums, dates, a plan
-- id and a refunded-KES sum; never free text, a name, a stock quantity or a price.
CREATE TABLE "company_activity_weeks" (
    "companyId" UUID NOT NULL,
    "weekStart" DATE NOT NULL,
    "status" "SubscriptionStatus",
    "planId" VARCHAR(20),
    "interval" "BillingInterval",
    "activeProjects" INTEGER NOT NULL DEFAULT 0,
    "activeUsers" INTEGER NOT NULL DEFAULT 0,
    "activeStorekeepers" INTEGER NOT NULL DEFAULT 0,
    "movements" INTEGER NOT NULL DEFAULT 0,
    "movementsViaQueue" INTEGER NOT NULL DEFAULT 0,
    "transfersDispatched" INTEGER NOT NULL DEFAULT 0,
    "transfersReceived" INTEGER NOT NULL DEFAULT 0,
    "importsCommitted" INTEGER NOT NULL DEFAULT 0,
    "reportsExported" INTEGER NOT NULL DEFAULT 0,
    "extraSeats" INTEGER NOT NULL DEFAULT 0,
    "refundedKes" INTEGER NOT NULL DEFAULT 0,
    "cancellations" INTEGER NOT NULL DEFAULT 0,
    "cancelReason" VARCHAR(20),
    "computedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "company_activity_weeks_pkey" PRIMARY KEY ("companyId","weekStart")
);

-- company_milestones: when a company first did each thing. activatedAt latches (the job writes it once).
CREATE TABLE "company_milestones" (
    "companyId" UUID NOT NULL,
    "firstProjectAt" TIMESTAMPTZ(3),
    "firstUserCreatedAt" TIMESTAMPTZ(3),
    "firstMovementAt" TIMESTAMPTZ(3),
    "activatedAt" TIMESTAMPTZ(3),

    CONSTRAINT "company_milestones_pkey" PRIMARY KEY ("companyId")
);

CREATE INDEX "company_activity_weeks_weekStart_idx" ON "company_activity_weeks"("weekStart");

-- Rows go with the company (audit-22 owner question 5: metric history dies with a deleted tenant).
ALTER TABLE "company_activity_weeks" ADD CONSTRAINT "company_activity_weeks_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "company_milestones" ADD CONSTRAINT "company_milestones_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 2. CHECKs (not in schema.prisma, so the drift check does not see them).
-- ---------------------------------------------------------------------------
-- M18-a: a reason CODE, one of CANCEL_REASONS (packages/shared/src/schemas/billing.ts), never the note.
ALTER TABLE "company_activity_weeks" ADD CONSTRAINT "company_activity_weeks_cancel_reason_check"
  CHECK ("cancelReason" IN ('TOO_EXPENSIVE', 'MISSING_FEATURE', 'TOO_HARD', 'PROJECT_FINISHED', 'SWITCHED_TOOL', 'OTHER'));
ALTER TABLE "company_activity_weeks" ADD CONSTRAINT "company_activity_weeks_counts_check"
  CHECK ("activeProjects" >= 0 AND "activeUsers" >= 0 AND "activeStorekeepers" >= 0 AND "movements" >= 0
     AND "movementsViaQueue" >= 0 AND "transfersDispatched" >= 0 AND "transfersReceived" >= 0
     AND "importsCommitted" >= 0 AND "reportsExported" >= 0 AND "extraSeats" >= 0 AND "refundedKes" >= 0
     AND "cancellations" >= 0);

-- ---------------------------------------------------------------------------
-- 3. Row Level Security, as every tenant table (rls.e2e-spec.ts coverage guard), and the platform's read
--    (M18-c: the platform_directory policies of 20261204130000_m6_platform_role).
-- ---------------------------------------------------------------------------
ALTER TABLE "company_activity_weeks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "company_activity_weeks" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "company_activity_weeks"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());
CREATE POLICY "platform_directory" ON "company_activity_weeks" FOR SELECT TO "raseed_platform" USING (true);

ALTER TABLE "company_milestones" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "company_milestones" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "company_milestones"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());
CREATE POLICY "platform_directory" ON "company_milestones" FOR SELECT TO "raseed_platform" USING (true);

-- ---------------------------------------------------------------------------
-- 4. Grants. docker/init-db.sql's default privileges hand raseed_app SELECT, INSERT, UPDATE and DELETE on every new
-- table, so everything is revoked first and re-granted narrowly: the job upserts (no DELETE; rows go with the company).
-- raseed_platform reads every column (M18-c: every column is a count, an enum, a date, a plan id or a refunded-KES sum,
-- never free text, so no column grant is needed). raseed_auth holds nothing. raseed_backup keeps the SELECT its default privileges give it.
-- ---------------------------------------------------------------------------
REVOKE ALL ON "company_activity_weeks", "company_milestones" FROM PUBLIC;
REVOKE ALL ON "company_activity_weeks", "company_milestones" FROM "raseed_app";
REVOKE ALL ON "company_activity_weeks", "company_milestones" FROM "raseed_auth";
REVOKE ALL ON "company_activity_weeks", "company_milestones" FROM "raseed_platform";

GRANT SELECT, INSERT, UPDATE ON "company_activity_weeks", "company_milestones" TO "raseed_app";
GRANT SELECT ON "company_activity_weeks", "company_milestones" TO "raseed_platform";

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
    WHERE c.relname IN ('company_activity_weeks', 'company_milestones')
      AND c.relnamespace = 'public'::regnamespace
      AND (a.grantee = 0
        OR (a.is_grantable AND a.grantee <> c.relowner)
        OR a.grantee = 'raseed_auth'::regrole
        OR (a.grantee = 'raseed_platform'::regrole AND a.privilege_type <> 'SELECT')
        OR (a.grantee = 'raseed_app'::regrole AND a.privilege_type NOT IN ('SELECT', 'INSERT', 'UPDATE')))
    UNION ALL
    SELECT 'column ' || c.relname::text || '.' || t.attname::text || ' ' || pg_get_userbyid(a.grantee) || ' ' || a.privilege_type
    FROM pg_class c
    JOIN pg_attribute t ON t.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE c.relname IN ('company_activity_weeks', 'company_milestones')
      AND c.relnamespace = 'public'::regnamespace
      AND (a.grantee = 0 OR a.grantee IN ('raseed_app'::regrole, 'raseed_auth'::regrole, 'raseed_platform'::regrole))
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'the M18 metrics tables grant an unexpected privilege: %', offenders;
  END IF;
  IF NOT (has_table_privilege('raseed_app', 'public.company_activity_weeks', 'SELECT')
      AND has_table_privilege('raseed_app', 'public.company_activity_weeks', 'INSERT')
      AND has_table_privilege('raseed_app', 'public.company_activity_weeks', 'UPDATE')
      AND has_table_privilege('raseed_app', 'public.company_milestones', 'SELECT')
      AND has_table_privilege('raseed_app', 'public.company_milestones', 'INSERT')
      AND has_table_privilege('raseed_app', 'public.company_milestones', 'UPDATE')
      AND has_table_privilege('raseed_platform', 'public.company_activity_weeks', 'SELECT')
      AND has_table_privilege('raseed_platform', 'public.company_milestones', 'SELECT')) THEN
    RAISE EXCEPTION 'the M18 metrics tables are missing a grant the job or the platform metrics need';
  END IF;
END $$;
