-- The CI upgrade job's data assertions (ruling M18-f, D-165): run as the superuser after this checkout's migrations
-- and seed ran on top of release-fixture.sql. Each block names the migration whose backfill or constraint it checks.
-- The schema itself is compared elsewhere (migrate diff and schema_snapshot against a fresh database); this checks
-- that the fixture's ROWS came through, so a backfill that silently touched nothing fails here.
-- Written against THIS checkout's schema; when a later migration renames what it reads, update it in the same change.
--
-- The fixture moved to release-2027-01-01 (65 migrations) on 2027-01-01: company A has automatic item codes on, company B off.
-- The fixture moved to release-2026-12-26.2 (64 migrations) on 2026-12-26: what that subscription changes at its next payment.
-- The fixture moved to release-2026-12-26 (63 migrations) on 2026-12-26: a second Paddle subscription, with its next interval.
-- The fixture moved to release-2026-12-25.2 (62 migrations) on 2026-12-25: a second, decided edit request, and the card of
-- the paid Paddle transaction.
-- The fixture moved to release-2026-12-23.2 (60 migrations) on 2026-12-23: the three provider_* tables of M31 have rows.
-- The fixture moved to release-2026-12-22.2 (58 migrations) on 2026-12-22: billing_notices holds 4 rows (a PAYMENT_FAILED
-- and a MAINTENANCE notice added, the kinds m27_notice_kinds allows), so its count below is 4.
-- The fixture moved to release-2026-12-20 (57 migrations) on 2026-12-20; nothing this file reads changed.
-- Re-based on 2026-12-19 with the fixture, against release-2026-12-19 (54 migrations; the M24 ledger checkpoints are in
-- release's schema, so their block below is a survival check like the rest). Re-based on 2026-12-18 before that, when
-- `release` moved to the M14 to M20 release. The M14 to M18 backfills
-- named below now run in step 3, on release's own migrations, BEFORE the fixture loads, so they meet empty tables;
-- the fixture writes their production results directly (see its header). Until a migration lands after this
-- release, every block is therefore a survival check: HEAD's migrate deploy and seed must leave release-shaped rows
-- exactly as release left them. The values asserted are unchanged; the blocks that assumed a pre-M14 database
-- (mfaEnabled and item versions all at their defaults, no row tagged with an import job) now assert the values
-- the fixture writes instead. When a migration after this release backfills or constrains one of these tables,
-- add its block here naming it.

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

  -- The tables the release added (M14 to M18) keep the fixture's rows, by exact count. scripts/ci/upgrade-from-release.sh
  -- step 4 asserts only that every one of the 45 tables has a row.
  IF (SELECT count(*) FROM "user_mfa") <> 1 OR (SELECT count(*) FROM "billing_notices") <> 4
     OR (SELECT count(*) FROM "payment_attempt_outcomes") <> 1 OR (SELECT count(*) FROM "terms_versions") <> 1
     OR (SELECT count(*) FROM "terms_acceptances") <> 1 OR (SELECT count(*) FROM "terms_banner_states") <> 1
     OR (SELECT count(*) FROM "terms_email_sends") <> 1 OR (SELECT count(*) FROM "payment_refunds") <> 1
     OR (SELECT count(*) FROM "company_activity_weeks") <> 1 OR (SELECT count(*) FROM "company_milestones") <> 2 THEN
    RAISE EXCEPTION 'upgrade check: a table the release added lost or gained rows (user_mfa 1, billing_notices 4, payment_attempt_outcomes 1, terms_versions 1, terms_acceptances 1, terms_banner_states 1, terms_email_sends 1, payment_refunds 1, company_activity_weeks 1, company_milestones 2)';
  END IF;

  -- m15_plan_prices: each plan's baseline price row is release's (the fixture's prices and createdBy 'migration', as
  -- the backfill wrote them in production), and the seed's create-only write, run on every deploy, left it alone.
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

  -- m15_plan_prices and m15_earlier_period_starts (their results, written by the fixture): A's paid period is still
  -- to come, so it has a start and the period in progress as its one earlier start; B's ended, so it has a start and
  -- no earlier ones.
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

  -- m37_auto_item_codes: company A's choice is kept, and company B, which made none, is still off.
  SELECT count(*) INTO n FROM "companies"
  WHERE ("id" = 'a0000000-0000-4000-8000-000000000001' AND "autoItemCodes")
     OR ("id" = 'b0000000-0000-4000-8000-000000000001' AND NOT "autoItemCodes");
  IF n <> 2 THEN RAISE EXCEPTION 'upgrade check: the automatic item codes setting is wrong for % of the 2 companies', 2 - n; END IF;

  -- m15_import_job_tags: the COMMITTED job is still COMMITTED and not reversed; the item it created keeps its tag,
  -- and no movement gained one.
  SELECT count(*) INTO n FROM "import_jobs"
  WHERE "id" = 'a0000000-0000-4000-8000-000000000008' AND "status" = 'COMMITTED' AND "reversedAt" IS NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'upgrade check: the COMMITTED import job did not come through unchanged'; END IF;
  SELECT count(*) INTO n FROM "items" WHERE "importJobId" IS NOT NULL;
  IF n <> 1 OR NOT EXISTS (SELECT 1 FROM "items" WHERE "id" = 'a0000000-0000-4000-8000-000000000007'
                             AND "importJobId" = 'a0000000-0000-4000-8000-000000000008') THEN
    RAISE EXCEPTION 'upgrade check: the imported item lost its importJobId, or another item gained one';
  END IF;
  SELECT count(*) INTO n FROM "movements" WHERE "importJobId" IS NOT NULL;
  IF n <> 0 THEN RAISE EXCEPTION 'upgrade check: % movements gained an importJobId', n; END IF;

  -- m17_carryover: the item-minimum version sequence is at or above every existing version. Since this release the
  -- rows carry versions taken from the sequence (the fixture's one does), so a later migration or seed that resets
  -- or recreates the sequence below them fails here.
  IF (SELECT last_value FROM "project_item_settings_version_seq") < (SELECT COALESCE(max("version"), 0) FROM "project_item_settings") THEN
    RAISE EXCEPTION 'upgrade check: project_item_settings_version_seq is below an existing version';
  END IF;

  -- m14_tenant_mfa, m15_edit_versions: release-written values of these NOT NULL columns came through (before this
  -- release they were checked as defaults on pre-M14 rows; release's rows now carry real values). Manager A has MFA
  -- on and its user_mfa row; every other user has it off. Item A is at version 2, item B at 0.
  SELECT count(*) INTO n FROM "users"
  WHERE ("id" = 'a0000000-0000-4000-8000-000000000004') <> ("mfaEnabled" IS TRUE);
  IF n <> 0 THEN RAISE EXCEPTION 'upgrade check: % users have the wrong mfaEnabled', n; END IF;
  IF NOT EXISTS (SELECT 1 FROM "user_mfa" WHERE "userId" = 'a0000000-0000-4000-8000-000000000004'
                   AND "totpEnabledAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'upgrade check: manager A lost its enabled user_mfa row';
  END IF;
  SELECT count(*) INTO n FROM "items"
  WHERE ("id", "version") IN (('a0000000-0000-4000-8000-000000000007', 2), ('b0000000-0000-4000-8000-000000000007', 0));
  IF n <> 2 THEN RAISE EXCEPTION 'upgrade check: % of the 2 items kept their versions', n; END IF;

  -- m24_ledger_checkpoints (in release's schema): the balance row keeps the stamp the release's full replay wrote, still
  -- equal to its "updatedAt" (so the checkpoints stay trusted), and the ledger's one checkpoint keeps its values.
  SELECT count(*) INTO n FROM "item_balances"
  WHERE "projectId" = 'a0000000-0000-4000-8000-000000000003' AND "itemId" = 'a0000000-0000-4000-8000-000000000007'
    AND "qty" = 90 AND "avgCost" = 505.5556 AND "value" = 45500.00 AND "checkpointStamp" IS NOT NULL
    AND "checkpointStamp" = "updatedAt";
  IF n <> 1 THEN RAISE EXCEPTION 'upgrade check: the fixture item_balances row lost its checkpointStamp, or it no longer equals updatedAt'; END IF;
  SELECT count(*) INTO n FROM "ledger_checkpoints";
  IF n <> 1 THEN RAISE EXCEPTION 'upgrade check: % ledger checkpoints, the fixture wrote 1', n; END IF;
  SELECT count(*) INTO n FROM "ledger_checkpoints"
  WHERE "movementId" = 'a0000000-0000-4000-8000-00000000000c' AND "projectId" = 'a0000000-0000-4000-8000-000000000003'
    AND "itemId" = 'a0000000-0000-4000-8000-000000000007' AND "rowsFolded" = 2 AND "qty" = 70 AND "avgCost" = '650'
    AND "pricePendingCount" = 0;
  IF n <> 1 THEN RAISE EXCEPTION 'upgrade check: the fixture ledger checkpoint did not come through with its values'; END IF;

  -- m31_paddle_billing and m31_paddle_changes (in release's schema): the open change, the two checkouts and the refund.
  SELECT count(*) INTO n FROM "provider_subscriptions"
  WHERE "subscriptionId" = 'sub_fixture_1' AND "status" = 'active' AND "pendingChange"->>'id' = 'fixture-change-1' AND "pendingAt" IS NOT NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'upgrade check: the Paddle subscription lost its open change'; END IF;
  -- m35_billing_interval_switch and m35_next_changes (in release's schema).
  SELECT count(*) INTO n FROM "provider_subscriptions"
  WHERE "subscriptionId" = 'sub_fixture_2' AND "status" = 'canceled' AND "nextInterval" = 'MONTHLY'
    AND "nextChanges" = '{"planId": "PROFESSIONAL", "extraProjects": 1}'::jsonb;
  IF n <> 1 OR (SELECT count(*) FROM "provider_subscriptions") <> 2 THEN
    RAISE EXCEPTION 'upgrade check: the Paddle subscription due to renew monthly did not come through';
  END IF;
  SELECT count(*) INTO n FROM "provider_transactions"
  WHERE ("status" = 'OPEN' AND "reference" = 'fixture-paddle-ref-1' AND "totalMinor" IS NULL)
     OR ("status" = 'COMPLETED' AND "transactionId" = 'txn_fixture_1' AND "netMinor" = 13100 AND "taxMinor" = 2096 AND "totalMinor" = 15196
         AND "cardType" = 'visa' AND "cardLast4" = '4242');
  IF n <> 2 OR (SELECT count(*) FROM "provider_transactions") <> 2 THEN
    RAISE EXCEPTION 'upgrade check: % of the 2 Paddle transactions came through unchanged', n;
  END IF;
  SELECT count(*) INTO n FROM "provider_adjustments"
  WHERE "adjustmentId" = 'adj_fixture_1' AND "status" = 'approved' AND "totalMinor" = 1160
    AND "transactionRowId" = 'a0000000-0000-4000-8000-000000000027';
  IF n <> 1 THEN RAISE EXCEPTION 'upgrade check: the Paddle refund did not come through with its values'; END IF;

  -- The tables that have been empty in every release since M13 now hold the fixture's rows, and the migrations on top
  -- left them be.
  IF (SELECT count(*) FROM "transfers") <> 1 OR (SELECT count(*) FROM "transfer_lines") <> 1
     OR (SELECT count(*) FROM "edit_requests") <> 2 OR (SELECT count(*) FROM "project_list_entries") <> 1
     OR (SELECT count(*) FROM "field_definitions") <> 1 OR (SELECT count(*) FROM "asset_assignments") <> 2
     OR (SELECT count(*) FROM "payment_events") <> 1 OR (SELECT count(*) FROM "platform_admins") <> 1
     OR (SELECT count(*) FROM "password_reset_tokens") <> 1 OR (SELECT count(*) FROM "email_verification_tokens") <> 1
     OR (SELECT count(*) FROM "rate_limit_buckets") <> 1 THEN
    RAISE EXCEPTION 'upgrade check: a table empty before M25 lost or gained rows (transfers 1, transfer_lines 1, edit_requests 2, project_list_entries 1, field_definitions 1, asset_assignments 2, payment_events 1, platform_admins 1, password_reset_tokens 1, email_verification_tokens 1, rate_limit_buckets 1)';
  END IF;

  -- M34 (D-219): an answer the storekeeper has read stays read, or every old one would be news again.
  IF (SELECT count(*) FROM "edit_requests" WHERE "status" = 'REJECTED' AND "decisionSeenAt" IS NOT NULL) <> 1 THEN
    RAISE EXCEPTION 'upgrade check: the decided edit request lost that its answer was seen';
  END IF;
END $$;

\echo 'release-fixture-check: the fixture rows came through every backfill'
