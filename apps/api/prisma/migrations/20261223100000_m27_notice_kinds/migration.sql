-- Rollback: delete the MAINTENANCE and PAYMENT_FAILED rows of billing_notices, then restore the previous billing_notices_kind_check list (20261216100000_m17_carryover's, ending at TERMS_CHANGE). The previous release's API writes neither kind and never reads them.
-- M27 (D-198, plan rulings 3, 5 and 12): the maintenance email and the payment-failed email are reserved in the email
-- sent-log, billing_notices, as two new kinds. Expand-only: the previous release's API reserves only the old kinds, and
-- its billing sweep retries only PRICE_CHANGE and PAYMENT_RECEIVED rows, so it never meets the new ones.
--
-- C2 (D-119): the migration pattern pins a UTC session first. Nothing below depends on it.
SET TIME ZONE 'UTC';

-- billing_notices."kind" gains MAINTENANCE (key: the window's start and end instants) and PAYMENT_FAILED (key: the
-- payment attempt's id). The list is 20261216100000_m17_carryover's CHECK; no migration since has changed it. Widened
-- by DROP and ADD in one transaction, so no insert sees neither. The ADD scans the table once (a few rows per company).
ALTER TABLE "billing_notices" DROP CONSTRAINT "billing_notices_kind_check";
ALTER TABLE "billing_notices" ADD CONSTRAINT "billing_notices_kind_check" CHECK (
  "kind" IN ('TRIAL_ENDING', 'RENEWAL_DUE_7', 'RENEWAL_DUE_1', 'GRACE_DAY', 'READ_ONLY', 'PRICE_CHANGE', 'PAYMENT_RECEIVED', 'TERMS_CHANGE', 'MAINTENANCE', 'PAYMENT_FAILED')
);
