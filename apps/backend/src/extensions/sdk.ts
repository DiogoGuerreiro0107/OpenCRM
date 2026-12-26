/**
 * O contrato entre o CRM e uma extensão instalada (Fase E1.4, guia em docs/extensoes.md). Versão: `SDK_VERSION` em
 * manifest.ts — o manifesto de uma extensão declara o intervalo que aceita (`"sdk": "^1.1.0"`). A 1.1.0 (Fase F3b)
 * acrescentou `ctx.formulas`.
 *
 * Uma extensão é uma pasta com `extension.json` e um ficheiro JavaScript (CommonJS) que exporta `activate`:
 *
 *   module.exports = {
 *     async activate(ctx) {
 *       ctx.events.on("lead.created", async (event) => { ... });
 *       return { deactivate() { ... } };   // opcional
 *     },
 *   };
 *
 * Corre DENTRO do backend, com confiança total (docs/plano-extensoes-e-api.md §9): o contexto é a forma suportada e
 * estável de falar com o CRM, não uma barreira.
 */

export type SettingValue = string | boolean | null;

/** O mesmo envelope dos webhooks (docs/api-publica.md): `data` em snake_case. */
export interface ExtensionEvent {
  id: string;
  type: string;
  version: number;
  occurred_at: string;
  data: unknown;
}

export type EventHandler = (event: ExtensionEvent) => void | Promise<void>;

export interface ExtensionLogger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

/** Os tipos dos parâmetros e do resultado de uma função das fórmulas. */
export type FormulaValueType = "text" | "number" | "date" | "boolean" | "list" | "any";
/** Os valores nas fórmulas: texto, número, sim/não, data, lista de textos ou vazio. */
export type FormulaValue = string | number | boolean | Date | string[] | null;

/** Uma função para as fórmulas dos campos (SDK 1.1.0, Fase F3b). */
export interface FormulaFunctionDefinition {
  /** Sem acentos, algarismos e `_`; nas fórmulas fica com o prefixo da extensão (`OLA_MUNDO.SAUDAR`). */
  name: string;
  /** Até 10; os opcionais no fim (os que faltam chegam como `null`). */
  params?: Array<{ name: string; type: FormulaValueType; optional?: boolean }>;
  returns: FormulaValueType;
  description: string;
  example?: string;
  /** O resultado depende do momento (como `HOJE`): os campos calculados com ela recalculam-se todas as noites. */
  volatile?: boolean;
  /**
   * Pura e síncrona. Recebe os argumentos já no tipo declarado (cópias) e devolve um valor desse tipo ou `null`. Para
   * um erro de quem escreve a fórmula, `ctx.formulas.fail(mensagem)`; qualquer outra exceção conta para o disjuntor.
   */
  fn(...args: FormulaValue[]): FormulaValue;
}

export interface ExtensionContext {
  id: string;
  version: string;
  /** As definições declaradas no manifesto, com os valores por omissão e os segredos decifrados. */
  settings: { get(): Promise<Record<string, SettingValue>> };
  /** Estado interno da extensão (JSON pequeno; não são definições e não sai pela API). */
  state: {
    get(): Promise<Record<string, unknown>>;
    /** Junta `patch` ao estado guardado. */
    set(patch: Record<string, unknown>): Promise<void>;
  };
  /** Subscrever um tipo de evento (o catálogo dos webhooks) ou todos com "*". Limite de 10 s por evento. */
  events: { on(type: string, handler: EventHandler): void };
  /** Funções para as fórmulas dos campos (SDK 1.1.0). `register` só durante o `activate`. */
  formulas: {
    register(definition: FormulaFunctionDefinition): void;
    /** Um erro para quem escreve a fórmula (ex.: «NIF inválido»): não conta para o disjuntor. */
    fail(message: string): never;
  };
  log: ExtensionLogger;
}

export interface ActivatedExtension {
  deactivate?(): void | Promise<void>;
}

export interface ExtensionModule {
  activate(ctx: ExtensionContext): void | ActivatedExtension | Promise<void | ActivatedExtension>;
}
