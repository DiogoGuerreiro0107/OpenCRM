-- CreateEnum
CREATE TYPE "StockReconciliationStatus" AS ENUM ('RUNNING', 'OK', 'FAILED');

-- CreateEnum
CREATE TYPE "StockDifferenceKind" AS ENUM ('DIFFERENT', 'ONLY_IN_CRM', 'ONLY_IN_PROGRAM', 'NOT_TRACKED');

-- CreateTable
CREATE TABLE "StockReconciliation" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" "StockReconciliationStatus" NOT NULL DEFAULT 'RUNNING',
    "runningLock" TEXT,
    "trigger" TEXT NOT NULL,
    "requestedById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "programAsOf" TIMESTAMP(3),
    "source" TEXT,
    "error" TEXT,
    "programItems" INTEGER NOT NULL DEFAULT 0,
    "comparedProducts" INTEGER NOT NULL DEFAULT 0,
    "differences" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "StockReconciliation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockReconciliationLine" (
    "id" TEXT NOT NULL,
    "reconciliationId" TEXT NOT NULL,
    "productId" TEXT,
    "sku" TEXT NOT NULL,
    "name" TEXT,
    "kind" "StockDifferenceKind" NOT NULL,
    "crmQuantity" DECIMAL(12,2),
    "programQuantity" DECIMAL(12,2),
    "difference" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "StockReconciliationLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StockReconciliation_runningLock_key" ON "StockReconciliation"("runningLock");

-- CreateIndex
CREATE INDEX "StockReconciliation_startedAt_id_idx" ON "StockReconciliation"("startedAt", "id");

-- CreateIndex
CREATE INDEX "StockReconciliationLine_reconciliationId_sku_id_idx" ON "StockReconciliationLine"("reconciliationId", "sku", "id");

-- CreateIndex
CREATE INDEX "StockReconciliationLine_productId_idx" ON "StockReconciliationLine"("productId");

-- AddForeignKey
ALTER TABLE "StockReconciliation" ADD CONSTRAINT "StockReconciliation_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockReconciliationLine" ADD CONSTRAINT "StockReconciliationLine_reconciliationId_fkey" FOREIGN KEY ("reconciliationId") REFERENCES "StockReconciliation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockReconciliationLine" ADD CONSTRAINT "StockReconciliationLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Fase 7c: uma comparação de cada vez — o trinco (único) está preenchido só na que está a correr, e só com 'running'.
ALTER TABLE "StockReconciliation" ADD CONSTRAINT "StockReconciliation_trinco" CHECK (("status" = 'RUNNING') = ("runningLock" IS NOT NULL) AND ("runningLock" IS NULL OR "runningLock" = 'running'));
-- Acabada tem a hora do fim; os totais nunca são negativos; a origem é a tarefa ou alguém.
ALTER TABLE "StockReconciliation" ADD CONSTRAINT "StockReconciliation_fim" CHECK (("status" = 'RUNNING') = ("finishedAt" IS NULL));
ALTER TABLE "StockReconciliation" ADD CONSTRAINT "StockReconciliation_totais" CHECK ("programItems" >= 0 AND "comparedProducts" >= 0 AND "differences" >= 0);
ALTER TABLE "StockReconciliation" ADD CONSTRAINT "StockReconciliation_origem" CHECK ("trigger" IN ('manual', 'job'));
-- A diferença é programa − CRM (o que falta de um lado conta como 0).
ALTER TABLE "StockReconciliationLine" ADD CONSTRAINT "StockReconciliationLine_diferenca" CHECK ("difference" = COALESCE("programQuantity", 0) - COALESCE("crmQuantity", 0));
