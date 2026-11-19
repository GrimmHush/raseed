-- M3a: an over-plan issue held for a manager's approval is an edit request of kind ISSUE.
--
-- Alone in its own migration on purpose. PostgreSQL refuses to USE an enum value added in the
-- same transaction ("unsafe use of new value"), and the next migration's CHECK
-- edit_requests_issue_without_movement compares "kind" with 'ISSUE'. Prisma runs each migration
-- file as one implicit transaction, so the value must be committed first.

-- AlterEnum
ALTER TYPE "EditRequestKind" ADD VALUE 'ISSUE';
