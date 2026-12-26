import { ModuleId } from "../../modules/module-manifest";
import { PrismaService } from "../../prisma/prisma.service";
import { WorkflowEntityType } from "../../workflows/workflow-registry";
import { AutomationField } from "./conditions";
import { proposalCode } from "../../proposals/proposal-math";
import { contractCode } from "../../contracts/contract-rules";
import { daysOverdue } from "../../receivables/receivable-rules";
import { dayIn } from "../../common/time-zone";
import { DEFAULT_TIME_ZONE } from "../../time-entries/time-entry-rules";

/**
 * Tipos de registo com automações (Fase 3a; tarefas e leads na 3b; docs/plano-fase-3-automacoes.md). Um módulo novo
 * junta aqui uma linha: o módulo de que depende, o tipo de fluxo (âmbito fluxo/passo), os campos que as condições podem
 * usar (os campos personalizados «disponíveis em automações» juntam-se sozinhos), o campo do responsável, as variáveis
 * dos modelos de texto e como carregar um registo. Um teste estrutural confere cada linha.
 */

export interface LoadedRecord {
  values: Record<string, unknown>;
  workflowId: string | null;
  stepId: string | null;
  /** Responsável (negócio: dono; tarefa: responsável; lead: responsável). */
  ownerId: string | null;
  /** Ligações que uma tarefa criada a partir deste registo herda. */
  links: { companyId?: string | null; contactId?: string | null; dealId?: string | null; leadId?: string | null; proposalId?: string | null };
  /** Valores das variáveis dos modelos de texto. */
  variables: Record<string, string | null>;
}

export interface AutomationEntity {
  label: string;
  module: ModuleId | null;
  /** Tipo de fluxo destes registos (o passo de uma regra tem de ser de um fluxo deste tipo); `null` = sem fluxo. */
  workflowEntity: WorkflowEntityType | null;
  /** Tipo de registo dos campos personalizados (os «disponíveis em automações» entram nas condições). */
  customFieldEntity: string;
  fields: AutomationField[];
  /** Campos cuja mudança o serviço do registo comunica (gatilho «campo alterado»). */
  changeTracked: string[];
  /** Campo do responsável (ação «atribuir»). */
  ownerField: string;
  /** Variáveis dos modelos de texto (nome → descrição). */
  variables: Record<string, string>;
  load: (prisma: PrismaService, id: string) => Promise<LoadedRecord | null>;
  setOwner: (prisma: PrismaService, id: string, userId: string) => Promise<void>;
  /** Nome de cada registo (para o histórico); os que já não existem ficam de fora. */
  labels: (prisma: PrismaService, ids: string[]) => Promise<Map<string, string>>;
}

const BUSINESS_AREAS = [
  { value: "IMPRESSAO", label: "Impressão" },
  { value: "SOFTWARE", label: "Software" },
  { value: "INFORMATICA", label: "Informática" },
  { value: "PAPELARIA", label: "Papelaria" },
  { value: "POS", label: "POS" },
  { value: "ASSISTENCIA", label: "Assistência" },
  { value: "OUTRO", label: "Outro" },
];

export const AUTOMATION_ENTITIES = {
  DEAL: {
    label: "Negócios",
    module: "deals",
    workflowEntity: "DEAL",
    customFieldEntity: "DEAL",
    fields: [
      { name: "value", label: "Valor", kind: "number" },
      { name: "probability", label: "Probabilidade", kind: "number" },
      { name: "estimatedMargin", label: "Margem estimada", kind: "number" },
      { name: "type", label: "Tipo de negócio", kind: "option", options: BUSINESS_AREAS },
      { name: "ownerId", label: "Responsável", kind: "user" },
      { name: "outcome", label: "Resultado", kind: "option", options: [{ value: "WON", label: "Ganho" }, { value: "LOST", label: "Perdido" }] },
    ],
    // Os que DealsService.update compara (o responsável muda-se pela ação «atribuir»).
    changeTracked: ["value", "probability", "type", "estimatedMargin", "ownerId"],
    ownerField: "ownerId",
    variables: { titulo: "Título do negócio", empresa: "Empresa", contacto: "Contacto" },
    load: async (prisma, id) => {
      const deal = await prisma.deal.findUnique({ where: { id }, include: { stage: true, company: { select: { name: true } }, contact: { select: { name: true } } } });
      if (!deal) return null;
      return {
        values: {
          value: deal.value, probability: deal.probability, estimatedMargin: deal.estimatedMargin, type: deal.type, ownerId: deal.ownerId,
          outcome: deal.stage.category === "DONE" ? deal.stage.outcome : null,
        },
        workflowId: deal.pipelineId,
        stepId: deal.stageId,
        ownerId: deal.ownerId,
        links: { dealId: deal.id, companyId: deal.companyId, contactId: deal.contactId },
        variables: { titulo: deal.title, empresa: deal.company?.name ?? null, contacto: deal.contact?.name ?? null },
      };
    },
    setOwner: async (prisma, id, userId) => {
      await prisma.deal.update({ where: { id }, data: { ownerId: userId } });
    },
    labels: async (prisma, ids) => new Map((await prisma.deal.findMany({ where: { id: { in: ids } }, select: { id: true, title: true } })).map((d) => [d.id, d.title])),
  },
  /** Tarefas (itens de trabalho, núcleo). */
  WORK_ITEM: {
    label: "Tarefas",
    module: null,
    workflowEntity: "WORK_ITEM",
    customFieldEntity: "WORK_ITEM",
    fields: [
      { name: "typeId", label: "Tipo de tarefa", kind: "option", optionsFrom: "workItemTypes" },
      {
        name: "status", label: "Estado", kind: "option",
        options: [{ value: "PENDING", label: "Pendente" }, { value: "IN_PROGRESS", label: "Em progresso" }, { value: "DONE", label: "Concluída" }, { value: "CANCELLED", label: "Cancelada" }],
      },
      {
        name: "priority", label: "Prioridade", kind: "option",
        options: [{ value: "BAIXA", label: "Baixa" }, { value: "NORMAL", label: "Normal" }, { value: "ALTA", label: "Alta" }, { value: "URGENTE", label: "Urgente" }],
      },
      { name: "assigneeId", label: "Responsável", kind: "user" },
      // Dados das assistências (módulo assistencias, Fase 4a): vazios nas tarefas que não são assistências.
      { name: "underWarranty", label: "Em garantia (assistências)", kind: "option", options: [{ value: "YES", label: "Sim" }, { value: "NO", label: "Não" }, { value: "UNKNOWN", label: "Não se sabe" }] },
      { name: "brand", label: "Marca (assistências)", kind: "text" },
    ],
    changeTracked: ["typeId", "status", "priority", "assigneeId", "underWarranty", "brand"],
    ownerField: "assigneeId",
    variables: { titulo: "Título da tarefa", empresa: "Empresa", contacto: "Contacto" },
    load: async (prisma, id) => {
      const task = await prisma.workItem.findUnique({
        where: { id },
        include: {
          type: { select: { workflowId: true } },
          company: { select: { name: true } },
          contact: { select: { name: true } },
          serviceCase: { select: { underWarranty: true, brand: true } },
        },
      });
      if (!task) return null;
      return {
        values: {
          typeId: task.typeId, status: task.status, priority: task.priority, assigneeId: task.assigneeId,
          underWarranty: task.serviceCase?.underWarranty ?? null, brand: task.serviceCase?.brand ?? null,
        },
        workflowId: task.type.workflowId,
        stepId: task.stepId,
        ownerId: task.assigneeId,
        links: { companyId: task.companyId, contactId: task.contactId, dealId: task.dealId, leadId: task.leadId },
        variables: { titulo: task.title, empresa: task.company?.name ?? null, contacto: task.contact?.name ?? null },
      };
    },
    setOwner: async (prisma, id, userId) => {
      await prisma.workItem.update({ where: { id }, data: { assigneeId: userId } });
    },
    labels: async (prisma, ids) => new Map((await prisma.workItem.findMany({ where: { id: { in: ids } }, select: { id: true, title: true } })).map((t) => [t.id, t.title])),
  },
  /** Leads (módulo leads): sem fluxo. */
  LEAD: {
    label: "Leads",
    module: "leads",
    workflowEntity: null,
    customFieldEntity: "LEAD",
    fields: [
      {
        name: "status", label: "Estado", kind: "option",
        options: [
          { value: "NOVO", label: "Novo" }, { value: "CONTACTADO", label: "Contactado" }, { value: "SEM_RESPOSTA", label: "Sem resposta" },
          { value: "CONVERTIDO", label: "Convertido" }, { value: "PERDIDO", label: "Perdido" },
        ],
      },
      { name: "kind", label: "Tipo de lead", kind: "option", options: [{ value: "COMPANY", label: "Empresa" }, { value: "PERSON", label: "Pessoa" }] },
      { name: "interest", label: "Interesse", kind: "option", options: BUSINESS_AREAS },
      { name: "source", label: "Origem", kind: "text" },
      { name: "responsavelId", label: "Responsável", kind: "user" },
    ],
    changeTracked: ["status", "interest", "responsavelId"],
    ownerField: "responsavelId",
    variables: { nome: "Nome", empresa: "Empresa", telefone: "Telefone", email: "Email" },
    load: async (prisma, id) => {
      const lead = await prisma.lead.findUnique({ where: { id } });
      if (!lead) return null;
      return {
        values: { status: lead.status, kind: lead.kind, interest: lead.interest, source: lead.source, responsavelId: lead.responsavelId },
        workflowId: null,
        stepId: null,
        ownerId: lead.responsavelId,
        // A tarefa de uma lead liga-se só à lead (como a tarefa de primeiro contacto sempre fez).
        links: { leadId: lead.id },
        variables: { nome: lead.name, empresa: lead.companyName, telefone: lead.phone, email: lead.email },
      };
    },
    setOwner: async (prisma, id, userId) => {
      await prisma.lead.update({ where: { id }, data: { responsavelId: userId } });
    },
    labels: async (prisma, ids) => new Map((await prisma.lead.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((l) => [l.id, l.name])),
  },
  /**
   * Propostas internas (módulo propostas, Fase 8c): sem fluxo (os estados são fixos). Sem custos nem margens nos campos:
   * as condições aparecem no editor e no histórico, que não escondem custos.
   */
  PROPOSAL: {
    label: "Propostas",
    module: "propostas",
    workflowEntity: null,
    customFieldEntity: "PROPOSAL",
    fields: [
      {
        name: "status", label: "Estado", kind: "option",
        options: [
          { value: "DRAFT", label: "Rascunho" }, { value: "READY", label: "Preparada" }, { value: "SENT", label: "Enviada" },
          { value: "ACCEPTED", label: "Aceite" }, { value: "REJECTED", label: "Rejeitada" },
        ],
      },
      { name: "assigneeId", label: "Responsável", kind: "user" },
      { name: "oneOffSubtotal", label: "Valor único sem IVA", kind: "number" },
      { name: "monthlySubtotal", label: "Valor mensal sem IVA", kind: "number" },
      { name: "termMonths", label: "Duração do contrato (meses)", kind: "number" },
    ],
    // Os que ProposalsService comunica (o estado muda pelas transições; o responsável pela ficha ou por «atribuir»).
    changeTracked: ["status", "assigneeId"],
    ownerField: "assigneeId",
    variables: { numero: "Número (PI-0001)", titulo: "Título da proposta", empresa: "Empresa", contacto: "Contacto", referencia: "Referência externa" },
    load: async (prisma, id) => {
      const p = await prisma.proposal.findUnique({ where: { id }, include: { company: { select: { name: true } }, contact: { select: { name: true } } } });
      if (!p) return null;
      return {
        values: {
          status: p.status, assigneeId: p.assigneeId, oneOffSubtotal: Number(p.oneOffSubtotal), monthlySubtotal: Number(p.monthlySubtotal), termMonths: p.termMonths,
        },
        workflowId: null,
        stepId: null,
        // Sem responsável, quem a criou (a tarefa de acompanhamento vai para alguém).
        ownerId: p.assigneeId ?? p.createdById,
        links: { proposalId: p.id, companyId: p.companyId, contactId: p.contactId, dealId: p.dealId },
        variables: { numero: proposalCode(p.number), titulo: p.title, empresa: p.company?.name ?? null, contacto: p.contact?.name ?? null, referencia: p.externalReference },
      };
    },
    setOwner: async (prisma, id, userId) => {
      await prisma.proposal.update({ where: { id }, data: { assigneeId: userId } });
    },
    labels: async (prisma, ids) =>
      new Map((await prisma.proposal.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, title: true } })).map((p) => [p.id, `${proposalCode(p.number)} ${p.title}`])),
  },
  /**
   * Contratos de impressão gerida (módulo contratos, Fase 9b): sem fluxo. Sem valores nas condições (são do contrato,
   * não do período). A tarefa criada liga-se ao cliente.
   */
  CONTRACT: {
    label: "Contratos",
    module: "contratos",
    workflowEntity: null,
    customFieldEntity: "CONTRACT",
    fields: [
      { name: "assigneeId", label: "Responsável", kind: "user" },
      {
        name: "billingPeriod", label: "Periodicidade", kind: "option",
        options: [{ value: "MONTHLY", label: "Mensal" }, { value: "QUARTERLY", label: "Trimestral" }, { value: "SEMIANNUAL", label: "Semestral" }, { value: "ANNUAL", label: "Anual" }],
      },
    ],
    changeTracked: [],
    ownerField: "assigneeId",
    variables: { numero: "Número (CT-0001)", titulo: "Título do contrato", empresa: "Empresa", contacto: "Contacto" },
    load: async (prisma, id) => {
      const c = await prisma.contract.findUnique({ where: { id }, include: { company: { select: { name: true } }, contact: { select: { name: true } } } });
      if (!c) return null;
      return {
        values: { assigneeId: c.assigneeId, billingPeriod: c.billingPeriod },
        workflowId: null,
        stepId: null,
        // Sem responsável, quem o criou (a tarefa de pedir as leituras vai para alguém).
        ownerId: c.assigneeId ?? c.createdById,
        links: { companyId: c.companyId, contactId: c.contactId },
        variables: { numero: contractCode(c.number), titulo: c.title, empresa: c.company?.name ?? null, contacto: c.contact?.name ?? null },
      };
    },
    setOwner: async (prisma, id, userId) => {
      await prisma.contract.update({ where: { id }, data: { assigneeId: userId } });
    },
    labels: async (prisma, ids) =>
      new Map((await prisma.contract.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, title: true } })).map((c) => [c.id, `${contractCode(c.number)} ${c.title}`])),
  },
  /**
   * Documentos em dívida (módulo cobrancas, Fase 9g): sem fluxo. Condições pelo responsável, o valor em dívida e os
   * dias de atraso. Responsável: o da cobrança, senão o do cliente. A tarefa criada liga-se ao cliente.
   */
  RECEIVABLE: {
    label: "Cobranças",
    module: "cobrancas",
    workflowEntity: null,
    customFieldEntity: "RECEIVABLE",
    fields: [
      { name: "assigneeId", label: "Responsável", kind: "user" },
      { name: "openAmount", label: "Valor em dívida", kind: "number" },
      { name: "daysOverdue", label: "Dias de atraso", kind: "number" },
    ],
    changeTracked: [],
    ownerField: "assigneeId",
    variables: { numero: "Número do documento", cliente: "Cliente", em_divida: "Valor em dívida", vencimento: "Vencimento", dias_atraso: "Dias de atraso" },
    load: async (prisma, id) => {
      const r = await prisma.receivable.findUnique({
        where: { id },
        include: { company: { select: { name: true, ownerId: true } }, contact: { select: { name: true, ownerId: true } } },
      });
      if (!r) return null;
      const due = r.dueDate.toISOString().slice(0, 10);
      const late = r.status === "OPEN" ? daysOverdue(due, dayIn(new Date(), DEFAULT_TIME_ZONE)) : 0;
      const open = Number(r.openAmount);
      return {
        values: { assigneeId: r.assigneeId, openAmount: open, daysOverdue: late },
        workflowId: null,
        stepId: null,
        ownerId: r.assigneeId ?? r.company?.ownerId ?? r.contact?.ownerId ?? null,
        links: { companyId: r.companyId, contactId: r.contactId },
        variables: {
          numero: r.documentNumber,
          cliente: r.company?.name ?? r.contact?.name ?? r.customerName,
          em_divida: new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR" }).format(open),
          vencimento: `${due.slice(8, 10)}/${due.slice(5, 7)}/${due.slice(0, 4)}`,
          dias_atraso: String(late),
        },
      };
    },
    setOwner: async (prisma, id, userId) => {
      await prisma.receivable.update({ where: { id }, data: { assigneeId: userId } });
    },
    labels: async (prisma, ids) =>
      new Map(
        (await prisma.receivable.findMany({ where: { id: { in: ids } }, select: { id: true, documentNumber: true, customerName: true, company: { select: { name: true } } } })).map((r) => [
          r.id,
          `${r.documentNumber} ${r.company?.name ?? r.customerName ?? ""}`.trim(),
        ]),
      ),
  },
} satisfies Record<string, AutomationEntity>;

export type AutomationEntityType = keyof typeof AUTOMATION_ENTITIES;

export const AUTOMATION_ENTITY_TYPES = Object.keys(AUTOMATION_ENTITIES) as AutomationEntityType[];

export const isAutomationEntityType = (value: unknown): value is AutomationEntityType =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(AUTOMATION_ENTITIES, value);

export const automationEntity = (type: AutomationEntityType): AutomationEntity => AUTOMATION_ENTITIES[type];
