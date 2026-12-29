import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { LeaveLedgerKind, Prisma, Role } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { PermissionsService } from "../auth/permissions.service";
import { ScopesService } from "../auth/scopes.service";
import { NotificationsService } from "../notifications/notifications.service";
import { NotificationType, entityLink } from "../notifications/notification-types";
import { lockedTransaction } from "../common/locked-transaction";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { lisbonDay } from "../field-rules/field-rules";
import {
  AdjustLeaveDto,
  CreateLeaveRequestDto,
  GrantLeaveDto,
  LEAVE_CALENDAR_MAX_DAYS,
  LeaveAbsentQueryDto,
  LeaveBalancesQueryDto,
  LeaveCalendarQueryDto,
  LeaveLedgerQueryDto,
  LeaveMapQueryDto,
  LeavePeriodDto,
  LeaveScope,
  QueryLeaveRequestsDto,
} from "./dto/leave.dto";
import { canDecide, countLeaveDays, crowdedDays, dayKey, deciders, notifyTargets, parseDay, PersonLike } from "./leave-rules";
import { toCsv } from "./leave-csv";
import { carryRemaining, expiringBefore, firstYearDays, loadCarry } from "./leave-carry";
import { assertHalfDays, readPolicy } from "./leave-settings.service";

type Tx = Prisma.TransactionClient;
type Db = PrismaService | Tx;

export interface LeaveViewer {
  userId: string;
  role: Role;
}

export const LEAVE_MODULE = "ferias";
export const LEAVE_ENTITY = "LEAVE_REQUEST";

const PERSON = { select: { id: true, name: true } } as const;
const PEOPLE_SELECT = { id: true, managerId: true, role: true, active: true } as const;
const INCLUDE = { user: PERSON, type: true, createdBy: PERSON, decidedBy: PERSON, cancelledBy: PERSON } as const;
type RequestRow = Prisma.LeaveRequestGetPayload<{ include: typeof INCLUDE }>;

/** Mais recentes primeiro (o primeiro dia, depois o id). */
const BY_START: KeyField[] = [
  { field: "startDate", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

const yearRange = (year: number) => ({ gte: new Date(Date.UTC(year, 0, 1)), lte: new Date(Date.UTC(year, 11, 31)) });
const num = (v: Prisma.Decimal | number | null | undefined) => (v === null || v === undefined ? 0 : Number(v));
/** Dia por extenso curto: 05/03/2027. */
const pt = (d: Date) => dayKey(d).split("-").reverse().join("/");
const daysText = (n: number) => `${new Intl.NumberFormat("pt-PT", { maximumFractionDigits: 1 }).format(n)} ${n === 1 ? "dia" : "dias"}`;
const period = (r: { startDate: Date; endDate: Date }) => (dayKey(r.startDate) === dayKey(r.endDate) ? pt(r.startDate) : `${pt(r.startDate)} a ${pt(r.endDate)}`);

/**
 * Férias e ausências (Fase 10d1, docs/plano-fase-10-modulos-adicionais.md): os pedidos, as decisões e os saldos.
 *
 * - Cada pessoa vê e pede as suas; quem tem pessoas abaixo vê as da equipa (a mesma equipa dos âmbitos da 10b);
 *   a gestão das férias (Administrador e área «leave») vê todas e regista em nome de outra pessoa.
 * - Decide quem está acima na hierarquia, e o Administrador; nunca o próprio.
 * - O saldo é um livro de movimentos que nunca se altera (trigger na base de dados).
 * - Cada escrita fecha a linha da pessoa (`FOR UPDATE`): dois pedidos ou duas decisões ao mesmo tempo não passam por
 *   cima do saldo nem das sobreposições.
 */
@Injectable()
export class LeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly scopes: ScopesService,
    private readonly notifications: NotificationsService,
  ) {}

  /** A gestão das férias: vê tudo, regista por outra pessoa, cancela qualquer pedido. */
  manages(viewer: LeaveViewer): boolean {
    return viewer.role === "ADMINISTRADOR" || this.permissions.canWrite(viewer.role, "leave");
  }

  private people(db: Db = this.prisma): Promise<PersonLike[]> {
    return db.user.findMany({ select: PEOPLE_SELECT });
  }

  /** As pessoas de um âmbito: as minhas, as da minha equipa, ou todas (`null`, só a gestão). */
  private async usersOf(viewer: LeaveViewer, scope: LeaveScope): Promise<string[] | null> {
    if (scope === "mine") return [viewer.userId];
    if (scope === "team") return this.scopes.team(viewer.userId);
    if (!this.manages(viewer)) throw new ForbiddenException("Só a gestão das férias vê as ausências de todos");
    return null;
  }

  /** Vê as ausências desta pessoa? A própria, quem está acima dela e a gestão. */
  async canSeeUser(viewer: LeaveViewer, userId: string): Promise<boolean> {
    if (userId === viewer.userId || this.manages(viewer)) return true;
    return (await this.scopes.team(viewer.userId)).includes(userId);
  }

  // ------------------------------------------------------------------------------------------------- ler

  async list(viewer: LeaveViewer, q: QueryLeaveRequestsDto) {
    let users = await this.usersOf(viewer, q.scope ?? "mine");
    if (q.userId) users = users ? users.filter((id) => id === q.userId) : [q.userId];
    const parts: Prisma.LeaveRequestWhereInput[] = [];
    if (users) parts.push({ userId: { in: users } });
    if (q.status) parts.push({ status: q.status });
    if (q.year) parts.push({ startDate: yearRange(q.year) });
    const page = await readPage(BY_START, q, (after, take) =>
      this.prisma.leaveRequest.findMany({
        where: { AND: after ? [...parts, after] : parts },
        orderBy: orderByKey(BY_START),
        take,
        include: INCLUDE,
      }),
    );
    return { items: await this.views(viewer, page.items), nextCursor: page.nextCursor };
  }

  /** Os pendentes que quem lê pode decidir (os mais antigos primeiro). */
  async toDecide(viewer: LeaveViewer) {
    const users = this.manages(viewer) ? null : await this.scopes.team(viewer.userId);
    const rows = await this.prisma.leaveRequest.findMany({
      where: { status: "PENDING", userId: users ? { in: users } : { not: viewer.userId } },
      orderBy: [{ startDate: "asc" }, { id: "asc" }],
      take: 200,
      include: INCLUDE,
    });
    return (await this.views(viewer, rows)).filter((v) => v.canDecide);
  }

  async findOne(viewer: LeaveViewer, id: string) {
    const row = await this.prisma.leaveRequest.findUnique({ where: { id }, include: INCLUDE });
    if (!row || !(await this.canSeeUser(viewer, row.userId))) throw new NotFoundException("Pedido não encontrado");
    return (await this.views(viewer, [row]))[0];
  }

  private async views(viewer: LeaveViewer, rows: RequestRow[]) {
    if (!rows.length) return [];
    const manages = this.manages(viewer);
    const people = await this.people();
    const today = lisbonDay(new Date());
    return rows.map((r) => {
      const own = r.userId === viewer.userId;
      // Tipos reservados (doença): quem vê pela equipa vê só que a pessoa está ausente.
      const hidden = r.type.sensitive && !own && !manages;
      return {
        id: r.id,
        user: r.user,
        type: hidden ? null : { id: r.type.id, name: r.type.name, color: r.type.color, unit: r.type.unit, sensitive: r.type.sensitive, deductsBalance: r.type.deductsBalance },
        startDate: dayKey(r.startDate),
        endDate: dayKey(r.endDate),
        startHalf: r.startHalf,
        endHalf: r.endHalf,
        days: num(r.days),
        status: r.status,
        note: hidden ? null : r.note,
        decisionNote: r.decisionNote,
        createdBy: r.createdBy,
        decidedBy: r.decidedBy,
        decidedAt: r.decidedAt,
        cancelledBy: r.cancelledBy,
        cancelledAt: r.cancelledAt,
        createdAt: r.createdAt,
        canDecide: r.status === "PENDING" && canDecide(people, r.userId, { id: viewer.userId, role: viewer.role }),
        canCancel: this.cancelProblem(r, viewer, manages, today) === null,
      };
    });
  }

  /** Porque não pode cancelar (`null`: pode). */
  private cancelProblem(r: { userId: string; status: string; startDate: Date }, viewer: LeaveViewer, manages: boolean, today: string): string | null {
    if (r.status !== "PENDING" && r.status !== "APPROVED") return "Este pedido já está fechado";
    if (manages) return null;
    if (r.userId !== viewer.userId) return "Só quem pediu ou a gestão das férias cancela um pedido";
    if (r.status === "APPROVED" && dayKey(r.startDate) <= today) return "A ausência já começou: só a gestão das férias a cancela";
    return null;
  }

  // ------------------------------------------------------------------------------------------------- dias e saldo

  /** Valida o período (o tipo ativo, as datas) e devolve-o pronto a contar. */
  private async period(dto: LeavePeriodDto, db: Db = this.prisma) {
    const type = await db.leaveType.findUnique({ where: { id: dto.typeId } });
    if (!type) throw new NotFoundException("Tipo de ausência não encontrado");
    if (!type.active) throw new BadRequestException(`O tipo «${type.name}» está desativado`);
    const start = parseDay(dto.startDate);
    const end = parseDay(dto.endDate);
    if (!start || !end) throw new BadRequestException("A data não existe");
    if (end < start) throw new BadRequestException("O último dia não pode ser antes do primeiro");
    if (start.getUTCFullYear() !== end.getUTCFullYear()) throw new BadRequestException("Um pedido não atravessa o ano: faz um pedido para cada ano");
    const startHalf = dto.startHalf ?? false;
    const endHalf = dto.endHalf ?? false;
    if (startHalf && endHalf && start.getTime() === end.getTime()) throw new BadRequestException("Num só dia, escolhe a manhã ou a tarde (não as duas)");
    return { type, start, end, startHalf, endHalf, year: start.getUTCFullYear() };
  }

  private async countDays(db: Db, p: Awaited<ReturnType<LeaveService["period"]>>) {
    const holidays = await db.holiday.findMany({ where: { date: { gte: p.start, lte: p.end } }, select: { date: true } });
    return countLeaveDays({ start: p.start, end: p.end, unit: p.type.unit, startHalf: p.startHalf, endHalf: p.endHalf, holidays: new Set(holidays.map((h) => dayKey(h.date))) });
  }

  /** O saldo de um ano (a soma dos movimentos), os pendentes que descontam e o disponível. */
  async balanceOf(db: Db, userId: string, year: number, exceptRequestId?: string) {
    const [ledger, pending] = await Promise.all([
      db.leaveLedgerEntry.aggregate({ where: { userId, year }, _sum: { days: true } }),
      db.leaveRequest.aggregate({
        where: { userId, status: "PENDING", startDate: yearRange(year), type: { deductsBalance: true }, ...(exceptRequestId ? { id: { not: exceptRequestId } } : {}) },
        _sum: { days: true },
      }),
    ]);
    const balance = num(ledger._sum.days);
    const pendingDays = num(pending._sum.days);
    return { balance, pending: pendingDays, available: balance - pendingDays };
  }

  /**
   * O disponível para um gozo que começa em `start`: os dias transportados que caducam antes desse dia e ainda estão
   * por gozar não contam (Fase 10d3).
   */
  private async availableFor(db: Db, userId: string, year: number, start: Date, exceptRequestId?: string) {
    const b = await this.balanceOf(db, userId, year, exceptRequestId);
    const expiring = expiringBefore(await loadCarry(db, userId, year, true, exceptRequestId), dayKey(start));
    return { ...b, expiring, availableForPeriod: b.available - expiring.days };
  }

  private async assertBalance(db: Db, userId: string, year: number, days: number, start: Date, exceptRequestId?: string) {
    if ((await readPolicy(db)).allowNegative) return;
    const b = await this.availableFor(db, userId, year, start, exceptRequestId);
    if (days <= b.availableForPeriod) return;
    const lapse = b.expiring.days > 0 ? ` (${daysText(b.expiring.days)} transportados caducam a ${pt(parseDay(b.expiring.on!)!)}, antes deste pedido)` : "";
    throw new BadRequestException(`Não há dias suficientes em ${year}: disponíveis ${daysText(b.availableForPeriod)}, pedidos ${daysText(days)}${lapse}`);
  }

  /** Para o diálogo: os dias do período e o saldo do ano. */
  async preview(viewer: LeaveViewer, dto: LeavePeriodDto) {
    const userId = dto.userId ?? viewer.userId;
    if (userId !== viewer.userId && !this.manages(viewer)) throw new ForbiddenException("Só a gestão das férias regista ausências de outra pessoa");
    const p = await this.period(dto);
    const days = await this.countDays(this.prisma, p);
    const b = await this.availableFor(this.prisma, userId, p.year, p.start);
    return {
      days,
      year: p.year,
      deductsBalance: p.type.deductsBalance,
      requiresApproval: p.type.requiresApproval,
      balance: b.balance,
      pending: b.pending,
      // Os transportados que caducam antes do pedido já não estão disponíveis para ele.
      available: b.availableForPeriod,
      expiring: b.expiring.days > 0 ? b.expiring : null,
      allowNegative: (await readPolicy(this.prisma)).allowNegative,
    };
  }

  // ------------------------------------------------------------------------------------------------- pedir

  /** Fecha a linha da pessoa: as escritas das férias da mesma pessoa passam uma de cada vez (também o fecho do ano). */
  async lockUser(tx: Tx, userId: string) {
    const rows = await tx.$queryRaw<Array<{ id: string; name: string; active: boolean }>>`SELECT "id", "name", "active" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    if (!rows.length) throw new NotFoundException("Utilizador não encontrado");
    return rows[0];
  }

  async create(viewer: LeaveViewer, dto: CreateLeaveRequestDto) {
    const userId = dto.userId ?? viewer.userId;
    const forOther = userId !== viewer.userId;
    if (forOther && !this.manages(viewer)) throw new ForbiddenException("Só a gestão das férias regista ausências de outra pessoa");
    const p = await this.period(dto);
    const out = await lockedTransaction(this.prisma, async (tx) => {
      const person = await this.lockUser(tx, userId);
      if (!person.active) throw new BadRequestException(`${person.name} está desativado`);
      const days = await this.countDays(tx, p);
      if (days <= 0) throw new BadRequestException("Nesse período não há dias úteis");
      const overlap = await tx.leaveRequest.findFirst({
        where: { userId, status: { in: ["PENDING", "APPROVED"] }, startDate: { lte: p.end }, endDate: { gte: p.start } },
        select: { startDate: true, endDate: true },
      });
      if (overlap) throw new ConflictException(`Já há um pedido de ${period(overlap)} que se sobrepõe a este`);
      if (p.type.deductsBalance) await this.assertBalance(tx, userId, p.year, days, p.start);
      const people = await this.people(tx);
      // Fica logo aprovado: o tipo não precisa de aprovação, é a gestão que o regista, ou não há ninguém que decida.
      const auto = !p.type.requiresApproval || forOther || deciders(people, userId).length === 0;
      const now = new Date();
      const row = await tx.leaveRequest.create({
        data: {
          userId,
          typeId: p.type.id,
          startDate: p.start,
          endDate: p.end,
          startHalf: p.startHalf,
          endHalf: p.endHalf,
          days,
          note: dto.note ?? null,
          status: auto ? "APPROVED" : "PENDING",
          decidedAt: auto ? now : null,
          decidedById: auto && forOther ? viewer.userId : null,
          createdById: viewer.userId,
        },
        include: INCLUDE,
      });
      if (auto) await this.post(tx, row.id, "USE", viewer.userId);
      return { row, people };
    });
    const { row, people } = out;
    if (row.status === "PENDING") {
      await this.notify("LEAVE_REQUESTED", notifyTargets(people, userId), row, `Pedido de ausência: ${row.user.name}`, `${this.label(row)} — ${period(row)} (${daysText(num(row.days))})`, viewer.userId);
    } else if (forOther) {
      await this.notify("LEAVE_DECIDED", [userId], row, "Ausência registada em teu nome", `${row.type.name} — ${period(row)} (${daysText(num(row.days))}), por ${row.createdBy.name}`, viewer.userId);
    } else {
      await this.notify("LEAVE_REQUESTED", notifyTargets(people, userId), row, `Ausência registada: ${row.user.name}`, `${this.label(row)} — ${period(row)} (${daysText(num(row.days))})`, viewer.userId);
    }
    return this.findOne(viewer, row.id);
  }

  /** O que se diz a quem está acima: os tipos reservados ficam «Ausência». */
  private label(r: { type: { name: string; sensitive: boolean } }) {
    return r.type.sensitive ? "Ausência" : r.type.name;
  }

  /**
   * O gozo (`USE`) ou a devolução (`RETURN`) de um pedido, se o tipo descontar. A devolução repõe o que o gozo tirou
   * (mesmo que o tipo tenha mudado entretanto); sem gozo, não há nada a devolver.
   */
  private async post(tx: Tx, requestId: string, kind: Extract<LeaveLedgerKind, "USE" | "RETURN">, actorId: string) {
    const r = await tx.leaveRequest.findUniqueOrThrow({ where: { id: requestId }, include: { type: true } });
    const year = r.startDate.getUTCFullYear();
    if (kind === "USE") {
      if (!r.type.deductsBalance) return;
      await tx.leaveLedgerEntry.create({ data: { userId: r.userId, year, kind, days: -num(r.days), requestId, createdById: actorId } });
      return;
    }
    const use = await tx.leaveLedgerEntry.findFirst({ where: { requestId, kind: "USE" } });
    if (use) await tx.leaveLedgerEntry.create({ data: { userId: r.userId, year: use.year, kind, days: -num(use.days), requestId, createdById: actorId } });
  }

  // ------------------------------------------------------------------------------------------------- decidir e cancelar

  /** Fecha a pessoa e o pedido; 404 se quem lê não o vê. */
  private async lockRequest(tx: Tx, viewer: LeaveViewer, id: string) {
    const found = await tx.leaveRequest.findUnique({ where: { id }, select: { userId: true } });
    if (!found || !(await this.canSeeUser(viewer, found.userId))) throw new NotFoundException("Pedido não encontrado");
    await this.lockUser(tx, found.userId);
    return tx.leaveRequest.findUniqueOrThrow({ where: { id }, include: INCLUDE });
  }

  async decide(viewer: LeaveViewer, id: string, decision: "APPROVED" | "REJECTED", note: string | null | undefined) {
    if (decision === "REJECTED" && !note) throw new BadRequestException("Indica o motivo da recusa");
    const row = await lockedTransaction(this.prisma, async (tx) => {
      const r = await this.lockRequest(tx, viewer, id);
      if (r.status !== "PENDING") throw new BadRequestException("Este pedido já não está pendente");
      if (!canDecide(await this.people(tx), r.userId, { id: viewer.userId, role: viewer.role })) {
        throw new ForbiddenException(
          r.userId === viewer.userId ? "Não podes decidir o teu próprio pedido" : `Só quem está acima de ${r.user.name} na hierarquia (ou o Administrador) decide este pedido`,
        );
      }
      // Entretanto pode ter sido aprovado outro pedido: volta a ver o saldo (sem contar este como pendente).
      if (decision === "APPROVED" && r.type.deductsBalance) await this.assertBalance(tx, r.userId, r.startDate.getUTCFullYear(), num(r.days), r.startDate, r.id);
      if (decision === "APPROVED") await this.assertTeamLimit(tx, r);
      const updated = await tx.leaveRequest.update({
        where: { id },
        data: { status: decision, decidedById: viewer.userId, decidedAt: new Date(), decisionNote: note ?? null },
        include: INCLUDE,
      });
      if (decision === "APPROVED") await this.post(tx, id, "USE", viewer.userId);
      return updated;
    });
    const what = decision === "APPROVED" ? "aprovado" : "recusado";
    await this.notify("LEAVE_DECIDED", [row.userId], row, `Pedido de ausência ${what}`, `${row.type.name} — ${period(row)}, ${what} por ${row.decidedBy?.name ?? "—"}${row.decisionNote ? `: ${row.decisionNote}` : ""}`, viewer.userId);
    return this.findOne(viewer, id);
  }

  async cancel(viewer: LeaveViewer, id: string) {
    const manages = this.manages(viewer);
    const { row, wasApproved } = await lockedTransaction(this.prisma, async (tx) => {
      const r = await this.lockRequest(tx, viewer, id);
      const problem = this.cancelProblem(r, viewer, manages, lisbonDay(new Date()));
      if (problem) throw r.status === "PENDING" || r.status === "APPROVED" ? new ForbiddenException(problem) : new BadRequestException(problem);
      const updated = await tx.leaveRequest.update({
        where: { id },
        data: { status: "CANCELLED", cancelledById: viewer.userId, cancelledAt: new Date() },
        include: INCLUDE,
      });
      if (r.status === "APPROVED") await this.post(tx, id, "RETURN", viewer.userId);
      return { row: updated, wasApproved: r.status === "APPROVED" };
    });
    if (row.userId !== viewer.userId) {
      await this.notify("LEAVE_DECIDED", [row.userId], row, "Pedido de ausência cancelado", `${row.type.name} — ${period(row)}, cancelado por ${row.cancelledBy?.name ?? "—"}`, viewer.userId);
    } else if (wasApproved) {
      await this.notify("LEAVE_REQUESTED", notifyTargets(await this.people(), row.userId), row, `Ausência cancelada: ${row.user.name}`, `${this.label(row)} — ${period(row)}`, viewer.userId);
    }
    return this.findOne(viewer, id);
  }

  /**
   * O limite de ausências em simultâneo (Fase 10d2): aprovar não pode pôr mais de `maxAbsentPerTeam` pessoas da mesma
   * equipa (o mesmo responsável direto) ausentes num dia útil. Fecha a equipa (aprovações simultâneas esperam em fila).
   */
  private async assertTeamLimit(tx: Tx, r: { id: string; userId: string; startDate: Date; endDate: Date }) {
    const limit = (await readPolicy(tx)).maxAbsentPerTeam;
    if (!limit) return;
    const person = await tx.user.findUnique({ where: { id: r.userId }, select: { managerId: true } });
    if (!person?.managerId) return;
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`leave.team:${person.managerId}`}, 0))`;
    const others = await tx.leaveRequest.findMany({
      where: {
        status: "APPROVED",
        id: { not: r.id },
        user: { managerId: person.managerId, active: true },
        startDate: { lte: r.endDate },
        endDate: { gte: r.startDate },
      },
      select: { userId: true, startDate: true, endDate: true, user: PERSON },
    });
    const holidays = await tx.holiday.findMany({ where: { date: { gte: r.startDate, lte: r.endDate } }, select: { date: true } });
    const managerOf = new Map<string, string | null>([[r.userId, person.managerId], ...others.map((o) => [o.userId, person.managerId] as [string, string])]);
    const spans = [{ userId: r.userId, start: r.startDate, end: r.endDate }, ...others.map((o) => ({ userId: o.userId, start: o.startDate, end: o.endDate }))];
    const crowded = crowdedDays(spans, managerOf, limit, new Set(holidays.map((h) => dayKey(h.date))), { from: r.startDate, to: r.endDate })[0];
    if (!crowded) return;
    const names = [...new Set(others.filter((o) => crowded.userIds.includes(o.userId)).map((o) => o.user.name))].sort((a, b) => a.localeCompare(b, "pt"));
    throw new BadRequestException(
      `A ${pt(parseDay(crowded.day)!)} já ${names.length === 1 ? "está ausente" : "estão ausentes"} ${names.length > 1 ? `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}` : names[0]} da mesma equipa: o limite é de ${limit} ${limit === 1 ? "pessoa ausente" : "pessoas ausentes"} ao mesmo tempo`,
    );
  }

  private notify(type: NotificationType, userIds: string[], r: { id: string }, title: string, body: string, actorId: string) {
    return this.notifications.notify({ userIds, type, title, body, link: entityLink(LEAVE_ENTITY, r.id), entityType: LEAVE_ENTITY, entityId: r.id, actorId });
  }

  // ------------------------------------------------------------------------------------------------- calendário e mapa

  /** As pessoas do calendário: só eu, eu e a minha equipa, ou todas (a gestão). Só as ativas. */
  private async calendarUsers(viewer: LeaveViewer, scope: LeaveScope): Promise<string[] | null> {
    if (scope === "mine") return [viewer.userId];
    if (scope === "team") return [viewer.userId, ...(await this.scopes.team(viewer.userId))];
    return this.usersOf(viewer, "all");
  }

  /** O nome do tipo que quem lê pode ver (os reservados aparecem como «Ausência»). */
  private typeFor(viewer: LeaveViewer, manages: boolean, r: { userId: string; type: { name: string; color: string; sensitive: boolean } }) {
    return r.type.sensitive && r.userId !== viewer.userId && !manages ? null : { name: r.type.name, color: r.type.color };
  }

  /** Calendário da equipa (Fase 10d2): quem, os feriados, as ausências pendentes e aprovadas, e os dias acima do limite. */
  async calendar(viewer: LeaveViewer, q: LeaveCalendarQueryDto) {
    const from = parseDay(q.from);
    const to = parseDay(q.to);
    if (!from || !to) throw new BadRequestException("A data não existe");
    const span = (to.getTime() - from.getTime()) / 86_400_000;
    if (span < 0 || span >= LEAVE_CALENDAR_MAX_DAYS) throw new BadRequestException(`O calendário mostra entre 1 e ${LEAVE_CALENDAR_MAX_DAYS} dias`);
    const scoped = await this.calendarUsers(viewer, q.scope ?? "team");
    const manages = this.manages(viewer);
    const [people, holidays, requests, policy] = await Promise.all([
      this.prisma.user.findMany({
        where: { active: true, ...(scoped ? { id: { in: scoped } } : {}) },
        select: { id: true, name: true, managerId: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
      this.prisma.holiday.findMany({ where: { date: { gte: from, lte: to } }, orderBy: { date: "asc" }, select: { date: true, name: true } }),
      this.prisma.leaveRequest.findMany({
        where: { status: { in: ["PENDING", "APPROVED"] }, startDate: { lte: to }, endDate: { gte: from }, user: { active: true }, ...(scoped ? { userId: { in: scoped } } : {}) },
        orderBy: [{ startDate: "asc" }, { user: { name: "asc" } }, { id: "asc" }],
        select: { id: true, userId: true, startDate: true, endDate: true, startHalf: true, endHalf: true, status: true, days: true, type: { select: { name: true, color: true, sensitive: true } } },
      }),
      readPolicy(this.prisma),
    ]);
    const holidaySet = new Set(holidays.map((h) => dayKey(h.date)));
    const managerOf = new Map(people.map((p) => [p.id, p.managerId]));
    const approved = requests.filter((r) => r.status === "APPROVED").map((r) => ({ userId: r.userId, start: r.startDate, end: r.endDate }));
    return {
      from: q.from,
      to: q.to,
      people,
      holidays: holidays.map((h) => ({ date: dayKey(h.date), name: h.name })),
      absences: requests.map((r) => ({
        id: r.id,
        userId: r.userId,
        type: this.typeFor(viewer, manages, r),
        startDate: dayKey(r.startDate),
        endDate: dayKey(r.endDate),
        startHalf: r.startHalf,
        endHalf: r.endHalf,
        days: num(r.days),
        status: r.status,
      })),
      limit: policy.maxAbsentPerTeam,
      crowded: policy.maxAbsentPerTeam ? crowdedDays(approved, managerOf, policy.maxAbsentPerTeam, holidaySet, { from, to }) : [],
    };
  }

  /** No detalhe de um pedido: os colegas da mesma equipa ausentes (ou com pedido) no mesmo período, que quem lê vê. */
  async overlaps(viewer: LeaveViewer, id: string) {
    const r = await this.prisma.leaveRequest.findUnique({ where: { id }, select: { userId: true, startDate: true, endDate: true, user: { select: { managerId: true } } } });
    if (!r || !(await this.canSeeUser(viewer, r.userId))) throw new NotFoundException("Pedido não encontrado");
    const limit = (await readPolicy(this.prisma)).maxAbsentPerTeam;
    if (!r.user.managerId) return { limit, items: [] };
    const visible = this.manages(viewer) ? null : [viewer.userId, ...(await this.scopes.team(viewer.userId))];
    const rows = await this.prisma.leaveRequest.findMany({
      where: {
        id: { not: id },
        userId: visible ? { in: visible.filter((u) => u !== r.userId) } : { not: r.userId },
        user: { managerId: r.user.managerId, active: true },
        status: { in: ["PENDING", "APPROVED"] },
        startDate: { lte: r.endDate },
        endDate: { gte: r.startDate },
      },
      orderBy: [{ startDate: "asc" }, { id: "asc" }],
      take: 100,
      include: INCLUDE,
    });
    return { limit, items: await this.views(viewer, rows) };
  }

  /**
   * As ausências aprovadas de uma pessoa num intervalo, sem o tipo nem as observações (Fase 10d2): quem marca trabalho
   * tem de saber se a pessoa está ausente, mas não porquê. Responde a qualquer utilizador.
   */
  async absent(q: LeaveAbsentQueryDto) {
    const from = parseDay(q.from);
    const to = parseDay(q.to);
    if (!from || !to) throw new BadRequestException("A data não existe");
    if (to < from || to.getTime() - from.getTime() > 366 * 86_400_000) throw new BadRequestException("O intervalo tem de ter entre 1 e 367 dias");
    const rows = await this.prisma.leaveRequest.findMany({
      where: { userId: q.userId, status: "APPROVED", startDate: { lte: to }, endDate: { gte: from } },
      orderBy: { startDate: "asc" },
      select: { startDate: true, endDate: true, startHalf: true, endHalf: true },
    });
    return rows.map((r) => ({ startDate: dayKey(r.startDate), endDate: dayKey(r.endDate), startHalf: r.startHalf, endHalf: r.endHalf }));
  }

  /** O mapa anual (CSV): uma linha por ausência aprovada desse ano, do âmbito pedido. */
  async map(viewer: LeaveViewer, q: LeaveMapQueryDto) {
    const users = await this.usersOf(viewer, q.scope ?? "mine");
    const manages = this.manages(viewer);
    const rows = await this.prisma.leaveRequest.findMany({
      where: { status: "APPROVED", startDate: yearRange(q.year), ...(users ? { userId: { in: users } } : {}) },
      orderBy: [{ user: { name: "asc" } }, { userId: "asc" }, { startDate: "asc" }, { id: "asc" }],
      select: { userId: true, startDate: true, endDate: true, startHalf: true, endHalf: true, days: true, user: PERSON, type: { select: { name: true, color: true, sensitive: true } } },
    });
    const days = (n: number) => new Intl.NumberFormat("pt-PT", { maximumFractionDigits: 1, useGrouping: false }).format(n);
    const half = (r: { startHalf: boolean; endHalf: boolean }) => [r.startHalf ? "começa à tarde" : null, r.endHalf ? "acaba ao meio-dia" : null].filter(Boolean).join(", ");
    return toCsv(
      ["Pessoa", "Tipo", "Primeiro dia", "Último dia", "Meio dia", "Dias"],
      rows.map((r) => [r.user.name, this.typeFor(viewer, manages, r)?.name ?? "Ausência", pt(r.startDate), pt(r.endDate), half(r) || null, days(num(r.days))]),
    );
  }

  // ------------------------------------------------------------------------------------------------- saldos

  async balances(viewer: LeaveViewer, q: LeaveBalancesQueryDto) {
    const year = q.year ?? Number(lisbonDay(new Date()).slice(0, 4));
    const scoped = await this.usersOf(viewer, q.scope ?? "mine");
    const byUser = scoped ? { userId: { in: scoped } } : {};
    const [users, ledger, pending, policy, carryEntries, uses] = await Promise.all([
      this.prisma.user.findMany({
        // Todos: os ativos e os desativados que têm movimentos nesse ano.
        where: scoped ? { id: { in: scoped } } : { OR: [{ active: true }, { leaveLedger: { some: { year } } }] },
        select: { id: true, name: true, active: true, hiredOn: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
      this.prisma.leaveLedgerEntry.groupBy({ by: ["userId", "kind"], where: { year, ...(scoped ? { userId: { in: scoped } } : {}) }, _sum: { days: true } }),
      this.prisma.leaveRequest.groupBy({
        by: ["userId"],
        where: { status: "PENDING", startDate: yearRange(year), type: { deductsBalance: true }, ...(scoped ? { userId: { in: scoped } } : {}) },
        _sum: { days: true },
      }),
      readPolicy(this.prisma),
      // Os transportes do ano e os gozos (aprovados e pendentes) que os comem: o que ainda vai caducar (Fase 10d3).
      this.prisma.leaveLedgerEntry.findMany({ where: { year, kind: "CARRY_IN", ...byUser }, select: { id: true, userId: true, days: true, expiresOn: true, expirations: { select: { id: true } } } }),
      this.prisma.leaveRequest.findMany({
        where: { status: { in: ["APPROVED", "PENDING"] }, startDate: yearRange(year), type: { deductsBalance: true }, ...byUser },
        select: { userId: true, startDate: true, days: true },
      }),
    ]);
    const sum = (userId: string, kinds: LeaveLedgerKind[]) => ledger.filter((l) => l.userId === userId && kinds.includes(l.kind)).reduce((t, l) => t + num(l._sum.days), 0);
    const expiringOf = (userId: string) => {
      const mine = carryEntries.filter((c) => c.userId === userId);
      const carries = mine.map((c) => ({ id: c.id, days: num(c.days), expiresOn: c.expiresOn ? dayKey(c.expiresOn) : null }));
      const left = carryRemaining(carries, uses.filter((x) => x.userId === userId).map((x) => ({ start: dayKey(x.startDate), days: num(x.days) })));
      const due = carries.filter((c) => c.expiresOn && left.get(c.id)! > 0 && !mine.find((m) => m.id === c.id)!.expirations.length);
      return due.length ? { days: due.reduce((t, c) => t + left.get(c.id)!, 0), on: due.map((c) => c.expiresOn!).sort()[0] } : null;
    };
    const rows = users.map((u) => {
      const balance = sum(u.id, Object.values(LeaveLedgerKind));
      const pend = num(pending.find((p) => p.userId === u.id)?._sum.days);
      const firstYear = u.hiredOn ? firstYearDays(u.hiredOn, year, policy.firstYearDaysPerMonth, policy.firstYearMaxDays) : null;
      return {
        user: { id: u.id, name: u.name, active: u.active },
        hiredOn: u.hiredOn ? dayKey(u.hiredOn) : null,
        granted: ledger.some((l) => l.userId === u.id && l.kind === "GRANT") ? sum(u.id, ["GRANT"]) : null,
        // O que o diálogo «Atribuir os dias» propõe: o primeiro ano pela data de admissão, senão o da política.
        proposedGrant: firstYear ?? policy.annualDays,
        adjusted: sum(u.id, ["ADJUST"]),
        used: -sum(u.id, ["USE", "RETURN"]),
        carriedIn: sum(u.id, ["CARRY_IN"]),
        carriedOut: -sum(u.id, ["CARRY_OUT"]),
        expired: -sum(u.id, ["EXPIRE"]),
        expiring: expiringOf(u.id),
        pending: pend,
        balance,
        available: balance - pend,
      };
    });
    return { year, annualDays: policy.annualDays, rows };
  }

  async ledger(viewer: LeaveViewer, q: LeaveLedgerQueryDto) {
    if (!(await this.canSeeUser(viewer, q.userId))) throw new NotFoundException("Pessoa não encontrada");
    const rows = await this.prisma.leaveLedgerEntry.findMany({
      where: { userId: q.userId, year: q.year },
      // Os do fecho do ano nascem na mesma transação: o tipo desempata (transporte antes da caducidade).
      orderBy: [{ createdAt: "asc" }, { kind: "asc" }, { id: "asc" }],
      include: { createdBy: PERSON, request: { select: { id: true, startDate: true, endDate: true } } },
    });
    return rows.map((e) => ({
      id: e.id,
      kind: e.kind,
      days: num(e.days),
      note: e.note,
      expiresOn: e.expiresOn ? dayKey(e.expiresOn) : null,
      createdBy: e.createdBy,
      createdAt: e.createdAt,
      request: e.request ? { id: e.request.id, startDate: dayKey(e.request.startDate), endDate: dayKey(e.request.endDate) } : null,
    }));
  }

  /** O direito do ano. Quem já o tem fica de fora (o índice único da base garante-o também com pedidos ao mesmo tempo). */
  async grant(viewer: LeaveViewer, dto: GrantLeaveDto) {
    const ids = dto.entries.map((e) => e.userId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException("A mesma pessoa aparece mais de uma vez");
    for (const e of dto.entries) assertHalfDays(e.days);
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
    if (users.length !== ids.length) throw new NotFoundException("Utilizador não encontrado");
    for (const e of dto.entries) if (e.hiredOn && !parseDay(e.hiredOn)) throw new BadRequestException("A data de admissão não existe");
    // A data de admissão (Fase 10d3) guarda-se na pessoa, também para quem já tinha o direito do ano.
    for (const e of dto.entries.filter((x) => x.hiredOn !== undefined)) {
      await this.prisma.user.update({ where: { id: e.userId }, data: { hiredOn: e.hiredOn ? parseDay(e.hiredOn) : null } });
    }
    const already = new Set((await this.prisma.leaveLedgerEntry.findMany({ where: { year: dto.year, kind: "GRANT", userId: { in: ids } }, select: { userId: true } })).map((e) => e.userId));
    const { count } = await this.prisma.leaveLedgerEntry.createMany({
      data: dto.entries.filter((e) => !already.has(e.userId)).map((e) => ({ userId: e.userId, year: dto.year, kind: "GRANT" as const, days: e.days, createdById: viewer.userId })),
      skipDuplicates: true,
    });
    return { granted: count, skipped: users.filter((u) => already.has(u.id)).sort((a, b) => a.name.localeCompare(b.name)) };
  }

  async adjust(viewer: LeaveViewer, dto: AdjustLeaveDto) {
    if (dto.days === 0) throw new BadRequestException("O acerto não pode ser de 0 dias");
    assertHalfDays(dto.days);
    if (!(await this.prisma.user.count({ where: { id: dto.userId } }))) throw new NotFoundException("Utilizador não encontrado");
    await this.prisma.leaveLedgerEntry.create({ data: { userId: dto.userId, year: dto.year, kind: "ADJUST", days: dto.days, note: dto.note, createdById: viewer.userId } });
    return this.balanceOf(this.prisma, dto.userId, dto.year);
  }
}
