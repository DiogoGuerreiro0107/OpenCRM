import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { ChatChannelKind, ChatMemberRole, Prisma, Role } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { PermissionsService } from "../auth/permissions.service";
import { AuditService } from "../audit/audit.service";
import { RealtimeService } from "../realtime/realtime.service";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { lockedTransaction } from "../common/locked-transaction";
import { foldSearch } from "../common/search-text";
import { AddMembersDto, ChatSearchQueryDto, CreateChannelDto, DirectDto, EditMessageDto, MessagesQueryDto, ReadDto, SendMessageDto, UpdateChannelDto } from "./dto/chat.dto";
import { ChatAccess, DIRECT_MIN_PEOPLE, MESSAGES_PAGE_SIZE, canDelete, canEdit, canFind, canJoin, canLeave, canManage, canPost, canRead, directKey, isModeration, previewOf } from "./chat-rules";
import { lockChannel, removeMember } from "./chat-membership";

export interface ChatViewer {
  userId: string;
  role: Role;
}

/** Quantas mensagens novas a atualização ao vivo traz de uma vez (se houver mais, o browser recarrega a conversa). */
const AFTER_LIMIT = 200;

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
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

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

  private conversationView(
    viewer: ChatViewer,
    row: ChannelRow,
    member: Membership | null,
    extra: { unread: number; last: MessageRow | null; people: Array<{ id: string; name: string; active: boolean }> | null },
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
      role: member?.role ?? null,
      lastReadSeq: member?.lastReadSeq ?? 0,
      unread: extra.unread,
      lastMessage: extra.last
        ? { author: extra.last.author, preview: extra.last.deletedAt ? null : previewOf(extra.last.body), at: extra.last.createdAt, deleted: !!extra.last.deletedAt }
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
    const [unread, last, people] = await Promise.all([
      this.unreadBy(viewer.userId, ids),
      this.lastMessages(ids),
      this.directPeople(viewer, page.items.filter((c) => c.kind === "DIRECT").map((c) => c.id)),
    ]);
    return {
      items: page.items.map((c) =>
        this.conversationView(viewer, c, c.members[0] ?? null, { unread: unread.get(c.id) ?? 0, last: last.get(c.id) ?? null, people: c.kind === "DIRECT" ? (people.get(c.id) ?? []) : null }),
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
    const [unread, last, people] = await Promise.all([
      member ? this.unreadBy(viewer.userId, [channelId]) : Promise.resolve(new Map<string, number>()),
      member ? this.lastMessages([channelId]) : Promise.resolve(new Map<string, MessageRow>()),
      channel.kind === "DIRECT" ? this.directPeople(viewer, [channelId]) : Promise.resolve(null),
    ]);
    return this.conversationView(viewer, channel, member, {
      unread: unread.get(channelId) ?? 0,
      last: last.get(channelId) ?? null,
      people: people ? (people.get(channelId) ?? []) : null,
    });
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
    const created = await lockedTransaction(this.prisma, async (tx) => {
      await this.assertNameFree(tx, dto.name);
      return tx.chatChannel.create({
        data: {
          kind: dto.kind,
          name: dto.name,
          description: dto.description ?? null,
          createdById: viewer.userId,
          members: { create: [{ userId: viewer.userId, role: "MANAGER" }, ...others.map((userId) => ({ userId, role: "MEMBER" as const }))] },
        },
        select: { id: true, name: true, kind: true },
      });
    });
    await this.audit.record({ action: "chat.channel_created", actorId: viewer.userId, targetType: "chat_channel", targetId: created.id, metadata: { name: created.name, kind: created.kind, members: others.length + 1 } });
    await this.notifyMembers(created.id, "channel");
    return this.conversation(viewer, created.id);
  }

  async updateChannel(viewer: ChatViewer, channelId: string, dto: UpdateChannelDto) {
    const { access } = await this.load(viewer, channelId);
    this.assertManage(access);
    const updated = await lockedTransaction(this.prisma, async (tx) => {
      await this.assertNameFree(tx, dto.name, channelId);
      return tx.chatChannel.update({ where: { id: channelId }, data: { name: dto.name, description: dto.description ?? null }, select: { name: true } });
    });
    await this.audit.record({ action: "chat.channel_updated", actorId: viewer.userId, targetType: "chat_channel", targetId: channelId, metadata: { name: updated.name, moderation: access.role !== "MANAGER" } });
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
      can: { edit: canEdit(access, own, deleted), delete: canDelete(access, own, deleted) },
    };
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

  /** Enviar: o mesmo `clientMessageId` da mesma pessoa devolve a mensagem já gravada. */
  async send(viewer: ChatViewer, channelId: string, dto: SendMessageDto) {
    const { access } = await this.load(viewer, channelId);
    this.assertPost(access);
    const result = await lockedTransaction(this.prisma, async (tx) => {
      await lockChannel(tx, channelId);
      const same = await tx.chatMessage.findUnique({ where: { authorId_clientMessageId: { authorId: viewer.userId, clientMessageId: dto.clientMessageId } }, select: MESSAGE_SELECT });
      if (same) {
        if (same.channelId !== channelId) throw new ConflictException("Esta mensagem já foi enviada noutra conversa");
        return { row: same, created: false };
      }
      // Dentro do bloqueio: entretanto pode ter sido arquivada ou a pessoa ter saído.
      const now = await tx.chatChannel.findUniqueOrThrow({ where: { id: channelId }, select: { kind: true, archivedAt: true, members: { where: { userId: viewer.userId }, select: { role: true, lastReadSeq: true } } } });
      this.assertPost(this.accessOf(viewer, now, now.members[0] ?? null));
      const row = await tx.chatMessage.create({ data: { channelId, authorId: viewer.userId, clientMessageId: dto.clientMessageId, body: dto.body }, select: MESSAGE_SELECT });
      await tx.chatChannel.update({ where: { id: channelId }, data: { lastMessageAt: row.createdAt } });
      // Quem escreve leu até à sua mensagem.
      await tx.chatMember.update({ where: { channelId_userId: { channelId, userId: viewer.userId } }, data: { lastReadSeq: row.seq } });
      return { row, created: true };
    });
    if (result.created) await this.notifyMembers(channelId, "message");
    return this.messageView(viewer, access, result.row);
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

  async edit(viewer: ChatViewer, messageId: string, dto: EditMessageDto) {
    const { row, access } = await this.loadMessage(viewer, messageId);
    const own = row.author.id === viewer.userId;
    if (!own) throw new ForbiddenException("Só podes editar as tuas mensagens");
    if (row.deletedAt) throw new ConflictException("Esta mensagem foi apagada");
    if (access.archived) throw new ConflictException(ARCHIVED);
    if (!canEdit(access, own, false)) throw new ForbiddenException("Já não estás nesta conversa");
    if (dto.body === row.body) return this.messageView(viewer, access, row);
    const updated = await this.prisma.chatMessage.update({ where: { id: messageId }, data: { body: dto.body, editedAt: new Date() }, select: MESSAGE_SELECT });
    await this.notifyMembers(row.channelId, "message");
    return this.messageView(viewer, access, updated);
  }

  async remove(viewer: ChatViewer, messageId: string) {
    const { row, channel, access } = await this.loadMessage(viewer, messageId);
    const own = row.author.id === viewer.userId;
    if (row.deletedAt) throw new ConflictException("Esta mensagem já foi apagada");
    if (access.archived) throw new ConflictException(ARCHIVED);
    if (!canDelete(access, own, false)) throw new ForbiddenException("Só podes apagar as tuas mensagens");
    await this.prisma.chatMessage.update({ where: { id: messageId }, data: { body: "", deletedAt: new Date(), deletedById: viewer.userId } });
    if (isModeration(access, own)) {
      await this.audit.record({ action: "chat.message_moderated", actorId: viewer.userId, targetType: "chat_channel", targetId: row.channelId, metadata: { name: channel.name, messageId, authorId: row.author.id } });
    }
    await this.notifyMembers(row.channelId, "message");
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
    return { lastReadSeq: Math.max(target, member!.lastReadSeq) };
  }
}
