import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { Role } from "@prisma/client";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { WebhooksService } from "../src/webhooks/webhooks.service";

// Fase 9h (docs/plano-fase-9-extras.md): aprovações das propostas e encomendas.
describe("Aprovações (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let adminId: string;
  let comercial: string;
  let comercialId: string;
  let gestor: string;
  let backoffice: string;
  let leitura: string;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    const a = await createUser(prisma(), "ADMINISTRADOR", "Ana Administradora");
    adminId = a.id;
    admin = await bearerFor(app, a);
    // Um segundo administrador decide os pedidos do primeiro.
    gestor = await bearerFor(app, await prisma().user.create({ data: { email: "gestor@e2e.test", name: "Gil Gestor", role: "ADMINISTRADOR", passwordHash: "sem-login" } }));
    const c = await createUser(prisma(), "COMERCIAL", "Carla Comercial");
    comercialId = c.id;
    comercial = await bearerFor(app, c);
    backoffice = await bearerFor(app, await createUser(prisma(), "BACKOFFICE", "Bruno Backoffice"));
    leitura = await bearerFor(app, await createUser(prisma(), "LEITURA_APENAS"));
    await api().patch("/modules/aprovacoes").set("Authorization", admin).send({ enabled: true }).expect(200);
  });

  afterAll(async () => {
    await app.close();
  });

  const company = async (name = "Gráfica São João") => (await api().post("/companies").set("Authorization", admin).send({ name }).expect(201)).body as { id: string };
  const policy = (type: "PROPOSAL" | "ORDER", body: Record<string, unknown>, auth = admin) => api().put(`/approvals/policies/${type}`).set("Authorization", auth).send(body);
  const newProposal = async (body: Record<string, unknown> = {}) => (await api().post("/proposals").set("Authorization", comercial).send({ title: "Renting de impressoras", ...body }).expect(201)).body as { id: string; code: string };
  const proposalLine = (id: string, body: Record<string, unknown>) => api().post(`/proposals/${id}/lines`).set("Authorization", comercial).send({ quantity: 1, vatRate: 23, ...body }).expect(201);
  const proposalStep = (id: string, action: string, auth = comercial) => api().post(`/proposals/${id}/${action}`).set("Authorization", auth).send({});
  const newOrder = async (companyId: string) => (await api().post("/orders").set("Authorization", backoffice).send({ companyId }).expect(201)).body as { id: string; code: string };
  const orderLine = (id: string, body: Record<string, unknown>) => api().post(`/orders/${id}/lines`).set("Authorization", backoffice).send({ quantity: 1, vatRate: 23, ...body }).expect(201);
  const check = async (type: "PROPOSAL" | "ORDER", id: string, auth = comercial) => (await api().get(`/approvals/check/${type}/${id}`).set("Authorization", auth).expect(200)).body;
  const pending = async (auth = admin, q = "") => (await api().get(`/approvals?status=pending${q}`).set("Authorization", auth).expect(200)).body.items as Array<Record<string, unknown> & { id: string }>;
  const decide = (id: string, action: "approve" | "reject" | "cancel", auth = gestor, note?: string) => api().post(`/approvals/${id}/${action}`).set("Authorization", auth).send(note === undefined ? {} : { note });
  const notes = async (entityType: "PROPOSAL" | "ORDER", id: string) => (await prisma().timelineEvent.findMany({ where: { entityType, entityId: id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((e) => e.description ?? "");
  const quickProposal = async (price: number, cost = 0, extra: Record<string, unknown> = {}) => {
    const c = await company();
    const p = await newProposal({ companyId: c.id, ...extra });
    await proposalLine(p.id, { description: "Impressora A3", unitPrice: price, unitCost: cost });
    return p;
  };

  it("regras: só o Administrador muda; a margem só nas propostas; o campo tem de ser sim/não do tipo; null apaga", async () => {
    expect((await api().get("/approvals/policies").set("Authorization", leitura).expect(200)).body).toEqual([
      { entityType: "PROPOSAL", amountAbove: null, marginBelow: null, flagField: null, selfApproval: false },
      { entityType: "ORDER", amountAbove: null, marginBelow: null, flagField: null, selfApproval: false },
    ]);
    await policy("PROPOSAL", { amountAbove: 1000 }, comercial).expect(403);
    await policy("ORDER", { marginBelow: 10 }).expect(400);
    await policy("PROPOSAL", { marginBelow: 101 }).expect(400);
    await policy("PROPOSAL", { amountAbove: -1 }).expect(400);
    await policy("NADA" as "ORDER", { amountAbove: 1 }).expect(400);
    const text = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "PROPOSAL", fieldLabel: "Nota", fieldType: "TEXT" }).expect(201)).body;
    const orderFlag = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "ORDER", fieldLabel: "Urgente", fieldType: "BOOLEAN" }).expect(201)).body;
    expect((await policy("PROPOSAL", { flagFieldId: text.id }).expect(400)).body.message).toBe("O campo escolhido tem de ser do tipo sim/não");
    expect((await policy("PROPOSAL", { flagFieldId: orderFlag.id }).expect(400)).body.message).toBe("O campo escolhido não é das propostas");
    const r = (await policy("PROPOSAL", { amountAbove: 1000.5, marginBelow: 15, selfApproval: true }).expect(200)).body;
    expect(r).toEqual({ entityType: "PROPOSAL", amountAbove: 1000.5, marginBelow: 15, flagField: null, selfApproval: true });
    expect((await policy("PROPOSAL", { amountAbove: null }).expect(200)).body).toMatchObject({ amountAbove: null, marginBelow: 15 });
    expect((await policy("ORDER", { flagFieldId: orderFlag.id }).expect(200)).body.flagField).toEqual({ id: orderFlag.id, label: "Urgente" });
    // Auditoria com os valores.
    expect(await prisma().auditEvent.findFirst({ where: { action: "approvals.policy_updated", targetId: "ORDER" } })).toBeTruthy();
    // Com o módulo desligado, nada.
    await api().patch("/modules/aprovacoes").set("Authorization", admin).send({ enabled: false }).expect(200);
    await api().get("/approvals/policies").set("Authorization", admin).expect(404);
  });

  it("proposta: preparar pede a aprovação; enviar bloqueia até aprovar; quem pediu não aprova; aprovada envia; timeline e negócio", async () => {
    await policy("PROPOSAL", { amountAbove: 1000 }).expect(200);
    const trigger = jest.spyOn(app.get(WebhooksService), "trigger");
    // Abaixo do valor: nada.
    const small = await quickProposal(1000);
    expect((await api().post("/approvals").set("Authorization", comercial).send({ entityType: "PROPOSAL", entityId: small.id }).expect(409)).body.message).toBe("A proposta não precisa de aprovação");
    await proposalStep(small.id, "prepare").expect(200);
    expect(await prisma().approvalRequest.count()).toBe(0);
    await proposalStep(small.id, "send").expect(200);

    const p = await quickProposal(1000.01);
    expect(await check("PROPOSAL", p.id)).toMatchObject({ enabled: true, needed: true, approved: false, latest: null, canRequest: true, amount: 1000.01 });
    // O técnico passa o guarda (escreve noutras áreas) mas não escreve nas propostas.
    const tecnico = await bearerFor(app, await createUser(prisma(), "TECNICO"));
    expect((await api().post("/approvals").set("Authorization", tecnico).send({ entityType: "PROPOSAL", entityId: p.id }).expect(403)).body.message).toBe("Pedir a aprovação é de quem escreve nas propostas");
    // Pedido à mão no rascunho: ao preparar não se faz outro (é o mesmo conteúdo).
    const manual = (await api().post("/approvals").set("Authorization", comercial).send({ entityType: "PROPOSAL", entityId: p.id }).expect(201)).body;
    await proposalStep(p.id, "prepare").expect(200);
    expect((await prisma().approvalRequest.findMany({ where: { proposalId: p.id } })).map((r) => [r.id, r.status])).toEqual([[manual.id, "PENDING"]]);
    await decide(manual.id, "cancel", comercial).expect(200);
    await proposalStep(p.id, "reopen").expect(200);
    await proposalStep(p.id, "prepare").expect(200);
    const [req] = await pending();
    expect(req).toMatchObject({
      entityType: "PROPOSAL",
      entity: { id: p.id, code: p.code, title: "Renting de impressoras", status: "READY", company: { name: "Gráfica São João" } },
      status: "PENDING",
      amount: 1000.01,
      requestedBy: { id: comercialId, name: "Carla Comercial" },
      decidedBy: null,
      current: true,
      canDecide: true,
      canCancel: true,
    });
    expect((req.reasons as Array<{ text: string }>)[0].text.replace(/\s/g, " ")).toBe("Valor 1000,01 € acima de 1000,00 €");
    expect(await check("PROPOSAL", p.id)).toMatchObject({ needed: true, approved: false, canRequest: false, latest: { id: req.id, status: "PENDING", canCancel: true, canDecide: false } });
    expect(trigger).toHaveBeenCalledWith("approval.requested", expect.objectContaining({ approvalId: req.id, entityType: "PROPOSAL", entityId: p.id, number: p.code, automatic: true }));

    const blocked = await proposalStep(p.id, "send").expect(409);
    expect(blocked.body.message.replace(/\s/g, " ")).toBe("A proposta precisa de aprovação antes de ser enviada (Valor 1000,01 € acima de 1000,00 €): o pedido está à espera de decisão");
    // Um segundo pedido igual: não.
    expect((await api().post("/approvals").set("Authorization", comercial).send({ entityType: "PROPOSAL", entityId: p.id }).expect(409)).body.message).toBe("Já há um pedido à espera de decisão");
    // Quem decide é a área «Aprovações»; recusar pede motivo.
    await decide(req.id, "approve", comercial).expect(403);
    await decide(req.id, "reject", gestor).expect(400);
    await decide(req.id, "reject", gestor, "   ").expect(400);
    const approved = (await decide(req.id, "approve", gestor, "Cliente estratégico").expect(200)).body;
    expect(approved).toMatchObject({ status: "APPROVED", decisionNote: "Cliente estratégico", decidedBy: { name: "Gil Gestor" }, current: true, canDecide: false, canCancel: false });
    await decide(req.id, "approve", gestor).expect(409);
    expect(trigger).toHaveBeenCalledWith("approval.decided", expect.objectContaining({ approvalId: req.id, status: "APPROVED", note: "Cliente estratégico" }));
    expect(await check("PROPOSAL", p.id)).toMatchObject({ approved: true, canRequest: false });
    await proposalStep(p.id, "send").expect(200);
    expect((await notes("PROPOSAL", p.id)).filter((n) => /^(Proposta (preparada|enviada)|Aprovação|Pedido)/.test(n)).map((n) => n.replace(/\s/g, " "))).toEqual([
      "Aprovação pedida: Valor 1000,01 € acima de 1000,00 €",
      "Proposta preparada",
      "Pedido de aprovação cancelado: Cancelado por quem o fez",
      "Proposta preparada",
      "Aprovação pedida (automaticamente): Valor 1000,01 € acima de 1000,00 €",
      "Aprovação concedida: Cliente estratégico",
      "Proposta enviada ao cliente",
    ]);
    expect(await prisma().auditEvent.findFirst({ where: { action: "approvals.approved", targetId: req.id } })).toBeTruthy();
    trigger.mockRestore();
  });

  it("a aprovação vale para o que foi aprovado: mudar o prazo depois anula-a; reabrir cancela o pendente; reaprovar o mesmo conteúdo serve", async () => {
    await policy("PROPOSAL", { amountAbove: 1000 }).expect(200);
    const p = await quickProposal(100, 0, { termMonths: 12 });
    await proposalLine(p.id, { description: "Renda", unitPrice: 80, billing: "MONTHLY" });
    // 100 + 80 × 12 = 1060.
    await proposalStep(p.id, "prepare").expect(200);
    let [req] = await pending();
    expect(req.amount).toBe(1060);
    await decide(req.id, "approve").expect(200);
    // O prazo muda-se na preparada: a aprovação deixa de valer.
    await api().patch(`/proposals/${p.id}`).set("Authorization", comercial).send({ termMonths: 24 }).expect(200);
    expect(await check("PROPOSAL", p.id)).toMatchObject({ approved: false, canRequest: true, amount: 2020, latest: { status: "APPROVED", current: false } });
    expect((await proposalStep(p.id, "send").expect(409)).body.message).toMatch(/: pede a aprovação na ficha$/);
    // Pede outra vez (com nota); com o prazo antigo de volta, a aprovação antiga voltava a valer: mas já há um pedido.
    req = (await api().post("/approvals").set("Authorization", comercial).send({ entityType: "PROPOSAL", entityId: p.id, note: " Prazo maior " }).expect(201)).body;
    expect(req).toMatchObject({ status: "PENDING", amount: 2020, requestNote: "Prazo maior" });
    // Mudar com o pedido pendente: decidir cancela-o (fica gravado) e diz que é preciso pedir outra vez.
    await api().patch(`/proposals/${p.id}`).set("Authorization", comercial).send({ termMonths: 36 }).expect(200);
    expect((await proposalStep(p.id, "send").expect(409)).body.message).toMatch(/: a proposta mudou depois do pedido: pede outra vez$/);
    expect((await decide(req.id, "approve").expect(409)).body.message).toBe("A proposta mudou depois do pedido: o pedido foi cancelado. Quem o fez tem de pedir outra vez.");
    expect(await prisma().approvalRequest.findUniqueOrThrow({ where: { id: req.id } })).toMatchObject({ status: "CANCELLED", pendingFor: null, decisionNote: "A proposta mudou depois do pedido", decidedById: null });
    // Volta ao prazo aprovado: a primeira aprovação vale outra vez (o conteúdo é o mesmo).
    await api().patch(`/proposals/${p.id}`).set("Authorization", comercial).send({ termMonths: 12 }).expect(200);
    expect(await check("PROPOSAL", p.id)).toMatchObject({ approved: true, canRequest: false });
    // Reabrir com um pendente cancela-o.
    await api().patch(`/proposals/${p.id}`).set("Authorization", comercial).send({ termMonths: 48 }).expect(200);
    req = (await api().post("/approvals").set("Authorization", comercial).send({ entityType: "PROPOSAL", entityId: p.id }).expect(201)).body;
    await proposalStep(p.id, "reopen").expect(200);
    expect(await prisma().approvalRequest.findUniqueOrThrow({ where: { id: req.id } })).toMatchObject({ status: "CANCELLED", decisionNote: "A proposta foi reaberta" });
    expect(await pending()).toEqual([]);
    // Uma linha a mais no rascunho e preparar: pede outra vez (automaticamente).
    await proposalLine(p.id, { description: "Instalação", unitPrice: 50 });
    await proposalStep(p.id, "prepare").expect(200);
    expect((await pending()).map((r) => r.amount)).toEqual([100 + 50 + 80 * 48]);
    // Enviada já não se pede.
    await proposalStep(p.id, "reopen").expect(200);
    await policy("PROPOSAL", { amountAbove: null }).expect(200);
    await proposalStep(p.id, "prepare").expect(200);
    await proposalStep(p.id, "send").expect(200);
    expect(await check("PROPOSAL", p.id)).toMatchObject({ needed: false, canRequest: false });
    await policy("PROPOSAL", { amountAbove: 1 }).expect(200);
    expect((await api().post("/approvals").set("Authorization", comercial).send({ entityType: "PROPOSAL", entityId: p.id }).expect(409)).body.message).toBe("A proposta já não está à espera de aprovação");
  });

  it("margem abaixo do mínimo (sem custos não conta); quem não vê custos não vê os números; recusar com o motivo", async () => {
    await policy("PROPOSAL", { marginBelow: 20 }).expect(200);
    // Sem custos: não dispara.
    const free = await quickProposal(500, 0);
    expect(await check("PROPOSAL", free.id)).toMatchObject({ needed: false, marginPct: null });
    // 500 com custo 420: 16 %.
    const p = await quickProposal(500, 420);
    expect(await check("PROPOSAL", p.id)).toMatchObject({ needed: true, marginPct: 16, reasons: [{ kind: "margin", text: "Margem 16,0 % abaixo de 20,0 %" }] });
    await proposalStep(p.id, "prepare").expect(200);
    const tecnico = await bearerFor(app, await createUser(prisma(), "TECNICO"));
    const seen = await check("PROPOSAL", p.id, tecnico);
    expect(seen).not.toHaveProperty("marginPct");
    expect(seen.reasons).toEqual([{ kind: "margin", text: "Margem abaixo do mínimo" }]);
    expect(seen.canRequest).toBe(false);
    const [mine] = await pending(tecnico);
    expect(mine).not.toHaveProperty("marginPct");
    expect(mine.reasons).toEqual([{ kind: "margin", text: "Margem abaixo do mínimo" }]);
    // A timeline não guarda a margem.
    expect(await notes("PROPOSAL", p.id)).toContain("Aprovação pedida (automaticamente): Margem abaixo do mínimo");
    const rejected = (await decide(mine.id, "reject", gestor, "  Margem curta demais ").expect(200)).body;
    expect(rejected).toMatchObject({ status: "REJECTED", decisionNote: "Margem curta demais" });
    expect((await proposalStep(p.id, "send").expect(409)).body.message).toMatch(/: pede a aprovação na ficha$/);
    // Depois de recusado pode pedir outra vez (o conteúdo é o mesmo, mas já não há pendente).
    expect(await check("PROPOSAL", p.id)).toMatchObject({ canRequest: true, latest: { status: "REJECTED" } });
    await api().get(`/approvals?status=decided`).set("Authorization", admin).expect(200).expect((r) => expect(r.body.items.map((x: { status: string }) => x.status)).toEqual(["REJECTED"]));
  });

  it("campo sim/não (calculado por fórmula) dispara; quem pediu só aprova com a regra a deixar; cancelar", async () => {
    const flag = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "PROPOSAL", fieldLabel: "Valor alto", fieldType: "BOOLEAN", rules: { computeFormula: 'CONTEM({titulo}; "urgente")' } }).expect(201)).body;
    await policy("PROPOSAL", { flagFieldId: flag.id }).expect(200);
    const short = await quickProposal(10, 0);
    expect(await check("PROPOSAL", short.id)).toMatchObject({ needed: false });
    const c = await company("Outra");
    const p = (await api().post("/proposals").set("Authorization", admin).send({ title: "Renting urgente", companyId: c.id }).expect(201)).body;
    await api().post(`/proposals/${p.id}/lines`).set("Authorization", admin).send({ description: "X", unitPrice: 1, quantity: 1, vatRate: 23 }).expect(201);
    expect(await check("PROPOSAL", p.id, admin)).toMatchObject({ needed: true, reasons: [{ kind: "field", text: "«Valor alto» está a sim" }] });
    await api().post(`/proposals/${p.id}/prepare`).set("Authorization", admin).send({}).expect(200);
    const [req] = await pending();
    expect(req).toMatchObject({ requestedBy: { id: adminId }, canDecide: false, canCancel: true });
    expect((await decide(req.id, "approve", admin).expect(403)).body.message).toBe("Quem pediu não pode aprovar nem recusar o próprio pedido");
    await policy("PROPOSAL", { selfApproval: true }).expect(200);
    expect((await pending())[0].canDecide).toBe(true);
    // Cancelar: só quem pediu ou quem aprova.
    await decide(req.id, "cancel", comercial).expect(403);
    expect((await decide(req.id, "cancel", admin).expect(200)).body).toMatchObject({ status: "CANCELLED", decisionNote: "Cancelado por quem o fez" });
    await decide(req.id, "cancel", admin).expect(409);
    await decide(req.id, "approve", admin).expect(409);
    // Pede outra vez e a regra deixa de pedir (sem campo): enviar passa e cancela o pendente que sobrou.
    const again = (await api().post("/approvals").set("Authorization", admin).send({ entityType: "PROPOSAL", entityId: p.id }).expect(201)).body;
    await policy("PROPOSAL", { flagFieldId: null }).expect(200);
    await api().post(`/proposals/${p.id}/send`).set("Authorization", admin).send({}).expect(200);
    expect(await prisma().approvalRequest.findUniqueOrThrow({ where: { id: again.id } })).toMatchObject({ status: "CANCELLED", pendingFor: null, decisionNote: "Já não precisava de aprovação" });
  });

  it("encomenda: confirmar bloqueia; pedir na ficha (área das encomendas); aprovada confirma; cancelar a encomenda cancela o pendente", async () => {
    await policy("ORDER", { amountAbove: 100 }).expect(200);
    const c = await company();
    const o = await newOrder(c.id);
    await orderLine(o.id, { description: "Toner", unitPrice: 100.01 });
    expect((await api().post(`/orders/${o.id}/confirm`).set("Authorization", backoffice).send({}).expect(409)).body.message.replace(/\s/g, " ")).toBe(
      "A encomenda precisa de aprovação antes de ser confirmada (Valor 100,01 € acima de 100,00 €): pede a aprovação na ficha",
    );
    // Pedir: área das encomendas (o comercial também escreve nas encomendas; a leitura não).
    await api().post("/approvals").set("Authorization", leitura).send({ entityType: "ORDER", entityId: o.id }).expect(403);
    await api().post("/approvals").set("Authorization", backoffice).send({ entityType: "ORDER", entityId: "nao-existe" }).expect(404);
    const req = (await api().post("/approvals").set("Authorization", backoffice).send({ entityType: "ORDER", entityId: o.id }).expect(201)).body;
    expect(req).toMatchObject({ entityType: "ORDER", entity: { id: o.id, code: o.code, title: null, status: "DRAFT" }, amount: 100.01 });
    expect(await notes("ORDER", o.id)).toContain("Aprovação pedida: Valor 100,01\u00a0€ acima de 100,00\u00a0€");
    // Mudar uma linha: o pedido já não é para isto.
    await orderLine(o.id, { description: "Portes", unitPrice: 5 });
    expect((await api().get(`/approvals/${req.id}`).set("Authorization", admin).expect(200)).body.current).toBe(false);
    await decide(req.id, "approve").expect(409);
    const again = (await api().post("/approvals").set("Authorization", backoffice).send({ entityType: "ORDER", entityId: o.id }).expect(201)).body;
    await decide(again.id, "approve").expect(200);
    await api().post(`/orders/${o.id}/confirm`).set("Authorization", backoffice).send({}).expect(200);
    // Confirmada: já não se pede.
    expect(await check("ORDER", o.id, backoffice)).toMatchObject({ approved: true, canRequest: false });

    const o2 = await newOrder(c.id);
    await orderLine(o2.id, { description: "Toner", unitPrice: 500 });
    const r2 = (await api().post("/approvals").set("Authorization", backoffice).send({ entityType: "ORDER", entityId: o2.id }).expect(201)).body;
    await api().post(`/orders/${o2.id}/cancel`).set("Authorization", backoffice).send({ reason: "Cliente desistiu" }).expect(200);
    expect(await prisma().approvalRequest.findUniqueOrThrow({ where: { id: r2.id } })).toMatchObject({ status: "CANCELLED", decisionNote: "A encomenda foi cancelada" });
    // Filtros.
    expect(await pending(admin, "&entityType=PROPOSAL")).toEqual([]);
    expect((await api().get("/approvals?status=decided&entityType=ORDER&mine=true").set("Authorization", backoffice).expect(200)).body.items).toHaveLength(3);
    expect((await api().get("/approvals?status=decided&mine=true").set("Authorization", comercial).expect(200)).body.items).toHaveLength(0);
    expect((await api().get("/approvals/count").set("Authorization", leitura).expect(200)).body).toEqual({ pending: 0 });
  });

  it("encomenda da API com confirm e acima do valor: fica em rascunho com o pedido; módulo desligado: nada bloqueia", async () => {
    await policy("ORDER", { amountAbove: 50 }).expect(200);
    const product = (await api().post("/products").set("Authorization", admin).send({ sku: "TN-1", name: "Toner preto", salePrice: 45.9, vatRate: 23 }).expect(201)).body;
    void product;
    const key = (await api().post("/api-keys").set("Authorization", admin).send({ name: "Loja", scopes: ["orders:write", "orders:read"], rateLimitPerMinute: 1000 }).expect(201)).body.key as string;
    const post = (lines: Array<Record<string, unknown>>, idem: string) =>
      api().post("/api/v1/orders").set({ Authorization: `Bearer ${key}`, "Idempotency-Key": idem }).send({ confirm: true, customer: { name: "Ana", email: "ana@mail.pt" }, lines });
    const small = (await post([{ sku: "TN-1", quantity: 1 }], "pedido-aprov-1").expect(201)).body.data;
    expect(small.status).toBe("CONFIRMED");
    const big = (await post([{ sku: "TN-1", quantity: 2 }], "pedido-aprov-2").expect(201)).body.data;
    expect(big.status).toBe("DRAFT");
    const order = await prisma().salesOrder.findFirstOrThrow({ where: { status: "DRAFT" } });
    expect(await notes("ORDER", order.id)).toEqual(expect.arrayContaining([expect.stringMatching(/^Aprovação pedida \(automaticamente\): Valor 91,80\s€ acima de 50,00\s€$/), "Fica em rascunho à espera de aprovação (confirma-se depois de aprovada)"]));
    const [req] = await pending();
    await decide(req.id, "approve").expect(200);
    await api().post(`/orders/${order.id}/confirm`).set("Authorization", backoffice).send({}).expect(200);

    // O módulo das encomendas desligado: a regra delas não conta (a ficha diz que não precisa).
    const draft = await newOrder((await company("Terceira")).id);
    await orderLine(draft.id, { description: "Toner", unitPrice: 1000 });
    expect(await check("ORDER", draft.id, backoffice)).toMatchObject({ enabled: true, needed: true });
    await api().patch("/modules/encomendas").set("Authorization", admin).send({ enabled: false }).expect(200);
    expect(await check("ORDER", draft.id, backoffice)).toMatchObject({ enabled: false, needed: false, reasons: [] });
    await api().post("/approvals").set("Authorization", backoffice).send({ entityType: "ORDER", entityId: draft.id }).expect(400);
    await api().patch("/modules/encomendas").set("Authorization", admin).send({ enabled: true }).expect(200);

    // Desligado: nem pede, nem bloqueia; as rotas dão 404.
    await api().patch("/modules/aprovacoes").set("Authorization", admin).send({ enabled: false }).expect(200);
    const c = await company();
    const o = await newOrder(c.id);
    await orderLine(o.id, { description: "Toner", unitPrice: 1000 });
    await api().post(`/orders/${o.id}/confirm`).set("Authorization", backoffice).send({}).expect(200);
    await api().get(`/approvals/check/ORDER/${o.id}`).set("Authorization", backoffice).expect(404);
  });

  it("a base de dados guarda as regras: um pendente por registo, exatamente um registo, recusa com motivo", async () => {
    const c = await company();
    const o = await newOrder(c.id);
    const base = { entityType: "ORDER" as const, orderId: o.id, amount: 1, fingerprint: "x" };
    await prisma().approvalRequest.create({ data: { ...base, pendingFor: o.id } });
    await expect(prisma().approvalRequest.create({ data: { ...base, pendingFor: o.id } })).rejects.toThrow();
    await expect(prisma().approvalRequest.create({ data: { ...base, status: "APPROVED", decidedAt: new Date(), pendingFor: o.id } })).rejects.toThrow();
    await expect(prisma().approvalRequest.create({ data: { ...base, status: "APPROVED" } })).rejects.toThrow();
    await expect(prisma().approvalRequest.create({ data: { ...base, status: "REJECTED", decidedAt: new Date(), decisionNote: " " } })).rejects.toThrow();
    await expect(prisma().approvalRequest.create({ data: { ...base, entityType: "PROPOSAL", status: "CANCELLED", decidedAt: new Date() } })).rejects.toThrow();
    await expect(prisma().approvalRequest.create({ data: { ...base, status: "CANCELLED", decidedAt: new Date(), amount: -1 } })).rejects.toThrow();
    await prisma().approvalRequest.create({ data: { ...base, status: "REJECTED", decidedAt: new Date(), decisionNote: "Não" } });
    await expect(prisma().approvalPolicy.create({ data: { entityType: "ORDER", marginBelow: 5 } })).rejects.toThrow();
    // Apagar a encomenda leva os pedidos.
    await prisma().salesOrder.delete({ where: { id: o.id } });
    expect(await prisma().approvalRequest.count()).toBe(0);
  });
});
