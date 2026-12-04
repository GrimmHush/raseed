-- KEEP IN STEP with the "Create database roles" step in .github/workflows/ci.yml:
-- a GitHub service container does not run this script, so CI repeats it.

-- This script runs once, as the bootstrap superuser `raseed` (POSTGRES_USER).
-- After provisioning, `raseed` is for provisioning and test fixtures only --
-- never application traffic and never migrations (see ADMIN_DATABASE_URL).

-- The schema owner and migration role. NOT a superuser and NOBYPASSRLS, so
-- FORCE ROW LEVEL SECURITY binds it as table owner. CREATEDB is deliberate:
-- `prisma migrate dev` creates a shadow database. CREATEDB is neither
-- SUPERUSER nor BYPASSRLS, so it does not reintroduce a bypass.
CREATE ROLE raseed_owner WITH LOGIN PASSWORD 'raseed_owner_dev'
  NOSUPERUSER NOBYPASSRLS CREATEDB NOCREATEROLE;

-- The app's login role. Owns nothing, so it is subject to RLS regardless of
-- FORCE; the tables set FORCE as well (see the m0_rls migration).
CREATE ROLE raseed_app WITH LOGIN PASSWORD 'raseed_app_dev' NOBYPASSRLS;

-- Used ONLY for pre-authentication lookups (login by identifier) and for
-- company creation at signup, where no tenant context can exist yet. It is
-- NOBYPASSRLS; its reach comes from the explicit auth_bootstrap policies in
-- the m0_rls migration, which cover companies/subscriptions/users only.
CREATE ROLE raseed_auth WITH LOGIN PASSWORD 'raseed_auth_dev' NOBYPASSRLS;

-- Platform administration and payment webhooks (D-055): cross-tenant READS of
-- companies/subscriptions/invoices/payments/payment_attempts through explicit
-- platform_directory policies, plus the platform-global payment_events and
-- platform_admins. NOBYPASSRLS, no default privileges: the m6_platform_role
-- migration grants exactly what it needs. docker/m6-platform-role.sql creates it
-- on a volume that predates M6.
CREATE ROLE raseed_platform WITH LOGIN PASSWORD 'raseed_platform_dev'
  NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;

-- Dev database is created by POSTGRES_DB; the test database is not.
CREATE DATABASE raseed_test OWNER raseed;

\connect raseed_dev
ALTER SCHEMA public OWNER TO raseed_owner;
GRANT CONNECT ON DATABASE raseed_dev TO raseed_owner;
GRANT CONNECT ON DATABASE raseed_dev TO raseed_app;
GRANT CONNECT ON DATABASE raseed_dev TO raseed_auth;
GRANT CONNECT ON DATABASE raseed_dev TO raseed_platform;
GRANT USAGE ON SCHEMA public TO raseed_app;
GRANT USAGE ON SCHEMA public TO raseed_auth;
GRANT USAGE ON SCHEMA public TO raseed_platform;
-- Tables are created by raseed_owner, so default privileges are declared for it, and for raseed_app
-- only. raseed_auth and raseed_platform deliberately get NO default privileges, so a table added later
-- gives neither of them anything: raseed_auth is reachable by unauthenticated traffic, and the m0_rls
-- migration grants it exactly what the login/signup path needs; raseed_platform reads across tenants,
-- and the m6_platform_role migration grants it exactly what webhooks and the platform console need.
ALTER DEFAULT PRIVILEGES FOR ROLE raseed_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO raseed_app;

\connect raseed_test
ALTER SCHEMA public OWNER TO raseed_owner;
GRANT CONNECT ON DATABASE raseed_test TO raseed_owner;
GRANT CONNECT ON DATABASE raseed_test TO raseed_app;
GRANT CONNECT ON DATABASE raseed_test TO raseed_auth;
GRANT CONNECT ON DATABASE raseed_test TO raseed_platform;
GRANT USAGE ON SCHEMA public TO raseed_app;
GRANT USAGE ON SCHEMA public TO raseed_auth;
GRANT USAGE ON SCHEMA public TO raseed_platform;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO raseed_app;
