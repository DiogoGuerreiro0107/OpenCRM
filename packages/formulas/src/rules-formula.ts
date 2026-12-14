import { FieldKind } from "./types";

/**
 * As transformações do modo fácil (regras do F1) escritas como fórmula (Fase F2a): o que «Ver como fórmula» mostra e
 * «Passar a fórmula» grava. Dá o mesmo resultado que as regras (há testes de equivalência no backend).
 */
export interface EasyTransforms {
  trim?: boolean;
  collapseSpaces?: boolean;
  stripAccents?: boolean;
  case?: string;
  format?: string;
  mask?: string;
  decimals?: number;
  roundMode?: string;
  multiple?: number;
  roundMinutes?: number;
  lowercase?: boolean;
  phoneFormat?: string;
  addHttps?: boolean;
}

/** As chaves das regras que transformam (as que «Passar a fórmula» limpa). */
export const TRANSFORM_KEYS = [
  "trim",
  "collapseSpaces",
  "stripAccents",
  "case",
  "format",
  "mask",
  "decimals",
  "roundMode",
  "multiple",
  "roundMinutes",
  "lowercase",
  "phoneFormat",
  "addHttps",
] as const;

const CASE_FN: Record<string, string> = {
  TITLE: "INICIAIS",
  COMPANY: "NOME_EMPRESA",
  UPPER: "MAIUSCULAS",
  LOWER: "MINUSCULAS",
  FIRST: "PRIMEIRA_MAIUSCULA",
};
const FORMAT_FN: Record<string, string> = { NIF: "NIF", POSTAL_CODE: "CODIGO_POSTAL", IBAN: "IBAN", PLATE: "MATRICULA" };
const ROUND_FN: Record<string, string> = { NEAREST: "ARREDONDAR", UP: "ARRED_CIMA", DOWN: "ARRED_BAIXO" };
const MULTIPLE_FN: Record<string, string> = { NEAREST: "ARRED_MULTIPLO", UP: "MULTIPLO_CIMA", DOWN: "MULTIPLO_BAIXO" };

/** Um número numa fórmula (vírgula decimal). */
export const formulaNumber = (n: number) => String(n).replace(".", ",");
/** Um texto numa fórmula (entre aspas, com as aspas dobradas). */
export const formulaText = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** A fórmula equivalente às transformações; `null` se as regras não transformam nada. */
export function rulesToTransformFormula(kind: FieldKind, rules: EasyTransforms): string | null {
  let expr = "VALOR";
  const wrap = (name: string, ...extra: string[]) => {
    expr = `${name}(${[expr, ...extra].join("; ")})`;
  };
  switch (kind) {
    case "TEXT":
      if (rules.trim && rules.collapseSpaces) wrap("APARAR");
      else if (rules.trim) wrap("APARAR_PONTAS");
      else if (rules.collapseSpaces) wrap("JUNTAR_ESPACOS");
      if (rules.stripAccents) wrap("SEM_ACENTOS");
      if (rules.case && CASE_FN[rules.case]) wrap(CASE_FN[rules.case]);
      if (rules.format === "MASK" && rules.mask) wrap("MASCARA", formulaText(rules.mask));
      else if (rules.format && FORMAT_FN[rules.format]) wrap(FORMAT_FN[rules.format]);
      break;
    case "TEXTAREA":
      if (rules.trim) wrap("APARAR_PONTAS");
      if (rules.case === "SENTENCES") wrap("FRASES");
      break;
    case "EMAIL":
      if (rules.trim) wrap("APARAR_PONTAS");
      if (rules.lowercase) wrap("MINUSCULAS");
      break;
    case "PHONE":
      if (rules.phoneFormat === "INTERNATIONAL") wrap("TELEFONE_PT");
      else if (rules.phoneFormat === "DIGITS") wrap("TELEFONE_DIGITOS");
      break;
    case "URL":
      if (rules.trim) wrap("APARAR_PONTAS");
      if (rules.addHttps) wrap("URL");
      break;
    case "NUMBER":
    case "CURRENCY": {
      const mode = rules.roundMode ?? "NEAREST";
      if (rules.multiple !== undefined) wrap(MULTIPLE_FN[mode], formulaNumber(rules.multiple));
      if (rules.decimals !== undefined) wrap(ROUND_FN[mode], formulaNumber(rules.decimals));
      break;
    }
    case "DATETIME":
      if (rules.roundMinutes) wrap("ARRED_HORA", formulaNumber(rules.roundMinutes));
      break;
  }
  return expr === "VALOR" ? null : expr;
}
