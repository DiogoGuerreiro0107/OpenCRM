import type { PriceQuote } from "@opencrm/shared-types";
import { getPriceQuote } from "./price-lists-api";
import { useModuleEnabled } from "./useModules";

/**
 * O preço de um produto para o cliente de uma proposta ou encomenda (Fase 9i): com o módulo «Listas de preços»
 * ligado, pede-o ao servidor; senão (ou se falhar), null e fica o preço de venda que o seletor já preencheu.
 */
export function useListPrice(customer: { companyId?: string | null; contactId?: string | null }) {
  const on = useModuleEnabled("listas-precos");
  return async (productId: string): Promise<PriceQuote | null> => {
    if (!on || (!customer.companyId && !customer.contactId)) return null;
    return getPriceQuote({ productId, ...customer }).catch(() => null);
  };
}

/** «Preço da lista «Revendedores»» para mostrar debaixo da linha. */
export const quoteHint = (q: PriceQuote | null) => (q?.text ? q.text.charAt(0).toUpperCase() + q.text.slice(1) : null);
