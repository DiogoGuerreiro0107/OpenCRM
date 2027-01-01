import { BadRequestException, ConflictException, Injectable, NotFoundException, OnModuleInit } from "@nestjs/common";
import { Prisma, WorkItemStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { AutomationsService } from "../automations/automations.service";
import { WorkItemTypesService } from "../work-item-types/work-item-types.service";
import { OPEN_WORK_ITEM_STATUSES, isOpenStatus } from "./work-item-status";
import { resolveWorkItemStep } from "./work-item-steps";
import { Chain, newChain } from "../automations/registry/engine";
import { DEFAULT_WORK_ITEM_TYPE, SERVICE_CASE_TYPE, SERVICE_REQUEST_TYPE } from "../work-item-types/system-types";
import { stopRunningTimers } from "../time-entries/time-entry-rules";
import { CreateTaskDto } from "./dto/create-task.dto";
import { UpdateTaskDto } from "./dto/update-task.dto";
import { QueryTaskBoardDto, QueryTaskCalendarDto, QueryTasksDto, TaskFiltersDto } from "./dto/query-tasks.dto";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { foldSearch } from "../common/search-text";
import { isTimeZone, isUnknownTimeZoneError } from "../common/time-zone";
import { lockedTransaction } from "../common/locked-transaction";
import { NotificationsService } from "../notifications/notifications.service";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";
import { inAssignees } from "../auth/scope-sql";

const TASK_INCLUDE = {
  type: { select: { id: true, name: true, icon: true, color: true } },
  step: { select: { id: true, name: true, category: true } },
  assignee: { select: { id: true, name: true } },
  contact: { select: { id: true, name: true } },
  company: { select: { id: true, name: true } },
  deal: { select: { id: true, title: true } },
  salesOrder: { select: { id: true, number: true } },
  proposal: { select: { id: true, number: true, title: true } },
  reminders: { orderBy: { remindAt: "asc" as const } },
  /** Série de repetição (Fase 9d); o n.º da tarefa nela vem em `occurrence`. */
  recurrence: {
    select: { id: true, frequency: true, interval: true, mode: true, leadDays: true, endDate: true, maxOccurrences: true, status: true, occurrences: true, nextDueAt: true },
  },
  /** Só para o resumo da checklist (Fase 9e), que `present` calcula. */
  checklistItems: { select: { checkedAt: true } },
};

/** A tarefa como a API a devolve: a checklist vem resumida (quantos itens e quantos marcados). */
function present<T extends { checklistItems: Array<{ checkedAt: Date | null }> }>(task: T) {
  const { checklistItems, ...rest } = task;
  return { ...rest, checklist: { total: checklistItems.length, done: checklistItems.filter((i) => i.checkedAt).length } };
}

/**
 * Chave da lista de tarefas: prazo (as sem prazo no fim — `dueSort` é o prazo ou 9999-12-31, mantido por trigger),
 * depois as criadas mais recentemente, depois id.
 */
const TASK_KEY: KeyField[] = [
  { field: "dueSort", dir: "asc", kind: "date" },
  { field: "createdAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];
const NO_DUE_DATE = new Date("9999-12-31T00:00:00.000Z");
export const CALENDAR_MAX_DAYS = 62;
/** Tarefas por dia que a grelha do mês mostra (o resto aparece como «+N»). */
export const CALENDAR_PER_DAY = 3;

/** O que mudou numa tarefa, para os ganchos (`registerWriteHook`). */
export interface TaskWriteChange {
  created: boolean;
  /** Campos seguidos que mudaram (tipo, estado, prioridade, responsável). */
  changedFields: readonly string[];
  /**
   * Campos que vieram no pedido, mesmo sem mudar: com duas mudanças ao mesmo tempo, a que fica pode achar que não mudou
   * nada (leu o valor antes da outra gravar), e quem depende do valor tem de o ler outra vez.
   */
  requestedFields: readonly string[];
  /** O estado antes da escrita (vazio ao criar). */
  previousStatus?: WorkItemStatus;
}
export type TaskWriteHook = (taskId: string, change: TaskWriteChange) => Promise<void>;

/** O que se vai concluir, para os portões (`registerDoneGuard`). */
export interface TaskDoneContext {
  /** Vazio ao criar uma tarefa já concluída. */
  taskId: string | null;
  /** O tipo com que a tarefa fica. */
  typeId: string;
  /** O tipo muda nesta mesma escrita. */
  typeChanged: boolean;
}
/** Lança para recusar a conclusão. Corre com a linha da tarefa trancada, na transação da escrita. */
export type TaskDoneGuard = (tx: Prisma.TransactionClient, context: TaskDoneContext) => Promise<void>;

/** Horário marcado de uma escrita: `undefined` = não mexer, `null` = limpar. */
function toDate(value: string | null | undefined) {
  return value === undefined ? undefined : value ? new Date(value) : null;
}

/** O fim exige início e não pode ser antes dele (a base de dados confirma com uma restrição CHECK). */
function assertSchedule(start: Date | null | undefined, end: Date | null | undefined) {
  if (end && !start) throw new BadRequestException("Indica o início do horário marcado");
  if (start && end && end < start) throw new BadRequestException("O fim do horário marcado não pode ser antes do início");
}

@Injectable()
export class TasksService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly automations: AutomationsService,
    private readonly types: WorkItemTypesService,
    private readonly modules: ModulesService,
    private readonly notifications: NotificationsService,
    private readonly scopes: ScopesService,
  ) {}

  /** Os filtros da pergunta mais o âmbito de leitura e «As minhas» / «Da minha equipa» (Fase 10b2). */
  private async scopedWhere(query: TaskFiltersDto, viewer?: Viewer): Promise<Prisma.WorkItemWhereInput> {
    return { AND: [this.filtersWhere(query), await this.scopes.workItemWhere(viewer, query.assignedTo)] };
  }

  /** A proposta de uma tarefa (Fase 8c): tem de existir, com o módulo das propostas ligado. */
  private async assertProposal(proposalId: string | null | undefined) {
    // Sem proposta ou `null` (desliga ao editar): nada a verificar.
    if (proposalId == null) return;
    if (!this.modules.isEnabled("propostas")) throw new BadRequestException("O módulo «Propostas internas» está desligado");
    if ((await this.prisma.proposal.count({ where: { id: proposalId } })) === 0) throw new BadRequestException("A proposta não existe");
  }

  /** Filtros comuns à lista e ao quadro por passos. */
  private filtersWhere(query: TaskFiltersDto): Prisma.WorkItemWhereInput {
    const where: Prisma.WorkItemWhereInput = {};
    const term = query.search ? foldSearch(query.search.trim()) : "";
    if (term) where.searchText = { contains: term };
    if (query.status) where.status = query.status;
    if (query.typeId) where.typeId = query.typeId;
    if (query.stepId) where.stepId = query.stepId;
    if (query.priority) where.priority = query.priority;
    if (query.assigneeId) where.assigneeId = query.assigneeId;
    if (query.companyId) where.companyId = query.companyId;
    if (query.contactId) where.contactId = query.contactId;
    if (query.salesOrderId) where.salesOrderId = query.salesOrderId;
    if (query.proposalId) where.proposalId = query.proposalId;
    if (query.from || query.to) {
      where.dueDate = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }

    if (query.overdue === "true" || query.dueToday === "true") {
      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const startOfTomorrow = new Date(startOfToday);
      startOfTomorrow.setDate(startOfTomorrow.getDate() + 1);

      where.status = { in: OPEN_WORK_ITEM_STATUSES };
      where.dueDate = query.overdue === "true" ? { lt: startOfToday } : { gte: startOfToday, lt: startOfTomorrow };
    }
    return where;
  }

  /** Página da lista de tarefas (ou de uma coluna do quadro, com `stepId`). */
  async findAll(query: QueryTasksDto, viewer?: Viewer) {
    const where = await this.scopedWhere(query, viewer);
    return readPage(
      TASK_KEY,
      query,
      (after, take) =>
        this.prisma.workItem.findMany({ where: after ? { AND: [where, after] } : where, orderBy: orderByKey(TASK_KEY), take, include: TASK_INCLUDE }).then((rows) => rows.map(present)),
      // dueSort não sai nas respostas (coluna interna): calcula-se do prazo, como no trigger.
      (task) => [task.dueDate ?? NO_DUE_DATE, task.createdAt, task.id],
    );
  }

  /**
   * Calendário: no intervalo visível, as primeiras CALENDAR_PER_DAY tarefas de cada dia e quantas há em cada dia. O dia
   * de uma tarefa é o do seu momento na agenda (`agendaAt`: início marcado, senão o prazo; Fase 2d).
   * A resposta tem no máximo dias × CALENDAR_PER_DAY tarefas, seja qual for o volume (medido: 4 451 tarefas em 6
   * semanas demoravam 434 ms a devolver, para a grelha mostrar 3 por dia).
   */
  async findCalendar(query: QueryTaskCalendarDto, viewer?: Viewer) {
    const from = new Date(query.from);
    const to = new Date(query.to);
    const days = (to.getTime() - from.getTime()) / 86_400_000;
    if (days < 0 || days > CALENDAR_MAX_DAYS) {
      throw new BadRequestException(`O intervalo do calendário tem de ter entre 0 e ${CALENDAR_MAX_DAYS} dias`);
    }
    const tz = query.tz ?? "UTC";
    if (!isTimeZone(tz)) throw new BadRequestException("Fuso horário desconhecido");
    const assignee = query.assigneeId ? Prisma.sql`AND t."assigneeId" = ${query.assigneeId}` : Prisma.empty;
    const type = query.typeId ? Prisma.sql`AND t."typeId" = ${query.typeId}` : Prisma.empty;
    const scope = inAssignees(`t."assigneeId"`, await this.scopes.workItemAssignees(viewer, query.assignedTo));
    // O prazo está guardado em UTC; o dia conta-se no fuso do browser, como a grelha.
    const rows = await this.prisma
      .$queryRaw<Array<{ id: string; day: string; n: bigint }>>`
      SELECT id, day, n FROM (
        SELECT t.id, d.day,
          row_number() OVER (PARTITION BY d.day ORDER BY t."agendaAt", t.id) AS rn,
          count(*) OVER (PARTITION BY d.day) AS n
        FROM "WorkItem" t
        CROSS JOIN LATERAL (SELECT to_char((t."agendaAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day) d
        WHERE t."agendaAt" >= ${from} AND t."agendaAt" <= ${to} ${assignee} ${type} ${scope}
      ) x
      WHERE rn <= ${CALENDAR_PER_DAY}`
      .catch((err: unknown) => {
        // Um nome que o Node conhece e o Postgres não (tzdata diferente): pedido inválido, não erro do servidor.
        if (isUnknownTimeZoneError(err)) throw new BadRequestException("Fuso horário desconhecido");
        throw err;
      });
    const items = await this.prisma.workItem.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      orderBy: [{ agendaAt: "asc" }, { id: "asc" }],
      include: TASK_INCLUDE,
    });
    const countsByDay = Object.fromEntries(rows.map((r) => [r.day, Number(r.n)]));
    return { items: items.map(present), countsByDay };
  }

  /** Quadro de um tipo com passos: quantas tarefas há em cada passo, com os mesmos filtros da lista. */
  async board(query: QueryTaskBoardDto, viewer?: Viewer) {
    const grouped = await this.prisma.workItem.groupBy({ by: ["stepId"], where: await this.scopedWhere(query, viewer), _count: { _all: true } });
    return grouped.filter((g) => g.stepId).map((g) => ({ stepId: g.stepId as string, count: g._count._all }));
  }

  async findOne(id: string) {
    const task = await this.prisma.workItem.findUnique({ where: { id }, include: TASK_INCLUDE });
    if (!task) throw new NotFoundException("Tarefa não encontrada");
    return present(task);
  }

  /**
   * As ações das automações que criam ou movem tarefas passam por este serviço (passo, timeline e eventos na cadeia da
   * automação).
   */
  onModuleInit() {
    this.automations.registerTaskWriter((chain) => ({
      create: (draft, creatorId) => this.create(draft, creatorId, chain),
      moveToStep: async (id, stepId, actorId) => {
        await this.update(id, { stepId }, actorId, chain);
      },
    }));
  }

  /** Campos cuja mudança se comunica às automações («campo alterado»). */
  private static readonly TRACKED = ["typeId", "status", "priority", "assigneeId"] as const;

  private readonly writeHooks: TaskWriteHook[] = [];

  /**
   * Corre depois de criar ou mudar uma tarefa, venha de onde vier, e antes das automações (que já veem o resultado).
   * Ex.: os prazos do SLA das assistências (Fase 9c).
   */
  registerWriteHook(hook: TaskWriteHook) {
    this.writeHooks.push(hook);
  }

  private async runWriteHooks(taskId: string, change: TaskWriteChange) {
    for (const hook of this.writeHooks) await hook(taskId, change);
  }

  private readonly doneGuards: TaskDoneGuard[] = [];

  /**
   * Portões da conclusão: correm quando uma tarefa fica concluída (criada assim, ou a passar a concluída pelo estado ou
   * pelo passo), antes de gravar. Ex.: a checklist obrigatória (Fase 9e).
   */
  registerDoneGuard(guard: TaskDoneGuard) {
    this.doneGuards.push(guard);
  }

  private async runDoneGuards(tx: Prisma.TransactionClient, context: TaskDoneContext) {
    for (const guard of this.doneGuards) await guard(tx, context);
  }

  /**
   * `chain`: cadeia de automações quando a tarefa é criada por uma automação (proteção contra ciclos); sem ela, é uma
   * pessoa (ou a API) e começa uma cadeia nova.
   */
  async create(
    /**
     * `leadId` e `salesOrderId` (Fase 6c), a série (9d) e `notify` (10a) só por código: a API não os aceita. `notify`:
     * "always" avisa o responsável mesmo quando é quem cria (a entrada por email); sem ele, só se for outra pessoa.
     * `serviceRequest` (10h1): só o atendimento cria itens do tipo «Pedido de atendimento».
     */
    dto: CreateTaskDto & { leadId?: string; salesOrderId?: string; recurrenceId?: string; occurrence?: number; notify?: "always"; serviceRequest?: true },
    creatorId: string,
    chain?: Chain,
    /** Grava dados ligados (ex.: os da assistência) antes das automações, para o «criado» já os ver. */
    beforeEvents?: (taskId: string) => Promise<void>,
  ) {
    if (dto.typeId) await this.types.assertUsable(dto.typeId);
    if ((dto.typeId === SERVICE_REQUEST_TYPE) !== (dto.serviceRequest === true)) {
      throw new BadRequestException("Os pedidos de atendimento criam-se no atendimento");
    }
    await this.assertProposal(dto.proposalId);
    const { reminders, scheduledStart, scheduledEnd, notify, serviceRequest: _request, ...rest } = dto;
    const schedule = { scheduledStart: toDate(scheduledStart), scheduledEnd: toDate(scheduledEnd) };
    assertSchedule(schedule.scheduledStart, schedule.scheduledEnd);
    // Num tipo com passos, o passo decide o estado (docs/plano-fase-2-itens-de-trabalho.md, pacote 2b).
    const step = await resolveWorkItemStep(this.prisma, { typeId: dto.typeId ?? DEFAULT_WORK_ITEM_TYPE, stepId: dto.stepId, status: dto.status });
    if (step.status === "DONE") await this.runDoneGuards(this.prisma, { taskId: null, typeId: dto.typeId ?? DEFAULT_WORK_ITEM_TYPE, typeChanged: false });
    const task = await this.prisma.workItem.create({
      data: {
        ...rest,
        ...schedule,
        stepId: step.stepId,
        status: step.status,
        assigneeId: dto.assigneeId ?? creatorId,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        reminders: reminders
          ? { create: reminders.map((r) => ({ remindAt: new Date(r.remindAt), message: r.message })) }
          : undefined,
      },
      include: TASK_INCLUDE,
    });
    if (beforeEvents) await beforeEvents(task.id);
    await this.ensureServiceCase(task);
    await this.runWriteHooks(task.id, { created: true, changedFields: [], requestedFields: [] });
    // Antes das automações: se uma regra a passar a outra pessoa, essa é avisada pela ação «Atribuir». As tarefas de
    // uma série não se avisam (a série já é da pessoa; os lembretes continuam a chegar).
    if (!dto.recurrenceId) await this.notifications.taskAssigned(task.id, creatorId, { always: notify === "always" });
    await this.automations.dispatch({ entityType: "WORK_ITEM", entityId: task.id, trigger: "CREATED", actorId: creatorId }, chain ?? newChain());
    return this.presentFresh(task);
  }

  async update(id: string, dto: UpdateTaskDto, actingUserId: string, chain: Chain = newChain()) {
    const existing = await this.prisma.workItem.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException("Tarefa não encontrada");
    if (dto.typeId) await this.types.assertUsable(dto.typeId, existing.typeId);
    // Uma assistência (Fase 4a) tem dados próprios que só fazem sentido nesse tipo: não muda de tipo.
    if (dto.typeId && dto.typeId !== existing.typeId && (await this.prisma.serviceCase.count({ where: { workItemId: id } })) > 0) {
      throw new BadRequestException("Uma assistência não pode mudar de tipo");
    }
    // Um pedido de atendimento (Fase 10h1) precisa do canal e do cliente: nem muda de tipo, nem uma tarefa passa a pedido.
    if (dto.typeId && dto.typeId !== existing.typeId && (existing.typeId === SERVICE_REQUEST_TYPE || dto.typeId === SERVICE_REQUEST_TYPE)) {
      throw new BadRequestException(existing.typeId === SERVICE_REQUEST_TYPE ? "Um pedido de atendimento não pode mudar de tipo" : "Os pedidos de atendimento criam-se no atendimento");
    }
    if (dto.proposalId !== existing.proposalId) await this.assertProposal(dto.proposalId);
    const { reminders, scheduledStart, scheduledEnd, ...rest } = dto;
    const schedule = { scheduledStart: toDate(scheduledStart), scheduledEnd: toDate(scheduledEnd) };
    // Valida o horário que fica (o que vem no pedido por cima do que já existe).
    assertSchedule(
      schedule.scheduledStart === undefined ? existing.scheduledStart : schedule.scheduledStart,
      schedule.scheduledEnd === undefined ? existing.scheduledEnd : schedule.scheduledEnd,
    );

    // Passo e estado só se resolvem quando algum deles (ou o tipo) vem no pedido; editar o título não mexe no passo.
    const typeId = dto.typeId ?? existing.typeId;
    const touchesStep = typeId !== existing.typeId || dto.stepId !== undefined || dto.status !== undefined;
    const step = touchesStep
      ? await resolveWorkItemStep(this.prisma, { typeId, stepId: dto.stepId, status: dto.status, currentStepId: existing.stepId }, existing.status)
      : null;
    const nextStatus = step?.status ?? existing.status;

    const write = (db: Prisma.TransactionClient) => db.workItem.update({
      where: { id },
      data: {
        ...rest,
        ...schedule,
        ...(step ? { stepId: step.stepId, status: nextStatus } : {}),
        dueDate: dto.dueDate !== undefined ? (dto.dueDate ? new Date(dto.dueDate) : null) : undefined,
        reminders:
          reminders !== undefined
            ? {
                deleteMany: {},
                create: reminders.map((r) => ({ remindAt: new Date(r.remindAt), message: r.message })),
              }
            : undefined,
      },
      include: TASK_INCLUDE,
    });
    // Concluir passa pelos portões com a linha trancada: o que eles verificam não muda até a escrita ficar gravada.
    const concluding = nextStatus === "DONE" && existing.status !== "DONE" && this.doneGuards.length > 0;
    const task = concluding
      ? await lockedTransaction(this.prisma, async (tx) => {
          await tx.$queryRaw`SELECT id FROM "WorkItem" WHERE id = ${id} FOR UPDATE`;
          await this.runDoneGuards(tx, { taskId: id, typeId, typeChanged: typeId !== existing.typeId });
          return write(tx);
        })
      : await write(this.prisma);

    if (task.typeId !== existing.typeId) await this.ensureServiceCase(task);

    // Fechar (concluir ou cancelar) regista-se na timeline da tarefa e dos registos ligados.
    const closedAs = nextStatus !== existing.status && !isOpenStatus(nextStatus) ? nextStatus : null;
    let timersStopped = false;
    if (closedAs) {
      const description = `Tarefa ${closedAs === "DONE" ? "concluída" : "cancelada"}: "${task.title}".`;
      const events: { entityType: "CONTACT" | "COMPANY" | "DEAL" | "LEAD" | "TASK" | "ORDER" | "PROPOSAL"; entityId: string }[] = [
        { entityType: "TASK", entityId: task.id },
      ];
      if (task.contactId) events.push({ entityType: "CONTACT", entityId: task.contactId });
      if (task.companyId) events.push({ entityType: "COMPANY", entityId: task.companyId });
      if (task.dealId) events.push({ entityType: "DEAL", entityId: task.dealId });
      if (task.leadId) events.push({ entityType: "LEAD", entityId: task.leadId });
      if (task.salesOrderId) events.push({ entityType: "ORDER", entityId: task.salesOrderId });
      if (task.proposalId) events.push({ entityType: "PROPOSAL", entityId: task.proposalId });

      await this.prisma.timelineEvent.createMany({
        data: events.map((e) => ({ ...e, type: "SYSTEM", description, userId: actingUserId })),
      });
      // Fechar o item para os cronómetros que corram nele, de quem for (Fase 4b).
      timersStopped = (await stopRunningTimers(this.prisma, { workItemId: task.id })).length > 0;

      // A regra «tarefas do negócio concluídas» olha para as que ficam em aberto: cancelar a última também conta.
      if (task.dealId && isOpenStatus(existing.status)) {
        await this.automations.dispatch({ entityType: "DEAL", entityId: task.dealId, trigger: "ALL_TASKS_CLOSED", actorId: actingUserId }, chain);
      }
    }

    if (task.assigneeId !== existing.assigneeId) await this.notifications.taskAssigned(task.id, actingUserId);

    // Automações das tarefas (Fase 3b): campo alterado, entrou no passo, fechada — na mesma cadeia.
    const actor = { entityType: "WORK_ITEM" as const, entityId: task.id, actorId: actingUserId };
    const changedFields = TasksService.TRACKED.filter((field) => task[field] !== existing[field]);
    await this.runWriteHooks(task.id, {
      created: false,
      changedFields,
      requestedFields: Object.keys(dto).filter((k) => dto[k as keyof UpdateTaskDto] !== undefined),
      previousStatus: existing.status,
    });
    if (changedFields.length > 0) await this.automations.dispatch({ ...actor, trigger: "FIELD_CHANGED", changedFields: [...changedFields] }, chain);
    if (task.stepId && task.stepId !== existing.stepId) await this.automations.dispatch({ ...actor, trigger: "ENTERED_STEP" }, chain);
    if (timersStopped) await this.automations.dispatch({ ...actor, trigger: "TIMER_STOPPED" }, chain);
    if (closedAs) await this.automations.dispatch({ ...actor, trigger: "CLOSED" }, chain);

    return this.presentFresh(task);
  }

  /** Depois dos ganchos (ex.: a checklist copiada do modelo, Fase 9e), o resumo da checklist lê-se outra vez. */
  private async presentFresh<T extends { id: string; checklistItems: Array<{ checkedAt: Date | null }> }>(task: T) {
    const checklistItems = await this.prisma.taskChecklistItem.findMany({ where: { workItemId: task.id }, select: { checkedAt: true } });
    return present({ ...task, checklistItems });
  }

  /**
   * Todo o item do tipo «Assistência» tem os dados próprios (Fase 4a), venha de onde vier (diálogo da tarefa, automação,
   * mudança de tipo): sem eles, cria-os com o problema = descrição (ou título). Se já existem, não mexe.
   */
  private async ensureServiceCase(task: { id: string; typeId: string; title: string; description: string | null }) {
    if (task.typeId !== SERVICE_CASE_TYPE) return;
    // Ver primeiro em vez de «ON CONFLICT DO NOTHING»: esse gasta um valor da sequência do número e deixava buracos.
    if (await this.prisma.serviceCase.findUnique({ where: { workItemId: task.id }, select: { workItemId: true } })) return;
    await this.prisma.serviceCase
      .create({ data: { workItemId: task.id, reportedProblem: task.description?.trim() || task.title } })
      .catch((err: unknown) => {
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err; // criada entretanto
      });
  }

  async remove(id: string) {
    await this.ensureExists(id);
    // Peças de assistência que tiraram stock (Fase 5c): apagá-las em cascata deixava o stock por devolver.
    if ((await this.prisma.servicePart.count({ where: { serviceCaseId: id, stockTaken: { gt: 0 } } })) > 0) {
      throw new ConflictException("A assistência tem peças que saíram do stock: retira primeiro as peças, para o stock voltar");
    }
    // Os valores dos campos personalizados não têm chave estrangeira (polimórficos): apagam-se juntamente.
    await this.prisma.$transaction([
      this.prisma.customFieldValue.deleteMany({ where: { entityType: "WORK_ITEM", entityId: id } }),
      this.prisma.workItem.delete({ where: { id } }),
    ]);
  }

  private async ensureExists(id: string) {
    const exists = await this.prisma.workItem.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw new NotFoundException("Tarefa não encontrada");
  }
}
