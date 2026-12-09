import type { ChecklistTemplate, TaskChecklist } from "@opencrm/shared-types";
import { api } from "./api";

/** Checklists (Fase 9e, módulo checklists). Modelos: o Administrador; checklist das tarefas: quem escreve tarefas. */

/** Os mesmos limites do servidor. */
export const MAX_TEMPLATE_ITEMS = 50;
export const MAX_TASK_ITEMS = 100;
export const MAX_LABEL = 200;

export async function getChecklistTemplate(typeId: string) {
  const { data } = await api.get<ChecklistTemplate>(`/work-item-types/${encodeURIComponent(typeId)}/checklist`);
  return data;
}

export async function setChecklistTemplate(typeId: string, input: { required: boolean; items: Array<{ label: string }> }) {
  const { data } = await api.put<ChecklistTemplate>(`/work-item-types/${encodeURIComponent(typeId)}/checklist`, input);
  return data;
}

export async function getTaskChecklist(taskId: string) {
  const { data } = await api.get<TaskChecklist>(`/tasks/${taskId}/checklist`);
  return data;
}

export async function addChecklistItem(taskId: string, label: string) {
  const { data } = await api.post<TaskChecklist>(`/tasks/${taskId}/checklist`, { label });
  return data;
}

export async function updateChecklistItem(taskId: string, itemId: string, input: { checked?: boolean; label?: string }) {
  const { data } = await api.patch<TaskChecklist>(`/tasks/${taskId}/checklist/${itemId}`, input);
  return data;
}

export async function deleteChecklistItem(taskId: string, itemId: string) {
  const { data } = await api.delete<TaskChecklist>(`/tasks/${taskId}/checklist/${itemId}`);
  return data;
}
