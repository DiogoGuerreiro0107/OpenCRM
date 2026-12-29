import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { CreateHolidayDto, CreateLeaveTypeDto, UpdateLeavePolicyDto, UpdateLeaveTypeDto } from "./dto/leave.dto";
import { dayKey, nationalHolidays, parseDay } from "./leave-rules";

type Db = PrismaService | Prisma.TransactionClient;

/** A política sem linha gravada (instalação nova: a migração cria-a; os testes apagam-na). */
export const DEFAULT_LEAVE_POLICY = { annualDays: 22, allowNegative: false, maxAbsentPerTeam: null as number | null };

/** Os dias têm de ser inteiros ou meios dias (0,5). */
export function assertHalfDays(days: number, what = "Os dias") {
  if (!Number.isInteger(days * 2)) throw new BadRequestException(`${what} têm de ser inteiros ou meios dias (0,5)`);
}

export async function readPolicy(db: Db) {
  const row = await db.leavePolicy.findUnique({ where: { id: "default" } });
  return row ? { annualDays: Number(row.annualDays), allowNegative: row.allowNegative, maxAbsentPerTeam: row.maxAbsentPerTeam } : { ...DEFAULT_LEAVE_POLICY };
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
    // Sem `maxAbsentPerTeam` no pedido, o limite fica como está (`null` tira-o).
    const limit = dto.maxAbsentPerTeam !== undefined ? { maxAbsentPerTeam: dto.maxAbsentPerTeam } : {};
    await this.prisma.leavePolicy.upsert({
      where: { id: "default" },
      update: { annualDays: dto.annualDays, allowNegative: dto.allowNegative, ...limit },
      create: { id: "default", annualDays: dto.annualDays, allowNegative: dto.allowNegative, ...limit },
    });
    return this.policy();
  }
}
