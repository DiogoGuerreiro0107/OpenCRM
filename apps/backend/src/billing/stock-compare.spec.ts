import { BillingStockItem } from "./billing-provider";
import { compareStock, CrmStockRow, normalizeProgramStock } from "./stock-compare";
import { SIMULATED_ONLY_SKU, SimulatedBillingProvider, SimulationStockMode } from "./providers/simulated";

const program = (items: BillingStockItem[]) => {
  const { stock, errors } = normalizeProgramStock(items);
  expect(errors).toEqual([]);
  return stock;
};
const product = (sku: string, quantity: number, over: Partial<CrmStockRow> = {}): CrmStockRow => ({ productId: `p-${sku}`, sku, name: `Produto ${sku}`, tracksStock: true, quantity, ...over });

describe("comparação do stock (Fase 7c)", () => {
  it("o programa: referências sem espaços e em maiúsculas, repetidas somadas, duas casas decimais", () => {
    const stock = program([
      { sku: " tn-1 ", quantity: 2 },
      { sku: "TN-1", quantity: 0.1 },
      { sku: "Tn-1", quantity: 0.2, description: " Toner " },
      { sku: "B", quantity: 1.005 },
      { sku: "C", quantity: -1.005 },
    ]);
    expect([...stock.values()]).toEqual([
      { sku: "TN-1", cents: 230, description: "Toner" },
      { sku: "B", cents: 101, description: null },
      { sku: "C", cents: -101, description: null },
    ]);
  });

  it("o programa: um registo inválido estraga tudo", () => {
    const { errors } = normalizeProgramStock([
      { sku: "A", quantity: 1 },
      { sku: "  ", quantity: 1 },
      { sku: "X".repeat(101), quantity: 1 },
      { sku: "B", quantity: Number.NaN },
      { sku: "C", quantity: Infinity },
      { sku: "D", quantity: 1e11 },
      { sku: "E", quantity: "3" as unknown as number },
      null as unknown as BillingStockItem,
    ]);
    expect(errors).toEqual([
      "artigo 2: falta a referência",
      "artigo 3: a referência tem mais de 100 caracteres",
      "artigo 4 (B): a quantidade não é um número válido",
      "artigo 5 (C): a quantidade não é um número válido",
      "artigo 6 (D): a quantidade não é um número válido",
      "artigo 7 (E): a quantidade não é um número válido",
      "artigo 8: falta a referência",
    ]);
    expect(normalizeProgramStock([{ sku: "A", quantity: 9_999_999_999 }, { sku: "a", quantity: 9_999_999_999 }]).errors).toEqual(["A: a soma das quantidades é grande demais"]);
  });

  it("cada tipo de diferença; o que bate certo e os zeros não contam", () => {
    const { differences, comparedProducts } = compareStock(
      program([
        { sku: "IGUAL", quantity: 5 },
        { sku: "MAIS", quantity: 7.5 },
        { sku: "menos", quantity: 1 },
        { sku: "NOVO", quantity: 3, description: "Só lá" },
        { sku: "NOVO-ZERO", quantity: 0 },
        { sku: "SERVICO", quantity: 2 },
        { sku: "SERVICO-ZERO", quantity: 0 },
        { sku: "ZERO-LA", quantity: 0 },
      ]),
      [
        product("IGUAL", 5),
        product("MAIS", 5),
        product("MENOS", 4),
        product("SO-CRM", -2),
        product("SO-CRM-ZERO", 0),
        product("ZERO-LA", 1),
        product("SERVICO", 0, { tracksStock: false }),
        product("SERVICO-ZERO", 4, { tracksStock: false }),
        product("INATIVO", 1, { name: "Inativo" }),
      ],
    );
    expect(comparedProducts).toBe(7);
    expect(differences).toEqual([
      { productId: "p-INATIVO", sku: "INATIVO", name: "Inativo", kind: "ONLY_IN_CRM", crmQuantity: 1, programQuantity: null, difference: -1 },
      { productId: "p-MAIS", sku: "MAIS", name: "Produto MAIS", kind: "DIFFERENT", crmQuantity: 5, programQuantity: 7.5, difference: 2.5 },
      { productId: "p-MENOS", sku: "MENOS", name: "Produto MENOS", kind: "DIFFERENT", crmQuantity: 4, programQuantity: 1, difference: -3 },
      { productId: null, sku: "NOVO", name: "Só lá", kind: "ONLY_IN_PROGRAM", crmQuantity: null, programQuantity: 3, difference: 3 },
      { productId: "p-SERVICO", sku: "SERVICO", name: "Produto SERVICO", kind: "NOT_TRACKED", crmQuantity: null, programQuantity: 2, difference: 2 },
      { productId: "p-SO-CRM", sku: "SO-CRM", name: "Produto SO-CRM", kind: "ONLY_IN_CRM", crmQuantity: -2, programQuantity: null, difference: 2 },
      { productId: "p-ZERO-LA", sku: "ZERO-LA", name: "Produto ZERO-LA", kind: "DIFFERENT", crmQuantity: 1, programQuantity: 0, difference: -1 },
    ]);
  });

  it("arredondamento: as diferenças vêm em cêntimos de unidade, sem erros de vírgula flutuante", () => {
    const { differences } = compareStock(program([{ sku: "A", quantity: 0.1 }, { sku: "A", quantity: 0.2 }, { sku: "B", quantity: 0.3 }]), [product("A", 0.3), product("B", 0.1)]);
    expect(differences).toEqual([{ productId: "p-B", sku: "B", name: "Produto B", kind: "DIFFERENT", crmQuantity: 0.1, programQuantity: 0.3, difference: 0.2 }]);
  });
});

describe("stock do programa simulado (Fase 7c)", () => {
  const simulated = (mode: SimulationStockMode, crm: Array<{ sku: string; quantity: number }>) =>
    new SimulatedBillingProvider({ read: async () => ({ counter: 0, issued: {}, accepted: [] }), update: async () => undefined }, () => "issue", { crmStock: async () => crm, mode: () => mode });
  const crm = ["F", "B", "A", "E", "D", "C", "G"].map((sku, i) => ({ sku, quantity: i }));

  it("igual ao CRM: nenhuma diferença", async () => {
    const snap = await simulated("same", crm).readStock();
    expect(snap.source).toBe("programa simulado (igual ao CRM)");
    const { differences } = compareStock(program(snap.items), crm.map((c) => product(c.sku, c.quantity)));
    expect(differences).toEqual([]);
  });

  it("com diferenças: sem o 1.º, mais 1 no 2.º e no 6.º (por referência), e uma referência a mais", async () => {
    const snap = await simulated("differences", crm).readStock();
    expect(snap.source).toBe("programa simulado (com diferenças)");
    const { differences } = compareStock(program(snap.items), crm.map((c) => product(c.sku, c.quantity)));
    expect(differences.map((d) => [d.sku, d.kind, d.difference])).toEqual([
      ["A", "ONLY_IN_CRM", -2],
      ["B", "DIFFERENT", 1],
      ["F", "DIFFERENT", 1],
      [SIMULATED_ONLY_SKU, "ONLY_IN_PROGRAM", 3],
    ]);
  });

  it("sem a fonte do stock, não dá stock", async () => {
    const bare = new SimulatedBillingProvider({ read: async () => ({ counter: 0, issued: {}, accepted: [] }), update: async () => undefined }, () => "issue");
    await expect(bare.readStock()).rejects.toThrow("O programa simulado não tem stock configurado");
  });
});
