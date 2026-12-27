import type { ApprovalCheck, ApprovalEntity, ApprovalPolicy, ApprovalRequest, Page } from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/**
 * Aprovações das propostas e encomendas (módulo aprovacoes, Fase 9h). Aprovar, recusar e mudar as regras é da área
 * «Aprovações»; pedir é de quem escreve nas propostas ou nas encomendas; cancelar, de quem pediu ou de quem aprova.
 */

export interface ApprovalFilters {
  status?: "pending" | "decided";
  entityType?: ApprovalEntity;
  mine?: "true";
}

export async function listApprovals(filters: ApprovalFilters & PageParams) {
  const { data } = await api.get<Page<ApprovalRequest>>("/approvals", { params: filters });
  return data;
}

export async function getApprovalCheck(entityType: ApprovalEntity, id: string) {
  const { data } = await api.get<ApprovalCheck>(`/approvals/check/${entityType}/${id}`);
  return data;
}

export async function requestApproval(entityType: ApprovalEntity, entityId: string, note?: string) {
  const { data } = await api.post<ApprovalRequest>("/approvals", { entityType, entityId, ...(note?.trim() ? { note: note.trim() } : {}) });
  return data;
}

export async function decideApproval(id: string, decision: "approve" | "reject" | "cancel", note?: string) {
  const { data } = await api.post<ApprovalRequest>(`/approvals/${id}/${decision}`, note?.trim() ? { note: note.trim() } : {});
  return data;
}

export async function listApprovalPolicies() {
  const { data } = await api.get<ApprovalPolicy[]>("/approvals/policies");
  return data;
}

/** `null` apaga a condição. */
export interface ApprovalPolicyInput {
  amountAbove?: number | null;
  marginBelow?: number | null;
  flagFieldId?: string | null;
  selfApproval?: boolean;
}

export async function updateApprovalPolicy(entityType: ApprovalEntity, input: ApprovalPolicyInput) {
  const { data } = await api.put<ApprovalPolicy>(`/approvals/policies/${entityType}`, input);
  return data;
}

export const APPROVAL_STATUS_LABEL: Record<ApprovalRequest["status"], string> = {
  PENDING: "À espera de decisão",
  APPROVED: "Aprovada",
  REJECTED: "Recusada",
  CANCELLED: "Cancelada",
};

export const APPROVAL_ENTITY_LABEL: Record<ApprovalEntity, string> = { PROPOSAL: "Proposta", ORDER: "Encomenda" };

/** A ficha do registo pedido. */
export const approvalEntityLink = (r: Pick<ApprovalRequest, "entityType" | "entity">) =>
  r.entity ? (r.entityType === "PROPOSAL" ? `/propostas/${r.entity.id}` : `/encomendas/${r.entity.id}`) : null;

export const approvalWhen = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" }) : "");
