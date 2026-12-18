-- M6 (D-055): creates the fourth login role, raseed_platform, on an EXISTING volume.
-- A fresh volume gets it from docker/init-db.sql; CI creates it in scripts/ci/create-roles.sh. Keep all three in step.
--
-- DEVELOPMENT VOLUMES ONLY. The password below is the published dev password, and the CONNECT grants
-- name only raseed_dev and raseed_test. Production does NOT run this file: there the role gets a real
-- password (CREATE ROLE ... PASSWORD, or ALTER ROLE raseed_platform PASSWORD '<secret>' if it already
-- exists) and CONNECT on the production database by its own name, as docs/OPERATIONS-M6.md describes.
--
-- Run once per database, as the bootstrap superuser `raseed` (ADMIN_DATABASE_URL), BEFORE
-- `db:deploy`: the m6_platform_role migration grants to this role and refuses to run without it.
-- The schema owner (raseed_owner) has NOCREATEROLE, so no migration can create a role.
--
--   docker exec -i raseed-postgres psql -U raseed -d raseed_dev  -v ON_ERROR_STOP=1 < docker/m6-platform-role.sql
--   docker exec -i raseed-postgres psql -U raseed -d raseed_test -v ON_ERROR_STOP=1 < docker/m6-platform-role.sql
--
-- Idempotent: the role is created only if missing, and the grants are no-ops when already held.
-- Roles are cluster-wide, but schema USAGE is per database -- hence one run per database.
--
-- NOBYPASSRLS. Its reach comes only from the explicit platform_directory policies and the
-- table-scoped grants in the migration. It is deliberately left out of ALTER DEFAULT
-- PRIVILEGES, so a table added later gives it nothing.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'raseed_platform') THEN
    CREATE ROLE raseed_platform WITH LOGIN PASSWORD 'raseed_platform_dev'
      NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_database WHERE datname = 'raseed_dev') THEN
    GRANT CONNECT ON DATABASE raseed_dev TO raseed_platform;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_database WHERE datname = 'raseed_test') THEN
    GRANT CONNECT ON DATABASE raseed_test TO raseed_platform;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO raseed_platform;
