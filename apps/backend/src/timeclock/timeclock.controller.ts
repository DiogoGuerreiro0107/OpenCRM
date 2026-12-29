import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from "@nestjs/common";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { OwnDataWrite, WriteArea, WriteRoles } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { ClockDaysQueryDto, ClockDecisionDto, CreateCorrectionDto, PunchDto, QueryCorrectionsDto, UpdateClockPolicyDto } from "./dto/timeclock.dto";
import { ClockViewer, TimeClockService } from "./timeclock.service";

/**
 * O ponto de cada pessoa (Fase 10e1): registar, ver os dias, pedir correções e, para quem está acima na hierarquia ou
 * tem a área «Ponto: gestão», ver os da equipa e decidir. Todos os papéis escrevem (também Leitura apenas: são os dados
 * da própria pessoa); o serviço decide o resto.
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("ponto")
@WriteRoles(...Object.values(Role))
@OwnDataWrite()
@Controller("timeclock")
export class TimeClockController {
  constructor(private readonly clock: TimeClockService) {}

  @Get("status")
  status(@CurrentUser() user: ClockViewer) {
    return this.clock.status(user);
  }

  @Post("punch")
  @HttpCode(HttpStatus.OK)
  punch(@CurrentUser() user: ClockViewer, @Body() dto: PunchDto) {
    return this.clock.punch(user, dto.kind);
  }

  @Get("days")
  days(@CurrentUser() user: ClockViewer, @Query() q: ClockDaysQueryDto) {
    return this.clock.days(user, q);
  }

  @Get("people")
  people(@CurrentUser() user: ClockViewer) {
    return this.clock.visiblePeople(user);
  }

  @Get("corrections")
  corrections(@CurrentUser() user: ClockViewer, @Query() q: QueryCorrectionsDto) {
    return this.clock.listCorrections(user, q);
  }

  @Get("corrections/to-decide")
  toDecide(@CurrentUser() user: ClockViewer) {
    return this.clock.toDecide(user);
  }

  @Get("corrections/:id")
  correction(@CurrentUser() user: ClockViewer, @Param("id", ParseUUIDPipe) id: string) {
    return this.clock.findCorrection(user, id);
  }

  @Post("corrections")
  createCorrection(@CurrentUser() user: ClockViewer, @Body() dto: CreateCorrectionDto) {
    return this.clock.createCorrection(user, dto);
  }

  @Post("corrections/:id/approve")
  @HttpCode(HttpStatus.OK)
  approve(@CurrentUser() user: ClockViewer, @Param("id", ParseUUIDPipe) id: string, @Body() dto: ClockDecisionDto) {
    return this.clock.decide(user, id, "APPROVED", dto.note);
  }

  @Post("corrections/:id/reject")
  @HttpCode(HttpStatus.OK)
  reject(@CurrentUser() user: ClockViewer, @Param("id", ParseUUIDPipe) id: string, @Body() dto: ClockDecisionDto) {
    return this.clock.decide(user, id, "REJECTED", dto.note);
  }

  @Post("corrections/:id/cancel")
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentUser() user: ClockViewer, @Param("id", ParseUUIDPipe) id: string) {
    return this.clock.cancel(user, id);
  }
}

/** A política do ponto: ler é para todos (a página mostra os limites); alterar é da área restrita «Ponto: gestão». */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("ponto")
@WriteArea("timeclock")
@Controller("timeclock")
export class TimeClockSettingsController {
  constructor(private readonly clock: TimeClockService) {}

  @Get("policy")
  policy() {
    return this.clock.policy();
  }

  @Put("policy")
  updatePolicy(@Body() dto: UpdateClockPolicyDto) {
    return this.clock.updatePolicy(dto);
  }
}
