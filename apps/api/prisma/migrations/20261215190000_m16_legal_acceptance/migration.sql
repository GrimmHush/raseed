-- Rollback: forward-fix only. To undo, a new migration drops the three users columns below (no reader outside signup and its tests) and the platform_audit_logs_company_id_unapplied_resolved_idx index.
-- M16 Task 6 (owner ruling O2, Ruling M16-g, audit-15 L17): Terms of Service and Privacy Policy acceptance at signup,
-- switched off until counsel-reviewed text is published (LEGAL_VERSIONS in packages/shared/src/legal.ts is null).
--
-- C2 (D-119): the migration pattern pins a UTC session first. Nothing below depends on it.
SET TIME ZONE 'UTC';

-- ---------------------------------------------------------------------------
-- 1. users: the versions the signup owner accepted, and when (the company's createdAt). Nullable, no backfill: the
-- companies created before the switch have no record, and users a manager creates are covered by the company's
-- acceptance (M16-g), so their columns stay NULL too.
--
-- Grants. Signup inserts the owner's row as raseed_auth (AuthService.signup, cross-tenant call 1). raseed_auth's
-- INSERT on "users" is table-level: 20261107054430_m0_rls line 85 (GRANT SELECT, INSERT, UPDATE ON "companies",
-- "subscriptions", "users" TO "raseed_auth"), then 20261107170000_m0_auth_revoke_update line 5 took UPDATE back. No
-- migration since grants or revokes column privileges on "users" for raseed_auth, so the table-level INSERT covers
-- new columns; the DO block below fails the migration if that ever stops being true. raseed_app's table-level grants
-- on "users" cover them too.
-- ---------------------------------------------------------------------------
ALTER TABLE "users" ADD COLUMN "termsVersion" VARCHAR(40),
ADD COLUMN "termsAcceptedAt" TIMESTAMPTZ(3),
ADD COLUMN "privacyVersion" VARCHAR(40);

DO $$
BEGIN
  IF NOT (has_column_privilege('raseed_auth', 'public.users', 'termsVersion', 'INSERT')
      AND has_column_privilege('raseed_auth', 'public.users', 'termsAcceptedAt', 'INSERT')
      AND has_column_privilege('raseed_auth', 'public.users', 'privacyVersion', 'INSERT')) THEN
    RAISE EXCEPTION 'raseed_auth cannot INSERT users."termsVersion", "termsAcceptedAt" or "privacyVersion": signup would fail';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. The resolve-marker lookup (M16 Task 2 review). PlatformDirectoryService.listUnappliedResolutions reads one
-- company's PAYMENT_UNAPPLIED_RESOLVED rows (WHERE action = ... AND company_id = ...) on every company detail with an
-- unapplied payment and before each resolve; without this it scans the whole platform trail, which grows with every
-- sign-in and view. Partial, so it holds only the markers. In SQL only: Prisma 6.1 cannot model a partial index, so
-- schema.prisma carries a comment instead (as movements_companyId_occurredAt_issue_idx, 20261213100000_m13_indexes).
-- Plain CREATE INDEX, not CONCURRENTLY: the markers are few and the table small at pilot size (as m13_indexes).
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS "platform_audit_logs_company_id_unapplied_resolved_idx" ON "platform_audit_logs" ("company_id")
  WHERE "action" = 'PAYMENT_UNAPPLIED_RESOLVED';
