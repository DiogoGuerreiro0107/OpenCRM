import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";

// Fase 9i (docs/plano-fase-9-extras.md): listas de preços.
describe("Listas de preços (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let comercial: string;
  let backoffice: string;
  let leitura: string;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR"));
    comercial = await bearerFor(app, await createUser(prisma(), "COMERCIAL"));
    backoffice = await bearerFor(app, await createUser(prisma(), "BACKOFFICE"));
    leitura = await bearerFor(app, await createUser(prisma(), "LEITURA_APENAS"));
    await api().patch("/modules/listas-precos").set("Authorization", admin).send({ enabled: true }).expect(200);
  });

  afterAll(async () => {
    await app.close();
  });

  const category = async (name: string) => (await api().post("/product-categories").set("Authorization", admin).send({ name }).expect(201)).body as { id: string };
  const product = async (sku: string, salePrice: number | null, categoryId?: string) =>
    (await api().post("/products").set("Authorization", admin).send({ sku, name: `Produto ${sku}`, salePrice, vatRate: 23, categoryId }).expect(201)).body as { id: string };
  const company = async (name: string, taxId?: string) => (await api().post("/companies").set("Authorization", admin).send({ name, taxId }).expect(201)).body as { id: string };
  const newList = (body: Record<string, unknown>, auth = backoffice) => api().post("/price-lists").set("Authorization", auth).send(body);
  const addItem = (listId: string, body: Record<string, unknown>, auth = backoffice) => api().post(`/price-lists/${listId}/items`).set("Authorization", auth).send(body);
  const assign = (companyId: string, priceListId: string | null, auth = backoffice) => api().put(`/price-lists/company/${companyId}`).set("Authorization", auth).send({ priceListId });
  const price = async (q: string) => (await api().get(`/price-lists/price?${q}`).set("Authorization", comercial).expect(200)).body;
  const notes = async (entityType: "PROPOSAL" | "ORDER" | "COMPANY", id: string) =>
    (await prisma().timelineEvent.findMany({ where: { entityType, entityId: id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((e) => e.description ?? "");

  /** Lista «Revendedores»: TN-1 a 80 €, −15 % no TN-2, −10 % nos Toners; e a empresa com ela. */
  const setup = async () => {
    const toners = await category("Toners");
    const tn1 = await product("TN-1", 100, toners.id);
    const tn2 = await product("TN-2", 50, toners.id);
    const tn3 = await product("TN-3", 20, toners.id);
    const papel = await product("PP-1", 4);
    const list = (await newList({ name: "Revendedores" }).expect(201)).body as { id: string };
    await addItem(list.id, { productId: tn1.id, fixedPrice: 80 }).expect(201);
    await addItem(list.id, { productId: tn2.id, discountPct: 15 }).expect(201);
    await addItem(list.id, { categoryId: toners.id, discountPct: 10 }).expect(201);
    const c = await company("Gráfica Central", "503504564");
    await assign(c.id, list.id).expect(200);
    return { toners, tn1, tn2, tn3, papel, list, company: c };
  };

  it("listas e regras: quem escreve, validações, pesquisa, CHECKs e auditoria", async () => {
    const toners = await category("Toners");
    const tn1 = await product("TN-1", 100, toners.id);
    const tn2 = await product("TN-2", 50, toners.id);

    await newList({ name: "Revendedores" }, comercial).expect(403);
    await newList({ name: "  " }).expect(400);
    const list = (await newList({ name: " Revendedores ", notes: "Lojas e revenda" }).expect(201)).body;
    expect(list).toMatchObject({ name: "Revendedores", active: true, notes: "Lojas e revenda", itemCount: 0, companyCount: 0 });
    expect(list).not.toHaveProperty("nameKey");
    expect((await newList({ name: "revendedores" }).expect(409)).body.message).toBe("Já existe uma lista de preços com esse nome");
    const escolas = (await newList({ name: "Escolas", active: false }).expect(201)).body;

    // Regras: produto com preço OU desconto; categoria só com desconto.
    expect((await addItem(list.id, { productId: tn1.id }).expect(400)).body.message).toBe("Indica o preço fixo ou o desconto do produto (um dos dois)");
    expect((await addItem(list.id, { productId: tn1.id, fixedPrice: 80, discountPct: 5 }).expect(400)).body.message).toBe("Indica o preço fixo ou o desconto do produto (um dos dois)");
    expect((await addItem(list.id, { fixedPrice: 80 }).expect(400)).body.message).toBe("Escolhe um produto ou uma categoria");
    expect((await addItem(list.id, { productId: tn1.id, categoryId: toners.id, discountPct: 5 }).expect(400)).body.message).toBe("Escolhe um produto ou uma categoria");
    expect((await addItem(list.id, { categoryId: toners.id, fixedPrice: 5 }).expect(400)).body.message).toBe("Numa categoria, a regra é um desconto: o preço fixo é por produto");
    expect((await addItem(list.id, { categoryId: toners.id }).expect(400)).body.message).toBe("Indica o desconto da categoria");
    await addItem(list.id, { productId: tn1.id, discountPct: 0 }).expect(400);
    await addItem(list.id, { productId: tn1.id, discountPct: 100.5 }).expect(400);
    await addItem(list.id, { productId: tn1.id, fixedPrice: -1 }).expect(400);
    await addItem(list.id, { productId: "nada", fixedPrice: 1 }).expect(400);
    await addItem(list.id, { productId: tn1.id, fixedPrice: 80 }, comercial).expect(403);
    const fixed = (await addItem(list.id, { productId: tn1.id, fixedPrice: 80 }).expect(201)).body;
    expect(fixed).toMatchObject({ kind: "product", fixedPrice: 80, discountPct: null, product: { sku: "TN-1", salePrice: 100 }, category: null });
    expect((await addItem(list.id, { productId: tn1.id, discountPct: 5 }).expect(409)).body.message).toBe("Esse produto já tem uma regra nesta lista");
    const cat = (await addItem(list.id, { categoryId: toners.id, discountPct: 10 }).expect(201)).body;
    expect(cat).toMatchObject({ kind: "category", discountPct: 10, category: { name: "Toners" }, product: null });
    expect((await addItem(list.id, { categoryId: toners.id, discountPct: 12 }).expect(409)).body.message).toBe("Essa categoria já tem uma regra nesta lista");
    await addItem(escolas.id, { productId: tn1.id, fixedPrice: 70 }).expect(201); // noutra lista, pode

    // Mudar o valor: de preço fixo para desconto (com os dois de uma vez); nunca os dois nem nenhum.
    const path = `/price-lists/${list.id}/items/${fixed.id}`;
    expect((await api().patch(path).set("Authorization", backoffice).send({ fixedPrice: null, discountPct: 7.5 }).expect(200)).body).toMatchObject({ fixedPrice: null, discountPct: 7.5 });
    await api().patch(path).set("Authorization", backoffice).send({ fixedPrice: 10 }).expect(400);
    await api().patch(path).set("Authorization", backoffice).send({ discountPct: null }).expect(400);
    await api().patch(`/price-lists/${list.id}/items/${cat.id}`).set("Authorization", backoffice).send({ fixedPrice: 3 }).expect(400);
    await api().patch(`/price-lists/${escolas.id}/items/${cat.id}`).set("Authorization", backoffice).send({ discountPct: 3 }).expect(404);
    const tn2Fixed = (await addItem(list.id, { productId: tn2.id, fixedPrice: 45 }).expect(201)).body;
    // Mudar só o desconto (para nada) mantém o preço fixo que lá estava.
    expect((await api().patch(`/price-lists/${list.id}/items/${tn2Fixed.id}`).set("Authorization", backoffice).send({ discountPct: null }).expect(200)).body).toMatchObject({ fixedPrice: 45, discountPct: null });

    // Ver é para todos; pesquisa e paginação.
    const all = (await api().get("/price-lists").set("Authorization", leitura).expect(200)).body;
    expect(all.items.map((l: { name: string }) => l.name)).toEqual(["Escolas", "Revendedores"]);
    expect(all.items[1]).toMatchObject({ itemCount: 3, companyCount: 0 });
    expect((await api().get("/price-lists?search=revend").set("Authorization", leitura).expect(200)).body.items).toHaveLength(1);
    expect((await api().get("/price-lists?active=false").set("Authorization", leitura).expect(200)).body.items.map((l: { name: string }) => l.name)).toEqual(["Escolas"]);
    const page1 = (await api().get(`/price-lists/${list.id}/items?limit=2`).set("Authorization", leitura).expect(200)).body;
    expect(page1.items).toHaveLength(2);
    const page2 = (await api().get(`/price-lists/${list.id}/items?limit=2&cursor=${page1.nextCursor}`).set("Authorization", leitura).expect(200)).body;
    expect(page2).toMatchObject({ nextCursor: null });
    expect(page2.items).toHaveLength(1);
    const byName = (q: string) => api().get(`/price-lists/${list.id}/items?${q}`).set("Authorization", leitura).expect(200);
    expect((await byName("search=tn-2")).body.items.map((i: { product: { sku: string } }) => i.product.sku)).toEqual(["TN-2"]);
    expect((await byName("search=toner")).body.items.map((i: { kind: string }) => i.kind)).toEqual(["category"]);
    expect((await byName("search=produto")).body.items.map((i: { kind: string }) => i.kind)).toEqual(["product", "product"]);
    expect((await byName("kind=category")).body.items).toHaveLength(1);

    // Alterar a lista; apagar uma regra.
    await api().patch(`/price-lists/${escolas.id}`).set("Authorization", backoffice).send({ name: "REVENDEDORES" }).expect(409);
    expect((await api().patch(`/price-lists/${escolas.id}`).set("Authorization", backoffice).send({ active: true, notes: null }).expect(200)).body).toMatchObject({ active: true, notes: null });
    await api().delete(`/price-lists/${list.id}/items/${cat.id}`).set("Authorization", backoffice).expect(204);
    await api().delete(`/price-lists/${list.id}/items/${cat.id}`).set("Authorization", backoffice).expect(404);

    // A base de dados guarda as mesmas regras.
    const raw = (sql: string) => prisma().$executeRawUnsafe(sql);
    await expect(raw(`INSERT INTO "PriceListItem" ("id","priceListId","productId","categoryId","discountPct","updatedAt") VALUES ('x1','${list.id}','${tn1.id}','${toners.id}',5,now())`)).rejects.toThrow(/PriceListItem_alvo/);
    await expect(raw(`INSERT INTO "PriceListItem" ("id","priceListId","categoryId","fixedPrice","updatedAt") VALUES ('x2','${escolas.id}','${toners.id}',5,now())`)).rejects.toThrow(/PriceListItem_valor/);
    await expect(raw(`INSERT INTO "PriceListItem" ("id","priceListId","productId","fixedPrice","discountPct","updatedAt") VALUES ('x3','${escolas.id}','${tn2.id}',5,5,now())`)).rejects.toThrow(/PriceListItem_valor/);
    await expect(raw(`INSERT INTO "PriceListItem" ("id","priceListId","productId","discountPct","updatedAt") VALUES ('x4','${escolas.id}','${tn2.id}',0,now())`)).rejects.toThrow(/PriceListItem_limites/);
    await expect(raw(`INSERT INTO "PriceList" ("id","name","nameKey","updatedAt") VALUES ('x5',' ','x5',now())`)).rejects.toThrow(/PriceList_nome/);

    const actions = (await prisma().auditEvent.findMany({ where: { action: { startsWith: "price_list." } } })).map((e) => e.action);
    expect(new Set(actions)).toEqual(new Set(["price_list.created", "price_list.item_added", "price_list.item_updated", "price_list.updated", "price_list.item_removed"]));
  });

  it("a lista do cliente: só com a área, nota na timeline; o preço de cada produto", async () => {
    const { tn1, tn2, tn3, papel, list, company: c } = await setup();
    const outra = await company("Sem lista");

    await assign(outra.id, list.id, comercial).expect(403);
    await assign(outra.id, "nada").expect(400);
    await assign("nada", list.id).expect(404);
    expect((await api().get(`/price-lists/company/${c.id}`).set("Authorization", leitura).expect(200)).body).toEqual({ priceList: { id: list.id, name: "Revendedores", active: true } });
    expect((await api().get(`/price-lists/company/${outra.id}`).set("Authorization", leitura).expect(200)).body).toEqual({ priceList: null });
    const escolas = (await newList({ name: "Escolas" }).expect(201)).body;
    await assign(outra.id, escolas.id).expect(200);
    await assign(outra.id, list.id).expect(200);
    await assign(outra.id, list.id).expect(200); // igual: sem nota
    await assign(outra.id, null).expect(200);
    expect(await notes("COMPANY", outra.id)).toEqual(
      expect.arrayContaining(["Lista de preços: «Escolas»", "Lista de preços: «Revendedores» (era «Escolas»)", "Lista de preços retirada (era «Revendedores»)"]),
    );
    expect((await notes("COMPANY", outra.id)).filter((n) => n.startsWith("Lista de preços"))).toHaveLength(3);
    expect((await api().get(`/price-lists/${list.id}/companies`).set("Authorization", leitura).expect(200)).body.items.map((x: { name: string }) => x.name)).toEqual(["Gráfica Central"]);
    const clients = (await api().get(`/price-lists/${list.id}/companies?search=central`).set("Authorization", leitura).expect(200)).body;
    expect(clients).toEqual({ items: [{ id: c.id, name: "Gráfica Central", taxId: "503504564", city: null }], nextCursor: null });

    // O preço: fixo; desconto do produto; desconto da categoria; sem regra; sem lista.
    const q = (productId: string, companyId = c.id) => price(`productId=${productId}&companyId=${companyId}`);
    expect(await q(tn1.id)).toEqual({ unitPrice: 80, discountPct: 0, source: { priceListId: list.id, priceListName: "Revendedores", kind: "product_price" }, text: "preço da lista «Revendedores»" });
    expect(await q(tn2.id)).toMatchObject({ unitPrice: 50, discountPct: 15, source: { kind: "product_discount" } });
    expect(await q(tn3.id)).toMatchObject({ unitPrice: 20, discountPct: 10, source: { kind: "category_discount" }, text: "desconto da lista «Revendedores» na categoria (−10 %)" });
    expect(await q(papel.id)).toEqual({ unitPrice: 4, discountPct: 0, source: null, text: null });
    expect(await q(tn1.id, outra.id)).toMatchObject({ unitPrice: 100, discountPct: 0, source: null });
    expect(await price(`productId=${tn1.id}`)).toMatchObject({ unitPrice: 100, source: null });
    // Sem empresa: a do contacto.
    const contact = (await api().post("/contacts").set("Authorization", admin).send({ name: "Rui", companyId: c.id }).expect(201)).body;
    expect(await price(`productId=${tn1.id}&contactId=${contact.id}`)).toMatchObject({ unitPrice: 80 });
    await api().get(`/price-lists/price?productId=nada`).set("Authorization", comercial).expect(404);
  });

  it("linhas das propostas e encomendas: sem preço, o da lista (com a nota); com preço, o do pedido", async () => {
    const { tn1, tn2, tn3, company: c } = await setup();

    const p = (await api().post("/proposals").set("Authorization", comercial).send({ title: "Toners", companyId: c.id }).expect(201)).body;
    const pl = (body: Record<string, unknown>) => api().post(`/proposals/${p.id}/lines`).set("Authorization", comercial).send({ quantity: 2, ...body }).expect(201);
    await pl({ productId: tn1.id });
    await pl({ productId: tn3.id });
    await pl({ productId: tn2.id, unitPrice: 49 }); // preço à mão: sem lista, sem desconto
    await pl({ productId: tn1.id, discountPct: 3 }); // preço fixo da lista, desconto do pedido
    await pl({ productId: tn3.id, discountPct: 0 }); // desconto do pedido: a lista não entra
    const lines = (await prisma().proposalLine.findMany({ where: { proposalId: p.id }, orderBy: { position: "asc" } })).map((l) => [Number(l.unitPrice), Number(l.discountPct), Number(l.lineTotal)]);
    expect(lines).toEqual([
      [80, 0, 160],
      [20, 10, 36],
      [49, 0, 98],
      [80, 3, 155.2],
      [20, 0, 40],
    ]);
    const pn = (await notes("PROPOSAL", p.id)).filter((n) => n.startsWith("Linha acrescentada"));
    expect(pn[0]).toMatch(/ \(preço da lista «Revendedores»\)$/);
    expect(pn[1]).toMatch(/ \(desconto da lista «Revendedores» na categoria \(−10 %\)\)$/);
    expect(pn[2]).not.toMatch(/lista/);
    expect(pn[3]).toMatch(/ \(preço da lista «Revendedores»\)$/);
    expect(pn[4]).not.toMatch(/lista/);

    // Proposta só com o contacto: a empresa do contacto.
    const contact = (await api().post("/contacts").set("Authorization", admin).send({ name: "Rui", companyId: c.id }).expect(201)).body;
    const pc = (await api().post("/proposals").set("Authorization", comercial).send({ title: "Só contacto", contactId: contact.id }).expect(201)).body;
    await api().post(`/proposals/${pc.id}/lines`).set("Authorization", comercial).send({ quantity: 1, productId: tn2.id }).expect(201);
    expect(await prisma().proposalLine.findFirstOrThrow({ where: { proposalId: pc.id } })).toMatchObject({ discountPct: expect.anything() });
    expect(Number((await prisma().proposalLine.findFirstOrThrow({ where: { proposalId: pc.id } })).discountPct)).toBe(15);

    // Encomenda.
    const o = (await api().post("/orders").set("Authorization", backoffice).send({ companyId: c.id }).expect(201)).body;
    await api().post(`/orders/${o.id}/lines`).set("Authorization", backoffice).send({ quantity: 1, productId: tn2.id }).expect(201);
    await api().post(`/orders/${o.id}/lines`).set("Authorization", backoffice).send({ quantity: 1, productId: tn1.id, unitPrice: 90 }).expect(201);
    const ol = (await prisma().salesOrderLine.findMany({ where: { orderId: o.id }, orderBy: { position: "asc" } })).map((l) => [Number(l.unitPrice), Number(l.discountPct)]);
    expect(ol).toEqual([
      [50, 15],
      [90, 0],
    ]);
    expect((await notes("ORDER", o.id)).find((n) => n.startsWith("Linha acrescentada"))).toMatch(/ \(desconto da lista «Revendedores» \(−15 %\)\)$/);

    // Mudar a lista não muda as linhas que já existem.
    await api().delete(`/price-lists/${(await prisma().priceList.findFirstOrThrow()).id}`).set("Authorization", backoffice).expect(200);
    expect(Number((await prisma().salesOrderLine.findFirstOrThrow({ where: { orderId: o.id, position: 0 } })).discountPct)).toBe(15);
  });

  it("API pública: linha sem unit_price usa a lista do cliente; com unit_price, o que veio", async () => {
    await setup();
    const key = (await api().post("/api-keys").set("Authorization", admin).send({ name: "Loja", scopes: ["orders:write", "orders:read"], rateLimitPerMinute: 1000 }).expect(201)).body.key as string;
    const data = (
      await api()
        .post("/api/v1/orders")
        .set({ Authorization: `Bearer ${key}`, "Idempotency-Key": "pedido-lista-1" })
        .send({ customer: { tax_id: "503504564" }, lines: [{ sku: "TN-1", quantity: 1 }, { sku: "TN-3", quantity: 1 }, { sku: "TN-2", quantity: 1, unit_price: 47 }, { sku: "TN-3", quantity: 1, discount_pct: 2 }] })
        .expect(201)
    ).body.data;
    expect(data.lines.map((l: { unit_price: number; discount_pct: number }) => [l.unit_price, l.discount_pct])).toEqual([
      [80, 0],
      [20, 10],
      [47, 0],
      [20, 2],
    ]);
    const order = await prisma().salesOrder.findFirstOrThrow();
    const linesNote = (await notes("ORDER", order.id)).find((n) => n.startsWith("Linhas:"));
    expect(linesNote).toContain("(preço da lista «Revendedores»)");
    expect(linesNote).toContain("(desconto da lista «Revendedores» na categoria (−10 %))");
  });

  it("lista inativa ou módulo desligado: o preço de venda; apagar a lista deixa os clientes sem lista", async () => {
    const { tn1, list, company: c } = await setup();
    await api().patch(`/price-lists/${list.id}`).set("Authorization", backoffice).send({ active: false }).expect(200);
    expect(await price(`productId=${tn1.id}&companyId=${c.id}`)).toMatchObject({ unitPrice: 100, source: null });
    await api().patch(`/price-lists/${list.id}`).set("Authorization", backoffice).send({ active: true }).expect(200);

    await api().patch("/modules/listas-precos").set("Authorization", admin).send({ enabled: false }).expect(200);
    await api().get("/price-lists").set("Authorization", admin).expect(404);
    const p = (await api().post("/proposals").set("Authorization", comercial).send({ title: "Sem listas", companyId: c.id }).expect(201)).body;
    await api().post(`/proposals/${p.id}/lines`).set("Authorization", comercial).send({ quantity: 1, productId: tn1.id }).expect(201);
    expect(Number((await prisma().proposalLine.findFirstOrThrow({ where: { proposalId: p.id } })).unitPrice)).toBe(100);
    await api().patch("/modules/listas-precos").set("Authorization", admin).send({ enabled: true }).expect(200);

    expect((await api().delete(`/price-lists/${list.id}`).set("Authorization", comercial).expect(403)));
    expect((await api().delete(`/price-lists/${list.id}`).set("Authorization", backoffice).expect(200)).body).toEqual({ companies: 1 });
    expect((await prisma().company.findUniqueOrThrow({ where: { id: c.id } })).priceListId).toBeNull();
    expect(await prisma().priceListItem.count()).toBe(0);
    await api().get(`/price-lists/${list.id}`).set("Authorization", backoffice).expect(404);
    expect(await prisma().auditEvent.findFirst({ where: { action: "price_list.deleted", targetId: list.id } })).toBeTruthy();
    expect(await prisma().auditEvent.findFirst({ where: { action: "price_list.company_set", targetId: c.id } })).toBeTruthy();
  });
});
