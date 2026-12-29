import { canDecide, chainAbove, countLeaveDays, deciders, easterSunday, nationalHolidays, notifyTargets, parseDay, PersonLike } from "./leave-rules";

const d = (s: string) => parseDay(s)!;
const count = (start: string, end: string, extra: Partial<Parameters<typeof countLeaveDays>[0]> = {}) =>
  countLeaveDays({ start: d(start), end: d(end), unit: "WORKING_DAYS", startHalf: false, endHalf: false, holidays: new Set(), ...extra });

describe("parseDay", () => {
  it("aceita só dias que existem", () => {
    expect(parseDay("2027-02-28")?.toISOString()).toBe("2027-02-28T00:00:00.000Z");
    expect(parseDay("2027-02-29")).toBeNull();
    expect(parseDay("2028-02-29")).not.toBeNull();
    expect(parseDay("2027-2-1")).toBeNull();
    expect(parseDay("ontem")).toBeNull();
  });
});

describe("countLeaveDays", () => {
  // 2027-03-01 é segunda-feira.
  it("dias úteis: tira os fins de semana e os feriados", () => {
    expect(count("2027-03-01", "2027-03-05")).toBe(5);
    expect(count("2027-03-01", "2027-03-07")).toBe(5);
    expect(count("2027-03-06", "2027-03-07")).toBe(0);
    expect(count("2027-03-01", "2027-03-12")).toBe(10);
    expect(count("2027-03-01", "2027-03-05", { holidays: new Set(["2027-03-03"]) })).toBe(4);
  });

  it("dias seguidos: conta tudo, também os feriados", () => {
    expect(count("2027-03-01", "2027-03-07", { unit: "CALENDAR_DAYS", holidays: new Set(["2027-03-03"]) })).toBe(7);
  });

  it("meios-dias: meio dia a menos, só se esse dia contar", () => {
    expect(count("2027-03-01", "2027-03-05", { startHalf: true })).toBe(4.5);
    expect(count("2027-03-01", "2027-03-05", { endHalf: true })).toBe(4.5);
    expect(count("2027-03-01", "2027-03-05", { startHalf: true, endHalf: true })).toBe(4);
    expect(count("2027-03-01", "2027-03-01", { endHalf: true })).toBe(0.5);
    // Começa a um sábado à tarde: o sábado não contava, nada a tirar.
    expect(count("2027-03-06", "2027-03-08", { startHalf: true })).toBe(1);
    expect(count("2027-03-05", "2027-03-07", { endHalf: true })).toBe(1);
  });
});

describe("feriados nacionais", () => {
  it("a Páscoa de vários anos", () => {
    expect(["2024", "2025", "2026", "2027", "2028", "2038"].map((y) => easterSunday(Number(y)).toISOString().slice(0, 10))).toEqual([
      "2024-03-31",
      "2025-04-20",
      "2026-04-05",
      "2027-03-28",
      "2028-04-16",
      "2038-04-25",
    ]);
  });

  it("os 13 de 2027, por ordem, com os móveis a partir da Páscoa", () => {
    const list = nationalHolidays(2027);
    expect(list).toHaveLength(13);
    expect(list.map((h) => h.date)).toEqual([...list.map((h) => h.date)].sort());
    expect(list.find((h) => h.name === "Sexta-feira Santa")?.date).toBe("2027-03-26");
    expect(list.find((h) => h.name === "Páscoa")?.date).toBe("2027-03-28");
    expect(list.find((h) => h.name === "Corpo de Deus")?.date).toBe("2027-05-27");
    expect(list.map((h) => h.date)).toEqual(expect.arrayContaining(["2027-01-01", "2027-04-25", "2027-05-01", "2027-06-10", "2027-08-15", "2027-10-05", "2027-11-01", "2027-12-01", "2027-12-08", "2027-12-25"]));
  });
});

describe("quem decide", () => {
  // Ana (admin) ← Bruno (gestor) ← Carla ← Duarte; Eva sem responsável; Filipe (admin desativado).
  const people: PersonLike[] = [
    { id: "ana", managerId: null, role: "ADMINISTRADOR", active: true },
    { id: "bruno", managerId: "ana", role: "COMERCIAL", active: true },
    { id: "carla", managerId: "bruno", role: "COMERCIAL", active: true },
    { id: "duarte", managerId: "carla", role: "TECNICO", active: true },
    { id: "eva", managerId: null, role: "BACKOFFICE", active: true },
    { id: "filipe", managerId: null, role: "ADMINISTRADOR", active: false },
  ];

  it("a hierarquia acima, sem rodar num ciclo", () => {
    expect(chainAbove(people, "duarte")).toEqual(["carla", "bruno", "ana"]);
    expect(chainAbove([{ id: "x", managerId: "y", role: "COMERCIAL", active: true }, { id: "y", managerId: "x", role: "COMERCIAL", active: true }], "x")).toEqual(["y"]);
  });

  it("decide quem está acima e o Administrador, nunca o próprio", () => {
    expect(canDecide(people, "duarte", { id: "carla", role: "COMERCIAL" })).toBe(true);
    expect(canDecide(people, "duarte", { id: "bruno", role: "COMERCIAL" })).toBe(true);
    expect(canDecide(people, "carla", { id: "duarte", role: "TECNICO" })).toBe(false);
    expect(canDecide(people, "duarte", { id: "eva", role: "BACKOFFICE" })).toBe(false);
    expect(canDecide(people, "eva", { id: "ana", role: "ADMINISTRADOR" })).toBe(true);
    expect(canDecide(people, "ana", { id: "ana", role: "ADMINISTRADOR" })).toBe(false);
  });

  it("quem pode decidir e a quem se avisa", () => {
    expect(deciders(people, "duarte").sort()).toEqual(["ana", "bruno", "carla"]);
    expect(deciders(people, "ana")).toEqual([]); // o único Administrador ativo, sem responsável
    // Quem está acima mas foi desativado já não decide.
    expect(deciders(people.map((p) => (p.id === "carla" ? { ...p, active: false } : p)), "duarte").sort()).toEqual(["ana", "bruno"]);
    expect(notifyTargets(people, "duarte")).toEqual(["carla"]);
    expect(notifyTargets(people, "eva")).toEqual(["ana"]);
    expect(notifyTargets(people.map((p) => (p.id === "carla" ? { ...p, active: false } : p)), "duarte")).toEqual(["ana"]);
  });
});
