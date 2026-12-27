-- CreateEnum
CREATE TYPE "BillingDocumentKind" AS ENUM ('INVOICE', 'CREDIT_NOTE');

-- CreateEnum
CREATE TYPE "CustomerReturnStatus" AS ENUM ('REQUESTED', 'RECEIVED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "TimelineEntityType" ADD VALUE 'CUSTOMER_RETURN';

-- AlterTable
ALTER TABLE "BillingRequest" ADD COLUMN     "kind" "BillingDocumentKind" NOT NULL DEFAULT 'INVOICE',
ADD COLUMN     "returnId" TEXT,
ALTER COLUMN "orderId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "SalesOrderLine" ADD COLUMN     "returnedQuantity" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "CustomerReturn" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "orderId" TEXT NOT NULL,
    "status" "CustomerReturnStatus" NOT NULL DEFAULT 'REQUESTED',
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receivedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerReturnLine" (
    "id" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "orderLineId" TEXT NOT NULL,
    "quantity" DECIMAL(12,2) NOT NULL,
    "restock" BOOLEAN,

    CONSTRAINT "CustomerReturnLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomerReturn_number_key" ON "CustomerReturn"("number");

-- CreateIndex
CREATE INDEX "CustomerReturn_status_createdAt_idx" ON "CustomerReturn"("status", "createdAt");

-- CreateIndex
CREATE INDEX "CustomerReturn_createdAt_id_idx" ON "CustomerReturn"("createdAt", "id");

-- CreateIndex
CREATE INDEX "CustomerReturn_orderId_idx" ON "CustomerReturn"("orderId");

-- CreateIndex
CREATE INDEX "CustomerReturnLine_orderLineId_idx" ON "CustomerReturnLine"("orderLineId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerReturnLine_returnId_orderLineId_key" ON "CustomerReturnLine"("returnId", "orderLineId");

-- CreateIndex
CREATE UNIQUE INDEX "BillingRequest_returnId_key" ON "BillingRequest"("returnId");

-- AddForeignKey
ALTER TABLE "BillingRequest" ADD CONSTRAINT "BillingRequest_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "CustomerReturn"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerReturn" ADD CONSTRAINT "CustomerReturn_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "SalesOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerReturn" ADD CONSTRAINT "CustomerReturn_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerReturnLine" ADD CONSTRAINT "CustomerReturnLine_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "CustomerReturn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerReturnLine" ADD CONSTRAINT "CustomerReturnLine_orderLineId_fkey" FOREIGN KEY ("orderLineId") REFERENCES "SalesOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Fase 9j1 (docs/plano-fase-9-extras.md): regras que a base de dados garante.

-- Uma fatura é da encomenda (uma por encomenda); uma nota de crédito é da devolução (uma por devolução).
ALTER TABLE "BillingRequest" ADD CONSTRAINT "BillingRequest_alvo" CHECK (
  ("kind" = 'INVOICE' AND "orderId" IS NOT NULL AND "returnId" IS NULL)
  OR ("kind" = 'CREDIT_NOTE' AND "returnId" IS NOT NULL AND "orderId" IS NULL)
);

-- Nunca se devolve mais do que saiu (com dois pedidos ao mesmo tempo, um falha aqui).
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_devolvido"
  CHECK ("returnedQuantity" >= 0 AND "returnedQuantity" <= "shippedQuantity");

ALTER TABLE "CustomerReturnLine" ADD CONSTRAINT "CustomerReturnLine_quantidade" CHECK ("quantity" > 0);

ALTER TABLE "CustomerReturn" ADD CONSTRAINT "CustomerReturn_motivo" CHECK (btrim("reason") <> '');

-- As datas acompanham o estado.
ALTER TABLE "CustomerReturn" ADD CONSTRAINT "CustomerReturn_estado" CHECK (
  ("status" = 'REQUESTED' AND "receivedAt" IS NULL AND "cancelledAt" IS NULL)
  OR ("status" = 'RECEIVED' AND "receivedAt" IS NOT NULL AND "cancelledAt" IS NULL)
  OR ("status" = 'CANCELLED' AND "cancelledAt" IS NOT NULL AND "receivedAt" IS NULL AND "cancelReason" IS NOT NULL)
);
