import type {
  BaseFieldRules,
  CustomFieldEntityType,
  FieldRuleRun,
  FieldRules,
  FieldRulesPreview,
  FieldRulesTryResult,
} from "@opencrm/shared-types";
import { api } from "./api";

/** Regras dos campos (Fase F1). Um campo personalizado identifica-se por `custom:<id>`. */
export const customFieldKey = (id: string) => `custom:${id}`;

const path = (entityType: CustomFieldEntityType, field: string) => `/field-rules/${entityType}/${encodeURIComponent(field)}`;

export async function listBaseFieldRules(entityType: CustomFieldEntityType) {
  const { data } = await api.get<BaseFieldRules[]>(`/field-rules/${entityType}`);
  return data;
}

export async function saveBaseFieldRules(entityType: CustomFieldEntityType, field: string, rules: FieldRules) {
  const { data } = await api.put<BaseFieldRules>(path(entityType, field), { rules });
  return data;
}

export async function tryFieldRules(input: { entityType: CustomFieldEntityType; field: string; rules?: FieldRules; value: unknown }) {
  const { data } = await api.post<FieldRulesTryResult>("/field-rules/try", input);
  return data;
}

export async function previewFieldRules(entityType: CustomFieldEntityType, field: string) {
  const { data } = await api.get<FieldRulesPreview>(`${path(entityType, field)}/preview`);
  return data;
}

export async function applyFieldRules(entityType: CustomFieldEntityType, field: string) {
  const { data } = await api.post<FieldRuleRun>(`${path(entityType, field)}/apply`);
  return data;
}

export async function listFieldRuleRuns(entityType: CustomFieldEntityType, field: string) {
  const { data } = await api.get<FieldRuleRun[]>("/field-rules/runs", { params: { entityType, field } });
  return data;
}

export async function getFieldRuleRun(id: string) {
  const { data } = await api.get<FieldRuleRun>(`/field-rules/runs/${id}`);
  return data;
}
