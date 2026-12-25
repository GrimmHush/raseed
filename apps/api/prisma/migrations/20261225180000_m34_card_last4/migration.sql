-- Rollback: drop the two columns. The previous release neither reads nor writes them; the next payment or card change fills them again.
-- M34 (D-221): the brand and last four digits of the card a Paddle payment was taken from, so Billing can say which card is
-- charged. Expand-only: two nullable columns. Payments recorded before this have none.
SET TIME ZONE 'UTC';

ALTER TABLE "provider_transactions" ADD COLUMN "cardType" VARCHAR(20), ADD COLUMN "cardLast4" VARCHAR(4);
-- Never more of a card number than its last four digits.
ALTER TABLE "provider_transactions" ADD CONSTRAINT "provider_transactions_card_shape" CHECK (
  ("cardType" IS NULL) = ("cardLast4" IS NULL) AND ("cardLast4" IS NULL OR "cardLast4" ~ '^[0-9]{4}$')
);

-- An OPEN checkout becomes COMPLETED in place. The trigger from M31 still makes that once only.
GRANT UPDATE ("cardType", "cardLast4") ON "provider_transactions" TO "raseed_app";

DO $$
BEGIN
  IF NOT has_column_privilege('raseed_app', 'provider_transactions', 'cardLast4', 'UPDATE')
     OR has_column_privilege('raseed_platform', 'provider_transactions', 'cardLast4', 'SELECT')
     OR has_column_privilege('raseed_auth', 'provider_transactions', 'cardLast4', 'SELECT') THEN
    RAISE EXCEPTION 'provider_transactions card columns have unexpected privileges';
  END IF;
END $$;
