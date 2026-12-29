import type { ClockCorrection, ClockCorrectionStatus, ClockDays, ClockKind, ClockPerson, ClockPolicy, ClockPunchKind, ClockScope, ClockState, ClockStatus, Page } from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/**
 * O ponto (módulo ponto, Fase 10e1). Cada pessoa regista o seu (a hora é a do servidor) e pede correções; decide quem
 * está acima na hierarquia ou tem a área restrita «Ponto: gestão» (o Administrador não a tem por omissão).
 */

export const CLOCK_KIND_LABEL: Record<ClockKind, string> = {
  IN: "Entrada",
  BREAK_START: "Pausa",
  BREAK_END: "Regresso da pausa",
  OUT: "Saída",
  MISSING_OUT: "Saída por registar",
};

/** O que diz o botão de cada registo. */
export const CLOCK_PUNCH_LABEL: Record<ClockPunchKind, string> = {
  IN: "Entrar",
  BREAK_START: "Pausa",
  BREAK_END: "Voltar da pausa",
  OUT: "Sair",
};

export const CLOCK_STATE_LABEL: Record<ClockState, string> = {
  OFF: "Fora",
  WORKING: "A trabalhar",
  BREAK: "Em pausa",
};

export const CLOCK_CORRECTION_STATUS_LABEL: Record<ClockCorrectionStatus, string> = {
  PENDING: "Pendente",
  APPROVED: "Aprovada",
  REJECTED: "Recusada",
  CANCELLED: "Cancelada",
};

export const CLOCK_FORM_LABEL: Record<ClockCorrection["form"], string> = {
  ADD: "Acrescentar",
  CHANGE: "Mudar",
  REMOVE: "Tirar",
};

const LISBON_TIME = new Intl.DateTimeFormat("pt-PT", { timeZone: "Europe/Lisbon", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const LISBON_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit" });

/** A hora em Lisboa: «08:58». */
export const clockTime = (iso: string) => LISBON_TIME.format(new Date(iso));
/** O dia em Lisboa: «2027-03-05». */
export const clockDayOf = (iso: string | Date) => LISBON_DAY.format(typeof iso === "string" ? new Date(iso) : iso);
/** Hoje, em Lisboa. */
export const clockToday = () => clockDayOf(new Date());

/** «8 h 05» / «45 min». */
export function formatMinutes(total: number) {
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} min`;
  return `${h} h ${String(m).padStart(2, "0")}`;
}

/** «2027-03-05» → «sex, 05/03». */
export function formatClockDay(day: string) {
  const d = new Date(`${day}T12:00:00Z`);
  const weekday = new Intl.DateTimeFormat("pt-PT", { weekday: "short", timeZone: "UTC" }).format(d).replace(".", "");
  return `${weekday}, ${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

/** O primeiro e o último dia de um mês («2027-03»). */
export function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

/** «2027-03» → «março de 2027». */
export function formatMonth(month: string) {
  const [y, m] = month.split("-").map(Number);
  const text = new Intl.DateTimeFormat("pt-PT", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 15)));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** O mês anterior ou seguinte. */
export function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

/** O que a correção faz, numa linha: «Saída 18:02 de 05/03 (era 17:30)». */
export function describeCorrection(c: Pick<ClockCorrection, "form" | "newKind" | "newAt" | "replacesEntry">) {
  const short = (iso: string) => `${clockTime(iso)} de ${clockDayOf(iso).slice(8, 10)}/${clockDayOf(iso).slice(5, 7)}`;
  if (c.newKind && c.newAt) {
    // A saída por registar é só uma marca: a hora dela não é uma hora de saída, não se mostra.
    const was = !c.replacesEntry ? "" : c.replacesEntry.kind === "MISSING_OUT" ? " (era a saída por registar)" : ` (era ${CLOCK_KIND_LABEL[c.replacesEntry.kind].toLowerCase()} ${short(c.replacesEntry.at)})`;
    return `${CLOCK_KIND_LABEL[c.newKind]} ${short(c.newAt)}${was}`;
  }
  return `Tirar ${CLOCK_KIND_LABEL[c.replacesEntry!.kind].toLowerCase()} ${short(c.replacesEntry!.at)}`;
}

export async function getClockStatus() {
  const { data } = await api.get<ClockStatus>("/timeclock/status");
  return data;
}

export async function punchClock(kind: ClockPunchKind) {
  const { data } = await api.post<ClockStatus>("/timeclock/punch", { kind });
  return data;
}

export async function getClockDays(params: { userId?: string; from: string; to: string }) {
  const { data } = await api.get<ClockDays>("/timeclock/days", { params });
  return data;
}

export async function listClockPeople() {
  const { data } = await api.get<ClockPerson[]>("/timeclock/people");
  return data;
}

export interface ClockCorrectionFilters {
  scope: ClockScope;
  status?: ClockCorrectionStatus;
  userId?: string;
}

export async function listClockCorrections(filters: ClockCorrectionFilters & PageParams) {
  const { data } = await api.get<Page<ClockCorrection>>("/timeclock/corrections", { params: filters });
  return data;
}

export async function listClockToDecide() {
  const { data } = await api.get<ClockCorrection[]>("/timeclock/corrections/to-decide");
  return data;
}

export async function getClockCorrection(id: string) {
  const { data } = await api.get<ClockCorrection>(`/timeclock/corrections/${id}`);
  return data;
}

export interface ClockCorrectionInput {
  userId?: string;
  replacesEntryId?: string;
  kind?: ClockPunchKind;
  day?: string;
  time?: string;
  reason: string;
}

export async function createClockCorrection(input: ClockCorrectionInput) {
  const { data } = await api.post<ClockCorrection>("/timeclock/corrections", input);
  return data;
}

export async function decideClockCorrection(id: string, action: "approve" | "reject" | "cancel", note?: string) {
  const { data } = await api.post<ClockCorrection>(`/timeclock/corrections/${id}/${action}`, note?.trim() ? { note: note.trim() } : {});
  return data;
}

export async function getClockPolicy() {
  const { data } = await api.get<ClockPolicy>("/timeclock/policy");
  return data;
}

export async function updateClockPolicy(policy: ClockPolicy) {
  const { data } = await api.put<ClockPolicy>("/timeclock/policy", policy);
  return data;
}
