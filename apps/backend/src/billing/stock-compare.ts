import { StockDifferenceKind } from "@prisma/client";
import { BillingStockItem } from "./billing-provider";

/**
 * A comparação do stock do CRM com o do programa de faturação (Fase 7c, docs/plano-fase-7-faturacao.md). Pura: sem
 * base de dados, para se testar sozinha. Só devolve as diferenças; a diferença é sempre programa − CRM.
 */

export const MAX_SKU_LENGTH = 100;
/** O maior valor que cabe nas quantidades do CRM (Decimal(12, 2)). */
const MAX_QUANTITY = 9_999_999_999.99;

export interface ProgramStock {
  sku: string;
  /** Em cêntimos de unidade (duas casas decimais, como no CRM). */
  cents: number;
  description: string | null;
}

export interface CrmStockRow {
  productId: string;
  sku: string;
  name: string;
  tracksStock: boolean;
  quantity: number;
}

export interface StockDifference {
  productId: string | null;
  sku: string;
  name: string | null;
  kind: StockDifferenceKind;
  crmQuantity: number | null;
  programQuantity: number | null;
  difference: number;
}

export const normalizeSku = (sku: string) => sku.trim().toUpperCase();
/** Em cêntimos de unidade, arredondado como o Postgres (metade para longe do zero; 1.005 → 101, sem o erro de 1.005 × 100). */
const toCents = (q: number) => {
  const x = Number((q * 100).toFixed(6));
  return Math.sign(x) * Math.round(Math.abs(x)) || 0;
};
const fromCents = (c: number) => c / 100;

/**
 * Valida e junta o stock do programa: referências sem espaços nas pontas e em maiúsculas, as repetidas somadas.
 * Qualquer registo inválido estraga tudo (devolve os erros): nunca se compara um stock incompleto.
 */
export function normalizeProgramStock(items: BillingStockItem[]): { stock: Map<string, ProgramStock>; errors: string[] } {
  const stock = new Map<string, ProgramStock>();
  const errors: string[] = [];
  items.forEach((item, i) => {
    const where = `artigo ${i + 1}`;
    if (typeof item?.sku !== "string" || !item.sku.trim()) return void errors.push(`${where}: falta a referência`);
    const sku = normalizeSku(item.sku);
    if (sku.length > MAX_SKU_LENGTH) return void errors.push(`${where}: a referência tem mais de ${MAX_SKU_LENGTH} caracteres`);
    if (typeof item.quantity !== "number" || !Number.isFinite(item.quantity) || Math.abs(item.quantity) > MAX_QUANTITY) {
      return void errors.push(`${where} (${sku.slice(0, 40)}): a quantidade não é um número válido`);
    }
    const description = typeof item.description === "string" && item.description.trim() ? item.description.trim().slice(0, 300) : null;
    const current = stock.get(sku);
    if (current) {
      current.cents += toCents(item.quantity);
      current.description ??= description;
    } else stock.set(sku, { sku, cents: toCents(item.quantity), description });
  });
  for (const s of stock.values()) {
    if (Math.abs(s.cents) > toCents(MAX_QUANTITY)) errors.push(`${s.sku.slice(0, 40)}: a soma das quantidades é grande demais`);
  }
  return { stock, errors };
}

const ORDER: Record<StockDifferenceKind, number> = { DIFFERENT: 0, ONLY_IN_CRM: 1, ONLY_IN_PROGRAM: 2, NOT_TRACKED: 3 };

/** Compara: devolve as diferenças (por referência) e quantos produtos do CRM controlam stock. */
export function compareStock(program: Map<string, ProgramStock>, crm: CrmStockRow[]): { differences: StockDifference[]; comparedProducts: number } {
  const differences: StockDifference[] = [];
  const bySku = new Map(crm.map((p) => [normalizeSku(p.sku), p]));
  let comparedProducts = 0;
  for (const [sku, p] of bySku) {
    if (!p.tracksStock) continue;
    comparedProducts++;
    const crmCents = toCents(p.quantity);
    const prog = program.get(sku);
    if (prog) {
      if (prog.cents !== crmCents) {
        differences.push({ productId: p.productId, sku: p.sku, name: p.name, kind: "DIFFERENT", crmQuantity: fromCents(crmCents), programQuantity: fromCents(prog.cents), difference: fromCents(prog.cents - crmCents) });
      }
    } else if (crmCents !== 0) {
      differences.push({ productId: p.productId, sku: p.sku, name: p.name, kind: "ONLY_IN_CRM", crmQuantity: fromCents(crmCents), programQuantity: null, difference: fromCents(-crmCents) });
    }
  }
  for (const [sku, prog] of program) {
    if (prog.cents === 0) continue;
    const p = bySku.get(sku);
    if (!p) {
      differences.push({ productId: null, sku, name: prog.description, kind: "ONLY_IN_PROGRAM", crmQuantity: null, programQuantity: fromCents(prog.cents), difference: fromCents(prog.cents) });
    } else if (!p.tracksStock) {
      differences.push({ productId: p.productId, sku: p.sku, name: p.name, kind: "NOT_TRACKED", crmQuantity: null, programQuantity: fromCents(prog.cents), difference: fromCents(prog.cents) });
    }
  }
  differences.sort((a, b) => (a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : ORDER[a.kind] - ORDER[b.kind]));
  return { differences, comparedProducts };
}
