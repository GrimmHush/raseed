-- M8 Task 11 (R8, R10): forgot-password by email. One row per reset link. Only the SHA-256 hex digest of
-- the token is stored; the token itself exists only in the email. A row is spent by setting "usedAt":
-- on redemption, and when a newer request voids the older unused links. Rows are never deleted by the app.

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "usedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_tokenHash_key" ON "password_reset_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_companyId_userId_idx" ON "password_reset_tokens"("companyId", "userId");

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey (composite, D-014: a token can only name a user of its own company)
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_companyId_userId_fkey" FOREIGN KEY ("companyId", "userId") REFERENCES "users"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Invariants: a lowercase hex digest, and an expiry after creation.
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_hash_hex"
  CHECK ("tokenHash" ~ '^[0-9a-f]{64}$');
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_expiry_after_creation"
  CHECK ("expiresAt" > "createdAt");

-- ---------------------------------------------------------------------------
-- Row Level Security, following 20261107054430_m0_rls.
-- ---------------------------------------------------------------------------
ALTER TABLE "password_reset_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "password_reset_tokens" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "password_reset_tokens"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());
-- The reset form has no tenant: the link is looked up by its digest across companies, as login looks up
-- users. Copied from the users policy, narrowed to SELECT: raseed_auth never writes this table.
CREATE POLICY "auth_bootstrap" ON "password_reset_tokens"
  FOR SELECT TO "raseed_auth" USING (true);

-- ---------------------------------------------------------------------------
-- Grants. docker/init-db.sql's default privileges give raseed_app table-level SELECT, INSERT, UPDATE and
-- DELETE; start from nothing and grant exactly what the tenant-side code needs: issue (INSERT), look up
-- (SELECT), and spend a link by setting "usedAt" (UPDATE on that column only). No DELETE, and no rewrite of
-- a digest or an expiry.
-- ---------------------------------------------------------------------------
REVOKE ALL ON "password_reset_tokens" FROM "raseed_app";
GRANT SELECT, INSERT ON "password_reset_tokens" TO "raseed_app";
GRANT UPDATE ("usedAt") ON "password_reset_tokens" TO "raseed_app";

-- raseed_auth holds no default privileges: SELECT only, for the cross-tenant lookup by digest.
REVOKE ALL ON "password_reset_tokens" FROM "raseed_auth";
GRANT SELECT ON "password_reset_tokens" TO "raseed_auth";

-- raseed_platform is in no ALTER DEFAULT PRIVILEGES; explicit, as M0 ruling 70 asks.
REVOKE ALL ON "password_reset_tokens" FROM "raseed_platform";
