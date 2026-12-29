import { INestApplication } from "@nestjs/common";
import { Role } from "@prisma/client";
import * as request from "supertest";
import { bearerFor, createTestApp, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { LeaveYearService } from "../src/leave/leave-year.service";
import { lisbonDay } from "../src/field-rules/field-rules";

// Fase 10d3 (docs/plano-fase-10-modulos-adicionais.md): férias — fecho do ano, caducidade, primeiro ano e saída.
describe("Férias: fecho do ano (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);

  /** Ana (Administradora) ← Bruno ← Carla; Eva (Backoffice) é a gestão das férias, sem responsável. */
  type Who = { id: string; auth: string };
  let p: Record<"ana" | "bruno" | "carla" | "eva", Who>;
  let ferias: string;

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
    p = { ana, bruno, carla: await person("Carla", "TECNICO", bruno.id), eva: await person("Eva", "BACKOFFICE") };
    ferias = (await prisma().leaveType.create({ data: { name: "Férias", unit: "WORKING_DAYS", requiresApproval: true, deductsBalance: true } })).id;
  });

  afterAll(async () => {
    await prisma().moduleSetting.deleteMany();
    await app.close();
  });

  const policy = (body: Record<string, unknown>) => api().put("/leave/policy").set("Authorization", p.eva.auth).send({ annualDays: 22, allowNegative: false, ...body });
  const grant = (year: number, entries: Array<[Who, number, string?]>) =>
    api()
      .post("/leave/balances/grant")
      .set("Authorization", p.eva.auth)
      .send({ year, entries: entries.map(([u, days, hiredOn]) => ({ userId: u.id, days, ...(hiredOn !== undefined ? { hiredOn } : {}) })) });
  const ask = (who: Who, startDate: string, endDate: string) => api().post("/leave/requests").set("Authorization", who.auth).send({ typeId: ferias, startDate, endDate });
  const approve = (who: Who, id: string) => api().post(`/leave/requests/${id}/approve`).set("Authorization", who.auth).send({});
  const ledger = async (who: Who, year: number) =>
    (await api().get(`/leave/ledger?userId=${who.id}&year=${year}`).set("Authorization", p.eva.auth).expect(200)).body.map(
      (e: { kind: string; days: number; note: string | null; expiresOn: string | null }) => [e.kind, e.days, e.note, e.expiresOn],
    );
  const row = async (who: Who, year: number) =>
    (await api().get(`/leave/balances?year=${year}&scope=all`).set("Authorization", p.eva.auth).expect(200)).body.rows.find((r: { user: { id: string } }) => r.user.id === who.id);
  const closeYear = (year: number, who: Who = p.eva) => api().post("/leave/year-close").set("Authorization", who.auth).send({ year });
  const year = () => app.get(LeaveYearService);
  /** Um pedido aprovado (2024 e 2025 já passaram: a Carla pede, o Bruno aprova). */
  const taken = async (who: Who, start: string, end: string, decider: Who = p.bruno) => {
    const r = (await ask(who, start, end).expect(201)).body;
    await approve(decider, r.id).expect(200);
    return r;
  };

  it("a política do fecho: por omissão, os valores; o prazo é um dia do ano; o que não vem fica", async () => {
    expect((await api().get("/leave/policy").set("Authorization", p.carla.auth).expect(200)).body).toEqual({
      annualDays: 22,
      allowNegative: false,
      maxAbsentPerTeam: null,
      carryOverMaxDays: null,
      carryOverUntil: "04-30",
      firstYearDaysPerMonth: 2,
      firstYearMaxDays: 20,
    });
    for (const bad of ["02-29", "13-01", "04-31", "4-30", "30-04"]) {
      expect((await policy({ carryOverUntil: bad }).expect(400)).body.message).toContain("O prazo tem de ser um dia e mês que existam em todos os anos (sem o 29 de fevereiro)");
    }
    await policy({ carryOverMaxDays: 2.3 }).expect(400);
    await policy({ carryOverMaxDays: -1 }).expect(400);
    await policy({ firstYearDaysPerMonth: 0 }).expect(400);
    expect((await policy({ carryOverMaxDays: 5, carryOverUntil: "03-31", firstYearDaysPerMonth: 1.5, firstYearMaxDays: 30 }).expect(200)).body).toMatchObject({
      carryOverMaxDays: 5,
      carryOverUntil: "03-31",
      firstYearDaysPerMonth: 1.5,
      firstYearMaxDays: 30,
    });
    expect((await policy({}).expect(200)).body).toMatchObject({ carryOverMaxDays: 5, carryOverUntil: "03-31", firstYearDaysPerMonth: 1.5 });
    expect((await policy({ carryOverMaxDays: null, carryOverUntil: null }).expect(200)).body).toMatchObject({ carryOverMaxDays: null, carryOverUntil: null });
    await policy({ carryOverMaxDays: 0 }).expect(200);
    // A base de dados também recusa.
    await expect(prisma().leavePolicy.update({ where: { id: "default" }, data: { carryOverUntil: "02-30" } })).rejects.toThrow();
    await expect(prisma().leavePolicy.update({ where: { id: "default" }, data: { firstYearDaysPerMonth: 0 } })).rejects.toThrow();
  });

  it("fechar o ano: o que passa, o que caduca acima do máximo, quem tem pendentes fica, e fechar outra vez não duplica", async () => {
    await policy({ carryOverMaxDays: 10, carryOverUntil: "04-30" }).expect(200);
    await grant(2024, [[p.bruno, 22], [p.carla, 22], [p.eva, 3]]).expect(200);
    await taken(p.carla, "2024-03-04", "2024-03-08");
    const pending = (await ask(p.eva, "2024-12-02", "2024-12-02").expect(201)).body;
    // Um pendente que não desconta (formação) não deixa o Bruno por fechar.
    const training = (await prisma().leaveType.create({ data: { name: "Formação", unit: "WORKING_DAYS", requiresApproval: true, deductsBalance: false } })).id;
    await api().post("/leave/requests").set("Authorization", p.bruno.auth).send({ typeId: training, startDate: "2024-11-04", endDate: "2024-11-04" }).expect(201);

    await api().get("/leave/year-close?year=2024").set("Authorization", p.bruno.auth).expect(403);
    await closeYear(2024, p.bruno).expect(403);
    const current = Number(lisbonDay(new Date()).slice(0, 4));
    expect((await closeYear(current).expect(400)).body.message).toBe(`O ano ${current} ainda não acabou: só se fecha um ano que já terminou`);
    expect((await api().get(`/leave/year-close?year=${current}`).set("Authorization", p.eva.auth).expect(200)).body.canClose).toBe(false);

    const preview = (await api().get("/leave/year-close?year=2024").set("Authorization", p.eva.auth).expect(200)).body;
    expect(preview).toMatchObject({ year: 2024, canClose: true, carryOverMaxDays: 10, carryOverUntil: "2025-04-30" });
    expect(preview.rows.map((r: { user: { name: string }; balance: number; pending: number; carry: number; lapse: number }) => [r.user.name, r.balance, r.pending, r.carry, r.lapse])).toEqual([
      ["Bruno", 22, 0, 10, 12],
      ["Carla", 17, 0, 10, 7],
      ["Eva", 3, 1, 0, 0],
    ]);

    expect((await closeYear(2024).expect(200)).body).toEqual({ year: 2024, closed: 2, carried: 20, expired: 19, skipped: [{ id: p.eva.id, name: "Eva", pending: 1 }] });
    expect(await ledger(p.carla, 2024)).toEqual([
      ["GRANT", 22, null, null],
      ["USE", -5, null, null],
      ["CARRY_OUT", -10, "Transporte para 2025", null],
      ["EXPIRE", -7, "Fecho do ano: acima do máximo transportado (10 dias)", null],
    ]);
    expect(await ledger(p.carla, 2025)).toEqual([["CARRY_IN", 10, "Transporte de 2024", "2025-04-30"]]);
    expect(await row(p.carla, 2024)).toMatchObject({ balance: 0, carriedOut: 10, expired: 7, used: 5 });
    expect(await row(p.carla, 2025)).toMatchObject({ balance: 10, carriedIn: 10, expiring: { days: 10, on: "2025-04-30" } });

    // Outra vez: nada de novo. Um acerto depois volta a poder passar, sem passar o máximo (já passaram 10).
    expect((await closeYear(2024).expect(200)).body).toMatchObject({ closed: 0, carried: 0, expired: 0 });
    expect(await prisma().leaveLedgerEntry.count({ where: { userId: p.carla.id } })).toBe(5);
    await api().post("/leave/balances/adjust").set("Authorization", p.eva.auth).send({ userId: p.carla.id, year: 2024, days: 3, note: "Dias esquecidos" }).expect(200);
    expect((await closeYear(2024).expect(200)).body).toMatchObject({ closed: 1, carried: 0, expired: 3 });

    // Decidido o pendente, a Eva fecha (sem máximo: tudo; sem prazo: não caduca).
    await approve(p.ana, pending.id).expect(200);
    await policy({ carryOverMaxDays: null, carryOverUntil: null }).expect(200);
    expect((await closeYear(2024).expect(200)).body).toMatchObject({ closed: 1, carried: 2, expired: 0, skipped: [] });
    expect(await ledger(p.eva, 2025)).toEqual([["CARRY_IN", 2, "Transporte de 2024", null]]);

    // Com máximo 0, nada passa: tudo caduca no fecho.
    await grant(2023, [[p.bruno, 4]]).expect(200);
    await policy({ carryOverMaxDays: 0 }).expect(200);
    expect((await closeYear(2023).expect(200)).body).toMatchObject({ closed: 1, carried: 0, expired: 4 });
    expect((await ledger(p.bruno, 2023)).pop()).toEqual(["EXPIRE", -4, "Fecho do ano: os dias não gozados não passam para o ano seguinte", null]);
    // Um saldo negativo não se transporta.
    await api().post("/leave/balances/adjust").set("Authorization", p.eva.auth).send({ userId: p.bruno.id, year: 2022, days: -2, note: "A mais" }).expect(200);
    expect((await closeYear(2022).expect(200)).body).toMatchObject({ closed: 0, carried: 0, expired: 0 });
    const audit = await prisma().auditEvent.findFirst({ where: { action: "leave.year_closed" }, orderBy: { createdAt: "asc" } });
    expect(audit).toMatchObject({ actorId: p.eva.id, targetType: "leave", targetId: "2024" });
  });

  it("a caducidade dos transportados: os gozos até ao prazo comem-nos primeiro, caduca uma vez só, nunca abaixo de 0", async () => {
    await grant(2024, [[p.carla, 10], [p.bruno, 4]]).expect(200);
    await closeYear(2024).expect(200); // 10 e 4 passam, até 30/04/2025
    await grant(2025, [[p.carla, 22], [p.bruno, 22]]).expect(200);
    await taken(p.carla, "2025-02-03", "2025-02-07"); // 5 dias antes do prazo
    await taken(p.carla, "2025-06-02", "2025-06-04"); // 3 dias depois: não comem o transportado

    expect((await year().expire("2025-04-30")).idle).toBe(true); // o próprio dia do prazo ainda conta
    expect(await year().expire("2025-05-01")).toEqual({ summary: "2 transportes caducaram (9 dias)" });
    const carla = await ledger(p.carla, 2025);
    expect(carla.pop()).toEqual(["EXPIRE", -5, "Dias transportados não gozados até 30/04/2025", null]);
    const exp = await prisma().leaveLedgerEntry.findFirstOrThrow({ where: { userId: p.carla.id, kind: "EXPIRE", year: 2025 } });
    const carryIn = await prisma().leaveLedgerEntry.findFirstOrThrow({ where: { userId: p.carla.id, kind: "CARRY_IN" } });
    expect(exp.sourceId).toBe(carryIn.id);
    expect(await row(p.carla, 2025)).toMatchObject({ balance: 10 + 22 - 5 - 3 - 5, expired: 5, expiring: null });

    // O Bruno não gozou nada: caducam os 4.
    expect((await ledger(p.bruno, 2025)).pop()).toEqual(["EXPIRE", -4, "Dias transportados não gozados até 30/04/2025", null]);
    // Outra vez: nada (cada transporte caduca uma vez).
    expect((await year().expire("2025-05-02")).idle).toBe(true);
    await expect(prisma().leaveLedgerEntry.create({ data: { userId: p.carla.id, year: 2025, kind: "EXPIRE", days: -1, sourceId: carryIn.id } })).rejects.toThrow();
  });

  it("a caducidade não deixa o saldo abaixo de 0, e um transporte todo gozado não lança nada", async () => {
    await grant(2024, [[p.carla, 6], [p.bruno, 3]]).expect(200);
    await closeYear(2024).expect(200);
    // A Carla: 6 transportados e um acerto de -4 (saldo 2): caducam só 2.
    await api().post("/leave/balances/adjust").set("Authorization", p.eva.auth).send({ userId: p.carla.id, year: 2025, days: -4, note: "Correção" }).expect(200);
    // O Bruno gozou os 3 antes do prazo (com 3 do ano): nada caduca.
    await grant(2025, [[p.bruno, 3]]).expect(200);
    await taken(p.bruno, "2025-03-03", "2025-03-05", p.ana);
    expect(await year().expire("2025-05-01")).toEqual({ summary: "1 transporte caducou (2 dias)" });
    expect(await row(p.carla, 2025)).toMatchObject({ balance: 0, expired: 2 });
    expect(await row(p.bruno, 2025)).toMatchObject({ balance: 3, expired: 0 });
    expect(await prisma().leaveLedgerEntry.count({ where: { userId: p.bruno.id, kind: "EXPIRE" } })).toBe(0);
  });

  it("dois transportes no mesmo ano: o saldo que fica depois do primeiro é o teto do segundo", async () => {
    await grant(2024, [[p.carla, 5]]).expect(200);
    await closeYear(2024).expect(200); // 5 passam
    await api().post("/leave/balances/adjust").set("Authorization", p.eva.auth).send({ userId: p.carla.id, year: 2024, days: 3, note: "Esquecidos" }).expect(200);
    await closeYear(2024).expect(200); // mais 3 (outro transporte)
    expect(await prisma().leaveLedgerEntry.count({ where: { userId: p.carla.id, year: 2025, kind: "CARRY_IN" } })).toBe(2);
    await api().post("/leave/balances/adjust").set("Authorization", p.eva.auth).send({ userId: p.carla.id, year: 2025, days: -6, note: "Correção" }).expect(200);
    expect(await year().expire("2025-05-01")).toEqual({ summary: "1 transporte caducou (2 dias)" });
    expect(await row(p.carla, 2025)).toMatchObject({ balance: 0, expired: 2 });
  });

  it("pedir depois do prazo não conta com os transportados que caducam até lá", async () => {
    await grant(2024, [[p.carla, 10]]).expect(200);
    await closeYear(2024).expect(200);
    await grant(2025, [[p.carla, 2]]).expect(200); // saldo 12: 10 transportados (até 30/04) + 2
    const after = (start: string, end: string) => ask(p.carla, start, end);
    // Uma ausência aprovada que não desconta (formação, em fevereiro) não come os transportados.
    const training = (await prisma().leaveType.create({ data: { name: "Formação", unit: "WORKING_DAYS", requiresApproval: true, deductsBalance: false } })).id;
    const course = (await api().post("/leave/requests").set("Authorization", p.carla.auth).send({ typeId: training, startDate: "2025-02-03", endDate: "2025-02-07" }).expect(201)).body;
    await approve(p.bruno, course.id).expect(200);
    expect((await after("2025-06-02", "2025-06-06").expect(400)).body.message).toBe(
      "Não há dias suficientes em 2025: disponíveis 2 dias, pedidos 5 dias (10 dias transportados caducam a 30/04/2025, antes deste pedido)",
    );
    const preview = (await api().get(`/leave/preview?typeId=${ferias}&startDate=2025-06-02&endDate=2025-06-06`).set("Authorization", p.carla.auth).expect(200)).body;
    expect(preview).toMatchObject({ balance: 12, available: 2, expiring: { days: 10, on: "2025-04-30" } });
    // Antes do prazo, os transportados servem; um pedido pendente de março come-os primeiro.
    await after("2025-03-03", "2025-03-07").expect(201);
    expect((await after("2025-06-02", "2025-06-04").expect(400)).body.message).toContain("disponíveis 2 dias, pedidos 3 dias (5 dias transportados caducam a 30/04/2025");
    const june = (await after("2025-06-02", "2025-06-03").expect(201)).body;
    // Aprovar volta a ver: com o pedido de março recusado, os 5 voltam a caducar antes de junho.
    const march = (await api().get("/leave/requests?scope=mine&year=2025").set("Authorization", p.carla.auth).expect(200)).body.items.find((r: { startDate: string }) => r.startDate === "2025-03-03");
    await api().post(`/leave/requests/${march.id}/reject`).set("Authorization", p.bruno.auth).send({ note: "Não" }).expect(200);
    await approve(p.bruno, june.id).expect(200); // 12 - 10 a caducar = 2: cabe
    expect((await after("2025-06-05", "2025-06-05").expect(400)).body.message).toContain("disponíveis 0 dias");
  });

  it("o primeiro ano: a data de admissão guarda-se ao atribuir os dias e a proposta segue a política", async () => {
    expect(await row(p.carla, 2027)).toMatchObject({ hiredOn: null, proposedGrant: 22 });
    await grant(2027, [[p.carla, 18, "2027-03-15"]]).expect(200);
    expect(await row(p.carla, 2027)).toMatchObject({ hiredOn: "2027-03-15", granted: 18, proposedGrant: 18 });
    expect(await row(p.carla, 2028)).toMatchObject({ proposedGrant: 22 });
    expect(await row(p.carla, 2026)).toMatchObject({ proposedGrant: 0 });
    await policy({ firstYearDaysPerMonth: 1.5, firstYearMaxDays: 30 }).expect(200);
    expect(await row(p.carla, 2027)).toMatchObject({ proposedGrant: 13.5 });
    // Quem já tem o direito do ano fica de fora, mas a data guarda-se; `null` apaga-a; uma data que não existe, 400.
    expect((await grant(2027, [[p.carla, 20, "2027-03-01"]]).expect(200)).body).toMatchObject({ granted: 0 });
    expect(await row(p.carla, 2027)).toMatchObject({ hiredOn: "2027-03-01", granted: 18 });
    expect((await grant(2027, [[p.bruno, 22, "2027-02-30"]]).expect(400)).body.message).toBe("A data de admissão não existe");
    await grant(2027, [[p.carla, 20, null as unknown as string]]).expect(200);
    expect(await row(p.carla, 2027)).toMatchObject({ hiredOn: null });
    // A exportação dos dados do colaborador leva a data.
    await prisma().user.update({ where: { id: p.carla.id }, data: { hiredOn: new Date("2020-09-01T00:00:00Z") } });
    const exported = (await api().get(`/users/${p.carla.id}/personal-data`).set("Authorization", p.ana.auth).expect(200)).body;
    expect(exported.user.hiredOn).toBe("2020-09-01T00:00:00.000Z");
  });

  it("a saída do colaborador cancela os pendentes e os aprovados que ainda não começaram (estes devolvem os dias)", async () => {
    await grant(2031, [[p.carla, 22]]).expect(200);
    await grant(2025, [[p.carla, 22]]).expect(200);
    const started = await taken(p.carla, "2025-03-03", "2025-03-04");
    const future = await taken(p.carla, "2031-03-03", "2031-03-07");
    const pending = (await ask(p.carla, "2031-06-02", "2031-06-03").expect(201)).body;
    const preview = (await api().get(`/users/${p.carla.id}/offboarding`).set("Authorization", p.ana.auth).expect(200)).body;
    expect(preview.leaveToCancel).toBe(2);
    const res = (await api().post(`/users/${p.carla.id}/offboard`).set("Authorization", p.ana.auth).send({ reassignToId: p.bruno.id }).expect(200)).body;
    expect(res.leaveCancelled).toBe(2);
    const status = async (id: string) => (await prisma().leaveRequest.findUniqueOrThrow({ where: { id } })).status;
    expect([await status(started.id), await status(future.id), await status(pending.id)]).toEqual(["APPROVED", "CANCELLED", "CANCELLED"]);
    expect((await prisma().leaveRequest.findUniqueOrThrow({ where: { id: future.id } })).cancelledById).toBe(p.ana.id);
    expect(await row(p.carla, 2031)).toMatchObject({ balance: 22, used: 0, pending: 0 });
    expect(await row(p.carla, 2025)).toMatchObject({ used: 2 });
    const audit = await prisma().auditEvent.findFirstOrThrow({ where: { action: "user.offboarded" } });
    expect((audit.metadata as { leaveCancelled: number }).leaveCancelled).toBe(2);
    expect((await api().get(`/users/${p.carla.id}/offboarding`).set("Authorization", p.ana.auth).expect(200)).body.leaveToCancel).toBe(0);
  });
});
