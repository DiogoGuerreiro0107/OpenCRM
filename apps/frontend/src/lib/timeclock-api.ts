import type {
  ClockCorrection,
  ClockCorrectionStatus,
  ClockDays,
  ClockKind,
  ClockKiosk,
  ClockKioskWithToken,
  ClockOccurrence,
  ClockPinRow,
  ClockPinState,
  ClockPerson,
  ClockPolicy,
  ClockPunchKind,
  ClockSchedule,
  ClockScheduleAssignment,
  ClockScheduleKind,
  ClockSchedulePerson,
  ClockScope,
  ClockState,
  ClockStatus,
  ClockSummaryRow,
  MyClockPin,
  Page,
} from "@opencrm/shared-types";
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

/** Um saldo com sinal: «+1 h 05», «−20 min», «0». */
export function formatBalance(total: number) {
  if (total === 0) return "0";
  return `${total > 0 ? "+" : "−"}${formatMinutes(Math.abs(total))}`;
}

// ------------------------------------------------------------------------------------------------- horários (10e2)

export const SCHEDULE_KIND_LABEL: Record<ClockScheduleKind, string> = {
  FIXED: "Fixo",
  FLEXIBLE: "Flexível",
  EXEMPT: "Isenção de horário",
};

/** 1 = segunda … 7 = domingo. */
export const WEEKDAY_LABEL = ["", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];

/** Uma ocorrência do dia em texto curto. */
export function occurrenceLabel(o: ClockOccurrence) {
  switch (o.kind) {
    case "HOLIDAY":
      return `Feriado: ${o.label}`;
    case "LEAVE":
      return o.half ? `${o.label} (meio dia)` : o.label;
    case "NO_RECORD":
      return "Sem registo";
    case "MISSING_OUT":
      return "Saída por registar";
    case "LATE":
      return `Atraso de ${o.minutes} min`;
    case "EARLY_LEAVE":
      return `Saída antecipada de ${o.minutes} min`;
  }
}

/** As ocorrências que pedem atenção (as outras são informação). */
export const occurrenceWarns = (o: ClockOccurrence) => o.kind === "NO_RECORD" || o.kind === "MISSING_OUT" || o.kind === "LATE" || o.kind === "EARLY_LEAVE";

/** A segunda-feira da semana de um dia AAAA-MM-DD. */
export function weekStartOf(day: string) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Um nome para o ficheiro: sem acentos nem espaços. */
const slug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

function saveCsv(data: Blob, filename: string) {
  const url = URL.createObjectURL(data);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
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

// ------------------------------------------------------------------------------------------------- mapa (10e2)

export async function getClockSummary(params: { month: string; search?: string } & PageParams) {
  const { data } = await api.get<Page<ClockSummaryRow> & { month: string }>("/timeclock/summary", { params });
  return data;
}

/** Descarrega o mapa de uma pessoa num mês (CSV). */
export async function downloadClockMap(month: string, user: { id: string; name: string }) {
  const { data } = await api.get<Blob>("/timeclock/map.csv", { params: { month, userId: user.id }, responseType: "blob" });
  saveCsv(data, `ponto-${month}-${slug(user.name)}.csv`);
}

/** Descarrega o resumo do mês de todas as pessoas visíveis (CSV). */
export async function downloadClockSummary(month: string) {
  const { data } = await api.get<Blob>("/timeclock/summary.csv", { params: { month }, responseType: "blob" });
  saveCsv(data, `ponto-resumo-${month}.csv`);
}

// ------------------------------------------------------------------------------------------------- horários (10e2)

export interface ClockScheduleInput {
  name: string;
  kind: ClockScheduleKind;
  toleranceMinutes: number;
  active?: boolean;
  days: Array<{ weekday: number; start?: string; end?: string; breakMinutes?: number; expectedMinutes?: number }>;
}

export async function listClockSchedules() {
  const { data } = await api.get<ClockSchedule[]>("/timeclock/schedules");
  return data;
}

export async function saveClockSchedule(id: string | null, input: ClockScheduleInput) {
  const { data } = id ? await api.put<ClockSchedule>(`/timeclock/schedules/${id}`, input) : await api.post<ClockSchedule>("/timeclock/schedules", input);
  return data;
}

export async function listSchedulePeople(params: { search?: string } & PageParams) {
  const { data } = await api.get<Page<ClockSchedulePerson>>("/timeclock/schedule-people", { params });
  return data;
}

export async function getScheduleHistory(userId: string) {
  const { data } = await api.get<{ user: { id: string; name: string }; items: ClockScheduleAssignment[] }>("/timeclock/schedule-assignments", { params: { userId } });
  return data;
}

export async function assignClockSchedule(input: { userId: string; scheduleId: string; startsOn: string }) {
  const { data } = await api.post("/timeclock/schedule-assignments", input);
  return data;
}

export async function unassignClockSchedule(id: string) {
  await api.delete(`/timeclock/schedule-assignments/${id}`);
}

// ------------------------------------------------------------------------------------------------- quiosque e PIN (10e3)

export const PIN_STATE_LABEL: Record<ClockPinState, string> = {
  OK: "Ativo",
  LOCKED: "Bloqueado por uns minutos",
  BLOCKED: "Bloqueado até desbloquear",
};

/** A ligação que ativa um dispositivo como quiosque (o código vai no fragmento: não chega ao servidor). */
export const kioskLink = (token: string) => `${window.location.origin}/quiosque#codigo=${token}`;

export async function getMyClockPin() {
  const { data } = await api.get<MyClockPin>("/timeclock/pin");
  return data;
}

export async function setMyClockPin(input: { password: string; pin: string }) {
  const { data } = await api.put<MyClockPin>("/timeclock/pin", input);
  return data;
}

export async function removeMyClockPin() {
  await api.delete("/timeclock/pin");
}

export async function listClockKiosks() {
  const { data } = await api.get<ClockKiosk[]>("/timeclock/kiosks");
  return data;
}

export interface ClockKioskInput {
  name: string;
  memberIds: string[];
  active?: boolean;
}

export async function createClockKiosk(input: ClockKioskInput) {
  const { data } = await api.post<ClockKioskWithToken>("/timeclock/kiosks", input);
  return data;
}

export async function updateClockKiosk(id: string, input: ClockKioskInput) {
  const { data } = await api.put<ClockKiosk>(`/timeclock/kiosks/${id}`, input);
  return data;
}

export async function issueClockKioskToken(id: string) {
  const { data } = await api.post<ClockKioskWithToken>(`/timeclock/kiosks/${id}/token`);
  return data;
}

export async function listClockPins(params: { search?: string } & PageParams) {
  const { data } = await api.get<Page<ClockPinRow>>("/timeclock/pins", { params });
  return data;
}

export async function unlockClockPin(userId: string) {
  await api.post(`/timeclock/pins/${userId}/unlock`);
}

export async function removeClockPin(userId: string) {
  await api.delete(`/timeclock/pins/${userId}`);
}
