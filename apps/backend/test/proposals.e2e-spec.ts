import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { Role } from "@prisma/client";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";

// Fase 8a (docs/plano-fase-8-propostas.md): propostas internas.
describe("Propostas internas (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let comercial: string;
  let comercialId: string;
  const as = async (role: Role) => bearerFor(app, await createUser(prisma(), role));

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR"));
    const user = await createUser(prisma(), "COMERCIAL", "Carla Comercial");
    comercialId = user.id;
    comercial = await bearerFor(app, user);
  });

  afterAll(async () => {
    await app.close();
  });

  const company = async (name = "Gráfica São João", body: Record<string, unknown> = {}) => (await api().post("/companies").set("Authorization", admin).send({ name, ...body }).expect(201)).body as { id: string };
  const contact = async (name: string, companyId?: string) => (await api().post("/contacts").set("Authorization", admin).send({ name, companyId }).expect(201)).body as { id: string };
  const newProduct = async (body: Record<string, unknown> = {}) =>
    (await api().post("/products").set("Authorization", admin).send({ sku: `p-${Math.random().toString(36).slice(2, 8)}`, name: "Impressora HL-L2865DW", salePrice: 220.32, vatRate: 23, ...body }).expect(201)).body as { id: string; sku: string };
  const supplierOf = async (productId: string, supplierId: string, body: Record<string, unknown>) =>
    api().post(`/products/${productId}/suppliers`).set("Authorization", admin).send({ companyId: supplierId, ...body }).expect(201);
  const newProposal = async (body: Record<string, unknown>, auth = comercial) => (await api().post("/proposals").set("Authorization", auth).send({ title: "Renting de impressoras", ...body }).expect(201)).body;
  const addLine = (id: string, body: Record<string, unknown>, auth = comercial) => api().post(`/proposals/${id}/lines`).set("Authorization", auth).send(body);
  const step = (id: string, action: string, auth = comercial, body?: Record<string, unknown>) => api().post(`/proposals/${id}/${action}`).set("Authorization", auth).send(body ?? {});
  const get = async (id: string, auth = comercial) => (await api().get(`/proposals/${id}`).set("Authorization", auth).expect(200)).body;
  const notes = async (entityType: "PROPOSAL" | "DEAL", id: string) =>
    (await prisma().timelineEvent.findMany({ where: { entityType, entityId: id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((e) => e.description);
  const newDeal = async (body: Record<string, unknown> = {}) => {
    const pipeline = (await api().post("/pipelines").set("Authorization", admin).send({ name: `Vendas ${Math.random()}` }).expect(201)).body as { id: string; stages: Array<{ id: string }> };
    return (await api().post("/deals").set("Authorization", comercial).send({ title: "Renting escritório", pipelineId: pipeline.id, stageId: pipeline.stages[0].id, ...body }).expect(201)).body as { id: string };
  };
  const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

  it("cria o rascunho (validade +30 dias); linhas do catálogo com o custo do fornecedor e livres; únicas e mensais; totais, margem e contrato", async () => {
    const c = await company();
    const s1 = await company("Distribuidora Norte", { isSupplier: true });
    const s2 = await company("Papelaria Sul", { isSupplier: true });
    const printer = await newProduct();
    await supplierOf(printer.id, s1.id, { costPrice: 150, preferred: true });
    await supplierOf(printer.id, s2.id, { costPrice: 140 });
    const toner = await newProduct({ name: "Toner TN-2420", salePrice: 45.9 });
    await supplierOf(toner.id, s2.id, { costPrice: 30.1234, preferred: false });
    const paper = await newProduct({ name: "Papel A4", salePrice: 3.5 });
    // Dois fornecedores e nenhum preferido: não se adivinha (custo 0).
    const ink = await newProduct({ name: "Tinteiro", salePrice: 12 });
    await supplierOf(ink.id, s1.id, { costPrice: 8, preferred: false });
    await supplierOf(ink.id, s2.id, { costPrice: 7, preferred: false });

    const p = await newProposal({ companyId: c.id, termMonths: 48, externalReference: " ORC-2026-15 ", notes: "Cliente quer cor" });
    expect(p).toMatchObject({
      code: "PI-0001",
      status: "DRAFT",
      title: "Renting de impressoras",
      company: { id: c.id, name: "Gráfica São João" },
      validUntil: plusDays(30),
      termMonths: 48,
      externalReference: "ORC-2026-15",
      oneOff: { subtotal: 0, vatTotal: 0, total: 0, cost: 0, margin: 0, marginPct: null },
      monthly: { subtotal: 0, total: 0, cost: 0 },
      contract: { termMonths: 48, subtotal: 0, cost: 0, margin: 0 },
      seesCosts: true,
      lines: [],
    });

    // Do catálogo: referência, nome, preço, IVA e o custo do fornecedor PREFERIDO (não o mais barato).
    let r = (await addLine(p.id, { productId: printer.id, quantity: 1 }).expect(201)).body;
    expect(r.lines[0]).toMatchObject({ productId: printer.id, sku: printer.sku.toUpperCase(), description: "Impressora HL-L2865DW", billing: "ONE_OFF", unitPrice: 220.32, vatRate: 23, unitCost: 150, lineTotal: 220.32, lineCost: 150, margin: 70.32, marginPct: 31.9 });
    // O do único fornecedor, mesmo sem ser o preferido (4 casas no custo; o custo da linha a cêntimos).
    r = (await addLine(p.id, { productId: toner.id, quantity: 3, billing: "MONTHLY" }).expect(201)).body;
    expect(r.lines[1]).toMatchObject({ billing: "MONTHLY", unitCost: 30.1234, lineTotal: 137.7, lineCost: 90.37 });
    // Sem fornecedor: custo 0.
    r = (await addLine(p.id, { productId: paper.id, quantity: 2 }).expect(201)).body;
    expect(r.lines[2]).toMatchObject({ unitCost: 0, lineCost: 0, margin: 7, marginPct: 100 });
    const extra = (await addLine(p.id, { productId: printer.id, quantity: 1, unitCost: 99.5 }).expect(201)).body;
    expect(extra.lines[3]).toMatchObject({ unitCost: 99.5, lineCost: 99.5 });
    const twoSuppliers = (await addLine(p.id, { productId: ink.id, quantity: 1 }).expect(201)).body;
    expect(twoSuppliers.lines[4]).toMatchObject({ unitCost: 0, lineCost: 0 });
    for (const l of twoSuppliers.lines.slice(3)) await api().delete(`/proposals/${p.id}/lines/${l.id}`).set("Authorization", comercial).expect(200);

    // Livre, mensal, com desconto, custo à mão e a nota (o custo por página).
    r = (await addLine(p.id, { description: "Renting pack 500 B/N", billing: "MONTHLY", quantity: 1, unitPrice: 30.29, discountPct: 10, vatRate: 23, unitCost: 18.5, note: "Cópia extra B/N a 0,0329 €" }).expect(201)).body;
    expect(r.lines[3]).toMatchObject({ productId: null, sku: null, lineTotal: 27.26, lineCost: 18.5, note: "Cópia extra B/N a 0,0329 €" });

    // Únicos: 220,32 + 7 = 227,32 (custo 150); mensais: 137,7 + 27,26 = 164,96 (custo 108,87).
    expect(r.oneOff).toEqual({ subtotal: 227.32, vatTotal: 52.28, total: 279.6, cost: 150, margin: 77.32, marginPct: 34 });
    expect(r.monthly).toEqual({ subtotal: 164.96, vatTotal: 37.94, total: 202.9, cost: 108.87, margin: 56.09, marginPct: 34 });
    // Contrato de 48 meses: 227,32 + 164,96 × 48 = 8145,4; custo 150 + 108,87 × 48 = 5375,76.
    expect(r.contract).toEqual({ termMonths: 48, subtotal: 8145.4, cost: 5375.76, margin: 2769.64, marginPct: 34 });

    // Alterar recalcula (o que vem no pedido prevalece); retirar também.
    r = (await api().patch(`/proposals/${p.id}/lines/${r.lines[1].id}`).set("Authorization", comercial).send({ quantity: 2, unitCost: 25 }).expect(200)).body;
    expect(r.lines[1]).toMatchObject({ quantity: 2, lineTotal: 91.8, lineCost: 50 });
    expect(r.monthly).toMatchObject({ subtotal: 119.06, cost: 68.5 });
    r = (await api().delete(`/proposals/${p.id}/lines/${r.lines[2].id}`).set("Authorization", comercial).expect(200)).body;
    expect(r.oneOff).toMatchObject({ subtotal: 220.32, cost: 150 });
    expect(r.monthly).toMatchObject({ subtotal: 119.06, cost: 68.5 });
    expect(r.lines.map((l: { position: number }) => l.position)).toEqual([0, 1, 3]);

    // Os totais guardados batem com as linhas.
    const row = await prisma().proposal.findUniqueOrThrow({ where: { id: p.id } });
    expect([row.oneOffSubtotal, row.oneOffVat, row.oneOffTotal, row.oneOffCost, row.monthlySubtotal, row.monthlyVat, row.monthlyTotal, row.monthlyCost].map(Number)).toEqual([
      220.32, 50.67, 270.99, 150, 119.06, 27.38, 146.44, 68.5,
    ]);

    // Sem duração, não há total do contrato.
    expect((await api().patch(`/proposals/${p.id}`).set("Authorization", comercial).send({ termMonths: null }).expect(200)).body.contract).toBeNull();

    expect(await notes("PROPOSAL", p.id)).toEqual([
      "Proposta PI-0001 criada",
      `Linha acrescentada: 1 × Impressora HL-L2865DW (${printer.sku.toUpperCase()}) a 220,32 €`,
      `Linha acrescentada: 3 × Toner TN-2420 (${toner.sku.toUpperCase()}) a 45,90 € (mensal)`,
      `Linha acrescentada: 2 × Papel A4 (${paper.sku.toUpperCase()}) a 3,50 €`,
      `Linha acrescentada: 1 × Impressora HL-L2865DW (${printer.sku.toUpperCase()}) a 220,32 €`,
      `Linha acrescentada: 1 × Tinteiro (${ink.sku.toUpperCase()}) a 12,00 €`,
      `Linha retirada: 1 × Impressora HL-L2865DW (${printer.sku.toUpperCase()}) a 220,32 €`,
      `Linha retirada: 1 × Tinteiro (${ink.sku.toUpperCase()}) a 12,00 €`,
      "Linha acrescentada: 1 × Renting pack 500 B/N a 30,29 € −10% (mensal)",
      `Linha alterada: 3 × Toner TN-2420 (${toner.sku.toUpperCase()}) a 45,90 € (mensal) → 2 × Toner TN-2420 (${toner.sku.toUpperCase()}) a 45,90 € (mensal)`,
      `Linha retirada: 2 × Papel A4 (${paper.sku.toUpperCase()}) a 3,50 €`,
      "Sem duração do contrato",
    ]);
  });

  it("validações das linhas e do cabeçalho", async () => {
    const c = await company();
    const p = await newProposal({ companyId: c.id });
    await addLine(p.id, { quantity: 1, unitPrice: 1, vatRate: 23 }).expect(400); // sem descrição
    await addLine(p.id, { description: "X", quantity: 1, vatRate: 23 }).expect(400); // sem preço
    await addLine(p.id, { description: "X", quantity: 1, unitPrice: 1 }).expect(400); // sem IVA
    await addLine(p.id, { description: "X", quantity: 0, unitPrice: 1, vatRate: 23 }).expect(400);
    await addLine(p.id, { description: "X", quantity: 1, unitPrice: 1, vatRate: 23, discountPct: 101 }).expect(400);
    await addLine(p.id, { description: "X", quantity: 1, unitPrice: 1, vatRate: 23, unitCost: 1.00001 }).expect(400);
    await addLine(p.id, { description: "X", quantity: 1, unitPrice: 1, vatRate: 23, billing: "YEARLY" }).expect(400);
    // Grande demais para os totais: recusado, não um erro do servidor.
    await addLine(p.id, { description: "X", quantity: 99_999_999, unitPrice: 999_999_999, vatRate: 23 }).expect(400);
    const inactive = await newProduct({ active: false });
    await addLine(p.id, { productId: inactive.id, quantity: 1 }).expect(400);
    const noPrice = await newProduct({ salePrice: null });
    await addLine(p.id, { productId: noPrice.id, quantity: 1 }).expect(400);

    const gone = await createUser(prisma(), "BACKOFFICE", "Saiu");
    await prisma().user.update({ where: { id: gone.id }, data: { active: false } });
    await api().post("/proposals").set("Authorization", comercial).send({ title: "X", companyId: c.id, assigneeId: gone.id }).expect(400);
    await api().patch(`/proposals/${p.id}`).set("Authorization", comercial).send({ assigneeId: gone.id }).expect(400);

    // No máximo 200 linhas: com 199, a 200.ª entra e a 201.ª não.
    const many = await newProposal({ companyId: c.id });
    await prisma().proposalLine.createMany({
      data: Array.from({ length: 199 }, (_, i) => ({ proposalId: many.id, position: i, description: `L${i}`, quantity: 1, unitPrice: 0, vatRate: 0, lineTotal: 0, lineCost: 0 })),
    });
    await addLine(many.id, { description: "200.ª", quantity: 1, unitPrice: 1, vatRate: 23 }).expect(201);
    await addLine(many.id, { description: "201.ª", quantity: 1, unitPrice: 1, vatRate: 23 }).expect(400);

    await api().post("/proposals").set("Authorization", comercial).send({ title: "  ", companyId: c.id }).expect(400);
    await api().post("/proposals").set("Authorization", comercial).send({ companyId: c.id }).expect(400);
    for (const termMonths of [0, 121, 1.5]) await api().patch(`/proposals/${p.id}`).set("Authorization", comercial).send({ termMonths }).expect(400);
    await api().patch(`/proposals/${p.id}`).set("Authorization", comercial).send({ validUntil: "31/12/2026" }).expect(400);
    const r = (await api().patch(`/proposals/${p.id}`).set("Authorization", comercial).send({ validUntil: "2027-01-15", termMonths: 60, title: "Renting 60 meses" }).expect(200)).body;
    expect(r).toMatchObject({ validUntil: "2027-01-15", termMonths: 60, title: "Renting 60 meses" });
    expect((await notes("PROPOSAL", p.id)).slice(1)).toEqual(["Título: Renting 60 meses", "Válida até 15/01/2027", "Duração do contrato: 60 meses"]);

    // A base de dados também recusa o que o servidor recusa (CHECKs).
    await expect(prisma().$executeRaw`UPDATE "Proposal" SET "termMonths" = 0 WHERE "id" = ${p.id}`).rejects.toThrow(/Proposal_duracao/);
    await expect(prisma().$executeRaw`UPDATE "Proposal" SET "companyId" = NULL WHERE "id" = ${p.id}`).rejects.toThrow(/Proposal_tem_cliente/);
    await expect(prisma().$executeRaw`UPDATE "Proposal" SET "status" = 'SENT' WHERE "id" = ${p.id}`).rejects.toThrow(/Proposal_datas_do_estado/);
    await addLine(p.id, { description: "Instalação", quantity: 1, unitPrice: 45, vatRate: 23, unitCost: 20 }).expect(201);
    await expect(prisma().$executeRaw`UPDATE "ProposalLine" SET "lineTotal" = 1 WHERE "proposalId" = ${p.id}`).rejects.toThrow(/ProposalLine_contas/);
    await expect(prisma().$executeRaw`UPDATE "ProposalLine" SET "lineCost" = 1 WHERE "proposalId" = ${p.id}`).rejects.toThrow(/ProposalLine_contas/);
    await expect(prisma().$executeRaw`UPDATE "Proposal" SET "oneOffTotal" = 1 WHERE "id" = ${p.id}`).rejects.toThrow(/Proposal_totais/);
  });

  it("estados: preparar (com linha), reabrir, enviar, aceitar; rejeitar com motivo; o que já não muda; apagar só rascunhos; auditoria", async () => {
    const c = await company();
    const p = await newProposal({ companyId: c.id });
    await step(p.id, "prepare").expect(400); // sem linhas
    await addLine(p.id, { description: "Instalação", quantity: 1, unitPrice: 45, vatRate: 23 }).expect(201);
    await step(p.id, "send").expect(409); // de rascunho não se envia
    expect((await step(p.id, "prepare").expect(200)).body).toMatchObject({ status: "READY" });
    // Preparada: as linhas já não mudam; o cabeçalho sim; reabrir volta a rascunho.
    await addLine(p.id, { description: "X", quantity: 1, unitPrice: 1, vatRate: 23 }).expect(409);
    const outra = await company("Outra");
    await api().patch(`/proposals/${p.id}`).set("Authorization", comercial).send({ companyId: outra.id }).expect(409);
    await api().patch(`/proposals/${p.id}`).set("Authorization", comercial).send({ notes: "Revisto" }).expect(200);
    expect((await step(p.id, "reopen").expect(200)).body).toMatchObject({ status: "DRAFT", preparedAt: null });
    await addLine(p.id, { description: "Formação", quantity: 2, unitPrice: 30, vatRate: 23 }).expect(201);
    await step(p.id, "prepare").expect(200);
    await api().patch(`/proposals/${p.id}`).set("Authorization", comercial).send({ externalReference: "ORC-77" }).expect(200);
    const sent = (await step(p.id, "send").expect(200)).body;
    expect(sent).toMatchObject({ status: "SENT", externalReference: "ORC-77" });
    expect(sent.sentAt).toBeTruthy();
    await step(p.id, "reopen").expect(409);
    await api().delete(`/proposals/${p.id}`).set("Authorization", comercial).expect(409);
    await step(p.id, "reject").expect(400); // sem motivo
    expect((await step(p.id, "accept").expect(200)).body).toMatchObject({ status: "ACCEPTED" });
    await step(p.id, "reject", comercial, { reason: "Preço" }).expect(409);
    await api().patch(`/proposals/${p.id}`).set("Authorization", comercial).send({ notes: "x" }).expect(409);

    const q = await newProposal({ companyId: c.id, title: "Consumíveis" });
    await addLine(q.id, { description: "Toner", quantity: 1, unitPrice: 45, vatRate: 23 }).expect(201);
    await step(q.id, "prepare").expect(200);
    await step(q.id, "send").expect(200);
    expect((await step(q.id, "reject", comercial, { reason: "  Comprou noutro lado " }).expect(200)).body).toMatchObject({ status: "REJECTED", rejectReason: "Comprou noutro lado" });
    await step(q.id, "accept").expect(409);

    const draft = await newProposal({ companyId: c.id, title: "Rascunho" });
    await api().delete(`/proposals/${draft.id}`).set("Authorization", comercial).expect(204);
    await api().get(`/proposals/${draft.id}`).set("Authorization", comercial).expect(404);

    expect(await notes("PROPOSAL", p.id)).toEqual([
      "Proposta PI-0001 criada",
      "Linha acrescentada: 1 × Instalação a 45,00 €",
      "Proposta preparada",
      "Proposta reaberta (volta a rascunho)",
      "Linha acrescentada: 2 × Formação a 30,00 €",
      "Proposta preparada",
      "Referência externa: ORC-77",
      "Proposta enviada ao cliente (referência ORC-77)",
      "Proposta aceite pelo cliente",
    ]);
    const audit = await prisma().auditEvent.findMany({ where: { action: { startsWith: "proposal." } }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a) => [a.action, a.targetId])).toEqual([
      ["proposal.accepted", p.id],
      ["proposal.rejected", q.id],
      ["proposal.deleted", draft.id],
    ]);
  });

  it("cliente e negócio: cliente obrigatório; negócio do mesmo cliente; notas no negócio; apagar o negócio, a empresa, o contacto e o produto", async () => {
    const c = await company();
    const other = await company("Outra Lda");
    const ana = await contact("Ana", c.id);
    await api().post("/proposals").set("Authorization", comercial).send({ title: "X" }).expect(400);
    await api().post("/proposals").set("Authorization", comercial).send({ title: "X", companyId: other.id, contactId: ana.id }).expect(400); // contacto de outra empresa

    const deal = await newDeal({ companyId: c.id });
    await api().post("/proposals").set("Authorization", comercial).send({ title: "X", companyId: other.id, dealId: deal.id }).expect(400);
    await api().post("/proposals").set("Authorization", comercial).send({ title: "X", companyId: c.id, dealId: "nope" }).expect(400);
    // Pelo contacto também serve (o contacto do negócio).
    const byContact = await newDeal({ contactId: ana.id });
    await newProposal({ contactId: ana.id, dealId: byContact.id, title: "Pelo contacto" });
    // Um negócio sem cliente aceita-se.
    const loose = await newDeal();
    await newProposal({ companyId: other.id, dealId: loose.id, title: "Sem cliente no negócio" });

    const p = await newProposal({ companyId: c.id, contactId: ana.id, dealId: deal.id });
    expect(p).toMatchObject({ deal: { id: deal.id, title: "Renting escritório" }, contact: { id: ana.id } });
    await addLine(p.id, { description: "Instalação", quantity: 1, unitPrice: 45, vatRate: 23 }).expect(201);
    await step(p.id, "prepare").expect(200);
    await step(p.id, "send").expect(200);
    await step(p.id, "reject", comercial, { reason: "Preço" }).expect(200);
    expect(await notes("DEAL", deal.id)).toEqual([
      "Proposta PI-0003 «Renting de impressoras» criada",
      "Proposta PI-0003 «Renting de impressoras» preparada",
      "Proposta PI-0003 «Renting de impressoras» enviada ao cliente",
      "Proposta PI-0003 «Renting de impressoras» rejeitada pelo cliente: Preço",
    ]);

    // Mudar o negócio (em rascunho): nota nos dois.
    const d = await newProposal({ companyId: c.id, title: "Mudança" });
    const deal2 = await newDeal({ companyId: c.id });
    await api().patch(`/proposals/${d.id}`).set("Authorization", comercial).send({ dealId: deal2.id }).expect(200);
    await api().patch(`/proposals/${d.id}`).set("Authorization", comercial).send({ dealId: deal.id }).expect(200);
    expect(await notes("DEAL", deal2.id)).toEqual(["Proposta PI-0004 «Mudança» ligada a este negócio", "Proposta PI-0004 «Mudança» desligada deste negócio"]);
    await api().delete(`/proposals/${d.id}`).set("Authorization", comercial).expect(204);
    expect((await notes("DEAL", deal.id)).slice(-2)).toEqual(["Proposta PI-0004 «Mudança» ligada a este negócio", "Proposta PI-0004 «Mudança» apagada"]);

    // Filtro pelo negócio; apagar o negócio deixa a proposta sem ele.
    expect((await api().get("/proposals").query({ dealId: deal.id }).set("Authorization", comercial).expect(200)).body.items.map((x: { id: string }) => x.id)).toEqual([p.id]);
    await api().delete(`/deals/${deal.id}`).set("Authorization", admin).expect(204);
    expect((await get(p.id)).deal).toBeNull();

    // Empresa, contacto e produto com propostas não se apagam.
    await api().delete(`/companies/${c.id}`).set("Authorization", admin).expect(409);
    await api().delete(`/contacts/${ana.id}`).set("Authorization", admin).expect(409);
    const prod = await newProduct();
    const e = await newProposal({ companyId: other.id, title: "Com produto" });
    await addLine(e.id, { productId: prod.id, quantity: 1 }).expect(201);
    await api().delete(`/products/${prod.id}`).set("Authorization", admin).expect(409);
  });

  it("custos e margens só para quem tem a área «Propostas» ou «Catálogo»; escrever usa a área «Propostas»", async () => {
    const c = await company();
    const p = await newProposal({ companyId: c.id, termMonths: 12 });
    await addLine(p.id, { description: "Renting", billing: "MONTHLY", quantity: 1, unitPrice: 30, vatRate: 23, unitCost: 20 }).expect(201);

    const tecnico = await as("TECNICO");
    const seen = await get(p.id, tecnico);
    expect(seen.seesCosts).toBe(false);
    expect(seen.lines[0]).not.toHaveProperty("unitCost");
    expect(seen.lines[0]).not.toHaveProperty("lineCost");
    expect(seen.lines[0]).not.toHaveProperty("margin");
    expect(seen.monthly).toEqual({ subtotal: 30, vatTotal: 6.9, total: 36.9 });
    expect(seen.oneOff).not.toHaveProperty("cost");
    expect(seen.contract).toEqual({ termMonths: 12, subtotal: 360 });
    const listed = (await api().get("/proposals").set("Authorization", tecnico).expect(200)).body.items[0];
    expect(listed.monthly).not.toHaveProperty("margin");
    expect(JSON.stringify(listed)).not.toMatch(/"(unitCost|lineCost|cost|margin|marginPct)"/);

    // Técnico só vê.
    await api().post("/proposals").set("Authorization", tecnico).send({ title: "X", companyId: c.id }).expect(403);
    await addLine(p.id, { description: "X", quantity: 1, unitPrice: 1, vatRate: 23 }, tecnico).expect(403);
    await step(p.id, "prepare", tecnico).expect(403);
    await api().post("/proposals").set("Authorization", await as("LEITURA_APENAS")).send({ title: "X", companyId: c.id }).expect(403);

    // Backoffice (área «Catálogo») vê os custos mas não escreve propostas.
    const backoffice = await as("BACKOFFICE");
    expect((await get(p.id, backoffice)).lines[0]).toMatchObject({ unitCost: 20, margin: 10, marginPct: 33.3 });
    await api().post("/proposals").set("Authorization", backoffice).send({ title: "X", companyId: c.id }).expect(403);

    // A área é configurável: com ela (e sem a «Catálogo»), o Financeiro vê os custos e escreve; sem ela, nenhum dos dois.
    const financeiro = await as("FINANCEIRO");
    await api().patch("/permissions/catalog").set("Authorization", admin).send({ roles: ["ADMINISTRADOR"] }).expect(200);
    expect((await get(p.id, financeiro)).seesCosts).toBe(false);
    await api().patch("/permissions/proposals").set("Authorization", admin).send({ roles: ["ADMINISTRADOR", "COMERCIAL", "FINANCEIRO"] }).expect(200);
    expect((await get(p.id, financeiro)).seesCosts).toBe(true);
    await addLine(p.id, { description: "Y", quantity: 1, unitPrice: 1, vatRate: 23, unitCost: 1 }, financeiro).expect(201);
    await api().patch("/permissions/proposals").set("Authorization", admin).send({ roles: ["ADMINISTRADOR", "COMERCIAL"] }).expect(200);
    expect((await get(p.id, financeiro)).seesCosts).toBe(false);
    await addLine(p.id, { description: "Z", quantity: 1, unitPrice: 1, vatRate: 23, unitCost: 1 }, financeiro).expect(403);
  });

  it("módulo desligado → 404 (e os campos personalizados); sem «Produtos» só linhas livres; sem negócios não se liga a um negócio", async () => {
    const c = await company();
    const p = await newProposal({ companyId: c.id });
    const field = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "PROPOSAL", fieldLabel: "Concorrente", fieldType: "TEXT" }).expect(201)).body;
    await api().post("/custom-fields/values").set("Authorization", comercial).send({ entityType: "PROPOSAL", entityId: p.id, values: [{ customFieldId: field.id, value: "Ricoh" }] }).expect(201);
    await api().post("/custom-fields/values").set("Authorization", await as("TECNICO")).send({ entityType: "PROPOSAL", entityId: p.id, values: [{ customFieldId: field.id, value: "x" }] }).expect(403);

    await api().patch("/modules/propostas").set("Authorization", admin).send({ enabled: false }).expect(200);
    await api().get("/proposals").set("Authorization", admin).expect(404);
    await api().get("/custom-fields/values").query({ entityType: "PROPOSAL", entityId: p.id }).set("Authorization", admin).expect(404);
    await api().patch("/modules/propostas").set("Authorization", admin).send({ enabled: true }).expect(200);

    // Apagar o rascunho apaga os valores dos campos personalizados.
    await api().delete(`/proposals/${p.id}`).set("Authorization", comercial).expect(204);
    expect(await prisma().customFieldValue.count({ where: { entityType: "PROPOSAL", entityId: p.id } })).toBe(0);

    const prod = await newProduct();
    for (const m of ["faturacao", "compras", "encomendas", "stock", "produtos"]) await api().patch(`/modules/${m}`).set("Authorization", admin).send({ enabled: false }).expect(200);
    const q = await newProposal({ companyId: c.id });
    await addLine(q.id, { productId: prod.id, quantity: 1 }).expect(400);
    await addLine(q.id, { description: "Livre", quantity: 1, unitPrice: 5, vatRate: 23 }).expect(201);

    const deal = await newDeal({ companyId: c.id });
    await api().patch("/modules/deals").set("Authorization", admin).send({ enabled: false }).expect(200);
    await api().post("/proposals").set("Authorization", comercial).send({ title: "X", companyId: c.id, dealId: deal.id }).expect(400);
  });

  it("pesquisa (número, título, referência, cliente), filtros e paginação", async () => {
    const acme = await company("Acme Lda", { taxId: "509999990" });
    const beta = await company("Beta Papelaria");
    const a = await newProposal({ companyId: acme.id, title: "Renting Brother" });
    const b = await newProposal({ companyId: beta.id, title: "Consumíveis", externalReference: "ORC-2026-15", assigneeId: comercialId });
    const c = await newProposal({ companyId: beta.id, title: "Multifunções a cores" });
    await addLine(c.id, { description: "X", quantity: 1, unitPrice: 1, vatRate: 23 }).expect(201);
    await step(c.id, "prepare").expect(200);
    const list = async (query: Record<string, unknown>) => (await api().get("/proposals").query(query).set("Authorization", comercial).expect(200)).body;
    const ids = async (query: Record<string, unknown>) => (await list(query)).items.map((x: { id: string }) => x.id);

    expect(await ids({})).toEqual([c.id, b.id, a.id]);
    expect(await ids({ search: "PI-0002" })).toEqual([b.id]);
    expect(await ids({ search: "pi-0001" })).toEqual([a.id]);
    expect(await ids({ search: "PI3" })).toEqual([c.id]);
    expect(await ids({ search: "brother" })).toEqual([a.id]);
    expect(await ids({ search: "multifuncoes" })).toEqual([c.id]);
    expect(await ids({ search: "orc-2026" })).toEqual([b.id]);
    expect(await ids({ search: "509999990" })).toEqual([a.id]);
    expect(await ids({ search: "papelaria" })).toEqual([c.id, b.id]);
    expect(await ids({ status: "READY" })).toEqual([c.id]);
    expect(await ids({ companyId: acme.id })).toEqual([a.id]);
    expect(await ids({ assigneeId: comercialId })).toEqual([b.id]);
    await api().get("/proposals").query({ status: "NOPE" }).set("Authorization", comercial).expect(400);

    const first = await list({ limit: 2 });
    expect(first.items).toHaveLength(2);
    const second = await list({ limit: 2, cursor: first.nextCursor });
    expect([...first.items, ...second.items].map((x: { id: string }) => x.id)).toEqual([c.id, b.id, a.id]);
    expect(first.items[0]).toMatchObject({ code: "PI-0003", lineCount: 1, status: "READY" });
  });

  it("linhas em simultâneo: os totais batem sempre com as linhas (a proposta é bloqueada)", async () => {
    const c = await company();
    const p = await newProposal({ companyId: c.id });
    await Promise.all(
      Array.from({ length: 8 }, (_, i) => addLine(p.id, { description: `L${i}`, billing: i % 2 ? "MONTHLY" : "ONE_OFF", quantity: 1, unitPrice: 10 + i, vatRate: 23, unitCost: i }).expect(201)),
    );
    const r = await get(p.id);
    expect(r.lines).toHaveLength(8);
    expect(new Set(r.lines.map((l: { position: number }) => l.position)).size).toBe(8);
    // Únicos: 10+12+14+16 = 52 (custo 0+2+4+6 = 12); mensais: 11+13+15+17 = 56 (custo 1+3+5+7 = 16).
    expect(r.oneOff).toMatchObject({ subtotal: 52, cost: 12 });
    expect(r.monthly).toMatchObject({ subtotal: 56, cost: 16 });
  });
});
