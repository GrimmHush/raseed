-- M15 Task 1 (O3, O5, C15, A4, P-e, D-117): effective-dated plan prices, the billing email sent-log, and the
-- start of the paid period.
--
-- plan_prices: platform-global like plans (no tenant column, no RLS). Every price reader goes through
-- PlanPricesService; the price columns on plans stay this release only because the old container reads them during
-- the pre-deploy window (P-e), and are dropped in M16. Append-only by grant: raseed_app reads it, raseed_platform
-- reads and inserts (the billing:set-price CLI), raseed_auth holds nothing. Only the owner can UPDATE or DELETE
-- (cancelling a scheduled rise is owner SQL in a runbook, P-e).
--
-- billing_notices: a tenant table, the durable sent-log of billing emails (A1). A row is reserved (INSERT) before a
-- send and stamped (sentAt, recipients) after it; nothing else about it ever changes. A PRICE_CHANGE row's sentAt
-- starts the 30-day notice a rise needs before it reaches the company (A4).
--
-- subscriptions."periodStartsAt": the start of the paid period, used only to pick the price row a proration reads
-- (O5: "prorations use the current period's prices").

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "periodStartsAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "plan_prices" (
    "id" UUID NOT NULL,
    "planId" VARCHAR(20) NOT NULL,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "monthlyPriceKes" INTEGER NOT NULL,
    "annualPriceKes" INTEGER NOT NULL,
    "extraSeatPriceKes" INTEGER NOT NULL,
    "extraProjectPriceKes" INTEGER NOT NULL,
    "monthlyPriceUsd" INTEGER NOT NULL,
    "annualPriceUsd" INTEGER NOT NULL,
    "extraSeatPriceUsd" INTEGER NOT NULL,
    "extraProjectPriceUsd" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" VARCHAR(100) NOT NULL,

    CONSTRAINT "plan_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_notices" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "kind" VARCHAR(30) NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "capDay" DATE,
    "planPriceId" UUID,
    "reservedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMPTZ(3),
    "recipients" INTEGER,

    CONSTRAINT "billing_notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "plan_prices_planId_effectiveFrom_key" ON "plan_prices"("planId", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "billing_notices_companyId_kind_key_key" ON "billing_notices"("companyId", "kind", "key");

-- AddForeignKey
ALTER TABLE "plan_prices" ADD CONSTRAINT "plan_prices_planId_fkey" FOREIGN KEY ("planId") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_notices" ADD CONSTRAINT "billing_notices_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_notices" ADD CONSTRAINT "billing_notices_planPriceId_fkey" FOREIGN KEY ("planPriceId") REFERENCES "plan_prices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Invariants. Money is whole KES (and whole USD for the display prices), never negative.
-- ---------------------------------------------------------------------------
ALTER TABLE "plan_prices" ADD CONSTRAINT "plan_prices_amounts_not_negative" CHECK (
  "monthlyPriceKes" >= 0 AND "annualPriceKes" >= 0 AND "extraSeatPriceKes" >= 0 AND "extraProjectPriceKes" >= 0
  AND "monthlyPriceUsd" >= 0 AND "annualPriceUsd" >= 0 AND "extraSeatPriceUsd" >= 0 AND "extraProjectPriceUsd" >= 0
);
ALTER TABLE "billing_notices" ADD CONSTRAINT "billing_notices_kind_check" CHECK (
  "kind" IN ('TRIAL_ENDING', 'RENEWAL_DUE_7', 'RENEWAL_DUE_1', 'GRACE_DAY', 'READ_ONLY', 'PRICE_CHANGE', 'PAYMENT_RECEIVED')
);
ALTER TABLE "billing_notices" ADD CONSTRAINT "billing_notices_recipients_not_negative" CHECK ("recipients" IS NULL OR "recipients" >= 0);

-- O6: at most one capped billing email per company per company-zone day. Prisma cannot express a partial unique
-- index, so it exists only here (as edit_requests_one_pending, m2_corrections_transfers).
CREATE UNIQUE INDEX "billing_notices_one_capped_a_day" ON "billing_notices" ("companyId", "capDay") WHERE "capDay" IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Backfill (A4): today's plans prices become each plan's baseline row, in effect since the epoch. A fresh database
-- has no plans yet; the seed writes the baseline there (createdBy 'seed').
-- ---------------------------------------------------------------------------
INSERT INTO "plan_prices" (
  "id", "planId", "effectiveFrom",
  "monthlyPriceKes", "annualPriceKes", "extraSeatPriceKes", "extraProjectPriceKes",
  "monthlyPriceUsd", "annualPriceUsd", "extraSeatPriceUsd", "extraProjectPriceUsd",
  "createdAt", "createdBy")
SELECT gen_random_uuid(), "id", TIMESTAMPTZ '1970-01-01T00:00:00Z',
  "monthlyPriceKes", "annualPriceKes", "extraSeatPriceKes", "extraProjectPriceKes",
  "monthlyPriceUsd", "annualPriceUsd", "extraSeatPriceUsd", "extraProjectPriceUsd",
  now(), 'migration'
FROM "plans";

DO $$
DECLARE
  missing bigint;
BEGIN
  SELECT count(*) INTO missing FROM "plans" p
  WHERE NOT EXISTS (SELECT 1 FROM "plan_prices" pp WHERE pp."planId" = p."id");
  IF missing <> 0 THEN
    RAISE EXCEPTION 'the M15 backfill left % plans without a price row', missing;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Backfill subscriptions."periodStartsAt" as periodEndsAt minus one interval. It only picks a price row, and every
-- row is the epoch baseline today, so the calendar arithmetic need not be exact.
--
-- The migration role owns "subscriptions" but is NOBYPASSRLS, and FORCE ROW LEVEL SECURITY would hide every row
-- from it (no tenant is set), so the UPDATE would silently touch nothing. FORCE is lifted for the backfill and
-- restored at once, inside the same transaction and under the ALTER's lock (as m11_email_verification does), and
-- the result is asserted.
-- ---------------------------------------------------------------------------
ALTER TABLE "subscriptions" NO FORCE ROW LEVEL SECURITY;
UPDATE "subscriptions"
SET "periodStartsAt" = "periodEndsAt" - CASE WHEN "interval" = 'ANNUAL' THEN INTERVAL '1 year' ELSE INTERVAL '1 month' END
WHERE "periodEndsAt" IS NOT NULL;
DO $$
DECLARE
  missed bigint;
BEGIN
  SELECT count(*) INTO missed FROM "subscriptions" WHERE "periodEndsAt" IS NOT NULL AND "periodStartsAt" IS NULL;
  IF missed <> 0 THEN
    RAISE EXCEPTION 'the M15 backfill left % subscriptions without a period start', missed;
  END IF;
END $$;
ALTER TABLE "subscriptions" FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Row Level Security on billing_notices, as every tenant table (rls.e2e-spec.ts coverage guard). No auth_bootstrap
-- policy: the pre-authentication role never touches it. plan_prices, like plans, has none (it holds no tenant data).
-- ---------------------------------------------------------------------------
ALTER TABLE "billing_notices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "billing_notices" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "billing_notices"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- Grants. docker/init-db.sql's default privileges hand raseed_app SELECT, INSERT, UPDATE and DELETE on every new
-- table, so everything is revoked first and re-granted narrowly. raseed_backup keeps the SELECT its default
-- privileges give it (docker/provision-backup-role.sql), so the dump carries both tables.
-- ---------------------------------------------------------------------------
REVOKE ALL ON "plan_prices" FROM PUBLIC;
REVOKE ALL ON "plan_prices" FROM "raseed_app";
REVOKE ALL ON "plan_prices" FROM "raseed_auth";
REVOKE ALL ON "plan_prices" FROM "raseed_platform";
GRANT SELECT ON "plan_prices" TO "raseed_app";
GRANT SELECT, INSERT ON "plan_prices" TO "raseed_platform";

REVOKE ALL ON "billing_notices" FROM PUBLIC;
REVOKE ALL ON "billing_notices" FROM "raseed_app";
REVOKE ALL ON "billing_notices" FROM "raseed_auth";
REVOKE ALL ON "billing_notices" FROM "raseed_platform";
GRANT SELECT, INSERT ON "billing_notices" TO "raseed_app";
GRANT UPDATE ("sentAt", "recipients") ON "billing_notices" TO "raseed_app";

-- ---------------------------------------------------------------------------
-- The ACLs hold exactly that for the three request roles (table- and column-level), and nothing for PUBLIC:
-- raseed_auth nothing on either table; raseed_platform nothing on billing_notices and only SELECT, INSERT on
-- plan_prices; raseed_app only SELECT on plan_prices and only SELECT, INSERT (plus the two columns) on
-- billing_notices.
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
    WHERE c.oid IN ('public.plan_prices'::regclass, 'public.billing_notices'::regclass)
      AND (a.grantee = 0
        OR a.grantee = 'raseed_auth'::regrole
        OR (a.grantee = 'raseed_platform'::regrole
            AND (c.relname <> 'plan_prices' OR a.privilege_type NOT IN ('SELECT', 'INSERT')))
        OR (a.grantee = 'raseed_app'::regrole
            AND ((c.relname = 'plan_prices' AND a.privilege_type <> 'SELECT')
              OR (c.relname = 'billing_notices' AND a.privilege_type NOT IN ('SELECT', 'INSERT')))))
    UNION ALL
    SELECT 'column ' || c.relname::text || '.' || t.attname::text || ' ' || pg_get_userbyid(a.grantee) || ' ' || a.privilege_type
    FROM pg_class c
    JOIN pg_attribute t ON t.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE c.oid IN ('public.plan_prices'::regclass, 'public.billing_notices'::regclass)
      AND a.grantee IN ('raseed_app'::regrole, 'raseed_auth'::regrole, 'raseed_platform'::regrole)
      AND NOT (c.relname = 'billing_notices' AND a.grantee = 'raseed_app'::regrole
               AND a.privilege_type = 'UPDATE' AND t.attname IN ('sentAt', 'recipients'))
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'the M15 price tables grant an unexpected privilege: %', offenders;
  END IF;
END $$;
