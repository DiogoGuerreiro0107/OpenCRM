import { atTimeOf, dueAfterClose, everyText, planSchedule, recurrenceSummary, scheduledDue, shiftDay, withinEnd, ScheduleState, MAX_PER_RUN } from "./recurrence-rules";

const TZ = "Europe/Lisbon";
const at = (iso: string) => new Date(iso);
const iso = (d: Date) => d.toISOString();

describe("datas das tarefas recorrentes (Fase 9d)", () => {
  it("cada frequência, a cada N; mês e ano guardam o dia (fim do mês, 29 de fevereiro)", () => {
    expect(shiftDay("2026-12-09", "DAILY", 3)).toBe("2026-12-12");
    expect(shiftDay("2026-12-31", "DAILY", 1)).toBe("2027-01-01");
    expect(shiftDay("2026-12-09", "WEEKLY", 2)).toBe("2026-12-23");
    expect(shiftDay("2027-01-31", "MONTHLY", 1)).toBe("2027-02-28");
    expect(shiftDay("2027-01-31", "MONTHLY", 2)).toBe("2027-03-31");
    expect(shiftDay("2028-01-31", "MONTHLY", 1)).toBe("2028-02-29");
    expect(shiftDay("2026-11-15", "MONTHLY", 3)).toBe("2027-02-15");
    expect(shiftDay("2028-02-29", "YEARLY", 1)).toBe("2029-02-28");
    expect(shiftDay("2028-02-29", "YEARLY", 4)).toBe("2032-02-29");
  });

  it("a hora de parede mantém-se na mudança da hora (inverno → verão e verão → inverno)", () => {
    // 09:00 em Lisboa no inverno (UTC) → 09:00 no verão (UTC+1).
    expect(iso(atTimeOf("2027-04-05", at("2027-03-01T09:00:00.000Z"), TZ))).toBe("2027-04-05T08:00:00.000Z");
    expect(iso(atTimeOf("2027-11-01", at("2027-10-01T08:30:00.000Z"), TZ))).toBe("2027-11-01T09:30:00.000Z");
    // Os segundos e milissegundos ficam.
    expect(iso(atTimeOf("2027-01-02", at("2027-01-01T10:15:30.250Z"), TZ))).toBe("2027-01-02T10:15:30.250Z");
  });

  it("no calendário conta-se sempre da âncora (sem arrastar o dia de 31 para 28)", () => {
    const anchor = at("2027-01-31T10:00:00.000Z");
    expect(iso(scheduledDue(anchor, "MONTHLY", 1, 1, TZ))).toBe("2027-02-28T10:00:00.000Z");
    expect(iso(scheduledDue(anchor, "MONTHLY", 1, 2, TZ))).toBe("2027-03-31T09:00:00.000Z");
    expect(iso(scheduledDue(anchor, "WEEKLY", 2, 3, TZ))).toBe("2027-03-14T10:00:00.000Z");
  });

  it("depois do fecho: o dia do fecho (no fuso) mais o intervalo, à hora do prazo anterior", () => {
    // Fechada a 9/12 às 23:30 em Lisboa; prazo anterior às 14:00.
    expect(iso(dueAfterClose(at("2026-12-09T23:30:00.000Z"), at("2026-12-01T14:00:00.000Z"), "MONTHLY", 3, TZ))).toBe("2027-03-09T14:00:00.000Z");
    // 23:30 UTC no verão já é o dia seguinte em Lisboa.
    expect(iso(dueAfterClose(at("2027-06-09T23:30:00.000Z"), at("2027-06-01T08:00:00.000Z"), "DAILY", 1, TZ))).toBe("2027-06-11T08:00:00.000Z");
  });

  it("o fim: n.º máximo e data final (no próprio dia ainda cabe)", () => {
    const due = at("2027-03-31T10:00:00.000Z");
    expect(withinEnd(due, 5, { endDate: null, maxOccurrences: null }, TZ)).toBe(true);
    expect(withinEnd(due, 5, { endDate: null, maxOccurrences: 5 }, TZ)).toBe(true);
    expect(withinEnd(due, 6, { endDate: null, maxOccurrences: 5 }, TZ)).toBe(false);
    expect(withinEnd(due, 1, { endDate: "2027-03-31", maxOccurrences: null }, TZ)).toBe(true);
    expect(withinEnd(due, 1, { endDate: "2027-03-30", maxOccurrences: null }, TZ)).toBe(false);
    // O dia conta no fuso: 23:30 UTC no verão já é o dia seguinte.
    expect(withinEnd(at("2027-06-30T23:30:00.000Z"), 1, { endDate: "2027-06-30", maxOccurrences: null }, TZ)).toBe(false);
  });
});

describe("plano do calendário (Fase 9d)", () => {
  const base: ScheduleState = {
    frequency: "WEEKLY",
    interval: 1,
    leadDays: 0,
    anchorDueAt: at("2026-12-07T09:00:00.000Z"),
    nextStep: 1,
    occurrences: 1,
    endDate: null,
    maxOccurrences: null,
  };
  const days = (plan: ReturnType<typeof planSchedule>) => plan.create.map((c) => [c.number, iso(c.due).slice(0, 10)]);

  it("nasce no dia do prazo (antecedência 0) ou antes (com antecedência); fora da janela, espera", () => {
    expect(planSchedule(base, "2026-12-13", TZ)).toMatchObject({ create: [], nextStep: 1, finished: false });
    const onDay = planSchedule(base, "2026-12-14", TZ);
    expect(days(onDay)).toEqual([[2, "2026-12-14"]]);
    expect([onDay.nextStep, iso(onDay.nextDueAt)]).toEqual([2, "2026-12-21T09:00:00.000Z"]);
    // 7 dias antes: no dia 14 já entram a de 14 e a de 21.
    expect(days(planSchedule({ ...base, leadDays: 7 }, "2026-12-14", TZ))).toEqual([[2, "2026-12-14"], [3, "2026-12-21"]]);
    expect(days(planSchedule({ ...base, leadDays: 6 }, "2026-12-14", TZ))).toEqual([[2, "2026-12-14"]]);
  });

  it("as datas que já passaram saltam-se (sem gastar números)", () => {
    const plan = planSchedule(base, "2026-12-29", TZ);
    expect(days(plan)).toEqual([]);
    expect([plan.nextStep, iso(plan.nextDueAt).slice(0, 10)]).toEqual([4, "2027-01-04"]);
    expect(days(planSchedule({ ...base, leadDays: 6 }, "2026-12-29", TZ))).toEqual([[2, "2027-01-04"]]);
  });

  it("o fim: n.º máximo e data final, também a meio de uma passagem e entre as saltadas", () => {
    const max = planSchedule({ ...base, leadDays: 30, maxOccurrences: 3 }, "2026-12-14", TZ);
    expect(days(max)).toEqual([[2, "2026-12-14"], [3, "2026-12-21"]]);
    expect(max.finished).toBe(true);
    const end = planSchedule({ ...base, leadDays: 30, endDate: "2026-12-21" }, "2026-12-14", TZ);
    expect([days(end), end.finished]).toEqual([[[2, "2026-12-14"], [3, "2026-12-21"]], true]);
    // Todas as que faltavam passaram: termina sem criar nenhuma.
    expect(planSchedule({ ...base, endDate: "2026-12-20" }, "2027-01-10", TZ)).toMatchObject({ create: [], finished: true });
    // Não terminou: ainda há prazos à frente.
    expect(planSchedule({ ...base, maxOccurrences: 3 }, "2026-12-14", TZ).finished).toBe(false);
  });

  it("no máximo MAX_PER_RUN por passagem", () => {
    const plan = planSchedule({ ...base, frequency: "DAILY", leadDays: 365 }, "2026-12-08", TZ);
    expect(plan.create).toHaveLength(MAX_PER_RUN);
    expect(plan.nextStep).toBe(MAX_PER_RUN + 1);
    expect(plan.finished).toBe(false);
  });
});

describe("resumo (Fase 9d)", () => {
  it("frequência, quando nasce e o fim", () => {
    expect(everyText("MONTHLY", 1)).toBe("todos os meses");
    expect(everyText("WEEKLY", 2)).toBe("a cada 2 semanas");
    expect(recurrenceSummary({ frequency: "DAILY", interval: 1, mode: "AFTER_CLOSE", leadDays: 0, endDate: null, maxOccurrences: null })).toBe("Repete-se todos os dias, quando a anterior fecha");
    expect(recurrenceSummary({ frequency: "YEARLY", interval: 1, mode: "ON_SCHEDULE", leadDays: 30, endDate: "2030-01-05", maxOccurrences: null })).toBe(
      "Repete-se todos os anos, no calendário (30 dias antes), até 5/1/2030",
    );
    expect(recurrenceSummary({ frequency: "MONTHLY", interval: 3, mode: "ON_SCHEDULE", leadDays: 1, endDate: null, maxOccurrences: 1 })).toBe(
      "Repete-se a cada 3 meses, no calendário (1 dia antes), 1 vez",
    );
  });
});
