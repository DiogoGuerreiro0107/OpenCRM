import { computeLine, computeTotals, contractTotals, margin, proposalCode } from "./proposal-math";
import { lineText } from "./proposals.service";

const line = (over: Partial<Parameters<typeof computeLine>[0]> = {}) => ({ quantity: 1, unitPrice: 0, discountPct: 0, vatRate: 23, unitCost: 0, ...over });

describe("contas das propostas internas (Fase 8a)", () => {
  it("número interno PI-0001", () => {
    expect(proposalCode(1)).toBe("PI-0001");
    expect(proposalCode(12345)).toBe("PI-12345");
  });

  it("valor da linha com desconto e IVA, arredondados a cêntimos (metade para cima), com decimais exatos", () => {
    // 3 × 19,99 = 59,97; −12,5% = 52,47375 → 52,47; IVA 23% = 12,0681 → 12,07.
    const r = computeLine(line({ quantity: 3, unitPrice: 19.99, discountPct: 12.5 }));
    expect(Number(r.net)).toBe(52.47);
    expect(Number(r.vat)).toBe(12.07);
    // 1,005 em vírgula flutuante seria 1,00: com decimais exatos é 1,01.
    expect(Number(computeLine(line({ unitPrice: 1.005 })).net)).toBe(1.01);
  });

  it("custo da linha: quantidade × custo unitário (4 casas), arredondado a cêntimos", () => {
    expect(Number(computeLine(line({ quantity: 3, unitCost: 12.3456 })).cost)).toBe(37.04);
    expect(Number(computeLine(line({ quantity: 2.5, unitCost: 0.0015 })).cost)).toBe(0.0);
    expect(Number(computeLine(line({ quantity: 1, unitCost: 0.005 })).cost)).toBe(0.01);
  });

  it("totais separados por periodicidade; o total é sem IVA + IVA", () => {
    const t = computeTotals([
      { ...line({ quantity: 1, unitPrice: 220.32, unitCost: 150 }), billing: "ONE_OFF" },
      { ...line({ quantity: 2, unitPrice: 30.29, unitCost: 18.5 }), billing: "MONTHLY" },
      { ...line({ quantity: 1, unitPrice: 8, vatRate: 6, unitCost: 2.25 }), billing: "MONTHLY" },
    ]);
    expect(Number(t.oneOffSubtotal)).toBe(220.32);
    expect(Number(t.oneOffVat)).toBe(50.67);
    expect(Number(t.oneOffTotal)).toBe(270.99);
    expect(Number(t.oneOffCost)).toBe(150);
    expect(Number(t.monthlySubtotal)).toBe(68.58);
    expect(Number(t.monthlyVat)).toBe(14.41); // 60,58 × 23% = 13,9334 → 13,93; 8 × 6% = 0,48
    expect(Number(t.monthlyTotal)).toBe(82.99);
    expect(Number(t.monthlyCost)).toBe(39.25);
  });

  it("sem linhas, tudo a zero", () => {
    const t = computeTotals([]);
    expect(Object.values(t).every((v) => Number(v) === 0)).toBe(true);
  });

  it("margem em euros e em percentagem do valor (uma casa); sem percentagem quando o valor é zero", () => {
    expect(margin(200, 150)).toEqual({ margin: 50, marginPct: 25 });
    expect(margin(30, 40)).toEqual({ margin: -10, marginPct: -33.3 });
    expect(margin(0, 5)).toEqual({ margin: -5, marginPct: null });
    expect(margin(3, 1)).toEqual({ margin: 2, marginPct: 66.7 });
  });

  it("total do contrato: únicos + mensais × meses, só com a duração", () => {
    const t = { oneOffSubtotal: 100, oneOffCost: 60, monthlySubtotal: 30, monthlyCost: 20 };
    expect(contractTotals(t, 48)).toEqual({ subtotal: 1540, cost: 1020, margin: 520, marginPct: 33.8 });
    expect(contractTotals(t, null)).toBeNull();
  });

  it("texto da linha para a timeline: sem o custo, com «mensal» quando é mensal", () => {
    expect(lineText({ quantity: 2, description: "Renting HL-L2865DW", sku: "HL-L2865DW", unitPrice: 30.29, discountPct: 10, billing: "MONTHLY" })).toBe(
      "2 × Renting HL-L2865DW (HL-L2865DW) a 30,29 € −10% (mensal)",
    );
    expect(lineText({ quantity: 1, description: "Instalação", sku: null, unitPrice: 45, discountPct: 0, billing: "ONE_OFF" })).toBe("1 × Instalação a 45,00 €");
  });
});
