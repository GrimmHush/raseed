# Sourced by backup-restore-drill.sh and ops-job-test.sh (after lib/pg-docker.sh): the read-only queries
# both use to compare a restored database with its source. Run them as a superuser, never as the role
# under test, so a missing grant or a missing BYPASSRLS shows up as a difference instead of being hidden.

# q <url> <sql>: one unaligned tuples-only query result on stdout.
q() { pgrun "$1" "psql \"\$DATABASE_URL\" -v ON_ERROR_STOP=1 -tAc \"$2\"" </dev/null; }

# counts <url>: per-table exact row counts for every table in public, sorted: "table|count".
counts() {
  pgrun "$1" 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -tA -c "SELECT string_agg(format('"'"'SELECT %L AS t, count(*) AS n FROM public.%I'"'"', tablename, tablename), '"'"' UNION ALL '"'"' ORDER BY tablename) FROM pg_tables WHERE schemaname = '"'"'public'"'"'" | psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -tA -f - | sort' </dev/null
}

# rls <url>: RLS flags, owner, table ACL and policy count per public table.
rls() {
  q "$1" "SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, pg_get_userbyid(c.relowner), coalesce(c.relacl::text, ''), (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname"
}

# backup_role_check <url>: prints "ok" when raseed_backup is LOGIN BYPASSRLS NOSUPERUSER NOCREATEDB
# NOCREATEROLE, belongs to no role, owns nothing, and holds no privilege other than SELECT on any
# relation or in any default-privilege entry of this database; otherwise prints what is wrong.
backup_role_check() {
  q "$1" "SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'raseed_backup') THEN 'raseed_backup does not exist'
    WHEN NOT (SELECT rolcanlogin AND rolbypassrls AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole FROM pg_roles WHERE rolname = 'raseed_backup') THEN 'raseed_backup attributes are not LOGIN BYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE'
    WHEN EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member WHERE r.rolname = 'raseed_backup') THEN 'raseed_backup is a member of another role'
    WHEN EXISTS (SELECT 1 FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE r.rolname = 'raseed_backup') THEN 'raseed_backup owns a relation'
    WHEN EXISTS (SELECT 1 FROM pg_class c, aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee WHERE r.rolname = 'raseed_backup' AND a.privilege_type <> 'SELECT') THEN 'raseed_backup holds a relation privilege other than SELECT'
    WHEN EXISTS (SELECT 1 FROM pg_default_acl d, aclexplode(d.defaclacl) a JOIN pg_roles r ON r.oid = a.grantee WHERE r.rolname = 'raseed_backup' AND a.privilege_type <> 'SELECT') THEN 'raseed_backup holds a default privilege other than SELECT'
    ELSE 'ok' END"
}
