-- The app's login role. Owns nothing, so FORCE ROW LEVEL SECURITY is not
-- required for policies to apply to it -- but we set FORCE on the tables
-- anyway (see Task 4) as defence in depth.
CREATE ROLE raseed_app WITH LOGIN PASSWORD 'raseed_app_dev' NOBYPASSRLS;

-- Used ONLY for pre-authentication lookups (login by identifier) and for
-- company creation at signup, where no tenant context can exist yet. It is
-- NOBYPASSRLS; its reach comes from the explicit auth_bootstrap policies in
-- the m0_rls migration, which cover companies/subscriptions/users only.
CREATE ROLE raseed_auth WITH LOGIN PASSWORD 'raseed_auth_dev' NOBYPASSRLS;

-- Dev database is created by POSTGRES_DB; the test database is not.
CREATE DATABASE raseed_test OWNER raseed;

\connect raseed_dev
GRANT CONNECT ON DATABASE raseed_dev TO raseed_app;
GRANT CONNECT ON DATABASE raseed_dev TO raseed_auth;
GRANT USAGE ON SCHEMA public TO raseed_app;
GRANT USAGE ON SCHEMA public TO raseed_auth;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO raseed_auth;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO raseed_auth;

\connect raseed_test
GRANT CONNECT ON DATABASE raseed_test TO raseed_app;
GRANT CONNECT ON DATABASE raseed_test TO raseed_auth;
GRANT USAGE ON SCHEMA public TO raseed_app;
GRANT USAGE ON SCHEMA public TO raseed_auth;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO raseed_auth;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO raseed_auth;
