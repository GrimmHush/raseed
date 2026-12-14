-- M15 Task 1 fix round 2 (O5, D-117): prorations price the start of the period IN PROGRESS. One remembered start
-- ("previousPeriodStartsAt", 20261215110000) cannot follow two early renewals in a row: after renewals at E1 and E2
-- the period in progress is S0..E1 until E1, then E1..E2. "earlierPeriodStarts" keeps every paid start before
-- "periodStartsAt" that has not all ended (the one in progress and any later ones), ascending; the writer
-- (BillingService.planEffect) rebuilds it on every SUBSCRIPTION payment, and it is empty once "periodStartsAt" has
-- begun. This migration also corrects 20261215110000's backfill, which disagreed with the runtime writer.

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "earlierPeriodStarts" TIMESTAMP(3)[] DEFAULT ARRAY[]::TIMESTAMP(3)[];

-- ---------------------------------------------------------------------------
-- Backfill, recomputed for every row by the runtime rule (it overwrites, it never merges):
--   * "periodStartsAt" null or already begun: empty.
--   * otherwise the starts one, two, ... intervals before "periodStartsAt", never before the trial's end (a period
--     paid during a trial starts at the trial's end and has no paid period before it, so the runtime writes none),
--     keeping the latest one at or before now (the period in progress) and every later one. None is in the future
--     unless a later paid period follows it, and none is older than the period in progress.
-- The stepping uses the row's current interval; a pre-M15 row whose interval changed between early renewals is
-- approximated (its exact starts were never recorded). Postgres month arithmetic clamps to the month's end, like
-- addInterval.
-- The migration role is NOBYPASSRLS and FORCE ROW LEVEL SECURITY would hide every row from it, so FORCE is lifted
-- for the backfill and restored at once, in the same transaction (as m15_plan_prices does), and the result is
-- asserted.
-- ---------------------------------------------------------------------------
ALTER TABLE "subscriptions" NO FORCE ROW LEVEL SECURITY;
UPDATE "subscriptions" s
SET "earlierPeriodStarts" = COALESCE((
  SELECT array_agg(c.st ORDER BY c.st)
  FROM (
    SELECT s."periodStartsAt" - make_interval(months => k * CASE WHEN s."interval" = 'ANNUAL' THEN 12 ELSE 1 END) AS st
    FROM generate_series(1, 36) AS k
  ) c
  WHERE (s."trialEndsAt" IS NULL OR c.st >= s."trialEndsAt")
    AND c.st >= COALESCE((
      SELECT max(p.st)
      FROM (
        SELECT s."periodStartsAt" - make_interval(months => k * CASE WHEN s."interval" = 'ANNUAL' THEN 12 ELSE 1 END) AS st
        FROM generate_series(1, 36) AS k
      ) p
      WHERE p.st <= now() AND (s."trialEndsAt" IS NULL OR p.st >= s."trialEndsAt")
    ), '-infinity'::timestamp)
), ARRAY[]::TIMESTAMP(3)[])
WHERE s."periodStartsAt" IS NOT NULL AND s."periodStartsAt" > now();
UPDATE "subscriptions" SET "earlierPeriodStarts" = ARRAY[]::TIMESTAMP(3)[]
WHERE "periodStartsAt" IS NULL OR "periodStartsAt" <= now();
DO $$
DECLARE
  bad bigint;
BEGIN
  -- Empty unless the stored period is still to come; ascending; every start before "periodStartsAt"; at most one
  -- at or before now (the period in progress).
  SELECT count(*) INTO bad FROM "subscriptions" s
  WHERE s."earlierPeriodStarts" IS NULL
     OR (("periodStartsAt" IS NULL OR "periodStartsAt" <= now()) AND cardinality(s."earlierPeriodStarts") <> 0)
     OR EXISTS (SELECT 1 FROM unnest(s."earlierPeriodStarts") AS e(st) WHERE e.st >= s."periodStartsAt")
     OR (SELECT count(*) FROM unnest(s."earlierPeriodStarts") AS e(st) WHERE e.st <= now()) > 1
     OR s."earlierPeriodStarts" <> ARRAY(SELECT e.st FROM unnest(s."earlierPeriodStarts") AS e(st) ORDER BY e.st);
  IF bad <> 0 THEN
    RAISE EXCEPTION 'the M15 earlierPeriodStarts backfill left % subscriptions inconsistent', bad;
  END IF;
END $$;
ALTER TABLE "subscriptions" FORCE ROW LEVEL SECURITY;

-- The single start it replaces.
ALTER TABLE "subscriptions" DROP COLUMN "previousPeriodStartsAt";
