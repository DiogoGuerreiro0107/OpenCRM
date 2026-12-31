import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, SubscribeMessage, WebSocketGateway } from "@nestjs/websockets";
import type { Namespace, Socket } from "socket.io";
import { UsersService } from "../users/users.service";
import { userRoom } from "./realtime.service";
import { parseRoom, TypingState, typingAccepted } from "./rt-rules";
import { PRESENCE_ROOM, RT_NAMESPACE, RtService } from "./rt.service";
import { socketAuth, socketCors } from "./socket-auth";

type RtSocket = Socket & { data: { userId?: string; userName?: string; typing?: Map<string, TypingState> } };

/**
 * O espaço de nomes `/rt` (Fase 10f3, §3.6): eventos com dados, só para as salas a que o servidor deixou entrar. A
 * autenticação é a mesma do canal atual. Cada ligação entra na sua sala `user:<id>` (só o servidor a usa).
 */
@WebSocketGateway({ namespace: RT_NAMESPACE, cors: socketCors })
export class RtGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  constructor(
    private readonly rt: RtService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly users: UsersService,
  ) {}

  afterInit(ns: Namespace) {
    this.rt.attach(ns);
    ns.use(socketAuth(this.jwt, this.config, this.users));
  }

  handleConnection(socket: RtSocket) {
    const userId = socket.data.userId;
    if (!userId) return socket.disconnect(true);
    socket.join(userRoom(userId));
    this.rt.connected(userId, socket.id);
  }

  handleDisconnect(socket: RtSocket) {
    if (socket.data.userId) this.rt.disconnected(socket.data.userId, socket.id);
  }

  /** Entrar numa sala: só com a autorização do dono dela. Na da presença, a resposta traz quem está ligado. */
  @SubscribeMessage("rt:join")
  async join(@ConnectedSocket() socket: RtSocket, @MessageBody() body: { room?: unknown }) {
    const room = body?.room;
    if (!socket.data.userId || !(await this.rt.canJoin(socket.data.userId, room))) return { ok: false };
    await socket.join(room as string);
    return room === PRESENCE_ROOM ? { ok: true, presence: this.rt.snapshot() } : { ok: true };
  }

  @SubscribeMessage("rt:leave")
  async leave(@ConnectedSocket() socket: RtSocket, @MessageBody() body: { room?: unknown }) {
    const room = parseRoom(body?.room);
    if (!room || room.prefix === "user") return { ok: false };
    await socket.leave(room.name);
    socket.data.typing?.delete(room.name);
    return { ok: true };
  }

  /** «A escrever…»: só de quem está na sala, no máximo um por segundo, e só para os outros da sala. */
  @SubscribeMessage("rt:typing")
  typing(@ConnectedSocket() socket: RtSocket, @MessageBody() body: { room?: unknown; typing?: unknown }) {
    const room = parseRoom(body?.room);
    if (!room || typeof body?.typing !== "boolean" || !socket.data.userId) return;
    if (!socket.rooms.has(room.name) || !this.rt.acceptsTyping(room.name)) return;
    const states = (socket.data.typing ??= new Map());
    const now = Date.now();
    const state = states.get(room.name);
    if (!typingAccepted(state, body.typing, now)) return;
    states.set(room.name, { typing: body.typing, startedAt: body.typing ? now : (state?.startedAt ?? 0) });
    socket.to(room.name).emit("rt:typing", { room: room.name, userId: socket.data.userId, name: socket.data.userName, typing: body.typing });
  }

  /** O browser avisa quando fica parado ou escondido (ausente) e quando volta a ser usado. */
  @SubscribeMessage("rt:presence")
  presence(@ConnectedSocket() socket: RtSocket, @MessageBody() body: { away?: unknown }) {
    if (socket.data.userId && typeof body?.away === "boolean") this.rt.setAway(socket.data.userId, socket.id, body.away);
  }
}
