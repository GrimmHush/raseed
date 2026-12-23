#!/usr/bin/env bash
# M19 (amendment A2, D-177, D-185): Caddy's real indexing behaviour in the production web image, in one place.
#
#   bash scripts/ci/web-image-smoke.sh --image raseed-web:ci     # CI's `images` job: runs the image, checks, removes it
#   bash scripts/ci/web-image-smoke.sh --url http://localhost:8080   # scripts/staging-smoke.sh section 5: checks only
#
# The rule it checks is the one apps/web/src/seo/site.ts models (INDEXABLE_PATHS, CRAWLER_FILES, robotsTag, where a
# trailing /* is a prefix) and apps/web/Caddyfile implements: on Host raseedstock.com every response carries
# `X-Robots-Tag: noindex` except the indexable pages and the crawler files; every other host is noindex whole; www
# redirects to the apex with its path and query. The path lists below are written out (this job has no Node step):
# keep them in step with site.ts. /api/* is not checked here, because --image runs no API; staging-smoke.sh checks
# /api/health itself.
#
# --image runs the web image alone, with a dummy API_UPSTREAM (Caddy needs one; nothing here reaches /api), on a
# loopback port, and removes the container on exit. Needs docker and curl. Exits non-zero on the first failure.
set -euo pipefail

usage() { echo "usage: $0 --image <tag> | --url <base url>" >&2; exit 2; }
fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "  ok  $*"; }
# header <file> <lowercase name>: one response header's value from a `curl -D` dump (the last one wins).
header() { tr -d '\r' <"$1" | awk -v n="$2" 'tolower($0) ~ "^"n":" {sub(/^[^:]*:[ ]*/,""); v=$0} END{print v}'; }

[ $# -eq 2 ] || usage
MODE=$1
ARG=$2
WORK=$(mktemp -d)
CONTAINER=""

cleanup() {
  local status=$?
  if [ -n "$CONTAINER" ]; then
    if [ "$status" -ne 0 ]; then
      echo "---- web container logs ----" >&2
      docker logs "$CONTAINER" >&2 2>&1 || true
    fi
    docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  fi
  rm -rf "$WORK"
  exit "$status"
}
trap cleanup EXIT

case "$MODE" in
  --image)
    PORT=${WEB_SMOKE_PORT:-18080}
    CONTAINER="raseed-web-smoke-$$"
    docker run -d --name "$CONTAINER" -p "127.0.0.1:$PORT:8080" -e API_UPSTREAM=127.0.0.1:9 -e PAY_HOST=pay.example.test "$ARG" >/dev/null
    WEB="http://127.0.0.1:$PORT"
    ready=""
    for _ in $(seq 1 30); do
      if [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "$WEB/" || true)" = 200 ]; then ready=1; break; fi
      sleep 1
    done
    [ -n "$ready" ] || fail "the web image did not answer GET / with 200 within 30 s"
    ;;
  --url)
    WEB=${ARG%/}
    ;;
  *)
    usage
    ;;
esac

echo "==> indexing on one origin at $WEB: X-Robots-Tag, robots.txt, sitemap.xml, favicon, www redirect"
APEX_HOST='Host: raseedstock.com'
get() { curl -sS --max-time 10 -o "$WORK/body" -D "$WORK/h" -w '%{http_code}' "$@"; }

# noindex on Host raseedstock.com: the signed-in app, static files, and paths that only look indexable
for p in /items /settings/billing /platform/login /forgot-password /assets/x.js /icons/icon-192.png /favicon.ico /termsx /ar/ /help /help/faq; do
  get -H "$APEX_HOST" "$WEB$p" >/dev/null
  [ "$(header "$WORK/h" x-robots-tag)" = "noindex" ] || fail "GET $p on raseedstock.com has x-robots-tag '$(header "$WORK/h" x-robots-tag)'"
done
pass "noindex on /items, /settings/billing, /platform/login, /forgot-password, static files, /termsx, /ar/, /help and /help/faq"

# indexable: INDEXABLE_PATHS (one /terms/* example) and CRAWLER_FILES
for p in / /ar /terms /terms/2026-12-15 /privacy /refunds /login /signup /robots.txt /sitemap.xml; do
  code=$(get -H "$APEX_HOST" "$WEB$p")
  [ "$code" = 200 ] || fail "GET $p on raseedstock.com answered $code"
  [ -z "$(header "$WORK/h" x-robots-tag)" ] || fail "GET $p on raseedstock.com has x-robots-tag '$(header "$WORK/h" x-robots-tag)'"
done
pass "200 and no x-robots-tag on /, /ar, /terms, /terms/<date>, /privacy, /refunds, /login, /signup, /robots.txt, /sitemap.xml"

get -H "$APEX_HOST" "$WEB/robots.txt" >/dev/null
header "$WORK/h" content-type | grep -qi 'text/plain' || fail "GET /robots.txt content-type '$(header "$WORK/h" content-type)'"
grep -q '^Sitemap: https://raseedstock.com/sitemap.xml' "$WORK/body" || fail "GET /robots.txt is not robots.txt"
! grep -qi 'disallow' "$WORK/body" || fail "robots.txt disallows a path"
get -H "$APEX_HOST" "$WEB/sitemap.xml" >/dev/null
header "$WORK/h" content-type | grep -qi 'xml' || fail "GET /sitemap.xml content-type '$(header "$WORK/h" content-type)'"
grep -q '<urlset' "$WORK/body" || fail "GET /sitemap.xml is not a sitemap"
pass "GET /robots.txt text/plain with the Sitemap line, /sitemap.xml xml"

code=$(get -H "$APEX_HOST" "$WEB/favicon.ico")
[ "$code" = 200 ] || fail "GET /favicon.ico answered $code"
header "$WORK/h" content-type | grep -Eqi 'image/(x-icon|vnd\.microsoft\.icon)' || fail "GET /favicon.ico content-type '$(header "$WORK/h" content-type)'"
! grep -qi '<!doctype html' "$WORK/body" || fail "GET /favicon.ico answered the app shell"
pass "GET /favicon.ico 200 with an icon content type, not the app shell"

code=$(get -H 'Host: www.raseedstock.com' "$WEB/x?y=1")
[ "$code" = 301 ] || fail "GET www.raseedstock.com/x?y=1 answered $code"
[ "$(header "$WORK/h" location)" = "https://raseedstock.com/x?y=1" ] || fail "www redirect location is '$(header "$WORK/h" location)'"
pass "www.raseedstock.com/x?y=1 301 to https://raseedstock.com/x?y=1"

# M31 (D-201): only /pay may load Paddle, and it is its own document.
CHECKOUT_HOST=$APEX_HOST
if [ "$MODE" = --image ]; then
  code=$(get -H "$APEX_HOST" "$WEB/pay?_ptxn=txn_1")
  [ "$code" = 302 ] || fail "GET /pay on the apex answered $code with a payment host set"
  [ "$(header "$WORK/h" location)" = "https://pay.example.test/pay?_ptxn=txn_1" ] || fail "/pay moved to '$(header "$WORK/h" location)'"
  CHECKOUT_HOST='Host: pay.example.test'
fi
for p in /pay '/pay?_ptxn=txn_1'; do
  code=$(get -H "$CHECKOUT_HOST" "$WEB$p")
  [ "$code" = 200 ] || fail "GET $p answered $code"
  header "$WORK/h" content-security-policy | grep -q "script-src 'self' https://cdn.paddle.com;" || fail "GET $p does not carry the checkout policy"
  header "$WORK/h" permissions-policy | grep -q 'payment=(self "https://buy.paddle.com"' || fail "GET $p does not let Paddle take a wallet payment"
  grep -q 'id="retry"' "$WORK/body" || fail "GET $p is not the checkout page"
done
get -H "$APEX_HOST" "$WEB/settings/billing" >/dev/null
! header "$WORK/h" content-security-policy | grep -q paddle || fail "the app's policy allows Paddle"
pass "/pay is its own page with its own policy, and the app's policy does not allow Paddle"

# M31 (D-203): with PAY_HOST set, the checkout page is alone on its own host.
if [ "$MODE" = --image ]; then
  PAY='Host: pay.example.test'
  code=$(get -H "$PAY" "$WEB/pay?_ptxn=txn_1")
  [ "$code" = 200 ] || fail "GET /pay on the payment host answered $code"
  header "$WORK/h" content-security-policy | grep -q "script-src 'self' https://cdn.paddle.com;" || fail "the payment host's /pay does not carry the checkout policy"
  code=$(get -H "$PAY" "$WEB/")
  [ "$code" = 200 ] || fail "GET / on the payment host answered $code"
  grep -q 'https://raseedstock.com/terms' "$WORK/body" || fail "GET / on the payment host is not its front page"
  header "$WORK/h" content-security-policy | grep -q "^default-src 'none'; style-src 'self';" || fail "the payment host's front page has the policy '$(header "$WORK/h" content-security-policy)'"
  code=$(get -H "$APEX_HOST" "$WEB/pay-home.html")
  [ "$code" = 404 ] || fail "GET /pay-home.html on raseedstock.com answered $code"
  for p in /items /sw.js /api/me /api/jobs /api/auth/login; do
    code=$(get -H "$PAY" "$WEB$p")
    [ "$code" = 404 ] || fail "GET $p on the payment host answered $code"
  done
  code=$(get -H "$PAY" "$WEB/locale-boot.js")
  [ "$code" = 200 ] || fail "GET /locale-boot.js on the payment host answered $code"
  pass "the payment host serves its front page and the checkout page, and neither the app nor the API"
fi

get -H 'Host: localhost' "$WEB/" >/dev/null
[ "$(header "$WORK/h" x-robots-tag)" = "noindex" ] || fail "GET / on localhost has x-robots-tag '$(header "$WORK/h" x-robots-tag)'"
pass "GET / on a non-apex host (localhost) is noindex"
