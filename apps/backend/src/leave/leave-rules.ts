import { Role } from "@prisma/client";

/**
 * Regras puras das férias e ausências (Fase 10d1, docs/plano-fase-10-modulos-adicionais.md): contar os dias, os
 * feriados nacionais e quem decide um pedido. Sem base de dados, para se testarem sozinhas.
 */

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** «AAAA-MM-DD» → meia-noite UTC desse dia; `null` se não for um dia que exista. */
export function parseDay(value: string): Date | null {
  const m = DAY.exec(value);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === value ? d : null;
}

export const dayKey = (d: Date) => d.toISOString().slice(0, 10);

const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

export interface CountInput {
  start: Date;
  end: Date;
  unit: "WORKING_DAYS" | "CALENDAR_DAYS";
  startHalf: boolean;
  endHalf: boolean;
  /** Os feriados («AAAA-MM-DD»). */
  holidays: ReadonlySet<string>;
}

/** Um dia conta? Nos dias seguidos, todos; nos úteis, os de segunda a sexta que não são feriado. */
export function counts(day: Date, unit: CountInput["unit"], holidays: ReadonlySet<string>): boolean {
  if (unit === "CALENDAR_DAYS") return true;
  const wd = day.getUTCDay();
  return wd !== 0 && wd !== 6 && !holidays.has(dayKey(day));
}

/** Os dias de uma ausência: os que contam, menos meio dia por cada meio-dia (só se esse dia contar). */
export function countLeaveDays(input: CountInput): number {
  let total = 0;
  for (let d = input.start; d <= input.end; d = addDays(d, 1)) if (counts(d, input.unit, input.holidays)) total += 1;
  if (input.startHalf && counts(input.start, input.unit, input.holidays)) total -= 0.5;
  if (input.endHalf && counts(input.end, input.unit, input.holidays)) total -= 0.5;
  return total;
}

/** Domingo de Páscoa (calendário gregoriano; algoritmo anónimo de Meeus/Jones/Butcher). */
export function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

/**
 * Os 13 feriados nacionais obrigatórios em Portugal (a confirmar contra o Código do Trabalho). O Carnaval e o feriado
 * municipal não são obrigatórios: acrescentam-se à mão.
 */
export function nationalHolidays(year: number): Array<{ date: string; name: string }> {
  const easter = easterSunday(year);
  const fixed = (mm: number, dd: number) => dayKey(new Date(Date.UTC(year, mm - 1, dd)));
  return [
    { date: fixed(1, 1), name: "Ano Novo" },
    { date: dayKey(addDays(easter, -2)), name: "Sexta-feira Santa" },
    { date: dayKey(easter), name: "Páscoa" },
    { date: fixed(4, 25), name: "Dia da Liberdade" },
    { date: fixed(5, 1), name: "Dia do Trabalhador" },
    { date: dayKey(addDays(easter, 60)), name: "Corpo de Deus" },
    { date: fixed(6, 10), name: "Dia de Portugal" },
    { date: fixed(8, 15), name: "Assunção de Nossa Senhora" },
    { date: fixed(10, 5), name: "Implantação da República" },
    { date: fixed(11, 1), name: "Todos os Santos" },
    { date: fixed(12, 1), name: "Restauração da Independência" },
    { date: fixed(12, 8), name: "Imaculada Conceição" },
    { date: fixed(12, 25), name: "Natal" },
  ].sort((x, y) => x.date.localeCompare(y.date));
}

export interface PersonLike {
  id: string;
  managerId: string | null;
  role: Role;
  active: boolean;
}

/** Quem está acima de alguém (o responsável, o responsável dele...), do mais próximo ao mais longe. Sem ciclos. */
export function chainAbove(people: readonly PersonLike[], userId: string): string[] {
  const byId = new Map(people.map((p) => [p.id, p]));
  const out: string[] = [];
  const seen = new Set([userId]);
  let next = byId.get(userId)?.managerId ?? null;
  while (next && !seen.has(next)) {
    seen.add(next);
    out.push(next);
    next = byId.get(next)?.managerId ?? null;
  }
  return out;
}

/** Pode decidir o pedido de `requesterId`? Quem está acima dele na hierarquia, ou o Administrador; nunca o próprio. */
export function canDecide(people: readonly PersonLike[], requesterId: string, decider: { id: string; role: Role }): boolean {
  if (decider.id === requesterId) return false;
  if (decider.role === "ADMINISTRADOR") return true;
  return chainAbove(people, requesterId).includes(decider.id);
}

/** Quem pode decidir (ativos): a hierarquia acima e os Administradores, sem o próprio. */
export function deciders(people: readonly PersonLike[], requesterId: string): string[] {
  const active = new Map(people.filter((p) => p.active).map((p) => [p.id, p]));
  const above = chainAbove(people, requesterId).filter((id) => active.has(id));
  const admins = [...active.values()].filter((p) => p.role === "ADMINISTRADOR" && p.id !== requesterId).map((p) => p.id);
  return [...new Set([...above, ...admins])];
}

/** A quem se avisa de um pedido: o responsável direto, se estiver ativo; senão, os Administradores (sem o próprio). */
export function notifyTargets(people: readonly PersonLike[], requesterId: string): string[] {
  const byId = new Map(people.map((p) => [p.id, p]));
  const managerId = byId.get(requesterId)?.managerId;
  const manager = managerId ? byId.get(managerId) : undefined;
  if (manager?.active && manager.id !== requesterId) return [manager.id];
  return people.filter((p) => p.active && p.role === "ADMINISTRADOR" && p.id !== requesterId).map((p) => p.id);
}

// ------------------------------------------------------------------------------------------------- limite por equipa

export interface AbsenceSpan {
  userId: string;
  start: Date;
  end: Date;
}

export interface CrowdedDay {
  day: string;
  /** O responsável direto da equipa. */
  managerId: string;
  userIds: string[];
}

/**
 * Os dias úteis em que uma equipa (quem tem o mesmo responsável direto) tem mais de `limit` pessoas ausentes (Fase
 * 10d2). Quem não tem responsável não entra em nenhuma equipa. `range` corta os períodos (ex.: o mês do calendário).
 */
export function crowdedDays(
  spans: readonly AbsenceSpan[],
  managerOf: ReadonlyMap<string, string | null>,
  limit: number,
  holidays: ReadonlySet<string>,
  range?: { from: Date; to: Date },
): CrowdedDay[] {
  const byKey = new Map<string, { day: string; managerId: string; users: Set<string> }>();
  for (const s of spans) {
    const managerId = managerOf.get(s.userId);
    if (!managerId) continue;
    const start = range && s.start < range.from ? range.from : s.start;
    const end = range && s.end > range.to ? range.to : s.end;
    for (let d = start; d <= end; d = addDays(d, 1)) {
      if (!counts(d, "WORKING_DAYS", holidays)) continue;
      const day = dayKey(d);
      const key = `${day}|${managerId}`;
      const entry = byKey.get(key) ?? { day, managerId, users: new Set<string>() };
      entry.users.add(s.userId);
      byKey.set(key, entry);
    }
  }
  return [...byKey.values()]
    .filter((e) => e.users.size > limit)
    .map((e) => ({ day: e.day, managerId: e.managerId, userIds: [...e.users].sort() }))
    .sort((a, b) => a.day.localeCompare(b.day) || a.managerId.localeCompare(b.managerId));
}
