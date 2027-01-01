import type { EmailTemplate } from "@opencrm/shared-types";
import { api } from "./api";

export interface EmailTemplateInput {
  name: string;
  subject: string;
  body: string;
  category?: string;
  active?: boolean;
}

/** As variáveis dos modelos (Fase 4), substituídas no navegador antes de enviar (o novo email e o atendimento). */
export function applyTemplateVariables(
  text: string,
  vars: { nome_cliente: string; empresa: string; responsavel: string; telefone: string; email: string },
) {
  const replacements: Record<string, string> = {
    "{nome_cliente}": vars.nome_cliente,
    "{empresa}": vars.empresa,
    "{responsavel}": vars.responsavel,
    "{telefone}": vars.telefone,
    "{email}": vars.email,
    "{link_proposta}": "",
  };
  return Object.entries(replacements).reduce((acc, [key, value]) => acc.split(key).join(value), text);
}

export async function listEmailTemplates() {
  const { data } = await api.get<EmailTemplate[]>("/email-templates");
  return data;
}

export async function createEmailTemplate(input: EmailTemplateInput) {
  const { data } = await api.post<EmailTemplate>("/email-templates", input);
  return data;
}

export async function updateEmailTemplate(id: string, input: Partial<EmailTemplateInput>) {
  const { data } = await api.patch<EmailTemplate>(`/email-templates/${id}`, input);
  return data;
}

export async function deleteEmailTemplate(id: string) {
  await api.delete(`/email-templates/${id}`);
}
