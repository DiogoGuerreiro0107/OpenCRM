import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, StreamableFile, UseGuards } from "@nestjs/common";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { OwnDataWrite, WriteArea, WriteRoles } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import {
  AdjustLeaveDto,
  CreateHolidayDto,
  CreateLeaveRequestDto,
  CreateLeaveTypeDto,
  GrantLeaveDto,
  HolidaysQueryDto,
  LeaveAbsentQueryDto,
  LeaveBalancesQueryDto,
  LeaveCalendarQueryDto,
  LeaveDecisionDto,
  LeaveLedgerQueryDto,
  LeaveMapQueryDto,
  LeavePeriodDto,
  LeaveYearCloseDto,
  LeaveYearCloseQueryDto,
  NationalHolidaysDto,
  QueryLeaveRequestsDto,
  UpdateLeavePolicyDto,
  UpdateLeaveTypeDto,
} from "./dto/leave.dto";
import { LeaveService, LeaveViewer } from "./leave.service";
import { LeaveSettingsService } from "./leave-settings.service";
import { LeaveYearService } from "./leave-year.service";

/**
 * Férias e ausências de cada pessoa (Fase 10d1): pedir, cancelar e, para quem está acima na hierarquia, decidir.
 * Todos os papéis escrevem (também Leitura apenas: são os dados da própria pessoa); o serviço decide o resto.
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("ferias")
@WriteRoles(...Object.values(Role))
@OwnDataWrite()
@Controller("leave")
export class LeaveController {
  constructor(private readonly leave: LeaveService) {}

  @Get("requests")
  list(@CurrentUser() user: LeaveViewer, @Query() q: QueryLeaveRequestsDto) {
    return this.leave.list(user, q);
  }

  @Get("requests/to-decide")
  toDecide(@CurrentUser() user: LeaveViewer) {
    return this.leave.toDecide(user);
  }

  @Get("calendar")
  calendar(@CurrentUser() user: LeaveViewer, @Query() q: LeaveCalendarQueryDto) {
    return this.leave.calendar(user, q);
  }

  @Get("absent")
  absent(@Query() q: LeaveAbsentQueryDto) {
    return this.leave.absent(q);
  }

  @Get("map")
  async map(@CurrentUser() user: LeaveViewer, @Query() q: LeaveMapQueryDto) {
    const csv = await this.leave.map(user, q);
    return new StreamableFile(Buffer.from(csv, "utf8"), { type: "text/csv; charset=utf-8", disposition: `attachment; filename="mapa-ausencias-${q.year}.csv"` });
  }

  @Get("requests/:id/overlaps")
  overlaps(@CurrentUser() user: LeaveViewer, @Param("id", ParseUUIDPipe) id: string) {
    return this.leave.overlaps(user, id);
  }

  @Get("requests/:id")
  findOne(@CurrentUser() user: LeaveViewer, @Param("id", ParseUUIDPipe) id: string) {
    return this.leave.findOne(user, id);
  }

  @Get("preview")
  preview(@CurrentUser() user: LeaveViewer, @Query() q: LeavePeriodDto) {
    return this.leave.preview(user, q);
  }

  @Post("requests")
  create(@CurrentUser() user: LeaveViewer, @Body() dto: CreateLeaveRequestDto) {
    return this.leave.create(user, dto);
  }

  @Post("requests/:id/approve")
  @HttpCode(HttpStatus.OK)
  approve(@CurrentUser() user: LeaveViewer, @Param("id", ParseUUIDPipe) id: string, @Body() dto: LeaveDecisionDto) {
    return this.leave.decide(user, id, "APPROVED", dto.note);
  }

  @Post("requests/:id/reject")
  @HttpCode(HttpStatus.OK)
  reject(@CurrentUser() user: LeaveViewer, @Param("id", ParseUUIDPipe) id: string, @Body() dto: LeaveDecisionDto) {
    return this.leave.decide(user, id, "REJECTED", dto.note);
  }

  @Post("requests/:id/cancel")
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentUser() user: LeaveViewer, @Param("id", ParseUUIDPipe) id: string) {
    return this.leave.cancel(user, id);
  }

  @Get("balances")
  balances(@CurrentUser() user: LeaveViewer, @Query() q: LeaveBalancesQueryDto) {
    return this.leave.balances(user, q);
  }

  @Get("ledger")
  ledger(@CurrentUser() user: LeaveViewer, @Query() q: LeaveLedgerQueryDto) {
    return this.leave.ledger(user, q);
  }
}

/**
 * Gestão das férias (Fase 10d1): os tipos, os feriados, a política e os saldos (atribuir e acertar). Ler os tipos,
 * os feriados e a política é para todos (o diálogo do pedido precisa); escrever é da área «Férias: gestão».
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("ferias")
@WriteArea("leave")
@Controller("leave")
export class LeaveSettingsController {
  constructor(
    private readonly settings: LeaveSettingsService,
    private readonly leave: LeaveService,
    private readonly year: LeaveYearService,
  ) {}

  @Get("types")
  types() {
    return this.settings.types();
  }

  @Post("types")
  createType(@Body() dto: CreateLeaveTypeDto) {
    return this.settings.createType(dto);
  }

  @Patch("types/:id")
  updateType(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateLeaveTypeDto) {
    return this.settings.updateType(id, dto);
  }

  @Get("holidays")
  holidays(@Query() q: HolidaysQueryDto) {
    return this.settings.holidays(q.year);
  }

  @Post("holidays")
  addHoliday(@Body() dto: CreateHolidayDto) {
    return this.settings.addHoliday(dto);
  }

  @Post("holidays/national")
  @HttpCode(HttpStatus.OK)
  addNational(@Body() dto: NationalHolidaysDto) {
    return this.settings.addNational(dto.year);
  }

  @Delete("holidays/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  removeHoliday(@Param("id", ParseUUIDPipe) id: string) {
    return this.settings.removeHoliday(id);
  }

  @Get("policy")
  policy() {
    return this.settings.policy();
  }

  @Put("policy")
  updatePolicy(@Body() dto: UpdateLeavePolicyDto) {
    return this.settings.updatePolicy(dto);
  }

  @Post("balances/grant")
  @HttpCode(HttpStatus.OK)
  grant(@CurrentUser() user: LeaveViewer, @Body() dto: GrantLeaveDto) {
    return this.leave.grant(user, dto);
  }

  @Post("balances/adjust")
  @HttpCode(HttpStatus.OK)
  adjust(@CurrentUser() user: LeaveViewer, @Body() dto: AdjustLeaveDto) {
    return this.leave.adjust(user, dto);
  }

  /** O que o fecho do ano faria (Fase 10d3): só a gestão (os saldos de todos). */
  @Get("year-close")
  closePreview(@CurrentUser() user: LeaveViewer, @Query() q: LeaveYearCloseQueryDto) {
    if (!this.leave.manages(user)) throw new ForbiddenException("Só a gestão das férias fecha o ano");
    return this.year.closePreview(q.year);
  }

  @Post("year-close")
  @HttpCode(HttpStatus.OK)
  @Audit("leave.year_closed", { target: "leave", recordedByService: true })
  close(@CurrentUser() user: LeaveViewer, @Body() dto: LeaveYearCloseDto) {
    return this.year.close(user, dto.year);
  }
}
