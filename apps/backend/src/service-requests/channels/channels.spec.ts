import { BadGatewayException, BadRequestException } from "@nestjs/common";
import { ChannelProvider, isValidRecord, ReplyTarget } from "./channel-provider";
import { EmailChannel } from "./email-channel";
import { WHATSAPP_REPLY_EVENT, WhatsAppChannel } from "./whatsapp-channel";

/**
 * Suite de conformidade do contrato dos canais (Fase 10h2): cada adaptador, contra serviços falsos, devolve um email
 * ou um texto (nunca os dois nem nenhum) e o `afterSave` não lança. Um adaptador novo junta-se a `ADAPTERS`.
 */

const target: ReplyTarget = {
  requestId: "r1",
  number: 7,
  title: "Impressora",
  customerAddress: "cliente@exemplo.pt",
  accountId: "a1",
  contactId: "c1",
  companyId: null,
};

function emailAdapter(send: (...args: unknown[]) => Promise<{ id: string }> = async () => ({ id: "e-out" })) {
  const sent: unknown[][] = [];
  const prisma = {
    serviceRequestMessage: {
      findMany: async () => [
        { kind: "INBOUND", emailMessage: { messageId: "<a@cliente>", subject: "Impressora avariada" } },
        { kind: "OUTBOUND", emailMessage: { messageId: "<b@nos>", subject: "Re: Impressora avariada [AT-0007]" } },
      ],
    },
  };
  const email = { send: async (...args: unknown[]) => (sent.push(args), send(...args)) };
  return { adapter: new EmailChannel(prisma as never, email as never), sent };
}

function whatsappAdapter() {
  const events: Array<[string, Record<string, unknown>]> = [];
  const webhooks = { trigger: (event: string, payload: Record<string, unknown>) => events.push([event, payload]) };
  return { adapter: new WhatsAppChannel(webhooks as never), events };
}

const ADAPTERS: Array<[string, () => ChannelProvider]> = [
  ["email", () => emailAdapter().adapter],
  ["WhatsApp", () => whatsappAdapter().adapter],
];

describe.each(ADAPTERS)("contrato dos canais: %s", (_name, make) => {
  it("devolve um email ou um texto, nunca os dois nem nenhum", async () => {
    const record = await make().send(target, "Olá, já vamos ver.");
    expect(isValidRecord(record)).toBe(true);
  });

  it("afterSave não lança", () => {
    expect(() => make().afterSave("m1", target)).not.toThrow();
  });
});

describe("a regra do contrato", () => {
  it("um email ou um texto; o estado de envio só com texto", () => {
    expect(isValidRecord({ emailMessageId: "e" })).toBe(true);
    expect(isValidRecord({ body: "x" })).toBe(true);
    expect(isValidRecord({ body: "x", delivery: "PENDING" })).toBe(true);
    expect(isValidRecord({})).toBe(false);
    expect(isValidRecord({ emailMessageId: "e", body: "x" })).toBe(false);
    expect(isValidRecord({ emailMessageId: "", body: "" })).toBe(false);
    expect(isValidRecord({ emailMessageId: "e", delivery: "PENDING" })).toBe(false);
  });
});

describe("o email", () => {
  it("responde ao último email do cliente, com a marca no assunto, da caixa do pedido e ligado ao contacto", async () => {
    const { adapter, sent } = emailAdapter();
    expect(await adapter.send(target, "Texto")).toEqual({ emailMessageId: "e-out" });
    expect(sent).toEqual([
      [
        { to: ["cliente@exemplo.pt"], subject: "Re: Impressora avariada [AT-0007]", text: "Texto", contactId: "c1", companyId: undefined },
        { accountId: "a1", inReplyTo: "<a@cliente>", references: ["<a@cliente>", "<b@nos>"] },
      ],
    ]);
  });

  it("o SMTP falha: 502 com a razão; um erro do CRM passa como está", async () => {
    await expect(emailAdapter(async () => Promise.reject(new Error("ligação recusada"))).adapter.send(target, "x")).rejects.toThrow(
      new BadGatewayException("O email não saiu: ligação recusada"),
    );
    await expect(emailAdapter(async () => Promise.reject(new BadRequestException("Sem caixa"))).adapter.send(target, "x")).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe("o WhatsApp", () => {
  it("fica a enviar, e o aviso ao n8n leva só os ids (o texto não vai no evento)", async () => {
    const { adapter, events } = whatsappAdapter();
    expect(await adapter.send({ ...target, customerAddress: "+351912345678" }, "Olá")).toEqual({ body: "Olá", delivery: "PENDING" });
    expect(events).toEqual([]);
    adapter.afterSave("m1", target);
    expect(events).toEqual([[WHATSAPP_REPLY_EVENT, { messageId: "m1", requestId: "r1", code: "AT-0007" }]]);
  });
});
