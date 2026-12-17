-- CreateEnum
CREATE TYPE "FieldRuleRunKind" AS ENUM ('APPLY', 'RECOMPUTE');

-- AlterTable
ALTER TABLE "CustomFieldValue" ADD COLUMN     "computeError" TEXT;

-- AlterTable
ALTER TABLE "FieldRuleRun" ADD COLUMN     "kind" "FieldRuleRunKind" NOT NULL DEFAULT 'APPLY';

