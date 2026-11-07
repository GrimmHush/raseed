-- The app's login role. Owns nothing, so FORCE ROW LEVEL SECURITY is not
-- required for policies to apply to it -- but we set FORCE on the tables
-- anyway (see Task 4) as defence in depth.
CREATE ROLE raseed_app WITH LOGIN PASSWORD 'raseed_app_dev' NOBYPASSRLS;

-- Dev database is created by POSTGRES_DB; the test database is not.
CREATE DATABASE raseed_test OWNER raseed;

\connect raseed_dev
GRANT CONNECT ON DATABASE raseed_dev TO raseed_app;
GRANT USAGE ON SCHEMA public TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO raseed_app;

\connect raseed_test
GRANT CONNECT ON DATABASE raseed_test TO raseed_app;
GRANT USAGE ON SCHEMA public TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO raseed_app;
