/** Tipos do motor das fórmulas (Fase F2a, docs/plano-fase-f-campos-formulas.md). */

/** Os tipos dos campos (os mesmos dos campos personalizados e do dicionário). */
export type FieldKind =
  | "TEXT"
  | "TEXTAREA"
  | "NUMBER"
  | "CURRENCY"
  | "DATE"
  | "DATETIME"
  | "BOOLEAN"
  | "SELECT"
  | "MULTISELECT"
  | "EMAIL"
  | "PHONE"
  | "URL";

/** Tipos dos valores numa fórmula. `any` = só se sabe ao avaliar; `empty` = vazio. */
export type FormulaType = "text" | "number" | "date" | "boolean" | "list" | "empty" | "any";

export const TYPE_LABELS: Record<FormulaType, string> = {
  text: "texto",
  number: "número",
  date: "data",
  boolean: "sim/não",
  list: "lista",
  empty: "vazio",
  any: "qualquer",
};

/**
 * Um valor durante a avaliação. As datas são «de relógio»: um `Date` cujos campos UTC são a hora de Lisboa (assim as
 * contas de dias não dependem do fuso nem da mudança da hora). `toEngineValue`/`fromEngineValue` fazem a conversão.
 */
export type Value = null | string | number | boolean | Date | string[];

export const typeOfKind = (kind: FieldKind): FormulaType =>
  kind === "NUMBER" || kind === "CURRENCY" ? "number" :
  kind === "DATE" || kind === "DATETIME" ? "date" :
  kind === "BOOLEAN" ? "boolean" :
  kind === "MULTISELECT" ? "list" : "text";

export function typeOfValue(v: Value): FormulaType {
  if (v === null) return "empty";
  if (typeof v === "string") return "text";
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "boolean";
  if (v instanceof Date) return "date";
  return "list";
}

/** Vazio: nada, texto só com espaços ou lista sem nada (como nas regras do F1). */
export const isEmpty = (v: Value | undefined): boolean =>
  v === null || v === undefined || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);

/** Erro de uma fórmula: de sintaxe, de tipos ou ao avaliar. `start`/`end` são posições no texto da fórmula. */
export class FormulaError extends Error {
  constructor(
    message: string,
    readonly start: number,
    readonly end: number,
    readonly stage: "syntax" | "type" | "eval",
  ) {
    super(message);
    this.name = "FormulaError";
  }
}
