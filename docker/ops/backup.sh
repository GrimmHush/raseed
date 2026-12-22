#!/usr/bin/env bash
# The offsite backup, every 6 hours (Railway cron service, docker/ops/railway.backup.json; M9 Task 6).
#
# pg_dump --format=custom of the whole database, streamed through age to a temp file in /tmp, then
# copied with rclone to <bucket>/.incoming/<name> and moved to its final key, so a final key never holds
# a partial object. Writes daily/YYYY-MM-DDTHH.dump.age (UTC date and hour, so each 6-hourly run keeps its own
# object and a re-run in the same hour replaces it; M16-l), and on the 1st of a month also monthly/YYYY-MM.dump.age
# (one a month: every run on the 1st replaces it, the last one stays). Retention is the bucket's lifecycle rules on
# the daily/ and monthly/ prefixes, not this script.
#
# Environment:
#   BACKUP_DATABASE_URL    the raseed_backup role (docker/provision-backup-role.sql), required
#   BACKUP_AGE_RECIPIENT   an age1... public key; only its private half (kept offline) can decrypt, required
#   BACKUP_BUCKET_PATH     an rclone path on the remote named "offsite", e.g. offsite:raseed-backups/prod
#   RCLONE_CONFIG_OFFSITE_*  rclone's environment config for that remote (TYPE=s3, PROVIDER, keys, ...)
#   BACKUP_HEARTBEAT_URL   optional; pinged on success, and <url>/fail on any failure (Better Stack)
#   BACKUP_DATE            optional YYYY-MM-DD, default today in UTC (tests use it to cover the 1st)
#   BACKUP_HOUR            optional HH (00-23), default the current UTC hour (tests use it to name the object)
#   DB_SIZE_ALERT_MB       optional, a whole number of MB; with DB_SIZE_HEARTBEAT_URL, the database-size check
#   DB_SIZE_HEARTBEAT_URL  optional; a SEPARATE heartbeat (audit-16 L20). With both set, after the backup is uploaded
#                          and reported, pg_database_size is read as the backup role: over the limit it pings
#                          <url>/fail with the size and limit in the body, otherwise <url>. A failed size check
#                          pings <url>/fail. DB_SIZE_ALERT_MB unset: no size check. DB_SIZE_HEARTBEAT_URL unset: no database check
#                          at all, size or connections (see DB_CONN_ALERT_PCT). One ping per run for both checks.
#                          Never changes the backup's heartbeat or exit.
#   DB_CONN_ALERT_PCT      optional, a whole number from 1 to 100; with DB_SIZE_HEARTBEAT_URL, the connections check:
#                          sessions logged in as a role, server-wide, against max_connections minus
#                          superuser_reserved_connections (only that one: Postgres 16's reserved_connections, default 0,
#                          is not subtracted). Over the percentage fails the same heartbeat; one run sends
#                          one ping for both checks. A 6-hourly sample catches mis-sized pools and leaked connections,
#                          not spikes (a spike shows as P2028 errors in the API logs).
#
# After a successful backup, the scheduled jobs (M15, O2, C17, D-122; run_jobs below): POST $JOBS_URL/jobs/<job>
# with the bearer JOBS_TOKEN, over Railway's private network, every page of each job. Their result never changes
# the backup's: they run after its heartbeat, have their own, and the script still exits 0. A failed backup exits
# through the trap before them, so they are skipped that run.
#   JOBS_URL                  the API's private URL, e.g. http://api.railway.internal:3000 (no /api prefix)
#   JOBS_TOKEN                the API's JOBS_TOKEN; never printed
#   RECONCILE_HEARTBEAT_URL   optional; pinged when every job call succeeded and the two reconciliations,
#                             billing-sweep and terms-notice found nothing (a failed company counts: M19, D-181),
#                             <url>/fail otherwise (also when JOBS_URL or JOBS_TOKEN is unset)
#   JOBS_HOUR_UTC             optional, default the UTC hour when the script STARTS (read before the dump, so a
#                             backup that runs past the hour still makes the 00 run's Paystack check; FR-M6);
#                             paystack-reconcile, paddle-reconcile and metrics-rollup run only at 00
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
# One clock read for the default date and hour, so a run that starts at midnight cannot pair two different days.
now=$(date -u +%Y-%m-%dT%H)
day=${BACKUP_DATE:-${now%T*}}
[[ "$day" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || die "BACKUP_DATE must be YYYY-MM-DD"
hour=${BACKUP_HOUR:-${now#*T}}
[[ "$hour" =~ ^([01][0-9]|2[0-3])$ ]] || die "BACKUP_HOUR must be HH, 00 to 23"
dest=${BACKUP_BUCKET_PATH%/}
# The jobs' hour gate is read now, before the dump (FR-M6): read after a backup that took over an hour, the 00 run
# would see 01 and skip the day's Paystack check.
jobs_hour=${JOBS_HOUR_UTC:-$(date -u +%H)}

# ---- dump and encrypt ----
tmp=$(mktemp /tmp/raseed-backup.XXXXXX)
say "dumping (pg_dump --format=custom | age) for ${day}T$hour"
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

put "daily/${day}T$hour.dump.age"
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

# run_jobs: billing-sweep on every run, then terms-notice on every run (M17, O2: the Terms-change email; it does nothing
# while no Terms version is published), then paystack-reconcile and paddle-reconcile (M31; nothing unless Paddle
# is the provider) once a day (the 00 UTC run), then ledger-reconcile on
# every run (FR-M6: the customer-facing jobs first, so a long ledger-reconcile can only use up the deadline after the
# reminders and price notices went out; a long sweep can push ledger-reconcile out of a run instead, which /fails the
# reconcile heartbeat and is retried 6 hours later), then metrics-rollup once a day (the 00 UTC run; M18 Task 7, D-170:
# last, because it is for the platform metrics only, and each run recomputes the current and previous week, so a day it
# misses is caught up the next day; its findings are not counted, but a failed call fails the reconcile heartbeat like
# any job's). Findings counted: both reconciliations', and (M19 T5, D-181) billing-sweep's and terms-notice's. Those two
# never report a finding of their own (billing-sweep.ts and terms-notice.ts return `findings: 0`), so any finding of
# theirs is a company whose run threw in JobsController (`job <name> failed company=...`, counted there as 1). An email
# that fails to send after the commit is caught and logged there (`alerting failed`), not counted, so a provider outage
# alone does not fail the heartbeat. Pings RECONCILE_HEARTBEAT_URL when every call succeeded and no
# counted job found anything, <url>/fail otherwise.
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
  [[ "$limit" =~ ^[0-9]{1,9}$ ]] || limit=2700 # base 10 below: a leading zero is not octal
  JOBS_DEADLINE=$((SECONDS + 10#$limit))
  local -a jobs=(billing-sweep terms-notice)
  [ "$hour" != 00 ] || jobs+=(paystack-reconcile paddle-reconcile)
  jobs+=(ledger-reconcile)
  [ "$hour" != 00 ] || jobs+=(metrics-rollup)
  for name in "${jobs[@]}"; do
    if run_job "$name"; then
      case $name in ledger-reconcile | paystack-reconcile | paddle-reconcile | billing-sweep | terms-notice) findings=$((findings + JOB_FINDINGS)) ;; esac
    else
      failed=1
    fi
  done
  if [ "$failed" = 0 ] && [ "$findings" = 0 ]; then
    say "jobs: done, nothing found"
    reconcile_ping ""
  else
    printf 'jobs: FAILED (a job call failed: %s; findings: %s)\n' "$([ "$failed" = 1 ] && echo yes || echo no)" "$findings" >&2
    reconcile_ping /fail
  fi
  [ -z "$xtrace" ] || set -x
  return 0
}

# ---- database size (audit-16 L20, M16-l): after the backup, on its own heartbeat, never part of its result ----
size_ping() {
  local suffix=$1 body=${2:-}
  if [ -n "$body" ]; then
    curl -fsS --max-time 10 --retry 2 -o /dev/null --data-raw "$body" "${DB_SIZE_HEARTBEAT_URL%/}$suffix" \
      || printf 'backup: the size heartbeat ping failed\n' >&2
  else
    curl -fsS --max-time 10 --retry 2 -o /dev/null "${DB_SIZE_HEARTBEAT_URL%/}$suffix" \
      || printf 'backup: the size heartbeat ping failed\n' >&2
  fi
}
# The database checks (size, connections) share ONE ping, so a run that fails one check and passes the other sends a
# single /fail. Each check appends its failure to db_failures (newline-separated) and sets db_checks_ran.
db_failures=""
db_checks_ran=0
db_check_failed() {
  printf 'backup: %s\n' "$1" >&2
  db_failures=${db_failures:+$db_failures$'\n'}$1
}
# The checks run with errexit off (called as `run_db_checks || true`), so every status is checked by hand.
check_db_size() {
  local limit=${DB_SIZE_ALERT_MB:-} bytes="" mb=0 msg=""
  [ -n "$limit" ] && [ -n "${DB_SIZE_HEARTBEAT_URL:-}" ] || return 0
  db_checks_ran=1
  # More than 9 digits is refused too: a 20-digit value overflows bash's integer compare and would fall to the success ping.
  if ! [[ "$limit" =~ ^[0-9]+$ ]] || [ "${#limit}" -gt 9 ] || [ "$limit" -eq 0 ]; then
    db_check_failed "DB_SIZE_ALERT_MB is not a whole number of MB above 0; the database size was not checked"
    return 0
  fi
  # As the backup role: pg_database_size needs only CONNECT on the database, which it has.
  if ! bytes=$(PGCONNECT_TIMEOUT=10 PGOPTIONS='-c statement_timeout=30000' psql --dbname="$BACKUP_DATABASE_URL" -XAtq \
    -c 'SELECT pg_database_size(current_database())' 2>/dev/null) || ! [[ "$bytes" =~ ^[0-9]+$ ]]; then
    db_check_failed "could not read the database size (limit $limit MB)"
    return 0
  fi
  mb=$(((bytes + 1048575) / 1048576)) # rounded up, so "over" never shows a size equal to the limit
  if [ "$mb" -gt "$limit" ]; then
    msg="database size $mb MB is over DB_SIZE_ALERT_MB=$limit MB ($bytes bytes)"
    db_check_failed "$msg"
  else
    say "database size $mb MB (limit $limit MB)"
  fi
  return 0
}
# check_db_connections: sessions that logged in as a role, on the whole server (max_connections is server-wide),
# against max_connections minus superuser_reserved_connections. As the backup role only usesysid and datname are
# visible for other roles' sessions (backend_type is NULL), so it cannot filter on backend_type. Background processes
# (checkpointer, walwriter, autovacuum) have no role and are not counted; parallel workers and replication senders
# carry one and are, which over-counts slightly, the safe side.
check_db_connections() {
  local pct=${DB_CONN_ALERT_PCT:-} row="" used="" usable=""
  [ -n "$pct" ] && [ -n "${DB_SIZE_HEARTBEAT_URL:-}" ] || return 0
  db_checks_ran=1
  if ! [[ "$pct" =~ ^[0-9]+$ ]] || [ "${#pct}" -gt 3 ] || [ "$pct" -lt 1 ] || [ "$pct" -gt 100 ]; then
    db_check_failed "DB_CONN_ALERT_PCT is not a whole number from 1 to 100; connections were not checked"
    return 0
  fi
  if ! row=$(PGCONNECT_TIMEOUT=10 PGOPTIONS='-c statement_timeout=30000' psql --dbname="$BACKUP_DATABASE_URL" -XAtq \
    -c "SELECT (SELECT count(*) FROM pg_stat_activity WHERE usesysid IS NOT NULL) || ' ' || (current_setting('max_connections')::int - current_setting('superuser_reserved_connections')::int)" \
    2>/dev/null) || ! [[ "$row" =~ ^[0-9]+\ [0-9]+$ ]]; then
    db_check_failed "could not read the database connections (alert at $pct%)"
    return 0
  fi
  used=${row% *}
  usable=${row#* }
  if [ $((used * 100)) -gt $((usable * 10#$pct)) ]; then
    db_check_failed "database connections $used of $usable usable is over DB_CONN_ALERT_PCT=$pct%"
  else
    say "database connections $used of $usable usable (alert at $pct%)"
  fi
  return 0
}
# report_db_checks: one ping for both checks: /fail with every failure message, a plain ping when a check ran and
# passed, nothing when none ran.
report_db_checks() {
  [ "$db_checks_ran" = 1 ] || return 0
  if [ -n "$db_failures" ]; then
    size_ping /fail "$db_failures"
  else
    size_ping ""
  fi
}
run_db_checks() {
  check_db_size
  check_db_connections
  report_db_checks
  return 0
}

# The backup is done and reported: from here no exit (a SIGTERM while the jobs run included) may go through finish()
# and ping the BACKUP heartbeat's /fail. The temp dump is removed first, as finish() would have.
rm -f "$tmp"
tmp=
trap - EXIT
run_db_checks || true
run_jobs || true
exit 0
