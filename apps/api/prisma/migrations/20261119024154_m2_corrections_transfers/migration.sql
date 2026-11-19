-- M2: transfers, transfer lines and edit requests, plus the movement columns that
-- corrections and transfers write (reason, replacesMovementId, editRequestId) and a
-- real composite FK for movements.transferLineId. Every tenant reference is composite
-- on (companyId, id) (D-014); optional ones are ON DELETE NO ACTION, as in
-- 20261108130000_m1_tenant_composite_fks.

-- CreateEnum
CREATE TYPE "TransferStatus" AS ENUM ('DISPATCHED', 'RECEIVED', 'PARTIALLY_RECEIVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "EditRequestKind" AS ENUM ('VOID', 'CORRECT');

-- CreateEnum
CREATE TYPE "EditRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- AlterTable
ALTER TABLE "movements" ADD COLUMN     "editRequestId" UUID,
ADD COLUMN     "reason" VARCHAR(1000),
ADD COLUMN     "replacesMovementId" UUID;

-- CreateTable
CREATE TABLE "transfers" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "fromProjectId" UUID NOT NULL,
    "toProjectId" UUID NOT NULL,
    "status" "TransferStatus" NOT NULL DEFAULT 'DISPATCHED',
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "dispatchedById" UUID NOT NULL,
    "docNo" VARCHAR(100),
    "note" VARCHAR(1000),
    "receivedAt" TIMESTAMP(3),
    "receivedById" UUID,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" UUID,
    "cancelReason" VARCHAR(1000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transfer_lines" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "transferId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "sentQty" DECIMAL(18,3) NOT NULL,
    "receivedQty" DECIMAL(18,3),
    "unitCost" DECIMAL(18,4),

    CONSTRAINT "transfer_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "edit_requests" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "movementId" UUID NOT NULL,
    "kind" "EditRequestKind" NOT NULL,
    "status" "EditRequestStatus" NOT NULL DEFAULT 'PENDING',
    "proposed" JSONB,
    "reason" VARCHAR(1000) NOT NULL,
    "requestedById" UUID NOT NULL,
    "decidedById" UUID,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" VARCHAR(1000),
    "voidMovementId" UUID,
    "replacementMovementId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "edit_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "transfers_companyId_status_idx" ON "transfers"("companyId", "status");

-- CreateIndex
CREATE INDEX "transfers_companyId_toProjectId_status_idx" ON "transfers"("companyId", "toProjectId", "status");

-- CreateIndex
CREATE INDEX "transfers_companyId_fromProjectId_status_idx" ON "transfers"("companyId", "fromProjectId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "transfers_companyId_id_key" ON "transfers"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "transfer_lines_transferId_itemId_key" ON "transfer_lines"("transferId", "itemId");

-- CreateIndex
CREATE UNIQUE INDEX "transfer_lines_companyId_id_key" ON "transfer_lines"("companyId", "id");

-- CreateIndex
CREATE INDEX "edit_requests_companyId_status_createdAt_idx" ON "edit_requests"("companyId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "edit_requests_companyId_id_key" ON "edit_requests"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "movements_replacesMovementId_key" ON "movements"("replacesMovementId");

-- CreateIndex
CREATE INDEX "movements_companyId_sourceMovementId_idx" ON "movements"("companyId", "sourceMovementId");

-- CreateIndex
CREATE INDEX "movements_companyId_transferLineId_idx" ON "movements"("companyId", "transferLineId");

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_companyId_replacesMovementId_fkey" FOREIGN KEY ("companyId", "replacesMovementId") REFERENCES "movements"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_companyId_transferLineId_fkey" FOREIGN KEY ("companyId", "transferLineId") REFERENCES "transfer_lines"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_companyId_editRequestId_fkey" FOREIGN KEY ("companyId", "editRequestId") REFERENCES "edit_requests"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_companyId_fromProjectId_fkey" FOREIGN KEY ("companyId", "fromProjectId") REFERENCES "projects"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_companyId_toProjectId_fkey" FOREIGN KEY ("companyId", "toProjectId") REFERENCES "projects"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_companyId_dispatchedById_fkey" FOREIGN KEY ("companyId", "dispatchedById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_companyId_receivedById_fkey" FOREIGN KEY ("companyId", "receivedById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_companyId_cancelledById_fkey" FOREIGN KEY ("companyId", "cancelledById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_lines" ADD CONSTRAINT "transfer_lines_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_lines" ADD CONSTRAINT "transfer_lines_companyId_transferId_fkey" FOREIGN KEY ("companyId", "transferId") REFERENCES "transfers"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_lines" ADD CONSTRAINT "transfer_lines_companyId_itemId_fkey" FOREIGN KEY ("companyId", "itemId") REFERENCES "items"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edit_requests" ADD CONSTRAINT "edit_requests_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edit_requests" ADD CONSTRAINT "edit_requests_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "projects"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edit_requests" ADD CONSTRAINT "edit_requests_companyId_movementId_fkey" FOREIGN KEY ("companyId", "movementId") REFERENCES "movements"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edit_requests" ADD CONSTRAINT "edit_requests_companyId_requestedById_fkey" FOREIGN KEY ("companyId", "requestedById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edit_requests" ADD CONSTRAINT "edit_requests_companyId_decidedById_fkey" FOREIGN KEY ("companyId", "decidedById") REFERENCES "users"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edit_requests" ADD CONSTRAINT "edit_requests_companyId_voidMovementId_fkey" FOREIGN KEY ("companyId", "voidMovementId") REFERENCES "movements"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edit_requests" ADD CONSTRAINT "edit_requests_companyId_replacementMovementId_fkey" FOREIGN KEY ("companyId", "replacementMovementId") REFERENCES "movements"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Row Level Security, following 20261107054430_m0_rls (HANDOVER section 13).
-- No auth_bootstrap policy on any of these: nothing pre-authentication touches
-- transfers or edit requests.
-- ---------------------------------------------------------------------------

ALTER TABLE "transfers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "transfers" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "transfers"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

ALTER TABLE "transfer_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "transfer_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "transfer_lines"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

ALTER TABLE "edit_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "edit_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "edit_requests"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- ---------------------------------------------------------------------------
-- Grants. A transfer, its lines and an edit request are documents: who, from
-- where, what, how much was sent and why are fixed at insert. The app role may
-- move a document through its lifecycle (receipt, cancellation, decision) and
-- may never delete one -- a cancelled transfer or a rejected request stays on
-- record.
--
-- The REVOKE is load-bearing and MUST come first. `ALTER DEFAULT PRIVILEGES`
-- in docker/init-db.sql already granted table-level UPDATE and DELETE on every
-- future table to raseed_app, and PostgreSQL grants are ADDITIVE: a
-- column-level GRANT layered on a table-level one restricts nothing. Without
-- these lines the column lists below are decoration and the guarantee reads as
-- true while being false.
-- ---------------------------------------------------------------------------
REVOKE UPDATE, DELETE ON "transfers", "transfer_lines", "edit_requests" FROM "raseed_app";

GRANT SELECT, INSERT ON "transfers" TO "raseed_app";
GRANT UPDATE ("status", "receivedAt", "receivedById", "cancelledAt", "cancelledById", "cancelReason", "updatedAt")
  ON "transfers" TO "raseed_app";

GRANT SELECT, INSERT ON "transfer_lines" TO "raseed_app";
-- receivedQty: the receipt. unitCost: the source average, fixed at dispatch and
-- re-derived when a back-dated replay moves it.
GRANT UPDATE ("receivedQty", "unitCost") ON "transfer_lines" TO "raseed_app";

GRANT SELECT, INSERT ON "edit_requests" TO "raseed_app";
GRANT UPDATE ("status", "decidedById", "decidedAt", "decisionNote", "voidMovementId", "replacementMovementId", "updatedAt")
  ON "edit_requests" TO "raseed_app";

-- D-018: a TRANSFER_IN or RETURN_FROM_SITE enters at a cost established by
-- another movement; when a back-dated replay re-values that source, the entry
-- cost is re-derived. The five-column grant from m1_catalog_movements stays;
-- the new reason / replacesMovementId / editRequestId columns get no UPDATE
-- (movements still has no table-level UPDATE, so they inherit none).
GRANT UPDATE ("sourceUnitCost") ON "movements" TO "raseed_app";

-- ---------------------------------------------------------------------------
-- Invariants enforced where history cannot be repaired by the app role.
-- ---------------------------------------------------------------------------
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_distinct_projects"
  CHECK ("fromProjectId" <> "toProjectId");
ALTER TABLE "transfer_lines" ADD CONSTRAINT "transfer_lines_sent_positive"
  CHECK ("sentQty" > 0);
ALTER TABLE "transfer_lines" ADD CONSTRAINT "transfer_lines_received_range"
  CHECK ("receivedQty" IS NULL OR ("receivedQty" >= 0 AND "receivedQty" <= "sentQty"));
-- No existing row violates this: no M1 flow writes ADJUSTMENT or VOID (checked
-- against the dev database before this migration: zero such rows).
ALTER TABLE "movements" ADD CONSTRAINT "movements_reason_required"
  CHECK ("type" NOT IN ('ADJUSTMENT', 'VOID') OR "reason" IS NOT NULL);

-- At most one open request per movement. Partial, so decided and cancelled
-- requests stay on record beside a new one. Prisma cannot express a partial
-- unique index, so it exists only here.
CREATE UNIQUE INDEX "edit_requests_one_pending" ON "edit_requests" ("movementId") WHERE "status" = 'PENDING';

-- ---------------------------------------------------------------------------
-- raseed_auth holds nothing on the new tables (or on movements, whose grants
-- changed above). Same role-independent aclexplode() form as
-- m1_ledger_checks_and_widths: table- and column-level ACLs both.
-- ---------------------------------------------------------------------------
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
      AND c.relname IN ('transfers', 'transfer_lines', 'edit_requests', 'movements')
      AND a.grantee = 'raseed_auth'::regrole
    UNION ALL
    SELECT c.relname::text || '.' || t.attname::text
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute t ON t.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE n.nspname = 'public'
      AND c.relname IN ('transfers', 'transfer_lines', 'edit_requests', 'movements')
      AND a.grantee = 'raseed_auth'::regrole
  ) x;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'raseed_auth must hold no privilege on the M2 tables, but holds one on: %', offenders;
  END IF;
END $$;
