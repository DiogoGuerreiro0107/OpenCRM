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
/** Anexos (Fase 10f2). */
export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
export const ATTACHMENTS_PER_MESSAGE = 10;
export const ATTACHMENT_PENDING_HOURS = 24;
export const FILENAME_MAX_LENGTH = 255;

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

// ------------------------------------------------------------------------------------------------- Fase 10f2

/** Um texto sem nada escrito só se envia com anexos. */
export const hasContent = (body: string, attachments: number) => body.length > 0 || attachments > 0;

/** Imagens com miniatura na conversa (o SVG fica de fora: pode levar código). */
const PREVIEW_IMAGES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
export const isPreviewImage = (mimeType: string) => PREVIEW_IMAGES.has(mimeType.toLowerCase());

/**
 * O nome do ficheiro como chega do browser: o multer lê-o como latin1, por isso «relatório.pdf» chega trocado. Se os
 * bytes forem UTF-8 válido, usa-se o UTF-8; senão fica como veio.
 */
export function decodeFilename(raw: string): string {
  // eslint-disable-next-line no-control-regex
  if (/[^\u0000-\u00ff]/.test(raw)) return raw;
  const utf8 = Buffer.from(raw, "latin1").toString("utf8");
  return utf8.includes("\ufffd") ? raw : utf8;
}

/** O tipo do ficheiro: o que o browser diz, se tiver a forma de um tipo; senão, binário. */
export const safeMimeType = (mime: string | undefined) => {
  const m = (mime ?? "").trim().toLowerCase();
  return m.length <= 100 && /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(m) ? m : "application/octet-stream";
};

/** O nome do ficheiro como se guarda: sem pastas nem caracteres de controlo, até 255 (mantendo a extensão). */
export function safeFilename(name: string): string {
  // eslint-disable-next-line no-control-regex
  let clean = (name.split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!clean || clean === "." || clean === "..") clean = "ficheiro";
  if (clean.length <= FILENAME_MAX_LENGTH) return clean;
  const dot = clean.lastIndexOf(".");
  const ext = dot > 0 && clean.length - dot <= 16 ? clean.slice(dot) : "";
  return clean.slice(0, FILENAME_MAX_LENGTH - ext.length) + ext;
}

/** O cabeçalho da descarga: sempre como ficheiro, com o nome em UTF-8 (e uma versão só ASCII para os antigos). */
export function contentDisposition(filename: string): string {
  const ascii = filename.normalize("NFD").replace(/[^\x20-\x7e]/g, "").replace(/["\\]/g, "_") || "ficheiro";
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** O texto tem `@Nome` (sem distinguir maiúsculas, e sem o nome continuar: `@Ana` não está em `@Anabela`)? */
export const mentionsName = (body: string, name: string) =>
  name.trim().length > 0 && new RegExp(`@${escapeRegExp(name.trim())}(?![\\p{L}\\p{N}])`, "iu").test(body);

/**
 * As menções que contam: as pessoas pedidas que são membros, não são quem escreve e aparecem como `@Nome` no texto.
 * As outras ignoram-se (a pessoa pode ter apagado o nome antes de enviar).
 */
export function mentionsIn(body: string, requested: string[], members: Array<{ id: string; name: string }>, authorId: string): string[] {
  const wanted = new Set(requested);
  return members.filter((m) => wanted.has(m.id) && m.id !== authorId && mentionsName(body, m.name)).map((m) => m.id);
}

export interface ChannelLink {
  companyId: string | null;
  dealId: string | null;
}

/** Pediu-se uma empresa e um negócio ao mesmo tempo (recusa-se: o canal liga-se a um só registo). */
export const twoLinks = (dto: { companyId?: string | null; dealId?: string | null }) => !!dto.companyId && !!dto.dealId;

/** A ligação pedida; `undefined` se o pedido não fala nela (ao alterar, fica como está). */
export function linkOf(dto: { companyId?: string | null; dealId?: string | null }): ChannelLink | undefined {
  if (dto.companyId === undefined && dto.dealId === undefined) return undefined;
  return { companyId: dto.companyId ?? null, dealId: dto.dealId ?? null };
}

// ------------------------------------------------------------------------------------------------- Fase 10f3

/** A sala do /rt de uma conversa. */
export const chatRoom = (channelId: string) => `chat:${channelId}`;

/** Um id de conversa (as salas pedidas pelo browser só chegam à base de dados com este formato). */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
