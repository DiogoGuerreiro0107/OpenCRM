import type {
  BaseFieldRules,
  CustomFieldEntityType,
  FieldRuleRun,
  FieldRules,
  FieldRulesPreview,
  FieldRulesTryResult,
  FormulaContext,
  FormulaRecordOption,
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

export async function tryFieldRules(input: { entityType: CustomFieldEntityType; field: string; rules?: FieldRules; value: unknown; entityId?: string }) {
  const { data } = await api.post<FieldRulesTryResult>("/field-rules/try", input);
  return data;
}

/**
 * Fase F2a: os campos que as fórmulas de um campo podem ler. Sem `field` (um personalizado ainda por criar): todos
 * os de base e os personalizados do âmbito.
 */
export async function getFormulaContext(entityType: CustomFieldEntityType, field?: string, scopeId?: string) {
  const { data } = await api.get<FormulaContext>(`/field-rules/${entityType}/context`, { params: { field, scopeId: scopeId || undefined } });
  return data;
}

/** Registos para «Experimentar» com os campos de um registo (até 20, com pesquisa). */
export async function searchFormulaRecords(entityType: CustomFieldEntityType, search: string) {
  const { data } = await api.get<FormulaRecordOption[]>(`/field-rules/${entityType}/records`, { params: { search: search || undefined } });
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

/** Recalcular um campo calculado em todos os registos (Fase F2b). */
export async function recomputeField(entityType: CustomFieldEntityType, field: string) {
  const { data } = await api.post<FieldRuleRun>(`${path(entityType, field)}/recompute`);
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
