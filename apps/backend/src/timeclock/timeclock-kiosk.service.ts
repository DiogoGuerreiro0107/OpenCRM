import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import * as bcrypt from "bcrypt";
import { PrismaService } from "../prisma/prisma.service";
import { PermissionsService } from "../auth/permissions.service";
import { AuditService } from "../audit/audit.service";
import { NotificationsService } from "../notifications/notifications.service";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { lockedTransaction } from "../common/locked-transaction";
import { KioskIdentifyDto, KioskPunchDto, SaveKioskDto, SearchPageQueryDto, SetPinDto } from "./dto/timeclock-kiosk.dto";
import { ClockViewer, TimeClockService } from "./timeclock.service";
import { KioskRef } from "./kiosk.guard";
import { PIN_BLOCK_ATTEMPTS, PIN_CLEAR, PIN_MAX_ATTEMPTS, PinLock, afterFailure, kioskTokenHash, newKioskToken, pinProblem, pinState } from "./timeclock-pin";
import { KIND_LABELS, lisbonTimeOf } from "./timeclock-rules";

const PERSON = { select: { id: true, name: true } } as const;
const KIOSK_INCLUDE = { members: { include: { user: { select: { id: true, name: true, active: true } } } } } as const;
type KioskRow = Prisma.TimeClockKioskGetPayload<{ include: typeof KIOSK_INCLUDE }>;

const BY_NAME: KeyField[] = [
  { field: "name", dir: "asc", kind: "string" },
  { field: "id", dir: "asc", kind: "string" },
];

/** HTTP 423 (Locked): o PIN está bloqueado. */
const LOCKED = 423;

type PinRow = PinLock & { pinHash: string };

const lockedMessage = (lock: { state: "LOCKED"; until: Date } | { state: "BLOCKED" }) =>
  lock.state === "LOCKED"
    ? `O PIN está bloqueado até às ${lisbonTimeOf(lock.until)}, depois de ${PIN_MAX_ATTEMPTS} tentativas erradas`
    : "O PIN está bloqueado: define outro em «O meu ponto» ou pede à gestão do ponto para o desbloquear";

/**
 * O quiosque do ponto com PIN (Fase 10e3, docs/plano-fase-10-modulos-adicionais.md).
 *
 * - O quiosque é um dispositivo partilhado, configurado pela área restrita `timeclock`: o nome, as pessoas que o podem
 *   usar e o código do dispositivo (mostrado uma vez; guarda-se só o resumo).
 * - Cada pessoa define o seu PIN com a password da conta; a gestão só o desbloqueia ou tira (nunca o conhece).
 * - Cada tentativa fecha a linha do PIN antes de comparar: pedidos ao mesmo tempo não passam do limite das tentativas.
 * - O registo é o do 10e1 (`TimeClockService.record`), com a origem `KIOSK` e a hora do servidor.
 */
@Injectable()
export class TimeClockKioskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly clock: TimeClockService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------------------------------------- os quiosques

  private view(row: KioskRow) {
    return {
      id: row.id,
      name: row.name,
      active: row.active,
      lastSeenAt: row.lastSeenAt,
      tokenIssuedAt: row.tokenIssuedAt,
      createdAt: row.createdAt,
      members: row.members.map((m) => m.user).sort((a, b) => a.name.localeCompare(b.name, "pt")),
    };
  }

  async list() {
    const rows = await this.prisma.timeClockKiosk.findMany({ include: KIOSK_INCLUDE, orderBy: { name: "asc" } });
    return rows.map((r) => this.view(r));
  }

  private async nameTaken(name: string, exceptId?: string) {
    const other = await this.prisma.timeClockKiosk.findFirst({ where: { name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) } });
    if (other) throw new ConflictException("Já há um quiosque com esse nome");
  }

  /** As pessoas têm de existir (sem repetidas). */
  private async members(ids: string[]): Promise<string[]> {
    const unique = [...new Set(ids)];
    const found = await this.prisma.user.count({ where: { id: { in: unique } } });
    if (found !== unique.length) throw new BadRequestException("Pessoa não encontrada");
    return unique;
  }

  async create(viewer: ClockViewer, dto: SaveKioskDto) {
    await this.nameTaken(dto.name);
    const memberIds = await this.members(dto.memberIds);
    const token = newKioskToken();
    const row = await this.prisma.timeClockKiosk.create({
      data: {
        name: dto.name,
        active: dto.active ?? true,
        tokenHash: kioskTokenHash(token)!,
        tokenIssuedAt: new Date(),
        createdById: viewer.userId,
        members: { create: memberIds.map((userId) => ({ userId })) },
      },
      include: KIOSK_INCLUDE,
    });
    await this.audit.record({ action: "timeclock.kiosk_saved", actorId: viewer.userId, targetType: "timeclock_kiosk", targetId: row.id, metadata: { name: row.name, created: true, active: row.active, members: memberIds.length } });
    await this.audit.record({ action: "timeclock.kiosk_token_issued", actorId: viewer.userId, targetType: "timeclock_kiosk", targetId: row.id, metadata: { name: row.name } });
    return { kiosk: this.view(row), token };
  }

  async update(viewer: ClockViewer, id: string, dto: SaveKioskDto) {
    await this.nameTaken(dto.name, id);
    const memberIds = await this.members(dto.memberIds);
    const row = await lockedTransaction(this.prisma, async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "TimeClockKiosk" WHERE "id" = ${id} FOR UPDATE`;
      if (!locked.length) throw new NotFoundException("Quiosque não encontrado");
      await tx.timeClockKioskMember.deleteMany({ where: { kioskId: id, userId: { notIn: memberIds } } });
      await tx.timeClockKioskMember.createMany({ data: memberIds.map((userId) => ({ kioskId: id, userId })), skipDuplicates: true });
      return tx.timeClockKiosk.update({ where: { id }, data: { name: dto.name, ...(dto.active !== undefined ? { active: dto.active } : {}) }, include: KIOSK_INCLUDE });
    });
    await this.audit.record({ action: "timeclock.kiosk_saved", actorId: viewer.userId, targetType: "timeclock_kiosk", targetId: id, metadata: { name: row.name, created: false, active: row.active, members: memberIds.length } });
    return this.view(row);
  }

  /** Um código novo: o antigo deixa de funcionar logo. */
  async issueToken(viewer: ClockViewer, id: string) {
    const token = newKioskToken();
    const exists = await this.prisma.timeClockKiosk.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw new NotFoundException("Quiosque não encontrado");
    const row = await this.prisma.timeClockKiosk.update({ where: { id }, data: { tokenHash: kioskTokenHash(token)!, tokenIssuedAt: new Date() }, include: KIOSK_INCLUDE });
    await this.audit.record({ action: "timeclock.kiosk_token_issued", actorId: viewer.userId, targetType: "timeclock_kiosk", targetId: id, metadata: { name: row.name } });
    return { kiosk: this.view(row), token };
  }

  // ------------------------------------------------------------------------------------------------- os PIN

  private pinView(pin: PinLock & { setAt: Date }, now = new Date()) {
    const lock = pinState(pin, now);
    return { setAt: pin.setAt, failedAttempts: pin.failedAttempts, state: lock.state, lockedUntil: lock.state === "LOCKED" ? lock.until : null };
  }

  /** As pessoas ativas e o estado do PIN de cada uma (a gestão). */
  async pins(q: SearchPageQueryDto) {
    const parts: Prisma.UserWhereInput[] = [{ active: true }];
    if (q.search) parts.push({ name: { contains: q.search, mode: "insensitive" } });
    const page = await readPage(BY_NAME, q, (after, take) =>
      this.prisma.user.findMany({
        where: { AND: after ? [...parts, after] : parts },
        orderBy: orderByKey(BY_NAME),
        take,
        select: { id: true, name: true, clockPin: { select: { setAt: true, failedAttempts: true, lockedUntil: true, blockedAt: true } } },
      }),
    );
    const now = new Date();
    return { items: page.items.map((u) => ({ user: { id: u.id, name: u.name }, pin: u.clockPin ? this.pinView(u.clockPin, now) : null })), nextCursor: page.nextCursor };
  }

  private async existingPin(userId: string) {
    const pin = await this.prisma.timeClockPin.findUnique({ where: { userId }, select: { userId: true } });
    if (!pin) throw new NotFoundException("Esta pessoa não tem PIN");
  }

  async unlock(viewer: ClockViewer, userId: string) {
    await this.existingPin(userId);
    await this.prisma.timeClockPin.update({ where: { userId }, data: PIN_CLEAR });
    await this.audit.record({ action: "timeclock.pin_unlocked", actorId: viewer.userId, targetType: "user", targetId: userId });
  }

  async removePin(viewer: ClockViewer, userId: string) {
    await this.existingPin(userId);
    await this.prisma.timeClockPin.delete({ where: { userId } });
    await this.audit.record({ action: "timeclock.pin_removed", actorId: viewer.userId, targetType: "user", targetId: userId });
  }

  /** O meu PIN: se o tenho, o estado e os quiosques ativos onde estou. */
  async myPin(viewer: Pick<ClockViewer, "userId">) {
    const [pin, kiosks] = await Promise.all([
      this.prisma.timeClockPin.findUnique({ where: { userId: viewer.userId } }),
      this.prisma.timeClockKiosk.findMany({ where: { active: true, members: { some: { userId: viewer.userId } } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    ]);
    return { pin: pin ? this.pinView(pin) : null, kiosks };
  }

  /** Definir ou mudar o meu PIN, com a password da conta. Põe as tentativas a zero. */
  async setMyPin(viewer: ClockViewer, dto: SetPinDto) {
    const problem = pinProblem(dto.pin);
    if (problem) throw new BadRequestException(problem);
    const user = await this.prisma.user.findUnique({ where: { id: viewer.userId }, select: { passwordHash: true } });
    if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) throw new BadRequestException("A password está incorreta");
    const pinHash = await bcrypt.hash(dto.pin, 10);
    const existed = await this.prisma.timeClockPin.findUnique({ where: { userId: viewer.userId }, select: { userId: true } });
    const data = { pinHash, setAt: new Date(), ...PIN_CLEAR };
    await this.prisma.timeClockPin.upsert({ where: { userId: viewer.userId }, update: data, create: { userId: viewer.userId, ...data } });
    await this.audit.record({ action: "timeclock.pin_set", actorId: viewer.userId, targetType: "user", targetId: viewer.userId, metadata: { changed: !!existed } });
    return this.myPin(viewer);
  }

  async removeMyPin(viewer: ClockViewer) {
    await this.removePin(viewer, viewer.userId);
  }

  // ------------------------------------------------------------------------------------------------- no quiosque

  info(kiosk: KioskRef) {
    return { id: kiosk.id, name: kiosk.name, now: new Date() };
  }

  /** As pessoas do quiosque que estão ativas e têm PIN. */
  async people(kiosk: KioskRef, q: SearchPageQueryDto) {
    const parts: Prisma.UserWhereInput[] = [{ active: true }, { clockPin: { isNot: null } }, { clockKiosks: { some: { kioskId: kiosk.id } } }];
    if (q.search) parts.push({ name: { contains: q.search, mode: "insensitive" } });
    return readPage(BY_NAME, q, (after, take) =>
      this.prisma.user.findMany({ where: { AND: after ? [...parts, after] : parts }, orderBy: orderByKey(BY_NAME), take, select: { id: true, name: true } }),
    );
  }

  async identify(kiosk: KioskRef, dto: KioskIdentifyDto, ip: string | undefined) {
    const person = await this.verify(kiosk, dto.userId, dto.pin, ip);
    return this.personStatus(person);
  }

  async punch(kiosk: KioskRef, dto: KioskPunchDto, ip: string | undefined) {
    const person = await this.verify(kiosk, dto.userId, dto.pin, ip);
    const at = await this.clock.record(person.id, dto.kind, { source: "KIOSK", kioskId: kiosk.id });
    return { kind: dto.kind, label: KIND_LABELS[dto.kind], at, status: await this.personStatus(person) };
  }

  /** Só o mínimo para o ecrã partilhado: o estado, o trabalhado hoje e o que pode registar a seguir. */
  private async personStatus(person: { id: string; name: string }) {
    const s = await this.clock.status({ userId: person.id });
    return { person, state: s.state, since: s.since, forgotten: s.forgotten, shiftStart: s.shiftStart, workedTodayMinutes: s.today.workedMinutes, allowed: s.allowed };
  }

  /**
   * Confirma o PIN de uma pessoa do quiosque. A linha do PIN fecha-se antes de comparar (as tentativas contam-se uma
   * de cada vez) e a tentativa errada grava-se antes de responder.
   */
  private async verify(kiosk: KioskRef, userId: string, pin: string, ip: string | undefined): Promise<{ id: string; name: string }> {
    const outcome = await lockedTransaction(this.prisma, async (tx) => {
      const user = await tx.user.findFirst({ where: { id: userId, active: true, clockKiosks: { some: { kioskId: kiosk.id } } }, ...PERSON });
      if (!user) return { kind: "missing" as const };
      const rows = await tx.$queryRaw<PinRow[]>`SELECT "pinHash", "failedAttempts", "lockedUntil", "blockedAt" FROM "TimeClockPin" WHERE "userId" = ${userId} FOR UPDATE`;
      if (!rows.length) return { kind: "missing" as const };
      const row = rows[0];
      const now = new Date();
      const lock = pinState(row, now);
      if (lock.state !== "OK") return { kind: "locked" as const, lock };
      if (await bcrypt.compare(pin, row.pinHash)) {
        if (row.failedAttempts > 0 || row.lockedUntil) await tx.timeClockPin.update({ where: { userId }, data: PIN_CLEAR });
        return { kind: "ok" as const, user };
      }
      const next = afterFailure(row, now);
      await tx.timeClockPin.update({ where: { userId }, data: { failedAttempts: next.failedAttempts, lockedUntil: next.lockedUntil, blockedAt: next.blockedAt } });
      return { kind: "wrong" as const, user, next };
    });
    switch (outcome.kind) {
      case "ok":
        return outcome.user;
      case "missing":
        throw new NotFoundException("Pessoa não encontrada neste quiosque");
      case "locked":
        throw new HttpException({ statusCode: LOCKED, message: lockedMessage(outcome.lock), lockedUntil: outcome.lock.state === "LOCKED" ? outcome.lock.until : null }, LOCKED);
      case "wrong": {
        const { next, user } = outcome;
        if (next.locked === "NONE") throw new HttpException({ statusCode: 403, message: "PIN errado" }, 403);
        await this.onLocked(kiosk, user, next, ip);
        const lock = next.locked === "LOCKED" ? { state: "LOCKED" as const, until: next.lockedUntil! } : { state: "BLOCKED" as const };
        throw new HttpException({ statusCode: LOCKED, message: `PIN errado. ${lockedMessage(lock)}`, lockedUntil: lock.state === "LOCKED" ? lock.until : null }, LOCKED);
      }
    }
  }

  /** O PIN acabou de ficar bloqueado: fica na auditoria e avisa a pessoa (e a gestão, se for até desbloquear). */
  private async onLocked(kiosk: KioskRef, user: { id: string; name: string }, next: PinLock & { locked: "LOCKED" | "BLOCKED" | "NONE" }, ip: string | undefined) {
    const blocked = next.locked === "BLOCKED";
    await this.audit.record({
      action: "timeclock.pin_locked",
      actorId: null,
      targetType: "user",
      targetId: user.id,
      metadata: { kioskId: kiosk.id, kiosk: kiosk.name, blocked, failedAttempts: next.failedAttempts },
      ip,
    });
    const body = blocked
      ? `Houve ${PIN_BLOCK_ATTEMPTS} tentativas erradas seguidas com o teu PIN no quiosque «${kiosk.name}»: ficou bloqueado. Define outro em «O meu ponto», ou pede à gestão do ponto para o desbloquear.`
      : `Houve ${next.failedAttempts} tentativas erradas seguidas com o teu PIN no quiosque «${kiosk.name}»: ficou bloqueado até às ${lisbonTimeOf(next.lockedUntil!)}. Se não foste tu, muda o PIN em «O meu ponto».`;
    await this.notifications.notify({ userIds: [user.id], type: "TIMECLOCK_PIN_LOCKED", title: "PIN do ponto bloqueado", body, link: "/ponto?pin=1" });
    if (!blocked) return;
    const managers = await this.prisma.user.findMany({ where: { active: true, role: { in: this.permissions.rolesFor("timeclock") }, id: { not: user.id } }, select: { id: true } });
    await this.notifications.notify({
      userIds: managers.map((m) => m.id),
      type: "TIMECLOCK_PIN_LOCKED",
      title: `PIN do ponto bloqueado: ${user.name}`,
      body: `Houve ${PIN_BLOCK_ATTEMPTS} tentativas erradas seguidas com o PIN de ${user.name} no quiosque «${kiosk.name}». Pode ser desbloqueado em Configurações › Ponto.`,
      link: "/configuracoes/ponto",
    });
  }
}
