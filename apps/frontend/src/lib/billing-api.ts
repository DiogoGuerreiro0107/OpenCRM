import type { Page } from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/** Pedidos de fatura ao programa de faturação (Fase 7a). O CRM nunca emite documentos: pede e guarda a referência. */
export type BillingStatus = "PENDING" | "SENDING" | "WAITING" | "UNKNOWN" | "ISSUED" | "FAILED";

export interface BillingRequestView {
  id: string;
  /** Fatura da encomenda ou nota de crédito de uma devolução (Fase 9j1). */
  kind: "INVOICE" | "CREDIT_NOTE";
  order: { id: string; code: string; status: string; customer: string | null };
  /** Só nas notas de crédito: a devolução e a fatura que corrigem. */
  return: { id: string; code: string } | null;
  relatedDocument: string | null;
  provider: string;
  status: BillingStatus;
  attempts: number;
  nextAttemptAt: string;
  lastError: string | null;
  externalId: string | null;
  documentNumber: string | null;
  issuedAt: string | null;
  total: number;
  customerTaxId: string | null;
  requestedBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export const BILLING_STATUS: Record<BillingStatus, { label: string; className: string }> = {
  PENDING: { label: "Por enviar", className: "" },
  SENDING: { label: "A enviar", className: "border-blue-200 bg-blue-100 text-blue-800" },
  WAITING: { label: "À espera do número", className: "border-blue-200 bg-blue-100 text-blue-800" },
  UNKNOWN: { label: "Resultado incerto (a confirmar)", className: "border-amber-300 bg-amber-100 text-amber-900" },
  ISSUED: { label: "Emitida", className: "border-green-200 bg-green-100 text-green-800" },
  FAILED: { label: "Em quarentena", className: "border-red-200 bg-red-100 text-red-800" },
};

export const getOrderBilling = async (orderId: string) => (await api.get<BillingRequestView | "">(`/billing/orders/${orderId}`)).data || null;
export const requestInvoice = async (orderId: string) => (await api.post<BillingRequestView>("/billing/requests", { orderId })).data;
export const retryBilling = async (id: string) => (await api.post<BillingRequestView>(`/billing/requests/${id}/retry`)).data;
export const testBillingConnection = async () => (await api.post<{ provider: string; ok: boolean; message: string }>("/billing/test")).data;
export const listBillingRequests = async (params: { status?: BillingStatus; kind?: "INVOICE" | "CREDIT_NOTE" } & PageParams) =>
  (await api.get<Page<BillingRequestView>>("/billing/requests", { params })).data;

/** Comparação do stock do CRM com o do programa de faturação (Fase 7c). O CRM compara e mostra; nunca corrige. */
export type StockDifferenceKind = "DIFFERENT" | "ONLY_IN_CRM" | "ONLY_IN_PROGRAM" | "NOT_TRACKED";

export interface StockReconciliationView {
  id: string;
  provider: string;
  status: "RUNNING" | "OK" | "FAILED";
  trigger: "manual" | "job";
  requestedBy: { id: string; name: string } | null;
  startedAt: string;
  finishedAt: string | null;
  programAsOf: string | null;
  source: string | null;
  error: string | null;
  programItems: number;
  comparedProducts: number;
  differences: number;
  byKind: Record<StockDifferenceKind, number>;
}

export interface StockDifferenceView {
  id: string;
  productId: string | null;
  sku: string;
  name: string | null;
  kind: StockDifferenceKind;
  crmQuantity: number | null;
  programQuantity: number | null;
  difference: number;
}

export const STOCK_DIFFERENCE_KIND: Record<StockDifferenceKind, { label: string; hint: string; className: string }> = {
  DIFFERENT: { label: "Diferente", hint: "O produto existe nos dois, com quantidades diferentes", className: "border-amber-300 bg-amber-100 text-amber-900" },
  ONLY_IN_CRM: { label: "Só no CRM", hint: "Tem stock no CRM e o programa não o tem", className: "border-blue-200 bg-blue-100 text-blue-800" },
  ONLY_IN_PROGRAM: { label: "Só no programa", hint: "O programa tem stock de uma referência que não está no catálogo", className: "border-purple-200 bg-purple-100 text-purple-800" },
  NOT_TRACKED: { label: "Não controla stock no CRM", hint: "O produto existe mas não controla stock; o programa tem stock dele", className: "" },
};

export const listStockReconciliations = async (params: PageParams) =>
  (await api.get<Page<StockReconciliationView>>("/billing/stock/reconciliations", { params })).data;
export const listStockDifferences = async (id: string, params: { kind?: StockDifferenceKind; q?: string } & PageParams) =>
  (await api.get<Page<StockDifferenceView>>(`/billing/stock/reconciliations/${id}/lines`, { params })).data;
export const compareStockNow = async () => (await api.post<StockReconciliationView>("/billing/stock/reconciliations")).data;
