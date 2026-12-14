-- M15 Task 7 (C14, C18, C21, P-d; D-123): the pay form's country, the 2-minute pay hold and failed M-Pesa pushes.
--
-- companies."country": ISO 3166-1 alpha-2 or NULL. M-Pesa is offered unless it is set and is not KE (C18). Backfilled
-- KE for companies in Africa/Nairobi; signup sets it the same way (countryForTimezone); the platform admin edits it.
--
-- payment_attempts."method": MPESA | CARD, written by `pay` from now on (NULL for older attempts). Only an MPESA
-- attempt is verified with the provider: a card checkout still open reads "abandoned" at Paystack.
-- payment_attempts gains UNIQUE ("companyId", "id") so a tenant row can reference an attempt compositely (D-014).
--
-- payment_attempt_outcomes: a tenant table, insert-only. One row per attempt that is known to have failed before any
-- payment (the provider refused the initiate, the verify poll read failed/abandoned, or a webhook said so). Written
-- with ON CONFLICT DO NOTHING, because those three may race. A row releases the 2-minute hold on the invoice.
-- Insert order: `pay` commits the attempt first; the outcome comes in a later transaction.
--
-- The DDL is `prisma migrate diff`'s; the CHECKs, RLS, grants, backfill and assertions are hand SQL.

-- The pattern every M15 migration copies (C2, D-119); nothing below depends on the session zone.
SET TIME ZONE 'UTC';

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "country" VARCHAR(2);

-- AlterTable
ALTER TABLE "payment_attempts" ADD COLUMN     "method" VARCHAR(10);

-- CreateTable
CREATE TABLE "payment_attempt_outcomes" (
    "attemptId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "outcome" VARCHAR(10) NOT NULL,
    "reason" VARCHAR(60),
    "source" VARCHAR(10) NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_attempt_outcomes_pkey" PRIMARY KEY ("attemptId")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_attempts_companyId_id_key" ON "payment_attempts"("companyId", "id");

-- AddForeignKey
ALTER TABLE "payment_attempt_outcomes" ADD CONSTRAINT "payment_attempt_outcomes_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey (composite per D-014: an outcome can name only its own company's attempt)
ALTER TABLE "payment_attempt_outcomes" ADD CONSTRAINT "payment_attempt_outcomes_companyId_attemptId_fkey" FOREIGN KEY ("companyId", "attemptId") REFERENCES "payment_attempts"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Invariants.
-- ---------------------------------------------------------------------------
ALTER TABLE "companies" ADD CONSTRAINT "companies_country_check" CHECK ("country" IS NULL OR "country" ~ '^[A-Z]{2}$');
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_method_check" CHECK ("method" IS NULL OR "method" IN ('MPESA', 'CARD'));
ALTER TABLE "payment_attempt_outcomes" ADD CONSTRAINT "payment_attempt_outcomes_outcome_check" CHECK ("outcome" IN ('FAILED'));
ALTER TABLE "payment_attempt_outcomes" ADD CONSTRAINT "payment_attempt_outcomes_source_check" CHECK ("source" IN ('INITIATE', 'VERIFY', 'WEBHOOK'));

-- ---------------------------------------------------------------------------
-- Backfill companies."country" (C18): KE for a company in Africa/Nairobi, NULL otherwise (M-Pesa stays offered).
-- The migration role owns "companies" but is NOBYPASSRLS, and FORCE ROW LEVEL SECURITY would hide every row from it
-- (no tenant is set), so the UPDATE would silently touch nothing. FORCE is lifted for the backfill and restored at
-- once, inside the same transaction and under the ALTER's lock (as m15_plan_prices does for subscriptions), and the
-- result is asserted.
-- ---------------------------------------------------------------------------
ALTER TABLE "companies" NO FORCE ROW LEVEL SECURITY;
UPDATE "companies" SET "country" = 'KE' WHERE "timezone" = 'Africa/Nairobi';
DO $$
DECLARE
  missed bigint;
BEGIN
  SELECT count(*) INTO missed FROM "companies"
  WHERE ("timezone" = 'Africa/Nairobi') IS DISTINCT FROM ("country" IS NOT DISTINCT FROM 'KE');
  IF missed <> 0 THEN
    RAISE EXCEPTION 'the M15 country backfill left % companies wrong', missed;
  END IF;
END $$;
ALTER TABLE "companies" FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Row Level Security on payment_attempt_outcomes, as every tenant table (rls.e2e-spec.ts coverage guard). No
-- auth_bootstrap policy: the pre-authentication role never touches it. No platform_directory policy: the platform
-- role holds nothing on it.
-- ---------------------------------------------------------------------------
ALTER TABLE "payment_attempt_outcomes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_attempt_outcomes" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "payment_attempt_outcomes"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- Insert-only for the app role (the default privileges grant table-level UPDATE and DELETE: revoked first).
REVOKE ALL ON "payment_attempt_outcomes" FROM PUBLIC;
REVOKE ALL ON "payment_attempt_outcomes" FROM "raseed_app";
REVOKE ALL ON "payment_attempt_outcomes" FROM "raseed_auth";
REVOKE ALL ON "payment_attempt_outcomes" FROM "raseed_platform";
GRANT SELECT, INSERT ON "payment_attempt_outcomes" TO "raseed_app";

-- ---------------------------------------------------------------------------
-- raseed_auth and raseed_platform hold nothing on payment_attempt_outcomes, and raseed_app only SELECT, INSERT
-- (table- and column-level ACLs). companies keeps its grants: raseed_auth's table-level INSERT covers "country"
-- (signup writes it), and raseed_app's table-level UPDATE lets the platform console set it in a system context.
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
    WHERE c.oid = 'public.payment_attempt_outcomes'::regclass
      AND (a.grantee = 0
        OR a.grantee = 'raseed_auth'::regrole
        OR a.grantee = 'raseed_platform'::regrole
        OR (a.grantee = 'raseed_app'::regrole AND a.privilege_type NOT IN ('SELECT', 'INSERT')))
    UNION ALL
    SELECT 'column ' || c.relname::text || '.' || t.attname::text || ' ' || pg_get_userbyid(a.grantee) || ' ' || a.privilege_type
    FROM pg_class c
    JOIN pg_attribute t ON t.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE c.oid = 'public.payment_attempt_outcomes'::regclass
      AND a.grantee IN ('raseed_app'::regrole, 'raseed_auth'::regrole, 'raseed_platform'::regrole)
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'payment_attempt_outcomes grants an unexpected privilege: %', offenders;
  END IF;
  IF NOT has_column_privilege('raseed_auth', 'public.companies', 'country', 'INSERT') THEN
    RAISE EXCEPTION 'raseed_auth cannot INSERT companies.country: signup would fail';
  END IF;
END $$;
