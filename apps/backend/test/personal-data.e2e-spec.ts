import { INestApplication } from "@nestjs/common";
import { Role } from "@prisma/client";
import * as request from "supertest";
import { TEST_PASSWORD, bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";

// Fase 10c1 (docs/plano-fase-10-modulos-adicionais.md): saída, exportação e anonimização de um colaborador.
describe("Dados pessoais dos colaboradores (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  // Ana (Administradora); Bruno (Backoffice) ← Carla (Comercial, a que sai) ← David (Comercial); Eva desativada.
  let admin: string;
  let carla: string;
  const id: Record<string, string> = {};

  beforeAll(async () => {
    app = await createTestApp();
  });

  const extra = (name: string, role: Role, data: { managerId?: string; active?: boolean } = {}) =>
    prisma().user.create({ data: { email: `${name.toLowerCase()}@extra.test`, name, role, passwordHash: "x", ...data } });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await prisma().moduleSetting.deleteMany();
    await app.get(ModulesService).reload();
    const a = await createUser(prisma(), "ADMINISTRADOR", "Ana Admin");
    const b = await createUser(prisma(), "BACKOFFICE", "Bruno Chefe");
    const c = await prisma().user.update({ where: { id: (await createUser(prisma(), "COMERCIAL", "Carla Comercial")).id }, data: { managerId: b.id } });
    const d = await extra("David", "COMERCIAL", { managerId: c.id });
    const e = await extra("Eva", "COMERCIAL", { active: false });
    Object.assign(id, { ana: a.id, bruno: b.id, carla: c.id, david: d.id, eva: e.id });
    admin = await bearerFor(app, a);
    carla = await bearerFor(app, c);
  });

  afterAll(async () => {
    // As definições dos módulos ficam na base: a app da suíte seguinte carrega-as ao arrancar, antes de limpar a base.
    await prisma().moduleSetting.deleteMany();
    await app.close();
  });

  const past = new Date(Date.now() - 86_400_000);

  /** De cada tipo, um registo em curso e (quando existe) um fechado, todos da Carla. */
  async function carlaWork() {
    const p = prisma();
    const owner = id.carla;
    const pipeline = (await api().post("/pipelines").set("Authorization", admin).send({ name: "Vendas" }).expect(201)).body as { id: string; stages: Array<{ id: string; type: string }> };
    const stage = pipeline.stages.find((s) => s.type === "OPEN")!.id;
    const customer = await p.company.create({ data: { name: "Cliente" } });
    const companyId = customer.id;
    const open = {
      company: await p.company.create({ data: { name: "Empresa", ownerId: owner } }),
      contact: await p.contact.create({ data: { name: "Contacto", ownerId: owner } }),
      lead: await p.lead.create({ data: { name: "LeadNova", responsavelId: owner } }),
      deal: await p.deal.create({ data: { title: "NegAberto", ownerId: owner, pipelineId: pipeline.id, stageId: stage } }),
      task: await p.workItem.create({ data: { title: "TarefaAberta", assigneeId: owner, status: "IN_PROGRESS" } }),
      order: await p.salesOrder.create({ data: { companyId, assigneeId: owner, status: "SHIPPED" } }),
      proposal: await p.proposal.create({ data: { title: "PropEnviada", companyId, assigneeId: owner, status: "SENT", preparedAt: past, sentAt: past } }),
      contract: await p.contract.create({ data: { title: "ContratoSemFim", companyId, assigneeId: owner, startDate: past } }),
      receivable: await p.receivable.create({ data: { provider: "simulado", externalId: "r1", documentNumber: "FT 1", dueDate: past, total: 10, openAmount: 10, assigneeId: owner } }),
      rule: await p.emailIntakeRule.create({ data: { name: "Regra", position: 1, target: "TASK", assigneeId: owner } }),
      key: await p.apiKey.create({ data: { name: "Chave", prefix: "k1", keyHash: "h1", scopes: [], createdById: owner } }),
      webhook: await p.webhookSubscription.create({ data: { name: "Gancho", url: "http://n8n.local/x", events: [], secret: "s", createdById: owner } }),
    };
    const closed = {
      lead: await p.lead.create({ data: { name: "LeadConvertida", responsavelId: owner, status: "CONVERTIDO" } }),
      deal: await p.deal.create({ data: { title: "NegFechado", ownerId: owner, pipelineId: pipeline.id, stageId: stage, order: 1, closedAt: past } }),
      task: await p.workItem.create({ data: { title: "TarefaFeita", assigneeId: owner, status: "DONE" } }),
      order: await p.salesOrder.create({ data: { companyId, assigneeId: owner, status: "DELIVERED" } }),
      proposal: await p.proposal.create({ data: { title: "PropAceite", companyId, assigneeId: owner, status: "ACCEPTED", preparedAt: past, sentAt: past, acceptedAt: past } }),
      contract: await p.contract.create({ data: { title: "ContratoAcabado", companyId, assigneeId: owner, startDate: new Date("2020-01-01"), endDate: past } }),
      receivable: await p.receivable.create({ data: { provider: "simulado", externalId: "r2", documentNumber: "FT 2", dueDate: past, total: 10, openAmount: 0, status: "SETTLED", settledAt: past, assigneeId: owner } }),
      key: await p.apiKey.create({ data: { name: "Revogada", prefix: "k2", keyHash: "h2", scopes: [], createdById: owner, revokedAt: past } }),
    };
    return { open, closed };
  }

  const LABELS = [
    "Empresas", "Contactos", "Leads por fechar", "Negócios por fechar", "Tarefas e assistências por fechar", "Encomendas por entregar",
    "Propostas por decidir", "Contratos em vigor", "Cobranças em aberto", "Regras da entrada por email", "Chaves de API ativas", "Webhooks",
    "Pessoas abaixo (responsável direto)",
  ];

  it("saída: pré-visualização com avisos, recusas e o trabalho em curso passa para outra pessoa", async () => {
    const { open, closed } = await carlaWork();
    await prisma().automationRule.create({ data: { name: "Atribui à Carla", trigger: "lead.created", action: "create_task", actionConfig: { assigneeId: id.carla } } });
    await prisma().automationRule.create({ data: { name: "Outra", trigger: "lead.created", action: "create_task", actionConfig: { assigneeId: id.david } } });
    await prisma().moduleSetting.create({ data: { moduleId: "leads", enabled: true, options: { firstContact: id.carla } } });

    const preview = (await api().get(`/users/${id.carla}/offboarding`).set("Authorization", admin).expect(200)).body;
    expect(preview.items.map((i: { label: string }) => i.label)).toEqual(LABELS);
    expect(preview.items.map((i: { count: number }) => i.count)).toEqual(LABELS.map(() => 1));
    expect(preview).toMatchObject({ user: { id: id.carla, active: true, anonymized: false }, total: 13, reportsMoveTo: { id: id.bruno, name: "Bruno Chefe" }, leaveToCancel: 0 });
    expect(preview.warnings).toEqual({ automationRules: [{ id: expect.any(String), name: "Atribui à Carla" }], modules: [{ id: "leads", label: "Leads" }] });
    await api().get(`/users/${id.carla}/offboarding`).set("Authorization", carla).expect(403);
    await api().get(`/users/00000000-0000-0000-0000-000000000000/offboarding`).set("Authorization", admin).expect(404);

    const offboard = (who: string, reassignToId: string, auth = admin) => api().post(`/users/${who}/offboard`).set("Authorization", auth).send({ reassignToId });
    await offboard(id.carla, id.david, carla).expect(403);
    expect((await offboard(id.carla, id.carla).expect(400)).body.message).toBe("Escolhe outra pessoa para ficar com o trabalho");
    expect((await offboard(id.carla, id.eva).expect(400)).body.message).toBe("A pessoa que fica com o trabalho não existe ou está desativada");
    expect((await offboard(id.carla, "00000000-0000-0000-0000-000000000000").expect(400)).body.message).toBe("A pessoa que fica com o trabalho não existe ou está desativada");
    expect((await offboard(id.ana, id.david).expect(400)).body.message).toBe("Não podes desativar a tua própria conta nem alterar o teu próprio papel");
    await offboard("00000000-0000-0000-0000-000000000000", id.david).expect(404);
    await api().post(`/users/${id.carla}/offboard`).set("Authorization", admin).send({ reassignToId: "x" }).expect(400);
    // Nada mudou com as recusas.
    expect((await prisma().user.findUniqueOrThrow({ where: { id: id.carla } })).active).toBe(true);

    // Uma sessão guardada e um cronómetro a correr: a saída termina os dois.
    await prisma().user.update({ where: { id: id.carla }, data: { refreshToken: "sessao" } });
    const timer = await prisma().timeEntry.create({ data: { workItemId: open.task.id, userId: id.carla, startedAt: past, runningUserId: id.carla } });
    const done = (await offboard(id.carla, id.david).expect(200)).body;
    expect(done).toMatchObject({ deactivated: true, leaveCancelled: 0 });
    expect(await prisma().timeEntry.findUniqueOrThrow({ where: { id: timer.id } })).toMatchObject({ endedAt: expect.any(Date), runningUserId: null });
    expect(done.moved.map((m: { count: number }) => m.count)).toEqual(LABELS.map(() => 1));

    const p = prisma();
    const owners = {
      company: (await p.company.findUniqueOrThrow({ where: { id: open.company.id } })).ownerId,
      contact: (await p.contact.findUniqueOrThrow({ where: { id: open.contact.id } })).ownerId,
      lead: (await p.lead.findUniqueOrThrow({ where: { id: open.lead.id } })).responsavelId,
      deal: (await p.deal.findUniqueOrThrow({ where: { id: open.deal.id } })).ownerId,
      task: (await p.workItem.findUniqueOrThrow({ where: { id: open.task.id } })).assigneeId,
      order: (await p.salesOrder.findUniqueOrThrow({ where: { id: open.order.id } })).assigneeId,
      proposal: (await p.proposal.findUniqueOrThrow({ where: { id: open.proposal.id } })).assigneeId,
      contract: (await p.contract.findUniqueOrThrow({ where: { id: open.contract.id } })).assigneeId,
      receivable: (await p.receivable.findUniqueOrThrow({ where: { id: open.receivable.id } })).assigneeId,
      rule: (await p.emailIntakeRule.findUniqueOrThrow({ where: { id: open.rule.id } })).assigneeId,
      key: (await p.apiKey.findUniqueOrThrow({ where: { id: open.key.id } })).createdById,
      webhook: (await p.webhookSubscription.findUniqueOrThrow({ where: { id: open.webhook.id } })).createdById,
    };
    expect(Object.values(owners)).toEqual(Object.keys(owners).map(() => id.david));
    // O que já fechou fica em nome de quem o tratou.
    const kept = [
      (await p.lead.findUniqueOrThrow({ where: { id: closed.lead.id } })).responsavelId,
      (await p.deal.findUniqueOrThrow({ where: { id: closed.deal.id } })).ownerId,
      (await p.workItem.findUniqueOrThrow({ where: { id: closed.task.id } })).assigneeId,
      (await p.salesOrder.findUniqueOrThrow({ where: { id: closed.order.id } })).assigneeId,
      (await p.proposal.findUniqueOrThrow({ where: { id: closed.proposal.id } })).assigneeId,
      (await p.contract.findUniqueOrThrow({ where: { id: closed.contract.id } })).assigneeId,
      (await p.receivable.findUniqueOrThrow({ where: { id: closed.receivable.id } })).assigneeId,
      (await p.apiKey.findUniqueOrThrow({ where: { id: closed.key.id } })).createdById,
    ];
    expect(kept).toEqual(kept.map(() => id.carla));
    // Quem estava abaixo da Carla passa para o chefe dela; a conta fica desativada e sem sessão.
    expect((await p.user.findUniqueOrThrow({ where: { id: id.david } })).managerId).toBe(id.bruno);
    expect(await p.user.findUniqueOrThrow({ where: { id: id.carla } })).toMatchObject({ active: false, refreshToken: null, anonymizedAt: null });
    await api().get("/users").set("Authorization", carla).expect(401);

    const audit = await p.auditEvent.findFirstOrThrow({ where: { action: "user.offboarded" } });
    expect(audit).toMatchObject({ actorId: id.ana, targetType: "user", targetId: id.carla });
    const meta = audit.metadata as { reassignToId: string; deactivated: boolean; moved: Array<{ ref: string; count: number }> };
    expect([meta.reassignToId, meta.deactivated]).toEqual([id.david, true]);
    expect(meta.moved).toHaveLength(13);
    expect(meta.moved).toEqual(expect.arrayContaining([{ ref: "Deal.ownerId", count: 1 }, { ref: "ApiKey.createdById", count: 1 }, { ref: "User.managerId", count: 1 }]));

    expect((await api().get(`/users/${id.carla}/offboarding`).set("Authorization", admin).expect(200)).body).toMatchObject({ total: 0, user: { active: false } });
    // Uma conta já desativada também pode passar o que sobrou; sem chefe, quem estava abaixo fica sem responsável.
    await p.user.update({ where: { id: id.david }, data: { managerId: id.eva } });
    const eva = (await offboard(id.eva, id.bruno).expect(200)).body;
    expect(eva.deactivated).toBe(false);
    expect((await p.user.findUniqueOrThrow({ where: { id: id.david } })).managerId).toBeNull();
    expect((await p.auditEvent.findFirstOrThrow({ where: { action: "user.offboarded", targetId: id.eva } })).metadata).toEqual({ reassignToId: id.bruno, deactivated: false, moved: [{ ref: "User.managerId", count: 1 }], leaveCancelled: 0 });
  });

  it("exportação: tudo o que o CRM guarda sobre a pessoa, também o que já fechou", async () => {
    const { open, closed } = await carlaWork();
    const p = prisma();
    await p.timelineEvent.create({ data: { entityType: "COMPANY", entityId: open.company.id, userId: id.carla, description: "Nota" } });
    await p.notificationSetting.create({ data: { userId: id.carla, type: "TASK_ASSIGNED", inApp: true, email: true } });
    await p.notification.create({ data: { userId: id.carla, type: "TASK_ASSIGNED", title: "Tarefa nova" } });
    await p.notification.create({ data: { userId: id.david, type: "TASK_ASSIGNED", title: "Do David" } });
    await p.timeEntry.create({ data: { workItemId: open.task.id, userId: id.carla, startedAt: past, endedAt: new Date(), note: "Visita" } });
    await p.auditEvent.create({ data: { action: "lead.exported", actorId: id.carla, actorName: "Carla Comercial", ip: "10.0.0.5" } });
    await p.auditEvent.create({ data: { action: "user.updated", actorId: id.ana, actorName: "Ana Admin", targetType: "user", targetId: id.carla, metadata: { role: "COMERCIAL" } } });
    // Outro tipo de registo com o mesmo id não é sobre a pessoa.
    await p.auditEvent.create({ data: { action: "module.updated", actorId: id.ana, actorName: "Ana Admin", targetType: "module", targetId: id.carla } });

    // Fase 10h3: está na equipa do atendimento.
    await p.serviceAgent.create({ data: { userId: id.carla, lastAssignedAt: past } });
    await api().get(`/users/${id.carla}/personal-data`).set("Authorization", carla).expect(403);
    const data = (await api().get(`/users/${id.carla}/personal-data`).set("Authorization", admin).expect(200)).body;
    expect(data.user).toEqual({
      id: id.carla, name: "Carla Comercial", email: "comercial@e2e.test", role: "COMERCIAL", active: true, anonymizedAt: null, hiredOn: null,
      createdAt: expect.any(String), updatedAt: expect.any(String), manager: { id: id.bruno, name: "Bruno Chefe" },
    });
    expect(Object.keys(data.responsibleFor)).toEqual([
      "Empresas", "Contactos", "Leads", "Negócios", "Tarefas e assistências", "Encomendas", "Propostas", "Contratos", "Cobranças",
      "Regras da entrada por email", "Chaves de API", "Webhooks", "Pessoas abaixo",
    ]);
    expect(data.responsibleFor["Negócios"].map((r: { title: string }) => r.title).sort()).toEqual(["NegAberto", "NegFechado"]);
    expect(data.responsibleFor["Leads"]).toHaveLength(2);
    expect(data.responsibleFor["Cobranças"].map((r: { title: string }) => r.title).sort()).toEqual(["FT 1", "FT 2"]);
    expect(data.responsibleFor["Pessoas abaixo"]).toEqual([{ id: id.david, title: "David" }]);
    expect(data.responsibleFor["Encomendas"]).toEqual(expect.arrayContaining([{ id: open.order.id, title: expect.stringMatching(/^\d+$/) }, { id: closed.order.id, title: expect.stringMatching(/^\d+$/) }]));
    expect(data.authored).toEqual({ "TimelineEvent.userId": 1 });
    expect(data.serviceTeam).toEqual({ createdAt: expect.any(String), lastAssignedAt: past.toISOString() });
    expect(data.notificationSettings).toEqual([{ type: "TASK_ASSIGNED", inApp: true, email: true }]);
    expect(data.notifications).toEqual([{ type: "TASK_ASSIGNED", title: "Tarefa nova", body: null, link: null, createdAt: expect.any(String), readAt: null }]);
    expect(data.timeEntries).toEqual([{ startedAt: past.toISOString(), endedAt: expect.any(String), note: "Visita", workItem: { id: open.task.id, title: "TarefaAberta" } }]);
    expect(data.audit.byUser).toEqual([{ createdAt: expect.any(String), action: "lead.exported", targetType: null, targetId: null, ip: "10.0.0.5" }]);
    expect(data.audit.aboutUser).toEqual([{ createdAt: expect.any(String), action: "user.updated", actorName: "Ana Admin", metadata: { role: "COMERCIAL" } }]);
    expect(await p.auditEvent.count({ where: { action: "user.personal_data_exported", actorId: id.ana, targetId: id.carla } })).toBe(1);
    await api().get(`/users/00000000-0000-0000-0000-000000000000/personal-data`).set("Authorization", admin).expect(404);
  });

  it("anonimização: só desativado e sem trabalho em curso; irreversível; o rasto fica", async () => {
    const { open } = await carlaWork();
    const p = prisma();
    const note = await p.timelineEvent.create({ data: { entityType: "COMPANY", entityId: open.company.id, userId: id.carla, description: "Nota" } });
    await p.serviceAgent.createMany({ data: [{ userId: id.carla }, { userId: id.david }] });
    await p.notification.create({ data: { userId: id.carla, type: "TASK_ASSIGNED", title: "Tarefa nova" } });
    await p.notification.create({ data: { userId: id.david, type: "TASK_ASSIGNED", title: "Do David" } });
    await p.notificationSetting.create({ data: { userId: id.carla, type: "TASK_ASSIGNED", inApp: true, email: true } });
    await p.user.update({ where: { id: id.carla }, data: { resetTokenHash: "abc", resetTokenExpiresAt: new Date(Date.now() + 3_600_000) } });

    const anonymize = (who: string, auth = admin) => api().post(`/users/${who}/anonymize`).set("Authorization", auth);
    await anonymize(id.carla, carla).expect(403);
    expect((await anonymize(id.carla).expect(400)).body.message).toBe("Desativa primeiro a conta (saída do colaborador)");
    await api().patch(`/users/${id.carla}`).set("Authorization", admin).send({ active: false }).expect(200);
    const refused = (await anonymize(id.carla).expect(400)).body.message as string;
    expect(refused).toMatch(/^Ainda há trabalho em nome desta pessoa \(Empresas: 1; Contactos: 1; .*Pessoas abaixo \(responsável direto\): 1\): faz primeiro a saída do colaborador$/);
    expect(await p.user.count({ where: { anonymizedAt: { not: null } } })).toBe(0);
    await anonymize("00000000-0000-0000-0000-000000000000").expect(404);

    await api().post(`/users/${id.carla}/offboard`).set("Authorization", admin).send({ reassignToId: id.david }).expect(200);
    const done = (await anonymize(id.carla).expect(200)).body;
    expect(done).toEqual({ id: id.carla, name: "Antigo colaborador 1", email: `anonimo-${id.carla}@anonimizado.invalid`, active: false, anonymizedAt: expect.any(String) });
    const row = await p.user.findUniqueOrThrow({ where: { id: id.carla } });
    expect(row).toMatchObject({ refreshToken: null, resetTokenHash: null, resetTokenExpiresAt: null, managerId: null });
    expect(row.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(await p.notification.findMany({ select: { userId: true } })).toEqual([{ userId: id.david }]);
    expect(await p.notificationSetting.count()).toBe(0);
    // Sai da equipa do atendimento (Fase 10h3); os outros ficam.
    expect((await p.serviceAgent.findMany({ select: { userId: true } })).map((a) => a.userId)).toEqual([id.david]);
    expect((await p.timelineEvent.findUniqueOrThrow({ where: { id: note.id } })).userId).toBe(id.carla);
    expect(await p.auditEvent.count({ where: { action: "user.anonymized", actorId: id.ana, targetType: "user", targetId: id.carla } })).toBe(1);
    await api().post("/auth/login").send({ email: "comercial@e2e.test", password: TEST_PASSWORD }).expect(401);

    const managed = (await api().get("/users/manage").set("Authorization", admin).expect(200)).body as Array<{ id: string; anonymizedAt: string | null }>;
    expect(managed.find((u) => u.id === id.carla)!.anonymizedAt).toEqual(expect.any(String));
    // Irreversível: nem reativar, nem alterar, nem password, nem nova saída ou anonimização.
    const blocked = "Este utilizador foi anonimizado e já não se pode alterar";
    expect((await api().patch(`/users/${id.carla}`).set("Authorization", admin).send({ active: true }).expect(400)).body.message).toBe(blocked);
    expect((await api().patch(`/users/${id.carla}`).set("Authorization", admin).send({ name: "Carla" }).expect(400)).body.message).toBe(blocked);
    expect((await api().post(`/users/${id.carla}/password`).set("Authorization", admin).send({ newPassword: "Outra-Pass-123" }).expect(400)).body.message).toBe(blocked);
    expect((await api().post(`/users/${id.carla}/offboard`).set("Authorization", admin).send({ reassignToId: id.david }).expect(400)).body.message).toBe(blocked);
    expect((await anonymize(id.carla).expect(400)).body.message).toBe(blocked);
    await expect(p.user.update({ where: { id: id.carla }, data: { active: true } })).rejects.toThrow(/User_anonymized_inactive_check/);
    expect((await p.user.findUniqueOrThrow({ where: { id: id.carla } })).name).toBe("Antigo colaborador 1");

    // O seguinte leva o número seguinte.
    expect((await anonymize(id.eva).expect(200)).body.name).toBe("Antigo colaborador 2");
  });
});
