import { BillingCheck, BillingDocumentRequest, BillingProvider, BillingReceivable, BillingReceivablesSnapshot, BillingRejectedError, BillingResult, BillingStockSnapshot } from "../billing-provider";

/** Onde o simulado guarda o que «emitiu» (no estado da extensão de faturação). */
export interface SimulatedStore {
  read(): Promise<SimulatedState>;
  /**
   * Lê e muda o estado de uma vez, sem que outra mudança se meta pelo meio (na base: a linha trancada). `change`
   * devolve o estado novo, ou `null` para o deixar como está.
   */
  update(change: (state: SimulatedState) => SimulatedState | null): Promise<void>;
}

export interface SimulatedState {
  counter: number;
  issued: Record<string, { externalId: string; number: string; issuedAt: string }>;
  /** Aceites e ainda sem número (comportamento «aceita e confirma depois»). */
  accepted: string[];
  /** As chaves das notas de crédito pedidas (Fase 9j1): emitem-se como «NC SIM/<n>», mesmo na confirmação. */
  credits?: string[];
}

export type SimulationMode = "issue" | "reject" | "no-response" | "async";

/** O stock da simulação (Fase 7c): igual ao do CRM, ou com diferenças fixas para se ver o relatório. */
export type SimulationStockMode = "same" | "differences";

/** A referência que só o programa simulado tem (com diferenças). */
export const SIMULATED_ONLY_SKU = "SIM-SO-NO-PROGRAMA";

export interface SimulatedStockSource {
  /** O stock do CRM (produtos que controlam stock), de onde a simulação parte. */
  crmStock(): Promise<Array<{ sku: string; quantity: number }>>;
  mode(): SimulationStockMode;
}

/** As dívidas da simulação (Fase 9g): com dívidas (atrasos, pagamentos em parte, um documento antigo) ou tudo pago. */
export type SimulationReceivablesMode = "debts" | "paid";

/** O documento antigo que só o programa simulado tem (com dívidas): vencido há 30 dias, de um cliente que o CRM não tem. */
export const SIMULATED_OLD_DOCUMENT = { externalId: "sim-antiga", number: "FT SIM/ANTIGA", taxId: "999999990", name: "Cliente só no programa (simulação)", total: 123 };

export interface SimulatedReceivablesSource {
  /** As faturas que o simulado emitiu (com o total pedido), pela ordem da emissão. */
  issued(): Promise<Array<{ externalId: string; number: string; issueDate: string; total: number; customerTaxId: string | null; customerName: string | null; reference: string | null }>>;
  mode(): SimulationReceivablesMode;
  /** Hoje (AAAA-MM-DD, no fuso da empresa). */
  today(): string;
}

const plusDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);

const empty = (): SimulatedState => ({ counter: 0, issued: {}, accepted: [] });

/**
 * Programa de faturação SIMULADO (Fase 7a): não fala com nenhum programa. Emite «FT SIM/<n>» de forma idempotente e
 * imita os casos difíceis — recusa, ausência de resposta (mas emite), confirmação assíncrona. É a referência para quem
 * escrever o adaptador de um programa real: o mesmo contrato, os mesmos casos.
 */
export class SimulatedBillingProvider implements BillingProvider {
  readonly id = "simulado";
  readonly label = "Simulado";
  readonly creditNotes = true;

  constructor(
    private readonly store: SimulatedStore,
    private readonly mode: () => SimulationMode,
    private readonly stock?: SimulatedStockSource,
    private readonly receivables?: SimulatedReceivablesSource,
  ) {}

  private async state() {
    return { ...empty(), ...(await this.store.read()) };
  }

  /** Emite (ou devolve o já emitido): o contador lê-se e sobe de uma vez, para duas emissões nunca terem o mesmo número. */
  private async issue(key: string) {
    let doc: SimulatedState["issued"][string] | undefined;
    await this.store.update((stored) => {
      const state = { ...empty(), ...stored };
      doc = state.issued[key];
      if (doc) return null;
      const counter = state.counter + 1;
      const prefix = (state.credits ?? []).includes(key) ? "NC" : "FT";
      doc = { externalId: `sim-${counter}`, number: `${prefix} SIM/${counter}`, issuedAt: new Date().toISOString() };
      return { ...state, counter, issued: { ...state.issued, [key]: doc }, accepted: state.accepted.filter((k) => k !== key) };
    });
    return doc!;
  }

  async testConnection() {
    return { ok: true, message: "Programa simulado: não há ligação a testar." };
  }

  async sendDocument(doc: BillingDocumentRequest): Promise<BillingResult> {
    const state = await this.state();
    const existing = state.issued[doc.idempotencyKey];
    if (existing) return { status: "ISSUED", ...existing };
    if (doc.kind === "CREDIT_NOTE" && !(state.credits ?? []).includes(doc.idempotencyKey)) {
      await this.store.update((stored) => {
        const now = { ...empty(), ...stored };
        return (now.credits ?? []).includes(doc.idempotencyKey) ? null : { ...now, credits: [...(now.credits ?? []), doc.idempotencyKey] };
      });
    }
    switch (this.mode()) {
      case "reject":
        throw new BillingRejectedError("O programa de faturação recusou o documento (simulação)");
      case "no-response":
        await this.issue(doc.idempotencyKey);
        throw new Error("Sem resposta do programa de faturação (simulação)");
      case "async":
        if (!state.accepted.includes(doc.idempotencyKey))
          await this.store.update((stored) => {
            const now = { ...empty(), ...stored };
            return now.accepted.includes(doc.idempotencyKey) || now.issued[doc.idempotencyKey] ? null : { ...now, accepted: [...now.accepted, doc.idempotencyKey] };
          });
        return { status: "ACCEPTED" };
      default:
        return { status: "ISSUED", ...(await this.issue(doc.idempotencyKey)) };
    }
  }

  async checkDocument(idempotencyKey: string): Promise<BillingCheck> {
    const state = await this.state();
    if (state.issued[idempotencyKey]) return { status: "ISSUED", ...state.issued[idempotencyKey] };
    // Aceite: na confirmação seguinte já tem número.
    if (state.accepted.includes(idempotencyKey)) return { status: "ISSUED", ...(await this.issue(idempotencyKey)) };
    return { status: "NOT_FOUND" };
  }

  /**
   * O stock «do programa» (Fase 7c): o do CRM e, com diferenças, mudado de forma fixa (por referência): sem o 1.º
   * produto, mais 1 em cada 4.º (o 2.º, o 6.º...) e uma referência que o CRM não tem.
   */
  async readStock(): Promise<BillingStockSnapshot> {
    if (!this.stock) throw new Error("O programa simulado não tem stock configurado");
    const crm = [...(await this.stock.crmStock())].sort((a, b) => (a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0));
    if (this.stock.mode() !== "differences") return { items: crm.map((p) => ({ sku: p.sku, quantity: p.quantity })), asOf: new Date().toISOString(), source: "programa simulado (igual ao CRM)" };
    const items = crm.flatMap((p, i) => (i === 0 ? [] : [{ sku: p.sku, quantity: i % 4 === 1 ? p.quantity + 1 : p.quantity }]));
    items.push({ sku: SIMULATED_ONLY_SKU, quantity: 3 });
    return { items: items.map((p) => ({ ...p, description: p.sku === SIMULATED_ONLY_SKU ? "Artigo só no programa (simulação)" : null })), asOf: new Date().toISOString(), source: "programa simulado (com diferenças)" };
  }

  /**
   * Os documentos em aberto «do programa» (Fase 9g): as faturas que emitiu. Com dívidas: vencimento a 30 dias, exceto
   * uma em cada duas a pronto pagamento (vence no dia da emissão); uma em cada três paga em parte (metade); e um
   * documento antigo só do programa. Tudo pago: lista vazia.
   */
  async readReceivables(): Promise<BillingReceivablesSnapshot> {
    if (!this.receivables) throw new Error("O programa simulado não tem as dívidas configuradas");
    if (this.receivables.mode() === "paid") return { items: [], asOf: new Date().toISOString(), source: "programa simulado (tudo pago)" };
    const today = this.receivables.today();
    const items: BillingReceivable[] = (await this.receivables.issued()).map((doc, i) => ({
      externalId: doc.externalId,
      number: doc.number,
      issueDate: doc.issueDate,
      dueDate: i % 2 === 1 ? doc.issueDate : plusDays(doc.issueDate, 30),
      total: doc.total,
      openAmount: i % 3 === 2 ? Math.round(doc.total * 50) / 100 : doc.total,
      customerTaxId: doc.customerTaxId,
      customerName: doc.customerName,
      reference: doc.reference,
    }));
    const old = SIMULATED_OLD_DOCUMENT;
    items.push({ externalId: old.externalId, number: old.number, issueDate: plusDays(today, -60), dueDate: plusDays(today, -30), total: old.total, openAmount: old.total, customerTaxId: old.taxId, customerName: old.name, reference: null });
    return { items, asOf: new Date().toISOString(), source: "programa simulado (com dívidas)" };
  }
}
