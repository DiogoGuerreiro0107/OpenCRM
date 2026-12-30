import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { OwnDataWrite, WriteArea, WriteRoles } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { ClockDaysQueryDto, ClockDecisionDto, CreateCorrectionDto, PunchDto, QueryCorrectionsDto, UpdateClockPolicyDto } from "./dto/timeclock.dto";
import { AssignScheduleDto, ClockMapQueryDto, ClockMonthQueryDto, ClockSummaryQueryDto, SaveScheduleDto, ScheduleAssignmentsQueryDto, SchedulePeopleQueryDto } from "./dto/timeclock-schedule.dto";
import { ClockViewer, TimeClockService } from "./timeclock.service";
import { TimeClockSchedulesService } from "./timeclock-schedules.service";
import { TimeClockKioskService } from "./timeclock-kiosk.service";
import { SaveKioskDto, SearchPageQueryDto, SetPinDto } from "./dto/timeclock-kiosk.dto";

const csvFile = (r: { filename: string; csv: string }) =>
  new StreamableFile(Buffer.from(r.csv, "utf8"), { type: "text/csv; charset=utf-8", disposition: `attachment; filename="${r.filename}"` });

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
  constructor(
    private readonly clock: TimeClockService,
    private readonly kiosks: TimeClockKioskService,
  ) {}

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

  /** O resumo do mês (Fase 10e2): uma linha por pessoa visível. */
  @Get("summary")
  summary(@CurrentUser() user: ClockViewer, @Query() q: ClockSummaryQueryDto) {
    return this.clock.summary(user, q);
  }

  @Get("summary.csv")
  async summaryCsv(@CurrentUser() user: ClockViewer, @Query() q: ClockMonthQueryDto) {
    return csvFile(await this.clock.summaryCsv(user, q));
  }

  /** O mapa mensal de uma pessoa (a própria, por omissão). */
  @Get("map.csv")
  async mapCsv(@CurrentUser() user: ClockViewer, @Query() q: ClockMapQueryDto) {
    return csvFile(await this.clock.mapCsv(user, q));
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

  /** O meu PIN do quiosque (Fase 10e3): se o tenho, o estado e os quiosques onde estou. */
  @Get("pin")
  pin(@CurrentUser() user: ClockViewer) {
    return this.kiosks.myPin(user);
  }

  /** Definir ou mudar o meu PIN, com a password da conta (o mesmo limite que mudar a password). */
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Put("pin")
  setPin(@CurrentUser() user: ClockViewer, @Body() dto: SetPinDto) {
    return this.kiosks.setMyPin(user, dto);
  }

  @Delete("pin")
  @HttpCode(HttpStatus.NO_CONTENT)
  removePin(@CurrentUser() user: ClockViewer) {
    return this.kiosks.removeMyPin(user);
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

/**
 * Os horários (Fase 10e2): configurá-los e atribuí-los é da área restrita «Ponto: gestão». Ler também (o horário de
 * cada pessoa é dela); cada pessoa vê o seu nos dias do ponto.
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("ponto")
@WriteArea("timeclock")
@Controller("timeclock")
export class TimeClockSchedulesController {
  constructor(
    private readonly clock: TimeClockService,
    private readonly schedules: TimeClockSchedulesService,
  ) {}

  private assertManages(user: ClockViewer) {
    if (!this.clock.manages(user)) throw new ForbiddenException("Os horários são da gestão do ponto");
  }

  @Get("schedules")
  list(@CurrentUser() user: ClockViewer) {
    this.assertManages(user);
    return this.schedules.list();
  }

  @Post("schedules")
  create(@CurrentUser() user: ClockViewer, @Body() dto: SaveScheduleDto) {
    return this.schedules.create(user, dto);
  }

  @Put("schedules/:id")
  update(@CurrentUser() user: ClockViewer, @Param("id", ParseUUIDPipe) id: string, @Body() dto: SaveScheduleDto) {
    return this.schedules.update(user, id, dto);
  }

  @Get("schedule-people")
  people(@CurrentUser() user: ClockViewer, @Query() q: SchedulePeopleQueryDto) {
    this.assertManages(user);
    return this.schedules.people(q);
  }

  @Get("schedule-assignments")
  history(@CurrentUser() user: ClockViewer, @Query() q: ScheduleAssignmentsQueryDto) {
    this.assertManages(user);
    return this.schedules.history(q.userId);
  }

  @Post("schedule-assignments")
  assign(@CurrentUser() user: ClockViewer, @Body() dto: AssignScheduleDto) {
    return this.schedules.assign(user, dto);
  }

  @Delete("schedule-assignments/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  unassign(@CurrentUser() user: ClockViewer, @Param("id", ParseUUIDPipe) id: string) {
    return this.schedules.unassign(user, id);
  }
}

/**
 * Os quiosques e os PIN (Fase 10e3): da área restrita «Ponto: gestão». As leituras também (o serviço confirma a área).
 * A gestão nunca define o PIN de outra pessoa: só o desbloqueia ou tira.
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("ponto")
@WriteArea("timeclock")
@Controller("timeclock")
export class TimeClockKiosksController {
  constructor(
    private readonly clock: TimeClockService,
    private readonly kiosks: TimeClockKioskService,
  ) {}

  private assertManages(user: ClockViewer) {
    if (!this.clock.manages(user)) throw new ForbiddenException("Os quiosques são da gestão do ponto");
  }

  @Get("kiosks")
  list(@CurrentUser() user: ClockViewer) {
    this.assertManages(user);
    return this.kiosks.list();
  }

  @Post("kiosks")
  create(@CurrentUser() user: ClockViewer, @Body() dto: SaveKioskDto) {
    return this.kiosks.create(user, dto);
  }

  @Put("kiosks/:id")
  update(@CurrentUser() user: ClockViewer, @Param("id", ParseUUIDPipe) id: string, @Body() dto: SaveKioskDto) {
    return this.kiosks.update(user, id, dto);
  }

  /** Um código novo para o dispositivo (o antigo deixa de funcionar). */
  @Post("kiosks/:id/token")
  @HttpCode(HttpStatus.OK)
  issueToken(@CurrentUser() user: ClockViewer, @Param("id", ParseUUIDPipe) id: string) {
    return this.kiosks.issueToken(user, id);
  }

  @Get("pins")
  pins(@CurrentUser() user: ClockViewer, @Query() q: SearchPageQueryDto) {
    this.assertManages(user);
    return this.kiosks.pins(q);
  }

  @Post("pins/:userId/unlock")
  @HttpCode(HttpStatus.NO_CONTENT)
  unlock(@CurrentUser() user: ClockViewer, @Param("userId", ParseUUIDPipe) userId: string) {
    return this.kiosks.unlock(user, userId);
  }

  @Delete("pins/:userId")
  @HttpCode(HttpStatus.NO_CONTENT)
  removePin(@CurrentUser() user: ClockViewer, @Param("userId", ParseUUIDPipe) userId: string) {
    return this.kiosks.removePin(user, userId);
  }
}
