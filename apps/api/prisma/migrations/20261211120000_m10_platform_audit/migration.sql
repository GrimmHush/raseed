-- M10 Task 5 (gap 12, Ruling M10-g): platform_audit_logs, the platform realm's own audit trail -- sign-ins,
-- failed sign-ins, MFA events and every console action. Platform-global: no tenant column, no RLS, not a
-- TENANT_MODELS entry. Written and read only by src/platform/platform-directory.service.ts through the platform
-- client (raseed_platform). Kept indefinitely, with the IP. company_id has no foreign key: a company may be
-- deleted later and its trail must stay. A failed sign-in whose email matched no admin stores a null admin and
-- never the typed email.

-- CreateTable
CREATE TABLE "platform_audit_logs" (
    "id" UUID NOT NULL,
    "platform_admin_id" UUID,
    "action" VARCHAR(80) NOT NULL,
    "company_id" UUID,
    "details" JSONB,
    "ip" VARCHAR(64),
    "request_id" VARCHAR(128),
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "platform_audit_logs_at_idx" ON "platform_audit_logs"("at" DESC);

-- AddForeignKey
ALTER TABLE "platform_audit_logs" ADD CONSTRAINT "platform_audit_logs_platform_admin_id_fkey" FOREIGN KEY ("platform_admin_id") REFERENCES "platform_admins"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Append-only. The tenant ledgers are append-only by grants alone (no UPDATE or DELETE for raseed_app,
-- test/append-only.e2e-spec.ts); this table has the same grant shape below, and in addition a trigger that
-- refuses UPDATE and DELETE to EVERY role, its owner included, so a trail of the operators' own actions cannot
-- be rewritten by whoever holds the migration role either. TRUNCATE (the test reset) fires no row trigger.
-- ---------------------------------------------------------------------------
CREATE FUNCTION "platform_audit_logs_append_only"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'platform_audit_logs is append-only: % refused', TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER "platform_audit_logs_append_only"
  BEFORE UPDATE OR DELETE ON "platform_audit_logs"
  FOR EACH ROW EXECUTE FUNCTION "platform_audit_logs_append_only"();

-- ---------------------------------------------------------------------------
-- Grants. raseed_platform is in no ALTER DEFAULT PRIVILEGES, so its SELECT and INSERT are granted explicitly.
-- docker/init-db.sql's default privileges give raseed_app SELECT, INSERT, UPDATE and DELETE on every new table:
-- revoked, as from PUBLIC and raseed_auth. raseed_backup keeps the SELECT its default privileges give it
-- (docker/provision-backup-role.sql).
-- ---------------------------------------------------------------------------
REVOKE ALL ON "platform_audit_logs" FROM PUBLIC;
REVOKE ALL ON "platform_audit_logs" FROM "raseed_app";
REVOKE ALL ON "platform_audit_logs" FROM "raseed_auth";
REVOKE ALL ON "platform_audit_logs" FROM "raseed_platform";
GRANT SELECT, INSERT ON "platform_audit_logs" TO "raseed_platform";

-- ---------------------------------------------------------------------------
-- The table's ACL holds exactly that for the three request roles (table- and column-level), and nothing for
-- PUBLIC.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  offenders text;
BEGIN
  SELECT string_agg(holder, ', ') INTO offenders FROM (
    SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END
             || ' ' || a.privilege_type AS holder
    FROM pg_class c
    CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE c.oid = 'public.platform_audit_logs'::regclass
      AND (a.grantee = 0
        OR a.grantee = 'raseed_app'::regrole
        OR a.grantee = 'raseed_auth'::regrole
        OR (a.grantee = 'raseed_platform'::regrole
            AND a.privilege_type NOT IN ('SELECT', 'INSERT')))
    UNION ALL
    SELECT 'column ' || t.attname::text || ' ' || pg_get_userbyid(a.grantee) || ' ' || a.privilege_type
    FROM pg_attribute t
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE t.attrelid = 'public.platform_audit_logs'::regclass
      AND a.grantee IN ('raseed_app'::regrole, 'raseed_auth'::regrole, 'raseed_platform'::regrole)
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'platform_audit_logs grants an unexpected privilege: %', offenders;
  END IF;
END $$;
