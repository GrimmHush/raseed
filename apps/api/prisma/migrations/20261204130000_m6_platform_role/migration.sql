-- M6 (D-055, amendment A7, Ruling P-7): grants and policies for the fourth login role,
-- raseed_platform -- payment webhooks and the platform-admin console. No schema change.
--
-- The role itself is NOT created here: raseed_owner, which runs migrations, has NOCREATEROLE
-- (D-004). docker/init-db.sql creates it on a fresh volume, ci.yml in CI, and
-- docker/m6-platform-role.sql on a volume that predates M6 -- as m0 relied on init-db.sql for
-- raseed_auth.

-- ---------------------------------------------------------------------------
-- Fail clearly, before anything else, if the role is missing.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'raseed_platform') THEN
    -- A failed migration is recorded as failed, and deploy refuses to run again until it is resolved:
    -- the message gives the resolve step as well as the fix (M6 final review, M4a). See docs/OPERATIONS-M6.md.
    RAISE EXCEPTION 'role raseed_platform does not exist. Create it first as the bootstrap superuser (ADMIN_DATABASE_URL): docker/m6-platform-role.sql on a development volume, or the production steps in docs/OPERATIONS-M6.md (a real password, CONNECT on this database, USAGE on schema public). Then mark this attempt rolled back with `prisma migrate resolve --rolled-back 20261204130000_m6_platform_role` (pnpm --filter @raseed/api exec prisma migrate resolve --rolled-back 20261204130000_m6_platform_role) and re-run the deploy.';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Cross-tenant READ policies, table-scoped as D-003's auth_bootstrap. The tenant_isolation
-- policies (TO PUBLIC) still apply to this role too, but with no app.current_company_id they
-- match nothing; these are what let it see every company. FOR SELECT only: the role holds no
-- write privilege on these tables (P-7), and a write a platform action causes runs through
-- BillingService inside runInTenant as raseed_app.
-- ---------------------------------------------------------------------------
CREATE POLICY "platform_directory" ON "companies"        FOR SELECT TO "raseed_platform" USING (true);
CREATE POLICY "platform_directory" ON "subscriptions"    FOR SELECT TO "raseed_platform" USING (true);
CREATE POLICY "platform_directory" ON "invoices"         FOR SELECT TO "raseed_platform" USING (true);
CREATE POLICY "platform_directory" ON "payments"         FOR SELECT TO "raseed_platform" USING (true);
CREATE POLICY "platform_directory" ON "payment_attempts" FOR SELECT TO "raseed_platform" USING (true);

-- ---------------------------------------------------------------------------
-- Grants. raseed_platform is in no ALTER DEFAULT PRIVILEGES, so it starts with nothing; the
-- REVOKE makes the starting point explicit rather than assumed (M0 ruling 70).
-- ---------------------------------------------------------------------------
REVOKE ALL ON "companies", "subscriptions", "invoices", "payments", "payment_attempts",
              "plans", "payment_events", "platform_admins" FROM "raseed_platform";

GRANT SELECT ON "companies", "subscriptions", "invoices", "payments", "payment_attempts", "plans"
  TO "raseed_platform";

-- Platform-global, no RLS: the webhook's idempotency log and the operator accounts. No DELETE.
GRANT SELECT, INSERT, UPDATE ON "payment_events", "platform_admins" TO "raseed_platform";

-- The m6_billing migration already revoked these from both request roles; restated so this
-- migration's guarantee does not depend on another file's.
REVOKE ALL ON "payment_events", "platform_admins" FROM "raseed_app";
REVOKE ALL ON "payment_events", "platform_admins" FROM "raseed_auth";

-- ---------------------------------------------------------------------------
-- raseed_platform holds nothing outside its eight tables, and nothing but SELECT on the six
-- read-only ones (table- and column-level ACLs).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  offenders text;
BEGIN
  SELECT string_agg(DISTINCT holder, ', ') INTO offenders FROM (
    SELECT c.relname::text || ' ' || a.privilege_type AS holder
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE n.nspname = 'public'
      AND a.grantee = 'raseed_platform'::regrole
      AND NOT (
        (c.relname IN ('companies', 'subscriptions', 'invoices', 'payments', 'payment_attempts', 'plans')
          AND a.privilege_type = 'SELECT')
        OR (c.relname IN ('payment_events', 'platform_admins')
          AND a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE')))
    UNION ALL
    SELECT c.relname::text || '.' || t.attname::text || ' ' || a.privilege_type
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute t ON t.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE n.nspname = 'public'
      AND a.grantee = 'raseed_platform'::regrole
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'unexpected privilege for raseed_platform: %', offenders;
  END IF;
END $$;
