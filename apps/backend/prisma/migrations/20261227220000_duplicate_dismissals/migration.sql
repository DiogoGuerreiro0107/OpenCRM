-- Fase 9k2 (docs/plano-fase-9-extras.md): os pares «não são duplicados».
-- CreateEnum
CREATE TYPE "DuplicateEntity" AS ENUM ('COMPANY', 'CONTACT', 'LEAD');

-- CreateTable
CREATE TABLE "DuplicateDismissal" (
    "id" TEXT NOT NULL,
    "type" "DuplicateEntity" NOT NULL,
    "aId" TEXT NOT NULL,
    "bId" TEXT NOT NULL,
    "byId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DuplicateDismissal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DuplicateDismissal_type_bId_idx" ON "DuplicateDismissal"("type", "bId");

-- CreateIndex
CREATE UNIQUE INDEX "DuplicateDismissal_type_aId_bId_key" ON "DuplicateDismissal"("type", "aId", "bId");


-- Cada par guarda-se uma vez, pela ordem dos ids (bytes, como o sort do JavaScript).
ALTER TABLE "DuplicateDismissal" ADD CONSTRAINT "DuplicateDismissal_order_check" CHECK ("aId" COLLATE "C" < "bId" COLLATE "C");
