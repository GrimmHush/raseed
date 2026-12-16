-- Rollback: forward-fix only. To undo, a new migration restores payment_refunds_end_access_check to ('NOW', 'PERIOD_END', 'NONE') once no MONTH_END row exists; nothing else depends on the value.
-- M17c Task 4, fix round 1 (controller ruling C1): a refund of unused months ends access at the end of the last
-- started month of the period in progress, the cut the amount is computed from. billing:refund records it as
-- endAccess MONTH_END. Expand-only: the CHECK is widened by one value. payment_refunds is new in this unreleased
-- milestone.
--
-- C2 (D-119): the migration pattern pins a UTC session first. Nothing below depends on it.
SET TIME ZONE 'UTC';

ALTER TABLE "payment_refunds" DROP CONSTRAINT "payment_refunds_end_access_check";
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_end_access_check" CHECK ("endAccess" IN ('NOW', 'MONTH_END', 'PERIOD_END', 'NONE'));
