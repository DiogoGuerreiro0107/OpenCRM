import type { CustomField, CustomFieldDefault, CustomFieldEntityType, CustomFieldType, CustomFieldValue, FieldRules } from "@opencrm/shared-types";
import { api } from "./api";

export interface CustomFieldInput {
  entityType: CustomFieldEntityType;
  /** Âmbito ("" = todos); nas tarefas, o id de um tipo. Só ao criar. */
  scopeId?: string;
  sectionName?: string;
  fieldName?: string;
  fieldLabel: string;
  fieldType: CustomFieldType;
  options?: string[];
  isRequired?: boolean;
  isVisible?: boolean;
  isSearchable?: boolean;
  isFilterable?: boolean;
  sortOrder?: number;
  /** Regras do campo (Fase F1). */
  rules?: FieldRules;
}

export async function listCustomFields(entityType: CustomFieldEntityType) {
  const { data } = await api.get<CustomField[]>("/custom-fields", { params: { entityType } });
  return data;
}

export async function createCustomField(input: CustomFieldInput) {
  const { data } = await api.post<CustomField>("/custom-fields", input);
  return data;
}

export async function updateCustomField(id: string, input: Partial<Omit<CustomFieldInput, "entityType" | "scopeId">>) {
  const { data } = await api.patch<CustomField>(`/custom-fields/${id}`, input);
  return data;
}

export async function deleteCustomField(id: string) {
  await api.delete(`/custom-fields/${id}`);
}

export async function getCustomFieldValues(entityType: CustomFieldEntityType, entityId: string) {
  const { data } = await api.get<CustomFieldValue[]>("/custom-fields/values", {
    params: { entityType, entityId },
  });
  return data;
}

/** Fase F2a: os valores por omissão (fixos ou por fórmula) dos campos ainda sem valor neste registo. */
export async function getCustomFieldDefaults(entityType: CustomFieldEntityType, entityId: string) {
  const { data } = await api.get<CustomFieldDefault[]>("/custom-fields/defaults", { params: { entityType, entityId } });
  return data;
}

export async function saveCustomFieldValues(
  entityType: CustomFieldEntityType,
  entityId: string,
  values: CustomFieldValue[],
) {
  const { data } = await api.post<CustomFieldValue[]>("/custom-fields/values", { entityType, entityId, values });
  return data;
}
