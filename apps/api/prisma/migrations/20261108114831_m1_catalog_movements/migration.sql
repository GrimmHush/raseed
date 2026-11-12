-- CreateEnum
CREATE TYPE "MovementType" AS ENUM ('OPENING_BALANCE', 'RECEIPT', 'ISSUE', 'RETURN_FROM_SITE', 'RETURN_TO_SUPPLIER', 'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT', 'VOID');

-- CreateEnum
CREATE TYPE "MovementDirection" AS ENUM ('IN', 'OUT');

-- CreateEnum
CREATE TYPE "ReturnReason" AS ENUM ('EXCESS', 'DAMAGED', 'NOT_MATCHING_SPEC', 'OTHER');

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "backdateLimitDays" INTEGER NOT NULL DEFAULT 7;

-- CreateTable
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "nameEn" VARCHAR(120),
    "nameAr" VARCHAR(120),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "items" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "nameEn" VARCHAR(120),
    "nameAr" VARCHAR(120),
    "categoryId" UUID NOT NULL,
    "unit" VARCHAR(30) NOT NULL,
    "minQty" DECIMAL(18,3),
    "tracksExpiry" BOOLEAN NOT NULL DEFAULT false,
    "dimensions" VARCHAR(120),
    "pcsPerBox" DECIMAL(18,3),
    "m2PerBox" DECIMAL(18,3),
    "imageUrl" VARCHAR(2000),
    "notes" VARCHAR(2000),
    "customFields" JSONB,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "movements" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "type" "MovementType" NOT NULL,
    "direction" "MovementDirection" NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "unitPrice" DECIMAL(18,4),
    "pricePending" BOOLEAN NOT NULL DEFAULT false,
    "unitCost" DECIMAL(18,4),
    "totalValue" DECIMAL(18,2),
    "sourceUnitCost" DECIMAL(18,4),
    "sourceMovementId" UUID,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID NOT NULL,
    "docNo" VARCHAR(80),
    "supplier" VARCHAR(200),
    "block" VARCHAR(80),
    "floor" VARCHAR(80),
    "apartment" VARCHAR(80),
    "element" VARCHAR(80),
    "supervisor" VARCHAR(120),
    "expiryDate" DATE,
    "returnReason" "ReturnReason",
    "returnNote" VARCHAR(1000),
    "transferLineId" UUID,
    "voidsMovementId" UUID,
    "voided" BOOLEAN NOT NULL DEFAULT false,
    "clientCommandId" VARCHAR(64),
    "customFields" JSONB,

    CONSTRAINT "movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "item_balances" (
    "projectId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "avgCost" DECIMAL(18,4) NOT NULL,
    "value" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "item_balances_pkey" PRIMARY KEY ("projectId","itemId")
);

-- CreateIndex
CREATE UNIQUE INDEX "categories_companyId_nameEn_key" ON "categories"("companyId", "nameEn");

-- CreateIndex
CREATE UNIQUE INDEX "categories_companyId_nameAr_key" ON "categories"("companyId", "nameAr");

-- CreateIndex
CREATE INDEX "items_companyId_categoryId_idx" ON "items"("companyId", "categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "items_companyId_code_key" ON "items"("companyId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "movements_voidsMovementId_key" ON "movements"("voidsMovementId");

-- CreateIndex
CREATE UNIQUE INDEX "movements_clientCommandId_key" ON "movements"("clientCommandId");

-- CreateIndex
CREATE INDEX "movements_companyId_projectId_itemId_occurredAt_createdAt_i_idx" ON "movements"("companyId", "projectId", "itemId", "occurredAt", "createdAt", "id");

-- CreateIndex
CREATE INDEX "movements_companyId_projectId_pricePending_idx" ON "movements"("companyId", "projectId", "pricePending");

-- CreateIndex
CREATE INDEX "item_balances_companyId_idx" ON "item_balances"("companyId");

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "categories"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_voidsMovementId_fkey" FOREIGN KEY ("voidsMovementId") REFERENCES "movements"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_sourceMovementId_fkey" FOREIGN KEY ("sourceMovementId") REFERENCES "movements"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_balances" ADD CONSTRAINT "item_balances_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_balances" ADD CONSTRAINT "item_balances_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_balances" ADD CONSTRAINT "item_balances_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Row Level Security, following 20261107054430_m0_rls (HANDOVER section 13).
-- No auth_bootstrap policy on any of these: nothing pre-authentication touches
-- the catalog or the ledger.
-- ---------------------------------------------------------------------------

ALTER TABLE "categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "categories" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "categories"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

ALTER TABLE "items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "items" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "items"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

ALTER TABLE "movements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "movements" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "movements"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

ALTER TABLE "item_balances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "item_balances" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "item_balances"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- Grants. docker/init-db.sql declares default privileges for raseed_owner to
-- raseed_app only, so raseed_app is already covered on new tables and
-- raseed_auth receives nothing by default. The explicit grants below restate
-- what raseed_app is meant to hold, and the check at the end asserts the
-- raseed_auth side rather than assuming it (M0 ruling 70).
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON "categories", "items", "item_balances" TO "raseed_app";

-- Append-only ledger (HANDOVER 7.2): "Rows are never updated in place for
-- quantities or costs that users entered" -- corrections are a VOID row plus a
-- new movement.
--
-- The REVOKE is load-bearing and MUST come first. `ALTER DEFAULT PRIVILEGES`
-- in docker/init-db.sql already granted table-level UPDATE and DELETE on every
-- future table to raseed_app, and PostgreSQL grants are ADDITIVE: a
-- column-level GRANT layered on a table-level one restricts nothing. Without
-- these two lines the column list below is decoration and the append-only
-- guarantee reads as true while being false.
REVOKE UPDATE, DELETE ON "movements" FROM "raseed_app";
GRANT SELECT, INSERT ON "movements" TO "raseed_app";
-- qty, occurredAt, projectId and itemId cannot be rewritten by the application
-- role at all. unitPrice/pricePending: the late-price flow (7.3). voided: the
-- void flow (M2). unitCost/totalValue: replay owns them.
GRANT UPDATE ("unitCost", "totalValue", "unitPrice", "pricePending", "voided") ON "movements" TO "raseed_app";

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.role_table_grants
             WHERE grantee = 'raseed_auth' AND table_name IN ('categories','items','movements','item_balances')) THEN
    RAISE EXCEPTION 'raseed_auth must hold no privilege on the M1 tables';
  END IF;
END $$;
