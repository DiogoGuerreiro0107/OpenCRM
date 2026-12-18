-- Fase F3a: funções do utilizador nas fórmulas (docs/plano-fase-f-campos-formulas.md).

-- CreateTable
CREATE TABLE "FormulaFunction" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "params" JSONB NOT NULL DEFAULT '[]',
    "returns" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "example" TEXT,
    "body" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FormulaFunction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FormulaFunction_name_key" ON "FormulaFunction"("name");

-- AddForeignKey
ALTER TABLE "FormulaFunction" ADD CONSTRAINT "FormulaFunction_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- O que o serviço já garante, também na base (Fase F3a).
ALTER TABLE "FormulaFunction" ADD CONSTRAINT "FormulaFunction_name_check" CHECK ("name" ~ '^[A-Z][A-Z0-9_]{0,39}$');
ALTER TABLE "FormulaFunction" ADD CONSTRAINT "FormulaFunction_params_check" CHECK (jsonb_typeof("params") = 'array' AND jsonb_array_length("params") <= 10);
ALTER TABLE "FormulaFunction" ADD CONSTRAINT "FormulaFunction_returns_check" CHECK ("returns" IN ('text', 'number', 'date', 'boolean', 'list', 'any'));
ALTER TABLE "FormulaFunction" ADD CONSTRAINT "FormulaFunction_text_check" CHECK (
  btrim("description") <> '' AND char_length("description") <= 500
  AND ("example" IS NULL OR char_length("example") <= 200)
  AND btrim("body") <> '' AND char_length("body") <= 2000
);
