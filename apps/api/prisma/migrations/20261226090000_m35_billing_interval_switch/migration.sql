-- Rollback: drop the column. The previous release neither reads nor writes it; a company that has asked for monthly billing from its next renewal is then shown yearly until that renewal, and its subscription's items at Paddle must be compared with the company by hand.
-- M35 (D-227): the billing interval a card subscription renews on when that differs from the one the company is on: set when
-- a yearly customer asks for monthly billing, which starts at the end of the paid year. Expand-only.
SET TIME ZONE 'UTC';

ALTER TABLE "provider_subscriptions" ADD COLUMN "nextInterval" "BillingInterval";

GRANT UPDATE ("nextInterval") ON "provider_subscriptions" TO "raseed_app";

DO $$
BEGIN
  IF NOT has_column_privilege('raseed_app', 'provider_subscriptions', 'nextInterval', 'UPDATE')
     OR has_column_privilege('raseed_platform', 'provider_subscriptions', 'nextInterval', 'SELECT')
     OR has_column_privilege('raseed_auth', 'provider_subscriptions', 'nextInterval', 'SELECT') THEN
    RAISE EXCEPTION 'provider_subscriptions.nextInterval has unexpected privileges';
  END IF;
END $$;
