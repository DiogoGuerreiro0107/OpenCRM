-- Fase 10h4 (docs/plano-fase-10-modulos-adicionais.md): o pedido de atendimento convertido em lead e em encomenda.
-- Uma de cada por pedido; apagar a lead ou o rascunho da encomenda desliga (o pedido pode voltar a converter-se). A lead
-- não é única: juntar leads duplicadas junta também os pedidos de onde vieram.

-- AlterTable
ALTER TABLE "ServiceRequest" ADD COLUMN     "leadId" TEXT,
ADD COLUMN     "orderId" TEXT;

-- CreateIndex
CREATE INDEX "ServiceRequest_leadId_idx" ON "ServiceRequest"("leadId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceRequest_orderId_key" ON "ServiceRequest"("orderId");

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "SalesOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;
