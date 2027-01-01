-- Fase 10h1: atendimento — pedidos por email (docs/plano-fase-10-modulos-adicionais.md, pacote 10h1).
-- Só acrescenta: o destino novo nas regras da entrada por email, o tipo «Pedido de atendimento» e as duas tabelas.

-- CreateEnum
CREATE TYPE "ServiceChannel" AS ENUM ('EMAIL');

-- CreateEnum
CREATE TYPE "ServiceMessageKind" AS ENUM ('INBOUND', 'OUTBOUND', 'NOTE');

-- CreateEnum
CREATE TYPE "ServiceAwaiting" AS ENUM ('US', 'CUSTOMER');

-- AlterEnum
ALTER TYPE "EmailIntakeTarget" ADD VALUE 'SERVICE_REQUEST';

-- CreateTable
CREATE TABLE "ServiceRequest" (
    "workItemId" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "channel" "ServiceChannel" NOT NULL,
    "customerName" TEXT,
    "customerAddress" TEXT,
    "accountId" TEXT,
    "awaiting" "ServiceAwaiting" NOT NULL DEFAULT 'US',
    "firstResponseAt" TIMESTAMP(3),
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "serviceCaseId" TEXT,
    "searchText" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceRequest_pkey" PRIMARY KEY ("workItemId")
);

-- CreateTable
CREATE TABLE "ServiceRequestMessage" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "kind" "ServiceMessageKind" NOT NULL,
    "channel" "ServiceChannel" NOT NULL,
    "authorId" TEXT,
    "emailMessageId" TEXT,
    "body" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceRequestMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ServiceRequest_number_key" ON "ServiceRequest"("number");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceRequest_serviceCaseId_key" ON "ServiceRequest"("serviceCaseId");

-- CreateIndex
CREATE INDEX "ServiceRequest_lastMessageAt_workItemId_idx" ON "ServiceRequest"("lastMessageAt" DESC, "workItemId" DESC);

-- CreateIndex
CREATE INDEX "ServiceRequest_accountId_idx" ON "ServiceRequest"("accountId");

-- CreateIndex
CREATE INDEX "ServiceRequest_searchText_idx" ON "ServiceRequest" USING GIN ("searchText" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "ServiceRequestMessage_emailMessageId_key" ON "ServiceRequestMessage"("emailMessageId");

-- CreateIndex
CREATE INDEX "ServiceRequestMessage_requestId_createdAt_id_idx" ON "ServiceRequestMessage"("requestId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "ServiceRequestMessage_authorId_idx" ON "ServiceRequestMessage"("authorId");

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_workItemId_fkey" FOREIGN KEY ("workItemId") REFERENCES "WorkItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "EmailAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_serviceCaseId_fkey" FOREIGN KEY ("serviceCaseId") REFERENCES "ServiceCase"("workItemId") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequestMessage" ADD CONSTRAINT "ServiceRequestMessage_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ServiceRequest"("workItemId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequestMessage" ADD CONSTRAINT "ServiceRequestMessage_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequestMessage" ADD CONSTRAINT "ServiceRequestMessage_emailMessageId_fkey" FOREIGN KEY ("emailMessageId") REFERENCES "EmailMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Uma mensagem da conversa aponta para um email ou tem o texto (as notas), nunca as duas coisas nem nenhuma.
ALTER TABLE "ServiceRequestMessage" ADD CONSTRAINT "ServiceRequestMessage_email_or_body_check"
    CHECK (("emailMessageId" IS NULL) <> ("body" IS NULL));

-- Pesquisa pelo cliente sem acentos (como nas outras tabelas).
CREATE FUNCTION "service_request_texto_pesquisa"() RETURNS trigger AS $$
BEGIN
  NEW."searchText" := lower(unaccent(concat_ws(' ', NEW."customerName", NEW."customerAddress")));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ServiceRequest_texto_pesquisa"
  BEFORE INSERT OR UPDATE ON "ServiceRequest"
  FOR EACH ROW EXECUTE FUNCTION "service_request_texto_pesquisa"();

-- O tipo de sistema dos pedidos (o arranque também o repõe; se já existir, fica como está).
INSERT INTO "WorkItemType" ("id", "name", "icon", "color", "isSystem", "sortOrder", "updatedAt") VALUES
    ('PEDIDO', 'Pedido de atendimento', 'headphones', 'indigo', true, 9, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
