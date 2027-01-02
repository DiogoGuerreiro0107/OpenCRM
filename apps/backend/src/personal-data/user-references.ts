import type { Prisma } from "@prisma/client";

/**
 * O que acontece a cada coluna que aponta para um utilizador (Fase 10c1, docs/plano-fase-10-modulos-adicionais.md).
 *
 * - `OWNER`: responsável pelo trabalho em curso. Na saída do colaborador passa para outra pessoa (só o que cumpre
 *   `open`; o que já fechou fica, como rasto). Enquanto houver algum em curso, a conta não se anonimiza.
 * - `AUTHOR`: quem fez (criou, decidiu, alterou). Fica: é o rasto do que aconteceu; depois da anonimização mostra o nome
 *   anónimo.
 * - `SELF`: dados da própria pessoa. Entram na exportação; as notificações e as preferências apagam-se na anonimização.
 *
 * Um teste (user-references.spec.ts) lê o modelo do Prisma e falha se uma coluna com relação a `User` faltar aqui: um
 * módulo novo tem de decidir o que acontece aos seus dados quando alguém sai.
 */
export type UserRefKind = "OWNER" | "AUTHOR" | "SELF";

export interface UserReference {
  model: Prisma.ModelName;
  field: string;
  kind: UserRefKind;
  /** Para `OWNER`: o nome do que passa na saída (só o em curso: «Leads por fechar»). */
  label?: string;
  /** Para `OWNER`: o nome do tipo na exportação, que lista também o que já fechou («Leads»). */
  subject?: string;
  /** Para `OWNER`: o que conta como «em curso» (passa na saída). Sem filtro: todos. */
  open?: () => Record<string, unknown>;
  /** Para `OWNER`: a coluna com o nome legível de cada registo (na exportação). */
  titleField?: string;
}

const today = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};

export const USER_REFERENCES: UserReference[] = [
  // Responsável pelo trabalho em curso: passa para outra pessoa na saída.
  { model: "Company", field: "ownerId", kind: "OWNER", label: "Empresas", subject: "Empresas", titleField: "name" },
  { model: "Contact", field: "ownerId", kind: "OWNER", label: "Contactos", subject: "Contactos", titleField: "name" },
  { model: "Lead", field: "responsavelId", kind: "OWNER", label: "Leads por fechar", subject: "Leads", titleField: "name", open: () => ({ status: { in: ["NOVO", "CONTACTADO", "SEM_RESPOSTA"] } }) },
  { model: "Deal", field: "ownerId", kind: "OWNER", label: "Negócios por fechar", subject: "Negócios", titleField: "title", open: () => ({ closedAt: null }) },
  { model: "WorkItem", field: "assigneeId", kind: "OWNER", label: "Tarefas e assistências por fechar", subject: "Tarefas e assistências", titleField: "title", open: () => ({ status: { in: ["PENDING", "IN_PROGRESS"] } }) },
  { model: "SalesOrder", field: "assigneeId", kind: "OWNER", label: "Encomendas por entregar", subject: "Encomendas", titleField: "number", open: () => ({ status: { in: ["DRAFT", "CONFIRMED", "SHIPPED"] } }) },
  { model: "Proposal", field: "assigneeId", kind: "OWNER", label: "Propostas por decidir", subject: "Propostas", titleField: "title", open: () => ({ status: { in: ["DRAFT", "READY", "SENT"] } }) },
  { model: "Contract", field: "assigneeId", kind: "OWNER", label: "Contratos em vigor", subject: "Contratos", titleField: "title", open: () => ({ OR: [{ endDate: null }, { endDate: { gte: today() } }] }) },
  { model: "Receivable", field: "assigneeId", kind: "OWNER", label: "Cobranças em aberto", subject: "Cobranças", titleField: "documentNumber", open: () => ({ status: "OPEN" }) },
  { model: "EmailIntakeRule", field: "assigneeId", kind: "OWNER", label: "Regras da entrada por email", subject: "Regras da entrada por email", titleField: "name" },
  // As tarefas criadas por uma chave vão para quem a criou: as chaves ativas passam, para as integrações continuarem.
  { model: "ApiKey", field: "createdById", kind: "OWNER", label: "Chaves de API ativas", subject: "Chaves de API", titleField: "name", open: () => ({ revokedAt: null }) },
  { model: "WebhookSubscription", field: "createdById", kind: "OWNER", label: "Webhooks", subject: "Webhooks", titleField: "name" },
  // Quem estava abaixo passa para o responsável direto de quem sai (tratado à parte na saída).
  { model: "User", field: "managerId", kind: "OWNER", label: "Pessoas abaixo (responsável direto)", subject: "Pessoas abaixo", titleField: "name" },

  // Quem fez: fica, como rasto.
  { model: "TimelineEvent", field: "userId", kind: "AUTHOR" },
  { model: "EmailIntake", field: "actorId", kind: "AUTHOR" },
  { model: "ServiceRequestMessage", field: "authorId", kind: "AUTHOR" },
  { model: "FieldSetting", field: "updatedById", kind: "AUTHOR" },
  { model: "FormulaFunction", field: "updatedById", kind: "AUTHOR" },
  { model: "FieldRuleRun", field: "startedById", kind: "AUTHOR" },
  { model: "ServicePart", field: "createdById", kind: "AUTHOR" },
  { model: "TimeEntry", field: "editedById", kind: "AUTHOR" },
  { model: "StockMovement", field: "userId", kind: "AUTHOR" },
  { model: "SalesOrder", field: "createdById", kind: "AUTHOR" },
  { model: "Shipment", field: "createdById", kind: "AUTHOR" },
  { model: "PurchaseOrder", field: "createdById", kind: "AUTHOR" },
  { model: "ScheduledJobRun", field: "triggeredById", kind: "AUTHOR" },
  { model: "InstalledExtension", field: "approvedById", kind: "AUTHOR" },
  { model: "BillingRequest", field: "requestedById", kind: "AUTHOR" },
  { model: "StockReconciliation", field: "requestedById", kind: "AUTHOR" },
  { model: "Proposal", field: "createdById", kind: "AUTHOR" },
  { model: "Equipment", field: "createdById", kind: "AUTHOR" },
  { model: "Contract", field: "createdById", kind: "AUTHOR" },
  { model: "MeterReading", field: "createdById", kind: "AUTHOR" },
  { model: "ContractPeriod", field: "closedById", kind: "AUTHOR" },
  { model: "ContractPeriod", field: "invoicedById", kind: "AUTHOR" },
  { model: "TaskRecurrence", field: "createdById", kind: "AUTHOR" },
  { model: "TaskChecklistItem", field: "checkedById", kind: "AUTHOR" },
  { model: "CollectionEntry", field: "userId", kind: "AUTHOR" },
  { model: "ReceivableSync", field: "requestedById", kind: "AUTHOR" },
  { model: "ApprovalRequest", field: "requestedById", kind: "AUTHOR" },
  { model: "ApprovalRequest", field: "decidedById", kind: "AUTHOR" },
  { model: "CustomerReturn", field: "createdById", kind: "AUTHOR" },
  { model: "SupplierReturn", field: "createdById", kind: "AUTHOR" },
  { model: "DuplicateDismissal", field: "byId", kind: "AUTHOR" },
  // Férias (Fase 10d1): quem registou, decidiu, cancelou ou lançou um movimento.
  { model: "LeaveRequest", field: "createdById", kind: "AUTHOR" },
  { model: "LeaveRequest", field: "decidedById", kind: "AUTHOR" },
  { model: "LeaveRequest", field: "cancelledById", kind: "AUTHOR" },
  { model: "LeaveLedgerEntry", field: "createdById", kind: "AUTHOR" },
  // Ponto (Fase 10e1): quem registou (a própria pessoa, ou ao aprovar uma correção), pediu e decidiu.
  { model: "TimeClockEntry", field: "createdById", kind: "AUTHOR" },
  { model: "TimeClockCorrection", field: "requestedById", kind: "AUTHOR" },
  { model: "TimeClockCorrection", field: "decidedById", kind: "AUTHOR" },
  // Horários do ponto (Fase 10e2): quem atribuiu.
  { model: "TimeClockScheduleAssignment", field: "createdById", kind: "AUTHOR" },
  // Quiosque do ponto (Fase 10e3): quem o criou.
  { model: "TimeClockKiosk", field: "createdById", kind: "AUTHOR" },
  // Chat (Fase 10f1): as mensagens ficam (são parte da conversa dos outros), com o nome anónimo.
  { model: "ChatChannel", field: "createdById", kind: "AUTHOR" },
  { model: "ChatMessage", field: "authorId", kind: "AUTHOR" },
  { model: "ChatMessage", field: "deletedById", kind: "AUTHOR" },
  // Fase 10f2: os anexos ficam, como as mensagens.
  { model: "ChatAttachment", field: "uploaderId", kind: "AUTHOR" },
  // Mapas (Fase 10g1): quem pôs a posição de uma empresa à mão.
  { model: "MapLocation", field: "setById", kind: "AUTHOR" },

  // Da própria pessoa.
  { model: "TimeEntry", field: "userId", kind: "SELF" },
  { model: "Notification", field: "userId", kind: "SELF" },
  { model: "NotificationSetting", field: "userId", kind: "SELF" },
  { model: "AuditEvent", field: "actorId", kind: "SELF" },
  // Férias (Fase 10d1): registos laborais com prazo legal próprio. Entram na exportação; na anonimização ficam (com o
  // nome anónimo).
  { model: "LeaveRequest", field: "userId", kind: "SELF" },
  { model: "LeaveLedgerEntry", field: "userId", kind: "SELF" },
  // Ponto (Fase 10e1): registos laborais com prazo legal próprio, como as férias.
  { model: "TimeClockEntry", field: "userId", kind: "SELF" },
  { model: "TimeClockCorrection", field: "userId", kind: "SELF" },
  // Horários do ponto (Fase 10e2): ficam com os registos (o saldo conta-se com eles).
  { model: "TimeClockScheduleAssignment", field: "userId", kind: "SELF" },
  // Quiosque do ponto (Fase 10e3): o PIN e as pessoas de cada quiosque apagam-se na anonimização.
  { model: "TimeClockPin", field: "userId", kind: "SELF" },
  { model: "TimeClockKioskMember", field: "userId", kind: "SELF" },
  // Chat (Fase 10f1): na anonimização a pessoa sai das conversas (a gestão de um canal passa a quem lá está há mais tempo).
  { model: "ChatMember", field: "userId", kind: "SELF" },
  // Fase 10f2: as menções da pessoa apagam-se na anonimização (o `@Nome` no texto dos outros fica).
  { model: "ChatMention", field: "userId", kind: "SELF" },
  // Atendimento (Fase 10h3): na anonimização a pessoa sai da equipa.
  { model: "ServiceAgent", field: "userId", kind: "SELF" },
];

/** O nome do delegate do Prisma de um modelo (`SalesOrder` → `salesOrder`). */
export const delegateOf = (model: string) => model.charAt(0).toLowerCase() + model.slice(1);

/** O filtro dos registos em nome de `userId` numa referência (com `open`, só os em curso). */
export function referenceWhere(ref: UserReference, userId: string, onlyOpen: boolean): Record<string, unknown> {
  return { [ref.field]: userId, ...(onlyOpen && ref.open ? ref.open() : {}) };
}

/** Chave estável de uma referência (`Deal.ownerId`), usada nas contagens e na auditoria. */
export const refKey = (ref: UserReference) => `${ref.model}.${ref.field}`;
