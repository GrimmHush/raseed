#!/usr/bin/env bash
# CI only: stops a throwaway Postgres service container from waiting for its disk (D-232).
#
#   PGPASSWORD=raseed_ci bash scripts/ci/fast-postgres.sh <database>
#
# The API suite empties every table before each test, and Postgres makes each of those safe against a power cut. Nothing
# in this database outlives the job, so that waiting buys nothing. What a query answers is the same. Never for a
# database anyone needs: after a crash it can be unreadable.
set -euo pipefail

[ "$#" -eq 1 ] || { echo "usage: bash scripts/ci/fast-postgres.sh <database>" >&2; exit 2; }
[ "${CI:-}" = true ] || { echo "fast-postgres: refused outside CI" >&2; exit 2; }

# Each ALTER SYSTEM on its own: it cannot run inside a transaction.
for setting in "fsync = off" "synchronous_commit = off" "full_page_writes = off"; do
  psql -h localhost -U raseed -d "$1" -v ON_ERROR_STOP=1 -X -q -c "ALTER SYSTEM SET $setting"
done
psql -h localhost -U raseed -d "$1" -v ON_ERROR_STOP=1 -X -q -c "SELECT pg_reload_conf()" >/dev/null
echo "fast-postgres: $1 no longer waits for its disk"
