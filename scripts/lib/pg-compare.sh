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

# schema_snapshot <url>: the database's schema as one self-describing line per object, sorted, for diffing a
# restored copy with a reference built by `prisma migrate deploy` (scripts/offsite-drill.sh, M16 Task 14). Covers,
# in schema public: each relation's kind, owner and RLS enabled/forced flags; table, sequence and column ACLs;
# columns, constraints and indexes; policies (permissive, command, roles, USING and WITH CHECK bodies); non-internal
# triggers; functions (owner, ACL and the whole pg_get_functiondef); enum labels; the schema's owner and ACL; and
# default privileges. Deterministic by construction, so two databases built differently compare equal when their
# schemas are:
#   - names, never OIDs or attnums: roles through pg_get_userbyid (0 = PUBLIC), columns by attname (a restore
#     renumbers columns after a dropped one), functions by regprocedure;
#   - ACLs exploded with aclexplode into one grantee/privilege/grantor line each, never acl::text, whose item order
#     depends on the order the grants were made in (a migrate deploy and a pg_restore grant in different orders);
#     a NULL ACL is read as the owner's defaults (acldefault), so "never granted" equals "granted the defaults";
#   - multi-line text (function bodies) flattened to one line (\n escaped, \r dropped), then LC_ALL=C sort;
#   - CHECK constraints of the form `col IN ('A', 'B')` on a varchar column: Postgres deparses the migration's
#     `(ARRAY['A'::character varying, ...])::text[]`, and pg_restore re-parses that into
#     `ARRAY[('A'::character varying)::text, ...]` (same meaning, another tree). Both are rewritten to
#     `ARRAY['A'::character varying, ...]` on constraint lines only; a literal holding a quote is left alone, so any
#     other difference still shows;
#   - the database name appears nowhere (database-level grants are not part of a pg_dump without --create).
# Grantors are kept: on one server they are role names, and a grant made by another role is a real difference.
schema_snapshot() {
  pgrun "$1" 'psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -tA -f -' <<'SQL' | tr -d '\r' \
    | sed -E "/^constraint\|/{ s/\('([^']*)'::character varying\)::text/'\1'::character varying/g; s/\(ARRAY\[([^]]*)\]\)::text\[\]/ARRAY[\1]/g; }" \
    | LC_ALL=C sort
WITH rel AS (
  SELECT c.oid, c.relname, c.relkind, c.relowner, c.relacl, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
), fn AS (
  SELECT p.oid, p.oid::regprocedure::text AS sig, p.proowner, p.proacl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p')
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
), line AS (
  SELECT format('relation|%s|kind=%s|owner=%s|rls=%s|force=%s', relname, relkind, pg_get_userbyid(relowner),
                relrowsecurity, relforcerowsecurity) AS l
  FROM rel
  UNION ALL
  SELECT format('table-acl|%s|%s|%s|grantor=%s|grantable=%s', r.relname,
                CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END, a.privilege_type,
                pg_get_userbyid(a.grantor), a.is_grantable)
  FROM rel r, aclexplode(coalesce(r.relacl, acldefault((CASE WHEN r.relkind = 'S' THEN 's' ELSE 'r' END)::"char", r.relowner))) a
  UNION ALL
  SELECT format('column|%s|%s|%s|notnull=%s|default=%s', r.relname, att.attname, format_type(att.atttypid, att.atttypmod),
                att.attnotnull, coalesce(pg_get_expr(ad.adbin, ad.adrelid), '-'))
  FROM rel r
  JOIN pg_attribute att ON att.attrelid = r.oid AND att.attnum > 0 AND NOT att.attisdropped
  LEFT JOIN pg_attrdef ad ON ad.adrelid = att.attrelid AND ad.adnum = att.attnum
  WHERE r.relkind IN ('r', 'p', 'v', 'm', 'f')
  UNION ALL
  SELECT format('column-acl|%s|%s|%s|%s|grantor=%s|grantable=%s', r.relname, att.attname,
                CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END, a.privilege_type,
                pg_get_userbyid(a.grantor), a.is_grantable)
  FROM rel r
  JOIN pg_attribute att ON att.attrelid = r.oid AND att.attnum > 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL,
  aclexplode(att.attacl) a
  UNION ALL
  SELECT format('constraint|%s|%s|%s', r.relname, co.conname, pg_get_constraintdef(co.oid))
  FROM pg_constraint co JOIN rel r ON r.oid = co.conrelid
  UNION ALL
  SELECT format('index|%s|%s', r.relname, pg_get_indexdef(i.indexrelid))
  FROM pg_index i JOIN rel r ON r.oid = i.indrelid
  UNION ALL
  SELECT format('policy|%s|%s|%s|cmd=%s|roles=%s|using=%s|check=%s', r.relname, p.polname,
                CASE WHEN p.polpermissive THEN 'permissive' ELSE 'restrictive' END, p.polcmd,
                (SELECT string_agg(g, ',' ORDER BY g COLLATE "C")
                 FROM (SELECT CASE WHEN x = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x) END AS g FROM unnest(p.polroles) x) s),
                coalesce(pg_get_expr(p.polqual, p.polrelid), '-'), coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '-'))
  FROM pg_policy p JOIN rel r ON r.oid = p.polrelid
  UNION ALL
  SELECT format('trigger|%s|%s|enabled=%s|%s', r.relname, t.tgname, t.tgenabled, pg_get_triggerdef(t.oid))
  FROM pg_trigger t JOIN rel r ON r.oid = t.tgrelid
  WHERE NOT t.tgisinternal
  UNION ALL
  SELECT format('function|%s|owner=%s|%s', f.sig, pg_get_userbyid(f.proowner), pg_get_functiondef(f.oid))
  FROM fn f
  UNION ALL
  SELECT format('function-acl|%s|%s|%s|grantor=%s|grantable=%s', f.sig,
                CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END, a.privilege_type,
                pg_get_userbyid(a.grantor), a.is_grantable)
  FROM fn f, aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a
  UNION ALL
  SELECT format('enum|%s|%s', t.typname,
                (SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = t.oid))
  FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
  WHERE n.nspname = 'public' AND t.typtype = 'e'
  UNION ALL
  SELECT format('schema|public|owner=%s', pg_get_userbyid(n.nspowner)) FROM pg_namespace n WHERE n.nspname = 'public'
  UNION ALL
  SELECT format('schema-acl|public|%s|%s|grantor=%s|grantable=%s',
                CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END, a.privilege_type,
                pg_get_userbyid(a.grantor), a.is_grantable)
  FROM pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
  WHERE n.nspname = 'public'
  UNION ALL
  SELECT format('default-acl|for=%s|schema=%s|objtype=%s|%s|%s|grantable=%s', pg_get_userbyid(d.defaclrole),
                coalesce(n.nspname, '*'), d.defaclobjtype,
                CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END, a.privilege_type, a.is_grantable)
  FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace, aclexplode(d.defaclacl) a
)
SELECT replace(replace(l, E'\r', ''), E'\n', '\n') FROM line;
SQL
}

# extra_schemas <url>: the schemas other than public and the system ones (pg_catalog, information_schema, pg_toast*,
# pg_temp*), comma-separated, sorted; empty when there are none. schema_snapshot compares schema public only, so
# offsite-drill.sh refuses a database where this is not empty (a function or table elsewhere would go uncompared).
extra_schemas() {
  q "$1" "SELECT coalesce(string_agg(nspname, ',' ORDER BY nspname), '') FROM pg_namespace WHERE nspname NOT IN ('public', 'pg_catalog', 'information_schema') AND nspname NOT LIKE 'pg\_toast%' AND nspname NOT LIKE 'pg\_temp%'" | tr -d '\r'
}
