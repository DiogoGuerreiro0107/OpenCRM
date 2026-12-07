import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { ContractsService } from "./contracts.service";
import { MeterReadingsService } from "./meter-readings.service";
import {
  AddContractEquipmentDto,
  ClosePeriodDto,
  CreateContractDto,
  CreateReadingDto,
  InvoicePeriodDto,
  QueryBillingPeriodsDto,
  QueryContractsDto,
  QueryPeriodsDto,
  QueryReadingsDto,
  UpdateContractDto,
  UpdateReadingDto,
} from "./dto/contract.dto";

type Actor = { userId: string };

/** Contratos de impressão gerida (módulo `contratos`, Fase 9b). Ver é para todos; escrever usa a área «Contratos». */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("contratos")
@WriteArea("contracts")
@Controller("contracts")
export class ContractsController {
  constructor(private readonly contracts: ContractsService) {}

  @Get()
  findPage(@Query() query: QueryContractsDto) {
    return this.contracts.findPage(query);
  }

  @Get(":id")
  findOne(@Param("id") id: string) {
    return this.contracts.findOne(id);
  }

  @Post()
  create(@Body() dto: CreateContractDto, @CurrentUser() user: Actor) {
    return this.contracts.create(dto, user.userId);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateContractDto, @CurrentUser() user: Actor) {
    return this.contracts.update(id, dto, user.userId);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Audit("contract.deleted", { target: "contract" })
  remove(@Param("id") id: string) {
    return this.contracts.remove(id);
  }

  @Post(":id/equipment")
  @HttpCode(HttpStatus.OK)
  addEquipment(@Param("id") id: string, @Body() dto: AddContractEquipmentDto, @CurrentUser() user: Actor) {
    return this.contracts.addEquipment(id, dto.equipmentId, user.userId);
  }

  @Delete(":id/equipment/:equipmentId")
  removeEquipment(@Param("id") id: string, @Param("equipmentId") equipmentId: string, @CurrentUser() user: Actor) {
    return this.contracts.removeEquipment(id, equipmentId, user.userId);
  }

  @Get(":id/periods")
  periods(@Param("id") id: string, @Query() query: QueryPeriodsDto) {
    return this.contracts.periods(id, query);
  }

  @Post(":id/periods/close")
  @HttpCode(HttpStatus.OK)
  @Audit("contract.period_closed", { target: "contract", fields: ["start"] })
  closePeriod(@Param("id") id: string, @Body() dto: ClosePeriodDto, @CurrentUser() user: Actor) {
    return this.contracts.closePeriod(id, dto, user.userId);
  }

  @Post(":id/periods/:periodId/reopen")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Audit("contract.period_reopened", { target: "contract" })
  reopenPeriod(@Param("id") id: string, @Param("periodId") periodId: string, @CurrentUser() user: Actor) {
    return this.contracts.reopenPeriod(id, periodId, user.userId);
  }

  @Post(":id/periods/:periodId/invoice")
  @HttpCode(HttpStatus.OK)
  @Audit("contract.period_invoiced", { target: "contract", fields: ["documentNumber"] })
  invoicePeriod(@Param("id") id: string, @Param("periodId") periodId: string, @Body() dto: InvoicePeriodDto, @CurrentUser() user: Actor) {
    return this.contracts.invoicePeriod(id, periodId, dto, user.userId);
  }

  @Post(":id/periods/:periodId/uninvoice")
  @HttpCode(HttpStatus.OK)
  @Audit("contract.period_uninvoiced", { target: "contract" })
  uninvoicePeriod(@Param("id") id: string, @Param("periodId") periodId: string, @CurrentUser() user: Actor) {
    return this.contracts.uninvoicePeriod(id, periodId, user.userId);
  }
}

/** Períodos fechados de todos os contratos (por faturar / faturados). */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("contratos")
@WriteArea("contracts")
@Controller("contract-periods")
export class ContractPeriodsController {
  constructor(private readonly contracts: ContractsService) {}

  @Get()
  findPage(@Query() query: QueryBillingPeriodsDto) {
    return this.contracts.billingPeriods(query);
  }
}

/** Leituras dos contadores (módulo `contratos`): escrever usa a área «Equipamentos» (quem as tira são os técnicos). */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("contratos")
@WriteArea("equipment")
@Controller("meter-readings")
export class MeterReadingsController {
  constructor(private readonly readings: MeterReadingsService) {}

  @Get()
  findPage(@Query() query: QueryReadingsDto) {
    return this.readings.findPage(query);
  }

  @Post()
  create(@Body() dto: CreateReadingDto, @CurrentUser() user: Actor) {
    return this.readings.create(dto, user.userId);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateReadingDto) {
    return this.readings.update(id, dto);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param("id") id: string) {
    return this.readings.remove(id);
  }
}
