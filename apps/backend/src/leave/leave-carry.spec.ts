import { carryRemaining, closeSplit, expiringBefore, firstYearDays } from "./leave-carry";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("primeiro ano de trabalho (10d3)", () => {
  it("dias por mês completo até ao fim do ano, sem passar o máximo", () => {
    expect(firstYearDays(d("2027-03-01"), 2027, 2, 20)).toBe(20); // 10 meses
    expect(firstYearDays(d("2027-03-15"), 2027, 2, 20)).toBe(18); // 9 meses
    expect(firstYearDays(d("2027-01-01"), 2027, 2, 20)).toBe(20); // 12 meses, máximo
    expect(firstYearDays(d("2027-12-01"), 2027, 2, 20)).toBe(2);
    expect(firstYearDays(d("2027-12-02"), 2027, 2, 20)).toBe(0);
    expect(firstYearDays(d("2027-03-15"), 2027, 1.5, 30)).toBe(13.5);
    expect(firstYearDays(d("2027-07-10"), 2027, 1.75, 30)).toBe(8.5); // 5 meses × 1,75 = 8,75 → 8,5
  });

  it("entrou antes: não é o primeiro ano; entrou depois: 0", () => {
    expect(firstYearDays(d("2026-11-01"), 2027, 2, 20)).toBeNull();
    expect(firstYearDays(d("2028-01-01"), 2027, 2, 20)).toBe(0);
  });
});

describe("fecho do ano (10d3)", () => {
  it("passa tudo, até ao máximo, ou nada; o saldo negativo fica", () => {
    expect(closeSplit(7.5, 0, null)).toEqual({ carry: 7.5, lapse: 0 });
    expect(closeSplit(7.5, 0, 5)).toEqual({ carry: 5, lapse: 2.5 });
    expect(closeSplit(7.5, 0, 0)).toEqual({ carry: 0, lapse: 7.5 });
    expect(closeSplit(3, 0, 5)).toEqual({ carry: 3, lapse: 0 });
    expect(closeSplit(0, 0, null)).toEqual({ carry: 0, lapse: 0 });
    expect(closeSplit(-2, 0, null)).toEqual({ carry: 0, lapse: 0 });
  });

  it("um segundo fecho conta o que já passou para o máximo", () => {
    expect(closeSplit(3, 4, 5)).toEqual({ carry: 1, lapse: 2 });
    expect(closeSplit(3, 5, 5)).toEqual({ carry: 0, lapse: 3 });
    expect(closeSplit(3, 9, 5)).toEqual({ carry: 0, lapse: 3 });
  });
});

describe("dias transportados que caducam (10d3)", () => {
  const carry = (id: string, days: number, expiresOn: string | null) => ({ id, days, expiresOn });

  it("os gozos até ao prazo comem primeiro os transportados", () => {
    const left = carryRemaining([carry("a", 5, "2027-04-30")], [{ start: "2027-02-01", days: 3 }, { start: "2027-05-03", days: 4 }]);
    expect(left.get("a")).toBe(2);
  });

  it("um gozo que começa no próprio dia do prazo ainda conta; depois, não", () => {
    expect(carryRemaining([carry("a", 5, "2027-04-30")], [{ start: "2027-04-30", days: 2 }]).get("a")).toBe(3);
    expect(carryRemaining([carry("a", 5, "2027-04-30")], [{ start: "2027-05-01", days: 2 }]).get("a")).toBe(5);
  });

  it("pela ordem dos prazos, sem passar o que cada um tem; os sem prazo por último", () => {
    const left = carryRemaining([carry("never", 4, null), carry("late", 3, "2027-06-30"), carry("early", 2, "2027-03-31")], [{ start: "2027-01-10", days: 6 }]);
    expect([left.get("early"), left.get("late"), left.get("never")]).toEqual([0, 0, 3]);
    // A ordem dos gozos não depende da ordem em que chegam.
    const a = carryRemaining([carry("x", 5, "2027-04-30")], [{ start: "2027-06-01", days: 5 }, { start: "2027-03-01", days: 1 }]);
    expect(a.get("x")).toBe(4);
  });

  it("o que caduca antes de um dia: só os por tratar, com prazo antes desse dia e com dias por gozar", () => {
    const state = {
      carries: [carry("a", 5, "2027-04-30"), carry("b", 2, "2027-03-31"), carry("c", 1, null)],
      uses: [{ start: "2027-03-15", days: 1 }],
      settled: new Set<string>(["b"]),
    };
    // b (já tratada) come o gozo de 15 de março; a fica com 5.
    expect(expiringBefore(state, "2027-05-02")).toEqual({ days: 5, on: "2027-04-30" });
    expect(expiringBefore(state, "2027-04-30")).toEqual({ days: 0, on: null });
    expect(expiringBefore({ ...state, settled: new Set<string>() }, "2027-05-02")).toEqual({ days: 6, on: "2027-03-31" });
  });
});
