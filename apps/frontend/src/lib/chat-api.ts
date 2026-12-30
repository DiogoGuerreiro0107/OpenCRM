import type { ChatConversation, ChatMemberRow, ChatMessage, ChatMessagesPage, ChatPublicChannel, Page } from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/**
 * O chat (módulo chat, Fase 10f1). Ninguém lê uma conversa de que não é membro, nem o Administrador; a moderação (área
 * «Chat: moderação») só chega aos canais públicos. O tempo real só avisa os membros: as mensagens pedem-se por aqui.
 */

export const MESSAGE_MAX_LENGTH = 4000;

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

export async function sendMessage(id: string, body: string, clientMessageId: string) {
  const { data } = await api.post<ChatMessage>(`/chat/conversations/${id}/messages`, { body, clientMessageId });
  return data;
}

export async function editMessage(id: string, body: string) {
  const { data } = await api.put<ChatMessage>(`/chat/messages/${id}`, { body });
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
