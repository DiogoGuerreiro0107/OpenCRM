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

/** Os separadores da caixa («Por atribuir» e «Em atraso»: Fase 10h3). */
export const REQUEST_VIEWS = ["OPEN", "WAITING_US", "WAITING_CUSTOMER", "QUEUED", "OVERDUE", "DONE", "CANCELLED"] as const;
export type RequestView = (typeof REQUEST_VIEWS)[number];

/**
 * O filtro de cada separador: o estado do item de trabalho e, nos em aberto, de quem se está à espera, se está por
 * atribuir, ou se tem algum prazo falhado.
 */
export function viewFilter(view: RequestView): { status: WorkItemStatus[]; awaiting?: ServiceAwaiting; queued?: true; overdue?: true } {
  switch (view) {
    case "OPEN":
      return { status: ["PENDING", "IN_PROGRESS"] };
    case "QUEUED":
      return { status: ["PENDING", "IN_PROGRESS"], queued: true };
    case "OVERDUE":
      return { status: ["PENDING", "IN_PROGRESS"], overdue: true };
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

// ---------------------------------------------------------------- Fase 10h2: outros canais

/** As mensagens com texto (WhatsApp, formulário, à mão) e o título que delas se tira. */
export const MAX_MESSAGE = 20_000;
export const MAX_TITLE = 200;
/** Uma mensagem de WhatsApp reabre o pedido resolvido do mesmo número até este número de dias; depois, abre outro. */
export const WHATSAPP_REOPEN_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Os canais que se podem escolher ao registar um pedido à mão. */
export const MANUAL_CHANNELS = ["PHONE", "COUNTER"] as const;
export type ManualChannel = (typeof MANUAL_CHANNELS)[number];

/**
 * O telefone limpo, para guardar e comparar: só os dígitos, com `+` quando vem com o indicativo (`+`, `00`, o formato do
 * WhatsApp `351912345678@c.us`, ou mais de 9 dígitos). Null se não parecer um número (menos de 3 ou mais de 20 dígitos).
 */
export function cleanPhone(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  const at = text.indexOf("@");
  // Um id do WhatsApp pode trazer o dispositivo antes do @ (351912345678:12@s.whatsapp.net): não faz parte do número.
  const local = at >= 0 ? text.slice(0, at).replace(/:\d+$/, "") : text;
  let digits = local.replace(/\D/g, "");
  const international = local.startsWith("+") || local.startsWith("00") || at >= 0 || digits.length > 9;
  if (local.startsWith("00")) digits = digits.slice(2);
  if (digits.length < 3 || digits.length > 20) return null;
  return international ? `+${digits}` : digits;
}

/** Por onde se responde: WhatsApp nos pedidos de WhatsApp, email nos outros com o email do cliente; senão, por nenhum. */
export function replyChannel(channel: string, customerAddress: string | null | undefined): "EMAIL" | "WHATSAPP" | null {
  if (!customerAddress) return null;
  return channel === "WHATSAPP" ? "WHATSAPP" : "EMAIL";
}

/**
 * Uma mensagem de WhatsApp junta-se ao pedido mais recente do número se ele estiver em aberto, ou resolvido há menos de
 * `WHATSAPP_REOPEN_DAYS` (e então reabre, pela `afterInbound`). Um pedido fechado, ou resolvido há mais tempo, fica: abre-se outro.
 */
export function joinsLatest(status: WorkItemStatus, lastMessageAt: Date, now: Date): boolean {
  if (status === "PENDING" || status === "IN_PROGRESS") return true;
  return status === "DONE" && now.getTime() - lastMessageAt.getTime() < WHATSAPP_REOPEN_DAYS * DAY_MS;
}

/** Uma chamada perdida: recebida, não atendida, com o número de quem ligou. */
export function isMissedCall(direction: string, disposition: string | null | undefined, fromNumber: string | null | undefined): boolean {
  return direction === "INBOUND" && (disposition ?? "").trim().toLowerCase() !== "answered" && cleanPhone(fromNumber) !== null;
}

/** O título de um pedido tirado de um texto: a primeira linha com texto, cortada; ou o que vier por omissão. */
export function titleFrom(text: string | null | undefined, fallback: string): string {
  const line = (text ?? "").split(/\r?\n/).map((l) => l.trim()).find((l) => l !== "") ?? "";
  const title = line || fallback;
  return title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title;
}

/** As definições do atendimento: as chamadas perdidas precisam de quem fique com os pedidos. */
export function requestSettingsError(values: Record<string, unknown>): string | null {
  return values.missedCalls === true && !values.missedCallsAssignee ? "Escolhe o responsável dos pedidos das chamadas perdidas" : null;
}

/**
 * O resultado do envio de uma resposta por WhatsApp (o n8n confirma). Devolve o estado novo, ou null se não muda: um
 * resultado repetido não muda nada, «enviada» depois de «não saiu» conta (o envio atrasado), e nada volta atrás de «enviada».
 */
export function deliveryAfter(current: "PENDING" | "SENT" | "FAILED", result: "SENT" | "FAILED"): "SENT" | "FAILED" | null {
  if (current === "SENT" || current === result) return null;
  return result;
}
