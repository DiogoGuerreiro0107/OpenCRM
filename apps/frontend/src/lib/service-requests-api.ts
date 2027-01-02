import type {
  Page,
  ServiceAgent,
  ServiceAwaiting,
  ServiceChannel,
  ServiceRequest,
  ServiceRequestCounts,
  ServiceTag,
  ServiceTagDetail,
  ServiceRequestConvertResult,
  ServiceRequestIndicators,
  ServiceRequestLeadResult,
  ServiceRequestOrderResult,
  ServiceRequestMessage,
  ServiceRequestReplyResult,
  ServiceRequestView,
  TaskPriority,
} from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/**
 * Atendimento (módulo atendimento, Fases 10h1 a 10h3): os pedidos dos clientes por email, WhatsApp, formulário, telefone
 * e balcão, com a equipa, a fila dos por atribuir, as etiquetas e os prazos. Ver segue o âmbito das tarefas; registar à mão, responder, anotar e converter são da área «Trabalho diário». O estado, o responsável, a prioridade e o cliente
 * mudam-se pela API das tarefas (o pedido é um item de trabalho). As chaves começam por ["service-requests"].
 */

export const REPLY_MAX_LENGTH = 20_000;
export const NOTE_MAX_LENGTH = 5000;
export const TITLE_MAX_LENGTH = 200;

export const CHANNEL_LABELS: Record<ServiceChannel, string> = {
  EMAIL: "Email",
  WHATSAPP: "WhatsApp",
  PHONE: "Telefone",
  FORM: "Formulário do site",
  COUNTER: "Balcão",
};

export const VIEW_LABELS: Record<ServiceRequestView, string> = {
  OPEN: "Em aberto",
  WAITING_US: "À espera de nós",
  WAITING_CUSTOMER: "À espera do cliente",
  QUEUED: "Por atribuir",
  OVERDUE: "Em atraso",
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

/** Quem escreveu, para a lista e o cabeçalho: o nome e o endereço (ou o telefone), ou «Cliente anonimizado». */
export function customerLabel(r: Pick<ServiceRequest, "customerName" | "customerAddress" | "customerPhone">): string {
  const address = r.customerAddress ?? r.customerPhone;
  if (r.customerName && address) return `${r.customerName} <${address}>`;
  return r.customerName ?? address ?? "Cliente anonimizado";
}

export interface ServiceRequestQuery extends PageParams {
  view?: ServiceRequestView;
  mine?: boolean;
  search?: string;
  tagId?: string;
}

export async function listServiceRequests(params: ServiceRequestQuery) {
  const { data } = await api.get<Page<ServiceRequest>>("/service-requests", { params });
  return data;
}

export async function getServiceRequestCounts() {
  const { data } = await api.get<ServiceRequestCounts>("/service-requests/counts");
  return data;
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

export interface CreateServiceRequestInput {
  channel: "PHONE" | "COUNTER";
  title: string;
  body?: string;
  contactId?: string;
  companyId?: string;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  assigneeId?: string;
  priority?: TaskPriority;
}

/** Um pedido registado à mão (telefone, balcão). */
export async function createServiceRequest(input: CreateServiceRequestInput) {
  const { data } = await api.post<ServiceRequest>("/service-requests", input);
  return data;
}

/** Volta a pôr na fila uma resposta por WhatsApp que não saiu. */
export async function retryServiceRequestMessage(id: string, messageId: string) {
  const { data } = await api.post<ServiceRequestMessage>(`/service-requests/${id}/messages/${messageId}/retry`);
  return data;
}

// ---- A fila, as etiquetas e a equipa (Fase 10h3) ----

/** «Ficar com ele»: um pedido por atribuir passa para mim. */
export async function claimServiceRequest(id: string) {
  const { data } = await api.post<ServiceRequest>(`/service-requests/${id}/claim`);
  return data;
}

/** As etiquetas do pedido (substituem as que tinha; no máximo 10). */
export async function setServiceRequestTags(id: string, tagIds: string[]) {
  const { data } = await api.put<ServiceRequest>(`/service-requests/${id}/tags`, { tagIds });
  return data;
}

export const MAX_REQUEST_TAGS = 10;
export const TAG_NAME_MAX_LENGTH = 40;

export async function listServiceTags(params: PageParams & { search?: string; active?: "true" | "false" }) {
  const { data } = await api.get<Page<ServiceTag>>("/service-request-tags", { params });
  return data;
}

export async function getServiceTag(id: string) {
  const { data } = await api.get<ServiceTagDetail>(`/service-request-tags/${id}`);
  return data;
}

export type ServiceTagInput = { name: string; color: string; active: boolean };

export async function createServiceTag(input: ServiceTagInput) {
  const { data } = await api.post<ServiceTag>("/service-request-tags", input);
  return data;
}

export async function updateServiceTag(id: string, input: Partial<ServiceTagInput>) {
  const { data } = await api.patch<ServiceTag>(`/service-request-tags/${id}`, input);
  return data;
}

export async function deleteServiceTag(id: string) {
  await api.delete(`/service-request-tags/${id}`);
}

export async function listServiceAgents() {
  const { data } = await api.get<ServiceAgent[]>("/service-agents");
  return data;
}

export async function addServiceAgent(userId: string) {
  const { data } = await api.post<ServiceAgent>("/service-agents", { userId });
  return data;
}

export async function removeServiceAgent(userId: string) {
  await api.delete(`/service-agents/${userId}`);
}

export async function convertServiceRequest(id: string, input: { assigneeId?: string; resolve?: boolean }) {
  const { data } = await api.post<ServiceRequestConvertResult>(`/service-requests/${id}/convert`, input);
  return data;
}

/** Converter em lead e em encomenda (Fase 10h4). */
export async function convertServiceRequestToLead(id: string, input: { assigneeId?: string; resolve?: boolean }) {
  const { data } = await api.post<ServiceRequestLeadResult>(`/service-requests/${id}/convert-lead`, input);
  return data;
}

export async function convertServiceRequestToOrder(id: string, input: { assigneeId?: string; resolve?: boolean }) {
  const { data } = await api.post<ServiceRequestOrderResult>(`/service-requests/${id}/convert-order`, input);
  return data;
}

/** Indicadores (Fase 10h4). */
export async function getServiceRequestIndicators(params: { from: string; to: string; assigneeId?: string; channel?: ServiceChannel }) {
  const { data } = await api.get<ServiceRequestIndicators>("/service-requests/indicators", { params });
  return data;
}
