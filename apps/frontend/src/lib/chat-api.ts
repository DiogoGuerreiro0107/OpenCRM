import type { ChatAttachment, ChatConversation, ChatMemberRow, ChatMessage, ChatMessagesPage, ChatPublicChannel, Page } from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/**
 * O chat (módulo chat, Fase 10f1). Ninguém lê uma conversa de que não é membro, nem o Administrador; a moderação (área
 * «Chat: moderação») só chega aos canais públicos. O tempo real só avisa os membros: as mensagens pedem-se por aqui.
 */

export const MESSAGE_MAX_LENGTH = 4000;
/** Anexos (Fase 10f2): até 25 MB cada, 10 por mensagem. */
export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
export const ATTACHMENTS_PER_MESSAGE = 10;

/** «512 B», «12,3 KB», «4,5 MB». */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString("pt-PT", { maximumFractionDigits: 1 })} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString("pt-PT", { maximumFractionDigits: 1 })} MB`;
}

/** O nome de uma conversa: o do canal ou, nas diretas, as outras pessoas. */
export function conversationName(c: Pick<ChatConversation, "name" | "people">): string {
  if (c.name) return c.name;
  const people = c.people ?? [];
  return people.length ? people.map((p) => p.name).join(", ") : "Só tu";
}

export async function listConversations(params: { search?: string } & PageParams) {
  const { data } = await api.get<Page<ChatConversation>>("/chat/conversations", { params });
  return data;
}

export async function getUnreadChat() {
  const { data } = await api.get<{ total: number }>("/chat/unread");
  return data.total;
}

export async function getConversation(id: string) {
  const { data } = await api.get<ChatConversation>(`/chat/conversations/${id}`);
  return data;
}

export async function listMessages(id: string, params: { before?: number; after?: number } = {}) {
  const { data } = await api.get<ChatMessagesPage>(`/chat/conversations/${id}/messages`, { params });
  return data;
}

export interface OutgoingMessage {
  body: string;
  clientMessageId: string;
  attachmentIds: string[];
  mentionIds: string[];
}

export async function sendMessage(id: string, message: OutgoingMessage) {
  const { data } = await api.post<ChatMessage>(`/chat/conversations/${id}/messages`, message);
  return data;
}

export async function editMessage(id: string, body: string, mentionIds: string[] = []) {
  const { data } = await api.put<ChatMessage>(`/chat/messages/${id}`, { body, mentionIds });
  return data;
}

/** Carregar um ficheiro (fica por enviar até entrar numa mensagem). */
export async function uploadAttachment(conversationId: string, file: File, onProgress?: (fraction: number) => void) {
  const form = new FormData();
  form.append("file", file);
  const { data } = await api.post<ChatAttachment>(`/chat/conversations/${conversationId}/attachments`, form, {
    onUploadProgress: (e) => onProgress?.(e.total ? e.loaded / e.total : 0),
  });
  return data;
}

export async function discardAttachment(id: string) {
  await api.delete(`/chat/attachments/${id}`);
}

/** O link de descarga (5 minutos). */
export async function attachmentUrl(id: string) {
  const { data } = await api.get<ChatAttachment & { url: string }>(`/chat/attachments/${id}/url`);
  return data.url;
}

/** O cartão «Conversas» nas fichas: os canais ligados à empresa ou ao negócio. */
export async function listLinked(params: ({ companyId: string } | { dealId: string }) & PageParams) {
  const { data } = await api.get<Page<ChatConversation>>("/chat/linked", { params });
  return data;
}

export async function deleteMessage(id: string) {
  await api.delete(`/chat/messages/${id}`);
}

export async function markRead(id: string, seq: number) {
  const { data } = await api.post<{ lastReadSeq: number }>(`/chat/conversations/${id}/read`, { seq });
  return data;
}

export async function listMembers(id: string, params: { search?: string } & PageParams) {
  const { data } = await api.get<Page<ChatMemberRow>>(`/chat/conversations/${id}/members`, { params });
  return data;
}

export async function browseChannels(params: { search?: string } & PageParams) {
  const { data } = await api.get<Page<ChatPublicChannel>>("/chat/channels", { params });
  return data;
}

export interface ChannelInput {
  name: string;
  description: string | null;
  /** A ligação ao CRM (Fase 10f2). Ao alterar, sem os dois fica como está; `null` desliga. */
  companyId?: string | null;
  dealId?: string | null;
}

export async function createChannel(input: ChannelInput & { kind: "PUBLIC" | "PRIVATE"; memberIds: string[] }) {
  const { data } = await api.post<ChatConversation>("/chat/channels", input);
  return data;
}

export async function updateChannel(id: string, input: ChannelInput) {
  const { data } = await api.put<ChatConversation>(`/chat/channels/${id}`, input);
  return data;
}

export async function archiveChannel(id: string) {
  const { data } = await api.post<ChatConversation>(`/chat/channels/${id}/archive`);
  return data;
}

export async function joinChannel(id: string) {
  const { data } = await api.post<ChatConversation>(`/chat/channels/${id}/join`);
  return data;
}

export async function leaveChannel(id: string) {
  await api.post(`/chat/channels/${id}/leave`);
}

export async function addMembers(id: string, userIds: string[]) {
  const { data } = await api.post<{ added: number }>(`/chat/channels/${id}/members`, { userIds });
  return data;
}

export async function removeMember(id: string, userId: string) {
  await api.delete(`/chat/channels/${id}/members/${userId}`);
}

export async function openDirect(userIds: string[]) {
  const { data } = await api.post<ChatConversation>("/chat/direct", { userIds });
  return data;
}
