-- CreateEnum
CREATE TYPE "RecurrenceFrequency" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "RecurrenceMode" AS ENUM ('AFTER_CLOSE', 'ON_SCHEDULE');

-- CreateEnum
CREATE TYPE "RecurrenceStatus" AS ENUM ('ACTIVE', 'STOPPED', 'FINISHED');

-- AlterTable
ALTER TABLE "WorkItem" ADD COLUMN     "occurrence" INTEGER,
ADD COLUMN     "recurrenceId" TEXT;

-- CreateTable
CREATE TABLE "TaskRecurrence" (
    "id" TEXT NOT NULL,
    "frequency" "RecurrenceFrequency" NOT NULL,
    "interval" INTEGER NOT NULL DEFAULT 1,
    "mode" "RecurrenceMode" NOT NULL,
    "leadDays" INTEGER NOT NULL DEFAULT 0,
    "endDate" DATE,
    "maxOccurrences" INTEGER,
    "status" "RecurrenceStatus" NOT NULL DEFAULT 'ACTIVE',
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "anchorDueAt" TIMESTAMP(3) NOT NULL,
    "nextStep" INTEGER NOT NULL DEFAULT 1,
    "nextDueAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskRecurrence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TaskRecurrence_status_mode_nextDueAt_idx" ON "TaskRecurrence"("status", "mode", "nextDueAt");

-- CreateIndex
CREATE UNIQUE INDEX "WorkItem_recurrenceId_occurrence_key" ON "WorkItem"("recurrenceId", "occurrence");

-- AddForeignKey
ALTER TABLE "WorkItem" ADD CONSTRAINT "WorkItem_recurrenceId_fkey" FOREIGN KEY ("recurrenceId") REFERENCES "TaskRecurrence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskRecurrence" ADD CONSTRAINT "TaskRecurrence_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Regras que o Prisma não exprime (Fase 9d).
-- A série: a cada 1 a 99; antecedência de 0 a 365 dias; no máximo um fim (data ou n.º de vezes, de 1 a 999).
ALTER TABLE "TaskRecurrence" ADD CONSTRAINT "TaskRecurrence_values_check" CHECK (
  "interval" BETWEEN 1 AND 99
  AND "leadDays" BETWEEN 0 AND 365
  AND ("maxOccurrences" IS NULL OR "maxOccurrences" BETWEEN 1 AND 999)
  AND ("endDate" IS NULL OR "maxOccurrences" IS NULL)
  AND "occurrences" >= 1
  AND "nextStep" >= 1);

-- A tarefa: série e n.º juntos (os dois ou nenhum), n.º a partir de 1.
ALTER TABLE "WorkItem" ADD CONSTRAINT "WorkItem_recurrence_check" CHECK (
  ("recurrenceId" IS NULL) = ("occurrence" IS NULL)
  AND ("occurrence" IS NULL OR "occurrence" >= 1));
