-- Fase 10d2: limite de ausências em simultâneo por equipa (vazio = sem limite).
-- AlterTable
ALTER TABLE "LeavePolicy" ADD COLUMN     "maxAbsentPerTeam" INTEGER;

ALTER TABLE "LeavePolicy" ADD CONSTRAINT "LeavePolicy_limite_check" CHECK ("maxAbsentPerTeam" IS NULL OR "maxAbsentPerTeam" >= 1);
