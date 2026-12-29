-- Fase 10d1: férias e ausências (docs/plano-fase-10-modulos-adicionais.md). Módulo opcional `ferias`.

-- CreateEnum
CREATE TYPE "LeaveUnit" AS ENUM ('WORKING_DAYS', 'CALENDAR_DAYS');

-- CreateEnum
CREATE TYPE "LeaveStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LeaveLedgerKind" AS ENUM ('GRANT', 'ADJUST', 'USE', 'RETURN');

-- CreateEnum
CREATE TYPE "HolidayKind" AS ENUM ('NATIONAL', 'COMPANY');

-- CreateTable
CREATE TABLE "LeaveType" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#2563eb',
    "unit" "LeaveUnit" NOT NULL DEFAULT 'WORKING_DAYS',
    "requiresApproval" BOOLEAN NOT NULL DEFAULT true,
    "deductsBalance" BOOLEAN NOT NULL DEFAULT false,
    "sensitive" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Holiday" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "HolidayKind" NOT NULL DEFAULT 'COMPANY',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Holiday_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeavePolicy" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "annualDays" DECIMAL(5,1) NOT NULL DEFAULT 22,
    "allowNegative" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeavePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveRequest" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "typeId" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "startHalf" BOOLEAN NOT NULL DEFAULT false,
    "endHalf" BOOLEAN NOT NULL DEFAULT false,
    "days" DECIMAL(5,1) NOT NULL,
    "status" "LeaveStatus" NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "decisionNote" TEXT,
    "createdById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveLedgerEntry" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "kind" "LeaveLedgerKind" NOT NULL,
    "days" DECIMAL(5,1) NOT NULL,
    "requestId" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeaveLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LeaveType_name_key" ON "LeaveType"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Holiday_date_key" ON "Holiday"("date");

-- CreateIndex
CREATE INDEX "LeaveRequest_userId_startDate_idx" ON "LeaveRequest"("userId", "startDate");

-- CreateIndex
CREATE INDEX "LeaveRequest_status_startDate_idx" ON "LeaveRequest"("status", "startDate");

-- CreateIndex
CREATE INDEX "LeaveLedgerEntry_userId_year_idx" ON "LeaveLedgerEntry"("userId", "year");

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "LeaveType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveLedgerEntry" ADD CONSTRAINT "LeaveLedgerEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveLedgerEntry" ADD CONSTRAINT "LeaveLedgerEntry_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "LeaveRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveLedgerEntry" ADD CONSTRAINT "LeaveLedgerEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Um pedido: o fim não é antes do início, não atravessa o ano (faz-se um em cada ano), tem dias e, num só dia, não tem
-- os dois meios-dias.
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_datas_check" CHECK (
  "endDate" >= "startDate"
  AND EXTRACT(YEAR FROM "startDate") = EXTRACT(YEAR FROM "endDate")
  AND "days" > 0
  AND NOT ("startDate" = "endDate" AND "startHalf" AND "endHalf")
);

-- Os movimentos do saldo: o direito do ano (sem pedido, não negativo), o acerto (sem pedido, com nota), o gozo de um
-- pedido (negativo) e a devolução de um pedido cancelado (positiva).
ALTER TABLE "LeaveLedgerEntry" ADD CONSTRAINT "LeaveLedgerEntry_movimento_check" CHECK (
  ("kind" = 'GRANT' AND "days" >= 0 AND "requestId" IS NULL)
  OR ("kind" = 'ADJUST' AND "days" <> 0 AND "requestId" IS NULL AND "note" IS NOT NULL)
  OR ("kind" = 'USE' AND "days" < 0 AND "requestId" IS NOT NULL)
  OR ("kind" = 'RETURN' AND "days" > 0 AND "requestId" IS NOT NULL)
);

-- Um só direito por pessoa e ano; um só gozo e uma só devolução por pedido (dois pedidos ao mesmo tempo não lançam
-- duas vezes).
CREATE UNIQUE INDEX "LeaveLedgerEntry_um_direito_por_ano" ON "LeaveLedgerEntry"("userId", "year") WHERE "kind" = 'GRANT';
CREATE UNIQUE INDEX "LeaveLedgerEntry_um_por_pedido" ON "LeaveLedgerEntry"("requestId", "kind") WHERE "requestId" IS NOT NULL;

-- Como o stock: os movimentos nunca se alteram nem se apagam (um erro corrige-se com um acerto).
CREATE FUNCTION "leave_ledger_imutavel"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Os movimentos do saldo das férias não se alteram nem se apagam (% recusado)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "LeaveLedgerEntry_sem_update_delete"
  BEFORE UPDATE OR DELETE ON "LeaveLedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION "leave_ledger_imutavel"();

-- A política por omissão e os tipos de ausência iniciais (a rever contra o Código do Trabalho e o contrato coletivo).
INSERT INTO "LeavePolicy" ("id", "annualDays", "allowNegative", "updatedAt") VALUES ('default', 22, false, CURRENT_TIMESTAMP);

INSERT INTO "LeaveType" ("id", "name", "color", "unit", "requiresApproval", "deductsBalance", "sensitive", "sortOrder", "updatedAt") VALUES
  (gen_random_uuid()::text, 'Férias', '#16a34a', 'WORKING_DAYS', true, true, false, 1, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Falta justificada', '#ca8a04', 'WORKING_DAYS', true, false, false, 2, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Doença', '#dc2626', 'CALENDAR_DAYS', false, false, true, 3, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Formação', '#2563eb', 'WORKING_DAYS', true, false, false, 4, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Outra ausência', '#64748b', 'WORKING_DAYS', true, false, false, 5, CURRENT_TIMESTAMP);
