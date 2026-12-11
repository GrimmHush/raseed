-- Provision raseed_backup, the read-only login the nightly offsite backup job (docker/ops/backup.sh)
-- dumps the database as (M9). Run it as the bootstrap superuser (Railway: `postgres`), connected to the
-- app's database, AFTER docker/provision-roles.sql (it names raseed_owner):
--
--   psql "$SUPERUSER_URL" -v ON_ERROR_STOP=1 -v backup_password="$BACKUP_PW" \
--     -f docker/provision-backup-role.sql
--
-- Why BYPASSRLS: every tenant table has FORCE ROW LEVEL SECURITY, and pg_dump runs with
-- row_security = off, which makes a role subject to RLS fail on the first tenant table (and with RLS on
-- it would see zero tenant rows). A complete dump therefore needs a superuser or a BYPASSRLS role.
-- raseed_backup takes the narrower one: BYPASSRLS but NOSUPERUSER, NOCREATEDB, NOCREATEROLE, a member of
-- nothing, owning nothing, and granted SELECT only, so it can read everything and change nothing. The
-- API's boot guard still refuses any BYPASSRLS role on DATABASE_URL, AUTH_DATABASE_URL and
-- PLATFORM_DATABASE_URL, so this role can never serve app traffic.
--
-- Idempotent, in the style of provision-roles.sql: an existing role is left as it is (its password is
-- NOT changed; rotate with ALTER ROLE raseed_backup PASSWORD ...), and every grant can be repeated.
-- Generate the password with `openssl rand -hex 24` (hex keeps it safe inside a connection URL).
-- scripts/restore.sh runs this too, twice: before pg_restore, because a dump carries GRANTs to
-- raseed_backup (the role must exist), and after it, because GRANT ... ON ALL TABLES only reaches tables
-- that exist and the default privileges below do not cover tables pg_restore creates (it creates them as
-- the superuser and then ALTERs the owner), so a dump without raseed_backup grants would leave it unable
-- to read anything.

\set ON_ERROR_STOP on

-- A missing variable stops the script before anything is created (psql's \quit would exit 0).
\if :{?backup_password}
\else
  DO $$ BEGIN RAISE EXCEPTION 'provision-backup-role.sql: -v backup_password=... is required'; END $$;
\endif

SELECT format('CREATE ROLE raseed_backup WITH LOGIN PASSWORD %L NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE', :'backup_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'raseed_backup') \gexec

SELECT current_database() AS db \gset

GRANT CONNECT ON DATABASE :"db" TO raseed_backup;
GRANT USAGE ON SCHEMA public TO raseed_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO raseed_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO raseed_backup;
-- Tables and sequences that later migrations create (as raseed_owner) are readable too.
ALTER DEFAULT PRIVILEGES FOR ROLE raseed_owner IN SCHEMA public
  GRANT SELECT ON TABLES TO raseed_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed_owner IN SCHEMA public
  GRANT SELECT ON SEQUENCES TO raseed_backup;

\echo 'provision-backup-role.sql: raseed_backup is ready on' :"db"
