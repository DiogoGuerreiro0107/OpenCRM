import {
  addDays,
  addMonths,
  contractCode,
  contractState,
  lastStartedIndex,
  periodAt,
  periodIndexOn,
  periodTotals,
  rangesOverlap,
  readingOrderError,
  usageOf,
} from "./contract-rules";

const r = (day: string, mono: number, color: number | null = null) => ({ id: day, day, mono, color });

describe("contract-rules", () => {
  it("número legível e datas", () => {
    expect(contractCode(7)).toBe("CT-0007");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-01-31", 2)).toBe("2026-03-31");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("períodos mensais a partir do dia 1 são os meses do calendário", () => {
    const spec = { startDate: "2026-01-01", endDate: null, billingPeriod: "MONTHLY" as const };
    expect(periodAt(spec, 0)).toEqual({ index: 0, start: "2026-01-01", end: "2026-01-31" });
    expect(periodAt(spec, 1)).toEqual({ index: 1, start: "2026-02-01", end: "2026-02-28" });
    expect(periodAt(spec, 11)).toEqual({ index: 11, start: "2026-12-01", end: "2026-12-31" });
    expect(periodAt(spec, -1)).toBeNull();
    expect(periodIndexOn(spec, "2025-12-31")).toBe(-1);
    expect(periodIndexOn(spec, "2026-01-01")).toBe(0);
    expect(periodIndexOn(spec, "2026-02-28")).toBe(1);
    expect(periodIndexOn(spec, "2026-03-01")).toBe(2);
    expect(periodIndexOn(spec, "2027-01-15")).toBe(12);
  });

  it("períodos a partir do dia 31 e trimestrais; o último acaba no fim do contrato", () => {
    const spec31 = { startDate: "2026-01-31", endDate: null, billingPeriod: "MONTHLY" as const };
    expect(periodAt(spec31, 0)).toEqual({ index: 0, start: "2026-01-31", end: "2026-02-27" });
    expect(periodAt(spec31, 1)).toEqual({ index: 1, start: "2026-02-28", end: "2026-03-30" });
    expect(periodAt(spec31, 2)).toEqual({ index: 2, start: "2026-03-31", end: "2026-04-29" });
    expect(periodIndexOn(spec31, "2026-02-27")).toBe(0);
    expect(periodIndexOn(spec31, "2026-02-28")).toBe(1);
    expect(periodIndexOn(spec31, "2026-03-31")).toBe(2);

    const quarterly = { startDate: "2026-11-15", endDate: "2027-03-01", billingPeriod: "QUARTERLY" as const };
    expect(periodAt(quarterly, 0)).toEqual({ index: 0, start: "2026-11-15", end: "2027-02-14" });
    expect(periodAt(quarterly, 1)).toEqual({ index: 1, start: "2027-02-15", end: "2027-03-01" });
    expect(periodAt(quarterly, 2)).toBeNull();
    expect(lastStartedIndex(quarterly, "2026-11-14")).toBe(-1);
    expect(lastStartedIndex(quarterly, "2027-01-01")).toBe(0);
    expect(lastStartedIndex(quarterly, "2028-01-01")).toBe(1);

    const annual = { startDate: "2026-06-01", endDate: null, billingPeriod: "ANNUAL" as const };
    expect(periodAt(annual, 1)).toEqual({ index: 1, start: "2027-06-01", end: "2028-05-31" });
    const semi = { startDate: "2026-06-01", endDate: null, billingPeriod: "SEMIANNUAL" as const };
    expect(periodAt(semi, 1)).toEqual({ index: 1, start: "2026-12-01", end: "2027-05-31" });
  });

  it("estado pelas datas e sobreposição", () => {
    expect(contractState("2026-12-08", null, "2026-12-07")).toBe("future");
    expect(contractState("2026-12-07", "2026-12-07", "2026-12-07")).toBe("active");
    expect(contractState("2026-01-01", "2026-12-06", "2026-12-07")).toBe("ended");
    expect(rangesOverlap("2026-01-01", "2026-06-30", "2026-06-30", null)).toBe(true);
    expect(rangesOverlap("2026-01-01", "2026-06-29", "2026-06-30", null)).toBe(false);
    expect(rangesOverlap("2026-07-01", null, "2026-01-01", "2026-06-30")).toBe(false);
    expect(rangesOverlap("2026-07-01", null, "2026-01-01", null)).toBe(true);
  });

  it("ordem das leituras", () => {
    const prev = r("2026-11-01", 100, 50);
    const next = r("2026-12-01", 200, 80);
    expect(readingOrderError({ mono: 100, color: 50 }, prev, next)).toBeNull();
    expect(readingOrderError({ mono: 200, color: 80 }, prev, next)).toBeNull();
    expect(readingOrderError({ mono: 99, color: 60 }, prev, next)).toMatch(/preto não pode ser menor .*01\/11\/2026 \(100\)/);
    expect(readingOrderError({ mono: 150, color: 49 }, prev, next)).toMatch(/cores não pode ser menor/);
    expect(readingOrderError({ mono: 201, color: 60 }, prev, next)).toMatch(/preto não pode ser maior/);
    expect(readingOrderError({ mono: 150, color: 81 }, prev, next)).toMatch(/cores não pode ser maior/);
    // Sem cores numa das leituras, as cores não se comparam.
    expect(readingOrderError({ mono: 150, color: null }, prev, next)).toBeNull();
    expect(readingOrderError({ mono: 150, color: 1 }, r("2026-11-01", 100), r("2026-12-01", 200))).toBeNull();
    expect(readingOrderError({ mono: 0, color: 0 }, null, null)).toBeNull();
    // As cores comparam-se com as leituras que as têm (a anterior pode não ter).
    expect(readingOrderError({ mono: 150, color: 40 }, r("2026-11-15", 120), null, prev, null)).toMatch(/cores não pode ser menor .*01\/11\/2026 \(50\)/);
    expect(readingOrderError({ mono: 150, color: 90 }, null, r("2026-11-20", 160), null, next)).toMatch(/cores não pode ser maior .*01\/12\/2026 \(80\)/);
  });

  it("páginas de um equipamento num período", () => {
    expect(usageOf(r("2026-10-31", 100, 10), [])).toEqual({ state: "MISSING", start: r("2026-10-31", 100, 10), end: null, monoPages: 0, colorPages: 0 });
    expect(usageOf(r("2026-10-31", 100, 10), [r("2026-11-10", 150, 12), r("2026-11-30", 400, 30)])).toEqual({
      state: "OK", start: r("2026-10-31", 100, 10), end: r("2026-11-30", 400, 30), monoPages: 300, colorPages: 20,
    });
    // Sem anterior: desde a primeira do período (uma só = zero páginas).
    expect(usageOf(null, [r("2026-11-10", 150, 12), r("2026-11-30", 400, 30)])).toMatchObject({ state: "FIRST", monoPages: 250, colorPages: 18 });
    expect(usageOf(null, [r("2026-11-10", 150)])).toMatchObject({ state: "FIRST", monoPages: 0, colorPages: 0 });
    // Cores só com as duas leituras com cores.
    expect(usageOf(r("2026-10-31", 100, null), [r("2026-11-30", 400, 30)])).toMatchObject({ monoPages: 300, colorPages: 0 });
    expect(usageOf(r("2026-10-31", 100, 10), [r("2026-11-30", 400, null)])).toMatchObject({ monoPages: 300, colorPages: 0 });
  });

  it("contas do período", () => {
    const terms = { fee: "50", includedMono: 1000, includedColor: 100, priceMono: "0.0085", priceColor: "0.05555" };
    const t = periodTotals(terms, [{ monoPages: 700, colorPages: 90 }, { monoPages: 501, colorPages: 21 }]);
    expect(t).toMatchObject({ monoPages: 1201, colorPages: 111, excessMono: 201, excessColor: 11 });
    // 201 × 0,0085 = 1,7085 → 1,71; 11 × 0,05555 = 0,61105 → 0,61.
    expect(t.excessAmount.toFixed(2)).toBe("2.32");
    expect(t.total.toFixed(2)).toBe("52.32");
    // Metade para cima: 1 × 0,005 = 0,01.
    expect(periodTotals({ ...terms, includedMono: 0, priceMono: "0.005", includedColor: 1000 }, [{ monoPages: 1, colorPages: 0 }]).excessAmount.toFixed(2)).toBe("0.01");
    // Abaixo das incluídas: sem excedente, só a renda.
    const none = periodTotals(terms, [{ monoPages: 999, colorPages: 100 }]);
    expect(none).toMatchObject({ excessMono: 0, excessColor: 0 });
    expect(none.total.toFixed(2)).toBe("50.00");
    expect(periodTotals(terms, []).total.toFixed(2)).toBe("50.00");
  });
});
