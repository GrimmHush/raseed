-- Rollback: drop the column. The previous release neither reads nor writes it; every code is then typed by hand again.
-- M37 (D-235): whether new items are given a code from their category. Expand-only: a constant default does not rewrite
-- the table. raseed_app's UPDATE on "companies" is table-level, so no grant is needed.
ALTER TABLE "companies" ADD COLUMN "autoItemCodes" BOOLEAN NOT NULL DEFAULT false;
