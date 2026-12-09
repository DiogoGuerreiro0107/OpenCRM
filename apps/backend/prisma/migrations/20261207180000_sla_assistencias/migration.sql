-- Fase 9c (docs/plano-fase-9-extras.md): SLA das assistências — políticas com prazos por prioridade, a política dos
-- contratos e os prazos de cada assistência. Só acrescenta: as assistências que já existem ficam sem SLA.
-- AlterTable
ALTER TABLE "Contract" ADD COLUMN     "slaPolicyId" TEXT;

-- AlterTable
ALTER TABLE "ServiceCase" ADD COLUMN     "resolutionDueAt" TIMESTAMP(3),
ADD COLUMN     "resolutionRiskAt" TIMESTAMP(3),
ADD COLUMN     "respondedAt" TIMESTAMP(3),
ADD COLUMN     "responseDueAt" TIMESTAMP(3),
ADD COLUMN     "responseRiskAt" TIMESTAMP(3),
ADD COLUMN     "slaPolicyId" TEXT;

-- CreateTable
CREATE TABLE "SlaPolicy" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL DEFAULT '',
    "businessHours" BOOLEAN NOT NULL DEFAULT true,
    "isDefault" BOOLEAN,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SlaPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SlaTarget" (
    "policyId" TEXT NOT NULL,
    "priority" "WorkItemPriority" NOT NULL,
    "responseMinutes" INTEGER,
    "resolutionMinutes" INTEGER,

    CONSTRAINT "SlaTarget_pkey" PRIMARY KEY ("policyId","priority")
);

-- CreateIndex
CREATE UNIQUE INDEX "SlaPolicy_nameKey_key" ON "SlaPolicy"("nameKey");

-- CreateIndex
CREATE UNIQUE INDEX "SlaPolicy_isDefault_key" ON "SlaPolicy"("isDefault");

-- CreateIndex
CREATE INDEX "SlaPolicy_nameKey_id_idx" ON "SlaPolicy"("nameKey", "id");

-- CreateIndex
CREATE INDEX "Contract_slaPolicyId_idx" ON "Contract"("slaPolicyId");

-- CreateIndex
CREATE INDEX "ServiceCase_slaPolicyId_idx" ON "ServiceCase"("slaPolicyId");

-- CreateIndex
CREATE INDEX "ServiceCase_responseDueAt_idx" ON "ServiceCase"("responseDueAt");

-- CreateIndex
CREATE INDEX "ServiceCase_resolutionDueAt_idx" ON "ServiceCase"("resolutionDueAt");

-- AddForeignKey
ALTER TABLE "ServiceCase" ADD CONSTRAINT "ServiceCase_slaPolicyId_fkey" FOREIGN KEY ("slaPolicyId") REFERENCES "SlaPolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_slaPolicyId_fkey" FOREIGN KEY ("slaPolicyId") REFERENCES "SlaPolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SlaTarget" ADD CONSTRAINT "SlaTarget_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "SlaPolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Regras que o Prisma não exprime.
ALTER TABLE "SlaPolicy" ADD CONSTRAINT "SlaPolicy_name_check" CHECK (btrim("name") <> '');
-- Verdadeiro na geral, vazio nas outras: o índice único deixa no máximo uma geral.
ALTER TABLE "SlaPolicy" ADD CONSTRAINT "SlaPolicy_isDefault_check" CHECK ("isDefault" IS NULL OR "isDefault");

-- Objetivos de 1 minuto a 60 dias; responder nunca depois de resolver.
ALTER TABLE "SlaTarget" ADD CONSTRAINT "SlaTarget_minutes_check" CHECK (
  ("responseMinutes" IS NULL OR "responseMinutes" BETWEEN 1 AND 86400)
  AND ("resolutionMinutes" IS NULL OR "resolutionMinutes" BETWEEN 1 AND 86400)
  AND ("responseMinutes" IS NULL OR "resolutionMinutes" IS NULL OR "responseMinutes" <= "resolutionMinutes"));

-- Prazos só com política; o momento de risco existe com o prazo e nunca depois dele.
ALTER TABLE "ServiceCase" ADD CONSTRAINT "ServiceCase_sla_check" CHECK (
  ("slaPolicyId" IS NOT NULL OR ("responseDueAt" IS NULL AND "resolutionDueAt" IS NULL))
  AND (("responseDueAt" IS NULL) = ("responseRiskAt" IS NULL))
  AND (("resolutionDueAt" IS NULL) = ("resolutionRiskAt" IS NULL))
  AND ("responseRiskAt" IS NULL OR "responseRiskAt" <= "responseDueAt")
  AND ("resolutionRiskAt" IS NULL OR "resolutionRiskAt" <= "resolutionDueAt"));

-- Nome sem acentos, em minúsculas e sem espaços nas pontas: único e para a pesquisa.
CREATE FUNCTION "sla_policy_chave"() RETURNS trigger AS $$
BEGIN
  NEW."nameKey" := lower(unaccent(btrim(NEW."name")));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SlaPolicy_chave"
  BEFORE INSERT OR UPDATE OF "name" ON "SlaPolicy"
  FOR EACH ROW EXECUTE FUNCTION "sla_policy_chave"();

-- Resposta: a primeira vez que a assistência sai do estado «por fazer», venha a mudança de onde vier (UTC, como as
-- restantes colunas). Voltar a «por fazer» não a apaga.
CREATE FUNCTION "work_item_respondeu"() RETURNS trigger AS $$
BEGIN
  IF NEW."status"::text <> 'PENDING' THEN
    UPDATE "ServiceCase" SET "respondedAt" = now() AT TIME ZONE 'UTC'
      WHERE "workItemId" = NEW."id" AND "respondedAt" IS NULL;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "WorkItem_respondeu"
  AFTER UPDATE OF "status" ON "WorkItem"
  FOR EACH ROW EXECUTE FUNCTION "work_item_respondeu"();

-- Assistência criada numa tarefa que já não está por fazer: respondeu ao criar.
CREATE FUNCTION "service_case_respondeu"() RETURNS trigger AS $$
BEGIN
  IF NEW."respondedAt" IS NULL AND EXISTS (
    SELECT 1 FROM "WorkItem" w WHERE w."id" = NEW."workItemId" AND w."status"::text <> 'PENDING'
  ) THEN
    NEW."respondedAt" := now() AT TIME ZONE 'UTC';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ServiceCase_respondeu"
  BEFORE INSERT ON "ServiceCase"
  FOR EACH ROW EXECUTE FUNCTION "service_case_respondeu"();
