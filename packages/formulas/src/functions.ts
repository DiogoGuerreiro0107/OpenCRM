import { FormulaType, Value, isEmpty } from "./types";
import type { Node } from "./parser";
import * as pt from "./pt";
import * as dates from "./dates";
import { RoundMode, formatNumber, parseNumber, round15, roundTo, roundToMultiple } from "./numbers";

/**
 * Catálogo das funções pré-definidas (Fase F2a). Cada função tem a documentação que o editor mostra (autocompletar e
 * ajuda) e a implementação. Funções puras e síncronas; `ctx.now` é a hora de relógio de Lisboa.
 */

export type Category = "Texto" | "Números" | "Datas" | "Lógica" | "Conversão" | "Portugal" | "Do utilizador" | "Extensões";

export interface Param {
  name: string;
  type: FormulaType;
  optional?: boolean;
  /** Repete-se (o último parâmetro). */
  variadic?: boolean;
}

export interface CallContext {
  /** Agora, em hora de relógio de Lisboa. */
  now: Date;
  fail(message: string): never;
}

/** Argumento de uma função preguiçosa: só se avalia se for preciso. */
export type Thunk = () => Value;

export interface FunctionDef {
  name: string;
  category: Category;
  params: Param[];
  /** Tipo do resultado; uma função recebe os tipos dos argumentos (ex.: SE devolve o tipo dos ramos). */
  returns: FormulaType | ((args: FormulaType[]) => FormulaType);
  description: string;
  example: string;
  /** Argumentos avaliados só quando a função os pede (SE, E, OU, SE_VAZIO, SE_ERRO, ESCOLHER). */
  lazy?: boolean;
  /** O resultado depende do momento em que corre (HOJE, AGORA): um campo calculado com ela muda sem se gravar nada. */
  volatile?: boolean;
  /** Verificação extra do número de argumentos (ex.: DATA aceita 1 ou 3). */
  arity?: (count: number) => string | null;
  /** Função do utilizador (Fase F3a): o corpo, que lê os parâmetros pelo nome. O intérprete corre-o (não usa `impl`). */
  body?: Node;
  /** Função do utilizador: as funções que chama, direta ou indiretamente. */
  uses?: ReadonlySet<string>;
  /** Função de uma extensão (Fase F3b): o id e o nome da extensão. */
  source?: string;
  sourceLabel?: string;
  impl(args: Value[], ctx: CallContext): Value;
  implLazy?(args: Thunk[], ctx: CallContext): Value;
}

export const MAX_TEXT = 10_000;
const MAX_DAYS_STEP = 10_000;

// ---------------------------------------------------------------------------------------------------------------
// Conversões dos argumentos

/** Texto de um valor: números com vírgula, sim/não, datas dd/mm/aaaa (e hh:mm se tiverem hora), listas com vírgulas. */
export function toText(v: Value): string {
  if (v === null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return formatNumber(v);
  if (typeof v === "boolean") return v ? "Sim" : "Não";
  if (v instanceof Date) return formatDate(v, dates.hasTime(v) ? "dd/mm/aaaa hh:mm" : "dd/mm/aaaa");
  return v.join(", ");
}

const typeName = (v: Value) =>
  v === null ? "vazio" : typeof v === "string" ? `o texto «${v.length > 30 ? `${v.slice(0, 30)}…` : v}»` : typeof v === "number" ? "um número" : typeof v === "boolean" ? "sim/não" : v instanceof Date ? "uma data" : "uma lista";

export function toNumber(v: Value, ctx: CallContext, what = "um número"): number {
  if (v === null) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "string") return ctx.fail(`esperava ${what} e recebeu ${typeName(v)} (para converter, usa NUMERO)`);
  return ctx.fail(`esperava ${what} e recebeu ${typeName(v)}`);
}
function toDate(v: Value, ctx: CallContext): Date | null {
  if (v === null || (typeof v === "string" && v.trim() === "")) return null;
  if (v instanceof Date) return v;
  if (typeof v === "string") return ctx.fail(`esperava uma data e recebeu ${typeName(v)} (para converter, usa DATA)`);
  return ctx.fail(`esperava uma data e recebeu ${typeName(v)}`);
}
export function toBoolean(v: Value, ctx: CallContext): boolean {
  if (v === null) return false;
  if (typeof v === "boolean") return v;
  return ctx.fail(`esperava sim/não (VERDADEIRO ou FALSO) e recebeu ${typeName(v)}`);
}
const int = (v: Value, ctx: CallContext, what: string, min: number, max: number) => {
  const n = toNumber(v, ctx);
  if (!Number.isInteger(n) || n < min || n > max) ctx.fail(`${what} tem de ser um número inteiro de ${min} a ${max}`);
  return n;
};
const text = (v: Value) => toText(v);
const limited = (s: string, ctx: CallContext) => (s.length > MAX_TEXT ? ctx.fail(`o texto passa de ${MAX_TEXT} caracteres`) : s);

// ---------------------------------------------------------------------------------------------------------------
// Datas em texto

const pad = (n: number, size = 2) => String(n).padStart(size, "0");

/** Formata uma data: dd, d, mm, m, aaaa, aa, hh, mm (depois de hh: minutos), ss. */
export function formatDate(d: Date, format: string): string {
  let out = "";
  let afterHour = false;
  for (let i = 0; i < format.length; ) {
    const rest = format.slice(i).toLowerCase();
    const take = (token: string, value: string) => {
      out += value;
      i += token.length;
    };
    if (rest.startsWith("aaaa")) take("aaaa", pad(d.getUTCFullYear(), 4));
    else if (rest.startsWith("aa")) take("aa", pad(d.getUTCFullYear() % 100));
    else if (rest.startsWith("dd")) take("dd", pad(d.getUTCDate()));
    else if (rest.startsWith("d")) take("d", String(d.getUTCDate()));
    else if (rest.startsWith("hh")) {
      take("hh", pad(d.getUTCHours()));
      afterHour = true;
      continue;
    } else if (rest.startsWith("mm")) take("mm", afterHour ? pad(d.getUTCMinutes()) : pad(d.getUTCMonth() + 1));
    else if (rest.startsWith("m")) take("m", afterHour ? String(d.getUTCMinutes()) : String(d.getUTCMonth() + 1));
    else if (rest.startsWith("ss")) take("ss", pad(d.getUTCSeconds()));
    else {
      out += format[i++];
      continue;
    }
    afterHour = false; // «mm» só é minutos logo a seguir a «hh» (com separadores pelo meio)
  }
  return out;
}

/** Lê uma data escrita: dd/mm/aaaa, dd-mm-aaaa ou aaaa-mm-dd, com hh:mm opcional (ou um ISO completo). */
export function parseDate(input: string): Date | null {
  const t = input.trim();
  let m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(t);
  if (m) return build(Number(m[3]), Number(m[2]), Number(m[1]), Number(m[4] ?? 0), Number(m[5] ?? 0));
  m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(t);
  if (m) return build(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0));
  return null;
}
function build(y: number, mo: number, d: number, h: number, mi: number): Date | null {
  const out = new Date(Date.UTC(y, mo - 1, d, h, mi));
  if (out.getUTCFullYear() !== y || out.getUTCMonth() !== mo - 1 || out.getUTCDate() !== d || h > 23 || mi > 59) return null;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Tipos do resultado

/** O tipo comum de vários ramos (SE, SE_VAZIO…): vazio junta-se a qualquer; tipos diferentes = «qualquer». */
export function unify(types: FormulaType[]): FormulaType {
  const known = types.filter((t) => t !== "empty");
  if (known.length === 0) return "empty";
  if (known.includes("any")) return "any";
  return known.every((t) => t === known[0]) ? known[0] : "any";
}

// ---------------------------------------------------------------------------------------------------------------
// O catálogo

const t = (name: string, optional = false): Param => ({ name, type: "text", optional });
const n = (name: string, optional = false): Param => ({ name, type: "number", optional });
const d = (name: string, optional = false): Param => ({ name, type: "date", optional });
const b = (name: string, optional = false): Param => ({ name, type: "boolean", optional });
const a = (name: string, optional = false): Param => ({ name, type: "any", optional });
const many = (p: Param): Param => ({ ...p, variadic: true });

type Def = Omit<FunctionDef, "impl"> & { impl?: FunctionDef["impl"] };
const defs: Def[] = [];
const fn = (def: Def) => defs.push(def);

// Texto
const textFn = (name: string, description: string, example: string, f: (s: string) => string, category: Category = "Texto") =>
  fn({ name, category, params: [t("texto")], returns: "text", description, example, impl: ([v]) => f(text(v)) });

textFn("MAIUSCULAS", "Passa o texto a maiúsculas.", 'MAIUSCULAS("lisboa") → "LISBOA"', pt.upperCase);
textFn("MINUSCULAS", "Passa o texto a minúsculas.", 'MINUSCULAS("LISBOA") → "lisboa"', pt.lowerCase);
textFn("INICIAIS", "Iniciais em maiúsculas; «de, da, do, das, dos, e» ficam em minúsculas.", 'INICIAIS("MARIA DA SILVA") → "Maria da Silva"', (s) => pt.titleCase(s, false));
textFn("NOME_EMPRESA", "Como INICIAIS, mas «Lda.», «S.A.», «Unipessoal» e as siglas escrevem-se sempre assim.", 'NOME_EMPRESA("acme lda") → "Acme Lda."', (s) => pt.titleCase(s, true));
textFn("PRIMEIRA_MAIUSCULA", "Só a primeira letra em maiúscula; o resto fica como está.", 'PRIMEIRA_MAIUSCULA("olá Mundo") → "Olá Mundo"', pt.firstUpper);
textFn("FRASES", "A primeira letra de cada frase em maiúscula.", 'FRASES("olá. tudo bem?") → "Olá. Tudo bem?"', pt.sentences);
textFn("APARAR", "Tira os espaços do início e do fim e junta os seguidos num só.", 'APARAR("  a   b ") → "a b"', (s) => pt.collapseSpaces(s.trim()));
textFn("APARAR_PONTAS", "Tira só os espaços do início e do fim.", 'APARAR_PONTAS("  a   b ") → "a   b"', (s) => s.trim());
textFn("JUNTAR_ESPACOS", "Junta os espaços seguidos (e mudanças de linha) num só espaço.", 'JUNTAR_ESPACOS("a   b") → "a b"', pt.collapseSpaces);
textFn("SEM_ACENTOS", "Tira os acentos e a cedilha.", 'SEM_ACENTOS("Conceição") → "Conceicao"', pt.withoutAccents);
fn({
  name: "ESQUERDA",
  category: "Texto",
  params: [t("texto"), n("quantos", true)],
  returns: "text",
  description: "Os primeiros caracteres do texto (1 se não disser quantos).",
  example: 'ESQUERDA("Lisboa"; 3) → "Lis"',
  impl: ([v, k], ctx) => [...text(v)].slice(0, int(k ?? 1, ctx, "Quantos", 0, MAX_TEXT)).join(""),
});
fn({
  name: "DIREITA",
  category: "Texto",
  params: [t("texto"), n("quantos", true)],
  returns: "text",
  description: "Os últimos caracteres do texto (1 se não disser quantos).",
  example: 'DIREITA("Lisboa"; 3) → "boa"',
  impl: ([v, k], ctx) => {
    const chars = [...text(v)];
    const count = int(k ?? 1, ctx, "Quantos", 0, MAX_TEXT);
    return count === 0 ? "" : chars.slice(-count).join("");
  },
});
fn({
  name: "SEG_TEXTO",
  category: "Texto",
  params: [t("texto"), n("início"), n("quantos")],
  returns: "text",
  description: "Um pedaço do texto, a começar na posição «início» (a primeira é 1).",
  example: 'SEG_TEXTO("Lisboa"; 2; 3) → "isb"',
  impl: ([v, s, k], ctx) => {
    const start = int(s, ctx, "O início", 1, MAX_TEXT);
    return [...text(v)].slice(start - 1, start - 1 + int(k, ctx, "Quantos", 0, MAX_TEXT)).join("");
  },
});
fn({
  name: "TAMANHO",
  category: "Texto",
  params: [a("texto_ou_lista")],
  returns: "number",
  description: "Quantos caracteres tem o texto, ou quantas escolhas tem a lista.",
  example: 'TAMANHO("Lisboa") → 6',
  impl: ([v]) => (Array.isArray(v) ? v.length : [...text(v)].length),
});
fn({
  name: "SUBSTITUIR",
  category: "Texto",
  params: [t("texto"), t("procurar"), t("por")],
  returns: "text",
  description: "Troca todas as ocorrências de um texto por outro (distingue maiúsculas).",
  example: 'SUBSTITUIR("a-b-c"; "-"; "/") → "a/b/c"',
  impl: ([v, find, by], ctx) => {
    const f = text(find);
    return f === "" ? text(v) : limited(text(v).split(f).join(text(by)), ctx);
  },
});
const fold = (s: string) => pt.withoutAccents(s).toLocaleLowerCase("pt-PT");
fn({
  name: "CONTEM",
  category: "Texto",
  params: [a("texto_ou_lista"), t("procurar")],
  returns: "boolean",
  description: "Se o texto contém outro (sem distinguir maiúsculas nem acentos), ou se a lista tem essa escolha.",
  example: 'CONTEM("Gráfica de Lisboa"; "lisboa") → VERDADEIRO',
  impl: ([v, find]) => (Array.isArray(v) ? v.some((x) => fold(x) === fold(text(find))) : fold(text(v)).includes(fold(text(find)))),
});
fn({
  name: "COMECA_POR",
  category: "Texto",
  params: [t("texto"), t("início")],
  returns: "boolean",
  description: "Se o texto começa por outro (sem distinguir maiúsculas nem acentos).",
  example: 'COMECA_POR("PT123"; "pt") → VERDADEIRO',
  impl: ([v, s]) => fold(text(v)).startsWith(fold(text(s))),
});
fn({
  name: "JUNTAR",
  category: "Texto",
  params: [t("separador"), many(a("valor"))],
  returns: "text",
  description: "Junta os valores com o separador; os vazios ficam de fora e as listas entram escolha a escolha.",
  example: 'JUNTAR(", "; {morada}; {codigo_postal}; {localidade})',
  impl: ([sep, ...values], ctx) => limited(values.flatMap((v) => (Array.isArray(v) ? v : [v])).filter((v) => !isEmpty(v)).map((v) => toText(v)).join(text(sep)), ctx),
});
fn({
  name: "MASCARA",
  category: "Texto",
  params: [t("texto"), t("máscara")],
  returns: "text",
  description: "Encaixa o texto numa máscara: 9 = algarismo, A = letra, # = letra ou algarismo; o resto escreve-se como está. Se não couber, fica como veio.",
  example: 'MASCARA("AB123"; "AA-999") → "AB-123"',
  impl: ([v, m], ctx) => {
    if (!pt.maskUsable(text(m))) ctx.fail("a máscara precisa de pelo menos um 9, A ou #");
    return pt.normalizeMask(text(v), text(m)) ?? text(v);
  },
});
fn({
  name: "MASCARA_VALIDA",
  category: "Texto",
  params: [t("texto"), t("máscara")],
  returns: "boolean",
  description: "Se o texto cabe na máscara (ver MASCARA).",
  example: 'MASCARA_VALIDA("AB-123"; "AA-999") → VERDADEIRO',
  impl: ([v, m], ctx) => {
    if (!pt.maskUsable(text(m))) ctx.fail("a máscara precisa de pelo menos um 9, A ou #");
    const out = pt.normalizeMask(text(v), text(m));
    return out !== null && pt.maskValid(out, text(m));
  },
});
fn({
  name: "EMAIL_VALIDO",
  category: "Texto",
  params: [t("email")],
  returns: "boolean",
  description: "Se o texto tem a forma de um email (nome@dominio.pt).",
  example: 'EMAIL_VALIDO("geral@empresa.pt") → VERDADEIRO',
  impl: ([v]) => pt.emailValid(text(v)),
});
textFn("URL", "Acrescenta https:// a um endereço que não diga o protocolo.", 'URL("empresa.pt") → "https://empresa.pt"', pt.withHttps);

// Portugal
const normalizeOr = (f: (s: string) => string | null) => (s: string) => f(s) ?? s;
textFn("NIF", "Escreve o NIF só com os 9 algarismos (tira espaços, pontos e o «PT»). Se não forem 9 algarismos, fica como veio.", 'NIF("PT 123 456 789") → "123456789"', normalizeOr(pt.normalizeNif), "Portugal");
fn({
  name: "NIF_VALIDO",
  category: "Portugal",
  params: [t("nif")],
  returns: "boolean",
  description: "Se é um NIF português válido (confere o algarismo de controlo; aceita espaços e o «PT»).",
  example: 'NIF_VALIDO({nif})',
  impl: ([v]) => pt.nifValid(pt.normalizeNif(text(v)) ?? ""),
});
textFn("CODIGO_POSTAL", "Escreve o código postal como 0000-000. Se não tiver 7 algarismos, fica como veio.", 'CODIGO_POSTAL("1000 001") → "1000-001"', normalizeOr(pt.normalizePostalCode), "Portugal");
fn({
  name: "CODIGO_POSTAL_VALIDO",
  category: "Portugal",
  params: [t("código")],
  returns: "boolean",
  description: "Se é (ou passa a ser, formatado) um código postal 0000-000.",
  example: 'CODIGO_POSTAL_VALIDO("1000-001") → VERDADEIRO',
  impl: ([v]) => pt.postalCodeValid(pt.normalizePostalCode(text(v)) ?? text(v)),
});
textFn("IBAN", "Escreve o IBAN em maiúsculas, em grupos de 4. Se não tiver a forma de um IBAN, fica como veio.", 'IBAN("pt50000201231234567890154") → "PT50 0002 0123 1234 5678 9015 4"', normalizeOr(pt.normalizeIban), "Portugal");
fn({
  name: "IBAN_VALIDO",
  category: "Portugal",
  params: [t("iban")],
  returns: "boolean",
  description: "Se é um IBAN válido (confere os algarismos de controlo).",
  example: 'IBAN_VALIDO("PT50 0002 0123 1234 5678 9015 4") → VERDADEIRO',
  impl: ([v]) => pt.ibanValid(pt.ibanCompact(text(v))),
});
textFn("MATRICULA", "Escreve a matrícula como AA-00-00. Se não tiver 6 letras e algarismos, fica como veio.", 'MATRICULA("aa00bb") → "AA-00-BB"', normalizeOr(pt.normalizePlate), "Portugal");
fn({
  name: "MATRICULA_VALIDA",
  category: "Portugal",
  params: [t("matrícula")],
  returns: "boolean",
  description: "Se é (ou passa a ser, formatada) uma matrícula portuguesa.",
  example: 'MATRICULA_VALIDA("AA-00-BB") → VERDADEIRO',
  impl: ([v]) => pt.plateValid(pt.normalizePlate(text(v)) ?? text(v)),
});
textFn("TELEFONE_PT", "Escreve o telefone no formato internacional, com +351 se não tiver indicativo. Se não for um número, fica como veio.", 'TELEFONE_PT("912345678") → "+351 912 345 678"', (s) => pt.formatPhone(s, "INTERNATIONAL"), "Portugal");
textFn("TELEFONE_DIGITOS", "Deixa o telefone só com os algarismos (e o + do indicativo).", 'TELEFONE_DIGITOS("912 345 678") → "912345678"', (s) => pt.formatPhone(s, "DIGITS"), "Portugal");

// Números
const roundFn = (name: string, mode: RoundMode, description: string, example: string) =>
  fn({
    name,
    category: "Números",
    params: [n("número"), n("casas", true)],
    returns: "number",
    description,
    example,
    impl: ([x, places], ctx) => roundTo(toNumber(x, ctx), int(places ?? 0, ctx, "As casas", -15, 15), mode),
  });
roundFn("ARREDONDAR", "NEAREST", "Arredonda às casas decimais (0 se não disser); os empates para longe do zero.", "ARREDONDAR(2,345; 2) → 2,35");
roundFn("ARRED_CIMA", "UP", "Arredonda para cima (para o maior) às casas decimais.", "ARRED_CIMA(2,341; 2) → 2,35");
roundFn("ARRED_BAIXO", "DOWN", "Arredonda para baixo (para o menor) às casas decimais.", "ARRED_BAIXO(2,349; 2) → 2,34");
const multipleFn = (name: string, mode: RoundMode, description: string, example: string) =>
  fn({
    name,
    category: "Números",
    params: [n("número"), n("múltiplo")],
    returns: "number",
    description,
    example,
    impl: ([x, m], ctx) => {
      const multiple = toNumber(m, ctx);
      if (!(multiple > 0)) ctx.fail("o múltiplo tem de ser maior do que zero");
      return roundToMultiple(toNumber(x, ctx), multiple, mode);
    },
  });
multipleFn("ARRED_MULTIPLO", "NEAREST", "Arredonda ao múltiplo mais próximo.", "ARRED_MULTIPLO(1234; 100) → 1200");
multipleFn("MULTIPLO_CIMA", "UP", "Arredonda para cima, ao múltiplo.", "MULTIPLO_CIMA(1,21; 0,05) → 1,25");
multipleFn("MULTIPLO_BAIXO", "DOWN", "Arredonda para baixo, ao múltiplo.", "MULTIPLO_BAIXO(1234; 100) → 1200");
fn({ name: "ABS", category: "Números", params: [n("número")], returns: "number", description: "O número sem sinal.", example: "ABS(-5) → 5", impl: ([x], ctx) => Math.abs(toNumber(x, ctx)) });
const numbersOf = (values: Value[], ctx: CallContext) =>
  values.flatMap((v) => (Array.isArray(v) ? v.map((x) => x as Value) : [v])).filter((v) => v !== null).map((v) => toNumber(v, ctx));
fn({
  name: "MIN",
  category: "Números",
  params: [many(n("número"))],
  returns: "number",
  description: "O menor dos números (os vazios não contam).",
  example: "MIN(3; 1; 2) → 1",
  impl: (values, ctx) => {
    const list = numbersOf(values, ctx);
    return list.length === 0 ? null : Math.min(...list);
  },
});
fn({
  name: "MAX",
  category: "Números",
  params: [many(n("número"))],
  returns: "number",
  description: "O maior dos números (os vazios não contam).",
  example: "MAX(3; 1; 2) → 3",
  impl: (values, ctx) => {
    const list = numbersOf(values, ctx);
    return list.length === 0 ? null : Math.max(...list);
  },
});
fn({
  name: "SOMA",
  category: "Números",
  params: [many(n("número"))],
  returns: "number",
  description: "A soma dos números (os vazios contam como 0).",
  example: "SOMA({valor}; {portes})",
  impl: (values, ctx) => round15(numbersOf(values, ctx).reduce((s, x) => s + x, 0)),
});
fn({
  name: "MEDIA",
  category: "Números",
  params: [many(n("número"))],
  returns: "number",
  description: "A média dos números (os vazios não contam).",
  example: "MEDIA(2; 4) → 3",
  impl: (values, ctx) => {
    const list = numbersOf(values, ctx);
    return list.length === 0 ? null : round15(list.reduce((s, x) => s + x, 0) / list.length);
  },
});
fn({
  name: "RESTO",
  category: "Números",
  params: [n("número"), n("divisor")],
  returns: "number",
  description: "O resto da divisão (com o sinal do divisor, como no Excel).",
  example: "RESTO(10; 3) → 1",
  impl: ([x, y], ctx) => {
    const div = toNumber(y, ctx);
    if (div === 0) ctx.fail("divisão por zero");
    const v = toNumber(x, ctx);
    return round15(v - div * Math.floor(v / div));
  },
});
fn({
  name: "POTENCIA",
  category: "Números",
  params: [n("base"), n("expoente")],
  returns: "number",
  description: "A base elevada ao expoente (o mesmo que ^).",
  example: "POTENCIA(2; 10) → 1024",
  impl: ([x, y], ctx) => power(toNumber(x, ctx), toNumber(y, ctx), ctx),
});

export function power(x: number, y: number, ctx: CallContext): number {
  if (x === 0 && y < 0) ctx.fail("divisão por zero");
  const out = Math.pow(x, y);
  if (Number.isNaN(out)) ctx.fail("a potência não dá um número (raiz de um número negativo)");
  if (!Number.isFinite(out)) ctx.fail("o número é grande demais");
  return round15(out);
}

// Datas
const dateFn = (name: string, params: Param[], returns: FormulaType, description: string, example: string, f: (d: Date, rest: Value[], ctx: CallContext) => Value) =>
  fn({
    name,
    category: "Datas",
    params,
    returns,
    description,
    example,
    impl: ([v, ...rest], ctx) => {
      const date = toDate(v, ctx);
      return date === null ? null : f(date, rest, ctx);
    },
  });
fn({ name: "HOJE", category: "Datas", params: [], returns: "date", volatile: true, description: "O dia de hoje (em Lisboa).", example: "SOMAR_DIAS(HOJE(); 30)", impl: (_args, ctx) => dates.startOfDay(ctx.now) });
fn({ name: "AGORA", category: "Datas", params: [], returns: "date", volatile: true, description: "O dia e a hora de agora (em Lisboa).", example: "AGORA()", impl: (_args, ctx) => ctx.now });
dateFn("ANO", [d("data")], "number", "O ano da data.", "ANO(HOJE())", (x) => x.getUTCFullYear());
dateFn("MES", [d("data")], "number", "O mês da data (1 a 12).", "MES(HOJE())", (x) => x.getUTCMonth() + 1);
dateFn("DIA", [d("data")], "number", "O dia do mês da data.", "DIA(HOJE())", (x) => x.getUTCDate());
dateFn("DIA_SEMANA", [d("data")], "number", "O dia da semana: 1 = segunda … 7 = domingo.", "DIA_SEMANA(HOJE())", (x) => dates.weekday(x));
dateFn("SOMAR_DIAS", [d("data"), n("dias")], "date", "Soma (ou tira, se for negativo) dias de calendário.", "SOMAR_DIAS(HOJE(); 30)", (x, [k], ctx) =>
  dates.addDays(x, int(k, ctx, "Os dias", -MAX_DAYS_STEP * 10, MAX_DAYS_STEP * 10)),
);
dateFn("SOMAR_MESES", [d("data"), n("meses")], "date", "Soma meses; se o dia não existir no mês, fica o último (31/01 + 1 mês = 28/02).", "SOMAR_MESES({inicio}; 12)", (x, [k], ctx) =>
  dates.addMonths(x, int(k, ctx, "Os meses", -12_000, 12_000)),
);
dateFn("SOMAR_DIAS_UTEIS", [d("data"), n("dias")], "date", "Soma dias úteis (sem sábados, domingos nem feriados nacionais); o dia de partida não conta.", "SOMAR_DIAS_UTEIS(HOJE(); 2)", (x, [k], ctx) =>
  dates.addWorkdays(x, int(k, ctx, "Os dias", -MAX_DAYS_STEP, MAX_DAYS_STEP)),
);
fn({
  name: "DIAS_ENTRE",
  category: "Datas",
  params: [d("início"), d("fim")],
  returns: "number",
  description: "Quantos dias de calendário vão do início ao fim (negativo se o fim for antes).",
  example: "DIAS_ENTRE(HOJE(); {valida_ate})",
  impl: ([x, y], ctx) => {
    const from = toDate(x, ctx);
    const to = toDate(y, ctx);
    return from && to ? dates.daysBetween(from, to) : null;
  },
});
fn({
  name: "DIAS_UTEIS_ENTRE",
  category: "Datas",
  params: [d("início"), d("fim")],
  returns: "number",
  description: "Quantos dias úteis há do início ao fim, contando os dois (sem fins de semana nem feriados nacionais).",
  example: "DIAS_UTEIS_ENTRE(HOJE(); {prazo})",
  impl: ([x, y], ctx) => {
    const from = toDate(x, ctx);
    const to = toDate(y, ctx);
    if (!from || !to) return null;
    if (Math.abs(dates.daysBetween(from, to)) > MAX_DAYS_STEP * 4) ctx.fail("as datas estão a mais de 100 anos uma da outra");
    return dates.workdaysBetween(from, to);
  },
});
dateFn("FIM_DO_MES", [d("data"), n("meses", true)], "date", "O último dia do mês da data (ou de N meses depois).", "FIM_DO_MES(HOJE())", (x, [k], ctx) =>
  dates.endOfMonth(x, int(k ?? 0, ctx, "Os meses", -12_000, 12_000)),
);
dateFn("DIA_UTIL", [d("data")], "boolean", "Se a data é um dia útil (nem fim de semana nem feriado nacional).", "DIA_UTIL({prazo})", (x) => dates.isWorkday(x));
dateFn("FERIADO", [d("data")], "boolean", "Se a data é um feriado nacional (com a Sexta-feira Santa, a Páscoa e o Corpo de Deus).", "FERIADO(HOJE())", (x) => dates.isHoliday(x));
dateFn("ARRED_HORA", [d("data"), n("minutos")], "date", "Arredonda a hora ao múltiplo de minutos mais próximo (ex.: ao quarto de hora).", "ARRED_HORA(AGORA(); 15)", (x, [k], ctx) => {
  const step = int(k, ctx, "Os minutos", 1, 1440) * 60_000;
  return new Date(Math.round(x.getTime() / step) * step);
});

// Lógica
fn({
  name: "SE",
  category: "Lógica",
  params: [b("condição"), a("se_verdadeiro"), a("se_falso", true)],
  returns: (args) => unify([args[1] ?? "empty", args[2] ?? "empty"]),
  description: "Se a condição for verdadeira, o segundo valor; senão, o terceiro (vazio se não houver).",
  example: 'SE({valor} > 1000; "Grande"; "Pequeno")',
  lazy: true,
  impl: () => null,
  implLazy: ([cond, yes, no], ctx) => (toBoolean(cond(), ctx) ? yes() : no ? no() : null),
});
fn({
  name: "E",
  category: "Lógica",
  params: [many(b("condição"))],
  returns: "boolean",
  description: "Verdadeiro se todas as condições forem verdadeiras.",
  example: "E({valor} > 0; {valor} < 100)",
  lazy: true,
  impl: () => null,
  implLazy: (args, ctx) => args.every((x) => toBoolean(x(), ctx)),
});
fn({
  name: "OU",
  category: "Lógica",
  params: [many(b("condição"))],
  returns: "boolean",
  description: "Verdadeiro se alguma das condições for verdadeira.",
  example: "OU(VAZIO({fim}); {fim} >= {inicio})",
  lazy: true,
  impl: () => null,
  implLazy: (args, ctx) => args.some((x) => toBoolean(x(), ctx)),
});
fn({ name: "VERDADEIRO", category: "Lógica", params: [], returns: "boolean", description: "O valor verdadeiro (também se escreve sem parênteses).", example: "VERDADEIRO() → VERDADEIRO", impl: () => true });
fn({ name: "FALSO", category: "Lógica", params: [], returns: "boolean", description: "O valor falso (também se escreve sem parênteses).", example: "FALSO() → FALSO", impl: () => false });
fn({ name: "NAO", category: "Lógica", params: [b("condição")], returns: "boolean", description: "O contrário da condição.", example: "NAO(VAZIO({nif}))", impl: ([x], ctx) => !toBoolean(x, ctx) });
fn({ name: "VAZIO", category: "Lógica", params: [a("valor")], returns: "boolean", description: "Se o valor está vazio (nada, só espaços ou lista sem escolhas).", example: "VAZIO({email})", impl: ([x]) => isEmpty(x) });
fn({
  name: "SE_VAZIO",
  category: "Lógica",
  params: [a("valor"), a("alternativa")],
  returns: (args) => unify(args),
  description: "O valor, ou a alternativa se ele estiver vazio.",
  example: 'SE_VAZIO({nome_fiscal}; {nome})',
  lazy: true,
  impl: () => null,
  implLazy: ([x, alt]) => {
    const v = x();
    return isEmpty(v) ? alt() : v;
  },
});
fn({
  name: "SE_ERRO",
  category: "Lógica",
  params: [a("valor"), a("alternativa")],
  returns: (args) => unify(args),
  description: "O valor, ou a alternativa se o cálculo do valor der erro (ex.: divisão por zero).",
  example: "SE_ERRO({valor} / {quantidade}; 0)",
  lazy: true,
  impl: () => null,
  implLazy: () => null, // tratado no intérprete (tem de apanhar os erros da avaliação)
});
fn({
  name: "ESCOLHER",
  category: "Lógica",
  params: [n("índice"), many(a("valor"))],
  returns: (args) => unify(args.slice(1)),
  description: "O valor na posição do índice (1 = o primeiro).",
  example: 'ESCOLHER(DIA_SEMANA(HOJE()); "seg"; "ter"; "qua"; "qui"; "sex"; "sáb"; "dom")',
  lazy: true,
  impl: () => null,
  implLazy: ([index, ...values], ctx) => {
    const i = int(index(), ctx, "O índice", 1, values.length);
    return values[i - 1]();
  },
});

// Conversão
fn({
  name: "TEXTO",
  category: "Conversão",
  params: [a("valor"), t("formato", true)],
  returns: "text",
  description:
    'Escreve o valor como texto. Números: "0", "0,00", "#.##0,00" (milhares com ponto), "0%". Datas: dd, mm, aaaa, aa, hh, mm (minutos depois de hh), ss.',
  example: 'TEXTO(1234,5; "#.##0,00") → "1.234,50"',
  impl: ([v, format], ctx) => {
    if (format === undefined || format === null || text(format) === "") return toText(v);
    const f = text(format);
    if (v instanceof Date) return formatDate(v, f);
    if (typeof v === "number") {
      const m = /^(#\.##)?(0+)(?:,(0+))?(%)?$/.exec(f);
      if (!m) ctx.fail(`formato de número desconhecido «${f}» (usa "0", "0,00", "#.##0,00" ou "0%")`);
      const decimals = m![3]?.length ?? 0;
      const percent = Boolean(m![4]);
      const body = formatNumber(percent ? v * 100 : v, decimals, Boolean(m![1]));
      const [intPart, ...frac] = body.split(",");
      const negative = intPart.startsWith("-");
      const digits = negative ? intPart.slice(1) : intPart;
      const width = m![2].length;
      const padded = m![1] || digits.length >= width ? digits : digits.padStart(width, "0");
      return `${negative ? "-" : ""}${padded}${frac.length ? `,${frac.join(",")}` : ""}${percent ? "%" : ""}`;
    }
    return toText(v);
  },
});
fn({
  name: "NUMERO",
  category: "Conversão",
  params: [a("texto")],
  returns: "number",
  description: 'Lê um número escrito («1.234,56» ou «1234,56»; sem vírgula, o ponto é a casa decimal). Vazio dá vazio.',
  example: 'NUMERO("1.234,5") → 1234,5',
  impl: ([v], ctx) => {
    if (isEmpty(v)) return null;
    if (typeof v === "number") return v;
    if (typeof v === "boolean") return v ? 1 : 0;
    const out = parseNumber(text(v));
    return out === null ? ctx.fail(`«${text(v)}» não é um número`) : out;
  },
});
fn({
  name: "DATA",
  category: "Conversão",
  params: [a("ano_ou_texto"), n("mês", true), n("dia", true)],
  returns: "date",
  description: 'Faz uma data a partir do ano, do mês e do dia, ou lê uma data escrita («25/12/2026», «2026-12-25», com «hh:mm» opcional).',
  example: 'DATA(ANO(HOJE()); 12; 31)',
  arity: (count) => (count === 1 || count === 3 ? null : "DATA leva um texto, ou o ano, o mês e o dia"),
  impl: (args, ctx) => {
    if (args.length === 1) {
      const [v] = args;
      if (isEmpty(v)) return null;
      if (v instanceof Date) return v;
      const out = parseDate(text(v));
      return out ?? ctx.fail(`«${text(v)}» não é uma data (dd/mm/aaaa)`);
    }
    const y = int(args[0], ctx, "O ano", 1, 9999);
    const m = int(args[1], ctx, "O mês", -1200, 1200);
    const day = int(args[2], ctx, "O dia", -36500, 36500);
    return new Date(Date.UTC(y, m - 1, day));
  },
});

/** As funções pré-definidas, por nome. */
export const FUNCTIONS: ReadonlyMap<string, FunctionDef> = new Map(defs.map((def) => [def.name, { ...def, impl: def.impl ?? (() => null) } as FunctionDef]));

/** A assinatura para mostrar: `SOMAR_DIAS(data; dias)`, com `[opcional]` e `…` nos que se repetem. */
export function signature(def: Pick<FunctionDef, "name" | "params">): string {
  const params = def.params.map((p) => (p.variadic ? `${p.name}1; ${p.name}2; …` : p.optional ? `[${p.name}]` : p.name));
  return `${def.name}(${params.join("; ")})`;
}
