import { Injectable } from "@nestjs/common";
import type { Namespace } from "socket.io";
import { parseRoom, presenceOf, PresenceStatus } from "./rt-rules";
import { userRoom } from "./realtime.service";

/** O espaço de nomes com dados (Fase 10f3, §3.6). */
export const RT_NAMESPACE = "/rt";
/** A sala de quem recebe a presença dos colaboradores. */
export const PRESENCE_ROOM = "presence";

/** Uma família de salas, registada pelo módulo dono (o chat regista `chat:<id>` e `presence`). */
export interface RtRoomType {
  /** Se a sala está em uso (ex.: o módulo ligado). Desligada: ninguém entra e nada se envia para lá. */
  active(): boolean;
  /** Se esta pessoa pode entrar na sala com este id (verificado sempre ao entrar). */
  authorize(userId: string, id: string): Promise<boolean> | boolean;
  /** Se a sala aceita «a escrever…». */
  typing?: boolean;
}

export interface PresenceEntry {
  userId: string;
  status: Exclude<PresenceStatus, "OFFLINE">;
}

/**
 * As salas do `/rt` e a presença (Fase 10f3). Tudo em memória: um só backend, como o canal atual (mais de um exige o
 * adaptador Redis). Um cliente nunca escolhe uma sala sem a autorização do dono dela.
 */
@Injectable()
export class RtService {
  private ns?: Namespace;
  private readonly types = new Map<string, RtRoomType>();
  /** As ligações de cada pessoa e se cada uma está ausente. */
  private readonly sockets = new Map<string, Map<string, boolean>>();

  attach(ns: Namespace) {
    this.ns = ns;
  }

  registerRoom(prefix: string, type: RtRoomType) {
    if (this.types.has(prefix)) throw new Error(`Sala do /rt registada duas vezes: ${prefix}`);
    this.types.set(prefix, type);
  }

  private typeOf(room: string): RtRoomType | undefined {
    const parsed = parseRoom(room);
    return parsed ? this.types.get(parsed.prefix) : undefined;
  }

  /** Se a sala existe, está em uso e aceita «a escrever…». */
  acceptsTyping(room: string): boolean {
    const type = this.typeOf(room);
    return !!type?.typing && type.active();
  }

  isActive(room: string): boolean {
    return !!this.typeOf(room)?.active();
  }

  /** Se esta pessoa pode entrar: sala conhecida, em uso e autorizada pelo dono. */
  async canJoin(userId: string, raw: unknown): Promise<boolean> {
    const room = parseRoom(raw);
    const type = room && this.types.get(room.prefix);
    if (!room || !type || !type.active()) return false;
    return !!(await type.authorize(userId, room.id));
  }

  /** Tira as ligações de uma pessoa de uma sala (ex.: saiu do canal). */
  leave(userId: string, room: string) {
    this.ns?.in(userRoom(userId)).socketsLeave(room);
  }

  // ------------------------------------------------------------------------------------------------- presença

  statusOf(userId: string): PresenceStatus {
    return presenceOf(this.sockets.get(userId)?.values() ?? []);
  }

  /** Quem está ligado ou ausente agora (os desligados não aparecem). */
  snapshot(): PresenceEntry[] {
    const out: PresenceEntry[] = [];
    for (const userId of this.sockets.keys()) {
      const status = this.statusOf(userId);
      if (status !== "OFFLINE") out.push({ userId, status });
    }
    return out.sort((a, b) => a.userId.localeCompare(b.userId));
  }

  connected(userId: string, socketId: string) {
    this.change(userId, (map) => map.set(socketId, false));
  }

  setAway(userId: string, socketId: string, away: boolean) {
    this.change(userId, (map) => {
      if (map.has(socketId)) map.set(socketId, away);
    });
  }

  disconnected(userId: string, socketId: string) {
    this.change(userId, (map) => map.delete(socketId));
  }

  private change(userId: string, mutate: (map: Map<string, boolean>) => void) {
    const before = this.statusOf(userId);
    const map = this.sockets.get(userId) ?? new Map<string, boolean>();
    mutate(map);
    if (map.size) this.sockets.set(userId, map);
    else this.sockets.delete(userId);
    const after = this.statusOf(userId);
    if (after !== before && this.isActive(PRESENCE_ROOM)) this.ns?.to(PRESENCE_ROOM).emit("rt:presence", { userId, status: after });
  }
}
