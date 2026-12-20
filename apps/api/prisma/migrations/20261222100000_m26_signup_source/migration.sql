-- Rollback: ALTER TABLE "companies" DROP COLUMN "signupSource"; (safe: nothing else reads it)
-- M26 (D-197): how the signup owner heard of Raseed. Optional, never backfilled. Not personal data.
-- Table-level grants on "companies" cover the new column (see 20261212110000_m11_signup_email_key).
ALTER TABLE "companies" ADD COLUMN "signupSource" VARCHAR(20);
