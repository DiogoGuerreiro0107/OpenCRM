import { ServiceDelivery } from "@prisma/client";

/**
 * O contrato dos canais de resposta do atendimento (Fase 10h2, docs/plano-fase-10-modulos-adicionais.md), pela regra de
 * dois: email e WhatsApp. O serviço do atendimento só fala com este contrato; cada canal sabe enviar.
 */

/** O pedido a que se responde, com o que os canais precisam. */
export interface ReplyTarget {
  requestId: string;
  number: number;
  title: string;
  /** O endereço do cliente no canal (o email, ou o número de WhatsApp). */
  customerAddress: string;
  accountId: string | null;
  contactId: string | null;
  companyId: string | null;
}

/**
 * O que se grava na conversa: o email enviado, ou o texto (com o estado de envio, se o envio for depois). Sempre uma
 * das duas coisas, nunca as duas nem nenhuma (a mesma regra da base de dados).
 */
export interface OutboundRecord {
  emailMessageId?: string;
  body?: string;
  delivery?: ServiceDelivery;
}

export interface ChannelProvider {
  readonly channel: "EMAIL" | "WHATSAPP";
  /** Envia, ou põe na fila, a resposta. Se lançar, nada se grava (o erro chega a quem respondeu). */
  send(target: ReplyTarget, text: string): Promise<OutboundRecord>;
  /** Depois de a mensagem estar gravada (o WhatsApp avisa o n8n). Não lança. */
  afterSave(messageId: string, target: ReplyTarget): void;
}

/** A regra do contrato, para a suite de conformidade e para o serviço: um email ou um texto. */
export function isValidRecord(r: OutboundRecord): boolean {
  const hasEmail = typeof r.emailMessageId === "string" && r.emailMessageId !== "";
  const hasBody = typeof r.body === "string" && r.body !== "";
  return hasEmail !== hasBody && (r.delivery === undefined || hasBody);
}
