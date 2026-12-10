#!/usr/bin/env bash
# Restore a backup.sh dump into an EMPTY database, then check the row counts.
#
#   bash scripts/restore.sh <superuser URL of an empty database> <in.dump>
#
# Roles are cluster-wide. On a new server (a fresh Railway Postgres) they do not exist yet, and a
# restore without them fails on the first ownership statement, so this script first runs
# docker/provision-roles.sql when any of the four roles is missing. That needs the passwords, from the
# environment (never arguments): OWNER_PASSWORD, APP_PASSWORD, AUTH_PASSWORD, PLATFORM_PASSWORD.
# When all four roles already exist the passwords are not needed and are not touched. A fifth role,
# raseed_backup, is then made to exist too, and is granted SELECT on everything restored (BACKUP_PASSWORD
# optional; see below).
#
# Then pg_restore --exit-on-error (the first problem stops it; nothing is skipped silently), then
# SELECT count(*) on companies, movements and audit_logs, printed. Runs from the postgres:16 image.
# Never prints the URL or a password.
set -euo pipefail

[ "$#" -eq 2 ] || { echo "usage: bash scripts/restore.sh <superuser URL of an empty database> <in.dump>" >&2; exit 2; }
url=$1
dump=$2
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=lib/pg-docker.sh
. "$here/lib/pg-docker.sh"

[ -f "$dump" ] || { echo "restore: $dump not found" >&2; exit 1; }
db=$(pg_db_name "$url")

tables=$(pgrun "$url" 'psql "$DATABASE_URL" -tAc "SELECT count(*) FROM pg_tables WHERE schemaname = '"'"'public'"'"'"')
[ "$tables" = 0 ] || { echo "restore: database $db is not empty ($tables tables in public); restore into a new, empty database" >&2; exit 1; }

roles=$(pgrun "$url" 'psql "$DATABASE_URL" -tAc "SELECT count(*) FROM pg_roles WHERE rolname IN ('"'"'raseed_owner'"'"','"'"'raseed_app'"'"','"'"'raseed_auth'"'"','"'"'raseed_platform'"'"')"')
if [ "$roles" = 4 ]; then
  echo "restore: the four raseed_* roles already exist; not provisioning"
else
  missing=()
  for v in OWNER_PASSWORD APP_PASSWORD AUTH_PASSWORD PLATFORM_PASSWORD; do
    if [ -z "${!v:-}" ]; then missing+=("$v"); fi
  done
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "restore: only $roles of the 4 raseed_* roles exist and these are not set: ${missing[*]}" >&2
    echo "restore: set them (see docs/OPERATIONS.md) so docker/provision-roles.sql can create the roles" >&2
    exit 1
  fi
  echo "restore: provisioning the missing roles (docker/provision-roles.sql)"
  pgrun "$url" 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -v owner_password="$OWNER_PASSWORD" -v app_password="$APP_PASSWORD" -v auth_password="$AUTH_PASSWORD" -v platform_password="$PLATFORM_PASSWORD" -f -' \
    <"$here/../docker/provision-roles.sql"
fi

# raseed_backup (the offsite backup job's read-only BYPASSRLS login) is a fifth role: a production dump
# carries GRANT ... TO raseed_backup and default privileges for it, so pg_restore --exit-on-error stops
# without it. docker/provision-backup-role.sql runs twice (it is idempotent):
#   - BEFORE pg_restore, so the role exists. It creates the role only when missing, with BACKUP_PASSWORD
#     when set, else a throwaway password generated in the container and never shown, and grants CONNECT
#     and USAGE. Its GRANT SELECT ON ALL TABLES grants nothing yet: the database is empty.
#   - AFTER pg_restore, so raseed_backup can read every restored table and sequence. A dump taken before
#     raseed_backup existed carries no grants to it, and the default privileges FOR ROLE raseed_owner do
#     not apply either (pg_restore creates each table as the superuser, then ALTERs its owner). Without
#     this second run the next backup of the restored database would fail on the first table.
backup=$(pgrun "$url" 'psql "$DATABASE_URL" -tAc "SELECT count(*) FROM pg_roles WHERE rolname = '"'"'raseed_backup'"'"'"')
if [ "$backup" = 1 ]; then
  echo "restore: raseed_backup already exists; granting it read access to $db (docker/provision-backup-role.sql)"
elif [ -n "${BACKUP_PASSWORD:-}" ]; then
  echo "restore: creating raseed_backup with BACKUP_PASSWORD (docker/provision-backup-role.sql)"
else
  echo "restore: creating raseed_backup with a throwaway password (docker/provision-backup-role.sql); BACKUP_PASSWORD is not set, and a restored copy needs no backup login until you ALTER ROLE raseed_backup PASSWORD"
fi
provision_backup_role() {
  pgrun "$url" 'pw=${BACKUP_PASSWORD:-$(od -An -tx1 -N24 /dev/urandom | tr -d " \n")}; psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -v backup_password="$pw" -f - >/dev/null' \
    <"$here/../docker/provision-backup-role.sql"
}
provision_backup_role

echo "restore: pg_restore into $db"
pgrun "$url" 'pg_restore --exit-on-error --dbname "$DATABASE_URL"' <"$dump"

# The role exists now, so this run changes no password (the value passed is unused); it grants SELECT on
# the tables and sequences pg_restore just created.
echo "restore: granting raseed_backup SELECT on the restored tables (docker/provision-backup-role.sql again)"
provision_backup_role

echo "restore: row counts in $db"
pgrun "$url" 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -tA -F " " -c "SELECT '"'"'companies'"'"', count(*) FROM companies UNION ALL SELECT '"'"'movements'"'"', count(*) FROM movements UNION ALL SELECT '"'"'audit_logs'"'"', count(*) FROM audit_logs"' \
  | awk '{ printf "  %-12s %s\n", $1, $2 }'
echo "restore: done"
