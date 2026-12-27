/**
 * Que preço tem um produto para um cliente (Fase 9i, docs/plano-fase-9-extras.md). Regras puras, sem base de dados.
 *
 * 1. a regra do produto na lista do cliente: o preço fixo (sem desconto) ou o preço de venda com o desconto;
 * 2. senão, a regra da categoria do produto: o preço de venda com o desconto;
 * 3. senão (sem lista, lista inativa ou sem regra), o preço de venda, sem desconto.
 *
 * O desconto vai para o desconto da linha (o cliente vê-o). Um produto sob consulta com só um desconto continua sob
 * consulta (`unitPrice` null): é preciso escrever o preço.
 */
export interface PriceRule {
  productId: string | null;
  categoryId: string | null;
  fixedPrice: number | null;
  discountPct: number | null;
}

export interface PricedProduct {
  id: string;
  salePrice: number | null;
  categoryId: string | null;
}

export interface CustomerList {
  id: string;
  name: string;
  active: boolean;
  /** Só as regras deste produto e da sua categoria chegam (as outras são ignoradas). */
  items: PriceRule[];
}

export type PriceSourceKind = "product_price" | "product_discount" | "category_discount";

export interface PriceResult {
  /** null = sob consulta. */
  unitPrice: number | null;
  discountPct: number;
  /** De onde vem; null = o preço de venda do catálogo. */
  source: { priceListId: string; priceListName: string; kind: PriceSourceKind } | null;
}

export function listPrice(product: PricedProduct, list: CustomerList | null): PriceResult {
  const base: PriceResult = { unitPrice: product.salePrice, discountPct: 0, source: null };
  if (!list || !list.active) return base;
  const source = (kind: PriceSourceKind) => ({ priceListId: list.id, priceListName: list.name, kind });

  const own = list.items.find((i) => i.productId === product.id);
  if (own) {
    if (own.fixedPrice !== null) return { unitPrice: own.fixedPrice, discountPct: 0, source: source("product_price") };
    if (own.discountPct !== null) return { unitPrice: product.salePrice, discountPct: own.discountPct, source: source("product_discount") };
  }
  const category = product.categoryId ? list.items.find((i) => i.productId === null && i.categoryId === product.categoryId) : undefined;
  if (category && category.discountPct !== null) {
    return { unitPrice: product.salePrice, discountPct: category.discountPct, source: source("category_discount") };
  }
  return base;
}

const pct = (n: number) => `${n.toLocaleString("pt-PT", { maximumFractionDigits: 2 })} %`;

/** «lista «Revendedores»: −10 % na categoria» — para a timeline e a indicação na linha. */
export function sourceText(result: PriceResult): string | null {
  if (!result.source) return null;
  const name = `lista «${result.source.priceListName}»`;
  switch (result.source.kind) {
    case "product_price":
      return `preço da ${name}`;
    case "product_discount":
      return `desconto da ${name} (−${pct(result.discountPct)})`;
    case "category_discount":
      return `desconto da ${name} na categoria (−${pct(result.discountPct)})`;
  }
}
