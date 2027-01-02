import { conversionNotes, LEAD_NOTES_MAX, LEAD_SOURCE, leadFromRequest, RequestFacts } from "./conversion-rules";

const facts = (over: Partial<RequestFacts> = {}): RequestFacts => ({
  code: "AT-0007",
  title: "Orçamento  de toner",
  channel: "EMAIL",
  customerName: "Rui Cliente",
  customerAddress: "rui@cliente.pt",
  customerPhone: null,
  firstMessage: "Bom dia,\r\nqueria um orçamento.",
  company: null,
  contact: null,
  ...over,
});

describe("conversionNotes", () => {
  it("leva o código, o título (espaços juntos) e o que o cliente escreveu", () => {
    expect(conversionNotes(facts(), 1000)).toBe("Pedido de atendimento AT-0007: Orçamento de toner\n\nBom dia,\nqueria um orçamento.");
  });

  it("sem mensagem, só a primeira linha", () => {
    expect(conversionNotes(facts({ firstMessage: "  \n " }), 1000)).toBe("Pedido de atendimento AT-0007: Orçamento de toner");
  });

  it("corta no limite, com reticências", () => {
    const notes = conversionNotes(facts({ firstMessage: "x".repeat(50) }), 60);
    expect(notes).toHaveLength(60);
    expect(notes.endsWith("…")).toBe(true);
  });
});

describe("leadFromRequest", () => {
  it("um pedido por email sem empresa: lead de pessoa com o nome, o email e a origem", () => {
    const lead = leadFromRequest(facts(), "BOTH");
    expect(lead).toEqual({
      kind: "PERSON",
      name: "Rui Cliente",
      companyName: undefined,
      email: "rui@cliente.pt",
      phone: undefined,
      source: LEAD_SOURCE,
      notes: "Pedido de atendimento AT-0007: Orçamento de toner\n\nBom dia,\nqueria um orçamento.",
      companyId: undefined,
      contactId: undefined,
    });
    expect(LEAD_SOURCE).toBe("Atendimento");
  });

  it("com empresa, em BOTH e em COMPANY: lead de empresa com o nome da empresa", () => {
    const company = { id: "c1", name: " Papelaria Sol " };
    for (const mode of ["BOTH", "COMPANY"] as const) {
      const lead = leadFromRequest(facts({ company }), mode);
      expect(lead.kind).toBe("COMPANY");
      expect(lead.name).toBe("Papelaria Sol");
      expect(lead.companyName).toBe("Papelaria Sol");
      expect(lead.companyId).toBe("c1");
    }
  });

  it("com empresa, em PERSON: lead de pessoa, com a empresa à parte", () => {
    const lead = leadFromRequest(facts({ company: { id: "c1", name: "Sol" } }), "PERSON");
    expect(lead.kind).toBe("PERSON");
    expect(lead.name).toBe("Rui Cliente");
    expect(lead.companyName).toBe("Sol");
  });

  it("em COMPANY sem empresa: o nome é o da pessoa", () => {
    const lead = leadFromRequest(facts(), "COMPANY");
    expect(lead.kind).toBe("COMPANY");
    expect(lead.name).toBe("Rui Cliente");
  });

  it("o nome: o contacto antes do nome do cliente; depois o email, o telefone e o código", () => {
    const contact = { id: "p1", name: "Rui Contacto", email: "rui@contacto.pt", phone: "210000000" };
    expect(leadFromRequest(facts({ contact }), "BOTH").name).toBe("Rui Contacto");
    expect(leadFromRequest(facts({ customerName: null }), "BOTH").name).toBe("rui@cliente.pt");
    expect(leadFromRequest(facts({ channel: "PHONE", customerName: " ", customerAddress: null, customerPhone: "912345678" }), "BOTH").name).toBe("912345678");
    expect(leadFromRequest(facts({ channel: "PHONE", customerName: null, customerAddress: null }), "BOTH").name).toBe("AT-0007");
  });

  it("o email só vem do pedido quando se responde por email; senão, o do contacto", () => {
    const contact = { id: "p1", name: "Rui", email: "rui@contacto.pt", phone: null };
    expect(leadFromRequest(facts({ channel: "WHATSAPP", customerAddress: "+351912345678", customerPhone: "+351912345678" }), "BOTH").email).toBeUndefined();
    expect(leadFromRequest(facts({ channel: "WHATSAPP", customerAddress: "+351912345678", contact }), "BOTH").email).toBe("rui@contacto.pt");
    expect(leadFromRequest(facts({ channel: "FORM", customerAddress: "a@form.pt", contact }), "BOTH").email).toBe("a@form.pt");
    expect(leadFromRequest(facts({ customerAddress: null, contact }), "BOTH").email).toBe("rui@contacto.pt");
  });

  it("o telefone: o do pedido, senão o do contacto", () => {
    const contact = { id: "p1", name: "Rui", email: null, phone: "210000000" };
    expect(leadFromRequest(facts({ customerPhone: "912345678", contact }), "BOTH").phone).toBe("912345678");
    expect(leadFromRequest(facts({ contact }), "BOTH").phone).toBe("210000000");
    expect(leadFromRequest(facts({ contact }), "BOTH").contactId).toBe("p1");
  });

  it("corta o nome em 200 caracteres e as notas no limite das leads", () => {
    const lead = leadFromRequest(facts({ customerName: "N".repeat(300), firstMessage: "m".repeat(LEAD_NOTES_MAX) }), "BOTH");
    expect(lead.name).toHaveLength(200);
    expect(lead.notes).toHaveLength(LEAD_NOTES_MAX);
  });
});
