-- Rollback: drop provider_adjustments, provider_transactions and provider_subscriptions, in that order. Nothing else refers to them, and the previous release's API neither reads nor writes them. Rows in them are then lost; Paddle keeps its own record of every subscription, payment and refund.
-- M31 Task 2 (D-201): what a payment provider that sells to the customer itself (Paddle) says about a company: its
-- subscriptions, its payments and its refunds. Expand-only: three new tenant tables. The KES tables (invoices, payments,
-- payment_refunds) are not changed, so no existing total can count a USD amount as shillings.
--
-- C2 (D-119): the migration pattern pins a UTC session first. Nothing below depends on it.
SET TIME ZONE 'UTC';

-- ---------------------------------------------------------------------------
-- 1. provider_subscriptions: the latest state of each subscription. A company should have one live row, but there is no
-- constraint: two checkouts paid at once are a fact to record and raise, not one to refuse after the money is taken.
-- ---------------------------------------------------------------------------
CREATE TABLE "provider_subscriptions" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "provider" VARCHAR(20) NOT NULL,
    "subscriptionId" VARCHAR(100) NOT NULL,
    "customerId" VARCHAR(100) NOT NULL,
    "status" VARCHAR(10) NOT NULL,
    "items" JSONB NOT NULL,
    "nextBilledAt" TIMESTAMPTZ(3),
    "cancelsAt" TIMESTAMPTZ(3),
    "canceledAt" TIMESTAMPTZ(3),
    "lastEventAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provider_subscriptions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "provider_subscriptions_provider_subscriptionId_key" ON "provider_subscriptions"("provider", "subscriptionId");
CREATE INDEX "provider_subscriptions_companyId_status_idx" ON "provider_subscriptions"("companyId", "status");
ALTER TABLE "provider_subscriptions" ADD CONSTRAINT "provider_subscriptions_status_check" CHECK ("status" IN ('active', 'canceled', 'past_due', 'paused', 'trialing'));
ALTER TABLE "provider_subscriptions" ADD CONSTRAINT "provider_subscriptions_items_array" CHECK (jsonb_typeof("items") = 'array');
ALTER TABLE "provider_subscriptions" ADD CONSTRAINT "provider_subscriptions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 2. provider_transactions: a checkout from the moment we open it (OPEN, with our reference and what was asked for), and
-- every payment taken (COMPLETED). A renewal is only ever COMPLETED and has no reference of its own.
-- Amounts are exact, in the currency's smallest unit.
-- ---------------------------------------------------------------------------
CREATE TABLE "provider_transactions" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "provider" VARCHAR(20) NOT NULL,
    "status" VARCHAR(10) NOT NULL,
    "reference" VARCHAR(100),
    "transactionId" VARCHAR(100),
    "subscriptionId" VARCHAR(100),
    "origin" VARCHAR(100),
    "requested" JSONB,
    "invoiceNumber" VARCHAR(100),
    "currency" VARCHAR(3),
    "netMinor" INTEGER,
    "taxMinor" INTEGER,
    "totalMinor" INTEGER,
    "periodStartsAt" TIMESTAMPTZ(3),
    "periodEndsAt" TIMESTAMPTZ(3),
    "paidAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provider_transactions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "provider_transactions_provider_reference_key" ON "provider_transactions"("provider", "reference");
CREATE UNIQUE INDEX "provider_transactions_provider_transactionId_key" ON "provider_transactions"("provider", "transactionId");
CREATE UNIQUE INDEX "provider_transactions_companyId_id_key" ON "provider_transactions"("companyId", "id");
CREATE INDEX "provider_transactions_companyId_paidAt_idx" ON "provider_transactions"("companyId", "paidAt");
ALTER TABLE "provider_transactions" ADD CONSTRAINT "provider_transactions_status_check" CHECK ("status" IN ('OPEN', 'COMPLETED'));
ALTER TABLE "provider_transactions" ADD CONSTRAINT "provider_transactions_open_shape" CHECK (
  "status" <> 'OPEN' OR ("reference" IS NOT NULL AND "requested" IS NOT NULL AND "paidAt" IS NULL AND "totalMinor" IS NULL)
);
ALTER TABLE "provider_transactions" ADD CONSTRAINT "provider_transactions_completed_shape" CHECK (
  "status" <> 'COMPLETED' OR ("transactionId" IS NOT NULL AND "currency" IS NOT NULL AND "paidAt" IS NOT NULL
    AND "netMinor" IS NOT NULL AND "taxMinor" IS NOT NULL AND "totalMinor" IS NOT NULL AND "netMinor" + "taxMinor" = "totalMinor")
);
ALTER TABLE "provider_transactions" ADD CONSTRAINT "provider_transactions_period_order" CHECK (
  ("periodStartsAt" IS NULL) = ("periodEndsAt" IS NULL) AND ("periodEndsAt" IS NULL OR "periodEndsAt" > "periodStartsAt")
);
ALTER TABLE "provider_transactions" ADD CONSTRAINT "provider_transactions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 3. provider_adjustments: refunds, credits and chargebacks, each with its latest status. Tied to a payment of the same
-- company by the composite key (D-014).
-- ---------------------------------------------------------------------------
CREATE TABLE "provider_adjustments" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "provider" VARCHAR(20) NOT NULL,
    "adjustmentId" VARCHAR(100) NOT NULL,
    "transactionRowId" UUID NOT NULL,
    "action" VARCHAR(100) NOT NULL,
    "status" VARCHAR(100) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "taxMinor" INTEGER NOT NULL,
    "totalMinor" INTEGER NOT NULL,
    "lastEventAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provider_adjustments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "provider_adjustments_provider_adjustmentId_key" ON "provider_adjustments"("provider", "adjustmentId");
CREATE INDEX "provider_adjustments_companyId_transactionRowId_idx" ON "provider_adjustments"("companyId", "transactionRowId");
ALTER TABLE "provider_adjustments" ADD CONSTRAINT "provider_adjustments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "provider_adjustments" ADD CONSTRAINT "provider_adjustments_companyId_transactionRowId_fkey" FOREIGN KEY ("companyId", "transactionRowId") REFERENCES "provider_transactions"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 4. Row Level Security, as every tenant table. The webhook has no tenant: it finds the company by our reference, the
-- transaction id or the subscription id through the platform role (the columns granted below), then writes inside that
-- company's tenant transaction.
-- ---------------------------------------------------------------------------
ALTER TABLE "provider_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "provider_subscriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "provider_subscriptions"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());
CREATE POLICY "platform_directory" ON "provider_subscriptions" FOR SELECT TO "raseed_platform" USING (true);

ALTER TABLE "provider_transactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "provider_transactions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "provider_transactions"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());
CREATE POLICY "platform_directory" ON "provider_transactions" FOR SELECT TO "raseed_platform" USING (true);

ALTER TABLE "provider_adjustments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "provider_adjustments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "provider_adjustments"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- 5. Grants. docker/init-db.sql's default privileges hand raseed_app everything on a new table, so all is revoked first.
-- No role deletes a row, and what identifies a row or a payment's amount is never updated once written.
-- ---------------------------------------------------------------------------
REVOKE ALL ON "provider_subscriptions", "provider_transactions", "provider_adjustments" FROM PUBLIC;
REVOKE ALL ON "provider_subscriptions", "provider_transactions", "provider_adjustments" FROM "raseed_app";
REVOKE ALL ON "provider_subscriptions", "provider_transactions", "provider_adjustments" FROM "raseed_auth";
REVOKE ALL ON "provider_subscriptions", "provider_transactions", "provider_adjustments" FROM "raseed_platform";

GRANT SELECT, INSERT ON "provider_subscriptions", "provider_transactions", "provider_adjustments" TO "raseed_app";
GRANT UPDATE ("customerId", "status", "items", "nextBilledAt", "cancelsAt", "canceledAt", "lastEventAt") ON "provider_subscriptions" TO "raseed_app";
-- An OPEN checkout becomes COMPLETED in place, so its amounts must be writable; the trigger below makes that once only.
GRANT UPDATE ("status", "transactionId", "subscriptionId", "origin", "invoiceNumber", "currency", "netMinor", "taxMinor", "totalMinor", "periodStartsAt", "periodEndsAt", "paidAt") ON "provider_transactions" TO "raseed_app";
GRANT UPDATE ("status", "lastEventAt") ON "provider_adjustments" TO "raseed_app";

GRANT SELECT ("id", "companyId", "provider", "subscriptionId") ON "provider_subscriptions" TO "raseed_platform";
GRANT SELECT ("id", "companyId", "provider", "reference", "transactionId") ON "provider_transactions" TO "raseed_platform";

-- A payment taken is a record: once COMPLETED, a row never changes.
CREATE FUNCTION "provider_transactions_completed_is_final"() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER AS $$
BEGIN
  RAISE EXCEPTION 'provider_transactions: % is completed and cannot change', OLD."id" USING ERRCODE = '23514';
END $$;

CREATE TRIGGER "provider_transactions_completed_is_final"
  BEFORE UPDATE ON "provider_transactions"
  FOR EACH ROW WHEN (OLD."status" = 'COMPLETED') EXECUTE FUNCTION "provider_transactions_completed_is_final"();

-- ---------------------------------------------------------------------------
-- 6. The ACLs hold exactly that for the three request roles (table- and column-level), and nothing for PUBLIC.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  offenders text;
BEGIN
  SELECT string_agg(holder, ', ') INTO offenders FROM (
    SELECT c.relname::text || ' ' || CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END
             || ' ' || a.privilege_type AS holder
    FROM pg_class c
    CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE c.relname IN ('provider_subscriptions', 'provider_transactions', 'provider_adjustments')
      AND c.relnamespace = 'public'::regnamespace
      AND (a.grantee = 0
        OR a.grantee IN ('raseed_auth'::regrole, 'raseed_platform'::regrole)
        OR (a.grantee = 'raseed_app'::regrole AND a.privilege_type NOT IN ('SELECT', 'INSERT')))
    UNION ALL
    SELECT 'column ' || c.relname::text || '.' || t.attname::text || ' ' || pg_get_userbyid(a.grantee) || ' ' || a.privilege_type
    FROM pg_class c
    JOIN pg_attribute t ON t.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE c.relname IN ('provider_subscriptions', 'provider_transactions', 'provider_adjustments')
      AND c.relnamespace = 'public'::regnamespace
      AND a.grantee IN ('raseed_app'::regrole, 'raseed_auth'::regrole, 'raseed_platform'::regrole)
      AND NOT (a.grantee = 'raseed_app'::regrole AND a.privilege_type = 'UPDATE'
               AND ((c.relname = 'provider_subscriptions' AND t.attname IN ('customerId', 'status', 'items', 'nextBilledAt', 'cancelsAt', 'canceledAt', 'lastEventAt'))
                 OR (c.relname = 'provider_transactions' AND t.attname IN ('status', 'transactionId', 'subscriptionId', 'origin', 'invoiceNumber', 'currency', 'netMinor', 'taxMinor', 'totalMinor', 'periodStartsAt', 'periodEndsAt', 'paidAt'))
                 OR (c.relname = 'provider_adjustments' AND t.attname IN ('status', 'lastEventAt'))))
      AND NOT (a.grantee = 'raseed_platform'::regrole AND a.privilege_type = 'SELECT'
               AND ((c.relname = 'provider_subscriptions' AND t.attname IN ('id', 'companyId', 'provider', 'subscriptionId'))
                 OR (c.relname = 'provider_transactions' AND t.attname IN ('id', 'companyId', 'provider', 'reference', 'transactionId'))))
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'the M31 Paddle tables grant an unexpected privilege: %', offenders;
  END IF;
END $$;
