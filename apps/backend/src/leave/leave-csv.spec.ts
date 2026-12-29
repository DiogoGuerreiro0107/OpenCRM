import { csvField, toCsv } from "./leave-csv";

describe("CSV do mapa das ausências (10d2)", () => {
  it("escapa `;`, aspas, quebras de linha e espaços nas pontas", () => {
    expect(csvField("Ana Silva")).toBe("Ana Silva");
    expect(csvField("Silva; Ana")).toBe('"Silva; Ana"');
    expect(csvField('Ana "Nita"')).toBe('"Ana ""Nita"""');
    expect(csvField("linha\nnova")).toBe('"linha\nnova"');
    expect(csvField(" Ana")).toBe('" Ana"');
    expect(csvField(null)).toBe("");
    expect(csvField(2.5)).toBe("2.5");
  });

  it("um texto que o Excel correria como fórmula leva um apóstrofo", () => {
    for (const s of ["=HYPERLINK(\"x\")", "+1", "-1", "@SUM(A1)", "\tx"]) expect(csvField(s).replace(/^"/, "").startsWith("'")).toBe(true);
    expect(csvField("Ana=Rui")).toBe("Ana=Rui");
  });

  it("BOM, `;` e CRLF", () => {
    expect(toCsv(["A", "B"], [["1", null], ["x;y", 2]])).toBe('\uFEFFA;B\r\n1;\r\n"x;y";2\r\n');
  });
});
