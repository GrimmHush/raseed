#!/usr/bin/env bash
# The offsite restore drill (audit-17 B1, M16 Task 14): restores a decrypted backup into a throwaway server and
# proves its schema is the one the migrations build, down to RLS policy bodies, column grants, triggers and
# functions.
#
#   bash scripts/offsite-drill.sh <decrypted dump> [--keep <dir>] [--min-companies N]
#
# Takes a FILE, never a database URL: it cannot touch production or any existing database. Fetching the object
# from R2 and decrypting it stay manual (docs/runbooks/restore.md B1-B3; the age key is the owner's). Needs Docker,
# Node and `pnpm install` (it runs this checkout's Prisma CLI). Run it from a checkout whose migrations match the
# dump's (it checks, and names the difference when they do not).
#
#   1. starts a throwaway postgres:16 container (no raseed_* roles) on a random localhost port;
#   2. scripts/restore.sh into its database "raseed" with generated role passwords (as runbook B5-B6 does), then
#      refuses a copy without data: fewer than --min-companies companies (default 1), an empty _prisma_migrations,
#      or no row at all in the tenant tables (every table with a "companyId" column). A --schema-only dump, or a
#      backup job that dumped empty tables, restores cleanly and matches the schema, so the counts are the check;
#      and refuses a schema other than public (schema_snapshot compares public only);
#   3. checks the dump's applied migrations (_prisma_migrations) equal this checkout's
#      apps/api/prisma/migrations, and refuses with the difference when they do not;
#   4. builds a REFERENCE database "raseed_ref" on the same server: docker/provision-roles.sql, then
#      `prisma migrate deploy` as raseed_owner (as the release does), then docker/provision-backup-role.sql (as
#      restore.sh does after pg_restore). One server, so role names are the same on both sides. A schema other than
#      public in the reference is refused too;
#   5. diffs schema_snapshot (scripts/lib/pg-compare.sh) of the restored copy against the reference: relations,
#      owners, RLS enabled/forced flags, table/column/function/schema/default ACLs, columns, constraints, indexes,
#      policy bodies, triggers, functions and enums. Any difference fails the drill and is printed
#      ("-" reference, "+" restored);
#   6. checks the roles: FORCE RLS wherever RLS is on, the four app roles NOSUPERUSER NOBYPASSRLS, and raseed_backup
#      BYPASSRLS with SELECT only (backup_role_check);
#   7. prints the duration (the RTO column) and a drill-log row for docs/runbooks/restore.md.
#
# The container is removed on exit, also on failure. With --keep <dir> (an existing directory) a PASSING drill
# leaves the container running and writes <dir>/offsite-drill.env (umask 077; on Windows the folder's ACL is what
# protects it): the container name and the superuser and four role URLs of the restored copy, for the manual steps
# (a sign-in on a scratch API, an extract-tenant.sh run; see the runbook). Remove both afterwards: docker rm -f <container>; rm <dir>/offsite-drill.env.
# The plaintext dump is the operator's file and is not deleted here (runbook B8).
set -euo pipefail

usage() { echo "usage: bash scripts/offsite-drill.sh <decrypted dump> [--keep <dir>] [--min-companies N]" >&2; exit 2; }
[ "$#" -ge 1 ] || usage
dump=$1
shift
keep=
min_companies=1
while [ "$#" -gt 0 ]; do
  case "$1" in
    --keep) [ "$#" -ge 2 ] || usage; keep=$2; shift 2 ;;
    --min-companies)
      [ "$#" -ge 2 ] || usage
      case "$2" in '' | *[!0-9]*) echo "FAIL: --min-companies must be a whole number, not '$2'" >&2; exit 2 ;; esac
      min_companies=$2; shift 2 ;;
    *) usage ;;
  esac
done
# Both paths are the caller's, resolved before the cd to the repository root below.
[ -f "$dump" ] || { echo "FAIL: $dump not found" >&2; exit 1; }
dump="$(cd "$(dirname "$dump")" && pwd)/$(basename "$dump")"
[ -z "$keep" ] || [ -d "$keep" ] || { echo "FAIL: --keep $keep: not a directory" >&2; exit 1; }
[ -z "$keep" ] || keep=$(cd "$keep" && pwd)

cd "$(dirname "$0")/.."
here=$PWD
# shellcheck source=lib/pg-docker.sh
. "$here/scripts/lib/pg-docker.sh"
# shellcheck source=lib/pg-compare.sh
. "$here/scripts/lib/pg-compare.sh"

step() { printf '\n==> %s\n' "$*"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "  ok  $*"; }

SECONDS=0
[ "$(head -c 5 "$dump")" = PGDMP ] || fail "$dump is not a pg_dump custom-format file (decrypt the .age object first)"
[ -z "$keep" ] || [ ! -e "$keep/offsite-drill.env" ] || fail "--keep: $keep/offsite-drill.env already exists"
migrations=apps/api/prisma/migrations
[ -d "$migrations" ] || fail "$migrations is missing"
docker version >/dev/null 2>&1 || fail "Docker is not running"

rand() { node -e "process.stdout.write(require('node:crypto').randomBytes(+process.argv[1]).toString('hex'))" "$1"; }
container="raseed-offsite-drill-$(rand 4)"
WORK=$(mktemp -d)
kept=0

cleanup() {
  local status=$?
  if [ "$kept" = 1 ] && [ "$status" -eq 0 ]; then
    echo "kept: container $container (remove it: docker rm -f $container; rm $keep/offsite-drill.env)"
  else
    docker rm -f "$container" >/dev/null 2>&1 || true
    [ -z "$keep" ] || rm -f "$keep/offsite-drill.env"
  fi
  rm -rf "$WORK"
  [ "$status" -eq 0 ] || echo "---- offsite drill FAILED (exit $status) ----" >&2
  exit "$status"
}
trap cleanup EXIT

# ---- 1. throwaway server ----
step "start a throwaway postgres:16 ($container)"
pgpw=$(rand 24)
port=$(node -e "const s=require('node:net').createServer().listen(0,()=>{process.stdout.write(String(s.address().port));s.close()})")
docker run -d --name "$container" -e POSTGRES_PASSWORD="$pgpw" -e POSTGRES_DB=raseed -p "127.0.0.1:$port:5432" "$PG_IMAGE" >/dev/null
for _ in $(seq 1 60); do
  if docker exec "$container" pg_isready -U postgres -d raseed >/dev/null 2>&1 \
    && [ "$(docker exec "$container" psql -U postgres -d raseed -tAc 'SELECT 1' 2>/dev/null || true)" = 1 ]; then break; fi
  sleep 1
done
super="postgresql://postgres:$pgpw@localhost:$port"
restored="$super/raseed"
reference="$super/raseed_ref"
[ "$(q "$restored" "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'raseed\_%'")" = 0 ] || fail "the throwaway server already has raseed_* roles"
pass "localhost:$port, no raseed_* roles"

# ---- 2. restore ----
step "restore.sh into raseed (roles provisioned with generated passwords)"
export OWNER_PASSWORD APP_PASSWORD AUTH_PASSWORD PLATFORM_PASSWORD
OWNER_PASSWORD=$(rand 24); APP_PASSWORD=$(rand 24); AUTH_PASSWORD=$(rand 24); PLATFORM_PASSWORD=$(rand 24)
env -u BACKUP_PASSWORD bash scripts/restore.sh "$restored" "$dump" | sed 's/^/      /'
restore_s=$SECONDS
pass "restored in ${restore_s} s"

# ---- 2b. data, and nothing outside schema public ----
step "the restored copy holds data, and no schema but public"
[ "$(q "$restored" "SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('_prisma_migrations', 'companies')")" = 2 ] \
  || fail "the dump has no _prisma_migrations or no companies table: not a Raseed database"
ncompanies=$(q "$restored" "SELECT count(*) FROM companies")
[ "$ncompanies" -ge "$min_companies" ] && [ "$ncompanies" -gt 0 ] \
  || fail "the restored copy has $ncompanies companies; --min-companies is $min_companies (a --schema-only dump, or a backup of empty tables?)"
nmigrows=$(q "$restored" "SELECT count(*) FROM _prisma_migrations")
[ "$nmigrows" -gt 0 ] || fail "the restored copy has 0 rows in _prisma_migrations (a --schema-only dump?)"
counts "$restored" >"$WORK/counts"
q "$restored" "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'companyId' AND NOT a.attisdropped WHERE n.nspname = 'public' AND c.relkind = 'r'" \
  | tr -d '\r' >"$WORK/tenant-tables"
[ -s "$WORK/tenant-tables" ] || fail "no table in public has a companyId column"
ntenantrows=$(awk -F'|' 'NR == FNR { t[$1] = 1; next } ($1 in t) { s += $2 } END { print s + 0 }' "$WORK/tenant-tables" "$WORK/counts")
[ "$ntenantrows" -gt 0 ] \
  || fail "the restored copy has 0 rows in its tenant tables ($(wc -l <"$WORK/tenant-tables" | tr -d ' ') tables with a companyId column), though it has $ncompanies companies"
extra=$(extra_schemas "$restored")
[ -z "$extra" ] || fail "the restored copy has a schema other than public: $extra (schema_snapshot compares public only; extend it before accepting this)"
pass "$ncompanies companies (at least $min_companies), $nmigrows _prisma_migrations rows, $ntenantrows rows in $(wc -l <"$WORK/tenant-tables" | tr -d ' ') tenant tables; no schema but public"

# ---- 3. the dump's migrations against this checkout's ----
step "applied migrations: the dump against $migrations"
q "$restored" "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL" \
  | tr -d '\r' | LC_ALL=C sort -u >"$WORK/migrations.dump"
(cd "$migrations" && for d in */; do [ -f "$d/migration.sql" ] && printf '%s\n' "${d%/}"; done) | LC_ALL=C sort >"$WORK/migrations.checkout"
if ! diff -u "$WORK/migrations.checkout" "$WORK/migrations.dump" >"$WORK/migrations.diff"; then
  sed 's/^/      /' "$WORK/migrations.diff" >&2
  fail "the dump's applied migrations differ from this checkout's (- checkout only, + dump only; the dump's newest is $(tail -1 "$WORK/migrations.dump")). Check out the commit whose migrations match the dump and run the drill again."
fi
nmig=$(wc -l <"$WORK/migrations.dump" | tr -d ' ')
pass "$nmig migrations, the same set; newest $(tail -1 "$WORK/migrations.dump")"

# ---- 4. the reference ----
step "build the reference raseed_ref (provision-roles.sql, prisma migrate deploy as raseed_owner, provision-backup-role.sql)"
q "$restored" "CREATE DATABASE raseed_ref" >/dev/null
pgrun "$reference" 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -v owner_password="$OWNER_PASSWORD" -v app_password="$APP_PASSWORD" -v auth_password="$AUTH_PASSWORD" -v platform_password="$PLATFORM_PASSWORD" -f - >/dev/null' \
  <docker/provision-roles.sql
owner_ref="postgresql://raseed_owner:$OWNER_PASSWORD@localhost:$port/raseed_ref?schema=public"
# Only ever the throwaway server: the URL is built above from its port; check it anyway before Prisma writes.
case "$owner_ref" in "postgresql://raseed_owner:"*"@localhost:$port/raseed_ref?schema=public") ;; *) fail "refusing to migrate $owner_ref" ;; esac
# Both URLs explicit: the environment wins over any .env file Prisma reads, so this never reaches another database.
(cd apps/api && DATABASE_URL=$owner_ref MIGRATION_DATABASE_URL=$owner_ref pnpm exec prisma migrate deploy) >"$WORK/migrate.log" 2>&1 \
  || { cat "$WORK/migrate.log" >&2; fail "prisma migrate deploy failed on the reference"; }
BACKUP_PASSWORD=$(rand 24) pgrun "$reference" 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -v backup_password="$BACKUP_PASSWORD" -f - >/dev/null' \
  <docker/provision-backup-role.sql
[ "$(q "$reference" "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")" = "$nmig" ] \
  || fail "the reference did not apply all $nmig migrations"
extra=$(extra_schemas "$reference")
[ -z "$extra" ] || fail "the reference has a schema other than public: $extra (schema_snapshot compares public only; extend it)"
pass "reference built: $nmig migrations applied; no schema but public"

# ---- 5. the schema compare ----
step "schema compare: restored raseed against the reference raseed_ref"
schema_snapshot "$reference" >"$WORK/schema.reference"
schema_snapshot "$restored" >"$WORK/schema.restored"
[ -s "$WORK/schema.reference" ] || fail "the reference's snapshot is empty"
kinds() { cut -d'|' -f1 "$1" | uniq -c | awk '{ printf "%s%s=%s", sep, $2, $1; sep=" " } END { print "" }'; }
echo "      reference: $(kinds "$WORK/schema.reference")"
echo "      restored:  $(kinds "$WORK/schema.restored")"
if ! diff -u --label reference --label restored "$WORK/schema.reference" "$WORK/schema.restored" >"$WORK/schema.diff"; then
  sed 's/^/      /' "$WORK/schema.diff" >&2
  fail "the restored schema differs from the migrations' ($(grep -c '^[-+][a-z]' "$WORK/schema.diff") lines; - reference, + restored)"
fi
pass "schema equal: $(wc -l <"$WORK/schema.restored" | tr -d ' ') lines (RLS flags, ACLs, column grants, policy bodies, triggers, functions)"

# ---- 6. roles and RLS ----
step "roles and RLS on the restored copy"
unforced=$(q "$restored" "SELECT coalesce(string_agg(relname, ','), '') FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity AND NOT c.relforcerowsecurity")
[ -z "$unforced" ] || fail "RLS enabled but not FORCED on: $unforced"
forced=$(grep -c '^relation|.*|rls=t|force=t$' "$WORK/schema.restored" || true)
[ "$forced" -gt 0 ] || fail "no table has FORCE ROW LEVEL SECURITY"
roles=$(q "$restored" "SELECT count(*) FROM pg_roles WHERE rolname IN ('raseed_owner','raseed_app','raseed_auth','raseed_platform') AND NOT rolsuper AND NOT rolbypassrls")
[ "$roles" = 4 ] || fail "expected 4 non-superuser NOBYPASSRLS app roles, found $roles"
check=$(backup_role_check "$restored")
[ "$check" = ok ] || fail "$check"
pass "FORCE RLS on $forced tables; the four app roles NOSUPERUSER NOBYPASSRLS; raseed_backup BYPASSRLS with SELECT only"

# ---- 7. counts, --keep, the drill-log row ----
ntables=$(wc -l <"$WORK/counts" | tr -d ' ')
nrows=$(awk -F'|' '{ s += $2 } END { print s + 0 }' "$WORK/counts")

if [ -n "$keep" ]; then
  (
    umask 077
    {
      echo "DRILL_CONTAINER=$container"
      echo "SUPERUSER_URL=$restored"
      echo "MIGRATION_DATABASE_URL=postgresql://raseed_owner:$OWNER_PASSWORD@localhost:$port/raseed?schema=public"
      echo "DATABASE_URL=postgresql://raseed_app:$APP_PASSWORD@localhost:$port/raseed?schema=public"
      echo "AUTH_DATABASE_URL=postgresql://raseed_auth:$AUTH_PASSWORD@localhost:$port/raseed?schema=public"
      echo "PLATFORM_DATABASE_URL=postgresql://raseed_platform:$PLATFORM_PASSWORD@localhost:$port/raseed?schema=public"
    } >"$keep/offsite-drill.env"
  )
  kept=1
fi

step "PASS: offsite drill in ${SECONDS} s (restore ${restore_s} s)"
size=$(wc -c <"$dump" | tr -d ' ')
echo "drill-log row (docs/runbooks/restore.md; fill in the object name and who ran it):"
echo "| $(date -u +%Y-%m-%d) | <object> ($size bytes decrypted), restored by \`offsite-drill.sh\` into a role-less \`postgres:16\` | ${SECONDS} s (restore ${restore_s} s) | $ntables public tables, $nrows rows; schema equal to a \`migrate deploy\` reference ($nmig migrations): RLS flags, ACLs, column grants, policy bodies, triggers, functions; FORCE RLS on $forced tables; app roles NOBYPASSRLS; \`raseed_backup\` SELECT only | <who> |"
