import type { Page, RecurrenceFrequency, RecurrenceMode, RecurrenceStatus, TaskRecurrence, TaskRecurrenceInput, TaskRecurrenceRow } from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/** Tarefas recorrentes (Fase 9d, módulo recorrentes). Configurar e parar: quem escreve tarefas. */

export async function setRecurrence(taskId: string, input: TaskRecurrenceInput) {
  const { data } = await api.put<TaskRecurrence>(`/tasks/${taskId}/recurrence`, input);
  return data;
}

export async function stopRecurrence(taskId: string) {
  const { data } = await api.delete<TaskRecurrence>(`/tasks/${taskId}/recurrence`);
  return data;
}

export async function listRecurrences(params: { search?: string; status?: RecurrenceStatus } & PageParams) {
  const { data } = await api.get<Page<TaskRecurrenceRow>>("/task-recurrences", { params });
  return data;
}

/** Os mesmos limites do servidor. */
export const MAX_INTERVAL = 99;
export const MAX_LEAD_DAYS = 365;
export const MAX_OCCURRENCES = 999;

export const FREQUENCY_LABELS: Record<RecurrenceFrequency, string> = { DAILY: "Diária", WEEKLY: "Semanal", MONTHLY: "Mensal", YEARLY: "Anual" };
/** Unidade de «a cada N»: singular e plural. */
export const FREQUENCY_UNITS: Record<RecurrenceFrequency, [string, string]> = { DAILY: ["dia", "dias"], WEEKLY: ["semana", "semanas"], MONTHLY: ["mês", "meses"], YEARLY: ["ano", "anos"] };
const EVERY: Record<RecurrenceFrequency, string> = { DAILY: "todos os dias", WEEKLY: "todas as semanas", MONTHLY: "todos os meses", YEARLY: "todos os anos" };

export const MODE_LABELS: Record<RecurrenceMode, string> = {
  AFTER_CLOSE: "Quando a anterior fecha",
  ON_SCHEDULE: "No calendário",
};
export const MODE_HELP: Record<RecurrenceMode, string> = {
  AFTER_CLOSE: "A seguinte nasce ao concluir (ou cancelar) esta, com o prazo contado do dia do fecho.",
  ON_SCHEDULE: "Cada uma nasce na data certa (ou uns dias antes), mesmo que a anterior ainda esteja em aberto.",
};

export const RECURRENCE_STATUS_LABELS: Record<RecurrenceStatus, string> = { ACTIVE: "Ativa", STOPPED: "Parada", FINISHED: "Terminada" };
export const RECURRENCE_STATUS_CLASSES: Record<RecurrenceStatus, string> = {
  ACTIVE: "border-green-200 bg-green-100 text-green-800",
  STOPPED: "",
  FINISHED: "border-sky-200 bg-sky-50 text-sky-800",
};

const dayText = (day: string) => {
  const [y, m, d] = day.slice(0, 10).split("-");
  return `${Number(d)}/${Number(m)}/${y}`;
};

/** O mesmo texto do servidor: «Repete-se a cada 2 semanas, no calendário (7 dias antes), até 31/12/2027». */
export function recurrenceSummary(r: { frequency: RecurrenceFrequency; interval: number; mode: RecurrenceMode; leadDays: number; endDate: string | null; maxOccurrences: number | null }) {
  const every = r.interval === 1 ? EVERY[r.frequency] : `a cada ${r.interval} ${FREQUENCY_UNITS[r.frequency][1]}`;
  const when =
    r.mode === "AFTER_CLOSE" ? "quando a anterior fecha" : r.leadDays === 0 ? "no calendário" : `no calendário (${r.leadDays} ${r.leadDays === 1 ? "dia" : "dias"} antes)`;
  const end = r.endDate ? `, até ${dayText(r.endDate)}` : r.maxOccurrences ? `, ${r.maxOccurrences} ${r.maxOccurrences === 1 ? "vez" : "vezes"}` : "";
  return `Repete-se ${every}, ${when}${end}`;
}
