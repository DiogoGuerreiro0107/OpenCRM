-- Fase 9i: listas de preços (docs/plano-fase-9-extras.md). Só acrescenta.

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "priceListId" TEXT;

-- CreateTable
CREATE TABLE "PriceList" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriceList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceListItem" (
    "id" TEXT NOT NULL,
    "priceListId" TEXT NOT NULL,
    "productId" TEXT,
    "categoryId" TEXT,
    "fixedPrice" DECIMAL(12,2),
    "discountPct" DECIMAL(5,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriceListItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PriceList_nameKey_key" ON "PriceList"("nameKey");

-- CreateIndex
CREATE INDEX "PriceList_name_id_idx" ON "PriceList"("name", "id");

-- CreateIndex
CREATE INDEX "PriceListItem_priceListId_createdAt_id_idx" ON "PriceListItem"("priceListId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "PriceListItem_productId_idx" ON "PriceListItem"("productId");

-- CreateIndex
CREATE INDEX "PriceListItem_categoryId_idx" ON "PriceListItem"("categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "PriceListItem_priceListId_productId_key" ON "PriceListItem"("priceListId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "PriceListItem_priceListId_categoryId_key" ON "PriceListItem"("priceListId", "categoryId");

-- CreateIndex
CREATE INDEX "Company_priceListId_name_id_idx" ON "Company"("priceListId", "name", "id");

-- AddForeignKey
ALTER TABLE "Company" ADD CONSTRAINT "Company_priceListId_fkey" FOREIGN KEY ("priceListId") REFERENCES "PriceList"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceListItem" ADD CONSTRAINT "PriceListItem_priceListId_fkey" FOREIGN KEY ("priceListId") REFERENCES "PriceList"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceListItem" ADD CONSTRAINT "PriceListItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceListItem" ADD CONSTRAINT "PriceListItem_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ProductCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Nome preenchido.
ALTER TABLE "PriceList" ADD CONSTRAINT "PriceList_nome"
  CHECK (btrim("name") <> '' AND "nameKey" <> '');

-- Uma regra é de um produto (preço fixo OU desconto) ou de uma categoria (só desconto).
ALTER TABLE "PriceListItem" ADD CONSTRAINT "PriceListItem_alvo"
  CHECK (("productId" IS NULL) <> ("categoryId" IS NULL));
ALTER TABLE "PriceListItem" ADD CONSTRAINT "PriceListItem_valor"
  CHECK (
    CASE WHEN "categoryId" IS NOT NULL
      THEN "fixedPrice" IS NULL AND "discountPct" IS NOT NULL
      ELSE ("fixedPrice" IS NULL) <> ("discountPct" IS NULL)
    END
  );
ALTER TABLE "PriceListItem" ADD CONSTRAINT "PriceListItem_limites"
  CHECK (("fixedPrice" IS NULL OR "fixedPrice" >= 0)
     AND ("discountPct" IS NULL OR ("discountPct" > 0 AND "discountPct" <= 100)));
