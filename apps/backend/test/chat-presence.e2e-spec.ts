import { INestApplication } from "@nestjs/common";
import { Role } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { AddressInfo } from "node:net";
import { io, Socket } from "socket.io-client";
import * as request from "supertest";
import { bearerFor, createTestApp, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { PermissionsService } from "../src/auth/permissions.service";
import { MinioService } from "../src/email/minio.service";
import { RetentionService } from "../src/personal-data/retention.service";

// Fase 10f3 (docs/plano-fase-10-modulos-adicionais.md): o espaço de nomes /rt — salas com autorização, presença e
// «a escrever…» — e o prazo de conservação das mensagens do chat.
describe("Chat: presença, «a escrever…» e conservação (e2e)", () => {
  let app: INestApplication;
  let url: string;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  const sockets: Socket[] = [];

  type P = { id: string; auth: string; token: string };
  let p: Record<"ana" | "bruno" | "carla", P>;

  const person = async (name: string, role: Role) => {
    const u = await prisma().user.create({ data: { email: `${name.toLowerCase()}@e2e.test`, name, role, passwordHash: "x" } });
    const auth = await bearerFor(app, u);
    return { id: u.id, auth, token: auth.replace("Bearer ", "") };
  };
  const enable = async (...ids: string[]) => {
    await prisma().moduleSetting.deleteMany();
    await prisma().moduleSetting.createMany({ data: ids.map((moduleId) => ({ moduleId, enabled: true })) });
    await app.get(ModulesService).reload();
  };
  const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));

  /** Liga-se ao /rt como um browser. */
  function connect(opts: { token?: string; origin?: string } = {}) {
    const socket = io(`${url}/rt`, {
      auth: opts.token ? { token: opts.token } : {},
      transports: ["websocket"],
      reconnection: false,
      forceNew: true,
      extraHeaders: opts.origin ? { Origin: opts.origin } : undefined,
    });
    sockets.push(socket);
    return socket;
  }
  const outcome = (socket: Socket) =>
    new Promise<"ligado" | "recusado">((resolve) => {
      socket.once("connect", () => resolve("ligado"));
      socket.once("connect_error", () => resolve("recusado"));
    });
  const online = async (who: P) => {
    const s = connect({ token: who.token });
    expect(await outcome(s)).toBe("ligado");
    return s;
  };
  const join = (s: Socket, room: unknown) => s.timeout(3000).emitWithAck("rt:join", { room }) as Promise<{ ok: boolean; presence?: Array<{ userId: string; status: string }> }>;
  function collect<T>(s: Socket, event: string) {
    const out: T[] = [];
    s.on(event, (e: T) => out.push(e));
    return out;
  }

  const channel = async (who: P, name: string, kind: "PUBLIC" | "PRIVATE", memberIds: string[] = []) =>
    (await api().post("/chat/channels").set("Authorization", who.auth).send({ kind, name, memberIds }).expect(201)).body.id as string;

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0);
    url = `http://localhost:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await enable("chat");
    await app.get(PermissionsService).reload();
    p = {
      ana: await person("Ana", "ADMINISTRADOR"),
      bruno: await person("Bruno", "COMERCIAL"),
      carla: await person("Carla", "TECNICO"),
    };
  });

  afterEach(async () => {
    while (sockets.length) sockets.pop()?.close();
    jest.restoreAllMocks();
    await settle(100);
  });

  afterAll(async () => {
    await app.close();
  });

  it("ligação: sem token, com outra origem ou desativado, recusado; desativar fecha a ligação", async () => {
    expect(await outcome(connect())).toBe("recusado");
    expect(await outcome(connect({ token: "lixo" }))).toBe("recusado");
    expect(await outcome(connect({ token: p.ana.token, origin: "https://exemplo-malicioso.com" }))).toBe("recusado");

    const s = await online(p.bruno);
    const closed = new Promise<string>((resolve) => s.once("disconnect", (reason) => resolve(reason)));
    await api().patch(`/users/${p.bruno.id}`).set("Authorization", p.ana.auth).send({ active: false }).expect(200);
    expect(await closed).toBe("io server disconnect");
    expect(await outcome(connect({ token: p.bruno.token }))).toBe("recusado");
  });

  it("salas: só os membros entram; salas desconhecidas e o módulo desligado recusam", async () => {
    const priv = await channel(p.ana, "Privado", "PRIVATE", [p.bruno.id]);
    const pub = await channel(p.ana, "Geral", "PUBLIC");
    const a = await online(p.ana);
    const c = await online(p.carla);

    expect(await join(a, `chat:${priv}`)).toEqual({ ok: true });
    // A Carla não é membro de nenhum dos dois (o público também pede entrar primeiro, como na API).
    expect(await join(c, `chat:${priv}`)).toEqual({ ok: false });
    expect(await join(c, `chat:${pub}`)).toEqual({ ok: false });
    await api().post(`/chat/channels/${pub}/join`).set("Authorization", p.carla.auth).expect(200);
    expect(await join(c, `chat:${pub}`)).toEqual({ ok: true });

    for (const bad of [`chat:${randomUUID()}`, "chat:nao-e-um-id", "chat", `user:${p.ana.id}`, "outra", "Chat:x", 42, null]) {
      expect(await join(a, bad)).toEqual({ ok: false });
    }

    await enable();
    expect(await join(a, `chat:${priv}`)).toEqual({ ok: false });
    expect(await join(a, "presence")).toEqual({ ok: false });
  });

  it("«a escrever…»: só para os outros da sala, de quem entrou, um por segundo; sair do canal tira da sala", async () => {
    const id = await channel(p.ana, "Equipa", "PRIVATE", [p.bruno.id, p.carla.id]);
    const room = `chat:${id}`;
    const a = await online(p.ana);
    const b = await online(p.bruno);
    const c = await online(p.carla);
    const atA = collect<{ room: string; userId: string; typing: boolean }>(a, "rt:typing");
    const atB = collect<{ room: string; userId: string; typing: boolean }>(b, "rt:typing");
    const atC = collect<{ room: string; userId: string; typing: boolean }>(c, "rt:typing");
    expect(await join(a, room)).toEqual({ ok: true });
    expect(await join(b, room)).toEqual({ ok: true });

    // A Carla é membro mas não entrou na sala: nem recebe nem consegue avisar.
    c.emit("rt:typing", { room, typing: true });
    a.emit("rt:typing", { room, typing: true });
    a.emit("rt:typing", { room, typing: true }); // menos de um segundo depois: ignorado
    a.emit("rt:typing", { room, typing: "sim" }); // não é sim/não: ignorado
    await settle();
    expect(atB).toEqual([{ room, userId: p.ana.id, name: "Ana", typing: true }]);
    expect(atA).toEqual([]);
    expect(atC).toEqual([]);

    a.emit("rt:typing", { room, typing: false });
    a.emit("rt:typing", { room, typing: false }); // já parou: ignorado
    await settle();
    expect(atB.map((e) => e.typing)).toEqual([true, false]);

    // O Bruno sai do canal: as ligações dele saem da sala e deixam de receber.
    await api().post(`/chat/channels/${id}/leave`).set("Authorization", p.bruno.auth).expect(204);
    await settle(1100);
    a.emit("rt:typing", { room, typing: true });
    await settle();
    expect(atB).toHaveLength(2);
    // E não volta a entrar.
    expect(await join(b, room)).toEqual({ ok: false });

    // Sair da sala de propósito (fechar a conversa) também deixa de receber; a sala do próprio não se larga.
    expect(await join(c, room)).toEqual({ ok: true });
    expect(await c.timeout(3000).emitWithAck("rt:leave", { room })).toEqual({ ok: true });
    expect(await c.timeout(3000).emitWithAck("rt:leave", { room: `user:${p.carla.id}` })).toEqual({ ok: false });
    await settle(1100);
    a.emit("rt:typing", { room, typing: true });
    await settle();
    expect(atC).toEqual([]);

    // A sala da presença não leva «a escrever…».
    expect((await join(a, "presence")).ok).toBe(true);
    expect((await join(c, "presence")).ok).toBe(true);
    a.emit("rt:typing", { room: "presence", typing: true });
    await settle();
    expect(atC).toEqual([]);

    // Com o módulo desligado, quem já estava na sala deixa de receber.
    expect(await join(c, room)).toEqual({ ok: true });
    await settle(1100);
    a.emit("rt:typing", { room, typing: true });
    await settle();
    expect(atC).toHaveLength(1);
    await enable();
    await settle(1100);
    a.emit("rt:typing", { room, typing: true });
    await settle();
    expect(atC).toHaveLength(1);
    expect(atB).toHaveLength(2);
  });

  it("presença: a lista ao entrar, ausente, de volta, desligado ao fechar o último separador", async () => {
    const watcher = await online(p.ana);
    const changes = collect<{ userId: string; status: string }>(watcher, "rt:presence");
    const first = await join(watcher, "presence");
    expect(first).toEqual({ ok: true, presence: [{ userId: p.ana.id, status: "ONLINE" }] });

    const tab1 = await online(p.bruno);
    const tab2 = await online(p.bruno);
    await settle();
    expect(changes).toEqual([{ userId: p.bruno.id, status: "ONLINE" }]);

    // Um separador parado não chega: o outro está em uso.
    tab1.emit("rt:presence", { away: true });
    await settle();
    expect(changes).toHaveLength(1);
    tab2.emit("rt:presence", { away: true });
    tab2.emit("rt:presence", { away: "talvez" }); // ignorado
    await settle();
    expect(changes.at(-1)).toEqual({ userId: p.bruno.id, status: "AWAY" });

    const late = await online(p.carla);
    const seen = await join(late, "presence");
    expect(seen.presence).toEqual(
      [
        { userId: p.ana.id, status: "ONLINE" },
        { userId: p.bruno.id, status: "AWAY" },
        { userId: p.carla.id, status: "ONLINE" },
      ].sort((x, y) => x.userId.localeCompare(y.userId)),
    );

    tab1.emit("rt:presence", { away: false });
    await settle();
    expect(changes.at(-1)).toEqual({ userId: p.bruno.id, status: "ONLINE" });

    tab1.close();
    await settle();
    expect(changes.at(-1)).toEqual({ userId: p.bruno.id, status: "AWAY" });
    tab2.close();
    await settle();
    expect(changes.at(-1)).toEqual({ userId: p.bruno.id, status: "OFFLINE" });
    expect(changes.filter((c) => c.userId === p.bruno.id).map((c) => c.status)).toEqual(["ONLINE", "AWAY", "ONLINE", "AWAY", "OFFLINE"]);

    // Com o módulo desligado, a presença deixa de se enviar.
    await enable();
    const count = changes.length;
    await online(p.bruno);
    await settle();
    expect(changes).toHaveLength(count);
  });

  it("conservação: apaga as mensagens antigas com os anexos e as menções; as recentes e as conversas ficam", async () => {
    const removed: string[] = [];
    jest.spyOn(app.get(MinioService), "remove").mockImplementation(async (keys: string[]) => {
      removed.push(...keys);
      return 0;
    });
    const id = await channel(p.ana, "Arquivo", "PRIVATE", [p.bruno.id]);
    const day = 24 * 3600_000;
    const msg = async (daysAgo: number, body: string) =>
      prisma().chatMessage.create({ data: { channelId: id, authorId: p.ana.id, clientMessageId: randomUUID(), body, createdAt: new Date(Date.now() - daysAgo * day) } });
    const old1 = await msg(60, "antiga com anexo");
    const old2 = await msg(45, "antiga com menção");
    const recent = await msg(10, "recente");
    await prisma().chatAttachment.create({ data: { channelId: id, messageId: old1.id, uploaderId: p.ana.id, filename: "a.txt", mimeType: "text/plain", size: 3, storageKey: `chat/${id}/velho` } });
    await prisma().chatAttachment.create({ data: { channelId: id, messageId: recent.id, uploaderId: p.ana.id, filename: "b.txt", mimeType: "text/plain", size: 3, storageKey: `chat/${id}/novo` } });
    await prisma().chatMention.create({ data: { messageId: old2.id, userId: p.bruno.id } });

    // A categoria aparece só com o módulo ligado; o mínimo é de 30 dias.
    const cats = (await api().get("/privacy/retention").set("Authorization", p.ana.auth).expect(200)).body as Array<{ category: string; minDays: number }>;
    expect(cats.find((c) => c.category === "CHAT_MESSAGES")).toMatchObject({ label: "Mensagens do chat", minDays: 30, days: null });
    await api().put("/privacy/retention").set("Authorization", p.ana.auth).send({ settings: [{ category: "CHAT_MESSAGES", days: 29 }] }).expect(400);
    await api().put("/privacy/retention").set("Authorization", p.ana.auth).send({ settings: [{ category: "CHAT_MESSAGES", days: 30 }] }).expect(200);

    // Sem prazo nada se apaga.
    const retention = app.get(RetentionService);
    await prisma().retentionSetting.update({ where: { category: "CHAT_MESSAGES" }, data: { days: null } });
    expect(await retention.run()).toMatchObject({ idle: true });
    expect(await prisma().chatMessage.count()).toBe(3);

    await prisma().retentionSetting.update({ where: { category: "CHAT_MESSAGES" }, data: { days: 30 } });
    // Mesmo com o módulo desligado o prazo aplica-se (as mensagens continuam guardadas); a categoria sai da página.
    await enable();
    const out = await retention.run();
    expect(out.summary).toContain("Mensagens do chat: 2");
    expect((await prisma().chatMessage.findMany()).map((m) => m.body)).toEqual(["recente"]);
    expect((await prisma().chatAttachment.findMany()).map((a) => a.storageKey)).toEqual([`chat/${id}/novo`]);
    expect(await prisma().chatMention.count()).toBe(0);
    expect(removed).toEqual([`chat/${id}/velho`]);
    expect(await prisma().chatChannel.count({ where: { id } })).toBe(1);
    const audit = await prisma().auditEvent.findFirst({ where: { action: "retention.purged" } });
    expect(audit?.metadata).toMatchObject({ CHAT_MESSAGES: 2 });
    const page = (await api().get("/privacy/retention").set("Authorization", p.ana.auth).expect(200)).body as Array<{ category: string }>;
    expect(page.map((c) => c.category)).not.toContain("CHAT_MESSAGES");

    // A segunda passagem já não tem nada.
    expect((await retention.run()).summary).toContain("Mensagens do chat: 0");
  });
});
