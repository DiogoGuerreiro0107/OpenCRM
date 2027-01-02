import { BadGatewayException, HttpException, Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { EmailService } from "../../email/email.service";
import { clip } from "../../email-intake/intake-rules";
import { replyHeaders, replySubject } from "../request-rules";
import { ChannelProvider, OutboundRecord, ReplyTarget } from "./channel-provider";

/**
 * O email (Fase 10h1, agora o primeiro adaptador do contrato): sai da caixa do pedido (ou da primeira), com o assunto
 * `Re: … [AT-0001]` e os cabeçalhos da conversa. Se o SMTP falhar, `502` e nada se grava.
 */
@Injectable()
export class EmailChannel implements ChannelProvider {
  readonly channel = "EMAIL" as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  async send(target: ReplyTarget, text: string): Promise<OutboundRecord> {
    const thread = await this.prisma.serviceRequestMessage.findMany({
      where: { requestId: target.requestId, emailMessageId: { not: null } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { kind: true, emailMessage: { select: { messageId: true, subject: true } } },
    });
    const emails = thread.filter((m) => m.emailMessage);
    const headers = replyHeaders(emails.map((m) => ({ messageId: m.emailMessage!.messageId, inbound: m.kind === "INBOUND" })));
    const subject = replySubject(emails[0]?.emailMessage?.subject ?? target.title, target.number);
    try {
      const sent = await this.email.send(
        { to: [target.customerAddress], subject, text, contactId: target.contactId ?? undefined, companyId: target.companyId ?? undefined },
        { accountId: target.accountId, ...headers },
      );
      return { emailMessageId: sent.id };
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw new BadGatewayException(`O email não saiu: ${clip((err as Error).message, 200)}`);
    }
  }

  afterSave(): void {
    // O email já saiu.
  }
}
