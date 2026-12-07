import type { Equipment, Page, WarrantyState } from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/**
 * Equipamentos dos clientes (módulo equipamentos, Fase 9a): ficha própria (marca, modelo, série, compra e garantia) e as
 * assistências ligadas. A garantia conta-se pela data de hoje (fuso da empresa).
 */

export interface EquipmentFilters {
  search?: string;
  companyId?: string;
  contactId?: string;
  productId?: string;
  warranty?: WarrantyState;
  /** Por omissão, só os ativos. */
  active?: "true" | "false" | "all";
}

export async function listEquipment(filters: EquipmentFilters & PageParams) {
  const { data } = await api.get<Page<Equipment>>("/equipment", { params: filters });
  return data;
}

export async function getEquipment(id: string) {
  const { data } = await api.get<Equipment>(`/equipment/${id}`);
  return data;
}

/** Nos campos opcionais, `null` apaga (ao editar). Datas AAAA-MM-DD. */
export interface EquipmentInput {
  companyId?: string | null;
  contactId?: string | null;
  productId?: string | null;
  name?: string | null;
  brand?: string | null;
  model?: string | null;
  serialNumber?: string | null;
  location?: string | null;
  purchaseDate?: string | null;
  warrantyUntil?: string | null;
  notes?: string | null;
  active?: boolean;
}

export async function createEquipment(input: EquipmentInput) {
  const { data } = await api.post<Equipment>("/equipment", input);
  return data;
}

export async function updateEquipment(id: string, input: EquipmentInput) {
  const { data } = await api.patch<Equipment>(`/equipment/${id}`, input);
  return data;
}

export async function deleteEquipment(id: string) {
  await api.delete(`/equipment/${id}`);
}

/** AAAA-MM-DD → DD/MM/AAAA. */
export const formatDay = (day: string | null | undefined) => (day ? day.split("-").reverse().join("/") : null);

/** «Brother MFC-L8900» ou o nome; o que melhor identifica o equipamento numa linha. */
export function equipmentLabel(e: Pick<Equipment, "name" | "brand" | "model">) {
  const what = [e.brand, e.model].filter(Boolean).join(" ");
  if (e.name && what) return `${e.name} (${what})`;
  return e.name || what || "Equipamento sem nome";
}

/** Nome do dono: empresa, contacto ou os dois. */
export const ownerName = (e: Pick<Equipment, "company" | "contact">) => [e.company?.name, e.contact?.name].filter(Boolean).join(" · ") || "—";

export const WARRANTY_STATE_LABELS: Record<WarrantyState, string> = { valid: "Em garantia", expired: "Fora de garantia", none: "Garantia sem data" };
export const WARRANTY_STATE_CLASSES: Record<WarrantyState, string> = {
  valid: "border-green-200 bg-green-50 text-green-800",
  expired: "border-orange-200 bg-orange-50 text-orange-800",
  none: "border-border bg-muted text-muted-foreground",
};
