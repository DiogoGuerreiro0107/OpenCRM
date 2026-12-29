import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { CreateTimelineEventDto } from "./dto/create-timeline-event.dto";
import { UpdateTimelineEventDto } from "./dto/update-timeline-event.dto";
import { QueryTimelineDto } from "./dto/query-timeline.dto";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";
import { assertClientNotAnonymized } from "../personal-data/anonymized";

const USER_SELECT = { user: { select: { id: true, name: true } } } as const;

/** Mais recente primeiro (createdAt, id): cursor e ordem do histórico. */
const RECENT_FIRST: KeyField[] = [
  { field: "createdAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

@Injectable()
export class TimelineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scopes: ScopesService,
  ) {}

  /** O histórico de um registo fora do âmbito de quem lê (Fase 10b1: leads e negócios) não existe: `404`. */
  async findAll(query: QueryTimelineDto, viewer?: Viewer) {
    await this.scopes.assertVisible(viewer, query.entityType, query.entityId);
    const where = { entityType: query.entityType, entityId: query.entityId };
    return readPage(RECENT_FIRST, query, (after, take) =>
      this.prisma.timelineEvent.findMany({
        where: after ? { AND: [where, after] } : where,
        orderBy: orderByKey(RECENT_FIRST),
        take,
        include: USER_SELECT,
      }),
    );
  }

  async create(dto: CreateTimelineEventDto, userId: string, viewer?: Viewer) {
    await this.scopes.assertVisible(viewer, dto.entityType, dto.entityId);
    // Um registo anonimizado (Fase 10c2) não volta a juntar histórico: uma nota nova repunha dados pessoais.
    if (dto.entityType === "CONTACT") {
      const contact = await this.prisma.contact.findUnique({ where: { id: dto.entityId }, select: { anonymizedAt: true } });
      if (contact) assertClientNotAnonymized(contact, "contact");
    } else if (dto.entityType === "LEAD") {
      const lead = await this.prisma.lead.findUnique({ where: { id: dto.entityId }, select: { anonymizedAt: true } });
      if (lead) assertClientNotAnonymized(lead, "lead");
    }
    return this.prisma.timelineEvent.create({
      data: { ...dto, userId },
      include: USER_SELECT,
    });
  }

  async update(id: string, dto: UpdateTimelineEventDto, viewer?: Viewer) {
    const event = await this.ensureEditable(id, viewer);
    return this.prisma.timelineEvent.update({
      where: { id: event.id },
      data: dto,
      include: USER_SELECT,
    });
  }

  async remove(id: string, viewer?: Viewer) {
    const event = await this.ensureEditable(id, viewer);
    await this.prisma.timelineEvent.delete({ where: { id: event.id } });
  }

  private async ensureEditable(id: string, viewer?: Viewer) {
    const event = await this.prisma.timelineEvent.findUnique({ where: { id } });
    if (!event) throw new NotFoundException("Evento não encontrado");
    await this.scopes.assertVisible(viewer, event.entityType, event.entityId, "Evento não encontrado");
    if (event.type === "SYSTEM") {
      throw new ForbiddenException("Eventos gerados automaticamente pelo sistema não podem ser editados ou eliminados");
    }
    return event;
  }
}
