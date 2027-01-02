import { Prisma, PrismaClient } from "@prisma/client";
import { DEFAULT_WORK_ITEM_TYPE, SERVICE_CASE_TYPE } from "../../work-item-types/system-types";

/**
 * Regras de automação do sistema (Fase 3b, docs/plano-fase-3-automacoes.md): comportamentos que antes estavam escritos no
 * código e passaram a regras editáveis e desativáveis. O arranque cria as que faltem (pela chave) e nunca altera as que
 * existem; não se apagam (voltavam no arranque seguinte).
 */
export const SYSTEM_AUTOMATION_RULES: Array<{ systemKey: string; data: Omit<Prisma.AutomationRuleCreateInput, "systemKey"> }> = [
  {
    // Era LeadsService.create: a lead nova cria a tarefa de primeiro contacto para o dia seguinte, para o responsável da
    // lead ou, sem ele, para quem a criou.
    systemKey: "lead.first_contact",
    data: {
      name: "Primeiro contacto da lead",
      entityType: "LEAD",
      trigger: "CREATED",
      triggerConfig: {},
      conditions: [],
      action: "CREATE_WORK_ITEM",
      actionConfig: { typeId: DEFAULT_WORK_ITEM_TYPE, title: "Contactar lead: {nome}", assignee: { mode: "OWNER" }, due: { amount: 1, unit: "days" } },
    },
  },
  {
    // Fase 8c: a proposta enviada não fica esquecida. Era o seguimento a +2 dias úteis que o CLAUDE.md pedia ao n8n
    // (Fase 5), agora sobre a proposta interna: para o responsável da proposta (senão quem a criou).
    systemKey: "proposal.follow_up",
    data: {
      name: "Acompanhar proposta enviada",
      entityType: "PROPOSAL",
      trigger: "FIELD_CHANGED",
      triggerConfig: { field: "status" },
      conditions: [{ field: "status", operator: "eq", value: "SENT" }],
      action: "CREATE_WORK_ITEM",
      actionConfig: { typeId: DEFAULT_WORK_ITEM_TYPE, title: "Acompanhar proposta {numero}: {titulo}", assignee: { mode: "OWNER" }, due: { amount: 2, unit: "business_days" } },
    },
  },
  {
    // Fase 9b: o período acabou e falta a leitura de algum equipamento: tarefa para o responsável do contrato (senão
    // quem o criou), dois dias depois do fim do período, para o dia seguinte.
    systemKey: "contract.missing_reading",
    data: {
      name: "Pedir leituras em falta",
      entityType: "CONTRACT",
      trigger: "READING_MISSING",
      triggerConfig: { days: 2 },
      conditions: [],
      action: "CREATE_WORK_ITEM",
      actionConfig: { typeId: DEFAULT_WORK_ITEM_TYPE, title: "Registar leituras do contrato {numero}: {titulo}", assignee: { mode: "OWNER" }, due: { amount: 1, unit: "days" } },
    },
  },
  {
    // Fase 9c: o prazo de resolução de uma assistência passou: tarefa urgente para o responsável dela, para já. Sem
    // nenhuma política de SLA não dispara nunca; para escalar a outra pessoa, muda-se o responsável da tarefa na regra.
    // Fase 10h3: só nas assistências (os pedidos de atendimento também têm prazos, e não se lhes criam tarefas sem pedir).
    systemKey: "sla.resolution_breached",
    data: {
      name: "Avisar SLA falhado",
      entityType: "WORK_ITEM",
      trigger: "SLA_BREACHED",
      triggerConfig: { measure: "resolution" },
      conditions: [{ field: "typeId", operator: "eq", value: SERVICE_CASE_TYPE }],
      action: "CREATE_WORK_ITEM",
      actionConfig: { typeId: DEFAULT_WORK_ITEM_TYPE, title: "SLA falhado: {titulo}", assignee: { mode: "OWNER" }, priority: "URGENTE", due: { amount: 0, unit: "hours" } },
    },
  },
  {
    // Fase 9g: a fatura passou do prazo há uma semana e continua por pagar: tarefa de cobrança para o responsável da
    // cobrança (senão o do cliente), para o dia seguinte. Sem o módulo Cobranças não dispara.
    systemKey: "receivable.overdue",
    data: {
      name: "Cobrar fatura vencida",
      entityType: "RECEIVABLE",
      trigger: "RECEIVABLE_OVERDUE",
      triggerConfig: { days: 7 },
      conditions: [],
      action: "CREATE_WORK_ITEM",
      actionConfig: { typeId: "COBRANCA", title: "Cobrar {numero} ({cliente}): {em_divida}, vencida a {vencimento}", assignee: { mode: "OWNER" }, due: { amount: 1, unit: "days" } },
    },
  },
  {
    // Fase 9g: o cliente prometeu pagar e a data passou sem o pagamento: tarefa de cobrança de prioridade alta, no dia
    // seguinte à data prometida.
    systemKey: "receivable.promise_broken",
    data: {
      name: "Promessa de pagamento falhada",
      entityType: "RECEIVABLE",
      trigger: "PROMISE_BROKEN",
      triggerConfig: { days: 1 },
      conditions: [],
      action: "CREATE_WORK_ITEM",
      actionConfig: { typeId: "COBRANCA", title: "Promessa falhada: {numero} ({cliente}), {em_divida} em dívida", assignee: { mode: "OWNER" }, priority: "ALTA", due: { amount: 0, unit: "hours" } },
    },
  },
];

/** Cria as regras do sistema que faltem. Corre no arranque e depois de limpar a base de testes. */
export async function ensureSystemAutomationRules(prisma: Pick<PrismaClient, "automationRule">) {
  for (const rule of SYSTEM_AUTOMATION_RULES) {
    const exists = await prisma.automationRule.findUnique({ where: { systemKey: rule.systemKey }, select: { id: true } });
    if (!exists) {
      await prisma.automationRule.create({ data: { ...rule.data, systemKey: rule.systemKey } }).catch((err: { code?: string }) => {
        // Duas instâncias a arrancar ao mesmo tempo: a outra já a criou.
        if (err.code !== "P2002") throw err;
      });
    }
  }
}
