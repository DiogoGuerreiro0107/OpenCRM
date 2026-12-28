/**
 * Catálogo dos tipos de notificação (Fase 10a, docs/plano-fase-10-modulos-adicionais.md). Cada pessoa escolhe, por tipo,
 * se a recebe na aplicação e por email; sem escolha vale a omissão daqui.
 */
export interface NotificationTypeDef {
  label: string;
  description: string;
  inApp: boolean;
  email: boolean;
}

export const NOTIFICATION_TYPES = {
  TASK_ASSIGNED: {
    label: "Tarefas atribuídas a mim",
    description: "Uma tarefa ou assistência nova, ou passada para mim, por outra pessoa, pela entrada por email ou por uma automação.",
    inApp: true,
    email: false,
  },
  TASK_REMINDER: {
    label: "Lembretes das minhas tarefas",
    description: "À hora de cada lembrete, se a tarefa ainda estiver aberta.",
    inApp: true,
    email: false,
  },
  APPROVAL_REQUESTED: {
    label: "Aprovações pedidas",
    description: "Uma proposta ou encomenda precisa de aprovação (só para quem pode aprovar).",
    inApp: true,
    email: false,
  },
  APPROVAL_DECIDED: {
    label: "As minhas aprovações decididas",
    description: "Um pedido de aprovação meu foi aprovado, recusado ou cancelado por outra pessoa.",
    inApp: true,
    email: false,
  },
  AUTOMATION: {
    label: "Avisos das automações",
    description: "Regras de automação com a ação «Notificar».",
    inApp: true,
    email: false,
  },
} as const satisfies Record<string, NotificationTypeDef>;

export type NotificationType = keyof typeof NOTIFICATION_TYPES;

export const NOTIFICATION_TYPE_IDS = Object.keys(NOTIFICATION_TYPES) as NotificationType[];

export const isNotificationType = (value: unknown): value is NotificationType =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(NOTIFICATION_TYPES, value);

/** Ligações na aplicação para um registo (as fichas que existem; negócios e leads só têm a lista). */
export function entityLink(entityType: string, id: string, opts: { serviceCase?: boolean } = {}): string {
  switch (entityType) {
    case "WORK_ITEM":
      return opts.serviceCase ? `/assistencias/${id}` : `/tarefas?abrir=${id}`;
    case "PROPOSAL":
      return `/propostas/${id}`;
    case "CONTRACT":
      return `/contratos/${id}`;
    case "RECEIVABLE":
      return `/cobrancas/${id}`;
    case "ORDER":
    case "SALES_ORDER":
      return `/encomendas/${id}`;
    case "DEAL":
      return "/funis";
    case "LEAD":
      return "/leads";
    default:
      return "/notificacoes";
  }
}
