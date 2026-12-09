-- CreateTable
CREATE TABLE "ChecklistTemplate" (
    "typeId" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChecklistTemplate_pkey" PRIMARY KEY ("typeId")
);

-- CreateTable
CREATE TABLE "ChecklistTemplateItem" (
    "id" TEXT NOT NULL,
    "typeId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,

    CONSTRAINT "ChecklistTemplateItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskChecklistItem" (
    "id" TEXT NOT NULL,
    "workItemId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "fromTemplate" BOOLEAN NOT NULL DEFAULT false,
    "checkedAt" TIMESTAMP(3),
    "checkedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskChecklistItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChecklistTemplateItem_typeId_sortOrder_idx" ON "ChecklistTemplateItem"("typeId", "sortOrder");

-- CreateIndex
CREATE INDEX "TaskChecklistItem_workItemId_sortOrder_idx" ON "TaskChecklistItem"("workItemId", "sortOrder");

-- AddForeignKey
ALTER TABLE "ChecklistTemplate" ADD CONSTRAINT "ChecklistTemplate_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "WorkItemType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChecklistTemplateItem" ADD CONSTRAINT "ChecklistTemplateItem_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "ChecklistTemplate"("typeId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskChecklistItem" ADD CONSTRAINT "TaskChecklistItem_workItemId_fkey" FOREIGN KEY ("workItemId") REFERENCES "WorkItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskChecklistItem" ADD CONSTRAINT "TaskChecklistItem_checkedById_fkey" FOREIGN KEY ("checkedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Regras que o Prisma não exprime (Fase 9e).
-- Textos dos itens: de 1 a 200 caracteres, sem ser só espaços.
ALTER TABLE "ChecklistTemplateItem" ADD CONSTRAINT "ChecklistTemplateItem_label_check" CHECK (
  char_length("label") <= 200 AND btrim("label") <> '');
ALTER TABLE "TaskChecklistItem" ADD CONSTRAINT "TaskChecklistItem_label_check" CHECK (
  char_length("label") <= 200 AND btrim("label") <> '');

-- Marcado: quando e por quem, os dois ou nenhum.
ALTER TABLE "TaskChecklistItem" ADD CONSTRAINT "TaskChecklistItem_checked_check" CHECK (
  ("checkedAt" IS NULL) = ("checkedById" IS NULL));
