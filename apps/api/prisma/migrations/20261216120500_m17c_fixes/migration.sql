-- Rollback: forward-fix only. To undo, a new migration restores 20261216120000_m17c_terms_refunds's single-column terms_email_sends_noticeId_fkey, auth_bootstrap policy, refund trigger function and table-wide platform SELECT on terms_email_sends, then drops the terms_versions_rules trigger and function and the billing_notices_companyId_id_key index.
-- M17c Task 1, fix round 1 (review of 20261216120000_m17c_terms_refunds). Expand-only: one index, one composite key in
-- place of a single-column one, two trigger functions, one narrower policy, narrower grants. No row is rewritten.
--
-- C2 (D-119): the migration pattern pins a UTC session first. Nothing below depends on it.
SET TIME ZONE 'UTC';

-- ---------------------------------------------------------------------------
-- 1. I1: a terms email names its billing notice by the composite (companyId, id) (D-014), so it can never name another
-- company's notice. noticeId is nullable: MATCH SIMPLE leaves a row with no notice unchecked, as intended. Plain
-- CREATE UNIQUE INDEX, not CONCURRENTLY: billing_notices is small (one row per company per notice); id is already
-- the primary key, so no existing row can violate it. Every existing terms_email_sends row was written by
-- BillingNoticesService.reserveTermsSends with the notice's own companyId, so the new key validates.
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX "billing_notices_companyId_id_key" ON "billing_notices"("companyId", "id");
ALTER TABLE "terms_email_sends" DROP CONSTRAINT "terms_email_sends_noticeId_fkey";
ALTER TABLE "terms_email_sends" ADD CONSTRAINT "terms_email_sends_companyId_noticeId_fkey" FOREIGN KEY ("companyId", "noticeId") REFERENCES "billing_notices"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 2. M1: two refunds of one payment at once cannot together pass what was paid. Each insert first takes a
-- transaction-scoped advisory lock on its payment, so the second waits for the first to commit and then sums its row.
-- Under READ COMMITTED (the app's level) each statement takes a fresh snapshot after the lock is granted.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "payment_refunds_within_payment"() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE
  paid integer;
  refunded bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('payment_refunds:' || NEW."paymentId"::text));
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

-- ---------------------------------------------------------------------------
-- 3. M2: the pre-authentication role writes the SIGNUP row only. A CONTINUED_USE row is written after
-- authentication, as the app role (T6); one forged by raseed_auth would stand in for it for good (one row per user and
-- version).
-- ---------------------------------------------------------------------------
DROP POLICY "auth_bootstrap" ON "terms_acceptances";
CREATE POLICY "auth_bootstrap" ON "terms_acceptances"
  FOR INSERT TO "raseed_auth" WITH CHECK ("method" = 'SIGNUP');

-- ---------------------------------------------------------------------------
-- 4. M6, I3: the publishing rules the CLI checks (termsVersionProblems), held by the database for anyone who is not
-- the owner (the migrations, fixtures and runbook SQL), under one advisory lock so two publishers cannot both pass:
--   - the label is a real calendar date (terms_versions_label_date);
--   - the label's day is not after the publication day in Africa/Nairobi (terms_versions_label_date);
--   - versions only increase (terms_versions_increasing; the format makes text order the version order);
--   - a new version never takes effect before the latest one (terms_versions_not_before_latest).
-- Named after terms_versions_published_now, so it runs after it (BEFORE triggers fire in name order) and sees the
-- server's publishedAt. Each refusal is SQLSTATE 23514 with the message a CHECK would give, naming the rule.
-- ---------------------------------------------------------------------------
CREATE FUNCTION "terms_versions_rules"() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE
  label_day date;
  latest_version text;
  latest_effective timestamptz;
BEGIN
  IF pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('terms_versions:publish'));
  BEGIN
    label_day := to_date(left(NEW."version", 10), 'YYYY-MM-DD');
  EXCEPTION WHEN others THEN
    label_day := NULL;
  END;
  IF label_day IS NULL OR to_char(label_day, 'YYYY-MM-DD') <> left(NEW."version", 10) THEN
    RAISE EXCEPTION 'new row for relation "terms_versions" violates check constraint "terms_versions_label_date": % is not a real date', NEW."version"
      USING ERRCODE = '23514', TABLE = 'terms_versions', CONSTRAINT = 'terms_versions_label_date';
  END IF;
  IF label_day > (NEW."publishedAt" AT TIME ZONE 'Africa/Nairobi')::date THEN
    RAISE EXCEPTION 'new row for relation "terms_versions" violates check constraint "terms_versions_label_date": % is dated after its publication day in Africa/Nairobi, %',
      NEW."version", (NEW."publishedAt" AT TIME ZONE 'Africa/Nairobi')::date
      USING ERRCODE = '23514', TABLE = 'terms_versions', CONSTRAINT = 'terms_versions_label_date';
  END IF;
  SELECT max("version" COLLATE "C"), max("effectiveAt") INTO latest_version, latest_effective FROM "terms_versions";
  IF latest_version IS NOT NULL AND NEW."version" COLLATE "C" <= latest_version COLLATE "C" THEN
    RAISE EXCEPTION 'new row for relation "terms_versions" violates check constraint "terms_versions_increasing": % is not later than the latest published version, %',
      NEW."version", latest_version
      USING ERRCODE = '23514', TABLE = 'terms_versions', CONSTRAINT = 'terms_versions_increasing';
  END IF;
  IF latest_effective IS NOT NULL AND NEW."effectiveAt" < latest_effective THEN
    RAISE EXCEPTION 'new row for relation "terms_versions" violates check constraint "terms_versions_not_before_latest": % takes effect before the latest published version, at %',
      NEW."version", latest_effective
      USING ERRCODE = '23514', TABLE = 'terms_versions', CONSTRAINT = 'terms_versions_not_before_latest';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "terms_versions_rules"
  BEFORE INSERT ON "terms_versions"
  FOR EACH ROW EXECUTE FUNCTION "terms_versions_rules"();

-- ---------------------------------------------------------------------------
-- 5. M4: the platform role reads three columns of terms_email_sends, all the Resend webhook's lookup needs
-- (PlatformDirectoryService.findTermsEmailSendCompany: providerMessageId in, companyId out), and no user, locale or
-- delivery detail.
-- ---------------------------------------------------------------------------
REVOKE ALL ON "terms_email_sends" FROM "raseed_platform";
GRANT SELECT ("id", "companyId", "providerMessageId") ON "terms_email_sends" TO "raseed_platform";

-- ---------------------------------------------------------------------------
-- 6. The ACLs of the M17c tables hold exactly what 20261216120000_m17c_terms_refunds granted, but the platform role's
-- table-wide SELECT on terms_email_sends is now the three columns above.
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
            AND NOT (c.relname = 'terms_versions' AND a.privilege_type IN ('SELECT', 'INSERT')))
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
      AND NOT (a.grantee = 'raseed_platform'::regrole AND a.privilege_type = 'SELECT'
               AND c.relname = 'terms_email_sends' AND t.attname IN ('id', 'companyId', 'providerMessageId'))
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'the M17c tables grant an unexpected privilege: %', offenders;
  END IF;
  -- And the platform role does hold those three columns (a REVOKE that also lost the GRANT would pass the check above).
  IF NOT (has_column_privilege('raseed_platform', 'terms_email_sends', 'id', 'SELECT')
          AND has_column_privilege('raseed_platform', 'terms_email_sends', 'companyId', 'SELECT')
          AND has_column_privilege('raseed_platform', 'terms_email_sends', 'providerMessageId', 'SELECT')
          AND NOT has_column_privilege('raseed_platform', 'terms_email_sends', 'userId', 'SELECT')) THEN
    RAISE EXCEPTION 'raseed_platform must read exactly id, companyId and providerMessageId of terms_email_sends';
  END IF;
END $$;
