import type { CustomerReturn, CustomerReturnStatus, CustomerReturnSummary, Page } from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import type { BillingRequestView } from "./billing-api";
import { api } from "./api";

/**
 * Devoluções de clientes (módulo devolucoes, Fase 9j1). Ver é para todos; criar, alterar, receber e cancelar é da área
 * «Devoluções de clientes»; pedir a nota de crédito é da área «Faturação».
 */

export async function listReturns(params: { search?: string; status?: CustomerReturnStatus; orderId?: string } & PageParams) {
  const { data } = await api.get<Page<CustomerReturnSummary>>("/returns", { params });
  return data;
}

export async function getReturn(id: string) {
  const { data } = await api.get<CustomerReturn>(`/returns/${id}`);
  return data;
}

export async function createReturn(input: { orderId: string; reason: string; notes?: string | null; lines: Array<{ orderLineId: string; quantity: number }> }) {
  const { data } = await api.post<CustomerReturn>("/returns", input);
  return data;
}

export async function updateReturn(id: string, input: { reason?: string; notes?: string | null }) {
  const { data } = await api.patch<CustomerReturn>(`/returns/${id}`, input);
  return data;
}

export async function receiveReturn(id: string, input: { lines: Array<{ lineId: string; restock: boolean }>; note?: string | null }) {
  const { data } = await api.post<CustomerReturn>(`/returns/${id}/receive`, input);
  return data;
}

export async function cancelReturn(id: string, reason: string) {
  const { data } = await api.post<CustomerReturn>(`/returns/${id}/cancel`, { reason });
  return data;
}

/** O pedido da nota de crédito da devolução (na fila da faturação), ou null. */
export async function getReturnCredit(id: string) {
  const { data } = await api.get<BillingRequestView | "">(`/billing/returns/${id}`);
  return data || null;
}

export async function requestCreditNote(id: string) {
  const { data } = await api.post<BillingRequestView>(`/billing/returns/${id}/credit-note`);
  return data;
}
