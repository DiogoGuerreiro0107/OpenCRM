import { FieldKind, TYPE_LABELS, Value, typeOfKind, typeOfValue } from "./types";
import { fromLisbonClock, lisbonClock, startOfDay } from "./dates";

/**
 * Conversões entre os valores dos campos (como se guardam e como chegam à API) e os valores do motor (Fase F2a).
 * - Datas «data»: o dia guardado (meia-noite UTC) → o mesmo dia.
 * - Datas «data e hora»: o instante → a hora de relógio de Lisboa (e de volta ao gravar).
 * - Números: Decimal (Prisma) e textos numéricos → número.
 */

const NUMERIC = /^-?\d+(\.\d+)?$/;

function asDate(raw: unknown): Date | null {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  if (typeof raw === "string" && raw.trim() !== "") {
    const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw.trim()) ? `${raw.trim()}T00:00:00.000Z` : raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** Um valor de um campo, como vem da base de dados ou da API, no formato do motor. */
export function toEngineValue(kind: FieldKind, raw: unknown): Value {
  if (raw === null || raw === undefined) return null;
  switch (typeOfKind(kind)) {
    case "number": {
      if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
      if (typeof raw === "bigint") return Number(raw);
      if (typeof raw === "string") return NUMERIC.test(raw.trim()) ? Number(raw.trim()) : raw;
      const maybe = raw as { toNumber?: () => number };
      if (typeof maybe.toNumber === "function") return maybe.toNumber(); // Decimal
      return null;
    }
    case "date": {
      const d = asDate(raw);
      if (!d) return typeof raw === "string" ? raw : null;
      return kind === "DATE" ? startOfDay(d) : lisbonClock(d);
    }
    case "boolean":
      return typeof raw === "boolean" ? raw : null;
    case "list":
      return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : typeof raw === "string" ? [raw] : null;
    default:
      return typeof raw === "string" ? raw : typeof raw === "number" || typeof raw === "boolean" ? String(raw) : null;
  }
}

export class ConversionError extends Error {}

/**
 * O resultado de uma fórmula no formato do campo (para gravar). Lança `ConversionError` se não for do tipo do campo.
 * `integer`: o campo só guarda inteiros.
 */
export function fromEngineValue(kind: FieldKind, value: Value, options: { integer?: boolean } = {}): unknown {
  if (value === null) return null;
  const wanted = typeOfKind(kind);
  const got = typeOfValue(value);
  if (got !== wanted) {
    const hint = wanted === "text" ? " (para converter, usa TEXTO)" : wanted === "number" ? " (para converter, usa NUMERO)" : wanted === "date" ? " (para converter, usa DATA)" : "";
    throw new ConversionError(`a fórmula deu ${TYPE_LABELS[got]} e o campo é ${TYPE_LABELS[wanted]}${hint}`);
  }
  if (wanted === "number" && options.integer && !Number.isInteger(value)) throw new ConversionError("o campo só aceita números inteiros (usa ARREDONDAR)");
  if (value instanceof Date) return kind === "DATE" ? startOfDay(value) : fromLisbonClock(value);
  return value;
}
