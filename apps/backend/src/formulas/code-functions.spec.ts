import { FUNCTIONS, FormulaError, FunctionDef, UserFunctionSource, buildUserFunctions, clockNow, codeFunctionDef, codeFunctionPrefix, codeFunctionSignature, compile, evaluate } from "@opencrm/formulas";

/** Funções em código das extensões no motor (Fase F3b): o que se regista e as que deixaram de existir. */

const NOW = clockNow(new Date("2026-12-18T10:00:00Z"));
const ok = { name: "iva", params: [{ name: "valor", type: "number" }], returns: "number", description: "Com IVA.", fn: () => 1 };
const sig = (input: Record<string, unknown>) => codeFunctionSignature({ ...ok, ...input }, "minha-ext", "Minha");

function error(fn: () => unknown): FormulaError {
  try {
    fn();
  } catch (err) {
    if (err instanceof FormulaError) return err;
    throw err;
  }
  throw new Error("não deu erro");
}

describe("funções das extensões: o que se regista", () => {
  it("o nome completo leva o id da extensão; normaliza; o resto fica como veio", () => {
    expect(codeFunctionPrefix("ola-mundo-2")).toBe("OLA_MUNDO_2");
    expect(sig({ name: " iva ", params: [{ name: "Valor", type: "number" }, { name: "taxa", type: "number", optional: true }], example: " ", volatile: true })).toEqual({
      name: "MINHA_EXT.IVA",
      params: [
        { name: "valor", type: "number" },
        { name: "taxa", type: "number", optional: true },
      ],
      returns: "number",
      description: "Com IVA.",
      example: null,
      volatile: true,
      source: "minha-ext",
      sourceLabel: "Minha",
    });
    expect(sig({ params: undefined }).params).toEqual([]);
  });

  it("recusa o que não serve, com a razão", () => {
    expect(() => codeFunctionSignature(null, "x", "X")).toThrow("register precisa de um objeto");
    expect(() => sig({ name: "1A" })).toThrow("O nome usa letras sem acentos");
    expect(() => sig({ name: "a.b" })).toThrow("O nome usa letras sem acentos");
    expect(() => sig({ name: "valor" })).toThrow("«VALOR» é uma palavra da linguagem");
    expect(() => sig({ fn: undefined })).toThrow("IVA: falta fn");
    expect(() => sig({ params: Array.from({ length: 11 }, (_, i) => ({ name: `p${i}`, type: "number" })) })).toThrow("IVA: uma função tem até 10 parâmetros");
    expect(() => sig({ params: [{ name: "1x", type: "number" }] })).toThrow("IVA: os nomes dos parâmetros");
    expect(() => sig({ params: [{ name: "a", type: "number" }, { name: "A", type: "text" }] })).toThrow("IVA: o parâmetro «a» repete-se");
    expect(() => sig({ params: [{ name: "a", type: "empty" }] })).toThrow("IVA: o parâmetro «a» tem um tipo desconhecido");
    expect(() => sig({ params: [{ name: "a", type: "number", optional: "sim" }] })).toThrow("IVA: optional é sim/não");
    expect(() => sig({ params: [{ name: "a", type: "number", optional: true }, { name: "b", type: "number" }] })).toThrow("IVA: os parâmetros opcionais ficam no fim");
    expect(() => sig({ returns: "money" })).toThrow("IVA: o tipo do resultado é desconhecido");
    expect(() => sig({ description: "  " })).toThrow("IVA: a descrição é obrigatória");
    expect(() => sig({ description: "x".repeat(501) })).toThrow("IVA: a descrição tem até 500 caracteres");
    expect(() => sig({ example: 5 })).toThrow("IVA: o exemplo é texto até 200 caracteres");
    expect(() => sig({ volatile: "sim" })).toThrow("IVA: volatile é sim/não");
  });

  it("no catálogo: categoria Extensões, a extensão, o volátil e os opcionais contam na verificação", () => {
    const s = sig({ params: [{ name: "valor", type: "number" }, { name: "taxa", type: "number", optional: true }], volatile: true });
    const def = codeFunctionDef(s, ([v, t]) => (v as number) * (1 + ((t as number | null) ?? 0.23)));
    expect(def).toMatchObject({ name: "MINHA_EXT.IVA", category: "Extensões", source: "minha-ext", sourceLabel: "Minha", volatile: true, example: "" });
    const functions = new Map<string, FunctionDef>([...FUNCTIONS, [def.name, def]]);
    const c = compile("MINHA_EXT.IVA(100)", { functions });
    expect(c.volatile).toBe(true);
    expect(evaluate(c, { now: NOW, functions })).toBeCloseTo(123);
    expect(error(() => compile("MINHA_EXT.IVA()", { functions })).message).toBe("MINHA_EXT.IVA leva de 1 a 2 argumento(s) e tem 0");
  });
});

describe("funções de extensões que não estão disponíveis", () => {
  const MISSING = "A função MINHA_EXT.IVA não está disponível (a extensão que a dá está desligada ou já não a tem)";

  it("ao gravar recusa-se, a dizer que não está disponível; as que não têm ponto continuam a não existir", () => {
    expect(error(() => compile("MINHA_EXT.IVA(1)")).message).toBe(MISSING);
    expect(error(() => compile("NADA(1)", { allowMissing: true })).message).toBe("A função NADA não existe");
  });

  it("ao reler o que está gravado aceita-se (dá «qualquer», os argumentos verificam-se) e só falha ao correr", () => {
    const c = compile("MINHA_EXT.IVA({preco}) + 1", { allowMissing: true, fields: new Map([["preco", "NUMBER"]]), expect: "number" });
    expect(c.type).toBe("any");
    expect(c.volatile).toBe(false);
    expect(error(() => compile('MINHA_EXT.IVA(1 + "a")', { allowMissing: true })).message).toMatch(/^Não se fazem contas com texto/);
    expect(error(() => evaluate(c, { now: NOW, fields: new Map([["preco", 1]]) })).message).toBe(MISSING);
    // SE_ERRO apanha-o, como qualquer erro.
    expect(evaluate(compile("SE_ERRO(MINHA_EXT.IVA(1); 0)", { allowMissing: true }), { now: NOW })).toBe(0);
  });

  it("as funções do utilizador que as chamam ficam no catálogo, com a lista do que falta (também indiretamente)", () => {
    const fn = (name: string, body: string): UserFunctionSource => ({ name, params: [{ name: "p", type: "number" }], returns: "number", description: name, body });
    const strict = buildUserFunctions([fn("A", "MINHA_EXT.IVA(p)")]);
    expect(strict.errors.get("A")?.message).toBe(MISSING);
    const built = buildUserFunctions([fn("A", "MINHA_EXT.IVA(p)"), fn("B", "A(p) * 2"), fn("C", "p")], FUNCTIONS, { allowMissing: true });
    expect([...built.errors.keys()]).toEqual([]);
    expect(Object.fromEntries(built.unavailable)).toEqual({ A: ["MINHA_EXT.IVA"], B: ["MINHA_EXT.IVA"] });
    const c = compile("B(1)", { functions: built.functions });
    expect(error(() => evaluate(c, { now: NOW, functions: built.functions })).message).toBe(`B: A: ${MISSING}`);
  });
});
