import axios from "axios";
import { RequestPacer } from "./geocoding.provider";
import {
  LatLng,
  ROUTER_MAX_BYTES,
  ROUTER_TIMEOUT_MS,
  ROUTER_USER_AGENT,
  RouteResult,
  TtlCache,
  osrmCoordinates,
  parseOsrmRoute,
  parseOsrmTable,
} from "./route-rules";

/**
 * Fornecedores das rotas (Fase 10g2, docs/plano-fase-10-modulos-adicionais.md). O módulo só fala com o contrato; o
 * adaptador do OSRM serve o público e o próprio (a mesma API). Ao fornecedor vão só coordenadas.
 */
export interface RoutingProvider {
  /** OSRM_PUBLIC, OSRM_OWN. */
  readonly id: string;
  /** As durações (segundos) entre todos os pontos, para a ordem mais curta. */
  matrix(points: LatLng[]): Promise<number[][]>;
  /** Os troços (distância e duração) e o caminho, pela ordem dada. */
  route(points: LatLng[]): Promise<RouteResult>;
}

/** Uma falha do fornecedor (tempo esgotado, resposta que não se percebe...): a rota fica em linha reta. */
export class RouterError extends Error {}

export class OsrmProvider implements RoutingProvider {
  constructor(
    readonly id: string,
    private readonly baseUrl: string,
    private readonly pacer: RequestPacer,
    private readonly cache: TtlCache<unknown>,
  ) {}

  async matrix(points: LatLng[]): Promise<number[][]> {
    const body = await this.get(`/table/v1/driving/${osrmCoordinates(points)}`, { annotations: "duration" });
    const matrix = parseOsrmTable(body, points.length);
    if (!matrix) throw new RouterError("resposta do table que não se percebe");
    return matrix;
  }

  async route(points: LatLng[]): Promise<RouteResult> {
    const body = await this.get(`/route/v1/driving/${osrmCoordinates(points)}`, { overview: "simplified", geometries: "geojson", steps: "false" });
    const route = parseOsrmRoute(body, points.length - 1);
    if (!route) throw new RouterError("resposta do route que não se percebe");
    return route;
  }

  /**
   * Um pedido, ou a resposta guardada do mesmo pedido (nunca a mesma pergunta repetida em 10 minutos). Os parâmetros
   * são fixos por serviço, por isso o caminho (o serviço e as coordenadas) chega para a chave.
   */
  private async get(path: string, params: Record<string, string>): Promise<unknown> {
    const key = `${this.id}|${this.baseUrl}${path}`;
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;
    const body = await this.pacer.run(() => this.fetch(path, params));
    this.cache.set(key, body);
    return body;
  }

  private async fetch(path: string, params: Record<string, string>): Promise<unknown> {
    let response;
    try {
      response = await axios.get(`${this.baseUrl}${path}`, {
        params,
        timeout: ROUTER_TIMEOUT_MS,
        maxRedirects: 0,
        maxContentLength: ROUTER_MAX_BYTES,
        responseType: "json",
        validateStatus: () => true,
        headers: { "User-Agent": ROUTER_USER_AGENT, Accept: "application/json" },
      });
    } catch (err) {
      const e = err as { code?: string; message?: string };
      throw new RouterError((e.code ?? e.message ?? "erro desconhecido").slice(0, 200));
    }
    if (response.status < 200 || response.status >= 300) throw new RouterError(`HTTP ${response.status}`);
    return response.data;
  }
}
