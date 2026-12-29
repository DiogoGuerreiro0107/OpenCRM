import { BadRequestException, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { JobsService } from "../jobs/jobs.service";
import { lockedTransaction } from "../common/locked-transaction";
import { lisbonDay } from "../field-rules/field-rules";
import { carryRemaining, closeSplit, loadCarry } from "./leave-carry";
import { readPolicy } from "./leave-settings.service";
import { LeaveService, LeaveViewer } from "./leave.service";

type Tx = Prisma.TransactionClient;

const num = (v: Prisma.Decimal | number | null | undefined) => (v === null || v === undefined ? 0 : Number(v));
const yearRange = (year: number) => ({ gte: new Date(Date.UTC(year, 0, 1)), lte: new Date(Date.UTC(year, 11, 31)) });

/**
 * Fecho do ano das férias (Fase 10d3, docs/plano-fase-10-modulos-adicionais.md). Fechar um ano passa o saldo positivo
 * de cada pessoa para o ano seguinte (até ao máximo da política; o resto caduca); a tarefa `leave.expire` faz caducar,
 * depois do prazo, os dias transportados que ficaram por gozar. Tudo são movimentos novos: os que lá estão não mudam.
 */
@Injectable()
export class LeaveYearService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leave: LeaveService,
    private readonly audit: AuditService,
    jobs: JobsService,
  ) {
    jobs.handle("leave.expire", () => this.expire());
  }

  private assertEnded(year: number) {
    const current = Number(lisbonDay(new Date()).slice(0, 4));
    if (year >= current) throw new BadRequestException(`O ano ${year} ainda não acabou: só se fecha um ano que já terminou`);
  }

  /** O que o fecho faria a cada pessoa: o saldo, o que passa, o que caduca e quem fica por fechar (pendentes). */
  async closePreview(year: number) {
    const policy = await readPolicy(this.prisma);
    const [users, sums, carried, pending] = await Promise.all([
      this.prisma.user.findMany({
        where: { leaveLedger: { some: { year } } },
        select: { id: true, name: true, active: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
      this.prisma.leaveLedgerEntry.groupBy({ by: ["userId"], where: { year }, _sum: { days: true } }),
      this.prisma.leaveLedgerEntry.groupBy({ by: ["userId"], where: { year, kind: "CARRY_OUT" }, _sum: { days: true } }),
      this.prisma.leaveRequest.groupBy({ by: ["userId"], where: { status: "PENDING", startDate: yearRange(year), type: { deductsBalance: true } }, _count: { _all: true } }),
    ]);
    const rows = users.map((u) => {
      const balance = num(sums.find((s) => s.userId === u.id)?._sum.days);
      const pendingCount = pending.find((p) => p.userId === u.id)?._count._all ?? 0;
      const split = pendingCount ? { carry: 0, lapse: 0 } : closeSplit(balance, -num(carried.find((c) => c.userId === u.id)?._sum.days), policy.carryOverMaxDays);
      return { user: u, balance, pending: pendingCount, ...split };
    });
    const current = Number(lisbonDay(new Date()).slice(0, 4));
    return {
      year,
      canClose: year < current,
      carryOverMaxDays: policy.carryOverMaxDays,
      carryOverUntil: policy.carryOverUntil ? `${year + 1}-${policy.carryOverUntil}` : null,
      rows,
    };
  }

  /** Fecha o ano: uma transação por pessoa (com a pessoa fechada, como os pedidos). Fechar outra vez não duplica. */
  async close(viewer: LeaveViewer, year: number) {
    this.assertEnded(year);
    const policy = await readPolicy(this.prisma);
    const expiresOn = policy.carryOverUntil ? new Date(`${year + 1}-${policy.carryOverUntil}T00:00:00Z`) : null;
    const users = await this.prisma.user.findMany({ where: { leaveLedger: { some: { year } } }, select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }] });
    let closed = 0;
    let carried = 0;
    let expired = 0;
    const skipped: Array<{ id: string; name: string; pending: number }> = [];
    for (const u of users) {
      const result = await lockedTransaction(this.prisma, async (tx) => {
        await this.leave.lockUser(tx, u.id);
        const pendingCount = await tx.leaveRequest.count({ where: { userId: u.id, status: "PENDING", startDate: yearRange(year), type: { deductsBalance: true } } });
        if (pendingCount) return { pending: pendingCount, carry: 0, lapse: 0 };
        const [sum, out] = await Promise.all([
          tx.leaveLedgerEntry.aggregate({ where: { userId: u.id, year }, _sum: { days: true } }),
          tx.leaveLedgerEntry.aggregate({ where: { userId: u.id, year, kind: "CARRY_OUT" }, _sum: { days: true } }),
        ]);
        const { carry, lapse } = closeSplit(num(sum._sum.days), -num(out._sum.days), policy.carryOverMaxDays);
        const base = { userId: u.id, createdById: viewer.userId };
        if (carry > 0) {
          await tx.leaveLedgerEntry.create({ data: { ...base, year, kind: "CARRY_OUT", days: -carry, note: `Transporte para ${year + 1}` } });
          await tx.leaveLedgerEntry.create({ data: { ...base, year: year + 1, kind: "CARRY_IN", days: carry, note: `Transporte de ${year}`, expiresOn } });
        }
        if (lapse > 0) {
          const why = policy.carryOverMaxDays === 0 ? "Fecho do ano: os dias não gozados não passam para o ano seguinte" : `Fecho do ano: acima do máximo transportado (${policy.carryOverMaxDays} dias)`;
          await tx.leaveLedgerEntry.create({ data: { ...base, year, kind: "EXPIRE", days: -lapse, note: why } });
        }
        return { pending: 0, carry, lapse };
      });
      if (result.pending) {
        skipped.push({ id: u.id, name: u.name, pending: result.pending });
        continue;
      }
      if (result.carry > 0 || result.lapse > 0) closed++;
      carried += result.carry;
      expired += result.lapse;
    }
    await this.audit.record({ action: "leave.year_closed", actorId: viewer.userId, targetType: "leave", targetId: String(year), metadata: { year, closed, carried, expired, skipped: skipped.length } });
    return { year, closed, carried, expired, skipped };
  }

  /**
   * A tarefa `leave.expire`: os transportes com o prazo passado e ainda por tratar caducam no que ficou por gozar (os
   * gozos aprovados que começaram até ao prazo comem-nos primeiro), sem passar o saldo. Um transporte todo gozado não
   * lança nada (volta a ver-se no dia seguinte, sem custo).
   */
  async expire(today = lisbonDay(new Date())) {
    const due = await this.prisma.leaveLedgerEntry.findMany({
      where: { kind: "CARRY_IN", expiresOn: { lt: new Date(`${today}T00:00:00Z`) }, expirations: { none: {} } },
      select: { userId: true, year: true },
      distinct: ["userId", "year"],
    });
    let entries = 0;
    let days = 0;
    for (const { userId, year } of due) {
      const lapsed = await lockedTransaction(this.prisma, (tx) => this.expireOne(tx, userId, year, today));
      entries += lapsed.entries;
      days += lapsed.days;
    }
    return entries ? { summary: `${entries} ${entries === 1 ? "transporte caducou" : "transportes caducaram"} (${days} dias)` } : { idle: true, summary: "Nada a caducar" };
  }

  private async expireOne(tx: Tx, userId: string, year: number, today: string) {
    await this.leave.lockUser(tx, userId);
    const state = await loadCarry(tx, userId, year, false);
    const left = carryRemaining(state.carries, state.uses);
    let balance = num((await tx.leaveLedgerEntry.aggregate({ where: { userId, year }, _sum: { days: true } }))._sum.days);
    let entries = 0;
    let days = 0;
    const due = state.carries.filter((c) => !state.settled.has(c.id) && c.expiresOn !== null && c.expiresOn < today).sort((a, b) => a.expiresOn!.localeCompare(b.expiresOn!));
    for (const c of due) {
      const amount = Math.min(left.get(c.id)!, Math.max(0, balance));
      if (amount <= 0) continue;
      const on = c.expiresOn!.split("-").reverse().join("/");
      await tx.leaveLedgerEntry.create({ data: { userId, year, kind: "EXPIRE", days: -amount, sourceId: c.id, note: `Dias transportados não gozados até ${on}` } });
      balance -= amount;
      entries++;
      days += amount;
    }
    return { entries, days };
  }
}
