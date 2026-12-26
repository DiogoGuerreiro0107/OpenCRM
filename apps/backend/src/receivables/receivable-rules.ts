import { BillingReceivable } from "../billing/billing-provider";

/**
 * Regras puras das cobranças (Fase 9g, docs/plano-fase-9-extras.md): a lista do programa normalizada, o que muda numa
 * atualização, o atraso e o estado das promessas. Sem base de dados, para se testarem sozinhas.
 */

export const MAX_ID_LENGTH = 100;
export const MAX_NAME_LENGTH = 200;
export const MAX_TAX_ID_LENGTH = 30;
/** Quantos dias depois do prazo os gatilhos agendados ainda disparam (ligar uma regra não cria tarefas para dívidas antigas). */
export const TRIGGER_WINDOW_DAYS = 31;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export const isDay = (v: unknown): v is string => typeof v === "string" && DAY.test(v) && new Date(`${v}T00:00:00.000Z`).toISOString().slice(0, 10) === v;

/** Arredonda a cêntimos (como a base de dados guarda). */
export const cents = (v: number) => Math.round(v * 100) / 100;

/** Dias entre dois dias AAAA-MM-DD (b − a). */
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00.000Z`) - Date.parse(`${a}T00:00:00.000Z`)) / DAY_MS);

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** NIF para comparar: sem espaços, pontos nem hífens, em maiúsculas e sem o prefixo «PT». */
export function normalizeTaxId(v: string | null | undefined): string | null {
  if (!v) return null;
  const s = v.toUpperCase().replace(/[\s.\-]/g, "").replace(/^PT/, "");
  return s || null;
}

/** O número de uma encomenda pela referência («EN-0001», sem distinguir maiúsculas nem espaços nas pontas). */
export function orderNumberOf(reference: string | null | undefined): number | null {
  const m = /^EN-(\d{1,9})$/i.exec((reference ?? "").trim());
  return m ? Number(m[1]) : null;
}

/** Um documento em aberto, pronto a gravar. */
export interface NormalizedReceivable {
  externalId: string;
  documentNumber: string;
  issueDate: string | null;
  dueDate: string;
  total: number;
  openAmount: number;
  customerName: string | null;
  customerTaxId: string | null;
  reference: string | null;
}

const cut = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * Confere e normaliza a lista do programa. Os erros vêm todos (uma lista com erros não se aplica: um documento que
 * faltasse passava a pago). Saldos 0 ou negativos (notas de crédito, adiantamentos) não entram: contam como ignorados.
 */
export function normalizeReceivables(items: BillingReceivable[]): { documents: NormalizedReceivable[]; ignored: number; errors: string[] } {
  const documents: NormalizedReceivable[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  let ignored = 0;
  items.forEach((raw, i) => {
    const where = `documento ${i + 1}`;
    if (!raw || typeof raw !== "object") return void errors.push(`${where}: não é um documento`);
    const externalId = typeof raw.externalId === "string" ? raw.externalId.trim() : "";
    const number = typeof raw.number === "string" ? raw.number.trim() : "";
    const problems: string[] = [];
    if (!externalId || externalId.length > MAX_ID_LENGTH) problems.push(`o id externo tem de ter entre 1 e ${MAX_ID_LENGTH} caracteres`);
    if (!number || number.length > MAX_ID_LENGTH) problems.push(`o número tem de ter entre 1 e ${MAX_ID_LENGTH} caracteres`);
    if (!isDay(raw.dueDate)) problems.push("o vencimento não é uma data AAAA-MM-DD");
    if (raw.issueDate !== null && raw.issueDate !== undefined && !isDay(raw.issueDate)) problems.push("a emissão não é uma data AAAA-MM-DD");
    if (!finite(raw.openAmount)) problems.push("o valor em dívida não é um número");
    if (raw.total !== null && raw.total !== undefined && (!finite(raw.total) || raw.total < 0)) problems.push("o total não é um número positivo");
    if (problems.length) return void errors.push(`${where}: ${problems.join("; ")}`);
    if (seen.has(externalId)) return void errors.push(`${where}: o id externo «${externalId}» aparece mais de uma vez`);
    seen.add(externalId);
    const openAmount = cents(raw.openAmount);
    if (openAmount <= 0) {
      ignored++;
      return;
    }
    documents.push({
      externalId,
      documentNumber: number,
      issueDate: raw.issueDate ?? null,
      dueDate: raw.dueDate,
      total: finite(raw.total) ? cents(raw.total) : openAmount,
      openAmount,
      customerName: cut(raw.customerName, MAX_NAME_LENGTH),
      customerTaxId: cut(raw.customerTaxId, MAX_TAX_ID_LENGTH),
      reference: cut(raw.reference, MAX_ID_LENGTH),
    });
  });
  return { documents, ignored, errors };
}

export interface ExistingReceivable {
  id: string;
  externalId: string;
  status: "OPEN" | "SETTLED";
}

/**
 * O que uma atualização muda: os novos criam-se; os que já existem atualizam-se (os pagos que voltam a aparecer
 * reabrem); os em aberto que deixaram de vir ficaram pagos.
 */
export function planSync(existing: ExistingReceivable[], documents: NormalizedReceivable[]) {
  const byExternal = new Map(existing.map((e) => [e.externalId, e]));
  const listed = new Set(documents.map((d) => d.externalId));
  const create: NormalizedReceivable[] = [];
  const update: Array<{ id: string; document: NormalizedReceivable; reopen: boolean }> = [];
  for (const document of documents) {
    const found = byExternal.get(document.externalId);
    if (!found) create.push(document);
    else update.push({ id: found.id, document, reopen: found.status === "SETTLED" });
  }
  const settle = existing.filter((e) => e.status === "OPEN" && !listed.has(e.externalId)).map((e) => e.id);
  return { create, update, settle };
}

/** Dias de atraso de um documento em aberto (0 se ainda não venceu). */
export function daysOverdue(dueDate: string, today: string): number {
  return Math.max(0, daysBetween(dueDate, today));
}

export type PromiseState = "PENDING" | "KEPT" | "BROKEN";

/**
 * O estado de uma promessa: cumprida se o documento ficou pago ou o que está em dívida desceu pelo menos o prometido
 * (desde que se registou); falhada se a data passou sem isso; senão pendente.
 */
export function promiseState(
  promise: { promisedDate: string; promisedAmount: number; openAmountAtEntry: number },
  receivable: { status: "OPEN" | "SETTLED"; openAmount: number },
  today: string,
): PromiseState {
  if (receivable.status === "SETTLED") return "KEPT";
  const paid = cents(promise.openAmountAtEntry - receivable.openAmount);
  if (paid >= cents(promise.promisedAmount)) return "KEPT";
  return promise.promisedDate < today ? "BROKEN" : "PENDING";
}
