import type { PriceListItem } from "@opencrm/shared-types";
import { formatMoney } from "@/lib/products-api";

const pct = (n: number) => `${n.toLocaleString("pt-PT", { maximumFractionDigits: 2 })} %`;

/** «80,00 €» ou «−15 % (42,50 €)» — o que a regra dá, com o preço final quando há preço de venda. */
export function ruleText(item: Pick<PriceListItem, "fixedPrice" | "discountPct">, salePrice?: number | null): string {
  if (item.fixedPrice !== null) return formatMoney(item.fixedPrice);
  if (item.discountPct === null) return "";
  const final = salePrice === null || salePrice === undefined ? null : Math.round(salePrice * (100 - item.discountPct)) / 100;
  return `−${pct(item.discountPct)}${final === null ? "" : ` (${formatMoney(final)})`}`;
}
