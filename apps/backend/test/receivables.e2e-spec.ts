import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { BillingService } from "../src/billing/billing.service";
import { BillingProvider } from "../src/billing/billing-provider";
import { FieldRulesService } from "../src/field-rules/field-rules.service";
import { ReceivablesSyncService } from "../src/receivables/receivables-sync.service";
import { todayDay } from "../src/receivables/receivables.service";
import { addDays } from "../src/receivables/receivable-rules";

// Fase 9g (docs/plano-fase-9-extras.md): cobranças. As dívidas vêm do programa de faturação (que manda nos saldos);
// o CRM junta o cliente, o responsável, os contactos e as promessas, e cria as tarefas de cobrança.
describe("Cobranças (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let financeiro: string;
  let financeiroId: string;
  let comercial: string;
  let comercialId: string;
  let companyId: string;
  let root: string;
  const previousDir = process.env.BILLING_FILES_DIR;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    root = await fs.mkdtemp(path.join(os.tmpdir(), "opencrm-dividas-e2e-"));
    process.env.BILLING_FILES_DIR = root;
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    await app.get(FieldRulesService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR"));
    const fin = await createUser(prisma(), "FINANCEIRO", "Fátima Financeiro");
    financeiroId = fin.id;
    financeiro = await bearerFor(app, fin);
    const com = await createUser(prisma(), "COMERCIAL", "Carlos Comercial");
    comercialId = com.id;
    comercial = await bearerFor(app, com);
    await setModule("faturacao", true);
    await setModule("cobrancas", true);
    companyId = (await prisma().company.create({ data: { name: "Gráfica", taxId: "509999990", address: "Rua A", postalCode: "1000-001", city: "Lisboa", ownerId: comercialId } })).id;
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  afterAll(async () => {
    if (previousDir === undefined) delete process.env.BILLING_FILES_DIR;
    else process.env.BILLING_FILES_DIR = previousDir;
    // Não deixa calculados nem regras na base (a suite seguinte arranca com eles em memória).
    await resetDatabase(prisma());
    await app.get(FieldRulesService).reload();
    await app.close();
  });

  const setModule = (id: string, enabled: boolean) => api().patch(`/modules/${id}`).set("Authorization", admin).send({ enabled }).expect(200);
  const settings = (patch: Record<string, unknown>, status = 200) => api().patch("/extensions/faturacao/settings").set("Authorization", admin).send(patch).expect(status);
  const sync = (auth = financeiro, status = 200) => api().post("/receivables/syncs").set("Authorization", auth).expect(status);
  const list = (query: Record<string, string | number> = {}, auth = comercial) => api().get("/receivables").query(query).set("Authorization", auth).expect(200);
  const summary = async (query: Record<string, string> = {}) => (await api().get("/receivables/summary").query(query).set("Authorization", comercial).expect(200)).body;
  const one = async (id: string) => (await api().get(`/receivables/${id}`).set("Authorization", comercial).expect(200)).body;
  const byExternal = (externalId: string) => prisma().receivable.findFirstOrThrow({ where: { externalId } });
  const runJob = async (id: string) => (await api().post(`/jobs/${id}/run`).set("Authorization", admin).expect(200)).body.run as { status: string; summary: string | null; error: string | null };
  /** Uma fatura emitida pelo simulado (2 × 50 € + IVA = 123 €). */
  const invoice = async (company = companyId) => {
    const o = (await api().post("/orders").set("Authorization", admin).send({ companyId: company }).expect(201)).body as { id: string; code: string };
    await api().post(`/orders/${o.id}/lines`).set("Authorization", admin).send({ description: "Toner", quantity: 2, unitPrice: 50, vatRate: 23 }).expect(201);
    await api().post(`/orders/${o.id}/confirm`).set("Authorization", admin).expect(200);
    await api().post("/billing/requests").set("Authorization", financeiro).send({ orderId: o.id }).expect(201);
    await new Promise((r) => setTimeout(r, 100));
    await app.get(BillingService).deliver();
    return o;
  };
  const receivablesFile = async (name: string, content: string, ageMs = 60_000) => {
    await fs.mkdir(path.join(root, "dividas"), { recursive: true });
    const f = path.join(root, "dividas", name);
    await fs.writeFile(f, content, "utf8");
    const t = new Date(Date.now() - ageMs);
    await fs.utimes(f, t, t);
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
  /** Um dia como se escreve em português (31/12/2026). */
  const pt = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
  /** Um documento em aberto gravado diretamente (como a atualização o deixaria). */
  const debt = (externalId: string, dueDate: string, over: Record<string, unknown> = {}) =>
    prisma().receivable.create({ data: { provider: "simulado", externalId, documentNumber: `FT ${externalId}`, dueDate: new Date(`${dueDate}T00:00:00.000Z`), total: 50, openAmount: 50, companyId, assigneeId: financeiroId, ...over } });

  it("atualizar com o simulado: documentos, cliente pelo pedido de fatura, responsável, totais, listas; pagos e reabertos", async () => {
    const today = todayDay();
    const o1 = await invoice();
    await invoice();
    await invoice();
    await sync(comercial, 403);
    const first = (await sync()).body;
    expect(first).toMatchObject({ status: "OK", provider: "simulado", trigger: "manual", requestedBy: { id: financeiroId }, documents: 4, created: 4, settled: 0, reopened: 0, ignored: 0, error: null, source: "programa simulado (com dívidas)" });
    expect(await prisma().auditEvent.count({ where: { action: "receivables.synced" } })).toBe(1);

    const sim1 = await byExternal("sim-1");
    expect(sim1).toMatchObject({ documentNumber: "FT SIM/1", companyId, assigneeId: comercialId, status: "OPEN", customerTaxId: "509999990", reference: o1.code });
    expect(Number(sim1.total)).toBe(123);
    expect(sim1.billingRequestId).not.toBeNull();
    expect(Number((await byExternal("sim-3")).openAmount)).toBe(61.5);
    const old = await byExternal("sim-antiga");
    expect(old).toMatchObject({ companyId: null, contactId: null, assigneeId: null, customerName: "Cliente só no programa (simulação)" });

    // Vencidas: só o antigo (o de pronto pagamento vence hoje: ainda não está vencido).
    const overdue = (await list({ view: "overdue" })).body.items;
    expect(overdue).toHaveLength(1);
    expect(overdue[0]).toMatchObject({ externalId: "sim-antiga", overdue: true, daysOverdue: 30, dueDate: addDays(today, -30), company: null });
    const open = (await list()).body.items as Array<{ externalId: string; dueDate: string; overdue: boolean; order: { id: string } | null; assignee: { id: string } | null }>;
    expect(open.map((r) => r.externalId).slice(0, 2)).toEqual(["sim-antiga", "sim-2"]);
    expect(open.map((r) => r.externalId).sort()).toEqual(["sim-1", "sim-2", "sim-3", "sim-antiga"]);
    expect(open.find((r) => r.externalId === "sim-2")).toMatchObject({ dueDate: today, overdue: false });
    expect(open.find((r) => r.externalId === "sim-1")).toMatchObject({ order: { id: o1.id }, assignee: { id: comercialId } });
    // Pesquisa (número, cliente do programa, empresa do CRM), filtros e paginação.
    expect((await list({ q: "antiga" })).body.items.map((r: { externalId: string }) => r.externalId)).toEqual(["sim-antiga"]);
    expect((await list({ q: "grafica" })).body.items).toHaveLength(3);
    expect((await list({ q: "simulacao" })).body.items).toHaveLength(1);
    expect((await list({ unlinked: "true" })).body.items).toHaveLength(1);
    expect((await list({ companyId })).body.items).toHaveLength(3);
    expect((await list({ assigneeId: comercialId })).body.items).toHaveLength(3);
    const page1 = (await list({ limit: 3 })).body;
    const page2 = (await list({ limit: 3, cursor: page1.nextCursor })).body;
    expect([...page1.items, ...page2.items].map((r: { id: string }) => r.id).sort()).toEqual(open.map((r) => (r as unknown as { id: string }).id).sort());
    expect(page2.nextCursor).toBeNull();

    expect(await summary()).toEqual({ openAmount: 430.5, openCount: 4, overdueAmount: 123, overdueCount: 1, notDueAmount: 307.5, brokenPromises: 0 });
    expect(await summary({ companyId })).toMatchObject({ openAmount: 307.5, openCount: 3, overdueAmount: 0 });

    // Tudo pago: os quatro ficam pagos (saldo 0, «pago em»); voltam a aparecer: reabrem.
    await settings({ simulationReceivables: "paid" });
    expect((await sync()).body).toMatchObject({ status: "OK", documents: 0, created: 0, settled: 4, reopened: 0 });
    expect(await summary()).toMatchObject({ openAmount: 0, openCount: 0 });
    const settled = (await list({ view: "settled" })).body.items;
    expect(settled).toHaveLength(4);
    expect(settled[0]).toMatchObject({ status: "SETTLED", openAmount: 0, overdue: false, daysOverdue: 0 });
    expect(settled[0].settledAt).not.toBeNull();
    await settings({ simulationReceivables: "debts" });
    expect((await sync()).body).toMatchObject({ status: "OK", documents: 4, created: 0, settled: 0, reopened: 4 });
    expect(await byExternal("sim-1")).toMatchObject({ status: "OPEN", settledAt: null, assigneeId: comercialId });

    // O histórico das atualizações, mais recentes primeiro.
    const syncs = (await api().get("/receivables/syncs").query({ limit: 2 }).set("Authorization", comercial).expect(200)).body;
    expect(syncs.items.map((s: { reopened: number }) => s.reopened)).toEqual([4, 0]);
    expect(syncs.nextCursor).not.toBeNull();
  });

  it("programa por ficheiros: cliente pela encomenda e pelo NIF (único), ignorados, sem cliente; o que deixa de vir fica pago", async () => {
    expect((await settings({ provider: "ficheiros", filesReceivablesFolder: "stock" }, 400)).body.message).toEqual(["As pastas do stock e das dívidas têm de ser diferentes"]);
    expect((await settings({ provider: "ficheiros", filesReceivablesFolder: "/dividas" }, 400)).body.message).toEqual([
      "Pasta das dívidas: tem de ser uma subpasta da pasta da faturação, não um caminho completo",
    ]);
    await settings({ provider: "ficheiros" });
    expect((await sync()).body).toMatchObject({ status: "FAILED", error: "Não há nenhum ficheiro das dívidas na pasta «dividas»" });

    const other = await prisma().company.create({ data: { name: "Papelaria Central", ownerId: financeiroId } });
    const order = (await api().post("/orders").set("Authorization", admin).send({ companyId: other.id }).expect(201)).body as { code: string };
    await prisma().company.createMany({ data: [{ name: "Gémea A", taxId: "501111111" }, { name: "Gémea B", taxId: "PT 501 111 111" }] });
    await receivablesFile(
      "dividas-1.csv",
      [
        "externalId;number;issueDate;dueDate;total;openAmount;customerTaxId;customerName;reference",
        `f-1;FT A/1;01/11/2026;30/11/2026;100,00;100,00;;Papelaria;${order.code.toLowerCase()}`,
        "f-2;FT A/2;2026-11-01;2026-11-30;50;20,5;PT 509 999 990;Gráfica SJ;",
        "f-3;FT A/3;;2026-12-31;10;10;501111111;Gémea;",
        "f-4;NC A/1;;2026-12-31;10;-10;509999990;Gráfica;",
        "f-5;FT A/5;;2026-12-31;;7;;;",
      ].join("\n"),
      120_000,
    );
    const r = (await sync()).body;
    expect(r).toMatchObject({ status: "OK", provider: "ficheiros", documents: 4, created: 4, ignored: 1, source: "ficheiro «dividas-1.csv»" });
    expect(await byExternal("f-1")).toMatchObject({ companyId: other.id, assigneeId: financeiroId, billingRequestId: null, issueDate: new Date("2026-11-01") });
    expect(await byExternal("f-2")).toMatchObject({ companyId, assigneeId: comercialId, customerName: "Gráfica SJ" });
    expect(await byExternal("f-3")).toMatchObject({ companyId: null, assigneeId: null });
    expect(Number((await byExternal("f-5")).total)).toBe(7);
    expect(await prisma().receivable.count({ where: { externalId: "f-4" } })).toBe(0);

    // Um ficheiro mais recente: f-2 pago em parte, f-3 deixou de vir (pago); o NIF de f-5 dá agora o cliente.
    await receivablesFile("dividas-2.json", JSON.stringify({ asOf: "2026-12-26T06:00:00Z", items: [
      { externalId: "f-1", number: "FT A/1", dueDate: "2026-11-30", openAmount: 100 },
      { externalId: "f-2", number: "FT A/2", dueDate: "2026-11-30", openAmount: 5, total: 50 },
      { externalId: "f-5", number: "FT A/5", dueDate: "2026-12-31", openAmount: 7, customerTaxId: "509999990" },
    ] }));
    expect((await sync()).body).toMatchObject({ status: "OK", documents: 3, created: 0, settled: 1, source: "ficheiro «dividas-2.json»", programAsOf: "2026-12-26T06:00:00.000Z" });
    expect(await byExternal("f-3")).toMatchObject({ status: "SETTLED" });
    expect(Number((await byExternal("f-2")).openAmount)).toBe(5);
    // Os dados do programa mudam; o cliente que já tinha fica (f-1 continua da Papelaria, mesmo sem a referência).
    expect(await byExternal("f-1")).toMatchObject({ companyId: other.id, issueDate: null });
    expect(await byExternal("f-5")).toMatchObject({ companyId });

    // Um ficheiro com erros não se aplica pela metade.
    await receivablesFile("dividas-3.csv", "externalId;number;dueDate;openAmount\nf-1;FT A/1;2026-11-30;100\nf-2;;amanhã;5\n", 10_000);
    expect((await sync()).body).toMatchObject({ status: "FAILED", error: expect.stringContaining("linha 3: falta «number»") });
    expect(await prisma().receivable.count({ where: { status: "OPEN" } })).toBe(3);
  });

  it("nunca aplica uma lista incompleta: falha, sem resposta, erros → nada muda; a tarefa falha; uma de cada vez; sem o método ou o módulo", async () => {
    await debt("x-1", "2026-01-31", { provider: "falso" });
    fakeProvider({ readReceivables: async () => Promise.reject(new Error("Programa em baixo")) });
    expect((await sync()).body).toMatchObject({ status: "FAILED", error: "Programa em baixo", documents: 0 });
    expect(await runJob("billing.receivables-sync")).toMatchObject({ status: "FAILED", error: "Programa em baixo" });
    expect(await prisma().receivableSync.findFirst({ where: { trigger: "job" } })).toMatchObject({ status: "FAILED", requestedById: null });

    jest.spyOn(app.get(ReceivablesSyncService) as unknown as { timeoutMs(): number }, "timeoutMs").mockReturnValue(50);
    fakeProvider({ readReceivables: () => new Promise(() => undefined) });
    expect((await sync()).body).toMatchObject({ status: "FAILED", error: "Sem resposta em 0.05 s" });
    fakeProvider({ readReceivables: async () => ({ items: [{ externalId: "x-2", number: "FT 2", dueDate: "2026-12-31", openAmount: 1 }, { externalId: "x-2", number: "FT 2b", dueDate: "2026-12-31", openAmount: 1 }], asOf: null, source: "x" }) });
    expect((await sync()).body).toMatchObject({ status: "FAILED", error: "A lista do programa tem erros: documento 2: o id externo «x-2» aparece mais de uma vez" });
    fakeProvider({ readReceivables: async () => ({ items: null, asOf: null, source: "x" }) as never });
    expect((await sync()).body).toMatchObject({ status: "FAILED", error: "O programa não devolveu uma lista de documentos" });
    expect(await byExternal("x-1")).toMatchObject({ status: "OPEN" });
    expect(await prisma().receivable.count()).toBe(1);

    // Só os documentos do programa configurado contam: uma lista vazia do «falso» paga o x-1, não os de outro programa.
    await debt("s-1", "2026-01-31");
    fakeProvider({ readReceivables: async () => ({ items: [], asOf: null, source: "vazio" }) });
    expect((await sync()).body).toMatchObject({ status: "OK", documents: 0, settled: 1 });
    expect(await byExternal("x-1")).toMatchObject({ status: "SETTLED" });
    expect(await byExternal("s-1")).toMatchObject({ status: "OPEN" });

    // Uma de cada vez (o trinco na base de dados); uma parada há muito passa a falhada.
    const running = await prisma().receivableSync.create({ data: { provider: "falso", trigger: "job", runningLock: "running" } });
    expect((await sync(financeiro, 409)).body.message).toBe("Já está a correr uma atualização das dívidas");
    expect(await runJob("billing.receivables-sync")).toMatchObject({ status: "SUCCESS", summary: "Já estava a correr uma atualização" });
    await expect(prisma().receivableSync.create({ data: { provider: "falso", trigger: "job", status: "OK", runningLock: "running" } })).rejects.toThrow();
    await prisma().receivableSync.update({ where: { id: running.id }, data: { startedAt: new Date(Date.now() - 16 * 60_000) } });
    expect((await sync()).body.status).toBe("OK");
    expect(await prisma().receivableSync.findUniqueOrThrow({ where: { id: running.id } })).toMatchObject({ status: "FAILED", error: "Interrompida (o servidor parou a meio da atualização)" });

    // Sem o método: «Atualizar agora» recusa; a tarefa não tem trabalho.
    fakeProvider({});
    expect((await sync(financeiro, 400)).body.message).toBe("O programa de faturação (Falso) não dá as dívidas");
    expect(await runJob("billing.receivables-sync")).toMatchObject({ status: "SUCCESS", summary: "O programa de faturação (Falso) não dá as dívidas" });

    // Os CHECKs: em aberto com saldo, pago com «pago em»; promessa com data e valor.
    await expect(debt("c-1", "2026-01-31", { openAmount: 0 })).rejects.toThrow();
    await expect(debt("c-2", "2026-01-31", { status: "SETTLED" })).rejects.toThrow();
    await expect(debt(" ", "2026-01-31")).rejects.toThrow();
    const s1 = await byExternal("s-1");
    await expect(prisma().collectionEntry.create({ data: { receivableId: s1.id, kind: "PROMISE", openAmountAtEntry: 50 } })).rejects.toThrow();

    await setModule("cobrancas", false);
    await api().get("/receivables").set("Authorization", financeiro).expect(404);
    await sync(financeiro, 404);
    expect((await api().post("/jobs/billing.receivables-sync/run").set("Authorization", admin).expect(409)).body.message).toBe("O módulo «Cobranças» está desligado");
  });

  it("ficha: responsável, observações, ligar ao cliente; contactos e promessas (estados, timeline, apagar); permissões", async () => {
    const today = todayDay();
    const r = await debt("d-1", addDays(today, -10), { companyId: null, assigneeId: null, total: 100, openAmount: 100, customerName: "Cliente do programa" });
    const patch = (body: Record<string, unknown>, auth = financeiro, status = 200) => api().patch(`/receivables/${r.id}`).set("Authorization", auth).send(body).expect(status);
    const entry = (body: Record<string, unknown>, auth = financeiro, status = 201) => api().post(`/receivables/${r.id}/entries`).set("Authorization", auth).send(body).expect(status);

    await patch({ notes: "x" }, comercial, 403);
    await entry({ kind: "CONTACT", summary: "x" }, comercial, 403);
    expect((await patch({ assigneeId: "nao-existe" }, financeiro, 400)).body.message).toBe("O responsável escolhido não existe ou está desativado");
    expect((await patch({ companyId: "nao-existe" }, financeiro, 400)).body.message).toBe("A empresa escolhida não existe");
    const stranger = await prisma().contact.create({ data: { name: "Alguém", companyId: (await prisma().company.create({ data: { name: "Outra" } })).id } });
    expect((await patch({ companyId, contactId: stranger.id }, financeiro, 400)).body.message).toBe("O contacto é de outra empresa");
    const rita = await prisma().contact.create({ data: { name: "Rita", companyId } });
    const linked = (await patch({ companyId, contactId: rita.id, assigneeId: financeiroId, notes: "  liga de manhã  " })).body;
    expect(linked).toMatchObject({ company: { id: companyId }, contact: { id: rita.id }, assignee: { id: financeiroId }, notes: "liga de manhã", entries: [] });

    // Contacto: o resumo é obrigatório; não leva data nem valor.
    expect((await entry({ kind: "CONTACT" }, financeiro, 400)).body.message).toBe("Escreve o que se falou com o cliente");
    expect((await entry({ kind: "CONTACT", summary: "x", promisedDate: today }, financeiro, 400)).body.message).toBe("A data e o valor prometidos são só das promessas");
    expect((await entry({ kind: "OUTRO" }, financeiro, 400)).body.message).toEqual(["Indica se é um contacto ou uma promessa"]);
    await entry({ kind: "CONTACT", channel: "TELEFONE", summary: "Diz que a fatura não chegou" });
    // Promessa: data não antes de hoje, valor até ao que está em dívida (por omissão, tudo).
    expect((await entry({ kind: "PROMISE" }, financeiro, 400)).body.message).toBe("Indica o dia em que o cliente promete pagar");
    expect((await entry({ kind: "PROMISE", promisedDate: addDays(today, -1) }, financeiro, 400)).body.message).toBe("A data prometida não pode ser antes de hoje");
    expect((await entry({ kind: "PROMISE", promisedDate: today, promisedAmount: 100.01 }, financeiro, 400)).body.message).toMatch(/^O valor prometido não pode passar do que está em dívida \(100,00\s€\)$/);
    const withPromise = (await entry({ kind: "PROMISE", channel: "EMAIL", promisedDate: addDays(today, 3), summary: "Paga metade na sexta", promisedAmount: 40 })).body;
    expect(withPromise.promise).toEqual({ promisedDate: addDays(today, 3), promisedAmount: 40, openAmountAtEntry: 100, state: "PENDING" });
    expect(withPromise.entries.map((e: { kind: string; state: string | null; user: { id: string } }) => [e.kind, e.state, e.user.id])).toEqual([
      ["PROMISE", "PENDING", financeiroId],
      ["CONTACT", null, financeiroId],
    ]);
    expect(withPromise.lastContactAt).not.toBeNull();
    const full = (await entry({ kind: "PROMISE", promisedDate: today })).body;
    expect(full.entries[0]).toMatchObject({ promisedAmount: 100, state: "PENDING" });

    // Na timeline da empresa.
    const events = await prisma().timelineEvent.findMany({ where: { entityType: "COMPANY", entityId: companyId }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => [e.type, e.title, e.description])).toEqual([
      ["CALL", "Cobrança FT d-1", "Cobrança FT d-1 — contacto por telefone: Diz que a fatura não chegou"],
      ["EMAIL", "Cobrança FT d-1", `Cobrança FT d-1 — promessa de pagamento de 40,00\u00a0€ até ${pt(addDays(today, 3))}: Paga metade na sexta`],
      ["NOTE", "Cobrança FT d-1", `Cobrança FT d-1 — promessa de pagamento de 100,00\u00a0€ até ${pt(today)}`],
    ]);

    // Estados: a mais recente (100 € até hoje) falha amanhã; pagos 60 € a de 40 € fica cumprida, a de 100 € não.
    const latest = await prisma().collectionEntry.findFirstOrThrow({ where: { receivableId: r.id, promisedAmount: 100 } });
    await prisma().collectionEntry.update({ where: { id: latest.id }, data: { promisedDate: new Date(`${addDays(today, -1)}T00:00:00.000Z`) } });
    expect((await one(r.id)).promise).toMatchObject({ promisedAmount: 100, state: "BROKEN" });
    expect((await list({ promise: "broken" })).body.items.map((x: { id: string }) => x.id)).toEqual([r.id]);
    expect((await list({ promise: "pending" })).body.items).toEqual([]);
    expect(await summary()).toMatchObject({ brokenPromises: 1 });
    expect(await summary({ contactId: rita.id })).toMatchObject({ brokenPromises: 1, openAmount: 100 });
    await prisma().receivable.update({ where: { id: r.id }, data: { openAmount: 40 } });
    const after = await one(r.id);
    expect(after.entries.filter((e: { kind: string }) => e.kind === "PROMISE").map((e: { promisedAmount: number; state: string }) => [e.promisedAmount, e.state])).toEqual([
      [100, "BROKEN"],
      [40, "KEPT"],
    ]);

    // Apagar um registo (área «Cobranças», na auditoria); noutro documento, 404.
    const contact = after.entries.find((e: { kind: string }) => e.kind === "CONTACT");
    await api().delete(`/receivables/${r.id}/entries/${contact.id}`).set("Authorization", comercial).expect(403);
    const otherDebt = await debt("d-2", today);
    await api().delete(`/receivables/${otherDebt.id}/entries/${contact.id}`).set("Authorization", financeiro).expect(404);
    await api().delete(`/receivables/${r.id}/entries/${contact.id}`).set("Authorization", financeiro).expect(204);
    expect((await one(r.id)).entries).toHaveLength(2);
    expect(await prisma().auditEvent.count({ where: { action: "receivables.entry_deleted", targetId: r.id } })).toBe(1);

    // Pago: já não leva registos.
    await prisma().receivable.update({ where: { id: r.id }, data: { status: "SETTLED", openAmount: 0, settledAt: new Date() } });
    expect((await entry({ kind: "CONTACT", summary: "x" }, financeiro, 409)).body.message).toBe("O documento já está pago");
    expect((await one(r.id)).promise).toMatchObject({ state: "KEPT" });
    await api().get("/receivables/nao-existe").set("Authorization", comercial).expect(404);
  });

  it("automações: «Cobrar fatura vencida» (7 dias) e «Promessa de pagamento falhada», uma vez, ligadas ao cliente; só com o módulo", async () => {
    const today = todayDay();
    const late = await debt("a-1", addDays(today, -7), { openAmount: 80, total: 80 });
    await debt("a-2", addDays(today, -6));
    await debt("a-3", addDays(today, -40));
    const promised = await debt("a-4", addDays(today, 5), { assigneeId: null });
    const yesterday = new Date(`${addDays(today, -1)}T00:00:00.000Z`);
    await prisma().collectionEntry.create({ data: { receivableId: promised.id, kind: "PROMISE", promisedDate: yesterday, promisedAmount: 50, openAmountAtEntry: 50, userId: financeiroId } });
    // Não disparam: pago, ou pago o prometido (20 dos 50), ou uma promessa mais antiga substituída por uma nova.
    const paid = await debt("a-5", addDays(today, 5), { status: "SETTLED", openAmount: 0, settledAt: new Date() });
    await prisma().collectionEntry.create({ data: { receivableId: paid.id, kind: "PROMISE", promisedDate: yesterday, promisedAmount: 50, openAmountAtEntry: 50 } });
    const kept = await debt("a-6", addDays(today, 5), { openAmount: 30 });
    await prisma().collectionEntry.create({ data: { receivableId: kept.id, kind: "PROMISE", promisedDate: yesterday, promisedAmount: 20, openAmountAtEntry: 50 } });
    const renewed = await debt("a-7", addDays(today, 5));
    await prisma().collectionEntry.create({ data: { receivableId: renewed.id, kind: "PROMISE", promisedDate: yesterday, promisedAmount: 50, openAmountAtEntry: 50, createdAt: new Date(Date.now() - 86_400_000) } });
    await prisma().collectionEntry.create({ data: { receivableId: renewed.id, kind: "PROMISE", promisedDate: new Date(`${addDays(today, 3)}T00:00:00.000Z`), promisedAmount: 50, openAmountAtEntry: 50 } });

    // Falhada só a do a-4: a do a-6 foi cumprida (pagos os 20), a do a-7 foi substituída, o a-5 está pago.
    expect((await list({ promise: "broken" })).body.items.map((x: { id: string }) => x.id)).toEqual([promised.id]);
    expect((await list({ promise: "pending" })).body.items.map((x: { id: string }) => x.id)).toEqual([renewed.id]);
    expect(await summary()).toMatchObject({ brokenPromises: 1 });
    expect((await one(kept.id)).promise).toMatchObject({ state: "KEPT" });

    await setModule("cobrancas", false);
    await runJob("automations.scheduled");
    expect(await prisma().workItem.count()).toBe(0);
    await setModule("cobrancas", true);
    await runJob("automations.scheduled");
    await runJob("automations.scheduled");
    const tasks = await prisma().workItem.findMany({ orderBy: { title: "asc" } });
    expect(tasks.map((t) => [t.typeId, t.title.replace(/\u00a0/g, " "), t.companyId, t.assigneeId, t.priority])).toEqual([
      ["COBRANCA", `Cobrar FT a-1 (Gráfica): 80,00 €, vencida a ${pt(addDays(today, -7))}`, companyId, financeiroId, "NORMAL"],
      // Sem responsável da cobrança, o do cliente.
      ["COBRANCA", "Promessa falhada: FT a-4 (Gráfica), 50,00 € em dívida", companyId, comercialId, "ALTA"],
    ]);
    // A 6 dias ainda não; a 40 dias já passou a janela (31 dias depois do prazo).
    expect(await prisma().automationRun.count({ where: { entityType: "RECEIVABLE" } })).toBe(2);
    expect(late.status).toBe("OPEN");
  });

  it("campos configuráveis: as observações passam pelas regras; a atualização não (os dados são do programa); calculados nos novos", async () => {
    await api().put("/field-rules/RECEIVABLE/notes").set("Authorization", admin).send({ rules: { required: true, case: "SENTENCES" } }).expect(200);
    const field = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "RECEIVABLE", fieldLabel: "Sem notas", fieldType: "NUMBER", rules: { computeFormula: 'TAMANHO(SE_VAZIO({observacoes}; "sem notas"))' } }).expect(201)).body;
    await invoice();
    expect((await sync()).body).toMatchObject({ status: "OK", created: 2 });
    const sim1 = await byExternal("sim-1");
    expect(sim1.notes).toBeNull();
    const value = await prisma().customFieldValue.findUnique({ where: { customFieldId_entityId: { customFieldId: field.id, entityId: sim1.id } } });
    expect(value?.valueNumber).toBe(9);
    expect((await api().patch(`/receivables/${sim1.id}`).set("Authorization", financeiro).send({ notes: "liga já" }).expect(200)).body.notes).toBe("Liga já");
    expect((await prisma().customFieldValue.findUniqueOrThrow({ where: { customFieldId_entityId: { customFieldId: field.id, entityId: sim1.id } } })).valueNumber).toBe(7);
    await api().patch(`/receivables/${sim1.id}`).set("Authorization", financeiro).send({ notes: null }).expect(400);
    // A segunda atualização também não tropeça na regra.
    expect((await sync()).body).toMatchObject({ status: "OK", created: 0 });
  });
});
