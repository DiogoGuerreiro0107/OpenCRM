import { buildBillingDocument, buildCreditNoteDocument, MAX_REJECTIONS, OrderForBilling, retryDelayMs } from "./billing-document";
import { BillingRejectedError } from "./billing-provider";
import { SimulatedBillingProvider, SimulatedState, SimulationMode } from "./providers/simulated";

const order = (over: Partial<OrderForBilling> = {}): OrderForBilling => ({
  code: "EN-0007",
  customerReference: " PO-77 ",
  deliveryAddress: "Rua das Flores, 1",
  notes: "interna",
  subtotal: 100,
  vatTotal: 23,
  total: 123,
  company: { name: "Gráfica", legalName: "Gráfica São João, Lda.", taxId: "509999990", email: "geral@grafica.pt", address: "Rua A", postalCode: "1000-001", city: "Lisboa", country: "Portugal" },
  contact: { name: "Rita", email: "rita@grafica.pt" },
  lines: [{ sku: " TN-1 ", description: "Toner", quantity: 2, unitPrice: 50, discountPct: 0, vatRate: 23, lineTotal: 100 }],
  ...over,
});

describe("pedido canónico a partir de uma encomenda", () => {
  it("empresa: nome fiscal, NIF, morada; linhas e totais; a morada de entrega nas notas", () => {
    const doc = buildBillingDocument(order(), "crm-1");
    expect(doc).toEqual({
      kind: "INVOICE",
      idempotencyKey: "crm-1",
      reference: "EN-0007",
      customerReference: "PO-77",
      customer: { name: "Gráfica São João, Lda.", taxId: "509999990", email: "geral@grafica.pt", address: "Rua A", postalCode: "1000-001", city: "Lisboa", country: "Portugal" },
      lines: [{ sku: "TN-1", description: "Toner", quantity: 2, unitPrice: 50, discountPct: 0, vatRate: 23, lineTotal: 100 }],
      totals: { subtotal: 100, vatTotal: 23, total: 123 },
      notes: "Morada de entrega: Rua das Flores, 1",
    });
    // As notas internas da encomenda não vão para o programa de faturação.
    expect(JSON.stringify(doc)).not.toContain("interna");
  });

  it("empresa sem nome fiscal nem email: o nome comercial e o email do contacto", () => {
    const doc = buildBillingDocument(order({ company: { ...order().company!, legalName: null, email: " ", taxId: "" } }), "k");
    expect(doc.customer).toMatchObject({ name: "Gráfica", email: "rita@grafica.pt", taxId: null });
  });

  it("só contacto: sem NIF nem morada; sem morada de entrega, sem notas", () => {
    const doc = buildBillingDocument(order({ company: null, deliveryAddress: null, customerReference: null }), "k");
    expect(doc.customer).toEqual({ name: "Rita", taxId: null, email: "rita@grafica.pt", address: null, postalCode: null, city: null, country: null });
    expect(doc.notes).toBeNull();
    expect(doc.customerReference).toBeNull();
  });
});

describe("recuo das recusas", () => {
  it("1, 5, 30 min, 2 h; à 5.ª, quarentena", () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([60_000, 300_000, 1_800_000, 7_200_000]);
    expect(MAX_REJECTIONS).toBe(5);
    expect(retryDelayMs(5)).toBeNull();
    expect(retryDelayMs(9)).toBeNull();
  });
});

describe("programa simulado", () => {
  const setup = (mode: SimulationMode) => {
    let state: SimulatedState = { counter: 0, issued: {}, accepted: [] };
    let current = mode;
    const provider = new SimulatedBillingProvider({ read: async () => state, update: async (change) => void (state = change(state) ?? state) }, () => current);
    return { provider, state: () => state, setMode: (m: SimulationMode) => (current = m) };
  };
  const doc = (key: string) => buildBillingDocument(order(), key);

  it("emite de forma idempotente (a mesma chave, o mesmo documento)", async () => {
    const { provider } = setup("issue");
    const a = await provider.sendDocument(doc("k1"));
    expect(a).toMatchObject({ status: "ISSUED", number: "FT SIM/1", externalId: "sim-1" });
    expect(await provider.sendDocument(doc("k1"))).toMatchObject({ number: "FT SIM/1" });
    expect(await provider.sendDocument(doc("k2"))).toMatchObject({ number: "FT SIM/2" });
    expect(await provider.checkDocument("k1")).toMatchObject({ status: "ISSUED", number: "FT SIM/1" });
    expect(await provider.checkDocument("nao")).toEqual({ status: "NOT_FOUND" });
  });

  it("recusa com erro definitivo; sem resposta emite mas lança um erro qualquer", async () => {
    const { provider, setMode } = setup("reject");
    await expect(provider.sendDocument(doc("k1"))).rejects.toBeInstanceOf(BillingRejectedError);
    expect(await provider.checkDocument("k1")).toEqual({ status: "NOT_FOUND" });
    setMode("no-response");
    const err = await provider.sendDocument(doc("k2")).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(BillingRejectedError);
    expect(await provider.checkDocument("k2")).toMatchObject({ status: "ISSUED", number: "FT SIM/1" });
  });

  it("aceita e confirma depois", async () => {
    const { provider, state } = setup("async");
    expect(await provider.sendDocument(doc("k1"))).toEqual({ status: "ACCEPTED" });
    expect(state().accepted).toEqual(["k1"]);
    expect(await provider.checkDocument("k1")).toMatchObject({ status: "ISSUED", number: "FT SIM/1" });
    expect(state().accepted).toEqual([]);
    expect(await provider.testConnection()).toMatchObject({ ok: true });
  });

  it("notas de crédito (9j1): «NC SIM/n», também quando confirma depois; as faturas continuam «FT»", async () => {
    const { provider, setMode } = setup("issue");
    const credit = (key: string) => ({ ...doc(key), kind: "CREDIT_NOTE" as const, relatedDocument: { number: "FT SIM/1", externalId: "sim-1" } });
    expect(provider.creditNotes).toBe(true);
    expect(await provider.sendDocument(doc("f1"))).toMatchObject({ number: "FT SIM/1" });
    expect(await provider.sendDocument(credit("n1"))).toMatchObject({ number: "NC SIM/2" });
    expect(await provider.sendDocument(credit("n1"))).toMatchObject({ number: "NC SIM/2" });
    setMode("async");
    expect(await provider.sendDocument(credit("n2"))).toEqual({ status: "ACCEPTED" });
    expect(await provider.checkDocument("n2")).toMatchObject({ status: "ISSUED", number: "NC SIM/3" });
    setMode("issue");
    expect(await provider.sendDocument(doc("f2"))).toMatchObject({ number: "FT SIM/4" });
  });
});

describe("pedido da nota de crédito (9j1)", () => {
  const invoice = buildBillingDocument(order(), "crm-fatura");
  const build = (lines: Parameters<typeof buildCreditNoteDocument>[0]["lines"]) =>
    buildCreditNoteDocument({ returnCode: "DV-0003", orderCode: "EN-0007", reason: "  Toner com defeito ", invoice, related: { number: "FT 2026/12", externalId: "x-12" }, lines, idempotencyKey: "crm-nc" });

  it("o cliente da fatura, a fatura que corrige, as linhas devolvidas e os totais como nas encomendas", () => {
    const doc = build([
      { sku: " TN-1 ", description: "Toner", quantity: 1, unitPrice: 50.5, discountPct: 0, vatRate: 23 },
      { sku: null, description: "Papel", quantity: 3, unitPrice: 3.33, discountPct: 10, vatRate: 6 },
    ]);
    expect(doc).toEqual({
      kind: "CREDIT_NOTE",
      idempotencyKey: "crm-nc",
      reference: "DV-0003",
      relatedDocument: { number: "FT 2026/12", externalId: "x-12" },
      customerReference: invoice.customerReference,
      customer: invoice.customer,
      lines: [
        { sku: "TN-1", description: "Toner", quantity: 1, unitPrice: 50.5, discountPct: 0, vatRate: 23, lineTotal: 50.5 },
        // 3 × 3,33 × 0,9 = 8,991 → 8,99; IVA 0,5394 → 0,54
        { sku: null, description: "Papel", quantity: 3, unitPrice: 3.33, discountPct: 10, vatRate: 6, lineTotal: 8.99 },
      ],
      // IVA da 1.ª: 11,615 → 11,62
      totals: { subtotal: 59.49, vatTotal: 12.16, total: 71.65 },
      notes: "Devolução DV-0003 da encomenda EN-0007 (fatura FT 2026/12): Toner com defeito",
    });
  });
});
