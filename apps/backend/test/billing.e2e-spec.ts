import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { BillingService } from "../src/billing/billing.service";
import { BillingDocumentRequest } from "../src/billing/billing-provider";

// Fase 7a (docs/plano-fase-7-faturacao.md): pedidos de fatura ao programa de faturação, com a fila de saída e o
// programa simulado.
describe("Faturação: pedidos de fatura (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  const billing = () => app.get(BillingService);
  let admin: string;
  let financeiro: string;
  let financeiroId: string;
  let comercial: string;
  let companyId: string;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR"));
    const fin = await createUser(prisma(), "FINANCEIRO", "Fátima Financeiro");
    financeiroId = fin.id;
    financeiro = await bearerFor(app, fin);
    comercial = await bearerFor(app, await createUser(prisma(), "COMERCIAL"));
    await api().patch("/modules/faturacao").set("Authorization", admin).send({ enabled: true }).expect(200);
    companyId = (await prisma().company.create({ data: { name: "Gráfica", legalName: "Gráfica São João, Lda.", taxId: "509999990", address: "Rua A", postalCode: "1000-001", city: "Lisboa" } })).id;
  });

  afterAll(async () => {
    await app.close();
  });

  const simulation = (mode: string) => api().patch("/extensions/faturacao/settings").set("Authorization", admin).send({ simulation: mode }).expect(200);
  const confirmedOrder = async (confirm = true) => {
    const o = (await api().post("/orders").set("Authorization", admin).send({ companyId, customerReference: "PO-9" }).expect(201)).body as { id: string; code: string };
    await api().post(`/orders/${o.id}/lines`).set("Authorization", admin).send({ description: "Toner", quantity: 2, unitPrice: 50, vatRate: 23 }).expect(201);
    if (confirm) await api().post(`/orders/${o.id}/confirm`).set("Authorization", admin).expect(200);
    return o;
  };
  const ask = (orderId: string, auth = financeiro) => api().post("/billing/requests").set("Authorization", auth).send({ orderId });
  const forOrder = async (orderId: string) => (await api().get(`/billing/orders/${orderId}`).set("Authorization", comercial).expect(200)).body;
  /** O pedido acabou de ser feito: espera pelo envio imediato (em segundo plano) e corre a fila uma vez. */
  const drain = async () => {
    await new Promise((r) => setTimeout(r, 100));
    await billing().deliver();
  };
  /** Torna a próxima tentativa devida já (em vez de esperar o recuo). */
  const due = (orderId: string) => prisma().billingRequest.update({ where: { orderId }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
  const notes = async (orderId: string) =>
    (await prisma().timelineEvent.findMany({ where: { entityType: "ORDER", entityId: orderId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((e) => e.description);

  it("pedir: só com a área «Faturação», encomenda confirmada, uma vez; emite com o simulado (número, ligação, timeline, auditoria)", async () => {
    const draft = await confirmedOrder(false);
    expect((await ask(draft.id).expect(409)).body.message).toBe("Só se pede a fatura de uma encomenda confirmada, enviada ou entregue");
    const o = await confirmedOrder();
    await ask(o.id, comercial).expect(403);
    await ask("nao-existe").expect(404);
    expect(await forOrder(o.id)).toEqual({});

    const created = (await ask(o.id).expect(201)).body;
    expect(created).toMatchObject({ order: { id: o.id, code: o.code, customer: "Gráfica" }, provider: "simulado", total: 123, customerTaxId: "509999990", requestedBy: { id: financeiroId } });
    await drain();
    const issued = await forOrder(o.id);
    expect(issued).toMatchObject({ status: "ISSUED", documentNumber: "FT SIM/1", externalId: "sim-1", attempts: 0, lastError: null });
    expect(Date.now() - new Date(issued.issuedAt).getTime()).toBeLessThan(60_000);

    expect((await ask(o.id).expect(409)).body.message).toBe("Já foi pedida a fatura desta encomenda");
    expect(await prisma().externalLink.findMany({ where: { entityType: "order", entityId: o.id }, select: { provider: true, externalId: true } })).toEqual([{ provider: "billing:simulado", externalId: "FT SIM/1" }]);
    const n = await notes(o.id);
    expect(n).toContain("Fatura pedida ao programa de faturação (Simulado)");
    expect(n).toContain("Fatura FT SIM/1 emitida no programa de faturação");
    expect(await prisma().auditEvent.count({ where: { action: "billing.requested", actorId: financeiroId } })).toBe(1);

    // O pedido levou a fotografia da encomenda: mudar a empresa depois não muda o que foi pedido.
    await prisma().company.update({ where: { id: companyId }, data: { legalName: "Outro nome" } });
    const payload = (await prisma().billingRequest.findUniqueOrThrow({ where: { orderId: o.id } })).payload as { customer: { name: string }; reference: string; lines: unknown[] };
    expect(payload).toMatchObject({ reference: o.code, customer: { name: "Gráfica São João, Lda." } });
    expect(payload.lines).toHaveLength(1);
  });

  it("recusas: repetem com recuo até à quarentena; «tentar de novo» volta à fila", async () => {
    await simulation("reject");
    const o = await confirmedOrder();
    await ask(o.id).expect(201);
    await drain();
    let r = await prisma().billingRequest.findUniqueOrThrow({ where: { orderId: o.id } });
    expect(r).toMatchObject({ status: "PENDING", attempts: 1, lastError: "O programa de faturação recusou o documento (simulação)" });
    // Recuo de 1 min: a passagem seguinte não lhe toca.
    expect(r.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 50_000);
    await billing().deliver();
    expect((await prisma().billingRequest.findUniqueOrThrow({ where: { orderId: o.id } })).attempts).toBe(1);
    for (let i = 2; i <= 5; i++) {
      await due(o.id);
      await billing().deliver();
    }
    r = await prisma().billingRequest.findUniqueOrThrow({ where: { orderId: o.id } });
    expect(r).toMatchObject({ status: "FAILED", attempts: 5 });
    const failed = (await api().get("/billing/requests").query({ status: "FAILED" }).set("Authorization", comercial).expect(200)).body.items;
    expect(failed.map((x: { order: { id: string } }) => x.order.id)).toEqual([o.id]);

    await api().post(`/billing/requests/${r.id}/retry`).set("Authorization", comercial).expect(403);
    await simulation("issue");
    const retried = (await api().post(`/billing/requests/${r.id}/retry`).set("Authorization", financeiro).expect(200)).body;
    expect(retried).toMatchObject({ status: "PENDING", attempts: 0 });
    expect((await api().post(`/billing/requests/${r.id}/retry`).set("Authorization", financeiro).expect(409)).body.message).toMatch(/só se repete um em quarentena/);
    await drain();
    expect(await forOrder(o.id)).toMatchObject({ status: "ISSUED", documentNumber: "FT SIM/1" });
    expect(await prisma().auditEvent.count({ where: { action: "billing.retried" } })).toBe(1);
  });

  it("sem resposta: resultado incerto, confirmado sem reenviar (uma só fatura)", async () => {
    await simulation("no-response");
    const o = await confirmedOrder();
    await ask(o.id).expect(201);
    await drain();
    expect(await forOrder(o.id)).toMatchObject({ status: "UNKNOWN", lastError: "Resultado incerto: Sem resposta do programa de faturação (simulação)" });
    await due(o.id);
    await billing().deliver();
    expect(await forOrder(o.id)).toMatchObject({ status: "ISSUED", documentNumber: "FT SIM/1" });
    const state = (await app.get(ModulesService).getState("faturacao")).simulated as { counter: number };
    expect(state.counter).toBe(1);
  });

  it("incerto que o programa não tem: volta a enviar com a mesma chave; a meio do envio há muito: confirma", async () => {
    const o = await confirmedOrder();
    await app.get(ModulesService).setOptions("faturacao", { simulation: "reject" });
    await ask(o.id).expect(201);
    await drain();
    await app.get(ModulesService).setOptions("faturacao", { simulation: "issue" });
    // Incerto, e o programa não o tem: volta a «por enviar» e envia.
    await prisma().billingRequest.update({ where: { orderId: o.id }, data: { status: "UNKNOWN", nextAttemptAt: new Date(Date.now() - 1000) } });
    await billing().deliver();
    expect((await prisma().billingRequest.findUniqueOrThrow({ where: { orderId: o.id } })).status).toBe("PENDING");
    await billing().deliver();
    expect(await forOrder(o.id)).toMatchObject({ status: "ISSUED", documentNumber: "FT SIM/1" });

    // «A enviar» há mais de 10 min (o backend parou a meio): confirma, não reenvia.
    const o2 = await confirmedOrder();
    await app.get(ModulesService).setOptions("faturacao", { simulation: "no-response" });
    await ask(o2.id).expect(201);
    await drain();
    await prisma().billingRequest.update({ where: { orderId: o2.id }, data: { status: "SENDING", updatedAt: new Date(Date.now() - 11 * 60_000), nextAttemptAt: new Date(Date.now() + 3600_000) } });
    await billing().deliver();
    expect(await forOrder(o2.id)).toMatchObject({ status: "ISSUED", documentNumber: "FT SIM/2" });
    expect(((await app.get(ModulesService).getState("faturacao")).simulated as { counter: number }).counter).toBe(2);
  });

  it("aceita e confirma depois; webhook order.invoiced", async () => {
    const sub = (await api().post("/webhooks/subscriptions").set("Authorization", admin).send({ name: "loja", url: "http://127.0.0.1:9/hook", events: ["order.invoiced"] }).expect(201)).body;
    await simulation("async");
    const o = await confirmedOrder();
    await ask(o.id).expect(201);
    await drain();
    expect(await forOrder(o.id)).toMatchObject({ status: "WAITING", documentNumber: null });
    await due(o.id);
    await billing().deliver();
    expect(await forOrder(o.id)).toMatchObject({ status: "ISSUED", documentNumber: "FT SIM/1" });

    let deliveries: Array<{ payload: unknown }> = [];
    for (let i = 0; i < 50 && deliveries.length === 0; i++) {
      deliveries = await prisma().webhookDelivery.findMany({ where: { subscriptionId: sub.id } });
      if (!deliveries.length) await new Promise((r) => setTimeout(r, 100));
    }
    expect(deliveries).toHaveLength(1);
    expect((deliveries[0].payload as { type: string; data: unknown }).data).toMatchObject({ order_id: o.id, code: o.code, document_number: "FT SIM/1", external_id: "sim-1", provider: "simulado", total: 123 });
    // As primeiras tentativas (para um endereço que recusa) acabam antes do teste seguinte limpar a base.
    for (let i = 0; i < 100; i++) {
      const busy = await prisma().webhookDelivery.count({ where: { subscriptionId: sub.id, OR: [{ attempts: 0 }, { lockedUntil: { not: null } }] } });
      if (busy === 0) break;
      await new Promise((r) => setTimeout(r, 100));
    }
  });

  it("concorrência: várias passagens da fila ao mesmo tempo (também entre processos) enviam cada pedido uma vez", async () => {
    const orders = [await confirmedOrder(), await confirmedOrder(), await confirmedOrder()];
    await app.get(ModulesService).setOptions("faturacao", { simulation: "issue" });
    // Cada pedido dispara já um envio em segundo plano; mais três passagens ao mesmo tempo, por cima.
    for (const o of orders) await ask(o.id).expect(201);
    // Passagens diretas (sem a junção do processo): a reserva com SKIP LOCKED na base é que impede o envio duplo.
    const once = (billing() as unknown as { deliverOnce(): Promise<unknown> }).deliverOnce.bind(billing());
    await Promise.all([once(), once(), once(), billing().deliver()]);
    await new Promise((r) => setTimeout(r, 200));
    const rows = await prisma().billingRequest.findMany({ orderBy: { documentNumber: "asc" } });
    expect(rows.map((r) => r.status)).toEqual(["ISSUED", "ISSUED", "ISSUED"]);
    expect(rows.map((r) => r.documentNumber).sort()).toEqual(["FT SIM/1", "FT SIM/2", "FT SIM/3"]);
    expect(((await app.get(ModulesService).getState("faturacao")).simulated as { counter: number }).counter).toBe(3);
  });

  it("programa simulado: emissões ao mesmo tempo nunca repetem o número nem perdem aceites (estado mudado com a linha trancada)", async () => {
    const provider = () => billing().configuredProvider();
    const send = (key: string) => provider().sendDocument({ idempotencyKey: key } as BillingDocumentRequest);
    const keys = Array.from({ length: 12 }, (_, i) => `k${i}`);
    // Cada chave duas vezes, tudo ao mesmo tempo: 12 números diferentes e a mesma chave com o mesmo número.
    const issued = await Promise.all([...keys, ...keys].map((k) => send(k)));
    const numbers = issued.map((r) => (r as { number: string }).number);
    expect([...new Set(numbers)].sort((a, b) => Number(a.split("/")[1]) - Number(b.split("/")[1]))).toEqual(keys.map((_, i) => `FT SIM/${i + 1}`));
    keys.forEach((_, i) => expect(numbers[i]).toBe(numbers[i + keys.length]));
    // «Aceita e confirma depois»: os aceites ao mesmo tempo ficam todos guardados e depois têm números diferentes.
    await simulation("async");
    const later = Array.from({ length: 8 }, (_, i) => `a${i}`);
    expect(await Promise.all(later.map((k) => send(k)))).toEqual(later.map(() => ({ status: "ACCEPTED" })));
    const checked = await Promise.all(later.map((k) => provider().checkDocument(k)));
    expect(new Set(checked.map((c) => (c as { number: string }).number)).size).toBe(8);
    expect(((await app.get(ModulesService).getState("faturacao")).simulated as { counter: number }).counter).toBe(20);
    // Sem a fila do processo (como entre processos): é o trinco da linha que impede que uma mudança se perca.
    const modules = app.get(ModulesService);
    const locked = (modules as unknown as { updateStateLocked(id: string, change: (s: Record<string, unknown>) => Record<string, unknown>): Promise<void> }).updateStateLocked.bind(modules);
    await Promise.all(Array.from({ length: 6 }, () => locked("faturacao", (s) => ({ bumps: Number(s.bumps ?? 0) + 1 }))));
    expect(await modules.getState("faturacao")).toMatchObject({ bumps: 6, simulated: { counter: 20 } });
  });

  it("módulo desligado: 404 e a fila não corre; testar a ligação; a tarefa agendada existe", async () => {
    const tested = (await api().post("/billing/test").set("Authorization", financeiro).expect(200)).body;
    expect(tested).toEqual({ provider: "Simulado", ok: true, message: "Programa simulado: não há ligação a testar." });
    await api().post("/billing/test").set("Authorization", comercial).expect(403);
    const run = (await api().post("/jobs/billing.deliver/run").set("Authorization", admin).expect(200)).body.run;
    expect(run).toMatchObject({ status: "SUCCESS", summary: "Nada a enviar" });

    const o = await confirmedOrder();
    await api().patch("/modules/faturacao").set("Authorization", admin).send({ enabled: false }).expect(200);
    await api().get(`/billing/orders/${o.id}`).set("Authorization", admin).expect(404);
    await ask(o.id).expect(404);
    expect(await billing().deliver()).toEqual({ summary: "Módulo desligado", idle: true });
    expect((await api().post("/jobs/billing.deliver/run").set("Authorization", admin).expect(409)).body.message).toBe("O módulo «Faturação» está desligado");
  });

  it("cliente sem NIF: pede na mesma, com aviso na timeline", async () => {
    await prisma().company.update({ where: { id: companyId }, data: { taxId: null } });
    const o = await confirmedOrder();
    expect((await ask(o.id).expect(201)).body.customerTaxId).toBeNull();
    expect(await notes(o.id)).toContain("Fatura pedida ao programa de faturação (Simulado) — cliente sem NIF");
  });
});
