-- Fase 9g: cobranças (docs/plano-fase-9-extras.md). Só acrescenta.

-- CreateEnum
CREATE TYPE "ReceivableStatus" AS ENUM ('OPEN', 'SETTLED');

-- CreateEnum
CREATE TYPE "CollectionEntryKind" AS ENUM ('CONTACT', 'PROMISE');

-- CreateEnum
CREATE TYPE "CollectionChannel" AS ENUM ('TELEFONE', 'EMAIL', 'WHATSAPP', 'PRESENCIAL', 'CARTA');

-- CreateEnum
CREATE TYPE "ReceivableSyncStatus" AS ENUM ('RUNNING', 'OK', 'FAILED');

-- CreateTable
CREATE TABLE "Receivable" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "documentNumber" TEXT NOT NULL,
    "issueDate" DATE,
    "dueDate" DATE NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "openAmount" DECIMAL(12,2) NOT NULL,
    "customerName" TEXT,
    "customerTaxId" TEXT,
    "reference" TEXT,
    "companyId" TEXT,
    "contactId" TEXT,
    "billingRequestId" TEXT,
    "status" "ReceivableStatus" NOT NULL DEFAULT 'OPEN',
    "settledAt" TIMESTAMP(3),
    "assigneeId" TEXT,
    "notes" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "searchText" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "Receivable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CollectionEntry" (
    "id" TEXT NOT NULL,
    "receivableId" TEXT NOT NULL,
    "kind" "CollectionEntryKind" NOT NULL,
    "channel" "CollectionChannel",
    "summary" TEXT,
    "promisedDate" DATE,
    "promisedAmount" DECIMAL(12,2),
    "openAmountAtEntry" DECIMAL(12,2) NOT NULL,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CollectionEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReceivableSync" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" "ReceivableSyncStatus" NOT NULL DEFAULT 'RUNNING',
    "runningLock" TEXT,
    "trigger" TEXT NOT NULL,
    "requestedById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "programAsOf" TIMESTAMP(3),
    "source" TEXT,
    "error" TEXT,
    "documents" INTEGER NOT NULL DEFAULT 0,
    "created" INTEGER NOT NULL DEFAULT 0,
    "settled" INTEGER NOT NULL DEFAULT 0,
    "reopened" INTEGER NOT NULL DEFAULT 0,
    "ignored" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ReceivableSync_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Receivable_status_dueDate_id_idx" ON "Receivable"("status", "dueDate", "id");

-- CreateIndex
CREATE INDEX "Receivable_status_settledAt_id_idx" ON "Receivable"("status", "settledAt", "id");

-- CreateIndex
CREATE INDEX "Receivable_companyId_idx" ON "Receivable"("companyId");

-- CreateIndex
CREATE INDEX "Receivable_contactId_idx" ON "Receivable"("contactId");

-- CreateIndex
CREATE INDEX "Receivable_assigneeId_idx" ON "Receivable"("assigneeId");

-- CreateIndex
CREATE INDEX "Receivable_billingRequestId_idx" ON "Receivable"("billingRequestId");

-- CreateIndex
CREATE INDEX "Receivable_searchText_idx" ON "Receivable" USING GIN ("searchText" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "Receivable_provider_externalId_key" ON "Receivable"("provider", "externalId");

-- CreateIndex
CREATE INDEX "CollectionEntry_receivableId_createdAt_idx" ON "CollectionEntry"("receivableId", "createdAt");

-- CreateIndex
CREATE INDEX "CollectionEntry_kind_promisedDate_idx" ON "CollectionEntry"("kind", "promisedDate");

-- CreateIndex
CREATE UNIQUE INDEX "ReceivableSync_runningLock_key" ON "ReceivableSync"("runningLock");

-- CreateIndex
CREATE INDEX "ReceivableSync_startedAt_id_idx" ON "ReceivableSync"("startedAt", "id");

-- AddForeignKey
ALTER TABLE "Receivable" ADD CONSTRAINT "Receivable_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Receivable" ADD CONSTRAINT "Receivable_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Receivable" ADD CONSTRAINT "Receivable_billingRequestId_fkey" FOREIGN KEY ("billingRequestId") REFERENCES "BillingRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Receivable" ADD CONSTRAINT "Receivable_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CollectionEntry" ADD CONSTRAINT "CollectionEntry_receivableId_fkey" FOREIGN KEY ("receivableId") REFERENCES "Receivable"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CollectionEntry" ADD CONSTRAINT "CollectionEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReceivableSync" ADD CONSTRAINT "ReceivableSync_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Documento: identificação preenchida; em aberto com saldo e sem «pago em», pago com saldo 0 e «pago em».
ALTER TABLE "Receivable" ADD CONSTRAINT "Receivable_identificacao"
  CHECK (length(btrim("externalId")) BETWEEN 1 AND 100 AND length(btrim("documentNumber")) BETWEEN 1 AND 100);
ALTER TABLE "Receivable" ADD CONSTRAINT "Receivable_valores"
  CHECK ("total" >= 0 AND "openAmount" >= 0);
ALTER TABLE "Receivable" ADD CONSTRAINT "Receivable_estado"
  CHECK (("status" = 'OPEN' AND "openAmount" > 0 AND "settledAt" IS NULL) OR ("status" = 'SETTLED' AND "openAmount" = 0 AND "settledAt" IS NOT NULL));

-- Registo: a promessa tem data e valor (positivo).
ALTER TABLE "CollectionEntry" ADD CONSTRAINT "CollectionEntry_promessa"
  CHECK ("kind" <> 'PROMISE' OR ("promisedDate" IS NOT NULL AND "promisedAmount" IS NOT NULL AND "promisedAmount" > 0));
ALTER TABLE "CollectionEntry" ADD CONSTRAINT "CollectionEntry_valores"
  CHECK ("openAmountAtEntry" >= 0);

-- Atualização: o trinco só na que está a correr; contagens não negativas.
ALTER TABLE "ReceivableSync" ADD CONSTRAINT "ReceivableSync_trinco"
  CHECK (("status" = 'RUNNING') = ("runningLock" IS NOT NULL));
ALTER TABLE "ReceivableSync" ADD CONSTRAINT "ReceivableSync_contagens"
  CHECK ("documents" >= 0 AND "created" >= 0 AND "settled" >= 0 AND "reopened" >= 0 AND "ignored" >= 0);

-- Texto de pesquisa: número do documento, nome e NIF do cliente (do programa). Os nomes do CRM pesquisam-se no texto
-- da empresa e do contacto.
CREATE FUNCTION "receivable_texto_pesquisa"() RETURNS trigger AS $$
BEGIN
  NEW."searchText" := lower(unaccent(concat_ws(' ', NEW."documentNumber", NEW."customerName", NEW."customerTaxId")));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Receivable_texto_pesquisa"
  BEFORE INSERT OR UPDATE ON "Receivable"
  FOR EACH ROW EXECUTE FUNCTION "receivable_texto_pesquisa"();
