import { INestApplication } from "@nestjs/common";
import { Role } from "@prisma/client";
import { randomUUID } from "node:crypto";
import * as request from "supertest";
import { bearerFor, createTestApp, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { PermissionsService } from "../src/auth/permissions.service";
import { RealtimeService } from "../src/realtime/realtime.service";

// Fase 10f1 (docs/plano-fase-10-modulos-adicionais.md): o chat — conversas e mensagens.
describe("Chat: conversas e mensagens (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);

  /**
   * Ana (Administradora: tem a moderação); Bruno (Comercial); Carla (Técnica); Duarte (Leitura apenas); Eva
   * (Backoffice); Gil (Técnico, desativado).
   */
  type P = { id: string; auth: string };
  let p: Record<"ana" | "bruno" | "carla" | "duarte" | "eva" | "gil", P>;

  const person = async (name: string, role: Role, active = true) => {
    const u = await prisma().user.create({ data: { email: `${name.toLowerCase()}@e2e.test`, name, role, passwordHash: "x", active } });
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
    await enable("chat");
    await app.get(PermissionsService).reload();
    p = {
      ana: await person("Ana", "ADMINISTRADOR"),
      bruno: await person("Bruno", "COMERCIAL"),
      carla: await person("Carla", "TECNICO"),
      duarte: await person("Duarte", "LEITURA_APENAS"),
      eva: await person("Eva", "BACKOFFICE"),
      gil: await person("Gil", "TECNICO", false),
    };
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await prisma().moduleSetting.deleteMany();
    await app.close();
  });

  const as = (who: P) => ({ Authorization: who.auth });
  const channel = (who: P, body: Record<string, unknown>) => api().post("/chat/channels").set(as(who)).send(body);
  const direct = (who: P, ...others: P[]) => api().post("/chat/direct").set(as(who)).send({ userIds: others.map((o) => o.id) });
  const send = (who: P, id: string, body: string, clientMessageId: string = randomUUID()) =>
    api().post(`/chat/conversations/${id}/messages`).set(as(who)).send({ body, clientMessageId });
  const messages = (who: P, id: string, query = "") => api().get(`/chat/conversations/${id}/messages${query}`).set(as(who));
  const unread = async (who: P) => (await api().get("/chat/unread").set(as(who)).expect(200)).body.total as number;
  const list = async (who: P, query = "") => (await api().get(`/chat/conversations${query}`).set(as(who)).expect(200)).body;

  it("canais: público e privado, o nome único, procurar, entrar, e ninguém vê um privado de que não é membro (nem o Administrador)", async () => {
    // Validação.
    expect((await channel(p.bruno, { kind: "PUBLIC", name: "   " }).expect(400)).body.message).toContain("Indica o nome do canal");
    expect((await channel(p.bruno, { kind: "SECRETO", name: "X" }).expect(400)).body.message).toContain("Escolhe se o canal é público ou privado");
    expect((await channel(p.bruno, { kind: "PUBLIC", name: "X", memberIds: [p.gil.id] }).expect(400)).body.message).toBe("Pessoa não encontrada");

    // Leitura apenas também conversa: cria um canal público (fica a geri-lo).
    const geral = (await channel(p.duarte, { kind: "PUBLIC", name: " Comercial Café ", description: "  " }).expect(201)).body;
    expect(geral).toMatchObject({ kind: "PUBLIC", name: "Comercial Café", description: null, role: "MANAGER", memberCount: 1, can: { read: true, post: true, manage: true, leave: true, join: false } });
    expect((await channel(p.bruno, { kind: "PRIVATE", name: "comercial café" }).expect(409)).body.message).toBe("Já há um canal com esse nome");

    const segredo = (await channel(p.bruno, { kind: "PRIVATE", name: "Direção", memberIds: [p.carla.id, p.bruno.id] }).expect(201)).body;
    expect(segredo).toMatchObject({ kind: "PRIVATE", memberCount: 2, role: "MANAGER" });
    expect(await prisma().chatMember.findMany({ where: { channelId: segredo.id }, select: { userId: true, role: true }, orderBy: { role: "asc" } })).toEqual([
      { userId: p.bruno.id, role: "MANAGER" },
      { userId: p.carla.id, role: "MEMBER" },
    ]);

    // Procurar: só os públicos, sem acentos.
    const found = (await api().get("/chat/channels?search=cafe").set(as(p.eva)).expect(200)).body;
    expect(found.items).toEqual([{ id: geral.id, name: "Comercial Café", description: null, memberCount: 1, joined: false }]);
    expect((await api().get("/chat/channels?search=dire").set(as(p.ana)).expect(200)).body.items).toEqual([]);

    // Um público: encontra-se, mas lê-se depois de entrar.
    expect((await api().get(`/chat/conversations/${geral.id}`).set(as(p.eva)).expect(200)).body).toMatchObject({ role: null, can: { read: false, join: true } });
    expect((await messages(p.eva, geral.id).expect(403)).body.message).toBe("Entra no canal para ler as mensagens");
    expect((await send(p.eva, geral.id, "olá").expect(403)).body.message).toBe("Entra no canal para escrever");
    expect((await api().post(`/chat/channels/${geral.id}/join`).set(as(p.eva)).expect(200)).body).toMatchObject({ role: "MEMBER", memberCount: 2 });
    await api().post(`/chat/channels/${geral.id}/join`).set(as(p.eva)).expect(200); // de novo: nada muda
    expect(await prisma().chatMember.count({ where: { channelId: geral.id } })).toBe(2);
    await messages(p.eva, geral.id).expect(200);

    // Um privado: 404 para quem não é membro, também para o Administrador (que tem a moderação).
    for (const who of [p.ana, p.eva]) {
      await api().get(`/chat/conversations/${segredo.id}`).set(as(who)).expect(404);
      await messages(who, segredo.id).expect(404);
      await api().get(`/chat/conversations/${segredo.id}/members`).set(as(who)).expect(404);
      await api().post(`/chat/channels/${segredo.id}/join`).set(as(who)).expect(404);
      await api().put(`/chat/channels/${segredo.id}`).set(as(who)).send({ name: "Outro" }).expect(404);
      await send(who, segredo.id, "olá").expect(404);
    }
    expect((await list(p.ana)).items).toEqual([]);
    expect((await list(p.carla)).items.map((c: { name: string }) => c.name)).toEqual(["Direção"]);

    const audit = await prisma().auditEvent.findMany({ where: { action: "chat.channel_created" }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a) => a.metadata)).toEqual([
      { name: "Comercial Café", kind: "PUBLIC", members: 1 },
      { name: "Direção", kind: "PRIVATE", members: 2 },
    ]);

    // O módulo desligado: 404.
    await enable();
    await api().get("/chat/conversations").set(as(p.bruno)).expect(404);
    await channel(p.bruno, { kind: "PUBLIC", name: "Y" }).expect(404);
  });

  it("mensagens diretas: o mesmo grupo dá a mesma conversa, de 2 a 8 pessoas, sem gestão nem saída, e só para quem lá está", async () => {
    const a = (await direct(p.bruno, p.carla).expect(200)).body;
    expect(a).toMatchObject({ kind: "DIRECT", name: null, role: "MEMBER", memberCount: 2, people: [{ id: p.carla.id, name: "Carla", active: true }], can: { manage: false, leave: false, post: true } });
    expect((await direct(p.carla, p.bruno).expect(200)).body.id).toBe(a.id);
    expect((await direct(p.bruno, p.carla, p.bruno).expect(200)).body.id).toBe(a.id);

    // Duas pessoas a começar a mesma conversa ao mesmo tempo: uma só.
    const both = await Promise.all([direct(p.duarte, p.eva), direct(p.eva, p.duarte), direct(p.duarte, p.eva)]);
    expect(new Set(both.map((r) => r.status))).toEqual(new Set([200]));
    expect(new Set(both.map((r) => r.body.id)).size).toBe(1);

    expect((await direct(p.bruno, p.bruno).expect(400)).body.message).toBe("Escolhe com quem falar");
    expect((await direct(p.bruno, p.gil).expect(400)).body.message).toBe("Pessoa não encontrada");
    expect((await api().post("/chat/direct").set(as(p.bruno)).send({ userIds: Array.from({ length: 8 }, () => randomUUID()) }).expect(400)).body.message).toEqual(["Uma mensagem direta tem no máximo 8 pessoas"]);
    const group = (await direct(p.bruno, p.carla, p.duarte, p.eva).expect(200)).body;
    expect(group.people.map((x: { name: string }) => x.name)).toEqual(["Carla", "Duarte", "Eva"]);
    expect(group.id).not.toBe(a.id);

    await api().get(`/chat/conversations/${a.id}`).set(as(p.ana)).expect(404);
    await messages(p.ana, a.id).expect(404);
    expect((await api().post(`/chat/channels/${a.id}/leave`).set(as(p.bruno)).expect(400)).body.message).toBe("Não se sai de uma mensagem direta");
    expect((await api().put(`/chat/channels/${a.id}`).set(as(p.bruno)).send({ name: "X" }).expect(400)).body.message).toBe("As mensagens diretas não têm gestão");
    await api().post(`/chat/channels/${a.id}/archive`).set(as(p.bruno)).expect(400);
    await api().post(`/chat/channels/${a.id}/members`).set(as(p.bruno)).send({ userIds: [p.eva.id] }).expect(400);
    await api().post(`/chat/channels/${a.id}/join`).set(as(p.eva)).expect(404);

    // A pesquisa encontra as diretas pelas outras pessoas (não pelo próprio nome).
    expect((await list(p.bruno, "?search=carl")).items.map((c: { id: string }) => c.id).sort()).toEqual([a.id, group.id].sort());
    expect((await list(p.bruno, "?search=bruno")).items).toEqual([]);
    expect(await prisma().auditEvent.count({ where: { action: { startsWith: "chat." } } })).toBe(0); // as diretas não vão para a auditoria
  });

  it("mensagens: enviar sem duplicar, as páginas por seq, editar e apagar as próprias, a moderação nos públicos e os arquivados", async () => {
    const geral = (await channel(p.bruno, { kind: "PUBLIC", name: "Geral", memberIds: [p.carla.id] }).expect(201)).body;
    const emit = jest.spyOn(app.get(RealtimeService), "emit");
    const emitTo = jest.spyOn(app.get(RealtimeService), "emitTo");

    // O texto: sem espaços nas pontas; vazio e comprido demais recusados.
    expect((await send(p.bruno, geral.id, "  \n ").expect(400)).body.message).toContain("Escreve a mensagem");
    expect((await send(p.bruno, geral.id, "x".repeat(4001)).expect(400)).body.message).toContain("A mensagem tem no máximo 4000 caracteres");
    expect((await api().post(`/chat/conversations/${geral.id}/messages`).set(as(p.bruno)).send({ body: "olá", clientMessageId: "abc" }).expect(400)).body.message).toContain("Identificador da mensagem inválido");

    // O mesmo id, em paralelo: uma só mensagem.
    const cid = randomUUID();
    const sent = await Promise.all(Array.from({ length: 5 }, () => send(p.bruno, geral.id, "  Bom dia!\nTudo bem?  ", cid)));
    expect(new Set(sent.map((r) => r.status))).toEqual(new Set([201]));
    expect(new Set(sent.map((r) => r.body.id)).size).toBe(1);
    expect(sent[0].body).toMatchObject({ body: "Bom dia!\nTudo bem?", author: { id: p.bruno.id, name: "Bruno" }, clientMessageId: cid, deleted: false, editedAt: null, can: { edit: true, delete: true } });
    expect(await prisma().chatMessage.count()).toBe(1);
    // O mesmo id noutra conversa: recusado.
    const outro = (await direct(p.bruno, p.carla).expect(200)).body;
    expect((await send(p.bruno, outro.id, "outra", cid).expect(409)).body.message).toBe("Esta mensagem já foi enviada noutra conversa");

    // O aviso ao vivo vai só para os membros (sem conteúdo), nunca para todos.
    expect(emit.mock.calls.filter(([resource]) => resource === "chat")).toEqual([]);
    expect(new Set(emitTo.mock.calls.filter(([, , action]) => action === "message").map(([userId]) => userId))).toEqual(new Set([p.bruno.id, p.carla.id]));
    // Os envios repetidos não voltam a avisar: um aviso a cada membro, pela única mensagem gravada.
    expect(emitTo.mock.calls.filter(([, , action]) => action === "message")).toHaveLength(2);

    // As páginas: 50 de cada vez para trás; as posteriores a um seq.
    const first = sent[0].body;
    const base = new Date();
    for (let i = 1; i <= 59; i++) {
      await prisma().chatMessage.create({ data: { channelId: geral.id, authorId: i % 2 ? p.carla.id : p.bruno.id, clientMessageId: randomUUID(), body: `m${i}`, createdAt: new Date(base.getTime() + i) } });
    }
    const last = (await messages(p.carla, geral.id).expect(200)).body;
    expect(last.items).toHaveLength(50);
    expect(last.hasOlder).toBe(true);
    expect(last.items.map((m: { body: string }) => m.body).slice(-2)).toEqual(["m58", "m59"]);
    expect(last.items.every((m: { seq: number }, i: number, all: Array<{ seq: number }>) => i === 0 || all[i - 1].seq < m.seq)).toBe(true);
    // Só o próprio vê o seu id.
    expect(last.items.find((m: { author: { id: string } }) => m.author.id === p.bruno.id).clientMessageId).toBeNull();
    const older = (await messages(p.carla, geral.id, `?before=${last.items[0].seq}`).expect(200)).body;
    expect(older.items.map((m: { body: string }) => m.body)).toEqual(["Bom dia!\nTudo bem?", "m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9"]);
    expect(older.hasOlder).toBe(false);
    const newer = (await messages(p.carla, geral.id, `?after=${last.items[47].seq}`).expect(200)).body;
    expect(newer.items.map((m: { body: string }) => m.body)).toEqual(["m58", "m59"]);
    expect((await messages(p.carla, geral.id, `?after=${last.items[49].seq}`).expect(200)).body.items).toEqual([]);

    // Editar: só a própria.
    expect((await api().put(`/chat/messages/${first.id}`).set(as(p.carla)).send({ body: "mudei" }).expect(403)).body.message).toBe("Só podes editar as tuas mensagens");
    const edited = (await api().put(`/chat/messages/${first.id}`).set(as(p.bruno)).send({ body: " Bom dia a todos " }).expect(200)).body;
    expect(edited).toMatchObject({ body: "Bom dia a todos", seq: first.seq });
    expect(edited.editedAt).not.toBeNull();
    // O mesmo texto: não muda a hora da edição.
    expect((await api().put(`/chat/messages/${first.id}`).set(as(p.bruno)).send({ body: "Bom dia a todos" }).expect(200)).body.editedAt).toBe(edited.editedAt);

    // Apagar a própria: o texto vai-se, o lugar fica.
    const carlaMsg = (await send(p.carla, geral.id, "vou apagar").expect(201)).body;
    expect((await api().delete(`/chat/messages/${carlaMsg.id}`).set(as(p.bruno)).expect(403)).body.message).toBe("Só podes apagar as tuas mensagens");
    await api().delete(`/chat/messages/${carlaMsg.id}`).set(as(p.carla)).expect(204);
    expect(await prisma().chatMessage.findUniqueOrThrow({ where: { id: carlaMsg.id } })).toMatchObject({ body: "", deletedById: p.carla.id });
    const shown = (await messages(p.bruno, geral.id, `?after=${carlaMsg.seq - 1}`).expect(200)).body.items[0];
    expect(shown).toMatchObject({ body: "", deleted: true, deletedByModeration: false, can: { edit: false, delete: false } });
    expect((await api().delete(`/chat/messages/${carlaMsg.id}`).set(as(p.carla)).expect(409)).body.message).toBe("Esta mensagem já foi apagada");
    expect((await api().put(`/chat/messages/${carlaMsg.id}`).set(as(p.carla)).send({ body: "x" }).expect(409)).body.message).toBe("Esta mensagem foi apagada");

    // A moderação (Ana, sem estar no canal) apaga num público; fica na auditoria, sem o texto.
    const toModerate = (await send(p.carla, geral.id, "texto a moderar").expect(201)).body;
    await api().delete(`/chat/messages/${toModerate.id}`).set(as(p.ana)).expect(204);
    const moderated = await prisma().auditEvent.findFirstOrThrow({ where: { action: "chat.message_moderated" } });
    expect(moderated).toMatchObject({ actorId: p.ana.id, targetType: "chat_channel", targetId: geral.id, metadata: { name: "Geral", messageId: toModerate.id, authorId: p.carla.id } });
    expect(JSON.stringify(moderated.metadata)).not.toContain("texto a moderar");
    expect((await messages(p.bruno, geral.id, `?after=${toModerate.seq - 1}`).expect(200)).body.items[0]).toMatchObject({ deleted: true, deletedByModeration: true });
    // A moderação não edita, e não chega a um privado nem a uma direta.
    const mine = (await send(p.carla, geral.id, "fica").expect(201)).body;
    await api().put(`/chat/messages/${mine.id}`).set(as(p.ana)).send({ body: "x" }).expect(403);
    const privado = (await channel(p.bruno, { kind: "PRIVATE", name: "Privado", memberIds: [p.carla.id] }).expect(201)).body;
    const priv = (await send(p.carla, privado.id, "segredo").expect(201)).body;
    const dm = (await send(p.carla, outro.id, "só nós").expect(201)).body;
    for (const id of [priv.id, dm.id]) {
      expect((await api().delete(`/chat/messages/${id}`).set(as(p.ana)).expect(404)).body.message).toBe("Mensagem não encontrada");
      await api().put(`/chat/messages/${id}`).set(as(p.ana)).send({ body: "x" }).expect(404);
    }
    // Um membro que não é o autor, num privado: não apaga.
    await api().delete(`/chat/messages/${priv.id}`).set(as(p.bruno)).expect(403);

    // Arquivado: só de leitura.
    await api().post(`/chat/channels/${geral.id}/archive`).set(as(p.bruno)).expect(200);
    expect((await send(p.carla, geral.id, "ainda?").expect(409)).body.message).toBe("Esta conversa está arquivada");
    expect((await api().put(`/chat/messages/${mine.id}`).set(as(p.carla)).send({ body: "x" }).expect(409)).body.message).toBe("Esta conversa está arquivada");
    expect((await api().delete(`/chat/messages/${mine.id}`).set(as(p.carla)).expect(409)).body.message).toBe("Esta conversa está arquivada");
    expect((await messages(p.carla, geral.id).expect(200)).body.items.length).toBeGreaterThan(0);
    expect((await api().post(`/chat/channels/${geral.id}/join`).set(as(p.eva)).expect(409)).body.message).toBe("Esta conversa está arquivada");
    expect((await api().get("/chat/channels").set(as(p.eva)).expect(200)).body.items).toEqual([]);
  });

  it("não lidas: por conversa e no total, as próprias e as apagadas não contam, marcar como lida nunca anda para trás; a lista pela última mensagem", async () => {
    const geral = (await channel(p.bruno, { kind: "PUBLIC", name: "Geral", memberIds: [p.carla.id, p.eva.id] }).expect(201)).body;
    const dm = (await direct(p.bruno, p.carla).expect(200)).body;
    await send(p.bruno, geral.id, "um").expect(201);
    await send(p.bruno, geral.id, "dois").expect(201);
    const three = (await send(p.eva, geral.id, "três").expect(201)).body;
    await send(p.carla, geral.id, "minha").expect(201); // a da própria Carla não conta (e marca como lida até ela)
    expect(await unread(p.carla)).toBe(0);
    const four = (await send(p.bruno, geral.id, "quatro").expect(201)).body;
    const five = (await send(p.eva, geral.id, "cinco").expect(201)).body;
    await send(p.bruno, dm.id, "olá Carla").expect(201);
    expect(await unread(p.carla)).toBe(3);
    await api().delete(`/chat/messages/${five.id}`).set(as(p.eva)).expect(204); // apagada: não conta
    expect(await unread(p.carla)).toBe(2);
    // Quem escreve leu até à sua mensagem: o Bruno escreveu «quatro» depois de «três» e «minha»; a Eva escreveu «cinco».
    expect(await unread(p.bruno)).toBe(0);
    expect(await unread(p.eva)).toBe(0);

    // A lista: pela última mensagem; as não lidas e a última de cada conversa.
    const items = (await list(p.carla)).items;
    expect(items.map((c: { id: string }) => c.id)).toEqual([dm.id, geral.id]);
    expect(items[0]).toMatchObject({ unread: 1, people: [{ name: "Bruno" }], lastMessage: { author: { name: "Bruno" }, preview: "olá Carla", deleted: false } });
    expect(items[1]).toMatchObject({ unread: 1, lastMessage: { author: { name: "Eva" }, preview: null, deleted: true } });
    // Uma mensagem nova sobe a conversa para o topo.
    const six = (await send(p.eva, geral.id, "seis").expect(201)).body;
    expect((await list(p.carla)).items.map((c: { id: string }) => c.id)).toEqual([geral.id, dm.id]);
    await api().delete(`/chat/messages/${six.id}`).set(as(p.eva)).expect(204);
    // Uma própria depois da última lida (gravada à parte) também não conta.
    await prisma().chatMessage.create({ data: { channelId: dm.id, authorId: p.carla.id, clientMessageId: randomUUID(), body: "à parte" } });
    expect(await unread(p.carla)).toBe(2);

    // Marcar como lida: até à última, nunca além nem para trás.
    const emitTo = jest.spyOn(app.get(RealtimeService), "emitTo");
    expect((await api().post(`/chat/conversations/${geral.id}/read`).set(as(p.eva)).send({ seq: 999999 }).expect(200)).body.lastReadSeq).toBe(six.seq);
    // Já estava lida até à última: nada muda, ninguém é avisado.
    expect(emitTo).not.toHaveBeenCalled();
    expect((await api().post(`/chat/conversations/${geral.id}/read`).set(as(p.eva)).send({ seq: three.seq }).expect(200)).body.lastReadSeq).toBe(six.seq);
    expect(await unread(p.eva)).toBe(0);
    await api().post(`/chat/conversations/${geral.id}/read`).set(as(p.carla)).send({ seq: three.seq }).expect(200); // já tinha lido além
    expect(emitTo).not.toHaveBeenCalled();
    await api().post(`/chat/conversations/${geral.id}/read`).set(as(p.carla)).send({ seq: four.seq }).expect(200);
    // Marcar avisa as outras abas da própria pessoa (só a ela).
    expect(emitTo.mock.calls).toEqual([[p.carla.id, "chat", "read"]]);
    expect(await unread(p.carla)).toBe(1);
    // Outra aba marcou até mais à frente entre a leitura e a gravação (simulado): a marca não volta para trás.
    const chatMessage = prisma().chatMessage;
    const aggregate = chatMessage.aggregate;
    jest.spyOn(chatMessage, "aggregate").mockImplementationOnce((async (args: never) => {
      await prisma().chatMember.update({ where: { channelId_userId: { channelId: geral.id, userId: p.carla.id } }, data: { lastReadSeq: six.seq } });
      return aggregate.call(chatMessage, args);
    }) as never);
    await api().post(`/chat/conversations/${geral.id}/read`).set(as(p.carla)).send({ seq: five.seq }).expect(200);
    expect(await unread(p.carla)).toBe(1);
    expect((await messages(p.carla, geral.id).expect(200)).body.lastReadSeq).toBe(six.seq);
    await api().post(`/chat/conversations/${geral.id}/read`).set(as(p.ana)).send({ seq: 1 }).expect(403); // não é membro

    // As páginas da lista.
    for (let i = 0; i < 3; i++) await channel(p.carla, { kind: "PRIVATE", name: `Sala ${i}` }).expect(201);
    const page1 = await list(p.carla, "?limit=2");
    expect(page1.items.map((c: { name: string | null }) => c.name)).toEqual(["Sala 2", "Sala 1"]);
    const page2 = await list(p.carla, `?limit=2&cursor=${page1.nextCursor}`);
    expect(page2.items.map((c: { name: string | null }) => c.name)).toEqual(["Sala 0", "Geral"]);
    const page3 = await list(p.carla, `?limit=2&cursor=${page2.nextCursor}`);
    expect(page3.items.map((c: { name: string | null }) => c.name)).toEqual([null]);
    expect(page3.nextCursor).toBeNull();
  });

  it("membros e gestão: acrescentar e tirar (com auditoria), sair passa a gestão a quem está há mais tempo, o último arquiva; a moderação só nos públicos", async () => {
    const sala = (await channel(p.bruno, { kind: "PRIVATE", name: "Sala" }).expect(201)).body;
    expect((await api().post(`/chat/channels/${sala.id}/members`).set(as(p.bruno)).send({ userIds: [p.gil.id] }).expect(400)).body.message).toBe("Pessoa não encontrada");
    expect((await api().post(`/chat/channels/${sala.id}/members`).set(as(p.bruno)).send({ userIds: [p.carla.id, p.duarte.id] }).expect(200)).body).toEqual({ added: 2 });
    await new Promise((r) => setTimeout(r, 10));
    expect((await api().post(`/chat/channels/${sala.id}/members`).set(as(p.bruno)).send({ userIds: [p.carla.id, p.eva.id] }).expect(200)).body).toEqual({ added: 1 });
    expect((await api().post(`/chat/channels/${sala.id}/members`).set(as(p.carla)).send({ userIds: [p.ana.id] }).expect(403)).body.message).toBe("Só quem gere o canal o pode alterar");
    await api().put(`/chat/channels/${sala.id}`).set(as(p.carla)).send({ name: "Outra" }).expect(403);
    expect((await api().delete(`/chat/channels/${sala.id}/members/${p.eva.id}`).set(as(p.carla)).expect(403)).body.message).toBe("Só quem gere o canal o pode alterar");

    const members = (await api().get(`/chat/conversations/${sala.id}/members?limit=2`).set(as(p.duarte)).expect(200)).body;
    expect(members.items.map((m: { user: { name: string }; role: string }) => [m.user.name, m.role])).toEqual([["Bruno", "MANAGER"], expect.any(Array)]);
    expect(members.nextCursor).not.toBeNull();

    // Tirar alguém.
    await api().delete(`/chat/channels/${sala.id}/members/${p.duarte.id}`).set(as(p.bruno)).expect(204);
    expect((await api().delete(`/chat/channels/${sala.id}/members/${p.duarte.id}`).set(as(p.bruno)).expect(404)).body.message).toBe("Esta pessoa não está no canal");
    await api().get(`/chat/conversations/${sala.id}`).set(as(p.duarte)).expect(404);

    // Bruno sai: a gestão passa a quem está há mais tempo (Carla entrou antes da Eva).
    await api().post(`/chat/channels/${sala.id}/leave`).set(as(p.bruno)).expect(204);
    expect(await prisma().chatMember.findMany({ where: { channelId: sala.id }, select: { userId: true, role: true }, orderBy: { joinedAt: "asc" } })).toEqual([
      { userId: p.carla.id, role: "MANAGER" },
      { userId: p.eva.id, role: "MEMBER" },
    ]);
    expect((await api().post(`/chat/channels/${sala.id}/leave`).set(as(p.bruno)).expect(404)).body.message).toBe("Conversa não encontrada");
    // A Carla tira a Eva e sai: o canal arquiva-se.
    await api().delete(`/chat/channels/${sala.id}/members/${p.eva.id}`).set(as(p.carla)).expect(204);
    await api().post(`/chat/channels/${sala.id}/leave`).set(as(p.carla)).expect(204);
    expect((await prisma().chatChannel.findUniqueOrThrow({ where: { id: sala.id } })).archivedAt).not.toBeNull();

    const audit = await prisma().auditEvent.findMany({ where: { action: { in: ["chat.members_added", "chat.member_removed"] } }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a) => [a.action, a.metadata])).toEqual([
      ["chat.members_added", { name: "Sala", userIds: [p.carla.id, p.duarte.id] }],
      ["chat.members_added", { name: "Sala", userIds: [p.eva.id] }],
      ["chat.member_removed", { name: "Sala", userId: p.duarte.id, promoted: null }],
      ["chat.member_removed", { name: "Sala", userId: p.eva.id, promoted: null }],
    ]);

    // A moderação (Ana, sem estar no canal) muda o nome e arquiva um público; a Eva (sem a área) não.
    const pub = (await channel(p.bruno, { kind: "PUBLIC", name: "Avisos" }).expect(201)).body;
    // As pessoas de um público: só para quem lá está.
    expect((await api().get(`/chat/conversations/${pub.id}/members`).set(as(p.eva)).expect(403)).body.message).toBe("Entra no canal para ler as mensagens");
    await api().put(`/chat/channels/${pub.id}`).set(as(p.eva)).send({ name: "Avisos!" }).expect(403);
    expect((await api().put(`/chat/channels/${pub.id}`).set(as(p.ana)).send({ name: "Avisos gerais", description: "Para todos" }).expect(200)).body).toMatchObject({ name: "Avisos gerais", description: "Para todos", role: null });
    expect((await api().put(`/chat/channels/${pub.id}`).set(as(p.bruno)).send({ name: "AVISOS GERAIS" }).expect(200)).body.name).toBe("AVISOS GERAIS"); // o próprio nome, noutras letras
    await api().post(`/chat/channels/${pub.id}/archive`).set(as(p.ana)).expect(200);
    expect((await api().put(`/chat/channels/${pub.id}`).set(as(p.bruno)).send({ name: "X" }).expect(409)).body.message).toBe("Esta conversa está arquivada");
    const modAudit = await prisma().auditEvent.findMany({ where: { action: { in: ["chat.channel_updated", "chat.channel_archived"] } }, orderBy: { createdAt: "asc" } });
    expect(modAudit.map((a) => [a.action, a.actorId, a.metadata])).toEqual([
      ["chat.channel_updated", p.ana.id, { name: "Avisos gerais", moderation: true }],
      ["chat.channel_updated", p.bruno.id, { name: "AVISOS GERAIS", moderation: false }],
      ["chat.channel_archived", p.ana.id, { name: "AVISOS GERAIS", moderation: true }],
    ]);

    // A moderação vem da área «Chat: moderação», não do papel: dada também ao Backoffice.
    await api().patch("/permissions/chat").set(as(p.ana)).send({ roles: ["ADMINISTRADOR", "BACKOFFICE"] }).expect(200);
    const outro = (await channel(p.bruno, { kind: "PUBLIC", name: "Outro" }).expect(201)).body;
    await api().put(`/chat/channels/${outro.id}`).set(as(p.duarte)).send({ name: "Pelo Duarte" }).expect(403);
    expect((await api().put(`/chat/channels/${outro.id}`).set(as(p.eva)).send({ name: "Pela Eva" }).expect(200)).body.name).toBe("Pela Eva");
  });

  it("dados pessoais e a base: exportar as conversas e as próprias mensagens, anonimizar tira das conversas (a gestão passa), e os CHECK", async () => {
    const sala = (await channel(p.carla, { kind: "PRIVATE", name: "Sala", memberIds: [p.bruno.id, p.eva.id] }).expect(201)).body;
    const dm = (await direct(p.carla, p.bruno).expect(200)).body;
    await send(p.carla, sala.id, "da Carla").expect(201);
    await send(p.bruno, sala.id, "do Bruno").expect(201);
    const gone = (await send(p.carla, dm.id, "apagada").expect(201)).body;
    await api().delete(`/chat/messages/${gone.id}`).set(as(p.carla)).expect(204);

    const data = (await api().get(`/users/${p.carla.id}/personal-data`).set(as(p.ana)).expect(200)).body;
    expect(data.chat.conversations).toEqual([
      { kind: "PRIVATE", name: "Sala", role: "MANAGER", joinedAt: expect.any(String) },
      { kind: "DIRECT", name: "Bruno", role: "MEMBER", joinedAt: expect.any(String) },
    ]);
    expect(data.chat.messages.map((m: { conversation: string; body: string | null; deleted: boolean }) => [m.conversation, m.body, m.deleted])).toEqual([
      ["Sala", "da Carla", false],
      ["Bruno", null, true],
    ]);

    // Anonimizar: sai das conversas; a gestão passa (Bruno entrou ao mesmo tempo que a Eva: pela ordem do id); as mensagens ficam.
    await prisma().user.update({ where: { id: p.carla.id }, data: { active: false } });
    await api().post(`/users/${p.carla.id}/anonymize`).set(as(p.ana)).expect(200);
    expect(await prisma().chatMember.count({ where: { userId: p.carla.id } })).toBe(0);
    const managers = await prisma().chatMember.findMany({ where: { channelId: sala.id, role: "MANAGER" }, select: { userId: true } });
    expect(managers).toHaveLength(1);
    expect([p.bruno.id, p.eva.id]).toContain(managers[0].userId);
    // Na direta, o Bruno fica sozinho, sem gestão (as diretas não a têm).
    expect(await prisma().chatMember.findMany({ where: { channelId: dm.id }, select: { userId: true, role: true } })).toEqual([{ userId: p.bruno.id, role: "MEMBER" }]);
    expect(await prisma().chatMessage.count({ where: { authorId: p.carla.id } })).toBe(2);
    expect((await messages(p.bruno, sala.id).expect(200)).body.items[0].author.name).toMatch(/^Antigo colaborador/);

    // As regras na base.
    const q = (sql: string) => expect(prisma().$executeRawUnsafe(sql)).rejects.toThrow();
    await q(`UPDATE "ChatChannel" SET "directKey" = 'x' WHERE "id" = '${sala.id}'`);
    await q(`UPDATE "ChatChannel" SET "name" = 'Nome' WHERE "id" = '${dm.id}'`);
    await q(`UPDATE "ChatChannel" SET "archivedAt" = now() WHERE "id" = '${dm.id}'`);
    await q(`UPDATE "ChatChannel" SET "name" = '  ' WHERE "id" = '${sala.id}'`);
    // (Desde o 10f2 uma mensagem por apagar pode não ter texto, se tiver anexos: verifica-o o serviço.)
    await q(`UPDATE "ChatMessage" SET "deletedAt" = now() WHERE "deletedAt" IS NULL`);
    await q(`UPDATE "ChatMessage" SET "deletedById" = '${p.bruno.id}' WHERE "deletedAt" IS NULL`);
    await q(`UPDATE "ChatMember" SET "lastReadSeq" = -1`);
    // Um canal com mensagens não se apaga (as mensagens prendem-no).
    await q(`DELETE FROM "ChatChannel" WHERE "id" = '${sala.id}'`);
    // O nome guarda-se sem acentos para a pesquisa.
    expect((await prisma().chatChannel.findUniqueOrThrow({ where: { id: sala.id }, omit: { searchText: false } })).searchText).toBe("sala");
  });
});
