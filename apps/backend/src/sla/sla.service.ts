import { Injectable, OnModuleInit } from "@nestjs/common";
import { Prisma, WorkItemPriority } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { ExtensionSettingsService } from "../extensions/extension-settings.service";
import { TaskWriteChange, TasksService } from "../tasks/tasks.service";
import { lockedTransaction } from "../common/locked-transaction";
import { dayIn } from "../common/time-zone";
import { DEFAULT_TIME_ZONE } from "../time-entries/time-entry-rules";
import { NO_DEADLINES, SLA_WORK_DAYS, SlaDeadlines, SlaState, WorkSchedule, minuteOfDay, slaDeadlines, slaState, worstOpenState } from "./sla-rules";

type Tx = Prisma.TransactionClient;

/** O que a ficha e a lista das assistências mostram do SLA. */
export interface SlaMeasureView {
  dueAt: Date | null;
  riskAt: Date | null;
  /** A resposta (ou o fecho, na resolução). */
  doneAt: Date | null;
  state: SlaState;
}

export interface SlaView {
  policy: { id: string; name: string } | null;
  response: SlaMeasureView;
  resolution: SlaMeasureView;
  /** O pior dos dois em aberto (a coluna da lista); sem nenhum em aberto, null. */
  open: "ON_TRACK" | "AT_RISK" | "BREACHED" | null;
}

/** O que é preciso de uma assistência para o bloco do SLA. */
export interface SlaSource {
  slaPolicy: { id: string; name: string } | null;
  responseDueAt: Date | null;
  responseRiskAt: Date | null;
  resolutionDueAt: Date | null;
  resolutionRiskAt: Date | null;
  respondedAt: Date | null;
  closedAt: Date | null;
}

const DEFAULT_RISK_PERCENT = 75;

/**
 * Condições (a juntar a «em aberto») das assistências com algum prazo falhado, ou em risco sem nenhum falhado. Sem NOT:
 * com prazos vazios, o NOT do SQL deixava a linha de fora.
 */
export function slaOpenFilter(kind: "AT_RISK" | "BREACHED", now: Date): Prisma.ServiceCaseWhereInput[] {
  if (kind === "BREACHED") return [{ OR: [{ respondedAt: null, responseDueAt: { lte: now } }, { resolutionDueAt: { lte: now } }] }];
  return [
    { OR: [{ respondedAt: { not: null } }, { responseDueAt: null }, { responseDueAt: { gt: now } }] },
    { OR: [{ resolutionDueAt: null }, { resolutionDueAt: { gt: now } }] },
    { OR: [{ respondedAt: null, responseRiskAt: { lte: now } }, { resolutionRiskAt: { lte: now } }] },
  ];
}

/** O mesmo para os pedidos de atendimento (Fase 10h3): em aberto, com algum prazo falhado. */
export function requestOverdueFilter(now: Date): Prisma.ServiceRequestWhereInput {
  return { OR: [{ respondedAt: null, responseDueAt: { lte: now } }, { resolutionDueAt: { lte: now } }] };
}

/**
 * SLA das assistências (Fase 9c, docs/plano-fase-9-extras.md): a política decide-se ao criar a assistência (a do
 * contrato do equipamento, senão a geral) e os prazos contam da criação; mudar a prioridade recalcula-os com a mesma
 * política. A resposta (`respondedAt`) e o fecho (`closedAt`) são mantidos por triggers na base.
 */
@Injectable()
export class SlaService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly settings: ExtensionSettingsService,
    private readonly tasks: TasksService,
  ) {}

  onModuleInit() {
    // Venha a assistência de onde vier (a ficha, /tasks, uma automação, a mudança de tipo), antes das automações.
    this.tasks.registerWriteHook((taskId, change) => this.afterTaskWrite(taskId, change));
  }

  enabled() {
    return this.modules.isEnabled("sla");
  }

  /** Horário de trabalho e percentagem do «em risco», das definições do módulo. */
  config(): { schedule: WorkSchedule; riskPercent: number } {
    const s = this.settings.get("sla");
    const days = SLA_WORK_DAYS[String(s.workDays ?? "mon-fri")] ?? SLA_WORK_DAYS["mon-fri"];
    const startMinute = minuteOfDay(String(s.workStart ?? "09:00"));
    const endMinute = minuteOfDay(String(s.workEnd ?? "18:00"));
    const risk = Number(s.riskPercent ?? DEFAULT_RISK_PERCENT);
    return {
      schedule: { days, startMinute, endMinute, timeZone: DEFAULT_TIME_ZONE },
      riskPercent: Number.isInteger(risk) && risk > 0 && risk < 100 ? risk : DEFAULT_RISK_PERCENT,
    };
  }

  private async afterTaskWrite(taskId: string, change: TaskWriteChange) {
    if (!this.enabled()) return;
    if (change.created) await this.decideRequest(taskId);
    if (change.created || change.changedFields.includes("typeId")) await this.decide(taskId);
    // Também quando a prioridade veio no pedido sem «mudar»: noutra mudança ao mesmo tempo, pode ter mudado.
    else if (change.changedFields.includes("priority") || change.requestedFields.includes("priority")) {
      await this.recompute(taskId);
      await this.recomputeRequest(taskId);
    }
  }

  /** Prazos de uma política para uma prioridade, contados de `from`. */
  private deadlines(policy: { businessHours: boolean; targets: Array<{ priority: WorkItemPriority; responseMinutes: number | null; resolutionMinutes: number | null }> }, priority: WorkItemPriority, from: Date): SlaDeadlines {
    const target = policy.targets.find((t) => t.priority === priority) ?? null;
    const { schedule, riskPercent } = this.config();
    return target ? slaDeadlines(from, target, policy.businessHours ? schedule : null, riskPercent) : { ...NO_DEADLINES };
  }

  /** A política de uma assistência criada em `onDay`: a do contrato ativo do equipamento, senão a geral. */
  private async choosePolicy(tx: Tx, equipmentId: string | null, onDay: string) {
    const include = { targets: true } as const;
    if (equipmentId && this.modules.isEnabled("contratos")) {
      const day = new Date(`${onDay}T00:00:00.000Z`);
      const link = await tx.contractEquipment.findFirst({
        where: {
          equipmentId,
          contract: { startDate: { lte: day }, OR: [{ endDate: null }, { endDate: { gte: day } }], slaPolicy: { active: true } },
        },
        select: { contract: { select: { slaPolicy: { include } } } },
      });
      if (link?.contract.slaPolicy) return link.contract.slaPolicy;
    }
    return tx.slaPolicy.findFirst({ where: { isDefault: true, active: true }, include });
  }

  /** Decide a política de uma assistência nova (uma só vez) e grava os prazos. Sem política, fica sem SLA. */
  async decide(workItemId: string) {
    // As tarefas que não são assistências (e as já decididas) saem já, sem transação.
    const current = await this.prisma.serviceCase.findUnique({ where: { workItemId }, select: { slaPolicyId: true } });
    if (!current || current.slaPolicyId) return;
    await lockedTransaction(this.prisma, async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`SELECT "workItemId" AS id FROM "ServiceCase" WHERE "workItemId" = ${workItemId} FOR UPDATE`;
      if (!locked) return;
      const sc = await tx.serviceCase.findUniqueOrThrow({ where: { workItemId }, select: { slaPolicyId: true, equipmentId: true, createdAt: true, workItem: { select: { priority: true } } } });
      if (sc.slaPolicyId) return;
      const policy = await this.choosePolicy(tx, sc.equipmentId, dayIn(sc.createdAt, DEFAULT_TIME_ZONE));
      if (!policy) return;
      await tx.serviceCase.update({ where: { workItemId }, data: { slaPolicyId: policy.id, ...this.deadlines(policy, sc.workItem.priority, sc.createdAt) } });
    });
  }

  /** Prioridade mudou: em aberto e com política, os prazos voltam a contar-se da criação com os objetivos de agora. */
  async recompute(workItemId: string) {
    const current = await this.prisma.serviceCase.findUnique({ where: { workItemId }, select: { slaPolicyId: true } });
    if (!current?.slaPolicyId) return;
    await lockedTransaction(this.prisma, async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`SELECT "workItemId" AS id FROM "ServiceCase" WHERE "workItemId" = ${workItemId} FOR UPDATE`;
      if (!locked) return;
      // Lida já com a linha trancada: o último a recalcular vê a prioridade que ficou.
      const sc = await tx.serviceCase.findUniqueOrThrow({
        where: { workItemId },
        select: { createdAt: true, slaPolicy: { include: { targets: true } }, workItem: { select: { priority: true, closedAt: true } } },
      });
      if (!sc.slaPolicy || sc.workItem.closedAt) return;
      await tx.serviceCase.update({ where: { workItemId }, data: this.deadlines(sc.slaPolicy, sc.workItem.priority, sc.createdAt) });
    });
  }

  // ---------------------------------------------------------------- os pedidos de atendimento (Fase 10h3)

  /**
   * Um pedido de atendimento novo fica com a política dos pedidos (ativa) e os prazos, contados da criação. Sem ela, fica
   * sem prazos; mudá-la depois não mexe nos pedidos que já existem.
   */
  async decideRequest(workItemId: string) {
    const current = await this.prisma.serviceRequest.findUnique({ where: { workItemId }, select: { slaPolicyId: true } });
    if (!current || current.slaPolicyId) return;
    const policy = await this.prisma.slaPolicy.findFirst({ where: { forRequests: true, active: true }, include: { targets: true } });
    if (!policy) return;
    await lockedTransaction(this.prisma, async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`SELECT "workItemId" AS id FROM "ServiceRequest" WHERE "workItemId" = ${workItemId} FOR UPDATE`;
      if (!locked) return;
      const sr = await tx.serviceRequest.findUniqueOrThrow({ where: { workItemId }, select: { slaPolicyId: true, createdAt: true, workItem: { select: { priority: true } } } });
      if (sr.slaPolicyId) return;
      await tx.serviceRequest.update({ where: { workItemId }, data: { slaPolicyId: policy.id, ...this.deadlines(policy, sr.workItem.priority, sr.createdAt) } });
    });
  }

  /** A prioridade de um pedido em aberto mudou: os prazos voltam a contar-se da criação, com a mesma política. */
  async recomputeRequest(workItemId: string) {
    const current = await this.prisma.serviceRequest.findUnique({ where: { workItemId }, select: { slaPolicyId: true } });
    if (!current?.slaPolicyId) return;
    await lockedTransaction(this.prisma, async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`SELECT "workItemId" AS id FROM "ServiceRequest" WHERE "workItemId" = ${workItemId} FOR UPDATE`;
      if (!locked) return;
      const sr = await tx.serviceRequest.findUniqueOrThrow({
        where: { workItemId },
        select: { createdAt: true, slaPolicy: { include: { targets: true } }, workItem: { select: { priority: true, closedAt: true } } },
      });
      if (!sr.slaPolicy || sr.workItem.closedAt) return;
      await tx.serviceRequest.update({ where: { workItemId }, data: this.deadlines(sr.slaPolicy, sr.workItem.priority, sr.createdAt) });
    });
  }

  /** O bloco do SLA de uma assistência (null com o módulo desligado). */
  view(source: SlaSource, now = new Date()): SlaView | null {
    if (!this.enabled()) return null;
    const response = { dueAt: source.responseDueAt, riskAt: source.responseRiskAt, doneAt: source.respondedAt };
    const resolution = { dueAt: source.resolutionDueAt, riskAt: source.resolutionRiskAt, doneAt: source.closedAt };
    const r = { ...response, state: slaState(response.dueAt, response.riskAt, response.doneAt, now) };
    const s = { ...resolution, state: slaState(resolution.dueAt, resolution.riskAt, resolution.doneAt, now) };
    return { policy: source.slaPolicy, response: r, resolution: s, open: worstOpenState([r.state, s.state]) };
  }
}
