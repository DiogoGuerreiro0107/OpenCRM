import { INestApplication } from "@nestjs/common";
import { Role } from "@prisma/client";
import * as http from "node:http";
import { AddressInfo } from "node:net";
import * as request from "supertest";
import { bearerFor, createTestApp, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { PermissionsService } from "../src/auth/permissions.service";
import { GEOCODER_USER_AGENT } from "../src/maps/maps-rules";

// Fase 10g1 (docs/plano-fase-10-modulos-adicionais.md): as empresas no mapa, com um Nominatim falso (o «próprio»).
describe("Mapas: moradas no mapa (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let comercial: string;
  let leitura: string;
  let comercialId: string;

  // --- O Nominatim falso ---
  let server: http.Server;
  let nominatimUrl: string;
  const hits: Array<{ path: string; query: Record<string, string>; ua: string | undefined }> = [];
  type Reply = { status: number; body: unknown };
  const found = (lat: number, lon: number, place_rank: number, addresstype: string): Reply => ({ status: 200, body: [{ lat: String(lat), lon: String(lon), place_rank, addresstype }] });
  const NONE: Reply = { status: 200, body: [] };
  let reply: (q: Record<string, string>) => Reply;
  const defaultReply = (q: Record<string, string>): Reply => {
    if (q.street === "Rua Direita 12") return found(41.1496, -8.6109, 30, "house");
    if (q.street === "Avenida da Boavista 1") return found(41.158, -8.629, 26, "road");
    if (!q.street && q.postalcode === "4000-123") return found(41.15, -8.61, 21, "postcode");
    return NONE;
  };

  const person = async (name: string, role: Role) => {
    const u = await prisma().user.create({ data: { email: `${name.toLowerCase()}@e2e.test`, name, role, passwordHash: "x" } });
    return { id: u.id, auth: await bearerFor(app, u) };
  };
  const enable = async (...ids: string[]) => {
    await prisma().moduleSetting.deleteMany();
    await prisma().moduleSetting.createMany({ data: ids.map((moduleId) => ({ moduleId, enabled: true })) });
    await app.get(ModulesService).reload();
  };
  const disableModule = async (id: string) => {
    await prisma().moduleSetting.upsert({ where: { moduleId: id }, create: { moduleId: id, enabled: false }, update: { enabled: false } });
    await app.get(ModulesService).reload();
  };
  const settings = (body: Record<string, unknown>) => api().patch("/extensions/mapas/settings").set("Authorization", admin).send(body);
  const useOwn = () => settings({ geocoder: "NOMINATIM_OWN", nominatimUrl }).expect(200);
  const run = async () => (await api().post("/jobs/maps.geocode/run").set("Authorization", admin).expect(200)).body.run as { summary: string | null };
  const company = async (name: string, a: { address?: string; postalCode?: string; city?: string; country?: string } = {}, extra: Record<string, unknown> = {}) =>
    (await api().post("/companies").set("Authorization", admin).send({ name, ...a, ...extra }).expect(201)).body.id as string;
  const loc = (id: string) => prisma().mapLocation.findUnique({ where: { companyId: id } });
  const get = (path: string, auth = comercial) => api().get(path).set("Authorization", auth);

  beforeAll(async () => {
    app = await createTestApp();
    server = http.createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://x");
      const query = Object.fromEntries(u.searchParams);
      hits.push({ path: u.pathname, query, ua: req.headers["user-agent"] });
      const r = reply(query);
      res.writeHead(r.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(r.body));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    nominatimUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await enable("mapas");
    await app.get(PermissionsService).reload();
    hits.length = 0;
    reply = defaultReply;
    admin = (await person("Ana", "ADMINISTRADOR")).auth;
    const c = await person("Bruno", "COMERCIAL");
    comercial = c.auth;
    comercialId = c.id;
    leitura = (await person("Lia", "LEITURA_APENAS")).auth;
  });

  afterAll(async () => {
    await app.close();
    await new Promise((r) => server.close(r));
  });

  it("módulo desligado: as rotas e a tarefa não existem; as definições validam os endereços", async () => {
    await disableModule("mapas");
    await get("/maps/config").expect(404);
    expect((await api().post("/jobs/maps.geocode/run").set("Authorization", admin).expect(409)).body.message).toBe("O módulo «Mapas e rotas» está desligado");
    await enable("mapas");

    expect((await settings({ geocoder: "NOMINATIM_OWN" }).expect(400)).body.message).toEqual(["Endereço do Nominatim próprio: é obrigatório com o Nominatim próprio"]);
    expect((await settings({ geocoder: "NOMINATIM_OWN", nominatimUrl: "nominatim:8080/?x=1" }).expect(400)).body.message[0]).toMatch(/http\(s\)/);
    expect((await settings({ tileUrl: "https://t/{z}.png" }).expect(400)).body.message[0]).toMatch(/mosaicos/);

    // Por omissão: só à mão, os mosaicos da OSM.
    expect((await get("/maps/config").expect(200)).body).toEqual({
      tileUrl: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      tileProblem: null,
      tileAttribution: null,
      geocoder: "NONE",
      geocoderReady: false,
      geocoderProblem: "Sem fornecedor de localização: posiciona à mão",
      serviceCases: true,
      router: "NONE",
      routerProblem: null,
      hasRouteBase: false,
    });
    await useOwn();
    await settings({ tileAttribution: "Mosaicos da casa" }).expect(200);
    expect((await get("/maps/config", leitura).expect(200)).body).toMatchObject({ geocoder: "NOMINATIM_OWN", geocoderReady: true, geocoderProblem: null, tileAttribution: "Mosaicos da casa" });

    // Endereços que não servem, gravados por fora das definições: o mapa e a localização avisam e não os usam.
    await prisma().moduleSetting.update({ where: { moduleId: "mapas" }, data: { options: { geocoder: "NOMINATIM_OWN", nominatimUrl: "não é endereço", tileUrl: "https://t/{z}.png" } } });
    await app.get(ModulesService).reload();
    expect((await get("/maps/config").expect(200)).body).toMatchObject({
      tileUrl: null,
      tileProblem: "O endereço dos mosaicos não serve: corrige-o nas definições do módulo",
      geocoderReady: false,
      geocoderProblem: "O endereço do Nominatim próprio não serve: corrige-o nas definições do módulo",
    });
  });

  it("só à mão: a fila acerta as linhas e não pede nada a ninguém", async () => {
    const a = await company("Gráfica Direita", { address: "Rua Direita 12", postalCode: "4000-123", city: "Porto" });
    const none = await company("Sem Morada");
    const run1 = await run();
    expect(run1.summary).toBe("Só à mão: 1 acertada(s) com as moradas");
    expect(hits).toHaveLength(0);
    expect(await loc(a)).toMatchObject({ status: "PENDING", latitude: null, attempts: 0 });
    expect(await loc(none)).toBeNull();
    expect((await api().post(`/maps/companies/${a}/locate`).set("Authorization", comercial).expect(400)).body.message).toBe("Sem fornecedor de localização: posiciona à mão");
    // Sem nada para fazer, a passagem é vazia.
    expect((await run()).summary).toBe("Só à mão: nada a localizar");
  });

  it("a fila: localiza, tenta só com o código postal, não encontra e reaproveita a mesma morada", async () => {
    await useOwn();
    const exact = await company("Gráfica Direita", { address: "Rua Direita 12", postalCode: "4000-123", city: "Porto" });
    const byPostcode = await company("Papelaria Perdida", { address: "Rua Perdida 1", postalCode: "4000-123", city: "Porto" });
    const nowhere = await company("Nenhures Lda", { address: "Rua Que Não Existe", city: "Atlântida" });
    const onlyCountry = await company("Só País", { country: "Portugal" });
    const run1 = await run();
    expect(run1.summary).toBe("2 localizada(s), 2 não encontrada(s), 0 com falha");

    expect(await loc(exact)).toMatchObject({ status: "FOUND", latitude: 41.1496, longitude: -8.6109, accuracy: "EXACT", source: "GEOCODER", provider: "NOMINATIM_OWN" });
    expect(await loc(byPostcode)).toMatchObject({ status: "FOUND", latitude: 41.15, accuracy: "POSTCODE", source: "GEOCODER" });
    expect(await loc(nowhere)).toMatchObject({ status: "NOT_FOUND", latitude: null, source: null, provider: "NOMINATIM_OWN" });
    // Só o país: nenhum pedido, «não encontrada».
    expect(await loc(onlyCountry)).toMatchObject({ status: "NOT_FOUND" });

    // Os pedidos: a morada (e o país por omissão), a identificação, e nunca o nome da empresa.
    expect(hits.every((h) => h.path === "/search" && h.ua === GEOCODER_USER_AGENT)).toBe(true);
    expect(hits.some((h) => JSON.stringify(h.query).includes("Gráfica") || JSON.stringify(h.query).includes("Lda"))).toBe(false);
    expect(hits.map((h) => h.query)).toContainEqual({ format: "jsonv2", limit: "1", "accept-language": "pt", street: "Rua Direita 12", postalcode: "4000-123", city: "Porto", country: "Portugal" });
    expect(hits).toHaveLength(1 + 2 + 2);

    // A mesma morada noutra empresa (com outra escrita) copia o resultado: nenhum pedido novo.
    const twin = await company("Gémea", { address: "  rua direita   12 ", postalCode: "4000-123", city: "PORTO" });
    const twinNowhere = await company("Gémea Nenhures", { address: "Rua Que Não Existe", city: "Atlântida" });
    hits.length = 0;
    expect((await run()).summary).toBe("2 localizada(s), 0 não encontrada(s), 0 com falha");
    expect(hits).toHaveLength(0);
    expect(await loc(twin)).toMatchObject({ status: "FOUND", latitude: 41.1496, accuracy: "EXACT", source: "GEOCODER" });
    expect(await loc(twinNowhere)).toMatchObject({ status: "NOT_FOUND" });

    // Nada mudou: a passagem seguinte não pede nada.
    expect((await run()).summary).toBe("Nada à espera");
    expect(hits).toHaveLength(0);
  });

  it("a morada mudada tira a posição (mesmo a posta à mão) e volta a localizar; sem morada, a linha sai", async () => {
    await useOwn();
    const id = await company("Gráfica Direita", { address: "Rua Direita 12", postalCode: "4000-123", city: "Porto" });
    await run();
    await api().put(`/maps/companies/${id}/location`).set("Authorization", comercial).send({ latitude: 41.2, longitude: -8.5 }).expect(200);
    // Só espaços e maiúsculas: a mesma morada, a correção fica.
    await api().patch(`/companies/${id}`).set("Authorization", admin).send({ city: "  porto " }).expect(200);
    await run();
    expect(await loc(id)).toMatchObject({ status: "FOUND", source: "MANUAL", latitude: 41.2 });

    hits.length = 0;
    await api().patch(`/companies/${id}`).set("Authorization", admin).send({ address: "Avenida da Boavista 1" }).expect(200);
    await run();
    expect(await loc(id)).toMatchObject({ status: "FOUND", source: "GEOCODER", accuracy: "STREET", latitude: 41.158, setById: null });
    expect(hits).toHaveLength(1);

    await api().patch(`/companies/${id}`).set("Authorization", admin).send({ address: "", postalCode: "", city: "" }).expect(200);
    await run();
    expect(await loc(id)).toBeNull();

    // Sem morada, posta à mão: fica.
    await api().put(`/maps/companies/${id}/location`).set("Authorization", comercial).send({ latitude: 40, longitude: -8 }).expect(200);
    await run();
    expect(await loc(id)).toMatchObject({ status: "FOUND", source: "MANUAL" });
    // Apagar a empresa apaga a posição.
    await api().delete(`/companies/${id}`).set("Authorization", admin).expect(204);
    expect(await prisma().mapLocation.count()).toBe(0);
  });

  it("falhas: volta a tentar mais tarde, à quinta fica «Falhou»; um 429 para a passagem", async () => {
    await useOwn();
    reply = () => ({ status: 500, body: { error: "x" } });
    const id = await company("Gráfica Direita", { address: "Rua Direita 12" });
    const before = Date.now();
    expect((await run()).summary).toBe("0 localizada(s), 0 não encontrada(s), 1 com falha");
    const first = (await loc(id))!;
    expect(first).toMatchObject({ status: "PENDING", attempts: 1 });
    expect(first.nextAttemptAt.getTime() - before).toBeGreaterThanOrEqual(5 * 60_000 - 1000);
    expect(first.nextAttemptAt.getTime() - before).toBeLessThan(6 * 60_000);
    // Ainda não chegou a hora: nenhum pedido.
    hits.length = 0;
    await run();
    expect(hits).toHaveLength(0);

    await prisma().mapLocation.update({ where: { companyId: id }, data: { attempts: 4, nextAttemptAt: new Date(Date.now() - 1000) } });
    await run();
    expect(await loc(id)).toMatchObject({ status: "FAILED", attempts: 5 });
    // «Falhou» não volta à fila sozinha.
    hits.length = 0;
    await run();
    expect(hits).toHaveLength(0);

    // 429: para a passagem (a segunda empresa nem chega a ser pedida).
    reply = () => ({ status: 429, body: [] });
    await company("Outra", { address: "Rua A 1" });
    await company("Mais Outra", { address: "Rua B 2" });
    expect((await run()).summary).toBe("0 localizada(s), 0 não encontrada(s), 1 com falha, o fornecedor pediu para parar");
    expect(hits).toHaveLength(1);
    expect(await prisma().mapLocation.count({ where: { status: "PENDING", attempts: 0 } })).toBe(1);
  });

  it("corrigir à mão e localizar outra vez: permissões, auditoria e sem copiar o guardado", async () => {
    await useOwn();
    const id = await company("Gráfica Direita", { address: "Rua Direita 12", postalCode: "4000-123", city: "Porto" });
    await run();
    const put = (auth: string, body: unknown) => api().put(`/maps/companies/${id}/location`).set("Authorization", auth).send(body as object);
    await put(leitura, { latitude: 41, longitude: -8 }).expect(403);
    expect((await put(comercial, { latitude: 91, longitude: -8 }).expect(400)).body.message).toEqual(["A latitude vai de -90 a 90"]);
    expect((await put(comercial, { latitude: "41", longitude: -8 }).expect(400)).body.message).toContain("A latitude tem de ser um número");
    await api().put("/maps/companies/00000000-0000-4000-8000-000000000000/location").set("Authorization", comercial).send({ latitude: 1, longitude: 1 }).expect(404);

    const manual = (await put(comercial, { latitude: 41.2, longitude: -8.5 }).expect(200)).body;
    expect(manual).toMatchObject({ companyId: id, hasAddress: true, location: { status: "FOUND", source: "MANUAL", accuracy: null, latitude: 41.2, longitude: -8.5, setBy: { id: comercialId, name: "Bruno" } } });
    expect((await get(`/maps/companies/${id}/location`, leitura).expect(200)).body).toEqual(manual);
    // A fila não mexe numa posição encontrada.
    await run();
    expect(await loc(id)).toMatchObject({ source: "MANUAL" });

    await api().post(`/maps/companies/${id}/locate`).set("Authorization", leitura).expect(403);
    hits.length = 0;
    const again = (await api().post(`/maps/companies/${id}/locate`).set("Authorization", comercial).expect(200)).body;
    expect(again.location).toMatchObject({ status: "FOUND", source: "GEOCODER", accuracy: "EXACT", setBy: null });
    expect(hits).toHaveLength(1);

    const audit = await prisma().auditEvent.findMany({ where: { action: { startsWith: "maps." } }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a) => [a.action, a.targetId, a.metadata])).toEqual([
      ["maps.location.manual", id, { latitude: 41.2, longitude: -8.5 }],
      ["maps.location.relocate", id, { provider: "NOMINATIM_OWN" }],
    ]);

    // Sem morada, não há o que localizar; uma falha agora fica para a fila.
    const none = await company("Sem Morada");
    expect((await api().post(`/maps/companies/${none}/locate`).set("Authorization", comercial).expect(400)).body.message).toBe("A empresa não tem morada");
    reply = () => ({ status: 503, body: [] });
    const failed = (await api().post(`/maps/companies/${id}/locate`).set("Authorization", comercial).expect(200)).body;
    expect(failed.location).toMatchObject({ status: "PENDING", attempts: 1, latitude: null });
  });

  it("o mapa: grupos e pontos na caixa, com os filtros", async () => {
    const owner = comercialId;
    const ids: Record<string, string> = {};
    const place = async (name: string, lat: number, lng: number, extra: Record<string, unknown> = {}) => {
      ids[name] = await company(name, {}, extra);
      await api().put(`/maps/companies/${ids[name]}/location`).set("Authorization", admin).send({ latitude: lat, longitude: lng }).expect(200);
    };
    // Três no Porto (juntos), um em Lisboa, um em Faro, um em Madrid (fora da caixa).
    await place("Porto A", 41.15, -8.61, { status: "ATIVO", ownerId: owner });
    await place("Porto B", 41.151, -8.611, { status: "ATIVO" });
    await place("Porto C", 41.152, -8.612, { status: "POTENCIAL" });
    // No mesmo prédio que a Porto A: aproximado, as duas são pontos (sem grupo).
    await place("Porto D", 41.15, -8.61, { status: "POTENCIAL" });
    await place("Lisboa", 38.72, -9.14, { status: "ATIVO", ownerId: owner });
    await place("Faro", 37.02, -7.93, { status: "PERDIDO" });
    await place("Madrid", 40.42, -3.7, { status: "ATIVO" });
    // Braga: a mesma longitude do Porto, mais a norte (fora da caixa do Porto só pela latitude).
    await place("Braga", 41.55, -8.61, { status: "INATIVO" });
    const pt = "south=36&west=-10&north=42.5&east=-6";

    const z7 = (await get(`/maps/companies?${pt}&zoom=7`).expect(200)).body;
    expect(z7.clusters).toEqual([{ latitude: expect.closeTo(41.151, 3), longitude: expect.closeTo(-8.611, 3), count: 4 }]);
    expect(z7.points.map((p: { name: string }) => p.name).sort()).toEqual(["Braga", "Faro", "Lisboa"]);
    expect(z7.points.find((p: { name: string }) => p.name === "Lisboa")).toEqual({
      companyId: ids.Lisboa, name: "Lisboa", status: "ATIVO", address: null, postalCode: null, city: null, latitude: 38.72, longitude: -9.14, accuracy: null, source: "MANUAL",
    });
    expect(z7).toMatchObject({ total: 7, truncated: false });

    // Aproximado, já não há grupos.
    const z17 = (await get(`/maps/companies?south=41.14&west=-8.62&north=41.16&east=-8.6&zoom=17`, leitura).expect(200)).body;
    expect(z17.clusters).toEqual([]);
    expect(z17.points.map((p: { name: string }) => p.name).sort()).toEqual(["Porto A", "Porto B", "Porto C", "Porto D"]);

    const names = async (qs: string) => ((await get(`/maps/companies?${pt}&zoom=17&${qs}`).expect(200)).body.points as Array<{ name: string }>).map((p) => p.name).sort();
    expect(await names("status=ATIVO")).toEqual(["Lisboa", "Porto A", "Porto B"]);
    expect(await names("status=ATIVO,PERDIDO")).toEqual(["Faro", "Lisboa", "Porto A", "Porto B"]);
    expect(await names(`ownerId=${owner}`)).toEqual(["Lisboa", "Porto A"]);

    // Com assistências em aberto (as fechadas não contam).
    await prisma().workItem.create({ data: { title: "Impressora avariada", typeId: "ASSISTENCIA", assigneeId: owner, companyId: ids.Faro } });
    await prisma().workItem.create({ data: { title: "Já resolvida", typeId: "ASSISTENCIA", status: "DONE", assigneeId: owner, companyId: ids.Lisboa } });
    await prisma().workItem.create({ data: { title: "Visita", typeId: "VISITA", assigneeId: owner, companyId: ids["Porto A"] } });
    expect(await names("openService=true")).toEqual(["Faro"]);

    // Recusas.
    expect((await get(`/maps/companies?south=42&west=-10&north=36&east=-6&zoom=7`).expect(400)).body.message).toBe("A caixa do mapa está ao contrário");
    expect((await get(`/maps/companies?south=-95&west=-10&north=36&east=-6&zoom=7`).expect(400)).body.message).toBe("A caixa do mapa sai dos limites");
    await get(`/maps/companies?${pt}&zoom=21`).expect(400);
    await get(`/maps/companies?${pt}`).expect(400);
    await get(`/maps/companies?${pt}&zoom=7&status=ABERTO`).expect(400);
    await disableModule("assistencias");
    expect((await get(`/maps/companies?${pt}&zoom=7&openService=true`).expect(400)).body.message).toBe("O módulo das assistências está desligado");
    expect((await get("/maps/config").expect(200)).body.serviceCases).toBe(false);
  });

  it("por localizar: os problemas, a contagem e a lista paginada com pesquisa sem acentos", async () => {
    await useOwn();
    await company("Gráfica Direita", { address: "Rua Direita 12", postalCode: "4000-123", city: "Porto" });
    const postcode = await company("Papelaria São João", { address: "Rua Perdida 1", postalCode: "4000-123", city: "Porto" });
    await company("Nenhures", { address: "Rua Que Não Existe" });
    reply = () => ({ status: 500, body: [] });
    await run();
    reply = defaultReply;
    // As três ficaram com falha; volta a tentar já.
    await prisma().mapLocation.updateMany({ data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    await run();
    const failed = await company("Falhada", { address: "Rua F 1" });
    await run();
    await prisma().mapLocation.update({ where: { companyId: failed }, data: { status: "FAILED", attempts: 5 } });
    // A À Espera entra numa passagem «só à mão»: fica com a linha, sem ser localizada.
    await company("À Espera", { address: "Rua E 1" });
    await settings({ geocoder: "NONE" }).expect(200);
    await run();

    expect((await get("/maps/pending/summary").expect(200)).body).toEqual({ PENDING: 1, NOT_FOUND: 1, FAILED: 1, IMPRECISE: 1 });
    const page = async (qs: string) => (await get(`/maps/pending?${qs}`).expect(200)).body as { items: Array<{ name: string; status: string; accuracy: string | null }>; nextCursor: string | null };
    const all = await page("");
    expect(all.items.map((i) => i.name).sort()).toEqual(["Falhada", "Nenhures", "Papelaria São João", "À Espera"]);
    expect(all.items.some((i) => i.name === "Gráfica Direita")).toBe(false);
    expect((await page("problem=IMPRECISE")).items).toEqual([expect.objectContaining({ companyId: postcode, name: "Papelaria São João", status: "FOUND", accuracy: "POSTCODE" })]);
    expect((await page("problem=NOT_FOUND")).items.map((i) => i.name)).toEqual(["Nenhures"]);
    expect((await page("q=sao joao")).items.map((i) => i.name)).toEqual(["Papelaria São João"]);
    expect((await page("q=ESPERA")).items.map((i) => i.name)).toEqual(["À Espera"]);

    // Paginação: 2 + 2, sem repetir.
    const p1 = await page("limit=2");
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = await page(`limit=2&cursor=${p1.nextCursor}`);
    expect(p2.items).toHaveLength(2);
    expect(p2.nextCursor).toBeNull();
    expect(new Set([...p1.items, ...p2.items].map((i) => i.name)).size).toBe(4);
    await get("/maps/pending?problem=OUTRO").expect(400);
    await get("/maps/pending?limit=101").expect(400);
  });
});
