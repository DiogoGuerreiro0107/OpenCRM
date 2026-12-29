-- Fase 10d3: férias — fecho do ano (transporte e caducidade dos dias), primeiro ano de trabalho.
-- Os tipos novos dos movimentos. Os CHECKs abaixo comparam o tipo como texto: um valor acabado de acrescentar a um
-- enum não se pode usar como literal na mesma transação.
ALTER TYPE "LeaveLedgerKind" ADD VALUE 'CARRY_OUT';
ALTER TYPE "LeaveLedgerKind" ADD VALUE 'CARRY_IN';
ALTER TYPE "LeaveLedgerKind" ADD VALUE 'EXPIRE';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "hiredOn" DATE;

-- AlterTable
ALTER TABLE "LeavePolicy" ADD COLUMN     "carryOverMaxDays" DECIMAL(5,1),
ADD COLUMN     "carryOverUntil" TEXT DEFAULT '04-30',
ADD COLUMN     "firstYearDaysPerMonth" DECIMAL(4,1) NOT NULL DEFAULT 2,
ADD COLUMN     "firstYearMaxDays" DECIMAL(5,1) NOT NULL DEFAULT 20;

-- AlterTable
ALTER TABLE "LeaveLedgerEntry" ADD COLUMN     "expiresOn" DATE,
ADD COLUMN     "sourceId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "LeaveLedgerEntry_sourceId_key" ON "LeaveLedgerEntry"("sourceId");

-- AddForeignKey
ALTER TABLE "LeaveLedgerEntry" ADD CONSTRAINT "LeaveLedgerEntry_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "LeaveLedgerEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A política: o máximo transportado não é negativo; o prazo é um dia e mês ("MM-DD", sem 29 de fevereiro); o
-- primeiro ano tem valores positivos.
ALTER TABLE "LeavePolicy" ADD CONSTRAINT "LeavePolicy_fecho_check" CHECK (
  ("carryOverMaxDays" IS NULL OR "carryOverMaxDays" >= 0)
  AND ("carryOverUntil" IS NULL OR "carryOverUntil" ~ '^(01-(0[1-9]|[12][0-9]|3[01])|02-(0[1-9]|1[0-9]|2[0-8])|(0[469]|11)-(0[1-9]|[12][0-9]|30)|(0[3578]|1[02])-(0[1-9]|[12][0-9]|3[01]))$')
  AND "firstYearDaysPerMonth" > 0
  AND "firstYearMaxDays" >= 0
);

-- Os movimentos: os de antes, e os do fecho do ano. O transporte sai de um ano (negativo) e entra no outro (positivo,
-- com o prazo, se houver); a caducidade é negativa e, quando é de um transporte, aponta para ele.
ALTER TABLE "LeaveLedgerEntry" DROP CONSTRAINT "LeaveLedgerEntry_movimento_check";
ALTER TABLE "LeaveLedgerEntry" ADD CONSTRAINT "LeaveLedgerEntry_movimento_check" CHECK (
  ("kind"::text = 'GRANT' AND "days" >= 0 AND "requestId" IS NULL)
  OR ("kind"::text = 'ADJUST' AND "days" <> 0 AND "requestId" IS NULL AND "note" IS NOT NULL)
  OR ("kind"::text = 'USE' AND "days" < 0 AND "requestId" IS NOT NULL)
  OR ("kind"::text = 'RETURN' AND "days" > 0 AND "requestId" IS NOT NULL)
  OR ("kind"::text = 'CARRY_OUT' AND "days" < 0 AND "requestId" IS NULL)
  OR ("kind"::text = 'CARRY_IN' AND "days" > 0 AND "requestId" IS NULL)
  OR ("kind"::text = 'EXPIRE' AND "days" < 0 AND "requestId" IS NULL)
);
ALTER TABLE "LeaveLedgerEntry" ADD CONSTRAINT "LeaveLedgerEntry_fecho_check" CHECK (
  ("expiresOn" IS NULL OR "kind"::text = 'CARRY_IN')
  AND ("sourceId" IS NULL OR "kind"::text = 'EXPIRE')
);
