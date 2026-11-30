import { BillingCheck, BillingDocumentRequest, BillingProvider, BillingRejectedError, BillingResult } from "../billing-provider";

/** Onde o simulado guarda o que «emitiu» (no estado da extensão de faturação). */
export interface SimulatedStore {
  read(): Promise<SimulatedState>;
  write(state: SimulatedState): Promise<void>;
}

export interface SimulatedState {
  counter: number;
  issued: Record<string, { externalId: string; number: string; issuedAt: string }>;
  /** Aceites e ainda sem número (comportamento «aceita e confirma depois»). */
  accepted: string[];
}

export type SimulationMode = "issue" | "reject" | "no-response" | "async";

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
  ) {}

  private async state() {
    return { ...empty(), ...(await this.store.read()) };
  }

  private async issue(key: string) {
    const state = await this.state();
    if (state.issued[key]) return state.issued[key];
    const counter = state.counter + 1;
    const doc = { externalId: `sim-${counter}`, number: `FT SIM/${counter}`, issuedAt: new Date().toISOString() };
    await this.store.write({ counter, issued: { ...state.issued, [key]: doc }, accepted: state.accepted.filter((k) => k !== key) });
    return doc;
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
        if (!state.accepted.includes(doc.idempotencyKey)) await this.store.write({ ...state, accepted: [...state.accepted, doc.idempotencyKey] });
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
}
