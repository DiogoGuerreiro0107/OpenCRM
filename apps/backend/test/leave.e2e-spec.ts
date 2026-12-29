import { INestApplication } from "@nestjs/common";
import { Role } from "@prisma/client";
import * as request from "supertest";
import { bearerFor, createTestApp, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { lisbonDay } from "../src/field-rules/field-rules";

// Fase 10d1 (docs/plano-fase-10-modulos-adicionais.md): férias e ausências — pedidos, aprovação e saldos.
describe("Férias e ausências (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);

  /**
   * Ana (Administradora) ← Bruno ← Carla ← Duarte (Leitura apenas); Eva (Backoffice: gestão das férias, sem
   * responsável); Filipe (Comercial, sem responsável: os pedidos dele vão para a Administradora).
   */
  let p: Record<"ana" | "bruno" | "carla" | "duarte" | "eva" | "filipe", { id: string; auth: string }>;
  let types: { ferias: string; doenca: string; formacao: string };

  const person = async (name: string, role: Role, managerId: string | null = null) => {
    const u = await prisma().user.create({ data: { email: `${name.toLowerCase()}@e2e.test`, name, role, passwordHash: "x", managerId } });
    return { id: u.id, auth: await bearerFor(app, u) };
  };

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await prisma().moduleSetting.deleteMany();
    await prisma().moduleSetting.create({ data: { moduleId: "ferias", enabled: true } });
    await app.get(ModulesService).reload();
    const ana = await person("Ana", "ADMINISTRADOR");
    const bruno = await person("Bruno", "COMERCIAL", ana.id);
    const carla = await person("Carla", "TECNICO", bruno.id);
    const duarte = await person("Duarte", "LEITURA_APENAS", carla.id);
    p = { ana, bruno, carla, duarte, eva: await person("Eva", "BACKOFFICE"), filipe: await person("Filipe", "COMERCIAL") };
    const t = (name: string, data: Record<string, unknown>) => prisma().leaveType.create({ data: { name, ...data } });
    types = {
      ferias: (await t("Férias", { unit: "WORKING_DAYS", requiresApproval: true, deductsBalance: true })).id,
      doenca: (await t("Doença", { unit: "CALENDAR_DAYS", requiresApproval: false, sensitive: true })).id,
      formacao: (await t("Formação", { unit: "WORKING_DAYS", requiresApproval: true })).id,
    };
  });

  afterAll(async () => {
    await prisma().moduleSetting.deleteMany();
    await app.close();
  });

  // 2031-03-03 é segunda-feira; a Páscoa de 2031 é a 13 de abril.
  const ask = (who: { auth: string }, body: Record<string, unknown>) => api().post("/leave/requests").set("Authorization", who.auth).send({ typeId: types.ferias, ...body });
  const grant = (entries: Array<[{ id: string }, number]>, year = 2031) =>
    api().post("/leave/balances/grant").set("Authorization", p.eva.auth).send({ year, entries: entries.map(([u, days]) => ({ userId: u.id, days })) });
  const mine = async (who: { auth: string }, year = 2031) => (await api().get(`/leave/balances?year=${year}`).set("Authorization", who.auth).expect(200)).body.rows[0];
  const ledger = (userId: string) => prisma().leaveLedgerEntry.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });
  const notes = (who: { id: string }) => prisma().notification.findMany({ where: { userId: who.id }, orderBy: { createdAt: "asc" } });

  it("com o módulo desligado, nada responde (404)", async () => {
    await prisma().moduleSetting.update({ where: { moduleId: "ferias" }, data: { enabled: false } });
    await app.get(ModulesService).reload();
    await api().get("/leave/requests").set("Authorization", p.carla.auth).expect(404);
    await ask(p.carla, { startDate: "2031-03-03", endDate: "2031-03-03" }).expect(404);
    await api().get("/leave/types").set("Authorization", p.ana.auth).expect(404);
    await api().get("/custom-fields?entityType=LEAVE_REQUEST").set("Authorization", p.ana.auth).expect(404);
  });

  it("feriados e saldos: os nacionais uma vez, o direito uma vez por ano, os acertos com nota", async () => {
    await api().post("/leave/holidays/national").set("Authorization", p.carla.auth).send({ year: 2031 }).expect(403);
    const first = (await api().post("/leave/holidays/national").set("Authorization", p.eva.auth).send({ year: 2031 }).expect(200)).body;
    expect([first.added, first.skipped]).toEqual([13, 0]);
    expect(first.holidays.find((h: { name: string }) => h.name === "Sexta-feira Santa").date).toBe("2031-04-11");
    expect((await api().post("/leave/holidays/national").set("Authorization", p.eva.auth).send({ year: 2031 }).expect(200)).body).toMatchObject({ added: 0, skipped: 13 });
    const muni = (await api().post("/leave/holidays").set("Authorization", p.eva.auth).send({ date: "2031-06-13", name: "Santo António" }).expect(201)).body;
    expect((await api().post("/leave/holidays").set("Authorization", p.eva.auth).send({ date: "2031-06-13", name: "Outro" }).expect(409)).body.message).toBe("Já há um feriado nesse dia");
    await api().post("/leave/holidays").set("Authorization", p.eva.auth).send({ date: "2031-02-30", name: "Nunca" }).expect(400);
    expect((await api().get("/leave/holidays?year=2031").set("Authorization", p.duarte.auth).expect(200)).body).toHaveLength(14);

    // Semana da Páscoa: 7 a 11 de abril tem a Sexta-feira Santa; 9 a 13 de junho tem o Dia de Portugal (10), o Corpo de
    // Deus (12) e o Santo António (13).
    const preview = async (start: string, end: string, extra = "") =>
      (await api().get(`/leave/preview?typeId=${types.ferias}&startDate=${start}&endDate=${end}${extra}`).set("Authorization", p.carla.auth).expect(200)).body;
    expect((await preview("2031-04-07", "2031-04-11")).days).toBe(4);
    expect((await preview("2031-06-09", "2031-06-13")).days).toBe(2);
    expect((await preview("2031-03-03", "2031-03-07", "&startHalf=true&endHalf=true")).days).toBe(4);
    await api().delete(`/leave/holidays/${muni.id}`).set("Authorization", p.eva.auth).expect(204);
    await api().delete(`/leave/holidays/${muni.id}`).set("Authorization", p.eva.auth).expect(404);
    expect((await preview("2031-06-09", "2031-06-13")).days).toBe(3);

    // O direito do ano: uma vez por pessoa (quem já o tem vem na resposta).
    await grant([[p.carla, 22]]).expect(200);
    expect((await grant([[p.carla, 22], [p.duarte, 11.5]]).expect(200)).body).toEqual({ granted: 1, skipped: [{ id: p.carla.id, name: "Carla" }] });
    expect((await grant([[p.duarte, 1.3]]).expect(400)).body.message).toBe("Os dias têm de ser inteiros ou meios dias (0,5)");
    await api().post("/leave/balances/grant").set("Authorization", p.bruno.auth).send({ year: 2031, entries: [{ userId: p.bruno.id, days: 30 }] }).expect(403);
    const adjust = (body: Record<string, unknown>) => api().post("/leave/balances/adjust").set("Authorization", p.eva.auth).send({ userId: p.carla.id, year: 2031, ...body });
    await adjust({ days: 2 }).expect(400);
    expect((await adjust({ days: 0, note: "nada" }).expect(400)).body.message).toBe("O acerto não pode ser de 0 dias");
    expect((await adjust({ days: -1.5, note: "Dias de 2030 gozados a mais" }).expect(200)).body).toEqual({ balance: 20.5, pending: 0, available: 20.5 });
    expect(await mine(p.carla)).toMatchObject({ granted: 22, adjusted: -1.5, used: 0, pending: 0, balance: 20.5, available: 20.5 });
    expect(await mine(p.duarte)).toMatchObject({ granted: 11.5, balance: 11.5 });
    expect(await mine(p.filipe)).toMatchObject({ granted: null, balance: 0 });
    const entries = (await api().get(`/leave/ledger?userId=${p.carla.id}&year=2031`).set("Authorization", p.bruno.auth).expect(200)).body;
    expect(entries.map((e: { kind: string; days: number; note: string | null }) => [e.kind, e.days, e.note])).toEqual([["GRANT", 22, null], ["ADJUST", -1.5, "Dias de 2030 gozados a mais"]]);
    await api().get(`/leave/ledger?userId=${p.carla.id}&year=2031`).set("Authorization", p.duarte.auth).expect(404);
  });

  it("pedir: os dias, as recusas, o saldo com os pendentes, os pedidos ao mesmo tempo e o tipo sem aprovação", async () => {
    await grant([[p.carla, 22], [p.filipe, 3]]).expect(200);
    const req = (await ask(p.carla, { startDate: "2031-03-03", endDate: "2031-03-07", startHalf: true, note: "Viagem" }).expect(201)).body;
    expect(req).toMatchObject({ status: "PENDING", days: 4.5, startDate: "2031-03-03", endDate: "2031-03-07", user: { id: p.carla.id }, createdBy: { id: p.carla.id }, canCancel: true, canDecide: false });
    expect(await mine(p.carla)).toMatchObject({ balance: 22, pending: 4.5, available: 17.5 });
    expect((await notes(p.bruno)).map((n) => [n.type, n.title, n.body, n.link])).toEqual([
      ["LEAVE_REQUESTED", "Pedido de ausência: Carla", "Férias — 03/03/2031 a 07/03/2031 (4,5 dias)", `/ferias?abrir=${req.id}`],
    ]);

    expect((await ask(p.carla, { startDate: "2031-03-07", endDate: "2031-03-10" }).expect(409)).body.message).toBe("Já há um pedido de 03/03/2031 a 07/03/2031 que se sobrepõe a este");
    expect((await ask(p.carla, { startDate: "2031-03-08", endDate: "2031-03-09" }).expect(400)).body.message).toBe("Nesse período não há dias úteis");
    expect((await ask(p.carla, { startDate: "2031-12-30", endDate: "2032-01-02" }).expect(400)).body.message).toBe("Um pedido não atravessa o ano: faz um pedido para cada ano");
    expect((await ask(p.carla, { startDate: "2031-03-12", endDate: "2031-03-11" }).expect(400)).body.message).toBe("O último dia não pode ser antes do primeiro");
    expect((await ask(p.carla, { startDate: "2031-03-12", endDate: "2031-03-12", startHalf: true, endHalf: true }).expect(400)).body.message).toBe("Num só dia, escolhe a manhã ou a tarde (não as duas)");
    expect((await ask(p.carla, { startDate: "2031-03-12", endDate: "2031-03-12", userId: p.duarte.id }).expect(403)).body.message).toBe("Só a gestão das férias regista ausências de outra pessoa");
    await prisma().leaveType.update({ where: { id: types.formacao }, data: { active: false } });
    expect((await ask(p.carla, { typeId: types.formacao, startDate: "2031-03-12", endDate: "2031-03-12" }).expect(400)).body.message).toBe("O tipo «Formação» está desativado");
    // O que não desconta não precisa de saldo.
    await ask(p.duarte, { typeId: types.doenca, startDate: "2031-03-08", endDate: "2031-03-09" }).expect(201);

    // Sem dias que cheguem; dois pedidos ao mesmo tempo com saldo para um: um só passa.
    expect((await ask(p.filipe, { startDate: "2031-03-03", endDate: "2031-03-07" }).expect(400)).body.message).toBe("Não há dias suficientes em 2031: disponíveis 3 dias, pedidos 5 dias");
    const both = await Promise.all([ask(p.filipe, { startDate: "2031-03-03", endDate: "2031-03-04" }), ask(p.filipe, { startDate: "2031-03-10", endDate: "2031-03-11" })]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(await mine(p.filipe)).toMatchObject({ pending: 2, available: 1 });
    // O Filipe não tem responsável: avisa a Administradora.
    expect((await notes(p.ana)).map((n) => n.title)).toEqual(["Pedido de ausência: Filipe"]);

    // Sem aprovação (doença): fica aprovado logo, não desconta, e o responsável sabe só que é uma ausência.
    const sick = (await ask(p.carla, { typeId: types.doenca, startDate: "2031-05-03", endDate: "2031-05-05", note: "Gripe" }).expect(201)).body;
    expect(sick).toMatchObject({ status: "APPROVED", days: 3, decidedBy: null });
    expect(await ledger(p.carla.id)).toHaveLength(1);
    expect((await notes(p.bruno)).map((n) => [n.title, n.body])[1]).toEqual(["Ausência registada: Carla", "Ausência — 03/05/2031 a 05/05/2031 (3 dias)"]);
  });

  it("decidir: quem está acima e o Administrador; o próprio e os outros não; o saldo outra vez; os movimentos", async () => {
    await grant([[p.carla, 22], [p.duarte, 22], [p.filipe, 3]]).expect(200);
    const c = (await ask(p.carla, { startDate: "2031-03-03", endDate: "2031-03-07" }).expect(201)).body;
    const approve = (who: { auth: string }, id: string, note?: string) => api().post(`/leave/requests/${id}/approve`).set("Authorization", who.auth).send(note ? { note } : {});
    const reject = (who: { auth: string }, id: string, note?: string) => api().post(`/leave/requests/${id}/reject`).set("Authorization", who.auth).send(note ? { note } : {});

    await approve(p.duarte, c.id).expect(404); // não vê a responsável
    await approve(p.filipe, c.id).expect(404);
    expect((await approve(p.eva, c.id).expect(403)).body.message).toBe("Só quem está acima de Carla na hierarquia (ou o Administrador) decide este pedido");
    expect((await approve(p.carla, c.id).expect(403)).body.message).toBe("Não podes decidir o teu próprio pedido");
    expect((await reject(p.bruno, c.id).expect(400)).body.message).toBe("Indica o motivo da recusa");
    expect((await api().get("/leave/requests/to-decide").set("Authorization", p.bruno.auth).expect(200)).body.map((r: { id: string }) => r.id)).toEqual([c.id]);
    expect((await api().get("/leave/requests/to-decide").set("Authorization", p.eva.auth).expect(200)).body).toEqual([]);

    const ok = (await approve(p.bruno, c.id, "Boas férias").expect(200)).body;
    expect(ok).toMatchObject({ status: "APPROVED", decidedBy: { id: p.bruno.id }, decisionNote: "Boas férias", canDecide: false });
    expect((await approve(p.bruno, c.id).expect(400)).body.message).toBe("Este pedido já não está pendente");
    expect((await ledger(p.carla.id)).map((e) => [e.kind, Number(e.days)])).toEqual([["GRANT", 22], ["USE", -5]]);
    expect(await mine(p.carla)).toMatchObject({ used: 5, pending: 0, balance: 17, available: 17 });
    expect((await notes(p.carla)).map((n) => [n.type, n.title, n.body])).toEqual([["LEAVE_DECIDED", "Pedido de ausência aprovado", "Férias — 03/03/2031 a 07/03/2031, aprovado por Bruno: Boas férias"]]);

    // Dois níveis acima também decide.
    const d = (await ask(p.duarte, { startDate: "2031-03-10", endDate: "2031-03-10" }).expect(201)).body;
    await approve(p.ana, d.id).expect(200);

    // O saldo volta a ser visto ao aprovar (um acerto pelo meio).
    const f = (await ask(p.filipe, { startDate: "2031-03-03", endDate: "2031-03-04" }).expect(201)).body;
    await api().post("/leave/balances/adjust").set("Authorization", p.eva.auth).send({ userId: p.filipe.id, year: 2031, days: -2, note: "Correção" }).expect(200);
    expect((await approve(p.ana, f.id).expect(400)).body.message).toBe("Não há dias suficientes em 2031: disponíveis 1 dia, pedidos 2 dias");
    const no = (await reject(p.ana, f.id, "Sem dias").expect(200)).body;
    expect(no).toMatchObject({ status: "REJECTED", decisionNote: "Sem dias" });
    expect((await ledger(p.filipe.id)).map((e) => e.kind)).toEqual(["GRANT", "ADJUST"]);

    // Com a política a permitir saldo negativo, passa.
    await api().put("/leave/policy").set("Authorization", p.eva.auth).send({ annualDays: 22, allowNegative: true }).expect(200);
    const g = (await ask(p.filipe, { startDate: "2031-03-10", endDate: "2031-03-14" }).expect(201)).body;
    await approve(p.ana, g.id).expect(200);
    expect(await mine(p.filipe)).toMatchObject({ balance: -4 });

    // Quem não tem ninguém que decida (a única Administradora, sem responsável): fica logo aprovado.
    expect((await ask(p.ana, { startDate: "2031-03-17", endDate: "2031-03-17" }).expect(201)).body).toMatchObject({ status: "APPROVED", decidedBy: null });
    // Com outra Administradora ativa, já fica pendente (e só ela decide).
    const zoe = await person("Zoe", "ADMINISTRADOR");
    const a2 = (await ask(p.ana, { startDate: "2031-03-18", endDate: "2031-03-18" }).expect(201)).body;
    expect(a2.status).toBe("PENDING");
    await approve(zoe, a2.id).expect(200);
  });

  it("cancelar: o próprio antes de começar, a gestão a qualquer altura; a devolução dos dias", async () => {
    await grant([[p.carla, 22]]).expect(200);
    const cancel = (who: { auth: string }, id: string) => api().post(`/leave/requests/${id}/cancel`).set("Authorization", who.auth).send({});
    const pending = (await ask(p.carla, { startDate: "2031-03-03", endDate: "2031-03-04" }).expect(201)).body;
    await cancel(p.filipe, pending.id).expect(404);
    expect((await cancel(p.bruno, pending.id).expect(403)).body.message).toBe("Só quem pediu ou a gestão das férias cancela um pedido");
    expect((await cancel(p.carla, pending.id).expect(200)).body).toMatchObject({ status: "CANCELLED", cancelledBy: { id: p.carla.id }, canCancel: false });
    expect((await cancel(p.carla, pending.id).expect(400)).body.message).toBe("Este pedido já está fechado");

    const later = (await ask(p.carla, { startDate: "2031-04-01", endDate: "2031-04-03" }).expect(201)).body;
    await api().post(`/leave/requests/${later.id}/approve`).set("Authorization", p.bruno.auth).send({}).expect(200);
    await cancel(p.carla, later.id).expect(200);
    expect((await ledger(p.carla.id)).map((e) => [e.kind, Number(e.days)])).toEqual([["GRANT", 22], ["USE", -3], ["RETURN", 3]]);
    expect(await mine(p.carla)).toMatchObject({ used: 0, balance: 22 });
    expect((await notes(p.bruno)).map((n) => n.title)).toContain("Ausência cancelada: Carla");

    // Já começou (hoje): só a gestão cancela, e a pessoa é avisada.
    const today = lisbonDay(new Date());
    const started = (await ask(p.carla, { typeId: types.doenca, startDate: today, endDate: today }).expect(201)).body;
    expect((await cancel(p.carla, started.id).expect(403)).body.message).toBe("A ausência já começou: só a gestão das férias a cancela");
    await cancel(p.eva, started.id).expect(200);
    expect((await notes(p.carla)).map((n) => [n.title, n.body]).pop()).toEqual(["Pedido de ausência cancelado", `Doença — ${today.split("-").reverse().join("/")}, cancelado por Eva`]);
  });

  it("quem vê: o próprio, a equipa (sem o tipo reservado), a gestão; o 404; registar em nome de outra pessoa", async () => {
    await grant([[p.carla, 22], [p.duarte, 22]]).expect(200);
    const sick = (await ask(p.carla, { typeId: types.doenca, startDate: "2031-05-03", endDate: "2031-05-04", note: "Gripe" }).expect(201)).body;
    const get = (who: { auth: string }) => api().get(`/leave/requests/${sick.id}`).set("Authorization", who.auth);
    expect((await get(p.carla).expect(200)).body).toMatchObject({ type: { name: "Doença" }, note: "Gripe" });
    expect((await get(p.bruno).expect(200)).body).toMatchObject({ type: null, note: null, days: 2 });
    expect((await get(p.ana).expect(200)).body).toMatchObject({ type: { name: "Doença" }, note: "Gripe" });
    expect((await get(p.eva).expect(200)).body).toMatchObject({ type: { name: "Doença" } });
    await get(p.duarte).expect(404);
    await get(p.filipe).expect(404);

    // A gestão regista em nome de outra pessoa: fica aprovado, desconta, e a pessoa é avisada.
    const forDuarte = (await ask(p.eva, { userId: p.duarte.id, startDate: "2031-03-03", endDate: "2031-03-04" }).expect(201)).body;
    expect(forDuarte).toMatchObject({ status: "APPROVED", user: { id: p.duarte.id }, createdBy: { id: p.eva.id }, decidedBy: { id: p.eva.id } });
    expect((await notes(p.duarte)).map((n) => [n.type, n.title])).toEqual([["LEAVE_DECIDED", "Ausência registada em teu nome"]]);
    expect(await mine(p.duarte)).toMatchObject({ used: 2, balance: 20 });

    const list = async (who: { auth: string }, scope: string) => (await api().get(`/leave/requests?scope=${scope}&year=2031`).set("Authorization", who.auth).expect(200)).body.items.map((r: { user: { name: string } }) => r.user.name).sort();
    expect(await list(p.bruno, "team")).toEqual(["Carla", "Duarte"]);
    expect(await list(p.bruno, "mine")).toEqual([]);
    expect(await list(p.eva, "all")).toEqual(["Carla", "Duarte"]);
    expect((await api().get("/leave/requests?scope=all").set("Authorization", p.bruno.auth).expect(403)).body.message).toBe("Só a gestão das férias vê as ausências de todos");
    expect((await api().get(`/leave/requests?scope=team&userId=${p.carla.id}`).set("Authorization", p.duarte.auth).expect(200)).body.items).toEqual([]);
    const balances = async (who: { auth: string }, scope: string) => (await api().get(`/leave/balances?year=2031&scope=${scope}`).set("Authorization", who.auth).expect(200)).body.rows.map((r: { user: { name: string } }) => r.user.name);
    expect(await balances(p.bruno, "team")).toEqual(["Carla", "Duarte"]);
    expect(await balances(p.eva, "all")).toEqual(["Ana", "Bruno", "Carla", "Duarte", "Eva", "Filipe"]);
    await api().get("/leave/balances?scope=all").set("Authorization", p.carla.auth).expect(403);
  });

  it("campos personalizados e regras: escreve quem pediu (pendente) e a gestão; leem os que veem o pedido", async () => {
    const field = (await api().post("/custom-fields").set("Authorization", p.ana.auth).send({ entityType: "LEAVE_REQUEST", fieldLabel: "Substituto", fieldType: "TEXT" }).expect(201)).body;
    await grant([[p.carla, 22]]).expect(200);
    const req = (await ask(p.carla, { startDate: "2031-03-03", endDate: "2031-03-04" }).expect(201)).body;
    const put = (who: { auth: string }, value: string) =>
      api().post("/custom-fields/values").set("Authorization", who.auth).send({ entityType: "LEAVE_REQUEST", entityId: req.id, values: [{ customFieldId: field.id, value }] });
    await put(p.carla, "Bruno").expect(201);
    await put(p.filipe, "Eu").expect(404); // não vê o pedido
    await put(p.bruno, "Ana").expect(403); // vê (equipa), mas não escreve
    await api().post(`/leave/requests/${req.id}/approve`).set("Authorization", p.bruno.auth).send({}).expect(200);
    await put(p.carla, "Outro").expect(403); // já não está pendente
    await put(p.eva, "Ana").expect(201); // a gestão
    const values = (await api().get(`/custom-fields/values?entityType=LEAVE_REQUEST&entityId=${req.id}`).set("Authorization", p.bruno.auth).expect(200)).body;
    expect(values).toEqual([{ customFieldId: field.id, value: "Ana" }]);
    await api().get(`/custom-fields/values?entityType=LEAVE_REQUEST&entityId=${req.id}`).set("Authorization", p.duarte.auth).expect(404);
  });

  it("configuração: tipos, política; só a gestão escreve, todos leem", async () => {
    await api().post("/leave/types").set("Authorization", p.carla.auth).send({ name: "Luto", unit: "CALENDAR_DAYS", requiresApproval: false, deductsBalance: false, sensitive: false }).expect(403);
    const luto = (await api().post("/leave/types").set("Authorization", p.eva.auth).send({ name: "Luto", unit: "CALENDAR_DAYS", requiresApproval: false, deductsBalance: false, sensitive: false }).expect(201)).body;
    expect((await api().post("/leave/types").set("Authorization", p.eva.auth).send({ name: "Luto", unit: "WORKING_DAYS", requiresApproval: true, deductsBalance: false, sensitive: false }).expect(409)).body.message).toBe("Já existe um tipo de ausência com esse nome");
    expect((await api().patch(`/leave/types/${luto.id}`).set("Authorization", p.eva.auth).send({ active: false, color: "#000000" }).expect(200)).body).toMatchObject({ active: false, color: "#000000" });
    await api().patch(`/leave/types/${luto.id}`).set("Authorization", p.eva.auth).send({ color: "preto" }).expect(400);
    expect((await api().patch(`/leave/types/${luto.id}`).set("Authorization", p.eva.auth).send({ name: "Doença" }).expect(409)).body.message).toBe("Já existe um tipo de ausência com esse nome");
    // Pela ordem: os criados no teste ficaram com 0 (por nome); um tipo novo vai para o fim, mesmo que o nome venha antes.
    await api().post("/leave/types").set("Authorization", p.eva.auth).send({ name: "Acolhimento", unit: "WORKING_DAYS", requiresApproval: true, deductsBalance: false, sensitive: false }).expect(201);
    expect((await api().get("/leave/types").set("Authorization", p.duarte.auth).expect(200)).body.map((t: { name: string }) => t.name)).toEqual(["Doença", "Formação", "Férias", "Luto", "Acolhimento"]);
    expect((await api().get("/leave/policy").set("Authorization", p.duarte.auth).expect(200)).body).toEqual({ annualDays: 22, allowNegative: false, maxAbsentPerTeam: null, carryOverMaxDays: null, carryOverUntil: "04-30", firstYearDaysPerMonth: 2, firstYearMaxDays: 20 });
    await api().put("/leave/policy").set("Authorization", p.bruno.auth).send({ annualDays: 25, allowNegative: false }).expect(403);
    expect((await api().put("/leave/policy").set("Authorization", p.eva.auth).send({ annualDays: 24.5, allowNegative: false }).expect(200)).body).toEqual({ annualDays: 24.5, allowNegative: false, maxAbsentPerTeam: null, carryOverMaxDays: null, carryOverUntil: "04-30", firstYearDaysPerMonth: 2, firstYearMaxDays: 20 });
    await api().put("/leave/policy").set("Authorization", p.eva.auth).send({ annualDays: 24.3, allowNegative: false }).expect(400);
  });

  it("base de dados: os CHECK, os índices únicos e os movimentos que não se alteram", async () => {
    const base = { userId: p.carla.id, typeId: types.ferias, createdById: p.carla.id, days: 1 };
    const day = (s: string) => new Date(`${s}T00:00:00Z`);
    await expect(prisma().leaveRequest.create({ data: { ...base, startDate: day("2031-03-04"), endDate: day("2031-03-03") } })).rejects.toThrow(/LeaveRequest_datas_check/);
    await expect(prisma().leaveRequest.create({ data: { ...base, startDate: day("2031-12-31"), endDate: day("2032-01-01") } })).rejects.toThrow(/LeaveRequest_datas_check/);
    await expect(prisma().leaveRequest.create({ data: { ...base, days: 0, startDate: day("2031-03-03"), endDate: day("2031-03-03") } })).rejects.toThrow(/LeaveRequest_datas_check/);
    await expect(prisma().leaveRequest.create({ data: { ...base, startHalf: true, endHalf: true, startDate: day("2031-03-03"), endDate: day("2031-03-03") } })).rejects.toThrow(/LeaveRequest_datas_check/);
    const r = await prisma().leaveRequest.create({ data: { ...base, startDate: day("2031-03-03"), endDate: day("2031-03-03") } });

    const entry = (data: Record<string, unknown>) => prisma().leaveLedgerEntry.create({ data: { userId: p.carla.id, year: 2031, ...data } as never });
    const g = await entry({ kind: "GRANT", days: 22 });
    await expect(entry({ kind: "GRANT", days: 1 })).rejects.toThrow(/Unique constraint/);
    await expect(entry({ kind: "GRANT", days: -1, year: 2032 })).rejects.toThrow(/LeaveLedgerEntry_movimento_check/);
    await expect(entry({ kind: "ADJUST", days: 1 })).rejects.toThrow(/LeaveLedgerEntry_movimento_check/);
    await expect(entry({ kind: "USE", days: 1, requestId: r.id })).rejects.toThrow(/LeaveLedgerEntry_movimento_check/);
    await expect(entry({ kind: "USE", days: -1 })).rejects.toThrow(/LeaveLedgerEntry_movimento_check/);
    await entry({ kind: "USE", days: -1, requestId: r.id });
    await expect(entry({ kind: "USE", days: -1, requestId: r.id })).rejects.toThrow(/Unique constraint/);
    await expect(prisma().leaveLedgerEntry.update({ where: { id: g.id }, data: { days: 30 } })).rejects.toThrow(/não se alteram nem se apagam/);
    await expect(prisma().leaveLedgerEntry.delete({ where: { id: g.id } })).rejects.toThrow(/não se alteram nem se apagam/);
  });

  it("limites: exatamente o saldo, outro ano, os que não descontam, as pontas das sobreposições, os filtros", async () => {
    await grant([[p.carla, 5]]).expect(200);
    await grant([[p.carla, 3]], 2032).expect(200);
    // Pedir exatamente o disponível passa; aprovar também (o próprio pedido não conta como pendente).
    const all = (await ask(p.carla, { startDate: "2031-03-03", endDate: "2031-03-07" }).expect(201)).body;
    expect(await mine(p.carla)).toMatchObject({ pending: 5, available: 0 });
    await api().post(`/leave/requests/${all.id}/approve`).set("Authorization", p.bruno.auth).send({}).expect(200);
    // Os pendentes de outro ano e os dos tipos que não descontam não tiram ao disponível deste ano.
    await ask(p.carla, { startDate: "2032-03-01", endDate: "2032-03-02" }).expect(201);
    await ask(p.carla, { typeId: types.formacao, startDate: "2031-04-01", endDate: "2031-04-01" }).expect(201);
    expect(await mine(p.carla)).toMatchObject({ used: 5, pending: 0, balance: 0, available: 0 });
    expect(await mine(p.carla, 2032)).toMatchObject({ pending: 2, available: 1 });
    // Sobrepõe-se também quem acaba no primeiro dia de outro pedido.
    expect((await ask(p.carla, { typeId: types.formacao, startDate: "2031-02-27", endDate: "2031-03-03" }).expect(409)).body.message).toContain("se sobrepõe a este");
    // Um pedido cancelado já não ocupa as datas.
    await api().post(`/leave/requests/${all.id}/cancel`).set("Authorization", p.eva.auth).send({}).expect(200);
    await ask(p.carla, { typeId: types.formacao, startDate: "2031-03-03", endDate: "2031-03-03" }).expect(201);
    const items = async (q: string) =>
      (await api().get(`/leave/requests?scope=mine&${q}`).set("Authorization", p.carla.auth).expect(200)).body.items.map((r: { startDate: string; status: string }) => `${r.startDate} ${r.status}`);
    expect(await items("year=2031&status=CANCELLED")).toEqual(["2031-03-03 CANCELLED"]);
    expect(await items("year=2032")).toEqual(["2032-03-01 PENDING"]);
    expect(await items("year=2031")).toHaveLength(3);
    // Ao pedir, o saldo também ignora os pendentes de 2032 e os que não descontam: os 5 dias devolvidos chegam à justa.
    await ask(p.carla, { startDate: "2031-05-05", endDate: "2031-05-09" }).expect(201);
  });

  it("desativados não pedem e, nos saldos de todos, só aparecem com movimentos no ano; atribuições e acertos inválidos", async () => {
    await grant([[p.duarte, 22]]).expect(200);
    await prisma().user.updateMany({ where: { id: { in: [p.duarte.id, p.filipe.id] } }, data: { active: false } });
    expect((await ask(p.eva, { userId: p.filipe.id, startDate: "2031-03-03", endDate: "2031-03-03" }).expect(400)).body.message).toBe("Filipe está desativado");
    const names = (await api().get("/leave/balances?year=2031&scope=all").set("Authorization", p.eva.auth).expect(200)).body.rows.map((r: { user: { name: string } }) => r.user.name);
    expect(names).toEqual(["Ana", "Bruno", "Carla", "Duarte", "Eva"]);
    const twice = { year: 2032, entries: [{ userId: p.carla.id, days: 22 }, { userId: p.carla.id, days: 11 }] };
    expect((await api().post("/leave/balances/grant").set("Authorization", p.eva.auth).send(twice).expect(400)).body.message).toBe("A mesma pessoa aparece mais de uma vez");
    const third = { userId: p.carla.id, year: 2031, days: 0.3, note: "Terço" };
    expect((await api().post("/leave/balances/adjust").set("Authorization", p.eva.auth).send(third).expect(400)).body.message).toBe("Os dias têm de ser inteiros ou meios dias (0,5)");
  });

  it("a exportação do colaborador leva as férias", async () => {
    await grant([[p.carla, 22], [p.duarte, 22]]).expect(200);
    await ask(p.duarte, { startDate: "2031-03-05", endDate: "2031-03-06", note: "De outra pessoa" }).expect(201);
    await ask(p.carla, { startDate: "2031-03-03", endDate: "2031-03-04", note: "Praia" }).expect(201);
    const data = (await api().get(`/users/${p.carla.id}/personal-data`).set("Authorization", p.ana.auth).expect(200)).body.data ?? (await api().get(`/users/${p.carla.id}/personal-data`).set("Authorization", p.ana.auth)).body;
    expect(data.leave.requests).toEqual([expect.objectContaining({ status: "PENDING", note: "Praia", days: "2", type: { name: "Férias" } })]);
    expect(data.leave.ledger).toEqual([expect.objectContaining({ year: 2031, kind: "GRANT", days: "22" })]);
  });
});
