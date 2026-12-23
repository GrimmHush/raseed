#!/usr/bin/env bash
# Local test of the ops image (docker/ops): the encrypted offsite backup job, the synthetic login check,
# and scripts/extract-tenant.sh. Docker-based and not in CI.
#
#   bash scripts/ops-job-test.sh
#
# Needs Docker, Node and the local Postgres (pnpm db:up) with the migrated raseed_test. It does not depend on what an
# earlier API e2e run left there (M17, T14d): when the restored copy of the source holds fewer than 2 companies, the
# script seeds the minimal rows into that throwaway copy (never into the source, which is only READ) so the drill and
# the extract isolation checks always have 2 companies to tell apart.
# The superuser URL comes from ADMIN_DATABASE_URL (environment, else .env); the source database is raseed_test (OPS_SOURCE_DB to change it), which it
# only READS, apart from creating the raseed_backup role on it for the duration of the run (the role must
# not exist beforehand). On exit, also on failure, it drops that role (DROP OWNED BY, then DROP ROLE),
# stops its stub server, removes its throwaway Postgres container and deletes its temp directory.
#
#   1. builds the image; it runs as a non-root user;
#   2. provisions raseed_backup on the source with docker/provision-backup-role.sql;
#   3. backup.sh into a local rclone "offsite" remote, with a fresh age identity, on the 1st of a month
#      (daily + monthly) and on another day (daily only); no .incoming leftovers; the heartbeat pinged; daily
#      objects are hour-stamped (daily/YYYY-MM-DDTHH.dump.age, M16-l): two runs on one day keep two objects, a
#      re-run in the same hour replaces its object, and the monthly copy stays one object a month;
#   4. decrypts the daily object and restores it with the real scripts/restore.sh into a throwaway
#      postgres:16 container with no roles; per-table row counts, RLS flags, policies and grants equal
#      the source, and raseed_backup is restored with only SELECT;
#   4b. scripts/offsite-drill.sh (audit-17 B1, M16 Task 14) on that decrypted object: restored into its own
#      throwaway server, its schema equals a `prisma migrate deploy` reference (policy bodies, column grants,
#      triggers, functions; none of those sections empty), and --keep leaves a copy raseed_app logs in to. Then on
#      three copies of the restored database, each with one planted change and dumped with scripts/backup.sh: a
#      policy's USING body and a revoked column grant (both invisible to rls(): same policy count, same relacl) are
#      reported as those exact lines, and a missing migration row is refused as a migration mismatch. Fix round 1:
#      a --schema-only dump, a dump with companies truncated, a dump with every companyId table empty, and
#      --min-companies above the real count are each refused on the counts; an extra schema is refused by name; a dump
#      with an empty _prisma_migrations is refused on that (M17, T14b);
#   5. failures: a bad BACKUP_DATABASE_URL and a missing BACKUP_AGE_RECIPIENT exit non-zero, write no
#      object and ping <heartbeat>/fail; the missing recipient is refused before any dump starts;
#   6. extract-tenant.sh: one company's CSVs, nobody else's id in them, the table set equals
#      TENANT_MODELS; PROTECTED_DB_HOST and a non-UUID company id are refused;
#   7. synthetic.sh against a stub API that validates the login body like loginSchema (a missing deviceId
#      is a 422): 200s exit 0, a 500 or a bad login exits 1 and pings /fail, and the password and token
#      never appear in its output;
#   8. backup.sh's scheduled jobs (M15 Task 6, D-122) against a stub job route: a good run calls every page of each
#      job, billing-sweep first, then terms-notice (M17, O2), then paystack-reconcile (only at 00 UTC), then
#      ledger-reconcile (FR-M6), then metrics-rollup (only at 00 UTC; M18, D-170), with the hour
#      read before the dump, and pings the reconcile heartbeat; findings, an API that is down or
#      answers non-JSON, a Paystack outage (paystack-reconcile alone answers 503; the jobs after it still run, M15
#      Task 8), a failed company in billing-sweep or terms-notice (M19, D-181; a metrics-rollup finding still pings
#      success, D-170), a wrong token, and an unset JOBS_TOKEN (Review Focus 2) each ping <reconcile>/fail while the
#      backup object is written, its heartbeat is OK and the script exits 0; a repeated cursor and the step's
#      deadline stop the jobs with /fail; a failed backup runs no job; the jobs token never appears in the output.
#   9. the database-size alert (audit-16 L20, M16-l): with DB_SIZE_ALERT_MB and DB_SIZE_HEARTBEAT_URL both set, a size
#      over the limit pings the SIZE heartbeat's /fail after the upload and the backup's success ping, with the size
#      and limit in the log; under it, a success ping; a malformed limit is a /fail; either variable unset means no
#      check; the backup heartbeat and the exit status never depend on it.
set -euo pipefail

cd "$(dirname "$0")/.."
here=$PWD
# shellcheck source=lib/pg-docker.sh
. "$here/scripts/lib/pg-docker.sh"
# shellcheck source=lib/pg-compare.sh
. "$here/scripts/lib/pg-compare.sh"

step() { printf '\n==> %s\n' "$*"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "  ok  $*"; }

for f in docker/ops/Dockerfile docker/ops/backup.sh docker/ops/synthetic.sh docker/provision-backup-role.sql \
  docker/ops/railway.backup.json docker/ops/railway.synthetic.json scripts/extract-tenant.sh scripts/restore.sh \
  scripts/backup.sh scripts/offsite-drill.sh; do
  [ -f "$f" ] || fail "$f is missing"
done

admin=${ADMIN_DATABASE_URL:-}
if [ -z "$admin" ] && [ -f .env ]; then
  admin=$(grep -E '^ADMIN_DATABASE_URL=' .env | head -1 | sed -E 's/^ADMIN_DATABASE_URL=//; s/^"//; s/"$//')
fi
[ -n "$admin" ] || fail "ADMIN_DATABASE_URL is not set (environment or .env)"
src_db=${OPS_SOURCE_DB:-raseed_test}
src_url=$(pg_with_db "$admin" "$src_db")
IMAGE=raseed-ops:test

rand() { node -e "process.stdout.write(require('node:crypto').randomBytes(+process.argv[1]).toString('hex'))" "$1"; }
# winpath <path>: a host path docker accepts in -v (Git Bash paths are not converted: MSYS_NO_PATHCONV=1).
winpath() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

WORK=$(mktemp -d)
container="raseed-ops-pg-$(rand 4)"
stub_pid=
role_created=0
drill_container= # a container offsite-drill.sh --keep left running; removed below and by cleanup

drop_backup_role() {
  [ "$role_created" = 1 ] || return 0
  pgrun "$src_url" "psql \"\$DATABASE_URL\" -v ON_ERROR_STOP=1 -qc 'DROP OWNED BY raseed_backup' -c 'DROP ROLE raseed_backup'" </dev/null >/dev/null
  role_created=0
}
cleanup() {
  local status=$?
  [ -z "$stub_pid" ] || kill "$stub_pid" >/dev/null 2>&1 || true
  ! declare -F stop_sleeper >/dev/null || stop_sleeper 2>/dev/null || true
  docker rm -f "$container" >/dev/null 2>&1 || true
  [ -z "$drill_container" ] || docker rm -f "$drill_container" >/dev/null 2>&1 || true
  drop_backup_role 2>/dev/null || echo "WARNING: could not drop raseed_backup on $src_db; drop it by hand" >&2
  rm -rf "$WORK"
  [ "$status" -eq 0 ] || echo "---- ops-job-test FAILED (exit $status) ----" >&2
  exit "$status"
}
trap cleanup EXIT

# The request log of the stub, and helpers over it.
REQLOG="$WORK/requests.log"
: >"$REQLOG"
hit() { grep -qxF "$1" "$REQLOG"; }

# ---- 1. image ----
step "build the ops image ($IMAGE)"
docker build -q -f docker/ops/Dockerfile -t "$IMAGE" . >"$WORK/build.log" 2>&1 || { cat "$WORK/build.log" >&2; fail "docker build failed"; }
uid=$(docker run --rm "$IMAGE" id -u)
[ "$uid" != 0 ] || fail "the image runs as root"
pass "built; runs as uid $uid; $(docker image ls "$IMAGE" --format '{{.Size}}')"
docker run --rm "$IMAGE" sh -c 'pg_dump --version; age --version; rclone version | head -1; curl --version | head -1; jq --version' | sed 's/^/      /'

# ---- stub server: heartbeat + fake API ----
STUB_IDENTIFIER="synthetic-$(rand 3)@example.test"
STUB_PASSWORD="pw-$(rand 12)"
STUB_TOKEN="tok-$(rand 16)"
STUB_JOBS_TOKEN="jobs-$(rand 20)"
export STUB_IDENTIFIER STUB_PASSWORD STUB_TOKEN STUB_JOBS_TOKEN
case "${OSTYPE:-}" in msys* | cygwin*) bind=127.0.0.1 ;; *) bind=0.0.0.0 ;; esac
node scripts/lib/ops-stub.mjs "$(winpath "$REQLOG")" "$(winpath "$WORK/stub.port")" "$bind" &
stub_pid=$!
for _ in $(seq 1 50); do [ -s "$WORK/stub.port" ] && break; sleep 0.1; done
[ -s "$WORK/stub.port" ] || fail "the stub server did not start"
stub="http://host.docker.internal:$(cat "$WORK/stub.port")"

# ops <docker run args...>: the image, able to reach the host as host.docker.internal.
ops() { docker run --rm --add-host=host.docker.internal:host-gateway "$@"; }

# ---- 2. raseed_backup on the source ----
step "source: $src_db; provision raseed_backup (docker/provision-backup-role.sql)"
q "$src_url" "SELECT 1" >/dev/null || fail "cannot connect to $src_db"
[ "$(q "$src_url" "SELECT count(*) FROM pg_roles WHERE rolname = 'raseed_backup'")" = 0 ] \
  || fail "raseed_backup already exists on the local cluster; this test creates and drops its own (drop it first: DROP OWNED BY raseed_backup in each database, then DROP ROLE)"
rls "$src_url" >"$WORK/rls.before"

if pgrun "$src_url" 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f -' <docker/provision-backup-role.sql >/dev/null 2>&1; then
  fail "provision-backup-role.sql succeeded without -v backup_password"
fi
[ "$(q "$src_url" "SELECT count(*) FROM pg_roles WHERE rolname = 'raseed_backup'")" = 0 ] || { role_created=1; fail "provision-backup-role.sql created the role before refusing"; }
pass "provision-backup-role.sql refuses a missing -v backup_password and creates nothing"

backup_pw=$(rand 24)
BACKUP_PASSWORD=$backup_pw
export BACKUP_PASSWORD
role_created=1
for _ in 1 2; do # idempotent: the second run must succeed and change nothing
  pgrun "$src_url" 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -v backup_password="$BACKUP_PASSWORD" -f -' <docker/provision-backup-role.sql >/dev/null
done
check=$(backup_role_check "$src_url")
[ "$check" = ok ] || fail "on $src_db: $check"
pass "raseed_backup: LOGIN BYPASSRLS NOSUPERUSER, SELECT on every public table and nothing else (ran twice)"
unset BACKUP_PASSWORD

# Source snapshot, as the superuser, now that the grants to raseed_backup are part of it.
counts "$src_url" >"$WORK/counts.source"
rls "$src_url" >"$WORK/rls.source"
[ -s "$WORK/counts.source" ] || fail "the source has no tables in public"

# The URL the job uses: raseed_backup over the host's published port.
backup_url() { pg_with_db "$(pg_url "$admin" | sed -E "s#^(postgres(ql)?://)[^@]*@#\1raseed_backup:$1@#")" "$src_db"; }

# ---- 3. backup.sh ----
step "backup.sh into a local rclone remote (age-encrypted)"
docker run --rm "$IMAGE" age-keygen >"$WORK/identity.txt" 2>/dev/null
recipient=$(sed -n 's/^# public key: //p' "$WORK/identity.txt")
case "$recipient" in age1*) ;; *) fail "age-keygen gave no public key" ;; esac
mkdir -p "$WORK/bucket" "$WORK/bucket-bad" "$WORK/bucket-norecip"
chmod 0777 "$WORK" "$WORK/bucket" "$WORK/bucket-bad" "$WORK/bucket-norecip"
chmod 0644 "$WORK/identity.txt"

# run_backup <bucket dir> <heartbeat name> <YYYY-MM-DDTHH> [extra docker args...]: BACKUP_DATE and BACKUP_HOUR from
# the instant, so an object's name never depends on the wall clock.
run_backup() {
  local bucket=$1 hb=$2 at=$3
  shift 3
  ops -v "$(winpath "$bucket"):/bucket" \
    -e RCLONE_CONFIG_OFFSITE_TYPE=local -e BACKUP_BUCKET_PATH=offsite:/bucket/prod \
    -e BACKUP_HEARTBEAT_URL="$stub/hb/$hb" -e BACKUP_DATE="${at%T*}" -e BACKUP_HOUR="${at#*T}" "$@" "$IMAGE" /ops/backup.sh
}
# objects <bucket dir> <prefix>: the object names under <bucket>/prod/<prefix>/, sorted, space-separated.
objects() { (cd "$1/prod/$2" 2>/dev/null && find . -type f | sed 's#^\./##' | sort | tr '\n' ' ' | sed 's/ $//'); }
# good_backup <heartbeat name> <YYYY-MM-DDTHH>: a successful run into $WORK/bucket, or the test stops.
good_backup() {
  BACKUP_DATABASE_URL=$(backup_url "$backup_pw") BACKUP_AGE_RECIPIENT=$recipient \
    run_backup "$WORK/bucket" "$1" "$2" -e BACKUP_DATABASE_URL -e BACKUP_AGE_RECIPIENT >"$WORK/$1.out" 2>&1 \
    || { cat "$WORK/$1.out" >&2; fail "backup.sh failed at $2"; }
  hit "GET /hb/$1" || fail "$1: backup.sh did not ping the heartbeat on success"
  ! hit "GET /hb/$1/fail" || fail "$1: backup.sh pinged /fail on success"
}

good_backup first 2026-12-01T00
sed 's/^/      /' "$WORK/first.out"
[ "$(objects "$WORK/bucket" daily)" = "2026-12-01T00.dump.age" ] || fail "daily/ holds '$(objects "$WORK/bucket" daily)', not 2026-12-01T00.dump.age"
[ "$(objects "$WORK/bucket" monthly)" = "2026-12.dump.age" ] || fail "monthly/ holds '$(objects "$WORK/bucket" monthly)', not 2026-12.dump.age on the 1st"
pass "daily/2026-12-01T00.dump.age and monthly/2026-12.dump.age written; heartbeat pinged"

good_backup second 2026-12-02T06
[ "$(objects "$WORK/bucket" daily)" = "2026-12-01T00.dump.age 2026-12-02T06.dump.age" ] || fail "daily/ after the 2nd: $(objects "$WORK/bucket" daily)"
[ "$(objects "$WORK/bucket" monthly)" = "2026-12.dump.age" ] || fail "a monthly object was written on the 2nd: $(objects "$WORK/bucket" monthly)"
leftovers=$(find "$WORK/bucket" -path '*/.incoming/*' -type f | wc -l | tr -d ' ')
[ "$leftovers" = 0 ] || fail "$leftovers objects left under .incoming"
head -c 21 "$WORK/bucket/prod/daily/2026-12-01T00.dump.age" | grep -q 'age-encryption.org/v1' || fail "the object is not an age file"
if grep -qa 'PGDMP' "$WORK/bucket/prod/daily/2026-12-01T00.dump.age"; then fail "the object contains a plaintext pg_dump header"; fi
pass "the 2nd writes only a daily object; nothing left under .incoming; objects are age-encrypted"

# M16-l (audit-17 B6): every 6-hourly run keeps its own object; a re-run in the same hour replaces it.
good_backup third 2026-12-02T12
[ "$(objects "$WORK/bucket" daily)" = "2026-12-01T00.dump.age 2026-12-02T06.dump.age 2026-12-02T12.dump.age" ] \
  || fail "a second run on the 2nd did not keep both objects: $(objects "$WORK/bucket" daily)"
before=$(cksum <"$WORK/bucket/prod/daily/2026-12-02T12.dump.age")
good_backup third-again 2026-12-02T12
[ "$(objects "$WORK/bucket" daily)" = "2026-12-01T00.dump.age 2026-12-02T06.dump.age 2026-12-02T12.dump.age" ] \
  || fail "a re-run in the same hour added an object: $(objects "$WORK/bucket" daily)"
[ "$(cksum <"$WORK/bucket/prod/daily/2026-12-02T12.dump.age")" != "$before" ] || fail "a re-run in the same hour did not replace the object"
pass "runs at 06 and 12 UTC keep two objects (daily/2026-12-02T06, T12); a re-run at 12 replaces T12"

# The monthly copy is unchanged: one object per month, written by every run on the 1st (the last one wins).
before=$(cksum <"$WORK/bucket/prod/monthly/2026-12.dump.age")
good_backup first-late 2026-12-01T18
[ "$(objects "$WORK/bucket" monthly)" = "2026-12.dump.age" ] || fail "monthly/ after a later run on the 1st: $(objects "$WORK/bucket" monthly)"
[ "$(cksum <"$WORK/bucket/prod/monthly/2026-12.dump.age")" != "$before" ] || fail "a later run on the 1st did not replace monthly/2026-12.dump.age"
[ -s "$WORK/bucket/prod/daily/2026-12-01T18.dump.age" ] || fail "no daily/2026-12-01T18.dump.age"
pass "monthly/2026-12.dump.age stays one object, replaced by the 18 UTC run on the 1st (as before)"

# The hour override is checked like BACKUP_DATE.
if BACKUP_DATABASE_URL=$(backup_url "$backup_pw") BACKUP_AGE_RECIPIENT=$recipient \
  run_backup "$WORK/bucket-norecip" badhour 2026-12-01T7 -e BACKUP_DATABASE_URL -e BACKUP_AGE_RECIPIENT >"$WORK/badhour.out" 2>&1; then
  fail "backup.sh accepted BACKUP_HOUR=7"
fi
grep -q 'BACKUP_HOUR must be' "$WORK/badhour.out" || fail "the refusal does not name BACKUP_HOUR: $(cat "$WORK/badhour.out")"
hit "GET /hb/badhour/fail" || fail "a malformed BACKUP_HOUR did not ping /fail"
pass "a BACKUP_HOUR that is not 00-23 is refused"

# ---- 4. decrypt and restore with the real restore.sh into a server with no roles ----
step "decrypt, then restore.sh into a fresh postgres:16 container (no raseed_* roles)"
docker run --rm -v "$(winpath "$WORK"):/work" "$IMAGE" age -d -i /work/identity.txt /work/bucket/prod/daily/2026-12-01T00.dump.age >"$WORK/restored.dump"
head -c 5 "$WORK/restored.dump" | grep -q PGDMP || fail "the decrypted object is not a pg_dump custom-format file"
pass "decrypted ($(wc -c <"$WORK/restored.dump" | tr -d ' ') bytes)"

pgpw=$(rand 24)
port=$(node -e "const s=require('node:net').createServer().listen(0,()=>{process.stdout.write(String(s.address().port));s.close()})")
docker run -d --name "$container" -e POSTGRES_PASSWORD="$pgpw" -e POSTGRES_DB=raseed -p "127.0.0.1:$port:5432" "$PG_IMAGE" >/dev/null
fresh="postgresql://postgres:$pgpw@localhost:$port/raseed"
for _ in $(seq 1 60); do
  if docker exec "$container" pg_isready -U postgres -d raseed >/dev/null 2>&1 \
    && [ "$(docker exec "$container" psql -U postgres -d raseed -tAc 'SELECT 1' 2>/dev/null || true)" = 1 ]; then break; fi
  sleep 1
done
[ "$(q "$fresh" "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'raseed\_%'")" = 0 ] || fail "the throwaway server already has raseed_* roles"

export OWNER_PASSWORD APP_PASSWORD AUTH_PASSWORD PLATFORM_PASSWORD
OWNER_PASSWORD=$(rand 24); APP_PASSWORD=$(rand 24); AUTH_PASSWORD=$(rand 24); PLATFORM_PASSWORD=$(rand 24)
env -u BACKUP_PASSWORD bash scripts/restore.sh "$fresh" "$WORK/restored.dump" | tee "$WORK/restore.out" | sed 's/^/      /'
grep -q 'throwaway password' "$WORK/restore.out" || fail "restore.sh did not create raseed_backup with a throwaway password"
counts "$fresh" >"$WORK/counts.restored"
diff -u "$WORK/counts.source" "$WORK/counts.restored" >&2 || fail "per-table row counts differ from the source"
pass "row counts match the source for all $(wc -l <"$WORK/counts.source" | tr -d ' ') public tables"
rls "$fresh" >"$WORK/rls.restored"
diff -u "$WORK/rls.source" "$WORK/rls.restored" >&2 || fail "RLS flags, policies or grants differ from the source"
unforced=$(q "$fresh" "SELECT coalesce(string_agg(relname, ','), '') FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity AND NOT c.relforcerowsecurity")
[ -z "$unforced" ] || fail "RLS enabled but not FORCED on: $unforced"
forced=$(grep -c '|t|t|' "$WORK/rls.restored" || true)
[ "$forced" -gt 0 ] || fail "no table has FORCE RLS in the restored copy"
pass "FORCE RLS on $forced tables; flags, owners, policies and grants identical to the source"
check=$(backup_role_check "$fresh")
[ "$check" = ok ] || fail "restored copy: $check"
roles=$(q "$fresh" "SELECT count(*) FROM pg_roles WHERE rolname IN ('raseed_owner','raseed_app','raseed_auth','raseed_platform') AND NOT rolsuper AND NOT rolbypassrls")
[ "$roles" = 4 ] || fail "expected 4 non-superuser NOBYPASSRLS app roles in the restored copy, found $roles"
pass "the four app roles NOBYPASSRLS; raseed_backup restored with SELECT on every table and nothing else"

# ---- 4a. at least 2 companies, whatever the source holds (M17, T14d) ----
# The drill and the extract isolation check need 2 companies. A source with fewer (an e2e spec that reset the database
# last) is topped up in the throwaway copy, as the superuser: a minimal company and one category each (a table with a
# companyId, so the tenant-rows check has a row), then dumped with backup.sh as the drill's input. The source is not touched.
drill_dump="$WORK/restored.dump"
n=$(q "$fresh" "SELECT count(*) FROM companies")
if [ "$n" -lt 2 ]; then
  printf '%s\n' \
    "INSERT INTO companies (id, name, \"updatedAt\") SELECT gen_random_uuid(), 'Ops seed ' || g, now() FROM generate_series(1, 2 - $n) g;" \
    "INSERT INTO categories (id, \"companyId\", \"nameEn\", \"nameAr\", \"updatedAt\") SELECT gen_random_uuid(), c.id, 'Seed', 'Seed', now() FROM companies c WHERE NOT EXISTS (SELECT 1 FROM categories k WHERE k.\"companyId\" = c.id);" \
    | pgrun "$fresh" 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f -'
  [ "$(q "$fresh" "SELECT count(*) FROM companies")" -ge 2 ] || fail "seeding the restored copy left fewer than 2 companies"
  bash scripts/backup.sh "$fresh" "$WORK/seeded.dump" >/dev/null
  drill_dump="$WORK/seeded.dump"
  pass "$src_db held $n companies: 2 minimal companies now in the throwaway copy and in $drill_dump"
else
  pass "$src_db holds $n companies; nothing to seed"
fi

# ---- 4b. offsite-drill.sh (audit-17 B1, M16 Task 14) ----
step "offsite-drill.sh on the decrypted object, then on copies with a planted change"
mkdir -p "$WORK/keep"
bash scripts/offsite-drill.sh "$drill_dump" --keep "$WORK/keep" >"$WORK/drill.out" 2>&1 \
  || { cat "$WORK/drill.out" >&2; fail "offsite-drill.sh failed on the backup's own dump"; }
drill_container=$(sed -n 's/^DRILL_CONTAINER=//p' "$WORK/keep/offsite-drill.env")
sed -n -e '/^==> PASS/,$p' -e '/^  ok  /p' -e '/^      reference: /p' "$WORK/drill.out" | sed 's/^/      /'
grep -q '^  ok  schema equal: ' "$WORK/drill.out" || fail "offsite-drill.sh passed without reporting the schema equal"
# Not empty-equals-empty: the reference holds every kind of object the compare exists for.
for k in policy column-acl trigger function table-acl; do
  grep -qE "^      reference:( .*)? $k=[1-9]" "$WORK/drill.out" || fail "the drill's reference has no $k lines: $(grep '^      reference: ' "$WORK/drill.out")"
done
pass "the drill restores the object and finds its schema equal to the migrations' (policies, column grants, triggers, functions all present)"
[ -n "$drill_container" ] && docker inspect "$drill_container" >/dev/null 2>&1 || fail "--keep did not leave the drill's container running"
q "$(sed -n 's/^DATABASE_URL=//p' "$WORK/keep/offsite-drill.env")" "SELECT 1" >/dev/null || fail "raseed_app cannot log in with the --keep env file"
docker rm -f "$drill_container" >/dev/null
drill_container=
pass "--keep leaves the restored copy running and writes its role URLs; raseed_app logs in with them"

# plant <database> <sql>: a copy of the restored database (CREATE DATABASE ... TEMPLATE) with the sql applied, dumped
# by scripts/backup.sh to $WORK/<database>.dump. The sql is generated by the server (format %I), sent on stdin.
plant() {
  q "$(pg_with_db "$fresh" postgres)" "CREATE DATABASE $1 TEMPLATE raseed" >/dev/null
  printf 'SET client_min_messages = warning;\n%s\n' "$2" | pgrun "$(pg_with_db "$fresh" "$1")" 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f -'
  bash scripts/backup.sh "$(pg_with_db "$fresh" "$1")" "$WORK/$1.dump" >/dev/null
}
# drill_red <database>: offsite-drill.sh on the planted dump must fail; its output is $WORK/<database>.out.
drill_red() {
  if bash scripts/offsite-drill.sh "$WORK/$1.dump" >"$WORK/$1.out" 2>&1; then
    cat "$WORK/$1.out" >&2
    fail "offsite-drill.sh passed a dump with a planted change ($1)"
  fi
}

# A policy body: the first policy with a USING expression, made USING (true).
IFS='|' read -r ptable pname <<<"$(q "$fresh" "SELECT c.relname, p.polname FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE p.polqual IS NOT NULL ORDER BY 1, 2 LIMIT 1")"
plant plant_policy "$(q "$fresh" "SELECT format('ALTER POLICY %I ON %I USING (true)', '$pname', '$ptable')")"
drill_red plant_policy
grep -qF -- "-policy|$ptable|$pname|" "$WORK/plant_policy.out" && grep -qF -- "+policy|$ptable|$pname|" "$WORK/plant_policy.out" \
  && grep -q 'FAIL: the restored schema differs' "$WORK/plant_policy.out" || { cat "$WORK/plant_policy.out" >&2; fail "the planted policy change was not reported as policy $ptable.$pname"; }
grep -F -- "+policy|$ptable|$pname|" "$WORK/plant_policy.out" | sed 's/^ */      /'
pass "a policy body changed (ALTER POLICY $pname ON $ptable USING (true)): reported as that policy's line, drill fails"

# A column grant: the first column-level grant, revoked.
IFS='|' read -r ctable ccol cgrantee cpriv <<<"$(q "$fresh" "SELECT c.relname, att.attname, pg_get_userbyid(a.grantee), a.privilege_type FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute att ON att.attrelid = c.oid AND att.attnum > 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL, aclexplode(att.attacl) a WHERE n.nspname = 'public' AND a.grantee <> 0 ORDER BY 1, 2, 3, 4 LIMIT 1")"
plant plant_colgrant "$(q "$fresh" "SELECT format('REVOKE %s (%I) ON %I FROM %I', '$cpriv', '$ccol', '$ctable', '$cgrantee')")"
drill_red plant_colgrant
grep -qF -- "-column-acl|$ctable|$ccol|$cgrantee|$cpriv|" "$WORK/plant_colgrant.out" \
  && grep -q 'FAIL: the restored schema differs' "$WORK/plant_colgrant.out" || { cat "$WORK/plant_colgrant.out" >&2; fail "the revoked column grant was not reported as $ctable.$ccol $cpriv to $cgrantee"; }
grep -F -- "-column-acl|$ctable|$ccol|" "$WORK/plant_colgrant.out" | sed 's/^ */      /'
pass "a column grant revoked ($cpriv ($ccol) ON $ctable FROM $cgrantee): reported as that grant's line, drill fails"

# The dump's migrations must match the checkout's: drop the newest _prisma_migrations row.
newest=$(q "$fresh" "SELECT max(migration_name) FROM _prisma_migrations")
plant plant_migrations "$(q "$fresh" "SELECT format('DELETE FROM _prisma_migrations WHERE migration_name = %L', '$newest')")"
drill_red plant_migrations
grep -q "applied migrations differ from this checkout's" "$WORK/plant_migrations.out" && grep -qF -- "-$newest" "$WORK/plant_migrations.out" \
  || { cat "$WORK/plant_migrations.out" >&2; fail "a dump missing migration $newest was not refused as a migration mismatch"; }
! grep -q 'build the reference' "$WORK/plant_migrations.out" || fail "the drill built a reference for a dump whose migrations differ"
pass "a dump missing migration $newest is refused before any reference is built, naming it"

# Data, not only schema (fix round 1): a dump without the data restores cleanly and matches the schema, so the drill
# must refuse it on the counts.
# drill_refused <database> <expected FAIL text> <what>: drill_red, then the refusal names that reason.
drill_refused() {
  drill_red "$1"
  grep -qF -- "$2" "$WORK/$1.out" || { cat "$WORK/$1.out" >&2; fail "$3 was not refused with \"$2\""; }
  grep -m1 '^FAIL' "$WORK/$1.out" | sed 's/^/      /'
}
pgrun "$fresh" 'pg_dump --format=custom --schema-only "$DATABASE_URL"' </dev/null >"$WORK/plant_schemaonly.dump"
drill_refused plant_schemaonly "FAIL: the restored copy has 0 companies" "a --schema-only dump"
pass "a --schema-only dump is refused on its empty companies table"
plant plant_nodata "TRUNCATE companies CASCADE;"
drill_refused plant_nodata "FAIL: the restored copy has 0 companies" "a dump whose companies (and everything tied to them) are empty"
pass "a dump with its tenant data emptied (TRUNCATE companies CASCADE) is refused"
# CASCADE: without it TRUNCATE fails the moment a table outside the list references one inside it (T14c).
plant plant_notenantrows "$(q "$fresh" "SELECT 'TRUNCATE ' || string_agg(format('%I', c.relname), ', ' ORDER BY c.relname) || ' CASCADE' FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'companyId' AND NOT a.attisdropped WHERE n.nspname = 'public' AND c.relkind = 'r'")"
drill_refused plant_notenantrows "FAIL: the restored copy has 0 rows in its tenant tables" "a dump whose companies are kept but every tenant table is empty"
pass "a dump with companies but every table holding a companyId empty is refused"
[ "$(q "$(pg_with_db "$fresh" plant_notenantrows)" "SELECT count(*) FROM companies")" -gt 0 ] || fail "the tenant-rows plant also emptied companies, so it would be refused for another reason"
plant plant_nomigrations "DELETE FROM _prisma_migrations;"
drill_refused plant_nomigrations "0 rows in _prisma_migrations" "a dump with an empty _prisma_migrations"
pass "a dump with companies and data but an empty _prisma_migrations is refused"
if bash scripts/offsite-drill.sh "$drill_dump" --min-companies 100000 >"$WORK/mincompanies.out" 2>&1; then
  cat "$WORK/mincompanies.out" >&2; fail "--min-companies 100000 passed"
fi
grep -q "companies; --min-companies is 100000" "$WORK/mincompanies.out" || { cat "$WORK/mincompanies.out" >&2; fail "--min-companies was not the reason for the refusal"; }
pass "--min-companies 100000 refuses the same dump that passes with the default, naming the count"

# Only schema public is compared, so any other schema must stop the drill (fix round 1).
plant plant_schema "CREATE SCHEMA drill_extra; CREATE FUNCTION drill_extra.helper() RETURNS integer LANGUAGE sql SECURITY DEFINER AS 'SELECT 1';"
drill_refused plant_schema "drill_extra" "a dump with an extra schema"
grep -q "FAIL: .*schema.*drill_extra" "$WORK/plant_schema.out" || { cat "$WORK/plant_schema.out" >&2; fail "the extra schema was not the reason for the refusal"; }
pass "a dump with an extra schema (drill_extra, a SECURITY DEFINER function in it) is refused, naming it"

# ---- 5. failure cases ----
step "backup.sh failure cases"
if BACKUP_DATABASE_URL=$(backup_url "wrong-$(rand 4)") BACKUP_AGE_RECIPIENT=$recipient \
  run_backup "$WORK/bucket-bad" badurl 2026-12-01T00 -e BACKUP_DATABASE_URL -e BACKUP_AGE_RECIPIENT >"$WORK/bad.out" 2>&1; then
  fail "backup.sh succeeded with a bad BACKUP_DATABASE_URL"
fi
[ "$(find "$WORK/bucket-bad" -type f | wc -l | tr -d ' ')" = 0 ] || fail "a bad BACKUP_DATABASE_URL still wrote an object"
hit "GET /hb/badurl/fail" || fail "a bad BACKUP_DATABASE_URL did not ping /fail"
! hit "GET /hb/badurl" || fail "a bad BACKUP_DATABASE_URL pinged success"
if grep -qF "wrong-" "$WORK/bad.out"; then fail "backup.sh printed the database password"; fi
pass "bad BACKUP_DATABASE_URL: exit non-zero, no object, /fail pinged, password not printed"

if BACKUP_DATABASE_URL=$(backup_url "$backup_pw") \
  run_backup "$WORK/bucket-norecip" norecip 2026-12-01T00 -e BACKUP_DATABASE_URL >"$WORK/norecip.out" 2>&1; then
  fail "backup.sh succeeded without BACKUP_AGE_RECIPIENT"
fi
grep -q 'BACKUP_AGE_RECIPIENT' "$WORK/norecip.out" || fail "the refusal does not name BACKUP_AGE_RECIPIENT: $(cat "$WORK/norecip.out")"
if grep -q 'dumping' "$WORK/norecip.out"; then fail "backup.sh started a dump without a recipient"; fi
[ "$(find "$WORK/bucket-norecip" -type f | wc -l | tr -d ' ')" = 0 ] || fail "a missing recipient still wrote an object"
hit "GET /hb/norecip/fail" || fail "a missing recipient did not ping /fail"
pass "missing BACKUP_AGE_RECIPIENT: refused before dumping, no object, /fail pinged"

if BACKUP_DATABASE_URL=$(backup_url "$backup_pw") BACKUP_AGE_RECIPIENT="not-an-age-key" \
  run_backup "$WORK/bucket-norecip" badrecip 2026-12-01T00 -e BACKUP_DATABASE_URL -e BACKUP_AGE_RECIPIENT >"$WORK/badrecip.out" 2>&1; then
  fail "backup.sh accepted a recipient that is not an age1 key"
fi
hit "GET /hb/badrecip/fail" || fail "a malformed recipient did not ping /fail"
pass "a recipient that is not an age1... key is refused"

# ---- 6. extract-tenant.sh ----
# Run against the throwaway restored copy (a restore of $src_db, topped up to 2 companies in 4a), not the source.
step "extract-tenant.sh against the restored copy of $src_db"
ncompanies=$(q "$fresh" "SELECT count(*) FROM companies")
[ "$ncompanies" -ge 2 ] || fail "the restored copy has $ncompanies companies; the isolation check needs at least 2 (4a seeds them)"
cid=$(q "$fresh" "SELECT c.id FROM companies c LEFT JOIN movements m ON m.\\\"companyId\\\" = c.id GROUP BY c.id ORDER BY count(m.id) DESC, c.id LIMIT 1")
bash scripts/extract-tenant.sh "$fresh" "$cid" "$WORK/extract" | sed 's/^/      /'
[ "$(wc -l <"$WORK/extract/companies.csv" | tr -d ' ')" = 2 ] || fail "companies.csv does not hold exactly one row"
grep -qF "$cid" "$WORK/extract/companies.csv" || fail "companies.csv is not the chosen company"
q "$fresh" "SELECT id FROM companies WHERE id <> '$cid'" >"$WORK/others.txt"
if grep -rlF -f "$WORK/others.txt" "$WORK/extract" >"$WORK/leaks.txt"; then
  fail "another company's id appears in: $(tr '\n' ' ' <"$WORK/leaks.txt")"
fi
pass "companies.csv has 1 row; none of the other $(wc -l <"$WORK/others.txt" | tr -d ' ') companies' ids appear in any CSV"
want=$(node -e '
  const fs = require("node:fs");
  const models = fs.readFileSync("apps/api/src/tenancy/tenant-models.ts", "utf8");
  const block = models.slice(models.indexOf("TENANT_MODELS"), models.indexOf("};"));
  const names = [...block.matchAll(/^\s+(\w+): \x27(id|companyId)\x27/gm)].map((m) => m[1]);
  const schema = fs.readFileSync("apps/api/prisma/schema.prisma", "utf8");
  const tables = names.map((n) => {
    const body = schema.split(new RegExp("^model " + n + " \\{", "m"))[1];
    if (!body) throw new Error("model " + n + " not in schema.prisma");
    const map = /@@map\("([^"]+)"\)/.exec(body.slice(0, body.indexOf("\n}")));
    return map ? map[1] : n;
  });
  process.stdout.write(tables.sort().join("\n") + "\n");
')
got=$(cd "$WORK/extract" && ls -1 ./*.csv | sed 's#^\./##; s#\.csv$##' | sort)
[ "$(printf '%s\n' "$want" | wc -l | tr -d ' ')" -gt 10 ] || fail "could not read TENANT_MODELS"
diff -u <(printf '%s\n' "$want") <(printf '%s\n' "$got") >&2 || fail "the extracted table set differs from TENANT_MODELS (left: expected, right: extracted)"
pass "the table set equals TENANT_MODELS ($(printf '%s\n' "$got" | wc -l | tr -d ' ') tables, companies included)"
if grep -q '^movements$' <<<"$got" && [ "$(q "$fresh" "SELECT count(*) FROM movements WHERE \\\"companyId\\\" = '$cid'")" -gt 0 ]; then
  [ "$(wc -l <"$WORK/extract/movements.csv" | tr -d ' ')" -gt 1 ] || fail "movements.csv is empty though the company has movements"
  pass "movements.csv carries the company's movements"
fi

host=$(printf '%s' "$fresh" | sed -E 's#^postgres(ql)?://([^@/]*@)?([^:/?]*).*#\3#')
if PROTECTED_DB_HOST=$(printf '%s' "$host" | tr '[:lower:]' '[:upper:]') bash scripts/extract-tenant.sh "$fresh" "$cid" "$WORK/extract-protected" >/dev/null 2>"$WORK/protected.err"; then
  fail "extract-tenant.sh ran against PROTECTED_DB_HOST"
fi
[ ! -e "$WORK/extract-protected" ] || fail "the refused extraction created its output directory"
pass "PROTECTED_DB_HOST=$host (any case) is refused before anything is written"
if bash scripts/extract-tenant.sh "$fresh" "x'; SELECT 1; --" "$WORK/extract-bad" >/dev/null 2>&1; then
  fail "extract-tenant.sh accepted a company id that is not a UUID"
fi
pass "a company id that is not a UUID is refused"
if bash scripts/extract-tenant.sh "$fresh" "$cid" "$WORK/extract" >/dev/null 2>&1; then
  fail "extract-tenant.sh wrote into a directory that is not empty"
fi
pass "a non-empty output directory is refused"
docker rm -f "$container" >/dev/null

# ---- 7. synthetic.sh ----
step "synthetic.sh against the stub API"
# run_synth <mode> <heartbeat name> [password [extra docker args...]]
run_synth() {
  local mode=$1 hb=$2 pw=${3:-$STUB_PASSWORD}
  shift 2
  [ "$#" -eq 0 ] || shift
  SYNTHETIC_BASE_URL="$stub/$mode" SYNTHETIC_EMAIL=$STUB_IDENTIFIER SYNTHETIC_PASSWORD=$pw \
    SYNTHETIC_HEARTBEAT_URL="$stub/hb/$hb" \
    ops -e SYNTHETIC_BASE_URL -e SYNTHETIC_EMAIL -e SYNTHETIC_PASSWORD -e SYNTHETIC_HEARTBEAT_URL "$@" "$IMAGE" /ops/synthetic.sh
}
no_secrets() { ! grep -qF -e "$STUB_PASSWORD" -e "$STUB_TOKEN" "$1" || fail "synthetic.sh printed the password or the token ($1)"; }

# The stub must refuse what the real API refuses (loginSchema), or this section proves nothing about the
# body synthetic.sh sends: a login without deviceId (or with a blank one) is a 422.
# stub_login <json body>: the stub's HTTP status for that login body, posted from the host (to the
# dashfail prefix, whose login is the same, so the /ok request log stays synthetic.sh's alone).
stub_login() {
  node -e 'fetch(process.argv[1], { method: "POST", headers: { "content-type": "application/json" }, body: process.argv[2] })
    .then((r) => process.stdout.write(String(r.status)), (e) => { console.error(e.message); process.exit(1); })' \
    "http://127.0.0.1:$(cat "$WORK/stub.port")/dashfail/api/auth/login" "$1"
}
idpw="\"identifier\":\"$STUB_IDENTIFIER\",\"password\":\"$STUB_PASSWORD\""
[ "$(stub_login "{$idpw}")" = 422 ] || fail "the stub accepted a login without deviceId"
[ "$(stub_login "{$idpw,\"deviceId\":\"  \"}")" = 422 ] || fail "the stub accepted a blank deviceId"
[ "$(stub_login "{$idpw,\"deviceId\":\"d-1\"}")" = 200 ] || fail "the stub refused a complete login body"
pass "the stub refuses a login without a non-empty deviceId (422), as loginSchema does"

run_synth ok syn-ok >"$WORK/syn-ok.out" 2>&1 || { cat "$WORK/syn-ok.out" >&2; fail "synthetic.sh failed against a healthy stub"; }
sed 's/^/      /' "$WORK/syn-ok.out"
for r in "GET /ok/api/health/ready" "POST /ok/api/auth/login" "GET /ok/api/dashboard" "GET /hb/syn-ok"; do
  hit "$r" || fail "synthetic.sh did not make: $r"
done
! hit "GET /hb/syn-ok/fail" || fail "synthetic.sh pinged /fail on success"
no_secrets "$WORK/syn-ok.out"
pass "all 200: exit 0; ready, login, dashboard with the bearer token; heartbeat pinged; no secret printed"

run_synth ok syn-emptydev "$STUB_PASSWORD" -e SYNTHETIC_DEVICE_ID= >"$WORK/syn-emptydev.out" 2>&1 \
  || { cat "$WORK/syn-emptydev.out" >&2; fail "synthetic.sh failed with SYNTHETIC_DEVICE_ID set but empty"; }
hit "GET /hb/syn-emptydev" || fail "synthetic.sh with an empty SYNTHETIC_DEVICE_ID did not ping success"
pass "an empty SYNTHETIC_DEVICE_ID falls back to the default device id (the login is not a 422)"

for c in "down syn-down" "dashfail syn-dash" "ok syn-badpw wrong-password-$(rand 4)"; do
  read -r mode hb pw <<<"$c"
  status=0
  run_synth "$mode" "$hb" ${pw:+"$pw"} >"$WORK/$hb.out" 2>&1 || status=$?
  [ "$status" = 1 ] || { cat "$WORK/$hb.out" >&2; fail "synthetic.sh ($hb) exited $status, expected 1"; }
  hit "GET /hb/$hb/fail" || fail "synthetic.sh ($hb) did not ping /fail"
  ! hit "GET /hb/$hb" || fail "synthetic.sh ($hb) pinged success"
  no_secrets "$WORK/$hb.out"
  pass "$hb: exit 1, /fail pinged, no secret printed ($(grep -m1 -v -e FAILED -e "^synthetic: [a-z]* 2" "$WORK/$hb.out"))"
done

# ---- 8. backup.sh's scheduled jobs (D-122) ----
step "backup.sh scheduled jobs against a stub job route"
mkdir -p "$WORK/bucket-jobs"
chmod 0777 "$WORK/bucket-jobs"
# run_jobs_backup <name> <jobs mode> <hour> [extra docker args...]: a real backup into bucket-jobs, then the jobs
# against $stub/jobs-<mode>, with the backup heartbeat /hb/<name>-backup and the reconcile heartbeat /hb/<name>-rec.
run_jobs_backup() {
  local name=$1 mode=$2 hour=$3
  shift 3
  BACKUP_DATABASE_URL=$(backup_url "$backup_pw") BACKUP_AGE_RECIPIENT=$recipient JOBS_URL="$stub/jobs-$mode" \
    JOBS_TOKEN=$STUB_JOBS_TOKEN RECONCILE_HEARTBEAT_URL="$stub/hb/$name-rec" JOBS_HOUR_UTC=$hour \
    run_backup "$WORK/bucket-jobs" "$name-backup" 2026-12-03T00 -e BACKUP_DATABASE_URL -e BACKUP_AGE_RECIPIENT -e JOBS_URL \
    -e JOBS_TOKEN -e RECONCILE_HEARTBEAT_URL -e JOBS_HOUR_UTC "$@" >"$WORK/$name.out" 2>&1
}
no_jobs_token() { ! grep -qF "$STUB_JOBS_TOKEN" "$1" || fail "backup.sh printed the jobs token ($1)"; }
# backup_ok <name>: exit 0 (checked by the caller), the object written and the BACKUP heartbeat OK, never /fail.
backup_ok() {
  [ -s "$WORK/bucket-jobs/prod/daily/2026-12-03T00.dump.age" ] || fail "$1: no daily object"
  hit "GET /hb/$1-backup" || fail "$1: the backup heartbeat was not pinged"
  ! hit "GET /hb/$1-backup/fail" || fail "$1: the jobs failed the BACKUP heartbeat"
  no_jobs_token "$WORK/$1.out"
}

run_jobs_backup jobs-ok ok 00 || { cat "$WORK/jobs-ok.out" >&2; fail "backup.sh with good jobs exited non-zero"; }
sed 's/^/      /' "$WORK/jobs-ok.out"
backup_ok jobs-ok
for r in "JOB ok ledger-reconcile -" "JOB ok ledger-reconcile page-2" "JOB ok paystack-reconcile -" "JOB ok paddle-reconcile -" "JOB ok billing-sweep -" "JOB ok terms-notice -" "JOB ok metrics-rollup -" "GET /hb/jobs-ok-rec"; do
  hit "$r" || fail "the good run did not make: $r"
done
! hit "GET /hb/jobs-ok-rec/fail" || fail "the good run pinged the reconcile /fail"
# FR-M6: the customer-facing job first. Line numbers of the first call of each job in the request log.
first_call() { grep -nxF "JOB ok $1 -" "$REQLOG" | head -1 | cut -d: -f1; }
[ "$(first_call billing-sweep)" -lt "$(first_call terms-notice)" ] && [ "$(first_call terms-notice)" -lt "$(first_call paystack-reconcile)" ] \
  && [ "$(first_call paystack-reconcile)" -lt "$(first_call paddle-reconcile)" ] && [ "$(first_call paddle-reconcile)" -lt "$(first_call ledger-reconcile)" ] \
  && [ "$(grep -nxF "JOB ok ledger-reconcile page-2" "$REQLOG" | head -1 | cut -d: -f1)" -lt "$(first_call metrics-rollup)" ] \
  || fail "the jobs did not run billing-sweep, then terms-notice, then paystack-reconcile, then ledger-reconcile, then metrics-rollup: $(grep '^JOB ok' "$REQLOG" | tr '\n' ',')"
pass "good run (00 UTC): billing-sweep, then terms-notice, then paystack-reconcile, then paddle-reconcile, then both ledger-reconcile pages, then metrics-rollup; reconcile heartbeat OK; exit 0"
# FR-M6: the hour gate is read before the dump starts (a backup past the hour still makes the 00 run's Paystack check).
hour_line=$(grep -n 'jobs_hour=\${JOBS_HOUR_UTC:-\$(date -u +%H)}' docker/ops/backup.sh | head -1 | cut -d: -f1)
dump_line=$(grep -n '^pg_dump ' docker/ops/backup.sh | head -1 | cut -d: -f1)
[ -n "$hour_line" ] && [ -n "$dump_line" ] && [ "$hour_line" -lt "$dump_line" ] || fail "backup.sh does not read the jobs' hour before pg_dump"
! grep -q 'date -u +%H' <(sed -n "${dump_line},\$p" docker/ops/backup.sh) || fail "backup.sh reads the hour again after the dump"
pass "the jobs' hour gate is read before the dump (line $hour_line < pg_dump at line $dump_line)"

run_jobs_backup jobs-day ok 07 || { cat "$WORK/jobs-day.out" >&2; fail "backup.sh at 07 UTC exited non-zero"; }
backup_ok jobs-day
[ "$(grep -cxF "JOB ok paystack-reconcile -" "$REQLOG")" = 1 ] || fail "paystack-reconcile ran outside the 00 UTC run"
[ "$(grep -cxF "JOB ok paddle-reconcile -" "$REQLOG")" = 1 ] || fail "paddle-reconcile ran outside the 00 UTC run"
[ "$(grep -cxF "JOB ok metrics-rollup -" "$REQLOG")" = 1 ] || fail "metrics-rollup ran outside the 00 UTC run"
[ "$(grep -cxF "JOB ok billing-sweep -" "$REQLOG")" = 2 ] || fail "billing-sweep did not run on the 07 UTC run"
[ "$(grep -cxF "JOB ok terms-notice -" "$REQLOG")" = 2 ] || fail "terms-notice did not run on the 07 UTC run"
hit "GET /hb/jobs-day-rec" || fail "the 07 UTC run did not ping the reconcile heartbeat"
pass "at 07 UTC paystack-reconcile and metrics-rollup are not called; the rest run and the reconcile heartbeat is OK"

for c in "jobs-findings findings" "jobs-down down" "jobs-notjson notjson" "jobs-stuck stuck" "jobs-paystackdown paystackdown"; do
  read -r name mode <<<"$c"
  run_jobs_backup "$name" "$mode" 00 || { cat "$WORK/$name.out" >&2; fail "$name: backup.sh exited non-zero"; }
  backup_ok "$name"
  hit "GET /hb/$name-rec/fail" || { cat "$WORK/$name.out" >&2; fail "$name: the reconcile heartbeat did not get /fail"; }
  ! hit "GET /hb/$name-rec" || fail "$name: the reconcile heartbeat got a success ping"
  pass "$name: backup heartbeat OK, reconcile /fail, exit 0 ($(grep -m1 '^jobs: ' "$WORK/$name.out"))"
done

# M19 T5 (D-181): a failed company in billing-sweep or terms-notice (findings 1, as JobsController counts a company that
# threw) fails the reconcile heartbeat; a metrics-rollup finding still pings success (D-170: its findings are not counted).
for c in "jobs-sweepfail sweepfail billing-sweep" "jobs-termsfail termsfail terms-notice"; do
  read -r name mode jobname <<<"$c"
  run_jobs_backup "$name" "$mode" 00 || { cat "$WORK/$name.out" >&2; fail "$name: backup.sh exited non-zero"; }
  backup_ok "$name"
  hit "JOB $mode $jobname -" || fail "$name: $jobname was not called"
  hit "GET /hb/$name-rec/fail" || { cat "$WORK/$name.out" >&2; fail "$name: a failed company in $jobname did not fail the reconcile heartbeat"; }
  ! hit "GET /hb/$name-rec" || fail "$name: a failed company in $jobname pinged success"
  grep -q '^jobs: FAILED (a job call failed: no; findings: 1)' "$WORK/$name.out" || fail "$name: the FAILED line does not count the finding"
  pass "$name: a failed company in $jobname (findings 1): reconcile /fail, backup OK, exit 0"
done
run_jobs_backup jobs-metricsfail metricsfail 00 || { cat "$WORK/jobs-metricsfail.out" >&2; fail "jobs-metricsfail: backup.sh exited non-zero"; }
backup_ok jobs-metricsfail
hit "JOB metricsfail metrics-rollup -" || fail "jobs-metricsfail: metrics-rollup was not called"
hit "GET /hb/jobs-metricsfail-rec" || { cat "$WORK/jobs-metricsfail.out" >&2; fail "jobs-metricsfail: a metrics-rollup finding failed the reconcile heartbeat"; }
! hit "GET /hb/jobs-metricsfail-rec/fail" || fail "jobs-metricsfail: a metrics-rollup finding pinged /fail"
pass "jobs-metricsfail: a metrics-rollup finding is not counted (D-170): reconcile OK, exit 0"

grep -q 'did not advance its cursor' "$WORK/jobs-stuck.out" || fail "a repeated nextCursor is not named as such"
pass "a job that answers the same nextCursor twice stops at once (not 200 calls)"

# M15 Task 8 (D-124): a Paystack outage is the paystack-reconcile call alone answering 503; the jobs after it still run.
hit "JOB paystackdown paystack-reconcile -" || fail "jobs-paystackdown: paystack-reconcile was not called"
hit "JOB paystackdown billing-sweep -" || fail "jobs-paystackdown: billing-sweep did not run"
hit "JOB paystackdown ledger-reconcile -" || fail "jobs-paystackdown: ledger-reconcile did not run after the failed paystack-reconcile"
grep -q 'jobs: paystack-reconcile failed' "$WORK/jobs-paystackdown.out" || fail "jobs-paystackdown: the failed call is not named"
pass "a Paystack outage (paystack-reconcile 503): named, ledger-reconcile still runs after it, reconcile /fail, backup OK, exit 0"

before=$(grep -c '^JOB ' "$REQLOG" || true)
run_jobs_backup jobs-deadline ok 00 -e JOBS_DEADLINE_SECONDS=0 || { cat "$WORK/jobs-deadline.out" >&2; fail "deadline: exit non-zero"; }
backup_ok jobs-deadline
hit "GET /hb/jobs-deadline-rec/fail" || fail "a passed deadline did not ping the reconcile /fail"
[ "$(grep -c '^JOB ' "$REQLOG" || true)" = "$before" ] || fail "a job call started after the deadline"
grep -q 'passed its deadline' "$WORK/jobs-deadline.out" || fail "the deadline is not named in the output"
pass "the jobs step's deadline (45 minutes by default; 0 here): no call starts past it, reconcile /fail, exit 0"

# Review Focus 2: the API refuses the token (here a wrong one; an unset JOBS_TOKEN on the API is a 404, refused alike),
# and the cron's own JOBS_TOKEN unset.
BACKUP_DATABASE_URL=$(backup_url "$backup_pw") BACKUP_AGE_RECIPIENT=$recipient JOBS_URL="$stub/jobs-ok" \
  JOBS_TOKEN="wrong-$(rand 8)" RECONCILE_HEARTBEAT_URL="$stub/hb/jobs-badtoken-rec" \
  run_backup "$WORK/bucket-jobs" jobs-badtoken-backup 2026-12-03T00 -e BACKUP_DATABASE_URL -e BACKUP_AGE_RECIPIENT -e JOBS_URL \
  -e JOBS_TOKEN -e RECONCILE_HEARTBEAT_URL >"$WORK/jobs-badtoken.out" 2>&1 || { cat "$WORK/jobs-badtoken.out" >&2; fail "wrong token: exit non-zero"; }
backup_ok jobs-badtoken
hit "GET /hb/jobs-badtoken-rec/fail" || fail "a refused token did not ping the reconcile /fail"
pass "a token the API refuses (401): backup heartbeat OK, reconcile /fail, exit 0"

before=$(grep -c '^JOB ' "$REQLOG" || true)
BACKUP_DATABASE_URL=$(backup_url "$backup_pw") BACKUP_AGE_RECIPIENT=$recipient JOBS_URL="$stub/jobs-ok" \
  RECONCILE_HEARTBEAT_URL="$stub/hb/jobs-notoken-rec" \
  run_backup "$WORK/bucket-jobs" jobs-notoken-backup 2026-12-03T00 -e BACKUP_DATABASE_URL -e BACKUP_AGE_RECIPIENT -e JOBS_URL \
  -e RECONCILE_HEARTBEAT_URL >"$WORK/jobs-notoken.out" 2>&1 || { cat "$WORK/jobs-notoken.out" >&2; fail "unset JOBS_TOKEN: exit non-zero"; }
backup_ok jobs-notoken
hit "GET /hb/jobs-notoken-rec/fail" || fail "an unset JOBS_TOKEN did not ping the reconcile /fail"
[ "$(grep -c '^JOB ' "$REQLOG" || true)" = "$before" ] || fail "jobs were called without a token"
grep -q 'JOBS_TOKEN is not set' "$WORK/jobs-notoken.out" || fail "the unset JOBS_TOKEN is not named in the output"
pass "unset JOBS_TOKEN (Review Focus 2): no job call, backup heartbeat OK, reconcile /fail, exit 0"

before=$(grep -c '^JOB ' "$REQLOG" || true)
if BACKUP_DATABASE_URL=$(backup_url "wrong-$(rand 4)") BACKUP_AGE_RECIPIENT=$recipient JOBS_URL="$stub/jobs-ok" \
  JOBS_TOKEN=$STUB_JOBS_TOKEN RECONCILE_HEARTBEAT_URL="$stub/hb/jobs-badbackup-rec" \
  run_backup "$WORK/bucket-bad" jobs-badbackup-backup 2026-12-03T00 -e BACKUP_DATABASE_URL -e BACKUP_AGE_RECIPIENT -e JOBS_URL \
  -e JOBS_TOKEN -e RECONCILE_HEARTBEAT_URL >"$WORK/jobs-badbackup.out" 2>&1; then
  fail "a failed backup exited 0"
fi
hit "GET /hb/jobs-badbackup-backup/fail" || fail "a failed backup did not ping its own /fail"
[ "$(grep -c '^JOB ' "$REQLOG" || true)" = "$before" ] || fail "a failed backup still ran the jobs"
! grep -q "^GET /hb/jobs-badbackup-rec" "$REQLOG" || fail "a failed backup pinged the reconcile heartbeat"
no_jobs_token "$WORK/jobs-badbackup.out"
pass "a failed backup exits non-zero through its trap and runs no job"

# ---- 9. the database-size alert (audit-16 L20, M16-l) ----
step "backup.sh database-size check (DB_SIZE_ALERT_MB, DB_SIZE_HEARTBEAT_URL)"
mkdir -p "$WORK/bucket-size"
chmod 0777 "$WORK/bucket-size"
# run_size_backup <name> [extra docker args...]: a real backup into bucket-size with the backup heartbeat
# /hb/<name>-backup; the size heartbeat, when a case sets it, is /hb/<name>-size. No JOBS_URL: the jobs step only logs.
run_size_backup() {
  local name=$1
  shift
  BACKUP_DATABASE_URL=$(backup_url "$backup_pw") BACKUP_AGE_RECIPIENT=$recipient \
    run_backup "$WORK/bucket-size" "$name-backup" 2026-12-04T06 -e BACKUP_DATABASE_URL -e BACKUP_AGE_RECIPIENT "$@" \
    >"$WORK/$name.out" 2>&1 || { cat "$WORK/$name.out" >&2; fail "$name: backup.sh exited non-zero"; }
  [ -s "$WORK/bucket-size/prod/daily/2026-12-04T06.dump.age" ] || fail "$name: no daily object"
  hit "GET /hb/$name-backup" || fail "$name: the backup heartbeat was not pinged"
  ! grep -q "^[A-Z]* /hb/$name-backup/fail\$" "$REQLOG" || fail "$name: the size check failed the BACKUP heartbeat"
}
# size_pings <name>: every request to the size heartbeat, any method, one per line.
size_pings() { grep -E "^[A-Z]+ /hb/$1-size(/|\$)" "$REQLOG" || true; }
# req_line <request>: the request log's line number of that exact request.
req_line() { grep -nxF "$1" "$REQLOG" | head -1 | cut -d: -f1; }
src_mb=$(( $(q "$src_url" "SELECT pg_database_size(current_database())") / 1048576 ))
[ "$src_mb" -ge 1 ] || fail "$src_db is under 1 MB; DB_SIZE_ALERT_MB=1 would not trip"

run_size_backup size-over -e DB_SIZE_ALERT_MB=1 -e DB_SIZE_HEARTBEAT_URL="$stub/hb/size-over-size"
[ "$(size_pings size-over)" = "POST /hb/size-over-size/fail" ] || fail "size-over: the size heartbeat got '$(size_pings size-over | tr '\n' ',')', not one POST /fail"
[ "$(req_line "GET /hb/size-over-backup")" -lt "$(req_line "POST /hb/size-over-size/fail")" ] || fail "size-over: the size /fail came before the backup's success ping"
grep -qE '^backup: database size [0-9]+ MB is over DB_SIZE_ALERT_MB=1 MB' "$WORK/size-over.out" || fail "size-over: the size and limit are not in the log: $(grep -i size "$WORK/size-over.out")"
pass "DB_SIZE_ALERT_MB=1 (the source is $src_mb MB): the SIZE heartbeat gets /fail after the upload and the backup's success ping; exit 0"
sed -n 's/^\(backup: database size .*\)/      \1/p' "$WORK/size-over.out"

run_size_backup size-under -e DB_SIZE_ALERT_MB=1000000 -e DB_SIZE_HEARTBEAT_URL="$stub/hb/size-under-size"
[ "$(size_pings size-under)" = "GET /hb/size-under-size" ] || fail "size-under: the size heartbeat got '$(size_pings size-under | tr '\n' ',')', not one success ping"
grep -qE '^backup: database size [0-9]+ MB \(limit 1000000 MB\)' "$WORK/size-under.out" || fail "size-under: the size is not logged"
pass "under the limit: the size heartbeat gets its success ping, the size is logged; exit 0"

run_size_backup size-badlimit -e DB_SIZE_ALERT_MB=80% -e DB_SIZE_HEARTBEAT_URL="$stub/hb/size-badlimit-size"
[ "$(size_pings size-badlimit)" = "POST /hb/size-badlimit-size/fail" ] || fail "size-badlimit: the size heartbeat got '$(size_pings size-badlimit | tr '\n' ',')', not one POST /fail"
grep -q 'DB_SIZE_ALERT_MB is not a whole number' "$WORK/size-badlimit.out" || fail "size-badlimit: the bad limit is not named"
pass "a DB_SIZE_ALERT_MB that is not a whole number: size /fail, backup OK, exit 0"

run_size_backup size-hugelimit -e DB_SIZE_ALERT_MB=99999999999999999999 -e DB_SIZE_HEARTBEAT_URL="$stub/hb/size-hugelimit-size"
[ "$(size_pings size-hugelimit)" = "POST /hb/size-hugelimit-size/fail" ] || fail "size-hugelimit: the size heartbeat got '$(size_pings size-hugelimit | tr '\n' ',')', not one POST /fail"
grep -q 'DB_SIZE_ALERT_MB is not a whole number' "$WORK/size-hugelimit.out" || fail "size-hugelimit: the 20-digit limit is not refused"
pass "a 20-digit DB_SIZE_ALERT_MB (integer overflow): size /fail, never the success ping"

run_size_backup size-nourl -e DB_SIZE_ALERT_MB=1
! grep -q 'database size' "$WORK/size-nourl.out" || fail "size-nourl: the size was checked without DB_SIZE_HEARTBEAT_URL"
run_size_backup size-nolimit -e DB_SIZE_HEARTBEAT_URL="$stub/hb/size-nolimit-size"
[ -z "$(size_pings size-nolimit)" ] || fail "size-nolimit: the size heartbeat was pinged without DB_SIZE_ALERT_MB: $(size_pings size-nolimit)"
! grep -q 'database size' "$WORK/size-nolimit.out" || fail "size-nolimit: the size was checked without DB_SIZE_ALERT_MB"
pass "either variable unset: no size check, no size ping; the backup is OK"

# ---- 9b. the connections check (DB_CONN_ALERT_PCT), on the same heartbeat ----
step "backup.sh connections check (DB_CONN_ALERT_PCT)"
# A second session as another role (the admin role), held open while backup.sh counts. As raseed_backup only the
# sessions' role and database are visible, so a count that saw only the job's own session would log 1.
sleep_marker="SELECT pg_sleep(117)"
pgrun "$src_url" "psql \"\$DATABASE_URL\" -qc '$sleep_marker'" </dev/null >/dev/null 2>&1 &
sleeper_pid=$!
for _ in $(seq 1 30); do
  [ "$(q "$src_url" "SELECT count(*) FROM pg_stat_activity WHERE query = '$sleep_marker' AND pid <> pg_backend_pid()")" = 1 ] && break
  sleep 1
done
[ "$(q "$src_url" "SELECT count(*) FROM pg_stat_activity WHERE query = '$sleep_marker' AND pid <> pg_backend_pid()")" = 1 ] || fail "the second session did not start"
stop_sleeper() {
  q "$src_url" "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query = '$sleep_marker' AND pid <> pg_backend_pid()" >/dev/null || true
  wait "$sleeper_pid" 2>/dev/null || true
}

run_size_backup conn-over -e DB_CONN_ALERT_PCT=1 -e DB_SIZE_HEARTBEAT_URL="$stub/hb/conn-over-size"
[ "$(size_pings conn-over)" = "POST /hb/conn-over-size/fail" ] || fail "conn-over: the heartbeat got '$(size_pings conn-over | tr '\n' ',')', not one POST /fail"
grep -qE '^backup: database connections [0-9]+ of [0-9]+ usable is over DB_CONN_ALERT_PCT=1%' "$WORK/conn-over.out" || fail "conn-over: the message is not in the log: $(grep -i connections "$WORK/conn-over.out")"
conn_used=$(sed -n 's/^backup: database connections \([0-9]*\) of .*/\1/p' "$WORK/conn-over.out" | head -1)
[ "$conn_used" -ge 2 ] || fail "conn-over: the count is $conn_used; it did not see the second session"
pass "DB_CONN_ALERT_PCT=1: /fail and the log line; the count ($conn_used) includes another role's session"
sed -n 's/^\(backup: database connections .*\)/      \1/p' "$WORK/conn-over.out"

run_size_backup conn-under -e DB_CONN_ALERT_PCT=100 -e DB_SIZE_HEARTBEAT_URL="$stub/hb/conn-under-size"
[ "$(size_pings conn-under)" = "GET /hb/conn-under-size" ] || fail "conn-under: the heartbeat got '$(size_pings conn-under | tr '\n' ',')', not one success ping"
grep -qE '^backup: database connections [0-9]+ of [0-9]+ usable \(alert at 100%\)' "$WORK/conn-under.out" || fail "conn-under: the passing line is not logged"
pass "DB_CONN_ALERT_PCT=100: one success ping, the count is logged"

for bad in 0 101 50%; do
  name=conn-bad-$(printf %s "$bad" | tr -d "%")$([ "$bad" != 50% ] || echo pct)
  run_size_backup "$name" -e DB_CONN_ALERT_PCT="$bad" -e DB_SIZE_HEARTBEAT_URL="$stub/hb/$name-size"
  [ "$(size_pings "$name")" = "POST /hb/$name-size/fail" ] || fail "$name: the heartbeat got '$(size_pings "$name" | tr '\n' ',')', not one POST /fail"
  grep -q 'DB_CONN_ALERT_PCT is not a whole number from 1 to 100; connections were not checked' "$WORK/$name.out" || fail "$name: the bad value is not named"
done
pass "DB_CONN_ALERT_PCT of 0, 101 and 50%: one /fail each, named"

run_size_backup conn-and-size -e DB_SIZE_ALERT_MB=1 -e DB_CONN_ALERT_PCT=100 -e DB_SIZE_HEARTBEAT_URL="$stub/hb/conn-and-size-size"
[ "$(size_pings conn-and-size)" = "POST /hb/conn-and-size-size/fail" ] || fail "conn-and-size: the heartbeat got '$(size_pings conn-and-size | tr '\n' ',')', not exactly one POST /fail"
grep -q 'database size [0-9]* MB is over' "$WORK/conn-and-size.out" || fail "conn-and-size: the size failure is not logged"
grep -qE '^backup: database connections [0-9]+ of [0-9]+ usable \(alert at 100%\)' "$WORK/conn-and-size.out" || fail "conn-and-size: the connections check did not run"
pass "size over and connections fine: one /fail, no success ping after it"

run_size_backup conn-only -e DB_CONN_ALERT_PCT=100 -e DB_SIZE_HEARTBEAT_URL="$stub/hb/conn-only-size"
[ "$(size_pings conn-only)" = "GET /hb/conn-only-size" ] || fail "conn-only: the heartbeat got '$(size_pings conn-only | tr '\n' ',')', not one success ping"
! grep -q 'database size' "$WORK/conn-only.out" || fail "conn-only: the size was checked without DB_SIZE_ALERT_MB"
pass "DB_CONN_ALERT_PCT without DB_SIZE_ALERT_MB: one success ping, no size line"

# A leading zero is decimal, never octal: 050 is 50% and 08 is 8%, not "value too great for base" (which lost the ping).
for zero in 050 08; do
  run_size_backup "conn-zero-$zero" -e DB_CONN_ALERT_PCT="$zero" -e DB_SIZE_HEARTBEAT_URL="$stub/hb/conn-zero-$zero-size"
  [ "$(size_pings "conn-zero-$zero")" = "GET /hb/conn-zero-$zero-size" ] || fail "conn-zero-$zero: the heartbeat got '$(size_pings "conn-zero-$zero" | tr '\n' ',')', not one success ping"
  grep -qE "^backup: database connections [0-9]+ of [0-9]+ usable \(alert at $zero%\)" "$WORK/conn-zero-$zero.out" || fail "conn-zero-$zero: the passing line is not logged: $(grep -i 'connections\|arithmetic\|base' "$WORK/conn-zero-$zero.out")"
done
pass "DB_CONN_ALERT_PCT=050 and 08 are read as decimal: one success ping each"

# An unreadable count: a psql shim (first on PATH) that fails only the pg_stat_activity query and passes the rest on.
mkdir -p "$WORK/psql-shim"
cat >"$WORK/psql-shim/psql" <<'SHIM'
#!/bin/sh
case "$*" in *pg_stat_activity*) exit 1 ;; esac
PATH=${PATH#/shim:}
exec psql "$@"
SHIM
chmod 0755 "$WORK/psql-shim" "$WORK/psql-shim/psql"
shim_args=(-v "$(winpath "$WORK/psql-shim"):/shim:ro" -e "PATH=/shim:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin")

run_size_backup conn-unreadable "${shim_args[@]}" -e DB_CONN_ALERT_PCT=50 -e DB_SIZE_HEARTBEAT_URL="$stub/hb/conn-unreadable-size"
[ "$(size_pings conn-unreadable)" = "POST /hb/conn-unreadable-size/fail" ] || fail "conn-unreadable: the heartbeat got '$(size_pings conn-unreadable | tr '\n' ',')', not one POST /fail"
grep -q '^backup: could not read the database connections (alert at 50%)' "$WORK/conn-unreadable.out" || fail "conn-unreadable: the message is not logged: $(grep -i connections "$WORK/conn-unreadable.out")"
pass "an unreadable connection count: one /fail naming it, backup OK, exit 0"

run_size_backup conn-bothfail "${shim_args[@]}" -e DB_SIZE_ALERT_MB=1 -e DB_CONN_ALERT_PCT=50 -e DB_SIZE_HEARTBEAT_URL="$stub/hb/conn-bothfail-size"
[ "$(size_pings conn-bothfail)" = "POST /hb/conn-bothfail-size/fail" ] || fail "conn-bothfail: the heartbeat got '$(size_pings conn-bothfail | tr '\n' ',')', not exactly one POST /fail"
grep -q '^backup: database size [0-9]* MB is over' "$WORK/conn-bothfail.out" || fail "conn-bothfail: the size failure is not logged"
grep -q '^backup: could not read the database connections' "$WORK/conn-bothfail.out" || fail "conn-bothfail: the connections failure is not logged"
pass "both checks failing: one /fail, both messages logged"

stop_sleeper

# ---- teardown, checked ----
step "teardown: drop raseed_backup from $src_db"
drop_backup_role
[ "$(q "$src_url" "SELECT count(*) FROM pg_roles WHERE rolname = 'raseed_backup'")" = 0 ] || fail "raseed_backup is still there"
rls "$src_url" >"$WORK/rls.after"
diff -u "$WORK/rls.before" "$WORK/rls.after" >&2 || fail "$src_db's RLS flags, policies or grants changed"
pass "raseed_backup dropped; $src_db's flags, policies and grants are as they were"

step "PASS: ops image (backup, restore, offsite drill, extraction, synthetic, scheduled jobs, database-size alert)"
