import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";

// Fase 9f (docs/plano-fase-9-extras.md): entrada por email — regras, criar assistência/lead/tarefa, respostas, falhas.
describe("Entrada por email (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  const key = () => process.env.INTERNAL_API_KEY as string;
  let admin: string;
  let comercial: string;
  let leitura: string;
  let tecnicoId: string;
  let accountId: string;
  let contactId: string;
  let companyId: string;
  let seq = 0;

  type LogRow = { id: string; status: string; error: string | null; workItem: { id: string; typeId: string } | null; lead: { id: string } | null; rule: { id: string } | null; actor: { id: string } };

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR"));
    comercial = await bearerFor(app, await createUser(prisma(), "COMERCIAL"));
    leitura = await bearerFor(app, await createUser(prisma(), "LEITURA_APENAS"));
    tecnicoId = (await createUser(prisma(), "TECNICO", "Rui Técnico")).id;
    accountId = (await prisma().emailAccount.create({
      data: { email: "info@globaltoner.pt", imapHost: "imap.invalido", imapPort: 993, smtpHost: "smtp.invalido", smtpPort: 465, username: "info", password: "x" },
    })).id;
    companyId = (await prisma().company.create({ data: { name: "Gráfica São João" } })).id;
    contactId = (await prisma().contact.create({ data: { name: "Ana Silva", email: "Ana@Cliente.pt", companyId } })).id;
  });

  afterAll(async () => {
    await app.close();
  });

  const setModule = (id: string, enabled: boolean) => api().patch(`/modules/${id}`).set("Authorization", admin).send({ enabled }).expect(200);
  const createRule = (body: Record<string, unknown>, auth = admin) => api().post("/email-intake/rules").set("Authorization", auth).send({ assigneeId: tecnicoId, ...body });
  const rule = async (body: Record<string, unknown>) => (await createRule(body).expect(201)).body as { id: string; position: number };
  const ingest = (body: Record<string, unknown> = {}) => {
    seq += 1;
    return api()
      .post("/email/ingest")
      .set("x-internal-api-key", key())
      .send({
        accountEmail: "info@globaltoner.pt",
        messageId: `<m${seq}@cliente.pt>`,
        fromAddress: "ana@cliente.pt",
        fromName: "Ana Silva",
        toAddresses: ["assistencia@globaltoner.pt"],
        subject: "Avaria na impressora",
        textBody: "A impressora não liga.",
        sentAt: new Date(Date.UTC(2026, 11, 9, 9, seq)).toISOString(),
        ...body,
      })
      .expect(201);
  };
  const log = async (query = "") => (await api().get(`/email-intake/log${query}`).set("Authorization", admin).expect(200)).body.items as LogRow[];
  const retry = (id: string) => api().post(`/email-intake/log/${id}/retry`).set("Authorization", admin);
  const messages = async (query: string, auth = leitura) => (await api().get(`/email-intake/messages?${query}`).set("Authorization", auth).expect(200)).body as Array<{ kind: string; subject: string; attachments: { filename: string }[] }>;

  it("regras: só o Administrador; validações; ordem; mudar o destino esvazia o tipo; apagar; auditoria", async () => {
    await api().get("/email-intake/rules").set("Authorization", comercial).expect(403);
    await api().get("/email-intake/accounts").set("Authorization", comercial).expect(403);
    expect((await api().get("/email-intake/accounts").set("Authorization", admin).expect(200)).body).toEqual([{ id: accountId, email: "info@globaltoner.pt" }]);
    await createRule({ name: "X", target: "TASK" }, comercial).expect(403);
    await createRule({ name: "  ", target: "TASK" }).expect(400);
    await createRule({ name: "x".repeat(101), target: "TASK" }).expect(400);
    await createRule({ name: "X", target: "NADA" }).expect(400);
    await createRule({ name: "X", target: "TASK", recipient: "não-é-email" }).expect(400);
    await createRule({ name: "X", target: "TASK", subjectContains: "s".repeat(101) }).expect(400);
    await createRule({ name: "X", target: "LEAD", taskTypeId: "VISITA" }).expect(400);
    await createRule({ name: "X", target: "TASK", taskTypeId: "ASSISTENCIA" }).expect(400);
    await createRule({ name: "X", target: "TASK", taskTypeId: "FANTASMA" }).expect(400);
    await createRule({ name: "X", target: "TASK", accountId: "fantasma" }).expect(400);
    await createRule({ name: "X", target: "TASK", assigneeId: "fantasma" }).expect(400);
    await prisma().workItemType.update({ where: { id: "VISITA" }, data: { active: false } });
    await createRule({ name: "X", target: "TASK", taskTypeId: "VISITA" }).expect(400);
    await prisma().workItemType.update({ where: { id: "VISITA" }, data: { active: true } });
    await prisma().user.update({ where: { id: tecnicoId }, data: { active: false } });
    await createRule({ name: "X", target: "TASK" }).expect(400);
    await prisma().user.update({ where: { id: tecnicoId }, data: { active: true } });

    const a = (await createRule({ name: " Assistências ", target: "SERVICE_CASE", recipient: " Assistencia@GlobalToner.pt ", subjectContains: "  ", accountId }).expect(201)).body;
    expect(a).toMatchObject({ name: "Assistências", recipient: "assistencia@globaltoner.pt", subjectContains: null, accountId, active: true, knownSendersOnly: false, position: 0, assignee: { id: tecnicoId } });
    const b = await rule({ name: "Visitas", target: "TASK", taskTypeId: "VISITA" });
    const c = await rule({ name: "Leads", target: "LEAD" });
    expect([b.position, c.position]).toEqual([1, 2]);

    const names = async () => ((await api().get("/email-intake/rules").set("Authorization", admin).expect(200)).body as { name: string }[]).map((r) => r.name);
    await api().post(`/email-intake/rules/${c.id}/move`).set("Authorization", admin).send({ direction: "up" }).expect(200);
    expect(await names()).toEqual(["Assistências", "Leads", "Visitas"]);
    await api().post(`/email-intake/rules/${a.id}/move`).set("Authorization", admin).send({ direction: "up" }).expect(200); // já é a primeira
    await api().post(`/email-intake/rules/${a.id}/move`).set("Authorization", admin).send({ direction: "down" }).expect(200);
    expect(await names()).toEqual(["Leads", "Assistências", "Visitas"]);
    await api().post(`/email-intake/rules/${a.id}/move`).set("Authorization", admin).send({ direction: "sideways" }).expect(400);
    await api().post(`/email-intake/rules/fantasma/move`).set("Authorization", admin).send({ direction: "up" }).expect(404);

    // Alterar: só o que vem muda; deixar de criar tarefas esvazia o tipo; texto vazio limpa a condição.
    const patched = (await api().patch(`/email-intake/rules/${b.id}`).set("Authorization", admin).send({ target: "LEAD", recipient: "" }).expect(200)).body;
    expect(patched).toMatchObject({ name: "Visitas", target: "LEAD", taskTypeId: null, recipient: null });
    await api().patch(`/email-intake/rules/${b.id}`).set("Authorization", admin).send({ taskTypeId: "VISITA" }).expect(400);
    await api().patch(`/email-intake/rules/${b.id}`).set("Authorization", admin).send({ active: false, subjectContains: "proposta" }).expect(200);
    expect(await prisma().emailIntakeRule.findUnique({ where: { id: b.id } })).toMatchObject({ active: false, subjectContains: "proposta" });
    await api().patch(`/email-intake/rules/fantasma`).set("Authorization", admin).send({ active: false }).expect(404);

    await api().delete(`/email-intake/rules/${b.id}`).set("Authorization", admin).expect(200);
    await api().delete(`/email-intake/rules/${b.id}`).set("Authorization", admin).expect(404);
    expect(await names()).toEqual(["Leads", "Assistências"]);
    for (const action of ["email_intake_rule.created", "email_intake_rule.updated", "email_intake_rule.moved", "email_intake_rule.deleted"]) {
      expect(await prisma().auditEvent.count({ where: { action } })).toBeGreaterThan(0);
    }
  });

  it("cria a assistência, a lead e a tarefa pela primeira regra que serve, ligadas ao remetente, com o email e os anexos na ficha", async () => {
    await rule({ name: "Propostas", target: "LEAD", subjectContains: "pedido de proposta" });
    await rule({ name: "Assistências", target: "SERVICE_CASE", recipient: "assistencia@globaltoner.pt", accountId });
    await rule({ name: "Resto", target: "TASK", taskTypeId: "VISITA" });

    await ingest({ attachments: [{ filename: "foto.jpg", mimeType: "image/jpeg", size: 1200, storageKey: "info/1/foto.jpg" }] });
    await ingest({ subject: "Pedido de Proposta", textBody: "Queremos 3 multifunções." });
    await ingest({ toAddresses: ["info@globaltoner.pt"], subject: "", textBody: "" });

    const rows = await log();
    expect(rows.map((r) => r.status)).toEqual(["CREATED", "CREATED", "CREATED"]);
    const [task, lead, serviceCase] = rows;

    const sc = await prisma().serviceCase.findUniqueOrThrow({ where: { workItemId: serviceCase.workItem!.id }, include: { workItem: true } });
    expect(sc).toMatchObject({ reportedProblem: "A impressora não liga." });
    expect(sc.workItem).toMatchObject({ title: "Avaria na impressora", typeId: "ASSISTENCIA", contactId, companyId, assigneeId: tecnicoId });
    expect(serviceCase.actor.id).toBe(tecnicoId);

    expect(await prisma().lead.findUniqueOrThrow({ where: { id: lead.lead!.id } })).toMatchObject({
      kind: "PERSON",
      name: "Ana Silva",
      email: "ana@cliente.pt",
      source: "Email",
      notes: "Assunto: Pedido de Proposta\n\nQueremos 3 multifunções.",
      contactId,
      companyId,
      responsavelId: tecnicoId,
    });

    expect(await prisma().workItem.findUniqueOrThrow({ where: { id: task.workItem!.id } })).toMatchObject({
      title: "Email de Ana Silva <ana@cliente.pt>",
      description: null,
      typeId: "VISITA",
      contactId,
      assigneeId: tecnicoId,
    });
    // Fase 10a: o responsável da regra é avisado da assistência e da tarefa (são novidade para ele).
    const notes = await prisma().notification.findMany({ where: { userId: tecnicoId }, orderBy: { createdAt: "asc" } });
    expect(notes.map((n) => [n.title, n.body, n.link])).toEqual([
      ["Assistência atribuída: «Avaria na impressora»", "Chegou pela entrada por email.", `/assistencias/${serviceCase.workItem!.id}`],
      ["Tarefa atribuída: «Email de Ana Silva <ana@cliente.pt>»", "Chegou pela entrada por email.", `/tarefas?abrir=${task.workItem!.id}`],
    ]);

    // Nota na timeline e os emails na ficha (todos os veem), com os anexos.
    const note = await prisma().timelineEvent.findFirstOrThrow({ where: { entityType: "TASK", entityId: serviceCase.workItem!.id, type: "EMAIL" } });
    expect(note).toMatchObject({ userId: tecnicoId, description: "Criada a partir do email de Ana Silva <ana@cliente.pt> («Avaria na impressora»)" });
    expect(await prisma().timelineEvent.count({ where: { entityType: "LEAD", entityId: lead.lead!.id, type: "EMAIL" } })).toBe(1);
    const origin = await messages(`workItemId=${serviceCase.workItem!.id}`);
    expect(origin).toMatchObject([{ kind: "ORIGIN", subject: "Avaria na impressora", attachments: [{ filename: "foto.jpg" }] }]);
    expect(await messages(`leadId=${lead.lead!.id}`)).toMatchObject([{ kind: "ORIGIN", subject: "Pedido de Proposta" }]);
    await api().get("/email-intake/messages").set("Authorization", leitura).expect(400);
    await api().get(`/email-intake/messages?workItemId=${task.workItem!.id}&leadId=${lead.lead!.id}`).set("Authorization", leitura).expect(400);

    // O registo: só o Administrador; filtro pelo estado; paginado.
    await api().get("/email-intake/log").set("Authorization", comercial).expect(403);
    expect(await log("?status=FAILED")).toEqual([]);
    const page = (await api().get("/email-intake/log?limit=2").set("Authorization", admin).expect(200)).body;
    expect(page.items).toHaveLength(2);
    const next = (await api().get(`/email-intake/log?limit=2&cursor=${page.nextCursor}`).set("Authorization", admin).expect(200)).body;
    expect(next).toMatchObject({ items: [{ id: serviceCase.id }], nextCursor: null });
  });

  it("remetente desconhecido: só servem as regras sem «só conhecidos»; nada fica ligado a contactos", async () => {
    await rule({ name: "Conhecidos", target: "SERVICE_CASE", knownSendersOnly: true });
    await rule({ name: "Outros", target: "LEAD" });
    await ingest({ fromAddress: "novo@desconhecido.pt", fromName: undefined });
    const [row] = await log();
    expect(row.lead).not.toBeNull();
    expect(await prisma().lead.findUniqueOrThrow({ where: { id: row.lead!.id } })).toMatchObject({ name: "novo@desconhecido.pt", contactId: null, companyId: null });
  });

  it("no modo «só empresas», a lead é da empresa conhecida do remetente", async () => {
    await prisma().moduleSetting.upsert({ where: { moduleId: "leads" }, create: { moduleId: "leads", enabled: true, options: { mode: "COMPANY" } }, update: { options: { mode: "COMPANY" } } });
    await app.get(ModulesService).reload();
    await rule({ name: "Leads", target: "LEAD" });
    await ingest();
    const [row] = await log();
    expect(await prisma().lead.findUniqueOrThrow({ where: { id: row.lead!.id } })).toMatchObject({ kind: "COMPANY", name: "Gráfica São João" });
  });

  it("ignoradas: sem regra que sirva, regra inativa, a própria caixa, resposta automática, mensagem repetida, módulo desligado", async () => {
    const r = await rule({ name: "Só vendas", target: "TASK", recipient: "vendas@globaltoner.pt" });
    await rule({ name: "Inativa", target: "TASK", active: false });
    await ingest();
    expect(await prisma().emailIntake.count()).toBe(0);

    await api().patch(`/email-intake/rules/${r.id}`).set("Authorization", admin).send({ recipient: null }).expect(200);
    await ingest({ fromAddress: "INFO@globaltoner.pt" });
    await ingest({ autoReply: true });
    expect(await prisma().emailIntake.count()).toBe(0);

    const body = { messageId: "<repetida@cliente.pt>" };
    await ingest(body);
    await ingest(body);
    expect(await prisma().emailIntake.count()).toBe(1);

    await setModule("entrada-email", false);
    await ingest();
    expect(await prisma().emailIntake.count()).toBe(1);
    expect(await prisma().emailMessage.count()).toBe(5); // os emails entram na caixa como sempre
    await api().get("/email-intake/rules").set("Authorization", admin).expect(404);
    await api().get("/email-intake/log").set("Authorization", admin).expect(404);
    await api().get("/email-intake/messages?leadId=x").set("Authorization", admin).expect(404);
  });

  it("a resposta junta-se à ficha da mensagem original (In-Reply-To ou References), sem criar outra", async () => {
    const r = await rule({ name: "Assistências", target: "SERVICE_CASE" });
    await ingest({ messageId: "<original@cliente.pt>" });
    const [created] = await log();
    const workItemId = created.workItem!.id;

    await ingest({ messageId: "<r1@cliente.pt>", subject: "Re: Avaria na impressora", inReplyTo: "<original@cliente.pt>", attachments: [{ filename: "video.mp4", mimeType: "video/mp4", size: 9, storageKey: "k" }] });
    await ingest({ messageId: "<r2@cliente.pt>", subject: "Re: Re: Avaria", references: ["<outra@x>", "<r1@cliente.pt>"] });
    await ingest({ messageId: "<r3@cliente.pt>", subject: "Re: coisa antiga", inReplyTo: "<desconhecida@x>" }); // não encontra: é nova

    expect(await prisma().serviceCase.count()).toBe(2);
    const replies = await prisma().emailIntake.findMany({ where: { status: "REPLY" } });
    expect(replies).toHaveLength(2);
    expect(replies.every((x) => x.workItemId === workItemId && x.actorId === tecnicoId && x.ruleId === r.id)).toBe(true);
    expect(await prisma().timelineEvent.count({ where: { entityType: "TASK", entityId: workItemId, type: "EMAIL", description: { startsWith: "Nova mensagem de Ana Silva" } } })).toBe(2);
    expect((await messages(`workItemId=${workItemId}`)).map((m) => [m.kind, m.subject])).toEqual([
      ["ORIGIN", "Avaria na impressora"],
      ["REPLY", "Re: Avaria na impressora"],
      ["REPLY", "Re: Re: Avaria"],
    ]);

    // Junta-se mesmo sem regras ativas; a resposta a uma resposta também.
    await prisma().emailIntakeRule.updateMany({ data: { active: false } });
    await ingest({ messageId: "<r4@cliente.pt>", inReplyTo: "<r2@cliente.pt>" });
    expect(await prisma().emailIntake.count({ where: { status: "REPLY", workItemId } })).toBe(3);

    // Ficha apagada: a resposta já não tem onde se juntar; sem regras ativas não cria nada, com elas é um email novo.
    await prisma().workItem.delete({ where: { id: workItemId } });
    await ingest({ messageId: "<r5@cliente.pt>", inReplyTo: "<original@cliente.pt>" });
    expect(await prisma().emailIntake.count({ where: { message: { messageId: "<r5@cliente.pt>" } } })).toBe(0);
    await prisma().emailIntakeRule.updateMany({ data: { active: true } });
    await ingest({ messageId: "<r6@cliente.pt>", inReplyTo: "<original@cliente.pt>" });
    expect(await prisma().emailIntake.findFirstOrThrow({ where: { message: { messageId: "<r6@cliente.pt>" } } })).toMatchObject({ status: "CREATED" });
    expect(await prisma().serviceCase.count()).toBe(2);
  });

  it("a resposta a um email que criou uma lead junta-se à lead", async () => {
    await rule({ name: "Leads", target: "LEAD" });
    await ingest({ messageId: "<lead@cliente.pt>", subject: "Pedido de proposta" });
    const [created] = await log();
    await ingest({ messageId: "<lead-r1@cliente.pt>", subject: "Re: Pedido de proposta", references: ["<lead@cliente.pt>"] });
    expect(await prisma().lead.count()).toBe(1);
    expect(await prisma().timelineEvent.count({ where: { entityType: "LEAD", entityId: created.lead!.id, type: "EMAIL", description: { startsWith: "Nova mensagem de" } } })).toBe(1);
    expect((await messages(`leadId=${created.lead!.id}`)).map((m) => m.kind)).toEqual(["ORIGIN", "REPLY"]);
  });

  it("falhas ficam registadas; tentar outra vez cria (uma vez só, também com dois pedidos ao mesmo tempo)", async () => {
    const r = await rule({ name: "Leads", target: "LEAD" });
    await setModule("leads", false);
    await ingest();
    let [row] = await log();
    expect(row).toMatchObject({ status: "FAILED", error: "O módulo «Leads» está desligado", lead: null });
    expect(await prisma().emailMessage.count()).toBe(1);

    await retry(row.id).expect(200).expect((res) => expect(res.body).toMatchObject({ status: "FAILED", error: "O módulo «Leads» está desligado" }));
    await setModule("leads", true);
    await api().post(`/email-intake/log/${row.id}/retry`).set("Authorization", comercial).expect(403);

    const [first, second] = await Promise.all([retry(row.id), retry(row.id)]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    expect(await prisma().lead.count()).toBe(1);
    [row] = await log();
    expect(row).toMatchObject({ status: "CREATED", error: null });
    await retry(row.id).expect(409);
    await retry("fantasma").expect(404);

    // Responsável desativado: falha; a regra apagada já não deixa tentar outra vez.
    await prisma().user.update({ where: { id: tecnicoId }, data: { active: false } });
    await ingest();
    [row] = await log();
    expect(row).toMatchObject({ status: "FAILED", error: "O responsável da regra está desativado" });
    await api().delete(`/email-intake/rules/${r.id}`).set("Authorization", admin).expect(200);
    await retry(row.id).expect(409);
    expect(await prisma().auditEvent.count({ where: { action: "email_intake.retried" } })).toBeGreaterThan(0);
  });

  it("o tipo de tarefa desativado depois: falha com o motivo; o módulo das assistências desligado também", async () => {
    await rule({ name: "Visitas", target: "TASK", taskTypeId: "VISITA", subjectContains: "visita" });
    await rule({ name: "Assistências", target: "SERVICE_CASE" });
    await prisma().workItemType.update({ where: { id: "VISITA" }, data: { active: false } });
    await ingest({ subject: "Marcar visita" });
    await setModule("sla", false);
    await setModule("assistencias", false);
    await ingest();
    const rows = await log();
    expect(rows.map((r) => [r.status, r.error])).toEqual([
      ["FAILED", "O módulo «Assistências» está desligado"],
      ["FAILED", "O tipo «Visita» está desativado"],
    ]);
    expect(await prisma().workItem.count()).toBe(0);
    // Com o módulo do destino desligado, não se grava uma regra nova para ele.
    await createRule({ name: "X", target: "SERVICE_CASE" }).expect(400);
  });
});
