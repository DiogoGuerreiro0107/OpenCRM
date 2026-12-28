import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { AutomationsService } from "../src/automations/automations.service";
import { WebhooksService } from "../src/webhooks/webhooks.service";
import { addBusinessDays } from "../src/automations/registry/helpers";
import { dayIn } from "../src/common/time-zone";
import { DEFAULT_TIME_ZONE } from "../src/time-entries/time-entry-rules";

// Fase 8c (docs/plano-fase-8-propostas.md): tarefas ligadas à proposta, a regra do sistema do acompanhamento, os
// gatilhos da proposta («validade a terminar» incluído), os webhooks e o filtro da validade na lista.
describe("Acompanhamento das propostas (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let comercial: string;
  let comercialId: string;
  let rui: { id: string };
  let company: { id: string };

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR"));
    const user = await createUser(prisma(), "COMERCIAL", "Carla Comercial");
    comercialId = user.id;
    comercial = await bearerFor(app, user);
    // Outro papel: o email dos utilizadores de teste vem do papel.
    rui = await createUser(prisma(), "BACKOFFICE", "Rui Backoffice");
    company = (await api().post("/companies").set("Authorization", admin).send({ name: "Gráfica São João" }).expect(201)).body;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  const newProposal = async (body: Record<string, unknown> = {}, auth = comercial) =>
    (await api().post("/proposals").set("Authorization", auth).send({ title: "Renting", companyId: company.id, ...body }).expect(201)).body as { id: string; code: string };
  const step = (id: string, action: string, body: Record<string, unknown> = {}) => api().post(`/proposals/${id}/${action}`).set("Authorization", comercial).send(body);
  /** Rascunho com uma linha, preparado e enviado. */
  const sentProposal = async (body: Record<string, unknown> = {}) => {
    const p = await newProposal(body);
    await api().post(`/proposals/${p.id}/lines`).set("Authorization", comercial).send({ description: "Impressora", quantity: 1, unitPrice: 100, vatRate: 23 }).expect(201);
    await step(p.id, "prepare").expect(200);
    await step(p.id, "send").expect(200);
    return p;
  };
  const tasksOf = (proposalId: string) => prisma().workItem.findMany({ where: { proposalId }, orderBy: { createdAt: "asc" } });
  const rule = (body: Record<string, unknown>) => api().post("/automation-rules").set("Authorization", admin).send({ name: "Regra", entityType: "PROPOSAL", conditions: [], ...body });
  const taskRule = (body: Record<string, unknown>, title: string) =>
    rule({ action: "CREATE_WORK_ITEM", actionConfig: { typeId: "TAREFA", title, assignee: { mode: "OWNER" } }, ...body }).expect(201);
  const today = () => dayIn(new Date(), DEFAULT_TIME_ZONE);
  const plusDays = (n: number) => new Date(Date.parse(`${today()}T00:00:00.000Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const setValidity = (id: string, day: string) => prisma().proposal.update({ where: { id }, data: { validUntil: new Date(`${day}T00:00:00.000Z`) } });
  const runScheduled = () => app.get(AutomationsService).runScheduled();
  const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

  describe("regra do sistema: acompanhar a proposta enviada", () => {
    it("enviar cria a tarefa para o responsável a +2 dias úteis, ligada à proposta e ao cliente; preparar e aceitar não", async () => {
      const contact = (await api().post("/contacts").set("Authorization", admin).send({ name: "Ana Cliente", companyId: company.id }).expect(201)).body;
      const p = await newProposal({ contactId: contact.id, assigneeId: rui.id });
      await api().post(`/proposals/${p.id}/lines`).set("Authorization", comercial).send({ description: "Impressora", quantity: 1, unitPrice: 100, vatRate: 23 }).expect(201);
      await step(p.id, "prepare").expect(200);
      expect(await tasksOf(p.id)).toHaveLength(0);

      await step(p.id, "send").expect(200);
      const [task, ...rest] = await tasksOf(p.id);
      expect(rest).toHaveLength(0);
      expect(task).toMatchObject({ title: "Acompanhar proposta PI-0001: Renting", typeId: "TAREFA", status: "PENDING", assigneeId: rui.id, companyId: company.id, contactId: contact.id });
      expect(sameDay(task.dueDate!, addBusinessDays(new Date(), 2))).toBe(true);
      const system = await prisma().automationRule.findUniqueOrThrow({ where: { systemKey: "proposal.follow_up" } });
      expect(await prisma().automationRun.findMany({ where: { ruleId: system.id, outcome: "SUCCEEDED" } })).toEqual([expect.objectContaining({ entityType: "PROPOSAL", entityId: p.id, outcome: "SUCCEEDED" })]);

      await step(p.id, "accept").expect(200);
      expect(await tasksOf(p.id)).toHaveLength(1);
    });

    it("sem responsável, a tarefa é de quem criou a proposta; com a regra desativada, não se cria", async () => {
      // Enviada por outra pessoa (o Administrador): a tarefa continua a ser de quem a criou, não de quem a enviou.
      const p = await newProposal();
      await api().post(`/proposals/${p.id}/lines`).set("Authorization", comercial).send({ description: "Impressora", quantity: 1, unitPrice: 100, vatRate: 23 }).expect(201);
      await api().post(`/proposals/${p.id}/prepare`).set("Authorization", admin).expect(200);
      await api().post(`/proposals/${p.id}/send`).set("Authorization", admin).expect(200);
      expect((await tasksOf(p.id)).map((t) => t.assigneeId)).toEqual([comercialId]);

      const system = await prisma().automationRule.findUniqueOrThrow({ where: { systemKey: "proposal.follow_up" } });
      await api().delete(`/automation-rules/${system.id}`).set("Authorization", admin).expect(400);
      await api().patch(`/automation-rules/${system.id}`).set("Authorization", admin).send({ active: false }).expect(200);
      const other = await sentProposal();
      expect(await tasksOf(other.id)).toHaveLength(0);
    });

    it("com o módulo das propostas desligado, as regras das propostas não aparecem no catálogo", async () => {
      const ids = async () => (await api().get("/automation-rules/catalog").set("Authorization", admin).expect(200)).body.entities.map((e: { id: string }) => e.id);
      const proposal = (await api().get("/automation-rules/catalog").set("Authorization", admin).expect(200)).body.entities.find((e: { id: string }) => e.id === "PROPOSAL");
      expect(proposal.triggers.map((t: { id: string }) => t.id)).toEqual(["VALIDITY_ENDING", "FIELD_CHANGED", "CREATED", "CLOSED"]);
      expect(proposal.actions.map((a: { id: string }) => a.id)).toEqual(["WEBHOOK", "CREATE_WORK_ITEM", "ASSIGN", "NOTIFY"]);
      expect(proposal.workflowEntity).toBeNull();
      await api().patch("/modules/propostas").set("Authorization", admin).send({ enabled: false }).expect(200);
      expect(await ids()).not.toContain("PROPOSAL");
      await api().patch("/modules/propostas").set("Authorization", admin).send({ enabled: true }).expect(200);
      expect(await ids()).toContain("PROPOSAL");
    });
  });

  describe("tarefas ligadas à proposta", () => {
    it("liga, filtra, mostra a proposta e escreve na timeline dela ao concluir; desliga com null", async () => {
      const p = await newProposal();
      const linked = (await api().post("/tasks").set("Authorization", comercial).send({ title: "Ligar ao cliente", proposalId: p.id }).expect(201)).body;
      expect(linked.proposal).toEqual({ id: p.id, number: 1, title: "Renting" });
      await api().post("/tasks").set("Authorization", comercial).send({ title: "Outra coisa" }).expect(201);

      const list = (await api().get(`/tasks?proposalId=${p.id}`).set("Authorization", comercial).expect(200)).body;
      expect(list.items.map((t: { id: string }) => t.id)).toEqual([linked.id]);

      await api().patch(`/tasks/${linked.id}`).set("Authorization", comercial).send({ status: "DONE" }).expect(200);
      const events = await prisma().timelineEvent.findMany({ where: { entityType: "PROPOSAL", entityId: p.id } });
      expect(events.map((e) => e.description)).toContain('Tarefa concluída: "Ligar ao cliente".');

      const second = (await api().post("/tasks").set("Authorization", comercial).send({ title: "Rever", proposalId: p.id }).expect(201)).body;
      const unlinked = (await api().patch(`/tasks/${second.id}`).set("Authorization", comercial).send({ proposalId: null }).expect(200)).body;
      expect(unlinked).toMatchObject({ proposalId: null, proposal: null });
      // Voltar a ligar ao editar.
      expect((await api().patch(`/tasks/${second.id}`).set("Authorization", comercial).send({ proposalId: p.id }).expect(200)).body.proposalId).toBe(p.id);
    });

    it("proposta inexistente ou módulo desligado: 400; apagar o rascunho desliga as tarefas (não as apaga)", async () => {
      const bad = await api().post("/tasks").set("Authorization", comercial).send({ title: "x", proposalId: "nao-existe" }).expect(400);
      expect(bad.body.message).toBe("A proposta não existe");
      const p = await newProposal();
      const task = (await api().post("/tasks").set("Authorization", comercial).send({ title: "Rever" }).expect(201)).body;
      await api().patch(`/tasks/${task.id}`).set("Authorization", comercial).send({ proposalId: "nao-existe" }).expect(400);

      await api().patch("/modules/propostas").set("Authorization", admin).send({ enabled: false }).expect(200);
      const off = await api().post("/tasks").set("Authorization", comercial).send({ title: "x", proposalId: p.id }).expect(400);
      expect(off.body.message).toBe("O módulo «Propostas internas» está desligado");
      await api().patch(`/tasks/${task.id}`).set("Authorization", comercial).send({ proposalId: p.id }).expect(400);
      // Mexer noutra coisa da tarefa não volta a verificar a proposta que já tem.
      await api().patch("/modules/propostas").set("Authorization", admin).send({ enabled: true }).expect(200);
      await api().patch(`/tasks/${task.id}`).set("Authorization", comercial).send({ proposalId: p.id }).expect(200);
      await api().patch("/modules/propostas").set("Authorization", admin).send({ enabled: false }).expect(200);
      await api().patch(`/tasks/${task.id}`).set("Authorization", comercial).send({ title: "Rever já", proposalId: p.id }).expect(200);
      await api().patch("/modules/propostas").set("Authorization", admin).send({ enabled: true }).expect(200);

      await api().delete(`/proposals/${p.id}`).set("Authorization", comercial).expect(204);
      expect(await prisma().workItem.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ title: "Rever já", proposalId: null });
    });
  });

  describe("gatilhos e ações da proposta", () => {
    it("criada, responsável mudado e fechada (só a rejeitada, pela condição), com variáveis", async () => {
      await taskRule({ trigger: "CREATED" }, "Preparar {numero} para {empresa}");
      await taskRule({ trigger: "FIELD_CHANGED", triggerConfig: { field: "assigneeId" } }, "Nova pessoa em {numero}");
      await taskRule({ trigger: "CLOSED", conditions: [{ field: "status", operator: "eq", value: "REJECTED" }] }, "Perceber a rejeição de {titulo}");

      const p = await newProposal();
      expect((await tasksOf(p.id)).map((t) => [t.title, t.assigneeId])).toEqual([["Preparar PI-0001 para Gráfica São João", comercialId]]);

      await api().patch(`/proposals/${p.id}`).set("Authorization", comercial).send({ title: "Renting 2" }).expect(200);
      expect(await tasksOf(p.id)).toHaveLength(1); // o título não é o responsável
      await api().patch(`/proposals/${p.id}`).set("Authorization", comercial).send({ assigneeId: rui.id }).expect(200);
      expect((await tasksOf(p.id)).map((t) => [t.title, t.assigneeId]).slice(1)).toEqual([["Nova pessoa em PI-0001", rui.id]]);

      await api().post(`/proposals/${p.id}/lines`).set("Authorization", comercial).send({ description: "Impressora", quantity: 1, unitPrice: 100, vatRate: 23 }).expect(201);
      await step(p.id, "prepare").expect(200);
      await step(p.id, "send").expect(200);
      await step(p.id, "reject", { reason: "Preço" }).expect(200);
      expect((await tasksOf(p.id)).map((t) => t.title)).toEqual(["Preparar PI-0001 para Gráfica São João", "Nova pessoa em PI-0001", "Acompanhar proposta PI-0001: Renting 2", "Perceber a rejeição de Renting 2"]);

      const accepted = await sentProposal();
      await step(accepted.id, "accept").expect(200);
      expect((await tasksOf(accepted.id)).map((t) => t.title)).not.toContain("Perceber a rejeição de Renting");
    });

    it("fechada: só ao aceitar ou ao rejeitar (não ao preparar nem ao enviar)", async () => {
      await taskRule({ trigger: "CLOSED" }, "Fechada {numero}");
      const closed = () => prisma().workItem.count({ where: { title: { startsWith: "Fechada" } } });
      const accepted = await sentProposal();
      expect(await closed()).toBe(0);
      await step(accepted.id, "accept").expect(200);
      expect(await closed()).toBe(1);
      const rejected = await sentProposal();
      await step(rejected.id, "reject", { reason: "Prazo" }).expect(200);
      expect(await closed()).toBe(2);
    });

    it("atribuir muda o responsável da proposta; variáveis do contacto e da referência; rótulo no histórico", async () => {
      await rule({ trigger: "CREATED", action: "ASSIGN", actionConfig: { userId: rui.id } }).expect(201);
      await taskRule({ trigger: "CREATED" }, "Ref {referencia} de {contacto}");
      const contact = (await api().post("/contacts").set("Authorization", admin).send({ name: "Ana Cliente", companyId: company.id }).expect(201)).body;
      const p = await newProposal({ contactId: contact.id, externalReference: "ORC-9" });
      expect((await prisma().proposal.findUniqueOrThrow({ where: { id: p.id } })).assigneeId).toBe(rui.id);
      expect((await tasksOf(p.id)).map((t) => t.title)).toEqual(["Ref ORC-9 de Ana Cliente"]);
      const runs = (await api().get("/automation-runs").set("Authorization", admin).expect(200)).body.items as Array<{ entityId: string; entityLabel: string | null }>;
      expect(runs.filter((r) => r.entityId === p.id).map((r) => r.entityLabel)).toEqual(["PI-0001 Renting", "PI-0001 Renting"]);
    });
  });

  describe("validade a terminar (agendado)", () => {
    it("valida os dias (0 a 90, inteiro)", async () => {
      for (const days of [-1, 91, 1.5, undefined, "3"]) {
        await rule({ trigger: "VALIDITY_ENDING", triggerConfig: { days }, action: "ASSIGN", actionConfig: { userId: rui.id } }).expect(400);
      }
      await rule({ trigger: "VALIDITY_ENDING", triggerConfig: { days: 0 }, action: "ASSIGN", actionConfig: { userId: rui.id } }).expect(201);
      await rule({ trigger: "VALIDITY_ENDING", triggerConfig: { days: 90 }, action: "ASSIGN", actionConfig: { userId: rui.id } }).expect(201);
      // Só para propostas.
      await rule({ entityType: "DEAL", trigger: "VALIDITY_ENDING", triggerConfig: { days: 3 }, action: "ASSIGN", actionConfig: { userId: rui.id } }).expect(400);
    });

    it("corre uma vez por validade, só nas enviadas dentro do prazo; nova validade, nova vez", async () => {
      await taskRule({ trigger: "VALIDITY_ENDING", triggerConfig: { days: 3 } }, "Validade de {numero} a terminar");
      const ending = await sentProposal();
      await setValidity(ending.id, plusDays(2));
      const lastDay = await sentProposal();
      await setValidity(lastDay.id, today());
      const far = await sentProposal();
      await setValidity(far.id, plusDays(4));
      const expired = await sentProposal();
      await setValidity(expired.id, plusDays(-1));
      const draft = await newProposal();
      await setValidity(draft.id, plusDays(1));
      const accepted = await sentProposal();
      await setValidity(accepted.id, plusDays(1));
      await step(accepted.id, "accept").expect(200);
      const titled = async () => (await prisma().workItem.findMany({ where: { title: { startsWith: "Validade de" } }, orderBy: { title: "asc" } })).map((t) => t.proposalId);

      await runScheduled();
      expect((await titled()).sort()).toEqual([ending.id, lastDay.id].sort());
      await runScheduled();
      expect(await titled()).toHaveLength(2);

      // A validade mudou: é outra ocasião.
      await setValidity(ending.id, plusDays(3));
      await runScheduled();
      expect((await titled()).filter((id) => id === ending.id)).toHaveLength(2);
      expect(await titled()).toHaveLength(3);
      const runs = await prisma().automationRun.findMany({ where: { entityId: ending.id, occasion: { startsWith: "validade:" } }, orderBy: { createdAt: "asc" } });
      expect(runs.map((r) => r.occasion)).toEqual([`validade:${plusDays(2)}`, `validade:${plusDays(3)}`]);
    });

    it("uma falha conta como feita (não se repete de hora a hora); condições por cumprir não contam", async () => {
      await rule({ trigger: "VALIDITY_ENDING", triggerConfig: { days: 5 }, action: "ASSIGN", actionConfig: { userId: rui.id } }).expect(201);
      const p = await sentProposal();
      await setValidity(p.id, plusDays(1));
      await prisma().user.update({ where: { id: rui.id }, data: { active: false } });
      await runScheduled();
      await runScheduled();
      expect((await prisma().automationRun.findMany({ where: { entityId: p.id, occasion: { not: null } } })).map((r) => r.outcome)).toEqual(["FAILED"]);

      await taskRule({ trigger: "VALIDITY_ENDING", triggerConfig: { days: 5 }, conditions: [{ field: "termMonths", operator: "gt", value: 12 }] }, "Contrato a terminar");
      await runScheduled();
      expect(await prisma().workItem.count({ where: { title: "Contrato a terminar" } })).toBe(0);
      await prisma().proposal.update({ where: { id: p.id }, data: { termMonths: 36 } });
      await runScheduled();
      expect(await prisma().workItem.count({ where: { title: "Contrato a terminar" } })).toBe(1);
    });
  });

  it("parado no passo com uma ação que não move: uma vez por entrada no passo (não de hora a hora)", async () => {
    const pipeline = (await api().post("/pipelines").set("Authorization", admin).send({ name: "Vendas" }).expect(201)).body as { id: string; stages: Array<{ id: string }> };
    await rule({
      entityType: "DEAL",
      workflowId: pipeline.id,
      stepId: pipeline.stages[0].id,
      trigger: "IDLE_IN_STEP",
      triggerConfig: { days: 1 },
      action: "CREATE_WORK_ITEM",
      actionConfig: { typeId: "TAREFA", title: "Negócio parado: {titulo}", assignee: { mode: "OWNER" } },
    }).expect(201);
    const deal = (await api().post("/deals").set("Authorization", comercial).send({ title: "Impressoras", pipelineId: pipeline.id, stageId: pipeline.stages[0].id }).expect(201)).body as { id: string };
    const stalled = () => prisma().workItem.count({ where: { title: "Negócio parado: Impressoras" } });
    await prisma().deal.update({ where: { id: deal.id }, data: { stageEnteredAt: new Date(Date.now() - 2 * 86_400_000) } });
    await runScheduled();
    await runScheduled();
    expect(await stalled()).toBe(1);
    // Saiu e voltou ao passo (outra entrada) e ficou outra vez parado.
    await prisma().deal.update({ where: { id: deal.id }, data: { stageEnteredAt: new Date(Date.now() - 3 * 86_400_000) } });
    await runScheduled();
    expect(await stalled()).toBe(2);
  });

  it("webhooks: proposta criada e mudança de estado (com o motivo), sem custos nem margens", async () => {
    const trigger = jest.spyOn(app.get(WebhooksService), "trigger");
    const p = await sentProposal({ externalReference: "ORC-15" });
    await step(p.id, "reject", { reason: "Preço" }).expect(200);
    const calls = trigger.mock.calls.filter(([event]) => event.startsWith("proposal."));
    expect(calls.map(([event, data]) => [event, data.from ?? null, data.to ?? null])).toEqual([
      ["proposal.created", null, null],
      ["proposal.status_changed", "DRAFT", "READY"],
      ["proposal.status_changed", "READY", "SENT"],
      ["proposal.status_changed", "SENT", "REJECTED"],
    ]);
    expect(calls[0][1]).toMatchObject({ proposalId: p.id, number: "PI-0001", title: "Renting", status: "DRAFT", companyId: company.id, externalReference: "ORC-15", oneOffSubtotal: 0 });
    expect(calls[3][1]).toMatchObject({ status: "REJECTED", reason: "Preço", oneOffSubtotal: 100 });
    expect(calls[1][1]).not.toHaveProperty("reason");
    for (const [, data] of calls) expect(Object.keys(data).filter((k) => /cost|margin/i.test(k))).toEqual([]);
  });

  it("lista: filtro da validade (enviadas com a validade passada ou a terminar em 7 dias)", async () => {
    const expired = await sentProposal();
    await setValidity(expired.id, plusDays(-1));
    const ending = await sentProposal();
    await setValidity(ending.id, plusDays(7));
    const endsToday = await sentProposal();
    await setValidity(endsToday.id, today());
    const far = await sentProposal();
    await setValidity(far.id, plusDays(8));
    const draft = await newProposal();
    await setValidity(draft.id, plusDays(-1));
    const ids = async (validity: string) => (await api().get(`/proposals?validity=${validity}`).set("Authorization", comercial).expect(200)).body.items.map((p: { id: string }) => p.id).sort();

    expect(await ids("expired")).toEqual([expired.id]);
    expect(await ids("ending")).toEqual([ending.id, endsToday.id].sort());
    await api().get("/proposals?validity=soon").set("Authorization", comercial).expect(400);
  });
});
