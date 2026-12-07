-- Fase 9a (docs/plano-fase-9-extras.md): equipamentos dos clientes, ligados às assistências.
-- AlterEnum
ALTER TYPE "TimelineEntityType" ADD VALUE 'EQUIPMENT';

-- AlterTable
ALTER TABLE "ServiceCase" ADD COLUMN     "equipmentId" TEXT;

-- CreateTable
CREATE TABLE "Equipment" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "companyId" TEXT,
    "contactId" TEXT,
    "productId" TEXT,
    "name" TEXT,
    "brand" TEXT,
    "model" TEXT,
    "serialNumber" TEXT,
    "serialKey" TEXT,
    "location" TEXT,
    "purchaseDate" DATE,
    "warrantyUntil" DATE,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "searchText" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "Equipment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Equipment_number_key" ON "Equipment"("number");

-- CreateIndex
CREATE UNIQUE INDEX "Equipment_serialKey_key" ON "Equipment"("serialKey");

-- CreateIndex
CREATE INDEX "Equipment_createdAt_id_idx" ON "Equipment"("createdAt", "id");

-- CreateIndex
CREATE INDEX "Equipment_companyId_idx" ON "Equipment"("companyId");

-- CreateIndex
CREATE INDEX "Equipment_contactId_idx" ON "Equipment"("contactId");

-- CreateIndex
CREATE INDEX "Equipment_productId_idx" ON "Equipment"("productId");

-- CreateIndex
CREATE INDEX "Equipment_warrantyUntil_idx" ON "Equipment"("warrantyUntil");

-- CreateIndex
CREATE INDEX "Equipment_searchText_idx" ON "Equipment" USING GIN ("searchText" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "ServiceCase_equipmentId_idx" ON "ServiceCase"("equipmentId");

-- AddForeignKey
ALTER TABLE "ServiceCase" ADD CONSTRAINT "ServiceCase_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Cliente: empresa e/ou contacto, pelo menos um. A garantia não acaba antes da compra.
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_tem_cliente"
  CHECK ("companyId" IS NOT NULL OR "contactId" IS NOT NULL);
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_datas"
  CHECK ("warrantyUntil" IS NULL OR "purchaseDate" IS NULL OR "warrantyUntil" >= "purchaseDate");

-- Série normalizada (única quando preenchida: sem maiúsculas nem espaços nas pontas) e texto de pesquisa: número
-- («eq-0001»), nome, marca, modelo, série e local. Os nomes do cliente pesquisam-se no texto da empresa e do contacto.
CREATE FUNCTION "equipment_texto_pesquisa"() RETURNS trigger AS $$
BEGIN
  NEW."serialKey" := nullif(lower(btrim(NEW."serialNumber")), '');
  NEW."searchText" := lower(unaccent(concat_ws(' ', 'eq-' || lpad(NEW."number"::text, 4, '0'), NEW."name", NEW."brand", NEW."model", NEW."serialNumber", NEW."location")));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Equipment_texto_pesquisa"
  BEFORE INSERT OR UPDATE ON "Equipment"
  FOR EACH ROW EXECUTE FUNCTION "equipment_texto_pesquisa"();
