import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { BillingService } from "../src/billing/billing.service";
import { BillingDocumentRequest } from "../src/billing/billing-provider";

// Fase 9j1 (docs/plano-fase-9-extras.md): devoluções de clientes, a entrada no stock e a nota de crédito.
describe("Devoluções de clientes (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  const billing = () => app.get(BillingService);
  let admin: string;
  let backoffice: string;
  let backofficeId: string;
  let comercial: string;
  let tecnico: string;
  let financeiro: string;
  let companyId: string;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR"));
    const bo = await createUser(prisma(), "BACKOFFICE", "Bruno Backoffice");
    backofficeId = bo.id;
    backoffice = await bearerFor(app, bo);
    comercial = await bearerFor(app, await createUser(prisma(), "COMERCIAL", "Carla Comercial"));
    tecnico = await bearerFor(app, await createUser(prisma(), "TECNICO"));
    financeiro = await bearerFor(app, await createUser(prisma(), "FINANCEIRO", "Fátima Financeiro"));
    await setModule("devolucoes", true);
    companyId = (await prisma().company.create({ data: { name: "Gráfica São João", legalName: "Gráfica São João, Lda.", taxId: "509999990" } })).id;
  });

  afterAll(async () => {
    await app.close();
  });

  type Line = { id: string; productId: string | null; description: string; shippedQuantity: number; returnedQuantity: number; reservedQuantity: number; waitingQuantity: number };
  type Ret = { id: string; code: string; status: string; lines: Array<{ id: string; orderLineId: string; quantity: number; restock: boolean | null }>; credit: { status: string; documentNumber: string | null } | null };

  const setModule = (id: string, enabled: boolean) => api().patch(`/modules/${id}`).set("Authorization", admin).send({ enabled }).expect(200);
  const newProduct = async (stock: number, name = "Toner preto") => {
    const p = (await api().post("/products").set("Authorization", admin).send({ sku: `p-${Math.random().toString(36).slice(2, 8)}`, name, salePrice: 45.9, vatRate: 23, tracksStock: true }).expect(201)).body as { id: string };
    if (stock > 0) await api().post("/stock/movements").set("Authorization", admin).send({ productId: p.id, type: "INITIAL", quantity: stock }).expect(201);
    return p.id;
  };
  const stockOf = async (id: string) => Number((await prisma().product.findUniqueOrThrow({ where: { id } })).stockOnHand);
  const order = async (lines: Array<[string, number] | "portes">, confirm = true) => {
    const o = (await api().post("/orders").set("Authorization", comercial).send({ companyId, customerReference: "PO-9" }).expect(201)).body as { id: string; code: string };
    for (const line of lines) {
      const body = line === "portes" ? { description: "Portes", quantity: 1, unitPrice: 5, vatRate: 23 } : { productId: line[0], quantity: line[1] };
      await api().post(`/orders/${o.id}/lines`).set("Authorization", comercial).send(body).expect(201);
    }
    if (confirm) await api().post(`/orders/${o.id}/confirm`).set("Authorization", comercial).expect(200);
    return o;
  };
  const linesOf = async (orderId: string) => (await api().get(`/orders/${orderId}`).set("Authorization", comercial).expect(200)).body.lines as Line[];
  const ship = (orderId: string, body: Record<string, unknown> = {}) => api().post(`/orders/${orderId}/ship`).set("Authorization", admin).send({ allowShortage: true, ...body }).expect(200);
  const create = (orderId: string, lines: Array<{ orderLineId: string; quantity: number }>, auth = backoffice, reason = "Toner com defeito") =>
    api().post("/returns").set("Authorization", auth).send({ orderId, reason, lines });
  const get = async (id: string) => (await api().get(`/returns/${id}`).set("Authorization", tecnico).expect(200)).body as Ret;
  const notes = async (entityType: "ORDER" | "CUSTOMER_RETURN", entityId: string) =>
    (await prisma().timelineEvent.findMany({ where: { entityType, entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((e) => e.description);
  const list = async (query: Record<string, unknown>) => ((await api().get("/returns").query(query).set("Authorization", tecnico).expect(200)).body.items as Array<{ code: string }>).map((r) => r.code);
  const drain = async () => {
    await new Promise((r) => setTimeout(r, 100));
    await billing().deliver();
  };
  const settings = (patch: Record<string, unknown>) => api().patch("/extensions/faturacao/settings").set("Authorization", admin).send(patch).expect(200);
  const webhookPayloads = async (subscriptionId: string) => {
    let deliveries: Array<{ payload: unknown }> = [];
    for (let i = 0; i < 50 && deliveries.length === 0; i++) {
      deliveries = await prisma().webhookDelivery.findMany({ where: { subscriptionId } });
      if (!deliveries.length) await new Promise((r) => setTimeout(r, 100));
    }
    // As primeiras tentativas (para um endereço que recusa) acabam antes do teste seguinte limpar a base.
    for (let i = 0; i < 100; i++) {
      const busy = await prisma().webhookDelivery.count({ where: { subscriptionId, OR: [{ attempts: 0 }, { lockedUntil: { not: null } }] } });
      if (busy === 0) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    return deliveries.map((d) => d.payload as { data: Record<string, unknown> });
  };

  it("criar: só o que saiu (menos o já devolvido), linhas desta encomenda, permissões, notas, auditoria, pesquisa e módulo", async () => {
    const a = await newProduct(10);
    const b = await newProduct(10, "Papel A4");
    const draft = await order([[a, 1]], false);
    const [draftLine] = await linesOf(draft.id);
    expect((await create(draft.id, [{ orderLineId: draftLine.id, quantity: 1 }]).expect(409)).body.message).toBe("Só se devolve o que saiu de uma encomenda confirmada, enviada ou entregue");

    const o = await order([[a, 3], [b, 2], "portes"]);
    const [la, lb, lp] = await linesOf(o.id);
    expect((await create(o.id, [{ orderLineId: la.id, quantity: 1 }]).expect(400)).body.message).toBe("Toner preto: ainda não saiu nada");
    await ship(o.id, { lines: [{ lineId: la.id, quantity: 2 }, { lineId: lp.id, quantity: 1 }] });

    await create(o.id, [{ orderLineId: la.id, quantity: 1 }], comercial).expect(403);
    await create(o.id, [{ orderLineId: la.id, quantity: 1 }], tecnico).expect(403);
    await create("nao-existe", [{ orderLineId: la.id, quantity: 1 }]).expect(404);
    expect((await create(o.id, [{ orderLineId: la.id, quantity: 3 }]).expect(400)).body.message).toBe("Toner preto: só se podem devolver 2");
    expect((await create(o.id, [{ orderLineId: draftLine.id, quantity: 1 }]).expect(400)).body.message).toBe("Essa linha não é desta encomenda");
    expect((await create(o.id, [{ orderLineId: la.id, quantity: 1 }, { orderLineId: la.id, quantity: 1 }]).expect(400)).body.message).toBe("Cada linha aparece uma vez na devolução");
    expect((await create(o.id, [{ orderLineId: lb.id, quantity: 1 }]).expect(400)).body.message).toBe("Papel A4: ainda não saiu nada");
    await create(o.id, []).expect(400);
    await create(o.id, [{ orderLineId: la.id, quantity: 0 }]).expect(400);
    await create(o.id, [{ orderLineId: la.id, quantity: 1 }], backoffice, "   ").expect(400);

    const first = (await create(o.id, [{ orderLineId: la.id, quantity: 1.5 }, { orderLineId: lp.id, quantity: 1 }]).expect(201)).body;
    expect(first).toMatchObject({
      code: "DV-0001",
      status: "REQUESTED",
      reason: "Toner com defeito",
      order: { id: o.id, code: o.code, customer: "Gráfica São João" },
      lines: [
        { orderLineId: la.id, description: "Toner preto", quantity: 1.5, restock: null, unitPrice: 45.9, vatRate: 23 },
        { orderLineId: lp.id, productId: null, description: "Portes", quantity: 1, restock: null },
      ],
      credit: null,
      createdBy: { id: backofficeId },
    });
    expect((await linesOf(o.id)).map((l) => l.returnedQuantity)).toEqual([1.5, 0, 1]);
    expect((await create(o.id, [{ orderLineId: lp.id, quantity: 1 }]).expect(400)).body.message).toBe("Portes: já foi devolvido tudo o que saiu");
    const second = (await create(o.id, [{ orderLineId: la.id, quantity: 0.5 }], admin, "Engano no pedido").expect(201)).body;
    expect(second.code).toBe("DV-0002");
    expect((await create(o.id, [{ orderLineId: la.id, quantity: 0.01 }]).expect(400)).body.message).toBe("Toner preto: já foi devolvido tudo o que saiu");
    // A base de dados também o impede (dois pedidos ao mesmo tempo).
    await expect(prisma().salesOrderLine.update({ where: { id: la.id }, data: { returnedQuantity: 2.01 } })).rejects.toThrow();

    expect(await notes("CUSTOMER_RETURN", first.id)).toEqual(["Devolução pedida: 1,5 × Toner preto (" + (await prisma().product.findUniqueOrThrow({ where: { id: a } })).sku + "); 1 × Portes — Toner com defeito"]);
    expect((await notes("ORDER", o.id)).filter((n) => n?.startsWith("Devolução"))).toHaveLength(2);
    expect((await notes("ORDER", o.id)).find((n) => n?.startsWith("Devolução DV-0002"))).toMatch(/^Devolução DV-0002: pedida \(0,5 × Toner preto .*\) — Engano no pedido$/);
    expect(await prisma().auditEvent.count({ where: { action: "return.created", targetType: "customer_return", targetId: first.id } })).toBe(1);
    // A encomenda continua como estava.
    expect((await api().get(`/orders/${o.id}`).set("Authorization", comercial).expect(200)).body.status).toBe("CONFIRMED");

    expect(await list({})).toEqual(["DV-0002", "DV-0001"]);
    expect(await list({ search: "dv-1" })).toEqual(["DV-0001"]);
    expect(await list({ search: "2" })).toEqual(["DV-0002"]);
    expect(await list({ search: o.code })).toEqual(["DV-0002", "DV-0001"]);
    expect(await list({ search: "joão" })).toEqual(["DV-0002", "DV-0001"]);
    expect(await list({ search: "engano" })).toEqual(["DV-0002"]);
    expect(await list({ status: "RECEIVED" })).toEqual([]);
    expect(await list({ orderId: draft.id })).toEqual([]);
    expect(await list({ orderId: o.id, limit: 1 })).toEqual(["DV-0002"]);

    await setModule("devolucoes", false);
    await api().get("/returns").set("Authorization", admin).expect(404);
    await create(o.id, [{ orderLineId: la.id, quantity: 0.01 }], admin).expect(404);
  });

  it("receber: o que volta ao stock dá entrada (e serve as encomendas à espera); o resto fica registado; uma vez só", async () => {
    const a = await newProduct(3);
    const b = await newProduct(5, "Papel A4");
    const o = await order([[a, 3], [b, 2], "portes"]);
    await ship(o.id);
    const waiting = await order([[a, 2]]);
    expect((await linesOf(waiting.id))[0]).toMatchObject({ reservedQuantity: 0, waitingQuantity: 2 });
    const [la, lb, lp] = await linesOf(o.id);
    const sub = (await api().post("/webhooks/subscriptions").set("Authorization", admin).send({ name: "n8n", url: "http://127.0.0.1:9/hook", events: ["return.received"] }).expect(201)).body;

    const ret = (await create(o.id, [{ orderLineId: la.id, quantity: 2 }, { orderLineId: lb.id, quantity: 1 }, { orderLineId: lp.id, quantity: 1 }]).expect(201)).body as Ret;
    const [ra, rb] = ret.lines;
    await api().post(`/returns/${ret.id}/receive`).set("Authorization", comercial).send({}).expect(403);
    expect((await api().post(`/returns/${ret.id}/receive`).set("Authorization", backoffice).send({ lines: [{ lineId: la.id, restock: true }] }).expect(400)).body.message).toBe("Essa linha não é desta devolução");
    await api().post(`/returns/${ret.id}/receive`).set("Authorization", backoffice).send({ lines: [{ lineId: rb.id, restock: false }, { lineId: rb.id, restock: true }] }).expect(400);

    const received = (await api().post(`/returns/${ret.id}/receive`).set("Authorization", backoffice).send({ lines: [{ lineId: rb.id, restock: false }], note: "caixa aberta" }).expect(200)).body as Ret & { receivedAt: string };
    expect(received.status).toBe("RECEIVED");
    expect(received.lines.map((l) => l.restock)).toEqual([true, false, true]);
    expect(received.receivedAt).toBeTruthy();
    expect(await stockOf(a)).toBe(2);
    expect(await stockOf(b)).toBe(3);
    const movements = await prisma().stockMovement.findMany({ where: { sourceType: "CUSTOMER_RETURN", sourceId: ret.id } });
    expect(movements.map((m) => [m.productId, m.type, Number(m.quantity), m.reason, m.note])).toEqual([[a, "RETURN", 2, "DV-0001: devolução de cliente", "caixa aberta"]]);
    expect(ra.orderLineId).toBe(la.id);
    // O que entrou serviu a encomenda à espera.
    expect((await linesOf(waiting.id))[0]).toMatchObject({ reservedQuantity: 2, waitingQuantity: 0 });
    const n = await notes("CUSTOMER_RETURN", ret.id);
    expect(n[1]).toMatch(/^Devolução recebida — volta ao stock: 2 × Toner preto .*; 1 × Portes \| não volta ao stock: 1 × Papel A4 .* — caixa aberta$/);
    expect(n[2]).toMatch(/^Entrada no stock: 2 × Toner preto/);
    expect((await notes("ORDER", o.id)).at(-1)).toMatch(/^Devolução DV-0001: recebida — volta ao stock/);
    expect(await prisma().auditEvent.count({ where: { action: "return.received", targetId: ret.id } })).toBe(1);
    const [payload] = await webhookPayloads(sub.id);
    expect(payload.data).toMatchObject({ code: "DV-0001", order_code: o.code, company_id: companyId });
    expect((payload.data.lines as Array<Record<string, unknown>>).map((l) => [l.description, l.quantity, l.restock])).toEqual([["Toner preto", 2, true], ["Papel A4", 1, false], ["Portes", 1, true]]);

    expect((await api().post(`/returns/${ret.id}/receive`).set("Authorization", backoffice).send({}).expect(409)).body.message).toBe("A devolução está recebida: só se recebe uma pedida");
    expect((await api().post(`/returns/${ret.id}/cancel`).set("Authorization", backoffice).send({ reason: "x" }).expect(409)).body.message).toBe(
      "A devolução já foi recebida: já não se cancela (corrige-se com movimentos de stock)",
    );
    // O motivo e as observações ainda se mudam.
    expect((await api().patch(`/returns/${ret.id}`).set("Authorization", backoffice).send({ notes: "  ver com o fornecedor " }).expect(200)).body.notes).toBe("ver com o fornecedor");

    // Com o stock desligado, regista-se o que volta mas não há movimentos.
    const other = (await create(o.id, [{ orderLineId: la.id, quantity: 1 }]).expect(201)).body as Ret;
    await setModule("compras", false);
    await setModule("stock", false);
    const off = (await api().post(`/returns/${other.id}/receive`).set("Authorization", backoffice).send({}).expect(200)).body as Ret;
    expect(off.lines.map((l) => l.restock)).toEqual([true]);
    expect(await prisma().stockMovement.count({ where: { sourceId: other.id } })).toBe(0);
  });

  it("cancelar: só uma pedida, com motivo; liberta o devolvido; depois já não se altera", async () => {
    const a = await newProduct(5);
    const o = await order([[a, 2]]);
    await ship(o.id);
    const [la] = await linesOf(o.id);
    const ret = (await create(o.id, [{ orderLineId: la.id, quantity: 2 }]).expect(201)).body as Ret;
    expect((await linesOf(o.id))[0].returnedQuantity).toBe(2);
    await api().post(`/returns/${ret.id}/cancel`).set("Authorization", backoffice).send({ reason: " " }).expect(400);
    await api().post(`/returns/${ret.id}/cancel`).set("Authorization", comercial).send({ reason: "afinal fica" }).expect(403);
    const cancelled = (await api().post(`/returns/${ret.id}/cancel`).set("Authorization", backoffice).send({ reason: " afinal fica " }).expect(200)).body;
    expect(cancelled).toMatchObject({ status: "CANCELLED", cancelReason: "afinal fica" });
    expect((await linesOf(o.id))[0].returnedQuantity).toBe(0);
    expect(await notes("CUSTOMER_RETURN", ret.id)).toContain("Devolução cancelada: afinal fica");
    expect(await notes("ORDER", o.id)).toContain("Devolução DV-0001: cancelada: afinal fica");
    expect((await api().post(`/returns/${ret.id}/cancel`).set("Authorization", backoffice).send({ reason: "x" }).expect(409)).body.message).toBe("A devolução já está cancelada");
    expect((await api().post(`/returns/${ret.id}/receive`).set("Authorization", backoffice).send({}).expect(409)).body.message).toBe("A devolução está cancelada: só se recebe uma pedida");
    expect((await api().patch(`/returns/${ret.id}`).set("Authorization", backoffice).send({ reason: "outro" }).expect(409)).body.message).toBe("A devolução está cancelada: já não se altera");
    // O que foi libertado pode voltar a devolver-se.
    await create(o.id, [{ orderLineId: la.id, quantity: 2 }]).expect(201);
    expect(await prisma().auditEvent.count({ where: { action: "return.cancelled", targetId: ret.id } })).toBe(1);
  });

  it("nota de crédito: devolução recebida e fatura emitida, uma vez; o cliente da fatura; pela fila (simulado), com notas, ligação e webhook", async () => {
    await setModule("faturacao", true);
    const a = await newProduct(5);
    const o = await order([[a, 3], "portes"]);
    await ship(o.id);
    const [la, lp] = await linesOf(o.id);
    const ret = (await create(o.id, [{ orderLineId: la.id, quantity: 2 }, { orderLineId: lp.id, quantity: 1 }]).expect(201)).body as Ret;
    const credit = (auth = financeiro) => api().post(`/billing/returns/${ret.id}/credit-note`).set("Authorization", auth);

    expect((await credit().expect(409)).body.message).toBe("Só se pede a nota de crédito de uma devolução recebida");
    await api().post(`/returns/${ret.id}/receive`).set("Authorization", backoffice).send({}).expect(200);
    expect((await credit().expect(409)).body.message).toBe("A encomenda não tem fatura pedida pelo CRM: não há nada a creditar aqui");
    await settings({ simulation: "async" });
    await api().post("/billing/requests").set("Authorization", financeiro).send({ orderId: o.id }).expect(201);
    await drain();
    expect((await credit().expect(409)).body.message).toBe("A fatura da encomenda ainda não foi emitida");
    await prisma().billingRequest.update({ where: { orderId: o.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    await billing().deliver();
    await settings({ simulation: "issue" });
    const invoice = await prisma().billingRequest.findUniqueOrThrow({ where: { orderId: o.id } });
    expect(invoice).toMatchObject({ kind: "INVOICE", status: "ISSUED", documentNumber: "FT SIM/1" });

    await credit(comercial).expect(403);
    await credit(backoffice).expect(201).then(async (res) => {
      // O Backoffice também tem a área «Faturação»: este pedido conta; os seguintes dão conflito.
      expect(res.body).toMatchObject({ kind: "CREDIT_NOTE", order: { id: o.id, code: o.code }, return: { id: ret.id, code: "DV-0001" }, relatedDocument: "FT SIM/1", provider: "simulado" });
    });
    expect((await credit().expect(409)).body.message).toBe("Já foi pedida a nota de crédito desta devolução");
    const sub = (await api().post("/webhooks/subscriptions").set("Authorization", admin).send({ name: "n8n", url: "http://127.0.0.1:9/hook", events: ["return.credited"] }).expect(201)).body;
    await drain();

    const view = (await api().get(`/billing/returns/${ret.id}`).set("Authorization", tecnico).expect(200)).body;
    expect(view).toMatchObject({ kind: "CREDIT_NOTE", status: "ISSUED", documentNumber: "NC SIM/2", externalId: "sim-2", relatedDocument: "FT SIM/1" });
    expect((await get(ret.id)).credit).toMatchObject({ status: "ISSUED", documentNumber: "NC SIM/2" });
    const row = await prisma().billingRequest.findUniqueOrThrow({ where: { returnId: ret.id } });
    expect(row.orderId).toBeNull();
    const doc = row.payload as unknown as BillingDocumentRequest;
    expect(doc).toMatchObject({
      kind: "CREDIT_NOTE",
      reference: "DV-0001",
      relatedDocument: { number: "FT SIM/1", externalId: "sim-1" },
      customer: (invoice.payload as unknown as BillingDocumentRequest).customer,
      customerReference: "PO-9",
      // 2 × 45,90 = 91,80 (IVA 21,11) + 5 (IVA 1,15)
      totals: { subtotal: 96.8, vatTotal: 22.26, total: 119.06 },
      notes: `Devolução DV-0001 da encomenda ${o.code} (fatura FT SIM/1): Toner com defeito`,
    });
    expect(doc.lines.map((l) => [l.description, l.quantity, l.lineTotal])).toEqual([["Toner preto", 2, 91.8], ["Portes", 1, 5]]);
    expect(doc.customer.name).toBe("Gráfica São João, Lda.");

    expect(await prisma().externalLink.findMany({ where: { entityType: "return" }, select: { entityId: true, externalId: true } })).toEqual([{ entityId: ret.id, externalId: "NC SIM/2" }]);
    const n = await notes("CUSTOMER_RETURN", ret.id);
    expect(n).toContain("Nota de crédito pedida ao programa de faturação (Simulado), sobre a fatura FT SIM/1");
    expect(n).toContain("Nota de crédito NC SIM/2 emitida no programa de faturação");
    expect(await notes("ORDER", o.id)).toContain("DV-0001: nota de crédito NC SIM/2 emitida no programa de faturação");
    expect(await prisma().auditEvent.count({ where: { action: "billing.credit_note_requested", targetType: "customer_return", targetId: ret.id } })).toBe(1);
    const [payload] = await webhookPayloads(sub.id);
    expect(payload.data).toMatchObject({ code: "DV-0001", order_code: o.code, document_number: "NC SIM/2", invoice_number: "FT SIM/1", total: 119.06 });

    // A lista da faturação distingue os tipos; a fatura da encomenda continua a mesma.
    const kinds = async (kind?: string) => ((await api().get("/billing/requests").query(kind ? { kind } : {}).set("Authorization", tecnico).expect(200)).body.items as Array<{ documentNumber: string }>).map((r) => r.documentNumber);
    expect(await kinds()).toEqual(["NC SIM/2", "FT SIM/1"]);
    expect(await kinds("CREDIT_NOTE")).toEqual(["NC SIM/2"]);
    expect(await kinds("INVOICE")).toEqual(["FT SIM/1"]);
    expect((await api().get(`/billing/orders/${o.id}`).set("Authorization", tecnico).expect(200)).body).toMatchObject({ kind: "INVOICE", documentNumber: "FT SIM/1", return: null });

    // As dívidas do simulado (Fase 9g) partem só das faturas: a nota de crédito não vira uma dívida.
    await setModule("cobrancas", true);
    await api().post("/receivables/syncs").set("Authorization", financeiro).expect(200);
    const debts = await prisma().receivable.findMany({ select: { externalId: true } });
    expect(debts.map((d) => d.externalId)).toContain("sim-1");
    expect(debts.map((d) => d.externalId)).not.toContain("sim-2");

    await setModule("devolucoes", false);
    await credit().expect(404);
  });

  it("nota de crédito: recusas e «tentar de novo» com as notas na devolução; uma base sem o CHECK não aceitava as duas coisas", async () => {
    await setModule("faturacao", true);
    const a = await newProduct(5);
    const o = await order([[a, 1]]);
    await ship(o.id);
    await api().post("/billing/requests").set("Authorization", financeiro).send({ orderId: o.id }).expect(201);
    await drain();
    const [la] = await linesOf(o.id);
    const ret = (await create(o.id, [{ orderLineId: la.id, quantity: 1 }]).expect(201)).body as Ret;
    await api().post(`/returns/${ret.id}/receive`).set("Authorization", backoffice).send({}).expect(200);
    await settings({ simulation: "reject" });
    const asked = (await api().post(`/billing/returns/${ret.id}/credit-note`).set("Authorization", financeiro).expect(201)).body;
    await drain();
    expect(await prisma().billingRequest.findUniqueOrThrow({ where: { id: asked.id } })).toMatchObject({ status: "PENDING", attempts: 1, lastError: "O programa de faturação recusou o documento (simulação)" });
    await prisma().billingRequest.update({ where: { id: asked.id }, data: { status: "FAILED" } });
    await settings({ simulation: "issue" });
    await api().post(`/billing/requests/${asked.id}/retry`).set("Authorization", financeiro).expect(200);
    await drain();
    expect((await get(ret.id)).credit).toMatchObject({ status: "ISSUED", documentNumber: "NC SIM/2" });
    expect(await notes("CUSTOMER_RETURN", ret.id)).toContain("Pedido de nota de crédito posto de novo na fila");
    expect(await notes("ORDER", o.id)).toContain("DV-0001: pedido de nota de crédito posto de novo na fila");

    // A base de dados: uma fatura sem encomenda, ou uma nota de crédito com encomenda, não entram.
    await expect(prisma().billingRequest.create({ data: { kind: "INVOICE", provider: "x", idempotencyKey: "k-1", payload: {} } })).rejects.toThrow();
    await expect(prisma().billingRequest.create({ data: { kind: "CREDIT_NOTE", orderId: o.id, provider: "x", idempotencyKey: "k-2", payload: {} } })).rejects.toThrow();
  });

  describe("programa por ficheiros", () => {
    let root: string;
    const previousDir = process.env.BILLING_FILES_DIR;

    beforeEach(async () => {
      root = await fs.mkdtemp(path.join(os.tmpdir(), "opencrm-dev-e2e-"));
      process.env.BILLING_FILES_DIR = root;
    });

    afterEach(async () => {
      await fs.rm(root, { recursive: true, force: true });
      if (previousDir === undefined) delete process.env.BILLING_FILES_DIR;
      else process.env.BILLING_FILES_DIR = previousDir;
    });

    it("só com a opção «O programa lê notas de crédito»: sai o ficheiro com o tipo e a fatura que corrige", async () => {
      await setModule("faturacao", true);
      const a = await newProduct(5);
      const o = await order([[a, 1]]);
      await ship(o.id);
      await api().post("/billing/requests").set("Authorization", financeiro).send({ orderId: o.id }).expect(201);
      await drain();
      const [la] = await linesOf(o.id);
      const ret = (await create(o.id, [{ orderLineId: la.id, quantity: 1 }]).expect(201)).body as Ret;
      await api().post(`/returns/${ret.id}/receive`).set("Authorization", backoffice).send({}).expect(200);

      await settings({ provider: "ficheiros" });
      expect((await api().post(`/billing/returns/${ret.id}/credit-note`).set("Authorization", financeiro).expect(409)).body.message).toBe(
        "O programa de faturação (Ficheiros (pasta partilhada)) não está preparado para notas de crédito: pede-a no programa",
      );
      await settings({ filesCreditNotes: true, filesFormat: "csv" });
      const asked = (await api().post(`/billing/returns/${ret.id}/credit-note`).set("Authorization", financeiro).expect(201)).body;
      await drain();
      const files = await fs.readdir(path.join(root, "saida"));
      expect(files).toEqual([`DV-0001_crm-${asked.id}.csv`]);
      const csv = await fs.readFile(path.join(root, "saida", files[0]), "utf8");
      expect(csv.split("\r\n")[0].endsWith(";kind;relatedDocument")).toBe(true);
      expect(csv.split("\r\n")[1].endsWith(";CREDIT_NOTE;FT SIM/1")).toBe(true);
      expect(await prisma().billingRequest.findUniqueOrThrow({ where: { id: asked.id } })).toMatchObject({ status: "WAITING" });
    });
  });
});
