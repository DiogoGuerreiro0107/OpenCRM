import type { EmailIntakeLogEntry, EmailIntakeMessage, EmailIntakeRule, EmailIntakeRuleInput, EmailIntakeStatus, EmailIntakeTarget, Page } from "@opencrm/shared-types";
import { api } from "./api";
import type { PageParams } from "./pagination";

/** Entrada por email (Fase 9f, módulo entrada-email). Regras e registo: o Administrador; emails da ficha: todos. */

export const TARGET_LABELS: Record<EmailIntakeTarget, string> = {
  SERVICE_CASE: "Assistência",
  LEAD: "Lead",
  TASK: "Tarefa",
  SERVICE_REQUEST: "Pedido de atendimento",
};

export const STATUS_LABELS: Record<EmailIntakeStatus, string> = {
  PROCESSING: "A tratar",
  CREATED: "Criado",
  REPLY: "Resposta junta",
  FAILED: "Falhou",
};

export async function listEmailAccounts() {
  const { data } = await api.get<Array<{ id: string; email: string }>>("/email-intake/accounts");
  return data;
}

export async function listIntakeRules() {
  const { data } = await api.get<EmailIntakeRule[]>("/email-intake/rules");
  return data;
}

export async function createIntakeRule(input: EmailIntakeRuleInput) {
  const { data } = await api.post<EmailIntakeRule>("/email-intake/rules", input);
  return data;
}

export async function updateIntakeRule(id: string, input: Partial<EmailIntakeRuleInput>) {
  const { data } = await api.patch<EmailIntakeRule>(`/email-intake/rules/${id}`, input);
  return data;
}

export async function deleteIntakeRule(id: string) {
  await api.delete(`/email-intake/rules/${id}`);
}

export async function moveIntakeRule(id: string, direction: "up" | "down") {
  const { data } = await api.post<EmailIntakeRule[]>(`/email-intake/rules/${id}/move`, { direction });
  return data;
}

export async function listIntakeLog(params: PageParams & { status?: EmailIntakeStatus } = {}) {
  const { data } = await api.get<Page<EmailIntakeLogEntry>>("/email-intake/log", { params });
  return data;
}

export async function retryIntake(id: string) {
  const { data } = await api.post<EmailIntakeLogEntry>(`/email-intake/log/${id}/retry`);
  return data;
}

export async function listIntakeMessages(target: { workItemId: string } | { leadId: string }) {
  const { data } = await api.get<EmailIntakeMessage[]>("/email-intake/messages", { params: target });
  return data;
}
