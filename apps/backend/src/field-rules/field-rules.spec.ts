import { Prisma } from "@prisma/client";
import { FieldShape, RulesError, hasTransforms, ibanValid, nifValid, parseRules, sameValue, transformValue, validateValue } from "./field-rules";

const TEXT: FieldShape = { kind: "TEXT", label: "Nome" };
const LONG: FieldShape = { kind: "TEXTAREA", label: "Notas" };
const now = new Date("2026-12-14T15:00:00Z"); // segunda-feira

const run = (shape: FieldShape, raw: object, value: unknown) => {
  const rules = parseRules(shape, raw);
  const out = transformValue(shape, rules, value);
  // Transformar duas vezes dá o mesmo (idempotência).
  expect(transformValue(shape, rules, out)).toEqual(out);
  return out;
};
const reason = (shape: FieldShape, raw: object, value: unknown, at = now) => {
  const rules = parseRules(shape, raw);
  return validateValue(shape, rules, transformValue(shape, rules, value), at);
};

describe("regras dos campos: texto", () => {
  it("apara, junta espaços, tira acentos e muda as maiúsculas", () => {
    expect(run(TEXT, { trim: true, collapseSpaces: true }, "  Ana   Costa  ")).toBe("Ana Costa");
    expect(run(TEXT, { stripAccents: true }, "João Conceição")).toBe("Joao Conceicao");
    expect(run(TEXT, { case: "UPPER" }, "lisboa")).toBe("LISBOA");
    expect(run(TEXT, { case: "LOWER" }, "LISBOA")).toBe("lisboa");
    expect(run(TEXT, { case: "FIRST" }, "  ana COSTA")).toBe("  Ana COSTA");
    expect(run(LONG, { case: "SENTENCES" }, "olá. tudo bem? sim!\nnova linha")).toBe("Olá. Tudo bem? Sim!\nNova linha");
  });

  it("Iniciais Maiúsculas com as partículas portuguesas e hífenes", () => {
    expect(run(TEXT, { case: "TITLE" }, "JOÃO DA SILVA E SOUSA")).toBe("João da Silva e Sousa");
    expect(run(TEXT, { case: "TITLE" }, "de sousa ana-maria")).toBe("De Sousa Ana-Maria");
    expect(run(TEXT, { case: "TITLE" }, "maria d'oliveira")).toBe("Maria d'Oliveira");
    // No nome de pessoa as siglas não se guardam.
    expect(run(TEXT, { case: "TITLE" }, "EDP")).toBe("Edp");
  });

  it("nome de empresa: sufixos e siglas", () => {
    expect(run(TEXT, { case: "COMPANY" }, "GRÁFICA DE LISBOA LDA")).toBe("Gráfica de Lisboa Lda.");
    expect(run(TEXT, { case: "COMPANY" }, "EDP comercial s.a.")).toBe("EDP Comercial S.A.");
    expect(run(TEXT, { case: "COMPANY" }, "tintas & cia unipessoal")).toBe("Tintas & Cia. Unipessoal");
    expect(run(TEXT, { case: "COMPANY" }, "globaltoner")).toBe("Globaltoner");
  });

  it("NIF: normaliza e valida o dígito de controlo", () => {
    expect(nifValid("501964843")).toBe(true);
    expect(nifValid("501964844")).toBe(false);
    expect(run(TEXT, { format: "NIF" }, "PT 501 964 843")).toBe("501964843");
    expect(reason(TEXT, { format: "NIF" }, "501 964 843")).toBeNull();
    expect(reason(TEXT, { format: "NIF" }, "501964844")).toBe("não é um NIF válido");
    // Não cabe no formato: fica como veio, e a validação recusa.
    expect(run(TEXT, { format: "NIF" }, "12AB")).toBe("12AB");
    expect(reason(TEXT, { format: "NIF" }, "12AB")).toBe("não é um NIF válido");
  });

  it("código postal, IBAN, matrícula e máscara", () => {
    expect(run(TEXT, { format: "POSTAL_CODE" }, "1000 001")).toBe("1000-001");
    expect(reason(TEXT, { format: "POSTAL_CODE" }, "100-01")).toBe("não é um código postal (0000-000)");
    expect(run(TEXT, { format: "IBAN" }, "pt50000201231234567890154")).toBe("PT50 0002 0123 1234 5678 9015 4");
    expect(ibanValid("PT50000201231234567890154")).toBe(true);
    expect(reason(TEXT, { format: "IBAN" }, "PT50 0002 0123 1234 5678 9015 5")).toBe("não é um IBAN válido");
    expect(run(TEXT, { format: "PLATE" }, "aa 12 bc")).toBe("AA-12-BC");
    expect(reason(TEXT, { format: "PLATE" }, "AA-BB-CC")).toBe("não é uma matrícula (AA-00-00)");
    expect(reason(TEXT, { format: "PLATE" }, "12-AB-34")).toBeNull();
    expect(run(TEXT, { format: "MASK", mask: "PT-999-AA" }, "pt123xy")).toBe("PT-123-xy");
    expect(run(TEXT, { format: "MASK", mask: "999-AA" }, "123-XY")).toBe("123-XY");
    expect(reason(TEXT, { format: "MASK", mask: "999-AA" }, "12-XY")).toBe("não segue o formato «999-AA»");
  });

  it("comprimentos e obrigatório", () => {
    expect(reason(TEXT, { minLength: 3 }, "ab")).toBe("tem no mínimo 3 caracteres");
    expect(reason(TEXT, { maxLength: 3 }, "abcd")).toBe("tem no máximo 3 caracteres");
    expect(reason(TEXT, { required: true }, "  ")).toBe("é obrigatório");
    expect(reason({ ...TEXT, baseRequired: true }, {}, null)).toBe("é obrigatório");
    expect(reason(TEXT, {}, null)).toBeNull();
  });
});

describe("regras dos campos: números", () => {
  const money: FieldShape = { kind: "CURRENCY", label: "Preço", storage: "decimal", scale: 2 };
  const float: FieldShape = { kind: "NUMBER", label: "Valor", storage: "float" };
  const int: FieldShape = { kind: "NUMBER", label: "Páginas", storage: "int" };

  it("arredonda às casas e ao múltiplo, com Decimal e sem erros de vírgula flutuante", () => {
    expect(run(float, { decimals: 2 }, 1.005)).toBe(1.01);
    expect(run(float, { decimals: 0, roundMode: "UP" }, 1.01)).toBe(2);
    expect(run(float, { decimals: 0, roundMode: "DOWN" }, -1.01)).toBe(-2);
    expect(String(run(money, { multiple: 0.05 }, "12.33"))).toBe("12.35");
    expect(run(money, { multiple: 0.05 }, new Prisma.Decimal("12.33"))).toBeInstanceOf(Prisma.Decimal);
    expect(run(int, { multiple: 100, roundMode: "UP" }, 1201)).toBe(1300);
  });

  it("mínimo e máximo; regras que não servem", () => {
    expect(reason(float, { min: 0 }, -1)).toBe("tem de ser pelo menos 0");
    expect(reason(float, { max: 2.5 }, 3)).toBe("tem de ser no máximo 2,5");
    expect(() => parseRules(money, { decimals: 3 })).toThrow(RulesError);
    expect(() => parseRules(int, { decimals: 1 })).toThrow("As casas decimais tem de ser um número inteiro de 0 a 0");
    expect(() => parseRules(int, { multiple: 0.5 })).toThrow("O múltiplo tem de ser inteiro");
    expect(() => parseRules(float, { min: 5, max: 1 })).toThrow("O mínimo é maior do que o máximo");
    expect(() => parseRules(float, { multiple: 0 })).toThrow("O múltiplo tem de ser maior do que zero");
  });
});

describe("regras dos campos: datas", () => {
  const day: FieldShape = { kind: "DATE", label: "Válida até" };
  const at: FieldShape = { kind: "DATETIME", label: "Prazo" };

  it("limites contados no dia de Lisboa", () => {
    expect(reason(day, { notPast: true }, new Date("2026-12-13T00:00:00Z"))).toBe("não pode ser no passado");
    expect(reason(day, { notPast: true }, new Date("2026-12-14T00:00:00Z"))).toBeNull();
    expect(reason(day, { notFuture: true }, new Date("2026-12-15T00:00:00Z"))).toBe("não pode ser no futuro");
    expect(reason(day, { maxDaysAhead: 2 }, new Date("2026-12-17T00:00:00Z"))).toBe("tem de ser até 2 dias a partir de hoje");
    expect(reason(day, { weekdaysOnly: true }, new Date("2026-12-19T00:00:00Z"))).toBe("tem de ser num dia útil (segunda a sexta)");
    // 23h30 de domingo em Lisboa (inverno, UTC+0) ainda é domingo; 00h30 de sábado no verão (UTC+1) é sábado.
    expect(reason(at, { weekdaysOnly: true }, new Date("2026-12-20T23:30:00Z"))).toBe("tem de ser num dia útil (segunda a sexta)");
    expect(reason(at, { weekdaysOnly: true }, new Date("2026-07-03T23:30:00Z"))).toBe("tem de ser num dia útil (segunda a sexta)");
    expect(reason(at, { notPast: true }, new Date("2026-12-14T14:58:00Z"))).toBeNull(); // 5 minutos de folga
    expect(reason(at, { notPast: true }, new Date("2026-12-14T14:00:00Z"))).toBe("não pode ser no passado");
  });

  it("arredonda a hora e recusa combinações sem sentido", () => {
    expect(run(at, { roundMinutes: 15 }, "2026-12-14T10:07:00.000Z")).toEqual(new Date("2026-12-14T10:00:00Z"));
    expect(run(at, { roundMinutes: 15 }, new Date("2026-12-14T10:08:00Z"))).toEqual(new Date("2026-12-14T10:15:00Z"));
    expect(() => parseRules(at, { roundMinutes: 7 })).toThrow(RulesError);
    expect(() => parseRules(day, { roundMinutes: 15 })).toThrow("Regras que não se aplicam a este tipo de campo: roundMinutes");
    expect(() => parseRules(day, { notPast: true, notFuture: true })).toThrow(RulesError);
    expect(() => parseRules(day, { default: "2026-01-01" })).toThrow("As datas ainda não têm valor por omissão (chega com as fórmulas)");
  });
});

describe("regras dos campos: email, telefone e URL", () => {
  const mail: FieldShape = { kind: "EMAIL", label: "Email" };
  const tel: FieldShape = { kind: "PHONE", label: "Telefone" };
  const url: FieldShape = { kind: "URL", label: "Website" };

  it("email em minúsculas e domínios recusados", () => {
    expect(run(mail, { trim: true, lowercase: true }, " Ana@Grafica.PT ")).toBe("ana@grafica.pt");
    expect(reason(mail, { blockedDomains: ["Gmail.com"] }, "a@gmail.com")).toBe("não pode ser de «gmail.com»");
    expect(reason(mail, { blockedDomains: ["gmail.com"] }, "a@mail.gmail.com")).toBe("não pode ser de «mail.gmail.com»");
    expect(reason(mail, { blockedDomains: ["gmail.com"] }, "a@notgmail.com")).toBeNull();
    expect(() => parseRules(mail, { blockedDomains: ["não é domínio"] })).toThrow(RulesError);
  });

  it("telefone internacional ou só dígitos", () => {
    expect(run(tel, { phoneFormat: "INTERNATIONAL" }, "912 345 678")).toBe("+351 912 345 678");
    expect(run(tel, { phoneFormat: "INTERNATIONAL" }, "00351 21-123-4567")).toBe("+351 211 234 567");
    expect(run(tel, { phoneFormat: "INTERNATIONAL" }, "+44 20 7946 0958")).toBe("+442079460958");
    expect(run(tel, { phoneFormat: "DIGITS" }, "(+351) 912.345.678")).toBe("+351912345678");
    expect(run(tel, { phoneFormat: "INTERNATIONAL" }, "ext. 23")).toBe("ext. 23");
    expect(reason(tel, { phoneFormat: "INTERNATIONAL" }, "ext. 23")).toBe("não é um telefone válido");
  });

  it("URL com https://", () => {
    expect(run(url, { trim: true, addHttps: true }, " globaltoner.pt ")).toBe("https://globaltoner.pt");
    expect(run(url, { addHttps: true }, "http://a.pt")).toBe("http://a.pt");
  });
});

describe("regras dos campos: validar as regras", () => {
  it("recusa chaves de outro tipo, máscaras e valores por omissão que não servem", () => {
    expect(() => parseRules(TEXT, { decimals: 2 })).toThrow("Regras que não se aplicam a este tipo de campo: decimals");
    expect(() => parseRules(TEXT, { format: "MASK" })).toThrow(RulesError);
    expect(() => parseRules(TEXT, { format: "MASK", mask: "---" })).toThrow(RulesError);
    expect(() => parseRules(TEXT, { mask: "999" })).toThrow("A máscara só se usa com o formato «máscara»");
    expect(() => parseRules(TEXT, { minLength: 5, maxLength: 2 })).toThrow(RulesError);
    expect(() => parseRules({ ...TEXT, maxLength: 10 }, { maxLength: 11 })).toThrow(RulesError);
    expect(() => parseRules({ ...TEXT, baseRequired: true }, { default: "x" })).toThrow(RulesError);
    expect(() => parseRules(TEXT, { case: "SENTENCES" })).toThrow(RulesError);
    expect(() => parseRules(TEXT, { format: "NIF", default: "123" })).toThrow("O valor por omissão não é um NIF válido");
    expect(() => parseRules({ kind: "SELECT", label: "x", options: ["A"] }, { default: "B" })).toThrow("O valor por omissão não é uma das opções");
    expect(() => parseRules({ kind: "MULTISELECT", label: "x", options: ["A", "B"] }, { maxChoices: 3 })).toThrow(RulesError);
    expect(() => parseRules(TEXT, "x")).toThrow(RulesError);
  });

  it("normaliza: só fica o que está ligado, o valor por omissão já transformado", () => {
    expect(parseRules(TEXT, { trim: false, case: "", required: true, default: "  lisboa ", collapseSpaces: true })).toEqual({ required: true, collapseSpaces: true, default: " lisboa " });
    expect(parseRules(TEXT, { trim: true, case: "TITLE", default: "  lisboa " })).toEqual({ trim: true, case: "TITLE", default: "Lisboa" });
    expect(parseRules({ ...TEXT, baseRequired: true }, { required: true })).toEqual({});
    expect(parseRules({ kind: "NUMBER", label: "n", storage: "float" }, { decimals: 1, default: 2.26 })).toEqual({ decimals: 1, default: 2.3 });
    expect(parseRules(TEXT, null)).toEqual({});
  });

  it("transforma ou não; igualdade dos valores", () => {
    expect(hasTransforms({ required: true, minLength: 2 })).toBe(false);
    expect(hasTransforms({ case: "UPPER" })).toBe(true);
    expect(hasTransforms({ decimals: 0 })).toBe(true);
    expect(sameValue("", null)).toBe(true);
    expect(sameValue(new Prisma.Decimal("1.50"), 1.5)).toBe(true);
    expect(sameValue(new Date("2026-01-01T00:00:00Z"), "2026-01-01T00:00:00.000Z")).toBe(true);
    expect(sameValue("a", "A")).toBe(false);
    expect(sameValue(["a"], ["a"])).toBe(true);
  });
});
