import { FieldKind as FormulaFieldKind, clockNow, compile, evaluate, fromEngineValue, rulesToTransformFormula, toEngineValue } from "@opencrm/formulas";
import {
  FieldFormulaError,
  FieldRules,
  FieldShape,
  RulesError,
  defaultWithRules,
  formulaFields,
  hasTransforms,
  parseRules,
  transformValue,
  transformWithRules,
  validateWithFormula,
} from "./field-rules";

/** Fórmulas nas regras dos campos (Fase F2a): equivalência com o modo fácil, validação das regras e avaliação. */

const NOW = new Date("2026-12-14T10:00:00Z");
const shape = (kind: FieldShape["kind"], extra: Partial<FieldShape> = {}): FieldShape => ({ kind, label: "Campo", ...extra });
const context = (fields: Record<string, FieldShape["kind"]>, self?: string) => ({ fields: new Map(Object.entries(fields)), self });

/** Todas as combinações de valores de cada chave (undefined = desligada). */
function combos(options: Record<string, unknown[]>): FieldRules[] {
  let out: Record<string, unknown>[] = [{}];
  for (const [key, values] of Object.entries(options)) {
    out = out.flatMap((r) => values.map((v) => (v === undefined ? { ...r } : { ...r, [key]: v })));
  }
  return out as FieldRules[];
}

/** O que a fórmula de «Ver como fórmula» dá, no formato do campo. */
function viaFormula(s: FieldShape, rules: FieldRules, value: unknown): unknown {
  const formula = rulesToTransformFormula(s.kind as FormulaFieldKind, rules);
  if (!formula) return value;
  return fromEngineValue(s.kind as FormulaFieldKind, evaluate(compile(formula), { value: toEngineValue(s.kind as FormulaFieldKind, value), now: clockNow(NOW) }));
}
/** Para comparar: Decimal → número, datas em ISO; -0 é 0 (o mesmo valor guardado). */
function plain(v: unknown): unknown {
  const out = v && typeof v === "object" && "toNumber" in (v as object) ? (v as { toNumber(): number }).toNumber() : v instanceof Date ? v.toISOString() : v;
  return out === 0 ? 0 : out;
}

describe("fórmulas nas regras: «Ver como fórmula» dá o mesmo que o modo fácil", () => {
  it("texto: aparar, espaços, acentos, maiúsculas e formatos", () => {
    const s = shape("TEXT");
    const values = [
      "  maria   DA silva  ",
      "acme lda",
      "GRÁFICA de lisboa, s.a.",
      "pt 123 456 789",
      " 1000 001 ",
      "pt50 0002 0123 1234 5678 9015 4",
      "aa00bb",
      "12ab",
      "Conceição d'oliveira-santos",
      "",
      "x",
    ];
    const all = combos({
      trim: [undefined, true],
      collapseSpaces: [undefined, true],
      stripAccents: [undefined, true],
      case: [undefined, "TITLE", "COMPANY", "UPPER", "LOWER", "FIRST"],
      format: [undefined, "NIF", "POSTAL_CODE", "IBAN", "PLATE", "MASK"],
    }).map((r) => (r.format === "MASK" ? { ...r, mask: "99-AA" } : r));
    expect(all.length).toBe(288);
    for (const rules of all) for (const v of values) expect({ rules, v, got: viaFormula(s, rules, v) }).toEqual({ rules, v, got: transformValue(s, rules, v) });
  });

  it("texto longo, email, telefone, URL e data e hora", () => {
    const cases: [FieldShape, Record<string, unknown[]>, unknown[]][] = [
      [shape("TEXTAREA"), { trim: [undefined, true], case: [undefined, "SENTENCES"] }, ["  olá. tudo bem?\nsim  ", "a"]],
      [shape("EMAIL"), { trim: [undefined, true], lowercase: [undefined, true] }, ["  Geral@Empresa.PT ", "x"]],
      [shape("PHONE"), { phoneFormat: [undefined, "INTERNATIONAL", "DIGITS"] }, ["912 345 678", "00351912345678", "+44 20 1234 5678", "ext. 12"]],
      [shape("URL"), { trim: [undefined, true], addHttps: [undefined, true] }, [" empresa.pt ", "http://x.pt", ""]],
      [shape("DATETIME"), { roundMinutes: [undefined, 5, 15, 30, 60] }, [new Date("2026-07-01T09:38:20Z"), new Date("2026-03-29T00:52:00Z"), new Date("2026-12-14T23:59:00Z")]],
    ];
    for (const [s, options, values] of cases) {
      for (const rules of combos(options)) {
        for (const v of values) expect({ kind: s.kind, rules, v, got: plain(viaFormula(s, rules, v)) }).toEqual({ kind: s.kind, rules, v, got: plain(transformValue(s, rules, v)) });
      }
    }
  });

  it("números e valores monetários: casas, arredondamento e múltiplo (Float e Decimal)", () => {
    const values = [1234.5, 2.345, 1.005, -2.5, -7.3, 0.125, 99.995, 0, 1e9 + 0.5, "12.75"];
    const all = combos({ decimals: [undefined, 0, 2], roundMode: [undefined, "NEAREST", "UP", "DOWN"], multiple: [undefined, 5, 0.05, 100] });
    for (const s of [shape("NUMBER", { storage: "float" }), shape("CURRENCY", { storage: "decimal", scale: 2 })]) {
      for (const rules of all) {
        for (const v of values) expect({ storage: s.storage, rules, v, got: plain(viaFormula(s, rules, v)) }).toEqual({ storage: s.storage, rules, v, got: plain(transformValue(s, rules, v)) });
      }
    }
  });

  it("sem transformações não há fórmula", () => {
    expect(rulesToTransformFormula("TEXT", {})).toBeNull();
    expect(rulesToTransformFormula("NUMBER", { roundMode: "UP" })).toBeNull();
    expect(rulesToTransformFormula("TEXT", { trim: true, case: "COMPANY", format: "MASK", mask: 'A"9' })).toBe('MASCARA(NOME_EMPRESA(APARAR_PONTAS(VALOR)); "A""9")');
    expect(rulesToTransformFormula("CURRENCY", { multiple: 0.05, decimals: 2, roundMode: "UP" })).toBe("ARRED_CIMA(MULTIPLO_CIMA(VALOR; 0,05); 2)");
  });
});

describe("fórmulas nas regras: validar as regras", () => {
  const text = shape("TEXT", { label: "Nome" });
  const ctx = context({ nif: "TEXT", valor: "CURRENCY", inicio: "DATE" }, "nome");
  const fails = (s: FieldShape, rules: unknown, c = ctx) => {
    try {
      parseRules(s, rules, c);
    } catch (err) {
      if (err instanceof RulesError) return err.message;
      throw err;
    }
    return null;
  };

  it("aceita e guarda as fórmulas (aparadas)", () => {
    expect(parseRules(text, { transformFormula: " INICIAIS(VALOR) ", defaultFormula: '"x" & {nif}', validateFormula: "TAMANHO(VALOR) > 2", validateMessage: " curto " }, ctx)).toEqual({
      transformFormula: "INICIAIS(VALOR)",
      defaultFormula: '"x" & {nif}',
      validateFormula: "TAMANHO(VALOR) > 2",
      validateMessage: "curto",
    });
    expect(parseRules(text, { transformFormula: "", validateMessage: "" }, ctx)).toEqual({});
  });

  it("recusa com a posição: sintaxe, campos, tipos, o próprio campo e VALOR na omissão", () => {
    expect(fails(text, { transformFormula: "INICIAIS(VALOR" })).toContain("Fórmula de transformar: Falta um «)»");
    expect(fails(text, { transformFormula: "{nada}" })).toBe("Fórmula de transformar: O campo {nada} não existe (ou não se pode ler aqui) (na posição 1)");
    expect(fails(text, { transformFormula: "{valor} * 2" })).toContain("A fórmula dá número e aqui precisa de texto");
    expect(fails(text, { transformFormula: "{nome}" })).toContain("usa VALOR");
    expect(fails(text, { defaultFormula: "VALOR" })).toContain("Fórmula do valor por omissão: Aqui não há VALOR");
    expect(fails(text, { validateFormula: "VALOR", validateMessage: "x" })).toContain("Fórmula de validar: A fórmula dá texto e aqui precisa de sim/não");
    expect(fails(shape("DATE"), { defaultFormula: "HOJE() + 1" })).toBeNull();
    expect(fails(shape("DATE"), { defaultFormula: '"amanhã"' })).toContain("A fórmula dá texto e aqui precisa de data");
    expect(fails(text, { transformFormula: 5 })).toContain("tem de ser texto");
    // Sem contexto (como ao ler as regras gravadas): só a sintaxe e as funções.
    expect(parseRules(text, { transformFormula: "{qualquer}" })).toEqual({ transformFormula: "{qualquer}" });
    expect(() => parseRules(text, { transformFormula: "XPTO(1)" })).toThrow("A função XPTO não existe");
  });

  it("modo fácil ou fórmula; valor fixo ou fórmula; a mensagem vai com a validação", () => {
    expect(fails(text, { trim: true, transformFormula: "VALOR" })).toContain("usa uma ou outra");
    expect(fails(text, { default: "a", defaultFormula: '"b"' })).toContain("fixo ou por fórmula");
    expect(fails(shape("TEXT", { baseRequired: true }), { defaultFormula: '"b"' })).toContain("obrigatório de base não tem valor por omissão");
    expect(fails(text, { validateFormula: "VERDADEIRO" })).toContain("precisa da mensagem");
    expect(fails(text, { validateFormula: "VERDADEIRO", validateMessage: "x".repeat(201) })).toContain("precisa da mensagem");
    expect(fails(text, { validateMessage: "x" })).toContain("A mensagem só se usa com a validação por fórmula");
    expect(fails(shape("DATE"), { default: "2026-01-01" })).toContain("por fórmula");
  });

  it("a fórmula de transformar conta como transformação; os campos que cada fórmula lê", () => {
    expect(hasTransforms({ transformFormula: "VALOR" })).toBe(true);
    expect(hasTransforms({ validateFormula: "VERDADEIRO", validateMessage: "x" })).toBe(false);
    const rules: FieldRules = { transformFormula: "VALOR & {a}", defaultFormula: "{b}", validateFormula: "{c} = {a}" };
    expect([...formulaFields(rules, "transform")]).toEqual(["a"]);
    expect([...formulaFields(rules, "default")]).toEqual(["b"]);
    expect([...formulaFields(rules, "validate")].sort()).toEqual(["a", "c"]);
    expect([...formulaFields({}, "validate")]).toEqual([]);
  });
});

describe("fórmulas nas regras: avaliar", () => {
  const record = new Map<string, unknown>([
    ["nif", "123456789"],
    ["valor", 10],
  ]) as Map<string, never>;

  it("transforma com a fórmula (lê o registo) ou com o modo fácil; vazio fica vazio", () => {
    expect(transformWithRules(shape("TEXT"), { transformFormula: 'MAIUSCULAS(VALOR) & " " & {nif}' }, "acme", record, NOW)).toBe("ACME 123456789");
    expect(transformWithRules(shape("TEXT"), { case: "UPPER" }, "acme", record, NOW)).toBe("ACME");
    expect(transformWithRules(shape("TEXT"), { transformFormula: "1/0" }, null, record, NOW)).toBeNull();
  });

  it("erros com o rótulo e o uso; o resultado no tipo do campo", () => {
    expect(() => transformWithRules(shape("TEXT", { label: "Nome" }), { transformFormula: "TEXTO(1/0)" }, "a", record, NOW)).toThrow(
      new FieldFormulaError("«Nome»: erro na fórmula de transformar — divisão por zero"),
    );
    expect(() => transformWithRules(shape("NUMBER", { label: "Qtd", storage: "int" }), { transformFormula: "VALOR / 2" }, 3, record, NOW)).toThrow(
      "«Qtd»: erro na fórmula de transformar — o campo só aceita números inteiros (usa ARREDONDAR)",
    );
    expect(transformWithRules(shape("NUMBER", { storage: "int" }), { transformFormula: "VALOR / 2" }, 4, record, NOW)).toBe(2);
    expect(() => transformWithRules(shape("TEXT", { label: "Nome" }), { transformFormula: 'SE(VALOR = "a"; 1; "b")' }, "a", record, NOW)).toThrow("a fórmula deu número e o campo é texto");
  });

  it("valor por omissão: fixo ou fórmula, datas no dia e na hora de Lisboa", () => {
    expect(defaultWithRules(shape("TEXT"), { default: "x" }, record, NOW)).toBe("x");
    expect(defaultWithRules(shape("TEXT"), {}, record, NOW)).toBeUndefined();
    expect(defaultWithRules(shape("NUMBER"), { defaultFormula: "{valor} * 3" }, record, NOW)).toBe(30);
    expect(defaultWithRules(shape("DATE"), { defaultFormula: "SOMAR_DIAS_UTEIS(HOJE(); 2)" }, record, NOW)).toEqual(new Date("2026-12-16T00:00:00Z"));
    // Verão: as 9:00 de relógio em Lisboa são as 8:00 UTC.
    expect(defaultWithRules(shape("DATETIME"), { defaultFormula: 'DATA("01/07/2026 09:00")' }, record, NOW)).toEqual(new Date("2026-07-01T08:00:00Z"));
  });

  it("validar: VERDADEIRO passa, FALSO dá a mensagem, vazio passa, outro tipo é erro", () => {
    const rules: FieldRules = { validateFormula: "VALOR > {valor}", validateMessage: "tem de passar o valor" };
    expect(validateWithFormula(shape("NUMBER", { label: "Preço" }), rules, 11, record, NOW)).toBeNull();
    expect(validateWithFormula(shape("NUMBER", { label: "Preço" }), rules, 9, record, NOW)).toBe("«Preço»: tem de passar o valor");
    expect(validateWithFormula(shape("NUMBER"), { validateFormula: "SE(FALSO; VERDADEIRO)", validateMessage: "x" }, 1, record, NOW)).toBeNull();
    expect(() => validateWithFormula(shape("NUMBER", { label: "Preço" }), { validateFormula: 'SE(VERDADEIRO; "a")', validateMessage: "x" }, 1, record, NOW)).toThrow(
      "«Preço»: erro na fórmula de validar — A validação tem de dar VERDADEIRO ou FALSO e deu texto",
    );
    expect(validateWithFormula(shape("NUMBER"), {}, 1, record, NOW)).toBeNull();
  });
});
