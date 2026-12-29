-- Fase 10e2: horários do ponto (plano em docs/plano-fase-10-modulos-adicionais.md).
-- CreateEnum
CREATE TYPE "TimeClockScheduleKind" AS ENUM ('FIXED', 'FLEXIBLE', 'EXEMPT');

-- CreateTable
CREATE TABLE "TimeClockSchedule" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "TimeClockScheduleKind" NOT NULL,
    "toleranceMinutes" INTEGER NOT NULL DEFAULT 5,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimeClockSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimeClockScheduleDay" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startMinute" INTEGER,
    "endMinute" INTEGER,
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "expectedMinutes" INTEGER NOT NULL,

    CONSTRAINT "TimeClockScheduleDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimeClockScheduleAssignment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "startsOn" DATE NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimeClockScheduleAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TimeClockSchedule_name_key" ON "TimeClockSchedule"("name");

-- CreateIndex
CREATE UNIQUE INDEX "TimeClockScheduleDay_scheduleId_weekday_key" ON "TimeClockScheduleDay"("scheduleId", "weekday");

-- CreateIndex
CREATE INDEX "TimeClockScheduleAssignment_scheduleId_idx" ON "TimeClockScheduleAssignment"("scheduleId");

-- CreateIndex
CREATE UNIQUE INDEX "TimeClockScheduleAssignment_userId_startsOn_key" ON "TimeClockScheduleAssignment"("userId", "startsOn");

-- AddForeignKey
ALTER TABLE "TimeClockScheduleDay" ADD CONSTRAINT "TimeClockScheduleDay_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "TimeClockSchedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeClockScheduleAssignment" ADD CONSTRAINT "TimeClockScheduleAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeClockScheduleAssignment" ADD CONSTRAINT "TimeClockScheduleAssignment_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "TimeClockSchedule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeClockScheduleAssignment" ADD CONSTRAINT "TimeClockScheduleAssignment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A tolerância e os dias de um horário (as regras do serviço repetem-se aqui).
ALTER TABLE "TimeClockSchedule" ADD CONSTRAINT "TimeClockSchedule_regras_check" CHECK (
  "toleranceMinutes" BETWEEN 0 AND 60 AND btrim("name") <> ''
);
ALTER TABLE "TimeClockScheduleDay" ADD CONSTRAINT "TimeClockScheduleDay_regras_check" CHECK (
  "weekday" BETWEEN 1 AND 7
  AND ("startMinute" IS NULL) = ("endMinute" IS NULL)
  AND ("startMinute" IS NULL OR ("startMinute" >= 0 AND "endMinute" <= 1440 AND "endMinute" > "startMinute"
       AND "expectedMinutes" = "endMinute" - "startMinute" - "breakMinutes"))
  AND "breakMinutes" >= 0
  AND "expectedMinutes" BETWEEN 1 AND 1440
);
