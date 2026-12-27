import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";

// Fase 9j2 (docs/plano-fase-9-extras.md): devoluções ao fornecedor — do stock ou das devoluções de clientes, o envio
// (sai do stock, só o disponível), o fecho (o que volta entra) e o cancelamento.
describe("Devoluções ao fornecedor (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let backoffice: string;
  let backofficeId: string;
  let comercial: string;
  let tecnico: string;
  let supplierId: string;
  let customerId: string;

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
    await setModule("devolucoes", true);
    await setModule("devolucoes-fornecedor", true);
    supplierId = (await prisma().company.create({ data: { name: "Distribuidora Norte", isSupplier: true } })).id;
    customerId = (await prisma().company.create({ data: { name: "Gráfica São João" } })).id;
  });

  afterAll(async () => {
    await app.close();
  });

  type Line = { id: string; productId: string; sku: string; description: string; quantity: number; customerReturn: { id: string; code: string; lineId: string } | null; available: number | null; outcome: string | null };
  type SR = { id: string; code: string; kind: string; status: string; reason: string; rmaNumber: string | null; supplierDocument: string | null; lines: Line[] };

  const setModule = (id: string, enabled: boolean) => api().patch(`/modules/${id}`).set("Authorization", admin).send({ enabled }).expect(200);
  const newProduct = async (stock: number, name = "Toner preto", tracksStock = true) => {
    const p = (await api().post("/products").set("Authorization", admin).send({ sku: `p-${Math.random().toString(36).slice(2, 8)}`, name, salePrice: 45.9, vatRate: 23, tracksStock }).expect(201)).body as { id: string; sku: string };
    if (stock > 0) await api().post("/stock/movements").set("Authorization", admin).send({ productId: p.id, type: "INITIAL", quantity: stock }).expect(201);
    return p.id;
  };
  const stockOf = async (id: string) => Number((await prisma().product.findUniqueOrThrow({ where: { id } })).stockOnHand);
  const order = async (lines: Array<[string, number]>) => {
    const o = (await api().post("/orders").set("Authorization", comercial).send({ companyId: customerId }).expect(201)).body as { id: string; code: string };
    for (const [productId, quantity] of lines) await api().post(`/orders/${o.id}/lines`).set("Authorization", comercial).send({ productId, quantity }).expect(201);
    await api().post(`/orders/${o.id}/confirm`).set("Authorization", comercial).expect(200);
    return o;
  };
  const orderLines = async (orderId: string) =>
    (await api().get(`/orders/${orderId}`).set("Authorization", comercial).expect(200)).body.lines as Array<{ id: string; reservedQuantity: number; waitingQuantity: number }>;
  /** Uma devolução de cliente recebida em que a linha do produto não voltou ao stock. */
  const brokenFromCustomer = async (productId: string, quantity: number) => {
    const o = await order([[productId, quantity]]);
    await api().post(`/orders/${o.id}/ship`).set("Authorization", admin).send({ allowShortage: true }).expect(200);
    const [line] = await orderLines(o.id);
    const ret = (await api().post("/returns").set("Authorization", backoffice).send({ orderId: o.id, reason: "Avariado", lines: [{ orderLineId: line.id, quantity }] }).expect(201)).body as {
      id: string;
      lines: Array<{ id: string }>;
    };
    await api().post(`/returns/${ret.id}/receive`).set("Authorization", backoffice).send({ lines: [{ lineId: ret.lines[0].id, restock: false }] }).expect(200);
    return { returnId: ret.id, lineId: ret.lines[0].id };
  };
  const create = (body: Record<string, unknown>, auth = backoffice) => api().post("/supplier-returns").set("Authorization", auth).send({ supplierId, reason: "Toner com defeito", ...body });
  const get = async (id: string) => (await api().get(`/supplier-returns/${id}`).set("Authorization", tecnico).expect(200)).body as SR;
  const send = (id: string, body: Record<string, unknown> = {}, auth = backoffice) => api().post(`/supplier-returns/${id}/send`).set("Authorization", auth).send(body);
  const close = (id: string, body: Record<string, unknown>, auth = backoffice) => api().post(`/supplier-returns/${id}/close`).set("Authorization", auth).send(body);
  const cancel = (id: string, reason = "Afinal fica", auth = backoffice) => api().post(`/supplier-returns/${id}/cancel`).set("Authorization", auth).send({ reason });
  const notes = async (entityType: "SUPPLIER_RETURN" | "CUSTOMER_RETURN", entityId: string) =>
    (await prisma().timelineEvent.findMany({ where: { entityType, entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((e) => e.description);
  const list = async (query: Record<string, unknown>) => ((await api().get("/supplier-returns").query(query).set("Authorization", tecnico).expect(200)).body.items as Array<{ code: string }>).map((r) => r.code);
  const supplierQty = async (lineId: string) => Number((await prisma().customerReturnLine.findUniqueOrThrow({ where: { id: lineId } })).supplierQty);
  const webhookPayloads = async (subscriptionId: string) => {
    let deliveries: Array<{ payload: unknown }> = [];
    for (let i = 0; i < 50 && deliveries.length === 0; i++) {
      deliveries = await prisma().webhookDelivery.findMany({ where: { subscriptionId } });
      if (!deliveries.length) await new Promise((r) => setTimeout(r, 100));
    }
    for (let i = 0; i < 100; i++) {
      const busy = await prisma().webhookDelivery.count({ where: { subscriptionId, OR: [{ attempts: 0 }, { lockedUntil: { not: null } }] } });
      if (busy === 0) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    return deliveries.map((d) => d.payload as { data: Record<string, unknown> });
  };

  it("criar: do stock ou de uma devolução de cliente (só o que não voltou e falta mandar), fornecedor, repetidos, permissões, notas, pesquisa e módulo", async () => {
    const a = await newProduct(10);
    const b = await newProduct(10, "Papel A4");
    const broken = await brokenFromCustomer(b, 3);

    await create({ lines: [{ productId: a, quantity: 1 }] }, comercial).expect(403);
    await create({ lines: [{ productId: a, quantity: 1 }] }, tecnico).expect(403);
    expect((await create({ supplierId: customerId, lines: [{ productId: a, quantity: 1 }] }).expect(400)).body.message).toBe("Essa empresa não está marcada como fornecedor");
    expect((await create({ supplierId: "nao-existe", lines: [{ productId: a, quantity: 1 }] }).expect(400)).body.message).toBe("Fornecedor não encontrado");
    expect((await create({ lines: [{ quantity: 1 }] }).expect(400)).body.message).toBe("Cada linha é um produto do stock ou uma linha de uma devolução de cliente");
    expect((await create({ lines: [{ productId: a, customerReturnLineId: broken.lineId, quantity: 1 }] }).expect(400)).body.message).toBe(
      "Cada linha é um produto do stock ou uma linha de uma devolução de cliente",
    );
    expect((await create({ lines: [{ productId: a, quantity: 1 }, { productId: a, quantity: 2 }] }).expect(400)).body.message).toBe("Cada produto do stock aparece uma vez");
    expect((await create({ lines: [{ productId: "nao-existe", quantity: 1 }] }).expect(400)).body.message).toBe("Produto não encontrado");
    expect((await create({ lines: [{ customerReturnLineId: broken.lineId, quantity: 4 }] }).expect(400)).body.message).toBe("DV-0001: de Papel A4 só falta mandar 3");
    await create({ reason: "  ", lines: [{ productId: a, quantity: 1 }] }).expect(400);
    await create({ lines: [] }).expect(400);

    // Uma devolução de cliente ainda pedida, ou uma linha que voltou ao stock, não segue.
    const o = await order([[a, 2]]);
    await api().post(`/orders/${o.id}/ship`).set("Authorization", admin).send({}).expect(200);
    const [ol] = await orderLines(o.id);
    const pending = (await api().post("/returns").set("Authorization", backoffice).send({ orderId: o.id, reason: "x", lines: [{ orderLineId: ol.id, quantity: 1 }] }).expect(201)).body;
    expect((await create({ lines: [{ customerReturnLineId: pending.lines[0].id, quantity: 1 }] }).expect(400)).body.message).toBe("DV-0002: só se manda ao fornecedor o que já foi recebido");
    await api().post(`/returns/${pending.id}/receive`).set("Authorization", backoffice).send({}).expect(200);
    expect((await create({ lines: [{ customerReturnLineId: pending.lines[0].id, quantity: 1 }] }).expect(400)).body.message).toBe(
      "DV-0002: Toner preto voltou ao stock (manda-se como linha do stock)",
    );

    const first = (await create({ kind: "REPAIR", rmaNumber: " RMA-77 ", notes: "  ", lines: [{ productId: a, quantity: 2 }, { customerReturnLineId: broken.lineId, quantity: 2 }] }).expect(201)).body as SR;
    expect(first).toMatchObject({
      code: "DF-0001",
      kind: "REPAIR",
      status: "OPEN",
      reason: "Toner com defeito",
      rmaNumber: "RMA-77",
      notes: null,
      supplier: { id: supplierId, name: "Distribuidora Norte" },
      createdBy: { id: backofficeId },
    });
    expect(first.lines.map((l) => [l.productId, l.description, l.quantity, l.customerReturn?.code ?? null, l.available, l.outcome])).toEqual([
      [a, "Toner preto", 2, null, 9, null],
      [b, "Papel A4", 2, "DV-0001", null, null],
    ]);
    expect(await supplierQty(broken.lineId)).toBe(2);
    expect((await create({ lines: [{ customerReturnLineId: broken.lineId, quantity: 1.01 }] }).expect(400)).body.message).toBe("DV-0001: de Papel A4 só falta mandar 1");
    const second = (await create({ reason: "Engano", lines: [{ customerReturnLineId: broken.lineId, quantity: 1 }] }).expect(201)).body as SR;
    expect((await create({ lines: [{ customerReturnLineId: broken.lineId, quantity: 0.5 }] }).expect(400)).body.message).toBe("DV-0001: Papel A4 já seguiu todo para o fornecedor");
    // A base de dados também o impede.
    await expect(prisma().customerReturnLine.update({ where: { id: broken.lineId }, data: { supplierQty: 3.5 } })).rejects.toThrow();
    await expect(prisma().customerReturnLine.update({ where: { id: pending.lines[0].id }, data: { supplierQty: 1 } })).rejects.toThrow();

    expect((await notes("SUPPLIER_RETURN", first.id))[0]).toMatch(/^Devolução ao fornecedor criada: 2 × Toner preto \(P-\w+\); 2 × Papel A4 \(P-\w+\) — Toner com defeito$/);
    expect((await notes("CUSTOMER_RETURN", broken.returnId)).filter((n) => n?.includes("DF-"))).toEqual([
      expect.stringMatching(/^Segue para o fornecedor em DF-0001: 2 × Papel A4/),
      expect.stringMatching(/^Segue para o fornecedor em DF-0002: 1 × Papel A4/),
    ]);
    // A devolução de cliente mostra o que seguiu.
    const dv = (await api().get(`/returns/${broken.returnId}`).set("Authorization", tecnico).expect(200)).body;
    expect(dv.lines[0]).toMatchObject({ supplierQuantity: 3, supplierReturns: [{ code: "DF-0001", status: "OPEN", quantity: 2 }, { code: "DF-0002", quantity: 1 }] });
    expect(await prisma().auditEvent.count({ where: { action: "supplier_return.created", targetType: "supplier_return", targetId: first.id } })).toBe(1);

    expect(await list({})).toEqual(["DF-0002", "DF-0001"]);
    expect(await list({ search: "df-1" })).toEqual(["DF-0001"]);
    expect(await list({ search: "rma-7" })).toEqual(["DF-0001"]);
    expect(await list({ search: "norte" })).toEqual(["DF-0002", "DF-0001"]);
    expect(await list({ search: "engano" })).toEqual(["DF-0002"]);
    expect(await list({ kind: "REPAIR" })).toEqual(["DF-0001"]);
    expect(await list({ status: "SENT" })).toEqual([]);
    expect(await list({ supplierId: customerId })).toEqual([]);
    expect(await list({ supplierId, limit: 1 })).toEqual(["DF-0002"]);
    expect(second.lines[0].customerReturn?.code).toBe("DV-0001");

    // Com as devoluções de clientes desligadas, só do stock.
    await setModule("devolucoes", false);
    expect((await create({ lines: [{ customerReturnLineId: broken.lineId, quantity: 1 }] }).expect(400)).body.message).toBe("As devoluções de clientes estão desligadas");
    await setModule("devolucoes-fornecedor", false);
    await api().get("/supplier-returns").set("Authorization", admin).expect(404);
    await create({ lines: [{ productId: a, quantity: 1 }] }, admin).expect(404);
  });

  it("enviar: as linhas do stock saem só até ao disponível; as das devoluções de clientes e os produtos sem stock não mexem", async () => {
    const a = await newProduct(5);
    const service = await newProduct(0, "Mão de obra", false);
    const b = await newProduct(2, "Papel A4");
    const broken = await brokenFromCustomer(b, 2);
    await order([[a, 2]]); // reserva 2 de 5
    const sub = (await api().post("/webhooks/subscriptions").set("Authorization", admin).send({ name: "n8n", url: "http://127.0.0.1:9/hook", events: ["supplier_return.sent"] }).expect(201)).body;

    const tooMuch = (await create({ lines: [{ productId: a, quantity: 4 }] }).expect(201)).body as SR;
    expect(tooMuch.lines[0].available).toBe(3);
    expect((await send(tooMuch.id).expect(409)).body.message).toBe("Toner preto: só há 3 disponíveis (5 em stock, 2 reservados)");
    expect((await get(tooMuch.id)).status).toBe("OPEN");
    expect(await stockOf(a)).toBe(5);

    const sr = (await create({ rmaNumber: "RMA-1", lines: [{ productId: a, quantity: 3 }, { productId: service, quantity: 1 }, { customerReturnLineId: broken.lineId, quantity: 2 }] }).expect(201)).body as SR;
    await send(sr.id, {}, comercial).expect(403);
    const sent = (await send(sr.id, { note: "pela transportadora" }).expect(200)).body as SR & { sentAt: string };
    expect(sent).toMatchObject({ status: "SENT" });
    expect(sent.sentAt).toBeTruthy();
    expect(sent.lines.map((l) => l.available)).toEqual([null, null, null]);
    expect(await stockOf(a)).toBe(2);
    expect(await stockOf(b)).toBe(0);
    const movements = await prisma().stockMovement.findMany({ where: { sourceType: "SUPPLIER_RETURN", sourceId: sr.id } });
    expect(movements.map((m) => [m.productId, m.type, Number(m.quantity), m.reason, m.note])).toEqual([[a, "SUPPLIER_RETURN", -3, "DF-0002: enviado ao fornecedor", "pela transportadora"]]);
    const n = await notes("SUPPLIER_RETURN", sr.id);
    expect(n).toContain("Enviada ao fornecedor (RMA RMA-1) — pela transportadora");
    expect(n.find((x) => x?.startsWith("Saída do stock"))).toMatch(/^Saída do stock: 3 × Toner preto \(P-\w+\)$/);
    expect((await notes("CUSTOMER_RETURN", broken.returnId)).at(-1)).toBe("DF-0002: enviada ao fornecedor");
    expect(await prisma().auditEvent.count({ where: { action: "supplier_return.sent", targetId: sr.id } })).toBe(1);
    const [payload] = await webhookPayloads(sub.id);
    expect(payload.data).toMatchObject({ code: "DF-0002", status: "SENT", supplier_id: supplierId, supplier_name: "Distribuidora Norte", rma_number: "RMA-1" });
    expect((payload.data.lines as Array<Record<string, unknown>>).map((l) => [l.description, l.quantity, l.from_stock, l.customer_return_code])).toEqual([
      ["Toner preto", 3, true, null],
      ["Mão de obra", 1, true, null],
      ["Papel A4", 2, false, "DV-0001"],
    ]);

    expect((await send(sr.id).expect(409)).body.message).toBe("A devolução está enviada: só se envia uma aberta");
    expect((await cancel(sr.id).expect(409)).body.message).toBe("A devolução já foi enviada: já não se cancela (fecha-se com «recusado e devolvido»)");
    // O RMA e as observações ainda mudam.
    expect((await api().patch(`/supplier-returns/${sr.id}`).set("Authorization", backoffice).send({ rmaNumber: "RMA-1B", notes: "chegou lá" }).expect(200)).body).toMatchObject({ rmaNumber: "RMA-1B", notes: "chegou lá" });
  });

  it("fechar: um resultado por linha; o que volta entra no stock e serve as encomendas à espera; o creditado e o abatido não", async () => {
    const a = await newProduct(4);
    const c = await newProduct(4, "Tambor");
    const d = await newProduct(4, "Fusor");
    const b = await newProduct(2, "Papel A4");
    const broken = await brokenFromCustomer(b, 2);
    const sub = (await api().post("/webhooks/subscriptions").set("Authorization", admin).send({ name: "n8n", url: "http://127.0.0.1:9/hook", events: ["supplier_return.closed"] }).expect(201)).body;
    const sr = (await create({ lines: [{ productId: a, quantity: 2 }, { productId: c, quantity: 1 }, { productId: d, quantity: 1 }, { customerReturnLineId: broken.lineId, quantity: 2 }] }).expect(201)).body as SR;
    const [la, lc, ld, lb] = sr.lines;
    expect((await close(sr.id, { lines: [{ lineId: la.id, outcome: "REPLACED" }] }).expect(409)).body.message).toBe("A devolução está aberta: só se fecha uma enviada");
    await send(sr.id).expect(200);
    expect(await stockOf(a)).toBe(2);
    // Uma encomenda à espera de papel e de toner.
    const waiting = await order([[a, 4], [b, 1]]);
    expect((await orderLines(waiting.id)).map((l) => [l.reservedQuantity, l.waitingQuantity])).toEqual([[2, 2], [0, 1]]);

    expect((await close(sr.id, { lines: [{ lineId: la.id, outcome: "REPLACED" }] }).expect(400)).body.message).toBe("Indica o que o fornecedor fez a Tambor");
    expect((await close(sr.id, { lines: [{ lineId: "outra", outcome: "REPLACED" }] }).expect(400)).body.message).toBe("Essa linha não é desta devolução");
    await close(sr.id, { lines: [{ lineId: la.id, outcome: "SOLD" }] }).expect(400);
    await close(sr.id, { lines: [{ lineId: la.id, outcome: "REPLACED" }, { lineId: la.id, outcome: "CREDITED" }, { lineId: lc.id, outcome: "CREDITED" }, { lineId: ld.id, outcome: "CREDITED" }, { lineId: lb.id, outcome: "CREDITED" }] }).expect(400);
    await close(sr.id, { lines: [{ lineId: la.id, outcome: "REPLACED" }, { lineId: lc.id, outcome: "CREDITED" }, { lineId: ld.id, outcome: "WRITTEN_OFF" }, { lineId: lb.id, outcome: "REPAIRED" }] }, comercial).expect(403);

    const closed = (await close(sr.id, {
      lines: [
        { lineId: la.id, outcome: "REPLACED" },
        { lineId: lc.id, outcome: "CREDITED" },
        { lineId: ld.id, outcome: "WRITTEN_OFF" },
        { lineId: lb.id, outcome: "REPAIRED" },
      ],
      supplierDocument: " NC 2026/55 ",
      note: "veio com a guia",
    }).expect(200)).body as SR & { closedAt: string };
    expect(closed).toMatchObject({ status: "CLOSED", supplierDocument: "NC 2026/55" });
    expect(closed.closedAt).toBeTruthy();
    expect(closed.lines.map((l) => l.outcome)).toEqual(["REPLACED", "CREDITED", "WRITTEN_OFF", "REPAIRED"]);
    const movements = await prisma().stockMovement.findMany({ where: { sourceType: "SUPPLIER_RETURN", sourceId: sr.id, quantity: { gt: 0 } }, orderBy: { productId: "asc" } });
    expect(movements.map((m) => [m.productId, Number(m.quantity), m.reason]).sort()).toEqual(
      [
        [a, 2, "DF-0001: trocado pelo fornecedor"],
        [b, 2, "DF-0001: reparado pelo fornecedor"],
      ].sort(),
    );
    expect(await stockOf(a)).toBe(4);
    expect(await stockOf(c)).toBe(3);
    expect(await stockOf(d)).toBe(3);
    expect(await stockOf(b)).toBe(2);
    // O que entrou serviu a encomenda à espera.
    expect((await orderLines(waiting.id)).map((l) => [l.reservedQuantity, l.waitingQuantity])).toEqual([[4, 0], [1, 0]]);
    const n = await notes("SUPPLIER_RETURN", sr.id);
    expect(n.find((x) => x?.startsWith("Fechada"))).toMatch(
      /^Fechada — 2 × Toner preto .*: trocado; 1 × Tambor .*: creditado; 1 × Fusor .*: abatido; 2 × Papel A4 .*: reparado \(documento do fornecedor NC 2026\/55\) — veio com a guia$/,
    );
    expect(n.at(-1)).toMatch(/^Entrada no stock: 2 × Toner preto .*; 2 × Papel A4/);
    expect((await notes("CUSTOMER_RETURN", broken.returnId)).at(-1)).toMatch(/^DF-0001: 2 × Papel A4 .*: reparado$/);
    expect(await prisma().auditEvent.count({ where: { action: "supplier_return.closed", targetId: sr.id } })).toBe(1);
    const [payload] = await webhookPayloads(sub.id);
    expect(payload.data).toMatchObject({ code: "DF-0001", status: "CLOSED", supplier_document: "NC 2026/55" });
    expect((payload.data.lines as Array<Record<string, unknown>>).map((l) => l.outcome)).toEqual(["REPLACED", "CREDITED", "WRITTEN_OFF", "REPAIRED"]);

    expect((await close(sr.id, { lines: [{ lineId: la.id, outcome: "REPLACED" }] }).expect(409)).body.message).toBe("A devolução está fechada: só se fecha uma enviada");
    expect((await api().patch(`/supplier-returns/${sr.id}`).set("Authorization", backoffice).send({ notes: "x" }).expect(409)).body.message).toBe("A devolução está fechada: já não se altera");
    expect((await get(sr.id)).lines.map((l) => l.outcome)).toEqual(["REPLACED", "CREDITED", "WRITTEN_OFF", "REPAIRED"]);
  });

  it("cancelar: só aberta, com motivo; liberta o que seguia das devoluções de clientes; CHECKs do estado e do movimento", async () => {
    const a = await newProduct(5);
    const b = await newProduct(2, "Papel A4");
    const broken = await brokenFromCustomer(b, 2);
    const sr = (await create({ lines: [{ productId: a, quantity: 1 }, { customerReturnLineId: broken.lineId, quantity: 2 }] }).expect(201)).body as SR;
    expect(await supplierQty(broken.lineId)).toBe(2);
    await cancel(sr.id, "x", comercial).expect(403);
    await cancel(sr.id, "  ").expect(400);
    const cancelled = (await cancel(sr.id, "O fornecedor não aceita").expect(200)).body as SR & { cancelReason: string; cancelledAt: string };
    expect(cancelled).toMatchObject({ status: "CANCELLED", cancelReason: "O fornecedor não aceita" });
    expect(await supplierQty(broken.lineId)).toBe(0);
    expect(await stockOf(a)).toBe(5);
    expect(await notes("SUPPLIER_RETURN", sr.id)).toContain("Devolução ao fornecedor cancelada: O fornecedor não aceita");
    expect((await notes("CUSTOMER_RETURN", broken.returnId)).at(-1)).toBe("DF-0001 cancelada: já não segue para o fornecedor");
    expect(await prisma().auditEvent.count({ where: { action: "supplier_return.cancelled", targetId: sr.id } })).toBe(1);
    expect((await cancel(sr.id).expect(409)).body.message).toBe("A devolução já está cancelada");
    expect((await send(sr.id).expect(409)).body.message).toBe("A devolução está cancelada: só se envia uma aberta");
    expect((await api().patch(`/supplier-returns/${sr.id}`).set("Authorization", backoffice).send({ reason: "y" }).expect(409)).body.message).toBe("A devolução está cancelada: já não se altera");
    // O que estava marcado volta a poder seguir.
    await create({ lines: [{ customerReturnLineId: broken.lineId, quantity: 2 }] }).expect(201);

    // CHECKs: as datas acompanham o estado; o movimento novo vai para os dois lados, as entradas nunca são negativas.
    await expect(prisma().supplierReturn.update({ where: { id: sr.id }, data: { status: "SENT" } })).rejects.toThrow();
    await expect(prisma().supplierReturn.update({ where: { id: sr.id }, data: { cancelReason: " " } })).rejects.toThrow();
    await expect(prisma().supplierReturn.update({ where: { id: sr.id }, data: { reason: " " } })).rejects.toThrow();
    await expect(prisma().supplierReturnLine.update({ where: { id: sr.lines[0].id }, data: { quantity: 0 } })).rejects.toThrow();
    const userId = (await prisma().user.findFirstOrThrow()).id;
    await expect(prisma().stockMovement.create({ data: { productId: a, type: "RETURN", quantity: -1, userId } })).rejects.toThrow();
    await expect(prisma().stockMovement.create({ data: { productId: a, type: "SALE_OUT", quantity: 1, userId } })).rejects.toThrow();
    await expect(prisma().stockMovement.create({ data: { productId: a, type: "SUPPLIER_RETURN", quantity: 0, userId } })).rejects.toThrow();
    await prisma().stockMovement.create({ data: { productId: a, type: "SUPPLIER_RETURN", quantity: -1, userId } });
    await prisma().stockMovement.create({ data: { productId: a, type: "SUPPLIER_RETURN", quantity: 1, userId } });
    await prisma().stockMovement.create({ data: { productId: a, type: "ADJUSTMENT", quantity: -1, userId } });
    // O movimento novo não se lança à mão.
    await api().post("/stock/movements").set("Authorization", admin).send({ productId: a, type: "SUPPLIER_RETURN", quantity: 1 }).expect(400);
  });
});
