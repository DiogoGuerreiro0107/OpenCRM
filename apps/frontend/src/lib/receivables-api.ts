import type { CollectionChannel, CollectionEntryKind, Page, PromiseState, ReceivableDetail, Receivable, ReceivableSummary, ReceivableSync } from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/**
 * Cobranças (módulo cobrancas, Fase 9g). Os documentos em dívida vêm do programa de faturação (que regista os
 * recebimentos); aqui muda-se só o que é do CRM: o cliente, o responsável, as observações, os contactos e as promessas.
 */

export type ReceivableView = "overdue" | "open" | "settled";

export interface ReceivableFilters {
  view?: ReceivableView;
  q?: string;
  companyId?: string;
  contactId?: string;
  assigneeId?: string;
  unlinked?: "true";
  promise?: "pending" | "broken";
}

export async function listReceivables(filters: ReceivableFilters & PageParams) {
  const { data } = await api.get<Page<Receivable>>("/receivables", { params: filters });
  return data;
}

export async function getReceivablesSummary(scope: { companyId?: string; contactId?: string } = {}) {
  const { data } = await api.get<ReceivableSummary>("/receivables/summary", { params: scope });
  return data;
}

export async function getReceivable(id: string) {
  const { data } = await api.get<ReceivableDetail>(`/receivables/${id}`);
  return data;
}

/** `null` apaga. */
export interface ReceivableInput {
  assigneeId?: string | null;
  notes?: string | null;
  companyId?: string | null;
  contactId?: string | null;
}

export async function updateReceivable(id: string, input: ReceivableInput) {
  const { data } = await api.patch<ReceivableDetail>(`/receivables/${id}`, input);
  return data;
}

export interface CollectionEntryInput {
  kind: CollectionEntryKind;
  channel?: CollectionChannel;
  summary?: string;
  promisedDate?: string;
  promisedAmount?: number;
}

export async function addCollectionEntry(id: string, input: CollectionEntryInput) {
  const { data } = await api.post<ReceivableDetail>(`/receivables/${id}/entries`, input);
  return data;
}

export async function removeCollectionEntry(id: string, entryId: string) {
  await api.delete(`/receivables/${id}/entries/${entryId}`);
}

export async function listReceivableSyncs(params: PageParams) {
  const { data } = await api.get<Page<ReceivableSync>>("/receivables/syncs", { params });
  return data;
}

export async function syncReceivables() {
  const { data } = await api.post<ReceivableSync>("/receivables/syncs");
  return data;
}

export const CHANNEL_LABELS: Record<CollectionChannel, string> = {
  TELEFONE: "Telefone",
  EMAIL: "Email",
  WHATSAPP: "WhatsApp",
  PRESENCIAL: "Presencial",
  CARTA: "Carta",
};

export const PROMISE_STATE_LABELS: Record<PromiseState, string> = { PENDING: "Promessa pendente", KEPT: "Promessa cumprida", BROKEN: "Promessa falhada" };

export const PROMISE_STATE_CLASSES: Record<PromiseState, string> = {
  PENDING: "bg-amber-100 text-amber-800",
  KEPT: "bg-green-100 text-green-800",
  BROKEN: "bg-red-100 text-red-800",
};

/** O cliente: o do CRM (empresa · contacto) ou, sem ele, o nome que o programa deu. */
export function receivableCustomer(r: Pick<Receivable, "company" | "contact" | "customerName">) {
  const crm = [r.company?.name, r.contact?.name].filter(Boolean).join(" · ");
  return crm || r.customerName || "—";
}
