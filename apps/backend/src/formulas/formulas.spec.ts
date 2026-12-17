import { FUNCTIONS, FormulaError, Node, Value, clockNow, compile, dates, evaluate, fromEngineValue, parse, signature, toEngineValue } from "@opencrm/formulas";

/**
 * Motor das fórmulas (Fase F2a, packages/formulas): analisador, tipos, intérprete e catálogo. O pacote não tem testes
 * próprios: correm aqui, com o resto do backend.
 */

// 14/12/2026 às 10:00 em Lisboa (inverno: UTC+0).
const NOW = clockNow(new Date("2026-12-14T10:00:00Z"));
const day = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

function run(source: string, fields: Record<string, Value> = {}, value?: Value): Value {
  return evaluate(compile(source), { fields: new Map(Object.entries(fields)), value, now: NOW });
}
function error(fn: () => unknown): FormulaError {
  try {
    fn();
  } catch (err) {
    if (err instanceof FormulaError) return err;
    throw err;
  }
  throw new Error("não deu erro");
}

describe("fórmulas: analisador", () => {
  it("números com vírgula, texto com aspas dobradas, VERDADEIRO/FALSO, VALOR, campos e = no início", () => {
    expect(run("1,5 + 2")).toBe(3.5);
    expect(run('"diz ""olá"""')).toBe('diz "olá"');
    expect(run("VERDADEIRO")).toBe(true);
    expect(run("falso")).toBe(false);
    expect(run("VALOR & {nome}", { nome: "B" }, "A")).toBe("AB");
    expect(run("={ NOME }", { nome: "x" })).toBe("x");
    expect(run("verdadeiro()")).toBe(true);
  });

  it("precedência: comparação < & < + - < * / < sinal < ^ (à direita)", () => {
    expect(run("1 + 2 * 3")).toBe(7);
    expect(run("(1 + 2) * 3")).toBe(9);
    expect(run("2 ^ 3 ^ 2")).toBe(512);
    expect(run("-2 ^ 2")).toBe(-4);
    expect(run('1 + 1 & "x"')).toBe("2x");
    expect(run("1 + 1 = 2")).toBe(true);
    expect(run("2 * -3")).toBe(-6);
  });

  it("erros de sintaxe com a posição", () => {
    const cases: [string, string, number][] = [
      ["1.5", "O ponto não é a separação decimal", 1],
      ["SE(1,5,2)", "ponto e vírgula", 6],
      ['"abc', "Falta fechar as aspas", 0],
      ["{nome", "Falta fechar a chaveta", 0],
      ["{nome fiscal}", "Nome de campo inválido", 0],
      ["SOMA(1; 2", "Falta um «)» ou um «;» na função SOMA", 9],
      ["(1 + 2", "Falta um «)»", 6],
      ["1 + 2)", "Há um «)» a mais", 5],
      ["1 +", "acaba a meio", 3],
      ["nome", "os campos escrevem-se entre chavetas ({nome})", 0],
      ["", "A fórmula está vazia", 0],
      ["1 $ 2", "Carácter inesperado: «$»", 2],
      ["1 2", "Esperava o fim da fórmula", 2],
    ];
    for (const [source, message, start] of cases) {
      const err = error(() => parse(source));
      expect({ source, message: err.message, start: err.start, stage: err.stage }).toEqual({ source, message: expect.stringContaining(message), start, stage: "syntax" });
    }
  });

  it("limites: tamanho e profundidade", () => {
    expect(error(() => parse("1+".repeat(1000) + "1")).message).toContain("mais de 2000 caracteres");
    expect(error(() => parse("(".repeat(70) + "1" + ")".repeat(70))).message).toContain("mais de 64 níveis");
    expect(error(() => parse("-".repeat(70) + "1")).message).toContain("mais de 64 níveis");
    expect(parse("(".repeat(60) + "1" + ")".repeat(60))).toBeTruthy();
  });
});

describe("fórmulas: tipos", () => {
  const fields = new Map([
    ["nome", "TEXT" as const],
    ["valor", "CURRENCY" as const],
    ["inicio", "DATE" as const],
    ["ativo", "BOOLEAN" as const],
    ["tags", "MULTISELECT" as const],
  ]);
  const typeError = (source: string, options: Parameters<typeof compile>[1] = {}) => error(() => compile(source, { fields, ...options }));

  it("campos que não existem, o próprio campo e VALOR onde não há", () => {
    expect(typeError("{nada}").message).toContain("O campo {nada} não existe");
    expect(typeError("{nome}", { self: "nome" }).message).toContain("usa VALOR");
    expect(typeError("VALOR + 1", { valueKind: null }).message).toContain("Aqui não há VALOR");
    expect(typeError("{nada}").start).toBe(0);
  });

  it("funções: existem, número e tipo dos argumentos", () => {
    expect(typeError("XPTO(1)").message).toContain("A função XPTO não existe");
    expect(typeError("ARREDONDAR()").message).toContain("de 1 a 2 argumento(s) e tem 0");
    expect(typeError("ABS(1; 2)").message).toContain("leva 1 argumento(s)");
    expect(typeError("MIN()").message).toContain("pelo menos 1");
    expect(typeError("DATA(2026; 1)").message).toContain("DATA leva um texto, ou o ano, o mês e o dia");
    const e = typeError('ARREDONDAR({nome}; 2)');
    expect(e.message).toContain("«número» é número e recebeu texto (para converter, usa NUMERO)");
    expect(e.start).toBe(11);
    expect(typeError('SOMAR_DIAS("2026-01-01"; 2)').message).toContain("usa DATA");
    expect(typeError("SE({valor}; 1; 2)").message).toContain("«condição» é sim/não e recebeu número");
  });

  it("operadores", () => {
    expect(typeError('{nome} + 1').message).toContain("Não se fazem contas com texto");
    expect(typeError('{valor} = "a"').message).toContain("Não se compara número com texto");
    expect(typeError("{inicio} + {inicio}").message).toContain("Não se somam duas datas");
    expect(typeError("1 - {inicio}").message).toContain("Não se tira uma data a um número");
    expect(typeError("{inicio} * 2").message).toContain("Com datas só se soma e subtrai");
    expect(typeError("-{nome}").message).toContain("só se põe à frente de números");
    expect(typeError("{ativo} * 2").message).toContain("Não se fazem contas com sim/não");
    expect(compile("{inicio} + 30", { fields }).type).toBe("date");
    expect(compile("{inicio} - {inicio}", { fields }).type).toBe("number");
    expect(compile('{valor} & ""', { fields }).type).toBe("text");
    expect(compile("ESQUERDA({valor}; 2)", { fields }).type).toBe("text");
  });

  it("tipo do resultado: o dos ramos; o esperado pelo uso", () => {
    expect(compile('SE({ativo}; "a"; "b")', { fields }).type).toBe("text");
    expect(compile('SE({ativo}; "a")', { fields }).type).toBe("text");
    expect(compile('SE({ativo}; "a"; 1)', { fields }).type).toBe("any");
    expect(compile("SE_VAZIO({valor}; 0)", { fields }).type).toBe("number");
    expect(error(() => compile("{valor} * 2", { fields, expect: "text" })).message).toContain("A fórmula dá número e aqui precisa de texto");
    expect(compile('SE({ativo}; "a"; 1)', { fields, expect: "text" }).type).toBe("any");
  });

  it("sem os campos (só a sintaxe), qualquer campo serve; as dependências", () => {
    const c = compile("{a} + {b} * VALOR");
    expect([...c.fields].sort()).toEqual(["a", "b"]);
    expect(c.usesValue).toBe(true);
    expect(compile("HOJE()").usesValue).toBe(false);
  });
});

describe("fórmulas: avaliação", () => {
  it("15 algarismos significativos, como o Excel", () => {
    expect(run("0,1 + 0,2")).toBe(0.3);
    expect(run("1 - 0,9")).toBe(0.1);
    expect(run("3 * 1,1")).toBe(3.3);
    expect(run("1 / 3")).toBe(0.333333333333333);
  });

  it("vazio: 0 nas contas, \"\" no texto, só igual a vazio", () => {
    expect(run("{x} + 1")).toBe(1);
    expect(run('{x} & "a"')).toBe("a");
    expect(run('{x} = ""')).toBe(true);
    expect(run("{x} = 0")).toBe(false);
    expect(run("{x} <> 0")).toBe(true);
    expect(run("{x} > 0")).toBe(false);
    expect(run("{x} < 0")).toBe(false);
  });

  it("comparações: texto sem distinguir maiúsculas (mas com acentos), datas, listas", () => {
    expect(run('"Lisboa" = "LISBOA"')).toBe(true);
    expect(run('"é" = "e"')).toBe(false);
    expect(run('"a" < "b"')).toBe(true);
    expect(run("{a} = {b}", { a: day(2026, 1, 1), b: day(2026, 1, 1) })).toBe(true);
    expect(run("{a} < {b}", { a: day(2026, 1, 1), b: day(2026, 1, 2) })).toBe(true);
    expect(run("{a} = {b}", { a: ["x", "y"], b: ["y", "x"] })).toBe(true);
    expect(run("FALSO < VERDADEIRO")).toBe(true);
    expect(error(() => run("{a} < {b}", { a: 1, b: "1" })).message).toContain("não se compara número com texto");
    expect(error(() => run("{a} < {b}", { a: ["x"], b: ["y"] })).message).toContain("as listas só se comparam");
    expect(run("{a} = {b}", { a: 1, b: "1" })).toBe(false);
  });

  it("datas: somar e subtrair dias", () => {
    expect(run("{d} + 30", { d: day(2026, 12, 14) })).toEqual(day(2027, 1, 13));
    expect(run("2 + {d}", { d: day(2026, 12, 14) })).toEqual(day(2026, 12, 16));
    expect(run("{d} - 1", { d: day(2026, 3, 1) })).toEqual(day(2026, 2, 28));
    expect(run("{b} - {a}", { a: day(2026, 1, 1), b: day(2026, 3, 1) })).toBe(59);
    expect(error(() => run("{a} + {b}", { a: day(2026, 1, 1), b: day(2026, 1, 1) })).message).toContain("não se somam duas datas");
  });

  it("erros ao avaliar, com a posição da função; SE_ERRO apanha-os", () => {
    const e = error(() => run("1 + 10 / {x}"));
    expect(e).toMatchObject({ message: "divisão por zero", stage: "eval", start: 4, end: 12 });
    expect(error(() => run('NUMERO("abc")')).message).toBe("NUMERO: «abc» não é um número");
    expect(error(() => run("ARREDONDAR({x}; 2)", { x: "a" })).message).toContain("ARREDONDAR: esperava um número e recebeu o texto «a» (para converter, usa NUMERO)");
    expect(run('SE_ERRO(1 / 0; "sem")')).toBe("sem");
    expect(run("SE_ERRO(4 / 2; 0)")).toBe(2);
    expect(error(() => run("10 ^ 400")).message).toContain("grande demais");
    expect(error(() => run("(-8) ^ 0,5")).message).toContain("raiz de um número negativo");
    expect(error(() => run("0 ^ -1")).message).toContain("divisão por zero");
  });

  it("limites: passos e tamanho dos textos (que SE_ERRO não esconde)", () => {
    // Com 2000 caracteres não se chega aos 10000 passos (a linguagem não tem ciclos): a árvore faz-se à mão.
    const one: Node = { type: "number", value: 1, start: 0, end: 1 };
    const pair: Node = { type: "binary", op: "+", left: one, right: one, start: 0, end: 1 };
    const ast: Node = { type: "call", name: "SOMA", args: Array.from({ length: 4000 }, () => pair), start: 0, end: 1, nameEnd: 4 };
    expect(error(() => evaluate({ ast }, { now: NOW })).message).toContain("passou de 10000 passos");
    const guarded: Node = { type: "call", name: "SE_ERRO", args: [ast, { type: "number", value: 0, start: 0, end: 1 }], start: 0, end: 1, nameEnd: 7 };
    expect(error(() => evaluate({ ast: guarded }, { now: NOW })).message).toContain("passou de 10000 passos");
    expect(error(() => run('SUBSTITUIR({t}; "a"; "aaaaaaaaaa")', { t: "a".repeat(2000) })).message).toContain("passa de 10000 caracteres");
    expect(error(() => run("{t} & {t}", { t: "a".repeat(6000) })).message).toContain("passa de 10000 caracteres");
  });

  it("SE, E e OU só avaliam o que precisam", () => {
    expect(run('SE(VERDADEIRO; 1; 1 / 0)')).toBe(1);
    expect(run("E(FALSO; 1 / 0 = 1)")).toBe(false);
    expect(run("OU(VERDADEIRO; 1 / 0 = 1)")).toBe(true);
    expect(run('SE(FALSO; 1)')).toBeNull();
    expect(run("ESCOLHER(2; 1 / 0; 7)")).toBe(7);
    expect(error(() => run("ESCOLHER(3; 1; 2)")).message).toContain("O índice tem de ser um número inteiro de 1 a 2");
  });
});

describe("fórmulas: catálogo", () => {
  it("cada função tem categoria, descrição, exemplo e assinatura", () => {
    expect(FUNCTIONS.size).toBeGreaterThanOrEqual(70);
    for (const def of FUNCTIONS.values()) {
      expect({ name: def.name, ok: Boolean(def.category && def.description && def.example) }).toEqual({ name: def.name, ok: true });
      expect(def.name).toMatch(/^[A-Z_]+$/);
    }
    expect(signature(FUNCTIONS.get("ARREDONDAR")!)).toBe("ARREDONDAR(número; [casas])");
    expect(signature(FUNCTIONS.get("JUNTAR")!)).toBe("JUNTAR(separador; valor1; valor2; …)");
  });

  it("os exemplos do catálogo que mostram o resultado batem certo", () => {
    for (const def of FUNCTIONS.values()) {
      const [formula, expected] = def.example.split(" → ");
      if (!expected) continue;
      const got = run(formula);
      const shown = typeof got === "string" ? `"${got}"` : typeof got === "number" ? String(got).replace(".", ",") : typeof got === "boolean" ? (got ? "VERDADEIRO" : "FALSO") : String(got);
      expect({ formula, got: shown }).toEqual({ formula, got: expected });
    }
  });

  it("texto", () => {
    expect(run('INICIAIS("JOÃO DOS SANTOS E SILVA")')).toBe("João dos Santos e Silva");
    expect(run('NOME_EMPRESA("gráfica ABC, s.a.")')).toBe("Gráfica ABC, S.A.");
    expect(run('APARAR("  a \n  b  ")')).toBe("a b");
    expect(run('ESQUERDA("ação")')).toBe("a");
    expect(run('DIREITA("ação"; 0)')).toBe("");
    expect(run('SEG_TEXTO("Lisboa"; 5; 10)')).toBe("oa");
    expect(run("TAMANHO({l})", { l: ["a", "b"] })).toBe(2);
    expect(run('TAMANHO("ação")')).toBe(4);
    expect(run('SUBSTITUIR("abc"; ""; "x")')).toBe("abc");
    expect(run('CONTEM({l}; "B")', { l: ["a", "b"] })).toBe(true);
    expect(run('CONTEM("Conceição"; "CONCEICAO")')).toBe(true);
    expect(run('COMECA_POR("Órgão"; "or")')).toBe(true);
    expect(run('JUNTAR(" / "; {l}; {x}; "c")', { l: ["a", "b"] })).toBe("a / b / c");
    expect(run('MASCARA("12ab"; "99-AA")')).toBe("12-ab");
    expect(run('MASCARA("123"; "99-AA")')).toBe("123");
    expect(error(() => run('MASCARA("1"; "--")')).message).toContain("pelo menos um 9, A ou #");
    expect(run('MASCARA_VALIDA("12ab"; "99-AA")')).toBe(true);
    expect(run('EMAIL_VALIDO("a b@c.pt")')).toBe(false);
    expect(run('URL("http://x.pt")')).toBe("http://x.pt");
  });

  it("Portugal", () => {
    expect(run('NIF_VALIDO("PT 123 456 788")')).toBe(false);
    expect(run('NIF("12 34")')).toBe("12 34");
    expect(run('CODIGO_POSTAL_VALIDO("1000001")')).toBe(true);
    expect(run('CODIGO_POSTAL_VALIDO("100-001")')).toBe(false);
    expect(run('IBAN_VALIDO("PT50 0002 0123 1234 5678 9015 5")')).toBe(false);
    expect(run('MATRICULA_VALIDA("12-34-56")')).toBe(false);
    expect(run('TELEFONE_PT("00351 912345678")')).toBe("+351 912 345 678");
    expect(run('TELEFONE_PT("ext. 12")')).toBe("ext. 12");
  });

  it("números: arredondamentos exatos, múltiplos, negativos e casas negativas", () => {
    expect(run("ARREDONDAR(1,005; 2)")).toBe(1.01);
    expect(run("ARREDONDAR(-2,5)")).toBe(-3);
    expect(run("ARREDONDAR(1234,5; -2)")).toBe(1200);
    expect(run("ARRED_CIMA(-2,341; 2)")).toBe(-2.34);
    expect(run("ARRED_BAIXO(-2,341; 2)")).toBe(-2.35);
    expect(run("ARRED_MULTIPLO(1,23; 0,05)")).toBe(1.25);
    expect(run("MULTIPLO_BAIXO(-7; 5)")).toBe(-10);
    expect(error(() => run("ARRED_MULTIPLO(1; 0)")).message).toContain("o múltiplo tem de ser maior do que zero");
    expect(error(() => run("ARREDONDAR(1; 1,5)")).message).toContain("As casas tem de ser um número inteiro");
    expect(run("MIN({x}; 3; 2)")).toBe(2);
    expect(run("MAX({x})")).toBeNull();
    expect(run("SOMA(0,1; 0,2; {x})")).toBe(0.3);
    expect(run("MEDIA(1; {x}; 2)")).toBe(1.5);
    expect(run("RESTO(-10; 3)")).toBe(2);
    expect(run("RESTO(10; -3)")).toBe(-2);
    expect(error(() => run("RESTO(1; 0)")).message).toContain("divisão por zero");
  });

  it("datas: dias, meses, fim do mês, dia da semana", () => {
    expect(run("HOJE()")).toEqual(day(2026, 12, 14));
    expect(run("AGORA()")).toEqual(new Date(Date.UTC(2026, 11, 14, 10)));
    expect(run("DIA_SEMANA(HOJE())")).toBe(1); // segunda
    expect(run("DIA_SEMANA(DATA(2026; 12; 13))")).toBe(7); // domingo
    expect(run("SOMAR_MESES(DATA(2024; 1; 31); 1)")).toEqual(day(2024, 2, 29));
    expect(run("SOMAR_MESES(DATA(2026; 3; 31); -1)")).toEqual(day(2026, 2, 28));
    expect(run("FIM_DO_MES(DATA(2026; 2; 10))")).toEqual(day(2026, 2, 28));
    expect(run("FIM_DO_MES(DATA(2026; 11; 10); 3)")).toEqual(day(2027, 2, 28));
    expect(run("DIAS_ENTRE(DATA(2026; 12; 31); DATA(2026; 12; 1))")).toBe(-30);
    expect(run("ANO({x})")).toBeNull();
    expect(run("DATA(2026; 13; 1)")).toEqual(day(2027, 1, 1));
    expect(run('DATA("25/12/2026 14:30")')).toEqual(new Date(Date.UTC(2026, 11, 25, 14, 30)));
    expect(run('DATA("2026-02-28")')).toEqual(day(2026, 2, 28));
    expect(error(() => run('DATA("2026-02-30")')).message).toContain("não é uma data");
    expect(run('ARRED_HORA(DATA("14/12/2026 10:08"); 15)')).toEqual(new Date(Date.UTC(2026, 11, 14, 10, 15)));
  });

  it("feriados nacionais e dias úteis", () => {
    // Páscoa: 2026-04-05, 2027-03-28, 2030-04-21.
    expect(dates.easter(2026)).toEqual(day(2026, 4, 5));
    expect(dates.easter(2027)).toEqual(day(2027, 3, 28));
    expect(dates.easter(2030)).toEqual(day(2030, 4, 21));
    expect([...dates.holidays(2026)].sort()).toEqual([
      "2026-01-01",
      "2026-04-03",
      "2026-04-05",
      "2026-04-25",
      "2026-05-01",
      "2026-06-04",
      "2026-06-10",
      "2026-08-15",
      "2026-10-05",
      "2026-11-01",
      "2026-12-01",
      "2026-12-08",
      "2026-12-25",
    ]);
    expect(run("FERIADO(DATA(2027; 5; 27))")).toBe(true); // Corpo de Deus 2027
    expect(run("FERIADO(DATA(2026; 2; 17))")).toBe(false); // Carnaval não conta
    expect(run("DIA_UTIL(DATA(2026; 12; 8))")).toBe(false);
    expect(run("SOMAR_DIAS_UTEIS(DATA(2026; 12; 24); 1)")).toEqual(day(2026, 12, 28));
    expect(run("SOMAR_DIAS_UTEIS(DATA(2026; 12; 28); -1)")).toEqual(day(2026, 12, 24));
    expect(run("SOMAR_DIAS_UTEIS(DATA(2026; 4; 2); 1)")).toEqual(day(2026, 4, 6)); // Sexta-feira Santa
    expect(run("DIAS_UTEIS_ENTRE(DATA(2026; 12; 1); DATA(2026; 12; 31))")).toBe(20);
    expect(run("DIAS_UTEIS_ENTRE(DATA(2026; 12; 31); DATA(2026; 12; 1))")).toBe(-20);
    expect(error(() => run("SOMAR_DIAS_UTEIS(HOJE(); 100000)")).message).toContain("Os dias tem de ser");
  });

  it("lógica e conversões", () => {
    expect(run("NAO(VAZIO({x}))")).toBe(false);
    expect(run('SE_VAZIO({x}; "nada")')).toBe("nada");
    expect(run('SE_VAZIO("  "; "nada")')).toBe("nada");
    expect(run('TEXTO(1234,5; "#.##0,00")')).toBe("1.234,50");
    expect(run('TEXTO(-0,5; "0,0")')).toBe("-0,5");
    expect(run('TEXTO(7; "000")')).toBe("007");
    expect(run('TEXTO(0,125; "0,0%")')).toBe("12,5%");
    expect(run('TEXTO(DATA(2026; 1; 5); "d/m/aa")')).toBe("5/1/26");
    expect(run('TEXTO(DATA("05/01/2026 09:07"); "dd-mm-aaaa hh:mm")')).toBe("05-01-2026 09:07");
    expect(run("TEXTO(VERDADEIRO)")).toBe("Sim");
    expect(run("TEXTO(1234567,5)")).toBe("1234567,5");
    expect(error(() => run('TEXTO(1; "x")')).message).toContain("formato de número desconhecido");
    expect(run('NUMERO("1.234,56")')).toBe(1234.56);
    expect(run('NUMERO("1234.56")')).toBe(1234.56);
    expect(run('NUMERO("")')).toBeNull();
    expect(error(() => run('NUMERO("1.23,4")')).message).toContain("não é um número");
  });
});

describe("fórmulas: valores dos campos", () => {
  it("data e hora: passa para o relógio de Lisboa e volta (também no verão e na mudança da hora)", () => {
    const summer = new Date("2026-07-01T09:30:00Z"); // 10:30 em Lisboa
    const clock = toEngineValue("DATETIME", summer) as Date;
    expect(clock).toEqual(new Date(Date.UTC(2026, 6, 1, 10, 30)));
    expect(fromEngineValue("DATETIME", clock)).toEqual(summer);
    // 29/03/2026: às 01:00 UTC passa de 01:00 para 02:00 em Lisboa.
    expect(toEngineValue("DATETIME", new Date("2026-03-29T00:59:00Z"))).toEqual(new Date(Date.UTC(2026, 2, 29, 0, 59)));
    expect(toEngineValue("DATETIME", new Date("2026-03-29T01:00:00Z"))).toEqual(new Date(Date.UTC(2026, 2, 29, 2, 0)));
    expect(fromEngineValue("DATETIME", new Date(Date.UTC(2026, 2, 29, 2, 0)))).toEqual(new Date("2026-03-29T01:00:00Z"));
    // Somar um dia de relógio atravessa a mudança da hora sem mudar a hora do relógio.
    const before = toEngineValue("DATETIME", new Date("2026-03-28T09:00:00Z")) as Date;
    expect(fromEngineValue("DATETIME", run("{d} + 1", { d: before }))).toEqual(new Date("2026-03-29T08:00:00Z"));
  });

  it("data: o dia guardado; textos ISO; números de Decimal e de texto", () => {
    expect(toEngineValue("DATE", new Date("2026-12-14T00:00:00Z"))).toEqual(day(2026, 12, 14));
    expect(toEngineValue("DATE", "2026-12-14")).toEqual(day(2026, 12, 14));
    expect(fromEngineValue("DATE", new Date(Date.UTC(2026, 11, 14, 15)))).toEqual(day(2026, 12, 14));
    expect(toEngineValue("NUMBER", { toNumber: () => 12.5 })).toBe(12.5);
    expect(toEngineValue("NUMBER", "12.50")).toBe(12.5);
    expect(toEngineValue("MULTISELECT", "a")).toEqual(["a"]);
    expect(toEngineValue("TEXT", 5)).toBe("5");
  });

  it("o resultado tem de ser do tipo do campo", () => {
    expect(() => fromEngineValue("TEXT", 5)).toThrow("a fórmula deu número e o campo é texto (para converter, usa TEXTO)");
    expect(() => fromEngineValue("NUMBER", 1.5, { integer: true })).toThrow("só aceita números inteiros");
    expect(fromEngineValue("NUMBER", 2, { integer: true })).toBe(2);
    expect(fromEngineValue("TEXT", null)).toBeNull();
  });
});
