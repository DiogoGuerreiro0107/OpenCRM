import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { Role } from "@prisma/client";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { PermissionsService } from "../src/auth/permissions.service";
import { ComputedFieldsService } from "../src/field-rules/computed-fields.service";
import { FieldRulesService } from "../src/field-rules/field-rules.service";

// Fase 9k1 (docs/plano-fase-9-extras.md): importar empresas, contactos e leads de CSV.
describe("Importar CSV (e2e)", () => {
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
    await app.get(PermissionsService).reload();
    await app.get(ModulesService).reload();
    await app.get(ComputedFieldsService).reload();
    await app.get(FieldRulesService).reload();
    const user = await createUser(prisma(), "ADMINISTRADOR", "Ana Admin");
    adminId = user.id;
    admin = await bearerFor(app, user);
  });

  afterAll(async () => {
    await app.close();
  });

  type Config = { mapping?: Array<string | null>; existing?: "skip" | "update"; ownerId?: string | null; createCompanies?: boolean };
  const send = (entity: string, csv: string | Buffer, opts: { dryRun?: boolean; config?: Config; auth?: string; fileName?: string; type?: string } = {}) =>
    api()
      .post(`/imports/${entity}`)
      .query({ dryRun: String(opts.dryRun ?? true), ...(opts.config ? { config: JSON.stringify(opts.config) } : {}), ...(opts.fileName ? { fileName: opts.fileName } : {}) })
      .set("Authorization", opts.auth ?? admin)
      .set("Content-Type", opts.type ?? "text/csv")
      .send(Buffer.isBuffer(csv) ? csv : Buffer.from(csv));
  const preview = async (entity: string, csv: string, config?: Config) => (await send(entity, csv, { config }).expect(200)).body;
  const apply = async (entity: string, csv: string, config?: Config, fileName?: string) => (await send(entity, csv, { config, dryRun: false, fileName }).expect(200)).body;
  const as = async (role: Role) => bearerFor(app, await createUser(prisma(), role));

  describe("empresas", () => {
    const CSV = [
      "Nome da empresa;N.º Contribuinte;E-mail de trabalho;Estado;Responsável;Fornecedor;Comentário;Tipo",
      "Gráfica São João;509 999 990;geral@sjoao.pt;Ativo;ana admin;não;Cliente antigo;Cliente",
      '"Papelaria Central, Lda";PT501234567;;potencial;;sim;"Linha 1\nLinha 2";',
    ].join("\r\n");

    it("pré-visualiza (sugere o mapeamento e não grava) e importa tudo, com a timeline e a auditoria", async () => {
      const prev = await preview("companies", CSV);
      expect(prev.file).toMatchObject({ encoding: "UTF-8", delimiter: ";", rowCount: 2, headers: expect.arrayContaining(["Nome da empresa"]) });
      expect(prev.file.samples[0]).toEqual(["Gráfica São João", "Papelaria Central, Lda"]);
      expect(prev.mapping).toEqual(["name", "taxId", "email", "status", "owner", "isSupplier", "notes", null]);
      expect(prev.options).toEqual({ existing: "skip", ownerId: null, createCompanies: true });
      expect(prev.report).toMatchObject({ applied: false, created: 2, updated: 0, skipped: 0, errorCount: 0, changeCount: 2 });
      expect(prev.report.changes).toEqual([
        { row: 2, name: "Gráfica São João", action: "created", fields: [] },
        { row: 3, name: "Papelaria Central, Lda", action: "created", fields: [] },
      ]);
      expect(await prisma().company.count()).toBe(0);
      expect(await prisma().timelineEvent.count()).toBe(0);

      const done = await apply("companies", CSV, undefined, "bitrix.csv");
      expect(done.report).toMatchObject({ applied: true, created: 2, errorCount: 0 });
      const sj = await prisma().company.findFirstOrThrow({ where: { name: "Gráfica São João" } });
      expect(sj).toMatchObject({ taxId: "509 999 990", email: "geral@sjoao.pt", status: "ATIVO", ownerId: adminId, isSupplier: false, notes: "Cliente antigo", source: "IMPORTACAO" });
      const pc = await prisma().company.findFirstOrThrow({ where: { name: "Papelaria Central, Lda" } });
      expect(pc).toMatchObject({ taxId: "PT501234567", email: null, status: "POTENCIAL", ownerId: null, isSupplier: true, notes: "Linha 1\nLinha 2" });
      const events = await prisma().timelineEvent.findMany({ where: { entityId: sj.id } });
      expect(events.map((e) => e.description)).toEqual(["Empresa importada de CSV (bitrix.csv)."]);
      const audit = await prisma().auditEvent.findFirstOrThrow({ where: { action: "company.imported" } });
      expect(audit).toMatchObject({ actorId: adminId, targetType: "company" });
      expect(audit.metadata).toMatchObject({ fileName: "bitrix.csv", created: 2, updated: 0, skipped: 0 });
    });

    it("já existe: salta por omissão (NIF sem espaços nem PT; sem NIF, o nome) e atualiza só as colunas com valor", async () => {
      const old = await prisma().company.create({ data: { name: "Gráfica São João", taxId: "PT509999990", email: "antigo@sjoao.pt", phone: "210000000", status: "POTENCIAL" } });
      const byName = await prisma().company.create({ data: { name: "Papelaria  CENTRAL, lda", city: "Porto" } });
      const csv = ["Nome;NIF;Email;Telefone;Localidade", "Outro nome;509 999 990;novo@sjoao.pt;;", "Papelaria Central, Lda;;;;Braga", "Nova;;;;"].join("\n");

      const skip = await preview("companies", csv);
      expect(skip.report).toMatchObject({ created: 1, updated: 0, skipped: 2, errorCount: 0 });

      const upd = await apply("companies", csv, { existing: "update" });
      expect(upd.report).toMatchObject({ created: 1, updated: 2, skipped: 0, unchanged: 0 });
      expect(upd.report.changes).toEqual([
        { row: 2, name: "Outro nome", action: "updated", fields: ["Nome comercial", "Email"] },
        { row: 3, name: "Papelaria Central, Lda", action: "updated", fields: ["Nome comercial", "Localidade"] },
        { row: 4, name: "Nova", action: "created", fields: [] },
      ]);
      // O telefone vazio não apaga; o que não muda não conta; o NIF igual (sem espaços nem «PT») fica como estava.
      expect(await prisma().company.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({ name: "Outro nome", taxId: "PT509999990", email: "novo@sjoao.pt", phone: "210000000", status: "POTENCIAL" });
      expect(await prisma().company.findUniqueOrThrow({ where: { id: byName.id } })).toMatchObject({ city: "Braga" });
      const ev = await prisma().timelineEvent.findFirstOrThrow({ where: { entityId: old.id } });
      expect(ev.description).toBe("Atualizado pela importação de CSV: Nome comercial, Email.");

      // Igual ao que está: sem alterações.
      const again = await apply("companies", csv, { existing: "update" });
      expect(again.report).toMatchObject({ created: 0, updated: 0, unchanged: 3 });
    });

    it("erros com linha e coluna, sem gravar nada (tudo ou nada); a importação com erros dá 400", async () => {
      await createUser(prisma(), "COMERCIAL", "Rui Silva");
      await createUser(prisma(), "TECNICO", "rui  silva");
      const off = await createUser(prisma(), "BACKOFFICE", "Inês Desativada");
      await prisma().user.update({ where: { id: off.id }, data: { active: false } });
      const csv = [
        "Nome;NIF;Email;Estado;Responsável",
        "Boa;111111111;boa@x.pt;Ativo;",
        "Má;222222222;nao-e-email;Cliente;",
        ";333333333;;;",
        "Repetida;111 111 111;;;",
        "Homónimo;444444444;;;Rui Silva",
        "Fora;555555555;;;Inês Desativada",
        "Ninguém;666666666;;;quem@x.pt",
      ].join("\n");
      const prev = await preview("companies", csv);
      expect(prev.report.errors).toEqual([
        { row: 3, column: "Email", message: "Email: o email não é válido" },
        { row: 3, column: "Estado", message: "Estado: «Cliente» não é um valor da lista (Ativo, Potencial, Inativo, Perdido)" },
        { row: 4, column: "Nome", message: "Nome: indica o nome" },
        { row: 5, column: null, message: "Repetido: o NIF 111111111 já está na linha 2" },
        { row: 6, column: "Responsável", message: "Responsável: há 2 utilizadores com o nome «Rui Silva» (usa o email)" },
        { row: 7, column: "Responsável", message: "Responsável: o utilizador «Inês Desativada» está desativado" },
        { row: 8, column: "Responsável", message: "Responsável: não há nenhum utilizador «quem@x.pt»" },
      ]);
      expect(prev.report).toMatchObject({ created: 1, errorCount: 7 });

      const res = await send("companies", csv, { dryRun: false }).expect(400);
      expect(res.body.message).toBe("O ficheiro tem erros: nada foi importado");
      expect(res.body.result.report).toMatchObject({ applied: false, errorCount: 7 });
      expect(await prisma().company.count()).toBe(0);
      expect(await prisma().auditEvent.count({ where: { action: "company.imported" } })).toBe(0);
    });

    it("as regras dos campos e os campos personalizados valem como na ficha (o erro fica na linha)", async () => {
      await api().put("/field-rules/COMPANY/name").set("Authorization", admin).send({ rules: { case: "UPPER" } }).expect(200);
      await api().put("/field-rules/COMPANY/city").set("Authorization", admin).send({ rules: { minLength: 3 } }).expect(200);
      const setor = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", fieldLabel: "Setor", fieldType: "SELECT", options: ["Gráfico", "Escolar"] }).expect(201)).body;
      const funcionarios = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", fieldLabel: "Funcionários", fieldType: "NUMBER" }).expect(201)).body;
      const csv = ["Nome;Localidade;Setor;Funcionários", "Gráfica;Lisboa;Gráfico;12", "Curta;AB;;", "Escola;Faro;Bancário;", "Contas;Porto;;doze"].join("\n");

      const prev = await preview("companies", csv);
      expect(prev.fields).toEqual(expect.arrayContaining([{ key: `custom:${setor.id}`, label: "Setor", required: false, multi: false }]));
      expect(prev.mapping).toEqual(["name", "city", `custom:${setor.id}`, `custom:${funcionarios.id}`]);
      expect(prev.report.errors).toEqual([
        { row: 3, column: null, message: expect.stringContaining("Localidade") },
        { row: 4, column: null, message: expect.stringMatching(/^Setor: .*Setor/) },
        { row: 5, column: "Funcionários", message: "Funcionários: tem de ser um número (ex.: 12,50)" },
      ]);
      expect(prev.report.created).toBe(1);

      await apply("companies", ["Nome;Localidade;Setor;Funcionários", "Gráfica;Lisboa;Gráfico;12"].join("\n"));
      const c = await prisma().company.findFirstOrThrow();
      expect(c.name).toBe("GRÁFICA");
      const values = await prisma().customFieldValue.findMany({ where: { entityId: c.id }, orderBy: { customFieldId: "asc" } });
      expect(values.map((v) => v.valueText ?? Number(v.valueNumber)).sort()).toEqual([12, "Gráfico"].sort());
    });

    it("atualizar: a linha que falha no lote fica como erro e as outras passam; personalizados com a timeline", async () => {
      await api().put("/field-rules/COMPANY/city").set("Authorization", admin).send({ rules: { minLength: 3 } }).expect(200);
      const setor = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", fieldLabel: "Setor", fieldType: "TEXT" }).expect(201)).body;
      const a = await prisma().company.create({ data: { name: "A", taxId: "100000001", city: "Lisboa" } });
      const b = await prisma().company.create({ data: { name: "B", taxId: "100000002", city: "Lisboa" } });
      const c = await prisma().company.create({ data: { name: "C", taxId: "100000003", city: "Lisboa" } });
      await prisma().customFieldValue.create({ data: { customFieldId: setor.id, entityType: "COMPANY", entityId: c.id, valueText: "Velho" } });
      const csv = ["Nome;NIF;Localidade;Setor", "A;100000001;Porto;", "B;100000002;XY;", "C;100000003;;Novo"].join("\n");
      const prev = await preview("companies", csv, { existing: "update" });
      expect(prev.report.errors).toEqual([{ row: 3, column: null, message: expect.stringContaining("Localidade") }]);
      expect(prev.report).toMatchObject({ updated: 2, errorCount: 1 });

      await apply("companies", csv.replace("XY", "Faro"), { existing: "update" });
      expect((await prisma().company.findMany({ where: { id: { in: [a.id, b.id] } }, orderBy: { name: "asc" } })).map((x) => x.city)).toEqual(["Porto", "Faro"]);
      expect((await prisma().customFieldValue.findFirstOrThrow({ where: { entityId: c.id } })).valueText).toBe("Novo");
      expect((await prisma().timelineEvent.findFirstOrThrow({ where: { entityId: c.id } })).description).toBe("Atualizado pela importação de CSV: Setor.");
    });

    it("observações de várias colunas, ambíguo ao atualizar, personalizado igual e um CHECK da base de dados", async () => {
      const setor = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", fieldLabel: "Setor", fieldType: "TEXT" }).expect(201)).body;
      await prisma().company.createMany({ data: [{ name: "Dupla" }, { name: "dupla " }] });
      const igual = await prisma().company.create({ data: { name: "Igual", taxId: "100000004" } });
      await prisma().customFieldValue.create({ data: { customFieldId: setor.id, entityType: "COMPANY", entityId: igual.id, valueText: "Gráfico" } });

      const csv = ["Nome;NIF;Setor;Observações;Comentário", "Dupla;;;;", "Igual;PT 100 000 004;Gráfico;;", "Nova;;;Primeira;Segunda"].join("\n");
      const prev = await preview("companies", csv, { existing: "update" });
      expect(prev.report.errors).toEqual([{ row: 2, column: null, message: "Há 2 registos com o mesmo nome: não se sabe qual atualizar" }]);
      expect(prev.report).toMatchObject({ created: 1, updated: 0, unchanged: 1 });
      await apply("companies", csv.split("\n").filter((_, i) => i !== 1).join("\n"), { existing: "update" });
      expect((await prisma().company.findFirstOrThrow({ where: { name: "Nova" } })).notes).toBe("Primeira\nSegunda");
      expect(await prisma().timelineEvent.count({ where: { entityId: igual.id } })).toBe(0);

      // Uma linha recusada pela própria base de dados: o lote desfaz-se até ao ponto e as outras linhas passam.
      await prisma().$executeRawUnsafe(`ALTER TABLE "Company" ADD CONSTRAINT zz_import_check CHECK (city IS DISTINCT FROM 'Proibida')`);
      try {
        const db = await preview("companies", "Nome;Localidade\nX1;Lisboa\nX2;Proibida\nX3;Porto");
        expect(db.report.errors).toEqual([{ row: 3, column: null, message: "Valor não aceite pela base de dados (regra zz_import_check)" }]);
        expect(db.report.created).toBe(2);
      } finally {
        await prisma().$executeRawUnsafe(`ALTER TABLE "Company" DROP CONSTRAINT IF EXISTS zz_import_check`);
      }
    });

    it("mapeamento escolhido, responsável por omissão e Windows-1252", async () => {
      const rui = await createUser(prisma(), "COMERCIAL", "Rui");
      const bytes = Buffer.concat([Buffer.from("Empresa;Observa"), Buffer.from([0xe7, 0xf5]), Buffer.from("es\nA"), Buffer.from([0xe7]), Buffer.from("ores Lda;nota\n")]);
      const res = await send("companies", "", { config: { mapping: ["name", null], ownerId: rui.id } });
      expect(res.status).toBe(400); // corpo vazio
      const ok = await api()
        .post("/imports/companies")
        .query({ dryRun: "false", config: JSON.stringify({ mapping: ["name", null], ownerId: rui.id }) })
        .set("Authorization", admin)
        .set("Content-Type", "text/csv")
        .send(bytes)
        .expect(200);
      expect(ok.body.file).toMatchObject({ encoding: "Windows-1252", headers: ["Empresa", "Observações"] });
      expect(await prisma().company.findFirstOrThrow()).toMatchObject({ name: "Açores Lda", notes: null, ownerId: rui.id });
    });

    it("pedidos inválidos: tipo do ficheiro, configuração, mapeamento, campo repetido e sem nome", async () => {
      await send("companies", "Nome\nA", { type: "application/json" }).expect(415);
      expect((await send("companies", "Nome\nA", { config: "x" as unknown as Config }).expect(400)).body.message).toBeDefined();
      const bad = await api().post("/imports/companies").query({ config: "{nada" }).set("Authorization", admin).set("Content-Type", "text/csv").send(Buffer.from("Nome\nA")).expect(400);
      expect(bad.body.message).toBe("A configuração da importação não é JSON válido");
      expect((await send("companies", "Nome;NIF\nA;1", { config: { mapping: ["name"] } }).expect(400)).body.message).toBe("O mapeamento não tem o mesmo número de colunas que o ficheiro");
      expect((await send("companies", "Nome;NIF\nA;1", { config: { existing: "x" as "skip" } }).expect(400)).body.message).toBe("«existing» tem de ser skip ou update");
      const r1 = await preview("companies", "Nome;NIF\nA;1", { mapping: ["taxId", "taxId"] });
      expect(r1.report.errors).toEqual([
        { row: null, column: "NIF", message: "«NIF» já está ligado à coluna «Nome»" },
        { row: null, column: null, message: "Liga pelo menos uma coluna ao campo «Nome»" },
      ]);
      const r2 = await preview("companies", "Nome\nA", { mapping: ["nada"] });
      expect(r2.report.errors[0]).toEqual({ row: null, column: "Nome", message: "Campo desconhecido no mapeamento: «nada»" });
      const r3 = await preview("companies", "Nome\nA", { ownerId: "00000000-0000-0000-0000-000000000000" });
      expect(r3.report.errors).toEqual([{ row: null, column: null, message: "O responsável por omissão não existe ou está desativado" }]);
      expect((await send("companies", "Nome\n").expect(200)).body.report.errors).toEqual([{ row: null, column: null, message: "O ficheiro não tem linhas além do cabeçalho" }]);
      expect((await send("companies", '"Nome\nA').expect(400)).body.message).toContain("aspas por fechar");
    });

    it("limites: linhas a mais", async () => {
      const csv = ["Nome", ...Array.from({ length: 20_001 }, (_, i) => `E${i}`)].join("\n");
      expect((await send("companies", csv).expect(400)).body.message).toBe("O ficheiro tem linhas a mais (no máximo 20000)");
    });
  });

  describe("contactos", () => {
    it("a empresa pelo NIF ou pelo nome, cria as que faltam, nome de várias colunas e o email como chave", async () => {
      const sj = await prisma().company.create({ data: { name: "Gráfica São João", taxId: "509999990" } });
      const pc = await prisma().company.create({ data: { name: "Papelaria Central" } });
      await prisma().contact.create({ data: { name: "Já Cá Estava", email: "ja@x.pt" } });
      const csv = [
        "Nome;Segundo nome;Apelido;Empresa;E-mail;Cargo;Decisor",
        "Ana;Maria;Silva;PT 509 999 990;ana@sjoao.pt;Diretora;sim",
        "Bruno;;Costa;papelaria central;;;",
        "Carla;;;Nova Empresa SA;carla@nova.pt;;x",
        "Duarte;;;nova empresa sa;;;",
        "Outro;;;;JA@x.pt;;",
      ].join("\n");
      const prev = await preview("contacts", csv);
      expect(prev.mapping).toEqual(["name", "name", "name", "company", "email", "jobTitle", "isDecisionMaker"]);
      expect(prev.report).toMatchObject({ created: 4, skipped: 1, errorCount: 0, newCompanies: ["Nova Empresa SA"] });
      expect(await prisma().company.count()).toBe(2);

      await apply("contacts", csv);
      const nova = await prisma().company.findFirstOrThrow({ where: { name: "Nova Empresa SA" } });
      expect(nova).toMatchObject({ source: "IMPORTACAO" });
      const contacts = await prisma().contact.findMany({ orderBy: { name: "asc" } });
      expect(contacts.map((c) => [c.name, c.companyId, c.isDecisionMaker])).toEqual([
        ["Ana Maria Silva", sj.id, true],
        ["Bruno Costa", pc.id, false],
        ["Carla", nova.id, true],
        ["Duarte", nova.id, false],
        ["Já Cá Estava", null, false],
      ]);
      expect((await prisma().timelineEvent.findFirstOrThrow({ where: { entityId: nova.id } })).description).toBe("Empresa criada pela importação de contactos de CSV.");

      // Sem email: o mesmo nome na mesma empresa já existe.
      const again = await preview("contacts", "Nome;Empresa\nBruno Costa;Papelaria Central\nBruno Costa;\n");
      expect(again.report).toMatchObject({ created: 1, skipped: 1 });
    });

    it("sem criar empresas é erro; empresa com nome repetido pede o NIF; sem permissão para empresas não cria", async () => {
      await prisma().company.createMany({ data: [{ name: "Dupla" }, { name: "dupla" }] });
      const csv = "Nome;Empresa\nAna;Inexistente\nBea;Dupla\n";
      const off = await preview("contacts", csv, { createCompanies: false });
      expect(off.report.errors).toEqual([
        { row: 2, column: null, message: "Empresa: não há nenhuma empresa «Inexistente» (liga a opção de criar as que faltam)" },
        { row: 3, column: null, message: "Empresa: há 2 empresas com o nome «Dupla» (usa o NIF)" },
      ]);
      await api().patch("/permissions/companies").set("Authorization", admin).send({ roles: ["ADMINISTRADOR"] }).expect(200);
      const comercial = await as("COMERCIAL");
      const res = await send("contacts", "Nome;Empresa\nAna;Inexistente\n", { auth: comercial }).expect(200);
      expect(res.body.report.errors).toEqual([{ row: 2, column: null, message: "Empresa: não há nenhuma empresa «Inexistente» e não tens permissão para criar empresas" }]);
    });
  });

  describe("leads", () => {
    it("cria sem correr as automações, recusa «convertida», usa o telefone como chave e segue o modo", async () => {
      // Pela API, a regra do sistema cria a tarefa de primeiro contacto; pela importação, não.
      await api().post("/leads").set("Authorization", admin).send({ name: "Pela API", phone: "912345678" }).expect(201);
      const tasksBefore = await prisma().workItem.count();
      expect(tasksBefore).toBeGreaterThan(0);
      const csv = [
        "Nome do lead;Empresa;Telefone;Estado;Interesse;Próxima ação",
        "Ana;;+351 912 345 678;Novo;;",
        "Bruno;Bruno Lda;220000000;contactado;Impressão;31/12/2026",
        "Carla;;;Convertido;;",
        "Duarte;;;;;31/02/2026",
      ].join("\n");
      const prev = await preview("leads", csv);
      expect(prev.mapping).toEqual(["name", "companyName", "phone", "status", "interest", "nextActionAt"]);
      expect(prev.report.errors).toEqual([
        { row: 4, column: "Estado", message: "Estado: uma lead só fica «Convertida» pela conversão" },
        { row: 5, column: "Próxima ação", message: "Próxima ação: não é uma data válida" },
      ]);
      expect(prev.report).toMatchObject({ created: 1, skipped: 1 });

      await apply("leads", csv.split("\n").slice(0, 3).join("\n"));
      const bruno = await prisma().lead.findFirstOrThrow({ where: { name: "Bruno" } });
      expect(bruno).toMatchObject({ kind: "COMPANY", companyName: "Bruno Lda", status: "CONTACTADO", interest: "IMPRESSAO" });
      expect(bruno.nextActionAt?.toISOString()).toBe("2026-12-31T00:00:00.000Z");
      expect(await prisma().workItem.count()).toBe(tasksBefore);

      await api().patch("/extensions/leads/settings").set("Authorization", admin).send({ mode: "COMPANY" }).expect(200);
      const company = await preview("leads", "Nome;Tipo\nZé;pessoa\nEmpresa X;\n");
      expect(company.report.errors).toEqual([{ row: 2, column: null, message: "O módulo de leads está configurado só para leads de empresa" }]);
      expect(company.report.created).toBe(1);
    });

    it("as leads convertidas nunca se atualizam", async () => {
      const lead = await prisma().lead.create({ data: { name: "Convertida", email: "c@x.pt", status: "CONVERTIDO" } });
      const prev = await preview("leads", "Nome;Email;Empresa\nOutro nome;c@x.pt;Nova Lda", { existing: "update" });
      expect(prev.report).toMatchObject({ updated: 0, skipped: 1, errorCount: 0 });
      expect((await prisma().lead.findUniqueOrThrow({ where: { id: lead.id } })).name).toBe("Convertida");
    });

    it("com o módulo das leads desligado, não se importam leads", async () => {
      await api().patch("/modules/leads").set("Authorization", admin).send({ enabled: false }).expect(200);
      await send("leads", "Nome\nA").expect(404);
    });
  });

  it("permissões: a área de escrita de cada tipo", async () => {
    const leitura = await as("LEITURA_APENAS");
    for (const entity of ["companies", "contacts", "leads"]) await send(entity, "Nome\nA", { auth: leitura }).expect(403);
    const financeiro = await as("FINANCEIRO");
    await send("companies", "Nome\nA", { auth: financeiro }).expect(200);
    await send("contacts", "Nome\nA", { auth: financeiro }).expect(403);
  });
});
