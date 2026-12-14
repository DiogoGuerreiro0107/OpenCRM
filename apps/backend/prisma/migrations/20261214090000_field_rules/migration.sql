-- Fase F1: regras dos campos (docs/plano-fase-f-campos-formulas.md).

-- CreateEnum
CREATE TYPE "FieldRuleRunStatus" AS ENUM ('RUNNING', 'DONE', 'FAILED', 'INTERRUPTED');

-- AlterTable
ALTER TABLE "CustomField" ADD COLUMN     "rules" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "FieldSetting" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "rules" JSONB NOT NULL DEFAULT '{}',
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FieldSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FieldRuleRun" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "customFieldId" TEXT,
    "status" "FieldRuleRunStatus" NOT NULL DEFAULT 'RUNNING',
    "total" INTEGER NOT NULL DEFAULT 0,
    "processed" INTEGER NOT NULL DEFAULT 0,
    "changed" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "startedById" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "FieldRuleRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FieldSetting_entityType_field_key" ON "FieldSetting"("entityType", "field");

-- CreateIndex
CREATE INDEX "FieldRuleRun_entityType_field_startedAt_idx" ON "FieldRuleRun"("entityType", "field", "startedAt");

-- AddForeignKey
ALTER TABLE "FieldSetting" ADD CONSTRAINT "FieldSetting_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldRuleRun" ADD CONSTRAINT "FieldRuleRun_customFieldId_fkey" FOREIGN KEY ("customFieldId") REFERENCES "CustomField"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldRuleRun" ADD CONSTRAINT "FieldRuleRun_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Regras: um objeto JSON (validado por tipo no backend).
ALTER TABLE "CustomField" ADD CONSTRAINT "CustomField_rules_check" CHECK (jsonb_typeof("rules") = 'object');
ALTER TABLE "FieldSetting" ADD CONSTRAINT "FieldSetting_rules_check" CHECK (jsonb_typeof("rules") = 'object');
ALTER TABLE "FieldSetting" ADD CONSTRAINT "FieldSetting_text_check" CHECK (
  length(btrim("entityType")) > 0 AND length("entityType") <= 64 AND length(btrim("field")) > 0 AND length("field") <= 100
);

-- Execuções de «aplicar aos registos existentes».
ALTER TABLE "FieldRuleRun" ADD CONSTRAINT "FieldRuleRun_text_check" CHECK (
  length(btrim("entityType")) > 0 AND length("entityType") <= 64 AND length(btrim("field")) > 0 AND length("field") <= 100
);
ALTER TABLE "FieldRuleRun" ADD CONSTRAINT "FieldRuleRun_counts_check" CHECK (
  "total" >= 0 AND "processed" >= 0 AND "changed" >= 0 AND "skipped" >= 0 AND "changed" + "skipped" <= "processed"
);
-- Acabada ⇔ tem data de fim; o motivo só nas que falharam ou foram interrompidas (e é obrigatório nelas).
ALTER TABLE "FieldRuleRun" ADD CONSTRAINT "FieldRuleRun_finished_check" CHECK (("status" = 'RUNNING') = ("finishedAt" IS NULL));
ALTER TABLE "FieldRuleRun" ADD CONSTRAINT "FieldRuleRun_error_check" CHECK (
  ("status" IN ('FAILED', 'INTERRUPTED')) = ("error" IS NOT NULL) AND ("error" IS NULL OR length("error") <= 500)
);
-- Um campo personalizado: `custom:<id>` com a ligação; um campo de base: sem ligação.
ALTER TABLE "FieldRuleRun" ADD CONSTRAINT "FieldRuleRun_custom_check" CHECK (
  ("customFieldId" IS NULL AND "field" NOT LIKE 'custom:%') OR ("customFieldId" IS NOT NULL AND "field" = 'custom:' || "customFieldId")
);
-- Só uma a correr por campo.
CREATE UNIQUE INDEX "FieldRuleRun_one_running" ON "FieldRuleRun"("entityType", "field") WHERE "status" = 'RUNNING';
