-- AlterTable
ALTER TABLE "ChatChannel" ADD COLUMN     "companyId" TEXT,
ADD COLUMN     "dealId" TEXT;

-- CreateTable
CREATE TABLE "ChatAttachment" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "messageId" TEXT,
    "uploaderId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMention" (
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "ChatMention_pkey" PRIMARY KEY ("messageId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChatAttachment_storageKey_key" ON "ChatAttachment"("storageKey");

-- CreateIndex
CREATE INDEX "ChatAttachment_messageId_idx" ON "ChatAttachment"("messageId");

-- CreateIndex
CREATE INDEX "ChatAttachment_channelId_idx" ON "ChatAttachment"("channelId");

-- CreateIndex
CREATE INDEX "ChatAttachment_createdAt_idx" ON "ChatAttachment"("createdAt");

-- CreateIndex
CREATE INDEX "ChatMention_userId_idx" ON "ChatMention"("userId");

-- CreateIndex
CREATE INDEX "ChatChannel_companyId_idx" ON "ChatChannel"("companyId");

-- CreateIndex
CREATE INDEX "ChatChannel_dealId_idx" ON "ChatChannel"("dealId");

-- AddForeignKey
ALTER TABLE "ChatChannel" ADD CONSTRAINT "ChatChannel_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatChannel" ADD CONSTRAINT "ChatChannel_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatAttachment" ADD CONSTRAINT "ChatAttachment_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "ChatChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatAttachment" ADD CONSTRAINT "ChatAttachment_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatAttachment" ADD CONSTRAINT "ChatAttachment_uploaderId_fkey" FOREIGN KEY ("uploaderId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMention" ADD CONSTRAINT "ChatMention_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMention" ADD CONSTRAINT "ChatMention_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Regras do chat (Fase 10f2). A ligação ao CRM: uma empresa ou um negócio, nunca os dois, e nunca nas diretas.
ALTER TABLE "ChatChannel" ADD CONSTRAINT "ChatChannel_ligacao_check" CHECK (
  ("companyId" IS NULL OR "dealId" IS NULL)
  AND ("kind" <> 'DIRECT' OR ("companyId" IS NULL AND "dealId" IS NULL))
);

-- Uma mensagem só com anexos não tem texto: a regra «por apagar tem texto» passa para o serviço (que vê os anexos).
-- A apagada continua sem texto, e quem apagou só existe numa apagada.
ALTER TABLE "ChatMessage" DROP CONSTRAINT "ChatMessage_regras_check";
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_regras_check" CHECK (
  ("deletedAt" IS NULL OR length("body") = 0)
  AND ("deletedById" IS NULL OR "deletedAt" IS NOT NULL)
  AND length("body") <= 4000
);

-- Os anexos: de 1 byte a 25 MB, com nome.
ALTER TABLE "ChatAttachment" ADD CONSTRAINT "ChatAttachment_regras_check" CHECK (
  "size" > 0 AND "size" <= 26214400
  AND length(btrim("filename")) > 0 AND length("filename") <= 255
);
