#!/usr/bin/env bash
# Stops the local client-review staging (scripts/staging-up.sh): the Cloudflare tunnel, then the
# raseed-staging containers. The data stays (the volume and out/staging/ are kept), so staging-up.sh
# brings back the same company and logins under a new URL.
#
#   bash scripts/staging-down.sh             # stop, keep everything
#   bash scripts/staging-down.sh --destroy   # ALSO delete the database volume and out/staging/
#                                            # (asks you to type "destroy"; refused when not interactive)
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/lib/staging.sh

PROJECT=raseed-staging
COMPOSE=(docker compose -f docker-compose.staging.yml -p "$PROJECT")
STATE=out/staging

DESTROY=0
for arg in "$@"; do
  case "$arg" in
    --destroy) DESTROY=1 ;;
    -h | --help) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fail "unknown argument $arg (known: --destroy, --help)" ;;
  esac
done

if [ "$DESTROY" = 1 ]; then
  if [ ! -t 0 ]; then
    fail "--destroy deletes the staging database and every credential in $STATE; it needs a person at a terminal to confirm. Refused (stdin is not a terminal)."
  fi
  printf 'This DELETES the staging database (volume %s_staging-pgdata) and %s/ (secrets, credentials).\nType destroy to continue: ' "$PROJECT" "$STATE"
  read -r answer
  [ "$answer" = destroy ] || fail "not confirmed; nothing was changed"
fi

# The compose file needs its variables to parse, even for stop and down; their values do not matter here.
if [ -f "$STATE/secrets.env" ]; then
  # shellcheck disable=SC1090
  source "$STATE/secrets.env"
fi
for v in STAGING_PG_PASSWORD STAGING_OWNER_PASSWORD STAGING_APP_PASSWORD STAGING_AUTH_PASSWORD \
  STAGING_PLATFORM_PASSWORD STAGING_JWT_ACCESS_SECRET STAGING_JWT_REFRESH_SECRET STAGING_PLATFORM_JWT_SECRET STAGING_PLATFORM_MFA_KEY STAGING_TENANT_MFA_KEY; do
  export "$v=${!v:-unused}"
done

step "stopping the Cloudflare tunnel"
pid=$(cat "$STATE/cloudflared.pid" 2>/dev/null || true)
if [ -z "$pid" ]; then
  echo "  no tunnel PID recorded"
else
  case "$(uname -s)" in
    MINGW* | MSYS* | CYGWIN*)
      # A Windows PID: check it is still cloudflared before killing (PIDs are reused).
      if tasklist //FI "PID eq $pid" //NH 2>/dev/null | grep -qi cloudflared; then
        taskkill //PID "$pid" //F >/dev/null && pass "cloudflared (PID $pid) stopped"
      else
        echo "  cloudflared (PID $pid) is not running"
      fi
      ;;
    *)
      if kill -0 "$pid" 2>/dev/null; then kill "$pid" && pass "cloudflared (PID $pid) stopped"
      else echo "  cloudflared (PID $pid) is not running"; fi
      ;;
  esac
fi
rm -f "$STATE/cloudflared.pid" "$STATE/url"

if [ "$DESTROY" = 1 ]; then
  step "removing the $PROJECT containers AND its volume"
  "${COMPOSE[@]}" down -v --remove-orphans
  rm -rf "$STATE"
  pass "staging destroyed; the next staging-up.sh starts from scratch"
else
  step "stopping the $PROJECT containers (data kept)"
  "${COMPOSE[@]}" stop
  pass "stopped; bash scripts/staging-up.sh starts it again with a new URL"
fi
