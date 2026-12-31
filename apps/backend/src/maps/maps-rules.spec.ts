import {
  GEOCODER_LIMITS,
  accuracyOf,
  boxError,
  cellSizeDeg,
  hasAddress,
  mapsSettingsError,
  nominatimQueries,
  parseNominatim,
  retryDelayMs,
  validBaseUrl,
  validTileUrl,
} from "./maps-rules";
import { RequestPacer } from "./geocoding.provider";

const addr = (address: string | null, postalCode: string | null, city: string | null, country: string | null = null) => ({ address, postalCode, city, country });

describe("mapas — o pedido ao Nominatim", () => {
  it("a morada completa e, a seguir, só o código postal e a localidade; nunca o nome da empresa", () => {
    expect(nominatimQueries(addr("  Rua  Direita, 12\n2.º esq.", "4000-123", "Porto"), "Portugal")).toEqual([
      { format: "jsonv2", limit: "1", "accept-language": "pt", street: "Rua Direita, 12, 2.º esq.", postalcode: "4000-123", city: "Porto", country: "Portugal" },
      { format: "jsonv2", limit: "1", "accept-language": "pt", postalcode: "4000-123", city: "Porto", country: "Portugal" },
    ]);
  });

  it("o país da empresa ganha ao por omissão; sem nenhum, não vai", () => {
    expect(nominatimQueries(addr(null, null, "Vigo", "Espanha"), "Portugal")).toEqual([
      { format: "jsonv2", limit: "1", "accept-language": "pt", city: "Vigo", country: "Espanha" },
    ]);
    expect(nominatimQueries(addr("Rua A", null, null), "")).toEqual([{ format: "jsonv2", limit: "1", "accept-language": "pt", street: "Rua A" }]);
  });

  it("só o país (ou nada) não dá pedido nenhum", () => {
    expect(nominatimQueries(addr(null, null, null, "Portugal"), "Portugal")).toEqual([]);
    expect(nominatimQueries(addr("  ", "", null), "Portugal")).toEqual([]);
  });

  it("tem morada quando há alguma parte com texto", () => {
    expect(hasAddress(addr(null, " ", null))).toBe(false);
    expect(hasAddress(addr(null, null, null, "Portugal"))).toBe(true);
  });
});

describe("mapas — a resposta e a precisão", () => {
  it("precisão pelo place_rank, e o código postal pelo tipo", () => {
    expect(accuracyOf(30, "house")).toBe("EXACT");
    expect(accuracyOf(29, "road")).toBe("STREET");
    expect(accuracyOf(26, "road")).toBe("STREET");
    expect(accuracyOf(25, "postcode")).toBe("POSTCODE");
    expect(accuracyOf(25, "suburb")).toBe("LOCALITY");
    expect(accuracyOf(13, "town")).toBe("LOCALITY");
    expect(accuracyOf(12, "county")).toBe("REGION");
  });

  it("lê o primeiro resultado; coordenadas inválidas ou fora dos limites não contam", () => {
    expect(parseNominatim([{ lat: "41.15", lon: "-8.61", place_rank: 30, addresstype: "house" }, { lat: "0", lon: "0" }])).toEqual({ latitude: 41.15, longitude: -8.61, accuracy: "EXACT" });
    expect(parseNominatim([{ lat: "41.15", lon: "-8.61" }])).toEqual({ latitude: 41.15, longitude: -8.61, accuracy: "REGION" });
    expect(parseNominatim([])).toBeNull();
    expect(parseNominatim({ error: "x" })).toBeNull();
    expect(parseNominatim([{ lat: "abc", lon: "1" }])).toBeNull();
    expect(parseNominatim([{ lat: "91", lon: "1" }])).toBeNull();
    expect(parseNominatim([{ lat: "-90", lon: "180" }])).toEqual({ latitude: -90, longitude: 180, accuracy: "REGION" });
    expect(parseNominatim([{ lat: "1", lon: "-181" }])).toBeNull();
  });
});

describe("mapas — ritmo e esperas", () => {
  it("o público: 4 pedidos por passagem e 1 s entre pedidos", () => {
    expect(GEOCODER_LIMITS.NOMINATIM_PUBLIC).toEqual({ perRun: 4, minIntervalMs: 1000 });
    expect(GEOCODER_LIMITS.NOMINATIM_OWN.perRun).toBeGreaterThan(4);
  });

  it("5 min, 10, 20… até 24 h", () => {
    expect([1, 2, 3, 4].map((n) => retryDelayMs(n) / 60_000)).toEqual([5, 10, 20, 40]);
    expect(retryDelayMs(20)).toBe(24 * 60 * 60_000);
    expect(retryDelayMs(0)).toBe(5 * 60_000);
  });

  it("os pedidos seguem um a um, com o intervalo mínimo entre eles (mesmo quando um falha)", async () => {
    let clock = 0;
    const slept: number[] = [];
    const pacer = new RequestPacer(1000, () => clock, async (ms) => {
      slept.push(ms);
      clock += ms;
    });
    const order: string[] = [];
    const a = pacer.run(async () => {
      order.push("a");
      clock += 100;
    });
    const b = pacer.run(async () => {
      order.push("b");
      throw new Error("falhou");
    });
    const c = pacer.run(async () => order.push("c"));
    await a;
    await expect(b).rejects.toThrow("falhou");
    await c;
    expect(order).toEqual(["a", "b", "c"]);
    expect(slept).toEqual([1000, 1000]);
  });
});

describe("mapas — endereços", () => {
  it("o do Nominatim próprio: http(s), sem parâmetros, sem a barra final", () => {
    expect(validBaseUrl(" http://nominatim:8080/ ")).toBe("http://nominatim:8080");
    expect(validBaseUrl("https://geo.local/nominatim")).toBe("https://geo.local/nominatim");
    expect(validBaseUrl("ftp://x")).toBeNull();
    expect(validBaseUrl("http://x/?a=1")).toBeNull();
    expect(validBaseUrl("http://u:p@x")).toBeNull();
    expect(validBaseUrl("não é")).toBeNull();
    expect(validBaseUrl("")).toBeNull();
  });

  it("o dos mosaicos: http(s) com {z}, {x} e {y}", () => {
    expect(validTileUrl("https://tile.openstreetmap.org/{z}/{x}/{y}.png")).toBe("https://tile.openstreetmap.org/{z}/{x}/{y}.png");
    expect(validTileUrl("http://tiles.local/{z}/{x}/{y}.png")).toBe("http://tiles.local/{z}/{x}/{y}.png");
    expect(validTileUrl("https://tile.openstreetmap.org/{z}/{x}.png")).toBeNull();
    expect(validTileUrl("javascript:{z}{x}{y}")).toBeNull();
    expect(validTileUrl(null)).toBeNull();
  });

  it("as definições: o próprio exige o endereço; os mosaicos têm de servir", () => {
    expect(mapsSettingsError({ geocoder: "NONE", tileUrl: "https://t/{z}/{x}/{y}.png" })).toBeNull();
    expect(mapsSettingsError({ geocoder: "NOMINATIM_OWN", nominatimUrl: "" })).toMatch(/é obrigatório/);
    expect(mapsSettingsError({ geocoder: "NOMINATIM_OWN", nominatimUrl: "nominatim" })).toMatch(/http\(s\)/);
    expect(mapsSettingsError({ geocoder: "NOMINATIM_OWN", nominatimUrl: "http://nominatim:8080" })).toBeNull();
    expect(mapsSettingsError({ geocoder: "NOMINATIM_PUBLIC", nominatimUrl: "" })).toBeNull();
    expect(mapsSettingsError({ geocoder: "NONE", tileUrl: "https://t/{z}.png" })).toMatch(/mosaicos/);
  });
});

describe("mapas — a caixa e as quadrículas", () => {
  it("a caixa tem de ter números, dentro dos limites e pela ordem", () => {
    expect(boxError({ south: 36, west: -10, north: 42, east: -6 })).toBeNull();
    expect(boxError({ south: NaN, west: -10, north: 42, east: -6 })).toMatch(/números/);
    expect(boxError({ south: -91, west: -10, north: 42, east: -6 })).toMatch(/limites/);
    expect(boxError({ south: 36, west: -10, north: 42, east: 181 })).toMatch(/limites/);
    expect(boxError({ south: 42, west: -10, north: 36, east: -6 })).toMatch(/contrário/);
    expect(boxError({ south: 36, west: -6, north: 42, east: -10 })).toMatch(/contrário/);
  });

  it("uns 64 píxeis no zoom pedido", () => {
    expect(cellSizeDeg(0)).toBe(90);
    expect(cellSizeDeg(7)).toBeCloseTo(360 / 128 / 4);
    expect(cellSizeDeg(7.9)).toBe(cellSizeDeg(7));
    expect(cellSizeDeg(99)).toBe(cellSizeDeg(20));
    expect(cellSizeDeg(-3)).toBe(90);
  });
});
