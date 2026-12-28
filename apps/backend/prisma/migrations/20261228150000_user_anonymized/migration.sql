-- Fase 10c1: colaborador anonimizado (nome e email substituídos, irreversível). Um anonimizado nunca volta a ficar ativo.
-- AlterTable
ALTER TABLE "User" ADD COLUMN     "anonymizedAt" TIMESTAMP(3);

ALTER TABLE "User" ADD CONSTRAINT "User_anonymized_inactive_check" CHECK ("anonymizedAt" IS NULL OR "active" = false);
