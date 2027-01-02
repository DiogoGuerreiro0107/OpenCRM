import { OPEN_WORK_ITEM_STATUSES } from "../../tasks/work-item-status";
import { PrismaService } from "../../prisma/prisma.service";
import { dayIn } from "../../common/time-zone";
import { DEFAULT_TIME_ZONE } from "../../time-entries/time-entry-rules";
import { AutomationEntity, AutomationEntityType } from "./automation-entities";
import { addDays, lastStartedIndex, periodAt } from "../../contracts/contract-rules";
import { computeUsage, specOf } from "../../contracts/contract-usage";
import { ModuleId } from "../../modules/module-manifest";
import { SLA_MEASURES, SlaMeasure } from "../../sla/sla-rules";
import { addDays as plusDays, TRIGGER_WINDOW_DAYS } from "../../receivables/receivable-rules";

/**
 * Gatilhos das automações (Fase 3a, docs/plano-fase-3-automacoes.md). Cada gatilho diz a que tipos de registo se aplica,
 * se a regra precisa de passo, como validar a sua configuração e, quando é preciso, se um evento interessa mesmo à regra
 * (`matches`) ou que registos o cumprem agora (`scheduled`, para os que correm de hora a hora).
 */

export interface AutomationEvent {
  entityType: AutomationEntityType;
  entityId: string;
  trigger: AutomationTriggerId;
  /** Campos que mudaram (gatilho «campo alterado»). */
  changedFields?: string[];
  /** Quem causou o evento (uma pessoa; nos agendados e na API pública pode não haver). */
  actorId?: string | null;
  /** Gatilhos agendados: a ocasião (a regra corre uma vez por registo e ocasião). */
  occasion?: string;
}

/** Um registo que cumpre um gatilho agendado, com a ocasião (ex.: a entrada no passo, a data de validade). */
export interface DueRecord {
  id: string;
  occasion: string;
}

export interface AutomationTrigger {
  label: string;
  entities: AutomationEntityType[];
  /** «required» = a regra tem de indicar o passo; «optional» = pode limitar-se a um passo. */
  step: "required" | "optional";
  /** Corre de tempo a tempo, em vez de reagir a um evento. */
  scheduled: boolean;
  /**
   * Agendados: «hourly» na tarefa de hora a hora (por omissão); «frequent» na de 5 em 5 minutos (prazos de horas, como
   * o SLA, Fase 9c).
   */
  cadence?: "hourly" | "frequent";
  /** Módulo de que o gatilho precisa (além do do tipo de registo): desligado, o gatilho não aparece nem dispara. */
  module?: ModuleId;
  /** Valida e normaliza a configuração; lança Error com a mensagem para o administrador. */
  config: (raw: Record<string, unknown>, entity: AutomationEntity) => Record<string, unknown>;
  /** O evento interessa a esta regra? (além do tipo de registo, do gatilho e do âmbito) */
  matches?: (prisma: PrismaService, event: AutomationEvent, config: Record<string, unknown>) => Promise<boolean>;
  /**
   * Gatilhos agendados: os registos que cumprem o gatilho agora, cada um com a sua ocasião. A mesma regra não volta a
   * correr para o mesmo registo e ocasião (Fase 8c): sem isto, uma ação que não tira o registo da situação (webhook,
   * criar tarefa) repetia-se de hora a hora.
   */
  findDue?: (prisma: PrismaService, rule: { stepId: string | null; triggerConfig: Record<string, unknown> }) => Promise<DueRecord[]>;
}

const MAX_IDLE_DAYS = 3650;
const MAX_VALIDITY_DAYS = 90;
const MAX_READING_DAYS = 60;
/** Dias depois do prazo em que o gatilho «leitura em falta» ainda dispara (uma regra nova não acorda contratos antigos). */
const READING_WINDOW_DAYS = 31;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Dias depois do prazo em que o «SLA falhado» ainda dispara (uma regra nova não acorda assistências antigas). */
const SLA_BREACH_WINDOW_DAYS = 7;
const MAX_OVERDUE_DAYS = 365;
const MAX_PROMISE_DAYS = 30;

const SLA_MEASURE_LABELS: Record<SlaMeasure, string> = { response: "resposta", resolution: "resolução" };

/** Configuração dos gatilhos do SLA: o prazo (resposta ou resolução). */
function slaConfig(raw: Record<string, unknown>) {
  if (!SLA_MEASURES.includes(raw.measure as SlaMeasure)) throw new Error("Escolhe o prazo: resposta ou resolução");
  return { measure: raw.measure as SlaMeasure };
}

/**
 * Assistências e pedidos de atendimento (Fase 10h3) em aberto com o prazo `measure` em risco (entre o momento de risco e
 * o prazo) ou falhado (até 7 dias depois). Uma vez por prazo: a ocasião leva a data do prazo, que muda quando a
 * prioridade muda.
 */
async function slaDue(prisma: PrismaService, rule: { stepId: string | null; triggerConfig: Record<string, unknown> }, kind: "risk" | "breach"): Promise<DueRecord[]> {
  const measure = rule.triggerConfig.measure as SlaMeasure;
  if (!SLA_MEASURES.includes(measure)) return [];
  const now = new Date();
  const open = { status: { in: OPEN_WORK_ITEM_STATUSES }, ...(rule.stepId ? { stepId: rule.stepId } : {}) };
  const due = measure === "response" ? "responseDueAt" : "resolutionDueAt";
  const risk = measure === "response" ? "responseRiskAt" : "resolutionRiskAt";
  const window = kind === "risk" ? { [risk]: { lte: now }, [due]: { gt: now } } : { [due]: { lte: now, gte: new Date(now.getTime() - SLA_BREACH_WINDOW_DAYS * DAY_MS) } };
  const where = { workItem: open, ...(measure === "response" ? { respondedAt: null } : {}), ...window };
  const select = { workItemId: true, responseDueAt: true, resolutionDueAt: true } as const;
  const [cases, requests] = await Promise.all([prisma.serviceCase.findMany({ where, select }), prisma.serviceRequest.findMany({ where, select })]);
  return [...cases, ...requests].map((c) => ({ id: c.workItemId, occasion: `sla:${measure}:${(measure === "response" ? c.responseDueAt : c.resolutionDueAt)!.toISOString()}` }));
}

export const AUTOMATION_TRIGGERS = {
  /** Parado X dias no passo da regra (era STAGE_IDLE_TIME). */
  IDLE_IN_STEP: {
    label: "Parado há X dias no passo",
    entities: ["DEAL"],
    step: "required",
    scheduled: true,
    config: (raw) => {
      const days = raw.days;
      if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > MAX_IDLE_DAYS) {
        throw new Error(`Indica os dias (número inteiro entre 1 e ${MAX_IDLE_DAYS})`);
      }
      return { days };
    },
    findDue: async (prisma, rule) => {
      const days = rule.triggerConfig.days as number;
      if (!rule.stepId || !days) return [];
      const threshold = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      const deals = await prisma.deal.findMany({ where: { stageId: rule.stepId, stageEnteredAt: { lte: threshold } }, select: { id: true, stageEnteredAt: true } });
      // Uma vez por entrada no passo: se sair e voltar, conta de novo.
      return deals.map((d) => ({ id: d.id, occasion: `passo:${d.stageEnteredAt.toISOString()}` }));
    },
  },
  /**
   * Propostas enviadas cuja validade termina dentro de X dias (0 = no último dia), de hora a hora (Fase 8c). Uma vez por
   * proposta e data de validade: mudar a validade volta a armar a regra. As que já passaram não contam (uma regra nova
   * não dispara para propostas antigas).
   */
  VALIDITY_ENDING: {
    label: "Validade a terminar",
    entities: ["PROPOSAL"],
    step: "optional",
    scheduled: true,
    config: (raw) => {
      const days = raw.days;
      if (typeof days !== "number" || !Number.isInteger(days) || days < 0 || days > MAX_VALIDITY_DAYS) {
        throw new Error(`Indica com quantos dias de antecedência (número inteiro entre 0 e ${MAX_VALIDITY_DAYS})`);
      }
      return { days };
    },
    findDue: async (prisma, rule) => {
      const days = rule.triggerConfig.days;
      if (typeof days !== "number") return [];
      const today = new Date(`${dayIn(new Date(), DEFAULT_TIME_ZONE)}T00:00:00.000Z`);
      const until = new Date(today.getTime() + days * DAY_MS);
      const proposals = await prisma.proposal.findMany({ where: { status: "SENT", validUntil: { gte: today, lte: until } }, select: { id: true, validUntil: true } });
      return proposals.map((p) => ({ id: p.id, occasion: `validade:${p.validUntil!.toISOString().slice(0, 10)}` }));
    },
  },
  /**
   * Contratos (Fase 9b): o período que acabou mais recentemente, ainda por fechar, tem algum equipamento sem leitura,
   * X dias depois do fim (1 = no dia seguinte). Uma vez por contrato e período; só até 31 dias depois do prazo.
   */
  READING_MISSING: {
    label: "Leitura de contador em falta",
    entities: ["CONTRACT"],
    step: "optional",
    scheduled: true,
    config: (raw) => {
      const days = raw.days;
      if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > MAX_READING_DAYS) {
        throw new Error(`Indica quantos dias depois do fim do período (número inteiro entre 1 e ${MAX_READING_DAYS})`);
      }
      return { days };
    },
    findDue: async (prisma, rule) => {
      const days = rule.triggerConfig.days;
      if (typeof days !== "number") return [];
      const today = dayIn(new Date(), DEFAULT_TIME_ZONE);
      // O período em causa acabou entre (hoje − prazo − janela) e (hoje − prazo).
      const earliestEnd = new Date(`${addDays(today, -(days + READING_WINDOW_DAYS))}T00:00:00.000Z`);
      const contracts = await prisma.contract.findMany({
        where: { startDate: { lte: new Date(`${today}T00:00:00.000Z`) }, OR: [{ endDate: null }, { endDate: { gte: earliestEnd } }], equipment: { some: {} } },
        select: { id: true, startDate: true, endDate: true, billingPeriod: true, equipment: { select: { equipmentId: true } } },
      });
      const due: DueRecord[] = [];
      for (const contract of contracts) {
        const spec = specOf(contract);
        const current = lastStartedIndex(spec, today);
        const latest = periodAt(spec, current);
        const period = latest && latest.end < today ? latest : periodAt(spec, current - 1);
        if (!period) continue;
        const dueDay = addDays(period.end, days);
        if (today < dueDay || today > addDays(dueDay, READING_WINDOW_DAYS)) continue;
        if (await prisma.contractPeriod.count({ where: { contractId: contract.id, periodStart: new Date(`${period.start}T00:00:00.000Z`) } })) continue;
        const usage = (await computeUsage(prisma, contract, [period], contract.equipment.map((e) => e.equipmentId))).get(period.index)!;
        if ([...usage.values()].some((u) => u.state === "MISSING")) due.push({ id: contract.id, occasion: `leituras:${period.end}` });
      }
      return due;
    },
  },
  /**
   * SLA das assistências (Fase 9c) e dos pedidos de atendimento (10h3): o prazo de resposta ou de resolução entrou em
   * risco (a percentagem das definições do módulo «SLA»). De 5 em 5 minutos.
   */
  SLA_AT_RISK: {
    label: "SLA em risco",
    entities: ["WORK_ITEM"],
    step: "optional",
    scheduled: true,
    cadence: "frequent",
    module: "sla",
    config: slaConfig,
    findDue: (prisma, rule) => slaDue(prisma, rule, "risk"),
  },
  /** O prazo de resposta ou de resolução passou sem a assistência ou o pedido responder / fechar (até 7 dias depois). */
  SLA_BREACHED: {
    label: "SLA falhado",
    entities: ["WORK_ITEM"],
    step: "optional",
    scheduled: true,
    cadence: "frequent",
    module: "sla",
    config: slaConfig,
    findDue: (prisma, rule) => slaDue(prisma, rule, "breach"),
  },
  /** Fechou-se a última tarefa em aberto do registo (era TASK_COMPLETED). */
  ALL_TASKS_CLOSED: {
    label: "Todas as tarefas fechadas",
    entities: ["DEAL"],
    step: "required",
    scheduled: false,
    config: () => ({}),
    matches: async (prisma, event) =>
      (await prisma.workItem.count({ where: { dealId: event.entityId, status: { in: OPEN_WORK_ITEM_STATUSES } } })) === 0,
  },
  /** Um campo do registo mudou (as condições dizem para que valores). */
  FIELD_CHANGED: {
    label: "Campo alterado",
    entities: ["DEAL", "WORK_ITEM", "LEAD", "PROPOSAL"],
    step: "optional",
    scheduled: false,
    config: (raw, entity) => {
      const field = entity.fields.find((f) => f.name === raw.field && entity.changeTracked.includes(f.name));
      if (!field) throw new Error("Escolhe o campo que tem de mudar");
      return { field: field.name };
    },
    matches: async (_prisma, event, config) => !!event.changedFields?.includes(config.field as string),
  },
  /** Criado (por uma pessoa, pela API pública ou por outra automação). Fase 3b. */
  CREATED: {
    label: "Criado",
    entities: ["DEAL", "WORK_ITEM", "LEAD", "PROPOSAL", "CONTRACT"],
    step: "optional",
    scheduled: false,
    config: () => ({}),
  },
  /**
   * Cobranças (Fase 9g): passaram X dias do vencimento de um documento em aberto (0 = no próprio dia do vencimento,
   * 1 = no dia seguinte). Uma vez por documento e vencimento; só até 31 dias depois do prazo (ligar uma regra não cria tarefas para dívidas antigas).
   */
  RECEIVABLE_OVERDUE: {
    label: "Fatura vencida",
    entities: ["RECEIVABLE"],
    step: "optional",
    scheduled: true,
    config: (raw) => {
      const days = raw.days;
      if (typeof days !== "number" || !Number.isInteger(days) || days < 0 || days > MAX_OVERDUE_DAYS) {
        throw new Error(`Indica quantos dias depois do vencimento (número inteiro entre 0 e ${MAX_OVERDUE_DAYS})`);
      }
      return { days };
    },
    findDue: async (prisma, rule) => {
      const days = rule.triggerConfig.days;
      if (typeof days !== "number") return [];
      const today = dayIn(new Date(), DEFAULT_TIME_ZONE);
      // Vence (ou venceu) entre (hoje − prazo − janela) e (hoje − prazo).
      const latest = plusDays(today, -days);
      const earliest = plusDays(today, -(days + TRIGGER_WINDOW_DAYS));
      const rows = await prisma.receivable.findMany({
        where: { status: "OPEN", dueDate: { gte: new Date(`${earliest}T00:00:00.000Z`), lte: new Date(`${latest}T00:00:00.000Z`) } },
        select: { id: true, dueDate: true },
      });
      return rows.map((r) => ({ id: r.id, occasion: `vencimento:${r.dueDate.toISOString().slice(0, 10)}` }));
    },
  },
  /**
   * Cobranças (Fase 9g): a promessa de pagamento mais recente de um documento em aberto falhou (a data passou sem o
   * valor prometido ter sido pago), X dias depois da data (1 = no dia seguinte). Uma vez por promessa; só até 31 dias.
   */
  PROMISE_BROKEN: {
    label: "Promessa de pagamento falhada",
    entities: ["RECEIVABLE"],
    step: "optional",
    scheduled: true,
    config: (raw) => {
      const days = raw.days;
      if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > MAX_PROMISE_DAYS) {
        throw new Error(`Indica quantos dias depois da data prometida (número inteiro entre 1 e ${MAX_PROMISE_DAYS})`);
      }
      return { days };
    },
    findDue: async (prisma, rule) => {
      const days = rule.triggerConfig.days;
      if (typeof days !== "number") return [];
      const today = dayIn(new Date(), DEFAULT_TIME_ZONE);
      const latest = plusDays(today, -days);
      const earliest = plusDays(today, -(days + TRIGGER_WINDOW_DAYS));
      const rows = await prisma.$queryRaw<Array<{ id: string; entryId: string }>>`
        SELECT r."id", p."id" AS "entryId" FROM "Receivable" r
        JOIN LATERAL (
          SELECT e."id", e."promisedDate", e."promisedAmount", e."openAmountAtEntry" FROM "CollectionEntry" e
          WHERE e."receivableId" = r."id" AND e."kind" = 'PROMISE'
          ORDER BY e."createdAt" DESC, e."id" DESC LIMIT 1
        ) p ON true
        WHERE r."status" = 'OPEN' AND (p."openAmountAtEntry" - r."openAmount") < p."promisedAmount"
          AND p."promisedDate" BETWEEN ${earliest}::date AND ${latest}::date`;
      return rows.map((r) => ({ id: r.id, occasion: `promessa:${r.entryId}` }));
    },
  },
  /** Mudou para o passo da regra (criar já num passo não conta: usa «criado» com o passo). Fase 3b. */
  ENTERED_STEP: {
    label: "Entrou no passo",
    entities: ["DEAL", "WORK_ITEM"],
    step: "required",
    scheduled: false,
    config: () => ({}),
  },
  /** Fechado: negócio ganho ou perdido, tarefa concluída ou cancelada, lead convertida ou perdida, proposta aceite ou rejeitada. */
  CLOSED: {
    label: "Fechado",
    entities: ["DEAL", "WORK_ITEM", "LEAD", "PROPOSAL"],
    step: "optional",
    scheduled: false,
    config: () => ({}),
  },
  /** Parou um cronómetro do item (parar, mudar de cronómetro ou fechar o item; os registos manuais não). Fase 4b. */
  TIMER_STOPPED: {
    label: "Cronómetro parado",
    entities: ["WORK_ITEM"],
    step: "optional",
    scheduled: false,
    config: () => ({}),
  },
} satisfies Record<string, AutomationTrigger>;

export type AutomationTriggerId = keyof typeof AUTOMATION_TRIGGERS;

export const AUTOMATION_TRIGGER_IDS = Object.keys(AUTOMATION_TRIGGERS) as AutomationTriggerId[];

export const isAutomationTriggerId = (value: unknown): value is AutomationTriggerId =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(AUTOMATION_TRIGGERS, value);

export const automationTrigger = (id: AutomationTriggerId): AutomationTrigger => AUTOMATION_TRIGGERS[id];
