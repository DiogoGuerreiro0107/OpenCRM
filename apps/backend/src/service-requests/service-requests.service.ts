import { BadGatewayException, BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { Prisma, WorkItemStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { TasksService } from "../tasks/tasks.service";
import { EmailService, IngestExtras, IngestedMessage } from "../email/email.service";
import { NotificationsService } from "../notifications/notifications.service";
import { RealtimeService } from "../realtime/realtime.service";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";
import { ServiceCasesService, serviceCode } from "../service-cases/service-cases.service";
import { SERVICE_REQUEST_TYPE } from "../work-item-types/system-types";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { foldSearch } from "../common/search-text";
import { monotonicNow } from "../common/monotonic-clock";
import { MAX_PROBLEM, clip, parentIds, senderLabel, subjectOf } from "../email-intake/intake-rules";
import { ConvertServiceRequestDto, NoteServiceRequestDto, QueryServiceRequestsDto, ReplyServiceRequestDto } from "./dto/service-requests.dto";
import { afterInbound, afterOutbound, canReply, replyHeaders, replySubject, requestCode, searchNumber, tokenNumber, viewFilter } from "./request-rules";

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
    },
  },
  account: { select: { id: true, email: true } },
  serviceCase: { select: { workItemId: true, number: true } },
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

const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

/**
 * Atendimento (módulo `atendimento`, Fase 10h1, docs/plano-fase-10-modulos-adicionais.md): os pedidos dos clientes por
 * email. Cada pedido é um item de trabalho do tipo «Pedido de atendimento» com a conversa à parte. Ver um pedido segue o
 * âmbito das tarefas; o estado, o responsável e a prioridade mudam-se pela API das tarefas.
 */
@Injectable()
export class ServiceRequestsService {
  private readonly logger = new Logger(ServiceRequestsService.name);
  /** Os pedidos a converter agora mesmo (um servidor só): o segundo pedido ao mesmo tempo recebe 409. */
  private readonly converting = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly tasks: TasksService,
    private readonly email: EmailService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    private readonly scopes: ScopesService,
    private readonly serviceCases: ServiceCasesService,
  ) {}

  // ---------------------------------------------------------------- a entrada (chamada pela entrada por email)

  /** Um pedido novo a partir de um email, em nome do responsável da regra (que é avisado, como nas outras entradas). */
  async createFromEmail(message: IngestedMessage, assigneeId: string): Promise<{ workItemId: string }> {
    const title = message.subject?.trim() ? subjectOf(message) : clip(`Email de ${senderLabel(message)}`, 200);
    const now = monotonicNow();
    const created = await this.tasks.create(
      {
        title,
        typeId: SERVICE_REQUEST_TYPE,
        serviceRequest: true,
        contactId: message.contactId ?? undefined,
        companyId: message.companyId ?? undefined,
        assigneeId,
        notify: "always",
      },
      assigneeId,
      undefined,
      async (workItemId) => {
        await this.prisma.serviceRequest.create({
          data: {
            workItemId,
            channel: "EMAIL",
            customerName: message.fromName?.trim() || null,
            customerAddress: message.fromAddress.trim().toLowerCase(),
            accountId: message.accountId,
            awaiting: "US",
            lastMessageAt: now,
            messages: { create: { kind: "INBOUND", channel: "EMAIL", emailMessageId: message.id, createdAt: now } },
          },
        });
      },
    );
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
    const now = monotonicNow();
    try {
      await this.prisma.serviceRequestMessage.create({ data: { requestId, kind: "INBOUND", channel: "EMAIL", emailMessageId: message.id, createdAt: now } });
    } catch (err) {
      if (isUniqueViolation(err)) return true; // a mesma mensagem outra vez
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
        title: `${requestCode(request.number)}: resposta de ${senderLabel(message)}`,
        body: next.reopened ? `«${request.workItem.title}» estava resolvido e foi reaberto.` : `«${request.workItem.title}»`,
        link: `/atendimento/${requestId}`,
        entityType: "WORK_ITEM",
        entityId: requestId,
        actorId: null,
      })
      .catch((err: Error) => this.logger.warn(`Aviso da resposta no pedido ${requestId} falhou: ${err.message}`));
    this.realtime.emit(REALTIME, "message");
    return true;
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

  // ---------------------------------------------------------------- a caixa

  async list(q: QueryServiceRequestsDto, viewer: Viewer) {
    const filter = viewFilter(q.view ?? "OPEN");
    const allowed = await this.scopes.workItemAssignees(viewer);
    const assignees = q.mine ? (allowed && !allowed.includes(viewer.userId) ? [] : [viewer.userId]) : allowed;
    const and: Prisma.ServiceRequestWhereInput[] = [
      { workItem: { status: { in: filter.status }, ...(assignees ? { assigneeId: { in: assignees } } : {}) } },
    ];
    if (filter.awaiting) and.push({ awaiting: filter.awaiting });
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
    const waitingUs = await this.prisma.serviceRequest.count({
      where: { awaiting: "US", workItem: { assigneeId: viewer.userId, status: { in: ["PENDING", "IN_PROGRESS"] } } },
    });
    return { waitingUs };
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
      select: { number: true, accountId: true, customerAddress: true, firstResponseAt: true, workItem: { select: { status: true, title: true, contactId: true, companyId: true } } },
    });
    if (!request) throw new NotFoundException("Pedido não encontrado");
    if (!canReply(request.workItem.status)) throw new BadRequestException("O pedido está fechado: reabre-o para responder");
    if (!request.customerAddress) throw new BadRequestException("O pedido já não tem o endereço do cliente (foi anonimizado)");

    const thread = await this.prisma.serviceRequestMessage.findMany({
      where: { requestId: id, emailMessageId: { not: null } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { kind: true, emailMessage: { select: { messageId: true, subject: true } } },
    });
    const emails = thread.filter((m) => m.emailMessage);
    const headers = replyHeaders(emails.map((m) => ({ messageId: m.emailMessage!.messageId, inbound: m.kind === "INBOUND" })));
    const subject = replySubject(emails[0]?.emailMessage?.subject ?? request.workItem.title, request.number);

    let sent;
    try {
      sent = await this.email.send(
        { to: [request.customerAddress], subject, text: dto.body, contactId: request.workItem.contactId ?? undefined, companyId: request.workItem.companyId ?? undefined },
        { accountId: request.accountId, ...headers },
      );
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw new BadGatewayException(`O email não saiu: ${clip((err as Error).message, 200)}`);
    }

    const now = monotonicNow();
    const message = await this.prisma.serviceRequestMessage.create({
      data: { requestId: id, kind: "OUTBOUND", channel: "EMAIL", authorId: viewer.userId, emailMessageId: sent.id, createdAt: now },
      include: MESSAGE_INCLUDE,
    });
    await this.prisma.serviceRequest.update({
      where: { workItemId: id },
      data: { awaiting: "CUSTOMER", lastMessageAt: now, ...(request.firstResponseAt ? {} : { firstResponseAt: now }) },
    });
    const next = afterOutbound(request.workItem.status, dto.resolve === true);
    const warning = next.status !== request.workItem.status ? await this.trySetStatus(id, next.status, viewer.userId, "A resposta saiu") : null;
    // «E resolver» recusado (uma regra, uma checklist): o pedido fica pelo menos «Em curso», como numa resposta simples.
    const fallback = afterOutbound(request.workItem.status, false).status;
    if (warning && fallback !== request.workItem.status) await this.trySetStatus(id, fallback, viewer.userId, "A resposta saiu");
    this.realtime.emit(REALTIME, "message");
    return { message: this.presentMessage(message), warning };
  }

  async note(id: string, dto: NoteServiceRequestDto, viewer: Viewer) {
    await this.assertVisible(id, viewer);
    const body = dto.body.trim();
    if (!body) throw new BadRequestException("A nota não pode ficar vazia");
    const message = await this.prisma.serviceRequestMessage.create({
      data: { requestId: id, kind: "NOTE", channel: "EMAIL", authorId: viewer.userId, body, createdAt: monotonicNow() },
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
          serviceCase: { select: { number: true } },
          workItem: { select: { title: true, priority: true, assigneeId: true, contactId: true, companyId: true } },
          messages: {
            where: { kind: "INBOUND" },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take: 1,
            select: { emailMessage: { select: { textBody: true, redactedAt: true } } },
          },
        },
      });
      if (!request) throw new NotFoundException("Pedido não encontrado");
      if (request.serviceCase) throw new ConflictException(`O pedido já foi convertido na assistência ${serviceCode(request.serviceCase.number)}`);
      const first = request.messages[0]?.emailMessage;
      const text = first && !first.redactedAt ? (first.textBody ?? "").replace(/\r\n/g, "\n").trim() : "";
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
          data: { requestId: id, kind: "NOTE", channel: "EMAIL", authorId: viewer.userId, body: `Convertido na assistência ${created.code}`, createdAt: now },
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

  // ---------------------------------------------------------------- por dentro

  private async assertVisible(id: string, viewer: Viewer) {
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
      const body = err.getResponse();
      const reason = typeof body === "string" ? body : Array.isArray((body as { message?: unknown }).message) ? ((body as { message: string[] }).message).join("; ") : String((body as { message?: unknown }).message ?? err.message);
      return `${done}, mas o estado do pedido não mudou: ${reason}`;
    }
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
      account: r.account,
      awaiting: r.awaiting,
      firstResponseAt: r.firstResponseAt?.toISOString() ?? null,
      lastMessageAt: r.lastMessageAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
      serviceCase: r.serviceCase ? { id: r.serviceCase.workItemId, code: serviceCode(r.serviceCase.number) } : null,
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
