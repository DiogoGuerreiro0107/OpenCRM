import type { Page, Proposal, ProposalLineBilling, ProposalStatus, ProposalSummary } from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/**
 * Propostas internas (módulo propostas, Fase 8a). Documento interno: o CRM não emite a proposta (D2), guarda a versão da
 * equipa e a referência do documento emitido noutro programa.
 */

export interface ProposalFilters {
  search?: string;
  status?: ProposalStatus;
  companyId?: string;
  contactId?: string;
  dealId?: string;
  assigneeId?: string;
  /** Enviadas com a validade passada, ou a terminar nos próximos 7 dias (Fase 8c). */
  validity?: "expired" | "ending";
}

export async function listProposals(filters: ProposalFilters & PageParams) {
  const { data } = await api.get<Page<ProposalSummary>>("/proposals", { params: filters });
  return data;
}

export async function getProposal(id: string) {
  const { data } = await api.get<Proposal>(`/proposals/${id}`);
  return data;
}

export interface ProposalHeaderInput {
  title?: string;
  companyId?: string | null;
  contactId?: string | null;
  dealId?: string | null;
  assigneeId?: string | null;
  /** AAAA-MM-DD. */
  validUntil?: string | null;
  termMonths?: number | null;
  externalReference?: string | null;
  notes?: string | null;
}

export async function createProposal(input: ProposalHeaderInput & { title: string }) {
  const { data } = await api.post<Proposal>("/proposals", input);
  return data;
}

export async function updateProposal(id: string, input: ProposalHeaderInput) {
  const { data } = await api.patch<Proposal>(`/proposals/${id}`, input);
  return data;
}

export async function deleteProposal(id: string) {
  await api.delete(`/proposals/${id}`);
}

export interface ProposalLineInput {
  productId?: string;
  description?: string;
  sku?: string | null;
  billing?: ProposalLineBilling;
  quantity?: number;
  unitPrice?: number;
  discountPct?: number;
  vatRate?: number;
  /** Sem ele, ao criar com produto, o servidor usa o custo do fornecedor preferido (senão o do único), ou 0. */
  unitCost?: number;
  note?: string | null;
}

export async function addProposalLine(proposalId: string, input: ProposalLineInput) {
  const { data } = await api.post<Proposal>(`/proposals/${proposalId}/lines`, input);
  return data;
}

export async function updateProposalLine(proposalId: string, lineId: string, input: ProposalLineInput) {
  const { data } = await api.patch<Proposal>(`/proposals/${proposalId}/lines/${lineId}`, input);
  return data;
}

export async function deleteProposalLine(proposalId: string, lineId: string) {
  const { data } = await api.delete<Proposal>(`/proposals/${proposalId}/lines/${lineId}`);
  return data;
}

export type ProposalStep = "prepare" | "reopen" | "send" | "accept";

export async function advanceProposal(id: string, step: ProposalStep) {
  const { data } = await api.post<Proposal>(`/proposals/${id}/${step}`, {});
  return data;
}

export async function rejectProposal(id: string, reason: string) {
  const { data } = await api.post<Proposal>(`/proposals/${id}/reject`, { reason });
  return data;
}

export const PROPOSAL_STATUS_LABELS: Record<ProposalStatus, string> = {
  DRAFT: "Rascunho",
  READY: "Pronta a enviar",
  SENT: "Enviada",
  ACCEPTED: "Aceite",
  REJECTED: "Rejeitada",
};

/** Cores dos estados (texto + fundo claro), sempre com o nome escrito ao lado. */
export const PROPOSAL_STATUS_CLASSES: Record<ProposalStatus, string> = {
  DRAFT: "border-slate-200 bg-slate-100 text-slate-700",
  READY: "border-amber-200 bg-amber-100 text-amber-900",
  SENT: "border-blue-200 bg-blue-100 text-blue-800",
  ACCEPTED: "border-green-200 bg-green-100 text-green-800",
  REJECTED: "border-red-200 bg-red-100 text-red-800",
};

export const BILLING_LABELS: Record<ProposalLineBilling, string> = { ONE_OFF: "Único", MONTHLY: "Mensal" };

/** «25,0%»; sem valor (proposta a zero), «—». */
export const formatPct = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : `${value.toLocaleString("pt-PT", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

/** «dd/mm/aaaa» de um dia «AAAA-MM-DD». */
export const formatDay = (day: string | null) => (day ? day.split("-").reverse().join("/") : null);

/** Passou a validade (só interessa enquanto não há resposta do cliente). */
export function isExpired(p: { validUntil: string | null; status: ProposalStatus }, today = new Date()) {
  if (!p.validUntil || p.status === "ACCEPTED" || p.status === "REJECTED") return false;
  const local = new Date(today.getTime() - today.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  return p.validUntil < local;
}

/** Nome do cliente: empresa, e o contacto quando há os dois. */
export const customerName = (p: { company: { name: string } | null; contact: { name: string } | null }) =>
  [p.company?.name, p.contact?.name].filter(Boolean).join(" · ") || "—";
