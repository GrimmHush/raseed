-- M3a hardening: separate return notes on asset assignments, and plan lines unique regardless of
-- case (D-026, D-028).

-- AlterTable
ALTER TABLE "asset_assignments" ADD COLUMN     "returnNotes" VARCHAR(1000);

-- ---------------------------------------------------------------------------
-- A return writes its own notes; the issue's "notes" are never overwritten by it. The table-level
-- REVOKE in m3a_plans_assets_alerts already stands (and ALTER DEFAULT PRIVILEGES grants nothing
-- on a new column of an existing table), so a column GRANT is all that is needed.
-- ---------------------------------------------------------------------------
GRANT UPDATE ("returnNotes") ON "asset_assignments" TO "raseed_app";

-- ---------------------------------------------------------------------------
-- plan_lines_unique ignores case, as plan matching does (ruling M3a-R14): with a project's lists
-- empty, "Block A" and "block a" name one block, so they must be one plan line.
--
-- Existing case-duplicates would make the index build fail with a bare 23505. Name them first
-- and fail loudly instead; the whole file is one transaction, so nothing here is left half done.
-- The migration role owns the table but is NOBYPASSRLS, and FORCE ROW LEVEL SECURITY would hide
-- every row from it (no tenant is set), so FORCE is lifted for the check and restored at once,
-- inside the same transaction and under the ALTER's exclusive lock.
-- ---------------------------------------------------------------------------
ALTER TABLE "plan_lines" NO FORCE ROW LEVEL SECURITY;
DO $$
DECLARE
  offenders text;
BEGIN
  SELECT string_agg(
           format('project %s, item %s, values [%s]', d."projectId", d."itemId", d.spellings),
           '; ' ORDER BY d."projectId", d."itemId")
    INTO offenders
  FROM (
    SELECT p."projectId",
           p."itemId",
           string_agg(format('block=%L element=%L', p."block", p."element"), ' | ' ORDER BY p."block", p."element") AS spellings
    FROM "plan_lines" p
    GROUP BY p."projectId", p."itemId", lower(coalesce(p."block", '')), lower(coalesce(p."element", ''))
    HAVING count(*) > 1
  ) d;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'plan_lines has lines that differ only by case; merge them before deploying: %', offenders;
  END IF;
END $$;
ALTER TABLE "plan_lines" FORCE ROW LEVEL SECURITY;

-- Same name, so PlansService's PLAN_LINE_TAKEN translation and its comment still describe it.
DROP INDEX "plan_lines_unique";
CREATE UNIQUE INDEX "plan_lines_unique" ON "plan_lines"
  ("projectId", "itemId", lower(coalesce("block", '')), lower(coalesce("element", '')));
