-- D-036: built-in issue fields a company hides from the entry screen (presentation only).
-- companies carries table-level grants for raseed_app, so no column grant is needed.
ALTER TABLE "companies" ADD COLUMN "hiddenIssueFields" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "companies" ADD CONSTRAINT "companies_hidden_issue_fields_check"
  CHECK ("hiddenIssueFields" <@ ARRAY['block','floor','apartment','element','supervisor']::text[]);
