import { companyKeys, contactKeys, groupDuplicates, leadKeys, MAX_SHARED, nameKey, pairKey } from "./duplicate-keys";

const company = (id: string, data: Partial<{ name: string; taxId: string; email: string; phone: string }>) =>
  companyKeys({ id, name: data.name ?? id, taxId: data.taxId ?? null, email: data.email ?? null, phone: data.phone ?? null });

describe("Chaves e grupos de duplicados (Fase 9k2)", () => {
  it("o nome sem acentos, pontuação nem a forma jurídica", () => {
    expect(nameKey("Papelaria  Central, Lda.")).toBe("papelaria central");
    expect(nameKey("PAPELARIA CENTRAL")).toBe("papelaria central");
    expect(nameKey("Gráfica São João, S.A.")).toBe("grafica sao joao");
    expect(nameKey("Távora Unipessoal Lda")).toBe("tavora");
    // Só a forma jurídica: fica o nome como está.
    expect(nameKey("Lda")).toBe("lda");
    // No meio do nome não se tira.
    expect(nameKey("SA Distribuição")).toBe("sa distribuicao");
  });

  it("as chaves de cada tipo: NIF e telefone normalizados, email em minúsculas, nome do contacto só na empresa", () => {
    expect(company("a", { name: "X", taxId: "PT 509 999 990", email: " Geral@X.pt ", phone: "+351 210 000 000" }).keys).toEqual([
      { kind: "taxId", value: "509999990" },
      { kind: "name", value: "x" },
      { kind: "email", value: "geral@x.pt" },
      { kind: "phone", value: "210000000" },
    ]);
    // Telefone curto demais não conta.
    expect(company("a", { name: "X", phone: "123" }).keys).toEqual([{ kind: "name", value: "x" }]);
    expect(contactKeys({ id: "c", name: "Ana Silva", email: null, phone: "912345678", mobilePhone: "+351912345678", companyId: "e1" }).keys).toEqual([
      { kind: "phone", value: "912345678" },
      { kind: "name", value: "ana silva|e1" },
    ]);
    expect(contactKeys({ id: "c", name: "Ana Silva", email: null, phone: null, mobilePhone: null, companyId: null }).keys).toEqual([]);
    expect(contactKeys({ id: "c", name: "Ana", email: null, phone: null, mobilePhone: "00351 912 345 678", companyId: null }).keys).toEqual([{ kind: "phone", value: "912345678" }]);
    expect(leadKeys({ id: "l", email: "A@B.PT", phone: null, taxId: "509999990" }).keys).toEqual([
      { kind: "email", value: "a@b.pt" },
      { kind: "taxId", value: "509999990" },
    ]);
  });

  it("encadeia chaves diferentes num grupo e diz porquê", () => {
    const records = [
      company("a", { name: "Alfa", taxId: "509999990" }),
      company("b", { name: "Beta", taxId: "509999990", email: "x@y.pt" }),
      company("c", { name: "Gama", email: "X@y.pt" }),
      company("d", { name: "Delta" }),
      company("e", { name: "Alfa, Lda" }),
    ];
    expect(groupDuplicates(records, new Set())).toEqual([
      {
        ids: ["a", "b", "c", "e"],
        reasons: [
          { kind: "taxId", value: "509999990", ids: ["a", "b"] },
          { kind: "name", value: "alfa", ids: ["a", "e"] },
          { kind: "email", value: "x@y.pt", ids: ["b", "c"] },
        ],
      },
    ]);
  });

  it("os pares «não são duplicados» separam; com todos os pares ignorados, o grupo desaparece", () => {
    const records = [company("a", { email: "x@y.pt" }), company("b", { email: "x@y.pt" }), company("c", { email: "x@y.pt" })];
    // Ignorar só a-b: continuam ligados por c.
    expect(groupDuplicates(records, new Set([pairKey("b", "a")]))[0].ids).toEqual(["a", "b", "c"]);
    expect(groupDuplicates(records, new Set([pairKey("b", "a")]))[0].reasons[0].ids).toEqual(["a", "b", "c"]);
    const all = new Set([pairKey("a", "b"), pairKey("a", "c"), pairKey("b", "c")]);
    expect(groupDuplicates(records, all)).toEqual([]);
    // Ignorar a-c e b-c: fica a-b.
    expect(groupDuplicates(records, new Set([pairKey("a", "c"), pairKey("c", "b")]))).toEqual([{ ids: ["a", "b"], reasons: [{ kind: "email", value: "x@y.pt", ids: ["a", "b"] }] }]);
  });

  it("uma chave partilhada por muitos registos não é sinal de duplicado", () => {
    const many = Array.from({ length: MAX_SHARED + 1 }, (_, i) => company(`c${i}`, { name: `Nome ${i}`, phone: "210000000" }));
    expect(groupDuplicates(many, new Set())).toEqual([]);
    expect(groupDuplicates(many.slice(0, MAX_SHARED), new Set())[0].ids).toHaveLength(MAX_SHARED);
  });
});
