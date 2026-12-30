-- Fase 10e3: o quiosque do ponto com PIN (plano em docs/plano-fase-10-modulos-adicionais.md).

-- AlterEnum
ALTER TYPE "TimeClockSource" ADD VALUE 'KIOSK';

-- AlterTable (só acrescenta a coluna: o trigger dos registos impede UPDATE e DELETE de linhas, não isto)
ALTER TABLE "TimeClockEntry" ADD COLUMN     "kioskId" TEXT;

-- CreateTable
CREATE TABLE "TimeClockKiosk" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "tokenIssuedAt" TIMESTAMP(3) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastSeenAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimeClockKiosk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimeClockKioskMember" (
    "kioskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "TimeClockKioskMember_pkey" PRIMARY KEY ("kioskId","userId")
);

-- CreateTable
CREATE TABLE "TimeClockPin" (
    "userId" TEXT NOT NULL,
    "pinHash" TEXT NOT NULL,
    "setAt" TIMESTAMP(3) NOT NULL,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "blockedAt" TIMESTAMP(3),

    CONSTRAINT "TimeClockPin_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "TimeClockKiosk_name_key" ON "TimeClockKiosk"("name");

-- CreateIndex
CREATE UNIQUE INDEX "TimeClockKiosk_tokenHash_key" ON "TimeClockKiosk"("tokenHash");

-- CreateIndex
CREATE INDEX "TimeClockKioskMember_userId_idx" ON "TimeClockKioskMember"("userId");

-- AddForeignKey
ALTER TABLE "TimeClockEntry" ADD CONSTRAINT "TimeClockEntry_kioskId_fkey" FOREIGN KEY ("kioskId") REFERENCES "TimeClockKiosk"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeClockKiosk" ADD CONSTRAINT "TimeClockKiosk_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeClockKioskMember" ADD CONSTRAINT "TimeClockKioskMember_kioskId_fkey" FOREIGN KEY ("kioskId") REFERENCES "TimeClockKiosk"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeClockKioskMember" ADD CONSTRAINT "TimeClockKioskMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeClockPin" ADD CONSTRAINT "TimeClockPin_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- O registo do quiosque tem o quiosque, e os outros não. Compara-se como texto: o valor novo da enumeração não se pode
-- usar na mesma transação em que é criado.
ALTER TABLE "TimeClockEntry" ADD CONSTRAINT "TimeClockEntry_quiosque_check"
  CHECK ((("source"::text) = 'KIOSK') = ("kioskId" IS NOT NULL));

-- O quiosque tem nome e código.
ALTER TABLE "TimeClockKiosk" ADD CONSTRAINT "TimeClockKiosk_regras_check"
  CHECK (length(btrim("name")) > 0 AND length("tokenHash") = 64);

-- As tentativas erradas nunca são negativas.
ALTER TABLE "TimeClockPin" ADD CONSTRAINT "TimeClockPin_regras_check"
  CHECK ("failedAttempts" >= 0);
