import { INestApplication } from "@nestjs/common";
import { Role } from "@prisma/client";
import * as nodemailer from "nodemailer";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { ScopesService } from "../src/auth/scopes.service";

// Fase 10h1 (docs/plano-fase-10-modulos-adicionais.md): atendimento — pedidos por email, conversa, respostas, caixa.
describe("Atendimento (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  const key = () => process.env.INTERNAL_API_KEY as string;
  let admin: string;
  let leitura: string;
  let tecnico: { id: string; auth: string };
  let infoId: string;
  let suporteId: string;
  let contactId: string;
  let companyId: string;
  let seq = 0;
  let sent: Array<Record<string, unknown>>;
  let sendMail: jest.Mock;
  let transport: jest.SpyInstance;

  type Req = { id: string; number: number; code: string; title: string; status: string; awaiting: string; customerName: string | null; customerAddress: string | null; firstResponseAt: string | null; assignee: { id: string }; contact: { id: string } | null; company: { id: string } | null; account: { email: string } | null; serviceCase: { id: string; code: string } | null };
  type Msg = { id: string; kind: string; body: string | null; author: { id: string } | null; email: { messageId?: string; textBody: string | null; subject: string | null; redacted: boolean; attachments: unknown[] } | null };

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    await app.get(ScopesService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR"));
    leitura = await bearerFor(app, await createUser(prisma(), "LEITURA_APENAS"));
    const t = await createUser(prisma(), "TECNICO", "Rui Técnico");
    tecnico = { id: t.id, auth: await bearerFor(app, t) };
    infoId = (await prisma().emailAccount.create({ data: { email: "info@globaltoner.pt", imapHost: "imap.info", imapPort: 993, smtpHost: "smtp.info", smtpPort: 465, username: "info", password: "x" } })).id;
    suporteId = (await prisma().emailAccount.create({ data: { email: "suporte@globaltoner.pt", imapHost: "imap.suporte", imapPort: 993, smtpHost: "smtp.suporte", smtpPort: 465, username: "suporte", password: "x" } })).id;
    companyId = (await prisma().company.create({ data: { name: "Gráfica São João" } })).id;
    contactId = (await prisma().contact.create({ data: { name: "Ana Silva", email: "Ana@Cliente.pt", companyId } })).id;
    sent = [];
    let out = 0;
    sendMail = jest.fn().mockImplementation(async (mail: Record<string, unknown>) => {
      sent.push(mail);
      out += 1;
      return { messageId: `<out${out}@globaltoner.pt>` };
    });
    transport = jest.spyOn(nodemailer, "createTransport").mockReturnValue({ sendMail } as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  const setModule = (id: string, enabled: boolean) => api().patch(`/modules/${id}`).set("Authorization", admin).send({ enabled }).expect(200);
  const createRule = (body: Record<string, unknown> = {}) => api().post("/email-intake/rules").set("Authorization", admin).send({ name: "Atendimento", target: "SERVICE_REQUEST", assigneeId: tecnico.id, ...body });
  const person = async (name: string, role: Role) => {
    const u = await prisma().user.create({ data: { email: `${name.toLowerCase().replace(/\s+/g, ".")}@e2e.test`, name, role, passwordHash: "x" } });
    return { id: u.id, auth: await bearerFor(app, u) };
  };
  const ingest = async (body: Record<string, unknown> = {}) => {
    seq += 1;
    return (
      await api()
        .post("/email/ingest")
        .set("x-internal-api-key", key())
        .send({
          accountEmail: "info@globaltoner.pt",
          messageId: `<m${seq}@cliente.pt>`,
          fromAddress: "ana@cliente.pt",
          fromName: "Ana Silva",
          toAddresses: ["info@globaltoner.pt"],
          subject: "Avaria na impressora",
          textBody: "A impressora não liga.",
          sentAt: new Date(Date.UTC(2027, 0, 1, 9, seq)).toISOString(),
          ...body,
        })
        .expect(201)
    ).body as { id: string; messageId: string };
  };
  const list = async (query: Record<string, unknown> = {}, auth = admin) =>
    (await api().get("/service-requests").query(query).set("Authorization", auth).expect(200)).body as { items: Req[]; nextCursor: string | null };
  const one = async (id: string, auth = admin) => (await api().get(`/service-requests/${id}`).set("Authorization", auth).expect(200)).body as Req;
  const thread = async (id: string, auth = admin) =>
    ((await api().get(`/service-requests/${id}/messages`).set("Authorization", auth).expect(200)).body.items as Msg[]).reverse();
  const reply = (id: string, body: Record<string, unknown>, auth = tecnico.auth) => api().post(`/service-requests/${id}/reply`).set("Authorization", auth).send(body);
  const status = (id: string, value: string) => api().patch(`/tasks/${id}`).set("Authorization", admin).send({ status: value }).expect(200);
  /** Liga o módulo, cria a regra e abre um pedido; devolve o pedido e o email que o abriu. */
  const opened = async (body: Record<string, unknown> = {}) => {
    const mail = await ingest(body);
    const [req] = (await list({ view: "OPEN", search: (body.subject as string) ?? "Avaria" })).items;
    return { req, mail };
  };
  const ready = async () => {
    await setModule("atendimento", true);
    await createRule().expect(201);
  };

  it("o módulo, a regra e o pedido novo; o tipo só se cria no atendimento", async () => {
    await api().get("/service-requests").set("Authorization", admin).expect(404);
    const off = await createRule().expect(400);
    expect(off.body.message).toBe("O módulo «Atendimento» está desligado");
    await setModule("atendimento", true);
    await createRule().expect(201);
    await createRule({ target: "TASK", taskTypeId: "PEDIDO" }).expect(400);

    const mail = await ingest({ fromAddress: "Ana@Cliente.PT" });
    const { items } = await list();
    expect(items).toHaveLength(1);
    const req = items[0];
    expect(req).toMatchObject({
      title: "Avaria na impressora",
      status: "PENDING",
      awaiting: "US",
      customerName: "Ana Silva",
      customerAddress: "ana@cliente.pt",
      assignee: { id: tecnico.id },
      contact: { id: contactId },
      company: { id: companyId },
      account: { email: "info@globaltoner.pt" },
      firstResponseAt: null,
      serviceCase: null,
    });
    expect(req.code).toBe(`AT-${String(req.number).padStart(4, "0")}`);
    const msgs = await thread(req.id);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ kind: "INBOUND", author: null, body: null, email: { textBody: "A impressora não liga.", subject: "Avaria na impressora", redacted: false } });
    // O texto do email não se copia para a tarefa (segue a conservação dos emails).
    expect(await prisma().workItem.findUniqueOrThrow({ where: { id: req.id } })).toMatchObject({ typeId: "PEDIDO", description: null, assigneeId: tecnico.id });
    const log = (await api().get("/email-intake/log").set("Authorization", admin).expect(200)).body.items;
    expect(log[0]).toMatchObject({ status: "CREATED", workItem: { id: req.id, typeId: "PEDIDO" } });
    expect(await prisma().serviceRequestMessage.findFirstOrThrow({ where: { requestId: req.id } })).toMatchObject({ emailMessageId: mail.id });
    const notes = await prisma().notification.findMany({ where: { userId: tecnico.id } });
    expect(notes).toEqual([expect.objectContaining({ type: "TASK_ASSIGNED", title: "Pedido de atendimento atribuído: «Avaria na impressora»", link: `/atendimento/${req.id}` })]);
    // Sem assunto: «Email de …».
    await ingest({ subject: "", fromAddress: "rui@outro.pt", fromName: null });
    expect((await list({ search: "rui@outro" })).items[0].title).toBe("Email de rui@outro.pt");

    // O tipo só se cria no atendimento, e nem o pedido muda de tipo nem uma tarefa passa a pedido; não tem passos.
    expect((await api().post("/tasks").set("Authorization", admin).send({ title: "X", typeId: "PEDIDO" }).expect(400)).body.message).toBe("Os pedidos de atendimento criam-se no atendimento");
    expect((await api().patch(`/tasks/${req.id}`).set("Authorization", admin).send({ typeId: "TAREFA" }).expect(400)).body.message).toBe("Um pedido de atendimento não pode mudar de tipo");
    const task = (await api().post("/tasks").set("Authorization", admin).send({ title: "Tarefa" }).expect(201)).body;
    await api().patch(`/tasks/${task.id}`).set("Authorization", admin).send({ typeId: "PEDIDO" }).expect(400);
    await api().post("/work-item-types/PEDIDO/workflow").set("Authorization", admin).send({}).expect(400);
    await api().patch(`/tasks/${req.id}`).set("Authorization", admin).send({ dueDate: "2027-01-08T10:00:00.000Z" }).expect(200);
    const repeat = await api().put(`/tasks/${req.id}/recurrence`).set("Authorization", admin).send({ frequency: "WEEKLY", interval: 1, mode: "AFTER_CLOSE" }).expect(400);
    expect(repeat.body.message).toBe("Os pedidos de atendimento não se repetem");

    // Desligado: sem API, a resposta não entra na conversa (segue a entrada por email), e a regra falha no registo.
    await setModule("atendimento", false);
    await api().get("/service-requests").set("Authorization", admin).expect(404);
    await ingest({ inReplyTo: mail.messageId, subject: "Re: Avaria na impressora", textBody: "Com o módulo desligado." });
    expect(await prisma().serviceRequestMessage.count({ where: { requestId: req.id } })).toBe(1);
    await ingest({ subject: "Outro assunto" });
    const failed = (await api().get("/email-intake/log").query({ status: "FAILED" }).set("Authorization", admin).expect(200)).body.items;
    expect(failed[0]).toMatchObject({ status: "FAILED", error: "O módulo «Atendimento» está desligado" });
  });

  it("as respostas do cliente: pelos cabeçalhos e pela marca (só do cliente); reabre o resolvido, não o fechado; avisa o responsável", async () => {
    await ready();
    const { req, mail } = await opened();
    // Pelo In-Reply-To do email dele.
    await ingest({ subject: "Re: Avaria na impressora", textBody: "Já tentei desligar.", inReplyTo: mail.messageId });
    // Pelas References de uma resposta nossa.
    await reply(req.id, { body: "Vamos ver isso." }).expect(201);
    await ingest({ subject: "Re: Re: Avaria", textBody: "Obrigada.", references: ["<nada@x>", "<out1@globaltoner.pt>"] });
    // Pela marca no assunto, do próprio cliente (sem cabeçalhos).
    await ingest({ subject: `Fwd: nova info ${req.code.replace("AT", "[AT")}]`, textBody: "Esqueci-me de dizer.", fromAddress: "ANA@Cliente.PT" });
    // A marca de outro remetente não junta: abre outro pedido (a regra apanha tudo).
    await ingest({ subject: `Isto é meu [${req.code}]`, fromAddress: "intruso@outro.pt", fromName: "Intruso" });
    const kinds = (await thread(req.id)).map((m) => [m.kind, m.email?.textBody]);
    expect(kinds).toEqual([
      ["INBOUND", "A impressora não liga."],
      ["INBOUND", "Já tentei desligar."],
      ["OUTBOUND", "Vamos ver isso."],
      ["INBOUND", "Obrigada."],
      ["INBOUND", "Esqueci-me de dizer."],
    ]);
    expect((await list({ view: "OPEN" })).items.map((r) => r.customerAddress).sort()).toEqual(["ana@cliente.pt", "intruso@outro.pt"]);
    expect(await one(req.id)).toMatchObject({ status: "IN_PROGRESS", awaiting: "US" });
    const replies = await prisma().notification.findMany({ where: { userId: tecnico.id, type: "SERVICE_REQUEST_REPLY" }, orderBy: { createdAt: "asc" } });
    expect(replies).toHaveLength(3);
    expect(replies[0]).toMatchObject({ title: `${req.code}: resposta de Ana Silva <ana@cliente.pt>`, body: "«Avaria na impressora»", link: `/atendimento/${req.id}` });

    // Resolvido: a resposta reabre-o (e o aviso diz).
    await status(req.id, "DONE");
    await ingest({ inReplyTo: mail.messageId, textBody: "Voltou a falhar." });
    expect(await one(req.id)).toMatchObject({ status: "IN_PROGRESS", awaiting: "US" });
    const last = await prisma().notification.findFirstOrThrow({ where: { userId: tecnico.id, type: "SERVICE_REQUEST_REPLY" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    expect(last.body).toBe("«Avaria na impressora» estava resolvido e foi reaberto.");
    // Fechado: junta-se mas não reabre.
    await status(req.id, "CANCELLED");
    await ingest({ inReplyTo: mail.messageId, textBody: "Lixo." });
    expect(await one(req.id)).toMatchObject({ status: "CANCELLED" });
    expect((await thread(req.id)).map((m) => m.email?.textBody).slice(-2)).toEqual(["Voltou a falhar.", "Lixo."]);
    // As respostas automáticas não entram; a mesma mensagem duas vezes não duplica.
    await ingest({ inReplyTo: mail.messageId, textBody: "Estou de férias.", autoReply: true });
    expect(await thread(req.id)).toHaveLength(7);
  });

  it("responder: da caixa do pedido, com os cabeçalhos e a marca; o estado e a primeira resposta; a falha; notas; quem pode", async () => {
    await ready();
    const { req, mail } = await opened({ accountEmail: "suporte@globaltoner.pt", toAddresses: ["suporte@globaltoner.pt"], subject: "RE: [AT-9999] Avaria na impressora" });
    expect(req.account).toEqual({ id: suporteId, email: "suporte@globaltoner.pt" });
    // O assunto da resposta vem do email, mesmo que o título do pedido tenha mudado.
    await api().patch(`/tasks/${req.id}`).set("Authorization", admin).send({ title: "Impressora da receção" }).expect(200);

    const first = (await reply(req.id, { body: "Olá Ana,\nvamos ver." }).expect(201)).body;
    expect(first).toMatchObject({ warning: null, message: { kind: "OUTBOUND", author: { id: tecnico.id }, email: { textBody: "Olá Ana,\nvamos ver." } } });
    expect(transport.mock.calls[0][0]).toMatchObject({ host: "smtp.suporte" });
    expect(sent[0]).toEqual({
      from: "suporte@globaltoner.pt",
      to: ["ana@cliente.pt"],
      subject: `Re: Avaria na impressora [${req.code}]`,
      text: "Olá Ana,\nvamos ver.",
      inReplyTo: mail.messageId,
      references: [mail.messageId],
    });
    const after = await one(req.id);
    expect(after).toMatchObject({ status: "IN_PROGRESS", awaiting: "CUSTOMER" });
    expect(after.firstResponseAt).not.toBeNull();
    const outbound = await prisma().emailMessage.findFirstOrThrow({ where: { direction: "OUTBOUND" } });
    expect(outbound).toMatchObject({ accountId: suporteId, messageId: "<out1@globaltoner.pt>", contactId, companyId, toAddresses: ["ana@cliente.pt"] });

    // O cliente responde; a segunda resposta refere a conversa toda e responde ao último dele; «e resolver».
    const theirs = await ingest({ accountEmail: "suporte@globaltoner.pt", inReplyTo: "<out1@globaltoner.pt>", subject: `Re: Avaria na impressora [${req.code}]` });
    expect((await reply(req.id, { body: "Resolvido.", resolve: true }).expect(201)).body.warning).toBeNull();
    expect(sent[1]).toMatchObject({ inReplyTo: theirs.messageId, references: [mail.messageId, "<out1@globaltoner.pt>", theirs.messageId], subject: `Re: Avaria na impressora [${req.code}]` });
    const resolved = await one(req.id);
    expect(resolved).toMatchObject({ status: "DONE", awaiting: "CUSTOMER", firstResponseAt: after.firstResponseAt });

    // Falha do SMTP: 502 e nada se grava.
    sendMail.mockRejectedValueOnce(new Error("Connection refused"));
    const failed = await reply(req.id, { body: "Outra." }).expect(502);
    expect(failed.body.message).toBe("O email não saiu: Connection refused");
    expect(await thread(req.id)).toHaveLength(4);
    expect(await prisma().emailMessage.count({ where: { direction: "OUTBOUND" } })).toBe(2);

    // Validação; fechado não responde; a nota fica e não sai.
    await reply(req.id, { body: "" }).expect(400);
    await reply(req.id, { body: "x".repeat(20_001) }).expect(400);
    const note = (await api().post(`/service-requests/${req.id}/notes`).set("Authorization", tecnico.auth).send({ body: "  Ligar-lhe amanhã  " }).expect(201)).body;
    expect(note).toMatchObject({ kind: "NOTE", body: "Ligar-lhe amanhã", email: null, author: { id: tecnico.id } });
    await api().post(`/service-requests/${req.id}/notes`).set("Authorization", tecnico.auth).send({ body: "   " }).expect(400);
    expect(sendMail).toHaveBeenCalledTimes(3);
    await status(req.id, "CANCELLED");
    expect((await reply(req.id, { body: "Olá" }).expect(400)).body.message).toBe("O pedido está fechado: reabre-o para responder");

    // Leitura apenas: lê, não escreve.
    expect((await thread(req.id, leitura)).length).toBe(5);
    await reply(req.id, { body: "Olá" }, leitura).expect(403);
    await api().post(`/service-requests/${req.id}/notes`).set("Authorization", leitura).send({ body: "x" }).expect(403);
    await api().get("/service-requests/00000000-0000-0000-0000-000000000000").set("Authorization", admin).expect(404);
    await api().get("/service-requests/nao-e-uuid").set("Authorization", admin).expect(400);
  });

  it("se a caixa do pedido deixou de existir, a resposta sai da primeira", async () => {
    await ready();
    const { req } = await opened({ accountEmail: "suporte@globaltoner.pt" });
    await prisma().emailAccount.delete({ where: { id: suporteId } });
    expect((await one(req.id)).account).toBeNull();
    await reply(req.id, { body: "Olá." }).expect(201);
    expect(transport.mock.calls[0][0]).toMatchObject({ host: "smtp.info" });
    expect(sent[0]).toMatchObject({ from: "info@globaltoner.pt", to: ["ana@cliente.pt"] });
  });

  it("a resposta que não consegue mudar o estado sai na mesma, com aviso", async () => {
    await ready();
    // Uma checklist obrigatória no tipo: «e resolver» não resolve (falta marcar), mas a resposta saiu e ficou.
    await api().put("/work-item-types/PEDIDO/checklist").set("Authorization", admin).send({ required: true, items: [{ label: "Confirmar com o cliente" }] }).expect(200);
    const { req } = await opened();
    const res = (await reply(req.id, { body: "Feito.", resolve: true }).expect(201)).body;
    expect(res.warning).toBe("A resposta saiu, mas o estado do pedido não mudou: A checklist tem de estar completa para concluir: falta 1 de 1 item");
    expect(await one(req.id)).toMatchObject({ status: "IN_PROGRESS", awaiting: "CUSTOMER" });
    expect((await thread(req.id)).map((m) => m.kind)).toEqual(["INBOUND", "OUTBOUND"]);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it("a caixa: separadores, só os meus, pesquisa sem acentos e pelo número, páginas, âmbito e contagens", async () => {
    await ready();
    const bruno = await person("Bruno Comercial", "COMERCIAL");
    const carla = await person("Carla Comercial", "COMERCIAL");
    const a = (await opened({ subject: "Toner acabou", fromAddress: "joao@matos.pt", fromName: "João Matos" })).req;
    const b = (await opened({ subject: "Papel encravado", fromAddress: "rita@x.pt", fromName: "Rita" })).req;
    const c = (await opened({ subject: "Orçamento de POS", fromAddress: "zé@y.pt", fromName: "Zé" })).req;
    await api().patch(`/tasks/${a.id}`).set("Authorization", admin).send({ assigneeId: bruno.id }).expect(200);
    await api().patch(`/tasks/${b.id}`).set("Authorization", admin).send({ assigneeId: carla.id }).expect(200);
    await reply(b.id, { body: "Já vamos." }, carla.auth).expect(201);
    await status(c.id, "DONE");

    const ids = async (query: Record<string, unknown>, auth = admin) => (await list(query, auth)).items.map((r) => r.id);
    expect(await ids({})).toEqual([b.id, a.id]); // a mais recente primeiro (a resposta a b é a última mensagem)
    expect(await ids({ view: "WAITING_US" })).toEqual([a.id]);
    expect(await ids({ view: "WAITING_CUSTOMER" })).toEqual([b.id]);
    expect(await ids({ view: "DONE" })).toEqual([c.id]);
    expect(await ids({ view: "CANCELLED" })).toEqual([]);
    await api().get("/service-requests").query({ view: "NADA" }).set("Authorization", admin).expect(400);
    expect(await ids({ mine: "true" }, bruno.auth)).toEqual([a.id]);
    expect(await ids({ search: "joao" })).toEqual([a.id]);
    expect(await ids({ search: "MATOS.PT" })).toEqual([a.id]);
    expect(await ids({ search: "encravado" })).toEqual([b.id]);
    expect(await ids({ search: c.code, view: "DONE" })).toEqual([c.id]);
    expect(await ids({ search: String(a.number) })).toContain(a.id);
    const p1 = await list({ limit: 1 });
    expect(p1.items.map((r) => r.id)).toEqual([b.id]);
    expect((await list({ limit: 1, cursor: p1.nextCursor })).items.map((r) => r.id)).toEqual([a.id]);

    // Âmbito: com «os meus», a Carla só vê o dela, e o do Bruno é 404 (também a conversa e responder).
    await app.get(ScopesService).set("workItems", "COMERCIAL", "OWN");
    expect(await ids({}, carla.auth)).toEqual([b.id]);
    expect(await ids({ mine: "true" }, carla.auth)).toEqual([b.id]);
    await api().get(`/service-requests/${a.id}`).set("Authorization", carla.auth).expect(404);
    await api().get(`/service-requests/${a.id}/messages`).set("Authorization", carla.auth).expect(404);
    await reply(a.id, { body: "Olá" }, carla.auth).expect(404);
    // As contagens: os meus em aberto à espera de nós.
    expect((await api().get("/service-requests/counts").set("Authorization", bruno.auth).expect(200)).body).toEqual({ waitingUs: 1, queued: 0 });
    expect((await api().get("/service-requests/counts").set("Authorization", carla.auth).expect(200)).body).toEqual({ waitingUs: 0, queued: 0 });
    // O resolvido do técnico (ainda «à espera de nós») já não conta.
    expect((await api().get("/service-requests/counts").set("Authorization", tecnico.auth).expect(200)).body).toEqual({ waitingUs: 0, queued: 0 });
    // A conversa em páginas.
    for (let i = 0; i < 3; i++) await api().post(`/service-requests/${a.id}/notes`).set("Authorization", bruno.auth).send({ body: `nota ${i}` }).expect(201);
    const m1 = (await api().get(`/service-requests/${a.id}/messages`).query({ limit: 2 }).set("Authorization", bruno.auth).expect(200)).body;
    expect(m1.items.map((m: Msg) => m.body)).toEqual(["nota 2", "nota 1"]);
    const m2 = (await api().get(`/service-requests/${a.id}/messages`).query({ limit: 2, cursor: m1.nextCursor }).set("Authorization", bruno.auth).expect(200)).body;
    expect(m2.items.map((m: Msg) => m.body ?? m.kind)).toEqual(["nota 0", "INBOUND"]);
    expect(m2.nextCursor).toBeNull();
  });

  it("converter em assistência: uma vez, com o texto do primeiro email, a nota, e resolve (ou não)", async () => {
    await ready();
    const { req } = await opened({ textBody: "A multifunções faz barulho.\r\nJá desliguei." });
    const res = (await api().post(`/service-requests/${req.id}/convert`).set("Authorization", tecnico.auth).send({}).expect(201)).body;
    expect(res.warning).toBeNull();
    expect(res.request).toMatchObject({ status: "DONE", serviceCase: { id: res.serviceCase.id, code: res.serviceCase.code } });
    const sc = (await api().get(`/service-cases/${res.serviceCase.id}`).set("Authorization", admin).expect(200)).body;
    expect(sc).toMatchObject({ reportedProblem: "A multifunções faz barulho.\nJá desliguei.", workItem: { title: "Avaria na impressora", contact: { id: contactId }, company: { id: companyId }, assignee: { id: tecnico.id } } });
    expect((await thread(req.id)).map((m) => m.body).pop()).toBe(`Convertido na assistência ${res.serviceCase.code}`);
    const again = await api().post(`/service-requests/${req.id}/convert`).set("Authorization", tecnico.auth).send({}).expect(409);
    expect(again.body.message).toBe(`O pedido já foi convertido na assistência ${res.serviceCase.code}`);

    const other = (await opened({ subject: "Segunda avaria" })).req;
    const outro = await person("Outro Técnico", "TECNICO");
    const kept = (await api().post(`/service-requests/${other.id}/convert`).set("Authorization", tecnico.auth).send({ resolve: false, assigneeId: outro.id }).expect(201)).body;
    expect(kept.request.status).toBe("PENDING");
    expect((await api().get(`/service-cases/${kept.serviceCase.id}`).set("Authorization", admin).expect(200)).body.workItem.assignee.id).toBe(outro.id);
    await api().post(`/service-requests/${other.id}/convert`).set("Authorization", tecnico.auth).send({ assigneeId: "x" }).expect(400);
    await api().post(`/service-requests/${other.id}/convert`).set("Authorization", leitura).send({}).expect(403);

    const third = (await opened({ subject: "Terceira" })).req;
    await setModule("sla", false);
    await setModule("assistencias", false);
    expect((await api().post(`/service-requests/${third.id}/convert`).set("Authorization", tecnico.auth).send({}).expect(400)).body.message).toBe("O módulo «Assistências» está desligado");
  });

  it("anonimizar o contacto apaga o cliente dos pedidos dele e os emails da conversa", async () => {
    await ready();
    const { req } = await opened({ fromAddress: "novo@cliente.pt", fromName: "Pedro Novo" });
    expect(req.contact).toBeNull();
    await reply(req.id, { body: "Olá Pedro" }).expect(201);
    // O pedido é ligado ao contacto depois de os emails chegarem (os emails não têm o contacto).
    const pedro = (await prisma().contact.create({ data: { name: "Pedro Novo", email: "outro@cliente.pt" } })).id;
    await api().patch(`/tasks/${req.id}`).set("Authorization", admin).send({ contactId: pedro }).expect(200);
    await api().post(`/contacts/${pedro}/anonymize`).set("Authorization", admin).expect(200);
    expect(await one(req.id)).toMatchObject({ customerName: null, customerAddress: null });
    const msgs = await thread(req.id);
    expect(msgs.map((m) => m.email?.redacted)).toEqual([true, true]);
    expect(msgs[0].email?.textBody).toBeNull();
    expect((await reply(req.id, { body: "Olá" }).expect(400)).body.message).toBe("O pedido já não tem o endereço do cliente (foi anonimizado)");
    // A pesquisa pelo endereço antigo já não o encontra.
    expect((await list({ search: "novo@cliente" })).items).toEqual([]);
  });
});
