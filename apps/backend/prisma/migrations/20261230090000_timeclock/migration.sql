-- Fase 10e1: o ponto (registos, correções e a política). docs/plano-fase-10-modulos-adicionais.md

-- CreateEnum
CREATE TYPE "TimeClockKind" AS ENUM ('IN', 'BREAK_START', 'BREAK_END', 'OUT', 'MISSING_OUT');

-- CreateEnum
CREATE TYPE "TimeClockSource" AS ENUM ('WEB', 'CORRECTION', 'SYSTEM');

-- CreateEnum
CREATE TYPE "TimeClockCorrectionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "TimeClockPolicy" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "maxShiftHours" INTEGER NOT NULL DEFAULT 16,
    "correctionMaxDays" INTEGER DEFAULT 31,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimeClockPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimeClockEntry" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "TimeClockKind" NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "source" "TimeClockSource" NOT NULL,
    "correctionId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimeClockEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimeClockCorrection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "replacesEntryId" TEXT,
    "newKind" "TimeClockKind",
    "newAt" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "status" "TimeClockCorrectionStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimeClockCorrection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TimeClockEntry_correctionId_key" ON "TimeClockEntry"("correctionId");

-- CreateIndex
CREATE INDEX "TimeClockEntry_userId_at_idx" ON "TimeClockEntry"("userId", "at");

-- CreateIndex
CREATE INDEX "TimeClockCorrection_userId_status_idx" ON "TimeClockCorrection"("userId", "status");

-- CreateIndex
CREATE INDEX "TimeClockCorrection_status_createdAt_idx" ON "TimeClockCorrection"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "TimeClockEntry" ADD CONSTRAINT "TimeClockEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeClockEntry" ADD CONSTRAINT "TimeClockEntry_correctionId_fkey" FOREIGN KEY ("correctionId") REFERENCES "TimeClockCorrection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeClockEntry" ADD CONSTRAINT "TimeClockEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeClockCorrection" ADD CONSTRAINT "TimeClockCorrection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeClockCorrection" ADD CONSTRAINT "TimeClockCorrection_replacesEntryId_fkey" FOREIGN KEY ("replacesEntryId") REFERENCES "TimeClockEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeClockCorrection" ADD CONSTRAINT "TimeClockCorrection_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeClockCorrection" ADD CONSTRAINT "TimeClockCorrection_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- O registo: a origem CORRECTION tem a correção (e só ela); as saídas por registar são do sistema (e o sistema só as marca).
ALTER TABLE "TimeClockEntry" ADD CONSTRAINT "TimeClockEntry_origem_check"
  CHECK ((("source" = 'CORRECTION') = ("correctionId" IS NOT NULL)) AND (("kind" = 'MISSING_OUT') = ("source" = 'SYSTEM')));

-- A correção: substitui um registo ou traz um novo (o tipo e a hora vêm juntos); nunca cria uma saída por registar.
ALTER TABLE "TimeClockCorrection" ADD CONSTRAINT "TimeClockCorrection_forma_check"
  CHECK (
    (("newKind" IS NULL) = ("newAt" IS NULL))
    AND ("replacesEntryId" IS NOT NULL OR "newKind" IS NOT NULL)
    AND ("newKind" IS NULL OR "newKind" <> 'MISSING_OUT')
    AND (length(btrim("reason")) > 0)
  );

-- Um registo tem no máximo uma correção pendente ou aprovada.
CREATE UNIQUE INDEX "TimeClockCorrection_um_por_registo" ON "TimeClockCorrection"("replacesEntryId")
  WHERE "status" IN ('PENDING', 'APPROVED') AND "replacesEntryId" IS NOT NULL;

-- Os registos nunca se alteram nem se apagam: uma correção cria outro e substitui este.
CREATE FUNCTION "timeclock_entry_imutavel"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Os registos do ponto não se alteram nem se apagam (% recusado)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "TimeClockEntry_sem_update_delete"
  BEFORE UPDATE OR DELETE ON "TimeClockEntry"
  FOR EACH ROW EXECUTE FUNCTION "timeclock_entry_imutavel"();

-- A política por omissão (a rever com um jurista).
INSERT INTO "TimeClockPolicy" ("id", "maxShiftHours", "correctionMaxDays", "updatedAt") VALUES ('default', 16, 31, CURRENT_TIMESTAMP);
