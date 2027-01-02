import { hoursOf, measureOf } from "./indicator-rules";

describe("hoursOf", () => {
  it("segundos em horas com uma casa decimal", () => {
    expect(hoursOf(3600)).toBe(1);
    expect(hoursOf(5400)).toBe(1.5);
    expect(hoursOf(100)).toBe(0);
    expect(hoursOf(180)).toBe(0.1);
    expect(hoursOf(0)).toBe(0);
  });

  it("sem valor quando não há nada a medir", () => {
    expect(hoursOf(null)).toBeNull();
    expect(hoursOf(undefined)).toBeNull();
    expect(hoursOf(Number.NaN)).toBeNull();
  });
});

describe("measureOf", () => {
  it("a percentagem cumprida, com uma casa decimal", () => {
    expect(measureOf(BigInt(2), BigInt(1))).toEqual({ met: 2, missed: 1, percent: 66.7 });
    expect(measureOf(3, 0)).toEqual({ met: 3, missed: 0, percent: 100 });
    expect(measureOf(0, 4)).toEqual({ met: 0, missed: 4, percent: 0 });
  });

  it("sem nenhum, sem percentagem", () => {
    expect(measureOf(0, 0)).toEqual({ met: 0, missed: 0, percent: null });
  });
});
