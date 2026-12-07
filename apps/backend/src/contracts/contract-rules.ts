import { ContractBillingPeriod, Prisma } from "@prisma/client";

/**
 * Regras dos contratos e contadores (Fase 9b, docs/plano-fase-9-extras.md), sem base de dados. Os dias são texto
 * AAAA-MM-DD (no fuso da empresa), que se compara pela ordem alfabética.
 */

/** Número legível: CT-0001. */
export const contractCode = (n: number) => `CT-${String(n).padStart(4, "0")}`;

export const PERIOD_MONTHS: Record<ContractBillingPeriod, number> = { MONTHLY: 1, QUARTERLY: 3, SEMIANNUAL: 6, ANNUAL: 12 };

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const daysInMonth = (year: number, month0: number) => new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();

/** O dia `months` meses depois, com o dia do mês de `day` (31 → último dia dos meses mais curtos). */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const total = m - 1 + months;
  const year = y + Math.floor(total / 12);
  const month0 = ((total % 12) + 12) % 12;
  return `${pad(year, 4)}-${pad(month0 + 1)}-${pad(Math.min(d, daysInMonth(year, month0)))}`;
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export interface PeriodSpec {
  startDate: string;
  endDate: string | null;
  billingPeriod: ContractBillingPeriod;
}

export interface Period {
  index: number;
  start: string;
  end: string;
}

/**
 * Período `index` (0 = o primeiro): começa no início + index × periodicidade e acaba na véspera do seguinte; o último
 * acaba no fim do contrato. `null` se começar depois do fim.
 */
export function periodAt(spec: PeriodSpec, index: number): Period | null {
  if (index < 0) return null;
  const months = PERIOD_MONTHS[spec.billingPeriod];
  const start = addMonths(spec.startDate, index * months);
  if (spec.endDate && start > spec.endDate) return null;
  let end = addDays(addMonths(spec.startDate, (index + 1) * months), -1);
  if (spec.endDate && end > spec.endDate) end = spec.endDate;
  return { index, start, end };
}

/** Índice do período que contém o dia (sem olhar para o fim do contrato); -1 antes do início. */
export function periodIndexOn(spec: PeriodSpec, day: string): number {
  if (day < spec.startDate) return -1;
  const months = PERIOD_MONTHS[spec.billingPeriod];
  const [sy, sm] = spec.startDate.split("-").map(Number);
  const [dy, dm] = day.split("-").map(Number);
  let index = Math.max(0, Math.floor(((dy - sy) * 12 + (dm - sm)) / months));
  const startOf = (i: number) => addMonths(spec.startDate, i * months);
  while (index > 0 && startOf(index) > day) index--;
  while (startOf(index + 1) <= day) index++;
  return index;
}

/** Índice do último período que já começou no dia (limitado ao fim do contrato); -1 se o contrato ainda não começou. */
export function lastStartedIndex(spec: PeriodSpec, day: string): number {
  const onDay = periodIndexOn(spec, day);
  if (onDay < 0 || !spec.endDate) return onDay;
  return Math.min(onDay, periodIndexOn(spec, spec.endDate));
}

/** Estado do contrato pelas datas. */
export type ContractState = "future" | "active" | "ended";
export function contractState(startDate: string, endDate: string | null, today: string): ContractState {
  if (startDate > today) return "future";
  if (endDate && endDate < today) return "ended";
  return "active";
}

/** Dois intervalos de dias (fim `null` = sem fim) têm algum dia em comum? */
export function rangesOverlap(aStart: string, aEnd: string | null, bStart: string, bEnd: string | null): boolean {
  return aStart <= (bEnd ?? "9999-12-31") && bStart <= (aEnd ?? "9999-12-31");
}

// ---- Leituras e páginas ----

export interface ReadingPoint {
  id: string;
  day: string;
  mono: number;
  color: number | null;
}

/**
 * A leitura cabe entre a anterior e a seguinte (por data)? Os contadores nunca descem. As cores comparam-se com a
 * anterior e a seguinte que tenham cores (`prevColor`, `nextColor`; por omissão as mesmas). Devolve a mensagem do erro
 * ou `null`.
 */
export function readingOrderError(
  value: { mono: number; color: number | null },
  prev: ReadingPoint | null,
  next: ReadingPoint | null,
  prevColor: ReadingPoint | null = prev,
  nextColor: ReadingPoint | null = next,
): string | null {
  const pt = (day: string) => day.split("-").reverse().join("/");
  if (prev && value.mono < prev.mono) return `O contador a preto não pode ser menor que o da leitura de ${pt(prev.day)} (${prev.mono})`;
  if (prevColor && value.color !== null && prevColor.color !== null && value.color < prevColor.color) {
    return `O contador a cores não pode ser menor que o da leitura de ${pt(prevColor.day)} (${prevColor.color})`;
  }
  if (next && value.mono > next.mono) return `O contador a preto não pode ser maior que o da leitura de ${pt(next.day)} (${next.mono})`;
  if (nextColor && value.color !== null && nextColor.color !== null && value.color > nextColor.color) {
    return `O contador a cores não pode ser maior que o da leitura de ${pt(nextColor.day)} (${nextColor.color})`;
  }
  return null;
}

/** OK = com leitura anterior; FIRST = sem anterior (conta desde a primeira do período); MISSING = sem leitura no período. */
export type UsageState = "OK" | "FIRST" | "MISSING";

export interface Usage {
  state: UsageState;
  start: ReadingPoint | null;
  end: ReadingPoint | null;
  monoPages: number;
  colorPages: number;
}

/**
 * Páginas de um equipamento num período. `baseline` = a leitura inicial (a final do período anterior fechado ou a
 * última antes do período); `inPeriod` = as leituras dentro do período, por data. A final é a última do período; sem
 * leitura inicial, conta desde a primeira do período. As cores só contam com as duas leituras com cores.
 */
export function usageOf(baseline: ReadingPoint | null, inPeriod: ReadingPoint[]): Usage {
  if (inPeriod.length === 0) return { state: "MISSING", start: baseline, end: null, monoPages: 0, colorPages: 0 };
  const end = inPeriod[inPeriod.length - 1];
  const start = baseline ?? inPeriod[0];
  const colorPages = start.color !== null && end.color !== null ? end.color - start.color : 0;
  return { state: baseline ? "OK" : "FIRST", start, end, monoPages: end.mono - start.mono, colorPages };
}

// ---- Contas ----

const D = Prisma.Decimal;
type Num = number | string | Prisma.Decimal;
const cents = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export interface Terms {
  fee: Num;
  includedMono: number;
  includedColor: number;
  priceMono: Num;
  priceColor: Num;
}

/**
 * Contas do período: páginas a mais = páginas − incluídas (nunca negativo), por cor; valor de cada cor arredondado a
 * cêntimos (metade para cima); total = renda + valores. Sem IVA.
 */
export function periodTotals(terms: Terms, usages: Array<{ monoPages: number; colorPages: number }>) {
  const monoPages = usages.reduce((sum, u) => sum + u.monoPages, 0);
  const colorPages = usages.reduce((sum, u) => sum + u.colorPages, 0);
  const excessMono = Math.max(0, monoPages - terms.includedMono);
  const excessColor = Math.max(0, colorPages - terms.includedColor);
  const excessAmount = cents(new D(excessMono).times(terms.priceMono)).plus(cents(new D(excessColor).times(terms.priceColor)));
  return { monoPages, colorPages, excessMono, excessColor, excessAmount, total: new D(terms.fee).plus(excessAmount) };
}
