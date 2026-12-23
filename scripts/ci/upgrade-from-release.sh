#!/usr/bin/env bash
# CI only: the upgrade-from-release job of .github/workflows/ci.yml (ruling M18-f, D-165). Proves that this checkout's
# migrations upgrade a database built by the `release` branch, with data in it, to the same schema a fresh deploy
# builds, and that the drift between the migrations and schema.prisma is only D-144's eight plans columns.
#
#   bash scripts/ci/upgrade-from-release.sh
#
# Needs the job's Postgres service on localhost:5432 (superuser raseed / raseed_ci) with the databases raseed_upgrade
# and raseed_fresh created and prepared by scripts/ci/create-roles.sh, `pnpm install`, the shared package built and
# the Prisma client generated. It never installs or runs release's code: it reads release's apps/api/prisma tree only
# and applies those migrations with THIS checkout's Prisma CLI.
#
#   1. fetch `release` (depth 1) and extract its apps/api/prisma. No merge-base and no three-dot diff: after the
#      2026-12-17 history rewrite, master and release may share no history;
#   2. every release migration file must exist byte-identical here (git blob ids): a shipped migration is never edited;
#   3. apply release's migrations to raseed_upgrade (`migrate deploy --schema <release copy>`, as raseed_owner);
#   4. load apps/api/test/fixtures/upgrade/release-fixture.sql as raseed_owner, then check every table it must fill;
#   5. this checkout's `migrate deploy` and seed on raseed_upgrade, then release-fixture-check.sql (the rows came
#      through every backfill); the same deploy and seed on the empty raseed_fresh;
#   6. upgraded and fresh must be equal: `prisma migrate diff --from-url --to-url --exit-code`, and schema_snapshot
#      (scripts/lib/pg-compare.sh: RLS flags, owners, table/column/function/default ACLs, policy bodies, triggers);
#   7. the drift check: `prisma migrate diff --from-url <fresh> --to-schema-datamodel schema.prisma --script`, whose
#      plans DROP COLUMNs must equal scripts/ci/drift-allow.txt and which may say nothing else (check-drift.mjs).
set -euo pipefail

cd "$(dirname "$0")/../.."
here=$PWD
[ "${CI:-}" = true ] || { echo "upgrade-from-release.sh runs in CI only (it creates and fills databases on localhost:5432)" >&2; exit 2; }

step() { printf '\n==> %s\n' "$*"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "  ok  $*"; }

SERVER=localhost:5432
SUPER="postgresql://raseed:raseed_ci@$SERVER"
OWNER="postgresql://raseed_owner:raseed_owner_ci@$SERVER"
UP=raseed_upgrade
FRESH=raseed_fresh
export PRISMA_HIDE_UPDATE_MESSAGE=1
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# pg-compare.sh runs its queries through pgrun <url> <shell command>, which scripts/lib/pg-docker.sh implements with a
# postgres:16 container. The job has a native psql against the service, so run the command directly, with the URL in
# $DATABASE_URL and without Prisma's ?schema= parameter, which libpq rejects.
pgrun() { DATABASE_URL=$(printf '%s' "$1" | sed -E 's/[?&]schema=[^&]*//; s/\?&/?/; s/\?$//') sh -c "$2"; }
# shellcheck source=../lib/pg-compare.sh
. "$here/scripts/lib/pg-compare.sh"

# Prisma, with both URLs explicit: the environment wins over any .env file, so this never reaches another database.
prisma_on() {
  local url=$1
  shift
  (cd apps/api && DATABASE_URL=$url MIGRATION_DATABASE_URL=$url pnpm exec prisma "$@")
}
migration_count() { q "$SUPER/$1" "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL"; }

# ---- 1. release's prisma tree ----
step "1. fetch release and extract its apps/api/prisma"
git fetch --no-tags --depth=1 origin release
release_sha=$(git rev-parse FETCH_HEAD)
mkdir "$WORK/release"
git archive FETCH_HEAD apps/api/prisma | tar -x -C "$WORK/release"
rel=$WORK/release/apps/api/prisma
[ -f "$rel/schema.prisma" ] && [ -d "$rel/migrations" ] || fail "release $release_sha has no apps/api/prisma/schema.prisma or migrations/"
nrel=$(find "$rel/migrations" -mindepth 2 -maxdepth 2 -name migration.sql | wc -l | tr -d ' ')
[ "$nrel" -gt 0 ] || fail "release $release_sha has no migrations"
pass "release $release_sha: $nrel migrations, newest $(ls "$rel/migrations" | grep -v '\.toml$' | sort | tail -1)"

# ---- 2. byte-identical ----
step "2. every release migration file is byte-identical at HEAD"
git ls-tree -r FETCH_HEAD -- apps/api/prisma/migrations | LC_ALL=C sort >"$WORK/tree.release"
git ls-tree -r HEAD -- apps/api/prisma/migrations | LC_ALL=C sort >"$WORK/tree.head"
[ -s "$WORK/tree.release" ] || fail "git ls-tree listed no release migration files"
# comm runs on its own, not inside the if, so a comm that fails (unsorted input, a read error) fails the step.
LC_ALL=C comm -23 "$WORK/tree.release" "$WORK/tree.head" >"$WORK/tree.changed"
if [ -s "$WORK/tree.changed" ]; then
  sed 's/^/      /' "$WORK/tree.changed" >&2
  fail "these release migration files are missing or different at HEAD (mode, blob, path). A shipped migration is never edited: fix forward with a new one (D-141)"
fi
pass "$(wc -l <"$WORK/tree.release" | tr -d ' ') files (blob ids equal)"

# ---- 3. release's migrations ----
step "3. migrate deploy release's migrations to $UP (this checkout's Prisma CLI, as raseed_owner)"
prisma_on "$OWNER/$UP?schema=public" migrate deploy --schema "$rel/schema.prisma"
[ "$(migration_count "$UP")" = "$nrel" ] || fail "$UP has $(migration_count "$UP") applied migrations, expected $nrel"
pass "$nrel release migrations applied"

# ---- 4. the fixture ----
step "4. load release-fixture.sql as raseed_owner"
fixture=apps/api/test/fixtures/upgrade/release-fixture.sql
pgrun "$OWNER/$UP" 'psql "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -1 -f -' <"$fixture"
# The content rule (M18-f step 4): a row in every table a migration since release alters, backfills or constrains.
# Keep this list and the fixture's header list in step.
for t in plans plan_prices companies subscriptions users projects categories items movements item_balances ledger_checkpoints \
  transfers transfer_lines edit_requests project_list_entries plan_lines project_item_settings assets asset_assignments \
  field_definitions import_jobs sync_commands invoices payments payment_attempts payment_events platform_admins \
  password_reset_tokens email_verification_tokens rate_limit_buckets audit_logs platform_audit_logs user_mfa \
  billing_notices payment_attempt_outcomes terms_versions terms_acceptances terms_banner_states terms_email_sends \
  payment_refunds company_activity_weeks company_milestones provider_subscriptions provider_transactions \
  provider_adjustments; do
  # q puts the SQL inside double quotes for sh -c, so no double-quoted identifiers here (every name is lower case).
  n=$(q "$SUPER/$UP" "SELECT count(*) FROM public.$t")
  [ "$n" -gt 0 ] || fail "the fixture left $t empty"
done
[ "$(q "$SUPER/$UP" "SELECT count(*) FROM companies")" = 2 ] || fail "the fixture must hold exactly two companies"
[ "$(q "$SUPER/$UP" "SELECT count(*) FROM subscriptions WHERE status IN ('READ_ONLY', 'CANCELLED')")" -ge 1 ] \
  || fail "the fixture must hold a READ_ONLY or CANCELLED subscription"
pass "every listed table has rows; 2 companies, one CANCELLED"

# ---- 5. this checkout's migrations and seed ----
nhead=$(find apps/api/prisma/migrations -mindepth 2 -maxdepth 2 -name migration.sql | wc -l | tr -d ' ')
seed_on() { (cd apps/api && DATABASE_URL=$1 MIGRATION_DATABASE_URL=$1 pnpm exec tsx prisma/seed.ts); }

step "5a. migrate deploy HEAD on the upgraded $UP, seed, check the fixture rows"
prisma_on "$OWNER/$UP?schema=public" migrate deploy
seed_on "$OWNER/$UP?schema=public"
[ "$(migration_count "$UP")" = "$nhead" ] || fail "$UP has $(migration_count "$UP") applied migrations, expected $nhead"
pgrun "$SUPER/$UP" 'psql "$DATABASE_URL" -X -q -f -' <apps/api/test/fixtures/upgrade/release-fixture-check.sql
pass "$((nhead - nrel)) migrations on top of release's $nrel; the fixture rows came through"

step "5b. migrate deploy HEAD on the empty $FRESH, seed"
prisma_on "$OWNER/$FRESH?schema=public" migrate deploy
seed_on "$OWNER/$FRESH?schema=public"
[ "$(migration_count "$FRESH")" = "$nhead" ] || fail "$FRESH has $(migration_count "$FRESH") applied migrations, expected $nhead"
pass "$nhead migrations"

# ---- 6. upgraded = fresh ----
step "6a. prisma migrate diff: upgraded $UP against fresh $FRESH"
set +e
prisma_on "$SUPER/$UP?schema=public" migrate diff --from-url "$SUPER/$UP?schema=public" --to-url "$SUPER/$FRESH?schema=public" \
  --script --exit-code >"$WORK/updiff.sql"
rc=$?
set -e
case $rc in
  0) pass "no difference" ;;
  2) sed 's/^/      /' "$WORK/updiff.sql" >&2; fail "the upgraded schema differs from a fresh deploy (the SQL above turns upgraded into fresh)" ;;
  *) fail "prisma migrate diff exited $rc" ;;
esac

step "6b. schema_snapshot: upgraded $UP against fresh $FRESH (policies, grants, triggers, functions)"
schema_snapshot "$SUPER/$FRESH" >"$WORK/schema.fresh"
schema_snapshot "$SUPER/$UP" >"$WORK/schema.upgraded"
[ -s "$WORK/schema.fresh" ] || fail "the fresh snapshot is empty"
[ -s "$WORK/schema.upgraded" ] || fail "the upgraded snapshot is empty"
grep -q '^policy|' "$WORK/schema.fresh" || fail "the fresh snapshot lists no policy (is the query reading the right database?)"
if ! diff -u --label fresh --label upgraded "$WORK/schema.fresh" "$WORK/schema.upgraded" >"$WORK/schema.diff"; then
  sed 's/^/      /' "$WORK/schema.diff" >&2
  fail "the upgraded schema differs from a fresh deploy ($(grep -c '^[-+][a-z]' "$WORK/schema.diff") lines; - fresh, + upgraded)"
fi
pass "equal: $(wc -l <"$WORK/schema.fresh" | tr -d ' ') lines"

# ---- 7. drift ----
step "7. drift: the migrations (as built in $FRESH) against schema.prisma"
prisma_on "$SUPER/$FRESH?schema=public" migrate diff --from-url "$SUPER/$FRESH?schema=public" \
  --to-schema-datamodel prisma/schema.prisma --script >"$WORK/drift.sql"
node scripts/ci/check-drift.mjs "$WORK/drift.sql" scripts/ci/drift-allow.txt

step "PASS: release $release_sha upgrades to HEAD ($nrel + $((nhead - nrel)) migrations)"
