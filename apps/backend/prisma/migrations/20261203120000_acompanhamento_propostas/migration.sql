-- Fase 8c (docs/plano-fase-8-propostas.md): tarefas ligadas à proposta e ocasião dos gatilhos agendados.

-- AlterTable
ALTER TABLE "WorkItem" ADD COLUMN "proposalId" TEXT;

-- AlterTable
ALTER TABLE "AutomationRun" ADD COLUMN "occasion" TEXT;

-- CreateIndex
CREATE INDEX "WorkItem_proposalId_idx" ON "WorkItem"("proposalId");

-- CreateIndex
CREATE INDEX "AutomationRun_ruleId_entityId_occasion_idx" ON "AutomationRun"("ruleId", "entityId", "occasion");

-- AddForeignKey
ALTER TABLE "WorkItem" ADD CONSTRAINT "WorkItem_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
