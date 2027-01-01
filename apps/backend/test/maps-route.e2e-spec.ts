import { INestApplication } from "@nestjs/common";
import { Role, WorkItemStatus } from "@prisma/client";
import * as http from "node:http";
import { AddressInfo } from "node:net";
import * as request from "supertest";
import { bearerFor, createTestApp, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { PermissionsService } from "../src/auth/permissions.service";
import { ScopesService } from "../src/auth/scopes.service";
import { ROUTER_USER_AGENT, straightMeters } from "../src/maps/route-rules";

// Fase 10g2 (docs/plano-fase-10-modulos-adicionais.md): a rota do dia, com um OSRM falso (o «próprio»).
describe("Mapas: rota do dia (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let bruno: { id: string; auth: string };

  // --- O OSRM falso: durações e distâncias a partir da linha reta (as distâncias × 1,25; 10 m/s na matriz) ---
  let server: http.Server;
  let osrmUrl: string;
  const hits: Array<{ service: string; path: string; ua: string | undefined }> = [];
  let failing = false;
  /** Troca a matriz, para a ordem do OSRM ser diferente da que a linha reta daria. */
  let tableOf: ((pts: Array<{ latitude: number; longitude: number }>) => number[][]) | null = null;

  const DAY = "2027-03-10";
  const at = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00.000Z`);

  const person = async (name: string, role: Role, managerId: string | null = null) => {
    const u = await prisma().user.create({ data: { email: `${name.toLowerCase()}@e2e.test`, name, role, passwordHash: "x", managerId } });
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
  const company = async (name: string, pos?: [number, number]) => {
    const id = (await api().post("/companies").set("Authorization", admin).send({ name, address: `Rua ${name}`, city: "Porto" }).expect(201)).body.id as string;
    if (pos) await api().put(`/maps/companies/${id}/location`).set("Authorization", admin).send({ latitude: pos[0], longitude: pos[1] }).expect(200);
    return id;
  };
  const task = (title: string, assigneeId: string, companyId: string | null, when: Date, extra: { typeId?: string; status?: WorkItemStatus; scheduled?: boolean } = {}) =>
    prisma().workItem.create({
      data: {
        title,
        assigneeId,
        companyId,
        typeId: extra.typeId ?? "VISITA",
        status: extra.status ?? "PENDING",
        ...(extra.scheduled === false ? { dueDate: when } : { scheduledStart: when }),
      },
    });
  const route = (query: Record<string, string | boolean | number>, auth = bruno.auth) =>
    api().get("/maps/route").query({ date: DAY, tz: "Europe/Lisbon", ...query }).set("Authorization", auth);
  const names = (body: { stops: Array<{ company: { name: string } }> }) => body.stops.map((s) => s.company.name);

  beforeAll(async () => {
    app = await createTestApp();
    server = http.createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://x");
      const m = /^\/(table|route)\/v1\/driving\/(.+)$/.exec(u.pathname);
      hits.push({ service: m?.[1] ?? "?", path: decodeURIComponent(u.pathname) + u.search, ua: req.headers["user-agent"] });
      if (!m || failing) {
        res.writeHead(500).end("{}");
        return;
      }
      const pts = decodeURIComponent(m[2]).split(";").map((c) => {
        const [lng, lat] = c.split(",").map(Number);
        return { latitude: lat, longitude: lng };
      });
      const body =
        m[1] === "table"
          ? { code: "Ok", durations: tableOf ? tableOf(pts) : pts.map((a) => pts.map((b) => Math.round(straightMeters(a, b) / 10))) }
          : {
              code: "Ok",
              routes: [
                {
                  legs: pts.slice(1).map((b, i) => {
                    const distance = Math.round(straightMeters(pts[i], b) * 1.25);
                    return { distance, duration: Math.round(distance / 12) };
                  }),
                  geometry: { type: "LineString", coordinates: pts.map((p) => [p.longitude, p.latitude]) },
                },
              ],
            };
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    osrmUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await enable("mapas");
    await app.get(PermissionsService).reload();
    await app.get(ScopesService).reload();
    hits.length = 0;
    failing = false;
    tableOf = null;
    admin = (await person("Ana", "ADMINISTRADOR")).auth;
    bruno = await person("Bruno", "COMERCIAL");
  });

  afterAll(async () => {
    await app.close();
    await new Promise((r) => server.close(r));
  });

  it("módulo desligado e definições: o OSRM próprio pede endereço e a sede tem de se perceber", async () => {
    await disableModule("mapas");
    await route({}).expect(404);
    await enable("mapas");

    expect((await api().get("/maps/config").set("Authorization", bruno.auth).expect(200)).body).toMatchObject({ router: "NONE", routerProblem: null, hasRouteBase: false });
    expect((await settings({ router: "OSRM_OWN" }).expect(400)).body.message).toEqual(["Endereço do OSRM próprio: é obrigatório com o OSRM próprio"]);
    expect((await settings({ router: "OSRM_OWN", osrmUrl: "osrm:5000" }).expect(400)).body.message[0]).toMatch(/OSRM próprio: tem de ser/);
    expect((await settings({ routeBase: "Lisboa" }).expect(400)).body.message[0]).toMatch(/Sede/);
    await settings({ router: "OSRM_OWN", osrmUrl, routeBase: "41.15, -8.62" }).expect(200);
    expect((await api().get("/maps/config").set("Authorization", bruno.auth).expect(200)).body).toMatchObject({ router: "OSRM_OWN", routerProblem: null, hasRouteBase: true });

    // Um endereço que não serve, gravado por fora das definições: o aviso, e a rota em linha reta sem pedidos.
    await prisma().moduleSetting.update({ where: { moduleId: "mapas" }, data: { options: { router: "OSRM_OWN", osrmUrl: "não é endereço" } } });
    await app.get(ModulesService).reload();
    const problem = "O endereço do OSRM próprio não serve: as distâncias são em linha reta";
    expect((await api().get("/maps/config").set("Authorization", bruno.auth).expect(200)).body).toMatchObject({ routerProblem: problem, hasRouteBase: false });
    const a = await company("Alfa", [41.15, -8.61]);
    const b = await company("Beta", [41.16, -8.6]);
    await task("Visita Alfa", bruno.id, a, at("09:00"));
    await task("Visita Beta", bruno.id, b, at("10:00"));
    const body = (await route({}).expect(200)).body;
    expect(body).toMatchObject({ provider: "STRAIGHT", start: "FIRST", warnings: [problem] });
    expect(hits).toHaveLength(0);
  });

  it("as tarefas do dia: os tipos, juntas por empresa, pela hora, no fuso do browser; sem empresa e sem posição à parte", async () => {
    const a = await company("Alfa", [41.15, -8.61]);
    const b = await company("Beta", [41.16, -8.6]);
    const c = await company("Gama", [41.17, -8.59]);
    const d = await company("Delta", [41.18, -8.58]);
    const e = await company("Épsilon");
    const f = await company("Fim do dia", [41.19, -8.57]);
    const other = await person("Carla", "COMERCIAL");
    // Criadas fora de ordem: a rota ordena as tarefas de cada paragem e as paragens pela primeira tarefa.
    await task("Visita Beta", bruno.id, b, at("11:00"));
    await task("Visita Alfa à tarde", bruno.id, a, at("11:30"));
    await task("Assistência Alfa", bruno.id, a, at("10:00"), { typeId: "ASSISTENCIA" });
    await task("Visita Alfa", bruno.id, a, at("09:00"));
    await task("Chamada Gama", bruno.id, c, at("14:00"), { typeId: "CHAMADA" });
    await task("Visita cancelada", bruno.id, c, at("15:00"), { status: "CANCELLED" });
    await task("Visita feita", bruno.id, d, at("16:00"), { status: "DONE" });
    await task("Visita sem empresa", bruno.id, null, at("12:00"));
    await task("Visita por localizar", bruno.id, e, at("13:00"));
    // Só com prazo (sem hora marcada): conta pelo prazo.
    await task("Visita ao fim do dia", bruno.id, f, at("23:30"), { scheduled: false });
    await task("Visita de outro dia", bruno.id, a, at("09:00", "2027-03-11"));
    await task("Visita da Carla", other.id, a, at("09:30"));

    const body = (await route({}).expect(200)).body;
    expect(body.user).toEqual({ id: bruno.id, name: "Bruno" });
    expect(body).toMatchObject({ date: DAY, order: "TIME", start: "FIRST", roundTrip: false, provider: "STRAIGHT", origin: null, absence: null, warnings: [] });
    expect(names(body)).toEqual(["Alfa", "Beta", "Delta", "Fim do dia"]);
    expect(body.stops[0].items.map((i: { title: string }) => i.title)).toEqual(["Visita Alfa", "Assistência Alfa", "Visita Alfa à tarde"]);
    expect(body.stops[0].items[1]).toMatchObject({ typeId: "ASSISTENCIA", typeName: "Assistência", status: "PENDING", scheduled: true, at: at("10:00").toISOString() });
    expect(body.stops[2].items[0]).toMatchObject({ title: "Visita feita", status: "DONE" });
    expect(body.stops[3].items[0]).toMatchObject({ title: "Visita ao fim do dia", scheduled: false, end: null });
    expect(body.stops[0]).toMatchObject({ latitude: 41.15, longitude: -8.61, source: "MANUAL", accuracy: null, leg: null, company: { id: a, name: "Alfa", city: "Porto" } });
    expect(body.noCompany.map((i: { title: string }) => i.title)).toEqual(["Visita sem empresa"]);
    expect(body.noPosition).toEqual([{ company: expect.objectContaining({ id: e, name: "Épsilon" }), items: [expect.objectContaining({ title: "Visita por localizar" })] }]);

    // Em linha reta: cada troço é a distância entre as paragens, sem duração.
    const alfaBeta = straightMeters({ latitude: 41.15, longitude: -8.61 }, { latitude: 41.16, longitude: -8.6 });
    expect(body.stops[1].leg).toEqual({ meters: alfaBeta, seconds: null });
    expect(body.totals.seconds).toBeNull();
    expect(body.totals.meters).toBeCloseTo(body.stops.slice(1).reduce((s: number, x: { leg: { meters: number } }) => s + x.leg.meters, 0), 6);
    expect(body.geometry).toEqual([]);
    expect(body.back).toBeNull();
    // Sem origem: a ligação parte da posição do aparelho e passa por todas.
    expect(body.links).toHaveLength(1);
    const link = new URL(body.links[0]).searchParams;
    expect(link.get("origin")).toBeNull();
    expect(link.get("waypoints")).toBe("41.150000,-8.610000|41.160000,-8.600000|41.180000,-8.580000");
    expect(link.get("destination")).toBe("41.190000,-8.570000");

    // Outro fuso: a das 23:30 (UTC) já é dia 11 em Madrid.
    expect(names((await route({ tz: "Europe/Madrid" }).expect(200)).body)).toEqual(["Alfa", "Beta", "Delta"]);
    // Os tipos escolhidos.
    expect(names((await route({ typeIds: "CHAMADA" }).expect(200)).body)).toEqual(["Gama"]);
    expect(names((await route({ typeIds: "CHAMADA,VISITA" }).expect(200)).body)).toEqual(["Alfa", "Beta", "Gama", "Delta", "Fim do dia"]);
    expect((await route({ typeIds: "NADA" }).expect(200)).body).toMatchObject({ stops: [], noCompany: [], noPosition: [], links: [] });
    // Sem as assistências: a da Alfa sai, mesmo pedida.
    await disableModule("assistencias");
    expect((await route({}).expect(200)).body.stops[0].items.map((i: { title: string }) => i.title)).toEqual(["Visita Alfa", "Visita Alfa à tarde"]);
    expect(names((await route({ typeIds: "ASSISTENCIA" }).expect(200)).body)).toEqual([]);
    // Um dia sem nada.
    expect((await route({ date: "2027-03-12" }).expect(200)).body).toMatchObject({ stops: [], totals: { meters: 0, seconds: null }, links: [] });
  });

  it("a ordem e a partida, com o OSRM: pela hora, a mais curta, a sede, a posição, o regresso e a memória", async () => {
    await settings({ router: "OSRM_OWN", osrmUrl, routeBase: "41.10, -8.60" }).expect(200);
    // Numa linha para norte a partir da sede: pela hora, a rota vai e vem; a mais curta vai direita.
    const far = await company("Longe", [41.3, -8.6]);
    const near = await company("Perto", [41.12, -8.6]);
    const mid = await company("Meio", [41.2, -8.6]);
    await task("Visita Longe", bruno.id, far, at("09:00"));
    await task("Visita Perto", bruno.id, near, at("10:00"));
    await task("Visita Meio", bruno.id, mid, at("11:00"));

    const byTime = (await route({}).expect(200)).body;
    expect(byTime).toMatchObject({ order: "TIME", start: "BASE", provider: "OSRM_OWN", origin: { latitude: 41.1, longitude: -8.6 }, warnings: [] });
    expect(names(byTime)).toEqual(["Longe", "Perto", "Meio"]);
    // Pela hora não é preciso a matriz: só a rota, a começar na sede, com o User-Agent do OpenCRM e só coordenadas.
    expect(hits.map((h) => h.service)).toEqual(["route"]);
    expect(hits[0].path).toBe("/route/v1/driving/-8.600000,41.100000;-8.600000,41.300000;-8.600000,41.120000;-8.600000,41.200000?overview=simplified&geometries=geojson&steps=false");
    expect(hits[0].ua).toBe(ROUTER_USER_AGENT);
    const legBaseFar = Math.round(straightMeters({ latitude: 41.1, longitude: -8.6 }, { latitude: 41.3, longitude: -8.6 }) * 1.25);
    expect(byTime.stops[0].leg).toEqual({ meters: legBaseFar, seconds: Math.round(legBaseFar / 12) });
    expect(byTime.totals.meters).toBe(byTime.stops.reduce((s: number, x: { leg: { meters: number } }) => s + x.leg.meters, 0));
    expect(byTime.totals.seconds).toBe(byTime.stops.reduce((s: number, x: { leg: { seconds: number } }) => s + x.leg.seconds, 0));
    expect(byTime.geometry).toEqual([[41.1, -8.6], [41.3, -8.6], [41.12, -8.6], [41.2, -8.6]]);
    const timeLink = new URL(byTime.links[0]).searchParams;
    expect(timeLink.get("origin")).toBe("41.100000,-8.600000");
    expect(timeLink.get("destination")).toBe("41.200000,-8.600000");

    hits.length = 0;
    const shortest = (await route({ order: "SHORTEST" }).expect(200)).body;
    expect(names(shortest)).toEqual(["Perto", "Meio", "Longe"]);
    expect(hits.map((h) => h.service)).toEqual(["table", "route"]);
    expect(hits[0].path).toBe("/table/v1/driving/-8.600000,41.100000;-8.600000,41.300000;-8.600000,41.120000;-8.600000,41.200000?annotations=duration");
    expect(shortest.totals.meters).toBeLessThan(byTime.totals.meters);
    // O mesmo pedido outra vez: a memória responde, sem pedidos novos.
    hits.length = 0;
    expect(names((await route({ order: "SHORTEST" }).expect(200)).body)).toEqual(["Perto", "Meio", "Longe"]);
    expect(hits).toHaveLength(0);

    // A matriz do OSRM manda (não a linha reta): aqui chegar ao «Meio» primeiro é o mais barato.
    tableOf = (pts) => pts.map((a, i) => pts.map((b, j) => (i === j ? 0 : i === 0 && j === 3 ? 1 : j === 0 ? 1 : 1000 + Math.round(straightMeters(a, b) / 10))));
    await settings({ routeBase: "41.1001, -8.6" }).expect(200); // outra sede: um pedido que não está na memória
    expect(names((await route({ order: "SHORTEST" }).expect(200)).body)[0]).toBe("Meio");
    tableOf = null;

    // Com regresso: o último troço volta à sede; a ligação acaba lá.
    const round = (await route({ order: "SHORTEST", roundTrip: true }).expect(200)).body;
    expect(round.roundTrip).toBe(true);
    expect(round.back).toEqual({ meters: expect.any(Number), seconds: expect.any(Number) });
    expect(round.totals.meters).toBe(round.stops.reduce((s: number, x: { leg: { meters: number } }) => s + x.leg.meters, 0) + round.back.meters);
    expect(new URL(round.links[0]).searchParams.get("destination")).toBe("41.100100,-8.600000");

    // A primeira paragem como partida: sem troço até ela; a mais curta mantém-na em primeiro.
    const first = (await route({ start: "FIRST", order: "SHORTEST" }).expect(200)).body;
    expect(first.origin).toBeNull();
    expect(names(first)[0]).toBe("Longe");
    expect(first.stops[0].leg).toBeNull();
    expect(new URL(first.links[0]).searchParams.get("origin")).toBeNull();

    // A minha posição: vem no pedido e não se guarda.
    const here = (await route({ start: "HERE", lat: 41.35, lng: -8.6, order: "SHORTEST" }).expect(200)).body;
    expect(here.origin).toEqual({ latitude: 41.35, longitude: -8.6 });
    expect(names(here)).toEqual(["Longe", "Meio", "Perto"]);
    expect((await route({ start: "HERE" }).expect(400)).body.message).toEqual(expect.arrayContaining(["A latitude tem de ser um número"]));
    expect((await route({ start: "HERE", lat: 91, lng: 0 }).expect(400)).body.message).toEqual(["A latitude vai de -90 a 90"]);
    expect((await route({ order: "OUTRA" }).expect(400)).body.message).toEqual(["Ordem desconhecida"]);
    expect((await route({ start: "OUTRA" }).expect(400)).body.message).toEqual(["Partida desconhecida"]);

    // Sem sede nas definições: a partida por omissão é a primeira paragem, e pedir a sede é um erro.
    await settings({ routeBase: "" }).expect(200);
    expect((await route({}).expect(200)).body.start).toBe("FIRST");
    expect((await route({ start: "BASE" }).expect(400)).body.message).toBe("Não há sede nas definições do módulo: escolhe outra partida");
  });

  it("sem OSRM e com falhas: em linha reta, com aviso quando o OSRM não responde", async () => {
    const a = await company("Alfa", [41.15, -8.61]);
    const b = await company("Beta", [41.2, -8.61]);
    const c = await company("Gama", [41.16, -8.61]);
    await task("Visita Alfa", bruno.id, a, at("09:00"));
    await task("Visita Beta", bruno.id, b, at("10:00"));
    await task("Visita Gama", bruno.id, c, at("11:00"));
    // Sem fornecedor: a mais curta também se faz, em linha reta, sem pedidos.
    const straight = (await route({ order: "SHORTEST" }).expect(200)).body;
    expect(straight).toMatchObject({ provider: "STRAIGHT", warnings: [] });
    expect(names(straight)).toEqual(["Alfa", "Gama", "Beta"]);
    expect(hits).toHaveLength(0);

    await settings({ router: "OSRM_OWN", osrmUrl }).expect(200);
    failing = true;
    const failed = (await route({ order: "SHORTEST" }).expect(200)).body;
    expect(failed).toMatchObject({ provider: "STRAIGHT", warnings: ["O OSRM não respondeu: as distâncias são em linha reta"], geometry: [] });
    expect(names(failed)).toEqual(["Alfa", "Gama", "Beta"]);
    // Falhou a matriz: não se pede a rota a seguir.
    expect(hits.map((h) => h.service)).toEqual(["table"]);
    // Pela hora só há o pedido da rota; a falha dá o mesmo aviso, uma vez.
    hits.length = 0;
    expect((await route({}).expect(200)).body).toMatchObject({ provider: "STRAIGHT", warnings: ["O OSRM não respondeu: as distâncias são em linha reta"] });
    expect(hits.map((h) => h.service)).toEqual(["route"]);
    // A falha não fica na memória: quando volta, responde.
    failing = false;
    expect((await route({}).expect(200)).body).toMatchObject({ provider: "OSRM_OWN", warnings: [] });
  });

  it("o âmbito: a rota de outra pessoa só com as tarefas dela à vista; pedidos inválidos", async () => {
    const chefe = await person("Chefe", "COMERCIAL");
    await prisma().user.update({ where: { id: bruno.id }, data: { managerId: chefe.id } });
    const a = await company("Alfa", [41.15, -8.61]);
    await task("Visita Alfa", bruno.id, a, at("09:00"));
    // Sem configuração: todos veem tudo.
    expect(names((await route({ userId: bruno.id }, chefe.auth).expect(200)).body)).toEqual(["Alfa"]);
    // Só as suas: a do Bruno é recusada ao chefe; a dele próprio (vazia) não.
    await app.get(ScopesService).set("workItems", "COMERCIAL", "OWN");
    expect((await route({ userId: bruno.id }, chefe.auth).expect(403)).body.message).toBe("Não podes ver as tarefas desta pessoa");
    expect((await route({}, chefe.auth).expect(200)).body).toMatchObject({ user: { id: chefe.id }, stops: [] });
    // As da equipa: o chefe vê a do Bruno; o Bruno não vê a do chefe.
    await app.get(ScopesService).set("workItems", "COMERCIAL", "TEAM");
    expect(names((await route({ userId: bruno.id }, chefe.auth).expect(200)).body)).toEqual(["Alfa"]);
    await route({ userId: chefe.id }).expect(403);
    // O Administrador vê todos; uma pessoa que não existe é 404.
    expect(names((await route({ userId: bruno.id }, admin).expect(200)).body)).toEqual(["Alfa"]);
    expect((await route({ userId: "00000000-0000-4000-8000-000000000000" }, admin).expect(404)).body.message).toBe("Pessoa não encontrada");

    expect((await route({ date: "2027-02-30" }).expect(400)).body.message).toBe("Dia inválido");
    expect((await route({ date: "10/03/2027" }).expect(400)).body.message).toEqual(["O dia tem de ser AAAA-MM-DD"]);
    expect((await route({ tz: "Lua/Base" }).expect(400)).body.message).toBe("Fuso horário desconhecido");
    expect((await route({ userId: "x" }).expect(400)).body.message).toEqual(["Pessoa inválida"]);
    await api().get("/maps/route").query({ date: DAY }).expect(401);
  });

  it("a ausência: o aviso só a quem vê as ausências da pessoa, e o tipo sensível escondido", async () => {
    await enable("mapas", "ferias");
    const chefe = await person("Chefe", "COMERCIAL");
    const colega = await person("Colega", "COMERCIAL");
    await prisma().user.update({ where: { id: bruno.id }, data: { managerId: chefe.id } });
    const ferias = await prisma().leaveType.create({ data: { name: "Férias", unit: "WORKING_DAYS" } });
    const doenca = await prisma().leaveType.create({ data: { name: "Doença", unit: "CALENDAR_DAYS", sensitive: true } });
    const leave = (typeId: string, start: string, end: string, extra: Record<string, unknown> = {}) =>
      prisma().leaveRequest.create({
        data: { userId: bruno.id, typeId, startDate: new Date(start), endDate: new Date(end), days: 1, status: "APPROVED", createdById: bruno.id, ...extra },
      });

    expect((await route({}).expect(200)).body.absence).toBeNull();
    const r = await leave(ferias.id, "2027-03-09", "2027-03-11");
    expect((await route({}).expect(200)).body.absence).toBe("Ausente neste dia (Férias)");
    expect((await route({ userId: bruno.id }, chefe.auth).expect(200)).body.absence).toBe("Ausente neste dia (Férias)");
    // Um colega (vê as tarefas de todos, mas não as ausências do Bruno) e o Administrador (vê tudo).
    expect((await route({ userId: bruno.id }, colega.auth).expect(200)).body.absence).toBeNull();
    expect((await route({ userId: bruno.id }, admin).expect(200)).body.absence).toBe("Ausente neste dia (Férias)");
    // Fora do período, ou não aprovada: nada.
    expect((await route({ date: "2027-03-12" }).expect(200)).body.absence).toBeNull();
    await prisma().leaveRequest.update({ where: { id: r.id }, data: { status: "PENDING" } });
    expect((await route({}).expect(200)).body.absence).toBeNull();

    // Um tipo sensível: a própria e a gestão veem o tipo; o chefe só «Ausente».
    await leave(doenca.id, DAY, DAY);
    expect((await route({}).expect(200)).body.absence).toBe("Ausente neste dia (Doença)");
    expect((await route({ userId: bruno.id }, chefe.auth).expect(200)).body.absence).toBe("Ausente neste dia");
    expect((await route({ userId: bruno.id }, admin).expect(200)).body.absence).toBe("Ausente neste dia (Doença)");
    await prisma().leaveRequest.deleteMany();

    // Os meios dias: começa à tarde no primeiro dia; acaba ao meio-dia no último.
    await leave(ferias.id, DAY, "2027-03-12", { startHalf: true });
    expect((await route({}).expect(200)).body.absence).toBe("Ausente à tarde (Férias)");
    await prisma().leaveRequest.deleteMany();
    await leave(ferias.id, "2027-03-08", DAY, { endHalf: true });
    expect((await route({}).expect(200)).body.absence).toBe("Ausente de manhã (Férias)");
    // Os meios dias só contam no primeiro e no último dia: a meio do período é o dia todo.
    await prisma().leaveRequest.deleteMany();
    await leave(ferias.id, "2027-03-08", "2027-03-12", { startHalf: true, endHalf: true });
    expect((await route({}).expect(200)).body.absence).toBe("Ausente neste dia (Férias)");
    // Com as férias desligadas, não se diz nada.
    await disableModule("ferias");
    expect((await route({}).expect(200)).body.absence).toBeNull();
  });

  it("no máximo 25 paragens: as seguintes ficam de fora, com aviso, e as ligações partem-se", async () => {
    for (let i = 0; i < 26; i++) {
      const id = await company(`Loja ${String(i).padStart(2, "0")}`, [41 + i / 100, -8.6]);
      await task(`Visita ${i}`, bruno.id, id, new Date(at("08:00").getTime() + i * 60_000));
    }
    const body = (await route({}).expect(200)).body;
    expect(body.stops).toHaveLength(25);
    expect(names(body)[24]).toBe("Loja 24");
    expect(body.warnings).toEqual(["Só cabem 25 paragens numa rota: 1 ficou de fora (as últimas pela hora)"]);
    // 25 paragens sem origem: partes de 10, 10 e 5 (cada uma a partir do fim da anterior).
    expect(body.links).toHaveLength(3);
    expect(new URL(body.links[1]).searchParams.get("origin")).toBe(new URL(body.links[0]).searchParams.get("destination"));
  });
});
