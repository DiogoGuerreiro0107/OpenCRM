import type { ImportConfig, ImportEntity, ImportResult } from "@opencrm/shared-types";
import { api } from "./api";

/**
 * Importar de CSV (Fase 9k1). `apply=false` só pré-visualiza (a importação faz-se e desfaz-se); `true` importa, tudo ou
 * nada (com erros, 400 com o mesmo resultado em `result`).
 */
export async function runImport(entity: ImportEntity, file: File, apply: boolean, config?: ImportConfig) {
  const { data } = await api.post<ImportResult>(`/imports/${entity}`, file, {
    params: { dryRun: String(!apply), fileName: file.name, ...(config ? { config: JSON.stringify(config) } : {}) },
    headers: { "Content-Type": "text/csv" },
    timeout: 330_000,
  });
  return data;
}
