import { useEffect, useSyncExternalStore } from "react";
import { io, type Socket } from "socket.io-client";
import { api, getAccessToken } from "./api";

/**
 * O espaço de nomes `/rt` (Fase 10f3): salas com autorização do servidor, presença e «a escrever…». Abre-se com o
 * módulo do chat ligado (em qualquer página) e volta a pedir as salas a cada religação.
 */

export type PresenceStatus = "ONLINE" | "AWAY" | "OFFLINE";

/** Sem uso (teclado, rato, toque) ou escondido durante este tempo: ausente. */
const AWAY_AFTER_MS = 5 * 60_000;
const AWAY_CHECK_MS = 30_000;
/** Enquanto se escreve, avisa no máximo a cada 3 s; quem recebe mostra-o durante 6 s depois do último aviso. */
const TYPING_SEND_EVERY_MS = 3000;
const TYPING_SHOW_MS = 6000;
const RETRY_AFTER_REJECTION_MS = 5000;
const PRESENCE_ROOM = "presence";

let socket: Socket | null = null;
/** As salas pedidas pelas páginas abertas (com contagem: duas partes da página podem pedir a mesma). */
const rooms = new Map<string, number>();
const presence = new Map<string, PresenceStatus>();
/** Quem está a escrever em cada sala, até quando. */
const typing = new Map<string, Map<string, { name: string; until: number }>>();
/** Os meus avisos enviados, por sala. */
const sent = new Map<string, { typing: boolean; at: number }>();
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version++;
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const getVersion = () => version;

function joinNow(room: string) {
  socket?.emit("rt:join", { room }, (ack: { ok?: boolean; presence?: Array<{ userId: string; status: PresenceStatus }> } | undefined) => {
    if (room !== PRESENCE_ROOM || !ack?.ok) return;
    presence.clear();
    for (const p of ack.presence ?? []) presence.set(p.userId, p.status);
    changed();
  });
}

/** Liga ao `/rt`. Devolve a função que desliga (sair da sessão, desligar o módulo). */
export function startRt(): () => void {
  let stopped = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let lastActivity = Date.now();
  let away = false;
  const base = (api.defaults.baseURL ?? "").replace(/\/$/, "");
  const s = io(`${base}/rt`, {
    auth: (callback) => callback({ token: getAccessToken() }),
    reconnectionDelayMax: 10_000,
  });
  socket = s;
  rooms.set(PRESENCE_ROOM, (rooms.get(PRESENCE_ROOM) ?? 0) + 1);

  s.on("connect", () => {
    for (const room of rooms.keys()) joinNow(room);
    if (away) s.emit("rt:presence", { away: true });
  });
  s.on("disconnect", () => {
    // Sem ligação não se sabe quem está: ninguém aparece ligado até voltar.
    presence.clear();
    typing.clear();
    changed();
  });
  s.on("rt:presence", (e: { userId: string; status: PresenceStatus }) => {
    if (e.status === "OFFLINE") presence.delete(e.userId);
    else presence.set(e.userId, e.status);
    changed();
  });
  s.on("rt:typing", (e: { room: string; userId: string; name?: string; typing: boolean }) => {
    const inRoom = typing.get(e.room) ?? new Map();
    if (e.typing) inRoom.set(e.userId, { name: e.name ?? "Alguém", until: Date.now() + TYPING_SHOW_MS });
    else inRoom.delete(e.userId);
    typing.set(e.room, inRoom);
    changed();
    // Volta a desenhar quando o aviso expira (se a ligação de quem escrevia cair, não fica preso).
    if (e.typing) setTimeout(changed, TYPING_SHOW_MS + 50);
  });
  s.on("connect_error", async () => {
    // Recusado (ex.: token expirado): o socket.io não volta a tentar sozinho; renova-se o token e tenta-se outra vez.
    if (s.active || stopped) return;
    try {
      await api.get("/auth/me");
    } catch {
      return;
    }
    if (!stopped) retryTimer = setTimeout(() => s.connect(), RETRY_AFTER_REJECTION_MS);
  });

  const activity = () => {
    if (document.visibilityState === "hidden") return;
    lastActivity = Date.now();
    if (away) {
      away = false;
      s.emit("rt:presence", { away: false });
    }
  };
  const check = () => {
    const idle = Date.now() - lastActivity >= AWAY_AFTER_MS;
    if (idle && !away) {
      away = true;
      s.emit("rt:presence", { away: true });
    }
  };
  const events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "visibilitychange", "focus"] as const;
  for (const e of events) window.addEventListener(e, activity, { passive: true });
  const timer = setInterval(check, AWAY_CHECK_MS);

  return () => {
    stopped = true;
    clearTimeout(retryTimer);
    clearInterval(timer);
    for (const e of events) window.removeEventListener(e, activity);
    s.close();
    if (socket === s) socket = null;
    rooms.clear();
    presence.clear();
    typing.clear();
    sent.clear();
    changed();
  };
}

/** Entra numa sala enquanto o componente estiver montado (ex.: a conversa aberta). */
export function useRoom(room: string | null) {
  useEffect(() => {
    if (!room) return;
    rooms.set(room, (rooms.get(room) ?? 0) + 1);
    if (rooms.get(room) === 1 && socket?.connected) joinNow(room);
    return () => {
      const left = (rooms.get(room) ?? 1) - 1;
      if (left > 0) {
        rooms.set(room, left);
        return;
      }
      rooms.delete(room);
      if (sent.get(room)?.typing) socket?.emit("rt:typing", { room, typing: false });
      sent.delete(room);
      typing.delete(room);
      socket?.emit("rt:leave", { room });
      changed();
    };
  }, [room]);
}

/** O estado de uma pessoa (desligada enquanto não se sabe). */
export function usePresence(userId: string | undefined): PresenceStatus {
  useSyncExternalStore(subscribe, getVersion);
  return (userId && presence.get(userId)) || "OFFLINE";
}

/** Quem está a escrever numa sala agora (sem expirados), pela ordem dos nomes. */
export function useTyping(room: string | null): string[] {
  useSyncExternalStore(subscribe, getVersion);
  const now = Date.now();
  return [...(typing.get(room ?? "")?.values() ?? [])]
    .filter((t) => t.until > now)
    .map((t) => t.name)
    .sort((a, b) => a.localeCompare(b, "pt"));
}

/** Avisa que estou (ou deixei de estar) a escrever: no máximo um «estou» a cada 3 s; «parei» só depois de um «estou». */
export function sendTyping(room: string, isTyping: boolean) {
  if (!socket?.connected) return;
  const last = sent.get(room);
  const now = Date.now();
  if (isTyping ? last?.typing && now - last.at < TYPING_SEND_EVERY_MS : !last?.typing) return;
  sent.set(room, { typing: isTyping, at: isTyping ? now : (last?.at ?? 0) });
  socket.emit("rt:typing", { room, typing: isTyping });
}

/** O texto de «a escrever…». */
export function typingText(names: string[]): string | null {
  if (names.length === 0) return null;
  const first = (n: string) => n.split(" ")[0];
  if (names.length === 1) return `${first(names[0])} está a escrever…`;
  if (names.length === 2) return `${first(names[0])} e ${first(names[1])} estão a escrever…`;
  return `${names.length} pessoas estão a escrever…`;
}

export const PRESENCE_LABEL: Record<PresenceStatus, string> = { ONLINE: "Ligado", AWAY: "Ausente", OFFLINE: "Desligado" };
