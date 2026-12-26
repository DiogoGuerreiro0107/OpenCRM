import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { BillingService } from "../src/billing/billing.service";

// Fase 7b (docs/plano-fase-7-faturacao.md, docs/faturacao-ficheiros.md): o programa de faturação por ficheiros, com
// uma pasta temporária como a pasta da faturação.
describe("Faturação: programa por ficheiros (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  const billing = () => app.get(BillingService);
  let admin: string;
  let financeiro: string;
  let companyId: string;
  let root: string;
  const previousDir = process.env.BILLING_FILES_DIR;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "opencrm-fat-e2e-"));
    process.env.BILLING_FILES_DIR = root;
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR"));
    financeiro = await bearerFor(app, await createUser(prisma(), "FINANCEIRO", "Fátima Financeiro"));
    await api().patch("/modules/faturacao").set("Authorization", admin).send({ enabled: true }).expect(200);
    await settings({ provider: "ficheiros" });
    companyId = (await prisma().company.create({ data: { name: "Gráfica", legalName: "Gráfica São João, Lda.", taxId: "509999990" } })).id;
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  afterAll(async () => {
    if (previousDir === undefined) delete process.env.BILLING_FILES_DIR;
    else process.env.BILLING_FILES_DIR = previousDir;
    await app.close();
  });

  function settings(patch: Record<string, unknown>, status = 200) {
    return api().patch("/extensions/faturacao/settings").set("Authorization", admin).send(patch).expect(status);
  }
  const confirmedOrder = async () => {
    const o = (await api().post("/orders").set("Authorization", admin).send({ companyId }).expect(201)).body as { id: string; code: string };
    await api().post(`/orders/${o.id}/lines`).set("Authorization", admin).send({ description: "Toner; preto", quantity: 2, unitPrice: 50, vatRate: 23 }).expect(201);
    await api().post(`/orders/${o.id}/confirm`).set("Authorization", admin).expect(200);
    return o;
  };
  const ask = (orderId: string) => api().post("/billing/requests").set("Authorization", financeiro).send({ orderId }).expect(201);
  const row = (orderId: string) => prisma().billingRequest.findUniqueOrThrow({ where: { orderId } });
  const drain = async () => {
    await new Promise((r) => setTimeout(r, 100));
    await billing().deliver();
  };
  /** A próxima confirmação devida já e uma passagem da fila. */
  const pass = async (orderId: string) => {
    await prisma().billingRequest.update({ where: { orderId }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    await billing().deliver();
  };
  const ls = async (...rel: string[]) => (await fs.readdir(path.join(root, ...rel))).sort();
  const confirm = async (name: string, content: string) => {
    const f = path.join(root, "entrada", name);
    await fs.writeFile(f, content, "utf8");
    const old = new Date(Date.now() - 60_000);
    await fs.utimes(f, old, old);
  };

  it("definições: as pastas ficam dentro da pasta da faturação; testar a ligação", async () => {
    expect((await settings({ filesExportFolder: "../fora" }, 400)).body.message).toEqual(["Pasta de saída: não pode ter «.» nem «..»"]);
    expect((await settings({ filesImportFolder: "saida" }, 400)).body.message).toEqual(["As pastas de saída e de entrada têm de ser diferentes"]);
    expect((await settings({ filesExportFolder: "C:\\Windows" }, 400)).body.message[0]).toMatch(/não um caminho completo/);
    const saved = (await settings({ filesExportFolder: "para-faturar", filesImportFolder: "faturado", filesFormat: "csv" })).body;
    expect(saved.values).toMatchObject({ provider: "ficheiros", filesExportFolder: "para-faturar", filesImportFolder: "faturado", filesFormat: "csv" });
    // Mudar outra definição não esbarra nas pastas válidas que já lá estão.
    await settings({ simulation: "reject" });

    const tested = (await api().post("/billing/test").set("Authorization", financeiro).expect(200)).body;
    expect(tested).toEqual({
      provider: "Ficheiros (pasta partilhada)",
      ok: true,
      message:
        "Pastas prontas: saída «para-faturar», entrada «faturado», formato CSV. Por levar pelo programa: 0; confirmações por ler: 0; com erro: 0. " +
        "Stock: pasta «stock», ainda sem ficheiro. Dívidas: pasta «dividas», ainda sem ficheiro.",
    });
    expect(await ls()).toEqual([".opencrm", "dividas", "faturado", "para-faturar", "stock"]);
    delete process.env.BILLING_FILES_DIR;
    expect((await api().post("/billing/test").set("Authorization", financeiro).expect(200)).body).toEqual({
      provider: "Ficheiros (pasta partilhada)",
      ok: false,
      message: "A pasta da faturação não está definida (variável BILLING_FILES_DIR no servidor)",
    });
  });

  it("pedir → ficheiro na saída → à espera do número → confirmação na entrada → emitida", async () => {
    const o = await confirmedOrder();
    const created = (await ask(o.id)).body as { id: string };
    await drain();
    const r = await row(o.id);
    expect(r).toMatchObject({ provider: "ficheiros", status: "WAITING", documentNumber: null });
    const name = `${o.code}_${r.idempotencyKey}.json`;
    expect(await ls("saida")).toEqual([name]);
    const exported = JSON.parse(await fs.readFile(path.join(root, "saida", name), "utf8"));
    expect(exported).toMatchObject({ formatVersion: 1, kind: "INVOICE", idempotencyKey: r.idempotencyKey, reference: o.code, customer: { name: "Gráfica São João, Lda.", taxId: "509999990" }, totals: { total: 123 } });
    expect(exported).toEqual({ formatVersion: 1, createdAt: exported.createdAt, ...(r.payload as object) });

    // Ainda sem confirmação: continua à espera e não volta a escrever.
    await fs.unlink(path.join(root, "saida", name)); // o programa levou-o
    await pass(o.id);
    expect(await row(o.id)).toMatchObject({ status: "WAITING" });
    expect(await ls("saida")).toEqual([]);

    await confirm("resposta.csv", `key;number;externalId;issuedAt\r\n${r.idempotencyKey};FT A/2026/15;wt-15;2026-11-30T12:00:00Z\r\n`);
    await pass(o.id);
    const issued = (await api().get(`/billing/requests/${created.id}`).set("Authorization", financeiro).expect(200)).body;
    expect(issued).toMatchObject({ status: "ISSUED", documentNumber: "FT A/2026/15", externalId: "wt-15", issuedAt: "2026-11-30T12:00:00.000Z", lastError: null });
    expect(await ls("entrada", "processados")).toEqual(["resposta.csv"]);
    expect(await prisma().externalLink.findMany({ where: { entityType: "order", entityId: o.id }, select: { provider: true, externalId: true } })).toEqual([
      { provider: "billing:ficheiros", externalId: "FT A/2026/15" },
    ]);
    const notes = (await prisma().timelineEvent.findMany({ where: { entityType: "ORDER", entityId: o.id } })).map((e) => e.description);
    expect(notes).toContain("Fatura pedida ao programa de faturação (Ficheiros (pasta partilhada))");
    expect(notes).toContain("Fatura FT A/2026/15 emitida no programa de faturação");
  });

  it("recusa por ficheiro: conta como recusa, volta a exportar com a mesma chave e depois emite", async () => {
    await settings({ filesFormat: "csv" });
    const o = await confirmedOrder();
    await ask(o.id);
    await drain();
    const r = await row(o.id);
    const name = `${o.code}_${r.idempotencyKey}.csv`;
    expect(await ls("saida")).toEqual([name]);
    expect(await fs.readFile(path.join(root, "saida", name), "utf8")).toContain(`${r.idempotencyKey};${o.code};;Gráfica São João, Lda.;509999990;`);
    expect(await fs.readFile(path.join(root, "saida", name), "utf8")).toContain(';"Toner; preto";');
    await fs.unlink(path.join(root, "saida", name));

    await confirm("recusa.json", JSON.stringify({ key: r.idempotencyKey, error: "Artigo sem código no programa" }));
    await pass(o.id);
    const rejected = await row(o.id);
    expect(rejected).toMatchObject({ status: "PENDING", attempts: 1, lastError: "Artigo sem código no programa" });
    expect(rejected.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 50_000);

    await pass(o.id);
    expect(await row(o.id)).toMatchObject({ status: "WAITING", attempts: 1 });
    expect(await ls("saida")).toEqual([name]); // saiu outra vez, com a mesma chave

    await confirm("ok.json", JSON.stringify([{ key: r.idempotencyKey, number: "FT A/2026/16" }]));
    await pass(o.id);
    expect(await row(o.id)).toMatchObject({ status: "ISSUED", documentNumber: "FT A/2026/16", externalId: "FT A/2026/16", lastError: null });
    expect(await ls("entrada", "processados")).toEqual(["ok.json", "recusa.json"]);
  });

  it("confirmação estragada: vai para com-erro e o pedido continua à espera", async () => {
    const o = await confirmedOrder();
    await ask(o.id);
    await drain();
    await confirm("lixo.json", "{ isto não é json");
    await pass(o.id);
    expect(await row(o.id)).toMatchObject({ status: "WAITING" });
    expect(await ls("entrada", "com-erro")).toEqual(["lixo.json", "lixo.json.motivo.txt"]);
    expect((await api().post("/billing/test").set("Authorization", financeiro).expect(200)).body.message).toMatch(/com erro: 1\. Stock: /);
  });

  it("pasta da faturação por definir: o envio conta como recusa, com o motivo à vista, e nada sai", async () => {
    delete process.env.BILLING_FILES_DIR;
    const o = await confirmedOrder();
    await ask(o.id);
    await drain();
    expect(await row(o.id)).toMatchObject({ status: "PENDING", attempts: 1, lastError: "A pasta da faturação não está definida (variável BILLING_FILES_DIR no servidor)" });
    expect(await ls()).toEqual([]);
    // Corrigida a configuração, sai na tentativa seguinte.
    process.env.BILLING_FILES_DIR = root;
    await pass(o.id);
    expect(await row(o.id)).toMatchObject({ status: "WAITING" });
    expect(await ls("saida")).toHaveLength(1);
  });
});
