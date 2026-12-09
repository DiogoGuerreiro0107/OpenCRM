import { RecurrenceFrequency, RecurrenceMode } from "@prisma/client";
import { addDays, addMonths } from "../contracts/contract-rules";
import { dayIn } from "../common/time-zone";
import { wallClock, zonedTime } from "../sla/sla-rules";

/** Regras das tarefas recorrentes (Fase 9d, docs/plano-fase-9-extras.md): contas de datas, sem base de dados. */

export const MAX_INTERVAL = 99;
export const MAX_LEAD_DAYS = 365;
export const MAX_OCCURRENCES = 999;
/** Tarefas que uma série cria no máximo numa passagem da tarefa agendada. */
export const MAX_PER_RUN = 50;
/** Guarda contra ciclos sem fim ao saltar datas perdidas (100 anos de dias). */
const MAX_SKIPPED = 36_600;

/** O dia `steps` intervalos depois de `day` (mês e ano guardam o dia: 31 → último dia dos meses mais curtos). */
export function shiftDay(day: string, frequency: RecurrenceFrequency, steps: number): string {
  switch (frequency) {
    case "DAILY":
      return addDays(day, steps);
    case "WEEKLY":
      return addDays(day, 7 * steps);
    case "MONTHLY":
      return addMonths(day, steps);
    case "YEARLY":
      return addMonths(day, 12 * steps);
  }
}

/** O instante do dia `day` à hora de parede que `timeOf` tem no fuso (a hora mantém-se na mudança da hora). */
export function atTimeOf(day: string, timeOf: Date, timeZone: string): Date {
  const w = wallClock(timeOf.getTime(), timeZone);
  const [y, m, d] = day.split("-").map(Number);
  return new Date(zonedTime(y, m, d, w.h * 60 + w.min, timeZone) + w.s * 1000 + (timeOf.getTime() % 1000));
}

/** No calendário: o prazo `step` intervalos depois da âncora (conta-se sempre da âncora, sem arrastar o dia). */
export function scheduledDue(anchor: Date, frequency: RecurrenceFrequency, interval: number, step: number, timeZone: string): Date {
  return atTimeOf(shiftDay(dayIn(anchor, timeZone), frequency, interval * step), anchor, timeZone);
}

/** Quando a anterior fecha: o dia do fecho mais um intervalo, à hora do prazo da que fechou. */
export function dueAfterClose(closedAt: Date, previousDue: Date, frequency: RecurrenceFrequency, interval: number, timeZone: string): Date {
  return atTimeOf(shiftDay(dayIn(closedAt, timeZone), frequency, interval), previousDue, timeZone);
}

export interface RecurrenceEnd {
  /** Último dia (AAAA-MM-DD) em que pode cair um prazo. */
  endDate: string | null;
  maxOccurrences: number | null;
}

/** A tarefa n.º `number` com este prazo ainda cabe na série? */
export function withinEnd(due: Date, number: number, end: RecurrenceEnd, timeZone: string): boolean {
  if (end.maxOccurrences !== null && number > end.maxOccurrences) return false;
  if (end.endDate !== null && dayIn(due, timeZone) > end.endDate) return false;
  return true;
}

export interface ScheduleState extends RecurrenceEnd {
  frequency: RecurrenceFrequency;
  interval: number;
  leadDays: number;
  anchorDueAt: Date;
  /** Intervalos depois da âncora da tarefa seguinte. */
  nextStep: number;
  /** Quantas tarefas a série já criou (o n.º da última). */
  occurrences: number;
}

export interface SchedulePlan {
  /** As tarefas a criar agora, por ordem. */
  create: Array<{ number: number; due: Date }>;
  nextStep: number;
  nextDueAt: Date;
  /** Chegou ao fim (data final ou n.º máximo). */
  finished: boolean;
}

/**
 * No calendário, numa passagem em `today` (AAAA-MM-DD, no fuso): os prazos de dias que já passaram saltam-se (não se
 * criam tarefas atrasadas); criam-se as que faltam `leadDays` dias ou menos para o prazo, até `MAX_PER_RUN`. Antes de
 * cada uma, o fim da série.
 */
export function planSchedule(state: ScheduleState, today: string, timeZone: string): SchedulePlan {
  const due = (step: number) => scheduledDue(state.anchorDueAt, state.frequency, state.interval, step, timeZone);
  const create: SchedulePlan["create"] = [];
  let step = state.nextStep;
  let next = due(step);
  for (let skipped = 0; skipped <= MAX_SKIPPED; ) {
    const number = state.occurrences + create.length + 1;
    if (!withinEnd(next, number, state, timeZone)) return { create, nextStep: step, nextDueAt: next, finished: true };
    const day = dayIn(next, timeZone);
    if (day < today) skipped++;
    else if (addDays(day, -state.leadDays) <= today && create.length < MAX_PER_RUN) create.push({ number, due: next });
    else break;
    step++;
    next = due(step);
  }
  return { create, nextStep: step, nextDueAt: next, finished: false };
}

const UNITS: Record<RecurrenceFrequency, [string, string, string]> = {
  DAILY: ["todos os dias", "dia", "dias"],
  WEEKLY: ["todas as semanas", "semana", "semanas"],
  MONTHLY: ["todos os meses", "mês", "meses"],
  YEARLY: ["todos os anos", "ano", "anos"],
};

/** «todos os meses», «a cada 2 semanas». */
export function everyText(frequency: RecurrenceFrequency, interval: number) {
  const [each, , plural] = UNITS[frequency];
  return interval === 1 ? each : `a cada ${interval} ${plural}`;
}

const dayText = (day: string) => {
  const [y, m, d] = day.split("-");
  return `${Number(d)}/${Number(m)}/${y}`;
};

/** Resumo para a timeline: «Repete-se todos os meses, no calendário (7 dias antes), até 31/12/2027». */
export function recurrenceSummary(r: { frequency: RecurrenceFrequency; interval: number; mode: RecurrenceMode; leadDays: number; endDate: string | null; maxOccurrences: number | null }) {
  const when =
    r.mode === "AFTER_CLOSE"
      ? "quando a anterior fecha"
      : r.leadDays === 0
        ? "no calendário"
        : `no calendário (${r.leadDays} ${r.leadDays === 1 ? "dia" : "dias"} antes)`;
  const end = r.endDate ? `, até ${dayText(r.endDate)}` : r.maxOccurrences ? `, ${r.maxOccurrences} ${r.maxOccurrences === 1 ? "vez" : "vezes"}` : "";
  return `Repete-se ${everyText(r.frequency, r.interval)}, ${when}${end}`;
}
