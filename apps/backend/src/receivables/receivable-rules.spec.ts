import { addDays, daysOverdue, normalizeReceivables, normalizeTaxId, orderNumberOf, planSync, promiseState } from "./receivable-rules";
import { dayOf, foldersError, parseReceivablesFile } from "../billing/providers/files";
import { SimulatedBillingProvider, SimulatedState, SIMULATED_OLD_DOCUMENT } from "../billing/providers/simulated";

// Fase 9g (docs/plano-fase-9-extras.md): regras puras das cobranças.

const doc = (over: Record<string, unknown> = {}) => ({ externalId: "1", number: "FT 1", dueDate: "2026-12-31", openAmount: 10, ...over }) as never;

describe("lista do programa", () => {
  it("normaliza: corta os textos, arredonda a cêntimos, total por omissão o que está em dívida", () => {
    const r = normalizeReceivables([
      doc({ externalId: " a ", number: " FT A/1 ", issueDate: "2026-12-01", total: 100.004, openAmount: 50.005, customerName: ` ${"x".repeat(250)} `, customerTaxId: " PT 123 ", reference: " EN-0001 " }),
      doc({ externalId: "b", openAmount: 12.3 }),
    ]);
    expect(r.errors).toEqual([]);
    expect(r.ignored).toBe(0);
    expect(r.documents[0]).toEqual({
      externalId: "a",
      documentNumber: "FT A/1",
      issueDate: "2026-12-01",
      dueDate: "2026-12-31",
      total: 100,
      openAmount: 50.01,
      customerName: "x".repeat(200),
      customerTaxId: "PT 123",
      reference: "EN-0001",
    });
    expect(r.documents[1]).toMatchObject({ total: 12.3, openAmount: 12.3, issueDate: null, customerName: null, customerTaxId: null, reference: null });
  });

  it("saldo 0 ou negativo não entra (conta como ignorado); a meio cêntimo arredonda para 0", () => {
    const r = normalizeReceivables([doc({ externalId: "a", openAmount: 0 }), doc({ externalId: "b", openAmount: -5 }), doc({ externalId: "c", openAmount: 0.004 }), doc({ externalId: "d", openAmount: 0.01 })]);
    expect(r).toMatchObject({ ignored: 3, errors: [] });
    expect(r.documents.map((d) => d.externalId)).toEqual(["d"]);
  });

  it("erros: todos, com o documento; o mesmo id duas vezes", () => {
    const r = normalizeReceivables([
      doc({ externalId: "", number: "x".repeat(101) }),
      doc({ dueDate: "2026-02-30", issueDate: "31/12/2026" }),
      doc({ externalId: "2", openAmount: Number.NaN, total: -1 }),
      doc({ externalId: "3", openAmount: "10" }),
      doc({ externalId: "1" }),
      doc({ externalId: "x".repeat(100) }),
      null as never,
    ]);
    expect(r.errors).toEqual([
      "documento 1: o id externo tem de ter entre 1 e 100 caracteres; o número tem de ter entre 1 e 100 caracteres",
      "documento 2: o vencimento não é uma data AAAA-MM-DD; a emissão não é uma data AAAA-MM-DD",
      "documento 3: o valor em dívida não é um número; o total não é um número positivo",
      "documento 4: o valor em dívida não é um número",
      "documento 7: não é um documento",
    ]);
    expect(normalizeReceivables([doc(), doc({ number: "FT 2" })]).errors).toEqual(["documento 2: o id externo «1» aparece mais de uma vez"]);
  });

  it("uma lista vazia é válida (ninguém deve nada)", () => {
    expect(normalizeReceivables([])).toEqual({ documents: [], ignored: 0, errors: [] });
  });
});

describe("atualização", () => {
  const n = (externalId: string) => normalizeReceivables([doc({ externalId })]).documents[0];

  it("novos criam-se, os que existem atualizam-se (os pagos reabrem), os em aberto que faltam ficaram pagos", () => {
    const plan = planSync(
      [
        { id: "A", externalId: "a", status: "OPEN" },
        { id: "B", externalId: "b", status: "SETTLED" },
        { id: "C", externalId: "c", status: "OPEN" },
        { id: "D", externalId: "d", status: "SETTLED" },
      ],
      [n("a"), n("b"), n("e")],
    );
    expect(plan.create.map((d) => d.externalId)).toEqual(["e"]);
    expect(plan.update.map((u) => [u.id, u.reopen])).toEqual([
      ["A", false],
      ["B", true],
    ]);
    expect(plan.settle).toEqual(["C"]);
  });

  it("lista vazia: todos os em aberto ficaram pagos", () => {
    expect(planSync([{ id: "A", externalId: "a", status: "OPEN" }], [])).toEqual({ create: [], update: [], settle: ["A"] });
  });
});

describe("cliente, atraso e promessas", () => {
  it("NIF sem espaços, pontos, hífens nem PT; código da encomenda", () => {
    expect(normalizeTaxId(" pt 501.234-567 ")).toBe("501234567");
    expect(normalizeTaxId("PT")).toBeNull();
    expect(normalizeTaxId("")).toBeNull();
    expect(normalizeTaxId(null)).toBeNull();
    expect(normalizeTaxId("ES-B123")).toBe("ESB123");
    expect(orderNumberOf(" en-0042 ")).toBe(42);
    expect(orderNumberOf("EN-12345")).toBe(12345);
    expect(orderNumberOf("EN-")).toBeNull();
    expect(orderNumberOf("ENC-1")).toBeNull();
    expect(orderNumberOf("EN-1 extra")).toBeNull();
    expect(orderNumberOf(null)).toBeNull();
  });

  it("dias de atraso (0 antes de vencer e no dia)", () => {
    expect(daysOverdue("2026-12-31", "2026-12-30")).toBe(0);
    expect(daysOverdue("2026-12-31", "2026-12-31")).toBe(0);
    expect(daysOverdue("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysOverdue("2026-02-28", "2026-03-31")).toBe(31);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("promessa: cumprida (pago, ou desceu pelo menos o prometido), falhada (passou a data) ou pendente", () => {
    const p = { promisedDate: "2026-12-20", promisedAmount: 40, openAmountAtEntry: 100 };
    expect(promiseState(p, { status: "OPEN", openAmount: 100 }, "2026-12-20")).toBe("PENDING");
    expect(promiseState(p, { status: "OPEN", openAmount: 100 }, "2026-12-21")).toBe("BROKEN");
    expect(promiseState(p, { status: "OPEN", openAmount: 60.01 }, "2026-12-21")).toBe("BROKEN");
    expect(promiseState(p, { status: "OPEN", openAmount: 60 }, "2026-12-21")).toBe("KEPT");
    expect(promiseState(p, { status: "OPEN", openAmount: 10 }, "2026-12-19")).toBe("KEPT");
    expect(promiseState(p, { status: "SETTLED", openAmount: 0 }, "2027-01-30")).toBe("KEPT");
    // Subiu (p. ex. juros): não conta como pago.
    expect(promiseState(p, { status: "OPEN", openAmount: 120 }, "2026-12-19")).toBe("PENDING");
    // Arredondamentos de vírgula flutuante não fazem falhar uma promessa paga ao cêntimo.
    expect(promiseState({ promisedDate: "2026-12-01", promisedAmount: 0.3, openAmountAtEntry: 0.3 }, { status: "OPEN", openAmount: 0.0 + 1e-17 }, "2026-12-31")).toBe("KEPT");
  });
});

describe("ficheiro das dívidas (programa por ficheiros)", () => {
  it("datas AAAA-MM-DD e DD/MM/AAAA (só as que existem)", () => {
    expect(dayOf("2026-12-31")).toBe("2026-12-31");
    expect(dayOf(" 1/2/2026 ")).toBe("2026-02-01");
    expect(dayOf("31/12/2026")).toBe("2026-12-31");
    expect(dayOf("29/02/2026")).toBeNull();
    expect(dayOf("2026-13-01")).toBeNull();
    expect(dayOf("2026/12/31")).toBeNull();
    expect(dayOf("12/31/2026")).toBeNull();
    expect(dayOf(20261231)).toBeNull();
  });

  it("CSV com «;» (vírgula decimal, datas portuguesas) e com «,»; cabeçalho em qualquer ordem", () => {
    const csv = "\uFEFFnumber;externalId;dueDate;openAmount;total;customerTaxId;customerName;reference;issueDate\r\nFT 1;e1;31/12/2026;12,5;100,25;501234567;Gráfica;EN-0001;01/12/2026\r\nFT 2;e2;2027-01-15;3;;;;;\r\n";
    expect(parseReceivablesFile("d.csv", csv)).toEqual({
      asOf: null,
      errors: [],
      items: [
        { externalId: "e1", number: "FT 1", issueDate: "2026-12-01", dueDate: "2026-12-31", total: 100.25, openAmount: 12.5, customerTaxId: "501234567", customerName: "Gráfica", reference: "EN-0001" },
        { externalId: "e2", number: "FT 2", issueDate: null, dueDate: "2027-01-15", total: null, openAmount: 3, customerTaxId: null, customerName: null, reference: null },
      ],
    });
    expect(parseReceivablesFile("d.CSV", "externalid,NUMBER,duedate,openamount\ne1,FT 1,2026-12-31,12.5\n").items).toEqual([
      { externalId: "e1", number: "FT 1", issueDate: null, dueDate: "2026-12-31", total: null, openAmount: 12.5, customerTaxId: null, customerName: null, reference: null },
    ]);
    // Com «,» a vírgula separa colunas: «12,5» não é um número.
    expect(parseReceivablesFile("d.csv", "externalId,number,dueDate,openAmount\ne1,FT 1,2026-12-31,\"12,5\"\n").errors).toEqual(["linha 2: «openAmount» não é um número"]);
  });

  it("CSV: cabeçalho incompleto, vazio e linhas com erros (todos)", () => {
    expect(parseReceivablesFile("d.csv", "externalId;number\n").errors).toEqual(["o cabeçalho tem de ter «dueDate», «openAmount»"]);
    expect(parseReceivablesFile("d.csv", "").errors).toEqual(["o ficheiro está vazio"]);
    expect(parseReceivablesFile("d.csv", "externalId;number;dueDate;openAmount;issueDate;total\n;;ontem;x;amanhã;y\n").errors).toEqual([
      "linha 2: falta «externalId»; falta «number»; «dueDate» não é uma data (AAAA-MM-DD ou DD/MM/AAAA); «issueDate» não é uma data (AAAA-MM-DD ou DD/MM/AAAA); «openAmount» não é um número; «total» não é um número",
    ]);
  });

  it("JSON: lista ou objeto com «items» e «asOf»; números como texto com ponto", () => {
    const item = { externalId: 7, number: "FT 7", dueDate: "2026-12-31", openAmount: "9.99", total: 20, customerName: "  " };
    expect(parseReceivablesFile("d.json", JSON.stringify([item]))).toEqual({
      asOf: null,
      errors: [],
      items: [{ externalId: "7", number: "FT 7", issueDate: null, dueDate: "2026-12-31", total: 20, openAmount: 9.99, customerTaxId: null, customerName: null, reference: null }],
    });
    expect(parseReceivablesFile("d.json", JSON.stringify({ asOf: "2026-12-26T06:00:00Z", items: [] }))).toEqual({ asOf: "2026-12-26T06:00:00.000Z", errors: [], items: [] });
    expect(parseReceivablesFile("d.json", "{").errors).toEqual(["não é JSON válido"]);
    expect(parseReceivablesFile("d.json", JSON.stringify({ asOf: "nunca", items: [1] })).errors).toEqual(["«asOf» não é uma data válida", "documento 1: tem de ser um objeto"]);
    expect(parseReceivablesFile("d.json", JSON.stringify({ docs: [] })).errors).toEqual(["tem de ser uma lista, ou um objeto com «items»"]);
    expect(parseReceivablesFile("d.json", JSON.stringify([{ ...item, openAmount: "9,99" }])).errors).toEqual(["documento 1: «openAmount» não é um número"]);
  });

  it("a quarta pasta (das dívidas) segue as mesmas regras", () => {
    expect(foldersError("saida", "entrada", "stock", "dividas")).toBeNull();
    expect(foldersError("saida", "entrada", "stock", "")).toBe("Pasta das dívidas: indica a subpasta");
    expect(foldersError("saida", "entrada", "stock", "../x")).toBe("Pasta das dívidas: não pode ter «.» nem «..»");
    expect(foldersError("saida", "entrada", "stock", "Stock")).toBe("As pastas do stock e das dívidas têm de ser diferentes");
    expect(foldersError("saida", "entrada", "stock", "entrada/dividas")).toBe("Uma das pastas (entrada ou dívidas) não pode estar dentro da outra");
  });
});

describe("simulado: dívidas", () => {
  const store = { read: async () => ({}) as SimulatedState, update: async () => undefined };
  const issued = [1, 2, 3, 4].map((i) => ({ externalId: `sim-${i}`, number: `FT SIM/${i}`, issueDate: "2026-12-01", total: i * 10.01, customerTaxId: "501234567", customerName: "Gráfica", reference: `EN-000${i}` }));
  const provider = (mode: "debts" | "paid") =>
    new SimulatedBillingProvider(store, () => "issue", undefined, { issued: async () => issued, mode: () => mode, today: () => "2026-12-26" });

  it("com dívidas: 30 dias ou pronto pagamento alternados, uma em cada três paga em parte, e o documento antigo", async () => {
    const snap = await provider("debts").readReceivables();
    expect(snap.source).toBe("programa simulado (com dívidas)");
    expect(snap.items.map((d) => [d.externalId, d.dueDate, d.total, d.openAmount])).toEqual([
      ["sim-1", "2026-12-31", 10.01, 10.01],
      ["sim-2", "2026-12-01", 20.02, 20.02],
      ["sim-3", "2026-12-31", 30.03, 15.02],
      ["sim-4", "2026-12-01", 40.04, 40.04],
      [SIMULATED_OLD_DOCUMENT.externalId, "2026-11-26", 123, 123],
    ]);
    expect(snap.items[4]).toMatchObject({ issueDate: "2026-10-27", customerTaxId: "999999990", reference: null });
    expect(snap.items[0]).toMatchObject({ number: "FT SIM/1", customerName: "Gráfica", reference: "EN-0001", issueDate: "2026-12-01" });
  });

  it("tudo pago: lista vazia; sem a fonte configurada, falha", async () => {
    expect((await provider("paid").readReceivables()).items).toEqual([]);
    await expect(new SimulatedBillingProvider(store, () => "issue").readReceivables()).rejects.toThrow("O programa simulado não tem as dívidas configuradas");
  });
});
