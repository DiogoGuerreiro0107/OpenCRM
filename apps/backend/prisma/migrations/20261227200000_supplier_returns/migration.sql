-- CreateEnum
CREATE TYPE "SupplierReturnStatus" AS ENUM ('OPEN', 'SENT', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SupplierReturnKind" AS ENUM ('RETURN', 'REPAIR');

-- CreateEnum
CREATE TYPE "SupplierReturnOutcome" AS ENUM ('CREDITED', 'REPLACED', 'REPAIRED', 'REJECTED', 'WRITTEN_OFF');

-- AlterEnum
ALTER TYPE "StockMovementType" ADD VALUE 'SUPPLIER_RETURN';

-- AlterEnum
ALTER TYPE "TimelineEntityType" ADD VALUE 'SUPPLIER_RETURN';

-- AlterTable
ALTER TABLE "CustomerReturnLine" ADD COLUMN     "supplierQty" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "SupplierReturn" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "supplierId" TEXT NOT NULL,
    "kind" "SupplierReturnKind" NOT NULL DEFAULT 'RETURN',
    "status" "SupplierReturnStatus" NOT NULL DEFAULT 'OPEN',
    "reason" TEXT NOT NULL,
    "rmaNumber" TEXT,
    "notes" TEXT,
    "supplierDocument" TEXT,
    "sentAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierReturnLine" (
    "id" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "productId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(12,2) NOT NULL,
    "customerReturnLineId" TEXT,
    "outcome" "SupplierReturnOutcome",

    CONSTRAINT "SupplierReturnLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SupplierReturn_number_key" ON "SupplierReturn"("number");

-- CreateIndex
CREATE INDEX "SupplierReturn_status_createdAt_idx" ON "SupplierReturn"("status", "createdAt");

-- CreateIndex
CREATE INDEX "SupplierReturn_createdAt_id_idx" ON "SupplierReturn"("createdAt", "id");

-- CreateIndex
CREATE INDEX "SupplierReturn_supplierId_idx" ON "SupplierReturn"("supplierId");

-- CreateIndex
CREATE INDEX "SupplierReturnLine_returnId_position_idx" ON "SupplierReturnLine"("returnId", "position");

-- CreateIndex
CREATE INDEX "SupplierReturnLine_productId_idx" ON "SupplierReturnLine"("productId");

-- CreateIndex
CREATE INDEX "SupplierReturnLine_customerReturnLineId_idx" ON "SupplierReturnLine"("customerReturnLineId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierReturnLine_returnId_customerReturnLineId_key" ON "SupplierReturnLine"("returnId", "customerReturnLineId");

-- AddForeignKey
ALTER TABLE "SupplierReturn" ADD CONSTRAINT "SupplierReturn_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierReturn" ADD CONSTRAINT "SupplierReturn_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierReturnLine" ADD CONSTRAINT "SupplierReturnLine_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "SupplierReturn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierReturnLine" ADD CONSTRAINT "SupplierReturnLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierReturnLine" ADD CONSTRAINT "SupplierReturnLine_customerReturnLineId_fkey" FOREIGN KEY ("customerReturnLineId") REFERENCES "CustomerReturnLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Fase 9j2 (docs/plano-fase-9-extras.md): limites que a base de dados garante.

-- O sinal de cada tipo, sem nomear o tipo novo (um valor acrescentado a um enum não se usa na mesma transação):
-- entradas nunca negativas, saídas nunca positivas, os outros (acertos, peças, devoluções ao fornecedor) dos dois lados.
ALTER TABLE "StockMovement" DROP CONSTRAINT "StockMovement_sinal_do_tipo";
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_sinal_do_tipo" CHECK (
  "quantity" <> 0
  AND NOT ("type" IN ('INITIAL', 'PURCHASE_IN', 'RETURN') AND "quantity" < 0)
  AND NOT ("type" = 'SALE_OUT' AND "quantity" > 0)
);

-- O que segue para o fornecedor: entre 0 e a quantidade devolvida, e só das linhas que não voltaram ao stock.
ALTER TABLE "CustomerReturnLine" ADD CONSTRAINT "CustomerReturnLine_fornecedor" CHECK (
  "supplierQty" >= 0 AND "supplierQty" <= "quantity" AND ("supplierQty" = 0 OR "restock" = false)
);

ALTER TABLE "SupplierReturnLine" ADD CONSTRAINT "SupplierReturnLine_quantidade" CHECK ("quantity" > 0);

ALTER TABLE "SupplierReturn" ADD CONSTRAINT "SupplierReturn_motivo" CHECK (btrim("reason") <> '');

-- As datas acompanham o estado; cancelada só antes de enviar e com motivo.
ALTER TABLE "SupplierReturn" ADD CONSTRAINT "SupplierReturn_estado" CHECK (
  ("status" = 'OPEN' AND "sentAt" IS NULL AND "closedAt" IS NULL AND "cancelledAt" IS NULL)
  OR ("status" = 'SENT' AND "sentAt" IS NOT NULL AND "closedAt" IS NULL AND "cancelledAt" IS NULL)
  OR ("status" = 'CLOSED' AND "sentAt" IS NOT NULL AND "closedAt" IS NOT NULL AND "cancelledAt" IS NULL)
  OR ("status" = 'CANCELLED' AND "cancelledAt" IS NOT NULL AND "sentAt" IS NULL AND "closedAt" IS NULL AND btrim(coalesce("cancelReason", '')) <> '')
);
