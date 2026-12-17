import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { Audit } from "../audit/audit.decorator";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea, WriteRoles } from "../auth/decorators/roles.decorator";
import { ADMIN_ONLY } from "../auth/permissions";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { CustomFieldsService } from "./custom-fields.service";
import { CustomFieldEntityType } from "./entity-registry";
import { CreateCustomFieldDto } from "./dto/create-custom-field.dto";
import { UpdateCustomFieldDto } from "./dto/update-custom-field.dto";
import { QueryCustomFieldsDto } from "./dto/query-custom-fields.dto";
import { UpsertCustomFieldValuesDto } from "./dto/upsert-custom-field-values.dto";

@UseGuards(JwtAuthGuard, RolesGuard)
@WriteRoles(...ADMIN_ONLY)
@Controller("custom-fields")
export class CustomFieldsController {
  constructor(private readonly customFieldsService: CustomFieldsService) {}

  @Get()
  findAll(@Query() query: QueryCustomFieldsDto) {
    return this.customFieldsService.findAll(query);
  }

  @Audit("custom_field.created", { target: "custom_field", fields: ["entityType", "fieldLabel", "fieldType"] })
  @Post()
  create(@Body() dto: CreateCustomFieldDto, @CurrentUser() user: { userId: string }) {
    return this.customFieldsService.create(dto, user.userId);
  }

  @Audit("custom_field.updated", { target: "custom_field", fields: ["fieldLabel", "isRequired", "isVisible", "sortOrder"] })
  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateCustomFieldDto, @CurrentUser() user: { userId: string }) {
    return this.customFieldsService.update(id, dto, user.userId);
  }

  @Audit("custom_field.deleted", { target: "custom_field" })
  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.customFieldsService.remove(id);
  }

  // Fase F2a: os valores por omissão (fixos ou por fórmula) dos campos sem valor, para a ficha os pré-preencher.
  @Get("defaults")
  getDefaults(@Query() query: QueryCustomFieldsDto, @Query("entityId", new ParseUUIDPipe()) entityId: string) {
    return this.customFieldsService.getDefaults(query.entityType as CustomFieldEntityType, entityId);
  }

  @Get("values")
  getValues(@Query() query: QueryCustomFieldsDto, @Query("entityId") entityId: string) {
    return this.customFieldsService.getValues(query.entityType as CustomFieldEntityType, entityId);
  }

  // Preencher valores é trabalho normal (só a DEFINIÇÃO dos campos é do Administrador). Filtro largo aqui; o serviço
  // exige ainda poder editar ESTE tipo de registo (a mesma regra que a edição do próprio registo).
  @WriteArea("dailyWork")
  @Post("values")
  upsertValues(@Body() dto: UpsertCustomFieldValuesDto, @CurrentUser() user: { role: Role }) {
    return this.customFieldsService.upsertValues(dto, user);
  }
}
