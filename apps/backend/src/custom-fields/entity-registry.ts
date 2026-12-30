import { Prisma, Role } from "@prisma/client";
import { WriteArea } from "../auth/permissions";
import { ModuleId } from "../modules/module-manifest";
import { PrismaService } from "../prisma/prisma.service";

/**
 * Tipos de registo que aceitam campos personalizados (Fase 0b, docs/plano-fase-0-fundacoes.md).
 *
 * Um módulo novo (encomendas, assistências...) junta aqui uma linha e fica com campos personalizados sem mais
 * alterações: a que módulo pertence (desligado → 404), quem pode preencher os valores (a MESMA matriz que protege a
 * edição do próprio registo) e como confirmar que um registo existe.
 * Um teste estrutural (entity-registry.spec.ts) garante que cada linha está completa.
 */
export interface CustomFieldEntity {
  label: string;
  /** Módulo opcional a que pertence; `null` = núcleo (sempre ativo). */
  module: ModuleId | null;
  /** Área de permissões que decide quem pode preencher/alterar valores (a mesma da edição do registo; configurável). */
  writeArea: WriteArea;
  exists: (prisma: PrismaService, id: string) => Promise<boolean>;
  /**
   * Quem escreve, quando não é só a área (Fase 10d1: um pedido de férias é de quem pediu, enquanto estiver pendente,
   * e da gestão das férias). Sem isto, vale `writeArea`.
   */
  canWrite?: (prisma: PrismaService, viewer: { userId: string; role: Role }, id: string, canWriteArea: (area: WriteArea) => boolean) => Promise<boolean>;
  /**
   * Âmbitos dentro do tipo de registo (Fase 2b): um campo pode aplicar-se a todos ("") ou só a um âmbito (nas tarefas,
   * um tipo de tarefa). Sem isto, só "" é aceite.
   */
  scopes?: {
    label: string;
    isValid: (prisma: PrismaService, scopeId: string) => Promise<boolean>;
    /** Âmbito de um registo (o tipo da tarefa); `null` se o registo não existir. */
    of: (prisma: PrismaService, entityId: string) => Promise<string | null>;
    /** Onde está o âmbito (Fase F2b: os campos calculados leem-no dentro da transação da gravação). */
    column: { model: Prisma.ModelName; column: string };
  };
}

export const CUSTOM_FIELD_ENTITIES = {
  COMPANY: {
    label: "Empresas",
    module: null,
    writeArea: "companies",
    exists: async (prisma, id) => (await prisma.company.count({ where: { id } })) > 0,
  },
  CONTACT: {
    label: "Contactos",
    module: null,
    writeArea: "contacts",
    exists: async (prisma, id) => (await prisma.contact.count({ where: { id } })) > 0,
  },
  LEAD: {
    label: "Leads",
    module: "leads",
    writeArea: "leads",
    exists: async (prisma, id) => (await prisma.lead.count({ where: { id } })) > 0,
  },
  DEAL: {
    label: "Negócios",
    module: "deals",
    writeArea: "deals",
    exists: async (prisma, id) => (await prisma.deal.count({ where: { id } })) > 0,
  },
  /** Tarefas (itens de trabalho, Fase 2b): campos para todas, ou só para um tipo de tarefa. */
  WORK_ITEM: {
    label: "Tarefas",
    module: null,
    writeArea: "dailyWork",
    exists: async (prisma, id) => (await prisma.workItem.count({ where: { id } })) > 0,
    scopes: {
      label: "tipo de tarefa",
      isValid: async (prisma, scopeId) => (await prisma.workItemType.count({ where: { id: scopeId } })) > 0,
      of: async (prisma, entityId) => (await prisma.workItem.findUnique({ where: { id: entityId }, select: { typeId: true } }))?.typeId ?? null,
      column: { model: "WorkItem", column: "typeId" },
    },
  },
  /** Produtos do catálogo (Fase 5a). */
  PRODUCT: {
    label: "Produtos",
    module: "produtos",
    writeArea: "catalog",
    exists: async (prisma, id) => (await prisma.product.count({ where: { id } })) > 0,
  },
  /** Encomendas de cliente (Fase 6a). */
  ORDER: {
    label: "Encomendas",
    module: "encomendas",
    writeArea: "orders",
    exists: async (prisma, id) => (await prisma.salesOrder.count({ where: { id } })) > 0,
  },
  /** Propostas internas (Fase 8a). */
  PROPOSAL: {
    label: "Propostas",
    module: "propostas",
    writeArea: "proposals",
    exists: async (prisma, id) => (await prisma.proposal.count({ where: { id } })) > 0,
  },
  /** Equipamentos dos clientes (Fase 9a). */
  EQUIPMENT: {
    label: "Equipamentos",
    module: "equipamentos",
    writeArea: "equipment",
    exists: async (prisma, id) => (await prisma.equipment.count({ where: { id } })) > 0,
  },
  /** Contratos de impressão gerida (Fase 9b). */
  CONTRACT: {
    label: "Contratos",
    module: "contratos",
    writeArea: "contracts",
    exists: async (prisma, id) => (await prisma.contract.count({ where: { id } })) > 0,
  },
  /** Documentos em dívida (Fase 9g). */
  RECEIVABLE: {
    label: "Cobranças",
    module: "cobrancas",
    writeArea: "collections",
    exists: async (prisma, id) => (await prisma.receivable.count({ where: { id } })) > 0,
  },
  /** Devoluções de clientes (Fase 9j1). */
  CUSTOMER_RETURN: {
    label: "Devoluções de clientes",
    module: "devolucoes",
    writeArea: "returns",
    exists: async (prisma, id) => (await prisma.customerReturn.count({ where: { id } })) > 0,
  },
  /** Devoluções ao fornecedor (Fase 9j2): escrevem na área das compras. */
  SUPPLIER_RETURN: {
    label: "Devoluções ao fornecedor",
    module: "devolucoes-fornecedor",
    writeArea: "purchases",
    exists: async (prisma, id) => (await prisma.supplierReturn.count({ where: { id } })) > 0,
  },
  /**
   * Pedidos de férias e ausências (Fase 10d1). Veem-nos a própria pessoa, quem está acima e a gestão (`ScopesService`);
   * escrevem quem pediu, enquanto estiver pendente, e a gestão das férias.
   */
  LEAVE_REQUEST: {
    label: "Pedidos de ausência",
    module: "ferias",
    writeArea: "leave",
    exists: async (prisma, id) => (await prisma.leaveRequest.count({ where: { id } })) > 0,
    canWrite: async (prisma, viewer, id, canWriteArea) => {
      if (viewer.role === "ADMINISTRADOR" || canWriteArea("leave")) return true;
      return (await prisma.leaveRequest.count({ where: { id, userId: viewer.userId, status: "PENDING" } })) > 0;
    },
  },
  /**
   * Correções do ponto (Fase 10e1). Veem-nas a própria pessoa, quem está acima e a área restrita «Ponto: gestão»
   * (`ScopesService`); escrevem quem pediu, enquanto estiver pendente, e a área.
   */
  TIMECLOCK_CORRECTION: {
    label: "Correções do ponto",
    module: "ponto",
    writeArea: "timeclock",
    exists: async (prisma, id) => (await prisma.timeClockCorrection.count({ where: { id } })) > 0,
    canWrite: async (prisma, viewer, id, canWriteArea) => {
      if (canWriteArea("timeclock")) return true;
      return (await prisma.timeClockCorrection.count({ where: { id, requestedById: viewer.userId, status: "PENDING" } })) > 0;
    },
  },
  /**
   * Canais do chat (Fase 10f1). Veem-nos quem vê o canal (num privado, só os membros: `ScopesService`); escrevem quem
   * gere o canal e, nos públicos, a moderação (área `chat`). As mensagens diretas não têm campos.
   */
  CHAT_CHANNEL: {
    label: "Canais do chat",
    module: "chat",
    writeArea: "chat",
    exists: async (prisma, id) => (await prisma.chatChannel.count({ where: { id, kind: { not: "DIRECT" } } })) > 0,
    canWrite: async (prisma, viewer, id, canWriteArea) => {
      const channel = await prisma.chatChannel.findUnique({ where: { id }, select: { kind: true, archivedAt: true, members: { where: { userId: viewer.userId }, select: { role: true } } } });
      if (!channel || channel.kind === "DIRECT" || channel.archivedAt) return false;
      return channel.members[0]?.role === "MANAGER" || (channel.kind === "PUBLIC" && canWriteArea("chat"));
    },
  },
} satisfies Record<string, CustomFieldEntity>;

export type CustomFieldEntityType = keyof typeof CUSTOM_FIELD_ENTITIES;

export const CUSTOM_FIELD_ENTITY_TYPES = Object.keys(CUSTOM_FIELD_ENTITIES) as CustomFieldEntityType[];

export const isCustomFieldEntityType = (value: unknown): value is CustomFieldEntityType =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(CUSTOM_FIELD_ENTITIES, value);
