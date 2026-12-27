-- Fase 9h: aprovações das propostas e encomendas (docs/plano-fase-9-extras.md). Só acrescenta.

-- CreateEnum
CREATE TYPE "ApprovalEntity" AS ENUM ('PROPOSAL', 'ORDER');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "ApprovalPolicy" (
    "entityType" "ApprovalEntity" NOT NULL,
    "amountAbove" DECIMAL(14,2),
    "marginBelow" DECIMAL(5,2),
    "flagFieldId" TEXT,
    "selfApproval" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApprovalPolicy_pkey" PRIMARY KEY ("entityType")
);

-- CreateTable
CREATE TABLE "ApprovalRequest" (
    "id" TEXT NOT NULL,
    "entityType" "ApprovalEntity" NOT NULL,
    "proposalId" TEXT,
    "orderId" TEXT,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "pendingFor" TEXT,
    "reasons" JSONB NOT NULL DEFAULT '[]',
    "amount" DECIMAL(14,2) NOT NULL,
    "marginPct" DECIMAL(7,2),
    "fingerprint" TEXT NOT NULL,
    "requestNote" TEXT,
    "requestedById" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,

    CONSTRAINT "ApprovalRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalRequest_pendingFor_key" ON "ApprovalRequest"("pendingFor");

-- CreateIndex
CREATE INDEX "ApprovalRequest_status_requestedAt_id_idx" ON "ApprovalRequest"("status", "requestedAt", "id");

-- CreateIndex
CREATE INDEX "ApprovalRequest_proposalId_requestedAt_idx" ON "ApprovalRequest"("proposalId", "requestedAt");

-- CreateIndex
CREATE INDEX "ApprovalRequest_orderId_requestedAt_idx" ON "ApprovalRequest"("orderId", "requestedAt");

-- CreateIndex
CREATE INDEX "ApprovalRequest_requestedById_idx" ON "ApprovalRequest"("requestedById");

-- AddForeignKey
ALTER TABLE "ApprovalPolicy" ADD CONSTRAINT "ApprovalPolicy_flagFieldId_fkey" FOREIGN KEY ("flagFieldId") REFERENCES "CustomField"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "SalesOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Exatamente um registo, o do tipo.
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_registo" CHECK (
  ("entityType" = 'PROPOSAL' AND "proposalId" IS NOT NULL AND "orderId" IS NULL)
  OR ("entityType" = 'ORDER' AND "orderId" IS NOT NULL AND "proposalId" IS NULL)
);
-- O trinco do pendente: preenchido (com o id do registo) só enquanto está pendente.
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_pendente" CHECK (
  ("status" = 'PENDING') = ("pendingFor" IS NOT NULL)
  AND ("pendingFor" IS NULL OR "pendingFor" = COALESCE("proposalId", "orderId"))
);
-- Decidido (ou cancelado) com a data; pendente sem decisão; recusado com o motivo.
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_decisao" CHECK (
  ("status" = 'PENDING') = ("decidedAt" IS NULL)
  AND ("status" <> 'PENDING' OR "decidedById" IS NULL)
  AND ("status" <> 'REJECTED' OR length(btrim(coalesce("decisionNote", ''))) > 0)
);
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_valores" CHECK (
  "amount" >= 0 AND length("fingerprint") > 0 AND jsonb_typeof("reasons") = 'array'
);
-- A margem mínima só nas propostas (as encomendas não têm custos).
ALTER TABLE "ApprovalPolicy" ADD CONSTRAINT "ApprovalPolicy_valores" CHECK (
  ("amountAbove" IS NULL OR "amountAbove" >= 0)
  AND ("marginBelow" IS NULL OR ("entityType" = 'PROPOSAL' AND "marginBelow" <= 100 AND "marginBelow" >= -100))
);
