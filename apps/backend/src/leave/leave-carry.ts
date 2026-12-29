import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { dayKey } from "./leave-rules";

/**
 * Fecho do ano das férias (Fase 10d3, docs/plano-fase-10-modulos-adicionais.md): os dias do primeiro ano, o que passa
 * para o ano seguinte e o que caduca. As regras puras ficam aqui (testadas sozinhas); os serviços só leem e lançam.
 */

type Db = PrismaService | Prisma.TransactionClient;

/** Arredonda para baixo ao meio dia (os saldos são inteiros ou meios dias). */
const halfDown = (n: number) => Math.floor(n * 2) / 2;

/**
 * Os dias do primeiro ano: os dias por mês completo desde a admissão até ao fim do ano, sem passar o máximo. Entrou a
 * 1 de março: 10 meses; a 15 de março: 9. `null` = não é o primeiro ano (entrou antes); 0 = entrou depois desse ano.
 */
export function firstYearDays(hiredOn: Date, year: number, perMonth: number, max: number): number | null {
  const hiredYear = hiredOn.getUTCFullYear();
  if (hiredYear < year) return null;
  if (hiredYear > year) return 0;
  const months = (hiredOn.getUTCDate() === 1 ? 12 : 11) - hiredOn.getUTCMonth();
  return Math.min(max, halfDown(perMonth * months));
}

/** O que o fecho faz a um saldo: quanto passa para o ano seguinte e quanto caduca (acima do máximo). */
export function closeSplit(balance: number, alreadyCarried: number, maxCarry: number | null): { carry: number; lapse: number } {
  if (balance <= 0) return { carry: 0, lapse: 0 };
  const room = maxCarry === null ? balance : Math.max(0, maxCarry - alreadyCarried);
  const carry = Math.min(balance, room);
  return { carry, lapse: balance - carry };
}

export interface Carry {
  id: string;
  days: number;
  /** AAAA-MM-DD; `null` = não caduca. */
  expiresOn: string | null;
}

export interface CarryUse {
  /** Primeiro dia do gozo (AAAA-MM-DD). */
  start: string;
  days: number;
}

/**
 * O que fica por gozar de cada transporte. Os dias transportados gastam-se primeiro: cada gozo come, pela ordem dos
 * prazos, os transportes que ainda não tinham caducado no dia em que começa.
 */
export function carryRemaining(carries: readonly Carry[], uses: readonly CarryUse[]): Map<string, number> {
  const order = [...carries].sort((a, b) => (a.expiresOn ?? "9999-12-31").localeCompare(b.expiresOn ?? "9999-12-31") || a.id.localeCompare(b.id));
  const left = new Map(order.map((c) => [c.id, c.days]));
  for (const use of [...uses].sort((a, b) => a.start.localeCompare(b.start))) {
    let need = use.days;
    for (const c of order) {
      if (need <= 0) break;
      if (c.expiresOn !== null && c.expiresOn < use.start) continue;
      const take = Math.min(need, left.get(c.id)!);
      left.set(c.id, left.get(c.id)! - take);
      need -= take;
    }
  }
  return left;
}

/**
 * Os transportes de uma pessoa num ano (todos: os já tratados contam para a ordem) e os gozos aprovados que descontam;
 * com `pending`, também os pedidos pendentes (menos `exceptRequestId`). `settled` = os que já caducaram.
 */
export async function loadCarry(db: Db, userId: string, year: number, pending: boolean, exceptRequestId?: string) {
  const range = { gte: new Date(Date.UTC(year, 0, 1)), lte: new Date(Date.UTC(year, 11, 31)) };
  const [entries, requests] = await Promise.all([
    db.leaveLedgerEntry.findMany({
      where: { userId, year, kind: "CARRY_IN" },
      select: { id: true, days: true, expiresOn: true, expirations: { select: { id: true } } },
    }),
    db.leaveRequest.findMany({
      where: {
        userId,
        startDate: range,
        type: { deductsBalance: true },
        status: pending ? { in: ["APPROVED", "PENDING"] } : "APPROVED",
        ...(exceptRequestId ? { id: { not: exceptRequestId } } : {}),
      },
      select: { startDate: true, days: true },
    }),
  ]);
  const carries: Carry[] = entries.map((e) => ({ id: e.id, days: Number(e.days), expiresOn: e.expiresOn ? dayKey(e.expiresOn) : null }));
  const uses: CarryUse[] = requests.map((r) => ({ start: dayKey(r.startDate), days: Number(r.days) }));
  const settled = new Set(entries.filter((e) => e.expirations.length > 0).map((e) => e.id));
  return { carries, uses, settled };
}

/** Os dias transportados que caducam antes de `day` e ainda estão por gozar (os já tratados não contam). */
export function expiringBefore(state: Awaited<ReturnType<typeof loadCarry>>, day: string): { days: number; on: string | null } {
  const left = carryRemaining(state.carries, state.uses);
  const due = state.carries.filter((c) => !state.settled.has(c.id) && c.expiresOn !== null && c.expiresOn < day && left.get(c.id)! > 0);
  return { days: due.reduce((t, c) => t + left.get(c.id)!, 0), on: due.map((c) => c.expiresOn!).sort()[0] ?? null };
}
