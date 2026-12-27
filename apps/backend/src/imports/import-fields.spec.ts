import { choiceOf, COMPANY_STATUS_LABELS, IMPORT_FIELDS, LEAD_KIND_LABELS, MappableField, suggestMapping } from "./import-fields";

const mappable = (entity: keyof typeof IMPORT_FIELDS): MappableField[] =>
  IMPORT_FIELDS[entity].map((f) => ({ key: f.key, label: f.label, required: !!f.required, multi: !!f.multi, aliases: f.aliases }));

describe("Mapeamento sugerido da importação (Fase 9k1)", () => {
  it("reconhece os cabeçalhos do Bitrix24 (empresas) sem acentos, maiúsculas nem pontuação", () => {
    const headers = ["ID", "Nome da empresa", "Telefone de trabalho", "E-mail de trabalho", "Site corporativo", "Responsável", "Comentário", "N.º Contribuinte", "Tipo de empresa"];
    expect(suggestMapping(headers, mappable("companies"))).toEqual([null, "name", "phone", "email", "website", "owner", "notes", "taxId", null]);
  });

  it("junta nome e apelido no nome dos contactos e liga a empresa", () => {
    const headers = ["Nome", "Segundo nome", "Apelido", "Empresa", "Cargo", "Telemóvel", "E-mail"];
    expect(suggestMapping(headers, mappable("contacts"))).toEqual(["name", "name", "name", "company", "jobTitle", "mobilePhone", "email"]);
  });

  it("um campo de uma só coluna fica com a primeira; os personalizados pelo rótulo ou pelo nome", () => {
    const fields = [...mappable("companies"), { key: "custom:1", label: "Setor de atividade", required: false, multi: false, aliases: ["setor"] }];
    expect(suggestMapping(["Email", "E-mail", "setor", "Setor de Atividade"], fields)).toEqual(["email", null, "custom:1", null]);
  });

  it("o rótulo de um campo manda sobre o nome alternativo de outro", () => {
    // «Cidade» é um nome alternativo da localidade, mas o rótulo de um campo personalizado.
    const fields = [...mappable("companies"), { key: "custom:2", label: "Cidade", required: false, multi: false, aliases: [] }];
    expect(suggestMapping(["Nome", "Cidade", "Localidade"], fields)).toEqual(["name", "custom:2", "city"]);
  });

  it("listas pelo código ou pelo rótulo", () => {
    expect(choiceOf(COMPANY_STATUS_LABELS, "ativo")).toBe("ATIVO");
    expect(choiceOf(COMPANY_STATUS_LABELS, " POTENCIAL ")).toBe("POTENCIAL");
    expect(choiceOf(COMPANY_STATUS_LABELS, "Cliente")).toBeNull();
    // Rótulo diferente do código.
    expect(choiceOf(LEAD_KIND_LABELS, "pessoa")).toBe("PERSON");
  });
});
