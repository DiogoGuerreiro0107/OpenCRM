import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { ServiceCasesService } from "./service-cases.service";
import { ServicePartsService } from "./service-parts.service";
import { ServiceIndicatorsService } from "./service-indicators.service";
import { CreateServicePartDto, ServiceIndicatorsQueryDto, UpdateServicePartDto } from "./dto/service-part.dto";
import { CreateServiceCaseDto, QueryServiceCasesDto, UpdateServiceCaseDto } from "./dto/service-case.dto";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";

/** Assistências (módulo assistencias, Fase 4a): as mesmas permissões das tarefas; ler é para todos. */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("assistencias")
@WriteArea("dailyWork")
@Controller("service-cases")
export class ServiceCasesController {
  constructor(
    private readonly serviceCases: ServiceCasesService,
    private readonly parts: ServicePartsService,
    private readonly indicatorsService: ServiceIndicatorsService,
    private readonly scopes: ScopesService,
  ) {}

  /** Uma assistência fora do âmbito de leitura (Fase 10b2) não existe para quem pede: `404`. */
  private assertCase(user: Viewer, id: string) {
    return this.scopes.assertVisible(user, "WORK_ITEM", id, "Assistência não encontrada");
  }

  @Get()
  findPage(@Query() query: QueryServiceCasesDto, @CurrentUser() user: Viewer) {
    return this.serviceCases.findPage(query, user);
  }

  /** Indicadores do módulo (Fase 4c). Antes de `:id`, senão «indicators» seria lido como um id. */
  @Get("indicators")
  indicators(@Query() query: ServiceIndicatorsQueryDto, @CurrentUser() user: Viewer) {
    return this.indicatorsService.indicators(query, user);
  }

  @Get(":id")
  async findOne(@Param("id") id: string, @CurrentUser() user: Viewer) {
    await this.assertCase(user, id);
    return this.serviceCases.findOne(id);
  }

  @Post()
  create(@Body() dto: CreateServiceCaseDto, @CurrentUser() user: { userId: string }) {
    return this.serviceCases.create(dto, user.userId);
  }

  @Patch(":id")
  async update(@Param("id") id: string, @Body() dto: UpdateServiceCaseDto, @CurrentUser() user: Viewer) {
    await this.assertCase(user, id);
    return this.serviceCases.update(id, dto, user.userId);
  }

  /** «Criar ficha do equipamento» (Fase 9a): cria a ficha a partir da assistência e liga-a. Área «Equipamentos». */
  @Post(":id/equipment")
  @HttpCode(HttpStatus.OK)
  @WriteArea("equipment")
  async createEquipment(@Param("id") id: string, @CurrentUser() user: Viewer) {
    await this.assertCase(user, id);
    return this.serviceCases.createEquipment(id, user.userId);
  }

  /** Peças usadas (Fase 4c). */
  @Get(":id/parts")
  async listParts(@Param("id") id: string, @CurrentUser() user: Viewer) {
    await this.assertCase(user, id);
    return this.parts.list(id);
  }

  @Post(":id/parts")
  async createPart(@Param("id") id: string, @Body() dto: CreateServicePartDto, @CurrentUser() user: Viewer) {
    await this.assertCase(user, id);
    return this.parts.create(id, dto, user.userId);
  }

  @Patch(":id/parts/:partId")
  async updatePart(@Param("id") id: string, @Param("partId") partId: string, @Body() dto: UpdateServicePartDto, @CurrentUser() user: Viewer) {
    await this.assertCase(user, id);
    return this.parts.update(id, partId, dto, user.userId);
  }

  @Delete(":id/parts/:partId")
  @HttpCode(HttpStatus.NO_CONTENT)
  async removePart(@Param("id") id: string, @Param("partId") partId: string, @CurrentUser() user: Viewer) {
    await this.assertCase(user, id);
    return this.parts.remove(id, partId, user.userId);
  }
}
