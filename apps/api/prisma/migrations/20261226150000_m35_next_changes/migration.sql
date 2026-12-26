-- Rollback: drop the column. The previous release neither reads nor writes it; a company that had asked for a change from its next payment is charged for it at Paddle then, so its subscription's items there must be compared with the company by hand first.
-- M35 (D-229): what a card subscription changes at its next payment, besides the interval ("nextInterval"): a plan, the
-- number of extra projects, and extra seats by project. Only what differs from today. Expand-only.
SET TIME ZONE 'UTC';

ALTER TABLE "provider_subscriptions" ADD COLUMN "nextChanges" JSONB;

GRANT UPDATE ("nextChanges") ON "provider_subscriptions" TO "raseed_app";

DO $$
BEGIN
  IF NOT has_column_privilege('raseed_app', 'provider_subscriptions', 'nextChanges', 'UPDATE')
     OR has_column_privilege('raseed_platform', 'provider_subscriptions', 'nextChanges', 'SELECT')
     OR has_column_privilege('raseed_auth', 'provider_subscriptions', 'nextChanges', 'SELECT') THEN
    RAISE EXCEPTION 'provider_subscriptions.nextChanges has unexpected privileges';
  END IF;
END $$;
