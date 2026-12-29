import type { RetentionSetting } from "@opencrm/shared-types";
import { api } from "./api";
import { downloadJson } from "./download-json";

/** Dados pessoais dos clientes (Fase 10c2). Só o Administrador. */
export type ClientKind = "contact" | "lead";

const BASE: Record<ClientKind, string> = { contact: "/contacts", lead: "/leads" };

/** Descarrega o JSON com os dados pessoais do contacto ou da lead. */
export async function downloadClientData(kind: ClientKind, record: { id: string; name: string }) {
  const { data } = await api.get<object>(`${BASE[kind]}/${record.id}/personal-data`);
  downloadJson(data, "dados", record.name, record.id);
}

export interface AnonymizeResult {
  id: string;
  name: string;
  anonymizedAt: string;
  counts: Record<string, number>;
}

/** Anonimiza (irreversível). O contacto leva as suas leads. */
export async function anonymizeClient(kind: ClientKind, id: string) {
  const { data } = await api.post<AnonymizeResult>(`${BASE[kind]}/${id}/anonymize`);
  return data;
}

export async function getRetention() {
  const { data } = await api.get<RetentionSetting[]>("/privacy/retention");
  return data;
}

export async function updateRetention(settings: Array<{ category: RetentionSetting["category"]; days: number | null }>) {
  const { data } = await api.put<RetentionSetting[]>("/privacy/retention", { settings });
  return data;
}
