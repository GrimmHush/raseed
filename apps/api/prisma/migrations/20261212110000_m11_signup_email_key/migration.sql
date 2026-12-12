-- D-095: the signup email's identity key (packages/shared emailIdentityKey: lowercase, plus-tag dropped, Gmail
-- dots dropped and googlemail.com folded into gmail.com). UNIQUE, so address variants of one mailbox start one
-- trial; the constraint is the gate, which makes it race-safe. Written once by signup and never updated.
--
-- NO backfill (ruling in D-095): existing companies keep NULL, which UNIQUE allows any number of. Keying them
-- could collide (a production tenant's owner is a plus-address of another owner's mailbox) and fail the deploy.
--
-- Grants: companies carries table-level grants (raseed_auth SELECT, INSERT; raseed_app; raseed_platform SELECT;
-- raseed_backup SELECT ON ALL TABLES), so the new column needs no column grant. RLS is per row and unchanged.

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "signupEmailKey" VARCHAR(254);

-- CreateIndex
CREATE UNIQUE INDEX "companies_signupEmailKey_key" ON "companies"("signupEmailKey");
