import { FormulaError } from "./types";

/**
 * Analisador das fórmulas (Fase F2a). Linguagem ao estilo do Excel em português:
 * - números com vírgula decimal (`1,5`), texto entre aspas (`"a ""b"""`), `VERDADEIRO`/`FALSO`, `VALOR`;
 * - campos entre chavetas (`{nif}`);
 * - operadores `+ - * / ^ & = <> < <= > >=` e o `-` à frente;
 * - funções `NOME(a; b)` (os nomes não distinguem maiúsculas);
 * - um `=` no início (como no Excel) é aceite e ignorado;
 * - no corpo de uma função do utilizador (Fase F3a), os parâmetros escrevem-se pelo nome, sem chavetas (`preco`).
 */

export const MAX_FORMULA_LENGTH = 2000;
export const MAX_DEPTH = 64;

interface Base {
  start: number;
  end: number;
}
export type Node =
  | (Base & { type: "number"; value: number })
  | (Base & { type: "text"; value: string })
  | (Base & { type: "boolean"; value: boolean })
  | (Base & { type: "value" })
  | (Base & { type: "field"; name: string })
  | (Base & { type: "param"; name: string })
  | (Base & { type: "unary"; op: "-" | "+"; arg: Node })
  | (Base & { type: "binary"; op: BinaryOp; left: Node; right: Node })
  | (Base & { type: "call"; name: string; args: Node[]; nameEnd: number });

export type BinaryOp = "+" | "-" | "*" | "/" | "^" | "&" | "=" | "<>" | "<" | "<=" | ">" | ">=";

type Token =
  | { kind: "number"; value: number; start: number; end: number }
  | { kind: "text"; value: string; start: number; end: number }
  | { kind: "field"; name: string; start: number; end: number }
  | { kind: "name"; name: string; start: number; end: number }
  | { kind: "op"; op: string; start: number; end: number }
  | { kind: "end"; start: number; end: number };

const syntax = (message: string, start: number, end = start + 1) => new FormulaError(message, start, Math.max(end, start + 1), "syntax");

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const start = i;
    if (/[0-9]/.test(ch)) {
      while (i < src.length && /[0-9]/.test(src[i])) i++;
      if (src[i] === "," && /[0-9]/.test(src[i + 1] ?? "")) {
        i++;
        while (i < src.length && /[0-9]/.test(src[i])) i++;
      }
      if (src[i] === "." && /[0-9]/.test(src[i + 1] ?? "")) throw syntax("O ponto não é a separação decimal: usa a vírgula (1,5)", i);
      tokens.push({ kind: "number", value: Number(src.slice(start, i).replace(",", ".")), start, end: i });
      continue;
    }
    if (ch === '"') {
      let text = "";
      i++;
      for (;;) {
        if (i >= src.length) throw syntax("Falta fechar as aspas", start, src.length);
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            text += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        text += src[i++];
      }
      tokens.push({ kind: "text", value: text, start, end: i });
      continue;
    }
    if (ch === "{") {
      const close = src.indexOf("}", i);
      if (close < 0) throw syntax("Falta fechar a chaveta do campo: {campo}", start, src.length);
      const name = src.slice(i + 1, close).trim().toLowerCase();
      if (!/^[a-z0-9_]+(\.[a-z0-9_]+)*$/.test(name)) throw syntax("Nome de campo inválido: usa letras sem acentos, algarismos e _ ({nome_fiscal})", start, close + 1);
      i = close + 1;
      tokens.push({ kind: "field", name, start, end: i });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      while (i < src.length && /[A-Za-z0-9_.]/.test(src[i])) i++;
      tokens.push({ kind: "name", name: src.slice(start, i).toUpperCase(), start, end: i });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "<>" || two === "<=" || two === ">=") {
      tokens.push({ kind: "op", op: two, start, end: i + 2 });
      i += 2;
      continue;
    }
    if ("+-*/^&=<>();".includes(ch)) {
      tokens.push({ kind: "op", op: ch, start, end: i + 1 });
      i++;
      continue;
    }
    if (ch === ",") throw syntax("Os argumentos separam-se com ponto e vírgula (;), e a vírgula só aparece nos números (1,5)", i);
    throw syntax(`Carácter inesperado: «${ch}»`, i);
  }
  tokens.push({ kind: "end", start: src.length, end: src.length });
  return tokens;
}

const COMPARE = new Set(["=", "<>", "<", "<=", ">", ">="]);

export interface ParseOptions {
  /** Os parâmetros da função do utilizador cujo corpo se analisa (os nomes não distinguem maiúsculas). */
  params?: readonly string[];
}

/** Analisa uma fórmula. Lança `FormulaError` (fase "syntax") com a posição. */
export function parse(src: string, options: ParseOptions = {}): Node {
  const params = options.params ? new Set(options.params.map((p) => p.toUpperCase())) : null;
  if (src.length > MAX_FORMULA_LENGTH) throw syntax(`A fórmula tem mais de ${MAX_FORMULA_LENGTH} caracteres`, MAX_FORMULA_LENGTH, src.length);
  const tokens = tokenize(src);
  let pos = 0;
  let depth = 0;
  const peek = () => tokens[pos];
  const isOp = (op: string) => {
    const t = tokens[pos];
    return t.kind === "op" && t.op === op;
  };
  const describe = (t: Token) => (t.kind === "end" ? "o fim da fórmula" : `«${src.slice(t.start, t.end)}»`);

  const enter = (at: number) => {
    if (++depth > MAX_DEPTH) throw syntax(`A fórmula tem mais de ${MAX_DEPTH} níveis`, at);
  };

  // Um `=` no início, como no Excel.
  if (isOp("=")) pos++;
  if (peek().kind === "end") throw syntax("A fórmula está vazia", 0, Math.max(1, src.length));

  function comparison(): Node {
    let left = concat();
    while (peek().kind === "op" && COMPARE.has((peek() as { op: string }).op)) {
      const op = (tokens[pos++] as { op: BinaryOp }).op;
      const right = concat();
      left = { type: "binary", op, left, right, start: left.start, end: right.end };
    }
    return left;
  }
  function concat(): Node {
    let left = additive();
    while (isOp("&")) {
      pos++;
      const right = additive();
      left = { type: "binary", op: "&", left, right, start: left.start, end: right.end };
    }
    return left;
  }
  function additive(): Node {
    let left = multiplicative();
    while (isOp("+") || isOp("-")) {
      const op = (tokens[pos++] as { op: BinaryOp }).op;
      const right = multiplicative();
      left = { type: "binary", op, left, right, start: left.start, end: right.end };
    }
    return left;
  }
  function multiplicative(): Node {
    let left = unary();
    while (isOp("*") || isOp("/")) {
      const op = (tokens[pos++] as { op: BinaryOp }).op;
      const right = unary();
      left = { type: "binary", op, left, right, start: left.start, end: right.end };
    }
    return left;
  }
  // O `-` à frente liga menos do que a potência: -2^2 = -4 (como na matemática; o Excel dá 4).
  function unary(): Node {
    if (isOp("-") || isOp("+")) {
      const t = tokens[pos++];
      enter(t.start);
      const arg = unary();
      depth--;
      return { type: "unary", op: (t as { op: "-" | "+" }).op, arg, start: t.start, end: arg.end };
    }
    return power();
  }
  function power(): Node {
    const base = primary();
    if (isOp("^")) {
      pos++;
      enter(base.start);
      const exponent = unary(); // à direita: 2^3^2 = 2^9
      depth--;
      return { type: "binary", op: "^", left: base, right: exponent, start: base.start, end: exponent.end };
    }
    return base;
  }
  function primary(): Node {
    const t = tokens[pos];
    switch (t.kind) {
      case "number":
        pos++;
        return { type: "number", value: t.value, start: t.start, end: t.end };
      case "text":
        pos++;
        return { type: "text", value: t.value, start: t.start, end: t.end };
      case "field":
        pos++;
        return { type: "field", name: t.name, start: t.start, end: t.end };
      case "name": {
        pos++;
        if (isOp("(")) return call(t.name, t.start, t.end);
        if (t.name === "VERDADEIRO" || t.name === "FALSO") return { type: "boolean", value: t.name === "VERDADEIRO", start: t.start, end: t.end };
        if (t.name === "VALOR") return { type: "value", start: t.start, end: t.end };
        if (params?.has(t.name)) return { type: "param", name: t.name, start: t.start, end: t.end };
        if (params) {
          const list = [...params].map((p) => p.toLowerCase()).join(", ");
          throw syntax(`«${src.slice(t.start, t.end)}» não é um parâmetro da função (${list || "não tem parâmetros"}); as funções levam parênteses`, t.start, t.end);
        }
        throw syntax(`«${src.slice(t.start, t.end)}» não é conhecido: os campos escrevem-se entre chavetas ({${t.name.toLowerCase()}}) e as funções levam parênteses`, t.start, t.end);
      }
      case "op":
        if (t.op === "(") {
          pos++;
          enter(t.start);
          const inner = comparison();
          depth--;
          if (!isOp(")")) throw syntax(`Falta um «)»: encontrei ${describe(peek())}`, peek().start, peek().end);
          const close = tokens[pos++];
          return { ...inner, start: t.start, end: close.end };
        }
        throw syntax(`Esperava um valor e encontrei ${describe(t)}`, t.start, t.end);
      case "end":
        throw syntax("A fórmula acaba a meio: falta um valor", t.start);
    }
  }
  function call(name: string, start: number, nameEnd: number): Node {
    pos++; // (
    enter(start);
    const args: Node[] = [];
    if (!isOp(")")) {
      for (;;) {
        args.push(comparison());
        if (isOp(";")) {
          pos++;
          continue;
        }
        break;
      }
    }
    depth--;
    if (!isOp(")")) throw syntax(`Falta um «)» ou um «;» na função ${name}: encontrei ${describe(peek())}`, peek().start, peek().end);
    const close = tokens[pos++];
    return { type: "call", name, args, start, end: close.end, nameEnd };
  }

  const node = comparison();
  if (peek().kind !== "end") {
    const t = peek();
    throw syntax(t.kind === "op" && t.op === ")" ? "Há um «)» a mais" : `Esperava o fim da fórmula ou um operador e encontrei ${describe(t)}`, t.start, t.end);
  }
  return node;
}

/** Os campos que a fórmula lê e se usa `VALOR`. */
export function dependencies(node: Node): { fields: Set<string>; usesValue: boolean; functions: Set<string> } {
  const fields = new Set<string>();
  const functions = new Set<string>();
  let usesValue = false;
  const walk = (n: Node) => {
    switch (n.type) {
      case "field":
        fields.add(n.name);
        break;
      case "value":
        usesValue = true;
        break;
      case "unary":
        walk(n.arg);
        break;
      case "binary":
        walk(n.left);
        walk(n.right);
        break;
      case "call":
        functions.add(n.name);
        n.args.forEach(walk);
        break;
    }
  };
  walk(node);
  return { fields, usesValue, functions };
}
