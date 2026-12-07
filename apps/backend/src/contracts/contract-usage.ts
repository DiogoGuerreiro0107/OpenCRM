import { ContractBillingPeriod, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { Period, PeriodSpec, ReadingPoint, Usage, periodAt, usageOf } from "./contract-rules";

/**
 * Páginas de cada equipamento em cada período de um contrato (Fase 9b), a partir das leituras: usado pela lista dos
 * períodos, pelo fecho (dentro da transação, com os equipamentos trancados) e pelo gatilho «leitura em falta».
 */

type Db = PrismaService | Prisma.TransactionClient;

export interface ContractForUsage {
  id: string;
  startDate: Date;
  endDate: Date | null;
  billingPeriod: ContractBillingPeriod;
}

const day = (d: Date) => d.toISOString().slice(0, 10);
const toDay = (s: string) => new Date(`${s}T00:00:00Z`);

export const specOf = (c: ContractForUsage): PeriodSpec => ({ startDate: day(c.startDate), endDate: c.endDate ? day(c.endDate) : null, billingPeriod: c.billingPeriod });

/** Para cada período (pelo índice), as páginas de cada equipamento (pelo id). */
export async function computeUsage(db: Db, contract: ContractForUsage, periods: Period[], equipmentIds: string[]): Promise<Map<number, Map<string, Usage>>> {
  const result = new Map<number, Map<string, Usage>>();
  if (periods.length === 0) return result;
  const spec = specOf(contract);
  const minStart = periods.reduce((min, p) => (p.start < min ? p.start : min), periods[0].start);
  const maxEnd = periods.reduce((max, p) => (p.end > max ? p.end : max), periods[0].end);

  // O período anterior fechado dá a leitura inicial (as páginas nunca se perdem nem se contam duas vezes).
  const previousStarts = periods.map((p) => periodAt(spec, p.index - 1)?.start).filter((s): s is string => !!s);
  const closedBefore = equipmentIds.length && previousStarts.length
    ? await db.contractPeriod.findMany({
        where: { contractId: contract.id, periodStart: { in: previousStarts.map(toDay) } },
        select: { periodStart: true, lines: { select: { equipmentId: true, endReading: { select: { id: true, readingDate: true, mono: true, color: true } } } } },
      })
    : [];
  const closedEnd = new Map<string, ReadingPoint>();
  for (const closed of closedBefore) {
    for (const line of closed.lines) {
      const r = line.endReading;
      closedEnd.set(`${day(closed.periodStart)}|${line.equipmentId}`, { id: r.id, day: day(r.readingDate), mono: r.mono, color: r.color });
    }
  }

  const readings = equipmentIds.length
    ? await db.meterReading.findMany({
        where: { equipmentId: { in: equipmentIds }, readingDate: { gte: toDay(minStart), lte: toDay(maxEnd) } },
        orderBy: [{ readingDate: "asc" }, { id: "asc" }],
        select: { id: true, equipmentId: true, readingDate: true, mono: true, color: true },
      })
    : [];
  // A última leitura de cada equipamento antes do primeiro período pedido.
  const before = equipmentIds.length
    ? await db.$queryRaw<Array<{ id: string; equipmentId: string; readingDate: Date; mono: number; color: number | null }>>`
        SELECT DISTINCT ON ("equipmentId") "id", "equipmentId", "readingDate", "mono", "color"
        FROM "MeterReading"
        WHERE "equipmentId" IN (${Prisma.join(equipmentIds)}) AND "readingDate" < ${toDay(minStart)}
        ORDER BY "equipmentId", "readingDate" DESC`
    : [];

  const byEquipment = new Map<string, ReadingPoint[]>();
  for (const id of equipmentIds) byEquipment.set(id, []);
  for (const r of readings) byEquipment.get(r.equipmentId)!.push({ id: r.id, day: day(r.readingDate), mono: r.mono, color: r.color });
  const lastBefore = new Map(before.map((r) => [r.equipmentId, { id: r.id, day: day(r.readingDate), mono: r.mono, color: r.color } satisfies ReadingPoint]));

  for (const period of periods) {
    const perEquipment = new Map<string, Usage>();
    const previousStart = periodAt(spec, period.index - 1)?.start;
    for (const id of equipmentIds) {
      const all = byEquipment.get(id)!;
      const inPeriod = all.filter((r) => r.day >= period.start && r.day <= period.end);
      const earlier = all.filter((r) => r.day < period.start);
      const baseline = (previousStart ? closedEnd.get(`${previousStart}|${id}`) : undefined) ?? earlier[earlier.length - 1] ?? lastBefore.get(id) ?? null;
      perEquipment.set(id, usageOf(baseline, inPeriod));
    }
    result.set(period.index, perEquipment);
  }
  return result;
}
