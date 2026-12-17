#!/usr/bin/env bash
# CI only: provisions the database roles on a GitHub Postgres service container, and prepares each named database.
#
#   PGPASSWORD=raseed_ci bash scripts/ci/create-roles.sh <database> [<database> ...]
#
# The compose init script does not run for a GitHub service container, so CI repeats it here. Keep in step with
# docker/init-db.sql. Used by the e2e, browser and upgrade jobs of .github/workflows/ci.yml ("Create database roles").
#
# Five roles, mirroring docker/init-db.sql. `raseed` is POSTGRES_USER and therefore a superuser, so it is used only to
# provision and for test fixtures -- never to serve requests, and never to own the schema, because a superuser
# bypasses RLS unconditionally and FORCE cannot reach it.
#
# Roles and their settings are cluster-wide, so they are created once (through the first database). The schema owner,
# the schema USAGE grants and the default privileges belong to ONE database each, so they are applied to every
# database named: the upgrade job builds two databases on one server and compares them.
set -euo pipefail

[ "$#" -ge 1 ] || { echo "usage: bash scripts/ci/create-roles.sh <database> [<database> ...]" >&2; exit 2; }
PGHOST=${PGHOST:-localhost}
PGUSER=${PGUSER:-raseed}
export PGHOST PGUSER

psql -d "$1" -v ON_ERROR_STOP=1 -X <<'SQL'
-- Owns the schema and runs migrations. NOT a superuser, so FORCE ROW
-- LEVEL SECURITY actually binds it. CREATEDB is required because
-- `prisma migrate dev` provisions a shadow database; it is neither
-- SUPERUSER nor BYPASSRLS, so it does not reintroduce the problem.
CREATE ROLE raseed_owner WITH LOGIN PASSWORD 'raseed_owner_ci' NOSUPERUSER NOBYPASSRLS CREATEDB NOCREATEROLE;
-- Serves application requests, under RLS.
CREATE ROLE raseed_app   WITH LOGIN PASSWORD 'raseed_app_ci'   NOBYPASSRLS;
-- Pre-authentication only: login's identifier lookup and signup's
-- company creation. Its reach comes from explicit grants in the
-- migration, NOT from default privileges -- see below.
CREATE ROLE raseed_auth  WITH LOGIN PASSWORD 'raseed_auth_ci'  NOBYPASSRLS;
-- Platform administration and payment webhooks (D-055): cross-tenant
-- reads of the billing tables through explicit platform_directory
-- policies. Like raseed_auth, its reach comes from the migration's
-- explicit grants, never from default privileges.
CREATE ROLE raseed_platform WITH LOGIN PASSWORD 'raseed_platform_ci' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;

-- M13-a: the role backstops of docker/init-db.sql (runInTenant's per-transaction
-- statement_timeout overrides them). Keep in step with that file.
ALTER ROLE raseed_app SET statement_timeout = '30s';
ALTER ROLE raseed_auth SET statement_timeout = '10s';
ALTER ROLE raseed_platform SET statement_timeout = '120s';
ALTER ROLE raseed_app SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE raseed_auth SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE raseed_platform SET idle_in_transaction_session_timeout = '60s';
SQL

for db in "$@"; do
  psql -d "$db" -v ON_ERROR_STOP=1 -X <<'SQL'
ALTER SCHEMA public OWNER TO raseed_owner;
GRANT USAGE ON SCHEMA public TO raseed_app, raseed_auth, raseed_platform;

-- FOR ROLE raseed_owner, because that is the role that will create the
-- tables. Declaring these for `raseed` would silently grant nothing.
-- raseed_app only: raseed_auth and raseed_platform deliberately receive
-- no default privileges, so a tenant table added in a later milestone
-- does not hand DML to a role that can see across tenants.
ALTER DEFAULT PRIVILEGES FOR ROLE raseed_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO raseed_app;
SQL
  echo "create-roles: $db ready"
done
