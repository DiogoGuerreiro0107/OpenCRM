import { strToU8, unzipSync, zipSync, type Unzipped } from "fflate";

/**
 * Leitura e escrita mínimas de ficheiros Excel `.xlsx` (Fase 8b, docs/plano-fase-8-propostas.md), sem dependências
 * além do `fflate` (o zip). Só o que o catálogo precisa: folhas com texto, números e datas; cabeçalho a negrito,
 * fixo e com filtro. Funções puras, testadas em xlsx.spec.ts.
 *
 * Segurança da leitura: só se descomprimem as partes que interessam (o livro, as relações, os textos partilhados e as
 * folhas pedidas) e cada uma até ao tamanho que o próprio zip declara — o `fflate` nunca escreve além desse tamanho —, com um
 * limite por parte e no total (um ficheiro «bomba» é recusado antes de se descomprimir). As células saem sempre como
 * valores, nunca como fórmulas.
 */

export type CellValue = string | number | boolean | Date | null;

export interface SheetToWrite {
  name: string;
  /** Larguras das colunas, em caracteres (opcional). */
  widths?: number[];
  /** Primeira linha = cabeçalho (a negrito, fixa e com filtro), se `header` não for falso. */
  rows: CellValue[][];
  header?: boolean;
}

/**
 * Valor lido de uma célula: texto, número ou verdadeiro/falso; `{ error }` para um erro de fórmula (#N/D…); null se
 * vazia. As datas chegam como números de série do Excel (ver `excelSerialToDate`).
 */
export type RawCell = string | number | boolean | { error: string } | null;

export interface ReadSheet {
  name: string;
  /** Só as linhas com alguma célula; `row` é o número da linha no Excel (1 = a primeira). */
  rows: Array<{ row: number; cells: RawCell[] }>;
}

export class XlsxError extends Error {}

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Limites da leitura. */
export const MAX_PART_BYTES = 64 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 160 * 1024 * 1024;
const MAX_COLUMNS = 300;

// ------------------------------------------------------------------------------------------------------ comum

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;

/** Data (só o dia, em UTC) para o número de série do Excel. */
export function dateToExcelSerial(date: Date): number {
  const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  return Math.round((day - EXCEL_EPOCH) / DAY_MS);
}

/** Número de série do Excel para a data (o dia; as horas descartam-se). Null fora de 1900–9999. */
export function excelSerialToDate(serial: number): Date | null {
  if (!Number.isFinite(serial) || serial < 1 || serial >= 2_958_466) return null;
  return new Date(EXCEL_EPOCH + Math.floor(serial) * DAY_MS);
}

/** Letras da coluna (0 → A, 25 → Z, 26 → AA). */
export function columnLetters(index: number): string {
  let s = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// ------------------------------------------------------------------------------------------------------ escrita

const escapeXml = (s: string) =>
  s
    // «_xHHHH_» literal tem de ser escapado (o Excel lê-o como um carácter); os de controlo não cabem em XML.
    .replace(/_(x[0-9A-Fa-f]{4}_)/g, "_x005F_$1")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, (c) => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Estilos: 0 normal, 1 cabeçalho (negrito, fundo cinzento), 2 data (AAAA-MM-DD), 3 texto com quebras de linha. */
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE7E6E6"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function cellXml(ref: string, value: CellValue, header: boolean): string {
  if (value === null || value === "") return "";
  const s = header ? ' s="1"' : "";
  if (value instanceof Date) return `<c r="${ref}" s="2"><v>${dateToExcelSerial(value)}</v></c>`;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    return `<c r="${ref}"${s}><v>${value}</v></c>`;
  }
  if (typeof value === "boolean") return `<c r="${ref}"${s} t="b"><v>${value ? 1 : 0}</v></c>`;
  const style = header ? s : value.includes("\n") ? ' s="3"' : "";
  // Texto em linha (sem tabela de textos partilhados); `xml:space` guarda os espaços nas pontas.
  return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

function sheetXml(sheet: SheetToWrite): string {
  const header = sheet.header !== false && sheet.rows.length > 0;
  const width = Math.max(1, ...sheet.rows.map((r) => r.length));
  const lastRef = `${columnLetters(width - 1)}${Math.max(1, sheet.rows.length)}`;
  const rows = sheet.rows
    .map((cells, i) => `<row r="${i + 1}">${cells.map((v, c) => cellXml(`${columnLetters(c)}${i + 1}`, v, header && i === 0)).join("")}</row>`)
    .join("");
  const cols = sheet.widths?.length
    ? `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(100, Math.max(4, w))}" customWidth="1"/>`).join("")}</cols>`
    : "";
  const pane = header ? `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/>` : "";
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<dimension ref="A1:${lastRef}"/><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rows}</sheetData>` +
    (header ? `<autoFilter ref="A1:${lastRef}"/>` : "") +
    `</worksheet>`
  );
}

/** Escreve um livro `.xlsx` com as folhas dadas (nomes até 31 caracteres, sem `[]:*?/\`). */
export function writeXlsx(sheets: SheetToWrite[]): Uint8Array {
  if (sheets.length === 0) throw new Error("Um livro tem pelo menos uma folha");
  for (const s of sheets) if (!/^[^[\]:*?/\\]{1,31}$/.test(s.name)) throw new Error(`Nome de folha inválido: ${s.name}`);
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") +
        `</Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<bookViews><workbookView/></bookViews><sheets>` +
        sheets.map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") +
        `</sheets>` +
        // O filtro do cabeçalho precisa do nome definido escondido de cada folha.
        (sheets.some((s) => s.header !== false && s.rows.length > 0)
          ? `<definedNames>${sheets
              .map((s, i) => {
                if (s.header === false || s.rows.length === 0) return "";
                const width = Math.max(1, ...s.rows.map((r) => r.length));
                const quoted = `'${s.name.replace(/'/g, "''")}'`;
                return `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${escapeXml(`${quoted}!$A$1:$${columnLetters(width - 1)}$${s.rows.length}`)}</definedName>`;
              })
              .join("")}</definedNames>`
          : "") +
        `</workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
        `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ),
    "xl/styles.xml": strToU8(STYLES),
  };
  sheets.forEach((s, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s))));
  return zipSync(files, { level: 6 });
}

// ------------------------------------------------------------------------------------------------------ leitura

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Texto de um nó XML: entidades e os escapes `_xHHHH_` do Excel. */
export function decodeXmlText(s: string): string {
  return s
    .replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
      if (e[0] !== "#") return ENTITIES[e];
      const code = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = decodeXmlText(m[2] ?? m[3]);
  return out;
}

/** Tira os prefixos de espaço de nomes dos elementos (`<x:c>` → `<c>`), que alguns programas escrevem. */
const stripPrefixes = (xml: string) => xml.replace(/<(\/?)[A-Za-z_][\w.-]*:(?=[A-Za-z_])/g, "<$1");

/** Texto de um `<si>` ou `<is>`: todos os `<t>`, sem a fonética (`<rPh>`). */
function richText(xml: string): string {
  const plain = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let out = "";
  for (const m of plain.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) out += decodeXmlText(m[1] ?? "");
  return out;
}

function resolveTarget(target: string): string {
  const parts = (target.startsWith("/") ? target.slice(1) : `xl/${target}`).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else if (p !== "." && p !== "") out.push(p);
  }
  return out.join("/");
}

/** Descomprime só as partes indicadas, cada uma até ao que declara e com o total limitado (`budget`, partilhado). */
function unzipParts(data: Uint8Array, names: Set<string>, budget: { left: number }): Unzipped {
  try {
    return unzipSync(data, {
      filter: (file) => {
        if (!names.has(file.name)) return false;
        if (file.originalSize > MAX_PART_BYTES) throw new XlsxError("O ficheiro é grande demais (uma folha passa dos limites)");
        budget.left -= file.originalSize;
        if (budget.left < 0) throw new XlsxError("O ficheiro é grande demais");
        return true;
      },
    });
  } catch (err) {
    if (err instanceof XlsxError) throw err;
    throw new XlsxError("Não é um ficheiro Excel (.xlsx) válido");
  }
}

const decoder = new TextDecoder("utf-8", { fatal: false });

/**
 * Lê as folhas de um `.xlsx`. `sheetNames`: só estas (comparação feita por quem chama, com `wanted`); as outras nem se
 * leem. `maxRows`: no máximo estas linhas com dados por folha (mais do que isso é um erro).
 */
export function readXlsx(data: Uint8Array, options: { wanted?: (sheetName: string) => boolean; maxRows?: number } = {}): ReadSheet[] {
  // Zip começa por «PK\3\4»; o .xls antigo, o .ods ou um CSV não.
  if (data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b) throw new XlsxError("Não é um ficheiro Excel (.xlsx). Grava-o como «Livro do Excel (.xlsx)».");
  // Em dois passos: o livro e as relações dizem onde estão as folhas pedidas e os textos partilhados.
  const budget = { left: MAX_TOTAL_BYTES };
  const index = unzipParts(data, new Set(["xl/workbook.xml", "xl/_rels/workbook.xml.rels"]), budget);
  const decode = (bytes: Uint8Array | undefined) => (bytes ? stripPrefixes(decoder.decode(bytes)) : null);
  const workbook = decode(index["xl/workbook.xml"]);
  const rels = decode(index["xl/_rels/workbook.xml.rels"]);
  if (!workbook || !rels) throw new XlsxError("Não é um ficheiro Excel (.xlsx) válido");

  const targets = new Map<string, string>();
  let sharedPath = "xl/sharedStrings.xml";
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const a = attrs(m[0]);
    if (!a.Id || !a.Target) continue;
    targets.set(a.Id, resolveTarget(a.Target));
    if (/\/sharedStrings$/.test(a.Type ?? "")) sharedPath = resolveTarget(a.Target);
  }
  const chosen: Array<{ name: string; path: string | undefined }> = [];
  for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const a = attrs(m[0]);
    const name = a.name ?? "";
    if (options.wanted && !options.wanted(name)) continue;
    // A relação vem num atributo com prefixo (`r:id`, ou outro prefixo para o mesmo espaço de nomes).
    const relId = Object.entries(a).find(([k]) => /^[\w.-]+:id$/.test(k))?.[1];
    chosen.push({ name, path: targets.get(relId ?? "") });
  }
  if (chosen.length === 0) return [];

  const parts = unzipParts(data, new Set([sharedPath, ...chosen.flatMap((c) => (c.path ? [c.path] : []))]), budget);
  const shared: string[] = [];
  const sst = decode(parts[sharedPath]);
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)) shared.push(richText(m[1] ?? ""));

  return chosen.map(({ name, path }) => {
    const xml = path ? decode(parts[path]) : null;
    if (xml === null) throw new XlsxError(`A folha «${name}» não se consegue ler`);
    return { name, rows: readSheetRows(name, xml, shared, options.maxRows) };
  });
}

function readSheetRows(sheetName: string, xml: string, shared: string[], maxRows?: number): ReadSheet["rows"] {
  const body = xml.match(/<sheetData\b[^>]*?(?:\/>|>([\s\S]*)<\/sheetData>)/)?.[1] ?? "";
  const rows: ReadSheet["rows"] = [];
  let rowNumber = 0;
  for (const rm of body.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = attrs(rm[1]).r;
    rowNumber = r && /^\d+$/.test(r) ? Number(r) : rowNumber + 1;
    if (!rm[2]) continue;
    const cells: RawCell[] = [];
    let col = -1;
    for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = attrs(cm[1]);
      const ref = a.r?.match(/^([A-Z]{1,3})\d*$/);
      col = ref ? columnIndex(ref[1]) : col + 1;
      if (col >= MAX_COLUMNS) throw new XlsxError(`A folha «${sheetName}» tem colunas a mais (no máximo ${MAX_COLUMNS})`);
      const inner = cm[2] ?? "";
      const v = inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
      let value: RawCell = null;
      switch (a.t) {
        case "s": {
          const i = v === undefined ? NaN : Number(v);
          value = Number.isInteger(i) && i >= 0 && i < shared.length ? shared[i] : null;
          break;
        }
        case "inlineStr": {
          const is = inner.match(/<is\b[^>]*>([\s\S]*?)<\/is>/)?.[1];
          value = is === undefined ? null : richText(is);
          break;
        }
        case "str":
          value = v === undefined ? null : decodeXmlText(v);
          break;
        case "b":
          value = v === undefined ? null : v.trim() === "1" || v.trim().toLowerCase() === "true";
          break;
        case "e": // erro de fórmula (#N/D, #VALOR!…): a validação recusa-o
          value = { error: v === undefined ? "#ERRO" : decodeXmlText(v) };
          break;
        default: {
          if (v === undefined || v.trim() === "") break;
          const n = Number(v.trim());
          value = Number.isFinite(n) ? n : decodeXmlText(v);
        }
      }
      if (value === "") value = null;
      while (cells.length < col) cells.push(null);
      cells[col] = value;
    }
    while (cells.length > 0 && cells[cells.length - 1] === null) cells.pop();
    if (cells.length > 0) {
      rows.push({ row: rowNumber, cells });
      if (maxRows !== undefined && rows.length > maxRows) throw new XlsxError(`A folha «${sheetName}» tem linhas a mais (no máximo ${maxRows})`);
    }
  }
  return rows;
}
