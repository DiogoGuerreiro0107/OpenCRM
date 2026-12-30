import { ChatChannelKind, ChatMemberRole } from "@prisma/client";

/**
 * Regras puras do chat (Fase 10f1, docs/plano-fase-10-modulos-adicionais.md). O serviço junta os dados; aqui só se
 * decide. A decisão M5: ninguém lê uma conversa de que não é membro, nem o Administrador; a moderação (área `chat`)
 * só alcança os canais públicos.
 */

/** Pessoas numa mensagem direta, contando com quem a começa. */
export const DIRECT_MIN_PEOPLE = 2;
export const DIRECT_MAX_PEOPLE = 8;
export const MESSAGE_MAX_LENGTH = 4000;
export const CHANNEL_NAME_MAX_LENGTH = 80;
export const CHANNEL_DESCRIPTION_MAX_LENGTH = 500;
export const MESSAGES_PAGE_SIZE = 50;
export const PREVIEW_LENGTH = 120;

/** A chave de uma mensagem direta: os ids, sem repetidos, ordenados. O mesmo grupo dá sempre a mesma conversa. */
export function directKey(userIds: string[]): string {
  return [...new Set(userIds)].sort().join(",");
}

/** O que se sabe de quem pede, numa conversa. */
export interface ChatAccess {
  kind: ChatChannelKind;
  archived: boolean;
  /** O papel no canal; `null` se não é membro. */
  role: ChatMemberRole | null;
  /** Tem a área «Chat: moderação». */
  moderator: boolean;
}

/** A conversa existe para quem pede? Os canais públicos para todos; o resto só para os membros (senão, 404). */
export const canFind = (a: ChatAccess) => a.kind === "PUBLIC" || a.role !== null;

/** Ler as mensagens: só os membros (num canal público, entra-se primeiro). */
export const canRead = (a: ChatAccess) => a.role !== null;

/** Entrar: só nos canais públicos por arquivar, e quem ainda lá não está. */
export const canJoin = (a: ChatAccess) => a.kind === "PUBLIC" && !a.archived && a.role === null;

/** Escrever: os membros, enquanto a conversa não estiver arquivada. */
export const canPost = (a: ChatAccess) => a.role !== null && !a.archived;

/** Sair: os membros dos canais (das diretas não se sai). */
export const canLeave = (a: ChatAccess) => a.kind !== "DIRECT" && a.role !== null;

/** Gerir (nome, descrição, membros, arquivar): quem gere o canal e, nos públicos, a moderação. Nunca as diretas. */
export const canManage = (a: ChatAccess) =>
  a.kind !== "DIRECT" && !a.archived && (a.role === "MANAGER" || (a.kind === "PUBLIC" && a.moderator));

/** Editar uma mensagem: só a própria, por apagar, numa conversa onde ainda se escreve. */
export const canEdit = (a: ChatAccess, own: boolean, deleted: boolean) => own && !deleted && canPost(a);

/**
 * Apagar uma mensagem: a própria (sendo membro), ou qualquer uma num canal público pela moderação. Apagar numa
 * conversa arquivada não se pode (fica como estava).
 */
export const canDelete = (a: ChatAccess, own: boolean, deleted: boolean) =>
  !deleted && !a.archived && ((own && a.role !== null) || (a.kind === "PUBLIC" && a.moderator));

/** Uma apagada pela moderação (não pelo autor) vai para a auditoria. */
export const isModeration = (a: ChatAccess, own: boolean) => !own && a.kind === "PUBLIC" && a.moderator;

/** Um membro, para decidir quem passa a gerir. */
export interface MemberRef {
  userId: string;
  role: ChatMemberRole;
  joinedAt: Date;
}

/**
 * Quem passa a gerir quando alguém sai: ninguém (`null`) se ainda fica alguém a gerir; senão quem está no canal há mais
 * tempo; `"ARCHIVE"` se não fica ninguém.
 */
export function successorOf(members: MemberRef[], leaving: string): string | null | "ARCHIVE" {
  const rest = members.filter((m) => m.userId !== leaving);
  if (rest.length === 0) return "ARCHIVE";
  if (rest.some((m) => m.role === "MANAGER")) return null;
  const oldest = [...rest].sort((a, b) => a.joinedAt.getTime() - b.joinedAt.getTime() || a.userId.localeCompare(b.userId))[0];
  return oldest.userId;
}

/** O texto como se guarda: sem espaços nas pontas (as quebras de linha do meio ficam). */
export const normalizeBody = (body: string) => body.replace(/^\s+|\s+$/g, "");

/** O início do texto, numa linha, para a lista das conversas. */
export function previewOf(body: string): string {
  const line = body.replace(/\s+/g, " ").trim();
  return line.length > PREVIEW_LENGTH ? `${line.slice(0, PREVIEW_LENGTH - 1)}…` : line;
}
