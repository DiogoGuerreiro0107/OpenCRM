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
  LEAVE_REQUESTED: {
    label: "Ausências da minha equipa",
    description: "Um pedido de férias ou ausência para decidir, uma ausência registada sem precisar de aprovação, ou uma ausência aprovada que foi cancelada (para quem está acima na hierarquia).",
    inApp: true,
    email: false,
  },
  LEAVE_DECIDED: {
    label: "As minhas ausências",
    description: "Um pedido meu de férias ou ausência aprovado, recusado ou cancelado por outra pessoa, ou uma ausência registada em meu nome.",
    inApp: true,
    email: false,
  },
  TIMECLOCK_CORRECTION_REQUESTED: {
    label: "Correções do ponto da minha equipa",
    description: "Uma correção do ponto pedida por alguém da minha equipa (ou, com a área «Ponto: gestão», por quem não tem responsável), para decidir.",
    inApp: true,
    email: false,
  },
  TIMECLOCK_CORRECTION_DECIDED: {
    label: "As minhas correções do ponto",
    description: "Uma correção minha do ponto aprovada ou recusada, ou o meu ponto corrigido por outra pessoa.",
    inApp: true,
    email: false,
  },
  TIMECLOCK_MISSING_OUT: {
    label: "Saídas por registar",
    description: "Um turno meu ficou sem saída (esqueci-me de a registar): pedir a correção com a hora a que saí.",
    inApp: true,
    email: false,
  },
  TIMECLOCK_PIN_LOCKED: {
    label: "PIN do ponto bloqueado",
    description: "O meu PIN do quiosque ficou bloqueado depois de várias tentativas erradas (ou, com a área «Ponto: gestão», o de outra pessoa ficou bloqueado até ser desbloqueado).",
    inApp: true,
    email: false,
  },
  CHAT_MENTION: {
    label: "Menções no chat",
    description: "Alguém me mencionou com @ numa conversa do chat de que sou membro (sem o texto da mensagem).",
    inApp: true,
    email: false,
  },
  CHAT_DIRECT: {
    label: "Mensagens diretas",
    description: "Uma mensagem direta nova no chat: só a primeira por ler de cada conversa (sem o texto da mensagem).",
    inApp: true,
    email: false,
  },
  SERVICE_REQUEST_REPLY: {
    label: "Respostas nos meus pedidos de atendimento",
    description: "O cliente respondeu num pedido de atendimento de que sou responsável (também quando reabre um pedido resolvido).",
    inApp: true,
    email: false,
  },
  SERVICE_REQUEST_QUEUED: {
    label: "Pedidos de atendimento por atribuir",
    description: "Entrou um pedido de atendimento que fica por atribuir, e estou na equipa do atendimento (Fase 10h3).",
    inApp: true,
    email: false,
  },
} as const satisfies Record<string, NotificationTypeDef>;

export type NotificationType = keyof typeof NOTIFICATION_TYPES;

export const NOTIFICATION_TYPE_IDS = Object.keys(NOTIFICATION_TYPES) as NotificationType[];

export const isNotificationType = (value: unknown): value is NotificationType =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(NOTIFICATION_TYPES, value);

/** Ligações na aplicação para um registo (as fichas que existem; negócios e leads só têm a lista). */
export function entityLink(entityType: string, id: string, opts: { serviceCase?: boolean; serviceRequest?: boolean } = {}): string {
  switch (entityType) {
    case "WORK_ITEM":
      if (opts.serviceRequest) return `/atendimento/${id}`;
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
    case "LEAVE_REQUEST":
      return `/ferias?abrir=${id}`;
    case "TIMECLOCK_CORRECTION":
      return `/ponto?correcao=${id}`;
    case "CHAT_CHANNEL":
      return `/chat/${id}`;
    default:
      return "/notificacoes";
  }
}
