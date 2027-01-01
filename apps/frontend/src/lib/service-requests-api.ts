import type { Page, ServiceAwaiting, ServiceRequest, ServiceRequestConvertResult, ServiceRequestMessage, ServiceRequestReplyResult, ServiceRequestView } from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/**
 * Atendimento (módulo atendimento, Fase 10h1): os pedidos dos clientes por email. Ver segue o âmbito das tarefas;
 * responder, anotar e converter são da área «Trabalho diário». O estado, o responsável, a prioridade e o cliente
 * mudam-se pela API das tarefas (o pedido é um item de trabalho). As chaves começam por ["service-requests"].
 */

export const REPLY_MAX_LENGTH = 20_000;
export const NOTE_MAX_LENGTH = 5000;

export const VIEW_LABELS: Record<ServiceRequestView, string> = {
  OPEN: "Em aberto",
  WAITING_US: "À espera de nós",
  WAITING_CUSTOMER: "À espera do cliente",
  DONE: "Resolvidos",
  CANCELLED: "Fechados",
};
export const VIEWS = Object.keys(VIEW_LABELS) as ServiceRequestView[];

export const AWAITING_LABELS: Record<ServiceAwaiting, string> = { US: "À espera de nós", CUSTOMER: "À espera do cliente" };

export const REQUEST_STATUS_LABELS: Record<ServiceRequest["status"], string> = {
  PENDING: "Novo",
  IN_PROGRESS: "Em curso",
  DONE: "Resolvido",
  CANCELLED: "Fechado",
};

/** Quem escreveu, para a lista e o cabeçalho: o nome e o endereço, ou «Cliente anonimizado». */
export function customerLabel(r: Pick<ServiceRequest, "customerName" | "customerAddress">): string {
  if (r.customerName && r.customerAddress) return `${r.customerName} <${r.customerAddress}>`;
  return r.customerName ?? r.customerAddress ?? "Cliente anonimizado";
}

export interface ServiceRequestQuery extends PageParams {
  view?: ServiceRequestView;
  mine?: boolean;
  search?: string;
}

export async function listServiceRequests(params: ServiceRequestQuery) {
  const { data } = await api.get<Page<ServiceRequest>>("/service-requests", { params });
  return data;
}

export async function getServiceRequestCounts() {
  const { data } = await api.get<{ waitingUs: number }>("/service-requests/counts");
  return data.waitingUs;
}

export async function getServiceRequest(id: string) {
  const { data } = await api.get<ServiceRequest>(`/service-requests/${id}`);
  return data;
}

/** A conversa, das mais recentes para trás (a página mostra-a pela ordem em que aconteceu). */
export async function listServiceRequestMessages(id: string, params: PageParams) {
  const { data } = await api.get<Page<ServiceRequestMessage>>(`/service-requests/${id}/messages`, { params });
  return data;
}

export async function replyServiceRequest(id: string, input: { body: string; resolve?: boolean }) {
  const { data } = await api.post<ServiceRequestReplyResult>(`/service-requests/${id}/reply`, input);
  return data;
}

export async function noteServiceRequest(id: string, body: string) {
  const { data } = await api.post<ServiceRequestMessage>(`/service-requests/${id}/notes`, { body });
  return data;
}

export async function convertServiceRequest(id: string, input: { assigneeId?: string; resolve?: boolean }) {
  const { data } = await api.post<ServiceRequestConvertResult>(`/service-requests/${id}/convert`, input);
  return data;
}
