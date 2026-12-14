-- Rollback: forward-fix only. To undo, a new migration re-adds NOT NULL and the old defaults on the plans price columns (after copying each plan's current plan_prices row back into them), restores movements_value_rules from 20261215130000_m15_movement_value_trigger (rules 1-3), and drops the three indexes below.
-- M16 Task 1: the M15 carry-over (M15-CLOSEOUT "M16" bullets 1-4; D-117, D-120, D-129, D-132).
--
-- C2 (D-119): the migration pattern pins a UTC session first. Nothing below depends on it.
SET TIME ZONE 'UTC';

-- ---------------------------------------------------------------------------
-- 1. plans: the expand half of dropping the price columns (P-e, ruling M16-a). Prices live in plan_prices
-- (D-117) and every reader goes through PlanPricesService. The eight columns leave the Prisma Plan model here, so
-- this release's client neither reads nor writes them, and a plan the seed creates from now on has them NULL. They
-- are not dropped yet: the container this release replaces runs a Prisma client that names every column in its
-- SELECTs, so a DROP now would break it during the deploy. A later release drops them (the contract half).
-- ---------------------------------------------------------------------------
ALTER TABLE "plans"
  ALTER COLUMN "monthlyPriceKes" DROP NOT NULL,
  ALTER COLUMN "monthlyPriceKes" DROP DEFAULT,
  ALTER COLUMN "annualPriceKes" DROP NOT NULL,
  ALTER COLUMN "annualPriceKes" DROP DEFAULT,
  ALTER COLUMN "extraSeatPriceKes" DROP NOT NULL,
  ALTER COLUMN "extraSeatPriceKes" DROP DEFAULT,
  ALTER COLUMN "extraProjectPriceKes" DROP NOT NULL,
  ALTER COLUMN "extraProjectPriceKes" DROP DEFAULT,
  ALTER COLUMN "monthlyPriceUsd" DROP NOT NULL,
  ALTER COLUMN "monthlyPriceUsd" DROP DEFAULT,
  ALTER COLUMN "annualPriceUsd" DROP NOT NULL,
  ALTER COLUMN "annualPriceUsd" DROP DEFAULT,
  ALTER COLUMN "extraSeatPriceUsd" DROP NOT NULL,
  ALTER COLUMN "extraSeatPriceUsd" DROP DEFAULT,
  ALTER COLUMN "extraProjectPriceUsd" DROP NOT NULL,
  ALTER COLUMN "extraProjectPriceUsd" DROP DEFAULT;

-- ---------------------------------------------------------------------------
-- 2. movements_value_rules gains its fourth rule (D-132, deferred from M15): pricePending may go true -> false only
-- when the row ends with a unitPrice. MovementsService.setPrice, the only writer, always writes both together; the
-- rule is defence in depth against a future writer that clears the flag without a price. Rules 1-3 are unchanged
-- from 20261215130000_m15_movement_value_trigger. Rule 4 runs last, so a change rules 1-3 already refuse keeps its
-- message. The trigger itself (BEFORE UPDATE OF "voided", "pricePending", "unitPrice") is unchanged and already
-- fires on a pricePending write; CREATE OR REPLACE keeps it bound to this function. Same SQLSTATE (P0001) and
-- message style.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "movements_value_rules"() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER AS $$
BEGIN
  IF OLD."voided" AND NOT NEW."voided" THEN
    RAISE EXCEPTION 'movements."voided" cannot go from true to false: a void is never undone (C4)'
      USING ERRCODE = 'P0001';
  END IF;
  IF NOT OLD."pricePending" AND NEW."pricePending" THEN
    RAISE EXCEPTION 'movements."pricePending" cannot go back to true once a price is entered (C4)'
      USING ERRCODE = 'P0001';
  END IF;
  IF NEW."unitPrice" IS DISTINCT FROM OLD."unitPrice"
     AND NOT (OLD."pricePending" AND NOT NEW."pricePending" AND OLD."type" = 'RECEIPT' AND NOT OLD."voided") THEN
    RAISE EXCEPTION 'movements."unitPrice" changes only when a pending, unvoided receipt is priced (C4)'
      USING ERRCODE = 'P0001';
  END IF;
  IF OLD."pricePending" AND NOT NEW."pricePending" AND NEW."unitPrice" IS NULL THEN
    RAISE EXCEPTION 'movements."pricePending" goes from true to false only with a unitPrice (C4, D-132)'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Deferred indexes. Plain CREATE INDEX, not CONCURRENTLY: at pilot size these tables are small, so the write lock
-- is brief (as 20261213100000_m13_indexes; docs/OPERATIONS.md section 4 stays the rule once a table is large).
-- IF NOT EXISTS makes each a no-op where an operator already built it by hand. Each is in schema.prisma under
-- Prisma's default name, so `prisma migrate diff` has nothing to add.
--
-- The import_jobs reversedBy foreign key (companyId, reversedById) -> users is NoAction (D-132 "the reversedById
-- index", recorded there as movements.reversedById; the column is on import_jobs): without this, deleting a user
-- scans import_jobs.
CREATE INDEX IF NOT EXISTS "import_jobs_companyId_reversedById_idx" ON "import_jobs"("companyId", "reversedById");

-- D-129 keyset pages, each in its query's exact order. Assets page (name ASC, id ASC) inside RLS (companyId).
CREATE INDEX IF NOT EXISTS "assets_companyId_name_id_idx" ON "assets"("companyId", "name", "id");

-- Platform companies page (createdAt DESC, id ASC), cross-tenant. The mixed directions need the DESC in the index:
-- a plain (createdAt, id) btree cannot serve this order without a sort. Invoices need nothing new: they page on
-- number DESC within a company, which the existing unique (companyId, number) serves.
CREATE INDEX IF NOT EXISTS "companies_createdAt_id_idx" ON "companies"("createdAt" DESC, "id");
