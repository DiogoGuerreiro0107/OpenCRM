import { WORK_ITEM_COLORS } from "../work-item-types/system-types";

/**
 * Regras puras da fila do atendimento (Fase 10h3, docs/plano-fase-10-modulos-adicionais.md): como se atribuem os
 * pedidos novos, quem a rotativa escolhe e as etiquetas de um pedido. Sem base de dados, para se testarem à parte.
 */

/** «Atribuição dos pedidos novos» (definição do atendimento). */
export const ASSIGNMENT_MODES = ["RECEIVER", "ROUND_ROBIN", "QUEUE"] as const;
export type AssignmentMode = (typeof ASSIGNMENT_MODES)[number];

/** O modo guardado, ou o por omissão («a quem os recebe», como no 10h2). */
export function assignmentMode(raw: unknown): AssignmentMode {
  return ASSIGNMENT_MODES.includes(raw as AssignmentMode) ? (raw as AssignmentMode) : "RECEIVER";
}

/** Alguém da equipa, para a rotativa. */
export interface AgentCandidate {
  userId: string;
  name: string;
  /** Quando a rotativa lhe deu o último pedido (vazio: nunca). */
  lastAssignedAt: Date | null;
}

const byName = new Intl.Collator("pt", { sensitivity: "base" });

/**
 * Quem recebe o pedido seguinte na rotativa: de quem está disponível, quem está há mais tempo sem receber (quem nunca
 * recebeu primeiro), depois pelo nome e pelo id (para ser sempre o mesmo). Ninguém disponível: null.
 */
export function pickAgent(candidates: readonly AgentCandidate[], unavailable: ReadonlySet<string>): string | null {
  const available = candidates.filter((c) => !unavailable.has(c.userId));
  if (available.length === 0) return null;
  const sorted = [...available].sort((a, b) => {
    const at = a.lastAssignedAt?.getTime() ?? -Infinity;
    const bt = b.lastAssignedAt?.getTime() ?? -Infinity;
    if (at !== bt) return at < bt ? -1 : 1;
    return byName.compare(a.name, b.name) || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0);
  });
  return sorted[0].userId;
}

/** Quantas etiquetas um pedido pode ter. */
export const MAX_REQUEST_TAGS = 10;

/** As cores das etiquetas: as dos tipos de tarefa (o frontend já as sabe desenhar). */
export const TAG_COLORS = WORK_ITEM_COLORS;

/**
 * As etiquetas de um pedido depois de as mudar: as pedidas, sem repetidas. Só as ativas se acrescentam; uma desativada
 * que o pedido já tem pode ficar. Devolve a lista ou o erro.
 */
export function nextTags(current: readonly string[], requested: readonly string[], active: ReadonlySet<string>, existing: ReadonlySet<string>): { tags: string[] } | { error: string } {
  const tags = [...new Set(requested)];
  if (tags.length > MAX_REQUEST_TAGS) return { error: `No máximo ${MAX_REQUEST_TAGS} etiquetas por pedido` };
  if (tags.some((id) => !existing.has(id))) return { error: "Etiqueta não encontrada" };
  const had = new Set(current);
  if (tags.some((id) => !had.has(id) && !active.has(id))) return { error: "Essa etiqueta está desativada" };
  return { tags };
}
