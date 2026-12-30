import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { OnGatewayConnection, OnGatewayInit, WebSocketGateway } from "@nestjs/websockets";
import type { Server, Socket } from "socket.io";
import { UsersService } from "../users/users.service";
import { RealtimeService, userRoom } from "./realtime.service";
import { socketAuth, socketCors } from "./socket-auth";

/**
 * Canal de tempo real. Só recebe ligações autenticadas: o cliente envia o token de acesso no handshake
 * (`auth.token`) e o utilizador é lido na base de dados (tem de existir e estar ativo, tal como no JwtStrategy).
 * Com autenticação por token — e não por cookie — um site malicioso não consegue "pegar" na sessão de ninguém.
 */
@WebSocketGateway({ cors: socketCors })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection {
  constructor(
    private readonly realtime: RealtimeService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly users: UsersService,
  ) {}

  afterInit(server: Server) {
    this.realtime.attach(server);
    server.use(socketAuth(this.jwt, this.config, this.users));
  }

  handleConnection(socket: Socket) {
    if (socket.data.userId) socket.join(userRoom(socket.data.userId));
  }
}
