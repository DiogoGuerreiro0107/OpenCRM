import { Prisma } from "@prisma/client";
import { USER_REFERENCES, refKey, referenceWhere } from "./user-references";

/** As colunas com relação a `User` no modelo do Prisma (`Deal.ownerId`, ...). */
function relationColumns(): string[] {
  return Prisma.dmmf.datamodel.models.flatMap((m) =>
    m.fields.filter((f) => f.kind === "object" && f.type === "User" && f.relationFromFields?.length).flatMap((f) => f.relationFromFields!.map((c) => `${m.name}.${c}`)),
  );
}

describe("Referências a utilizadores (Fase 10c1)", () => {
  it("cada coluna com relação a User tem um tratamento declarado", () => {
    const declared = USER_REFERENCES.map(refKey);
    expect(relationColumns().filter((c) => !declared.includes(c))).toEqual([]);
  });

  it("cada referência declarada existe no modelo, sem repetidas", () => {
    const fields = new Set(Prisma.dmmf.datamodel.models.flatMap((m) => m.fields.map((f) => `${m.name}.${f.name}`)));
    const declared = USER_REFERENCES.map(refKey);
    expect(declared.filter((k) => !fields.has(k))).toEqual([]);
    expect(declared.filter((k, i) => declared.indexOf(k) !== i)).toEqual([]);
  });

  it("as de responsável têm nome e título; as outras não passam na saída", () => {
    for (const r of USER_REFERENCES) {
      if (r.kind === "OWNER") expect([refKey(r), !!r.label, !!r.subject, !!r.titleField]).toEqual([refKey(r), true, true, true]);
      else expect([refKey(r), r.open, r.label, r.subject]).toEqual([refKey(r), undefined, undefined, undefined]);
    }
  });

  it("o filtro junta o «em curso» só quando pedido", () => {
    const lead = USER_REFERENCES.find((r) => refKey(r) === "Lead.responsavelId")!;
    expect(referenceWhere(lead, "u1", false)).toEqual({ responsavelId: "u1" });
    expect(referenceWhere(lead, "u1", true)).toEqual({ responsavelId: "u1", status: { in: ["NOVO", "CONTACTADO", "SEM_RESPOSTA"] } });
    const contract = USER_REFERENCES.find((r) => refKey(r) === "Contract.assigneeId")!;
    const where = referenceWhere(contract, "u1", true) as { OR: Array<{ endDate: unknown }> };
    expect(where.OR[0]).toEqual({ endDate: null });
    const gte = (where.OR[1].endDate as { gte: Date }).gte;
    expect([gte.getUTCHours(), gte.getUTCMinutes()]).toEqual([0, 0]);
  });
});
