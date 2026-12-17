/** Números no motor (Fase F2a): 15 algarismos significativos, como o Excel, e arredondamentos exatos em decimal. */

/** Arredonda a 15 algarismos significativos (0,1 + 0,2 = 0,3). */
export function round15(x: number): number {
  if (!Number.isFinite(x) || x === 0) return x === 0 ? 0 : x;
  return Number(x.toPrecision(15));
}

export type RoundMode = "NEAREST" | "UP" | "DOWN";

/**
 * Arredonda a `places` casas decimais (negativo = às dezenas, centenas…). Faz a conta em decimal sobre os 15
 * algarismos (1,005 arredonda para 1,01, como no Excel). NEAREST = ao mais próximo, os empates para longe do zero;
 * UP = para cima (para o maior); DOWN = para baixo (para o menor).
 */
export function roundTo(x: number, places: number, mode: RoundMode): number {
  if (!Number.isFinite(x) || x === 0) return x === 0 ? 0 : x;
  const [mantissa, expText] = Math.abs(x).toExponential(14).split("e");
  const digits = BigInt(mantissa.replace(".", ""));
  const exp = Number(expText) - 14 + places; // |x| * 10^places = digits * 10^exp
  const negative = x < 0;
  let q: bigint;
  if (exp >= 0) {
    q = digits * 10n ** BigInt(exp);
  } else {
    const div = 10n ** BigInt(-exp);
    q = digits / div;
    const r = digits % div;
    if (r !== 0n) {
      const away =
        mode === "NEAREST" ? r * 2n >= div :
        mode === "UP" ? !negative : negative;
      if (away) q += 1n;
    }
  }
  const out = Number(`${negative ? "-" : ""}${q}e${-places}`);
  return out === 0 ? 0 : out;
}

/** Arredonda ao múltiplo de `m` (m > 0). */
export function roundToMultiple(x: number, m: number, mode: RoundMode): number {
  return round15(roundTo(round15(x / m), 0, mode) * m);
}

/** Texto de um número em português: vírgula decimal; `decimals` fixa as casas; `thousands` separa os milhares com ponto. */
export function formatNumber(x: number, decimals?: number, thousands = false): string {
  let text: string;
  if (decimals === undefined) {
    const n = round15(x);
    text = Math.abs(n) >= 1e21 || (Math.abs(n) < 1e-6 && n !== 0) ? String(n) : plain(n);
  } else {
    text = plain(roundTo(x, decimals, "NEAREST"), decimals);
  }
  let [int, frac] = text.split(".");
  const negative = int.startsWith("-");
  if (negative) int = int.slice(1);
  if (thousands) int = int.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${negative ? "-" : ""}${int}${frac !== undefined ? `,${frac}` : ""}`;
}

/** Número sem notação científica, com `decimals` casas (ou as que tiver). */
function plain(n: number, decimals?: number): string {
  if (decimals !== undefined) return n.toFixed(Math.max(0, Math.min(20, decimals)));
  const s = String(n);
  if (!/e/i.test(s)) return s;
  return n.toFixed(20).replace(/\.?0+$/, "");
}

/**
 * Lê um número escrito: com vírgula decimal (e pontos nos milhares: «1.234,56») ou, sem vírgula, com ponto decimal
 * («1234.56», como vêm os valores guardados). `null` se não for um número.
 */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(/\s/g, "");
  if (t === "") return null;
  let normalized: string;
  if (t.includes(",")) {
    if (!/^[+-]?\d{1,3}(\.\d{3})*(,\d+)?$|^[+-]?\d+(,\d+)?$/.test(t)) return null;
    normalized = t.replace(/\./g, "").replace(",", ".");
  } else {
    if (!/^[+-]?\d+(\.\d+)?$/.test(t)) return null;
    normalized = t;
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}
