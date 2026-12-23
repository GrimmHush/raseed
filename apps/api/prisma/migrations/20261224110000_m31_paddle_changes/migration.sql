-- Rollback: drop the two columns. The previous release neither reads nor writes them; a change in progress is then lost and the subscription's items at Paddle must be compared with the company by hand.
-- M31 Task 6 (D-203): a plan change or add-on being bought, written before Paddle is asked and cleared once applied, so a
-- crash between Paddle's charge and our own write is finished later instead of lost. Expand-only.
SET TIME ZONE 'UTC';

ALTER TABLE "provider_subscriptions" ADD COLUMN "pendingChange" JSONB, ADD COLUMN "pendingAt" TIMESTAMPTZ(3);
ALTER TABLE "provider_subscriptions" ADD CONSTRAINT "provider_subscriptions_pending_shape" CHECK (("pendingChange" IS NULL) = ("pendingAt" IS NULL));

GRANT UPDATE ("pendingChange", "pendingAt") ON "provider_subscriptions" TO "raseed_app";

-- The new columns are updatable by raseed_app and granted to no other request role.
DO $$
BEGIN
  IF NOT has_column_privilege('raseed_app', 'provider_subscriptions', 'pendingChange', 'UPDATE')
     OR NOT has_column_privilege('raseed_app', 'provider_subscriptions', 'pendingAt', 'UPDATE')
     OR has_column_privilege('raseed_platform', 'provider_subscriptions', 'pendingChange', 'SELECT')
     OR has_column_privilege('raseed_auth', 'provider_subscriptions', 'pendingChange', 'SELECT') THEN
    RAISE EXCEPTION 'the M31 pending-change columns have unexpected privileges';
  END IF;
END $$;
