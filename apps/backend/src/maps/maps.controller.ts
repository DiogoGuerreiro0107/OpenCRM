import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { ManualLocationDto, MapCompaniesQueryDto, MapPendingQueryDto } from "./dto/maps.dto";
import { MapsService } from "./maps.service";

/**
 * Mapas (Fase 10g1, docs/plano-fase-10-modulos-adicionais.md). Ver é de quem vê as empresas (todos); corrigir e pedir
 * a localização é da área de escrita «Empresas».
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("mapas")
@WriteArea("companies")
@Controller("maps")
export class MapsController {
  constructor(private readonly maps: MapsService) {}

  @Get("config")
  config() {
    return this.maps.config();
  }

  @Get("companies")
  companies(@Query() q: MapCompaniesQueryDto) {
    return this.maps.companies(q);
  }

  @Get("pending")
  pending(@Query() q: MapPendingQueryDto) {
    return this.maps.pending(q);
  }

  @Get("pending/summary")
  summary() {
    return this.maps.summary();
  }

  @Get("companies/:id/location")
  location(@Param("id", ParseUUIDPipe) id: string) {
    return this.maps.location(id);
  }

  @Put("companies/:id/location")
  setManual(@Param("id", ParseUUIDPipe) id: string, @Body() dto: ManualLocationDto, @CurrentUser() user: { userId: string }) {
    return this.maps.setManual(id, dto.latitude, dto.longitude, user.userId);
  }

  @Post("companies/:id/locate")
  @HttpCode(HttpStatus.OK)
  relocate(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: { userId: string }) {
    return this.maps.relocate(id, user.userId);
  }
}
