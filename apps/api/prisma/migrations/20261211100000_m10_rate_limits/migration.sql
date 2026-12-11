-- M10 Task 3 (gap 8, D-085, Rulings M10-e and M10-h): the rate-limit store, moved out of each API
-- process's memory into Postgres so every instance counts against the same buckets. One row per bucket.
-- Platform-global: no tenant column, no RLS. The key is a SHA-256 hex digest (the throttler's own key,
-- or a hashed identifier), never a plaintext identifier. Written only by src/auth/pg-throttler.storage.ts
-- through the pre-authentication client (raseed_auth).

-- CreateTable
CREATE TABLE "rate_limit_buckets" (
    "key" VARCHAR(200) NOT NULL,
    "hits" INTEGER NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "blocked_until" TIMESTAMPTZ,

    CONSTRAINT "rate_limit_buckets_pkey" PRIMARY KEY ("key")
);

ALTER TABLE "rate_limit_buckets" ADD CONSTRAINT "rate_limit_buckets_hits_positive" CHECK ("hits" >= 1);

-- ---------------------------------------------------------------------------
-- Grants. docker/init-db.sql's default privileges give raseed_app table-level SELECT, INSERT, UPDATE and
-- DELETE on every new table: revoked, as from PUBLIC. raseed_auth holds no default privileges (it is
-- reachable by unauthenticated traffic), so its four are granted explicitly, on this table only.
-- raseed_backup keeps the SELECT its default privileges give it (docker/provision-backup-role.sql).
-- ---------------------------------------------------------------------------
REVOKE ALL ON "rate_limit_buckets" FROM PUBLIC;
REVOKE ALL ON "rate_limit_buckets" FROM "raseed_app";
REVOKE ALL ON "rate_limit_buckets" FROM "raseed_auth";
GRANT SELECT, INSERT, UPDATE, DELETE ON "rate_limit_buckets" TO "raseed_auth";

-- ---------------------------------------------------------------------------
-- The table's ACL holds exactly that for the two request roles (table- and column-level), and nothing
-- for PUBLIC.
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
    WHERE c.oid = 'public.rate_limit_buckets'::regclass
      AND (a.grantee = 0
        OR a.grantee = 'raseed_app'::regrole
        OR (a.grantee = 'raseed_auth'::regrole
            AND a.privilege_type NOT IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE')))
    UNION ALL
    SELECT 'column ' || t.attname::text || ' ' || pg_get_userbyid(a.grantee) || ' ' || a.privilege_type
    FROM pg_attribute t
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE t.attrelid = 'public.rate_limit_buckets'::regclass
      AND a.grantee IN ('raseed_app'::regrole, 'raseed_auth'::regrole)
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'rate_limit_buckets grants an unexpected privilege: %', offenders;
  END IF;
END $$;
