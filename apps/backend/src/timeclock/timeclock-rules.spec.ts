import {
  allowedNext,
  applyCorrection,
  canDecideClock,
  checkSequence,
  ClockKind,
  ClockMark,
  clockDeciders,
  clockNotifyTargets,
  ClockPerson,
  isForgotten,
  lisbonDayOf,
  lisbonDayStart,
  lisbonShort,
  lisbonTimeOf,
  lisbonToUtc,
  nextDay,
  nextState,
  stateAfter,
  summarizeDays,
} from "./timeclock-rules";

/** Um registo a uma hora UTC («2027-03-05T08:00»). */
let n = 0;
const m = (kind: ClockKind, iso: string, id = `e${++n}`): ClockMark => ({ id, kind, at: new Date(`${iso}:00Z`) });

describe("a sequência do ponto (Fase 10e1)", () => {
  it("as passagens permitidas", () => {
    expect(nextState("OFF", "IN")).toBe("WORKING");
    expect(nextState("WORKING", "BREAK_START")).toBe("BREAK");
    expect(nextState("BREAK", "BREAK_END")).toBe("WORKING");
    expect(nextState("WORKING", "OUT")).toBe("OFF");
    expect(nextState("BREAK", "OUT")).toBe("OFF");
    expect(nextState("BREAK", "MISSING_OUT")).toBe("OFF");
    for (const [state, kind] of [["OFF", "OUT"], ["OFF", "BREAK_START"], ["OFF", "BREAK_END"], ["OFF", "MISSING_OUT"], ["WORKING", "IN"], ["WORKING", "BREAK_END"], ["BREAK", "IN"], ["BREAK", "BREAK_START"]] as const) {
      expect({ state, kind, next: nextState(state, kind) }).toEqual({ state, kind, next: null });
    }
    expect(allowedNext("OFF")).toEqual(["IN"]);
    expect(allowedNext("WORKING")).toEqual(["BREAK_START", "OUT"]);
    expect(allowedNext("BREAK")).toEqual(["BREAK_END", "OUT"]);
  });

  it("valida a sequência: passagens, o mesmo minuto e o turno longo", () => {
    const day = [m("IN", "2027-03-05T08:58"), m("BREAK_START", "2027-03-05T12:30"), m("BREAK_END", "2027-03-05T13:30"), m("OUT", "2027-03-05T18:02")];
    expect(checkSequence(day, 16)).toBeNull();
    expect(checkSequence([...day, m("OUT", "2027-03-05T18:30")], 16)?.message).toBe("Às 05/03 18:30 estava fora: não pode haver «Saída» às 05/03 18:30");
    expect(checkSequence([m("IN", "2027-03-05T08:58"), m("IN", "2027-03-05T09:30")], 16)?.message).toBe("Já há uma entrada aberta desde 05/03 08:58: não pode haver «Entrada» às 05/03 09:30");
    // Dois registos no mesmo minuto (mesmo com segundos diferentes).
    const same = [m("IN", "2027-03-05T08:58"), { id: "x", kind: "BREAK_START" as const, at: new Date("2027-03-05T08:58:40Z") }];
    expect(checkSequence(same, 16)?.message).toBe("Já há um registo às 05/03 08:58: dois registos não ficam no mesmo minuto");
    expect(checkSequence([m("IN", "2027-03-05T08:58"), m("BREAK_START", "2027-03-05T08:59")], 16)).toBeNull();
    // O turno com saída não passa do máximo (exatamente o máximo passa).
    expect(checkSequence([m("IN", "2027-03-05T08:00"), m("OUT", "2027-03-06T00:00")], 16)).toBeNull();
    expect(checkSequence([m("IN", "2027-03-05T08:00"), m("OUT", "2027-03-06T00:01")], 16)?.message).toBe("O turno de 05/03 08:00 a 06/03 00:01 passa de 16 horas");
    // A saída por registar fecha o turno sem contar o tempo máximo; pode acabar num turno aberto.
    expect(checkSequence([m("IN", "2027-03-05T08:00"), m("MISSING_OUT", "2027-03-06T10:00"), m("IN", "2027-03-06T10:30")], 16)).toBeNull();
    expect(checkSequence([], 16)).toBeNull();
  });

  it("o estado no fim e o turno esquecido", () => {
    expect(stateAfter([])).toEqual({ state: "OFF", since: null, shiftStart: null });
    const open = [m("IN", "2027-03-05T08:00"), m("BREAK_START", "2027-03-05T12:00")];
    expect(stateAfter(open)).toEqual({ state: "BREAK", since: new Date("2027-03-05T12:00:00Z"), shiftStart: new Date("2027-03-05T08:00:00Z") });
    expect(stateAfter([...open, m("OUT", "2027-03-05T17:00")])).toMatchObject({ state: "OFF", shiftStart: null });
    const start = new Date("2027-03-05T08:00:00Z");
    expect(isForgotten(start, new Date("2027-03-06T00:00:00Z"), 16)).toBe(false);
    expect(isForgotten(start, new Date("2027-03-06T00:00:01Z"), 16)).toBe(true);
    expect(isForgotten(null, new Date("2030-01-01T00:00:00Z"), 16)).toBe(false);
  });

  it("aplica uma correção: acrescentar, mudar e tirar", () => {
    const a = m("IN", "2027-03-05T09:00", "a");
    const b = m("OUT", "2027-03-05T18:00", "b");
    expect(applyCorrection([a, b], { replacesEntryId: null, newKind: "BREAK_START", newAt: new Date("2027-03-05T12:00:00Z") }).map((x) => x.id)).toEqual(["a", "novo", "b"]);
    expect(applyCorrection([a, b], { replacesEntryId: "a", newKind: "IN", newAt: new Date("2027-03-05T08:30:00Z") }).map((x) => [x.id, x.at.toISOString()])).toEqual([
      ["novo", "2027-03-05T08:30:00.000Z"],
      ["b", "2027-03-05T18:00:00.000Z"],
    ]);
    expect(applyCorrection([a, b], { replacesEntryId: "b", newKind: null, newAt: null }).map((x) => x.id)).toEqual(["a"]);
    // Mudar para depois de outro registo reordena.
    expect(applyCorrection([a, b], { replacesEntryId: "a", newKind: "IN", newAt: new Date("2027-03-05T19:00:00Z") }).map((x) => x.id)).toEqual(["b", "novo"]);
  });
});

describe("os dias do ponto", () => {
  const now = new Date("2027-03-10T12:00:00Z");

  it("um dia com pausa e o total", () => {
    const days = summarizeDays([m("IN", "2027-03-05T08:58", "1"), m("BREAK_START", "2027-03-05T12:30", "2"), m("BREAK_END", "2027-03-05T13:30", "3"), m("OUT", "2027-03-05T18:02", "4")], now);
    expect(days).toEqual([
      {
        day: "2027-03-05",
        firstIn: new Date("2027-03-05T08:58:00Z"),
        lastOut: new Date("2027-03-05T18:02:00Z"),
        workedMinutes: 212 + 272,
        breakMinutes: 60,
        shifts: 1,
        open: false,
        missingOut: false,
        entryIds: ["1", "2", "3", "4"],
      },
    ]);
  });

  it("o turno da noite conta no dia da entrada (em Lisboa); dois turnos no mesmo dia somam", () => {
    // 22:00 de 5 de julho em Lisboa = 21:00 UTC; sai às 06:00 do dia 6.
    const days = summarizeDays([m("IN", "2027-07-05T21:00"), m("OUT", "2027-07-06T05:00"), m("IN", "2027-07-06T12:00"), m("OUT", "2027-07-06T13:00"), m("IN", "2027-07-06T14:00"), m("OUT", "2027-07-06T15:30")], now);
    expect(days.map((d) => [d.day, d.workedMinutes, d.shifts])).toEqual([
      ["2027-07-05", 480, 1],
      ["2027-07-06", 150, 2],
    ]);
    // 23:30 UTC de 5 de julho já é dia 6 em Lisboa (verão, UTC+1).
    expect(summarizeDays([m("IN", "2027-07-05T23:30"), m("OUT", "2027-07-06T07:30")], now)[0].day).toBe("2027-07-06");
    // 23:30 de 31 de dezembro UTC é 31 de dezembro em Lisboa (inverno, UTC+0).
    expect(summarizeDays([m("IN", "2027-12-31T23:30")], new Date("2028-01-01T00:30:00Z"))[0]).toMatchObject({ day: "2027-12-31", open: true, workedMinutes: 60 });
  });

  it("em curso conta até agora; a saída por registar não conta o troço sem fim", () => {
    const open = summarizeDays([m("IN", "2027-03-10T08:00"), m("BREAK_START", "2027-03-10T11:00")], now)[0];
    expect(open).toMatchObject({ open: true, workedMinutes: 180, breakMinutes: 60, lastOut: null });
    const missing = summarizeDays([m("IN", "2027-03-05T08:00"), m("BREAK_START", "2027-03-05T12:00"), m("BREAK_END", "2027-03-05T13:00"), m("MISSING_OUT", "2027-03-06T00:00")], now)[0];
    expect(missing).toMatchObject({ open: false, missingOut: true, workedMinutes: 240, breakMinutes: 60, lastOut: null });
  });
});

describe("a hora de Lisboa", () => {
  it("converte nos dois horários e na mudança da hora", () => {
    expect(lisbonToUtc("2027-01-15", "09:00")?.toString()).toBe(new Date("2027-01-15T09:00:00Z").toString());
    expect((lisbonToUtc("2027-07-15", "09:00") as Date).toISOString()).toBe("2027-07-15T08:00:00.000Z");
    // 28 de março de 2027: às 01:00 passa a 02:00 (as 01:30 não existem).
    expect(lisbonToUtc("2027-03-28", "01:30")).toBe("gap");
    expect((lisbonToUtc("2027-03-28", "00:59") as Date).toISOString()).toBe("2027-03-28T00:59:00.000Z");
    expect((lisbonToUtc("2027-03-28", "02:00") as Date).toISOString()).toBe("2027-03-28T01:00:00.000Z");
    // 31 de outubro de 2027: às 02:00 volta à 01:00 (as 01:30 existem duas vezes: a primeira é a de verão).
    expect((lisbonToUtc("2027-10-31", "01:30") as Date).toISOString()).toBe("2027-10-31T00:30:00.000Z");
    expect((lisbonToUtc("2027-10-31", "02:30") as Date).toISOString()).toBe("2027-10-31T02:30:00.000Z");
    expect(lisbonToUtc("2027-02-29", "09:00")).toBeNull();
    expect(lisbonToUtc("2027-02-28", "24:00")).toBeNull();
    expect(lisbonToUtc("2027-2-28", "09:00")).toBeNull();
  });

  it("o dia, a hora e o início do dia", () => {
    const d = new Date("2027-07-05T23:30:00Z");
    expect(lisbonDayOf(d)).toBe("2027-07-06");
    expect(lisbonTimeOf(d)).toBe("00:30");
    expect(lisbonShort(d)).toBe("06/07 00:30");
    expect(lisbonDayStart("2027-07-06").toISOString()).toBe("2027-07-05T23:00:00.000Z");
    expect(lisbonDayStart("2027-01-06").toISOString()).toBe("2027-01-06T00:00:00.000Z");
    expect(nextDay("2027-12-31")).toBe("2028-01-01");
    expect(nextDay("2028-02-28")).toBe("2028-02-29");
  });
});

describe("quem decide as correções do ponto", () => {
  const people: ClockPerson[] = [
    { id: "admin", managerId: null, role: "ADMINISTRADOR", active: true },
    { id: "chefe", managerId: "admin", role: "COMERCIAL", active: true },
    { id: "ana", managerId: "chefe", role: "COMERCIAL", active: true },
    { id: "rh", managerId: null, role: "BACKOFFICE", active: true },
    { id: "rh2", managerId: null, role: "BACKOFFICE", active: false },
    { id: "solta", managerId: null, role: "TECNICO", active: true },
  ];
  const area = ["BACKOFFICE"];

  it("a hierarquia e a área; nunca o próprio; o Administrador só pela hierarquia ou pela área", () => {
    expect(canDecideClock(people, "ana", { id: "chefe", role: "COMERCIAL" }, area)).toBe(true);
    expect(canDecideClock(people, "ana", { id: "admin", role: "ADMINISTRADOR" }, area)).toBe(true); // está acima
    expect(canDecideClock(people, "solta", { id: "admin", role: "ADMINISTRADOR" }, area)).toBe(false);
    expect(canDecideClock(people, "solta", { id: "admin", role: "ADMINISTRADOR" }, ["BACKOFFICE", "ADMINISTRADOR"])).toBe(true);
    expect(canDecideClock(people, "ana", { id: "rh", role: "BACKOFFICE" }, area)).toBe(true);
    expect(canDecideClock(people, "rh", { id: "rh", role: "BACKOFFICE" }, area)).toBe(false);
    expect(canDecideClock(people, "chefe", { id: "ana", role: "COMERCIAL" }, area)).toBe(false);
    expect(clockDeciders(people, "ana", area).sort()).toEqual(["admin", "chefe", "rh"]);
    expect(clockDeciders(people, "rh", area)).toEqual([]);
  });

  it("quem é avisado: o responsável direto ativo; senão, a área", () => {
    expect(clockNotifyTargets(people, "ana", area)).toEqual(["chefe"]);
    expect(clockNotifyTargets(people, "solta", area)).toEqual(["rh"]);
    expect(clockNotifyTargets(people, "rh", area)).toEqual([]);
    const away = people.map((p) => (p.id === "chefe" ? { ...p, active: false } : p));
    expect(clockNotifyTargets(away, "ana", area)).toEqual(["rh"]);
  });
});
