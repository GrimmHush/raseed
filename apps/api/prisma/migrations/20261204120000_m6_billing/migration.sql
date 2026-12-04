-- M6: billing schema (D-048, D-050, amendment A7, Ruling P-1). Three tenant tables (invoices,
-- payments, payment_attempts) with composite tenant references per D-014, and two
-- platform-global tables (payment_events, platform_admins) that the app and auth roles cannot
-- touch. The raseed_platform role and its policies come in Task 5's migration.

-- CreateEnum
CREATE TYPE "InvoiceKind" AS ENUM ('SUBSCRIPTION', 'UPGRADE', 'EXTRA_SEAT', 'SETUP_FEE');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('OPEN', 'PAID', 'VOID');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('MPESA', 'CARD', 'BANK_TRANSFER', 'OTHER');

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "nextInvoiceNumber" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "exportRequestedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "kind" "InvoiceKind" NOT NULL,
    "status" "InvoiceStatus" NOT NULL,
    "amountKes" INTEGER NOT NULL,
    "effect" JSONB NOT NULL,
    "description" VARCHAR(200) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),
    "voidedAt" TIMESTAMP(3),
    "provider" VARCHAR(20),
    "providerRef" VARCHAR(100),

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "amountKes" INTEGER NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "provider" VARCHAR(20),
    "providerRef" VARCHAR(100),
    "providerEventId" VARCHAR(100),
    "paidAt" TIMESTAMP(3) NOT NULL,
    "recordedById" UUID,
    "platformAdminId" UUID,
    "note" VARCHAR(500),

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_attempts" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "provider" VARCHAR(20) NOT NULL,
    "providerRef" VARCHAR(100) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_events" (
    "provider" VARCHAR(20) NOT NULL,
    "eventId" VARCHAR(100) NOT NULL,
    "reference" VARCHAR(100),
    "outcome" VARCHAR(20) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_events_pkey" PRIMARY KEY ("provider","eventId")
);

-- CreateTable
CREATE TABLE "platform_admins" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sessionVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_admins_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "invoices_companyId_status_idx" ON "invoices"("companyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_companyId_id_key" ON "invoices"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_companyId_number_key" ON "invoices"("companyId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_provider_providerRef_key" ON "invoices"("provider", "providerRef");

-- CreateIndex
CREATE INDEX "payments_companyId_invoiceId_idx" ON "payments"("companyId", "invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "payments_companyId_provider_providerEventId_key" ON "payments"("companyId", "provider", "providerEventId");

-- CreateIndex
CREATE INDEX "payment_attempts_companyId_invoiceId_idx" ON "payment_attempts"("companyId", "invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "payment_attempts_provider_providerRef_key" ON "payment_attempts"("provider", "providerRef");

-- CreateIndex
CREATE UNIQUE INDEX "platform_admins_email_key" ON "platform_admins"("email");

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_companyId_invoiceId_fkey" FOREIGN KEY ("companyId", "invoiceId") REFERENCES "invoices"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_companyId_recordedById_fkey" FOREIGN KEY ("companyId", "recordedById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_platformAdminId_fkey" FOREIGN KEY ("platformAdminId") REFERENCES "platform_admins"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_companyId_invoiceId_fkey" FOREIGN KEY ("companyId", "invoiceId") REFERENCES "invoices"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- Invariants the app role cannot repair once written. Money is whole KES.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_amount_not_negative" CHECK ("amountKes" >= 0);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_number_positive" CHECK ("number" > 0);
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_positive" CHECK ("amountKes" > 0);
ALTER TABLE "companies" ADD CONSTRAINT "companies_next_invoice_number_positive" CHECK ("nextInvoiceNumber" > 0);

-- ---------------------------------------------------------------------------
-- Row Level Security, following 20261107054430_m0_rls. No auth_bootstrap policy.
-- ---------------------------------------------------------------------------
ALTER TABLE "invoices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoices" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "invoices"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "payments"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

ALTER TABLE "payment_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_attempts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "payment_attempts"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- Grants (D-050, A7). docker/init-db.sql's default privileges hand raseed_app SELECT, INSERT,
-- UPDATE and DELETE on every new table, so everything is revoked first and re-granted narrowly.
-- An invoice changes status (OPEN -> PAID or VOID) but is never deleted; a payment or a payment
-- attempt is never rewritten or removed.
-- ---------------------------------------------------------------------------
REVOKE ALL ON "invoices", "payments", "payment_attempts" FROM "raseed_app";
GRANT SELECT, INSERT, UPDATE ON "invoices" TO "raseed_app";
GRANT SELECT, INSERT ON "payments" TO "raseed_app";
GRANT SELECT, INSERT ON "payment_attempts" TO "raseed_app";

-- Platform-global tables: no tenant column and no RLS, so neither request role may hold
-- anything on them. Task 5 grants the raseed_platform role what it needs.
REVOKE ALL ON "payment_events", "platform_admins" FROM "raseed_app";
REVOKE ALL ON "payment_events", "platform_admins" FROM "raseed_auth";

-- subscriptions: the clock's write-through (D-048) updates the row as raseed_app. It already
-- holds table-level UPDATE through the default privileges; this keeps the dependency explicit.
GRANT UPDATE ON "subscriptions" TO "raseed_app";

-- ---------------------------------------------------------------------------
-- raseed_auth holds nothing on the new tables, and raseed_app nothing on the global ones
-- (table- and column-level ACLs).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  offenders text;
BEGIN
  SELECT string_agg(DISTINCT holder, ', ') INTO offenders FROM (
    SELECT a.grantee::regrole::text || ' on ' || c.relname::text AS holder
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE n.nspname = 'public'
      AND ((c.relname IN ('invoices', 'payments', 'payment_attempts', 'payment_events', 'platform_admins')
            AND a.grantee = 'raseed_auth'::regrole)
        OR (c.relname IN ('payment_events', 'platform_admins') AND a.grantee = 'raseed_app'::regrole))
    UNION ALL
    SELECT a.grantee::regrole::text || ' on ' || c.relname::text || '.' || t.attname::text
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute t ON t.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE n.nspname = 'public'
      AND ((c.relname IN ('invoices', 'payments', 'payment_attempts', 'payment_events', 'platform_admins')
            AND a.grantee = 'raseed_auth'::regrole)
        OR (c.relname IN ('payment_events', 'platform_admins') AND a.grantee = 'raseed_app'::regrole))
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'unexpected privilege on the M6 billing tables: %', offenders;
  END IF;
END $$;
