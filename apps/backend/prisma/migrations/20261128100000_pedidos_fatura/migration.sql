-- CreateEnum
CREATE TYPE "BillingRequestStatus" AS ENUM ('PENDING', 'SENDING', 'WAITING', 'UNKNOWN', 'ISSUED', 'FAILED');

-- CreateTable
CREATE TABLE "BillingRequest" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" "BillingRequestStatus" NOT NULL DEFAULT 'PENDING',
    "idempotencyKey" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "externalId" TEXT,
    "documentNumber" TEXT,
    "issuedAt" TIMESTAMP(3),
    "requestedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BillingRequest_orderId_key" ON "BillingRequest"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "BillingRequest_idempotencyKey_key" ON "BillingRequest"("idempotencyKey");

-- CreateIndex
CREATE INDEX "BillingRequest_status_nextAttemptAt_idx" ON "BillingRequest"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "BillingRequest_createdAt_id_idx" ON "BillingRequest"("createdAt", "id");

-- AddForeignKey
ALTER TABLE "BillingRequest" ADD CONSTRAINT "BillingRequest_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "SalesOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingRequest" ADD CONSTRAINT "BillingRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Fase 7a: tentativas nunca negativas; emitido tem sempre o número e o id externo.
ALTER TABLE "BillingRequest" ADD CONSTRAINT "BillingRequest_tentativas" CHECK ("attempts" >= 0);
ALTER TABLE "BillingRequest" ADD CONSTRAINT "BillingRequest_emitido" CHECK ("status" <> 'ISSUED' OR ("documentNumber" IS NOT NULL AND "externalId" IS NOT NULL AND "issuedAt" IS NOT NULL));
