import { createHash, randomBytes } from "node:crypto";

/**
 * As regras do quiosque do ponto (Fase 10e3, docs/plano-fase-10-modulos-adicionais.md): o formato do PIN, as
 * tentativas erradas e o código do dispositivo. Puras (sem base de dados), para se provarem à parte.
 */

/** À 5.ª tentativa errada seguida, o PIN fica bloqueado 15 minutos (e outra vez à 10.ª, que bloqueia de vez). */
export const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCK_MINUTES = 15;
/** À 10.ª errada seguida, fica bloqueado até a pessoa definir outro ou a gestão o desbloquear. */
export const PIN_BLOCK_ATTEMPTS = 10;

/** O que está mal num PIN novo, ou `null`. */
export function pinProblem(pin: string): string | null {
  if (!/^\d{4,8}$/.test(pin)) return "O PIN tem de ter de 4 a 8 algarismos";
  const digits = [...pin].map(Number);
  if (digits.every((d) => d === digits[0])) return "O PIN não pode ter os algarismos todos iguais";
  const steps = digits.slice(1).map((d, i) => d - digits[i]);
  if (steps.every((s) => s === 1) || steps.every((s) => s === -1)) return "O PIN não pode ser uma sequência (como 1234 ou 9876)";
  return null;
}

export interface PinLock {
  failedAttempts: number;
  lockedUntil: Date | null;
  blockedAt: Date | null;
}

export type PinState = { state: "OK" } | { state: "LOCKED"; until: Date } | { state: "BLOCKED" };

/** Pode tentar-se o PIN agora? */
export function pinState(pin: PinLock, now: Date): PinState {
  if (pin.blockedAt) return { state: "BLOCKED" };
  if (pin.lockedUntil && pin.lockedUntil.getTime() > now.getTime()) return { state: "LOCKED", until: pin.lockedUntil };
  return { state: "OK" };
}

/** Depois de uma tentativa errada: as tentativas e o bloqueio que fica (`locked` diz se esta tentativa bloqueou). */
export function afterFailure(pin: PinLock, now: Date): PinLock & { locked: "NONE" | "LOCKED" | "BLOCKED" } {
  const failedAttempts = pin.failedAttempts + 1;
  if (failedAttempts >= PIN_BLOCK_ATTEMPTS) return { failedAttempts, lockedUntil: null, blockedAt: now, locked: "BLOCKED" };
  if (failedAttempts % PIN_MAX_ATTEMPTS === 0) {
    return { failedAttempts, lockedUntil: new Date(now.getTime() + PIN_LOCK_MINUTES * 60_000), blockedAt: null, locked: "LOCKED" };
  }
  return { failedAttempts, lockedUntil: pin.lockedUntil, blockedAt: null, locked: "NONE" };
}

/** Um PIN certo, ou desbloqueado pela gestão: as tentativas a zero. */
export const PIN_CLEAR: PinLock = { failedAttempts: 0, lockedUntil: null, blockedAt: null };

const TOKEN_PREFIX = "qsq_";
const TOKEN_RE = /^qsq_[A-Za-z0-9_-]{43}$/;

/** Um código novo de dispositivo: 32 bytes aleatórios (só se mostra uma vez). */
export function newKioskToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

/** O resumo que se guarda (SHA-256 em hexadecimal), ou `null` se o texto nem tem a forma de um código. */
export function kioskTokenHash(token: string | undefined | null): string | null {
  if (!token || !TOKEN_RE.test(token)) return null;
  return createHash("sha256").update(token, "utf8").digest("hex");
}
