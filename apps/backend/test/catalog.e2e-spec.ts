import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { Role } from "@prisma/client";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { ComputedFieldsService } from "../src/field-rules/computed-fields.service";
import { CellValue, readXlsx, ReadSheet, writeXlsx, XLSX_MIME } from "../src/products/catalog/xlsx";

// Fase 8b (docs/plano-fase-8-propostas.md): importar e exportar o catálogo em Excel.
describe("Catálogo em Excel (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let adminId: string;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    // Os campos calculados ficam em memória: depois de apagar a base, relêem-se (o teste deles cria um).
    await app.get(ComputedFieldsService).reload();
    const user = await createUser(prisma(), "ADMINISTRADOR");
    adminId = user.id;
    admin = await bearerFor(app, user);
  });

  afterAll(async () => {
    await app.close();
  });

  const as = async (role: Role) => bearerFor(app, await createUser(prisma(), role));
  /** Corpo binário (o .xlsx) como Buffer. */
  const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(Buffer.from(c)));
    res.on("end", () => cb(null, Buffer.concat(chunks)));
  };
  const download = async (path = "/products/export", auth = admin) => {
    const res = await api().get(path).set("Authorization", auth).buffer(true).parse(binary).expect(200);
    expect(res.headers["content-type"]).toContain(XLSX_MIME);
    return res.body as Buffer;
  };
  const sheetsOf = (file: Buffer) => readXlsx(new Uint8Array(file));
  const sheet = (sheets: ReadSheet[], name: string) => sheets.find((s) => s.name === name);
  const grid = (s: ReadSheet | undefined) => (s?.rows ?? []).map((r) => r.cells);
  const upload = (file: Buffer | Uint8Array, opts: { dryRun?: boolean; auth?: string; fileName?: string } = {}) =>
    api()
      .post("/products/import")
      .query({ dryRun: String(opts.dryRun ?? true), ...(opts.fileName ? { fileName: opts.fileName } : {}) })
      .set("Authorization", opts.auth ?? admin)
      .set("Content-Type", XLSX_MIME)
      .send(Buffer.from(file));
  const book = (sheets: Record<string, CellValue[][]>) => Buffer.from(writeXlsx(Object.entries(sheets).map(([name, rows]) => ({ name, rows }))));
  const product = (sku: string) =>
    prisma().product.findUniqueOrThrow({ where: { sku }, include: { category: true, suppliers: { include: { company: true }, orderBy: { createdAt: "asc" } } } });
  const snapshot = async () => ({
    products: await prisma().product.findMany({ orderBy: { sku: "asc" } }),
    categories: await prisma().productCategory.findMany({ orderBy: { name: "asc" } }),
    links: await prisma().productSupplier.findMany({ orderBy: { id: "asc" } }),
    values: await prisma().customFieldValue.findMany({ orderBy: { id: "asc" } }),
    companies: await prisma().company.findMany({ orderBy: { id: "asc" } }),
  });
  const defineField = async (body: Record<string, unknown>) => (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "PRODUCT", ...body }).expect(201)).body as { id: string };
  const setValues = (entityId: string, values: Array<{ customFieldId: string; value: unknown }>) =>
    api().post("/custom-fields/values").set("Authorization", admin).send({ entityType: "PRODUCT", entityId, values });

  /** Um catálogo com um pouco de tudo. */
  async function seedCatalog() {
    const toners = (await api().post("/product-categories").set("Authorization", admin).send({ name: "Toners" }).expect(201)).body;
    const old = (await api().post("/product-categories").set("Authorization", admin).send({ name: "Antigos" }).expect(201)).body;
    const create = async (body: Record<string, unknown>) => (await api().post("/products").set("Authorization", admin).send(body).expect(201)).body as { id: string };
    const tn = await create({ sku: "TN-1", barcode: "5600000000017", name: "Toner preto", description: "Rende 3000 páginas\nOriginal", salePrice: 45.9, vatRate: 23, categoryId: toners.id, minStock: 2 });
    const srv = await create({ sku: "SRV-1", name: "Hora de assistência", unit: "H", vatRate: 6, tracksStock: false });
    const ink = await create({ sku: "INK-1", name: "Tinteiro azul", categoryId: old.id, active: false, salePrice: 12.5 });
    await api().patch(`/product-categories/${old.id}`).set("Authorization", admin).send({ active: false }).expect(200);
    await api().post("/stock/movements").set("Authorization", admin).send({ productId: tn.id, type: "INITIAL", quantity: 7 }).expect(201);

    const s1 = await prisma().company.create({ data: { name: "Distribuidora Norte, Lda.", taxId: "509999990" } });
    const s2 = await prisma().company.create({ data: { name: "Importadora Sul", taxId: "PT 501 234 567" } });
    await api().post(`/products/${tn.id}/suppliers`).set("Authorization", admin).send({ companyId: s1.id, supplierSku: "DN-77", costPrice: 30.1234 }).expect(201);
    await api().post(`/products/${tn.id}/suppliers`).set("Authorization", admin).send({ companyId: s2.id, costPrice: 29 }).expect(201);
    await api().post(`/products/${ink.id}/suppliers`).set("Authorization", admin).send({ companyId: s2.id }).expect(201);

    const color = await defineField({ fieldLabel: "Cor", fieldType: "SELECT", options: ["Preto", "Azul"] });
    const yieldPages = await defineField({ fieldLabel: "Rendimento", fieldType: "NUMBER" });
    const launched = await defineField({ fieldLabel: "Lançamento", fieldType: "DATE" });
    const original = await defineField({ fieldLabel: "Original", fieldType: "BOOLEAN" });
    const models = await defineField({ fieldLabel: "Modelos", fieldType: "MULTISELECT", options: ["HL-1", "HL-2", "MFC-3"] });
    const site = await defineField({ fieldLabel: "Ficha técnica", fieldType: "URL", isRequired: true });
    // Um campo com o mesmo nome de uma coluna fixa: no cabeçalho leva o identificador.
    const nameClash = await defineField({ fieldLabel: "Nome", fieldName: "nome_comercial", fieldType: "TEXT" });
    await setValues(tn.id, [
      { customFieldId: color.id, value: "Preto" },
      { customFieldId: yieldPages.id, value: 3000 },
      { customFieldId: launched.id, value: "2026-03-15" },
      { customFieldId: original.id, value: true },
      { customFieldId: models.id, value: ["HL-1", "MFC-3"] },
      { customFieldId: site.id, value: "https://exemplo.pt/tn-1" },
      { customFieldId: nameClash.id, value: "TN Preto" },
    ]).expect(201);
    return { tn, srv, ink, s1, s2, toners, old, fields: { color, yieldPages, launched, original, models, site, nameClash } };
  }

  it("exportar: todas as colunas, os valores como no CRM, os fornecedores com custos e as instruções", async () => {
    await seedCatalog();
    const sheets = sheetsOf(await download());
    expect(sheets.map((s) => s.name)).toEqual(["Produtos", "Fornecedores", "Instruções"]);
    expect(grid(sheet(sheets, "Produtos"))).toEqual([
      ["Referência", "Código de barras", "Nome", "Descrição", "Unidade", "Preço sem IVA", "IVA %", "Categoria", "Ativo", "Controla stock", "Stock mínimo", "Cor", "Rendimento", "Lançamento", "Original", "Modelos", "Ficha técnica", "Nome (nome_comercial)", "Stock atual (só leitura)", "Reservado (só leitura)"],
      ["INK-1", null, "Tinteiro azul", null, "UN", 12.5, 23, "Antigos", "Não", "Sim", null, null, null, null, null, null, null, null, 0, 0],
      ["SRV-1", null, "Hora de assistência", null, "H", null, 6, null, "Sim", "Não"],
      ["TN-1", "5600000000017", "Toner preto", "Rende 3000 páginas\nOriginal", "UN", 45.9, 23, "Toners", "Sim", "Sim", 2, "Preto", 3000, 46096, "Sim", "HL-1; MFC-3", "https://exemplo.pt/tn-1", "TN Preto", 7, 0],
    ]);
    expect(grid(sheet(sheets, "Fornecedores"))).toEqual([
      ["Referência do produto", "Fornecedor", "NIF do fornecedor", "Referência no fornecedor", "Custo sem IVA", "Preferido"],
      ["INK-1", "Importadora Sul", "PT 501 234 567", null, null, "Sim"],
      ["TN-1", "Distribuidora Norte, Lda.", "509999990", "DN-77", 30.1234, "Sim"],
      ["TN-1", "Importadora Sul", "PT 501 234 567", null, 29, "Não"],
    ]);
    const help = grid(sheet(sheets, "Instruções"));
    expect(help[0]).toEqual(["Folha", "Coluna", "O que é"]);
    expect(help.some((r) => r[1] === "Cor" && String(r[2]).includes("Preto, Azul"))).toBe(true);
    expect(help.some((r) => r[1] === "Ficha técnica" && String(r[2]).includes("Obrigatório"))).toBe(true);

    // O modelo: os mesmos cabeçalhos, sem produtos.
    const template = sheetsOf(await download("/products/export/template"));
    expect(grid(sheet(template, "Produtos"))).toEqual([grid(sheet(sheets, "Produtos"))[0]]);
    expect(grid(sheet(template, "Fornecedores"))).toEqual([grid(sheet(sheets, "Fornecedores"))[0]]);

    // Quem não vê custos não recebe a folha dos fornecedores; sem o módulo de stock, nem as colunas do stock.
    const tecnico = await as("TECNICO");
    expect(sheetsOf(await download("/products/export", tecnico)).map((s) => s.name)).toEqual(["Produtos", "Instruções"]);
    await app.get(ModulesService).setEnabled("encomendas", false);
    expect(grid(sheet(sheetsOf(await download()), "Produtos"))[0].slice(-2)).toEqual(["Nome (nome_comercial)", "Stock atual (só leitura)"]);
    // A exportação fica na auditoria.
    expect(await prisma().auditEvent.count({ where: { action: "product.catalog_exported", actorId: adminId } })).toBe(2);
  });

  it("exportar e voltar a importar o mesmo ficheiro não muda nada", async () => {
    await seedCatalog();
    const file = await download();
    const before = await snapshot();
    const preview = (await upload(file).expect(200)).body;
    expect(preview).toMatchObject({
      applied: false,
      products: { created: 0, updated: 0, unchanged: 3 },
      suppliers: { created: 0, updated: 0, unchanged: 3 },
      newCategories: [],
      companiesMarkedAsSuppliers: 0,
      changes: [],
      changeCount: 0,
      errors: [],
      errorCount: 0,
    });
    const applied = (await upload(file, { dryRun: false, fileName: "catalogo.xlsx" }).expect(200)).body;
    expect(applied).toMatchObject({ applied: true, fileName: "catalogo.xlsx", products: { created: 0, updated: 0, unchanged: 3 } });
    expect(await snapshot()).toEqual(before);
    const audit = await prisma().auditEvent.findFirstOrThrow({ where: { action: "product.catalog_imported" } });
    expect(audit).toMatchObject({ actorId: adminId, targetType: "product", metadata: { fileName: "catalogo.xlsx", productsCreated: 0, productsUpdated: 0 } });
    // A pré-visualização não fica na auditoria (nem grava).
    expect(await prisma().auditEvent.count({ where: { action: "product.catalog_imported" } })).toBe(1);
  });

  it("criar e atualizar pela referência; colunas que faltam não mexem; célula vazia apaga; a pré-visualização não grava", async () => {
    const { toners } = await seedCatalog();
    // Só os preços (referência em minúsculas e com espaços, preço em texto com vírgula).
    const prices = book({ Produtos: [["Preço sem IVA", "Referência"], [47, " tn-1 "], ["13,90", "ink-1"]] });
    const before = await snapshot();
    const preview = (await upload(prices).expect(200)).body;
    expect(preview).toMatchObject({
      products: { created: 0, updated: 2, unchanged: 0 },
      changes: [
        { sku: "INK-1", name: "Tinteiro azul", action: "updated", fields: ["Preço sem IVA"] },
        { sku: "TN-1", name: "Toner preto", action: "updated", fields: ["Preço sem IVA"] },
      ],
    });
    expect(await snapshot()).toEqual(before);
    // Sem o parâmetro, também só pré-visualiza (gravar tem de ser pedido).
    const noParam = await api().post("/products/import").set("Authorization", admin).set("Content-Type", XLSX_MIME).send(prices).expect(200);
    expect(noParam.body.applied).toBe(false);
    expect(await snapshot()).toEqual(before);
    await upload(prices, { dryRun: false }).expect(200);
    const tn = await product("TN-1");
    expect({ price: Number(tn.salePrice), description: tn.description, barcode: tn.barcode, category: tn.category?.name, minStock: Number(tn.minStock) }).toEqual({
      price: 47,
      description: "Rende 3000 páginas\nOriginal",
      barcode: "5600000000017",
      category: "Toners",
      minStock: 2,
    });
    expect(Number((await product("INK-1")).salePrice)).toBe(13.9);

    // Célula vazia numa coluna presente apaga; produto novo com as predefinições e uma categoria nova.
    const file = book({
      Produtos: [
        ["Referência", "Nome", "Descrição", "Código de barras", "Preço sem IVA", "Stock mínimo", "Categoria", "Unidade", "Ativo"],
        ["TN-1", "Toner preto XL", null, null, null, null, null, "cx", "sim"],
        ["PAP-1", "Papel A4", "Resma de 500 folhas", 5601234567890, 3.5, null, "Papelaria", null, null],
        ["PAP-2", "Papel A3", null, null, null, null, "papelaria", "Caixa", "Não"],
      ],
    });
    const report = (await upload(file, { dryRun: false }).expect(200)).body;
    expect(report).toMatchObject({
      applied: true,
      products: { created: 2, updated: 1, unchanged: 0 },
      newCategories: ["Papelaria"],
      changes: [
        { sku: "PAP-1", action: "created" },
        { sku: "PAP-2", action: "created" },
        { sku: "TN-1", action: "updated", fields: ["Código de barras", "Nome", "Descrição", "Unidade", "Preço sem IVA", "Stock mínimo", "Categoria"] },
      ],
    });
    const tn2 = await product("TN-1");
    expect(tn2).toMatchObject({ name: "Toner preto XL", description: null, barcode: null, salePrice: null, minStock: null, categoryId: null, unit: "CX", active: true, vatRate: expect.anything() });
    const pap1 = await product("PAP-1");
    expect(pap1).toMatchObject({ name: "Papel A4", description: "Resma de 500 folhas", barcode: "5601234567890", unit: "UN", active: true, tracksStock: true, category: { name: "Papelaria" } });
    expect(Number(pap1.vatRate)).toBe(23);
    const pap2 = await product("PAP-2");
    expect(pap2).toMatchObject({ unit: "CX", active: false, categoryId: pap1.categoryId });
    expect(await prisma().productCategory.count({ where: { nameKey: "papelaria" } })).toBe(1);
    // A pesquisa encontra o que foi criado (o texto de pesquisa vem do trigger).
    const found = (await api().get("/products").query({ search: "resma" }).set("Authorization", admin).expect(200)).body.items;
    expect(found.map((p: { sku: string }) => p.sku)).toEqual(["PAP-1"]);
    void toners;
  });

  it("erros: folha, linha e coluna; tudo ou nada", async () => {
    const { tn } = await seedCatalog();
    // Cabeçalhos: desconhecido e repetido (as linhas nem se leem).
    const headers = (await upload(book({ Produtos: [["Referência", "Preço", "Nome", "nome"], ["X", 1, "a", "b"]] })).expect(200)).body;
    expect(headers.errors).toEqual([
      { sheet: "Produtos", row: 1, column: "B", message: expect.stringContaining("Coluna desconhecida: «Preço»") },
      { sheet: "Produtos", row: 1, column: "D", message: "A coluna «nome» aparece duas vezes" },
    ]);
    expect((await upload(book({ Produtos: [["Nome"], ["x"]] })).expect(200)).body.errors).toEqual([{ sheet: "Produtos", row: 1, column: null, message: "Falta a coluna «Referência»" }]);

    const other = await prisma().product.create({ data: { sku: "OUT-1", name: "Outro", barcode: "999" } });
    const file = book({
      Produtos: [
        ["Referência", "Nome", "Preço sem IVA", "IVA %", "Unidade", "Categoria", "Controla stock", "Código de barras", "Ativo"],
        ["NOVO-1", "Bom", 10, 23, "UN", null, "Sim", null, "Sim"],
        ["TN-1", "Toner", "12,345", 150, "TON", null, "Não", null, "talvez"],
        ["NOVO-2", null, 1, null, null, "Antigos", null, null, null],
        ["novo-1", "Repetido", 1, null, null, null, null, null, null],
        ["SRV-1", " ", null, null, null, null, null, null, null],
        [null, "Sem referência", null, null, null, null, null, null, null],
        ["NOVO-4", "Com código", null, null, null, null, null, "999", null],
      ],
    });
    const preview = (await upload(file).expect(200)).body;
    // Pela ordem do ficheiro (linha e coluna), seja qual for a verificação que os encontrou.
    expect(preview.errors).toEqual([
      { sheet: "Produtos", row: 3, column: "C", message: "Preço sem IVA: tem no máximo 2 casas decimais" },
      { sheet: "Produtos", row: 3, column: "D", message: "IVA %: tem de estar entre 0 e 100" },
      { sheet: "Produtos", row: 3, column: "E", message: "Unidade: não é uma unidade (UN, CX, PACK, KG, M, L, H)" },
      { sheet: "Produtos", row: 3, column: "I", message: "Ativo: tem de ser Sim ou Não" },
      { sheet: "Produtos", row: 4, column: "B", message: "Nome: obrigatório num produto novo" },
      { sheet: "Produtos", row: 4, column: "F", message: "Categoria: a categoria «Antigos» está desativada" },
      { sheet: "Produtos", row: 5, column: "A", message: "Referência NOVO-1 repetida (já está na linha 2)" },
      { sheet: "Produtos", row: 6, column: "B", message: "Nome: não pode ficar vazio" },
      { sheet: "Produtos", row: 6, column: "D", message: "IVA %: não pode ficar vazio" },
      { sheet: "Produtos", row: 6, column: "E", message: "Unidade: não pode ficar vazio" },
      { sheet: "Produtos", row: 6, column: "G", message: "Controla stock: não pode ficar vazio" },
      { sheet: "Produtos", row: 6, column: "I", message: "Ativo: não pode ficar vazio" },
      { sheet: "Produtos", row: 7, column: "A", message: "Referência: indica a referência" },
      { sheet: "Produtos", row: 8, column: "H", message: "Código de barras 999: já é do produto OUT-1" },
    ]);
    expect(preview.errorCount).toBe(14);
    // O produto com stock não deixa de controlar stock.
    const stock = (await upload(book({ Produtos: [["Referência", "Controla stock"], ["TN-1", "Não"]] })).expect(200)).body;
    expect(stock.errors).toEqual([{ sheet: "Produtos", row: 2, column: "B", message: "Controla stock: para deixar de controlar stock, acerta primeiro o stock para zero" }]);

    // Com erros, nada se grava (nem as linhas boas).
    const before = await snapshot();
    const refused = (await upload(file, { dryRun: false }).expect(400)).body;
    expect(refused).toMatchObject({ message: "O ficheiro tem erros: nada foi importado", report: { applied: false, errorCount: 14 } });
    expect(await snapshot()).toEqual(before);
    expect(await prisma().auditEvent.count({ where: { action: "product.catalog_imported" } })).toBe(0);
    // Mas um produto já com a categoria desativada pode continuar com ela.
    await upload(book({ Produtos: [["Referência", "Categoria"], ["INK-1", "antigos"]] }), { dryRun: false }).expect(200);
    void tn;
    void other;
  });

  it("fornecedores: pelo NIF ou pelo nome, um preferido por produto, nunca cria empresas nem apaga ligações", async () => {
    const { s1, s2 } = await seedCatalog();
    const s3 = await prisma().company.create({ data: { name: "Gráfica Nova", taxId: "507000000" } });
    await prisma().company.create({ data: { name: "Repetida" } });
    await prisma().company.create({ data: { name: "repetida" } });

    const bad = book({
      Fornecedores: [
        ["Referência do produto", "Fornecedor", "NIF do fornecedor", "Custo sem IVA", "Preferido"],
        ["NAO-EXISTE", "Gráfica Nova", null, 1, null],
        ["TN-1", "Inexistente, Lda.", null, 1, null],
        ["TN-1", null, "123456789", 1, null],
        ["TN-1", "Repetida", null, 1, null],
        ["TN-1", null, null, 1, null],
        ["TN-1", "gráfica nova", null, "1,23456", null],
        ["SRV-1", null, "507000000", 1, "Sim"],
        ["SRV-1", "Importadora Sul", null, 1, "Sim"],
        ["SRV-1", "Gráfica Nova", null, 2, null],
      ],
    });
    const errors = (await upload(bad).expect(200)).body.errors;
    expect(errors).toEqual([
      { sheet: "Fornecedores", row: 2, column: "A", message: "O produto NAO-EXISTE não existe nem está na folha «Produtos»" },
      { sheet: "Fornecedores", row: 3, column: "B", message: "Não há nenhuma empresa «Inexistente, Lda.» (a importação não cria empresas)" },
      { sheet: "Fornecedores", row: 4, column: "C", message: "Não há nenhuma empresa com o NIF 123456789 (a importação não cria empresas)" },
      { sheet: "Fornecedores", row: 5, column: "B", message: "Há 2 empresas «Repetida»: indica o NIF" },
      { sheet: "Fornecedores", row: 6, column: "C", message: "Indica o fornecedor (o NIF ou o nome)" },
      { sheet: "Fornecedores", row: 7, column: "D", message: "Custo sem IVA: tem no máximo 4 casas decimais" },
      { sheet: "Fornecedores", row: 9, column: "E", message: "O produto SRV-1 tem mais de um fornecedor preferido (linhas 8, 9)" },
      { sheet: "Fornecedores", row: 10, column: "B", message: "O fornecedor Gráfica Nova já está na linha 8 para o produto SRV-1" },
    ]);

    const newWithError = book({
      Produtos: [["Referência", "Nome", "Unidade"], ["NOVO-9", "Com erro", "TON"]],
      Fornecedores: [["Referência do produto", "Fornecedor", "Custo sem IVA"], ["NOVO-9", "Gráfica Nova", "x"]],
    });
    expect((await upload(newWithError).expect(200)).body.errors).toEqual([
      { sheet: "Produtos", row: 2, column: "C", message: "Unidade: não é uma unidade (UN, CX, PACK, KG, M, L, H)" },
      { sheet: "Fornecedores", row: 2, column: "C", message: "Custo sem IVA: tem de ser um número (ex.: 12,50)" },
    ]);

    const file = book({
      Produtos: [["Referência", "Nome"], ["NOVO-1", "Produto novo"]],
      Fornecedores: [
        ["Referência do produto", "NIF do fornecedor", "Fornecedor", "Referência no fornecedor", "Custo sem IVA", "Preferido"],
        // Muda o preferido do TN-1 (o NIF escrito de outra maneira) e o custo; a ligação à Distribuidora fica.
        ["TN-1", "PT501234567", "nome ignorado", null, "28,5", "Sim"],
        // Liga a Gráfica Nova (ainda não é fornecedor) ao serviço, pelo nome sem acento.
        ["srv-1", null, "grafica nova", "GN-1", 15, null],
        // Produto novo, no mesmo ficheiro.
        ["NOVO-1", "509 999 990", null, null, 3, "Sim"],
        // O INK-1 deixa de ter preferido.
        ["INK-1", null, "Importadora Sul", null, null, "Não"],
      ],
    });
    const preview = (await upload(file).expect(200)).body;
    expect(preview).toMatchObject({
      errorCount: 0,
      products: { created: 1, updated: 0, unchanged: 0 },
      suppliers: { created: 2, updated: 2, unchanged: 0 },
      companiesMarkedAsSuppliers: 1,
      changes: [
        { sku: "INK-1", action: "updated", fields: ["Fornecedor Importadora Sul (preferido)"] },
        { sku: "NOVO-1", action: "created", fields: ["Fornecedor Distribuidora Norte, Lda. (novo)"] },
        { sku: "SRV-1", action: "updated", fields: ["Fornecedor Gráfica Nova (novo)"] },
        { sku: "TN-1", action: "updated", fields: ["Fornecedor Importadora Sul (custo, preferido)"] },
      ],
    });
    await upload(file, { dryRun: false }).expect(200);
    const tn = await product("TN-1");
    expect(tn.suppliers.map((s) => [s.company.name, s.supplierSku, Number(s.costPrice), s.preferredFor !== null])).toEqual([
      ["Distribuidora Norte, Lda.", "DN-77", 30.1234, false],
      ["Importadora Sul", null, 28.5, true],
    ]);
    const srv = await product("SRV-1");
    expect(srv.suppliers.map((s) => [s.companyId, s.supplierSku, Number(s.costPrice), s.preferredFor !== null])).toEqual([[s3.id, "GN-1", 15, true]]);
    expect((await prisma().company.findUniqueOrThrow({ where: { id: s3.id } })).isSupplier).toBe(true);
    const novo = await product("NOVO-1");
    expect(novo.suppliers.map((s) => [s.companyId, Number(s.costPrice), s.preferredFor !== null])).toEqual([[s1.id, 3, true]]);
    const ink = await product("INK-1");
    expect(ink.suppliers.map((s) => [s.companyId, s.preferredFor])).toEqual([[s2.id, null]]);
    expect(await prisma().company.count()).toBe(5);
    // As propostas passam a usar o custo novo do preferido.
    const exported = grid(sheet(sheetsOf(await download()), "Fornecedores"));
    expect(exported).toContainEqual(["TN-1", "Importadora Sul", "PT 501 234 567", null, 28.5, "Sim"]);
  });

  it("campos personalizados: as validações da ficha; obrigatório vazio só se já estava vazio", async () => {
    const { fields, tn } = await seedCatalog();
    const header = ["Referência", "Cor", "Rendimento", "Lançamento", "Original", "Modelos", "Ficha técnica"];
    const bad = book({
      Produtos: [
        header,
        ["TN-1", "Verde", 2500, "31/02/2026", "Sim", "HL-1; HL-9", null],
        ["SRV-1", null, null, null, null, null, "ftp://x"],
        ["INK-1", null, "muitas", null, "talvez", null, null],
      ],
    });
    expect((await upload(bad).expect(200)).body.errors).toEqual([
      { sheet: "Produtos", row: 2, column: "B", message: "«Cor»: «Verde» não é uma das opções" },
      { sheet: "Produtos", row: 2, column: "D", message: "«Lançamento»: tem de ser uma data válida (AAAA-MM-DD)" },
      { sheet: "Produtos", row: 2, column: "F", message: "«Modelos»: não são opções: HL-9" },
      { sheet: "Produtos", row: 2, column: "G", message: "«Ficha técnica»: é obrigatório" },
      { sheet: "Produtos", row: 3, column: "G", message: "«Ficha técnica»: tem de ser um endereço http:// ou https://" },
      { sheet: "Produtos", row: 4, column: "C", message: "«Rendimento»: tem de ser um número (ex.: 12,50)" },
      { sheet: "Produtos", row: 4, column: "E", message: "«Original»: tem de ser Sim ou Não" },
    ]);

    const good = book({
      Produtos: [
        header,
        ["TN-1", null, "2500", "01/04/2026", "Não", "HL-2;HL-1", "https://exemplo.pt/novo"],
        // Obrigatório vazio num produto em que já estava vazio: fica.
        ["SRV-1", "Azul", null, null, null, null, null],
      ],
    });
    const report = (await upload(good, { dryRun: false }).expect(200)).body;
    expect(report.changes).toEqual([
      { sku: "SRV-1", name: "Hora de assistência", action: "updated", fields: ["Cor"] },
      { sku: "TN-1", name: "Toner preto", action: "updated", fields: ["Cor", "Rendimento", "Lançamento", "Original", "Modelos", "Ficha técnica"] },
    ]);
    const values = (await api().get("/custom-fields/values").query({ entityType: "PRODUCT", entityId: tn.id }).set("Authorization", admin).expect(200)).body as Array<{ customFieldId: string; value: unknown }>;
    const byField = Object.fromEntries(values.map((v) => [v.customFieldId, v.value]));
    expect(byField).toMatchObject({
      [fields.color.id]: null,
      [fields.yieldPages.id]: 2500,
      [fields.launched.id]: "2026-04-01T00:00:00.000Z",
      [fields.original.id]: false,
      [fields.models.id]: ["HL-2", "HL-1"],
      [fields.site.id]: "https://exemplo.pt/novo",
    });
    // Datas do Excel (número de série) também servem.
    await upload(book({ Produtos: [["Referência", "Lançamento"], ["TN-1", new Date(Date.UTC(2026, 11, 3))]] }), { dryRun: false }).expect(200);
    const date = await prisma().customFieldValue.findFirstOrThrow({ where: { customFieldId: fields.launched.id, entityId: tn.id } });
    expect(date.valueDate?.toISOString()).toBe("2026-12-03T00:00:00.000Z");
  });

  it("campos calculados (Fase F2b): a coluna ignora-se; os produtos novos e alterados calculam-se na importação", async () => {
    await defineField({ fieldLabel: "Rendimento", fieldType: "NUMBER" });
    const label = await defineField({ fieldLabel: "Etiqueta", fieldType: "TEXT", rules: { computeFormula: '{sku} & " / " & TEXTO(SE_VAZIO({rendimento}; 0))' } });
    const labelOf = async (sku: string) =>
      (await prisma().customFieldValue.findUnique({ where: { customFieldId_entityId: { customFieldId: label.id, entityId: (await product(sku)).id } } }))?.valueText;
    // A coluna do calculado (que a exportação traz) não conta: o valor é o da fórmula.
    await upload(book({ Produtos: [["Referência", "Nome", "Rendimento", "Etiqueta"], ["NV-1", "Novo", 100, "escrito à mão"]] }), { dryRun: false }).expect(200);
    expect(await labelOf("NV-1")).toBe("NV-1 / 100");
    await upload(book({ Produtos: [["Referência", "Rendimento"], ["NV-1", 250]] }), { dryRun: false }).expect(200);
    expect(await labelOf("NV-1")).toBe("NV-1 / 250");
    // Exportar e voltar a importar não muda nada (a coluna vem e ignora-se).
    const exported = sheetsOf(await download());
    expect(grid(sheet(exported, "Produtos"))[0]).toContain("Etiqueta");
    expect((await upload(await download()).expect(200)).body.products).toMatchObject({ updated: 0 });
  });

  it("permissões, formato e limites", async () => {
    await seedCatalog();
    const file = await download();
    // Importar exige a área «Catálogo de produtos».
    await upload(file, { auth: await as("TECNICO") }).expect(403);
    await upload(file, { auth: await as("COMERCIAL") }).expect(403);
    // Não é um .xlsx.
    expect((await api().post("/products/import").set("Authorization", admin).set("Content-Type", XLSX_MIME).send(Buffer.from("Referência;Nome\nA;B\n")).expect(400)).body.message).toMatch(/Não é um ficheiro Excel/);
    expect((await api().post("/products/import").set("Authorization", admin).set("Content-Type", XLSX_MIME).send(Buffer.from("PK\u0003\u0004 estragado")).expect(400)).body.message).toMatch(/Não é um ficheiro Excel/);
    await api().post("/products/import").set("Authorization", admin).set("Content-Type", "text/csv").send("a;b").expect(415);
    // Sem as folhas do catálogo.
    expect((await upload(book({ Outra: [["x"]] })).expect(400)).body.message).toBe("O ficheiro não tem a folha «Produtos» nem a folha «Fornecedores»");
    // Grande demais.
    expect((await upload(Buffer.alloc(10 * 1024 * 1024 + 1)).expect(413)).body.message).toMatch(/grande demais/);
    // Produtos a mais.
    const many: CellValue[][] = [["Referência"], ...Array.from({ length: 20_001 }, (_, i) => [`R-${i}`])];
    expect((await upload(book({ Produtos: many })).expect(200)).body.errors).toEqual([{ sheet: "Produtos", row: null, column: null, message: "A folha tem produtos a mais (no máximo 20000)" }]);
    // Módulo desligado: como se não existisse.
    for (const id of ["faturacao", "compras", "encomendas", "stock", "produtos"]) await app.get(ModulesService).setEnabled(id, false);
    await api().get("/products/export").set("Authorization", admin).expect(404);
    await upload(file).expect(404);
  });
});
