import type { Page, SlaOpenState, SlaPolicy, SlaPolicyDetail, SlaState, SlaTarget, TaskPriority } from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/** Políticas de SLA das assistências (Fase 9c, módulo sla). Ver: todos; criar, alterar e apagar: Administrador. */

export async function listSlaPolicies(params: { search?: string; active?: "true" | "false" } & PageParams) {
  const { data } = await api.get<Page<SlaPolicy>>("/sla/policies", { params });
  return data;
}

export async function getSlaPolicy(id: string) {
  const { data } = await api.get<SlaPolicyDetail>(`/sla/policies/${id}`);
  return data;
}

export interface SlaPolicyInput {
  name?: string;
  businessHours?: boolean;
  isDefault?: boolean;
  /** A política dos pedidos de atendimento (Fase 10h3). */
  forRequests?: boolean;
  active?: boolean;
  targets?: SlaTarget[];
}

export async function createSlaPolicy(input: SlaPolicyInput) {
  const { data } = await api.post<SlaPolicy>("/sla/policies", input);
  return data;
}

export async function updateSlaPolicy(id: string, input: SlaPolicyInput) {
  const { data } = await api.patch<SlaPolicy>(`/sla/policies/${id}`, input);
  return data;
}

export async function deleteSlaPolicy(id: string) {
  await api.delete(`/sla/policies/${id}`);
}

export const PRIORITY_LABELS: Record<TaskPriority, string> = { BAIXA: "Baixa", NORMAL: "Normal", ALTA: "Alta", URGENTE: "Urgente" };

/** 90 → «1 h 30 min»; 1440 → «24 h»; null → «—». */
export function formatSlaMinutes(minutes: number | null) {
  if (!minutes) return "—";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Tempo corrido (relógio, não horário de trabalho): «45 min», «3 h 5 min», «2 d 4 h». */
export function formatSpan(ms: number) {
  const minutes = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  if (d) return h ? `${d} d ${h} h` : `${d} d`;
  if (h) return m ? `${h} h ${m} min` : `${h} h`;
  return `${m} min`;
}

export const SLA_STATE_LABELS: Record<SlaState, string> = {
  NONE: "Sem prazo",
  ON_TRACK: "A cumprir",
  AT_RISK: "Em risco",
  BREACHED: "Falhado",
  MET: "Cumprido",
  MISSED: "Falhado",
};

export const SLA_STATE_CLASSES: Record<SlaState, string> = {
  NONE: "",
  ON_TRACK: "border-sky-200 bg-sky-50 text-sky-800",
  AT_RISK: "border-amber-200 bg-amber-100 text-amber-900",
  BREACHED: "border-red-200 bg-red-100 text-red-800",
  MET: "border-green-200 bg-green-100 text-green-800",
  MISSED: "border-red-200 bg-red-50 text-red-700",
};

/** Filtro da lista das assistências. */
export const SLA_FILTERS: Array<{ value: "" | Exclude<SlaOpenState, "ON_TRACK">; label: string }> = [
  { value: "", label: "Qualquer SLA" },
  { value: "AT_RISK", label: "SLA em risco" },
  { value: "BREACHED", label: "SLA falhado" },
];
