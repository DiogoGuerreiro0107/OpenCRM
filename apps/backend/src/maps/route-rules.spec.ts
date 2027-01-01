import {
  GOOGLE_MAX_WAYPOINTS,
  TtlCache,
  googleDirectionsLink,
  googleDirectionsLinks,
  nearestNeighbour,
  osrmCoordinates,
  parseOsrmRoute,
  parseOsrmTable,
  parseRouteBase,
  pathCost,
  shortestOrder,
  straightMatrix,
  straightMeters,
  straightRoute,
  twoOpt,
} from "./route-rules";
import { mapsSettingsError } from "./maps-rules";

describe("Rota do dia: regras (Fase 10g2)", () => {
  const p = (latitude: number, longitude: number) => ({ latitude, longitude });

  it("a distância em linha reta (Lisboa–Porto uns 274 km; o mesmo ponto 0)", () => {
    const d = straightMeters(p(38.7223, -9.1393), p(41.1579, -8.6291));
    expect(d).toBeGreaterThan(272_000);
    expect(d).toBeLessThan(276_000);
    expect(straightMeters(p(41, -8), p(41, -8))).toBe(0);
    // Simétrica, e um grau de latitude são uns 111 km.
    expect(straightMeters(p(40, -8), p(41, -8))).toBeCloseTo(straightMeters(p(41, -8), p(40, -8)), 6);
    expect(Math.round(straightMeters(p(40, -8), p(41, -8)) / 1000)).toBe(111);
    expect(straightMatrix([p(40, -8), p(41, -8)])).toEqual([
      [0, straightMeters(p(40, -8), p(41, -8))],
      [straightMeters(p(41, -8), p(40, -8)), 0],
    ]);
  });

  it("o custo de um caminho, aberto e fechado", () => {
    const m = [
      [0, 1, 10],
      [2, 0, 3],
      [20, 4, 0],
    ];
    expect(pathCost(m, [0, 1, 2], false)).toBe(4);
    expect(pathCost(m, [0, 1, 2], true)).toBe(24);
    expect(pathCost(m, [0], true)).toBe(0);
    expect(pathCost(m, [], false)).toBe(0);
  });

  it("a ordem mais curta: vizinho mais próximo, partida fixa e casos pequenos", () => {
    expect(shortestOrder([], false)).toEqual([]);
    expect(shortestOrder([[0]], false)).toEqual([0]);
    expect(shortestOrder([[0, 5], [5, 0]], true)).toEqual([0, 1]);
    // Pontos numa reta, baralhados: 0 em 0 km, 1 em 30, 2 em 10, 3 em 20.
    const pos = [0, 30, 10, 20];
    const line = pos.map((a) => pos.map((b) => Math.abs(a - b)));
    expect(shortestOrder(line, false)).toEqual([0, 2, 3, 1]);
    // A partida é sempre o 0, mesmo a meio da reta.
    const mid = [15, 0, 30, 10];
    expect(shortestOrder(mid.map((a) => mid.map((b) => Math.abs(a - b))), false)[0]).toBe(0);
  });

  it("o vizinho mais próximo: o mais barato pela linha da matriz (de onde se está), empate pelo índice mais baixo", () => {
    expect(nearestNeighbour([])).toEqual([]);
    // Não simétrica: de 0, o 2 é o mais barato (ir), embora voltar de 2 a 0 seja caro.
    expect(nearestNeighbour([[0, 5, 1], [1, 0, 9], [9, 2, 0]])).toEqual([0, 2, 1]);
    // Tudo igual: pela ordem dos índices.
    const same = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => (i === j ? 0 : 3)));
    expect(nearestNeighbour(same)).toEqual([0, 1, 2, 3]);
  });

  it("o 2-opt: inverte também o fim do caminho, dá as voltas que forem precisas e não mexe na partida", () => {
    const pos = [0, 1, 2, 3];
    const line = pos.map((a) => pos.map((b) => Math.abs(a - b)));
    expect(twoOpt(line, [0, 1, 3, 2], false)).toEqual([0, 1, 2, 3]);
    // Uma volta só deixava o caminho em 17; até não melhorar, fica em 11.
    const m = [
      [0, 1, 3, 1, 4],
      [1, 0, 7, 9, 3],
      [2, 3, 0, 8, 6],
      [2, 7, 4, 0, 4],
      [5, 2, 6, 8, 0],
    ];
    const start = [0, 1, 2, 3, 4];
    expect(twoOpt(m, start, false)).toEqual([0, 3, 2, 1, 4]);
    expect(pathCost(m, twoOpt(m, start, false), false)).toBe(11);
    expect(start).toEqual([0, 1, 2, 3, 4]);
    // A partida fica no lugar, mesmo que outra fosse mais barata.
    expect(twoOpt(line, [2, 0, 1, 3], false)[0]).toBe(2);
    expect(twoOpt(line, [], false)).toEqual([]);
  });

  it("o 2-opt desfaz o cruzamento que o vizinho mais próximo deixa", () => {
    // Um quadrado com a partida num canto: o vizinho mais próximo pode cruzar; o caminho ótimo fechado é o perímetro.
    const pts = [p(0, 0), p(0, 1), p(1, 1), p(1, 0), p(0.5, 0.05)];
    const m = straightMatrix(pts);
    const order = shortestOrder(m, true);
    const best = [
      [0, 4, 3, 2, 1],
      [0, 1, 2, 3, 4],
    ].map((o) => pathCost(m, o, true));
    expect(pathCost(m, order, true)).toBeCloseTo(Math.min(...best), 6);
    // Uma matriz desenhada para o vizinho mais próximo falhar: 0→1 é o mais barato, mas obriga a um regresso caro.
    const trap = [
      [0, 1, 2, 3],
      [1, 0, 100, 2],
      [2, 100, 0, 1],
      [3, 2, 1, 0],
    ];
    // O vizinho mais próximo dá 0→1→3→2 (1+2+1 = 4). Aberto, é o ótimo; o 2-opt não o piora.
    expect(shortestOrder(trap, false)).toEqual([0, 1, 3, 2]);
    expect(pathCost(trap, shortestOrder(trap, false), false)).toBe(4);
  });

  it("o 2-opt melhora quando há ganho (e mede o caminho inteiro, numa matriz não simétrica)", () => {
    // Vizinho mais próximo: 0→1 (1), 1→2 (1), 2→3 (50) = 52. Melhor: 0→2→1→3 = 2 + 1 + 2 = 5.
    const m = [
      [0, 1, 2, 60],
      [60, 0, 1, 2],
      [60, 1, 0, 50],
      [60, 60, 60, 0],
    ];
    const order = shortestOrder(m, false);
    expect(order).toEqual([0, 2, 1, 3]);
    expect(pathCost(m, order, false)).toBe(5);
    // Fechado, o regresso conta: o mesmo caminho custa mais 60 e continua a ser o melhor dos que começam no 0.
    expect(pathCost(m, shortestOrder(m, true), true)).toBe(65);
  });

  it("as coordenadas para o OSRM: longitude primeiro, seis casas, separadas por ponto e vírgula", () => {
    expect(osrmCoordinates([p(38.7, -9.1), p(41.15, -8.6291234)])).toBe("-9.100000,38.700000;-8.629123,41.150000");
  });

  it("lê a matriz do OSRM (null é sem caminho) e recusa o que não percebe", () => {
    expect(parseOsrmTable({ code: "Ok", durations: [[0, 5], [6, 0]] }, 2)).toEqual([[0, 5], [6, 0]]);
    expect(parseOsrmTable({ code: "Ok", durations: [[0, null], [6, 0]] }, 2)).toEqual([[0, Number.POSITIVE_INFINITY], [6, 0]]);
    expect(parseOsrmTable({ code: "NoTable", durations: [[0]] }, 1)).toBeNull();
    expect(parseOsrmTable({ code: "Ok", durations: [[0, 5]] }, 2)).toBeNull();
    expect(parseOsrmTable({ code: "Ok", durations: [[0, 5], [6]] }, 2)).toBeNull();
    expect(parseOsrmTable({ code: "Ok", durations: [[0, "5"], [6, 0]] }, 2)).toBeNull();
    expect(parseOsrmTable({ code: "Ok", durations: [[0, -1], [6, 0]] }, 2)).toBeNull();
    expect(parseOsrmTable({ code: "Ok", durations: [0, 1] }, 2)).toBeNull();
    expect(parseOsrmTable(null, 2)).toBeNull();
  });

  it("lê a rota do OSRM: os troços e a geometria em [latitude, longitude]", () => {
    const body = {
      code: "Ok",
      routes: [
        {
          legs: [{ distance: 1000.5, duration: 90 }, { distance: 2000, duration: 150.5 }],
          geometry: { type: "LineString", coordinates: [[-8.6, 41.1], [-8.61, 41.12], ["x", 1], [-8.62, 95], [-8.62, 41.13]] },
        },
      ],
    };
    expect(parseOsrmRoute(body, 2)).toEqual({
      legs: [{ meters: 1000.5, seconds: 90 }, { meters: 2000, seconds: 150.5 }],
      geometry: [[41.1, -8.6], [41.12, -8.61], [41.13, -8.62]],
    });
    // Sem geometria, os troços chegam.
    expect(parseOsrmRoute({ code: "Ok", routes: [{ legs: [{ distance: 1, duration: 2 }] }] }, 1)).toEqual({ legs: [{ meters: 1, seconds: 2 }], geometry: [] });
    expect(parseOsrmRoute({ ...body, code: "NoRoute" }, 2)).toBeNull();
    expect(parseOsrmRoute(body, 3)).toBeNull();
    expect(parseOsrmRoute({ code: "Ok", routes: [] }, 0)).toBeNull();
    expect(parseOsrmRoute({ code: "Ok", routes: [{ legs: [{ distance: 1 }] }] }, 1)).toBeNull();
    expect(parseOsrmRoute({ code: "Ok", routes: [{ legs: [{ distance: -1, duration: 2 }] }] }, 1)).toBeNull();
    expect(parseOsrmRoute({ code: "Ok", routes: [{ legs: [{ distance: 1, duration: -2 }] }] }, 1)).toBeNull();
    // A geometria tem um máximo de pontos.
    const many = Array.from({ length: 6000 }, (_, i) => [-8 - i / 1e5, 41]);
    expect(parseOsrmRoute({ code: "Ok", routes: [{ legs: [{ distance: 1, duration: 1 }], geometry: { type: "LineString", coordinates: many } }] }, 1)!.geometry).toHaveLength(5000);
  });

  it("a rota em linha reta: um troço por par de pontos seguidos, sem duração", () => {
    const route = straightRoute([p(40, -8), p(41, -8), p(41, -8)]);
    expect(route.legs).toEqual([{ meters: straightMeters(p(40, -8), p(41, -8)), seconds: null }, { meters: 0, seconds: null }]);
    expect(route.geometry).toEqual([]);
    expect(straightRoute([p(40, -8)]).legs).toEqual([]);
  });

  it("a ligação do Google Maps (sem chave; sem origem parte do aparelho)", () => {
    expect(googleDirectionsLink(p(38.7, -9.1), p(41.15, -8.6), [p(40.2, -8.4), p(39.7, -8.8)])).toBe(
      "https://www.google.com/maps/dir/?api=1&origin=38.700000%2C-9.100000&destination=41.150000%2C-8.600000" +
        "&waypoints=40.200000%2C-8.400000%7C39.700000%2C-8.800000&travelmode=driving",
    );
    expect(googleDirectionsLink(null, p(41.15, -8.6), [])).toBe("https://www.google.com/maps/dir/?api=1&destination=41.150000%2C-8.600000&travelmode=driving");
  });

  it("divide as ligações em partes de 9 paragens intermédias, cada uma a começar onde a anterior acabou", () => {
    const pts = Array.from({ length: 23 }, (_, i) => p(40 + i / 100, -8));
    const links = googleDirectionsLinks(pts, true);
    // Com origem: 1 + 22 pontos = partes de 10 (9 intermédias + destino): 10, 10, 2.
    expect(links).toHaveLength(3);
    const parts = links.map((l) => new URL(l).searchParams);
    expect(parts[0].get("origin")).toBe("40.000000,-8.000000");
    expect(parts[0].get("waypoints")!.split("|")).toHaveLength(GOOGLE_MAX_WAYPOINTS);
    expect(parts[0].get("destination")).toBe("40.100000,-8.000000");
    expect(parts[1].get("origin")).toBe("40.100000,-8.000000");
    expect(parts[1].get("destination")).toBe("40.200000,-8.000000");
    expect(parts[2].get("origin")).toBe("40.200000,-8.000000");
    expect(parts[2].get("waypoints")).toBe("40.210000,-8.000000");
    expect(parts[2].get("destination")).toBe("40.220000,-8.000000");
    // Exatamente 11 pontos com origem cabem numa só ligação.
    expect(googleDirectionsLinks(pts.slice(0, 11), true)).toHaveLength(1);
    expect(googleDirectionsLinks(pts.slice(0, 12), true)).toHaveLength(2);
    // Sem origem: a primeira parte sai do aparelho e leva até 10 pontos.
    const noOrigin = googleDirectionsLinks(pts.slice(0, 10), false);
    expect(noOrigin).toHaveLength(1);
    expect(new URL(noOrigin[0]).searchParams.get("origin")).toBeNull();
    expect(new URL(noOrigin[0]).searchParams.get("waypoints")!.split("|")).toHaveLength(9);
    expect(googleDirectionsLinks(pts.slice(0, 11), false)).toHaveLength(2);
    // Nada para onde ir.
    expect(googleDirectionsLinks([], true)).toEqual([]);
    expect(googleDirectionsLinks([], false)).toEqual([]);
    expect(googleDirectionsLinks([p(40, -8)], true)).toEqual([]);
    expect(googleDirectionsLinks([p(40, -8)], false)).toHaveLength(1);
  });

  it("a sede das definições: «latitude, longitude»", () => {
    expect(parseRouteBase("38.7223, -9.1393")).toEqual({ latitude: 38.7223, longitude: -9.1393 });
    expect(parseRouteBase(" 41;-8 ")).toEqual({ latitude: 41, longitude: -8 });
    expect(parseRouteBase("90, 180")).toEqual({ latitude: 90, longitude: 180 });
    expect(parseRouteBase("91, 0")).toBeNull();
    expect(parseRouteBase("0, -181")).toBeNull();
    expect(parseRouteBase("38.7")).toBeNull();
    expect(parseRouteBase("Lisboa")).toBeNull();
    expect(parseRouteBase("38,7, -9,1")).toBeNull();
    expect(parseRouteBase("")).toBeNull();
    expect(parseRouteBase(null)).toBeNull();
  });

  it("as definições das rotas: o OSRM próprio pede endereço, e a sede tem de se perceber", () => {
    expect(mapsSettingsError({ geocoder: "NONE", router: "NONE" })).toBeNull();
    expect(mapsSettingsError({ geocoder: "NONE", router: "OSRM_PUBLIC" })).toBeNull();
    expect(mapsSettingsError({ geocoder: "NONE", router: "OSRM_OWN", osrmUrl: "" })).toMatch(/OSRM próprio: é obrigatório/);
    expect(mapsSettingsError({ geocoder: "NONE", router: "OSRM_OWN", osrmUrl: "ftp://x" })).toMatch(/OSRM próprio: tem de ser/);
    expect(mapsSettingsError({ geocoder: "NONE", router: "OSRM_OWN", osrmUrl: "http://osrm:5000" })).toBeNull();
    // O endereço só conta com o OSRM próprio.
    expect(mapsSettingsError({ geocoder: "NONE", router: "NONE", osrmUrl: "ftp://x" })).toBeNull();
    expect(mapsSettingsError({ geocoder: "NONE", routeBase: "38.7, -9.1" })).toBeNull();
    expect(mapsSettingsError({ geocoder: "NONE", routeBase: "   " })).toBeNull();
    expect(mapsSettingsError({ geocoder: "NONE", routeBase: "Lisboa" })).toMatch(/Sede/);
  });

  it("a memória das respostas: prazo e tamanho máximo (saem as mais antigas)", () => {
    let now = 0;
    const cache = new TtlCache<number>(1000, 2, () => now);
    cache.set("a", 1);
    expect(cache.get("a")).toBe(1);
    now = 999;
    expect(cache.get("a")).toBe(1);
    now = 1000;
    expect(cache.get("a")).toBeUndefined();
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("c", 3);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("b")).toBe(2);
    expect(cache.get("c")).toBe(3);
    // Voltar a guardar renova a ordem: «b» passa a ser a mais recente.
    cache.set("b", 20);
    cache.set("d", 4);
    expect(cache.get("c")).toBeUndefined();
    expect(cache.get("b")).toBe(20);
    expect(cache.get("missing")).toBeUndefined();
  });
});
