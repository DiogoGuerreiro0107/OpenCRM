import { Body, Controller, Get, HttpCode, HttpStatus, Ip, Post, Query, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { CurrentKiosk, KioskGuard, KioskRef } from "./kiosk.guard";
import { KioskIdentifyDto, KioskPunchDto, SearchPageQueryDto } from "./dto/timeclock-kiosk.dto";
import { TimeClockKioskService } from "./timeclock-kiosk.service";

/** Por endereço, além do bloqueio de cada PIN: uma loja inteira à hora de entrada cabe com folga. */
const KIOSK_LIMIT = { default: { limit: 30, ttl: 60_000 } };

/**
 * O ecrã do quiosque do ponto (Fase 10e3): sem sessão. O dispositivo identifica-se com o seu código (KioskGuard) e cada
 * pessoa com o seu PIN, em cada pedido. Só mostra as pessoas do quiosque e o estado de hoje de quem acertou o PIN.
 */
@UseGuards(KioskGuard, ModuleGuard)
@RequireModule("ponto")
@Controller("kiosk")
export class KioskController {
  constructor(private readonly kiosks: TimeClockKioskService) {}

  @Get()
  info(@CurrentKiosk() kiosk: KioskRef) {
    return this.kiosks.info(kiosk);
  }

  @Get("people")
  people(@CurrentKiosk() kiosk: KioskRef, @Query() q: SearchPageQueryDto) {
    return this.kiosks.people(kiosk, q);
  }

  @Throttle(KIOSK_LIMIT)
  @Post("identify")
  @HttpCode(HttpStatus.OK)
  identify(@CurrentKiosk() kiosk: KioskRef, @Body() dto: KioskIdentifyDto, @Ip() ip: string) {
    return this.kiosks.identify(kiosk, dto, ip);
  }

  @Throttle(KIOSK_LIMIT)
  @Post("punch")
  @HttpCode(HttpStatus.OK)
  punch(@CurrentKiosk() kiosk: KioskRef, @Body() dto: KioskPunchDto, @Ip() ip: string) {
    return this.kiosks.punch(kiosk, dto, ip);
  }
}
