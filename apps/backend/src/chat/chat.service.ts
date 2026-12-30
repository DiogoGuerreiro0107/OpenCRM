import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit, ServiceUnavailableException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { ChatChannelKind, ChatMemberRole, Prisma, Role } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { PermissionsService } from "../auth/permissions.service";
import { AuditService } from "../audit/audit.service";
import { RealtimeService } from "../realtime/realtime.service";
import { ScopesService } from "../auth/scopes.service";
import { MinioService } from "../email/minio.service";
import { NotificationsService } from "../notifications/notifications.service";
import { JobsService } from "../jobs/jobs.service";
import { ModulesService } from "../modules/modules.service";
import { PRESENCE_ROOM, RtService } from "../realtime/rt.service";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { lockedTransaction } from "../common/locked-transaction";
import { foldSearch } from "../common/search-text";
import { AddMembersDto, ChatSearchQueryDto, CreateChannelDto, DirectDto, EditMessageDto, LinkedQueryDto, MessagesQueryDto, ReadDto, SendMessageDto, UpdateChannelDto } from "./dto/chat.dto";
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_PENDING_HOURS,
  ChannelLink,
  ChatAccess,
  DIRECT_MIN_PEOPLE,
  MESSAGES_PAGE_SIZE,
  canDelete,
  canEdit,
  canFind,
  canJoin,
  canLeave,
  canManage,
  canPost,
  canRead,
  contentDisposition,
  decodeFilename,
  directKey,
  hasContent,
  isModeration,
  isPreviewImage,
  linkOf,
  mentionsIn,
  previewOf,
  safeFilename,
  safeMimeType,
  twoLinks,
  chatRoom,
  UUID,
} from "./chat-rules";
import { lockChannel, removeMember } from "./chat-membership";

export interface ChatViewer {
  userId: string;
  role: Role;
}

/** Quantas mensagens novas a atualização ao vivo traz de uma vez (se houver mais, o browser recarrega a conversa). */
const AFTER_LIMIT = 200;
/** Anexos por enviar apagados por passagem da limpeza (o resto fica para a seguinte). */
const CLEANUP_BATCH = 500;
const HOUR = 60 * 60 * 1000;
/** As notificações do chat (Fase 10f2): ler a conversa até ao fim marca-as como lidas. */
const CHAT_NOTIFICATIONS = ["CHAT_MENTION", "CHAT_DIRECT"] as const;

/** O ficheiro como o recebe o controlador (multer, em memória). */
export interface UploadedChatFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const PERSON = { select: { id: true, name: true, active: true } } as const;

const BY_ACTIVITY: KeyField[] = [
  { field: "lastMessageAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];
const BY_NAME: KeyField[] = [
  { field: "name", dir: "asc", kind: "string" },
  { field: "id", dir: "asc", kind: "string" },
];
const BY_JOINED: KeyField[] = [
  { field: "joinedAt", dir: "asc", kind: "date" },
  { field: "userId", dir: "asc", kind: "string" },
];

const CHANNEL_SELECT = {
  id: true,
  kind: true,
  name: true,
  description: true,
  archivedAt: true,
  createdAt: true,
  lastMessageAt: true,
  _count: { select: { members: true } },
  company: { select: { id: true, name: true } },
  deal: { select: { id: true, title: true } },
} satisfies Prisma.ChatChannelSelect;
type ChannelRow = Prisma.ChatChannelGetPayload<{ select: typeof CHANNEL_SELECT }>;

const MESSAGE_SELECT = {
  id: true,
  seq: true,
  channelId: true,
  clientMessageId: true,
  body: true,
  createdAt: true,
  editedAt: true,
  deletedAt: true,
  deletedById: true,
  author: PERSON,
  attachments: { select: { id: true, filename: true, mimeType: true, size: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
  mentions: { select: { user: PERSON } },
} satisfies Prisma.ChatMessageSelect;
type MessageRow = Prisma.ChatMessageGetPayload<{ select: typeof MESSAGE_SELECT }>;

interface Membership {
  role: ChatMemberRole;
  lastReadSeq: number;
}

const NOT_FOUND = "Conversa não encontrada";
const ARCHIVED = "Esta conversa está arquivada";

/**
 * O chat (Fase 10f1, docs/plano-fase-10-modulos-adicionais.md): canais públicos e privados e mensagens diretas.
 *
 * - Ninguém lê uma conversa de que não é membro, nem o Administrador (decisão M5); quem não a pode ver recebe 404.
 * - A moderação (área `chat`) só alcança os canais públicos: apagar mensagens, mudar o nome e arquivar.
 * - Enviar bloqueia a linha do canal: as mensagens de um canal ficam gravadas pela ordem do `seq`, e a atualização ao
 *   vivo («as posteriores a N») não salta nenhuma.
 * - O tempo real só avisa a sala de cada membro, sem conteúdo; o browser pede as mensagens por aqui.
 */
@Injectable()
export class ChatService implements OnModuleInit {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly scopes: ScopesService,
    private readonly minio: MinioService,
    private readonly notifications: NotificationsService,
    private readonly jobs: JobsService,
    private readonly rt: RtService,
    private readonly modules: ModulesService,
  ) {}

  onModuleInit() {
    this.jobs.handle("chat.attachments-cleanup", () => this.cleanupAttachments());
    // Fase 10f3: as salas do /rt. Com o módulo desligado ninguém entra e nada se envia.
    const active = () => this.modules.isEnabled("chat");
    this.rt.registerRoom("chat", { active, typing: true, authorize: (userId, id) => this.isMember(userId, id) });
    this.rt.registerRoom(PRESENCE_ROOM, { active, authorize: () => true });
  }

  /** A sala `chat:<id>` do /rt: só os membros (a mesma regra da leitura pela API). */
  private async isMember(userId: string, channelId: string): Promise<boolean> {
    if (!UUID.test(channelId)) return false;
    return (await this.prisma.chatMember.count({ where: { channelId, userId } })) > 0;
  }

  // ------------------------------------------------------------------------------------------------- acesso

  private moderator(viewer: ChatViewer) {
    return this.permissions.canWrite(viewer.role, "chat");
  }

  private accessOf(viewer: ChatViewer, channel: { kind: ChatChannelKind; archivedAt: Date | null }, member: Membership | null): ChatAccess {
    return { kind: channel.kind, archived: !!channel.archivedAt, role: member?.role ?? null, moderator: this.moderator(viewer) };
  }

  /** A conversa como a vê quem pede (404 se não a pode ver). */
  private async load(viewer: ChatViewer, channelId: string) {
    const channel = await this.prisma.chatChannel.findUnique({
      where: { id: channelId },
      select: { ...CHANNEL_SELECT, members: { where: { userId: viewer.userId }, select: { role: true, lastReadSeq: true } } },
    });
    if (!channel) throw new NotFoundException(NOT_FOUND);
    const member = channel.members[0] ?? null;
    const access = this.accessOf(viewer, channel, member);
    if (!canFind(access)) throw new NotFoundException(NOT_FOUND);
    return { channel, member, access };
  }

  private assertRead(access: ChatAccess) {
    if (!canRead(access)) throw new ForbiddenException("Entra no canal para ler as mensagens");
  }

  private assertPost(access: ChatAccess) {
    if (access.archived) throw new ConflictException(ARCHIVED);
    if (!canPost(access)) throw new ForbiddenException("Entra no canal para escrever");
  }

  private assertManage(access: ChatAccess) {
    if (access.kind === "DIRECT") throw new BadRequestException("As mensagens diretas não têm gestão");
    if (access.archived) throw new ConflictException(ARCHIVED);
    if (!canManage(access)) throw new ForbiddenException("Só quem gere o canal o pode alterar");
  }

  /** Avisa as ligações dos membros (e de quem mais for preciso), sem conteúdo. */
  private async notifyMembers(channelId: string, action: string, also: string[] = []) {
    const members = await this.prisma.chatMember.findMany({ where: { channelId }, select: { userId: true } });
    for (const userId of new Set([...members.map((m) => m.userId), ...also])) this.realtime.emitTo(userId, "chat", action);
  }

  /** As pessoas têm de existir e estar ativas (sem repetidas). */
  private async activePeople(ids: string[]): Promise<string[]> {
    const unique = [...new Set(ids)];
    const found = await this.prisma.user.count({ where: { id: { in: unique }, active: true } });
    if (found !== unique.length) throw new BadRequestException("Pessoa não encontrada");
    return unique;
  }

  // ------------------------------------------------------------------------------------------------- as conversas

  /** As não lidas de cada conversa (de quem pede): as mensagens dos outros, por apagar, depois da última lida. */
  private async unreadBy(userId: string, channelIds?: string[]): Promise<Map<string, number>> {
    if (channelIds && channelIds.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<Array<{ channelId: string; unread: number }>>`
      SELECT m."channelId", COUNT(msg."id")::int AS "unread"
      FROM "ChatMember" m
      JOIN "ChatMessage" msg ON msg."channelId" = m."channelId" AND msg."seq" > m."lastReadSeq"
        AND msg."authorId" <> m."userId" AND msg."deletedAt" IS NULL
      WHERE m."userId" = ${userId} ${channelIds ? Prisma.sql`AND m."channelId" IN (${Prisma.join(channelIds)})` : Prisma.empty}
      GROUP BY m."channelId"`;
    return new Map(rows.map((r) => [r.channelId, r.unread]));
  }

  /** A última mensagem de cada conversa. */
  private async lastMessages(channelIds: string[]): Promise<Map<string, MessageRow>> {
    if (channelIds.length === 0) return new Map();
    const last = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT DISTINCT ON ("channelId") "id" FROM "ChatMessage"
      WHERE "channelId" IN (${Prisma.join(channelIds)})
      ORDER BY "channelId", "seq" DESC`;
    const rows = await this.prisma.chatMessage.findMany({ where: { id: { in: last.map((l) => l.id) } }, select: MESSAGE_SELECT });
    return new Map(rows.map((r) => [r.channelId, r]));
  }

  /** As outras pessoas de cada mensagem direta (o nome da conversa). */
  private async directPeople(viewer: ChatViewer, channelIds: string[]) {
    if (channelIds.length === 0) return new Map<string, Array<{ id: string; name: string; active: boolean }>>();
    const rows = await this.prisma.chatMember.findMany({
      where: { channelId: { in: channelIds }, userId: { not: viewer.userId } },
      select: { channelId: true, user: PERSON },
    });
    const map = new Map<string, Array<{ id: string; name: string; active: boolean }>>();
    for (const r of rows) map.set(r.channelId, [...(map.get(r.channelId) ?? []), r.user]);
    for (const list of map.values()) list.sort((a, b) => a.name.localeCompare(b.name, "pt"));
    return map;
  }

  /** Os negócios (de uma lista) que quem pede vê, pelo âmbito de leitura (10b1). As empresas veem-se sempre. */
  private async visibleDeals(viewer: ChatViewer, rows: Array<{ deal: { id: string } | null }>): Promise<Set<string>> {
    const ids = [...new Set(rows.flatMap((r) => (r.deal ? [r.deal.id] : [])))];
    if (ids.length === 0) return new Set();
    const where = await this.scopes.dealWhere(viewer);
    if (Object.keys(where).length === 0) return new Set(ids);
    const seen = await this.prisma.deal.findMany({ where: { AND: [where, { id: { in: ids } }] }, select: { id: true } });
    return new Set(seen.map((d) => d.id));
  }

  /** O registo ligado, como o vê quem pede: sem acesso ao negócio, só o tipo. */
  private linkView(row: ChannelRow, deals: Set<string>) {
    if (row.company) return { type: "COMPANY" as const, id: row.company.id, name: row.company.name };
    if (row.deal) return deals.has(row.deal.id) ? { type: "DEAL" as const, id: row.deal.id, name: row.deal.title } : { type: "DEAL" as const, id: null, name: null };
    return null;
  }

  private conversationView(
    viewer: ChatViewer,
    row: ChannelRow,
    member: Membership | null,
    extra: { unread: number; last: MessageRow | null; people: Array<{ id: string; name: string; active: boolean }> | null; deals: Set<string> },
  ) {
    const access = this.accessOf(viewer, row, member);
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      description: row.description,
      archivedAt: row.archivedAt,
      createdAt: row.createdAt,
      lastMessageAt: row.lastMessageAt,
      memberCount: row._count.members,
      people: extra.people,
      link: this.linkView(row, extra.deals),
      role: member?.role ?? null,
      lastReadSeq: member?.lastReadSeq ?? 0,
      unread: extra.unread,
      lastMessage: extra.last
        ? {
            author: extra.last.author,
            preview: extra.last.deletedAt ? null : previewOf(extra.last.body),
            at: extra.last.createdAt,
            deleted: !!extra.last.deletedAt,
            attachments: extra.last.deletedAt ? 0 : extra.last.attachments.length,
          }
        : null,
      can: { read: canRead(access), post: canPost(access), join: canJoin(access), leave: canLeave(access), manage: canManage(access) },
    };
  }

  /** As minhas conversas, pela última mensagem, com pesquisa (nos canais pelo nome, nas diretas pelas pessoas). */
  async conversations(viewer: ChatViewer, q: ChatSearchQueryDto) {
    const parts: Prisma.ChatChannelWhereInput[] = [{ members: { some: { userId: viewer.userId } } }];
    if (q.search) {
      parts.push({
        OR: [
          { kind: { not: "DIRECT" }, searchText: { contains: foldSearch(q.search) } },
          { kind: "DIRECT", members: { some: { userId: { not: viewer.userId }, user: { name: { contains: q.search, mode: "insensitive" } } } } },
        ],
      });
    }
    const page = await readPage(BY_ACTIVITY, q, (after, take) =>
      this.prisma.chatChannel.findMany({
        where: { AND: after ? [...parts, after] : parts },
        orderBy: orderByKey(BY_ACTIVITY),
        take,
        select: { ...CHANNEL_SELECT, members: { where: { userId: viewer.userId }, select: { role: true, lastReadSeq: true } } },
      }),
    );
    const ids = page.items.map((c) => c.id);
    const [unread, last, people, deals] = await Promise.all([
      this.unreadBy(viewer.userId, ids),
      this.lastMessages(ids),
      this.directPeople(viewer, page.items.filter((c) => c.kind === "DIRECT").map((c) => c.id)),
      this.visibleDeals(viewer, page.items),
    ]);
    return {
      items: page.items.map((c) =>
        this.conversationView(viewer, c, c.members[0] ?? null, { unread: unread.get(c.id) ?? 0, last: last.get(c.id) ?? null, people: c.kind === "DIRECT" ? (people.get(c.id) ?? []) : null, deals }),
      ),
      nextCursor: page.nextCursor,
    };
  }

  /** O total das não lidas (o número no menu). */
  async unreadTotal(viewer: ChatViewer) {
    const map = await this.unreadBy(viewer.userId);
    let total = 0;
    for (const n of map.values()) total += n;
    return { total };
  }

  /** Uma conversa (cabeçalho). */
  async conversation(viewer: ChatViewer, channelId: string) {
    const { channel, member } = await this.load(viewer, channelId);
    const [unread, last, people, deals] = await Promise.all([
      member ? this.unreadBy(viewer.userId, [channelId]) : Promise.resolve(new Map<string, number>()),
      member ? this.lastMessages([channelId]) : Promise.resolve(new Map<string, MessageRow>()),
      channel.kind === "DIRECT" ? this.directPeople(viewer, [channelId]) : Promise.resolve(null),
      this.visibleDeals(viewer, [channel]),
    ]);
    return this.conversationView(viewer, channel, member, {
      unread: unread.get(channelId) ?? 0,
      last: last.get(channelId) ?? null,
      people: people ? (people.get(channelId) ?? []) : null,
      deals,
    });
  }

  /**
   * O cartão «Conversas» nas fichas (Fase 10f2): os canais ligados à empresa ou ao negócio que quem pede encontra (os
   * públicos e os privados de que é membro; os outros privados não aparecem). A última mensagem só para os membros.
   */
  async linked(viewer: ChatViewer, q: LinkedQueryDto) {
    if (!q.companyId === !q.dealId) throw new BadRequestException("Indica uma empresa ou um negócio");
    if (q.dealId && !(await this.dealExists(viewer, q.dealId))) throw new NotFoundException("Negócio não encontrado");
    const parts: Prisma.ChatChannelWhereInput[] = [
      q.companyId ? { companyId: q.companyId } : { dealId: q.dealId },
      { OR: [{ kind: "PUBLIC" }, { kind: "PRIVATE", members: { some: { userId: viewer.userId } } }] },
    ];
    const page = await readPage(BY_ACTIVITY, q, (after, take) =>
      this.prisma.chatChannel.findMany({
        where: { AND: after ? [...parts, after] : parts },
        orderBy: orderByKey(BY_ACTIVITY),
        take,
        select: { ...CHANNEL_SELECT, members: { where: { userId: viewer.userId }, select: { role: true, lastReadSeq: true } } },
      }),
    );
    const mine = page.items.filter((c) => c.members.length > 0).map((c) => c.id);
    const [unread, last, deals] = await Promise.all([this.unreadBy(viewer.userId, mine), this.lastMessages(mine), this.visibleDeals(viewer, page.items)]);
    return {
      items: page.items.map((c) => this.conversationView(viewer, c, c.members[0] ?? null, { unread: unread.get(c.id) ?? 0, last: last.get(c.id) ?? null, people: null, deals })),
      nextCursor: page.nextCursor,
    };
  }

  /** O negócio existe e quem pede vê-o (âmbito de leitura, 10b1)? */
  private async dealExists(viewer: ChatViewer, dealId: string) {
    const where = await this.scopes.dealWhere(viewer);
    return (await this.prisma.deal.count({ where: { AND: [where, { id: dealId }] } })) > 0;
  }

  /**
   * A ligação pedida, verificada: um só registo, que existe e quem pede vê. `undefined` = não muda (o pedido não fala
   * nela, ou é a que já está: quem gere um canal ligado a um negócio que não vê pode mudar o nome sem a perder).
   */
  private async checkedLink(viewer: ChatViewer, dto: { companyId?: string | null; dealId?: string | null }, before?: ChannelLink): Promise<ChannelLink | undefined> {
    if (twoLinks(dto)) throw new BadRequestException("Liga o canal a uma empresa ou a um negócio, não aos dois");
    const link = linkOf(dto);
    if (link && before && link.companyId === before.companyId && link.dealId === before.dealId) return undefined;
    if (link?.companyId && !(await this.prisma.company.count({ where: { id: link.companyId } }))) throw new NotFoundException("Empresa não encontrada");
    if (link?.dealId && !(await this.dealExists(viewer, link.dealId))) throw new NotFoundException("Negócio não encontrado");
    return link;
  }

  /** Procurar canais: os públicos por arquivar, com o número de membros e se já estou. */
  async browse(viewer: ChatViewer, q: ChatSearchQueryDto) {
    const parts: Prisma.ChatChannelWhereInput[] = [{ kind: "PUBLIC", archivedAt: null }];
    if (q.search) parts.push({ searchText: { contains: foldSearch(q.search) } });
    const page = await readPage(BY_NAME, q, (after, take) =>
      this.prisma.chatChannel.findMany({
        where: { AND: after ? [...parts, after] : parts },
        orderBy: orderByKey(BY_NAME),
        take,
        select: { id: true, name: true, description: true, _count: { select: { members: true } }, members: { where: { userId: viewer.userId }, select: { userId: true } } },
      }),
    );
    return {
      items: page.items.map((c) => ({ id: c.id, name: c.name!, description: c.description, memberCount: c._count.members, joined: c.members.length > 0 })),
      nextCursor: page.nextCursor,
    };
  }

  // ------------------------------------------------------------------------------------------------- criar e gerir

  /** O nome é único entre os canais, sem distinguir maiúsculas (verificado com o bloqueio dos nomes). */
  private async assertNameFree(tx: Prisma.TransactionClient, name: string, exceptId?: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('chat_channel_name'))`;
    const other = await tx.chatChannel.findFirst({ where: { name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (other) throw new ConflictException("Já há um canal com esse nome");
  }

  async createChannel(viewer: ChatViewer, dto: CreateChannelDto) {
    const others = await this.activePeople((dto.memberIds ?? []).filter((id) => id !== viewer.userId));
    const link = await this.checkedLink(viewer, dto);
    const created = await lockedTransaction(this.prisma, async (tx) => {
      await this.assertNameFree(tx, dto.name);
      return tx.chatChannel.create({
        data: {
          kind: dto.kind,
          name: dto.name,
          description: dto.description ?? null,
          companyId: link?.companyId ?? null,
          dealId: link?.dealId ?? null,
          createdById: viewer.userId,
          members: { create: [{ userId: viewer.userId, role: "MANAGER" }, ...others.map((userId) => ({ userId, role: "MEMBER" as const }))] },
        },
        select: { id: true, name: true, kind: true },
      });
    });
    await this.audit.record({ action: "chat.channel_created", actorId: viewer.userId, targetType: "chat_channel", targetId: created.id, metadata: { name: created.name, kind: created.kind, members: others.length + 1, ...(link?.companyId || link?.dealId ? { link } : {}) } });
    await this.notifyMembers(created.id, "channel");
    return this.conversation(viewer, created.id);
  }

  async updateChannel(viewer: ChatViewer, channelId: string, dto: UpdateChannelDto) {
    const { channel, access } = await this.load(viewer, channelId);
    this.assertManage(access);
    const link = await this.checkedLink(viewer, dto, { companyId: channel.company?.id ?? null, dealId: channel.deal?.id ?? null });
    const updated = await lockedTransaction(this.prisma, async (tx) => {
      await this.assertNameFree(tx, dto.name, channelId);
      return tx.chatChannel.update({ where: { id: channelId }, data: { name: dto.name, description: dto.description ?? null, ...(link ?? {}) }, select: { name: true } });
    });
    await this.audit.record({
      action: "chat.channel_updated",
      actorId: viewer.userId,
      targetType: "chat_channel",
      targetId: channelId,
      metadata: { name: updated.name, moderation: access.role !== "MANAGER", ...(link ? { link } : {}) },
    });
    await this.notifyMembers(channelId, "channel");
    return this.conversation(viewer, channelId);
  }

  async archiveChannel(viewer: ChatViewer, channelId: string) {
    const { channel, access } = await this.load(viewer, channelId);
    this.assertManage(access);
    await this.prisma.chatChannel.update({ where: { id: channelId }, data: { archivedAt: new Date() } });
    await this.audit.record({ action: "chat.channel_archived", actorId: viewer.userId, targetType: "chat_channel", targetId: channelId, metadata: { name: channel.name, moderation: access.role !== "MANAGER" } });
    await this.notifyMembers(channelId, "channel");
    return this.conversation(viewer, channelId);
  }

  /** Abrir a mensagem direta com estas pessoas (a mesma, se já existir). */
  async direct(viewer: ChatViewer, dto: DirectDto) {
    const ids = [...new Set([viewer.userId, ...dto.userIds])];
    if (ids.length < DIRECT_MIN_PEOPLE) throw new BadRequestException("Escolhe com quem falar");
    await this.activePeople(ids.filter((id) => id !== viewer.userId));
    const key = directKey(ids);
    const existing = await this.prisma.chatChannel.findUnique({ where: { directKey: key }, select: { id: true } });
    if (existing) return this.conversation(viewer, existing.id);
    try {
      const created = await this.prisma.chatChannel.create({
        data: { kind: "DIRECT", directKey: key, createdById: viewer.userId, members: { create: ids.map((userId) => ({ userId })) } },
        select: { id: true },
      });
      await this.notifyMembers(created.id, "channel");
      return this.conversation(viewer, created.id);
    } catch (err) {
      // Duas pessoas a começar a mesma conversa ao mesmo tempo: fica a que chegou primeiro.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        const row = await this.prisma.chatChannel.findUniqueOrThrow({ where: { directKey: key }, select: { id: true } });
        return this.conversation(viewer, row.id);
      }
      throw err;
    }
  }

  // ------------------------------------------------------------------------------------------------- os membros

  async join(viewer: ChatViewer, channelId: string) {
    const { access } = await this.load(viewer, channelId);
    if (access.role === null) {
      if (access.archived) throw new ConflictException(ARCHIVED);
      if (!canJoin(access)) throw new ForbiddenException("Só se entra nos canais públicos");
      await this.prisma.chatMember.createMany({ data: [{ channelId, userId: viewer.userId }], skipDuplicates: true });
      await this.notifyMembers(channelId, "members");
    }
    return this.conversation(viewer, channelId);
  }

  async leave(viewer: ChatViewer, channelId: string) {
    const { access } = await this.load(viewer, channelId);
    if (access.kind === "DIRECT") throw new BadRequestException("Não se sai de uma mensagem direta");
    if (!canLeave(access)) throw new NotFoundException("Não estás neste canal");
    await this.removeFromChannel(channelId, viewer.userId);
  }

  /** Tira alguém do canal (com o canal bloqueado: a gestão passa a quem está há mais tempo, se for preciso). */
  private async removeFromChannel(channelId: string, userId: string) {
    const result = await lockedTransaction(this.prisma, async (tx) => {
      await lockChannel(tx, channelId);
      const still = await tx.chatMember.findUnique({ where: { channelId_userId: { channelId, userId } }, select: { userId: true } });
      if (!still) throw new NotFoundException("Esta pessoa não está no canal");
      return removeMember(tx, channelId, userId);
    });
    this.rt.leave(userId, chatRoom(channelId));
    await this.notifyMembers(channelId, "members", [userId]);
    return result;
  }

  async members(viewer: ChatViewer, channelId: string, q: ChatSearchQueryDto) {
    const { access } = await this.load(viewer, channelId);
    this.assertRead(access);
    const parts: Prisma.ChatMemberWhereInput[] = [{ channelId }];
    if (q.search) parts.push({ user: { name: { contains: q.search, mode: "insensitive" } } });
    const page = await readPage(BY_JOINED, q, (after, take) =>
      this.prisma.chatMember.findMany({
        where: { AND: after ? [...parts, after] : parts },
        orderBy: orderByKey(BY_JOINED),
        take,
        select: { userId: true, role: true, joinedAt: true, user: PERSON },
      }),
    );
    return { items: page.items.map((m) => ({ user: m.user, role: m.role, joinedAt: m.joinedAt })), nextCursor: page.nextCursor };
  }

  async addMembers(viewer: ChatViewer, channelId: string, dto: AddMembersDto) {
    const { channel, access } = await this.load(viewer, channelId);
    this.assertManage(access);
    const ids = await this.activePeople(dto.userIds);
    const added = await lockedTransaction(this.prisma, async (tx) => {
      await lockChannel(tx, channelId);
      const present = await tx.chatMember.findMany({ where: { channelId, userId: { in: ids } }, select: { userId: true } });
      const fresh = ids.filter((id) => !present.some((p) => p.userId === id));
      await tx.chatMember.createMany({ data: fresh.map((userId) => ({ channelId, userId })) });
      return fresh;
    });
    if (added.length) {
      await this.audit.record({ action: "chat.members_added", actorId: viewer.userId, targetType: "chat_channel", targetId: channelId, metadata: { name: channel.name, userIds: added } });
      await this.notifyMembers(channelId, "members");
    }
    return { added: added.length };
  }

  async removeMemberBy(viewer: ChatViewer, channelId: string, userId: string) {
    if (userId === viewer.userId) return this.leave(viewer, channelId);
    const { channel, access } = await this.load(viewer, channelId);
    this.assertManage(access);
    const result = await this.removeFromChannel(channelId, userId);
    await this.audit.record({ action: "chat.member_removed", actorId: viewer.userId, targetType: "chat_channel", targetId: channelId, metadata: { name: channel.name, userId, promoted: result.promoted } });
  }

  // ------------------------------------------------------------------------------------------------- as mensagens

  private messageView(viewer: ChatViewer, access: ChatAccess, row: MessageRow) {
    const own = row.author.id === viewer.userId;
    const deleted = !!row.deletedAt;
    return {
      id: row.id,
      seq: row.seq,
      channelId: row.channelId,
      author: row.author,
      body: deleted ? "" : row.body,
      createdAt: row.createdAt,
      editedAt: row.editedAt,
      deleted,
      deletedByModeration: deleted && row.deletedById !== row.author.id,
      // Só o próprio vê o seu id (acertar a mensagem que mostrou ao enviar).
      clientMessageId: own ? row.clientMessageId : null,
      attachments: deleted ? [] : row.attachments.map((a) => this.attachmentView(a)),
      mentions: deleted ? [] : row.mentions.map((m) => m.user).sort((a, b) => a.name.localeCompare(b.name, "pt")),
      can: { edit: canEdit(access, own, deleted), delete: canDelete(access, own, deleted) },
    };
  }

  private attachmentView(a: { id: string; filename: string; mimeType: string; size: number }) {
    return { id: a.id, filename: a.filename, mimeType: a.mimeType, size: a.size, image: isPreviewImage(a.mimeType) };
  }

  /** As pessoas da conversa (para as menções). */
  private memberPeople(tx: Prisma.TransactionClient, channelId: string) {
    return tx.chatMember.findMany({ where: { channelId }, select: { user: { select: { id: true, name: true } } } }).then((rows) => rows.map((r) => r.user));
  }

  /** Uma página para trás (`before`, ou as últimas) ou as posteriores a `after` (a atualização ao vivo). */
  async messages(viewer: ChatViewer, channelId: string, q: MessagesQueryDto) {
    const { access, member } = await this.load(viewer, channelId);
    this.assertRead(access);
    if (q.after !== undefined) {
      const rows = await this.prisma.chatMessage.findMany({ where: { channelId, seq: { gt: q.after } }, orderBy: { seq: "asc" }, take: AFTER_LIMIT + 1, select: MESSAGE_SELECT });
      return { items: rows.slice(0, AFTER_LIMIT).map((r) => this.messageView(viewer, access, r)), hasOlder: false, hasNewer: rows.length > AFTER_LIMIT, lastReadSeq: member!.lastReadSeq };
    }
    const rows = await this.prisma.chatMessage.findMany({
      where: { channelId, ...(q.before !== undefined ? { seq: { lt: q.before } } : {}) },
      orderBy: { seq: "desc" },
      take: MESSAGES_PAGE_SIZE + 1,
      select: MESSAGE_SELECT,
    });
    const page = rows.slice(0, MESSAGES_PAGE_SIZE).reverse();
    return { items: page.map((r) => this.messageView(viewer, access, r)), hasOlder: rows.length > MESSAGES_PAGE_SIZE, hasNewer: false, lastReadSeq: member!.lastReadSeq };
  }

  /**
   * Enviar: o mesmo `clientMessageId` da mesma pessoa devolve a mensagem já gravada. Os anexos já carregados entram na
   * mensagem (só os de quem envia, desta conversa e por enviar); as menções guardam-se e avisam (Fase 10f2).
   */
  async send(viewer: ChatViewer, channelId: string, dto: SendMessageDto) {
    const { channel, access } = await this.load(viewer, channelId);
    this.assertPost(access);
    const body = dto.body ?? "";
    const attachmentIds = [...new Set(dto.attachmentIds ?? [])];
    if (!hasContent(body, attachmentIds.length)) throw new BadRequestException("Escreve a mensagem");
    const result = await lockedTransaction(this.prisma, async (tx) => {
      await lockChannel(tx, channelId);
      const same = await tx.chatMessage.findUnique({ where: { authorId_clientMessageId: { authorId: viewer.userId, clientMessageId: dto.clientMessageId } }, select: MESSAGE_SELECT });
      if (same) {
        if (same.channelId !== channelId) throw new ConflictException("Esta mensagem já foi enviada noutra conversa");
        return { row: same, created: false, mentioned: [] as string[], firstUnread: [] as string[] };
      }
      // Dentro do bloqueio: entretanto pode ter sido arquivada ou a pessoa ter saído.
      const now = await tx.chatChannel.findUniqueOrThrow({ where: { id: channelId }, select: { kind: true, archivedAt: true, members: { where: { userId: viewer.userId }, select: { role: true, lastReadSeq: true } } } });
      this.assertPost(this.accessOf(viewer, now, now.members[0] ?? null));
      const created = await tx.chatMessage.create({ data: { channelId, authorId: viewer.userId, clientMessageId: dto.clientMessageId, body }, select: { id: true, seq: true, createdAt: true } });
      if (attachmentIds.length) {
        // Dentro do bloqueio do canal: dois envios com o mesmo anexo passam um de cada vez, e o segundo já não o encontra.
        const taken = await tx.chatAttachment.updateMany({ where: { id: { in: attachmentIds }, uploaderId: viewer.userId, channelId, messageId: null }, data: { messageId: created.id } });
        if (taken.count !== attachmentIds.length) throw new BadRequestException("Anexo não encontrado ou já enviado");
      }
      const mentioned = mentionsIn(body, dto.mentionIds ?? [], await this.memberPeople(tx, channelId), viewer.userId);
      if (mentioned.length) await tx.chatMention.createMany({ data: mentioned.map((userId) => ({ messageId: created.id, userId })) });
      await tx.chatChannel.update({ where: { id: channelId }, data: { lastMessageAt: created.createdAt } });
      // Quem escreve leu até à sua mensagem.
      await tx.chatMember.update({ where: { channelId_userId: { channelId, userId: viewer.userId } }, data: { lastReadSeq: created.seq } });
      // As diretas avisam só quem não tinha nada por ler nesta conversa (a primeira por ler).
      const firstUnread =
        channel.kind === "DIRECT"
          ? (
              await tx.$queryRaw<Array<{ userId: string }>>`
                SELECT m."userId" FROM "ChatMember" m
                WHERE m."channelId" = ${channelId} AND m."userId" <> ${viewer.userId}
                  AND NOT EXISTS (
                    SELECT 1 FROM "ChatMessage" x
                    WHERE x."channelId" = m."channelId" AND x."seq" > m."lastReadSeq" AND x."seq" < ${created.seq}
                      AND x."authorId" <> m."userId" AND x."deletedAt" IS NULL
                  )`
            ).map((r) => r.userId)
          : [];
      const row = await tx.chatMessage.findUniqueOrThrow({ where: { id: created.id }, select: MESSAGE_SELECT });
      return { row, created: true, mentioned, firstUnread };
    });
    if (result.created) {
      await this.notifyMembers(channelId, "message");
      await this.chatNotifications(channel, result.row.author.name, result.mentioned, result.firstUnread, channel._count.members);
    }
    return this.messageView(viewer, access, result.row);
  }

  /**
   * As notificações do chat (Fase 10f2), sem o texto da mensagem: o aviso da direta (a primeira por ler) e as menções.
   * Quem recebe o da direta não recebe também o da menção na mesma mensagem. Uma falha aqui não desfaz o envio.
   */
  private async chatNotifications(
    channel: { id: string; kind: ChatChannelKind; name: string | null },
    authorName: string,
    mentioned: string[],
    firstUnread: string[],
    memberCount: number,
  ) {
    const base = { link: `/chat/${channel.id}`, entityType: "CHAT_CHANNEL", entityId: channel.id };
    const direct = new Set(firstUnread);
    const mentionOnly = mentioned.filter((id) => !direct.has(id));
    try {
      if (direct.size) {
        const title = memberCount > 2 ? `Mensagem de ${authorName} numa conversa de grupo` : `Mensagem direta de ${authorName}`;
        await this.notifications.notify({ ...base, userIds: [...direct], type: "CHAT_DIRECT", title });
      }
      if (mentionOnly.length) {
        const title = channel.kind === "DIRECT" ? `${authorName} mencionou-te numa mensagem direta` : `${authorName} mencionou-te em #${channel.name}`;
        await this.notifications.notify({ ...base, userIds: mentionOnly, type: "CHAT_MENTION", title });
      }
    } catch (err) {
      this.logger.warn(`Notificações do chat por enviar: ${(err as Error).message}`);
    }
  }

  private async loadMessage(viewer: ChatViewer, messageId: string) {
    const row = await this.prisma.chatMessage.findUnique({ where: { id: messageId }, select: MESSAGE_SELECT });
    if (!row) throw new NotFoundException("Mensagem não encontrada");
    const { channel, access } = await this.load(viewer, row.channelId).catch(() => {
      throw new NotFoundException("Mensagem não encontrada");
    });
    // A moderação apaga num canal público sem lá estar; ler a mensagem é só para os membros.
    if (!canRead(access) && !(access.kind === "PUBLIC" && access.moderator)) throw new NotFoundException("Mensagem não encontrada");
    return { row, channel, access };
  }

  /**
   * Editar a própria. As menções recalculam-se (as pedidas agora e as que já havia, se o nome continuar no texto); só as
   * pessoas mencionadas de novo recebem o aviso.
   */
  async edit(viewer: ChatViewer, messageId: string, dto: EditMessageDto) {
    const { row, channel, access } = await this.loadMessage(viewer, messageId);
    const own = row.author.id === viewer.userId;
    if (!own) throw new ForbiddenException("Só podes editar as tuas mensagens");
    if (row.deletedAt) throw new ConflictException("Esta mensagem foi apagada");
    if (access.archived) throw new ConflictException(ARCHIVED);
    if (!canEdit(access, own, false)) throw new ForbiddenException("Já não estás nesta conversa");
    const body = dto.body ?? row.body;
    if (!hasContent(body, row.attachments.length)) throw new BadRequestException("Escreve a mensagem");
    const before = row.mentions.map((m) => m.user.id);
    const mentioned = mentionsIn(body, [...before, ...(dto.mentionIds ?? [])], await this.memberPeople(this.prisma, row.channelId), viewer.userId);
    const fresh = mentioned.filter((id) => !before.includes(id));
    const gone = before.filter((id) => !mentioned.includes(id));
    if (body === row.body && fresh.length === 0 && gone.length === 0) return this.messageView(viewer, access, row);
    const updated = await this.prisma.$transaction(async (tx) => {
      if (gone.length) await tx.chatMention.deleteMany({ where: { messageId, userId: { in: gone } } });
      if (fresh.length) await tx.chatMention.createMany({ data: fresh.map((userId) => ({ messageId, userId })), skipDuplicates: true });
      return tx.chatMessage.update({ where: { id: messageId }, data: body === row.body ? {} : { body, editedAt: new Date() }, select: MESSAGE_SELECT });
    });
    await this.notifyMembers(row.channelId, "message");
    if (fresh.length) await this.chatNotifications(channel, row.author.name, fresh, [], channel._count.members);
    return this.messageView(viewer, access, updated);
  }

  async remove(viewer: ChatViewer, messageId: string) {
    const { row, channel, access } = await this.loadMessage(viewer, messageId);
    const own = row.author.id === viewer.userId;
    if (row.deletedAt) throw new ConflictException("Esta mensagem já foi apagada");
    if (access.archived) throw new ConflictException(ARCHIVED);
    if (!canDelete(access, own, false)) throw new ForbiddenException("Só podes apagar as tuas mensagens");
    // Os anexos e as menções vão com o texto (Fase 10f2); os ficheiros apagam-se do MinIO depois de gravar.
    const files = await this.prisma.$transaction(async (tx) => {
      const attachments = await tx.chatAttachment.findMany({ where: { messageId }, select: { storageKey: true } });
      await tx.chatAttachment.deleteMany({ where: { messageId } });
      await tx.chatMention.deleteMany({ where: { messageId } });
      await tx.chatMessage.update({ where: { id: messageId }, data: { body: "", deletedAt: new Date(), deletedById: viewer.userId } });
      return attachments.map((a) => a.storageKey);
    });
    if (files.length) await this.removeFiles(files);
    if (isModeration(access, own)) {
      await this.audit.record({
        action: "chat.message_moderated",
        actorId: viewer.userId,
        targetType: "chat_channel",
        targetId: row.channelId,
        metadata: { name: channel.name, messageId, authorId: row.author.id, ...(files.length ? { attachments: files.length } : {}) },
      });
    }
    await this.notifyMembers(row.channelId, "message");
  }

  /** Apaga ficheiros do MinIO (as linhas já se apagaram: um ficheiro que fique para trás não é alcançável). */
  private async removeFiles(keys: string[]) {
    const failed = await this.minio.remove(keys);
    if (failed) this.logger.warn(`${failed} ficheiro(s) do chat por apagar no MinIO`);
  }

  // ------------------------------------------------------------------------------------------------- os anexos (10f2)

  /** Carregar um ficheiro para enviar depois (só quem pode escrever na conversa). */
  async upload(viewer: ChatViewer, channelId: string, file: UploadedChatFile | undefined) {
    const { access } = await this.load(viewer, channelId);
    this.assertPost(access);
    if (!file || file.size === 0) throw new BadRequestException("Escolhe um ficheiro");
    if (file.size > ATTACHMENT_MAX_BYTES) throw new BadRequestException("O ficheiro tem mais de 25 MB");
    const filename = safeFilename(decodeFilename(file.originalname));
    const mimeType = safeMimeType(file.mimetype);
    const storageKey = `chat/${channelId}/${randomUUID()}`;
    try {
      await this.minio.upload(storageKey, file.buffer, mimeType);
    } catch (err) {
      this.logger.warn(`Anexo do chat por guardar: ${(err as Error).message}`);
      throw new ServiceUnavailableException("Não foi possível guardar o ficheiro");
    }
    const row = await this.prisma.chatAttachment.create({
      data: { channelId, uploaderId: viewer.userId, filename, mimeType, size: file.size, storageKey },
      select: { id: true, filename: true, mimeType: true, size: true },
    });
    return this.attachmentView(row);
  }

  /** Tirar um ficheiro carregado antes de enviar (só o próprio). */
  async discardAttachment(viewer: ChatViewer, attachmentId: string) {
    const row = await this.prisma.chatAttachment.findFirst({ where: { id: attachmentId, uploaderId: viewer.userId, messageId: null }, select: { id: true, storageKey: true } });
    if (!row) throw new NotFoundException("Anexo não encontrado");
    const gone = await this.prisma.chatAttachment.deleteMany({ where: { id: row.id, messageId: null } });
    if (gone.count === 0) throw new ConflictException("Este anexo já foi enviado");
    await this.removeFiles([row.storageKey]);
  }

  /**
   * O link de descarga (5 minutos, sempre como ficheiro). Só os membros da conversa (nem o Administrador nem a
   * moderação); um ficheiro por enviar, só quem o carregou.
   */
  async attachmentUrl(viewer: ChatViewer, attachmentId: string) {
    const row = await this.prisma.chatAttachment.findUnique({ where: { id: attachmentId }, select: { id: true, channelId: true, messageId: true, uploaderId: true, filename: true, mimeType: true, size: true, storageKey: true } });
    if (!row) throw new NotFoundException("Anexo não encontrado");
    if (row.messageId === null) {
      if (row.uploaderId !== viewer.userId) throw new NotFoundException("Anexo não encontrado");
    } else {
      const { access } = await this.load(viewer, row.channelId).catch(() => {
        throw new NotFoundException("Anexo não encontrado");
      });
      if (!canRead(access)) throw new NotFoundException("Anexo não encontrado");
    }
    let url: string;
    try {
      url = await this.minio.getDownloadUrl(row.storageKey, contentDisposition(row.filename));
    } catch {
      throw new ServiceUnavailableException("Não foi possível abrir o ficheiro");
    }
    return { ...this.attachmentView(row), url };
  }

  /** A limpeza agendada: os ficheiros carregados e não enviados há mais de 24 horas. */
  async cleanupAttachments() {
    const old = await this.prisma.chatAttachment.findMany({
      where: { messageId: null, createdAt: { lt: new Date(Date.now() - ATTACHMENT_PENDING_HOURS * HOUR) } },
      orderBy: { createdAt: "asc" },
      take: CLEANUP_BATCH,
      select: { id: true, storageKey: true },
    });
    if (old.length === 0) return { idle: true, summary: "Nada para limpar" };
    // Só os que continuam por enviar (um envio pode ter chegado entretanto).
    const gone = await this.prisma.$transaction(async (tx) => {
      const still = await tx.chatAttachment.findMany({ where: { id: { in: old.map((o) => o.id) }, messageId: null }, select: { id: true, storageKey: true } });
      await tx.chatAttachment.deleteMany({ where: { id: { in: still.map((s) => s.id) }, messageId: null } });
      return still;
    });
    const failed = await this.minio.remove(gone.map((g) => g.storageKey));
    return { summary: `${gone.length} anexo(s) por enviar apagado(s)${failed ? `; ${failed} ficheiro(s) por apagar no MinIO` : ""}` };
  }

  /** Marcar como lida até `seq` (nunca para trás, nem além da última mensagem). */
  async markRead(viewer: ChatViewer, channelId: string, dto: ReadDto) {
    const { access, member } = await this.load(viewer, channelId);
    this.assertRead(access);
    const max = await this.prisma.chatMessage.aggregate({ where: { channelId }, _max: { seq: true } });
    const target = Math.min(dto.seq, max._max.seq ?? 0);
    if (target > member!.lastReadSeq) {
      await this.prisma.chatMember.updateMany({ where: { channelId, userId: viewer.userId, lastReadSeq: { lt: target } }, data: { lastReadSeq: target } });
      // As outras abas da mesma pessoa acertam o número das não lidas.
      this.realtime.emitTo(viewer.userId, "chat", "read");
    }
    // Lida até ao fim: as notificações do chat desta conversa ficam lidas (Fase 10f2).
    if (target >= (max._max.seq ?? 0)) await this.notifications.markReadFor(viewer.userId, "CHAT_CHANNEL", channelId, [...CHAT_NOTIFICATIONS]);
    return { lastReadSeq: Math.max(target, member!.lastReadSeq) };
  }
}
