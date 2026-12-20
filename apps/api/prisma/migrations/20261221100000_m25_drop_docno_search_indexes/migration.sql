-- Rollback: recreate both with the CREATE INDEX statements of 20261219100000_m23b_docno_search (fix forward).
-- M25 Task 2 (D-195): under RLS, lower("docNo") LIKE is not an index condition (lower and textlike are not leakproof), so neither index serves the search.
DROP INDEX IF EXISTS "movements_companyId_docNo_search_idx";
DROP INDEX IF EXISTS "transfers_companyId_docNo_search_idx";
