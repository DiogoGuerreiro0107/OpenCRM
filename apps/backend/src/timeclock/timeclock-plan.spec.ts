import type { ClockDay } from "./timeclock-rules";
import { fixedExpected, leaveOn, occurrenceText, parseHm, planDays, planTotals, scheduleOn, weekStart, weekdayOf, withTolerance, type PlanInput, type ScheduleRule } from "./timeclock-plan";

// Janeiro de 2027 (inverno: Lisboa = UTC). 2027-01-04 é segunda-feira.
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00Z`);
const worked = (day: string, firstIn: string, lastOut: string | null, minutes: number, extra: Partial<ClockDay> = {}): ClockDay => ({
  day,
  firstIn: at(day, firstIn),
  lastOut: lastOut ? at(day, lastOut) : null,
  workedMinutes: minutes,
  breakMinutes: 60,
  shifts: 1,
  open: false,
  missingOut: false,
  entryIds: ["e"],
  ...extra,
});
const weekdays = (startMinute: number | null, endMinute: number | null, breakMinutes: number, expectedMinutes: number) =>
  [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute, endMinute, breakMinutes, expectedMinutes }));
const FIXED: ScheduleRule = { id: "f", name: "Loja", kind: "FIXED", toleranceMinutes: 5, days: weekdays(540, 1080, 60, 480) };
const FLEX: ScheduleRule = { id: "x", name: "Flexível", kind: "FLEXIBLE", toleranceMinutes: 10, days: weekdays(null, null, 0, 420) };
const EXEMPT: ScheduleRule = { id: "i", name: "Isenção", kind: "EXEMPT", toleranceMinutes: 0, days: [] };
const base = (over: Partial<PlanInput>): PlanInput => ({
  from: "2027-01-04",
  to: "2027-01-10",
  today: "2027-01-20",
  assignments: [{ startsOn: "2027-01-01", schedule: FIXED }],
  holidays: new Map(),
  leave: [],
  summaries: [],
  ...over,
});

describe("ponto: horários e saldo (10e2)", () => {
  it("datas, horas e a tolerância", () => {
    expect([weekdayOf("2027-01-04"), weekdayOf("2027-01-10")]).toEqual([1, 7]);
    expect([weekStart("2027-01-10"), weekStart("2027-01-04"), weekStart("2027-01-01")]).toEqual(["2027-01-04", "2027-01-04", "2026-12-28"]);
    expect([parseHm("09:30"), parseHm("24:00"), parseHm("9:30"), parseHm("23:59")]).toEqual([570, null, null, 1439]);
    expect([fixedExpected(540, 1080, 60), fixedExpected(540, 540, 0), fixedExpected(540, 600, 60), fixedExpected(600, 540, 0)]).toEqual([480, null, null, null]);
    expect([withTolerance(5, 5), withTolerance(-5, 5), withTolerance(6, 5), withTolerance(-6, 5)]).toEqual([0, 0, 6, -6]);
  });

  it("o horário de um dia é o da atribuição mais recente até esse dia", () => {
    const a = [
      { startsOn: "2027-01-06", schedule: FLEX },
      { startsOn: "2027-01-01", schedule: FIXED },
    ];
    expect([scheduleOn(a, "2026-12-31"), scheduleOn(a, "2027-01-05")?.id, scheduleOn(a, "2027-01-06")?.id, scheduleOn(a, "2027-02-01")?.id]).toEqual([null, "f", "x", "x"]);
  });

  it("as ausências: inteira ganha a meio dia, e os meios dias só nas pontas", () => {
    const spans = [
      { start: "2027-01-04", end: "2027-01-06", startHalf: true, endHalf: true, label: "Férias" },
      { start: "2027-01-04", end: "2027-01-04", startHalf: false, endHalf: false, label: "Formação" },
    ];
    expect(leaveOn(spans, "2027-01-04")).toEqual({ label: "Formação", half: false });
    expect(leaveOn(spans, "2027-01-05")).toEqual({ label: "Férias", half: false });
    expect(leaveOn(spans, "2027-01-06")).toEqual({ label: "Férias", half: true });
    expect(leaveOn(spans, "2027-01-07")).toBeNull();
  });

  it("horário fixo: previsto, saldo com tolerância, sem registo, atraso e saída antecipada", () => {
    const days = planDays(
      base({
        summaries: [
          worked("2027-01-04", "09:00", "18:00", 480),
          worked("2027-01-05", "09:04", "18:04", 484), // dentro da tolerância
          worked("2027-01-06", "09:20", "18:00", 460), // atraso de 20
          worked("2027-01-07", "09:00", "17:30", 450), // sai 30 antes
          worked("2027-01-09", "10:00", "12:00", 120), // sábado: descanso
        ],
      }),
    );
    expect(days.map((d) => [d.day, d.expectedMinutes, d.balanceMinutes])).toEqual([
      ["2027-01-04", 480, 0],
      ["2027-01-05", 480, 0],
      ["2027-01-06", 480, -20],
      ["2027-01-07", 480, -30],
      ["2027-01-08", 480, -480],
      ["2027-01-09", 0, 120],
    ]);
    expect(days[2].occurrences).toEqual([{ kind: "LATE", minutes: 20 }]);
    expect(days[3].occurrences).toEqual([{ kind: "EARLY_LEAVE", minutes: 30 }]);
    expect(days[4].occurrences).toEqual([{ kind: "NO_RECORD" }]);
    expect(days[1].occurrences).toEqual([]);
    expect(days[0].schedule).toEqual({ id: "f", name: "Loja", kind: "FIXED" });
    // O domingo sem nada não aparece.
    expect(days.find((d) => d.day === "2027-01-10")).toBeUndefined();
    expect(planTotals(days)).toEqual({ expectedMinutes: 2400, workedMinutes: 1994, balanceMinutes: -410, noRecordDays: 1, missingOutDays: 0 });
  });

  it("atraso no limite da tolerância não conta; a saída no dia seguinte não é antecipada", () => {
    const days = planDays(
      base({
        to: "2027-01-05",
        summaries: [worked("2027-01-04", "09:05", "17:55", 470), { ...worked("2027-01-05", "09:00", null, 600), lastOut: at("2027-01-06", "01:00") }],
      }),
    );
    expect(days[0].occurrences).toEqual([]);
    expect(days[1].occurrences).toEqual([]);
  });

  it("feriados e ausências tiram o previsto (meio dia: metade, sem atraso)", () => {
    const days = planDays(
      base({
        to: "2027-01-07",
        holidays: new Map([["2027-01-04", "Feriado da empresa"]]),
        leave: [
          { start: "2027-01-04", end: "2027-01-05", startHalf: false, endHalf: false, label: "Férias" },
          { start: "2027-01-06", end: "2027-01-06", startHalf: false, endHalf: true, label: "Ausência" },
        ],
        summaries: [worked("2027-01-04", "10:00", "12:00", 120), worked("2027-01-06", "13:00", "17:01", 241)],
      }),
    );
    expect(days.map((d) => [d.day, d.expectedMinutes, d.balanceMinutes, d.occurrences])).toEqual([
      ["2027-01-04", 0, 120, [{ kind: "HOLIDAY", label: "Feriado da empresa" }]],
      ["2027-01-05", 0, 0, [{ kind: "LEAVE", label: "Férias", half: false }]],
      ["2027-01-06", 240, 0, [{ kind: "LEAVE", label: "Ausência", half: true }]],
      ["2027-01-07", 480, -480, [{ kind: "NO_RECORD" }]],
    ]);
  });

  it("hoje não tem saldo; a saída por registar também não; sem horário e isenção não têm previsto", () => {
    const today = planDays(base({ from: "2027-01-04", to: "2027-01-31", today: "2027-01-05", summaries: [worked("2027-01-05", "09:00", null, 120, { open: true })] }));
    expect(today.map((d) => [d.day, d.balanceMinutes])).toEqual([
      ["2027-01-04", -480],
      ["2027-01-05", null],
    ]);
    expect(today[1].occurrences).toEqual([]);
    // As somas só contam os dias com saldo (o de hoje fica de fora).
    expect(planTotals(today)).toMatchObject({ expectedMinutes: 960, workedMinutes: 120, balanceMinutes: -480, noRecordDays: 1 });
    // Hoje sem registos ainda não é «sem registo».
    const quiet = planDays(base({ from: "2027-01-05", to: "2027-01-05", today: "2027-01-05" }));
    expect(quiet.map((d) => [d.day, d.expectedMinutes, d.balanceMinutes, d.occurrences])).toEqual([["2027-01-05", 480, null, []]]);
    // Saiu às 12:00 e voltou: com o turno em curso, essa saída não é antecipada.
    const back = planDays(base({ from: "2027-01-05", to: "2027-01-05", today: "2027-01-05", summaries: [worked("2027-01-05", "09:00", "12:00", 180, { open: true, shifts: 2 })] }));
    expect(back[0].occurrences).toEqual([]);

    const missing = planDays(base({ to: "2027-01-04", summaries: [worked("2027-01-04", "09:00", null, 0, { missingOut: true })] }));
    expect(missing[0]).toMatchObject({ balanceMinutes: null, occurrences: [{ kind: "MISSING_OUT" }] });

    const none = planDays(base({ assignments: [], summaries: [worked("2027-01-04", "09:00", "18:00", 480)] }));
    expect(none.map((d) => [d.day, d.schedule, d.expectedMinutes, d.balanceMinutes])).toEqual([["2027-01-04", null, null, null]]);

    const exempt = planDays(base({ assignments: [{ startsOn: "2027-01-01", schedule: EXEMPT }], summaries: [worked("2027-01-04", "09:00", "18:00", 480)] }));
    expect(exempt.map((d) => [d.day, d.schedule?.kind, d.expectedMinutes, d.balanceMinutes])).toEqual([["2027-01-04", "EXEMPT", null, null]]);
  });

  it("antes da primeira atribuição não há previsto; a mudança a meio da semana muda o dia", () => {
    const days = planDays(base({ assignments: [{ startsOn: "2027-01-06", schedule: FIXED }, { startsOn: "2027-01-08", schedule: FLEX }] }));
    expect(days.map((d) => [d.day, d.schedule?.id, d.expectedMinutes, d.balanceMinutes])).toEqual([
      ["2027-01-06", "f", 480, -480],
      ["2027-01-07", "f", 480, -480],
      ["2027-01-08", "x", 420, -420],
    ]);
  });

  it("o texto das ocorrências", () => {
    expect(
      [
        { kind: "HOLIDAY", label: "Natal" },
        { kind: "LEAVE", label: "Férias", half: true },
        { kind: "LEAVE", label: "Férias", half: false },
        { kind: "NO_RECORD" },
        { kind: "MISSING_OUT" },
        { kind: "LATE", minutes: 12 },
        { kind: "EARLY_LEAVE", minutes: 7 },
      ].map((o) => occurrenceText(o as never)),
    ).toEqual(["Feriado: Natal", "Férias (meio dia)", "Férias", "Sem registo", "Saída por registar", "Atraso de 12 min", "Saída antecipada de 7 min"]);
  });
});
