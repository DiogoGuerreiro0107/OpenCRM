-- Fase 9b (docs/plano-fase-9-extras.md): contratos de impressão gerida, leituras dos contadores e períodos fechados.
-- CreateEnum
CREATE TYPE "ContractBillingPeriod" AS ENUM ('MONTHLY', 'QUARTERLY', 'SEMIANNUAL', 'ANNUAL');

-- CreateEnum
CREATE TYPE "ContractPeriodStatus" AS ENUM ('CLOSED', 'INVOICED');

-- AlterEnum
ALTER TYPE "TimelineEntityType" ADD VALUE 'CONTRACT';

-- CreateTable
CREATE TABLE "Contract" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "companyId" TEXT,
    "contactId" TEXT,
    "title" TEXT NOT NULL,
    "assigneeId" TEXT,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "billingPeriod" "ContractBillingPeriod" NOT NULL DEFAULT 'MONTHLY',
    "fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "includedMono" INTEGER NOT NULL DEFAULT 0,
    "includedColor" INTEGER NOT NULL DEFAULT 0,
    "priceMono" DECIMAL(12,5) NOT NULL DEFAULT 0,
    "priceColor" DECIMAL(12,5) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "searchText" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "Contract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractEquipment" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractEquipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeterReading" (
    "id" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "readingDate" DATE NOT NULL,
    "mono" INTEGER NOT NULL,
    "color" INTEGER,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MeterReading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractPeriod" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "status" "ContractPeriodStatus" NOT NULL DEFAULT 'CLOSED',
    "fee" DECIMAL(12,2) NOT NULL,
    "includedMono" INTEGER NOT NULL,
    "includedColor" INTEGER NOT NULL,
    "priceMono" DECIMAL(12,5) NOT NULL,
    "priceColor" DECIMAL(12,5) NOT NULL,
    "monoPages" INTEGER NOT NULL,
    "colorPages" INTEGER NOT NULL,
    "excessMono" INTEGER NOT NULL,
    "excessColor" INTEGER NOT NULL,
    "excessAmount" DECIMAL(12,2) NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedById" TEXT,
    "invoicedAt" TIMESTAMP(3),
    "invoicedById" TEXT,
    "documentNumber" TEXT,

    CONSTRAINT "ContractPeriod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractPeriodLine" (
    "id" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "startReadingId" TEXT NOT NULL,
    "endReadingId" TEXT NOT NULL,
    "startMono" INTEGER NOT NULL,
    "endMono" INTEGER NOT NULL,
    "startColor" INTEGER,
    "endColor" INTEGER,
    "monoPages" INTEGER NOT NULL,
    "colorPages" INTEGER NOT NULL,

    CONSTRAINT "ContractPeriodLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Contract_number_key" ON "Contract"("number");

-- CreateIndex
CREATE INDEX "Contract_createdAt_id_idx" ON "Contract"("createdAt", "id");

-- CreateIndex
CREATE INDEX "Contract_companyId_idx" ON "Contract"("companyId");

-- CreateIndex
CREATE INDEX "Contract_contactId_idx" ON "Contract"("contactId");

-- CreateIndex
CREATE INDEX "Contract_searchText_idx" ON "Contract" USING GIN ("searchText" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "ContractEquipment_equipmentId_idx" ON "ContractEquipment"("equipmentId");

-- CreateIndex
CREATE UNIQUE INDEX "ContractEquipment_contractId_equipmentId_key" ON "ContractEquipment"("contractId", "equipmentId");

-- CreateIndex
CREATE UNIQUE INDEX "MeterReading_equipmentId_readingDate_key" ON "MeterReading"("equipmentId", "readingDate");

-- CreateIndex
CREATE INDEX "ContractPeriod_status_periodEnd_id_idx" ON "ContractPeriod"("status", "periodEnd", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ContractPeriod_contractId_periodStart_key" ON "ContractPeriod"("contractId", "periodStart");

-- CreateIndex
CREATE INDEX "ContractPeriodLine_equipmentId_idx" ON "ContractPeriodLine"("equipmentId");

-- CreateIndex
CREATE INDEX "ContractPeriodLine_startReadingId_idx" ON "ContractPeriodLine"("startReadingId");

-- CreateIndex
CREATE INDEX "ContractPeriodLine_endReadingId_idx" ON "ContractPeriodLine"("endReadingId");

-- CreateIndex
CREATE UNIQUE INDEX "ContractPeriodLine_periodId_equipmentId_key" ON "ContractPeriodLine"("periodId", "equipmentId");

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractEquipment" ADD CONSTRAINT "ContractEquipment_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractEquipment" ADD CONSTRAINT "ContractEquipment_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeterReading" ADD CONSTRAINT "MeterReading_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeterReading" ADD CONSTRAINT "MeterReading_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractPeriod" ADD CONSTRAINT "ContractPeriod_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractPeriod" ADD CONSTRAINT "ContractPeriod_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractPeriod" ADD CONSTRAINT "ContractPeriod_invoicedById_fkey" FOREIGN KEY ("invoicedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractPeriodLine" ADD CONSTRAINT "ContractPeriodLine_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "ContractPeriod"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractPeriodLine" ADD CONSTRAINT "ContractPeriodLine_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractPeriodLine" ADD CONSTRAINT "ContractPeriodLine_startReadingId_fkey" FOREIGN KEY ("startReadingId") REFERENCES "MeterReading"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractPeriodLine" ADD CONSTRAINT "ContractPeriodLine_endReadingId_fkey" FOREIGN KEY ("endReadingId") REFERENCES "MeterReading"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- Cliente: empresa e/ou contacto, pelo menos um. O fim não vem antes do início. Valores nunca negativos.
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_tem_cliente"
  CHECK ("companyId" IS NOT NULL OR "contactId" IS NOT NULL);
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_datas"
  CHECK ("endDate" IS NULL OR "endDate" >= "startDate");
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_valores"
  CHECK ("fee" >= 0 AND "includedMono" >= 0 AND "includedColor" >= 0 AND "priceMono" >= 0 AND "priceColor" >= 0);

-- Contadores não negativos (a ordem entre leituras é verificada no serviço, com o equipamento trancado).
ALTER TABLE "MeterReading" ADD CONSTRAINT "MeterReading_valores"
  CHECK ("mono" >= 0 AND ("color" IS NULL OR "color" >= 0));

-- Período fechado: fim depois do início, faturado com data, valores não negativos.
ALTER TABLE "ContractPeriod" ADD CONSTRAINT "ContractPeriod_datas"
  CHECK ("periodEnd" >= "periodStart");
ALTER TABLE "ContractPeriod" ADD CONSTRAINT "ContractPeriod_faturado"
  CHECK (("status" = 'INVOICED') = ("invoicedAt" IS NOT NULL));
ALTER TABLE "ContractPeriod" ADD CONSTRAINT "ContractPeriod_valores"
  CHECK ("monoPages" >= 0 AND "colorPages" >= 0 AND "excessMono" >= 0 AND "excessColor" >= 0 AND "excessAmount" >= 0 AND "total" >= 0);
ALTER TABLE "ContractPeriodLine" ADD CONSTRAINT "ContractPeriodLine_valores"
  CHECK ("monoPages" >= 0 AND "colorPages" >= 0 AND "endMono" >= "startMono");

-- Texto de pesquisa: número («ct-0001») e título. Os nomes do cliente pesquisam-se no texto da empresa e do contacto.
CREATE FUNCTION "contract_texto_pesquisa"() RETURNS trigger AS $$
BEGIN
  NEW."searchText" := lower(unaccent(concat_ws(' ', 'ct-' || lpad(NEW."number"::text, 4, '0'), NEW."title")));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Contract_texto_pesquisa"
  BEFORE INSERT OR UPDATE ON "Contract"
  FOR EACH ROW EXECUTE FUNCTION "contract_texto_pesquisa"();
