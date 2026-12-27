import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { BillingDocumentRequest, BillingRejectedError } from "./billing-provider";
import { CSV_COLUMNS, exportFileName, FilesBillingProvider, FilesConfig, foldersError, parseConfirmations, parseCsv, parseStockFile, resolveDirs, toCsvFile, toJsonFile } from "./providers/files";

const doc = (over: Partial<BillingDocumentRequest> = {}): BillingDocumentRequest => ({
  kind: "INVOICE",
  idempotencyKey: "crm-11111111-2222-3333-4444-555555555555",
  reference: "EN-0007",
  customerReference: "PO-77",
  customer: { name: "Gráfica São João; Lda.", taxId: "509999990", email: "geral@grafica.pt", address: 'Rua "A"\nPorto', postalCode: "4000-001", city: "Porto", country: null },
  lines: [
    { sku: "TN-1", description: "Toner", quantity: 2, unitPrice: 50.5, discountPct: 0, vatRate: 23, lineTotal: 101 },
    { sku: null, description: "Portes", quantity: 1, unitPrice: 5, discountPct: 10, vatRate: 23, lineTotal: 4.5 },
  ],
  totals: { subtotal: 105.5, vatTotal: 24.27, total: 129.77 },
  notes: null,
  ...over,
});

describe("pastas do programa por ficheiros", () => {
  it("relativas, sem sair da pasta da faturação, diferentes e nenhuma dentro da outra", () => {
    expect(foldersError("saida", "entrada")).toBeNull();
    expect(foldersError("faturacao/saida", "faturacao/entrada")).toBeNull();
    expect(foldersError("Saída 2026", "Entrada_2026")).toBeNull();
    expect(foldersError("", "entrada")).toBe("Pasta de saída: indica a subpasta");
    expect(foldersError("saida", "  ")).toBe("Pasta de entrada: indica a subpasta");
    expect(foldersError("/tmp/x", "entrada")).toMatch(/não um caminho completo/);
    expect(foldersError("C:\\x", "entrada")).toMatch(/não um caminho completo/);
    expect(foldersError("\\\\servidor\\x", "entrada")).toMatch(/não um caminho completo/);
    expect(foldersError("saida/../../etc", "entrada")).toBe("Pasta de saída: não pode ter «.» nem «..»");
    expect(foldersError("saida/./x", "entrada")).toBe("Pasta de saída: não pode ter «.» nem «..»");
    expect(foldersError("saida", ".opencrm")).toBe("Pasta de entrada: as pastas não podem começar por «.»");
    expect(foldersError("sa:ida", "entrada")).toMatch(/caracteres que não se usam/);
    expect(foldersError("a/b/c/d/e/f", "entrada")).toBe("Pasta de saída: indica a subpasta (até 5 níveis)");
    expect(foldersError("Saida", "saida")).toBe("As pastas de saída e de entrada têm de ser diferentes");
    expect(foldersError("saida/", "saida")).toBe("As pastas de saída e de entrada têm de ser diferentes");
    expect(foldersError("entrada/processados", "entrada")).toBe("Uma das pastas (saída ou entrada) não pode estar dentro da outra");
    expect(foldersError("saida", "saida/confirmacoes")).toBe("Uma das pastas (saída ou entrada) não pode estar dentro da outra");
    expect(foldersError("saida", "saidas")).toBeNull();
  });

  it("a pasta do stock (Fase 7c): as mesmas regras, e fora das outras duas", () => {
    expect(foldersError("saida", "entrada", "stock")).toBeNull();
    expect(foldersError("saida", "entrada", "")).toBe("Pasta do stock: indica a subpasta");
    expect(foldersError("saida", "entrada", "../stock")).toBe("Pasta do stock: não pode ter «.» nem «..»");
    expect(foldersError("saida", "entrada", "D:\\stock")).toMatch(/^Pasta do stock: .*não um caminho completo/);
    expect(foldersError("saida", "entrada", "Saida")).toBe("As pastas de saída e do stock têm de ser diferentes");
    expect(foldersError("saida", "entrada", "entrada")).toBe("As pastas de entrada e do stock têm de ser diferentes");
    expect(foldersError("saida", "entrada", "entrada/stock")).toBe("Uma das pastas (entrada ou stock) não pode estar dentro da outra");
    expect(foldersError("stock/saida", "entrada", "stock")).toBe("Uma das pastas (saída ou stock) não pode estar dentro da outra");
  });
});

describe("ficheiros de saída", () => {
  it("nome: código da encomenda e chave, só com caracteres seguros", () => {
    expect(exportFileName(doc(), "json")).toBe("EN-0007_crm-11111111-2222-3333-4444-555555555555.json");
    expect(exportFileName(doc({ reference: "../EN 1", idempotencyKey: ".x/y" }), "csv")).toBe("__EN_1__x_y.csv");
  });

  it("JSON: o pedido canónico com a versão do formato e a data", () => {
    const parsed = JSON.parse(toJsonFile(doc(), new Date("2026-11-30T10:00:00Z")));
    expect(parsed).toEqual({ formatVersion: 1, createdAt: "2026-11-30T10:00:00.000Z", ...doc() });
  });

  it("CSV: BOM, «;», CRLF, uma linha por artigo, aspas onde é preciso", () => {
    const csv = toCsvFile(doc());
    expect(csv.startsWith("\uFEFFkey;reference;customerReference;customerName;")).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(csv).toContain('"Gráfica São João; Lda."');
    expect(csv).toContain('"Rua ""A""\nPorto"');
    const records = parseCsv(csv.slice(1), ";");
    expect(records).toHaveLength(3);
    const rows = records.slice(1).map((r) => Object.fromEntries(CSV_COLUMNS.map((c, i) => [c, r[i]])));
    expect(rows[0]).toEqual({
      key: doc().idempotencyKey, reference: "EN-0007", customerReference: "PO-77", customerName: "Gráfica São João; Lda.", customerTaxId: "509999990",
      customerEmail: "geral@grafica.pt", customerAddress: 'Rua "A"\nPorto', customerPostalCode: "4000-001", customerCity: "Porto", customerCountry: "",
      lineNumber: "1", sku: "TN-1", description: "Toner", quantity: "2", unitPrice: "50.5", discountPct: "0", vatRate: "23", lineTotal: "101",
      subtotal: "105.5", vatTotal: "24.27", total: "129.77", notes: "",
      kind: "INVOICE", relatedDocument: "",
    });
    expect(rows[1]).toMatchObject({ lineNumber: "2", sku: "", description: "Portes", discountPct: "10", lineTotal: "4.5" });
    expect(toCsvFile(doc({ notes: " espaços " }))).toContain('" espaços "');
  });

  it("notas de crédito (9j1): o tipo e a fatura que corrigem, no fim das colunas (CSV) e no JSON", () => {
    const credit = doc({ kind: "CREDIT_NOTE", reference: "DV-0001", relatedDocument: { number: "FT 2026/12", externalId: "x-12" } });
    expect(CSV_COLUMNS.slice(-2)).toEqual(["kind", "relatedDocument"]);
    const records = parseCsv(toCsvFile(credit).slice(1), ";");
    const row = Object.fromEntries(CSV_COLUMNS.map((c, i) => [c, records[1][i]]));
    expect(row).toMatchObject({ reference: "DV-0001", kind: "CREDIT_NOTE", relatedDocument: "FT 2026/12" });
    expect(JSON.parse(toJsonFile(credit, new Date("2026-12-27T10:00:00Z")))).toMatchObject({ kind: "CREDIT_NOTE", relatedDocument: { number: "FT 2026/12", externalId: "x-12" } });
  });
});

describe("leitura das confirmações", () => {
  it("JSON: objeto ou lista; emitido ou recusado; o externalId é o número se faltar", () => {
    expect(parseConfirmations("a.json", JSON.stringify({ key: "crm-1", number: "FT A/1", issuedAt: "2026-11-30T10:00:00Z" }))).toEqual({
      results: [{ key: "crm-1", status: "ISSUED", number: "FT A/1", externalId: "FT A/1", issuedAt: "2026-11-30T10:00:00.000Z" }],
      errors: [],
    });
    expect(parseConfirmations("a.JSON", "\uFEFF" + JSON.stringify([{ key: "crm-1", number: "FT A/1", externalId: "77" }, { key: "crm-2", error: " NIF inválido " }]))).toEqual({
      results: [
        { key: "crm-1", status: "ISSUED", number: "FT A/1", externalId: "77", issuedAt: null },
        { key: "crm-2", status: "REJECTED", reason: "NIF inválido" },
      ],
      errors: [],
    });
  });

  it("JSON: registos maus não estragam os bons", () => {
    expect(parseConfirmations("a.json", "{ nope")).toEqual({ results: [], errors: ["não é JSON válido"] });
    expect(parseConfirmations("a.json", "[]")).toEqual({ results: [], errors: ["a lista está vazia"] });
    const r = parseConfirmations(
      "a.json",
      JSON.stringify([
        { key: "crm-1", number: "FT A/1" },
        "texto",
        { number: "FT A/2" },
        { key: "../../x", number: "FT A/3" },
        { key: ".escondido", number: "FT A/3" },
        { key: "crm-4", number: "FT A/4", error: "x" },
        { key: "crm-5" },
        { key: "crm-6", number: "FT A/6", issuedAt: "ontem" },
        { key: "crm-7", number: "x".repeat(101) },
      ]),
    );
    expect(r.results.map((c) => c.key)).toEqual(["crm-1"]);
    expect(r.errors).toEqual([
      "registo 2: tem de ser um objeto",
      "registo 3: falta «key»",
      "registo 4: a chave «../../x» não é válida",
      "registo 5: a chave «.escondido» não é válida",
      "registo 6: tem «number» e «error» ao mesmo tempo",
      "registo 7: falta «number» (emitido) ou «error» (recusado)",
      "registo 8: a data «ontem» não é válida",
      "registo 9: o número tem mais de 100 caracteres",
    ]);
  });

  it("CSV: «;» ou «,», aspas, linhas em branco, colunas por nome", () => {
    expect(parseConfirmations("c.csv", 'number;key;error\r\n"FT A/1";crm-1;\r\n\r\n;crm-2;"Cliente ""bloqueado""; ver"\r\n')).toEqual({
      results: [
        { key: "crm-1", status: "ISSUED", number: "FT A/1", externalId: "FT A/1", issuedAt: null },
        { key: "crm-2", status: "REJECTED", reason: 'Cliente "bloqueado"; ver' },
      ],
      errors: [],
    });
    expect(parseConfirmations("c.CSV", "key,number,externalId,issuedAt\ncrm-1,FT A/1,99,2026-11-30\ncrm-2,,,\n")).toEqual({
      results: [{ key: "crm-1", status: "ISSUED", number: "FT A/1", externalId: "99", issuedAt: "2026-11-30T00:00:00.000Z" }],
      errors: ["linha 3: falta «number» (emitido) ou «error» (recusado)"],
    });
    expect(parseConfirmations("c.csv", "chave;numero\ncrm-1;FT 1\n").errors).toEqual(["o cabeçalho tem de ter «key» e «number» ou «error»"]);
    expect(parseConfirmations("c.csv", "").errors).toEqual(["o ficheiro está vazio"]);
    expect(parseConfirmations("c.csv", "key;number\r\n").errors).toEqual(["não tem linhas além do cabeçalho"]);
  });
});

describe("programa por ficheiros", () => {
  let root: string;
  let outside: string;
  const cfg = (over: Partial<FilesConfig> = {}): FilesConfig => ({ root, exportFolder: "saida", importFolder: "entrada", stockFolder: "stock", receivablesFolder: "dividas", format: "json", ...over });
  const p = (...rel: string[]) => path.join(root, ...rel);
  const ls = async (...rel: string[]) => (await fs.readdir(p(...rel))).sort();
  const key = doc().idempotencyKey;
  const fileName = exportFileName(doc(), "json");
  /** Uma confirmação deixada pelo programa (com a data de há um minuto: já não está a ser escrita). */
  const confirm = async (name: string, content: unknown) => {
    const f = p("entrada", name);
    await fs.writeFile(f, typeof content === "string" ? content : JSON.stringify(content), "utf8");
    const old = new Date(Date.now() - 60_000);
    await fs.utimes(f, old, old);
  };

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "opencrm-fat-"));
    outside = await fs.mkdtemp(path.join(os.tmpdir(), "opencrm-fora-"));
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  });

  it("pastas: sem a variável, a pasta não existe, ou um atalho para fora", async () => {
    await expect(resolveDirs(cfg({ root: null }))).rejects.toThrow("A pasta da faturação não está definida (variável BILLING_FILES_DIR no servidor)");
    await expect(resolveDirs(cfg({ root: p("nao-existe") }))).rejects.toThrow("A pasta da faturação (BILLING_FILES_DIR) não existe ou não é uma pasta");
    await expect(resolveDirs(cfg({ exportFolder: "../fora" }))).rejects.toThrow("Pasta de saída: não pode ter «.» nem «..»");
    await fs.symlink(outside, p("atalho"), "junction");
    await expect(resolveDirs(cfg({ exportFolder: "atalho/saida" }))).rejects.toThrow("A pasta «atalho/saida» aponta para fora da pasta da faturação");
    const d = await resolveDirs(cfg());
    expect(d.exportDir).toBe(await fs.realpath(p("saida")));
    expect(await ls("entrada")).toEqual(["com-erro", "processados"]);
    expect(await ls(".opencrm")).toEqual(["enviados", "resultados"]);
    expect(d.stockDir).toBe(await fs.realpath(p("stock")));
    await expect(resolveDirs(cfg({ stockFolder: "atalho/stock" }))).rejects.toThrow("A pasta «atalho/stock» aponta para fora da pasta da faturação");
  });

  it("envia uma vez: o ficheiro na saída e o registo; repetir não volta a escrever (o programa pode já o ter levado)", async () => {
    const files = new FilesBillingProvider(cfg(), () => Date.parse("2026-11-30T10:00:00Z"));
    expect(await files.sendDocument(doc())).toEqual({ status: "ACCEPTED" });
    expect(await ls("saida")).toEqual([fileName]);
    expect(JSON.parse(await fs.readFile(p("saida", fileName), "utf8"))).toMatchObject({ formatVersion: 1, createdAt: "2026-11-30T10:00:00.000Z", idempotencyKey: key });
    expect(JSON.parse(await fs.readFile(p(".opencrm", "enviados", `${key}.json`), "utf8"))).toEqual({ file: fileName, sentAt: "2026-11-30T10:00:00.000Z" });

    await fs.unlink(p("saida", fileName)); // o programa levou-o
    expect(await files.sendDocument(doc())).toEqual({ status: "ACCEPTED" });
    expect(await ls("saida")).toEqual([]);
    expect(await files.checkDocument(key)).toEqual({ status: "ACCEPTED" });
  });

  it("notas de crédito (9j1): só com a opção; sem ela, recusa sem escrever nada, mas o que já saiu segue o seu caminho", async () => {
    const credit = doc({ kind: "CREDIT_NOTE", reference: "DV-0001", relatedDocument: { number: "FT A/1", externalId: null } });
    expect(new FilesBillingProvider(cfg()).creditNotes).toBe(false);
    const off = new FilesBillingProvider(cfg({ creditNotes: false }));
    await expect(off.sendDocument(credit)).rejects.toThrow(new BillingRejectedError("O programa por ficheiros não está marcado como lendo notas de crédito (Configurações › Faturação)"));
    expect(await ls("saida")).toEqual([]);
    // As faturas não mudam.
    expect(await off.sendDocument(doc({ idempotencyKey: "crm-fatura" }))).toEqual({ status: "ACCEPTED" });

    const on = new FilesBillingProvider(cfg({ creditNotes: true }));
    expect(on.creditNotes).toBe(true);
    expect(await on.sendDocument(credit)).toEqual({ status: "ACCEPTED" });
    const name = exportFileName(credit, "json");
    expect(name).toBe(`DV-0001_${key}.json`);
    expect(JSON.parse(await fs.readFile(p("saida", name), "utf8"))).toMatchObject({ kind: "CREDIT_NOTE", relatedDocument: { number: "FT A/1", externalId: null } });
    // Já saiu: desligar a opção depois não a recusa (nem a escreve outra vez).
    expect(await off.sendDocument(credit)).toEqual({ status: "ACCEPTED" });
    expect((await ls("saida")).filter((f) => f.startsWith("DV-"))).toEqual([name]);
  });

  it("CSV: sai com a extensão e o conteúdo do formato", async () => {
    await new FilesBillingProvider(cfg({ format: "csv" })).sendDocument(doc());
    const name = exportFileName(doc(), "csv");
    expect(await ls("saida")).toEqual([name]);
    expect(await fs.readFile(p("saida", name), "utf8")).toBe(toCsvFile(doc()));
  });

  it("confirmação emitida: devolve o número, arruma o ficheiro e repetir o envio devolve o mesmo", async () => {
    const files = new FilesBillingProvider(cfg());
    await files.sendDocument(doc());
    expect(await files.checkDocument(key)).toEqual({ status: "ACCEPTED" });
    await confirm("resposta.json", { key, number: "FT A/12", externalId: "doc-12", issuedAt: "2026-11-30T11:00:00Z" });
    const issued = { status: "ISSUED", number: "FT A/12", externalId: "doc-12", issuedAt: "2026-11-30T11:00:00.000Z" };
    expect(await files.checkDocument(key)).toEqual(issued);
    expect(await ls("entrada")).toEqual(["com-erro", "processados"]);
    expect(await ls("entrada", "processados")).toEqual(["resposta.json"]);
    expect(await files.sendDocument(doc())).toEqual(issued);
    expect(await ls("saida")).toEqual([fileName]); // não escreveu outra vez
  });

  it("ignora confirmações ainda a ser escritas, escondidas e temporárias, e outros ficheiros", async () => {
    const files = new FilesBillingProvider(cfg());
    await files.sendDocument(doc());
    await fs.mkdir(p("entrada"), { recursive: true });
    await fs.writeFile(p("entrada", "agora.json"), JSON.stringify({ key, number: "FT A/1" }));
    await confirm(".escondido.json", { key, number: "FT A/2" });
    await confirm("resposta.json.tmp", { key, number: "FT A/3" });
    await confirm("notas.txt", "nada");
    expect(await files.checkDocument(key)).toEqual({ status: "ACCEPTED" });
    expect(await ls("entrada")).toEqual([".escondido.json", "agora.json", "com-erro", "notas.txt", "processados", "resposta.json.tmp"]);
    // Passados 5 segundos, a que estava a ser escrita conta.
    const later = new FilesBillingProvider(cfg(), () => Date.now() + 6_000);
    expect(await later.checkDocument(key)).toMatchObject({ status: "ISSUED", number: "FT A/1" });
  });

  it("recusa: devolve o motivo; o envio seguinte volta a exportar com a mesma chave e o resultado antigo desaparece", async () => {
    const files = new FilesBillingProvider(cfg());
    await files.sendDocument(doc());
    await fs.unlink(p("saida", fileName)); // o programa levou-o e recusou
    await confirm("recusa.csv", `key;error\r\n${key};NIF inválido\r\n`);
    expect(await files.checkDocument(key)).toEqual({ status: "REJECTED", reason: "NIF inválido" });
    expect(await files.checkDocument(key)).toEqual({ status: "REJECTED", reason: "NIF inválido" });
    expect(await files.sendDocument(doc())).toEqual({ status: "ACCEPTED" });
    expect(await ls("saida")).toEqual([fileName]);
    expect(await files.checkDocument(key)).toEqual({ status: "ACCEPTED" });
    await confirm("ok.json", { key, number: "FT A/13" });
    expect(await files.checkDocument(key)).toMatchObject({ status: "ISSUED", number: "FT A/13" });
  });

  it("emitido ganha sempre: nem uma recusa nem outro número o substituem", async () => {
    const files = new FilesBillingProvider(cfg());
    await files.sendDocument(doc());
    await confirm("1.json", { key, number: "FT A/1" });
    expect(await files.checkDocument(key)).toMatchObject({ status: "ISSUED", number: "FT A/1" });
    await confirm("2.json", [{ key, error: "tarde demais" }, { key, number: "FT A/2" }]);
    expect(await files.checkDocument(key)).toMatchObject({ status: "ISSUED", number: "FT A/1" });
    expect(await ls("entrada", "processados")).toEqual(["1.json", "2.json"]);
  });

  it("ficheiros que não se percebem vão para com-erro com o motivo; os registos bons do mesmo ficheiro contam", async () => {
    const files = new FilesBillingProvider(cfg());
    await files.sendDocument(doc());
    await confirm("estragado.json", "{ nope");
    await confirm("misto.json", [{ key, number: "FT A/5" }, { key: "crm-2" }]);
    await fs.mkdir(p("entrada", "com-erro"), { recursive: true });
    await fs.writeFile(p("entrada", "com-erro", "estragado.json"), "anterior"); // não se apaga o que lá estava
    expect(await files.checkDocument(key)).toMatchObject({ status: "ISSUED", number: "FT A/5" });
    const broken = await ls("entrada", "com-erro");
    expect(broken).toHaveLength(5);
    expect(broken).toContain("estragado.json");
    expect(broken).toContain("misto.json");
    expect(broken).toContain("misto.json.motivo.txt");
    expect(await fs.readFile(p("entrada", "com-erro", "estragado.json"), "utf8")).toBe("anterior");
    const renamed = broken.find((n) => /^\d+-[0-9a-f]{8}-estragado\.json$/.test(n))!;
    expect(await fs.readFile(p("entrada", "com-erro", `${renamed}.motivo.txt`), "utf8")).toBe("não é JSON válido\r\n");
    expect(await fs.readFile(p("entrada", "com-erro", "misto.json.motivo.txt"), "utf8")).toBe("registo 2: falta «number» (emitido) ou «error» (recusado)\r\n");
  });

  it("retoma depois de parar a meio: sem registo nunca saiu; com registo e o temporário, acaba de o pôr na saída", async () => {
    const files = new FilesBillingProvider(cfg());
    await resolveDirs(cfg());
    // Parou depois de escrever o temporário e antes do registo: não saiu (o programa não lê temporários).
    await fs.writeFile(p("saida", `.${fileName}.tmp`), "meio");
    expect(await files.checkDocument(key)).toEqual({ status: "NOT_FOUND" });
    expect(await files.sendDocument(doc())).toEqual({ status: "ACCEPTED" });
    expect(await ls("saida")).toEqual([fileName]);
    expect(JSON.parse(await fs.readFile(p("saida", fileName), "utf8")).idempotencyKey).toBe(key);

    // Parou depois do registo e antes de renomear: a confirmação acaba-o.
    await fs.rename(p("saida", fileName), p("saida", `.${fileName}.tmp`));
    expect(await files.checkDocument(key)).toEqual({ status: "ACCEPTED" });
    expect(await ls("saida")).toEqual([fileName]);
    // ... e o envio também.
    await fs.rename(p("saida", fileName), p("saida", `.${fileName}.tmp`));
    expect(await files.sendDocument(doc())).toEqual({ status: "ACCEPTED" });
    expect(await ls("saida")).toEqual([fileName]);
  });

  it("um registo de envio mexido à mão não leva a escrita para fora da pasta de saída", async () => {
    const files = new FilesBillingProvider(cfg());
    await files.sendDocument(doc());
    await fs.writeFile(p(".opencrm", "enviados", `${key}.json`), JSON.stringify({ file: "../fora.json", sentAt: "x" }));
    await fs.writeFile(p("saida", ".fora.json.tmp"), "x");
    await fs.writeFile(p(".fora.json.tmp"), "x");
    expect(await files.checkDocument(key)).toEqual({ status: "ACCEPTED" });
    expect(await ls("saida")).toEqual([fileName, "fora.json"]);
    expect((await ls()).filter((n) => n.includes("fora"))).toEqual([".fora.json.tmp"]);
  });

  it("pastas mal configuradas: no envio é uma recusa (nada foi escrito); ao confirmar, um erro comum", async () => {
    const bad = new FilesBillingProvider(cfg({ exportFolder: "../fora" }));
    const sent = bad.sendDocument(doc());
    await expect(sent).rejects.toBeInstanceOf(BillingRejectedError);
    await expect(sent).rejects.toThrow("Pasta de saída: não pode ter «.» nem «..»");
    const checked = bad.checkDocument(key);
    await expect(checked).rejects.toThrow("Pasta de saída: não pode ter «.» nem «..»");
    await expect(checked).rejects.not.toBeInstanceOf(BillingRejectedError);
  });

  it("testar ligação: as pastas prontas e o que está por levar, por ler e com erro", async () => {
    expect(await new FilesBillingProvider(cfg({ root: null })).testConnection()).toEqual({ ok: false, message: "A pasta da faturação não está definida (variável BILLING_FILES_DIR no servidor)" });
    const files = new FilesBillingProvider(cfg());
    expect(await files.testConnection()).toEqual({
      ok: true,
      message:
        "Pastas prontas: saída «saida», entrada «entrada», formato JSON. Por levar pelo programa: 0; confirmações por ler: 0; com erro: 0. " +
        "Stock: pasta «stock», ainda sem ficheiro. Dívidas: pasta «dividas», ainda sem ficheiro.",
    });
    await files.sendDocument(doc());
    await confirm("a.json", { key: "crm-9", number: "1" });
    await fs.writeFile(p("entrada", "com-erro", "b.csv"), "x");
    await stockFile("stock-1.csv", "sku;quantity\r\nA;1\r\n");
    expect((await files.testConnection()).message).toBe(
      "Pastas prontas: saída «saida», entrada «entrada», formato JSON. Por levar pelo programa: 1; confirmações por ler: 1; com erro: 1. " +
        "Stock: pasta «stock», último ficheiro «stock-1.csv». Dívidas: pasta «dividas», ainda sem ficheiro.",
    );
    expect(await ls(".opencrm")).toEqual(["enviados", "resultados"]); // o ficheiro de teste foi apagado
  });

  /** Um ficheiro do stock deixado pelo programa, com a data dada (por omissão, de há um minuto). */
  async function stockFile(name: string, content: string, ageMs = 60_000) {
    await fs.mkdir(p("stock"), { recursive: true });
    const f = p("stock", name);
    await fs.writeFile(f, content, "utf8");
    const when = new Date(Date.now() - ageMs);
    await fs.utimes(f, when, when);
  }

  it("stock (7c): lê o ficheiro mais recente, sem o mover; ignora escondidos, .tmp e os acabados de escrever", async () => {
    const files = new FilesBillingProvider(cfg());
    await expect(files.readStock()).rejects.toThrow("Não há nenhum ficheiro do stock na pasta «stock»");
    await stockFile("antigo.csv", "sku;quantity\r\nA;1\r\n", 3_600_000);
    await stockFile("novo.json", JSON.stringify([{ sku: "B", quantity: 2.5, description: "Bê" }]), 120_000);
    await stockFile(".escondido.csv", "sku;quantity\r\nX;9\r\n", 1_000);
    await stockFile("meio.csv.tmp", "sku;quantity\r\nX;9\r\n", 1_000);
    await stockFile("a-ser-escrito.csv", "sku;quantity\r\nX;9\r\n", 0);
    const snap = await files.readStock();
    expect(snap.items).toEqual([{ sku: "B", quantity: 2.5, description: "Bê" }]);
    expect(snap.source).toBe("ficheiro «novo.json»");
    expect(Math.abs(Date.parse(snap.asOf!) - (Date.now() - 120_000))).toBeLessThan(5_000);
    expect(await ls("stock")).toEqual([".escondido.csv", "a-ser-escrito.csv", "antigo.csv", "meio.csv.tmp", "novo.json"]);
    // O asOf do ficheiro ganha à hora do ficheiro.
    await stockFile("com-data.json", JSON.stringify({ asOf: "2026-12-01T06:00:00Z", items: [{ sku: "C", quantity: 1 }] }, null, 2), 30_000);
    expect(await files.readStock()).toEqual({ items: [{ sku: "C", quantity: 1, description: null }], asOf: "2026-12-01T06:00:00.000Z", source: "ficheiro «com-data.json»" });
  });

  it("stock (7c): um ficheiro com erros não se lê pela metade", async () => {
    await stockFile("s.csv", "sku;quantity\r\nA;1\r\n;2\r\nB;dois\r\n");
    await expect(new FilesBillingProvider(cfg()).readStock()).rejects.toThrow("O ficheiro do stock «s.csv» tem erros: linha 3: falta «sku»; linha 4: a quantidade não é um número");
    await expect(new FilesBillingProvider(cfg({ stockFolder: "../x" })).readStock()).rejects.toThrow("Pasta do stock: não pode ter «.» nem «..»");
  });

});

describe("ficheiro do stock (Fase 7c)", () => {
  it("CSV com «;» (vírgula decimal), com «,», cabeçalho em qualquer ordem e colunas a mais", () => {
    expect(parseStockFile("s.csv", "\uFEFFArmazem;SKU;Quantity;Description\r\nA1;tn-1 ;12,5;Toner\r\nA2;TN-2;-3;\r\n\r\n")).toEqual({
      items: [
        { sku: "tn-1", quantity: 12.5, description: "Toner" },
        { sku: "TN-2", quantity: -3, description: null },
      ],
      asOf: null,
      errors: [],
    });
    expect(parseStockFile("s.csv", 'sku,quantity\n"A,1",2.25\nB,"3"\n').items).toEqual([
      { sku: "A,1", quantity: 2.25, description: null },
      { sku: "B", quantity: 3, description: null },
    ]);
    // Com «,» a separar, a vírgula decimal não existe.
    expect(parseStockFile("s.csv", 'sku,quantity\nA,"1,5"\n').errors).toEqual(["linha 2: a quantidade não é um número"]);
    expect(parseStockFile("s.csv", "sku;quantity\nA;1.000,5\nB;1e3\nC;\n").errors).toEqual([
      "linha 2: a quantidade não é um número",
      "linha 3: a quantidade não é um número",
      "linha 4: a quantidade não é um número",
    ]);
    expect(parseStockFile("s.csv", "ref;qtd\nA;1\n").errors).toEqual(["o cabeçalho tem de ter «sku» e «quantity»"]);
    expect(parseStockFile("s.csv", "").errors).toEqual(["o ficheiro está vazio"]);
    expect(parseStockFile("s.csv", "sku;quantity\r\n")).toEqual({ items: [], asOf: null, errors: [] });
  });

  it("JSON: lista ou objeto com «items» e «asOf»", () => {
    expect(parseStockFile("s.json", JSON.stringify([{ sku: "A", quantity: 1 }, { sku: "B", quantity: "2.5" }]))).toEqual({
      items: [
        { sku: "A", quantity: 1, description: null },
        { sku: "B", quantity: 2.5, description: null },
      ],
      asOf: null,
      errors: [],
    });
    expect(parseStockFile("S.JSON", JSON.stringify({ asOf: "2026-12-01T06:00:00+01:00", items: [{ sku: "A", quantity: 0 }] }))).toEqual({
      items: [{ sku: "A", quantity: 0, description: null }],
      asOf: "2026-12-01T05:00:00.000Z",
      errors: [],
    });
    expect(parseStockFile("s.json", "{").errors).toEqual(["não é JSON válido"]);
    expect(parseStockFile("s.json", JSON.stringify({ stock: [] })).errors).toEqual(["tem de ser uma lista, ou um objeto com «items»"]);
    expect(parseStockFile("s.json", JSON.stringify({ asOf: "ontem", items: [] })).errors).toEqual(["«asOf» não é uma data válida"]);
    expect(parseStockFile("s.json", JSON.stringify([1, { quantity: 1 }, { sku: "A", quantity: "1,5" }, { sku: "B", quantity: null }])).errors).toEqual([
      "artigo 1: tem de ser um objeto",
      "artigo 2: falta «sku»",
      "artigo 3: a quantidade não é um número",
      "artigo 4: a quantidade não é um número",
    ]);
  });
});
