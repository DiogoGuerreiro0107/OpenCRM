import { Injectable } from "@nestjs/common";
import { WebhooksService } from "../../webhooks/webhooks.service";
import { requestCode } from "../request-rules";
import { ChannelProvider, OutboundRecord, ReplyTarget } from "./channel-provider";

/** O evento que avisa o n8n de que há uma resposta por WhatsApp a enviar (só os ids: o texto lê-se na API pública). */
export const WHATSAPP_REPLY_EVENT = "service_request.whatsapp_reply";

/**
 * O WhatsApp (Fase 10h2): o CRM não fala com o WAHA. A resposta fica na fila («a enviar») e o evento avisa o n8n, que
 * a lê e a envia pela API pública (`/api/v1/whatsapp/outbox`) e confirma o resultado.
 */
@Injectable()
export class WhatsAppChannel implements ChannelProvider {
  readonly channel = "WHATSAPP" as const;

  constructor(private readonly webhooks: WebhooksService) {}

  async send(_target: ReplyTarget, text: string): Promise<OutboundRecord> {
    return { body: text, delivery: "PENDING" };
  }

  afterSave(messageId: string, target: ReplyTarget): void {
    this.webhooks.trigger(WHATSAPP_REPLY_EVENT, { messageId, requestId: target.requestId, code: requestCode(target.number) });
  }
}
