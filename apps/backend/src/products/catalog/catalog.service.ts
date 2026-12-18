import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { CustomField, Prisma, ProductUnit, Role } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../../prisma/prisma.service";
import { ModulesService } from "../../modules/modules.service";
import { AuditService } from "../../audit/audit.service";
import { customFieldRules, FormulaValues, fromValueColumns, toValueColumns, ValueColumns } from "../../custom-fields/custom-field-values";
import { ComputedFieldsService, execOf } from "../../field-rules/computed-fields.service";
import { FIELD_DICTIONARY } from "../../field-rules/field-dictionary";
import { sameValue } from "../../field-rules/field-rules";
import { Value, toEngineValue } from "@opencrm/formulas";
import { normalizeSku, ProductsService } from "../products.service";
import {
  ColumnDef,
  customFieldCell,
  customFieldHeaders,
  customFieldHelp,
  customFieldInput,
  fold,
  isBlank,
  isReadOnlyHeader,
  parseBoolean,
  parseDecimal,
  parseText,
  parseUnit,
  Parsed,
  PRODUCT_COLUMNS,
  ProductKey,
  RESERVED_HEADER,
  SHEET,
  STOCK_HEADER,
  SUPPLIER_COLUMNS,
  SupplierKey,
  UNIT_LABELS,
  yesNo,
} from "./catalog-format";
import { CellValue, columnLetters, RawCell, readXlsx, ReadSheet, SheetToWrite, writeXlsx, XlsxError } from "./xlsx";

/**
 * Importar e exportar o catálogo em Excel (Fase 8b, docs/plano-fase-8-propostas.md). Exportar e voltar a importar o
 * mesmo ficheiro não muda nada. A importação cria e atualiza pela referência, nunca apaga, e é tudo ou nada: primeiro
 * a pré-visualização (o mesmo relatório, sem gravar), depois a importação de um ficheiro sem erros.
 */

export const MAX_PRODUCT_ROWS = 20_000;
export const MAX_SUPPLIER_ROWS = 50_000;
const MAX_ERRORS = 500;
const MAX_CHANGES = 300;
const MAX_MONEY = 999_999_999;

export interface CatalogImportError {
  sheet: string;
  /** Linha do Excel (1 = a primeira); null para um erro do ficheiro todo. */
  row: number | null;
  /** Letra da coluna (A, B…), se o erro é de uma célula. */
  column: string | null;
  message: string;
}

export interface CatalogImportReport {
  applied: boolean;
  fileName: string | null;
  products: { created: number; updated: number; unchanged: number };
  suppliers: { created: number; updated: number; unchanged: number };
  newCategories: string[];
  companiesMarkedAsSuppliers: number;
  /** As primeiras alterações (produto a produto), para a pré-visualização; `changeCount` é o total. */
  changes: Array<{ sku: string; name: string; action: "created" | "updated"; fields: string[] }>;
  changeCount: number;
  errors: CatalogImportError[];
  errorCount: number;
}

const storedValue = (field: CustomField, before: ValueColumns) =>
  fromValueColumns(field.fieldType, { ...before, valueJson: before.valueJson === Prisma.JsonNull ? null : (before.valueJson as Prisma.JsonValue) });

/**
 * Os valores que as fórmulas dos personalizados leem numa linha da importação (Fase F2a): os campos de base da linha
 * (ou os guardados, se a coluna não vier) e os personalizados das colunas da folha (os da linha).
 */
function productFormulaValues(
  values: Partial<Record<string, unknown>>,
  existing: ProductState | null,
  custom: Array<{ field: CustomField; value: unknown }>,
  stored: Map<string, ValueColumns> | undefined,
): FormulaValues {
  const record = new Map<string, Value>();
  for (const f of FIELD_DICTIONARY.PRODUCT) {
    const raw = values[f.column] !== undefined ? values[f.column] : existing ? (existing as unknown as Record<string, unknown>)[f.column] : null;
    record.set(f.ref, toEngineValue(f.kind, raw ?? null));
  }
  const changed = new Set<string>();
  for (const { field, value } of custom) {
    record.set(field.fieldName, toEngineValue(field.fieldType, value));
    const before = stored?.get(field.id);
    if (!sameValue(before ? storedValue(field, before) : null, value)) changed.add(field.fieldName);
  }
  return { record, changed: (ref) => changed.has(ref) };
}

type ProductState = {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  description: string | null;
  unit: ProductUnit;
  salePrice: number | null;
  vatRate: number;
  categoryId: string | null;
  active: boolean;
  tracksStock: boolean;
  minStock: number | null;
  stockOnHand: number;
  reserved: number;
};

/** O que a linha traz para os campos do produto (só as colunas presentes). */
type ProductValues = Partial<{
  barcode: string | null;
  name: string | null;
  description: string | null;
  unit: ProductUnit | null;
  salePrice: number | null;
  vatRate: number | null;
  category: string | null;
  active: boolean | null;
  tracksStock: boolean | null;
  minStock: number | null;
}>;

type ProductCol = { kind: "field"; key: ProductKey } | { kind: "custom"; field: CustomField } | { kind: "ignore" };

interface PlannedProduct {
  row: number;
  sku: string;
  id: string;
  existing: ProductState | null;
  /** Dados a gravar (criar: todos; atualizar: só os que mudam). */
  data: Prisma.ProductUncheckedCreateInput | Prisma.ProductUncheckedUpdateInput;
  categoryKey: string | null | undefined;
  customValues: Array<{ fieldId: string; columns: ValueColumns }>;
  fields: string[];
  name: string;
}

interface LinkState {
  id: string;
  productId: string;
  companyId: string;
  supplierSku: string | null;
  costPrice: number | null;
  preferred: boolean;
}

const num = (d: Prisma.Decimal | null) => (d === null ? null : Number(d));
const categoryKey = (name: string) => name.trim().toLocaleLowerCase("pt-PT");
/** NIF sem espaços, pontos e hífenes, em maiúsculas, sem o «PT» à frente. */
export const normalizeTaxId = (s: string) => s.replace(/[\s.\-]/g, "").toUpperCase().replace(/^PT(?=\d{9}$)/, "");

const columnsKey = (c: ValueColumns) =>
  JSON.stringify([c.valueText, c.valueNumber, c.valueDate ? c.valueDate.toISOString() : null, c.valueBoolean, c.valueJson === Prisma.JsonNull ? null : c.valueJson]);

/** Ordem das colunas: A < B < … < Z < AA (sem coluna primeiro). */
const columnKey = (c: string | null) => (c === null ? "" : c.padStart(3, " "));

class ErrorList {
  private readonly kept: Array<CatalogImportError & { seq: number }> = [];
  count = 0;
  add(sheet: string, row: number | null, column: number | null, message: string) {
    this.count++;
    // Guardam-se mais do que os que se mostram, para os mostrados serem os primeiros pela ordem do ficheiro.
    if (this.kept.length < MAX_ERRORS * 10) this.kept.push({ sheet, row, column: column === null ? null : columnLetters(column), message, seq: this.count });
  }
  /** Pela ordem do ficheiro: a folha dos produtos, depois a dos fornecedores; por linha e coluna. */
  sorted(): CatalogImportError[] {
    const sheetOrder = (s: string) => (fold(s) === fold(SHEET.products) ? 0 : 1);
    return [...this.kept]
      .sort((a, b) => sheetOrder(a.sheet) - sheetOrder(b.sheet) || (a.row ?? 0) - (b.row ?? 0) || (columnKey(a.column) < columnKey(b.column) ? -1 : columnKey(a.column) > columnKey(b.column) ? 1 : 0) || a.seq - b.seq)
      .slice(0, MAX_ERRORS)
      .map(({ seq: _seq, ...e }) => e);
  }
}

/** Liga os cabeçalhos (pela 1.ª linha da folha) às colunas conhecidas; erros para os desconhecidos e repetidos. */
function mapHeader<T>(
  sheet: ReadSheet,
  errors: ErrorList,
  resolve: (folded: string, header: string) => T | "unknown",
): { headerRow: number; cols: Map<number, T>; errors: number } | null {
  const first = sheet.rows[0];
  if (!first) return null;
  const cols = new Map<number, T>();
  const seen = new Map<string, number>();
  const before = errors.count;
  first.cells.forEach((cell, i) => {
    if (cell === null) return;
    const header = typeof cell === "object" ? "" : String(cell).trim();
    if (!header) return;
    const key = fold(header);
    if (seen.has(key)) return errors.add(sheet.name, first.row, i, `A coluna «${header}» aparece duas vezes`);
    seen.set(key, i);
    const col = resolve(key, header);
    if (col === "unknown") return errors.add(sheet.name, first.row, i, `Coluna desconhecida: «${header}» (vê os nomes das colunas na folha «${SHEET.help}»)`);
    cols.set(i, col);
  });
  return { headerRow: first.row, cols, errors: errors.count - before };
}

@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly products: ProductsService,
    private readonly modules: ModulesService,
    private readonly audit: AuditService,
    private readonly computed: ComputedFieldsService,
  ) {}

  private productFields() {
    return this.prisma.customField.findMany({ where: { entityType: "PRODUCT", scopeId: "" }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }] });
  }

  // ---------------------------------------------------------------------------------------------------- exportar

  /** O catálogo inteiro (ou só o modelo, sem produtos). A folha dos fornecedores só a quem vê custos. */
  async exportWorkbook(role: Role | undefined, template = false): Promise<Uint8Array> {
    const seesCosts = this.products.seesCosts(role);
    const stockOn = this.modules.isEnabled("stock");
    const reservedOn = stockOn && this.modules.isEnabled("encomendas");
    const fields = await this.productFields();
    const headers = customFieldHeaders(fields);

    const products = template
      ? []
      : await this.prisma.product.findMany({
          orderBy: [{ sku: "asc" }],
          include: {
            category: { select: { name: true } },
            suppliers: { include: { company: { select: { name: true, taxId: true } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
          },
        });
    const values = new Map<string, Map<string, unknown>>();
    if (!template && fields.length > 0) {
      const byId = new Map(fields.map((f) => [f.id, f]));
      const rows = await this.prisma.customFieldValue.findMany({ where: { entityType: "PRODUCT", customFieldId: { in: fields.map((f) => f.id) } } });
      for (const v of rows) {
        const f = byId.get(v.customFieldId)!;
        if (!values.has(v.entityId)) values.set(v.entityId, new Map());
        values.get(v.entityId)!.set(v.customFieldId, fromValueColumns(f.fieldType, v));
      }
    }

    const productHeader: CellValue[] = [
      ...PRODUCT_COLUMNS.map((c) => c.header),
      ...fields.map((f) => headers.get(f.id)!),
      ...(stockOn ? [STOCK_HEADER] : []),
      ...(reservedOn ? [RESERVED_HEADER] : []),
    ];
    const productRows: CellValue[][] = products.map((p) => {
      const fixed: Record<ProductKey, CellValue> = {
        sku: p.sku,
        barcode: p.barcode,
        name: p.name,
        description: p.description,
        unit: p.unit,
        salePrice: num(p.salePrice),
        vatRate: Number(p.vatRate),
        category: p.category?.name ?? null,
        active: yesNo(p.active),
        tracksStock: yesNo(p.tracksStock),
        minStock: num(p.minStock),
      };
      const own = values.get(p.id);
      return [
        ...PRODUCT_COLUMNS.map((c) => fixed[c.key]),
        ...fields.map((f) => customFieldCell(f.fieldType, own?.get(f.id) ?? null)),
        ...(stockOn ? [p.tracksStock ? Number(p.stockOnHand) : null] : []),
        ...(reservedOn ? [p.tracksStock ? Number(p.reserved) : null] : []),
      ];
    });

    const sheets: SheetToWrite[] = [
      {
        name: SHEET.products,
        widths: [...PRODUCT_COLUMNS.map((c) => c.width), ...fields.map((f) => Math.max(12, headers.get(f.id)!.length + 2)), ...(stockOn ? [22] : []), ...(reservedOn ? [20] : [])],
        rows: [productHeader, ...productRows],
      },
    ];
    if (seesCosts) {
      const supplierRows: CellValue[][] = products.flatMap((p) =>
        p.suppliers.map((s) => [p.sku, s.company.name, s.company.taxId, s.supplierSku, num(s.costPrice), yesNo(s.preferredFor !== null)]),
      );
      sheets.push({ name: SHEET.suppliers, widths: SUPPLIER_COLUMNS.map((c) => c.width), rows: [SUPPLIER_COLUMNS.map((c) => c.header), ...supplierRows] });
    }
    sheets.push({ name: SHEET.help, widths: [14, 26, 110], rows: this.helpRows(fields, headers, seesCosts, stockOn, reservedOn) });
    return writeXlsx(sheets);
  }

  private helpRows(fields: CustomField[], headers: Map<string, string>, seesCosts: boolean, stockOn: boolean, reservedOn: boolean): CellValue[][] {
    const rules = [
      "Exportar e voltar a importar o mesmo ficheiro não muda nada.",
      "Os produtos são identificados pela «Referência»: a que já existe é atualizada; a que não existe é criada. A importação nunca apaga produtos nem fornecedores.",
      "Uma coluna que não está no ficheiro não mexe em nada; uma célula vazia numa coluna que está no ficheiro apaga o valor. Ex.: um ficheiro só com «Referência» e «Preço sem IVA» atualiza só os preços.",
      "A ordem das colunas não conta, mas os nomes têm de ser estes (uma coluna desconhecida é um erro). As colunas «(só leitura)» são ignoradas.",
      "Antes de gravar, o CRM mostra o que vai mudar e todos os erros (folha, linha e coluna). Só se importa um ficheiro sem erros, e é tudo ou nada.",
    ];
    const rows: CellValue[][] = [["Folha", "Coluna", "O que é"], ...rules.map((r) => ["", "", r] as CellValue[]), ["", "", ""]];
    const add = (sheet: string, cols: ReadonlyArray<ColumnDef<string>>) => cols.forEach((c) => rows.push([sheet, c.header, c.help]));
    add(SHEET.products, PRODUCT_COLUMNS);
    for (const f of fields) rows.push([SHEET.products, headers.get(f.id)!, customFieldHelp(f)]);
    if (stockOn) rows.push([SHEET.products, STOCK_HEADER, "O stock atual, só para consulta (o stock muda pelos movimentos de stock)."]);
    if (reservedOn) rows.push([SHEET.products, RESERVED_HEADER, "Reservado para encomendas, só para consulta."]);
    if (seesCosts) add(SHEET.suppliers, SUPPLIER_COLUMNS);
    if (seesCosts) {
      rows.push([SHEET.suppliers, "", "Uma linha por produto e fornecedor. Os fornecedores de um produto que não estão no ficheiro ficam como estão."]);
    }
    rows.push(["", "Unidades", Object.entries(UNIT_LABELS).map(([code, label]) => `${code} = ${label}`).join("; ")]);
    return rows;
  }

  // ---------------------------------------------------------------------------------------------------- importar

  async importWorkbook(data: Uint8Array, opts: { dryRun: boolean; fileName: string | null; actorId: string | null; ip: string | null }): Promise<CatalogImportReport> {
    let sheets: ReadSheet[];
    try {
      sheets = readXlsx(data, {
        wanted: (name) => fold(name) === fold(SHEET.products) || fold(name) === fold(SHEET.suppliers),
        maxRows: MAX_SUPPLIER_ROWS + 1,
      });
    } catch (err) {
      if (err instanceof XlsxError) throw new BadRequestException(err.message);
      throw err;
    }
    const productSheet = sheets.find((s) => fold(s.name) === fold(SHEET.products));
    const supplierSheet = sheets.find((s) => fold(s.name) === fold(SHEET.suppliers));
    if (!productSheet && !supplierSheet) throw new BadRequestException(`O ficheiro não tem a folha «${SHEET.products}» nem a folha «${SHEET.suppliers}»`);

    const errors = new ErrorList();
    const report: CatalogImportReport = {
      applied: false,
      fileName: opts.fileName,
      products: { created: 0, updated: 0, unchanged: 0 },
      suppliers: { created: 0, updated: 0, unchanged: 0 },
      newCategories: [],
      companiesMarkedAsSuppliers: 0,
      changes: [],
      changeCount: 0,
      errors: [],
      errorCount: 0,
    };

    // ---- Estado atual ----
    const fields = await this.productFields();
    const headers = customFieldHeaders(fields);
    const all = await this.prisma.product.findMany({
      select: { id: true, sku: true, barcode: true, name: true, description: true, unit: true, salePrice: true, vatRate: true, categoryId: true, active: true, tracksStock: true, minStock: true, stockOnHand: true, reserved: true },
    });
    const bySku = new Map<string, ProductState>(
      all.map((p) => [
        p.sku,
        { ...p, salePrice: num(p.salePrice), vatRate: Number(p.vatRate), minStock: num(p.minStock), stockOnHand: Number(p.stockOnHand), reserved: Number(p.reserved) },
      ]),
    );
    const categories = await this.prisma.productCategory.findMany();
    const categoryByKey = new Map(categories.map((c) => [c.nameKey, c]));
    const categoryById = new Map(categories.map((c) => [c.id, c]));

    // ---- Produtos ----
    const planned = new Map<string, PlannedProduct>();
    const skusInSheet = new Set<string>();
    const newCategories = new Map<string, string>(); // chave → nome (como aparece primeiro)
    if (productSheet) await this.planProducts(productSheet, errors, { fields, headers, bySku, categoryByKey, categoryById, planned, newCategories, skusInSheet });

    // ---- Fornecedores ----
    const links = supplierSheet ? await this.planSuppliers(supplierSheet, errors, { bySku, planned, skusInSheet }) : null;

    report.errorCount = errors.count;
    report.errors = errors.sorted();
    report.newCategories = [...newCategories.values()].sort((a, b) => a.localeCompare(b, "pt"));
    for (const p of planned.values()) {
      if (!p.existing) report.products.created++;
      else if (p.fields.length > 0) report.products.updated++;
      else report.products.unchanged++;
    }
    if (links) {
      report.suppliers = links.counts;
      report.companiesMarkedAsSuppliers = links.markCompanies.size;
    }

    // Alterações por produto (as dos fornecedores juntam-se às do produto).
    const changes = new Map<string, CatalogImportReport["changes"][number]>();
    for (const p of planned.values()) {
      if (!p.existing || p.fields.length > 0) changes.set(p.sku, { sku: p.sku, name: p.name, action: p.existing ? "updated" : "created", fields: [...p.fields] });
    }
    for (const [sku, labels] of links?.changesBySku ?? []) {
      const entry = changes.get(sku) ?? { sku, name: planned.get(sku)?.name ?? bySku.get(sku)?.name ?? sku, action: "updated" as const, fields: [] };
      entry.fields.push(...labels);
      changes.set(sku, entry);
    }
    const sorted = [...changes.values()].sort((a, b) => a.sku.localeCompare(b.sku));
    report.changeCount = sorted.length;
    report.changes = sorted.slice(0, MAX_CHANGES);

    if (errors.count > 0) {
      if (opts.dryRun) return report;
      throw new BadRequestException({ statusCode: 400, message: "O ficheiro tem erros: nada foi importado", report });
    }
    if (opts.dryRun) return report;

    await this.apply(planned, newCategories, links);
    report.applied = true;
    await this.audit.record({
      action: "product.catalog_imported",
      actorId: opts.actorId,
      targetType: "product",
      metadata: {
        fileName: opts.fileName,
        productsCreated: report.products.created,
        productsUpdated: report.products.updated,
        suppliersCreated: report.suppliers.created,
        suppliersUpdated: report.suppliers.updated,
        newCategories: report.newCategories.length,
      },
      ip: opts.ip,
    });
    return report;
  }

  private async planProducts(
    sheet: ReadSheet,
    errors: ErrorList,
    ctx: {
      fields: CustomField[];
      headers: Map<string, string>;
      bySku: Map<string, ProductState>;
      categoryByKey: Map<string, { id: string; name: string; active: boolean }>;
      categoryById: Map<string, { id: string; name: string; active: boolean }>;
      planned: Map<string, PlannedProduct>;
      newCategories: Map<string, string>;
      skusInSheet: Set<string>;
    },
  ) {
    const fixed = new Map(PRODUCT_COLUMNS.map((c) => [fold(c.header), c.key]));
    const custom = new Map(ctx.fields.map((f) => [fold(ctx.headers.get(f.id)!), f]));
    const header = mapHeader<ProductCol>(sheet, errors, (key, text) => {
      if (fixed.has(key)) return { kind: "field", key: fixed.get(key)! };
      // Um campo calculado (Fase F2b) não se escreve: a coluna (que a exportação traz) ignora-se.
      if (custom.has(key)) return customFieldRules(custom.get(key)!).computeFormula ? { kind: "ignore" } : { kind: "custom", field: custom.get(key)! };
      if (isReadOnlyHeader(text)) return { kind: "ignore" };
      return "unknown";
    });
    if (!header) return;
    const skuCol = [...header.cols].find(([, c]) => c.kind === "field" && c.key === "sku")?.[0];
    if (skuCol === undefined) return errors.add(sheet.name, header.headerRow, null, "Falta a coluna «Referência»");
    if (header.errors > 0) return;
    const rows = sheet.rows.slice(1);
    if (rows.length > MAX_PRODUCT_ROWS) return errors.add(sheet.name, null, null, `A folha tem produtos a mais (no máximo ${MAX_PRODUCT_ROWS})`);

    const labelOf = (key: ProductKey) => PRODUCT_COLUMNS.find((c) => c.key === key)!.header;
    const fieldCols = [...header.cols].filter(([i]) => i !== skuCol);
    const present = new Set(fieldCols.flatMap(([, c]) => (c.kind === "field" ? [c.key] : [])));
    const seenRow = new Map<string, number>();
    // Valores existentes dos campos personalizados presentes (só dos produtos do ficheiro).
    const customCols = fieldCols.filter(([, c]) => c.kind === "custom") as Array<[number, { kind: "custom"; field: CustomField }]>;

    const pending: Array<{ row: number; sku: string; values: ProductValues; custom: Array<{ field: CustomField; value: unknown; col: number }> }> = [];
    for (const { row, cells } of rows) {
      const cell = (i: number): RawCell => cells[i] ?? null;
      const skuParsed = parseText(cell(skuCol), 64);
      if (!skuParsed.ok) {
        errors.add(sheet.name, row, skuCol, `Referência: ${skuParsed.error}`);
        continue;
      }
      if (!skuParsed.value) {
        errors.add(sheet.name, row, skuCol, "Referência: indica a referência");
        continue;
      }
      const sku = normalizeSku(skuParsed.value);
      if (seenRow.has(sku)) {
        errors.add(sheet.name, row, skuCol, `Referência ${sku} repetida (já está na linha ${seenRow.get(sku)})`);
        continue;
      }
      seenRow.set(sku, row);
      ctx.skusInSheet.add(sku);

      const values: ProductValues = {};
      const customValues: Array<{ field: CustomField; value: unknown; col: number }> = [];
      let rowOk = true;
      const fail = (col: number, message: string) => {
        errors.add(sheet.name, row, col, message);
        rowOk = false;
      };
      for (const [i, col] of fieldCols) {
        if (col.kind === "ignore") continue;
        if (col.kind === "custom") {
          const parsed = customFieldInput(col.field.fieldType, cell(i));
          if (!parsed.ok) fail(i, `«${col.field.fieldLabel}»: ${parsed.error}`);
          else customValues.push({ field: col.field, value: parsed.value, col: i });
          continue;
        }
        const c = cell(i);
        const parsed: Parsed<unknown> = (() => {
          switch (col.key) {
            case "barcode":
              return parseText(c, 32);
            case "name":
              return parseText(c, 200);
            case "description":
              return parseText(c, 5000);
            case "unit":
              return parseUnit(c);
            case "salePrice":
              return parseDecimal(c, { decimals: 2, min: 0, max: MAX_MONEY });
            case "vatRate":
              return parseDecimal(c, { decimals: 2, min: 0, max: 100 });
            case "category":
              return parseText(c, 100);
            case "active":
            case "tracksStock":
              return parseBoolean(c);
            case "minStock":
              return parseDecimal(c, { decimals: 2, min: 0, max: MAX_MONEY });
            default:
              return { ok: true, value: null };
          }
        })();
        if (!parsed.ok) fail(i, `${labelOf(col.key)}: ${parsed.error}`);
        else (values as Record<string, unknown>)[col.key] = parsed.value;
      }
      if (rowOk) pending.push({ row, sku, values, custom: customValues });
    }

    // Valores atuais dos campos personalizados dos produtos que já existem.
    const current = new Map<string, Map<string, ValueColumns>>();
    if (customCols.length > 0) {
      const ids = pending.flatMap((p) => (ctx.bySku.get(p.sku) ? [ctx.bySku.get(p.sku)!.id] : []));
      for (let i = 0; i < ids.length; i += 5000) {
        const chunk = await this.prisma.customFieldValue.findMany({
          where: { entityType: "PRODUCT", entityId: { in: ids.slice(i, i + 5000) }, customFieldId: { in: customCols.map(([, c]) => c.field.id) } },
        });
        for (const v of chunk) {
          if (!current.has(v.entityId)) current.set(v.entityId, new Map());
          current.get(v.entityId)!.set(v.customFieldId, {
            valueText: v.valueText,
            valueNumber: v.valueNumber,
            valueDate: v.valueDate,
            valueBoolean: v.valueBoolean,
            valueJson: v.valueJson === null ? Prisma.JsonNull : (v.valueJson as Prisma.InputJsonValue),
          });
        }
      }
    }
    const EMPTY_KEY = columnsKey({ valueText: null, valueNumber: null, valueDate: null, valueBoolean: null, valueJson: Prisma.JsonNull });
    const colOf = (key: ProductKey) => fieldCols.find(([, c]) => c.kind === "field" && c.key === key)?.[0] ?? skuCol;

    for (const { row, sku, values, custom: customValues } of pending) {
      const existing = ctx.bySku.get(sku) ?? null;
      let rowOk = true;
      const fail = (key: ProductKey | null, message: string, col?: number) => {
        errors.add(sheet.name, row, col ?? (key ? colOf(key) : skuCol), message);
        rowOk = false;
      };
      // Obrigatórios: o nome num produto novo; nos que existem, não se esvaziam os campos que não podem ficar vazios.
      if (!existing && !values.name) fail(present.has("name") ? "name" : null, "Nome: obrigatório num produto novo");
      if (existing) {
        for (const key of ["name", "unit", "vatRate", "active", "tracksStock"] as const) {
          if (present.has(key) && values[key] === null) fail(key, `${labelOf(key)}: não pode ficar vazio`);
        }
      }
      // Categoria pelo nome (criada se não existir; desativada só se já era a do produto).
      let categoryId: string | null | undefined;
      let catKey: string | null | undefined;
      if (present.has("category")) {
        if (values.category === null || values.category === undefined) {
          categoryId = null;
          catKey = null;
        } else {
          catKey = categoryKey(values.category);
          const cat = ctx.categoryByKey.get(catKey);
          if (cat) {
            categoryId = cat.id;
            if (!cat.active && existing?.categoryId !== cat.id) fail("category", `Categoria: a categoria «${cat.name}» está desativada`);
          } else if (!ctx.newCategories.has(catKey)) ctx.newCategories.set(catKey, values.category);
        }
      }
      // Deixar de controlar stock só com o stock e o reservado a zero (como na ficha).
      if (existing && values.tracksStock === false && existing.tracksStock) {
        if (existing.stockOnHand !== 0) fail("tracksStock", "Controla stock: para deixar de controlar stock, acerta primeiro o stock para zero");
        else if (existing.reserved !== 0) fail("tracksStock", "Controla stock: o produto tem stock reservado para encomendas");
      }
      // Campos personalizados: as validações da ficha. Um obrigatório que já estava vazio pode continuar vazio.
      const customWrites: PlannedProduct["customValues"] = [];
      const changedLabels: string[] = [];
      const formula = productFormulaValues(values, existing, customValues, existing ? current.get(existing.id) : undefined);
      for (const { field, value, col } of customValues) {
        const before = existing ? current.get(existing.id)?.get(field.id) : undefined;
        const beforeKey = before ? columnsKey(before) : EMPTY_KEY;
        const empty = value === null || (Array.isArray(value) && value.length === 0);
        if (empty && field.isRequired && beforeKey === EMPTY_KEY && existing) continue;
        let columns: ValueColumns;
        try {
          columns = toValueColumns(field, value, before ? storedValue(field, before) : existing ? null : undefined, formula);
        } catch (err) {
          fail(null, (err as Error).message, col);
          continue;
        }
        if (columnsKey(columns) !== beforeKey) {
          customWrites.push({ fieldId: field.id, columns });
          changedLabels.push(ctx.headers.get(field.id)!);
        }
      }
      if (!rowOk) continue;

      const name = values.name ?? existing?.name ?? sku;
      if (!existing) {
        const id = randomUUID();
        ctx.planned.set(sku, {
          row,
          sku,
          id,
          existing: null,
          name,
          categoryKey: catKey,
          customValues: customWrites,
          fields: [],
          data: {
            id,
            sku,
            barcode: values.barcode ?? null,
            name: values.name!,
            description: values.description ?? null,
            unit: values.unit ?? undefined,
            salePrice: values.salePrice ?? null,
            vatRate: values.vatRate ?? undefined,
            categoryId: categoryId ?? null,
            active: values.active ?? undefined,
            tracksStock: values.tracksStock ?? undefined,
            minStock: values.minStock ?? null,
          },
        });
        continue;
      }
      const data: Prisma.ProductUncheckedUpdateInput = {};
      const changed: string[] = [];
      const set = <K extends keyof ProductState>(key: ProductKey, field: K, next: ProductState[K] | undefined) => {
        if (!present.has(key) || next === undefined || next === existing[field]) return;
        (data as Record<string, unknown>)[field] = next;
        changed.push(labelOf(key));
      };
      set("barcode", "barcode", values.barcode);
      set("name", "name", values.name ?? undefined);
      set("description", "description", values.description);
      set("unit", "unit", values.unit ?? undefined);
      set("salePrice", "salePrice", values.salePrice);
      set("vatRate", "vatRate", values.vatRate ?? undefined);
      set("active", "active", values.active ?? undefined);
      set("tracksStock", "tracksStock", values.tracksStock ?? undefined);
      set("minStock", "minStock", values.minStock);
      // Categoria nova (criada na importação: o id só existe depois) ou outra das que existem.
      if (catKey !== undefined && (categoryId === undefined || categoryId !== existing.categoryId)) {
        if (categoryId !== undefined) data.categoryId = categoryId;
        changed.push(labelOf("category"));
      }
      ctx.planned.set(sku, { row, sku, id: existing.id, existing, name, categoryKey: catKey, customValues: customWrites, fields: [...changed, ...changedLabels], data });
    }

    // Códigos de barras únicos no fim (os do ficheiro e os dos outros produtos).
    const owner = new Map<string, string>();
    for (const p of ctx.bySku.values()) if (p.barcode && !ctx.planned.has(p.sku)) owner.set(p.barcode, p.sku);
    for (const p of ctx.planned.values()) {
      const next = ("barcode" in p.data ? (p.data as { barcode: string | null }).barcode : p.existing?.barcode) ?? null;
      if (!next) continue;
      const other = owner.get(next);
      if (other && other !== p.sku) errors.add(sheet.name, p.row, colOf("barcode"), `Código de barras ${next}: já é do produto ${other}`);
      else owner.set(next, p.sku);
    }
  }

  private async planSuppliers(sheet: ReadSheet, errors: ErrorList, ctx: { bySku: Map<string, ProductState>; planned: Map<string, PlannedProduct>; skusInSheet: Set<string> }) {
    const fixed = new Map(SUPPLIER_COLUMNS.map((c) => [fold(c.header), c.key]));
    const header = mapHeader<SupplierKey>(sheet, errors, (key) => fixed.get(key) ?? "unknown");
    const counts = { created: 0, updated: 0, unchanged: 0 };
    const result = {
      counts,
      creates: [] as Array<{ productId: string; companyId: string; supplierSku: string | null; costPrice: number | null }>,
      updates: [] as Array<{ id: string; data: Prisma.ProductSupplierUncheckedUpdateInput }>,
      /** Preferido final por produto: id da empresa ou null (sem preferido); só os produtos em que muda. */
      preferred: new Map<string, string | null>(),
      markCompanies: new Set<string>(),
      changesBySku: new Map<string, string[]>(),
    };
    if (!header) return result;
    const colOf = (key: SupplierKey) => [...header.cols].find(([, k]) => k === key)?.[0];
    const skuCol = colOf("sku");
    const missing = skuCol === undefined || (colOf("supplier") === undefined && colOf("taxId") === undefined);
    if (skuCol === undefined) errors.add(sheet.name, header.headerRow, null, "Falta a coluna «Referência do produto»");
    if (colOf("supplier") === undefined && colOf("taxId") === undefined) errors.add(sheet.name, header.headerRow, null, "Falta a coluna «Fornecedor» ou «NIF do fornecedor»");
    if (header.errors > 0 || missing || skuCol === undefined) return result;
    const rows = sheet.rows.slice(1);
    if (rows.length > MAX_SUPPLIER_ROWS) {
      errors.add(sheet.name, null, null, `A folha tem linhas a mais (no máximo ${MAX_SUPPLIER_ROWS})`);
      return result;
    }

    const companies = await this.prisma.company.findMany({ select: { id: true, name: true, taxId: true, isSupplier: true } });
    const byTax = new Map<string, typeof companies>();
    const byName = new Map<string, typeof companies>();
    for (const c of companies) {
      if (c.taxId && normalizeTaxId(c.taxId)) byTax.set(normalizeTaxId(c.taxId), [...(byTax.get(normalizeTaxId(c.taxId)) ?? []), c]);
      byName.set(fold(c.name), [...(byName.get(fold(c.name)) ?? []), c]);
    }
    const companyName = new Map(companies.map((c) => [c.id, c.name]));

    type Row = { row: number; sku: string; productId: string; existing: boolean; companyId: string; supplierSku?: string | null; costPrice?: number | null; preferred?: boolean | null };
    const parsedRows: Row[] = [];
    const seen = new Map<string, number>();
    const label = (key: SupplierKey) => SUPPLIER_COLUMNS.find((c) => c.key === key)!.header;
    for (const { row, cells } of rows) {
      const cell = (key: SupplierKey): RawCell => {
        const i = colOf(key);
        return i === undefined ? null : (cells[i] ?? null);
      };
      let rowOk = true;
      const fail = (key: SupplierKey | null, message: string) => {
        errors.add(sheet.name, row, key === null ? skuCol : (colOf(key) ?? skuCol), message);
        rowOk = false;
      };
      const skuText = parseText(cell("sku"), 64);
      if (!skuText.ok) {
        fail("sku", `${label("sku")}: ${skuText.error}`);
        continue;
      }
      if (!skuText.value) {
        fail("sku", `${label("sku")}: indica a referência do produto`);
        continue;
      }
      const sku = normalizeSku(skuText.value);
      const product = ctx.planned.get(sku) ?? null;
      const existingProduct = ctx.bySku.get(sku) ?? null;
      if (!product && !existingProduct && !ctx.skusInSheet.has(sku)) {
        fail("sku", `O produto ${sku} não existe nem está na folha «${SHEET.products}»`);
        continue;
      }
      // Um produto novo cuja linha tem erros: as linhas dele continuam a ser validadas (nada se grava com erros).
      const productId = product?.id ?? existingProduct?.id ?? `por-criar:${sku}`;

      // Empresa: pelo NIF; sem NIF, pelo nome.
      let companyId: string | null = null;
      const tax = parseText(cell("taxId"), 32);
      const name = parseText(cell("supplier"), 200);
      if (!tax.ok) fail("taxId", `${label("taxId")}: ${tax.error}`);
      else if (!name.ok) fail("supplier", `${label("supplier")}: ${name.error}`);
      else if (tax.value) {
        const found = byTax.get(normalizeTaxId(tax.value)) ?? [];
        if (found.length === 0) fail("taxId", `Não há nenhuma empresa com o NIF ${tax.value} (a importação não cria empresas)`);
        else if (found.length > 1) fail("taxId", `Há ${found.length} empresas com o NIF ${tax.value}: corrige-as antes de importar`);
        else companyId = found[0].id;
      } else if (name.value) {
        const found = byName.get(fold(name.value)) ?? [];
        if (found.length === 0) fail("supplier", `Não há nenhuma empresa «${name.value}» (a importação não cria empresas)`);
        else if (found.length > 1) fail("supplier", `Há ${found.length} empresas «${name.value}»: indica o NIF`);
        else companyId = found[0].id;
      } else fail(colOf("taxId") !== undefined ? "taxId" : "supplier", "Indica o fornecedor (o NIF ou o nome)");

      const out: Row = { row, sku, productId, existing: existingProduct !== null, companyId: companyId ?? "" };
      if (colOf("supplierSku") !== undefined) {
        const v = parseText(cell("supplierSku"), 64);
        if (!v.ok) fail("supplierSku", `${label("supplierSku")}: ${v.error}`);
        else out.supplierSku = v.value;
      }
      if (colOf("costPrice") !== undefined) {
        const v = parseDecimal(cell("costPrice"), { decimals: 4, min: 0, max: MAX_MONEY });
        if (!v.ok) fail("costPrice", `${label("costPrice")}: ${v.error}`);
        else out.costPrice = v.value;
      }
      if (colOf("preferred") !== undefined) {
        const v = parseBoolean(cell("preferred"));
        if (!v.ok) fail("preferred", `${label("preferred")}: ${v.error}`);
        else out.preferred = v.value;
      }
      if (!rowOk || !companyId) continue;
      const key = `${sku}\u0000${companyId}`;
      if (seen.has(key)) {
        fail(colOf("taxId") !== undefined && tax.ok && tax.value ? "taxId" : "supplier", `O fornecedor ${companyName.get(companyId)} já está na linha ${seen.get(key)} para o produto ${sku}`);
        continue;
      }
      seen.set(key, row);
      parsedRows.push(out);
    }

    // Um preferido por produto.
    const yesBySku = new Map<string, Row[]>();
    for (const r of parsedRows) if (r.preferred === true) yesBySku.set(r.sku, [...(yesBySku.get(r.sku) ?? []), r]);
    for (const [sku, list] of yesBySku) {
      for (const r of list.slice(1)) errors.add(sheet.name, r.row, colOf("preferred") ?? skuCol, `O produto ${sku} tem mais de um fornecedor preferido (linhas ${list.map((x) => x.row).join(", ")})`);
    }

    // Ligações atuais dos produtos do ficheiro.
    const productIds = [...new Set(parsedRows.filter((r) => r.existing).map((r) => r.productId))];
    const current: LinkState[] = [];
    for (let i = 0; i < productIds.length; i += 5000) {
      const chunk = await this.prisma.productSupplier.findMany({ where: { productId: { in: productIds.slice(i, i + 5000) } } });
      current.push(...chunk.map((l) => ({ id: l.id, productId: l.productId, companyId: l.companyId, supplierSku: l.supplierSku, costPrice: num(l.costPrice), preferred: l.preferredFor !== null })));
    }
    const linksByProduct = new Map<string, LinkState[]>();
    for (const l of current) linksByProduct.set(l.productId, [...(linksByProduct.get(l.productId) ?? []), l]);

    const rowsByProduct = new Map<string, Row[]>();
    for (const r of parsedRows) rowsByProduct.set(r.productId, [...(rowsByProduct.get(r.productId) ?? []), r]);
    const isSupplier = new Map(companies.map((c) => [c.id, c.isSupplier]));

    for (const [productId, productRows] of rowsByProduct) {
      const sku = productRows[0].sku;
      const links = linksByProduct.get(productId) ?? [];
      const before = links.find((l) => l.preferred)?.companyId ?? null;
      // Preferido final: o «Sim» do ficheiro; senão o atual, a não ser que o ficheiro diga «Não» para ele; num
      // produto ainda sem fornecedores, o primeiro que não diz «Não» (como na ficha, o primeiro fica preferido).
      let after: string | null = before;
      const yes = productRows.find((r) => r.preferred === true);
      if (yes) after = yes.companyId;
      else if (before && productRows.some((r) => r.companyId === before && r.preferred === false)) after = null;
      else if (links.length === 0) after = productRows.find((r) => r.preferred !== false)?.companyId ?? null;
      if (after !== before) result.preferred.set(productId, after);

      const labels: string[] = [];
      for (const r of productRows) {
        const link = links.find((l) => l.companyId === r.companyId);
        const who = companyName.get(r.companyId)!;
        if (!isSupplier.get(r.companyId)) result.markCompanies.add(r.companyId);
        if (!link) {
          result.creates.push({ productId, companyId: r.companyId, supplierSku: r.supplierSku ?? null, costPrice: r.costPrice ?? null });
          counts.created++;
          labels.push(`Fornecedor ${who} (novo)`);
          continue;
        }
        const data: Prisma.ProductSupplierUncheckedUpdateInput = {};
        const what: string[] = [];
        if (r.supplierSku !== undefined && r.supplierSku !== link.supplierSku) {
          data.supplierSku = r.supplierSku;
          what.push("referência");
        }
        if (r.costPrice !== undefined && r.costPrice !== link.costPrice) {
          data.costPrice = r.costPrice;
          what.push("custo");
        }
        if ((after === r.companyId) !== link.preferred) what.push("preferido");
        if (Object.keys(data).length > 0) result.updates.push({ id: link.id, data });
        if (what.length > 0) {
          counts.updated++;
          labels.push(`Fornecedor ${who} (${what.join(", ")})`);
        } else counts.unchanged++;
      }
      if (labels.length > 0) result.changesBySku.set(sku, labels);
    }
    return result;
  }

  private async apply(planned: Map<string, PlannedProduct>, newCategories: Map<string, string>, links: Awaited<ReturnType<CatalogService["planSuppliers"]>> | null) {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const categoryIds = new Map<string, string>();
          for (const [key, name] of newCategories) {
            const c = await tx.productCategory.create({ data: { name: name.trim(), nameKey: key } });
            categoryIds.set(key, c.id);
          }
          const withCategory = (p: PlannedProduct) => (p.categoryKey && categoryIds.has(p.categoryKey) ? { categoryId: categoryIds.get(p.categoryKey)! } : {});

          const creates = [...planned.values()].filter((p) => !p.existing);
          for (let i = 0; i < creates.length; i += 1000) {
            await tx.product.createMany({ data: creates.slice(i, i + 1000).map((p) => ({ ...(p.data as Prisma.ProductUncheckedCreateInput), ...withCategory(p) })) });
          }
          for (const p of planned.values()) {
            if (!p.existing) continue;
            const data = { ...(p.data as Prisma.ProductUncheckedUpdateInput), ...withCategory(p) };
            if (Object.keys(data).length > 0) await tx.product.update({ where: { id: p.id }, data });
          }
          const nameOf = new Map((await tx.customField.findMany({ where: { entityType: "PRODUCT" }, select: { id: true, fieldName: true } })).map((f) => [f.id, f.fieldName]));
          const customChanged = new Map<string, Set<string>>();
          for (const p of planned.values()) {
            for (const { fieldId, columns } of p.customValues) {
              await tx.customFieldValue.upsert({
                where: { customFieldId_entityId: { customFieldId: fieldId, entityId: p.id } },
                update: columns,
                create: { customFieldId: fieldId, entityType: "PRODUCT", entityId: p.id, ...columns },
              });
              const set = customChanged.get(p.id) ?? new Set<string>();
              set.add(nameOf.get(fieldId) ?? "");
              customChanged.set(p.id, set);
            }
          }
          // Os calculados que leem os personalizados importados (Fase F2b); os de base já foram com a escrita do produto.
          if (this.computed.has("PRODUCT")) {
            // Aos lotes: os produtos com os mesmos campos mudados recalculam-se juntos.
            const groups = new Map<string, { names: Set<string>; ids: string[] }>();
            for (const [id, names] of customChanged) {
              const key = [...names].sort().join("|");
              const g = groups.get(key) ?? { names, ids: [] };
              g.ids.push(id);
              groups.set(key, g);
            }
            for (const { names, ids } of groups.values()) {
              for (let i = 0; i < ids.length; i += 500) await this.computed.recompute("PRODUCT", ids.slice(i, i + 500), names, execOf(tx));
            }
          }
          if (links) {
            // Primeiro tira-se o preferido dos produtos em que muda (um por produto), depois cria-se e atualiza-se.
            const changing = [...links.preferred.keys()];
            for (let i = 0; i < changing.length; i += 5000) {
              await tx.productSupplier.updateMany({ where: { productId: { in: changing.slice(i, i + 5000) }, preferredFor: { not: null } }, data: { preferredFor: null } });
            }
            for (let i = 0; i < links.creates.length; i += 1000) {
              await tx.productSupplier.createMany({
                data: links.creates.slice(i, i + 1000).map((c) => ({ ...c, preferredFor: links.preferred.get(c.productId) === c.companyId ? c.productId : null })),
              });
            }
            for (const u of links.updates) await tx.productSupplier.update({ where: { id: u.id }, data: u.data });
            for (const [productId, companyId] of links.preferred) {
              if (companyId) await tx.productSupplier.updateMany({ where: { productId, companyId }, data: { preferredFor: productId } });
            }
            if (links.markCompanies.size > 0) await tx.company.updateMany({ where: { id: { in: [...links.markCompanies] } }, data: { isSupplier: true } });
          }
        },
        { timeout: 600_000, maxWait: 10_000 },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && (err.code === "P2002" || err.code === "P2025")) {
        throw new ConflictException("O catálogo mudou entretanto (outra pessoa alterou produtos ou fornecedores): volta a pré-visualizar o ficheiro");
      }
      throw err;
    }
  }
}
