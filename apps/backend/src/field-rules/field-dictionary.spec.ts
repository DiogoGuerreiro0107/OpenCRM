import * as fs from "node:fs";
import * as path from "node:path";
import { Prisma } from "@prisma/client";
import { CUSTOM_FIELD_ENTITIES, CUSTOM_FIELD_ENTITY_TYPES } from "../custom-fields/entity-registry";
import { ENTITY_OF_MODEL, FIELD_DICTIONARY } from "./field-dictionary";
import { parseRules } from "./field-rules";

/** Tipos de coluna do Prisma que cada tipo de campo aceita. */
const COLUMN_TYPES: Record<string, string[]> = {
  TEXT: ["String"],
  TEXTAREA: ["String"],
  EMAIL: ["String"],
  PHONE: ["String"],
  URL: ["String"],
  NUMBER: ["Int", "Float", "Decimal"],
  CURRENCY: ["Int", "Float", "Decimal"],
  DATE: ["DateTime"],
  DATETIME: ["DateTime"],
};
const STORAGE: Record<string, string> = { Int: "int", Float: "float", Decimal: "decimal" };

const column = (model: string, name: string) => Prisma.dmmf.datamodel.models.find((m) => m.name === model)?.fields.find((f) => f.name === name);

// O DMMF de execução não traz o tipo nativo (@db.Date, @db.Decimal): lê-se do schema.
const SCHEMA = fs.readFileSync(path.resolve(__dirname, "../../prisma/schema.prisma"), "utf8");
function nativeType(model: string, name: string): string {
  const block = new RegExp(`\\nmodel ${model} \\{([\\s\\S]*?)\\n\\}`).exec(SCHEMA)?.[1] ?? "";
  const line = block.split(/\r?\n/).find((l) => l.trim().split(/\s+/)[0] === name) ?? "";
  return /@db\.(\w+(\([^)]*\))?)/.exec(line)?.[1] ?? "";
}

describe("dicionário dos campos (Fase F1)", () => {
  it("cada tipo de registo dos campos personalizados tem campos de base no dicionário", () => {
    expect(Object.keys(FIELD_DICTIONARY).sort()).toEqual([...CUSTOM_FIELD_ENTITY_TYPES].sort());
    for (const type of CUSTOM_FIELD_ENTITY_TYPES) expect(FIELD_DICTIONARY[type].length).toBeGreaterThan(0);
    expect(Object.keys(CUSTOM_FIELD_ENTITIES).length).toBe(CUSTOM_FIELD_ENTITY_TYPES.length);
  });

  it("cada campo existe no modelo do Prisma, com uma coluna escalar compatível", () => {
    const problems: string[] = [];
    for (const [type, list] of Object.entries(FIELD_DICTIONARY)) {
      for (const f of list) {
        const col = column(f.model, f.column);
        if (!col) {
          problems.push(`${type}.${f.key}: ${f.model}.${f.column} não existe`);
          continue;
        }
        if (col.kind !== "scalar" || !COLUMN_TYPES[f.kind]?.includes(col.type)) problems.push(`${type}.${f.key}: ${col.type} não serve para ${f.kind}`);
        if ((f.kind === "NUMBER" || f.kind === "CURRENCY") && f.storage !== STORAGE[col.type]) problems.push(`${type}.${f.key}: guarda-se como ${STORAGE[col.type]}, não ${f.storage}`);
        // Data sem hora só em colunas @db.Date; data e hora nas outras.
        const native = nativeType(f.model, f.column);
        const dateOnly = native === "Date";
        if (f.kind === "DATE" && !dateOnly) problems.push(`${type}.${f.key}: DATE numa coluna com hora`);
        if (f.kind === "DATETIME" && dateOnly) problems.push(`${type}.${f.key}: DATETIME numa coluna só de data`);
        const scale = /^Decimal\(\d+,\s*(\d+)\)$/.exec(native)?.[1];
        if (col.type === "Decimal" && f.scale !== Number(scale)) problems.push(`${type}.${f.key}: casas decimais ${f.scale} ≠ ${scale}`);
        // Obrigatório de base ⇔ coluna de texto/data obrigatória (os números obrigatórios têm valor por omissão).
        if (col.type !== "Int" && col.type !== "Float" && col.type !== "Decimal" && Boolean(f.baseRequired) !== col.isRequired) {
          problems.push(`${type}.${f.key}: obrigatório de base ${Boolean(f.baseRequired)}, coluna ${col.isRequired ? "obrigatória" : "opcional"}`);
        }
        const foreignKeys = Prisma.dmmf.datamodel.models.find((m) => m.name === f.model)!.fields.flatMap((x) => x.relationFromFields ?? []);
        if (col.isId || col.isUpdatedAt || ["number", "searchText", "createdAt"].includes(f.column) || foreignKeys.includes(f.column)) {
          problems.push(`${type}.${f.key}: coluna de sistema`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("chaves únicas por tipo de registo, e cada modelo pertence a um só tipo de registo", () => {
    for (const [type, list] of Object.entries(FIELD_DICTIONARY)) {
      const keys = list.map((f) => f.key);
      expect({ type, keys: new Set(keys).size }).toEqual({ type, keys: keys.length });
      for (const f of list) expect(ENTITY_OF_MODEL[f.model]).toBe(type);
    }
  });

  it("as regras de cada campo validam-se pelo tipo (ex.: as casas decimais da coluna)", () => {
    const fee = FIELD_DICTIONARY.CONTRACT.find((f) => f.key === "fee")!;
    expect(() => parseRules(fee, { decimals: 3 })).toThrow();
    expect(parseRules(fee, { decimals: 2 })).toEqual({ decimals: 2 });
    const name = FIELD_DICTIONARY.COMPANY.find((f) => f.key === "name")!;
    expect(() => parseRules(name, { default: "x" })).toThrow();
  });

  it("as referências das fórmulas são fixas, únicas e sem acentos (mudá-las parte as fórmulas gravadas)", () => {
    const refs = Object.fromEntries(Object.entries(FIELD_DICTIONARY).map(([type, list]) => [type, list.map((f) => f.ref)]));
    expect(refs).toEqual({
      COMPANY: ["nome", "nome_fiscal", "nif", "telefone", "email", "website", "morada", "codigo_postal", "localidade", "pais", "observacoes"],
      CONTACT: ["nome", "cargo", "departamento", "telefone", "telemovel", "email", "observacoes"],
      LEAD: ["nome", "empresa", "nif", "cargo", "telefone", "email", "proxima_acao", "observacoes"],
      DEAL: ["titulo", "valor", "margem_estimada", "motivo_da_perda"],
      WORK_ITEM: [
        "titulo",
        "descricao",
        "resultado",
        "prazo",
        "marcado_inicio",
        "marcado_fim",
        "assistencia_marca",
        "assistencia_modelo",
        "assistencia_numero_serie",
        "assistencia_problema",
        "assistencia_diagnostico",
        "assistencia_resolucao",
      ],
      PRODUCT: ["sku", "codigo_de_barras", "nome", "descricao", "preco_de_venda", "stock_minimo"],
      ORDER: ["referencia_do_cliente", "morada_de_entrega", "observacoes"],
      PROPOSAL: ["titulo", "referencia_externa", "valida_ate", "observacoes"],
      EQUIPMENT: ["nome", "marca", "modelo", "numero_serie", "localizacao", "data_de_compra", "garantia_ate", "observacoes"],
      CONTRACT: ["titulo", "mensalidade", "paginas_preto", "paginas_cores", "preco_pagina_preto", "preco_pagina_cores", "inicio", "fim", "observacoes"],
      RECEIVABLE: ["observacoes"],
      CUSTOMER_RETURN: ["motivo", "observacoes"],
      SUPPLIER_RETURN: ["motivo", "rma", "observacoes", "documento_do_fornecedor"],
      LEAVE_REQUEST: ["observacoes", "nota_da_decisao"],
      TIMECLOCK_CORRECTION: ["motivo", "nota_da_decisao"],
      CHAT_CHANNEL: ["nome", "descricao"],
    });
    for (const list of Object.values(refs)) {
      expect(new Set(list).size).toBe(list.length);
      for (const ref of list) expect(ref).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });
});
