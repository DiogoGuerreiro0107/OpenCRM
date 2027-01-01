import { ServiceAwaiting, WorkItemStatus } from "@prisma/client";

/**
 * Regras puras do atendimento (Fase 10h1, docs/plano-fase-10-modulos-adicionais.md): a marca do pedido no assunto, o
 * assunto e os cabeçalhos da resposta, e o que cada mensagem faz ao estado. Sem base de dados, para se testarem à parte.
 */

export const MAX_REPLY = 20_000;
export const MAX_NOTE = 5_000;
/** Quantos emails da conversa vão nas `References` da resposta (os mais recentes). */
export const MAX_REFERENCES = 20;
export const NO_SUBJECT = "(sem assunto)";

/** O número legível de um pedido: AT-0001. */
export const requestCode = (n: number) => `AT-${String(n).padStart(4, "0")}`;

const TOKEN = /\[AT-(\d{1,9})\]/gi;

/** O número do pedido marcado no assunto (`[AT-0001]`), o primeiro se houver vários; senão null. */
export function tokenNumber(subject: string | null | undefined): number | null {
  const m = new RegExp(TOKEN.source, "i").exec(subject ?? "");
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * O assunto da resposta: `Re: <assunto> [AT-0001]`. Tira as marcas e os «Re:»/«RE:»/«Res:»/«Fwd:» do início que já
 * lá estivessem, para não se acumularem a cada volta da conversa.
 */
export function replySubject(original: string | null | undefined, number: number): string {
  let base = (original ?? "").replace(TOKEN, " ").replace(/\s+/g, " ").trim();
  for (;;) {
    const next = base.replace(/^(re|res|fw|fwd|enc)\s*:\s*/i, "");
    if (next === base) break;
    base = next;
  }
  return `Re: ${base || NO_SUBJECT} [${requestCode(number)}]`;
}

/** Um email da conversa, pela ordem em que chegou ou saiu. */
export interface ThreadEmail {
  messageId: string;
  inbound: boolean;
}

/**
 * Os cabeçalhos da resposta: `In-Reply-To` = o último email do cliente (ou o último da conversa, se não houver nenhum
 * dele); `References` = os emails da conversa, sem repetidos, os últimos `MAX_REFERENCES`, do mais antigo para o mais
 * recente.
 */
export function replyHeaders(thread: ThreadEmail[]): { inReplyTo?: string; references: string[] } {
  const ids = thread.map((e) => e.messageId.trim()).filter((id) => id !== "");
  const unique = ids.filter((id, i) => ids.lastIndexOf(id) === i);
  const lastInbound = [...thread].reverse().find((e) => e.inbound && e.messageId.trim() !== "");
  const inReplyTo = lastInbound?.messageId.trim() ?? unique[unique.length - 1];
  return { ...(inReplyTo ? { inReplyTo } : {}), references: unique.slice(-MAX_REFERENCES) };
}

/** O que uma mensagem do cliente faz: fica à espera de nós, e um pedido resolvido reabre (um fechado não). */
export function afterInbound(status: WorkItemStatus): { awaiting: ServiceAwaiting; status: WorkItemStatus; reopened: boolean } {
  const reopened = status === "DONE";
  return { awaiting: "US", status: reopened ? "IN_PROGRESS" : status, reopened };
}

/** O que uma resposta nossa faz: fica à espera do cliente; «Novo» passa a «Em curso»; «e resolver» resolve. */
export function afterOutbound(status: WorkItemStatus, resolve: boolean): { awaiting: ServiceAwaiting; status: WorkItemStatus } {
  return { awaiting: "CUSTOMER", status: resolve ? "DONE" : status === "PENDING" ? "IN_PROGRESS" : status };
}

/** Só se responde a um pedido que não esteja fechado (o lixo não recebe respostas). */
export const canReply = (status: WorkItemStatus) => status !== "CANCELLED";

/** A pesquisa como número de pedido («AT-12», «at12», «12», «0012»), ou null. */
export function searchNumber(term: string): number | null {
  const m = /^(?:at-?)?0*(\d{1,9})$/i.exec(term.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? n : null;
}

/** Os separadores da caixa. */
export const REQUEST_VIEWS = ["OPEN", "WAITING_US", "WAITING_CUSTOMER", "DONE", "CANCELLED"] as const;
export type RequestView = (typeof REQUEST_VIEWS)[number];

/** O filtro de cada separador: o estado do item de trabalho e, nos em aberto, de quem se está à espera. */
export function viewFilter(view: RequestView): { status: WorkItemStatus[]; awaiting?: ServiceAwaiting } {
  switch (view) {
    case "OPEN":
      return { status: ["PENDING", "IN_PROGRESS"] };
    case "WAITING_US":
      return { status: ["PENDING", "IN_PROGRESS"], awaiting: "US" };
    case "WAITING_CUSTOMER":
      return { status: ["PENDING", "IN_PROGRESS"], awaiting: "CUSTOMER" };
    case "DONE":
      return { status: ["DONE"] };
    case "CANCELLED":
      return { status: ["CANCELLED"] };
  }
}
