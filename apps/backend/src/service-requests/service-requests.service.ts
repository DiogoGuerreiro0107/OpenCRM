import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, OnModuleInit } from "@nestjs/common";
import { Prisma, ServiceChannel, WorkItemPriority, WorkItemStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { TaskWriteChange, TasksService } from "../tasks/tasks.service";
import { IngestExtras, IngestedMessage } from "../email/email.service";
import { NotificationsService } from "../notifications/notifications.service";
import { RealtimeService } from "../realtime/realtime.service";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";
import { ServiceCasesService, serviceCode } from "../service-cases/service-cases.service";
import { SERVICE_REQUEST_TYPE } from "../work-item-types/system-types";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { foldSearch } from "../common/search-text";
import { monotonicNow } from "../common/monotonic-clock";
import { ExtensionSettingsService } from "../extensions/extension-settings.service";
import { MAX_PROBLEM, clip, parentIds, senderLabel, subjectOf } from "../email-intake/intake-rules";
import {
  ConvertServiceRequestDto,
  CreateServiceRequestDto,
  NoteServiceRequestDto,
  QueryServiceRequestsDto,
  ReplyServiceRequestDto,
} from "./dto/service-requests.dto";
import {
  afterInbound,
  afterOutbound,
  canReply,
  cleanPhone,
  deliveryAfter,
  joinsLatest,
  replyChannel,
  requestCode,
  searchNumber,
  titleFrom,
  tokenNumber,
  viewFilter,
} from "./request-rules";
import { ChannelProvider, isValidRecord, ReplyTarget } from "./channels/channel-provider";
import { EmailChannel } from "./channels/email-channel";
import { WhatsAppChannel } from "./channels/whatsapp-channel";
import { matchCustomer } from "./customer-match";
import { ServiceQueueService } from "./service-queue.service";
import { nextTags } from "./queue-rules";
import { SetServiceRequestTagsDto } from "./dto/service-queue.dto";
import { SlaService, requestOverdueFilter } from "../sla/sla.service";
import { PermissionsService } from "../auth/permissions.service";
import { LeadsService } from "../leads/leads.service";
import { OrdersService } from "../orders/orders.service";
import { orderCode } from "../orders/order-code";
import { conversionNotes, leadFromRequest, ORDER_NOTES_MAX } from "./conversion-rules";

export const REQUESTS_MODULE = "atendimento";
const REALTIME = "service-requests";

const REQUEST_INCLUDE = {
  workItem: {
    select: {
      title: true,
      status: true,
      priority: true,
      assigneeId: true,
      assignee: { select: { id: true, name: true } },
      contact: { select: { id: true, name: true, email: true, phone: true } },
      company: { select: { id: true, name: true } },
      closedAt: true,
    },
  },
  account: { select: { id: true, email: true } },
  serviceCase: { select: { workItemId: true, number: true } },
  lead: { select: { id: true, name: true } },
  order: { select: { id: true, number: true } },
  slaPolicy: { select: { id: true, name: true } },
  tags: { select: { tag: { select: { id: true, name: true, color: true, active: true } } }, orderBy: { tag: { nameKey: "asc" } } },
} satisfies Prisma.ServiceRequestInclude;
type RequestRow = Prisma.ServiceRequestGetPayload<{ include: typeof REQUEST_INCLUDE }>;

const MESSAGE_INCLUDE = {
  author: { select: { id: true, name: true } },
  emailMessage: {
    select: {
      id: true,
      messageId: true,
      fromAddress: true,
      fromName: true,
      toAddresses: true,
      subject: true,
      textBody: true,
      sentAt: true,
      redactedAt: true,
      attachments: { select: { id: true, filename: true, mimeType: true, size: true }, orderBy: { filename: "asc" } },
    },
  },
} satisfies Prisma.ServiceRequestMessageInclude;
type MessageRow = Prisma.ServiceRequestMessageGetPayload<{ include: typeof MESSAGE_INCLUDE }>;

/** A caixa: a conversa mais recente primeiro. */
const RECENT_FIRST: KeyField[] = [
  { field: "lastMessageAt", dir: "desc", kind: "date" },
  { field: "workItemId", dir: "desc", kind: "string" },
];
/** A conversa, das mais recentes para trás. */
const MESSAGES_RECENT_FIRST: KeyField[] = [
  { field: "createdAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

/** A fila das respostas por WhatsApp: as mais antigas primeiro. */
const OLDEST_FIRST: KeyField[] = [
  { field: "createdAt", dir: "asc", kind: "date" },
  { field: "id", dir: "asc", kind: "string" },
];

const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

const OPEN_STATUSES: WorkItemStatus[] = ["PENDING", "IN_PROGRESS"];

/** A primeira mensagem de um pedido novo: o email, ou o texto (com quem a registou, nos pedidos à mão). */
interface FirstMessage {
  emailMessageId?: string;
  body?: string;
  externalId?: string;
  authorId?: string;
}

/** Um pedido novo, de qualquer canal. */
interface OpenRequest {
  channel: ServiceChannel;
  title: string;
  assigneeId: string;
  /** Quem cria (o responsável nas entradas automáticas; quem regista, à mão). */
  actorId: string;
  /** Avisa o responsável mesmo quando é ele quem cria (as entradas automáticas). */
  notifyAlways: boolean;
  contactId?: string | null;
  companyId?: string | null;
  priority?: WorkItemPriority;
  customerName?: string | null;
  customerAddress?: string | null;
  customerPhone?: string | null;
  accountId?: string | null;
  first: FirstMessage | null;
  /**
   * Entrou sozinho (email, WhatsApp, formulário, chamada perdida): passa pela «Atribuição dos pedidos novos» (Fase
   * 10h3), com `assigneeId` como quem o recebe. O pedido à mão fica com o responsável escolhido.
   */
  routed?: true;
}

/** Uma mensagem do cliente a juntar a um pedido que já existe. */
interface InboundMessage {
  channel: ServiceChannel;
  emailMessageId?: string;
  body?: string;
  externalId?: string;
}

/** O que aconteceu a uma chamada perdida (o resumo da sincronização conta-as). */
export type MissedCallOutcome = "created" | "joined" | "duplicate" | "off" | "no-assignee";

/** Uma mensagem do WhatsApp que chega pela API pública. */
export interface WhatsAppInbound {
  externalId: string;
  from: string;
  name?: string | null;
  text: string;
}

/** Um pedido do formulário do site. */
export interface FormRequest {
  name: string;
  email?: string | null;
  phone?: string | null;
  subject?: string | null;
  message: string;
}

/**
 * Atendimento (módulo `atendimento`, Fase 10h1, docs/plano-fase-10-modulos-adicionais.md): os pedidos dos clientes por
 * email. Cada pedido é um item de trabalho do tipo «Pedido de atendimento» com a conversa à parte. Ver um pedido segue o
 * âmbito das tarefas; o estado, o responsável e a prioridade mudam-se pela API das tarefas.
 */
@Injectable()
export class ServiceRequestsService implements OnModuleInit {
  private readonly logger = new Logger(ServiceRequestsService.name);
  /** Os pedidos a converter agora mesmo (um servidor só): o segundo pedido ao mesmo tempo recebe 409. */
  private readonly converting = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly tasks: TasksService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    private readonly scopes: ScopesService,
    private readonly serviceCases: ServiceCasesService,
    private readonly settings: ExtensionSettingsService,
    private readonly queue: ServiceQueueService,
    private readonly sla: SlaService,
    private readonly permissions: PermissionsService,
    private readonly leads: LeadsService,
    private readonly orders: OrdersService,
    emailChannel: EmailChannel,
    whatsappChannel: WhatsAppChannel,
  ) {
    this.channels = { EMAIL: emailChannel, WHATSAPP: whatsappChannel };
  }

  onModuleInit() {
    // Venha a mudança de onde vier (a ficha, /tasks, uma automação): mudar o responsável, ou fechar, tira da fila.
    this.tasks.registerWriteHook((taskId, change) => this.leaveQueueOnWrite(taskId, change));
  }

  /**
   * Um pedido sai da fila dos por atribuir quando lhe mudam o responsável (mesmo para a mesma pessoa: escolheu-se
   * alguém) ou quando fecha (resolvido ou fechado).
   */
  private async leaveQueueOnWrite(taskId: string, change: TaskWriteChange) {
    if (change.created) return;
    const queued = { workItemId: taskId, queuedAt: { not: null } };
    let left = 0;
    if (change.requestedFields.includes("assigneeId")) left = (await this.prisma.serviceRequest.updateMany({ where: queued, data: { queuedAt: null } })).count;
    else if (change.changedFields.includes("status")) {
      left = (await this.prisma.serviceRequest.updateMany({ where: { ...queued, workItem: { status: { in: ["DONE", "CANCELLED"] } } }, data: { queuedAt: null } })).count;
    }
    if (left > 0) this.realtime.emit(REALTIME, "assigned");
  }

  /** Os canais de resposta (o contrato `ChannelProvider`, Fase 10h2). */
  private readonly channels: Record<"EMAIL" | "WHATSAPP", ChannelProvider>;

  // ---------------------------------------------------------------- a entrada (chamada pela entrada por email)

  /** Um pedido novo a partir de um email, em nome do responsável da regra (que é avisado, como nas outras entradas). */
  async createFromEmail(message: IngestedMessage, assigneeId: string): Promise<{ workItemId: string }> {
    const title = message.subject?.trim() ? subjectOf(message) : clip(`Email de ${senderLabel(message)}`, 200);
    return this.open({
      channel: "EMAIL",
      title,
      assigneeId,
      actorId: assigneeId,
      notifyAlways: true,
      contactId: message.contactId,
      companyId: message.companyId,
      customerName: message.fromName?.trim() || null,
      customerAddress: message.fromAddress.trim().toLowerCase(),
      accountId: message.accountId,
      first: { emailMessageId: message.id },
      routed: true,
    });
  }

  /**
   * Cria o item de trabalho e o pedido, com a primeira mensagem, pela API das tarefas (as regras, as automações e o
   * aviso ao responsável de sempre).
   */
  private async open(o: OpenRequest): Promise<{ workItemId: string }> {
    const routing = o.routed ? await this.queue.route(o.assigneeId) : { assigneeId: o.assigneeId, queued: false };
    const now = monotonicNow();
    const created = await this.tasks.create(
      {
        title: o.title,
        typeId: SERVICE_REQUEST_TYPE,
        serviceRequest: true,
        contactId: o.contactId ?? undefined,
        companyId: o.companyId ?? undefined,
        priority: o.priority,
        assigneeId: routing.assigneeId,
        ...(o.notifyAlways ? { notify: "always" as const } : {}),
      },
      o.actorId,
      undefined,
      async (workItemId) => {
        await this.prisma.serviceRequest.create({
          data: {
            workItemId,
            channel: o.channel,
            customerName: o.customerName || null,
            customerAddress: o.customerAddress || null,
            customerPhone: o.customerPhone || null,
            accountId: o.accountId ?? null,
            awaiting: "US",
            lastMessageAt: now,
            queuedAt: routing.queued ? now : null,
            ...(o.first
              ? {
                  messages: {
                    create: {
                      kind: "INBOUND",
                      channel: o.channel,
                      emailMessageId: o.first.emailMessageId,
                      body: o.first.body,
                      externalId: o.first.externalId,
                      authorId: o.first.authorId,
                      createdAt: now,
                    },
                  },
                }
              : {}),
          },
        });
      },
    );
    if (routing.queued) {
      const { number } = await this.prisma.serviceRequest.findUniqueOrThrow({ where: { workItemId: created.id }, select: { number: true } });
      await this.queue.notifyQueued({ id: created.id, code: requestCode(number), title: o.title, holderId: routing.assigneeId });
    }
    this.realtime.emit(REALTIME, "created");
    return { workItemId: created.id };
  }

  /**
   * Junta a mensagem ao pedido a que responde, se houver: pelos cabeçalhos (qualquer email da conversa, nosso ou do
   * cliente) ou pela marca `[AT-0001]` no assunto, esta só quando o remetente é o cliente do pedido. Devolve se juntou.
   */
  async joinReply(message: IngestedMessage, extras: IngestExtras): Promise<boolean> {
    if (!this.modules.isEnabled(REQUESTS_MODULE)) return false;
    const requestId = await this.requestFor(message, extras);
    if (!requestId) return false;
    await this.appendInbound(requestId, { channel: "EMAIL", emailMessageId: message.id }, senderLabel(message));
    return true;
  }

  /**
   * Junta uma mensagem do cliente a um pedido: fica à espera de nós, o resolvido reabre e o responsável é avisado.
   * Devolve o id da mensagem, ou null se já lá estava (o mesmo email, ou o mesmo id externo no canal).
   */
  private async appendInbound(requestId: string, m: InboundMessage, sender: string): Promise<string | null> {
    const now = monotonicNow();
    let messageId: string;
    try {
      messageId = (
        await this.prisma.serviceRequestMessage.create({
          data: { requestId, kind: "INBOUND", channel: m.channel, emailMessageId: m.emailMessageId, body: m.body, externalId: m.externalId, createdAt: now },
          select: { id: true },
        })
      ).id;
    } catch (err) {
      if (isUniqueViolation(err)) return null; // a mesma mensagem outra vez
      throw err;
    }
    const request = await this.prisma.serviceRequest.update({
      where: { workItemId: requestId },
      data: { awaiting: "US", lastMessageAt: now },
      select: { number: true, workItem: { select: { status: true, assigneeId: true, title: true } } },
    });
    const next = afterInbound(request.workItem.status);
    if (next.reopened) await this.setStatus(requestId, next.status, request.workItem.assigneeId);
    await this.notifications
      .notify({
        userIds: [request.workItem.assigneeId],
        type: "SERVICE_REQUEST_REPLY",
        title: `${requestCode(request.number)}: resposta de ${sender}`,
        body: next.reopened ? `«${request.workItem.title}» estava resolvido e foi reaberto.` : `«${request.workItem.title}»`,
        link: `/atendimento/${requestId}`,
        entityType: "WORK_ITEM",
        entityId: requestId,
        actorId: null,
      })
      .catch((err: Error) => this.logger.warn(`Aviso da resposta no pedido ${requestId} falhou: ${err.message}`));
    this.realtime.emit(REALTIME, "message");
    return messageId;
  }

  private async requestFor(message: IngestedMessage, extras: IngestExtras): Promise<string | null> {
    const parents = parentIds(extras.inReplyTo, extras.references);
    if (parents.length > 0) {
      const hit = await this.prisma.serviceRequestMessage.findFirst({
        where: { emailMessage: { messageId: { in: parents } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { requestId: true },
      });
      if (hit) return hit.requestId;
    }
    const number = tokenNumber(message.subject);
    if (!number) return null;
    const request = await this.prisma.serviceRequest.findUnique({ where: { number }, select: { workItemId: true, customerAddress: true } });
    if (!request?.customerAddress || request.customerAddress !== message.fromAddress.trim().toLowerCase()) return null;
    return request.workItemId;
  }

  // ---------------------------------------------------------------- os outros canais (Fase 10h2)

  /**
   * Uma mensagem de WhatsApp (pela API pública, do n8n com o WAHA). Junta-se ao pedido de WhatsApp mais recente do
   * número se estiver em aberto, ou resolvido há pouco (reabre); senão abre um pedido novo, para quem criou a chave.
   * O mesmo `externalId` outra vez devolve a mensagem que já existe.
   */
  async receiveWhatsApp(m: WhatsAppInbound, ownerId: string) {
    const phone = cleanPhone(m.from);
    if (!phone) throw new BadRequestException("O número de quem enviou não é válido");
    const text = m.text.trim();
    if (!text) throw new BadRequestException("A mensagem não tem texto");
    const name = m.name?.trim() || null;

    const existing = await this.existingMessage("WHATSAPP", m.externalId);
    if (existing) return existing;

    const latest = await this.prisma.serviceRequest.findFirst({
      where: { channel: "WHATSAPP", customerAddress: phone },
      orderBy: [{ lastMessageAt: "desc" }, { workItemId: "desc" }],
      select: { workItemId: true, lastMessageAt: true, workItem: { select: { status: true } } },
    });
    if (latest && joinsLatest(latest.workItem.status, latest.lastMessageAt, new Date())) {
      const messageId = await this.appendInbound(latest.workItemId, { channel: "WHATSAPP", body: text, externalId: m.externalId }, name ?? phone);
      if (!messageId) return (await this.existingMessage("WHATSAPP", m.externalId))!;
      return { ...(await this.codeOf(latest.workItemId)), messageId, createdRequest: false, duplicate: false };
    }

    const customer = await matchCustomer(this.prisma, { phone });
    const { workItemId } = await this.open({
      channel: "WHATSAPP",
      title: titleFrom(text, `WhatsApp de ${name ?? phone}`),
      assigneeId: ownerId,
      actorId: ownerId,
      notifyAlways: true,
      ...customer,
      customerName: name,
      customerAddress: phone,
      customerPhone: phone,
      first: { body: text, externalId: m.externalId },
      routed: true,
    });
    const first = await this.prisma.serviceRequestMessage.findFirstOrThrow({ where: { requestId: workItemId }, select: { id: true } });
    return { ...(await this.codeOf(workItemId)), messageId: first.id, createdRequest: true, duplicate: false };
  }

  private async existingMessage(channel: ServiceChannel, externalId: string) {
    const row = await this.prisma.serviceRequestMessage.findUnique({
      where: { channel_externalId: { channel, externalId } },
      select: { id: true, requestId: true },
    });
    return row ? { ...(await this.codeOf(row.requestId)), messageId: row.id, createdRequest: false, duplicate: true } : null;
  }

  private async codeOf(requestId: string) {
    const r = await this.prisma.serviceRequest.findUniqueOrThrow({ where: { workItemId: requestId }, select: { number: true } });
    return { requestId, code: requestCode(r.number) };
  }

  /** Um pedido do formulário do site (pela API pública), para quem criou a chave. Responde-se por email, se o houver. */
  async fromForm(f: FormRequest, ownerId: string) {
    const email = f.email?.trim().toLowerCase() || null;
    const phone = f.phone?.trim() ? cleanPhone(f.phone) : null;
    if (f.phone?.trim() && !phone) throw new BadRequestException("O telefone não é válido");
    if (!email && !phone) throw new BadRequestException("Indica o email ou o telefone do cliente");
    const name = f.name.trim();
    const text = f.message.trim();
    if (!text) throw new BadRequestException("A mensagem não pode ficar vazia");
    const customer = await matchCustomer(this.prisma, { email, phone });
    const { workItemId } = await this.open({
      channel: "FORM",
      title: titleFrom(f.subject, `Pedido de ${name}`),
      assigneeId: ownerId,
      actorId: ownerId,
      notifyAlways: true,
      ...customer,
      customerName: name,
      customerAddress: email,
      customerPhone: phone,
      first: { body: text },
      routed: true,
    });
    return this.prisma.serviceRequest.findUniqueOrThrow({
      where: { workItemId },
      select: { workItemId: true, number: true, channel: true, createdAt: true, workItem: { select: { status: true } } },
    });
  }

  /**
   * Uma chamada perdida (da sincronização da Zadarma), se as definições o pedirem: junta-se ao pedido de telefone em
   * aberto do mesmo número, ou abre um novo para o responsável das definições. Nunca lança por estar desligado.
   */
  async fromMissedCall(call: { externalId: string; fromNumber: string; contactId?: string | null; companyId?: string | null }): Promise<MissedCallOutcome> {
    if (!this.modules.isEnabled(REQUESTS_MODULE)) return "off";
    const settings = this.settings.get(REQUESTS_MODULE);
    if (settings.missedCalls !== true) return "off";
    const assigneeId = typeof settings.missedCallsAssignee === "string" ? settings.missedCallsAssignee : null;
    const assignee = assigneeId ? await this.prisma.user.findFirst({ where: { id: assigneeId, active: true }, select: { id: true } }) : null;
    if (!assignee) return "no-assignee";
    const phone = cleanPhone(call.fromNumber);
    if (!phone) return "off";
    if (await this.existingMessage("PHONE", call.externalId)) return "duplicate";

    const body = `Chamada perdida de ${phone}`;
    const open = await this.prisma.serviceRequest.findFirst({
      where: { channel: "PHONE", customerPhone: phone, workItem: { status: { in: OPEN_STATUSES } } },
      orderBy: [{ lastMessageAt: "desc" }, { workItemId: "desc" }],
      select: { workItemId: true },
    });
    if (open) return (await this.appendInbound(open.workItemId, { channel: "PHONE", body, externalId: call.externalId }, phone)) ? "joined" : "duplicate";

    const contact = call.contactId ? await this.prisma.contact.findUnique({ where: { id: call.contactId }, select: { name: true } }) : null;
    await this.open({
      channel: "PHONE",
      title: titleFrom(null, `Chamada perdida de ${contact?.name ?? phone}`),
      assigneeId: assignee.id,
      actorId: assignee.id,
      notifyAlways: true,
      contactId: call.contactId,
      companyId: call.companyId,
      customerName: contact?.name ?? null,
      customerPhone: phone,
      first: { body, externalId: call.externalId },
      routed: true,
    });
    return "created";
  }

  /** Um pedido registado à mão (telefone, balcão). O email do cliente, se houver, é por onde se responde. */
  async createManual(dto: CreateServiceRequestDto, viewer: Viewer) {
    const title = dto.title.trim();
    if (!title) throw new BadRequestException("O título não pode ficar vazio");
    const email = dto.customerEmail?.trim().toLowerCase() || null;
    const phone = dto.customerPhone?.trim() ? cleanPhone(dto.customerPhone) : null;
    if (dto.customerPhone?.trim() && !phone) throw new BadRequestException("O telefone não é válido");
    const chosen = dto.contactId || dto.companyId;
    const customer = chosen ? { contactId: dto.contactId ?? null, companyId: dto.companyId ?? null } : await matchCustomer(this.prisma, { email, phone });
    const body = dto.body?.trim();
    const { workItemId } = await this.open({
      channel: dto.channel,
      title,
      assigneeId: dto.assigneeId ?? viewer.userId,
      actorId: viewer.userId,
      notifyAlways: false,
      ...customer,
      priority: dto.priority,
      customerName: dto.customerName?.trim() || null,
      customerAddress: email,
      customerPhone: phone,
      first: body ? { body, authorId: viewer.userId } : null,
    });
    return this.findOne(workItemId, viewer);
  }

  // ---------------------------------------------------------------- a fila das respostas por WhatsApp (o n8n)

  private static readonly OUTBOX_SELECT = {
    id: true,
    requestId: true,
    body: true,
    delivery: true,
    deliveryError: true,
    externalId: true,
    createdAt: true,
    request: { select: { number: true, customerAddress: true } },
  } satisfies Prisma.ServiceRequestMessageSelect;

  /** As respostas por WhatsApp por enviar, as mais antigas primeiro. */
  async outbox(q: { cursor?: string; limit?: number }) {
    const where: Prisma.ServiceRequestMessageWhereInput = { channel: "WHATSAPP", kind: "OUTBOUND", delivery: "PENDING", body: { not: null } };
    return readPage(OLDEST_FIRST, q, (after, take) =>
      this.prisma.serviceRequestMessage.findMany({
        where: after ? { AND: [where, after] } : where,
        orderBy: orderByKey(OLDEST_FIRST),
        take,
        select: ServiceRequestsService.OUTBOX_SELECT,
      }),
    );
  }

  async outboxMessage(id: string) {
    const row = await this.prisma.serviceRequestMessage.findFirst({
      where: { id, channel: "WHATSAPP", kind: "OUTBOUND", delivery: { not: null } },
      select: ServiceRequestsService.OUTBOX_SELECT,
    });
    if (!row) throw new NotFoundException("Mensagem não encontrada");
    return row;
  }

  /** O n8n confirma o envio: enviada (com o id do WhatsApp) ou não saiu (com a razão). Repetir não muda nada. */
  async deliveryResult(id: string, result: { status: "SENT" | "FAILED"; externalId?: string | null; error?: string | null }) {
    const row = await this.outboxMessage(id);
    const next = deliveryAfter(row.delivery!, result.status);
    if (!next) return row;
    try {
      await this.prisma.serviceRequestMessage.update({
        where: { id },
        data:
          next === "SENT"
            ? { delivery: "SENT", deliveryError: null, externalId: result.externalId?.trim() || row.externalId }
            : { delivery: "FAILED", deliveryError: clip(result.error?.trim() || "Sem razão indicada", 500) },
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException("Esse id do WhatsApp já está noutra mensagem");
      throw err;
    }
    this.realtime.emit(REALTIME, "delivery");
    return this.outboxMessage(id);
  }

  // ---------------------------------------------------------------- a caixa

  async list(q: QueryServiceRequestsDto, viewer: Viewer) {
    const filter = viewFilter(q.view ?? "OPEN");
    const allowed = await this.scopes.workItemAssignees(viewer);
    const and: Prisma.ServiceRequestWhereInput[] = [{ workItem: { status: { in: filter.status } } }];
    if (q.mine) and.push({ workItem: { assigneeId: { in: allowed && !allowed.includes(viewer.userId) ? [] : [viewer.userId] } } });
    // Os por atribuir veem-se sempre (Fase 10h3), como as leads por atribuir.
    else if (allowed) and.push({ OR: [{ workItem: { assigneeId: { in: allowed } } }, { queuedAt: { not: null } }] });
    if (filter.awaiting) and.push({ awaiting: filter.awaiting });
    if (filter.queued) and.push({ queuedAt: { not: null } });
    if (filter.overdue) and.push(requestOverdueFilter(new Date()));
    if (q.tagId) and.push({ tags: { some: { tagId: q.tagId } } });
    const raw = q.search?.trim() ?? "";
    if (raw) {
      const term = foldSearch(raw);
      const number = searchNumber(raw);
      and.push({
        OR: [{ searchText: { contains: term } }, { workItem: { searchText: { contains: term } } }, ...(number ? [{ number }] : [])],
      });
    }
    const page = await readPage(RECENT_FIRST, q, (after, take) =>
      this.prisma.serviceRequest.findMany({
        where: { AND: after ? [...and, after] : and },
        orderBy: orderByKey(RECENT_FIRST),
        take,
        include: REQUEST_INCLUDE,
      }),
    );
    return { items: page.items.map((r) => this.present(r)), nextCursor: page.nextCursor };
  }

  /** Os meus pedidos em aberto à espera de nós (o número no menu). */
  async counts(viewer: Viewer) {
    const [waitingUs, queued] = await Promise.all([
      this.prisma.serviceRequest.count({ where: { awaiting: "US", queuedAt: null, workItem: { assigneeId: viewer.userId, status: { in: OPEN_STATUSES } } } }),
      this.prisma.serviceRequest.count({ where: { queuedAt: { not: null }, workItem: { status: { in: OPEN_STATUSES } } } }),
    ]);
    return { waitingUs, queued };
  }

  async findOne(id: string, viewer: Viewer) {
    await this.assertVisible(id, viewer);
    const row = await this.prisma.serviceRequest.findUnique({ where: { workItemId: id }, include: REQUEST_INCLUDE });
    if (!row) throw new NotFoundException("Pedido não encontrado");
    return this.present(row);
  }

  async messages(id: string, q: QueryServiceRequestsDto, viewer: Viewer) {
    await this.assertVisible(id, viewer);
    const page = await readPage(MESSAGES_RECENT_FIRST, q, (after, take) =>
      this.prisma.serviceRequestMessage.findMany({
        where: after ? { AND: [{ requestId: id }, after] } : { requestId: id },
        orderBy: orderByKey(MESSAGES_RECENT_FIRST),
        take,
        include: MESSAGE_INCLUDE,
      }),
    );
    return { items: page.items.map((m) => this.presentMessage(m)), nextCursor: page.nextCursor };
  }

  // ---------------------------------------------------------------- responder, notas, converter

  async reply(id: string, dto: ReplyServiceRequestDto, viewer: Viewer) {
    await this.assertVisible(id, viewer);
    const request = await this.prisma.serviceRequest.findUnique({
      where: { workItemId: id },
      select: {
        number: true,
        channel: true,
        accountId: true,
        customerAddress: true,
        firstResponseAt: true,
        queuedAt: true,
        workItem: { select: { status: true, title: true, contactId: true, companyId: true } },
      },
    });
    if (!request) throw new NotFoundException("Pedido não encontrado");
    if (!canReply(request.workItem.status)) throw new BadRequestException("O pedido está fechado: reabre-o para responder");
    const via = replyChannel(request.channel, request.customerAddress);
    if (!via) {
      throw new BadRequestException(
        request.channel === "EMAIL" || request.channel === "WHATSAPP"
          ? "O pedido já não tem o endereço do cliente (foi anonimizado)"
          : "Este pedido não tem por onde responder (sem o email do cliente): liga ao cliente e deixa uma nota",
      );
    }
    const target = this.targetOf(id, request);
    const channel = this.channels[via];
    const record = await channel.send(target, dto.body);
    if (!isValidRecord(record)) throw new Error(`O canal ${via} devolveu uma mensagem inválida`);

    const now = monotonicNow();
    const message = await this.prisma.serviceRequestMessage.create({
      data: {
        requestId: id,
        kind: "OUTBOUND",
        channel: via,
        authorId: viewer.userId,
        emailMessageId: record.emailMessageId,
        body: record.body,
        delivery: record.delivery,
        createdAt: now,
      },
      include: MESSAGE_INCLUDE,
    });
    channel.afterSave(message.id, target);
    await this.prisma.serviceRequest.update({
      where: { workItemId: id },
      data: { awaiting: "CUSTOMER", lastMessageAt: now, ...(request.firstResponseAt ? {} : { firstResponseAt: now }) },
    });
    // Por atribuir (Fase 10h3): quem responde fica com o pedido (antes do estado, para «e resolver» já ser seu).
    const taken = request.queuedAt ? await this.takeFromQueue(id, viewer.userId) : null;
    const claimWarning =
      taken && "refused" in taken
        ? `A resposta saiu, mas não foi possível ficar com o pedido: ${taken.refused}`
        : taken && "holder" in taken
          ? `A resposta saiu; o pedido já estava com ${taken.holder}`
          : null;
    const next = afterOutbound(request.workItem.status, dto.resolve === true);
    const warning = next.status !== request.workItem.status ? await this.trySetStatus(id, next.status, viewer.userId, "A resposta saiu") : null;
    // «E resolver» recusado (uma regra, uma checklist): o pedido fica pelo menos «Em curso», como numa resposta simples.
    const fallback = afterOutbound(request.workItem.status, false).status;
    if (warning && fallback !== request.workItem.status) await this.trySetStatus(id, fallback, viewer.userId, "A resposta saiu");
    this.realtime.emit(REALTIME, "message");
    return { message: this.presentMessage(message), warning: [claimWarning, warning].filter(Boolean).join(". ") || null };
  }

  // ---------------------------------------------------------------- a fila e as etiquetas (Fase 10h3)

  /**
   * «Ficar com ele»: um pedido por atribuir passa para quem carrega (pela API das tarefas, com as regras e os avisos
   * de sempre). Se outra pessoa ficou com ele primeiro, 409; se já é meu, não muda nada.
   */
  async claim(id: string, viewer: Viewer) {
    await this.assertVisible(id, viewer);
    const request = await this.prisma.serviceRequest.findUnique({
      where: { workItemId: id },
      select: { queuedAt: true, workItem: { select: { assigneeId: true, assignee: { select: { name: true } } } } },
    });
    if (!request) throw new NotFoundException("Pedido não encontrado");
    if (!request.queuedAt) {
      if (request.workItem.assigneeId === viewer.userId) return this.findOne(id, viewer);
      throw new ConflictException(`O pedido já está atribuído a ${request.workItem.assignee.name}`);
    }
    const taken = await this.takeFromQueue(id, viewer.userId);
    if ("holder" in taken) throw new ConflictException(`O pedido já está atribuído a ${taken.holder}`);
    if ("refused" in taken) throw new BadRequestException(`O pedido ficou na fila: ${taken.refused}`);
    return this.findOne(id, viewer);
  }

  /**
   * Tira o pedido da fila para `userId`. Só um ganha: a marca sai numa escrita condicional, e quem perde fica a saber com
   * quem ficou (`holder`). Se a mudança do responsável for recusada (uma regra), o pedido volta à fila (`refused`).
   */
  private async takeFromQueue(id: string, userId: string): Promise<{ ok: true } | { holder: string } | { refused: string }> {
    const queuedAt = (await this.prisma.serviceRequest.findUnique({ where: { workItemId: id }, select: { queuedAt: true } }))?.queuedAt ?? null;
    const { count } = queuedAt ? await this.prisma.serviceRequest.updateMany({ where: { workItemId: id, queuedAt: { not: null } }, data: { queuedAt: null } }) : { count: 0 };
    if (count === 0) {
      const holder = await this.prisma.workItem.findUniqueOrThrow({ where: { id }, select: { assigneeId: true, assignee: { select: { name: true } } } });
      return holder.assigneeId === userId ? { ok: true } : { holder: holder.assignee.name };
    }
    try {
      await this.tasks.update(id, { assigneeId: userId }, userId);
    } catch (err) {
      if (!(err instanceof HttpException)) throw err;
      await this.prisma.serviceRequest.update({ where: { workItemId: id }, data: { queuedAt } });
      return { refused: this.reasonOf(err) };
    }
    this.realtime.emit(REALTIME, "assigned");
    return { ok: true };
  }

  /** As etiquetas de um pedido (substituem as que tinha). */
  async setTags(id: string, dto: SetServiceRequestTagsDto, viewer: Viewer) {
    await this.assertVisible(id, viewer);
    const request = await this.prisma.serviceRequest.findUnique({ where: { workItemId: id }, select: { tags: { select: { tagId: true } } } });
    if (!request) throw new NotFoundException("Pedido não encontrado");
    const wanted = dto.tagIds.map((t) => t.toLowerCase());
    const found = await this.prisma.serviceTag.findMany({ where: { id: { in: wanted } }, select: { id: true, active: true } });
    const next = nextTags(
      request.tags.map((t) => t.tagId),
      wanted,
      new Set(found.filter((t) => t.active).map((t) => t.id)),
      new Set(found.map((t) => t.id)),
    );
    if ("error" in next) throw new BadRequestException(next.error);
    try {
      await this.prisma.$transaction([
        this.prisma.serviceRequestTag.deleteMany({ where: { requestId: id, tagId: { notIn: next.tags } } }),
        this.prisma.serviceRequestTag.createMany({ data: next.tags.map((tagId) => ({ requestId: id, tagId })), skipDuplicates: true }),
      ]);
    } catch (err) {
      // Uma etiqueta apagada entretanto.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") throw new BadRequestException("Etiqueta não encontrada");
      throw err;
    }
    this.realtime.emit(REALTIME, "tags");
    return this.findOne(id, viewer);
  }

  async note(id: string, dto: NoteServiceRequestDto, viewer: Viewer) {
    await this.assertVisible(id, viewer);
    const body = dto.body.trim();
    if (!body) throw new BadRequestException("A nota não pode ficar vazia");
    const { channel } = await this.prisma.serviceRequest.findUniqueOrThrow({ where: { workItemId: id }, select: { channel: true } });
    const message = await this.prisma.serviceRequestMessage.create({
      data: { requestId: id, kind: "NOTE", channel, authorId: viewer.userId, body, createdAt: monotonicNow() },
      include: MESSAGE_INCLUDE,
    });
    this.realtime.emit(REALTIME, "message");
    return this.presentMessage(message);
  }

  async convert(id: string, dto: ConvertServiceRequestDto, viewer: Viewer) {
    await this.assertVisible(id, viewer);
    if (!this.modules.isEnabled("assistencias")) throw new BadRequestException("O módulo «Assistências» está desligado");
    if (this.converting.has(id)) throw new ConflictException("O pedido já está a ser convertido");
    this.converting.add(id);
    try {
      const request = await this.prisma.serviceRequest.findUnique({
        where: { workItemId: id },
        select: {
          number: true,
          channel: true,
          serviceCase: { select: { number: true } },
          workItem: { select: { title: true, priority: true, assigneeId: true, contactId: true, companyId: true } },
          messages: {
            where: { kind: "INBOUND" },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take: 1,
            select: { body: true, emailMessage: { select: { textBody: true, redactedAt: true } } },
          },
        },
      });
      if (!request) throw new NotFoundException("Pedido não encontrado");
      if (request.serviceCase) throw new ConflictException(`O pedido já foi convertido na assistência ${serviceCode(request.serviceCase.number)}`);
      const first = request.messages[0];
      const raw = first?.emailMessage ? (first.emailMessage.redactedAt ? "" : (first.emailMessage.textBody ?? "")) : (first?.body ?? "");
      const text = raw.replace(/\r\n/g, "\n").trim();
      const code = requestCode(request.number);
      const created = await this.serviceCases.create(
        {
          title: request.workItem.title,
          reportedProblem: clip(text || request.workItem.title, MAX_PROBLEM),
          contactId: request.workItem.contactId ?? undefined,
          companyId: request.workItem.companyId ?? undefined,
          priority: request.workItem.priority,
          assigneeId: dto.assigneeId ?? request.workItem.assigneeId,
        },
        viewer.userId,
      );
      const now = monotonicNow();
      await this.prisma.$transaction([
        this.prisma.serviceRequest.update({ where: { workItemId: id }, data: { serviceCaseId: created.workItemId } }),
        this.prisma.serviceRequestMessage.create({
          data: { requestId: id, kind: "NOTE", channel: request.channel, authorId: viewer.userId, body: `Convertido na assistência ${created.code}`, createdAt: now },
        }),
        this.prisma.timelineEvent.create({
          data: { entityType: "TASK", entityId: created.workItemId, type: "SYSTEM", description: `Criada a partir do pedido de atendimento ${code}`, userId: viewer.userId, createdAt: now },
        }),
      ]);
      const warning = dto.resolve === false ? null : await this.trySetStatus(id, "DONE", viewer.userId, "A assistência foi criada");
      this.realtime.emit(REALTIME, "converted");
      return { request: await this.findOne(id, viewer), serviceCase: { id: created.workItemId, code: created.code }, warning };
    } finally {
      this.converting.delete(id);
    }
  }

  /**
   * Converter em lead (Fase 10h4): a lead leva o cliente do pedido e o que ele escreveu, e passa pelas regras dos
   * campos, pelas automações e pelo webhook como qualquer lead nova. Uma por pedido (apagar a lead desliga).
   */
  async convertLead(id: string, dto: ConvertServiceRequestDto, viewer: Viewer) {
    return this.convertOnce("lead", id, viewer, async () => {
      if (!this.modules.isEnabled("leads")) throw new BadRequestException("O módulo «Leads» está desligado");
      if (!this.permissions.canWrite(viewer.role, "leads")) throw new ForbiddenException("Converter em lead é de quem escreve nas leads");
      const facts = await this.conversionFacts(id);
      if (facts.lead) throw new ConflictException(`O pedido já foi convertido na lead «${facts.lead.name}»`);
      const assigneeId = await this.conversionAssignee(dto, facts, viewer);
      const lead = await this.leads.create({ ...leadFromRequest(facts, this.leads.mode()), responsavelId: assigneeId }, viewer.userId);
      await this.linkConversion(id, facts, viewer, { leadId: lead.id }, `Convertido na lead «${lead.name}»`, { entityType: "LEAD", entityId: lead.id });
      const warning = dto.resolve === false ? null : await this.trySetStatus(id, "DONE", viewer.userId, "A lead foi criada");
      this.realtime.emit(REALTIME, "converted");
      return { request: await this.findOne(id, viewer), lead: { id: lead.id, name: lead.name }, warning };
    });
  }

  /**
   * Converter em encomenda (Fase 10h4): um rascunho com o cliente do pedido (tem de o ter) e, nas notas, o que ele
   * escreveu; as linhas põem-se na encomenda. Uma por pedido (apagar o rascunho desliga).
   */
  async convertOrder(id: string, dto: ConvertServiceRequestDto, viewer: Viewer) {
    return this.convertOnce("order", id, viewer, async () => {
      if (!this.modules.isEnabled("encomendas")) throw new BadRequestException("O módulo «Encomendas» está desligado");
      if (!this.permissions.canWrite(viewer.role, "orders")) throw new ForbiddenException("Converter em encomenda é de quem escreve nas encomendas");
      const facts = await this.conversionFacts(id);
      if (facts.order) throw new ConflictException(`O pedido já foi convertido na encomenda ${orderCode(facts.order.number)}`);
      if (!facts.company && !facts.contact) throw new BadRequestException("Liga o pedido a uma empresa ou a um contacto: a encomenda precisa de cliente");
      const assigneeId = await this.conversionAssignee(dto, facts, viewer);
      const order = await this.orders.create(
        { companyId: facts.company?.id, contactId: facts.contact?.id, assigneeId, notes: conversionNotes(facts, ORDER_NOTES_MAX) },
        viewer.userId,
      );
      await this.linkConversion(id, facts, viewer, { orderId: order.id }, `Convertido na encomenda ${order.code}`, { entityType: "ORDER", entityId: order.id });
      const warning = dto.resolve === false ? null : await this.trySetStatus(id, "DONE", viewer.userId, "A encomenda foi criada");
      this.realtime.emit(REALTIME, "converted");
      return { request: await this.findOne(id, viewer), order: { id: order.id, code: order.code }, warning };
    });
  }

  /** Vê o pedido e guarda contra duas conversões iguais ao mesmo tempo (um servidor só): a segunda recebe 409. */
  private async convertOnce<T>(kind: "lead" | "order", id: string, viewer: Viewer, run: () => Promise<T>): Promise<T> {
    await this.assertVisible(id, viewer);
    const key = `${kind}:${id}`;
    if (this.converting.has(key)) throw new ConflictException("O pedido já está a ser convertido");
    this.converting.add(key);
    try {
      return await run();
    } finally {
      this.converting.delete(key);
    }
  }

  /** O que a conversão leva do pedido: o cliente, o título, o responsável e o que o cliente escreveu primeiro. */
  private async conversionFacts(id: string) {
    const r = await this.prisma.serviceRequest.findUnique({
      where: { workItemId: id },
      select: {
        number: true,
        channel: true,
        customerName: true,
        customerAddress: true,
        customerPhone: true,
        lead: { select: { id: true, name: true } },
        order: { select: { id: true, number: true } },
        workItem: {
          select: {
            title: true,
            assignee: { select: { id: true, active: true } },
            company: { select: { id: true, name: true } },
            contact: { select: { id: true, name: true, email: true, phone: true, mobilePhone: true } },
          },
        },
        messages: {
          where: { kind: "INBOUND" },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: 1,
          select: { body: true, emailMessage: { select: { textBody: true, redactedAt: true } } },
        },
      },
    });
    if (!r) throw new NotFoundException("Pedido não encontrado");
    const first = r.messages[0];
    const contact = r.workItem.contact;
    return {
      code: requestCode(r.number),
      title: r.workItem.title,
      channel: r.channel,
      customerName: r.customerName,
      customerAddress: r.customerAddress,
      customerPhone: r.customerPhone,
      firstMessage: first?.emailMessage ? (first.emailMessage.redactedAt ? "" : (first.emailMessage.textBody ?? "")) : (first?.body ?? ""),
      company: r.workItem.company,
      contact: contact ? { id: contact.id, name: contact.name, email: contact.email, phone: contact.phone ?? contact.mobilePhone } : null,
      assignee: r.workItem.assignee,
      lead: r.lead,
      order: r.order,
    };
  }

  /** Liga o que se criou ao pedido, com uma nota na conversa e um evento na timeline do que se criou. */
  private async linkConversion(
    id: string,
    facts: { code: string; channel: ServiceChannel },
    viewer: Viewer,
    link: { leadId: string } | { orderId: string },
    note: string,
    target: { entityType: "LEAD" | "ORDER"; entityId: string },
  ) {
    const now = monotonicNow();
    await this.prisma.$transaction([
      this.prisma.serviceRequest.update({ where: { workItemId: id }, data: link }),
      this.prisma.serviceRequestMessage.create({ data: { requestId: id, kind: "NOTE", channel: facts.channel, authorId: viewer.userId, body: note, createdAt: now } }),
      this.prisma.timelineEvent.create({
        data: { ...target, type: "SYSTEM", description: `Criada a partir do pedido de atendimento ${facts.code}`, userId: viewer.userId, createdAt: now },
      }),
    ]);
  }

  /** O responsável do que se cria: o escolhido (um utilizador ativo); senão, o do pedido, se ainda está ativo; senão, quem converte. */
  private async conversionAssignee(dto: ConvertServiceRequestDto, facts: { assignee: { id: string; active: boolean } | null }, viewer: Viewer) {
    if (dto.assigneeId) {
      const user = await this.prisma.user.findUnique({ where: { id: dto.assigneeId }, select: { active: true } });
      if (!user?.active) throw new BadRequestException("O responsável escolhido não existe ou está desativado");
      return dto.assigneeId;
    }
    return facts.assignee?.active ? facts.assignee.id : viewer.userId;
  }

  /** Volta a pôr na fila uma resposta por WhatsApp que não saiu (e avisa outra vez o n8n). */
  async retry(id: string, messageId: string, viewer: Viewer) {
    await this.assertVisible(id, viewer);
    const message = await this.prisma.serviceRequestMessage.findFirst({
      where: { id: messageId, requestId: id, channel: "WHATSAPP", kind: "OUTBOUND" },
      select: { delivery: true, body: true },
    });
    if (!message) throw new NotFoundException("Mensagem não encontrada");
    if (message.delivery !== "FAILED") throw new BadRequestException("Só se volta a enviar uma resposta que não saiu");
    if (message.body === null) throw new BadRequestException("O texto da resposta foi apagado");
    const request = await this.prisma.serviceRequest.findUniqueOrThrow({
      where: { workItemId: id },
      select: { number: true, accountId: true, customerAddress: true, workItem: { select: { status: true, title: true, contactId: true, companyId: true } } },
    });
    if (!canReply(request.workItem.status)) throw new BadRequestException("O pedido está fechado: reabre-o para responder");
    if (!request.customerAddress) throw new BadRequestException("O pedido já não tem o endereço do cliente (foi anonimizado)");
    const updated = await this.prisma.serviceRequestMessage.update({
      where: { id: messageId },
      data: { delivery: "PENDING", deliveryError: null },
      include: MESSAGE_INCLUDE,
    });
    this.channels.WHATSAPP.afterSave(messageId, this.targetOf(id, request));
    this.realtime.emit(REALTIME, "delivery");
    return this.presentMessage(updated);
  }

  // ---------------------------------------------------------------- por dentro

  private targetOf(
    id: string,
    r: { number: number; accountId: string | null; customerAddress: string | null; workItem: { title: string; contactId: string | null; companyId: string | null } },
  ): ReplyTarget {
    return {
      requestId: id,
      number: r.number,
      title: r.workItem.title,
      customerAddress: r.customerAddress!,
      accountId: r.accountId,
      contactId: r.workItem.contactId,
      companyId: r.workItem.companyId,
    };
  }

  /** Ver um pedido segue o âmbito das tarefas; os por atribuir veem-se sempre (Fase 10h3). */
  private async assertVisible(id: string, viewer: Viewer) {
    if ((await this.prisma.serviceRequest.count({ where: { workItemId: id, queuedAt: { not: null } } })) > 0) return;
    await this.scopes.assertVisible(viewer, "TASK", id, "Pedido não encontrado");
  }

  private setStatus(id: string, status: WorkItemStatus, actorId: string) {
    return this.tasks.update(id, { status }, actorId);
  }

  /** Muda o estado pela API das tarefas (as regras e as automações de sempre); uma recusa vira aviso, não erro. */
  private async trySetStatus(id: string, status: WorkItemStatus, actorId: string, done: string): Promise<string | null> {
    try {
      await this.setStatus(id, status, actorId);
      return null;
    } catch (err) {
      if (!(err instanceof HttpException)) throw err;
      return `${done}, mas o estado do pedido não mudou: ${this.reasonOf(err)}`;
    }
  }

  private reasonOf(err: HttpException): string {
    const body = err.getResponse();
    return typeof body === "string" ? body : Array.isArray((body as { message?: unknown }).message) ? ((body as { message: string[] }).message).join("; ") : String((body as { message?: unknown }).message ?? err.message);
  }

  private present(r: RequestRow) {
    return {
      id: r.workItemId,
      number: r.number,
      code: requestCode(r.number),
      channel: r.channel,
      title: r.workItem.title,
      status: r.workItem.status,
      priority: r.workItem.priority,
      assignee: r.workItem.assignee,
      contact: r.workItem.contact,
      company: r.workItem.company,
      customerName: r.customerName,
      customerAddress: r.customerAddress,
      customerPhone: r.customerPhone,
      replyChannel: replyChannel(r.channel, r.customerAddress),
      account: r.account,
      awaiting: r.awaiting,
      firstResponseAt: r.firstResponseAt?.toISOString() ?? null,
      lastMessageAt: r.lastMessageAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
      serviceCase: r.serviceCase ? { id: r.serviceCase.workItemId, code: serviceCode(r.serviceCase.number) } : null,
      lead: r.lead,
      order: r.order ? { id: r.order.id, code: orderCode(r.order.number) } : null,
      queuedAt: r.queuedAt?.toISOString() ?? null,
      tags: r.tags.map((t) => t.tag),
      sla: this.sla.view({
        slaPolicy: r.slaPolicy,
        responseDueAt: r.responseDueAt,
        responseRiskAt: r.responseRiskAt,
        resolutionDueAt: r.resolutionDueAt,
        resolutionRiskAt: r.resolutionRiskAt,
        respondedAt: r.respondedAt,
        closedAt: r.workItem.closedAt,
      }),
    };
  }

  private presentMessage(m: MessageRow) {
    const e = m.emailMessage;
    return {
      id: m.id,
      kind: m.kind,
      channel: m.channel,
      createdAt: m.createdAt.toISOString(),
      author: m.author,
      body: m.body,
      redacted: m.redactedAt !== null,
      delivery: m.delivery ? { status: m.delivery, error: m.deliveryError } : null,
      email: e
        ? {
            id: e.id,
            fromAddress: e.fromAddress,
            fromName: e.fromName,
            toAddresses: e.toAddresses,
            subject: e.subject,
            textBody: e.textBody,
            sentAt: e.sentAt.toISOString(),
            redacted: e.redactedAt !== null,
            attachments: e.attachments,
          }
        : null,
    };
  }
}
