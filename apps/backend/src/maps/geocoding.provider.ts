import axios from "axios";
import {
  AddressParts,
  GEOCODER_MAX_BYTES,
  GEOCODER_TIMEOUT_MS,
  GEOCODER_USER_AGENT,
  GeocodeHit,
  nominatimQueries,
  parseNominatim,
} from "./maps-rules";

/**
 * Fornecedores da geocodificação (Fase 10g1, docs/plano-fase-10-modulos-adicionais.md). O módulo só fala com o
 * contrato; o adaptador do Nominatim serve o público e o próprio (a mesma API). O contrato fixa-se quando houver um
 * segundo fornecedor real (regra de dois).
 */
export interface GeocodingProvider {
  /** NOMINATIM_PUBLIC, NOMINATIM_OWN (guarda-se em cada posição). */
  readonly id: string;
  /** Quantos pedidos pode custar uma morada (para não passar do ritmo a meio de uma). */
  requestsFor(address: AddressParts): number;
  /** A posição, ou null se não for encontrada. Uma falha que se repete mais tarde lança `GeocoderError`. */
  geocode(address: AddressParts): Promise<GeocodeHit | null>;
}

/** Uma falha do fornecedor (tempo esgotado, 5xx, 429...): a posição volta a tentar mais tarde. */
export class GeocoderError extends Error {
  /** O fornecedor pediu para parar (429 ou 403): a passagem inteira para. */
  constructor(
    message: string,
    readonly stopRun: boolean,
  ) {
    super(message);
  }
}

/** Um só caminho para o fornecedor: os pedidos seguem um a um, com o intervalo mínimo entre eles. */
export class RequestPacer {
  private chain: Promise<unknown> = Promise.resolve();
  private last = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly minIntervalMs: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(async () => {
      const wait = this.last + this.minIntervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
      try {
        return await fn();
      } finally {
        this.last = this.now();
      }
    });
    this.chain = next.catch(() => undefined);
    return next;
  }
}

export class NominatimProvider implements GeocodingProvider {
  constructor(
    readonly id: string,
    private readonly baseUrl: string,
    private readonly defaultCountry: string,
    private readonly pacer: RequestPacer,
  ) {}

  requestsFor(address: AddressParts) {
    return nominatimQueries(address, this.defaultCountry).length;
  }

  async geocode(address: AddressParts): Promise<GeocodeHit | null> {
    for (const params of nominatimQueries(address, this.defaultCountry)) {
      const hit = await this.pacer.run(() => this.search(params));
      if (hit) return hit;
    }
    return null;
  }

  private async search(params: Record<string, string>): Promise<GeocodeHit | null> {
    let response;
    try {
      response = await axios.get(`${this.baseUrl}/search`, {
        params,
        timeout: GEOCODER_TIMEOUT_MS,
        maxRedirects: 0,
        maxContentLength: GEOCODER_MAX_BYTES,
        responseType: "json",
        validateStatus: () => true,
        headers: { "User-Agent": GEOCODER_USER_AGENT, Accept: "application/json" },
      });
    } catch (err) {
      const e = err as { code?: string; message?: string };
      throw new GeocoderError((e.code ?? e.message ?? "erro desconhecido").slice(0, 200), false);
    }
    if (response.status === 429 || response.status === 403) throw new GeocoderError(`HTTP ${response.status}`, true);
    if (response.status < 200 || response.status >= 300) throw new GeocoderError(`HTTP ${response.status}`, false);
    return parseNominatim(response.data);
  }
}
