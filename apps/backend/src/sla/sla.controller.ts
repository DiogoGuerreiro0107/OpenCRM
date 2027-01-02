import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { ADMIN_ONLY } from "../auth/permissions";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { SlaPoliciesService } from "./sla-policies.service";
import { CreateSlaPolicyDto, QuerySlaPoliciesDto, UpdateSlaPolicyDto } from "./dto/sla-policy.dto";

const AUDITED = ["name", "businessHours", "isDefault", "forRequests", "active"];

/**
 * Políticas de SLA das assistências (módulo `sla`, Fase 9c). Ver é para todos (o formulário do contrato escolhe uma);
 * criar, mudar e apagar são configuração: só o Administrador.
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("sla")
@Controller("sla/policies")
export class SlaPoliciesController {
  constructor(private readonly policies: SlaPoliciesService) {}

  @Get()
  findPage(@Query() query: QuerySlaPoliciesDto) {
    return this.policies.findPage(query);
  }

  @Get(":id")
  findOne(@Param("id") id: string) {
    return this.policies.findOne(id);
  }

  @Post()
  @Roles(...ADMIN_ONLY)
  @Audit("sla_policy.created", { target: "sla_policy", fields: AUDITED })
  create(@Body() dto: CreateSlaPolicyDto) {
    return this.policies.create(dto);
  }

  @Patch(":id")
  @Roles(...ADMIN_ONLY)
  @Audit("sla_policy.updated", { target: "sla_policy", fields: AUDITED })
  update(@Param("id") id: string, @Body() dto: UpdateSlaPolicyDto) {
    return this.policies.update(id, dto);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Roles(...ADMIN_ONLY)
  @Audit("sla_policy.deleted", { target: "sla_policy" })
  remove(@Param("id") id: string) {
    return this.policies.remove(id);
  }
}
