// Extensão de exemplo (Fase F3b): funções para as fórmulas dos campos — boas, uma que recusa com `fail` e as que
// falham (exceção, tipo errado, promessa), para o disjuntor.
module.exports = {
  activate(ctx) {
    module.exports.lastCtx = ctx;
    ctx.formulas.register({
      name: "iva",
      params: [
        { name: "valor", type: "number" },
        { name: "taxa", type: "number", optional: true },
      ],
      returns: "number",
      description: "O valor com o IVA (23% se não se disser a taxa), arredondado ao cêntimo.",
      example: "FORMULAS_EXEMPLO.IVA(100) → 123",
      fn: (valor, taxa) => (valor === null ? null : Math.round(valor * (1 + (taxa === null ? 0.23 : taxa)) * 100) / 100),
    });
    ctx.formulas.register({
      name: "PREFIXO",
      params: [{ name: "texto", type: "text" }],
      returns: "text",
      description: "Põe «GT-» à frente, em maiúsculas.",
      fn: (texto) => {
        if (texto.includes("!")) ctx.formulas.fail("Sem pontos de exclamação");
        return `GT-${texto.toUpperCase()}`;
      },
    });
    ctx.formulas.register({
      name: "MESES",
      params: [{ name: "datas", type: "list" }],
      returns: "list",
      description: "A lista com «x» a mais.",
      fn: (lista) => {
        lista.push("x");
        return lista;
      },
    });
    ctx.formulas.register({ name: "ANO", returns: "number", volatile: true, description: "O ano de hoje.", fn: () => new Date().getFullYear() });
    ctx.formulas.register({ name: "REBENTA", params: [{ name: "x", type: "any" }], returns: "any", description: "Falha sempre.", fn: () => { throw new Error("boom"); } });
    ctx.formulas.register({ name: "ERRADA", returns: "number", description: "Dá texto em vez de número.", fn: () => "texto" });
    ctx.formulas.register({ name: "PROMESSA", returns: "number", description: "Devolve uma promessa.", fn: () => Promise.resolve(1) });
  },
};
