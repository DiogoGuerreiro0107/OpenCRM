import { Prisma } from "@prisma/client";
import { CLIENT_LINKS, CLIENT_SPECIAL, linkKey, titleOf } from "./client-references";

const models = Prisma.dmmf.datamodel.models;

describe("ligações dos contactos e das leads (Fase 10c2)", () => {
  it("cada coluna que aponta para Contact ou Lead está declarada (ligada ou tratada à parte), e só essas", () => {
    const inSchema = models.flatMap((m) =>
      m.fields.filter((f) => (f.type === "Contact" || f.type === "Lead") && f.relationFromFields?.length).map((f) => ({ key: `${m.name}.${f.relationFromFields![0]}`, owner: f.type })),
    );
    const declared = [...CLIENT_LINKS.map(linkKey), ...CLIENT_SPECIAL];
    expect(new Set(declared).size).toBe(declared.length);
    expect([...declared].sort()).toEqual(inSchema.map((x) => x.key).sort());
    // O dono declarado é o tipo para onde a coluna aponta.
    for (const link of CLIENT_LINKS) expect({ link: linkKey(link), owner: inSchema.find((x) => x.key === linkKey(link))!.owner }).toEqual({ link: linkKey(link), owner: link.owner });
  });

  it("os campos do título e a chave existem no modelo", () => {
    for (const link of CLIENT_LINKS) {
      const fields = models.find((m) => m.name === link.model)!.fields.map((f) => f.name);
      for (const f of [...link.titleFields, link.idField ?? "id"]) expect({ link: linkKey(link), f, ok: fields.includes(f) }).toEqual({ link: linkKey(link), f, ok: true });
    }
  });

  it("o título é o primeiro campo com valor", () => {
    const equipment = CLIENT_LINKS.find((l) => l.model === "Equipment")!;
    expect(titleOf(equipment, { name: "Multifunções", number: 7 })).toBe("Multifunções");
    expect(titleOf(equipment, { name: null, number: 7 })).toBe("7");
    expect(titleOf(equipment, { name: "", number: 7 })).toBe("7");
    expect(titleOf(equipment, {})).toBe("");
  });
});
