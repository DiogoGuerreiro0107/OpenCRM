import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile, UseGuards } from "@nestjs/common";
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
