import { Prisma } from "@prisma/client";
import {
  Compiled,
  ConversionError,
  FormulaError,
  FunctionDef,
  TRANSFORM_KEYS,
  Value,
  compile,
  dates,
  dependencies,
  evaluate,
  fromEngineValue,
  pt,
  toEngineValue,
  typeOfKind,
  validationPassed,
  parse,
} from "@opencrm/formulas";
import { formulaFunctions, onFormulaFunctionsChanged } from "../formulas/function-registry";

/**
 * Regras dos campos por tipo (Fase F1, docs/plano-fase-f-campos-formulas.md). Funções puras.
 *
 * - `parseRules` valida as regras que o Administrador grava (por tipo de campo) e devolve-as normalizadas.
 * - `transformValue` aplica as transformações. NUNCA falha: um valor que não cabe num formato fica como veio.
 * - `validateValue` diz porque é que um valor não serve (ou `null`). Quem chama só valida quando o valor muda.
 */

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

/** O que se sabe de um campo para aplicar e validar as regras. */
export interface FieldShape {
  kind: FieldKind;
  label: string;
  /** Obrigatório de base (campos de base como o nome): a regra «obrigatório» está sempre ligada. */
  baseRequired?: boolean;
  /** Comprimento máximo da coluna/validação de base (a regra só pode baixar). */
  maxLength?: number;
  /** Casas decimais da coluna (Decimal); a regra não pode pedir mais. */
  scale?: number;
  /** Como o número se guarda: `int` (sem casas), `float` (Float/personalizados) ou `decimal` (Decimal do Prisma). */
  storage?: "int" | "float" | "decimal";
  /** Opções (listas dos campos personalizados). */
  options?: string[];
}

export const TEXT_CASES = ["TITLE", "COMPANY", "UPPER", "LOWER", "FIRST"] as const;
export const TEXT_FORMATS = ["NIF", "POSTAL_CODE", "IBAN", "PLATE", "MASK"] as const;
export const ROUND_MODES = ["NEAREST", "UP", "DOWN"] as const;
export const PHONE_FORMATS = ["INTERNATIONAL", "DIGITS"] as const;
export const ROUND_MINUTES = [5, 10, 15, 30, 60] as const;

export interface FieldRules {
  required?: boolean;
  default?: string | number | boolean | string[];
  // Texto
  trim?: boolean;
  collapseSpaces?: boolean;
  stripAccents?: boolean;
  case?: (typeof TEXT_CASES)[number] | "SENTENCES";
  format?: (typeof TEXT_FORMATS)[number];
  mask?: string;
  minLength?: number;
  maxLength?: number;
  // Números
  decimals?: number;
  roundMode?: (typeof ROUND_MODES)[number];
  multiple?: number;
  min?: number;
  max?: number;
  // Datas
  notPast?: boolean;
  notFuture?: boolean;
  maxDaysAhead?: number;
  weekdaysOnly?: boolean;
  roundMinutes?: (typeof ROUND_MINUTES)[number];
  // Email
  lowercase?: boolean;
  blockedDomains?: string[];
  // Telefone
  phoneFormat?: (typeof PHONE_FORMATS)[number];
  // URL
  addHttps?: boolean;
  // Seleção múltipla
  maxChoices?: number;
  // Fórmulas (Fase F2a): em alternativa às transformações do modo fácil e ao valor fixo; a validação junta-se.
  transformFormula?: string;
  defaultFormula?: string;
  validateFormula?: string;
  validateMessage?: string;
  // Campo calculado (Fase F2b, só personalizados): não se escreve; junta-se só às transformações do modo fácil.
  computeFormula?: string;
}

/** Os campos que as fórmulas de um campo podem ler (referência → tipo) e a referência do próprio campo. */
export interface RulesFormulaContext {
  fields: ReadonlyMap<string, FieldKind>;
  self?: string;
  /**
   * Campo calculado (Fase F2b): só com isto (campos personalizados). `computed` são os outros calculados que o campo
   * pode ler (referência → campos que eles leem), para recusar os ciclos.
   */
  computable?: { computed: ReadonlyMap<string, ReadonlySet<string>> };
  /** Outro catálogo de funções (Fase F3a: verificar as fórmulas antes de mudar uma função). Sem isto, o que está em uso. */
  functions?: ReadonlyMap<string, FunctionDef>;
  /**
   * Regras gravadas que se releem (Fase F3b): uma função de uma extensão desligada não as deita fora — a fórmula só
   * dá erro ao correr. Sem contexto (só a sintaxe e as funções) é sempre assim.
   */
  allowMissing?: boolean;
}

const FORMULA_KEYS = ["transformFormula", "defaultFormula", "validateFormula", "validateMessage", "computeFormula"] as const;
const MAX_MESSAGE = 200;

export class RulesError extends Error {}

const MAX_MASK = 50;
const MAX_DOMAINS = 50;
const MAX_FLOAT_DECIMALS = 6;
const MAX_DAYS = 3650;
const DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/;

/** As chaves que cada tipo aceita (além de `required` e `default`). */
const KEYS: Record<FieldKind, (keyof FieldRules)[]> = {
  TEXT: ["trim", "collapseSpaces", "stripAccents", "case", "format", "mask", "minLength", "maxLength"],
  TEXTAREA: ["trim", "case", "minLength", "maxLength"],
  NUMBER: ["decimals", "roundMode", "multiple", "min", "max"],
  CURRENCY: ["decimals", "roundMode", "multiple", "min", "max"],
  DATE: ["notPast", "notFuture", "maxDaysAhead", "weekdaysOnly"],
  DATETIME: ["notPast", "notFuture", "maxDaysAhead", "weekdaysOnly", "roundMinutes"],
  BOOLEAN: [],
  SELECT: [],
  MULTISELECT: ["maxChoices"],
  EMAIL: ["trim", "lowercase", "blockedDomains"],
  PHONE: ["phoneFormat"],
  URL: ["trim", "addHttps"],
};

const isNumberKind = (kind: FieldKind) => kind === "NUMBER" || kind === "CURRENCY";
const isDateKind = (kind: FieldKind) => kind === "DATE" || kind === "DATETIME";
const isTextual = (kind: FieldKind) => ["TEXT", "TEXTAREA", "EMAIL", "PHONE", "URL", "SELECT"].includes(kind);

export function isEmptyValue(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === "string" && value.trim() === "") || (Array.isArray(value) && value.length === 0);
}

// ---------------------------------------------------------------------------------------------------------------
// Validar as regras gravadas

const bool = (raw: Record<string, unknown>, key: string) => {
  if (raw[key] === undefined) return undefined;
  if (typeof raw[key] !== "boolean") throw new RulesError(`«${key}» tem de ser sim ou não`);
  return raw[key] ? true : undefined;
};

const int = (raw: Record<string, unknown>, key: string, label: string, min: number, max: number) => {
  const v = raw[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new RulesError(`${label} tem de ser um número inteiro de ${min} a ${max}`);
  return v;
};

const finite = (raw: Record<string, unknown>, key: string, label: string) => {
  const v = raw[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > 1e12) throw new RulesError(`${label} tem de ser um número`);
  return v;
};

const oneOf = <T extends string>(raw: Record<string, unknown>, key: string, label: string, values: readonly T[]) => {
  const v = raw[key];
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || !values.includes(v as T)) throw new RulesError(`${label}: valor desconhecido`);
  return v as T;
};

/** Valida e normaliza as regras de um campo. Lança `RulesError` com a mensagem a mostrar. */
export function parseRules(shape: FieldShape, input: unknown, context?: RulesFormulaContext): FieldRules {
  if (input === null || input === undefined) return {};
  if (typeof input !== "object" || Array.isArray(input)) throw new RulesError("As regras têm de ser um objeto");
  const raw = input as Record<string, unknown>;
  const allowed = new Set<string>(["required", "default", ...KEYS[shape.kind], ...FORMULA_KEYS]);
  const unknown = Object.keys(raw).filter((k) => !allowed.has(k));
  if (unknown.length > 0) throw new RulesError(`Regras que não se aplicam a este tipo de campo: ${unknown.join(", ")}`);

  const rules: FieldRules = {};
  // Obrigatório de base: está sempre ligado, não se grava.
  if (!shape.baseRequired) rules.required = bool(raw, "required");

  // Texto
  if (KEYS[shape.kind].includes("trim")) rules.trim = bool(raw, "trim");
  if (shape.kind === "TEXT") {
    rules.collapseSpaces = bool(raw, "collapseSpaces");
    rules.stripAccents = bool(raw, "stripAccents");
    rules.case = oneOf(raw, "case", "Maiúsculas", TEXT_CASES);
    rules.format = oneOf(raw, "format", "Formato", TEXT_FORMATS);
    if (rules.format === "MASK") {
      const mask = raw.mask;
      if (typeof mask !== "string" || mask.length === 0 || mask.length > MAX_MASK) throw new RulesError(`A máscara tem de ter de 1 a ${MAX_MASK} caracteres`);
      if (!pt.maskUsable(mask)) throw new RulesError("A máscara precisa de pelo menos um 9 (dígito), A (letra) ou # (letra ou dígito)");
      rules.mask = mask;
    } else if (raw.mask !== undefined && raw.mask !== null && raw.mask !== "") {
      throw new RulesError("A máscara só se usa com o formato «máscara»");
    }
  }
  if (shape.kind === "TEXTAREA") rules.case = oneOf(raw, "case", "Maiúsculas", ["SENTENCES"] as const);
  if (shape.kind === "TEXT" || shape.kind === "TEXTAREA") {
    const ceiling = shape.maxLength ?? 100_000;
    rules.minLength = int(raw, "minLength", "O comprimento mínimo", 1, ceiling);
    rules.maxLength = int(raw, "maxLength", "O comprimento máximo", 1, ceiling);
    if (rules.minLength && rules.maxLength && rules.minLength > rules.maxLength) throw new RulesError("O comprimento mínimo é maior do que o máximo");
  }

  // Números
  if (isNumberKind(shape.kind)) {
    const maxDecimals = shape.storage === "int" ? 0 : (shape.scale ?? MAX_FLOAT_DECIMALS);
    rules.decimals = int(raw, "decimals", "As casas decimais", 0, maxDecimals);
    rules.roundMode = oneOf(raw, "roundMode", "Arredondamento", ROUND_MODES);
    rules.multiple = finite(raw, "multiple", "O múltiplo");
    if (rules.multiple !== undefined && rules.multiple <= 0) throw new RulesError("O múltiplo tem de ser maior do que zero");
    if (rules.multiple !== undefined && shape.storage === "int" && !Number.isInteger(rules.multiple)) throw new RulesError("O múltiplo tem de ser inteiro");
    rules.min = finite(raw, "min", "O mínimo");
    rules.max = finite(raw, "max", "O máximo");
    if (rules.min !== undefined && rules.max !== undefined && rules.min > rules.max) throw new RulesError("O mínimo é maior do que o máximo");
  }

  // Datas
  if (isDateKind(shape.kind)) {
    rules.notPast = bool(raw, "notPast");
    rules.notFuture = bool(raw, "notFuture");
    if (rules.notPast && rules.notFuture) throw new RulesError("«Não no passado» e «não no futuro» ao mesmo tempo só deixam hoje: usa um valor fixo");
    rules.maxDaysAhead = int(raw, "maxDaysAhead", "Os dias à frente", 0, MAX_DAYS);
    if (rules.maxDaysAhead !== undefined && rules.notFuture) throw new RulesError("«Até N dias à frente» não faz sentido com «não no futuro»");
    rules.weekdaysOnly = bool(raw, "weekdaysOnly");
    if (shape.kind === "DATETIME") {
      const minutes = raw.roundMinutes;
      if (minutes !== undefined && minutes !== null) {
        if (!ROUND_MINUTES.includes(minutes as (typeof ROUND_MINUTES)[number])) throw new RulesError(`Arredondar a hora: ${ROUND_MINUTES.join(", ")} minutos`);
        rules.roundMinutes = minutes as (typeof ROUND_MINUTES)[number];
      }
    }
  }

  // Email, telefone, URL
  if (shape.kind === "EMAIL") {
    rules.lowercase = bool(raw, "lowercase");
    const domains = raw.blockedDomains;
    if (domains !== undefined && domains !== null) {
      if (!Array.isArray(domains) || domains.length > MAX_DOMAINS) throw new RulesError(`Os domínios recusados são uma lista de até ${MAX_DOMAINS}`);
      const clean = domains.map((d) => (typeof d === "string" ? d.trim().toLowerCase().replace(/^@/, "") : ""));
      const bad = clean.find((d) => !DOMAIN.test(d) || d.length > 253);
      if (bad !== undefined) throw new RulesError(`«${bad}» não é um domínio`);
      const unique = [...new Set(clean)];
      if (unique.length > 0) rules.blockedDomains = unique;
    }
  }
  if (shape.kind === "PHONE") rules.phoneFormat = oneOf(raw, "phoneFormat", "Formato do telefone", PHONE_FORMATS);
  if (shape.kind === "URL") rules.addHttps = bool(raw, "addHttps");
  if (shape.kind === "MULTISELECT") rules.maxChoices = int(raw, "maxChoices", "O máximo de escolhas", 1, Math.max(1, shape.options?.length ?? 1));

  // Fórmulas (Fase F2a).
  parseFormulas(shape, raw, rules, context);

  // Valor por omissão: do tipo do campo, e passa pelas próprias regras.
  if (raw.default !== undefined && raw.default !== null && raw.default !== "") {
    if (shape.baseRequired) throw new RulesError("Um campo obrigatório de base não tem valor por omissão");
    if (rules.defaultFormula) throw new RulesError("O valor por omissão é fixo ou por fórmula: usa um ou outro");
    if (isDateKind(shape.kind)) throw new RulesError("As datas têm valor por omissão por fórmula (ex.: HOJE())");
    const d = raw.default;
    const ok =
      isTextual(shape.kind) ? typeof d === "string" :
      isNumberKind(shape.kind) ? typeof d === "number" && Number.isFinite(d) :
      shape.kind === "BOOLEAN" ? typeof d === "boolean" :
      shape.kind === "MULTISELECT" ? Array.isArray(d) && d.every((x) => typeof x === "string") : false;
    if (!ok) throw new RulesError("O valor por omissão não é do tipo do campo");
    if (shape.kind === "SELECT" && !(shape.options ?? []).includes(d as string)) throw new RulesError("O valor por omissão não é uma das opções");
    if (shape.kind === "MULTISELECT" && (d as string[]).some((x) => !(shape.options ?? []).includes(x))) throw new RulesError("O valor por omissão tem escolhas que não são opções");
    const value = transformValue(shape, rules, d);
    const reason = validateValue(shape, rules, value, new Date());
    if (reason) throw new RulesError(`O valor por omissão ${reason}`);
    rules.default = isNumberKind(shape.kind) ? Number(String(value)) : (value as FieldRules["default"]);
  }

  // Sem chaves vazias: as regras gravadas ficam só com o que está ligado.
  for (const key of Object.keys(rules) as (keyof FieldRules)[]) if (rules[key] === undefined) delete rules[key];
  return rules;
}

// ---------------------------------------------------------------------------------------------------------------
// Fórmulas (Fase F2a)

const compiledCache = new Map<string, Compiled>();
const MAX_CACHE = 1000;
// As funções do utilizador mudaram (Fase F3a): o que estava compilado pode ter outro «volátil» ou deixar de servir.
onFormulaFunctionsChanged(() => compiledCache.clear());

/** A fórmula analisada (só a sintaxe e as funções; os tipos dos campos verificam-se ao gravar as regras). Em cache. */
function compiled(source: string): Compiled {
  let c = compiledCache.get(source);
  if (!c) {
    // O que corre já foi verificado ao gravar: uma função de uma extensão desligada só falha ao correr (Fase F3b).
    c = compile(source, { functions: formulaFunctions(), allowMissing: true });
    if (compiledCache.size >= MAX_CACHE) compiledCache.delete(compiledCache.keys().next().value as string);
    compiledCache.set(source, c);
  }
  return c;
}

const USE_LABELS = { transformFormula: "de transformar", defaultFormula: "do valor por omissão", validateFormula: "de validar", computeFormula: "de calcular" } as const;

function formulaText(raw: Record<string, unknown>, key: keyof typeof USE_LABELS): string | undefined {
  const v = raw[key];
  if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) return undefined;
  if (typeof v !== "string") throw new RulesError(`A fórmula ${USE_LABELS[key]} tem de ser texto`);
  return v.trim();
}

/** Valida as fórmulas das regras: com o contexto, os campos e os tipos; sem ele, a sintaxe e as funções. */
function parseFormulas(shape: FieldShape, raw: Record<string, unknown>, rules: FieldRules, context?: RulesFormulaContext) {
  const wanted = typeOfKind(shape.kind);
  const functions = context?.functions ?? formulaFunctions();
  const allowMissing = !context || context.allowMissing === true;
  const compiledOf = (key: keyof typeof USE_LABELS, source: string, valueKind: FieldKind | null, expect: "boolean" | ReturnType<typeof typeOfKind>) => {
    try {
      return compile(source, { fields: context?.fields, self: context?.self, valueKind, expect, functions, allowMissing });
    } catch (err) {
      if (err instanceof FormulaError) throw new RulesError(`Fórmula ${USE_LABELS[key]}: ${err.message} (na posição ${err.start + 1})`);
      throw err;
    }
  };
  const check = (key: keyof typeof USE_LABELS, source: string, valueKind: FieldKind | null, expect: "boolean" | ReturnType<typeof typeOfKind>) =>
    compiledOf(key, source, valueKind, expect).source;

  const transform = formulaText(raw, "transformFormula");
  if (transform) {
    const easy = TRANSFORM_KEYS.filter((k) => rules[k as keyof FieldRules] !== undefined);
    if (easy.length > 0) throw new RulesError("A fórmula de transformar substitui as transformações do modo fácil: usa uma ou outra");
    rules.transformFormula = check("transformFormula", transform, shape.kind, wanted);
  }

  const def = formulaText(raw, "defaultFormula");
  if (def) {
    if (shape.baseRequired) throw new RulesError("Um campo obrigatório de base não tem valor por omissão");
    rules.defaultFormula = check("defaultFormula", def, null, wanted);
  }

  const compute = formulaText(raw, "computeFormula");
  if (compute) {
    // Sem contexto (regras guardadas relidas) só se verifica a sintaxe; com o de um campo de base, recusa-se.
    if (context && !context.computable) throw new RulesError("Os campos de base não são calculados: para um valor calculado, cria um campo personalizado");
    const others = (Object.keys(raw) as (keyof FieldRules)[]).filter(
      (k) => raw[k] !== undefined && raw[k] !== null && raw[k] !== "" && raw[k] !== false && k !== "computeFormula" && !(TRANSFORM_KEYS as readonly string[]).includes(k),
    );
    if (others.length > 0) {
      throw new RulesError("Um campo calculado não se escreve: junta-se só às transformações do modo fácil (sem obrigatório, valor por omissão, validações nem as outras fórmulas)");
    }
    const c = compiledOf("computeFormula", compute, null, wanted);
    rules.computeFormula = c.source;
    const cycle = context?.computable ? computeCycle(context.self, c.fields, context.computable.computed) : null;
    if (cycle) throw new RulesError(`Fórmula de calcular: lê-se a si própria (${cycle.join(" → ")})`);
  }

  const validate = formulaText(raw, "validateFormula");
  const message = typeof raw.validateMessage === "string" ? raw.validateMessage.trim() : raw.validateMessage;
  if (validate) {
    if (typeof message !== "string" || message === "" || message.length > MAX_MESSAGE) throw new RulesError(`A validação por fórmula precisa da mensagem a mostrar (até ${MAX_MESSAGE} caracteres)`);
    rules.validateFormula = check("validateFormula", validate, shape.kind, "boolean");
    rules.validateMessage = message;
  } else if (message !== undefined && message !== null && message !== "") {
    throw new RulesError("A mensagem só se usa com a validação por fórmula");
  }
}

/**
 * Um ciclo de cálculo: o caminho do campo `self` de volta a ele próprio, passando pelos calculados que lê (ex.: lucro →
 * margem → lucro); `null` se não houver. Sem `self` (campo novo) ninguém o lê ainda: não há ciclo.
 */
export function computeCycle(self: string | undefined, reads: ReadonlySet<string>, computed: ReadonlyMap<string, ReadonlySet<string>>): string[] | null {
  if (!self) return null;
  const seen = new Set<string>();
  const walk = (ref: string, path: string[]): string[] | null => {
    if (ref === self) return [...path, ref];
    if (seen.has(ref)) return null;
    seen.add(ref);
    for (const next of computed.get(ref) ?? []) {
      const found = walk(next, [...path, ref]);
      if (found) return found;
    }
    return null;
  };
  for (const ref of reads) {
    const found = walk(ref, [self]);
    if (found) return found;
  }
  return null;
}

/** Os valores do registo para as fórmulas (referência → valor no formato do motor). */
export type FormulaRecord = ReadonlyMap<string, Value> | ((ref: string) => Value);

/** Um erro ao avaliar uma fórmula, com a mensagem pronta a mostrar («Campo»: erro na fórmula …). */
export class FieldFormulaError extends Error {}

/** Os campos que as fórmulas das regras leem (para saber se é preciso ler o registo guardado). */
export function formulaFields(rules: FieldRules, use: "transform" | "default" | "validate" | "compute"): Set<string> {
  const source =
    use === "transform" ? rules.transformFormula : use === "default" ? rules.defaultFormula : use === "validate" ? rules.validateFormula : rules.computeFormula;
  return source ? compiled(source).fields : new Set();
}

export type FormulaUse = "transform" | "default" | "validate" | "compute";
const USE_KEYS: [FormulaUse, keyof FieldRules][] = [
  ["transform", "transformFormula"],
  ["default", "defaultFormula"],
  ["compute", "computeFormula"],
  ["validate", "validateFormula"],
];

/**
 * As funções que cada fórmula das regras chama (Fase F3a: onde se usa cada função). Lê as regras como estão gravadas e
 * só analisa a sintaxe, por isso não depende do catálogo (uma fórmula que chama uma função que já não existe conta).
 */
export function formulaCalls(rules: unknown): { use: FormulaUse; functions: Set<string> }[] {
  if (!rules || typeof rules !== "object") return [];
  const out: { use: FormulaUse; functions: Set<string> }[] = [];
  for (const [use, key] of USE_KEYS) {
    const source = (rules as Record<string, unknown>)[key];
    if (typeof source !== "string" || source.trim() === "") continue;
    try {
      out.push({ use, functions: dependencies(parse(source)).functions });
    } catch {
      // Uma fórmula que já não se analisa não chama nada.
    }
  }
  return out;
}

/** A fórmula de calcular usa HOJE() ou AGORA(): o valor muda sem se gravar nada (recalcula-se todas as noites). */
export function computeIsVolatile(rules: FieldRules): boolean {
  return Boolean(rules.computeFormula && compiled(rules.computeFormula).volatile);
}

function run(shape: FieldShape, use: keyof typeof USE_LABELS, source: string, value: unknown, record: FormulaRecord, now: Date): Value {
  try {
    return evaluate(compiled(source), {
      value: use === "defaultFormula" || use === "computeFormula" ? undefined : toEngineValue(shape.kind, value),
      fields: record,
      now: clockOf(now),
      functions: formulaFunctions(),
    });
  } catch (err) {
    if (err instanceof FormulaError) throw new FieldFormulaError(`«${shape.label}»: erro na fórmula ${USE_LABELS[use]} — ${err.message}`);
    throw err;
  }
}

/** As fórmulas contam o tempo no relógio de Lisboa. */
const clockOf = (now: Date) => dates.lisbonClock(now);

function toField(shape: FieldShape, use: keyof typeof USE_LABELS, out: Value): unknown {
  try {
    return fromEngineValue(shape.kind, out, { integer: shape.storage === "int" });
  } catch (err) {
    if (err instanceof ConversionError) throw new FieldFormulaError(`«${shape.label}»: erro na fórmula ${USE_LABELS[use]} — ${err.message}`);
    throw err;
  }
}

/**
 * Transforma o valor que se vai gravar: a fórmula de transformar (que lê o registo) ou as transformações do modo
 * fácil. A fórmula pode falhar (lança `FieldFormulaError`); o modo fácil nunca falha.
 */
export function transformWithRules(shape: FieldShape, rules: FieldRules, value: unknown, record: FormulaRecord, now: Date): unknown {
  if (value === null || value === undefined) return value;
  if (!rules.transformFormula) return transformValue(shape, rules, value);
  return toField(shape, "transformFormula", run(shape, "transformFormula", rules.transformFormula, value, record, now));
}

/** O valor por omissão (fixo ou por fórmula); `undefined` se não houver. */
export function defaultWithRules(shape: FieldShape, rules: FieldRules, record: FormulaRecord, now: Date): unknown {
  if (rules.defaultFormula) return toField(shape, "defaultFormula", run(shape, "defaultFormula", rules.defaultFormula, undefined, record, now));
  return rules.default;
}

/**
 * O valor de um campo calculado (Fase F2b): a fórmula, convertida no tipo do campo e passada pelas transformações do
 * modo fácil. Lança `FieldFormulaError` se a fórmula der erro.
 */
export function computeWithRules(shape: FieldShape, rules: FieldRules, record: FormulaRecord, now: Date): unknown {
  if (!rules.computeFormula) return undefined;
  const value = toField(shape, "computeFormula", run(shape, "computeFormula", rules.computeFormula, undefined, record, now));
  return value === null || value === undefined ? value : transformValue(shape, rules, value);
}

/** A validação por fórmula: `null` se passa, senão a mensagem («Campo»: mensagem). */
export function validateWithFormula(shape: FieldShape, rules: FieldRules, value: unknown, record: FormulaRecord, now: Date): string | null {
  if (!rules.validateFormula) return null;
  const out = run(shape, "validateFormula", rules.validateFormula, value, record, now);
  let passed: boolean;
  try {
    passed = validationPassed(out);
  } catch (err) {
    if (err instanceof FormulaError) throw new FieldFormulaError(`«${shape.label}»: erro na fórmula de validar — ${err.message}`);
    throw err;
  }
  return passed ? null : `«${shape.label}»: ${rules.validateMessage ?? "não cumpre a validação"}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Texto

// As transformações portuguesas vivem no motor das fórmulas (Fase F2a): as regras e as funções usam as mesmas.
export const nifValid = pt.nifValid;
export const ibanValid = pt.ibanValid;

function transformText(rules: FieldRules, value: string, kind: FieldKind): string {
  let v = value;
  if (rules.trim) v = v.trim();
  if (rules.collapseSpaces) v = pt.collapseSpaces(v);
  if (rules.stripAccents) v = pt.withoutAccents(v);
  switch (rules.case) {
    case "TITLE":
      v = pt.titleCase(v, false);
      break;
    case "COMPANY":
      v = pt.titleCase(v, true);
      break;
    case "UPPER":
      v = pt.upperCase(v);
      break;
    case "LOWER":
      v = pt.lowerCase(v);
      break;
    case "FIRST":
      v = pt.firstUpper(v);
      break;
    case "SENTENCES":
      if (kind === "TEXTAREA") v = pt.sentences(v);
      break;
  }
  const normalized =
    rules.format === "NIF" ? pt.normalizeNif(v) :
    rules.format === "POSTAL_CODE" ? pt.normalizePostalCode(v) :
    rules.format === "IBAN" ? pt.normalizeIban(v) :
    rules.format === "PLATE" ? pt.normalizePlate(v) :
    rules.format === "MASK" && rules.mask ? pt.normalizeMask(v, rules.mask) : null;
  return normalized ?? v;
}

// ---------------------------------------------------------------------------------------------------------------
// Números, datas, email, telefone, URL

const ROUNDING: Record<(typeof ROUND_MODES)[number], Prisma.Decimal.Rounding> = {
  NEAREST: Prisma.Decimal.ROUND_HALF_UP,
  UP: Prisma.Decimal.ROUND_CEIL,
  DOWN: Prisma.Decimal.ROUND_FLOOR,
};

function toDecimal(value: unknown): Prisma.Decimal | null {
  try {
    if (Prisma.Decimal.isDecimal(value)) return new Prisma.Decimal(value as Prisma.Decimal);
    if (typeof value === "number" && Number.isFinite(value)) return new Prisma.Decimal(value);
    if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim())) return new Prisma.Decimal(value.trim());
  } catch {
    return null;
  }
  return null;
}

function transformNumber(shape: FieldShape, rules: FieldRules, value: unknown): unknown {
  if (rules.decimals === undefined && rules.multiple === undefined) return value;
  const n = toDecimal(value);
  if (!n) return value;
  const mode = ROUNDING[rules.roundMode ?? "NEAREST"];
  let r = n;
  if (rules.multiple !== undefined) r = r.dividedBy(rules.multiple).toDecimalPlaces(0, mode).times(rules.multiple);
  if (rules.decimals !== undefined) r = r.toDecimalPlaces(rules.decimals, mode);
  if (shape.storage === "decimal") return r;
  return r.toNumber();
}

const LISBON = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit" });
/** O dia (AAAA-MM-DD) de um instante em Lisboa. */
export const lisbonDay = (d: Date) => LISBON.format(d);
const DAY_MS = 24 * 60 * 60 * 1000;
const dayNumber = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / DAY_MS;

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "string" && value.trim() !== "") {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function transformDate(shape: FieldShape, rules: FieldRules, value: unknown): unknown {
  if (shape.kind !== "DATETIME" || !rules.roundMinutes) return value;
  const d = toDate(value);
  if (!d) return value;
  const step = rules.roundMinutes * 60_000;
  return new Date(Math.round(d.getTime() / step) * step);
}

function transformPhone(rules: FieldRules, value: string): string {
  return rules.phoneFormat ? pt.formatPhone(value, rules.phoneFormat) : value;
}

/** Aplica as transformações ao valor que se vai gravar. Nunca falha. */
export function transformValue(shape: FieldShape, rules: FieldRules, value: unknown): unknown {
  if (value === null || value === undefined) return value;
  switch (shape.kind) {
    case "TEXT":
    case "TEXTAREA":
      return typeof value === "string" ? transformText(rules, value, shape.kind) : value;
    case "EMAIL": {
      if (typeof value !== "string") return value;
      let v = rules.trim ? value.trim() : value;
      if (rules.lowercase) v = pt.lowerCase(v);
      return v;
    }
    case "PHONE":
      return typeof value === "string" ? transformPhone(rules, value) : value;
    case "URL": {
      if (typeof value !== "string") return value;
      const v = rules.trim ? value.trim() : value;
      return rules.addHttps ? pt.withHttps(v) : v;
    }
    case "NUMBER":
    case "CURRENCY":
      return transformNumber(shape, rules, value);
    case "DATE":
    case "DATETIME":
      return transformDate(shape, rules, value);
    default:
      return value;
  }
}

const FORMAT_LABEL: Record<(typeof TEXT_FORMATS)[number], string> = {
  NIF: "não é um NIF válido",
  POSTAL_CODE: "não é um código postal (0000-000)",
  IBAN: "não é um IBAN válido",
  PLATE: "não é uma matrícula (AA-00-00)",
  MASK: "não segue o formato",
};

/** Porque é que o valor (já transformado) não serve; `null` se serve. */
export function validateValue(shape: FieldShape, rules: FieldRules, value: unknown, now: Date): string | null {
  if (isEmptyValue(value)) return rules.required || shape.baseRequired ? "é obrigatório" : null;

  if ((shape.kind === "TEXT" || shape.kind === "TEXTAREA") && typeof value === "string") {
    const length = [...value].length;
    if (rules.minLength && length < rules.minLength) return `tem no mínimo ${rules.minLength} caracteres`;
    if (rules.maxLength && length > rules.maxLength) return `tem no máximo ${rules.maxLength} caracteres`;
    if (shape.kind === "TEXT" && rules.format) {
      const ok =
        rules.format === "NIF" ? pt.nifValid(value) :
        rules.format === "POSTAL_CODE" ? pt.postalCodeValid(value) :
        rules.format === "IBAN" ? pt.ibanValid(pt.ibanCompact(value)) && pt.normalizeIban(value) === value :
        rules.format === "PLATE" ? pt.plateValid(value) :
        pt.maskValid(value, rules.mask ?? "");
      if (!ok) return rules.format === "MASK" ? `não segue o formato «${rules.mask}»` : FORMAT_LABEL[rules.format];
    }
  }

  if (isNumberKind(shape.kind)) {
    const n = toDecimal(value);
    if (n) {
      if (rules.min !== undefined && n.lessThan(rules.min)) return `tem de ser pelo menos ${String(rules.min).replace(".", ",")}`;
      if (rules.max !== undefined && n.greaterThan(rules.max)) return `tem de ser no máximo ${String(rules.max).replace(".", ",")}`;
    }
  }

  if (isDateKind(shape.kind)) {
    const d = toDate(value);
    if (d) {
      // Data (sem hora): o dia guardado (meia-noite UTC). Data e hora: o dia em Lisboa.
      const day = shape.kind === "DATE" ? d.toISOString().slice(0, 10) : lisbonDay(d);
      const today = lisbonDay(now);
      const ahead = dayNumber(day) - dayNumber(today);
      if (rules.notPast && (shape.kind === "DATE" ? ahead < 0 : d.getTime() < now.getTime() - 5 * 60_000)) return "não pode ser no passado";
      if (rules.notFuture && ahead > 0) return "não pode ser no futuro";
      if (rules.maxDaysAhead !== undefined && ahead > rules.maxDaysAhead) return `tem de ser até ${rules.maxDaysAhead} dias a partir de hoje`;
      if (rules.weekdaysOnly) {
        const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
        if (weekday === 0 || weekday === 6) return "tem de ser num dia útil (segunda a sexta)";
      }
    }
  }

  if (shape.kind === "EMAIL" && typeof value === "string" && rules.blockedDomains?.length) {
    const domain = value.trim().toLowerCase().split("@").pop() ?? "";
    if (rules.blockedDomains.some((d) => domain === d || domain.endsWith(`.${d}`))) return `não pode ser de «${domain}»`;
  }

  if (shape.kind === "PHONE" && typeof value === "string" && rules.phoneFormat) {
    if (!pt.phoneValid(value)) return "não é um telefone válido";
  }

  if (shape.kind === "MULTISELECT" && Array.isArray(value) && rules.maxChoices && value.length > rules.maxChoices) {
    return `tem no máximo ${rules.maxChoices} escolha(s)`;
  }
  return null;
}

/** As regras transformam alguma coisa? (Para «aplicar aos registos existentes».) */
export function hasTransforms(rules: FieldRules): boolean {
  return Boolean(
    rules.transformFormula ||
    rules.trim || rules.collapseSpaces || rules.stripAccents || rules.case || rules.format || rules.decimals !== undefined || rules.multiple !== undefined ||
      rules.roundMinutes || rules.lowercase || rules.phoneFormat || rules.addHttps,
  );
}

/** Igualdade de dois valores de um campo (para «validar só quando muda»). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (isEmptyValue(a) && isEmptyValue(b)) return true;
  const da = toDecimal(a);
  const db = toDecimal(b);
  if (da && db) return da.equals(db);
  const ta = toDate(a);
  const tb = toDate(b);
  if (a instanceof Date || b instanceof Date) return Boolean(ta && tb && ta.getTime() === tb.getTime());
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => x === b[i]);
  return a === b;
}
