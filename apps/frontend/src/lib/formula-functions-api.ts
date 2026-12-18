import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { FUNCTIONS, buildUserFunctions, codeFunctionDef, isExtensionFunctionName, type FormulaType, type FunctionDef } from "@opencrm/formulas";
import type {
  FormulaFunction,
  FormulaFunctionInput,
  FormulaFunctionList,
  FormulaFunctionTryResult,
  FormulaFunctionUpdateResult,
  FormulaFunctionUsage,
} from "@opencrm/shared-types";
import { api } from "./api";

/** A ordem das categorias na ajuda do editor e na página das funções. */
export const CATEGORY_ORDER = ["Do utilizador", "Extensões", "Texto", "Portugal", "Números", "Datas", "Lógica", "Conversão"];

/** Funções do utilizador nas fórmulas (Fase F3a). Só o Administrador. */
export async function listFormulaFunctions() {
  const { data } = await api.get<FormulaFunctionList>("/formula-functions");
  return data;
}

export async function formulaFunctionUsage() {
  const { data } = await api.get<Record<string, FormulaFunctionUsage[]>>("/formula-functions/usage");
  return data;
}

export async function createFormulaFunction(input: FormulaFunctionInput) {
  const { data } = await api.post<FormulaFunction>("/formula-functions", input);
  return data;
}

export async function updateFormulaFunction(id: string, input: FormulaFunctionInput) {
  const { data } = await api.patch<FormulaFunctionUpdateResult>(`/formula-functions/${id}`, input);
  return data;
}

export async function deleteFormulaFunction(id: string) {
  await api.delete(`/formula-functions/${id}`);
}

export async function recomputeFormulaFunction(id: string) {
  const { data } = await api.post<{ fields: number; started: number }>(`/formula-functions/${id}/recompute`);
  return data;
}

export async function tryFormulaFunction(input: { formula: string; draft?: FormulaFunctionInput & { name: string }; id?: string }) {
  const { data } = await api.post<FormulaFunctionTryResult>("/formula-functions/try", input);
  return data;
}

/**
 * O catálogo das funções para o editor: as pré-definidas, as das extensões ligadas (só para verificar e completar: correm
 * no servidor) e as do utilizador (construído com o mesmo código do servidor). Enquanto carrega, ou se não houver
 * acesso, só as pré-definidas.
 */
export function useFormulaFunctions(): ReadonlyMap<string, FunctionDef> {
  const { data } = useQuery({ queryKey: ["formula-functions"], queryFn: listFormulaFunctions, staleTime: 60_000, retry: false });
  return useMemo(() => {
    if (!data || (data.items.length === 0 && data.code.length === 0)) return FUNCTIONS;
    const base = new Map(FUNCTIONS);
    for (const c of data.code) {
      const def = codeFunctionDef(
        { ...c, returns: c.returns as FormulaType, params: c.params.map((p) => ({ ...p, type: p.type as FormulaType })) },
        (_args, ctx) => ctx.fail("corre só no servidor"),
      );
      base.set(def.name, def);
    }
    const items = data.items.map((f) => ({ ...f, returns: f.returns as FormulaType, params: f.params.map((p) => ({ name: p.name, type: p.type as FormulaType })) }));
    return buildUserFunctions(items, base, { allowMissing: true }).functions;
  }, [data]);
}

/**
 * As funções das extensões que as fórmulas gravadas usam e que já não estão disponíveis (Fase F3b: a extensão foi
 * desligada): o nome e onde se usa. Só o Administrador (lê «onde se usa»).
 */
export function useUnavailableFunctions(enabled = true): Array<{ name: string; usage: FormulaFunctionUsage[] }> {
  const functions = useFormulaFunctions();
  const { data: list } = useQuery({ queryKey: ["formula-functions"], queryFn: listFormulaFunctions, staleTime: 60_000, retry: false, enabled });
  const { data: usage } = useQuery({ queryKey: ["formula-functions", "usage"], queryFn: formulaFunctionUsage, retry: false, enabled });
  return useMemo(() => {
    // Só depois de o catálogo chegar (antes disso, todas as das extensões pareceriam em falta).
    if (!usage || !list) return [];
    return Object.entries(usage)
      .filter(([name]) => isExtensionFunctionName(name) && !functions.has(name))
      .map(([name, u]) => ({ name, usage: u }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [functions, list, usage]);
}
