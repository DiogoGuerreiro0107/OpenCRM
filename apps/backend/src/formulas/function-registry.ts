import { FUNCTIONS, FunctionDef } from "@opencrm/formulas";

/**
 * O catálogo das funções em uso nas fórmulas (Fase F3a): as pré-definidas, mais as do utilizador (e, no F3b, as dos
 * módulos e das extensões). Um só para todo o processo: as regras dos campos compilam e avaliam sempre com ele. O
 * `FormulaRegistryService` carrega-o no arranque e volta a carregá-lo quando uma função muda.
 */
let current: ReadonlyMap<string, FunctionDef> = FUNCTIONS;
const listeners = new Set<() => void>();

export const formulaFunctions = (): ReadonlyMap<string, FunctionDef> => current;

/** Troca o catálogo e avisa quem guarda fórmulas compiladas (a cache das regras). */
export function setFormulaFunctions(next: ReadonlyMap<string, FunctionDef>) {
  current = next;
  for (const listener of listeners) listener();
}

export function onFormulaFunctionsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
