/**
 * Regras do SLA das assistências (Fase 9c, docs/plano-fase-9-extras.md): tempo de trabalho, prazos e estados. Funções
 * puras (sem base de dados), para os testes unitários.
 */

/** Horário de trabalho: dias da semana (1 = segunda … 7 = domingo) e minutos do dia (início ≤ fim), num fuso. */
export interface WorkSchedule {
  days: number[];
  startMinute: number;
  endMinute: number;
  timeZone: string;
}

export type SlaMeasure = "response" | "resolution";
export const SLA_MEASURES: SlaMeasure[] = ["response", "resolution"];

/**
 * Estado de um prazo: sem prazo; em aberto (a cumprir, em risco, falhado); feito (cumprido até ao prazo inclusive,
 * senão falhado).
 */
export type SlaState = "NONE" | "ON_TRACK" | "AT_RISK" | "BREACHED" | "MET" | "MISSED";

export const SLA_WORK_DAYS: Record<string, number[]> = {
  "mon-fri": [1, 2, 3, 4, 5],
  "mon-sat": [1, 2, 3, 4, 5, 6],
  all: [1, 2, 3, 4, 5, 6, 7],
};

/** Até 60 dias (o CHECK da base). */
export const MAX_SLA_MINUTES = 60 * 24 * 60;

const MINUTE = 60_000;
/** Guarda contra ciclos sem fim (um horário sem dias nunca acontece: a validação não o deixa chegar aqui). */
const MAX_DAYS = 3000;

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Data e hora de parede de um instante num fuso. */
export function wallClock(t: number, timeZone: string) {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(new Date(t)).map((p) => [p.type, p.value]));
  return { y: Number(parts.year), m: Number(parts.month), d: Number(parts.day), h: Number(parts.hour), min: Number(parts.minute), s: Number(parts.second) };
}

/** Diferença (ms) entre a hora de parede do fuso e o UTC, nesse instante. */
function offsetAt(t: number, timeZone: string) {
  const w = wallClock(t, timeZone);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s) - Math.floor(t / 1000) * 1000;
}

/**
 * O instante em que, no fuso, é o dia `y-m-d` ao minuto `minuteOfDay`. Numa hora que não existe (a hora avança), fica
 * depois do salto. (Os horários de trabalho começam às 6h ou depois: nunca caem nas horas da mudança.)
 */
export function zonedTime(y: number, m: number, d: number, minuteOfDay: number, timeZone: string): number {
  const guess = Date.UTC(y, m - 1, d, 0, minuteOfDay);
  const first = guess - offsetAt(guess, timeZone);
  const second = guess - offsetAt(first, timeZone);
  return Math.max(first, second);
}

/** Dia da semana (1 = segunda … 7 = domingo) de uma data de calendário. */
const weekday = (y: number, m: number, d: number) => ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;

/**
 * Soma `minutes` de trabalho a `start`: sem horário, minutos corridos; com horário, só o tempo dentro dele (a começar
 * fora do horário, conta a partir da abertura seguinte). Chegar exatamente ao fim do dia dá o fim do dia.
 */
export function addWorkingMinutes(start: Date, minutes: number, schedule: WorkSchedule | null): Date {
  if (minutes <= 0) return new Date(start);
  if (!schedule) return new Date(start.getTime() + minutes * MINUTE);
  if (schedule.days.length === 0 || schedule.endMinute <= schedule.startMinute) throw new Error("Horário de trabalho inválido");
  let remaining = minutes * MINUTE;
  const cursor = start.getTime();
  const first = wallClock(cursor, schedule.timeZone);
  let date = Date.UTC(first.y, first.m - 1, first.d);
  for (let i = 0; i < MAX_DAYS; i++, date += 86_400_000) {
    const day = new Date(date);
    const [y, m, d] = [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()];
    if (!schedule.days.includes(weekday(y, m, d))) continue;
    const open = zonedTime(y, m, d, schedule.startMinute, schedule.timeZone);
    const close = zonedTime(y, m, d, schedule.endMinute, schedule.timeZone);
    const from = Math.max(cursor, open);
    if (from >= close) continue;
    if (remaining <= close - from) return new Date(from + remaining);
    remaining -= close - from;
  }
  throw new Error("Prazo demasiado longe");
}

export interface SlaTargetMinutes {
  responseMinutes: number | null;
  resolutionMinutes: number | null;
}

export interface SlaDeadlines {
  responseDueAt: Date | null;
  responseRiskAt: Date | null;
  resolutionDueAt: Date | null;
  resolutionRiskAt: Date | null;
}

export const NO_DEADLINES: SlaDeadlines = { responseDueAt: null, responseRiskAt: null, resolutionDueAt: null, resolutionRiskAt: null };

/** Minutos até ao momento de risco: a percentagem do prazo, arredondada para baixo. */
export const riskMinutes = (minutes: number, riskPercent: number) => Math.floor((minutes * riskPercent) / 100);

/** Prazos e momentos de risco, contados de `from` (a criação da assistência). */
export function slaDeadlines(from: Date, target: SlaTargetMinutes | null, schedule: WorkSchedule | null, riskPercent: number): SlaDeadlines {
  if (!target) return { ...NO_DEADLINES };
  const due = (minutes: number | null) => (minutes ? addWorkingMinutes(from, minutes, schedule) : null);
  const risk = (minutes: number | null) => (minutes ? addWorkingMinutes(from, riskMinutes(minutes, riskPercent), schedule) : null);
  return {
    responseDueAt: due(target.responseMinutes),
    responseRiskAt: risk(target.responseMinutes),
    resolutionDueAt: due(target.resolutionMinutes),
    resolutionRiskAt: risk(target.resolutionMinutes),
  };
}

/** Estado de um prazo agora: `doneAt` é a resposta (ou o fecho, na resolução). */
export function slaState(dueAt: Date | null, riskAt: Date | null, doneAt: Date | null, now: Date): SlaState {
  if (!dueAt) return "NONE";
  if (doneAt) return doneAt.getTime() <= dueAt.getTime() ? "MET" : "MISSED";
  if (now.getTime() >= dueAt.getTime()) return "BREACHED";
  if (riskAt && now.getTime() >= riskAt.getTime()) return "AT_RISK";
  return "ON_TRACK";
}

/** O pior de vários estados em aberto (para a lista): falhado, em risco, a cumprir; sem nenhum em aberto, null. */
export function worstOpenState(states: SlaState[]): "ON_TRACK" | "AT_RISK" | "BREACHED" | null {
  if (states.includes("BREACHED")) return "BREACHED";
  if (states.includes("AT_RISK")) return "AT_RISK";
  if (states.includes("ON_TRACK")) return "ON_TRACK";
  return null;
}

/** «09:30» → 570. */
export function minuteOfDay(hhmm: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) throw new Error(`Hora inválida: ${hhmm}`);
  return Number(m[1]) * 60 + Number(m[2]);
}
