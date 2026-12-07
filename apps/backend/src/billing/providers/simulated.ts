import { BillingCheck, BillingDocumentRequest, BillingProvider, BillingRejectedError, BillingResult, BillingStockSnapshot } from "../billing-provider";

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

const empty = (): SimulatedState => ({ counter: 0, issued: {}, accepted: [] });

/**
 * Programa de faturação SIMULADO (Fase 7a): não fala com nenhum programa. Emite «FT SIM/<n>» de forma idempotente e
 * imita os casos difíceis — recusa, ausência de resposta (mas emite), confirmação assíncrona. É a referência para quem
 * escrever o adaptador de um programa real: o mesmo contrato, os mesmos casos.
 */
export class SimulatedBillingProvider implements BillingProvider {
  readonly id = "simulado";
  readonly label = "Simulado";

  constructor(
    private readonly store: SimulatedStore,
    private readonly mode: () => SimulationMode,
    private readonly stock?: SimulatedStockSource,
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
      doc = { externalId: `sim-${counter}`, number: `FT SIM/${counter}`, issuedAt: new Date().toISOString() };
      return { counter, issued: { ...state.issued, [key]: doc }, accepted: state.accepted.filter((k) => k !== key) };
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
}
