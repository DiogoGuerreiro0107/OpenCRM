import { check, fits, isExtensionFunctionName } from "./engine";
import { FUNCTIONS, FunctionDef } from "./functions";
import { Node, dependencies, parse } from "./parser";
import { FormulaError, FormulaType, TYPE_LABELS } from "./types";

/**
 * Funções do utilizador (Fase F3a, docs/plano-fase-f-campos-formulas.md): o Administrador escreve-as como fórmulas
 * (`PRECO_COM_IVA(preco; taxa)` = `ARREDONDAR(preco * (1 + taxa); 2)`). O corpo só lê os parâmetros, pelo nome; pode
 * chamar as pré-definidas e outras funções do utilizador, sem recursão. O mesmo código junta-as ao catálogo no servidor
 * e no browser.
 */

export interface UserFunctionParam {
  name: string;
  type: FormulaType;
}

export interface UserFunctionSource {
  name: string;
  params: UserFunctionParam[];
  returns: FormulaType;
  description: string;
  example?: string | null;
  body: string;
}

export const MAX_USER_FUNCTIONS = 200;
export const MAX_PARAMS = 10;
/** Uma função chama outras até esta profundidade (a própria conta como 1). */
export const MAX_NESTING = 8;
export const MAX_DESCRIPTION = 500;
export const MAX_EXAMPLE = 200;
/** Os tipos que um parâmetro ou o resultado podem ter. */
export const USER_TYPES: readonly FormulaType[] = ["text", "number", "date", "boolean", "list", "any"];

const NAME = /^[A-Z][A-Z0-9_]{0,39}$/;
const PARAM = /^[a-z][a-z0-9_]{0,39}$/;
/** Palavras da linguagem que não podem ser nomes. */
export const RESERVED_NAMES: ReadonlySet<string> = new Set(["VERDADEIRO", "FALSO", "VALOR"]);

/** Um erro de uma função: a mensagem e, quando é no corpo, a posição. */
export interface UserFunctionError {
  message: string;
  start?: number;
  end?: number;
}

/**
 * Erros na forma de uma função (nome, parâmetros, tipos, textos), sem olhar para o corpo. Os nomes já vêm normalizados
 * (`normalizeUserFunction`). `base`: as funções pré-definidas (e as das extensões), cujos nomes não se podem usar.
 */
export function userFunctionShapeError(src: UserFunctionSource, base: ReadonlyMap<string, FunctionDef> = FUNCTIONS): string | null {
  if (!NAME.test(src.name)) return "O nome usa letras sem acentos, algarismos e _, começa por uma letra e tem até 40 caracteres";
  if (RESERVED_NAMES.has(src.name)) return `«${src.name}» é uma palavra da linguagem`;
  if (base.has(src.name)) return `Já existe uma função pré-definida ${src.name}`;
  if (!Array.isArray(src.params) || src.params.length > MAX_PARAMS) return `Uma função tem até ${MAX_PARAMS} parâmetros`;
  const seen = new Set<string>();
  for (const p of src.params) {
    if (!p || typeof p.name !== "string" || !PARAM.test(p.name)) {
      return "Os nomes dos parâmetros usam letras sem acentos, algarismos e _, começam por uma letra e têm até 40 caracteres";
    }
    if (RESERVED_NAMES.has(p.name.toUpperCase())) return `«${p.name}» é uma palavra da linguagem`;
    if (seen.has(p.name)) return `O parâmetro «${p.name}» repete-se`;
    seen.add(p.name);
    if (!USER_TYPES.includes(p.type)) return `O parâmetro «${p.name}» tem um tipo desconhecido`;
  }
  if (!USER_TYPES.includes(src.returns)) return "O tipo do resultado é desconhecido";
  if (typeof src.description !== "string" || src.description.trim() === "") return "A descrição é obrigatória";
  if (src.description.length > MAX_DESCRIPTION) return `A descrição tem até ${MAX_DESCRIPTION} caracteres`;
  if (src.example != null && (typeof src.example !== "string" || src.example.length > MAX_EXAMPLE)) return `O exemplo tem até ${MAX_EXAMPLE} caracteres`;
  if (typeof src.body !== "string" || src.body.trim() === "") return "O corpo da função (a fórmula) é obrigatório";
  return null;
}

/** Normaliza o que vem escrito: o nome em maiúsculas, os parâmetros em minúsculas, os textos aparados. */
export function normalizeUserFunction(src: UserFunctionSource): UserFunctionSource {
  return {
    name: typeof src.name === "string" ? src.name.trim().toUpperCase() : src.name,
    params: Array.isArray(src.params) ? src.params.map((p) => ({ name: typeof p?.name === "string" ? p.name.trim().toLowerCase() : p?.name, type: p?.type })) : src.params,
    returns: src.returns,
    description: typeof src.description === "string" ? src.description.trim() : src.description,
    example: typeof src.example === "string" ? src.example.trim() || null : (src.example ?? null),
    body: typeof src.body === "string" ? src.body.trim() : src.body,
  };
}

export interface BuiltUserFunctions {
  /** As funções de `base` com as do utilizador que estão bem. */
  functions: Map<string, FunctionDef>;
  /** As funções do utilizador com erro (ficam fora de `functions`). */
  errors: Map<string, UserFunctionError>;
  /** Com `allowMissing`: as funções do utilizador que chamam (também indiretamente) funções de extensões que não há. */
  unavailable: Map<string, string[]>;
}

const label = (t: FormulaType) => TYPE_LABELS[t];

/**
 * Junta as funções do utilizador a `base`. Verifica cada uma pela ordem das dependências (as que ela chama primeiro),
 * recusa os ciclos (com o caminho) e marca como volátil a que chama HOJE/AGORA, mesmo através de outra.
 */
export function buildUserFunctions(
  sources: readonly UserFunctionSource[],
  base: ReadonlyMap<string, FunctionDef> = FUNCTIONS,
  options: { allowMissing?: boolean } = {},
): BuiltUserFunctions {
  const functions = new Map(base);
  const errors = new Map<string, UserFunctionError>();
  const unavailable = new Map<string, string[]>();
  const parsed = new Map<string, { src: UserFunctionSource; ast: Node; calls: Set<string> }>();

  for (const raw of sources) {
    const src = normalizeUserFunction(raw);
    const shape = userFunctionShapeError(src, base);
    if (shape) {
      errors.set(src.name, { message: shape });
      continue;
    }
    if (parsed.has(src.name)) {
      errors.set(src.name, { message: `A função ${src.name} repete-se` });
      continue;
    }
    try {
      const ast = parse(src.body, { params: src.params.map((p) => p.name) });
      parsed.set(src.name, { src, ast, calls: dependencies(ast).functions });
    } catch (err) {
      if (!(err instanceof FormulaError)) throw err;
      errors.set(src.name, { message: err.message, start: err.start, end: err.end });
    }
  }

  // Ordem das dependências, com os ciclos.
  const state = new Map<string, "visiting" | "done">();
  const order: string[] = [];
  const visit = (name: string, path: string[]): void => {
    const s = state.get(name);
    if (s === "done") return;
    if (s === "visiting") {
      const cycle = [...path.slice(path.indexOf(name)), name];
      for (const n of cycle.slice(0, -1)) errors.set(n, { message: `Chama-se a si própria: ${cycle.join(" → ")}` });
      return;
    }
    state.set(name, "visiting");
    for (const dep of parsed.get(name)!.calls) if (parsed.has(dep)) visit(dep, [...path, name]);
    state.set(name, "done");
    order.push(name);
  };
  for (const name of parsed.keys()) visit(name, []);

  const levels = new Map<string, number>();
  for (const name of order) {
    if (errors.has(name)) continue;
    const { src, ast, calls } = parsed.get(name)!;
    const broken = [...calls].find((c) => errors.has(c));
    if (broken) {
      errors.set(name, { message: `Usa a função ${broken}, que tem um erro` });
      continue;
    }
    const level = 1 + Math.max(0, ...[...calls].map((c) => levels.get(c) ?? 0));
    if (level > MAX_NESTING) {
      errors.set(name, { message: `As funções chamam-se umas às outras em mais de ${MAX_NESTING} níveis` });
      continue;
    }
    try {
      const type = check(ast, { functions, params: new Map(src.params.map((p) => [p.name.toUpperCase(), p.type])), allowMissing: options.allowMissing });
      if (src.returns !== "any" && !fits(type, src.returns)) {
        throw new FormulaError(`A fórmula dá ${label(type)} e a função diz que dá ${label(src.returns)}`, ast.start, ast.end, "type");
      }
    } catch (err) {
      if (!(err instanceof FormulaError)) throw err;
      errors.set(name, { message: err.message, start: err.start, end: err.end });
      continue;
    }
    const uses = new Set<string>();
    for (const c of calls) {
      uses.add(c);
      for (const u of functions.get(c)?.uses ?? []) uses.add(u);
    }
    levels.set(name, level);
    functions.set(name, {
      name,
      category: "Do utilizador",
      params: src.params.map((p) => ({ name: p.name, type: p.type })),
      returns: src.returns,
      description: src.description,
      example: src.example ?? "",
      body: ast,
      uses,
      volatile: [...uses].some((u) => functions.get(u)?.volatile === true),
      impl: () => null,
    });
    const gone = [...uses].filter((u) => isExtensionFunctionName(u) && !functions.has(u));
    if (gone.length > 0) unavailable.set(name, gone);
  }
  return { functions, errors, unavailable };
}
