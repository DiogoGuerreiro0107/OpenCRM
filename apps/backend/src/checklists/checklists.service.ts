import { BadRequestException, ConflictException, Injectable, NotFoundException, OnModuleInit } from "@nestjs/common";
import { Prisma, WorkItemStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { TaskDoneContext, TaskWriteChange, TasksService } from "../tasks/tasks.service";
import { isOpenStatus } from "../tasks/work-item-status";
import { lockedTransaction } from "../common/locked-transaction";
import { ChecklistTemplateDto, UpdateChecklistItemDto } from "./dto/checklist.dto";
import { MAX_TASK_ITEMS, cleanLabel, staysOnTypeChange, uncheckedAfter } from "./checklist-rules";

type Tx = Prisma.TransactionClient;

const ITEM_SELECT = {
  id: true,
  label: true,
  sortOrder: true,
  fromTemplate: true,
  checkedAt: true,
  checkedBy: { select: { id: true, name: true } },
} satisfies Prisma.TaskChecklistItemSelect;

/**
 * Checklists (módulo `checklists`, Fase 9e, docs/plano-fase-9-extras.md). O modelo de um tipo copia-se para cada
 * tarefa nova desse tipo; os itens marcam-se com quem e quando; com o modelo obrigatório, a tarefa só se conclui com a
 * checklist completa. Mexer na checklist e concluir trancam a linha da tarefa: um não passa pelo meio do outro.
 */
@Injectable()
export class ChecklistsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly tasks: TasksService,
  ) {}

  onModuleInit() {
    this.tasks.registerWriteHook((taskId, change) => this.afterTaskWrite(taskId, change));
    this.tasks.registerDoneGuard((tx, context) => this.assertCanConclude(tx, context));
  }

  private get enabled() {
    return this.modules.isEnabled("checklists");
  }

  // ---------------------------------------------------------------- modelos

  async getTemplate(typeId: string) {
    const type = await this.prisma.workItemType.findUnique({ where: { id: typeId }, select: { id: true } });
    if (!type) throw new NotFoundException("Tipo de tarefa não encontrado");
    return this.templateView(this.prisma, typeId);
  }

  /** Substitui o modelo (só vale para as tarefas criadas daqui para a frente). */
  async setTemplate(typeId: string, dto: ChecklistTemplateDto) {
    const type = await this.prisma.workItemType.findUnique({ where: { id: typeId }, select: { id: true } });
    if (!type) throw new NotFoundException("Tipo de tarefa não encontrado");
    return this.prisma.$transaction(async (tx) => {
      await tx.checklistTemplate.upsert({ where: { typeId }, create: { typeId, required: dto.required }, update: { required: dto.required } });
      await tx.checklistTemplateItem.deleteMany({ where: { typeId } });
      await tx.checklistTemplateItem.createMany({ data: dto.items.map((item, sortOrder) => ({ typeId, label: cleanLabel(item.label), sortOrder })) });
      return this.templateView(tx, typeId);
    });
  }

  private async templateView(db: Tx, typeId: string) {
    const template = await db.checklistTemplate.findUnique({
      where: { typeId },
      select: { required: true, items: { orderBy: { sortOrder: "asc" }, select: { id: true, label: true } } },
    });
    return { typeId, required: template?.required ?? false, items: template?.items ?? [] };
  }

  // ---------------------------------------------------------------- checklist da tarefa

  async getForTask(taskId: string) {
    const task = await this.prisma.workItem.findUnique({ where: { id: taskId }, select: { typeId: true } });
    if (!task) throw new NotFoundException("Tarefa não encontrada");
    return this.taskView(this.prisma, taskId, task.typeId);
  }

  async addItem(taskId: string, label: string) {
    return this.withOpenTask(taskId, async (tx, typeId) => {
      const last = await tx.taskChecklistItem.aggregate({ where: { workItemId: taskId }, _max: { sortOrder: true }, _count: { _all: true } });
      if (last._count._all >= MAX_TASK_ITEMS) throw new BadRequestException(`Uma checklist tem no máximo ${MAX_TASK_ITEMS} itens`);
      await tx.taskChecklistItem.create({ data: { workItemId: taskId, label: cleanLabel(label), sortOrder: (last._max.sortOrder ?? -1) + 1 } });
      return this.taskView(tx, taskId, typeId);
    });
  }

  async updateItem(taskId: string, itemId: string, dto: UpdateChecklistItemDto, userId: string) {
    return this.withOpenTask(taskId, async (tx, typeId) => {
      const item = await this.itemOf(tx, taskId, itemId);
      const data: Prisma.TaskChecklistItemUncheckedUpdateInput = {};
      if (dto.label !== undefined) data.label = cleanLabel(dto.label);
      // Marcar outra vez um item marcado não muda quem nem quando.
      if (dto.checked === true && !item.checkedAt) Object.assign(data, { checkedAt: new Date(), checkedById: userId });
      if (dto.checked === false) Object.assign(data, { checkedAt: null, checkedById: null });
      await tx.taskChecklistItem.update({ where: { id: itemId }, data });
      return this.taskView(tx, taskId, typeId);
    });
  }

  async removeItem(taskId: string, itemId: string) {
    return this.withOpenTask(taskId, async (tx, typeId) => {
      const item = await this.itemOf(tx, taskId, itemId);
      if (item.fromTemplate && (await this.isRequired(tx, typeId))) {
        throw new ConflictException("Os itens da checklist obrigatória não se apagam: marca-os");
      }
      await tx.taskChecklistItem.delete({ where: { id: itemId } });
      return this.taskView(tx, taskId, typeId);
    });
  }

  /** Tranca a tarefa e confirma que está em aberto (fechada, a checklist fica como registo). */
  private withOpenTask<T>(taskId: string, fn: (tx: Tx, typeId: string) => Promise<T>) {
    return lockedTransaction(this.prisma, async (tx) => {
      const [task] = await tx.$queryRaw<Array<{ status: WorkItemStatus; typeId: string }>>`
        SELECT status, "typeId" FROM "WorkItem" WHERE id = ${taskId} FOR UPDATE`;
      if (!task) throw new NotFoundException("Tarefa não encontrada");
      if (!isOpenStatus(task.status)) throw new ConflictException("A tarefa está fechada: reabre-a para mudar a checklist");
      return fn(tx, task.typeId);
    });
  }

  private async itemOf(tx: Tx, taskId: string, itemId: string) {
    const item = await tx.taskChecklistItem.findFirst({ where: { id: itemId, workItemId: taskId }, select: { fromTemplate: true, checkedAt: true } });
    if (!item) throw new NotFoundException("Item da checklist não encontrado");
    return item;
  }

  private async isRequired(db: Tx, typeId: string) {
    return (await db.checklistTemplate.findUnique({ where: { typeId }, select: { required: true } }))?.required ?? false;
  }

  private async taskView(db: Tx, taskId: string, typeId: string) {
    const [required, items] = await Promise.all([
      this.isRequired(db, typeId),
      db.taskChecklistItem.findMany({ where: { workItemId: taskId }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], select: ITEM_SELECT }),
    ]);
    return { taskId, required, items };
  }

  // ---------------------------------------------------------------- ganchos das tarefas

  /**
   * Copia o modelo para a tarefa nova; ao mudar o tipo de uma tarefa que estava em aberto (mesmo que se conclua na
   * mesma escrita, como o portão contou), troca os itens do modelo por marcar.
   */
  private async afterTaskWrite(taskId: string, change: TaskWriteChange) {
    if (!this.enabled) return;
    const typeChanged = !change.created && change.changedFields.includes("typeId");
    if (!change.created && !typeChanged) return;
    await lockedTransaction(this.prisma, async (tx) => {
      const [task] = await tx.$queryRaw<Array<{ status: WorkItemStatus; typeId: string }>>`
        SELECT status, "typeId" FROM "WorkItem" WHERE id = ${taskId} FOR UPDATE`;
      if (!task) return;
      const existing = await tx.taskChecklistItem.findMany({ where: { workItemId: taskId }, select: { id: true, fromTemplate: true, checkedAt: true, sortOrder: true } });
      if (change.created) {
        if (existing.length > 0) return; // já copiado
      } else {
        // O tipo lê-se agora, sob o trinco: com duas mudanças ao mesmo tempo, vale o que ficou.
        if (!change.previousStatus || !isOpenStatus(change.previousStatus)) return;
        const leaving = existing.filter((i) => !staysOnTypeChange({ fromTemplate: i.fromTemplate, checked: !!i.checkedAt }));
        if (leaving.length > 0) await tx.taskChecklistItem.deleteMany({ where: { id: { in: leaving.map((i) => i.id) } } });
      }
      const template = await tx.checklistTemplateItem.findMany({ where: { typeId: task.typeId }, orderBy: { sortOrder: "asc" }, select: { label: true } });
      const start = existing.reduce((max, i) => Math.max(max, i.sortOrder), -1) + 1;
      await tx.taskChecklistItem.createMany({
        data: template.map((t, n) => ({ workItemId: taskId, label: t.label, sortOrder: start + n, fromTemplate: true })),
      });
    });
  }

  /** Portão: um tipo com checklist obrigatória só se conclui com todos os itens marcados. */
  private async assertCanConclude(tx: Tx, { taskId, typeId, typeChanged }: TaskDoneContext) {
    if (!this.enabled) return;
    const template = await tx.checklistTemplate.findUnique({ where: { typeId }, select: { required: true, _count: { select: { items: true } } } });
    if (!template?.required) return;
    if (!taskId) {
      if (template._count.items > 0) {
        throw new BadRequestException("Este tipo tem checklist obrigatória: cria a tarefa em aberto e marca os itens antes de a concluir");
      }
      return;
    }
    const items = await tx.taskChecklistItem.findMany({ where: { workItemId: taskId }, select: { fromTemplate: true, checkedAt: true } });
    const states = items.map((i) => ({ fromTemplate: i.fromTemplate, checked: !!i.checkedAt }));
    const missing = uncheckedAfter(states, typeChanged ? { newTemplateItems: template._count.items } : null);
    if (missing > 0) {
      const total = typeChanged ? states.filter(staysOnTypeChange).length + template._count.items : states.length;
      throw new BadRequestException(`A checklist tem de estar completa para concluir: falta${missing === 1 ? "" : "m"} ${missing} de ${total} ite${total === 1 ? "m" : "ns"}`);
    }
  }
}
