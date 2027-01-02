import {
  afterInbound,
  afterOutbound,
  canReply,
  cleanPhone,
  deliveryAfter,
  isMissedCall,
  joinsLatest,
  replyChannel,
  replyHeaders,
  replySubject,
  requestCode,
  requestSettingsError,
  searchNumber,
  titleFrom,
  tokenNumber,
  viewFilter,
  MAX_REFERENCES,
  MAX_TITLE,
} from "./request-rules";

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
    // Fase 10h3: por atribuir e em atraso, só em aberto.
    expect(viewFilter("QUEUED")).toEqual({ status: ["PENDING", "IN_PROGRESS"], queued: true });
    expect(viewFilter("OVERDUE")).toEqual({ status: ["PENDING", "IN_PROGRESS"], overdue: true });
  });

  describe("outros canais (Fase 10h2)", () => {
    it("o telefone limpo: dígitos, com + quando tem indicativo", () => {
      expect(cleanPhone("351912345678@c.us")).toBe("+351912345678");
      expect(cleanPhone("351912345678:12@s.whatsapp.net")).toBe("+351912345678");
      expect(cleanPhone("34612:3@c.us")).toBe("+34612");
      expect(cleanPhone("+351 912 345 678")).toBe("+351912345678");
      expect(cleanPhone("00351912345678")).toBe("+351912345678");
      expect(cleanPhone("351912345678")).toBe("+351912345678");
      expect(cleanPhone("912 345 678")).toBe("912345678");
      expect(cleanPhone("21-123-4567")).toBe("211234567");
      expect(cleanPhone("100")).toBe("100");
      expect(cleanPhone("12")).toBeNull();
      expect(cleanPhone("1".repeat(21))).toBeNull();
      expect(cleanPhone("+" + "1".repeat(20))).toBe("+" + "1".repeat(20));
      expect(cleanPhone("anónimo")).toBeNull();
      expect(cleanPhone("")).toBeNull();
      expect(cleanPhone(null)).toBeNull();
    });

    it("por onde se responde", () => {
      expect(replyChannel("WHATSAPP", "+351912345678")).toBe("WHATSAPP");
      expect(replyChannel("EMAIL", "a@b.pt")).toBe("EMAIL");
      expect(replyChannel("FORM", "a@b.pt")).toBe("EMAIL");
      expect(replyChannel("COUNTER", "a@b.pt")).toBe("EMAIL");
      for (const channel of ["WHATSAPP", "EMAIL", "PHONE", "FORM"]) {
        expect(replyChannel(channel, null)).toBeNull();
        expect(replyChannel(channel, "")).toBeNull();
      }
    });

    it("WhatsApp: junta-se ao em aberto e ao resolvido há menos de 7 dias; o fechado e o resolvido antigo ficam", () => {
      const now = new Date("2027-01-10T12:00:00Z");
      const daysAgo = (d: number) => new Date(now.getTime() - d * 864e5);
      expect(joinsLatest("PENDING", daysAgo(300), now)).toBe(true);
      expect(joinsLatest("IN_PROGRESS", daysAgo(300), now)).toBe(true);
      expect(joinsLatest("DONE", daysAgo(6), now)).toBe(true);
      expect(joinsLatest("DONE", new Date(daysAgo(7).getTime() + 1), now)).toBe(true);
      expect(joinsLatest("DONE", daysAgo(7), now)).toBe(false);
      expect(joinsLatest("DONE", daysAgo(8), now)).toBe(false);
      expect(joinsLatest("CANCELLED", daysAgo(0), now)).toBe(false);
    });

    it("a chamada perdida: recebida, não atendida, com número", () => {
      expect(isMissedCall("INBOUND", "no answer", "351912345678")).toBe(true);
      expect(isMissedCall("INBOUND", "busy", "912345678")).toBe(true);
      expect(isMissedCall("INBOUND", null, "912345678")).toBe(true);
      expect(isMissedCall("INBOUND", " ANSWERED ", "912345678")).toBe(false);
      expect(isMissedCall("OUTBOUND", "no answer", "912345678")).toBe(false);
      expect(isMissedCall("INBOUND", "no answer", "")).toBe(false);
      expect(isMissedCall("INBOUND", "no answer", "anonymous")).toBe(false);
    });

    it("o título tirado do texto: a primeira linha com texto, cortada", () => {
      expect(titleFrom("\n  \r\n  Olá, a impressora não imprime  \nsegunda linha", "X")).toBe("Olá, a impressora não imprime");
      expect(titleFrom("   ", "WhatsApp de Ana")).toBe("WhatsApp de Ana");
      expect(titleFrom(null, "X")).toBe("X");
      const long = titleFrom("a".repeat(500), "X");
      expect(long).toHaveLength(MAX_TITLE);
      expect(long.endsWith("…")).toBe(true);
      expect(titleFrom("a".repeat(MAX_TITLE), "X")).toBe("a".repeat(MAX_TITLE));
    });

    it("o resultado do envio por WhatsApp: repetido não muda, o atrasado conta, nada volta atrás de «enviada»", () => {
      expect(deliveryAfter("PENDING", "SENT")).toBe("SENT");
      expect(deliveryAfter("PENDING", "FAILED")).toBe("FAILED");
      expect(deliveryAfter("FAILED", "SENT")).toBe("SENT");
      expect(deliveryAfter("FAILED", "FAILED")).toBeNull();
      expect(deliveryAfter("SENT", "SENT")).toBeNull();
      expect(deliveryAfter("SENT", "FAILED")).toBeNull();
    });

    it("as definições: as chamadas perdidas precisam de responsável", () => {
      expect(requestSettingsError({ missedCalls: true, missedCallsAssignee: null })).toBe("Escolhe o responsável dos pedidos das chamadas perdidas");
      expect(requestSettingsError({ missedCalls: true, missedCallsAssignee: "u" })).toBeNull();
      expect(requestSettingsError({ missedCalls: false, missedCallsAssignee: null })).toBeNull();
    });
  });
});
