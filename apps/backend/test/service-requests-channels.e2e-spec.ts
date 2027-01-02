import { INestApplication } from "@nestjs/common";
import axios from "axios";
import * as nodemailer from "nodemailer";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { expectConforms } from "./openapi-conformance";
import { ModulesService } from "../src/modules/modules.service";
import { ScopesService } from "../src/auth/scopes.service";
import { ZadarmaService } from "../src/zadarma/zadarma.service";
import { RetentionService } from "../src/personal-data/retention.service";
import { ServiceRequestsService } from "../src/service-requests/service-requests.service";

// Fase 10h2 (docs/plano-fase-10-modulos-adicionais.md): atendimento — WhatsApp, formulário, chamadas perdidas, à mão.
describe("Atendimento: outros canais (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let adminId: string;
  let leitura: string;
  let tecnico: { id: string; auth: string };
  let relay: string;
  let form: string;
  let contactId: string;
  let companyId: string;
  let seq = 0;
  let sent: Array<Record<string, unknown>>;

  type Req = {
    id: string;
    code: string;
    channel: string;
    title: string;
    status: string;
    awaiting: string;
    customerName: string | null;
    customerAddress: string | null;
    customerPhone: string | null;
    replyChannel: string | null;
    firstResponseAt: string | null;
    assignee: { id: string };
    contact: { id: string } | null;
    company: { id: string } | null;
  };
  type Msg = { id: string; kind: string; channel: string; body: string | null; redacted: boolean; author: { id: string } | null; delivery: { status: string; error: string | null } | null; email: { subject: string | null } | null };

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
    const t = await createUser(prisma(), "TECNICO", "Rui Técnico");
    tecnico = { id: t.id, auth: await bearerFor(app, t) };
    relay = (await api().post("/api-keys").set("Authorization", admin).send({ name: "n8n WhatsApp", scopes: ["whatsapp:relay"] }).expect(201)).body.key;
    form = (await api().post("/api-keys").set("Authorization", admin).send({ name: "Formulário do site", scopes: ["service-requests:write"] }).expect(201)).body.key;
    companyId = (await prisma().company.create({ data: { name: "Gráfica São João", phone: "+351 219 876 543" } })).id;
    contactId = (await prisma().contact.create({ data: { name: "Maria Silva", email: "Maria@Cliente.pt", mobilePhone: "912 345 678", companyId } })).id;
    sent = [];
    let out = 0;
    const sendMail = jest.fn().mockImplementation(async (mail: Record<string, unknown>) => {
      sent.push(mail);
      out += 1;
      return { messageId: `<out${out}@globaltoner.pt>` };
    });
    jest.spyOn(nodemailer, "createTransport").mockReturnValue({ sendMail } as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  const bearer = (k: string) => ({ Authorization: `Bearer ${k}` });
  const setModule = (id: string, enabled: boolean) => api().patch(`/modules/${id}`).set("Authorization", admin).send({ enabled }).expect(200);
  const whatsapp = (body: Record<string, unknown>, k = relay) => api().post("/api/v1/whatsapp/messages").set(bearer(k)).send(body);
  const inbound = async (body: Record<string, unknown> = {}) => {
    seq += 1;
    const res = await whatsapp({ external_id: `wa-in-${seq}`, from: "351912345678@c.us", name: "Maria", text: `Mensagem ${seq}`, ...body }).expect(201);
    expectConforms(res, "POST", "/api/v1/whatsapp/messages");
    return res.body.data as { message_id: string; request_id: string; request_code: string; created_request: boolean; duplicate: boolean };
  };
  const postForm = (body: Record<string, unknown>, idem: string | null = `form-${++seq}-idem`) => {
    const r = api().post("/api/v1/service-requests").set(bearer(form));
    return (idem ? r.set("Idempotency-Key", idem) : r).send(body);
  };
  const one = async (id: string, auth = admin) => (await api().get(`/service-requests/${id}`).set("Authorization", auth).expect(200)).body as Req;
  const thread = async (id: string) => ((await api().get(`/service-requests/${id}/messages`).set("Authorization", admin).expect(200)).body.items as Msg[]).reverse();
  const reply = (id: string, body: Record<string, unknown>, auth = admin) => api().post(`/service-requests/${id}/reply`).set("Authorization", auth).send(body);
  const status = (id: string, value: string) => api().patch(`/tasks/${id}`).set("Authorization", admin).send({ status: value }).expect(200);
  const outbox = (query: Record<string, unknown> = {}) => api().get("/api/v1/whatsapp/outbox").query(query).set(bearer(relay));
  const result = (id: string, body: Record<string, unknown>) => api().post(`/api/v1/whatsapp/outbox/${id}/result`).set(bearer(relay)).send(body);
  const manual = (body: Record<string, unknown>, auth = tecnico.auth) => api().post("/service-requests").set("Authorization", auth).send({ channel: "COUNTER", title: "Tinteiro novo", ...body });
  const waitDeliveries = async (subscriptionId: string, n: number) => {
    for (let i = 0; i < 60; i++) {
      const rows = await prisma().webhookDelivery.findMany({ where: { subscriptionId }, orderBy: { createdAt: "asc" } });
      if (rows.length >= n) return rows;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("O webhook não chegou");
  };

  it("WhatsApp a entrar: pedido novo, junta, repetido, reabre até 7 dias, o fechado e o antigo abrem outro; âmbitos e módulo", async () => {
    await whatsapp({ external_id: "x", from: "351912345678", text: "Olá" }).expect(404);
    await setModule("atendimento", true);

    // Os âmbitos: a chave do formulário não entra no WhatsApp, e a do n8n não cria pedidos do formulário.
    const denied = await whatsapp({ external_id: "x", from: "351912345678", text: "Olá" }, form).expect(403);
    expectConforms(denied, "POST", "/api/v1/whatsapp/messages");
    await api().post("/api/v1/service-requests").set({ ...bearer(relay), "Idempotency-Key": "relay-no-form" }).send({ name: "X", email: "x@y.pt", message: "m" }).expect(403);
    await api().get("/api/v1/whatsapp/outbox").set(bearer(form)).expect(403);
    const bad = await whatsapp({ external_id: "x", from: "anónimo", text: "Olá" }).expect(400);
    expect(bad.body.error.message).toBe("O número de quem enviou não é válido");
    await whatsapp({ external_id: "x", from: "351912345678", text: "   " }).expect(400);

    const first = await inbound({ text: "\n Bom dia\nA impressora não imprime" });
    expect(first).toMatchObject({ created_request: true, duplicate: false });
    const req = await one(first.request_id);
    expect(req).toMatchObject({
      code: first.request_code,
      channel: "WHATSAPP",
      title: "Bom dia",
      status: "PENDING",
      awaiting: "US",
      customerName: "Maria",
      customerAddress: "+351912345678",
      customerPhone: "+351912345678",
      replyChannel: "WHATSAPP",
      assignee: { id: adminId },
      contact: { id: contactId },
      company: { id: companyId },
    });
    expect(await thread(req.id)).toMatchObject([{ id: first.message_id, kind: "INBOUND", channel: "WHATSAPP", body: "Bom dia\nA impressora não imprime", author: null, delivery: null, email: null, redacted: false }]);
    // A pesquisa encontra pelo telefone.
    const found = (await api().get("/service-requests").query({ search: "912345678" }).set("Authorization", admin).expect(200)).body.items as Req[];
    expect(found.map((r) => r.id)).toEqual([req.id]);

    // O mesmo id outra vez: a mesma mensagem, sem juntar.
    const again = await inbound({ external_id: `wa-in-${seq}`, text: "outra coisa" });
    expect(again).toEqual({ ...first, created_request: false, duplicate: true });
    expect(await thread(req.id)).toHaveLength(1);

    // O mesmo número noutro formato junta-se ao pedido em aberto, e o responsável é avisado.
    await prisma().serviceRequest.update({ where: { workItemId: req.id }, data: { awaiting: "CUSTOMER" } });
    const second = await inbound({ from: "+351 912 345 678", name: null });
    expect(second).toMatchObject({ request_id: req.id, created_request: false, duplicate: false });
    expect((await one(req.id)).awaiting).toBe("US");
    const notes = await prisma().notification.findMany({ where: { type: "SERVICE_REQUEST_REPLY", userId: adminId } });
    expect(notes.map((n) => n.title)).toEqual([`${req.code}: resposta de +351912345678`]);

    // Resolvido há 6 dias: reabre.
    await status(req.id, "DONE");
    await prisma().serviceRequest.update({ where: { workItemId: req.id }, data: { lastMessageAt: new Date(Date.now() - 6 * 864e5) } });
    expect((await inbound()).request_id).toBe(req.id);
    expect((await one(req.id)).status).toBe("IN_PROGRESS");

    // Resolvido há 8 dias: abre outro.
    await status(req.id, "DONE");
    await prisma().serviceRequest.update({ where: { workItemId: req.id }, data: { lastMessageAt: new Date(Date.now() - 8 * 864e5) } });
    const later = await inbound({ text: "Outra avaria" });
    const laterExternalId = `wa-in-${seq}`;
    expect(later.created_request).toBe(true);
    expect(later.request_id).not.toBe(req.id);
    expect((await one(req.id)).status).toBe("DONE");
    // A seguinte junta-se ao pedido mais recente do número (não ao antigo).
    expect(await inbound()).toMatchObject({ request_id: later.request_id, created_request: false });

    // O mais recente fechado (lixo): abre outro.
    await status(later.request_id, "CANCELLED");
    // Repetida depois de o pedido fechar: continua a ser a mesma mensagem, e não abre outro.
    expect(await inbound({ external_id: laterExternalId })).toEqual({ ...later, created_request: false, duplicate: true });
    const third = await inbound({ from: "00351912345678" });
    expect(third.created_request).toBe(true);
    expect(third.request_id).not.toBe(later.request_id);

    // Um número sem contacto: pedido sem contacto, com o título por omissão se o texto for só espaços numa linha.
    const stranger = await inbound({ from: "34612345678@c.us", name: "Pepe" });
    expect(await one(stranger.request_id)).toMatchObject({ contact: null, company: null, customerAddress: "+34612345678", title: `Mensagem ${seq}` });
    // A empresa pelo telefone, quando nenhum contacto o tem.
    const viaCompany = await inbound({ from: "351219876543@c.us" });
    expect(await one(viaCompany.request_id)).toMatchObject({ contact: null, company: { id: companyId } });

    // Com o módulo desligado, 404.
    await setModule("atendimento", false);
    await whatsapp({ external_id: "off", from: "351912345678", text: "Olá" }).expect(404);
  });

  it("WhatsApp a sair: a fila, o evento só com os ids, o resultado, repetir e tentar outra vez", async () => {
    await setModule("atendimento", true);
    const sub = (await api().post("/webhooks/subscriptions").set("Authorization", admin).send({ name: "n8n", url: "http://127.0.0.1:9/hook", events: ["service_request.whatsapp_reply"] }).expect(201)).body;
    const { request_id: id, request_code: code } = await inbound();

    const res = await reply(id, { body: "Vamos já ver isso." }).expect(201);
    const out = res.body.message as Msg;
    expect(out).toMatchObject({ kind: "OUTBOUND", channel: "WHATSAPP", body: "Vamos já ver isso.", email: null, delivery: { status: "PENDING", error: null }, author: { id: adminId } });
    expect(sent).toEqual([]);
    const req = await one(id);
    expect(req).toMatchObject({ status: "IN_PROGRESS", awaiting: "CUSTOMER" });
    expect(req.firstResponseAt).not.toBeNull();

    const [delivery] = await waitDeliveries(sub.id, 1);
    expect(delivery.eventType).toBe("service_request.whatsapp_reply");
    expect((delivery.payload as { data: unknown }).data).toEqual({ message_id: out.id, request_id: id, code });
    expect(JSON.stringify(delivery.payload)).not.toContain("Vamos já ver");

    // A fila: as por enviar, as mais antigas primeiro, paginadas.
    const second = (await reply(id, { body: "E outra coisa." }).expect(201)).body.message as Msg;
    const page1 = await outbox({ limit: 1 }).expect(200);
    expectConforms(page1, "GET", "/api/v1/whatsapp/outbox");
    expect(page1.body.data).toEqual([
      { id: out.id, request_id: id, request_code: code, to: "+351912345678", text: "Vamos já ver isso.", status: "pending", error: null, external_id: null, created_at: expect.any(String) },
    ]);
    const page2 = await outbox({ limit: 1, cursor: page1.body.next_cursor }).expect(200);
    expect(page2.body.data.map((m: { id: string }) => m.id)).toEqual([second.id]);
    expect(page2.body.next_cursor).toBeNull();
    const single = await api().get(`/api/v1/whatsapp/outbox/${out.id}`).set(bearer(relay)).expect(200);
    expectConforms(single, "GET", "/api/v1/whatsapp/outbox/{id}");
    const missing = await api().get("/api/v1/whatsapp/outbox/00000000-0000-4000-8000-000000000000").set(bearer(relay)).expect(404);
    expectConforms(missing, "GET", "/api/v1/whatsapp/outbox/{id}");
    await api().get("/api/v1/whatsapp/outbox/nao-e-uuid").set(bearer(relay)).expect(400);
    // Uma mensagem do cliente não é da fila.
    const [firstIn] = await thread(id);
    await api().get(`/api/v1/whatsapp/outbox/${firstIn.id}`).set(bearer(relay)).expect(404);

    // Não saiu: fica com a razão e sai da fila; repetir não muda nada.
    const failed = await result(out.id, { status: "failed", error: "WAHA em baixo" }).expect(200);
    expectConforms(failed, "POST", "/api/v1/whatsapp/outbox/{id}/result");
    expect(failed.body.data).toMatchObject({ status: "failed", error: "WAHA em baixo" });
    expect((await result(out.id, { status: "failed", error: "outra razão" }).expect(200)).body.data.error).toBe("WAHA em baixo");
    expect((await outbox().expect(200)).body.data.map((m: { id: string }) => m.id)).toEqual([second.id]);
    expect((await thread(id)).find((m) => m.id === out.id)!.delivery).toEqual({ status: "FAILED", error: "WAHA em baixo" });
    await result(out.id, { status: "talvez" }).expect(400);

    // Tentar outra vez: volta à fila e avisa outra vez; só a que não saiu.
    await api().post(`/service-requests/${id}/messages/${out.id}/retry`).set("Authorization", leitura).expect(403);
    await api().post(`/service-requests/${id}/messages/${second.id}/retry`).set("Authorization", admin).expect(400);
    await api().post(`/service-requests/${id}/messages/${firstIn.id}/retry`).set("Authorization", admin).expect(404);
    const retried = await api().post(`/service-requests/${id}/messages/${out.id}/retry`).set("Authorization", admin).expect(201);
    expect(retried.body.delivery).toEqual({ status: "PENDING", error: null });
    const deliveries = await waitDeliveries(sub.id, 3);
    expect(deliveries.map((d) => (d.payload as { data: { message_id: string } }).data.message_id)).toEqual([out.id, second.id, out.id]);

    // Enviada (com o id do WhatsApp); nada volta atrás; o atrasado depois de «não saiu» conta.
    const ok = await result(out.id, { status: "sent", external_id: "wa-out-1" }).expect(200);
    expect(ok.body.data).toMatchObject({ status: "sent", error: null, external_id: "wa-out-1" });
    expect((await result(out.id, { status: "failed", error: "tarde" }).expect(200)).body.data.status).toBe("sent");
    await result(second.id, { status: "failed", error: "x" }).expect(200);
    expect((await result(second.id, { status: "sent" }).expect(200)).body.data).toMatchObject({ status: "sent", error: null, external_id: null });
    // O mesmo id do WhatsApp noutra mensagem: 409.
    const third = (await reply(id, { body: "Terceira." }).expect(201)).body.message as Msg;
    expect((await result(third.id, { status: "sent", external_id: "wa-out-1" }).expect(409)).body.error.code).toBe("conflict");
    expect((await outbox().expect(200)).body.data.map((m: { id: string }) => m.id)).toEqual([third.id]);

    // Num pedido fechado não se volta a enviar.
    await result(third.id, { status: "failed" }).expect(200);
    expect((await thread(id)).find((m) => m.id === third.id)!.delivery).toEqual({ status: "FAILED", error: "Sem razão indicada" });
    await status(id, "CANCELLED");
    expect((await api().post(`/service-requests/${id}/messages/${third.id}/retry`).set("Authorization", admin).expect(400)).body.message).toBe("O pedido está fechado: reabre-o para responder");
  });

  it("o formulário do site e o pedido à mão; sem canal de resposta só há notas", async () => {
    await setModule("atendimento", true);
    await prisma().emailAccount.create({ data: { email: "info@globaltoner.pt", imapHost: "imap.info", imapPort: 993, smtpHost: "smtp.info", smtpPort: 465, username: "info", password: "x" } });

    await postForm({ name: "Maria", email: "maria@cliente.pt", message: "Olá" }, null).expect(400);
    const neither = await postForm({ name: "Maria", message: "Olá" }).expect(400);
    expect(neither.body.error.message).toBe("Indica o email ou o telefone do cliente");
    await postForm({ name: "Maria", phone: "ab", message: "Olá" }).expect(400);
    expect((await postForm({ name: "Maria", email: "maria@cliente.pt", phone: "ab", message: "Olá" }).expect(400)).body.error.message).toBe("O telefone não é válido");

    const created = await postForm({ name: " Maria Silva ", email: "MARIA@cliente.pt", phone: "912345678", subject: "Orçamento de toner", message: "Queria um orçamento.\r\nObrigada" }).expect(201);
    expectConforms(created, "POST", "/api/v1/service-requests");
    const f = created.body.data as { id: string; code: string };
    expect(created.body.data).toMatchObject({ channel: "FORM", status: "PENDING" });
    expect(await one(f.id)).toMatchObject({
      channel: "FORM",
      title: "Orçamento de toner",
      customerName: "Maria Silva",
      customerAddress: "maria@cliente.pt",
      customerPhone: "912345678",
      replyChannel: "EMAIL",
      assignee: { id: adminId },
      contact: { id: contactId },
    });
    expect(await thread(f.id)).toMatchObject([{ kind: "INBOUND", channel: "FORM", body: "Queria um orçamento.\r\nObrigada", author: null }]);

    // Responde-se por email, da primeira caixa, com a marca no assunto.
    const r = (await reply(f.id, { body: "Segue o orçamento." }).expect(201)).body.message as Msg;
    expect(r).toMatchObject({ kind: "OUTBOUND", channel: "EMAIL", body: null, delivery: null });
    expect(sent).toMatchObject([{ from: "info@globaltoner.pt", to: ["maria@cliente.pt"], subject: `Re: Orçamento de toner [${f.code}]`, text: "Segue o orçamento." }]);

    // A conversão em assistência usa a mensagem do formulário.
    await setModule("assistencias", true);
    const conv = await api().post(`/service-requests/${f.id}/convert`).set("Authorization", admin).send({}).expect(201);
    expect((await prisma().serviceCase.findUniqueOrThrow({ where: { workItemId: conv.body.serviceCase.id } })).reportedProblem).toBe("Queria um orçamento.\nObrigada");

    // Só o telefone: não há por onde responder, só notas.
    const phoneOnly = (await postForm({ name: "Rui", phone: "+351 933 000 111", message: "Liguem-me" }).expect(201)).body.data as { id: string };
    expect(await one(phoneOnly.id)).toMatchObject({ title: "Pedido de Rui", customerAddress: null, customerPhone: "+351933000111", replyChannel: null, contact: null });
    const noWay = await reply(phoneOnly.id, { body: "Olá" }).expect(400);
    expect(noWay.body.message).toBe("Este pedido não tem por onde responder (sem o email do cliente): liga ao cliente e deixa uma nota");
    const note = await api().post(`/service-requests/${phoneOnly.id}/notes`).set("Authorization", admin).send({ body: "Liguei, fica para amanhã." }).expect(201);
    expect(note.body).toMatchObject({ kind: "NOTE", channel: "FORM" });

    // À mão: o balcão com email responde por email; quem regista fica com o pedido e com a primeira mensagem.
    await manual({}, leitura).expect(403);
    await manual({ channel: "EMAIL" }).expect(400);
    await manual({ customerPhone: "xx" }).expect(400);
    await manual({ customerEmail: "não é email" }).expect(400);
    await manual({ title: "  " }).expect(400);
    const counter = (await manual({ body: " Precisa de um tinteiro HP 305 ", customerName: "Sr. Costa", customerEmail: "Costa@Exemplo.pt", priority: "ALTA" }).expect(201)).body as Req;
    expect(counter).toMatchObject({ channel: "COUNTER", title: "Tinteiro novo", customerName: "Sr. Costa", customerAddress: "costa@exemplo.pt", replyChannel: "EMAIL", assignee: { id: tecnico.id }, contact: null });
    expect(await thread(counter.id)).toMatchObject([{ kind: "INBOUND", channel: "COUNTER", body: "Precisa de um tinteiro HP 305", author: { id: tecnico.id } }]);
    expect((await prisma().workItem.findUniqueOrThrow({ where: { id: counter.id } })).priority).toBe("ALTA");
    // Ninguém é avisado quando regista para si próprio.
    expect(await prisma().notification.count({ where: { entityId: counter.id } })).toBe(0);

    // O telefone sem nada, para outra pessoa, com o contacto escolhido (sem procurar pelo telefone) e sem mensagem.
    const phone = (await manual({ channel: "PHONE", title: "Ligou a pedir visita", customerPhone: "219 876 543", contactId, assigneeId: adminId }).expect(201)).body as Req;
    expect(phone).toMatchObject({ channel: "PHONE", replyChannel: null, customerPhone: "219876543", contact: { id: contactId }, company: null, assignee: { id: adminId } });
    expect(await thread(phone.id)).toEqual([]);
    expect(await prisma().notification.count({ where: { entityId: phone.id, userId: adminId } })).toBe(1);
    // Sem escolher, procura pelo email.
    const matched = (await manual({ customerEmail: "maria@cliente.pt" }).expect(201)).body as Req;
    expect(matched).toMatchObject({ contact: { id: contactId }, company: { id: companyId } });

    // O formulário com o módulo desligado: 404.
    await setModule("atendimento", false);
    await postForm({ name: "X", email: "x@y.pt", message: "m" }).expect(404);
  });

  it("as chamadas perdidas pela sincronização da Zadarma", async () => {
    await setModule("atendimento", true);
    await api().patch("/extensions/zadarma/settings").set("Authorization", admin).send({ apiKey: "k", apiSecret: "s", callerExtension: "100" }).expect(200);
    const settings = (body: Record<string, unknown>) => api().patch("/extensions/atendimento/settings").set("Authorization", admin).send(body);
    const view = (await api().get("/extensions/atendimento/settings").set("Authorization", admin).expect(200)).body;
    expect(view.fields.map((f: { key: string; type: string }) => [f.key, f.type])).toEqual([["missedCalls", "boolean"], ["missedCallsAssignee", "user"], ["assignment", "select"]]);
    expect(view.values).toEqual({ missedCalls: false, missedCallsAssignee: null, assignment: "RECEIVER" });
    expect((await settings({ missedCalls: true }).expect(400)).body.message).toEqual(["Escolhe o responsável dos pedidos das chamadas perdidas"]);
    expect((await settings({ missedCallsAssignee: "nao-e-id" }).expect(400)).body.message).toEqual(["Responsável dos pedidos das chamadas perdidas: escolhe um utilizador"]);
    const gone = await prisma().user.create({ data: { email: "saiu@e2e.test", name: "Saiu", role: "TECNICO", passwordHash: "x", active: false } });
    expect((await settings({ missedCallsAssignee: gone.id }).expect(400)).body.message).toEqual(["Responsável dos pedidos das chamadas perdidas: o utilizador não existe ou está desativado"]);

    let stats: Array<Record<string, unknown>> = [];
    jest.spyOn(axios, "request").mockImplementation(async () => ({ data: { status: "success", stats } }) as never);
    const sync = () => app.get(ZadarmaService).syncCallHistory();
    const call = (id: string, from: string, extra: Record<string, unknown> = {}) => ({ pbx_call_id: id, from, to: "100", direction: "in", disposition: "no answer", duration: 0, call_start: "2027-01-01 10:00:00", ...extra });
    const phoneRequests = () => prisma().serviceRequest.findMany({ where: { channel: "PHONE" }, include: { messages: true, workItem: true }, orderBy: { number: "asc" } });

    // Desligado: as chamadas ficam, sem pedidos.
    stats = [call("c0", "351912345678")];
    expect((await sync()).summary).toBe("1 chamada nova");
    expect(await phoneRequests()).toEqual([]);

    await settings({ missedCalls: true, missedCallsAssignee: tecnico.id }).expect(200);
    stats = [
      call("c1", "351912345678"),
      call("c2", "935555555", { disposition: "busy" }),
      call("c3", "935555555", { disposition: "cancel" }),
      call("c4", "961111111", { disposition: "answered" }),
      call("c5", "961111112", { direction: "out" }),
      call("c6", "anonymous"),
    ];
    const outcome = await sync();
    expect(outcome.summary).toBe("6 chamadas novas; 2 pedidos novos de chamadas perdidas; 1 chamada perdida juntou-se a pedidos em aberto");
    const [known, stranger] = await phoneRequests();
    expect(known).toMatchObject({ customerPhone: "+351912345678", customerAddress: null, customerName: "Maria Silva", workItem: { title: "Chamada perdida de Maria Silva", assigneeId: tecnico.id, contactId, companyId, status: "PENDING" } });
    expect(known.messages).toMatchObject([{ kind: "INBOUND", channel: "PHONE", externalId: "c1", body: "Chamada perdida de +351912345678" }]);
    expect(stranger).toMatchObject({ customerPhone: "935555555", workItem: { title: "Chamada perdida de 935555555", contactId: null } });
    expect(stranger.messages.map((m) => m.externalId).sort()).toEqual(["c2", "c3"]);
    expect(stranger.messages.map((m) => m.channel)).toEqual(["PHONE", "PHONE"]);
    expect(await prisma().notification.count({ where: { userId: tecnico.id, entityId: known.workItemId } })).toBe(1);
    expect((await one(known.workItemId)).replyChannel).toBeNull();

    // A mesma chamada outra vez não repete; um pedido resolvido não recebe a chamada seguinte (abre outro).
    stats = [call("c1", "351912345678")];
    expect((await sync()).summary).toBe("0 chamadas novas");
    await status(known.workItemId, "DONE");
    stats = [call("c7", "351912345678")];
    await sync();
    expect((await phoneRequests()).map((r) => r.messages.length)).toEqual([1, 2, 1]);

    // Um erro ao abrir o pedido não para a sincronização.
    jest.spyOn(app.get(ServiceRequestsService), "fromMissedCall").mockRejectedValueOnce(new Error("falhou"));
    stats = [call("c9", "930000001"), call("c10", "930000002")];
    expect((await sync()).summary).toBe("2 chamadas novas; 1 pedido novo de chamadas perdidas; 1 sem pedido por erro");
    expect(await prisma().callRecord.count({ where: { externalId: { in: ["c9", "c10"] } } })).toBe(2);

    // O responsável desativado: a chamada fica sem pedido, e o resumo diz porquê.
    await prisma().user.update({ where: { id: tecnico.id }, data: { active: false } });
    stats = [call("c8", "930000000")];
    expect((await sync()).summary).toBe("1 chamada nova; 1 sem pedido (o responsável das chamadas perdidas não está ativo)");
    expect(await phoneRequests()).toHaveLength(4);
  });

  it("dados pessoais: anonimizar apaga o telefone e o texto; a resposta por enviar não sai; a exportação e o prazo de conservação", async () => {
    await setModule("atendimento", true);
    const { request_id: id } = await inbound({ text: "O meu NIF é 123456789" });
    const pending = (await reply(id, { body: "Obrigado, Maria." }).expect(201)).body.message as Msg;
    await api().post(`/service-requests/${id}/notes`).set("Authorization", admin).send({ body: "Cliente antiga" }).expect(201);

    const exported = (await api().get(`/contacts/${contactId}/personal-data`).set("Authorization", admin).expect(200)).body;
    expect(exported.serviceRequestMessages.map((m: { kind: string; channel: string; body: string }) => [m.kind, m.channel, m.body])).toEqual([
      ["INBOUND", "WHATSAPP", "O meu NIF é 123456789"],
      ["OUTBOUND", "WHATSAPP", "Obrigado, Maria."],
    ]);

    await api().post(`/contacts/${contactId}/anonymize`).set("Authorization", admin).expect(200);
    const req = await one(id);
    expect(req).toMatchObject({ customerName: null, customerAddress: null, customerPhone: null, replyChannel: null });
    const msgs = await thread(id);
    expect(msgs.map((m) => [m.kind, m.body, m.redacted])).toEqual([
      ["INBOUND", null, true],
      ["OUTBOUND", null, true],
      ["NOTE", "Cliente antiga", false],
    ]);
    expect(msgs[1].delivery).toEqual({ status: "FAILED", error: "O texto foi apagado antes de sair (anonimização ou prazo de conservação)" });
    expect((await outbox().expect(200)).body.data).toEqual([]);
    const gone = (await api().get(`/api/v1/whatsapp/outbox/${pending.id}`).set(bearer(relay)).expect(200)).body.data;
    expect(gone).toMatchObject({ to: null, text: null, status: "failed" });
    expect((await reply(id, { body: "x" }).expect(400)).body.message).toBe("O pedido já não tem o endereço do cliente (foi anonimizado)");
    await api().post(`/service-requests/${pending.id}/messages/${pending.id}/retry`).set("Authorization", admin).expect(404);
    await api().post(`/service-requests/${id}/messages/${pending.id}/retry`).set("Authorization", admin).expect(400);

    // O prazo de conservação: só com o módulo ligado, no mínimo 90 dias; apaga o texto das antigas (as notas ficam).
    const cats = (await api().get("/privacy/retention").set("Authorization", admin).expect(200)).body as Array<{ category: string; minDays: number }>;
    expect(cats.find((c) => c.category === "SERVICE_MESSAGES")).toMatchObject({ label: "Mensagens do atendimento", minDays: 90, days: null });
    await api().put("/privacy/retention").set("Authorization", admin).send({ settings: [{ category: "SERVICE_MESSAGES", days: 89 }] }).expect(400);
    await api().put("/privacy/retention").set("Authorization", admin).send({ settings: [{ category: "SERVICE_MESSAGES", days: 90 }] }).expect(200);
    const other = await inbound({ from: "34600000000@c.us", text: "antiga" });
    const recent = await inbound({ from: "34600000000@c.us", text: "recente" });
    await prisma().serviceRequestMessage.update({ where: { id: other.message_id }, data: { createdAt: new Date(Date.now() - 91 * 864e5) } });
    const oldNote = await prisma().serviceRequestMessage.create({ data: { requestId: other.request_id, kind: "NOTE", channel: "WHATSAPP", body: "nota antiga", authorId: adminId, createdAt: new Date(Date.now() - 200 * 864e5) } });
    const oldReply = await prisma().serviceRequestMessage.create({
      data: { requestId: other.request_id, kind: "OUTBOUND", channel: "WHATSAPP", body: "resposta velha", authorId: adminId, delivery: "FAILED", deliveryError: "WAHA", createdAt: new Date(Date.now() - 100 * 864e5) },
    });
    const outcome = await app.get(RetentionService).run();
    expect(outcome.summary).toContain("Mensagens do atendimento: 2");
    expect(await prisma().serviceRequestMessage.findUniqueOrThrow({ where: { id: oldReply.id } })).toMatchObject({ body: null, delivery: "FAILED", deliveryError: "WAHA" });
    expect((await api().post(`/service-requests/${other.request_id}/messages/${oldReply.id}/retry`).set("Authorization", admin).expect(400)).body.message).toBe("O texto da resposta foi apagado");
    expect((await prisma().serviceRequestMessage.findUniqueOrThrow({ where: { id: other.message_id } })).redactedAt).not.toBeNull();
    expect((await prisma().serviceRequestMessage.findUniqueOrThrow({ where: { id: recent.message_id } })).body).toBe("recente");
    expect((await prisma().serviceRequestMessage.findUniqueOrThrow({ where: { id: oldNote.id } })).body).toBe("nota antiga");
    await setModule("atendimento", false);
    const hidden = (await api().get("/privacy/retention").set("Authorization", admin).expect(200)).body as Array<{ category: string }>;
    expect(hidden.map((c) => c.category)).not.toContain("SERVICE_MESSAGES");
  });
});
