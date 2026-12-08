import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { AutomationsService } from "../src/automations/automations.service";
import { SlaService } from "../src/sla/sla.service";
import { SLA_WORK_DAYS, addWorkingMinutes } from "../src/sla/sla-rules";
import { dayIn } from "../src/common/time-zone";
import { DEFAULT_TIME_ZONE } from "../src/time-entries/time-entry-rules";
import { addDays } from "../src/contracts/contract-rules";

// Fase 9c (docs/plano-fase-9-extras.md): SLA das assistências — políticas, prazos, estados, gatilhos e indicadores.
describe("SLA das assistências (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let comercial: string;
  let tecnico: string;
  let tecnicoId: string;

  type Measure = { dueAt: string | null; riskAt: string | null; doneAt: string | null; state: string };
  type CaseView = {
    workItemId: string;
    code: string;
    createdAt: string;
    sla: { policy: { id: string; name: string } | null; response: Measure; resolution: Measure; open: string | null } | null;
  };

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR"));
    comercial = await bearerFor(app, await createUser(prisma(), "COMERCIAL", "Rui Comercial"));
    const tec = await createUser(prisma(), "TECNICO", "Tó Técnico");
    tecnicoId = tec.id;
    tecnico = await bearerFor(app, tec);
    // As definições ficam em memória entre testes: repor as de omissão.
    await api().patch("/extensions/sla/settings").set("Authorization", admin).send({ workDays: "mon-fri", workStart: "09:00", workEnd: "18:00", riskPercent: "75" }).expect(200);
  });

  afterAll(async () => {
    await app.close();
  });

  let names = 0;
  const TARGETS = [
    { priority: "NORMAL", responseMinutes: 60, resolutionMinutes: 240 },
    { priority: "URGENTE", responseMinutes: 15, resolutionMinutes: 60 },
  ];
  const policy = (body: Record<string, unknown>, auth = admin) => api().post("/sla/policies").set("Authorization", auth).send(body);
  /** Por omissão: 24 horas por dia (prazos exatos), normal 1 h / 4 h, urgente 15 min / 1 h. */
  const newPolicy = async (body: Record<string, unknown> = {}) =>
    (await policy({ name: `Política ${++names}`, businessHours: false, targets: TARGETS, ...body }).expect(201)).body as { id: string; name: string };
  const patchPolicy = (id: string, body: Record<string, unknown>, auth = admin) => api().patch(`/sla/policies/${id}`).set("Authorization", auth).send(body);
  const newCase = async (body: Record<string, unknown> = {}) =>
    (await api().post("/service-cases").set("Authorization", tecnico).send({ reportedProblem: "Encrava o papel", ...body }).expect(201)).body as CaseView;
  const getCase = async (id: string) => (await api().get(`/service-cases/${id}`).set("Authorization", comercial).expect(200)).body as CaseView;
  const list = async (query: Record<string, string>) =>
    ((await api().get("/service-cases").query(query).set("Authorization", comercial).expect(200)).body.items as CaseView[]).map((c) => c.workItemId).sort();
  const minutesAfter = (iso: string | null, base: string) => (iso === null ? null : (Date.parse(iso) - Date.parse(base)) / 60_000);
  const steps = async () => {
    const type = (await api().get("/work-item-types").set("Authorization", admin).expect(200)).body.find((t: { id: string }) => t.id === "ASSISTENCIA");
    return Object.fromEntries((type.steps as Array<{ id: string; name: string }>).map((s) => [s.name, s.id])) as Record<string, string>;
  };
  const moveTo = async (id: string, step: string) => {
    const stepId = (await steps())[step];
    await api().patch(`/tasks/${id}`).set("Authorization", tecnico).send({ stepId }).expect(200);
  };
  /** A assistência passa a ter sido criada há `minutes` minutos (e os prazos voltam a contar-se). */
  const backdate = async (id: string, minutes: number) => {
    await prisma().serviceCase.update({ where: { workItemId: id }, data: { createdAt: new Date(Date.now() - minutes * 60_000) } });
    await app.get(SlaService).recompute(id);
  };
  const company = async (name = "Gráfica São João") => (await api().post("/companies").set("Authorization", admin).send({ name }).expect(201)).body as { id: string };
  const today = () => dayIn(new Date(), DEFAULT_TIME_ZONE);

  it("políticas: só o Administrador escreve, todos leem; validações; a geral é única; objetivos substituídos", async () => {
    await policy({ name: "Normal" }, comercial).expect(403);
    await policy({ name: "Normal" }, tecnico).expect(403);
    const p = (await policy({ name: "  Contrato Ouro ", isDefault: true, targets: [{ priority: "URGENTE", responseMinutes: 30, resolutionMinutes: 240 }, { priority: "BAIXA", resolutionMinutes: 2880 }] }).expect(201)).body;
    expect(p).toMatchObject({ name: "Contrato Ouro", businessHours: true, isDefault: true, active: true });
    expect(p.targets).toEqual([
      { priority: "BAIXA", responseMinutes: null, resolutionMinutes: 2880 },
      { priority: "NORMAL", responseMinutes: null, resolutionMinutes: null },
      { priority: "ALTA", responseMinutes: null, resolutionMinutes: null },
      { priority: "URGENTE", responseMinutes: 30, resolutionMinutes: 240 },
    ]);
    expect((await api().get(`/sla/policies/${p.id}`).set("Authorization", tecnico).expect(200)).body).toMatchObject({ id: p.id, usage: { contracts: 0, serviceCases: 0 } });

    // Nome único sem acentos nem maiúsculas; objetivos válidos.
    await policy({ name: "contrato óuro" }).expect(409);
    await policy({ name: "   " }).expect(400);
    await policy({ name: "X", targets: [{ priority: "NORMAL", responseMinutes: 120, resolutionMinutes: 60 }] }).expect(400);
    await policy({ name: "X", targets: [{ priority: "NORMAL", responseMinutes: 60 }, { priority: "NORMAL", resolutionMinutes: 60 }] }).expect(400);
    for (const minutes of [0, 86_401, 1.5, "60"]) {
      await policy({ name: "X", targets: [{ priority: "NORMAL", responseMinutes: minutes }] }).expect(400);
      await policy({ name: "X", targets: [{ priority: "NORMAL", resolutionMinutes: minutes }] }).expect(400);
    }
    await policy({ name: "X", targets: [{ priority: "MAXIMA", responseMinutes: 60 }] }).expect(400);
    await policy({ name: "X", isDefault: true, active: false }).expect(400);

    // A geral é uma só: marcar outra tira a marca à primeira; a geral não se desativa.
    const q = (await policy({ name: "Sem contrato", isDefault: true, businessHours: false }).expect(201)).body;
    expect((await api().get(`/sla/policies/${p.id}`).set("Authorization", admin).expect(200)).body.isDefault).toBe(false);
    await patchPolicy(q.id, { active: false }).expect(400);
    await patchPolicy(q.id, { isDefault: false, active: false }).expect(200);
    await patchPolicy(p.id, { isDefault: true }).expect(200);
    await patchPolicy(q.id, { isDefault: true }).expect(400);
    await patchPolicy(p.id, { name: "Sem Contrato" }).expect(409);

    // Os objetivos, quando vêm, substituem os todos; sem eles, ficam.
    const changed = (await patchPolicy(p.id, { targets: [{ priority: "ALTA", responseMinutes: 60, resolutionMinutes: 60 }] }).expect(200)).body;
    expect(changed.targets.filter((t: { responseMinutes: number | null; resolutionMinutes: number | null }) => t.responseMinutes || t.resolutionMinutes)).toEqual([{ priority: "ALTA", responseMinutes: 60, resolutionMinutes: 60 }]);
    expect((await patchPolicy(p.id, { businessHours: false }).expect(200)).body.targets[2]).toEqual({ priority: "ALTA", responseMinutes: 60, resolutionMinutes: 60 });

    // Lista paginada, pelo nome (sem acentos), filtro ativa.
    const page = (await api().get("/sla/policies").query({ limit: "1" }).set("Authorization", comercial).expect(200)).body;
    expect(page.items.map((x: { name: string }) => x.name)).toEqual(["Contrato Ouro"]);
    expect((await api().get("/sla/policies").query({ cursor: page.nextCursor }).set("Authorization", comercial).expect(200)).body.items.map((x: { name: string }) => x.name)).toEqual(["Sem contrato"]);
    expect((await api().get("/sla/policies").query({ search: "OURO" }).set("Authorization", comercial).expect(200)).body.items).toHaveLength(1);
    expect((await api().get("/sla/policies").query({ active: "false" }).set("Authorization", comercial).expect(200)).body.items.map((x: { id: string }) => x.id)).toEqual([q.id]);
    await api().get("/sla/policies").query({ active: "sim" }).set("Authorization", comercial).expect(400);

    // Apagar: sem uso, sim; em uso, não (desativa-se).
    await api().delete(`/sla/policies/${q.id}`).set("Authorization", comercial).expect(403);
    await api().delete(`/sla/policies/${q.id}`).set("Authorization", admin).expect(204);
    await api().get(`/sla/policies/${q.id}`).set("Authorization", admin).expect(404);
    await newCase({ priority: "ALTA" });
    expect((await api().delete(`/sla/policies/${p.id}`).set("Authorization", admin).expect(409)).body.message).toBe("A política está em uso (1 assistência, 0 contratos): desativa-a em vez de a apagar");

    // Auditoria.
    expect((await prisma().auditEvent.findMany({ where: { action: { startsWith: "sla_policy." } } })).map((e) => e.action).sort()).toEqual(
      ["sla_policy.created", "sla_policy.created", "sla_policy.deleted", ...Array(4).fill("sla_policy.updated")].sort(),
    );
  });

  it("várias políticas marcadas como geral ao mesmo tempo: fazem fila e fica uma só geral", async () => {
    const first = await newPolicy();
    const results = await Promise.all([
      ...[1, 2, 3].map((i) => policy({ name: `Geral ${i}`, isDefault: true })),
      patchPolicy(first.id, { isDefault: true }),
    ]);
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 200]);
    expect(await prisma().slaPolicy.count({ where: { isDefault: true } })).toBe(1);
  });

  it("que política: a do contrato ativo do equipamento, senão a geral, senão nenhuma; decidida ao criar", async () => {
    // Sem nenhuma política: sem SLA.
    const none = await newCase();
    expect(none.sla).toEqual({
      policy: null,
      response: { dueAt: null, riskAt: null, doneAt: null, state: "NONE" },
      resolution: { dueAt: null, riskAt: null, doneAt: null, state: "NONE" },
      open: null,
    });

    const general = await newPolicy({ isDefault: true });
    const gold = await newPolicy({ targets: [{ priority: "NORMAL", responseMinutes: 30, resolutionMinutes: 120 }] });
    const c = await company();
    const eq = (await api().post("/equipment").set("Authorization", admin).send({ companyId: c.id, brand: "Brother" }).expect(201)).body;
    const other = (await api().post("/equipment").set("Authorization", admin).send({ companyId: c.id, brand: "HP" }).expect(201)).body;
    const contract = (await api().post("/contracts").set("Authorization", comercial).send({ companyId: c.id, title: "Sede", startDate: addDays(today(), -30), slaPolicyId: gold.id }).expect(201)).body;
    expect(contract.slaPolicy).toMatchObject({ id: gold.id, name: gold.name });
    await api().post(`/contracts/${contract.id}/equipment`).set("Authorization", comercial).send({ equipmentId: eq.id }).expect(200);

    // Geral: prazos exatos (24 horas), risco a 75 %.
    const g = await newCase({ companyId: c.id });
    expect(g.sla!.policy).toEqual({ id: general.id, name: general.name });
    expect([minutesAfter(g.sla!.response.dueAt, g.createdAt), minutesAfter(g.sla!.response.riskAt, g.createdAt)]).toEqual([60, 45]);
    expect([minutesAfter(g.sla!.resolution.dueAt, g.createdAt), minutesAfter(g.sla!.resolution.riskAt, g.createdAt)]).toEqual([240, 180]);
    expect([g.sla!.response.state, g.sla!.resolution.state, g.sla!.open]).toEqual(["ON_TRACK", "ON_TRACK", "ON_TRACK"]);

    // Equipamento do contrato: a do contrato. Outro equipamento: a geral.
    const k = await newCase({ equipmentId: eq.id });
    expect(k.sla!.policy!.id).toBe(gold.id);
    expect(minutesAfter(k.sla!.response.dueAt, k.createdAt)).toBe(30);
    expect((await newCase({ equipmentId: other.id })).sla!.policy!.id).toBe(general.id);

    // Prioridade sem objetivos na política: a política fica, sem prazos.
    const low = await newCase({ priority: "BAIXA" });
    expect(low.sla).toMatchObject({ policy: { id: general.id }, response: { dueAt: null, state: "NONE" }, resolution: { dueAt: null, state: "NONE" }, open: null });

    // Contrato terminado ontem, por começar ou com a política desativada: a geral.
    await api().patch(`/contracts/${contract.id}`).set("Authorization", comercial).send({ endDate: addDays(today(), -1) }).expect(200);
    expect((await newCase({ equipmentId: eq.id })).sla!.policy!.id).toBe(general.id);
    await api().patch(`/contracts/${contract.id}`).set("Authorization", comercial).send({ startDate: addDays(today(), 1), endDate: null }).expect(200);
    expect((await newCase({ equipmentId: eq.id })).sla!.policy!.id).toBe(general.id);
    await api().patch(`/contracts/${contract.id}`).set("Authorization", comercial).send({ startDate: addDays(today(), -30) }).expect(200);
    expect((await newCase({ equipmentId: eq.id })).sla!.policy!.id).toBe(gold.id);
    await patchPolicy(gold.id, { active: false }).expect(200);
    expect((await newCase({ equipmentId: eq.id })).sla!.policy!.id).toBe(general.id);
    await patchPolicy(gold.id, { active: true }).expect(200);
    // Com o módulo dos contratos desligado, também a geral.
    await api().patch("/modules/contratos").set("Authorization", admin).send({ enabled: false }).expect(200);
    expect((await newCase({ equipmentId: eq.id })).sla!.policy!.id).toBe(general.id);
    await api().patch("/modules/contratos").set("Authorization", admin).send({ enabled: true }).expect(200);
    // Uma geral desativada (só pela base: a API não o deixa) não conta.
    await prisma().slaPolicy.update({ where: { id: general.id }, data: { active: false } });
    expect((await newCase()).sla!.policy).toBeNull();
    await prisma().slaPolicy.update({ where: { id: general.id }, data: { active: true } });

    // Decidir outra vez não muda a política nem os prazos de uma assistência que já a tem.
    await patchPolicy(gold.id, { isDefault: true }).expect(200);
    await app.get(SlaService).decide(g.workItemId);
    expect((await getCase(g.workItemId)).sla).toMatchObject({ policy: { id: general.id }, response: { dueAt: g.sla!.response.dueAt } });
    await patchPolicy(general.id, { isDefault: true }).expect(200);

    // Decidida ao criar: mudar depois a geral (ou ligar o equipamento) não mexe nas que existem.
    await patchPolicy(general.id, { isDefault: false }).expect(200);
    expect((await getCase(g.workItemId)).sla!.policy!.id).toBe(general.id);
    expect((await newCase()).sla!.policy).toBeNull();
    await api().patch(`/service-cases/${none.workItemId}`).set("Authorization", tecnico).send({ equipmentId: eq.id }).expect(200);
    expect((await getCase(none.workItemId)).sla!.policy).toBeNull();
    await patchPolicy(general.id, { isDefault: true }).expect(200);

    // Por /tasks (tipo «Assistência») e ao mudar uma tarefa para assistência: também.
    const viaTasks = (await api().post("/tasks").set("Authorization", tecnico).send({ title: "Não liga", typeId: "ASSISTENCIA" }).expect(201)).body;
    expect((await getCase(viaTasks.id)).sla!.policy!.id).toBe(general.id);
    const plain = (await api().post("/tasks").set("Authorization", tecnico).send({ title: "Ligar ao cliente" }).expect(201)).body;
    await api().patch(`/tasks/${plain.id}`).set("Authorization", tecnico).send({ typeId: "ASSISTENCIA" }).expect(200);
    const converted = await getCase(plain.id);
    expect(converted.sla!.policy!.id).toBe(general.id);
    expect(minutesAfter(converted.sla!.response.dueAt, converted.createdAt)).toBe(60);

    // A política do contrato: válida e ativa; tirar fica na timeline.
    await api().patch(`/contracts/${contract.id}`).set("Authorization", comercial).send({ slaPolicyId: "nao-existe" }).expect(400);
    await patchPolicy(general.id, { isDefault: false }).expect(200);
    await patchPolicy(general.id, { active: false }).expect(200);
    await api().patch(`/contracts/${contract.id}`).set("Authorization", comercial).send({ slaPolicyId: general.id }).expect(400);
    await api().post("/contracts").set("Authorization", comercial).send({ companyId: c.id, title: "Outro", startDate: today(), slaPolicyId: general.id }).expect(400);
    await api().patch(`/contracts/${contract.id}`).set("Authorization", comercial).send({ slaPolicyId: null }).expect(200);
    await api().patch(`/contracts/${contract.id}`).set("Authorization", comercial).send({ slaPolicyId: gold.id }).expect(200);
    const notes = (await prisma().timelineEvent.findMany({ where: { entityType: "CONTRACT", entityId: contract.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((e) => e.description);
    expect(notes.slice(-2)).toEqual(["Sem política de SLA", `Política de SLA: ${gold.name} (vale para as assistências novas)`]);
  });

  it("horário de trabalho: só conta o tempo dentro dele; as definições valem para as assistências novas", async () => {
    await newPolicy({ isDefault: true, businessHours: true });
    const schedule = { days: SLA_WORK_DAYS["mon-fri"], startMinute: 9 * 60, endMinute: 18 * 60, timeZone: DEFAULT_TIME_ZONE };
    const a = await newCase();
    const from = new Date(a.createdAt);
    expect(a.sla!.response.dueAt).toBe(addWorkingMinutes(from, 60, schedule).toISOString());
    expect(a.sla!.response.riskAt).toBe(addWorkingMinutes(from, 45, schedule).toISOString());
    expect(a.sla!.resolution.dueAt).toBe(addWorkingMinutes(from, 240, schedule).toISOString());

    await api().patch("/extensions/sla/settings").set("Authorization", admin).send({ workDays: "all", workStart: "06:00", workEnd: "23:00", riskPercent: "50" }).expect(200);
    const b = await newCase();
    const wide = { days: SLA_WORK_DAYS.all, startMinute: 6 * 60, endMinute: 23 * 60, timeZone: DEFAULT_TIME_ZONE };
    expect(b.sla!.response.dueAt).toBe(addWorkingMinutes(new Date(b.createdAt), 60, wide).toISOString());
    expect(b.sla!.response.riskAt).toBe(addWorkingMinutes(new Date(b.createdAt), 30, wide).toISOString());
    // A que já existia fica com os prazos que tinha.
    expect((await getCase(a.workItemId)).sla!.response.dueAt).toBe(a.sla!.response.dueAt);

    // Criada num sábado às 22:30 (inverno: Lisboa = UTC): meia hora até às 23:00, o resto a partir das 06:00 de domingo.
    await prisma().serviceCase.update({ where: { workItemId: b.workItemId }, data: { createdAt: new Date("2026-12-05T22:30:00.000Z") } });
    await app.get(SlaService).recompute(b.workItemId);
    expect((await getCase(b.workItemId)).sla!.response).toMatchObject({ dueAt: "2026-12-06T06:30:00.000Z", riskAt: "2026-12-05T23:00:00.000Z" });
  });

  it("resposta: a primeira saída do «por fazer» (trigger); criada já em curso responde logo; fechar também responde", async () => {
    await newPolicy({ isDefault: true });
    const a = await newCase();
    expect(a.sla!.response.doneAt).toBeNull();
    await moveTo(a.workItemId, "Diagnóstico");
    const responded = (await getCase(a.workItemId)).sla!.response;
    expect(responded.state).toBe("MET");
    expect(responded.doneAt).not.toBeNull();
    // Voltar a «Recebida» não apaga a resposta.
    await moveTo(a.workItemId, "Recebida");
    expect((await getCase(a.workItemId)).sla!.response.doneAt).toBe(responded.doneAt);

    // Criada já num passo em curso (por /tasks): respondeu ao criar.
    const inProgress = (await steps())["Diagnóstico"];
    const t = (await api().post("/tasks").set("Authorization", tecnico).send({ title: "Já em curso", typeId: "ASSISTENCIA", stepId: inProgress }).expect(201)).body;
    expect((await getCase(t.id)).sla!.response.state).toBe("MET");

    // Fechada sem passar por «em curso»: responde e resolve ao mesmo tempo.
    const b = await newCase();
    await moveTo(b.workItemId, "Resolvida");
    const closed = (await getCase(b.workItemId)).sla!;
    expect([closed.response.state, closed.resolution.state, closed.open]).toEqual(["MET", "MET", null]);
    expect(closed.resolution.doneAt).not.toBeNull();
    // Sem SLA também se regista a resposta (a base não sabe de políticas).
    await patchPolicy((await prisma().slaPolicy.findFirstOrThrow()).id, { isDefault: false }).expect(200);
    const c = await newCase();
    await moveTo(c.workItemId, "Diagnóstico");
    expect((await prisma().serviceCase.findUniqueOrThrow({ where: { workItemId: c.workItemId } })).respondedAt).not.toBeNull();
  });

  it("mudar a prioridade recalcula os prazos com a mesma política (em aberto); fechada ou sem SLA, não", async () => {
    const p = await newPolicy({ isDefault: true });
    const a = await newCase();
    await backdate(a.workItemId, 10);
    const before = await getCase(a.workItemId);
    await api().patch(`/tasks/${a.workItemId}`).set("Authorization", tecnico).send({ priority: "URGENTE" }).expect(200);
    const after = await getCase(a.workItemId);
    expect(minutesAfter(after.sla!.response.dueAt, before.createdAt)).toBe(15);
    expect(minutesAfter(after.sla!.resolution.dueAt, before.createdAt)).toBe(60);
    // Com os objetivos que a política tem agora.
    await patchPolicy(p.id, { targets: [{ priority: "NORMAL", responseMinutes: 120, resolutionMinutes: 480 }] }).expect(200);
    await api().patch(`/tasks/${a.workItemId}`).set("Authorization", tecnico).send({ priority: "NORMAL" }).expect(200);
    expect(minutesAfter((await getCase(a.workItemId)).sla!.response.dueAt, before.createdAt)).toBe(120);
    // Prioridade sem objetivos: fica sem prazos (e com a política).
    await api().patch(`/tasks/${a.workItemId}`).set("Authorization", tecnico).send({ priority: "ALTA" }).expect(200);
    expect((await getCase(a.workItemId)).sla).toMatchObject({ policy: { id: p.id }, response: { dueAt: null }, resolution: { dueAt: null } });

    // Fechada: não recalcula.
    const b = await newCase();
    await moveTo(b.workItemId, "Resolvida");
    const closed = await getCase(b.workItemId);
    await api().patch(`/tasks/${b.workItemId}`).set("Authorization", tecnico).send({ priority: "URGENTE" }).expect(200);
    expect((await getCase(b.workItemId)).sla!.resolution.dueAt).toBe(closed.sla!.resolution.dueAt);

    // Sem SLA: continua sem.
    await patchPolicy(p.id, { isDefault: false }).expect(200);
    const c = await newCase();
    await patchPolicy(p.id, { isDefault: true }).expect(200);
    await api().patch(`/tasks/${c.workItemId}`).set("Authorization", tecnico).send({ priority: "URGENTE" }).expect(200);
    expect((await getCase(c.workItemId)).sla!.policy).toBeNull();

    // Duas mudanças ao mesmo tempo: os prazos ficam os da prioridade que ficou.
    const d = await newCase();
    await Promise.all(["URGENTE", "NORMAL", "URGENTE", "NORMAL"].map((priority) => api().patch(`/tasks/${d.workItemId}`).set("Authorization", tecnico).send({ priority }).expect(200)));
    const final = await prisma().workItem.findUniqueOrThrow({ where: { id: d.workItemId } });
    const view = await getCase(d.workItemId);
    // A política já só tem objetivos para «normal»: urgente fica sem prazo.
    expect(minutesAfter(view.sla!.response.dueAt, view.createdAt)).toBe(final.priority === "URGENTE" ? null : 120);

    // A prioridade no pedido, mesmo sem «mudar» (outra escrita ao mesmo tempo pode tê-la mudado): recalcula.
    const e = await newCase();
    await prisma().workItem.update({ where: { id: e.workItemId }, data: { priority: "URGENTE" } });
    await api().patch(`/tasks/${e.workItemId}`).set("Authorization", tecnico).send({ priority: "URGENTE" }).expect(200);
    expect((await getCase(e.workItemId)).sla!.response.dueAt).toBeNull();
  });

  it("estados (a cumprir, em risco, falhado, cumprido, falhado) e o filtro da lista", async () => {
    await newPolicy({ isDefault: true });
    const onTrack = await newCase();
    const responseRisk = await newCase();
    await backdate(responseRisk.workItemId, 50);
    const responseBreached = await newCase();
    await backdate(responseBreached.workItemId, 70);
    // Respondida tarde e com a resolução em risco: o pior em aberto é o risco.
    const resolutionRisk = await newCase();
    await backdate(resolutionRisk.workItemId, 200);
    await moveTo(resolutionRisk.workItemId, "Diagnóstico");
    const resolutionBreached = await newCase();
    await backdate(resolutionBreached.workItemId, 300);
    await moveTo(resolutionBreached.workItemId, "Diagnóstico");
    const closedLate = await newCase();
    await backdate(closedLate.workItemId, 300);
    await moveTo(closedLate.workItemId, "Resolvida");
    // Só com prazo de resolução (sem resposta) e em risco: entra no filtro (prazos vazios não a tiram).
    const onlyResolution = await newPolicy({ targets: [{ priority: "NORMAL", resolutionMinutes: 100 }] });
    await prisma().slaPolicy.update({ where: { id: onlyResolution.id }, data: {} });
    const noResponseTarget = await newCase();
    await prisma().serviceCase.update({ where: { workItemId: noResponseTarget.workItemId }, data: { slaPolicyId: onlyResolution.id } });
    await backdate(noResponseTarget.workItemId, 80);
    const noSla = await newCase();
    await prisma().serviceCase.update({ where: { workItemId: noSla.workItemId }, data: { slaPolicyId: null, responseDueAt: null, responseRiskAt: null, resolutionDueAt: null, resolutionRiskAt: null } });
    // Respondida a tempo, já depois do momento de risco da resposta: não está em risco.
    const answeredInRisk = await newCase();
    await moveTo(answeredInRisk.workItemId, "Diagnóstico");
    await backdate(answeredInRisk.workItemId, 50);

    const state = async (id: string) => {
      const s = (await getCase(id)).sla!;
      return [s.response.state, s.resolution.state, s.open];
    };
    expect(await state(onTrack.workItemId)).toEqual(["ON_TRACK", "ON_TRACK", "ON_TRACK"]);
    expect(await state(responseRisk.workItemId)).toEqual(["AT_RISK", "ON_TRACK", "AT_RISK"]);
    expect(await state(responseBreached.workItemId)).toEqual(["BREACHED", "ON_TRACK", "BREACHED"]);
    expect(await state(resolutionRisk.workItemId)).toEqual(["MISSED", "AT_RISK", "AT_RISK"]);
    expect(await state(resolutionBreached.workItemId)).toEqual(["MISSED", "BREACHED", "BREACHED"]);
    expect(await state(closedLate.workItemId)).toEqual(["MISSED", "MISSED", null]);
    expect(await state(noResponseTarget.workItemId)).toEqual(["NONE", "AT_RISK", "AT_RISK"]);
    expect(await state(noSla.workItemId)).toEqual(["NONE", "NONE", null]);
    expect(await state(answeredInRisk.workItemId)).toEqual(["MET", "ON_TRACK", "ON_TRACK"]);

    expect(await list({ sla: "AT_RISK" })).toEqual([responseRisk.workItemId, resolutionRisk.workItemId, noResponseTarget.workItemId].sort());
    expect(await list({ sla: "BREACHED" })).toEqual([responseBreached.workItemId, resolutionBreached.workItemId].sort());
    await api().get("/service-cases").query({ sla: "LATE" }).set("Authorization", comercial).expect(400);
    // A lista também traz o bloco.
    const rows = (await api().get("/service-cases").query({ sla: "BREACHED" }).set("Authorization", comercial).expect(200)).body.items as CaseView[];
    expect(rows.map((r) => r.sla!.open)).toEqual(["BREACHED", "BREACHED"]);
    expect(Object.keys(rows[0])).not.toContain("responseDueAt");
  });

  it("gatilhos «SLA em risco» e «SLA falhado»: de 5 em 5 minutos, uma vez por prazo, rearmados pela prioridade; regra do sistema", async () => {
    await newPolicy({ isDefault: true });
    const system = await prisma().automationRule.findUniqueOrThrow({ where: { systemKey: "sla.resolution_breached" } });
    expect(system).toMatchObject({ entityType: "WORK_ITEM", trigger: "SLA_BREACHED", triggerConfig: { measure: "resolution" }, active: true, action: "CREATE_WORK_ITEM" });
    const rule = (body: Record<string, unknown>) =>
      api().post("/automation-rules").set("Authorization", admin).send({ name: "Avisar", entityType: "WORK_ITEM", conditions: [], action: "CREATE_WORK_ITEM", actionConfig: { typeId: "TAREFA", title: "Responder: {titulo}", assignee: { mode: "OWNER" } }, ...body });
    await rule({ trigger: "SLA_AT_RISK", triggerConfig: {} }).expect(400);
    await rule({ trigger: "SLA_AT_RISK", triggerConfig: { measure: "both" } }).expect(400);
    await rule({ entityType: "DEAL", trigger: "SLA_AT_RISK", triggerConfig: { measure: "response" } }).expect(400);
    await rule({ trigger: "SLA_AT_RISK", triggerConfig: { measure: "response" } }).expect(201);
    const catalog = (await api().get("/automation-rules/catalog").set("Authorization", admin).expect(200)).body;
    const triggers = catalog.entities.find((x: { id: string }) => x.id === "WORK_ITEM").triggers.map((t: { id: string }) => t.id);
    expect(triggers).toEqual(expect.arrayContaining(["SLA_AT_RISK", "SLA_BREACHED"]));

    const tasks = (title: string) => prisma().workItem.findMany({ where: { title: { startsWith: title } }, orderBy: { createdAt: "asc" } });
    const automations = app.get(AutomationsService);
    const atRisk = await newCase({ title: "Impressora da receção" });
    await backdate(atRisk.workItemId, 50);
    const breached = await newCase({ title: "Copiadora do 2.º andar" });
    await backdate(breached.workItemId, 300);
    await moveTo(breached.workItemId, "Diagnóstico");
    const old = await newCase({ title: "Plotter antigo" });
    await backdate(old.workItemId, 8 * 24 * 60 + 300);
    await moveTo(old.workItemId, "Diagnóstico");
    // Fechada depois do prazo: já não dispara.
    const closedLate = await newCase({ title: "Scanner" });
    await backdate(closedLate.workItemId, 300);
    await moveTo(closedLate.workItemId, "Resolvida");
    // Regra só para o passo «Diagnóstico»: a resolução em risco noutro passo não conta.
    await rule({ trigger: "SLA_AT_RISK", triggerConfig: { measure: "resolution" }, stepId: (await steps())["Diagnóstico"], actionConfig: { typeId: "TAREFA", title: "Resolver: {titulo}", assignee: { mode: "OWNER" } } }).expect(201);
    const inDiagnosis = await newCase({ title: "Monitor" });
    await backdate(inDiagnosis.workItemId, 200);
    await moveTo(inDiagnosis.workItemId, "Diagnóstico");
    const received = await newCase({ title: "Teclado" });
    await backdate(received.workItemId, 200);

    // A passagem de hora a hora não os corre.
    await automations.runScheduled("hourly");
    expect(await tasks("Responder:")).toHaveLength(0);
    expect(await tasks("SLA falhado:")).toHaveLength(0);

    await automations.runScheduled("frequent");
    expect((await tasks("Responder:")).map((t) => [t.title, t.assigneeId])).toEqual([["Responder: Impressora da receção", tecnicoId]]);
    // A regra do sistema: tarefa urgente para o responsável, só para o prazo da última semana.
    expect((await tasks("SLA falhado:")).map((t) => [t.title, t.priority, t.assigneeId])).toEqual([["SLA falhado: Copiadora do 2.º andar", "URGENTE", tecnicoId]]);
    expect((await tasks("Resolver:")).map((t) => t.title)).toEqual(["Resolver: Monitor"]);

    // Uma vez por prazo; mudar a prioridade (outro prazo) volta a armar.
    await automations.runScheduled("frequent");
    expect(await tasks("Responder:")).toHaveLength(1);
    await api().patch(`/tasks/${atRisk.workItemId}`).set("Authorization", tecnico).send({ priority: "URGENTE" }).expect(200);
    // Urgente: resposta em 15 min, já passou (não está em risco); volta a normal com outro momento.
    await automations.runScheduled("frequent");
    expect(await tasks("Responder:")).toHaveLength(1);
    await prisma().serviceCase.update({ where: { workItemId: atRisk.workItemId }, data: { createdAt: new Date(Date.now() - 52 * 60_000) } });
    await api().patch(`/tasks/${atRisk.workItemId}`).set("Authorization", tecnico).send({ priority: "NORMAL" }).expect(200);
    await automations.runScheduled("frequent");
    expect(await tasks("Responder:")).toHaveLength(2);

    // Respondida: o «em risco» da resposta já não dispara.
    const answered = await newCase({ title: "Fax" });
    await backdate(answered.workItemId, 50);
    await moveTo(answered.workItemId, "Diagnóstico");
    await automations.runScheduled("frequent");
    expect(await tasks("Responder:")).toHaveLength(2);

    // Pela tarefa agendada (de 5 em 5 minutos, da extensão «sla»).
    const viaJob = await newCase({ title: "Tablet" });
    await backdate(viaJob.workItemId, 50);
    const run = (await api().post("/jobs/automations.sla/run").set("Authorization", admin).expect(200)).body.run;
    expect(run.status).toBe("SUCCESS");
    expect((await tasks("Responder:")).map((t) => t.title)).toContain("Responder: Tablet");
  });

  it("indicadores: respondidas e fechadas no período dentro e fora do prazo; em risco e falhadas agora", async () => {
    await newPolicy({ isDefault: true });
    const onTime = await newCase();
    await moveTo(onTime.workItemId, "Resolvida");
    const late = await newCase();
    await backdate(late.workItemId, 300);
    await moveTo(late.workItemId, "Diagnóstico");
    const risk = await newCase();
    await backdate(risk.workItemId, 50);
    const otherUser = await createUser(prisma(), "BACKOFFICE", "Bia Backoffice");
    const theirs = await newCase({ assigneeId: otherUser.id });
    await backdate(theirs.workItemId, 70);
    await newCase();
    // Respondida mesmo no prazo: cumpriu.
    const onTheDot = await newCase();
    await backdate(onTheDot.workItemId, 60);
    const dot = await prisma().serviceCase.findUniqueOrThrow({ where: { workItemId: onTheDot.workItemId } });
    await prisma().serviceCase.update({ where: { workItemId: onTheDot.workItemId }, data: { respondedAt: dot.responseDueAt } });

    const indicators = async (query: Record<string, string> = {}) => (await api().get("/service-cases/indicators").query(query).set("Authorization", comercial).expect(200)).body.sla;
    expect(await indicators()).toEqual({
      response: { met: 2, missed: 1, percent: 66.7 },
      resolution: { met: 1, missed: 0, percent: 100 },
      openAtRisk: 1,
      openBreached: 2,
    });
    expect(await indicators({ assigneeId: otherUser.id })).toEqual({
      response: { met: 0, missed: 0, percent: null },
      resolution: { met: 0, missed: 0, percent: null },
      openAtRisk: 0,
      openBreached: 1,
    });
    // Fora do período: nada respondido nem fechado.
    const lastYear = { from: "2020-01-01T00:00:00.000Z", to: "2020-02-01T00:00:00.000Z" };
    expect(await indicators(lastYear)).toMatchObject({ response: { met: 0, missed: 0 }, resolution: { met: 0, missed: 0 }, openBreached: 2 });
  });

  it("módulo desligado: sem API das políticas, sem SLA nas assistências novas nem nas fichas, sem gatilhos", async () => {
    const p = await newPolicy({ isDefault: true });
    const before = await newCase();
    await backdate(before.workItemId, 70);
    await api().post("/automation-rules").set("Authorization", admin).send({ name: "R", entityType: "WORK_ITEM", trigger: "SLA_BREACHED", triggerConfig: { measure: "response" }, conditions: [], action: "CREATE_WORK_ITEM", actionConfig: { typeId: "TAREFA", title: "Atrasada: {titulo}", assignee: { mode: "OWNER" } } }).expect(201);

    await api().patch("/modules/sla").set("Authorization", admin).send({ enabled: false }).expect(200);
    await api().get("/sla/policies").set("Authorization", admin).expect(404);
    await api().get(`/sla/policies/${p.id}`).set("Authorization", admin).expect(404);
    const after = await newCase();
    expect(after.sla).toBeNull();
    expect((await prisma().serviceCase.findUniqueOrThrow({ where: { workItemId: after.workItemId } })).slaPolicyId).toBeNull();
    expect((await getCase(before.workItemId)).sla).toBeNull();
    // O filtro é ignorado; os indicadores não têm o bloco.
    expect(await list({ sla: "BREACHED" })).toEqual([before.workItemId, after.workItemId].sort());
    expect((await api().get("/service-cases/indicators").set("Authorization", comercial).expect(200)).body.sla).toBeNull();
    // Sem gatilhos: nem no catálogo, nem numa regra nova, nem a correr.
    const catalog = (await api().get("/automation-rules/catalog").set("Authorization", admin).expect(200)).body;
    expect(catalog.entities.find((x: { id: string }) => x.id === "WORK_ITEM").triggers.map((t: { id: string }) => t.id)).not.toContain("SLA_BREACHED");
    await api().post("/automation-rules").set("Authorization", admin).send({ name: "R2", entityType: "WORK_ITEM", trigger: "SLA_BREACHED", triggerConfig: { measure: "response" }, conditions: [], action: "ASSIGN", actionConfig: { userId: tecnicoId } }).expect(400);
    await app.get(AutomationsService).runScheduled("frequent");
    expect(await prisma().workItem.count({ where: { title: { startsWith: "Atrasada:" } } })).toBe(0);
    // A política do contrato também não.
    const c = await company();
    await api().post("/contracts").set("Authorization", comercial).send({ companyId: c.id, title: "Sede", startDate: today(), slaPolicyId: p.id }).expect(400);
    // Mudar a prioridade não calcula nada.
    await api().patch(`/tasks/${after.workItemId}`).set("Authorization", tecnico).send({ priority: "URGENTE" }).expect(200);
    expect((await prisma().serviceCase.findUniqueOrThrow({ where: { workItemId: after.workItemId } })).responseDueAt).toBeNull();

    // Ligado outra vez: a que nasceu sem SLA continua sem; a outra volta a mostrar o seu.
    await api().patch("/modules/sla").set("Authorization", admin).send({ enabled: true }).expect(200);
    expect((await getCase(after.workItemId)).sla!.policy).toBeNull();
    expect((await getCase(before.workItemId)).sla!.response.state).toBe("BREACHED");
    await app.get(AutomationsService).runScheduled("frequent");
    expect(await prisma().workItem.count({ where: { title: { startsWith: "Atrasada:" } } })).toBe(1);
  });
});
