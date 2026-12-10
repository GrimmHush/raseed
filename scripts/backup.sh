#!/usr/bin/env bash
# Back up a whole Raseed database: schema, data, RLS policies, grants and ownership, in pg_dump's
# custom format (compressed, and restorable table by table with pg_restore).
#
#   bash scripts/backup.sh <superuser DATABASE_URL> <out.dump>
#
# The URL must be a superuser's (Railway: postgres, via DATABASE_PUBLIC_URL; local: ADMIN_DATABASE_URL),
# because the dump covers every table under FORCE ROW LEVEL SECURITY, which only a superuser reads in full.
# There is deliberately no --no-owner or --no-acl: the dump records raseed_owner as owner and the
# grants to the other roles (raseed_backup included), and scripts/restore.sh makes those roles exist before restoring.
# Runs pg_dump from the postgres:16 image (docs/OPERATIONS.md). Never prints the URL or its password.
set -euo pipefail

[ "$#" -eq 2 ] || { echo "usage: bash scripts/backup.sh <superuser DATABASE_URL> <out.dump>" >&2; exit 2; }
url=$1
out=$2
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=lib/pg-docker.sh
. "$here/lib/pg-docker.sh"

[ ! -e "$out" ] || { echo "backup: $out already exists; refusing to overwrite it" >&2; exit 1; }
mkdir -p "$(dirname "$out")"
tmp="$out.partial"
trap 'rm -f "$tmp"' EXIT

pgrun "$url" 'exec pg_dump --format=custom --verbose "$DATABASE_URL"' >"$tmp" 2>"$tmp.log" \
  || { echo "backup: pg_dump failed:" >&2; tail -n 20 "$tmp.log" >&2; rm -f "$tmp.log"; exit 1; }
rm -f "$tmp.log"

# A dump that cannot be listed is not a backup.
pgrun "$url" 'pg_restore --list >/dev/null' <"$tmp" || { echo "backup: the dump does not read back" >&2; exit 1; }
mv "$tmp" "$out"
trap - EXIT
echo "backup: wrote $out ($(wc -c <"$out" | tr -d ' ') bytes) from database $(pg_db_name "$url")"
