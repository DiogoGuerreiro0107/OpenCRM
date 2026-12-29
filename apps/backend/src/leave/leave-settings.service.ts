import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { CreateHolidayDto, CreateLeaveTypeDto, UpdateLeavePolicyDto, UpdateLeaveTypeDto } from "./dto/leave.dto";
import { dayKey, nationalHolidays, parseDay } from "./leave-rules";

type Db = PrismaService | Prisma.TransactionClient;

/** A política sem linha gravada (instalação nova: a migração cria-a; os testes apagam-na). */
export const DEFAULT_LEAVE_POLICY = {
  annualDays: 22,
  allowNegative: false,
  maxAbsentPerTeam: null as number | null,
  // Fecho do ano (Fase 10d3): por omissão transporta tudo, até 30 de abril; o primeiro ano dá 2 dias por mês, até 20.
  carryOverMaxDays: null as number | null,
  carryOverUntil: "04-30" as string | null,
  firstYearDaysPerMonth: 2,
  firstYearMaxDays: 20,
};

export type LeavePolicyValues = typeof DEFAULT_LEAVE_POLICY;

/** Os dias têm de ser inteiros ou meios dias (0,5). */
export function assertHalfDays(days: number, what = "Os dias") {
  if (!Number.isInteger(days * 2)) throw new BadRequestException(`${what} têm de ser inteiros ou meios dias (0,5)`);
}

export async function readPolicy(db: Db): Promise<LeavePolicyValues> {
  const row = await db.leavePolicy.findUnique({ where: { id: "default" } });
  if (!row) return { ...DEFAULT_LEAVE_POLICY };
  return {
    annualDays: Number(row.annualDays),
    allowNegative: row.allowNegative,
    maxAbsentPerTeam: row.maxAbsentPerTeam,
    carryOverMaxDays: row.carryOverMaxDays === null ? null : Number(row.carryOverMaxDays),
    carryOverUntil: row.carryOverUntil,
    firstYearDaysPerMonth: Number(row.firstYearDaysPerMonth),
    firstYearMaxDays: Number(row.firstYearMaxDays),
  };
}

const yearRange = (year: number) => ({ gte: new Date(Date.UTC(year, 0, 1)), lte: new Date(Date.UTC(year, 11, 31)) });

const isUnique = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

/**
 * Configuração das férias e ausências (Fase 10d1): os tipos de ausência, os feriados da empresa e a política. Ler é
 * para todos (o diálogo do pedido precisa); alterar é da área «Férias: gestão».
 */
@Injectable()
export class LeaveSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------------------------------------------- tipos

  types() {
    return this.prisma.leaveType.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
  }

  /** Um tipo novo vai para o fim da lista (a não ser que diga a ordem). */
  async createType(dto: CreateLeaveTypeDto) {
    const last = await this.prisma.leaveType.aggregate({ _max: { sortOrder: true } });
    try {
      return await this.prisma.leaveType.create({ data: { ...dto, sortOrder: dto.sortOrder ?? (last._max.sortOrder ?? 0) + 10 } });
    } catch (err) {
      if (isUnique(err)) throw new ConflictException("Já existe um tipo de ausência com esse nome");
      throw err;
    }
  }

  async updateType(id: string, dto: UpdateLeaveTypeDto) {
    if (!(await this.prisma.leaveType.count({ where: { id } }))) throw new NotFoundException("Tipo de ausência não encontrado");
    try {
      return await this.prisma.leaveType.update({ where: { id }, data: { ...dto } });
    } catch (err) {
      if (isUnique(err)) throw new ConflictException("Já existe um tipo de ausência com esse nome");
      throw err;
    }
  }

  // ---------------------------------------------------------------------------------------------- feriados

  async holidays(year: number) {
    const rows = await this.prisma.holiday.findMany({ where: { date: yearRange(year) }, orderBy: { date: "asc" } });
    return rows.map((h) => ({ id: h.id, date: dayKey(h.date), name: h.name, kind: h.kind }));
  }

  async addHoliday(dto: CreateHolidayDto) {
    const date = parseDay(dto.date);
    if (!date) throw new BadRequestException("A data do feriado não existe");
    try {
      const h = await this.prisma.holiday.create({ data: { date, name: dto.name, kind: "COMPANY" } });
      return { id: h.id, date: dayKey(h.date), name: h.name, kind: h.kind };
    } catch (err) {
      if (isUnique(err)) throw new ConflictException("Já há um feriado nesse dia");
      throw err;
    }
  }

  /** Os feriados nacionais do ano; os dias que já têm feriado ficam como estão. */
  async addNational(year: number) {
    const list = nationalHolidays(year);
    const existing = new Set((await this.prisma.holiday.findMany({ where: { date: yearRange(year) }, select: { date: true } })).map((h) => dayKey(h.date)));
    const missing = list.filter((h) => !existing.has(h.date));
    // `skipDuplicates`: dois pedidos ao mesmo tempo não dão erro (o dia é único).
    const { count } = await this.prisma.holiday.createMany({
      data: missing.map((h) => ({ date: parseDay(h.date)!, name: h.name, kind: "NATIONAL" as const })),
      skipDuplicates: true,
    });
    return { added: count, skipped: list.length - count, holidays: await this.holidays(year) };
  }

  async removeHoliday(id: string) {
    const { count } = await this.prisma.holiday.deleteMany({ where: { id } });
    if (!count) throw new NotFoundException("Feriado não encontrado");
  }

  // ---------------------------------------------------------------------------------------------- política

  policy() {
    return readPolicy(this.prisma);
  }

  async updatePolicy(dto: UpdateLeavePolicyDto) {
    assertHalfDays(dto.annualDays, "Os dias por ano");
    if (dto.carryOverMaxDays !== undefined && dto.carryOverMaxDays !== null) assertHalfDays(dto.carryOverMaxDays, "Os dias transportados");
    if (dto.firstYearDaysPerMonth !== undefined) assertHalfDays(dto.firstYearDaysPerMonth, "Os dias por mês do primeiro ano");
    if (dto.firstYearMaxDays !== undefined) assertHalfDays(dto.firstYearMaxDays, "O máximo do primeiro ano");
    // Os campos que não vêm no pedido ficam como estão (`null` tira o limite, o máximo ou o prazo).
    const limit = Object.fromEntries(
      (["maxAbsentPerTeam", "carryOverMaxDays", "carryOverUntil", "firstYearDaysPerMonth", "firstYearMaxDays"] as const).filter((k) => dto[k] !== undefined).map((k) => [k, dto[k]]),
    );
    await this.prisma.leavePolicy.upsert({
      where: { id: "default" },
      update: { annualDays: dto.annualDays, allowNegative: dto.allowNegative, ...limit },
      create: { id: "default", annualDays: dto.annualDays, allowNegative: dto.allowNegative, ...limit },
    });
    return this.policy();
  }
}
