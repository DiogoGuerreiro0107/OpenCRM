import { INestApplication } from "@nestjs/common";
import { Role } from "@prisma/client";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { ScopesService } from "../src/auth/scopes.service";
import { FieldRulesService } from "../src/field-rules/field-rules.service";

// Fase 10h4 (docs/plano-fase-10-modulos-adicionais.md): atendimento — converter em lead e em encomenda, e os indicadores.
describe("Atendimento: conversões e indicadores (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let adminId: string;
  let leitura: string;
  let bruno: { id: string; auth: string };
  let carla: { id: string; auth: string };
  let duarte: { id: string; auth: string };

  type Req = { id: string; code: string; status: string; lead: { id: string; name: string } | null; order: { id: string; code: string } | null };

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    await app.get(ScopesService).reload();
    await app.get(FieldRulesService).reload();
    const a = await createUser(prisma(), "ADMINISTRADOR", "Ana Admin");
    adminId = a.id;
    admin = await bearerFor(app, a);
    leitura = await bearerFor(app, await createUser(prisma(), "LEITURA_APENAS"));
    const person = async (name: string, role: Role) => {
      const u = await createUser(prisma(), role, name);
      return { id: u.id, auth: await bearerFor(app, u) };
    };
    bruno = await person("Bruno Comercial", "COMERCIAL");
    carla = await person("Carla Técnica", "TECNICO");
    duarte = await person("Duarte Backoffice", "BACKOFFICE");
    await setModule("atendimento", true);
  });

  afterAll(async () => {
    await app.close();
  });

  const setModule = (id: string, enabled: boolean) => api().patch(`/modules/${id}`).set("Authorization", admin).send({ enabled }).expect(200);
  /** Um pedido registado à mão ao balcão. */
  const manual = async (body: Record<string, unknown> = {}, auth = admin) =>
    (await api().post("/service-requests").set("Authorization", auth).send({ channel: "COUNTER", title: "Orçamento de toner", body: "Queria um orçamento.", ...body }).expect(201)).body as Req;
  const one = async (id: string, auth = admin) => (await api().get(`/service-requests/${id}`).set("Authorization", auth).expect(200)).body as Req;
  const convert = (kind: "lead" | "order", id: string, auth: string, body: Record<string, unknown> = {}) =>
    api().post(`/service-requests/${id}/convert-${kind}`).set("Authorization", auth).send(body);
  const notes = async (id: string) =>
    (await prisma().serviceRequestMessage.findMany({ where: { requestId: id, kind: "NOTE" }, orderBy: { createdAt: "asc" } })).map((m) => m.body);
  const customer = async () => {
    const company = await prisma().company.create({ data: { name: "Papelaria Sol" } });
    const contact = await prisma().contact.create({ data: { name: "Rui Contacto", email: "rui@sol.pt", phone: "210000000", companyId: company.id } });
    return { company, contact };
  };

  it("converter em lead: os dados do pedido, as regras dos campos, a tarefa de primeiro contacto, a nota e o evento; uma vez, e apagar desliga", async () => {
    await api().put("/field-rules/LEAD/name").set("Authorization", admin).send({ rules: { case: "UPPER" } }).expect(200);
    const r = await manual({ customerName: "Rui Cliente", customerEmail: "rui@cliente.pt", customerPhone: "912345678", assigneeId: bruno.id });

    const res = (await convert("lead", r.id, bruno.auth).expect(201)).body;
    expect(res.warning).toBeNull();
    expect(res.lead.name).toBe("RUI CLIENTE");
    expect(res.request).toMatchObject({ status: "DONE", lead: { id: res.lead.id, name: "RUI CLIENTE" }, order: null });
    const lead = await prisma().lead.findUniqueOrThrow({ where: { id: res.lead.id } });
    expect(lead).toMatchObject({ kind: "PERSON", email: "rui@cliente.pt", phone: "912345678", source: "Atendimento", responsavelId: bruno.id, companyId: null, contactId: null });
    expect(lead.notes).toBe(`Pedido de atendimento ${r.code}: Orçamento de toner\n\nQueria um orçamento.`);
    // A regra do sistema «Primeiro contacto da lead» correu, como em qualquer lead nova.
    expect(await prisma().workItem.count({ where: { leadId: lead.id } })).toBe(1);
    expect(await notes(r.id)).toEqual(["Convertido na lead «RUI CLIENTE»"]);
    const events = await prisma().timelineEvent.findMany({ where: { entityType: "LEAD", entityId: lead.id, type: "SYSTEM" } });
    expect(events.map((e) => [e.description, e.userId])).toEqual([[`Criada a partir do pedido de atendimento ${r.code}`, bruno.id]]);

    // Uma vez só.
    expect((await convert("lead", r.id, bruno.auth).expect(409)).body.message).toBe("O pedido já foi convertido na lead «RUI CLIENTE»");

    // Com empresa e contacto: lead de empresa (modo BOTH), ligada aos dois; sem resolver, com outro responsável.
    const { company, contact } = await customer();
    const r2 = await manual({ companyId: company.id, contactId: contact.id, assigneeId: bruno.id });
    const kept = (await convert("lead", r2.id, admin, { resolve: false, assigneeId: duarte.id }).expect(201)).body;
    expect(kept.request.status).toBe("PENDING");
    expect(await prisma().lead.findUniqueOrThrow({ where: { id: kept.lead.id } })).toMatchObject({
      kind: "COMPANY",
      name: "PAPELARIA SOL",
      companyName: "Papelaria Sol",
      companyId: company.id,
      contactId: contact.id,
      email: "rui@sol.pt",
      phone: "210000000",
      responsavelId: duarte.id,
    });

    // O responsável: tem de ser um utilizador ativo; sem ele, o do pedido (se ainda está ativo), senão quem converte.
    const r3 = await manual({ assigneeId: duarte.id });
    await convert("lead", r3.id, admin, { assigneeId: "x" }).expect(400);
    const gone = await createUser(prisma(), "FINANCEIRO", "Eva Saída");
    await prisma().user.update({ where: { id: gone.id }, data: { active: false } });
    expect((await convert("lead", r3.id, admin, { assigneeId: gone.id }).expect(400)).body.message).toBe("O responsável escolhido não existe ou está desativado");
    await prisma().user.update({ where: { id: duarte.id }, data: { active: false } });
    const fallback = (await convert("lead", r3.id, bruno.auth, { resolve: false }).expect(201)).body;
    expect((await prisma().lead.findUniqueOrThrow({ where: { id: fallback.lead.id } })).responsavelId).toBe(bruno.id);

    // Permissões: quem não escreve nas leads (o Técnico) nem no atendimento (Leitura).
    const r4 = await manual({ assigneeId: carla.id });
    expect((await convert("lead", r4.id, carla.auth).expect(403)).body.message).toBe("Converter em lead é de quem escreve nas leads");
    await convert("lead", r4.id, leitura).expect(403);
    // Só quem vê o pedido (o Comercial limitado aos seus não vê o da Carla).
    await app.get(ScopesService).set("workItems", "COMERCIAL", "OWN");
    const leadsBefore = await prisma().lead.count();
    await convert("lead", r4.id, bruno.auth).expect(404);
    expect(await prisma().lead.count()).toBe(leadsBefore);
    expect(await notes(r4.id)).toEqual([]);
    await app.get(ScopesService).set("workItems", "COMERCIAL", "ALL");
    // Sem escolher, o responsável é o do pedido (a Carla), não quem converte.
    const byAdmin = (await convert("lead", r4.id, admin, { resolve: false }).expect(201)).body;
    expect((await prisma().lead.findUniqueOrThrow({ where: { id: byAdmin.lead.id } })).responsavelId).toBe(carla.id);

    // Um pedido por email: a lead leva o texto do primeiro email; apagado (anonimização ou prazo), fica só a primeira linha.
    const account = await prisma().emailAccount.create({ data: { email: "info@globaltoner.pt", imapHost: "imap.info", imapPort: 993, smtpHost: "smtp.info", smtpPort: 465, username: "info", password: "x" } });
    const viaEmail = async (text: string, redacted: boolean) => {
      const req = await manual({ customerName: "Maria Email", customerEmail: "maria@mail.pt" });
      const mail = await prisma().emailMessage.create({
        data: { accountId: account.id, direction: "INBOUND", messageId: `<${req.id}@mail.pt>`, fromAddress: "maria@mail.pt", toAddresses: ["info@globaltoner.pt"], subject: "Orçamento", textBody: text, sentAt: new Date(), redactedAt: redacted ? new Date() : null },
      });
      await prisma().serviceRequestMessage.updateMany({ where: { requestId: req.id, kind: "INBOUND" }, data: { body: null, emailMessageId: mail.id } });
      const converted = (await convert("lead", req.id, admin, { resolve: false }).expect(201)).body;
      return { code: req.code, notes: (await prisma().lead.findUniqueOrThrow({ where: { id: converted.lead.id } })).notes };
    };
    const kept1 = await viaEmail("Texto do email.", false);
    expect(kept1.notes).toBe(`Pedido de atendimento ${kept1.code}: Orçamento de toner\n\nTexto do email.`);
    const gone1 = await viaEmail("Texto apagado.", true);
    expect(gone1.notes).toBe(`Pedido de atendimento ${gone1.code}: Orçamento de toner`);

    // Apagar a lead desliga: o pedido volta a poder converter-se.
    await api().delete(`/leads/${res.lead.id}`).set("Authorization", admin).expect(204);
    expect((await one(r.id)).lead).toBeNull();
    const again = (await convert("lead", r.id, admin, { resolve: false }).expect(201)).body;

    // Juntar leads duplicadas junta os pedidos de onde vieram; a exportação dos dados da lead lista-os.
    const twin = await manual({ customerName: "Rui Cliente", customerEmail: "rui@cliente.pt" });
    const twinLead = (await convert("lead", twin.id, admin, { resolve: false }).expect(201)).body.lead;
    await api().post("/duplicates/leads/merge").set("Authorization", admin).send({ targetId: again.lead.id, sourceIds: [twinLead.id] }).expect(200);
    expect((await one(twin.id)).lead).toEqual({ id: again.lead.id, name: "RUI CLIENTE" });
    const exported = (await api().get(`/leads/${again.lead.id}/personal-data`).set("Authorization", admin).expect(200)).body;
    expect(exported.linked["Pedidos de atendimento"]).toEqual([
      { id: r.id, title: "Rui Cliente" },
      { id: twin.id, title: "Rui Cliente" },
    ].sort((x, y) => x.id.localeCompare(y.id)));

    // Com o módulo «Leads» desligado, 400.
    const last = await manual();
    await setModule("leads", false);
    expect((await convert("lead", last.id, admin).expect(400)).body.message).toBe("O módulo «Leads» está desligado");
  });

  it("converter em encomenda: um rascunho com o cliente do pedido e as notas; precisa de cliente; uma vez, e apagar o rascunho desliga", async () => {
    const { company, contact } = await customer();

    const bare = await manual({ customerName: "Sem Ficha" });
    expect((await convert("order", bare.id, admin).expect(400)).body.message).toBe("Liga o pedido a uma empresa ou a um contacto: a encomenda precisa de cliente");

    // As regras dos campos das encomendas valem: notas curtas demais recusam a conversão, sem deixar nada a meio.
    const r = await manual({ companyId: company.id, contactId: contact.id, assigneeId: bruno.id });
    await api().put("/field-rules/ORDER/notes").set("Authorization", admin).send({ rules: { maxLength: 20 } }).expect(200);
    await convert("order", r.id, bruno.auth).expect(400);
    expect(await prisma().salesOrder.count()).toBe(0);
    expect(await one(r.id)).toMatchObject({ status: "PENDING", order: null });
    expect(await notes(r.id)).toEqual([]);
    await api().put("/field-rules/ORDER/notes").set("Authorization", admin).send({ rules: {} }).expect(200);

    const res = (await convert("order", r.id, bruno.auth).expect(201)).body;
    expect(res.order.code).toMatch(/^EN-\d{4}$/);
    expect(res.request).toMatchObject({ status: "DONE", order: { id: res.order.id, code: res.order.code }, lead: null });
    const order = await prisma().salesOrder.findUniqueOrThrow({ where: { id: res.order.id } });
    expect(order).toMatchObject({ status: "DRAFT", companyId: company.id, contactId: contact.id, assigneeId: bruno.id, createdById: bruno.id });
    expect(order.notes).toBe(`Pedido de atendimento ${r.code}: Orçamento de toner\n\nQueria um orçamento.`);
    expect(await notes(r.id)).toEqual([`Convertido na encomenda ${res.order.code}`]);
    const events = await prisma().timelineEvent.findMany({ where: { entityType: "ORDER", entityId: order.id }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => e.description)).toEqual([`Encomenda ${res.order.code} criada`, `Criada a partir do pedido de atendimento ${r.code}`]);
    expect((await convert("order", r.id, bruno.auth).expect(409)).body.message).toBe(`O pedido já foi convertido na encomenda ${res.order.code}`);

    // A lead e a encomenda do mesmo pedido: uma de cada.
    await convert("lead", r.id, bruno.auth, { resolve: false }).expect(201);
    expect(await one(r.id)).toMatchObject({ lead: { name: "Papelaria Sol" }, order: { code: res.order.code } });

    // Só com o contacto: a encomenda fica só com o contacto.
    const onlyContact = await manual({ contactId: contact.id });
    const c = (await convert("order", onlyContact.id, admin, { resolve: false }).expect(201)).body;
    expect(await prisma().salesOrder.findUniqueOrThrow({ where: { id: c.order.id } })).toMatchObject({ contactId: contact.id, companyId: null, assigneeId: adminId });

    // Permissões.
    const r2 = await manual({ companyId: company.id, assigneeId: carla.id });
    expect((await convert("order", r2.id, carla.auth).expect(403)).body.message).toBe("Converter em encomenda é de quem escreve nas encomendas");
    await convert("order", r2.id, leitura).expect(403);

    // Apagar o rascunho desliga.
    await api().delete(`/orders/${res.order.id}`).set("Authorization", admin).expect(204);
    expect((await one(r.id)).order).toBeNull();
    await convert("order", r.id, admin, { resolve: false }).expect(201);

    // Com o módulo «Encomendas» desligado, 400.
    const last = await manual({ companyId: company.id });
    await setModule("encomendas", false);
    expect((await convert("order", last.id, admin).expect(400)).body.message).toBe("O módulo «Encomendas» está desligado");
  });

  it("indicadores: recebidos, resolvidos, em aberto, primeira resposta, resolução, prazos, conversões, por canal e por pessoa; filtros e âmbito", async () => {
    const H = 3_600_000;
    const now = Date.now();
    const at = (ms: number) => new Date(now + ms);
    const { contact } = await customer();
    const rA = await manual({ assigneeId: bruno.id });
    const rB = await manual({ assigneeId: carla.id, contactId: contact.id });
    const rC = await manual({ assigneeId: bruno.id });
    const rD = await manual({ assigneeId: carla.id });
    const rE = await manual({ assigneeId: adminId });
    // Um Zé com um id que vem antes de todos: o desempate por pessoa é pelo nome, não pelo id.
    const ze = await prisma().user.create({ data: { id: "00000000-0000-4000-8000-000000000001", email: "ze@e2e.test", name: "Zé Último", role: "COMERCIAL", passwordHash: "x" } });
    const rF = await manual({ assigneeId: duarte.id });
    const rF2 = await manual({ assigneeId: ze.id });
    const rG = await manual({ assigneeId: duarte.id });
    // As conversões (agora, dentro do período): uma assistência, uma lead e uma encomenda.
    await api().post(`/service-requests/${rA.id}/convert`).set("Authorization", admin).send({ resolve: false }).expect(201);
    await convert("lead", rB.id, admin, { resolve: false }).expect(201);
    await convert("order", rB.id, admin, { resolve: false }).expect(201);
    // Uma lead convertida antes do período não conta.
    const oldLead = (await convert("lead", rD.id, admin, { resolve: false }).expect(201)).body.lead;
    await prisma().lead.update({ where: { id: oldLead.id }, data: { createdAt: at(-300 * H) } });

    const policy = (await api().post("/sla/policies").set("Authorization", admin).send({ name: "Prazos", businessHours: false, targets: [{ priority: "NORMAL", responseMinutes: 60, resolutionMinutes: 240 }] }).expect(201)).body;
    const slaPolicyId = policy.id as string;
    const setStatus = (id: string, status: "DONE" | "CANCELLED" | "IN_PROGRESS") => prisma().workItem.update({ where: { id }, data: { status } });
    const setRequest = (id: string, data: Record<string, unknown>) => prisma().serviceRequest.update({ where: { workItemId: id }, data });
    // A: email, há 3 dias, respondido em 2 h (fora do prazo de 1 h), resolvido agora (dentro do prazo).
    await setStatus(rA.id, "DONE");
    await setRequest(rA.id, { channel: "EMAIL", createdAt: at(-72 * H), firstResponseAt: at(-70 * H), respondedAt: at(-70 * H), slaPolicyId, responseRiskAt: at(-71.5 * H), responseDueAt: at(-71 * H), resolutionRiskAt: at(12 * H), resolutionDueAt: at(24 * H) });
    // B: WhatsApp, há 2 dias, respondido em 4 h (dentro do prazo de 8 h), à espera do cliente.
    await setStatus(rB.id, "IN_PROGRESS");
    await setRequest(rB.id, { channel: "WHATSAPP", createdAt: at(-48 * H), firstResponseAt: at(-44 * H), respondedAt: at(-44 * H), slaPolicyId, responseRiskAt: at(-41 * H), responseDueAt: at(-40 * H), awaiting: "CUSTOMER" });
    // C: telefone, ontem, sem resposta e com o prazo de resposta falhado.
    await setRequest(rC.id, { channel: "PHONE", createdAt: at(-24 * H), slaPolicyId, responseRiskAt: at(-2 * H), responseDueAt: at(-1 * H) });
    // D: email, há 20 dias (antes do período), respondido por escrito nesse dia, a sair de «Novo» há 2 h (no prazo) e
    // fechado sem resolver agora.
    await setStatus(rD.id, "CANCELLED");
    await setRequest(rD.id, { channel: "EMAIL", createdAt: at(-480 * H), firstResponseAt: at(-470 * H), respondedAt: at(-2 * H), slaPolicyId, responseRiskAt: at(-1.5 * H), responseDueAt: at(-1 * H) });
    // F e F2: ao balcão, há 20 dias, ainda em aberto (só contam no «agora»). G: formulário, há 20 dias, fechado sem resolver.
    for (const id of [rF.id, rF2.id]) await setRequest(id, { createdAt: at(-480 * H) });
    await setStatus(rG.id, "CANCELLED");
    await setRequest(rG.id, { channel: "FORM", createdAt: at(-480 * H), respondedAt: null });
    // E: WhatsApp, ontem, por atribuir, com o prazo de resposta em risco.
    await setRequest(rE.id, { channel: "WHATSAPP", createdAt: at(-24 * H), queuedAt: at(-24 * H), slaPolicyId, responseRiskAt: at(-1 * H), responseDueAt: at(1 * H) });

    const period = { from: at(-240 * H).toISOString(), to: at(1 * H).toISOString() };
    const get = async (query: Record<string, unknown> = {}, auth = admin) =>
      (await api().get("/service-requests/indicators").query({ ...period, ...query }).set("Authorization", auth).expect(200)).body;

    const all = await get({}, leitura);
    expect(all).toMatchObject({
      received: 4,
      resolved: 1,
      closed: 2,
      open: { total: 5, waitingUs: 4, waitingCustomer: 1, queued: 1 },
      firstResponse: { averageHours: 3, medianHours: 3, count: 2 },
      resolution: { averageHours: 72, medianHours: 72 },
      sla: { response: { met: 2, missed: 1, percent: 66.7 }, resolution: { met: 1, missed: 0, percent: 100 }, openAtRisk: 1, openBreached: 1 },
      conversions: { serviceCase: 1, lead: 1, order: 1 },
    });
    expect(all.byChannel).toEqual([
      { channel: "WHATSAPP", received: 2, resolved: 0, open: 2, firstResponseMedianHours: 4 },
      { channel: "EMAIL", received: 1, resolved: 1, open: 0, firstResponseMedianHours: 2 },
      { channel: "PHONE", received: 1, resolved: 0, open: 1, firstResponseMedianHours: null },
      { channel: "COUNTER", received: 0, resolved: 0, open: 2, firstResponseMedianHours: null },
    ]);
    expect(all.byPerson).toEqual([
      { user: { id: bruno.id, name: "Bruno Comercial" }, received: 2, resolved: 1, open: 1, firstResponseMedianHours: 2 },
      { user: { id: adminId, name: "Ana Admin" }, received: 1, resolved: 0, open: 1, firstResponseMedianHours: null },
      { user: { id: carla.id, name: "Carla Técnica" }, received: 1, resolved: 0, open: 1, firstResponseMedianHours: 4 },
      { user: { id: duarte.id, name: "Duarte Backoffice" }, received: 0, resolved: 0, open: 1, firstResponseMedianHours: null },
      { user: { id: ze.id, name: "Zé Último" }, received: 0, resolved: 0, open: 1, firstResponseMedianHours: null },
    ]);

    // Os filtros: a pessoa e o canal.
    expect(await get({ assigneeId: carla.id })).toMatchObject({ received: 1, resolved: 0, closed: 1, open: { total: 1 }, conversions: { serviceCase: 0, lead: 1, order: 1 } });
    expect(await get({ channel: "EMAIL" })).toMatchObject({ received: 1, resolved: 1, closed: 1, open: { total: 0 }, firstResponse: { medianHours: 2, count: 1 } });
    // Um período sem nada: sem tempos nem percentagens.
    const empty = await get({ from: at(-9000 * H).toISOString(), to: at(-8000 * H).toISOString() });
    expect(empty).toMatchObject({ received: 0, resolved: 0, firstResponse: { averageHours: null, medianHours: null, count: 0 }, sla: { response: { percent: null } } });
    // O «agora» não depende do período.
    expect(empty.open.total).toBe(5);

    // O âmbito: o Comercial limitado aos seus vê os seus e os por atribuir.
    await app.get(ScopesService).set("workItems", "COMERCIAL", "OWN");
    const own = await get({}, bruno.auth);
    expect(own).toMatchObject({ received: 3, resolved: 1, closed: 0, open: { total: 2, queued: 1 } });
    expect(own.byPerson.map((p: { user: { name: string } }) => p.user.name)).toEqual(["Bruno Comercial", "Ana Admin"]);

    // Validação do período e dos filtros.
    await api().get("/service-requests/indicators").query({ from: period.to, to: period.from }).set("Authorization", admin).expect(400);
    await api().get("/service-requests/indicators").query({ channel: "FAX" }).set("Authorization", admin).expect(400);
    await api().get("/service-requests/indicators").query({ assigneeId: "x" }).set("Authorization", admin).expect(400);
    // Sem período, o mês corrente.
    const month = (await api().get("/service-requests/indicators").set("Authorization", admin).expect(200)).body;
    expect(new Date(month.period.from).getUTCDate()).toBe(1);

    // Sem o módulo «SLA», sem os prazos; sem o atendimento, 404.
    await setModule("sla", false);
    expect((await get()).sla).toBeNull();
    await setModule("atendimento", false);
    await api().get("/service-requests/indicators").set("Authorization", admin).expect(404);
  });
});
