import type { Page, SupplierReturn, SupplierReturnKind, SupplierReturnOutcome, SupplierReturnStatus, SupplierReturnSummary } from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/**
 * Devoluções ao fornecedor (módulo devolucoes-fornecedor, Fase 9j2). Ver é para todos; escrever é da área «Compras a
 * fornecedor».
 */

export type SupplierReturnLineInput = { productId?: string; customerReturnLineId?: string; quantity: number };

export async function listSupplierReturns(params: { search?: string; status?: SupplierReturnStatus; kind?: SupplierReturnKind; supplierId?: string } & PageParams) {
  const { data } = await api.get<Page<SupplierReturnSummary>>("/supplier-returns", { params });
  return data;
}

export async function getSupplierReturn(id: string) {
  const { data } = await api.get<SupplierReturn>(`/supplier-returns/${id}`);
  return data;
}

export async function createSupplierReturn(input: {
  supplierId: string;
  kind: SupplierReturnKind;
  reason: string;
  rmaNumber?: string | null;
  notes?: string | null;
  lines: SupplierReturnLineInput[];
}) {
  const { data } = await api.post<SupplierReturn>("/supplier-returns", input);
  return data;
}

export async function updateSupplierReturn(id: string, input: { kind?: SupplierReturnKind; reason?: string; rmaNumber?: string | null; notes?: string | null }) {
  const { data } = await api.patch<SupplierReturn>(`/supplier-returns/${id}`, input);
  return data;
}

export async function sendSupplierReturn(id: string, note?: string | null) {
  const { data } = await api.post<SupplierReturn>(`/supplier-returns/${id}/send`, { note: note || null });
  return data;
}

export async function closeSupplierReturn(id: string, input: { lines: Array<{ lineId: string; outcome: SupplierReturnOutcome }>; supplierDocument?: string | null; note?: string | null }) {
  const { data } = await api.post<SupplierReturn>(`/supplier-returns/${id}/close`, input);
  return data;
}

export async function cancelSupplierReturn(id: string, reason: string) {
  const { data } = await api.post<SupplierReturn>(`/supplier-returns/${id}/cancel`, { reason });
  return data;
}
