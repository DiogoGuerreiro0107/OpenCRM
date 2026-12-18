import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from "@nestjs/common";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles, WriteArea } from "../auth/decorators/roles.decorator";
import { ADMIN_ONLY } from "../auth/permissions";
import { Audit } from "../audit/audit.decorator";
import { FieldRulesService } from "./field-rules.service";
import { Role } from "@prisma/client";
import { FormulaContextQueryDto, FormulaRecordsQueryDto, QueryFieldRuleRunsDto, TryFieldRulesDto, UpdateFieldRulesDto } from "./dto/field-rules.dto";

/**
 * Regras e fórmulas dos campos (Fases F1 e F2a). Configuração: só o Administrador. «Experimentar» não grava nada (é
 * só o cálculo das regras), por isso serve a quem trabalha nas fichas; com os campos de um registo, só o Administrador.
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller("field-rules")
export class FieldRulesController {
  constructor(private readonly fieldRules: FieldRulesService) {}

  // Não grava nada: quem trabalha nas fichas pode experimentar (a área de trabalho do dia a dia).
  @Post("try")
  @WriteArea("dailyWork")
  try(@Body() dto: TryFieldRulesDto, @CurrentUser() user: { role: Role }) {
    return this.fieldRules.try(dto, user);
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

  // Fase F2a: os campos que as fórmulas de um campo podem ler (autocompletar do editor).
  @Get(":entityType/context")
  @Roles(...ADMIN_ONLY)
  context(@Param("entityType") entityType: string, @Query() query: FormulaContextQueryDto) {
    return this.fieldRules.context(entityType, query.field, query.scopeId);
  }

  // Fase F2a: procurar um registo para experimentar as fórmulas com os campos dele.
  @Get(":entityType/records")
  @Roles(...ADMIN_ONLY)
  records(@Param("entityType") entityType: string, @Query() query: FormulaRecordsQueryDto) {
    return this.fieldRules.records(entityType, query.search);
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

  // Fase F2b: recalcular um campo calculado em todos os registos.
  @Post(":entityType/:field/recompute")
  @Roles(...ADMIN_ONLY)
  @Audit("field_rule.recomputed", { target: "field_rule", param: "field" })
  recompute(@Param("entityType") entityType: string, @Param("field") field: string, @CurrentUser() user: { userId: string }) {
    return this.fieldRules.recompute(entityType, field, user.userId);
  }

  @Post(":entityType/:field/apply")
  @Roles(...ADMIN_ONLY)
  @Audit("field_rule.applied", { target: "field_rule", param: "field" })
  apply(@Param("entityType") entityType: string, @Param("field") field: string, @CurrentUser() user: { userId: string }) {
    return this.fieldRules.apply(entityType, field, user.userId);
  }
}
