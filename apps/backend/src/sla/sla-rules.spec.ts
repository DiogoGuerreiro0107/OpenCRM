import { SLA_WORK_DAYS, WorkSchedule, addWorkingMinutes, minuteOfDay, riskMinutes, slaDeadlines, slaState, worstOpenState, zonedTime } from "./sla-rules";

// Fase 9c: tempo de trabalho, prazos e estados do SLA. Lisboa: UTC+0 no inverno, UTC+1 no verão (2026: de 29/03 a
// 25/10).
const LISBON: WorkSchedule = { days: SLA_WORK_DAYS["mon-fri"], startMinute: 9 * 60, endMinute: 18 * 60, timeZone: "Europe/Lisbon" };
const at = (iso: string) => new Date(iso);
const add = (start: string, minutes: number, schedule: WorkSchedule | null = LISBON) => addWorkingMinutes(at(start), minutes, schedule).toISOString();

describe("tempo de trabalho (Fase 9c)", () => {
  it("dentro do horário, a passar o fim do dia, à noite, antes de abrir", () => {
    // 2026-12-07 é segunda-feira (inverno: hora de Lisboa = UTC).
    expect(add("2026-12-07T10:00:00.000Z", 120)).toBe("2026-12-07T12:00:00.000Z");
    expect(add("2026-12-07T17:00:00.000Z", 120)).toBe("2026-12-08T10:00:00.000Z");
    expect(add("2026-12-07T20:00:00.000Z", 60)).toBe("2026-12-08T10:00:00.000Z");
    expect(add("2026-12-07T07:00:00.000Z", 60)).toBe("2026-12-07T10:00:00.000Z");
  });

  it("fim de semana: de sexta para segunda, a começar ao sábado; segunda a sábado conta o sábado", () => {
    expect(add("2026-12-11T17:30:00.000Z", 60)).toBe("2026-12-14T09:30:00.000Z");
    expect(add("2026-12-12T12:00:00.000Z", 30)).toBe("2026-12-14T09:30:00.000Z");
    expect(add("2026-12-11T17:30:00.000Z", 60, { ...LISBON, days: SLA_WORK_DAYS["mon-sat"] })).toBe("2026-12-12T09:30:00.000Z");
    expect(add("2026-12-12T12:00:00.000Z", 30, { ...LISBON, days: SLA_WORK_DAYS.all })).toBe("2026-12-12T12:30:00.000Z");
  });

  it("chegar exatamente ao fim do dia dá o fim do dia; vários dias", () => {
    expect(add("2026-12-07T09:00:00.000Z", 540)).toBe("2026-12-07T18:00:00.000Z");
    expect(add("2026-12-07T09:00:00.000Z", 541)).toBe("2026-12-08T09:01:00.000Z");
    expect(add("2026-12-07T09:00:00.000Z", 3 * 540)).toBe("2026-12-09T18:00:00.000Z");
    // Uma semana inteira de trabalho, a começar a meio de segunda: acaba a meio da segunda seguinte.
    expect(add("2026-12-07T13:30:00.000Z", 5 * 540)).toBe("2026-12-14T13:30:00.000Z");
  });

  it("hora de verão e mudanças da hora (março e outubro)", () => {
    // Segunda 6/7/2026, 10:00 em Lisboa = 09:00 UTC.
    expect(add("2026-07-06T09:00:00.000Z", 60)).toBe("2026-07-06T10:00:00.000Z");
    // Fim de semana da mudança para o verão: sexta 17:00 (UTC) + 2 h → segunda 10:00 em Lisboa = 09:00 UTC.
    expect(add("2026-03-27T17:00:00.000Z", 120)).toBe("2026-03-30T09:00:00.000Z");
    // Fim de semana da mudança para o inverno: sexta 17:00 em Lisboa (16:00 UTC) + 2 h → segunda 10:00 = 10:00 UTC.
    expect(add("2026-10-23T16:00:00.000Z", 120)).toBe("2026-10-26T10:00:00.000Z");
    // No próprio dia da mudança (domingo), com todos os dias: abre às 9:00 de verão (08:00 UTC).
    expect(add("2026-03-29T00:00:00.000Z", 30, { ...LISBON, days: SLA_WORK_DAYS.all })).toBe("2026-03-29T08:30:00.000Z");
  });

  it("24 horas por dia (sem horário): minutos corridos, também ao fim de semana", () => {
    expect(add("2026-12-11T23:00:00.000Z", 120, null)).toBe("2026-12-12T01:00:00.000Z");
    expect(add("2026-12-07T10:00:00.000Z", 0)).toBe("2026-12-07T10:00:00.000Z");
  });

  it("horário inválido é recusado", () => {
    expect(() => add("2026-12-07T10:00:00.000Z", 60, { ...LISBON, days: [] })).toThrow("Horário de trabalho inválido");
    expect(() => add("2026-12-07T10:00:00.000Z", 60, { ...LISBON, endMinute: 9 * 60 })).toThrow("Horário de trabalho inválido");
  });

  it("instante de uma hora de parede no fuso (a hora que não existe fica depois do salto)", () => {
    expect(new Date(zonedTime(2026, 12, 7, 9 * 60, "Europe/Lisbon")).toISOString()).toBe("2026-12-07T09:00:00.000Z");
    expect(new Date(zonedTime(2026, 7, 6, 9 * 60, "Europe/Lisbon")).toISOString()).toBe("2026-07-06T08:00:00.000Z");
    expect(new Date(zonedTime(2026, 3, 29, 90, "Europe/Lisbon")).toISOString()).toBe("2026-03-29T01:30:00.000Z");
    expect(new Date(zonedTime(2026, 12, 7, 9 * 60, "America/New_York")).toISOString()).toBe("2026-12-07T14:00:00.000Z");
  });

  it("horas das definições", () => {
    expect(minuteOfDay("09:30")).toBe(570);
    expect(minuteOfDay("18:00")).toBe(1080);
    expect(() => minuteOfDay("9:30")).toThrow("Hora inválida");
  });
});

describe("prazos e estados do SLA (Fase 9c)", () => {
  it("prazos e momentos de risco (percentagem arredondada para baixo); sem objetivo, sem prazo", () => {
    const from = at("2026-12-07T10:00:00.000Z");
    expect(slaDeadlines(from, { responseMinutes: 120, resolutionMinutes: 960 }, LISBON, 75)).toEqual({
      responseDueAt: at("2026-12-07T12:00:00.000Z"),
      responseRiskAt: at("2026-12-07T11:30:00.000Z"),
      // 16 horas: 8 na segunda (10h–18h) e 8 na terça (9h–17h).
      resolutionDueAt: at("2026-12-08T17:00:00.000Z"),
      resolutionRiskAt: at("2026-12-08T13:00:00.000Z"),
    });
    expect(slaDeadlines(from, { responseMinutes: null, resolutionMinutes: 60 }, null, 50)).toEqual({
      responseDueAt: null,
      responseRiskAt: null,
      resolutionDueAt: at("2026-12-07T11:00:00.000Z"),
      resolutionRiskAt: at("2026-12-07T10:30:00.000Z"),
    });
    expect(slaDeadlines(from, null, LISBON, 75)).toEqual({ responseDueAt: null, responseRiskAt: null, resolutionDueAt: null, resolutionRiskAt: null });
    expect(riskMinutes(1, 75)).toBe(0);
    expect(riskMinutes(10, 75)).toBe(7);
    expect(slaDeadlines(from, { responseMinutes: 1, resolutionMinutes: null }, null, 75).responseRiskAt).toEqual(from);
  });

  it("estados: a cumprir, em risco, falhado; cumprido no próprio prazo, falhado depois", () => {
    const due = at("2026-12-07T12:00:00.000Z");
    const risk = at("2026-12-07T11:30:00.000Z");
    expect(slaState(null, null, null, at("2026-12-07T13:00:00.000Z"))).toBe("NONE");
    expect(slaState(due, risk, null, at("2026-12-07T11:29:59.999Z"))).toBe("ON_TRACK");
    expect(slaState(due, risk, null, risk)).toBe("AT_RISK");
    expect(slaState(due, risk, null, at("2026-12-07T11:59:59.999Z"))).toBe("AT_RISK");
    expect(slaState(due, risk, null, due)).toBe("BREACHED");
    expect(slaState(due, risk, due, at("2026-12-09T00:00:00.000Z"))).toBe("MET");
    expect(slaState(due, risk, at("2026-12-07T12:00:00.001Z"), at("2026-12-07T12:00:00.001Z"))).toBe("MISSED");
    // Feito antes do risco, mesmo vendo depois do prazo.
    expect(slaState(due, risk, at("2026-12-07T10:00:00.000Z"), at("2026-12-08T10:00:00.000Z"))).toBe("MET");
  });

  it("o pior dos estados em aberto", () => {
    expect(worstOpenState(["ON_TRACK", "BREACHED"])).toBe("BREACHED");
    expect(worstOpenState(["AT_RISK", "ON_TRACK"])).toBe("AT_RISK");
    expect(worstOpenState(["AT_RISK", "BREACHED"])).toBe("BREACHED");
    expect(worstOpenState(["MET", "ON_TRACK"])).toBe("ON_TRACK");
    expect(worstOpenState(["MET", "MISSED"])).toBeNull();
    expect(worstOpenState(["NONE", "NONE"])).toBeNull();
  });
});
