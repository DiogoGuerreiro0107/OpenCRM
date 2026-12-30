import { INestApplication } from "@nestjs/common";
import { Role, TimeClockKind } from "@prisma/client";
import * as request from "supertest";
import { bearerFor, createTestApp, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { PermissionsService } from "../src/auth/permissions.service";
import { lisbonToUtc } from "../src/timeclock/timeclock-rules";

// Fase 10e2 (docs/plano-fase-10-modulos-adicionais.md): os horários, o saldo de horas e o mapa mensal do ponto.
describe("Ponto: horários e mapa (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);

  /**
   * Ana (Administradora, SEM a área restrita) ← Bruno ← Carla ← Duarte (Leitura apenas); Eva (Backoffice: a área
   * «Ponto: gestão»); Filipe (Comercial, sem equipa).
   */
  type P = { id: string; auth: string };
  let p: Record<"ana" | "bruno" | "carla" | "duarte" | "eva" | "filipe", P>;

  const person = async (name: string, role: Role, managerId: string | null = null) => {
    const u = await prisma().user.create({ data: { email: `${name.toLowerCase()}@e2e.test`, name, role, passwordHash: "x", managerId } });
    return { id: u.id, auth: await bearerFor(app, u) };
  };
  const enable = async (...ids: string[]) => {
    await prisma().moduleSetting.deleteMany();
    await prisma().moduleSetting.createMany({ data: ids.map((moduleId) => ({ moduleId, enabled: true })) });
    await app.get(ModulesService).reload();
  };

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await enable("ponto", "ferias");
    await app.get(PermissionsService).reload();
    const ana = await person("Ana", "ADMINISTRADOR");
    const bruno = await person("Bruno", "COMERCIAL", ana.id);
    const carla = await person("Carla", "TECNICO", bruno.id);
    const duarte = await person("Duarte", "LEITURA_APENAS", carla.id);
    p = { ana, bruno, carla, duarte, eva: await person("Eva", "BACKOFFICE"), filipe: await person("Filipe", "COMERCIAL") };
  });

  afterAll(async () => {
    await prisma().moduleSetting.deleteMany();
    await app.close();
  });

  const as = (who: P) => ({ Authorization: who.auth });
  const weekdays = (start: string, end: string, breakMinutes = 60) => [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start, end, breakMinutes }));
  const LOJA = { name: "Loja", kind: "FIXED", toleranceMinutes: 5, days: weekdays("09:00", "18:00") };
  const createSchedule = (who: P, body: Record<string, unknown>) => api().post("/timeclock/schedules").set(as(who)).send(body);
  const assign = (who: P, userId: string, scheduleId: string, startsOn: string) => api().post("/timeclock/schedule-assignments").set(as(who)).send({ userId, scheduleId, startsOn });
  /** Novembro de 2026 é inverno em Lisboa (hora = UTC). 2026-11-02 é segunda-feira. */
  const put = (who: P, kind: TimeClockKind, day: string, time: string) =>
    prisma().timeClockEntry.create({ data: { userId: who.id, kind, at: lisbonToUtc(day, time) as Date, source: "WEB", createdById: who.id } });
  const shift = async (who: P, day: string, start: string, end: string, pause?: [string, string]) => {
    await put(who, "IN", day, start);
    if (pause) {
      await put(who, "BREAK_START", day, pause[0]);
      await put(who, "BREAK_END", day, pause[1]);
    }
    await put(who, "OUT", day, end);
  };
  const days = (who: P, of: P, from = "2026-11-02", to = "2026-11-08") => api().get(`/timeclock/days?userId=${of.id}&from=${from}&to=${to}`).set(as(who));

  /** A semana de 2 a 8 de novembro da Carla (horário «Loja» desde 1 de novembro). */
  const carlaWeek = async () => {
    const loja = (await createSchedule(p.eva, LOJA).expect(201)).body;
    await assign(p.eva, p.carla.id, loja.id, "2026-11-01").expect(201);
    await shift(p.carla, "2026-11-02", "09:00", "18:00", ["13:00", "14:00"]); // 8 h: 0
    await shift(p.carla, "2026-11-03", "09:20", "18:00", ["13:00", "14:00"]); // atraso 20: −20
    // 4 de novembro: sem registos (−480).
    await prisma().holiday.create({ data: { date: new Date("2026-11-05T00:00:00Z"), name: "Feriado municipal", kind: "COMPANY" } });
    const doenca = await prisma().leaveType.create({ data: { name: "Doença", color: "#dc2626", unit: "CALENDAR_DAYS", requiresApproval: false, deductsBalance: false, sensitive: true } });
    await prisma().leaveRequest.create({
      data: { userId: p.carla.id, typeId: doenca.id, startDate: new Date("2026-11-06T00:00:00Z"), endDate: new Date("2026-11-06T00:00:00Z"), days: 1, status: "APPROVED", createdById: p.carla.id },
    });
    // Um pedido ainda pendente não conta (4 de novembro continua sem registo).
    await prisma().leaveRequest.create({
      data: { userId: p.carla.id, typeId: doenca.id, startDate: new Date("2026-11-04T00:00:00Z"), endDate: new Date("2026-11-04T00:00:00Z"), days: 1, status: "PENDING", createdById: p.carla.id },
    });
    await shift(p.carla, "2026-11-07", "10:00", "12:00"); // sábado: +120
    return loja;
  };

  it("os horários: só a área, as regras de cada tipo, e os dias fixam-se depois de atribuído", async () => {
    await createSchedule(p.ana, LOJA).expect(403);
    await api().get("/timeclock/schedules").set(as(p.ana)).expect(403);
    await api().get("/timeclock/schedule-people").set(as(p.bruno)).expect(403);

    const msg = async (body: Record<string, unknown>) => (await createSchedule(p.eva, body).expect(400)).body.message;
    expect(await msg({ ...LOJA, days: [{ weekday: 1, start: "09:00" }] })).toBe("No horário fixo indica a entrada e a saída de cada dia");
    expect(await msg({ ...LOJA, days: [{ weekday: 1, start: "09:00", end: "09:30", breakMinutes: 30 }] })).toBe("A saída tem de ser depois da entrada, com tempo de trabalho além da pausa");
    expect(await msg({ ...LOJA, days: [{ weekday: 1, start: "18:00", end: "09:00" }] })).toBe("A saída tem de ser depois da entrada, com tempo de trabalho além da pausa");
    expect(await msg({ ...LOJA, kind: "FLEXIBLE", days: [{ weekday: 1, start: "09:00", end: "18:00", expectedMinutes: 480 }] })).toBe("No horário flexível só se indicam as horas previstas");
    expect(await msg({ ...LOJA, kind: "FLEXIBLE", days: [{ weekday: 1 }] })).toBe("Indica as horas previstas de cada dia");
    expect(await msg({ ...LOJA, kind: "EXEMPT" })).toBe("A isenção de horário não tem dias");
    expect(await msg({ ...LOJA, days: [] })).toBe("Indica pelo menos um dia de trabalho");
    expect(await msg({ ...LOJA, days: [...weekdays("09:00", "18:00"), { weekday: 1, start: "09:00", end: "13:00" }] })).toBe("Cada dia da semana só aparece uma vez");
    await createSchedule(p.eva, { ...LOJA, toleranceMinutes: 61 }).expect(400);

    const loja = (await createSchedule(p.eva, LOJA).expect(201)).body;
    expect(loja).toMatchObject({ name: "Loja", kind: "FIXED", active: true, inUse: false });
    expect(loja.days[0]).toEqual({ weekday: 1, start: "09:00", end: "18:00", breakMinutes: 60, expectedMinutes: 480 });
    await createSchedule(p.eva, { ...LOJA, name: "loja" }).expect(409);
    const flex = (await createSchedule(p.eva, { name: "Escritório", kind: "FLEXIBLE", toleranceMinutes: 10, days: [{ weekday: 1, expectedMinutes: 420 }] }).expect(201)).body;
    expect(flex.days).toEqual([{ weekday: 1, start: null, end: null, breakMinutes: 0, expectedMinutes: 420 }]);
    await createSchedule(p.eva, { name: "Gerência", kind: "EXEMPT", toleranceMinutes: 0, days: [] }).expect(201);

    // Sem atribuições, os dias mudam.
    const edited = (await api().put(`/timeclock/schedules/${loja.id}`).set(as(p.eva)).send({ ...LOJA, days: weekdays("08:30", "17:30") }).expect(200)).body;
    expect(edited.days[0]).toMatchObject({ start: "08:30", expectedMinutes: 480 });
    // Atribuído, só mudam o nome, a tolerância e o estado.
    await assign(p.eva, p.carla.id, loja.id, "2026-11-01").expect(201);
    expect((await api().put(`/timeclock/schedules/${loja.id}`).set(as(p.eva)).send({ ...LOJA, days: weekdays("09:00", "18:00") }).expect(400)).body.message).toContain("o tipo e os dias não mudam");
    await api().put(`/timeclock/schedules/${loja.id}`).set(as(p.eva)).send({ ...LOJA, kind: "FLEXIBLE", days: [{ weekday: 1, expectedMinutes: 480 }] }).expect(400);
    const renamed = (await api().put(`/timeclock/schedules/${loja.id}`).set(as(p.eva)).send({ ...LOJA, name: "Loja centro", toleranceMinutes: 10, active: false, days: weekdays("08:30", "17:30") }).expect(200)).body;
    expect(renamed).toMatchObject({ name: "Loja centro", toleranceMinutes: 10, active: false, inUse: true });
    expect((await api().get("/timeclock/schedules").set(as(p.eva)).expect(200)).body.map((s: { name: string }) => s.name)).toEqual(["Escritório", "Gerência", "Loja centro"]);
    expect(await prisma().auditEvent.count({ where: { action: "timeclock.schedule_saved" } })).toBe(5);
    // A base de dados também recusa os dias que não fazem sentido.
    await expect(prisma().timeClockScheduleDay.create({ data: { scheduleId: flex.id, weekday: 2, startMinute: 600, endMinute: 540, expectedMinutes: 60 } })).rejects.toThrow(/TimeClockScheduleDay_regras_check/);
    await expect(prisma().timeClockScheduleDay.create({ data: { scheduleId: flex.id, weekday: 8, expectedMinutes: 60 } })).rejects.toThrow(/TimeClockScheduleDay_regras_check/);
    await expect(prisma().timeClockScheduleDay.create({ data: { scheduleId: flex.id, weekday: 3, startMinute: 540, endMinute: 1080, breakMinutes: 60, expectedMinutes: 500 } })).rejects.toThrow(/TimeClockScheduleDay_regras_check/);
    await expect(prisma().timeClockSchedule.create({ data: { name: "X", kind: "FLEXIBLE", toleranceMinutes: 61 } })).rejects.toThrow(/TimeClockSchedule_regras_check/);
  });

  it("as atribuições: a data, desativados não, uma por dia, tirar, o histórico e a auditoria", async () => {
    const loja = (await createSchedule(p.eva, LOJA).expect(201)).body;
    const flex = (await createSchedule(p.eva, { name: "Escritório", kind: "FLEXIBLE", toleranceMinutes: 10, days: [{ weekday: 1, expectedMinutes: 420 }] }).expect(201)).body;
    await assign(p.ana, p.carla.id, loja.id, "2026-11-01").expect(403);
    expect((await assign(p.eva, p.carla.id, loja.id, "2026-02-30").expect(400)).body.message).toBe("A data não existe");
    const first = (await assign(p.eva, p.carla.id, loja.id, "2026-11-01").expect(201)).body;
    expect((await assign(p.eva, p.carla.id, flex.id, "2026-11-01").expect(409)).body.message).toBe("A pessoa já tem um horário a partir desse dia: tira-o primeiro");
    await assign(p.eva, p.carla.id, loja.id, "2099-06-07").expect(201);
    await assign(p.eva, p.carla.id, flex.id, "2099-01-04").expect(201);
    await api().put(`/timeclock/schedules/${flex.id}`).set(as(p.eva)).send({ name: "Escritório", kind: "FLEXIBLE", toleranceMinutes: 10, active: false, days: [{ weekday: 1, expectedMinutes: 420 }] }).expect(200);
    expect((await assign(p.eva, p.bruno.id, flex.id, "2026-11-01").expect(400)).body.message).toBe("O horário está desativado");
    await prisma().user.update({ where: { id: p.filipe.id }, data: { active: false } });
    expect((await assign(p.eva, p.filipe.id, loja.id, "2026-11-01").expect(400)).body.message).toBe("A pessoa está desativada");

    // As pessoas (ativas) com o horário de hoje e o próximo; pesquisa e páginas.
    const people = (await api().get("/timeclock/schedule-people").set(as(p.eva)).expect(200)).body;
    expect(people.items.map((r: { user: { name: string } }) => r.user.name)).toEqual(["Ana", "Bruno", "Carla", "Duarte", "Eva"]);
    expect(people.items[2]).toMatchObject({ schedule: { name: "Loja" }, next: { startsOn: "2099-01-04", schedule: { name: "Escritório" } } });
    expect(people.items[0]).toMatchObject({ schedule: null, next: null });
    expect((await api().get("/timeclock/schedule-people?search=car").set(as(p.eva)).expect(200)).body.items).toHaveLength(1);
    const page = (await api().get("/timeclock/schedule-people?limit=2").set(as(p.eva)).expect(200)).body;
    expect(page.items).toHaveLength(2);
    expect((await api().get(`/timeclock/schedule-people?limit=2&cursor=${page.nextCursor}`).set(as(p.eva)).expect(200)).body.items[0].user.name).toBe("Carla");

    const history = (await api().get(`/timeclock/schedule-assignments?userId=${p.carla.id}`).set(as(p.eva)).expect(200)).body;
    expect(history.items.map((h: { startsOn: string; createdBy: { name: string } }) => [h.startsOn, h.createdBy.name])).toEqual([
      ["2099-06-07", "Eva"],
      ["2099-01-04", "Eva"],
      ["2026-11-01", "Eva"],
    ]);
    await api().delete(`/timeclock/schedule-assignments/${first.id}`).set(as(p.ana)).expect(403);
    await api().delete(`/timeclock/schedule-assignments/${first.id}`).set(as(p.eva)).expect(204);
    await api().delete(`/timeclock/schedule-assignments/${first.id}`).set(as(p.eva)).expect(404);
    expect((await prisma().auditEvent.findMany({ where: { action: { in: ["timeclock.schedule_assigned", "timeclock.schedule_unassigned"] } }, orderBy: { createdAt: "asc" } })).map((e) => [e.action, e.targetId, (e.metadata as { startsOn: string }).startsOn])).toEqual([
      ["timeclock.schedule_assigned", p.carla.id, "2026-11-01"],
      ["timeclock.schedule_assigned", p.carla.id, "2099-06-07"],
      ["timeclock.schedule_assigned", p.carla.id, "2099-01-04"],
      ["timeclock.schedule_unassigned", p.carla.id, "2026-11-01"],
    ]);
    // A exportação da Carla leva os horários.
    const data = (await api().get(`/users/${p.carla.id}/personal-data`).set(as(p.ana)).expect(200)).body;
    expect((data.data ?? data).timeclock.schedules.map((s: { schedule: { name: string } }) => s.schedule.name).sort()).toEqual(["Escritório", "Loja"]);
  });

  it("os dias: previsto, saldo, atraso, sem registo, feriado e ausência (reservada para os outros)", async () => {
    await carlaWeek();
    const mine = (await days(p.carla, p.carla).expect(200)).body;
    expect(mine.days.map((d: { day: string; expectedMinutes: number; workedMinutes: number; balanceMinutes: number | null }) => [d.day, d.expectedMinutes, d.workedMinutes, d.balanceMinutes])).toEqual([
      ["2026-11-02", 480, 480, 0],
      ["2026-11-03", 480, 460, -20],
      ["2026-11-04", 480, 0, -480],
      ["2026-11-05", 0, 0, 0],
      ["2026-11-06", 0, 0, 0],
      ["2026-11-07", 0, 120, 120],
    ]);
    const occ = (d: { occurrences: unknown[] }) => d.occurrences;
    expect(mine.days.map(occ)).toEqual([
      [],
      [{ kind: "LATE", minutes: 20 }],
      [{ kind: "NO_RECORD" }],
      [{ kind: "HOLIDAY", label: "Feriado municipal" }],
      [{ kind: "LEAVE", label: "Doença", half: false }],
      [],
    ]);
    expect(mine.days[2]).toMatchObject({ entries: [], firstIn: null, schedule: { name: "Loja", kind: "FIXED" } });
    expect(mine).toMatchObject({ totalExpectedMinutes: 1440, totalWorkedMinutes: 1060, totalBalanceMinutes: -380, noRecordDays: 1, missingOutDays: 0, schedule: { name: "Loja" } });
    // O responsável vê a ausência reservada só como «Ausência».
    expect(occ((await days(p.bruno, p.carla).expect(200)).body.days[4])).toEqual([{ kind: "LEAVE", label: "Ausência", half: false }]);

    // Sem o módulo das férias, o feriado e a ausência são dias como os outros.
    await enable("ponto");
    const off = (await days(p.carla, p.carla).expect(200)).body;
    expect(off.days.slice(3, 5).map((d: { expectedMinutes: number; balanceMinutes: number; occurrences: unknown[] }) => [d.expectedMinutes, d.balanceMinutes, d.occurrences])).toEqual([
      [480, -480, [{ kind: "NO_RECORD" }]],
      [480, -480, [{ kind: "NO_RECORD" }]],
    ]);
    // Antes do horário não há previsto: só os dias com registos, sem saldo.
    await shift(p.duarte, "2026-11-02", "09:00", "17:00");
    expect((await days(p.duarte, p.duarte).expect(200)).body.days.map((d: { day: string; expectedMinutes: number | null; balanceMinutes: number | null }) => [d.day, d.expectedMinutes, d.balanceMinutes])).toEqual([["2026-11-02", null, null]]);
  });

  it("o resumo do mês: quem vê quem, pesquisa, páginas e a auditoria (uma vez por dia)", async () => {
    await carlaWeek();
    const names = async (who: P, query = "") => (await api().get(`/timeclock/summary?month=2026-11${query}`).set(as(who)).expect(200)).body.items.map((r: { user: { name: string } }) => r.user.name);
    expect(await names(p.bruno)).toEqual(["Bruno", "Carla", "Duarte"]);
    expect(await names(p.ana)).toEqual(["Ana", "Bruno", "Carla", "Duarte"]);
    expect(await names(p.eva)).toEqual(["Ana", "Bruno", "Carla", "Duarte", "Eva", "Filipe"]);
    expect(await names(p.filipe)).toEqual(["Filipe"]);
    expect(await names(p.eva, "&search=CAR")).toEqual(["Carla"]);
    const page = (await api().get("/timeclock/summary?month=2026-11&limit=4").set(as(p.eva)).expect(200)).body;
    expect(page.items).toHaveLength(4);
    expect(await names(p.eva, `&limit=4&cursor=${page.nextCursor}`)).toEqual(["Eva", "Filipe"]);
    await api().get("/timeclock/summary?month=2026-13").set(as(p.eva)).expect(400);

    const carla = (await api().get("/timeclock/summary?month=2026-11&search=carla").set(as(p.bruno)).expect(200)).body.items[0];
    // Novembro: 21 dias úteis no horário, menos o feriado (5) e a ausência (6) = 19 previstos; só 2 e 3 têm registos.
    expect(carla).toMatchObject({ schedule: { name: "Loja" }, expectedMinutes: 480 * 19, workedMinutes: 1060, noRecordDays: 17, missingOutDays: 0 });
    expect(carla.balanceMinutes).toBe(1060 - 480 * 19);

    const views = (who: P) => prisma().auditEvent.count({ where: { action: "timeclock.summary_viewed", actorId: who.id } });
    expect(await views(p.eva)).toBe(1);
    expect(await views(p.bruno)).toBe(1);
    expect(await views(p.filipe)).toBe(0); // só se viu a si próprio
    expect(await prisma().auditEvent.findFirstOrThrow({ where: { action: "timeclock.summary_viewed", actorId: p.ana.id } })).toMatchObject({ targetType: "timeclock_month", targetId: "2026-11" });
  });

  it("os mapas em CSV: o próprio sem auditoria, o de outra pessoa e o resumo na auditoria; fora do âmbito, 404", async () => {
    await carlaWeek();
    const own = await api().get("/timeclock/map.csv?month=2026-11").set(as(p.carla)).expect(200);
    expect(own.headers["content-type"]).toContain("text/csv");
    expect(own.headers["content-disposition"]).toBe('attachment; filename="ponto-2026-11-carla.csv"');
    const lines = own.text.replace(/^\uFEFF/, "").trim().split("\r\n");
    expect(lines[0]).toBe("Dia;Dia da semana;Horário;Entrada;Saída;Pausas (h:mm);Trabalhado (h:mm);Previsto (h:mm);Saldo (min);Ocorrências");
    expect(lines[1]).toBe("2026-11-02;segunda;Loja;09:00;18:00;1:00;8:00;8:00;0;");
    expect(lines[2]).toBe("2026-11-03;terça;Loja;09:20;18:00;1:00;7:40;8:00;-20;Atraso de 20 min");
    expect(lines[3]).toBe("2026-11-04;quarta;Loja;;;0:00;0:00;8:00;-480;Sem registo");
    expect(lines[4]).toBe("2026-11-05;quinta;Loja;;;0:00;0:00;0:00;0;Feriado: Feriado municipal");
    expect(lines[5]).toBe("2026-11-06;sexta;Loja;;;0:00;0:00;0:00;0;Doença");
    expect(lines[lines.length - 1]).toBe(`Total;;;;;;17:40;${(480 * 19) / 60}:00;${1060 - 480 * 19};`);
    expect(await prisma().auditEvent.count({ where: { action: "timeclock.exported" } })).toBe(0);

    const bruno = await api().get(`/timeclock/map.csv?month=2026-11&userId=${p.carla.id}`).set(as(p.bruno)).expect(200);
    expect(bruno.text).toContain("2026-11-06;sexta;Loja;;;0:00;0:00;0:00;0;Ausência");
    await api().get(`/timeclock/map.csv?month=2026-11&userId=${p.carla.id}`).set(as(p.filipe)).expect(404);
    await api().get(`/timeclock/map.csv?month=2026-11&userId=${p.eva.id}`).set(as(p.ana)).expect(404);
    // Uma saída já no dia seguinte leva a data.
    await put(p.duarte, "IN", "2026-11-10", "22:00");
    await put(p.duarte, "OUT", "2026-11-11", "02:00");
    expect((await api().get(`/timeclock/map.csv?month=2026-11&userId=${p.duarte.id}`).set(as(p.bruno)).expect(200)).text).toContain("2026-11-10;terça;;22:00;11/11 02:00;0:00;4:00;;;");

    const summary = await api().get("/timeclock/summary.csv?month=2026-11").set(as(p.ana)).expect(200);
    const rows = summary.text.replace(/^\uFEFF/, "").trim().split("\r\n");
    expect(rows[0]).toBe("Pessoa;Horário;Previsto (h:mm);Trabalhado (h:mm);Saldo (min);Dias sem registo;Saídas por registar;Correções pendentes");
    expect(rows.slice(1).map((r) => r.split(";")[0])).toEqual(["Ana", "Bruno", "Carla", "Duarte"]);
    expect(rows[3]).toBe(`Carla;Loja;${(480 * 19) / 60}:00;17:40;${1060 - 480 * 19};17;0;0`);
    await api().get("/timeclock/summary.csv?month=2026-11").set(as(p.filipe)).expect(200);

    expect((await prisma().auditEvent.findMany({ where: { action: "timeclock.exported" }, orderBy: { createdAt: "asc" } })).map((e) => [e.actorId, e.targetType, e.targetId, e.metadata])).toEqual([
      [p.bruno.id, "user", p.carla.id, { month: "2026-11" }],
      [p.bruno.id, "user", p.duarte.id, { month: "2026-11" }],
      [p.ana.id, "timeclock_month", "2026-11", { month: "2026-11", people: 4 }],
    ]);
  });
});
