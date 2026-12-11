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

# rls_except_backup <url>: as rls, but the ACL column lists the effective grants (a NULL relacl read as
# the owner's defaults) without raseed_backup's. For comparing a source that has no grants to raseed_backup
# with a restored copy, where restore.sh grants it SELECT on every table after pg_restore; backup_role_check
# checks raseed_backup's own grants instead.
rls_except_backup() {
  q "$1" "SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, pg_get_userbyid(c.relowner), coalesce((SELECT string_agg(g, ',' ORDER BY g) FROM (SELECT format('%s:%s:%s', CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END, a.privilege_type, pg_get_userbyid(a.grantor)) AS g FROM aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a WHERE a.grantee = 0 OR pg_get_userbyid(a.grantee) <> 'raseed_backup') x), ''), (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname"
}

# backup_role_check <url>: prints "ok" when raseed_backup is LOGIN BYPASSRLS NOSUPERUSER NOCREATEDB
# NOCREATEROLE, belongs to no role, owns nothing, holds SELECT on every table and sequence in public
# (without it pg_dump fails on the first table it cannot read), and holds no privilege other than SELECT
# on any relation or in any default-privilege entry of this database; otherwise prints what is wrong.
backup_role_check() {
  q "$1" "SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'raseed_backup') THEN 'raseed_backup does not exist'
    WHEN NOT (SELECT rolcanlogin AND rolbypassrls AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole FROM pg_roles WHERE rolname = 'raseed_backup') THEN 'raseed_backup attributes are not LOGIN BYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE'
    WHEN EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member WHERE r.rolname = 'raseed_backup') THEN 'raseed_backup is a member of another role'
    WHEN EXISTS (SELECT 1 FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE r.rolname = 'raseed_backup') THEN 'raseed_backup owns a relation'
    WHEN EXISTS (SELECT 1 FROM pg_class c, aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee WHERE r.rolname = 'raseed_backup' AND a.privilege_type <> 'SELECT') THEN 'raseed_backup holds a relation privilege other than SELECT'
    WHEN EXISTS (SELECT 1 FROM pg_default_acl d, aclexplode(d.defaclacl) a JOIN pg_roles r ON r.oid = a.grantee WHERE r.rolname = 'raseed_backup' AND a.privilege_type <> 'SELECT') THEN 'raseed_backup holds a default privilege other than SELECT'
    WHEN EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'S') AND NOT has_table_privilege('raseed_backup', c.oid, 'SELECT')) THEN 'raseed_backup lacks SELECT on: ' || (SELECT string_agg(c.relname, ',' ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'S') AND NOT has_table_privilege('raseed_backup', c.oid, 'SELECT'))
    ELSE 'ok' END"
}
