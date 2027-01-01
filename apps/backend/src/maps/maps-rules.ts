import type { MapAccuracy } from "@prisma/client";
import { parseRouteBase } from "./route-rules";

/**
 * Regras dos mapas (Fase 10g1, docs/plano-fase-10-modulos-adicionais.md). Funções puras: o pedido ao Nominatim e a
 * leitura da resposta, a precisão, o ritmo de cada fornecedor, as esperas entre tentativas, a caixa do mapa e o
 * tamanho das quadrículas do agrupamento.
 */

export type GeocoderChoice = "NONE" | "NOMINATIM_PUBLIC" | "NOMINATIM_OWN";

export const PUBLIC_NOMINATIM_URL = "https://nominatim.openstreetmap.org";
export const DEFAULT_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
/** Identificação própria da aplicação (a política do Nominatim recusa os `User-Agent` das bibliotecas). */
export const GEOCODER_USER_AGENT = "OpenCRM/1 (geocodificação)";
export const GEOCODER_TIMEOUT_MS = 10_000;
export const GEOCODER_MAX_BYTES = 1_000_000;

/**
 * Ritmo de cada fornecedor. O público: no máximo 4 pedidos por passagem da fila (a política conta os pedidos
 * periódicos como geocodificação em massa: 4 por minuto) e 1 s entre quaisquer dois pedidos (o máximo absoluto).
 */
export const GEOCODER_LIMITS: Record<Exclude<GeocoderChoice, "NONE">, { perRun: number; minIntervalMs: number }> = {
  NOMINATIM_PUBLIC: { perRun: 4, minIntervalMs: 1000 },
  NOMINATIM_OWN: { perRun: 120, minIntervalMs: 0 },
};

/** À quinta falha seguida do fornecedor, a posição fica «Falhou». */
export const MAX_ATTEMPTS = 5;

/** Espera depois da falha n.º `attempts` (1, 2…): 5 min, 10, 20… até 24 h. */
export function retryDelayMs(attempts: number): number {
  const minutes = 5 * 2 ** Math.max(0, attempts - 1);
  return Math.min(minutes, 24 * 60) * 60_000;
}

export interface AddressParts {
  address: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
}

const clean = (v: string | null | undefined) => (v ?? "").replace(/\s+/g, " ").trim();

/** A empresa tem alguma coisa de morada (senão não entra na fila). */
export const hasAddress = (a: AddressParts) => [a.address, a.postalCode, a.city, a.country].some((v) => clean(v) !== "");

/**
 * Os pedidos a fazer, por ordem: a morada completa e, sem resultado, só o código postal e a localidade. Nunca vai o
 * nome da empresa, só a morada. Sem país, o por omissão. Sem nada que sirva (só o país), nenhum.
 */
export function nominatimQueries(a: AddressParts, defaultCountry: string): Array<Record<string, string>> {
  // As linhas da morada separam-se por vírgulas (antes de juntar os espaços, que levariam as mudanças de linha).
  const street = clean((a.address ?? "").replace(/\s*[\r\n]+\s*/g, ", "));
  const postalcode = clean(a.postalCode);
  const city = clean(a.city);
  const country = clean(a.country) || clean(defaultCountry);
  const base = (extra: Record<string, string>) => {
    const q: Record<string, string> = { format: "jsonv2", limit: "1", "accept-language": "pt", ...extra };
    if (country) q.country = country;
    return q;
  };
  const queries: Array<Record<string, string>> = [];
  const area: Record<string, string> = {};
  if (postalcode) area.postalcode = postalcode;
  if (city) area.city = city;
  if (street) queries.push(base({ street, ...area }));
  if (Object.keys(area).length > 0) queries.push(base(area));
  return queries;
}

/** Precisão a partir do `place_rank` e do `addresstype` do Nominatim. */
export function accuracyOf(placeRank: number, addressType: string | undefined): MapAccuracy {
  if (addressType === "postcode") return "POSTCODE";
  if (placeRank >= 30) return "EXACT";
  if (placeRank >= 26) return "STREET";
  if (placeRank >= 13) return "LOCALITY";
  return "REGION";
}

export interface GeocodeHit {
  latitude: number;
  longitude: number;
  accuracy: MapAccuracy;
}

const finite = (v: unknown) => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

/** O primeiro resultado da resposta (`jsonv2`), ou null. Coordenadas fora dos limites contam como nenhum resultado. */
export function parseNominatim(body: unknown): GeocodeHit | null {
  if (!Array.isArray(body) || body.length === 0) return null;
  const first = body[0] as Record<string, unknown>;
  const latitude = finite(first?.lat);
  const longitude = finite(first?.lon);
  if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  const rank = finite(first.place_rank) ?? 0;
  return { latitude, longitude, accuracy: accuracyOf(rank, typeof first.addresstype === "string" ? first.addresstype : undefined) };
}

/** Um endereço base http(s) sem nada depois do caminho (o do Nominatim próprio). Devolve-o sem a barra final. */
export function validBaseUrl(raw: string | null | undefined): string | null {
  const value = clean(raw);
  if (!value) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.search || u.hash || u.username || u.password) return null;
    return value.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** O endereço dos mosaicos: http(s), com `{z}`, `{x}` e `{y}`. */
export function validTileUrl(raw: string | null | undefined): string | null {
  const value = clean(raw);
  if (!value || !["{z}", "{x}", "{y}"].every((p) => value.includes(p))) return null;
  try {
    const u = new URL(value.replace(/\{[a-z]\}/g, "0"));
    return u.protocol === "http:" || u.protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

export interface MapBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** A caixa pedida pelo mapa, ou uma mensagem de erro. Não atravessa o antimeridiano (o CRM é de Portugal). */
export function boxError(b: MapBox): string | null {
  if (![b.south, b.west, b.north, b.east].every(Number.isFinite)) return "A caixa do mapa tem de ter números";
  if (b.south < -90 || b.north > 90 || b.west < -180 || b.east > 180) return "A caixa do mapa sai dos limites";
  if (b.south > b.north || b.west > b.east) return "A caixa do mapa está ao contrário";
  return null;
}

export const MIN_ZOOM = 0;
export const MAX_ZOOM = 20;
/** Acima deste zoom não se agrupa: cada empresa é um ponto. */
export const NO_CLUSTER_ZOOM = 17;
/** Máximo de quadrículas (grupos e pontos) numa resposta. */
export const MAX_CELLS = 1000;

/** Lado da quadrícula, em graus: uns 64 píxeis no zoom pedido (um mosaico de 256 píxeis tem 360 / 2^zoom graus). */
export function cellSizeDeg(zoom: number): number {
  const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.floor(zoom)));
  return 360 / 2 ** z / 4;
}

/** As definições do módulo como ficam depois de gravar (MODULE_SETTINGS_RULES): o erro, ou null. */
export function mapsSettingsError(v: Record<string, unknown>): string | null {
  const text = (k: string) => (typeof v[k] === "string" ? (v[k] as string) : "");
  if (v.geocoder === "NOMINATIM_OWN") {
    if (!text("nominatimUrl").trim()) return "Endereço do Nominatim próprio: é obrigatório com o Nominatim próprio";
    if (!validBaseUrl(text("nominatimUrl"))) return "Endereço do Nominatim próprio: tem de ser um endereço http(s):// sem parâmetros";
  }
  if (text("tileUrl").trim() && !validTileUrl(text("tileUrl"))) return "Endereço dos mosaicos: tem de ser http(s):// com {z}, {x} e {y}";
  if (v.router === "OSRM_OWN") {
    if (!text("osrmUrl").trim()) return "Endereço do OSRM próprio: é obrigatório com o OSRM próprio";
    if (!validBaseUrl(text("osrmUrl"))) return "Endereço do OSRM próprio: tem de ser um endereço http(s):// sem parâmetros";
  }
  if (text("routeBase").trim() && !parseRouteBase(text("routeBase"))) return "Sede: tem de ser «latitude, longitude», por exemplo 38.7223, -9.1393";
  return null;
}
