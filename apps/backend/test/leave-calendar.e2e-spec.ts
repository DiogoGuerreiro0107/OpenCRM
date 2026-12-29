import { INestApplication } from "@nestjs/common";
import { Role } from "@prisma/client";
import * as request from "supertest";
import { bearerFor, createTestApp, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";

// Fase 10d2 (docs/plano-fase-10-modulos-adicionais.md): férias — calendário da equipa, limite, agenda e mapa.
describe("Férias: calendário, limite, agenda e mapa (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);

  /**
   * Ana (Administradora) ← Bruno ← { Carla, Duarte (Leitura apenas), Gil }: a equipa do Bruno. Filipe responde à Ana
   * (é da equipa da Ana, com o Bruno). Eva (Backoffice) é a gestão das férias, sem responsável.
   */
  type Who = { id: string; auth: string };
  let p: Record<"ana" | "bruno" | "carla" | "duarte" | "gil" | "filipe" | "eva", Who>;
  let types: { ferias: string; doenca: string };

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
    p = {
      ana,
      bruno,
      carla: await person("Carla", "TECNICO", bruno.id),
      duarte: await person("Duarte", "LEITURA_APENAS", bruno.id),
      gil: await person("Gil", "COMERCIAL", bruno.id),
      filipe: await person("Filipe", "COMERCIAL", ana.id),
      eva: await person("Eva", "BACKOFFICE"),
    };
    types = {
      ferias: (await prisma().leaveType.create({ data: { name: "Férias", unit: "WORKING_DAYS", requiresApproval: true, deductsBalance: false } })).id,
      doenca: (await prisma().leaveType.create({ data: { name: "Doença", unit: "CALENDAR_DAYS", requiresApproval: false, sensitive: true } })).id,
    };
  });

  afterAll(async () => {
    await prisma().moduleSetting.deleteMany();
    await app.close();
  });

  // 2031-06-09 é segunda-feira; 14 e 15 são fim de semana.
  const ask = async (who: Who, startDate: string, endDate: string, extra: Record<string, unknown> = {}) =>
    (await api().post("/leave/requests").set("Authorization", who.auth).send({ typeId: types.ferias, startDate, endDate, ...extra }).expect(201)).body;
  const approve = (who: Who, id: string) => api().post(`/leave/requests/${id}/approve`).set("Authorization", who.auth).send({});
  const setLimit = (limit: number | null) =>
    api().put("/leave/policy").set("Authorization", p.eva.auth).send({ annualDays: 22, allowNegative: false, maxAbsentPerTeam: limit });
  const calendar = (who: Who, query: Record<string, string>) => api().get("/leave/calendar").query(query).set("Authorization", who.auth);
  const JUNE = { from: "2031-06-01", to: "2031-06-30" };

  it("a política: o limite é opcional, pelo menos 1, e só muda quando vem no pedido", async () => {
    expect((await api().get("/leave/policy").set("Authorization", p.carla.auth).expect(200)).body).toEqual({ annualDays: 22, allowNegative: false, maxAbsentPerTeam: null, carryOverMaxDays: null, carryOverUntil: "04-30", firstYearDaysPerMonth: 2, firstYearMaxDays: 20 });
    expect((await setLimit(0).expect(400)).body.message).toContain("O limite de ausências tem de ser pelo menos 1 (vazio = sem limite)");
    await setLimit(1.5).expect(400);
    expect((await setLimit(2).expect(200)).body.maxAbsentPerTeam).toBe(2);
    expect((await api().put("/leave/policy").set("Authorization", p.eva.auth).send({ annualDays: 20, allowNegative: true }).expect(200)).body).toEqual({ annualDays: 20, allowNegative: true, maxAbsentPerTeam: 2, carryOverMaxDays: null, carryOverUntil: "04-30", firstYearDaysPerMonth: 2, firstYearMaxDays: 20 });
    expect((await setLimit(null).expect(200)).body.maxAbsentPerTeam).toBeNull();
    await api().put("/leave/policy").set("Authorization", p.bruno.auth).send({ annualDays: 22, allowNegative: false, maxAbsentPerTeam: 3 }).expect(403);
    // A base de dados também recusa um limite abaixo de 1.
    await expect(prisma().leavePolicy.update({ where: { id: "default" }, data: { maxAbsentPerTeam: 0 } })).rejects.toThrow();
  });

  it("o limite ao aprovar: no limite passa, acima recusa; feriados, outras equipas, a doença e o que a gestão regista não contam", async () => {
    await setLimit(1).expect(200);
    const carla = await ask(p.carla, "2031-06-09", "2031-06-13");
    const duarte = await ask(p.duarte, "2031-06-13", "2031-06-16");
    const filipe = await ask(p.filipe, "2031-06-09", "2031-06-13");
    await approve(p.bruno, carla.id).expect(200);
    expect((await approve(p.bruno, duarte.id).expect(400)).body.message).toBe("A 13/06/2031 já está ausente Carla da mesma equipa: o limite é de 1 pessoa ausente ao mesmo tempo");
    expect((await prisma().leaveRequest.findUniqueOrThrow({ where: { id: duarte.id } })).status).toBe("PENDING");
    // O Filipe é de outra equipa (a da Ana): a Carla não conta para ele.
    await approve(p.ana, filipe.id).expect(200);

    // Um feriado no dia em comum: deixa de haver sobreposição em dias úteis.
    await prisma().holiday.create({ data: { date: new Date("2031-06-13T00:00:00.000Z"), name: "Santo António" } });
    await approve(p.bruno, duarte.id).expect(200);
    await prisma().holiday.deleteMany();

    // A doença (sem aprovação) e o que a gestão regista entram logo, mesmo acima do limite...
    const sick = (await api().post("/leave/requests").set("Authorization", p.gil.auth).send({ typeId: types.doenca, startDate: "2031-06-10", endDate: "2031-06-10" }).expect(201)).body;
    expect(sick.status).toBe("APPROVED");
    const byEva = (await api().post("/leave/requests").set("Authorization", p.eva.auth).send({ typeId: types.ferias, userId: p.gil.id, startDate: "2031-06-12", endDate: "2031-06-12" }).expect(201)).body;
    expect(byEva.status).toBe("APPROVED");
    // ...mas contam para os pedidos seguintes; com limite 2 passa, com 3 pessoas num dia não.
    const gil = await ask(p.gil, "2031-06-23", "2031-06-24");
    const carla2 = await ask(p.carla, "2031-06-24", "2031-06-24");
    const duarte2 = await ask(p.duarte, "2031-06-20", "2031-06-24");
    await setLimit(2).expect(200);
    await approve(p.bruno, gil.id).expect(200);
    await approve(p.bruno, carla2.id).expect(200);
    expect((await approve(p.bruno, duarte2.id).expect(400)).body.message).toBe("A 24/06/2031 já estão ausentes Carla e Gil da mesma equipa: o limite é de 2 pessoas ausentes ao mesmo tempo");
    // Um colega desativado não conta.
    await prisma().user.update({ where: { id: p.gil.id }, data: { active: false } });
    await approve(p.bruno, duarte2.id).expect(200);
  });

  it("sem limite, ou sem responsável direto, não há verificação", async () => {
    const a = await ask(p.carla, "2031-06-09", "2031-06-09");
    const b = await ask(p.duarte, "2031-06-09", "2031-06-09");
    await approve(p.bruno, a.id).expect(200);
    await approve(p.bruno, b.id).expect(200);
    // A Ana e a Eva não têm responsável: não são de nenhuma equipa (o pedido da Eva vai para a Ana).
    await setLimit(1).expect(200);
    expect((await ask(p.ana, "2031-06-10", "2031-06-10")).status).toBe("APPROVED");
    const eva = await ask(p.eva, "2031-06-10", "2031-06-10");
    expect(eva.status).toBe("PENDING");
    await approve(p.ana, eva.id).expect(200);
  });

  it("o calendário: quem vê, as pendentes, o tipo reservado, os feriados e os dias acima do limite", async () => {
    const carla = await ask(p.carla, "2031-06-09", "2031-06-13", { note: "Praia" });
    const duarte = await ask(p.duarte, "2031-06-13", "2031-06-16", { endHalf: true });
    await approve(p.bruno, carla.id).expect(200);
    await api().post("/leave/requests").set("Authorization", p.gil.auth).send({ typeId: types.doenca, startDate: "2031-06-09", endDate: "2031-06-09" }).expect(201);
    const rejected = await ask(p.filipe, "2031-06-02", "2031-06-02");
    await api().post(`/leave/requests/${rejected.id}/reject`).set("Authorization", p.ana.auth).send({ note: "Não" }).expect(200);
    await ask(p.filipe, "2031-07-07", "2031-07-07"); // fora do intervalo
    await prisma().holiday.create({ data: { date: new Date("2031-06-10T00:00:00.000Z"), name: "Dia de Portugal" } });
    await setLimit(1).expect(200);

    const bruno = (await calendar(p.bruno, JUNE).expect(200)).body;
    expect(bruno.people.map((u: { name: string }) => u.name)).toEqual(["Bruno", "Carla", "Duarte", "Gil"]);
    expect(bruno.holidays).toEqual([{ date: "2031-06-10", name: "Dia de Portugal" }]);
    expect(bruno.absences.map((a: { userId: string; status: string; type: { name: string } | null; startDate: string; endHalf: boolean }) => [a.userId, a.status, a.type?.name ?? null, a.startDate, a.endHalf])).toEqual([
      [p.carla.id, "APPROVED", "Férias", "2031-06-09", false],
      [p.gil.id, "APPROVED", null, "2031-06-09", false], // doença: o Bruno vê só que está ausente
      [p.duarte.id, "PENDING", "Férias", "2031-06-13", true],
    ]);
    expect(bruno.absences[0]).not.toHaveProperty("note");
    expect(bruno.limit).toBe(1);
    // A 9 estão a Carla e o Gil (aprovados); a 10 é feriado; o pendente do Duarte não conta.
    expect(bruno.crowded).toEqual([{ day: "2031-06-09", managerId: p.bruno.id, userIds: [p.carla.id, p.gil.id].sort() }]);

    // Os colegas não se veem; «Todos» é só da gestão; a Eva vê o tipo reservado.
    const carlaView = (await calendar(p.carla, JUNE).expect(200)).body;
    expect(carlaView.people.map((u: { name: string }) => u.name)).toEqual(["Carla"]);
    expect(carlaView.absences).toHaveLength(1);
    expect(carlaView.crowded).toEqual([]);
    await calendar(p.carla, { ...JUNE, scope: "all" }).expect(403);
    const eva = (await calendar(p.eva, { ...JUNE, scope: "all" }).expect(200)).body;
    expect(eva.people.map((u: { name: string }) => u.name)).toEqual(["Ana", "Bruno", "Carla", "Duarte", "Eva", "Filipe", "Gil"]);
    expect(eva.absences.find((a: { userId: string }) => a.userId === p.gil.id).type).toEqual({ name: "Doença", color: expect.any(String) });
    expect((await calendar(p.gil, { ...JUNE, scope: "mine" }).expect(200)).body.absences[0].type.name).toBe("Doença");

    // A Ana vê a equipa toda abaixo dela; uma pessoa desativada sai do calendário.
    await prisma().user.update({ where: { id: p.duarte.id }, data: { active: false } });
    const ana = (await calendar(p.ana, JUNE).expect(200)).body;
    expect(ana.people.map((u: { name: string }) => u.name)).toEqual(["Ana", "Bruno", "Carla", "Filipe", "Gil"]);
    expect(ana.absences.map((a: { userId: string }) => a.userId)).not.toContain(p.duarte.id);

    // O intervalo: no máximo 62 dias (1 de junho a 1 de agosto), a ordem certa, dias que existem.
    await calendar(p.bruno, { from: "2031-06-01", to: "2031-08-01" }).expect(200);
    expect((await calendar(p.bruno, { from: "2031-06-01", to: "2031-08-02" }).expect(400)).body.message).toBe("O calendário mostra entre 1 e 62 dias");
    await calendar(p.bruno, { from: "2031-06-10", to: "2031-06-09" }).expect(400);
    await calendar(p.bruno, { from: "2031-02-30", to: "2031-03-01" }).expect(400);
    await calendar(p.bruno, { from: "2031-06-01", to: "2031-06-01" }).expect(200);
  });

  it("os colegas no detalhe do pedido: os da mesma equipa que quem lê vê", async () => {
    const carla = await ask(p.carla, "2031-06-09", "2031-06-13");
    await approve(p.bruno, carla.id).expect(200);
    await api().post("/leave/requests").set("Authorization", p.gil.auth).send({ typeId: types.doenca, startDate: "2031-06-12", endDate: "2031-06-12" }).expect(201);
    await ask(p.filipe, "2031-06-09", "2031-06-13"); // outra equipa
    await ask(p.gil, "2031-06-16", "2031-06-16"); // outro período
    const cancelled = await ask(p.gil, "2031-06-11", "2031-06-11");
    await api().post(`/leave/requests/${cancelled.id}/cancel`).set("Authorization", p.gil.auth).send({}).expect(200); // cancelado: não entra
    const duarte = await ask(p.duarte, "2031-06-11", "2031-06-12");
    await setLimit(2).expect(200);

    const seen = async (who: Who) => (await api().get(`/leave/requests/${duarte.id}/overlaps`).set("Authorization", who.auth).expect(200)).body;
    const bruno = await seen(p.bruno);
    expect(bruno.limit).toBe(2);
    expect(bruno.items.map((r: { user: { name: string }; type: { name: string } | null; status: string }) => [r.user.name, r.type?.name ?? null, r.status])).toEqual([
      ["Carla", "Férias", "APPROVED"],
      ["Gil", null, "APPROVED"],
    ]);
    expect((await seen(p.eva)).items.map((r: { type: { name: string } }) => r.type.name)).toEqual(["Férias", "Doença"]);
    expect((await seen(p.duarte)).items).toEqual([]); // o próprio não vê os colegas
    await api().get(`/leave/requests/${duarte.id}/overlaps`).set("Authorization", p.filipe.auth).expect(404);
    await api().get(`/leave/requests/${carla.id}/overlaps`).set("Authorization", p.gil.auth).expect(404);

    // Sem responsável direto não há equipa: a Ana e a Eva ausentes no mesmo dia não são colegas.
    await ask(p.ana, "2031-06-11", "2031-06-11");
    const eva = await ask(p.eva, "2031-06-11", "2031-06-11");
    expect((await seen(p.ana)).items).toHaveLength(2);
    expect((await api().get(`/leave/requests/${eva.id}/overlaps`).set("Authorization", p.ana.auth).expect(200)).body.items).toEqual([]);
  });

  it("a agenda: as ausências aprovadas, um dia de cada vez, com quem vê e os filtros", async () => {
    const carla = await ask(p.carla, "2031-06-12", "2031-06-16");
    await approve(p.bruno, carla.id).expect(200);
    await ask(p.duarte, "2031-06-13", "2031-06-13"); // pendente: não entra
    await api().post("/leave/requests").set("Authorization", p.gil.auth).send({ typeId: types.doenca, startDate: "2031-06-13", endDate: "2031-06-13" }).expect(201);
    const agenda = async (who: Who, query: Record<string, string> = {}) =>
      (await api().get("/agenda").query({ from: "2031-06-13T00:00:00.000Z", to: "2031-06-15T23:59:59.999Z", sources: "LEAVE", ...query }).set("Authorization", who.auth).expect(200)).body;
    const rows = (body: { entries: Array<{ day: string; title: string; kind: string; source: string }> }) => body.entries.map((e) => [e.day, e.title]);

    const bruno = await agenda(p.bruno);
    expect(bruno.sources).toEqual(["LEAVE"]);
    expect(rows(bruno)).toEqual([
      ["2031-06-13", "Ausência: Gil"],
      ["2031-06-13", "Férias: Carla"],
      ["2031-06-14", "Férias: Carla"],
      ["2031-06-15", "Férias: Carla"],
    ]);
    expect(bruno.countsByDay).toEqual({ "2031-06-13": 2, "2031-06-14": 1, "2031-06-15": 1 });
    expect(bruno.entries[1]).toMatchObject({ source: "LEAVE", id: carla.id, kind: "date", start: "2031-06-13T00:00:00.000Z", assignee: { id: p.carla.id, name: "Carla" } });
    expect(rows(await agenda(p.eva))).toContainEqual(["2031-06-13", "Doença: Gil"]);
    expect(rows(await agenda(p.gil))).toEqual([["2031-06-13", "Doença: Gil"]]);
    expect(rows(await agenda(p.carla))).toHaveLength(3);
    expect(rows(await agenda(p.filipe))).toEqual([]);
    expect(rows(await agenda(p.bruno, { assigneeId: p.gil.id }))).toEqual([["2031-06-13", "Ausência: Gil"]]);
    expect(rows(await agenda(p.bruno, { assignedTo: "ME" }))).toEqual([]);
    expect(rows(await agenda(p.bruno, { perDay: "1" })).map((r) => r[0])).toEqual(["2031-06-13", "2031-06-14", "2031-06-15"]);

    // Com um tipo de tarefa escolhido, ou o módulo desligado, a fonte sai.
    expect((await api().get("/agenda").query({ from: "2031-06-13T00:00:00.000Z", to: "2031-06-15T23:59:59.999Z", typeId: "VISITA" }).set("Authorization", p.bruno.auth).expect(200)).body.sources).not.toContain("LEAVE");
    expect((await api().get("/agenda").query({ from: "2031-06-13T00:00:00.000Z", to: "2031-06-15T23:59:59.999Z" }).set("Authorization", p.bruno.auth).expect(200)).body.sources).toContain("LEAVE");
    await prisma().moduleSetting.update({ where: { moduleId: "ferias" }, data: { enabled: false } });
    await app.get(ModulesService).reload();
    expect((await api().get("/agenda").query({ from: "2031-06-13T00:00:00.000Z", to: "2031-06-15T23:59:59.999Z" }).set("Authorization", p.bruno.auth).expect(200)).body.sources).not.toContain("LEAVE");
  });

  it("quem está ausente: só os períodos aprovados, sem o tipo, para qualquer pessoa", async () => {
    const carla = await ask(p.carla, "2031-06-09", "2031-06-13", { startHalf: true });
    await approve(p.bruno, carla.id).expect(200);
    await ask(p.carla, "2031-06-23", "2031-06-23"); // pendente
    const absent = (who: Who, query: Record<string, string>) => api().get("/leave/absent").query({ userId: p.carla.id, ...query }).set("Authorization", who.auth);
    expect((await absent(p.filipe, JUNE).expect(200)).body).toEqual([{ startDate: "2031-06-09", endDate: "2031-06-13", startHalf: true, endHalf: false }]);
    expect((await absent(p.duarte, { from: "2031-06-13", to: "2031-06-13" }).expect(200)).body).toHaveLength(1);
    expect((await absent(p.duarte, { from: "2031-06-14", to: "2031-06-30" }).expect(200)).body).toEqual([]);
    await absent(p.filipe, { from: "2031-01-01", to: "2032-01-03" }).expect(400);
    await absent(p.filipe, { from: "2031-06-10", to: "2031-06-09" }).expect(400);
    await api().get("/leave/absent").query({ userId: "x", ...JUNE }).set("Authorization", p.filipe.auth).expect(400);
  });

  it("o mapa anual: CSV do âmbito pedido, com o tipo reservado escondido e os textos perigosos neutralizados", async () => {
    await prisma().user.update({ where: { id: p.gil.id }, data: { name: "=Gil" } });
    const carla = await ask(p.carla, "2031-06-09", "2031-06-13", { startHalf: true });
    await approve(p.bruno, carla.id).expect(200);
    await api().post("/leave/requests").set("Authorization", p.gil.auth).send({ typeId: types.doenca, startDate: "2031-03-03", endDate: "2031-03-04" }).expect(201);
    await ask(p.duarte, "2031-07-01", "2031-07-01"); // pendente: não entra
    const next = await ask(p.carla, "2032-01-05", "2032-01-05");
    await approve(p.bruno, next.id).expect(200); // outro ano

    const map = (who: Who, query: Record<string, string>) => api().get("/leave/map").query({ year: "2031", ...query }).set("Authorization", who.auth);
    const res = await map(p.bruno, { scope: "team" }).expect(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toBe('attachment; filename="mapa-ausencias-2031.csv"');
    const lines = res.text.split("\r\n");
    expect(lines[0]).toBe("\uFEFFPessoa;Tipo;Primeiro dia;Último dia;Meio dia;Dias");
    expect(lines.slice(1).sort()).toEqual(["", "'=Gil;Ausência;03/03/2031;04/03/2031;;2", "Carla;Férias;09/06/2031;13/06/2031;começa à tarde;4,5"]);
    expect((await map(p.eva, { scope: "all" }).expect(200)).text).toContain("'=Gil;Doença;");
    expect((await map(p.carla, {}).expect(200)).text.split("\r\n").slice(1, -1)).toEqual(["Carla;Férias;09/06/2031;13/06/2031;começa à tarde;4,5"]);
    expect((await map(p.carla, { year: "2032" }).expect(200)).text).toContain("05/01/2032");
    await map(p.carla, { scope: "all" }).expect(403);
    await map(p.carla, { year: "1999" }).expect(400);
  });
});
