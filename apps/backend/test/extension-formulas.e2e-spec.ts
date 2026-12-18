import { INestApplication } from "@nestjs/common";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as request from "supertest";
import { FieldRulesService } from "../src/field-rules/field-rules.service";
import { ComputedFieldsService } from "../src/field-rules/computed-fields.service";
import { FormulaRegistryService } from "../src/formulas/formula-registry.service";
import { formulaFunctions } from "../src/formulas/function-registry";
import { InstalledExtensionsService } from "../src/extensions/installed-extensions.service";
import { ModulesService } from "../src/modules/modules.service";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";

// Fase F3b (docs/plano-fase-f-campos-formulas.md): funções das fórmulas registadas por uma extensão instalada.
describe("Funções das extensões nas fórmulas (e2e)", () => {
  let app: INestApplication;
  let dir: string;
  const previousDir = process.env.EXTENSIONS_DIR;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  const service = () => app.get(InstalledExtensionsService);
  const ID = "formulas-exemplo";
  let admin: string;
  let comercial: string;

  const unload = () => (service() as unknown as { unload(id: string): Promise<void> }).unload(ID);

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "opencrm-extensoes-formulas-"));
    process.env.EXTENSIONS_DIR = dir;
    fs.cpSync(path.join(__dirname, "fixtures", "extensions-formulas"), dir, { recursive: true });
    app = await createTestApp();
  });

  beforeEach(async () => {
    await unload();
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    await app.get(FormulaRegistryService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR", "Ana Admin"));
    comercial = await bearerFor(app, await createUser(prisma(), "COMERCIAL"));
  });

  afterAll(async () => {
    // Nada fica em memória para a suite seguinte: nem as funções da extensão, nem regras, nem calculados.
    await unload();
    await resetDatabase(prisma());
    await app.get(FormulaRegistryService).reload();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
    if (previousDir === undefined) delete process.env.EXTENSIONS_DIR;
    else process.env.EXTENSIONS_DIR = previousDir;
  });

  type View = { id: string; status: string; checksum: string; consecutiveFailures: number; formulaFunctions: string[] };
  const one = async () => ((await api().get("/extensions/installed").set("Authorization", admin).expect(200)).body.extensions as View[]).find((e) => e.id === ID)!;
  const enable = async () => {
    const ext = ((await api().post("/extensions/installed/rescan").set("Authorization", admin).expect(200)).body.extensions as View[]).find((e) => e.id === ID)!;
    await api().post(`/extensions/installed/${ID}/approve`).set("Authorization", admin).send({ checksum: ext.checksum }).expect(200);
    return (await api().post(`/extensions/installed/${ID}/enable`).set("Authorization", admin).expect(200)).body as View;
  };
  const disable = () => api().post(`/extensions/installed/${ID}/disable`).set("Authorization", admin).expect(200);
  const list = async () => (await api().get("/formula-functions").set("Authorization", admin).expect(200)).body as { items: Array<{ name: string; error: string | null }>; code: Array<Record<string, unknown>> };
  const attempt = async (formula: string) => (await api().post("/formula-functions/try").set("Authorization", admin).send({ formula }).expect(201)).body as { ok: boolean; value?: string; error?: string };
  const field = (body: Record<string, unknown>) => api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", ...body });
  const createdField = async (body: Record<string, unknown>) => (await field(body).expect(201)).body as { id: string; fieldName: string };
  const valueOf = async (fieldId: string, entityId: string) => prisma().customFieldValue.findUnique({ where: { customFieldId_entityId: { customFieldId: fieldId, entityId } } });
  const setValue = (entityId: string, customFieldId: string, value: unknown) =>
    api().post("/custom-fields/values").set("Authorization", comercial).send({ entityType: "COMPANY", entityId, values: [{ customFieldId, value }] }).expect(201);
  const company = (name: string) => api().post("/companies").set("Authorization", comercial).send({ name });
  const failures = async () => (await prisma().installedExtension.findUniqueOrThrow({ where: { id: ID } })).consecutiveFailures;
  /** O disjuntor conta em segundo plano: espera até a condição se cumprir (no máximo 5 s). */
  const eventually = async (check: () => Promise<void>) => {
    const until = Date.now() + 5000;
    for (;;) {
      try {
        return await check();
      } catch (err) {
        if (Date.now() > until) throw err;
        await new Promise((r) => setTimeout(r, 50));
      }
    }
  };

  it("ligada: as funções entram no catálogo com a assinatura; correm no servidor; register só no activate", async () => {
    expect((await list()).code).toEqual([]);
    const view = await enable();
    expect(view.formulaFunctions).toEqual([
      "FORMULAS_EXEMPLO.IVA",
      "FORMULAS_EXEMPLO.PREFIXO",
      "FORMULAS_EXEMPLO.MESES",
      "FORMULAS_EXEMPLO.ANO",
      "FORMULAS_EXEMPLO.REBENTA",
      "FORMULAS_EXEMPLO.ERRADA",
      "FORMULAS_EXEMPLO.PROMESSA",
    ]);
    const code = (await list()).code;
    expect(code.map((c) => c.name)).toEqual([...view.formulaFunctions].sort());
    expect(code.find((c) => c.name === "FORMULAS_EXEMPLO.IVA")).toEqual({
      name: "FORMULAS_EXEMPLO.IVA",
      params: [
        { name: "valor", type: "number" },
        { name: "taxa", type: "number", optional: true },
      ],
      returns: "number",
      description: "O valor com o IVA (23% se não se disser a taxa), arredondado ao cêntimo.",
      example: "FORMULAS_EXEMPLO.IVA(100) → 123",
      volatile: false,
      source: ID,
      sourceLabel: "Fórmulas de exemplo",
    });
    expect(formulaFunctions().get("FORMULAS_EXEMPLO.ANO")?.volatile).toBe(true);

    // Correm no servidor: o opcional que falta chega vazio; o texto chega convertido.
    expect(await attempt("FORMULAS_EXEMPLO.IVA(100)")).toMatchObject({ ok: true, value: "123" });
    expect(await attempt("formulas_exemplo.iva(100; 0,06)")).toMatchObject({ ok: true, value: "106" });
    expect(await attempt("FORMULAS_EXEMPLO.PREFIXO(5)")).toMatchObject({ ok: true, value: "GT-5" });
    expect(await attempt('FORMULAS_EXEMPLO.MESES("a")')).toMatchObject({ ok: false, error: "FORMULAS_EXEMPLO.MESES: «datas» é lista e recebeu texto" });
    // A verificação é a do motor: argumentos a mais e tipos errados recusam-se antes de correr.
    expect(await attempt("FORMULAS_EXEMPLO.IVA(1; 2; 3)")).toMatchObject({ ok: false, error: "FORMULAS_EXEMPLO.IVA leva de 1 a 2 argumento(s) e tem 3" });
    expect(await attempt('FORMULAS_EXEMPLO.IVA("x")')).toMatchObject({ ok: false });

    // Uma função do utilizador pode chamá-las.
    await api()
      .post("/formula-functions")
      .set("Authorization", admin)
      .send({ name: "COM_IVA_REDUZIDO", params: [{ name: "p", type: "number" }], returns: "number", description: "Com a taxa reduzida.", body: "FORMULAS_EXEMPLO.IVA(p; 0,06)" })
      .expect(201);
    expect(await attempt("COM_IVA_REDUZIDO(50)")).toMatchObject({ ok: true, value: "53" });
    // O nome com ponto é das extensões.
    const dotted = await api().post("/formula-functions").set("Authorization", admin).send({ name: "A.B", params: [], returns: "number", description: "x", body: "1" }).expect(400);
    expect(dotted.body.message).toMatch(/^O nome usa letras sem acentos/);

    // Depois do activate, register recusa.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(path.join(dir, ID, "index.js")) as { lastCtx: { formulas: { register(d: unknown): void } } };
    expect(() => mod.lastCtx.formulas.register({ name: "TARDE", returns: "number", description: "x", fn: () => 1 })).toThrow("formulas.register só se chama durante o activate");
  });

  it("nas regras: transformar de base e calculado; fail não conta; exceções, tipos errados e promessas contam; 5 desligam", async () => {
    await enable();
    await api().put("/field-rules/COMPANY/name").set("Authorization", admin).send({ rules: { transformFormula: "FORMULAS_EXEMPLO.PREFIXO(VALOR)" } }).expect(200);
    const price = await createdField({ fieldLabel: "Preço", fieldType: "CURRENCY" });
    const total = await createdField({ fieldLabel: "Com IVA", fieldType: "CURRENCY", rules: { computeFormula: "FORMULAS_EXEMPLO.IVA({preco})" } });
    const year = await createdField({ fieldLabel: "Ano", fieldType: "NUMBER", rules: { computeFormula: "FORMULAS_EXEMPLO.ANO()" } });

    const acme = (await company("Acme").expect(201)).body as { id: string; name: string };
    expect(acme.name).toBe("GT-ACME");
    await setValue(acme.id, price.id, 10);
    expect((await valueOf(total.id, acme.id))?.valueNumber).toBe(12.3);
    expect((await valueOf(year.id, acme.id))?.valueNumber).toBe(new Date().getFullYear());
    // Volátil: entra no recálculo de todas as noites.
    expect((await app.get(ComputedFieldsService).recomputeVolatile()).summary).toBe("Empresas: 1 registo(s), 0 mudaram");

    // fail: o erro de quem escreve, sem disjuntor.
    const refused = await company("Olá!").expect(400);
    expect(refused.body.message).toContain("FORMULAS_EXEMPLO.PREFIXO: Sem pontos de exclamação");
    expect(await failures()).toBe(0);

    // Tipo errado e promessa contam; um sucesso recomeça a contagem.
    expect(await attempt("FORMULAS_EXEMPLO.ERRADA()")).toMatchObject({ ok: false, error: "FORMULAS_EXEMPLO.ERRADA: devia dar número e deu texto" });
    expect(await attempt("FORMULAS_EXEMPLO.PROMESSA()")).toMatchObject({ ok: false, error: "FORMULAS_EXEMPLO.PROMESSA: devolveu uma promessa (as funções das fórmulas são síncronas)" });
    await eventually(async () => expect(await failures()).toBe(2));
    expect((await prisma().installedExtension.findUniqueOrThrow({ where: { id: ID } })).lastError).toBe(
      "FORMULAS_EXEMPLO.PROMESSA devolveu uma promessa (as funções das fórmulas são síncronas)",
    );
    expect(await attempt("FORMULAS_EXEMPLO.IVA(1)")).toMatchObject({ ok: true });
    await eventually(async () => expect(await failures()).toBe(0));

    // Cinco exceções seguidas desligam a extensão, como os eventos; as funções saem do catálogo.
    for (let i = 0; i < 5; i++) expect(await attempt("FORMULAS_EXEMPLO.REBENTA(1)")).toMatchObject({ ok: false, error: "FORMULAS_EXEMPLO.REBENTA: falhou: boom" });
    await eventually(async () => expect((await one()).status).toBe("disabled_auto"));
    expect((await list()).code).toEqual([]);
    expect(formulaFunctions().has("FORMULAS_EXEMPLO.IVA")).toBe(false);
    const audit = await prisma().auditEvent.findMany({ where: { action: "extension.disabled_automatically", targetId: ID } });
    expect(audit).toHaveLength(1);
  });

  it("desligada: as fórmulas ficam gravadas e dão erro ao correr, com avisos; ligada de novo, voltam", async () => {
    await enable();
    await api().put("/field-rules/COMPANY/name").set("Authorization", admin).send({ rules: { transformFormula: "FORMULAS_EXEMPLO.PREFIXO(VALOR)", maxLength: 50 } }).expect(200);
    const price = await createdField({ fieldLabel: "Preço", fieldType: "CURRENCY" });
    const total = await createdField({ fieldLabel: "Com IVA", fieldType: "CURRENCY", rules: { computeFormula: "FORMULAS_EXEMPLO.IVA({preco})", decimals: 0 } });
    await api()
      .post("/formula-functions")
      .set("Authorization", admin)
      .send({ name: "COM_IVA", params: [{ name: "p", type: "number" }], returns: "number", description: "Com IVA.", body: "FORMULAS_EXEMPLO.IVA(p)" })
      .expect(201);
    const acme = (await company("Acme").expect(201)).body as { id: string };

    await disable();
    expect(formulaFunctions().has("FORMULAS_EXEMPLO.IVA")).toBe(false);
    // A função do utilizador fica no catálogo (falha ao correr) e a página avisa.
    expect((await list()).items.find((f) => f.name === "COM_IVA")?.error).toBe(
      "Usa FORMULAS_EXEMPLO.IVA, que não está disponível (a extensão que a dá está desligada ou já não a tem)",
    );
    expect(await attempt("COM_IVA(10)")).toMatchObject({
      ok: false,
      error: "COM_IVA: A função FORMULAS_EXEMPLO.IVA não está disponível (a extensão que a dá está desligada ou já não a tem)",
    });

    // As regras de base não se deitam fora (nem as do modo fácil): a gravação recusa-se com a razão.
    await app.get(FieldRulesService).reload();
    const rules = (await api().get("/field-rules/COMPANY").set("Authorization", admin).expect(200)).body as Array<{ key: string; rules: Record<string, unknown> }>;
    expect(rules.find((r) => r.key === "name")?.rules).toMatchObject({ transformFormula: "FORMULAS_EXEMPLO.PREFIXO(VALOR)", maxLength: 50 });
    const blocked = await company("Beta").expect(400);
    expect(blocked.body.message).toContain("A função FORMULAS_EXEMPLO.PREFIXO não está disponível");

    // O calculado continua calculado: o erro fica no valor.
    await app.get(ComputedFieldsService).reload();
    await setValue(acme.id, price.id, 10);
    const broken = await valueOf(total.id, acme.id);
    expect(broken?.valueNumber).toBeNull();
    expect(broken?.computeError).toContain("A função FORMULAS_EXEMPLO.IVA não está disponível");
    // Escrever o calculado continua a recusar-se (é calculado).
    await api().post("/custom-fields/values").set("Authorization", comercial).send({ entityType: "COMPANY", entityId: acme.id, values: [{ customFieldId: total.id, value: 5 }] }).expect(400);

    // Onde se usa: os nomes que já não existem continuam a aparecer.
    const usage = (await api().get("/formula-functions/usage").set("Authorization", admin).expect(200)).body as Record<string, Array<{ kind: string; label?: string; name?: string }>>;
    expect(usage["FORMULAS_EXEMPLO.IVA"].map((u) => u.label ?? u.name).sort()).toEqual(["COM_IVA", "Com IVA"]);
    expect(usage["FORMULAS_EXEMPLO.PREFIXO"].map((u) => u.label)).toEqual(["Nome"]);

    // Ao gravar, uma fórmula ou uma função não pode usar o que não está disponível.
    const saving = await field({ fieldLabel: "Outro", fieldType: "NUMBER", rules: { computeFormula: "FORMULAS_EXEMPLO.IVA(1)" } }).expect(400);
    expect(saving.body.message).toContain("A função FORMULAS_EXEMPLO.IVA não está disponível");
    const fnSaving = await api()
      .post("/formula-functions")
      .set("Authorization", admin)
      .send({ name: "OUTRA", params: [], returns: "number", description: "x", body: "FORMULAS_EXEMPLO.IVA(1)" })
      .expect(400);
    expect(fnSaving.body.message).toBe("Usa FORMULAS_EXEMPLO.IVA, que não está disponível (a extensão que a dá está desligada ou já não a tem)");

    // Ligada de novo: voltam.
    await api().post(`/extensions/installed/${ID}/enable`).set("Authorization", admin).expect(200);
    expect((await company("Beta").expect(201)).body.name).toBe("GT-BETA");
    expect((await list()).items.find((f) => f.name === "COM_IVA")?.error).toBeNull();
    await setValue(acme.id, price.id, 20);
    expect(await valueOf(total.id, acme.id)).toMatchObject({ valueNumber: 25, computeError: null });
  });
});
