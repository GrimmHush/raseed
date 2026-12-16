-- Rollback: forward-fix only. To undo, a new migration revokes UPDATE ("attempts", "lastAttemptAt") on terms_email_sends from raseed_app and drops the two columns; nothing outside the terms-notice job reads them.
-- M17c Task 2, fix round 1 (controller ruling c1, review M5): the terms-notice job works per manager. A send row
-- counts its attempts and stamps the last one, so a FAILED send (or a PENDING one an hour old with no provider message
-- id, a send whose outcome was lost) is retried at most 3 times, at least an hour apart. Expand-only: two columns with
-- defaults, one column grant. terms_email_sends is new in this unreleased milestone, so the default (now) on existing
-- rows is harmless.
--
-- C2 (D-119): the migration pattern pins a UTC session first. Nothing below depends on it.
SET TIME ZONE 'UTC';

ALTER TABLE "terms_email_sends" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "terms_email_sends" ADD COLUMN "lastAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "terms_email_sends" ADD CONSTRAINT "terms_email_sends_attempts_check" CHECK ("attempts" >= 1);

-- The job claims a row for a retry by raising attempts and stamping lastAttemptAt, as raseed_app.
GRANT UPDATE ("attempts", "lastAttemptAt") ON "terms_email_sends" TO "raseed_app";
