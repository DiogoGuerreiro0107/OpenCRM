import { promises as fs } from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import {
  BillingCheck,
  BillingDocumentRequest,
  BillingProvider,
  BillingReceivable,
  BillingReceivablesSnapshot,
  BillingRejectedError,
  BillingResult,
  BillingStockItem,
  BillingStockSnapshot,
} from "../billing-provider";

/**
 * Programa de faturação POR FICHEIROS (Fase 7b, docs/plano-fase-7-faturacao.md; formato em
 * docs/faturacao-ficheiros.md): o pedido sai como ficheiro numa pasta partilhada e a confirmação entra por outro. O
 * registo do que foi enviado e do que foi confirmado vive em ficheiros (um por pedido) em `.opencrm/`, dentro da pasta
 * da faturação. O stock (Fase 7c) vem do ficheiro mais recente de uma terceira subpasta, que é do programa; os
 * documentos em dívida (Fase 9g), do ficheiro mais recente de uma quarta.
 */

export type FilesFormat = "json" | "csv";

export interface FilesConfig {
  /** A pasta da faturação (`BILLING_FILES_DIR`); null = não configurada. */
  root: string | null;
  exportFolder: string;
  importFolder: string;
  /** Onde o programa deixa o stock (Fase 7c). */
  stockFolder: string;
  /** Onde o programa deixa os documentos em dívida (Fase 9g). */
  receivablesFolder: string;
  format: FilesFormat;
  /** O programa lê notas de crédito (Fase 9j1): sem isto, não saem (um programa só de faturas emitiria uma fatura). */
  creditNotes?: boolean;
}

export const DEFAULT_STOCK_FOLDER = "stock";
export const DEFAULT_RECEIVABLES_FOLDER = "dividas";
/** Limites do ficheiro do stock (Fase 7c). */
export const MAX_STOCK_BYTES = 20 * 1024 * 1024;
export const MAX_STOCK_ROWS = 100_000;

/** A configuração das pastas não serve (nada foi escrito). */
export class FilesConfigError extends Error {}

/** Ficheiros de confirmação alterados há menos do que isto podem estar a meio de ser escritos: ficam para depois. */
export const SETTLE_MS = 5_000;

const PROCESSED = "processados";
const BROKEN = "com-erro";
const SEGMENT = /^[\p{L}\p{N}_-][\p{L}\p{N} _.-]{0,99}$/u;
/** Chaves aceites nas confirmações (dão nome a um ficheiro: nada de separadores nem de começar por «.»). */
const KEY = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/;

// ------------------------------------------------------------------------------------------------------ pastas

function segments(label: string, value: string): string[] | string {
  const v = value.trim();
  if (!v) return `${label}: indica a subpasta`;
  if (path.isAbsolute(v) || path.win32.isAbsolute(v) || /^[A-Za-z]:/.test(v)) return `${label}: tem de ser uma subpasta da pasta da faturação, não um caminho completo`;
  const parts = v.split(/[\\/]+/).filter((p) => p !== "");
  if (parts.length === 0 || parts.length > 5) return `${label}: indica a subpasta (até 5 níveis)`;
  for (const p of parts) {
    if (p === "." || p === "..") return `${label}: não pode ter «.» nem «..»`;
    if (p.startsWith(".")) return `${label}: as pastas não podem começar por «.»`;
    if (!SEGMENT.test(p) || p !== p.trimEnd()) return `${label}: «${p}» tem caracteres que não se usam em nomes de pastas`;
  }
  return parts;
}

/**
 * Erro das subpastas configuradas (relativas, sem sair da pasta da faturação, diferentes, nenhuma dentro de outra):
 * saída, entrada e, desde a Fase 7c, a do stock e, desde a 9g, a das dívidas.
 */
export function foldersError(
  exportFolder: string,
  importFolder: string,
  stockFolder: string = DEFAULT_STOCK_FOLDER,
  receivablesFolder: string = DEFAULT_RECEIVABLES_FOLDER,
): string | null {
  const folders = [
    { label: "Pasta de saída", short: "saída", of: "de saída", value: exportFolder },
    { label: "Pasta de entrada", short: "entrada", of: "de entrada", value: importFolder },
    { label: "Pasta do stock", short: "stock", of: "do stock", value: stockFolder },
    { label: "Pasta das dívidas", short: "dívidas", of: "das dívidas", value: receivablesFolder },
  ];
  const parsed: Array<{ short: string; of: string; parts: string[] }> = [];
  for (const f of folders) {
    const parts = segments(f.label, f.value);
    if (typeof parts === "string") return parts;
    parsed.push({ short: f.short, of: f.of, parts: parts.map((s) => s.toLowerCase()) });
  }
  for (let i = 0; i < parsed.length; i++) {
    for (let j = i + 1; j < parsed.length; j++) {
      const a = parsed[i].parts;
      const b = parsed[j].parts;
      const n = Math.min(a.length, b.length);
      if (a.slice(0, n).join("/") === b.slice(0, n).join("/")) {
        return a.length === b.length
          ? `As pastas ${parsed[i].of} e ${parsed[j].of} têm de ser diferentes`
          : `Uma das pastas (${parsed[i].short} ou ${parsed[j].short}) não pode estar dentro da outra`;
      }
    }
  }
  return null;
}

export interface FilesDirs {
  root: string;
  exportDir: string;
  importDir: string;
  processedDir: string;
  brokenDir: string;
  sentDir: string;
  resultsDir: string;
  stockDir: string;
  receivablesDir: string;
}

const inside = (root: string, p: string) => p !== root && p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

/** Resolve (e cria, se faltarem) as pastas; o caminho real de cada uma tem de ficar dentro da pasta da faturação. */
export async function resolveDirs(cfg: FilesConfig): Promise<FilesDirs> {
  if (!cfg.root) throw new FilesConfigError("A pasta da faturação não está definida (variável BILLING_FILES_DIR no servidor)");
  let root: string;
  try {
    root = await fs.realpath(cfg.root);
    if (!(await fs.stat(root)).isDirectory()) throw new Error();
  } catch {
    throw new FilesConfigError("A pasta da faturação (BILLING_FILES_DIR) não existe ou não é uma pasta");
  }
  const err = foldersError(cfg.exportFolder, cfg.importFolder, cfg.stockFolder, cfg.receivablesFolder);
  if (err) throw new FilesConfigError(err);
  const make = async (...rel: string[]) => {
    const p = path.join(root, ...rel);
    await fs.mkdir(p, { recursive: true });
    const real = await fs.realpath(p);
    if (!inside(root, real)) throw new FilesConfigError(`A pasta «${rel.join("/")}» aponta para fora da pasta da faturação`);
    return real;
  };
  const exportDir = await make(cfg.exportFolder.trim());
  const importDir = await make(cfg.importFolder.trim());
  return {
    root,
    exportDir,
    importDir,
    processedDir: await make(cfg.importFolder.trim(), PROCESSED),
    brokenDir: await make(cfg.importFolder.trim(), BROKEN),
    sentDir: await make(".opencrm", "enviados"),
    resultsDir: await make(".opencrm", "resultados"),
    stockDir: await make(cfg.stockFolder.trim()),
    receivablesDir: await make(cfg.receivablesFolder.trim()),
  };
}

// ------------------------------------------------------------------------------------------------------ saída

const safeName = (v: string) => v.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "_");

export function exportFileName(doc: BillingDocumentRequest, format: FilesFormat) {
  return `${safeName(doc.reference)}_${safeName(doc.idempotencyKey)}.${format}`;
}

export function toJsonFile(doc: BillingDocumentRequest, createdAt: Date) {
  return JSON.stringify({ formatVersion: 1, createdAt: createdAt.toISOString(), ...doc }, null, 2) + "\n";
}

export const CSV_COLUMNS = [
  "key", "reference", "customerReference", "customerName", "customerTaxId", "customerEmail", "customerAddress", "customerPostalCode", "customerCity", "customerCountry",
  "lineNumber", "sku", "description", "quantity", "unitPrice", "discountPct", "vatRate", "lineTotal", "subtotal", "vatTotal", "total", "notes",
  // Fase 9j1: o tipo (INVOICE ou CREDIT_NOTE) e, nas notas de crédito, o número da fatura que corrigem. No fim, para
  // quem lê pela posição das colunas.
  "kind", "relatedDocument",
] as const;

function csvField(v: string | number | null): string {
  if (v === null) return "";
  const s = String(v);
  return /[;"\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Uma linha por linha da encomenda, com o documento repetido; `;`, ponto decimal, UTF-8 com BOM, CRLF. */
export function toCsvFile(doc: BillingDocumentRequest) {
  const c = doc.customer;
  const rows = doc.lines.map((l, i) =>
    [
      doc.idempotencyKey, doc.reference, doc.customerReference, c.name, c.taxId, c.email, c.address, c.postalCode, c.city, c.country,
      i + 1, l.sku, l.description, l.quantity, l.unitPrice, l.discountPct, l.vatRate, l.lineTotal, doc.totals.subtotal, doc.totals.vatTotal, doc.totals.total, doc.notes,
      doc.kind, doc.relatedDocument?.number ?? null,
    ].map(csvField).join(";"),
  );
  return "\uFEFF" + [CSV_COLUMNS.join(";"), ...rows].join("\r\n") + "\r\n";
}

// ------------------------------------------------------------------------------------------------------ entrada

export type Confirmation =
  | { key: string; status: "ISSUED"; number: string; externalId: string; issuedAt: string | null }
  | { key: string; status: "REJECTED"; reason: string };

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

function confirmation(raw: Record<string, unknown>, where: string): Confirmation | string {
  const key = str(raw.key);
  if (!key) return `${where}: falta «key»`;
  if (!KEY.test(key)) return `${where}: a chave «${key.slice(0, 100)}» não é válida`;
  const number = str(raw.number);
  const error = str(raw.error);
  if (number && error) return `${where}: tem «number» e «error» ao mesmo tempo`;
  if (error) return { key, status: "REJECTED", reason: error.slice(0, 500) };
  if (!number) return `${where}: falta «number» (emitido) ou «error» (recusado)`;
  if (number.length > 100) return `${where}: o número tem mais de 100 caracteres`;
  const externalId = str(raw.externalId) ?? number;
  if (externalId.length > 200) return `${where}: o externalId tem mais de 200 caracteres`;
  const issuedAt = str(raw.issuedAt);
  if (issuedAt && Number.isNaN(Date.parse(issuedAt))) return `${where}: a data «${issuedAt.slice(0, 40)}» não é válida`;
  return { key, status: "ISSUED", number, externalId, issuedAt: issuedAt ? new Date(issuedAt).toISOString() : null };
}

/** Os registos de um CSV com aspas (`""` dentro de aspas; quebras de linha dentro de aspas fazem parte do campo). */
export function parseCsv(text: string, sep: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === sep) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      records.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    records.push(row);
  }
  return records.filter((r) => r.some((f) => f.trim() !== ""));
}

/** Lê um ficheiro de confirmações (JSON: objeto ou lista; CSV: cabeçalho `key;number;externalId;issuedAt;error`). */
export function parseConfirmations(fileName: string, content: string): { results: Confirmation[]; errors: string[] } {
  const text = content.replace(/^\uFEFF/, "");
  const results: Confirmation[] = [];
  const errors: string[] = [];
  const add = (c: Confirmation | string) => (typeof c === "string" ? errors.push(c) : results.push(c));
  if (fileName.toLowerCase().endsWith(".json")) {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { results, errors: ["não é JSON válido"] };
    }
    const items = Array.isArray(data) ? data : [data];
    if (items.length === 0) errors.push("a lista está vazia");
    items.forEach((item, i) => {
      const where = Array.isArray(data) ? `registo ${i + 1}` : "registo";
      if (typeof item !== "object" || item === null || Array.isArray(item)) errors.push(`${where}: tem de ser um objeto`);
      else add(confirmation(item as Record<string, unknown>, where));
    });
    return { results, errors };
  }
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const sep = firstLine.includes(";") ? ";" : ",";
  const [header, ...rows] = parseCsv(text, sep);
  if (!header) return { results, errors: ["o ficheiro está vazio"] };
  const cols = header.map((h) => h.trim());
  if (!cols.includes("key") || !(cols.includes("number") || cols.includes("error"))) {
    return { results, errors: ["o cabeçalho tem de ter «key» e «number» ou «error»"] };
  }
  if (rows.length === 0) errors.push("não tem linhas além do cabeçalho");
  rows.forEach((r, i) => add(confirmation(Object.fromEntries(cols.map((c, j) => [c, r[j] ?? ""])), `linha ${i + 2}`)));
  return { results, errors };
}

// ------------------------------------------------------------------------------------------------------ stock

const NUMBER_DOT = /^-?\d+(\.\d+)?$/;
const NUMBER_COMMA = /^-?\d+(,\d+)?$/;

/** Uma quantidade escrita: número, ou texto com ponto decimal (e vírgula decimal quando o separador é «;»). */
function quantityOf(raw: unknown, commaDecimal: boolean): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  if (NUMBER_DOT.test(v)) return Number(v);
  if (commaDecimal && NUMBER_COMMA.test(v)) return Number(v.replace(",", "."));
  return null;
}

/**
 * Lê um ficheiro do stock (Fase 7c). JSON: lista `[{ sku, quantity, description? }]` ou `{ asOf?, items: [...] }`.
 * CSV: cabeçalho com `sku` e `quantity` (e `description`, opcional), `;` ou `,`; com `;` aceita vírgula decimal.
 * Os erros vêm todos (o núcleo não compara um stock com erros).
 */
export function parseStockFile(fileName: string, content: string): { items: BillingStockItem[]; asOf: string | null; errors: string[] } {
  const text = content.replace(/^\uFEFF/, "");
  const items: BillingStockItem[] = [];
  const errors: string[] = [];
  const push = (where: string, sku: unknown, quantity: number | null, description: unknown) => {
    if (typeof sku !== "string" || !sku.trim()) return void errors.push(`${where}: falta «sku»`);
    if (quantity === null) return void errors.push(`${where}: a quantidade não é um número`);
    items.push({ sku: sku.trim(), quantity, description: typeof description === "string" && description.trim() ? description.trim() : null });
  };
  if (fileName.toLowerCase().endsWith(".json")) {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { items, asOf: null, errors: ["não é JSON válido"] };
    }
    let list: unknown = data;
    let asOf: string | null = null;
    if (data && typeof data === "object" && !Array.isArray(data)) {
      const obj = data as Record<string, unknown>;
      list = obj.items;
      if (obj.asOf !== undefined && obj.asOf !== null) {
        if (typeof obj.asOf !== "string" || Number.isNaN(Date.parse(obj.asOf))) errors.push("«asOf» não é uma data válida");
        else asOf = new Date(obj.asOf).toISOString();
      }
    }
    if (!Array.isArray(list)) return { items, asOf, errors: [...errors, "tem de ser uma lista, ou um objeto com «items»"] };
    if (list.length > MAX_STOCK_ROWS) return { items, asOf, errors: [`tem mais de ${MAX_STOCK_ROWS} artigos`] };
    list.forEach((item, i) => {
      const where = `artigo ${i + 1}`;
      if (typeof item !== "object" || item === null || Array.isArray(item)) return void errors.push(`${where}: tem de ser um objeto`);
      const r = item as Record<string, unknown>;
      push(where, r.sku, quantityOf(r.quantity, false), r.description);
    });
    return { items, asOf, errors };
  }
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const sep = firstLine.includes(";") ? ";" : ",";
  const [header, ...rows] = parseCsv(text, sep);
  if (!header) return { items, asOf: null, errors: ["o ficheiro está vazio"] };
  const cols = header.map((h) => h.trim().toLowerCase());
  const sku = cols.indexOf("sku");
  const quantity = cols.indexOf("quantity");
  const description = cols.indexOf("description");
  if (sku < 0 || quantity < 0) return { items, asOf: null, errors: ["o cabeçalho tem de ter «sku» e «quantity»"] };
  if (rows.length > MAX_STOCK_ROWS) return { items, asOf: null, errors: [`tem mais de ${MAX_STOCK_ROWS} linhas`] };
  rows.forEach((r, i) => push(`linha ${i + 2}`, r[sku] ?? "", quantityOf(r[quantity] ?? "", sep === ";"), description >= 0 ? r[description] : null));
  return { items, asOf: null, errors };
}

// ------------------------------------------------------------------------------------------------------ dívidas

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const PT_DAY = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

/** Uma data do ficheiro das dívidas: `AAAA-MM-DD` ou `DD/MM/AAAA` (como o Excel português a escreve) → `AAAA-MM-DD`. */
export function dayOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  const iso = ISO_DAY.exec(v);
  const pt = PT_DAY.exec(v);
  if (!iso && !pt) return null;
  const [y, m, d] = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : [Number(pt![3]), Number(pt![2]), Number(pt![1])];
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

const RECEIVABLE_COLUMNS = ["externalId", "number", "issueDate", "dueDate", "total", "openAmount", "customerTaxId", "customerName", "reference"] as const;
type ReceivableColumn = (typeof RECEIVABLE_COLUMNS)[number];

const textOf = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : null);
const blank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && !v.trim());

/**
 * Lê um ficheiro das dívidas (Fase 9g). JSON: lista de documentos ou `{ asOf?, items: [...] }`. CSV: cabeçalho com
 * `externalId`, `number`, `dueDate` e `openAmount` (e, opcionais, `issueDate`, `total`, `customerTaxId`,
 * `customerName`, `reference`); `;` ou `,`; com `;`, vírgula decimal. Os erros vêm todos (o núcleo não aplica uma lista
 * com erros: um documento que faltasse passava a pago).
 */
export function parseReceivablesFile(fileName: string, content: string): { items: BillingReceivable[]; asOf: string | null; errors: string[] } {
  const text = content.replace(/^\uFEFF/, "");
  const items: BillingReceivable[] = [];
  const errors: string[] = [];
  const push = (where: string, get: (c: ReceivableColumn) => unknown, commaDecimal: boolean) => {
    const externalId = textOf(get("externalId"));
    const number = textOf(get("number"));
    const dueDate = dayOf(get("dueDate"));
    const issueRaw = get("issueDate");
    const issueDate = blank(issueRaw) ? null : dayOf(issueRaw);
    const openAmount = quantityOf(get("openAmount"), commaDecimal);
    const totalRaw = get("total");
    const total = blank(totalRaw) ? null : quantityOf(totalRaw, commaDecimal);
    const problems: string[] = [];
    if (!externalId) problems.push("falta «externalId»");
    if (!number) problems.push("falta «number»");
    if (!dueDate) problems.push("«dueDate» não é uma data (AAAA-MM-DD ou DD/MM/AAAA)");
    if (!blank(issueRaw) && !issueDate) problems.push("«issueDate» não é uma data (AAAA-MM-DD ou DD/MM/AAAA)");
    if (openAmount === null) problems.push("«openAmount» não é um número");
    if (!blank(totalRaw) && total === null) problems.push("«total» não é um número");
    if (problems.length) return void errors.push(`${where}: ${problems.join("; ")}`);
    items.push({
      externalId: externalId!,
      number: number!,
      issueDate,
      dueDate: dueDate!,
      total,
      openAmount: openAmount!,
      customerTaxId: textOf(get("customerTaxId")),
      customerName: textOf(get("customerName")),
      reference: textOf(get("reference")),
    });
  };
  if (fileName.toLowerCase().endsWith(".json")) {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { items, asOf: null, errors: ["não é JSON válido"] };
    }
    let list: unknown = data;
    let asOf: string | null = null;
    if (data && typeof data === "object" && !Array.isArray(data)) {
      const obj = data as Record<string, unknown>;
      list = obj.items;
      if (obj.asOf !== undefined && obj.asOf !== null) {
        if (typeof obj.asOf !== "string" || Number.isNaN(Date.parse(obj.asOf))) errors.push("«asOf» não é uma data válida");
        else asOf = new Date(obj.asOf).toISOString();
      }
    }
    if (!Array.isArray(list)) return { items, asOf, errors: [...errors, "tem de ser uma lista, ou um objeto com «items»"] };
    if (list.length > MAX_STOCK_ROWS) return { items, asOf, errors: [`tem mais de ${MAX_STOCK_ROWS} documentos`] };
    list.forEach((item, i) => {
      const where = `documento ${i + 1}`;
      if (typeof item !== "object" || item === null || Array.isArray(item)) return void errors.push(`${where}: tem de ser um objeto`);
      const r = item as Record<string, unknown>;
      push(where, (c) => r[c], false);
    });
    return { items, asOf, errors };
  }
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const sep = firstLine.includes(";") ? ";" : ",";
  const [header, ...rows] = parseCsv(text, sep);
  if (!header) return { items, asOf: null, errors: ["o ficheiro está vazio"] };
  const cols = header.map((h) => h.trim().toLowerCase());
  const index = Object.fromEntries(RECEIVABLE_COLUMNS.map((c) => [c, cols.indexOf(c.toLowerCase())])) as Record<ReceivableColumn, number>;
  const missing = (["externalId", "number", "dueDate", "openAmount"] as const).filter((c) => index[c] < 0);
  if (missing.length) return { items, asOf: null, errors: [`o cabeçalho tem de ter ${missing.map((c) => `«${c}»`).join(", ")}`] };
  if (rows.length > MAX_STOCK_ROWS) return { items, asOf: null, errors: [`tem mais de ${MAX_STOCK_ROWS} linhas`] };
  rows.forEach((r, i) => push(`linha ${i + 2}`, (c) => (index[c] >= 0 ? (r[index[c]] ?? "") : undefined), sep === ";"));
  return { items, asOf: null, errors };
}

// ------------------------------------------------------------------------------------------------------ adaptador

interface SentRecord {
  file: string;
  sentAt: string;
}

const exists = async (p: string) =>
  fs.access(p).then(
    () => true,
    () => false,
  );

async function readJson<T>(p: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(p, "utf8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Escreve de forma atómica (temporário escondido + renomear). */
async function writeAtomic(p: string, content: string) {
  const tmp = path.join(path.dirname(p), `.${path.basename(p)}.${randomUUID()}.tmp`);
  await fs.writeFile(tmp, content, "utf8");
  await fs.rename(tmp, p);
}

/** Move para a pasta `dir` sem apagar nada que lá esteja com o mesmo nome; quem chegar segundo não encontra o ficheiro. */
async function moveInto(file: string, dir: string, now: number) {
  const base = path.basename(file);
  let target = path.join(dir, base);
  if (await exists(target)) target = path.join(dir, `${now}-${randomUUID().slice(0, 8)}-${base}`);
  try {
    await fs.rename(file, target);
    return target;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

const isConfirmationFile = (name: string) => !name.startsWith(".") && /\.(json|csv)$/i.test(name);

export class FilesBillingProvider implements BillingProvider {
  readonly id = "ficheiros";
  readonly label = "Ficheiros (pasta partilhada)";

  get creditNotes() {
    return this.cfg.creditNotes === true;
  }

  constructor(
    private readonly cfg: FilesConfig,
    private readonly now: () => number = Date.now,
  ) {}

  private dirs() {
    return resolveDirs(this.cfg);
  }

  async testConnection() {
    let d: FilesDirs;
    try {
      d = await this.dirs();
    } catch (err) {
      if (err instanceof FilesConfigError) return { ok: false, message: err.message };
      throw err;
    }
    const probe = path.join(d.root, ".opencrm", `.teste-${randomUUID()}`);
    try {
      await fs.writeFile(probe, "teste", "utf8");
      await fs.unlink(probe);
    } catch {
      return { ok: false, message: "Não foi possível escrever na pasta da faturação" };
    }
    const count = async (dir: string) => (await fs.readdir(dir, { withFileTypes: true })).filter((e) => e.isFile() && isConfirmationFile(e.name)).length;
    const pending = await count(d.importDir);
    const broken = await count(d.brokenDir);
    const waiting = await count(d.exportDir);
    const stock = await this.latestFile(d.stockDir);
    const receivables = await this.latestFile(d.receivablesDir);
    return {
      ok: true,
      message:
        `Pastas prontas: saída «${this.cfg.exportFolder.trim()}», entrada «${this.cfg.importFolder.trim()}», formato ${this.cfg.format.toUpperCase()}. ` +
        `Por levar pelo programa: ${waiting}; confirmações por ler: ${pending}; com erro: ${broken}. ` +
        `Stock: pasta «${this.cfg.stockFolder.trim()}», ${stock ? `último ficheiro «${stock.name}»` : "ainda sem ficheiro"}. ` +
        `Dívidas: pasta «${this.cfg.receivablesFolder.trim()}», ${receivables ? `último ficheiro «${receivables.name}»` : "ainda sem ficheiro"}.`,
    };
  }

  /** O ficheiro mais recente de uma pasta (ignora os escondidos, `.tmp` e os que podem estar a meio de ser escritos). */
  private async latestFile(dir: string): Promise<{ name: string; file: string; mtimeMs: number; size: number } | null> {
    let best: { name: string; file: string; mtimeMs: number; size: number } | null = null;
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      if (!e.isFile() || !isConfirmationFile(e.name)) continue;
      const file = path.join(dir, e.name);
      let stat;
      try {
        stat = await fs.stat(file);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw err;
      }
      if (this.now() - stat.mtimeMs < SETTLE_MS) continue;
      if (!best || stat.mtimeMs > best.mtimeMs || (stat.mtimeMs === best.mtimeMs && e.name > best.name)) best = { name: e.name, file, mtimeMs: stat.mtimeMs, size: stat.size };
    }
    return best;
  }

  /** O stock do programa: o ficheiro mais recente da pasta do stock, lido sem o mover (a pasta é do programa). */
  async readStock(): Promise<BillingStockSnapshot> {
    const d = await this.dirs();
    const latest = await this.latestFile(d.stockDir);
    if (!latest) throw new Error(`Não há nenhum ficheiro do stock na pasta «${this.cfg.stockFolder.trim()}»`);
    if (latest.size > MAX_STOCK_BYTES) throw new Error(`O ficheiro do stock «${latest.name}» tem mais de ${MAX_STOCK_BYTES / 1024 / 1024} MB`);
    const { items, asOf, errors } = parseStockFile(latest.name, await fs.readFile(latest.file, "utf8"));
    if (errors.length) {
      const more = errors.length > 5 ? ` (e mais ${errors.length - 5})` : "";
      throw new Error(`O ficheiro do stock «${latest.name}» tem erros: ${errors.slice(0, 5).join("; ")}${more}`);
    }
    return { items, asOf: asOf ?? new Date(latest.mtimeMs).toISOString(), source: `ficheiro «${latest.name}»` };
  }

  /** Os documentos em dívida (Fase 9g): o ficheiro mais recente da pasta das dívidas, lido sem o mover. */
  async readReceivables(): Promise<BillingReceivablesSnapshot> {
    const d = await this.dirs();
    const latest = await this.latestFile(d.receivablesDir);
    if (!latest) throw new Error(`Não há nenhum ficheiro das dívidas na pasta «${this.cfg.receivablesFolder.trim()}»`);
    if (latest.size > MAX_STOCK_BYTES) throw new Error(`O ficheiro das dívidas «${latest.name}» tem mais de ${MAX_STOCK_BYTES / 1024 / 1024} MB`);
    const { items, asOf, errors } = parseReceivablesFile(latest.name, await fs.readFile(latest.file, "utf8"));
    if (errors.length) {
      const more = errors.length > 5 ? ` (e mais ${errors.length - 5})` : "";
      throw new Error(`O ficheiro das dívidas «${latest.name}» tem erros: ${errors.slice(0, 5).join("; ")}${more}`);
    }
    return { items, asOf: asOf ?? new Date(latest.mtimeMs).toISOString(), source: `ficheiro «${latest.name}»` };
  }

  private sentPath(d: FilesDirs, key: string) {
    return path.join(d.sentDir, `${safeName(key)}.json`);
  }

  private resultPath(d: FilesDirs, key: string) {
    return path.join(d.resultsDir, `${safeName(key)}.json`);
  }

  /** Se a cópia está registada mas o temporário ainda não foi renomeado (o backend parou a meio), acaba-se agora. */
  private async finishPending(d: FilesDirs, record: SentRecord) {
    // Só o nome: um registo mexido à mão nunca leva a escrita para fora da pasta de saída.
    const file = path.basename(String(record.file));
    const tmp = path.join(d.exportDir, `.${file}.tmp`);
    if (await exists(tmp)) await fs.rename(tmp, path.join(d.exportDir, file));
  }

  async sendDocument(doc: BillingDocumentRequest): Promise<BillingResult> {
    let d: FilesDirs;
    try {
      d = await this.dirs();
    } catch (err) {
      // Nada foi escrito: é seguro repetir (como uma recusa), nunca um resultado incerto.
      if (err instanceof FilesConfigError) throw new BillingRejectedError(err.message);
      throw err;
    }
    const key = doc.idempotencyKey;
    const result = await readJson<Confirmation>(this.resultPath(d, key));
    if (result?.status === "ISSUED") return { status: "ISSUED", externalId: result.externalId, number: result.number, ...(result.issuedAt ? { issuedAt: result.issuedAt } : {}) };
    if (result?.status === "REJECTED") {
      // Recusado antes: volta a sair (com a mesma chave). Primeiro o registo do envio, depois a recusa.
      await fs.rm(this.sentPath(d, key), { force: true });
      await fs.rm(this.resultPath(d, key), { force: true });
    }
    const record = await readJson<SentRecord>(this.sentPath(d, key));
    if (record) {
      await this.finishPending(d, record);
      return { status: "ACCEPTED" };
    }
    // Só aqui (um pedido novo): o que já saiu ou já tem resposta segue o seu caminho, mesmo que a opção mude.
    if (doc.kind === "CREDIT_NOTE" && !this.creditNotes) {
      throw new BillingRejectedError("O programa por ficheiros não está marcado como lendo notas de crédito (Configurações › Faturação)");
    }
    const file = exportFileName(doc, this.cfg.format);
    const content = this.cfg.format === "csv" ? toCsvFile(doc) : toJsonFile(doc, new Date(this.now()));
    // Temporário → registo → nome final: em qualquer ponto em que pare, sabe-se o que aconteceu.
    const tmp = path.join(d.exportDir, `.${file}.tmp`);
    await fs.writeFile(tmp, content, "utf8");
    await writeAtomic(this.sentPath(d, key), JSON.stringify({ file, sentAt: new Date(this.now()).toISOString() } satisfies SentRecord));
    await fs.rename(tmp, path.join(d.exportDir, file));
    return { status: "ACCEPTED" };
  }

  async checkDocument(idempotencyKey: string): Promise<BillingCheck> {
    let d: FilesDirs;
    try {
      d = await this.dirs();
    } catch (err) {
      if (err instanceof FilesConfigError) throw new Error(err.message);
      throw err;
    }
    await this.ingest(d);
    const result = await readJson<Confirmation>(this.resultPath(d, idempotencyKey));
    if (result?.status === "ISSUED") return { status: "ISSUED", externalId: result.externalId, number: result.number, ...(result.issuedAt ? { issuedAt: result.issuedAt } : {}) };
    if (result?.status === "REJECTED") return { status: "REJECTED", reason: result.reason };
    const record = await readJson<SentRecord>(this.sentPath(d, idempotencyKey));
    if (record) {
      await this.finishPending(d, record);
      return { status: "ACCEPTED" };
    }
    // Sem registo, o ficheiro nunca saiu: é seguro enviar.
    return { status: "NOT_FOUND" };
  }

  /** Guarda o resultado de uma chave. Um «emitido» nunca é substituído (nem por uma recusa, nem por outro número). */
  private async store(d: FilesDirs, c: Confirmation) {
    const p = this.resultPath(d, c.key);
    const current = await readJson<Confirmation>(p);
    if (current?.status === "ISSUED") return;
    await writeAtomic(p, JSON.stringify(c));
  }

  /** Lê as confirmações novas da pasta de entrada: guarda os resultados e arruma os ficheiros. */
  async ingest(d: FilesDirs) {
    const entries = await fs.readdir(d.importDir, { withFileTypes: true });
    for (const e of entries) {
      if (!e.isFile() || !isConfirmationFile(e.name)) continue;
      const file = path.join(d.importDir, e.name);
      let content: string;
      try {
        const stat = await fs.stat(file);
        if (this.now() - stat.mtimeMs < SETTLE_MS) continue; // ainda a ser escrito
        content = await fs.readFile(file, "utf8");
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") continue; // outra passagem levou-o
        throw err;
      }
      const { results, errors } = parseConfirmations(e.name, content);
      for (const c of results) await this.store(d, c);
      if (errors.length) {
        const moved = await moveInto(file, d.brokenDir, this.now());
        if (moved) await fs.writeFile(`${moved}.motivo.txt`, errors.slice(0, 50).join("\r\n") + "\r\n", "utf8");
      } else {
        await moveInto(file, d.processedDir, this.now());
      }
    }
  }
}
