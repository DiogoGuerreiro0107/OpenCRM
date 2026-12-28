-- Fase 10b1: responsável direto de cada utilizador e âmbitos de leitura por área e papel (sem linha = ALL).
-- CreateEnum
CREATE TYPE "ReadScope" AS ENUM ('OWN', 'TEAM', 'ALL');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "managerId" TEXT;

-- CreateTable
CREATE TABLE "ReadScopeSetting" (
    "area" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "scope" "ReadScope" NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReadScopeSetting_pkey" PRIMARY KEY ("area","role")
);

-- CreateIndex
CREATE INDEX "User_managerId_idx" ON "User"("managerId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

