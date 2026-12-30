import { CanActivate, ExecutionContext, Injectable, UnauthorizedException, createParamDecorator } from "@nestjs/common";
import type { Request } from "express";
import { PrismaService } from "../prisma/prisma.service";
import { kioskTokenHash } from "./timeclock-pin";

/** O cabeçalho com o código do dispositivo (Fase 10e3). */
export const KIOSK_HEADER = "x-kiosk-token";

export interface KioskRef {
  id: string;
  name: string;
}

type KioskRequest = Request & { kiosk?: KioskRef };

/** Só se regista a última utilização de minuto a minuto (não a cada pedido). */
const SEEN_EVERY_MS = 60_000;

/**
 * O quiosque do ponto: em vez de uma sessão, o código do dispositivo (mostrado uma vez ao criar o quiosque) no cabeçalho
 * `X-Kiosk-Token`. Guarda-se só o resumo; um código errado, antigo ou de um quiosque desativado dá 401. Aplicar ANTES do
 * ModuleGuard: `@UseGuards(KioskGuard, ModuleGuard)`, como o JwtAuthGuard.
 */
@Injectable()
export class KioskGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<KioskRequest>();
    const hash = kioskTokenHash(request.header(KIOSK_HEADER));
    const kiosk = hash ? await this.prisma.timeClockKiosk.findUnique({ where: { tokenHash: hash }, select: { id: true, name: true, active: true, lastSeenAt: true } }) : null;
    if (!kiosk || !kiosk.active) throw new UnauthorizedException("Este dispositivo não é um quiosque ativo: pede uma ligação de ativação à gestão do ponto");
    const now = new Date();
    if (!kiosk.lastSeenAt || now.getTime() - kiosk.lastSeenAt.getTime() >= SEEN_EVERY_MS) {
      // Sem mexer em `updatedAt` (que diz quando o quiosque foi configurado).
      await this.prisma.$executeRaw`UPDATE "TimeClockKiosk" SET "lastSeenAt" = ${now} WHERE "id" = ${kiosk.id}`;
    }
    request.kiosk = { id: kiosk.id, name: kiosk.name };
    return true;
  }
}

/** O quiosque do pedido (depois do KioskGuard). */
export const CurrentKiosk = createParamDecorator((_data: unknown, context: ExecutionContext): KioskRef => {
  return context.switchToHttp().getRequest<KioskRequest>().kiosk!;
});
