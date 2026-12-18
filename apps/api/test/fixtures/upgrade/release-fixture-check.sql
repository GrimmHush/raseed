-- The CI upgrade job's data assertions (ruling M18-f, D-165): run as the superuser after this checkout's migrations
-- and seed ran on top of release-fixture.sql. Each block names the migration whose backfill or constraint it checks.
-- The schema itself is compared elsewhere (migrate diff and schema_snapshot against a fresh database); this checks
-- that the fixture's ROWS came through, so a backfill that silently touched nothing fails here.
-- Written against THIS checkout's schema; when a later migration renames what it reads, update it in the same change.

\set ON_ERROR_STOP on
SET TIME ZONE 'UTC';

DO $$
DECLARE
  n bigint;
BEGIN
  -- Nothing was lost: the fixture's two companies and their rows are all here.
  SELECT count(*) INTO n FROM "companies" WHERE "id" IN ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001');
  IF n <> 2 THEN RAISE EXCEPTION 'upgrade check: % of the 2 fixture companies survived', n; END IF;
  SELECT count(*) INTO n FROM "movements" WHERE "companyId" IN ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001');
  IF n <> 4 THEN RAISE EXCEPTION 'upgrade check: % of the 4 fixture movements survived', n; END IF;

  -- m15_plan_prices: each plan's baseline price row was copied from the release plans row (the fixture's prices, not
  -- the seed's), and the seed's create-only write left it alone.
  SELECT count(*) INTO n FROM "plan_prices" pp JOIN "plans" p ON p."id" = pp."planId"
  WHERE pp."effectiveFrom" = TIMESTAMPTZ '1970-01-01T00:00:00Z' AND pp."createdBy" = 'migration'
    AND (p."id", pp."monthlyPriceKes", pp."annualPriceKes", pp."extraSeatPriceKes", pp."extraProjectPriceKes",
         pp."monthlyPriceUsd", pp."annualPriceUsd", pp."extraSeatPriceUsd", pp."extraProjectPriceUsd")
        IN (('BASIC', 9500, 95000, 1900, 4900, 71, 710, 14, 39),
            ('PROFESSIONAL', 17500, 175000, 1900, 4900, 131, 1310, 14, 39),
            ('ENTERPRISE', 29500, 295000, 1900, 4900, 221, 2210, 14, 39));
  IF n <> 3 THEN RAISE EXCEPTION 'upgrade check: % of 3 plans have their release prices as the migration baseline', n; END IF;
  SELECT count(*) INTO n FROM "plan_prices";
  IF n <> 3 THEN RAISE EXCEPTION 'upgrade check: % plan_prices rows, expected the 3 baselines only', n; END IF;

  -- m15_plan_prices and m15_earlier_period_starts: A's paid period is still to come, so it has a start and the
  -- period in progress as its one earlier start; B's ended, so it has a start and no earlier ones.
  SELECT count(*) INTO n FROM "subscriptions"
  WHERE "id" = 'a0000000-0000-4000-8000-000000000002' AND "periodStartsAt" > now()
    AND cardinality("earlierPeriodStarts") = 1 AND "earlierPeriodStarts"[1] <= now();
  IF n <> 1 THEN RAISE EXCEPTION 'upgrade check: subscription A did not get a future period start with one earlier start'; END IF;
  SELECT count(*) INTO n FROM "subscriptions"
  WHERE "id" = 'b0000000-0000-4000-8000-000000000002' AND "periodStartsAt" IS NOT NULL
    AND cardinality("earlierPeriodStarts") = 0 AND "status" = 'CANCELLED' AND "cancelsAt" IS NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'upgrade check: subscription B is not a CANCELLED row with a period start and no earlier starts'; END IF;

  -- m15_country_attempt_outcomes: KE for the Nairobi company only.
  SELECT count(*) INTO n FROM "companies"
  WHERE ("id" = 'a0000000-0000-4000-8000-000000000001' AND "country" = 'KE')
     OR ("id" = 'b0000000-0000-4000-8000-000000000001' AND "country" IS NULL);
  IF n <> 2 THEN RAISE EXCEPTION 'upgrade check: the country backfill is wrong for % of the 2 companies', 2 - n; END IF;

  -- m15_import_job_tags: the COMMITTED job is still COMMITTED and not reversed; no pre-existing row got a job id.
  SELECT count(*) INTO n FROM "import_jobs"
  WHERE "id" = 'a0000000-0000-4000-8000-000000000008' AND "status" = 'COMMITTED' AND "reversedAt" IS NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'upgrade check: the COMMITTED import job did not come through unchanged'; END IF;
  SELECT count(*) INTO n FROM "movements" WHERE "importJobId" IS NOT NULL;
  IF n <> 0 THEN RAISE EXCEPTION 'upgrade check: % movements gained an importJobId', n; END IF;

  -- m17_carryover: the item-minimum version sequence starts at or above every existing version. Against today's
  -- release (M13) this cannot fail: the column arrives in m15_edit_versions with DEFAULT 1, so every existing row is
  -- at version 1 and setval's GREATEST(max, 1) is 1. It is kept for a later release whose rows carry higher versions.
  IF (SELECT last_value FROM "project_item_settings_version_seq") < (SELECT COALESCE(max("version"), 0) FROM "project_item_settings") THEN
    RAISE EXCEPTION 'upgrade check: project_item_settings_version_seq is below an existing version';
  END IF;

  -- m14_tenant_mfa, m15_edit_versions: the new NOT NULL columns took their defaults on existing rows.
  SELECT count(*) INTO n FROM "users" WHERE "mfaEnabled" IS DISTINCT FROM false;
  IF n <> 0 THEN RAISE EXCEPTION 'upgrade check: % users are not mfaEnabled = false', n; END IF;
  SELECT count(*) INTO n FROM "items" WHERE "version" <> 0;
  IF n <> 0 THEN RAISE EXCEPTION 'upgrade check: % items are not at version 0', n; END IF;
END $$;

\echo 'release-fixture-check: the fixture rows came through every backfill'
