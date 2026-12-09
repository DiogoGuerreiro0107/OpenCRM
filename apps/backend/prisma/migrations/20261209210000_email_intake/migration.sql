-- CreateEnum
CREATE TYPE "EmailIntakeTarget" AS ENUM ('SERVICE_CASE', 'LEAD', 'TASK');

-- CreateEnum
CREATE TYPE "EmailIntakeStatus" AS ENUM ('PROCESSING', 'CREATED', 'REPLY', 'FAILED');

-- CreateTable
CREATE TABLE "EmailIntakeRule" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL,
    "accountId" TEXT,
    "recipient" TEXT,
    "subjectContains" TEXT,
    "knownSendersOnly" BOOLEAN NOT NULL DEFAULT false,
    "target" "EmailIntakeTarget" NOT NULL,
    "taskTypeId" TEXT,
    "assigneeId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailIntakeRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailIntake" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "ruleId" TEXT,
    "status" "EmailIntakeStatus" NOT NULL,
    "workItemId" TEXT,
    "leadId" TEXT,
    "actorId" TEXT NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailIntake_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmailIntakeRule_position_idx" ON "EmailIntakeRule"("position");

-- CreateIndex
CREATE UNIQUE INDEX "EmailIntake_messageId_key" ON "EmailIntake"("messageId");

-- CreateIndex
CREATE INDEX "EmailIntake_createdAt_id_idx" ON "EmailIntake"("createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "EmailIntake_status_createdAt_id_idx" ON "EmailIntake"("status", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "EmailIntake_workItemId_idx" ON "EmailIntake"("workItemId");

-- CreateIndex
CREATE INDEX "EmailIntake_leadId_idx" ON "EmailIntake"("leadId");

-- CreateIndex
CREATE INDEX "EmailIntake_ruleId_idx" ON "EmailIntake"("ruleId");

-- AddForeignKey
ALTER TABLE "EmailIntakeRule" ADD CONSTRAINT "EmailIntakeRule_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "EmailAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailIntakeRule" ADD CONSTRAINT "EmailIntakeRule_taskTypeId_fkey" FOREIGN KEY ("taskTypeId") REFERENCES "WorkItemType"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailIntakeRule" ADD CONSTRAINT "EmailIntakeRule_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailIntake" ADD CONSTRAINT "EmailIntake_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "EmailMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailIntake" ADD CONSTRAINT "EmailIntake_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "EmailIntakeRule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailIntake" ADD CONSTRAINT "EmailIntake_workItemId_fkey" FOREIGN KEY ("workItemId") REFERENCES "WorkItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailIntake" ADD CONSTRAINT "EmailIntake_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailIntake" ADD CONSTRAINT "EmailIntake_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Textos das regras (Fase 9f): nome de 1 a 100; destino em minúsculas; assunto de 1 a 100; o tipo só nas tarefas.
ALTER TABLE "EmailIntakeRule" ADD CONSTRAINT "EmailIntakeRule_name_check" CHECK (char_length("name") <= 100 AND btrim("name") <> '');
ALTER TABLE "EmailIntakeRule" ADD CONSTRAINT "EmailIntakeRule_recipient_check" CHECK ("recipient" IS NULL OR ("recipient" = lower(btrim("recipient")) AND "recipient" <> '' AND char_length("recipient") <= 254));
ALTER TABLE "EmailIntakeRule" ADD CONSTRAINT "EmailIntakeRule_subject_check" CHECK ("subjectContains" IS NULL OR (char_length("subjectContains") <= 100 AND btrim("subjectContains") <> ''));
ALTER TABLE "EmailIntakeRule" ADD CONSTRAINT "EmailIntakeRule_task_type_check" CHECK ("taskTypeId" IS NULL OR "target" = 'TASK');

-- Uma entrada junta-se a uma ficha só (tarefa ou lead); o motivo existe só nas que falharam.
ALTER TABLE "EmailIntake" ADD CONSTRAINT "EmailIntake_one_target_check" CHECK ("workItemId" IS NULL OR "leadId" IS NULL);
ALTER TABLE "EmailIntake" ADD CONSTRAINT "EmailIntake_error_check" CHECK (("status" = 'FAILED') = ("error" IS NOT NULL) AND ("error" IS NULL OR char_length("error") <= 500));
