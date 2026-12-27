/**
 * Contrato entre o CRM e um programa de faturação (Fase 7a, docs/plano-fase-7-faturacao.md; desenho em
 * docs/plano-extensoes-e-api.md §7). O CRM nunca emite documentos (E7): PEDE ao programa (certificado) e guarda a
 * referência do que foi emitido. O adaptador só traduz e transporta; filas, repetições e confirmações são do núcleo.
 */

export interface BillingCustomer {
  name: string;
  /** NIF (pode faltar: o adaptador decide, p. ex. «consumidor final»). */
  taxId: string | null;
  email: string | null;
  address: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
}

export interface BillingLine {
  sku: string | null;
  description: string;
  quantity: number;
  /** Sem IVA. */
  unitPrice: number;
  discountPct: number;
  vatRate: number;
  /** Sem IVA, com o desconto (como no CRM). */
  lineTotal: number;
}

/** O documento que uma nota de crédito corrige (a fatura da encomenda, Fase 9j1). */
export interface BillingRelatedDocument {
  number: string;
  externalId: string | null;
}

/**
 * O pedido canónico: igual para qualquer programa. Fotografia da encomenda (ou da devolução) no momento do pedido.
 * Uma nota de crédito (Fase 9j1) leva as linhas devolvidas, com valores positivos, e o documento que corrige.
 */
export interface BillingDocumentRequest {
  kind: "INVOICE" | "CREDIT_NOTE";
  /** Repetir com a mesma chave nunca cria dois documentos. */
  idempotencyKey: string;
  /** O código da encomenda no CRM («EN-0001») ou, numa nota de crédito, o da devolução («DV-0001»). */
  reference: string;
  /** Só nas notas de crédito: a fatura que corrige. */
  relatedDocument?: BillingRelatedDocument | null;
  customerReference: string | null;
  customer: BillingCustomer;
  lines: BillingLine[];
  totals: { subtotal: number; vatTotal: number; total: number };
  notes: string | null;
}

export type BillingResult = { status: "ISSUED"; externalId: string; number: string; issuedAt?: string } | { status: "ACCEPTED" };

/**
 * O que o programa sabe de um pedido. `REJECTED` (Fase 7b): recusado depois de aceite (p. ex. uma confirmação por
 * ficheiro com o motivo) — o núcleo trata-o como uma recusa no envio e volta a enviar com a mesma chave.
 */
export type BillingCheck = BillingResult | { status: "NOT_FOUND" } | { status: "REJECTED"; reason: string };

/** O programa RECUSOU o pedido (dados inválidos, cliente bloqueado...): não chegou a ser emitido; pode repetir-se. */
export class BillingRejectedError extends Error {}

export interface BillingProvider {
  id: string;
  label: string;
  /**
   * Se o programa emite notas de crédito (Fase 9j1). Um programa preparado só para faturas que ignorasse o tipo
   * emitiria uma fatura: sem isto (ou `false`), o núcleo não pede notas de crédito.
   */
  creditNotes?: boolean;
  testConnection(): Promise<{ ok: boolean; message: string }>;
  /**
   * Envia o pedido. Idempotente pela chave. Qualquer erro que não seja `BillingRejectedError` conta como RESULTADO
   * INCERTO (o pedido pode ter chegado): o núcleo confirma com `checkDocument` antes de repetir.
   */
  sendDocument(doc: BillingDocumentRequest): Promise<BillingResult>;
  /** O que aconteceu a um pedido: emitido, aceite e à espera do número, recusado, ou desconhecido do programa. */
  checkDocument(idempotencyKey: string): Promise<BillingCheck>;
  /**
   * O stock no programa (Fase 7c), para o CRM comparar com o seu — nunca para corrigir (D3). Opcional: um programa
   * que não o dê não tem o método. Deve devolver o stock TODO (ou falhar): o núcleo não compara listas incompletas.
   */
  readStock?(): Promise<BillingStockSnapshot>;
  /**
   * Os documentos em aberto (Fase 9g): a lista COMPLETA (ou falhar). Um documento que deixa de vir ficou pago, por isso
   * o núcleo nunca aplica uma lista incompleta. Opcional, como o stock.
   */
  readReceivables?(): Promise<BillingReceivablesSnapshot>;
}

/** Um artigo do stock do programa. A mesma referência repetida (p. ex. um armazém por linha) soma-se. */
export interface BillingStockItem {
  sku: string;
  quantity: number;
  description?: string | null;
}

export interface BillingStockSnapshot {
  items: BillingStockItem[];
  /** A hora a que o stock se refere, se o programa a disser (ISO). */
  asOf: string | null;
  /** De onde veio, para o relatório (ex.: «ficheiro stock.csv»). */
  source: string;
}

/**
 * Um documento em aberto no programa (Fase 9g): por receber, total ou em parte. Datas `AAAA-MM-DD`; valores em euros
 * com o IVA (o que o cliente paga).
 */
export interface BillingReceivable {
  /** O id do documento no programa (o mesmo que devolveu ao emitir, quando foi o CRM a pedir). */
  externalId: string;
  /** O número do documento («FT 2026/123»). */
  number: string;
  issueDate?: string | null;
  dueDate: string;
  /** O total do documento (sem ele, o valor em dívida). */
  total?: number | null;
  /** O que falta receber. Saldo 0 ou negativo (notas de crédito, adiantamentos): o núcleo ignora. */
  openAmount: number;
  customerTaxId?: string | null;
  customerName?: string | null;
  /** A referência do CRM que acompanhou o pedido (o código da encomenda), se o programa a guardar. */
  reference?: string | null;
}

export interface BillingReceivablesSnapshot {
  items: BillingReceivable[];
  /** A hora a que a lista se refere, se o programa a disser (ISO). */
  asOf: string | null;
  /** De onde veio («ficheiro dividas.csv»). */
  source: string;
}
