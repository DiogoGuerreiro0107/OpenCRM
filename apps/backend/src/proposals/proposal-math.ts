import { Prisma, ProposalLineBilling } from "@prisma/client";

/**
 * Contas das propostas internas (Fase 8a, docs/plano-fase-8-propostas.md). Puras, com decimais exatos: cada linha é
 * arredondada a cêntimos (metade para longe do zero, como o Postgres) e os totais são as somas, por periodicidade.
 */

/** Número interno da proposta: «PI-0001» (sem valor comercial ou fiscal). */
export const proposalCode = (n: number) => `PI-${String(n).padStart(4, "0")}`;

const D = Prisma.Decimal;
type Num = number | Prisma.Decimal;
const cents = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export interface LineInput {
  quantity: Num;
  unitPrice: Num;
  discountPct: Num;
  vatRate: Num;
  unitCost: Num;
}

/** Valor da linha sem IVA (com o desconto), o IVA e o custo, cada um arredondado a cêntimos. */
export function computeLine(input: LineInput) {
  const net = cents(new D(input.quantity).times(input.unitPrice).times(new D(100).minus(input.discountPct)).dividedBy(100));
  const vat = cents(net.times(input.vatRate).dividedBy(100));
  const cost = cents(new D(input.quantity).times(input.unitCost));
  return { net, vat, cost };
}

/** Totais por periodicidade (os campos guardados na proposta). */
export function computeTotals(lines: Array<LineInput & { billing: ProposalLineBilling }>) {
  const sum = { ONE_OFF: { net: new D(0), vat: new D(0), cost: new D(0) }, MONTHLY: { net: new D(0), vat: new D(0), cost: new D(0) } };
  for (const line of lines) {
    const { net, vat, cost } = computeLine(line);
    const s = sum[line.billing];
    s.net = s.net.plus(net);
    s.vat = s.vat.plus(vat);
    s.cost = s.cost.plus(cost);
  }
  return {
    oneOffSubtotal: sum.ONE_OFF.net,
    oneOffVat: sum.ONE_OFF.vat,
    oneOffTotal: sum.ONE_OFF.net.plus(sum.ONE_OFF.vat),
    oneOffCost: sum.ONE_OFF.cost,
    monthlySubtotal: sum.MONTHLY.net,
    monthlyVat: sum.MONTHLY.vat,
    monthlyTotal: sum.MONTHLY.net.plus(sum.MONTHLY.vat),
    monthlyCost: sum.MONTHLY.cost,
  };
}

/** Margem = valor sem IVA − custo; em percentagem do valor (uma casa), sem percentagem quando o valor é zero. */
export function margin(net: Num, cost: Num) {
  const value = new D(net).minus(cost);
  const pct = new D(net).isZero() ? null : Number(value.dividedBy(net).times(100).toDecimalPlaces(1, Prisma.Decimal.ROUND_HALF_UP));
  return { margin: Number(value), marginPct: pct };
}

/**
 * Total do contrato (sem IVA) e a margem dele: únicos + mensais × meses. Só com a duração definida; sem ela, `null`.
 */
export function contractTotals(t: { oneOffSubtotal: Num; oneOffCost: Num; monthlySubtotal: Num; monthlyCost: Num }, termMonths: number | null) {
  if (!termMonths) return null;
  const net = new D(t.oneOffSubtotal).plus(new D(t.monthlySubtotal).times(termMonths));
  const cost = new D(t.oneOffCost).plus(new D(t.monthlyCost).times(termMonths));
  return { subtotal: Number(net), cost: Number(cost), ...margin(net, cost) };
}
