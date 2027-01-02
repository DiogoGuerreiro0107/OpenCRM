import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { ExtensionSettingsService } from "../extensions/extension-settings.service";
import { NotificationsService } from "../notifications/notifications.service";
import { RealtimeService } from "../realtime/realtime.service";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { foldSearch } from "../common/search-text";
import { lockedTransaction } from "../common/locked-transaction";
import { dayIn } from "../common/time-zone";
import { DEFAULT_TIME_ZONE } from "../time-entries/time-entry-rules";
import { assignmentMode, pickAgent } from "./queue-rules";
import { CreateServiceTagDto, QueryServiceTagsDto, UpdateServiceTagDto } from "./dto/service-queue.dto";

const MODULE = "atendimento";
const REALTIME = "service-requests";

const TAG_KEY: KeyField[] = [
  { field: "nameKey", dir: "asc", kind: "string" },
  { field: "id", dir: "asc", kind: "string" },
];

const TAG_SELECT = { id: true, name: true, color: true, active: true } satisfies Prisma.ServiceTagSelect;

const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

/** Para quem vai um pedido novo que entrou sozinho, e se fica por atribuir. */
export interface Routing {
  assigneeId: string;
  queued: boolean;
}

/**
 * A fila do atendimento (Fase 10h3, docs/plano-fase-10-modulos-adicionais.md): a equipa, a atribuição dos pedidos novos
 * (a quem os recebe, rotativa, ou por atribuir) e as etiquetas. A equipa e as etiquetas são configuração do
 * Administrador.
 */
@Injectable()
export class ServiceQueueService {
  private readonly logger = new Logger(ServiceQueueService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly settings: ExtensionSettingsService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
  ) {}

  // ---------------------------------------------------------------- a equipa

  /** A equipa (dezenas de pessoas no máximo: sem paginação), pelo nome. */
  async agents() {
    const rows = await this.prisma.serviceAgent.findMany({
      select: { lastAssignedAt: true, createdAt: true, user: { select: { id: true, name: true, email: true, active: true } } },
    });
    return rows
      .map((r) => ({ ...r.user, lastAssignedAt: r.lastAssignedAt?.toISOString() ?? null, addedAt: r.createdAt.toISOString() }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt", { sensitivity: "base" }) || a.id.localeCompare(b.id));
  }

  async addAgent(userId: string) {
    const user = await this.prisma.user.findFirst({ where: { id: userId, active: true }, select: { id: true } });
    if (!user) throw new BadRequestException("O utilizador não existe ou está desativado");
    try {
      await this.prisma.serviceAgent.create({ data: { userId } });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException("Essa pessoa já está na equipa");
      throw err;
    }
    this.realtime.emit(REALTIME, "team");
    return (await this.agents()).find((a) => a.id === userId)!;
  }

  async removeAgent(userId: string) {
    const { count } = await this.prisma.serviceAgent.deleteMany({ where: { userId } });
    if (count === 0) throw new NotFoundException("Essa pessoa não está na equipa");
    this.realtime.emit(REALTIME, "team");
  }

  // ---------------------------------------------------------------- a atribuição dos pedidos novos

  /**
   * Para quem vai um pedido novo que entrou sozinho (email, WhatsApp, formulário, chamada perdida), pela definição
   * «Atribuição dos pedidos novos». `receiverId` é quem o recebe (o responsável da regra, quem criou a chave, o das
   * chamadas perdidas): fica com ele na atribuição por omissão, na fila e quando a rotativa não tem ninguém.
   */
  async route(receiverId: string): Promise<Routing> {
    const mode = assignmentMode(this.settings.get(MODULE).assignment);
    if (mode === "QUEUE") return { assigneeId: receiverId, queued: true };
    if (mode === "ROUND_ROBIN") return { assigneeId: (await this.nextAgent()) ?? receiverId, queued: false };
    return { assigneeId: receiverId, queued: false };
  }

  /**
   * A rotativa: quem da equipa está há mais tempo sem receber, saltando os desativados e os ausentes hoje. Com um trinco,
   * dois pedidos ao mesmo tempo não escolhem a mesma pessoa. Marca a escolha; sem ninguém, null.
   */
  private async nextAgent(): Promise<string | null> {
    const today = new Date(`${dayIn(new Date(), DEFAULT_TIME_ZONE)}T00:00:00.000Z`);
    const absentToday = this.modules.isEnabled("ferias")
      ? new Set(
          (
            await this.prisma.leaveRequest.findMany({
              where: { status: "APPROVED", startDate: { lte: today }, endDate: { gte: today } },
              select: { userId: true },
            })
          ).map((l) => l.userId),
        )
      : new Set<string>();
    return lockedTransaction(this.prisma, async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"service_requests.rotation"}, 0))`;
      const rows = await tx.serviceAgent.findMany({ select: { userId: true, lastAssignedAt: true, user: { select: { name: true, active: true } } } });
      const unavailable = new Set([...absentToday, ...rows.filter((r) => !r.user.active).map((r) => r.userId)]);
      const chosen = pickAgent(
        rows.map((r) => ({ userId: r.userId, name: r.user.name, lastAssignedAt: r.lastAssignedAt })),
        unavailable,
      );
      if (chosen) await tx.serviceAgent.update({ where: { userId: chosen }, data: { lastAssignedAt: new Date() } });
      return chosen;
    });
  }

  /** Um pedido novo ficou por atribuir: avisa a equipa (menos quem o tem, que já foi avisado como responsável). */
  async notifyQueued(request: { id: string; code: string; title: string; holderId: string }) {
    const team = await this.prisma.serviceAgent.findMany({ where: { userId: { not: request.holderId } }, select: { userId: true } });
    await this.notifications
      .notify({
        userIds: team.map((t) => t.userId),
        type: "SERVICE_REQUEST_QUEUED",
        title: `${request.code}: pedido por atribuir`,
        body: `«${request.title}»`,
        link: `/atendimento/${request.id}`,
        entityType: "WORK_ITEM",
        entityId: request.id,
        actorId: null,
      })
      .catch((err: Error) => this.logger.warn(`Aviso do pedido por atribuir ${request.id} falhou: ${err.message}`));
  }

  // ---------------------------------------------------------------- as etiquetas

  async tags(q: QueryServiceTagsDto) {
    const where: Prisma.ServiceTagWhereInput = {};
    const term = q.search?.trim();
    if (term) where.nameKey = { contains: foldSearch(term) };
    if (q.active) where.active = q.active === "true";
    // A chave do cursor (nameKey) não vai na resposta: lê-se à parte e tira-se no fim.
    const page = await readPage(
      TAG_KEY,
      q,
      (after, take) => this.prisma.serviceTag.findMany({ where: after ? { AND: [where, after] } : where, orderBy: orderByKey(TAG_KEY), take, select: { ...TAG_SELECT, nameKey: true } }),
    );
    return { ...page, items: page.items.map(({ nameKey: _key, ...tag }) => tag) };
  }

  async tag(id: string) {
    const row = await this.prisma.serviceTag.findUnique({ where: { id }, select: { ...TAG_SELECT, _count: { select: { requests: true } } } });
    if (!row) throw new NotFoundException("Etiqueta não encontrada");
    const { _count, ...tag } = row;
    return { ...tag, requests: _count.requests };
  }

  async createTag(dto: CreateServiceTagDto) {
    try {
      const row = await this.prisma.serviceTag.create({ data: { name: dto.name.trim(), color: dto.color ?? "slate", active: dto.active ?? true }, select: TAG_SELECT });
      this.realtime.emit(REALTIME, "tags");
      return row;
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException("Já existe uma etiqueta com este nome");
      throw err;
    }
  }

  async updateTag(id: string, dto: UpdateServiceTagDto) {
    await this.tag(id);
    try {
      const row = await this.prisma.serviceTag.update({ where: { id }, data: { name: dto.name?.trim(), color: dto.color, active: dto.active }, select: TAG_SELECT });
      this.realtime.emit(REALTIME, "tags");
      return row;
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException("Já existe uma etiqueta com este nome");
      throw err;
    }
  }

  /** Apagar tira-a dos pedidos onde está (para a guardar nos pedidos, desativa-se). */
  async removeTag(id: string) {
    await this.tag(id);
    await this.prisma.serviceTag.delete({ where: { id } });
    this.realtime.emit(REALTIME, "tags");
  }
}
