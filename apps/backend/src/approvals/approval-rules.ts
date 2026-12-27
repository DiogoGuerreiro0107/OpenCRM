import { createHash } from "node:crypto";

/**
 * Regras puras das aprovações (Fase 9h, docs/plano-fase-9-extras.md): o que dispara uma aprovação e a impressão
 * digital do que foi aprovado. Sem base de dados, para se testarem sozinhas.
 */

export type ApprovalReasonKind = "amount" | "margin" | "field";

export interface ApprovalReason {
  kind: ApprovalReasonKind;
  text: string;
}

export interface PolicyLike {
  amountAbove: number | null;
  marginBelow: number | null;
  flagField: { id: string; label: string } | null;
}

export interface Figures {
  /** Valor sem IVA (nas propostas, o do contrato). */
  amount: number;
  /** Margem em % sobre o valor; null sem custos (não dispara) ou nas encomendas. */
  marginPct: number | null;
  /** O valor do campo sim/não da regra (null se não tiver). */
  flag: boolean | null;
}

const money = (v: number) => new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR" }).format(v);
const pct = (v: number) => `${new Intl.NumberFormat("pt-PT", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v)} %`;

/** As condições da regra que o registo cumpre (vazio: não precisa de aprovação). */
export function approvalReasons(policy: PolicyLike | null, f: Figures): ApprovalReason[] {
  if (!policy) return [];
  const reasons: ApprovalReason[] = [];
  if (policy.amountAbove !== null && f.amount > policy.amountAbove) {
    reasons.push({ kind: "amount", text: `Valor ${money(f.amount)} acima de ${money(policy.amountAbove)}` });
  }
  if (policy.marginBelow !== null && f.marginPct !== null && f.marginPct < policy.marginBelow) {
    reasons.push({ kind: "margin", text: `Margem ${pct(f.marginPct)} abaixo de ${pct(policy.marginBelow)}` });
  }
  if (policy.flagField && f.flag === true) reasons.push({ kind: "field", text: `«${policy.flagField.label}» está a sim` });
  return reasons;
}

/** Para quem não vê custos: a margem sem números. */
export function hideMargins(reasons: ApprovalReason[]): ApprovalReason[] {
  return reasons.map((r) => (r.kind === "margin" ? { kind: r.kind, text: "Margem abaixo do mínimo" } : r));
}

/** Valor e margem de uma proposta: a única mais a mensal × prazo (sem prazo, uma mensalidade). Sem custos, sem margem. */
export function proposalFigures(t: { oneOffSubtotal: number; oneOffCost: number; monthlySubtotal: number; monthlyCost: number; termMonths: number | null }) {
  const months = t.termMonths && t.termMonths > 0 ? t.termMonths : 1;
  const amount = round2(t.oneOffSubtotal + t.monthlySubtotal * months);
  const cost = round2(t.oneOffCost + t.monthlyCost * months);
  const marginPct = cost > 0 && amount > 0 ? Math.round(((amount - cost) / amount) * 10000) / 100 : null;
  return { amount, marginPct };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Valores com o mesmo texto venham como número, texto ou Decimal (12.5 = "12.50"). */
function canonical(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "object" && value !== null && "toFixed" in value && typeof (value as { toFixed: unknown }).toFixed === "function") {
    return Number((value as { toString(): string }).toString());
  }
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as object)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

/** Impressão digital do que se aprova: muda se mudar o cliente, uma linha, um preço, um custo ou o prazo. */
export function fingerprint(data: unknown): string {
  return createHash("sha256").update(JSON.stringify(canonical(data))).digest("hex");
}
