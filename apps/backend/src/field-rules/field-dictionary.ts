import { Prisma } from "@prisma/client";
import { CustomFieldEntityType } from "../custom-fields/entity-registry";
import { FieldShape } from "./field-rules";

/**
 * Dicionário dos campos de base configuráveis (Fase F1, docs/plano-fase-f-campos-formulas.md).
 *
 * Cada tipo de registo dos campos personalizados (entity-registry.ts) diz aqui que colunas suas aceitam regras. Um
 * módulo novo junta a sua lista: os testes estruturais (field-dictionary.spec.ts e o e2e field-rules) falham se
 * faltar um tipo de registo ou se uma coluna não existir no Prisma com um tipo compatível.
 *
 * Ficam de fora: ids e números sequenciais, estados, ligações, listas fixas, totais calculados e datas de sistema.
 */
export interface BaseField extends FieldShape {
  /** Chave estável (a coluna; noutro modelo, `modelo.coluna`). */
  key: string;
  model: Prisma.ModelName;
  column: string;
  /**
   * Referência nas fórmulas (Fase F2a): `{nif}`. Portuguesa e estável (o rótulo em minúsculas, sem acentos, com _),
   * fixada no teste do dicionário: mudar um rótulo não pode mudar a referência das fórmulas gravadas.
   */
  ref: string;
}

type Spec = Omit<BaseField, "model" | "key" | "ref"> & { key?: string; ref?: string };

/** O rótulo como referência das fórmulas: «Código postal» → `codigo_postal`. */
export function refOf(label: string): string {
  return label
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

const fields = (model: Prisma.ModelName, specs: Spec[], prefix = ""): BaseField[] =>
  specs.map((s) => ({ ...s, model, key: s.key ?? `${prefix}${s.column}`, ref: s.ref ?? refOf(s.label) }));

const text = (column: string, label: string, extra: Partial<Spec> = {}): Spec => ({ column, label, kind: "TEXT", ...extra });
const long = (column: string, label: string, extra: Partial<Spec> = {}): Spec => ({ column, label, kind: "TEXTAREA", ...extra });
const email = (column: string, label = "Email"): Spec => ({ column, label, kind: "EMAIL" });
const phone = (column: string, label = "Telefone"): Spec => ({ column, label, kind: "PHONE" });
const money = (column: string, label: string, storage: "float" | "decimal", scale?: number): Spec => ({ column, label, kind: "CURRENCY", storage, scale });
const number = (column: string, label: string, storage: "int" | "float" | "decimal", scale?: number): Spec => ({ column, label, kind: "NUMBER", storage, scale });
const date = (column: string, label: string, extra: Partial<Spec> = {}): Spec => ({ column, label, kind: "DATE", ...extra });
const datetime = (column: string, label: string): Spec => ({ column, label, kind: "DATETIME" });
const required = { baseRequired: true };

export const FIELD_DICTIONARY: Record<CustomFieldEntityType, BaseField[]> = {
  COMPANY: fields("Company", [
    text("name", "Nome", required),
    text("legalName", "Nome fiscal"),
    text("taxId", "NIF"),
    phone("phone"),
    email("email"),
    { column: "website", label: "Website", kind: "URL" },
    text("address", "Morada"),
    text("postalCode", "Código postal"),
    text("city", "Localidade"),
    text("country", "País"),
    long("notes", "Observações"),
  ]),
  CONTACT: fields("Contact", [
    text("name", "Nome", required),
    text("jobTitle", "Cargo"),
    text("department", "Departamento"),
    phone("phone"),
    phone("mobilePhone", "Telemóvel"),
    email("email"),
    long("notes", "Observações"),
  ]),
  LEAD: fields("Lead", [
    text("name", "Nome", required),
    text("companyName", "Empresa"),
    text("taxId", "NIF"),
    text("jobTitle", "Cargo"),
    phone("phone"),
    email("email"),
    datetime("nextActionAt", "Próxima ação"),
    long("notes", "Observações"),
  ]),
  DEAL: fields("Deal", [
    text("title", "Título", required),
    money("value", "Valor", "float"),
    money("estimatedMargin", "Margem estimada", "float"),
    long("lossReason", "Motivo da perda"),
  ]),
  WORK_ITEM: [
    ...fields("WorkItem", [
      text("title", "Título", required),
      long("description", "Descrição"),
      long("result", "Resultado"),
      datetime("dueDate", "Prazo"),
      { ...datetime("scheduledStart", "Marcado para (início)"), ref: "marcado_inicio" },
      { ...datetime("scheduledEnd", "Marcado para (fim)"), ref: "marcado_fim" },
    ]),
    ...fields(
      "ServiceCase",
      [
        text("brand", "Assistência: marca"),
        text("model", "Assistência: modelo"),
        text("serialNumber", "Assistência: n.º de série", { ref: "assistencia_numero_serie" }),
        long("reportedProblem", "Assistência: problema", required),
        long("diagnosis", "Assistência: diagnóstico"),
        long("resolution", "Assistência: resolução"),
      ],
      "serviceCase.",
    ),
  ],
  PRODUCT: fields("Product", [
    text("sku", "Referência (SKU)", { ...required, ref: "sku" }),
    text("barcode", "Código de barras"),
    text("name", "Nome", required),
    long("description", "Descrição"),
    money("salePrice", "Preço de venda", "decimal", 2),
    number("minStock", "Stock mínimo", "decimal", 2),
  ]),
  ORDER: fields("SalesOrder", [
    text("customerReference", "Referência do cliente"),
    long("deliveryAddress", "Morada de entrega"),
    long("notes", "Observações"),
  ]),
  PROPOSAL: fields("Proposal", [
    text("title", "Título", required),
    text("externalReference", "Referência externa"),
    date("validUntil", "Válida até"),
    long("notes", "Observações"),
  ]),
  EQUIPMENT: fields("Equipment", [
    text("name", "Nome"),
    text("brand", "Marca"),
    text("model", "Modelo"),
    text("serialNumber", "N.º de série", { ref: "numero_serie" }),
    text("location", "Localização"),
    date("purchaseDate", "Data de compra"),
    date("warrantyUntil", "Garantia até"),
    long("notes", "Observações"),
  ]),
  CONTRACT: fields("Contract", [
    text("title", "Título", required),
    money("fee", "Mensalidade", "decimal", 2),
    { ...number("includedMono", "Páginas incluídas a preto", "int"), ref: "paginas_preto" },
    { ...number("includedColor", "Páginas incluídas a cores", "int"), ref: "paginas_cores" },
    { ...money("priceMono", "Preço por página a mais, preto", "decimal", 5), ref: "preco_pagina_preto" },
    { ...money("priceColor", "Preço por página a mais, cores", "decimal", 5), ref: "preco_pagina_cores" },
    date("startDate", "Início", required),
    date("endDate", "Fim"),
    long("notes", "Observações"),
  ]),
  // Cobranças (Fase 9g): só o que se escreve no CRM no documento; os dados dele vêm do programa de faturação. O
  // registo da cobrança (contactos e promessas) é um histórico, como as notas da timeline: fica de fora.
  RECEIVABLE: fields("Receivable", [long("notes", "Observações")]),
  // Devoluções de clientes (Fase 9j1): o que se escreve; as linhas e as quantidades vêm da encomenda.
  CUSTOMER_RETURN: fields("CustomerReturn", [long("reason", "Motivo", required), long("notes", "Observações")]),
  // Devoluções ao fornecedor (Fase 9j2): o que se escreve; as linhas e o fornecedor ficam fora.
  SUPPLIER_RETURN: fields("SupplierReturn", [
    long("reason", "Motivo", required),
    text("rmaNumber", "N.º RMA", { ref: "rma" }),
    long("notes", "Observações"),
    text("supplierDocument", "Documento do fornecedor"),
  ]),
  // Pedidos de férias e ausências (Fase 10d1): o que se escreve; as datas e os dias calculam-se.
  LEAVE_REQUEST: fields("LeaveRequest", [long("note", "Observações"), long("decisionNote", "Nota da decisão")]),
  // Correções do ponto (Fase 10e1): o que se escreve; o tipo e a hora validam-se contra a sequência dos registos.
  TIMECLOCK_CORRECTION: fields("TimeClockCorrection", [long("reason", "Motivo", required), long("decisionNote", "Nota da decisão")]),
  // Canais do chat (Fase 10f1): o nome e a descrição. As mensagens ficam de fora: são texto livre de quem escreve (uma
  // regra como as iniciais maiúsculas mudaria o que alguém disse).
  // O nome é obrigatório ao gravar um canal (a coluna é opcional por causa das diretas, que não o têm).
  CHAT_CHANNEL: fields("ChatChannel", [text("name", "Nome"), long("description", "Descrição")]),
};

/** Tipo de registo de cada modelo do dicionário (para o middleware). */
export const ENTITY_OF_MODEL: Partial<Record<Prisma.ModelName, CustomFieldEntityType>> = Object.fromEntries(
  Object.entries(FIELD_DICTIONARY).flatMap(([entity, list]) => list.map((f) => [f.model, entity])),
);

export function baseField(entityType: CustomFieldEntityType, key: string): BaseField | undefined {
  return FIELD_DICTIONARY[entityType].find((f) => f.key === key);
}

/** As referências de todos os campos de base de um tipo de registo (para os nomes dos personalizados não colidirem). */
export function baseRefs(entityType: CustomFieldEntityType): Set<string> {
  return new Set(FIELD_DICTIONARY[entityType].map((f) => f.ref));
}

/** Os campos de base que a fórmula de um campo de base pode ler: os da mesma tabela (Fase F2a). */
export function sameModelFields(entityType: CustomFieldEntityType, model: Prisma.ModelName): BaseField[] {
  return FIELD_DICTIONARY[entityType].filter((f) => f.model === model);
}
