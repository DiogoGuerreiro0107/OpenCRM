import { Prisma } from "@prisma/client";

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
}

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
export function parseRules(shape: FieldShape, input: unknown): FieldRules {
  if (input === null || input === undefined) return {};
  if (typeof input !== "object" || Array.isArray(input)) throw new RulesError("As regras têm de ser um objeto");
  const raw = input as Record<string, unknown>;
  const allowed = new Set<string>(["required", "default", ...KEYS[shape.kind]]);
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
      if (!/[9A#]/.test(mask)) throw new RulesError("A máscara precisa de pelo menos um 9 (dígito), A (letra) ou # (letra ou dígito)");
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

  // Valor por omissão: do tipo do campo, e passa pelas próprias regras.
  if (raw.default !== undefined && raw.default !== null && raw.default !== "") {
    if (shape.baseRequired) throw new RulesError("Um campo obrigatório de base não tem valor por omissão");
    if (isDateKind(shape.kind)) throw new RulesError("As datas ainda não têm valor por omissão (chega com as fórmulas)");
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
// Texto

/** Partículas dos nomes portugueses: em minúsculas, exceto no início. */
const NAME_PARTICLES = new Set(["de", "da", "do", "das", "dos", "e"]);
const COMPANY_SUFFIXES: Record<string, string> = {
  lda: "Lda.",
  "lda.": "Lda.",
  ldª: "Lda.",
  sa: "S.A.",
  "s.a.": "S.A.",
  "s.a": "S.A.",
  unipessoal: "Unipessoal",
  cia: "Cia.",
  "cia.": "Cia.",
  crl: "CRL",
  "c.r.l.": "CRL",
};

const capitalize = (word: string) => (word ? word.charAt(0).toLocaleUpperCase("pt-PT") + word.slice(1).toLocaleLowerCase("pt-PT") : word);
const letters = (word: string) => word.replace(/[^\p{L}]/gu, "");

/** Uma palavra (sem espaços) em «Iniciais»: as partes ligadas por hífen também levam maiúscula. */
function titleWord(word: string, index: number, company: boolean): string {
  const lower = word.toLocaleLowerCase("pt-PT");
  if (company && COMPANY_SUFFIXES[lower]) return COMPANY_SUFFIXES[lower];
  if (index > 0 && NAME_PARTICLES.has(lower)) return lower;
  // Siglas (só no nome de empresa): até 4 letras, escritas todas em maiúsculas.
  const only = letters(word);
  if (company && only.length >= 2 && only.length <= 4 && only === only.toLocaleUpperCase("pt-PT") && only !== only.toLocaleLowerCase("pt-PT")) return word;
  // «d'Oliveira»: a partícula colada fica em minúsculas (não no início).
  const elided = /^(d)['’](.+)$/i.exec(word);
  if (elided && index > 0) return `d'${titleWord(elided[2], 0, false)}`;
  return word
    .split("-")
    .map((part) => capitalize(part))
    .join("-");
}

function titleCase(text: string, company: boolean): string {
  let index = 0;
  return text
    .split(/(\s+)/)
    .map((piece) => (/^\s+$/.test(piece) || piece === "" ? piece : titleWord(piece, index++, company)))
    .join("");
}

const firstUpper = (text: string) => text.replace(/^(\s*)(\p{L})/u, (_m, space: string, ch: string) => space + ch.toLocaleUpperCase("pt-PT"));
const sentences = (text: string) =>
  text.replace(/(^\s*|[.!?]\s+|\n\s*)(\p{L})/gu, (_m, lead: string, ch: string) => lead + ch.toLocaleUpperCase("pt-PT"));
const withoutAccents = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");

// Formatos portugueses. `normalize*` devolve o valor no formato, ou `null` se não couber (fica como veio).
export function nifValid(nif: string): boolean {
  if (!/^\d{9}$/.test(nif)) return false;
  const sum = [...nif.slice(0, 8)].reduce((acc, d, i) => acc + Number(d) * (9 - i), 0);
  const check = 11 - (sum % 11);
  return (check >= 10 ? 0 : check) === Number(nif[8]);
}
const normalizeNif = (v: string) => {
  const compact = v.replace(/[\s.\-]/g, "").replace(/^PT/i, "");
  return /^\d{9}$/.test(compact) ? compact : null;
};
const normalizePostalCode = (v: string) => {
  const digits = v.replace(/\D/g, "");
  return digits.length === 7 && /^[\d\s\-]+$/.test(v) ? `${digits.slice(0, 4)}-${digits.slice(4)}` : null;
};
const ibanCompact = (v: string) => v.replace(/[\s\-]/g, "").toUpperCase();
export function ibanValid(compact: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact)) return false;
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  const digits = rearranged.replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55));
  let rest = 0;
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}
const normalizeIban = (v: string) => {
  const compact = ibanCompact(v);
  return /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact) ? compact.replace(/(.{4})(?=.)/g, "$1 ") : null;
};
const normalizePlate = (v: string) => {
  const compact = v.replace(/[\s.\-]/g, "").toUpperCase();
  return /^[A-Z0-9]{6}$/.test(compact) ? `${compact.slice(0, 2)}-${compact.slice(2, 4)}-${compact.slice(4)}` : null;
};
const PLATE = /^([A-Z]{2}|\d{2})-([A-Z]{2}|\d{2})-([A-Z]{2}|\d{2})$/;
const plateValid = (v: string) => PLATE.test(v) && /[A-Z]{2}/.test(v) && /\d{2}/.test(v);

const slotFits = (slot: string, ch: string) => (slot === "9" ? /\d/.test(ch) : slot === "A" ? /\p{L}/u.test(ch) : /[\p{L}\d]/u.test(ch));
/** Encaixa os caracteres escritos na máscara; os literais da máscara que vierem escritos consomem-se. */
function normalizeMask(value: string, mask: string): string | null {
  const input = [...value].filter((ch) => /[\p{L}\d]/u.test(ch));
  let i = 0;
  let out = "";
  for (const m of mask) {
    if (m === "9" || m === "A" || m === "#") {
      if (i >= input.length || !slotFits(m, input[i])) return null;
      out += input[i++];
    } else {
      out += m;
      if (/[\p{L}\d]/u.test(m) && i < input.length && input[i].toLocaleUpperCase("pt-PT") === m.toLocaleUpperCase("pt-PT")) i++;
    }
  }
  return i === input.length ? out : null;
}
function maskValid(value: string, mask: string): boolean {
  const chars = [...value];
  const slots = [...mask];
  if (chars.length !== slots.length) return false;
  return slots.every((m, i) => (m === "9" || m === "A" || m === "#" ? slotFits(m, chars[i]) : chars[i] === m));
}

function transformText(rules: FieldRules, value: string, kind: FieldKind): string {
  let v = value;
  if (rules.trim) v = v.trim();
  if (rules.collapseSpaces) v = v.replace(/\s+/g, " ");
  if (rules.stripAccents) v = withoutAccents(v);
  switch (rules.case) {
    case "TITLE":
      v = titleCase(v, false);
      break;
    case "COMPANY":
      v = titleCase(v, true);
      break;
    case "UPPER":
      v = v.toLocaleUpperCase("pt-PT");
      break;
    case "LOWER":
      v = v.toLocaleLowerCase("pt-PT");
      break;
    case "FIRST":
      v = firstUpper(v);
      break;
    case "SENTENCES":
      if (kind === "TEXTAREA") v = sentences(v);
      break;
  }
  const normalized =
    rules.format === "NIF" ? normalizeNif(v) :
    rules.format === "POSTAL_CODE" ? normalizePostalCode(v) :
    rules.format === "IBAN" ? normalizeIban(v) :
    rules.format === "PLATE" ? normalizePlate(v) :
    rules.format === "MASK" && rules.mask ? normalizeMask(v, rules.mask) : null;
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
  if (!rules.phoneFormat) return value;
  const trimmed = value.trim();
  let compact = trimmed.replace(/[\s.\-()/]/g, "");
  if (compact.startsWith("00")) compact = `+${compact.slice(2)}`;
  if (!/^\+?\d+$/.test(compact)) return value;
  if (rules.phoneFormat === "DIGITS") return compact;
  if (/^\d{9}$/.test(compact)) compact = `+351${compact}`;
  const pt = /^\+351(\d{3})(\d{3})(\d{3})$/.exec(compact);
  if (pt) return `+351 ${pt[1]} ${pt[2]} ${pt[3]}`;
  return compact.startsWith("+") ? compact : value;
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
      if (rules.lowercase) v = v.toLowerCase();
      return v;
    }
    case "PHONE":
      return typeof value === "string" ? transformPhone(rules, value) : value;
    case "URL": {
      if (typeof value !== "string") return value;
      const v = rules.trim ? value.trim() : value;
      return rules.addHttps && v !== "" && !/^[a-z][a-z0-9+.\-]*:\/\//i.test(v) ? `https://${v}` : v;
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
        rules.format === "NIF" ? nifValid(value) :
        rules.format === "POSTAL_CODE" ? /^\d{4}-\d{3}$/.test(value) :
        rules.format === "IBAN" ? ibanValid(ibanCompact(value)) && normalizeIban(value) === value :
        rules.format === "PLATE" ? plateValid(value) :
        maskValid(value, rules.mask ?? "");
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
    if (!/^\+?\d{6,15}$/.test(value.replace(/\s/g, ""))) return "não é um telefone válido";
  }

  if (shape.kind === "MULTISELECT" && Array.isArray(value) && rules.maxChoices && value.length > rules.maxChoices) {
    return `tem no máximo ${rules.maxChoices} escolha(s)`;
  }
  return null;
}

/** As regras transformam alguma coisa? (Para «aplicar aos registos existentes».) */
export function hasTransforms(rules: FieldRules): boolean {
  return Boolean(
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
