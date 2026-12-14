-- M15 Task 4 (C23, C24): an undone import is REVERSED.
--
-- Alone in its own migration on purpose, as 20261119210000_m3a_edit_request_kind_issue. PostgreSQL refuses to USE an
-- enum value added in the same transaction ("unsafe use of new value"), and the next migration's CHECKs compare
-- "status" with 'REVERSED'. Prisma runs each migration file as one implicit transaction, so the value must be
-- committed first.

-- AlterEnum
ALTER TYPE "ImportStatus" ADD VALUE 'REVERSED';
