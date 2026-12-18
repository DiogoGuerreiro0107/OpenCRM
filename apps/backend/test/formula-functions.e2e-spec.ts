import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { FieldRulesService } from "../src/field-rules/field-rules.service";
import { ComputedFieldsService } from "../src/field-rules/computed-fields.service";
import { FormulaRegistryService } from "../src/formulas/formula-registry.service";
import { formulaFunctions } from "../src/formulas/function-registry";
import { ModulesService } from "../src/modules/modules.service";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";

// Fase F3a (docs/plano-fase-f-campos-formulas.md): funções do utilizador nas fórmulas.
describe("Funções do utilizador (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let comercial: string;

  const reload = async () => {
    await app.get(ModulesService).reload();
    await app.get(FormulaRegistryService).reload();
    await app.get(FieldRulesService).reload();
    await app.get(ComputedFieldsService).reload();
  };

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR", "Ana Admin"));
    comercial = await bearerFor(app, await createUser(prisma(), "COMERCIAL"));
  });

  afterAll(async () => {
    // Não deixa funções nem calculados na base: a suite seguinte arranca com eles em memória.
    await resetDatabase(prisma());
    await app.close();
  });

  const IVA = {
    name: "preco_com_iva",
    params: [
      { name: "Preco", type: "number" },
      { name: "taxa", type: "number" },
    ],
    returns: "number",
    description: "O preço com o IVA, arredondado ao cêntimo.",
    example: "PRECO_COM_IVA(100; 0,23) → 123",
    body: "ARREDONDAR(preco * (1 + taxa); 2)",
  };
  const fn = (body: Record<string, unknown>, token = admin) => api().post("/formula-functions").set("Authorization", token).send(body);
  const createdFn = async (body: Record<string, unknown>) => (await fn(body).expect(201)).body as { id: string; name: string };
  const field = (body: Record<string, unknown>) => api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", ...body });
  const createdField = async (body: Record<string, unknown>) => (await field(body).expect(201)).body as { id: string; fieldName: string };
  const waitRuns = async () => {
    for (let i = 0; i < 200; i++) {
      if ((await prisma().fieldRuleRun.count({ where: { status: "RUNNING" } })) === 0) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("o recálculo não acabou");
  };
  const valueOf = async (fieldId: string, entityId: string) => prisma().customFieldValue.findUnique({ where: { customFieldId_entityId: { customFieldId: fieldId, entityId } } });
  const company = async (name: string) => (await api().post("/companies").set("Authorization", comercial).send({ name }).expect(201)).body as { id: string; name: string };

  it("criar, listar, mudar e apagar; só o Administrador; o nome em maiúsculas e não muda", async () => {
    await fn(IVA, comercial).expect(403);
    await api().get("/formula-functions").set("Authorization", comercial).expect(403);
    await api().get("/formula-functions/usage").set("Authorization", comercial).expect(403);
    await api().post("/formula-functions/try").set("Authorization", comercial).send({ formula: "1" }).expect(403);

    const created = await createdFn(IVA);
    expect(created).toMatchObject({ name: "PRECO_COM_IVA", params: [{ name: "preco", type: "number" }, { name: "taxa", type: "number" }], returns: "number", error: null });
    const list = (await api().get("/formula-functions").set("Authorization", admin).expect(200)).body;
    expect(list).toEqual({ items: [expect.objectContaining({ id: created.id, name: "PRECO_COM_IVA", body: IVA.body, example: IVA.example })], code: [] });
    // Fica no catálogo em uso.
    expect(formulaFunctions().get("PRECO_COM_IVA")).toMatchObject({ category: "Do utilizador" });

    await fn(IVA).expect(409);
    await api().patch(`/formula-functions/${created.id}`).set("Authorization", admin).send({ name: "OUTRO" }).expect(400);
    const changed = (await api().patch(`/formula-functions/${created.id}`).set("Authorization", admin).send({ name: "preco_com_iva", description: "Outra descrição." }).expect(200)).body;
    expect(changed).toMatchObject({ name: "PRECO_COM_IVA", description: "Outra descrição.", body: IVA.body, computedFields: [] });
    await api().patch(`/formula-functions/${created.id}`).set("Authorization", comercial).send({ description: "x" }).expect(403);

    await api().delete(`/formula-functions/${created.id}`).set("Authorization", admin).expect(200);
    expect(await prisma().formulaFunction.count()).toBe(0);
    expect(formulaFunctions().has("PRECO_COM_IVA")).toBe(false);

    const actions = (await prisma().auditEvent.findMany({ where: { action: { startsWith: "formula_function." } }, orderBy: { createdAt: "asc" } })).map((e) => e.action);
    expect(actions).toEqual(["formula_function.created", "formula_function.updated", "formula_function.deleted"]);
  });

  it("recusa nomes, parâmetros e corpos errados, e os ciclos entre funções", async () => {
    const bad = async (body: Record<string, unknown>) => (await fn({ ...IVA, ...body }).expect(400)).body.message as string;
    expect(await bad({ name: "SOMA" })).toBe("Já existe uma função pré-definida SOMA");
    expect(await bad({ name: "PREÇO" })).toContain("O nome usa letras sem acentos");
    expect(await bad({ params: [{ name: "x", type: "data" }] })).toBe("O parâmetro «x» tem um tipo desconhecido");
    expect(await bad({ body: "preco * {volume}" })).toBe(
      "Fórmula da função: Uma função só lê os seus parâmetros: em vez de {volume}, recebe o valor num parâmetro (na posição 9)",
    );
    expect(await bad({ body: "preco * custo" })).toContain("«custo» não é um parâmetro da função (preco, taxa)");
    expect(await bad({ returns: "text" })).toBe("Fórmula da função: A fórmula dá número e a função diz que dá texto (na posição 1)");
    expect(await bad({ description: "" })).toBe("A descrição é obrigatória");

    // Ciclo: A chama B, e mudar B para chamar A recusa.
    const b = await createdFn({ ...IVA, name: "B", params: [], body: "1" });
    await createdFn({ ...IVA, name: "A", params: [], body: "B() + 1" });
    const cycle = (await api().patch(`/formula-functions/${b.id}`).set("Authorization", admin).send({ body: "A()" }).expect(400)).body.message;
    expect(cycle).toBe("Chama-se a si própria: A → B → A");
    // Mudar B para dar texto parte A (que soma 1): recusa, e diz qual.
    const broke = (await api().patch(`/formula-functions/${b.id}`).set("Authorization", admin).send({ body: '"x"', returns: "text" }).expect(400)).body.message;
    expect(broke).toBe("A mudança partia outras funções: A (Não se fazem contas com texto: para juntar texto usa &, e para converter usa NUMERO)");
  });

  it("nas fórmulas dos campos: de base e personalizados, a transformar e a calcular; mudar volta a verificar; apagar em uso recusa", async () => {
    const iva = await createdFn(IVA);
    const prefix = await createdFn({ name: "PREFIXO", params: [{ name: "t", type: "text" }], returns: "text", description: "Põe «GT-» à frente.", body: '"GT-" & t' });
    // Campo de base: o nome passa pela função.
    await api().put("/field-rules/COMPANY/name").set("Authorization", admin).send({ rules: { transformFormula: "PREFIXO(VALOR)" } }).expect(200);
    const price = await createdField({ fieldLabel: "Preço", fieldType: "CURRENCY" });
    const total = await createdField({ fieldLabel: "Com IVA", fieldType: "CURRENCY", rules: { computeFormula: "PRECO_COM_IVA({preco}; 0,23)" } });
    await waitRuns();

    const acme = await company("Acme");
    expect(acme.name).toBe("GT-Acme");
    await api()
      .post("/custom-fields/values")
      .set("Authorization", comercial)
      .send({ entityType: "COMPANY", entityId: acme.id, values: [{ customFieldId: price.id, value: 10 }] })
      .expect(201);
    expect((await valueOf(total.id, acme.id))?.valueNumber).toBe(12.3);

    // Onde se usa: as chamadas diretas, nos campos e nas funções.
    await createdFn({ name: "COM_IVA_NORMAL", params: [{ name: "p", type: "number" }], returns: "number", description: "Com a taxa normal.", body: "PRECO_COM_IVA(p; 0,23)" });
    // Um calculado que só a usa através de outra função.
    const normal = await createdField({ fieldLabel: "Normal", fieldType: "CURRENCY", rules: { computeFormula: "COM_IVA_NORMAL({preco})" } });
    await waitRuns();
    expect((await valueOf(normal.id, acme.id))?.valueNumber).toBe(12.3);
    const usage = (await api().get("/formula-functions/usage").set("Authorization", admin).expect(200)).body;
    expect(usage.PRECO_COM_IVA).toEqual([
      { kind: "field", entityType: "COMPANY", entityLabel: "Empresas", field: `custom:${total.id}`, label: "Com IVA", scopeId: "", uses: ["compute"] },
      { kind: "function", name: "COM_IVA_NORMAL" },
    ]);
    expect(usage.PREFIXO).toEqual([{ kind: "field", entityType: "COMPANY", entityLabel: "Empresas", field: "name", label: "Nome", scopeId: "", uses: ["transform"] }]);
    expect(usage.ARREDONDAR).toEqual([{ kind: "function", name: "PRECO_COM_IVA" }]);

    // Apagar em uso recusa e diz onde.
    const inUse = (await api().delete(`/formula-functions/${iva.id}`).set("Authorization", admin).expect(409)).body.message;
    expect(inUse).toBe("A função PRECO_COM_IVA está em uso: Empresas › Com IVA (calcular); função COM_IVA_NORMAL");

    // Mudar de modo a partir uma fórmula (o nome é texto e PREFIXO passava a dar número): recusa e diz qual.
    const broke = (
      await api().patch(`/formula-functions/${prefix.id}`).set("Authorization", admin).send({ body: "TAMANHO(t)", returns: "number" }).expect(400)
    ).body.message;
    expect(broke).toBe(
      "A mudança partia fórmulas que usam PREFIXO: Empresas › Nome: Fórmula de transformar: A fórmula dá número e aqui precisa de texto (na posição 1)",
    );
    // Uma mudança que continua a servir passa e devolve os calculados que a usam (mesmo através de outra função).
    const changed = (await api().patch(`/formula-functions/${iva.id}`).set("Authorization", admin).send({ body: "ARREDONDAR(preco * (1 + taxa); 0)" }).expect(200)).body;
    expect(changed.computedFields).toEqual([
      { entityType: "COMPANY", entityLabel: "Empresas", field: `custom:${total.id}`, label: "Com IVA" },
      { entityType: "COMPANY", entityLabel: "Empresas", field: `custom:${normal.id}`, label: "Normal" },
    ]);
    // Não recalcula sozinho; o novo nome já passa pela função nova.
    expect((await valueOf(total.id, acme.id))?.valueNumber).toBe(12.3);
    const recompute = (await api().post(`/formula-functions/${iva.id}/recompute`).set("Authorization", admin).expect(201)).body;
    expect(recompute).toEqual({ fields: 2, started: 2 });
    await waitRuns();
    expect((await valueOf(total.id, acme.id))?.valueNumber).toBe(12);
    expect((await valueOf(normal.id, acme.id))?.valueNumber).toBe(12);
    await api().patch(`/formula-functions/${prefix.id}`).set("Authorization", admin).send({ body: '"GT2-" & t' }).expect(200);
    expect((await company("Beta")).name).toBe("GT2-Beta");
  });

  it("experimentar: com as funções gravadas e com a que se está a editar, sem campos", async () => {
    const iva = await createdFn(IVA);
    const t = (body: Record<string, unknown>) => api().post("/formula-functions/try").set("Authorization", admin).send(body);
    expect((await t({ formula: "PRECO_COM_IVA(100; 0,23)" }).expect(201)).body).toEqual({ ok: true, value: "123", type: "number" });
    expect((await t({ formula: "PRECO_COM_IVA(1; 0) / 0" }).expect(201)).body).toEqual({ ok: false, error: "divisão por zero", start: 0, end: 23 });
    expect((await t({ formula: "{nome}" }).expect(201)).body).toMatchObject({ ok: false, error: "O campo {nome} não existe (ou não se pode ler aqui)" });
    // A função em edição, ainda por gravar: substitui a gravada.
    const draft = { ...IVA, body: "preco * (1 + taxa) * 10" };
    expect((await t({ formula: "PRECO_COM_IVA(1; 0)", draft, id: iva.id }).expect(201)).body).toEqual({ ok: true, value: "10", type: "number" });
    // Uma função nova, com erro: 400 com a mensagem.
    expect((await t({ formula: "X()", draft: { ...IVA, name: "X", body: "1 +" } }).expect(400)).body.message).toContain("Fórmula da função: A fórmula acaba a meio");
    // Nada gravado.
    expect((await prisma().formulaFunction.findUniqueOrThrow({ where: { id: iva.id } })).body).toBe(IVA.body);
  });

  it("volátil através de uma função: a tarefa noturna recalcula; o catálogo relê-se no arranque", async () => {
    await createdFn({ name: "DESDE_2026", params: [], returns: "number", description: "Dias desde o início de 2026.", body: "DIAS_ENTRE(DATA(2026; 1; 1); HOJE())" });
    const acme = await company("Acme");
    const days = await createdField({ fieldLabel: "Dias", fieldType: "NUMBER", rules: { computeFormula: "DESDE_2026()" } });
    await waitRuns();
    const today = (await valueOf(days.id, acme.id))!.valueNumber;
    expect(today).toBeGreaterThan(300);
    await prisma().customFieldValue.update({ where: { customFieldId_entityId: { customFieldId: days.id, entityId: acme.id } }, data: { valueNumber: -1 } });
    expect((await app.get(ComputedFieldsService).recomputeVolatile()).summary).toBe("Empresas: 1 registo(s), 1 mudaram");
    expect((await valueOf(days.id, acme.id))?.valueNumber).toBe(today);

    // Como depois de um arranque: o catálogo vazio, e relido da base.
    const { FUNCTIONS } = await import("@opencrm/formulas");
    const { setFormulaFunctions } = await import("../src/formulas/function-registry");
    setFormulaFunctions(FUNCTIONS);
    await reload();
    expect(formulaFunctions().get("DESDE_2026")?.volatile).toBe(true);
    await prisma().customFieldValue.update({ where: { customFieldId_entityId: { customFieldId: days.id, entityId: acme.id } }, data: { valueNumber: -1 } });
    await app.get(ComputedFieldsService).recomputeVolatile();
    expect((await valueOf(days.id, acme.id))?.valueNumber).toBe(today);
  });

  it("uma função que passa a usar HOJE() faz dos calculados que a usam voláteis (sem mexer nos campos)", async () => {
    const fixed = await createdFn({ name: "BASE", params: [], returns: "number", description: "Um número.", body: "7" });
    const acme = await company("Acme");
    const field = await createdField({ fieldLabel: "Base", fieldType: "NUMBER", rules: { computeFormula: "BASE()" } });
    await waitRuns();
    expect((await valueOf(field.id, acme.id))?.valueNumber).toBe(7);
    expect(await app.get(ComputedFieldsService).recomputeVolatile()).toEqual({ idle: true });
    await api().patch(`/formula-functions/${fixed.id}`).set("Authorization", admin).send({ body: "SE(HOJE() > DATA(2000; 1; 1); 8; 0)" }).expect(200);
    expect((await app.get(ComputedFieldsService).recomputeVolatile()).summary).toBe("Empresas: 1 registo(s), 1 mudaram");
    expect((await valueOf(field.id, acme.id))?.valueNumber).toBe(8);
  });
});
