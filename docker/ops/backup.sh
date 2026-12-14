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
# After a successful backup, the scheduled jobs (M15, O2, C17, D-122; run_jobs below): POST $JOBS_URL/jobs/<job>
# with the bearer JOBS_TOKEN, over Railway's private network, every page of each job. Their result never changes
# the backup's: they run after its heartbeat, have their own, and the script still exits 0. A failed backup exits
# through the trap before them, so they are skipped that run.
#   JOBS_URL                  the API's private URL, e.g. http://api.railway.internal:3000 (no /api prefix)
#   JOBS_TOKEN                the API's JOBS_TOKEN; never printed
#   RECONCILE_HEARTBEAT_URL   optional; pinged when every job call succeeded and the two reconciliations found
#                             nothing, <url>/fail otherwise (also when JOBS_URL or JOBS_TOKEN is unset)
#   JOBS_HOUR_UTC             optional, default the UTC hour when the script STARTS (read before the dump, so a
#                             backup that runs past the hour still makes the 00 run's Paystack check; FR-M6);
#                             paystack-reconcile runs only at 00
#   JOBS_DEADLINE_SECONDS     optional, default 2700 (45 minutes): no job call starts after it; then <url>/fail
#
# Exits non-zero on the first failure of the backup. Never prints the database URL, its password, the heartbeat
# URLs or the jobs token.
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
# The jobs' hour gate is read now, before the dump (FR-M6): read after a backup that took over an hour, the 00 run
# would see 01 and skip the day's Paystack check.
jobs_hour=${JOBS_HOUR_UTC:-$(date -u +%H)}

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

# ---- scheduled jobs (C17, D-122): after the backup, and never part of its result ----
reconcile_ping() {
  [ -n "${RECONCILE_HEARTBEAT_URL:-}" ] || return 0
  curl -fsS --max-time 10 --retry 2 -o /dev/null "${RECONCILE_HEARTBEAT_URL%/}$1" \
    || printf 'jobs: the reconcile heartbeat ping failed\n' >&2
}

JOB_FINDINGS=0
JOBS_DEADLINE=0
# run_job <name>: every page of one job, at most 200 calls. Sets JOB_FINDINGS to its total; returns 1 on a failed
# call or an answer that is not the job route's JSON. Every status is checked by hand: run_jobs runs with errexit
# off (it is called as `run_jobs || true`), so nothing here may rely on set -e.
run_job() {
  local name=$1 cursor="" body="" out="" found="" next="" calls=0 total=0
  JOB_FINDINGS=0
  while :; do
    calls=$((calls + 1))
    if [ "$calls" -gt 200 ]; then
      printf 'jobs: %s did not finish in 200 calls\n' "$name" >&2
      return 1
    fi
    if [ "$SECONDS" -ge "$JOBS_DEADLINE" ]; then
      printf 'jobs: %s stopped: the jobs step passed its deadline\n' "$name" >&2
      return 1
    fi
    if [ -z "$cursor" ]; then
      body='{}'
    else
      body=$(jq -nc --arg cursor "$cursor" '{cursor: $cursor}') || return 1
    fi
    # The token goes to curl on stdin (-H @-), so it is never in a process listing or a trace.
    if ! out=$(printf 'authorization: Bearer %s\n' "$JOBS_TOKEN" | curl -fsS --max-time 120 -X POST -H @- \
      -H 'content-type: application/json' --data "$body" "${JOBS_URL%/}/jobs/$name"); then
      printf 'jobs: %s failed (call %s)\n' "$name" "$calls" >&2
      return 1
    fi
    if ! found=$(printf '%s' "$out" | jq -er '.findings | if type == "number" and . >= 0 and . == floor then . else error("findings") end' 2>/dev/null) \
      || ! next=$(printf '%s' "$out" | jq -r '.nextCursor | if . == null then "" elif type == "string" and . != "" then . else error("nextCursor") end' 2>/dev/null); then
      printf 'jobs: %s answered something that is not a job result (call %s)\n' "$name" "$calls" >&2
      return 1
    fi
    total=$((total + found))
    [ -n "$next" ] || break
    if [ "$next" = "$cursor" ]; then
      printf 'jobs: %s did not advance its cursor (call %s)\n' "$name" "$calls" >&2
      return 1
    fi
    cursor=$next
  done
  JOB_FINDINGS=$total
  say "job $name: $total findings in $calls calls"
}

# run_jobs: billing-sweep on every run, then paystack-reconcile once a day (the 00 UTC run), then ledger-reconcile on
# every run (FR-M6: the customer-facing job first, so a long ledger-reconcile can only use up the deadline after the
# reminders and price notices went out; a long sweep can push ledger-reconcile out of a run instead, which /fails the
# reconcile heartbeat and is retried 6 hours later). Pings RECONCILE_HEARTBEAT_URL when every call succeeded and both reconciliations found nothing, <url>/fail otherwise.
run_jobs() {
  local xtrace="" hour="" name="" failed=0 findings=0
  # The token must never reach a trace.
  case $- in *x*) xtrace=1; set +x ;; esac
  if [ -z "${JOBS_URL:-}" ] || [ -z "${JOBS_TOKEN:-}" ]; then
    printf 'jobs: JOBS_URL or JOBS_TOKEN is not set; the scheduled jobs did not run\n' >&2
    reconcile_ping /fail
    [ -z "$xtrace" ] || set -x
    return 0
  fi
  hour=$jobs_hour
  local limit=${JOBS_DEADLINE_SECONDS:-2700}
  [[ "$limit" =~ ^[0-9]+$ ]] || limit=2700
  JOBS_DEADLINE=$((SECONDS + limit))
  local -a jobs=(billing-sweep)
  [ "$hour" != 00 ] || jobs+=(paystack-reconcile)
  jobs+=(ledger-reconcile)
  for name in "${jobs[@]}"; do
    if run_job "$name"; then
      case $name in ledger-reconcile | paystack-reconcile) findings=$((findings + JOB_FINDINGS)) ;; esac
    else
      failed=1
    fi
  done
  if [ "$failed" = 0 ] && [ "$findings" = 0 ]; then
    say "jobs: done, nothing found"
    reconcile_ping ""
  else
    printf 'jobs: FAILED (a job call failed: %s; reconciliation findings: %s)\n' "$([ "$failed" = 1 ] && echo yes || echo no)" "$findings" >&2
    reconcile_ping /fail
  fi
  [ -z "$xtrace" ] || set -x
  return 0
}

# The backup is done and reported: from here no exit (a SIGTERM while the jobs run included) may go through finish()
# and ping the BACKUP heartbeat's /fail. The temp dump is removed first, as finish() would have.
rm -f "$tmp"
tmp=
trap - EXIT
run_jobs || true
exit 0
