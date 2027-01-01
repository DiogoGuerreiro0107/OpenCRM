/**
 * Regras da rota do dia (Fase 10g2, docs/plano-fase-10-modulos-adicionais.md). Funções puras: a ordem mais curta
 * (vizinho mais próximo e 2-opt), a distância em linha reta, o pedido ao OSRM e a leitura da resposta, as ligações do
 * Google Maps e o ponto de partida das definições.
 */

export type RouterChoice = "NONE" | "OSRM_PUBLIC" | "OSRM_OWN";

export const PUBLIC_OSRM_URL = "https://router.project-osrm.org";
/** Identificação própria da aplicação (a política do servidor de demonstração do OSRM pede-a). */
export const ROUTER_USER_AGENT = "OpenCRM/1 (rotas)";
export const ROUTER_TIMEOUT_MS = 10_000;
export const ROUTER_MAX_BYTES = 2_000_000;
/** O público: no máximo 1 pedido por segundo. O próprio, sem espera. */
export const ROUTER_MIN_INTERVAL_MS: Record<Exclude<RouterChoice, "NONE">, number> = { OSRM_PUBLIC: 1000, OSRM_OWN: 0 };

/** Máximo de paragens numa rota (as seguintes, pela hora, ficam de fora com um aviso). */
export const MAX_STOPS = 25;
/** Paragens intermédias numa ligação do Google Maps (o máximo fora dos browsers dos telemóveis). */
export const GOOGLE_MAX_WAYPOINTS = 9;
/** Pontos da geometria devolvida (o OSRM simplifica; isto só trava uma resposta anormal). */
export const MAX_GEOMETRY_POINTS = 5000;
/** Memória das respostas do OSRM: o mesmo pedido não se repete durante 10 minutos. */
export const ROUTE_CACHE_TTL_MS = 10 * 60_000;
export const ROUTE_CACHE_MAX = 200;

export interface LatLng {
  latitude: number;
  longitude: number;
}

const EARTH_RADIUS_M = 6_371_008.8;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Distância em linha reta (círculo máximo), em metros. */
export function straightMeters(a: LatLng, b: LatLng): number {
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A matriz das distâncias em linha reta entre os pontos. */
export function straightMatrix(points: LatLng[]): number[][] {
  return points.map((a) => points.map((b) => straightMeters(a, b)));
}

/** O custo de visitar `order` (índices da matriz, o primeiro é a partida); com `roundTrip`, volta ao primeiro. */
export function pathCost(matrix: number[][], order: number[], roundTrip: boolean): number {
  let cost = 0;
  for (let i = 0; i + 1 < order.length; i++) cost += matrix[order[i]][order[i + 1]];
  if (roundTrip && order.length > 1) cost += matrix[order[order.length - 1]][order[0]];
  return cost;
}

/** O vizinho mais próximo a partir do ponto 0: de cada ponto, o mais barato dos que faltam (empate: o índice mais baixo). */
export function nearestNeighbour(matrix: number[][]): number[] {
  const n = matrix.length;
  if (n === 0) return [];
  const order = [0];
  const left = new Set(Array.from({ length: n - 1 }, (_, i) => i + 1));
  while (left.size > 0) {
    const from = order[order.length - 1];
    let best = -1;
    for (const j of left) if (best === -1 || matrix[from][j] < matrix[from][best]) best = j;
    order.push(best);
    left.delete(best);
  }
  return order;
}

/**
 * Melhora uma ordem com 2-opt (inverter um troço) até não haver ganho; o primeiro ponto fica fixo. A matriz pode não
 * ser simétrica (as durações do OSRM), por isso cada troca se mede pelo custo do caminho inteiro.
 */
export function twoOpt(matrix: number[][], start: number[], roundTrip: boolean): number[] {
  const order = [...start];
  const n = order.length;
  let cost = pathCost(matrix, order, roundTrip);
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 1; i < n - 1; i++) {
      for (let k = i + 1; k < n; k++) {
        const candidate = [...order.slice(0, i), ...order.slice(i, k + 1).reverse(), ...order.slice(k + 1)];
        const c = pathCost(matrix, candidate, roundTrip);
        if (c < cost - 1e-9) {
          order.splice(0, n, ...candidate);
          cost = c;
          improved = true;
        }
      }
    }
  }
  return order;
}

/** A ordem mais curta a partir do ponto 0 (fixo): o vizinho mais próximo e, por cima, 2-opt. Determinístico. */
export const shortestOrder = (matrix: number[][], roundTrip: boolean) => twoOpt(matrix, nearestNeighbour(matrix), roundTrip);

const coord = (p: LatLng) => `${p.longitude.toFixed(6)},${p.latitude.toFixed(6)}`;

/** As coordenadas no caminho do pedido ao OSRM: `longitude,latitude` separadas por `;`. Só coordenadas, nunca moradas. */
export const osrmCoordinates = (points: LatLng[]) => points.map(coord).join(";");

const finite = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** A matriz de durações (segundos) do serviço `table`, ou null. Um par sem caminho (null) conta como infinito. */
export function parseOsrmTable(body: unknown, n: number): number[][] | null {
  const b = body as { code?: unknown; durations?: unknown };
  if (b?.code !== "Ok" || !Array.isArray(b.durations) || b.durations.length !== n) return null;
  const matrix: number[][] = [];
  for (const row of b.durations as unknown[]) {
    if (!Array.isArray(row) || row.length !== n) return null;
    const values: number[] = [];
    for (const v of row) {
      const seconds = v === null ? Number.POSITIVE_INFINITY : finite(v);
      if (seconds === null || seconds < 0) return null;
      values.push(seconds);
    }
    matrix.push(values);
  }
  return matrix;
}

export interface RouteLeg {
  meters: number;
  seconds: number | null;
}

export interface RouteResult {
  legs: RouteLeg[];
  /** O caminho pelas estradas, em [latitude, longitude]; vazio em linha reta. */
  geometry: Array<[number, number]>;
}

/** A resposta do serviço `route` (uma rota, `legs` por troço, geometria GeoJSON), ou null. */
export function parseOsrmRoute(body: unknown, legCount: number): RouteResult | null {
  const b = body as { code?: unknown; routes?: unknown };
  if (b?.code !== "Ok" || !Array.isArray(b.routes) || b.routes.length === 0) return null;
  const route = b.routes[0] as { legs?: unknown; geometry?: unknown };
  if (!Array.isArray(route.legs) || route.legs.length !== legCount) return null;
  const legs: RouteLeg[] = [];
  for (const leg of route.legs as Array<{ distance?: unknown; duration?: unknown }>) {
    const meters = finite(leg?.distance);
    const seconds = finite(leg?.duration);
    if (meters === null || seconds === null || meters < 0 || seconds < 0) return null;
    legs.push({ meters, seconds });
  }
  const geo = route.geometry as { type?: unknown; coordinates?: unknown } | undefined;
  const geometry: Array<[number, number]> = [];
  if (geo?.type === "LineString" && Array.isArray(geo.coordinates)) {
    for (const c of (geo.coordinates as unknown[]).slice(0, MAX_GEOMETRY_POINTS)) {
      if (!Array.isArray(c)) continue;
      const lng = finite(c[0]);
      const lat = finite(c[1]);
      if (lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) geometry.push([lat, lng]);
    }
  }
  return { legs, geometry };
}

/** A rota em linha reta: os troços entre pontos seguidos, sem duração nem geometria. */
export function straightRoute(points: LatLng[]): RouteResult {
  const legs: RouteLeg[] = [];
  for (let i = 0; i + 1 < points.length; i++) legs.push({ meters: straightMeters(points[i], points[i + 1]), seconds: null });
  return { legs, geometry: [] };
}

const gm = (p: LatLng) => encodeURIComponent(`${p.latitude.toFixed(6)},${p.longitude.toFixed(6)}`);

/** Uma ligação de direções do Google Maps (sem chave); sem origem, parte da posição do aparelho. */
export function googleDirectionsLink(origin: LatLng | null, destination: LatLng, waypoints: LatLng[]): string {
  let url = "https://www.google.com/maps/dir/?api=1";
  if (origin) url += `&origin=${gm(origin)}`;
  url += `&destination=${gm(destination)}`;
  if (waypoints.length) url += `&waypoints=${waypoints.map(gm).join("%7C")}`;
  return `${url}&travelmode=driving`;
}

/**
 * As ligações para percorrer `points` por ordem, partidas em troços de no máximo 9 paragens intermédias: cada parte
 * começa onde a anterior acabou. Com `hasOrigin`, o primeiro ponto é a origem; sem ele, a primeira parte sai da
 * posição do aparelho.
 */
export function googleDirectionsLinks(points: LatLng[], hasOrigin: boolean): string[] {
  let origin: LatLng | null = hasOrigin ? points[0] : null;
  const rest = hasOrigin ? points.slice(1) : points;
  const links: string[] = [];
  for (let i = 0; i < rest.length; i += GOOGLE_MAX_WAYPOINTS + 1) {
    const chunk = rest.slice(i, i + GOOGLE_MAX_WAYPOINTS + 1);
    const destination = chunk[chunk.length - 1];
    links.push(googleDirectionsLink(origin, destination, chunk.slice(0, -1)));
    origin = destination;
  }
  return links;
}

/** O ponto de partida das definições («latitude, longitude»), ou null. */
export function parseRouteBase(raw: string | null | undefined): LatLng | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*[,;]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(raw ?? "");
  if (!m) return null;
  const latitude = Number(m[1]);
  const longitude = Number(m[2]);
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

/** Memória simples com prazo e tamanho máximo (as mais antigas saem primeiro). */
export class TtlCache<T> {
  private readonly entries = new Map<string, { value: T; expires: number }>();

  constructor(
    private readonly ttlMs: number,
    private readonly max: number,
    private readonly now: () => number = Date.now,
  ) {}

  get(key: string): T | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (hit.expires <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: T) {
    this.entries.delete(key);
    this.entries.set(key, { value, expires: this.now() + this.ttlMs });
    while (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value as string);
  }
}
