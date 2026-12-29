/**
 * Regras puras do ponto (Fase 10e1, docs/plano-fase-10-modulos-adicionais.md): a sequência dos registos, os dias e a
 * hora de Lisboa. Sem base de dados, para se testarem sozinhas.
 */

export type ClockKind = "IN" | "BREAK_START" | "BREAK_END" | "OUT" | "MISSING_OUT";
export type ClockState = "OFF" | "WORKING" | "BREAK";

export interface ClockMark {
  id: string;
  kind: ClockKind;
  at: Date;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const KIND_LABELS: Record<ClockKind, string> = {
  IN: "Entrada",
  BREAK_START: "Pausa",
  BREAK_END: "Regresso da pausa",
  OUT: "Saída",
  MISSING_OUT: "Saída por registar",
};

/** O estado depois de um registo, ou `null` se a passagem não é permitida. */
export function nextState(state: ClockState, kind: ClockKind): ClockState | null {
  switch (kind) {
    case "IN":
      return state === "OFF" ? "WORKING" : null;
    case "BREAK_START":
      return state === "WORKING" ? "BREAK" : null;
    case "BREAK_END":
      return state === "BREAK" ? "WORKING" : null;
    case "OUT":
    case "MISSING_OUT":
      return state === "OFF" ? null : "OFF";
  }
}

/** O que se pode registar a seguir (o próprio; a saída por registar é só do sistema). */
export function allowedNext(state: ClockState): ClockKind[] {
  if (state === "OFF") return ["IN"];
  if (state === "WORKING") return ["BREAK_START", "OUT"];
  return ["BREAK_END", "OUT"];
}

// ------------------------------------------------------------------------------------------------- hora de Lisboa

const PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Lisbon",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function lisbonParts(d: Date) {
  const p = Object.fromEntries(PARTS.formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** O dia em Lisboa («AAAA-MM-DD»). */
export const lisbonDayOf = (d: Date) => lisbonParts(d).day;
/** A hora em Lisboa («HH:MM»). */
export const lisbonTimeOf = (d: Date) => lisbonParts(d).time;
/** Dia e hora em Lisboa, para as mensagens: «05/03 08:58». */
export const lisbonShort = (d: Date) => {
  const p = lisbonParts(d);
  return `${p.day.slice(8, 10)}/${p.day.slice(5, 7)} ${p.time}`;
};

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * «AAAA-MM-DD» e «HH:MM» em hora de Lisboa → o instante (UTC). Uma hora que não existe (o salto da mudança da hora em
 * março) dá `"gap"`; uma que existe duas vezes (o recuo em outubro) é a primeira (a de verão). `null` se não for uma
 * data ou hora válida.
 */
export function lisbonToUtc(day: string, time: string): Date | "gap" | null {
  const d = DAY.exec(day);
  const t = TIME.exec(time);
  if (!d || !t) return null;
  const naive = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]));
  if (new Date(naive).toISOString().slice(0, 10) !== day) return null;
  // Lisboa está a UTC+0 ou UTC+1: experimenta primeiro +1 (verão, o primeiro dos dois instantes) e depois +0.
  for (const offset of [1, 0]) {
    const candidate = new Date(naive - offset * HOUR);
    const p = lisbonParts(candidate);
    if (p.day === day && p.time === time) return candidate;
  }
  return "gap";
}

/** O dia seguinte («AAAA-MM-DD»). */
export function nextDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** O primeiro instante de um dia de Lisboa (a meia-noite existe sempre: as mudanças da hora são à 1h e às 2h). */
export function lisbonDayStart(day: string): Date {
  return lisbonToUtc(day, "00:00") as Date;
}

// ------------------------------------------------------------------------------------------------- a sequência

export interface SequenceProblem {
  /** O registo onde a sequência falha. */
  at: Date;
  message: string;
}

const STATE_TEXT: Record<ClockState, string> = { OFF: "fora", WORKING: "a trabalhar", BREAK: "em pausa" };

/**
 * Valida uma sequência (ordenada pela hora). Começa fora; pode acabar num turno aberto. Recusa:
 *  - as passagens que não existem;
 *  - dois registos no mesmo minuto;
 *  - um turno com saída mais longo do que `maxShiftHours`.
 */
export function checkSequence(marks: readonly ClockMark[], maxShiftHours: number): SequenceProblem | null {
  let state: ClockState = "OFF";
  let shiftStart: Date | null = null;
  let previous: ClockMark | null = null;
  for (const m of marks) {
    if (previous && Math.floor(previous.at.getTime() / MINUTE) === Math.floor(m.at.getTime() / MINUTE)) {
      return { at: m.at, message: `Já há um registo às ${lisbonShort(m.at)}: dois registos não ficam no mesmo minuto` };
    }
    const next = nextState(state, m.kind);
    if (!next) {
      const why =
        m.kind === "IN"
          ? `Já há uma entrada aberta desde ${lisbonShort(shiftStart!)}`
          : `Às ${lisbonShort(m.at)} estava ${STATE_TEXT[state]}`;
      return { at: m.at, message: `${why}: não pode haver «${KIND_LABELS[m.kind]}» às ${lisbonShort(m.at)}` };
    }
    if (m.kind === "IN") shiftStart = m.at;
    if (m.kind === "OUT" && shiftStart && m.at.getTime() - shiftStart.getTime() > maxShiftHours * HOUR) {
      return { at: m.at, message: `O turno de ${lisbonShort(shiftStart)} a ${lisbonShort(m.at)} passa de ${maxShiftHours} horas` };
    }
    if (next === "OFF") shiftStart = null;
    state = next;
    previous = m;
  }
  return null;
}

/** O estado no fim da sequência, e desde quando (o último registo) e a entrada do turno aberto. */
export function stateAfter(marks: readonly ClockMark[]): { state: ClockState; since: Date | null; shiftStart: Date | null } {
  let state: ClockState = "OFF";
  let since: Date | null = null;
  let shiftStart: Date | null = null;
  for (const m of marks) {
    const next = nextState(state, m.kind);
    if (!next) continue;
    if (m.kind === "IN") shiftStart = m.at;
    if (next === "OFF") shiftStart = null;
    state = next;
    since = m.at;
  }
  return { state, since, shiftStart };
}

/** O turno aberto é um esquecimento? (aberto há mais de `maxShiftHours`). */
export function isForgotten(shiftStart: Date | null, now: Date, maxShiftHours: number): boolean {
  return !!shiftStart && now.getTime() - shiftStart.getTime() > maxShiftHours * HOUR;
}

/** Ordena pela hora (o id desempata, para a ordem ser sempre a mesma). */
export function sortMarks<T extends ClockMark>(marks: readonly T[]): T[] {
  return [...marks].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
}

export interface CorrectionShape {
  replacesEntryId: string | null;
  newKind: ClockKind | null;
  newAt: Date | null;
}

/** A sequência depois de aplicar uma correção: tira o registo substituído e junta o novo (com o id `"novo"`). */
export function applyCorrection(marks: readonly ClockMark[], c: CorrectionShape): ClockMark[] {
  const kept = c.replacesEntryId ? marks.filter((m) => m.id !== c.replacesEntryId) : [...marks];
  if (c.newKind && c.newAt) kept.push({ id: "novo", kind: c.newKind, at: c.newAt });
  return sortMarks(kept);
}

// ------------------------------------------------------------------------------------------------- os dias

export interface ClockDay {
  /** O dia em Lisboa da entrada do turno. */
  day: string;
  firstIn: Date | null;
  lastOut: Date | null;
  /** Minutos trabalhados e em pausa (os troços que acabam numa saída por registar não contam). */
  workedMinutes: number;
  breakMinutes: number;
  shifts: number;
  /** Um turno ainda aberto (conta até agora). */
  open: boolean;
  /** Um turno com a saída por registar. */
  missingOut: boolean;
  /** Os registos do dia (todos os dos turnos que começaram neste dia). */
  entryIds: string[];
}

const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.floor((b.getTime() - a.getTime()) / MINUTE));

/**
 * Os dias de uma sequência (válida, ordenada). Cada turno conta no dia da entrada. Um troço aberto conta até `now`; um
 * troço que acaba numa saída por registar não conta (a hora não se sabe).
 */
export function summarizeDays(marks: readonly ClockMark[], now: Date): ClockDay[] {
  const days = new Map<string, ClockDay>();
  let state: ClockState = "OFF";
  let current: ClockDay | null = null;
  let segmentStart: Date | null = null;
  for (const m of marks) {
    const next = nextState(state, m.kind);
    if (!next) continue;
    if (m.kind === "IN") {
      const day = lisbonDayOf(m.at);
      current = days.get(day) ?? { day, firstIn: m.at, lastOut: null, workedMinutes: 0, breakMinutes: 0, shifts: 0, open: false, missingOut: false, entryIds: [] };
      days.set(day, current);
      current.shifts += 1;
    } else if (current && segmentStart) {
      if (m.kind === "MISSING_OUT") current.missingOut = true;
      else if (state === "WORKING") current.workedMinutes += minutesBetween(segmentStart, m.at);
      else current.breakMinutes += minutesBetween(segmentStart, m.at);
      if (m.kind === "OUT") current.lastOut = m.at;
    }
    current?.entryIds.push(m.id);
    segmentStart = next === "OFF" ? null : m.at;
    state = next;
    if (next === "OFF") current = null;
  }
  if (current && segmentStart) {
    current.open = true;
    if (state === "WORKING") current.workedMinutes += minutesBetween(segmentStart, now);
    else current.breakMinutes += minutesBetween(segmentStart, now);
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
}

// ------------------------------------------------------------------------------------------------- quem decide

export interface ClockPerson {
  id: string;
  managerId: string | null;
  role: string;
  active: boolean;
}

/** Quem está acima de alguém (o responsável, o responsável dele...). Sem ciclos. */
function chainAbove(people: readonly ClockPerson[], userId: string): string[] {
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

/**
 * Pode decidir as correções de `userId`? Quem está acima na hierarquia e quem tem a área `timeclock` (`areaRoles`);
 * nunca o próprio. O Administrador não decide só por ser Administrador (privacidade acima do papel).
 */
export function canDecideClock(people: readonly ClockPerson[], userId: string, decider: { id: string; role: string }, areaRoles: readonly string[]): boolean {
  if (decider.id === userId) return false;
  return areaRoles.includes(decider.role) || chainAbove(people, userId).includes(decider.id);
}

/** Quem pode decidir (ativos): a hierarquia acima e quem tem a área, sem o próprio. */
export function clockDeciders(people: readonly ClockPerson[], userId: string, areaRoles: readonly string[]): string[] {
  return people.filter((p) => p.active && canDecideClock(people, userId, p, areaRoles)).map((p) => p.id);
}

/** A quem se avisa de uma correção pedida: o responsável direto, se estiver ativo; senão, quem tem a área. */
export function clockNotifyTargets(people: readonly ClockPerson[], userId: string, areaRoles: readonly string[]): string[] {
  const byId = new Map(people.map((p) => [p.id, p]));
  const manager = byId.get(byId.get(userId)?.managerId ?? "");
  if (manager?.active && manager.id !== userId) return [manager.id];
  return people.filter((p) => p.active && p.id !== userId && areaRoles.includes(p.role)).map((p) => p.id);
}
