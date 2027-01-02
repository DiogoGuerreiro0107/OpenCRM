import { BadRequestException, INestApplication } from "@nestjs/common";
import { Role } from "@prisma/client";
import * as nodemailer from "nodemailer";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { ScopesService } from "../src/auth/scopes.service";
import { TasksService } from "../src/tasks/tasks.service";
import { AutomationsService } from "../src/automations/automations.service";
import { ServiceRequestsService } from "../src/service-requests/service-requests.service";
import { dayIn } from "../src/common/time-zone";
import { DEFAULT_TIME_ZONE } from "../src/time-entries/time-entry-rules";

// Fase 10h3 (docs/plano-fase-10-modulos-adicionais.md): atendimento — a equipa, a atribuição, a fila, as etiquetas e os prazos.
describe("Atendimento: fila e prazos (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  const key = () => process.env.INTERNAL_API_KEY as string;
  let admin: string;
  let adminId: string;
  let leitura: string;
  let relay: string;
  let form: string;
  let bruno: { id: string; auth: string };
  let carla: { id: string; auth: string };
  let duarte: { id: string; auth: string };
  let seq = 0;

  type Tag = { id: string; name: string; color: string; active: boolean };
  type Measure = { dueAt: string | null; riskAt: string | null; doneAt: string | null; state: string };
  type Req = {
    id: string;
    code: string;
    title: string;
    status: string;
    priority: string;
    assignee: { id: string; name: string };
    queuedAt: string | null;
    createdAt: string;
    tags: Tag[];
    sla: { policy: { id: string; name: string } | null; response: Measure; resolution: Measure; open: string | null } | null;
  };

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    await app.get(ScopesService).reload();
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
    relay = (await api().post("/api-keys").set("Authorization", admin).send({ name: "n8n WhatsApp", scopes: ["whatsapp:relay"] }).expect(201)).body.key;
    form = (await api().post("/api-keys").set("Authorization", admin).send({ name: "Formulário do site", scopes: ["service-requests:write"] }).expect(201)).body.key;
    jest.spyOn(nodemailer, "createTransport").mockReturnValue({ sendMail: jest.fn().mockResolvedValue({ messageId: `<out@globaltoner.pt>` }) } as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  const bearer = (k: string) => ({ Authorization: `Bearer ${k}` });
  const setModule = (id: string, enabled: boolean) => api().patch(`/modules/${id}`).set("Authorization", admin).send({ enabled }).expect(200);
  const assignment = (value: string) => api().patch("/extensions/atendimento/settings").set("Authorization", admin).send({ assignment: value }).expect(200);
  const addAgent = (userId: string, auth = admin) => api().post("/service-agents").set("Authorization", auth).send({ userId });
  /** Um pedido novo por WhatsApp (cada um de um número diferente). */
  const whatsapp = async (body: Record<string, unknown> = {}) => {
    seq += 1;
    const res = await api()
      .post("/api/v1/whatsapp/messages")
      .set(bearer(relay))
      .send({ external_id: `wa-${seq}`, from: `3519100000${String(seq).padStart(2, "0")}@c.us`, name: `Cliente ${seq}`, text: `Pedido ${seq}`, ...body })
      .expect(201);
    return res.body.data.request_id as string;
  };
  const viaForm = async () => {
    seq += 1;
    const res = await api().post("/api/v1/service-requests").set({ ...bearer(form), "Idempotency-Key": `form-idem-${seq}` }).send({ name: `Site ${seq}`, email: `site${seq}@cliente.pt`, message: "Preciso de toner" }).expect(201);
    return res.body.data.id as string;
  };
  const one = async (id: string, auth = admin) => (await api().get(`/service-requests/${id}`).set("Authorization", auth).expect(200)).body as Req;
  const list = async (query: Record<string, unknown> = {}, auth = admin) =>
    ((await api().get("/service-requests").query(query).set("Authorization", auth).expect(200)).body.items as Req[]).map((r) => r.id);
  const assigneeOf = async (id: string) => (await prisma().workItem.findUniqueOrThrow({ where: { id }, select: { assigneeId: true } })).assigneeId;
  const claim = (id: string, auth: string) => api().post(`/service-requests/${id}/claim`).set("Authorization", auth);
  const today = () => new Date(`${dayIn(new Date(), DEFAULT_TIME_ZONE)}T00:00:00.000Z`);

  it("a equipa e a atribuição: a quem os recebe, rotativa (dá a volta, salta ausentes e desativados) e por atribuir, por todas as entradas", async () => {
    await api().get("/service-agents").set("Authorization", admin).expect(404);
    await setModule("atendimento", true);

    // A equipa: só o Administrador (também para ver).
    await api().get("/service-agents").set("Authorization", leitura).expect(403);
    await addAgent(carla.id, bruno.auth).expect(403);
    for (const p of [duarte, carla, bruno]) expect((await addAgent(p.id).expect(201)).body).toMatchObject({ id: p.id, lastAssignedAt: null, active: true });
    expect((await addAgent(carla.id).expect(409)).body.message).toBe("Essa pessoa já está na equipa");
    const gone = await createUser(prisma(), "FINANCEIRO", "Eva Saída");
    await prisma().user.update({ where: { id: gone.id }, data: { active: false } });
    expect((await addAgent(gone.id).expect(400)).body.message).toBe("O utilizador não existe ou está desativado");
    await addAgent("nao-e-uuid").expect(400);
    const team = (await api().get("/service-agents").set("Authorization", admin).expect(200)).body as Array<{ id: string; name: string }>;
    expect(team.map((a) => a.name)).toEqual(["Bruno Comercial", "Carla Técnica", "Duarte Backoffice"]);
    const audit = await prisma().auditEvent.findMany({ where: { action: "service_agent.added" } });
    expect(audit.map((e) => e.targetId).sort()).toEqual([bruno.id, carla.id, duarte.id].sort());

    // Por omissão, a quem os recebe (quem criou a chave), como no 10h2.
    const first = await whatsapp();
    expect(await one(first)).toMatchObject({ assignee: { id: adminId }, queuedAt: null });

    // Rotativa: quem está há mais tempo sem receber (quem nunca recebeu primeiro, pelo nome), e dá a volta.
    await assignment("ROUND_ROBIN");
    const round = [await whatsapp(), await viaForm(), await whatsapp(), await whatsapp()];
    expect(await Promise.all(round.map(assigneeOf))).toEqual([bruno.id, carla.id, duarte.id, bruno.id]);
    expect((await one(round[0])).queuedAt).toBeNull();
    // Uma mensagem que se junta a um pedido que já existe não volta a escolher.
    const phone = (await prisma().serviceRequest.findUniqueOrThrow({ where: { workItemId: round[0] } })).customerPhone!;
    await api().post("/api/v1/whatsapp/messages").set(bearer(relay)).send({ external_id: "wa-join", from: phone, text: "Mais uma coisa" }).expect(201);
    expect(await assigneeOf(round[0])).toBe(bruno.id);

    // O email pela regra também passa pela rotativa (o responsável da regra é quem o recebe).
    await prisma().emailAccount.create({ data: { email: "info@globaltoner.pt", imapHost: "imap.info", imapPort: 993, smtpHost: "smtp.info", smtpPort: 465, username: "info", password: "x" } });
    await api().post("/email-intake/rules").set("Authorization", admin).send({ name: "Atendimento", target: "SERVICE_REQUEST", assigneeId: adminId }).expect(201);
    await api()
      .post("/email/ingest")
      .set("x-internal-api-key", key())
      .send({ accountEmail: "info@globaltoner.pt", messageId: "<m1@cliente.pt>", fromAddress: "ana@cliente.pt", toAddresses: ["info@globaltoner.pt"], subject: "Avaria", textBody: "Não liga.", sentAt: new Date().toISOString() })
      .expect(201);
    const byEmail = (await prisma().serviceRequest.findFirstOrThrow({ where: { channel: "EMAIL" } })).workItemId;
    expect(await assigneeOf(byEmail)).toBe(carla.id);

    // As chamadas perdidas também (o responsável das definições é quem o recebe).
    await api().patch("/extensions/atendimento/settings").set("Authorization", admin).send({ missedCalls: true, missedCallsAssignee: adminId }).expect(200);
    expect(await app.get(ServiceRequestsService).fromMissedCall({ externalId: "call-1", fromNumber: "+351219000001" })).toBe("created");
    const byCall = (await prisma().serviceRequest.findFirstOrThrow({ where: { channel: "PHONE" } })).workItemId;
    expect(await assigneeOf(byCall)).toBe(duarte.id);

    // O pedido à mão fica com quem se escolhe e não conta para a rotativa.
    const manual = (await api().post("/service-requests").set("Authorization", admin).send({ channel: "COUNTER", title: "Balcão", assigneeId: carla.id }).expect(201)).body as Req;
    expect(manual.assignee.id).toBe(carla.id);
    expect(await assigneeOf(await whatsapp())).toBe(bruno.id);

    // Salta quem está ausente hoje (com as férias ligadas) e quem foi desativado.
    const type = await prisma().leaveType.create({ data: { name: "Férias", unit: "WORKING_DAYS" } });
    await prisma().leaveRequest.create({ data: { userId: carla.id, typeId: type.id, startDate: today(), endDate: today(), days: 1, status: "APPROVED", createdById: adminId } });
    // Sem o módulo das férias, a ausência não conta.
    expect(await assigneeOf(await whatsapp())).toBe(carla.id);
    await setModule("ferias", true);
    await prisma().user.update({ where: { id: duarte.id }, data: { active: false } });
    expect(await assigneeOf(await whatsapp())).toBe(bruno.id);
    expect(await assigneeOf(await whatsapp())).toBe(bruno.id);
    // Sem ninguém disponível: fica para quem o recebe.
    await prisma().leaveRequest.create({ data: { userId: bruno.id, typeId: type.id, startDate: new Date(today().getTime() - 864e5), endDate: new Date(today().getTime() + 864e5), days: 3, status: "APPROVED", createdById: adminId } });
    expect(await assigneeOf(await whatsapp())).toBe(adminId);
    // Uma ausência por aprovar não conta.
    await prisma().leaveRequest.updateMany({ where: { userId: bruno.id }, data: { status: "PENDING" } });
    expect(await assigneeOf(await whatsapp())).toBe(bruno.id);
    // Nem uma que já acabou, nem uma que ainda não começou.
    await prisma().leaveRequest.updateMany({ where: { userId: bruno.id }, data: { status: "APPROVED", startDate: new Date(today().getTime() - 864e5), endDate: new Date(today().getTime() - 864e5), days: 1 } });
    expect(await assigneeOf(await whatsapp())).toBe(bruno.id);
    await prisma().leaveRequest.updateMany({ where: { userId: bruno.id }, data: { startDate: new Date(today().getTime() + 864e5), endDate: new Date(today().getTime() + 864e5) } });
    expect(await assigneeOf(await whatsapp())).toBe(bruno.id);

    // Por atribuir: fica com quem o recebe, marcado, e a equipa é avisada (menos quem o tem).
    await addAgent(adminId).expect(201);
    await assignment("QUEUE");
    const queued = await whatsapp({ text: "Toner acabou" });
    const view = await one(queued);
    expect(view.assignee.id).toBe(adminId);
    expect(view.queuedAt).not.toBeNull();
    const notes = await prisma().notification.findMany({ where: { type: "SERVICE_REQUEST_QUEUED" }, orderBy: { userId: "asc" } });
    expect(notes.map((n) => n.userId).sort()).toEqual([bruno.id, carla.id].sort());
    expect(notes[0]).toMatchObject({ title: `${view.code}: pedido por atribuir`, body: "«Toner acabou»", link: `/atendimento/${queued}` });
    // O pedido à mão nunca fica por atribuir.
    expect((await api().post("/service-requests").set("Authorization", bruno.auth).send({ channel: "PHONE", title: "Ligou" }).expect(201)).body.queuedAt).toBeNull();

    // Sair da equipa.
    await api().delete(`/service-agents/${bruno.id}`).set("Authorization", admin).expect(204);
    await api().delete(`/service-agents/${bruno.id}`).set("Authorization", admin).expect(404);
  });

  it("a fila: vê-se sem âmbito, «Ficar com ele», quem chega tarde, mudar o responsável, fechar, responder; as contagens", async () => {
    await setModule("atendimento", true);
    await assignment("QUEUE");
    await app.get(ScopesService).set("workItems", "TECNICO", "OWN");
    await app.get(ScopesService).set("workItems", "COMERCIAL", "OWN");
    const q1 = await whatsapp();
    const q2 = await whatsapp();
    await assignment("RECEIVER");
    const mine = await whatsapp();

    // Os por atribuir veem-se sempre; os outros do Administrador não.
    expect((await list({ view: "QUEUED" }, carla.auth)).sort()).toEqual([q1, q2].sort());
    expect((await list({}, carla.auth)).sort()).toEqual([q1, q2].sort());
    expect(await list({ view: "QUEUED", mine: true }, carla.auth)).toEqual([]);
    await api().get(`/service-requests/${mine}`).set("Authorization", carla.auth).expect(404);
    await api().get(`/service-requests/${q1}/messages`).set("Authorization", carla.auth).expect(200);
    expect(await list({ view: "QUEUED" })).toHaveLength(2);
    // As contagens: os meus à espera de nós não contam os por atribuir (que têm o seu número).
    expect((await api().get("/service-requests/counts").set("Authorization", admin).expect(200)).body).toEqual({ waitingUs: 1, queued: 2 });
    expect((await api().get("/service-requests/counts").set("Authorization", carla.auth).expect(200)).body).toEqual({ waitingUs: 0, queued: 2 });

    // «Ficar com ele»: a leitura apenas não; quem carrega fica; quem chega tarde recebe 409; repetir não muda nada.
    await claim(q1, leitura).expect(403);
    const taken = (await claim(q1, carla.auth).expect(201)).body as Req;
    expect(taken).toMatchObject({ assignee: { id: carla.id }, queuedAt: null });
    expect((await claim(q1, bruno.auth).expect(404)).body.message).toBe("Pedido não encontrado");
    await app.get(ScopesService).set("workItems", "COMERCIAL", "ALL");
    expect((await claim(q1, bruno.auth).expect(409)).body.message).toBe("O pedido já está atribuído a Carla Técnica");
    expect((await claim(q1, carla.auth).expect(201)).body.assignee.id).toBe(carla.id);
    expect((await claim(mine, admin).expect(201)).body.assignee.id).toBe(adminId);
    expect(await list({ view: "QUEUED" })).toEqual([q2]);
    expect(await list({ mine: true }, carla.auth)).toEqual([q1]);

    // Dois ao mesmo tempo: a marca sai numa escrita condicional, e só um ganha (o outro recebe 409, ou nada muda se
    // quem ganhou foi ele próprio).
    const race = (rid: string, first: string, second: string) => {
      const delegate = prisma().serviceRequest;
      const original = delegate.updateMany.bind(delegate);
      jest.spyOn(delegate, "updateMany").mockImplementationOnce((async (args: Parameters<typeof original>[0]) => {
        await claim(rid, first).expect(201);
        return original(args);
      }) as never);
      return claim(rid, second);
    };
    await assignment("QUEUE");
    const r1 = await whatsapp();
    const r2 = await whatsapp();
    await assignment("RECEIVER");
    expect((await race(r1, carla.auth, bruno.auth).expect(409)).body.message).toBe("O pedido já está atribuído a Carla Técnica");
    expect(await one(r1)).toMatchObject({ assignee: { id: carla.id }, queuedAt: null });
    expect((await race(r2, carla.auth, carla.auth).expect(201)).body).toMatchObject({ assignee: { id: carla.id }, queuedAt: null });

    // Uma mudança do responsável recusada (uma regra): o pedido fica na fila.
    jest.spyOn(TasksService.prototype, "update").mockRejectedValueOnce(new BadRequestException("O responsável tem de ser da equipa"));
    expect((await claim(q2, bruno.auth).expect(400)).body.message).toBe("O pedido ficou na fila: O responsável tem de ser da equipa");
    expect((await one(q2)).queuedAt).not.toBeNull();

    // Mudar o responsável pelas tarefas (mesmo para quem já o tem) tira da fila.
    await api().patch(`/tasks/${q2}`).set("Authorization", admin).send({ assigneeId: adminId }).expect(200);
    expect((await one(q2)).queuedAt).toBeNull();

    // Mudar o estado para «Em curso» não tira; fechar tira.
    await assignment("QUEUE");
    const q3 = await whatsapp();
    await api().patch(`/tasks/${q3}`).set("Authorization", admin).send({ status: "IN_PROGRESS" }).expect(200);
    expect((await one(q3)).queuedAt).not.toBeNull();
    await api().patch(`/tasks/${q3}`).set("Authorization", admin).send({ status: "CANCELLED" }).expect(200);
    expect((await one(q3)).queuedAt).toBeNull();
    const q4 = await whatsapp();
    await api().patch(`/tasks/${q4}`).set("Authorization", admin).send({ status: "DONE" }).expect(200);
    expect((await one(q4)).queuedAt).toBeNull();

    // Responder: quem responde fica com o pedido (as notas não contam).
    const q5 = await whatsapp();
    await api().post(`/service-requests/${q5}/notes`).set("Authorization", bruno.auth).send({ body: "Vou ver" }).expect(201);
    expect((await one(q5)).queuedAt).not.toBeNull();
    const replied = await api().post(`/service-requests/${q5}/reply`).set("Authorization", bruno.auth).send({ body: "Já vamos ver." }).expect(201);
    expect(replied.body.warning).toBeNull();
    expect(await one(q5)).toMatchObject({ assignee: { id: bruno.id }, queuedAt: null, status: "IN_PROGRESS" });

    // Responder a um que outra pessoa já tirou da fila: a resposta sai, com o aviso.
    const q6 = await whatsapp();
    const service = app.get(ServiceRequestsService) as unknown as { takeFromQueue: (id: string, userId: string) => Promise<unknown> };
    const real = service.takeFromQueue.bind(service);
    jest.spyOn(service, "takeFromQueue").mockImplementationOnce(async (id: string) => {
      await claim(id, carla.auth).expect(201);
      return real(id, bruno.id);
    });
    const late = await api().post(`/service-requests/${q6}/reply`).set("Authorization", bruno.auth).send({ body: "Cá estamos." }).expect(201);
    expect(late.body.warning).toBe("A resposta saiu; o pedido já estava com Carla Técnica");
    expect((await one(q6)).assignee.id).toBe(carla.id);
    // E recusado por uma regra: a resposta sai, o pedido volta à fila, e o aviso diz porquê.
    const q7 = await whatsapp();
    jest.spyOn(TasksService.prototype, "update").mockRejectedValueOnce(new BadRequestException("Regra X"));
    const refused = await api().post(`/service-requests/${q7}/reply`).set("Authorization", bruno.auth).send({ body: "Olá." }).expect(201);
    expect(refused.body.warning).toBe("A resposta saiu, mas não foi possível ficar com o pedido: Regra X");
    expect((await one(q7)).queuedAt).not.toBeNull();
  });

  it("as etiquetas: configurar (só o Administrador), pôr e tirar, as desativadas, filtrar, apagar", async () => {
    await setModule("atendimento", true);
    const tag = (body: Record<string, unknown>, auth = admin) => api().post("/service-request-tags").set("Authorization", auth).send(body);
    await tag({ name: "Urgente" }, bruno.auth).expect(403);
    const toner = (await tag({ name: "  Toner ", color: "amber" }).expect(201)).body as Tag;
    expect(toner).toEqual({ id: toner.id, name: "Toner", color: "amber", active: true });
    expect((await tag({ name: "TÓNER" }).expect(409)).body.message).toBe("Já existe uma etiqueta com este nome");
    await tag({ name: "x", color: "verde" }).expect(400);
    await tag({ name: "   " }).expect(400);
    await tag({ name: "x".repeat(41) }).expect(400);
    const avaria = (await tag({ name: "Avaria" }).expect(201)).body as Tag;
    const velha = (await tag({ name: "Velha", active: false }).expect(201)).body as Tag;
    expect(avaria.color).toBe("slate");
    // Ler: quem usa o atendimento; paginado e com pesquisa sem acentos.
    const page = (await api().get("/service-request-tags").query({ limit: 2 }).set("Authorization", leitura).expect(200)).body;
    expect(page.items.map((t: Tag) => t.name)).toEqual(["Avaria", "Toner"]);
    expect((await api().get("/service-request-tags").query({ limit: 2, cursor: page.nextCursor }).set("Authorization", leitura).expect(200)).body.items.map((t: Tag) => t.name)).toEqual(["Velha"]);
    expect((await api().get("/service-request-tags").query({ search: "tôn" }).set("Authorization", bruno.auth).expect(200)).body.items.map((t: Tag) => t.id)).toEqual([toner.id]);
    expect((await api().get("/service-request-tags").query({ active: "false" }).set("Authorization", admin).expect(200)).body.items.map((t: Tag) => t.id)).toEqual([velha.id]);
    await api().patch(`/service-request-tags/${toner.id}`).set("Authorization", bruno.auth).send({ color: "red" }).expect(403);
    expect((await api().patch(`/service-request-tags/${toner.id}`).set("Authorization", admin).send({ color: "red" }).expect(200)).body.color).toBe("red");
    await api().patch(`/service-request-tags/${toner.id}`).set("Authorization", admin).send({ name: "avaria" }).expect(409);

    // Nos pedidos: quem escreve no atendimento, sobre um pedido que vê.
    const id = await whatsapp();
    const other = await whatsapp();
    const setTags = (tagIds: string[], auth = bruno.auth, rid = id) => api().put(`/service-requests/${rid}/tags`).set("Authorization", auth).send({ tagIds });
    await setTags([toner.id], leitura).expect(403);
    expect((await setTags([toner.id, avaria.id, toner.id]).expect(200)).body.tags.map((t: Tag) => t.name)).toEqual(["Avaria", "Toner"]);
    expect((await setTags([velha.id]).expect(400)).body.message).toBe("Essa etiqueta está desativada");
    expect((await setTags(["00000000-0000-4000-8000-000000000000"]).expect(400)).body.message).toBe("Etiqueta não encontrada");
    await setTags(["nao-e-uuid"]).expect(400);
    // O id em maiúsculas também serve.
    expect((await setTags([toner.id.toUpperCase()], bruno.auth, other).expect(200)).body.tags.map((t: Tag) => t.id)).toEqual([toner.id]);
    // O filtro por etiqueta, e cada linha com as suas.
    expect((await list({ tagId: avaria.id })).sort()).toEqual([id]);
    expect((await list({ tagId: toner.id })).sort()).toEqual([id, other].sort());
    const rows = (await api().get("/service-requests").set("Authorization", admin).expect(200)).body.items as Req[];
    expect(rows.find((r) => r.id === id)!.tags.map((t) => t.name)).toEqual(["Avaria", "Toner"]);
    // Desativada, fica onde está e pode continuar; tirar todas.
    await api().patch(`/service-request-tags/${avaria.id}`).set("Authorization", admin).send({ active: false }).expect(200);
    expect((await setTags([avaria.id]).expect(200)).body.tags).toEqual([{ id: avaria.id, name: "Avaria", color: "slate", active: false }]);
    expect((await api().get(`/service-request-tags/${avaria.id}`).set("Authorization", admin).expect(200)).body.requests).toBe(1);
    expect((await setTags([]).expect(200)).body.tags).toEqual([]);
    // No máximo 10.
    const many: string[] = [];
    for (let i = 0; i < 11; i++) many.push((await tag({ name: `E${i}` }).expect(201)).body.id);
    expect((await setTags(many).expect(400)).body.message).toBe("No máximo 10 etiquetas por pedido");
    // Apagar tira-a dos pedidos.
    await api().delete(`/service-request-tags/${toner.id}`).set("Authorization", bruno.auth).expect(403);
    await api().delete(`/service-request-tags/${toner.id}`).set("Authorization", admin).expect(204);
    expect((await one(other)).tags).toEqual([]);
    await api().get(`/service-request-tags/${toner.id}`).set("Authorization", admin).expect(404);
    expect(await prisma().auditEvent.count({ where: { action: { startsWith: "service_tag." } } })).toBeGreaterThanOrEqual(5);

    // Com o módulo desligado, 404.
    await setModule("atendimento", false);
    await api().get("/service-request-tags").set("Authorization", admin).expect(404);
  });

  it("os prazos: a política dos pedidos, resposta e resolução, a prioridade, «Em atraso», os gatilhos e a regra do sistema só nas assistências", async () => {
    await setModule("atendimento", true);
    const policy = (body: Record<string, unknown>) => api().post("/sla/policies").set("Authorization", admin).send({ businessHours: false, ...body });
    const TARGETS = [
      { priority: "NORMAL", responseMinutes: 60, resolutionMinutes: 240 },
      { priority: "URGENTE", responseMinutes: 15, resolutionMinutes: 60 },
    ];
    // Sem a política dos pedidos, sem prazos (a geral é das assistências).
    const general = (await policy({ name: "Geral", isDefault: true, targets: TARGETS }).expect(201)).body;
    const before = await one(await whatsapp());
    expect(before.sla).toMatchObject({ policy: null, response: { dueAt: null, state: "NONE" }, resolution: { dueAt: null, state: "NONE" }, open: null });

    // A política dos pedidos: no máximo uma, ativa.
    expect((await policy({ name: "Inativa", forRequests: true, active: false }).expect(400)).body.message).toBe("A política dos pedidos de atendimento tem de estar ativa");
    const old = (await policy({ name: "Antiga", forRequests: true, targets: TARGETS }).expect(201)).body;
    const p = (await policy({ name: "Atendimento", forRequests: true, targets: TARGETS }).expect(201)).body;
    expect(p.forRequests).toBe(true);
    expect((await api().get(`/sla/policies/${old.id}`).set("Authorization", admin).expect(200)).body.forRequests).toBe(false);
    expect((await api().patch(`/sla/policies/${p.id}`).set("Authorization", admin).send({ active: false }).expect(400)).body.message).toBe(
      "Esta é a política dos pedidos de atendimento: tira-lhe essa marca antes de a desativar",
    );
    expect((await api().patch(`/sla/policies/${old.id}`).set("Authorization", admin).send({ forRequests: true, active: false }).expect(400)).body.message).toBe("A política dos pedidos de atendimento tem de estar ativa");
    expect((await api().patch(`/sla/policies/${general.id}`).set("Authorization", admin).send({ forRequests: true }).expect(200)).body).toMatchObject({ forRequests: true, isDefault: true });
    await api().patch(`/sla/policies/${p.id}`).set("Authorization", admin).send({ forRequests: true }).expect(200);
    expect((await api().get(`/sla/policies/${general.id}`).set("Authorization", admin).expect(200)).body.forRequests).toBe(false);
    // Os pedidos que já existiam ficam sem prazos.
    expect((await one(before.id)).sla!.policy).toBeNull();

    // Um pedido novo: a política e os prazos contados da criação.
    const id = await whatsapp();
    const req = await one(id);
    const minutes = (iso: string | null) => (iso === null ? null : Math.round((Date.parse(iso) - Date.parse(req.createdAt)) / 60_000));
    expect(req.sla!.policy).toEqual({ id: p.id, name: "Atendimento" });
    expect([minutes(req.sla!.response.dueAt), minutes(req.sla!.resolution.dueAt)]).toEqual([60, 240]);
    expect(req.sla).toMatchObject({ response: { state: "ON_TRACK", doneAt: null }, resolution: { state: "ON_TRACK" }, open: "ON_TRACK" });
    // A prioridade recalcula; mudar a política depois não mexe nos que existem.
    await api().patch(`/tasks/${id}`).set("Authorization", admin).send({ priority: "URGENTE" }).expect(200);
    expect([minutes((await one(id)).sla!.response.dueAt), minutes((await one(id)).sla!.resolution.dueAt)]).toEqual([15, 60]);
    await api().patch(`/sla/policies/${p.id}`).set("Authorization", admin).send({ targets: [{ priority: "URGENTE", responseMinutes: 5, resolutionMinutes: 10 }] }).expect(200);
    expect(minutes((await one(id)).sla!.response.dueAt)).toBe(15);
    await api().patch(`/sla/policies/${p.id}`).set("Authorization", admin).send({ targets: TARGETS }).expect(200);

    // «Em atraso»: em aberto, com algum prazo falhado.
    const late = await whatsapp();
    await prisma().serviceRequest.update({ where: { workItemId: late }, data: { createdAt: new Date(Date.now() - 90 * 60_000) } });
    await api().patch(`/tasks/${late}`).set("Authorization", admin).send({ priority: "NORMAL" }).expect(200);
    expect((await one(late)).sla).toMatchObject({ response: { state: "BREACHED" }, resolution: { state: "ON_TRACK" }, open: "BREACHED" });
    expect(await list({ view: "OVERDUE" })).toEqual([late]);
    // Respondida: a resposta fica cumprida ou falhada; «Em atraso» só pela resolução.
    await api().post(`/service-requests/${id}/reply`).set("Authorization", admin).send({ body: "Já vamos." }).expect(201);
    expect((await one(id)).sla!.response).toMatchObject({ state: "MET" });
    await api().post(`/service-requests/${late}/reply`).set("Authorization", admin).send({ body: "Desculpe a demora." }).expect(201);
    expect((await one(late)).sla!.response.state).toBe("MISSED");
    expect(await list({ view: "OVERDUE" })).toEqual([]);
    // Sem canal de resposta: marcar «Em curso» conta como resposta.
    const call = (await api().post("/service-requests").set("Authorization", admin).send({ channel: "PHONE", title: "Ligou" }).expect(201)).body as Req;
    expect(call.sla!.response.state).toBe("ON_TRACK");
    await api().patch(`/tasks/${call.id}`).set("Authorization", admin).send({ status: "IN_PROGRESS" }).expect(200);
    expect((await one(call.id)).sla!.response.state).toBe("MET");
    // Resolvido: a resolução cumprida; reabrir volta a contar com o mesmo prazo.
    await api().patch(`/tasks/${id}`).set("Authorization", admin).send({ status: "DONE" }).expect(200);
    expect((await one(id)).sla).toMatchObject({ resolution: { state: "MET" }, open: null });
    await api().patch(`/tasks/${id}`).set("Authorization", admin).send({ status: "IN_PROGRESS" }).expect(200);
    expect((await one(id)).sla!.resolution.state).toBe("ON_TRACK");
    // Fechado depois do prazo: falhado, e já não está em atraso.
    await prisma().serviceRequest.update({ where: { workItemId: late }, data: { resolutionDueAt: new Date(Date.now() - 60_000), resolutionRiskAt: new Date(Date.now() - 120_000) } });
    expect(await list({ view: "OVERDUE" })).toEqual([late]);
    await api().patch(`/tasks/${late}`).set("Authorization", admin).send({ status: "CANCELLED" }).expect(200);
    expect((await one(late)).sla!.resolution.state).toBe("MISSED");
    expect(await list({ view: "OVERDUE" })).toEqual([]);
    // Fechado, mudar a prioridade já não mexe nos prazos.
    const closedDue = (await one(late)).sla!.resolution.dueAt;
    await api().patch(`/tasks/${late}`).set("Authorization", admin).send({ priority: "URGENTE" }).expect(200);
    expect((await one(late)).sla!.resolution.dueAt).toBe(closedDue);

    // Os gatilhos valem para os pedidos; a regra do sistema «Avisar SLA falhado» só para as assistências.
    const system = await prisma().automationRule.findUniqueOrThrow({ where: { systemKey: "sla.resolution_breached" } });
    expect(system.conditions).toEqual([{ field: "typeId", operator: "eq", value: "ASSISTENCIA" }]);
    await api()
      .post("/automation-rules")
      .set("Authorization", admin)
      .send({ name: "Avisar", entityType: "WORK_ITEM", trigger: "SLA_BREACHED", triggerConfig: { measure: "resolution" }, conditions: [], action: "CREATE_WORK_ITEM", actionConfig: { typeId: "TAREFA", title: "Atrasado: {titulo}", assignee: { mode: "OWNER" } } })
      .expect(201);
    const breached = await whatsapp({ text: "Impressora parada" });
    await prisma().serviceRequest.update({ where: { workItemId: breached }, data: { resolutionDueAt: new Date(Date.now() - 60_000), resolutionRiskAt: new Date(Date.now() - 120_000) } });
    const sc = (await api().post("/service-cases").set("Authorization", carla.auth).send({ reportedProblem: "Encrava o papel", title: "Copiadora" }).expect(201)).body;
    await prisma().serviceCase.update({ where: { workItemId: sc.workItemId }, data: { resolutionDueAt: new Date(Date.now() - 60_000), resolutionRiskAt: new Date(Date.now() - 120_000), responseDueAt: null, responseRiskAt: null } });
    await app.get(AutomationsService).runScheduled("frequent");
    const created = await prisma().workItem.findMany({ where: { OR: [{ title: { startsWith: "Atrasado:" } }, { title: { startsWith: "SLA falhado:" } }] }, select: { title: true } });
    expect(created.map((t) => t.title).sort()).toEqual(["Atrasado: Copiadora", "Atrasado: Impressora parada", "SLA falhado: Copiadora"]);

    // A política em uso não se apaga (conta os pedidos).
    expect((await api().get(`/sla/policies/${p.id}`).set("Authorization", admin).expect(200)).body.usage.serviceRequests).toBeGreaterThan(0);
    expect((await api().delete(`/sla/policies/${p.id}`).set("Authorization", admin).expect(409)).body.message).toMatch(/pedidos de atendimento\): desativa-a/);
    const unused = (await policy({ name: "Sem uso" }).expect(201)).body;
    await api().delete(`/sla/policies/${unused.id}`).set("Authorization", admin).expect(204);

    // Com o módulo «SLA» desligado: sem prazos no pedido, e os novos sem política.
    await setModule("sla", false);
    expect((await one(id)).sla).toBeNull();
    const off = await whatsapp();
    expect((await prisma().serviceRequest.findUniqueOrThrow({ where: { workItemId: off } })).slaPolicyId).toBeNull();
  });
});
