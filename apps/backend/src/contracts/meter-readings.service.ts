import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { ReadingPoint, readingOrderError } from "./contract-rules";
import { CreateReadingDto, QueryReadingsDto, UpdateReadingDto } from "./dto/contract.dto";

type Tx = Prisma.TransactionClient;

const INCLUDE = {
  createdBy: { select: { id: true, name: true } },
  _count: { select: { startOf: true, endOf: true } },
} satisfies Prisma.MeterReadingInclude;

type Row = Prisma.MeterReadingGetPayload<{ include: typeof INCLUDE }>;

/** Mais recentes primeiro. */
const LIST_KEY: KeyField[] = [
  { field: "readingDate", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

const day = (d: Date) => d.toISOString().slice(0, 10);
const toDay = (s: string) => new Date(`${s}T00:00:00Z`);
const point = (r: { id: string; readingDate: Date; mono: number; color: number | null }): ReadingPoint => ({ id: r.id, day: day(r.readingDate), mono: r.mono, color: r.color });
const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
const isForeignKeyViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003";

const SAME_DAY = "Já há uma leitura deste equipamento nesse dia";
const LOCKED = "A leitura foi usada num período fechado: reabre o período para a corrigir";

/**
 * Leituras dos contadores (Fase 9b, docs/plano-fase-9-extras.md): uma por equipamento e dia; os contadores nunca descem
 * (cada leitura fica entre a anterior e a seguinte). Todas as escritas trancam o equipamento, para duas leituras ao
 * mesmo tempo não se validarem uma sem a outra, nem um período se fechar a meio de uma correção.
 */
@Injectable()
export class MeterReadingsService {
  constructor(private readonly prisma: PrismaService) {}

  private view(row: Row) {
    const { _count, readingDate, ...rest } = row;
    return { ...rest, readingDate: day(readingDate), locked: _count.startOf + _count.endOf > 0 };
  }

  async findPage(query: QueryReadingsDto) {
    if (!(await this.prisma.equipment.count({ where: { id: query.equipmentId } }))) throw new NotFoundException("Equipamento não encontrado");
    const where: Prisma.MeterReadingWhereInput = { equipmentId: query.equipmentId };
    const page = await readPage(LIST_KEY, query, (after, take) =>
      this.prisma.meterReading.findMany({ where: after ? { AND: [where, after] } : where, orderBy: orderByKey(LIST_KEY), take, include: INCLUDE }),
    );
    return { ...page, items: page.items.map((row) => this.view(row)) };
  }

  private async findView(id: string) {
    const row = await this.prisma.meterReading.findUnique({ where: { id }, include: INCLUDE });
    if (!row) throw new NotFoundException("Leitura não encontrada");
    return this.view(row);
  }

  /** Tranca o equipamento até ao fim da transação (a mesma ordem que o fecho dos períodos usa). */
  static async lockEquipment(tx: Tx, ids: string[]) {
    for (const id of [...ids].sort()) await tx.$queryRaw`SELECT 1 FROM "Equipment" WHERE "id" = ${id} FOR UPDATE`;
  }

  /** Erro se a leitura não couber entre a anterior e a seguinte do mesmo equipamento (sem contar com ela própria). */
  private async assertOrder(tx: Tx, equipmentId: string, readingDate: Date, value: { mono: number; color: number | null }, exceptId: string | null) {
    const base: Prisma.MeterReadingWhereInput = { equipmentId, ...(exceptId ? { id: { not: exceptId } } : {}) };
    const [prev, next, prevColor, nextColor] = await Promise.all([
      tx.meterReading.findFirst({ where: { ...base, readingDate: { lt: readingDate } }, orderBy: { readingDate: "desc" } }),
      tx.meterReading.findFirst({ where: { ...base, readingDate: { gt: readingDate } }, orderBy: { readingDate: "asc" } }),
      tx.meterReading.findFirst({ where: { ...base, readingDate: { lt: readingDate }, color: { not: null } }, orderBy: { readingDate: "desc" } }),
      tx.meterReading.findFirst({ where: { ...base, readingDate: { gt: readingDate }, color: { not: null } }, orderBy: { readingDate: "asc" } }),
    ]);
    const pt = (r: typeof prev) => (r ? point(r) : null);
    const error = readingOrderError(value, pt(prev), pt(next), pt(prevColor), pt(nextColor));
    if (error) throw new BadRequestException(error);
  }

  private async assertDayFree(tx: Tx, equipmentId: string, readingDate: Date, exceptId: string | null) {
    const other = await tx.meterReading.findUnique({ where: { equipmentId_readingDate: { equipmentId, readingDate } }, select: { id: true } });
    if (other && other.id !== exceptId) throw new ConflictException(SAME_DAY);
  }

  async create(dto: CreateReadingDto, userId: string) {
    const equipment = await this.prisma.equipment.findUnique({ where: { id: dto.equipmentId }, select: { id: true } });
    if (!equipment) throw new BadRequestException("Equipamento não encontrado");
    const readingDate = toDay(dto.readingDate);
    const value = { mono: dto.mono, color: dto.color ?? null };
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await MeterReadingsService.lockEquipment(tx, [equipment.id]);
        await this.assertDayFree(tx, equipment.id, readingDate, null);
        await this.assertOrder(tx, equipment.id, readingDate, value, null);
        return tx.meterReading.create({ data: { equipmentId: equipment.id, readingDate, ...value, notes: dto.notes?.trim() || null, createdById: userId } });
      });
      return this.findView(created.id);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException(SAME_DAY);
      throw err;
    }
  }

  async update(id: string, dto: UpdateReadingDto) {
    const existing = await this.prisma.meterReading.findUnique({ where: { id }, select: { equipmentId: true } });
    if (!existing) throw new NotFoundException("Leitura não encontrada");
    try {
      await this.prisma.$transaction(async (tx) => {
        await MeterReadingsService.lockEquipment(tx, [existing.equipmentId]);
        const reading = await tx.meterReading.findUnique({ where: { id }, include: INCLUDE });
        if (!reading) throw new NotFoundException("Leitura não encontrada");
        const readingDate = dto.readingDate === undefined ? reading.readingDate : toDay(dto.readingDate);
        const value = { mono: dto.mono ?? reading.mono, color: dto.color === undefined ? reading.color : dto.color };
        const changesCounter = day(readingDate) !== day(reading.readingDate) || value.mono !== reading.mono || value.color !== reading.color;
        if (changesCounter) {
          // Usada num período fechado: só as notas mudam (a fotografia do período tem de bater com as leituras).
          if (reading._count.startOf + reading._count.endOf > 0) throw new ConflictException(LOCKED);
          await this.assertDayFree(tx, reading.equipmentId, readingDate, id);
          await this.assertOrder(tx, reading.equipmentId, readingDate, value, id);
        }
        await tx.meterReading.update({
          where: { id },
          data: { readingDate, mono: value.mono, color: value.color, notes: dto.notes === undefined ? undefined : dto.notes?.trim() || null },
        });
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException(SAME_DAY);
      throw err;
    }
    return this.findView(id);
  }

  async remove(id: string) {
    const existing = await this.prisma.meterReading.findUnique({ where: { id }, select: { equipmentId: true } });
    if (!existing) throw new NotFoundException("Leitura não encontrada");
    try {
      await this.prisma.$transaction(async (tx) => {
        await MeterReadingsService.lockEquipment(tx, [existing.equipmentId]);
        const reading = await tx.meterReading.findUnique({ where: { id }, include: { _count: { select: { startOf: true, endOf: true } } } });
        if (!reading) throw new NotFoundException("Leitura não encontrada");
        if (reading._count.startOf + reading._count.endOf > 0) throw new ConflictException(LOCKED);
        await tx.meterReading.delete({ where: { id } });
      });
    } catch (err) {
      // Usada por um período fechado entretanto (chave estrangeira RESTRICT).
      if (isForeignKeyViolation(err)) throw new ConflictException(LOCKED);
      throw err;
    }
  }
}
