-- M15 Task 3 (C4, A3, D-120; and the plan_prices hardening, D-117): value rules on movements that the column grants
-- cannot express, and a server-stamped plan_prices."createdAt".
--
-- No Prisma schema change: triggers only, so `prisma migrate diff` has nothing to say about this file.
--
-- C2 (D-119): migrations compare TIMESTAMP(3) columns with now() (Task 1's backfills), which is only right in a UTC
-- session. The migration role's session is not trusted to be one, so this file pins it first. (Nothing below
-- depends on it; it is here as the pattern every later migration copies.)
SET TIME ZONE 'UTC';

-- ---------------------------------------------------------------------------
-- movements: raseed_app may UPDATE ("unitCost", "totalValue", "unitPrice", "pricePending", "voided",
-- "sourceUnitCost"), which says WHICH columns it may write but not to what. The application makes four UPDATEs
-- (A3): CorrectionsService.writeVoid (voided -> true), MovementsService.setPrice (a pending, unvoided RECEIPT gets its
-- unitPrice and pricePending -> false), ValuationService.recomputeOne (unitCost, totalValue) and
-- ValuationService.carryTransferCosts (sourceUnitCost). Import commit and undo only INSERT. This trigger refuses the
-- three value changes none of them makes:
--   1. un-voiding a row (voided true -> false);
--   2. setting pricePending back to true;
--   3. changing unitPrice other than by pricing a pending, unvoided RECEIPT (so a priced receipt is never re-priced,
--      and a voided one never priced).
-- It binds every role, the owner and a superuser included (a trigger is not a grant); session_replication_role =
-- replica would skip it, and only a superuser can set that. SECURITY INVOKER (the default, written out): it reads
-- nothing but OLD and NEW. Owned by the migration role, as every object here.
--
-- `UPDATE OF` the three columns: the replay's unitCost/totalValue writes, the hot path, do not fire it.
-- SQLSTATE P0001 (raise_exception), the message naming the column.
-- ---------------------------------------------------------------------------
CREATE FUNCTION "movements_value_rules"() RETURNS trigger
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
  RETURN NEW;
END $$;

CREATE TRIGGER "movements_value_rules"
  BEFORE UPDATE OF "voided", "pricePending", "unitPrice" ON "movements"
  FOR EACH ROW EXECUTE FUNCTION "movements_value_rules"();

-- ---------------------------------------------------------------------------
-- plan_prices."createdAt" (D-117 residual risk, controller ruling): a rise reaches a company created at or after the
-- row was written without that company's 30-day notice (pricing.ts companyEffectiveFrom), so a caller-supplied,
-- back-dated createdAt would skip every later company's notice. raseed_platform (the billing:set-price CLI) cannot
-- choose it: for any role that is not a member of the table's owner, the row's createdAt is the server's now().
--
-- A trigger, not a column-level INSERT grant without "createdAt": Prisma 6.1 names "createdAt" (@default(now())) in
-- every INSERT it writes, so the column grant would refuse the CLI's own insert. The owner (the migration role, the
-- seed, the runbook's SQL) and a superuser keep the column (test fixtures date rows on purpose); whoever holds the
-- owner URL can rewrite the row anyway (THREAT-MODEL §8). TIMESTAMPTZ, so the session zone does not enter.
-- ---------------------------------------------------------------------------
CREATE FUNCTION "plan_prices_created_now"() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER AS $$
BEGIN
  IF NOT pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
    NEW."createdAt" := now();
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "plan_prices_created_now"
  BEFORE INSERT ON "plan_prices"
  FOR EACH ROW EXECUTE FUNCTION "plan_prices_created_now"();
