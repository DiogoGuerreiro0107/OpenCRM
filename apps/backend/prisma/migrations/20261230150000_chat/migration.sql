-- CreateEnum
CREATE TYPE "ChatChannelKind" AS ENUM ('PUBLIC', 'PRIVATE', 'DIRECT');

-- CreateEnum
CREATE TYPE "ChatMemberRole" AS ENUM ('MANAGER', 'MEMBER');

-- CreateTable
CREATE TABLE "ChatChannel" (
    "id" TEXT NOT NULL,
    "kind" "ChatChannelKind" NOT NULL,
    "name" TEXT,
    "description" TEXT,
    "directKey" TEXT,
    "archivedAt" TIMESTAMP(3),
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "searchText" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatChannel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMember" (
    "channelId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "ChatMemberRole" NOT NULL DEFAULT 'MEMBER',
    "lastReadSeq" INTEGER NOT NULL DEFAULT 0,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMember_pkey" PRIMARY KEY ("channelId","userId")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "channelId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "clientMessageId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "editedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "deletedById" TEXT,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChatChannel_name_key" ON "ChatChannel"("name");

-- CreateIndex
CREATE UNIQUE INDEX "ChatChannel_directKey_key" ON "ChatChannel"("directKey");

-- CreateIndex
CREATE INDEX "ChatChannel_kind_archivedAt_idx" ON "ChatChannel"("kind", "archivedAt");

-- CreateIndex
CREATE INDEX "ChatChannel_searchText_idx" ON "ChatChannel" USING GIN ("searchText" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "ChatMember_userId_idx" ON "ChatMember"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMessage_seq_key" ON "ChatMessage"("seq");

-- CreateIndex
CREATE INDEX "ChatMessage_channelId_seq_idx" ON "ChatMessage"("channelId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMessage_authorId_clientMessageId_key" ON "ChatMessage"("authorId", "clientMessageId");

-- AddForeignKey
ALTER TABLE "ChatChannel" ADD CONSTRAINT "ChatChannel_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMember" ADD CONSTRAINT "ChatMember_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "ChatChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMember" ADD CONSTRAINT "ChatMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "ChatChannel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Regras do chat (Fase 10f1): só as diretas têm a chave do grupo e não têm nome, descrição nem arquivo; os canais têm
-- nome. Uma mensagem apagada não guarda texto e uma por apagar tem; quem apagou só existe numa apagada.
ALTER TABLE "ChatChannel" ADD CONSTRAINT "ChatChannel_regras_check" CHECK (
  ("kind" = 'DIRECT') = ("directKey" IS NOT NULL)
  AND ("kind" = 'DIRECT') = ("name" IS NULL)
  AND ("name" IS NULL OR length(btrim("name")) > 0)
  AND ("kind" <> 'DIRECT' OR ("description" IS NULL AND "archivedAt" IS NULL))
);

ALTER TABLE "ChatMember" ADD CONSTRAINT "ChatMember_regras_check" CHECK ("lastReadSeq" >= 0);

ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_regras_check" CHECK (
  ("deletedAt" IS NULL) = (length("body") > 0)
  AND ("deletedById" IS NULL OR "deletedAt" IS NOT NULL)
  AND length("body") <= 4000
);

-- Pesquisa sem acentos no nome dos canais (como nas empresas: unaccent não é IMMUTABLE, por isso vai por trigger).
CREATE FUNCTION "chat_channel_texto_pesquisa"() RETURNS trigger AS $$
BEGIN
  NEW."searchText" := lower(unaccent(coalesce(NEW."name", '')));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ChatChannel_texto_pesquisa"
  BEFORE INSERT OR UPDATE ON "ChatChannel"
  FOR EACH ROW EXECUTE FUNCTION "chat_channel_texto_pesquisa"();
