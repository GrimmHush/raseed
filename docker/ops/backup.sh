#!/usr/bin/env bash
# The offsite backup, every 6 hours (Railway cron service, docker/ops/railway.backup.json; M9 Task 6).
#
# pg_dump --format=custom of the whole database, streamed through age to a temp file in /tmp, then
# copied with rclone to <bucket>/.incoming/<name> and moved to its final key, so a final key never holds
# a partial object. Writes daily/YYYY-MM-DD.dump.age, and on the 1st of a month also
# monthly/YYYY-MM.dump.age. Retention is the bucket's lifecycle rules, not this script.
#
# Environment:
#   BACKUP_DATABASE_URL    the raseed_backup role (docker/provision-backup-role.sql), required
#   BACKUP_AGE_RECIPIENT   an age1... public key; only its private half (kept offline) can decrypt, required
#   BACKUP_BUCKET_PATH     an rclone path on the remote named "offsite", e.g. offsite:raseed-backups/prod
#   RCLONE_CONFIG_OFFSITE_*  rclone's environment config for that remote (TYPE=s3, PROVIDER, keys, ...)
#   BACKUP_HEARTBEAT_URL   optional; pinged on success, and <url>/fail on any failure (Better Stack)
#   BACKUP_DATE            optional YYYY-MM-DD, default today in UTC (tests use it to cover the 1st)
#
# Exits non-zero on the first failure. Never prints the database URL, its password or the heartbeat URL.
set -euo pipefail
umask 077

say() { printf 'backup: %s\n' "$*"; }
die() { printf 'backup: %s\n' "$*" >&2; exit 1; }

heartbeat() {
  [ -n "${BACKUP_HEARTBEAT_URL:-}" ] || return 0
  curl -fsS --max-time 10 --retry 2 -o /dev/null "${BACKUP_HEARTBEAT_URL%/}$1" \
    || printf 'backup: the heartbeat ping failed\n' >&2
}

tmp=
pending=
finish() {
  local status=$?
  [ -z "$tmp" ] || rm -f "$tmp"
  if [ "$status" -ne 0 ]; then
    # An interrupted upload leaves at most an .incoming object, never a final one; tidy it if possible.
    [ -z "$pending" ] || rclone deletefile "$pending" >/dev/null 2>&1 || true
    printf 'backup: FAILED (exit %s)\n' "$status" >&2
    heartbeat /fail
  fi
  exit "$status"
}
trap finish EXIT

# ---- configuration, checked before anything is dumped ----
[ -n "${BACKUP_DATABASE_URL:-}" ] || die "BACKUP_DATABASE_URL is not set"
[ -n "${BACKUP_AGE_RECIPIENT:-}" ] || die "BACKUP_AGE_RECIPIENT is not set (an age1... public key); refusing to dump without encryption"
case "$BACKUP_AGE_RECIPIENT" in
  age1?*) ;;
  *) die "BACKUP_AGE_RECIPIENT is not an age1... public key" ;;
esac
[ -n "${BACKUP_BUCKET_PATH:-}" ] || die "BACKUP_BUCKET_PATH is not set (e.g. offsite:raseed-backups/prod)"
day=${BACKUP_DATE:-$(date -u +%Y-%m-%d)}
[[ "$day" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || die "BACKUP_DATE must be YYYY-MM-DD"
dest=${BACKUP_BUCKET_PATH%/}

# ---- dump and encrypt ----
tmp=$(mktemp /tmp/raseed-backup.XXXXXX)
say "dumping (pg_dump --format=custom | age) for $day"
pg_dump --format=custom --dbname="$BACKUP_DATABASE_URL" \
  | age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" --output "$tmp"
[ -s "$tmp" ] || die "the encrypted dump is empty"
bytes=$(wc -c <"$tmp" | tr -d ' ')

# ---- upload: a temp key, then a move to the final key ----
# put <final key under the bucket path>
put() {
  local final=$1
  pending="$dest/.incoming/${final##*/}"
  rclone copyto "$tmp" "$pending"
  rclone moveto "$pending" "$dest/$final"
  pending=
  say "wrote $final ($bytes bytes)"
}

put "daily/$day.dump.age"
if [ "${day##*-}" = 01 ]; then
  put "monthly/${day%-*}.dump.age"
fi

heartbeat ""
say "done"
