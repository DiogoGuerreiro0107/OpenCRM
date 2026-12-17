import { compile } from "@opencrm/formulas";
import { FieldFormulaError, FieldShape, RulesError, computeCycle, computeIsVolatile, computeWithRules, formulaFields, parseRules } from "./field-rules";

/** Campos calculados (Fase F2b): a regra, os ciclos, as funções do momento e o cálculo. */

const NOW = new Date("2026-12-17T10:00:00Z");
const shape = (kind: FieldShape["kind"], extra: Partial<FieldShape> = {}): FieldShape => ({ kind, label: "Lucro", ...extra });
const custom = (fields: Record<string, FieldShape["kind"]>, computed: Record<string, string[]> = {}, self?: string) => ({
  fields: new Map(Object.entries(fields)),
  self,
  computable: { computed: new Map(Object.entries(computed).map(([k, v]) => [k, new Set(v)])) },
});
const parse = (s: FieldShape, rules: unknown, ctx?: Parameters<typeof parseRules>[2]) => {
  try {
    return parseRules(s, rules, ctx);
  } catch (err) {
    if (err instanceof RulesError) return err.message;
    throw err;
  }
};

describe("regra de calcular", () => {
  const ctx = custom({ valor: "CURRENCY", custo: "CURRENCY", nome: "TEXT" });

  it("aceita a fórmula com as transformações do modo fácil; guarda as campos que lê", () => {
    const rules = parse(shape("CURRENCY"), { computeFormula: " {valor} - {custo} ", decimals: 2 }, ctx);
    expect(rules).toEqual({ computeFormula: "{valor} - {custo}", decimals: 2 });
    expect([...formulaFields(rules as never, "compute")].sort()).toEqual(["custo", "valor"]);
  });

  it("não se junta a obrigatório, valor por omissão, validações nem às outras fórmulas", () => {
    const base = { computeFormula: "{valor} - {custo}" };
    for (const extra of [{ required: true }, { default: 1 }, { min: 0 }, { max: 10 }, { defaultFormula: "1" }, { transformFormula: "VALOR" }, { validateFormula: "VALOR > 0", validateMessage: "x" }]) {
      expect(parse(shape("CURRENCY"), { ...base, ...extra }, ctx)).toMatch(/não se escreve/);
    }
    // Desligados (false / vazio) não contam.
    expect(parse(shape("CURRENCY"), { ...base, required: false, transformFormula: "" }, ctx)).toEqual(base);
  });

  it("só nos personalizados; sem VALOR; o resultado do tipo do campo; os campos têm de existir", () => {
    const baseCtx = { fields: new Map([["valor", "CURRENCY" as const]]) };
    expect(parse(shape("CURRENCY"), { computeFormula: "{valor} * 2" }, baseCtx)).toMatch(/campos de base não são calculados/);
    expect(parse(shape("CURRENCY"), { computeFormula: "VALOR * 2" }, ctx)).toMatch(/Fórmula de calcular: .*VALOR/);
    expect(parse(shape("CURRENCY"), { computeFormula: "{nome}" }, ctx)).toMatch(/Fórmula de calcular: A fórmula dá texto/);
    expect(parse(shape("CURRENCY"), { computeFormula: "{preco} * 2" }, ctx)).toMatch(/Fórmula de calcular: .*preco/);
    // Relidas sem contexto (regras guardadas): só a sintaxe.
    expect(parse(shape("CURRENCY"), { computeFormula: "{qualquer} * 2" })).toEqual({ computeFormula: "{qualquer} * 2" });
  });

  it("recusa os ciclos, com o caminho", () => {
    // lucro lê margem, que lê lucro.
    const c = custom({ valor: "CURRENCY", margem: "NUMBER", taxa: "NUMBER" }, { margem: ["lucro", "valor"], taxa: ["margem"] }, "lucro");
    expect(parse(shape("CURRENCY"), { computeFormula: "{margem} * 2" }, c)).toBe("Fórmula de calcular: lê-se a si própria (lucro → margem → lucro)");
    expect(parse(shape("CURRENCY"), { computeFormula: "{taxa} + 1" }, c)).toBe("Fórmula de calcular: lê-se a si própria (lucro → taxa → margem → lucro)");
    expect(parse(shape("CURRENCY"), { computeFormula: "{valor} + 1" }, c)).toEqual({ computeFormula: "{valor} + 1" });
  });

  it("computeCycle: sem o próprio (campo novo) não há ciclo; dependências partilhadas não são ciclos", () => {
    const graph = new Map([["a", new Set(["b", "c"])], ["b", new Set(["c"])], ["c", new Set<string>()]]);
    expect(computeCycle(undefined, new Set(["a"]), graph)).toBeNull();
    expect(computeCycle("x", new Set(["a", "b"]), graph)).toBeNull();
    expect(computeCycle("c", new Set(["a"]), graph)).toEqual(["c", "a", "b", "c"]);
  });
});

describe("funções do momento", () => {
  it("HOJE e AGORA marcam a fórmula; as outras não", () => {
    expect(compile("SOMAR_DIAS(HOJE(); 1)").volatile).toBe(true);
    expect(compile("AGORA()").volatile).toBe(true);
    expect(compile("SE({a} > 1; 1; DIAS_ENTRE({d}; HOJE()))").volatile).toBe(true);
    expect(compile("DATA(2026; 1; 1)").volatile).toBe(false);
    expect(compile("{a} + 1").volatile).toBe(false);
    expect(computeIsVolatile({ computeFormula: "DIAS_ENTRE({d}; HOJE())" })).toBe(true);
    expect(computeIsVolatile({ computeFormula: "{a} * 2" })).toBe(false);
    expect(computeIsVolatile({})).toBe(false);
  });
});

describe("calcular", () => {
  const record = new Map<string, unknown>([
    ["valor", 100],
    ["custo", 33.333],
    ["d", new Date("2026-12-10T00:00:00Z")],
  ]) as never;

  it("o resultado passa pelas transformações do modo fácil", () => {
    expect(computeWithRules(shape("CURRENCY"), { computeFormula: "{valor} - {custo}", decimals: 2 }, record, NOW)).toBe(66.67);
    expect(computeWithRules(shape("TEXT"), { computeFormula: '"acme " & TEXTO({valor})', case: "UPPER" }, record, NOW)).toBe("ACME 100");
  });

  it("sem fórmula, nada; erros da fórmula e do tipo como FieldFormulaError", () => {
    expect(computeWithRules(shape("NUMBER"), {}, record, NOW)).toBeUndefined();
    expect(() => computeWithRules(shape("NUMBER"), { computeFormula: "{valor} / 0" }, record, NOW)).toThrow(FieldFormulaError);
    expect(() => computeWithRules(shape("NUMBER"), { computeFormula: "{valor} / 0" }, record, NOW)).toThrow(/«Lucro»: erro na fórmula de calcular/);
    expect(() => computeWithRules(shape("NUMBER", { storage: "int" }), { computeFormula: "{custo}" }, record, NOW)).toThrow(/inteiros/);
  });

  it("datas: dias desde (HOJE no relógio de Lisboa)", () => {
    expect(computeWithRules(shape("NUMBER"), { computeFormula: "DIAS_ENTRE({d}; HOJE())" }, record, NOW)).toBe(7);
  });
});
