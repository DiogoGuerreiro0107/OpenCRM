import { INestApplication } from "@nestjs/common";
import { Role } from "@prisma/client";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { ScopesService } from "../src/auth/scopes.service";

// Fase 10b1 (docs/plano-fase-10-modulos-adicionais.md): responsável direto e âmbitos de leitura nas leads e negócios.
describe("Hierarquia e âmbitos de leitura (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  // Ana (Administradora); Bruno (Backoffice, chefe de vendas) ← Carla (Comercial) ← David (Comercial); Eva (Comercial)
  // sem chefe. Luís (Leitura apenas).
  let admin: string;
  let bruno: string;
  let carla: string;
  let eva: string;
  let leitura: string;
  const id: Record<string, string> = {};

  beforeAll(async () => {
    app = await createTestApp();
  });

  const extra = (name: string, role: Role, managerId: string | null) =>
    prisma().user.create({ data: { email: `${name.toLowerCase()}@extra.test`, name, role, passwordHash: "x", managerId } });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    await app.get(ScopesService).reload();
    const a = await createUser(prisma(), "ADMINISTRADOR", "Ana Admin");
    const b = await createUser(prisma(), "BACKOFFICE", "Bruno Chefe");
    const c = await prisma().user.update({ where: { id: (await createUser(prisma(), "COMERCIAL", "Carla Comercial")).id }, data: { managerId: b.id } });
    const d = await extra("David", "COMERCIAL", c.id);
    const e = await extra("Eva", "COMERCIAL", null);
    const l = await createUser(prisma(), "LEITURA_APENAS", "Luís Leitura");
    Object.assign(id, { ana: a.id, bruno: b.id, carla: c.id, david: d.id, eva: e.id, luis: l.id });
    admin = await bearerFor(app, a);
    bruno = await bearerFor(app, b);
    carla = await bearerFor(app, c);
    eva = await bearerFor(app, e);
    leitura = await bearerFor(app, l);
  });

  afterAll(async () => {
    // A configuração dos âmbitos fica na base: a app da suíte seguinte carrega-a ao arrancar, antes de limpar a base.
    await prisma().readScopeSetting.deleteMany();
    await app.close();
  });

  const setScope = (area: string, role: Role, scope: string, auth = admin) =>
    api().patch(`/permissions/read-scopes/${area}`).set("Authorization", auth).send({ role, scope });
  const ids = (rows: Array<{ id: string }>) => rows.map((r) => r.id).sort();

  async function leads() {
    const make = (name: string, responsavelId: string | null) => prisma().lead.create({ data: { name, email: `${name.toLowerCase()}@cliente.pt`, responsavelId } });
    return { c: await make("DaCarla", id.carla), d: await make("DoDavid", id.david), e: await make("DaEva", id.eva), none: await make("PorAtribuir", null) };
  }

  async function deals() {
    const pipeline = (await api().post("/pipelines").set("Authorization", admin).send({ name: "Vendas" }).expect(201)).body as { id: string; stages: Array<{ id: string; type: string }> };
    const [s1, s2] = pipeline.stages.filter((s) => s.type === "OPEN");
    const make = (title: string, ownerId: string, stageId = s1.id, order = 0) =>
      prisma().deal.create({ data: { title, ownerId, pipelineId: pipeline.id, stageId, order, value: 100 } });
    return { pipeline: pipeline.id, s1: s1.id, s2: s2.id, c: await make("NegCarla", id.carla), d: await make("NegDavid", id.david, s1.id, 1), e: await make("NegEva", id.eva, s1.id, 2) };
  }

  it("responsável direto: só o Administrador; não o próprio, nem desativado, nem quem está abaixo (ciclo); tirar; na lista", async () => {
    const patch = (who: string, body: Record<string, unknown>, auth = admin) => api().patch(`/users/${who}`).set("Authorization", auth).send(body);
    await patch(id.eva, { managerId: id.bruno }, carla).expect(403);
    expect((await patch(id.bruno, { managerId: id.bruno }).expect(400)).body.message).toBe("Um utilizador não pode ser o seu próprio responsável");
    expect((await patch(id.eva, { managerId: "6f1c2b9e-0000-4000-8000-000000000000" }).expect(400)).body.message).toBe("Responsável não encontrado");
    await patch(id.eva, { managerId: "não-é-uuid" }).expect(400);
    const off = await extra("Fora", "COMERCIAL", null);
    await prisma().user.update({ where: { id: off.id }, data: { active: false } });
    expect((await patch(id.eva, { managerId: off.id }).expect(400)).body.message).toBe("Esse utilizador está desativado");
    // David está abaixo de Carla, que está abaixo de Bruno: Bruno não pode passar a responder ao David.
    expect((await patch(id.bruno, { managerId: id.david }).expect(400)).body.message).toBe("Esse utilizador está abaixo deste na hierarquia (seria um ciclo)");
    expect((await patch(id.carla, { managerId: id.david }).expect(400)).body.message).toBe("Esse utilizador está abaixo deste na hierarquia (seria um ciclo)");

    expect((await patch(id.eva, { managerId: id.bruno }).expect(200)).body).toMatchObject({ managerId: id.bruno, manager: { id: id.bruno, name: "Bruno Chefe" } });
    const audit = await prisma().auditEvent.findFirstOrThrow({ where: { action: "user.updated" }, orderBy: { createdAt: "desc" } });
    expect(JSON.stringify(audit)).toContain(id.bruno);
    expect((await patch(id.eva, { managerId: null }).expect(200)).body).toMatchObject({ managerId: null, manager: null });
    // Mudar outra coisa não mexe no responsável.
    expect((await patch(id.carla, { name: "Carla C." }).expect(200)).body).toMatchObject({ managerId: id.bruno });
    const list = (await api().get("/users/manage").set("Authorization", admin).expect(200)).body as Array<{ id: string; manager: unknown }>;
    expect(list.find((u) => u.id === id.david)).toMatchObject({ manager: { id: id.carla, name: "Carla C." } });

    const created = await api().post("/users").set("Authorization", admin).send({ name: "Nova", email: "nova@extra.test", role: "COMERCIAL", password: "uma-password-longa", managerId: id.carla }).expect(201);
    expect(created.body).toMatchObject({ managerId: id.carla });
    await api().post("/users").set("Authorization", admin).send({ name: "Outra", email: "outra@extra.test", role: "COMERCIAL", password: "uma-password-longa", managerId: off.id }).expect(400);
  });

  it("configuração: só o Administrador, auditada; o Administrador vê sempre tudo; ALL é a predefinição; repor", async () => {
    await api().get("/permissions/read-scopes").set("Authorization", carla).expect(403);
    await setScope("leads", "COMERCIAL", "OWN", carla).expect(403);
    const initial = (await api().get("/permissions/read-scopes").set("Authorization", admin).expect(200)).body;
    expect(initial.map((a: { area: string }) => a.area)).toEqual(["leads", "deals", "workItems"]);
    expect(initial[0]).toMatchObject({ label: "Leads", isDefault: true, scopes: { ADMINISTRADOR: "ALL", COMERCIAL: "ALL", LEITURA_APENAS: "ALL" } });

    expect((await setScope("leads", "ADMINISTRADOR", "OWN").expect(400)).body.message).toBe("O Administrador vê sempre tudo (não pode ser restringido)");
    await setScope("fantasma", "COMERCIAL", "OWN").expect(404);
    await setScope("leads", "COMERCIAL", "ALGUNS").expect(400);
    await setScope("leads", "CHEFE" as Role, "OWN").expect(400);

    const after = (await setScope("leads", "COMERCIAL", "OWN").expect(200)).body;
    expect(after[0]).toMatchObject({ isDefault: false, scopes: { COMERCIAL: "OWN", BACKOFFICE: "ALL" } });
    expect(await prisma().auditEvent.count({ where: { action: "read_scope.updated" } })).toBe(1);
    expect((await api().get("/me/permissions").set("Authorization", carla).expect(200)).body.readScopes).toEqual({ leads: "OWN", deals: "ALL", workItems: "ALL" });
    expect((await api().get("/me/permissions").set("Authorization", admin).expect(200)).body.readScopes).toEqual({ leads: "ALL", deals: "ALL", workItems: "ALL" });

    // Voltar a ALL apaga a linha (é a predefinição).
    await setScope("leads", "COMERCIAL", "ALL").expect(200);
    expect(await prisma().readScopeSetting.count()).toBe(0);
    await setScope("deals", "COMERCIAL", "TEAM").expect(200);
    await setScope("deals", "BACKOFFICE", "OWN").expect(200);
    expect((await api().delete("/permissions/read-scopes/deals").set("Authorization", admin).expect(200)).body[1]).toMatchObject({ isDefault: true });
    expect(await prisma().readScopeSetting.count()).toBe(0);
    expect(await prisma().auditEvent.count({ where: { action: "read_scope.reset" } })).toBe(1);

    // Mesmo com uma linha para o Administrador posta à mão na base de dados, ele continua a ver tudo.
    await prisma().readScopeSetting.create({ data: { area: "leads", role: "ADMINISTRADOR", scope: "OWN" } });
    await app.get(ScopesService).reload();
    expect((await api().get("/me/permissions").set("Authorization", admin).expect(200)).body.readScopes).toEqual({ leads: "ALL", deals: "ALL", workItems: "ALL" });
    expect((await api().get("/permissions/read-scopes").set("Authorization", admin).expect(200)).body[0].scopes.ADMINISTRADOR).toBe("ALL");
    await prisma().readScopeSetting.deleteMany();
    await app.get(ScopesService).reload();
  });

  it("leads: por omissão todos veem tudo; OWN e TEAM na lista, contagens, ficha, escrita, timeline, campos e emails", async () => {
    const l = await leads();
    const page = async (auth: string, q = "") => ids((await api().get(`/leads/page${q}`).set("Authorization", auth).expect(200)).body.items);
    expect(await page(carla)).toEqual(ids([l.c, l.d, l.e, l.none]));

    await setScope("leads", "COMERCIAL", "OWN").expect(200);
    await setScope("leads", "BACKOFFICE", "TEAM").expect(200);
    expect(await page(carla)).toEqual(ids([l.c, l.none]));
    expect(await page(eva)).toEqual(ids([l.e, l.none]));
    expect(await page(bruno)).toEqual(ids([l.c, l.d, l.none]));
    expect(await page(admin)).toEqual(ids([l.c, l.d, l.e, l.none]));
    expect(await page(leitura)).toEqual(ids([l.c, l.d, l.e, l.none]));
    // TEAM inclui as do próprio, além das da equipa (a Carla tem o David abaixo).
    await setScope("leads", "COMERCIAL", "TEAM").expect(200);
    expect(await page(carla)).toEqual(ids([l.c, l.d, l.none]));
    await setScope("leads", "COMERCIAL", "OWN").expect(200);
    // Filtrar pelo responsável não passa por cima do âmbito; a pesquisa também não.
    expect(await page(carla, `?responsavelId=${id.eva}`)).toEqual([]);
    expect(await page(carla, "?search=daeva")).toEqual([]);
    // Paginação com cursor continua dentro do âmbito.
    const first = (await api().get("/leads/page?limit=1").set("Authorization", carla).expect(200)).body;
    const second = (await api().get(`/leads/page?limit=1&cursor=${first.nextCursor}`).set("Authorization", carla).expect(200)).body;
    expect(ids([...first.items, ...second.items])).toEqual(ids([l.c, l.none]));
    expect(second.nextCursor).toBeNull();
    expect((await api().get("/leads/counts").set("Authorization", carla).expect(200)).body).toEqual({ total: 2, byStatus: { NOVO: 2 } });

    // Fora do âmbito, a lead não existe.
    await api().get(`/leads/${l.e.id}`).set("Authorization", carla).expect(404);
    await api().get(`/leads/${l.c.id}`).set("Authorization", carla).expect(200);
    await api().get(`/leads/${l.d.id}`).set("Authorization", bruno).expect(200);
    await api().patch(`/leads/${l.e.id}`).set("Authorization", carla).send({ notes: "x" }).expect(404);
    await api().post(`/leads/${l.e.id}/convert`).set("Authorization", carla).expect(404);
    await api().delete(`/leads/${l.e.id}`).set("Authorization", carla).expect(404);
    expect(await prisma().lead.count({ where: { id: l.e.id, notes: null } })).toBe(1);

    const timeline = (lead: string, auth: string) => api().get(`/timeline?entityType=LEAD&entityId=${lead}`).set("Authorization", auth);
    await timeline(l.e.id, carla).expect(404);
    await timeline(l.c.id, carla).expect(200);
    await timeline(l.e.id, eva).expect(200);
    await api().post("/timeline").set("Authorization", carla).send({ entityType: "LEAD", entityId: l.e.id, type: "NOTE", description: "x" }).expect(404);
    await api().post("/timeline").set("Authorization", carla).send({ entityType: "LEAD", entityId: l.c.id, type: "NOTE", description: "x" }).expect(201);
    const note = await prisma().timelineEvent.create({ data: { entityType: "LEAD", entityId: l.e.id, type: "NOTE", description: "Da Eva", userId: id.eva } });
    await api().patch(`/timeline/${note.id}`).set("Authorization", carla).send({ description: "y" }).expect(404);
    await api().delete(`/timeline/${note.id}`).set("Authorization", carla).expect(404);
    await api().patch(`/timeline/${note.id}`).set("Authorization", eva).send({ description: "Da Eva!" }).expect(200);

    await api().get(`/custom-fields/values?entityType=LEAD&entityId=${l.e.id}`).set("Authorization", carla).expect(404);
    await api().get(`/custom-fields/defaults?entityType=LEAD&entityId=${l.e.id}`).set("Authorization", carla).expect(404);
    await api().post("/custom-fields/values").set("Authorization", carla).send({ entityType: "LEAD", entityId: l.e.id, values: [] }).expect(404);
    await api().get(`/custom-fields/values?entityType=LEAD&entityId=${l.c.id}`).set("Authorization", carla).expect(200);
    await api().get(`/email-intake/messages?leadId=${l.e.id}`).set("Authorization", carla).expect(404);
    await api().get(`/email-intake/messages?leadId=${l.c.id}`).set("Authorization", carla).expect(200);

    // Passar a lead a outra pessoa: deixa de a ver (é a regra), sem erro.
    await api().patch(`/leads/${l.c.id}`).set("Authorization", carla).send({ responsavelId: id.eva }).expect(200);
    await api().get(`/leads/${l.c.id}`).set("Authorization", carla).expect(404);
  });

  it("negócios: quadro, resumo, ficha, escrita e mover contam só os visíveis; ligar tarefas e propostas", async () => {
    const d = await deals();
    const board = async (auth: string) => ids((await api().get(`/deals?pipelineId=${d.pipeline}`).set("Authorization", auth).expect(200)).body.items);
    expect(await board(carla)).toEqual(ids([d.c, d.d, d.e]));
    await setScope("deals", "COMERCIAL", "OWN").expect(200);
    await setScope("deals", "BACKOFFICE", "TEAM").expect(200);
    expect(await board(carla)).toEqual([d.c.id]);
    expect(await board(bruno)).toEqual(ids([d.c, d.d]));
    expect(await board(admin)).toEqual(ids([d.c, d.d, d.e]));
    expect((await api().get(`/deals/summary?pipelineId=${d.pipeline}`).set("Authorization", carla).expect(200)).body).toEqual([{ stageId: d.s1, count: 1, totalValue: 100 }]);

    await api().get(`/deals/${d.e.id}`).set("Authorization", carla).expect(404);
    await api().get(`/deals/${d.d.id}`).set("Authorization", bruno).expect(200);
    await api().patch(`/deals/${d.e.id}`).set("Authorization", carla).send({ value: 1 }).expect(404);
    await api().patch(`/deals/${d.e.id}/move`).set("Authorization", carla).send({ stageId: d.s2, index: 0 }).expect(404);
    await api().delete(`/deals/${d.e.id}`).set("Authorization", carla).expect(404);
    await api().get(`/timeline?entityType=DEAL&entityId=${d.e.id}`).set("Authorization", carla).expect(404);
    await api().get(`/custom-fields/values?entityType=DEAL&entityId=${d.e.id}`).set("Authorization", carla).expect(404);
    expect(await prisma().deal.findUniqueOrThrow({ where: { id: d.e.id } })).toMatchObject({ value: 100, stageId: d.s1 });

    // Mover: a posição conta entre os negócios que a pessoa vê; os outros guardam a ordem entre si.
    // Coluna 1: NegCarla(0), NegDavid(1), NegEva(2). A Carla só vê o seu; traz um novo da coluna 2 para o topo.
    const mine = await prisma().deal.create({ data: { title: "NovoCarla", ownerId: id.carla, pipelineId: d.pipeline, stageId: d.s2 } });
    const order = async () => (await prisma().deal.findMany({ where: { stageId: d.s1 }, orderBy: { order: "asc" } })).map((x) => x.title);
    await api().patch(`/deals/${mine.id}/move`).set("Authorization", carla).send({ stageId: d.s1, index: 1 }).expect(200);
    expect(await order()).toEqual(["NegCarla", "NovoCarla", "NegDavid", "NegEva"]);
    await api().patch(`/deals/${mine.id}/move`).set("Authorization", carla).send({ stageId: d.s1, index: 0 }).expect(200);
    expect(await order()).toEqual(["NovoCarla", "NegCarla", "NegDavid", "NegEva"]);
    // Sem nenhum visível na coluna: vai para o fim.
    await api().patch(`/deals/${d.c.id}/move`).set("Authorization", carla).send({ stageId: d.s2, index: 0 }).expect(200);
    await api().patch(`/deals/${mine.id}/move`).set("Authorization", carla).send({ stageId: d.s2, index: 5 }).expect(200);
    await prisma().deal.update({ where: { id: d.e.id }, data: { stageId: d.s2, order: 0 } });
    await api().patch(`/deals/${d.c.id}/move`).set("Authorization", carla).send({ stageId: d.s1, index: 0 }).expect(200);
    expect(await order()).toEqual(["NegDavid", "NegCarla"]);

    // Ligar: tarefa e proposta só a negócios que se veem.
    await api().post("/tasks").set("Authorization", carla).send({ title: "Ligar", dealId: d.e.id }).expect(404);
    const task = (await api().post("/tasks").set("Authorization", carla).send({ title: "Ligar", dealId: d.c.id }).expect(201)).body;
    await api().patch(`/tasks/${task.id}`).set("Authorization", carla).send({ dealId: d.e.id }).expect(404);
    await api().patch(`/tasks/${task.id}`).set("Authorization", carla).send({ dealId: null }).expect(200);
    const company = await prisma().company.create({ data: { name: "Gráfica Central" } });
    const proposal = (body: Record<string, unknown>) => api().post("/proposals").set("Authorization", carla).send({ title: "Renting", companyId: company.id, ...body });
    expect((await proposal({ dealId: d.e.id }).expect(400)).body.message).toBe("Negócio não encontrado");
    const p = (await proposal({ dealId: d.c.id }).expect(201)).body;
    expect((await api().patch(`/proposals/${p.id}`).set("Authorization", carla).send({ dealId: d.e.id }).expect(400)).body.message).toBe("Negócio não encontrado");
    // Uma proposta já ligada a um negócio que a pessoa deixou de ver continua a poder ser alterada.
    await prisma().deal.update({ where: { id: d.c.id }, data: { ownerId: id.eva } });
    await api().patch(`/proposals/${p.id}`).set("Authorization", carla).send({ title: "Renting 2", companyId: company.id }).expect(200);
  });

  it("dashboard e agenda contam só o que cada um vê", async () => {
    const l = await leads();
    const d = await deals();
    const day = new Date("2026-03-10T00:00:00Z");
    await prisma().lead.updateMany({ data: { nextActionAt: day } });
    const summary = async (auth: string) => (await api().get("/dashboard/summary").set("Authorization", auth).expect(200)).body;
    const agenda = async (auth: string) =>
      ((await api().get("/agenda").query({ from: "2026-03-09T00:00:00Z", to: "2026-03-12T00:00:00Z", perDay: 10, sources: "LEAD_NEXT_ACTION" }).set("Authorization", auth).expect(200)).body.entries as Array<{ id: string }>).map((e) => e.id).sort();

    expect(await summary(carla)).toMatchObject({ leadsNew: 4, dealsOpen: 3, openValue: 300 });
    await setScope("leads", "COMERCIAL", "OWN").expect(200);
    await setScope("deals", "COMERCIAL", "OWN").expect(200);
    await setScope("leads", "BACKOFFICE", "TEAM").expect(200);
    await setScope("deals", "BACKOFFICE", "TEAM").expect(200);
    await prisma().deal.update({ where: { id: d.d.id }, data: { updatedAt: new Date("2026-01-01") } });
    expect(await summary(carla)).toMatchObject({ leadsNew: 2, dealsOpen: 1, openValue: 100, staleDeals: 0, pipelines: [{ open: 1 }] });
    expect(await summary(bruno)).toMatchObject({ leadsNew: 3, dealsOpen: 2, openValue: 200, staleDeals: 1, pipelines: [{ open: 2 }] });
    expect(await summary(admin)).toMatchObject({ leadsNew: 4, dealsOpen: 3, openValue: 300, staleDeals: 1 });

    expect(await agenda(carla)).toEqual(ids([l.c, l.none]));
    expect(await agenda(bruno)).toEqual(ids([l.c, l.d, l.none]));
    expect(await agenda(admin)).toEqual(ids([l.c, l.d, l.e, l.none]));
  });

  it("duplicados de leads: só entre as que se veem; comparar, juntar e marcar pedem vê-las todas", async () => {
    const mk = (name: string, responsavelId: string | null) => prisma().lead.create({ data: { name, email: "mesmo@cliente.pt", responsavelId } });
    const a = await mk("Ana", id.carla);
    const b = await mk("Ana S.", id.eva);
    const c = await mk("Ana Silva", null);
    await setScope("leads", "COMERCIAL", "OWN").expect(200);
    const groups = async (auth: string) => (await api().get("/duplicates/leads").set("Authorization", auth).expect(200)).body.items.map((g: { records: Array<{ id: string }> }) => ids(g.records));
    expect(await groups(carla)).toEqual([ids([a, c])]);
    expect(await groups(admin)).toEqual([ids([a, b, c])]);
    await api().get(`/duplicates/leads/compare?ids=${a.id},${b.id}`).set("Authorization", carla).expect(404);
    await api().get(`/duplicates/leads/compare?ids=${a.id},${c.id}`).set("Authorization", carla).expect(200);
    await api().post("/duplicates/leads/dismiss").set("Authorization", carla).send({ ids: [a.id, b.id] }).expect(404);
    await api().post("/duplicates/leads/merge").set("Authorization", carla).send({ targetId: a.id, sourceIds: [b.id] }).expect(404);
    await api().post("/duplicates/leads/merge").set("Authorization", carla).send({ targetId: b.id, sourceIds: [a.id] }).expect(404);
    expect(await prisma().lead.count()).toBe(3);
    await api().post("/duplicates/leads/merge").set("Authorization", carla).send({ targetId: a.id, sourceIds: [c.id] }).expect(200);
    expect(await prisma().lead.count()).toBe(2);
  });
});
