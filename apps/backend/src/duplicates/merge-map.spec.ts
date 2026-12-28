import { Prisma } from "@prisma/client";
import { MERGE_MAP } from "./merge-map";

/**
 * A junção de duplicados (Fase 9k2) tem de conhecer tudo o que aponta para empresas, contactos e leads, e decidir cada
 * coluna. Uma tabela ou coluna nova parte este teste até ser acrescentada ao `MERGE_MAP`.
 */
describe("Mapa da junção de duplicados contra o modelo do Prisma", () => {
  const models = Prisma.dmmf.datamodel.models;

  for (const entity of Object.values(MERGE_MAP)) {
    it(`${entity.model}: todas as chaves estrangeiras que lhe apontam estão na junção`, () => {
      const actual = models
        .flatMap((m) => m.fields.filter((f) => f.kind === "object" && f.type === entity.model && f.relationFromFields?.length).map((f) => `${m.name}.${f.relationFromFields![0]}`))
        .sort();
      expect(entity.refs.map((r) => `${r.table}.${r.column}`).sort()).toEqual(actual);
    });

    it(`${entity.model}: cada coluna escolhe-se ou fica de fora com motivo`, () => {
      const columns = models
        .find((m) => m.name === entity.model)!
        .fields.filter((f) => f.kind !== "object")
        .map((f) => f.name)
        .sort();
      const decided = [...entity.fields.map((f) => f.key), ...Object.keys(entity.skipped)];
      expect(decided.sort()).toEqual(columns);
      expect(new Set(decided).size).toBe(decided.length);
    });
  }

  it("as tabelas polimórficas que a junção trata são as que existem com entityId", () => {
    const polymorphic = models.filter((m) => m.fields.some((f) => f.name === "entityId")).map((m) => m.name).sort();
    expect(polymorphic).toEqual(["AutomationRun", "CustomFieldValue", "ExternalLink", "Notification", "TimelineEvent"]);
  });
});
