import type { DuplicateComparison, DuplicateGroupPage, DuplicateType, MergeResult } from "@opencrm/shared-types";
import { api } from "./api";

/** Duplicados (Fase 9k2): os grupos, a comparação, juntar e «não são duplicados». */
export async function listDuplicates(type: DuplicateType, params: { search?: string; cursor?: string | null }) {
  const { data } = await api.get<DuplicateGroupPage>(`/duplicates/${type}`, { params: { search: params.search || undefined, cursor: params.cursor ?? undefined } });
  return data;
}

export async function compareDuplicates(type: DuplicateType, ids: string[]) {
  const { data } = await api.get<DuplicateComparison>(`/duplicates/${type}/compare`, { params: { ids: ids.join(",") } });
  return data;
}

export async function mergeDuplicates(type: DuplicateType, body: { targetId: string; sourceIds: string[]; values: Record<string, string> }) {
  const { data } = await api.post<MergeResult>(`/duplicates/${type}/merge`, body);
  return data;
}

export async function dismissDuplicates(type: DuplicateType, ids: string[]) {
  const { data } = await api.post<{ pairs: number }>(`/duplicates/${type}/dismiss`, { ids });
  return data;
}
