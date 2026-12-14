import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from "@nestjs/common";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles, WriteArea } from "../auth/decorators/roles.decorator";
import { ADMIN_ONLY } from "../auth/permissions";
import { Audit } from "../audit/audit.decorator";
import { FieldRulesService } from "./field-rules.service";
import { QueryFieldRuleRunsDto, TryFieldRulesDto, UpdateFieldRulesDto } from "./dto/field-rules.dto";

/**
 * Regras dos campos (Fase F1). Configuração: só o Administrador. «Experimentar» não lê registos nem grava nada (é só
 * o cálculo das regras), por isso serve a quem tiver sessão.
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller("field-rules")
export class FieldRulesController {
  constructor(private readonly fieldRules: FieldRulesService) {}

  // Não grava nada: quem trabalha nas fichas pode experimentar (a área de trabalho do dia a dia).
  @Post("try")
  @WriteArea("dailyWork")
  try(@Body() dto: TryFieldRulesDto) {
    return this.fieldRules.try(dto);
  }

  @Get("runs")
  @Roles(...ADMIN_ONLY)
  runs(@Query() query: QueryFieldRuleRunsDto) {
    return this.fieldRules.runs(query.entityType, query.field);
  }

  @Get("runs/:id")
  @Roles(...ADMIN_ONLY)
  run(@Param("id") id: string) {
    return this.fieldRules.run(id);
  }

  @Get(":entityType")
  @Roles(...ADMIN_ONLY)
  list(@Param("entityType") entityType: string) {
    return this.fieldRules.list(entityType);
  }

  @Put(":entityType/:field")
  @Roles(...ADMIN_ONLY)
  @Audit("field_rule.updated", { target: "field_rule", param: "field", fields: ["rules"] })
  update(@Param("entityType") entityType: string, @Param("field") field: string, @Body() dto: UpdateFieldRulesDto, @CurrentUser() user: { userId: string }) {
    return this.fieldRules.update(entityType, field, dto.rules, user.userId);
  }

  @Get(":entityType/:field/preview")
  @Roles(...ADMIN_ONLY)
  preview(@Param("entityType") entityType: string, @Param("field") field: string) {
    return this.fieldRules.preview(entityType, field);
  }

  @Post(":entityType/:field/apply")
  @Roles(...ADMIN_ONLY)
  @Audit("field_rule.applied", { target: "field_rule", param: "field" })
  apply(@Param("entityType") entityType: string, @Param("field") field: string, @CurrentUser() user: { userId: string }) {
    return this.fieldRules.apply(entityType, field, user.userId);
  }
}
