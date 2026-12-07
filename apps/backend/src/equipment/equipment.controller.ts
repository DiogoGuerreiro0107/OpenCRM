import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { EquipmentService } from "./equipment.service";
import { CreateEquipmentDto, QueryEquipmentDto, UpdateEquipmentDto } from "./dto/equipment.dto";

/** Equipamentos dos clientes (módulo `equipamentos`, Fase 9a). Ver é para todos; escrever usa a área «Equipamentos». */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("equipamentos")
@WriteArea("equipment")
@Controller("equipment")
export class EquipmentController {
  constructor(private readonly equipment: EquipmentService) {}

  @Get()
  findPage(@Query() query: QueryEquipmentDto) {
    return this.equipment.findPage(query);
  }

  @Get(":id")
  findOne(@Param("id") id: string) {
    return this.equipment.findOne(id);
  }

  @Post()
  create(@Body() dto: CreateEquipmentDto, @CurrentUser() user: { userId: string }) {
    return this.equipment.create(dto, user.userId);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateEquipmentDto, @CurrentUser() user: { userId: string }) {
    return this.equipment.update(id, dto, user.userId);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Audit("equipment.deleted", { target: "equipment" })
  remove(@Param("id") id: string) {
    return this.equipment.remove(id);
  }
}
