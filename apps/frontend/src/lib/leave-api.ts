import type { AbsencePeriod, Holiday, LeaveBalances, LeaveCalendar, LeaveLedgerEntry, LeaveOverlaps, LeavePolicy, LeavePreview, LeaveRequest, LeaveScope, LeaveStatus, LeaveType, LeaveUnit, LeaveYearClosePreview, LeaveYearCloseResult, Page } from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/**
 * Férias e ausências (módulo ferias, Fase 10d1). Pedir é de todos (para si); decide quem está acima na hierarquia ou o
 * Administrador; a gestão (área «Férias: gestão») vê todos, regista por outros, atribui os dias e configura.
 */

export const LEAVE_STATUS_LABEL: Record<LeaveStatus, string> = {
  PENDING: "Pendente",
  APPROVED: "Aprovado",
  REJECTED: "Recusado",
  CANCELLED: "Cancelado",
};

export const LEAVE_UNIT_LABEL: Record<LeaveUnit, string> = {
  WORKING_DAYS: "Dias úteis",
  CALENDAR_DAYS: "Dias seguidos",
};

export const LEAVE_KIND_LABEL: Record<LeaveLedgerEntry["kind"], string> = {
  GRANT: "Direito do ano",
  ADJUST: "Acerto",
  USE: "Gozo",
  RETURN: "Devolução",
  CARRY_OUT: "Transporte para o ano seguinte",
  CARRY_IN: "Transporte do ano anterior",
  EXPIRE: "Caducidade",
};

/** 4,5 dias / 1 dia. */
export function formatLeaveDays(n: number) {
  const text = n.toLocaleString("pt-PT", { maximumFractionDigits: 1 });
  return `${text} ${Math.abs(n) === 1 ? "dia" : "dias"}`;
}

/** AAAA-MM-DD → DD/MM/AAAA. */
export function formatDay(day: string) {
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y}`;
}

/** O período, com os meios-dias: «03/03/2031 (tarde) a 07/03/2031». */
export function formatLeavePeriod(r: Pick<LeaveRequest, "startDate" | "endDate" | "startHalf" | "endHalf">) {
  const start = `${formatDay(r.startDate)}${r.startHalf ? " (tarde)" : ""}`;
  if (r.startDate === r.endDate) return r.startHalf ? start : `${formatDay(r.endDate)}${r.endHalf ? " (manhã)" : ""}`;
  return `${start} a ${formatDay(r.endDate)}${r.endHalf ? " (manhã)" : ""}`;
}

export interface LeaveRequestFilters {
  scope: LeaveScope;
  status?: LeaveStatus;
  userId?: string;
  year?: number;
}

export interface LeavePeriodInput {
  userId?: string;
  typeId: string;
  startDate: string;
  endDate: string;
  startHalf?: boolean;
  endHalf?: boolean;
}

export async function listLeaveRequests(filters: LeaveRequestFilters & PageParams) {
  const { data } = await api.get<Page<LeaveRequest>>("/leave/requests", { params: filters });
  return data;
}

/** Calendário da equipa (Fase 10d2): no máximo 62 dias. */
export async function getLeaveCalendar(from: string, to: string, scope: LeaveScope) {
  const { data } = await api.get<LeaveCalendar>("/leave/calendar", { params: { from, to, scope } });
  return data;
}

/** Colegas da mesma equipa ausentes no período do pedido. */
export async function getLeaveOverlaps(id: string) {
  const { data } = await api.get<LeaveOverlaps>(`/leave/requests/${id}/overlaps`);
  return data;
}

/** Os períodos aprovados de ausência de uma pessoa (sem o tipo): o aviso ao marcar trabalho. */
export async function getAbsences(userId: string, from: string, to: string) {
  const { data } = await api.get<AbsencePeriod[]>("/leave/absent", { params: { userId, from, to } });
  return data;
}

/** Descarrega o mapa anual (CSV) do âmbito. */
export async function downloadLeaveMap(year: number, scope: LeaveScope) {
  const { data } = await api.get<Blob>("/leave/map", { params: { year, scope }, responseType: "blob" });
  const url = URL.createObjectURL(data);
  const link = document.createElement("a");
  link.href = url;
  link.download = `mapa-ausencias-${year}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export async function listLeaveToDecide() {
  const { data } = await api.get<LeaveRequest[]>("/leave/requests/to-decide");
  return data;
}

export async function getLeaveRequest(id: string) {
  const { data } = await api.get<LeaveRequest>(`/leave/requests/${id}`);
  return data;
}

export async function previewLeave(input: LeavePeriodInput) {
  const { data } = await api.get<LeavePreview>("/leave/preview", { params: input });
  return data;
}

export async function createLeaveRequest(input: LeavePeriodInput & { note?: string | null }) {
  const { data } = await api.post<LeaveRequest>("/leave/requests", input);
  return data;
}

export async function decideLeaveRequest(id: string, action: "approve" | "reject" | "cancel", note?: string) {
  const { data } = await api.post<LeaveRequest>(`/leave/requests/${id}/${action}`, note?.trim() ? { note: note.trim() } : {});
  return data;
}

export async function getLeaveBalances(year: number, scope: LeaveScope) {
  const { data } = await api.get<LeaveBalances>("/leave/balances", { params: { year, scope } });
  return data;
}

export async function getLeaveLedger(userId: string, year: number) {
  const { data } = await api.get<LeaveLedgerEntry[]>("/leave/ledger", { params: { userId, year } });
  return data;
}

export async function grantLeave(year: number, entries: Array<{ userId: string; days: number; hiredOn?: string | null }>) {
  const { data } = await api.post<{ granted: number; skipped: Array<{ id: string; name: string }> }>("/leave/balances/grant", { year, entries });
  return data;
}

/** Fecho do ano (Fase 10d3). */
export async function getYearClose(year: number) {
  const { data } = await api.get<LeaveYearClosePreview>("/leave/year-close", { params: { year } });
  return data;
}

export async function closeYear(year: number) {
  const { data } = await api.post<LeaveYearCloseResult>("/leave/year-close", { year });
  return data;
}

export async function adjustLeave(input: { userId: string; year: number; days: number; note: string }) {
  const { data } = await api.post<{ balance: number; pending: number; available: number }>("/leave/balances/adjust", input);
  return data;
}

export async function listLeaveTypes() {
  const { data } = await api.get<LeaveType[]>("/leave/types");
  return data;
}

export type LeaveTypeInput = Pick<LeaveType, "name" | "color" | "unit" | "requiresApproval" | "deductsBalance" | "sensitive"> & { sortOrder?: number };

export async function createLeaveType(input: LeaveTypeInput) {
  const { data } = await api.post<LeaveType>("/leave/types", input);
  return data;
}

export async function updateLeaveType(id: string, input: Partial<LeaveTypeInput & { active: boolean }>) {
  const { data } = await api.patch<LeaveType>(`/leave/types/${id}`, input);
  return data;
}

export async function listHolidays(year: number) {
  const { data } = await api.get<Holiday[]>("/leave/holidays", { params: { year } });
  return data;
}

export async function addHoliday(date: string, name: string) {
  const { data } = await api.post<Holiday>("/leave/holidays", { date, name });
  return data;
}

export async function addNationalHolidays(year: number) {
  const { data } = await api.post<{ added: number; skipped: number; holidays: Holiday[] }>("/leave/holidays/national", { year });
  return data;
}

export async function removeHoliday(id: string) {
  await api.delete(`/leave/holidays/${id}`);
}

export async function getLeavePolicy() {
  const { data } = await api.get<LeavePolicy>("/leave/policy");
  return data;
}

export async function updateLeavePolicy(policy: LeavePolicy) {
  const { data } = await api.put<LeavePolicy>("/leave/policy", policy);
  return data;
}
