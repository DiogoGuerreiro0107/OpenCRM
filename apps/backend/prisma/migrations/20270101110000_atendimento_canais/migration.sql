-- Fase 10h2: atendimento — outros canais (WhatsApp, chamadas perdidas, formulário, à mão).

-- CreateEnum
CREATE TYPE "ServiceDelivery" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- AlterEnum (PostgreSQL 12+: vários valores na mesma migração, sem os usar nela)
ALTER TYPE "ServiceChannel" ADD VALUE 'WHATSAPP';
ALTER TYPE "ServiceChannel" ADD VALUE 'PHONE';
ALTER TYPE "ServiceChannel" ADD VALUE 'FORM';
ALTER TYPE "ServiceChannel" ADD VALUE 'COUNTER';

-- AlterTable
ALTER TABLE "ServiceRequest" ADD COLUMN     "customerPhone" TEXT;

-- AlterTable
ALTER TABLE "ServiceRequestMessage" ADD COLUMN     "delivery" "ServiceDelivery",
ADD COLUMN     "deliveryError" TEXT,
ADD COLUMN     "externalId" TEXT,
ADD COLUMN     "redactedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "ServiceRequest_channel_customerAddress_idx" ON "ServiceRequest"("channel", "customerAddress");

-- CreateIndex
CREATE INDEX "ServiceRequest_channel_customerPhone_idx" ON "ServiceRequest"("channel", "customerPhone");

-- CreateIndex
CREATE INDEX "ServiceRequestMessage_delivery_createdAt_id_idx" ON "ServiceRequestMessage"("delivery", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceRequestMessage_channel_externalId_key" ON "ServiceRequestMessage"("channel", "externalId");

-- Uma mensagem aponta para um email, ou tem o texto, ou teve o texto e foi apagado; nunca email e texto ao mesmo tempo.
ALTER TABLE "ServiceRequestMessage" DROP CONSTRAINT "ServiceRequestMessage_email_or_body_check";
ALTER TABLE "ServiceRequestMessage" ADD CONSTRAINT "ServiceRequestMessage_email_or_body_check"
    CHECK (
      ("emailMessageId" IS NOT NULL AND "body" IS NULL)
      OR ("emailMessageId" IS NULL AND ("body" IS NOT NULL OR "redactedAt" IS NOT NULL))
    );

-- A pesquisa pelo cliente passa a incluir o telefone.
CREATE OR REPLACE FUNCTION "service_request_texto_pesquisa"() RETURNS trigger AS $$
BEGIN
  NEW."searchText" := lower(unaccent(concat_ws(' ', NEW."customerName", NEW."customerAddress", NEW."customerPhone")));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
