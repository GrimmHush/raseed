-- Rollback: DROP the two import_jobs indexes, the sequence project_item_settings_version_seq and the two columns (subscriptions."cancelsAt", users."termsAcceptedCapacity"); restore the previous billing_notices_kind_check list (without TERMS_CHANGE) once no TERMS_CHANGE row remains.
-- M17 Task 1 (M17-d, M17-l, M17-m, M17-s; audit builds 6, 9 and 11b): the milestone's only migration.
--
-- C2 (D-119): the migration pattern pins a UTC session first. Nothing below depends on it.
SET TIME ZONE 'UTC';

-- ---------------------------------------------------------------------------
-- 1. subscriptions."cancelsAt" (M17-d): a scheduled cancel. Cancelling keeps access to the end of the paid period; the
-- subscription turns CANCELLED then, not when the manager clicks. Nullable, no backfill: no subscription has one.
-- raseed_app's table-level UPDATE on "subscriptions" covers the new column (the DO block below asserts it).
-- ---------------------------------------------------------------------------
ALTER TABLE "subscriptions" ADD COLUMN "cancelsAt" TIMESTAMPTZ(3);

-- ---------------------------------------------------------------------------
-- 2. users."termsAcceptedCapacity" (M17-l): the capacity in which a manager accepted a terms change (D-147). Nullable,
-- no backfill. raseed_app's table-level UPDATE on "users" covers it (asserted below).
-- ---------------------------------------------------------------------------
ALTER TABLE "users" ADD COLUMN "termsAcceptedCapacity" VARCHAR(80);

-- ---------------------------------------------------------------------------
-- 3. billing_notices."kind" gains TERMS_CHANGE (M17-l). The list is 20261215100000_m15_plan_prices' CHECK; no
-- migration since has changed it. Widened by DROP and ADD in one transaction, so no insert sees neither.
-- ---------------------------------------------------------------------------
ALTER TABLE "billing_notices" DROP CONSTRAINT "billing_notices_kind_check";
ALTER TABLE "billing_notices" ADD CONSTRAINT "billing_notices_kind_check" CHECK (
  "kind" IN ('TRIAL_ENDING', 'RENEWAL_DUE_7', 'RENEWAL_DUE_1', 'GRACE_DAY', 'READ_ONLY', 'PRICE_CHANGE', 'PAYMENT_RECEIVED', 'TERMS_CHANGE')
);

-- ---------------------------------------------------------------------------
-- 4. import_jobs foreign keys to users on createdById and committedById are NoAction (audit build 9): deleting or
-- de-identifying a user would scan import_jobs without these. Plain CREATE INDEX, not CONCURRENTLY, as
-- 20261215180000_m16_carryover (small at pilot size). Each is in schema.prisma under Prisma's default name.
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS "import_jobs_companyId_createdById_idx" ON "import_jobs"("companyId", "createdById");
CREATE INDEX IF NOT EXISTS "import_jobs_companyId_committedById_idx" ON "import_jobs"("companyId", "committedById");

-- ---------------------------------------------------------------------------
-- 5. The item-minimum version sequence (M17-m, M17-s). project_item_settings.version takes nextval of this on insert
-- and update, so an A-B-A (delete and re-create a row) can never reuse a version. It is global, not per tenant.
-- Sized above every existing version so the first nextval cannot repeat one.
--
-- The migration role owns "project_item_settings" but is NOBYPASSRLS, and FORCE ROW LEVEL SECURITY would hide every
-- row from it (no tenant is set), so max(version) would read 0 and the sequence start below real versions. FORCE is
-- lifted to read it and restored at once, inside the same transaction and under the ALTER's lock (as
-- 20261215100000_m15_plan_prices), and the result is asserted.
-- ---------------------------------------------------------------------------
CREATE SEQUENCE "project_item_settings_version_seq";
GRANT USAGE, SELECT ON SEQUENCE "project_item_settings_version_seq" TO "raseed_app";

ALTER TABLE "project_item_settings" NO FORCE ROW LEVEL SECURITY;
SELECT setval('project_item_settings_version_seq', GREATEST((SELECT COALESCE(max("version"), 0) FROM "project_item_settings"), 1));
DO $$
DECLARE
  top integer;
  seq bigint;
BEGIN
  SELECT COALESCE(max("version"), 0) INTO top FROM "project_item_settings";
  SELECT last_value INTO seq FROM "project_item_settings_version_seq";
  IF seq < top THEN
    RAISE EXCEPTION 'the item-minimum version sequence (%) starts below an existing version (%)', seq, top;
  END IF;
END $$;
ALTER TABLE "project_item_settings" FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 6. Grants. Fails the migration if the new columns and the sequence are not usable by raseed_app.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT (has_column_privilege('raseed_app', 'public.users', 'termsAcceptedCapacity', 'UPDATE')
      AND has_column_privilege('raseed_app', 'public.subscriptions', 'cancelsAt', 'UPDATE')
      AND has_table_privilege('raseed_app', 'public.users', 'UPDATE')
      AND has_table_privilege('raseed_app', 'public.subscriptions', 'UPDATE')) THEN
    RAISE EXCEPTION 'raseed_app cannot UPDATE users."termsAcceptedCapacity" or subscriptions."cancelsAt"';
  END IF;
  IF NOT has_sequence_privilege('raseed_app', 'project_item_settings_version_seq', 'USAGE') THEN
    RAISE EXCEPTION 'raseed_app cannot use project_item_settings_version_seq: item-minimum writes would fail';
  END IF;
END $$;
