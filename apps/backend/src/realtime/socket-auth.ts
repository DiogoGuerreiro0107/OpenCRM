import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import type { Socket } from "socket.io";
import { isAllowedOrigin, parseCorsOrigins } from "../common/security";
import { UsersService } from "../users/users.service";

export const allowedOrigins = () => parseCorsOrigins(process.env.CORS_ORIGINS);

/** A regra do CORS para os WebSockets (rede local + CORS_ORIGINS), avaliada em cada ligação, depois do .env carregado. */
export const socketCors = {
  origin: (origin: string | undefined, callback: (error: Error | null, allow?: boolean) => void) => callback(null, isAllowedOrigin(origin, allowedOrigins())),
  credentials: true,
};

/**
 * A autenticação de uma ligação (canal atual e `/rt`): origem permitida, token de acesso no handshake (`auth.token`)
 * e utilizador existente e ativo (como no JwtStrategy). Guarda o id e o nome em `socket.data` (o nome vai no «a escrever…»).
 */
export function socketAuth(jwt: JwtService, config: ConfigService, users: UsersService) {
  return async (socket: Socket, next: (err?: Error) => void) => {
    // O CORS não protege WebSockets: a origem verifica-se também aqui.
    if (!isAllowedOrigin(socket.handshake.headers.origin, allowedOrigins())) return next(new Error("unauthorized"));
    const token = socket.handshake.auth?.token;
    if (typeof token !== "string" || token.length === 0) return next(new Error("unauthorized"));
    try {
      const payload = await jwt.verifyAsync<{ sub: string }>(token, { secret: config.get<string>("JWT_SECRET") });
      const user = await users.findAuthContext(payload.sub);
      if (!user?.active) return next(new Error("unauthorized"));
      socket.data.userId = user.id;
      socket.data.userName = user.name;
      next();
    } catch {
      // Mesma mensagem para qualquer falha: não revela porquê (token inválido, expirado, utilizador desativado).
      next(new Error("unauthorized"));
    }
  };
}
