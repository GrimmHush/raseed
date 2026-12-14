-- M15 Task 1 fix round 1 (O5, D-117): prorations use the prices of the period IN PROGRESS. After an early renewal
-- subscriptions."periodStartsAt" is the coming period's start (in the future), so the start of the period still
-- running is kept here. Written by every SUBSCRIPTION payment; null once the stored period has begun.

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "previousPeriodStartsAt" TIMESTAMP(3);

-- ---------------------------------------------------------------------------
-- Backfill: a subscription whose stored period has not begun (an early renewal already paid) gets the start of the
-- one running, one interval before. The migration role is NOBYPASSRLS and FORCE ROW LEVEL SECURITY would hide every
-- row from it, so FORCE is lifted for the backfill and restored at once, in the same transaction (as
-- m11_email_verification and m15_plan_prices do), and the result is asserted.
-- ---------------------------------------------------------------------------
ALTER TABLE "subscriptions" NO FORCE ROW LEVEL SECURITY;
UPDATE "subscriptions"
SET "previousPeriodStartsAt" = "periodStartsAt" - CASE WHEN "interval" = 'ANNUAL' THEN INTERVAL '1 year' ELSE INTERVAL '1 month' END
WHERE "periodStartsAt" IS NOT NULL AND "periodStartsAt" > now();
DO $$
DECLARE
  missed bigint;
BEGIN
  SELECT count(*) INTO missed FROM "subscriptions"
  WHERE "periodStartsAt" IS NOT NULL AND "periodStartsAt" > now() AND "previousPeriodStartsAt" IS NULL;
  IF missed <> 0 THEN
    RAISE EXCEPTION 'the M15 backfill left % early-renewed subscriptions without the running period start', missed;
  END IF;
END $$;
ALTER TABLE "subscriptions" FORCE ROW LEVEL SECURITY;
