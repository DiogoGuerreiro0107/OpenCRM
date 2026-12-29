import { INestApplication } from "@nestjs/common";
import { Role, TimeClockKind } from "@prisma/client";
import * as request from "supertest";
import { bearerFor, createTestApp, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { PermissionsService } from "../src/auth/permissions.service";
import { TimeClockService } from "../src/timeclock/timeclock.service";
import { lisbonDayOf, lisbonDayStart, lisbonShort, lisbonToUtc } from "../src/timeclock/timeclock-rules";

// Fase 10e1 (docs/plano-fase-10-modulos-adicionais.md): o ponto — registos, saídas esquecidas e correções.
describe("Ponto (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);

  /**
   * Ana (Administradora, SEM a área restrita) ← Bruno ← Carla ← Duarte (Leitura apenas); Eva (Backoffice: a área
   * «Ponto: gestão», sem responsável); Filipe (Comercial, sem responsável: as correções dele vão para a Eva).
   */
  type P = { id: string; auth: string };
  let p: Record<"ana" | "bruno" | "carla" | "duarte" | "eva" | "filipe", P>;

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
    await prisma().moduleSetting.create({ data: { moduleId: "ponto", enabled: true } });
    await app.get(ModulesService).reload();
    await app.get(PermissionsService).reload();
    const ana = await person("Ana", "ADMINISTRADOR");
    const bruno = await person("Bruno", "COMERCIAL", ana.id);
    const carla = await person("Carla", "TECNICO", bruno.id);
    const duarte = await person("Duarte", "LEITURA_APENAS", carla.id);
    p = { ana, bruno, carla, duarte, eva: await person("Eva", "BACKOFFICE"), filipe: await person("Filipe", "COMERCIAL") };
  });

  afterAll(async () => {
    await prisma().moduleSetting.deleteMany();
    await prisma().permissionSetting.deleteMany();
    await app.get(PermissionsService).reload();
    await app.close();
  });

  const HOUR = 3_600_000;
  /** Há `h` horas, ao minuto. */
  const ago = (h: number) => new Date(Math.floor((Date.now() - h * HOUR) / 60_000) * 60_000);
  const day = (n: number) => new Date(Date.parse(`${lisbonDayOf(new Date())}T12:00:00Z`) - n * 24 * HOUR).toISOString().slice(0, 10);
  const yesterday = () => day(1);
  /** Dia e hora de Lisboa → o instante. */
  const lis = (d: string, time: string) => lisbonToUtc(d, time) as Date;
  /** Um registo posto diretamente (o passado não se regista pela API: a hora é sempre a do servidor). */
  const put = (who: P, kind: TimeClockKind, at: Date) => prisma().timeClockEntry.create({ data: { userId: who.id, kind, at, source: "WEB", createdById: who.id } });
  const punch = (who: P, kind: string) => api().post("/timeclock/punch").set("Authorization", who.auth).send({ kind });
  const status = async (who: P) => (await api().get("/timeclock/status").set("Authorization", who.auth).expect(200)).body;
  const correct = (who: P, body: Record<string, unknown>) => api().post("/timeclock/corrections").set("Authorization", who.auth).send({ reason: "Esqueci-me", ...body });
  const approve = (who: P, id: string, note?: string) => api().post(`/timeclock/corrections/${id}/approve`).set("Authorization", who.auth).send(note ? { note } : {});
  const days = (who: P, of: P, from: string, to = from) => api().get(`/timeclock/days?userId=${of.id}&from=${from}&to=${to}`).set("Authorization", who.auth);
  const entries = (who: P) => prisma().timeClockEntry.findMany({ where: { userId: who.id }, orderBy: [{ at: "asc" }, { id: "asc" }] });
  const notes = (who: P) => prisma().notification.findMany({ where: { userId: who.id }, orderBy: { createdAt: "asc" } });

  it("com o módulo desligado, nada responde (404)", async () => {
    await prisma().moduleSetting.update({ where: { moduleId: "ponto" }, data: { enabled: false } });
    await app.get(ModulesService).reload();
    await api().get("/timeclock/status").set("Authorization", p.carla.auth).expect(404);
    await punch(p.carla, "IN").expect(404);
    await api().get("/timeclock/policy").set("Authorization", p.eva.auth).expect(404);
    await api().get("/custom-fields?entityType=TIMECLOCK_CORRECTION").set("Authorization", p.ana.auth).expect(404);
    expect(await app.get(TimeClockService).closeForgotten()).toEqual({ idle: true, summary: "Nada a marcar" });
  });

  it("registar: a hora do servidor, a sequência, o mesmo minuto e Leitura apenas também regista", async () => {
    expect(await status(p.duarte)).toMatchObject({ state: "OFF", allowed: ["IN"], forgotten: false, today: { workedMinutes: 0 } });
    const before = Date.now();
    expect((await punch(p.duarte, "IN").expect(200)).body).toMatchObject({ state: "WORKING", allowed: ["BREAK_START", "OUT"] });
    const [first] = await entries(p.duarte);
    expect(first).toMatchObject({ kind: "IN", source: "WEB", createdById: p.duarte.id, correctionId: null });
    expect(first.at.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect((await punch(p.duarte, "IN").expect(409)).body.message).toBe(`Já tens uma entrada às ${lisbonShort(first.at)}`);
    // Mais um registo no mesmo minuto recusa-se (um duplo toque).
    expect((await punch(p.duarte, "OUT").expect(409)).body.message).toContain("dois registos não ficam no mesmo minuto");
    await punch(p.duarte, "VOLTAR").expect(400);

    await put(p.bruno, "IN", ago(3));
    await put(p.bruno, "BREAK_START", ago(1));
    expect((await punch(p.bruno, "BREAK_START").expect(409)).body.message).toBe(`Estás em pausa desde ${lisbonShort(ago(1))}: regista primeiro o regresso`);
    expect((await punch(p.bruno, "BREAK_END").expect(200)).body).toMatchObject({ state: "WORKING" });
    expect((await punch(p.carla, "OUT").expect(409)).body.message).toBe("Não tens uma entrada aberta");
    expect((await punch(p.carla, "BREAK_END").expect(409)).body.message).toBe("Não tens uma entrada aberta: regista primeiro a entrada");

    await put(p.filipe, "IN", ago(2));
    const out = (await punch(p.filipe, "OUT").expect(200)).body;
    expect(out).toMatchObject({ state: "OFF", allowed: ["IN"] });
    // Se as duas horas atravessarem a meia-noite de Lisboa, o turno conta ontem.
    if (lisbonDayOf(ago(2)) === lisbonDayOf(new Date())) expect(out.today.workedMinutes).toBeGreaterThanOrEqual(119);
  });

  it("dois toques ao mesmo tempo: passa um", async () => {
    const results = await Promise.all([punch(p.carla, "IN"), punch(p.carla, "IN"), punch(p.carla, "IN")]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await entries(p.carla)).toHaveLength(1);
    // A saída por registar não se regista à mão.
    await punch(p.carla, "MISSING_OUT").expect(400);
    // Um registo tirado por uma correção já não conta: volta a estar fora.
    const [wrong] = await entries(p.carla);
    expect((await correct(p.bruno, { userId: p.carla.id, replacesEntryId: wrong.id }).expect(201)).body.status).toBe("APPROVED");
    expect(await status(p.carla)).toMatchObject({ state: "OFF", allowed: ["IN"] });

    // A linha da pessoa fica fechada: um registo que outra transação ainda está a gravar já conta.
    let release!: () => void;
    let isLocked!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const locked = new Promise<void>((r) => (isLocked = r));
    const other = prisma().$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${p.filipe.id} FOR UPDATE`;
        await tx.timeClockEntry.create({ data: { userId: p.filipe.id, kind: "IN", at: ago(1), source: "WEB", createdById: p.filipe.id } });
        isLocked();
        await held;
      },
      { timeout: 10_000 },
    );
    await locked;
    const waiting = punch(p.filipe, "IN").then((r) => r);
    await new Promise((r) => setTimeout(r, 300));
    release();
    await other;
    expect((await waiting).status).toBe(409);
  });

  it("um turno esquecido: só se entra (marca a saída por registar), e a tarefa agendada marca os outros", async () => {
    const carlaIn = ago(20);
    await put(p.carla, "IN", carlaIn);
    expect(await status(p.carla)).toMatchObject({ state: "WORKING", forgotten: true, allowed: ["IN"] });
    expect((await punch(p.carla, "OUT").expect(400)).body.message).toBe(`O turno de ${lisbonShort(carlaIn)} ficou sem saída: pede uma correção`);
    await punch(p.carla, "IN").expect(200);
    const carla = await entries(p.carla);
    expect(carla.map((e) => [e.kind, e.source])).toEqual([["IN", "WEB"], ["MISSING_OUT", "SYSTEM"], ["IN", "WEB"]]);
    // A marca fica no fim do tempo máximo (16 horas): não é uma hora de saída.
    expect(carla[1].at.getTime()).toBe(carlaIn.getTime() + 16 * HOUR);
    expect(carla[1].createdById).toBeNull();
    expect(await notes(p.carla)).toEqual([]); // foi ela que entrou

    // A tarefa: o Bruno (17 horas), o Duarte (20 horas, com uma pausa há 3: a marca fica logo a seguir), não o Filipe.
    await put(p.bruno, "IN", ago(17));
    await put(p.duarte, "IN", ago(20));
    const pause = await put(p.duarte, "BREAK_START", ago(3));
    await put(p.filipe, "IN", ago(2));
    const now = new Date();
    expect(await app.get(TimeClockService).closeForgotten(now)).toEqual({ summary: "2 saídas por registar" });
    expect((await entries(p.bruno)).map((e) => e.kind)).toEqual(["IN", "MISSING_OUT"]);
    expect((await entries(p.duarte))[2]).toMatchObject({ kind: "MISSING_OUT", at: new Date(pause.at.getTime() + 60_000) });
    expect((await entries(p.filipe)).map((e) => e.kind)).toEqual(["IN"]);
    expect((await notes(p.bruno)).map((n) => [n.type, n.title, n.link])).toEqual([["TIMECLOCK_MISSING_OUT", "Saída por registar", `/ponto?dia=${lisbonDayOf(ago(17))}`]]);
    expect(await app.get(TimeClockService).closeForgotten(now)).toEqual({ idle: true, summary: "Nada a marcar" });
    // Os dias: o troço sem saída não conta.
    const bruno = (await days(p.bruno, p.bruno, lisbonDayOf(ago(17))).expect(200)).body;
    expect(bruno.days[0]).toMatchObject({ missingOut: true, open: false, workedMinutes: 0 });
  });

  it("correções: acrescentar, aprovar (hierarquia), a própria não decide, e os dias contam", async () => {
    const d = yesterday();
    const addIn = (await correct(p.carla, { kind: "IN", day: d, time: "09:00" }).expect(201)).body;
    expect(addIn).toMatchObject({ form: "ADD", status: "PENDING", newKind: "IN", day: d, canDecide: false, canCancel: true, user: { name: "Carla" } });
    expect((await notes(p.bruno)).map((n) => [n.type, n.title, n.link])).toEqual([["TIMECLOCK_CORRECTION_REQUESTED", "Correção do ponto: Carla", `/ponto?correcao=${addIn.id}`]]);
    expect(await notes(p.eva)).toEqual([]); // a Carla tem responsável
    expect((await approve(p.carla, addIn.id).expect(403)).body.message).toBe("Não podes decidir as tuas próprias correções");
    expect((await approve(p.bruno, addIn.id).expect(200)).body).toMatchObject({ status: "APPROVED", decidedBy: { name: "Bruno" } });
    const created = await prisma().timeClockEntry.findFirstOrThrow({ where: { correctionId: addIn.id } });
    expect(created).toMatchObject({ kind: "IN", source: "CORRECTION", createdById: p.bruno.id, userId: p.carla.id });
    expect((await notes(p.carla)).map((n) => n.title)).toEqual(["Correção do ponto aprovada"]);
    expect(await prisma().auditEvent.findFirstOrThrow({ where: { action: "timeclock.correction_applied" } })).toMatchObject({
      actorId: p.bruno.id,
      targetId: addIn.id,
      metadata: { userId: p.carla.id, mode: "approved", form: "ADD" },
    });

    // A saída, aprovada pela Administradora (está acima do Bruno na hierarquia).
    const addOut = (await correct(p.carla, { kind: "OUT", day: d, time: "18:00" }).expect(201)).body;
    await approve(p.ana, addOut.id).expect(200);
    const view = (await days(p.carla, p.carla, d).expect(200)).body;
    expect(view.days).toHaveLength(1);
    expect(view.days[0]).toMatchObject({ day: d, workedMinutes: 540, breakMinutes: 0, open: false, missingOut: false, pendingCorrections: 0 });
    expect(view.days[0].entries.map((e: { kind: string; source: string }) => [e.kind, e.source])).toEqual([["IN", "CORRECTION"], ["OUT", "CORRECTION"]]);
    expect(view).toMatchObject({ canRequest: true, canCorrect: false, totalWorkedMinutes: 540 });
  });

  it("correções: mudar, tirar, a saída por registar, uma pendente por registo e validar outra vez ao aprovar", async () => {
    const d = yesterday();
    await put(p.carla, "IN", lis(d, "09:00"));
    const pauseStart = await put(p.carla, "BREAK_START", lis(d, "12:00"));
    await put(p.carla, "BREAK_END", lis(d, "13:00"));
    const out = await put(p.carla, "OUT", lis(d, "18:00"));

    // Só os dias pedidos: o dia seguinte (lido para apanhar as saídas dos turnos da noite) fica de fora.
    expect((await days(p.carla, p.carla, day(2)).expect(200)).body.days).toEqual([]);
    const change = (await correct(p.carla, { replacesEntryId: out.id, kind: "OUT", day: d, time: "17:30" }).expect(201)).body;
    expect(change).toMatchObject({ form: "CHANGE", replacesEntry: { id: out.id, kind: "OUT" } });
    expect((await correct(p.carla, { replacesEntryId: out.id, kind: "OUT", day: d, time: "17:45" }).expect(409)).body.message).toBe("Já há uma correção pendente deste registo");
    await approve(p.bruno, change.id).expect(200);
    expect((await correct(p.carla, { replacesEntryId: out.id, reason: "x" }).expect(400)).body.message).toBe("Este registo já foi corrigido");
    const view = (await days(p.carla, p.carla, d).expect(200)).body.days[0];
    expect(view.workedMinutes).toBe(8 * 60 + 30 - 60);
    // O substituído aparece, marcado.
    expect(view.entries.find((e: { id: string }) => e.id === out.id)).toMatchObject({ replacedByCorrectionId: change.id });

    // Tirar só a pausa deixaria um regresso sem pausa.
    expect((await correct(p.carla, { replacesEntryId: pauseStart.id }).expect(400)).body.message).toContain("A correção deixaria o ponto inválido");
    await correct(p.carla, { replacesEntryId: pauseStart.id, kind: "IN", day: d, time: "12:00" }).expect(400);
    await correct(p.carla, { kind: "IN", day: d, time: "10:00" }).expect(400); // já está a trabalhar

    // Saída por registar: só se corrige com a hora da saída.
    await put(p.bruno, "IN", lisbonDayStart(d));
    const missing = await prisma().timeClockEntry.create({ data: { userId: p.bruno.id, kind: "MISSING_OUT", at: new Date(lisbonDayStart(d).getTime() + 16 * HOUR), source: "SYSTEM" } });
    expect((await correct(p.bruno, { replacesEntryId: missing.id }).expect(400)).body.message).toBe("Uma saída por registar só se corrige com a hora da saída");
    await correct(p.bruno, { replacesEntryId: missing.id, kind: "BREAK_START", day: d, time: "10:00" }).expect(400);
    // Um turno não passa de 16 horas (da meia-noite às 16:01).
    expect((await correct(p.bruno, { replacesEntryId: missing.id, kind: "OUT", day: d, time: "16:01" }).expect(400)).body.message).toContain("passa de 16 horas");
    const fix = (await correct(p.bruno, { replacesEntryId: missing.id, kind: "OUT", day: d, time: "08:15" }).expect(201)).body;
    await approve(p.ana, fix.id).expect(200);
    expect((await days(p.bruno, p.bruno, d).expect(200)).body.days[0]).toMatchObject({ missingOut: false, workedMinutes: 8 * 60 + 15 });

    // Duas pendentes válidas sozinhas, incompatíveis juntas: a segunda falha ao aprovar.
    const two = day(2);
    const a = (await correct(p.duarte, { kind: "IN", day: two, time: "08:00" }).expect(201)).body;
    const b = (await correct(p.duarte, { kind: "IN", day: two, time: "08:30" }).expect(201)).body;
    await approve(p.carla, a.id).expect(200);
    expect((await approve(p.carla, b.id).expect(400)).body.message).toContain("A correção deixaria o ponto inválido");
    expect((await prisma().timeClockCorrection.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("PENDING");
  });

  it("os limites: o futuro, a mudança da hora, os dias para trás (só para o próprio) e a forma", async () => {
    const tomorrow = day(-1);
    expect((await correct(p.carla, { kind: "IN", day: tomorrow, time: "09:00" }).expect(400)).body.message).toBe("Não se regista uma hora que ainda não chegou");
    expect((await correct(p.carla, { kind: "IN", day: "2026-03-29", time: "01:30" }).expect(400)).body.message).toBe("As 01:30 não existem nesse dia (mudança da hora)");
    expect((await correct(p.carla, { kind: "IN", day: "2026-02-30", time: "09:00" }).expect(400)).body.message).toBe("A data não existe");
    expect((await correct(p.carla, { kind: "IN", day: day(40), time: "09:00" }).expect(400)).body.message).toBe("Só pedes correções dos últimos 31 dias: fala com o teu responsável");
    await correct(p.carla, { kind: "IN", day: day(31), time: "09:00" }).expect(201);
    // O limite conta também o dia do registo que se corrige.
    const old = await put(p.carla, "IN", lis(day(45), "09:00"));
    await put(p.carla, "OUT", lis(day(45), "17:00"));
    expect((await correct(p.carla, { replacesEntryId: old.id, kind: "IN", day: day(30), time: "09:00" }).expect(400)).body.message).toContain("últimos 31 dias");
    // Quem decide não tem o limite (e fica logo aprovada).
    expect((await correct(p.bruno, { userId: p.carla.id, kind: "IN", day: day(40), time: "09:00" }).expect(201)).body).toMatchObject({ status: "APPROVED" });
    expect((await correct(p.bruno, { userId: p.carla.id, kind: "OUT", day: day(40), time: "17:00" }).expect(201)).body.status).toBe("APPROVED");
    // A forma.
    expect((await correct(p.carla, {}).expect(400)).body.message).toBe("Escolhe o registo a corrigir ou o que acrescentar");
    await correct(p.carla, { kind: "IN", day: day(1) }).expect(400);
    await correct(p.carla, { kind: "MISSING_OUT", day: day(1), time: "09:00" }).expect(400);
    await correct(p.carla, { kind: "IN", day: day(1), time: "09:00", reason: "   " }).expect(400);
    expect((await correct(p.carla, { day: day(1), time: "09:00", replacesEntryId: "00000000-0000-4000-8000-000000000000" }).expect(400)).body.message).toBe("Indica o tipo do registo");
    expect((await correct(p.carla, { replacesEntryId: "00000000-0000-4000-8000-000000000000" }).expect(404)).body.message).toBe("Registo não encontrado");
    // O registo de outra pessoa é como se não existisse.
    const other = await put(p.duarte, "IN", ago(1));
    await correct(p.carla, { replacesEntryId: other.id }).expect(404);
    // Sem limite na política.
    await api().put("/timeclock/policy").set("Authorization", p.eva.auth).send({ maxShiftHours: 16, correctionMaxDays: null }).expect(200);
    await correct(p.carla, { kind: "BREAK_START", day: day(40), time: "12:00" }).expect(201);
  });

  it("quem decide e quem é avisado: a área restrita, sem o Administrador por omissão", async () => {
    const f = (await correct(p.filipe, { kind: "IN", day: yesterday(), time: "09:00" }).expect(201)).body;
    expect((await notes(p.eva)).map((n) => n.type)).toEqual(["TIMECLOCK_CORRECTION_REQUESTED"]);
    expect(await notes(p.ana)).toEqual([]);
    await approve(p.ana, f.id).expect(404); // o Administrador não vê o ponto de quem não está abaixo dele
    await api().get(`/timeclock/corrections/${f.id}`).set("Authorization", p.bruno.auth).expect(404);
    expect((await api().get(`/timeclock/corrections/${f.id}`).set("Authorization", p.eva.auth).expect(200)).body).toMatchObject({ canDecide: true, canCancel: false });
    expect((await api().get("/timeclock/corrections/to-decide").set("Authorization", p.eva.auth).expect(200)).body.map((c: { id: string }) => c.id)).toEqual([f.id]);
    expect((await api().get("/timeclock/corrections/to-decide").set("Authorization", p.ana.auth).expect(200)).body).toEqual([]);
    expect((await api().post(`/timeclock/corrections/${f.id}/reject`).set("Authorization", p.eva.auth).send({}).expect(400)).body.message).toBe("Indica o motivo da recusa");
    await api().post(`/timeclock/corrections/${f.id}/reject`).set("Authorization", p.eva.auth).send({ note: "Estava de férias" }).expect(200);
    expect((await notes(p.filipe)).map((n) => [n.title, n.body])).toEqual([["Correção do ponto recusada", expect.stringContaining("recusada por Eva: Estava de férias")]]);
    await approve(p.eva, f.id).expect(400);

    // A Eva não tem quem decida as dela: fica pendente e ninguém é avisado.
    expect((await status(p.eva)).hasDeciders).toBe(false);
    expect((await status(p.filipe)).hasDeciders).toBe(true);
    const e = (await correct(p.eva, { kind: "IN", day: yesterday(), time: "09:00" }).expect(201)).body;
    expect(e.status).toBe("PENDING");
    expect(await prisma().notification.count({ where: { type: "TIMECLOCK_CORRECTION_REQUESTED" } })).toBe(1); // só a do Filipe

    // O Administrador dá-se a área (a área restrita aceita-o, e aceita ficar sem ele); fica na auditoria.
    await api().patch("/permissions/companies").set("Authorization", p.ana.auth).send({ roles: ["COMERCIAL"] }).expect(400);
    await api().patch("/permissions/timeclock").set("Authorization", p.ana.auth).send({ roles: ["ADMINISTRADOR", "BACKOFFICE"] }).expect(200);
    expect((await api().get("/permissions").set("Authorization", p.ana.auth).expect(200)).body.find((a: { area: string }) => a.area === "timeclock")).toMatchObject({ restricted: true, defaultRoles: ["BACKOFFICE"] });
    expect(await prisma().auditEvent.count({ where: { action: "permission.updated", targetId: "timeclock" } })).toBe(1);
    await approve(p.ana, e.id).expect(200);
    await api().patch("/permissions/timeclock").set("Authorization", p.ana.auth).send({ roles: ["BACKOFFICE"] }).expect(200);
    await api().get(`/timeclock/corrections/${e.id}`).set("Authorization", p.ana.auth).expect(404);
  });

  it("corrigir em nome de outra pessoa: fica aprovada, avisa a pessoa e fica na auditoria", async () => {
    const c = (await correct(p.bruno, { userId: p.duarte.id, kind: "IN", day: yesterday(), time: "08:00", reason: "Entrou comigo" }).expect(201)).body;
    expect(c).toMatchObject({ status: "APPROVED", requestedBy: { name: "Bruno" }, decidedBy: { name: "Bruno" }, canCancel: false });
    expect(await prisma().timeClockEntry.count({ where: { userId: p.duarte.id, source: "CORRECTION" } })).toBe(1);
    expect((await notes(p.duarte)).map((n) => [n.type, n.title])).toEqual([["TIMECLOCK_CORRECTION_DECIDED", "O teu ponto foi corrigido"]]);
    expect((await prisma().auditEvent.findFirstOrThrow({ where: { action: "timeclock.correction_applied" } })).metadata).toMatchObject({ mode: "direct", userId: p.duarte.id });
    // Quem não decide as correções da pessoa não a vê.
    expect((await correct(p.carla, { userId: p.bruno.id, kind: "IN", day: yesterday(), time: "08:00" }).expect(404)).body.message).toBe("Pessoa não encontrada");
    await correct(p.ana, { userId: p.filipe.id, kind: "IN", day: yesterday(), time: "08:00" }).expect(404);
    await correct(p.eva, { userId: p.filipe.id, kind: "IN", day: yesterday(), time: "08:00" }).expect(201);
  });

  it("cancelar: só quem pediu, enquanto pendente", async () => {
    const c = (await correct(p.carla, { kind: "IN", day: yesterday(), time: "09:00" }).expect(201)).body;
    expect((await api().post(`/timeclock/corrections/${c.id}/cancel`).set("Authorization", p.bruno.auth).expect(403)).body.message).toBe("Só quem pediu cancela a correção");
    await api().post(`/timeclock/corrections/${c.id}/cancel`).set("Authorization", p.filipe.auth).expect(404);
    expect((await api().post(`/timeclock/corrections/${c.id}/cancel`).set("Authorization", p.carla.auth).expect(200)).body).toMatchObject({ status: "CANCELLED", canCancel: false, canDecide: false });
    await api().post(`/timeclock/corrections/${c.id}/cancel`).set("Authorization", p.carla.auth).expect(400);
    await approve(p.bruno, c.id).expect(400);
    // Cancelada, o registo pode voltar a ter uma correção.
    const e = await put(p.carla, "IN", ago(30));
    const first = (await correct(p.carla, { replacesEntryId: e.id }).expect(201)).body;
    await api().post(`/timeclock/corrections/${first.id}/cancel`).set("Authorization", p.carla.auth).expect(200);
    await correct(p.carla, { replacesEntryId: e.id }).expect(201);
  });

  it("quem vê: o próprio, a equipa e a área; o Administrador sem a área não; ler outra pessoa fica na auditoria (uma vez por dia)", async () => {
    const d = yesterday();
    await put(p.duarte, "IN", new Date(lisbonDayStart(d).getTime() + 9 * HOUR));
    await put(p.filipe, "IN", new Date(lisbonDayStart(d).getTime() + 9 * HOUR));
    await days(p.duarte, p.duarte, d).expect(200);
    expect(await prisma().auditEvent.count({ where: { action: "timeclock.viewed" } })).toBe(0);
    const team = (await days(p.carla, p.duarte, d).expect(200)).body;
    expect(team).toMatchObject({ user: { name: "Duarte" }, canRequest: false, canCorrect: true });
    await days(p.carla, p.duarte, d).expect(200);
    await days(p.ana, p.duarte, d).expect(200);
    await days(p.duarte, p.carla, d).expect(404);
    await days(p.ana, p.filipe, d).expect(404);
    await days(p.eva, p.filipe, d).expect(200);
    const viewed = await prisma().auditEvent.findMany({ where: { action: "timeclock.viewed" }, orderBy: { createdAt: "asc" } });
    expect(viewed.map((v) => [v.actorId, v.targetId, v.targetType])).toEqual([
      [p.carla.id, p.duarte.id, "user"],
      [p.ana.id, p.duarte.id, "user"],
      [p.eva.id, p.filipe.id, "user"],
    ]);
    expect(viewed[0].metadata).toEqual({ from: d, to: d });

    const names = async (who: P) => (await api().get("/timeclock/people").set("Authorization", who.auth).expect(200)).body.map((u: { name: string }) => u.name);
    expect(await names(p.duarte)).toEqual(["Duarte"]);
    expect(await names(p.bruno)).toEqual(["Bruno", "Carla", "Duarte"]);
    expect(await names(p.ana)).toEqual(["Ana", "Bruno", "Carla", "Duarte"]);
    expect(await names(p.eva)).toEqual(["Eva", "Ana", "Bruno", "Carla", "Duarte", "Filipe"]);

    await correct(p.duarte, { kind: "OUT", day: d, time: "17:00" }).expect(201);
    await correct(p.filipe, { kind: "OUT", day: d, time: "17:00" }).expect(201);
    const list = async (who: P, scope: string) => (await api().get(`/timeclock/corrections?scope=${scope}`).set("Authorization", who.auth).expect(200)).body.items.map((c: { user: { name: string } }) => c.user.name);
    expect(await list(p.bruno, "team")).toEqual(["Duarte"]);
    expect(await list(p.duarte, "mine")).toEqual(["Duarte"]);
    expect(await list(p.eva, "all")).toEqual(["Filipe", "Duarte"]);
    await api().get("/timeclock/corrections?scope=all").set("Authorization", p.ana.auth).expect(403);
    // Os períodos.
    await api().get(`/timeclock/days?from=${day(70)}&to=${d}`).set("Authorization", p.duarte.auth).expect(400);
    await api().get(`/timeclock/days?from=${d}&to=${day(3)}`).set("Authorization", p.duarte.auth).expect(400);
  });

  it("a política: todos leem, só a área restrita altera (o Administrador não)", async () => {
    expect((await api().get("/timeclock/policy").set("Authorization", p.duarte.auth).expect(200)).body).toEqual({ maxShiftHours: 16, correctionMaxDays: 31 });
    await api().put("/timeclock/policy").set("Authorization", p.bruno.auth).send({ maxShiftHours: 12 }).expect(403);
    await api().put("/timeclock/policy").set("Authorization", p.ana.auth).send({ maxShiftHours: 12 }).expect(403);
    expect((await api().put("/timeclock/policy").set("Authorization", p.eva.auth).send({ maxShiftHours: 12 }).expect(200)).body).toEqual({ maxShiftHours: 12, correctionMaxDays: 31 });
    expect((await api().put("/timeclock/policy").set("Authorization", p.eva.auth).send({ maxShiftHours: 3 }).expect(400)).body.message).toEqual(["Um turno tem de poder durar pelo menos 4 horas"]);
    await api().put("/timeclock/policy").set("Authorization", p.eva.auth).send({ maxShiftHours: 12.5 }).expect(400);
    // O máximo novo vale logo: 13 horas já é um esquecimento.
    await put(p.carla, "IN", ago(13));
    expect(await status(p.carla)).toMatchObject({ forgotten: true, policy: { maxShiftHours: 12 } });
  });

  it("campos personalizados e regras: escreve quem pediu (pendente) e a área; leem os que veem a correção", async () => {
    const field = (await api().post("/custom-fields").set("Authorization", p.ana.auth).send({ entityType: "TIMECLOCK_CORRECTION", fieldLabel: "Testemunha", fieldType: "TEXT" }).expect(201)).body;
    const c = (await correct(p.carla, { kind: "IN", day: yesterday(), time: "09:00" }).expect(201)).body;
    const setValue = (who: P, value: string) =>
      api().post("/custom-fields/values").set("Authorization", who.auth).send({ entityType: "TIMECLOCK_CORRECTION", entityId: c.id, values: [{ customFieldId: field.id, value }] });
    await setValue(p.carla, "Bruno").expect(201);
    await setValue(p.filipe, "Eu").expect(404);
    await setValue(p.bruno, "Ana").expect(403);
    await approve(p.bruno, c.id).expect(200);
    await setValue(p.carla, "Outro").expect(403);
    await setValue(p.eva, "Ana").expect(201);
    expect((await api().get(`/custom-fields/values?entityType=TIMECLOCK_CORRECTION&entityId=${c.id}`).set("Authorization", p.bruno.auth).expect(200)).body).toEqual([{ customFieldId: field.id, value: "Ana" }]);
    await api().get(`/custom-fields/values?entityType=TIMECLOCK_CORRECTION&entityId=${c.id}`).set("Authorization", p.duarte.auth).expect(404);
    // O Administrador não vê as correções de quem não está abaixo dele.
    const f = (await correct(p.filipe, { kind: "IN", day: yesterday(), time: "09:00" }).expect(201)).body;
    await api().get(`/custom-fields/values?entityType=TIMECLOCK_CORRECTION&entityId=${f.id}`).set("Authorization", p.ana.auth).expect(404);
    await api().get(`/custom-fields/values?entityType=TIMECLOCK_CORRECTION&entityId=${f.id}`).set("Authorization", p.eva.auth).expect(200);
    // Regra do motivo: «Maiúscula no início».
    await api().put("/field-rules/TIMECLOCK_CORRECTION/reason").set("Authorization", p.ana.auth).send({ rules: { case: "SENTENCES" } }).expect(200);
    expect((await correct(p.filipe, { kind: "IN", day: day(2), time: "09:00", reason: "saí tarde" }).expect(201)).body.reason).toBe("Saí tarde");
  });

  it("a exportação do colaborador leva o ponto (e quem o leu)", async () => {
    await correct(p.carla, { kind: "IN", day: day(3), time: "09:00", reason: "Esqueci" }).expect(201);
    await put(p.carla, "IN", ago(5));
    await days(p.bruno, p.carla, day(3)).expect(200);
    const res = (await api().get(`/users/${p.carla.id}/personal-data`).set("Authorization", p.ana.auth).expect(200)).body;
    const data = res.data ?? res;
    expect(data.timeclock.entries).toEqual([expect.objectContaining({ kind: "IN", source: "WEB" })]);
    expect(data.timeclock.corrections).toEqual(expect.arrayContaining([expect.objectContaining({ newKind: "IN", reason: "Esqueci", status: "PENDING" })]));
    expect(data.audit.aboutUser).toEqual(expect.arrayContaining([expect.objectContaining({ action: "timeclock.viewed", actorName: "Bruno" })]));
  });

  it("a base de dados: os registos não se alteram nem se apagam, as formas e uma correção por registo", async () => {
    const e = await put(p.carla, "IN", ago(2));
    await expect(prisma().timeClockEntry.update({ where: { id: e.id }, data: { at: ago(3) } })).rejects.toThrow(/não se alteram nem se apagam/);
    await expect(prisma().timeClockEntry.delete({ where: { id: e.id } })).rejects.toThrow(/não se alteram nem se apagam/);
    await expect(prisma().timeClockEntry.create({ data: { userId: p.carla.id, kind: "OUT", at: ago(1), source: "SYSTEM" } })).rejects.toThrow(/TimeClockEntry_origem_check/);
    await expect(prisma().timeClockEntry.create({ data: { userId: p.carla.id, kind: "MISSING_OUT", at: ago(1), source: "WEB" } })).rejects.toThrow(/TimeClockEntry_origem_check/);
    await expect(prisma().timeClockEntry.create({ data: { userId: p.carla.id, kind: "OUT", at: ago(1), source: "CORRECTION" } })).rejects.toThrow(/TimeClockEntry_origem_check/);
    const base = { userId: p.carla.id, reason: "x", requestedById: p.carla.id };
    await expect(prisma().timeClockCorrection.create({ data: { ...base } })).rejects.toThrow(/TimeClockCorrection_forma_check/);
    await expect(prisma().timeClockCorrection.create({ data: { ...base, newKind: "IN" } })).rejects.toThrow(/TimeClockCorrection_forma_check/);
    await expect(prisma().timeClockCorrection.create({ data: { ...base, newKind: "MISSING_OUT", newAt: ago(1) } })).rejects.toThrow(/TimeClockCorrection_forma_check/);
    // O motivo em branco (a regra do campo apanha-o antes; o CHECK fica por baixo).
    await expect(prisma().$executeRaw`INSERT INTO "TimeClockCorrection" ("id", "userId", "replacesEntryId", "reason", "requestedById") VALUES (gen_random_uuid()::text, ${p.carla.id}, ${e.id}, ' ', ${p.carla.id})`).rejects.toThrow(/TimeClockCorrection_forma_check/);
    await prisma().timeClockCorrection.create({ data: { ...base, replacesEntryId: e.id } });
    await expect(prisma().timeClockCorrection.create({ data: { ...base, replacesEntryId: e.id, status: "APPROVED" } })).rejects.toThrow(/TimeClockCorrection_um_por_registo|Unique constraint/);
    await prisma().timeClockCorrection.create({ data: { ...base, replacesEntryId: e.id, status: "REJECTED" } });
  });
});
