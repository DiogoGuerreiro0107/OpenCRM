import { afterInbound, afterOutbound, canReply, replyHeaders, replySubject, requestCode, searchNumber, tokenNumber, viewFilter, MAX_REFERENCES } from "./request-rules";

describe("regras do atendimento", () => {
  it("o número do pedido e a marca no assunto", () => {
    expect(requestCode(1)).toBe("AT-0001");
    expect(requestCode(12345)).toBe("AT-12345");
    expect(tokenNumber("Re: Impressora [AT-0042] avariada")).toBe(42);
    expect(tokenNumber("[at-7] e [AT-9]")).toBe(7);
    expect(tokenNumber("AT-0042 sem parênteses")).toBeNull();
    expect(tokenNumber("[AT-0]")).toBeNull();
    expect(tokenNumber(null)).toBeNull();
  });

  it("o assunto da resposta: um «Re:» e uma marca, por mais voltas que a conversa dê", () => {
    expect(replySubject("Impressora avariada", 3)).toBe("Re: Impressora avariada [AT-0003]");
    expect(replySubject("RE: Res: Fwd: Impressora avariada [AT-0003]", 3)).toBe("Re: Impressora avariada [AT-0003]");
    expect(replySubject("Re:Impressora   avariada", 3)).toBe("Re: Impressora avariada [AT-0003]");
    expect(replySubject("[AT-0003] Re: toner", 3)).toBe("Re: toner [AT-0003]");
    expect(replySubject("Resumo do mês", 3)).toBe("Re: Resumo do mês [AT-0003]");
    expect(replySubject("", 3)).toBe("Re: (sem assunto) [AT-0003]");
    expect(replySubject(null, 3)).toBe("Re: (sem assunto) [AT-0003]");
  });

  it("os cabeçalhos: responde ao último email do cliente e refere a conversa, sem repetidos", () => {
    const thread = [
      { messageId: "<a@x>", inbound: true },
      { messageId: "<b@crm>", inbound: false },
      { messageId: "<c@x>", inbound: true },
      { messageId: "<d@crm>", inbound: false },
    ];
    // O último do cliente (não o primeiro dele, nem o último da conversa, que é nosso).
    expect(replyHeaders(thread)).toEqual({ inReplyTo: "<c@x>", references: ["<a@x>", "<b@crm>", "<c@x>", "<d@crm>"] });
    // Um id repetido fica na última posição em que aparece.
    const again = [...thread, { messageId: "<a@x>", inbound: true }];
    expect(replyHeaders(again)).toEqual({ inReplyTo: "<a@x>", references: ["<b@crm>", "<c@x>", "<d@crm>", "<a@x>"] });
    // Sem email do cliente (ele ainda não escreveu por email): responde ao último.
    expect(replyHeaders([{ messageId: "<b@crm>", inbound: false }])).toEqual({ inReplyTo: "<b@crm>", references: ["<b@crm>"] });
    expect(replyHeaders([])).toEqual({ references: [] });
    expect(replyHeaders([{ messageId: "  ", inbound: true }])).toEqual({ references: [] });
    const long = Array.from({ length: MAX_REFERENCES + 5 }, (_, i) => ({ messageId: `<m${i}@x>`, inbound: i % 2 === 0 }));
    const refs = replyHeaders(long).references;
    expect(refs).toHaveLength(MAX_REFERENCES);
    expect(refs[0]).toBe("<m5@x>");
    expect(refs[refs.length - 1]).toBe(`<m${MAX_REFERENCES + 4}@x>`);
  });

  it("o cliente escreve: à espera de nós; o resolvido reabre, o fechado não", () => {
    expect(afterInbound("PENDING")).toEqual({ awaiting: "US", status: "PENDING", reopened: false });
    expect(afterInbound("IN_PROGRESS")).toEqual({ awaiting: "US", status: "IN_PROGRESS", reopened: false });
    expect(afterInbound("DONE")).toEqual({ awaiting: "US", status: "IN_PROGRESS", reopened: true });
    expect(afterInbound("CANCELLED")).toEqual({ awaiting: "US", status: "CANCELLED", reopened: false });
  });

  it("respondemos: à espera do cliente; «Novo» passa a «Em curso»; «e resolver» resolve", () => {
    expect(afterOutbound("PENDING", false)).toEqual({ awaiting: "CUSTOMER", status: "IN_PROGRESS" });
    expect(afterOutbound("IN_PROGRESS", false)).toEqual({ awaiting: "CUSTOMER", status: "IN_PROGRESS" });
    expect(afterOutbound("DONE", false)).toEqual({ awaiting: "CUSTOMER", status: "DONE" });
    expect(afterOutbound("PENDING", true)).toEqual({ awaiting: "CUSTOMER", status: "DONE" });
    expect(afterOutbound("IN_PROGRESS", true)).toEqual({ awaiting: "CUSTOMER", status: "DONE" });
    expect(canReply("DONE")).toBe(true);
    expect(canReply("PENDING")).toBe(true);
    expect(canReply("CANCELLED")).toBe(false);
  });

  it("a pesquisa pelo número e os separadores", () => {
    expect(searchNumber("AT-0012")).toBe(12);
    expect(searchNumber("at12")).toBe(12);
    expect(searchNumber(" 12 ")).toBe(12);
    expect(searchNumber("0")).toBeNull();
    expect(searchNumber("AT-")).toBeNull();
    expect(searchNumber("toner 12")).toBeNull();
    expect(viewFilter("OPEN")).toEqual({ status: ["PENDING", "IN_PROGRESS"] });
    expect(viewFilter("WAITING_US")).toEqual({ status: ["PENDING", "IN_PROGRESS"], awaiting: "US" });
    expect(viewFilter("WAITING_CUSTOMER")).toEqual({ status: ["PENDING", "IN_PROGRESS"], awaiting: "CUSTOMER" });
    expect(viewFilter("DONE")).toEqual({ status: ["DONE"] });
    expect(viewFilter("CANCELLED")).toEqual({ status: ["CANCELLED"] });
  });
});
