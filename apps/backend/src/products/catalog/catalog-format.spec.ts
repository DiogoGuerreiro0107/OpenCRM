import { customFieldCell, customFieldHeaders, customFieldInput, fold, isReadOnlyHeader, parseBoolean, parseDate, parseDecimal, parseText, parseUnit } from "./catalog-format";
import { normalizeTaxId } from "./catalog.service";

const value = <T>(p: { ok: true; value: T } | { ok: false; error: string }) => (p.ok ? p.value : `ERRO: ${p.error}`);
const money = { decimals: 2, min: 0, max: 999_999_999 };

describe("catálogo em Excel: células", () => {
  it("texto: números viram texto; limites; erros de fórmula", () => {
    expect(value(parseText("  Toner  ", 10))).toBe("Toner");
    expect(value(parseText("   ", 10))).toBeNull();
    expect(value(parseText(null, 10))).toBeNull();
    expect(value(parseText(5601234567890, 20))).toBe("5601234567890");
    expect(value(parseText("abcdef", 5))).toBe("ERRO: tem no máximo 5 caracteres");
    expect(value(parseText(true, 5))).toBe("ERRO: tem de ser texto");
    expect(value(parseText({ error: "#N/A" }, 5))).toBe("ERRO: erro de fórmula (#N/A)");
  });

  it("números: do Excel ou em texto com vírgula, casas decimais e limites", () => {
    expect(value(parseDecimal(12.5, money))).toBe(12.5);
    expect(value(parseDecimal("12,50", money))).toBe(12.5);
    expect(value(parseDecimal(" 12.5 € ", money))).toBe(12.5);
    expect(value(parseDecimal("23%", { decimals: 2, min: 0, max: 100 }))).toBe(23);
    expect(value(parseDecimal("", money))).toBeNull();
    // Vírgula flutuante de uma fórmula arredonda; casas a mais a sério não.
    expect(value(parseDecimal(13.200000000000001, money))).toBe(13.2);
    expect(value(parseDecimal(0.1 + 0.2, money))).toBe(0.3);
    expect(value(parseDecimal(1.234, money))).toBe("ERRO: tem no máximo 2 casas decimais");
    expect(value(parseDecimal("1,23456", { decimals: 4, min: 0, max: 10 }))).toBe("ERRO: tem no máximo 4 casas decimais");
    expect(value(parseDecimal(30.1234, { decimals: 4, min: 0, max: 100 }))).toBe(30.1234);
    expect(value(parseDecimal(2.5, { decimals: 0, min: 0, max: 10 }))).toBe("ERRO: tem de ser um número inteiro");
    // Separador de milhares e texto: recusados (ambíguos).
    expect(value(parseDecimal("1.234,56", money))).toBe("ERRO: tem de ser um número (ex.: 12,50)");
    expect(value(parseDecimal("doze", money))).toBe("ERRO: tem de ser um número (ex.: 12,50)");
    expect(value(parseDecimal(true, money))).toBe("ERRO: tem de ser um número");
    expect(value(parseDecimal(-1, money))).toBe("ERRO: tem de estar entre 0 e 999999999");
    expect(value(parseDecimal(101, { decimals: 2, min: 0, max: 100 }))).toBe("ERRO: tem de estar entre 0 e 100");
    expect(value(parseDecimal(-0, money))).toBe(0);
    expect(value(parseDecimal({ error: "#DIV/0!" }, money))).toBe("ERRO: erro de fórmula (#DIV/0!)");
  });

  it("sim/não, unidades e datas", () => {
    for (const yes of [true, "Sim", "sim", " S ", "Verdadeiro", "TRUE", "1", 1, "x"]) expect(value(parseBoolean(yes))).toBe(true);
    for (const no of [false, "Não", "nao", "NÃO", "n", "Falso", "false", "0", 0]) expect(value(parseBoolean(no))).toBe(false);
    expect(value(parseBoolean(null))).toBeNull();
    expect(value(parseBoolean("talvez"))).toBe("ERRO: tem de ser Sim ou Não");

    expect(value(parseUnit("un"))).toBe("UN");
    expect(value(parseUnit("Caixa"))).toBe("CX");
    expect(value(parseUnit(" metro "))).toBe("M");
    expect(value(parseUnit(null))).toBeNull();
    expect(value(parseUnit("TON"))).toBe("ERRO: não é uma unidade (UN, CX, PACK, KG, M, L, H)");

    expect(value(parseDate(46359))).toBe("2026-12-03");
    expect(value(parseDate("2026-12-03"))).toBe("2026-12-03");
    expect(value(parseDate("3/12/2026"))).toBe("2026-12-03");
    expect(value(parseDate("03.12.2026"))).toBe("2026-12-03");
    expect(value(parseDate("amanhã"))).toBe("ERRO: tem de ser uma data (DD/MM/AAAA)");
    expect(value(parseDate(0))).toBe("ERRO: tem de ser uma data");
    expect(value(parseDate(true))).toBe("ERRO: tem de ser uma data");
  });

  it("campos personalizados: entrada e saída por tipo", () => {
    expect(value(customFieldInput("MULTISELECT", " HL-1 ;; MFC-3; "))).toEqual(["HL-1", "MFC-3"]);
    expect(value(customFieldInput("MULTISELECT", null))).toBeNull();
    expect(value(customFieldInput("NUMBER", "1,5"))).toBe(1.5);
    expect(value(customFieldInput("CURRENCY", 0.123456))).toBe(0.123456);
    expect(value(customFieldInput("DATE", 46359))).toBe("2026-12-03");
    expect(value(customFieldInput("BOOLEAN", "Não"))).toBe(false);
    expect(value(customFieldInput("TEXT", 42))).toBe("42");
    expect(value(customFieldInput("SELECT", "Ouro"))).toBe("Ouro");

    const day = new Date(Date.UTC(2026, 11, 3));
    expect(customFieldCell("DATE", day)).toBe(day);
    expect(customFieldCell("BOOLEAN", true)).toBe("Sim");
    expect(customFieldCell("BOOLEAN", false)).toBe("Não");
    expect(customFieldCell("MULTISELECT", ["a", "b"])).toBe("a; b");
    expect(customFieldCell("NUMBER", 3)).toBe(3);
    expect(customFieldCell("TEXT", "x")).toBe("x");
    expect(customFieldCell("TEXT", null)).toBeNull();
  });

  it("cabeçalhos: sem maiúsculas nem acentos; os dos campos personalizados não se confundem com os outros", () => {
    expect(fold("  Preço   sem IVA ")).toBe("preco sem iva");
    expect(isReadOnlyHeader("Stock atual (SÓ LEITURA)")).toBe(true);
    expect(isReadOnlyHeader("Stock atual")).toBe(false);
    const headers = customFieldHeaders([
      { id: "1", fieldLabel: "Cor", fieldName: "cor" },
      { id: "2", fieldLabel: "nome", fieldName: "nome_comercial" },
      { id: "3", fieldLabel: "Peso", fieldName: "peso" },
      { id: "4", fieldLabel: "peso", fieldName: "peso_2" },
      { id: "5", fieldLabel: "Notas (só leitura)", fieldName: "notas" },
    ]);
    expect([...headers.values()]).toEqual(["Cor", "nome (nome_comercial)", "Peso (peso)", "peso (peso_2)", "Notas (só leitura) (notas)"]);
  });

  it("NIF: sem espaços, pontos e hífenes, sem o «PT»", () => {
    expect(normalizeTaxId("PT 501 234 567")).toBe("501234567");
    expect(normalizeTaxId("501.234.567")).toBe("501234567");
    expect(normalizeTaxId("pt501234567")).toBe("501234567");
    expect(normalizeTaxId("ESB12345678")).toBe("ESB12345678");
  });
});
