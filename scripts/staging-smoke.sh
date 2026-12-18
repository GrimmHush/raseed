#!/usr/bin/env bash
# M7 staging smoke test: builds the production images, runs them with docker-compose.staging.yml,
# loads the pilot through the web origin and checks the deployment end to end.
#
#   bash scripts/staging-smoke.sh            # from the repo root; needs Docker, pnpm, node, curl
#   STAGING_KEEP=1 bash scripts/staging-smoke.sh   # leave the stack up afterwards (for debugging)
#
# It mirrors the Railway order (docs/DEPLOY-RAILWAY.md): Postgres, provision-roles.sql, the release
# command (migrations + plan seed) in a one-off API container, then the API and web services.
# Every secret is generated here, for this run only. Exits non-zero on the first failure and removes
# its own compose project (containers AND volume) on exit. It never touches the dev database.
#
# It runs as its OWN project, raseed-staging-smoke (volume raseed-staging-smoke_staging-pgdata), so its
# `down -v` can never reach the persistent client-review stack (scripts/staging-up.sh, project
# raseed-staging). Both publish localhost:8080, so stop the review stack first (scripts/staging-down.sh).
# The smoke run's pilot output goes to out/pilot; the review stack keeps its own in out/staging/pilot.
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/lib/staging.sh

PROJECT=raseed-staging-smoke
COMPOSE=(docker compose -f docker-compose.staging.yml -p "$PROJECT")
WEB=http://localhost:8080
EDGE_IP=203.0.113.7
WORK=$(mktemp -d)

cleanup() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    echo "---- FAILED (exit $status); last API and web logs ----" >&2
    "${COMPOSE[@]}" logs --tail 60 api web >&2 2>/dev/null || true
  fi
  if [ "${STAGING_KEEP:-}" = "1" ]; then
    echo "STAGING_KEEP=1: leaving $PROJECT up; remove with: ${COMPOSE[*]} down -v" >&2
  else
    "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  rm -rf "$WORK"
  exit "$status"
}
trap cleanup EXIT

# ---- generated secrets (hex: safe inside a connection URL) ----
staging_generate_db_secrets
# The smoke stack is the plain localhost one (TRUST_PROXY=2, curl plays the edge), whatever the
# caller's shell has set for the review stack.
unset STAGING_PUBLIC_URL STAGING_TRUST_PROXY

PILOT_COMPANY="Staging Pilot $(secret 3 hex)"
export PILOT_OWNER_EMAIL="owner-$(secret 4 hex)@staging.example.com"
export PILOT_OWNER_PASSWORD; PILOT_OWNER_PASSWORD="Pw-$(secret 12 hex)"
export PILOT_SM_EMAIL="stores-$(secret 4 hex)@staging.example.com"
export PILOT_PLATFORM_EMAIL="ops-$(secret 4 hex)@staging.example.com"
export PILOT_PLATFORM_PASSWORD; PILOT_PLATFORM_PASSWORD="Pw-$(secret 12 hex)"
export PILOT_ACTIVATE_MONTHS=1

# ---- 1. images ----
step "building the images"
"${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
build_start=$(date +%s)
"${COMPOSE[@]}" build
echo "  build took $(( $(date +%s) - build_start ))s"
docker image ls --format '  {{.Repository}}:{{.Tag}} {{.Size}}' | grep 'raseed-staging-' || true

# ---- 2. database, roles, release ----
step "starting Postgres"
"${COMPOSE[@]}" up -d --wait postgres

step "provisioning the four roles (docker/provision-roles.sql)"
if "${COMPOSE[@]}" exec -T postgres psql -U postgres -d raseed -v ON_ERROR_STOP=1 -q \
  -v owner_password=x -v app_password=x -v auth_password=x <docker/provision-roles.sql >/dev/null 2>&1; then
  fail "provision-roles.sql succeeded without -v platform_password"
fi
[ "$("${COMPOSE[@]}" exec -T postgres psql -U postgres -d raseed -tAc "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'raseed\_%'")" = 0 ] \
  || fail "provision-roles.sql created roles before refusing a missing variable"
pass "provision-roles.sql refuses a missing password variable (non-zero exit, nothing created)"
staging_provision
staging_provision # idempotent: a second run must succeed too
pass "provision-roles.sql ran twice"

step "release: migrations and the plan seed (one-off API container, the Railway pre-deploy command)"
staging_release

# ---- 3. services ----
step "starting the API and web services"
"${COMPOSE[@]}" up -d --wait api web

# ---- 4. the web origin ----
step "checking the web origin $WEB"
curl -sS -o "$WORK/index.html" -D "$WORK/h" -w '%{http_code}' "$WEB/" >"$WORK/code"
[ "$(cat "$WORK/code")" = 200 ] || fail "GET / answered $(cat "$WORK/code")"
grep -qi '<!doctype html' "$WORK/index.html" || fail "GET / is not HTML"
[ "$(header "$WORK/h" cache-control)" = "no-cache" ] || fail "GET / cache-control is '$(header "$WORK/h" cache-control)'"
pass "GET / 200 HTML, cache-control no-cache"
[ "$(header "$WORK/h" strict-transport-security)" = "max-age=31536000; includeSubDomains" ] || fail "GET / strict-transport-security is '$(header "$WORK/h" strict-transport-security)'"
[ "$(header "$WORK/h" x-content-type-options)" = "nosniff" ] || fail "GET / x-content-type-options is '$(header "$WORK/h" x-content-type-options)'"
[ "$(header "$WORK/h" x-frame-options)" = "DENY" ] || fail "GET / x-frame-options is '$(header "$WORK/h" x-frame-options)'"
[ -n "$(header "$WORK/h" referrer-policy)" ] || fail "GET / sends no referrer-policy"
PP=$(node --input-type=module -e "import { PERMISSIONS_POLICY } from './apps/web/security-headers.ts'; process.stdout.write(PERMISSIONS_POLICY);")
[ -n "$PP" ] || fail "could not read PERMISSIONS_POLICY from apps/web/security-headers.ts"
[ "$(header "$WORK/h" permissions-policy)" = "$PP" ] || fail "GET / permissions-policy is '$(header "$WORK/h" permissions-policy)'"
pass "GET / HSTS, nosniff, frame protection, referrer-policy, permissions-policy"
# The Content-Security-Policy is exact, and the same on the document, an SPA route and the service worker
# (the browser applies a worker's own response headers to the worker). Node strips the types of the .ts file.
CSP=$(node --input-type=module -e "import { CONTENT_SECURITY_POLICY } from './apps/web/security-headers.ts'; process.stdout.write(CONTENT_SECURITY_POLICY);")
[ -n "$CSP" ] || fail "could not read CONTENT_SECURITY_POLICY from apps/web/security-headers.ts"
[ "$(header "$WORK/h" content-security-policy)" = "$CSP" ] || fail "GET / content-security-policy is '$(header "$WORK/h" content-security-policy)'"
pass "GET / Content-Security-Policy is exact"

code=$(curl -sS -o "$WORK/spa.html" -D "$WORK/h" -w '%{http_code}' "$WEB/some/spa/path")
[ "$code" = 200 ] && grep -qi '<!doctype html' "$WORK/spa.html" || fail "GET /some/spa/path answered $code, not the app shell"
[ "$(header "$WORK/h" cache-control)" = "no-cache" ] || fail "the SPA fallback is cached: '$(header "$WORK/h" cache-control)'"
[ "$(header "$WORK/h" content-security-policy)" = "$CSP" ] || fail "GET /some/spa/path content-security-policy is '$(header "$WORK/h" content-security-policy)'"
pass "GET /some/spa/path 200 HTML (SPA fallback, no-cache), Content-Security-Policy is exact"

for f in sw.js manifest.webmanifest; do
  code=$(curl -sS -o /dev/null -D "$WORK/h" -w '%{http_code}' "$WEB/$f")
  [ "$code" = 200 ] && [ "$(header "$WORK/h" cache-control)" = "no-cache" ] || fail "GET /$f answered $code with cache-control '$(header "$WORK/h" cache-control)'"
  [ "$f" != sw.js ] || [ "$(header "$WORK/h" content-security-policy)" = "$CSP" ] || fail "GET /sw.js content-security-policy is '$(header "$WORK/h" content-security-policy)'"
done
pass "GET /sw.js and /manifest.webmanifest no-cache; /sw.js Content-Security-Policy is exact"

# The locale boot is a file, not an inline script (the CSP allows no inline script), and it must revalidate.
code=$(curl -sS -o "$WORK/boot.js" -D "$WORK/h" -w '%{http_code}' "$WEB/locale-boot.js")
[ "$code" = 200 ] && [ "$(header "$WORK/h" cache-control)" = "no-cache" ] || fail "GET /locale-boot.js answered $code with cache-control '$(header "$WORK/h" cache-control)'"
header "$WORK/h" content-type | grep -qi 'javascript' || fail "GET /locale-boot.js content-type '$(header "$WORK/h" content-type)'"
grep -q 'raseed.locale' "$WORK/boot.js" || fail "GET /locale-boot.js is not the locale boot script"
grep -qi '<script src="/locale-boot.js"></script>' "$WORK/index.html" || fail "index.html does not load /locale-boot.js"
! grep -oi '<script[^>]*>' "$WORK/index.html" | grep -qvi 'src=' || fail "index.html has an inline script"
pass "GET /locale-boot.js 200 JavaScript, no-cache; index.html loads it"

code=$(curl -sS -o "$WORK/health.json" -D "$WORK/h" -w '%{http_code}' "$WEB/api/health")
[ "$code" = 200 ] || fail "GET /api/health answered $code"
header "$WORK/h" content-type | grep -q 'application/json' || fail "GET /api/health is not JSON"
[ "$(json "$WORK/health.json" 'j.status + "/" + j.db + "/" + (j.database ?? "-")')" = "ok/up/-" ] || fail "health body $(cat "$WORK/health.json")"
pass "GET /api/health 200 JSON, db up, no database name (production)"
# The API's responses are not the document: Caddy's policy is not applied to /api/* (helmet sends its own there).
[ "$(header "$WORK/h" content-security-policy)" != "$CSP" ] || fail "GET /api/health carries the web origin's Content-Security-Policy"
pass "GET /api/health does not carry the web origin's Content-Security-Policy"

code=$(curl -sS -o "$WORK/404.json" -D "$WORK/h" -w '%{http_code}' "$WEB/api/does-not-exist")
[ "$code" = 404 ] || fail "GET /api/does-not-exist answered $code"
header "$WORK/h" content-type | grep -q 'application/json' || fail "GET /api/does-not-exist is not JSON: $(head -c 200 "$WORK/404.json")"
pass "GET /api/does-not-exist 404 JSON (not the SPA)"

asset=$(grep -o '/assets/[^"]*\.js' "$WORK/index.html" | head -1)
[ -n "$asset" ] || fail "index.html names no /assets/*.js"
code=$(curl -sS -o /dev/null -D "$WORK/h" -w '%{http_code}' "$WEB$asset")
[ "$code" = 200 ] || fail "GET $asset answered $code"
header "$WORK/h" cache-control | grep -q 'immutable' || fail "GET $asset cache-control '$(header "$WORK/h" cache-control)'"
pass "GET $asset 200, cache-control immutable"

# ---- 4b. indexing on one origin (M19-a, D-177) ----
# Caddy's real behaviour for the rule apps/web/src/seo/site.ts models: every response is noindex except the
# indexable pages, and every host but raseedstock.com is noindex whole. curl plays the edge with a Host header.
step "indexing: X-Robots-Tag, robots.txt, sitemap.xml, favicon, www redirect"
APEX_HOST='Host: raseedstock.com'
for p in /items /settings/billing /platform/login /forgot-password /api/health /assets/x.js /icons/icon-192.png /favicon.ico /terms/x/y /ar/; do
  curl -sS -o /dev/null -D "$WORK/h" -H "$APEX_HOST" "$WEB$p"
  [ "$(header "$WORK/h" x-robots-tag)" = "noindex" ] || fail "GET $p on raseedstock.com has x-robots-tag '$(header "$WORK/h" x-robots-tag)'"
done
pass "noindex on /items, /settings/billing, /platform/login, /forgot-password, /api/health, static files and /terms/x/y"
for p in / /ar /terms /terms/2026-12-15 /login /signup /robots.txt /sitemap.xml; do
  curl -sS -o /dev/null -D "$WORK/h" -H "$APEX_HOST" "$WEB$p"
  [ -z "$(header "$WORK/h" x-robots-tag)" ] || fail "GET $p on raseedstock.com has x-robots-tag '$(header "$WORK/h" x-robots-tag)'"
done
pass "no x-robots-tag on /, /ar, /terms, /terms/<date>, /login, /signup, /robots.txt, /sitemap.xml"
curl -sS -o "$WORK/robots.txt" -D "$WORK/h" -H "$APEX_HOST" "$WEB/robots.txt"
header "$WORK/h" content-type | grep -qi 'text/plain' || fail "GET /robots.txt content-type '$(header "$WORK/h" content-type)'"
grep -q '^Sitemap: https://raseedstock.com/sitemap.xml' "$WORK/robots.txt" || fail "GET /robots.txt is not robots.txt"
! grep -qi 'disallow' "$WORK/robots.txt" || fail "robots.txt disallows a path"
curl -sS -o "$WORK/sitemap.xml" -D "$WORK/h" -H "$APEX_HOST" "$WEB/sitemap.xml"
header "$WORK/h" content-type | grep -qi 'xml' || fail "GET /sitemap.xml content-type '$(header "$WORK/h" content-type)'"
grep -q '<urlset' "$WORK/sitemap.xml" || fail "GET /sitemap.xml is not a sitemap"
pass "GET /robots.txt text/plain, /sitemap.xml xml"
code=$(curl -sS -o "$WORK/fav" -D "$WORK/h" -w '%{http_code}' -H "$APEX_HOST" "$WEB/favicon.ico")
[ "$code" = 404 ] || fail "GET /favicon.ico answered $code"
! grep -qi '<!doctype html' "$WORK/fav" || fail "GET /favicon.ico answered the app shell"
pass "GET /favicon.ico 404, not the app shell"
code=$(curl -sS -o /dev/null -D "$WORK/h" -w '%{http_code}' -H 'Host: www.raseedstock.com' "$WEB/x?y=1")
[ "$code" = 301 ] || fail "GET www.raseedstock.com/x?y=1 answered $code"
[ "$(header "$WORK/h" location)" = "https://raseedstock.com/x?y=1" ] || fail "www redirect location is '$(header "$WORK/h" location)'"
pass "www.raseedstock.com/x?y=1 301 to https://raseedstock.com/x?y=1"
curl -sS -o /dev/null -D "$WORK/h" "$WEB/"
[ "$(header "$WORK/h" x-robots-tag)" = "noindex" ] || fail "GET / on localhost has x-robots-tag '$(header "$WORK/h" x-robots-tag)'"
pass "GET / on a non-apex host (localhost) is noindex"

# ---- 5. tools in the image, then the pilot ----
step "compiled scripts in the API image"
"${COMPOSE[@]}" run --rm --no-deps -T api node dist/scripts/load-pilot.js --help >"$WORK/help.txt"
grep -q '^Usage:' "$WORK/help.txt" || fail "node dist/scripts/load-pilot.js --help printed no usage"
pass "node dist/scripts/load-pilot.js --help"
"${COMPOSE[@]}" run --rm --no-deps -T -e PLATFORM_ADMIN_PASSWORD="$PILOT_PLATFORM_PASSWORD" api \
  node dist/scripts/create-platform-admin.js --email "$PILOT_PLATFORM_EMAIL" --name "Staging ops"
pass "platform admin created with node dist/scripts/create-platform-admin.js"

step "pilot:migrate on the host (reads out/pilot-original, the git-ignored originals, D-163; writes out/pilot)"
pnpm --filter @raseed/api pilot:migrate

step "pilot:load through the web origin ($WEB/api)"
# The smoke's admin is a throwaway created above: the loader may enrol it (final review I1).
PILOT_PLATFORM_ENROL=1 pnpm --filter @raseed/api pilot:load --url "$WEB/api" --company "$PILOT_COMPANY"
pass "pilot loaded through $WEB/api"

# ---- 6. client IP through Caddy (TRUST_PROXY=2; curl plays Railway's edge) ----
step "the audit row records the edge's client address"
device="staging-smoke-$(secret 4 hex)"
code=$(curl -sS -o "$WORK/login.json" -w '%{http_code}' -X POST "$WEB/api/auth/login" \
  -H 'content-type: application/json' -H "X-Forwarded-For: $EDGE_IP" \
  --data "{\"identifier\":\"$PILOT_OWNER_EMAIL\",\"password\":\"$PILOT_OWNER_PASSWORD\",\"deviceId\":\"$device\"}")
[ "$code" = 200 ] || fail "login answered $code"
token=$(json "$WORK/login.json" 'j.accessToken')
auth=(-H "authorization: Bearer $token")
# The audited change: the owner's own locale, to Arabic (USER_LOCALE_CHANGED). It also makes the PDF below Arabic.
code=$(curl -sS -o /dev/null -w '%{http_code}' -X PATCH "$WEB/api/me/locale" "${auth[@]}" \
  -H 'content-type: application/json' -H "X-Forwarded-For: $EDGE_IP" --data '{"locale":"ar"}')
[ "$code" = 200 ] || fail "PATCH /api/me/locale answered $code"
curl -sS -f -o "$WORK/audit.json" "${auth[@]}" "$WEB/api/audit-logs?entity=User&limit=20"
ip=$(json "$WORK/audit.json" '(j.rows.find(r => r.action === "USER_LOCALE_CHANGED") ?? {}).ip ?? "missing"')
[ "$ip" = "$EDGE_IP" ] || fail "USER_LOCALE_CHANGED audit row ip is '$ip', expected $EDGE_IP"
pass "USER_LOCALE_CHANGED audit row ip = $EDGE_IP (audit log API)"
db_ip=$("${COMPOSE[@]}" exec -T postgres psql -U postgres -d raseed -tAc \
  "SELECT ip FROM audit_logs WHERE action = 'USER_LOCALE_CHANGED' ORDER BY at DESC LIMIT 1")
[ "$db_ip" = "$EDGE_IP" ] || fail "audit_logs.ip is '$db_ip' in the database"
pass "audit_logs.ip = $EDGE_IP (psql)"

# ---- 7. an Arabic PDF (Chromium in the API image) ----
step "an Arabic item-card PDF"
curl -sS -f -o "$WORK/items.json" "${auth[@]}" "$WEB/api/catalog/items?limit=1"
item=$(json "$WORK/items.json" 'j.items[0]?.id ?? ""')
[ -n "$item" ] || fail "the pilot tenant has no items"
code=$(curl -sS -o "$WORK/card.pdf" -D "$WORK/h" -w '%{http_code}' "${auth[@]}" "$WEB/api/items/$item/card.pdf")
[ "$code" = 200 ] || fail "card.pdf answered $code: $(head -c 300 "$WORK/card.pdf")"
header "$WORK/h" content-type | grep -q 'application/pdf' || fail "card.pdf content-type '$(header "$WORK/h" content-type)'"
size=$(wc -c <"$WORK/card.pdf" | tr -d ' ')
[ "$size" -gt 10240 ] || fail "card.pdf is only $size bytes"
pass "GET /api/items/<id>/card.pdf application/pdf, $size bytes"
# One line on purpose: Windows' .cmd shims (pnpm, tsx) cut a multi-line argument at the first newline.
pdf_path="$(cd "$WORK" && (pwd -W 2>/dev/null || pwd))/card.pdf"
arabic=$(pnpm --silent --filter @raseed/api exec tsx -e "import { readFileSync } from 'node:fs'; import { pdfText } from './test/helpers/pdf-text'; pdfText(readFileSync(process.argv[1] as string)).then((t) => process.stdout.write(String((t.match(/[\u0600-\u06FF]/g) ?? []).length)));" "$pdf_path")
[ "${arabic:-0}" -gt 20 ] || fail "card.pdf carries $arabic Arabic letters"
pass "card.pdf text has $arabic Arabic letters"

# ---- 8. a client-forged X-Forwarded-For entry is ignored ----
step "a forged X-Forwarded-For prefix does not reach the audit row"
# What the edge forwards when a client sends its own header: the forged value, then the real address.
code=$(curl -sS -o /dev/null -w '%{http_code}' -X PATCH "$WEB/api/me/locale" "${auth[@]}" \
  -H 'content-type: application/json' -H "X-Forwarded-For: 198.51.100.9, $EDGE_IP" --data '{"locale":"en"}')
[ "$code" = 200 ] || fail "PATCH /api/me/locale answered $code"
# The row this request wrote (locale back to en), not the earlier one.
db_ip=$("${COMPOSE[@]}" exec -T postgres psql -U postgres -d raseed -tAc \
  "SELECT string_agg(coalesce(ip, 'null'), ',') FROM audit_logs WHERE action = 'USER_LOCALE_CHANGED' AND after->>'locale' = 'en'")
[ "$db_ip" = "$EDGE_IP" ] || fail "with a forged prefix the audit row ip is '$db_ip'"
pass "forged prefix ignored: audit_logs.ip = $EDGE_IP"

step "PASS: staging smoke test"
