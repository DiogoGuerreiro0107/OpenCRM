-- Fase 10h3 (docs/plano-fase-10-modulos-adicionais.md): atendimento — a equipa, a fila dos pedidos por atribuir, as
-- etiquetas e os prazos (as políticas de SLA do 9c). Só acrescenta: os pedidos que já existem ficam atribuídos e sem prazos.
-- AlterTable
ALTER TABLE "ServiceRequest" ADD COLUMN     "queuedAt" TIMESTAMP(3),
ADD COLUMN     "resolutionDueAt" TIMESTAMP(3),
ADD COLUMN     "resolutionRiskAt" TIMESTAMP(3),
ADD COLUMN     "respondedAt" TIMESTAMP(3),
ADD COLUMN     "responseDueAt" TIMESTAMP(3),
ADD COLUMN     "responseRiskAt" TIMESTAMP(3),
ADD COLUMN     "slaPolicyId" TEXT;

-- AlterTable
ALTER TABLE "SlaPolicy" ADD COLUMN     "forRequests" BOOLEAN;

-- CreateTable
CREATE TABLE "ServiceAgent" (
    "userId" TEXT NOT NULL,
    "lastAssignedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceAgent_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "ServiceTag" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL DEFAULT '',
    "color" TEXT NOT NULL DEFAULT 'slate',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceTag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceRequestTag" (
    "requestId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceRequestTag_pkey" PRIMARY KEY ("requestId","tagId")
);

-- CreateIndex
CREATE UNIQUE INDEX "ServiceTag_nameKey_key" ON "ServiceTag"("nameKey");

-- CreateIndex
CREATE INDEX "ServiceTag_nameKey_id_idx" ON "ServiceTag"("nameKey", "id");

-- CreateIndex
CREATE INDEX "ServiceRequestTag_tagId_idx" ON "ServiceRequestTag"("tagId");

-- CreateIndex
CREATE INDEX "ServiceRequest_queuedAt_idx" ON "ServiceRequest"("queuedAt");

-- CreateIndex
CREATE INDEX "ServiceRequest_slaPolicyId_idx" ON "ServiceRequest"("slaPolicyId");

-- CreateIndex
CREATE INDEX "ServiceRequest_responseDueAt_idx" ON "ServiceRequest"("responseDueAt");

-- CreateIndex
CREATE INDEX "ServiceRequest_resolutionDueAt_idx" ON "ServiceRequest"("resolutionDueAt");

-- CreateIndex
CREATE UNIQUE INDEX "SlaPolicy_forRequests_key" ON "SlaPolicy"("forRequests");

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_slaPolicyId_fkey" FOREIGN KEY ("slaPolicyId") REFERENCES "SlaPolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceAgent" ADD CONSTRAINT "ServiceAgent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequestTag" ADD CONSTRAINT "ServiceRequestTag_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ServiceRequest"("workItemId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequestTag" ADD CONSTRAINT "ServiceRequestTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "ServiceTag"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- Regras que o Prisma não exprime.
-- Verdadeiro na política dos pedidos, vazio nas outras: o índice único deixa no máximo uma.
ALTER TABLE "SlaPolicy" ADD CONSTRAINT "SlaPolicy_forRequests_check" CHECK ("forRequests" IS NULL OR "forRequests");

-- Prazos só com política; o momento de risco existe com o prazo e nunca depois dele (como nas assistências).
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_sla_check" CHECK (
  ("slaPolicyId" IS NOT NULL OR ("responseDueAt" IS NULL AND "resolutionDueAt" IS NULL))
  AND (("responseDueAt" IS NULL) = ("responseRiskAt" IS NULL))
  AND (("resolutionDueAt" IS NULL) = ("resolutionRiskAt" IS NULL))
  AND ("responseRiskAt" IS NULL OR "responseRiskAt" <= "responseDueAt")
  AND ("resolutionRiskAt" IS NULL OR "resolutionRiskAt" <= "resolutionDueAt"));

ALTER TABLE "ServiceTag" ADD CONSTRAINT "ServiceTag_name_check" CHECK (btrim("name") <> '' AND length("name") <= 40);
ALTER TABLE "ServiceTag" ADD CONSTRAINT "ServiceTag_color_check" CHECK ("color" ~ '^[a-z]{1,20}$');

-- Nome sem acentos, em minúsculas e sem espaços nas pontas: único e para a pesquisa.
CREATE FUNCTION "service_tag_chave"() RETURNS trigger AS $$
BEGIN
  NEW."nameKey" := lower(unaccent(btrim(NEW."name")));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ServiceTag_chave"
  BEFORE INSERT OR UPDATE OF "name" ON "ServiceTag"
  FOR EACH ROW EXECUTE FUNCTION "service_tag_chave"();

-- Resposta: a primeira vez que a assistência ou o pedido sai do estado «por fazer» («Novo»), venha a mudança de onde
-- vier. Voltar a «por fazer» não a apaga.
CREATE OR REPLACE FUNCTION "work_item_respondeu"() RETURNS trigger AS $$
BEGIN
  IF NEW."status"::text <> 'PENDING' THEN
    UPDATE "ServiceCase" SET "respondedAt" = now() AT TIME ZONE 'UTC'
      WHERE "workItemId" = NEW."id" AND "respondedAt" IS NULL;
    UPDATE "ServiceRequest" SET "respondedAt" = now() AT TIME ZONE 'UTC'
      WHERE "workItemId" = NEW."id" AND "respondedAt" IS NULL;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Pedido criado num item que já não está «Novo»: respondeu ao criar.
CREATE FUNCTION "service_request_respondeu"() RETURNS trigger AS $$
BEGIN
  IF NEW."respondedAt" IS NULL AND EXISTS (
    SELECT 1 FROM "WorkItem" w WHERE w."id" = NEW."workItemId" AND w."status"::text <> 'PENDING'
  ) THEN
    NEW."respondedAt" := now() AT TIME ZONE 'UTC';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ServiceRequest_respondeu"
  BEFORE INSERT ON "ServiceRequest"
  FOR EACH ROW EXECUTE FUNCTION "service_request_respondeu"();

-- Os pedidos que já existem e já saíram de «Novo»: a resposta é a primeira resposta ao cliente (ou, sem ela, a última
-- mudança do pedido, a melhor aproximação que há).
UPDATE "ServiceRequest" r SET "respondedAt" = COALESCE(r."firstResponseAt", r."updatedAt")
  FROM "WorkItem" w
  WHERE w."id" = r."workItemId" AND w."status"::text <> 'PENDING' AND r."respondedAt" IS NULL;

-- A regra do sistema «Avisar SLA falhado» (9c) fica só para as assistências: sem isto, passava a criar tarefas urgentes
-- também nos pedidos de atendimento. Só se ninguém lhe mudou as condições.
UPDATE "AutomationRule"
  SET "conditions" = '[{"field":"typeId","operator":"eq","value":"ASSISTENCIA"}]'::jsonb
  WHERE "systemKey" = 'sla.resolution_breached' AND "conditions" = '[]'::jsonb;
