-- M11 Task 4 (gap 9, Rulings M11-a, M11-d, M11-e): email verification. A self-serve signup starts with a 3-day
-- trial; verifying the signup email restores the 7-day one. One row per verification link. Only the SHA-256 hex
-- digest of the token is stored; the token itself exists only in the email. A row is spent by setting "usedAt":
-- on redemption, and when a resend voids the older unspent links. Rows are never deleted by the app.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "emailVerifiedAt" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "email_verification_tokens" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "usedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_verification_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_verification_tokens_tokenHash_key" ON "email_verification_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "email_verification_tokens_companyId_userId_idx" ON "email_verification_tokens"("companyId", "userId");

-- AddForeignKey
ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey (composite, D-014: a token can only name a user of its own company)
ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_companyId_userId_fkey" FOREIGN KEY ("companyId", "userId") REFERENCES "users"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Invariants: a lowercase hex digest, and an expiry after creation.
ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_hash_hex"
  CHECK ("tokenHash" ~ '^[0-9a-f]{64}$');
ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_expiry_after_creation"
  CHECK ("expiresAt" > "createdAt");

-- ---------------------------------------------------------------------------
-- Ruling M11-d: every user that has an email now is marked verified (the synthetic user included), so no
-- existing account sees the unverified state. Existing trials keep their "trialEndsAt": nothing here touches
-- subscriptions.
--
-- The migration role owns "users" but is NOBYPASSRLS, and FORCE ROW LEVEL SECURITY would hide every row from
-- it (no tenant is set), so the UPDATE would silently touch nothing. FORCE is lifted for the backfill and
-- restored at once, inside the same transaction and under the ALTER's lock (as m3a_hardening_assets_plans
-- does), and the result is asserted.
-- ---------------------------------------------------------------------------
ALTER TABLE "users" NO FORCE ROW LEVEL SECURITY;
UPDATE "users" SET "emailVerifiedAt" = now() WHERE "email" IS NOT NULL;
DO $$
DECLARE
  missed bigint;
BEGIN
  SELECT count(*) INTO missed FROM "users" WHERE "email" IS NOT NULL AND "emailVerifiedAt" IS NULL;
  IF missed <> 0 THEN
    RAISE EXCEPTION 'the M11 backfill left % users with an email unverified', missed;
  END IF;
END $$;
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Row Level Security, following 20261210120000_m8_password_reset_tokens.
-- ---------------------------------------------------------------------------
ALTER TABLE "email_verification_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "email_verification_tokens" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "email_verification_tokens"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());
-- The verify page has no tenant: the link is looked up by its digest across companies, as the reset link is.
-- Narrowed to SELECT, as on password_reset_tokens.
CREATE POLICY "auth_bootstrap" ON "email_verification_tokens"
  FOR SELECT TO "raseed_auth" USING (true);
-- One difference from password_reset_tokens: signup writes the first link inside its own transaction, which
-- runs as raseed_auth before any tenant exists (cross-tenant call 1 in auth.service.ts), so raseed_auth may
-- INSERT. No UPDATE and no DELETE: spending a link is tenant-side work (raseed_app).
CREATE POLICY "auth_bootstrap_insert" ON "email_verification_tokens"
  FOR INSERT TO "raseed_auth" WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- Grants. docker/init-db.sql's default privileges give raseed_app table-level SELECT, INSERT, UPDATE and
-- DELETE; start from nothing and grant exactly what the tenant-side code needs: issue (INSERT), look up
-- (SELECT), and spend a link by setting "usedAt" (UPDATE on that column only). No DELETE, and no rewrite of
-- a digest, an address or an expiry.
-- ---------------------------------------------------------------------------
REVOKE ALL ON "email_verification_tokens" FROM "raseed_app";
GRANT SELECT, INSERT ON "email_verification_tokens" TO "raseed_app";
GRANT UPDATE ("usedAt") ON "email_verification_tokens" TO "raseed_app";

-- raseed_auth holds no default privileges: SELECT for the cross-tenant lookup by digest, INSERT for signup.
REVOKE ALL ON "email_verification_tokens" FROM "raseed_auth";
GRANT SELECT, INSERT ON "email_verification_tokens" TO "raseed_auth";

-- raseed_platform is in no ALTER DEFAULT PRIVILEGES; explicit, as M0 ruling 70 asks.
REVOKE ALL ON "email_verification_tokens" FROM "raseed_platform";

-- raseed_backup keeps the SELECT its default privileges give it (docker/provision-backup-role.sql), as on
-- every table, so the nightly dump carries this one.
