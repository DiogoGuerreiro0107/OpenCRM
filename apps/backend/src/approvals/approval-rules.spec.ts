import { approvalReasons, fingerprint, hideMargins, proposalFigures } from "./approval-rules";

describe("approval-rules", () => {
  const policy = { amountAbove: 1000, marginBelow: 20, flagField: { id: "f", label: "Cliente em risco" } };

  it("sem regra, nada pede aprovação", () => {
    expect(approvalReasons(null, { amount: 1e6, marginPct: -50, flag: true })).toEqual([]);
  });

  it("valor acima (estritamente), margem abaixo (estritamente) e o campo a sim", () => {
    expect(approvalReasons(policy, { amount: 1000, marginPct: 20, flag: false })).toEqual([]);
    const r = approvalReasons(policy, { amount: 1000.01, marginPct: 19.99, flag: true });
    expect(r.map((x) => x.kind)).toEqual(["amount", "margin", "field"]);
    expect(r[0].text.replace(/\s/g, " ")).toBe("Valor 1000,01 € acima de 1000,00 €");
    expect(r[1].text).toBe("Margem 20,0 % abaixo de 20,0 %");
    expect(r[2].text).toBe("«Cliente em risco» está a sim");
  });

  it("sem custos (margem null) a margem não dispara; o campo vazio não dispara", () => {
    expect(approvalReasons(policy, { amount: 10, marginPct: null, flag: null })).toEqual([]);
  });

  it("condições desligadas (null) não disparam", () => {
    expect(approvalReasons({ amountAbove: null, marginBelow: null, flagField: null }, { amount: 1e9, marginPct: -100, flag: true })).toEqual([]);
    expect(approvalReasons({ amountAbove: 0, marginBelow: null, flagField: null }, { amount: 0.01, marginPct: null, flag: null })).toHaveLength(1);
  });

  it("quem não vê custos não vê os números da margem", () => {
    const r = approvalReasons(policy, { amount: 5000, marginPct: 5, flag: false });
    expect(hideMargins(r)).toEqual([r[0], { kind: "margin", text: "Margem abaixo do mínimo" }]);
  });

  it("valor da proposta: única + mensal × prazo; sem prazo, uma mensalidade; margem sobre o valor", () => {
    expect(proposalFigures({ oneOffSubtotal: 100, oneOffCost: 50, monthlySubtotal: 30, monthlyCost: 20, termMonths: 36 })).toEqual({ amount: 1180, marginPct: Math.round(((1180 - 770) / 1180) * 10000) / 100 });
    expect(proposalFigures({ oneOffSubtotal: 100, oneOffCost: 0, monthlySubtotal: 30, monthlyCost: 0, termMonths: null })).toEqual({ amount: 130, marginPct: null });
    expect(proposalFigures({ oneOffSubtotal: 100, oneOffCost: 120, monthlySubtotal: 0, monthlyCost: 0, termMonths: 0 })).toEqual({ amount: 100, marginPct: -20 });
    expect(proposalFigures({ oneOffSubtotal: 0, oneOffCost: 10, monthlySubtotal: 0, monthlyCost: 0, termMonths: 12 }).marginPct).toBeNull();
  });

  it("impressão digital: igual para os mesmos valores (número, texto ou Decimal; ordem das chaves) e muda com qualquer valor", () => {
    const a = fingerprint({ companyId: "c", lines: [{ unitPrice: 12.5, quantity: 2 }] });
    expect(fingerprint({ lines: [{ quantity: "2", unitPrice: "12.50" }], companyId: "c" })).toBe(a);
    expect(fingerprint({ companyId: "c", lines: [{ unitPrice: { toFixed: () => "", toString: () => "12.5" }, quantity: 2 }] })).toBe(a);
    expect(fingerprint({ companyId: "c", lines: [{ unitPrice: 12.51, quantity: 2 }] })).not.toBe(a);
    expect(fingerprint({ companyId: "d", lines: [{ unitPrice: 12.5, quantity: 2 }] })).not.toBe(a);
    expect(fingerprint({ companyId: "c", lines: [{ unitPrice: 12.5, quantity: 2 }, { unitPrice: 0, quantity: 1 }] })).not.toBe(a);
    expect(fingerprint({ companyId: "c", termMonths: null, lines: [] })).not.toBe(fingerprint({ companyId: "c", termMonths: 12, lines: [] }));
  });
});
