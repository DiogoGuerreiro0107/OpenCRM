import { FUNCTIONS, FormulaError, MAX_STEPS, UserFunctionSource, Value, buildUserFunctions, clockNow, compile, evaluate, parse, signature } from "@opencrm/formulas";

/** Funções do utilizador no motor (Fase F3a): parâmetros, avaliação, catálogo (ciclos, ordem, volátil, profundidade). */

const NOW = clockNow(new Date("2026-12-14T10:00:00Z"));

const fn = (name: string, params: [string, UserFunctionSource["returns"]][], body: string, returns: UserFunctionSource["returns"] = "any"): UserFunctionSource => ({
  name,
  params: params.map(([n, type]) => ({ name: n, type })),
  returns,
  description: `A função ${name}.`,
  body,
});

function build(...sources: UserFunctionSource[]) {
  return buildUserFunctions(sources);
}
function run(source: string, functions: ReadonlyMap<string, never> | Map<string, unknown>, fields: Record<string, Value> = {}): Value {
  const fns = functions as never;
  return evaluate(compile(source, { functions: fns }), { fields: new Map(Object.entries(fields)), now: NOW, functions: fns });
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

const IVA = fn("PRECO_COM_IVA", [["preco", "number"], ["taxa", "number"]], "ARREDONDAR(preco * (1 + taxa); 2)", "number");

describe("funções do utilizador: parâmetros no analisador e nos tipos", () => {
  it("um nome solto que é parâmetro dá um nó param (sem distinguir maiúsculas); sem params, continua a ser erro", () => {
    expect(parse("Preco * 2", { params: ["preco"] })).toMatchObject({ type: "binary", left: { type: "param", name: "PRECO" } });
    expect(error(() => parse("preco * 2")).message).toContain("os campos escrevem-se entre chavetas");
    const e = error(() => parse("preco * custo", { params: ["preco", "taxa"] }));
    expect(e.message).toBe("«custo» não é um parâmetro da função (preco, taxa); as funções levam parênteses");
    expect([e.start, e.end]).toEqual([8, 13]);
    expect(error(() => parse("x", { params: [] })).message).toContain("(não tem parâmetros)");
  });

  it("o corpo não lê campos nem VALOR", () => {
    expect(build(fn("A", [], "{nif} & \"x\"")).errors.get("A")?.message).toBe("Uma função só lê os seus parâmetros: em vez de {nif}, recebe o valor num parâmetro");
    expect(build(fn("B", [], "VALOR")).errors.get("B")?.message).toBe("Numa função não há VALOR: o que a função precisa recebe-o nos parâmetros");
  });

  it("os tipos dos parâmetros contam, e o resultado tem de servir para o tipo declarado", () => {
    const bad = build(fn("A", [["t", "text"]], "t * 2")).errors.get("A");
    expect(bad?.message).toContain("Não se fazem contas com texto");
    expect(build(fn("B", [["n", "number"]], "n & \"€\"", "number")).errors.get("B")?.message).toBe("A fórmula dá texto e a função diz que dá número");
    expect(build(fn("C", [["n", "any"]], "n", "number")).errors.size).toBe(0);
  });

  it("uma chamada verifica o número e os tipos dos argumentos como nas pré-definidas", () => {
    const { functions } = build(IVA);
    expect(signature(functions.get("PRECO_COM_IVA")!)).toBe("PRECO_COM_IVA(preco; taxa)");
    expect(error(() => compile("PRECO_COM_IVA(1)", { functions })).message).toBe("PRECO_COM_IVA leva 2 argumento(s) e tem 1");
    expect(error(() => compile('PRECO_COM_IVA("a"; 1)', { functions })).message).toBe("PRECO_COM_IVA: «preco» é número e recebeu texto (para converter, usa NUMERO)");
    expect(compile("PRECO_COM_IVA(100; 0,23)", { functions }).type).toBe("number");
  });
});

describe("funções do utilizador: avaliação", () => {
  it("corre o corpo com os argumentos, e uma função pode chamar outra", () => {
    const { functions, errors } = build(IVA, fn("TOTAL", [["qtd", "number"], ["preco", "number"]], "PRECO_COM_IVA(qtd * preco; 0,23)", "number"));
    expect(errors.size).toBe(0);
    expect(run("PRECO_COM_IVA(100; 0,23)", functions)).toBe(123);
    expect(run("TOTAL({qtd}; 9,99)", functions, { qtd: 3 })).toBe(36.86);
    // Os parâmetros de uma não se veem na outra: o mesmo nome em cada uma.
    expect(run("TOTAL(2; PRECO_COM_IVA(10; 0))", functions)).toBe(24.6);
  });

  it("os argumentos são os da chamada: um campo, uma conta, vazio", () => {
    const { functions } = build(fn("DOBRO", [["x", "number"]], "x * 2", "number"), fn("OU_ZERO", [["x", "any"]], "SE_VAZIO(x; 0)"));
    expect(run("DOBRO({a} + 1)", functions, { a: 4 })).toBe(10);
    expect(run("OU_ZERO({nada})", functions)).toBe(0);
    expect(run("OU_ZERO(\"\")", functions)).toBe(0);
  });

  it("as funções preguiçosas (SE, SE_ERRO) dentro do corpo também leem os parâmetros", () => {
    const { functions } = build(fn("POSITIVO", [["x", "number"]], "SE(x > 0; x; 0)", "number"), fn("SEGURO", [["a", "number"], ["b", "number"]], "SE_ERRO(a / b; 0)", "number"));
    expect(run("POSITIVO(5)", functions)).toBe(5);
    expect(run("POSITIVO(-5)", functions)).toBe(0);
    expect(run("SEGURO(6; 3)", functions)).toBe(2);
    expect(run("SEGURO(6; 0)", functions)).toBe(0);
  });

  it("um erro dentro do corpo aparece na chamada, com o nome da função e a posição da chamada", () => {
    const { functions } = build(fn("DIV", [["a", "number"], ["b", "number"]], "a / b", "number"), fn("META", [["x", "number"]], "DIV(x; 0)", "number"));
    const e = error(() => run("1 + DIV(1; 0)", functions));
    expect(e.message).toBe("DIV: divisão por zero");
    expect([e.start, e.end]).toEqual([4, 13]);
    expect(error(() => run("META(5)", functions)).message).toBe("META: DIV: divisão por zero");
    // SE_ERRO apanha-o, como os outros.
    expect(run('SE_ERRO(DIV(1; 0); "-")', functions)).toBe("-");
  });

  it("um resultado de outro tipo que não o declarado é erro (com «qualquer» a meio)", () => {
    const { functions } = build(fn("NUM", [["x", "any"]], "x", "number"));
    expect(run("NUM(3)", functions)).toBe(3);
    expect(run("NUM({nada})", functions)).toBeNull();
    expect(error(() => run('NUM("três")', functions)).message).toBe("NUM devia dar número e deu texto");
  });

  it("os passos do corpo contam para o limite da fórmula", () => {
    // D10(1) dá 21 passos e F2(1) (dez D10) 221: 50 chamadas a F2 passam dos 10 000, 40 não.
    const d10 = Array.from({ length: 10 }, () => "x").join(" + ");
    const f2 = Array.from({ length: 10 }, () => "D10(x)").join(" + ");
    const { functions } = build(fn("D10", [["x", "number"]], d10, "number"), fn("F2", [["x", "number"]], f2, "number"));
    const calls = Array.from({ length: 50 }, () => "F2(1)").join(" + ");
    expect(MAX_STEPS).toBe(10_000);
    const e = error(() => run(calls, functions));
    expect(e.message).toBe(`A fórmula passou de ${MAX_STEPS} passos`);
    // A posição é a de uma chamada na fórmula (lá para o fim), não a do corpo (que tem 80 caracteres).
    expect(e.start).toBeGreaterThan(100);
    expect(calls.slice(e.start, e.end)).toBe("F2(1)");
    expect(run(Array.from({ length: 40 }, () => "F2(1)").join(" + "), functions)).toBe(4000);
  });
});

describe("funções do utilizador: o catálogo", () => {
  it("verifica pela ordem das dependências, seja qual for a ordem em que vêm", () => {
    const { functions, errors } = build(fn("C", [], "B() + 1", "number"), fn("B", [], "A() * 2", "number"), fn("A", [], "1", "number"));
    expect(errors.size).toBe(0);
    expect(run("C()", functions)).toBe(3);
    expect([...functions.get("C")!.uses!].sort()).toEqual(["A", "B"]);
    expect(functions.get("C")!.category).toBe("Do utilizador");
  });

  it("recusa os ciclos com o caminho, e as que usam uma função com erro", () => {
    const { errors, functions } = build(fn("A", [], "B()"), fn("B", [], "A()"), fn("C", [], "A()"), fn("D", [], "D()"), fn("OK", [], "1"));
    expect(errors.get("A")?.message).toBe("Chama-se a si própria: A → B → A");
    expect(errors.get("B")?.message).toBe("Chama-se a si própria: A → B → A");
    expect(errors.get("C")?.message).toBe("Usa a função A, que tem um erro");
    expect(errors.get("D")?.message).toBe("Chama-se a si própria: D → D");
    expect(functions.has("OK")).toBe(true);
    expect(functions.has("A")).toBe(false);
  });

  it("volátil quando chama HOJE ou AGORA, mesmo através de outra função", () => {
    const { functions } = build(fn("AMANHA", [], "HOJE() + 1", "date"), fn("DEPOIS", [["n", "number"]], "AMANHA() + n", "date"), fn("FIXA", [], "DATA(2026; 1; 1)", "date"));
    expect(functions.get("AMANHA")!.volatile).toBe(true);
    expect(functions.get("DEPOIS")!.volatile).toBe(true);
    expect(functions.get("FIXA")!.volatile).toBe(false);
    expect(compile("DEPOIS(2)", { functions }).volatile).toBe(true);
    expect(compile("FIXA()", { functions }).volatile).toBe(false);
  });

  it("até 8 níveis de funções umas dentro das outras", () => {
    const chain = Array.from({ length: 9 }, (_, i) => fn(`F${i + 1}`, [], i === 0 ? "1" : `F${i}() + 1`, "number"));
    const { errors, functions } = build(...chain);
    expect(functions.has("F8")).toBe(true);
    expect(run("F8()", functions)).toBe(8);
    expect(errors.get("F9")?.message).toBe("As funções chamam-se umas às outras em mais de 8 níveis");
  });

  it("nomes, parâmetros e textos recusados; o nome guarda-se em maiúsculas e os parâmetros em minúsculas", () => {
    const err = (src: UserFunctionSource) => build(src).errors.values().next().value?.message;
    expect(err(fn("SOMA", [], "1"))).toBe("Já existe uma função pré-definida SOMA");
    expect(err(fn("VALOR", [], "1"))).toBe("«VALOR» é uma palavra da linguagem");
    expect(err(fn("1A", [], "1"))).toContain("O nome usa letras sem acentos");
    expect(err(fn("PREÇO", [], "1"))).toContain("O nome usa letras sem acentos");
    expect(err(fn("A.B", [], "1"))).toContain("O nome usa letras sem acentos");
    expect(err(fn("A", [["x", "number"], ["X", "text"]], "1"))).toBe("O parâmetro «x» repete-se");
    expect(err(fn("A", [["falso", "number"]], "1"))).toBe("«falso» é uma palavra da linguagem");
    expect(err(fn("A", [["x", "empty"]], "1"))).toBe("O parâmetro «x» tem um tipo desconhecido");
    expect(err(fn("A", Array.from({ length: 11 }, (_, i) => [`p${i}`, "number"] as [string, "number"]), "1"))).toBe("Uma função tem até 10 parâmetros");
    expect(err({ ...fn("A", [], "1"), description: " " })).toBe("A descrição é obrigatória");
    expect(err(fn("A", [], " "))).toBe("O corpo da função (a fórmula) é obrigatório");
    expect(err(fn("A", [], "1 +"))).toBe("A fórmula acaba a meio: falta um valor");
    const { functions } = build(fn("dobro", [["Valor_Base", "number"]], "valor_base * 2", "number"));
    expect(functions.get("DOBRO")!.params).toEqual([{ name: "valor_base", type: "number" }]);
    expect(run("dobro(4)", functions)).toBe(8);
    // As pré-definidas não mudam.
    expect(FUNCTIONS.has("DOBRO")).toBe(false);
  });
});
