import { Prisma } from "@prisma/client";
import { BillingDocumentRequest, BillingRelatedDocument } from "./billing-provider";

/** Regras puras da fila de pedidos de fatura (Fase 7a). */

/** A encomenda (com o cliente) como vem da base de dados, só com o que o pedido usa. */
export interface OrderForBilling {
  code: string;
  customerReference: string | null;
  deliveryAddress: string | null;
  notes: string | null;
  subtotal: number;
  vatTotal: number;
  total: number;
  company: {
    name: string;
    legalName: string | null;
    taxId: string | null;
    email: string | null;
    address: string | null;
    postalCode: string | null;
    city: string | null;
    country: string | null;
  } | null;
  contact: { name: string; email: string | null } | null;
  lines: Array<{ sku: string | null; description: string; quantity: number; unitPrice: number; discountPct: number; vatRate: number; lineTotal: number }>;
}

const text = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

/**
 * O pedido canónico de uma encomenda: o cliente é a empresa (nome fiscal se houver, morada, NIF) ou, sem empresa, o
 * contacto (sem NIF nem morada); as linhas e os totais tal como estão na encomenda agora.
 */
export function buildBillingDocument(order: OrderForBilling, idempotencyKey: string): BillingDocumentRequest {
  const c = order.company;
  const customer = c
    ? {
        name: text(c.legalName) ?? c.name,
        taxId: text(c.taxId),
        email: text(c.email) ?? text(order.contact?.email),
        address: text(c.address),
        postalCode: text(c.postalCode),
        city: text(c.city),
        country: text(c.country),
      }
    : { name: order.contact?.name ?? "Cliente", taxId: null, email: text(order.contact?.email), address: null, postalCode: null, city: null, country: null };
  return {
    kind: "INVOICE",
    idempotencyKey,
    reference: order.code,
    customerReference: text(order.customerReference),
    customer,
    lines: order.lines.map((l) => ({ ...l, sku: text(l.sku) })),
    totals: { subtotal: order.subtotal, vatTotal: order.vatTotal, total: order.total },
    notes: text(order.deliveryAddress) ? `Morada de entrega: ${text(order.deliveryAddress)}` : null,
  };
}

/** Uma linha devolvida, com os valores da linha da encomenda. */
export interface CreditNoteLine {
  sku: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  discountPct: number;
  vatRate: number;
}

const D = Prisma.Decimal;
const cents = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/**
 * O pedido da nota de crédito de uma devolução (Fase 9j1): o cliente tal como foi na fatura (da fotografia do pedido
 * da fatura), a fatura que corrige, as linhas devolvidas com os preços da encomenda e os totais calculados como nas
 * encomendas (cada linha arredondada a cêntimos, o IVA por linha). Valores positivos: o tipo diz que é um crédito.
 */
export function buildCreditNoteDocument(input: {
  returnCode: string;
  orderCode: string;
  reason: string;
  invoice: BillingDocumentRequest;
  related: BillingRelatedDocument;
  lines: CreditNoteLine[];
  idempotencyKey: string;
}): BillingDocumentRequest {
  let subtotal = new D(0);
  let vatTotal = new D(0);
  const lines = input.lines.map((l) => {
    const net = cents(new D(l.quantity).times(l.unitPrice).times(new D(100).minus(l.discountPct)).dividedBy(100));
    const vat = cents(net.times(l.vatRate).dividedBy(100));
    subtotal = subtotal.plus(net);
    vatTotal = vatTotal.plus(vat);
    return { sku: text(l.sku), description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, discountPct: l.discountPct, vatRate: l.vatRate, lineTotal: net.toNumber() };
  });
  return {
    kind: "CREDIT_NOTE",
    idempotencyKey: input.idempotencyKey,
    reference: input.returnCode,
    relatedDocument: input.related,
    customerReference: input.invoice.customerReference ?? null,
    customer: input.invoice.customer,
    lines,
    totals: { subtotal: subtotal.toNumber(), vatTotal: vatTotal.toNumber(), total: subtotal.plus(vatTotal).toNumber() },
    notes: `Devolução ${input.returnCode} da encomenda ${input.orderCode} (fatura ${input.related.number}): ${input.reason.trim()}`,
  };
}

/** Recuo depois da n.ª recusa definitiva (1 = a primeira). À 5.ª, quarentena (null). */
export const MAX_REJECTIONS = 5;
const BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];
export function retryDelayMs(rejections: number): number | null {
  if (rejections >= MAX_REJECTIONS) return null;
  return BACKOFF_MS[Math.max(0, Math.min(rejections - 1, BACKOFF_MS.length - 1))];
}

/** Depois de um resultado incerto ou à espera do número: voltar a confirmar daqui a tanto. */
export const CHECK_DELAY_MS = 60_000;
/** Um pedido «a enviar» há mais do que isto ficou a meio (o backend parou): confirma-se, nunca se reenvia às cegas. */
export const STUCK_SENDING_MS = 10 * 60_000;
/** Limite de cada chamada ao programa: passado isto, o resultado é incerto. */
export const PROVIDER_TIMEOUT_MS = 30_000;
