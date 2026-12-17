/**
 * Datas no motor (Fase F2a). Uma data é «de relógio»: um `Date` cujos campos UTC são a data e hora de Lisboa. As
 * contas de dias fazem-se nesses campos, sem fuso nem mudança da hora.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const LISBON = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Lisbon",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** A data de relógio de Lisboa de um instante. */
export function lisbonClock(instant: Date): Date {
  const parts: Record<string, number> = {};
  for (const p of LISBON.formatToParts(instant)) if (p.type !== "literal") parts[p.type] = Number(p.value);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, instant.getUTCMilliseconds()));
}

/** O instante de uma data de relógio de Lisboa (na hora que se repete ao mudar para o inverno, a primeira). */
export function fromLisbonClock(clock: Date): Date {
  const offset = (at: Date) => lisbonClock(at).getTime() - at.getTime();
  let guess = new Date(clock.getTime() - offset(clock));
  guess = new Date(clock.getTime() - offset(guess));
  return guess;
}

/** O dia (meia-noite) de uma data de relógio. */
export const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
export const hasTime = (d: Date) => d.getTime() !== startOfDay(d).getTime();
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY_MS);
/** Diferença em dias de calendário (b - a). */
export const daysBetween = (a: Date, b: Date) => Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / DAY_MS);

/** Soma meses; o dia passa ao último do mês se não existir (31/1 + 1 mês = 28/2 ou 29/2). */
export function addMonths(d: Date, n: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
}
export const endOfMonth = (d: Date, months = 0) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0));

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher, calendário gregoriano). */
export function easter(year: number): Date {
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

const FIXED_HOLIDAYS = ["01-01", "04-25", "05-01", "06-10", "08-15", "10-05", "11-01", "12-01", "12-08", "12-25"];
const holidayCache = new Map<number, Set<string>>();

/** Feriados nacionais de Portugal de um ano (AAAA-MM-DD): os fixos, a Sexta-feira Santa, a Páscoa e o Corpo de Deus. */
export function holidays(year: number): Set<string> {
  let set = holidayCache.get(year);
  if (!set) {
    const e = easter(year);
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    set = new Set([...FIXED_HOLIDAYS.map((md) => `${String(year).padStart(4, "0")}-${md}`), iso(addDays(e, -2)), iso(e), iso(addDays(e, 60))]);
    holidayCache.set(year, set);
  }
  return set;
}

export const isHoliday = (d: Date) => holidays(d.getUTCFullYear()).has(startOfDay(d).toISOString().slice(0, 10));
export const isWeekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;
export const isWorkday = (d: Date) => !isWeekend(d) && !isHoliday(d);

/** Soma dias úteis (sem fins de semana nem feriados); o dia de partida não conta. Negativo = para trás. */
export function addWorkdays(d: Date, n: number): Date {
  let out = d;
  const step = n < 0 ? -1 : 1;
  for (let left = Math.abs(Math.trunc(n)); left > 0; ) {
    out = addDays(out, step);
    if (isWorkday(out)) left--;
  }
  return out;
}

/** Dias úteis entre duas datas, contando as duas (como o DIATRABALHOTOTAL do Excel); negativo se b < a. */
export function workdaysBetween(a: Date, b: Date): number {
  const from = startOfDay(a);
  const to = startOfDay(b);
  const sign = to.getTime() < from.getTime() ? -1 : 1;
  const [lo, hi] = sign < 0 ? [to, from] : [from, to];
  let count = 0;
  for (let d = lo; d.getTime() <= hi.getTime(); d = addDays(d, 1)) if (isWorkday(d)) count++;
  return sign * count;
}

/** 1 = segunda … 7 = domingo. */
export const weekday = (d: Date) => ((d.getUTCDay() + 6) % 7) + 1;
