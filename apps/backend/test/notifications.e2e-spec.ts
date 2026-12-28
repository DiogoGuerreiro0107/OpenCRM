import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { NotificationsService } from "../src/notifications/notifications.service";
import { EmailService } from "../src/email/email.service";
import { RealtimeService } from "../src/realtime/realtime.service";
import { TasksService } from "../src/tasks/tasks.service";

// Fase 10a (docs/plano-fase-10-modulos-adicionais.md): notificações.
describe("Notificações (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  const service = () => app.get(NotificationsService);
  let admin: string;
  let adminId: string;
  let comercial: string;
  let comercialId: string;
  let tecnico: string;
  let tecnicoId: string;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    const a = await createUser(prisma(), "ADMINISTRADOR", "Ana Admin");
    adminId = a.id;
    admin = await bearerFor(app, a);
    const c = await createUser(prisma(), "COMERCIAL", "Carla Comercial");
    comercialId = c.id;
    comercial = await bearerFor(app, c);
    const t = await createUser(prisma(), "TECNICO", "Tiago Técnico");
    tecnicoId = t.id;
    tecnico = await bearerFor(app, t);
  });

  afterAll(async () => {
    await app.close();
  });

  const mine = async (auth: string, q = "") => (await api().get(`/notifications${q}`).set("Authorization", auth).expect(200)).body;
  const unread = async (auth: string) => (await api().get("/notifications/unread-count").set("Authorization", auth).expect(200)).body.count as number;
  const newTask = (auth: string, body: Record<string, unknown>) => api().post("/tasks").set("Authorization", auth).send({ title: "Ligar ao cliente", ...body }).expect(201);
  const setPrefs = (auth: string, items: Array<{ type: string; inApp: boolean; email: boolean }>) => api().put("/notifications/preferences").set("Authorization", auth).send({ items });

  it("tarefa atribuída: a outra pessoa sim, a si próprio não; reatribuir avisa o novo; a série não; o tempo real só na sala", async () => {
    const emitTo = jest.spyOn(app.get(RealtimeService), "emitTo");
    const own = (await newTask(comercial, { assigneeId: comercialId })).body;
    const given = (await newTask(comercial, { title: "Visitar a gráfica", assigneeId: tecnicoId })).body;
    expect(await unread(comercial)).toBe(0);
    const list = await mine(tecnico);
    expect(list.items).toEqual([
      {
        id: expect.any(String),
        type: "TASK_ASSIGNED",
        title: "Tarefa atribuída: «Visitar a gráfica»",
        body: "Por Carla Comercial.",
        link: `/tarefas?abrir=${given.id}`,
        entityType: "WORK_ITEM",
        entityId: given.id,
        readAt: null,
        createdAt: expect.any(String),
      },
    ]);
    expect(emitTo).toHaveBeenCalledWith(tecnicoId, "notifications", "NEW");
    expect(emitTo).not.toHaveBeenCalledWith(comercialId, "notifications", "NEW");

    // Reatribuir: avisa quem recebe (não quem passa).
    await api().patch(`/tasks/${own.id}`).set("Authorization", comercial).send({ assigneeId: tecnicoId }).expect(200);
    expect(await unread(tecnico)).toBe(2);
    // Mudar outra coisa não avisa outra vez; tirar a si próprio também não.
    await api().patch(`/tasks/${own.id}`).set("Authorization", comercial).send({ title: "Ligar outra vez" }).expect(200);
    await api().patch(`/tasks/${own.id}`).set("Authorization", tecnico).send({ assigneeId: tecnicoId }).expect(200);
    expect(await unread(tecnico)).toBe(2);
    await api().patch(`/tasks/${own.id}`).set("Authorization", tecnico).send({ assigneeId: comercialId }).expect(200);
    expect((await mine(comercial)).items.map((n: { body: string }) => n.body)).toEqual(["Por Tiago Técnico."]);

    // Uma tarefa nova de uma série recorrente não avisa.
    const series = await prisma().taskRecurrence.create({ data: { frequency: "WEEKLY", mode: "AFTER_CLOSE", anchorDueAt: new Date(), createdById: comercialId } });
    await app.get(TasksService).create({ title: "Visita mensal", assigneeId: tecnicoId, recurrenceId: series.id, occurrence: 2 }, comercialId);
    expect(await unread(tecnico)).toBe(2);
    // Assistência: a ligação vai para a ficha dela.
    const sc = (await api().post("/service-cases").set("Authorization", comercial).send({ reportedProblem: "Encrava o papel", assigneeId: tecnicoId }).expect(201)).body;
    const [last] = (await mine(tecnico)).items;
    expect(last).toMatchObject({ title: "Assistência atribuída: «Encrava o papel»", link: `/assistencias/${sc.workItemId ?? sc.id}` });
  });

  it("lembretes: os vencidos chegam uma vez, os de tarefas fechadas e os futuros não; a migração não os repete", async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const open = (await newTask(tecnico, { title: "Enviar orçamento", assigneeId: tecnicoId, reminders: [{ remindAt: past, message: "Com o desconto" }, { remindAt: future }] })).body;
    const done = (await newTask(tecnico, { title: "Feita", assigneeId: tecnicoId, reminders: [{ remindAt: past }] })).body;
    await api().patch(`/tasks/${done.id}`).set("Authorization", tecnico).send({ status: "DONE" }).expect(200);
    expect(await unread(tecnico)).toBe(0);

    expect(await service().deliver()).toEqual({ idle: false, summary: "1 lembrete" });
    expect((await mine(tecnico)).items).toEqual([expect.objectContaining({ type: "TASK_REMINDER", title: "Lembrete: «Enviar orçamento»", body: "Com o desconto", link: `/tarefas?abrir=${open.id}` })]);
    // Os dois vencidos ficam tratados; o futuro não.
    expect((await prisma().reminder.findMany({ orderBy: { remindAt: "asc" } })).map((r) => !!r.sentAt)).toEqual([true, true, false]);
    // Outra passagem: nada.
    expect(await service().deliver()).toEqual({ idle: true, summary: undefined });
    expect(await unread(tecnico)).toBe(1);

    // Mais de um lote de lembretes antigos já tratados não impede um novo de chegar.
    const old = new Date(Date.now() - 86_400_000);
    await prisma().reminder.createMany({ data: Array.from({ length: 501 }, () => ({ workItemId: open.id, remindAt: old, sentAt: old })) });
    await prisma().reminder.create({ data: { workItemId: open.id, remindAt: new Date(Date.now() - 1000), message: "Outra vez" } });
    expect(await service().deliver()).toEqual({ idle: false, summary: "1 lembrete" });
  });

  it("aprovações: o pedido a quem aprova (menos quem pediu), a decisão a quem pediu", async () => {
    await api().patch("/modules/aprovacoes").set("Authorization", admin).send({ enabled: true }).expect(200);
    // Um segundo administrador (pode aprovar) e um desativado (não recebe).
    const gil = await prisma().user.create({ data: { email: "gil@e2e.test", name: "Gil Gestor", role: "ADMINISTRADOR", passwordHash: "x" } });
    await prisma().user.create({ data: { email: "off@e2e.test", name: "Desativado", role: "ADMINISTRADOR", passwordHash: "x", active: false } });
    const gestor = await bearerFor(app, gil);
    await api().put("/approvals/policies/PROPOSAL").set("Authorization", admin).send({ amountAbove: 100 }).expect(200);
    const company = (await api().post("/companies").set("Authorization", admin).send({ name: "Gráfica" }).expect(201)).body;
    const p = (await api().post("/proposals").set("Authorization", admin).send({ title: "Renting", companyId: company.id }).expect(201)).body;
    await api().post(`/proposals/${p.id}/lines`).set("Authorization", admin).send({ quantity: 1, vatRate: 23, description: "A3", unitPrice: 500 }).expect(201);
    const req = (await api().post("/approvals").set("Authorization", admin).send({ entityType: "PROPOSAL", entityId: p.id, note: "Cliente antigo" }).expect(201)).body;

    // Quem pediu (Administrador) não; o outro Administrador sim; os outros papéis não.
    expect(await unread(admin)).toBe(0);
    expect(await unread(comercial)).toBe(0);
    const [asked] = (await mine(gestor)).items;
    expect(asked).toMatchObject({ type: "APPROVAL_REQUESTED", title: `Aprovação pedida: proposta ${p.code} «Renting»`, link: "/aprovacoes", entityType: "PROPOSAL", entityId: p.id });
    expect(asked.body).toContain("Cliente antigo");
    expect(await prisma().notification.count({ where: { user: { active: false } } })).toBe(0);

    await api().post(`/approvals/${req.id}/reject`).set("Authorization", gestor).send({ note: "Margem baixa" }).expect(200);
    expect((await mine(admin)).items).toEqual([expect.objectContaining({ type: "APPROVAL_DECIDED", title: `Recusada: proposta ${p.code}`, body: "Margem baixa", link: `/propostas/${p.id}` })]);
    expect(await unread(gestor)).toBe(1);
  });

  it("ação «Notificar» nas automações: responsável, quem causou ou um utilizador; validação; a ação «Atribuir» avisa", async () => {
    const rule = (body: Record<string, unknown>) => api().post("/automation-rules").set("Authorization", admin).send({ name: "Lead grande", entityType: "LEAD", trigger: "CREATED", conditions: [], ...body });
    await rule({ action: "NOTIFY", actionConfig: { to: { mode: "OWNER" } } }).expect(400);
    await rule({ action: "NOTIFY", actionConfig: { to: { mode: "OWNER" }, message: "{nada}" } }).expect(400);
    await rule({ action: "NOTIFY", actionConfig: { to: { mode: "USER", userId: comercialId }, message: "Nova lead: {nome}" } }).expect(201);
    await rule({ name: "Sem dono", action: "NOTIFY", actionConfig: { to: { mode: "OWNER" }, message: "x" } }).expect(201);
    const lead = (await api().post("/leads").set("Authorization", comercial).send({ name: "Rita Lopes", kind: "PERSON" }).expect(201)).body;
    expect((await mine(comercial)).items).toEqual([expect.objectContaining({ type: "AUTOMATION", title: "Lead grande", body: "Nova lead: Rita Lopes", link: "/leads", entityType: "LEAD", entityId: lead.id })]);
    const runs = await prisma().automationRun.findMany({ select: { message: true, outcome: true } });
    expect(runs.map((r) => r.message)).toEqual(expect.arrayContaining(["Notificado: Carla Comercial", "Sem destinatário (sem responsável ativo)"]));

    // «Atribuir» numa tarefa avisa quem a recebe.
    await api().post("/automation-rules").set("Authorization", admin).send({ name: "Para o técnico", entityType: "WORK_ITEM", trigger: "CREATED", conditions: [], action: "ASSIGN", actionConfig: { userId: tecnicoId } }).expect(201);
    await newTask(comercial, { title: "Rever contrato", assigneeId: comercialId });
    expect((await mine(tecnico)).items).toEqual([expect.objectContaining({ type: "TASK_ASSIGNED", title: "Tarefa atribuída: «Rever contrato»", body: "Por Carla Comercial." })]);
  });

  it("preferências: desligar na aplicação; por email fica pendente e é enviado (ou fica o erro); validação", async () => {
    expect((await api().get("/notifications/preferences").set("Authorization", tecnico).expect(200)).body[0]).toEqual({
      type: "TASK_ASSIGNED",
      label: "Tarefas atribuídas a mim",
      description: expect.any(String),
      inApp: true,
      email: false,
    });
    await setPrefs(tecnico, [{ type: "NADA", inApp: true, email: true }]).expect(400);
    await setPrefs(tecnico, [{ type: "TASK_ASSIGNED", inApp: "sim" as unknown as boolean, email: true }]).expect(400);
    const saved = (await setPrefs(tecnico, [{ type: "TASK_ASSIGNED", inApp: false, email: true }]).expect(200)).body;
    expect(saved[0]).toMatchObject({ type: "TASK_ASSIGNED", inApp: false, email: true });

    // Só por email: não aparece no sino, fica por enviar.
    await newTask(comercial, { title: "Por email", assigneeId: tecnicoId });
    expect(await unread(tecnico)).toBe(0);
    expect((await mine(tecnico)).items).toEqual([]);
    expect((await prisma().notification.findFirstOrThrow({ where: { userId: tecnicoId } })).emailState).toBe("PENDING");
    // Sem conta de email: fica o erro e não se repete.
    expect(await service().deliver()).toEqual({ idle: false, summary: "1 email falhado" });
    expect(await prisma().notification.findFirstOrThrow({ where: { userId: tecnicoId } })).toMatchObject({ emailState: "FAILED", emailError: "Nenhuma conta de email configurada" });
    expect(await service().deliver()).toEqual({ idle: true, summary: undefined });

    // Com envio: o texto leva a ligação completa e onde mudar as preferências.
    const send = jest.spyOn(app.get(EmailService), "sendRaw").mockResolvedValue(undefined);
    const task = (await newTask(comercial, { title: "Outra", assigneeId: tecnicoId })).body;
    expect(await service().deliver()).toEqual({ idle: false, summary: "1 email" });
    expect(send).toHaveBeenCalledWith("tecnico@e2e.test", "OpenCRM: Tarefa atribuída: «Outra»", expect.stringContaining(`/tarefas?abrir=${task.id}`));
    expect(send.mock.calls[0][2]).toContain("/notificacoes");
    expect((await prisma().notification.findFirstOrThrow({ where: { userId: tecnicoId, emailState: "SENT" } })).emailedAt).toBeTruthy();

    // As duas desligadas: nada se grava.
    await setPrefs(tecnico, [{ type: "TASK_ASSIGNED", inApp: false, email: false }]).expect(200);
    await newTask(comercial, { title: "Nada", assigneeId: tecnicoId });
    expect(await prisma().notification.count({ where: { userId: tecnicoId } })).toBe(2);
  });

  it("só as próprias; marcar como lida e todas; Leitura apenas também; paginação e não lidas", async () => {
    const leituraUser = await createUser(prisma(), "LEITURA_APENAS", "Luís Leitura");
    const leitura = await bearerFor(app, leituraUser);
    for (let i = 0; i < 3; i++) await service().notify({ userIds: [leituraUser.id, tecnicoId], type: "AUTOMATION", title: `Aviso ${i}` });
    const items = (await mine(leitura)).items as Array<{ id: string; title: string }>;
    expect(items.map((n) => n.title)).toEqual(["Aviso 2", "Aviso 1", "Aviso 0"]);
    // De outra pessoa: 404.
    const other = await prisma().notification.findFirstOrThrow({ where: { userId: tecnicoId } });
    await api().post(`/notifications/${other.id}/read`).set("Authorization", leitura).expect(404);
    await api().post("/notifications/nao-e-uuid/read").set("Authorization", leitura).expect(400);

    expect((await api().post(`/notifications/${items[0].id}/read`).set("Authorization", leitura).expect(200)).body).toEqual({ count: 2 });
    // Outra vez: continua bem (já estava lida).
    expect((await api().post(`/notifications/${items[0].id}/read`).set("Authorization", leitura).expect(200)).body).toEqual({ count: 2 });
    expect((await mine(leitura, "?unread=1")).items.map((n: { title: string }) => n.title)).toEqual(["Aviso 1", "Aviso 0"]);
    const page = await mine(leitura, "?limit=2");
    expect(page.items).toHaveLength(2);
    expect((await mine(leitura, `?limit=2&cursor=${page.nextCursor}`)).items.map((n: { title: string }) => n.title)).toEqual(["Aviso 0"]);

    // Desativados não recebem; quem faz a ação também não.
    const off = await prisma().user.create({ data: { email: "off@e2e.test", name: "Desativado", role: "COMERCIAL", passwordHash: "x", active: false } });
    expect(await service().notify({ userIds: [off.id, leituraUser.id], type: "AUTOMATION", title: "Só um", actorId: leituraUser.id })).toBe(0);
    expect(await service().notify({ userIds: [off.id, tecnicoId], type: "AUTOMATION", title: "Só um" })).toBe(1);
    // A entrada por email (`always`) avisa mesmo quando quem cria é o responsável.
    const own = await app.get(TasksService).create({ title: "Do email", assigneeId: tecnicoId, notify: "always" }, tecnicoId);
    expect((await mine(tecnico)).items[0]).toMatchObject({ title: "Tarefa atribuída: «Do email»", body: "Chegou pela entrada por email.", entityId: own.id });

    expect((await api().post("/notifications/read-all").set("Authorization", leitura).expect(200)).body).toEqual({ marked: 2 });
    expect(await unread(leitura)).toBe(0);
    expect(await unread(tecnico)).toBe(5);
    // Sem sessão: 401.
    await api().get("/notifications").expect(401);
  });

  it("conservação: as lidas com mais de 90 dias e todas com mais de um ano", async () => {
    const day = 24 * 60 * 60 * 1000;
    const at = (days: number) => new Date(Date.now() - days * day);
    const base = { userId: tecnicoId, type: "AUTOMATION", title: "x" };
    await prisma().notification.createMany({
      data: [
        { ...base, title: "lida antiga", readAt: at(91), createdAt: at(100) },
        { ...base, title: "lida recente", readAt: at(89), createdAt: at(100) },
        { ...base, title: "por ler antiga", createdAt: at(366) },
        { ...base, title: "por ler", createdAt: at(200) },
      ],
    });
    expect(await service().purge()).toEqual({ idle: false, summary: "2 notificações apagadas" });
    expect((await prisma().notification.findMany({ orderBy: { title: "asc" } })).map((n) => n.title)).toEqual(["lida recente", "por ler"]);
  });
});
