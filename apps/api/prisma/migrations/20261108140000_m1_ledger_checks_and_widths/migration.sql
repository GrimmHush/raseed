-- 1. Text columns widened to what the shared validation layer already accepts
-- (packages/shared createReceiptSchema / createIssueSchema): without this an
-- 81-character block passes validation and fails at the database with 22001.
-- Widening a varchar is metadata-only and keeps the column grants.
ALTER TABLE "movements" ALTER COLUMN "docNo" TYPE VARCHAR(100);
ALTER TABLE "movements" ALTER COLUMN "block" TYPE VARCHAR(100);
ALTER TABLE "movements" ALTER COLUMN "floor" TYPE VARCHAR(100);
ALTER TABLE "movements" ALTER COLUMN "apartment" TYPE VARCHAR(100);
ALTER TABLE "movements" ALTER COLUMN "element" TYPE VARCHAR(100);
ALTER TABLE "movements" ALTER COLUMN "supervisor" TYPE VARCHAR(200);

-- 2. Ledger invariants, enforced where history cannot be repaired. The app role
-- cannot UPDATE qty, so a non-positive row would have no repair path short of a
-- privileged migration, and would corrupt every avgCost and value after it.
-- Deliberately NO check on item_balances.qty: a negative balance is reachable
-- while replaying back-dated rows, and the valuation engine reports it
-- (negativeAt) rather than throwing; a constraint would turn that into a failed write.
ALTER TABLE "movements" ADD CONSTRAINT "movements_qty_positive" CHECK ("qty" > 0);
ALTER TABLE "movements" ADD CONSTRAINT "movements_unitPrice_non_negative" CHECK ("unitPrice" >= 0);
ALTER TABLE "movements" ADD CONSTRAINT "movements_unitCost_non_negative" CHECK ("unitCost" >= 0);

-- 3. HANDOVER 7.1: at least one of nameEn / nameAr. createItemSchema enforces it,
-- but updateItemSchema cannot (a partial update cannot see the stored names).
ALTER TABLE "items" ADD CONSTRAINT "items_has_a_name" CHECK ("nameEn" IS NOT NULL OR "nameAr" IS NOT NULL);
ALTER TABLE "categories" ADD CONSTRAINT "categories_has_a_name" CHECK ("nameEn" IS NOT NULL OR "nameAr" IS NOT NULL);

-- 4. Re-assert that raseed_auth holds nothing on the M1 tables, correctly this
-- time. The check in m1_catalog_movements read information_schema.role_table_grants,
-- which only shows grants whose grantor or grantee is a role the migrating user
-- belongs to, so a grant made by a superuser would have been invisible to it.
-- pg_class.relacl / pg_attribute.attacl through aclexplode() are role-independent
-- and also cover column-level grants.
DO $$
DECLARE
  offenders text;
BEGIN
  SELECT string_agg(DISTINCT holder, ', ') INTO offenders FROM (
    SELECT c.relname::text AS holder
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE n.nspname = 'public'
      AND c.relname IN ('categories', 'items', 'movements', 'item_balances')
      AND a.grantee = 'raseed_auth'::regrole
    UNION ALL
    SELECT c.relname::text || '.' || t.attname::text
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute t ON t.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE n.nspname = 'public'
      AND c.relname IN ('categories', 'items', 'movements', 'item_balances')
      AND a.grantee = 'raseed_auth'::regrole
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'raseed_auth must hold no privilege on the M1 tables, but holds one on: %', offenders;
  END IF;
END $$;
