import { CallContext, FunctionDef } from "./functions";
import { FormulaType, Value } from "./types";
import { MAX_DESCRIPTION, MAX_EXAMPLE, MAX_PARAMS, RESERVED_NAMES, USER_TYPES } from "./user-functions";

/**
 * Funções em código (Fase F3b, docs/plano-fase-f-campos-formulas.md): registadas por uma extensão instalada no
 * `activate` (`ctx.formulas.register`). Puras e síncronas; correm só no servidor. O nome completo leva o id da
 * extensão (`OLA_MUNDO.SAUDAR`). O browser recebe só a assinatura e a documentação.
 */

export interface CodeFunctionParam {
  name: string;
  type: FormulaType;
  /** Só no fim. */
  optional?: boolean;
}

/** O que se mostra e se usa para verificar: tudo menos o código. */
export interface CodeFunctionSignature {
  /** O nome completo (`OLA_MUNDO.SAUDAR`). */
  name: string;
  params: CodeFunctionParam[];
  returns: FormulaType;
  description: string;
  example: string | null;
  volatile: boolean;
  /** O id da extensão. */
  source: string;
  /** O nome da extensão. */
  sourceLabel: string;
}

export const MAX_CODE_FUNCTIONS = 50;

const NAME = /^[A-Z][A-Z0-9_]{0,39}$/;
const PARAM = /^[a-z][a-z0-9_]{0,39}$/;

/** O prefixo das funções de uma extensão: o id em maiúsculas, com `_` em vez de `-` (`ola-mundo` → `OLA_MUNDO`). */
export const codeFunctionPrefix = (extensionId: string) => extensionId.toUpperCase().replace(/-/g, "_");

/**
 * Valida o que uma extensão passa a `register` e devolve a assinatura (com o nome completo) ou lança `Error` com a
 * razão. `fn` tem de ser uma função; o resto, como nas funções do utilizador.
 */
export function codeFunctionSignature(input: unknown, source: string, sourceLabel: string): CodeFunctionSignature {
  if (typeof input !== "object" || input === null) throw new Error("register precisa de um objeto { name, params, returns, description, fn }");
  const raw = input as Record<string, unknown>;
  const short = typeof raw.name === "string" ? raw.name.trim().toUpperCase() : "";
  const where = short ? `${short}: ` : "";
  if (!NAME.test(short)) throw new Error("O nome usa letras sem acentos, algarismos e _, começa por uma letra e tem até 40 caracteres");
  if (RESERVED_NAMES.has(short)) throw new Error(`«${short}» é uma palavra da linguagem`);
  if (typeof raw.fn !== "function") throw new Error(`${where}falta fn (a função que calcula)`);
  const params = raw.params ?? [];
  if (!Array.isArray(params) || params.length > MAX_PARAMS) throw new Error(`${where}uma função tem até ${MAX_PARAMS} parâmetros`);
  const seen = new Set<string>();
  let optional = false;
  const out: CodeFunctionParam[] = [];
  for (const p of params as unknown[]) {
    const param = (typeof p === "object" && p !== null ? p : {}) as Record<string, unknown>;
    const name = typeof param.name === "string" ? param.name.trim().toLowerCase() : "";
    if (!PARAM.test(name)) throw new Error(`${where}os nomes dos parâmetros usam letras sem acentos, algarismos e _, começam por uma letra e têm até 40 caracteres`);
    if (seen.has(name)) throw new Error(`${where}o parâmetro «${name}» repete-se`);
    seen.add(name);
    if (!USER_TYPES.includes(param.type as FormulaType)) throw new Error(`${where}o parâmetro «${name}» tem um tipo desconhecido (${USER_TYPES.join(", ")})`);
    if (param.optional !== undefined && typeof param.optional !== "boolean") throw new Error(`${where}optional é sim/não`);
    if (optional && !param.optional) throw new Error(`${where}os parâmetros opcionais ficam no fim`);
    optional = optional || param.optional === true;
    out.push({ name, type: param.type as FormulaType, ...(param.optional ? { optional: true } : {}) });
  }
  if (!USER_TYPES.includes(raw.returns as FormulaType)) throw new Error(`${where}o tipo do resultado é desconhecido (${USER_TYPES.join(", ")})`);
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  if (!description) throw new Error(`${where}a descrição é obrigatória`);
  if (description.length > MAX_DESCRIPTION) throw new Error(`${where}a descrição tem até ${MAX_DESCRIPTION} caracteres`);
  if (raw.example != null && (typeof raw.example !== "string" || raw.example.length > MAX_EXAMPLE)) throw new Error(`${where}o exemplo é texto até ${MAX_EXAMPLE} caracteres`);
  if (raw.volatile !== undefined && typeof raw.volatile !== "boolean") throw new Error(`${where}volatile é sim/não`);
  return {
    name: `${codeFunctionPrefix(source)}.${short}`,
    params: out,
    returns: raw.returns as FormulaType,
    description,
    example: typeof raw.example === "string" && raw.example.trim() ? raw.example.trim() : null,
    volatile: raw.volatile === true,
    source,
    sourceLabel,
  };
}

/** A função no catálogo. No browser, `impl` não corre (a avaliação é no servidor). */
export function codeFunctionDef(sig: CodeFunctionSignature, impl: (args: Value[], ctx: CallContext) => Value): FunctionDef {
  return {
    name: sig.name,
    category: "Extensões",
    params: sig.params.map((p) => ({ name: p.name, type: p.type, ...(p.optional ? { optional: true } : {}) })),
    returns: sig.returns,
    description: sig.description,
    example: sig.example ?? "",
    volatile: sig.volatile,
    source: sig.source,
    sourceLabel: sig.sourceLabel,
    impl,
  };
}
