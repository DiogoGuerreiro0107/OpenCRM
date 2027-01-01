import { Prisma } from "@prisma/client";
import { BadRequestException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import * as nodemailer from "nodemailer";
import { PrismaService } from "../prisma/prisma.service";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { foldSearch } from "../common/search-text";
import { MinioService } from "./minio.service";
import { SecretsService } from "../common/secrets.service";
import { IngestEmailDto } from "./dto/ingest-email.dto";
import { QueryEmailMessagesDto } from "./dto/query-email-messages.dto";
import { SendEmailDto } from "./dto/send-email.dto";

const MESSAGE_INCLUDE = {
  attachments: true,
  contact: { select: { id: true, name: true } },
  company: { select: { id: true, name: true } },
};

/** Mais recente primeiro (sentAt, id): cursor e ordem das mensagens. */
const SENT_RECENT_FIRST: KeyField[] = [
  { field: "sentAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

/** O que a ingestão passa a quem quer reagir a uma mensagem recebida nova (Fase 9f: entrada por email). */
export interface IngestedMessage {
  id: string;
  accountId: string;
  messageId: string;
  fromAddress: string;
  fromName: string | null;
  toAddresses: string[];
  subject: string | null;
  textBody: string | null;
  contactId: string | null;
  companyId: string | null;
}
export interface IngestExtras {
  inReplyTo?: string;
  references?: string[];
  autoReply?: boolean;
}
export type IngestHook = (message: IngestedMessage, extras: IngestExtras) => Promise<void>;

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly ingestHooks: IngestHook[] = [];

  /**
   * Corre depois de gravar uma mensagem recebida NOVA (a repetida não). Um erro do gancho não falha a ingestão: a
   * mensagem fica na caixa como sempre (o gancho regista os seus erros onde fizer sentido).
   */
  registerIngestHook(hook: IngestHook) {
    this.ingestHooks.push(hook);
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly minio: MinioService,
    private readonly secrets: SecretsService,
  ) {}

  findAll(query: QueryEmailMessagesDto) {
    const where: Prisma.EmailMessageWhereInput = { contactId: query.contactId, companyId: query.companyId };
    const term = query.search ? foldSearch(query.search.trim()) : "";
    if (term) where.searchText = { contains: term };
    return readPage(SENT_RECENT_FIRST, query, (after, take) =>
      this.prisma.emailMessage.findMany({
        where: after ? { AND: [where, after] } : where,
        orderBy: orderByKey(SENT_RECENT_FIRST),
        take,
        include: MESSAGE_INCLUDE,
      }),
    );
  }

  async findOne(id: string) {
    const message = await this.prisma.emailMessage.findUnique({ where: { id }, include: MESSAGE_INCLUDE });
    if (!message) throw new NotFoundException("Mensagem não encontrada");
    return message;
  }

  async getAttachmentDownloadUrl(attachmentId: string) {
    const attachment = await this.prisma.attachment.findUnique({ where: { id: attachmentId } });
    if (!attachment) throw new NotFoundException("Anexo não encontrado");
    return this.minio.getDownloadUrl(attachment.storageKey);
  }

  async ingest(dto: IngestEmailDto) {
    const account = await this.prisma.emailAccount.findUnique({ where: { email: dto.accountEmail } });
    if (!account) throw new NotFoundException("Conta de email não encontrada");

    const existing = await this.prisma.emailMessage.findUnique({ where: { messageId: dto.messageId } });
    if (existing) return existing;

    const { contactId, companyId } = await this.matchContactAndCompany([dto.fromAddress, ...dto.toAddresses]);

    const created = await this.prisma.emailMessage.create({
      data: {
        accountId: account.id,
        direction: "INBOUND",
        messageId: dto.messageId,
        fromAddress: dto.fromAddress,
        fromName: dto.fromName,
        toAddresses: dto.toAddresses,
        subject: dto.subject,
        textBody: dto.textBody,
        htmlBody: dto.htmlBody,
        sentAt: new Date(dto.sentAt),
        contactId,
        companyId,
        attachments: dto.attachments?.length
          ? {
              create: dto.attachments.map((a) => ({
                filename: a.filename,
                mimeType: a.mimeType,
                size: a.size,
                storageKey: a.storageKey,
              })),
            }
          : undefined,
      },
      include: MESSAGE_INCLUDE,
    });

    const extras: IngestExtras = { inReplyTo: dto.inReplyTo, references: dto.references, autoReply: dto.autoReply };
    for (const hook of this.ingestHooks) {
      try {
        await hook(created, extras);
      } catch (err) {
        this.logger.error(`Gancho da ingestão falhou na mensagem ${created.id}: ${(err as Error).message}`);
      }
    }
    return created;
  }

  /**
   * Envia e grava o email enviado. `opts` só por código (Fase 10h1, o atendimento): a caixa de onde sai (se já não
   * existir, a primeira) e os cabeçalhos de resposta, para o cliente ver a conversa no mesmo fio.
   */
  async send(dto: SendEmailDto, opts: { accountId?: string | null; inReplyTo?: string; references?: string[] } = {}) {
    const chosen = opts.accountId ? await this.prisma.emailAccount.findUnique({ where: { id: opts.accountId } }) : null;
    const account = chosen ?? (await this.prisma.emailAccount.findFirst({ orderBy: { createdAt: "asc" } }));
    if (!account) throw new BadRequestException("Nenhuma conta de email configurada");

    const transporter = nodemailer.createTransport({
      host: account.smtpHost,
      port: account.smtpPort,
      secure: account.smtpSecure,
      auth: { user: account.username, pass: this.secrets.decrypt(account.password, "EmailAccount.password") },
    });

    const info = await transporter.sendMail({
      from: account.email,
      to: dto.to,
      subject: dto.subject,
      text: dto.text,
      ...(opts.inReplyTo ? { inReplyTo: opts.inReplyTo } : {}),
      ...(opts.references?.length ? { references: opts.references } : {}),
    });

    const { contactId, companyId } =
      dto.contactId || dto.companyId
        ? { contactId: dto.contactId, companyId: dto.companyId }
        : await this.matchContactAndCompany(dto.to);

    return this.prisma.emailMessage.create({
      data: {
        accountId: account.id,
        direction: "OUTBOUND",
        messageId: info.messageId ?? `outbound-${Date.now()}@opencrm.local`,
        fromAddress: account.email,
        fromName: null,
        toAddresses: dto.to,
        subject: dto.subject,
        textBody: dto.text,
        sentAt: new Date(),
        contactId,
        companyId,
      },
      include: MESSAGE_INCLUDE,
    });
  }

  async sendRaw(to: string, subject: string, text: string) {
    const account = await this.prisma.emailAccount.findFirst();
    if (!account) throw new BadRequestException("Nenhuma conta de email configurada");

    const transporter = nodemailer.createTransport({
      host: account.smtpHost,
      port: account.smtpPort,
      secure: account.smtpSecure,
      auth: { user: account.username, pass: this.secrets.decrypt(account.password, "EmailAccount.password") },
    });

    await transporter.sendMail({ from: account.email, to, subject, text });
  }

  private async matchContactAndCompany(addresses: string[]) {
    const normalized = addresses.map((a) => a.toLowerCase());
    const contact = await this.prisma.contact.findFirst({
      where: { email: { in: normalized, mode: "insensitive" } },
      select: { id: true, companyId: true },
    });
    return {
      contactId: contact?.id,
      companyId: contact?.companyId ?? undefined,
    };
  }
}
