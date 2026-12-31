import { CronExpression } from "@nestjs/schedule";
import { ModuleId } from "../modules/module-manifest";

/**
 * Catálogo das tarefas agendadas (Fase E1.2, docs/plano-fase-e1-extensoes.md). O agendador é do núcleo: cada `@Cron`
 * só chama `JobsService.trigger(id)`, e o trabalho é registado pelo serviço dono (`JobsService.handle`). Um teste
 * estrutural garante as duas coisas.
 */

export interface JobDefinition {
  id: string;
  label: string;
  description: string;
  /** Extensão dona (com ela desligada a tarefa não corre); null = núcleo. */
  extension: ModuleId | null;
  /** Expressão do `@Cron` (o decorador usa esta mesma constante). */
  cron: string;
  /** O horário em português, para a página. */
  scheduleText: string;
  /** Passado isto a passagem conta como falha (o trabalho não se interrompe). */
  timeoutMs: number;
  /** Ao fim de tantas falhas seguidas a tarefa fica em pausa (disjuntor). */
  pauseAfterFailures: number;
  /** As passagens sem trabalho ficam no registo? (Não, nas tarefas muito frequentes.) */
  recordIdleRuns: boolean;
}

/** O que o trabalho de uma tarefa devolve: um resumo e se não havia nada para fazer. */
export interface JobOutcome {
  summary?: string;
  idle?: boolean;
}

const MIN = 60_000;

export const JOBS = {
  "webhooks.deliver": {
    id: "webhooks.deliver",
    label: "Entrega de webhooks",
    description: "Envia os eventos pendentes para os webhooks subscritos e repete os que falharam.",
    extension: null,
    cron: "*/30 * * * * *",
    scheduleText: "De 30 em 30 segundos",
    timeoutMs: 2 * MIN,
    pauseAfterFailures: 20,
    recordIdleRuns: false,
  },
  "zadarma.sync": {
    id: "zadarma.sync",
    label: "Sincronização das chamadas da Zadarma",
    description: "Vai buscar à Zadarma as chamadas novas e liga-as aos contactos e empresas pelo número.",
    extension: "zadarma",
    cron: CronExpression.EVERY_10_MINUTES,
    scheduleText: "De 10 em 10 minutos",
    timeoutMs: 2 * MIN,
    pauseAfterFailures: 6,
    recordIdleRuns: true,
  },
  "automations.scheduled": {
    id: "automations.scheduled",
    label: "Automações por tempo",
    description: "Corre as regras de automação com gatilhos de tempo (ex.: parado há X dias no passo).",
    extension: "automations",
    cron: CronExpression.EVERY_HOUR,
    scheduleText: "De hora a hora",
    timeoutMs: 10 * MIN,
    pauseAfterFailures: 3,
    recordIdleRuns: true,
  },
  "automations.sla": {
    id: "automations.sla",
    label: "Automações do SLA",
    description: "Corre as regras de automação com os gatilhos do SLA das assistências («SLA em risco», «SLA falhado»): os prazos são de horas e não podem esperar pela passagem de hora a hora.",
    extension: "sla",
    cron: CronExpression.EVERY_5_MINUTES,
    scheduleText: "De 5 em 5 minutos",
    timeoutMs: 4 * MIN,
    pauseAfterFailures: 6,
    recordIdleRuns: false,
  },
  "automations.purge-runs": {
    id: "automations.purge-runs",
    label: "Limpeza do histórico das automações",
    description: "Apaga o histórico de execuções das automações mais antigo do que o prazo de retenção.",
    extension: "automations",
    cron: CronExpression.EVERY_DAY_AT_3AM,
    scheduleText: "Todos os dias às 3:00",
    timeoutMs: 5 * MIN,
    pauseAfterFailures: 3,
    recordIdleRuns: true,
  },
  "api.idempotency-purge": {
    id: "api.idempotency-purge",
    label: "Limpeza da idempotência da API",
    description: "Apaga os registos de Idempotency-Key da API pública com mais de 24 horas.",
    extension: null,
    cron: CronExpression.EVERY_DAY_AT_3AM,
    scheduleText: "Todos os dias às 3:00",
    timeoutMs: 5 * MIN,
    pauseAfterFailures: 3,
    recordIdleRuns: true,
  },
  "billing.deliver": {
    id: "billing.deliver",
    label: "Envio dos pedidos de fatura",
    description: "Envia ao programa de faturação os pedidos de fatura por enviar e confirma os de resultado incerto ou à espera do número.",
    extension: "faturacao",
    cron: CronExpression.EVERY_MINUTE,
    scheduleText: "De minuto a minuto",
    timeoutMs: 5 * MIN,
    pauseAfterFailures: 10,
    recordIdleRuns: false,
  },
  "billing.stock-compare": {
    id: "billing.stock-compare",
    label: "Comparação do stock com a faturação",
    description: "Lê o stock do programa de faturação, compara-o com o do CRM e guarda o relatório das diferenças (nunca corrige).",
    extension: "faturacao",
    cron: "0 0 6 * * *",
    scheduleText: "Todos os dias às 6:00",
    timeoutMs: 10 * MIN,
    pauseAfterFailures: 3,
    recordIdleRuns: true,
  },
  "billing.receivables-sync": {
    id: "billing.receivables-sync",
    label: "Atualização das dívidas",
    description: "Lê do programa de faturação os documentos em aberto e atualiza as cobranças: os novos entram, os que deixaram de vir ficam pagos, os que voltam reabrem.",
    extension: "cobrancas",
    cron: "0 30 6 * * *",
    scheduleText: "Todos os dias às 6:30",
    timeoutMs: 10 * MIN,
    pauseAfterFailures: 3,
    recordIdleRuns: true,
  },
  "tasks.recurrence": {
    id: "tasks.recurrence",
    label: "Tarefas recorrentes",
    description: "Cria as tarefas das séries que se repetem no calendário quando entram na antecedência (as datas que já passaram saltam-se).",
    extension: "recorrentes",
    cron: CronExpression.EVERY_HOUR,
    scheduleText: "De hora a hora",
    timeoutMs: 10 * MIN,
    pauseAfterFailures: 3,
    recordIdleRuns: false,
  },
  "jobs.purge-runs": {
    id: "jobs.purge-runs",
    label: "Limpeza do registo das tarefas",
    description: "Apaga as passagens das tarefas agendadas com mais de 30 dias.",
    extension: null,
    cron: "0 30 3 * * *",
    scheduleText: "Todos os dias às 3:30",
    timeoutMs: 5 * MIN,
    pauseAfterFailures: 3,
    recordIdleRuns: true,
  },
  "fields.recompute-today": {
    id: "fields.recompute-today",
    label: "Campos calculados com a data de hoje",
    description: "Recalcula os campos calculados cuja fórmula usa HOJE() ou AGORA() (mudam sem se gravar nada), em todos os registos.",
    extension: null,
    cron: "0 5 0 * * *",
    scheduleText: "Todos os dias às 0:05",
    timeoutMs: 30 * MIN,
    pauseAfterFailures: 3,
    recordIdleRuns: false,
  },
  "notifications.deliver": {
    id: "notifications.deliver",
    label: "Entrega das notificações",
    description: "Entrega os lembretes das tarefas que chegaram à hora e envia os emails das notificações.",
    extension: null,
    cron: CronExpression.EVERY_MINUTE,
    scheduleText: "De minuto a minuto",
    timeoutMs: 5 * MIN,
    pauseAfterFailures: 20,
    recordIdleRuns: false,
  },
  "notifications.purge": {
    id: "notifications.purge",
    label: "Limpeza das notificações",
    description: "Apaga as notificações lidas com mais de 90 dias e todas as que têm mais de um ano.",
    extension: null,
    cron: "0 40 3 * * *",
    scheduleText: "Todos os dias às 3:40",
    timeoutMs: 5 * MIN,
    pauseAfterFailures: 3,
    recordIdleRuns: true,
  },
  "leave.expire": {
    id: "leave.expire",
    label: "Caducidade das férias transportadas",
    description: "Faz caducar os dias de férias transportados do ano anterior que ficaram por gozar até ao prazo da política (Configurações › Férias e ausências).",
    extension: "ferias",
    cron: "0 30 4 * * *",
    scheduleText: "Todos os dias às 4:30",
    timeoutMs: 10 * MIN,
    pauseAfterFailures: 3,
    recordIdleRuns: true,
  },
  "timeclock.close-forgotten": {
    id: "timeclock.close-forgotten",
    label: "Saídas por registar do ponto",
    description: "Marca a saída por registar nos turnos abertos há mais horas do que o máximo da política (Configurações › Ponto), sem inventar a hora da saída, e avisa a pessoa para pedir a correção.",
    extension: "ponto",
    cron: "0 10 * * * *",
    scheduleText: "De hora a hora, aos 10 minutos",
    timeoutMs: 10 * MIN,
    pauseAfterFailures: 3,
    recordIdleRuns: false,
  },
  "chat.attachments-cleanup": {
    id: "chat.attachments-cleanup",
    label: "Limpeza dos anexos do chat",
    description: "Apaga os ficheiros carregados no chat que ficaram por enviar há mais de 24 horas (a mensagem nunca chegou a sair).",
    extension: "chat",
    cron: "0 20 * * * *",
    scheduleText: "De hora a hora, aos 20 minutos",
    timeoutMs: 10 * MIN,
    pauseAfterFailures: 3,
    recordIdleRuns: false,
  },
  "maps.geocode": {
    id: "maps.geocode",
    label: "Localização das moradas",
    description: "Acerta as posições do mapa com as moradas das empresas e localiza as que estão à espera, ao ritmo do fornecedor (o Nominatim público: 4 pedidos por minuto).",
    extension: "mapas",
    cron: CronExpression.EVERY_MINUTE,
    scheduleText: "De minuto a minuto",
    timeoutMs: 5 * MIN,
    pauseAfterFailures: 10,
    recordIdleRuns: false,
  },
  "privacy.retention": {
    id: "privacy.retention",
    label: "Prazos de conservação",
    description: "Aplica os prazos de conservação dos dados (Configurações › Conservação de dados): apaga a auditoria antiga, limpa o conteúdo dos emails, apaga os links das gravações e anonimiza as leads perdidas.",
    extension: null,
    cron: "0 0 4 * * *",
    scheduleText: "Todos os dias às 4:00",
    timeoutMs: 30 * MIN,
    pauseAfterFailures: 3,
    recordIdleRuns: true,
  },
} as const satisfies Record<string, JobDefinition>;

export type JobId = keyof typeof JOBS;

export const JOB_LIST: JobDefinition[] = Object.values(JOBS);

export const isJobId = (value: string): value is JobId => Object.prototype.hasOwnProperty.call(JOBS, value);

/** Passagens guardadas durante tanto tempo. */
export const RUN_RETENTION_DAYS = 30;
