import { INestApplication } from "@nestjs/common";
import { Role } from "@prisma/client";
import { randomUUID } from "node:crypto";
import * as request from "supertest";
import { bearerFor, createTestApp, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { PermissionsService } from "../src/auth/permissions.service";
import { ScopesService } from "../src/auth/scopes.service";
import { MinioService } from "../src/email/minio.service";
import { ChatService } from "../src/chat/chat.service";

// Fase 10f2 (docs/plano-fase-10-modulos-adicionais.md): o chat — anexos, menções, notificações e ligação ao CRM.
// O MinIO é falso (em memória): o CI não o tem.
describe("Chat: anexos, menções e ligação ao CRM (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);

  /** Ana (Administradora: moderação); Bruno (Comercial); Carla (Técnica); Duarte (Leitura apenas); Eva (Backoffice). */
  type P = { id: string; auth: string };
  let p: Record<"ana" | "bruno" | "carla" | "duarte" | "eva", P>;
  /** Os ficheiros no «MinIO». */
  let store: Map<string, Buffer>;
  let removed: string[];

  const person = async (name: string, role: Role) => {
    const u = await prisma().user.create({ data: { email: `${name.toLowerCase()}@e2e.test`, name, role, passwordHash: "x" } });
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
    await prisma().readScopeSetting.deleteMany();
    await app.get(ScopesService).reload();
    await enable("chat", "deals");
    await app.get(PermissionsService).reload();
    p = {
      ana: await person("Ana", "ADMINISTRADOR"),
      bruno: await person("Bruno", "COMERCIAL"),
      carla: await person("Carla", "TECNICO"),
      duarte: await person("Duarte", "LEITURA_APENAS"),
      eva: await person("Eva", "BACKOFFICE"),
    };
    store = new Map();
    removed = [];
    const minio = app.get(MinioService);
    jest.spyOn(minio, "upload").mockImplementation(async (key: string, body: Buffer) => {
      store.set(key, body);
    });
    jest.spyOn(minio, "remove").mockImplementation(async (keys: string[]) => {
      for (const k of keys) {
        removed.push(k);
        store.delete(k);
      }
      return 0;
    });
    jest.spyOn(minio, "getDownloadUrl").mockImplementation(async (key: string, disposition?: string) => `http://minio.test/${key}?d=${encodeURIComponent(disposition ?? "")}`);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await prisma().moduleSetting.deleteMany();
    await prisma().readScopeSetting.deleteMany();
    await app.close();
  });

  const as = (who: P) => ({ Authorization: who.auth });
  const channel = (who: P, body: Record<string, unknown>) => api().post("/chat/channels").set(as(who)).send(body);
  const direct = (who: P, ...others: P[]) => api().post("/chat/direct").set(as(who)).send({ userIds: others.map((o) => o.id) });
  const send = (who: P, id: string, body: Record<string, unknown>) => api().post(`/chat/conversations/${id}/messages`).set(as(who)).send({ clientMessageId: randomUUID(), ...body });
  const upload = (who: P, id: string, name = "relatório.pdf", type = "application/pdf", content: Buffer = Buffer.from("%PDF-1.4 olá")) =>
    api().post(`/chat/conversations/${id}/attachments`).set(as(who)).attach("file", content, { filename: name, contentType: type });
  const messages = (who: P, id: string) => api().get(`/chat/conversations/${id}/messages`).set(as(who));
  const read = (who: P, id: string, seq: number) => api().post(`/chat/conversations/${id}/read`).set(as(who)).send({ seq });
  const notes = (who: P, type?: string) => prisma().notification.findMany({ where: { userId: who.id, ...(type ? { type } : {}) }, orderBy: { createdAt: "asc" } });

  it("anexos: carregar, enviar (sem texto), descarregar só os membros, tirar antes de enviar e apagar com a mensagem", async () => {
    const geral = (await channel(p.bruno, { kind: "PUBLIC", name: "Geral", memberIds: [p.carla.id] }).expect(201)).body;
    const sala = (await channel(p.carla, { kind: "PRIVATE", name: "Sala" }).expect(201)).body;

    // Carregar: o nome em UTF-8 (o multer lê latin1), o tipo e o tamanho; o ficheiro fica no MinIO em chat/<conversa>/.
    const pdf = (await upload(p.bruno, geral.id).expect(201)).body;
    expect(pdf).toEqual({ id: expect.any(String), filename: "relatório.pdf", mimeType: "application/pdf", size: Buffer.byteLength("%PDF-1.4 olá"), image: false });
    const png = (await upload(p.bruno, geral.id, "foto.png", "image/png", Buffer.from([0x89, 0x50, 0x4e, 0x47])).expect(201)).body;
    expect(png.image).toBe(true);
    const svg = (await upload(p.bruno, geral.id, "desenho.svg", "image/svg+xml").expect(201)).body;
    expect(svg.image).toBe(false);
    const rows = await prisma().chatAttachment.findMany({ orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => r.storageKey.startsWith(`chat/${geral.id}/`))).toEqual([true, true, true]);
    expect(store.get(rows[0].storageKey)?.toString()).toBe("%PDF-1.4 olá");
    expect(rows.every((r) => r.messageId === null && r.uploaderId === p.bruno.id)).toBe(true);

    // Carregar: só quem escreve na conversa; sem ficheiro; numa privada de outros não se encontra.
    await upload(p.eva, geral.id).expect(403);
    await upload(p.bruno, sala.id).expect(404);
    expect((await api().post(`/chat/conversations/${geral.id}/attachments`).set(as(p.bruno)).expect(400)).body.message).toBe("Escolhe um ficheiro");
    expect((await upload(p.bruno, geral.id, "vazio.txt", "text/plain", Buffer.alloc(0)).expect(400)).body.message).toBe("Escolhe um ficheiro");
    // (Um tipo ilegível já chega como text/plain do multipart; a forma do tipo verifica-se nos testes das regras.)

    // Por enviar: só quem carregou o vê e o tira.
    await api().get(`/chat/attachments/${pdf.id}/url`).set(as(p.carla)).expect(404);
    expect((await api().get(`/chat/attachments/${pdf.id}/url`).set(as(p.bruno)).expect(200)).body.filename).toBe("relatório.pdf");
    await api().delete(`/chat/attachments/${svg.id}`).set(as(p.carla)).expect(404);
    await api().delete(`/chat/attachments/${svg.id}`).set(as(p.bruno)).expect(204);
    expect(removed).toEqual([rows[2].storageKey]);
    expect(await prisma().chatAttachment.count({ where: { id: svg.id } })).toBe(0);

    // Enviar: sem texto nem anexos não; os anexos de outra pessoa não; com anexos o texto pode ficar vazio.
    expect((await send(p.bruno, geral.id, { body: "   " }).expect(400)).body.message).toBe("Escreve a mensagem");
    expect((await send(p.bruno, geral.id, {}).expect(400)).body.message).toBe("Escreve a mensagem");
    expect((await send(p.carla, geral.id, { attachmentIds: [pdf.id] }).expect(400)).body.message).toBe("Anexo não encontrado ou já enviado");
    expect(await prisma().chatMessage.count()).toBe(0);
    const clientMessageId = randomUUID();
    const msg = (await send(p.bruno, geral.id, { clientMessageId, attachmentIds: [pdf.id, png.id, pdf.id] }).expect(201)).body;
    expect(msg.body).toBe("");
    expect(msg.attachments.map((a: { id: string }) => a.id)).toEqual([pdf.id, png.id]);
    // O mesmo envio repetido devolve a mesma mensagem; os mesmos anexos noutro envio já não servem (e nada fica gravado).
    expect((await send(p.bruno, geral.id, { clientMessageId, attachmentIds: [pdf.id] }).expect(201)).body.id).toBe(msg.id);
    expect((await send(p.bruno, geral.id, { body: "outra", attachmentIds: [pdf.id] }).expect(400)).body.message).toBe("Anexo não encontrado ou já enviado");
    expect(await prisma().chatMessage.count()).toBe(1);
    await api().delete(`/chat/attachments/${pdf.id}`).set(as(p.bruno)).expect(404);
    // Um anexo carregado noutra conversa não entra aqui.
    const noutra = (await upload(p.carla, sala.id, "nota.txt", "text/plain").expect(201)).body;
    await send(p.carla, geral.id, { attachmentIds: [noutra.id] }).expect(400);
    // No máximo 10 por mensagem.
    const many = await send(p.bruno, geral.id, { attachmentIds: Array.from({ length: 11 }, () => randomUUID()) }).expect(400);
    expect(JSON.stringify(many.body.message)).toContain("No máximo 10 anexos por mensagem");

    // Descarregar: os membros, por um link que força a descarga; quem não é membro não (nem a Administradora).
    const link = (await api().get(`/chat/attachments/${pdf.id}/url`).set(as(p.carla)).expect(200)).body;
    expect(link).toEqual({ id: pdf.id, filename: "relatório.pdf", mimeType: "application/pdf", size: pdf.size, image: false, url: expect.stringContaining(rows[0].storageKey) });
    expect(decodeURIComponent(link.url)).toContain(`attachment; filename="relatorio.pdf"; filename*=UTF-8''relat%C3%B3rio.pdf`);
    await api().get(`/chat/attachments/${pdf.id}/url`).set(as(p.eva)).expect(404);
    await api().get(`/chat/attachments/${pdf.id}/url`).set(as(p.ana)).expect(404);
    await api().get(`/chat/attachments/${randomUUID()}/url`).set(as(p.bruno)).expect(404);
    // As mensagens levam os anexos.
    const listed = (await messages(p.carla, geral.id).expect(200)).body.items[0];
    expect(listed.attachments).toEqual([
      { id: pdf.id, filename: "relatório.pdf", mimeType: "application/pdf", size: pdf.size, image: false },
      { id: png.id, filename: "foto.png", mimeType: "image/png", size: 4, image: true },
    ]);
    const list = (await api().get("/chat/conversations").set(as(p.carla)).expect(200)).body.items;
    expect(list.find((c: { id: string }) => c.id === geral.id).lastMessage).toMatchObject({ preview: "", attachments: 2, deleted: false });

    // Editar uma mensagem só com anexos: pode ficar sem texto. Uma só de texto não.
    await api().put(`/chat/messages/${msg.id}`).set(as(p.bruno)).send({ body: "" }).expect(200);
    const texto = (await send(p.bruno, geral.id, { body: "só texto" }).expect(201)).body;
    expect((await api().put(`/chat/messages/${texto.id}`).set(as(p.bruno)).send({ body: "  " }).expect(400)).body.message).toBe("Escreve a mensagem");

    // Apagar a mensagem apaga os anexos (base e MinIO); o link deixa de existir.
    removed = [];
    await api().delete(`/chat/messages/${msg.id}`).set(as(p.bruno)).expect(204);
    expect(removed.sort()).toEqual([rows[0].storageKey, rows[1].storageKey].sort());
    expect(await prisma().chatAttachment.count({ where: { id: { in: [pdf.id, png.id] } } })).toBe(0);
    await api().get(`/chat/attachments/${png.id}/url`).set(as(p.carla)).expect(404);
    const after = (await messages(p.carla, geral.id).expect(200)).body.items.find((m: { id: string }) => m.id === msg.id);
    expect(after).toMatchObject({ deleted: true, attachments: [], mentions: [] });

    // A moderação apaga a mensagem de outra pessoa com os anexos, e a auditoria diz quantos.
    const foto = (await upload(p.carla, geral.id, "f.jpg", "image/jpeg").expect(201)).body;
    const daCarla = (await send(p.carla, geral.id, { body: "vejam", attachmentIds: [foto.id] }).expect(201)).body;
    await api().delete(`/chat/messages/${daCarla.id}`).set(as(p.ana)).expect(204);
    const audit = await prisma().auditEvent.findFirst({ where: { action: "chat.message_moderated" } });
    expect(audit?.metadata).toMatchObject({ messageId: daCarla.id, authorId: p.carla.id, attachments: 1 });
    expect(JSON.stringify(audit?.metadata)).not.toContain("vejam");
    // Sem anexos, a auditoria não fala neles.
    const simples = (await send(p.carla, geral.id, { body: "simples" }).expect(201)).body;
    await api().delete(`/chat/messages/${simples.id}`).set(as(p.ana)).expect(204);
    const audits = await prisma().auditEvent.findMany({ where: { action: "chat.message_moderated" }, orderBy: { createdAt: "asc" } });
    expect(audits[1].metadata).not.toHaveProperty("attachments");

    // Arquivado: não se carrega.
    await api().post(`/chat/channels/${geral.id}/archive`).set(as(p.bruno)).expect(200);
    await upload(p.bruno, geral.id).expect(409);
  });

  it("anexos: o limite de 25 MB, o MinIO em baixo e a limpeza dos que ficaram por enviar", async () => {
    const geral = (await channel(p.bruno, { kind: "PUBLIC", name: "Geral" }).expect(201)).body;
    const big = await upload(p.bruno, geral.id, "grande.bin", "application/octet-stream", Buffer.alloc(25 * 1024 * 1024 + 1)).expect(413);
    expect(big.body.message).toBe("O ficheiro tem mais de 25 MB");
    // Exatamente 25 MB passa.
    await upload(p.bruno, geral.id, "limite.bin", "application/octet-stream", Buffer.alloc(25 * 1024 * 1024)).expect(201);

    // O MinIO em baixo: 503 e nada fica na base.
    jest.spyOn(app.get(MinioService), "upload").mockRejectedValueOnce(new Error("ECONNREFUSED"));
    expect((await upload(p.bruno, geral.id, "falha.txt", "text/plain").expect(503)).body.message).toBe("Não foi possível guardar o ficheiro");
    expect(await prisma().chatAttachment.count({ where: { filename: "falha.txt" } })).toBe(0);
    // O link também não abre sem o MinIO.
    const sent = (await upload(p.bruno, geral.id, "a.txt", "text/plain").expect(201)).body;
    await send(p.bruno, geral.id, { attachmentIds: [sent.id] }).expect(201);
    jest.spyOn(app.get(MinioService), "getDownloadUrl").mockRejectedValueOnce(new Error("ECONNREFUSED"));
    await api().get(`/chat/attachments/${sent.id}/url`).set(as(p.bruno)).expect(503);

    // A limpeza: só os por enviar com mais de 24 horas (os recentes e os enviados ficam).
    const old = (await upload(p.bruno, geral.id, "velho.txt", "text/plain").expect(201)).body;
    const recent = (await upload(p.bruno, geral.id, "novo.txt", "text/plain").expect(201)).body;
    const hours = (h: number) => new Date(Date.now() - h * 60 * 60 * 1000);
    await prisma().chatAttachment.update({ where: { id: old.id }, data: { createdAt: hours(25) } });
    await prisma().chatAttachment.update({ where: { id: recent.id }, data: { createdAt: hours(23) } });
    await prisma().chatAttachment.update({ where: { id: sent.id }, data: { createdAt: hours(48) } });
    const limite = await prisma().chatAttachment.findFirstOrThrow({ where: { filename: "limite.bin" } });
    await prisma().chatAttachment.update({ where: { id: limite.id }, data: { createdAt: hours(30) } });
    removed = [];
    const outcome = await app.get(ChatService).cleanupAttachments();
    expect(outcome.summary).toBe("2 anexo(s) por enviar apagado(s)");
    expect((await prisma().chatAttachment.findMany({ select: { filename: true }, orderBy: { filename: "asc" } })).map((a) => a.filename)).toEqual(["a.txt", "novo.txt"]);
    expect(removed).toHaveLength(2);
    expect(await app.get(ChatService).cleanupAttachments()).toEqual({ idle: true, summary: "Nada para limpar" });
    // Falhas no MinIO entram no resumo.
    await prisma().chatAttachment.update({ where: { id: recent.id }, data: { createdAt: hours(25) } });
    jest.spyOn(app.get(MinioService), "remove").mockResolvedValueOnce(1);
    expect((await app.get(ChatService).cleanupAttachments()).summary).toBe("1 anexo(s) por enviar apagado(s); 1 ficheiro(s) por apagar no MinIO");
  });

  it("menções: só os membros com @Nome no texto, notificação sem o texto, e editar avisa só quem entrou de novo", async () => {
    const geral = (await channel(p.bruno, { kind: "PUBLIC", name: "Geral", memberIds: [p.carla.id, p.duarte.id] }).expect(201)).body;
    const msg = (await send(p.bruno, geral.id, { body: "Olá @Carla e @duarte, e @Eva", mentionIds: [p.carla.id, p.duarte.id, p.eva.id, p.bruno.id] }).expect(201)).body;
    expect(msg.mentions.map((m: { name: string }) => m.name)).toEqual(["Carla", "Duarte"]);
    const [n] = await notes(p.carla);
    expect(n).toMatchObject({ type: "CHAT_MENTION", title: "Bruno mencionou-te em #Geral", body: null, link: `/chat/${geral.id}`, entityType: "CHAT_CHANNEL", entityId: geral.id, emailState: null });
    expect(await notes(p.duarte)).toHaveLength(1);
    // A Eva não está no canal; o Bruno não se avisa a si próprio.
    expect(await notes(p.eva)).toHaveLength(0);
    expect(await notes(p.bruno)).toHaveLength(0);
    // Pedida, mas sem o nome no texto: não conta.
    const sem = (await send(p.bruno, geral.id, { body: "sem nomes", mentionIds: [p.carla.id] }).expect(201)).body;
    expect(sem.mentions).toEqual([]);
    expect(await notes(p.carla)).toHaveLength(1);

    // Editar: a Carla continua (sem novo aviso), o Duarte sai do texto e deixa de contar.
    const e1 = (await api().put(`/chat/messages/${msg.id}`).set(as(p.bruno)).send({ body: "Olá @Carla" }).expect(200)).body;
    expect(e1.mentions.map((m: { name: string }) => m.name)).toEqual(["Carla"]);
    expect(await notes(p.carla)).toHaveLength(1);
    // O Duarte volta: recebe outro aviso. Só a menção nova, com o mesmo texto, também conta como alteração.
    const e2 = (await api().put(`/chat/messages/${msg.id}`).set(as(p.bruno)).send({ body: "Olá @Carla @Duarte", mentionIds: [p.duarte.id] }).expect(200)).body;
    expect(e2.mentions.map((m: { name: string }) => m.name)).toEqual(["Carla", "Duarte"]);
    expect(await notes(p.duarte)).toHaveLength(2);
    expect(await notes(p.carla)).toHaveLength(1);
    const sameText = (await send(p.bruno, geral.id, { body: "@Carla" }).expect(201)).body;
    expect(sameText.mentions).toEqual([]);
    const e3 = (await api().put(`/chat/messages/${sameText.id}`).set(as(p.bruno)).send({ body: "@Carla", mentionIds: [p.carla.id] }).expect(200)).body;
    expect(e3.mentions.map((m: { name: string }) => m.name)).toEqual(["Carla"]);
    expect(e3.editedAt).toBeNull();
    expect(await notes(p.carla)).toHaveLength(2);
    // Sem nada de novo, a mensagem fica como estava.
    const e4 = (await api().put(`/chat/messages/${sameText.id}`).set(as(p.bruno)).send({ body: "@Carla" }).expect(200)).body;
    expect(e4.mentions.map((m: { name: string }) => m.name)).toEqual(["Carla"]);
    // Apagar leva as menções.
    await api().delete(`/chat/messages/${sameText.id}`).set(as(p.bruno)).expect(204);
    expect(await prisma().chatMention.count({ where: { messageId: sameText.id } })).toBe(0);

    // Ler a conversa até ao fim marca as menções como lidas; até meio não.
    const last = (await messages(p.carla, geral.id).expect(200)).body.items.at(-1);
    await read(p.carla, geral.id, msg.seq).expect(200);
    expect((await notes(p.carla)).every((x) => x.readAt === null)).toBe(true);
    await read(p.carla, geral.id, last.seq).expect(200);
    expect((await notes(p.carla)).every((x) => x.readAt !== null)).toBe(true);
    // As do Duarte continuam por ler (são dele).
    expect((await notes(p.duarte)).every((x) => x.readAt === null)).toBe(true);

    // A preferência de cada pessoa: sem menções na aplicação, nada.
    await api().put("/notifications/preferences").set(as(p.duarte)).send({ items: [{ type: "CHAT_MENTION", inApp: false, email: false }] }).expect(200);
    await send(p.bruno, geral.id, { body: "@Duarte", mentionIds: [p.duarte.id] }).expect(201);
    expect(await notes(p.duarte)).toHaveLength(2);
  });

  it("mensagens diretas: avisa só a primeira por ler, ler volta a armar, grupos, e a menção numa direta", async () => {
    const dm = (await direct(p.bruno, p.carla).expect(200)).body;
    const m1 = (await send(p.bruno, dm.id, { body: "um" }).expect(201)).body;
    expect(await notes(p.carla, "CHAT_DIRECT")).toEqual([expect.objectContaining({ title: "Mensagem direta de Bruno", body: null, link: `/chat/${dm.id}`, entityId: dm.id })]);
    await send(p.bruno, dm.id, { body: "dois" }).expect(201);
    expect(await notes(p.carla, "CHAT_DIRECT")).toHaveLength(1);
    // Quem escreve não recebe nada.
    expect(await notes(p.bruno)).toHaveLength(0);
    // Ler só a primeira: ainda há por ler, não avisa outra vez.
    await read(p.carla, dm.id, m1.seq).expect(200);
    await send(p.bruno, dm.id, { body: "três" }).expect(201);
    expect(await notes(p.carla, "CHAT_DIRECT")).toHaveLength(1);
    // Lida até ao fim: o aviso fica lido e a próxima mensagem avisa de novo.
    const all = (await messages(p.carla, dm.id).expect(200)).body.items;
    await read(p.carla, dm.id, all.at(-1).seq).expect(200);
    expect((await notes(p.carla, "CHAT_DIRECT"))[0].readAt).not.toBeNull();
    await send(p.bruno, dm.id, { body: "quatro" }).expect(201);
    expect(await notes(p.carla, "CHAT_DIRECT")).toHaveLength(2);
    // Uma menção com a direta já por ler: avisa a menção.
    await send(p.bruno, dm.id, { body: "@Carla vê isto", mentionIds: [p.carla.id] }).expect(201);
    expect((await notes(p.carla, "CHAT_MENTION")).map((x) => x.title)).toEqual(["Bruno mencionou-te numa mensagem direta"]);

    // A primeira mensagem com menção: só um aviso (o da direta).
    const dm2 = (await direct(p.bruno, p.duarte).expect(200)).body;
    await send(p.bruno, dm2.id, { body: "@Duarte olá", mentionIds: [p.duarte.id] }).expect(201);
    expect((await notes(p.duarte)).map((x) => x.type)).toEqual(["CHAT_DIRECT"]);

    // Uma por ler que foi apagada não conta: a seguinte avisa.
    const dm3 = (await direct(p.bruno, p.eva).expect(200)).body;
    const gone = (await send(p.bruno, dm3.id, { body: "engano" }).expect(201)).body;
    await api().delete(`/chat/messages/${gone.id}`).set(as(p.bruno)).expect(204);
    await send(p.bruno, dm3.id, { body: "agora sim" }).expect(201);
    expect(await notes(p.eva, "CHAT_DIRECT")).toHaveLength(2);
    // As próprias mensagens não contam como por ler (uma gravada à parte, depois da última lida da Eva).
    await read(p.eva, dm3.id, (await messages(p.eva, dm3.id).expect(200)).body.items.at(-1).seq).expect(200);
    await prisma().chatMessage.create({ data: { channelId: dm3.id, authorId: p.eva.id, clientMessageId: randomUUID(), body: "da Eva" } });
    await send(p.bruno, dm3.id, { body: "outra" }).expect(201);
    expect(await notes(p.eva, "CHAT_DIRECT")).toHaveLength(3);

    // Um grupo: «numa conversa de grupo».
    const grupo = (await direct(p.bruno, p.carla, p.eva).expect(200)).body;
    await send(p.bruno, grupo.id, { body: "olá a todos" }).expect(201);
    expect((await notes(p.eva, "CHAT_DIRECT")).at(-1)?.title).toBe("Mensagem de Bruno numa conversa de grupo");
    // Nos canais não há aviso de direta.
    const geral = (await channel(p.bruno, { kind: "PUBLIC", name: "Geral", memberIds: [p.duarte.id] }).expect(201)).body;
    await send(p.bruno, geral.id, { body: "no canal" }).expect(201);
    expect((await notes(p.duarte)).map((x) => x.type)).toEqual(["CHAT_DIRECT"]);
    // Ler uma conversa até ao fim só marca as notificações dessa conversa.
    await send(p.bruno, geral.id, { body: "@Duarte olha", mentionIds: [p.duarte.id] }).expect(201);
    await read(p.duarte, dm2.id, (await messages(p.duarte, dm2.id).expect(200)).body.items.at(-1).seq).expect(200);
    expect((await notes(p.duarte)).map((x) => [x.type, x.readAt === null])).toEqual([
      ["CHAT_DIRECT", false],
      ["CHAT_MENTION", true],
    ]);
    // Uma falha nas notificações não desfaz o envio.
    jest.spyOn(prisma().notification, "createMany").mockRejectedValueOnce(new Error("falhou"));
    await send(p.bruno, dm2.id, { body: "mesmo assim" }).expect(201);
  });

  it("ligação ao CRM: a empresa ou o negócio (com o âmbito), o cartão «Conversas», alterar e apagar o registo", async () => {
    const acme = await prisma().company.create({ data: { name: "Acme" } });
    const pipeline = (await api().post("/pipelines").set(as(p.ana)).send({ name: "Vendas" }).expect(201)).body as { id: string; stages: Array<{ id: string; type: string }> };
    const stageId = pipeline.stages.find((s) => s.type === "OPEN")!.id;
    const deal = await prisma().deal.create({ data: { title: "Impressoras", ownerId: p.eva.id, pipelineId: pipeline.id, stageId, value: 100 } });
    // Os Comerciais e os Técnicos só veem os seus negócios.
    await api().patch("/permissions/read-scopes/deals").set(as(p.ana)).send({ role: "COMERCIAL", scope: "OWN" }).expect(200);
    await api().patch("/permissions/read-scopes/deals").set(as(p.ana)).send({ role: "TECNICO", scope: "OWN" }).expect(200);

    // Criar ligado a uma empresa; os dois ao mesmo tempo não; registos que não existem (ou que não se veem) não.
    const doCliente = (await channel(p.bruno, { kind: "PUBLIC", name: "Cliente Acme", companyId: acme.id }).expect(201)).body;
    expect(doCliente.link).toEqual({ type: "COMPANY", id: acme.id, name: "Acme" });
    expect((await channel(p.bruno, { kind: "PUBLIC", name: "Dois", companyId: acme.id, dealId: deal.id }).expect(400)).body.message).toBe("Liga o canal a uma empresa ou a um negócio, não aos dois");
    expect((await channel(p.bruno, { kind: "PUBLIC", name: "Nada", companyId: randomUUID() }).expect(404)).body.message).toBe("Empresa não encontrada");
    expect((await channel(p.bruno, { kind: "PUBLIC", name: "Neg", dealId: deal.id }).expect(404)).body.message).toBe("Negócio não encontrado");
    const doNegocio = (await channel(p.eva, { kind: "PRIVATE", name: "Negócio", dealId: deal.id, memberIds: [p.carla.id] }).expect(201)).body;
    expect(doNegocio.link).toEqual({ type: "DEAL", id: deal.id, name: "Impressoras" });
    const audit = await prisma().auditEvent.findFirst({ where: { action: "chat.channel_created", targetId: doNegocio.id } });
    expect(audit?.metadata).toMatchObject({ link: { companyId: null, dealId: deal.id } });
    expect((await prisma().auditEvent.findFirst({ where: { action: "chat.channel_created", targetId: doCliente.id } }))?.metadata).toMatchObject({ link: { companyId: acme.id } });
    const semLigacao = (await channel(p.bruno, { kind: "PUBLIC", name: "Livre" }).expect(201)).body;
    expect(semLigacao.link).toBeNull();
    expect((await prisma().auditEvent.findFirst({ where: { action: "chat.channel_created", targetId: semLigacao.id } }))?.metadata).not.toHaveProperty("link");

    // A Carla está no canal mas não vê o negócio: só o tipo.
    expect((await api().get(`/chat/conversations/${doNegocio.id}`).set(as(p.carla)).expect(200)).body.link).toEqual({ type: "DEAL", id: null, name: null });
    const carlaList = (await api().get("/chat/conversations").set(as(p.carla)).expect(200)).body.items;
    expect(carlaList.find((c: { id: string }) => c.id === doNegocio.id).link).toEqual({ type: "DEAL", id: null, name: null });
    // Quem gere muda o nome sem perder a ligação (mesmo sem ver o negócio).
    await prisma().chatMember.update({ where: { channelId_userId: { channelId: doNegocio.id, userId: p.carla.id } }, data: { role: "MANAGER" } });
    const renamed = (await api().put(`/chat/channels/${doNegocio.id}`).set(as(p.carla)).send({ name: "Negócio grande", dealId: deal.id }).expect(200)).body;
    expect(renamed).toMatchObject({ name: "Negócio grande", link: { type: "DEAL", id: null } });
    const kept = (await api().put(`/chat/channels/${doNegocio.id}`).set(as(p.carla)).send({ name: "Negócio" }).expect(200)).body;
    expect(kept.link.type).toBe("DEAL");
    expect((await prisma().auditEvent.findMany({ where: { action: "chat.channel_updated", targetId: doNegocio.id } })).every((a) => !(a.metadata as Record<string, unknown>).link)).toBe(true);
    // Mudar para a empresa, e desligar (com auditoria).
    const toCompany = (await api().put(`/chat/channels/${doNegocio.id}`).set(as(p.carla)).send({ name: "Negócio", companyId: acme.id, dealId: null }).expect(200)).body;
    expect(toCompany.link).toEqual({ type: "COMPANY", id: acme.id, name: "Acme" });
    const off = (await api().put(`/chat/channels/${doNegocio.id}`).set(as(p.carla)).send({ name: "Negócio", companyId: null }).expect(200)).body;
    expect(off.link).toBeNull();
    const updates = await prisma().auditEvent.findMany({ where: { action: "chat.channel_updated", targetId: doNegocio.id }, orderBy: { createdAt: "asc" } });
    expect(updates.slice(-2).map((a) => (a.metadata as { link?: unknown }).link)).toEqual([
      { companyId: acme.id, dealId: null },
      { companyId: null, dealId: null },
    ]);
    // Ao alterar, a Carla também não liga ao negócio que não vê.
    await api().put(`/chat/channels/${doNegocio.id}`).set(as(p.carla)).send({ name: "Negócio", dealId: deal.id }).expect(404);
    await api().put(`/chat/channels/${doNegocio.id}`).set(as(p.eva)).send({ name: "Negócio", dealId: deal.id }).expect(200);

    // O cartão: os públicos ligados e os privados de que sou membro; a última mensagem só para os membros.
    const privadoDaEva = (await channel(p.eva, { kind: "PRIVATE", name: "Só Eva", companyId: acme.id }).expect(201)).body;
    await send(p.bruno, doCliente.id, { body: "segredo do canal" }).expect(201);
    const card = (who: P, query: string) => api().get(`/chat/linked?${query}`).set(as(who));
    const forDuarte = (await card(p.duarte, `companyId=${acme.id}`).expect(200)).body;
    expect(forDuarte.items.map((c: { name: string }) => c.name)).toEqual(["Cliente Acme"]);
    expect(forDuarte.items[0]).toMatchObject({ role: null, unread: 0, lastMessage: null, can: { join: true, read: false } });
    const forEva = (await card(p.eva, `companyId=${acme.id}`).expect(200)).body;
    expect(forEva.items.map((c: { name: string }) => c.name).sort()).toEqual(["Cliente Acme", "Só Eva"]);
    const forBruno = (await card(p.bruno, `companyId=${acme.id}`).expect(200)).body;
    expect(forBruno.items.map((c: { name: string }) => c.name)).toEqual(["Cliente Acme"]);
    expect(forBruno.items[0].lastMessage).toMatchObject({ preview: "segredo do canal" });
    // Nem a Administradora vê o privado de outros.
    expect((await card(p.ana, `companyId=${acme.id}`).expect(200)).body.items.map((c: { id: string }) => c.id)).not.toContain(privadoDaEva.id);
    // Os não lidos dos membros.
    await api().post(`/chat/channels/${doCliente.id}/join`).set(as(p.eva)).expect(200);
    await send(p.bruno, doCliente.id, { body: "mais uma" }).expect(201);
    // (Quem entra tem por ler o que já lá estava: as duas do Bruno.)
    expect((await card(p.eva, `companyId=${acme.id}`).expect(200)).body.items.find((c: { id: string }) => c.id === doCliente.id).unread).toBe(2);
    // Pelo negócio: quem não o vê recebe 404; em páginas.
    expect((await card(p.eva, `dealId=${deal.id}`).expect(200)).body.items.map((c: { name: string }) => c.name)).toEqual(["Negócio"]);
    await card(p.bruno, `dealId=${deal.id}`).expect(404);
    await card(p.bruno, "").expect(400);
    await card(p.bruno, `companyId=${acme.id}&dealId=${deal.id}`).expect(400);
    const page1 = (await card(p.eva, `companyId=${acme.id}&limit=1`).expect(200)).body;
    expect(page1.items).toHaveLength(1);
    const page2 = (await card(p.eva, `companyId=${acme.id}&limit=1&cursor=${encodeURIComponent(page1.nextCursor)}`).expect(200)).body;
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0].id).not.toBe(page1.items[0].id);

    // As diretas não se ligam (na base).
    const dm = (await direct(p.bruno, p.carla).expect(200)).body;
    await expect(prisma().$executeRawUnsafe(`UPDATE "ChatChannel" SET "companyId" = '${acme.id}' WHERE "id" = '${dm.id}'`)).rejects.toThrow();
    await expect(prisma().$executeRawUnsafe(`UPDATE "ChatChannel" SET "dealId" = '${deal.id}' WHERE "id" = '${doCliente.id}'`)).rejects.toThrow();

    // Apagar o registo desliga os canais, que ficam.
    await prisma().deal.delete({ where: { id: deal.id } });
    expect((await api().get(`/chat/conversations/${doNegocio.id}`).set(as(p.eva)).expect(200)).body.link).toBeNull();
    await prisma().company.delete({ where: { id: acme.id } });
    expect((await api().get(`/chat/conversations/${doCliente.id}`).set(as(p.bruno)).expect(200)).body.link).toBeNull();

    // Com o módulo desligado, o cartão também não responde.
    await enable("deals");
    await card(p.bruno, `companyId=${randomUUID()}`).expect(404);
  });

  it("dados pessoais: a exportação leva os anexos enviados; a anonimização apaga as menções da pessoa; e os CHECK", async () => {
    const geral = (await channel(p.carla, { kind: "PUBLIC", name: "Geral", memberIds: [p.bruno.id] }).expect(201)).body;
    const a = (await upload(p.carla, geral.id, "fatura.pdf", "application/pdf").expect(201)).body;
    await upload(p.carla, geral.id, "por-enviar.txt", "text/plain").expect(201);
    await send(p.carla, geral.id, { body: "segue", attachmentIds: [a.id] }).expect(201);
    await send(p.bruno, geral.id, { body: "obrigado @Carla", mentionIds: [p.carla.id] }).expect(201);

    const data = (await api().get(`/users/${p.carla.id}/personal-data`).set(as(p.ana)).expect(200)).body;
    expect(data.chat.attachments).toEqual([{ conversation: "Geral", kind: "PUBLIC", at: expect.any(String), filename: "fatura.pdf", mimeType: "application/pdf", size: a.size }]);

    await prisma().user.update({ where: { id: p.carla.id }, data: { active: false } });
    await api().post(`/users/${p.carla.id}/anonymize`).set(as(p.ana)).expect(200);
    expect(await prisma().chatMention.count({ where: { userId: p.carla.id } })).toBe(0);
    // Os anexos ficam, como as mensagens.
    expect(await prisma().chatAttachment.count({ where: { uploaderId: p.carla.id, messageId: { not: null } } })).toBe(1);
    // O texto do Bruno fica como ele o escreveu.
    expect((await messages(p.bruno, geral.id).expect(200)).body.items.at(-1)).toMatchObject({ body: "obrigado @Carla", mentions: [] });

    const q = (sql: string) => expect(prisma().$executeRawUnsafe(sql)).rejects.toThrow();
    await q(`UPDATE "ChatAttachment" SET "size" = 0`);
    await q(`UPDATE "ChatAttachment" SET "size" = 26214401`);
    await q(`UPDATE "ChatAttachment" SET "filename" = '  '`);
    await q(`UPDATE "ChatAttachment" SET "filename" = '${"x".repeat(256)}'`);
    // A apagada continua sem texto.
    await q(`UPDATE "ChatMessage" SET "deletedAt" = now() WHERE "deletedAt" IS NULL`);
    await prisma().$executeRawUnsafe(`UPDATE "ChatAttachment" SET "size" = 26214400`);
  });
});
