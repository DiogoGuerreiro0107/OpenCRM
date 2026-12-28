import { ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AuthGuard } from "@nestjs/passport";
import { OWN_DATA_WRITE_KEY } from "../decorators/roles.decorator";

const MUTATING_METHODS = ["POST", "PATCH", "PUT", "DELETE"];

@Injectable()
export class JwtAuthGuard extends AuthGuard("jwt") {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  handleRequest(err: unknown, user: any, info: unknown, context: ExecutionContext) {
    if (err || !user) {
      throw err || new UnauthorizedException();
    }

    const req = context.switchToHttp().getRequest();
    const isMutating = MUTATING_METHODS.includes(req.method);
    const isAuthRoute = req.originalUrl?.startsWith("/auth");
    // Só os dados pessoais de quem pede (ex.: as próprias notificações), marcados com @OwnDataWrite.
    const ownData = this.reflector.getAllAndOverride<boolean | undefined>(OWN_DATA_WRITE_KEY, [context.getHandler(), context.getClass()]) === true;

    if (isMutating && !isAuthRoute && !ownData && user.role === "LEITURA_APENAS") {
      throw new ForbiddenException("Utilizador em modo só de leitura — operação não permitida.");
    }

    return user;
  }
}
