import { BinaryOp, Node, dependencies, parse } from "./parser";
import { CallContext, FUNCTIONS, FunctionDef, MAX_TEXT, power, toBoolean, toNumber, toText, unify } from "./functions";
import { FieldKind, FormulaError, FormulaType, TYPE_LABELS, Value, isEmpty, typeOfKind, typeOfValue } from "./types";
import { addDays } from "./dates";
import { round15 } from "./numbers";

/** Verificação dos tipos e intérprete das fórmulas (Fase F2a). */

export const MAX_STEPS = 10_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CheckOptions {
  /** Os campos que a fórmula pode ler (referência → tipo). Sem isto, só se verifica a sintaxe e as funções. */
  fields?: ReadonlyMap<string, FieldKind>;
  /** O tipo do `VALOR` (o campo a que a fórmula pertence); `null` = a fórmula não tem `VALOR` (ex.: valor por omissão). */
  valueKind?: FieldKind | null;
  /** A referência do próprio campo: lê-se com `VALOR`, não com `{…}`. */
  self?: string;
  functions?: ReadonlyMap<string, FunctionDef>;
  /** No corpo de uma função do utilizador (Fase F3a): os parâmetros e os tipos (nomes em maiúsculas). */
  params?: ReadonlyMap<string, FormulaType>;
  /**
   * Ao carregar o que já está gravado (Fase F3b): uma chamada a uma função de uma extensão (nome com ponto) que não
   * está no catálogo aceita-se — dá «qualquer» e só falha ao correr. Ao gravar, não se usa: a função tem de existir.
   */
  allowMissing?: boolean;
}

/** As funções das extensões levam o id da extensão e um ponto (`OLA_MUNDO.SAUDAR`); as outras não têm ponto. */
export const isExtensionFunctionName = (name: string) => name.includes(".");

const unavailable = (name: string) => `A função ${name} não está disponível (a extensão que a dá está desligada ou já não a tem)`;

const typeError = (message: string, node: { start: number; end: number }) => new FormulaError(message, node.start, node.end, "type");
const label = (t: FormulaType) => TYPE_LABELS[t];
const known = (t: FormulaType) => t !== "any" && t !== "empty";

/** Um argumento de um tipo serve para um parâmetro? (O texto aceita tudo: converte-se como no `&`.) */
function accepts(param: FormulaType, arg: FormulaType): boolean {
  if (param === "any" || param === "text" || !known(arg)) return true;
  return param === arg;
}

/** Verifica os tipos e devolve o tipo do resultado. Lança `FormulaError` (fase "type") com a posição. */
export function check(node: Node, options: CheckOptions = {}): FormulaType {
  const functions = options.functions ?? FUNCTIONS;
  const visit = (n: Node): FormulaType => {
    switch (n.type) {
      case "number":
        return "number";
      case "text":
        return "text";
      case "boolean":
        return "boolean";
      case "value":
        if (options.params) throw typeError("Numa função não há VALOR: o que a função precisa recebe-o nos parâmetros", n);
        if (options.valueKind === null) throw typeError("Aqui não há VALOR: a fórmula calcula o valor a partir dos outros campos", n);
        return options.valueKind ? typeOfKind(options.valueKind) : "any";
      case "param": {
        const t = options.params?.get(n.name);
        if (!t) throw typeError(`«${n.name.toLowerCase()}» não é um parâmetro da função`, n);
        return t;
      }
      case "field": {
        if (options.params) throw typeError(`Uma função só lê os seus parâmetros: em vez de {${n.name}}, recebe o valor num parâmetro`, n);
        if (options.self && n.name === options.self) throw typeError(`Para o próprio campo usa VALOR, em vez de {${n.name}}`, n);
        if (!options.fields) return "any";
        const kind = options.fields.get(n.name);
        if (!kind) throw typeError(`O campo {${n.name}} não existe (ou não se pode ler aqui)`, n);
        return typeOfKind(kind);
      }
      case "unary": {
        const t = visit(n.arg);
        if (known(t) && t !== "number") throw typeError(`O sinal «${n.op}» só se põe à frente de números, e isto é ${label(t)}`, n);
        return "number";
      }
      case "binary":
        return binary(n.op, visit(n.left), visit(n.right), n);
      case "call": {
        const def = functions.get(n.name);
        if (!def && options.allowMissing && isExtensionFunctionName(n.name)) {
          n.args.forEach(visit);
          return "any";
        }
        if (!def) throw typeError(isExtensionFunctionName(n.name) ? unavailable(n.name) : `A função ${n.name} não existe`, { start: n.start, end: n.nameEnd });
        const args = n.args.map(visit);
        const required = def.params.filter((p) => !p.optional && !p.variadic).length + (def.params.some((p) => p.variadic) ? 1 : 0);
        const variadic = def.params.some((p) => p.variadic);
        if (args.length < required || (!variadic && args.length > def.params.length)) {
          const range = variadic ? `pelo menos ${required}` : required === def.params.length ? `${required}` : `de ${required} a ${def.params.length}`;
          throw typeError(`${n.name} leva ${range} argumento(s) e tem ${args.length}`, n);
        }
        const arityError = def.arity?.(args.length);
        if (arityError) throw typeError(arityError, n);
        args.forEach((t, i) => {
          const param = def.params[Math.min(i, def.params.length - 1)];
          if (!accepts(param.type, t)) {
            const hint = param.type === "number" && t === "text" ? " (para converter, usa NUMERO)" : param.type === "date" && t === "text" ? " (para converter, usa DATA)" : "";
            throw typeError(`${n.name}: «${param.name}» é ${label(param.type)} e recebeu ${label(t)}${hint}`, n.args[i]);
          }
        });
        return typeof def.returns === "function" ? def.returns(args) : def.returns;
      }
    }
  };
  return visit(node);
}

function binary(op: BinaryOp, l: FormulaType, r: FormulaType, n: Node): FormulaType {
  if (op === "&") return "text";
  if (op === "=" || op === "<>" || op === "<" || op === "<=" || op === ">" || op === ">=") {
    if (known(l) && known(r) && l !== r) throw typeError(`Não se compara ${label(l)} com ${label(r)}`, n);
    return "boolean";
  }
  const bad = [l, r].find((t) => known(t) && t !== "number" && t !== "date");
  if (bad) throw typeError(bad === "text" ? `Não se fazem contas com texto: para juntar texto usa &, e para converter usa NUMERO` : `Não se fazem contas com ${label(bad)}`, n);
  if (op === "+") {
    if (l === "date" && r === "date") throw typeError("Não se somam duas datas: soma dias a uma data (SOMAR_DIAS)", n);
    return l === "date" || r === "date" ? "date" : l === "any" || r === "any" ? "any" : "number";
  }
  if (op === "-") {
    if (l === "date") return r === "date" ? "number" : r === "any" ? "any" : "date";
    if (r === "date") throw typeError("Não se tira uma data a um número", n);
    return l === "any" || r === "any" ? "any" : "number";
  }
  if (l === "date" || r === "date") throw typeError(`Com datas só se soma e subtrai`, n);
  return "number";
}

/** O tipo do resultado serve para o tipo pedido? (vazio e «qualquer» servem; confere-se ao avaliar.) */
export function fits(result: FormulaType, wanted: FormulaType): boolean {
  return !known(result) || result === wanted;
}

// ---------------------------------------------------------------------------------------------------------------
// Compilar

export interface Compiled {
  source: string;
  ast: Node;
  type: FormulaType;
  fields: Set<string>;
  usesValue: boolean;
  /** Chama uma função que depende do momento (HOJE, AGORA). */
  volatile: boolean;
}

/**
 * Analisa e verifica uma fórmula. Com `expect`, o resultado tem de ser desse tipo («o campo é número e a fórmula dá
 * texto»). Lança `FormulaError`.
 */
export function compile(source: string, options: CheckOptions & { expect?: FormulaType } = {}): Compiled {
  const ast = parse(source, { params: options.params ? [...options.params.keys()] : undefined });
  const type = check(ast, options);
  if (options.expect && !fits(type, options.expect)) {
    throw new FormulaError(`A fórmula dá ${label(type)} e aqui precisa de ${label(options.expect)}`, ast.start, ast.end, "type");
  }
  const { fields, usesValue, functions } = dependencies(ast);
  const catalog = options.functions ?? FUNCTIONS;
  const volatile = [...functions].some((name) => catalog.get(name)?.volatile === true);
  return { source, ast, type, fields, usesValue, volatile };
}

// ---------------------------------------------------------------------------------------------------------------
// Avaliar

export interface EvalEnv {
  /** O `VALOR` (já no formato do motor: ver `toEngineValue`). */
  value?: Value;
  /** Os valores dos campos (já no formato do motor); um campo que não esteja aqui vale vazio. */
  fields?: ReadonlyMap<string, Value> | ((name: string) => Value);
  /** Agora em hora de relógio de Lisboa (`lisbonClock(new Date())`). */
  now: Date;
  functions?: ReadonlyMap<string, FunctionDef>;
  /** Os parâmetros, ao avaliar o corpo de uma função do utilizador sozinho (nomes em maiúsculas). */
  params?: ReadonlyMap<string, Value>;
}

class StepLimit extends FormulaError {}

/** Avalia uma fórmula compilada. Lança `FormulaError` (fase "eval") com a mensagem e a posição. */
export function evaluate(compiled: Pick<Compiled, "ast">, env: EvalEnv): Value {
  const functions = env.functions ?? FUNCTIONS;
  const lookup = typeof env.fields === "function" ? env.fields : (name: string) => (env.fields as ReadonlyMap<string, Value> | undefined)?.get(name) ?? null;
  let steps = 0;

  const fail = (message: string, n: { start: number; end: number }): never => {
    throw new FormulaError(message, n.start, n.end, "eval");
  };
  const text = (s: string, n: Node) => (s.length > MAX_TEXT ? fail(`o texto passa de ${MAX_TEXT} caracteres`, n) : s);
  const number = (x: number, n: Node) => (Number.isFinite(x) ? round15(x) : fail("o número é grande demais", n));

  // `scope`: os parâmetros, dentro do corpo de uma função do utilizador. Os passos contam para o mesmo limite.
  const run = (n: Node, scope: ReadonlyMap<string, Value> | undefined = env.params): Value => {
    if (++steps > MAX_STEPS) throw new StepLimit(`A fórmula passou de ${MAX_STEPS} passos`, n.start, n.end, "eval");
    switch (n.type) {
      case "number":
      case "text":
      case "boolean":
        return n.value;
      case "value":
        return env.value === undefined ? null : env.value;
      case "field":
        return lookup(n.name) ?? null;
      case "param":
        return scope?.get(n.name) ?? null;
      case "unary": {
        const v = run(n.arg, scope);
        const ctx = callContext(n);
        const x = toNumber(v, ctx);
        return n.op === "-" ? (x === 0 ? 0 : -x) : x;
      }
      case "binary":
        return binaryValue(n.op, run(n.left, scope), run(n.right, scope), n);
      case "call": {
        const def = functions.get(n.name);
        if (!def) return fail(isExtensionFunctionName(n.name) ? unavailable(n.name) : `A função ${n.name} não existe`, n);
        const ctx = callContext(n);
        if (n.name === "SE_ERRO") {
          try {
            return run(n.args[0], scope);
          } catch (err) {
            if (err instanceof StepLimit || !(err instanceof FormulaError)) throw err;
            return run(n.args[1], scope);
          }
        }
        if (def.body) return callUser(def, def.body, n.args.map((arg) => run(arg, scope)), n);
        let out: Value;
        if (def.lazy && def.implLazy) out = def.implLazy(n.args.map((arg) => () => run(arg, scope)), ctx);
        else out = def.impl(n.args.map((arg) => run(arg, scope)), ctx);
        if (typeof out === "number") return number(out, n);
        if (typeof out === "string") return text(out, n);
        if (out instanceof Date && Number.isNaN(out.getTime())) return fail(`${n.name}: a data não é válida`, n);
        return out;
      }
    }
  };

  // Função do utilizador: corre o corpo com os parâmetros. Os erros lá dentro aparecem na chamada, com o nome.
  const callUser = (def: FunctionDef, body: Node, args: Value[], n: Node): Value => {
    const inner = new Map(def.params.map((p, i) => [p.name.toUpperCase(), args[i] ?? null]));
    let out: Value;
    try {
      out = run(body, inner);
    } catch (err) {
      if (err instanceof StepLimit) throw new StepLimit(err.message, n.start, n.end, "eval");
      if (!(err instanceof FormulaError)) throw err;
      return fail(`${(n as { name: string }).name}: ${err.message}`, n);
    }
    const wanted = typeof def.returns === "string" ? def.returns : "any";
    if (out !== null && known(wanted) && typeOfValue(out) !== wanted) {
      return fail(`${(n as { name: string }).name} devia dar ${label(wanted)} e deu ${label(typeOfValue(out))}`, n);
    }
    return out;
  };

  const callContext = (n: Node): CallContext => ({
    now: env.now,
    fail: (message: string) => fail(n.type === "call" ? `${n.name}: ${message}` : message, n),
  });

  const binaryValue = (op: BinaryOp, l: Value, r: Value, n: Node): Value => {
    const ctx = callContext(n);
    switch (op) {
      case "&":
        return text(toText(l) + toText(r), n);
      case "=":
      case "<>": {
        const eq = equal(l, r);
        return op === "=" ? eq : !eq;
      }
      case "<":
      case "<=":
      case ">":
      case ">=": {
        if (isEmpty(l) || isEmpty(r)) return false;
        const c = compare(l, r, n);
        return op === "<" ? c < 0 : op === "<=" ? c <= 0 : op === ">" ? c > 0 : c >= 0;
      }
      case "+":
        if (l instanceof Date && r instanceof Date) return fail("não se somam duas datas", n);
        if (l instanceof Date) return addDays(l, toNumber(r, ctx));
        if (r instanceof Date) return addDays(r, toNumber(l, ctx));
        return number(toNumber(l, ctx) + toNumber(r, ctx), n);
      case "-":
        if (l instanceof Date && r instanceof Date) return number((l.getTime() - r.getTime()) / DAY_MS, n);
        if (l instanceof Date) return addDays(l, -toNumber(r, ctx));
        if (r instanceof Date) return fail("não se tira uma data a um número", n);
        return number(toNumber(l, ctx) - toNumber(r, ctx), n);
      case "*":
        return number(toNumber(l, ctx) * toNumber(r, ctx), n);
      case "/": {
        const d = toNumber(r, ctx);
        if (d === 0) return fail("divisão por zero", n);
        return number(toNumber(l, ctx) / d, n);
      }
      case "^":
        return power(toNumber(l, ctx), toNumber(r, ctx), ctx);
    }
  };

  const compare = (l: Value, r: Value, n: Node): number => {
    const lt = typeOfValue(l);
    const rt = typeOfValue(r);
    if (lt !== rt) return fail(`não se compara ${label(lt)} com ${label(rt)}`, n);
    if (typeof l === "number" && typeof r === "number") return l - r;
    if (typeof l === "string" && typeof r === "string") return l.localeCompare(r, "pt-PT", { sensitivity: "accent" });
    if (l instanceof Date && r instanceof Date) return l.getTime() - r.getTime();
    if (typeof l === "boolean" && typeof r === "boolean") return Number(l) - Number(r);
    return fail("as listas só se comparam com = e <>", n);
  };

  return run(compiled.ast);
}

/** Igualdade como na fórmula: vazio só é igual a vazio; texto sem distinguir maiúsculas; tipos diferentes = diferente. */
export function equal(l: Value, r: Value): boolean {
  if (isEmpty(l) || isEmpty(r)) return isEmpty(l) && isEmpty(r);
  if (typeof l === "string" && typeof r === "string") return l.localeCompare(r, "pt-PT", { sensitivity: "accent" }) === 0;
  if (l instanceof Date && r instanceof Date) return l.getTime() === r.getTime();
  if (Array.isArray(l) && Array.isArray(r)) return l.length === r.length && [...l].sort().join("\u0000") === [...r].sort().join("\u0000");
  return l === r;
}

/** O resultado de uma validação: VERDADEIRO passa, FALSO falha; vazio passa. Outro tipo é erro. */
export function validationPassed(v: Value): boolean {
  if (v === null) return true;
  if (typeof v !== "boolean") throw new FormulaError(`A validação tem de dar VERDADEIRO ou FALSO e deu ${label(typeOfValue(v))}`, 0, 0, "eval");
  return v;
}

export { toBoolean, unify };
