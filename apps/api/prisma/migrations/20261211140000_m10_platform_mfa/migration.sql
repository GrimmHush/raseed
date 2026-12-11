-- M10 Task 6 (gap 7): platform-admin 2FA state, on the existing platform_admins table. The TOTP secret is stored
-- only encrypted (AES-256-GCM under PLATFORM_MFA_KEY); a recovery code is stored only as its sha256 hex.
-- totp_pending_enc is an enrolment in progress. totp_last_step is the last accepted 30-second step (replay guard).
-- No grant changes: raseed_platform holds table-level SELECT, INSERT, UPDATE on platform_admins, so the new
-- columns are covered, and raseed_app / raseed_auth still have nothing on the table.

-- AlterTable
ALTER TABLE "platform_admins" ADD COLUMN     "recovery_code_hashes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "totp_enabled_at" TIMESTAMPTZ(3),
ADD COLUMN     "totp_last_step" BIGINT,
ADD COLUMN     "totp_pending_enc" TEXT,
ADD COLUMN     "totp_secret_enc" TEXT;
