-- M14 (O1, Ruling M14-g, D-110): optional two-step sign-in (TOTP) for tenant users. The authenticator secret
-- lives in its own tenant table, user_mfa, which the pre-authentication role raseed_auth cannot read; the password
-- step only needs "is this user enrolled?", which is users."mfaEnabled" (raseed_auth already reads users).
-- Secrets are stored only encrypted (AES-256-GCM under TENANT_MFA_KEY, `v2.<kid>.…`, bound to the user id); a
-- recovery code is stored only as its sha256 hex.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "mfaEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "user_mfa" (
    "userId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "totpSecretEnc" TEXT,
    "totpPendingEnc" TEXT,
    "totpEnabledAt" TIMESTAMPTZ(3),
    "totpLastStep" BIGINT,
    "recoveryCodeHashes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "user_mfa_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_mfa_companyId_userId_key" ON "user_mfa"("companyId", "userId");

-- AddForeignKey
ALTER TABLE "user_mfa" ADD CONSTRAINT "user_mfa_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey (composite, D-014: an authenticator can only belong to a user of its own company)
ALTER TABLE "user_mfa" ADD CONSTRAINT "user_mfa_companyId_userId_fkey" FOREIGN KEY ("companyId", "userId") REFERENCES "users"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Row Level Security, as every tenant table (rls.e2e-spec.ts coverage guard). No auth_bootstrap policy: the
-- pre-authentication role never touches this table. The second sign-in step runs in a tenant context opened
-- from the signed challenge token's company.
-- ---------------------------------------------------------------------------
ALTER TABLE "user_mfa" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_mfa" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "user_mfa"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- Grants. raseed_app: enrol (INSERT), read, update the step, the secrets and the codes, and delete the row on
-- disable or a MANAGEMENT reset. raseed_auth and raseed_platform: nothing (explicit, as M0 ruling 70 asks).
-- raseed_backup keeps the SELECT its default privileges give it (docker/provision-backup-role.sql), so the nightly
-- dump carries this table; the secrets in it are encrypted under TENANT_MFA_KEY, which the dump does not hold.
-- ---------------------------------------------------------------------------
REVOKE ALL ON "user_mfa" FROM "raseed_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "user_mfa" TO "raseed_app";
REVOKE ALL ON "user_mfa" FROM "raseed_auth";
REVOKE ALL ON "user_mfa" FROM "raseed_platform";
