import { AREA_LABELS, CHANNEL_LABELS, COMPANY_SOURCE_LABELS, COMPANY_STATUS_LABELS, LEAD_KIND_LABELS, LEAD_STATUS_LABELS } from "../imports/import-fields";
import type { DuplicateType } from "./duplicate-keys";

/**
 * O mapa da junção de duplicados (Fase 9k2): o que aponta para cada tipo de registo e os campos que se escolhem. O
 * teste `merge-map.spec.ts` compara-o com o modelo do Prisma: uma tabela ou coluna nova parte-o até ser decidida aqui.
 */
export type MergeModel = "Company" | "Contact" | "Lead";

export interface ForeignRef {
  /** Tabela e coluna (o nome do modelo e do campo; o schema não usa @map). */
  table: string;
  column: string;
  /** Para as contagens: «3 contactos». */
  one: string;
  many: string;
  /** Recurso do tempo real a avisar quando alguma linha passa. */
  resource?: string;
  /**
   * Não passa para o que fica: é do próprio registo e apaga-se com os que desaparecem (Fase 10g1: a posição no mapa,
   * uma por empresa; a do que fica segue a morada escolhida, e a fila volta a localizá-la se mudar).
   */
  notMoved?: boolean;
}

export interface MergeField {
  key: string;
  label: string;
  /** text (vazio = null ou ""), bool, enum (com os rótulos), user, company, contact, priceList, date. */
  kind: "text" | "bool" | "enum" | "user" | "company" | "contact" | "priceList" | "date";
  options?: Record<string, string>;
}

export interface MergeEntity {
  model: MergeModel;
  /** O entityType da timeline, dos campos personalizados e das execuções das automações. */
  entityType: "COMPANY" | "CONTACT" | "LEAD";
  /** O entityType das ligações externas (minúsculas). */
  linkType: "company" | "contact" | "lead";
  area: "companies" | "contacts" | "leads";
  noun: string;
  refs: ForeignRef[];
  fields: MergeField[];
  /** Colunas que não se escolhem, com o motivo (o teste exige que todas estejam num lado ou no outro). */
  skipped: Record<string, string>;
}

const COMMON_SKIPPED = {
  id: "o id do registo que fica",
  searchText: "calculada por trigger",
  createdAt: "a do registo que fica",
  updatedAt: "automática",
};

export const MERGE_MAP: Record<DuplicateType, MergeEntity> = {
  companies: {
    model: "Company",
    entityType: "COMPANY",
    linkType: "company",
    area: "companies",
    noun: "empresa",
    refs: [
      { table: "Contact", column: "companyId", one: "contacto", many: "contactos", resource: "contacts" },
      { table: "Deal", column: "companyId", one: "negócio", many: "negócios", resource: "deals" },
      { table: "WorkItem", column: "companyId", one: "tarefa", many: "tarefas", resource: "tasks" },
      { table: "EmailMessage", column: "companyId", one: "email", many: "emails", resource: "email" },
      { table: "CallRecord", column: "companyId", one: "chamada", many: "chamadas", resource: "zadarma" },
      { table: "Lead", column: "companyId", one: "lead", many: "leads", resource: "leads" },
      { table: "ProductSupplier", column: "companyId", one: "produto do fornecedor", many: "produtos do fornecedor", resource: "products" },
      { table: "SalesOrder", column: "companyId", one: "encomenda", many: "encomendas", resource: "orders" },
      { table: "PurchaseOrder", column: "supplierId", one: "compra", many: "compras", resource: "purchase-orders" },
      { table: "Proposal", column: "companyId", one: "proposta", many: "propostas", resource: "proposals" },
      { table: "Equipment", column: "companyId", one: "equipamento", many: "equipamentos", resource: "equipment" },
      { table: "Contract", column: "companyId", one: "contrato", many: "contratos", resource: "contracts" },
      { table: "Receivable", column: "companyId", one: "cobrança", many: "cobranças", resource: "receivables" },
      { table: "SupplierReturn", column: "supplierId", one: "devolução ao fornecedor", many: "devoluções ao fornecedor", resource: "supplier-returns" },
      // Fase 10f2: sem recurso de tempo real (o do chat só vai para os membros de cada conversa).
      { table: "ChatChannel", column: "companyId", one: "canal do chat", many: "canais do chat" },
      // Fase 10g1: a posição no mapa não passa (o que fica guarda a sua).
      { table: "MapLocation", column: "companyId", one: "posição no mapa", many: "posições no mapa", notMoved: true },
    ],
    fields: [
      { key: "name", label: "Nome comercial", kind: "text" },
      { key: "legalName", label: "Nome fiscal", kind: "text" },
      { key: "taxId", label: "NIF", kind: "text" },
      { key: "phone", label: "Telefone", kind: "text" },
      { key: "email", label: "Email", kind: "text" },
      { key: "website", label: "Site", kind: "text" },
      { key: "address", label: "Morada", kind: "text" },
      { key: "postalCode", label: "Código postal", kind: "text" },
      { key: "city", label: "Localidade", kind: "text" },
      { key: "country", label: "País", kind: "text" },
      { key: "status", label: "Estado", kind: "enum", options: COMPANY_STATUS_LABELS },
      { key: "source", label: "Origem", kind: "enum", options: COMPANY_SOURCE_LABELS },
      { key: "ownerId", label: "Responsável", kind: "user" },
      { key: "priceListId", label: "Lista de preços", kind: "priceList" },
      { key: "isSupplier", label: "Fornecedor", kind: "bool" },
      { key: "notes", label: "Observações", kind: "text" },
    ],
    skipped: { ...COMMON_SKIPPED },
  },
  contacts: {
    model: "Contact",
    entityType: "CONTACT",
    linkType: "contact",
    area: "contacts",
    noun: "contacto",
    refs: [
      { table: "Deal", column: "contactId", one: "negócio", many: "negócios", resource: "deals" },
      { table: "WorkItem", column: "contactId", one: "tarefa", many: "tarefas", resource: "tasks" },
      { table: "EmailMessage", column: "contactId", one: "email", many: "emails", resource: "email" },
      { table: "CallRecord", column: "contactId", one: "chamada", many: "chamadas", resource: "zadarma" },
      { table: "Lead", column: "contactId", one: "lead", many: "leads", resource: "leads" },
      { table: "SalesOrder", column: "contactId", one: "encomenda", many: "encomendas", resource: "orders" },
      { table: "Proposal", column: "contactId", one: "proposta", many: "propostas", resource: "proposals" },
      { table: "Equipment", column: "contactId", one: "equipamento", many: "equipamentos", resource: "equipment" },
      { table: "Contract", column: "contactId", one: "contrato", many: "contratos", resource: "contracts" },
      { table: "Receivable", column: "contactId", one: "cobrança", many: "cobranças", resource: "receivables" },
    ],
    fields: [
      { key: "name", label: "Nome", kind: "text" },
      { key: "companyId", label: "Empresa", kind: "company" },
      { key: "email", label: "Email", kind: "text" },
      { key: "phone", label: "Telefone", kind: "text" },
      { key: "mobilePhone", label: "Telemóvel", kind: "text" },
      { key: "jobTitle", label: "Cargo", kind: "text" },
      { key: "department", label: "Departamento", kind: "text" },
      { key: "preferredChannel", label: "Canal preferencial", kind: "enum", options: CHANNEL_LABELS },
      { key: "isDecisionMaker", label: "Decisor", kind: "bool" },
      { key: "marketingConsent", label: "Consentimento de marketing", kind: "bool" },
      { key: "ownerId", label: "Responsável", kind: "user" },
      { key: "notes", label: "Observações", kind: "text" },
    ],
    skipped: { ...COMMON_SKIPPED, anonymizedAt: "os anonimizados não se juntam (fica sempre vazia)" },
  },
  leads: {
    model: "Lead",
    entityType: "LEAD",
    linkType: "lead",
    area: "leads",
    noun: "lead",
    refs: [
      { table: "WorkItem", column: "leadId", one: "tarefa", many: "tarefas", resource: "tasks" },
      { table: "EmailIntake", column: "leadId", one: "entrada por email", many: "entradas por email", resource: "email" },
      { table: "ServiceRequest", column: "leadId", one: "pedido de atendimento", many: "pedidos de atendimento", resource: "service-requests" },
    ],
    fields: [
      { key: "name", label: "Nome", kind: "text" },
      { key: "kind", label: "Tipo", kind: "enum", options: LEAD_KIND_LABELS },
      { key: "companyName", label: "Empresa", kind: "text" },
      { key: "taxId", label: "NIF", kind: "text" },
      { key: "jobTitle", label: "Cargo", kind: "text" },
      { key: "phone", label: "Telefone", kind: "text" },
      { key: "email", label: "Email", kind: "text" },
      { key: "source", label: "Origem", kind: "text" },
      { key: "interest", label: "Interesse", kind: "enum", options: AREA_LABELS },
      { key: "status", label: "Estado", kind: "enum", options: LEAD_STATUS_LABELS },
      { key: "responsavelId", label: "Responsável", kind: "user" },
      { key: "nextActionAt", label: "Próxima ação", kind: "date" },
      { key: "companyId", label: "Empresa ligada", kind: "company" },
      { key: "contactId", label: "Contacto ligado", kind: "contact" },
      { key: "notes", label: "Observações", kind: "text" },
    ],
    skipped: {
      ...COMMON_SKIPPED,
      nextActionSort: "calculada por trigger",
      convertedDealId: "as leads convertidas não se juntam (fica sempre vazia)",
      anonymizedAt: "as anonimizadas não se juntam (fica sempre vazia)",
    },
  },
};

/** Os campos que juntam os valores de todos os registos em vez de escolher um (por omissão). */
export const JOINED_FIELDS = new Set(["notes"]);
