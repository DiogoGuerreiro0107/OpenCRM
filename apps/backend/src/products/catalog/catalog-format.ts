import { CustomFieldType, ProductUnit } from "@prisma/client";
import { CellValue, RawCell, excelSerialToDate } from "./xlsx";

/**
 * O ficheiro Excel do catálogo (Fase 8b, docs/plano-fase-8-propostas.md): folhas, colunas e a conversão de cada
 * célula. Funções puras, testadas em catalog-format.spec.ts.
 */

export const SHEET = { products: "Produtos", suppliers: "Fornecedores", help: "Instruções" } as const;

/** Comparação de nomes de folhas, cabeçalhos e listas: sem maiúsculas, acentos nem espaços a mais. */
export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

export const UNIT_LABELS: Record<ProductUnit, string> = { UN: "Unidade", CX: "Caixa", PACK: "Pack", KG: "Kg", M: "Metro", L: "Litro", H: "Hora" };

export type ProductKey = "sku" | "barcode" | "name" | "description" | "unit" | "salePrice" | "vatRate" | "category" | "active" | "tracksStock" | "minStock";
export type SupplierKey = "sku" | "supplier" | "taxId" | "supplierSku" | "costPrice" | "preferred";

export interface ColumnDef<K> {
  key: K;
  header: string;
  width: number;
  help: string;
}

export const PRODUCT_COLUMNS: ReadonlyArray<ColumnDef<ProductKey>> = [
  { key: "sku", header: "Referência", width: 16, help: "Obrigatória: identifica o produto. Se já existe, o produto é atualizado; senão, é criado. Até 64 caracteres (maiúsculas e minúsculas contam como iguais)." },
  { key: "barcode", header: "Código de barras", width: 16, help: "Até 32 caracteres; não se repete entre produtos." },
  { key: "name", header: "Nome", width: 40, help: "Obrigatório. Até 200 caracteres." },
  { key: "description", header: "Descrição", width: 40, help: "Até 5000 caracteres." },
  { key: "unit", header: "Unidade", width: 9, help: `Uma de: ${Object.entries(UNIT_LABELS).map(([code, label]) => `${code} (${label})`).join(", ")}. Num produto novo, vazio = UN.` },
  { key: "salePrice", header: "Preço sem IVA", width: 13, help: "Em euros, até 2 casas decimais. Vazio = sob consulta." },
  { key: "vatRate", header: "IVA %", width: 7, help: "De 0 a 100 (ex.: 23). Num produto novo, vazio = 23." },
  { key: "category", header: "Categoria", width: 18, help: "O nome da categoria. Se não existir, é criada. Vazio = sem categoria." },
  { key: "active", header: "Ativo", width: 7, help: "Sim ou Não. Para tirar um produto do catálogo, põe Não (a importação nunca apaga produtos). Num produto novo, vazio = Sim." },
  { key: "tracksStock", header: "Controla stock", width: 14, help: "Sim ou Não (Não para serviços). Só passa a Não com o stock e o reservado a zero. Num produto novo, vazio = Sim." },
  { key: "minStock", header: "Stock mínimo", width: 12, help: "Para o alerta de stock, até 2 casas decimais. Vazio = sem mínimo." },
];

export const SUPPLIER_COLUMNS: ReadonlyArray<ColumnDef<SupplierKey>> = [
  { key: "sku", header: "Referência do produto", width: 18, help: "Obrigatória: a referência de um produto que já existe ou que está na folha «Produtos»." },
  { key: "supplier", header: "Fornecedor", width: 30, help: "O nome da empresa, como está no CRM. Só se usa quando não há NIF." },
  { key: "taxId", header: "NIF do fornecedor", width: 14, help: "Encontra a empresa pelo NIF (prevalece sobre o nome). A empresa tem de existir: a importação não cria empresas." },
  { key: "supplierSku", header: "Referência no fornecedor", width: 18, help: "A referência do produto no fornecedor. Até 64 caracteres." },
  { key: "costPrice", header: "Custo sem IVA", width: 13, help: "O preço de compra, em euros, até 4 casas decimais. Vazio = sem custo." },
  { key: "preferred", header: "Preferido", width: 10, help: "Sim no fornecedor preferido (o do custo das propostas); no máximo um por produto." },
];

/** Colunas que saem só para consulta e que a importação ignora. */
export const READ_ONLY_SUFFIX = "(só leitura)";
export const STOCK_HEADER = `Stock atual ${READ_ONLY_SUFFIX}`;
export const RESERVED_HEADER = `Reservado ${READ_ONLY_SUFFIX}`;
export const isReadOnlyHeader = (header: string) => fold(header).endsWith(fold(READ_ONLY_SUFFIX));

/** Os textos dos campos personalizados no cabeçalho: o nome do campo; se repetir outro, com o identificador. */
export function customFieldHeaders(fields: Array<{ id: string; fieldLabel: string; fieldName: string }>): Map<string, string> {
  const fixed = new Set([...PRODUCT_COLUMNS.map((c) => fold(c.header)), fold(STOCK_HEADER), fold(RESERVED_HEADER)]);
  const count = new Map<string, number>();
  for (const f of fields) count.set(fold(f.fieldLabel), (count.get(fold(f.fieldLabel)) ?? 0) + 1);
  return new Map(
    fields.map((f) => {
      const key = fold(f.fieldLabel);
      const clash = fixed.has(key) || (count.get(key) ?? 0) > 1 || isReadOnlyHeader(f.fieldLabel);
      return [f.id, clash ? `${f.fieldLabel} (${f.fieldName})` : f.fieldLabel];
    }),
  );
}

// ------------------------------------------------------------------------------------------------------ células

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const bad = (error: string): Parsed<never> => ({ ok: false, error });

const isFormulaError = (cell: RawCell): cell is { error: string } => typeof cell === "object" && cell !== null;

export const isBlank = (cell: RawCell) => cell === null || (typeof cell === "string" && cell.trim() === "");

/** Texto (um número vira o seu texto, ex.: um código de barras que o Excel guardou como número). */
export function parseText(cell: RawCell, max: number): Parsed<string | null> {
  if (isFormulaError(cell)) return bad(`erro de fórmula (${cell.error})`);
  if (isBlank(cell)) return ok(null);
  if (typeof cell === "boolean") return bad("tem de ser texto");
  const text = String(cell).trim();
  if (text.length > max) return bad(`tem no máximo ${max} caracteres`);
  return ok(text);
}

const NUMBER_TEXT = /^[+-]?\d+(?:[.,]\d+)?$/;

/**
 * Número com no máximo `decimals` casas. Aceita números do Excel e texto com vírgula ou ponto decimal (sem separador
 * de milhares), com «€», «%» e espaços à volta. Um número do Excel com «lixo» de vírgula flutuante (ex.: 13,200000000001
 * de uma fórmula) arredonda-se; casas a mais a sério são um erro.
 */
export function parseDecimal(cell: RawCell, opts: { decimals: number; min: number; max: number }): Parsed<number | null> {
  if (isFormulaError(cell)) return bad(`erro de fórmula (${cell.error})`);
  if (isBlank(cell)) return ok(null);
  let n: number;
  if (typeof cell === "number") n = cell;
  else if (typeof cell === "string") {
    const text = cell.replace(/[\s €%]/g, "");
    if (!NUMBER_TEXT.test(text)) return bad("tem de ser um número (ex.: 12,50)");
    n = Number(text.replace(",", "."));
  } else return bad("tem de ser um número");
  if (!Number.isFinite(n)) return bad("tem de ser um número");
  const factor = 10 ** opts.decimals;
  const rounded = Math.round(n * factor) / factor;
  if (Math.abs(rounded - n) > 1e-9 * Math.max(1, Math.abs(n))) return bad(opts.decimals === 0 ? "tem de ser um número inteiro" : `tem no máximo ${opts.decimals} casas decimais`);
  if (rounded < opts.min || rounded > opts.max) return bad(`tem de estar entre ${opts.min} e ${opts.max}`);
  return ok(rounded === 0 ? 0 : rounded);
}

const TRUE = new Set(["sim", "s", "verdadeiro", "true", "1", "x", "yes", "y"]);
const FALSE = new Set(["nao", "n", "falso", "false", "0", "no"]);

export function parseBoolean(cell: RawCell): Parsed<boolean | null> {
  if (isFormulaError(cell)) return bad(`erro de fórmula (${cell.error})`);
  if (isBlank(cell)) return ok(null);
  if (typeof cell === "boolean") return ok(cell);
  const key = fold(String(cell));
  if (TRUE.has(key)) return ok(true);
  if (FALSE.has(key)) return ok(false);
  return bad("tem de ser Sim ou Não");
}

const UNIT_BY_KEY = new Map<string, ProductUnit>(
  (Object.entries(UNIT_LABELS) as Array<[ProductUnit, string]>).flatMap(([code, label]) => [
    [fold(code), code],
    [fold(label), code],
  ]),
);

export function parseUnit(cell: RawCell): Parsed<ProductUnit | null> {
  const text = parseText(cell, 20);
  if (!text.ok || text.value === null) return text as Parsed<null>;
  const unit = UNIT_BY_KEY.get(fold(text.value));
  return unit ? ok(unit) : bad(`não é uma unidade (${Object.keys(UNIT_LABELS).join(", ")})`);
}

/** Data → «AAAA-MM-DD»: data do Excel, «AAAA-MM-DD» ou «DD/MM/AAAA». A validação final é a do campo personalizado. */
export function parseDate(cell: RawCell): Parsed<string | null> {
  if (isFormulaError(cell)) return bad(`erro de fórmula (${cell.error})`);
  if (isBlank(cell)) return ok(null);
  if (typeof cell === "number") {
    const date = excelSerialToDate(cell);
    return date ? ok(date.toISOString().slice(0, 10)) : bad("tem de ser uma data");
  }
  if (typeof cell !== "string") return bad("tem de ser uma data");
  const text = cell.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return ok(text);
  const pt = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (pt) return ok(`${pt[3]}-${pt[2].padStart(2, "0")}-${pt[1].padStart(2, "0")}`);
  return bad("tem de ser uma data (DD/MM/AAAA)");
}

/** A célula de um campo personalizado no formato que a API aceita (validado depois como na ficha). */
export function customFieldInput(fieldType: CustomFieldType, cell: RawCell): Parsed<unknown> {
  switch (fieldType) {
    case "NUMBER":
    case "CURRENCY":
      return parseDecimal(cell, { decimals: 10, min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER });
    case "DATE":
      return parseDate(cell);
    case "BOOLEAN":
      return parseBoolean(cell);
    case "MULTISELECT": {
      const text = parseText(cell, 5000);
      if (!text.ok || text.value === null) return text;
      return ok(
        text.value
          .split(";")
          .map((s) => s.trim())
          .filter(Boolean),
      );
    }
    default:
      return parseText(cell, 5000);
  }
}

/** O valor guardado de um campo personalizado, como célula. */
export function customFieldCell(fieldType: CustomFieldType, value: unknown): CellValue {
  if (value === null || value === undefined) return null;
  switch (fieldType) {
    case "DATE":
      return value instanceof Date ? value : null;
    case "BOOLEAN":
      return value === true ? "Sim" : value === false ? "Não" : null;
    case "MULTISELECT":
      return Array.isArray(value) ? value.join("; ") : null;
    case "NUMBER":
    case "CURRENCY":
      return typeof value === "number" ? value : null;
    default:
      return typeof value === "string" ? value : String(value);
  }
}

export const yesNo = (b: boolean) => (b ? "Sim" : "Não");

/** Texto de ajuda de um campo personalizado (para a folha «Instruções»). */
export function customFieldHelp(field: { fieldType: CustomFieldType; options: unknown; isRequired: boolean }): string {
  const options = Array.isArray(field.options) ? field.options.filter((o): o is string => typeof o === "string") : [];
  const kind: Record<CustomFieldType, string> = {
    TEXT: "Texto.",
    TEXTAREA: "Texto.",
    NUMBER: "Número.",
    CURRENCY: "Valor em euros.",
    DATE: "Data (DD/MM/AAAA).",
    BOOLEAN: "Sim ou Não.",
    SELECT: `Uma de: ${options.join(", ")}.`,
    MULTISELECT: `Uma ou mais, separadas por «;»: ${options.join(", ")}.`,
    EMAIL: "Email.",
    PHONE: "Telefone.",
    URL: "Endereço http:// ou https://.",
  };
  return `Campo personalizado. ${kind[field.fieldType]}${field.isRequired ? " Obrigatório." : ""}`;
}
