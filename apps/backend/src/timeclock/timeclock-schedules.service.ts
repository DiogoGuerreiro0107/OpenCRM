import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, Role } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { PermissionsService } from "../auth/permissions.service";
import { AuditService } from "../audit/audit.service";
import { ModulesService } from "../modules/modules.service";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { lockedTransaction } from "../common/locked-transaction";
import { AssignScheduleDto, SaveScheduleDto, SchedulePeopleQueryDto, ScheduleDayDto } from "./dto/timeclock-schedule.dto";
import { fixedExpected, formatHm, parseHm, scheduleOn, type LeaveSpan, type ScheduleAssignment, type ScheduleRule } from "./timeclock-plan";
import { lisbonDayOf, lisbonToUtc } from "./timeclock-rules";

type Db = PrismaService | Prisma.TransactionClient;

export interface ScheduleViewer {
  userId: string;
  role: Role;
}

const SCHEDULE_INCLUDE = { days: { orderBy: { weekday: "asc" } }, _count: { select: { assignments: true } } } as const;
type ScheduleRow = Prisma.TimeClockScheduleGetPayload<{ include: typeof SCHEDULE_INCLUDE }>;

const BY_NAME: KeyField[] = [
  { field: "name", dir: "asc", kind: "string" },
  { field: "id", dir: "asc", kind: "string" },
];

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const dayText = (d: Date) => d.toISOString().slice(0, 10);

/** Uma linha da base de dados → a regra pura. */
export function toRule(s: { id: string; name: string; kind: ScheduleRule["kind"]; toleranceMinutes: number; days: ReadonlyArray<ScheduleRule["days"][number]> }): ScheduleRule {
  return {
    id: s.id,
    name: s.name,
    kind: s.kind,
    toleranceMinutes: s.toleranceMinutes,
    days: s.days.map((d) => ({ weekday: d.weekday, startMinute: d.startMinute, endMinute: d.endMinute, breakMinutes: d.breakMinutes, expectedMinutes: d.expectedMinutes })),
  };
}

/**
 * Os horários do ponto (Fase 10e2): os horários (configuração da área restrita `timeclock`), as atribuições a cada
 * pessoa a partir de uma data, e o que o previsto precisa de ler (feriados e ausências, só com o módulo das férias).
 *
 * Os dias de um horário fixam-se quando é atribuído pela primeira vez: mudá-los mudaria o saldo passado de todas as
 * pessoas. Para mudar, cria-se outro horário.
 */
@Injectable()
export class TimeClockSchedulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly modules: ModulesService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------------------------------------- horários

  private view(s: ScheduleRow) {
    return {
      id: s.id,
      name: s.name,
      kind: s.kind,
      toleranceMinutes: s.toleranceMinutes,
      active: s.active,
      inUse: s._count.assignments > 0,
      days: s.days.map((d) => ({
        weekday: d.weekday,
        start: d.startMinute === null ? null : formatHm(d.startMinute),
        end: d.endMinute === null ? null : formatHm(d.endMinute),
        breakMinutes: d.breakMinutes,
        expectedMinutes: d.expectedMinutes,
      })),
    };
  }

  async list() {
    const rows = await this.prisma.timeClockSchedule.findMany({ include: SCHEDULE_INCLUDE, orderBy: [{ active: "desc" }, { name: "asc" }] });
    return rows.map((s) => this.view(s));
  }

  /** Os dias pedidos → as linhas da base de dados (validados conforme o tipo). */
  private daysOf(kind: SaveScheduleDto["kind"], days: readonly ScheduleDayDto[]) {
    if (new Set(days.map((d) => d.weekday)).size !== days.length) throw new BadRequestException("Cada dia da semana só aparece uma vez");
    if (kind === "EXEMPT") {
      if (days.length) throw new BadRequestException("A isenção de horário não tem dias");
      return [];
    }
    if (!days.length) throw new BadRequestException("Indica pelo menos um dia de trabalho");
    return days.map((d) => {
      if (kind === "FLEXIBLE") {
        if (d.start || d.end) throw new BadRequestException("No horário flexível só se indicam as horas previstas");
        if (!d.expectedMinutes) throw new BadRequestException("Indica as horas previstas de cada dia");
        return { weekday: d.weekday, startMinute: null, endMinute: null, breakMinutes: 0, expectedMinutes: d.expectedMinutes };
      }
      if (!d.start || !d.end) throw new BadRequestException("No horário fixo indica a entrada e a saída de cada dia");
      const startMinute = parseHm(d.start)!;
      const endMinute = parseHm(d.end)!;
      const breakMinutes = d.breakMinutes ?? 0;
      const expected = fixedExpected(startMinute, endMinute, breakMinutes);
      if (expected === null) throw new BadRequestException("A saída tem de ser depois da entrada, com tempo de trabalho além da pausa");
      return { weekday: d.weekday, startMinute, endMinute, breakMinutes, expectedMinutes: expected };
    });
  }

  private async nameTaken(name: string, exceptId?: string) {
    const other = await this.prisma.timeClockSchedule.findFirst({ where: { name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) } });
    if (other) throw new ConflictException("Já há um horário com esse nome");
  }

  async create(viewer: ScheduleViewer, dto: SaveScheduleDto) {
    const days = this.daysOf(dto.kind, dto.days);
    await this.nameTaken(dto.name);
    const row = await this.prisma.timeClockSchedule.create({
      data: { name: dto.name, kind: dto.kind, toleranceMinutes: dto.toleranceMinutes, active: dto.active ?? true, days: { create: days } },
      include: SCHEDULE_INCLUDE,
    });
    await this.audit.record({ action: "timeclock.schedule_saved", actorId: viewer.userId, targetType: "timeclock_schedule", targetId: row.id, metadata: { name: row.name, created: true } });
    return this.view(row);
  }

  async update(viewer: ScheduleViewer, id: string, dto: SaveScheduleDto) {
    const days = this.daysOf(dto.kind, dto.days);
    await this.nameTaken(dto.name, id);
    const row = await lockedTransaction(this.prisma, async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "TimeClockSchedule" WHERE "id" = ${id} FOR UPDATE`;
      if (!locked.length) throw new NotFoundException("Horário não encontrado");
      const current = await tx.timeClockSchedule.findUniqueOrThrow({ where: { id }, include: SCHEDULE_INCLUDE });
      const same = current.kind === dto.kind && JSON.stringify(this.daysKey(current.days)) === JSON.stringify(this.daysKey(days));
      if (!same && current._count.assignments > 0) {
        throw new BadRequestException("O horário já foi atribuído: o tipo e os dias não mudam (mudariam o saldo passado). Cria outro horário e atribui-o a partir de uma data");
      }
      if (!same) {
        await tx.timeClockScheduleDay.deleteMany({ where: { scheduleId: id } });
        await tx.timeClockScheduleDay.createMany({ data: days.map((d) => ({ ...d, scheduleId: id })) });
      }
      return tx.timeClockSchedule.update({
        where: { id },
        data: { name: dto.name, kind: dto.kind, toleranceMinutes: dto.toleranceMinutes, active: dto.active ?? current.active },
        include: SCHEDULE_INCLUDE,
      });
    });
    await this.audit.record({ action: "timeclock.schedule_saved", actorId: viewer.userId, targetType: "timeclock_schedule", targetId: id, metadata: { name: row.name, created: false } });
    return this.view(row);
  }

  private daysKey(days: ReadonlyArray<{ weekday: number; startMinute: number | null; endMinute: number | null; breakMinutes: number; expectedMinutes: number }>) {
    return [...days].sort((a, b) => a.weekday - b.weekday).map((d) => [d.weekday, d.startMinute, d.endMinute, d.breakMinutes, d.expectedMinutes]);
  }

  // ------------------------------------------------------------------------------------------------- atribuições

  /** As atribuições (com o horário) de várias pessoas. */
  async assignmentsOf(db: Db, userIds: readonly string[]): Promise<Map<string, ScheduleAssignment[]>> {
    const rows = await db.timeClockScheduleAssignment.findMany({
      where: { userId: { in: [...userIds] } },
      include: { schedule: { include: { days: true } } },
    });
    const map = new Map<string, ScheduleAssignment[]>(userIds.map((id) => [id, []]));
    for (const r of rows) map.get(r.userId)!.push({ startsOn: dayText(r.startsOn), schedule: toRule(r.schedule) });
    return map;
  }

  /** As pessoas ativas com o horário de hoje (paginado, com pesquisa pelo nome). */
  async people(q: SchedulePeopleQueryDto) {
    const parts: Prisma.UserWhereInput[] = [{ active: true }];
    if (q.search) parts.push({ name: { contains: q.search, mode: "insensitive" } });
    const page = await readPage(BY_NAME, q, (after, take) =>
      this.prisma.user.findMany({ where: { AND: after ? [...parts, after] : parts }, orderBy: orderByKey(BY_NAME), take, select: { id: true, name: true } }),
    );
    const assignments = await this.assignmentsOf(this.prisma, page.items.map((u) => u.id));
    const today = lisbonDayOf(new Date());
    return {
      items: page.items.map((u) => {
        const list = assignments.get(u.id)!;
        const current = scheduleOn(list, today);
        const next = list.filter((a) => a.startsOn > today).sort((a, b) => a.startsOn.localeCompare(b.startsOn))[0];
        return {
          user: u,
          schedule: current ? { id: current.id, name: current.name, kind: current.kind } : null,
          next: next ? { startsOn: next.startsOn, schedule: { id: next.schedule.id, name: next.schedule.name, kind: next.schedule.kind } } : null,
        };
      }),
      nextCursor: page.nextCursor,
    };
  }

  /** O histórico de uma pessoa (o mais recente primeiro). */
  async history(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true } });
    if (!user) throw new NotFoundException("Pessoa não encontrada");
    const rows = await this.prisma.timeClockScheduleAssignment.findMany({
      where: { userId },
      orderBy: { startsOn: "desc" },
      include: { schedule: { select: { id: true, name: true, kind: true } }, createdBy: { select: { id: true, name: true } } },
    });
    return { user, items: rows.map((r) => ({ id: r.id, startsOn: dayText(r.startsOn), schedule: r.schedule, createdBy: r.createdBy, createdAt: r.createdAt })) };
  }

  async assign(viewer: ScheduleViewer, dto: AssignScheduleDto) {
    if (!lisbonToUtc(dto.startsOn, "12:00")) throw new BadRequestException("A data não existe");
    const [user, schedule] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: dto.userId }, select: { id: true, active: true } }),
      this.prisma.timeClockSchedule.findUnique({ where: { id: dto.scheduleId } }),
    ]);
    if (!user) throw new NotFoundException("Pessoa não encontrada");
    if (!user.active) throw new BadRequestException("A pessoa está desativada");
    if (!schedule) throw new NotFoundException("Horário não encontrado");
    if (!schedule.active) throw new BadRequestException("O horário está desativado");
    try {
      const row = await this.prisma.timeClockScheduleAssignment.create({ data: { userId: dto.userId, scheduleId: dto.scheduleId, startsOn: day(dto.startsOn), createdById: viewer.userId } });
      await this.audit.record({
        action: "timeclock.schedule_assigned",
        actorId: viewer.userId,
        targetType: "user",
        targetId: dto.userId,
        metadata: { scheduleId: schedule.id, schedule: schedule.name, startsOn: dto.startsOn },
      });
      return { id: row.id, startsOn: dto.startsOn, schedule: { id: schedule.id, name: schedule.name, kind: schedule.kind } };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw new ConflictException("A pessoa já tem um horário a partir desse dia: tira-o primeiro");
      throw err;
    }
  }

  async unassign(viewer: ScheduleViewer, id: string) {
    const row = await this.prisma.timeClockScheduleAssignment.findUnique({ where: { id }, include: { schedule: { select: { name: true } } } });
    if (!row) throw new NotFoundException("Atribuição não encontrada");
    await this.prisma.timeClockScheduleAssignment.delete({ where: { id } });
    await this.audit.record({
      action: "timeclock.schedule_unassigned",
      actorId: viewer.userId,
      targetType: "user",
      targetId: row.userId,
      metadata: { scheduleId: row.scheduleId, schedule: row.schedule.name, startsOn: dayText(row.startsOn) },
    });
  }

  // ------------------------------------------------------------------------------------------------- o previsto

  /**
   * O que o previsto precisa entre `from` e `to`: as atribuições, os feriados e as ausências aprovadas. Os feriados e
   * as ausências só entram com o módulo das férias ligado. Uma ausência de um tipo reservado chega como «Ausência» a
   * quem não é a própria pessoa nem tem a gestão das férias.
   */
  async planContext(db: Db, viewer: ScheduleViewer, userIds: readonly string[], from: string, to: string) {
    const assignments = await this.assignmentsOf(db, userIds);
    const holidays = new Map<string, string>();
    const leave = new Map<string, LeaveSpan[]>(userIds.map((id) => [id, []]));
    if (this.modules.isEnabled("ferias")) {
      const [hs, requests] = await Promise.all([
        db.holiday.findMany({ where: { date: { gte: day(from), lte: day(to) } } }),
        db.leaveRequest.findMany({
          where: { userId: { in: [...userIds] }, status: "APPROVED", startDate: { lte: day(to) }, endDate: { gte: day(from) } },
          select: { userId: true, startDate: true, endDate: true, startHalf: true, endHalf: true, type: { select: { name: true, sensitive: true } } },
        }),
      ]);
      for (const h of hs) holidays.set(dayText(h.date), h.name);
      const managesLeave = this.permissions.canWrite(viewer.role, "leave");
      for (const r of requests) {
        const hidden = r.type.sensitive && r.userId !== viewer.userId && !managesLeave;
        leave.get(r.userId)!.push({ start: dayText(r.startDate), end: dayText(r.endDate), startHalf: r.startHalf, endHalf: r.endHalf, label: hidden ? "Ausência" : r.type.name });
      }
    }
    return { assignments, holidays, leave };
  }
}
