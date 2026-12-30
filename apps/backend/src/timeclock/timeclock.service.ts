import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, Role, TimeClockKind } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { PermissionsService } from "../auth/permissions.service";
import { ScopesService } from "../auth/scopes.service";
import { AuditService } from "../audit/audit.service";
import { JobsService } from "../jobs/jobs.service";
import { NotificationsService } from "../notifications/notifications.service";
import { NotificationType, entityLink } from "../notifications/notification-types";
import { lockedTransaction } from "../common/locked-transaction";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { CLOCK_DAYS_MAX, ClockDaysQueryDto, ClockScope, CreateCorrectionDto, PunchKind, QueryCorrectionsDto, UpdateClockPolicyDto } from "./dto/timeclock.dto";
import { ClockMapQueryDto, ClockMonthQueryDto, ClockSummaryQueryDto } from "./dto/timeclock-schedule.dto";
import { toCsv } from "../leave/leave-csv";
import { occurrenceText, planDays, planTotals, scheduleOn, weekdayOf } from "./timeclock-plan";
import { TimeClockSchedulesService } from "./timeclock-schedules.service";
import {
  allowedNext,
  applyCorrection,
  canDecideClock,
  checkSequence,
  ClockMark,
  clockDeciders,
  clockNotifyTargets,
  ClockPerson,
  isForgotten,
  KIND_LABELS,
  lisbonDayOf,
  lisbonDayStart,
  lisbonShort,
  lisbonTimeOf,
  lisbonToUtc,
  nextDay,
  nextState,
  stateAfter,
  summarizeDays,
} from "./timeclock-rules";

type Tx = Prisma.TransactionClient;
type Db = PrismaService | Tx;

export interface ClockViewer {
  userId: string;
  role: Role;
}

export const CLOCK_MODULE = "ponto";
export const CLOCK_ENTITY = "TIMECLOCK_CORRECTION";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const PERSON = { select: { id: true, name: true } } as const;
const PEOPLE_SELECT = { id: true, managerId: true, role: true, active: true } as const;
const CORRECTION_INCLUDE = { user: PERSON, requestedBy: PERSON, decidedBy: PERSON, replacesEntry: true } as const;
type CorrectionRow = Prisma.TimeClockCorrectionGetPayload<{ include: typeof CORRECTION_INCLUDE }>;

/** Mais recentes primeiro. */
const BY_CREATED: KeyField[] = [
  { field: "createdAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

/** Os registos que contam: os que nenhuma correção aprovada substituiu. */
const EFFECTIVE: Prisma.TimeClockEntryWhereInput = { corrections: { none: { status: "APPROVED" } } };

export const DEFAULT_CLOCK_POLICY = { maxShiftHours: 16, correctionMaxDays: 31 as number | null };

export async function readClockPolicy(db: Db) {
  const row = await db.timeClockPolicy.findUnique({ where: { id: "default" } });
  return row ? { maxShiftHours: row.maxShiftHours, correctionMaxDays: row.correctionMaxDays } : { ...DEFAULT_CLOCK_POLICY };
}

/** O primeiro e o último dia de um mês AAAA-MM. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  return { from: `${month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}

const WEEKDAYS = ["", "segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];
const hm = (minutes: number | null) => (minutes === null ? null : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`);
const BY_NAME: KeyField[] = [
  { field: "name", dir: "asc", kind: "string" },
  { field: "id", dir: "asc", kind: "string" },
];

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const minusDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/**
 * O ponto (Fase 10e1, docs/plano-fase-10-modulos-adicionais.md): os registos de cada pessoa, as saídas esquecidas e as
 * correções.
 *
 * - A hora é sempre a do servidor. Os registos nunca se alteram nem se apagam (trigger na base de dados): uma
 *   correção aprovada cria outro e substitui o antigo.
 * - Cada pessoa vê os seus; quem está acima na hierarquia vê os da equipa; a área restrita `timeclock` vê os de todos.
 *   O Administrador não vê só por ser Administrador (privacidade acima do papel).
 * - Decide as correções quem está acima e quem tem a área; nunca o próprio.
 * - Cada escrita fecha a linha da pessoa (`FOR UPDATE`): dois toques ou duas correções ao mesmo tempo passam um de
 *   cada vez.
 */
@Injectable()
export class TimeClockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly scopes: ScopesService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly schedules: TimeClockSchedulesService,
    jobs: JobsService,
  ) {
    jobs.handle("timeclock.close-forgotten", () => this.closeForgotten());
  }

  /** A área restrita do ponto (o Administrador só se a tiver). */
  manages(viewer: ClockViewer): boolean {
    return this.permissions.canWrite(viewer.role, "timeclock");
  }

  private areaRoles(): Role[] {
    return this.permissions.rolesFor("timeclock");
  }

  private people(db: Db = this.prisma): Promise<ClockPerson[]> {
    return db.user.findMany({ select: PEOPLE_SELECT });
  }

  /** Vê o ponto desta pessoa? A própria, quem está acima dela e a área. */
  async canSeeUser(viewer: ClockViewer, userId: string): Promise<boolean> {
    if (userId === viewer.userId || this.manages(viewer)) return true;
    return (await this.scopes.team(viewer.userId)).includes(userId);
  }

  /** As pessoas de um âmbito: as minhas, as da minha equipa, ou todas (`null`, só a área). */
  private async usersOf(viewer: ClockViewer, scope: ClockScope): Promise<string[] | null> {
    if (scope === "mine") return [viewer.userId];
    if (scope === "team") return this.scopes.team(viewer.userId);
    if (!this.manages(viewer)) throw new ForbiddenException("Só a gestão do ponto vê os registos de todos");
    return null;
  }

  /** Fecha a linha da pessoa: as escritas do ponto da mesma pessoa passam uma de cada vez. */
  private async lockUser(tx: Tx, userId: string) {
    const rows = await tx.$queryRaw<Array<{ id: string; name: string; active: boolean }>>`SELECT "id", "name", "active" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    if (!rows.length) throw new NotFoundException("Pessoa não encontrada");
    return rows[0];
  }

  /** Todos os registos que contam de uma pessoa, pela ordem. */
  private async marks(db: Db, userId: string): Promise<ClockMark[]> {
    return db.timeClockEntry.findMany({ where: { userId, ...EFFECTIVE }, orderBy: [{ at: "asc" }, { id: "asc" }], select: { id: true, kind: true, at: true } });
  }

  /** Os registos depois da última saída (o turno aberto, se houver): começam sempre fora. */
  private async openTail(db: Db, userId: string): Promise<ClockMark[]> {
    const lastOff = await db.timeClockEntry.findFirst({
      where: { userId, ...EFFECTIVE, kind: { in: ["OUT", "MISSING_OUT"] } },
      orderBy: [{ at: "desc" }, { id: "desc" }],
      select: { at: true },
    });
    return db.timeClockEntry.findMany({
      where: { userId, ...EFFECTIVE, ...(lastOff ? { at: { gt: lastOff.at } } : {}) },
      orderBy: [{ at: "asc" }, { id: "asc" }],
      select: { id: true, kind: true, at: true },
    });
  }

  /** A hora da marca de um turno esquecido: o fim do tempo máximo, ou logo a seguir ao último registo do turno. */
  private missingOutAt(tail: ClockMark[], shiftStart: Date, maxShiftHours: number): Date {
    const limit = shiftStart.getTime() + maxShiftHours * HOUR;
    const afterLast = Math.floor(tail[tail.length - 1].at.getTime() / MINUTE) * MINUTE + MINUTE;
    return new Date(Math.max(limit, afterLast));
  }

  // ------------------------------------------------------------------------------------------------- o próprio

  async status(viewer: Pick<ClockViewer, "userId">) {
    const policy = await readClockPolicy(this.prisma);
    const now = new Date();
    const tail = await this.openTail(this.prisma, viewer.userId);
    const { state, since, shiftStart } = stateAfter(tail);
    const today = lisbonDayOf(now);
    const day = (await this.daysOf(this.prisma, viewer.userId, today, today, policy.maxShiftHours, now)).summaries[0];
    const forgotten = state !== "OFF" && isForgotten(shiftStart, now, policy.maxShiftHours);
    const people = await this.people();
    return {
      state,
      since,
      shiftStart,
      forgotten,
      today: { day: today, workedMinutes: day?.workedMinutes ?? 0, breakMinutes: day?.breakMinutes ?? 0 },
      // Num turno esquecido só se pode entrar (marca a saída por registar e abre outro).
      allowed: forgotten ? (["IN"] as PunchKind[]) : (allowedNext(state) as PunchKind[]),
      hasDeciders: clockDeciders(people, viewer.userId, this.areaRoles()).length > 0,
      policy,
    };
  }

  /** Regista com a hora do servidor. */
  async punch(viewer: ClockViewer, kind: PunchKind) {
    await this.record(viewer.userId, kind, { source: "WEB" });
    return this.status(viewer);
  }

  /**
   * Regista `kind` para a pessoa, com a hora do servidor: na aplicação (`WEB`) ou num quiosque com o PIN (`KIOSK`,
   * Fase 10e3). Quem registou é sempre a própria pessoa. Devolve a hora do registo.
   */
  async record(userId: string, kind: PunchKind, origin: { source: "WEB" } | { source: "KIOSK"; kioskId: string }): Promise<Date> {
    return lockedTransaction(this.prisma, async (tx) => {
      const person = await this.lockUser(tx, userId);
      if (!person.active) throw new BadRequestException(`${person.name} está desativado`);
      const policy = await readClockPolicy(tx);
      const now = new Date();
      const tail = await this.openTail(tx, userId);
      const { state, shiftStart } = stateAfter(tail);
      const added: ClockMark[] = [];
      if (state !== "OFF" && isForgotten(shiftStart, now, policy.maxShiftHours)) {
        if (kind !== "IN") throw new BadRequestException(`O turno de ${lisbonShort(shiftStart!)} ficou sem saída: pede uma correção`);
        added.push({ id: "falta", kind: "MISSING_OUT", at: this.missingOutAt(tail, shiftStart!, policy.maxShiftHours) });
      } else if (!nextState(state, kind)) {
        throw new ConflictException(this.punchProblem(state, kind, tail));
      }
      const problem = checkSequence([...tail, ...added, { id: "novo", kind, at: now }], policy.maxShiftHours);
      if (problem) throw new ConflictException(problem.message);
      for (const m of added) await tx.timeClockEntry.create({ data: { userId, kind: m.kind, at: m.at, source: "SYSTEM" } });
      const kioskId = origin.source === "KIOSK" ? origin.kioskId : null;
      await tx.timeClockEntry.create({ data: { userId, kind, at: now, source: origin.source, kioskId, createdById: userId } });
      return now;
    });
  }

  private punchProblem(state: string, kind: PunchKind, tail: ClockMark[]): string {
    const last = tail[tail.length - 1];
    if (state === "OFF") return kind === "BREAK_END" || kind === "BREAK_START" ? "Não tens uma entrada aberta: regista primeiro a entrada" : "Não tens uma entrada aberta";
    if (kind === "IN") return `Já tens uma entrada às ${lisbonShort(tail.find((m) => m.kind === "IN")?.at ?? last.at)}`;
    if (state === "BREAK") return `Estás em pausa desde ${lisbonShort(last.at)}: regista primeiro o regresso`;
    return "Não estás em pausa";
  }

  // ------------------------------------------------------------------------------------------------- os dias

  /**
   * Os dias de uma pessoa entre `from` e `to` (dias de Lisboa, o dia da entrada de cada turno). Lê os registos desde o
   * início de `from` até ao fim de `to` mais o turno máximo (as saídas dos turnos que começam no último dia), e deita
   * fora os do turno que começou antes de `from`.
   */
  private async daysOf(db: Db, userId: string, from: string, to: string, maxShiftHours: number, now: Date) {
    const start = lisbonDayStart(from);
    const end = new Date(lisbonDayStart(nextDay(to)).getTime() + (maxShiftHours + 1) * HOUR);
    const all = await db.timeClockEntry.findMany({
      where: { userId, at: { gte: start, lt: end } },
      orderBy: [{ at: "asc" }, { id: "asc" }],
      include: {
        createdBy: PERSON,
        kiosk: { select: { id: true, name: true } },
        corrections: { where: { status: { in: ["PENDING", "APPROVED"] } }, select: { id: true, status: true, reason: true } },
      },
    });
    const effective = all.filter((e) => !e.corrections.some((c) => c.status === "APPROVED"));
    const firstIn = effective.findIndex((e) => e.kind === "IN");
    const marks = firstIn < 0 ? [] : effective.slice(firstIn);
    const summaries = summarizeDays(marks, now).filter((d) => d.day >= from && d.day <= to);
    return { all, summaries };
  }

  async days(viewer: ClockViewer, q: ClockDaysQueryDto) {
    const userId = q.userId ?? viewer.userId;
    if (q.to < q.from) throw new BadRequestException("O último dia não pode ser antes do primeiro");
    if (daysBetween(q.from, q.to) >= CLOCK_DAYS_MAX) throw new BadRequestException(`No máximo ${CLOCK_DAYS_MAX} dias de cada vez`);
    if (!lisbonToUtc(q.from, "12:00") || !lisbonToUtc(q.to, "12:00")) throw new BadRequestException("A data não existe");
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true } });
    if (!user || !(await this.canSeeUser(viewer, userId))) throw new NotFoundException("Pessoa não encontrada");
    const built = await this.buildDays(viewer, userId, q.from, q.to);
    await this.recordView(viewer, userId, q.from, q.to);
    const people = await this.people();
    return {
      user,
      from: q.from,
      to: q.to,
      ...built,
      canRequest: userId === viewer.userId,
      canCorrect: canDecideClock(people, userId, { id: viewer.userId, role: viewer.role }, this.areaRoles()),
    };
  }

  /**
   * Os dias de uma pessoa (sem verificar quem lê nem registar a leitura): os registos de cada dia (os substituídos
   * também, riscados) e, desde a Fase 10e2, o horário, o previsto, o saldo e as ocorrências de cada dia.
   */
  private async buildDays(viewer: ClockViewer, userId: string, from: string, to: string) {
    const policy = await readClockPolicy(this.prisma);
    const now = new Date();
    const today = lisbonDayOf(now);
    const { all, summaries } = await this.daysOf(this.prisma, userId, from, to, policy.maxShiftHours, now);
    const ctx = await this.schedules.planContext(this.prisma, viewer, [userId], from, to);
    const assignments = ctx.assignments.get(userId)!;
    const planned = planDays({ from, to, today, assignments, holidays: ctx.holidays, leave: ctx.leave.get(userId)!, summaries });
    const pending = await this.prisma.timeClockCorrection.findMany({
      where: { userId, status: "PENDING" },
      select: { id: true, replacesEntryId: true, newAt: true },
    });
    const byId = new Map(all.map((e) => [e.id, e]));
    const entryView = (e: (typeof all)[number]) => {
      const approved = e.corrections.find((c) => c.status === "APPROVED");
      const open = e.corrections.find((c) => c.status === "PENDING");
      return {
        id: e.id,
        kind: e.kind,
        at: e.at,
        source: e.source,
        createdBy: e.createdBy,
        kiosk: e.kiosk,
        replacedByCorrectionId: approved?.id ?? null,
        pendingCorrectionId: open?.id ?? null,
      };
    };
    const days = planned.map((p) => {
      const d = p.summary;
      const ids = new Set(d?.entryIds ?? []);
      // Os substituídos mostram-se no dia em que estavam (riscados).
      const replaced = all.filter((e) => !ids.has(e.id) && e.corrections.some((c) => c.status === "APPROVED") && lisbonDayOf(e.at) === p.day);
      const entries = [...(d?.entryIds ?? []).map((id) => byId.get(id)!), ...replaced].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
      const pendingHere = pending.filter((x) => (x.replacesEntryId && ids.has(x.replacesEntryId)) || (x.newAt && lisbonDayOf(x.newAt) === p.day)).length;
      return {
        day: p.day,
        firstIn: d?.firstIn ?? null,
        lastOut: d?.lastOut ?? null,
        workedMinutes: p.workedMinutes,
        breakMinutes: d?.breakMinutes ?? 0,
        shifts: d?.shifts ?? 0,
        open: d?.open ?? false,
        missingOut: d?.missingOut ?? false,
        pendingCorrections: pendingHere,
        entries: entries.map(entryView),
        schedule: p.schedule,
        expectedMinutes: p.expectedMinutes,
        balanceMinutes: p.balanceMinutes,
        occurrences: p.occurrences,
      };
    });
    const totals = planTotals(planned);
    const current = scheduleOn(assignments, today < to ? today : to);
    return {
      days,
      totalWorkedMinutes: totals.workedMinutes,
      totalExpectedMinutes: totals.expectedMinutes,
      totalBalanceMinutes: totals.balanceMinutes,
      noRecordDays: totals.noRecordDays,
      missingOutDays: totals.missingOutDays,
      schedule: current ? { id: current.id, name: current.name, kind: current.kind } : null,
      pendingCorrections: pending.length,
    };
  }

  /** Ver o ponto de outra pessoa fica na auditoria: no máximo uma vez por dia, por quem vê e pessoa vista. */
  private async recordView(viewer: ClockViewer, userId: string, from: string, to: string) {
    if (userId === viewer.userId) return;
    const already = await this.prisma.auditEvent.count({
      where: { actorId: viewer.userId, action: "timeclock.viewed", targetId: userId, createdAt: { gte: lisbonDayStart(lisbonDayOf(new Date())) } },
    });
    if (already) return;
    await this.audit.record({ action: "timeclock.viewed", actorId: viewer.userId, targetType: "user", targetId: userId, metadata: { from, to } });
  }

  /** As pessoas cujo ponto quem lê pode ver (a própria primeiro). */
  async visiblePeople(viewer: ClockViewer) {
    const ids = this.manages(viewer) ? null : [viewer.userId, ...(await this.scopes.team(viewer.userId))];
    const rows = await this.prisma.user.findMany({
      where: ids ? { id: { in: ids } } : {},
      select: { id: true, name: true, active: true },
      orderBy: [{ active: "desc" }, { name: "asc" }],
    });
    return rows.sort((a, b) => Number(b.id === viewer.userId) - Number(a.id === viewer.userId));
  }

  // ------------------------------------------------------------------------------------------------- o mapa (10e2)

  /** As pessoas que quem lê pode ver no mapa (`null` = todas, com a área). */
  private async visibleIds(viewer: ClockViewer): Promise<string[] | null> {
    return this.manages(viewer) ? null : [viewer.userId, ...(await this.scopes.team(viewer.userId))];
  }

  private async summaryRows(viewer: ClockViewer, users: Array<{ id: string; name: string; active: boolean }>, month: string) {
    const { from, to } = monthRange(month);
    const rows = [];
    for (const u of users) {
      const b = await this.buildDays(viewer, u.id, from, to);
      rows.push({
        user: u,
        schedule: b.schedule,
        expectedMinutes: b.totalExpectedMinutes,
        workedMinutes: b.totalWorkedMinutes,
        balanceMinutes: b.totalBalanceMinutes,
        noRecordDays: b.noRecordDays,
        missingOutDays: b.missingOutDays,
        pendingCorrections: b.pendingCorrections,
      });
    }
    return rows;
  }

  /** O resumo de um mês: uma linha por pessoa visível (paginado, com pesquisa pelo nome). */
  async summary(viewer: ClockViewer, q: ClockSummaryQueryDto) {
    const ids = await this.visibleIds(viewer);
    const parts: Prisma.UserWhereInput[] = [];
    if (ids) parts.push({ id: { in: ids } });
    if (q.search) parts.push({ name: { contains: q.search, mode: "insensitive" } });
    const page = await readPage(BY_NAME, q, (after, take) =>
      this.prisma.user.findMany({ where: { AND: after ? [...parts, after] : parts }, orderBy: orderByKey(BY_NAME), take, select: { id: true, name: true, active: true } }),
    );
    const items = await this.summaryRows(viewer, page.items, q.month);
    if (page.items.some((u) => u.id !== viewer.userId)) await this.recordSummaryView(viewer, q.month);
    return { month: q.month, items, nextCursor: page.nextCursor };
  }

  /** Ler o resumo do mês fica na auditoria: no máximo uma vez por dia, por quem lê e por mês. */
  private async recordSummaryView(viewer: ClockViewer, month: string) {
    const already = await this.prisma.auditEvent.count({
      where: { actorId: viewer.userId, action: "timeclock.summary_viewed", targetId: month, createdAt: { gte: lisbonDayStart(lisbonDayOf(new Date())) } },
    });
    if (already) return;
    await this.audit.record({ action: "timeclock.summary_viewed", actorId: viewer.userId, targetType: "timeclock_month", targetId: month, metadata: { month } });
  }

  /** O mapa de uma pessoa num mês, em CSV (um dia por linha). Exportar o de outra pessoa fica na auditoria. */
  async mapCsv(viewer: ClockViewer, q: ClockMapQueryDto) {
    const userId = q.userId ?? viewer.userId;
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true } });
    if (!user || !(await this.canSeeUser(viewer, userId))) throw new NotFoundException("Pessoa não encontrada");
    const { from, to } = monthRange(q.month);
    const b = await this.buildDays(viewer, userId, from, to);
    const time = (d: Date | null, day: string) => (!d ? null : lisbonDayOf(d) === day ? lisbonTimeOf(d) : lisbonShort(d));
    const rows = b.days.map((d) => [
      d.day,
      WEEKDAYS[weekdayOf(d.day)],
      d.schedule?.name ?? null,
      time(d.firstIn, d.day),
      d.open ? "em curso" : time(d.lastOut, d.day),
      hm(d.breakMinutes),
      hm(d.workedMinutes),
      hm(d.expectedMinutes),
      d.balanceMinutes,
      d.occurrences.map(occurrenceText).join(", ") || null,
    ]);
    rows.push(["Total", null, null, null, null, null, hm(b.totalWorkedMinutes), hm(b.totalExpectedMinutes), b.totalBalanceMinutes, null]);
    if (userId !== viewer.userId) {
      await this.audit.record({ action: "timeclock.exported", actorId: viewer.userId, targetType: "user", targetId: userId, metadata: { month: q.month } });
    }
    const header = ["Dia", "Dia da semana", "Horário", "Entrada", "Saída", "Pausas (h:mm)", "Trabalhado (h:mm)", "Previsto (h:mm)", "Saldo (min)", "Ocorrências"];
    return { filename: `ponto-${q.month}-${user.name.normalize("NFD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase()}.csv`, csv: toCsv(header, rows) };
  }

  /** O resumo do mês de todas as pessoas visíveis, em CSV. Fica na auditoria (com o número de pessoas). */
  async summaryCsv(viewer: ClockViewer, q: ClockMonthQueryDto) {
    const ids = await this.visibleIds(viewer);
    const users = await this.prisma.user.findMany({ where: ids ? { id: { in: ids } } : {}, orderBy: orderByKey(BY_NAME), select: { id: true, name: true, active: true } });
    const items = await this.summaryRows(viewer, users, q.month);
    if (users.some((u) => u.id !== viewer.userId)) {
      await this.audit.record({ action: "timeclock.exported", actorId: viewer.userId, targetType: "timeclock_month", targetId: q.month, metadata: { month: q.month, people: users.length } });
    }
    const header = ["Pessoa", "Horário", "Previsto (h:mm)", "Trabalhado (h:mm)", "Saldo (min)", "Dias sem registo", "Saídas por registar", "Correções pendentes"];
    const rows = items.map((r) => [r.user.name, r.schedule?.name ?? null, hm(r.expectedMinutes), hm(r.workedMinutes), r.balanceMinutes, r.noRecordDays, r.missingOutDays, r.pendingCorrections]);
    return { filename: `ponto-resumo-${q.month}.csv`, csv: toCsv(header, rows) };
  }

  // ------------------------------------------------------------------------------------------------- correções

  async listCorrections(viewer: ClockViewer, q: QueryCorrectionsDto) {
    let users = await this.usersOf(viewer, q.scope ?? "mine");
    if (q.userId) users = users ? users.filter((id) => id === q.userId) : [q.userId];
    const parts: Prisma.TimeClockCorrectionWhereInput[] = [];
    if (users) parts.push({ userId: { in: users } });
    if (q.status) parts.push({ status: q.status });
    const page = await readPage(BY_CREATED, q, (after, take) =>
      this.prisma.timeClockCorrection.findMany({
        where: { AND: after ? [...parts, after] : parts },
        orderBy: orderByKey(BY_CREATED),
        take,
        include: CORRECTION_INCLUDE,
      }),
    );
    return { items: await this.views(viewer, page.items), nextCursor: page.nextCursor };
  }

  /** As pendentes que quem lê pode decidir (as mais antigas primeiro). */
  async toDecide(viewer: ClockViewer) {
    const users = this.manages(viewer) ? null : await this.scopes.team(viewer.userId);
    const rows = await this.prisma.timeClockCorrection.findMany({
      where: { status: "PENDING", userId: users ? { in: users } : { not: viewer.userId } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 200,
      include: CORRECTION_INCLUDE,
    });
    return (await this.views(viewer, rows)).filter((v) => v.canDecide);
  }

  async findCorrection(viewer: ClockViewer, id: string) {
    const row = await this.prisma.timeClockCorrection.findUnique({ where: { id }, include: CORRECTION_INCLUDE });
    if (!row || !(await this.canSeeUser(viewer, row.userId))) throw new NotFoundException("Correção não encontrada");
    return (await this.views(viewer, [row]))[0];
  }

  private async views(viewer: ClockViewer, rows: CorrectionRow[]) {
    if (!rows.length) return [];
    const people = await this.people();
    const areaRoles = this.areaRoles();
    return rows.map((r) => ({
      id: r.id,
      user: r.user,
      form: r.replacesEntryId ? (r.newKind ? "CHANGE" : "REMOVE") : "ADD",
      replacesEntry: r.replacesEntry ? { id: r.replacesEntry.id, kind: r.replacesEntry.kind, at: r.replacesEntry.at } : null,
      newKind: r.newKind,
      newAt: r.newAt,
      day: lisbonDayOf(r.newAt ?? r.replacesEntry!.at),
      reason: r.reason,
      status: r.status,
      requestedBy: r.requestedBy,
      decidedBy: r.decidedBy,
      decidedAt: r.decidedAt,
      decisionNote: r.decisionNote,
      cancelledAt: r.cancelledAt,
      createdAt: r.createdAt,
      canDecide: r.status === "PENDING" && canDecideClock(people, r.userId, { id: viewer.userId, role: viewer.role }, areaRoles),
      canCancel: r.status === "PENDING" && r.requestedById === viewer.userId,
    }));
  }

  /** Valida a forma e a hora nova (Lisboa); devolve a correção pronta a aplicar. */
  private shapeOf(dto: CreateCorrectionDto, now: Date) {
    if (!dto.replacesEntryId && !dto.kind) throw new BadRequestException("Escolhe o registo a corrigir ou o que acrescentar");
    if (!dto.kind && (dto.day !== undefined || dto.time !== undefined)) throw new BadRequestException("Indica o tipo do registo");
    let newAt: Date | null = null;
    if (dto.kind) {
      const at = lisbonToUtc(dto.day!, dto.time!);
      if (at === null) throw new BadRequestException("A data não existe");
      if (at === "gap") throw new BadRequestException(`As ${dto.time} não existem nesse dia (mudança da hora)`);
      if (at.getTime() > now.getTime()) throw new BadRequestException("Não se regista uma hora que ainda não chegou");
      newAt = at;
    }
    return { replacesEntryId: dto.replacesEntryId ?? null, newKind: (dto.kind ?? null) as TimeClockKind | null, newAt };
  }

  /** O registo a substituir: da pessoa, ainda a contar, sem outra correção pendente. */
  private async replaceable(tx: Tx, userId: string, entryId: string, newKind: TimeClockKind | null, exceptCorrectionId?: string) {
    const entry = await tx.timeClockEntry.findUnique({ where: { id: entryId }, include: { corrections: { where: { status: { in: ["PENDING", "APPROVED"] } } } } });
    if (!entry || entry.userId !== userId) throw new NotFoundException("Registo não encontrado");
    if (entry.corrections.some((c) => c.status === "APPROVED")) throw new BadRequestException("Este registo já foi corrigido");
    if (entry.corrections.some((c) => c.status === "PENDING" && c.id !== exceptCorrectionId)) throw new ConflictException("Já há uma correção pendente deste registo");
    if (entry.kind === "MISSING_OUT" && newKind !== "OUT") throw new BadRequestException("Uma saída por registar só se corrige com a hora da saída");
    return entry;
  }

  /** A sequência que ficaria tem de ser válida. */
  private async assertSequence(tx: Tx, userId: string, shape: { replacesEntryId: string | null; newKind: TimeClockKind | null; newAt: Date | null }) {
    const policy = await readClockPolicy(tx);
    const problem = checkSequence(applyCorrection(await this.marks(tx, userId), shape), policy.maxShiftHours);
    if (problem) throw new BadRequestException(`A correção deixaria o ponto inválido: ${problem.message}`);
    return policy;
  }

  async createCorrection(viewer: ClockViewer, dto: CreateCorrectionDto) {
    const userId = dto.userId ?? viewer.userId;
    const forOther = userId !== viewer.userId;
    const now = new Date();
    const shape = this.shapeOf(dto, now);
    const row = await lockedTransaction(this.prisma, async (tx) => {
      await this.lockUser(tx, userId);
      const people = await this.people(tx);
      // Em nome de outra pessoa só quem decide as correções dela (para os outros, a pessoa não existe).
      if (forOther && !canDecideClock(people, userId, { id: viewer.userId, role: viewer.role }, this.areaRoles())) throw new NotFoundException("Pessoa não encontrada");
      const entry = shape.replacesEntryId ? await this.replaceable(tx, userId, shape.replacesEntryId, shape.newKind) : null;
      // O limite de dias primeiro (vale para a hora nova e para o registo corrigido); depois a sequência.
      const policy = await readClockPolicy(tx);
      if (!forOther && policy.correctionMaxDays !== null) {
        const earliest = minusDays(lisbonDayOf(now), policy.correctionMaxDays);
        const touched = [shape.newAt, entry?.at].filter((d): d is Date => !!d);
        if (touched.some((d) => lisbonDayOf(d) < earliest)) {
          throw new BadRequestException(`Só pedes correções dos últimos ${policy.correctionMaxDays} dias: fala com o teu responsável`);
        }
      }
      await this.assertSequence(tx, userId, shape);
      const created = await tx.timeClockCorrection.create({
        data: {
          userId,
          replacesEntryId: shape.replacesEntryId,
          newKind: shape.newKind,
          newAt: shape.newAt,
          reason: dto.reason,
          status: forOther ? "APPROVED" : "PENDING",
          requestedById: viewer.userId,
          decidedById: forOther ? viewer.userId : null,
          decidedAt: forOther ? now : null,
        },
        include: CORRECTION_INCLUDE,
      });
      if (forOther) await this.apply(tx, created, viewer.userId);
      return { created, people };
    });
    const { created, people } = row;
    if (forOther) {
      await this.notify("TIMECLOCK_CORRECTION_DECIDED", [userId], created.id, "O teu ponto foi corrigido", `${this.describe(created)}, por ${created.requestedBy.name}: ${created.reason}`, viewer.userId);
      await this.recordApplied(viewer, created, "direct");
    } else {
      await this.notify("TIMECLOCK_CORRECTION_REQUESTED", clockNotifyTargets(people, userId, this.areaRoles()), created.id, `Correção do ponto: ${created.user.name}`, `${this.describe(created)}: ${created.reason}`, viewer.userId);
    }
    return this.findCorrection(viewer, created.id);
  }

  /** Cria o registo novo (se houver): o substituído passa a não contar porque a correção está aprovada. */
  private async apply(tx: Tx, c: { id: string; userId: string; newKind: TimeClockKind | null; newAt: Date | null }, actorId: string) {
    if (c.newKind && c.newAt) await tx.timeClockEntry.create({ data: { userId: c.userId, kind: c.newKind, at: c.newAt, source: "CORRECTION", correctionId: c.id, createdById: actorId } });
  }

  private recordApplied(viewer: ClockViewer, c: CorrectionRow, mode: "approved" | "direct") {
    return this.audit.record({
      action: "timeclock.correction_applied",
      actorId: viewer.userId,
      targetType: "timeclock_correction",
      targetId: c.id,
      metadata: { userId: c.userId, mode, form: c.replacesEntryId ? (c.newKind ? "CHANGE" : "REMOVE") : "ADD" },
    });
  }

  /** «Saída às 18:02 de 05/03 (era 17:30)». */
  private describe(c: { newKind: TimeClockKind | null; newAt: Date | null; replacesEntry: { kind: TimeClockKind; at: Date } | null }) {
    if (c.newKind && c.newAt) {
      const was = c.replacesEntry ? ` (era ${KIND_LABELS[c.replacesEntry.kind].toLowerCase()} ${lisbonShort(c.replacesEntry.at)})` : "";
      return `${KIND_LABELS[c.newKind]} ${lisbonShort(c.newAt)}${was}`;
    }
    return `Tirar ${KIND_LABELS[c.replacesEntry!.kind].toLowerCase()} ${lisbonShort(c.replacesEntry!.at)}`;
  }

  /** Fecha a pessoa e a correção; 404 se quem lê não a vê. */
  private async lockCorrection(tx: Tx, viewer: ClockViewer, id: string) {
    const found = await tx.timeClockCorrection.findUnique({ where: { id }, select: { userId: true } });
    if (!found || !(await this.canSeeUser(viewer, found.userId))) throw new NotFoundException("Correção não encontrada");
    await this.lockUser(tx, found.userId);
    return tx.timeClockCorrection.findUniqueOrThrow({ where: { id }, include: CORRECTION_INCLUDE });
  }

  async decide(viewer: ClockViewer, id: string, decision: "APPROVED" | "REJECTED", note: string | null | undefined) {
    if (decision === "REJECTED" && !note) throw new BadRequestException("Indica o motivo da recusa");
    const row = await lockedTransaction(this.prisma, async (tx) => {
      const c = await this.lockCorrection(tx, viewer, id);
      if (c.status !== "PENDING") throw new BadRequestException("Esta correção já não está pendente");
      if (!canDecideClock(await this.people(tx), c.userId, { id: viewer.userId, role: viewer.role }, this.areaRoles())) {
        throw new ForbiddenException(c.userId === viewer.userId ? "Não podes decidir as tuas próprias correções" : `Só quem está acima de ${c.user.name} na hierarquia (ou a gestão do ponto) decide esta correção`);
      }
      if (decision === "APPROVED") {
        // Entretanto o ponto pode ter mudado: volta a validar.
        if (c.replacesEntryId) await this.replaceable(tx, c.userId, c.replacesEntryId, c.newKind, c.id);
        await this.assertSequence(tx, c.userId, { replacesEntryId: c.replacesEntryId, newKind: c.newKind, newAt: c.newAt });
      }
      const updated = await tx.timeClockCorrection.update({
        where: { id },
        data: { status: decision, decidedById: viewer.userId, decidedAt: new Date(), decisionNote: note ?? null },
        include: CORRECTION_INCLUDE,
      });
      if (decision === "APPROVED") await this.apply(tx, updated, viewer.userId);
      return updated;
    });
    const what = decision === "APPROVED" ? "aprovada" : "recusada";
    await this.notify("TIMECLOCK_CORRECTION_DECIDED", [row.userId], row.id, `Correção do ponto ${what}`, `${this.describe(row)}, ${what} por ${row.decidedBy?.name ?? "—"}${row.decisionNote ? `: ${row.decisionNote}` : ""}`, viewer.userId);
    if (decision === "APPROVED") await this.recordApplied(viewer, row, "approved");
    return this.findCorrection(viewer, id);
  }

  async cancel(viewer: ClockViewer, id: string) {
    await lockedTransaction(this.prisma, async (tx) => {
      const c = await this.lockCorrection(tx, viewer, id);
      if (c.status !== "PENDING") throw new BadRequestException("Esta correção já não está pendente");
      if (c.requestedById !== viewer.userId) throw new ForbiddenException("Só quem pediu cancela a correção");
      await tx.timeClockCorrection.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date() } });
    });
    return this.findCorrection(viewer, id);
  }

  // ------------------------------------------------------------------------------------------------- tarefa agendada

  /** Marca a saída por registar nos turnos abertos há mais do que o máximo (nunca inventa a hora da saída). */
  async closeForgotten(now = new Date()) {
    const policy = await readClockPolicy(this.prisma);
    // O último registo que conta de cada pessoa; só interessam os que deixam um turno aberto.
    const lasts = await this.prisma.$queryRaw<Array<{ userId: string; kind: TimeClockKind }>>`
      SELECT DISTINCT ON (e."userId") e."userId", e."kind"
      FROM "TimeClockEntry" e
      WHERE NOT EXISTS (SELECT 1 FROM "TimeClockCorrection" c WHERE c."replacesEntryId" = e."id" AND c."status" = 'APPROVED')
      ORDER BY e."userId", e."at" DESC, e."id" DESC`;
    const open = lasts.filter((l) => l.kind !== "OUT" && l.kind !== "MISSING_OUT").map((l) => l.userId);
    const marked: Array<{ userId: string; shiftStart: Date }> = [];
    for (const userId of open) {
      const done = await lockedTransaction(this.prisma, async (tx) => {
        await this.lockUser(tx, userId);
        const tail = await this.openTail(tx, userId);
        const { state, shiftStart } = stateAfter(tail);
        if (state === "OFF" || !isForgotten(shiftStart, now, policy.maxShiftHours)) return null;
        const at = this.missingOutAt(tail, shiftStart!, policy.maxShiftHours);
        if (at.getTime() > now.getTime()) return null;
        await tx.timeClockEntry.create({ data: { userId, kind: "MISSING_OUT", at, source: "SYSTEM" } });
        return shiftStart!;
      });
      if (done) marked.push({ userId, shiftStart: done });
    }
    for (const m of marked) {
      await this.notifications.notify({
        userIds: [m.userId],
        type: "TIMECLOCK_MISSING_OUT",
        title: "Saída por registar",
        body: `O turno que começou a ${lisbonShort(m.shiftStart)} ficou sem saída: pede uma correção com a hora a que saíste`,
        link: `/ponto?dia=${lisbonDayOf(m.shiftStart)}`,
        entityType: null,
        entityId: null,
        actorId: null,
      });
    }
    if (!marked.length) return { idle: true, summary: "Nada a marcar" };
    return { summary: `${marked.length} ${marked.length === 1 ? "saída por registar" : "saídas por registar"}` };
  }

  // ------------------------------------------------------------------------------------------------- política

  policy() {
    return readClockPolicy(this.prisma);
  }

  async updatePolicy(dto: UpdateClockPolicyDto) {
    const data = { maxShiftHours: dto.maxShiftHours, ...(dto.correctionMaxDays !== undefined ? { correctionMaxDays: dto.correctionMaxDays } : {}) };
    await this.prisma.timeClockPolicy.upsert({ where: { id: "default" }, update: data, create: { id: "default", ...data } });
    return this.policy();
  }

  private notify(type: NotificationType, userIds: string[], correctionId: string, title: string, body: string, actorId: string) {
    return this.notifications.notify({ userIds, type, title, body, link: entityLink(CLOCK_ENTITY, correctionId), entityType: CLOCK_ENTITY, entityId: correctionId, actorId });
  }
}
