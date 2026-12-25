-- Rollback: drop the column. The previous release neither reads nor writes it; storekeepers then lose only which answers they had already seen.
-- M34 (D-219): when the person who asked for a change saw the decision, so that the answer can be announced until then.
-- Expand-only. The default marks every request that exists now as seen (a constant default does not rewrite the table) and
-- is dropped at once; deciding a request clears the column.
SET TIME ZONE 'UTC';

ALTER TABLE "edit_requests" ADD COLUMN "decisionSeenAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "edit_requests" ALTER COLUMN "decisionSeenAt" DROP DEFAULT;

GRANT UPDATE ("decisionSeenAt") ON "edit_requests" TO "raseed_app";

-- The new column is updatable by raseed_app and granted to no other request role.
DO $$
BEGIN
  IF NOT has_column_privilege('raseed_app', 'edit_requests', 'decisionSeenAt', 'UPDATE')
     OR has_column_privilege('raseed_platform', 'edit_requests', 'decisionSeenAt', 'SELECT')
     OR has_column_privilege('raseed_auth', 'edit_requests', 'decisionSeenAt', 'SELECT') THEN
    RAISE EXCEPTION 'edit_requests.decisionSeenAt has unexpected privileges';
  END IF;
END $$;
