#!/usr/bin/env bash
# Extract one tenant's rows as CSV, one file per table, from a SIDE database (a restored copy), never
# from production (M9 Task 6).
#
#   bash scripts/extract-tenant.sh <side-db superuser URL> <companyId> <outdir>
#
# It finds every table in public that has a "companyId" column, plus companies (filtered on id), and
# writes <outdir>/<table>.csv for each with \copy (SELECT ...) TO STDOUT (CSV, with a header). The URL
# must be a superuser's: FORCE ROW LEVEL SECURITY would otherwise hide the rows. The session is
# read-only (default_transaction_read_only), so the script cannot change the database.
#
# Guards:
#   - PROTECTED_DB_HOST: when set, a URL whose HOST equals it (case-insensitive) is refused. The host is
#     the guard, not the database name: every Railway Postgres database is called "railway". Set it to
#     production's host (e.g. its public proxy host) in the shell you run this from.
#   - companyId must be a UUID; outdir must not exist or be empty.
#
# Includes users (password hashes), password_reset_tokens (token hashes), email_verification_tokens (token
# hashes and addresses) and user_mfa (encrypted authenticator secrets, recovery-code hashes; M14, D-110): strip
# those files before handing an export to anyone. Runs psql from the postgres:16 image (scripts/lib/pg-docker.sh). Never
# prints the URL or its password.
set -euo pipefail

[ "$#" -eq 3 ] || { echo "usage: bash scripts/extract-tenant.sh <side-db superuser URL> <companyId> <outdir>" >&2; exit 2; }
url=$1
cid=$2
out=$3
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=lib/pg-docker.sh
. "$here/lib/pg-docker.sh"

# The host as written in the URL (before pg_url rewrites localhost for the container).
host=$(printf '%s' "$url" | sed -E 's#^postgres(ql)?://([^@/]*@)?(\[[^]]*\]|[^:/?]*).*#\3#')
if [ -n "${PROTECTED_DB_HOST:-}" ]; then
  if [ "$(printf '%s' "$host" | tr '[:upper:]' '[:lower:]')" = "$(printf '%s' "$PROTECTED_DB_HOST" | tr '[:upper:]' '[:lower:]')" ]; then
    echo "extract-tenant: refusing: the URL's host is PROTECTED_DB_HOST ($PROTECTED_DB_HOST). Extract from a restored side database." >&2
    exit 1
  fi
fi
[[ "$cid" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]] \
  || { echo "extract-tenant: companyId must be a UUID" >&2; exit 1; }
if [ -e "$out" ] && [ -n "$(ls -A "$out" 2>/dev/null)" ]; then
  echo "extract-tenant: $out exists and is not empty" >&2
  exit 1
fi

# rpsql <psql args...>: psql in the image, read-only session, stdin closed unless given.
rpsql() {
  local args='' a
  for a in "$@"; do args+=" $(printf '%q' "$a")"; done
  pgrun "$url" "PGOPTIONS='-c default_transaction_read_only=on' psql \"\$DATABASE_URL\" -v ON_ERROR_STOP=1 -X -q$args"
}

found=$(rpsql -tA -c "SELECT 1 FROM companies WHERE id = '$cid'" </dev/null)
[ "$found" = 1 ] || { echo "extract-tenant: no company $cid in database $(pg_db_name "$url")" >&2; exit 1; }

tables=$(rpsql -tA -c "SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'companyId' AND table_name IN (SELECT tablename FROM pg_tables WHERE schemaname = 'public') ORDER BY table_name" </dev/null)
[ -n "$tables" ] || { echo "extract-tenant: no table in public has a companyId column" >&2; exit 1; }

mkdir -p "$out"
echo "extract-tenant: company $cid from database $(pg_db_name "$url") into $out"
extract() { # extract <table> <filter column>
  rpsql -c "\\copy (SELECT * FROM public.\"$1\" WHERE \"$2\" = '$cid') TO STDOUT WITH (FORMAT csv, HEADER)" </dev/null >"$out/$1.csv"
  printf '  %-24s %s\n' "$1" "$(($(wc -l <"$out/$1.csv") - 1)) data lines"
}
extract companies id
for t in $tables; do
  extract "$t" companyId
done
echo "extract-tenant: $(($(printf '%s\n' "$tables" | wc -l) + 1)) tables written"
