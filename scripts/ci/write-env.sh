#!/usr/bin/env bash
# CI only: writes the .env the e2e and browser jobs of .github/workflows/ci.yml run with.
#
#   bash scripts/ci/write-env.sh <output file>
#
# The output path is required, so running this by accident never overwrites a workstation's own .env: CI passes .env.
#
# Every db:* script runs through `dotenv-cli -e ../../.env`, so CI needs the file to exist -- dotenv-cli errors on a
# missing one. .env.test is not written: only the db:*:test scripts read it and CI does not run them. This file is
# the single source of DB URLs and secrets; the jobs have no env block. Writing it here also means CI exercises the
# same code path developers use, rather than a parallel env-var-only path that could drift.
#
# Every value is a fixed CI placeholder for the job's throwaway service container, not a secret (the MFA keys are the
# dev/test values .env.example documents; .gitleaks.toml allowlists them in this file).
set -euo pipefail

[ "$#" -eq 1 ] || { echo "usage: bash scripts/ci/write-env.sh <output file>" >&2; exit 2; }

cat >"$1" <<'ENV'
NODE_ENV=test
PORT=3000
TRUST_PROXY=0
DATABASE_URL="postgresql://raseed_app:raseed_app_ci@localhost:5432/raseed_test?schema=public&connection_limit=10"
MIGRATION_DATABASE_URL="postgresql://raseed_owner:raseed_owner_ci@localhost:5432/raseed_test?schema=public"
AUTH_DATABASE_URL="postgresql://raseed_auth:raseed_auth_ci@localhost:5432/raseed_test?schema=public"
PLATFORM_DATABASE_URL="postgresql://raseed_platform:raseed_platform_ci@localhost:5432/raseed_test?schema=public"
ADMIN_DATABASE_URL="postgresql://raseed:raseed_ci@localhost:5432/raseed_test?schema=public"
TEST_DATABASE_URL="postgresql://raseed_app:raseed_app_ci@localhost:5432/raseed_test?schema=public&connection_limit=15"
TEST_MIGRATION_DATABASE_URL="postgresql://raseed_owner:raseed_owner_ci@localhost:5432/raseed_test?schema=public"
TEST_AUTH_DATABASE_URL="postgresql://raseed_auth:raseed_auth_ci@localhost:5432/raseed_test?schema=public"
TEST_PLATFORM_DATABASE_URL="postgresql://raseed_platform:raseed_platform_ci@localhost:5432/raseed_test?schema=public"
TEST_ADMIN_DATABASE_URL="postgresql://raseed:raseed_ci@localhost:5432/raseed_test?schema=public"
JWT_ACCESS_SECRET=ci-access-secret-0123456789abcdefghijklmn
JWT_REFRESH_SECRET=ci-refresh-secret-0123456789abcdefghijkl
PLATFORM_JWT_SECRET=ci-platform-secret-0123456789abcdefghijk
PLATFORM_MFA_KEY=cmFzZWVkLWRldi1vbmx5LW1mYS1rZXktMDAwMDAwMDA=
TENANT_MFA_KEY=cmFzZWVkLWRldi1vbmx5LXRlbmFudC1tZmEta2V5LTA=
CORS_ORIGINS=http://localhost:5173
PUBLIC_WEB_URL=http://localhost:5173
MAIL_FROM=no-reply@raseed.local
PAYMENT_PROVIDER=fake
FAKE_PAYMENT_SECRET=ci-fake-payment-secret-0123456789abcdef
ENV
