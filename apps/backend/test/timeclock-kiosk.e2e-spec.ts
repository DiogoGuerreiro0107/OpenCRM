import { INestApplication } from "@nestjs/common";
import { Role } from "@prisma/client";
import { ThrottlerStorage, ThrottlerStorageService } from "@nestjs/throttler";
import * as bcrypt from "bcrypt";
import { createHash, randomUUID } from "node:crypto";
import * as request from "supertest";
import { bearerFor, createTestApp, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { PermissionsService } from "../src/auth/permissions.service";
import { lisbonDayOf } from "../src/timeclock/timeclock-rules";

// Fase 10e3 (docs/plano-fase-10-modulos-adicionais.md): o quiosque do ponto com PIN.
describe("Ponto: quiosque com PIN (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);

  /**
   * Ana (Administradora, SEM a área restrita) ← Bruno ← Carla ← Duarte (Leitura apenas); Eva (Backoffice: a área
   * «Ponto: gestão»); Filipe (Comercial, não está no quiosque); Gil (Técnico, desativado).
   */
  type P = { id: string; auth: string };
  let p: Record<"ana" | "bruno" | "carla" | "duarte" | "eva" | "filipe" | "gil", P>;
  /** A password da conta (só deste ficheiro), para definir o PIN. */
  const PASSWORD = "Conta-Quiosque-1";
  let passwordHash: string;

  const person = async (name: string, role: Role, managerId: string | null = null, active = true) => {
    const u = await prisma().user.create({ data: { email: `${name.toLowerCase()}@e2e.test`, name, role, passwordHash, managerId, active } });
    return { id: u.id, auth: await bearerFor(app, u) };
  };
  const enable = async (...ids: string[]) => {
    await prisma().moduleSetting.deleteMany();
    await prisma().moduleSetting.createMany({ data: ids.map((moduleId) => ({ moduleId, enabled: true })) });
    await app.get(ModulesService).reload();
  };
  /** O limite por endereço é por minuto: cada teste começa do zero (a memória do limitador guarda os toques à parte). */
  const clearThrottle = () => {
    const storage = app.get<ThrottlerStorageService>(ThrottlerStorage) as unknown as { storage: Map<string, unknown>; hitExpirations?: Map<string, unknown> };
    storage.storage.clear();
    storage.hitExpirations?.clear();
  };

  beforeAll(async () => {
    app = await createTestApp();
    passwordHash = await bcrypt.hash(PASSWORD, 4);
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await enable("ponto");
    await app.get(PermissionsService).reload();
    clearThrottle();
    const ana = await person("Ana", "ADMINISTRADOR");
    const bruno = await person("Bruno", "COMERCIAL", ana.id);
    const carla = await person("Carla", "TECNICO", bruno.id);
    const duarte = await person("Duarte", "LEITURA_APENAS", carla.id);
    p = { ana, bruno, carla, duarte, eva: await person("Eva", "BACKOFFICE"), filipe: await person("Filipe", "COMERCIAL"), gil: await person("Gil", "TECNICO", null, false) };
  });

  afterAll(async () => {
    await prisma().moduleSetting.deleteMany();
    await app.close();
  });

  const as = (who: P) => ({ Authorization: who.auth });
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");
  const createKiosk = (who: P, body: Record<string, unknown>) => api().post("/timeclock/kiosks").set(as(who)).send(body);
  /** O quiosque «Loja» com Carla, Duarte, Gil (desativado) e Bruno: devolve o código. */
  const loja = async (members = [p.carla, p.duarte, p.gil, p.bruno]) => {
    const res = (await createKiosk(p.eva, { name: "Loja", memberIds: members.map((m) => m.id) }).expect(201)).body;
    return { id: res.kiosk.id as string, token: res.token as string };
  };
  /** O PIN escrito na base (sem passar pelo limite de 5 por minuto de definir o PIN). */
  const pinOf = async (who: P, pin: string) => prisma().timeClockPin.create({ data: { userId: who.id, pinHash: await bcrypt.hash(pin, 4), setAt: new Date() } });
  const kiosk = (token: string) => ({
    get: (path = "") => api().get(`/kiosk${path}`).set("X-Kiosk-Token", token),
    identify: (who: P | { id: string }, pin: string) => api().post("/kiosk/identify").set("X-Kiosk-Token", token).send({ userId: who.id, pin }),
    punch: (who: P, pin: string, kind: string) => api().post("/kiosk/punch").set("X-Kiosk-Token", token).send({ userId: who.id, pin, kind }),
  });
  const audits = async (action: string) => prisma().auditEvent.findMany({ where: { action }, orderBy: { createdAt: "asc" } });
  const notes = (who: P) => prisma().notification.findMany({ where: { userId: who.id, type: "TIMECLOCK_PIN_LOCKED" }, orderBy: { createdAt: "asc" } });

  it("os quiosques: só a área, o código mostrado uma vez, um código novo desliga o antigo, desativado e o módulo desligado", async () => {
    await createKiosk(p.ana, { name: "Loja", memberIds: [] }).expect(403); // Administrador sem a área
    await createKiosk(p.carla, { name: "Loja", memberIds: [] }).expect(403);
    await api().get("/timeclock/kiosks").set(as(p.ana)).expect(403);

    expect((await createKiosk(p.eva, { name: " ", memberIds: [] }).expect(400)).body.message).toEqual(["Indica o nome do quiosque"]);
    expect((await createKiosk(p.eva, { name: "Loja", memberIds: ["x"] }).expect(400)).body.message).toEqual(["Pessoa inválida"]);
    expect((await createKiosk(p.eva, { name: "Loja", memberIds: [randomUUID()] }).expect(400)).body.message).toBe("Pessoa não encontrada");

    const created = (await createKiosk(p.eva, { name: " Loja ", memberIds: [p.duarte.id, p.carla.id, p.carla.id] }).expect(201)).body;
    expect(created.token).toMatch(/^qsq_[A-Za-z0-9_-]{43}$/);
    expect(created.kiosk).toMatchObject({ name: "Loja", active: true, lastSeenAt: null, members: [{ name: "Carla" }, { name: "Duarte" }] });
    expect(created.kiosk.tokenHash).toBeUndefined();
    const row = await prisma().timeClockKiosk.findUniqueOrThrow({ where: { id: created.kiosk.id } });
    expect(row.tokenHash).toBe(sha(created.token)); // só o resumo
    expect(JSON.stringify(row)).not.toContain(created.token);
    expect((await createKiosk(p.eva, { name: "LOJA", memberIds: [] }).expect(409)).body.message).toBe("Já há um quiosque com esse nome");

    const list = (await api().get("/timeclock/kiosks").set(as(p.eva)).expect(200)).body;
    expect(list).toHaveLength(1);
    expect(list[0].tokenHash).toBeUndefined();
    expect(JSON.stringify(list)).not.toContain(created.token);

    // O dispositivo.
    const k = kiosk(created.token);
    const info = (await k.get().expect(200)).body;
    expect(info).toMatchObject({ id: created.kiosk.id, name: "Loja" });
    expect(Math.abs(Date.parse(info.now) - Date.now())).toBeLessThan(5000);
    const seen = (await prisma().timeClockKiosk.findUniqueOrThrow({ where: { id: created.kiosk.id } })).lastSeenAt;
    expect(seen).not.toBeNull();
    expect((await prisma().timeClockKiosk.findUniqueOrThrow({ where: { id: created.kiosk.id } })).updatedAt).toEqual(row.updatedAt); // usar não é configurar
    await k.get().expect(200);
    expect((await prisma().timeClockKiosk.findUniqueOrThrow({ where: { id: created.kiosk.id } })).lastSeenAt).toEqual(seen); // de minuto a minuto
    await api().get("/kiosk").expect(401);
    expect((await api().get("/kiosk").set("X-Kiosk-Token", "qualquer").expect(401)).body.message).toBe("Este dispositivo não é um quiosque ativo: pede uma ligação de ativação à gestão do ponto");
    const wrong = `${created.token.slice(0, -1)}${created.token.endsWith("A") ? "B" : "A"}`; // um carácter diferente
    await api().get("/kiosk").set("X-Kiosk-Token", wrong).expect(401);
    await api().get("/kiosk").set("Authorization", p.eva.auth).expect(401); // uma sessão não é um quiosque

    // Um código novo desliga o antigo.
    await api().post(`/timeclock/kiosks/${created.kiosk.id}/token`).set(as(p.ana)).expect(403);
    const renewed = (await api().post(`/timeclock/kiosks/${created.kiosk.id}/token`).set(as(p.eva)).expect(200)).body;
    expect(renewed.token).not.toBe(created.token);
    await k.get().expect(401);
    const k2 = kiosk(renewed.token);
    await k2.get().expect(200);
    await api().post(`/timeclock/kiosks/${randomUUID()}/token`).set(as(p.eva)).expect(404);

    // Mudar o nome e as pessoas; desativar e voltar a ativar.
    await api().put(`/timeclock/kiosks/${created.kiosk.id}`).set(as(p.carla)).send({ name: "X", memberIds: [] }).expect(403);
    const renamed = (await api().put(`/timeclock/kiosks/${created.kiosk.id}`).set(as(p.eva)).send({ name: "Loja Centro", memberIds: [p.carla.id, p.filipe.id] }).expect(200)).body;
    expect(renamed.members.map((m: { name: string }) => m.name)).toEqual(["Carla", "Filipe"]);
    expect((await k2.get().expect(200)).body.name).toBe("Loja Centro");
    await api().put(`/timeclock/kiosks/${created.kiosk.id}`).set(as(p.eva)).send({ name: "Loja Centro", memberIds: [p.carla.id], active: false }).expect(200);
    await k2.get().expect(401);
    await api().put(`/timeclock/kiosks/${created.kiosk.id}`).set(as(p.eva)).send({ name: "Loja Centro", memberIds: [p.carla.id], active: true }).expect(200);
    await k2.get().expect(200);
    await api().put(`/timeclock/kiosks/${randomUUID()}`).set(as(p.eva)).send({ name: "Outro", memberIds: [] }).expect(404);
    await createKiosk(p.eva, { name: "Armazém", memberIds: [] }).expect(201);
    expect((await api().put(`/timeclock/kiosks/${created.kiosk.id}`).set(as(p.eva)).send({ name: "armazém", memberIds: [] }).expect(409)).body.message).toBe("Já há um quiosque com esse nome");

    // Com o módulo desligado: 404 com o código certo, 401 com um errado (o código vem primeiro).
    await enable("ferias");
    await k2.get().expect(404);
    await api().get("/kiosk").set("X-Kiosk-Token", "qualquer").expect(401);
    await api().get("/timeclock/kiosks").set(as(p.eva)).expect(404);

    const saved = await audits("timeclock.kiosk_saved");
    expect(saved.map((a) => [a.actorId, (a.metadata as { name: string }).name, (a.metadata as { created: boolean }).created])).toEqual([
      [p.eva.id, "Loja", true],
      [p.eva.id, "Loja Centro", false],
      [p.eva.id, "Loja Centro", false],
      [p.eva.id, "Loja Centro", false],
      [p.eva.id, "Armazém", true],
    ]);
    expect((await audits("timeclock.kiosk_token_issued")).map((a) => (a.metadata as { name: string }).name)).toEqual(["Loja", "Loja", "Armazém"]);
  });

  it("o PIN: só a própria pessoa o define (com a password), o formato, e a gestão vê o estado, desbloqueia e tira", async () => {
    await loja();
    expect((await api().get("/timeclock/pin").set(as(p.carla)).expect(200)).body).toEqual({ pin: null, kiosks: [{ id: expect.any(String), name: "Loja" }] });
    expect((await api().get("/timeclock/pin").set(as(p.filipe)).expect(200)).body).toEqual({ pin: null, kiosks: [] });

    const setPin = (who: P, body: Record<string, unknown>) => api().put("/timeclock/pin").set(as(who)).send(body);
    expect((await setPin(p.carla, { password: "errada", pin: "2580" }).expect(400)).body.message).toBe("A password está incorreta");
    expect((await setPin(p.carla, { password: PASSWORD, pin: "1234" }).expect(400)).body.message).toBe("O PIN não pode ser uma sequência (como 1234 ou 9876)");
    expect(await prisma().timeClockPin.count()).toBe(0);
    const mine = (await setPin(p.carla, { password: PASSWORD, pin: "2580" }).expect(200)).body;
    expect(mine).toMatchObject({ pin: { state: "OK", failedAttempts: 0, lockedUntil: null }, kiosks: [{ name: "Loja" }] });
    const stored = await prisma().timeClockPin.findUniqueOrThrow({ where: { userId: p.carla.id } });
    expect(stored.pinHash).not.toContain("2580");
    expect(await bcrypt.compare("2580", stored.pinHash)).toBe(true);
    // Leitura apenas também: é o próprio ponto.
    await setPin(p.duarte, { password: PASSWORD, pin: "1357" }).expect(200);
    // Mudar o PIN põe as tentativas a zero.
    await prisma().timeClockPin.update({ where: { userId: p.carla.id }, data: { failedAttempts: 10, blockedAt: new Date() } });
    expect((await setPin(p.carla, { password: PASSWORD, pin: "2581" }).expect(200)).body.pin).toMatchObject({ state: "OK", failedAttempts: 0 });
    // 5 por minuto, como mudar a password.
    await setPin(p.carla, { password: PASSWORD, pin: "2582" }).expect(429);
    expect((await audits("timeclock.pin_set")).map((a) => [a.actorId, a.targetId, (a.metadata as { changed: boolean }).changed])).toEqual([
      [p.carla.id, p.carla.id, false],
      [p.duarte.id, p.duarte.id, false],
      [p.carla.id, p.carla.id, true],
    ]);

    // A gestão vê quem tem PIN (as pessoas ativas), com pesquisa e páginas.
    await api().get("/timeclock/pins").set(as(p.ana)).expect(403);
    await api().get("/timeclock/pins").set(as(p.bruno)).expect(403);
    const all = (await api().get("/timeclock/pins").set(as(p.eva)).expect(200)).body;
    expect(all.items.map((i: { user: { name: string }; pin: { state: string } | null }) => [i.user.name, i.pin?.state ?? null])).toEqual([
      ["Ana", null],
      ["Bruno", null],
      ["Carla", "OK"],
      ["Duarte", "OK"],
      ["Eva", null],
      ["Filipe", null],
    ]);
    expect(JSON.stringify(all)).not.toContain("pinHash");
    expect((await api().get("/timeclock/pins?search=CAR").set(as(p.eva)).expect(200)).body.items.map((i: { user: { name: string } }) => i.user.name)).toEqual(["Carla"]);
    const first = (await api().get("/timeclock/pins?limit=4").set(as(p.eva)).expect(200)).body;
    expect(first.items).toHaveLength(4);
    const second = (await api().get(`/timeclock/pins?limit=4&cursor=${first.nextCursor}`).set(as(p.eva)).expect(200)).body;
    expect(second.items.map((i: { user: { name: string } }) => i.user.name)).toEqual(["Eva", "Filipe"]);
    expect(second.nextCursor).toBeNull();

    // Desbloquear e tirar (a gestão; nunca o Administrador sem a área).
    await prisma().timeClockPin.update({ where: { userId: p.duarte.id }, data: { failedAttempts: 10, blockedAt: new Date() } });
    await api().post(`/timeclock/pins/${p.duarte.id}/unlock`).set(as(p.ana)).expect(403);
    await api().post(`/timeclock/pins/${p.duarte.id}/unlock`).set(as(p.carla)).expect(403); // a responsável não chega
    await api().post(`/timeclock/pins/${p.filipe.id}/unlock`).set(as(p.eva)).expect(404);
    await api().post(`/timeclock/pins/${p.duarte.id}/unlock`).set(as(p.eva)).expect(204);
    expect(await prisma().timeClockPin.findUniqueOrThrow({ where: { userId: p.duarte.id } })).toMatchObject({ failedAttempts: 0, lockedUntil: null, blockedAt: null });
    await api().delete(`/timeclock/pins/${p.duarte.id}`).set(as(p.ana)).expect(403);
    await api().delete(`/timeclock/pins/${p.duarte.id}`).set(as(p.eva)).expect(204);
    await api().delete(`/timeclock/pins/${p.duarte.id}`).set(as(p.eva)).expect(404);
    // A própria pessoa tira o seu.
    await api().delete("/timeclock/pin").set(as(p.carla)).expect(204);
    await api().delete("/timeclock/pin").set(as(p.carla)).expect(404);
    expect(await prisma().timeClockPin.count()).toBe(0);
    expect((await audits("timeclock.pin_unlocked")).map((a) => [a.actorId, a.targetId])).toEqual([[p.eva.id, p.duarte.id]]);
    expect((await audits("timeclock.pin_removed")).map((a) => [a.actorId, a.targetId])).toEqual([
      [p.eva.id, p.duarte.id],
      [p.carla.id, p.carla.id],
    ]);

    // Com o módulo desligado.
    await enable("ferias");
    await api().get("/timeclock/pin").set(as(p.carla)).expect(404);
  });

  it("no quiosque: só as suas pessoas com PIN, o estado mínimo e o registo com a origem e o quiosque", async () => {
    const { id: kioskId, token } = await loja();
    const k = kiosk(token);
    await pinOf(p.carla, "2580");
    await pinOf(p.duarte, "1357");
    await pinOf(p.gil, "4826"); // desativado
    await pinOf(p.filipe, "9182"); // não é do quiosque
    // Bruno é do quiosque, mas não tem PIN.

    expect((await k.get("/people").expect(200)).body).toEqual({ items: [{ id: p.carla.id, name: "Carla" }, { id: p.duarte.id, name: "Duarte" }], nextCursor: null });
    expect((await k.get("/people?search=du").expect(200)).body.items.map((u: { name: string }) => u.name)).toEqual(["Duarte"]);
    const page = (await k.get("/people?limit=1").expect(200)).body;
    expect(page.items.map((u: { name: string }) => u.name)).toEqual(["Carla"]);
    expect((await k.get(`/people?limit=1&cursor=${page.nextCursor}`).expect(200)).body.items.map((u: { name: string }) => u.name)).toEqual(["Duarte"]);

    for (const who of [p.filipe, p.gil, p.bruno, { id: randomUUID() }]) {
      expect((await k.identify(who, "9182").expect(404)).body.message).toBe("Pessoa não encontrada neste quiosque");
    }
    expect((await k.identify(p.carla, "").expect(400)).body.message).toEqual(["Indica o PIN"]);
    await api().post("/kiosk/identify").send({ userId: p.carla.id, pin: "2580" }).expect(401);

    expect((await k.identify(p.carla, "2580").expect(200)).body).toEqual({
      person: { id: p.carla.id, name: "Carla" },
      state: "OFF",
      since: null,
      forgotten: false,
      shiftStart: null,
      workedTodayMinutes: 0,
      allowed: ["IN"],
    });
    expect((await k.punch(p.carla, "0000", "IN").expect(403)).body.message).toBe("PIN errado");
    expect(await prisma().timeClockEntry.count()).toBe(0);
    expect((await k.punch(p.carla, "2580", "MISSING_OUT").expect(400)).body.message).toEqual(["Registo inválido"]);

    const punched = (await k.punch(p.carla, "2580", "IN").expect(200)).body;
    expect(punched).toMatchObject({ kind: "IN", label: "Entrada", status: { state: "WORKING", allowed: ["BREAK_START", "OUT"], person: { name: "Carla" } } });
    expect(Math.abs(Date.parse(punched.at) - Date.now())).toBeLessThan(5000);
    const entry = await prisma().timeClockEntry.findFirstOrThrow({ where: { userId: p.carla.id } });
    expect(entry).toMatchObject({ kind: "IN", source: "KIOSK", kioskId, createdById: p.carla.id, correctionId: null });
    expect(entry.at.toISOString()).toBe(punched.at);
    // As mesmas regras da sequência.
    expect((await k.punch(p.carla, "2580", "IN").expect(409)).body.message).toMatch(/^Já tens uma entrada às /);

    // Na aplicação, o registo mostra o quiosque; o da aplicação não tem quiosque.
    const today = lisbonDayOf(new Date(punched.at));
    const day = (await api().get(`/timeclock/days?from=${today}&to=${today}`).set(as(p.carla)).expect(200)).body;
    expect(day.days.flatMap((d: { entries: Array<{ source: string; kiosk: unknown }> }) => d.entries.map((e) => [e.source, e.kiosk]))).toEqual([["KIOSK", { id: kioskId, name: "Loja" }]]);
    await api().post("/timeclock/punch").set(as(p.duarte)).send({ kind: "IN" }).expect(200);
    expect(await prisma().timeClockEntry.findFirstOrThrow({ where: { userId: p.duarte.id } })).toMatchObject({ source: "WEB", kioskId: null });
    expect((await k.identify(p.duarte, "1357").expect(200)).body).toMatchObject({ state: "WORKING", allowed: ["BREAK_START", "OUT"] });

    // O turno esquecido (aberto há mais de 16 h): só se entra, e marca a saída por registar.
    const old = new Date(Date.now() - 20 * 3_600_000);
    await prisma().timeClockEntry.create({ data: { userId: p.bruno.id, kind: "IN", at: old, source: "WEB", createdById: p.bruno.id } });
    await pinOf(p.bruno, "8642");
    expect((await k.identify(p.bruno, "8642").expect(200)).body).toMatchObject({ state: "WORKING", forgotten: true, allowed: ["IN"] });
    expect((await k.punch(p.bruno, "8642", "OUT").expect(400)).body.message).toMatch(/^O turno de .* ficou sem saída: pede uma correção$/);
    await k.punch(p.bruno, "8642", "IN").expect(200);
    expect((await prisma().timeClockEntry.findMany({ where: { userId: p.bruno.id }, orderBy: { at: "asc" } })).map((e) => [e.kind, e.source, e.kioskId])).toEqual([
      ["IN", "WEB", null],
      ["MISSING_OUT", "SYSTEM", null],
      ["IN", "KIOSK", kioskId],
    ]);

    // A exportação do colaborador leva o quiosque dos registos, o estado do PIN (sem o resumo) e os quiosques.
    const data = (await api().get(`/users/${p.carla.id}/personal-data`).set(as(p.ana)).expect(200)).body;
    expect(data.timeclock.entries.map((e: { source: string; kiosk: unknown }) => [e.source, e.kiosk])).toEqual([["KIOSK", { name: "Loja" }]]);
    expect(data.timeclock.pin).toEqual({ setAt: expect.any(String), failedAttempts: 0, lockedUntil: null, blockedAt: null });
    expect(data.timeclock.kiosks).toEqual(["Loja"]);
    expect(JSON.stringify(data)).not.toContain("pinHash");

    // No máximo 30 pedidos por minuto e por endereço (além do bloqueio de cada PIN).
    clearThrottle();
    for (let i = 0; i < 30; i++) await k.identify({ id: randomUUID() }, "1111").expect(404);
    await k.identify(p.carla, "2580").expect(429);
  });

  it("as tentativas erradas: 15 minutos à 5.ª, até desbloquear à 10.ª, os avisos, a auditoria, e ao mesmo tempo sem passar do limite", async () => {
    const { id: kioskId, token } = await loja();
    const k = kiosk(token);
    await pinOf(p.carla, "2580");
    await pinOf(p.duarte, "1357");
    const attempts = async (who: P) => (await prisma().timeClockPin.findUniqueOrThrow({ where: { userId: who.id } })).failedAttempts;

    // Um certo põe a zero.
    await k.identify(p.carla, "1111").expect(403);
    await k.identify(p.carla, "2222").expect(403);
    expect(await attempts(p.carla)).toBe(2);
    await k.identify(p.carla, "2580").expect(200);
    expect(await attempts(p.carla)).toBe(0);

    for (let i = 0; i < 4; i++) expect((await k.identify(p.carla, "0000").expect(403)).body.message).toBe("PIN errado");
    const fifth = (await k.identify(p.carla, "0000").expect(423)).body;
    expect(fifth.message).toMatch(/^PIN errado\. O PIN está bloqueado até às \d\d:\d\d, depois de 5 tentativas erradas$/);
    expect(Date.parse(fifth.lockedUntil) - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(Date.parse(fifth.lockedUntil) - Date.now()).toBeLessThanOrEqual(15 * 60_000);
    // Bloqueado: nem o certo passa, e não conta mais tentativas.
    expect((await k.identify(p.carla, "2580").expect(423)).body.message).toMatch(/^O PIN está bloqueado até às \d\d:\d\d, depois de 5 tentativas erradas$/);
    await k.punch(p.carla, "2580", "IN").expect(423);
    expect(await attempts(p.carla)).toBe(5);
    expect(await prisma().timeClockEntry.count()).toBe(0);
    expect((await notes(p.carla)).map((n) => [n.title, n.link])).toEqual([["PIN do ponto bloqueado", "/ponto?pin=1"]]);
    expect((await notes(p.carla))[0].body).toMatch(/^Houve 5 tentativas erradas seguidas com o teu PIN no quiosque «Loja»: ficou bloqueado até às \d\d:\d\d\. Se não foste tu, muda o PIN em «O meu ponto»\.$/);
    expect(await notes(p.eva)).toEqual([]);

    // Passados os 15 minutos, as tentativas continuam a contar: à 10.ª, fica bloqueado até desbloquear.
    await prisma().timeClockPin.update({ where: { userId: p.carla.id }, data: { lockedUntil: new Date(Date.now() - 1000) } });
    for (let i = 0; i < 4; i++) await k.identify(p.carla, "0000").expect(403);
    expect((await k.identify(p.carla, "0000").expect(423)).body).toMatchObject({
      message: "PIN errado. O PIN está bloqueado: define outro em «O meu ponto» ou pede à gestão do ponto para o desbloquear",
      lockedUntil: null,
    });
    expect((await k.identify(p.carla, "2580").expect(423)).body.message).toBe("O PIN está bloqueado: define outro em «O meu ponto» ou pede à gestão do ponto para o desbloquear");
    expect(await attempts(p.carla)).toBe(10);
    expect((await notes(p.carla)).map((n) => n.body)).toHaveLength(2);
    expect((await notes(p.carla))[1].body).toBe("Houve 10 tentativas erradas seguidas com o teu PIN no quiosque «Loja»: ficou bloqueado. Define outro em «O meu ponto», ou pede à gestão do ponto para o desbloquear.");
    // A gestão é avisada (quem tem a área: nem o Administrador sem ela, nem o responsável).
    expect((await notes(p.eva)).map((n) => [n.title, n.link])).toEqual([["PIN do ponto bloqueado: Carla", "/configuracoes/ponto"]]);
    expect(await notes(p.ana)).toEqual([]);
    expect(await notes(p.bruno)).toEqual([]);
    const state = (await api().get("/timeclock/pins?search=carla").set(as(p.eva)).expect(200)).body.items[0].pin;
    expect(state).toMatchObject({ state: "BLOCKED", failedAttempts: 10, lockedUntil: null });
    expect((await api().get("/timeclock/pin").set(as(p.carla)).expect(200)).body.pin).toMatchObject({ state: "BLOCKED" });

    const locked = await audits("timeclock.pin_locked");
    expect(locked.map((a) => [a.actorId, a.targetId, a.metadata])).toEqual([
      [null, p.carla.id, { kioskId, kiosk: "Loja", blocked: false, failedAttempts: 5 }],
      [null, p.carla.id, { kioskId, kiosk: "Loja", blocked: true, failedAttempts: 10 }],
    ]);
    expect(locked.every((a) => !!a.ip)).toBe(true);

    // Desbloqueado pela gestão, volta a funcionar.
    await api().post(`/timeclock/pins/${p.carla.id}/unlock`).set(as(p.eva)).expect(204);
    await k.identify(p.carla, "2580").expect(200);

    // Vários pedidos ao mesmo tempo contam-se um de cada vez: para no bloqueio (5), sem chegar ao bloqueio de vez.
    clearThrottle();
    const codes = await Promise.all(Array.from({ length: 12 }, () => k.identify(p.duarte, "0000").then((r) => r.status)));
    expect(codes.filter((c) => c === 403)).toHaveLength(4);
    expect(codes.filter((c) => c === 423)).toHaveLength(8);
    expect(await prisma().timeClockPin.findUniqueOrThrow({ where: { userId: p.duarte.id } })).toMatchObject({ failedAttempts: 5, blockedAt: null });
    expect((await audits("timeclock.pin_locked")).filter((a) => a.targetId === p.duarte.id)).toHaveLength(1);
  });

  it("a anonimização apaga o PIN e tira dos quiosques (os registos ficam); os CHECK", async () => {
    const { id: kioskId, token } = await loja([p.carla, p.gil]);
    await pinOf(p.gil, "4826");
    await prisma().user.update({ where: { id: p.gil.id }, data: { active: true } });
    await kiosk(token).punch(p.gil, "4826", "IN").expect(200);
    await prisma().user.update({ where: { id: p.gil.id }, data: { active: false } });
    await kiosk(token).identify(p.gil, "4826").expect(404); // desativado

    await api().post(`/users/${p.gil.id}/anonymize`).set(as(p.ana)).expect(200);
    expect(await prisma().timeClockPin.findUnique({ where: { userId: p.gil.id } })).toBeNull();
    expect(await prisma().timeClockKioskMember.findMany({ where: { kioskId } })).toEqual([{ kioskId, userId: p.carla.id }]);
    expect(await prisma().timeClockEntry.findMany({ where: { userId: p.gil.id }, select: { source: true, kioskId: true } })).toEqual([{ source: "KIOSK", kioskId }]);

    const fails = (sql: string) => expect(prisma().$executeRawUnsafe(sql)).rejects.toThrow();
    // A origem KIOSK tem o quiosque, e as outras não.
    await fails(`INSERT INTO "TimeClockEntry" ("id", "userId", "kind", "at", "source", "createdById") VALUES ('${randomUUID()}', '${p.carla.id}', 'IN', now(), 'KIOSK', '${p.carla.id}')`);
    await fails(`INSERT INTO "TimeClockEntry" ("id", "userId", "kind", "at", "source", "kioskId", "createdById") VALUES ('${randomUUID()}', '${p.carla.id}', 'IN', now(), 'WEB', '${kioskId}', '${p.carla.id}')`);
    // O quiosque tem nome e um resumo de 64 caracteres; as tentativas não são negativas.
    await fails(`INSERT INTO "TimeClockKiosk" ("id", "name", "tokenHash", "tokenIssuedAt", "createdById", "updatedAt") VALUES ('${randomUUID()}', '  ', '${"a".repeat(64)}', now(), '${p.eva.id}', now())`);
    await fails(`INSERT INTO "TimeClockKiosk" ("id", "name", "tokenHash", "tokenIssuedAt", "createdById", "updatedAt") VALUES ('${randomUUID()}', 'Outro', 'curto', now(), '${p.eva.id}', now())`);
    await prisma().timeClockPin.create({ data: { userId: p.carla.id, pinHash: "x", setAt: new Date() } });
    await fails(`UPDATE "TimeClockPin" SET "failedAttempts" = -1 WHERE "userId" = '${p.carla.id}'`);
    // O quiosque não se apaga enquanto tiver registos; os registos continuam sem se alterar.
    await fails(`DELETE FROM "TimeClockKiosk" WHERE "id" = '${kioskId}'`);
    await fails(`UPDATE "TimeClockEntry" SET "kioskId" = NULL`);
  });
});
