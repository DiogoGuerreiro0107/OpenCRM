import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { BillingService } from "../src/billing/billing.service";
import { BillingProvider } from "../src/billing/billing-provider";
import { KEEP_REPORTS, StockReconciliationService } from "../src/billing/stock-reconciliation.service";

// Fase 7c (docs/plano-fase-7-faturacao.md): comparação do stock do CRM com o do programa de faturação. O CRM compara
// e guarda as diferenças; nunca corrige.
describe("Faturação: comparação do stock (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let financeiro: string;
  let financeiroId: string;
  let comercial: string;
  let root: string;
  const previousDir = process.env.BILLING_FILES_DIR;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    root = await fs.mkdtemp(path.join(os.tmpdir(), "opencrm-stock-e2e-"));
    process.env.BILLING_FILES_DIR = root;
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR"));
    const fin = await createUser(prisma(), "FINANCEIRO", "Fátima Financeiro");
    financeiroId = fin.id;
    financeiro = await bearerFor(app, fin);
    comercial = await bearerFor(app, await createUser(prisma(), "COMERCIAL"));
    await setModule("faturacao", true);
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  afterAll(async () => {
    if (previousDir === undefined) delete process.env.BILLING_FILES_DIR;
    else process.env.BILLING_FILES_DIR = previousDir;
    await app.close();
  });

  const setModule = (id: string, enabled: boolean) => api().patch(`/modules/${id}`).set("Authorization", admin).send({ enabled }).expect(200);
  const settings = (patch: Record<string, unknown>, status = 200) => api().patch("/extensions/faturacao/settings").set("Authorization", admin).send(patch).expect(status);
  const product = async (sku: string, stock: number, body: Record<string, unknown> = {}) => {
    const p = (await api().post("/products").set("Authorization", admin).send({ sku, name: `Produto ${sku}`, ...body }).expect(201)).body as { id: string };
    if (stock) await api().post("/stock/movements").set("Authorization", admin).send({ productId: p.id, type: "INITIAL", quantity: stock }).expect(201);
    return p.id;
  };
  const compare = (auth = financeiro, status = 201) => api().post("/billing/stock/reconciliations").set("Authorization", auth).expect(status);
  const lines = (id: string, query: Record<string, string | number> = {}, auth = financeiro) =>
    api().get(`/billing/stock/reconciliations/${id}/lines`).query(query).set("Authorization", auth).expect(200);
  const stockFile = async (name: string, content: string) => {
    await fs.mkdir(path.join(root, "stock"), { recursive: true });
    const f = path.join(root, "stock", name);
    await fs.writeFile(f, content, "utf8");
    const old = new Date(Date.now() - 60_000);
    await fs.utimes(f, old, old);
  };
  const fakeProvider = (over: Partial<BillingProvider>) =>
    jest.spyOn(app.get(BillingService), "configuredProvider").mockReturnValue({
      id: "falso",
      label: "Falso",
      testConnection: async () => ({ ok: true, message: "" }),
      sendDocument: async () => ({ status: "ACCEPTED" }),
      checkDocument: async () => ({ status: "NOT_FOUND" }),
      ...over,
    });
  const runJob = async () => (await api().post("/jobs/billing.stock-compare/run").set("Authorization", admin).expect(200)).body.run as { status: string; summary: string | null; error: string | null };

  /** Cinco produtos com stock (A..E) e um serviço que não controla stock. */
  const catalog = async () => {
    const ids: Record<string, string> = {};
    for (const [sku, q] of [["A", 10], ["B", 5], ["C", 2], ["D", 0], ["E", 3]] as const) ids[sku] = await product(sku, q);
    ids.S = await product("S", 0, { tracksStock: false });
    return ids;
  };

  it("comparar agora com o simulado: o relatório, as diferenças (paginadas, pesquisa, tipo), a auditoria — e o stock fica igual", async () => {
    const ids = await catalog();
    const movementsBefore = await prisma().stockMovement.count();
    const r = (await compare()).body;
    expect(r).toMatchObject({
      provider: "simulado",
      status: "OK",
      trigger: "manual",
      requestedBy: { id: financeiroId, name: "Fátima Financeiro" },
      source: "programa simulado (com diferenças)",
      error: null,
      programItems: 5,
      comparedProducts: 5,
      differences: 3,
      byKind: { DIFFERENT: 1, ONLY_IN_CRM: 1, ONLY_IN_PROGRAM: 1, NOT_TRACKED: 0 },
    });
    expect(r.finishedAt).not.toBeNull();
    expect(r.programAsOf).not.toBeNull();

    const all = (await lines(r.id)).body;
    expect(all.items).toEqual([
      { id: expect.any(String), productId: ids.A, sku: "A", name: "Produto A", kind: "ONLY_IN_CRM", crmQuantity: 10, programQuantity: null, difference: -10 },
      { id: expect.any(String), productId: ids.B, sku: "B", name: "Produto B", kind: "DIFFERENT", crmQuantity: 5, programQuantity: 6, difference: 1 },
      { id: expect.any(String), productId: null, sku: "SIM-SO-NO-PROGRAMA", name: "Artigo só no programa (simulação)", kind: "ONLY_IN_PROGRAM", crmQuantity: null, programQuantity: 3, difference: 3 },
    ]);
    expect(all.nextCursor).toBeNull();
    const first = (await lines(r.id, { limit: 2 })).body;
    expect(first.items.map((l: { sku: string }) => l.sku)).toEqual(["A", "B"]);
    const second = (await lines(r.id, { limit: 2, cursor: first.nextCursor })).body;
    expect(second).toEqual({ items: [expect.objectContaining({ sku: "SIM-SO-NO-PROGRAMA" })], nextCursor: null });
    expect((await lines(r.id, { q: "sim" })).body.items.map((l: { sku: string }) => l.sku)).toEqual(["SIM-SO-NO-PROGRAMA"]);
    expect((await lines(r.id, { q: "produto b" })).body.items.map((l: { sku: string }) => l.sku)).toEqual(["B"]);
    expect((await lines(r.id, { kind: "ONLY_IN_CRM" })).body.items.map((l: { sku: string }) => l.sku)).toEqual(["A"]);
    await api().get(`/billing/stock/reconciliations/${r.id}/lines`).query({ kind: "OUTRO" }).set("Authorization", financeiro).expect(400);

    // Ver é para todos; comparar, só com a área «Faturação».
    expect((await api().get("/billing/stock/reconciliations").set("Authorization", comercial).expect(200)).body.items.map((x: { id: string }) => x.id)).toEqual([r.id]);
    expect((await api().get(`/billing/stock/reconciliations/${r.id}`).set("Authorization", comercial).expect(200)).body.differences).toBe(3);
    await lines(r.id, {}, comercial);
    await compare(comercial, 403);
    await api().get("/billing/stock/reconciliations/nao-existe").set("Authorization", financeiro).expect(404);
    await api().get("/billing/stock/reconciliations/nao-existe/lines").set("Authorization", financeiro).expect(404);

    const audit = await prisma().auditEvent.findMany({ where: { action: "billing.stock_compared" } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ targetType: "stock_reconciliation", targetId: r.id });
    // Nunca corrige: nenhum movimento novo, o stock como estava.
    expect(await prisma().stockMovement.count()).toBe(movementsBefore);
    expect(Number((await prisma().product.findUniqueOrThrow({ where: { id: ids.A } })).stockOnHand)).toBe(10);
  });

  it("igual ao CRM: sem diferenças; o histórico, mais recente primeiro", async () => {
    await catalog();
    const a = (await compare()).body;
    await settings({ simulationStock: "same" });
    const b = (await compare()).body;
    expect(b).toMatchObject({ status: "OK", differences: 0, comparedProducts: 5, programItems: 5, source: "programa simulado (igual ao CRM)" });
    expect((await lines(b.id)).body.items).toEqual([]);
    const list = (await api().get("/billing/stock/reconciliations").query({ limit: 1 }).set("Authorization", financeiro).expect(200)).body;
    expect(list.items.map((x: { id: string }) => x.id)).toEqual([b.id]);
    const next = (await api().get("/billing/stock/reconciliations").query({ limit: 1, cursor: list.nextCursor }).set("Authorization", financeiro).expect(200)).body;
    expect(next).toEqual({ items: [expect.objectContaining({ id: a.id, differences: 3 })], nextCursor: null });
  });

  it("módulos desligados e programa sem stock: recusado à mão, a tarefa não faz nada", async () => {
    await catalog();
    fakeProvider({});
    expect((await compare(financeiro, 400)).body.message).toBe("O programa de faturação (Falso) não dá o stock");
    expect(await runJob()).toMatchObject({ status: "SUCCESS", summary: "O programa de faturação (Falso) não dá o stock" });
    jest.restoreAllMocks();

    await setModule("compras", false);
    await setModule("stock", false);
    expect((await compare(financeiro, 409)).body.message).toBe("O módulo Stock está desligado: não há stock do CRM para comparar");
    expect(await runJob()).toMatchObject({ status: "SUCCESS", summary: "O módulo Stock está desligado" });
    expect(await prisma().stockReconciliation.count()).toBe(0);

    await setModule("faturacao", false);
    await api().get("/billing/stock/reconciliations").set("Authorization", financeiro).expect(404);
    await compare(financeiro, 404);
  });

  it("uma de cada vez: com uma a correr, a segunda é recusada; uma parada há muito passa a falhada", async () => {
    await catalog();
    const running = await prisma().stockReconciliation.create({ data: { provider: "simulado", trigger: "job", runningLock: "running" } });
    expect((await compare(financeiro, 409)).body.message).toBe("Já está a correr uma comparação do stock");
    expect(await runJob()).toMatchObject({ status: "SUCCESS", summary: "Já estava a correr uma comparação" });
    // A base de dados garante-o: nem duas a correr, nem um trinco fora de uma a correr.
    await expect(prisma().stockReconciliation.create({ data: { provider: "simulado", trigger: "job", runningLock: "running" } })).rejects.toThrow();
    await expect(prisma().stockReconciliation.create({ data: { provider: "simulado", trigger: "job", status: "OK", finishedAt: new Date() } })).resolves.toBeTruthy();
    await expect(prisma().stockReconciliation.create({ data: { provider: "simulado", trigger: "outro", status: "OK", finishedAt: new Date() } })).rejects.toThrow();
    await expect(prisma().stockReconciliation.update({ where: { id: running.id }, data: { status: "OK", finishedAt: new Date() } })).rejects.toThrow();

    await prisma().stockReconciliation.update({ where: { id: running.id }, data: { startedAt: new Date(Date.now() - 16 * 60_000) } });
    const r = (await compare()).body;
    expect(r.status).toBe("OK");
    expect(await prisma().stockReconciliation.findUniqueOrThrow({ where: { id: running.id } })).toMatchObject({
      status: "FAILED",
      runningLock: null,
      error: "Interrompida (o servidor parou a meio da comparação)",
    });
  });

  it("nunca compara um stock incompleto: falha, sem resposta, lista vazia ou com erros → relatório falhado, sem linhas; a tarefa falha", async () => {
    await catalog();
    fakeProvider({ readStock: async () => Promise.reject(new Error("Programa em baixo")) });
    const failed = (await compare()).body;
    expect(failed).toMatchObject({ status: "FAILED", error: "Programa em baixo", differences: 0, programItems: 0 });
    expect(failed.finishedAt).not.toBeNull();
    expect(await runJob()).toMatchObject({ status: "FAILED", error: "Programa em baixo" });
    expect(await prisma().stockReconciliation.findFirst({ where: { trigger: "job" } })).toMatchObject({ status: "FAILED", requestedById: null });

    jest.spyOn(app.get(StockReconciliationService) as unknown as { stockTimeoutMs(): number }, "stockTimeoutMs").mockReturnValue(50);
    fakeProvider({ readStock: () => new Promise(() => undefined) });
    expect((await compare()).body).toMatchObject({ status: "FAILED", error: "Sem resposta em 0.05 s" });

    fakeProvider({ readStock: async () => ({ items: [], asOf: null, source: "vazio" }) });
    expect((await compare()).body).toMatchObject({ status: "FAILED", error: "O programa não devolveu nenhum artigo: um stock vazio não se compara" });
    fakeProvider({ readStock: async () => ({ items: [{ sku: "A", quantity: 10 }, { sku: "", quantity: 1 }], asOf: null, source: "x" }) });
    expect((await compare()).body).toMatchObject({ status: "FAILED", error: "O stock do programa tem erros: artigo 2: falta a referência" });
    fakeProvider({ readStock: async () => ({ items: null, asOf: null, source: "x" }) as never });
    expect((await compare()).body).toMatchObject({ status: "FAILED", error: "O programa não devolveu uma lista de artigos" });
    expect(await prisma().stockReconciliationLine.count()).toBe(0);
    expect(await prisma().stockReconciliation.count({ where: { status: "RUNNING" } })).toBe(0);
  });

  it("o programa por ficheiros: lê o ficheiro mais recente da pasta do stock, sem o mover", async () => {
    const ids = await catalog();
    expect((await settings({ provider: "ficheiros", filesStockFolder: "entrada" }, 400)).body.message).toEqual(["As pastas de entrada e do stock têm de ser diferentes"]);
    expect((await settings({ provider: "ficheiros", filesStockFolder: "../stock" }, 400)).body.message).toEqual(["Pasta do stock: não pode ter «.» nem «..»"]);
    await settings({ provider: "ficheiros" });
    expect((await compare()).body).toMatchObject({ status: "FAILED", provider: "ficheiros", error: "Não há nenhum ficheiro do stock na pasta «stock»" });
    await stockFile("stock.csv", "﻿sku;quantity;description\r\na;10\r\nb;4,5\r\nc;2\r\nd;0\r\ne;3\r\nS;1\r\nNOVO;2;Artigo novo\r\nZERO;0\r\n");
    const r = (await compare()).body;
    expect(r).toMatchObject({ status: "OK", provider: "ficheiros", source: "ficheiro «stock.csv»", programItems: 8, comparedProducts: 5, differences: 3 });
    expect((await lines(r.id)).body.items.map((l: { sku: string; kind: string; difference: number; productId: string | null }) => [l.sku, l.kind, l.difference, l.productId])).toEqual([
      ["B", "DIFFERENT", -0.5, ids.B],
      ["NOVO", "ONLY_IN_PROGRAM", 2, null],
      ["S", "NOT_TRACKED", 1, ids.S],
    ]);
    expect(await fs.readdir(path.join(root, "stock"))).toEqual(["stock.csv"]);
    expect((await api().post("/billing/test").set("Authorization", financeiro).expect(200)).body.message).toMatch(/Stock: pasta «stock», último ficheiro «stock\.csv»\. Dívidas: pasta «dividas», ainda sem ficheiro\.$/);

    await stockFile("stock-2.csv", "sku;quantity\r\nA;10\r\nB;x\r\n");
    expect((await compare()).body).toMatchObject({ status: "FAILED", error: "O ficheiro do stock «stock-2.csv» tem erros: linha 3: a quantidade não é um número" });
    await stockFile("stock-3.csv", "sku;quantity\r\n");
    expect((await compare()).body).toMatchObject({ status: "FAILED", error: "O programa não devolveu nenhum artigo: um stock vazio não se compara" });
  });

  it("a tarefa agendada compara (sem ninguém), e ficam só os relatórios mais recentes", async () => {
    await catalog();
    const old = new Date(Date.now() - 100 * 864e5);
    for (let i = 0; i < KEEP_REPORTS; i++) {
      await prisma().stockReconciliation.create({
        data: { provider: "simulado", trigger: "job", status: "OK", startedAt: new Date(old.getTime() + i * 60_000), finishedAt: new Date(old.getTime() + i * 60_000) },
      });
    }
    const oldest = await prisma().stockReconciliation.findFirstOrThrow({ orderBy: { startedAt: "asc" } });
    await prisma().stockReconciliationLine.create({ data: { reconciliationId: oldest.id, sku: "X", kind: "ONLY_IN_PROGRAM", programQuantity: 1, difference: 1 } });

    expect(await runJob()).toMatchObject({ status: "SUCCESS", summary: "3 diferença(s); 5 produto(s) comparado(s)" });
    expect(await prisma().stockReconciliation.count()).toBe(KEEP_REPORTS);
    expect(await prisma().stockReconciliation.findUnique({ where: { id: oldest.id } })).toBeNull();
    expect(await prisma().stockReconciliationLine.count({ where: { reconciliationId: oldest.id } })).toBe(0);
    const latest = (await api().get("/billing/stock/reconciliations").query({ limit: 1 }).set("Authorization", financeiro).expect(200)).body.items[0];
    expect(latest).toMatchObject({ trigger: "job", requestedBy: null, status: "OK", differences: 3 });
  });
});
