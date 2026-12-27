import { CsvError, decodeCsv, detectDelimiter, parseCsv } from "./csv";

const enc = (s: string) => new TextEncoder().encode(s);
const LIMITS = { maxRows: 100, maxColumns: 20 };

describe("CSV da importação (Fase 9k1)", () => {
  it("lê o separador ; com aspas, aspas duplas e quebras de linha dentro de aspas", () => {
    const csv = parseCsv(enc('Nome;Notas;NIF\r\n"Gráfica; Lda";"Linha 1\r\nLinha ""2""";509999990\r\n\r\nOutra;;\r\n'), LIMITS);
    expect(csv.delimiter).toBe(";");
    expect(csv.headers).toEqual(["Nome", "Notas", "NIF"]);
    expect(csv.rows).toEqual([
      { row: 2, cells: ["Gráfica; Lda", 'Linha 1\r\nLinha "2"', "509999990"] },
      { row: 5, cells: ["Outra", "", ""] },
    ]);
  });

  it("deteta a vírgula e a tabulação, ignorando os separadores entre aspas", () => {
    expect(detectDelimiter('"a;b;c",x,y\n')).toBe(",");
    expect(detectDelimiter("a\tb\tc;d\n")).toBe("\t");
    expect(detectDelimiter("só uma coluna\n")).toBe(";");
  });

  it("tira o BOM do UTF-8 e lê Windows-1252 quando os bytes não são UTF-8", () => {
    expect(decodeCsv(new Uint8Array([0xef, 0xbb, 0xbf, ...enc("Nome")]))).toEqual({ text: "Nome", encoding: "UTF-8" });
    // «Ação» em Windows-1252.
    expect(decodeCsv(new Uint8Array([0x41, 0xe7, 0xe3, 0x6f]))).toEqual({ text: "Ação", encoding: "Windows-1252" });
  });

  it("tira os espaços à volta das células sem aspas e guarda os das células entre aspas", () => {
    const csv = parseCsv(enc('Nome , Email\n  Ana  ," ana@x.pt "\n'), LIMITS);
    expect(csv.headers).toEqual(["Nome", "Email"]);
    expect(csv.rows[0].cells).toEqual(["Ana", " ana@x.pt "]);
  });

  it("lê a última linha sem quebra de linha e conta as linhas a partir do cabeçalho", () => {
    const csv = parseCsv(enc("a;b\n1;2\n3;4"), LIMITS);
    expect(csv.rows.map((r) => r.row)).toEqual([2, 3]);
    expect(csv.rows[1].cells).toEqual(["3", "4"]);
  });

  it("recusa ficheiros vazios, aspas por fechar e limites passados", () => {
    expect(() => parseCsv(enc("  \n\n"), LIMITS)).toThrow(CsvError);
    expect(() => parseCsv(enc('a;b\n"abc;d\n'), LIMITS)).toThrow("aspas por fechar");
    expect(() => parseCsv(enc("a\n1\n2\n3\n"), { maxRows: 2, maxColumns: 5 })).toThrow("linhas a mais (no máximo 2)");
    expect(() => parseCsv(enc("a;b;c\n"), { maxRows: 2, maxColumns: 2 })).toThrow("colunas a mais");
  });

  it("as linhas vazias no início saltam-se: o cabeçalho é a primeira linha com conteúdo", () => {
    const csv = parseCsv(enc(";;\n\nNome;Email\nAna;a@x.pt\n"), LIMITS);
    expect(csv.headers).toEqual(["Nome", "Email"]);
    expect(csv.rows).toEqual([{ row: 4, cells: ["Ana", "a@x.pt"] }]);
  });
});
