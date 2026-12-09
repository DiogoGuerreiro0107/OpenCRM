import type {
  BillingPeriodItem,
  Contract,
  ContractBillingPeriod,
  ContractDetail,
  ContractPeriod,
  ContractPeriodStatus,
  ContractState,
  MeterReading,
  Page,
} from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/**
 * Contratos de impressão gerida e leituras dos contadores (módulo contratos, Fase 9b). Os períodos calculam-se pelas
 * leituras; um período fechado é uma fotografia que já não muda e marca-se como faturado à mão. Valores sem IVA.
 */

export interface ContractFilters {
  search?: string;
  companyId?: string;
  contactId?: string;
  equipmentId?: string;
  state?: ContractState;
}

export async function listContracts(filters: ContractFilters & PageParams) {
  const { data } = await api.get<Page<Contract>>("/contracts", { params: filters });
  return data;
}

export async function getContract(id: string) {
  const { data } = await api.get<ContractDetail>(`/contracts/${id}`);
  return data;
}

/** Nos campos opcionais, `null` apaga (ao editar). Datas AAAA-MM-DD. */
export interface ContractInput {
  companyId?: string | null;
  contactId?: string | null;
  title?: string;
  assigneeId?: string | null;
  startDate?: string;
  endDate?: string | null;
  billingPeriod?: ContractBillingPeriod;
  fee?: number;
  includedMono?: number;
  includedColor?: number;
  priceMono?: number;
  priceColor?: number;
  notes?: string | null;
  /** Política de SLA das assistências (Fase 9c); vazio = a geral. */
  slaPolicyId?: string | null;
}

export async function createContract(input: ContractInput) {
  const { data } = await api.post<ContractDetail>("/contracts", input);
  return data;
}

export async function updateContract(id: string, input: ContractInput) {
  const { data } = await api.patch<ContractDetail>(`/contracts/${id}`, input);
  return data;
}

export async function deleteContract(id: string) {
  await api.delete(`/contracts/${id}`);
}

export async function addContractEquipment(id: string, equipmentId: string) {
  const { data } = await api.post<ContractDetail>(`/contracts/${id}/equipment`, { equipmentId });
  return data;
}

export async function removeContractEquipment(id: string, equipmentId: string) {
  const { data } = await api.delete<ContractDetail>(`/contracts/${id}/equipment/${equipmentId}`);
  return data;
}

export async function listContractPeriods(id: string, params: PageParams) {
  const { data } = await api.get<Page<ContractPeriod>>(`/contracts/${id}/periods`, { params });
  return data;
}

export async function closeContractPeriod(id: string, start: string) {
  await api.post(`/contracts/${id}/periods/close`, { start });
}

export async function reopenContractPeriod(id: string, periodId: string) {
  await api.post(`/contracts/${id}/periods/${periodId}/reopen`);
}

export async function invoiceContractPeriod(id: string, periodId: string, documentNumber: string) {
  await api.post(`/contracts/${id}/periods/${periodId}/invoice`, { documentNumber: documentNumber.trim() || undefined });
}

export async function uninvoiceContractPeriod(id: string, periodId: string) {
  await api.post(`/contracts/${id}/periods/${periodId}/uninvoice`);
}

export async function listBillingPeriods(params: { status: "CLOSED" | "INVOICED" } & PageParams) {
  const { data } = await api.get<Page<BillingPeriodItem>>("/contract-periods", { params });
  return data;
}

// ---- Leituras ----

export async function listReadings(equipmentId: string, params: PageParams) {
  const { data } = await api.get<Page<MeterReading>>("/meter-readings", { params: { equipmentId, ...params } });
  return data;
}

export interface ReadingInput {
  readingDate?: string;
  mono?: number;
  color?: number | null;
  notes?: string | null;
}

export async function createReading(equipmentId: string, input: ReadingInput) {
  const { data } = await api.post<MeterReading>("/meter-readings", { equipmentId, ...input, color: input.color ?? undefined, notes: input.notes || undefined });
  return data;
}

export async function updateReading(id: string, input: ReadingInput) {
  const { data } = await api.patch<MeterReading>(`/meter-readings/${id}`, input);
  return data;
}

export async function deleteReading(id: string) {
  await api.delete(`/meter-readings/${id}`);
}

// ---- Textos ----

export const BILLING_PERIOD_LABELS: Record<ContractBillingPeriod, string> = { MONTHLY: "Mensal", QUARTERLY: "Trimestral", SEMIANNUAL: "Semestral", ANNUAL: "Anual" };
export const CONTRACT_STATE_LABELS: Record<ContractState, string> = { future: "Por começar", active: "Ativo", ended: "Terminado" };
export const CONTRACT_STATE_CLASSES: Record<ContractState, string> = {
  future: "border-blue-200 bg-blue-50 text-blue-800",
  active: "border-green-200 bg-green-50 text-green-800",
  ended: "border-border bg-muted text-muted-foreground",
};
export const PERIOD_STATUS_LABELS: Record<ContractPeriodStatus, string> = {
  CURRENT: "Em curso",
  OPEN: "Por fechar",
  MISSING: "Leituras em falta",
  CLOSED: "Fechado",
  INVOICED: "Faturado",
};
export const PERIOD_STATUS_CLASSES: Record<ContractPeriodStatus, string> = {
  CURRENT: "border-blue-200 bg-blue-50 text-blue-800",
  OPEN: "border-amber-200 bg-amber-50 text-amber-800",
  MISSING: "border-red-200 bg-red-50 text-red-800",
  CLOSED: "border-violet-200 bg-violet-50 text-violet-800",
  INVOICED: "border-green-200 bg-green-50 text-green-800",
};

/** Nome do cliente: empresa, contacto ou os dois. */
export const customerName = (c: { company: { name: string } | null; contact: { name: string } | null }) =>
  [c.company?.name, c.contact?.name].filter(Boolean).join(" · ") || "—";

/** Preço por página: até 5 casas decimais (0,0085 €). */
export const formatPrice = (value: number) => value.toLocaleString("pt-PT", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 5 });

/** Números inteiros com separador de milhares (12 345). */
export const formatCount = (n: number) => n.toLocaleString("pt-PT");

/** AAAA-MM-DD → DD/MM/AAAA. */
export const formatDay = (day: string | null | undefined) => (day ? day.split("-").reverse().join("/") : "—");
