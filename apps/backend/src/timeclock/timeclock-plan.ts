import { lisbonDayOf, lisbonTimeOf, nextDay, type ClockDay } from "./timeclock-rules";

/**
 * Horários e saldo de horas do ponto (Fase 10e2), sem base de dados. O saldo é uma conta derivada dos registos, nunca
 * guardada; o registo legal são os registos do 10e1.
 */

export type ScheduleKind = "FIXED" | "FLEXIBLE" | "EXEMPT";

export interface ScheduleDayRule {
  /** 1 = segunda … 7 = domingo. */
  weekday: number;
  /** Horário fixo: minutos desde a meia-noite (hora de Lisboa). */
  startMinute: number | null;
  endMinute: number | null;
  breakMinutes: number;
  expectedMinutes: number;
}

export interface ScheduleRule {
  id: string;
  name: string;
  kind: ScheduleKind;
  toleranceMinutes: number;
  days: readonly ScheduleDayRule[];
}

export interface ScheduleAssignment {
  /** AAAA-MM-DD: vale a partir deste dia. */
  startsOn: string;
  schedule: ScheduleRule;
}

/** Uma ausência aprovada (a etiqueta já vem com o tipo, ou «Ausência» nos reservados para quem não pode ver o tipo). */
export interface LeaveSpan {
  start: string;
  end: string;
  /** Começa à tarde: o primeiro dia conta meio. */
  startHalf: boolean;
  /** Acaba ao meio-dia: o último dia conta meio. */
  endHalf: boolean;
  label: string;
}

export type Occurrence =
  | { kind: "HOLIDAY"; label: string }
  | { kind: "LEAVE"; label: string; half: boolean }
  | { kind: "NO_RECORD" }
  | { kind: "MISSING_OUT" }
  | { kind: "LATE"; minutes: number }
  | { kind: "EARLY_LEAVE"; minutes: number };

export interface PlannedDay {
  day: string;
  schedule: { id: string; name: string; kind: ScheduleKind } | null;
  /** O previsto do dia; null sem horário ou com isenção de horário. */
  expectedMinutes: number | null;
  workedMinutes: number;
  /** Trabalhado − previsto (0 dentro da tolerância); null num dia que ainda não acabou, sem previsto ou com a saída por registar. */
  balanceMinutes: number | null;
  occurrences: Occurrence[];
  /** Os registos do dia (o resumo do 10e1), se houver. */
  summary: ClockDay | null;
}

export interface PlanInput {
  from: string;
  to: string;
  /** O dia de hoje em Lisboa: só os dias antes dele têm saldo. */
  today: string;
  /** As atribuições da pessoa (qualquer ordem). */
  assignments: readonly ScheduleAssignment[];
  /** Os feriados (dia → nome); vazio com o módulo das férias desligado. */
  holidays: ReadonlyMap<string, string>;
  leave: readonly LeaveSpan[];
  /** Os dias com registos (o resumo do 10e1). */
  summaries: readonly ClockDay[];
}

/** 1 = segunda … 7 = domingo. */
export function weekdayOf(day: string): number {
  const d = new Date(`${day}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** A segunda-feira da semana do dia. */
export function weekStart(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (weekdayOf(day) - 1));
  return d.toISOString().slice(0, 10);
}

/** «HH:MM» → minutos; null se não for uma hora válida. */
export function parseHm(value: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function formatHm(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** O horário que vale num dia: o da atribuição mais recente até esse dia. */
export function scheduleOn(assignments: readonly ScheduleAssignment[], day: string): ScheduleRule | null {
  let best: ScheduleAssignment | null = null;
  for (const a of assignments) if (a.startsOn <= day && (!best || a.startsOn > best.startsOn)) best = a;
  return best?.schedule ?? null;
}

/** A ausência num dia: um dia inteiro ganha a um meio dia. */
export function leaveOn(spans: readonly LeaveSpan[], day: string): { label: string; half: boolean } | null {
  let found: { label: string; half: boolean } | null = null;
  for (const s of spans) {
    if (day < s.start || day > s.end) continue;
    const half = (day === s.start && s.startHalf) || (day === s.end && s.endHalf);
    if (!half) return { label: s.label, half: false };
    found ??= { label: s.label, half: true };
  }
  return found;
}

const minuteOf = (d: Date) => {
  const [h, m] = lisbonTimeOf(d).split(":").map(Number);
  return h * 60 + m;
};

/** O saldo arredondado pela tolerância: dentro dela, para mais ou para menos, conta 0. */
export function withTolerance(raw: number, tolerance: number): number {
  return Math.abs(raw) <= tolerance ? 0 : raw;
}

/** Os dias do mapa entre `from` e `to` (até hoje): os que têm registos e os de trabalho previsto no horário. */
export function planDays(input: PlanInput): PlannedDay[] {
  const byDay = new Map(input.summaries.map((s) => [s.day, s]));
  const last = input.to < input.today ? input.to : input.today;
  const out: PlannedDay[] = [];
  for (let day = input.from; day <= last; day = nextDay(day)) {
    const summary = byDay.get(day) ?? null;
    const schedule = scheduleOn(input.assignments, day);
    const rule = schedule && schedule.kind !== "EXEMPT" ? (schedule.days.find((d) => d.weekday === weekdayOf(day)) ?? null) : null;
    const base = rule?.expectedMinutes ?? 0;
    if (!summary && base === 0) continue;

    const occurrences: Occurrence[] = [];
    let expected: number | null = schedule && schedule.kind !== "EXEMPT" ? base : null;
    const holiday = input.holidays.get(day);
    const leave = holiday ? null : leaveOn(input.leave, day);
    if (holiday) {
      occurrences.push({ kind: "HOLIDAY", label: holiday });
      if (expected !== null) expected = 0;
    } else if (leave) {
      occurrences.push({ kind: "LEAVE", label: leave.label, half: leave.half });
      if (expected !== null) expected = leave.half ? Math.round(expected / 2) : 0;
    }

    const worked = summary?.workedMinutes ?? 0;
    const ended = day < input.today;
    if (ended && expected !== null && expected > 0 && !summary) occurrences.push({ kind: "NO_RECORD" });
    if (summary?.missingOut) occurrences.push({ kind: "MISSING_OUT" });

    // Atraso e saída antecipada: só no horário fixo, num dia inteiro de trabalho.
    if (schedule?.kind === "FIXED" && rule && rule.startMinute !== null && rule.endMinute !== null && !holiday && !leave && summary) {
      const tolerance = schedule.toleranceMinutes;
      if (summary.firstIn) {
        const late = minuteOf(summary.firstIn) - rule.startMinute;
        if (late > tolerance) occurrences.push({ kind: "LATE", minutes: late });
      }
      if (summary.lastOut && !summary.open && lisbonDayOf(summary.lastOut) === day) {
        const early = rule.endMinute - minuteOf(summary.lastOut);
        if (early > tolerance) occurrences.push({ kind: "EARLY_LEAVE", minutes: early });
      }
    }

    const balance = ended && expected !== null && !summary?.missingOut ? withTolerance(worked - expected, schedule!.toleranceMinutes) : null;
    out.push({
      day,
      schedule: schedule ? { id: schedule.id, name: schedule.name, kind: schedule.kind } : null,
      expectedMinutes: expected,
      workedMinutes: worked,
      balanceMinutes: balance,
      occurrences,
      summary,
    });
  }
  return out;
}

export interface PlanTotals {
  expectedMinutes: number;
  workedMinutes: number;
  balanceMinutes: number;
  noRecordDays: number;
  missingOutDays: number;
}

/** As somas de um conjunto de dias (uma semana, um mês). Os dias sem saldo não somam no saldo. */
export function planTotals(days: readonly PlannedDay[]): PlanTotals {
  const t: PlanTotals = { expectedMinutes: 0, workedMinutes: 0, balanceMinutes: 0, noRecordDays: 0, missingOutDays: 0 };
  for (const d of days) {
    t.expectedMinutes += d.expectedMinutes ?? 0;
    t.workedMinutes += d.workedMinutes;
    t.balanceMinutes += d.balanceMinutes ?? 0;
    if (d.occurrences.some((o) => o.kind === "NO_RECORD")) t.noRecordDays++;
    if (d.occurrences.some((o) => o.kind === "MISSING_OUT")) t.missingOutDays++;
  }
  return t;
}

/** O previsto de um dia de horário fixo; null se as horas não fizerem sentido. */
export function fixedExpected(startMinute: number, endMinute: number, breakMinutes: number): number | null {
  const expected = endMinute - startMinute - breakMinutes;
  return endMinute > startMinute && breakMinutes >= 0 && expected >= 1 ? expected : null;
}

export const OCCURRENCE_LABEL: Record<Occurrence["kind"], string> = {
  HOLIDAY: "Feriado",
  LEAVE: "Ausência",
  NO_RECORD: "Sem registo",
  MISSING_OUT: "Saída por registar",
  LATE: "Atraso",
  EARLY_LEAVE: "Saída antecipada",
};

/** Uma ocorrência em texto (para o CSV). */
export function occurrenceText(o: Occurrence): string {
  switch (o.kind) {
    case "HOLIDAY":
      return `Feriado: ${o.label}`;
    case "LEAVE":
      return o.half ? `${o.label} (meio dia)` : o.label;
    case "LATE":
      return `Atraso de ${o.minutes} min`;
    case "EARLY_LEAVE":
      return `Saída antecipada de ${o.minutes} min`;
    default:
      return OCCURRENCE_LABEL[o.kind];
  }
}
