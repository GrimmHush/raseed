-- Rollback: forward-fix only. To undo, a new migration drops payment_refunds, terms_email_sends, terms_banner_states, terms_acceptances and terms_versions (in that order), the two trigger functions, and the payments_companyId_id_key index; no row is read by anything but M17c code.
-- M17c Task 1 (owner answers T1 to T8, P5, P9; controller rulings C3 to C8): terms versions held in the database,
-- the acceptance and notice records they need, and refunds as rows tied to the payment they refund.
--
-- C2 (D-119): the migration pattern pins a UTC session first. Nothing below depends on it.
SET TIME ZONE 'UTC';

-- ---------------------------------------------------------------------------
-- 1. terms_versions (T2, C3): platform-global like plan_prices (no tenant column, no RLS). Append-only by grant:
-- raseed_app reads it, raseed_platform reads and inserts (the legal:publish CLI), raseed_auth holds nothing. Only the
-- owner can UPDATE or DELETE. No row means dormant (C3). The CHECKs hold the version pattern (TERMS_VERSION_PATTERN in
-- packages/shared/src/terms.ts: plain string order is version order), effectiveAt >= publishedAt, and T3's 30 days for
-- a material change.
-- ---------------------------------------------------------------------------
CREATE TABLE "terms_versions" (
    "version" VARCHAR(40) NOT NULL,
    "publishedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveAt" TIMESTAMPTZ(3) NOT NULL,
    "isMaterial" BOOLEAN NOT NULL,
    "summaryEn" TEXT NOT NULL,
    "summaryAr" TEXT NOT NULL,
    "bodyEn" TEXT NOT NULL,
    "bodyAr" TEXT NOT NULL,
    "createdBy" VARCHAR(100) NOT NULL,

    CONSTRAINT "terms_versions_pkey" PRIMARY KEY ("version")
);

ALTER TABLE "terms_versions" ADD CONSTRAINT "terms_versions_version_format" CHECK ("version" ~ '^\d{4}-\d{2}-\d{2}(\.[1-9])?$');
ALTER TABLE "terms_versions" ADD CONSTRAINT "terms_versions_effective_after_published" CHECK ("effectiveAt" >= "publishedAt");
ALTER TABLE "terms_versions" ADD CONSTRAINT "terms_versions_material_notice" CHECK (NOT "isMaterial" OR "effectiveAt" >= "publishedAt" + INTERVAL '30 days');
ALTER TABLE "terms_versions" ADD CONSTRAINT "terms_versions_texts_not_empty" CHECK (
  btrim("summaryEn") <> '' AND btrim("summaryAr") <> '' AND btrim("bodyEn") <> '' AND btrim("bodyAr") <> ''
);

-- The server stamps publishedAt for every role but the owner, as plan_prices_created_now stamps createdAt
-- (20261215130000_m15_movement_value_trigger): the 30-day CHECK above reads it, so a back-dated publishedAt would let a
-- material change skip its notice. A BEFORE trigger runs before the CHECKs, so they judge the stamped value.
CREATE FUNCTION "terms_versions_published_now"() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER AS $$
BEGIN
  IF NOT pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
    NEW."publishedAt" := now();
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "terms_versions_published_now"
  BEFORE INSERT ON "terms_versions"
  FOR EACH ROW EXECUTE FUNCTION "terms_versions_published_now"();

-- ---------------------------------------------------------------------------
-- 2. payments: the composite key a refund names (D-014), so a refund can only name a payment of its own company.
-- Plain CREATE UNIQUE INDEX, not CONCURRENTLY: small at pilot size (as 20261216100000_m17_carryover's indexes). id is
-- already the primary key, so no existing row can violate it.
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX "payments_companyId_id_key" ON "payments"("companyId", "id");

-- ---------------------------------------------------------------------------
-- 3. The tenant tables.
-- ---------------------------------------------------------------------------
-- terms_acceptances (T1, T6, C5): one row per user per version, kept.
CREATE TABLE "terms_acceptances" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "version" VARCHAR(40) NOT NULL,
    "method" VARCHAR(20) NOT NULL,
    "acceptedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" VARCHAR(64),

    CONSTRAINT "terms_acceptances_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "terms_acceptances_userId_version_key" ON "terms_acceptances"("userId", "version");
CREATE INDEX "terms_acceptances_companyId_userId_idx" ON "terms_acceptances"("companyId", "userId");
ALTER TABLE "terms_acceptances" ADD CONSTRAINT "terms_acceptances_method_check" CHECK ("method" IN ('SIGNUP', 'CONTINUED_USE'));
ALTER TABLE "terms_acceptances" ADD CONSTRAINT "terms_acceptances_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "terms_acceptances" ADD CONSTRAINT "terms_acceptances_companyId_userId_fkey" FOREIGN KEY ("companyId", "userId") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "terms_acceptances" ADD CONSTRAINT "terms_acceptances_version_fkey" FOREIGN KEY ("version") REFERENCES "terms_versions"("version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- terms_banner_states (T3, C6): a manager's banner for one version.
CREATE TABLE "terms_banner_states" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "version" VARCHAR(40) NOT NULL,
    "firstSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seenCount" INTEGER NOT NULL DEFAULT 1,
    "dismissedAt" TIMESTAMPTZ(3),

    CONSTRAINT "terms_banner_states_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "terms_banner_states_userId_version_key" ON "terms_banner_states"("userId", "version");
CREATE INDEX "terms_banner_states_companyId_userId_idx" ON "terms_banner_states"("companyId", "userId");
ALTER TABLE "terms_banner_states" ADD CONSTRAINT "terms_banner_states_seen_count_not_negative" CHECK ("seenCount" >= 0);
ALTER TABLE "terms_banner_states" ADD CONSTRAINT "terms_banner_states_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "terms_banner_states" ADD CONSTRAINT "terms_banner_states_companyId_userId_fkey" FOREIGN KEY ("companyId", "userId") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "terms_banner_states" ADD CONSTRAINT "terms_banner_states_version_fkey" FOREIGN KEY ("version") REFERENCES "terms_versions"("version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- terms_email_sends (T3, C4): one terms-change email to one manager, its send result and its delivery status.
CREATE TABLE "terms_email_sends" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "noticeId" UUID,
    "userId" UUID NOT NULL,
    "version" VARCHAR(40) NOT NULL,
    "locale" VARCHAR(5) NOT NULL,
    "providerMessageId" VARCHAR(100),
    "sendStatus" VARCHAR(10) NOT NULL DEFAULT 'PENDING',
    "deliveryStatus" VARCHAR(40),
    "deliveryAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "terms_email_sends_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "terms_email_sends_providerMessageId_key" ON "terms_email_sends"("providerMessageId");
CREATE UNIQUE INDEX "terms_email_sends_userId_version_key" ON "terms_email_sends"("userId", "version");
CREATE INDEX "terms_email_sends_companyId_userId_idx" ON "terms_email_sends"("companyId", "userId");
CREATE INDEX "terms_email_sends_noticeId_idx" ON "terms_email_sends"("noticeId");
ALTER TABLE "terms_email_sends" ADD CONSTRAINT "terms_email_sends_send_status_check" CHECK ("sendStatus" IN ('PENDING', 'SENT', 'FAILED'));
ALTER TABLE "terms_email_sends" ADD CONSTRAINT "terms_email_sends_locale_check" CHECK ("locale" IN ('ar', 'en'));
ALTER TABLE "terms_email_sends" ADD CONSTRAINT "terms_email_sends_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "terms_email_sends" ADD CONSTRAINT "terms_email_sends_noticeId_fkey" FOREIGN KEY ("noticeId") REFERENCES "billing_notices"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "terms_email_sends" ADD CONSTRAINT "terms_email_sends_companyId_userId_fkey" FOREIGN KEY ("companyId", "userId") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "terms_email_sends" ADD CONSTRAINT "terms_email_sends_version_fkey" FOREIGN KEY ("version") REFERENCES "terms_versions"("version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- payment_refunds (P5, P9, C8): one refund of one payment, insert-only.
CREATE TABLE "payment_refunds" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "paymentId" UUID NOT NULL,
    "amountKes" INTEGER NOT NULL,
    "reason" VARCHAR(30) NOT NULL,
    "note" VARCHAR(500),
    "overrideNote" VARCHAR(500),
    "endAccess" VARCHAR(12) NOT NULL,
    "providerRef" VARCHAR(100),
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recordedBy" VARCHAR(100) NOT NULL,

    CONSTRAINT "payment_refunds_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "payment_refunds_companyId_paymentId_idx" ON "payment_refunds"("companyId", "paymentId");
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_amount_positive" CHECK ("amountKes" > 0);
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_reason_check" CHECK ("reason" IN ('TERMS_CHANGE', 'FORGOT_TO_CANCEL', 'WRONG_PLAN', 'NOT_AS_PROMISED'));
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_end_access_check" CHECK ("endAccess" IN ('NOW', 'PERIOD_END', 'NONE'));
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_companyId_paymentId_fkey" FOREIGN KEY ("companyId", "paymentId") REFERENCES "payments"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- P9: the refunds of one payment never total more than it paid. Checked per row as it is inserted, by the inserting
-- role under its own RLS (SECURITY INVOKER: a tenant sees only its own payment and refunds, which are the ones that
-- count). Two concurrent refunds of one payment could each pass; the refund command serialises on the company lock.
CREATE FUNCTION "payment_refunds_within_payment"() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE
  paid integer;
  refunded bigint;
BEGIN
  SELECT "amountKes" INTO paid FROM "payments" WHERE "id" = NEW."paymentId" AND "companyId" = NEW."companyId";
  IF paid IS NULL THEN
    RAISE EXCEPTION 'payment_refunds: payment % is not visible', NEW."paymentId" USING ERRCODE = '23503';
  END IF;
  SELECT COALESCE(sum("amountKes"), 0) INTO refunded FROM "payment_refunds" WHERE "paymentId" = NEW."paymentId";
  IF refunded + NEW."amountKes" > paid THEN
    RAISE EXCEPTION 'payment_refunds: % KES would take payment % past its % KES (% already refunded)', NEW."amountKes", NEW."paymentId", paid, refunded
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "payment_refunds_within_payment"
  BEFORE INSERT ON "payment_refunds"
  FOR EACH ROW EXECUTE FUNCTION "payment_refunds_within_payment"();

-- ---------------------------------------------------------------------------
-- 4. Row Level Security on the four tenant tables, as every tenant table (rls.e2e-spec.ts coverage guard).
-- ---------------------------------------------------------------------------
ALTER TABLE "terms_acceptances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "terms_acceptances" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "terms_acceptances"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());
-- Signup writes the SIGNUP row inside its own transaction, which runs as raseed_auth before any tenant exists
-- (cross-tenant call 1 in auth.service.ts), as it writes the first email_verification_tokens row. INSERT only: no
-- SELECT policy, so the pre-authentication role can never read anyone's acceptance or IP (signup inserts without
-- RETURNING).
CREATE POLICY "auth_bootstrap" ON "terms_acceptances"
  FOR INSERT TO "raseed_auth" WITH CHECK (true);

ALTER TABLE "terms_banner_states" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "terms_banner_states" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "terms_banner_states"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

ALTER TABLE "terms_email_sends" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "terms_email_sends" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "terms_email_sends"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());
-- C4: the Resend webhook has no tenant. It finds the send's company by providerMessageId through the platform role
-- (PlatformDirectoryService), then updates the row inside that company's tenant transaction, as the Paystack webhook
-- finds an attempt (20261204130000_m6_platform_role's platform_directory policies).
CREATE POLICY "platform_directory" ON "terms_email_sends" FOR SELECT TO "raseed_platform" USING (true);

ALTER TABLE "payment_refunds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_refunds" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "payment_refunds"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- 5. Grants. docker/init-db.sql's default privileges hand raseed_app SELECT, INSERT, UPDATE and DELETE on every new
-- table, so everything is revoked first and re-granted narrowly. raseed_backup keeps the SELECT its default privileges
-- give it (docker/provision-backup-role.sql), so the dump carries every table.
-- ---------------------------------------------------------------------------
REVOKE ALL ON "terms_versions", "terms_acceptances", "terms_banner_states", "terms_email_sends", "payment_refunds" FROM PUBLIC;
REVOKE ALL ON "terms_versions", "terms_acceptances", "terms_banner_states", "terms_email_sends", "payment_refunds" FROM "raseed_app";
REVOKE ALL ON "terms_versions", "terms_acceptances", "terms_banner_states", "terms_email_sends", "payment_refunds" FROM "raseed_auth";
REVOKE ALL ON "terms_versions", "terms_acceptances", "terms_banner_states", "terms_email_sends", "payment_refunds" FROM "raseed_platform";

GRANT SELECT ON "terms_versions" TO "raseed_app";
GRANT SELECT, INSERT ON "terms_versions" TO "raseed_platform";

GRANT SELECT, INSERT ON "terms_acceptances" TO "raseed_app";
GRANT UPDATE ("ip") ON "terms_acceptances" TO "raseed_app";
GRANT INSERT ON "terms_acceptances" TO "raseed_auth";

GRANT SELECT, INSERT ON "terms_banner_states" TO "raseed_app";
GRANT UPDATE ("lastSeenAt", "seenCount", "dismissedAt") ON "terms_banner_states" TO "raseed_app";

GRANT SELECT, INSERT ON "terms_email_sends" TO "raseed_app";
GRANT UPDATE ("providerMessageId", "sendStatus", "deliveryStatus", "deliveryAt") ON "terms_email_sends" TO "raseed_app";
GRANT SELECT ON "terms_email_sends" TO "raseed_platform";

GRANT SELECT, INSERT ON "payment_refunds" TO "raseed_app";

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
    WHERE c.relname IN ('terms_versions', 'terms_acceptances', 'terms_banner_states', 'terms_email_sends', 'payment_refunds')
      AND c.relnamespace = 'public'::regnamespace
      AND (a.grantee = 0
        OR (a.grantee = 'raseed_auth'::regrole AND NOT (c.relname = 'terms_acceptances' AND a.privilege_type = 'INSERT'))
        OR (a.grantee = 'raseed_platform'::regrole
            AND NOT ((c.relname = 'terms_versions' AND a.privilege_type IN ('SELECT', 'INSERT'))
                  OR (c.relname = 'terms_email_sends' AND a.privilege_type = 'SELECT')))
        OR (a.grantee = 'raseed_app'::regrole
            AND NOT ((c.relname = 'terms_versions' AND a.privilege_type = 'SELECT')
                  OR (c.relname <> 'terms_versions' AND a.privilege_type IN ('SELECT', 'INSERT')))))
    UNION ALL
    SELECT 'column ' || c.relname::text || '.' || t.attname::text || ' ' || pg_get_userbyid(a.grantee) || ' ' || a.privilege_type
    FROM pg_class c
    JOIN pg_attribute t ON t.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE c.relname IN ('terms_versions', 'terms_acceptances', 'terms_banner_states', 'terms_email_sends', 'payment_refunds')
      AND c.relnamespace = 'public'::regnamespace
      AND a.grantee IN ('raseed_app'::regrole, 'raseed_auth'::regrole, 'raseed_platform'::regrole)
      AND NOT (a.grantee = 'raseed_app'::regrole AND a.privilege_type = 'UPDATE'
               AND ((c.relname = 'terms_acceptances' AND t.attname = 'ip')
                 OR (c.relname = 'terms_banner_states' AND t.attname IN ('lastSeenAt', 'seenCount', 'dismissedAt'))
                 OR (c.relname = 'terms_email_sends' AND t.attname IN ('providerMessageId', 'sendStatus', 'deliveryStatus', 'deliveryAt'))))
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'the M17c tables grant an unexpected privilege: %', offenders;
  END IF;
END $$;
