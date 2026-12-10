-- M8: extra projects on every plan (R1, R4) and USD reference prices (R6). Plan rows are reference
-- data; the release seed (prisma/seed.ts) sets the real values on every release. The USD columns
-- are backfilled here so they can be NOT NULL on a database that already has plan rows.

-- AlterEnum
ALTER TYPE "InvoiceKind" ADD VALUE 'EXTRA_PROJECT';

-- AlterTable
ALTER TABLE "plans" ADD COLUMN     "extraProjectPriceKes" INTEGER NOT NULL DEFAULT 5000,
ADD COLUMN     "monthlyPriceUsd" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "annualPriceUsd" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "extraSeatPriceUsd" INTEGER NOT NULL DEFAULT 15,
ADD COLUMN     "extraProjectPriceUsd" INTEGER NOT NULL DEFAULT 40;

UPDATE "plans" SET "monthlyPriceUsd" = 75,  "annualPriceUsd" = 750  WHERE "id" = 'BASIC';
UPDATE "plans" SET "monthlyPriceUsd" = 140, "annualPriceUsd" = 1400 WHERE "id" = 'PROFESSIONAL';
UPDATE "plans" SET "monthlyPriceUsd" = 230, "annualPriceUsd" = 2300, "maxProjects" = 5 WHERE "id" = 'ENTERPRISE';

ALTER TABLE "plans" ALTER COLUMN "monthlyPriceUsd" DROP DEFAULT,
ALTER COLUMN "annualPriceUsd" DROP DEFAULT;

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "extraProjects" INTEGER NOT NULL DEFAULT 0,
ADD CONSTRAINT "subscriptions_extraProjects_nonneg" CHECK ("extraProjects" >= 0);
