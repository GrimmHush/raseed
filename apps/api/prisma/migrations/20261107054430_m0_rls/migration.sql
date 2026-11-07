-- Row Level Security: defence in depth behind the Prisma client extension
-- (HANDOVER section 13). The extension can be bypassed by a raw query or a
-- forgotten context; these policies cannot.

-- Reads the per-transaction GUC set by withTenantTransaction. The `true`
-- second argument makes current_setting return NULL instead of raising when
-- the GUC was never set, so an un-scoped connection sees nothing rather than
-- erroring in a way that might be caught and ignored.
CREATE OR REPLACE FUNCTION app_current_company() RETURNS uuid
  LANGUAGE sql
  STABLE
  SET search_path = pg_catalog, public
  AS $$ SELECT NULLIF(current_setting('app.current_company_id', true), '')::uuid $$;

-- companies: the tenant root keys on its own id.
ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "companies" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "companies"
  FOR ALL TO PUBLIC
  USING ("id" = app_current_company())
  WITH CHECK ("id" = app_current_company());
CREATE POLICY "auth_bootstrap" ON "companies"
  FOR ALL TO "raseed_auth" USING (true) WITH CHECK (true);

-- subscriptions
ALTER TABLE "subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subscriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "subscriptions"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());
CREATE POLICY "auth_bootstrap" ON "subscriptions"
  FOR ALL TO "raseed_auth" USING (true) WITH CHECK (true);

-- users
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "users"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());
CREATE POLICY "auth_bootstrap" ON "users"
  FOR ALL TO "raseed_auth" USING (true) WITH CHECK (true);

-- projects: no bootstrap policy. Nothing pre-authentication touches projects.
ALTER TABLE "projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "projects" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "projects"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- audit_logs: no bootstrap policy, and no UPDATE or DELETE policy either --
-- the audit trail is append-and-read-only by construction (HANDOVER 13).
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_select" ON "audit_logs"
  FOR SELECT TO PUBLIC USING ("companyId" = app_current_company());
CREATE POLICY "tenant_isolation_insert" ON "audit_logs"
  FOR INSERT TO PUBLIC WITH CHECK ("companyId" = app_current_company());

-- Belt and braces: the append-only guarantee must survive even if RLS were
-- ever disabled on this table, so the privileges are withdrawn as well.
REVOKE UPDATE, DELETE ON "audit_logs" FROM "raseed_app";

-- plans is the platform price list, not tenant data: deliberately no RLS.
-- It is readable by the app roles and writable only by the owner.
REVOKE INSERT, UPDATE, DELETE ON "plans" FROM "raseed_app";

-- Prisma's own bookkeeping table: raseed_app may read it but never rewrite
-- migration history.
-- Guarded because Prisma replays migrations into a shadow database, where this
-- bookkeeping table does not exist; on every real database it does.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE ON "_prisma_migrations" FROM "raseed_app";
  END IF;
END $$;

-- raseed_auth is reachable by unauthenticated traffic, so it holds no default
-- privileges (see docker/init-db.sql) and is granted exactly what the login
-- lookup and signup need. No DELETE: nothing pre-authentication deletes, and it
-- holds nothing at all on projects, audit_logs or any future table.
GRANT SELECT, INSERT, UPDATE ON "companies", "subscriptions", "users" TO "raseed_auth";
GRANT SELECT ON "plans" TO "raseed_auth";
