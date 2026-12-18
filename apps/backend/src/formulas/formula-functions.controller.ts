import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from "@nestjs/common";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { ADMIN_ONLY } from "../auth/permissions";
import { Audit } from "../audit/audit.decorator";
import { FormulaFunctionsService } from "./formula-functions.service";
import { CreateFormulaFunctionDto, TryFormulaFunctionDto, UpdateFormulaFunctionDto } from "./dto/formula-functions.dto";

const FIELDS = ["name", "params", "returns", "description", "example", "body"];

/** Funções do utilizador nas fórmulas (Fase F3a): Configurações › Funções, só o Administrador. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...ADMIN_ONLY)
@Controller("formula-functions")
export class FormulaFunctionsController {
  constructor(private readonly functions: FormulaFunctionsService) {}

  @Get()
  list() {
    return this.functions.list();
  }

  @Get("usage")
  usage() {
    return this.functions.usage();
  }

  // Não grava nada, mas é uma escrita (POST) só do Administrador: fica na auditoria como as outras.
  @Post("try")
  @Audit("formula_function.tried", { target: "formula_function", fields: ["formula", "id"] })
  try(@Body() dto: TryFormulaFunctionDto) {
    return this.functions.try(dto);
  }

  @Post()
  @Audit("formula_function.created", { target: "formula_function", fields: FIELDS })
  create(@Body() dto: CreateFormulaFunctionDto, @CurrentUser() user: { userId: string }) {
    return this.functions.create(dto, user.userId);
  }

  @Patch(":id")
  @Audit("formula_function.updated", { target: "formula_function", fields: FIELDS })
  update(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateFormulaFunctionDto, @CurrentUser() user: { userId: string }) {
    return this.functions.update(id, dto, user.userId);
  }

  @Delete(":id")
  @Audit("formula_function.deleted", { target: "formula_function" })
  remove(@Param("id", ParseUUIDPipe) id: string) {
    return this.functions.remove(id);
  }

  @Post(":id/recompute")
  @Audit("formula_function.recomputed", { target: "formula_function" })
  recompute(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: { userId: string }) {
    return this.functions.recompute(id, user.userId);
  }
}
