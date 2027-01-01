import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleInit } from "@nestjs/common";
import { Prisma, RecurrenceMode, TaskRecurrence } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { JobsService } from "../jobs/jobs.service";
import { JobOutcome } from "../jobs/job-catalog";
import { TaskWriteChange, TasksService } from "../tasks/tasks.service";
import { isOpenStatus } from "../tasks/work-item-status";
import { SERVICE_CASE_TYPE, SERVICE_REQUEST_TYPE } from "../work-item-types/system-types";
import { lockedTransaction } from "../common/locked-transaction";
import { dayIn } from "../common/time-zone";
import { foldSearch } from "../common/search-text";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { DEFAULT_TIME_ZONE } from "../time-entries/time-entry-rules";
import { QueryRecurrencesDto, RecurrenceInputDto } from "./dto/recurrence.dto";
import { RecurrenceEnd, dueAfterClose, planSchedule, recurrenceSummary, scheduledDue, withinEnd } from "./recurrence-rules";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";

type Tx = Prisma.TransactionClient;

const TZ = DEFAULT_TIME_ZONE;

const LIST_KEY: KeyField[] = [
  { field: "createdAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

const LATEST_TASK = {
  orderBy: { occurrence: "desc" as const },
  take: 1,
  select: { id: true, title: true, dueDate: true, status: true, occurrence: true, assignee: { select: { id: true, name: true } } },
};

/** A tarefa de onde se copia a seguinte: a de n.º mais alto que ainda existe na série. */
const TEMPLATE_SELECT = {
  id: true,
  title: true,
  description: true,
  typeId: true,
  priority: true,
  assigneeId: true,
  contactId: true,
  companyId: true,
  dealId: true,
  dueDate: true,
  scheduledStart: true,
  scheduledEnd: true,
  reminders: { select: { remindAt: true, message: true }, orderBy: { remindAt: "asc" as const } },
} satisfies Prisma.WorkItemSelect;
type Template = Prisma.WorkItemGetPayload<{ select: typeof TEMPLATE_SELECT }>;

/** O que uma passagem reservou (os números já contados na série) e falta criar. */
interface Claim {
  series: TaskRecurrence;
  template: Template;
  items: Array<{ number: number; due: Date }>;
  /** A série chegou ao fim nesta passagem (data final ou n.º máximo). */
  finished: boolean;
}

const dayOrNull = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const endOf = (s: Pick<TaskRecurrence, "endDate" | "maxOccurrences">): RecurrenceEnd => ({ endDate: dayOrNull(s.endDate), maxOccurrences: s.maxOccurrences });

/**
 * Tarefas recorrentes (Fase 9d, docs/plano-fase-9-extras.md). Uma série cria a tarefa seguinte copiando a última que
 * existe: quando a anterior fecha (gancho das escritas das tarefas) ou no calendário (tarefa agendada de hora a hora).
 * Cada n.º nasce uma só vez: a série reserva-o com a linha trancada e a base garante-o (único por série e n.º).
 */
@Injectable()
export class RecurrencesService implements OnModuleInit {
  private readonly logger = new Logger(RecurrencesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly tasks: TasksService,
    private readonly jobs: JobsService,
    private readonly scopes: ScopesService,
  ) {}

  onModuleInit() {
    this.tasks.registerWriteHook((taskId, change) => this.afterTaskWrite(taskId, change));
    this.jobs.handle("tasks.recurrence", () => this.runScheduled());
  }

  enabled() {
    return this.modules.isEnabled("recorrentes");
  }

  view(s: TaskRecurrence) {
    const endDate = dayOrNull(s.endDate);
    return {
      id: s.id,
      frequency: s.frequency,
      interval: s.interval,
      mode: s.mode,
      leadDays: s.leadDays,
      endDate,
      maxOccurrences: s.maxOccurrences,
      status: s.status,
      occurrences: s.occurrences,
      nextDueAt: s.status === "ACTIVE" && s.mode === "ON_SCHEDULE" ? s.nextDueAt : null,
      summary: recurrenceSummary({ ...s, endDate }),
      createdAt: s.createdAt,
    };
  }

  /** As séries com alguma tarefa que a pessoa vê (Fase 10b2). */
  async findPage(query: QueryRecurrencesDto, viewer?: Viewer) {
    const visible = await this.scopes.workItemWhere(viewer);
    const where: Prisma.TaskRecurrenceWhereInput = Object.keys(visible).length ? { AND: [{ tasks: { some: visible } }] } : {};
    const term = query.search?.trim();
    if (term) where.tasks = { some: { searchText: { contains: foldSearch(term) } } };
    if (query.status) where.status = query.status;
    const page = await readPage(LIST_KEY, query, (after, take) =>
      this.prisma.taskRecurrence.findMany({ where: after ? { AND: [where, after] } : where, orderBy: orderByKey(LIST_KEY), take, include: { tasks: LATEST_TASK } }),
    );
    return { ...page, items: page.items.map(({ tasks, ...s }) => ({ ...this.view(s), latestTask: tasks[0] ?? null })) };
  }

  private async timeline(taskId: string, userId: string, description: string) {
    await this.prisma.timelineEvent.create({ data: { entityType: "TASK", entityId: taskId, type: "SYSTEM", userId, description } });
  }

  private template(tx: Tx, recurrenceId: string) {
    return tx.workItem.findFirst({ where: { recurrenceId }, orderBy: { occurrence: "desc" }, select: TEMPLATE_SELECT });
  }

  private lock(tx: Tx, id: string) {
    return tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "TaskRecurrence" WHERE id = ${id} FOR UPDATE`;
  }

  /** Começa a série com esta tarefa (n.º 1), ou muda e reativa a série a que ela pertence. */
  async configure(taskId: string, dto: RecurrenceInputDto, actorId: string) {
    if (dto.endDate && dto.maxOccurrences) throw new BadRequestException("Escolhe só um fim: uma data ou um número de vezes");
    const settings = {
      frequency: dto.frequency,
      interval: dto.interval,
      mode: dto.mode,
      // A antecedência só conta no calendário.
      leadDays: dto.mode === "ON_SCHEDULE" ? (dto.leadDays ?? 0) : 0,
      endDate: dto.endDate ? new Date(`${dto.endDate}T00:00:00.000Z`) : null,
      maxOccurrences: dto.maxOccurrences ?? null,
    };
    const nextDue = (anchor: Date) => (settings.mode === "ON_SCHEDULE" ? scheduledDue(anchor, settings.frequency, settings.interval, 1, TZ) : null);
    const assertEnd = (anchor: Date, occurrences: number) => {
      if (dto.endDate && dto.endDate < dayIn(anchor, TZ)) throw new BadRequestException("A data final não pode ser antes do prazo da última tarefa");
      if (dto.maxOccurrences && dto.maxOccurrences < occurrences) {
        throw new BadRequestException(`O número de vezes não pode ser menor do que as tarefas que a série já criou (${occurrences})`);
      }
    };

    const series = await lockedTransaction(this.prisma, async (tx) => {
      const [task] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "WorkItem" WHERE id = ${taskId} FOR UPDATE`;
      if (!task) throw new NotFoundException("Tarefa não encontrada");
      const current = await tx.workItem.findUniqueOrThrow({ where: { id: taskId }, select: { typeId: true, status: true, dueDate: true, recurrenceId: true } });

      if (!current.recurrenceId) {
        if (current.typeId === SERVICE_CASE_TYPE) throw new BadRequestException("As assistências não se repetem");
        if (current.typeId === SERVICE_REQUEST_TYPE) throw new BadRequestException("Os pedidos de atendimento não se repetem");
        if (!isOpenStatus(current.status)) throw new BadRequestException("Só uma tarefa em aberto pode começar a repetir-se");
        if (!current.dueDate) throw new BadRequestException("Para se repetir, a tarefa precisa de prazo");
        assertEnd(current.dueDate, 1);
        const created = await tx.taskRecurrence.create({
          data: { ...settings, anchorDueAt: current.dueDate, nextStep: 1, nextDueAt: nextDue(current.dueDate), occurrences: 1, createdById: actorId },
        });
        await tx.workItem.update({ where: { id: taskId }, data: { recurrenceId: created.id, occurrence: 1 } });
        return created;
      }

      await this.lock(tx, current.recurrenceId);
      const existing = await tx.taskRecurrence.findUniqueOrThrow({ where: { id: current.recurrenceId } });
      const latest = await this.template(tx, existing.id);
      // A âncora passa a ser o prazo da última tarefa: os valores novos valem dali para a frente.
      const anchor = latest?.dueDate;
      if (!anchor) throw new BadRequestException("A última tarefa da série precisa de prazo");
      assertEnd(anchor, existing.occurrences);
      return tx.taskRecurrence.update({ where: { id: existing.id }, data: { ...settings, status: "ACTIVE", anchorDueAt: anchor, nextStep: 1, nextDueAt: nextDue(anchor) } });
    });

    await this.timeline(taskId, actorId, recurrenceSummary({ ...settings, endDate: dto.endDate ?? null }));
    if (series.mode === "ON_SCHEDULE") await this.generateScheduled(series.id);
    return this.view(await this.prisma.taskRecurrence.findUniqueOrThrow({ where: { id: series.id } }));
  }

  /** Pára a série da tarefa (as tarefas que existem ficam). */
  async stop(taskId: string, actorId: string) {
    const task = await this.prisma.workItem.findUnique({ where: { id: taskId }, select: { recurrenceId: true } });
    if (!task) throw new NotFoundException("Tarefa não encontrada");
    if (!task.recurrenceId) throw new BadRequestException("A tarefa não se repete");
    const recurrenceId = task.recurrenceId;
    const stopped = await lockedTransaction(this.prisma, async (tx) => {
      await this.lock(tx, recurrenceId);
      const s = await tx.taskRecurrence.findUniqueOrThrow({ where: { id: recurrenceId } });
      if (s.status !== "ACTIVE") return null;
      return tx.taskRecurrence.update({ where: { id: recurrenceId }, data: { status: "STOPPED" } });
    });
    if (!stopped) throw new ConflictException("A repetição já não está ativa");
    await this.timeline(taskId, actorId, "Deixou de se repetir");
    return this.view(stopped);
  }

  /** Fechar (concluir ou cancelar) a última tarefa de uma série «quando a anterior fecha» cria a seguinte. */
  private async afterTaskWrite(taskId: string, change: TaskWriteChange) {
    if (change.created || !change.changedFields.includes("status") || !this.enabled()) return;
    const task = await this.prisma.workItem.findUnique({ where: { id: taskId }, select: { status: true, closedAt: true, recurrenceId: true, occurrence: true } });
    if (!task?.recurrenceId || task.occurrence === null || isOpenStatus(task.status)) return;
    const { recurrenceId, occurrence } = task;
    const closedAt = task.closedAt ?? new Date();
    try {
      const claim = await lockedTransaction(this.prisma, async (tx): Promise<Claim | null> => {
        await this.lock(tx, recurrenceId);
        const series = await tx.taskRecurrence.findUniqueOrThrow({ where: { id: recurrenceId } });
        // Reabrir e fechar outra vez, ou fechar uma mais antiga: a seguinte já existe (ou não é a vez desta).
        if (series.status !== "ACTIVE" || series.mode !== RecurrenceMode.AFTER_CLOSE || series.occurrences !== occurrence) return null;
        const template = await this.template(tx, recurrenceId);
        if (!template) return null;
        const number = series.occurrences + 1;
        const due = dueAfterClose(closedAt, template.dueDate ?? series.anchorDueAt, series.frequency, series.interval, TZ);
        if (!withinEnd(due, number, endOf(series), TZ)) {
          await tx.taskRecurrence.update({ where: { id: recurrenceId }, data: { status: "FINISHED" } });
          return { series, template, items: [], finished: true };
        }
        const updated = await tx.taskRecurrence.update({ where: { id: recurrenceId }, data: { occurrences: number } });
        return { series: updated, template, items: [{ number, due }], finished: false };
      });
      if (claim) await this.create(claim);
    } catch (err) {
      // A tarefa já fechou: um problema a criar a seguinte não desfaz o fecho.
      this.logger.warn(`Repetição da tarefa ${taskId}: ${(err as Error).message}`);
    }
  }

  /** No calendário: cria as tarefas da série que entraram na antecedência. Devolve quantas criou. */
  private async generateScheduled(recurrenceId: string): Promise<number> {
    const claim = await lockedTransaction(this.prisma, async (tx): Promise<Claim | null> => {
      await this.lock(tx, recurrenceId);
      const series = await tx.taskRecurrence.findUniqueOrThrow({ where: { id: recurrenceId } });
      if (series.status !== "ACTIVE" || series.mode !== RecurrenceMode.ON_SCHEDULE) return null;
      const plan = planSchedule({ ...series, ...endOf(series) }, dayIn(new Date(), TZ), TZ);
      const template = await this.template(tx, recurrenceId);
      // Sem nenhuma tarefa na série (todas apagadas): não há de onde copiar.
      const finished = plan.finished || (!template && plan.create.length > 0);
      const updated = await tx.taskRecurrence.update({
        where: { id: recurrenceId },
        data: {
          nextStep: plan.nextStep,
          nextDueAt: plan.nextDueAt,
          ...(template ? { occurrences: series.occurrences + plan.create.length } : {}),
          ...(finished ? { status: "FINISHED" } : {}),
        },
      });
      if (!template) return null;
      return { series: updated, template, items: plan.create, finished };
    });
    if (!claim) return 0;
    return this.create(claim);
  }

  /** As tarefas reservadas, copiadas da última; a falhar uma, a série pára (com a razão na timeline). */
  private async create({ series, template, items, finished }: Claim): Promise<number> {
    let created = 0;
    for (const item of items) {
      try {
        if (template.typeId === SERVICE_CASE_TYPE) throw new BadRequestException("as assistências não se repetem");
        const shift = template.dueDate ? item.due.getTime() - template.dueDate.getTime() : null;
        const moved = (d: Date | null) => (d && shift !== null ? new Date(d.getTime() + shift).toISOString() : undefined);
        const task = await this.tasks.create(
          {
            title: template.title,
            description: template.description ?? undefined,
            typeId: template.typeId,
            priority: template.priority,
            assigneeId: template.assigneeId,
            contactId: template.contactId ?? undefined,
            companyId: template.companyId ?? undefined,
            dealId: template.dealId ?? undefined,
            dueDate: item.due.toISOString(),
            scheduledStart: moved(template.scheduledStart),
            scheduledEnd: moved(template.scheduledEnd),
            reminders: shift === null ? undefined : template.reminders.map((r) => ({ remindAt: moved(r.remindAt)!, message: r.message ?? undefined })),
            recurrenceId: series.id,
            occurrence: item.number,
          },
          series.createdById,
        );
        await this.timeline(task.id, series.createdById, `Criada pela repetição (n.º ${item.number})`);
        created++;
      } catch (err) {
        // Os números reservados e ainda por criar voltam à série, que pára.
        await this.prisma.taskRecurrence.update({ where: { id: series.id }, data: { status: "STOPPED", occurrences: item.number - 1 } });
        await this.timeline(template.id, series.createdById, `A repetição parou: não foi possível criar a tarefa seguinte (${(err as Error).message})`);
        this.logger.warn(`Repetição ${series.id}: ${(err as Error).message}`);
        break;
      }
    }
    if (finished) {
      await this.timeline(template.id, series.createdById, "A repetição terminou (chegou à data final ou ao número de vezes)");
    }
    return created;
  }

  /** Tarefa agendada de hora a hora: as séries do calendário cuja tarefa seguinte pode ter entrado na antecedência. */
  async runScheduled(): Promise<JobOutcome> {
    if (!this.enabled()) return { summary: "Módulo desligado", idle: true };
    // Um dia de folga para os limites do dia no fuso: `planSchedule` decide ao certo.
    const now = new Date();
    const due = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "TaskRecurrence"
      WHERE status = 'ACTIVE' AND mode = 'ON_SCHEDULE' AND "nextDueAt" - ("leadDays" + 1) * interval '1 day' <= ${now}
      ORDER BY "nextDueAt", id`;
    let created = 0;
    let failed = 0;
    for (const { id } of due) {
      try {
        created += await this.generateScheduled(id);
      } catch (err) {
        failed++;
        this.logger.warn(`Repetição ${id}: ${(err as Error).message}`);
      }
    }
    if (failed > 0) throw new Error(`${failed} ${failed === 1 ? "série falhou" : "séries falharam"} (${created} ${created === 1 ? "tarefa criada" : "tarefas criadas"})`);
    return { summary: `${created} ${created === 1 ? "tarefa criada" : "tarefas criadas"}`, idle: created === 0 };
  }
}
