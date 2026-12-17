-- Rollback: forward-fix only. To undo, a new migration restores 20261216120500_m17c_fixes's terms_versions_rules function (this one without the terms_versions_material_pending check); no table, grant or row changes.
-- M17c fix round 1 (Task 2 review M8): a material Terms version waiting for its date stays the latest until then. A minor
-- version published over it would take its place, and its banner and notice with it, before the material change took
-- effect. terms_versions_rules (20261216120500_m17c_fixes) gains that rule, under the same lock, as termsVersionProblems
-- holds it for the legal:publish CLI. Only the function body changes; the trigger already calls it.
--
-- C2 (D-119): the migration pattern pins a UTC session first. Nothing below depends on it.
SET TIME ZONE 'UTC';

CREATE OR REPLACE FUNCTION "terms_versions_rules"() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE
  label_day date;
  latest_version text;
  latest_effective timestamptz;
  pending_version text;
  pending_effective timestamptz;
BEGIN
  IF pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('terms_versions:publish'));
  BEGIN
    label_day := to_date(left(NEW."version", 10), 'YYYY-MM-DD');
  EXCEPTION WHEN others THEN
    label_day := NULL;
  END;
  IF label_day IS NULL OR to_char(label_day, 'YYYY-MM-DD') <> left(NEW."version", 10) THEN
    RAISE EXCEPTION 'new row for relation "terms_versions" violates check constraint "terms_versions_label_date": % is not a real date', NEW."version"
      USING ERRCODE = '23514', TABLE = 'terms_versions', CONSTRAINT = 'terms_versions_label_date';
  END IF;
  IF label_day > (NEW."publishedAt" AT TIME ZONE 'Africa/Nairobi')::date THEN
    RAISE EXCEPTION 'new row for relation "terms_versions" violates check constraint "terms_versions_label_date": % is dated after its publication day in Africa/Nairobi, %',
      NEW."version", (NEW."publishedAt" AT TIME ZONE 'Africa/Nairobi')::date
      USING ERRCODE = '23514', TABLE = 'terms_versions', CONSTRAINT = 'terms_versions_label_date';
  END IF;
  SELECT max("version" COLLATE "C"), max("effectiveAt") INTO latest_version, latest_effective FROM "terms_versions";
  IF latest_version IS NOT NULL AND NEW."version" COLLATE "C" <= latest_version COLLATE "C" THEN
    RAISE EXCEPTION 'new row for relation "terms_versions" violates check constraint "terms_versions_increasing": % is not later than the latest published version, %',
      NEW."version", latest_version
      USING ERRCODE = '23514', TABLE = 'terms_versions', CONSTRAINT = 'terms_versions_increasing';
  END IF;
  IF latest_effective IS NOT NULL AND NEW."effectiveAt" < latest_effective THEN
    RAISE EXCEPTION 'new row for relation "terms_versions" violates check constraint "terms_versions_not_before_latest": % takes effect before the latest published version, at %',
      NEW."version", latest_effective
      USING ERRCODE = '23514', TABLE = 'terms_versions', CONSTRAINT = 'terms_versions_not_before_latest';
  END IF;
  SELECT "version", "effectiveAt" INTO pending_version, pending_effective
    FROM "terms_versions" ORDER BY "version" COLLATE "C" DESC LIMIT 1;
  IF pending_version IS NOT NULL AND NOT NEW."isMaterial"
     AND (SELECT "isMaterial" FROM "terms_versions" WHERE "version" = pending_version)
     AND NEW."publishedAt" < pending_effective THEN
    RAISE EXCEPTION 'new row for relation "terms_versions" violates check constraint "terms_versions_material_pending": the material version % takes effect at %; until then only a material version can follow it',
      pending_version, pending_effective
      USING ERRCODE = '23514', TABLE = 'terms_versions', CONSTRAINT = 'terms_versions_material_pending';
  END IF;
  RETURN NEW;
END $$;
