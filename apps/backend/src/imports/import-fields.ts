import { BusinessArea, CompanySource, CompanyStatus, LeadKind, LeadStatus, PreferredChannel } from "@prisma/client";
import { fold } from "../products/catalog/catalog-format";

/**
 * Os campos que a importação de CSV escreve (Fase 9k1): por tipo de registo, a chave, o rótulo, o tipo do valor e os
 * nomes de coluna que o CRM reconhece para sugerir o mapeamento (os do CRM e os da exportação do Bitrix24, em
 * português e em inglês). Os campos personalizados juntam-se como `custom:<id>`.
 */

export type ImportEntity = "companies" | "contacts" | "leads";
export const IMPORT_ENTITIES: readonly ImportEntity[] = ["companies", "contacts", "leads"];

export type ImportValueKind =
  | { type: "text"; max: number }
  | { type: "email" }
  | { type: "boolean" }
  | { type: "date" }
  | { type: "choice"; options: Record<string, string> }
  /** O responsável: email ou nome de um utilizador ativo. */
  | { type: "user" }
  /** A empresa do contacto: NIF ou nome. */
  | { type: "company" };

export interface ImportFieldDef {
  key: string;
  label: string;
  kind: ImportValueKind;
  required?: boolean;
  /** Pode vir de várias colunas, juntas por esta ordem («nome»: com espaço; «observações»: uma linha por coluna). */
  multi?: " " | "\n";
  /** Nomes de coluna reconhecidos (além do rótulo). */
  aliases: string[];
}

export const COMPANY_STATUS_LABELS: Record<CompanyStatus, string> = { ATIVO: "Ativo", POTENCIAL: "Potencial", INATIVO: "Inativo", PERDIDO: "Perdido" };
export const COMPANY_SOURCE_LABELS: Record<CompanySource, string> = {
  SITE: "Site",
  LOJA: "Loja",
  CHAMADA: "Chamada",
  CAMPANHA: "Campanha",
  IMPORTACAO: "Importação",
  RECOMENDACAO: "Recomendação",
  OUTRO: "Outro",
};
export const CHANNEL_LABELS: Record<PreferredChannel, string> = { TELEFONE: "Telefone", EMAIL: "Email", WHATSAPP: "WhatsApp", PRESENCIAL: "Presencial" };
export const AREA_LABELS: Record<BusinessArea, string> = {
  IMPRESSAO: "Impressão",
  SOFTWARE: "Software",
  INFORMATICA: "Informática",
  PAPELARIA: "Papelaria",
  POS: "POS",
  ASSISTENCIA: "Assistência",
  OUTRO: "Outro",
};
export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = { NOVO: "Novo", CONTACTADO: "Contactado", SEM_RESPOSTA: "Sem resposta", CONVERTIDO: "Convertido", PERDIDO: "Perdido" };
export const LEAD_KIND_LABELS: Record<LeadKind, string> = { COMPANY: "Empresa", PERSON: "Pessoa" };

const text = (max: number): ImportValueKind => ({ type: "text", max });
const PHONE_ALIASES = ["telefone", "phone", "telefone de trabalho", "work phone", "telefone fixo"];
const EMAIL_ALIASES = ["email", "e-mail", "e-mail de trabalho", "work e-mail", "work email", "correio eletronico"];
const OWNER_ALIASES = ["responsavel", "responsible", "responsible person", "pessoa responsavel", "comercial", "owner", "assigned"];
const NOTES_ALIASES = ["observacoes", "notas", "comentario", "comentarios", "comment", "comments", "notes"];

export const IMPORT_FIELDS: Record<ImportEntity, ImportFieldDef[]> = {
  companies: [
    { key: "name", label: "Nome comercial", kind: text(200), required: true, multi: " ", aliases: ["nome", "empresa", "nome da empresa", "company", "company name", "name", "titulo", "title"] },
    { key: "legalName", label: "Nome fiscal", kind: text(200), aliases: ["designacao social", "razao social", "nome legal", "legal name"] },
    { key: "taxId", label: "NIF", kind: text(20), aliases: ["nif", "contribuinte", "n contribuinte", "numero de contribuinte", "nipc", "vat", "vat number", "tax id"] },
    { key: "phone", label: "Telefone", kind: text(50), aliases: PHONE_ALIASES },
    { key: "email", label: "Email", kind: { type: "email" }, aliases: EMAIL_ALIASES },
    { key: "website", label: "Site", kind: text(300), aliases: ["website", "site", "site corporativo", "corporate website", "url", "web"] },
    { key: "address", label: "Morada", kind: text(500), aliases: ["morada", "endereco", "address", "rua", "street address"] },
    { key: "postalCode", label: "Código postal", kind: text(20), aliases: ["codigo postal", "cod postal", "cp", "postal code", "zip", "zip code"] },
    { key: "city", label: "Localidade", kind: text(100), aliases: ["localidade", "cidade", "city", "concelho"] },
    { key: "country", label: "País", kind: text(100), aliases: ["pais", "country"] },
    { key: "status", label: "Estado", kind: { type: "choice", options: COMPANY_STATUS_LABELS }, aliases: ["estado", "status"] },
    { key: "source", label: "Origem", kind: { type: "choice", options: COMPANY_SOURCE_LABELS }, aliases: ["origem", "fonte", "source"] },
    { key: "owner", label: "Responsável", kind: { type: "user" }, aliases: OWNER_ALIASES },
    { key: "notes", label: "Observações", kind: text(10000), multi: "\n", aliases: NOTES_ALIASES },
    { key: "isSupplier", label: "Fornecedor", kind: { type: "boolean" }, aliases: ["fornecedor", "e fornecedor", "supplier"] },
  ],
  contacts: [
    { key: "name", label: "Nome", kind: text(200), required: true, multi: " ", aliases: ["nome", "name", "primeiro nome", "first name", "segundo nome", "second name", "middle name", "apelido", "last name", "nome completo", "full name"] },
    { key: "email", label: "Email", kind: { type: "email" }, aliases: EMAIL_ALIASES },
    { key: "phone", label: "Telefone", kind: text(50), aliases: PHONE_ALIASES },
    { key: "mobilePhone", label: "Telemóvel", kind: text(50), aliases: ["telemovel", "mobile", "mobile phone", "celular", "telefone movel"] },
    { key: "jobTitle", label: "Cargo", kind: text(100), aliases: ["cargo", "posicao", "position", "job title", "funcao"] },
    { key: "department", label: "Departamento", kind: text(100), aliases: ["departamento", "department"] },
    { key: "preferredChannel", label: "Canal preferencial", kind: { type: "choice", options: CHANNEL_LABELS }, aliases: ["canal", "canal preferencial", "preferred channel"] },
    { key: "isDecisionMaker", label: "Decisor", kind: { type: "boolean" }, aliases: ["decisor", "decision maker"] },
    { key: "marketingConsent", label: "Consentimento de marketing", kind: { type: "boolean" }, aliases: ["consentimento", "consentimento de marketing", "marketing", "aceita marketing"] },
    { key: "notes", label: "Observações", kind: text(10000), multi: "\n", aliases: NOTES_ALIASES },
    { key: "company", label: "Empresa (NIF ou nome)", kind: { type: "company" }, aliases: ["empresa", "company", "nome da empresa", "company name", "organizacao"] },
    { key: "owner", label: "Responsável", kind: { type: "user" }, aliases: OWNER_ALIASES },
  ],
  leads: [
    { key: "name", label: "Nome", kind: text(200), required: true, multi: " ", aliases: ["nome", "name", "nome do lead", "nome da lead", "lead name", "titulo do lead", "lead title", "primeiro nome", "first name", "apelido", "last name"] },
    { key: "kind", label: "Tipo (empresa ou pessoa)", kind: { type: "choice", options: LEAD_KIND_LABELS }, aliases: ["tipo", "kind", "tipo de lead"] },
    { key: "companyName", label: "Empresa", kind: text(200), aliases: ["empresa", "company", "nome da empresa", "company name"] },
    { key: "taxId", label: "NIF", kind: text(20), aliases: ["nif", "contribuinte", "nipc", "vat", "tax id"] },
    { key: "jobTitle", label: "Cargo", kind: text(100), aliases: ["cargo", "posicao", "position", "job title"] },
    { key: "phone", label: "Telefone", kind: text(50), aliases: [...PHONE_ALIASES, "telemovel", "mobile", "mobile phone"] },
    { key: "email", label: "Email", kind: { type: "email" }, aliases: EMAIL_ALIASES },
    { key: "source", label: "Origem", kind: text(100), aliases: ["origem", "fonte", "source"] },
    { key: "interest", label: "Interesse", kind: { type: "choice", options: AREA_LABELS }, aliases: ["interesse", "interest", "area"] },
    { key: "status", label: "Estado", kind: { type: "choice", options: LEAD_STATUS_LABELS }, aliases: ["estado", "status", "fase", "stage"] },
    { key: "nextActionAt", label: "Próxima ação", kind: { type: "date" }, aliases: ["proxima acao", "next action", "data da proxima acao"] },
    { key: "owner", label: "Responsável", kind: { type: "user" }, aliases: OWNER_ALIASES },
    { key: "notes", label: "Observações", kind: text(10000), multi: "\n", aliases: NOTES_ALIASES },
  ],
};

/** Um campo possível do mapeamento: os de base e os personalizados (`custom:<id>`). */
export interface MappableField {
  key: string;
  label: string;
  required: boolean;
  multi: boolean;
  aliases: string[];
}

const ignorable = (s: string) => fold(s).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

/**
 * O mapeamento sugerido: para cada coluna, o campo cujo rótulo ou nome alternativo é igual ao cabeçalho (sem acentos,
 * maiúsculas nem pontuação), ou nenhum. Um campo de uma só coluna fica com a primeira que lhe corresponde; o nome e as
 * observações aceitam várias.
 */
export function suggestMapping(headers: string[], fields: MappableField[]): Array<string | null> {
  const byName = new Map<string, MappableField>();
  // Os rótulos primeiro (mandam sobre os nomes alternativos de outro campo).
  for (const f of fields) if (!byName.has(ignorable(f.label))) byName.set(ignorable(f.label), f);
  for (const f of fields) for (const a of f.aliases) if (!byName.has(ignorable(a))) byName.set(ignorable(a), f);
  const used = new Set<string>();
  return headers.map((h) => {
    const f = byName.get(ignorable(h));
    if (!f || (used.has(f.key) && !f.multi)) return null;
    used.add(f.key);
    return f.key;
  });
}

/** O código de uma lista a partir do código ou do rótulo (sem acentos nem maiúsculas). */
export function choiceOf(options: Record<string, string>, value: string): string | null {
  const key = ignorable(value);
  for (const [code, label] of Object.entries(options)) if (ignorable(code) === key || ignorable(label) === key) return code;
  return null;
}
