-- M8 R7: the company currency, a display label (no conversion). Subscription billing stays KES.
-- Changing it is refused by the API once the company has movements; the CHECK keeps the set closed.

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "currency" VARCHAR(3) NOT NULL DEFAULT 'KES';

ALTER TABLE "companies" ADD CONSTRAINT "companies_currency_check" CHECK ("currency" IN ('KES','EGP','TRY','USD'));
