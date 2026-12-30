import { createHash } from "node:crypto";
import { PIN_BLOCK_ATTEMPTS, PIN_CLEAR, PIN_LOCK_MINUTES, PIN_MAX_ATTEMPTS, afterFailure, kioskTokenHash, newKioskToken, pinProblem, pinState } from "./timeclock-pin";

const at = (iso: string) => new Date(iso);
const NOW = at("2027-01-04T09:00:00Z");

describe("o PIN do quiosque (Fase 10e3)", () => {
  it("o formato: de 4 a 8 algarismos, sem todos iguais nem sequências", () => {
    expect(pinProblem("2580")).toBeNull();
    expect(pinProblem("0251")).toBeNull();
    expect(pinProblem("97531864")).toBeNull();
    expect(pinProblem("1243")).toBeNull(); // quase uma sequência, não é
    expect(pinProblem("1357")).toBeNull(); // de 2 em 2 não é uma sequência
    expect(pinProblem("123")).toBe("O PIN tem de ter de 4 a 8 algarismos");
    expect(pinProblem("123456789")).toBe("O PIN tem de ter de 4 a 8 algarismos");
    expect(pinProblem("12a4")).toBe("O PIN tem de ter de 4 a 8 algarismos");
    expect(pinProblem(" 2580")).toBe("O PIN tem de ter de 4 a 8 algarismos");
    expect(pinProblem("２５８０")).toBe("O PIN tem de ter de 4 a 8 algarismos"); // algarismos de largura total
    expect(pinProblem("0000")).toBe("O PIN não pode ter os algarismos todos iguais");
    expect(pinProblem("77777777")).toBe("O PIN não pode ter os algarismos todos iguais");
    expect(pinProblem("1234")).toBe("O PIN não pode ser uma sequência (como 1234 ou 9876)");
    expect(pinProblem("0123")).toBe("O PIN não pode ser uma sequência (como 1234 ou 9876)");
    expect(pinProblem("98765432")).toBe("O PIN não pode ser uma sequência (como 1234 ou 9876)");
    expect(pinProblem("3210")).toBe("O PIN não pode ser uma sequência (como 1234 ou 9876)");
  });

  it("o estado: bloqueado até desbloquear, bloqueado até uma hora, ou livre", () => {
    expect(pinState(PIN_CLEAR, NOW)).toEqual({ state: "OK" });
    expect(pinState({ failedAttempts: 10, lockedUntil: null, blockedAt: at("2027-01-01T00:00:00Z") }, NOW)).toEqual({ state: "BLOCKED" });
    // Bloqueado até desbloquear ganha a um bloqueio temporário que ainda dura.
    expect(pinState({ failedAttempts: 10, lockedUntil: at("2027-01-04T10:00:00Z"), blockedAt: at("2027-01-01T00:00:00Z") }, NOW)).toEqual({ state: "BLOCKED" });
    expect(pinState({ failedAttempts: 5, lockedUntil: at("2027-01-04T09:00:01Z"), blockedAt: null }, NOW)).toEqual({ state: "LOCKED", until: at("2027-01-04T09:00:01Z") });
    // Acaba no instante indicado.
    expect(pinState({ failedAttempts: 5, lockedUntil: NOW, blockedAt: null }, NOW)).toEqual({ state: "OK" });
    expect(pinState({ failedAttempts: 5, lockedUntil: at("2027-01-04T08:59:59Z"), blockedAt: null }, NOW)).toEqual({ state: "OK" });
  });

  it("as tentativas erradas: à 5.ª bloqueia 15 minutos, à 10.ª até desbloquear", () => {
    expect([PIN_MAX_ATTEMPTS, PIN_LOCK_MINUTES, PIN_BLOCK_ATTEMPTS]).toEqual([5, 15, 10]);
    let pin = { ...PIN_CLEAR };
    const seen: string[] = [];
    for (let i = 1; i <= 10; i++) {
      const next = afterFailure(pin, NOW);
      seen.push(`${next.failedAttempts}:${next.locked}`);
      pin = { failedAttempts: next.failedAttempts, lockedUntil: next.lockedUntil, blockedAt: next.blockedAt };
      if (i === 5) expect(pin).toEqual({ failedAttempts: 5, lockedUntil: at("2027-01-04T09:15:00Z"), blockedAt: null });
      if (i === 6) expect(pin.lockedUntil).toEqual(at("2027-01-04T09:15:00Z")); // o bloqueio anterior fica como estava
    }
    expect(seen).toEqual(["1:NONE", "2:NONE", "3:NONE", "4:NONE", "5:LOCKED", "6:NONE", "7:NONE", "8:NONE", "9:NONE", "10:BLOCKED"]);
    expect(pin).toEqual({ failedAttempts: 10, lockedUntil: null, blockedAt: NOW });
    // Mesmo que passe das 10 (não devia: bloqueado não se tenta), continua bloqueado.
    expect(afterFailure(pin, NOW)).toMatchObject({ failedAttempts: 11, locked: "BLOCKED", blockedAt: NOW });
  });

  it("o código do dispositivo: aleatório, com forma fixa, e guarda-se só o resumo", () => {
    const a = newKioskToken();
    const b = newKioskToken();
    expect(a).toMatch(/^qsq_[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(kioskTokenHash(a)).toBe(createHash("sha256").update(a).digest("hex"));
    expect(kioskTokenHash(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(kioskTokenHash(a)).not.toBe(kioskTokenHash(b));
    expect(kioskTokenHash(undefined)).toBeNull();
    expect(kioskTokenHash(null)).toBeNull();
    expect(kioskTokenHash("")).toBeNull();
    expect(kioskTokenHash(a.slice(0, -1))).toBeNull();
    expect(kioskTokenHash(`${a}x`)).toBeNull();
    expect(kioskTokenHash(a.replace("qsq_", "abc_"))).toBeNull();
  });
});
