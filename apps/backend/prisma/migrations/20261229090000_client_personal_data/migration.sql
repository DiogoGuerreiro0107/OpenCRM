-- Fase 10c2: dados pessoais dos clientes e conservação.

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "anonymizedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "EmailMessage" ADD COLUMN     "redactedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "anonymizedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "RetentionSetting" (
    "category" TEXT NOT NULL,
    "days" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RetentionSetting_pkey" PRIMARY KEY ("category")
);

-- Um registo anonimizado já não tem por onde se identificar nem associar (emails e chamadas novas).
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_anonymized_check" CHECK ("anonymizedAt" IS NULL OR ("email" IS NULL AND "phone" IS NULL AND "mobilePhone" IS NULL));
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_anonymized_check" CHECK ("anonymizedAt" IS NULL OR ("email" IS NULL AND "phone" IS NULL));

-- Prazo de conservação da auditoria: o trigger continua a recusar UPDATE e DELETE, menos o DELETE pedido pela tarefa
-- da conservação (que declara o limite na transação, com set_config local) e nunca de linhas com menos de 365 dias.
CREATE OR REPLACE FUNCTION "audit_event_imutavel"() RETURNS trigger AS $$
DECLARE
  purge_setting TEXT := NULLIF(current_setting('opencrm.audit_purge_before', true), '');
BEGIN
  IF TG_OP = 'DELETE' AND purge_setting IS NOT NULL
     AND OLD."createdAt" < LEAST(purge_setting::timestamptz AT TIME ZONE 'UTC', (now() AT TIME ZONE 'UTC') - interval '365 days') THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'AuditEvent é só de acrescentar (% recusado)', TG_OP;
END;
$$ LANGUAGE plpgsql;
