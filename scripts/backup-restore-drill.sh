#!/usr/bin/env bash
# The backup and restore drill: proves scripts/backup.sh and scripts/restore.sh on real data.
#
#   bash scripts/backup-restore-drill.sh                       # backs up raseed_dev
#   DRILL_SOURCE_DB=raseed_test bash scripts/backup-restore-drill.sh   # a source with data (read only)
#
# Needs Docker and the local Postgres (pnpm db:up). The superuser URL comes from ADMIN_DATABASE_URL
# (environment, else .env). The source database is only ever READ (pg_dump). Everything the drill
# creates is a scratch database with a unique name, or a throwaway container, removed on exit:
#
#   A. "roles exist": back up the source, restore into a scratch database on the same cluster (the
#      four raseed_* roles already exist cluster-wide), compare every public table's row count, and
#      compare the RLS flags, policies and grants with the source.
#      restore.sh creates raseed_backup when it is missing (dropped again on exit if this run made it).
#   B. "roles missing": start a throwaway postgres:16 container (no raseed_* roles), restore the same
#      dump into it. restore.sh must refuse without passwords, then provision the roles and restore;
#      the same comparison runs against that copy.
#
# Role assertions for both copies: the four app roles are non-superuser and NOBYPASSRLS; raseed_backup
# is BYPASSRLS, NOSUPERUSER, and holds SELECT on every table and sequence and nothing else. The local
# source has no grants to raseed_backup (like any dump taken before M9), so the dump carries none: the
# grants come from restore.sh re-running docker/provision-backup-role.sql after pg_restore. The grant
# comparison with the source therefore leaves raseed_backup's entries out (rls_except_backup);
# scripts/ops-job-test.sh carries real grants through a dump and compares them exactly.
#
# Exits non-zero on the first difference. It never drops or alters the source or raseed_test.
set -euo pipefail

cd "$(dirname "$0")/.."
here=$PWD
# shellcheck source=lib/pg-docker.sh
. "$here/scripts/lib/pg-docker.sh"
# shellcheck source=lib/pg-compare.sh
. "$here/scripts/lib/pg-compare.sh"

step() { printf '\n==> %s\n' "$*"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "  ok  $*"; }

for s in backup.sh restore.sh; do
  [ -f "scripts/$s" ] || fail "scripts/$s is missing"
done

admin=${ADMIN_DATABASE_URL:-}
if [ -z "$admin" ] && [ -f .env ]; then
  admin=$(grep -E '^ADMIN_DATABASE_URL=' .env | head -1 | sed -E 's/^ADMIN_DATABASE_URL=//; s/^"//; s/"$//')
fi
[ -n "$admin" ] || fail "ADMIN_DATABASE_URL is not set (environment or .env)"
src_db=${DRILL_SOURCE_DB:-$(pg_db_name "$admin")}
src_url=$(pg_with_db "$admin" "$src_db")

rand=$(node -e "process.stdout.write(require('node:crypto').randomBytes(4).toString('hex'))")
secret() { node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))"; }
scratch="raseed_drill_${rand}"
container="raseed-drill-pg-${rand}"
WORK=$(mktemp -d)
dump="$WORK/drill.dump"
backup_preexisted=1 # until checked below; cleanup drops raseed_backup only when this run created it

cleanup() {
  local status=$?
  # Only the scratch database and the container this run created. The name guard makes a bad
  # variable unable to point DROP at anything else.
  case "$scratch" in raseed_drill_*)
    pgrun "$(pg_with_db "$admin" postgres)" "psql \"\$DATABASE_URL\" -qc 'DROP DATABASE IF EXISTS $scratch WITH (FORCE)'" </dev/null >/dev/null 2>&1 || true ;;
  esac
  # restore.sh creates raseed_backup (cluster-wide) when it is missing; drop it again only if this run
  # created it. Its grants lived in the scratch database, dropped above.
  if [ "$backup_preexisted" = 0 ]; then
    pgrun "$(pg_with_db "$admin" postgres)" "psql \"\$DATABASE_URL\" -qc 'DROP ROLE IF EXISTS raseed_backup'" </dev/null >/dev/null 2>&1 \
      || echo "WARNING: could not drop raseed_backup, which this drill created on the local cluster" >&2
  fi
  docker rm -f "$container" >/dev/null 2>&1 || true
  rm -rf "$WORK"
  [ "$status" -eq 0 ] || echo "---- drill FAILED (exit $status) ----" >&2
  exit "$status"
}
trap cleanup EXIT

# verify <label> <url>: compare a restored database with the source.
verify() {
  local label=$1 url=$2
  counts "$url" >"$WORK/counts.$label"
  diff -u "$WORK/counts.source" "$WORK/counts.$label" >"$WORK/counts.diff" || { cat "$WORK/counts.diff" >&2; fail "[$label] per-table row counts differ from the source"; }
  pass "[$label] row counts match the source for all $(wc -l <"$WORK/counts.source" | tr -d ' ') public tables"
  rls_except_backup "$url" >"$WORK/rls.$label"
  diff -u "$WORK/rls.source" "$WORK/rls.$label" >"$WORK/rls.diff" || { cat "$WORK/rls.diff" >&2; fail "[$label] RLS flags, policies or grants differ from the source"; }
  local unforced
  unforced=$(q "$url" "SELECT string_agg(relname, ',') FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity AND NOT c.relforcerowsecurity")
  [ -z "$unforced" ] || fail "[$label] RLS is enabled but not FORCED on: $unforced"
  local forced
  forced=$(q "$url" "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relforcerowsecurity")
  [ "$forced" = "$(grep -c '|t|t|' "$WORK/rls.source")" ] && [ "$forced" -gt 0 ] || fail "[$label] $forced tables have FORCE RLS; the source has $(grep -c '|t|t|' "$WORK/rls.source")"
  pass "[$label] FORCE ROW LEVEL SECURITY on $forced tables; flags, policies and grants identical to the source"
  local roles
  roles=$(q "$url" "SELECT count(*) FROM pg_roles WHERE rolname IN ('raseed_owner','raseed_app','raseed_auth','raseed_platform') AND NOT rolsuper AND NOT rolbypassrls")
  [ "$roles" = 4 ] || fail "[$label] expected 4 non-superuser NOBYPASSRLS app roles, found $roles"
  pass "[$label] the four app roles exist, none superuser or BYPASSRLS"
  local backup
  backup=$(backup_role_check "$url")
  [ "$backup" = ok ] || fail "[$label] $backup"
  pass "[$label] raseed_backup is BYPASSRLS, NOSUPERUSER, holds SELECT on every table and sequence and nothing else"
}

step "source: $src_db (read only)"
q "$src_url" "SELECT 1" >/dev/null || fail "cannot connect to the source database"
backup_preexisted=$(q "$src_url" "SELECT count(*) FROM pg_roles WHERE rolname = 'raseed_backup'")
counts "$src_url" >"$WORK/counts.source"
rls_except_backup "$src_url" >"$WORK/rls.source"
[ -s "$WORK/counts.source" ] || fail "the source has no tables in public"

step "backup.sh"
bash scripts/backup.sh "$src_url" "$dump"

# ---- A. roles already exist (same cluster) ----
step "A. restore.sh into scratch database $scratch (roles exist)"
q "$(pg_with_db "$admin" postgres)" "CREATE DATABASE $scratch" >/dev/null
scratch_url=$(pg_with_db "$admin" "$scratch")
# Passwords deliberately unset: when the roles exist restore.sh must not need them.
env -u OWNER_PASSWORD -u APP_PASSWORD -u AUTH_PASSWORD -u PLATFORM_PASSWORD bash scripts/restore.sh "$scratch_url" "$dump" | tee "$WORK/restoreA.out"
verify A "$scratch_url"
# restore.sh refuses a database that is not empty.
if bash scripts/restore.sh "$scratch_url" "$dump" >/dev/null 2>&1; then fail "restore.sh restored over a non-empty database"; fi
pass "[A] restore.sh refuses a database that already has tables"

# ---- B. roles missing (fresh server) ----
step "B. restore.sh into a fresh postgres:16 container (no raseed_* roles)"
pgpw=$(secret)
port=$(node -e "const s=require('node:net').createServer().listen(0,()=>{process.stdout.write(String(s.address().port));s.close()})")
docker run -d --name "$container" -e POSTGRES_PASSWORD="$pgpw" -e POSTGRES_DB=raseed -p "127.0.0.1:$port:5432" "$PG_IMAGE" >/dev/null
fresh="postgresql://postgres:$pgpw@localhost:$port/raseed"
for _ in $(seq 1 60); do
  if docker exec "$container" pg_isready -U postgres -d raseed >/dev/null 2>&1 \
    && [ "$(docker exec "$container" psql -U postgres -d raseed -tAc 'SELECT 1' 2>/dev/null || true)" = 1 ]; then break; fi
  sleep 1
done
[ "$(q "$fresh" "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'raseed\_%'")" = 0 ] || fail "the throwaway server already has raseed_* roles"
pass "[B] the throwaway server has no raseed_* roles"

if env -u OWNER_PASSWORD -u APP_PASSWORD -u AUTH_PASSWORD -u PLATFORM_PASSWORD bash scripts/restore.sh "$fresh" "$dump" >/dev/null 2>"$WORK/refuse.err"; then
  fail "restore.sh succeeded with roles missing and no passwords"
fi
grep -q 'PLATFORM_PASSWORD' "$WORK/refuse.err" || fail "restore.sh's refusal does not name the missing passwords: $(cat "$WORK/refuse.err")"
[ "$(q "$fresh" "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")" = 0 ] || fail "the refused restore left tables behind"
[ "$(q "$fresh" "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'raseed\_%'")" = 0 ] || fail "the refused restore created roles"
pass "[B] restore.sh refuses without the passwords and changes nothing"

export OWNER_PASSWORD APP_PASSWORD AUTH_PASSWORD PLATFORM_PASSWORD
OWNER_PASSWORD=$(secret); APP_PASSWORD=$(secret); AUTH_PASSWORD=$(secret); PLATFORM_PASSWORD=$(secret)
bash scripts/restore.sh "$fresh" "$dump" | tee "$WORK/restoreB.out"
grep -q 'provisioning the missing roles' "$WORK/restoreB.out" || fail "restore.sh did not provision the roles"
verify B "$fresh"
# The restored roles must really log in with the provisioned passwords.
app_url="postgresql://raseed_app:$APP_PASSWORD@localhost:$port/raseed"
q "$app_url" "SELECT 1" >/dev/null || fail "[B] raseed_app cannot log in to the restored database"
pass "[B] raseed_app logs in with its provisioned password"

# ---- the count table ----
step "row counts (source = restored A = restored B)"
{ echo "table|rows"; cat "$WORK/counts.source"; } | column -t -s '|' 2>/dev/null || { echo "table|rows"; cat "$WORK/counts.source"; }
echo
cat "$WORK/restoreB.out" | sed -n '/row counts in/,$p'

step "PASS: backup and restore drill (source $src_db)"
