-- options was left nullable (Prisma emits TEXT[] without NOT NULL); a NULL slips past the by-type CHECK
-- because cardinality(NULL) is NULL. Backfill, then close the door. The CHECKs stay as they are.
UPDATE "field_definitions" SET "options" = '{}' WHERE "options" IS NULL;
ALTER TABLE "field_definitions" ALTER COLUMN "options" SET DEFAULT '{}';
ALTER TABLE "field_definitions" ALTER COLUMN "options" SET NOT NULL;
