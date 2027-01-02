import { MAX_RETENTION_DAYS, RETENTION_CATEGORIES, validateRetention } from "./retention.service";

describe("prazos de conservação (Fase 10c2)", () => {
  it("os mínimos", () => {
    expect(Object.fromEntries(Object.entries(RETENTION_CATEGORIES).map(([k, v]) => [k, v.minDays]))).toEqual({ AUDIT: 365, EMAILS: 90, CALL_RECORDINGS: 30, LOST_LEADS: 30, CHAT_MESSAGES: 30, SERVICE_MESSAGES: 90 });
  });

  it("aceita vazio, o mínimo e o máximo", () => {
    expect(() => validateRetention([{ category: "AUDIT", days: null }, { category: "EMAILS", days: 90 }, { category: "LOST_LEADS", days: MAX_RETENTION_DAYS }])).not.toThrow();
    expect(() => validateRetention([])).not.toThrow();
  });

  it("recusa abaixo do mínimo, acima do máximo, não inteiro, categoria desconhecida ou repetida", () => {
    expect(() => validateRetention([{ category: "AUDIT", days: 364 }])).toThrow("«Registo de auditoria»: o prazo tem de ser um número inteiro de dias entre 365 e 36500");
    expect(() => validateRetention([{ category: "EMAILS", days: 89 }])).toThrow("entre 90 e");
    expect(() => validateRetention([{ category: "CALL_RECORDINGS", days: 29 }])).toThrow("entre 30 e");
    expect(() => validateRetention([{ category: "LOST_LEADS", days: MAX_RETENTION_DAYS + 1 }])).toThrow();
    expect(() => validateRetention([{ category: "LOST_LEADS", days: 30.5 }])).toThrow();
    expect(() => validateRetention([{ category: "OUTRA", days: null }])).toThrow("Categoria desconhecida: OUTRA");
    expect(() => validateRetention([{ category: "AUDIT", days: null }, { category: "AUDIT", days: 400 }])).toThrow("aparece mais de uma vez");
  });
});
