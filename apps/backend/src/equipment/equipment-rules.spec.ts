import { equipmentCode, sameOwner, serialKeyOf, warrantyAnswer, warrantyState } from "./equipment-rules";

const day = (s: string) => new Date(`${s}T00:00:00Z`);

describe("regras dos equipamentos (Fase 9a)", () => {
  it("número legível com quatro dígitos (ou mais)", () => {
    expect(equipmentCode(7)).toBe("EQ-0007");
    expect(equipmentCode(12345)).toBe("EQ-12345");
  });

  it("série normalizada: sem maiúsculas nem espaços nas pontas; vazia = nenhuma", () => {
    expect(serialKeyOf("  AbC-12 ")).toBe("abc-12");
    expect(serialKeyOf("   ")).toBeNull();
    expect(serialKeyOf(null)).toBeNull();
    expect(serialKeyOf(undefined)).toBeNull();
  });

  it("garantia: válida até ao último dia inclusive; depois, fora; sem data, «sem data»", () => {
    expect(warrantyState(day("2026-12-07"), "2026-12-07")).toBe("valid");
    expect(warrantyState(day("2026-12-08"), "2026-12-07")).toBe("valid");
    expect(warrantyState(day("2026-12-06"), "2026-12-07")).toBe("expired");
    expect(warrantyState(null, "2026-12-07")).toBe("none");
  });

  it("garantia da assistência: Sim, Não, Não se sabe", () => {
    expect(warrantyAnswer("valid")).toBe("YES");
    expect(warrantyAnswer("expired")).toBe("NO");
    expect(warrantyAnswer("none")).toBe("UNKNOWN");
  });

  describe("dono do equipamento", () => {
    const ofCompany = { companyId: "A", contactId: "x" };
    const ofContact = { companyId: null, contactId: "x" };

    it("com empresa: a mesma empresa, também pela empresa do contacto", () => {
      expect(sameOwner(ofCompany, { companyId: "A", contactId: null, contactCompanyId: null })).toBe(true);
      expect(sameOwner(ofCompany, { companyId: null, contactId: "y", contactCompanyId: "A" })).toBe(true);
      expect(sameOwner(ofCompany, { companyId: "B", contactId: null, contactCompanyId: null })).toBe(false);
      expect(sameOwner(ofCompany, { companyId: null, contactId: "x", contactCompanyId: null })).toBe(false);
    });

    it("sem empresa: o mesmo contacto", () => {
      expect(sameOwner(ofContact, { companyId: null, contactId: "x", contactCompanyId: null })).toBe(true);
      expect(sameOwner(ofContact, { companyId: "A", contactId: "x", contactCompanyId: "A" })).toBe(true);
      expect(sameOwner(ofContact, { companyId: null, contactId: "y", contactCompanyId: null })).toBe(false);
      expect(sameOwner(ofContact, { companyId: "A", contactId: null, contactCompanyId: null })).toBe(false);
    });
  });
});
