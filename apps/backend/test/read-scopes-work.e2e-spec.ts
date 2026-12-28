import { INestApplication } from "@nestjs/common";
import { Role } from "@prisma/client";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { ScopesService } from "../src/auth/scopes.service";

// Fase 10b2 (docs/plano-fase-10-modulos-adicionais.md): âmbitos de leitura nas tarefas e assistências, e o filtro
// «As minhas» / «Da minha equipa».
describe("Âmbitos nas tarefas e assistências (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  // Ana (Administradora); Bruno (Backoffice, chefe) ← Carla (Comercial) ← David (Comercial); Eva (Comercial) sem chefe.
  let admin: string;
  let bruno: string;
  let carla: string;
  let david: string;
  let eva: string;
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
    Object.assign(id, { ana: a.id, bruno: b.id, carla: c.id, david: d.id, eva: e.id });
    admin = await bearerFor(app, a);
    bruno = await bearerFor(app, b);
    carla = await bearerFor(app, c);
    david = await bearerFor(app, d);
    eva = await bearerFor(app, e);
  });

  afterAll(async () => {
    // A configuração dos âmbitos fica na base: a app da suíte seguinte carrega-a ao arrancar, antes de limpar a base.
    await prisma().readScopeSetting.deleteMany();
    await app.close();
  });

  const setScope = (role: Role, scope: string) =>
    api().patch("/permissions/read-scopes/workItems").set("Authorization", admin).send({ role, scope });
  const ids = (rows: Array<{ id: string }>) => rows.map((r) => r.id).sort();
  const now = new Date();

  /** Uma tarefa de cada comercial, todas com prazo hoje (o dashboard e a agenda contam-nas). */
  async function tasks() {
    const make = async (title: string, assigneeId: string) =>
      (await api().post("/tasks").set("Authorization", admin).send({ title, assigneeId, dueDate: now.toISOString() }).expect(201)).body as { id: string };
    return { c: await make("DaCarla", id.carla), d: await make("DoDavid", id.david), e: await make("DaEva", id.eva) };
  }

  async function cases() {
    const make = async (problem: string, assigneeId: string) =>
      (await api().post("/service-cases").set("Authorization", admin).send({ reportedProblem: problem, assigneeId }).expect(201)).body as { workItemId: string };
    const c = await make("Encrava (Carla)", id.carla);
    const d = await make("Não liga (David)", id.david);
    const e = await make("Risca (Eva)", id.eva);
    return { c: { id: c.workItemId }, d: { id: d.workItemId }, e: { id: e.workItemId } };
  }

  it("configuração: a área nova; «hasTeam» diz se a pessoa tem alguém abaixo", async () => {
    const areas = (await api().get("/permissions/read-scopes").set("Authorization", admin).expect(200)).body;
    expect(areas.map((a: { area: string }) => a.area)).toEqual(["leads", "deals", "workItems"]);
    expect(areas[2]).toMatchObject({ label: "Tarefas e assistências", isDefault: true });
    await setScope("COMERCIAL", "OWN").expect(200);
    const me = async (auth: string) => (await api().get("/me/permissions").set("Authorization", auth).expect(200)).body;
    expect(await me(carla)).toMatchObject({ readScopes: { leads: "ALL", deals: "ALL", workItems: "OWN" }, hasTeam: true });
    expect(await me(bruno)).toMatchObject({ readScopes: { workItems: "ALL" }, hasTeam: true });
    expect((await me(eva)).hasTeam).toBe(false);
    expect((await me(david)).hasTeam).toBe(false);
  });

  it("tarefas: lista, calendário, ficha, escrita, checklist, repetição, timeline, campos e emails; «As minhas» e «Da minha equipa»", async () => {
    const t = await tasks();
    const list = async (auth: string, q = "") => ids((await api().get(`/tasks${q}`).set("Authorization", auth).expect(200)).body.items);
    expect(await list(carla)).toEqual(ids([t.c, t.d, t.e]));

    await setScope("COMERCIAL", "OWN").expect(200);
    await setScope("BACKOFFICE", "TEAM").expect(200);
    expect(await list(carla)).toEqual([t.c.id]);
    expect(await list(eva)).toEqual([t.e.id]);
    expect(await list(bruno)).toEqual(ids([t.c, t.d]));
    expect(await list(admin)).toEqual(ids([t.c, t.d, t.e]));
    // O filtro do responsável não passa por cima do âmbito.
    expect(await list(carla, `?assigneeId=${id.eva}`)).toEqual([]);

    // «As minhas» / «Da minha equipa»: um filtro que se junta ao âmbito.
    await setScope("BACKOFFICE", "ALL").expect(200);
    expect(await list(bruno)).toEqual(ids([t.c, t.d, t.e]));
    expect(await list(bruno, "?assignedTo=TEAM")).toEqual(ids([t.c, t.d]));
    expect(await list(bruno, "?assignedTo=ME")).toEqual([]);
    expect(await list(carla, "?assignedTo=TEAM")).toEqual([t.c.id]);
    expect(await list(admin, "?assignedTo=TEAM")).toEqual([]);
    await api().get("/tasks?assignedTo=TODOS").set("Authorization", carla).expect(400);

    const range = { from: new Date(now.getTime() - 86_400_000).toISOString(), to: new Date(now.getTime() + 86_400_000).toISOString() };
    const calendar = async (auth: string, q: Record<string, string> = {}) =>
      ids((await api().get("/tasks/calendar").query({ ...range, ...q }).set("Authorization", auth).expect(200)).body.items);
    expect(await calendar(carla)).toEqual([t.c.id]);
    expect(await calendar(bruno, { assignedTo: "TEAM" })).toEqual(ids([t.c, t.d]));
    expect(await calendar(admin)).toEqual(ids([t.c, t.d, t.e]));

    // Fora do âmbito, a tarefa não existe.
    await api().get(`/tasks/${t.e.id}`).set("Authorization", carla).expect(404);
    await api().get(`/tasks/${t.c.id}`).set("Authorization", carla).expect(200);
    await api().patch(`/tasks/${t.e.id}`).set("Authorization", carla).send({ title: "x" }).expect(404);
    await api().delete(`/tasks/${t.e.id}`).set("Authorization", carla).expect(404);
    expect(await prisma().workItem.count({ where: { id: t.e.id, title: "DaEva" } })).toBe(1);

    await api().get(`/tasks/${t.e.id}/checklist`).set("Authorization", carla).expect(404);
    await api().post(`/tasks/${t.e.id}/checklist`).set("Authorization", carla).send({ label: "Ver" }).expect(404);
    const item = (await api().post(`/tasks/${t.e.id}/checklist`).set("Authorization", eva).send({ label: "Ver" }).expect(201)).body;
    const itemId = (item.items ?? [item]).find((i: { label: string }) => i.label === "Ver").id;
    await api().patch(`/tasks/${t.e.id}/checklist/${itemId}`).set("Authorization", carla).send({ checked: true }).expect(404);
    await api().delete(`/tasks/${t.e.id}/checklist/${itemId}`).set("Authorization", carla).expect(404);
    await api().get(`/tasks/${t.c.id}/checklist`).set("Authorization", carla).expect(200);

    const weekly = { frequency: "WEEKLY", interval: 1, mode: "AFTER_CLOSE" };
    await api().put(`/tasks/${t.e.id}/recurrence`).set("Authorization", carla).send(weekly).expect(404);
    await api().put(`/tasks/${t.e.id}/recurrence`).set("Authorization", eva).send(weekly).expect(200);
    await api().put(`/tasks/${t.c.id}/recurrence`).set("Authorization", carla).send(weekly).expect(200);
    await api().delete(`/tasks/${t.e.id}/recurrence`).set("Authorization", carla).expect(404);
    const series = async (auth: string) => ((await api().get("/task-recurrences").set("Authorization", auth).expect(200)).body.items as Array<{ latestTask: { id: string } }>).map((s) => s.latestTask.id).sort();
    expect(await series(carla)).toEqual([t.c.id]);
    expect(await series(admin)).toEqual(ids([t.c, t.e]));

    await api().get(`/timeline?entityType=TASK&entityId=${t.e.id}`).set("Authorization", carla).expect(404);
    await api().get(`/timeline?entityType=TASK&entityId=${t.c.id}`).set("Authorization", carla).expect(200);
    await api().post("/timeline").set("Authorization", carla).send({ entityType: "TASK", entityId: t.e.id, type: "NOTE", description: "x" }).expect(404);
    await api().get(`/custom-fields/values?entityType=WORK_ITEM&entityId=${t.e.id}`).set("Authorization", carla).expect(404);
    await api().get(`/custom-fields/values?entityType=WORK_ITEM&entityId=${t.c.id}`).set("Authorization", carla).expect(200);
    await api().get(`/email-intake/messages?workItemId=${t.e.id}`).set("Authorization", carla).expect(404);
    await api().get(`/email-intake/messages?workItemId=${t.c.id}`).set("Authorization", carla).expect(200);

    // Passar a tarefa a outra pessoa: deixa de a ver (é a regra), sem erro.
    await api().patch(`/tasks/${t.c.id}`).set("Authorization", carla).send({ assigneeId: id.eva }).expect(200);
    await api().get(`/tasks/${t.c.id}`).set("Authorization", carla).expect(404);
  });

  it("registo de tempo: o de uma tarefa pede vê-la; a lista geral mostra o das tarefas visíveis e sempre o próprio", async () => {
    const t = await tasks();
    const span = (h: number) => ({ startedAt: new Date(Date.UTC(2026, 2, 10, h)).toISOString(), endedAt: new Date(Date.UTC(2026, 2, 10, h, 30)).toISOString() });
    const log = (auth: string, workItemId: string, h: number) => api().post("/time-entries").set("Authorization", auth).send({ workItemId, ...span(h) });
    const mineOnEva = (await log(carla, t.e.id, 8).expect(201)).body;
    const evaOnEva = (await log(eva, t.e.id, 9).expect(201)).body;
    const davidOnDavid = (await log(david, t.d.id, 10).expect(201)).body;
    const adminOnCarla = (await log(admin, t.c.id, 11).expect(201)).body;

    await setScope("COMERCIAL", "OWN").expect(200);
    const entries = async (auth: string, q = "") => ids((await api().get(`/time-entries${q}`).set("Authorization", auth).expect(200)).body.items);
    expect(await entries(carla)).toEqual(ids([mineOnEva, adminOnCarla]));
    expect(await entries(admin)).toEqual(ids([mineOnEva, evaOnEva, davidOnDavid, adminOnCarla]));
    await api().get(`/time-entries?workItemId=${t.e.id}`).set("Authorization", carla).expect(404);
    expect(await entries(carla, `?workItemId=${t.c.id}`)).toEqual([adminOnCarla.id]);
    await api().get(`/time-entries/summary?workItemId=${t.e.id}`).set("Authorization", carla).expect(404);
    await api().get(`/time-entries/summary?workItemId=${t.c.id}`).set("Authorization", carla).expect(200);
    await api().post("/time-entries/start").set("Authorization", carla).send({ workItemId: t.e.id }).expect(404);
    await log(carla, t.e.id, 12).expect(404);
    await api().post("/time-entries/start").set("Authorization", carla).send({ workItemId: t.c.id }).expect(201);
    // O registo é de quem o fez: continua a poder alterá-lo, mesmo sem ver a tarefa.
    await api().patch(`/time-entries/${mineOnEva.id}`).set("Authorization", carla).send({ note: "Revisto" }).expect(200);
  });

  it("assistências: lista, ficha, escrita, peças, equipamento, quadro e indicadores", async () => {
    // Uma política geral de SLA (Fase 9c), para os indicadores do SLA terem o que contar.
    const targets = [{ priority: "NORMAL", responseMinutes: 60, resolutionMinutes: 240 }];
    await api().post("/sla/policies").set("Authorization", admin).send({ name: "Geral", isDefault: true, businessHours: false, targets }).expect(201);
    const s = await cases();
    const list = async (auth: string, q = "") => ((await api().get(`/service-cases${q}`).set("Authorization", auth).expect(200)).body.items as Array<{ workItemId: string }>).map((c) => c.workItemId).sort();
    await setScope("COMERCIAL", "OWN").expect(200);
    await setScope("BACKOFFICE", "TEAM").expect(200);
    expect(await list(carla)).toEqual([s.c.id]);
    expect(await list(bruno)).toEqual(ids([s.c, s.d]));
    expect(await list(admin)).toEqual(ids([s.c, s.d, s.e]));
    expect(await list(admin, "?assignedTo=TEAM")).toEqual([]);
    await setScope("BACKOFFICE", "ALL").expect(200);
    expect(await list(bruno, "?assignedTo=TEAM")).toEqual(ids([s.c, s.d]));
    await setScope("BACKOFFICE", "TEAM").expect(200);

    await api().get(`/service-cases/${s.e.id}`).set("Authorization", carla).expect(404);
    await api().get(`/service-cases/${s.c.id}`).set("Authorization", carla).expect(200);
    await api().patch(`/service-cases/${s.e.id}`).set("Authorization", carla).send({ diagnosis: "x" }).expect(404);
    await api().post(`/service-cases/${s.e.id}/equipment`).set("Authorization", carla).expect(404);
    await api().get(`/service-cases/${s.e.id}/parts`).set("Authorization", carla).expect(404);
    await api().post(`/service-cases/${s.e.id}/parts`).set("Authorization", carla).send({ description: "Fusor", quantity: 1 }).expect(404);
    const part = (await api().post(`/service-cases/${s.e.id}/parts`).set("Authorization", eva).send({ description: "Fusor", quantity: 1 }).expect(201)).body;
    await api().patch(`/service-cases/${s.e.id}/parts/${part.id}`).set("Authorization", carla).send({ quantity: 2 }).expect(404);
    await api().delete(`/service-cases/${s.e.id}/parts/${part.id}`).set("Authorization", carla).expect(404);
    await api().get(`/service-cases/${s.c.id}/parts`).set("Authorization", carla).expect(200);

    // O quadro das assistências (as contagens por passo) e os indicadores contam só as visíveis.
    const board = async (auth: string) =>
      ((await api().get("/tasks/board?typeId=ASSISTENCIA").set("Authorization", auth).expect(200)).body as Array<{ count: number }>).reduce((n, g) => n + g.count, 0);
    expect(await board(carla)).toBe(1);
    expect(await board(bruno)).toBe(2);
    expect(await board(admin)).toBe(3);
    const indicators = async (auth: string, q = "") => (await api().get(`/service-cases/indicators${q}`).set("Authorization", auth).expect(200)).body;
    expect(await indicators(carla)).toMatchObject({ openTotal: 1, created: 1 });
    expect(await indicators(bruno)).toMatchObject({ openTotal: 2, created: 2 });
    expect(await indicators(admin)).toMatchObject({ openTotal: 3, created: 3 });
    expect(await indicators(carla, `?assigneeId=${id.eva}`)).toMatchObject({ openTotal: 0, created: 0 });
    expect(await indicators(bruno, `?assigneeId=${id.david}`)).toMatchObject({ openTotal: 1, created: 1 });
    // Peças e horas: só das assistências visíveis.
    await api().post(`/service-cases/${s.c.id}/parts`).set("Authorization", carla).send({ description: "Rolo", quantity: 1 }).expect(201);
    const span = { startedAt: new Date(now.getTime() - 3_600_000).toISOString(), endedAt: now.toISOString() };
    await api().post("/time-entries").set("Authorization", eva).send({ workItemId: s.e.id, ...span }).expect(201);
    await api().post("/time-entries").set("Authorization", carla).send({ workItemId: s.c.id, ...span }).expect(201);
    const mine = await indicators(carla);
    expect(mine.topParts.map((p: { description: string }) => p.description)).toEqual(["Rolo"]);
    expect(mine.timeByTechnician.map((r: { user: { id: string } }) => r.user.id)).toEqual([id.carla]);
    const all = await indicators(admin);
    expect(all.topParts.map((p: { description: string }) => p.description).sort()).toEqual(["Fusor", "Rolo"]);
    expect(all.timeByTechnician).toHaveLength(2);

    // Tempo de resolução e SLA: os prazos já passaram; a Eva resolve a sua (fora do prazo).
    const past = new Date(now.getTime() - 60_000);
    await prisma().serviceCase.updateMany({ data: { resolutionDueAt: past, resolutionRiskAt: past } });
    const types = (await api().get("/work-item-types").set("Authorization", admin).expect(200)).body as Array<{ id: string; steps: Array<{ id: string; name: string }> }>;
    const resolved = types.find((t) => t.id === "ASSISTENCIA")!.steps.find((st) => st.name === "Resolvida")!;
    await api().patch(`/tasks/${s.e.id}`).set("Authorization", eva).send({ stepId: resolved.id }).expect(200);
    const carlaNow = await indicators(carla);
    const adminNow = await indicators(admin);
    expect(carlaNow).toMatchObject({ resolved: 0, resolution: { averageHours: null } });
    expect(adminNow).toMatchObject({ resolved: 1, resolution: { averageHours: 0 } });
    expect(carlaNow.sla).toMatchObject({ resolution: { met: 0, missed: 0 }, openBreached: 1 });
    expect(adminNow.sla).toMatchObject({ resolution: { met: 0, missed: 1 }, openBreached: 2 });
  });

  it("dashboard e agenda contam só as tarefas que cada um vê; a agenda aceita «Da minha equipa»", async () => {
    const t = await tasks();
    await prisma().workItem.create({ data: { title: "Atrasada (Eva)", assigneeId: id.eva, dueDate: new Date(now.getTime() - 3 * 86_400_000) } });
    const summary = async (auth: string) => (await api().get("/dashboard/summary").set("Authorization", auth).expect(200)).body;
    const range = { from: new Date(now.getTime() - 86_400_000).toISOString(), to: new Date(now.getTime() + 86_400_000).toISOString(), perDay: "10", sources: "WORK_ITEM" };
    const agenda = async (auth: string, q: Record<string, string> = {}) =>
      ((await api().get("/agenda").query({ ...range, ...q }).set("Authorization", auth).expect(200)).body.entries as Array<{ id: string }>).map((e) => e.id).sort();

    expect(await summary(carla)).toMatchObject({ tasksToday: 3, tasksOverdue: 1 });
    await setScope("COMERCIAL", "OWN").expect(200);
    await setScope("BACKOFFICE", "TEAM").expect(200);
    expect(await summary(carla)).toMatchObject({ tasksToday: 1, tasksOverdue: 0 });
    expect(await summary(eva)).toMatchObject({ tasksToday: 1, tasksOverdue: 1 });
    expect(await summary(bruno)).toMatchObject({ tasksToday: 2, tasksOverdue: 0 });
    expect(await summary(admin)).toMatchObject({ tasksToday: 3, tasksOverdue: 1 });

    expect(await agenda(carla)).toEqual([t.c.id]);
    expect(await agenda(bruno)).toEqual(ids([t.c, t.d]));
    expect(await agenda(admin)).toEqual(ids([t.c, t.d, t.e]));
    expect(await agenda(admin, { assignedTo: "TEAM" })).toEqual([]);
    expect(await agenda(carla, { assignedTo: "TEAM" })).toEqual([t.c.id]);
    // O âmbito (Bruno: a equipa) e «As minhas» cruzam-se: o Bruno não tem tarefas suas.
    expect(await agenda(bruno, { assignedTo: "ME" })).toEqual([]);
    await setScope("BACKOFFICE", "ALL").expect(200);
    expect(await agenda(bruno, { assignedTo: "TEAM" })).toEqual(ids([t.c, t.d]));
    expect(await agenda(bruno, { assignedTo: "ME" })).toEqual([]);

    // Nas leads da agenda, «Da minha equipa» mostra só as que têm responsável da equipa.
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const lc = await prisma().lead.create({ data: { name: "LeadCarla", responsavelId: id.carla, nextActionAt: day } });
    await prisma().lead.create({ data: { name: "LeadEva", responsavelId: id.eva, nextActionAt: day } });
    await prisma().lead.create({ data: { name: "LeadNinguém", responsavelId: null, nextActionAt: day } });
    expect(await agenda(bruno, { assignedTo: "TEAM", sources: "LEAD_NEXT_ACTION" })).toEqual([lc.id]);
    expect(await agenda(bruno, { sources: "LEAD_NEXT_ACTION" })).toHaveLength(3);
  });
});
