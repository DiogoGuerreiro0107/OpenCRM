-- Fase 8a (docs/plano-fase-8-propostas.md): propostas internas com linhas únicas e mensais, custos e margem.

-- CreateEnum
CREATE TYPE "ProposalStatus" AS ENUM ('DRAFT', 'READY', 'SENT', 'ACCEPTED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ProposalLineBilling" AS ENUM ('ONE_OFF', 'MONTHLY');

-- AlterEnum
ALTER TYPE "TimelineEntityType" ADD VALUE 'PROPOSAL';

-- CreateTable
CREATE TABLE "Proposal" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "status" "ProposalStatus" NOT NULL DEFAULT 'DRAFT',
    "companyId" TEXT,
    "contactId" TEXT,
    "dealId" TEXT,
    "assigneeId" TEXT,
    "validUntil" DATE,
    "termMonths" INTEGER,
    "externalReference" TEXT,
    "notes" TEXT,
    "oneOffSubtotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "oneOffVat" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "oneOffTotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "oneOffCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "monthlySubtotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "monthlyVat" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "monthlyTotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "monthlyCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "preparedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "rejectReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "searchText" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "Proposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProposalLine" (
    "id" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "productId" TEXT,
    "sku" TEXT,
    "description" TEXT NOT NULL,
    "billing" "ProposalLineBilling" NOT NULL DEFAULT 'ONE_OFF',
    "quantity" DECIMAL(12,2) NOT NULL,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "discountPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "vatRate" DECIMAL(5,2) NOT NULL,
    "unitCost" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "lineTotal" DECIMAL(14,2) NOT NULL,
    "lineCost" DECIMAL(14,2) NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProposalLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Proposal_number_key" ON "Proposal"("number");

-- CreateIndex
CREATE INDEX "Proposal_status_createdAt_idx" ON "Proposal"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Proposal_createdAt_id_idx" ON "Proposal"("createdAt", "id");

-- CreateIndex
CREATE INDEX "Proposal_companyId_idx" ON "Proposal"("companyId");

-- CreateIndex
CREATE INDEX "Proposal_contactId_idx" ON "Proposal"("contactId");

-- CreateIndex
CREATE INDEX "Proposal_dealId_idx" ON "Proposal"("dealId");

-- CreateIndex
CREATE INDEX "Proposal_assigneeId_idx" ON "Proposal"("assigneeId");

-- CreateIndex
CREATE INDEX "Proposal_searchText_idx" ON "Proposal" USING GIN ("searchText" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "ProposalLine_proposalId_position_idx" ON "ProposalLine"("proposalId", "position");

-- CreateIndex
CREATE INDEX "ProposalLine_productId_idx" ON "ProposalLine"("productId");

-- AddForeignKey
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProposalLine" ADD CONSTRAINT "ProposalLine_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProposalLine" ADD CONSTRAINT "ProposalLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Cliente: empresa e/ou contacto, pelo menos um. Título com texto.
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_tem_cliente"
  CHECK ("companyId" IS NOT NULL OR "contactId" IS NOT NULL);
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_titulo"
  CHECK (length(btrim("title")) > 0);

-- As datas acompanham o estado: preparada (deixa de ser rascunho), enviada, aceite, rejeitada (com motivo).
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_datas_do_estado"
  CHECK ((("status" = 'DRAFT') = ("preparedAt" IS NULL))
     AND (("status" IN ('SENT', 'ACCEPTED', 'REJECTED')) = ("sentAt" IS NOT NULL))
     AND (("status" = 'ACCEPTED') = ("acceptedAt" IS NOT NULL))
     AND (("status" = 'REJECTED') = ("rejectedAt" IS NOT NULL AND "rejectReason" IS NOT NULL)));

-- Duração do contrato: 1 a 120 meses.
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_duracao"
  CHECK ("termMonths" IS NULL OR ("termMonths" >= 1 AND "termMonths" <= 120));

-- Totais nunca negativos, e total = sem IVA + IVA, em cada periodicidade.
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_totais"
  CHECK ("oneOffSubtotal" >= 0 AND "oneOffVat" >= 0 AND "oneOffCost" >= 0 AND "oneOffTotal" = "oneOffSubtotal" + "oneOffVat"
     AND "monthlySubtotal" >= 0 AND "monthlyVat" >= 0 AND "monthlyCost" >= 0 AND "monthlyTotal" = "monthlySubtotal" + "monthlyVat");

-- Limites das linhas, e as contas da linha (arredondadas a cêntimos como o servidor as faz).
ALTER TABLE "ProposalLine" ADD CONSTRAINT "ProposalLine_limites"
  CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "discountPct" >= 0 AND "discountPct" <= 100
         AND "vatRate" >= 0 AND "vatRate" <= 100 AND "unitCost" >= 0 AND "position" >= 0);
ALTER TABLE "ProposalLine" ADD CONSTRAINT "ProposalLine_contas"
  CHECK ("lineTotal" = round("quantity" * "unitPrice" * (100 - "discountPct") / 100, 2)
     AND "lineCost" = round("quantity" * "unitCost", 2));

-- Texto de pesquisa da proposta: número («pi-0001»), título e referência externa. Os nomes do cliente pesquisam-se no
-- texto da empresa e do contacto (já mantido por trigger nessas tabelas).
CREATE FUNCTION "proposal_texto_pesquisa"() RETURNS trigger AS $$
BEGIN
  NEW."searchText" := lower(unaccent(concat_ws(' ', 'pi-' || lpad(NEW."number"::text, 4, '0'), NEW."title", NEW."externalReference")));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Proposal_texto_pesquisa"
  BEFORE INSERT OR UPDATE ON "Proposal"
  FOR EACH ROW EXECUTE FUNCTION "proposal_texto_pesquisa"();
