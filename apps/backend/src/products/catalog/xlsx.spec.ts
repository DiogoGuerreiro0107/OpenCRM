import { strToU8, zipSync } from "fflate";
import { columnLetters, dateToExcelSerial, decodeXmlText, excelSerialToDate, MAX_PART_BYTES, readXlsx, writeXlsx, XlsxError } from "./xlsx";

/** Um .xlsx feito à mão, como o escrevem outros programas (textos partilhados, prefixos, células sem referência…). */
function handmade(sheetXml: string, opts: { shared?: string; sheetName?: string; target?: string } = {}) {
  const target = opts.target ?? "worksheets/sheet1.xml";
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8("<Types/>"),
    "xl/workbook.xml": strToU8(
      `<x:workbook xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><x:sheets><x:sheet name="${opts.sheetName ?? "Produtos"}" sheetId="1" rel:id="rIdA"/></x:sheets></x:workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rIdA" Target="${target}"/></Relationships>`),
    [target.startsWith("/") ? target.slice(1) : `xl/${target}`]: strToU8(`<x:worksheet xmlns:x="ns"><x:sheetData>${sheetXml}</x:sheetData></x:worksheet>`),
  };
  if (opts.shared !== undefined) files["xl/sharedStrings.xml"] = strToU8(`<sst>${opts.shared}</sst>`);
  return zipSync(files);
}

describe("xlsx", () => {
  it("colunas e datas do Excel", () => {
    expect([0, 25, 26, 51, 52, 701, 702].map(columnLetters)).toEqual(["A", "Z", "AA", "AZ", "BA", "ZZ", "AAA"]);
    expect(dateToExcelSerial(new Date(Date.UTC(2026, 11, 3, 23, 59)))).toBe(46359);
    expect(dateToExcelSerial(new Date(Date.UTC(1900, 2, 1)))).toBe(61);
    expect(excelSerialToDate(46359.75)?.toISOString()).toBe("2026-12-03T00:00:00.000Z");
    expect(excelSerialToDate(0)).toBeNull();
    expect(excelSerialToDate(3_000_000)).toBeNull();
    expect(excelSerialToDate(Number.NaN)).toBeNull();
  });

  it("texto XML: entidades e escapes do Excel", () => {
    expect(decodeXmlText("a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos; &#233; &#x20AC; _x000D_ _x005F_x0041_")).toBe("a & b <c> \"d\" 'e' é € \r _x0041_");
  });

  it("escrever e ler: texto, números, datas, quebras de linha, caracteres de controlo e escapes literais", () => {
    const tricky = "_x0041_ <b>&amp;</b> \u0001 fim ";
    const file = writeXlsx([
      { name: "Produtos", widths: [10, 20, 8], rows: [["Ref", "Texto", "N", "Data", "Bool"], ["A-1", tricky, 12.5, new Date(Date.UTC(2026, 0, 31)), true], [null, "linha 1\nlinha 2", -0.25, null, false], ["", null, Number.NaN]] },
      { name: "Instruções", header: false, rows: [["só texto"]] },
    ]);
    expect(readXlsx(file)).toEqual([
      {
        name: "Produtos",
        rows: [
          { row: 1, cells: ["Ref", "Texto", "N", "Data", "Bool"] },
          { row: 2, cells: ["A-1", tricky, 12.5, 46053, true] },
          { row: 3, cells: [null, "linha 1\nlinha 2", -0.25, null, false] },
        ],
      },
      { name: "Instruções", rows: [{ row: 1, cells: ["só texto"] }] },
    ]);
    // Só as folhas pedidas.
    expect(readXlsx(file, { wanted: (n) => n === "Instruções" }).map((s) => s.name)).toEqual(["Instruções"]);
    expect(() => writeXlsx([])).toThrow();
    expect(() => writeXlsx([{ name: "a/b", rows: [] }])).toThrow(/Nome de folha/);
  });

  it("ler o que outros programas escrevem: textos partilhados, rich text, prefixos, células sem referência, fórmulas e erros", () => {
    const shared =
      `<si><t>Referência</t></si>` +
      `<si><r><rPr><b/></rPr><t xml:space="preserve">Toner </t></r><r><t>preto</t></r><rPh sb="0" eb="1"><t>FONÉTICA</t></rPh></si>` +
      `<si><t/></si>`;
    const xml =
      `<x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c><x:c r="C1" t="s"><x:v>1</x:v></x:c></x:row>` +
      `<x:row r="2"/>` +
      `<x:row><x:c t="inlineStr"><x:is><x:t>sem ref</x:t></x:is></x:c><x:c t="str"><x:f>A1&amp;"x"</x:f><x:v>calculado</x:v></x:c><x:c t="e"><x:v>#N/A</x:v></x:c><x:c t="b"><x:v>0</x:v></x:c><x:c s="2"><x:v>1.5E3</x:v></x:c><x:c t="s"><x:v>2</x:v></x:c><x:c t="s"><x:v>99</x:v></x:c></x:row>` +
      `<x:row r="7"><x:c r="B7"/><x:c r="C7" t="s"/></x:row>`;
    expect(readXlsx(handmade(xml, { shared }))).toEqual([
      {
        name: "Produtos",
        rows: [
          { row: 1, cells: ["Referência", null, "Toner preto"] },
          { row: 3, cells: ["sem ref", "calculado", { error: "#N/A" }, false, 1500] },
        ],
      },
    ]);
    // Caminho absoluto na relação.
    expect(readXlsx(handmade(`<x:row r="1"><x:c r="A1"><x:v>1</x:v></x:c></x:row>`, { target: "/xl/folhas/a.xml" }))[0].rows).toEqual([{ row: 1, cells: [1] }]);
  });

  it("recusa o que não é um .xlsx, folhas ilegíveis, linhas e colunas a mais", () => {
    expect(() => readXlsx(strToU8("Referência;Nome\n"))).toThrow(XlsxError);
    expect(() => readXlsx(strToU8("Referência;Nome\n"))).toThrow(/Não é um ficheiro Excel/);
    expect(() => readXlsx(new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]))).toThrow(/Não é um ficheiro Excel \(.xlsx\) válido/);
    expect(() => readXlsx(zipSync({ "a.txt": strToU8("x") }))).toThrow(/válido/);
    const noSheet = zipSync({ "xl/workbook.xml": strToU8(`<workbook><sheets><sheet name="P" r:id="r1"/></sheets></workbook>`), "xl/_rels/workbook.xml.rels": strToU8(`<Relationships/>`) });
    expect(() => readXlsx(noSheet)).toThrow(/A folha «P» não se consegue ler/);
    const rows = Array.from({ length: 4 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c></row>`).join("");
    expect(readXlsx(handmade(rows), { maxRows: 4 })[0].rows).toHaveLength(4);
    expect(() => readXlsx(handmade(rows), { maxRows: 3 })).toThrow(/linhas a mais \(no máximo 3\)/);
    expect(() => readXlsx(handmade(`<row r="1"><c r="KO1"><v>1</v></c></row>`))).toThrow(/colunas a mais/);
  });

  it("um zip que esconde o tamanho real não passa do que declara; um grande demais é recusado antes", () => {
    const big = strToU8(`<x:row r="1"><x:c r="A1"><x:v>1</x:v></x:c></x:row>`.padEnd(5000, " "));
    const file = handmade(new TextDecoder().decode(big));
    // Declara 300 bytes descomprimidos para a folha (no diretório central e no cabeçalho local).
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    const target = strToU8("xl/worksheets/sheet1.xml");
    const nameAt = (offset: number, len: number) => file.subarray(offset, offset + len).every((b, i) => b === target[i]);
    for (let i = 0; i + 46 < file.length; i++) {
      if (view.getUint32(i, true) === 0x04034b50 && nameAt(i + 30, target.length)) view.setUint32(i + 22, 300, true);
      if (view.getUint32(i, true) === 0x02014b50 && nameAt(i + 46, target.length)) view.setUint32(i + 24, 300, true);
    }
    // Lê-se só até ao que declara: a folha fica cortada (sem as linhas).
    expect(readXlsx(file)[0].rows).toEqual([]);
    for (let i = 0; i + 46 < file.length; i++) {
      if (view.getUint32(i, true) === 0x02014b50 && nameAt(i + 46, target.length)) view.setUint32(i + 24, MAX_PART_BYTES + 1, true);
    }
    expect(() => readXlsx(file)).toThrow(/grande demais/);
  });
});
