-- Provision Raseed's four database roles on a NEW production or staging database (M7).
-- docker/init-db.sql stays the local-development version (published dev passwords, two databases);
-- this is its role section for ONE database, with every password passed in as a psql variable.
--
-- Run once, as the bootstrap superuser (Railway: `postgres`), connected to the app's database:
--
--   psql "$SUPERUSER_URL" -v ON_ERROR_STOP=1 \
--     -v owner_password="$OWNER_PW" -v app_password="$APP_PW" \
--     -v auth_password="$AUTH_PW" -v platform_password="$PLATFORM_PW" \
--     -f docker/provision-roles.sql
--
-- Idempotent: a role that already exists is left as it is (its password is NOT changed; use
-- ALTER ROLE ... PASSWORD for a rotation), and every grant below can be repeated. Generate each
-- password with `openssl rand -hex 24` (hex keeps it safe inside a connection URL).
-- See docs/DEPLOY-RAILWAY.md, and the comments in docker/init-db.sql for why each role exists.

\set ON_ERROR_STOP on

-- A missing variable stops the script (non-zero exit under ON_ERROR_STOP) before anything is created.
-- psql's quit takes no exit status (it would exit 0), so the refusal is a raised error.
\if :{?owner_password}
\else
  DO $$ BEGIN RAISE EXCEPTION 'provision-roles.sql: -v owner_password=... is required'; END $$;
\endif
\if :{?app_password}
\else
  DO $$ BEGIN RAISE EXCEPTION 'provision-roles.sql: -v app_password=... is required'; END $$;
\endif
\if :{?auth_password}
\else
  DO $$ BEGIN RAISE EXCEPTION 'provision-roles.sql: -v auth_password=... is required'; END $$;
\endif
\if :{?platform_password}
\else
  DO $$ BEGIN RAISE EXCEPTION 'provision-roles.sql: -v platform_password=... is required'; END $$;
\endif

-- The schema owner and migration role (MIGRATION_DATABASE_URL). Not a superuser and NOBYPASSRLS, so
-- FORCE ROW LEVEL SECURITY binds it as table owner. No CREATEDB here: that is for `prisma migrate dev`'s
-- shadow database, which never runs against a deployment.
SELECT format('CREATE ROLE raseed_owner WITH LOGIN PASSWORD %L NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE', :'owner_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'raseed_owner') \gexec

-- The app's login role (DATABASE_URL). Owns nothing, so it is subject to RLS.
SELECT format('CREATE ROLE raseed_app WITH LOGIN PASSWORD %L NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'raseed_app') \gexec

-- Pre-authentication lookups and signup (AUTH_DATABASE_URL); its reach is the auth_bootstrap policies.
SELECT format('CREATE ROLE raseed_auth WITH LOGIN PASSWORD %L NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE', :'auth_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'raseed_auth') \gexec

-- Platform administration and payment webhooks (PLATFORM_DATABASE_URL, D-055).
SELECT format('CREATE ROLE raseed_platform WITH LOGIN PASSWORD %L NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE', :'platform_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'raseed_platform') \gexec

-- M13-a: server-side backstops. runInTenant's transaction-local statement_timeout overrides these; they cover
-- anything that does not come through it. No lock_timeout (lock waits are bounded by the transaction timeout).
-- ALTER ROLE ... SET is idempotent (it overwrites), and applies to new sessions. KEEP IN STEP with docker/init-db.sql.
ALTER ROLE raseed_app SET statement_timeout = '30s';
ALTER ROLE raseed_auth SET statement_timeout = '10s';
ALTER ROLE raseed_platform SET statement_timeout = '120s';
ALTER ROLE raseed_app SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE raseed_auth SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE raseed_platform SET idle_in_transaction_session_timeout = '60s';

-- The database this session is connected to.
SELECT current_database() AS db \gset

ALTER SCHEMA public OWNER TO raseed_owner;
GRANT CONNECT ON DATABASE :"db" TO raseed_owner;
GRANT CONNECT ON DATABASE :"db" TO raseed_app;
GRANT CONNECT ON DATABASE :"db" TO raseed_auth;
GRANT CONNECT ON DATABASE :"db" TO raseed_platform;
GRANT USAGE ON SCHEMA public TO raseed_app;
GRANT USAGE ON SCHEMA public TO raseed_auth;
GRANT USAGE ON SCHEMA public TO raseed_platform;
-- Default privileges for raseed_app only. raseed_auth and raseed_platform deliberately get none: the
-- m0_rls and m6_platform_role migrations grant each exactly what it needs (see docker/init-db.sql).
ALTER DEFAULT PRIVILEGES FOR ROLE raseed_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO raseed_app;

\echo 'provision-roles.sql: raseed_owner, raseed_app, raseed_auth and raseed_platform are ready on' :"db"
