-- Cross-tenant reference guard. Foreign keys are not subject to Row Level
-- Security, so a single-column FK lets a row in company A point at a project,
-- item, user, category or movement of company B. Each reference below becomes a
-- composite (companyId, id) FK, so the database itself refuses it (HANDOVER 13,
-- defence in depth). Covers the M1 tables and the M0 users.homeProjectId.
--
-- Optional references (homeProjectId, voidsMovementId, sourceMovementId) use the
-- default MATCH SIMPLE: a NULL reference skips the check. They are ON DELETE
-- NO ACTION, not SET NULL, because SET NULL would also null the NOT NULL companyId.
-- Projects are archived rather than deleted, so users.homeProjectId losing its
-- old SET NULL behaviour has no live caller.
--
-- Also: items.pcsPerBox becomes an integer, matching the shared validation
-- (a fractional piece count has no meaning). No M1 rows exist yet, so the cast
-- loses nothing.

-- DropForeignKey
ALTER TABLE "item_balances" DROP CONSTRAINT "item_balances_itemId_fkey";

-- DropForeignKey
ALTER TABLE "item_balances" DROP CONSTRAINT "item_balances_projectId_fkey";

-- DropForeignKey
ALTER TABLE "items" DROP CONSTRAINT "items_categoryId_fkey";

-- DropForeignKey
ALTER TABLE "movements" DROP CONSTRAINT "movements_createdById_fkey";

-- DropForeignKey
ALTER TABLE "movements" DROP CONSTRAINT "movements_itemId_fkey";

-- DropForeignKey
ALTER TABLE "movements" DROP CONSTRAINT "movements_projectId_fkey";

-- DropForeignKey
ALTER TABLE "movements" DROP CONSTRAINT "movements_sourceMovementId_fkey";

-- DropForeignKey
ALTER TABLE "movements" DROP CONSTRAINT "movements_voidsMovementId_fkey";

-- DropForeignKey
ALTER TABLE "users" DROP CONSTRAINT "users_homeProjectId_fkey";

-- AlterTable
ALTER TABLE "items" ALTER COLUMN "pcsPerBox" SET DATA TYPE INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "categories_companyId_id_key" ON "categories"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "items_companyId_id_key" ON "items"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "movements_companyId_id_key" ON "movements"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "projects_companyId_id_key" ON "projects"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "users_companyId_id_key" ON "users"("companyId", "id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_companyId_homeProjectId_fkey" FOREIGN KEY ("companyId", "homeProjectId") REFERENCES "projects"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_companyId_categoryId_fkey" FOREIGN KEY ("companyId", "categoryId") REFERENCES "categories"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "projects"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_companyId_itemId_fkey" FOREIGN KEY ("companyId", "itemId") REFERENCES "items"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_companyId_createdById_fkey" FOREIGN KEY ("companyId", "createdById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_companyId_voidsMovementId_fkey" FOREIGN KEY ("companyId", "voidsMovementId") REFERENCES "movements"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_companyId_sourceMovementId_fkey" FOREIGN KEY ("companyId", "sourceMovementId") REFERENCES "movements"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_balances" ADD CONSTRAINT "item_balances_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "projects"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_balances" ADD CONSTRAINT "item_balances_companyId_itemId_fkey" FOREIGN KEY ("companyId", "itemId") REFERENCES "items"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

