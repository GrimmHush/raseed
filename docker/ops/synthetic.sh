#!/usr/bin/env bash
# The synthetic login check (Railway cron service every 15 minutes, docker/ops/railway.synthetic.json;
# M9 Task 6). As a dedicated test user:
#   1. GET  /api/health/ready
#   2. POST /api/auth/login   {identifier, password, deviceId}  -> accessToken
#   3. GET  /api/dashboard    with Authorization: Bearer <accessToken>
# Every call has --max-time 10. Any non-2xx (or a timeout) exits 1 and pings <heartbeat>/fail; success
# pings <heartbeat>.
#
# Environment: SYNTHETIC_BASE_URL (e.g. https://raseedstock.com), SYNTHETIC_EMAIL, SYNTHETIC_PASSWORD,
# SYNTHETIC_HEARTBEAT_URL (optional: unset means no ping), SYNTHETIC_DEVICE_ID (optional, unset or empty
# means "raseed-synthetic-check"). loginSchema requires a non-empty deviceId (sessions are bound to one
# device); without it every login is a 422. A fixed id keeps the account on one "device" run after run.
#
# Secrets: the password and the token are never printed and never put on a command line (a process's
# argv is readable in /proc). The login body is built by jq from the environment ($ENV) and piped to curl;
# the token lives in a shell variable and reaches curl as a header on stdin (-H @-), written by the
# printf builtin. Response bodies go to a private temp file that is deleted on exit, never to the log.
# Only the step, its HTTP status and its time are printed. The login ends the user's other session
# (one active device per user), so this must be a dedicated account, never a real user's.
set -euo pipefail
umask 077

say() { printf 'synthetic: %s\n' "$*"; }

heartbeat() {
  [ -n "${SYNTHETIC_HEARTBEAT_URL:-}" ] || return 0
  curl -fsS --max-time 10 --retry 2 -o /dev/null "${SYNTHETIC_HEARTBEAT_URL%/}$1" \
    || printf 'synthetic: the heartbeat ping failed\n' >&2
}

body=
finish() {
  local status=$?
  [ -z "$body" ] || rm -f "$body"
  if [ "$status" -ne 0 ]; then
    printf 'synthetic: FAILED (exit %s)\n' "$status" >&2
    heartbeat /fail
    exit 1
  fi
}
trap finish EXIT

for v in SYNTHETIC_BASE_URL SYNTHETIC_EMAIL SYNTHETIC_PASSWORD; do
  [ -n "${!v:-}" ] || { printf 'synthetic: %s is not set\n' "$v" >&2; exit 1; }
done
base=${SYNTHETIC_BASE_URL%/}
# ${:-} rather than jq's //, which would keep an empty string (and the API refuses a blank deviceId).
SYNTHETIC_DEVICE_ID=${SYNTHETIC_DEVICE_ID:-raseed-synthetic-check}
export SYNTHETIC_DEVICE_ID
body=$(mktemp /tmp/synthetic.XXXXXX)

# check <step name> <http code> <seconds>: a 2xx passes, anything else ends the run.
check() {
  case "$2" in
    2??) say "$1 $2 (${3}s)" ;;
    *) printf 'synthetic: %s answered %s (%ss)\n' "$1" "$2" "$3" >&2; exit 1 ;;
  esac
}
# out: "<code> <seconds>" from curl's -w; curl's own failure (timeout, DNS) reads as code 000.
W='%{http_code} %{time_total}'

out=$(curl -sS --max-time 10 -o "$body" -w "$W" "$base/api/health/ready") || true
check "ready" "${out%% *}" "${out#* }"

out=$(jq -n '{identifier: $ENV.SYNTHETIC_EMAIL, password: $ENV.SYNTHETIC_PASSWORD, deviceId: ($ENV.SYNTHETIC_DEVICE_ID // "raseed-synthetic-check")}' \
  | curl -sS --max-time 10 -o "$body" -w "$W" -H 'content-type: application/json' --data-binary @- \
    "$base/api/auth/login") || true
check "login" "${out%% *}" "${out#* }"
token=$(jq -r '.accessToken // empty' <"$body")
: >"$body"
[ -n "$token" ] || { printf 'synthetic: the login answer has no accessToken\n' >&2; exit 1; }

out=$(printf 'Authorization: Bearer %s\n' "$token" \
  | curl -sS --max-time 10 -o "$body" -w "$W" -H @- "$base/api/dashboard") || true
token=
check "dashboard" "${out%% *}" "${out#* }"

heartbeat ""
say "ok"
