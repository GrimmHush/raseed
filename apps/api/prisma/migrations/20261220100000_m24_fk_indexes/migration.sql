-- Rollback: forward-fix only; a new migration runs DROP INDEX IF EXISTS on the 27 indexes below (nothing depends on them).
--
-- M24 (D-195): an index for every foreign key that had none. A foreign key counts as covered when a non-partial, valid
-- index has the key's columns as its leading columns (as a set), or, for a two-column tenant key that contains
-- "companyId", an index whose first column is the other column (a uuid is globally unique). The 27 below are the keys
-- that failed that rule; test/fk-indexes.e2e-spec.ts keeps the rule true for every later table.
--
-- Plain CREATE INDEX, not CONCURRENTLY: production movements held 1,983 rows and transfers 0 on 2026-12-19, so each
-- build is a fraction of a second. docs/OPERATIONS.md section 4 says to build by hand with CONCURRENTLY when a table is
-- large; none of these is.

CREATE INDEX IF NOT EXISTS "movements_companyId_itemId_idx" ON "movements" ("companyId", "itemId");
CREATE INDEX IF NOT EXISTS "item_balances_companyId_itemId_idx" ON "item_balances" ("companyId", "itemId");
CREATE INDEX IF NOT EXISTS "transfer_lines_companyId_itemId_idx" ON "transfer_lines" ("companyId", "itemId");
CREATE INDEX IF NOT EXISTS "plan_lines_companyId_itemId_idx" ON "plan_lines" ("companyId", "itemId");
CREATE INDEX IF NOT EXISTS "project_item_settings_companyId_itemId_idx" ON "project_item_settings" ("companyId", "itemId");
CREATE INDEX IF NOT EXISTS "import_jobs_companyId_projectId_idx" ON "import_jobs" ("companyId", "projectId");
CREATE INDEX IF NOT EXISTS "sync_commands_companyId_userId_idx" ON "sync_commands" ("companyId", "userId");
CREATE INDEX IF NOT EXISTS "payments_companyId_recordedById_idx" ON "payments" ("companyId", "recordedById");
CREATE INDEX IF NOT EXISTS "transfers_dispatchedById_idx" ON "transfers" ("dispatchedById");
CREATE INDEX IF NOT EXISTS "transfers_receivedById_idx" ON "transfers" ("receivedById");
CREATE INDEX IF NOT EXISTS "transfers_cancelledById_idx" ON "transfers" ("cancelledById");
CREATE INDEX IF NOT EXISTS "edit_requests_projectId_idx" ON "edit_requests" ("projectId");
CREATE INDEX IF NOT EXISTS "edit_requests_movementId_idx" ON "edit_requests" ("movementId");
CREATE INDEX IF NOT EXISTS "edit_requests_requestedById_idx" ON "edit_requests" ("requestedById");
CREATE INDEX IF NOT EXISTS "edit_requests_decidedById_idx" ON "edit_requests" ("decidedById");
CREATE INDEX IF NOT EXISTS "edit_requests_voidMovementId_idx" ON "edit_requests" ("voidMovementId");
CREATE INDEX IF NOT EXISTS "edit_requests_replacementMovementId_idx" ON "edit_requests" ("replacementMovementId");
CREATE INDEX IF NOT EXISTS "asset_assignments_issuedById_idx" ON "asset_assignments" ("issuedById");
CREATE INDEX IF NOT EXISTS "asset_assignments_returnedById_idx" ON "asset_assignments" ("returnedById");
CREATE INDEX IF NOT EXISTS "payment_attempt_outcomes_companyId_idx" ON "payment_attempt_outcomes" ("companyId");
CREATE INDEX IF NOT EXISTS "subscriptions_planId_idx" ON "subscriptions" ("planId");
CREATE INDEX IF NOT EXISTS "payments_platformAdminId_idx" ON "payments" ("platformAdminId");
CREATE INDEX IF NOT EXISTS "billing_notices_planPriceId_idx" ON "billing_notices" ("planPriceId");
CREATE INDEX IF NOT EXISTS "platform_audit_logs_platform_admin_id_idx" ON "platform_audit_logs" ("platform_admin_id");
CREATE INDEX IF NOT EXISTS "terms_acceptances_version_idx" ON "terms_acceptances" ("version");
CREATE INDEX IF NOT EXISTS "terms_banner_states_version_idx" ON "terms_banner_states" ("version");
CREATE INDEX IF NOT EXISTS "terms_email_sends_version_idx" ON "terms_email_sends" ("version");
