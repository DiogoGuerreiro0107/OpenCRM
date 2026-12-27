/**
 * Leitor de CSV da importação (Fase 9k1, docs/plano-fase-9-extras.md). Sem biblioteca: o CSV do Excel e do Bitrix24
 * é simples, e assim os limites e as mensagens são nossos.
 *
 * - Codificação: UTF-8 (com ou sem BOM); se os bytes não forem UTF-8 válido, Windows-1252 (o «CSV» do Excel em
 *   português).
 * - Separador: `;`, `,`, tabulação ou `|`, o que mais aparece fora de aspas na primeira linha.
 * - Aspas à maneira do Excel: um campo entre aspas pode ter o separador, quebras de linha e `""` (uma aspa).
 */

export class CsvError extends Error {}

export interface CsvRow {
  /** Linha do ficheiro onde a linha começa (1 = o cabeçalho). */
  row: number;
  cells: string[];
}

export interface CsvFile {
  encoding: "UTF-8" | "Windows-1252";
  delimiter: string;
  headers: string[];
  rows: CsvRow[];
}

const DELIMITERS = [";", ",", "\t", "|"] as const;

export function decodeCsv(data: Uint8Array): { text: string; encoding: CsvFile["encoding"] } {
  try {
    // O TextDecoder já tira o BOM do início.
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(data), encoding: "UTF-8" };
  } catch {
    return { text: new TextDecoder("windows-1252").decode(data), encoding: "Windows-1252" };
  }
}

/** O separador: o que mais aparece fora de aspas na primeira linha (empate: pela ordem de DELIMITERS). */
export function detectDelimiter(text: string): string {
  const counts = new Map<string, number>(DELIMITERS.map((d) => [d, 0]));
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === "\n" || ch === "\r")) break;
    else if (!quoted && counts.has(ch)) counts.set(ch, counts.get(ch)! + 1);
  }
  let best: string = DELIMITERS[0];
  for (const d of DELIMITERS) if (counts.get(d)! > counts.get(best)!) best = d;
  return best;
}

/**
 * Lê o CSV: o cabeçalho (sem espaços à volta) e as linhas (as vazias saltam-se; as células sem espaços à volta).
 * `maxRows`/`maxColumns`: passado o limite, erro (sem ler o resto).
 */
export function parseCsv(data: Uint8Array, limits: { maxRows: number; maxColumns: number }): CsvFile {
  const { text, encoding } = decodeCsv(data);
  if (!text.trim()) throw new CsvError("O ficheiro está vazio");
  const delimiter = detectDelimiter(text);
  const records: CsvRow[] = [];

  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let wasQuoted = false;
  let line = 1;
  let startLine = 1;
  const endCell = () => {
    cells.push(wasQuoted ? cell : cell.trim());
    if (cells.length > limits.maxColumns) throw new CsvError(`A linha ${startLine} tem colunas a mais (no máximo ${limits.maxColumns})`);
    cell = "";
    wasQuoted = false;
  };
  const endRecord = () => {
    endCell();
    if (cells.some((c) => c !== "")) {
      records.push({ row: startLine, cells });
      // + 1: o cabeçalho.
      if (records.length > limits.maxRows + 1) throw new CsvError(`O ficheiro tem linhas a mais (no máximo ${limits.maxRows})`);
    }
    cells = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell.trim() === "" && !wasQuoted) {
      // Aspas no início do campo (espaços antes contam como nada): campo entre aspas.
      quoted = true;
      wasQuoted = true;
      cell = "";
    } else if (ch === delimiter) endCell();
    else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRecord();
      line++;
      startLine = line;
    } else if (wasQuoted) {
      // Texto depois da aspa que fecha (ex.: `"abc"def`): junta-se, como o Excel.
      cell += ch;
    } else cell += ch;
  }
  if (quoted) throw new CsvError(`Há aspas por fechar (a partir da linha ${startLine})`);
  if (cell !== "" || wasQuoted || cells.length > 0) endRecord();

  const [header, ...rows] = records;
  if (!header) throw new CsvError("O ficheiro está vazio");
  // O cabeçalho é a primeira linha com conteúdo (as vazias saltam-se).
  const headers = header.cells.map((h) => h.trim());
  return { encoding, delimiter, headers, rows };
}
