import type { NotificationItem, NotificationPreference, Page } from "@opencrm/shared-types";
import { api } from "./api";

/** Notificações de quem está autenticado (Fase 10a). */
export async function listNotifications(params: { unread?: boolean; cursor?: string | null }) {
  const { data } = await api.get<Page<NotificationItem>>("/notifications", { params: { unread: params.unread ? 1 : undefined, cursor: params.cursor ?? undefined } });
  return data;
}

export async function unreadNotifications() {
  const { data } = await api.get<{ count: number }>("/notifications/unread-count");
  return data.count;
}

export async function markNotificationRead(id: string) {
  const { data } = await api.post<{ count: number }>(`/notifications/${id}/read`);
  return data;
}

export async function markAllNotificationsRead() {
  const { data } = await api.post<{ marked: number }>("/notifications/read-all");
  return data;
}

export async function getNotificationPreferences() {
  const { data } = await api.get<NotificationPreference[]>("/notifications/preferences");
  return data;
}

export async function saveNotificationPreferences(items: Array<Pick<NotificationPreference, "type" | "inApp" | "email">>) {
  const { data } = await api.put<NotificationPreference[]>("/notifications/preferences", { items });
  return data;
}
