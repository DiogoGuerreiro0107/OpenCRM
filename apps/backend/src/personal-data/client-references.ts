/**
 * Registos ligados a um contacto ou a uma lead (Fase 10c2). São do negócio e ficam na anonimização (a ligação passa a
 * apontar para o registo anónimo); a exportação lista-os (id e título) para se reverem à mão os textos livres.
 *
 * Um teste estrutural lê o modelo do Prisma: cada coluna que aponta para `Contact` ou `Lead` está aqui ou em
 * `CLIENT_SPECIAL`. Um módulo novo com ligação a contactos tem de decidir o que lhe acontece.
 */
export interface ClientLink {
  model: string;
  field: string;
  owner: "Contact" | "Lead";
  label: string;
  /** O título na exportação: o primeiro destes campos com valor. */
  titleFields: string[];
  /** A chave da tabela, quando não é `id` (os pedidos de atendimento são `workItemId`). */
  idField?: string;
}

export const CLIENT_LINKS: ClientLink[] = [
  { model: "Deal", field: "contactId", owner: "Contact", label: "Negócios", titleFields: ["title"] },
  { model: "WorkItem", field: "contactId", owner: "Contact", label: "Tarefas e assistências", titleFields: ["title"] },
  { model: "WorkItem", field: "leadId", owner: "Lead", label: "Tarefas e assistências", titleFields: ["title"] },
  { model: "ServiceRequest", field: "leadId", owner: "Lead", label: "Pedidos de atendimento", titleFields: ["customerName", "number"], idField: "workItemId" },
  { model: "SalesOrder", field: "contactId", owner: "Contact", label: "Encomendas", titleFields: ["number"] },
  { model: "Proposal", field: "contactId", owner: "Contact", label: "Propostas", titleFields: ["title"] },
  { model: "Equipment", field: "contactId", owner: "Contact", label: "Equipamentos", titleFields: ["name", "number"] },
  { model: "Contract", field: "contactId", owner: "Contact", label: "Contratos", titleFields: ["title"] },
  { model: "Receivable", field: "contactId", owner: "Contact", label: "Cobranças", titleFields: ["documentNumber"] },
];

/** Tratadas à parte: os emails e as chamadas perdem o conteúdo; as leads do contacto são anonimizadas com ele. */
export const CLIENT_SPECIAL = ["EmailMessage.contactId", "EmailIntake.leadId", "CallRecord.contactId", "Lead.contactId"];

export const linkKey = (l: { model: string; field: string }) => `${l.model}.${l.field}`;

/** O título de um registo ligado. */
export function titleOf(link: ClientLink, row: Record<string, unknown>): string {
  for (const f of link.titleFields) {
    const v = row[f];
    if (v !== null && v !== undefined && v !== "") return String(v);
  }
  return "";
}
